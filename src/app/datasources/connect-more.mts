// connect-more.mts — ClickHouse, Trino, Amazon Athena and Oracle for dixi-connect.mts (27.12.2026). Redshift speaks the protocol of
// Postgres and is read there; the files of S3 / Google Cloud Storage are in connect-files.mts.
//
// ClickHouse, Trino and Athena are plain HTTP, so they need no library. Oracle has a protocol of its own: `oracledb` in its Thin
// mode, which is JavaScript only (no Oracle client to install), loaded when an Oracle connection is used.
//
// Every value comes back as the other sources give it: a number, true / false, or a text; dates «YYYY-MM-DD», times
// «YYYY-MM-DD HH:MM:SS», and whole numbers above 2^53 as text, because JavaScript would round them without a word.

import type { Dict } from '../types/core.js';
import http from 'node:http';
import https from 'node:https';
import { createRequire } from 'node:module';

const load = createRequire(import.meta.url), { sign } = load('./aws-sign.js');

/** What dixi-connect.mts lends: its limits, its number rule and its guard for SELECT only. */
let H: Dict = {};
export function init(helpers: Dict) { H = helpers; }

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
/** Stopped by the reader who asked (dixi-connect.mts, onStop). */
const stopped = (req: Dict) => !!(req.signal && req.signal.aborted), STOPPED = 'The query was stopped.';
const tooMany = () => new Error(`Over ${H.MAX_ROWS} rows. Aggregate in SQL first.`);

/** One HTTP call. fetch cannot be told to accept the self-signed certificate of an internal server («require»: encrypted, not verified). */
function call(url: string, o: Dict): Promise<{ status: number; headers: Dict; text: string }> {
  return new Promise((resolve, reject) => {
    const u = new URL(url), secure = u.protocol === 'https:';
    const req = (secure ? https : http).request(u, { method: o.method || 'GET', headers: { ...(o.headers || {}), ...(o.body !== undefined ? { 'content-length': Buffer.byteLength(o.body) } : {}) },
      ...(secure ? { rejectUnauthorized: o.verify !== false } : {}) }, (res) => {
      const parts: Buffer[] = [];
      res.on('data', (d) => parts.push(d));
      res.on('error', reject);
      res.on('end', () => resolve({ status: res.statusCode || 0, headers: res.headers, text: Buffer.concat(parts).toString('utf8') }));
    });
    // A long query is silent until its first row: only the time of the whole query ends it.
    req.setTimeout(o.timeoutMs || 60 * 60_000, () => req.destroy(new Error('timed out')));
    req.on('error', reject);
    if (o.signal) { const end = () => req.destroy(new Error(STOPPED)); if (o.signal.aborted) end(); else { o.signal.addEventListener('abort', end, { once: true }); req.on('close', () => o.signal.removeEventListener('abort', end)); } }
    req.end(o.body);
  });
}
/** Address of a server that speaks HTTP, from host, port and the SSL choice. A host typed as https://… is accepted. */
function base(c: Dict, name: string, secure: number, plain: number) {
  const k = c.config, host = String(k.host || '').trim().replace(/^https?:\/\//i, '').replace(/[/?#].*$/, '');
  if (!host) throw new Error(`${name}: host is required.`);
  if (/[@\s]/.test(host)) throw new Error(`${name}: the host must not contain a user name. Enter it in its own field.`);
  const off = String(k.sslMode || 'verify-full').toLowerCase() === 'disable', has = /:\d+$/.test(host);
  return { url: `${off ? 'http' : 'https'}://${host}${has ? '' : ':' + (Number(k.port) || (off ? plain : secure))}`, verify: String(k.sslMode || 'verify-full').toLowerCase() !== 'require' };
}
const basic = (user: string, password: string) => 'Basic ' + Buffer.from(`${user}:${password}`).toString('base64');

// ── ClickHouse (HTTP interface) ───────────────────────────────────────────────
// Its defaults differ from every other source in ways that change NUMBERS, so each query sets them:
//   • an alias wins over the column of the same name, also in WHERE → the column wins;
//   • a LEFT JOIN without a match gives 0 and '' → gives NULL; a total over no rows is 0 → is NULL;
//   • a big whole number or a decimal is a JSON number → is a text, read by our own rule.
const CH_SET: Dict = { prefer_column_name_to_alias: 1, join_use_nulls: 1, aggregate_functions_null_for_empty: 1, cast_keep_nullable: 1, output_format_json_quote_64bit_integers: 1, output_format_json_quote_decimals: 1,
  output_format_json_quote_denormals: 0, date_time_output_format: 'simple', wait_end_of_query: 1 };
const CH_NUMBER = /^(U?Int\d+|Float\d+|BFloat16|Decimal\d*)\b/;
const chSaid = (t: string) => String(t).trim().replace(/^Code: \d+\. DB::Exception: /, '').replace(/\s*\(version [\s\S]*$/, '').slice(0, 500);
export async function queryClickHouse(c: Dict, req: Dict) {
  if (!req.sql) throw new Error('ClickHouse: SQL is empty.');
  const at = base(c, 'ClickHouse', 8443, 8123), sql = H.readOnlySql(req.sql, 'ClickHouse'), ms = req.timeoutMs || 60 * 60_000;
  const go = (readonly: boolean) => {
    // readonly = 2: the server itself refuses everything but reading; settings may still be sent.
    const p = new URLSearchParams({ ...(c.config.database ? { database: c.config.database } : {}), ...CH_SET, ...(readonly ? { readonly: 2 } : {}), ...(req.signal ? { cancel_http_readonly_queries_on_client_close: 1 } : {}), default_format: 'JSONCompact', max_execution_time: Math.ceil(ms / 1000) } as any);
    return call(`${at.url}/?${p}`, { method: 'POST', verify: at.verify, timeoutMs: ms + 30_000, signal: req.signal, body: sql, headers: { 'content-type': 'text/plain; charset=utf-8', 'user-agent': 'dixi',
      'x-clickhouse-user': c.config.user || 'default', ...(c.secret.password ? { 'x-clickhouse-key': c.secret.password } : {}) } });
  };
  let r = await go(true);
  // A user whose profile is read-only already may not set «readonly» again (code 164): the profile does the same.
  if (r.status !== 200 && /\breadonly\b/i.test(r.text) && /164|READONLY/.test(r.text + (r.headers['x-clickhouse-exception-code'] || ''))) r = await go(false);
  if (r.status !== 200) {
    if (/Code: 164\b|\(READONLY\)/.test(r.text)) throw new Error('ClickHouse: this user may not change settings (profile with readonly = 1). Give the user a profile with readonly = 2, or a normal user with SELECT rights only.');
    let text = r.text.trim(); if (text[0] === '{') { try { text = JSON.parse(text).exception || text; } catch { /* the text itself */ } }
    throw new Error(`ClickHouse: ${chSaid(text) || 'HTTP ' + r.status}`);
  }
  let j: Dict;
  try { j = JSON.parse(r.text); } catch { throw new Error('ClickHouse: the answer is not JSON. Check the host and the port (HTTP interface: 8443 with TLS, 8123 without). Leave FORMAT out of the query.'); }
  if (j.exception) throw new Error(`ClickHouse: ${chSaid(j.exception)}`);                  // it broke off after the answer had begun
  if (!Array.isArray(j.meta)) throw new Error('ClickHouse: the statement returned no result set.');
  const types = j.meta.map((m: Dict) => String(m.type).replace(/^(?:(?:Nullable|LowCardinality)\()+/, ''));
  const cols = j.meta.map((m: Dict, i: number) => ({ name: m.name, type: CH_NUMBER.test(types[i]) ? 'number' : /^Bool/.test(types[i]) ? 'boolean' : /^(Array|Map|Tuple|Nested|JSON|Object)/.test(types[i]) ? 'object' : 'string' }));
  if (j.data.length > H.MAX_ROWS) throw tooMany();
  const rows = j.data.map((a: any[]) => Object.fromEntries(cols.map((col: Dict, i: number) => [col.name, a[i] === null ? null : col.type === 'number' ? H.safeNumber(a[i]) : a[i]])));
  return { columns: cols, rows, meta: { bytesRead: (j.statistics || {}).bytes_read } };
}

// ── Trino (also Starburst): POST /v1/statement, then follow nextUri ────────────
/** JSON of Trino writes a bigint as a plain number: read the ones JavaScript cannot hold from their text. */
function bigJson(text: string) {
  return (JSON.parse as any)(text, (_k: string, v: any, ctx: Dict) => (typeof v === 'number' && Number.isInteger(v) && !Number.isSafeInteger(v) && ctx && /^-?\d+$/.test(ctx.source || '') ? ctx.source : v));
}
const TR_NUMBER = /^(tinyint|smallint|integer|int|bigint|real|double|decimal|numeric|float)\b/i;
/** «2026-01-31 08:05:00.000» → without the zeros of a second nobody asked for. */
const plainTime = (v: any) => (typeof v === 'string' ? v.replace(/^(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2})\.0+(?=$| )/, '$1') : v);
const typed = (type: string, v: any) => (v === null || v === undefined ? null : TR_NUMBER.test(type) ? H.safeNumber(v) : /^boolean/i.test(type) ? v === true || v === 'true' : /^timestamp/i.test(type) ? plainTime(v) : v);
const kindOf = (type: string) => (TR_NUMBER.test(type) ? 'number' : /^boolean/i.test(type) ? 'boolean' : /^(array|map|row|json)\b/i.test(type) ? 'object' : 'string');
export async function queryTrino(c: Dict, req: Dict) {
  if (!req.sql) throw new Error('Trino: SQL is empty.');
  if (!c.config.user) throw new Error('Trino: user is required.');
  const at = base(c, 'Trino', 443, 8080), root = new URL(at.url), end = Date.now() + (req.timeoutMs || 60 * 60_000);
  if ((c.secret.password || c.secret.token) && root.protocol !== 'https:') throw new Error('Trino: a password or a token is sent over https only. Choose an SSL mode other than "disable".');
  const headers: Dict = { 'x-trino-user': c.config.user, 'x-trino-source': 'dixi', 'x-trino-client-info': 'dixi', 'user-agent': 'dixi', ...(c.config.catalog ? { 'x-trino-catalog': c.config.catalog } : {}), ...(c.config.schema ? { 'x-trino-schema': c.config.schema } : {}),
    ...(c.secret.token ? { authorization: `Bearer ${c.secret.token}` } : c.secret.password ? { authorization: basic(c.config.user, c.secret.password) } : {}) };
  const ask = async (url: string, o: Dict) => {
    for (let n = 0; ; n++) {
      const r = await call(url, { ...o, headers, verify: at.verify, timeoutMs: 120_000 });
      if ([429, 502, 503, 504].includes(r.status) && n < 20 && Date.now() < end) { await sleep(Math.min(3000, 200 * (n + 1))); continue; }       // the protocol asks for this
      if (r.status !== 200) throw new Error(`Trino: HTTP ${r.status}${r.text ? ' — ' + r.text.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 300) : ''}`);
      try { return bigJson(r.text); } catch { throw new Error('Trino: the answer is not JSON. Check the host and the port.'); }
    }
  };
  // Behind a proxy the server may name an address of its own network. Only the path is taken, so the password never goes to another host.
  const here = (next: string) => { const u = new URL(next, root); return root.origin + u.pathname + u.search; };
  let j = await ask(`${root.origin}/v1/statement`, { method: 'POST', body: H.readOnlySql(req.sql, 'Trino') }), cols: any[] | null = null, wait = 50;
  const rows: Dict[] = [];
  for (;;) {
    if (j.error) { const e = new Error(`Trino: ${String(j.error.message || j.error.errorName).slice(0, 500)}`) as any; const l = j.error.errorLocation; if (l && l.lineNumber === 1) e.position = l.columnNumber; else if (l) e.lineNumber = l.lineNumber; throw e; }
    if (!cols && j.columns) cols = j.columns.map((x: Dict) => ({ name: x.name, raw: String(x.type), type: kindOf(String(x.type)) }));
    for (const a of j.data || []) { rows.push(Object.fromEntries(cols!.map((col, i) => [col.name, typed(col.raw, a[i])]))); if (rows.length > H.MAX_ROWS) { if (j.nextUri) call(here(j.nextUri), { method: 'DELETE', headers, verify: at.verify }).catch(() => {}); throw tooMany(); } }
    if (!j.nextUri) break;
    if (stopped(req) || Date.now() > end) { await call(here(j.nextUri), { method: 'DELETE', headers, verify: at.verify }).catch(() => {}); throw new Error(stopped(req) ? STOPPED : 'Trino: the query timed out.'); }
    if (j.data) wait = 50; else { await sleep(wait); wait = Math.min(1000, wait * 1.5); }
    j = await ask(here(j.nextUri), {});
  }
  if (!cols) throw new Error('Trino: the statement returned no result set.');
  return { columns: cols.map(({ name, type }) => ({ name, type })), rows, meta: { queryId: j.id } };
}

// ── Amazon Athena: start, wait, read page by page ──────────────────────────────
export async function queryAthena(c: Dict, req: Dict) {
  if (!req.sql) throw new Error('Athena: SQL is empty.');
  const k = c.config;
  if (!k.region || !k.accessKeyId || !c.secret.secretAccessKey) throw new Error('Athena: region, access key ID and secret access key are required.');
  const url = (process.env.DIXI_ATHENA_URL || `https://athena.${k.region}.${/^cn-/.test(k.region) ? 'amazonaws.com.cn' : 'amazonaws.com'}`).replace(/\/+$/, '') + '/';
  const api = async (what: string, body: Dict) => {
    const text = JSON.stringify(body);
    for (let n = 0; ; n++) {
      const headers = sign({ method: 'POST', url, region: k.region, service: 'athena', accessKeyId: k.accessKeyId, secretAccessKey: c.secret.secretAccessKey, sessionToken: c.secret.sessionToken, body: text,
        headers: { 'content-type': 'application/x-amz-json-1.1', 'x-amz-target': `AmazonAthena.${what}` } });
      const res = await fetch(url, { method: 'POST', headers, body: text }), j: Dict = await res.json().catch(() => ({}));
      if (res.ok) return j;
      const code = String(j.__type || '').split('#').pop() || `HTTP ${res.status}`;
      if (/Throttl|TooManyRequests/i.test(code) && n < 8) { await sleep(500 * 2 ** Math.min(n, 4)); continue; }
      throw new Error(`Athena: ${code} — ${String(j.message || j.Message || '').slice(0, 400)}`);
    }
  };
  const id = (await api('StartQueryExecution', { QueryString: H.readOnlySql(req.sql, 'Athena'), WorkGroup: k.workgroup || 'primary', QueryExecutionContext: { Catalog: k.catalog || 'AwsDataCatalog', ...(k.schema ? { Database: k.schema } : {}) },
    ...(k.outputLocation ? { ResultConfiguration: { OutputLocation: k.outputLocation } } : {}) })).QueryExecutionId;
  const end = Date.now() + (req.timeoutMs || 60 * 60_000);
  for (let wait = 300; ; wait = Math.min(3000, wait * 1.4)) {
    await sleep(wait);
    const q = (await api('GetQueryExecution', { QueryExecutionId: id })).QueryExecution || {}, s = q.Status || {};
    if (s.State === 'SUCCEEDED') break;
    if (s.State === 'FAILED' || s.State === 'CANCELLED') throw new Error(`Athena: ${s.StateChangeReason || s.State}`.slice(0, 500));
    if (stopped(req) || Date.now() > end) { await api('StopQueryExecution', { QueryExecutionId: id }).catch(() => {}); throw new Error(stopped(req) ? STOPPED : 'Athena: the query timed out.'); }
  }
  let cols: any[] | null = null, token: any = null;
  const rows: Dict[] = [];
  do {
    const r = await api('GetQueryResults', { QueryExecutionId: id, MaxResults: 1000, ...(token ? { NextToken: token } : {}) }), set = r.ResultSet || {};
    let data = set.Rows || [];
    if (!cols) {
      cols = ((set.ResultSetMetadata || {}).ColumnInfo || []).map((x: Dict) => ({ name: x.Name, raw: String(x.Type), type: kindOf(String(x.Type)) }));
      data = data.slice(1);                                    // the first line of a SELECT repeats the names
    }
    for (const a of data) { rows.push(Object.fromEntries(cols!.map((col, i) => { const v = (a.Data || [])[i] || {}; return [col.name, typed(col.raw, 'VarCharValue' in v ? v.VarCharValue : null)]; }))); if (rows.length > H.MAX_ROWS) throw tooMany(); }
    token = r.NextToken;
  } while (token);
  return { columns: cols!.map(({ name, type }) => ({ name, type })), rows, meta: { queryId: id } };
}

// ── Oracle (Thin mode of node-oracledb, Oracle Database 12.1 and later) ─────────
/** A date or time as text. The server writes it in the format of the session; a Date (or its text «Sat Jan 31 2026 08:05:00 GMT…»), should the
 *  driver make one, holds the clock of the database in the time zone of this process. */
function oraTime(v: any, zoned: boolean) {
  if (typeof v === 'string' && /^-?\d{4}-\d{2}-\d{2}/.test(v)) return plainTime(v).replace(/^(.{19})\.0+(?=[+-])/, '$1');
  const d = new Date(v), two = (n: number) => String(n).padStart(2, '0');
  if (Number.isNaN(d.getTime())) return String(v);
  return zoned ? d.toISOString() : `${String(d.getFullYear()).padStart(4, '0')}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`;
}
const ORACLE_AGAIN = 5, ORACLE_WAIT_MS = 1000;
export async function queryOracle(c: Dict, req: Dict) {
  if (!req.sql) throw new Error('Oracle: SQL is empty.');
  const k = c.config, tls = !!k.sslMode && String(k.sslMode).toLowerCase() !== 'disable';
  if (!k.host || !k.database || !k.user) throw new Error('Oracle: host, service name and user are required.');
  const db: any = load('oracledb'), ms = req.timeoutMs || 60 * 60_000;
  const conn = await db.getConnection({ user: k.user, password: c.secret.password || '', connectString: `${tls ? 'tcps' : 'tcp'}://${k.host}:${Number(k.port) || (tls ? 2484 : 1521)}/${k.database}`,
    ...(tls ? { sslServerDNMatch: String(k.sslMode).toLowerCase() === 'verify-full' } : {}), connectTimeout: 20, transportConnectTimeout: 20 });
  const forget = H.onStop(req, () => conn.break());
  try {
    conn.callTimeout = ms;
    conn.module = 'dixi';
    // The format the server writes and READS dates in: '2026-01-31' in a query is then the date every other source would take it for.
    await conn.execute(`ALTER SESSION SET NLS_DATE_FORMAT = 'YYYY-MM-DD HH24:MI:SS' NLS_TIMESTAMP_FORMAT = 'YYYY-MM-DD HH24:MI:SS.FF' NLS_TIMESTAMP_TZ_FORMAT = 'YYYY-MM-DD HH24:MI:SS.FFTZH:TZM' NLS_NUMERIC_CHARACTERS = '.,'`);
    const text = new Set([db.DB_TYPE_DATE, db.DB_TYPE_TIMESTAMP, db.DB_TYPE_TIMESTAMP_TZ, db.DB_TYPE_TIMESTAMP_LTZ, db.DB_TYPE_NUMBER, db.DB_TYPE_CLOB, db.DB_TYPE_NCLOB, db.DB_TYPE_LONG]);
    const sql = H.readOnlySql(req.sql, 'Oracle'), opts = { outFormat: db.OUT_FORMAT_ARRAY, maxRows: H.MAX_ROWS + 1, fetchArraySize: 1000, prefetchRows: 1000,
      fetchTypeHandler: (m: Dict) => (text.has(m.dbType) ? { type: db.STRING } : m.dbType === db.DB_TYPE_BLOB || m.dbType === db.DB_TYPE_RAW ? { type: db.BUFFER } : undefined) };
    // ORA-01466: the table was created or changed so recently that the snapshot of this transaction is older. Oracle's own advice is to end the
    // transaction and ask again. Every try is read only, and all of them together stay within the time limit of the query.
    const until = Date.now() + ms;
    let r: any;
    for (let again = 0; ; again++) {
      await conn.execute('SET TRANSACTION READ ONLY');
      try { r = await conn.execute(sql, [], opts); break; } catch (e: any) {
        if (e.code !== 'ORA-01466' || again >= ORACLE_AGAIN || until - Date.now() <= ORACLE_WAIT_MS) throw e;
        await conn.rollback();
        await sleep(ORACLE_WAIT_MS);
        conn.callTimeout = Math.max(1, until - Date.now());
      }
    }
    if (!r.metaData) throw new Error('Oracle: the statement returned no result set.');
    if (r.rows.length > H.MAX_ROWS) throw tooMany();
    const numbers = new Set([db.DB_TYPE_NUMBER, db.DB_TYPE_BINARY_DOUBLE, db.DB_TYPE_BINARY_FLOAT, db.DB_TYPE_BINARY_INTEGER]), times = new Set([db.DB_TYPE_DATE, db.DB_TYPE_TIMESTAMP, db.DB_TYPE_TIMESTAMP_TZ, db.DB_TYPE_TIMESTAMP_LTZ]);
    const cols = r.metaData.map((m: Dict) => ({ name: m.name, type: numbers.has(m.dbType) ? 'number' : m.dbType === db.DB_TYPE_BOOLEAN ? 'boolean' : 'string' }));
    r.rows.forEach((a: any[]) => r.metaData.forEach((m: Dict, i: number) => { if (a[i] !== null && a[i] !== undefined && times.has(m.dbType)) a[i] = oraTime(a[i], m.dbType === db.DB_TYPE_TIMESTAMP_TZ); }));
    // A DATE of Oracle always carries a time. When it is midnight in every row, the column holds days.
    const days = r.metaData.map((m: Dict, i: number) => m.dbType === db.DB_TYPE_DATE && r.rows.every((a: any[]) => a[i] === null || / 00:00:00$/.test(a[i])));
    const rows = r.rows.map((a: any[]) => Object.fromEntries(cols.map((col: Dict, i: number) => {
      const v = a[i];
      return [col.name, v === null || v === undefined ? null : col.type === 'number' ? H.safeNumber(v) : days[i] ? v.slice(0, 10) : Buffer.isBuffer(v) ? v.toString('base64') : v];
    })));
    return { columns: cols, rows, meta: {} as Dict };
  } finally {
    forget();
    await conn.rollback().catch(() => {});
    await conn.close().catch(() => {});
  }
}
