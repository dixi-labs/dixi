'use strict';
// The versions of a report: only what somebody published can be used again without a review, and the version in use is never lost.
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const crypto = require('node:crypto'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), zlib = require('node:zlib');
const { freePort } = require('./lib/port.js');
const APP = path.join(__dirname, '..'), SECRET = 's' + process.pid, ADMIN = 'admin@example.com', EDITOR = 'editor@example.com';
let PORT, child, work, logs = '';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function call(p, { as = ADMIN, method = 'GET', body, raw } = {}) {
  const r = await fetch(`http://127.0.0.1:${PORT}${p}`, { method, body: raw || (body === undefined ? undefined : JSON.stringify(body)),
    headers: Object.assign({ 'x-dixi-proxy-secret': SECRET, 'x-remote-user': as }, body === undefined ? {} : { 'content-type': 'application/json' }) });
  const text = await r.text(); let json = null; try { json = JSON.parse(text); } catch { /* not JSON */ }
  return { status: r.status, text, json };
}
const post = (p, body, as) => call(p, { method: 'POST', body, as });
const ok = (r) => { assert.equal(r.status, 200, r.text.slice(0, 500)); return r.json; };
const pkg = (k) => ({ title: 'Sales', note: 'a package for the tests', files: [
  { path: 'spec.json', content: JSON.stringify({ title: 'Sales', builder: 'builder/report.html', queries: [{ label: 'main', connection: 'dixi', file: 'queries/main.sql' }] }) },
  { path: 'queries/main.sql', content: `SELECT month, SUM(amount) * ${k} AS amount FROM sales GROUP BY month` },
  { path: 'builder/report.html', content: '<!doctype html><html><head><title>t</title></head><body><script>\nasync function ingestInlineGz(list) { document.title = String(list.length); }\n</script></body></html>' }] });
async function upload(k) {
  const raw = Buffer.from(JSON.stringify(pkg(k)));
  return ok(await call(`/_upload_pkg?id=sales&seq=1&total=1&sha256=${crypto.createHash('sha256').update(raw).digest('hex')}`, { method: 'POST', raw: zlib.gzipSync(raw) }));
}
async function phase(id) {
  let ph = ''; for (let i = 0; i < 600 && !['san-sang', 'loi'].includes(ph); i++) { await sleep(50); ph = ((await call('/_status')).json[id] || {}).phase || ''; }
  assert.equal(ph, 'san-sang', logs.slice(-1500));
}
const draft = async (k) => { const r = await upload(k); await phase('sales-preview'); return r.version; };
const publish = async (as) => post('/_pkg_activate', { id: 'sales', periodOk: true }, as);
const report = async (id = 'sales', as) => (await call('/_cockpit', { as })).json.reports.find((x) => x.id === id);
const october = async () => ok(await call('/_reportsources/rows?id=sales&dataset=main')).sets[0].rows.find((r) => String(r[0]).startsWith('2026-10'))[1];
async function refresh() { ok(await post('/_rebuild?id=sales', { overwrite: true })); await sleep(300); await phase('sales'); }
const use = (v, as, more) => post('/_version_activate', Object.assign({ id: 'sales', v }, more), as);
async function start() {
  PORT = await freePort();
  child = spawn(process.execPath, ['-r', './dixi-auth.js', 'server.js'], { cwd: APP, stdio: ['ignore', 'pipe', 'pipe'],
    env: Object.assign({}, process.env, { PORT: String(PORT), DIXI_BIND: '127.0.0.1', WORK_DIR: work, DATA_DIR: path.join(work, '_data'), DIXI_PROXY_SECRET: SECRET, ADMIN_EMAILS: ADMIN,
      DIXI_SECRET_KEY: 'k'.repeat(44), NODE_ENV: 'test' }) });
  child.stdout.on('data', (b) => { logs += b; }); child.stderr.on('data', (b) => { logs += b; });
  for (let i = 0; i < 600; i++) { try { if ((await call('/_cockpit')).status === 200) return; } catch { /* not up yet */ } await sleep(100); }
  throw new Error('Dixi did not start:\n' + logs.slice(-3000));
}
const stop = async () => { const gone = new Promise((r) => child.once('exit', r)); child.kill(); await gone; };

test.before(async () => {
  work = fs.mkdtempSync(path.join(os.tmpdir(), 'dixi-versions-'));
  await start();
  ok(await post('/_datasets/save', { isNew: true, code: 'sales', name: 'sales', mode: 'replace', columns: [{ name: 'month', type: 'DATE' }, { name: 'amount', type: 'NUMBER' }] }));
  const c = ok(await post('/_datasets/check', { code: 'sales', fileName: 'a.csv', b64: Buffer.from('month,amount\n2026-10-01,10\n2026-11-01,20\n').toString('base64') }));
  ok(await post('/_datasets/commit', { token: c.token }));
  await draft(1); ok(await publish()); await phase('sales');
  const r = await report();
  ok(await post('/_grants', { id: 'sales', ds: r.quyen.concat([{ kieu: 'nguoi', id: EDITOR, vai: 'sua', den: '' }]), v: r.quyenV }));
});
test.after(() => { if (child) child.kill('SIGKILL'); try { fs.rmSync(work, { recursive: true, force: true }); } catch { /* ignore */ } });

test('an editor cannot put a version in use that nobody published; going back to a published one works', async () => {
  await draft(2);
  assert.equal((await publish(EDITOR)).status, 403);
  const no = await use('v2', EDITOR);
  assert.equal(no.status, 409); assert.match(no.json.error, /v2 was never published/);
  assert.equal((await use('v2', ADMIN, { unknownOk: true })).status, 409, 'an admin publishes it like any draft');
  assert.deepEqual((await report()).versions.items.map((x) => [x.v, x.used]), [['src', 'published'], ['v2', 'never'], ['v1', 'published']]);
  ok(await publish()); await phase('sales');
  assert.equal(await october(), 20);
  ok(await use('v1', EDITOR)); await refresh(); assert.equal(await october(), 10);
  ok(await use('v2', EDITOR)); await refresh(); assert.equal(await october(), 20);
});

test('a version that was never published can be opened as a draft, by an admin', async () => {
  await draft(3); const v4 = await draft(4);
  assert.equal((await post('/_version_draft', { id: 'sales', v: 'v3' }, EDITOR)).status, 403);
  ok(await post('/_version_draft', { id: 'sales', v: 'v3' })); await phase('sales-preview');
  assert.equal((await report('sales-preview')).draftV, 'v3');
  assert.equal((await use(v4)).status, 409, 'the draft it replaced is still not published');
  ok(await publish()); await phase('sales');
  assert.equal(await october(), 30); assert.equal((await report()).versions.active, 'v3');
  ok(await use('v2')); await refresh();
});

test('25 drafts later a refresh still runs the version in use', async () => {
  // 24 of them are written into the book the way registerVersion leaves them (building each one takes two seconds); the 25th is sent.
  await stop();
  const f = path.join(work, '_data', 'versions.json'), b = JSON.parse(fs.readFileSync(f, 'utf8')), dir = path.join(work, '_data', 'pkg', 'sales');
  for (let n = 5; n < 29; n++) { fs.cpSync(path.join(dir, 'v4'), path.join(dir, `v${n}`), { recursive: true }); b.sales.items.unshift(Object.assign({}, b.sales.items.find((x) => x.v === 'v4'), { v: `v${n}`, dir: path.join(dir, `v${n}`) })); }
  fs.writeFileSync(f, JSON.stringify(b));
  await start();
  assert.equal(await draft(9), 'v29');
  const v = (await report()).versions, names = v.items.map((x) => x.v);
  assert.equal(v.active, 'v2'); assert.equal(names.length, 21, 'the built-in line and 20 versions');
  ['v1', 'v2', 'v3', 'v29'].forEach((x) => assert.ok(names.includes(x), `${x} is kept`));
  await refresh(); assert.equal(await october(), 20);
});

test('books from before: who published is unknown, and a version in use that had been dropped comes back', async () => {
  await stop();
  const f = path.join(work, '_data', 'versions.json'), b = JSON.parse(fs.readFileSync(f, 'utf8'));
  b.sales.items.forEach((x) => delete x.pub); b.sales.items = b.sales.items.filter((x) => x.v !== 'v2');
  fs.writeFileSync(f, JSON.stringify(b));
  await start();
  const by = Object.fromEntries((await report()).versions.items.map((x) => [x.v, x.used]));
  assert.deepEqual([by.v2, by.v1, by.v29, by.v28], ['published', 'unknown', 'never', 'unknown']);
  assert.equal((await use('v1', EDITOR)).status, 403);
  assert.equal((await use('v1')).json.unknown, true);
  await refresh(); assert.equal(await october(), 20);
  ok(await use('v1', ADMIN, { unknownOk: true })); await refresh(); assert.equal(await october(), 10);
  ok(await use('v2', EDITOR));                                                  // it was in use, so it counts as published
  await refresh(); assert.equal(await october(), 20);
});

test('the package in use is gone: the refresh fails, readers keep the last numbers, Health says so', async () => {
  fs.rmSync(path.join(work, '_data', 'pkg', 'sales', 'v2'), { recursive: true, force: true });
  await refresh();                                                              // «ready» with an error: the last numbers are still served
  assert.match((await report()).error, /version v2, which is in use, is not available/);
  assert.equal((await call('/r/sales?frame=1')).status, 200);
  const page = (await call('/r/sales?frame=1')).text, inside = [...page.matchAll(/H4sI[A-Za-z0-9+/=]+/g)].map((m) => zlib.gunzipSync(Buffer.from(m[0], 'base64')).toString()).join(' ');
  assert.match(inside, /\b20\b/); assert.match(inside, /\b40\b/);
  const h = ok(await call('/_health/board'));
  assert.ok(h.issues.some((i) => i.key === 'report:sales:package'), JSON.stringify(h.issues).slice(0, 400));
});
