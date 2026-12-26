// Numbers on a chart after the source has answered: differences follow the calendar, running totals of ratios are ratios,
// calculations run down a table that has only rows, relative dates follow the installation's clock, and nothing is cut silently.
//
//   cd app && node --test test/explore-calc.test.js
'use strict';
// A clock whose date differs from UTC right now, whatever the hour this test runs (before anything reads tz.js).
const utcHour = new Date().getUTCHours();
process.env.DIXI_TZ = utcHour >= 12 ? 'Pacific/Kiritimati' : 'Etc/GMT+12';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Q = require('../query/engine.js');
const S = require('../query/sql.js');
const G = require('../query/grain.js');
const V = require('../viz/viz.js');
const W = require('../viz/view.js');

const COLS = [
  { name: 'order_date', label: 'Order date', type: 'date', role: 'dimension' },
  { name: 'region', label: 'Region', type: 'string', role: 'dimension' },
  { name: 'customer', label: 'Customer', type: 'string', role: 'dimension' },
  { name: 'net_sales', label: 'Net sales', type: 'number', role: 'measure', agg: 'sum' },
  { name: 'gross_profit', label: 'Gross profit', type: 'number', role: 'measure', agg: 'sum' },
];
const MODEL = { id: 'm1', name: 'Sales', source: { conn: 'c1', kind: 'table', schema: 'main', table: 'sales' }, columns: COLS, fields: COLS,
  calcs: [{ name: 'Margin', expr: 'SUM([Gross profit]) / SUM([Net sales])', format: 'pct', status: 'approved' }] };
// March, April, June, July: no row in May.
const ROWS = [['2026-03-05', 'North', 'a', 100, 20], ['2026-03-20', 'South', 'b', 300, 30], ['2026-04-02', 'North', 'a', 200, 50], ['2026-04-09', 'South', 'c', 200, 70],
  ['2026-06-15', 'North', 'b', 400, 60], ['2026-07-01', 'South', 'a', 500, 200]].map((r) => ({ order_date: r[0], region: r[1], customer: r[2], net_sales: r[3], gross_profit: r[4] }));

/** Draws a view the way Explore does: state → plan → SQL-shaped answer (from the rows in memory) → groups → chart. */
function draw(state, rows = ROWS) {
  const st = W.norm(state), F = W.fields(MODEL, st), P = W.plans(F, st), g = G.design(MODEL, [P.plan.spec]), src = G.sourceSpec(g);
  // The common level of detail, computed as the source would, then the view from it — the path of a report.
  const grain = Q.run(rows, { dims: src.spec.dims, measures: src.spec.measures.map((m) => ({ col: m.col || '', fn: m.fn })), filters: [] }).rows
    .map((r) => Object.fromEntries(src.names.dims.concat(src.names.measures).map((n, i) => [n, r[i]])));
  const a = W.answer(F, st, P, G.runJs(grain, g.rewrite(P.plan.spec)), null);
  const out = V.render(W.vm(F, st, a.groups, 800, 400));
  const val = (pill) => a.groups.map((x) => [Object.values(x.v).join('|'), x.c[pill] === null || x.c[pill] === undefined ? null : Math.round(x.c[pill] * 1e6) / 1e6]);
  return { P, out, val };
}
const D = (level, id = 'd') => ({ id, f: 'c:order_date', level });
const sales = (calc) => ({ id: 's', f: 'c:net_sales', agg: 'sum', calc });

test('difference: with the period just before on the calendar, empty when that period has no data', () => {
  let r = draw({ sh: { cols: [D('month')], rows: [sales('diff')] } });
  assert.deepEqual(r.val('s'), [['2026-03-01', null], ['2026-04-01', 0], ['2026-06-01', null], ['2026-07-01', 100]]);
  // The order on the page does not change what it is compared with.
  r = draw({ sh: { cols: [Object.assign(D('month'), { sort: 'za' })], rows: [sales('pdiff')] } });
  assert.deepEqual(Object.fromEntries(r.val('s')), { '2026-03-01': null, '2026-04-01': 0, '2026-06-01': null, '2026-07-01': 0.25 });
  // One region at a time: the first month of a region is not compared with the last month of the region before it.
  r = draw({ sh: { rows: [{ id: 'r', f: 'c:region' }, D('month')], cols: [sales('diff')] } });
  assert.deepEqual(Object.fromEntries(r.val('s')), { 'North|2026-03-01': null, 'North|2026-04-01': 100, 'North|2026-06-01': null, 'South|2026-03-01': null, 'South|2026-04-01': -100, 'South|2026-07-01': null });
  // Year next to month: January follows December of the year before.
  const two = [['2025-12-10', 10], ['2026-01-10', 25]].map((x) => ({ order_date: x[0], region: 'North', customer: 'a', net_sales: x[1], gross_profit: 1 }));
  r = draw({ sh: { cols: [D('year', 'y'), D('month')], rows: [sales('diff')] } }, two);
  assert.deepEqual(r.val('s').map((x) => x[1]), [null, 15]);
  assert.equal(Q.shiftLevel('2026-01-01', 'month', -1), '2025-12-01');
  assert.equal(Q.shiftLevel('2026-01-01', 'quarter', -1), '2025-10-01');
  assert.equal(Q.shiftLevel('2024-03-01', 'day', -1), '2024-02-29');
  // Without a date on the axis it is still the category before.
  r = draw({ sh: { rows: [{ id: 'r', f: 'c:region' }], cols: [sales('diff')] } });
  assert.deepEqual(r.val('s'), [['North', null], ['South', 300]]);
});

test('running total: sums add up; a ratio or an average is worked out again on everything so far', () => {
  let r = draw({ sh: { cols: [D('month')], rows: [sales('run')] } });
  assert.deepEqual(r.val('s').map((x) => x[1]), [400, 800, 1200, 1700]);
  assert.equal(r.P.plan.spec.measures.length, 1, 'nothing extra is asked for a sum');
  r = draw({ sh: { cols: [D('month')], rows: [{ id: 'k', f: 'k:Margin', calc: 'run' }] } });
  // 50/400 · 170/800 · 230/1200 · 430/1700 — never above the best month, as added percentages would be.
  assert.deepEqual(r.val('k').map((x) => x[1]), [0.125, 0.2125, 0.191667, 0.252941]);
  assert.deepEqual(r.P.plan.spec.measures, [{ calc: 'Margin' }, { col: 'gross_profit', fn: 'sum' }, { col: 'net_sales', fn: 'sum' }]);
  r = draw({ sh: { cols: [D('month')], rows: [{ id: 'a', f: 'c:net_sales', agg: 'avg', calc: 'run' }] } });
  assert.deepEqual(r.val('a').map((x) => x[1]), [200, 200, 240, 283.333333]);
  r = draw({ sh: { cols: [D('month')], rows: [{ id: 'x', f: 'c:net_sales', agg: 'max', calc: 'run' }] } });
  assert.deepEqual(r.val('x').map((x) => x[1]), [300, 300, 400, 500]);
  // Customer «a» buys in three months and is one customer: no number rather than a wrong one, and the chart says why.
  r = draw({ sh: { cols: [D('month')], rows: [{ id: 'c', f: 'c:customer', agg: 'countd' }] } });
  assert.doesNotMatch(r.out.html, /not available/);
  const F = W.fields(Object.assign({}, MODEL, { fields: COLS.map((c) => (c.name === 'customer' ? Object.assign({}, c, { role: 'measure', agg: 'countd' }) : c)) }), W.norm({}));
  const pill = W.vizPill(F, { id: 'c', f: 'c:customer', calc: 'run' });
  assert.deepEqual(pill.run, { none: true });
  const o = V.render({ shelves: { cols: [{ id: 'd', kind: 'd', label: 'Month', level: 'month' }], rows: [Object.assign(pill, { kind: 'm' })], color: [], size: [], label: [], tooltip: [], detail: [] },
    groups: [{ v: { d: '2026-03-01' }, m: { c: 2 } }, { v: { d: '2026-04-01' }, m: { c: 2 } }], mark: 'auto', width: 600, height: 300, analytics: [] });
  assert.match(o.html, /Running total is not available for distinct counts, medians/);
});

test('a table with only rows calculates down its rows', () => {
  const t = (calc) => draw({ mark: 'text', sh: { rows: [D('month')], label: [sales(calc)] } }).val('s').map((x) => x[1]);
  assert.deepEqual(t('run'), [400, 800, 1200, 1700]);
  assert.deepEqual([...t('rank')].sort(), [1, 2, 3, 4], 'not #1 on every row');
  assert.deepEqual(t('diff'), [null, 0, null, 100]);
  // With fields on Columns it still runs across, one row at a time.
  const r = draw({ mark: 'text', sh: { rows: [{ id: 'r', f: 'c:region' }], cols: [D('month')], label: [sales('run')] } });
  assert.deepEqual(Object.fromEntries(r.val('s')), { '2026-03-01|North': 100, '2026-03-01|South': 300, '2026-04-01|North': 300, '2026-04-01|South': 500, '2026-06-01|North': 700, '2026-07-01|South': 1000 });
});

test('a text table shows every group: a field on Label or Color splits the rows, it never hides numbers', () => {
  const cells = (o) => [...o.html.matchAll(/<td data-k[^>]*>([^<]*)</g)].map((m) => Number(m[1]));
  const sum = (a) => a.reduce((x, y) => x + y, 0), total = sum(ROWS.map((r) => r.net_sales));
  for (const shelf of ['label', 'color', 'size', 'tooltip', 'detail']) {
    const sh = { rows: [D('month')], label: [sales()] }; sh[shelf] = (sh[shelf] || []).concat([{ id: 'c', f: 'c:customer' }]);
    assert.equal(sum(cells(draw({ mark: 'text', sh }).out)), total, `Customer on ${shelf}`);
  }
  // The same field twice adds nothing.
  const twice = draw({ mark: 'text', sh: { rows: [{ id: 'r', f: 'c:region' }], label: [sales(), { id: 'r2', f: 'c:region' }] } }).out;
  assert.equal(cells(twice).length, 2); assert.equal((twice.html.match(/<th[ >]/g) || []).length, 2);
  // Calculations keep the split apart: customer «a» in April against «a» in March.
  const r = draw({ sh: { cols: [D('month')], rows: [sales('diff')], label: [{ id: 'c', f: 'c:customer' }] } });
  assert.equal(Object.fromEntries(r.val('s'))['2026-04-01|a'], 100);
});

test('a view that asks for too much is refused; a report gets every column its charts need', () => {
  const many = Array.from({ length: 41 }, (x, i) => ({ expr: `SUM([Net sales]) + ${i}` })), dim = { col: 'region' };
  assert.throws(() => S.compileView('dixi', {}, MODEL, { dims: Array(9).fill(dim), measures: [{ fn: 'count' }] }), /at most 8 fields/);
  assert.throws(() => S.compileView('dixi', {}, MODEL, { dims: [dim], measures: many }), /at most 40 measures/);
  const cols = Array.from({ length: 14 }, (x, i) => ({ name: 'v' + i, label: 'V' + i, type: 'number', role: 'measure' })).concat(Array.from({ length: 10 }, (x, i) => ({ name: 'k' + i, label: 'K' + i, type: 'string', role: 'dimension' })));
  const model = { source: MODEL.source, columns: cols, fields: cols, calcs: [] };
  const g = G.design(model, cols.slice(14).map((k) => ({ dims: [{ col: k.name }], measures: cols.slice(0, 14).map((c) => ({ col: c.name, fn: 'sum' })) }))), src = G.sourceSpec(g);
  const sql = S.compileView('dixi', {}, model, src.spec, { scope: null, grain: true, names: src.names }).sql;
  for (const n of src.names.dims.concat(src.names.measures)) assert.match(sql, new RegExp(`AS "${n}"`));
});

test('relative dates follow the clock of the installation, and an answer is not kept past midnight', async () => {
  const TZ = require('../lib/tz.js'), today = TZ.day(Date.now());
  assert.notEqual(today, new Date().toISOString().slice(0, 10), 'the test clock is on another day than UTC');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dixi-calc-'));
  fs.writeFileSync(path.join(dir, 'semantic-models.json'), JSON.stringify({ items: [Object.assign({ owner: 'o@example.com', version: 1 }, MODEL)] }));
  const asked = [], keys = [];
  const models = require('../explore/models.js');
  models.init({ DATA: dir, isAdmin: () => true, isGuest: () => false, connectors: { has: () => true, typeOf: () => 'dixi', configOf: () => ({}) },
    explore: { run: async (c, sql) => { asked.push(sql); return { ok: true, rows: [] }; }, fromCache: (k) => { keys.push(k); return null; }, toCache: () => {}, firstValues: (r) => r.rows, appendLog: () => {}, takeRun: () => '', releaseRun: () => {} } });
  await models.mcp.query({ email: 'o@example.com' }, { model: 'Sales', spec: { dims: [], measures: [{ col: 'net_sales' }], filters: [{ col: 'order_date', op: 'rel', rel: 'l7d' }] } });
  const [from, to] = Q.relRange('l7d', new Date(today + 'T00:00:00Z'));
  assert.ok(asked[0].includes(`>= '${from}'`) && asked[0].includes(`< '${to}'`), asked[0]);
  assert.ok(keys[0].includes(today));
  fs.rmSync(dir, { recursive: true, force: true });
});
