// livedemo-host.ts — runs the copy of Dixi that visitors of a public live demo see. Optional: usedixi.com runs it as a second container
// from the same image, next to the real Dixi; nothing uses it unless DIXI_LIVE_DEMO_URL is set there.
//
//   node livedemo-host.js
//
// It builds a fresh Dixi in an empty folder (the sample reports, made-up people, groups, connections, schedules and metrics of
// «Harbor Lane Market», and the reports the real Dixi shows to guests), starts it with every change locked (livedemo.ts), and hands
// the requests of the real Dixi to it. Every DIXI_LIVE_DEMO_RESET_MIN minutes, if somebody was there or a public report changed, a new
// copy is built NEXT TO the running one and takes over when it answers; the old one is deleted with everything in it. So the
// demo always comes back to the same state, and nobody waits for it.
//
// What the copy knows: only what a guest could open already. It asks the real Dixi as the guest account (feeder() in livedemo.ts),
// and gets the pages, never the SQL, a connection, a name or an address of a real person.
//
// Environment: DIXI_LIVE_DEMO_PORT (8090) · DIXI_LIVE_DEMO_FROM (address of the real Dixi, empty = samples only) ·
// DIXI_LIVE_DEMO_SECRET (the same as in the real one) · DIXI_LIVE_DEMO_RESET_MIN (60) · DIXI_LIVE_DEMO_WORK (folder, /data/copies).

import type { Dict, Fn, Req, Res } from '../types/core.js';
import http = require('node:http');
import fs = require('node:fs');
import path = require('node:path');
import zlib = require('node:zlib');
import crypto = require('node:crypto');
import { spawn } from 'node:child_process';
import brandmark = require('../system/brandmark.js');
import seed = require('./livedemo-seed.js');

const E = process.env;
const PORT = Number(E.DIXI_LIVE_DEMO_PORT || 8090), BIND = E.DIXI_BIND || '127.0.0.1';
const FROM = String(E.DIXI_LIVE_DEMO_FROM || '').trim().replace(/\/+$/, '');
const SECRET = String(E.DIXI_LIVE_DEMO_SECRET || '').trim();
const RESET_MS = Math.max(0.05, Number(E.DIXI_LIVE_DEMO_RESET_MIN || 60)) * 60000;
const WORK = path.resolve(E.DIXI_LIVE_DEMO_WORK || '/data/copies');
const AGE_MAX = 12 * 3600000;
const DAYS_KEPT = 6;                                             // periods of a public report that are copied
const PAGE_MAX = 30 * 1048576, COPY_MAX = 150 * 1048576;
const log = (...a: any[]) => console.log(new Date().toISOString().slice(0, 19), '[live-demo]', ...a);
const sleep = (ms: number) => new Promise((ok) => setTimeout(ok, ms));

// ── talking to a Dixi ─────────────────────────────────────────────────────────
type Answer = { code: number; body: Buffer; tag: string };
function ask(base: string, method: string, p: string, headers: Dict, body?: Buffer): Promise<Answer> {
  return new Promise((ok, no) => {
    const rq = http.request(base + p, { method, headers: Object.assign({}, headers, body ? { 'content-length': body.length } : {}) }, (r) => {
      const parts: Buffer[] = []; let n = 0;
      r.on('data', (c) => { n += c.length; if (n > PAGE_MAX) r.destroy(new Error(`${p}: more than ${PAGE_MAX / 1048576} MB`)); else parts.push(c); });
      r.on('end', () => ok({ code: Number(r.statusCode), body: Buffer.concat(parts), tag: String(r.headers.etag || '') }));
      r.on('error', no);
    });
    rq.setTimeout(60000, () => rq.destroy(new Error(`${method} ${p}: no answer in 60 s`)));
    rq.on('error', no);
    rq.end(body);
  });
}
/** A Dixi process: its own folder, its own port, its own secrets. */
async function start(dir: string, locked: boolean) {
  const port = await freePort(), secret = crypto.randomBytes(24).toString('base64url');
  const env: Dict = {};
  // Nothing of this process goes along unless it is named here: the secret of the feed stays outside.
  for (const k of ['PATH', 'Path', 'SystemRoot', 'TEMP', 'TMP', 'TMPDIR', 'HOME', 'TZ', 'DIXI_TZ', 'NODE_ENV', 'DIXI_LOGIN_URL', 'DIXI_TRY_URL', 'DIXI_SITE_URL', 'DIXI_TEMPLATES_URL', 'DIXI_PUBLIC_URL',
    'DIXI_REPORT_TRUSTED', 'DIXI_FRAME_ANCESTORS']) if (E[k]) env[k] = E[k];
  Object.assign(env, { PORT: String(port), DIXI_BIND: '127.0.0.1', DIXI_TRUSTED_PROXIES: 'loopback', DIXI_PROXY_SECRET: secret, WORK_DIR: dir, DATA_DIR: path.join(dir, '_data'),
    ADMIN_EMAILS: seed.ADMIN, DIXI_ORG_NAME: seed.ORG, DIXI_EMAIL_DOMAINS: seed.DOMAIN, DIXI_BASIC_DOMAIN: seed.DOMAIN, DIXI_SECRET_KEY: keyOf(dir), DBX_STORE: '0',
    MAX_PERIODS: '12', CHILD_HEAP_MB: '160', BUILD_BUDGET_MB: '160', DIXI_WORK_MEM_MB: '300', BUILD_MAX: '1', DIXI_LIVE_DEMO: locked ? '1' : '' });
  const child = spawn(process.execPath, ['--max-old-space-size=160', '-r', './dixi-auth.js', 'server.js'], { cwd: path.join(__dirname, '..'), env, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
  let tail = '';
  for (const s of [child.stdout, child.stderr]) s!.on('data', (b) => { tail = (tail + b).slice(-4000); });
  const it = { dir, port, secret, child, base: `http://127.0.0.1:${port}`, stop: () => new Promise<void>((ok) => { if (child.exitCode !== null || child.signalCode) return ok(); child.once('exit', () => ok()); child.kill('SIGTERM'); setTimeout(() => child.kill('SIGKILL'), 8000).unref(); }) };
  for (let i = 0; i < 240; i++) {
    if (child.exitCode !== null) break;
    try { if ((await ask(it.base, 'GET', '/healthz', {})).code === 200) return it; } catch { /* not up yet */ }
    await sleep(250);
  }
  await it.stop();
  throw new Error('Dixi did not start: ' + tail.slice(-800));
}
type Copy = Awaited<ReturnType<typeof start>>;
/** One key per folder: the process that fills it and the locked one that reads it afterwards share it. */
const keys = new Map<string, string>();
function keyOf(dir: string) { if (!keys.has(dir)) keys.set(dir, crypto.randomBytes(32).toString('hex')); return keys.get(dir); }
function freePort(): Promise<number> {
  return new Promise((ok, no) => { const s = http.createServer(); s.on('error', no); s.listen(0, '127.0.0.1', () => { const p = (s.address() as Dict).port; s.close(() => ok(p)); }); });
}

// ── what the real Dixi shows a guest ──────────────────────────────────────────
async function publicList() {
  if (!FROM || !SECRET) return null;
  const r = await ask(FROM, 'GET', '/_cockpit', { 'x-dixi-live-demo': SECRET });
  if (r.code !== 200) throw new Error(`the list of public reports: HTTP ${r.code}`);
  const d = JSON.parse(r.body.toString('utf8'));
  // A second look at what came: a wrong answer here must not put an admin's list on the internet.
  if (!d.me || d.me.isAdmin || !d.me.isGuest) throw new Error('the list of public reports did not come as the guest account');
  return { reports: (d.reports || []).filter((x: Dict) => !x.isPreview && x.ready), sets: (d.bos || []) as Dict[] };
}
/** Changes when a public report (its name, code, type, topic or icon too), one of its periods or a public workspace does. */
const markOf = (l: Dict | null) => (l ? crypto.createHash('sha256').update(JSON.stringify([l.reports.map((r: Dict) => [r.id, r.title, r.ma, r.type, r.topic, r.icon, r.color, r.hosts, r.builtAt, r.activePeriod, (r.periods || []).length]), l.sets])).digest('hex') : '');
/** The page as it was made: without what Dixi adds behind every report it serves. */
function bare(html: Buffer) {
  for (const t of brandmark.TAILS_ALL) if (html.length > t.length && html.subarray(html.length - t.length).equals(t)) return html.subarray(0, html.length - t.length);
  return html;
}
async function copyReports(list: Dict | null, post: Fn, upload: Fn, have: Set<string>) {
  let bytes = 0;
  const taken: string[] = [];
  for (const r of (list ? list.reports : []) as Dict[]) {
    if (have.has(r.id) || !/^[a-z0-9-]{1,60}$/.test(r.id)) continue;
    const days = (r.snap === false ? [''] : (r.periods || []).map((p: Dict) => String(p.date)).slice(0, DAYS_KEPT)) as string[];
    let known = false;
    // Oldest first: the newest period is then the one that opens.
    for (const day of days.slice().reverse()) {
      const a = await ask(FROM, 'GET', `/r/${r.id}?frame=1&ask=0${day ? '&period=' + encodeURIComponent(day) : ''}`, { 'x-dixi-live-demo': SECRET });
      if (a.code !== 200 || !a.tag) continue;                     // a message instead of the report has no tag
      const html = bare(a.body);
      bytes += html.length;
      if (bytes > COPY_MAX) { log(`${r.id}: left out, the demo holds ${COPY_MAX / 1048576} MB of reports`); break; }
      if (!known) { await post('/_external', { id: r.id, title: r.title, note: '' }); if (r.snap) await post('/_snapshot', { id: r.id, on: true }); known = true; }
      await upload(r.id, day || String(r.activePeriod || '').slice(0, 10), html);
    }
    if (known) taken.push(r.id);
  }
  return taken;
}

// ── build a copy ──────────────────────────────────────────────────────────────
let turn = 0;
type Made = { copy: Copy; mark: string; missed: boolean };
async function build(): Promise<Made> {
  const t0 = Date.now(), dir = path.join(WORK, `${Date.now().toString(36)}-${++turn}`);
  fs.mkdirSync(dir, { recursive: true });
  let list: Dict | null = null, missed = false;                         // missed: the real Dixi did not answer, e.g. both start after an update
  try { list = await publicList(); } catch (e) { missed = true; log(`public reports left out for now: ${e.message}`); }
  let ids: string[] = [];
  const w = await start(dir, false);
  try {
    const headers = { 'x-remote-user': seed.ADMIN, 'x-dixi-proxy-secret': w.secret };
    const call = async (method: string, p: string, body?: any) => {
      const r = await ask(w.base, method, p, Object.assign({ 'content-type': 'application/json' }, headers), body === undefined ? undefined : Buffer.from(JSON.stringify(body)));
      let j: any = null; try { j = JSON.parse(r.body.toString('utf8')); } catch { /* a page */ }
      if (r.code >= 400 || (j && j.error)) throw new Error(`${method} ${p}: ${r.code} ${String((j && j.error) || r.body.toString('utf8')).slice(0, 200)}`);
      return j;
    };
    const upload = async (id: string, day: string, html: Buffer) => {
      const gz = zlib.gzipSync(html), size = 700 * 1024, total = Math.ceil(gz.length / size), sha = crypto.createHash('sha256').update(html).digest('hex');
      for (let i = 0; i < total; i++) {
        const r = await ask(w.base, 'POST', `/_upload_period?id=${id}&period=${encodeURIComponent(day)}&seq=${i + 1}&total=${total}&sha256=${sha}&overwrite=1`, Object.assign({ 'content-type': 'application/octet-stream' }, headers), gz.subarray(i * size, (i + 1) * size));
        if (r.code >= 400) throw new Error(`${id} ${day}: ${r.code} ${r.body.toString('utf8').slice(0, 200)}`);
      }
    };
    ids = await seed.fill({ call, upload, log, sleep, copyReports: (have: Set<string>) => copyReports(list, (p: string, b: any) => call('POST', p, b), upload, have), sets: list ? list.sets : [] });
  } finally { await w.stop(); }
  seed.files(path.join(dir, '_data'), ids, list);                      // the past no API can write: opens, visits, the delivery log
  const copy = await start(dir, true);
  log(`a new copy after ${Math.round((Date.now() - t0) / 1000)} s`);
  return { copy, mark: markOf(list), missed };
}

// ── serve it, and go back to the start now and then ───────────────────────────
let now: (Made & { made: number }) | null = null, visited = false, building = false, last = 0;
async function reset(why: string) {
  if (building) return;
  building = true;
  try {
    const next = await build(), old = now;
    now = Object.assign(next, { made: Date.now() }); visited = false; last = Date.now();
    if (old) { await sleep(3000); await old.copy.stop(); drop(old.copy.dir); }       // requests on their way finish first
    log(`reset: ${why}`);
  } catch (e) { log(`no new copy (${why}): ${e.message}`); } finally { building = false; sweep(); }
}
function drop(dir: string) { keys.delete(dir); try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) { log(`could not delete ${dir}: ${e.message}`); } }
/** Folders nobody runs from any more: a build that failed, a process that was killed. */
function sweep() { try { for (const n of fs.readdirSync(WORK)) { const d = path.join(WORK, n); if (!now || now.copy.dir !== d) drop(d); } } catch { /* no folder yet */ } }
async function tick() {
  if (building) return;
  if (!now || now.copy.child.exitCode !== null || now.copy.child.signalCode) return reset('the copy was not running');
  if (now.missed) {                                                     // only the samples so far: do not wait for the next reset
    try { await publicList(); } catch { return; }
    return reset('the real Dixi answers now');
  }
  if (Date.now() - last < RESET_MS) return;
  if (visited) return reset('somebody was here');
  if (Date.now() - now.made > AGE_MAX) return reset('a new day');       // «yesterday» in the history
  try { if (markOf(await publicList()) !== now.mark) return reset('a public report changed'); } catch (e) { log(`public reports: ${e.message}`); }
  last = Date.now();
}

const server = http.createServer((req: Req, res: Res) => {
  if (req.url === '/healthz') { res.writeHead(now ? 200 : 503); return res.end(now ? 'ok' : 'starting'); }
  if (!now) { req.resume(); res.writeHead(503, { 'retry-after': '10' }); return res.end('starting'); }
  if (!/^\/(_cockpit|_i18n\.js)/.test(String(req.url))) visited = true;
  const { copy } = now, headers: Dict = Object.assign({}, req.headers, { 'x-remote-user': seed.ADMIN, 'x-dixi-proxy-secret': copy.secret });
  for (const k of ['x-dixi-user', 'x-dixi-sig', 'x-dixi-signin', 'x-dixi-guests', 'x-dixi-live-demo', 'cookie', 'authorization']) delete headers[k];
  const up = http.request(copy.base + req.url, { method: req.method, headers }, (r) => { res.writeHead(Number(r.statusCode), r.headers); r.on('error', () => res.destroy()); r.pipe(res); });
  up.on('error', () => { if (res.headersSent) return res.destroy(); res.writeHead(503); res.end('starting'); });
  res.on('close', () => { if (!res.writableEnded) up.destroy(); });
  req.pipe(up);
});
fs.mkdirSync(WORK, { recursive: true });
sweep();
server.listen(PORT, BIND, () => { log(`port ${PORT}, reset every ${Math.round(RESET_MS / 60000)} min, public reports from ${FROM || 'nowhere (samples only)'}`); reset('start'); });
setInterval(tick, Math.min(30000, RESET_MS / 2));
for (const s of ['SIGTERM', 'SIGINT'] as const) process.on(s, () => { server.close(); if (now) now.copy.stop().then(() => process.exit(0)); else process.exit(0); });
