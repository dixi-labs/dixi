// «Data scopes» (scopes.js): one table of who sees which rows, read by every report and model — filled by hand, from a
// file, from the customer's database. Through the real server.
//
//   cd app && node --test test/scopes.test.js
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
const { DatabaseSync } = require('node:sqlite');

const APP = path.join(__dirname, '..');
const SECRET = 'test-proxy-secret-scopes-' + process.pid;
const ADMIN = 'admin@example.com', EDITOR = 'editor@example.com', ANA = 'ana@example.com', LEO = 'leo@example.com', MIA = 'mia@example.com', OUT = 'partner@acme.test';
let PORT = 0, child = null, work = '', data = '', logs = '';

function freePort() {
  return new Promise((ok, fail) => { const s = net.createServer(); s.unref(); s.on('error', fail); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });
}
async function call(pathname, { as = ADMIN, method = 'GET', body, raw } = {}) {
  const headers = { 'x-dixi-proxy-secret': SECRET, 'x-remote-user': as };
  if (body !== undefined) headers['content-type'] = 'application/json';
  const r = await fetch(`http://127.0.0.1:${PORT}${pathname}`, { method, headers, body: raw || (body === undefined ? undefined : JSON.stringify(body)), redirect: 'manual' });
  const buf = Buffer.from(await r.arrayBuffer()), text = buf.toString('utf8');
  let json = null; try { json = JSON.parse(text); } catch (e) { /* not JSON */ }
  return { status: r.status, text, json, buf };
}
const post = (p, body, as) => call(p, { method: 'POST', body, as });
const sc = (p, body, as) => post('/_scopes' + p, body, as);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function ok(p) { const r = await p; assert.equal(r.status, 200, r.text); return r.json; }
const no = async (p, code, re) => { const r = await p; assert.equal(r.status, code, r.text); assert.match(r.json.error, re); };

const S = (name) => ({ name, type: 'STRING' }), N = (name) => ({ name, type: 'NUMBER' });
async function fill(code, csv) {
  const c = await ok(post('/_datasets/check', { code, fileName: code + '.csv', b64: Buffer.from(csv).toString('base64') }));
  assert.equal(c.ok, true, JSON.stringify(c)); await ok(post('/_datasets/commit', { token: c.token }));
}
async function table(code, columns, csv) { await ok(post('/_datasets/save', { isNew: true, code, name: code, mode: 'replace', columns })); await fill(code, csv); }
const PAGE = '<!doctype html><html><head><title>t</title></head><body><script>async function ingestInlineGz(list) { document.title = String(list.length); }</script></body></html>';
async function report(id, dimension) {
  const pkg = { note: 'for the tests', title: 'Report ' + id, files: [
    { path: 'spec.json', content: JSON.stringify(Object.assign({ title: 'Report ' + id, builder: 'builder/report.html', queries: [{ label: 'sales', connection: 'dixi', file: 'queries/sales.sql' }] }, dimension ? { rls: { dimension, datasets: { sales: 'region' } } } : {})) },
    { path: 'queries/sales.sql', content: 'SELECT region, mark FROM sales' }, { path: 'builder/report.html', content: PAGE }] };
  const raw = Buffer.from(JSON.stringify(pkg));
  const r = await call(`/_upload_pkg?id=${id}&seq=1&total=1&sha256=${crypto.createHash('sha256').update(raw).digest('hex')}`, { method: 'POST', raw: zlib.gzipSync(raw) });
  assert.equal(r.status, 200, r.text);
  let ph = ''; for (let i = 0; i < 300 && !['san-sang', 'loi'].includes(ph); i++) { await sleep(120); ph = ((await call('/_status')).json[id + '-preview'] || {}).phase || ''; }
  assert.equal(ph, 'san-sang', logs.slice(-2000));
  await ok(post('/_pkg_activate', { id }));
  const c = (await call('/_cockpit')).json.reports.find((x) => x.id === id), g = (e, vai) => ({ kieu: 'nguoi', id: e, vai, den: '' });
  await ok(post('/_grants', { id, ds: c.quyen.concat([g(ANA, 'xem'), g(LEO, 'xem'), g(MIA, 'xem'), g(EDITOR, 'sua')]), v: c.quyenV }));
}
async function sees(as, id) {
  const r = await call(`/r/${id}?frame=1`, { as });
  if (r.status !== 200) return r.status;
  const all = [...r.text.matchAll(/H4sI[A-Za-z0-9+/=]+/g)].map((m) => { try { return zlib.gunzipSync(Buffer.from(m[0], 'base64')).toString(); } catch (e) { return ''; } }).join(' ');
  return ['north', 'south', 'central'].filter((w) => all.includes(w + '-row')).join(',');
}
const csv = (t) => ({ fileName: 'scopes.csv', b64: Buffer.from(t).toString('base64') });

test.before(async () => {
  work = fs.mkdtempSync(path.join(os.tmpdir(), 'dixi-scopes-')); data = path.join(work, '_data');
  fs.mkdirSync(data, { recursive: true });
  // An installation from before this table: the rules of a report in rls.json.
  fs.writeFileSync(path.join(data, 'rls.json'), JSON.stringify({ one: { rules: [{ kieu: 'nguoi', id: LEO, values: ['South'] }], by: ADMIN, at: 1 } }));
  PORT = await freePort();
  const env = Object.assign({}, process.env, { PORT: String(PORT), DIXI_BIND: '127.0.0.1', WORK_DIR: work, DATA_DIR: data, DIXI_PROXY_SECRET: SECRET, ADMIN_EMAILS: ADMIN,
    DIXI_EMAIL_DOMAINS: 'example.com', DIXI_SECRET_KEY: 'k'.repeat(44), NODE_ENV: 'test' });
  child = spawn(process.execPath, ['-r', './dixi-auth.js', 'server.js'], { cwd: APP, env, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.on('data', (b) => { logs += b; }); child.stderr.on('data', (b) => { logs += b; });
  for (let i = 0; i < 300; i++) {
    try { const r = await fetch(`http://127.0.0.1:${PORT}/healthz`); if (r.ok) break; } catch (e) { /* not up yet */ }
    if (child.exitCode !== null) throw new Error('Dixi did not start:\n' + logs.slice(-3000));
    await sleep(100);
  }
  await table('sales', [S('region'), S('mark')], 'region,mark\nNorth,north-row\nSouth,south-row\nCentral,central-row\n');
  await table('hr', [S('email'), S('area'), N('active')], `email,area,active\n${ANA},Central,1\n`);
  await report('one', 'region'); await report('two', 'Region'); await report('open', '');
});
test.after(() => { if (child) child.kill(); try { fs.rmSync(work, { recursive: true, force: true }); } catch (e) { /* ignore */ } });

test('the rules of before are moved, and still count for their report only', async () => {
  assert.ok(!fs.existsSync(path.join(data, 'rls.json'))); assert.ok(fs.existsSync(path.join(data, 'rls.json.moved')));
  assert.deepEqual([await sees(LEO, 'one'), await sees(LEO, 'two')], ['south', '']);
  assert.deepEqual((await ok(call('/_rls?id=one'))).rules, [{ kieu: 'nguoi', id: LEO, values: ['South'] }]);
  assert.deepEqual((await ok(call('/_scopes?dimension=region'))).rows.map((r) => [r.who, r.report]), [[LEO, 'one']], 'found by its dimension');
});

test('by hand: one row counts for every report of the dimension, and adds to the report’s own rules', async () => {
  assert.equal(await sees(ANA, 'one'), '');
  await ok(sc('/add', { who: 'Ana@Example.com', dimension: 'REGION', values: ['North'] }));
  assert.deepEqual([await sees(ANA, 'one'), await sees(ANA, 'two')], ['north', 'north'], '«Region» and «region» are one dimension');
  await ok(sc('/add', { who: LEO, dimension: 'region', values: 'North' }));
  assert.equal(await sees(LEO, 'one'), 'north,south'); assert.equal(await sees(LEO, 'two'), 'north');
  // An exception for one report.
  await ok(sc('/add', { who: MIA, report: 'two', values: ['*'], note: 'audit' }));
  assert.deepEqual([await sees(MIA, 'one'), await sees(MIA, 'two')], ['', 'north,south,central']);
  // Saving the Sharing tab of a report touches that report's rows only.
  await ok(post('/_rls', { id: 'one', rules: [{ kieu: 'nguoi', id: LEO, values: ['Central'] }] }));
  assert.equal(await sees(LEO, 'one'), 'north,central');
  const l = await ok(call('/_scopes?full=1'));
  assert.equal(l.total, 4); assert.deepEqual(l.dims.map((d) => [d.key, d.reports]), [['region', 2]]);
  const two = await ok(call('/_rls?id=two'));
  assert.deepEqual([two.shared.rows, two.shared.people, two.without.map((g) => g.id)], [2, 2, [EDITOR]], 'only the editor would open an empty report');
  const why = (await ok(call('/_nhu?email=' + LEO))).reports.find((x) => x.id === 'one').rls.rules;
  assert.ok(why.some((g) => g.shared && g.source === 'manual') && why.some((g) => !g.shared));
  await ok(sc('/remove', { ids: l.rows.filter((x) => x.who === ANA).map((x) => x.id) }));
  assert.equal(await sees(ANA, 'two'), '');
});

test('an end date: required outside the organization, and over means over', async () => {
  await no(sc('/add', { who: OUT, dimension: 'region', values: ['North'] }), 422, /end date is required/);
  await no(sc('/add', { who: OUT, dimension: 'region', values: ['North'], until: '2199-01-01' }), 422, /at most 365 days/);
  await no(sc('/add', { who: ANA, dimension: 'region', values: ['North'], until: '2020-01-01' }), 422, /in the past/);
  const soon = new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 10);
  await ok(sc('/add', { who: ANA, dimension: 'region', values: ['North'], until: soon }));
  assert.equal(await sees(ANA, 'one'), 'north');
  const d = new DatabaseSync(path.join(data, 'rls.sqlite')); d.prepare("UPDATE scope SET until = '2020-01-01' WHERE principal = ?").run(ANA); d.close();
  assert.equal(await sees(ANA, 'one'), '', 'the day after the end date');
  assert.equal((await ok(call('/_scopes?state=expired'))).total, 1, 'kept, to look back');
  await ok(sc('/add', { who: ANA, dimension: 'region', values: ['North'] }));
  assert.equal(await sees(ANA, 'one'), 'north', 'given again');
  await ok(sc('/remove', { ids: (await ok(call('/_scopes?q=' + ANA))).rows.map((x) => x.id) }));
});

test('a file: mistakes stop all of it, a good one can be undone', async () => {
  const bad = await ok(sc('/file/check', csv(`email,dimension,value,report,valid_to\n${ANA},region,North,,\nnot-an-email,region,North,,\n${ANA},region,,,\n${ANA},region,South,nothing,\n${ANA},region,South,open,\n${OUT},region,North,,\n`)));
  assert.equal(bad.errorCount, 5); assert.equal(bad.token, undefined); assert.deepEqual(bad.errors.map((e) => e.row), [3, 4, 5, 6, 7]);
  await no(sc('/file/check', csv('who cares,x\n1,2\n')), 422, /Missing: email, dimension, value/);
  const good = await ok(sc('/file/check', csv(`Email;Dimension;Value\n${ANA};region;Central\n${ANA};region;Nort\n${LEO};region;North\n`.replace(/;/g, ','))));
  assert.deepEqual([good.add, good.same, good.unknown], [2, 1, ['region = Nort']]);
  await no(sc('/file/commit', { token: 'x' }), 410, /expired/);
  const done = await ok(sc('/file/commit', { token: good.token }));
  assert.equal(done.rows, 2); assert.equal(await sees(ANA, 'two'), 'central');
  assert.equal((await ok(call('/_scopes?source=file'))).total, 2);
  await ok(sc('/file/undo', { id: done.batch }));
  assert.equal(await sees(ANA, 'two'), ''); assert.equal(await sees(LEO, 'two'), 'north', 'rows of other sources stay');
  for (const u of ['/_scopes/template', '/_scopes/export']) { const x = await call(u); assert.equal(x.status, 200); assert.equal(x.buf.readUInt32LE(0), 0x04034b50); }
  // The template itself is a file Dixi reads: its columns are right.
  const t = await ok(sc('/file/check', { fileName: 't.xlsx', b64: (await call('/_scopes/template')).buf.toString('base64') }));
  assert.equal(t.rows, 2); assert.deepEqual(t.errors.map((e) => e.message), ['Group "Finance" does not exist.']);
});

test('the database: copied, followed, and never allowed to empty the table by accident', async () => {
  const sql = "SELECT email, 'region' AS dimension, area AS value FROM hr WHERE active = 1";
  await no(sc('/sync/save', { connection: 'dixi', sql: 'DELETE FROM hr', time: '06:00' }), 422, /SELECT/);
  await no(sc('/sync/test', { connection: 'dixi', sql: 'SELECT email FROM hr', time: '06:00' }), 422, /Missing: dimension, value/);
  const people = (n, area) => 'email,area,active\n' + Array.from({ length: n }, (x, i) => `p${i}@example.com,${area},1`).join('\n') + `\n${ANA},${area},1\n,North,1\n`;
  await fill('hr', people(9, 'Central'));
  const t = await ok(sc('/sync/test', { connection: 'dixi', sql, time: '06:00' }));
  assert.deepEqual([t.rows, t.skipped, t.add], [10, 1, 10]); assert.equal((await ok(call('/_scopes?source=sync'))).total, 0, 'trying changes nothing');
  await ok(sc('/sync/save', { connection: 'dixi', sql, time: '06:00' }));
  assert.equal((await ok(sc('/sync/run', {}))).last.add, 10);
  assert.equal(await sees(ANA, 'one'), 'central'); assert.equal(await sees(LEO, 'two'), 'north', 'rows by hand stay');
  // She moves: the old value goes, the new one comes.
  await fill('hr', people(9, 'South'));
  assert.deepEqual((({ add, del }) => [add, del])((await ok(sc('/sync/run', {}))).last), [10, 10]);
  assert.equal(await sees(ANA, 'one'), 'south');
  const id = (await ok(call('/_scopes?source=sync'))).rows[0].id;
  await no(sc('/remove', { ids: [id] }), 422, /changed at the source/);
  // Fewer than half, then nothing at all: held back.
  await fill('hr', people(2, 'North'));
  const h = await ok(sc('/sync/run', {}));
  assert.equal(h.ok, false); assert.match(h.held.why, /fewer than half/); assert.equal(await sees(ANA, 'one'), 'south');
  assert.ok((await ok(call('/_health/board'))).issues.some((i) => i.key === 'scopes:held'));
  assert.equal((await ok(sc('/sync/run', { force: true }))).ok, true); assert.equal(await sees(ANA, 'one'), 'north');
  await fill('hr', 'email,area,active\nx@example.com,North,0\n');
  assert.equal((await ok(sc('/sync/run', { force: true }))).ok, false, 'an empty answer is never applied'); assert.equal(await sees(ANA, 'one'), 'north');
  // A query that breaks keeps the last good copy.
  await ok(sc('/sync/save', { connection: 'dixi', sql: 'SELECT email, dimension, value FROM missing_table', time: '06:00' }));
  assert.equal((await sc('/sync/run', {})).status, 422); assert.equal(await sees(ANA, 'one'), 'north');
  assert.ok((await ok(call('/_health/board'))).issues.some((i) => i.key === 'scopes:error'));
  await ok(sc('/sync/off', { remove: true }));
  assert.equal(await sees(ANA, 'one'), ''); assert.equal((await ok(call('/_scopes?source=sync'))).total, 0);
  const acts = (await ok(call('/_scopes/log'))).log.map((x) => x.action);
  for (const a of ['move', 'add', 'remove', 'report', 'file', 'undo', 'sync', 'sync_held', 'sync_error', 'sync_set']) assert.ok(acts.includes(a), 'history has no «' + a + '»');
});

test('only admins; a package cannot read the table', async () => {
  for (const who of [EDITOR, ANA]) {
    for (const u of ['/_scopes', '/_scopes/log', '/_scopes/export']) assert.equal((await call(u, { as: who })).status, 403);
    for (const u of ['/add', '/remove', '/file/check', '/sync/run', '/sync/save']) assert.equal((await sc(u, {}, who)).status, 403);
  }
  assert.equal((await ok(call('/_rls?id=one'))).admin, true);
  assert.ok(!fs.readdirSync(data).includes('rls.sqlite-wal'), 'no second file a backup could miss');
  await no(sc('/sync/test', { connection: 'dixi', sql: 'SELECT principal AS email, dimension, value FROM scope', time: '06:00' }), 422, /no such table/i);
});

test('models read the table too, when they name a dimension', async () => {
  const src = { conn: 'dixi', kind: 'table', schema: 'main', table: 'sales' }, d = await ok(post('/_models/discover', src));
  const saved = await ok(post('/_models/save', { model: { name: 'Sales', source: src, columns: d.columns, build: [{ kieu: 'nguoi', id: ANA }], rls: { column: 'region', rules: [], shared: 'region' } } }));
  await ok(sc('/add', { who: ANA, dimension: 'region', values: ['South'] }));
  const q = await ok(post('/_models/query', { id: saved.model.id, spec: { dims: [{ col: 'region' }], measures: [{ fn: 'count' }] } }, ANA));
  assert.match(JSON.stringify(q.rows || q), /South/); assert.doesNotMatch(JSON.stringify(q.rows || q), /North|Central/);
});

test('the daily run: once a day at its time, tried again when the database does not answer', async () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'dixi-scopes-unit-')), src = path.join(d, 'src.sqlite');
  const db = new DatabaseSync(src); db.exec("CREATE TABLE hr (email TEXT, dimension TEXT, value TEXT); INSERT INTO hr VALUES ('a@example.com','region','North')"); db.close();
  const id = require.resolve('../scopes.js'); delete require.cache[id];
  const X = require('../scopes.js'); let good = false;
  X.init({ DATA: d, ROOT: APP, isAdmin: () => true, groups: () => [], inGroup: () => false, domainOk: () => true, dims: () => [], dimOf: () => '', changed: () => {}, reportName: (x) => x, reportOf: () => '', lint: () => {},
    childEnv: (e) => Object.assign({ PATH: process.env.PATH, HOME: d }, e), datasets: {}, xlsx: () => Buffer.alloc(0),
    connectors: { has: () => true, laSql: () => true, loai: () => 'dixi', envFor: async () => ({ DIXI_CONN: JSON.stringify({ id: 'dixi', type: 'dixi', config: { path: good ? src : src + '-missing' }, secret: {} }), DIXI_LIB: path.join(APP, 'dixi-connect.mjs') }) } });
  const m = new DatabaseSync(path.join(d, 'rls.sqlite'));
  m.prepare("INSERT INTO meta (k, v) VALUES ('sync', ?)").run(JSON.stringify({ enabled: true, connection: 'dixi', sql: 'SELECT * FROM hr', time: '06:00' })); m.close();
  const TZ = require('../tz.js'), day = TZ.day(Date.now()), at = (hm) => TZ.toUtc(Date.parse(`${day}T${hm}:00Z`));
  assert.equal(await X.tick(at('05:59')), false);
  assert.equal(await X.tick(at('06:00')), true); assert.equal(X.issues()[0].key, 'scopes:error');
  // the wait is counted from the real clock: shortly after midnight 06:01 is already hours after the failed try
  const sau = Math.max(Date.now() + 60000, at('06:01'));
  if (sau - Date.now() < 1800000) assert.equal(await X.tick(sau), false, 'not at once');
  good = true;
  if (TZ.day(Date.now() + 1860000) === day && Date.now() + 1860000 > at('06:00')) {      // the half hour is counted on the real clock
    assert.equal(await X.tick(Date.now() + 1860000), true); assert.equal(X.issues().length, 0);
    assert.equal(X.shared('region', 'a@example.com')[0].value, 'North');
    assert.equal(await X.tick(Date.now() + 1870000), false, 'done for today');
  }
  assert.equal(X._suspicious(3, 3), ''); assert.match(X._suspicious(40, 10), /three times/); assert.match(X._suspicious(0, 0), /no usable rows/);
  fs.rmSync(d, { recursive: true, force: true });
});
