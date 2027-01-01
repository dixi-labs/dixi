// The public live demo: a guest sees Dixi as an admin does, in a copy with made-up people, and can change nothing — neither in
// the copy nor in the real Dixi. The copy is built from what a guest may open, and goes back to that state by itself.
//
//   cd build && node --test test/livedemo.test.js
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const { freePort } = require('./lib/port.js');

const APP = path.join(__dirname, '..');
const SECRET = 'proxy-' + process.pid, FEED = 'feed-' + process.pid, ADMIN = 'owner@private.example', GUEST = 'guest';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let work = '', PORT = 0, SHOW = 0, main = null, host = null, logs = '', hostLog = '';

async function call(p, { as = GUEST, method = 'GET', body, raw, headers = {}, port = PORT } = {}) {
  const h = Object.assign(as ? { 'x-dixi-proxy-secret': SECRET, 'x-remote-user': as } : {}, body !== undefined ? { 'content-type': 'application/json' } : {}, headers);
  const r = await fetch(`http://127.0.0.1:${port}${p}`, { method, headers: h, body: raw || (body === undefined ? undefined : JSON.stringify(body)), redirect: 'manual' });
  const text = await r.text(); let json = null; try { json = JSON.parse(text); } catch (e) { /* a page */ }
  return { status: r.status, text, json, headers: r.headers };
}
const admin = async (p, body) => { const r = await call(p, { as: ADMIN, method: 'POST', body }); assert.equal(r.status, 200, `${p}: ${r.text.slice(0, 300)}`); return r.json; };
async function publish(id, title, html, everybody) {
  await admin('/_external', { id, title, note: '' });
  const r = await call(`/_upload_period?id=${id}&period=2026-12-01&seq=1&total=1&sha256=${crypto.createHash('sha256').update(html).digest('hex')}`, { as: ADMIN, method: 'POST', raw: zlib.gzipSync(html), headers: { 'content-type': 'application/octet-stream' } });
  assert.equal(r.status, 200, r.text);
  if (!everybody) return;
  const rep = (await call('/_cockpit', { as: ADMIN })).json.reports.find((x) => x.id === id);
  await admin('/_grants', { id, v: rep.quyenV, ds: [{ kieu: 'nguoi', id: 'real.person@private.example', vai: 'chu', den: '' }, { kieu: 'all', id: '', vai: 'xem', den: '' }] });
}
/** Every file of the real Dixi that holds somebody's work: usage, sign-ins and caches may move. */
function books(dir) {
  const out = {};
  for (const f of fs.readdirSync(dir)) if (/\.json$/.test(f) && !/usage|seen|builds|health/.test(f)) out[f] = fs.readFileSync(path.join(dir, f), 'utf8');
  return out;
}
async function until(what, f, sec = 60) { for (let i = 0; i < sec * 5; i++) { try { if (await f()) return; } catch (e) { /* not yet */ } await sleep(200); } throw new Error(`${what}: not within ${sec} s\n${logs.slice(-1500)}\n${hostLog.slice(-1500)}`); }
function startHost(minutes, from = PORT) {
  host = spawn(process.execPath, ['demo/livedemo-host.js'], { cwd: APP, stdio: ['ignore', 'pipe', 'pipe'], env: Object.assign({}, process.env, { DIXI_LIVE_DEMO_PORT: String(SHOW), DIXI_LIVE_DEMO_FROM: `http://127.0.0.1:${from}`,
    DIXI_LIVE_DEMO_SECRET: FEED, DIXI_LIVE_DEMO_WORK: path.join(work, 'copies'), DIXI_LIVE_DEMO_RESET_MIN: String(minutes), DIXI_LOGIN_URL: '/login', DIXI_TRY_URL: '../try/', NODE_ENV: 'test' }) });
  for (const s of [host.stdout, host.stderr]) s.on('data', (b) => { hostLog += b; });
}

test.before(async () => {
  work = fs.mkdtempSync(path.join(os.tmpdir(), 'dixi-livedemo-')); PORT = await freePort(); SHOW = await freePort();
  main = spawn(process.execPath, ['-r', './dixi-auth.js', 'server.js'], { cwd: APP, stdio: ['ignore', 'pipe', 'pipe'],
    env: Object.assign({}, process.env, { PORT: String(PORT), DIXI_BIND: '127.0.0.1', WORK_DIR: path.join(work, 'main'), DATA_DIR: path.join(work, 'main', '_data'), DIXI_PROXY_SECRET: SECRET, ADMIN_EMAILS: ADMIN,
      DIXI_GUEST_USER: GUEST, DIXI_SECRET_KEY: 'k'.repeat(44), NODE_ENV: 'test', DIXI_LIVE_DEMO_URL: `http://127.0.0.1:${SHOW}`, DIXI_LIVE_DEMO_SECRET: FEED }) });
  for (const s of [main.stdout, main.stderr]) s.on('data', (b) => { logs += b; });
  await until('Dixi', async () => (await fetch(`http://127.0.0.1:${PORT}/healthz`)).ok);
  await publish('open-report', 'Open report', '<!doctype html><html><body><h1>For everybody</h1></body></html>', true);
  await admin('/_item', { id: 'open-report', type: 'app', topic: 'Games', icon: 'dice', color: 'red' });
  await publish('private-report', 'Private plan', '<!doctype html><html><body><h1>Not for you</h1></body></html>', false);
  await admin('/_item', { id: 'private-report', topic: 'Board secrets' });
  await admin('/_connections', { id: 'customer-db', name: 'Customer database', type: 'postgres', config: { host: 'db.private.example', port: '5432', database: 'x', user: 'y', sslMode: 'require' }, secret: { password: 'a-real-secret' }, isNew: true });
});
test.after(async () => {
  for (const c of [host, main]) if (c) c.kill();
  for (let i = 0; i < 20; i++) { await sleep(150); try { fs.rmSync(work, { recursive: true, force: true }); break; } catch (e) { /* Windows: files close a moment later */ } }
});

test('while the copy is not there, a guest has the guest view as before, and still changes nothing', async () => {
  const c = await call('/_cockpit');
  assert.equal(c.status, 200); assert.equal(c.json.me.isGuest, true); assert.equal(c.json.me.isDemo, false);
  assert.deepEqual(c.json.reports.map((r) => r.id), ['open-report']);
  assert.equal((await call('/_trash', { method: 'POST', body: { id: 'open-report' } })).status, 403);
  assert.equal((await call('/_models/query', { method: 'POST', body: {} })).status, 503, 'a question waits for the copy');
});

test('the feed answers only with its secret, only as the guest, only with what a guest may open', async () => {
  const feed = (p, o = {}) => call(p, Object.assign({ as: '', headers: { 'x-dixi-live-demo': FEED } }, o));
  const c = await feed('/_cockpit');
  assert.equal(c.status, 200); assert.equal(c.json.me.isGuest, true); assert.equal(c.json.me.isAdmin, false);
  assert.match((await feed('/r/open-report')).text, /For everybody/);
  assert.notEqual((await feed('/r/private-report')).status, 200);
  assert.equal((await feed('/_connections')).status, 401); assert.equal((await feed('/_people')).status, 401);
  assert.equal((await feed('/_cockpit', { method: 'POST', body: {} })).status, 401);
  assert.equal((await call('/_cockpit', { as: '', headers: { 'x-dixi-live-demo': FEED + 'x' } })).status, 401);
});

test('a guest sees every screen of an admin, with nothing of the real people and sources in it', async () => {
  startHost(600);
  await until('the copy', async () => (await call('/healthz', { as: '', port: SHOW })).status === 200);
  assert.doesNotMatch(hostLog, /left out/, hostLog);
  const c = (await call('/_cockpit')).json, ids = c.reports.map((r) => r.id);
  assert.equal(c.me.isAdmin, true); assert.equal(c.me.isDemo, true);
  assert.ok(ids.includes('open-report') && ids.includes('sample-sales') && ids.includes('sales-weekly'), ids.join());
  assert.ok(!ids.includes('private-report'));
  // The same type, topic and code as in the real Dixi; the topic of a report that is not public stays inside.
  const real = (await call('/_cockpit', { as: ADMIN })).json.reports.find((r) => r.id === 'open-report'), copy = c.reports.find((r) => r.id === 'open-report');
  assert.deepEqual([copy.type, copy.topic, copy.icon, copy.color, copy.ma, copy.data], ['app', 'Games', 'dice', 'red', real.ma, 'none']);
  assert.equal(new Set(c.reports.map((r) => r.ma)).size, c.reports.length, 'no code twice');
  const open = await call('/r/open-report');
  assert.match(open.text, /For everybody/); assert.equal(open.text.split('__dixi_pb"').length, 2, 'one «Powered by» badge, not two');
  let all = JSON.stringify(c);
  for (const p of ['/', '/_people', '/_connections', '/_groups', '/_shares', '/_usage', '/_telegram', '/_metrics/list', '/_handbook/list', '/_models/list', '/_datasets', '/_health/board', '/_runlog?id=open-report', '/_scopes', '/_admins', '/connections', '/health']) {
    const r = await call(p); assert.ok(r.status < 500, `${p}: ${r.status}`); all += r.text;
  }
  assert.doesNotMatch(all, /Board secrets|private\.example|customer-db|Customer database|a-real-secret|Private plan|private-report/);
  assert.match((await call('/_people')).text, /ana\.reyes@harborlane\.example/);
  assert.equal((await call('/_connections')).json.items.length >= 3, true);
  assert.notEqual((await call('/r/private-report')).status, 200);
  // The real admin is not sent to the copy.
  const own = (await call('/_cockpit', { as: ADMIN })).json;
  assert.equal(own.me.isDemo, false); assert.ok(own.reports.some((r) => r.id === 'private-report'));
});

test('every change is refused, in the copy and in the real Dixi, and the questions of the screens still work', async () => {
  const before = books(path.join(work, 'main', '_data')), was = JSON.stringify((await call('/_cockpit')).json.reports.map((r) => [r.id, r.title]));
  // Every POST address the source knows, plus other methods: what is not a known question gets «locked». (/_dixi/… only tells the version.)
  const found = new Set();
  (function walk(d) { for (const x of fs.readdirSync(d, { withFileTypes: true })) { const f = path.join(d, x.name);
    if (x.isDirectory()) { if (!['node_modules', 'test', 'i18n', 'samples'].includes(x.name)) walk(f); } else if (/\.js$/.test(x.name)) for (const m of fs.readFileSync(f, 'utf8').matchAll(/['"`]\/((?:_|api\/)[A-Za-z0-9_/-]+)['"`]/g)) found.add('/' + m[1]); } })(APP);
  assert.ok(found.size > 120, `${found.size} addresses`);
  const { READS } = require('../demo/livedemo.js');
  const list = [...found].filter((p) => !READS.has(p) && !/\.js$/.test(p) && !p.startsWith('/_dixi/'));
  for (const port of [PORT, SHOW]) for (let i = 0; i < list.length; i += 20) await Promise.all(list.slice(i, i + 20).map(async (p) => {
    const r = await call(p, { method: 'POST', body: { id: 'open-report' }, port }); assert.ok([401, 403, 404, 405].includes(r.status), `POST ${p}: ${r.status} ${r.text.slice(0, 120)}`);
  }));
  for (const method of ['PUT', 'DELETE', 'PATCH']) assert.equal((await call('/_groups', { method, body: {} })).status, 403, method);
  for (const p of ['/_backup/download', '/_reqlog', '/_manifest', '/_fs', '/_dbx_probe']) assert.equal((await call(p)).status, 403, p);
  assert.match((await call('/_trash', { method: 'POST', body: { id: 'open-report' } })).json.error, /changes are locked/);
  assert.match((await call('/_models/discover', { method: 'POST', body: { conn: 'dixi', kind: 'sql', sql: 'SELECT 1' } })).json.error, /locked/);
  assert.equal((await call('/_explore/tables', { method: 'POST', body: { conn: 'dixi', schema: 'main' } })).json.tables.some((t) => t.name === 'sample_sales'), true);
  assert.equal(JSON.stringify((await call('/_cockpit')).json.reports.map((r) => [r.id, r.title])), was);
  assert.deepEqual(books(path.join(work, 'main', '_data')), before);
});

test('an opened report counts in the real Usage; a report published a minute ago is still there; without the copy the guest view is back', async () => {
  await sleep(300);
  assert.ok((await call('/_usage', { as: ADMIN })).text.includes('open-report'));
  await publish('new-report', 'New report', '<!doctype html><html><body><h1>Just published</h1></body></html>', true);
  assert.match((await call('/r/new-report')).text, /Just published/);
  host.kill(); await until('the end of the copy', async () => { try { await call('/healthz', { as: '', port: SHOW }); return false; } catch (e) { return true; } });
  const c = (await call('/_cockpit')).json; assert.equal(c.me.isGuest, true); assert.equal(c.me.isDemo, false);
});

test('it goes back to the start by itself, with what is public by then', async () => {
  hostLog = ''; startHost(0.05);
  await until('the copy', async () => (await call('/healthz', { as: '', port: SHOW })).status === 200);
  const copies = () => fs.readdirSync(path.join(work, 'copies'));
  assert.ok((await call('/_cockpit')).json.reports.some((r) => r.id === 'new-report'));
  await call('/');                                                                 // somebody is here
  await until('a reset', async () => /reset: somebody was here/.test(hostLog));
  assert.equal((await call('/_cockpit')).json.me.isDemo, true, 'and a visitor does not notice');
  await publish('later-report', 'Later report', '<!doctype html><html><body>later</body></html>', true);
  await until('the new report', async () => (await call('/_cockpit')).json.reports.some((r) => r.id === 'later-report'));
  await until('old copies gone', async () => copies().length <= 2);
});

test('started before the real Dixi answers, it has the samples at once and the public reports soon after, not at the next reset', async () => {
  host.kill(); await until('the end of the copy', async () => { try { await call('/healthz', { as: '', port: SHOW }); return false; } catch (e) { return true; } });
  const door = await freePort(), ids = async () => (await call('/_cockpit')).json.reports.map((r) => r.id);
  hostLog = ''; startHost(600, door);                                               // nobody listens there yet
  await until('the copy', async () => (await call('/healthz', { as: '', port: SHOW })).status === 200);
  assert.match(hostLog, /left out for now/);
  const first = await ids(); assert.ok(first.includes('sample-sales') && !first.includes('open-report'), first.join());
  const gate = net.createServer((a) => { const b = net.connect(PORT, '127.0.0.1'); for (const [x, y] of [[a, b], [b, a]]) { x.on('error', () => y.destroy()); x.pipe(y); } });
  await new Promise((ok) => gate.listen(door, '127.0.0.1', ok));
  try { await until('the public reports', async () => (await ids()).includes('open-report'), 90); } finally { gate.close(); }
  await until('the reason in the log', async () => /reset: the real Dixi answers now/.test(hostLog));   // written once the old copy is gone
});
