// A dashboard's data at one common level of detail (app/query/grain.js), every chart recomputed from it in JavaScript
// (what a report made by «Make report draft» does in the viewer's browser) — must give the SAME numbers as asking the
// source for each chart directly. Plus the view layer (app/viz/view.js) shared by Explore, the Builder and reports.
//
//   cd app && node --test test/grain.test.js
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const E = require('../query/engine.js');
const S = require('../query/sql.js');
const G = require('../query/grain.js');
const W = require('../viz/view.js');

const MODEL = {
  id: 'm1', name: 'Sales', version: 3, source: { conn: 'dixi', kind: 'table', schema: 'main', table: 'sales' },
  columns: [
    { name: 'order_date', label: 'Order date', type: 'date', role: 'dimension' },
    { name: 'region', label: 'Region', type: 'string', role: 'dimension', drill: 'store' },
    { name: 'store', label: 'Store', type: 'string', role: 'dimension' },
    { name: 'channel', label: 'Channel', type: 'string', role: 'dimension' },
    { name: 'net_sales', label: 'Net sales', type: 'number', role: 'measure', agg: 'sum', format: 'money' },
    { name: 'gross_profit', label: 'Gross profit', type: 'number', role: 'measure', agg: 'sum' },
    { name: 'shrinkage', label: 'Shrinkage', type: 'number', role: 'measure', agg: 'sum' },
    { name: 'customer_phone', label: 'Customer phone', type: 'string', role: 'dimension', hidden: true },
  ],
  calcs: [{ name: 'Gross margin %', expr: 'SUM([Gross profit]) / SUM([Net sales])', status: 'approved' }],
};
// The form a page sees (no hidden columns), as dash-report.js embeds it.
const PUB = { id: 'm1', name: 'Sales', fields: MODEL.columns.filter((c) => !c.hidden), calcs: MODEL.calcs };
let seed = 11; const rnd = () => (seed = (seed * 16807) % 2147483647, (seed - 1) / 2147483646);
const ROWS = [];
for (let i = 0; i < 2000; i++) {
  const y = 2025 + (i % 2), m = 1 + (i % 12), d = 1 + (i % 28);
  ROWS.push({ order_date: `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`, region: ['North', 'South', "O'Brien Hill", 'East'][i % 4],
    store: 'S' + (i % 11), channel: i % 7 === 0 ? null : ['In store', 'Online'][i % 2], net_sales: i % 41 === 0 ? null : Math.round(rnd() * 100000) / 100,
    gross_profit: Math.round(rnd() * 300), shrinkage: i % 3 ? Math.round(rnd() * 40) : 0, customer_phone: '0900' + i });
}
function sqlite() {
  const { DatabaseSync } = require('node:sqlite');
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE "sales" (order_date TEXT, region TEXT, store TEXT, channel TEXT, net_sales REAL, gross_profit REAL, shrinkage REAL, customer_phone TEXT)');
  const ins = db.prepare('INSERT INTO "sales" VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
  db.exec('BEGIN'); ROWS.forEach((r) => ins.run(r.order_date, r.region, r.store, r.channel, r.net_sales, r.gross_profit, r.shrinkage, r.customer_phone)); db.exec('COMMIT');
  return db;
}
const RUN = '2026-06-15', TODAY = new Date(RUN + 'T00:00:00Z');

/** The source's own answer to a spec (Top N resolved in two steps, as models.js does). */
function direct(db, spec) {
  const plain = (spec.filters || []).filter((f) => f.op !== 'top');
  const tops = (spec.filters || []).filter((f) => f.op === 'top').map((f) => {
    const c = S.compileView('dixi', {}, MODEL, { dims: [{ col: f.col, level: f.level }], measures: [f.by || { fn: 'count' }], filters: plain, calcs: spec.calcs, order: { m: 0, dir: f.dir === 'bottom' ? 'asc' : 'desc' }, limit: f.n }, { today: TODAY });
    return { col: f.col, level: f.level, op: 'in', values: db.prepare(c.sql).all().map((r) => Object.values(r)[0]) };
  });
  const c = S.compileView('dixi', {}, MODEL, Object.assign({}, spec, { filters: plain.concat(tops) }), { today: TODAY });
  return db.prepare(c.sql).all().map((r) => Object.values(r));
}
/** The grain of a set of specs, asked from the source ONCE with report placeholders, then each spec in JavaScript. */
function viaGrain(db, specs, extraDims) {
  const g = G.design(PUB, specs, { extraDims });
  const src = G.sourceSpec(g);
  const c = S.compileView('dixi', {}, MODEL, src.spec, { scope: null, grain: true, names: src.names, relPh: true });
  assert.doesNotMatch(c.sql, /LIMIT|ORDER BY/, 'the grain has no row cap and no order');
  const rows = db.prepare(E.fillPlaceholders(c.sql, E.placeholders(RUN))).all();
  return { g, sql: c.sql, rows, answer: (sp) => G.runJs(rows, g.rewrite(sp), TODAY) };
}
function same(a, b, what) {
  const nd = (r) => r.length;
  const key = (r, n) => JSON.stringify(r.slice(0, n).map((v) => (v === undefined ? null : v)));
  assert.equal(a.length, b.length, `${what}: ${a.length} groups at the source, ${b.length} from the grain`);
  const n = a.length ? nd(a[0]) : 0;
  const dimsN = (what.match(/dims=(\d+)/) || [])[1] | 0;
  const mb = new Map(b.map((r) => [key(r, dimsN), r]));
  for (const r of a) {
    const j = mb.get(key(r, dimsN));
    assert.ok(j, `${what}: group ${key(r, dimsN)} missing from the grain`);
    for (let i = dimsN; i < n; i++) {
      const x = r[i] === null ? null : Number(r[i]), y = j[i] === null ? null : Number(j[i]);
      if (x === null || y === null) assert.equal(x, y, `${what}: value ${i} of ${key(r, dimsN)}`);
      else assert.ok(Math.abs(x - y) < 1e-6 * Math.max(1, Math.abs(x)), `${what}: value ${i} of ${key(r, dimsN)} — source ${x}, grain ${y}`);
    }
  }
}

test('one query at the common level of detail gives every chart the same numbers as asking the source', () => {
  const db = sqlite();
  const M = [{ col: 'net_sales', fn: 'sum' }, { col: 'net_sales', fn: 'avg' }, { col: 'Net sales', fn: 'min' }, { col: 'net_sales', fn: 'max' },
    { col: 'channel', fn: 'count' }, { col: 'store', fn: 'countd' }, { fn: 'count' }, { calc: 'Gross margin %' }, { expr: 'ROUND(SUM([Shrinkage]) / AVG([Net sales]) * 100, 2) - 1' }];
  const L12 = { col: 'order_date', op: 'rel', rel: 'l12' };
  const specs = [
    { dims: [{ col: 'region' }], measures: M, filters: [L12] },
    { dims: [{ col: 'order_date', level: 'month' }, { col: 'channel' }], measures: M, filters: [L12] },
    { dims: [{ col: 'order_date', level: 'quarter' }], measures: M, filters: [L12, { col: 'channel', op: 'notin', values: ['Online'] }] },
    { dims: [{ col: 'store' }], measures: [M[0], M[7]], filters: [L12, { col: 'store', op: 'top', n: 4, by: { col: 'net_sales', fn: 'sum' } }] },
    { dims: [{ col: 'region' }, { col: 'channel' }], measures: [M[0]], filters: [L12], having: [{ m: 0, min: 50000 }] },
    { dims: [], measures: M, filters: [L12, { col: 'region', op: 'in', values: ["O'Brien Hill", 'East'] }] },
    { dims: [{ col: 'order_date', level: 'year' }], measures: M, filters: [L12, { col: 'order_date', level: 'quarter', op: 'in', values: ['2025-07-01', '2026-01-01'] }] },
  ];
  const G1 = viaGrain(db, specs);
  // The filter every chart shares went to the source; the others stay in the browser.
  assert.deepEqual(G1.g.pushed, [L12]);
  assert.match(G1.sql, /\{\{rel_l12_from\}\}/, 'relative dates stay placeholders, filled per period');
  assert.ok(G1.g.dims.some((d) => d.col === 'store'), 'COUNT DISTINCT keeps its column in the grain');
  assert.ok(!G1.g.dims.some((d) => d.col === 'customer_phone'));
  for (const s of specs) same(direct(db, s).filter((r) => true), G1.answer(s), `dims=${s.dims.length} ${JSON.stringify(s).slice(0, 160)}`);
  // A cross-filter added from outside (clicking a bar of another chart) is computed in the browser, still exact.
  const xf = { col: 'region', op: 'in', values: ['North'] };
  for (const s of specs.slice(0, 3)) {
    const withX = Object.assign({}, s, { filters: s.filters.concat([xf]) });
    same(direct(db, withX), G1.answer(withX), `dims=${s.dims.length} cross-filtered ${JSON.stringify(s.dims)}`);
  }
  // Drill one level down (Region → Store) works on the grain when the drill level is kept as an extra column.
  const G2 = viaGrain(db, [specs[0]], [{ col: 'store' }]);
  const drilled = { dims: [{ col: 'store' }], measures: M, filters: [L12] };
  same(direct(db, drilled), G2.answer(drilled), 'dims=1 drilled to store');
  // Filters that are not shared need their columns at a fine enough level (rel windows not on month starts → day).
  const G3 = viaGrain(db, [{ dims: [{ col: 'region' }], measures: [M[0]], filters: [{ col: 'order_date', op: 'rel', rel: 'l30d' }] }, { dims: [{ col: 'channel' }], measures: [M[0]], filters: [L12] }]);
  assert.equal(G3.g.pushed.length, 0);
  assert.equal(G3.g.dims.find((d) => d.col === 'order_date').level, 'day');
  same(direct(db, { dims: [{ col: 'region' }], measures: [M[0]], filters: [{ col: 'order_date', op: 'rel', rel: 'l30d' }] }),
    G3.answer({ dims: [{ col: 'region' }], measures: [M[0]], filters: [{ col: 'order_date', op: 'rel', rel: 'l30d' }] }), 'dims=1 rel l30d in the browser');
});

test('the grain refuses what the model hides, and placeholders cover every relative window', () => {
  assert.throws(() => G.design(PUB, [{ dims: [{ col: 'customer_phone' }], measures: [{ fn: 'count' }] }]), /No field/);
  assert.throws(() => G.design(PUB, [{ dims: [{ col: 'region' }], measures: [{ col: 'customer_phone', fn: 'countd' }] }]), /No field/);
  assert.throws(() => G.design(PUB, [{ dims: [{ col: 'region' }], measures: [{ expr: 'COUNTD([Customer phone])' }] }]), /No field/);
  const ph = E.placeholders('2026-03-31');
  for (const k of Object.keys(E.RELATIVE)) {
    const w = E.relRange(k, new Date('2026-03-31T00:00:00Z'));
    assert.equal(ph[`rel_${k}_from`], w[0]); assert.equal(ph[`rel_${k}_to`], w[1]);
  }
  assert.equal(ph.month_start, '2026-03-01'); assert.equal(ph.prev_month_start, '2026-02-01');
  assert.equal(E.fillPlaceholders("x >= '{{rel_l12_from}}' AND {{unknown}}", ph), "x >= '2025-04-01' AND {{unknown}}");
});

test('a view (Explore state) means the same question everywhere: plans, totals, pie, cross-filters', () => {
  const S0 = W.norm({ sh: { rows: [{ id: 'a', f: 'c:region' }], cols: [{ id: 'b', f: 'c:net_sales', agg: 'sum' }, { id: 'c', f: 'k:Gross margin %' }],
    filters: [{ id: 'f', f: 'c:order_date', rel: 'l12' }, { id: 'g', f: 'c:store', top: { n: 3, dir: 'top', by: 'c:net_sales' } }] } });
  const F = W.fields(PUB, S0);
  assert.equal(F['c:region'].drill, 'c:store');
  const P = W.plans(F, S0, [{ col: 'channel', op: 'in', values: ['Online'] }]);
  assert.deepEqual(P.plan.spec.dims, [{ col: 'region' }]);
  assert.deepEqual(P.plan.spec.measures, [{ col: 'net_sales', fn: 'sum' }, { calc: 'Gross margin %' }]);
  assert.deepEqual(P.plan.spec.filters.map((f) => f.op), ['rel', 'top', 'in']);
  assert.equal(P.plan2, null);
  // Totals on a text table ask a second question at the column level.
  const T = W.norm({ sh: { rows: [{ id: 'a', f: 'c:region' }], cols: [{ id: 'd', f: 'c:channel' }], label: [{ id: 'b', f: 'c:net_sales', agg: 'sum' }] }, mark: 'text', totals: true });
  const PT = W.plans(W.fields(PUB, T), T);
  assert.ok(PT.plan2 && PT.plan2.spec.dims.length === 1 && PT.plan2.spec.dims[0].col === 'channel');
  // Answers come back as groups keyed by pill, with the totals beside them.
  const a = W.answer(W.fields(PUB, T), T, PT, [['Online', 'North', 10], ['In store', 'North', 5]], [['Online', 10], ['In store', 5]]);
  assert.equal(a.groups[0].v.a, 'North'); assert.equal(a.groups[0].m.b, 10);
  assert.deepEqual(a.grand.byCol['["Online"]'], { b: 10 });
  assert.match(W.title(W.fields(PUB, S0), S0), /Net sales.*by Region/);
  assert.equal(W.plans(W.fields(PUB, W.norm({})), W.norm({})), null);
});
