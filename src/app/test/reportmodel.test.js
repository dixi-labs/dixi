// What the numbers of a report mean (reportmodel.js, query/metric.js), the differences found at a refresh (reportchecks.js)
// and the formulas read from SQL (query/lineage.js). Pure functions.   cd app && node --test test/reportmodel.test.js
'use strict';
const CR = require('../reports/changereview.js');
const test = require('node:test');
const assert = require('node:assert/strict');
const RM = require('../reports/reportmodel.js');
const M = require('../query/metric.js');
const L = require('../query/lineage.js');
const CK = require('../reports/reportchecks.js');

const SQL = {
  trend: "SELECT DATE_TRUNC(f.sale_date, MONTH) AS month, s.region, SUM(f.net_amount) AS revenue, COUNT(DISTINCT f.order_id) AS orders, AVG(f.discount) AS disc FROM sales.fact_sales f JOIN sales.dim_store s ON f.store_id = s.store_id WHERE f.status = 'completed' AND f.sale_date >= '{{from}}' AND f.sale_date BETWEEN DATE '2025-01-01' AND DATE '2026-01-01' GROUP BY 1, 2",
  stores: 'WITH a AS (SELECT f.store_id, SUM(f.net_amount) AS rev FROM sales.fact_sales f GROUP BY f.store_id) SELECT s.store, a.rev AS revenue FROM a JOIN sales.dim_store s ON a.store_id = s.store_id',
};
const read = (l) => L.read(SQL[l], 'bigquery');
const model = () => ({ scope: ['Completed orders only'], columns: { region: { label: 'Region', use: 'filter' }, month: { use: 'breakdown' }, revenue: { label: 'Revenue' }, orders: { label: 'Orders', notAcross: ['category'] } },
  metrics: [{ id: 'revenue', name: 'Revenue', formula: 'SUM([revenue])' }, { id: 'orders', name: 'Orders', formula: 'SUM([Orders])' }, { id: 'basket', name: 'Average basket', formula: 'ROUND([Revenue] / [orders], 2)', format: 'money', good: 'up' }],
  visuals: { k1: ['basket'], tbl: { title: 'Stores', query: 'stores', metrics: ['revenue'] } } });
const spec = (m) => ({ queries: [{ label: 'trend' }, { label: 'stores' }], model: m || model() });
const queries = () => Object.keys(SQL).map((l) => ({ label: l, read: read(l), columns: [] }));

test('SQL: how each column is calculated, and which rows are kept', () => {
  const t = read('trend'), o = Object.fromEntries(t.outputs.map((x) => [x.name, x]));
  assert.equal(o.revenue.expr, 'SUM(fact_sales.net_amount)'); assert.equal(o.revenue.kind, 'sum');
  assert.equal(o.orders.kind, 'distinct'); assert.equal(o.disc.kind, 'ratio'); assert.equal(o.region.kind, 'plain');
  assert.deepEqual(t.filters.filter((f) => f.value).map((f) => f.text), ["fact_sales.status = 'completed'"]);       // not the dates, not the key
  assert.equal(read('stores').outputs.find((x) => x.name === 'revenue').expr, 'SUM(fact_sales.net_amount)', 'followed into the WITH part');
});

test('formulas: columns inside an aggregation, other numbers on their own', () => {
  const m = model(), c = M.compile(m.metrics, m.columns), rows = [{ revenue: 100, orders: '4' }, { revenue: 50, orders: 2 }];
  assert.equal(c.value('basket', rows), 25); assert.equal(c.value('orders', rows), 6); assert.equal(c.value('basket', []), null);
  assert.deepEqual(c.columns('basket').sort(), ['orders', 'revenue']);
  assert.equal(M.text(c.ast('basket')), 'ROUND(SUM([revenue]) / SUM([orders]), 2)');
  const loop = M.compile([{ id: 'a', formula: '[b] + 1' }, { id: 'b', formula: '[a]' }], {});
  assert.throws(() => loop.ast('a'), /refers to itself/);
  assert.equal(M.text(M.compile([{ id: 'x', formula: '(SUM([a]) - SUM([b])) / (SUM([a]) * 2)' }], {}).ast('x')), '(SUM([a]) - SUM([b])) / (SUM([a]) * 2)');
});

test('a package with a wrong block is refused with the reason', () => {
  assert.equal(RM.check({}), null); assert.equal(RM.check(spec()), null);
  const no = (f, re) => { const m = model(); f(m); assert.match(String(RM.check(spec(m))), re); };
  no((m) => { m.metricz = []; }, /"metricz" is not one of/);
  no((m) => { m.metrics[0].formula = 'revenue * 2'; }, /Unknown function or term/);
  no((m) => { m.metrics[2].formula = '[nothing] / 2'; }, /\[nothing\] is not a metric of this report/);
  no((m) => { m.metrics[1].id = 'revenue'; }, /two metrics have the id/);
  no((m) => { m.visuals.k1 = ['gone']; }, /shows "gone"/);
  no((m) => { m.visuals.tbl.query = 'gone'; }, /no query "gone"/);
  no((m) => { m.reconcile = [{ metric: 'revenue', datasets: ['trend'] }]; }, /2 to 5 query labels/);
  no((m) => { m.metrics[0].metric = 'Net Revenue'; }, /must reference a catalog metric/);
  assert.match(RM.check(spec(), '<i data-dixi-info="gone"></i>'), /references the metric "gone"/);
  assert.match(RM.check(spec(), "x = Dixi.metric('gone', rows)"), /references the metric "gone"/);
});

test('the block next to the SQL: the source wins, differences are said', () => {
  const html = "var L = [{ id: 'k1', chart: 'kpi', title: 'Basket card' }]; Dixi.metric('basket', rows)";
  let v = RM.view(spec(), queries(), html);
  const b = v.metrics.find((x) => x.id === 'basket');
  assert.deepEqual(b.source.map((s) => s.text).sort(), ['COUNT(DISTINCT fact_sales.order_id)', 'SUM(fact_sales.net_amount)']);
  assert.deepEqual(b.visuals, ['Basket card']); assert.deepEqual(b.queries, ['trend']); assert.equal(b.calculated, true); assert.equal(v.metrics[1].calculated, false);
  assert.deepEqual(v.warnings, []);
  assert.deepEqual(v.breakdowns.find((x) => x.col === 'region').off, ['Stores'], 'the Stores table has no region column');
  const say = (f, re) => { const m = model(); f(m); v = RM.view(spec(m), queries(), ''); assert.match(v.warnings.map((w) => w.text).join('\n'), re); };
  say((m) => { m.columns.revenue.source = 'SUM(fact_sales.gross_amount)'; }, /the SQL calculates SUM\(fact_sales\.net_amount\)/);
  say((m) => { m.columns.orders.notAcross = ['region']; }, /is not additive across Region/);
  say((m) => { delete m.columns.orders.notAcross; }, /COUNT DISTINCT/);
  say((m) => { m.metrics[0].formula = 'SUM([disc])'; }, /already returns as an average or a ratio/);
  say((m) => { m.metrics[0].formula = 'SUM([margin])'; }, /which no query returns/);
  say((m) => { delete m.scope; }, /filters rows/);
  say((m) => { m.datasets = { trend: { grain: ['month'] } }; }, /its SQL groups by month, region/);
  say((m) => { m.tables = [{ name: 'sales.dim_product' }]; }, /which no query reads/);
  const ok = model(); ok.columns.revenue.source = 'sum(net_amount)'; ok.tables = [{ name: 'fact_sales' }];
  assert.deepEqual(RM.view(spec(ok), queries(), '').warnings, []);
});

test('the page gets meanings and formulas, never a table name or SQL', () => {
  const m = model(); m.tables = [{ name: 'sales.fact_sales' }]; m.columns.revenue.source = 'SUM(fact_sales.net_amount)'; m.metrics[0].owner = 'finance@example.com';
  const p = JSON.stringify(RM.forPage(spec(m), ''));
  assert.doesNotMatch(p, /fact_sales|finance@example|net_amount/); assert.match(p, /Completed orders only/); assert.match(p, /"shownIn":\["Stores"\]/);
  assert.equal(RM.forPage({ queries: [] }, ''), null);
});

test('two versions: what a reader of the numbers should know', () => {
  const s = (over) => ({ spec: spec(), html: '', queries: Object.keys(SQL).map((l) => { const text = (over && over[l]) || SQL[l]; return { label: l, text, read: L.read(text, 'bigquery') }; }) });
  assert.deepEqual(CR.diff(s(), s({ trend: '-- a comment\n' + SQL.trend })).map((x) => x.kind), ['sql-comment']);
  const d = CR.diff(s(), s({ trend: SQL.trend.replace('SUM(f.net_amount)', 'SUM(f.gross_amount)').replace("f.status = 'completed'", "f.status <> 'cancelled'") }));
  assert.deepEqual(d.map((x) => x.kind), ['source', 'rows']); assert.equal(d[0].from, 'SUM(fact_sales.net_amount)'); assert.equal(d[0].to, 'SUM(fact_sales.gross_amount)');
  const b = s(); b.spec.model.metrics[2].formula = 'SUM([revenue])'; b.spec.model.metrics.pop(); b.spec.model.metrics[0].formula = 'SUM([revenue]) * 2';
  assert.deepEqual(CR.diff(s(), b).map((x) => x.kind), ['formula', 'metric-removed']);
});

test('refresh: quiet when all is well, one line when it is not', () => {
  const m = model(); m.reconcile = [{ metric: 'revenue', datasets: ['trend', 'stores'], where: { month: '@latest' } }];
  const sp = spec(m); sp.queries[0].time = 'month';
  const plan = { trend: CK.planFor(sp, sp.queries[0], read('trend')), stores: CK.planFor(sp, sp.queries[1], read('stores')) };
  assert.deepEqual(plan.trend.grain, ['month', 'region']); assert.deepEqual(plan.trend.sums.sort(), ['orders', 'revenue']);
  const R = (k) => ['West', 'East'].map((region) => ({ month: k, region, revenue: 500, orders: 5 }));
  const run = (key, rows, stores) => ({ key, pkg: 'p', stats: { trend: CK.compute(rows, plan.trend), stores: CK.compute(stores || [{ store: 'A', revenue: 600 }, { store: 'B', revenue: 400 }], plan.stores) } });
  const rows = () => ['2026-08-01', '2026-09-01', '2026-10-01', '2026-11-01', '2026-12-01', '2026-12-02', '2026-12-03'].flatMap(R).map((r) => Object.assign(r, { revenue: r.month > '2026-12-01' ? 0 : r.revenue }));
  const base = () => { const x = rows(); x.forEach((r) => { if (r.month > '2026-12-01') { r.region += r.month; r.month = '2026-12-01'; } }); return x; };
  const past = ['2026-12-15', '2026-12-16', '2026-12-17'].map((k) => run(k, base()));
  const ds = (r, p) => CK.judge(sp, r, p || past).map((i) => i.code.split(':')[0]);
  const gap = (f) => { const x = base(); f(x); return run('2026-12-18', x); };
  assert.equal(past[0].stats.trend.recon[0], 1000); assert.deepEqual(ds(run('2026-12-18', base())), []);
  assert.deepEqual(ds(run('2026-12-18', base(), [{ store: 'A', revenue: 900 }])), ['total'], 'a store is missing from one of the two');
  assert.deepEqual(ds(gap((x) => { x.push(Object.assign({}, x[0], { revenue: 0, orders: 0 })); })), ['dup']);
  assert.deepEqual(ds(gap((x) => { x[2].revenue = 400; })), ['closed'], 'September was finished');
  assert.deepEqual(ds(gap((x) => { x[8].revenue = 480; })), ['total'], 'the running month may move');
  assert.deepEqual(ds(gap((x) => { x[3].region = null; })), ['empty']);
  assert.ok(ds(gap((x) => { x.length = 5; })).includes('rows'));
  assert.deepEqual(ds(Object.assign(gap((x) => { x[2].revenue = 400; }), { pkg: 'other' })), [], 'another SQL is not compared with the old one');
  assert.deepEqual(CK.compute(new Array(CK.MAX_ROWS + 1).fill({ a: 1 }), plan.trend), { rows: CK.MAX_ROWS + 1, blank: [], big: true });
  // A metric with no value in any row: reported on the very first run, once, and again only as «blank» when there is a history.
  const none = (key) => run(key, base().map((r) => Object.assign(r, { revenue: null })));
  const blankOf = (r, p) => CK.judge(sp, r, p).filter((i) => i.kind === 'blank' || i.code.startsWith('sum:'));
  assert.deepEqual(blankOf(none('2026-12-18'), []).map((i) => i.code), ['blank:trend:revenue']);
  assert.match(blankOf(none('2026-12-18'), [])[0].title, /has no values$/);
  assert.deepEqual(blankOf(none('2026-12-18'), past).map((i) => i.code), ['blank:trend:revenue']);
  // With one earlier run: only a fall to nothing.
  const zero = run('2026-12-18', base().map((r) => Object.assign(r, { revenue: 0 })), [{ store: 'A', revenue: 0 }]);
  assert.deepEqual(blankOf(zero, past.slice(0, 1)).map((i) => i.code), ['sum:trend:revenue', 'sum:stores:revenue']);
  assert.ok(ds(run('2026-12-18', []), past.slice(0, 1)).includes('rows'));
  assert.deepEqual(ds(run('2026-12-18', base()), past.slice(0, 1)), []);
  // A column that is always empty is not news, except a metric; an older book without «blank» is not compared.
  const note = (key, v) => run(key, base().map((r) => Object.assign(r, { memo: v })));
  assert.deepEqual(ds(note('2026-12-18', null), [note('2026-12-17', null)]), []);
  assert.deepEqual(ds(note('2026-12-18', null), [note('2026-12-17', 'x')]), ['blank']);
  const old = note('2026-12-17', 'x'); delete old.stats.trend.blank; assert.deepEqual(ds(note('2026-12-18', null), [old]), []);
});

test('the sample report of the Claude plugin describes its numbers, and its SQL agrees', () => {
  const fs = require('node:fs'), path = require('node:path');
  // The image holds the plugin at /app/claude-plugin, the repository at integrations/claude-plugin (as in claude-kit.js).
  const root = [path.join(__dirname, '..', 'claude-plugin'), path.join(__dirname, '..', '..', 'integrations', 'claude-plugin')].find((d) => fs.existsSync(path.join(d, 'skills')));
  const dir = path.join(root, 'skills', 'dixi-build-dashboard', 'references', 'exec-overview');
  const sp = JSON.parse(fs.readFileSync(path.join(dir, 'spec.json'), 'utf8')), html = '';
  assert.equal(RM.check(sp, html), null); assert.equal(require('../reports/reportpage.js').check(sp), null);
  const v = RM.view(sp, sp.queries.map((q) => ({ label: q.label, read: L.read(fs.readFileSync(path.join(dir, q.file), 'utf8'), 'dixi'), columns: [] })), html);
  assert.deepEqual(v.warnings, []); assert.equal(v.metrics.find((m) => m.id === 'basket').calculated, true);
  assert.deepEqual(v.visuals.map((x) => x.title), ['Revenue', 'Orders', 'Average basket', 'Shrinkage rate', 'Revenue vs last year', 'Revenue by category', 'Revenue by region', 'Top stores', 'Region vs last year', 'Stores']);
});
