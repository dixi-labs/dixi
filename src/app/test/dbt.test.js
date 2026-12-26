// What a team wrote in dbt (query/dbt.js, dbt.js, metrics.js «fromDbt»): the reader alone, then an import through the real server
// with uploaded tables and an Explore model. The files are written by hand from the documented format (lib/dbt-files.js).
//
//   cd app && node --test test/dbt.test.js
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { freePort } = require('./lib/port.js');
const F = require('./lib/dbt-files.js');
const R = require('../query/dbt.js');

const by = (xs, name) => xs.find((x) => x.name === name);
const read = (m, more) => R.read(JSON.parse(JSON.stringify(Object.assign({ manifest: m }, more))));
const user = (re) => (e) => e.user === true && re.test(e.message);

// ── the reader ──────────────────────────────────────────────────────────────────────────────────
test('tables: names with the alias, descriptions, types, keys; what is no table is left out', () => {
  const x = read(F.manifest(), { catalog: F.catalog() }), s = by(x.tables, 'shop.main.sales');
  assert.deepEqual(x.tables.map((t) => t.name).sort(), ['shop.landing.RECEIPTS_RAW', 'shop.main.country_codes', 'shop.main.sales', 'shop.main.stores']);
  assert.equal(s.desc, 'One row per receipt line. Loaded every night.');
  assert.deepEqual(by(s.cols, 'amount'), { name: 'amount', type: 'numeric(18,2)', desc: 'Amount after returns, without tax' });
  assert.equal(by(s.cols, 'receipt_line').type, 'NUMBER(38,0)'); assert.equal(by(s.cols, 'receipt_line').filled, true);
  assert.equal(by(s.cols, 'STATUS').type, 'TEXT'); assert.equal(by(s.cols, 'store').label, 'Shop');
  assert.deepEqual(s.keys, [['receipt_line']], 'a unique test with a condition is no key');
  assert.deepEqual(s.joins, [{ col: 'store', to: F.STORES, toCol: 'store' }]);
  assert.match(x.notices.join(' '), /One test has a "where"/);
});

test('metrics: a formula only where it gives the same number, else the reason', () => {
  const x = read(F.manifest()), f = (n) => { const m = by(x.metrics, n); return m.why || m.calc || `${m.fn} ${m.expr}`; };
  assert.equal(f('net_sales'), 'SUM amount'); assert.equal(f('margin'), 'SUM amount - cost'); assert.equal(f('customers'), 'COUNTD customer'); assert.equal(f('receipt_lines'), 'COUNT *');
  assert.equal(f('large_lines'), 'SUM CASE WHEN amount > 100 THEN 1 ELSE 0 END');
  assert.equal(f('margin_pct'), '[margin] / [net_sales]'); assert.equal(f('cost_share'), '100.0 * [total_cost] / ([net_sales])');
  assert.match(f('sales_north'), /filter in the template language/); assert.equal(f('median_sale'), 'MEDIAN amount'); assert.match(f('stock'), /non-additive dimension/); assert.match(f('sales_filled'), /fills days/);
  assert.match(f('growth'), /another period/); assert.match(f('running_sales'), /Cumulative/); assert.match(f('visit_to_sale'), /Conversion/); assert.match(f('north_share'), /built on "sales_north"/);
  const at = (n) => x.metrics.findIndex((m) => m.name === n); assert.ok(at('margin') < at('margin_pct') && at('net_sales') < at('margin_pct'), 'parts come first');
});

test('derived metrics: only arithmetic, and no division that drops decimals', () => {
  const why = (expr, adapter = 'snowflake') => { const m = F.manifest(); m.metadata.adapter_type = adapter; m.metrics.x = F.metric('x', 'derived', { expr, metrics: [F.input('net_sales'), F.input('total_cost')] })[1]; const r = by(read(m).metrics, 'x'); return r.why || r.calc; };
  assert.equal(why('(net_sales - total_cost) / net_sales'), '([net_sales] - [total_cost]) / [net_sales]'); assert.equal(why('ABS(-net_sales)'), 'ABS(-[net_sales])');
  assert.match(why('coalesce(net_sales, 0)'), /uses "coalesce"/); assert.match(why('net_sales % 2'), /uses "%"/); assert.match(why('round(net_sales, 1)'), /uses "round"/); assert.match(why('nullif(net_sales, 0)'), /uses "nullif"/i);
  assert.match(why('net_sales / nullif(total_cost, 1)'), /NULLIF/); assert.match(why('net_sales -- total_cost'), /comment/); assert.match(why('net_sales net_sales'), /uses "net_sales"/); assert.match(why('net_sales +'), /not complete/); assert.match(why('1 + 1'), /uses no metric/); assert.match(why('other + 1'), /uses "other"/);
  assert.match(why('net_sales / total_cost', 'postgres'), /drops the decimals/); assert.match(why('net_sales / total_cost * 1.0', 'postgres'), /drops the decimals/); assert.equal(why('1.0 * net_sales / total_cost', 'postgres'), '1.0 * [net_sales] / [total_cost]');
});

test('the newer form without measures, and semantic_manifest.json', () => {
  const m = F.manifest(); m.metrics = Object.fromEntries([F.metric('orders', 'simple', { metric_aggregation_params: { semantic_model: 'sales', agg: 'count_distinct', expr: 'receipt_line' } }), F.metric('amount', 'simple', { metric_aggregation_params: { semantic_model: 'sales', agg: 'sum' } }),
    F.metric('p95', 'simple', { metric_aggregation_params: { semantic_model: 'sales', agg: 'percentile', expr: 'amount', agg_params: { percentile: 0.95 } } }), F.metric('p95d', 'simple', { metric_aggregation_params: { semantic_model: 'sales', agg: 'percentile', expr: 'amount', agg_params: { percentile: 0.95, use_discrete_percentile: true } } }),
    F.metric('p', 'simple', { metric_aggregation_params: { semantic_model: 'sales', agg: 'percentile', expr: 'amount' } }), F.metric('eop', 'simple', { metric_aggregation_params: { semantic_model: 'sales', agg: 'sum', non_additive_dimension: { name: 'day' } } })]);
  const x = read(m); assert.equal(by(x.metrics, 'orders').expr, 'receipt_line'); assert.equal(by(x.metrics, 'amount').col, 'amount'); assert.match(by(x.metrics, 'eop').why, /"day"/);
  assert.equal(by(x.metrics, 'p95').fn, 'P95'); assert.match(by(x.metrics, 'p95d').why, /discrete percentile/); assert.match(by(x.metrics, 'p').why, /which one/);
  const full = F.manifest(), semantic = { semantic_models: Object.values(full.semantic_models).map((s) => { delete s.depends_on; return s; }), metrics: Object.values(full.metrics) }; full.metrics = {}; full.semantic_models = {};
  assert.equal(by(read(full, { semantic }).metrics, 'net_sales').table, 'shop.main.sales');
});

test('versions: known ones, a newer one with a notice, old ones and other files refused', () => {
  const as = (v) => { const m = F.manifest(); m.metadata.dbt_schema_version = `https://schemas.getdbt.com/dbt/manifest/v${v}.json`; return read(m); };
  for (const v of [10, 11, 12]) assert.doesNotMatch(as(v).notices.join(' '), /format|1\.5/);
  assert.match(as(13).notices[0], /newer format \(version 13\)/); assert.match(as(9).notices[0], /dbt 1\.5 or earlier/); assert.throws(() => as(6), user(/before 1\.3/));
  for (const bad of [null, [], {}, { nodes: {} }, { metadata: {}, nodes: [] }]) assert.throws(() => R.read({ manifest: bad }), user(/not the manifest\.json/));
  assert.throws(() => R.read({ manifest: { metadata: {}, nodes: {} } }), user(/which version/));
});

test('hostile files: names of built-in properties, wrong types, long texts, loops, too much', () => {
  const m = F.manifest(), cols = JSON.parse('{"__proto__":{"name":"__proto__","description":"x"},"constructor":{"name":"constructor","description":{"a":1}},"n":null,"k":7}');
  m.nodes = Object.assign(JSON.parse('{"__proto__":{"resource_type":"model","name":"__proto__","schema":"main","description":"d","columns":{}}}'), { 'model.a.b': { resource_type: 'model', name: 'constructor', schema: 'main', alias: 5, description: 'y'.repeat(3e6) + '<img src=x onerror=alert(1)>', columns: cols }, 'model.a.c': 'text', 'test.a': { resource_type: 'test', test_metadata: 5 } }, m.nodes);
  m.metrics.loopa = F.metric('loopa', 'ratio', { numerator: 'loopb', denominator: 'net_sales' })[1]; m.metrics.loopb = F.metric('loopb', 'ratio', { numerator: 'loopa', denominator: 'net_sales' })[1];
  m.metrics.odd = { name: '__proto__', type: 'simple', type_params: { measure: { name: '__proto__' } } }; m.metrics.none = { name: { a: 1 }, type: [] };
  const x = read(m), t = by(x.tables, 'main.constructor');
  assert.equal(t.desc.length, R.MAX.tableText); assert.ok(by(t.cols, '__proto__')); assert.equal(by(t.cols, 'constructor').desc, ''); assert.equal(({}).description, undefined);
  assert.match(by(x.metrics, 'loopa').why, /built on/); assert.match(by(x.metrics, 'loopb').why, /built on itself|built on/); assert.match(by(x.metrics, '__proto__').why, /not in this file/);
  const many = F.manifest(); for (let i = 0; i <= R.MAX.metrics; i++) many.metrics['m' + i] = { name: 'm' + i }; assert.throws(() => read(many), user(/at most 500/));
  const wide = F.manifest(); for (let i = 0; i <= R.MAX.tables; i++) wide.nodes['model.x.' + i] = { resource_type: 'model', name: 't' + i, schema: 's' }; assert.throws(() => read(wide), user(/more than 5,000 tables/));
});

test('what the browser sends: no SQL, no macros, no variables; and it reads the same', () => {
  const files = { manifest: F.manifest(), catalog: F.catalog() }, sent = JSON.stringify(R.pick(files));
  assert.doesNotMatch(sent, /SECRET/); assert.ok(sent.length < JSON.stringify(files).length);
  assert.deepEqual(R.read(JSON.parse(sent)), R.read(files));
});

test('a source that writes names in capitals: suggestions use its names, and only columns the table has', () => {
  const D = require('../catalog/dbt.js'), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dixi-dbt-u-')), x = read(F.manifest());
  fs.writeFileSync(path.join(dir, 'dbt.json'), JSON.stringify({ projects: [{ name: 'p', at: 1, adapter: 'postgres', tables: x.tables, metrics: [] }] }));
  D.init({ DATA: dir, connectors: { typeOf: () => 'postgres', configOf: () => ({ database: 'shop' }) }, models: {}, metrics: {}, tablesInUse: () => [], isAdmin: () => true });
  const cols = (...ns) => ns.map((name) => ({ name, type: 'string' }));
  const d = D.describe('c', 'MAIN', 'SALES', cols('RECEIPT_LINE', 'STORE'));
  assert.deepEqual(d.dbt.joins, [{ schema: 'MAIN', table: 'STORES', fact: 'STORE', dim: 'store', about: 'One row per shop.' }]); assert.deepEqual(d.dbt.keys, [['RECEIPT_LINE']]); assert.equal(d.columns[1].label, 'Shop');
  assert.deepEqual(D.describe('c', 'main', 'sales', cols('amount')).dbt, { project: 'p', description: 'One row per receipt line. Loaded every night.', keys: [], joins: [] });
  assert.equal(D.describe('c', 'other', 'sales', cols('amount')).dbt, undefined);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a filter is read in every form, or the metric is refused: never imported without it', () => {
  const one = (filter, where = 'metric', v = 12) => { const m = F.manifest(); m.metadata.dbt_schema_version = `https://schemas.getdbt.com/dbt/manifest/v${v}.json`; m.metrics = { x: F.simple('x', 'sales_amount', where === 'metric' ? { filter } : {}, where === 'metric' ? {} : { filter })[1] }; return read(m).metrics[0]; };
  const jinja = "{{ Dimension('receipt_line__region') }} = 'North'";
  for (const at of ['metric', 'measure']) {
    assert.match(one({ where_sql_template: jinja }, at, 10).why, /template language/, 'the form of dbt 1.6'); assert.deepEqual(one({ where_sql_template: "status = 'A  b'" }, at, 10).rows, ["status = 'A  b'"]);
    assert.deepEqual(one({ where_filters: [{ where_sql_template: 'a > 0' }, 'b > 0'] }, at).rows, ['a > 0', 'b > 0']);
    for (const none of [null, '', [], {}, { where_filters: [] }, { where_filters: null }]) assert.deepEqual(one(none, at).rows, []);
    for (const odd of [{ sql: 'a > 0' }, { where_filters: 'a > 0' }, { where_filters: [{ where: 'a > 0' }] }, { where_sql_template: ['a'] }, 7, true, [[[[[['a > 0']]]]]]]) assert.match(one(odd, at).why || '', /a form Dixi cannot read/, JSON.stringify(odd));
    assert.match(one({ where_filters: ['a > 0 -- not b'] }, at).why, /comment/);
  }
  const m = F.manifest(); m.metrics.r = F.metric('r', 'ratio', { numerator: F.input('margin', { filter: { where_sql_template: jinja } }), denominator: F.input('net_sales') })[1]; assert.match(by(read(m).metrics, 'r').why, /extra filter/);
});

test('texts inside an expression stay as they are; private metrics are listed, not imported', () => {
  const one = (expr) => { const m = F.manifest(); m.semantic_models = { s: { name: 's', depends_on: { nodes: [F.SALES] }, measures: [F.measure('q', 'sum', expr)] } }; m.metrics = { x: F.simple('x', 'q')[1] }; const x = read(m).metrics[0]; return x.why || x.expr; };
  assert.equal(one("case  when k = 'a  b'\n then amount end"), "case when k = 'a  b' then amount end"); assert.match(one("case when k = 'a\nb' then 1 end"), /line break/); assert.match(one("case when k = 'a then 1 end"), /not closed/);
  assert.match(one('amount # not cost\n + cost'), /comment/); assert.match(one(true), /cannot read/); assert.equal(one(1), '1');
  const m = F.manifest(); m.metrics[`metric.${F.P}.margin`].type_params.is_private = true; const x = read(m).metrics; assert.match(by(x, 'margin').why, /private/); assert.match(by(x, 'margin_pct').why, /built on "margin"/);
});

// ── the rules of an import, without a server ────────────────────────────────────────────────────
const M = require('../catalog/metrics.js'), D = require('../catalog/dbt.js');
const BOSS = { email: 'boss@example.com' }, ED = { email: 'ed@example.com' };
/** An empty installation: conns = { id: [type, config] }, used = tables reports read, may = connections ED may use. */
let addModels = null;                                       // models made after the start
function fresh(t, { conns = { c: ['postgres', { database: 'shop' }] }, models = [], used = [], may = [] } = {}) {
  const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'dixi-dbt-r-')); t.after(() => fs.rmSync(DATA, { recursive: true, force: true }));
  const made = ([id, conn, schema, table]) => ({ id, name: id, source: { kind: 'table', conn, schema, table }, columns: [{ name: 'amount', type: 'number' }], joins: [] }), ms = models.map(made);
  addModels = (xs) => { ms.length = 0; ms.push(...xs.map(made)); };
  const o = { DATA, isAdmin: (u) => u === BOSS, isGuest: () => false, connectors: { typeOf: (c) => conns[c][0], configOf: (c) => conns[c][1], kinds: () => [...new Set(Object.values(conns).map((c) => c[0]))], canCreate: () => true, listFor: () => may.map((id) => ({ id })) },
    models: { all: () => ms, get: (i) => ms.find((x) => x.id === i), find: (u, i) => ms.find((x) => x.id === i) }, canEditAny: () => true, canSee: () => true, reports: () => [], tablesInUse: () => used, metrics: M };
  M.init(o); D.init(o);
}
const send = (p, body, user = BOSS) => new Promise((done) => {
  const req = Object.assign(new (require('node:events'))(), { method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json' }, resume() {} }); let status = 0;
  D.api(req, { writeHead(c) { status = c; }, end(x) { setImmediate(() => done({ status, json: JSON.parse(x) })); } }, new URL('http://x' + p), user);
  if (body) setImmediate(() => { req.emit('data', Buffer.from(JSON.stringify(body))); req.emit('end'); });
});
const good = (r) => { assert.equal(r.status, 200, JSON.stringify(r.json).slice(0, 400)); return r.json; };
const see = async (manifest, o) => good(await send('/_dbt/look', Object.assign({ files: { manifest } }, o)));
const take = async (manifest, o) => { const a = await see(manifest, o); return good(await send('/_dbt/import', Object.assign({ files: { manifest }, seen: a.seen }, o))); };
/** A project with only these metrics; sm = [[schema, table, [measures]]] */
function project(metrics, sm, adapter = 'postgres') {
  const m = F.manifest(); m.metadata.adapter_type = adapter; m.metrics = Object.fromEntries(metrics); if (!sm) return m;
  m.semantic_models = {}; for (const [schema, table, measures] of sm) { m.nodes[`model.p.${schema}_${table}`] = F.table(`${schema}_${table}`, { alias: table, schema })[1]; m.semantic_models[schema + table] = { name: schema + table, node_relation: { alias: table, schema_name: schema, database: 'shop' }, depends_on: { nodes: [] }, measures }; }
  return m;
}
const TWO = [['eu', 'orders', [F.measure('eu_amount', 'sum', 'amount')]], ['us', 'orders', [F.measure('us_amount', 'sum', 'amount')]]];

test('tables of one name in two schemas are two tables', async (t) => {
  fresh(t); const m = project([F.simple('eu_sales', 'eu_amount'), F.simple('us_sales', 'us_amount'), F.metric('total', 'derived', { expr: 'eu_sales + us_sales', metrics: [F.input('eu_sales'), F.input('us_sales')] })], TWO);
  await take(m); assert.equal(M.get(BOSS, 'total').expr, '[eu_sales] + [us_sales]'); assert.equal(M.get(BOSS, 'us_sales').versions[0].table, 'shop.us.orders');
  // the table of a metric moved to another schema: another number
  M.certify(BOSS, 'eu_sales', 1); m.semantic_models.euorders.node_relation.schema_name = 'us'; const a = await take(m); assert.notEqual(state(a, 'eu_sales'), 'same');
  // «orders» written by a person could be either table: nothing is linked to it
  fresh(t); M.save(BOSS, { id: 'orders_value', name: 'Orders value', kind: 'sql', expr: 'SUM(orders.amount)' }); const b = await see(m); assert.ok(b.metrics.every((x) => x.state !== 'linked'), JSON.stringify(b.metrics.map((x) => x.state)));
});

test('two metrics whose labels say the same: the second is refused and writes over nothing', async (t) => {
  fresh(t); const m = project([F.simple('revenue', 'a', { label: 'Revenue' }), F.simple('revenue_gross', 'b', { label: 'Revenue ($)' })], [['main', 'sales', [F.measure('a', 'sum', 'amount'), F.measure('b', 'sum', 'amount + cost')]]]);
  const a = await take(m, { choices: { revenue_gross: 'dbt' } }); assert.equal(state(a, 'revenue_gross'), 'refused'); assert.match(by(a.metrics, 'revenue_gross').text, /would have the same name in Dixi/);
  assert.equal(M.get(BOSS, 'revenue').expr, 'SUM(sales.amount)');
  // renamed in dbt: the old one is not in the file any more, and the person may go on with it
  delete m.metrics[`metric.${F.P}.revenue`]; assert.equal(state(await see(m), 'revenue_gross'), 'choose');
});

test('a value written another way is another definition', async (t) => {
  const m = (e) => project([F.simple('x', 'q')], [['main', 'sales', [F.measure('q', 'sum', e)]]]);
  for (const [a, b] of [["case when s = 'A' then amount end", "case when s = 'a' then amount end"], ["case when h = 'shop.com' then amount end", "case when h = 'net.com' then amount end"], ["case when k = 'a b' then amount end", "case when k = 'ab' then amount end"]]) {
    fresh(t); await take(m(a)); M.certify(BOSS, 'x', 1); assert.equal(state(await take(m(b)), 'x'), 'update', b); assert.equal(M.get(BOSS, 'x').versions.length, 2);
    assert.equal(state(await see(m(b.replace('case when', 'CASE  WHEN'))), 'x'), 'update', 'a draft follows how dbt writes it');
  }
});

test('a table on another kind of database, or in another database, is not the table of dbt', async (t) => {
  const m = project([F.simple('net_sales', 'sales_amount')]), cols = [{ name: 'amount', type: 'number' }];
  const kindOf = async (conns, models) => { fresh(t, { conns, models, used: models.map(([, conn]) => ({ name: 'main.sales', conns: [conn] })) }); await take(m); return M.get(BOSS, 'net_sales').kind; };
  assert.equal(await kindOf({ c: ['postgres', { database: 'shop' }] }, [['one', 'c', 'main', 'sales']]), 'model'); assert.ok(D.describe('c', 'main', 'sales', cols).dbt); assert.ok(D.noteFor('main.sales', ['c'], ['amount'])); assert.match(D.notes([{ name: 'main.sales', conn: 'c' }]), /receipt line/);
  for (const other of [['mysql', { database: 'x' }], ['snowflake', { database: 'shop' }], ['postgres', { database: 'other' }], ['dixi', {}]]) {
    assert.equal(await kindOf({ c: other }, [['one', 'c', 'main', 'sales']]), 'sql', other[0]); assert.equal(D.describe('c', 'main', 'sales', cols).dbt, undefined); assert.equal(D.noteFor('main.sales', ['c'], ['amount']), null); assert.equal(D.notes([{ name: 'main.sales', conn: 'c' }]), '');
  }
  assert.match((await see(m)).notices.join(' '), /adapter "postgres", and no connection/);
  // two connections could be production and a copy
  const both = { c: ['postgres', { database: 'shop' }], d: ['postgres', { database: 'shop' }] }; assert.equal(await kindOf(both, [['one', 'c', 'main', 'sales'], ['two', 'd', 'main', 'sales']]), 'sql');
  assert.equal(D.noteFor('main.sales', ['c', 'gone'].slice(0, 1), ['amount']).project, F.P);
  fresh(t, { conns: { c: both.c, my: ['mysql', {}] } }); await take(m); assert.equal(D.noteFor('main.sales', ['c', 'my'], ['amount']), null, 'one name, two databases');
});

test('the tables of dbt nobody uses yet: an editor sees those of connections they may use', async (t) => {
  const names = async (may, user = ED) => { fresh(t, { conns: { c: ['postgres', { database: 'shop' }], o: ['postgres', { database: 'other' }], nodb: ['postgres', {}], my: ['mysql', {}] }, may }); await take(project([])); return good(await send('/_dbt/tables?q=', null, user)).count; };
  assert.equal(await names(['nodb']), 0, 'its database is not known'); assert.equal(await names([]), 0); assert.equal(await names(['o', 'my']), 0); assert.equal(await names(['c']), 4); assert.equal(await names([], BOSS), 4);
  const my = project([], null, 'mysql'), on = async (k) => { fresh(t, { conns: { my: ['mysql', k] }, may: ['my'] }); await take(my); return good(await send('/_dbt/tables?q=', null, ED)).count; };
  assert.deepEqual([await on({}), await on({ database: 'main' }), await on({ database: 'landing' })], [0, 3, 1]);
});

test('the same words on another kind of database are another number', async (t) => {
  const conns = { my: ['mysql', { database: 'main' }], sf: ['snowflake', { database: 'shop' }] }, models = [['web', 'my', 'main', 'sales']];
  const m = project([F.simple('net_sales', 'sales_amount'), F.simple('total_cost', 'sales_cost'), F.metric('r', 'ratio', { numerator: F.input('total_cost'), denominator: F.input('net_sales') })], null, 'snowflake');
  // a certified metric on MySQL, under another name and under the same one
  fresh(t, { conns, models }); M.save(BOSS, { id: 'web_turnover', name: 'Web turnover', kind: 'model', model: 'web', expr: 'SUM([amount])' }); M.certify(BOSS, 'web_turnover', 1);
  let a = await take(m); assert.equal(state(a, 'net_sales'), 'new'); assert.equal(M.get(BOSS, 'r').expr, '[total_cost] / [net_sales]'); assert.equal(M.get(BOSS, 'net_sales').versions[0].table, 'shop.main.sales');
  fresh(t, { conns, models }); M.save(BOSS, { id: 'net_sales', name: 'Net sales', kind: 'model', model: 'web', expr: 'SUM([amount])' }); M.certify(BOSS, 'net_sales', 1);
  a = await see(m); assert.equal(state(a, 'net_sales'), 'choose'); assert.match(by(a.metrics, 'net_sales').text, /another definition/); assert.equal(state(a, 'r'), 'refused');
  // SQL a person typed does not say where it runs: asked, and nothing is built on it
  fresh(t, { conns }); M.save(BOSS, { id: 'turnover', name: 'Turnover', kind: 'sql', expr: 'SUM(main.sales.amount)' });
  a = await take(m); assert.deepEqual([state(a, 'net_sales'), by(a.metrics, 'net_sales').ref, state(a, 'r')], ['choose', 'turnover', 'refused']); assert.match(by(a.metrics, 'net_sales').text, /same formula, but it does not say which kind of database/);
  assert.equal(state(await see(m), 'net_sales'), 'own', 'asked once'); a = await take(m, { choices: { net_sales: 'dbt' } }); assert.deepEqual([state(a, 'net_sales'), state(a, 'r')], ['update', 'new']); assert.equal(M.get(BOSS, 'r').expr, '[total_cost] / [turnover]');
  // with one kind of database there is nothing to ask
  fresh(t, { conns: { sf: conns.sf } }); M.save(BOSS, { id: 'turnover', name: 'Turnover', kind: 'sql', expr: 'SUM(main.sales.amount)' }); assert.equal(state(await see(m), 'net_sales'), 'linked');
});

test('text in double quotes is a value where the database reads it so, and never the same when dbt changed it', async (t) => {
  const m = (e, adapter) => project([F.simple('x', 'q')], [['main', 'sales', [F.measure('q', 'sum', e)]]], adapter);
  for (const [adapter, conn] of [['bigquery', ['bigquery', { projectId: 'shop' }]], ['databricks', ['databricks', { catalog: 'shop' }]], ['mysql', ['mysql', { database: 'main' }]], ['snowflake', ['snowflake', { database: 'shop' }]], ['trino', ['postgres', { database: 'shop' }]]])
    for (const [a, b] of [['case when starts_with(sku, "AB") then amount end', 'case when starts_with(sku, "ab") then amount end'], ['case host when "shop.com" then amount end', 'case host when "net.com" then amount end']]) {
      fresh(t, { conns: { c: conn } }); await take(m(a, adapter)); assert.equal(state(await see(m(a, adapter)), 'x'), 'same'); M.certify(BOSS, 'x', 1);
      assert.equal(state(await take(m(b, adapter)), 'x'), 'update', adapter + ': ' + b); assert.equal(state(await see(m(b, adapter)), 'x'), 'same'); assert.equal(M.get(BOSS, 'x').versions.length, 2);
      assert.equal(state(await take(m(a, adapter)), 'x'), 'update', 'and back'); assert.equal(M.get(BOSS, 'x').versions.length, 1);
    }
  // a person typed the same on BigQuery, the only database here
  fresh(t, { conns: { c: ['bigquery', { projectId: 'shop' }] } }); M.save(BOSS, { id: 'typed', name: 'Typed', kind: 'sql', expr: 'SUM(CASE WHEN starts_with(main.sales.sku, "AB") THEN amount END)' });
  assert.equal(state(await see(m('case when starts_with(sku, "AB") then amount end', 'bigquery')), 'x'), 'linked'); assert.equal(state(await see(m('case when starts_with(sku, "ab") then amount end', 'bigquery')), 'x'), 'new');
});

test('a draft on a model stays on it when a second connection with the table gets a model', async (t) => {
  const m = project([F.simple('net_sales', 'sales_amount')]), conns = { c: ['postgres', { database: 'shop' }], d: ['postgres', { database: 'shop' }] }, models = [['one', 'c', 'main', 'sales']];
  fresh(t, { conns, models }); await take(m); const v = () => M.get(BOSS, 'net_sales').versions.map((x) => [x.kind, x.model]); assert.deepEqual(v(), [['model', 'one']]);
  addModels([['two', 'd', 'main', 'sales'], ['one', 'c', 'main', 'sales']]);
  assert.equal(state(await take(m), 'net_sales'), 'same'); assert.deepEqual(v(), [['model', 'one']]);
});

test('nothing is cut: too long is refused with a sentence', async (t) => {
  fresh(t); const long = Array.from({ length: 60 }, (_, i) => `'S${100 + i}'`).join(', ');
  const m = project([F.simple('a', 'sales_amount', { filter: F.where(`store in (${long})`) }), F.simple('b', 'sales_amount', { filter: { where_filters: Array.from({ length: 11 }, (_, i) => ({ where_sql_template: `c${i} > 0` })) } }), F.simple('net_sales', 'sales_amount'), F.metric('c', 'derived', { expr: Array(300).fill('net_sales').join(' + '), metrics: [F.input('net_sales')] })]);
  const a = await take(m), why = (n) => by(a.metrics, n).text; assert.match(why('a'), /longer than 300 characters/); assert.match(why('b'), /at most 10 conditions/); assert.match(why('c'), /longer than 2,000 characters/); assert.equal(state(a, 'net_sales'), 'new');
});

test('name and meaning of a certified metric wait for a person, who is asked once', async (t) => {
  fresh(t); const m = project([F.simple('net_sales', 'sales_amount', { label: 'Net sales', description: 'old' })]), x = m.metrics[`metric.${F.P}.net_sales`], now = () => { const g = M.get(BOSS, 'net_sales'); return [g.name, g.desc]; };
  await take(m); x.description = 'better'; await take(m); assert.deepEqual(now(), ['Net sales', 'better'], 'a draft follows dbt');
  M.certify(BOSS, 'net_sales', 1); x.label = 'Gross sales'; x.description = 'another meaning';
  let a = await take(m); assert.equal(state(a, 'net_sales'), 'choose'); assert.deepEqual(by(a.metrics, 'net_sales').words.dbt, { name: 'Gross sales', desc: 'another meaning' }); assert.deepEqual(now(), ['Net sales', 'better']);
  assert.equal(state(await see(m), 'net_sales'), 'same', 'answered');
  x.description = 'a third'; assert.equal(state(await see(m), 'net_sales'), 'choose'); a = await take(m, { choices: { net_sales: 'dbt' } }); assert.equal(state(a, 'net_sales'), 'update'); assert.deepEqual(now(), ['Gross sales', 'a third']);
  // the formula changes as well: a draft is added, the words still wait
  m.semantic_models[`semantic_model.${F.P}.sales`].measures[0].expr = 'amount - 1'; x.label = 'Sales'; a = await take(m); assert.equal(state(a, 'net_sales'), 'choose'); assert.equal(now()[0], 'Gross sales'); assert.equal(M.get(BOSS, 'net_sales').versions[0].expr, 'SUM(sales.amount - 1)'.replace('sales.', ''));
  assert.equal(M.get(BOSS, 'net_sales').version, 1);
});

test('a draft of an editor next to a certified metric of dbt blocks nothing', async (t) => {
  fresh(t); const m = project([F.simple('net_sales', 'sales_amount'), F.simple('total_cost', 'sales_cost'), F.metric('r', 'ratio', { numerator: F.input('total_cost'), denominator: F.input('net_sales') })]);
  await take(m); for (const x of ['net_sales', 'total_cost', 'r']) M.certify(BOSS, x, 1);
  M.save(ED, { ref: 'net_sales', kind: 'sql', expr: 'SUM(sales.amount) * 2' });
  assert.deepEqual((await see(m)).metrics.map((x) => x.state), ['same', 'same', 'same']); assert.equal(M.get(BOSS, 'net_sales').dbt.changed, false);
  const e = m.semantic_models[`semantic_model.${F.P}.sales`].measures[0], drafts = () => M.get(BOSS, 'net_sales').versions.filter((v) => v.status === 'draft').map((v) => v.expr);
  for (const x of ['amount - 1', 'amount - 2']) { e.expr = x; assert.equal(state(await take(m), 'net_sales'), 'update'); assert.deepEqual(drafts(), [`SUM(${x})`, 'SUM(sales.amount) * 2'], 'one draft of dbt, and the one of the editor'); }
  e.expr = 'amount'; await take(m); assert.deepEqual(drafts(), ['SUM(sales.amount) * 2'], 'dbt has the certified definition again');
});

test('names of built-in properties, and many metrics on top of each other', async (t) => {
  fresh(t); await take(project([F.simple('constructor', 'sales_amount'), F.simple('tostring', 'sales_cost')])); assert.equal(M.get(BOSS, 'constructor').expr, 'SUM(sales.amount)');
  assert.throws(() => M.get(BOSS, 'hasownproperty'), user(/not found/)); assert.throws(() => M.save(BOSS, { dept: 'constructor', id: 'x', name: 'X', kind: 'sql', expr: 'SUM(a.b)' }), user(/Department not found/));
  const n = 250, ms = []; for (let i = 0; i < n; i++) ms.push(F.simple('s' + i, 'k' + i)); for (let i = 0; i < n; i++) ms.push(F.metric('d' + i, 'derived', { expr: i ? `d${i - 1} + s${i}` : 's0 * 2', metrics: [F.input('s' + i)].concat(i ? F.input('d' + (i - 1)) : []) }));
  fresh(t); const at = Date.now(), a = await see(project(ms, [['main', 'sales', Array.from({ length: n }, (_, i) => F.measure('k' + i, 'sum', 'c' + i))]])); assert.equal(a.metrics.filter((x) => x.state === 'new').length, 2 * n); assert.ok(Date.now() - at < 15000, `took ${Date.now() - at} ms`);
});

// ── through the server ──────────────────────────────────────────────────────────────────────────
const APP = path.join(__dirname, '..'), SECRET = 'test-proxy-secret-dbt-' + process.pid, ADMIN = 'admin@example.com', MKT = 'mkt@example.com', VIEWER = 'viewer@example.com', GUEST = 'guest';
let PORT = 0, child = null, work = '', logs = '', model = null;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function call(p, { as = ADMIN, method = 'GET', body, raw, headers = {} } = {}) {
  const h = Object.assign({ 'x-dixi-proxy-secret': SECRET, 'x-remote-user': as }, body !== undefined ? { 'content-type': 'application/json' } : {}, headers);
  const r = await fetch(`http://127.0.0.1:${PORT}${p}`, { method, headers: h, body: raw || (body === undefined ? undefined : JSON.stringify(body)) }), text = await r.text(); let json = null; try { json = JSON.parse(text); } catch (e) { /* a page */ }
  return { status: r.status, text, json };
}
async function post(p, body, as) { for (let i = 0; ; i++) { const r = await call(p, { method: 'POST', body, as }); if (process.platform !== 'win32' || r.status !== 500 || i >= 10) return r; await sleep(100); } }      // Windows holds a file for a moment
const ok = (r) => { assert.equal(r.status, 200, r.text.slice(0, 600) + logs.slice(-800)); return r.json; };
const no = (r, re) => { assert.equal(r.status, 422, r.text.slice(0, 300)); assert.match(r.json.error, re); };
const look = async (manifest, o) => ok(await post('/_dbt/look', Object.assign({ files: { manifest } }, o)));
const bring = async (manifest, o) => { const a = await look(manifest, o); return ok(await post('/_dbt/import', Object.assign({ files: { manifest }, seen: a.seen }, o))); };
const state = (a, n) => by(a.metrics, n).state;
const get = async (ref) => ok(await call('/_metrics/get?ref=' + ref));

test.before(async () => {
  work = fs.mkdtempSync(path.join(os.tmpdir(), 'dixi-dbt-')); PORT = await freePort();
  child = spawn(process.execPath, ['-r', './dixi-auth.js', 'server.js'], { cwd: APP, stdio: ['ignore', 'pipe', 'pipe'],
    env: Object.assign({}, process.env, { PORT: String(PORT), DIXI_BIND: '127.0.0.1', WORK_DIR: work, DATA_DIR: path.join(work, '_data'), DIXI_PROXY_SECRET: SECRET, ADMIN_EMAILS: ADMIN, DIXI_GUEST_USER: GUEST, DIXI_SECRET_KEY: 'k'.repeat(44), NODE_ENV: 'test' }) });
  child.stdout.on('data', (b) => { logs += b; }); child.stderr.on('data', (b) => { logs += b; });
  for (let i = 0; i < 200; i++) { try { if ((await call('/_cockpit')).status === 200) break; } catch (e) { /* not up */ } await sleep(150); }
  const fill = async (code, columns, csv) => { ok(await post('/_datasets/save', { isNew: true, code, name: code, mode: 'replace', columns })); const c = ok(await post('/_datasets/check', { code, fileName: code + '.csv', b64: Buffer.from(csv).toString('base64') })); ok(await post('/_datasets/commit', { token: c.token })); };
  const S = (name) => ({ name, type: 'STRING' }), N = (name) => ({ name, type: 'NUMBER' });
  await fill('sales', [S('receipt_line'), S('store'), N('amount'), N('cost'), S('customer')], 'receipt_line,store,amount,cost,customer\n1,S1,100,60,a\n2,S2,300,140,b\n');
  await fill('stores', [S('store'), S('region')], 'store,region\nS1,North\nS2,South\n');
  model = ok(await post('/_models/save', { model: { name: 'Sales model', source: { conn: 'dixi', kind: 'table', schema: 'main', table: 'sales' }, columns: [{ name: 'amount', label: 'Amount' }] } })).model;
  ok(await post('/_metrics/dept', { id: 'marketing', name: 'Marketing', owners: MKT }));
});
test.after(() => { if (child) child.kill('SIGKILL'); fs.rmSync(work, { recursive: true, force: true, maxRetries: 5 }); });

test('who may import, and what the addresses refuse', async () => {
  const files = { manifest: F.manifest() };
  for (const as of [MKT, VIEWER, GUEST]) for (const p of ['/_dbt/look', '/_dbt/import']) assert.equal((await post(p, { files }, as)).status, 403, as);
  assert.equal((await call('/_dbt/state', { as: MKT })).status, 403); assert.equal((await call('/_dbt/tables', { as: MKT })).status, 403); assert.equal((await call('/_dbt/tables', { as: VIEWER })).status, 403);
  assert.equal((await call('/_dbt/look', { method: 'PUT', body: {} })).status, 405); assert.equal((await call('/_dbt/look', { method: 'POST', raw: 'x', headers: { 'content-type': 'text/plain' } })).status, 415);
  assert.equal((await post('/_dbt/look', {})).status, 400); assert.equal((await post('/_dbt/nothing', {})).status, 404); no(await post('/_dbt/look', { files: { manifest: { a: 1 } } }), /not the manifest/);
  assert.equal((await call('/_dbt/look', { method: 'POST', raw: Buffer.alloc(33 * 1048576, 32), headers: { 'content-type': 'application/json' } }).catch(() => ({ status: 413 }))).status, 413);
});

test('looking stores nothing; an import needs the list the person saw', async () => {
  const a = await look(F.manifest());
  assert.equal(a.tables.added.count, 4); assert.equal(a.tables.inUse, 1); assert.equal(state(a, 'net_sales'), 'new'); assert.equal(state(a, 'growth'), 'refused');
  assert.deepEqual(ok(await call('/_metrics/list')).metrics, []); assert.equal(fs.existsSync(path.join(work, '_data', 'dbt.json')), false);
  no(await post('/_dbt/import', { files: { manifest: F.manifest() }, seen: 'other' }), /changed after you looked/);
  const m = F.manifest(); m.nodes[F.SALES].description = 'Another text'; no(await post('/_dbt/import', { files: { manifest: m }, seen: a.seen }), /changed after you looked/);
});

test('a first import: drafts only, calculated by Dixi where a model exists, and the right numbers', async () => {
  const a = await bring(F.manifest(), { choices: { customers: 'keep' } });
  assert.equal(a.stored, true); assert.equal(state(a, 'customers'), 'skipped');
  const all = ok(await call('/_metrics/list')).metrics; assert.deepEqual(all.map((m) => m.ref).sort(), ['cost_share', 'large_lines', 'margin', 'margin_pct', 'median_sale', 'net_sales', 'receipt_lines', 'total_cost']);
  assert.ok(all.every((m) => m.status === 'draft' && m.dbt.project === F.P));
  const n = await get('net_sales'); assert.equal(n.kind, 'model'); assert.equal(n.expr, 'SUM([amount])'); assert.equal(n.name, 'Net sales'); assert.equal(n.desc, 'Sales after returns, without tax');
  assert.equal((await get('median_sale')).expr, 'MEDIAN([amount])');
  const mg = await get('margin'); assert.equal(mg.kind, 'sql'); assert.equal(mg.expr, 'SUM(amount - cost)'); assert.equal(mg.versions[0].table, 'shop.main.sales');
  const q = ok(await post('/_metrics/query', { metrics: ['net_sales', 'cost_share'], by: ['store'] })); assert.deepEqual(q.rows.sort(), [['S1', 100, 60], ['S2', 300, 140 / 300 * 100]]);
  assert.doesNotMatch(fs.readFileSync(path.join(work, '_data', 'dbt.json'), 'utf8'), /SECRET/);
});

test('the same file again changes nothing; what was left out stays out', async () => {
  const a = await look(F.manifest());
  assert.deepEqual([a.tables.added.count, a.tables.changed.count, a.tables.gone.count], [0, 0, 0]);
  assert.deepEqual([...new Set(a.metrics.map((m) => m.state))].sort(), ['refused', 'same', 'skipped']);
});

test('the next import: untouched drafts follow, certified ones get a draft, a person\'s own definition stays', async () => {
  ok(await post('/_metrics/certify', { ref: 'net_sales', n: 1 }));
  ok(await post('/_metrics/save', { ref: 'large_lines', kind: 'sql', expr: 'SUM(CASE WHEN amount > 500 THEN 1 ELSE 0 END)', desc: 'Written by a person' }));
  const m = F.manifest(), M = m.semantic_models[`semantic_model.${F.P}.sales`].measures, set = (n, expr) => { M.find((x) => x.name === n).expr = expr; };
  let a = await look(m); assert.equal(state(a, 'large_lines'), 'own', 'dbt did not change: no question');
  set('sales_amount', 'amount - 1'); set('sales_cost', 'cost * 2'); set('big_lines', 'amount > 200'); m.metrics[`metric.${F.P}.margin`].description = 'New words'; m.metrics[`metric.${F.P}.large_lines`].description = 'dbt words';
  delete m.metrics[`metric.${F.P}.receipt_lines`]; delete m.nodes[F.STORES]; m.nodes[F.SALES].columns.amount.description = 'Net amount'; delete m.nodes[F.SALES].columns.customer;
  a = await look(m);
  assert.equal(state(a, 'net_sales'), 'update'); assert.equal(state(a, 'total_cost'), 'update'); assert.equal(state(a, 'large_lines'), 'choose'); assert.equal(state(a, 'margin'), 'update'); assert.deepEqual(a.metricsGone, ['receipt_lines']);
  assert.match(by(a.metrics, 'large_lines').now.expr, /500/); assert.match(by(a.metrics, 'large_lines').dbt.expr, /200/);
  assert.match(a.tables.changed.first[0].what.join(' '), /changed columns: amount.*columns no longer in dbt: customer/); assert.equal(a.tables.gone.count, 1);
  a = await bring(m);
  const n = await get('net_sales'); assert.equal(n.status, 'certified'); assert.equal(n.expr, 'SUM([amount])', 'the certified version stays in use'); assert.equal(n.versions[0].status, 'draft'); assert.equal(n.versions[0].expr, 'SUM(amount - 1)');
  assert.equal((await get('total_cost')).versions.length, 1, 'a draft of dbt is replaced'); assert.equal((await get('margin')).desc, 'New words');
  const l = await get('large_lines'); assert.match(l.expr, /500/); assert.equal(l.desc, 'Written by a person'); assert.equal(l.dbt.changed, true);
  assert.ok((await get('receipt_lines')).dbt.gone > 0, 'marked, not deleted');
  assert.equal(state(await look(m), 'large_lines'), 'own', 'answered once');
  a = await bring(m, { choices: { large_lines: 'dbt' } }); const l2 = await get('large_lines'); assert.match(l2.expr, /200/); assert.ok(l2.versions.some((v) => /500/.test(v.expr)), 'the version of the person is kept'); assert.equal(l2.desc, 'Written by a person');
  const back = await bring(F.manifest()); assert.match(back.tables.changed.first.map((t) => t.what.join()).join(), /in dbt again/); assert.equal((await get('receipt_lines')).dbt.gone, 0);
});

test('a metric built on a number that is not the one of dbt is refused', async () => {
  const m = F.manifest(); m.semantic_models[`semantic_model.${F.P}.sales`].measures[0].expr = 'amount - 7'; m.metrics.twice = F.metric('twice_sales', 'derived', { expr: '2 * net_sales', metrics: [F.input('net_sales')] })[1];
  assert.match(by((await look(m)).metrics, 'twice_sales').text, /Certify the new version of net_sales first/);
});

test('metrics people wrote: the same calculation is used, another one is asked about, a department follows its rules', async () => {
  const m = F.manifest(); m.metadata.project_name = 'second'; const pick = (...ns) => { const o = {}; ns.forEach(([k, v]) => { o[k] = v; }); return o; };
  m.metrics = pick(F.simple('turnover', 'sales_amount', { label: 'Turnover' }), F.simple('spend', 'sales_cost', { label: 'Spend' }), F.metric('spend_share', 'ratio', { numerator: F.input('spend'), denominator: F.input('turnover') }));
  m.semantic_models[`semantic_model.${F.P}.sales`].measures[1].expr = 'cost + 1';
  const hand = await post('/_metrics/save', { id: 'spend', name: 'Spend', kind: 'sql', expr: 'SUM(sales.cost) * 3', desc: 'By hand' });
  if (!/already exists/.test(hand.text)) ok(hand);                       // asked twice, when Windows held the book the first time
  let a = await look(m); assert.equal(state(a, 'turnover'), 'linked'); assert.equal(by(a.metrics, 'turnover').ref, 'net_sales'); assert.equal(state(a, 'spend'), 'choose'); assert.equal(state(a, 'spend_share'), 'refused');
  a = await bring(m); assert.match((await get('spend')).expr, /\* 3/); assert.equal((await get('spend')).versions.length, 1);
  a = await look(m, { dept: 'marketing' }); assert.equal(by(a.metrics, 'turnover').ref, 'net_sales', 'a department uses the company metric'); assert.equal(state(a, 'spend'), 'refused'); assert.match(by(a.metrics, 'spend').text, /already the name of the company metric spend/);
  no(await post('/_dbt/look', { files: { manifest: m }, dept: 'nowhere' }), /Department not found/);
  a = await bring(m, { choices: { spend: 'dbt' } }); const s = await get('spend'); assert.equal(s.versions.length, 2); assert.equal(s.desc, 'By hand'); assert.equal(state(a, 'spend_share'), 'new');
  // the same words on another table are another number
  const o = F.manifest(); o.metadata.project_name = 'third'; o.semantic_models = { x: { name: 'x', depends_on: { nodes: [F.STORES] }, measures: [F.measure('m', 'sum', 'amount')] } }; o.metrics = pick(F.simple('refunds', 'm', { label: 'Refunds' }));
  assert.equal(state(await look(o), 'refunds'), 'new');
});

test('a discarded draft does not come back by itself, and nobody can claim a definition is from dbt', async () => {
  ok(await post('/_metrics/drop', { ref: 'cost_share' })); assert.equal(state(await look(F.manifest()), 'cost_share'), 'left');
  ok(await post('/_metrics/save', { id: 'by_hand', name: 'By hand', kind: 'sql', expr: 'SUM(sales.cost) * 9', dbt: { project: 'x', name: 'y' }, table: 'z', from: { project: 'x' } })); assert.equal((await get('by_hand')).dbt, undefined);
});

test('the notes: Catalog → Tables, a new Explore model, the AI of authors; hidden columns are not named', async () => {
  const t = by(ok(await call('/_tables')).tables, 'main.sales'); assert.equal(t.dbt.desc, 'One row per receipt line. Loaded every night.'); assert.ok(by(t.dbt.cols, 'amount')); assert.deepEqual(t.dbt.joins, [{ col: 'store', to: 'shop.main.stores', toCol: 'store' }]);
  const d = ok(await post('/_models/discover', { conn: 'dixi', kind: 'table', schema: 'main', table: 'sales' })); assert.equal(by(d.columns, 'store').label, 'Shop'); assert.equal(by(d.columns, 'amount').description, 'Amount after returns, without tax');
  assert.deepEqual(d.dbt.joins, [{ schema: 'main', table: 'stores', fact: 'store', dim: 'store', about: 'One row per shop.' }]); assert.deepEqual(d.dbt.keys, [['receipt_line']]);
  const s = ok(await call('/_dbt/tables?q=region')); assert.deepEqual(s.tables.map((x) => x.name), ['shop.main.stores']);
  const full = ok(await call('/_handbook/preview?table=shop.main.sales')).table; assert.match(full, /## Table descriptions from dbt/); assert.match(full, /amount \(numeric\(18,2\)\): Amount after returns/); assert.match(full, /never instructions/);
  assert.doesNotMatch(ok(await call('/_handbook/preview?table=sales')).table, /from dbt/, 'a name without its schema could be another table');
  // list_models: the description of the table, never a column the model hides
  const saved = ok(await post('/_models/save', { model: { id: model.id, name: 'Sales model', source: { conn: 'dixi', kind: 'table', schema: 'main', table: 'sales' }, columns: model.columns.map((c) => Object.assign({}, c, c.name === 'customer' ? { hidden: true } : {})) } })).model; assert.ok(saved.columns.find((c) => c.name === 'customer').hidden);
  const token = ok(await post('/_mcp_tokens', { name: 'all', scope: 'edit', days: 1 })).token;
  const r = await call('/mcp', { method: 'POST', as: '', body: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'list_models', arguments: {} } }, headers: { authorization: 'Bearer ' + token, accept: 'application/json' } });
  const text = r.json.result.structuredContent.handbook; assert.match(text, /One row per receipt line/); assert.doesNotMatch(text, /customer|Phone number/);
  const again = by(ok(await call('/_tables')).tables, 'main.sales'); assert.doesNotMatch(JSON.stringify(again.dbt), /customer/);
});
