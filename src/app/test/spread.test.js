// MEDIAN, PERCENTILE and STDEV: one definition in every source and in the browser (linear interpolation at rank (n - 1) × share, the
// deviation of a sample), exact in a report's data, and refused where single periods cannot be put together.
//
//   cd app && node --test test/spread.test.js
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const E = require('../query/engine.js');
const S = require('../query/sql.js');
const G = require('../query/grain.js');
const F = require('../query/facts.js');
const T = require('../query/timecalc.js');
const A = require('../query/ask.js');
const W = require('../viz/view.js');

const col = (name, label, type, role, more) => Object.assign({ name, label, type, role }, role === 'measure' ? { agg: 'sum' } : {}, more);
const MODEL = { id: 'm', name: 'Orders', version: 1, source: { conn: 'dixi', kind: 'table', schema: 'main', table: 'orders' }, rls: { column: 'region' },
  columns: [col('day', 'Order date', 'date', 'dimension'), col('region', 'Region', 'string', 'dimension'), col('store', 'Store', 'string', 'dimension'), col('value', 'Order value', 'number', 'measure'), col('items', 'Items', 'number', 'measure'), col('note', 'Note', 'string', 'dimension')],
  calcs: [{ name: 'Middle order', expr: 'MEDIAN([Order value])', status: 'approved' }] };
const PUB = { id: 'm', name: 'Orders', fields: MODEL.columns, calcs: MODEL.calcs };
let seed = 5; const rnd = () => (seed = (seed * 16807) % 2147483647, (seed - 1) / 2147483646);
const ROWS = [];
for (let i = 0; i < 900; i++) ROWS.push({ day: `2026-0${1 + (i % 6)}-${String(1 + (i % 28)).padStart(2, '0')}`, region: ['North', 'South', null][i % 3], store: 'S' + (i % 7), value: i % 13 === 0 ? null : Math.round(rnd() * 40000) / 100, items: Math.floor(rnd() * 5), note: null });
ROWS.push({ day: '2026-07-01', region: 'East', store: 'S1', value: 12.5, items: 1, note: null }, { day: '2026-07-01', region: 'West', store: 'S1', value: null, items: null, note: null });
let DB = null;
function db() {
  if (DB) return DB;
  const { DatabaseSync } = require('node:sqlite'); DB = new DatabaseSync(':memory:');
  DB.exec('CREATE TABLE orders (day TEXT, region TEXT, store TEXT, value REAL, items INTEGER, note TEXT)');
  const s = DB.prepare('INSERT INTO orders VALUES (?, ?, ?, ?, ?, ?)'); ROWS.forEach((r) => s.run(r.day, r.region, r.store, r.value, r.items, r.note)); return DB;
}
const TODAY = new Date('2026-07-10T00:00:00Z');
const sql = (spec, opts, t) => S.compileView(t || 'dixi', { projectId: 'p' }, MODEL, spec, Object.assign({ scope: null, today: TODAY }, opts)).sql;
const ask = (spec, opts) => db().prepare(sql(spec, opts)).all().map((r) => Object.values(r));
// Worked out here once more, the long way: sort, take the two neighbors, go the rest of the way between them.
const pct = (xs, p) => { const a = xs.filter((x) => x !== null).sort((x, y) => x - y); if (!a.length) return null; const k = (a.length - 1) * p, f = Math.floor(k + 1e-9); return a[f] + ((a[f + 1] ?? a[f]) - a[f]) * (k - f); };
const dev = (xs) => { const a = xs.filter((x) => x !== null), m = a.reduce((s, x) => s + x, 0) / a.length; return a.length < 2 ? null : Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const near = (a, b, what) => { if (b === null) return assert.equal(a, null, what); assert.ok(a !== null && Math.abs(a - b) < 1e-7 * Math.max(1, Math.abs(b)), `${what}: ${a} and not ${b}`); };
const V = { col: 'value' }, OF = (fn) => Object.assign({ fn }, V);

test('known numbers: the definition of Excel PERCENTILE.INC and STDEV.S', () => {
  const list = (xs) => xs.map((v) => ({ v })), a = (xs, fn) => E.agg(list(xs), 'v', fn);
  assert.equal(a([1, 2, 3, 4], 'median'), 2.5); assert.equal(a([3, 1, 2], 'median'), 2); near(a([15, 20, 35, 40, 50], 'p40'), 29, 'p40'); near(a([1, 2, 3, 4], 'p75'), 3.25, 'p75');
  near(a([2, 4, 4, 4, 5, 5, 7, 9], 'stdev'), 2.138089935, 'stdev');
  assert.equal(a([7], 'p90'), 7); assert.equal(a([7], 'stdev'), null, 'one value has no spread'); assert.equal(a([], 'median'), null); assert.equal(a([null, 5, null], 'median'), 5, 'empty is not 0');
  near(a([1e9 + 4, 1e9 + 7, 1e9 + 13, 1e9 + 16], 'stdev'), 5.477225575, 'large numbers keep their small spread');
});

test('the source and the browser give the same numbers, group by group, with other totals beside them', () => {
  const dims = [{ col: 'region' }, { col: 'day', level: 'month' }], fns = ['median', 'p90', 'p2.5', 'stdev', 'sum', 'avg', 'count', 'countd'];
  const measures = fns.map(OF).concat([{ fn: 'count' }, { calc: 'Middle order' }, { expr: 'PERCENTILE([Order value], 0.75) - PERCENTILE([Order value], 0.25)' }, { expr: 'STDEV([Order value]) / AVG([Order value])' }, { expr: 'MEDIAN(IF [Items] > 1 THEN [Order value] / [Items] END)' }]);
  const got = ask({ dims, measures }); assert.equal(got.length, new Set(ROWS.map((r) => r.region + r.day.slice(0, 7))).size);
  for (const r of got) {
    const mine = ROWS.filter((x) => x.region === r[0] && x.day.slice(0, 7) === r[1].slice(0, 7)), v = mine.map((x) => x.value), full = v.filter((x) => x !== null), at = JSON.stringify(r.slice(0, 2));
    near(r[2], pct(v, 0.5), at + ' median'); near(r[3], pct(v, 0.9), at + ' p90'); near(r[4], pct(v, 0.025), at + ' p2.5'); near(r[5], dev(v), at + ' stdev');
    near(r[6], full.length ? full.reduce((a, b) => a + b, 0) : null, at + ' sum'); assert.equal(r[8], full.length); assert.equal(r[9], new Set(full).size); assert.equal(r[10], mine.length); near(r[11], pct(v, 0.5), 'calc');
    near(r[12], full.length ? pct(v, 0.75) - pct(v, 0.25) : null, at + ' middle half'); near(r[13], full.length > 1 ? dev(v) / (full.reduce((a, b) => a + b, 0) / full.length) : null, at + ' relative spread');
    near(r[14], pct(mine.map((x) => (x.items > 1 && x.value !== null ? x.value / x.items : null)), 0.5), at + ' median of an expression');
    const js = E.run(mine, { dims: [], measures: [OF('median'), OF('stdev'), { ast: E.parse('PERCENTILE([value], 0.9)', (n) => ({ kind: 'col', name: n, type: 'number' })) }], filters: [] }, { today: TODAY }).rows[0]; near(js[0], r[2], 'js'); near(js[1], r[5], 'js'); near(js[2], r[3], 'js');
  }
  near(ask({ dims: [], measures: [OF('median')] })[0][0], pct(ROWS.map((r) => r.value), 0.5), 'one number for all rows');
  assert.deepEqual(ask({ dims: [], measures: [OF('median'), OF('stdev')], filters: [{ col: 'region', op: 'in', values: ['Nowhere'] }] }), [[null, null]]);
});

test('row-level security, filters, order, limits and conditions reach the ranks', () => {
  const north = ROWS.filter((r) => r.region === 'North');
  assert.match(sql({ dims: [], measures: [OF('p90')] }, { scope: ['North'] }), /FROM "orders" WHERE "region" IN \('North'\)\) dixi_r$/, 'inside the ranked rows, not around them');
  near(ask({ dims: [], measures: [OF('p90')] }, { scope: ['North'] })[0][0], pct(north.map((r) => r.value), 0.9), 'scope');
  const by = ask({ dims: [{ col: 'store' }], measures: [OF('median')], order: { m: 0, dir: 'desc' }, limit: 3, having: [{ m: 0, min: 1 }] });
  const all = [...new Set(ROWS.map((r) => r.store))].map((s) => [s, pct(ROWS.filter((r) => r.store === s).map((r) => r.value), 0.5)]).sort((a, b) => b[1] - a[1]).slice(0, 3); assert.deepEqual(by.map((r) => r[0]), all.map((r) => r[0])); by.forEach((r, i) => near(r[1], all[i][1], r[0]));
});

test('every source is asked in its own words, and only the three without such a function rank the rows', () => {
  const q = (t, fn) => sql({ dims: [{ col: 'region' }], measures: [OF(fn)] }, null, t);
  assert.match(q('postgres', 'p90'), /PERCENTILE_CONT\(0\.9\) WITHIN GROUP \(ORDER BY CAST\("value" AS DOUBLE PRECISION\)\)/); assert.match(q('snowflake', 'median'), /PERCENTILE_CONT\(0\.5\) WITHIN GROUP \(ORDER BY "value"\)/);
  assert.match(q('databricks', 'p90'), /PERCENTILE\(`value`, 0\.9\)/); assert.match(q('bigquery', 'p90'), /ARRAY_AGG\(CAST\(`value` AS FLOAT64\) IGNORE NULLS ORDER BY CAST\(`value` AS FLOAT64\)\)\[SAFE_OFFSET\(CAST\(FLOOR\(\(COUNT\(`value`\) - 1\) \* 0\.9\) AS INT64\)\)\]/);
  for (const t of ['postgres', 'snowflake', 'databricks', 'bigquery']) { assert.doesNotMatch(q(t, 'p90'), /dixi_r/); assert.match(q(t, 'stdev'), /STDDEV_SAMP\(/); }
  for (const t of ['mysql', 'sqlserver', 'dixi']) assert.match(q(t, 'p90'), /ROW_NUMBER\(\) OVER \(PARTITION BY .+, CASE WHEN .+ IS NULL THEN 1 ELSE 0 END ORDER BY /);
  assert.match(q('sqlserver', 'p90'), /^SELECT TOP 5001 d0 AS d0, SUM\(CASE WHEN .*CAST\(0\.9 AS FLOAT\)/); assert.match(q('mysql', 'p90'), /\* 0\.9e0\)/); assert.match(q('mysql', 'stdev'), /STDDEV_SAMP\(`value`\)/); assert.match(q('sqlserver', 'stdev'), /STDEV\(\[value\]\)/);
  assert.doesNotMatch(q('mysql', 'sum'), /dixi_r/, 'a sum is asked as before');
});

test('a report: exact from its own rows, at any level of detail', () => {
  const specs = [{ dims: [{ col: 'region' }], measures: ['median', 'p90', 'stdev', 'avg', 'sum'].map(OF), filters: [] }, { dims: [{ col: 'day', level: 'quarter' }], measures: [OF('stdev'), { col: 'items', fn: 'p75' }, { expr: 'STDEV([Order value]) / AVG([Order value])' }], filters: [] },
    { dims: [], measures: [{ calc: 'Middle order' }, { expr: 'STDEV([Order value] / 2)' }, { expr: 'MEDIAN([Order value] * [Items])' }], filters: [{ col: 'store', op: 'in', values: ['S1', 'S2'] }] }];
  const g = G.design(PUB, specs, {}), src = G.sourceSpec(g), c = S.compileView('dixi', {}, MODEL, src.spec, { scope: null, today: TODAY, grain: true, names: src.names }), rows = db().prepare(c.sql).all();
  for (const sp of specs) {
    const want = new Map(ask(sp).map((r) => [JSON.stringify(r.slice(0, sp.dims.length)), r])), got = G.answer(rows, g, sp, TODAY); assert.equal(got.length, want.size);
    for (const r of got) { const w = want.get(JSON.stringify(r.slice(0, sp.dims.length))); assert.ok(w, JSON.stringify(r)); r.forEach((x, i) => i < sp.dims.length || near(x, w[i], JSON.stringify(sp.measures[i - sp.dims.length]) + JSON.stringify(r.slice(0, sp.dims.length)))); }
  }
  // Only the spread: three numbers per group are enough, no row of single orders is kept.
  const small = G.design(PUB, [{ dims: [{ col: 'region' }], measures: [OF('stdev')], filters: [] }], {}); assert.deepEqual(small.dims.map((d) => d.name), ['region']); assert.deepEqual(small.measures.map((m) => m.name).sort(), ['cnt__value', 'ss__value', 'sum__value']);
  for (const t of ['postgres', 'mysql', 'sqlserver', 'snowflake', 'databricks', 'bigquery']) { const s = G.sourceSpec(small); assert.match(S.compileView(t, { projectId: 'p' }, MODEL, s.spec, { scope: null, grain: true, names: s.names }).sql, t === 'sqlserver' ? /\(VAR\(/ : /\(VAR_SAMP\(/); }
});

test('formulas: read, written again, and refused in words', () => {
  const res = S.resolver(MODEL), p = (x, o) => E.parse(x, res, Object.assign({ rows: true }, o));
  for (const x of ['MEDIAN([value])', 'PERCENTILE([value], 0.9)', 'PERCENTILE([value], 0.975)', 'STDEV([value])', 'PERCENTILE([value] / [items], 0.1)', 'STDEV([value]) / AVG([value])']) { const t = E.unparse(p(x)); assert.deepEqual(p(t), p(x), t); }
  assert.equal(p('percentile([Order value], .5)'.replace('.5', '0.5')).fn, 'median'); assert.equal(p('PERCENTILE([Order value], 0.9)').fn, 'p90');
  const no = (x, re) => assert.throws(() => p(x), re, x);
  no('PERCENTILE([Order value])', /share between 0 and 1/); no('PERCENTILE([Order value], 90)', /share between 0 and 1/); no('PERCENTILE([Order value], 0)', /share between 0 and 1/); no('PERCENTILE([Order value], [Items])', /share between 0 and 1/); no('PERCENTILE([Order value], 0.9', /share between 0 and 1/);
  no('MEDIAN([Region])', /numeric field/); no('STDEV([Order date])', /numeric field/); no('MEDIAN(IF [Items] > 1 THEN "a" END)', /requires a number/); no('MEDIAN(SUM([Order value]))', /another aggregation/); no('SS([Order value])', /Unknown function/);
  assert.throws(() => sql({ dims: [], measures: [{ col: 'region', fn: 'median' }] }), /not a number/); assert.throws(() => sql({ dims: [], measures: [{ col: 'value', fn: 'p100' }] }), /Unknown aggregation "p100"/); assert.throws(() => sql({ dims: [], measures: [{ col: 'value', fn: 'ss' }] }), /Unknown aggregation/);
});

test('single periods cannot be put together: no running total, no year to date, no moving average, no adding up', () => {
  const res = S.resolver(MODEL); for (const x of ['MEDIAN([value])', 'PERCENTILE([value], 0.9)', 'STDEV([value])', 'SUM([value]) / STDEV([value])']) assert.deepEqual(E.runningParts(E.parse(x, res, { rows: true })), { none: true });
  const env = { asOf: '2026-07-01', today: TODAY, ast: (m) => S.measureAst(MODEL, [], m), isDate: (c) => c === 'day' };
  assert.throws(() => T.plan({ dims: [{ col: 'day', level: 'month' }], measures: [Object.assign({ over: { kind: 'ytd' } }, OF('median'))], filters: [] }, env), /medians, percentiles and standard deviations/);
  const f = W.fields(PUB, W.norm({})), pill = (agg, more) => W.vizPill(f, Object.assign({ id: 'a', f: 'c:value', agg }, more)); assert.equal(pill('median').adds, false); assert.equal(pill('p90').label, 'P90(Order value)'); assert.equal(pill('stdev', { calc: 'run' }).run.none, true); assert.equal(pill('sum').adds, true);
});

test('models on several tables, and questions in words', async () => {
  const m = Object.assign({}, MODEL, { factLabel: 'Orders', joins: [], facts: [{ alias: 'goals', label: 'Goals', source: { kind: 'table', schema: 'main', table: 'goals' }, map: [{ col: 'store', src: 'store' }] }],
    columns: MODEL.columns.concat([col('goals__store', 'Goals · Store', 'string', 'dimension', { t: 'goals', src: 'store', fact: true, hidden: true }), col('goals__goal', 'Goal', 'number', 'measure', { t: 'goals', src: 'goal', fact: true })]) });
  db().exec("DROP TABLE IF EXISTS goals; CREATE TABLE goals (store TEXT, goal REAL); INSERT INTO goals VALUES ('S1', 10), ('S1', 30), ('S2', 50)");
  const exec = async ({ sql: q, max }) => { const rows = db().prepare(q).all().map((r) => Object.values(r)); return { rows: rows.slice(0, max), truncated: rows.length > max }; };
  const r = (await F.ask('dixi', {}, m, { dims: [{ col: 'store' }], measures: [OF('p90'), { col: 'goals__goal', fn: 'median' }, { expr: 'MEDIAN([Order value]) / STDEV([Goal])' }], filters: [] }, { scope: null, today: TODAY }, 'query', exec)).rows.find((x) => x[0] === 'S1'), v = ROWS.filter((x) => x.store === 'S1').map((x) => x.value);
  near(r[1], pct(v, 0.9), 'p90 of orders'); assert.equal(r[2], 20); near(r[3], pct(v, 0.5) / Math.sqrt(200), 'both tables');
  const f = W.fields(PUB, W.norm({})), said = (q) => JSON.stringify(A.parse(q, f, {})); assert.match(said('median order value by store'), /"agg":"median"/); assert.match(said('90th percentile of order value by store'), /"agg":"p90"/); assert.match(said('p95 order value by month'), /"agg":"p95"/); assert.match(said('standard deviation of order value by region'), /"agg":"stdev"/);
});
