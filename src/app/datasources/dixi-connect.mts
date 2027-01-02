// dixi-connect.mts — a single gateway for fetching data for self-refreshing reports, wherever the source lives.
//
// Before 12.12.2026 the engine only knew Databricks: a report package brought its own `databricks-config.mjs`, and the app
// passed DATABRICKS_* via environment variables. This file adds a common layer: connections declared on the
// Connections page (admin), each query of a package picks one connection, and every source returns the SAME shape
//     { columns: [{ name, type }], rows: [ { column: value } ], meta: { … } }
//
// Databricks, BigQuery, Sheets and URL use only Node 22's built-in fetch + crypto. Postgres and MySQL
// need to speak their own protocols (SCRAM / caching_sha2 auth, TLS, data types), so they use the two
// standard libraries `pg` (Redshift too) and `mysql2`, SQL Server uses `mssql` (TDS protocol) and Oracle `oracledb` — versions pinned
// in package.json, loaded LAZILY when needed. Snowflake, ClickHouse, Trino and Athena are HTTP, no library needed (connect-more.mts).
// CSV / Parquet files of S3 and Google Cloud Storage are asked with DuckDB (connect-files.mts).
//
// Two ways to use it:
//   1. A package with NO code — spec.json declares `{ label, connection, file: 'queries/x.sql' }` or
//      `{ label, connection, range: 'Sheet1!A:Z' }`; the engine calls dixi-query.mjs, which writes <label>.json.
//   2. A package with its own .mjs code — `const { query } = await import(process.env.DIXI_LIB)` then
//      `await query({ sql: '…' })` (the connection comes from DIXI_CONN, which the engine sets for that exact query).

import type { Dict } from '../types/core.js';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';

// Many files of one SharePoint / OneDrive folder as one table.
const folder = createRequire(import.meta.url)('./connect-folder.js');
const parseCsv = createRequire(import.meta.url)('../lib/csv.js').readCsv;
import { init as initMore, queryClickHouse, queryTrino, queryAthena, queryOracle } from './connect-more.mjs';
import { init as initFiles, queryFiles } from './connect-files.mjs';

export const TYPES = ['databricks', 'bigquery', 'gsheet', 'http', 'postgres', 'mysql', 'sqlserver', 'snowflake', 'excel365', 'clickhouse', 'redshift', 'oracle', 'trino', 'athena', 'files'];
// Signed-in connections (connect-oauth.js): the engine puts a short-lived ACCESS token in secret.accessToken —
// never the refresh token. Each driver below uses it instead of its fixed secret when it is there.
const MAX_ROWS = Number(process.env.DIXI_MAX_ROWS || 2_000_000);

// ── utilities ───────────────────────────────────────────────────────────────
const sleep = (ms: number | undefined) => new Promise<void>((r) => setTimeout(r, ms));
async function readJson(res: Response, source: string) {
  const text = await res.text();
  let j = null;
  try { j = text ? JSON.parse(text) : {}; } catch { /* not JSON */ }
  if (!res.ok) {
    const msg = (j && (j.error_description || (j.error && (j.error.message || j.error)) || j.message)) || text.slice(0, 300);
    throw new Error(`${source}: HTTP ${res.status} — ${typeof msg === 'string' ? msg : JSON.stringify(msg).slice(0, 300)}`);
  }
  if (j === null) throw new Error(`${source}: response is not JSON`);
  return j;
}
function parseSaKey(raw: string | Dict): Dict {
  let k = raw as Dict;
  if (typeof raw === 'string') {
    try { k = JSON.parse(raw); } catch { throw new Error('Service account key is not valid JSON.'); }
  }
  if (!k || !k.client_email || !k.private_key) throw new Error('Service account key is missing client_email / private_key.');
  return k;
}

// ── Google: service account → access token (JWT RS256) ───────────────────────
const _gTok = new Map();
// Always Google's own address. The pasted key names one too (token_uri), but whoever pastes the key would choose where this server sends a request.
const googleTokenUrl = () => process.env.DIXI_GOOGLE_TOKEN_URL || 'https://oauth2.googleapis.com/token';
async function googleToken(saRaw: any, scope: string) {
  const sa = parseSaKey(saRaw);
  const key = `${sa.client_email}|${scope}`;
  const c = _gTok.get(key);
  if (c && c.het > Date.now() + 60_000) return c.tok;
  const now = Math.floor(Date.now() / 1000);
  const b64 = (o: Dict) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const unsigned = `${b64({ alg: 'RS256', typ: 'JWT' })}.${b64({
    iss: sa.client_email, scope, aud: googleTokenUrl(), iat: now, exp: now + 3600,
  })}`;
  const sig = crypto.createSign('RSA-SHA256').update(unsigned).sign(sa.private_key).toString('base64url');
  const res = await fetch(googleTokenUrl(), {
    method: 'POST', redirect: 'error', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${unsigned}.${sig}` }),
  });
  const j = await readJson(res, 'Google token');
  _gTok.set(key, { tok: j.access_token, het: Date.now() + (Number(j.expires_in) || 3600) * 1000 });
  return j.access_token;
}

// ── Databricks: SQL Statement Execution API ───────────────────────────────────
async function dbxToken(c: Dict) {
  if (c.secret.accessToken) return c.secret.accessToken;      // signed in with Databricks
  if (c.secret.token) return c.secret.token;
  if (!c.config.clientId || !c.secret.clientSecret) throw new Error('Databricks: enter a token, or client ID + client secret.');
  const res = await fetch(`https://${c.config.host}/oidc/v1/token`, {
    method: 'POST',
    headers: {
      'content-type': 'application/x-www-form-urlencoded',
      authorization: 'Basic ' + Buffer.from(`${c.config.clientId}:${c.secret.clientSecret}`).toString('base64'),
    },
    body: new URLSearchParams({ grant_type: 'client_credentials', scope: 'all-apis' }),
  });
  return (await readJson(res, 'Databricks OAuth')).access_token;
}
const DBX_TYPE: Dict = { INT: 'number', BIGINT: 'number', SMALLINT: 'number', TINYINT: 'number', LONG: 'number', SHORT: 'number', BYTE: 'number',
  DOUBLE: 'number', FLOAT: 'number', DECIMAL: 'number', BOOLEAN: 'boolean' };
/** A question of a reader (ask-worker.mts) can be stopped: they chose another filter, or closed the page. `stop` ends it AT THE SOURCE, where it would
 *  go on and cost money. → the function that forgets about it */
function onStop(req: Dict, stop: () => any) {
  const s: AbortSignal | undefined = req.signal, f = () => { Promise.resolve().then(stop).catch(() => { /* it may be over already */ }); };
  if (!s) return () => {};
  if (s.aborted) f(); else s.addEventListener('abort', f, { once: true });
  return () => s.removeEventListener('abort', f);
}
const stopped = (req: Dict) => !!(req.signal && req.signal.aborted), STOPPED = 'The query was stopped.';
/** Waiting for a source that works: a reader looks at the screen, a refresh does not. */
const pause = (req: Dict, n: number, ms: number) => sleep(req.signal ? Math.min(1000, 150 * 1.4 ** n) : ms);
async function queryDatabricks(c: Dict, req: Dict) {
  if (!req.sql) throw new Error('Databricks: SQL is empty.');
  const host = String(c.config.host || '').replace(/^https?:\/\//, '').replace(/\/+$/, '');
  if (!host || !c.config.warehouseId) throw new Error('Databricks: host and SQL warehouse ID are required.');
  const statement = readOnlySql(req.sql, 'Databricks');
  const tok = await dbxToken({ ...c, config: { ...c.config, host } });
  const H = { authorization: `Bearer ${tok}`, 'content-type': 'application/json' };
  let st = await readJson(await fetch(`https://${host}/api/2.0/sql/statements`, {
    method: 'POST', headers: H,
    body: JSON.stringify({ statement, warehouse_id: c.config.warehouseId, wait_timeout: req.signal ? '0s' : '50s',      // 0 s: the number of the statement comes at once, and without it nobody can stop it
      on_wait_timeout: 'CONTINUE', disposition: req.signal ? 'INLINE' : 'EXTERNAL_LINKS', format: 'JSON_ARRAY',
      ...(c.config.catalog ? { catalog: c.config.catalog } : {}), ...(c.config.schema ? { schema: c.config.schema } : {}) }),
  }), 'Databricks');
  const deadline = Date.now() + (req.timeoutMs || 60 * 60_000);
  for (let n = 0; ['PENDING', 'RUNNING'].includes(st.status && st.status.state); n++) {
    if (stopped(req) || Date.now() > deadline) {
      await fetch(`https://${host}/api/2.0/sql/statements/${st.statement_id}/cancel`, { method: 'POST', headers: H }).catch(() => {});
      throw new Error(stopped(req) ? STOPPED : 'Databricks: statement timed out');
    }
    await pause(req, n, 3000);
    st = await readJson(await fetch(`https://${host}/api/2.0/sql/statements/${st.statement_id}`, { headers: H }), 'Databricks');
  }
  if (st.status.state !== 'SUCCEEDED') throw new Error(`Databricks: ${st.status.state} — ${(st.status.error && st.status.error.message) || ''}`.trim());
  const cols = ((st.manifest && st.manifest.schema && st.manifest.schema.columns) || [])
    .map((x: Dict) => ({ name: x.name, type: DBX_TYPE[String(x.type_name).toUpperCase()] || 'string' }));
  const rows: any = [];
  const addRows = (arr: any) => {
    for (const a of arr || []) {
      const o: Dict = {};
      cols.forEach((col: Dict, i: string | number) => { const v = a[i]; o[col.name] = v === null ? null : col.type === 'number' ? Number(v) : col.type === 'boolean' ? v === 'true' : v; });
      rows.push(o);
      if (rows.length > MAX_ROWS) throw new Error(`Over ${MAX_ROWS} rows. Aggregate in SQL first.`);
    }
  };
  // EXTERNAL_LINKS: each chunk is a signed download URL; do NOT send the token with it (sending it gets rejected).
  let chunk = st.result;
  while (chunk) {
    for (const l of chunk.external_links || []) {
      const r = await fetch(l.external_link);
      if (!r.ok) throw new Error(`Databricks chunk: HTTP ${r.status}`);
      addRows(await r.json());
    }
    if (chunk.data_array) addRows(chunk.data_array);
    const next = chunk.next_chunk_internal_link || (chunk.external_links && chunk.external_links.length
      && chunk.external_links[chunk.external_links.length - 1].next_chunk_internal_link);
    chunk = next ? await readJson(await fetch(`https://${host}${next}`, { headers: H }), 'Databricks') : null;
  }
  return { columns: cols, rows, meta: { statementId: st.statement_id } };
}

// ── BigQuery: jobs.query + getQueryResults ────────────────────────────────────
const BQ_TYPE: Dict = { INTEGER: 'number', INT64: 'number', FLOAT: 'number', FLOAT64: 'number', NUMERIC: 'number', BIGNUMERIC: 'number',
  BOOLEAN: 'boolean', BOOL: 'boolean' };
function bqValue(f: Dict, v: any): any {
  if (v === null || v === undefined) return null;
  if (f.mode === 'REPEATED') return (v || []).map((x: Dict) => bqValue({ ...f, mode: 'NULLABLE' }, x.v));
  if (f.type === 'RECORD' || f.type === 'STRUCT') return Object.fromEntries((f.fields || []).map((g: Dict, i: string | number) => [g.name, bqValue(g, v.f[i].v)]));
  const t = BQ_TYPE[f.type];
  if (t === 'number') return Number(v);
  if (t === 'boolean') return v === 'true';
  if (f.type === 'TIMESTAMP') return new Date(Number(v) * 1000).toISOString();
  return v;
}
async function queryBigQuery(c: Dict, req: Dict) {
  if (!req.sql) throw new Error('BigQuery: SQL is empty.');
  const sa = c.secret.accessToken ? null : parseSaKey(c.secret.serviceAccountJson);
  const project = c.config.projectId || (sa && sa.project_id);
  if (!project) throw new Error('BigQuery: project ID is required.');
  const tok = c.secret.accessToken || await googleToken(sa, 'https://www.googleapis.com/auth/bigquery.readonly');
  const H = { authorization: `Bearer ${tok}`, 'content-type': 'application/json' };
  const base = `https://bigquery.googleapis.com/bigquery/v2/projects/${encodeURIComponent(project)}`;
  let j = await readJson(await fetch(`${base}/queries`, {
    method: 'POST', headers: H,
    body: JSON.stringify({ query: req.sql, useLegacySql: false, timeoutMs: req.signal ? 500 : 50_000, ...(req.maxBytes ? { maximumBytesBilled: String(req.maxBytes) } : {}), maxResults: 50_000,
      ...(c.config.location ? { location: c.config.location } : {}) }),
  }), 'BigQuery');
  const job = j.jobReference;
  const locationArg = job.location ? `&location=${encodeURIComponent(job.location)}` : '';
  const deadline = Date.now() + (req.timeoutMs || 60 * 60_000);
  while (!j.jobComplete) {
    if (stopped(req) || Date.now() > deadline) {
      // The token of a query may only read, and that is not enough to stop a job: this one is asked for at this moment and for nothing else.
      const may = sa && await googleToken(sa, 'https://www.googleapis.com/auth/bigquery').catch(() => '');
      await fetch(`${base}/jobs/${job.jobId}/cancel${job.location ? `?location=${encodeURIComponent(job.location)}` : ''}`, { method: 'POST', headers: may ? { ...H, authorization: `Bearer ${may}` } : H }).catch(() => {});
      throw new Error(stopped(req) ? STOPPED : 'BigQuery: job timed out');
    }
    j = await readJson(await fetch(`${base}/queries/${job.jobId}?timeoutMs=${req.signal ? 1000 : 50000}&maxResults=50000${locationArg}`, { headers: H }), 'BigQuery');
  }
  const fields = (j.schema && j.schema.fields) || [];
  const cols = fields.map((f: Dict) => ({ name: f.name, type: f.mode === 'REPEATED' || f.type === 'RECORD' ? 'object' : (BQ_TYPE[f.type] || 'string') }));
  const rows: any[] = [];
  for (;;) {
    for (const r of j.rows || []) {
      rows.push(Object.fromEntries(fields.map((f: Dict, i: string | number) => [f.name, bqValue(f, r.f[i].v)])));
      if (rows.length > MAX_ROWS) throw new Error(`Over ${MAX_ROWS} rows. Aggregate in SQL first.`);
    }
    if (!j.pageToken) break;
    j = await readJson(await fetch(`${base}/queries/${job.jobId}?maxResults=50000&pageToken=${encodeURIComponent(j.pageToken)}${locationArg}`, { headers: H }), 'BigQuery');
  }
  return { columns: cols, rows, meta: { jobId: job.jobId, bytesProcessed: Number(j.totalBytesProcessed || 0) || undefined } };
}

// ── Google Sheets: values.get, the first row holds the column names ───────────
function tableFromArray(values: any[], hasHeader: boolean) {
  const grid = values || [];
  const width = grid.reduce((n: number, r: any) => Math.max(n, r.length), 0);
  let name = hasHeader && grid.length ? grid[0].map((x: any, i: number) => String(x ?? '').trim() || `col${i + 1}`) : [];
  for (let i = name.length; i < width; i++) name.push(`col${i + 1}`);
  const seen: Dict = {};
  name = name.map((t: string | number) => (seen[t] = (seen[t] || 0) + 1) > 1 ? `${t}_${seen[t]}` : t);    // duplicate names → _2, _3
  const data = (hasHeader ? grid.slice(1) : grid).filter((r: any[]) => r.some((x: string | null | undefined) => x !== '' && x !== null && x !== undefined));
  const rows = data.map((r: Dict) => Object.fromEntries(name.map((t: any, i: string | number) => [t, r[i] === undefined || r[i] === '' ? null : r[i]])));
  const columns = name.map((t: string | number) => ({ name: t, type: rows.every((o: Dict) => o[t] === null || typeof o[t] === 'number') && rows.some((o: Dict) => o[t] !== null) ? 'number' : 'string' }));
  return { columns, rows };
}
async function queryGSheet(c: Dict, req: Dict) {
  const id = req.spreadsheetId || c.config.spreadsheetId;
  const range = req.range || c.config.range;
  if (!id || !range) throw new Error('Google Sheets: spreadsheet ID and range are required (e.g. Sheet1!A:Z).');
  if (c.config.authMode === 'public') return queryGSheetPublic(id, range, req);
  const tok = c.secret.accessToken || await googleToken(c.secret.serviceAccountJson, 'https://www.googleapis.com/auth/spreadsheets.readonly');
  const j = await readJson(await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(id)}/values/${encodeURIComponent(range)}`
    + '?valueRenderOption=UNFORMATTED_VALUE&dateTimeRenderOption=FORMATTED_STRING', { headers: { authorization: `Bearer ${tok}` } }), 'Google Sheets');
  const t = tableFromArray(j.values, req.header !== false);
  return { ...t, meta: { spreadsheetId: id, range: j.range } };
}

/** «Public link»: a sheet shared as «Anyone with the link — Viewer», read as CSV without any key. Range «Sheet1!A:F»,
 *  «Sheet1» or «A1:F50» (first sheet). A private sheet answers with a redirect to Google sign-in: said plainly. */
async function queryGSheetPublic(id: string, range: any, req: Dict) {
  const r = String(range);
  const i = r.lastIndexOf('!');
  const isCellRef = (s: string) => /^\$?[A-Z]{1,3}\$?\d*(:\$?[A-Z]{1,3}\$?\d*)?$/i.test(s);
  const sheet = i >= 0 ? r.slice(0, i).replace(/^'|'$/g, '').replace(/''/g, "'") : (isCellRef(r) ? '' : r);
  const cells = i >= 0 ? r.slice(i + 1) : (isCellRef(r) ? r : '');
  const url = `${process.env.DIXI_GSHEET_PUBLIC_URL || 'https://docs.google.com/spreadsheets/d/'}${encodeURIComponent(id)}/gviz/tq?tqx=out:csv&headers=1`
    + (sheet ? `&sheet=${encodeURIComponent(sheet)}` : '') + (cells ? `&range=${encodeURIComponent(cells)}` : '');
  const res = await fetch(url, { redirect: 'manual' });
  if (res.status >= 300 && res.status < 400 || res.status === 401 || res.status === 403
    || /text\/html/i.test(res.headers.get('content-type') || '')) {
    throw new Error('Google Sheets (public link): the sheet is not shared publicly. In Google Sheets: Share → General access → "Anyone with the link" → Viewer. Alternatively, use Google sign-in.');
  }
  if (res.status === 404) throw new Error('Google Sheets (public link): spreadsheet not found. Check the link.');
  if (!res.ok) throw new Error(`Google Sheets (public link): HTTP ${res.status}${res.status === 400 ? '. Check the sheet name and range.' : ''}`);
  const text = (await res.text()).replace(/^\uFEFF/, '');
  const arrays = parseCsv(text, ',').map((row: any[]) => row.map((x: string) => (x !== '' && /^-?\d+(\.\d+)?$/.test(x.trim()) ? Number(x) : x)));
  return { ...tableFromArray(arrays, req.header !== false), meta: { spreadsheetId: id, range: r, mode: 'public' } };
}

// ── URL CSV / JSON ────────────────────────────────────────────────────────────
/** A quotation mark opens a quoted cell only where the cell starts: in `Pipe 5" long` it is a character. Opened in the middle, it ran to
 *  the next one and swallowed the rows between them. */
async function queryHttp(c: Dict, req: Dict) {
  let url = c.config.url || '';
  // path is only a RELATIVE path under the base URL: an absolute URL / «//other-host» would send the secret header elsewhere.
  if (req.path && /^([a-z][a-z0-9+.-]*:|\/\/|\\)/i.test(String(req.path))) throw new Error('Path must be relative to the connection URL.');
  if (req.path) {
    // A query's "path" may only go DOWN from the connection's URL: an absolute URL or //host would let a package
    // send requests anywhere (other hosts, the internal network) with the connection's auth header.
    const base = new URL(url.endsWith('/') ? url : url + '/');
    const targetUrl = new URL(req.path, base);
    if (targetUrl.origin !== base.origin || !targetUrl.pathname.startsWith(base.pathname)) throw new Error('"path" must be within the connection URL.');
    url = targetUrl.href;
  }
  if (req.path && new URL(url).host !== new URL(c.config.url).host) throw new Error('Path must be on the connection host.');
  if (!/^https:\/\//i.test(url)) throw new Error('URL must start with https://');
  const headers: Dict = {};
  if (c.config.headerName && c.secret.headerValue) headers[c.config.headerName] = c.secret.headerValue;
  let res;
  try { res = await fetch(url, { headers, redirect: 'error' }); }   // do not follow redirects: the secret header must not travel on to another host
  catch (e) {
    // «fetch failed» says nothing. Say where the address sends people and what to do instead.
    if (!/redirect/i.test(String(e.cause && e.cause.message || e.message))) throw e;
    let rangeEnd = '';
    try { const r2 = await fetch(url, { headers, redirect: 'manual' }); rangeEnd = r2.headers.get('location') || ''; } catch (x) { /* only for the message */ }
    let blockEnd = rangeEnd;
    try { const t = new URL(rangeEnd, url); blockEnd = t.host === new URL(url).host ? t.pathname : t.host + t.pathname; } catch (x) { /* keep as is */ }
    throw new Error(`URL: the address redirects${blockEnd ? ' to ' + blockEnd.slice(0, 120) : ''}. Redirects are not followed, so that the auth header is not sent to another address. `
      + 'Use the final address, or add "path" to the query.'
      + (/docs\.google\.com\/spreadsheets/i.test(url) ? ' For a Google Sheet, use the Google Sheets connection type with "Public link".' : ''));
  }
  if (!res.ok) throw new Error(`URL: HTTP ${res.status}`);
  const fmt = req.format || c.config.format || (/json/i.test(res.headers.get('content-type') || '') ? 'json' : 'csv');
  if (fmt === 'json') {
    let j = await res.json();
    for (const k of String(req.rowsPath || c.config.rowsPath || '').split('.').filter(Boolean)) j = j == null ? j : j[k];
    if (!Array.isArray(j)) throw new Error('JSON: rows are not a list. Set "JSON rows path" (e.g. data.items).');
    const name = [...new Set(j.flatMap((o) => (o && typeof o === 'object' ? Object.keys(o) : [])))];
    return { columns: name.map((t) => ({ name: t, type: j.every((o) => o[t] == null || typeof o[t] === 'number') ? 'number' : 'string' })), rows: j, meta: { url } };
  }
  const text = (await res.text()).replace(/^\uFEFF/, '');
  const sep = c.config.delimiter || (text.split('\n')[0].split(';').length > text.split('\n')[0].split(',').length ? ';' : ',');
  const arrays = parseCsv(text, sep).map((r: any[]) => r.map((x: string) => (x !== '' && /^-?\d+(\.\d+)?$/.test(x.trim()) ? Number(x) : x)));
  return { ...tableFromArray(arrays, true), meta: { url } };
}

// ── Postgres / MySQL — always inside a READ-ONLY transaction ───────────────────
// A guard on Dixi's side: an INSERT/UPDATE/DROP accidentally written into a .sql file is rejected by the database
// server itself. This does NOT replace giving Dixi an account with SELECT-only rights — that still has to be done.
function tlsOptions(mode: any) {
  const m = String(mode || 'require').toLowerCase();
  if (m === 'disable') return false;
  if (m === 'verify-full' || m === 'verify') return { rejectUnauthorized: true };
  return { rejectUnauthorized: false };          // require: encrypted, certificate not verified (internal or self-signed DB)
}
function canDb(c: Dict, name: string, defaultPort: number) {
  const k = c.config;
  if (!k.host || !k.database || !k.user) throw new Error(`${name}: host, database and user are required.`);
  return { host: k.host, port: Number(k.port) || defaultPort, database: k.database, user: k.user, password: c.secret.password || '' };
}
function stripLastSemicolon(sql: any) {
  // Drop the trailing ;. Several statements in one file are not accepted — one query yields one table.
  const t = String(sql).trim().replace(/;\s*$/, '');
  if (/;\s*\S/.test(t.replace(/'(?:[^']|'')*'|"(?:[^"]|"")*"|--[^\n]*|\/\*[\s\S]*?\*\//g, ''))) throw new Error('Use one SQL statement per query.');
  return t;
}
// Integers above 2^53 (bigint ids, transaction codes…) are kept as STRINGS: converting to Number makes JavaScript
// round silently — 9007199254740993 becomes …992. For large decimals an approximate Number is acceptable.
function safeNumber(v: any) {
  const n = Number(v);
  return Number.isInteger(n) && !Number.isSafeInteger(n) && /^-?\d+$/.test(String(v).trim()) ? String(v) : n;
}
const PG_SO = new Set([20, 21, 23, 26, 700, 701, 1700]);       // int8 int2 int4 oid float4 float8 numeric
async function queryPostgres(c: Dict, req: Dict) {
  // Redshift speaks this protocol too. It takes the time limit as a statement, not as a setting of the connection.
  const red = c.type === 'redshift', name = red ? 'Redshift' : 'Postgres';
  if (!req.sql) throw new Error(`${name}: SQL is empty.`);
  const { default: pg } = await import('pg');
  const same = (v: any) => v;
  const client = new pg.Client({
    ...canDb(c, name, red ? 5439 : 5432), ssl: tlsOptions(c.config.sslMode), application_name: 'dixi',
    connectionTimeoutMillis: 20000, ...(red ? {} : { statement_timeout: req.timeoutMs || 60 * 60_000 }),
    // Dates/times keep the server's string: letting pg build a Date shifts the time zone to that of the machine running Dixi.
    types: { getTypeParser: (oid, fmt) => ([1082, 1083, 1114, 1184, 1266].includes(oid) ? same : pg.types.getTypeParser(oid, fmt)) },
  });
  await client.connect();
  const forget = onStop(req, async () => {
    const other = new pg.Client({ ...canDb(c, name, red ? 5439 : 5432), ssl: tlsOptions(c.config.sslMode), application_name: 'dixi', connectionTimeoutMillis: 20000 });
    await other.connect(); try { await other.query('SELECT pg_cancel_backend($1)', [(client as any).processID]); } finally { await other.end(); }
  });
  try {
    if (red) await client.query(`SET statement_timeout TO ${Math.round(req.timeoutMs || 60 * 60_000)}`);
    await client.query(red ? 'BEGIN READ ONLY' : 'BEGIN TRANSACTION READ ONLY');
    // queryMode extended: the server accepts only ONE statement, so «SELECT …; COMMIT; DELETE …» cannot escape the read-only transaction.
    const r = (await client.query(({ text: stripLastSemicolon(req.sql), rowMode: 'array', queryMode: 'extended' } as any)) as any);
    if (r.rows.length > MAX_ROWS) throw new Error(`Over ${MAX_ROWS} rows. Aggregate in SQL first.`);
    const cols = r.fields.map((f: Dict) => ({ name: f.name, type: PG_SO.has(f.dataTypeID) ? 'number' : f.dataTypeID === 16 ? 'boolean' : 'string' }));
    const rows = r.rows.map((a: Dict) => Object.fromEntries(cols.map((col: Dict, i: string | number) => {
      const v = a[i];
      return [col.name, v === null ? null : col.type === 'number' ? safeNumber(v) : v];
    })));
    return { columns: cols, rows, meta: {} as Dict };
  } finally {
    forget();
    await client.query('ROLLBACK').catch(() => {});
    await client.end().catch(() => {});
  }
}
// MySQL protocol column type codes: DECIMAL TINY SHORT LONG FLOAT DOUBLE LONGLONG INT24 YEAR NEWDECIMAL
const MY_SO = new Set([0, 1, 2, 3, 4, 5, 8, 9, 13, 246]);
async function queryMySql(c: Dict, req: Dict) {
  if (!req.sql) throw new Error('MySQL: SQL is empty.');
  const mysql = (await import('mysql2/promise')).default;
  const tls = tlsOptions(c.config.sslMode);
  const open = () => mysql.createConnection({
    ...canDb(c, 'MySQL', 3306), ...(tls ? { ssl: tls } : {}), connectTimeout: 20000,
    dateStrings: true, supportBigNumbers: true, bigNumberStrings: true, rowsAsArray: true, multipleStatements: false,
  });
  const conn = await open();
  const forget = onStop(req, async () => { const other = await open(); try { await other.query(`KILL QUERY ${Number(conn.threadId)}`); } finally { await other.end(); } });
  try {
    await conn.query('START TRANSACTION READ ONLY');
    const [rowsRaw, fields] = await conn.query({ sql: stripLastSemicolon(req.sql), timeout: req.timeoutMs || 60 * 60_000 });
    if (!Array.isArray(rowsRaw) || !fields) throw new Error('MySQL: the statement returned no result set.');
    if (rowsRaw.length > MAX_ROWS) throw new Error(`Over ${MAX_ROWS} rows. Aggregate in SQL first.`);
    const cols = fields.map((f) => ({ name: f.name, type: MY_SO.has(f.columnType!) ? 'number' : 'string' }));
    const rows = rowsRaw.map((a) => Object.fromEntries(cols.map((col, i) => {
      const v = (a as Dict)[i];
      return [col.name, v === null ? null : col.type === 'number' ? safeNumber(v) : Buffer.isBuffer(v) ? v.toString('base64') : v];
    })));
    return { columns: cols, rows, meta: {} as Dict };
  } finally {
    forget();
    await conn.query('ROLLBACK').catch(() => {});
    await conn.end().catch(() => {});
  }
}

// ── Blocking write statements for SQL Server and Snowflake ────────────────────
// These two databases have no «read-only transaction» like Postgres/MySQL. SQL Server even allows several statements
// WITHOUT a ; (INSERT … COMMIT is valid), so just wrapping in a transaction and then ROLLBACK is not enough.
// The guard: strip strings, bracketed names and comments, then accept only statements starting with SELECT/WITH that
// contain no write keyword. It may wrongly block a rare read statement — accepted; safer than letting one through.
/** Databricks has no read-only transaction. A shorter list: its reports were written before there was one. */
const DBX_WRITES = /^(insert|update|delete|merge|drop|alter|create|truncate|grant|revoke|copy|call|execute|optimize|vacuum|restore|refresh|msck)$/i;
const WRITE_WORDS = /\b(insert|update|delete|merge|upsert|drop|alter|create|truncate|rename|grant|revoke|deny|exec|execute|call|commit|rollback|begin|use|declare|set|into|put|copy|remove|undrop|backup|restore|kill|shutdown|dbcc|bulk|openrowset|opendatasource|openquery|writetext|updatetext|disable|enable|waitfor|xp_\w+|sp_\w+|system\$\w+)\b/i;
const X = createRequire(import.meta.url)('../query/sqltext.js');
const TYPE_OF: Dict<string> = { 'SQL Server': 'sqlserver', Snowflake: 'snowflake', 'Dixi tables': 'dixi', Files: 'duckdb', ClickHouse: 'clickhouse', Trino: 'trino', Athena: 'trino', Oracle: 'oracle', Databricks: 'databricks' };
function readOnlySql(sql: any, name: string) {
  // First as this engine reads it: a comment inside a comment, a \' or a q'[…]' hides words from the pattern below (28.12.2026).
  const no = X.onlyReads(String(sql), TYPE_OF[name] || '', name === 'Databricks' ? DBX_WRITES : WRITE_WORDS);
  if (no) throw new Error(`${name}: ${no.message}`);
  if (name === 'Databricks') return String(sql).trim().replace(/;\s*$/, '');
  const t = stripLastSemicolon(sql);
  const bare = t.replace(/'(?:[^']|'')*'|"(?:[^"]|"")*"|\[(?:[^\]]|\]\])*\]|`[^`]*`|--[^\n]*|\/\*[\s\S]*?\*\//g, ' ');
  if (!/^\s*(select|with)\b/i.test(bare)) throw new Error(`${name}: only SELECT / WITH queries are allowed.`);
  const m = bare.match(WRITE_WORDS);
  if (m) throw new Error(`${name}: "${m[1].toUpperCase()}" is not allowed. Only read queries are supported.`);
  return t;
}

// ── SQL Server (TDS, mssql library) ──────────────────────────────────────────
const MS_SO = new Set(['Int', 'BigInt', 'SmallInt', 'TinyInt', 'Decimal', 'Numeric', 'Float', 'Real', 'Money', 'SmallMoney']);
const two = (n: number) => String(n).padStart(2, '0');
// tedious builds Dates in UTC (useUTC is the default), so reading back with getUTC* gives exactly the stored time.
const msDate = (d: Date) => `${d.getUTCFullYear()}-${two(d.getUTCMonth() + 1)}-${two(d.getUTCDate())}`;
const msDateTime = (d: Date) => `${msDate(d)} ${two(d.getUTCHours())}:${two(d.getUTCMinutes())}:${two(d.getUTCSeconds())}`;
async function querySqlServer(c: Dict, req: Dict) {
  if (!req.sql) throw new Error('SQL Server: SQL is empty.');
  const sql = (await import('mssql')).default;
  const k = canDb(c, 'SQL Server', 1433);
  const ssl = String(c.config.sslMode || 'require').toLowerCase();
  const pool = new sql.ConnectionPool({
    server: k.host, ...(c.config.instance ? {} : { port: k.port }), database: k.database, user: k.user, password: k.password,
    connectionTimeout: 20000, requestTimeout: req.timeoutMs || 60 * 60_000, pool: { max: 1, min: 0 },
    options: { encrypt: ssl !== 'disable', trustServerCertificate: ssl !== 'verify-full', appName: 'dixi',
      ...(c.config.instance ? { instanceName: c.config.instance } : {}) },
  });
  await pool.connect();
  const tx = new sql.Transaction(pool);
  let forget = () => {};
  try {
    await tx.begin();                                 // second layer: anything that slips past readOnlySql gets a ROLLBACK
    // The Test button only needs a few rows. SQL Server has no LIMIT, and wrapping SELECT TOP around a statement with WITH/ORDER BY
    // is a syntax error — so the limit is set on the connection session instead of rewriting the user's statement.
    if (req.limit) await new sql.Request(tx).batch(`SET ROWCOUNT ${Math.max(1, Math.floor(Number(req.limit)) || 20)}`);
    const rq = new sql.Request(tx);
    rq.arrayRowMode = true;
    forget = onStop(req, () => rq.cancel());
    const r = (await rq.query(readOnlySql(req.sql, 'SQL Server')) as any);
    const meta = (r.columns && r.columns[0]) || [];
    const rowsRaw = (r.recordsets && (r.recordsets as Dict)[0]) || [];
    if (rowsRaw.length > MAX_ROWS) throw new Error(`Over ${MAX_ROWS} rows. Aggregate in SQL first.`);
    const typeNames = meta.map((m: Dict) => String((m.type && (m.type.name || '')) || ''));
    const cols = meta.map((m: Dict, i: number) => ({ name: m.name || `col${i + 1}`,
      type: MS_SO.has(typeNames[i]) ? 'number' : typeNames[i] === 'Bit' ? 'boolean' : 'string' }));
    const rows = rowsRaw.map((a: Dict) => Object.fromEntries(cols.map((col: Dict, i: string | number) => {
      const v = a[i];
      if (v === null || v === undefined) return [col.name, null];
      if (col.type === 'number') return [col.name, safeNumber(v)];
      if (v instanceof Date) return [col.name, typeNames[i] === 'Date' ? msDate(v) : typeNames[i] === 'DateTimeOffset' ? v.toISOString() : msDateTime(v)];
      if (Buffer.isBuffer(v)) return [col.name, v.toString('base64')];
      return [col.name, v];
    })));
    return { columns: cols, rows, meta: {} as Dict };
  } finally {
    forget();
    await tx.rollback().catch(() => {});
    await pool.close().catch(() => {});
  }
}

// ── Snowflake (SQL API v2) ────────────────────────────────────────────────────
// Auth: key pair (JWT RS256 — what Snowflake recommends for service accounts) or a programmatic
// access token. The SQL API does NOT accept passwords. Results come back in partitions, and every value
// is a string: DATE = days since 1970, TIMESTAMP_* = "seconds.nanos[ offset-minutes]".
function sfHost(c: Dict) {
  if (c.config.host) return String(c.config.host).replace(/^https?:\/\//, '').replace(/\/+$/, '');
  if (!c.config.account) throw new Error('Snowflake: account identifier is required (e.g. myorg-myaccount).');
  return `${String(c.config.account).trim().toLowerCase().replace(/_/g, '-')}.snowflakecomputing.com`;
}
function sfJwt(c: Dict) {
  const key = crypto.createPrivateKey({ key: c.secret.privateKey, ...(c.secret.privateKeyPassphrase ? { passphrase: c.secret.privateKeyPassphrase } : {}) });
  const der = crypto.createPublicKey(key).export({ type: 'spki', format: 'der' });
  const fp = 'SHA256:' + crypto.createHash('sha256').update(der).digest('base64');
  // Account name in the JWT: the part before the first dot (drop region/cloud), UPPERCASE.
  const acct = String(c.config.account || '').split('.')[0].toUpperCase();
  const user = String(c.config.user || '').toUpperCase();
  const now = Math.floor(Date.now() / 1000);
  const b64 = (o: Dict) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const unsigned = `${b64({ alg: 'RS256', typ: 'JWT' })}.${b64({ iss: `${acct}.${user}.${fp}`, sub: `${acct}.${user}`, iat: now, exp: now + 3540 })}`;
  return `${unsigned}.${crypto.sign('RSA-SHA256', Buffer.from(unsigned), key).toString('base64url')}`;
}
function sfValue(t: Dict, v: any) {
  if (v === null || v === undefined) return null;
  const ty = String(t.type).toLowerCase();
  if (ty === 'fixed' || ty === 'real') return safeNumber(v);
  if (ty === 'boolean') return v === 'true' || v === true;
  if (ty === 'date') return new Date(Number(v) * 86400000).toISOString().slice(0, 10);
  if (ty === 'time') { const g = Math.floor(Number(v)); return `${two(Math.floor(g / 3600))}:${two(Math.floor(g / 60) % 60)}:${two(g % 60)}`; }
  if (ty.startsWith('timestamp')) {
    const [seconds, offset] = String(v).split(' ');
    const ms = Math.round(Number(seconds) * 1000);
    if (ty === 'timestamp_ntz') return new Date(ms).toISOString().replace('T', ' ').replace(/\.000Z$|Z$/, '');
    if (ty === 'timestamp_tz' && offset !== undefined) {
      const ph = Number(offset) - 1440;                 // the SQL API adds 1440 to the offset (minutes) so it is always positive
      const d = new Date(ms + ph * 60000).toISOString().replace(/\.000Z$|Z$/, '');
      return `${d}${ph >= 0 ? '+' : '-'}${two(Math.floor(Math.abs(ph) / 60))}:${two(Math.abs(ph) % 60)}`;
    }
    return new Date(ms).toISOString();
  }
  return v;
}
async function querySnowflake(c: Dict, req: Dict) {
  if (!req.sql) throw new Error('Snowflake: SQL is empty.');
  if (!c.config.user && !c.secret.token) throw new Error('Snowflake: user is required for key-pair auth.');
  const host = sfHost(c);
  const tok = c.secret.token ? c.secret.token : (c.secret.privateKey ? sfJwt(c) : null);
  if (!tok) throw new Error('Snowflake: paste a private key (key-pair auth) or a programmatic access token.');
  const H = { authorization: `Bearer ${tok}`, 'content-type': 'application/json', accept: 'application/json', 'user-agent': 'dixi/1.0',
    'x-snowflake-authorization-token-type': c.secret.token ? 'PROGRAMMATIC_ACCESS_TOKEN' : 'KEYPAIR_JWT' };
  const base = `https://${host}/api/v2/statements`;
  const seconds = Math.min(3600, Math.ceil((req.timeoutMs || 60 * 60_000) / 1000));
  let res = await fetch(req.signal ? `${base}?async=true` : base, { method: 'POST', headers: H, body: JSON.stringify({
    statement: readOnlySql(req.sql, 'Snowflake'), timeout: seconds,
    ...(c.config.warehouse ? { warehouse: c.config.warehouse } : {}), ...(c.config.database ? { database: c.config.database } : {}),
    ...(c.config.schema ? { schema: c.config.schema } : {}), ...(c.config.role ? { role: c.config.role } : {}),
    parameters: { MULTI_STATEMENT_COUNT: '1' } }) });
  const deadline = Date.now() + seconds * 1000 + 60_000;
  // 202 = statement still running → poll statementStatusUrl until it returns 200 (or an error).
  for (let n = 0; res.status === 202; n++) {
    const j = await res.json();
    if (stopped(req) || Date.now() > deadline) {
      await fetch(`${base}/${j.statementHandle}/cancel`, { method: 'POST', headers: H }).catch(() => {});
      throw new Error(stopped(req) ? STOPPED : 'Snowflake: statement timed out');
    }
    await pause(req, n, 2000);
    res = await fetch(`https://${host}${j.statementStatusUrl}`, { headers: H });
  }
  const j = await readJson(res, 'Snowflake');
  const md = j.resultSetMetaData || {};
  const rowType = md.rowType || [];
  const cols = rowType.map((t: Dict) => ({ name: t.name,
    type: ['fixed', 'real'].includes(String(t.type).toLowerCase()) ? 'number' : String(t.type).toLowerCase() === 'boolean' ? 'boolean' : 'string' }));
  const rows: any[] = [];
  const addRows = (data: any) => {
    for (const a of data || []) {
      rows.push(Object.fromEntries(rowType.map((t: Dict, i: string | number) => [t.name, sfValue(t, a[i])])));
      if (rows.length > MAX_ROWS) throw new Error(`Over ${MAX_ROWS} rows. Aggregate in SQL first.`);
    }
  };
  addRows(j.data);
  const partCount = (md.partitionInfo || []).length;
  for (let p = 1; p < partCount; p++) {
    addRows((await readJson(await fetch(`${base}/${j.statementHandle}?partition=${p}`, { headers: H }), 'Snowflake')).data);
  }
  return { columns: cols, rows, meta: { statementHandle: j.statementHandle } };
}

// ── Dixi tables (Data entry) — SQLite file of datasets.js, opened READ-ONLY ──
// node:sqlite is built into Node 22. Read-only open already refuses writes; the guard below also refuses
// ATTACH (reading another file), PRAGMA and extension loading, so a report can only read these tables.
async function queryDixi(c: Dict, req: Dict) {
  const { DatabaseSync } = await import('node:sqlite');
  const sql = readOnlySql(req.sql || '', 'Dixi tables');
  if (/\b(attach|detach|pragma|load_extension|vacuum|reindex|analyze)\b/i.test(sql.replace(/'(?:[^']|'')*'/g, ' '))) {
    throw new Error('Dixi tables: only plain SELECT queries are allowed.');
  }
  if (!c.config.path || !fs.existsSync(c.config.path)) throw new Error('No Dixi tables. Create one in Data entry.');
  const db = new DatabaseSync(c.config.path, { readOnly: true });
  try {
    // SQLite changes the case of A–Z only: «ĐÀ NẴNG» would stay as it is in LOWER(), and a search for it would find nothing.
    db.function('lower', { deterministic: true }, (v) => (v === null ? null : String(v).toLowerCase()));
    db.function('upper', { deterministic: true }, (v) => (v === null ? null : String(v).toUpperCase()));
    const st = db.prepare(sql);
    const rows = st.all();
    const columnName = typeof st.columns === 'function' ? st.columns().map((x) => x.name) : Object.keys(rows[0] || {});
    const columns = columnName.map((name) => ({ name, type: rows.some((r) => typeof r[name] === 'number') ? 'number' : 'string' }));
    return { columns, rows };
  } finally { db.close(); }
}

// ── Excel 365 / SharePoint / OneDrive — Microsoft Graph ─────────────────────────
// The file is given by its link (the «Copy link» of OneDrive / SharePoint, or the address in the browser). Graph
// resolves any such link through /shares/u!<base64url(link)>. A range is «Sheet1!A1:F500», «Sheet1» (its used
// range) or empty (first sheet's used range). The first row holds the column names, like Google Sheets.
// Excel stores dates as serial numbers (45 000 ≈ 2023): a column whose number format is a date comes back as
// YYYY-MM-DD so a report does not have to know Excel's epoch.
async function msAppToken(c: Dict) {
  const authority = (c.config._authority || 'https://login.microsoftonline.com').replace(/\/+$/, '');
  if (!c.config.tenantId || !c.config.clientId || !c.secret.clientSecret) throw new Error('Excel 365: sign in with Microsoft, or enter tenant ID, client ID and client secret.');
  const res = await fetch(`${authority}/${encodeURIComponent(c.config.tenantId)}/oauth2/v2.0/token`, {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'client_credentials', client_id: c.config.clientId, client_secret: c.secret.clientSecret,
      scope: 'https://graph.microsoft.com/.default' }),
  });
  return (await readJson(res, 'Microsoft sign-in')).access_token;
}
function parseRange(v: any) {
  const t = String(v || '').trim();
  if (!t) return { sheet: '', address: '' };
  const m = /^(?:'((?:[^']|'')+)'|([^!]+))(?:!(.+))?$/.exec(t);
  if (!m) return { sheet: '', address: t };
  return { sheet: (m[1] !== undefined ? m[1].replace(/''/g, "'") : m[2]).trim(), address: (m[3] || '').trim() };
}
const isDateFormat = (f: string) => typeof f === 'string' && /[dy]/i.test(f.replace(/"[^"]*"|\[[^\]]*\]/g, '')) && !/^(General|@|0[.,]?0*%?)$/i.test(f);
const dateFromSerial = (n: number) => new Date(Date.UTC(1899, 11, 30) + Math.round(n * 86400000)).toISOString().slice(0, 10);
/** One workbook or CSV file → { grid (rows of cells, the first one with the names), meta }. `g` fetches: json(url, what), text(url, what). */
async function readExcelItem(g: Dict, base: string, name: string, range: any, header: boolean) {
  if (/\.(csv|txt)$/i.test(name)) {                               // a CSV stored in OneDrive / SharePoint
    const text = (await g.text(`${base}/content`, 'Excel 365 (download)')).replace(/^\uFEFF/, '');
    const sep = text.split('\n')[0].split(';').length > text.split('\n')[0].split(',').length ? ';' : ',';
    return { grid: parseCsv(text, sep).map((r: any[]) => r.map((x: string) => (x !== '' && /^-?\d+(\.\d+)?$/.test(x.trim()) ? Number(x) : x))), meta: { file: name } };
  }
  if (!/\.(xlsx|xlsm|xlsb)$/i.test(name)) throw new Error(`Excel 365: "${name}" is not an Excel workbook (.xlsx / .xlsm / .xlsb) or a CSV file.`);
  let { sheet, address } = parseRange(range);
  if (!sheet) {
    const ws = await g.json(`${base}/workbook/worksheets?$select=name,position`, 'Excel 365 (sheets)');
    const ds = (ws.value || []).sort((a: Dict, b: Dict) => (a.position || 0) - (b.position || 0));
    if (!ds.length) throw new Error('Excel 365: the workbook has no sheets.');
    sheet = ds[0].name;
  }
  const s = `${base}/workbook/worksheets('${encodeURIComponent(sheet.replace(/'/g, "''"))}')`;
  const r = await g.json(address ? `${s}/range(address='${encodeURIComponent(address)}')?$select=values,numberFormat,address`
    : `${s}/usedRange(valuesOnly=true)?$select=values,numberFormat,address`, `Excel 365 (sheet "${sheet}")`);
  const values = r.values || [];
  const fmt = r.numberFormat || [];
  // Date columns: decided from the number format of the data cells (row 2 onward when there is a header).
  const firstRow = header !== false ? 1 : 0;
  const width = values.reduce((n: number, x: any) => Math.max(n, x.length), 0);
  for (let j = 0; j < width; j++) {
    const isDate = fmt.slice(firstRow).some((row: any[]) => isDateFormat(row && row[j]));
    if (!isDate) continue;
    for (let i = firstRow; i < values.length; i++) {
      const v = values[i][j];
      if (typeof v === 'number' && v > 0 && v < 2958466 && isDateFormat(fmt[i] && fmt[i][j])) values[i][j] = dateFromSerial(v);
    }
  }
  return { grid: values, meta: { file: name, sheet, range: r.address } };
}
async function queryExcel365(c: Dict, req: Dict, opts: Dict) {
  const G = (c.config._graph || 'https://graph.microsoft.com/v1.0').replace(/\/+$/, '');
  const link = String(c.config.fileUrl || '').trim();
  if (!/^https:\/\//i.test(link)) throw new Error('Excel 365: the file link must start with https://');
  const tok = c.secret.accessToken || await msAppToken(c);
  if (c.config.readMode === folder.MODE) {
    return folder.read({ config: c.config, req, token: tok, graph: G, maxRows: MAX_ROWS, testMs: opts && opts.testMs,
      readGrid: async (g: any, base: any, name: any, range: any) => (await readExcelItem(g, base, name, range, true)).grid });
  }
  const H = { authorization: `Bearer ${tok}` };
  const shareId = 'u!' + Buffer.from(link).toString('base64').replace(/=+$/, '').replace(/\//g, '_').replace(/\+/g, '-');
  const item = await readJson(await fetch(`${G}/shares/${shareId}/driveItem?$select=id,name,parentReference,file,folder,size`, { headers: H }), 'Excel 365 (file)');
  const driveId = item.parentReference && item.parentReference.driveId;
  if (!driveId) throw new Error('Excel 365: no file found for this link. Check the link and the access of the signed-in account.');
  if (item.folder) throw new Error('Excel 365: the link opens a folder. Choose "All files of a folder" in the connection, or paste the link of a file.');
  const base = `${G}/drives/${encodeURIComponent(driveId)}/items/${encodeURIComponent(item.id)}`;
  const { grid, meta } = await readExcelItem({
    json: async (u: any, what: any) => readJson(await fetch(u, { headers: H }), what),
    text: async (u: any, what: any) => { const res = await fetch(u, { headers: H }); if (!res.ok) throw new Error(`${what}: HTTP ${res.status}`); return res.text(); },
  }, base, String(item.name || ''), req.range || c.config.range, req.header);
  const t = tableFromArray(grid, req.header !== false);
  if (t.rows.length > MAX_ROWS) throw new Error(`Over ${MAX_ROWS} rows.`);
  return { ...t, meta };
}

const DRIVER: Dict = { dixi: queryDixi, excel365: queryExcel365, databricks: queryDatabricks, bigquery: queryBigQuery, gsheet: queryGSheet, http: queryHttp,
  postgres: queryPostgres, redshift: queryPostgres, mysql: queryMySql, sqlserver: querySqlServer, snowflake: querySnowflake,
  clickhouse: queryClickHouse, trino: queryTrino, athena: queryAthena, oracle: queryOracle, files: queryFiles };
const HELPERS = { MAX_ROWS, safeNumber, readOnlySql, googleToken, onStop };
initMore(HELPERS); initFiles(HELPERS);

// ── Private networks (15.12.2026) ───────────────────────────────────────────────────────────────
// A connection added by a team (not an admin) must not reach the Dixi server's own network: localhost services,
// other containers, the cloud metadata address. The engine sets DIXI_BLOCK_PRIVATE=1 for those connections; every
// address the host name resolves to is checked before connecting.
// This first look gives the clear sentence; lib/private-net.ts, installed by preload.mts, then checks every socket (redirects, links a server
// sends, a name that answers differently the second time).
const NETWORK = createRequire(import.meta.url)('../lib/private-net.js');
const WITH_HOST = ['http', 'postgres', 'mysql', 'sqlserver', 'databricks', 'redshift', 'clickhouse', 'oracle', 'trino', 'snowflake'];
function hostOf(c: Dict, req: Dict) {
  const k = c.config || {};
  if (c.type === 'http') return NETWORK.hostIn(k.url || req.url);
  if (c.type === 'files') return k.endpoint ? NETWORK.hostIn(k.endpoint) : null;
  if (c.type === 'snowflake') return NETWORK.hostIn(k.host || (k.account ? `${k.account}.snowflakecomputing.com` : ''));
  return WITH_HOST.includes(c.type) ? NETWORK.hostIn(k.host) : null;      // null: the address is not typed by a person
}
async function blockPrivate(c: any, req: Dict) {
  if (process.env.DIXI_BLOCK_PRIVATE !== '1') return;
  const host = hostOf(c, req);
  if (host === null) return;
  if (!host) throw new Error('The host of this connection cannot be read. Enter a name such as db.example.com, without a user name in it.');
  const { lookup } = await import('node:dns/promises');
  let ds: any[] = [];
  try { ds = await lookup(host, { all: true }); } catch (e) { throw new Error(`Host "${host}" cannot be resolved.`); }
  if (!ds.length || ds.some((d) => NETWORK.isPrivate(d.address))) throw new Error(`Host "${host}" is on a private network. Only an admin can add connections to private addresses.`);
}

/** conn = { id, type, config, secret }; req = { sql } | { range } | { path } …; opts.testMs = a connection test may stop early (folder). */
export async function runQuery(conn: Dict, req: Dict, opts?: any) {
  const f = DRIVER[conn && conn.type];
  if (!f) throw new Error(`Unknown connection type: ${conn && conn.type}`);
  await blockPrivate({ ...conn, config: conn.config || {} }, req || {});
  const t0 = Date.now();
  const result = await f({ ...conn, config: conn.config || {}, secret: conn.secret || {} }, req || {}, opts);
  result.meta = { ...(result.meta || {} as Dict), connection: conn.id, type: conn.type, rows: result.rows.length, ms: Date.now() - t0, fetchedAt: new Date().toISOString() };
  return result;
}

/** Used in a package's .mjs code: the connection is the one the engine assigned to this query (DIXI_CONN). */
export async function query(req: Dict) {
  if (!process.env.DIXI_CONN) throw new Error('No connection set. Add "connection" to this query in spec.json.');
  return runQuery(JSON.parse(process.env.DIXI_CONN), typeof req === 'string' ? { sql: req } : req);
}
