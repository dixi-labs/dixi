// A detail table from Dashboard Builder to the page of a report: what goes into the package, what is refused, and how the page asks.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { DatabaseSync } = require('node:sqlite');
const Q = require('../query/engine.js');
const DETAIL = require('../query/detail.js');
const FL = require('../viz/filters.js');
const T = require('../viz/detail.js');
const RLS = require('../access/rls.js');
const DASH = require('../builder/dash-report.js');
const CR = require('../reports/changereview.js');
const BRIDGE = require('../lib/rowsbridge.js');

const TODAY = '2026-08-17', day = (d, n) => Q.shiftLevel(d, 'day', n);
const col = (name, type, role, more) => Object.assign({ name, label: name[0].toUpperCase() + name.slice(1), type, role: role === 'm' ? 'measure' : 'dimension' }, more);
const orders = (more) => Object.assign({ id: 'm1', name: 'Orders', version: 1, dateFilter: 'day', source: { conn: 'dixi', kind: 'table', schema: 'main', table: 'orders' }, calcs: [],
  columns: [col('day', 'date', 'd'), col('no', 'string', 'd'), col('region', 'string', 'd'), col('amount', 'number', 'm', { agg: 'sum', format: 'money' }), col('cost', 'number', 'm', { hidden: true })] }, more);
const LIMITED = { rls: { column: 'region', rules: [{ who: 'a@example.com', values: ['North'] }] } };
let MODELS = {}, conf = {}, manages = true;
DASH.init({ models: { get: (id) => MODELS[id] || null, canManage: () => manages }, connectors: { has: () => true, canUse: () => true, typeOf: () => 'dixi', configOf: () => conf }, isAdmin: () => false,
  explore: { run: async () => ({ ok: true, rows: [{ n: 1 }] }) } });
const chart = (model) => ({ id: 'c1', chart: 'bar', title: 'Sales', w: 6, h: 240, view: { model: model || 'm1', state: { sh: { rows: [{ id: 'r', f: 'c:region' }], cols: [{ id: 'a', f: 'c:amount', agg: 'sum' }], filters: [{ id: 'f', f: 'c:day', rel: 'l12' }] } } } });
const table = (detail, more) => Object.assign({ id: 't1', chart: 'detail', title: 'Order list', w: 12, h: 400, view: { model: 'm1', modelName: 'Orders' }, detail: Object.assign({ cols: ['day', 'no', 'amount'], date: 'day', find: ['no'], days: 30 }, detail) }, more);
const flt = (id, kind, on, model) => ({ id, chart: 'filter', title: id, w: 3, h: 80, filter: FL.clean({ kind, on: [{ model: model || 'm1', col: on }] }) });
const build = (blocks, models) => { MODELS = { m1: orders(), ...models }; return DASH.build({ email: 'a@example.com' }, { code: 'DB-1', title: 'Board' }, 1, { blocks }); };
const layoutOf = (b) => JSON.parse(/id="dixi-dashboard">([\s\S]*?)<\/script>/.exec(b.files.find((f) => /report\.html$/.test(f.path)).content)[1]);
const sqlOf = (b, f) => b.files.find((x) => x.path === f).content;
let DB = null;
function rows(sql) {
  if (!DB) {
    DB = new DatabaseSync(':memory:'); DB.exec('CREATE TABLE orders (day TEXT, no TEXT, region TEXT, amount REAL, cost REAL)');
    const add = DB.prepare('INSERT INTO orders VALUES (?,?,?,?,?)');
    for (let i = 0; i < 400; i++) add.run(day(TODAY, -i), 'A-' + (1000 + i), i % 2 ? 'North' : 'South', 10 + i, i);
  }
  return DB.prepare(sql).all().map((r) => Object.values(r));
}

test('a detail table goes into the package as SQL and a list of what may be asked', async () => {
  const b = await build([chart(), table()]), d = b.spec.detail.t1;
  assert.deepEqual(d.columns.map((c) => c.name), ['day', 'no', 'amount']); assert.equal(d.connection, 'dixi'); assert.equal(d.model, 'm1'); assert.equal(d.file, 'queries/detail_1.sql');
  assert.equal(DETAIL.check(b.spec, new Set(b.files.map((f) => f.path))), '');
  const L = layoutOf(b), x = L.blocks.find((y) => y.id === 't1');
  assert.deepEqual(x.detail.columns.map((c) => c.label), ['Day', 'No', 'Amount']); assert.equal(x.view, undefined); assert.equal(x.label, undefined, 'it has no data in the file');
  assert.match(b.files.find((f) => /report\.html$/.test(f.path)).content, /DixiDetail = /);
  const plain = await build([chart()]); assert.equal(plain.spec.detail, undefined); assert.doesNotMatch(plain.files.find((f) => /report\.html$/.test(f.path)).content, /DixiDetail = /);
});

test('a column that a filter of the page works on comes along, and nobody sees it', async () => {
  const b = await build([chart(), table(), flt('Region', 'list', 'region')]), d = b.spec.detail.t1;
  assert.deepEqual(d.filters.map((c) => c.name), ['region']);
  assert.deepEqual(layoutOf(b).blocks.find((y) => y.id === 't1').detail.columns.map((c) => c.name), ['day', 'no', 'amount']);
  const out = await build([chart(), table({}, { nofilter: true }), flt('Region', 'list', 'region')]); assert.equal(out.spec.detail.t1.filters, undefined);
});

test('the row-level security of the charts is the one of the table', async () => {
  const b = await build([chart(), table()], { m1: orders(LIMITED) }), d = b.spec.detail.t1;
  assert.deepEqual(d.rls, { region: { col: 'region', type: 'string' } }); assert.ok(!d.columns.concat(d.filters || []).some((c) => c.name === 'region'), 'and is not named to readers');
  assert.equal(RLS.checkSpec(b.spec), ''); assert.equal(DETAIL.check(b.spec, new Set(b.files.map((f) => f.path))), '');
  const ask = (scope) => rows(DETAIL.compile('dixi', sqlOf(b, d.file), d, { filters: [{ col: 'day', op: 'rel', rel: 'l30d' }] }, { scope, today: TODAY }).rows);
  const all = ask(null), north = ask({ region: ['North'] });
  assert.ok(north.length > 5 && north.length < all.length); assert.ok(north.every((r) => Number(r[1].slice(2)) % 2 === 1)); assert.equal(ask({ region: [] }).length, 0);
  // A table over a model that limits nobody, next to charts that do: it says so, and is not «not declared».
  const free = await build([chart(), table({}, { view: { model: 'm2', modelName: 'Free' } })], { m1: orders(LIMITED), m2: orders({ id: 'm2', name: 'Free' }) });
  assert.equal(free.spec.detail.t1.public, true); assert.equal(DETAIL.check(free.spec, new Set(free.files.map((f) => f.path))), '');
});

test('what would open more than the charts do is refused, in words that say what to do', async () => {
  const two = (more) => ({ m2: orders(Object.assign({ id: 'm2', name: 'Lines' }, more)) }), over2 = table({}, { view: { model: 'm2', modelName: 'Lines' } });
  await assert.rejects(build([chart(), over2], two(LIMITED)), /limits who sees which rows.*Add a chart of this model/s);
  await assert.rejects(build([chart(), over2], { m1: orders(LIMITED), m2: orders({ id: 'm2', rls: { column: 'no', rules: [] } }) }), /another row-level security column/);
  await assert.rejects(build([chart(), over2], two({ allowExport: false })), /does not allow access to individual rows/);
  await assert.rejects(build([chart(), table({ cols: ['day', 'cost'] })]), /"cost" is no longer in the model/, 'a hidden column');
  await assert.rejects(build([chart(), table({ date: undefined, find: [] })]), /requires a period/);
  await assert.rejects(build([chart(), table({}, { view: { model: 'gone', modelName: 'Old' } })]), /"Old" no longer exists/);
  await assert.rejects(build([table()]), /needs at least one chart/);
  await assert.rejects(build([chart(), over2, flt('Store', 'list', 'no', 'm2')], two()), /works only on a detail table/);
  conf = { authMode: 'oauth' }; await assert.rejects(build([chart(), table()]), /service account/); conf = {};
  manages = false; await assert.rejects(build([chart(), table()]), /Only the owner of the model/); manages = true;
});

test('the settings of a table are cleaned before they are kept', () => {
  assert.equal(DETAIL.clean(null), null); assert.equal(DETAIL.clean({ cols: [] }), null); assert.equal(DETAIL.clean({ cols: 'day' }), null);
  assert.deepEqual(DETAIL.clean({ cols: ['a', 'a', 1, 'b'], date: 5, find: ['a', 'b', 'c', 'd', 'e', 'f'], days: 9999, sql: 'x' }), { cols: ['a', 'b'], days: 30, find: ['a', 'b', 'c', 'd', 'e'] });
});

test('every question the table can ask is one the server takes', async () => {
  const b = await build([chart(), table({ cols: ['day', 'no', 'region', 'amount'] }), flt('When', 'period', 'day'), flt('Region', 'list', 'region')]), d = b.spec.detail.t1, base = sqlOf(b, d.file);
  const none = { filters: [], off: [], period: false }, run = (conds, per, sort, pg, wide) => { const q = T.question(d, conds, per, sort, pg || none, TODAY, wide); return rows(DETAIL.compile('dixi', base, d, q, { today: TODAY }).rows); };
  assert.equal(run([], null, null).length, 30, 'the last 30 days, today among them');
  assert.equal(run([], { days: 7 }, { col: 'amount', dir: 'asc' }).length, 7);
  for (const rel of ['mtd', 'ty', 'ly', 'l3', 'l12']) run([], { rel }, null);
  assert.equal(run([], { from: '2026-08-01', to: '2026-08-10' }, null).length, 10, 'both days count');
  // An order of last year is found without a period; a store is not looked up that way.
  assert.equal(run([{ col: 'no', op: 'eq', value: 'A-1399' }], null, null).length, 1);
  assert.equal(run([{ col: 'no', op: 'prefix', value: 'A-13' }], null, null).length, 100);
  assert.equal(run([{ col: 'no', op: 'prefix', value: 'A-' }], null, null).length, 30, 'two letters look nothing up');
  assert.equal(run([{ col: 'region', op: 'eq', value: 'North' }], null, null).length, 15);
  assert.equal(run([{ col: 'no', op: 'eq', value: 'A-1399' }], { days: 7 }, null).length, 0, 'a period somebody chose stays');
  // «All dates» ends with the look-up.
  assert.equal(run([], { all: true }, null).length, 30);
  const f = b.spec.detail.t1.columns.length && { filters: FL.split([flt('When', 'period', 'day')], { view: { model: 'm1' } }).on.map((x) => FL.toFilter(x.f.filter, x.col, { year: 2025 }, TODAY)), off: [], period: true };
  assert.equal(run([], null, null, f).length, 171, 'the period of the page takes the place of its own');
  // The page shows 2025: an order of 2026 is not in it, and is found when the reader searches all dates. Only a look-up may.
  const no = [{ col: 'no', op: 'eq', value: 'A-1001' }];
  assert.equal(run(no, null, null, f).length, 0); assert.equal(run(no, null, null, f, true).length, 1); assert.equal(run([], null, null, f, true).length, 171);
});

test('a cell says the whole number, and a number that names something has no separators', () => {
  const c = (type, format, plain) => ({ name: 'x', label: 'X', type, format, plain });
  assert.equal(T.cell(c('number', 'money'), 1234567.5), '$1,234,567.50'); assert.equal(T.cell(c('number', 'money'), '-3'), '-$3.00'); assert.equal(T.cell(c('number', 'pct'), 0.1234), '12.34%');
  assert.equal(T.cell(c('number', undefined, true), 1048222), '1048222'); assert.equal(T.cell(c('number'), 1048222), '1,048,222'); assert.equal(T.cell(c('number'), null), '');
  assert.equal(T.cell(c('boolean'), 0), 'No'); assert.equal(T.cell(c('string'), '<b>'), '<b>'); assert.match(T.cell(c('date'), '2026-08-17T09:30:00.000Z'), /09:30$/); assert.doesNotMatch(T.cell(c('date'), '2026-08-17T00:00:00Z'), /:/);
});

/** The page around a report, without a browser. */
function around(origin) {
  const frame = { src: 'https://dixi.test/app/r/shop?frame=1&as=b@example.com', contentWindow: { got: [], postMessage(m) { this.got.push(m); } } }, asked = [];
  let hear = null;
  vm.runInNewContext(BRIDGE.SCRIPT, { Map, Object, URL, AbortController, String, location: { origin: 'https://dixi.test', href: 'https://dixi.test/app/r/shop' }, document: { querySelectorAll: () => [frame] },
    addEventListener: (t, f) => { hear = f; }, fetch: (url, o) => { asked.push({ url, o, body: JSON.parse(o.body) }); return new Promise((ok) => { asked[asked.length - 1].answer = (j) => ok({ ok: true, status: 200, json: async () => j }); }); } });
  return { frame, asked, send: (data, more) => hear(Object.assign({ data, source: frame.contentWindow, origin }, more)) };
}
test('the page around a report asks only for its own frame, and decides itself which report it is', async () => {
  const a = around('null');
  a.send({ dixi: 'rows', n: '1', block: 't1', filters: [], report: 'other', as: 'boss@example.com', url: '/secret' });
  assert.equal(a.asked.length, 1); assert.equal(a.asked[0].url, 'https://dixi.test/app/r/shop/_rows'); assert.equal(a.asked[0].body.as, 'b@example.com'); assert.equal(a.asked[0].body.report, undefined);
  a.asked[0].answer({ rows: [[1]] }); await new Promise((r) => setImmediate(r)); await new Promise((r) => setImmediate(r));
  assert.deepEqual(a.frame.contentWindow.got.map((m) => [m.n, !!m.got, !!m.body]), [['1', true, false], ['1', false, true]]);
  a.send({ dixi: 'rows', n: '2', block: 't1' }, { source: { postMessage() {} } }); assert.equal(a.asked.length, 1, 'another window');
  a.send({ dixi: 'rows', n: '3', block: 't1' }, { origin: 'https://evil.test' }); assert.equal(a.asked.length, 1, 'another site in the frame');
  a.send({ hello: 1 }); a.send(null); assert.equal(a.asked.length, 1);
});
test('a newer question stops the one before it, and the count that belonged to it', () => {
  const a = around('null'), q = (n, more) => a.send(Object.assign({ dixi: 'rows', n, block: 't1', filters: [] }, more));
  q('1'); q('2', { count: true }); assert.equal(a.asked[0].o.signal.aborted, false);
  q('3'); assert.equal(a.asked[0].o.signal.aborted, true); assert.equal(a.asked[1].o.signal.aborted, true); assert.equal(a.asked[2].o.signal.aborted, false);
  q('4', { block: 't2' }); assert.equal(a.asked[2].o.signal.aborted, false, 'another table');
});

test('a reviewer hears of every change to a detail table, and one person is not enough', () => {
  const def = (more) => Object.assign({ title: 'Orders', connection: 'dixi', file: 'queries/d.sql', columns: [{ name: 'no', label: 'Order no.', type: 'string' }] }, more);
  const pkg = (d, hash) => ({ spec: { title: 'x', queries: [], detail: d && { t1: d } }, queries: [], html: '', defs: {}, files: { 'spec.json': String(Math.random()), 'queries/d.sql': hash || 'h1' } });
  const kinds = (a, b) => CR.diff(a, b).map((x) => x.kind + ':' + x.level);
  assert.deepEqual(kinds(pkg(def()), pkg(def())), []);
  assert.deepEqual(kinds(Object.assign(pkg(null), { files: { 'spec.json': '1' } }), pkg(def())), ['detail-added:second']);
  assert.deepEqual(kinds(pkg(def()), pkg(def(), 'h2')), ['detail-source:second']);
  const more = CR.diff(pkg(def()), pkg(def({ columns: [{ name: 'no', label: 'Order no.', type: 'string' }, { name: 'phone', label: 'Phone', type: 'string' }] })));
  assert.deepEqual(more.map((x) => [x.kind, x.to, x.level]), [['detail-columns', 'Phone', 'second']]);
  assert.deepEqual(kinds(pkg(def()), pkg(def({ find: ['no'] }))), ['detail-settings:second']);
});
