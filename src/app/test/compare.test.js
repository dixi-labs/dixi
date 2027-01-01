// «Move from another tool» (compare.js, query/reconcile.js): the matching by itself, then through the real server up to Publish.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const R = require('../query/reconcile.js');
const { readFile } = require('../datasources/datasets.js');
const { freePort } = require('./lib/port.js');

const T = (...rows) => R.readTable(rows.map((v, i) => ({ n: i + 1, v })));
const SUM = (m, rows) => (rows.length ? rows.reduce((a, r) => a + r[m.to], 0) : null);
const run = (t, set, over) => { const m = Object.assign(R.suggest(t, [set], []), over); return R.compare(t, m, set, SUM); };

test('numbers are read the way people write them, with the size of their last digit', () => {
  const n = (s, d) => { const x = R.number(s, d); return x && [x.v, x.step]; };
  assert.deepEqual(n('1.2M'), [1200000, 100000]);
  assert.deepEqual(n('(3,400)'), [-3400, 1]);
  assert.deepEqual(n('−5'), [-5, 1]);
  assert.deepEqual(n('12.5%'), [0.125, 0.001]);
  assert.deepEqual(n('$1,200.50'), [1200.5, 0.01]);
  assert.deepEqual(n('1.200.000 đ', ','), [1200000, 1]);
  assert.deepEqual(n('1 234,5', ','), [1234.5, 0.1]);
  for (const s of ['', 'abc', '12 apples', '1.2.3', null, true]) assert.equal(R.number(s), null, String(s));
  assert.equal(R.decimalOf(['1.234,5', '7']), ',');
  assert.equal(R.decimalOf(['1.234.567']), ',');
  assert.equal(R.decimalOf(['412,300', '9,100']), '.');
  assert.equal(R.decimalOf(['3,75']), ',');
});

test('a cell full of spaces takes no time', () => {
  const t = Date.now(); for (let i = 0; i < 2000; i++) { assert.equal(R.number('1' + ' '.repeat(190) + '!'), null); assert.equal(R.number('1' + ' '.repeat(5000) + i + '!'), null); }
  assert.ok(Date.now() - t < 3000, `${Date.now() - t} ms`); assert.deepEqual(R.number('1' + ' '.repeat(3) + '200'), R.number('1 200')); assert.deepEqual(R.number('- \u00a0 1\u202f200'), { v: -1200, step: 1 });
});

test('dates are read at the level they were written', () => {
  const d = (s, level, o) => R.at(R.date(s, o || 'dmy'), level);
  assert.equal(d('3 Nov 2026', 'month'), '2026-11');
  assert.equal(d('Tuesday, November 3, 2026', 'day'), '2026-11-03');
  assert.equal(d('03/11/2026', 'day'), '2026-11-03');
  assert.equal(d('03/11/2026', 'day', 'mdy'), '2026-03-11');
  assert.equal(d('Qtr 4 2026', 'quarter'), '2026-Q4');
  assert.equal(d('Nov 2026', 'day'), null, 'a month has no day');
  assert.equal(R.date('31/02/2026', 'dmy'), null);
  assert.equal(R.date('Dairy', 'dmy'), null);
});

test('a number column under a date-like title is not taken for dates', () => {
  const c = T(['Region', 'Sales this month', 'Number of orders'], ['North', 45000, 46001], ['South', 38000, 41000]).columns;
  assert.deepEqual(c.map((x) => [x.kind, x.role]), [['text', 'key'], ['number', 'value'], ['number', 'value']]);
});

const DAYS = { name: 'days', columns: ['day', 'category', 'revenue'], labels: {}, rows: [['2026-10-31', 'Dairy', 100], ['2026-11-01', 'Dairy', 200], ['2026-11-02', 'Dairy', 210], ['2026-11-02', 'Bakery', 50], ['2026-11-02', 'Frozen', 7]] };
test('an export with Year and Month columns, a Total row and notes is matched with daily rows', () => {
  const t = T(['Year', 'Month', 'Category', 'Sum of Revenue'], [2026, 'October', 'Dairy', 100], [2026, 'November', 'DAIRY ', 410], [2026, 'November', 'Bakery', 40], [2026, 'November', 'Seasonal', 5], ['Total', null, null, 567], ['Applied filters:\nYear is 2026']);
  assert.match(t.filters, /Year is 2026/);
  const r = run(t, DAYS);
  assert.deepEqual(r.counts, { match: 3, rounding: 0, different: 1, missing: 1, extra: 1, none: 0 });
  const by = (k) => r.cells.find((c) => c.kind === k);
  assert.deepEqual([by('different').old, by('different').now], [40, 50]);
  assert.deepEqual(by('missing').key, ['2026', 'November', 'Seasonal']);
  assert.deepEqual(by('extra').key, ['2026', 'November', 'Frozen']);
  assert.match(r.causes[0].text, /"Seasonal" in the old report, "Frozen" in the new one/);
});

test('rounding is accepted only within the digits that were written', () => {
  const old = (v) => R.number(v);
  assert.equal(R.judge(old('1.2M'), 1240000), 'rounding');
  assert.equal(R.judge(old('1.2M'), 1260000), 'different');
  assert.equal(R.judge(old('412,300'), 412300), 'match');
  assert.equal(R.judge(old('412,300'), 412301), 'different');
  assert.equal(R.judge({ v: 412300.3712, step: 0.0001 }, 412300.37), 'rounding', 'the new report rounds');
  assert.equal(R.judge({ v: 5.4, step: 0.1 }, 5), 'different', 'too large to be rounding');
  assert.equal(R.judge({ v: 0.1 + 0.2, step: 1e-17 }, 0.3), 'match', 'floating point is not a difference');
});

test('nothing to compare with is counted, never called a match; empty and 0 agree', () => {
  const t = T(['Category', 'Revenue', 'Visitors'], ['Dairy', 510, 9], ['Bakery', 50, 8], ['Frozen', 7, 7], ['Closed', 0, null]);
  const r = run(t, DAYS);
  assert.deepEqual(r.counts, { match: 4, rounding: 0, different: 0, missing: 0, extra: 0, none: 3 });
});

test('two old rows that cannot be told apart are refused, not added up', () => {
  const t = T(['Category', 'Store', 'Revenue'], ['Dairy', 'A', 300], ['Dairy', 'B', 210]);
  assert.throws(() => run(t, DAYS), /Rows 1 and 2 .* same Category .*Mark one more column/);
});

test('likely causes: unit, repeated rows, a constant share, the last date, a moved amount', () => {
  const set = (rows) => ({ name: 'd', columns: ['day', 'store', 'revenue'], labels: {}, rows });
  const base = [['2026-11-01', 'A', 100], ['2026-11-02', 'A', 220], ['2026-11-03', 'A', 330]], t = (rows) => T(['Day', 'Revenue'], ...rows.map((r) => [r[0], r[2]]));
  const why = (rows) => run(t(base), set(rows)).causes.map((c) => c.code);
  assert.deepEqual(why(base.map((r) => [r[0], r[1], r[2] * 1000])), ['unit']);
  assert.deepEqual(why(base.concat(base)), ['repeat']);
  assert.deepEqual(why(base.map((r) => [r[0], r[1], r[2] * 1.08])), ['ratio']);
  assert.deepEqual(why([base[0], base[1], ['2026-11-03', 'A', 300], ['2026-11-04', 'A', 0]]), []);
  assert.deepEqual(why([base[0], ['2026-11-02', 'A', 200], ['2026-11-03', 'A', 350]]), ['moved']);
  const s = T(['Day', 'Store', 'Revenue'], ['2026-11-01', 'A', 1], ['2026-11-01', 'B', 2], ['2026-11-02', 'A', 3], ['2026-11-02', 'B', 4]);
  assert.deepEqual(run(s, set([['2026-11-01', 'A', 1], ['2026-11-01', 'B', 2], ['2026-11-02', 'A', 2], ['2026-11-02', 'B', 3]])).causes.map((c) => c.code), ['cutoff']);
});

test('month/day and day/month: the reading that finds the dates of the new report', () => {
  const set = { name: 'd', columns: ['day', 'revenue'], labels: {}, rows: [['2026-11-03', 1], ['2026-11-04', 2]] };
  const r = run(T(['Date', 'Revenue'], ['11/03/2026', 1], ['11/04/2026', 2]), set);
  assert.equal(r.counts.match, 2);
  assert.deepEqual(r.orders, { Date: 'mdy' });
});

// ── through the server ──────────────────────────────────────────────────────────────────────────
const APP = path.join(__dirname, '..'), SECRET = 'test-proxy-secret-compare-' + process.pid, ADMIN = 'admin@example.com', USER = 'user@example.com', EDITOR = 'editor@example.com';
let PORT = 0, child = null, work = '', logs = '';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function call(p, { as = ADMIN, method = 'GET', body, raw, headers: more } = {}) {
  const headers = Object.assign({ 'x-dixi-proxy-secret': SECRET, 'x-remote-user': as }, more);
  if (body !== undefined) headers['content-type'] = 'application/json';
  const r = await fetch(`http://127.0.0.1:${PORT}${p}`, { method, headers, body: raw || (body === undefined ? undefined : JSON.stringify(body)), redirect: 'manual' });
  const buf = Buffer.from(await r.arrayBuffer()), text = buf.toString('utf8'); let json = null; try { json = JSON.parse(text); } catch { /* not JSON */ }
  return { status: r.status, text, json, buf };
}
const post = (p, body, as) => call(p, { method: 'POST', body, as });
const ok = async (p, body, as) => { const r = await post(p, body, as); assert.equal(r.status, 200, p + ' ' + r.text); return r.json; };
const until = async (what, fn) => { for (let i = 0; i < 300; i++) { const v = await fn(); if (v) return v; await sleep(100); } throw new Error('timed out: ' + what + '\n' + logs.slice(-2500)); };
const pkg = (sql, label = 'days') => ({ note: 'sales by day and region', title: 'Shop', files: [
  { path: 'spec.json', content: JSON.stringify({ title: 'Shop', builder: 'builder/report.html', queries: [{ label, connection: 'dixi', file: 'queries/days.sql' }],
    model: { columns: { revenue: { label: 'Revenue' }, cost: { label: 'Cost' }, region: { label: 'Region', use: 'filter' }, day: { label: 'Day' } },
      metrics: [{ id: 'revenue', name: 'Revenue', formula: 'SUM([Revenue])', format: 'money', desc: 'Sales', good: 'up' }, { id: 'margin', name: 'Gross margin', formula: '(SUM([Revenue]) - SUM([Cost])) / SUM([Revenue])', format: 'pct', desc: 'What is left' }],
      visuals: { c: { title: 'Shop', metrics: ['revenue', 'margin'] } } } }) },
  { path: 'queries/days.sql', content: sql },
  { path: 'builder/report.html', content: '<!doctype html><html><head><title>t</title></head><body><h1 id="c">Shop</h1><script>async function ingestInlineGz(l){}</script></body></html>' }] });
const GOOD = 'SELECT day, region, SUM(revenue) AS revenue, SUM(cost) AS cost FROM sales GROUP BY day, region';
const WRONG = "SELECT day, region, SUM(CASE WHEN region = 'South' THEN revenue - 10 ELSE revenue END) AS revenue, SUM(cost) AS cost FROM sales GROUP BY day, region";
async function upload(id, sql, label) {
  const raw = Buffer.from(JSON.stringify(pkg(sql, label)));
  const was = ((await call('/_status')).json[id + '-preview'] || {}).builtAt || 0;
  const u = await call(`/_upload_pkg?id=${id}&seq=1&total=1&sha256=${crypto.createHash('sha256').update(raw).digest('hex')}`, { method: 'POST', raw: zlib.gzipSync(raw) });
  assert.equal(u.status, 200, u.text);
  await until('the preview', async () => { const s = (await call('/_status')).json[id + '-preview'] || {}; return s.phase === 'san-sang' && s.builtAt !== was; });
}
const csv = (s) => Buffer.from(s).toString('base64');
const OLD = 'Region,Sum of Revenue,Gross margin\nNorth,600,50%\nSouth,500,40%\nTotal,"1,100",45.5%\n';
const see = async (id, as) => (await call('/_compare?id=' + (id || 'shop'), { as })).json;

test.before(async () => {
  work = fs.mkdtempSync(path.join(os.tmpdir(), 'dixi-compare-')); PORT = await freePort();
  const env = Object.assign({}, process.env, { PORT: String(PORT), DIXI_BIND: '127.0.0.1', WORK_DIR: work, DATA_DIR: path.join(work, '_data'), DIXI_PROXY_SECRET: SECRET, ADMIN_EMAILS: ADMIN, DIXI_SECRET_KEY: 'k'.repeat(44), NODE_ENV: 'test' });
  child = spawn(process.execPath, ['-r', './dixi-auth.js', 'server.js'], { cwd: APP, env, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.on('data', (b) => { logs += b; }); child.stderr.on('data', (b) => { logs += b; });
  await until('the server', async () => { try { return (await fetch(`http://127.0.0.1:${PORT}/healthz`)).ok; } catch { return false; } });
  const C = (name, type) => ({ name, type });
  await ok('/_datasets/save', { isNew: true, code: 'sales', name: 'sales', mode: 'replace', columns: [C('day', 'STRING'), C('region', 'STRING'), C('revenue', 'NUMBER'), C('cost', 'NUMBER')] });
  const c = await ok('/_datasets/check', { code: 'sales', fileName: 's.csv', b64: csv('day,region,revenue,cost\n2026-12-01,North,200,100\n2026-12-02,North,400,200\n2026-12-01,South,500,300\n') });
  await ok('/_datasets/commit', { token: c.token });
});
test.after(() => { if (child) child.kill(); try { fs.rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch { /* Windows keeps files open a moment longer */ } });

test('a move starts before the report exists; only people who can build it may see it', async () => {
  assert.equal((await post('/_compare/start', { id: 'shop', title: 'Shop', from: 'Power BI' }, USER)).status, 403);
  await ok('/_compare/start', { id: 'shop', title: 'Shop', from: 'Power BI' });
  assert.equal((await call('/_compare?id=shop', { as: USER })).status, 403);
  assert.equal((await call('/_compare/record?id=shop', { as: USER })).status, 403);
  assert.deepEqual((await call('/_compare?list=1', { as: USER })).json.moves, []);
  assert.equal((await call('/_compare?list=1')).json.moves[0].id, 'shop');
  assert.equal((await post('/_compare/start', { id: '../acl', title: 'Bad' })).status, 422);
});

test('old numbers wait for the report, and the request for an AI shows no data unless asked', async () => {
  const d = await ok('/_compare/item', { id: 'shop', name: 'Revenue by region', fileName: 'r.csv', b64: csv(OLD) });
  assert.equal(d.items[0].state, 'setup'); assert.equal(d.sum.none, 6); assert.equal(d.sum.compared, 0);
  assert.equal((await post('/_compare/item', { id: 'shop', name: 'x', fileName: 'x.csv', b64: csv('Region\nNorth\n') })).status, 422);
  assert.equal((await post('/_compare/item', { id: 'shop', name: 'x', value: 'many' })).status, 422);
  const shape = (await ok('/_compare/brief', { id: 'shop' })).text, full = (await ok('/_compare/brief', { id: 'shop', rows: true })).text;
  assert.match(shape, /Sum of Revenue/); assert.doesNotMatch(shape, /North|600/); assert.match(full, /North \| 600/);
});

let item = '';
test('the preview is compared number by number and Publish waits for the differences', async () => {
  await upload('shop', WRONG);
  let d = await see(); item = d.items[0].id;
  assert.deepEqual(d.items[0].suggested.cols.map((c) => c.to), ['region', 'metric:revenue', 'metric:margin']);
  d = await ok('/_compare/map', { id: 'shop', item, map: d.items[0].suggested });
  const c = d.items[0].counts;
  assert.deepEqual([c.match, c.rounding, c.different, c.missing, c.extra], [2, 0, 4, 0, 0], JSON.stringify(d.items[0]));
  assert.equal((await call('/_publish_plan?id=shop')).json.compare.ok, false);
  const p = await post('/_pkg_activate', { id: 'shop', periodOk: true });
  assert.equal(p.status, 409); assert.match(p.json.error, /4 numbers differ from the old report/);
});

test('an acceptance needs the owner and a reason, and is about two exact numbers', async () => {
  const cells = (await see()).items[0].cells;
  assert.equal((await post('/_compare/accept', { id: 'shop', item, tokens: [cells[0].token], reason: 'ok' })).status, 422);
  assert.equal((await post('/_compare/accept', { id: 'shop', item, all: true, count: 3, reason: 'the old report was wrong' })).status, 409, 'not what was on the screen');
  let d = await ok('/_compare/accept', { id: 'shop', item, all: true, count: 4, reason: 'the old report was wrong' });
  assert.equal(d.sum.open, 0); assert.equal(d.sum.accepted, 4); assert.equal(d.sum.different, 4, 'accepted is still different');
  assert.equal((await call('/_publish_plan?id=shop')).json.compare.ok, true);
  await upload('shop', WRONG.replace('- 10', '- 20'));
  d = await see(); assert.equal(d.sum.open, 4, 'the new numbers changed, so nobody has accepted them');
});

test('a dataset that disappears blocks; the corrected package is published with its record', async () => {
  await upload('shop', GOOD, 'by_day');
  let d = await see();
  assert.equal(d.items[0].state, 'error'); assert.equal(d.sum.open, 0); assert.equal(d.sum.compared, 0);
  const no = await post('/_pkg_activate', { id: 'shop', periodOk: true }); assert.equal(no.status, 409); assert.match(no.json.error, /no longer has the dataset "days"/);
  await upload('shop', GOOD);
  d = await see();
  assert.equal(d.sum.open, 0); assert.equal(d.items[0].counts.match, 5); assert.equal(d.items[0].counts.rounding, 1, '45.5% is rounded');
  d = await ok('/_compare/item', { id: 'shop', name: 'Total revenue', value: '1.1K' });
  const one = d.items[1];
  assert.equal(one.state, 'setup'); assert.equal(d.sum.none, 1);
  assert.equal((await post('/_compare/map', { id: 'shop', item: one.id, map: { dataset: 'days', cols: [{ role: 'value', to: 'nope' }] } })).status, 422);
  d = await ok('/_compare/map', { id: 'shop', item: one.id, map: { dataset: 'days', cols: [{ role: 'value', to: 'metric:revenue' }], where: [] } });
  assert.equal(d.items[1].open, 0); assert.match(d.line, /^7 of 7 numbers match$/);
  const book = readFile((await call('/_compare/record?id=shop')).buf, 'r.xlsx');
  assert.deepEqual(book.find((r) => r.v[0] === 'Result').v[1], '7 of 7 numbers match');
  const p = await post('/_pkg_activate', { id: 'shop', periodOk: true }); assert.equal(p.status, 200, p.text);
  d = await see(); assert.equal(d.status, 'moved'); assert.equal(d.records.length, 1); assert.equal(d.records[0].line, '7 of 7 numbers match');
  assert.equal((await call('/_compare/record?id=shop&r=' + d.records[0].r)).status, 200);
  assert.equal((await call('/_compare/record?id=shop&r=..%2Facl')).status, 404);
  assert.equal((await post('/_compare/accept', { id: 'shop', item, all: true, count: 0, reason: 'too late now' })).status, 409);
});

test('after the move, a later package is not held back by last period\'s numbers', async () => {
  await upload('shop', WRONG);
  assert.equal((await call('/_publish_plan?id=shop')).json.compare, undefined);
  assert.equal((await post('/_pkg_activate', { id: 'shop', periodOk: true })).status, 200);
});

test('an editor sees the comparison but cannot accept, stop it, or make a difference disappear', async () => {
  const r0 = (await call('/_cockpit')).json.reports.find((r) => r.id === 'shop');
  const s = await post('/_grants', { id: 'shop', v: r0.quyenV, xacNhanToi: true, ds: [{ kieu: 'nguoi', id: ADMIN, vai: 'chu', den: '' }, { kieu: 'nguoi', id: EDITOR, vai: 'sua', den: '' }] });
  assert.equal(s.status, 200, s.text);
  let d = await ok('/_compare/start', { id: 'shop', from: 'Excel' }, EDITOR);
  assert.equal(d.mayAccept, false); assert.equal(d.sum.open > 0, true);
  const x = d.items[0], refused = async (p, b) => assert.equal((await post('/_compare/' + p, Object.assign({ id: 'shop', item: x.id, reason: 'because I say so' }, b), EDITOR)).status, 403, p);
  await refused('accept', { all: true, count: x.open }); await refused('end'); await refused('remove'); await refused('reopen');
  await refused('map', { map: Object.assign({}, x.map, { where: [{ column: 'region', op: 'is', value: 'North' }] }) });
  await refused('map', { map: Object.assign({}, x.map, { cols: x.map.cols.map((c, i) => (i === 1 ? { role: 'skip' } : c)) }) });
  d = await ok('/_compare/end', { id: 'shop', reason: 'the old report is gone' });
  assert.equal(d.status, 'ended');
});

test('an assistant with an edit token reads what differs; a read-only one does not', async () => {
  await ok('/_compare/start', { id: 'shop', from: 'Power BI' });
  const ask = async (scope) => { const t = await ok('/_mcp_tokens', { name: 't', scope, days: 1 });
    return (await call('/mcp', { method: 'POST', as: '', body: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'compare_numbers', arguments: { report: 'shop' } } }, headers: { authorization: 'Bearer ' + t.token, accept: 'application/json' } })).text; };
  const yes = await ask('edit'); assert.match(yes, /old_charts/); assert.match(yes, /open_differences/);
  assert.doesNotMatch(await ask('read'), /old_charts/);
});

test('erasing the report for good erases its old numbers', async () => {
  const dir = path.join(work, '_data', 'compare');
  assert.ok(fs.readdirSync(dir).some((f) => f.startsWith('shop.')));
  await ok('/_external', { id: 'shop', remove: true }); await ok('/_trash', { id: 'shop', action: 'purge' });
  assert.deepEqual(fs.readdirSync(dir), []);
});
