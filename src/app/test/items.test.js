// Reports and apps are one list (cockpit-core/items.js): who may set the type and the topic, and what an app without data no longer shows.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), net = require('node:net'), zlib = require('node:zlib');
const { spawn } = require('node:child_process');

const APP = path.join(__dirname, '..');
const SECRET = 'p'.repeat(48), ADMIN = 'admin@x.vn', EDITOR = 'editor@x.vn', READER = 'reader@x.vn', OLD = '2026-01-05';
let child, work, PORT, logs = '';
const freePort = () => new Promise((ok) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });
async function call(p, opt = {}) {
  const body = opt.bytes || (opt.body === undefined ? undefined : JSON.stringify(opt.body));
  const r = await fetch(`http://127.0.0.1:${PORT}${p}`, { method: body ? 'POST' : 'GET', body, redirect: 'manual',
    headers: { 'content-type': opt.bytes ? 'application/octet-stream' : 'application/json', 'x-dixi-proxy-secret': SECRET, 'x-remote-user': opt.as || ADMIN } });
  const text = await r.text(); let json = null; try { json = JSON.parse(text); } catch { /* a page */ }
  return { status: r.status, text, json };
}
const post = (p, body, as) => call(p, { body, as });
const ok = async (p, body, as) => { const r = await post(p, body, as); assert.equal(r.status, 200, `${p}: ${r.text}`); return r.json; };
const rep = async (id, as) => ((await call('/_cockpit', { as })).json.reports || []).find((r) => r.id === id);
const health = async (id) => (await call('/_health/board')).json.reports.find((r) => r.id === id);
async function make(id) {
  await ok('/_external', { id, title: id, note: '' });
  const r = await call(`/_upload_period?id=${id}&period=${OLD}&seq=1&total=1`, { bytes: zlib.gzipSync('<!doctype html><html><head><title>x</title></head><body>' + id + '</body></html>') });
  assert.equal(r.status, 200, r.text);
}

test.before(async () => {
  work = fs.mkdtempSync(path.join(os.tmpdir(), 'dixi-items-')); PORT = await freePort();
  fs.mkdirSync(path.join(work, '_data'), { recursive: true });
  child = spawn(process.execPath, ['-r', './dixi-auth.js', 'server.js'], { cwd: APP, stdio: ['ignore', 'pipe', 'pipe'],
    env: Object.assign({}, process.env, { PORT: String(PORT), DIXI_BIND: '127.0.0.1', WORK_DIR: work, DATA_DIR: path.join(work, '_data'), DIXI_PROXY_SECRET: SECRET, ADMIN_EMAILS: ADMIN,
      DIXI_SECRET_KEY: 'k'.repeat(44), NODE_ENV: 'test', REBUILD_AT: '23:59' }) });
  child.stdout.on('data', (b) => { logs += b; }); child.stderr.on('data', (b) => { logs += b; });
  for (let i = 0; ; i++) {
    try { if ((await fetch(`http://127.0.0.1:${PORT}/healthz`)).ok) break; } catch { /* not yet */ }
    if (i > 200 || child.exitCode !== null) throw new Error(logs.slice(-3000));
    await new Promise((r) => setTimeout(r, 100));
  }
  await make('dice'); await make('plan');
  const person = (id, vai) => ({ kieu: 'nguoi', id, vai, den: '' });
  for (const id of ['dice', 'plan']) await ok('/_grants', { id, v: (await rep(id)).quyenV, xacNhanToi: true, ds: [person(ADMIN, 'chu'), person(EDITOR, 'sua'), person(READER, 'xem')] });
});
test.after(() => { if (child) child.kill(); try { fs.rmSync(work, { recursive: true, force: true }); } catch { /* ignore */ } });

test('an uploaded report is «manual» until an admin says that it is an app; then it has no data', async () => {
  const before = await rep('dice');
  assert.deepEqual([before.type, before.topic, before.data], ['report', '', 'manual']); assert.ok(before.age, 'a report has an age');
  assert.equal((await health('dice')).status, 'manual');
  const j = await ok('/_item', { id: 'dice', type: 'app' });
  assert.deepEqual([j.type, j.data], ['app', 'none']);
  const r = await rep('dice');
  assert.deepEqual([r.type, r.data, r.age], ['app', 'none', null]);
  assert.deepEqual([r.id, r.ma, r.title], [before.id, before.ma, before.title], 'the id, the code and the name stay');
  assert.match((await call('/r/dice', { as: READER })).text, /dice/, 'the link and the access stay');
});

test('an app without data is never late, shows no age, and has nothing to export', async () => {
  const h = await health('dice');
  assert.ok(!['late', 'manual'].includes(h.status), h.status); assert.ok(!h.period && (h.age === null || h.age === undefined), JSON.stringify(h));
  const x = await call('/_export/xlsx?id=dice');
  assert.equal(x.status, 422, x.text.slice(0, 200)); assert.match(x.text, /no data to export/);
  await ok('/_sets', { id: 'both', ten: 'Both', items: ['dice', 'plan'] });
  const menu = (await call('/a/both')).text.match(/<a class="it.*?<\/a>/gs);
  assert.equal(menu.length, 2); assert.doesNotMatch(menu[0], /days old|class="dot/); assert.match(menu[1], /days old/);
  // Back to a report: everything is as it was. Nothing about the data was stored.
  await ok('/_item', { id: 'dice', type: 'report' });
  const r = await rep('dice'); assert.equal(r.data, 'manual'); assert.ok(r.age);
  assert.doesNotMatch(fs.readFileSync(path.join(work, '_data', 'items.json'), 'utf8'), /"data"|none|manual/);
  await ok('/_item', { id: 'dice', type: 'app' });
});

test('the topic is for every editor, the type for admins, neither for readers', async () => {
  assert.equal((await post('/_item', { id: 'plan', topic: 'Sales' }, READER)).status, 403);
  assert.equal((await post('/_item', { id: 'plan', type: 'app' }, EDITOR)).status, 403); assert.equal((await rep('plan')).type, 'report');
  assert.equal((await ok('/_item', { id: 'plan', topic: '  Sales   <b> ' }, EDITOR)).topic, 'Sales b');
  await ok('/_item', { id: 'plan', topic: 'Sales', type: 'report' }, EDITOR);         // the type as it is: nothing to refuse
  assert.equal((await ok('/_item', { id: 'dice', topic: 'sales' })).topic, 'Sales', 'one topic, one spelling');
  assert.equal((await post('/_item', { id: 'plan', type: 'game' })).status, 422); assert.equal((await post('/_item', { id: 'nobody', topic: 'x' })).status, 404);
  assert.equal((await rep('plan', READER)).topic, 'Sales');
});

test('a topic is renamed or removed everywhere, by admins', async () => {
  assert.equal((await post('/_topics', { from: 'Sales', to: 'Trade' }, EDITOR)).status, 403);
  assert.equal((await ok('/_topics', { from: 'Sales', to: 'Trade' })).count, 2);
  assert.deepEqual([(await rep('plan')).topic, (await rep('dice')).topic], ['Trade', 'Trade']);
  assert.equal((await post('/_topics', { from: 'Sales', to: '' })).status, 404);
  assert.equal((await ok('/_topics', { from: 'Trade', to: '' })).count, 2);
  assert.deepEqual([(await rep('plan')).topic, (await rep('dice')).type], ['', 'app'], 'the type stays');
});

test('an app with queries keeps what a report has: its schedule, its age, its export', async () => {
  await ok('/_samples/install', {});
  const j = await ok('/_item', { id: 'sample-sales', type: 'app' });
  for (let i = 0; i < 150 && !(await rep('sample-sales')).builtAt; i++) await new Promise((r) => setTimeout(r, 200));      // its first refresh
  assert.equal(j.data, 'scheduled'); assert.ok((await rep('sample-sales')).age);
  assert.notEqual((await call('/_export/xlsx?id=sample-sales')).status, 422);
  assert.equal((await ok('/_item', { id: 'sample-sales', type: 'report' })).data, 'scheduled');
});

test('an app has an icon and a color from the list: chosen by editors, the same for everybody', async () => {
  const { ICONS, COLORS } = require('../lib/appicons.js');
  const first = await rep('dice', READER);
  assert.equal(first.icon, ''); assert.ok(COLORS[first.color], 'a color of its own from the start');
  await ok('/_item', { id: 'dice', icon: 'dice' }, EDITOR);
  assert.deepEqual([(await rep('dice', READER)).icon, (await rep('dice', READER)).color], ['dice', first.color], 'the color stays');
  const other = Object.keys(COLORS).find((c) => c !== first.color), book = () => JSON.parse(fs.readFileSync(path.join(work, '_data', 'items.json'), 'utf8')).dice;
  await ok('/_item', { id: 'dice', color: other }); assert.deepEqual([book().icon, book().color], ['dice', other]);
  await ok('/_item', { id: 'dice', color: first.color, icon: '' }); assert.deepEqual([book().icon, book().color], [undefined, undefined], 'only a choice is written down');
  for (const bad of [{ icon: '<svg>' }, { icon: 'constructor' }, { color: '#fff' }, { color: '' }]) assert.equal((await post('/_item', { id: 'dice', ...bad })).status, 422, JSON.stringify(bad));
  assert.equal((await post('/_item', { id: 'dice', icon: 'star' }, READER)).status, 403);
  assert.equal((await post('/_item', { id: 'plan', icon: 'star' })).status, 422, 'a report has none'); assert.equal((await rep('plan', READER)).icon, undefined);
  // White on every color: at least 4.5 to 1.
  const light = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)).reduce((s, c, i) => s + c * [0.2126, 0.7152, 0.0722][i], 0);
  for (const [name, hex] of Object.entries(COLORS)) assert.ok(1.05 / (light(hex) + 0.05) >= 4.5, `${name} is too light`);
  for (const [name, shapes] of Object.entries(ICONS)) assert.match(shapes, /^(<(path|rect|circle) [a-z0-9 ="'.,-]+\/>)+$/i, name);
  const page = (await call('/', { as: READER })).text; assert.ok(page.includes(JSON.stringify(ICONS.dice).replace(/</g, '\\u003c')), 'the page gets the same list');
});

test('a start page «tools» of before opens the apps', async () => {
  await ok('/_profile', { name: '', start: 'apps' }, READER); assert.equal((await call('/_cockpit', { as: READER })).json.me.profile.start, 'apps');
  const f = path.join(APP, 'cockpit-core', 'access.js'); assert.match(fs.readFileSync(f, 'utf8'), /s === 'tools' \? 'apps'/);
  await ok('/_profile', { name: '', start: 'tools' }, READER); assert.equal((await call('/_cockpit', { as: READER })).json.me.profile.start, '', 'not offered any more');
});
