// Row-level security and letters with accents: «Miền Bắc» written with one character per letter (NFC) and with separate marks (NFD)
// looks the same, so it has to open the same rows, in a report, in Explore, through a link and through the levels. And nothing else
// may be joined: a value that looks different stays different.
//
//   cd app && node --test test/scope-accents.test.js
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), zlib = require('node:zlib');
const { freePort } = require('./lib/port.js');
const { same, sameAll, writings } = require('../lib/samevalue.js');

const APP = path.join(__dirname, '..'), SECRET = 'test-proxy-secret-accents-' + process.pid;
const ADMIN = 'admin@example.com', ANA = 'ana@example.com', BEN = 'ben@example.com', LEO = 'leo@example.com', MIA = 'mia@example.com', OLD = 'old@example.com';
const one = (s) => s.normalize('NFC'), two = (s) => s.normalize('NFD');
const BAC = 'Miền Bắc', NAM = 'Miền Nam', CAFE = 'Café Königsplatz';
let PORT = 0, child = null, work = '', logs = '';

async function call(p, { as = ADMIN, method = 'GET', body, raw } = {}) {
  const headers = as ? { 'x-dixi-proxy-secret': SECRET, 'x-remote-user': as } : {};
  if (body !== undefined) headers['content-type'] = 'application/json';
  const r = await fetch(`http://127.0.0.1:${PORT}${p}`, { method, headers, body: raw || (body === undefined ? undefined : JSON.stringify(body)), redirect: 'manual' }), text = await r.text();
  let json = null; try { json = JSON.parse(text); } catch (e) { /* a page */ }
  return { status: r.status, text, json };
}
const post = (p, body, as) => call(p, { method: 'POST', body, as }), sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function ok(p) { const r = await p; assert.equal(r.status, 200, r.text.slice(0, 600)); return r.json; }
async function table(code, csv) {
  const cols = csv.split('\n')[0].split(',');
  await ok(post('/_datasets/save', { isNew: true, code, name: code, mode: 'replace', columns: cols.map((name) => ({ name, type: 'STRING' })) }));
  const c = await ok(post('/_datasets/check', { code, fileName: code + '.csv', b64: Buffer.from(csv).toString('base64') })); assert.equal(c.ok, true, JSON.stringify(c)); await ok(post('/_datasets/commit', { token: c.token }));
}
const PAGE = '<!doctype html><html><head><title>t</title></head><body><script>async function ingestInlineGz(list) { document.title = String(list.length); }</script></body></html>';
async function report(id, rls) {
  const p = { note: 'for the tests', title: 'T', files: [{ path: 'spec.json', content: JSON.stringify({ title: 'T', builder: 'builder/report.html', queries: [{ label: 'sales', connection: 'dixi', file: 'queries/sales.sql' }], rls }) },
    { path: 'builder/report.html', content: PAGE }, { path: 'queries/sales.sql', content: 'SELECT region, store, mark FROM sales' }] };
  const raw = Buffer.from(JSON.stringify(p));
  await ok(call(`/_upload_pkg?id=${id}&seq=1&total=1&sha256=${crypto.createHash('sha256').update(raw).digest('hex')}`, { method: 'POST', raw: zlib.gzipSync(raw) }));
  let ph = ''; for (let i = 0; i < 300 && !['san-sang', 'loi'].includes(ph); i++) { await sleep(120); ph = ((await call('/_status')).json[id + '-preview'] || {}).phase || ''; }
  assert.equal(ph, 'san-sang', logs.slice(-2500)); await ok(post('/_pkg_activate', { id }));
  const c = (await call('/_cockpit')).json.reports.find((x) => x.id === id);
  await ok(post('/_grants', { id, ds: c.quyen.concat([ANA, BEN, LEO, MIA, OLD].map((e) => ({ kieu: 'nguoi', id: e, vai: 'xem', den: '' }))), v: c.quyenV }));
}
async function sees(as, id, url) {
  const r = await call(url || `/r/${id}?frame=1`, { as }); if (r.status !== 200) return r.status;
  const t = [...r.text.matchAll(/H4sI[A-Za-z0-9+/=]+/g)].map((m) => { try { return zlib.gunzipSync(Buffer.from(m[0], 'base64')).toString(); } catch (e) { return ''; } }).join(' ');
  return [...new Set(t.match(/m#[a-z0-9-]+/g) || [])].sort().join(' ');
}
const give = (who, dimension, value) => ok(post('/_scopes/add', { who, dimension, values: [value] }));

function start() {
  const env = Object.assign({}, process.env, { PORT: String(PORT), DIXI_BIND: '127.0.0.1', WORK_DIR: work, DATA_DIR: path.join(work, '_data'), DIXI_PROXY_SECRET: SECRET, ADMIN_EMAILS: ADMIN,
    DIXI_EMAIL_DOMAINS: 'example.com', DIXI_SECRET_KEY: 'k'.repeat(44), NODE_ENV: 'test', DIXI_PUBLIC_URL: '' });
  child = spawn(process.execPath, ['-r', './dixi-auth.js', 'server.js'], { cwd: APP, env, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.on('data', (b) => { logs += b; }); child.stderr.on('data', (b) => { logs += b; });
}
async function up() {
  start();
  for (let i = 0; i < 600; i++) { try { if ((await fetch(`http://127.0.0.1:${PORT}/healthz`)).ok) return; } catch (e) { /* not up yet */ } if (child.exitCode !== null) throw new Error('Dixi did not start:\n' + logs.slice(-3000)); await sleep(100); }
}
async function down() { const gone = new Promise((r) => child.once('exit', r)); child.kill(); await gone; }

test.before(async () => {
  work = fs.mkdtempSync(path.join(os.tmpdir(), 'dixi-accents-')); PORT = await freePort(); await up();
  // The same region in both writings, as in a table filled from two sources.
  await table('sales', `region,store,mark\n${two(BAC)},${two(CAFE)},m#north-two\n${one(BAC)},N2,m#north-one\n${two(NAM)},S1,m#south\nmiền bắc,X1,m#lower\nMien Bac,X2,m#plain\n`);
  await report('regions', { dimension: 'region', datasets: { sales: 'region' } });
  await report('both', { dimensions: ['region', 'store'], datasets: { sales: { region: 'region', store: 'store' } } });
});
test.after(() => { if (child) child.kill(); try { fs.rmSync(work, { recursive: true, force: true }); } catch (e) { /* ignore */ } });

test('two writings are one value; anything a person can tell apart is not', () => {
  assert.notEqual(one(BAC), two(BAC));
  assert.equal(same(one(BAC)), same(two(BAC)));
  assert.deepEqual(sameAll([two(BAC), one(BAC), NAM]), [one(BAC), one(NAM)]);
  for (const other of ['miền bắc', 'Mien Bac', 'Miền Bắc ', 'Miền  Bắc', 'Miền Bác', 'Ｍiền Bắc']) assert.notEqual(same(other), same(BAC), other);
  assert.deepEqual(writings('N1'), ['N1']); assert.deepEqual(writings(7), [7]);
  assert.deepEqual(new Set(writings(one(BAC))), new Set([one(BAC), two(BAC)]));
});

test('a report: the row of a person opens the region in either writing, and only that region', async () => {
  await give(ANA, 'region', one(BAC)); await give(BEN, 'region', two(BAC));
  for (const who of [ANA, BEN]) assert.equal(await sees(who, 'regions'), 'm#north-one m#north-two', who);
  assert.equal(await sees(LEO, 'regions'), '');
  const p = await ok(call('/_scopes/person?who=' + ANA)), r = JSON.stringify(p);
  assert.match(r, /"n":2,"total":5|"total":5,"n":2/, r.slice(0, 1500));
  const list = await ok(call('/_scopes'));
  assert.doesNotMatch(JSON.stringify(list), /"unknown":true/);
});

test('two dimensions, and the rules of one report', async () => {
  await give(ANA, 'store', one(CAFE));
  assert.equal(await sees(ANA, 'both'), 'm#north-two');
  await ok(post('/_rls', { id: 'regions', rules: [{ kieu: 'nguoi', id: LEO, values: [two(NAM), one(NAM)] }] }));
  assert.equal(await sees(LEO, 'regions'), 'm#south');
  assert.deepEqual((await ok(call('/_rls?id=regions'))).rules[0].values, [one(NAM)]);
});

test('levels: stores under a region, the list in the other writing', async () => {
  const c = await ok(post('/_scopes/level/check', { dimension: 'store', parent: 'region', text: `value\tparent\n${two(CAFE)}\t${two(BAC)}\nN2\t${one(BAC)}\nS1\t${two(NAM)}` }));
  assert.ok(c.token, JSON.stringify(c)); assert.equal(c.parents, 2);
  await ok(post('/_scopes/level/commit', { token: c.token }));
  await report('stores', { dimension: 'store', datasets: { sales: 'store' } });
  assert.equal(await sees(BEN, 'stores'), 'm#north-one m#north-two');
});

test('a share link', async () => {
  const r = await ok(post('/_shares', { report: 'regions', days: 7, scope: two(BAC) }));
  assert.equal(await sees(null, '', '/' + r.path.replace(/^\//, '')), 'm#north-one m#north-two');
});

test('Explore: the query asks for both writings, and a hidden filter value stays hidden', () => {
  const sql = require('../query/sql.js'), hide = require('../query/scopevalues.js');
  const model = { source: { kind: 'table', schema: 'main', table: 'sales' }, columns: [{ name: 'region', label: 'Region', type: 'text' }, { name: 'revenue', label: 'Revenue', type: 'number' }], calcs: [], rls: { column: 'region' } };
  const c = sql.compileView('dixi', {}, model, { dims: [{ col: 'region' }], measures: [{ fn: 'count' }] }, { scope: [one(BAC)] }), db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE sales (region TEXT, revenue REAL)');
  for (const r of [one(BAC), two(BAC), two(NAM), 'miền bắc', 'Mien Bac', null]) db.prepare('INSERT INTO sales VALUES (?, 1)').run(r);
  const rows = db.prepare(c.sql).all().map((r) => Object.values(r)[0]);
  assert.deepEqual(new Set(rows), new Set([one(BAC), two(BAC)])); db.close();
  const state = (v) => ({ sh: { filters: [{ f: 'c:region', vals: [v], mode: 'in' }] } }), o = { model, column: 'region', scope: [one(BAC)] };
  assert.equal(hide.strip(state(two(BAC)), o).removed, 0);
  assert.equal(hide.strip(state(two(NAM)), o).removed, 1);
});

test('after an upgrade: old rows, an old list and an old period work without a new refresh', async () => {
  await down();
  const f = path.join(work, '_data', 'rls.sqlite'), db = new DatabaseSync(f);
  db.exec("DELETE FROM meta WHERE k = 'letters'");
  const put = db.prepare("INSERT INTO scope (principal, dimension, dkey, value, report, source, until, by, at) VALUES (?, 'region', 'region', ?, '', 'manual', ?, 'x', 1)");
  put.run(OLD, two(BAC), ''); put.run(MIA, two(NAM), '2099-01-01'); put.run(MIA, one(NAM), '2098-01-01');
  // Café has one parent; Bar has two, one in each writing: which one is right cannot be known.
  const lv = db.prepare("INSERT INTO level (dkey, value, pvalue) VALUES ('store', ?, ?)");
  lv.run(two('Bár'), one(BAC)); lv.run(one('Bár'), one(NAM));
  db.close();
  // A period kept by the version before: its parts carry the names of the data.
  const parts = [];
  (function find(d) { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) find(p); else if (e.name === '_parts.json' && p.includes('regions')) parts.push(p); } })(work);
  assert.ok(parts.length, 'the kept period of «regions»');
  for (const p of parts) { const o = JSON.parse(fs.readFileSync(p, 'utf8')); fs.writeFileSync(p, JSON.stringify(Object.fromEntries(Object.entries(o).map(([k, v]) => [two(k), v])))); }
  (function drop(d) { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (!e.isDirectory()) continue; if (e.name === 'views') fs.rmSync(p, { recursive: true, force: true }); else drop(p); } })(work);
  await up();
  assert.equal(await sees(OLD, 'regions'), 'm#north-one m#north-two');
  assert.equal(await sees(MIA, 'regions'), 'm#south');
  const now = new DatabaseSync(f, { readOnly: true });
  assert.deepEqual(now.prepare('SELECT value, until FROM scope WHERE principal = ?').all(MIA).map((r) => [r.value, r.until]), [[one(NAM), '2099-01-01']]);
  assert.equal(now.prepare("SELECT COUNT(*) AS n FROM level WHERE value LIKE 'B%'").get().n, 0);
  assert.equal(now.prepare("SELECT pvalue FROM level WHERE value = ?").get(one(CAFE)).pvalue, one(BAC));
  now.close();
});
