// connect-files.mts — CSV, Parquet and JSON files of a bucket (Amazon S3, Google Cloud Storage, and services that speak the S3
// language: MinIO, Cloudflare R2, Wasabi…) as tables one can ask with SQL (27.12.2026).
//
// One rule makes tables out of files, so that nobody has to declare them:
//   <prefix>/sales/2026/01.parquet, <prefix>/sales/2026/02.parquet   → one table «sales»: every file below the folder
//   <prefix>/stores.csv                                             → one table «stores»
//   <prefix>/year=2026/01.parquet                                   → the prefix itself is one table, with a column «year»
// The answers come from DuckDB, which runs inside this process and reads LOCAL copies only: Dixi downloads the files of the tables
// a query names, keeps them for the next query (the same file is not loaded twice: its version is part of the name), and then closes
// DuckDB off from the disk, the network and its own settings. A query can reach nothing but the files of its own connection.
//
// What would give a wrong number is refused, not guessed: a Delta Lake or Iceberg folder (it also holds files that no longer count),
// files of several kinds in one folder, and dates like 01/02/2026, which stay text.

import type { Dict } from '../types/core.js';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createRequire } from 'node:module';

const load = createRequire(import.meta.url), { sign, enc } = load('./aws-sign.js'), { tokens, quoteName } = load('../query/sqltext.js');
let H: Dict = {};
export function init(helpers: Dict) { H = helpers; }

const num = (v: any, d: number) => Math.max(1, Number(v) || d);
const MAX_FILES = num(process.env.DIXI_FILES_MAX_FILES, 10_000), MAX_MB = num(process.env.DIXI_FILES_MAX_MB, 2048), KEEP_MB = num(process.env.DIXI_FILES_KEEP_MB, 5120), MEMORY_MB = num(process.env.DIXI_FILES_MEMORY_MB, 384);
const KINDS: Dict<RegExp> = { parquet: /\.parquet$/i, csv: /\.(csv|tsv)(\.gz)?$/i, json: /\.(json|jsonl|ndjson)(\.gz)?$/i };
const kindOf = (key: string) => Object.keys(KINDS).find((k) => KINDS[k].test(key)) || '';
const mb = (n: number) => `${Math.round(n / 1048576).toLocaleString('en-US')} MB`;

interface Item { key: string; size: number; tag: string }
interface Store { name: string; list(prefix: string): Promise<Item[]>; get(key: string): Promise<Response> }

// ── the two languages of buckets ────────────────────────────────────────────────
async function said(res: Response, what: string): Promise<never> {
  const t = (await res.text().catch(() => '')).slice(0, 2000), code = (/<Code>([^<]*)/.exec(t) || [])[1], msg = (/<Message>([^<]*)/.exec(t) || [])[1] || (() => { try { return JSON.parse(t).error.message; } catch { return ''; } })();
  throw new Error(`${what}: HTTP ${res.status}${code ? ` ${code}` : ''}${msg ? ` — ${String(msg).slice(0, 300)}` : ''}`);
}
function s3(c: Dict): Store {
  const k = c.config, name = 'S3', region = k.region || 'us-east-1', own = !!k.endpoint;
  // A bucket name with a dot does not fit the certificate of *.s3.amazonaws.com: its name then goes into the path, as with other services.
  const inPath = own || String(k.bucket).includes('.'), root = own ? (/^https?:\/\//i.test(k.endpoint) ? k.endpoint : `https://${k.endpoint}`).replace(/\/+$/, '')
    : `https://${inPath ? '' : `${k.bucket}.`}s3.${region}.amazonaws.com${/^cn-/.test(region) ? '.cn' : ''}`, base = inPath ? `${root}/${k.bucket}` : root;
  const ask = async (url: string, what: string) => {
    for (let n = 0; ; n++) {
      const headers = k.accessKeyId ? sign({ url, region, service: 's3', accessKeyId: k.accessKeyId, secretAccessKey: c.secret.secretAccessKey, sessionToken: c.secret.sessionToken }) : {};
      const res = await fetch(url, { headers, redirect: 'manual' });
      if (res.ok) return res;
      if ([429, 500, 503].includes(res.status) && n < 4) { await new Promise((r) => setTimeout(r, 400 * 2 ** n)); continue; }
      if (res.status >= 300 && res.status < 400) throw new Error(`${name}: the bucket is in another region${res.headers.get('x-amz-bucket-region') ? ` (${res.headers.get('x-amz-bucket-region')})` : ''}. Set the region of the connection.`);
      await said(res, what);
    }
  };
  const xml = (s: string) => s.replace(/&(lt|gt|quot|apos|amp);/g, (_m, x) => (({ lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' }) as Dict)[x]);
  return {
    name,
    async list(prefix) {
      const out: Item[] = [];
      for (let next = ''; ;) {
        const q = new URLSearchParams({ 'list-type': '2', 'encoding-type': 'url', prefix, ...(next ? { 'continuation-token': next } : {}) });
        const t = await (await ask(`${base}${inPath ? '' : '/'}?${q}`, `${name} (list)`)).text();
        for (const m of t.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)) {
          const f = (x: string) => xml((new RegExp(`<${x}>([\\s\\S]*?)</${x}>`).exec(m[1]) || [])[1] || '');
          out.push({ key: decodeURIComponent(f('Key').replace(/\+/g, ' ')), size: Number(f('Size')) || 0, tag: f('ETag') + f('LastModified') });
        }
        next = xml((/<NextContinuationToken>([\s\S]*?)<\/NextContinuationToken>/.exec(t) || [])[1] || '');
        if (!next || out.length > MAX_FILES) return out;
      }
    },
    get: (key) => ask(`${base}/${key.split('/').map(enc).join('/')}`, `${name} (${key})`),
  };
}
function gcs(c: Dict): Store {
  const k = c.config, name = 'Google Cloud Storage', base = `${(process.env.DIXI_GCS_URL || 'https://storage.googleapis.com').replace(/\/+$/, '')}/storage/v1/b/${encodeURIComponent(k.bucket)}/o`;
  const ask = async (url: string, what: string) => {
    const headers: Dict = c.secret.serviceAccountJson ? { authorization: `Bearer ${await H.googleToken(c.secret.serviceAccountJson, 'https://www.googleapis.com/auth/devstorage.read_only')}` } : {};
    for (let n = 0; ; n++) {
      const res = await fetch(url, { headers });
      if (res.ok) return res;
      if ([429, 500, 503].includes(res.status) && n < 4) { await new Promise((r) => setTimeout(r, 400 * 2 ** n)); continue; }
      await said(res, what);
    }
  };
  return {
    name,
    async list(prefix) {
      const out: Item[] = [];
      for (let next = ''; ;) {
        const j: Dict = await (await ask(`${base}?${new URLSearchParams({ prefix, fields: 'items(name,size,etag,generation),nextPageToken', ...(next ? { pageToken: next } : {}) })}`, `${name} (list)`)).json();
        for (const x of j.items || []) out.push({ key: x.name, size: Number(x.size) || 0, tag: `${x.etag || ''}${x.generation || ''}` });
        next = j.nextPageToken || '';
        if (!next || out.length > MAX_FILES) return out;
      }
    },
    get: (key) => ask(`${base}/${encodeURIComponent(key)}?alt=media`, `${name} (${key})`),
  };
}

// ── files → tables ──────────────────────────────────────────────────────────────
export interface Table { name: string; kind: string; items: Item[]; folder: string; bytes: number; no: string }
/** The tables in a list of files. prefix ends with / or is empty. */
export function tablesOf(items: Item[], prefix: string, bucket = 'files'): Table[] {
  const by = new Map<string, Table>(), PART = /^[\p{L}_][\p{L}\p{N}_]*=/u, whole = prefix.split('/').filter((x) => x && !PART.test(x)).pop() || bucket;
  for (const it of items) {
    const rest = it.key.slice(prefix.length), parts = rest.split('/'), inside = parts.length > 1, last = parts[parts.length - 1], split = inside && PART.test(parts[0]);
    const id = split ? '/' : inside ? `${parts[0]}/` : rest, lake = inside && parts.some((x) => x === '_delta_log' || x === 'metadata' && /\.metadata\.json$/i.test(last));
    if (!rest || (!lake && (!last || parts.some((x) => /^[_.]/.test(x) && !/^_[^=]*=/.test(x))))) continue;            // _SUCCESS, .crc, _temporary/…: written by the tools that made the files
    const kind = kindOf(last);
    if (!lake && (!kind || !it.size)) continue;
    const t = by.get(id) || { name: split ? whole : inside ? parts[0] : last.replace(/\.gz$/i, '').replace(/\.[^.]+$/, ''), kind, items: [], folder: split ? prefix || '/' : inside ? `${prefix}${parts[0]}/` : '', bytes: 0, no: '' };
    by.set(id, t);
    if (lake) { t.no = `"${t.name}" is a ${parts.includes('_delta_log') ? 'Delta Lake' : 'Iceberg'} table. Its folder also holds files that no longer count, so reading the files would give wrong numbers. Read it through Databricks, Athena or Trino.`; continue; }
    if (t.kind !== kind) { if (!t.kind) t.kind = kind; else t.no = t.no || `The folder "${t.name}" holds ${t.kind} and ${kind} files. Keep one kind of file in the folder of a table.`; }
    t.items.push(it); t.bytes += it.size;
  }
  const all = [...by.values()].filter((t) => t.kind || t.no), seen = new Map<string, number>();
  all.forEach((t) => seen.set(t.name.toLowerCase(), (seen.get(t.name.toLowerCase()) || 0) + 1));
  for (const t of all) if (!t.folder && seen.get(t.name.toLowerCase())! > 1) t.name = `${t.name}_${t.kind}`;                 // stores.csv next to the folder stores/
  return all.sort((a, b) => (a.name < b.name ? -1 : 1));
}
const NEEDS_LIST = 'dixi_files';
/** The tables a statement names. */
function named(sql: string, all: Table[]) {
  const words = new Set(tokens(sql, 'duckdb').filter((t: Dict) => /^[wkq]$/.test(t.k)).map((t: Dict) => String(t.v).toLowerCase()));
  return { list: words.has(NEEDS_LIST), tables: all.filter((t) => words.has(t.name.toLowerCase())) };
}

// ── local copies ────────────────────────────────────────────────────────────────
/** year=2026/month=01 in the path is data: DuckDB turns such folders into columns. Everything else of the path is dropped. */
const partitions = (t: Table, key: string) => (t.folder ? key.slice(t.folder === '/' ? 0 : t.folder.length).split('/').slice(0, -1).filter((x) => /^[\p{L}_][\p{L}\p{N}_]*=[^=]*$/u.test(x)).map((x) => { const i = x.indexOf('='); let v = x.slice(i + 1); try { v = decodeURIComponent(v); } catch { /* it is not encoded */ } return `${x.slice(0, i)}=${enc(v)}`; }) : []);
async function fetchAll(store: Store, t: Table, dir: string) {
  const todo = t.items.map((it) => {
    const ext = (/\.(parquet|csv|tsv|jsonl|ndjson|json)(\.gz)?$/i.exec(it.key) || ['.dat'])[0].toLowerCase();
    return { it, file: path.join(dir, ...partitions(t, it.key), crypto.createHash('sha1').update(`${it.key}\n${it.tag}\n${it.size}`).digest('hex') + ext) };
  });
  const files = todo.map((x) => x.file), now = new Date();
  const one = async (x: { it: Item; file: string }) => {
    if (fs.existsSync(x.file)) { fs.utimesSync(x.file, now, now); return; }
    fs.mkdirSync(path.dirname(x.file), { recursive: true, mode: 0o700 });
    const part = `${x.file}.${process.pid}.part`, res = await store.get(x.it.key);
    try {
      await pipeline(Readable.fromWeb(res.body as any), fs.createWriteStream(part, { mode: 0o600 }));
      const got = fs.statSync(part).size;
      if (got !== x.it.size) throw new Error(`${store.name} (${x.it.key}): ${got} of ${x.it.size} bytes arrived. Refresh again.`);
      fs.renameSync(part, x.file);
    } catch (e) { fs.rmSync(part, { force: true }); if (!fs.existsSync(x.file)) throw e; }                   // another query may have loaded the same file meanwhile
  };
  let at = 0;
  await Promise.all(Array.from({ length: Math.min(4, todo.length) }, async () => { while (at < todo.length) await one(todo[at++]); }));
  return files;
}
/** Keep what was used last, up to KEEP_MB for a connection; nothing this query needs. */
function tidy(root: string, needed: Set<string>) {
  try {
    const all: Dict[] = [];
    (function walk(d: string) { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const f = path.join(d, e.name); if (e.isDirectory()) walk(f); else { const s = fs.statSync(f); all.push({ f, size: s.size, at: s.mtimeMs }); } } }(root));
    let total = all.reduce((n, x) => n + x.size, 0);
    for (const x of all.sort((a, b) => a.at - b.at)) {
      const stale = /\.part$/.test(x.f) && Date.now() - x.at > 3600_000;
      if (!stale && (total <= KEEP_MB * 1048576 || needed.has(x.f) || Date.now() - x.at < 600_000)) continue;       // ten minutes: another query may be reading it
      fs.rmSync(x.f, { force: true }); total -= x.size;
    }
  } catch { /* tidying is best effort */ }
}

// ── the query ───────────────────────────────────────────────────────────────────
const str = (s: string) => `'${s.replace(/'/g, "''")}'`, id = (s: string) => `"${s.replace(/"/g, '""')}"`, slash = (s: string) => s.replace(/\\/g, '/');
const NUMBER = /^(TINYINT|SMALLINT|INTEGER|BIGINT|HUGEINT|UTINYINT|USMALLINT|UINTEGER|UBIGINT|UHUGEINT|FLOAT|DOUBLE|DECIMAL)/;
async function viewSql(db: any, t: Table, files: string[]) {
  const list = `[${files.map((f) => str(slash(f))).join(', ')}]`, hive = files.some((f) => /[\\/][^\\/=]+=[^\\/]*[\\/]/.test(f)), more = `union_by_name = true, hive_partitioning = ${hive}`;
  if (t.kind === 'parquet') return `read_parquet(${list}, ${more})`;
  if (t.kind === 'json') return `read_json(${list}, ${more})`;
  // 01/02/2026 is January or February depending on who wrote it: DuckDB would choose one without a word. Only YYYY-MM-DD becomes a date.
  const f = (await db.runAndReadAll(`SELECT "TimestampFormat" FROM sniff_csv(${str(slash(files[0]))})`)).getRowsJson()[0], format = String((f && f[0]) || '');
  const odd = !!format && !/^(%Y-%m-%d|\(empty\))/.test(format);
  // Small files are read whole before the types are chosen, so a text in line 30,000 cannot stop the load.
  return `read_csv(${list}, ${more}, dateformat = '%Y-%m-%d'${odd ? ", auto_type_candidates = ['BOOLEAN', 'BIGINT', 'DOUBLE', 'TIME', 'DATE', 'VARCHAR']" : ''}${t.bytes <= 64 * 1048576 ? ', sample_size = -1' : ''})`;
}
/** TIMESTAMP WITH TIME ZONE → UTC; the other values as DuckDB writes them. */
const moment = (v: any) => { const d = new Date(String(v).replace(' ', 'T').replace(/([+-]\d{2})$/, '$1:00')); return Number.isNaN(d.getTime()) ? v : d.toISOString(); };
export async function queryFiles(c: Dict, req: Dict) {
  const k = c.config;
  if (!req.sql) throw new Error('Files: SQL is empty.');
  if (!k.bucket) throw new Error('Files: bucket is required.');
  const sql = H.readOnlySql(req.sql, 'Files'), prefix = String(k.prefix || '').replace(/^\/+/, '').replace(/\/*$/, (m) => (k.prefix ? '/' : m)), clean = prefix === '/' ? '' : prefix;
  const store = k.provider === 'gcs' ? gcs(c) : s3(c), end = Date.now() + (req.timeoutMs || 60 * 60_000);
  const items = await store.list(clean);
  if (items.length > MAX_FILES) throw new Error(`Over ${MAX_FILES.toLocaleString('en-US')} files below "${clean || '/'}". Set a folder in the connection that holds fewer (DIXI_FILES_MAX_FILES).`);
  const all = tablesOf(items, clean, k.bucket), use = named(sql, all);
  if (!all.length) throw new Error(`No CSV, Parquet or JSON files found in ${k.bucket}/${clean}.`);
  const root = k._cache || path.join(os.tmpdir(), 'dixi-files', String(c.id || 'test')), views: { t: Table; files: string[] }[] = [], needed = new Set<string>();
  fs.mkdirSync(root, { recursive: true, mode: 0o700 });
  const size = use.tables.reduce((n, t) => n + t.bytes, 0), bad = use.tables.find((t) => t.no);
  if (bad) throw new Error(`Files: ${bad.no}`);
  if (size > MAX_MB * 1048576) throw new Error(`Files: this query would load ${mb(size)}; the limit is ${mb(MAX_MB * 1048576)} (DIXI_FILES_MAX_MB). Use smaller folders, Parquet instead of CSV, or a warehouse.`);
  for (const t of use.tables) { const files = await fetchAll(store, t, path.join(root, crypto.createHash('sha1').update(`${store.name}\n${k.endpoint || ''}\n${k.bucket}\n${t.folder || t.items[0].key}`).digest('hex').slice(0, 16))); files.forEach((f) => needed.add(f)); views.push({ t, files }); }
  tidy(root, needed);
  const { DuckDBInstance } = load('@duckdb/node-api');
  const spill = path.join(root, `spill-${process.pid}`), instance = await DuckDBInstance.create(':memory:', { memory_limit: `${MEMORY_MB}MB`, threads: '2', temp_directory: slash(spill), autoinstall_known_extensions: 'false', autoload_known_extensions: 'false' });
  let timer: any;
  try {
    const db = await instance.connect();
    timer = setTimeout(() => db.interrupt(), Math.max(1000, end - Date.now()));
    await db.run("SET TimeZone = 'UTC'");
    for (const v of views) {
      try { await db.run(`CREATE VIEW ${id(v.t.name)} AS SELECT * FROM ${await viewSql(db, v.t, v.files)}`); }
      catch (e) { throw new Error(`Files: "${v.t.name}" cannot be read: ${String(e.message).split('\n')[0].slice(0, 300)}`); }
    }
    if (use.list) {
      await db.run(`CREATE TABLE ${NEEDS_LIST} (name VARCHAR, kind VARCHAR, files INTEGER, bytes BIGINT)`);
      for (const t of all.filter((x) => !x.no)) await db.run(`INSERT INTO ${NEEDS_LIST} VALUES (${str(t.name)}, ${str(t.kind)}, ${t.items.length}, ${t.bytes})`);
    }
    // From here on DuckDB can open nothing but the copies of this connection, and the query cannot change that.
    await db.run(`SET allowed_directories = [${str(slash(root) + '/')}]`); await db.run('SET enable_external_access = false'); await db.run('SET lock_configuration = true');
    let r;
    try { r = await db.runAndReadUntil(sql, H.MAX_ROWS + 1); }
    catch (e) {
      const m = String(e.message), miss = /Table with name (\S+) does not exist/.exec(m);
      throw new Error(miss ? `Files: no table "${miss[1]}" in this bucket. Tables: ${all.slice(0, 20).map((t) => quoteName('duckdb', t.name)).join(', ')}${all.length > 20 ? '…' : ''}.` : /INTERRUPT/i.test(m) ? 'Files: the query timed out.' : `Files: ${m.split('\n').filter(Boolean).slice(0, 1).join(' ').split(root).join('').split(slash(root)).join('').slice(0, 400)}`);
    }
    if (r.currentRowCount > H.MAX_ROWS) throw new Error(`Over ${H.MAX_ROWS} rows. Aggregate in SQL first.`);
    const types = r.columnTypes().map(String), names = r.columnNames();
    const cols = names.map((name: string, i: number) => ({ name, type: /\[\]$|^(STRUCT|MAP|LIST|UNION)/.test(types[i]) ? 'object' : NUMBER.test(types[i]) ? 'number' : types[i] === 'BOOLEAN' ? 'boolean' : 'string' }));
    const rows = r.getRowsJson().map((a: any[]) => Object.fromEntries(cols.map((col: Dict, i: number) => {
      const v = a[i];
      if (v === null || v === undefined) return [col.name, null];
      if (col.type === 'number') { const n = H.safeNumber(v); return [col.name, typeof n === 'number' && !Number.isFinite(n) ? null : n]; }
      return [col.name, /WITH TIME ZONE/.test(types[i]) ? moment(v) : v];
    })));
    return { columns: cols, rows, meta: { files: needed.size, bytes: size } };
  } finally { clearTimeout(timer); try { instance.closeSync(); } catch { /* already closed */ } fs.rmSync(spill, { recursive: true, force: true }); }
}
