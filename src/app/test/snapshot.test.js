// Snapshots: a report marked for it keeps a version per period (per hour when there is one); any other report has one copy, the latest,
// and links without ?period=.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), net = require('node:net'), zlib = require('node:zlib');
const { spawn } = require('node:child_process');

const APP = path.join(__dirname, '..');
const SECRET = 'p'.repeat(48), ADMIN = 'admin@x.vn', VIEWER = 'viewer@x.vn';
let child, work, PORT, logs = '';
const freePort = () => new Promise((ok) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });
async function call(p, opt = {}) {
  const body = opt.bytes || (opt.body === undefined ? undefined : JSON.stringify(opt.body));
  const r = await fetch(`http://127.0.0.1:${PORT}${p}`, { method: opt.method || (body ? 'POST' : 'GET'), body, redirect: 'manual',
    headers: { 'content-type': opt.bytes ? 'application/octet-stream' : 'application/json', 'x-dixi-proxy-secret': SECRET, 'x-remote-user': opt.as || ADMIN } });
  const text = await r.text(); let json = null; try { json = JSON.parse(text); } catch { /* a page */ }
  return { status: r.status, text, json, to: r.headers.get('location') };
}
const post = (p, body, as) => call(p, { body, as });
const rep = async (id, as) => ((await call('/_cockpit', { as })).json.reports || []).find((r) => r.id === id);
const keys = async (id) => (await rep(id)).periods.map((p) => p.date).sort();
const page = (t) => zlib.gzipSync(`<!doctype html><html><head><title>x</title></head><body>${t}</body></html>`);
const upload = (id, period, t, more = '') => call(`/_upload_period?id=${id}&period=${period}&seq=1&total=1${more}`, { bytes: page(t) });
const make = async (id) => { const r = await post('/_external', { id, title: id, note: '' }); assert.equal(r.status, 200, r.text); };

test.before(async () => {
  work = fs.mkdtempSync(path.join(os.tmpdir(), 'dixi-snap-')); PORT = await freePort();
  // «told» was told to keep every run before snapshots existed.
  fs.mkdirSync(path.join(work, '_data'), { recursive: true });
  fs.writeFileSync(path.join(work, '_data', 'schedule.json'), JSON.stringify({ told: { daily: { enabled: true, times: ['10:00', '15:00'] }, keep: 'run' } }));
  child = spawn(process.execPath, ['-r', './dixi-auth.js', 'server.js'], { cwd: APP, stdio: ['ignore', 'pipe', 'pipe'],
    env: Object.assign({}, process.env, { PORT: String(PORT), DIXI_BIND: '127.0.0.1', WORK_DIR: work, DATA_DIR: path.join(work, '_data'), DIXI_PROXY_SECRET: SECRET, ADMIN_EMAILS: ADMIN,
      DIXI_SECRET_KEY: 'k'.repeat(44), NODE_ENV: 'test', REBUILD_AT: '23:59', MAX_PERIODS: '10' }) });
  child.stdout.on('data', (b) => { logs += b; }); child.stderr.on('data', (b) => { logs += b; });
  for (let i = 0; ; i++) {
    try { if ((await fetch(`http://127.0.0.1:${PORT}/healthz`)).ok) break; } catch { /* not yet */ }
    if (i > 200 || child.exitCode !== null) throw new Error(logs.slice(-3000));
    await new Promise((r) => setTimeout(r, 100));
  }
});
test.after(() => { if (child) child.kill(); try { fs.rmSync(work, { recursive: true, force: true }); } catch { /* ignore */ } });

test('not a snapshot: one copy, the latest upload, whatever date it carries; links carry no period', async () => {
  await make('plain');
  assert.equal((await rep('plain')).snap, false);
  assert.equal((await upload('plain', '2026-12-20', 'one')).status, 200);
  assert.equal((await upload('plain', '2026-12-20', 'two')).status, 200, 'the same date again needs no «overwrite»');
  assert.equal((await upload('plain', '2026-12-18', 'three')).status, 200);
  assert.deepEqual(await keys('plain'), ['2026-12-18']); assert.match((await call('/r/plain')).text, /three/);
  for (const old of ['2026-12-20', '2026-12-18']) {
    const r = await call(`/r/plain?period=${old}&print=1`);
    assert.equal(r.status, 302); assert.equal(r.to, 'plain?print=1');
  }
  assert.equal((await upload('plain', '2026-12-20T1000', 'x')).status, 422, 'versions by hour are for snapshots');
  assert.equal((await post('/_shares', { report: 'plain', period: '2026-12-18', days: 7 })).status, 400);
});

test('snapshot: one version a day, or one per hour; a date that exists needs «overwrite»', async () => {
  await make('kept'); assert.equal((await post('/_snapshot', { id: 'kept', on: true })).json.on, true);
  assert.equal((await upload('kept', '2026-12-19', 'a19')).status, 200); assert.equal((await upload('kept', '2026-12-20', 'a20')).status, 200);
  assert.equal((await upload('kept', '2026-12-20', 'b20')).status, 409); assert.equal((await upload('kept', '2026-12-20', 'b20', '&overwrite=1')).status, 200);
  for (const h of ['1000', '1500']) assert.equal((await upload('kept', `2026-12-19T${h}`, 'h' + h)).status, 200);
  const ks = await keys('kept');
  assert.deepEqual(ks, ['2026-12-19', '2026-12-19T1000', '2026-12-19T1500', '2026-12-20'], 'a version by hour does not push out the file of the day');
  assert.match((await call('/r/kept?period=2026-12-19T1000')).text, /h1000/); assert.match((await call('/r/kept')).text, /b20/);
  assert.equal((await call('/r/kept?period=2026-01-01')).status, 404);
});

test('switching deletes nothing: earlier versions stay, and what is latest becomes the first kept period', async () => {
  const before = await keys('kept');
  assert.equal((await post('/_snapshot', { id: 'kept', on: false })).status, 200); assert.deepEqual(await keys('kept'), before);
  assert.equal((await upload('kept', '2026-12-21', 'c21')).status, 200); assert.equal((await upload('kept', '2026-12-22', 'c22')).status, 200);
  assert.deepEqual(await keys('kept'), [...before, '2026-12-22'], 'only the latest copy was replaced');
  assert.match((await call('/r/kept')).text, /c22/); assert.match((await call('/r/kept?period=2026-12-19T1000')).text, /h1000/);
  assert.equal((await post('/_period_activate', { id: 'kept', period: '2026-12-20' })).status, 409);
  await post('/_snapshot', { id: 'kept', on: true }); await upload('kept', '2026-12-23', 'c23'); await post('/_snapshot', { id: 'kept', on: false });
  await upload('kept', '2026-12-24', 'c24');
  const ks = await keys('kept'); assert.ok(ks.includes('2026-12-22') && ks.includes('2026-12-23'), ks.join(' '));
});

test('who may switch it, and a report told to keep every run starts as a snapshot', async () => {
  assert.equal((await post('/_snapshot', { id: 'kept', on: true }, VIEWER)).status, 403);
  assert.equal((await post('/_snapshot', { id: 'kept', on: 'yes' })).status, 422); assert.equal((await post('/_snapshot', { id: 'none', on: true })).status, 404);
  await make('told'); assert.equal((await rep('told')).snap, true);
});
