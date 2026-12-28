// connectors.ts — the app's data CONNECTIONS ledger (Databricks, BigQuery, Google Sheets, URL CSV/JSON)
// and the admin Connections page. Added 12.12.2026 («the app used to connect directly to
// Databricks; now design it to connect BigQuery, Databricks, Google Sheets…»).
//
// Three principles:
//   1. SECRETS NEVER REACH THE BROWSER. The API only returns «set / not set» + the last few characters.
//      Editing a connection with a secret field left empty = keep the old secret.
//   2. Secrets are encrypted with AES-256-GCM using the DIXI_SECRET_KEY key (environment variable, kept
//      OUTSIDE the data folder). A leaked connections.json is useless without the key. Without a key the
//      app still runs but stores secrets in plain form (mode 600) and the Connections page shows a red warning.
//   3. Only the CHILD PROCESS running the actual query sees decrypted secrets (DIXI_CONN variable); the
//      main process sets no DATABRICKS_* at all — so dbx.js (the volume store) is never switched on by accident.
//
// This ledger is NOT in cockpit.BOOKS: BOOKS may be pushed to the Databricks volume store, and pushing
// secrets of OTHER sources there is the wrong place. DATA_DIR is persistent, so it is not needed.

import type { Dict, Req, Res, User } from '../types/core.js';
import urlModule = require('node:url');
import fs = require('node:fs');
import path = require('node:path');
import children = require('../lib/children.js');
import ledger = require('../lib/ledger.js');
import crypto = require('node:crypto');
import { spawn } from 'node:child_process';
import folder = require('./connect-folder.js');  // Excel 365: all files of a folder as one table
import { isDeepStrictEqual } from 'node:util';
import TZ = require('../lib/tz.js');
import oauth = require('./connect-oauth.js');   // «Sign in with Microsoft / Google / Databricks» (13.12.2026)
import { readBody, jsonTo, mail } from '../lib/http-util.js';
import { connectionHint } from './connection-hint.js';

let ctx: any = null;          // { DATA, ROOT, childEnv, isAdmin, usedBy }
let book = { items: [] as any[] };

const TYPES: Dict = {
  // authMode «oauth» = signed in with a person's account (connect-oauth.js); the refresh token is kept in secret.oauth.
  databricks: { name: 'Databricks', config: ['host', 'warehouseId', 'catalog', 'schema', 'clientId', 'authMode'], secret: ['token', 'clientSecret'] },
  bigquery: { name: 'BigQuery', config: ['projectId', 'location', 'authMode'], secret: ['serviceAccountJson'] },
  // allowWrite = «Let Forms add rows» (yes / no): a sign-in then asks Google for edit access, not read-only.
  // authMode: oauth (sign in with Google) · public (a sheet shared «anyone with the link», no key) · sa (service account).
  gsheet: { name: 'Google Sheets', config: ['spreadsheetId', 'range', 'authMode', 'allowWrite'], secret: ['serviceAccountJson'] },
  // Excel / CSV files in OneDrive or SharePoint, read through Microsoft Graph. Sign in with Microsoft, or an Entra app
  // registration (client credentials — the production choice: it does not depend on one person's account).
  excel365: { name: 'Excel 365 / SharePoint', config: ['readMode', 'fileUrl', 'filePattern', 'subfolders', 'missingColumns', 'range', 'tenantId', 'clientId', 'authMode'], secret: ['clientSecret'] },
  http: { name: 'URL (CSV / JSON)', config: ['url', 'format', 'rowsPath', 'delimiter', 'headerName'], secret: ['headerValue'] },
  postgres: { name: 'PostgreSQL', config: ['host', 'port', 'database', 'user', 'sslMode'], secret: ['password'] },
  mysql: { name: 'MySQL / MariaDB', config: ['host', 'port', 'database', 'user', 'sslMode'], secret: ['password'] },
  sqlserver: { name: 'SQL Server / Azure SQL', config: ['host', 'port', 'instance', 'database', 'user', 'sslMode'], secret: ['password'] },
  snowflake: { name: 'Snowflake', config: ['account', 'host', 'user', 'warehouse', 'database', 'schema', 'role'],
    secret: ['privateKey', 'privateKeyPassphrase', 'token'] },
  // 27.12.2026: the drivers are in connect-more.mts and connect-files.mts.
  clickhouse: { name: 'ClickHouse', config: ['host', 'port', 'database', 'user', 'sslMode'], secret: ['password'] },
  redshift: { name: 'Amazon Redshift', config: ['host', 'port', 'database', 'user', 'sslMode'], secret: ['password'] },
  oracle: { name: 'Oracle Database', config: ['host', 'port', 'database', 'user', 'sslMode'], secret: ['password'] },      // database = the service name
  trino: { name: 'Trino / Starburst', config: ['host', 'port', 'catalog', 'schema', 'user', 'sslMode', 'authMode'], secret: ['password', 'token'] },
  athena: { name: 'Amazon Athena', config: ['region', 'workgroup', 'catalog', 'schema', 'outputLocation', 'accessKeyId'], secret: ['secretAccessKey'] },
  // authMode: s3 · s3c (another service that speaks the S3 language: endpoint) · gcs.
  files: { name: 'Files on S3 / Google Cloud Storage', config: ['authMode', 'region', 'endpoint', 'bucket', 'prefix', 'accessKeyId'], secret: ['secretAccessKey', 'serviceAccountJson'] },
};
/** The connections one can ask with SQL, and the SQL each of them reads (query/sql.ts has one set of rules per dialect). */
const DIALECT: Dict<string> = { databricks: 'databricks', bigquery: 'bigquery', postgres: 'postgres', mysql: 'mysql', sqlserver: 'sqlserver', snowflake: 'snowflake', clickhouse: 'clickhouse', redshift: 'redshift', oracle: 'oracle',
  trino: 'trino', athena: 'trino', files: 'duckdb' };
/** The query of «Test»: the smallest one that proves the connection. For files, the tables found. */
const testSql = (type: string) => (type === 'oracle' ? 'SELECT 1 AS ok FROM dual' : type === 'files' ? 'SELECT name, kind, files, bytes FROM dixi_files ORDER BY name' : 'SELECT 1 AS ok');
/** Local copies of the files a query read (connect-files.mts), one folder per connection. Not in DATA: they are not worth a backup. */
const filesDir = (id: string) => path.join(process.env.DIXI_FILES_DIR || path.join(path.dirname(ctx.DATA), '_files'), id);
const dropFiles = (id: string) => { try { fs.rmSync(filesDir(id), { recursive: true, force: true }); } catch (e) { /* read at this moment: the next change removes them */ } };
const ID_RE = /^[a-z0-9][a-z0-9-]{1,39}$/;
import { CSS as FRAME_CSS, TIP_JS } from '../system/dixi-ui.js';   // shared CSS for pages running inside the cockpit frame
const esc = (v: any) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' } as Dict<string>)[c]);

// ── encryption ────────────────────────────────────────────────────────────────────
const secretKey = () => (process.env.DIXI_SECRET_KEY ? crypto.createHash('sha256').update(process.env.DIXI_SECRET_KEY).digest() : null);
function encrypt(obj: any) {
  const k = secretKey();
  const raw = Buffer.from(JSON.stringify(obj || {}));
  if (!k) return { plain: raw.toString('base64') };
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', k, iv);
  const ct = Buffer.concat([c.update(raw), c.final()]);
  return { enc: Buffer.concat([iv, c.getAuthTag(), ct]).toString('base64') };
}
function decrypt(s: Dict) {
  if (!s) return {};
  const k = secretKey();
  // A key is set but the entry is plain = someone wrote it into the book by hand (or an old one from before the key was set): reject.
  if (s.plain) { if (k) throw new Error('Secret is stored unencrypted but DIXI_SECRET_KEY is set. Enter it again.'); return JSON.parse(Buffer.from(s.plain, 'base64').toString()); }
  if (!k) throw new Error('Secret is encrypted but DIXI_SECRET_KEY is not set.');
  const b = Buffer.from(s.enc, 'base64');
  const d = crypto.createDecipheriv('aes-256-gcm', k, b.subarray(0, 12), { authTagLength: 16 });
  d.setAuthTag(b.subarray(12, 28));
  return JSON.parse(Buffer.concat([d.update(b.subarray(28)), d.final()]).toString());
}

// ── ledger ─────────────────────────────────────────────────────────────────────
const bookFile = () => path.join(ctx.DATA, 'connections.json');
function loadBook() {
  book = ledger.load(bookFile()); if (!book || !Array.isArray(book.items)) book = { items: [] as any[] };
}
function saveBook() { ledger.save(bookFile(), JSON.stringify(book, null, 1), { mode: 0o600, undo: loadBook }); }
const find = (id: string) => book.items.find((x) => x.id === id);

// ── who may use a connection (15.12.2026) ─────────────────────────────────────────────────────────
// A connection belongs to a TEAM, like a service account a data engineer grants to one department: the person who adds
// it is its owner, and shares «use» with people or groups. What a connection can SEE is decided at the source (the
// account's own grants in Databricks, BigQuery, Postgres…) — Dixi only decides WHO may query through it.
//   DIXI_CONNECTIONS_BY = admins | editors (default: people who can edit at least one report) | everyone (signed in)
// A connection added by someone who is not an admin may not reach private / loopback addresses (DIXI_BLOCK_PRIVATE).
const managedMode = () => String(process.env.DIXI_CONNECTIONS_BY || 'editors').trim().toLowerCase();
const isGuest = (u: any) => !u || !u.email || !!(ctx.isGuest && ctx.isGuest(u));
/** May this person add connections? */
function canCreate(user: User) {
  if (isGuest(user)) return false;
  if (ctx.isAdmin(user)) return true;
  const m = managedMode();
  if (m === 'everyone') return true;
  if (m === 'editors') return !!(ctx.isEditor && ctx.isEditor(user));
  return false;
}
const ownersOf = (it: any) => mail(it.owner || it.by);
/** Edit, sign in again, test, delete: the owner and admins. */
function canChange(user: User, it: any) { return !!it && !isGuest(user) && (ctx.isAdmin(user) || ownersOf(it) === mail(user.email)); }
/** Query through it (Explore): admins, the owner, and the people / groups it is shared with. */
function canUse(user: User, id: string) {
  if (isGuest(user)) return false;
  if (id === 'dixi') return ctx.isAdmin(user);                 // Data entry tables: admins until tables get their own read rights
  const it = find(id);
  if (!it) return false;
  if (ctx.isAdmin(user)) return true;
  const e = mail(user.email);
  if (ownersOf(it) === e) return true;
  return (it.dung || []).some((g: Dict) => (g.kieu === 'nguoi' && mail(g.id) === e) || (g.kieu === 'nhom' && ctx.inGroup && ctx.inGroup(g.id, e)));
}
/** Connections this person may query, for the Explore page. */
function listFor(user: User) {
  const out = book.items.filter((it) => canUse(user, it.id))
    .map((it) => ({ id: it.id, name: it.name || it.id, type: it.type, typeName: TYPES[it.type].name, owner: ownersOf(it) }));
  if (canUse(user, 'dixi')) out.unshift({ id: 'dixi', name: 'Dixi tables', type: 'dixi', typeName: 'Dixi', owner: '' });
  return out;
}
/** The kinds of database SQL can run on here; the tables of Dixi count once there are any. */
function kinds() {
  const out = new Set(book.items.map((it) => DIALECT[it.type]).filter(Boolean));
  if (!out.size || (ctx.ownTables && ctx.ownTables())) out.add('dixi');
  return [...out];
}
/** Shared-with list from the form: people (email) and groups (that exist). */
function cleanUsers(ds: any) {
  const groupIds = new Set<any>(((ctx.listGroups && ctx.listGroups()) || []).map((g: Dict) => g.id));
  const out: any[] = [], seen = new Set<any>();
  for (const g of (Array.isArray(ds) ? ds : []).slice(0, 200)) {
    const kind = g && g.kieu === 'nhom' ? 'nhom' : 'nguoi';
    const id = kind === 'nguoi' ? mail(g && g.id) : String((g && g.id) || '').trim();
    if (kind === 'nguoi' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(id)) continue;
    if (kind === 'nhom' && !groupIds.has(id)) continue;
    if (seen.has(kind + ':' + id)) continue;
    seen.add(kind + ':' + id); out.push({ kieu: kind, id });
  }
  return out;
}

function init(c: any) {
  ctx = c; loadBook();
  const tick = async () => {
    for (const it of book.items) {
      if ((it.config || {} as Dict).authMode !== 'oauth') continue;
      try { await effectiveConfig({ id: it.id, type: it.type, config: it.config || {}, secret: decrypt(it.secret) }, it); }
      catch (e) { console.log(`[connections] sign-in check «${it.id}»: ${e.message}`); }
    }
  };
  setTimeout(tick, 2 * 60_000).unref();
  setInterval(tick, 12 * 3600_000).unref();
}


/** Full connection (decrypted) — ONLY for passing into a child process. */
function getFull(id: string) {
  const it = find(id);
  if (!it) throw new Error(`Connection "${id}" not found. Add it on the Connections page.`);
  return { id: it.id, type: it.type, config: it.config || {}, secret: decrypt(it.secret) };
}

/** What a query's child process may see of a connection. For a signed-in (OAuth) connection: a fresh ACCESS
 *  token only — the refresh token never leaves this process. A rotated refresh token is saved back, and a refused
 *  refresh marks the connection «sign-in expired» so the Connections page and the build log say so. */
async function effectiveConfig(c: Dict, it: any) {
  const s = Object.assign({}, c.secret || {});
  const o = s.oauth; delete s.oauth;
  const out = { id: c.id, type: c.type, config: Object.assign({}, c.config || {}), secret: s };
  if (out.type === 'excel365') Object.assign(out.config, folder.limits(), { _graph: oauth.graphUrl(), _authority: oauth.msAuthority() });
  if (out.type === 'files') Object.assign(out.config, { provider: out.config.authMode === 'gcs' ? 'gcs' : 's3', _cache: filesDir(c.id) });
  if ((c.config || {} as Dict).authMode !== 'oauth') return out;
  const ai = oauth.PROVIDER_NAME[oauth.PROVIDER_OF[c.type]] || 'OAuth';
  if (!o || !o.refreshToken) throw new Error(`Connection "${c.id}" is not signed in. The owner or an admin must sign in with ${ai} in Connections.`);
  try {
    const r = await oauth.getAccess(c.id, c.type, c.config, o);
    if (it && (r.refreshToken || !it.oauthState || it.oauthState.status !== 'ok')) {
      if (r.refreshToken) {
        const day = decrypt(it.secret);
        day.oauth = Object.assign({}, day.oauth, { refreshToken: r.refreshToken });
        it.secret = encrypt(day);
      }
      it.oauthState = Object.assign({}, it.oauthState, { status: 'ok', error: '', checkedAt: Date.now() });
      saveBook();
    }
    out.secret.accessToken = r.token;
    return out;
  } catch (e) {
    if (it && e.invalidGrant) {
      it.oauthState = Object.assign({}, it.oauthState, { status: 'expired', error: e.message, checkedAt: Date.now() });
      saveBook();
      throw new Error(`Sign-in for connection "${c.id}" (${o.account || ai}) has expired or was revoked. The owner or an admin must sign in again in Connections. ${e.message}`);
    }
    throw e;
  }
}

/** Environment variables for the child process of a query that uses connection `id`.
 *  A Databricks connection also sets the legacy DATABRICKS_* variables, so packages written before
 *  12.12.2026 (bundling their own databricks-config.mjs) run with a UI-defined connection unchanged. */
async function envFor(id: string) {
  if (!id) return {};
  // Built-in «dixi»: the Data entry tables (datasets.js), opened READ-ONLY by the query process.
  if (id === 'dixi') {
    return { DIXI_CONN: JSON.stringify({ id: 'dixi', type: 'dixi', config: { path: path.join(ctx.DATA, 'datasets.sqlite') }, secret: {} as Dict }),
      DIXI_LIB: path.join(ctx.ROOT, 'datasources', 'dixi-connect.mjs') };
  }
  const c = await effectiveConfig(getFull(id), find(id));
  const e: Dict = { DIXI_CONN: JSON.stringify(c), DIXI_LIB: path.join(ctx.ROOT, 'datasources', 'dixi-connect.mjs') };
  if (find(id).byAdmin === false) e.DIXI_BLOCK_PRIVATE = '1';
  if (c.type === 'databricks') {
    e.DATABRICKS_HOST = String(c.config.host || '').replace(/^https?:\/\//, '').replace(/\/+$/, '');
    e.DBX_WAREHOUSE_ID = c.config.warehouseId || '';
    if (c.secret.token || c.secret.accessToken) e.DATABRICKS_TOKEN = c.secret.token || c.secret.accessToken;
    if (c.config.clientId) e.DATABRICKS_CLIENT_ID = c.config.clientId;
    if (c.secret.clientSecret) e.DATABRICKS_CLIENT_SECRET = c.secret.clientSecret;
  }
  return e;
}

// ── Google Sheets as a DESTINATION (Forms → «Save to Google Sheet», 13.12.2026) ──────────────────────
// Every other use of a connection only READS. This one adds rows, so it needs more than a read-only grant:
//   • service account: share the spreadsheet with its email as EDITOR (Dixi asks Google for the «spreadsheets» scope);
//   • «Sign in with Google»: the connection must say «Let Forms add rows: yes» and the admin signs in again, so the
//     consent screen asks for edit access. A read-only sign-in is refused here with a clear message.
// Runs in the main process (form entries are written by the server, not by a report's child process).
const sheetsUrl = () => String(process.env.DIXI_SHEETS_URL || 'https://sheets.googleapis.com/v4').replace(/\/+$/, '');
const SHEETS_WRITE = 'https://www.googleapis.com/auth/spreadsheets';
const saTok = new Map();
async function saToken(saRaw: string) {
  const sa = JSON.parse(saRaw);
  const c = saTok.get(sa.client_email);
  if (c && c.exp > Date.now() + 60_000) return c.tok;
  const now = Math.floor(Date.now() / 1000);
  const b64 = (o: Dict) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const aud = process.env.DIXI_GOOGLE_TOKEN_URL || 'https://oauth2.googleapis.com/token';      // never sa.token_uri: whoever pastes the key would choose the address
  const unsigned = `${b64({ alg: 'RS256', typ: 'JWT' })}.${b64({ iss: sa.client_email, scope: SHEETS_WRITE, aud, iat: now, exp: now + 3600 })}`;
  const sig = crypto.createSign('RSA-SHA256').update(unsigned).sign(sa.private_key).toString('base64url');
  const r = await fetch(aud, { method: 'POST', redirect: 'error', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${unsigned}.${sig}` }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.access_token) throw new Error(`Google token: ${j.error_description || j.error || 'HTTP ' + r.status}`);
  saTok.set(sa.client_email, { tok: j.access_token, exp: Date.now() + (Number(j.expires_in) || 3600) * 1000 });
  return j.access_token;
}
/** Can this connection add rows? Used by the Forms builder to list destinations. */
function sheetWritable(it: any) {
  const c = it.config || {};
  if (c.authMode === 'public') return { ok: false, how: 'a public link is read-only. To add rows, use Google sign-in or a service account' };
  if (c.authMode !== 'oauth') return { ok: true, how: `share the spreadsheet with ${c.clientEmail || 'the service account'} as Editor` };
  if (c.allowWrite !== 'yes') return { ok: false, how: 'this sign-in is read-only. Set "Allow Forms to add rows" to yes in the connection and sign in again' };
  let o = null;
  try { o = decrypt(it.secret).oauth; } catch (e) { /* unreadable secret = not signed in */ }
  if (!o || !o.refreshToken) return { ok: false, how: 'the connection is not signed in. Sign in with Google in Connections' };
  if (it.oauthState && it.oauthState.status === 'expired') return { ok: false, how: 'the sign-in has expired. Sign in again in Connections' };
  return { ok: true, how: `uses the edit access of ${o.account || 'the account that signed in'}` };
}
function sheetConnections() {
  return book.items.filter((it) => it.type === 'gsheet').map((it) => {
    const w = sheetWritable(it);
    return { id: it.id, name: it.name, authMode: (it.config || {} as Dict).authMode === 'oauth' ? 'oauth' : 'sa', writable: w.ok, how: w.how };
  });
}
async function sheetToken(id: string) {
  const it = find(id);
  if (!it || it.type !== 'gsheet') throw new Error(`Connection "${id}" is not a Google Sheets connection.`);
  const w = sheetWritable(it);
  if (!w.ok) throw new Error(`Connection "${id}": ${w.how}.`);
  const c = getFull(id);
  if ((c.config || {} as Dict).authMode === 'oauth') return (await effectiveConfig(c, it)).secret.accessToken;
  if (!c.secret.serviceAccountJson) throw new Error(`Connection "${id}" has no service account key.`);
  return saToken(c.secret.serviceAccountJson);
}
async function sheetCall(tok: any, method: string, p: string, body?: any) {
  const r = await fetch(sheetsUrl() + p, { method, headers: { authorization: `Bearer ${tok}`, 'content-type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined, redirect: 'error' });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    const e = new Error(`Google Sheets: ${(j.error && j.error.message) || 'HTTP ' + r.status}`.slice(0, 400));
    e.status = r.status;
    throw e;
  }
  return j;
}
/** Append rows to <spreadsheet>/<tab>. Writes the header row first when the tab is empty, and creates the tab if it
 *  does not exist. values are plain strings / numbers (RAW: nothing typed by a form is read as a formula). */
async function sheetAppend(id: string, spreadsheet: any, tab: any, header: any, rows: any) {
  const tok = await sheetToken(id);
  const sid = encodeURIComponent(spreadsheet);
  const quoted = `'${String(tab).replace(/'/g, "''")}'`;
  let first;
  try { first = await sheetCall(tok, 'GET', `/spreadsheets/${sid}/values/${encodeURIComponent(quoted + '!1:1')}`); }
  catch (e) {
    if (e.status !== 400) throw e;                                            // 400 = no such tab
    await sheetCall(tok, 'POST', `/spreadsheets/${sid}:batchUpdate`, { requests: [{ addSheet: { properties: { title: tab } } }] });
    first = {};
  }
  if (!(first.values && first.values.length && first.values[0].length)) {
    await sheetCall(tok, 'PUT', `/spreadsheets/${sid}/values/${encodeURIComponent(quoted + '!A1')}?valueInputOption=RAW`, { values: [header] });
  }
  await sheetCall(tok, 'POST', `/spreadsheets/${sid}/values/${encodeURIComponent(quoted + '!A1')}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`,
    { values: rows });
}

/** A failure older than the last sign-in says nothing about the account signed in now: after «Sign in» the page still read
 *  «Error: the sign-in has expired» from the test that had asked for it (20.12.2026). */
const stillValid = (result: Dict, signedInAt: number) => (result && !(result.ok === false && signedInAt && result.at < signedInAt) ? result : null);

/** Browser-safe copy: no secrets, only «set / not set» and the last 4 characters. */
function publicView(it: any, user?: User) {
  let s: Dict = {};
  let problem = '';
  try { s = decrypt(it.secret); } catch (e) { problem = e.message; }
  const saved: Dict = {};
  for (const k of TYPES[it.type].secret) {
    const v = String(s[k] || '');
    saved[k] = v ? (k === 'serviceAccountJson' || k === 'privateKey' ? 'set' : `…${v.slice(-4)}`) : '';
  }
  let dn;
  if ((it.config || {} as Dict).authMode === 'oauth') {
    const o = s.oauth || null;
    const st = it.oauthState || {};
    dn = { provider: oauth.PROVIDER_OF[it.type], signedIn: !!(o && o.refreshToken), account: (o && o.account) || '',
      at: (o && o.at) || 0, status: !(o && o.refreshToken) ? 'none' : (st.status || 'ok'), error: st.error || '', checkedAt: st.checkedAt || 0 };
  }
  const signedInAt = dn && dn.signedIn ? dn.at : 0, test = stillValid(it.lastTest, signedInAt), use = stillValid(it.lastUse, signedInAt);
  return { id: it.id, name: it.name, type: it.type, typeName: TYPES[it.type].name, config: it.config || {}, secret: saved, oauth: dn,
    lastTest: test, lastUse: use ? { ok: use.ok, at: use.at, report: use.report, error: use.error } : null,
    secretError: problem || undefined, encrypted: !!(it.secret && it.secret.enc), by: it.by, at: it.at, updatedBy: it.updatedBy,
    updatedAt: it.updatedAt, usedBy: ctx.usedBy ? ctx.usedBy(it.id) : [], reports: ctx.reportsOf ? ctx.reportsOf(it.id, user) : [],
    owner: ownersOf(it), dung: (it.dung || []).slice(), byAdmin: it.byAdmin !== false };
}

/** Validate and build a connection from the form. Returns an error string, or { id, type, name, config, secret, cu }.
 *  Does NOT write the ledger — shared by «Save» and «Test connection» (test before saving). */
function prepare(b: Dict) {
  const id = String(b.id || '').trim().toLowerCase();
  if (!ID_RE.test(id)) return 'ID: 2–40 characters, a–z, 0–9 and "-", starting with a letter or digit.';
  const type = String(b.type || '');
  if (!TYPES[type]) return 'Unknown connection type.';
  const existing = find(id);
  if (existing && existing.type !== type) return 'This ID is used by a connection of another type. Choose another ID.';
  if (!existing && b.isNew === false) return 'Connection not found.';
  if (existing && b.isNew) return 'This ID is already used.';
  const config: Dict = {};
  for (const k of TYPES[type].config) {
    const v = String((b.config || {} as Dict)[k] ?? '').trim();
    if (v) config[k] = v.slice(0, 2000);
  }
  let secret: Dict = {};
  try { secret = existing ? decrypt(existing.secret) : {}; } catch (e) { return e.message; }
  for (const k of TYPES[type].secret) {
    const v = String((b.secret || {} as Dict)[k] ?? '').trim();
    if (v) secret[k] = v.slice(0, 20000);          // empty field = keep the old secret
    if ((b.clearSecret || []).includes(k)) delete secret[k];
  }
  // Sign-in (OAuth) is kept only while the connection stays in «oauth» mode, and a Databricks sign-in belongs to ONE
  // workspace: changing the host drops it (the person signs in again for the new workspace).
  const isOauth = config.authMode === 'oauth';
  if (!isOauth) delete secret.oauth;
  else if (existing && secret.oauth && type === 'databricks' && (config.host || '') !== String((existing.config || {} as Dict).host || '')) delete secret.oauth;
  // Turning «Let Forms add rows» on needs a NEW consent (edit access); the old read-only sign-in is dropped.
  else if (existing && secret.oauth && type === 'gsheet' && config.allowWrite === 'yes' && String((existing.config || {} as Dict).allowWrite || '') !== 'yes') delete secret.oauth;
  if (type === 'gsheet' && config.allowWrite !== 'yes') delete config.allowWrite;
  // Changing the DESTINATION (host / url / account / header name) while keeping the old secret = sending the saved
  // token to a newly typed server. Blocked: changing the destination requires typing the secret again (the browser never has the old secret).
  if (existing) {
    const TARGET_FIELDS = ['host', 'url', 'account', 'headerName', 'instance', 'port', 'endpoint'];
    const changed = TARGET_FIELDS.filter((k) => TYPES[type].config.includes(k) && (config[k] || '') !== String((existing.config || {} as Dict)[k] || ''));
    const retyped = TYPES[type].secret.some((k: string | number) => String((b.secret || {} as Dict)[k] ?? '').trim());
    if ((changed.length || existing.type !== type) && !retyped && Object.keys(secret).filter((k) => k !== 'oauth').length) {
      return `You changed ${changed.join(', ') || 'the type'}. Enter the secret again.`;
    }
  }
  // Catch certain errors early, instead of only on Test.
  if (type === 'databricks') {
    if (!config.host || !config.warehouseId) return 'Databricks: host and SQL warehouse ID are required.';
    if (!isOauth && !secret.token && !(config.clientId && secret.clientSecret)) return 'Databricks: enter a token, or client ID + client secret, or choose "Sign in with Databricks".';
  }
  // A pasted sheet LINK is fine: keep only its ID.
  if (type === 'gsheet' && config.spreadsheetId) {
    const m = /\/d\/([A-Za-z0-9_-]{20,})/.exec(config.spreadsheetId);
    if (m) config.spreadsheetId = m[1];
  }
  if (type === 'gsheet' && config.authMode === 'public') {
    // «Public link»: a sheet shared as «anyone with the link can view». Nothing secret to keep; read-only by nature.
    delete secret.serviceAccountJson; delete config.clientEmail; delete config.allowWrite;
    if (!config.spreadsheetId) return 'Google Sheets: enter the link of a sheet shared as "Anyone with the link" (Viewer).';
  } else if ((type === 'bigquery' || type === 'gsheet') && isOauth) {
    delete secret.serviceAccountJson; delete config.clientEmail;
    if (type === 'bigquery' && !config.projectId) return 'BigQuery: project ID is required for Google sign-in.';
  } else if (type === 'bigquery' || type === 'gsheet') {
    if (!secret.serviceAccountJson) return 'Paste the service account key (JSON).';
    let sa;
    try { sa = JSON.parse(secret.serviceAccountJson); } catch (e) { return 'Service account key is not valid JSON.'; }
    if (!sa.client_email || !sa.private_key) return 'Service account key is missing client_email / private_key.';
    config.clientEmail = sa.client_email;            // not secret — tells whom to share the Sheet with
    if (type === 'bigquery' && !config.projectId) config.projectId = sa.project_id || '';
  }
  if (type === 'http' && !/^https:\/\//i.test(config.url || '')) return 'URL must start with https://';
  if (type === 'excel365') {
    if (!/^https:\/\//i.test(config.fileUrl || '')) return `Excel 365: paste the ${config.readMode === folder.MODE ? 'folder' : 'file'} link (https://…sharepoint.com/… or a OneDrive link).`;
    const problem = folder.check(config);
    if (problem) return problem;
    if (!isOauth) {
      if (!config.tenantId || !config.clientId || !secret.clientSecret) return 'Excel 365: tenant ID, client ID and client secret are required, or choose "Sign in with Microsoft".';
    } else { delete secret.clientSecret; delete config.tenantId; delete config.clientId; }
  }
  if (type === 'snowflake') {
    if (!config.account) return 'Snowflake: account identifier is required (e.g. myorg-myaccount).';
    if (!secret.privateKey && !secret.token) return 'Snowflake: paste a private key (key-pair auth) or a programmatic access token.';
    if (secret.privateKey) {
      if (!config.user) return 'Snowflake: user is required for key-pair auth.';
      try {
        const k = crypto.createPrivateKey({ key: secret.privateKey, ...(secret.privateKeyPassphrase ? { passphrase: secret.privateKeyPassphrase } : {}) });
        const der = crypto.createPublicKey(k).export({ type: 'spki', format: 'der' });
        // Not secret: to compare with the user's RSA_PUBLIC_KEY_FP (DESC USER …).
        config.publicKeyFp = 'SHA256:' + crypto.createHash('sha256').update(der).digest('base64');
      } catch (e) { return 'Snowflake: cannot read the private key (PEM, PKCS#8). Check the passphrase.'; }
    }
  }
  if (type === 'clickhouse' && (!config.host || !config.user)) return 'ClickHouse: host and user are required.';
  if (type === 'trino') {
    if (!config.host || !config.catalog || !config.user) return 'Trino: host, catalog and user are required.';
    if (config.sslMode === 'disable' && (secret.password || secret.token)) return 'Trino: a password or a token is sent over https only. Choose another SSL mode.';
  }
  if (type === 'athena') {
    if (!/^[a-z]{2}(-[a-z]+)+-\d$/.test(config.region || '')) return 'Athena: select the AWS region, e.g. ap-southeast-1.';
    if (!config.accessKeyId || !secret.secretAccessKey) return 'Athena: access key ID and secret access key are required.';
    if (config.outputLocation && !/^s3:\/\/[^/]+\/?/.test(config.outputLocation)) return 'Athena: the result location must start with s3://';
  }
  if (type === 'files') {
    const gcs = config.authMode === 'gcs', own = config.authMode === 's3c';
    if (!gcs && !own) { config.authMode = 's3'; delete config.endpoint; }
    config.bucket = String(config.bucket || '').replace(/^(s3|gs):\/\//i, '');
    const slash = config.bucket.indexOf('/');                    // s3://bucket/folder, pasted as it is
    if (slash > 0) { config.prefix = config.prefix || config.bucket.slice(slash + 1); config.bucket = config.bucket.slice(0, slash); }
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{1,221}$/.test(config.bucket)) return 'Files: enter the name of the bucket, or its address (s3://bucket/folder).';
    if (config.prefix) config.prefix = config.prefix.replace(/^\/+|\/+$/g, '');
    if (!config.prefix) delete config.prefix;
    if (own && !config.endpoint) return 'Files: enter the endpoint of the service, e.g. https://minio.example.com.';
    if (gcs) {
      delete secret.secretAccessKey; delete config.accessKeyId; delete config.region; delete config.endpoint;
      let sa: Dict = {}; if (secret.serviceAccountJson) { try { sa = JSON.parse(secret.serviceAccountJson); } catch (e) { return 'Service account key is not valid JSON.'; } if (!sa.client_email || !sa.private_key) return 'Service account key is missing client_email / private_key.'; }
      if (sa.client_email) config.clientEmail = sa.client_email;
    } else {
      delete secret.serviceAccountJson;
      if (!!config.accessKeyId !== !!secret.secretAccessKey) return 'Files: enter both the access key ID and the secret access key, or neither for a public bucket.';
      if (!own && !/^[a-z]{2}(-[a-z]+)+-\d$/.test(config.region || '')) return 'Files: select the AWS region of the bucket, e.g. ap-southeast-1.';
    }
  }
  if (['clickhouse', 'redshift', 'oracle', 'trino'].includes(type)) {
    if (config.port && !/^\d{1,5}$/.test(config.port)) return 'Port must be a number.';
    if (config.sslMode && !['disable', 'require', 'verify-full'].includes(config.sslMode)) return 'SSL mode: disable, require or verify-full.';
  }
  if (type === 'oracle' && !config.database) return 'Oracle: the service name is required, e.g. ORCLPDB1.';
  if (type === 'sqlserver' || type === 'postgres' || type === 'mysql' || type === 'redshift' || type === 'oracle') {
    if (!config.host || !config.database || !config.user) return 'Host, database and user are required.';
    if (config.port && !/^\d{1,5}$/.test(config.port)) return 'Port must be a number.';
    if (config.sslMode && !['disable', 'require', 'verify-full'].includes(config.sslMode)) return 'SSL mode: disable, require or verify-full.';
    if (!secret.password) return 'Enter the password of the database user.';
  }
  return { id, type, cu: existing, config, secret, name: String(b.name || id).trim().slice(0, 80) || id };
}
// ── last test result = the Status column ───────────────────────────────────────────
// A connection's status is its last test: «Test» on the page, «Test all», or the automatic test the form runs before
// saving. A test of the form (not saved yet) is remembered for 10 minutes against a fingerprint of exactly what was
// tested; saving that same draft keeps the result, saving anything else clears it («not tested since the change»).
const draftTests = new Map();     // fingerprint → { ok, at, ms, error }
const fingerprint = (r: Dict) => crypto.createHash('sha256').update(JSON.stringify([r.id, r.type, r.config, r.secret])).digest('hex');
const briefTest = (result: Dict) => ({ ok: !!result.ok, at: Date.now(), ms: result.ms == null ? null : result.ms, error: result.ok ? '' : String(result.error || '').slice(0, 300) });
function saveTest(it: any, result: Dict) { it.lastTest = briefTest(result); saveBook(); }
// What a test cannot know: how REPORTS actually call the connection (a URL connection plus each query's own "path",
// a sheet range…). So every real use — a report build or a live («direct») refresh — is recorded too, and the Status
// column trusts it over a plain test. Written at most once a minute per connection, unless the result flips.
function wasUsed(id: string, ok: any, info: Dict) {
  const it = find(String(id || ''));
  if (!it) return;
  const existing = it.lastUse;
  const now = Date.now();
  it.lastUse = { ok: !!ok, at: now, report: String((info && info.report) || ''), error: ok ? '' : String((info && info.error) || '').slice(0, 300) };
  if (!existing || existing.ok !== it.lastUse.ok || now - (existing.savedAt || 0) > 60000) { it.lastUse.savedAt = now; try { saveBook(); } catch (e) { /* the status is best effort */ } }
  else it.lastUse.savedAt = existing.savedAt;
}

function saveConnection(b: Dict, user: User) {
  const r = prepare(b);
  if (typeof r === 'string') return r;
  const { id, type, cu: existing, config, secret, name } = r;
  // What was stored before the key was required may stay as it is: sharing such a connection must still work.
  if (!secretKey() && Object.keys(secret).length && !(existing && isDeepStrictEqual(decrypt(existing.secret), secret))) return 'Set DIXI_SECRET_KEY in .env first (for example: openssl rand -hex 32) and restart Dixi. Without it, the password would be stored unencrypted.';
  const it = existing || { id, type, by: user.email, at: Date.now(), owner: mail(user.email), byAdmin: ctx.isAdmin(user) };
  if (Array.isArray(b.dung)) it.dung = cleanUsers(b.dung);
  const tested = draftTests.get(fingerprint(r));
  const changed = !existing || !isDeepStrictEqual(existing.config || {}, config) || !isDeepStrictEqual(decrypt(existing.secret), secret);   // the order of the fields does not matter
  if (tested && Date.now() - tested.at < 600000) it.lastTest = tested;
  else if (changed) delete it.lastTest;
  if (type === 'files' && changed) dropFiles(id);
  Object.assign(it, { name, config, secret: encrypt(secret) });
  if (!secret.oauth) { delete it.oauthState; oauth.forget(id); }
  if (existing) Object.assign(it, { updatedBy: user.email, updatedAt: Date.now() });
  else book.items.push(it);
  book.items.sort((a, c) => a.id.localeCompare(c.id));
  saveBook();
  return null;
}

/** Memory one query of this kind of connection needs (lib/children.ts). */
const workMb = (type: string) => (type === 'files' ? children.FILES : children.QUERY);

/** Test a connection in a child process (same environment as a real build: preload, proxy, timeout). */
function testConnection(conn: Dict, req: Dict, blockPrivate: any) {
  return children.run(workMb(conn.type), () => new Promise<any>((resolve) => {
    const env = Object.assign(ctx.childEnv({}, 512), { DIXI_CONN: JSON.stringify(conn), DIXI_QUERY: JSON.stringify(req || {}) });
    if (blockPrivate) env.DIXI_BLOCK_PRIVATE = '1';
    const p = spawn(process.execPath, ['--import', urlModule.pathToFileURL(path.join(ctx.ROOT, 'preload.mjs')).href, path.join(ctx.ROOT, 'datasources', 'dixi-query.mjs'), '--test'],
      { cwd: ctx.ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', err = '';
    const killTimer = setTimeout(() => p.kill('SIGKILL'), 120000);
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { err += d; });
    p.on('close', () => {
      clearTimeout(killTimer);
      const lastLine = out.trim().split('\n').reverse().find((l) => l.startsWith('{'));
      try { resolve(JSON.parse(lastLine!)); } catch (e) { resolve({ ok: false, error: (err || out || 'Test ended without a result. It may have timed out (2 min).').slice(-600) }); }
    });
  })).catch((e) => ({ ok: false, error: e.message }));
}

// ── API ───────────────────────────────────────────────────────────────────────
function api(req: Req, res: Res, url: URL, user: User) {
  const p = url.pathname;
  if (p !== '/connections' && !p.startsWith('/_connections')) return false;
  const json = jsonTo(res);
  const adm = ctx.isAdmin(user);
  // The page is for admins and for people allowed to add connections (they see and manage their own).
  if (!adm && !canCreate(user)) {
    if (p === '/connections') { res.writeHead(403, { 'content-type': 'text/plain; charset=utf-8' }); res.end('Admins only.'); }
    else json(403, { error: 'Admins only.' });
    return true;
  }
  if (req.method === 'GET' && p === '/connections') {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    res.end(page());
    return true;
  }
  if (req.method === 'GET' && p === '/_connections') {
    loadBook();
    json(200, { items: book.items.filter((it) => adm || ownersOf(it) === mail(user.email)).map((it) => Object.assign(publicView(it, user), { canEdit: canChange(user, it) })),
      types: Object.fromEntries(Object.entries(TYPES).map(([k, v]) => [k, v.name])),
      encrypted: !!secretKey(), oauth: oauth.statusOf(), dixiReports: adm && ctx.reportsOf ? ctx.reportsOf('dixi', user) : [],
      admin: adm, me: mail(user.email), groups: (ctx.listGroups && ctx.listGroups()) || [] });
    return true;
  }
  // The provider sends the admin's browser back here (in the sign-in pop-up). Answers with a tiny page that tells
  // the Connections page and closes itself.
  if (req.method === 'GET' && p === '/_connections/oauth/callback') {
    const resultPage = (ok: boolean, msg: string) => {
      res.writeHead(ok ? 200 : 400, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
      res.end(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Dixi sign-in</title>`
        + `<style>html{-webkit-text-size-adjust:100%}body{font:15px/1.5 system-ui,sans-serif;margin:40px;color:#1b2030}b{color:${ok ? '#1f8a5b' : '#c0392b'}}</style>`
        + `<p><b>${ok ? '✓ Signed in' : '✗ Sign-in failed'}</b></p><p>${esc(msg)}</p><p>You can close this window.</p>`
        + `<script>try{window.opener&&window.opener.postMessage({dixiOauth:${ok ? 'true' : 'false'},msg:${JSON.stringify(String(msg)).replace(/</g, '\\u003c')}},location.origin)}catch(e){}${ok ? 'setTimeout(function(){window.close()},800)' : ''}</script>`);
    };
    oauth.finishSignIn(url.searchParams, String(user.email || '').toLowerCase()).then((result) => {
      const it = find(result.id);
      if (!it) return resultPage(false, 'The connection was deleted during sign-in.');
      if (!canChange(user, it)) return resultPage(false, 'Only the owner of this connection or an admin can sign in to it.');
      const day = decrypt(it.secret);
      day.oauth = result.oauth;
      it.secret = encrypt(day);
      it.oauthState = { status: 'ok', error: '', checkedAt: Date.now() };
      Object.assign(it, { updatedBy: user.email, updatedAt: Date.now() });
      oauth.rememberAccess(it.id, result.access, result.oauth.refreshToken);
      saveBook();
      resultPage(true, `Connection "${it.id}" now uses ${result.oauth.account || 'your account'}.`);
    }).catch((e) => resultPage(false, e.message));
    return true;
  }
  if (req.method !== 'POST') { json(405, { error: 'Method not allowed.' }); return true; }
  // JSON only: an HTML form on a foreign page cannot send application/json without going through CORS.
  if (!/^application\/json/i.test(req.headers['content-type'] || '')) { json(415, { error: 'JSON only.' }); return true; }
  readBody(req, 200000).then(async (b) => {
    if (!b || typeof b !== 'object') return json(400, { error: 'Invalid JSON or body over 200 KB.' });
    if (p === '/_connections') {
      const existing = find(String(b.id || '').trim().toLowerCase());
      if (existing && !canChange(user, existing)) return json(403, { error: existing && ownersOf(existing) !== mail(user.email) && !adm ? 'This ID is already used by another connection. Choose another ID.' : 'Only the owner or an admin can change this connection.' });
      const problem = saveConnection(b, user);
      return problem ? json(400, { error: problem }) : json(200, { ok: true, item: publicView(find(String(b.id).trim().toLowerCase())) });
    }
    // Start «Sign in with …» for a SAVED connection in oauth mode. POST (CSRF-checked) → URL to open in a pop-up.
    if (p === '/_connections/oauth/begin') {
      const it = find(String(b.id || ''));
      if (!it) return json(404, { error: 'Save the connection first.' });
      if (!canChange(user, it)) return json(403, { error: 'Only the owner of this connection or an admin can sign in to it.' });
      if ((it.config || {} as Dict).authMode !== 'oauth') return json(400, { error: 'This connection does not use sign-in.' });
      const result = oauth.startSignIn({ id: it.id, type: it.type, config: it.config || {}, email: String(user.email || '').toLowerCase(), base: b.base });
      return result.error ? json(400, { error: result.error }) : json(200, result);
    }
    if (p === '/_connections/delete') {
      const it = find(String(b.id || ''));
      if (!it) return json(404, { error: 'Not found.' });
      if (!canChange(user, it)) return json(403, { error: 'Only the owner of this connection or an admin can delete it.' });
      const usedBy = ctx.usedBy ? ctx.usedBy(it.id) : [];
      if (usedBy.length && !b.force) return json(409, { error: `Used by: ${usedBy.join(', ')}. Their next refresh will fail.`, usedBy: usedBy });
      oauth.forget(it.id);
      if (it.type === 'files') dropFiles(it.id);
      book.items = book.items.filter((x) => x !== it);
      saveBook();
      return json(200, { ok: true });
    }
    // Test with the data currently typed in the form, NOT saved yet (editing an existing connection: empty secret field = use the saved secret).
    if (p === '/_connections/test-draft') {
      const r = prepare(b);
      if (typeof r === 'string') return json(400, { error: r });
      if (r.cu && !canChange(user, r.cu)) return json(403, { error: 'Only the owner of this connection or an admin can test it.' });
      const q: Dict = {};
      if (DIALECT[r.type]) q.sql = testSql(r.type);
      if (r.type === 'gsheet') { if (!r.config.spreadsheetId) return json(200, { ok: true, note: 'Key is valid. Add a default spreadsheet ID to test reading a sheet.' }); q.range = r.config.range || 'A1:Z20'; }
      if (r.type === 'excel365' && r.config.range) q.range = r.config.range;
      let conn, result;
      try { conn = await effectiveConfig({ id: r.id, type: r.type, config: r.config, secret: r.secret }, r.cu || null); result = await testConnection(conn, q, r.cu ? r.cu.byAdmin === false : !adm); }
      catch (e) { result = { ok: false, error: e.message }; }
      for (const [k, v] of draftTests) if (Date.now() - v.at > 600000) draftTests.delete(k);
      draftTests.set(fingerprint(r), briefTest(result));
      return json(200, result);
    }
    if (p === '/_connections/test') {
      let conn;
      try { conn = getFull(String(b.id || '')); } catch (e) { return json(404, { error: e.message }); }
      const it = find(conn.id);
      if (!canChange(user, it)) return json(403, { error: 'Only the owner of this connection or an admin can test it.' });
      // A custom query that fails says nothing about the connection itself: only the default test, or a success, counts.
      const isDefaultSql = !b.range && !b.path && (!b.sql || String(b.sql).trim().replace(/\s*;$/, '') === testSql(conn.type) || /^\s*select\s+1\s+as\s+ok\s*;?\s*$/i.test(String(b.sql)));
      try { conn = await effectiveConfig(conn, it); } catch (e) { const result = { ok: false, error: e.message }; if (it) saveTest(it, result); return json(200, result); }
      const q: Dict = {};
      if (b.sql) q.sql = String(b.sql).slice(0, 100000);
      if (b.range) q.range = String(b.range).slice(0, 200);
      if (b.path) q.path = String(b.path).slice(0, 500);
      if (b.spreadsheetId) q.spreadsheetId = String(b.spreadsheetId).trim().slice(0, 200);
      if (!q.sql && !q.range && !q.path) {
        if (DIALECT[conn.type]) q.sql = testSql(conn.type);
        if (conn.type === 'gsheet' && !conn.config.spreadsheetId) {
          return json(200, { ok: false, error: 'No default spreadsheet. Add its link in Edit, or test with "<ID>|Sheet1!A1:Z50".' });
        }
        if (conn.type === 'gsheet') q.range = conn.config.range || 'A1:Z20';
      }
      const result = await testConnection(conn, q, it && it.byAdmin === false);
      if (it && (isDefaultSql || result.ok)) saveTest(it, result);
      return json(200, result);
    }
    json(404, { error: 'not found' });
  }).catch((e) => json(400, { error: String(e && e.message || e) }));
  return true;
}

// ── page ──────────────────────────────────────────────────────────────────────
// All UI text in English (12.12.2026: English is the canonical UI text; translations are layered on top).
// The page runs INSIDE the cockpit frame (keeps the left menu, view «conn» in cockpit-core/page.js). Opening
// /connections directly redirects to ./#connections so the menu is still there.
function page() {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Connections</title>
<script src="_i18n.js"></script>
<script>if (window.top === window) location.replace('./#connections');</script>
<style>html{-webkit-text-size-adjust:100%;text-size-adjust:100%}${FRAME_CSS()}
/* Name + one short fact · status · number of reports · one button and «⋯» (20.12.2026). Everything else is in the details. */
.fit td.nm .tx{min-width:0;flex:1}.l1{display:flex;align-items:center;gap:6px;min-width:0}.l1 button.lk{font-weight:600}
.l1 .pill,.who{flex:none}.who{color:var(--muted);display:inline-flex}.who svg{width:15px;height:15px}
.fit tbody tr[data-i]{cursor:pointer}
.dot{display:inline-block;width:8px;height:8px;border-radius:50%;margin-right:6px;vertical-align:1px;background:var(--muted)}
.st-ok .dot{background:var(--ok,#1f8a5b)}.st-bad .dot{background:var(--err,#c0392b)}.st-warn .dot{background:var(--warn,#b26b00)}
.info{display:grid;grid-template-columns:130px 1fr;gap:10px 14px}.info>b{font-weight:500;color:var(--muted)}.info>div{min-width:0;overflow-wrap:anywhere}
.info .err{white-space:pre-wrap}.info ul{margin:0;padding:0;list-style:none}.info li+li{margin-top:4px}
.warn .acts{display:flex;gap:8px;flex-wrap:wrap;margin-top:8px}.warn .acts button{max-width:100%;overflow:hidden;text-overflow:ellipsis}
@media (max-width:600px){.info{grid-template-columns:1fr;gap:2px}.info>div{margin-bottom:8px}.fit td.cs{padding-left:34px}#dInfo .dlg-f,#form .dlg-f{flex-wrap:wrap}#form[open]{display:flex;flex-direction:column}#form .dlg-b{flex:1 1 auto;min-height:0}#form .dlg-f{justify-content:flex-end}#form .dlg-f .spacer{display:none}#form .dlg-f #fMsg:not(:empty){flex:1 0 100%}}
tr.builtin,.fit tbody tr[data-i]:hover{background:var(--surface-2)}
.pill.bi{background:var(--brand-soft,#e8ecf8);color:var(--brand)}
.more .menu .note{padding:4px 10px;font-size:12px}
.filters{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin:4px 0 10px}.filters input{max-width:260px}.filters select{max-width:200px}
.pick{display:grid;grid-template-columns:repeat(auto-fill,minmax(190px,1fr));gap:10px}
.pick button{display:flex;gap:10px;align-items:flex-start;text-align:left;height:auto;padding:12px;border:1px solid var(--line);border-radius:10px;background:var(--surface);white-space:normal}
.pick button:hover{border-color:var(--brand)}.pick b{display:block;margin-bottom:2px}.pick .note{font-size:12px;line-height:1.35}
.pick .ic{flex:none}
.auth-note{margin:2px 0 4px}
</style></head><body>
<div id="flash" role="status" aria-live="polite"></div>
<div class="toolbar"><h1>Connections</h1><span class="sub">Data sources for auto-refreshing reports</span><span class="spacer"></span>
  <button id="testAll" title="Test every connection and update its status">Test all</button><button class="pri" id="add">+ Add connection</button></div>
<div id="warn"></div>
<div class="filters"><input type="search" id="q" placeholder="Search connections" aria-label="Search connections">
  <select id="fLoai" aria-label="Type"><option value="">All types</option></select>
  <span class="note">Passwords, tokens and keys are encrypted and never shown again.</span></div>
<table class="fit"><thead><tr><th>Connection</th><th style="width:32%">Status</th><th style="width:120px">Used by</th><th style="width:165px"></th></tr></thead><tbody id="ds"><tr><td colspan="4" class="note">Loading…</td></tr></tbody></table>

<dialog id="dInfo"><div class="dlg-h" id="iTitle"></div><div class="dlg-b"><div class="info" id="iBody"></div></div>
  <div class="dlg-f" id="iFoot"></div></dialog>

<dialog id="dUse" class="wide"><div class="dlg-h" id="useTitle">Use in a report</div><div class="dlg-b">
  <p class="note" style="margin-top:0" id="useLead"></p>
  <pre id="useSpec" class="code" style="white-space:pre-wrap;user-select:all"></pre>
  <div class="row0"><button type="button" id="useCopy">Copy</button></div>
  <p class="note" id="useMore"></p></div>
  <div class="dlg-f"><span class="spacer"></span><button id="useClose">Close</button></div></dialog>

<dialog id="form" class="wide">
  <div class="dlg-h" id="fTitle">Add connection</div>
  <div class="dlg-b">
    <div id="fPick">
      <p class="note" style="margin-top:0">Select a data source type</p>
      <div class="pick" id="pickList"></div>
    </div>
    <div id="fMain">
      <div class="row0" style="align-items:center;margin-bottom:10px"><span id="fTypeLbl"></span><button type="button" id="fRepick">Change type</button></div>
      <select id="fType" hidden aria-hidden="true"></select>
      <div class="grid">
        <label for="fName">Name <span class="req">*</span></label><div><input id="fName" placeholder="e.g. BQ Sales"><div class="err" data-for="fName"></div></div>
        <label for="fId">ID <span class="req">*</span></label><div><input id="fId" placeholder="bq-sales"><div class="hint" id="fIdHint"></div><div class="err" data-for="fId"></div></div>
      </div>
      <div class="grid" id="fFields" style="margin-top:10px"></div>
      <div class="grid" style="margin-top:10px">
        <label for="fDung">Shared with</label><div><input id="fDung" list="fDungL" placeholder="emails or group names, separated by commas"><datalist id="fDungL"></datalist>
        <div class="hint">These people can use this connection in reports, and in Explore if it is a database, with its account. If empty, only the owner and admins can.</div></div>
      </div>
      <div id="fTestOut" hidden style="margin-top:10px"><div id="fTestMsg"></div><div id="fTestHint" class="hint"></div><pre id="fTestPre" hidden style="white-space:pre-wrap;word-break:break-word"></pre></div>
    </div>
  </div>
  <div class="dlg-f"><span id="fMsg" class="msg"></span><span class="spacer"></span><button id="fTest" title="Test without saving">Test connection</button><button id="fCancel">Cancel</button>
    <button id="fSaveAny" hidden title="Save although the test failed">Save anyway</button><button class="pri" id="fSave" title="Tests the connection, then saves it">Test &amp; save</button></div>
</dialog>

<dialog id="tForm">
  <div class="dlg-h">Test <code id="tId"></code></div>
  <div class="dlg-b">
    <p class="note" id="tHelp" style="margin-top:0"></p>
    <textarea id="tIn"></textarea>
    <div id="tMsg" class="msg" style="margin-top:8px"></div>
    <pre id="tOut" hidden></pre>
  </div>
  <div class="dlg-f"><span class="spacer"></span><button id="tClose">Close</button><button class="pri" id="tRun">Run test</button></div>
</dialog>

<script>
${TZ.CLIENT}
(function(){
${folder.PAGE_JS}
// [key, label, hint, options]. A key starting with '*' = secret. Options: req (required), auth (shown only when that auth method is chosen),
// file (allow choosing / dropping a file), opts (select box: values, or [value, text]), hint (a line under the field), when (connect-folder.js).
var SSL = ['require','verify-full','disable'];
var AWS = ['ap-southeast-1','ap-southeast-2','ap-southeast-3','ap-northeast-1','ap-northeast-2','ap-south-1','ap-east-1','eu-west-1','eu-west-2','eu-central-1','us-east-1','us-east-2','us-west-2','ca-central-1','sa-east-1'];
var FIELDS = {
  databricks: [['host','Workspace host','adb-xxxx.azuredatabricks.net',{req:1}],['warehouseId','SQL warehouse ID','',{req:1}],['catalog','Default catalog','optional'],['schema','Default schema','optional'],
    ['*token','Personal access token','dapi…',{req:1,auth:'token'}],
    ['clientId','Client ID','Service principal application ID',{req:1,auth:'sp'}],['*clientSecret','Client secret','',{req:1,auth:'sp'}],
    ['@signin','Account','',{auth:'oauth'}]],
  bigquery: [['*serviceAccountJson','Service account key','Paste the .json key, or choose / drop the file',{req:1,file:'.json',auth:'sa'}],['@signin','Account','',{auth:'oauth'}],
    ['projectId','Project ID','From the key if empty (required for sign-in)'],
    ['location','Location','Select or enter a region',{list:['US','EU','asia-southeast1','asia-southeast2','asia-east1','asia-east2','asia-northeast1','asia-northeast3','asia-south1','australia-southeast1','europe-west1','europe-west3','us-central1','us-east1','us-west1']}]],
  gsheet: [['*serviceAccountJson','Service account key','Paste the .json key, or choose / drop the file',{req:1,file:'.json',auth:'sa'}],['@signin','Account','',{auth:'oauth'}],
    ['spreadsheetId','Spreadsheet link','Paste the sheet link (or its ID)',{reqFor:'public'}],['range','Default range','e.g. Sheet1!A:Z (existing tab)'],
    ['allowWrite','Allow Forms to add rows','',{opts:['no','yes'],auth:'oauth sa'}]],
  excel365: [['readMode','Read','',{opts:[['file','One file'],['folder','All files of a folder']]}],['fileUrl','File link','',{req:1}]].concat(FOLDER_FIELDS, [['range','Sheet / range','e.g. Sheet1 or Sheet1!A1:F500 (empty = first sheet)'],['@signin','Account','',{auth:'oauth'}],
    ['tenantId','Tenant ID','Directory (tenant) ID of the app registration',{req:1,auth:'app'}],['clientId','Client ID','Application (client) ID',{req:1,auth:'app'}],
    ['*clientSecret','Client secret','',{req:1,auth:'app'}]]),
  http: [['url','URL','https://…/data.csv',{req:1}],['format','Format','csv or json (auto if empty)'],['rowsPath','JSON rows path','e.g. data.items'],['delimiter','CSV delimiter','Comma or semicolon'],
    ['headerName','Auth header name','e.g. Authorization'],['*headerValue','Auth header value','e.g. Bearer …']],
  postgres: [['host','Host','db.example.com or IP',{req:1}],['port','Port','5432'],['database','Database','',{req:1}],['user','User','A read-only user',{req:1}],
    ['sslMode','SSL mode','',{opts:SSL}],['*password','Password','',{req:1}]],
  mysql: [['host','Host','db.example.com or IP',{req:1}],['port','Port','3306'],['database','Database','',{req:1}],['user','User','A read-only user',{req:1}],
    ['sslMode','SSL mode','',{opts:SSL}],['*password','Password','',{req:1}]],
  sqlserver: [['host','Host','sql.example.com or myserver.database.windows.net',{req:1}],['port','Port','1433'],['instance','Named instance','e.g. SQLEXPRESS (port is ignored)'],
    ['database','Database','',{req:1}],['user','User (SQL login)','A read-only login',{req:1}],['sslMode','Encryption','',{opts:SSL}],['*password','Password','',{req:1}]],
  snowflake: [['account','Account identifier','myorg-myaccount (or xy12345.ap-southeast-1)',{req:1}],['host','Host override','Only for PrivateLink'],
    ['user','User','Service user',{req:1,auth:'key'}],['warehouse','Warehouse',''],['database','Database','optional'],['schema','Schema','optional'],['role','Role','A read-only role'],
    ['*privateKey','Private key (PEM)','-----BEGIN PRIVATE KEY----- … or choose / drop the .p8 file',{req:1,auth:'key',file:'.p8,.pem,.key'}],['*privateKeyPassphrase','Key passphrase','only if the key is encrypted',{auth:'key'}],
    ['*token','Programmatic access token','',{req:1,auth:'pat'}]],
  clickhouse: [['host','Host','abc123.eu-west-1.aws.clickhouse.cloud or IP',{req:1}],['port','Port','8443 with TLS, 8123 without (HTTP interface)'],['database','Database','default'],['user','User','A read-only user',{req:1}],
    ['sslMode','SSL mode','',{opts:['verify-full','require','disable']}],['*password','Password','']],
  redshift: [['host','Host','my-cluster.abc123.ap-southeast-1.redshift.amazonaws.com',{req:1}],['port','Port','5439'],['database','Database','dev',{req:1}],['user','User','A read-only user',{req:1}],
    ['sslMode','SSL mode','',{opts:SSL}],['*password','Password','',{req:1}]],
  oracle: [['host','Host','db.example.com or IP',{req:1}],['port','Port','1521, or 2484 with TLS'],['database','Service name','e.g. ORCLPDB1',{req:1}],['user','User','A read-only user',{req:1}],
    ['sslMode','Encryption','',{opts:[['disable','None'],['require','TLS'],['verify-full','TLS, and check the server name']]}],['*password','Password','',{req:1}]],
  trino: [['host','Host','trino.example.com',{req:1}],['port','Port','443 with TLS, 8080 without'],['catalog','Catalog','e.g. hive or iceberg',{req:1}],['schema','Default schema','optional'],['user','User','',{req:1}],
    ['sslMode','SSL mode','',{opts:['verify-full','require','disable']}],['*password','Password','',{req:1,auth:'password'}],['*token','JWT','',{req:1,auth:'token'}]],
  athena: [['region','AWS region','e.g. ap-southeast-1',{req:1,list:AWS}],['schema','Default database','optional'],['workgroup','Workgroup','primary'],['outputLocation','Query result location','s3://bucket/athena/ (only if the workgroup has none)'],
    ['catalog','Data catalog','AwsDataCatalog'],['accessKeyId','Access key ID','AKIA…',{req:1}],['*secretAccessKey','Secret access key','',{req:1}]],
  files: [['endpoint','Endpoint','https://minio.example.com or https://<account>.r2.cloudflarestorage.com',{req:1,auth:'s3c'}],['bucket','Bucket','Name, or s3://bucket/folder',{req:1}],['prefix','Folder','optional: read only what is below it'],
    ['region','AWS region','e.g. ap-southeast-1',{req:1,auth:'s3',list:AWS}],['accessKeyId','Access key ID','Empty for a public bucket',{auth:'s3 s3c'}],['*secretAccessKey','Secret access key','',{auth:'s3 s3c'}],
    ['*serviceAccountJson','Service account key','Paste the .json key, or choose / drop the file. Empty for a public bucket',{file:'.json',auth:'gcs'}]]
};
// Types with several auth methods: only show the fields of the chosen method. Sign-in comes first: it is the easy way for
// most people. When this server has no OAuth app for the provider, a new connection starts on the next method instead.
var AUTH = {
  databricks: { label: 'Authentication', opts: [['oauth','Sign in with Databricks'],['token','Personal access token'],['sp','Service principal (advanced)']],
    detect: function(it){ return it && it.config.authMode === 'oauth' ? 'oauth' : it && it.config.clientId && !it.secret.token ? 'sp' : 'token'; } },
  bigquery: { label: 'Authentication', opts: [['oauth','Sign in with Google'],['sa','Service account key (advanced)']],
    detect: function(it){ return it && it.config.authMode === 'oauth' ? 'oauth' : 'sa'; } },
  gsheet: { label: 'Authentication', opts: [['oauth','Sign in with Google'],['public','Public link (no sign-in)'],['sa','Service account key (advanced)']],
    detect: function(it){ return it && it.config.authMode === 'oauth' ? 'oauth' : it && it.config.authMode === 'public' ? 'public' : 'sa'; },
    fallback: 'public' },
  excel365: { label: 'Authentication', opts: [['oauth','Sign in with Microsoft'],['app','App registration (advanced, best for scheduled reports)']],
    detect: function(it){ return it && (it.config.authMode === 'app' || (it.config.authMode !== 'oauth' && it.config.clientId)) ? 'app' : 'oauth'; } },
  snowflake: { label: 'Authentication', opts: [['key','Key pair (recommended)'],['pat','Programmatic access token']],
    detect: function(it){ return it && it.secret.token && !it.secret.privateKey ? 'pat' : 'key'; } },
  trino: { label: 'Authentication', opts: [['password','User and password'],['token','JWT'],['none','No password']],
    detect: function(it){ return it && it.secret.token ? 'token' : it && !it.secret.password ? 'none' : 'password'; } },
  files: { label: 'Storage', opts: [['s3','Amazon S3'],['gcs','Google Cloud Storage'],['s3c','Other S3-compatible storage (MinIO, Cloudflare R2…)']],
    detect: function(it){ return it && it.config.authMode || 's3'; } }
};
/** Method for a NEW connection: sign-in when this server has it set up, otherwise the next method. */
function defaultAuth(t){
  var auth = AUTH[t]; if (!auth) return '';
  var pv = PROV[t];
  if (auth.opts[0][0] === 'oauth' && !(pv && S.oauth[pv[0]])) return auth.fallback || auth.opts[1][0];
  return auth.opts[0][0];
}
// One line under the method picker: what this way of connecting means, and what to set up — next to the fields it is about.
var SA_DOC = 'https://cloud.google.com/iam/docs/service-accounts-create';
var AUTH_NOTE = {
  gsheet: { oauth: 'Reads every sheet your Google account can open. Refreshes use your access. If this access ends, a new sign-in is required. For form entries, set "Allow Forms to add rows" to yes before signing in.',
    public: 'For a sheet shared as "Anyone with the link" (Viewer). No sign-in or key is required. Anyone with the link can see the data. Read-only.',
    sa: 'Independent of individual accounts. Share the spreadsheet with the service account email (Viewer, or Editor if Forms add rows) and enable the Google Sheets API in its project.' },
  bigquery: { oauth: 'Queries with your Google account. Refreshes use your access. If this access ends, a new sign-in is required.',
    sa: 'Independent of individual accounts. The service account requires BigQuery Job User (billing project) and BigQuery Data Viewer (dataset).' },
  databricks: { oauth: 'Signs in to one workspace with your Databricks account.', token: 'A personal access token from User settings → Developer.',
    sp: 'A read-only service principal. Refreshes are independent of individual accounts.' },
  excel365: { oauth: 'Uses your access to the file. Refreshes depend on this account.', app: 'Entra app with Microsoft Graph application permission Files.Read.All or Sites.Read.All and admin consent.' },
  files: { gcs: 'The service account requires Storage Object Viewer on the bucket.', s3: 'The key requires s3:ListBucket on the bucket and s3:GetObject on its files.', s3c: 'Any storage with the S3 API: endpoint, access key and secret key.' }
};
var AUTH_LINK = { gsheet: { sa: SA_DOC }, bigquery: { sa: SA_DOC }, files: { gcs: SA_DOC } };
// What each type is for — shown on the type cards of «Add connection».
var DESC = { gsheet: 'A Google Sheet: public link, Google sign-in or service account. For reports, not Explore', bigquery: 'Google BigQuery datasets',
  excel365: 'Excel or CSV files in OneDrive / SharePoint: one file, or a folder of files. For reports, not Explore', sqlserver: 'SQL Server and Azure SQL', postgres: 'PostgreSQL databases',
  mysql: 'MySQL and MariaDB databases', databricks: 'Databricks SQL warehouse', snowflake: 'Snowflake data warehouse',
  clickhouse: 'ClickHouse server or ClickHouse Cloud', redshift: 'Amazon Redshift cluster or serverless', oracle: 'Oracle Database 12.1 and later', trino: 'Trino or Starburst: one catalog', athena: 'Amazon Athena over a data lake',
  files: 'CSV, Parquet and JSON files in a bucket: each folder is a table. For reports and Explore',
  http: 'Any CSV or JSON file at an https address. For reports, not Explore' };
var TYPE_ORDER = ['gsheet','excel365','bigquery','snowflake','databricks','redshift','postgres','mysql','sqlserver','oracle','clickhouse','trino','athena','files','http'];
var HELP = {
  databricks: 'Requires CAN USE on the SQL warehouse and SELECT on the tables. For scheduled refreshes, a read-only service principal is recommended over a personal token or sign-in.',
  bigquery: '',
  gsheet: '',
  http: 'An https URL that returns CSV or JSON. For a Google Sheet, use the Google Sheets type with "Public link".',
  postgres: 'Use a SELECT-only user and allow the Dixi server IP (pg_hba.conf, firewall). Set SSL to disable only if the server has no SSL.',
  mysql: 'Use a SELECT-only user allowed from the Dixi server IP. Set SSL to disable only if the server has no SSL.',
  sqlserver: 'Use a SQL login with db_datareader only. Windows and Entra sign-in are not supported.',
  clickhouse: 'Dixi uses the HTTP interface. Use a user with SELECT rights only and a normal or readonly = 2 profile (readonly = 1 refuses the settings Dixi needs).',
  redshift: 'Use a SELECT-only user and allow the Dixi server IP in the security group. The cluster must be publicly accessible, or reachable through a VPN.',
  oracle: 'Use a user with CREATE SESSION and SELECT rights only. No Oracle client is required.',
  trino: 'One connection reads one catalog. Percentiles and dates follow the rules of Dixi, whatever the connector behind the catalog.',
  athena: 'The key requires athena:StartQueryExecution, GetQueryExecution and GetQueryResults, read access to Glue and to the data, and write access to the query result location. AWS charges for the data each query reads.',
  files: 'A folder is a table with all files below it; a file outside a folder is a table of its own. Column names come from the files. Dixi loads the files of the tables a query uses, up to 2 GB, and keeps a copy for the next query.',
  excel365: 'Reads an Excel workbook (.xlsx) or a CSV file stored in OneDrive or SharePoint, or all files of a folder as one table. For scheduled reports, an app registration is recommended because it is independent of individual accounts.',
  snowflake: 'Create a service user with a read-only role and set its public key: ALTER USER … SET RSA_PUBLIC_KEY=\\'…\\'. Then paste the PKCS#8 private key here.'
};
// Icon per type: abbreviation on the source's brand color.
var ICON = { databricks:['DB','#D42A17'], bigquery:['BQ','#4285F4'], gsheet:['GS','#0F9D58'], http:['URL','#64748b'],
  postgres:['PG','#336791'], excel365:['XL','#217346'], mysql:['MY','#00758F'], sqlserver:['SQL','#CC2927'], snowflake:['SF','#29B5E8'],
  clickhouse:['CH','#B58900'], redshift:['RS','#205B99'], oracle:['OR','#C74634'], trino:['TR','#C2188B'], athena:['AT','#7B42BC'], files:['S3','#2E7D32'], dixi:['DX','#344fa2'] };
var SQL_TYPES = ['databricks','bigquery','postgres','mysql','sqlserver','snowflake','clickhouse','redshift','oracle','trino','athena','files'];
var S = { items: [], types: {}, edit: null, oauth: {} };
var PROV = { excel365: ['microsoft','Microsoft'], gsheet: ['google','Google'], bigquery: ['google','Google'], databricks: ['databricks','Databricks'] };
var ENV = { microsoft: 'DIXI_MS_CLIENT_ID and DIXI_MS_CLIENT_SECRET', google: 'DIXI_GOOGLE_CLIENT_ID and DIXI_GOOGLE_CLIENT_SECRET', databricks: 'DIXI_DBX_OAUTH_CLIENT_ID' };
// The address the provider sends the browser back to — the admin registers it with Microsoft / Google / Databricks.
function redirectUri(){ return location.origin + location.pathname.replace(/[^/]*$/, '') + '_connections/oauth/callback'; }
var $ = function(s){ return document.querySelector(s); };
var $$ = function(s){ return Array.prototype.slice.call(document.querySelectorAll(s)); };
var esc = function(s){ return String(s == null ? '' : s).replace(/[&<>"']/g, function(c){ return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]; }); };
function post(p, b){ return fetch(p, {method:'POST', headers:{'content-type':'application/json'}, body: JSON.stringify(b)})
  .then(function(r){ return r.json().then(function(j){ if(!r.ok){ var e = new Error(j.error || ('HTTP '+r.status)); e.j = j; throw e; } return j; }); }); }
var flashT;
function flash(msg, bad){ var f = $('#flash'); f.className = 'on ' + (bad ? 'bad' : 'ok'); f.textContent = msg; clearTimeout(flashT); flashT = setTimeout(function(){ f.className = ''; }, bad ? 7000 : 3500); }
function slug(s){ return String(s||'').toLowerCase().normalize('NFD').replace(/[\\u0300-\\u036f]/g,'').replace(/đ/g,'d').replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,'').slice(0,40); }
function icon(t){ var i = ICON[t] || ['?','#64748b']; return '<span class="ic" translate="no" style="background:'+i[1]+'">'+i[0]+'</span>'; }
function load(){ return fetch('_connections').then(function(r){ return r.json(); }).then(function(d){ S.items = d.items; S.types = d.types; S.oauth = d.oauth || {}; render(d); }); }
/** The one fact that tells two connections of the same type apart: project, server, or a link to the file. */
function subText(it){
  var c = it.config || {};
  if (it.type === 'databricks') return esc(c.host);
  if (it.type === 'bigquery') return esc(c.projectId);
  if (it.type === 'gsheet') return c.spreadsheetId ? oLink('https://docs.google.com/spreadsheets/d/'+c.spreadsheetId+'/edit', 'Open sheet') : '';
  if (it.type === 'excel365') return sheetLink(c.fileUrl);
  if (it.type === 'http') return /docs\\.google\\.com\\/spreadsheets/.test(c.url || '') ? oLink(c.url, 'Open sheet') : sheetLink(c.url);
  if (it.type === 'snowflake') return esc(c.account);
  if (it.type === 'files') return esc(c.bucket + (c.prefix ? '/' + c.prefix : ''));
  if (it.type === 'athena') return esc(c.region + (c.schema ? ' / ' + c.schema : ''));
  if (it.type === 'trino') return esc(c.host + ' / ' + c.catalog);
  return c.host ? esc(c.host + (c.database ? '/' + c.database : '')) : '';
}
/** «Signed in as …» line for a signed-in connection, in the table and in the form. */
function signInText(it){
  var o = it && it.oauth; if (!o) return '';
  if (o.status === 'none') return '<span class="bad">Not signed in</span>';
  if (o.status === 'expired') return '<span class="bad" title="'+esc(o.error)+'">Sign-in expired. Sign in again.</span>';
  return '<span class="ok">✓</span> signed in as <b>'+esc(o.account || 'your account')+'</b>';
}
/** «1jqA…SDOgE»: the start and end of a long ID, enough to recognise it. */
function shorten(s, a, b){ s = String(s || ''); return s.length > a + b + 1 ? s.slice(0, a)+'…'+s.slice(-b) : s; }
function oLink(href, text){ return '<a href="'+esc(href)+'" target="_blank" rel="noopener noreferrer" title="'+esc(href)+'"><span>'+esc(text)+'</span> ↗</a>'; }
/** A link, said briefly: a Google Sheet by its ID, anything else by its host. */
function sheetLink(url){
  var m = /docs\\.google\\.com\\/spreadsheets\\/d\\/([A-Za-z0-9_-]+)/.exec(url || '');
  if (m) return oLink(url, 'Google Sheet · '+shorten(m[1], 4, 5));
  try { var u = new URL(url); return oLink(url, u.host + (u.pathname.length > 1 ? '/…' : '')); } catch (e) { return esc(shorten(url, 20, 8)); }
}
function details(it){
  var c = it.config, s = it.secret, out = [];
  var dn = c.authMode === 'oauth';
  if (it.type === 'databricks') out.push(esc(c.host), 'warehouse <code>'+esc(shorten(c.warehouseId, 6, 4))+'</code>', dn ? '' : s.token ? 'token '+esc(s.token) : 'OAuth '+esc(shorten(c.clientId||'', 6, 4)));
  if (it.type === 'bigquery') out.push('project <code>'+esc(c.projectId)+'</code>', dn ? 'signed in' : '<span title="'+esc(c.clientEmail)+'">'+esc(String(c.clientEmail || '').split('@')[0])+'@…</span>');
  if (it.type === 'gsheet') out.push(c.spreadsheetId ? oLink('https://docs.google.com/spreadsheets/d/'+c.spreadsheetId+'/edit', 'Google Sheet · '+shorten(c.spreadsheetId, 4, 5)) : '',
    c.authMode === 'public' ? 'public link' : dn ? '' : 'share with <code title="'+esc(c.clientEmail)+'">'+esc(String(c.clientEmail || '').split('@')[0])+'@…</code>',
    c.allowWrite === 'yes' ? 'Forms can add rows' : '');
  if (it.type === 'excel365') out.push(sheetLink(c.fileUrl), c.readMode === 'folder' ? '<code>'+esc(c.filePattern)+'</code>'+(c.subfolders ? ' <span>with subfolders</span>' : '') : '', c.range ? '<code>'+esc(c.range)+'</code>' : '', dn ? '' : 'app <code>'+esc(String(c.clientId || '').slice(0, 8))+'…</code>');
  if (it.type === 'http') out.push(sheetLink(c.url), c.format ? esc(c.format.toUpperCase()) : '');
  if (it.type === 'snowflake') out.push('<code>'+esc(c.account)+'</code>', esc(c.user || ''), c.warehouse ? 'warehouse '+esc(c.warehouse) : '', s.token ? 'token '+esc(s.token) : (c.publicKeyFp ? 'key '+esc(c.publicKeyFp.slice(0, 18))+'…' : ''));
  if (it.type === 'sqlserver') out.push('<code>'+esc(c.user)+'@'+esc(c.host)+(c.instance ? '\\\\'+esc(c.instance) : ':'+esc(c.port || 1433))+'/'+esc(c.database)+'</code>', 'encrypt '+esc(c.sslMode || 'require'));
  if (it.type === 'postgres' || it.type === 'mysql' || it.type === 'redshift') out.push('<code>'+esc(c.user)+'@'+esc(c.host)+':'+esc(c.port || ({ mysql: 3306, redshift: 5439 })[it.type] || 5432)+'/'+esc(c.database)+'</code>', 'SSL '+esc(c.sslMode || 'require'));
  if (it.type === 'clickhouse' || it.type === 'trino' || it.type === 'oracle') out.push('<code>'+esc(c.user)+'@'+esc(c.host)+(c.port ? ':'+esc(c.port) : '')+'/'+esc(c.database || c.catalog || 'default')+'</code>', it.type === 'oracle' ? 'encryption '+esc(c.sslMode || 'disable') : 'SSL '+esc(c.sslMode || 'verify-full'));
  if (it.type === 'athena') out.push(esc(c.region), 'workgroup <code>'+esc(c.workgroup || 'primary')+'</code>', 'key '+esc(shorten(c.accessKeyId, 4, 4)));
  if (it.type === 'files') out.push('<code>'+esc((c.authMode === 'gcs' ? 'gs://' : 's3://')+c.bucket+'/'+(c.prefix || ''))+'</code>', c.endpoint ? esc(c.endpoint) : esc(c.region || ''), c.clientEmail ? '<span title="'+esc(c.clientEmail)+'">'+esc(String(c.clientEmail).split('@')[0])+'@…</span>' : c.accessKeyId ? 'key '+esc(shorten(c.accessKeyId, 4, 4)) : 'public bucket');
  // Each piece in its own element: plain words («public link», «signed in») get translated on their own.
  // One per line, cut with «…» when too long (the full text stays in the title).
  return out.filter(Boolean).map(function(x){ var t = String(x).replace(/<[^>]*>/g, ''); return '<div title="'+esc(t)+'">'+(x.charAt(0) === '<' ? x : '<span>'+x+'</span>')+'</div>'; }).join('');
}
function timeText(ms){ return ms ? new Date(Number(ms) + dixiOff(ms)).toLocaleString('en-GB', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: 'UTC' }) : ''; }
/** Status column: sign-in state first (a missing / expired sign-in blocks every refresh), then the last test. */
function stateOf(it){
  var o = it.oauth, t = it.lastTest;
  if (o && o.status === 'none') return { k: 'bad', ten: 'Not signed in', ly: 'Click "Sign in"' };
  if (o && o.status === 'expired') return { k: 'bad', ten: 'Sign-in expired', ly: o.error || 'Sign in again' };
  if (it.secretError) return { k: 'bad', ten: 'Error', ly: it.secretError };
  // A report that really refreshed through this connection is the best evidence; it wins over a plain test, which
  // cannot know each query's own path / range (a URL connection whose bare address redirects still works for its reports).
  var u = it.lastUse, dayMs = 86400000;
  if (u && u.ok && (!t || t.ok || u.at > t.at - dayMs)) {
    return { k: 'ok', ten: 'OK', ly: 'used by ' + u.report, at: u.at,
      full: t && !t.ok ? 'Reports using this connection refresh correctly. The connection test fails: ' + t.error : '' };
  }
  if (u && !u.ok && (!t || u.at > t.at)) return { k: 'bad', ten: 'Error', ly: hintFor(it.type, u.error) || ('refresh of ' + u.report + ' failed'), full: u.error, at: u.at };
  if (!t && it.type === 'gsheet' && !it.config.spreadsheetId) return { k: '', ten: 'Not tested', ly: 'default sheet link required for testing' };
  if (!t) return { k: '', ten: 'Not tested', ly: 'since the last change' };
  if (t.ok) return { k: 'ok', ten: 'OK', ly: 'last tested', at: t.at };
  return { k: 'bad', ten: 'Error', ly: hintFor(it.type, t.error) || String(t.error || '').split('\\n')[0].slice(0, 90), full: t.error, at: t.at };
}
function stateCell(it){
  var s = stateOf(it);
  return '<span class="st-'+s.k+'" title="'+esc(s.full || s.ly)+'"><span class="dot"></span><b>'+esc(s.ten)+'</b></span>'
    + (s.k === 'bad' ? '<div class="note" style="white-space:normal">'+esc(s.ly)+'</div>' : '');
}
function reportCount(n){ return n === 1 ? '1 report' : n + ' reports'; }
function usedByCell(id, list){ return list.length ? '<button class="lk" data-info="'+esc(id)+'">'+reportCount(list.length)+'</button>' : ''; }
// Owner and who it is shared with (a connection belongs to a team: its owner shares «use» with people / groups).
function groupName(gid){ var g = ((S.d && S.d.groups) || []).filter(function(x){ return x.id === gid; })[0]; return g ? g.ten : gid; }
function sharedNames(it){ return (it.dung || []).map(function(g){ return g.kieu === 'nhom' ? groupName(g.id) : g.id; }).join(', '); }
/** Shown only when the connection IS shared: private is the normal case, a lock on every row would say nothing. */
function shareCell(it){
  var t = sharedNames(it); if (!t) return '';
  return '<span class="who" role="img" title="Shared with '+esc(t)+'" aria-label="Shared with '+esc(t)+'"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><path d="M16 4.8a3.5 3.5 0 0 1 0 6.4"/><path d="M18.5 14.3A6.5 6.5 0 0 1 21.5 20"/></svg></span>';
}
function find(id){ return id === 'dixi' ? { id: 'dixi', name: 'Dixi tables', type: 'dixi', typeName: 'Data entry', config: {}, reports: (S.d && S.d.dixiReports) || [] } : S.items.filter(function(x){ return x.id === id; })[0]; }
/** Everything that does not fit a row: the reason of a failure, ID, owner, sharing, account and the reports. Readable on a
 *  phone too, where a tooltip cannot be opened. */
function openDetails(id){
  var it = find(id); if (!it) return;
  S.info = id;
  var isDixi = id === 'dixi', s = isDixi ? { k: 'ok', ten: 'OK', ly: 'always available' } : stateOf(it), list = it.reports || [];
  var o = it.oauth, lines = [];
  // Reason and time in separate elements: the translation layer translates the reason as a whole sentence.
  lines.push(['Status', '<span class="st-'+s.k+'"><span class="dot"></span><b>'+esc(s.ten)+'</b></span> <span class="note"><span>'+esc(s.ly)+'</span>'+(s.at ? ' · <span>'+esc(timeText(s.at))+'</span>' : '')+'</span>'
    + (s.full && s.full !== s.ly ? '<div class="'+(s.k === 'bad' ? 'err' : 'note')+'">'+esc(s.full)+'</div>' : '')]);
  lines.push(['ID', '<code>'+esc(it.id)+'</code> <button data-copyid="'+esc(it.id)+'" class="chip">Copy</button>']);
  lines.push(['Source', '<div>'+esc(it.typeName)+'</div>'+(isDixi ? '<div class="note">Read-only for reports</div>' : details(it))]);
  if (o && o.signedIn) lines.push(['Account', signInText(it)]);
  if (!isDixi) {
    lines.push(['Owner', esc(it.owner || '—')]);
    lines.push(['Shared with', sharedNames(it) ? esc(sharedNames(it)) : '<span class="note">Not shared</span>']);
  }
  lines.push(['Used by', list.length ? '<ul>'+list.map(function(r){ return '<li><a href="r/'+encodeURIComponent(r.id)+'" target="_top">'+esc(r.title)+'</a>'+(r.draft ? ' <span class="pill">Draft</span>' : '')+'</li>'; }).join('')+'</ul>' : '<span class="note">No reports</span>']);
  $('#iTitle').innerHTML = '<span class="tname">'+icon(it.type)+'<span>'+esc(it.name)+'</span></span>';
  $('#iBody').innerHTML = lines.map(function(h){ return '<b>'+h[0]+'</b><div>'+h[1]+'</div>'; }).join('');
  $('#iFoot').innerHTML = (it.canEdit ? '<button class="del" data-d="'+esc(id)+'">Delete…</button>' : '')+'<span class="spacer"></span><button data-iclose="1">Close</button>'
    + (isDixi || it.canEdit ? '<button data-use="'+esc(id)+'">Use in a report</button>' : '')
    + (it.canEdit ? '<button data-t="'+esc(id)+'">Test</button><button data-e="'+esc(id)+'">Edit</button>'+(needsSignIn(it) ? '<button class="pri" data-signin="'+esc(id)+'">Sign in</button>' : '') : '');
  if (!$('#dInfo').open) $('#dInfo').showModal();
}
function needsSignIn(it){ return !!(it.oauth && it.oauth.status !== 'ok'); }
function readUsers(txt){
  var gs = (S.d && S.d.groups) || [];
  return String(txt || '').split(',').map(function(x){ return x.trim(); }).filter(Boolean).map(function(x){
    var g = gs.filter(function(y){ return y.ten.toLowerCase() === x.toLowerCase() || y.id === x.toLowerCase(); })[0];
    return g ? { kieu: 'nhom', id: g.id } : { kieu: 'nguoi', id: x.toLowerCase() };
  });
}
function render(d){
  if (d) S.d = d; d = S.d;
  var waiting = S.items.filter(needsSignIn), button = waiting.filter(function(it){ return it.canEdit; });
  // One button per connection: each sign-in is its own window and may use another account.
  $('#warn').innerHTML = (d.encrypted ? '' : '<div class="warn">DIXI_SECRET_KEY is not set, so secrets are stored unencrypted.</div>')
    + (waiting.length ? '<div class="warn"><div>'+waiting.length+(waiting.length === 1 ? ' connection needs' : ' connections need')+' sign-in. Reports using '+(waiting.length === 1 ? 'it' : 'them')+' cannot refresh until sign-in is completed.</div>'
      + (button.length ? '<div class="acts">'+button.slice(0, 5).map(function(it){ return '<button data-signin="'+esc(it.id)+'"><span>Sign in</span> · <span translate="no">'+esc(it.name)+'</span></button>'; }).join('')+(button.length > 5 ? '<span class="note">+ '+(button.length - 5)+'</span>' : '')+'</div>' : '')+'</div>' : '');
  // Type filter: only the types in use, so the list stays short.
  var typeSet = {}; S.items.forEach(function(it){ typeSet[it.type] = it.typeName; });
  var chosen = $('#fLoai').value;
  $('#fLoai').innerHTML = '<option value="">All types</option>' + Object.keys(typeSet).sort().map(function(k){ return '<option value="'+k+'">'+esc(typeSet[k])+'</option>'; }).join('');
  $('#fLoai').value = typeSet[chosen] ? chosen : '';
  var q = $('#q').value.trim().toLowerCase(), typeFilter = $('#fLoai').value;
  var list = S.items.filter(function(it){
    return (!typeFilter || it.type === typeFilter) && (!q || (it.name+' '+it.id+' '+it.typeName+' '+(it.owner || '')+' '+sharedNames(it)+' '+JSON.stringify(it.config)).toLowerCase().indexOf(q) >= 0);
  });
  // The built-in «dixi» connection: always there, cannot be edited — first row, so nobody misses it.
  var isDixi = !typeFilter && (!q || 'dixi data entry uploads forms built-in'.indexOf(q) >= 0)
    ? tableRow(find('dixi'), '<span class="st-ok" title="always available"><span class="dot"></span><b>OK</b></span>', '', ['', '']) : '';
  $('#ds').innerHTML = isDixi + (list.length ? list.map(function(it){
    var s = stateOf(it), n = (it.reports || []).length, e = esc(it.id);
    if (!it.canEdit) return tableRow(it, stateCell(it), '<span class="note">view only</span>', null);
    // One button that fits the state; the rest is under «⋯».
    return tableRow(it, stateCell(it), needsSignIn(it) ? '<button class="pri" data-signin="'+e+'">Sign in</button> ' : s.k === 'ok' ? '' : '<button data-t="'+e+'">Test</button> ',
      [(s.k === 'ok' || needsSignIn(it) ? '<button data-t="'+e+'">Test</button>' : '')+'<button data-e="'+e+'">Edit</button>',
        '<button class="del" data-d="'+e+'">'+(n ? 'Delete… (used by '+n+')' : 'Delete…')+'</button>']);
  }).join('') : S.items.length ? '<tr><td colspan="4" class="note">No matching connections.</td></tr>'
    : '<tr><td colspan="4"><div class="empty">No connections. <button class="pri" data-add="1">+ Add connection</button></div></td></tr>');
  if ($('#dInfo').open) openDetails(S.info);
}
/** One row: name + one fact · status · reports · button + «⋯» (menu = [before, after «Use in a report»]; null = no menu). */
function tableRow(it, tt, button, menu){
  var p = subText(it), id = esc(it.id);
  return '<tr data-i="'+id+'"'+(it.id === 'dixi' ? ' class="builtin"' : '')+'><td class="nm"><div class="tname">'+icon(it.type)+'<div class="tx"><div class="l1"><button class="lk" data-info="'+id+'">'+esc(it.name)+'</button>'
    + (it.id === 'dixi' ? '<span class="pill bi">Built-in</span>' : shareCell(it))+'</div><div class="note"><span>'+esc(it.typeName)+'</span>'+(p ? ' · '+(p.charAt(0) === '<' ? p : '<span translate="no">'+p+'</span>') : '')+'</div></div></div></td>'
    + '<td class="cs">'+tt+'</td><td class="c2">'+usedByCell(it.id, it.reports || [])+'</td><td class="act">'+button
    + (menu === null ? '' : '<details class="more"><summary aria-label="More actions" title="More">⋯</summary><div class="menu">'+menu[0]+'<button data-use="'+id+'">Use in a report</button>'+menu[1]+'</div></details>')+'</td></tr>';
}
// ── «Use in a report»: the spec.json line for THIS connection ──
function openUsage(id){
  var it = id === 'dixi' ? { id: 'dixi', name: 'Dixi tables', type: 'dixi', config: {} } : S.items.filter(function(x){ return x.id === id; })[0];
  if (!it) return;
  var sql = it.type === 'dixi' || SQL_TYPES.indexOf(it.type) >= 0;
  var sampleName = it.type === 'dixi' ? 'targets' : 'data';
  var sampleLine = sql ? '"file": "queries/'+sampleName+'.sql"' : it.config && it.config.readMode === 'folder' ? '"range": "'+(it.config.range || '')+'"' : it.type === 'gsheet' || it.type === 'excel365' ? '"range": "'+((it.config && it.config.range) || 'Sheet1!A:Z')+'"' : '"path": ""';
  $('#useTitle').textContent = 'Use "'+it.name+'" in a report';
  $('#useLead').textContent = 'Each query in spec.json references its connection by ID. Example:';
  $('#useSpec').textContent = '{\\n  "title": "My report",\\n  "queries": [\\n    { "label": "'+sampleName+'", "connection": "'+it.id+'", '+sampleLine+' }\\n  ]\\n}';
  $('#useMore').textContent = it.type === 'dixi' ? 'queries/targets.sql contains SQL on a Data entry table, e.g. SELECT * FROM sales_targets. Data entry shows the exact SQL for each table under "Use in a report".'
    : sql ? 'queries/'+sampleName+'.sql contains one SELECT or WITH statement. Available placeholders: {{run_date}}, {{month_start}}, {{prev_month_start}} and {{year_start}}.'
    : it.type === 'gsheet' ? 'range is a tab and cells, e.g. Sheet1!A:F. Another spreadsheet: add "spreadsheetId".'
    : it.type === 'excel365' ? 'range is a sheet or Sheet1!A1:F500; empty = the first sheet.'
    : 'path is added to the connection URL; "" = the URL itself.';
  $('#dUse').showModal();
}
var hintFor = ${connectionHint.toString()};
// ── form ──
function showError(el, msg){
  var e = typeof el === 'string' ? document.querySelector('.err[data-for="'+el+'"]') : el.parentNode.querySelector('.err');
  if (e) e.textContent = msg || '';
  var i = typeof el === 'string' ? document.getElementById(el) : el;
  if (i && i.classList) i.classList.toggle('bad-in', !!msg);
  return !msg;
}
function clearErrors(){ $$('#form .err').forEach(function(e){ e.textContent=''; }); $$('#form .bad-in').forEach(function(e){ e.classList.remove('bad-in'); }); }
// «Add connection» is two steps: pick a type from cards, then fill in its form. Editing skips the cards.
function openForm(it){
  S.edit = it || null; clearErrors();
  $('#fTitle').textContent = it ? 'Edit connection' : 'Add connection';
  $('#fType').innerHTML = Object.keys(S.types).map(function(k){ return '<option value="'+k+'">'+esc(S.types[k])+'</option>'; }).join('');
  $('#fId').value = it ? it.id : ''; $('#fId').disabled = !!it; $('#fId').dataset.tay = it ? '1' : '';
  $('#fIdHint').textContent = it ? 'Cannot be changed.' : 'Generated from the name. Used in spec.json. Cannot be changed after saving.';
  $('#fName').value = it ? it.name : '';
  $('#fDung').value = it ? (it.dung || []).map(function(g){ return g.kieu === 'nhom' ? groupName(g.id) : g.id; }).join(', ') : '';
  $('#fDungL').innerHTML = ((S.d && S.d.groups) || []).map(function(g){ return '<option value="'+esc(g.ten)+'">group</option>'; }).join('');
  $('#fMsg').textContent = ''; $('#fTestOut').hidden = true; $('#fSaveAny').hidden = true;
  if (it) pickType(it.type);
  else {
    $('#pickList').innerHTML = TYPE_ORDER.filter(function(k){ return S.types[k]; }).map(function(k){
      return '<button type="button" data-pick="'+k+'">'+icon(k)+'<span><b>'+esc(S.types[k])+'</b><span class="note">'+esc(DESC[k] || '')+'</span></span></button>';
    }).join('');
    $('#fPick').hidden = false; $('#fMain').hidden = true; $('#fTest').hidden = true; $('#fSave').hidden = true;
  }
  S.asOpened = it ? connectsWith() : ''; labelSave();
  $('#form').showModal();
  if (!it) { var b = $('#pickList button'); if (b) b.focus(); } else $('#fName').focus();
}
function pickType(t){
  $('#fType').value = t;
  $('#fPick').hidden = true; $('#fMain').hidden = false; $('#fTest').hidden = false; $('#fSave').hidden = false;
  $('#fTypeLbl').innerHTML = '<span class="tname">'+icon(t)+'<b>'+esc(S.types[t])+'</b></span>';
  $('#fRepick').hidden = !!S.edit;
  $('#fTestOut').hidden = true; $('#fSaveAny').hidden = true;
  drawFields();
  if (!S.edit) $('#fName').focus();
}
function authWay(){ var a = $('#fAuth'); return a ? a.value : ''; }
function drawFields(){
  var t = $('#fType').value, it = S.edit, auth = AUTH[t];
  var html = '';
  if (auth) html += '<label for="fAuth">'+auth.label+'</label><div><select id="fAuth">'+auth.opts.map(function(o){ return '<option value="'+o[0]+'">'+esc(o[1])+'</option>'; }).join('')+'</select>'
    + '<div class="hint auth-note" id="fAuthNote"></div></div>';
  html += FIELDS[t].map(function(f){
    if (f[0] === '@signin') return '<label data-au="oauth">Account</label><div data-au="oauth" id="signinBox">'+signInBox(it, t)+'</div>';
    var bm = f[0].charAt(0) === '*', k = bm ? f[0].slice(1) : f[0], o = f[3] || {};
    var saved = bm && it && it.secret[k];                       // secret already saved → do not require re-entry
    var v = !bm && it ? (it.config[k] || '') : '';
    var ph = saved ? 'Saved ('+it.secret[k]+'). Leave empty to keep the saved value.' : f[2];
    var req = o.req && !saved;
    var attrs = ' id="f_'+k+'" data-k="'+k+'"'+(bm ? ' data-s="1"' : '')+(req ? ' data-req="1"' : '')+(o.reqFor ? ' data-reqfor="'+o.reqFor+'"' : '');
    var el;
    if (o.opts) el = '<select'+attrs+'>'+o.opts.map(function(x, i){ var p = [].concat(x); return '<option value="'+p[0]+'"'+((v ? v === p[0] : !i) ? ' selected' : '')+'>'+(p[1] || p[0])+'</option>'; }).join('')+'</select>';
    else if (o.file) el = '<textarea'+attrs+' placeholder="'+esc(ph)+'"></textarea>'
      + '<div class="row0" style="margin-top:6px;align-items:center"><button type="button" data-chon="'+k+'">Choose file…</button><input type="file" hidden accept="'+o.file+'" data-tep="'+k+'"><span class="hint" data-kq="'+k+'"></span></div>';
    else if (o.list) el = '<input'+attrs+' list="dl_'+k+'" value="'+esc(v)+'" placeholder="'+esc(ph)+'"><datalist id="dl_'+k+'">'+o.list.map(function(x){ return '<option value="'+esc(x)+'">'; }).join('')+'</datalist>';
    else el = '<input'+attrs+(bm ? ' type="password" autocomplete="new-password"' : '')+' value="'+esc(v)+'" placeholder="'+esc(ph)+'">';
    var when = o.when ? ' data-when="'+o.when+'"' : '';
    return '<label for="f_'+k+'" data-au="'+(o.auth||'')+'"'+when+'><span>'+esc(f[1])+'</span>'+(req || o.reqFor ? ' <span class="req"'+(o.reqFor ? ' data-reqfor="'+o.reqFor+'"' : '')+'>*</span>' : '')+'</label><div data-au="'+(o.auth||'')+'"'+when+'>'+el+(o.hint ? '<div class="hint">'+esc(o.hint)+'</div>' : '')+'<div class="err"></div></div>';
  }).join('');
  if (HELP[t]) html += '<span></span><p class="note" style="margin:4px 0 0">'+esc(HELP[t])+'</p>';
  $('#fFields').innerHTML = html;
  if (auth) { $('#fAuth').value = it ? auth.detect(it) : defaultAuth(t); $('#fAuth').addEventListener('change', toggleAuth); }
  toggleAuth();
  if (it && it.config.clientEmail) readKey(null, it.config.clientEmail);
}
/** Inside the form: who is signed in, the Sign in button, and — when this server has no OAuth app for the provider —
 *  exactly what the administrator must set up, including the redirect URI to register. */
function signInBox(it, t){
  var pv = PROV[t]; if (!pv) return '';
  var saved = S.oauth[pv[0]];
  var sampleLine = it && it.oauth ? signInText(it) : '<span class="note">Not signed in. Signing in also saves the connection.</span>';
  var button = '<button type="button" class="pri" data-signin="1"'+(saved ? '' : ' disabled')+'>'+(it && it.oauth && it.oauth.signedIn ? 'Sign in again' : 'Sign in with '+pv[1])+'</button>';
  var guide = saved ? '<div class="hint">Refreshes use the access of this account. If the account is closed or its password changes, sign in again.</div>'
    : '<div class="warn amber" style="margin:6px 0 0">'+pv[1]+' sign-in is not configured on this server. An administrator must register an OAuth app with '+pv[1]
      +' and set '+ENV[pv[0]]+' (docs/customer/sign-in-connections.md).</div>';
  return '<div class="row0" style="align-items:center;flex-wrap:wrap">'+button+'<span>'+sampleLine+'</span></div>'+guide
    + '<div class="hint">Redirect URI to register: <code style="user-select:all">'+esc(redirectUri())+'</code></div>';
}
function toggleAuth(){
  var a = authWay(), t = $('#fType').value;
  $$('#fFields [data-au]').forEach(function(el){ el.hidden = !!el.dataset.au && el.dataset.au.split(' ').indexOf(a) < 0; });
  folderForm();
  $$('#fFields .req[data-reqfor]').forEach(function(el){ el.hidden = el.dataset.reqfor !== a; });
  var n = $('#fAuthNote');
  if (n) {
    var noteText = (AUTH_NOTE[t] || {})[a] || '', lk = (AUTH_LINK[t] || {})[a];
    n.innerHTML = esc(noteText) + (lk ? ' <a href="'+lk+'" target="_blank" rel="noopener noreferrer">How to create a service account ↗</a>' : '');
  }
  $('#fTestOut').hidden = true; $('#fSaveAny').hidden = true;
}
// Read the service account key just pasted / chosen: immediately show the email to share sheets with.
function readKey(txt, email){
  var resultEl = document.querySelector('[data-kq="serviceAccountJson"]'); if (!resultEl) return;
  if (!email && txt) { try { var j = JSON.parse(txt); email = j.client_email; if (!email || !j.private_key) throw 0; } catch (e) { resultEl.innerHTML = '<span class="bad">Not a valid service account key.</span>'; return; } }
  if (!email) { resultEl.textContent = ''; return; }
  resultEl.innerHTML = 'Service account: <code>'+esc(email)+'</code>' + ($('#fType').value === 'gsheet' ? '. Share the sheets with this email (Viewer).' : '');
}
function loadFile(k, file){
  if (!file) return;
  if (file.size > 20000) { flash('The file is too large for a key file.', true); return; }
  var r = new FileReader();
  r.onload = function(){ var area = document.getElementById('f_'+k); area.value = r.result; labelSave(); showError(area, ''); if (k === 'serviceAccountJson') readKey(r.result);
    var resultEl = document.querySelector('[data-kq="'+k+'"]'); if (resultEl && k !== 'serviceAccountJson') resultEl.textContent = 'Loaded ' + file.name; };
  r.readAsText(file);
}
function formBody(){
  var a = authWay(), t = $('#fType').value;
  var b = { id: $('#fId').value.trim(), name: $('#fName').value.trim(), type: t, config: {}, secret: {}, isNew: !S.edit, clearSecret: [], dung: readUsers($('#fDung').value) };
  if (AUTH[t]) b.config.authMode = a;
  $$('#fFields [data-k]').forEach(function(el){
    var an = el.closest('[data-au]').hidden;
    if (an) { if (el.dataset.s) b.clearSecret.push(el.dataset.k); return; }   // auth method changed → drop the old method's secrets
    (el.dataset.s ? b.secret : b.config)[el.dataset.k] = el.value;
  });
  return b;
}
/** What the form says about HOW to connect, without the name and the people. The same as when it was opened = nothing to test. */
function connectsWith(){ var b = formBody(); return JSON.stringify([b.type, b.config, b.secret, b.clearSecret]); }
function sameAsOpened(){ return !!S.edit && !!S.asOpened && connectsWith() === S.asOpened; }
function labelSave(){
  var same = sameAsOpened(), b = $('#fSave');
  b.textContent = same ? 'Save' : 'Test & save'; b.title = same ? '' : 'Tests the connection, then saves it';
}
function checkForm(){
  var ok = true, id = $('#fId').value.trim();
  ok = showError('fName', $('#fName').value.trim() ? '' : 'Required.') && ok;
  if (!S.edit) ok = showError('fId', !id ? 'Required.' : !/^[a-z0-9][a-z0-9-]{1,39}$/.test(id) ? '2–40 characters: a–z, 0–9, "-".'
    : S.items.some(function(x){ return x.id === id; }) ? 'This ID is already used.' : '') && ok;
  $$('#fFields [data-k]').forEach(function(el){
    if (el.closest('[data-au]').hidden) return;
    var v = el.value.trim(), m = '';
    if ((el.dataset.req || el.dataset.reqfor === authWay()) && !v) m = 'Required.';
    else if (el.dataset.k === 'url' && v && !/^https:\\/\\//i.test(v)) m = 'Must start with https://';
    else if (el.dataset.k === 'port' && v && !/^\\d{1,5}$/.test(v)) m = 'A number, e.g. 5432.';
    else if (el.dataset.k === 'serviceAccountJson' && v) { try { var j = JSON.parse(v); if (!j.client_email || !j.private_key) m = 'Key is missing client_email / private_key.'; } catch (e) { m = 'Not valid JSON.'; } }
    ok = showError(el, m) && ok;
  });
  if (!ok) { var f = document.querySelector('#form .bad-in'); if (f) f.focus(); }
  return ok;
}
function checkMore(){
  if ($('#fType').value === 'bigquery' && authWay() === 'oauth' && $('#f_projectId') && !$('#f_projectId').value.trim()) return showError($('#f_projectId'), 'Required for Google sign-in.');
  return true;
}
function saveNow(){
  $('#fMsg').textContent = 'Saving…'; $('#fSave').disabled = true; $('#fSaveAny').disabled = true;
  return post('_connections', formBody()).then(function(){ $('#form').close(); flash('Connection saved.'); return load(); })
    .catch(function(e){ $('#fMsg').innerHTML = '<span class="bad">'+esc(e.message)+'</span>'; })
    .then(function(){ $('#fSave').disabled = false; $('#fSaveAny').disabled = false; });
}
/** «Test & save»: test what is typed first; save only when it works, or when the person says «Save anyway».
 *  A change of the name or the people only is saved without a test: it cannot break anything.
 *  A sign-in connection that has not signed in yet cannot be tested: it is saved, then the person signs in. */
function save(){
  if (!checkForm() || !checkMore()) return;
  var notSignedIn = authWay() === 'oauth' && !(S.edit && S.edit.oauth && S.edit.oauth.signedIn);
  if (notSignedIn || sameAsOpened()) return saveNow();
  testForm().then(function(r){
    if (r && r.ok) return saveNow();
    $('#fSaveAny').hidden = false;
    $('#fMsg').innerHTML = '<span class="bad">Not saved: the test failed.</span>';
    $('#fTestOut').scrollIntoView({ block: 'end' });      // the reason is at the end of a form that scrolls
  });
}
function testForm(){
  if (!checkForm()) return Promise.resolve(null);
  $('#fTestOut').hidden = false; $('#fTestPre').hidden = true; $('#fTestHint').textContent = '';
  $('#fTestMsg').innerHTML = '<span class="note">Testing… (up to 2 minutes)</span>'; $('#fTest').disabled = true; $('#fSave').disabled = true;
  return post('_connections/test-draft', formBody()).then(function(r){
    $('#fTestMsg').innerHTML = r.ok ? '<span class="ok">✓ '+(r.note ? esc(r.note) : 'Connected'+(r.ms != null ? ' · '+r.ms+' ms' : ''))+'</span>'+folderFound(r.folder) : '<span class="bad">✗ Connection failed</span>';
    if (!r.ok) { $('#fTestHint').textContent = hintFor($('#fType').value, r.error); $('#fTestPre').hidden = false; $('#fTestPre').textContent = r.error; }
    return r;
  }).catch(function(e){ $('#fTestMsg').innerHTML = '<span class="bad">'+esc(e.message)+'</span>'; return { ok: false, error: e.message }; })
    .then(function(r){ $('#fTest').disabled = false; $('#fSave').disabled = false; return r; });
}
// «Test all»: one after another (each test is a child process), then the Status column is fresh.
function testAll(){
  var list = S.items.filter(function(it){ return !(it.oauth && it.oauth.status !== 'ok'); });
  if (!list.length) return;
  $('#testAll').disabled = true;
  var i = 0;
  (function next(){
    if (i >= list.length) { $('#testAll').disabled = false; $('#testAll').textContent = 'Test all'; return load(); }
    $('#testAll').textContent = 'Testing '+(i + 1)+' / '+list.length+'…';
    post('_connections/test', { id: list[i++].id }).catch(function(){ /* recorded server-side */ }).then(next);
  })();
}
// ── sign in ──
function signIn(idBang){
  var w = window.open('about:blank', 'dixi-oauth', 'width=520,height=700');
  var ready;
  if (idBang) ready = Promise.resolve(idBang);
  else {
    if (!checkForm() || !checkMore()) { if (w) w.close(); return; }
    var b = formBody();
    ready = post('_connections', b).then(function(j){ S.edit = j.item; $('#fId').disabled = true; $('#fType').disabled = true; return j.item.id; });
  }
  ready.then(function(id){
    S.dnId = id;
    return post('_connections/oauth/begin', { id: id, base: location.origin + location.pathname.replace(/[^/]*$/, '') });
  }).then(function(r){
    if (!w || w.closed) { flash('The browser blocked the sign-in window. Allow pop-ups for this site and try again.', true); return; }
    w.location = r.url;
  }).catch(function(e){ if (w) w.close(); flash(e.message, true); });
}
window.addEventListener('message', function(e){
  if (e.origin !== location.origin || !e.data || !('dixiOauth' in e.data)) return;
  flash(e.data.dixiOauth ? 'Signed in. Refreshes use this account.' : ('Sign-in failed: ' + (e.data.msg || '')), !e.data.dixiOauth);
  // A new sign-in is tested at once, so the status says whether this account can read (a sheet connection without a sheet cannot be tested).
  var current = S.items.filter(function(x){ return x.id === S.dnId; })[0];
  if (e.data.dixiOauth && current && !(current.type === 'gsheet' && !current.config.spreadsheetId)) post('_connections/test', { id: current.id }).catch(function(){ /* recorded server-side */ }).then(load);
  load().then(function(){
    if (!$('#form').open || !S.dnId) return;
    var it = S.items.filter(function(x){ return x.id === S.dnId; })[0];
    if (it) { S.edit = it; var box = $('#signinBox'); if (box) box.innerHTML = signInBox(it, it.type); }
  });
});
// ── test a query on a saved connection ──
function openTest(id){
  var it = S.items.filter(function(x){ return x.id === id; })[0]; if (!it) return;
  S.test = it; $('#tId').textContent = id; $('#tOut').hidden = true; $('#tMsg').textContent = '';
  var sql = SQL_TYPES.indexOf(it.type) >= 0;
  $('#tHelp').textContent = sql ? 'Returns up to 20 rows. SELECT 1 tests sign-in only.'
    : it.type === 'gsheet' ? 'Range, e.g. Sheet1!A1:Z50. For another spreadsheet, enter <ID>|<range>.'
    : it.type === 'excel365' ? 'Sheet or range, e.g. Sheet1 or Sheet1!A1:F50. Empty = the first sheet.'
    : 'Optional path added to the base URL.';
  $('#tIn').value = it.type === 'files' ? 'SELECT name, kind, files, bytes FROM dixi_files ORDER BY name' : it.type === 'oracle' ? 'SELECT 1 AS ok FROM dual' : sql ? 'SELECT 1 AS ok' : it.type === 'gsheet' ? (it.config.range || 'Sheet1!A1:Z50') : it.type === 'excel365' ? (it.config.range || '') : '';
  $('#tForm').showModal(); $('#tIn').focus();
}
function runTest(){
  var it = S.test, v = $('#tIn').value.trim(), b = { id: it.id };
  if (SQL_TYPES.indexOf(it.type) >= 0) b.sql = v;
  else if (it.type === 'gsheet') { if (v.indexOf('|') > 0) { b.spreadsheetId = v.split('|')[0]; b.range = v.split('|')[1]; } else b.range = v; }
  else if (it.type === 'excel365') { if (v) b.range = v; }
  else if (v) b.path = v;
  $('#tMsg').textContent = 'Running…'; $('#tOut').hidden = true; $('#tRun').disabled = true;
  post('_connections/test', b).then(function(r){
    var g = r.ok ? '' : hintFor(it.type, r.error);
    $('#tMsg').innerHTML = r.ok ? '<span class="ok">✓ Connected · '+r.rows+' rows, '+r.ms+' ms</span>'+folderFound(r.folder) : '<span class="bad">✗ Failed</span>'+(g ? ' <span>'+esc(g)+'</span>' : '');
    $('#tOut').hidden = false;
    $('#tOut').textContent = r.ok ? JSON.stringify({ columns: r.columns, sample: r.sample }, null, 1) : r.error;
    load();                                    // the Status column shows this result
  }).catch(function(e){ $('#tMsg').innerHTML = '<span class="bad">'+esc(e.message)+'</span>'; })
    .then(function(){ $('#tRun').disabled = false; });
}
function remove(id){
  var it = S.items.filter(function(x){ return x.id === id; })[0]; if (!it) return;
  var users = it.usedBy || [];
  var question = users.length ? 'Connection "'+id+'" is used by '+users.length+' report(s): '+users.join(', ')+'.\\nThe next refresh of these reports will fail.\\n\\nDelete the connection?'
    : 'Delete connection "'+id+'"?';
  if (!confirm(question)) return;
  post('_connections/delete', { id: id, force: users.length > 0 }).then(function(){ flash('Connection deleted.'); })
    .catch(function(err){ flash(err.message, true); }).then(load);
}
document.addEventListener('click', function(e){
  // Close an open «⋯» menu when clicking anywhere else.
  $$('details.more[open]').forEach(function(m){ if (!m.contains(e.target)) m.open = false; });
  var t = e.target.closest('button');
  var lines = e.target.closest('tr[data-i]');           // anywhere else on a row: its details
  if (!t) { if (lines && !e.target.closest('a,details')) openDetails(lines.dataset.i); return; }
  var menuEl = t.closest('details.more'); if (menuEl) menuEl.open = false;
  if (t.dataset.info) return openDetails(t.dataset.info);
  if (t.dataset.copyid) { var copyId = t.dataset.copyid; (navigator.clipboard ? navigator.clipboard.writeText(copyId) : Promise.reject()).then(function(){ t.textContent = 'Copied.'; }, function(){ window.prompt('Copy:', copyId); }); return; }
  if (t.closest('#dInfo')) $('#dInfo').close();        // Edit, Test… open their own window
  if (t.id === 'add' || t.hasAttribute('data-add')) openForm(null);
  if (t.dataset.pick) pickType(t.dataset.pick);
  if (t.id === 'fRepick') { $('#fPick').hidden = false; $('#fMain').hidden = true; $('#fTest').hidden = true; $('#fSave').hidden = true; $('#fSaveAny').hidden = true; }
  if (t.id === 'testAll') testAll();
  if (t.dataset.use) openUsage(t.dataset.use);
  if (t.id === 'useClose') $('#dUse').close();
  if (t.id === 'useCopy') { var sp = $('#useSpec').textContent; (navigator.clipboard ? navigator.clipboard.writeText(sp) : Promise.reject()).then(function(){ flash('Copied.'); }, function(){ window.prompt('Copy:', sp); }); }
  if (t.id === 'fCancel') $('#form').close();
  if (t.id === 'fSave') save();
  if (t.id === 'fSaveAny') saveNow();
  if (t.id === 'fTest') testForm();
  if (t.id === 'tRun') runTest();
  if (t.id === 'tClose') $('#tForm').close();
  if (t.dataset.chon) document.querySelector('[data-tep="'+t.dataset.chon+'"]').click();
  if (t.dataset.e) openForm(S.items.filter(function(x){ return x.id === t.dataset.e; })[0]);
  if (t.dataset.t) openTest(t.dataset.t);
  if (t.dataset.d) remove(t.dataset.d);
  if (t.dataset.signin) signIn(t.dataset.signin === '1' ? '' : t.dataset.signin);
});
${TIP_JS}
document.addEventListener('change', function(e){ var t = e.target; if (t.id === 'f_readMode') toggleAuth(); if (t.dataset && t.dataset.tep) loadFile(t.dataset.tep, t.files[0]); });
document.addEventListener('input', function(e){
  var t = e.target;
  if (t.dataset && t.dataset.k === 'serviceAccountJson') readKey(t.value);
  if (t.classList && t.classList.contains('bad-in')) showError(t.id === 'fName' || t.id === 'fId' ? t.id : t, '');
});
// Drag and drop a key file into the textarea.
document.addEventListener('dragover', function(e){ if (e.target.tagName === 'TEXTAREA' && e.target.dataset.k) e.preventDefault(); });
document.addEventListener('drop', function(e){ var t = e.target; if (t.tagName === 'TEXTAREA' && t.dataset.k && e.dataTransfer.files[0]) { e.preventDefault(); loadFile(t.dataset.k, e.dataTransfer.files[0]); } });
$('#fName').addEventListener('input', function(){ if (!S.edit && !$('#fId').dataset.tay) { $('#fId').value = slug(this.value); showError('fId', ''); } });
$('#fId').addEventListener('input', function(){ this.dataset.tay = '1'; });
$('#q').addEventListener('input', function(){ render(); });
$('#fLoai').addEventListener('change', function(){ render(); });
// Anything changed after a failed test: «Save» tests again instead of saving blindly.
$('#fFields').addEventListener('input', function(){ $('#fSaveAny').hidden = true; labelSave(); });
$('#fFields').addEventListener('change', labelSave);
load();
})();
</script></body></html>`;
}

// statusList: the Health page (health.js) — public view of every connection, no secrets.
export = { init, api, encrypt, decrypt, envFor, TYPES, canUse, listFor, canCreate, kinds, isSql: (id: string) => id === 'dixi' || !!(find(id) && DIALECT[find(id).type]),
  /** The kind of source for everything that writes or reads SQL: Athena speaks the SQL of Trino, files that of DuckDB. */
  typeOf: (id: string) => { if (id === 'dixi') return 'dixi'; const t = (find(id) || {} as Dict).type || ''; return DIALECT[t] || t; }, typeNameOf: (id: string) => { const it = find(id); return it ? TYPES[it.type].name : ''; }, configOf: (id: string) => Object.assign({}, (find(id) || {} as Dict).config || {}), has: (id: string) => id === 'dixi' || !!find(id), sheetConnections, sheetAppend, markUsed: wasUsed, workMb: (id: string) => workMb((find(id) || {} as Dict).type),
  statusList: () => book.items.map((it) => { const c = publicView(it); return { id: c.id, name: c.name, type: c.type, typeName: c.typeName, lastTest: c.lastTest, lastUse: c.lastUse, oauth: c.oauth, usedBy: c.usedBy, reports: c.reports }; }) };
