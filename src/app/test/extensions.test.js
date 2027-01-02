// Extension points (extensions.js, docs/extensions.md): with no extension installed Dixi behaves as it always did;
// an installed extension can refuse growth with HTTP 402, add Settings cards and answer requests; a broken extension
// is logged and ignored. Server tests start a real Dixi like flows.test.js (auth layer, random port, throw-away data).
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const APP = path.join(__dirname, '..');
const SECRET = 'test-proxy-secret-ext-' + process.pid;
const ADMIN = 'admin@example.com';
const BLOCKED = 'blocked@example.com';
const OK_USER = 'fine@example.com';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dixi-ext-'));
test.after(() => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) { /* ignore */ } });

// ── Fake extensions, written as real files because DIXI_EXTENSIONS names modules ─────────────────────────────
const fake = path.join(tmp, 'fake-ext.js');
fs.writeFileSync(fake, `
module.exports = {
  name: 'fake-plan',
  beforeCreateReport(ctx) { if (/^nope/.test(ctx.id)) return 'Plan limit: ' + ctx.reports.length + ' reports in use (' + ctx.source + ').'; },
  beforeGrantEdit(ctx) {
    if (ctx.emails.includes('${BLOCKED}')) return 'Plan limit on people with edit access.';
    if (ctx.domainRule) return 'No domain rules for editors.';
  },
  allowSso() { return false; },
  allowHidePoweredBy() { return false; },
  settingsCards() { return [{ id: 'license', title: 'License', html: '<p>Fake plan</p>' }]; },
  onRequest(req, res) { if (req.url === '/_ext/ping') { res.writeHead(200, { 'content-type': 'text/plain' }); res.end('pong'); return true; } },
  info() { return { edition: 'Fake Edition', lines: ['Licensed to nobody'], notice: 'Trial ends soon.' }; },
};`);
const broken = path.join(tmp, 'broken-ext.js');
fs.writeFileSync(broken, `
const boom = () => { throw new Error('boom'); };
module.exports = { name: 'broken', beforeCreateReport: boom, beforeGrantEdit: boom, allowSso: boom, allowHidePoweredBy: boom,
  settingsCards: boom, onRequest: boom, info: boom };`);
const notObject = path.join(tmp, 'not-object.js');
fs.writeFileSync(notObject, 'module.exports = 42;');
const syntaxErr = path.join(tmp, 'syntax-err.js');
fs.writeFileSync(syntaxErr, 'module.exports = {');
const missing = path.join(tmp, 'does-not-exist.js');

// ── The loader on its own ─────────────────────────────────────────────────────────────────────────────────
test('loader: no extension means every hook allows everything', () => {
  const ext = require('../extensions.js');
  ext.load('');
  assert.deepEqual(ext.list(), []);
  assert.equal(ext.has('beforeCreateReport'), false);
  assert.equal(ext.refusal('beforeCreateReport', {}), '');
  assert.equal(ext.refusal('beforeGrantEdit', {}), '');
  assert.equal(ext.ssoRefusal({}), '');
  assert.equal(ext.hidePoweredByAllowed(), true);
  assert.deepEqual(ext.settingsCards(), []);
  assert.deepEqual(ext.info(), []);
  assert.equal(ext.handleRequest({}, {}, {}), false);
});

test('loader: bad modules are skipped, throwing hooks are ignored, the good one still works', () => {
  const ext = require('../extensions.js');
  const log = []; const orig = console.log; console.log = (...a) => log.push(a.join(' '));
  try {
    ext.load([missing, syntaxErr, notObject, broken, fake].join(','));
    assert.deepEqual(ext.list(), ['broken', 'fake-plan']);
    // The broken extension comes first and throws on every hook; the fake one still answers.
    assert.match(ext.refusal('beforeCreateReport', { id: 'nope-1', reports: [], source: 'external' }), /^Plan limit: 0 reports/);
    assert.equal(ext.refusal('beforeCreateReport', { id: 'fine', reports: [] }), '');
    assert.match(ext.ssoRefusal({}), /not included/);
    assert.equal(ext.hidePoweredByAllowed(), false);
    assert.equal(ext.settingsCards().length, 1);
    assert.equal(ext.info()[0].edition, 'Fake Edition');
    const res = { headersSent: false, writableEnded: false, writeHead() { this.headersSent = true; }, end() { this.writableEnded = true; } };
    assert.equal(ext.handleRequest({ url: '/other' }, res, {}), false);
    assert.equal(ext.handleRequest({ url: '/_ext/ping' }, res, {}), true);
  } finally { console.log = orig; ext.load(''); }
  assert.equal(log.filter((l) => /could not load/.test(l)).length, 3, log.join('\n'));
  assert.equal(log.filter((l) => /broken\.beforeCreateReport threw/.test(l)).length, 1, 'a throwing hook is logged once');
});

test('the powered-by switch: works freely with no extension, is vetoed by an extension that says no', () => {
  const ext = require('../extensions.js');
  const bm = require('../system/brandmark.js');
  process.env.DIXI_POWERED_BY = 'off';
  const orig = console.log; console.log = () => {};
  try {
    ext.load('');
    assert.equal(bm.on(), false);
    ext.load(fake);
    assert.equal(bm.on(), true);
  } finally { console.log = orig; delete process.env.DIXI_POWERED_BY; ext.load(''); }
});

// ── A real server ─────────────────────────────────────────────────────────────────────────────────────────
const { freePort } = require('./lib/port.js');
/** Start Dixi with the given DIXI_EXTENSIONS; returns helpers and a stop(). */
async function start(extensions) {
  const work = fs.mkdtempSync(path.join(tmp, 'work-'));
  const port = await freePort();
  const env = Object.assign({}, process.env, {
    PORT: String(port), DIXI_BIND: '127.0.0.1', WORK_DIR: work, DATA_DIR: path.join(work, '_data'),
    DIXI_PROXY_SECRET: SECRET, ADMIN_EMAILS: ADMIN, DIXI_SECRET_KEY: 'k'.repeat(44), NODE_ENV: 'test',
  });
  if (extensions) env.DIXI_EXTENSIONS = extensions; else delete env.DIXI_EXTENSIONS;
  const child = spawn(process.execPath, ['-r', './dixi-auth.js', 'server.js'], { cwd: APP, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let logs = '';
  child.stdout.on('data', (b) => { logs += b; });
  child.stderr.on('data', (b) => { logs += b; });
  let up = false;
  for (let i = 0; i < 600 && !up; i++) {
    try { up = (await fetch(`http://127.0.0.1:${port}/healthz`)).ok; } catch (e) { /* not up yet */ }
    if (!up) { if (child.exitCode !== null) break; await new Promise((r) => setTimeout(r, 100)); }
  }
  if (!up) { child.kill(); throw new Error('Dixi did not start:\n' + logs.slice(-3000)); }
  async function call(p, { as = ADMIN, method = 'GET', body, headers = {} } = {}) {
    const h = Object.assign({ 'x-dixi-proxy-secret': SECRET }, as ? { 'x-remote-user': as } : {}, headers);
    if (body !== undefined) h['content-type'] = 'application/json';
    const r = await fetch(`http://127.0.0.1:${port}${p}`, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body), redirect: 'manual' });
    const text = await r.text();
    let json = null; try { json = JSON.parse(text); } catch (e) { /* not JSON */ }
    return { status: r.status, text, json };
  }
  const post = (p, body, as) => call(p, { method: 'POST', body, as });
  return { call, post, logs: () => logs, stop: () => { child.kill(); try { fs.rmSync(work, { recursive: true, force: true }); } catch (e) { /* ignore */ } } };
}
const OWNER = { kieu: 'nguoi', id: ADMIN, vai: 'chu', den: '' };
async function setAccess(s, id, rows) {
  const r = await s.call('/_cockpit');
  const rep = r.json.reports.find((x) => x.id === id);
  return s.post('/_grants', { id, ds: rows, v: rep.quyenV, xacNhanToi: true });
}

test('no extension: reports and sharing work as before, nothing extra on the Settings page', async () => {
  const s = await start('');
  try {
    assert.equal((await s.post('/_external', { id: 'nope-a', title: 'A' })).status, 200);
    assert.equal((await setAccess(s, 'nope-a', [OWNER, { kieu: 'nguoi', id: BLOCKED, vai: 'sua', den: '' }])).status, 200);
    const c = await s.call('/_cockpit');
    assert.deepEqual(c.json.env.ext, { cards: [], info: [] });
    assert.equal((await s.call('/_ext/ping')).status, 404);
    assert.equal((await s.call('/', { headers: { 'x-dixi-signin': 'sso' } })).status !== 402, true, 'SSO must be allowed by default');
    assert.doesNotMatch(s.logs(), /\[extensions\]/);
  } finally { s.stop(); }
});

test('an extension that refuses gets HTTP 402 on report creation and on edit grants', async () => {
  const s = await start(fake);
  try {
    assert.match(s.logs(), /\[extensions\] loaded fake-plan/);
    const a = await s.post('/_external', { id: 'nope-b', title: 'B' });
    assert.equal(a.status, 402, a.text);
    assert.match(a.json.error, /^Plan limit: 0 reports in use \(external\)/);
    assert.equal((await s.call('/_cockpit')).json.reports.find((x) => x.id === 'nope-b'), undefined, 'a refused report must not exist');
    assert.equal((await s.post('/_external', { id: 'fine-b', title: 'B' })).status, 200);
    // The context counts published reports, so the next refusal sees one.
    assert.match((await s.post('/_external', { id: 'nope-c', title: 'C' })).json.error, /1 reports in use/);
    // Edit rights: a named person is refused, a viewer is fine, an edit grant for an email-domain rule is refused.
    assert.equal((await setAccess(s, 'fine-b', [OWNER, { kieu: 'nguoi', id: BLOCKED, vai: 'sua', den: '' }])).status, 402);
    assert.equal((await setAccess(s, 'fine-b', [OWNER, { kieu: 'nguoi', id: BLOCKED, vai: 'xem', den: '' }])).status, 200);
    assert.equal((await setAccess(s, 'fine-b', [OWNER, { kieu: 'nguoi', id: OK_USER, vai: 'sua', den: '' }])).status, 200);
    const o = await s.post('/_owner', { id: 'fine-b', email: BLOCKED });
    assert.equal(o.status, 402, o.text);
    // Access → Give access asks the same question, and a refusal leaves the report as it was.
    const give = (role) => s.post('/_people_give', { emails: BLOCKED, reports: ['fine-b'], role });
    const has = async () => (await s.call('/_access_history')).json.rows.some((x) => x.text.includes(BLOCKED) && /access as Editor/.test(x.text));
    const opens = async () => (await s.call('/_cockpit', { as: BLOCKED })).json.reports.find((x) => x.id === 'fine-b');
    const g = await give('sua'); assert.equal(g.status, 402, g.text);
    assert.equal(await opens(), undefined, 'nothing was saved'); assert.equal(await has(), false);
    const v = await give('xem'); assert.equal(v.status, 200, v.text);
    assert.ok(await opens(), 'a viewer is fine');
    // Settings: the extension's card and About lines reach the admin, and only the admin.
    const c = await s.call('/_cockpit');
    assert.deepEqual(c.json.env.ext.cards, [{ id: 'license', title: 'License', html: '<p>Fake plan</p>' }]);
    assert.equal(c.json.env.ext.info[0].edition, 'Fake Edition');
    assert.equal((await s.call('/_cockpit', { as: OK_USER })).json.env.ext, undefined);
    // onRequest answers signed-in people only; allowSso → 402 for the SSO sign-in mode, not for /healthz.
    assert.equal((await s.call('/_ext/ping')).text, 'pong');
    assert.equal((await s.call('/_ext/ping', { as: null })).status, 401, 'onRequest must not run before sign-in');
    const sso = await s.call('/', { headers: { 'x-dixi-signin': 'sso' } });
    assert.equal(sso.status, 402);
    assert.match(sso.text, /Single sign-on is not included/);
  } finally { s.stop(); }
});

test('a broken extension does not crash the server', async () => {
  const s = await start([missing, syntaxErr, notObject, broken].join(','));
  try {
    assert.match(s.logs(), /could not load/);
    assert.equal((await s.post('/_external', { id: 'nope-d', title: 'D' })).status, 200);
    assert.equal((await setAccess(s, 'nope-d', [OWNER, { kieu: 'nguoi', id: BLOCKED, vai: 'sua', den: '' }])).status, 200);
    assert.equal((await s.post('/_owner', { id: 'nope-d', email: OK_USER })).status, 200);
    const c = await s.call('/_cockpit');
    assert.equal(c.status, 200);
    assert.deepEqual(c.json.env.ext, { cards: [], info: [] });
    assert.equal((await s.call('/', { headers: { 'x-dixi-signin': 'sso' } })).status !== 402, true);
    assert.equal((await s.call('/healthz')).status, 200);
    assert.match(s.logs(), /broken\.onRequest threw: boom/);
  } finally { s.stop(); }
});
