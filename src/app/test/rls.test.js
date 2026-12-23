// Row-level security of reports (rls.js) through the real server: each person gets a file with only their rows, and no
// package, preview, rollback or share link opens more than that unless the report owner says so.
//
//   cd app && node --test test/rls.test.js
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');

const APP = path.join(__dirname, '..');
const SECRET = 'test-proxy-secret-rls-' + process.pid;
const ADMIN = 'admin@example.com', EDITOR = 'editor@example.com', NORTH = 'north@example.com', NOBODY = 'nobody@example.com';
const ID = 'scoped';
let PORT = 0, child = null, work = '', logs = '';

const { freePort } = require('./lib/port.js');
async function call(pathname, { as = ADMIN, method = 'GET', body, raw } = {}) {
  const headers = { 'x-dixi-proxy-secret': SECRET, 'x-remote-user': as };
  if (body !== undefined) headers['content-type'] = 'application/json';
  const r = await fetch(`http://127.0.0.1:${PORT}${pathname}`, { method, headers, body: raw || (body === undefined ? undefined : JSON.stringify(body)), redirect: 'manual' });
  const text = await r.text();
  let json = null; try { json = JSON.parse(text); } catch (e) { /* not JSON */ }
  return { status: r.status, text, json };
}
const post = (p, body, as) => call(p, { method: 'POST', body, as });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const S = (name) => ({ name, type: 'STRING' }), N = (name) => ({ name, type: 'NUMBER' });
async function fill(code, csv) {
  const c = await post('/_datasets/check', { code, fileName: code + '.csv', b64: Buffer.from(csv).toString('base64') });
  assert.equal(c.json && c.json.ok, true, c.text);
  assert.equal((await post('/_datasets/commit', { token: c.json.token })).status, 200);
}
async function table(code, columns, csv) {
  const s = await post('/_datasets/save', { isNew: true, code, name: code, mode: 'replace', columns });
  assert.equal(s.status, 200, s.text);
  await fill(code, csv);
}
const PAGE = '<!doctype html><html><head><title>t</title></head><body><script>async function ingestInlineGz(list) { document.title = String(list.length); }</script></body></html>';
const RLS = { dimension: 'region', datasets: { sales: 'region' }, public: ['notes'] };
function pkg(rls, direct) {
  return { note: 'a package for the tests', title: 'Sales by region', files: [
    { path: 'spec.json', content: JSON.stringify(Object.assign({ title: 'Sales by region', builder: 'builder/report.html', queries: [
      Object.assign({ label: 'sales', connection: 'dixi', file: 'queries/sales.sql' }, direct ? { mode: 'direct', ttl: 10 } : {}),
      { label: 'notes', connection: 'dixi', file: 'queries/notes.sql' }] }, rls ? { rls } : {})) },
    { path: 'queries/sales.sql', content: 'SELECT region, mark, revenue FROM sales' },
    { path: 'queries/notes.sql', content: 'SELECT txt FROM notes' },
    { path: 'builder/report.html', content: PAGE }] };
}
async function upload(id, p) {
  const raw = Buffer.from(JSON.stringify(p)), gz = zlib.gzipSync(raw);
  const r = await call(`/_upload_pkg?id=${id}&seq=1&total=1&sha256=${crypto.createHash('sha256').update(raw).digest('hex')}`, { method: 'POST', raw: gz });
  assert.equal(r.status, 200, r.text);
  let ph = '';
  for (let i = 0; i < 300 && !['san-sang', 'loi'].includes(ph); i++) { await sleep(150); ph = ((await call('/_status')).json[id + '-preview'] || {}).phase || ''; }
  assert.equal(ph, 'san-sang', 'the preview did not build:\n' + logs.slice(-3000));
  return r.json;
}
/** Which of these words are in the data embedded in the file this person gets. */
async function sees(as, { id = ID, words = ['n-mark', 'so-mark', 'x-mark', 'hello'], q = '?frame=1', url } = {}) {
  const r = await call(url || `/r/${id}${q}`, { as });
  if (r.status !== 200) return r.status;
  const all = [...r.text.matchAll(/H4sI[A-Za-z0-9+/=]+/g)].map((m) => { try { return zlib.gunzipSync(Buffer.from(m[0], 'base64')).toString(); } catch (e) { return ''; } }).join(' ') + r.text;
  return words.filter((w) => all.includes(w));
}
const rules = (v, as) => post('/_rls', Object.assign({ id: ID }, v), as);
const NORTH_ONLY = { rules: [{ kieu: 'nguoi', id: NORTH, values: ['North'] }] };
const publish = (b, as) => post('/_pkg_activate', Object.assign({ id: ID }, b), as);
async function share(id) {
  const c = (await call('/_cockpit')).json.reports.find((x) => x.id === id);
  const g = (e, role) => ({ kieu: 'nguoi', id: e, vai: role, den: '' });
  const r = await post('/_grants', { id, ds: c.quyen.concat([g(NORTH, 'xem'), g(NOBODY, 'xem'), g(EDITOR, 'sua')]), v: c.quyenV });
  assert.equal(r.status, 200, r.text);
}

test.before(async () => {
  work = fs.mkdtempSync(path.join(os.tmpdir(), 'dixi-rls-'));
  PORT = await freePort();
  const env = Object.assign({}, process.env, {
    PORT: String(PORT), DIXI_BIND: '127.0.0.1', WORK_DIR: work, DATA_DIR: path.join(work, '_data'), DIXI_EDITOR_PACKAGES: '1',
    DIXI_PROXY_SECRET: SECRET, ADMIN_EMAILS: ADMIN, DIXI_SECRET_KEY: 'k'.repeat(44), NODE_ENV: 'test',
  });
  child = spawn(process.execPath, ['-r', './dixi-auth.js', 'server.js'], { cwd: APP, env, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.on('data', (b) => { logs += b; }); child.stderr.on('data', (b) => { logs += b; });
  for (let i = 0; i < 600; i++) {
    try { const r = await fetch(`http://127.0.0.1:${PORT}/healthz`); if (r.ok) break; } catch (e) { /* not up yet */ }
    if (child.exitCode !== null) throw new Error('Dixi did not start:\n' + logs.slice(-3000));
    await sleep(100);
  }
  await table('sales', [S('region'), S('mark'), N('revenue')], 'region,mark,revenue\nNorth,n-mark,1\nSouth,so-mark,2\n,x-mark,3\n');
  await table('notes', [S('txt')], 'txt\nhello\n');
  await upload(ID, pkg(RLS));
  assert.equal((await publish()).status, 200);
  await share(ID);
});
test.after(() => { if (child) child.kill(); try { fs.rmSync(work, { recursive: true, force: true }); } catch (e) { /* ignore */ } });

test('each person gets only their rows; no rule = no rows; «as» shows the same file', async () => {
  assert.deepEqual(await sees(ADMIN), ['n-mark', 'so-mark', 'x-mark', 'hello']);
  assert.deepEqual(await sees(NORTH), ['hello'], 'no rule yet: public data only');
  assert.equal((await rules(NORTH_ONLY)).status, 200);
  assert.deepEqual(await sees(NORTH), ['n-mark', 'hello']);
  assert.deepEqual(await sees(NOBODY), ['hello']);
  assert.deepEqual(await sees(EDITOR), ['hello'], 'an editor is limited too');
  assert.deepEqual(await sees(ADMIN, { q: `?frame=1&as=${NORTH}` }), ['n-mark', 'hello']);
  assert.equal(await sees(NORTH, { q: `?frame=1&as=${ADMIN}` }), 403);
  assert.equal((await rules({ rules: [] }, EDITOR)).status, 403, 'only an owner changes the rules');
});

test('a package that forgets its «rls» block: preview closed, Publish stopped, only an owner can go on', async () => {
  const up = await upload(ID, pkg(null));
  assert.match(up.rls_warning, /no "rls" block/);
  assert.equal(await sees(NORTH, { id: ID + '-preview' }), 403, 'the preview must not show every row either');
  const plan = await call('/_publish_plan?id=' + ID);
  assert.equal(plan.json.rls.off, true); assert.equal(plan.json.mayOpen, true);
  const no = await publish();
  assert.equal(no.status, 409); assert.match(no.json.error, /everyone who can open the report would see all rows/);
  assert.equal((await call('/_publish_plan?id=' + ID, { as: EDITOR })).json.mayOpen, false);
  assert.equal((await publish({ rlsOk: true }, EDITOR)).status, 403, 'an editor cannot switch it off');
  assert.deepEqual(await sees(NORTH), ['n-mark', 'hello'], 'the published report is untouched');
});

test('a package that makes limited rows public is stopped the same way', async () => {
  await upload(ID, pkg({ dimension: 'region', datasets: { notes: 'txt' }, public: ['sales'] }));
  assert.equal(await sees(NORTH, { id: ID + '-preview' }), 403);
  const no = await publish();
  assert.equal(no.status, 409); assert.deepEqual(no.json.rls.opened, ['sales']);
  // The same declaration as today: nothing to confirm, the rules stay.
  await upload(ID, pkg(RLS));
  assert.deepEqual(await sees(NORTH, { id: ID + '-preview' }), ['n-mark', 'hello']);
  assert.equal((await publish()).status, 200);
  assert.deepEqual(await sees(NORTH), ['n-mark', 'hello']);
});

test('going back to an old version without row-level security asks too', async () => {
  assert.match((await post('/_version_activate', { id: ID, v: 'v2', rlsOk: true })).json.error, /never published/);      // v2 = the package of the second test
  await upload('back', pkg(null)); assert.equal((await publish({ id: 'back' })).status, 200);
  await upload('back', pkg(RLS)); assert.equal((await publish({ id: 'back' })).status, 200);
  await share('back');
  const v = (await call('/_version_plan?id=back&v=v1')).json;
  assert.equal(v.rls.off, true);
  assert.equal((await post('/_version_activate', { id: 'back', v: 'v1' })).status, 409);
  assert.equal((await post('/_version_activate', { id: 'back', v: 'v1', rlsOk: true }, EDITOR)).status, 403);
  assert.equal((await call('/_version_plan?id=' + ID + '&v=v1')).json.rls, null);
  assert.equal((await post('/_version_activate', { id: ID, v: 'v1' })).status, 200);
  assert.deepEqual(await sees(NORTH), ['n-mark', 'hello']);
});

test('direct queries refresh for people with a limited scope', async () => {
  await upload(ID, pkg(RLS, true));
  assert.equal((await publish()).status, 200);
  await fill('sales', 'region,mark,revenue\nNorth,n-new,1\nSouth,s-new,2\n');
  await sleep(10500);                                                        // older than its ttl
  const words = ['n-new', 's-new', 'n-mark'];
  let got = []; for (let i = 0; i < 20; i++) { got = await sees(NORTH, { words }); if (got.includes('n-new')) break; await sleep(500); }
  assert.deepEqual(got, ['n-new'], logs.slice(-1500));
  assert.deepEqual(await sees(ADMIN, { words }), ['n-new', 's-new']);
  assert.doesNotMatch(logs, /live refresh failed/);
});

test('the owner says yes: rules go, everyone sees all rows, a link made for one region closes', async () => {
  const mk = await post('/_shares', { report: ID, days: 2, scope: ['North'] });
  assert.equal(mk.status, 200, mk.text);
  const link = '/' + mk.json.path;
  const words = ['n-new', 's-new'];
  assert.deepEqual(await sees('', { url: link, words }), ['n-new']);
  await upload(ID, pkg(null));
  assert.equal((await publish({ rlsOk: true })).status, 200);
  assert.deepEqual(await sees(NORTH, { words }), words);
  assert.equal((await call('/_rls?id=' + ID)).json.rules.length, 0);
  assert.equal(await sees('', { url: link, words }), 403);
});

test('rules without a package that declares them (an older installation): closed, and the owner can switch off', async () => {
  assert.equal((await rules(NORTH_ONLY)).status, 200);
  const d = (await call('/_rls?id=' + ID)).json;
  assert.equal(d.on, false); assert.equal(d.locked, true);
  assert.equal(await sees(NORTH), 403, 'never the full file');
  assert.deepEqual(await sees(ADMIN, { words: ['s-new'] }), ['s-new']);
  assert.equal((await rules({ off: true }, EDITOR)).status, 403);
  assert.equal((await rules({ off: true })).status, 200);
  assert.deepEqual(await sees(NORTH, { words: ['s-new'] }), ['s-new']);
});
