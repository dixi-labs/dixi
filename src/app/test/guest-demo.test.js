// Live demo (DIXI_GUEST_USER): a guest sees the admin's menu, explores the models an admin opened to guests and builds in
// the Dashboard Builder — read-only. Every write of a guest is refused by the server, whatever the page shows.
//
//   cd app && node --test test/guest-demo.test.js
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const APP = path.join(__dirname, '..');
const SECRET = 'test-proxy-secret-guest-' + process.pid;
const ADMIN = 'admin@example.com', GUEST = 'guest';
let PORT = 0, child = null, work = '', logs = '', DEMO = '', PRIV = '';
const { freePort } = require('./lib/port.js');
async function call(pathname, { as = ADMIN, method = 'GET', body } = {}) {
  const headers = { 'x-dixi-proxy-secret': SECRET, 'x-remote-user': as };
  if (body !== undefined) headers['content-type'] = 'application/json';
  const r = await fetch(`http://127.0.0.1:${PORT}${pathname}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), redirect: 'manual' });
  const text = await r.text(); let json = null; try { json = JSON.parse(text); } catch (e) { /* not JSON */ }
  return { status: r.status, text, json };
}
const post = (p, body, as) => call(p, { method: 'POST', body, as });

test.before(async () => {
  work = fs.mkdtempSync(path.join(os.tmpdir(), 'dixi-guest-'));
  PORT = await freePort();
  const env = Object.assign({}, process.env, {
    PORT: String(PORT), DIXI_BIND: '127.0.0.1', WORK_DIR: work, DATA_DIR: path.join(work, '_data'),
    DIXI_PROXY_SECRET: SECRET, ADMIN_EMAILS: ADMIN, DIXI_GUEST_USER: GUEST, DIXI_SECRET_KEY: 'k'.repeat(44), NODE_ENV: 'test',
    DIXI_TRY_SECRET: 'only-its-presence-matters',
  });
  child = spawn(process.execPath, ['-r', './dixi-auth.js', 'server.js'], { cwd: APP, env, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.on('data', (b) => { logs += b; }); child.stderr.on('data', (b) => { logs += b; });
  for (let i = 0; i < 600; i++) {
    try { const r = await fetch(`http://127.0.0.1:${PORT}/healthz`); if (r.ok) break; } catch (e) { /* not up yet */ }
    if (child.exitCode !== null) throw new Error('Dixi did not start:\n' + logs.slice(-3000));
    await new Promise((r) => setTimeout(r, 100));
  }
  const s = await post('/_datasets/save', { isNew: true, code: 'sales', name: 'Sales', mode: 'replace', columns: [{ name: 'region', type: 'STRING' }, { name: 'revenue', type: 'NUMBER' }] });
  assert.equal(s.status, 200, s.text);
  const c = await post('/_datasets/check', { code: 'sales', fileName: 'sales.csv', b64: Buffer.from('region,revenue\nNorth,100\nNorth,50\nSouth,30\n').toString('base64') });
  assert.equal(c.json && c.json.ok, true, c.text);
  assert.equal((await post('/_datasets/commit', { token: c.json.token })).status, 200);
  const src = { conn: 'dixi', kind: 'table', schema: 'main', table: 'sales' };
  const a = await post('/_models/save', { model: { name: 'Demo sales', source: src, guest: true } });
  assert.equal(a.status, 200, a.text); DEMO = a.json.model.id;
  const b = await post('/_models/save', { model: { name: 'Private sales', source: src } });
  assert.equal(b.status, 200, b.text); PRIV = b.json.model.id;
});
test.after(() => { if (child) child.kill(); try { fs.rmSync(work, { recursive: true, force: true }); } catch (e) { /* ignore */ } });

test('guest: explores only the models an admin opened to guests, read-only', async () => {
  const l = await call('/_models/list', { as: GUEST });
  assert.equal(l.status, 200, l.text);
  assert.deepEqual(l.json.models.map((m) => m.id), [DEMO]);
  assert.equal(l.json.guest, true); assert.equal(l.json.canCreate, false); assert.equal(l.json.guestOn, false);
  assert.equal((await call('/_models/list')).json.guestOn, true, 'the admin sees the «Live demo» switch');
  assert.equal((await call('/_models/get?id=' + DEMO, { as: GUEST })).status, 200);
  assert.equal((await call('/_models/get?id=' + PRIV, { as: GUEST })).status, 404);
  const q = await post('/_models/query', { id: DEMO, spec: { dims: [{ col: 'region' }], measures: [{ col: 'revenue', fn: 'sum' }] } }, GUEST);
  assert.equal(q.status, 200, q.text);
  assert.deepEqual(Object.fromEntries(q.json.rows.map((r) => [r[0], Number(r[1])])), { North: 150, South: 30 });
  assert.equal((await post('/_models/values', { id: DEMO, col: 'region', spec: {} }, GUEST)).status, 200);
  assert.equal((await post('/_models/query', { id: PRIV, spec: { measures: [{ fn: 'count' }] } }, GUEST)).status, 404);
  // Every write is refused on the server, with words a visitor understands.
  for (const [p, body] of [['/_models/save', { model: { id: DEMO, name: 'X', source: { conn: 'dixi', kind: 'table', schema: 'main', table: 'sales' } } }],
    ['/_models/discover', { conn: 'dixi', kind: 'table', schema: 'main', table: 'sales' }], ['/_models/propose', { id: DEMO, name: 'Twice', expr: 'SUM([Revenue]) * 2' }],
    ['/_models/delete', { id: DEMO }], ['/_models/review', { id: DEMO, name: 'x', action: 'approve' }]]) {
    const r = await post(p, body, GUEST);
    assert.equal(r.status, 403, p + ' ' + r.text); assert.match(r.json.error, /Live demo/);
  }
  // The admin turns it off: the guest loses it at once.
  const g = await call('/_models/get?id=' + DEMO);
  const off = await post('/_models/save', { model: Object.assign({}, g.json.model, { guest: false }) });
  assert.equal(off.status, 200, off.text);
  assert.deepEqual((await call('/_models/list', { as: GUEST })).json.models, []);
  assert.equal((await post('/_models/query', { id: DEMO, spec: { measures: [{ fn: 'count' }] } }, GUEST)).status, 404);
  const on = await post('/_models/save', { model: Object.assign({}, g.json.model, { guest: true }) });
  assert.equal(on.status, 200, on.text);
});

test('guest: the Dashboard Builder opens, nothing is stored', async () => {
  const page = await call('/builder/', { as: GUEST });
  assert.equal(page.status, 200, page.text.slice(0, 200));
  const l = await call('/_dash/list', { as: GUEST });
  assert.equal(l.status, 200); assert.equal(l.json.guest, true); assert.deepEqual(l.json.dashboards, []);
  assert.equal('templatesUrl' in l.json, false, 'without DIXI_TEMPLATES_URL the Builder loads no template site (every customer)');
  const s = await post('/_dash/save', { name: 'X', note: 'n', spec: { format: 'dixi-dashboard', version: 1, blocks: [] } }, GUEST);
  assert.equal(s.status, 403, s.text); assert.match(s.json.error, /Live demo/);
  assert.equal((await post('/_dash/delete', { id: 'DB-0001' }, GUEST)).status, 403);
});

test('guest: the page offers an admin copy where this install has trial copies', async () => {
  const p = await call('/', { as: GUEST });
  assert.equal(p.status, 200);
  assert.match(p.text, /"tryUrl":"\.\.\/try\/"/);
  assert.match(p.text, /function renderNavGuest/);
  const ck = await call('/_cockpit', { as: GUEST });
  assert.equal(ck.json.env.tools.builder, true, 'the guest menu shows the Dashboard Builder');
});

test('guest: the setup guides open inside Dixi (help/<name>), the lock cards link to them', async () => {
  const g = await call('/help/connect-your-data', { as: GUEST });
  assert.equal(g.status, 200, g.text);
  assert.match(g.text, /<h1 id="connect-your-data">Connect your data<\/h1>/);
  assert.match(g.text, /<a href="sign-in-connections">[A-Z“][^<]*<\/a>/, 'links between the guides stay inside help/, and show the title of the guide');
  assert.match(g.text, /<table>/);
  const pg = await call('/help/connect-postgresql', { as: GUEST });
  assert.match(pg.text, /<pre><code>CREATE ROLE dixi_reader/);
  for (const [old, now] of [['user-guide', 'explore-data'], ['try-locally', 'quick-start']]) {
    const r = await call('/help/' + old, { as: GUEST });
    assert.equal(r.status, 301, old); assert.equal((await call('/help/' + now, { as: GUEST })).status, 200, 'an old address leads to a guide that exists');
  }
  const i = await call('/help/', { as: GUEST });
  assert.equal(i.status, 200); assert.match(i.text, /href="connect-your-data"/); assert.match(i.text, /href="install"/);
  assert.doesNotMatch(i.text, /href="README"|Release checklist/i, 'our own checklist is not a guide');
  for (const bad of ['/help/README', '/help/readme', '/help/..%2Fserver', '/help/%E0%A4%A', '/help/nope']) {
    assert.equal((await call(bad, { as: GUEST })).status, 404, bad);
  }
  assert.equal((await call('/help', { as: GUEST })).status, 301);
  const p = await call('/', { as: GUEST });
  assert.match(p.text, /g: 'connect-your-data'/);
  assert.match(p.text, /'<p class="lk-doc"><a href="help\/'/);
  // Avatar menu: help and release notes are rows; Terms / Privacy / Security are small print, not a row of links.
  assert.match(p.text, /row\('help', 'Help & guides', 'href="help\/"/);
  assert.match(p.text, /href="help\/release-notes"/);
  assert.doesNotMatch(p.text, /site-links/);
});

test('help: the Markdown renderer escapes HTML and drops unsafe links', () => {
  const { render } = require('../system/help.js');
  const h = render('# T <b>\n\nA [x](javascript:alert(1)) and [y](https://example.com) `<i>` **b**\n\n1. one\n   - sub\n2. two\n\n> note');
  assert.doesNotMatch(h, /<b>|javascript:|<i>/);
  assert.match(h, /<a href="https:\/\/example\.com" target="_blank" rel="noopener">y<\/a>/);
  assert.match(h, /<code>&lt;i&gt;<\/code>/); assert.match(h, /<strong>b<\/strong>/);
  assert.match(h, /<ol><li>one<ul><li>sub<\/li><\/ul><\/li><li>two<\/li><\/ol>/);
  assert.match(h, /<blockquote><p>note<\/p><\/blockquote>/);
});
