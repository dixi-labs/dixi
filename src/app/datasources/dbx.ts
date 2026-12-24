// dbx.ts — talks to Databricks from the app's MAIN PROCESS (18/11/2026).
//
// Why it is separate: report queries run in CHILD processes and go through the proxy thanks to
// preload.mjs/proxy-fetch.mjs (ESM). The main process is CommonJS and Node's native fetch
// does NOT go through HTTPS_PROXY on its own — the sandbox's only way out is that proxy, so here we open the
// CONNECT tunnel ourselves, just like proxy-fetch.mjs.
//
// Used to: probe write permission on a Unity Catalog Volume (/_dbx_probe), and later to store builds
// on the volume so they survive each deployment (the pod disk is tmpfs, wiped on every restart).
//
// Env:
//   DATABRICKS_HOST / DATABRICKS_CLIENT_ID / DATABRICKS_CLIENT_SECRET   the app's existing SPN
//   HTTPS_PROXY                                                          the only way out
//   DBX_VOLUME   folder on the volume; unset = disabled

import type { Dict, Req, Res, User } from '../types/core.js';
import http = require('node:http');
import https = require('node:https');
import tls = require('node:tls');

const HOST = String(process.env.DATABRICKS_HOST || '').replace(/^https?:\/\//, '').replace(/\/$/, '');
const CLIENT_ID = process.env.DATABRICKS_CLIENT_ID || '';
const CLIENT_SECRET = process.env.DATABRICKS_CLIENT_SECRET || '';
const PROXY = process.env.HTTPS_PROXY || process.env.https_proxy || '';
// Dixi: NO default volume — the external store is only enabled when the customer sets DBX_VOLUME.
const VOLUME_DIR = process.env.DBX_VOLUME || '';
const TIMEOUT_MS = 120000;

let ctx: any = null;
let cachedToken: any = null;      // { value, expiresAt }

function init(c: Dict) { ctx = c; }

function tunnel(host: string) {
  return new Promise<any>((resolve, reject) => {
    if (!PROXY) {                                   // local test run: connect directly
      const s = tls.connect({ host, port: 443, servername: host });
      s.once('secureConnect', () => resolve(s));
      s.once('error', reject);
      return;
    }
    const p = new URL(PROXY);
    const req = http.request({ host: p.hostname, port: p.port || 80, method: 'CONNECT', path: `${host}:443`, headers: { Host: `${host}:443` } });
    req.setTimeout(30000, () => req.destroy(new Error(`proxy CONNECT ${host}: timed out`)));
    req.on('connect', (res, socket) => {
      if (res.statusCode !== 200) { socket.destroy(); return reject(new Error(`proxy CONNECT ${host}: ${res.statusCode}`)); }
      const s = tls.connect({ socket, servername: host });
      s.once('secureConnect', () => resolve(s));
      s.once('error', reject);
    });
    req.on('error', reject);
    req.end();
  });
}

async function call(method: string, pathname: string, opts: { headers?: any; body?: any; raw?: any } = {}) {
  const { headers, body, raw } = opts;
  const socket = await tunnel(HOST);
  return new Promise<any>((resolve, reject) => {
    const h = Object.assign({ Host: HOST, Connection: 'close' }, headers || {});
    if (body != null) h['Content-Length'] = Buffer.byteLength(body);
    const req = https.request({
      host: HOST, port: 443, path: pathname, method, headers: h,
      createConnection: () => socket, servername: HOST,
    }, (res) => {
      const chunks: any = [];
      res.on('data', (c) => chunks.push(c));
      res.on('error', reject);
      res.on('end', () => {
        socket.destroy();
        const buf = Buffer.concat(chunks);
        resolve({ status: res.statusCode, headers: res.headers, body: raw ? buf : buf.toString('utf8') });
      });
    });
    req.setTimeout(TIMEOUT_MS, () => req.destroy(new Error(`${HOST}: no data for ${TIMEOUT_MS / 1000}s`)));
    req.on('error', (e) => { socket.destroy(); reject(e); });
    if (body != null) req.write(body);
    req.end();
  });
}

/** The SPN's machine-to-machine OAuth token (client credentials). Kept until close to expiry. */
async function token() {
  if (cachedToken && Date.now() < cachedToken.expiresAt - 60000) return cachedToken.value;
  if (!HOST || !CLIENT_ID || !CLIENT_SECRET) throw new Error('missing DATABRICKS_HOST / CLIENT_ID / CLIENT_SECRET');
  const basic = Buffer.from(`${CLIENT_ID}:${CLIENT_SECRET}`).toString('base64');
  const r = await call('POST', '/oidc/v1/token', {
    headers: { Authorization: `Basic ${basic}`, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: 'grant_type=client_credentials&scope=all-apis',
  });
  if (r.status !== 200) throw new Error(`token request failed: HTTP ${r.status} ${String(r.body).slice(0, 200)}`);
  const j = JSON.parse(r.body);
  cachedToken = { value: j.access_token, expiresAt: Date.now() + (Number(j.expires_in || 3600) * 1000) };
  return cachedToken.value;
}

const filesUrl = (p: string) => `/api/2.0/fs/files${encodeURI(p)}`;

async function putFile(volPath: string, buf: any) {
  const t = await token();
  return call('PUT', `${filesUrl(volPath)}?overwrite=true`, {
    headers: { Authorization: `Bearer ${t}`, 'Content-Type': 'application/octet-stream' },
    body: buf,
  });
}
async function getFile(volPath: string) {
  const t = await token();
  return call('GET', filesUrl(volPath), { headers: { Authorization: `Bearer ${t}` }, raw: true });
}
async function deleteFile(volPath: string) {
  const t = await token();
  return call('DELETE', filesUrl(volPath), { headers: { Authorization: `Bearer ${t}` } });
}
async function listDir(volPath: string) {
  const t = await token();
  const r = await call('GET', `/api/2.0/fs/directories${encodeURI(volPath)}`, { headers: { Authorization: `Bearer ${t}` } });
  return r;
}

/** Permission probe: write a small file → read it back → delete it. Leaves nothing on the volume. */
async function probe() {
  const steps: any[] = [];
  const t0 = Date.now();
  const mark = (stepName: string, ok: boolean, detail: string) => steps.push({ buoc: stepName, ok, chiTiet: detail, giay: Math.round((Date.now() - t0) / 100) / 10 });
  const out: Dict = {
    host: HOST, proxy: PROXY ? 'yes' : 'no', thuMuc: VOLUME_DIR,
    spn: CLIENT_ID ? `${CLIENT_ID.slice(0, 8)}…` : 'NONE',      // never print the full id, never print the secret
  };
  const name = `_probe-${Date.now()}.txt`;
  const p = `${VOLUME_DIR}/${name}`;
  const content = Buffer.from(`dixi write-permission probe at ${new Date().toISOString()}\n`.repeat(12), 'utf8');

  try {
    await token();
    mark('get token', true, 'OK');
  } catch (e) {
    mark('get token', false, String(e.message || e));
    out.steps = steps; out.ketLuan = 'Could not obtain a token. Write permission could not be verified.';
    return out;
  }

  try {
    const r = await listDir(VOLUME_DIR);
    mark('list folder', r.status === 200 || r.status === 404, `HTTP ${r.status}${r.status >= 400 ? ' ' + String(r.body).slice(0, 160) : ''}`);
  } catch (e) { mark('list folder', false, String(e.message || e)); }

  let wrote = false;
  try {
    const r = await putFile(p, content);
    wrote = r.status >= 200 && r.status < 300;
    mark('write test file', wrote, `HTTP ${r.status}${wrote ? '' : ' ' + String(r.body).slice(0, 200)}`);
  } catch (e) { mark('write test file', false, String(e.message || e)); }

  if (wrote) {
    try {
      const r = await getFile(p);
      mark('read back', r.status === 200 && r.body.length === content.length, `HTTP ${r.status}, ${r.body.length} bytes (sent ${content.length})`);
    } catch (e) { mark('read back', false, String(e.message || e)); }
    try {
      const r = await deleteFile(p);
      mark('delete test file', r.status >= 200 && r.status < 300, `HTTP ${r.status}`);
    } catch (e) { mark('delete test file', false, String(e.message || e)); }
  }

  out.steps = steps;
  out.ghiDuoc = wrote;
  out.ketLuan = wrote
    ? 'The SPN can write to the volume. Versions can be stored there instead of on the app host disk.'
    : 'The SPN cannot write to the volume. Request WRITE VOLUME for this SPN, or a dedicated volume for the app.';
  return out;
}

// ── Build store on the volume ────────────────────────────────────────────────
// The pod disk is tmpfs/overlay, wiped on every restart. Here builds are stored on the
// Unity Catalog Volume and downloaded at startup, so a deployment no longer drags along
// ~20 minutes of Databricks queries. Measured 18/11/2026: 42 MB uploaded in ~16 seconds, downloaded in ~19 seconds.
//
// Layout on the volume:
//   <VOLUME_DIR>/<id>/periods/<date>.html(.gz)   the build of each period
//   <VOLUME_DIR>/<id>/state.json                 which period is official + build stats
//   <VOLUME_DIR>/books/<name>.json               schedules, permissions, version book
//
// On failure FALL BACK TO SILENCE: every function here swallows errors and only logs. A network outage or
// lost permission must never kill the report-serving path.
import fs = require('node:fs');
import path = require('node:path');
// On by default when the app has full Databricks details (write permission probed 18/11/2026).
// Turn off with DBX_STORE=0 in the environment variables if the volume has problems. Every error is swallowed
// and logged, so being on by default cannot kill the build/serve path.
const ENABLED = () => process.env.DBX_STORE !== '0' && !!(VOLUME_DIR && HOST && CLIENT_ID && CLIENT_SECRET);
const remotePeriodDir = (id: string) => `${VOLUME_DIR}/${id}/periods`;
const remotePeriod = (id: string, date: any) => `${remotePeriodDir(id)}/${date}.html`;
const remoteState = (id: string) => `${VOLUME_DIR}/${id}/state.json`;
const remoteBook = (stepName: any) => `${VOLUME_DIR}/books/${stepName}`;
const log = (s: string) => console.log(`[dbx] ${s}`);
// MCP cannot read the pod console, so anything worth remembering is also written to the log
// of that report — open the Log tab in the cockpit to see it.
const noteTo = (id: string, s: string) => { try { if (ctx && ctx.note) ctx.note(id, `[store] ${s}`); } catch (e) { /* ignore */ } };

// Only the .html is stored. The .gz can be derived — server.js recompresses it on the pod after
// download (ensureGz), so uploading it would only double the time and space.
async function putPeriod(id: string, date: any, localHtml: any) {
  if (!ENABLED()) return;
  // The period's birth certificate (real build time, where it came from) goes along; otherwise the next
  // download only has the download time and the cockpit shows the wrong build time.
  const metaLocal = localHtml.replace(/\.html$/, '.json');
  if (fs.existsSync(metaLocal)) {
    try { await putFile(remotePeriod(id, date).replace(/\.html$/, '.json'), fs.readFileSync(metaLocal)); }
    catch (e) { log(`store stamp ${id}/${date} FAILED: ${e.message}`); }
  }
  try {
    if (!fs.existsSync(localHtml)) return;
    const buf = fs.readFileSync(localHtml);
    const t0 = Date.now();
    const r = await putFile(remotePeriod(id, date), buf);
    const msg = r.status < 300
      ? `stored on volume ${Math.round(buf.length / 1048576)} MB in ${Math.round((Date.now() - t0) / 1000)} seconds`
      : `store on volume FAILED: HTTP ${r.status} ${String(r.body).slice(0, 120)}`;
    log(`${id}/${date}: ${msg}`); noteTo(id, msg);
  } catch (e) { log(`store ${id}/${date} FAILED: ${e.message}`); noteTo(id, `store on volume FAILED: ${e.message}`); }
}
async function putState(id: string, obj: Dict) {
  if (!ENABLED()) return;
  try { await putFile(remoteState(id), Buffer.from(JSON.stringify(obj), 'utf8')); }
  catch (e) { log(`store state ${id} FAILED: ${e.message}`); }
}
async function getState(id: string) {
  if (!ENABLED()) return null;
  try {
    const r = await getFile(remoteState(id));
    return r.status === 200 ? JSON.parse(r.body.toString('utf8')) : null;
  } catch (e) { return null; }
}
async function delPeriod(id: string, date: any) {
  if (!ENABLED()) return;
  for (const ext of ['', '.gz']) {
    try { await deleteFile(`${remotePeriod(id, date)}${ext}`); } catch (e) { /* missing is fine */ }
  }
  try { await deleteFile(remotePeriod(id, date).replace(/\.html$/, '.json')); } catch (e) { /* missing is fine */ }
}
async function putBook(stepName: any, obj: any) {
  if (!ENABLED()) return;
  try { await putFile(remoteBook(stepName), Buffer.from(JSON.stringify(obj, null, 1), 'utf8')); }
  catch (e) { log(`store book ${stepName} FAILED: ${e.message}`); }
}
async function delBook(stepName: any) {
  if (!ENABLED()) return false;
  try {
    const r = await deleteFile(remoteBook(stepName));
    return r.status >= 200 && r.status < 300;
  } catch (e) { log(`delete book ${stepName} FAILED: ${e.message}`); return false; }
}
async function getBook(stepName: string) {
  if (!ENABLED()) return null;
  try {
    const r = await getFile(remoteBook(stepName));
    return r.status === 200 ? JSON.parse(r.body.toString('utf8')) : null;
  } catch (e) { log(`read book ${stepName} FAILED: ${e.message}`); return null; }
}

/** Download at most `giu` newest periods of a report into `targetDir`. Returns the number of periods fetched. */
async function restore(id: string, targetDir: any, keep: number) {
  if (!ENABLED()) return 0;
  let ds: any[] = [];
  try {
    const r = await listDir(remotePeriodDir(id));
    if (r.status === 404) { log(`${id}: no periods on the volume yet`); return 0; }
    if (r.status !== 200) { log(`${id}: listing FAILED HTTP ${r.status}`); return 0; }
    ds = (JSON.parse(r.body).contents || [])
      .map((f: Dict) => String(f.name || ''))
      .filter((n: string) => /^\d{4}-\d{2}-\d{2}(T\d{4})?\.html$/.test(n))
      .map((n: any) => n.slice(0, -5))
      .sort().reverse().slice(0, keep);
  } catch (e) { log(`${id}: listing FAILED: ${e.message}`); return 0; }

  let n = 0;
  for (const d of ds) {
    try {
      // Already on disk — do not re-download 42 MB just to overwrite itself.
      if (fs.existsSync(path.join(targetDir, `${d}.html`))) { n++; continue; }
      const t0 = Date.now();
      const r = await getFile(remotePeriod(id, d));
      if (r.status !== 200) { log(`fetch ${id}/${d} FAILED: HTTP ${r.status}`); continue; }
      fs.mkdirSync(targetDir, { recursive: true });
      fs.writeFileSync(path.join(targetDir, `${d}.html`), r.body);
      try {                                   // with the birth certificate, if there is one
        const m = await getFile(remotePeriod(id, d).replace(/\.html$/, '.json'));
        if (m.status === 200) fs.writeFileSync(path.join(targetDir, `${d}.json`), m.body);
      } catch (e) { /* old period has no stamp */ }
      n++;
      const msg = `fetched period ${d} from volume — ${Math.round(r.body.length / 1048576)} MB in ${Math.round((Date.now() - t0) / 1000)} seconds`;
      log(`${id}: ${msg}`); noteTo(id, msg);
    } catch (e) { log(`fetch ${id}/${d} FAILED: ${e.message}`); noteTo(id, `fetch period ${d} FAILED: ${e.message}`); }
  }
  return n;
}

function api(req: Req, res: Res, url: URL, user: User) {
  if (req.method === 'GET' && url.pathname === '/_dbx_probe') {
    const json = (code: number, obj: any) => { res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); res.end(JSON.stringify(obj, null, 1)); };
    if (!ctx.isAdmin(user)) { json(403, { error: 'Not allowed.' }); return true; }
    probe().then((r) => json(200, r)).catch((e) => json(500, { error: String((e && e.message) || e) }));
    return true;
  }
  return false;
}

export {
  init, api, probe, token, putFile, getFile, deleteFile, listDir, VOLUME_DIR,
  ENABLED as enabled, putPeriod, putState, getState, delPeriod, putBook, getBook, delBook, restore,
};
