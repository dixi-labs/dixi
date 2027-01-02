// A page that is declared in spec.json («page»): what is refused, what Dixi fills in, and the numbers each chart gets.
'use strict';
const CR = require('../reports/changereview.js');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const RP = require('../reports/reportpage.js');
const RM = require('../reports/reportmodel.js');
const R = require('../page-kit/rows.js');
const M = require('../query/metric.js');
const charts = require('../builder/charts.js');

const METRICS = [
  { id: 'revenue', name: 'Revenue', formula: 'SUM([revenue])', format: 'money', good: 'up' },
  { id: 'target', name: 'Target', formula: 'SUM([target])', format: 'money' },
  { id: 'orders', name: 'Orders', formula: 'SUM([orders])', good: 'up' },
  { id: 'basket', name: 'Average basket', formula: '[revenue] / [orders]', format: 'money', good: 'up' },
  { id: 'returns', name: 'Return rate', formula: 'SUM([returned]) / SUM([orders])', format: 'pct', good: 'down' },
  { id: 'customers', name: 'Customers', formula: 'SUM([customers])' },
];
const spec = (blocks, page, over) => Object.assign({ title: 'Sales', queries: [{ label: 'sales', connection: 'dixi', file: 'queries/sales.sql', time: 'month' }, { label: 'prev', connection: 'dixi', file: 'queries/prev.sql' }],
  model: { columns: { region: { label: 'Region' }, customers: { notAcross: ['category'] } }, metrics: METRICS }, page: Object.assign({ blocks }, page) }, over);
const B = (o) => Object.assign({ chart: 'kpi', metric: 'revenue', query: 'sales' }, o);
const refused = (b, re, page) => assert.match(String(RP.check(spec([b], page))), re);

test('every chart type of the dashboard builder can be declared', () => {
  const layout = ['header', 'filter', 'detail'];
  assert.deepEqual(charts.catalog().map((c) => c.id).filter((id) => !layout.includes(id)).sort(), Object.keys(RP.CHARTS).filter((id) => id !== 'x').sort());
  Object.keys(RP.CHARTS).forEach((id) => assert.ok(RP.GUIDE.includes(`- ${id}: `)));
});

test('check: a good page passes, and a mistake is named with what to write instead', () => {
  assert.equal(RP.check(spec([B({ compare: 'previous_year' }), B({ chart: 'line', by: 'month', compare: 'previous_year' }), B({ chart: 'donut', by: 'region', period: 'latest' }), B({ chart: 'table', metric: undefined, metrics: ['revenue', 'basket'], by: ['store', 'region'] })], { filters: ['region', { by: 'month', label: 'Month' }] })), null);
  assert.equal(RP.check({ title: 'no page' }), null);
  refused(B({ chart: 'pie' }), /"chart" must be one of kpi/);
  refused(B({ metric: 'profit' }), /"profit" is not in "model\.metrics" \(revenue/);
  refused(B({ query: 'stores' }), /one of the queries: sales, prev/);
  refused(B({ chart: 'hbar' }), /needs "by"/);
  refused(B({ chart: 'tree', by: 'region' }), /at least 2 columns/);
  refused(B({ chart: 'sankey', by: ['a', 'b', 'c', 'd', 'e'] }), /at most 4 columns/);
  refused(B({ chart: 'map', by: 'store', lat: 'latitude' }), /needs "lon": the column of the longitude/);
  refused(B({ chart: 'gantt', by: 'task' }), /needs "end": the column of the last day/);
  refused(B({ chart: 'hbar', by: 'region', end: 'month' }), /a hbar has no "end"/);
  refused(B({ chart: 'sparktable', by: 'region', query: 'prev' }), /needs the date column/);
  refused(B({ by: 'region' }), /takes no "by"/);
  refused(B({ chart: 'stacked', by: 'month' }), /needs "split"/);
  refused(B({ colour: 'red' }), /"colour" is not one of/);
  refused(B({ chart: 'header' }), /"title" and "subtitle"/);
  refused(B({ compare: 'last week' }), /"previous", "previous_year", "query:<label>"/);
  refused(B({ query: 'prev', compare: 'previous' }), /needs the date column/);
  refused(B({ chart: 'line', by: 'month', compare: 'previous' }), /use "previous_year"/);
  refused(B({ chart: 'gauge' }), /needs "compare"/);
  refused(B({ compare: 'query:sales' }), /another query/);
  refused(B({}), /at most 4 columns/, { filters: ['a', 'b', 'c', 'd', 'e'] });
  refused(B({}), /currency code/, { currency: '$' });
  assert.match(RP.check(spec([B({})], {}, { builder: 'builder/report.html' })), /not both/);
  assert.match(RP.check(spec([B({ metric: 'x' }), B({ chart: 'pie' })])), /block 1[\s\S]*block 2/, 'every mistake in one answer');
});

test('check: one chart per item, and the layers over a chart', () => {
  const ok = (o) => assert.equal(RP.check(spec([B(o)])), null, JSON.stringify(o)), line = (layers) => ({ chart: 'line', by: 'month', layers });
  ok({ chart: 'hbar', by: 'category', facet: 'region', layers: ['average', { from: 1, to: 2 }] });
  ok(line(['average', 'median', 'trend', 'moving_average:6', { value: 5, label: 'Break-even' }, { at: '2026-07-01', until: '2026-08-31', label: 'Sale' }]));
  ok({ chart: 'scatter', metric: undefined, metrics: ['revenue', 'orders'], by: 'store', layers: ['trend', 'average'] });
  ok({ chart: 'scatter3d', metric: undefined, metrics: ['revenue', 'orders', 'returns'], by: 'store', split: 'region' });
  refused(B({ chart: 'scatter3d', metric: undefined, metrics: ['revenue', 'orders'], by: 'store' }), /needs 3 metrics/);
  refused(B({ chart: 'violin', by: 'region' }), /needs "split"/);
  refused(B({ facet: 'region' }), /a kpi takes no "facet"\. Charts that do: line/);
  refused(B({ chart: 'hbar', by: 'region', facet: 'region' }), /another column than "by"/);
  refused(B({ chart: 'donut', by: 'region', layers: ['average'] }), /a donut takes no "layers"/);
  refused(B(line(['mean'])), /layer "mean" is not known\. Use "average", "median"/);
  refused(B(line([{ from: 5, to: 2 }])), /is not known/);
  refused(B(line([{ at: '2026-07-01' }])), /needs a "label"/);
  refused(B(line(['moving_average:90'])), /2 to 24/);
  refused(B(line(Array(7).fill('average'))), /at most 6/);
  refused(B({ chart: 'hbar', by: 'region', layers: ['trend'] }), /a hbar has no layer "trend"/);
  refused(B({ chart: 'bar', by: 'region', layers: ['trend'] }), /over time/);
  const p = RP.plan(spec([B({ chart: 'hbar', by: 'category', facet: 'region' })])); assert.deepEqual([p.blocks[0].w, p.blocks[0].h, p.blocks[0].title, p.labels.region], [12, 440, 'Revenue by category, per region', 'Region']);
});

test('check: a ratio is never drawn as parts of a whole', () => {
  refused(B({ chart: 'donut', metric: 'basket', by: 'region' }), /ratio or an average.*Use hbar/);
  refused(B({ chart: 'stacked', metric: 'returns', by: 'month', split: 'region' }), /do not add up/);
  refused(B({ chart: 'donut', metric: 'customers', by: 'category' }), /"notAcross"/);
  assert.equal(RP.check(spec([B({ chart: 'donut', metric: 'customers', by: 'region' })])), null);
  const add = (f) => { const c = M.compile([{ id: 'a', name: 'A', formula: f }], {}); return RP._additive(c.ast('a')); };
  assert.deepEqual(['SUM([x])', 'SUM([x]) - SUM([y])', 'SUM([x]) / 1000', '-1 * COUNT([x])', 'AVG([x])', 'COUNTD([x])', 'SUM([x]) + 1', 'SUM([x]) / SUM([y])'].map(add), [true, true, true, true, false, false, false, false]);
});

test('plan: the same declaration gives the same page, every row level and full', () => {
  const s = spec([B({ chart: 'line', by: 'month' }), B({ chart: 'donut', by: 'region' }), B(), B({ metric: 'orders' }), B({ metric: 'basket' }), B({ metric: 'returns' }), B({ metric: 'orders', title: 'Again' }), B({ chart: 'hbar', by: 'store' }), B({ chart: 'note', metric: undefined, query: undefined, text: 'Hi' })]);
  const p = RP.plan(s); assert.deepEqual(p, RP.plan(JSON.parse(JSON.stringify(s)))); assert.equal(RP.html(s), RP.html(s));
  const rows = require('../builder/layout.js').rows(p.blocks);
  rows.forEach((r) => { assert.equal(r.reduce((n, b) => n + b.w, 0), 12); assert.equal(new Set(r.map((b) => b.h)).size, 1); });
  assert.deepEqual(p.blocks.slice(0, 5).map((b) => b.chart), Array(5).fill('kpi'), 'cards come first');
  assert.equal(new Set(p.blocks.map((b) => b.id)).size, p.blocks.length); assert.equal(p.blocks[5].title, 'Revenue by month'); assert.equal(p.blocks[6].title, 'Revenue by region');
  const own = RP.plan(spec([B({ w: 4 }), B({ w: 4 }), B({ w: 4 }), B({ chart: 'line', by: 'month', w: 7, h: 300 }), B({ chart: 'hbar', by: 'region', w: 5, h: 280 })])).blocks;
  assert.deepEqual(own.map((b) => [b.w, b.h]), [[4, 156], [4, 156], [4, 156], [7, 300], [5, 300]], 'widths of a dashboard version stay');
});

test('the Data tab learns from the blocks which chart shows which metric', () => {
  const s = spec([B({ chart: 'gauge', compare: 'metric:target' }), B({ chart: 'hbar', by: 'region', compare: 'query:prev' })]);
  assert.deepEqual(RP.visuals(s), { 'gauge-revenue': { title: 'Revenue', query: 'sales', metrics: ['revenue', 'target'] }, 'hbar-revenue-region': { title: 'Revenue by region', query: ['sales', 'prev'], metrics: ['revenue'] } });
  const v = RM.view(s, [], ''); assert.deepEqual(v.visuals.map((x) => x.title), ['Revenue', 'Revenue by region']); assert.equal(v.metrics[0].calculated, true);
  assert.equal(CR.diff({ spec: s, queries: [] }, { spec: spec([B()]), queries: [] })[0].kind, 'chart-added');
});

test('columns: a block that names a column its query does not return stops the build', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dixi-page-')), put = (n, cols) => fs.writeFileSync(path.join(dir, `${n}.json`), JSON.stringify({ meta: { label: n }, columns: cols.map((name) => ({ name, type: 'number' })), rows: [] }));
  put('sales', ['month', 'region', 'revenue']); put('prev', ['month', 'revenue']);
  assert.equal(RP.columnsError(spec([B(), B({ chart: 'hbar', by: 'region' })], { filters: ['region'] }), dir), null);
  assert.match(RP.columnsError(spec([B({ chart: 'hbar', by: 'store', title: 'Stores' })]), dir), /Block "Stores" uses "store", but query "sales" returns month, region, revenue/);
  assert.match(RP.columnsError(spec([B({ chart: 'hbar', by: 'region', compare: 'query:prev' })]), dir), /comparison.*"region"/);
  assert.match(RP.columnsError(spec([B()], { filters: ['country'] }), dir), /filter column "country"/);
  assert.match(RP.columnsError(spec([B({ metric: 'basket' })]), dir), /"orders"/);
  fs.rmSync(dir, { recursive: true });
});

/* ── the numbers ─────────────────────────────────────────────────────────── */
const comp = M.compile(METRICS, {}), DEF = Object.fromEntries(METRICS.map((m) => [m.id, m]));
const months = Array.from({ length: 26 }, (_, i) => new Date(Date.UTC(2024, 10 + i, 1)).toISOString().slice(0, 10));        // Nov 2024 … Dec 2026
const ROWS = months.flatMap((month, i) => ['North', 'South'].map((region, k) => ({ month, region, revenue: 100 * (i + 1) + k * 10, orders: 10, returned: k, target: 1000, data_until: i === 25 ? '2026-12-19' : '2026-11-30' })));
function look(block, o = {}) {
  const rows = o.rows || ROWS, s = spec([block], { filters: o.filters || [] }), p = RP.plan(s), all = { sales: rows, prev: o.prev || [] };
  assert.equal(RP.check(s), null);
  const metric = (id, rs) => comp.value(id, rs), F = R.formats({ currency: 'USD' });
  return R.build(p.blocks[0], { rows: all, columns: { sales: Object.keys(rows[0] || { month: 1 }), prev: Object.keys((o.prev || [{}])[0] || {}) }, metric, metrics: DEF, filters: p.filters, state: o.state || {}, period: o.period || null, format: F, palette: (c) => R.palette(c, o.uses || [{ rows, value: (rs) => metric(p.blocks[0].metrics[0], rs) }]) });
}
test('a period that is still running is not compared with a whole one', () => {
  const a = look(B({ compare: 'previous' }));
  assert.deepEqual([a.text.now, a.text.before, a.v, a.b], ['Nov 2026', 'Oct 2026', 5010, 4810]);
  const y = look(B({ compare: 'previous_year' })); assert.deepEqual([y.text.before, y.b], ['Nov 2025', 2610]);
  const all = look(B({ compare: 'previous', period: 'all' })); assert.equal(all.v, ROWS.reduce((n, r) => n + r.revenue, 0)); assert.deepEqual(all.apart, { v: 5010, b: 4810 }); assert.equal(all.sub[0], 'Nov 2024 – Dec 2026');
  const whole = look(B({ compare: 'previous' }), { rows: ROWS.map((r) => ({ ...r, data_until: '2026-12-31' })) }); assert.equal(whole.text.now, 'Dec 2026');
  const none = ROWS.map(({ data_until, ...r }) => r), run = { main: { from: '2026-12-01T00:00:00+07:00', to: '2026-12-19T10:00:00+07:00' } };
  assert.equal(look(B({ compare: 'previous' }), { rows: none, period: run }).text.now, 'Nov 2026'); assert.equal(look(B({ compare: 'previous' }), { rows: none }).text.now, 'Dec 2026');
  assert.equal(look(B({ chart: 'line', by: 'month' })).partial, 25);
});
test('a chosen period, a chosen item, and a filter the query does not know', () => {
  const pick = look(B({ compare: 'previous_year' }), { filters: ['month', 'region'], state: { month: '2026-03-01', region: 'North' } });
  assert.deepEqual([pick.text.now, pick.v, pick.b], ['Mar 2026', 1700, 500]);
  const mark = look(B({ chart: 'hbar', by: 'region', period: 'latest' }), { filters: ['region'], state: { region: 'North' } });
  assert.equal(mark.items.length, 2); assert.deepEqual(mark.pick, { region: 'North' }); assert.equal(mark.items[0].k, 'South');
  assert.deepEqual(look(B(), { filters: ['store'], state: { store: 'x' } }).notes, ['not filtered by Store']);
  assert.equal(look(B({ chart: 'line', by: 'month' }), { filters: ['month'], state: { month: '2026-03-01' } }).axis.length, 26, 'a trend keeps its dates');
});
test('formulas are calculated on the rows of each group, also in Other', () => {
  const rows = Array.from({ length: 9 }, (_, i) => ({ month: '2026-11-01', region: 'R' + i, revenue: 900 - i * 100, orders: i + 1, returned: 0, target: 0 }));
  const d = look(B({ chart: 'donut', by: 'region' }), { rows }); assert.equal(d.items.length, 6); assert.deepEqual([d.items[5].k, d.items[5].v, d.items[5].colour], ['Other', 1000, 0]); assert.deepEqual(d.items.slice(0, 5).map((x) => x.colour), [1, 2, 3, 4, 5]);
  const h = look(B({ chart: 'hbar', metric: 'basket', by: 'region', top: 3 }), { rows }); assert.equal(h.items[2].v, 2800 / 42, 'a ratio of sums, not a sum of ratios');
  const r = look(B({ chart: 'rank', by: 'region' }), { rows }); assert.equal(r.items.length, 5); assert.deepEqual(r.notes, ['top 5 of 9']);
  const t = look(B({ chart: 'table', metric: 'basket', by: 'region' }), { rows }); assert.equal(t.total.v[0], 4500 / 45);
});
test('a filter does not repaint the items that stay', () => {
  const full = look(B({ chart: 'line', by: 'month', split: 'region' })), one = look(B({ chart: 'line', by: 'month', split: 'region' }), { filters: ['region'], state: { region: 'North' } });
  assert.equal(one.series.length, 1); assert.equal(one.series[0].colour, full.series.find((s) => s.name === 'North').colour);
});
test('an item has one colour on the whole page, whatever a chart shows', () => {
  const rows = ['A', 'B', 'C', 'D', 'E', 'F', 'G'].map((region, i) => ({ month: '2026-11-01', region, revenue: 700 - i * 100, orders: 1 + i * i, returned: 0, target: 0 }));
  const p = R.palette('region', [{ rows, value: (r) => comp.value('revenue', r) }, { rows, value: (r) => comp.value('orders', r) }]);
  assert.deepEqual([p.A, p.B, p.C, p.D, p.E], [1, 2, 3, 4, 5], 'the first chart sets the order'); assert.deepEqual(['C', 'D', 'E', 'F', 'G'].map((k) => p[k]).sort(), [1, 2, 3, 4, 5], 'the five of the second chart differ too');
  const d = look(B({ chart: 'donut', metric: 'orders', by: 'region' }), { rows, uses: [{ rows, value: (r) => comp.value('revenue', r) }, { rows, value: (r) => comp.value('orders', r) }] });
  d.items.filter((x) => !x.other).forEach((x) => assert.equal(x.colour, p[x.k]));
});
test('trends: the year before on the same axis, a missing month is a gap', () => {
  const l = look(B({ chart: 'line', by: 'month', compare: 'previous_year' })); assert.equal(l.axis.length, 12); assert.equal(l.axis[11], '2026-12-01'); assert.equal(l.series[1].values[11], 2810 + 0); assert.equal(l.yearBefore[0], '2025-01-01');
  const gap = look(B({ chart: 'line', by: 'month' }), { rows: ROWS.filter((r) => r.month !== '2026-05-01') }); assert.equal(gap.axis.length, 26); assert.equal(gap.series[0].values[18], null);
  assert.deepEqual(look(B({ chart: 'bar', by: 'month', grain: 'year' })).axis, ['2024-01-01', '2025-01-01', '2026-01-01']);
  const q = look(B({ chart: 'line', by: 'month', compare: 'query:prev' }), { rows: ROWS.slice(-2), prev: ROWS.slice(-6, -4) }); assert.equal(q.series[1].values[0], 4810, 'the compared stretch: October 2026');
});
test('no rows is said, not drawn; a comparison without rows is a dash', () => {
  assert.equal(look(B(), { rows: [] }).empty, true); assert.equal(look(B({ chart: 'table', by: 'region' }), { rows: [] }).empty, true); assert.equal(look(B({ chart: 'line', by: 'month' }), { rows: [] }).empty, true);
  assert.equal(look(B({ compare: 'previous_year' }), { rows: ROWS.slice(-6) }).b, null);
  assert.equal(look(B({ chart: 'gauge', compare: 'metric:target', period: 'latest' })).b, 2000);
});

test('numbers: different values never read the same, a rate moves in points', () => {
  const F = R.formats({ currency: 'USD' }), P = { format: 'pct', good: 'down' }, $ = { format: 'money' }, all = (m, v, mode) => v.map(F.numbers(m, v, mode));
  assert.deepEqual(all(P, [0.00267, 0.00268, 0.00258]), ['0.267%', '0.268%', '0.258%']); assert.deepEqual(all(P, [0.123, 0.55]), ['12.3%', '55.0%']);
  assert.deepEqual(all($, [1234567, 31604, 812]), ['$1.23M', '$31.6K', '$812']); assert.deepEqual(all($, [1234567.4, 31604], 'full'), ['$1,234,567', '$31,604']); assert.deepEqual(all($, [22.5, 8]), ['$22.50', '$8.00']);
  assert.deepEqual(all($, [0, 250000, 1000000], 'tick'), ['$0', '$250K', '$1M']); assert.deepEqual(all({}, [null, -1200]), ['—', '−1.20K']);
  assert.deepEqual([F.change(P, 0.0176, 0.0178).text, F.change(P, 0.0176, 0.0178).good], ['0.02 pt', true]); assert.deepEqual([F.change({ good: 'up' }, 106.2, 100).arrow, F.change({ good: 'up' }, 106.2, 100).text], ['▲', '6.2%']);
  assert.equal(F.change({}, 5, 0), null); assert.equal(F.change({}, 5, null), null); assert.equal(F.change({}, 5, 4).good, null);
  const vi = R.formats({ locale: 'vi-VN', currency: 'VND', words: { M: ' tr', vs: 'so với' } }); assert.match([1234567].map(vi.numbers($, [1234567]))[0], /^1,23 tr\s₫$/); assert.equal(vi.date('2026-11-01', 'month'), 'T11/2026'); assert.equal(vi.word('vs'), 'so với');
});
test('dates: a month never reads as a day, a range names its ends', () => {
  const F = R.formats({}); assert.equal(F.date('2026-12-01', 'month'), 'Dec 2026'); assert.equal(F.date('2026-12-01', 'day'), '1 Dec 2026'); assert.equal(F.date('2026-10-01', 'quarter'), 'Q4 2026');
  assert.equal(F.span('2026-01-01', '2026-12-01', 'month'), 'Jan – Dec 2026'); assert.equal(F.range('2026-12-01T00:00:00+07:00', '2026-12-19T10:00:00+07:00'), '1 Dec – 19 Dec 2026'); assert.equal(F.range('2026-11-01T00:00:00+07:00', '2026-12-01T00:00:00+07:00'), 'Nov 2026');
  assert.deepEqual([['2026-01-01', '2026-02-01'], ['2025-01-01', '2026-01-01'], ['2026-01-01', '2026-04-01', '2026-07-01'], ['2026-11-02', '2026-11-09'], ['2026-11-02', '2026-11-03'], ['2026-11']].map(R.grainOf), ['month', 'year', 'quarter', 'week', 'day', 'month']);
});
test('axis: bars start at zero, a line whose values sit close together says that it does not', () => {
  assert.deepEqual([R.axis([90, 100], 4).from, R.axis([90, 100], 4).cut], [0, false]);
  const a = R.axis([19.8, 26.7], 4, true); assert.ok(a.cut && a.from > 15 && a.from <= 19.8 && a.to >= 26.7); assert.equal(R.axis([2, 100], 4, true).cut, false); assert.ok(R.axis([-5, 10], 4).from <= -5); assert.deepEqual(R.axis([], 4).ticks, [0, 1]);
});
