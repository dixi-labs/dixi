// Cohorts (query/cohort.ts): who started when is looked up in all rows, for a source and for a report alike, and the triangle says
// 0 where nobody came, nothing where the period lies ahead, and leaves out of the average what is not over yet.
//
//   cd app && node --test test/cohort.test.js
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const E = require('../query/engine.js');
const S = require('../query/sql.js');
const G = require('../query/grain.js');
const C = require('../query/cohort.js');
const W = require('../viz/view.js');
const V = require('../viz/viz.js');
const P = require('../viz/params.js');

const col = (name, label, type, role) => Object.assign({ name, label, type, role }, role === 'measure' ? { agg: 'sum' } : {});
const MODEL = { id: 'm', name: 'Orders', version: 1, source: { conn: 'dixi', kind: 'table', schema: 'main', table: 'orders' }, columns: [col('day', 'Order date', 'date', 'dimension'), col('cust', 'Customer ID', 'string', 'dimension'), col('region', 'Region', 'string', 'dimension'), col('revenue', 'Revenue', 'number', 'measure')], calcs: [] };
const PUB = { id: 'm', name: 'Orders', fields: MODEL.columns, calcs: [] };
let seed = 5; const rnd = () => (seed = (seed * 16807) % 2147483647, (seed - 1) / 2147483646);
const ROWS = [], day0 = Date.parse('2025-01-03T00:00:00Z');
for (let i = 0; i < 2600; i++) { const d = Math.floor(rnd() * 580), c = Math.floor(rnd() * (60 + d)); ROWS.push({ day: rnd() < 0.01 ? null : new Date(day0 + d * 864e5).toISOString().slice(0, 10), cust: c % 41 === 0 ? (c % 2 ? null : '') : 'C' + c, region: ['North', 'South'][c % 2 ^ (rnd() < 0.2 ? 1 : 0)], revenue: Math.round(rnd() * 900) / 10 }); }
const { DatabaseSync } = require('node:sqlite');
const DB = new DatabaseSync(':memory:'); DB.exec('CREATE TABLE orders (day TEXT, cust TEXT, region TEXT, revenue REAL)'); { const s = DB.prepare('INSERT INTO orders VALUES (?, ?, ?, ?)'); ROWS.forEach((r) => s.run(r.day, r.cust, r.region, r.revenue)); }
const TODAY = new Date('2026-08-05T00:00:00Z');
const ask = (spec, scope, model) => DB.prepare(S.compileView('dixi', {}, model || MODEL, spec, { scope: scope || null, today: TODAY }).sql).all().map((r) => Object.values(r));
const pill = (f, more) => Object.assign({ id: f + JSON.stringify(more || ''), f }, more);
const view = (more, m, level) => W.norm(Object.assign({ mark: 'cohort', sh: { rows: [pill('c:day', { level: level || 'month' })], detail: [pill('c:cust')], color: m ? [m] : [], filters: (more && more.filters) || [] } }, more && more.state));
const specOf = (s, extra) => W.plans(W.fields(PUB, s), s, extra).plan.spec;
/** The same by hand: a map «first|period» → a set of customers, or a sum. */
const plain = (rows, level, value) => { const f = {}, out = {}; rows = rows.filter((r) => r.day && r.cust); rows.forEach((r) => { const p = E.levelOf(r.day, level); if (!f[r.cust] || p < f[r.cust]) f[r.cust] = p; }); rows.forEach((r) => { const k = f[r.cust] + '|' + E.levelOf(r.day, level); if (value) out[k] = (out[k] || 0) + r.revenue; else (out[k] = out[k] || new Set()).add(r.cust); }); if (!value) Object.keys(out).forEach((k) => { out[k] = out[k].size; }); return out; };
const same = (got, want, at) => { const g = Object.fromEntries(got.map((r) => [r[0] + '|' + r[1], r[2]])); assert.deepEqual(Object.keys(g).sort(), Object.keys(want).sort(), at); Object.keys(want).forEach((k) => assert.ok(Math.abs(g[k] - want[k]) < 1e-6, `${at} ${k}: ${g[k]} and not ${want[k]}`)); };
const report = (specs) => { const g = G.design(PUB, specs, {}), src = G.sourceSpec(g), data = DB.prepare(S.compileView('dixi', {}, MODEL, src.spec, { scope: null, today: TODAY, grain: true, names: src.names }).sql).all(); return (spec) => G.answer(data, g, spec, TODAY); };

test('customers and money by first period: the source, a report and a count by hand agree at every level', () => {
  for (const level of C.LEVELS) for (const m of [null, pill('c:revenue', { agg: 'sum' })]) {
    const sp = specOf(view(null, m, level)), a = level === 'day' ? null : ask(sp), want = plain(ROWS, level, !!m); if (a) same(a, want, 'source ' + level);
    same(report([sp])(sp), want, 'report ' + level);
  }
});

test('a filter on the date chooses cohorts, never who is new; other filters choose rows', () => {
  const all = plain(ROWS, 'month'), pick = (f) => Object.fromEntries(Object.entries(all).filter(([k]) => f(k.slice(0, 10))));
  const cases = [[pill('c:day', { rel: 'l6' }), (d) => { const w = E.relRange('l6', TODAY); return d >= w[0] && d < w[1]; }], [pill('c:day', { level: 'month', vals: ['2025-03-01', '2025-05-01'] }), (d) => d === '2025-03-01' || d === '2025-05-01'], [pill('c:day', { level: 'day', vals: ['2025-03-17'] }), (d) => d === '2025-03-01'],
    [pill('c:day', { level: 'year', vals: ['2026-01-01'] }), (d) => d.startsWith('2026')], [pill('c:day', { level: 'month', mode: 'out', vals: ['2025-03-01'] }), (d) => d !== '2025-03-01'], [pill('c:day', { level: 'moy', vals: [4] }), (d) => d.slice(5, 7) === '04']];
  for (const [f, keep] of cases) { const sp = specOf(view({ filters: [f] })), want = pick(keep), a = ask(sp); assert.ok(Object.keys(want).length); same(a, want, JSON.stringify(f)); same(report([sp])(sp), want, 'report ' + JSON.stringify(f)); assert.equal(a[0][4], '2026-08-01', 'the last period of all, whatever is shown'); }
  const north = specOf(view({ filters: [pill('c:region', { vals: ['North'] })] })), rows = ROWS.filter((r) => r.region === 'North'); same(ask(north), plain(rows, 'month'), 'region'); same(report([north])(north), plain(rows, 'month'), 'region in a report');
  assert.throws(() => ask(specOf(view({ filters: [pill('c:day', { level: 'weekday', vals: [1] })] }))), /chooses which cohorts/);
});

test('row-level security stands inside: the first order a person cannot see does not exist', () => {
  const m = Object.assign({}, MODEL, { rls: { column: 'region' } }), sp = specOf(view()); same(ask(sp, ['South'], m), plain(ROWS.filter((r) => r.region === 'South'), 'month'), 'scope'); assert.equal(ask(sp, [], m).length, 0);
});

test('a model that needs a date filter is read from that date on', () => {
  const m = Object.assign({}, MODEL, { dateFilter: 'day' }), w = E.relRange('l6', TODAY), rows = ROWS.filter((r) => r.day && r.day >= w[0] && r.day < w[1]);
  assert.throws(() => ask(specOf(view()), null, m), /needs a filter/); same(ask(specOf(view({ filters: [pill('c:day', { rel: 'l6' })] })), null, m), plain(rows, 'month'), 'from the filter on');
});

test('a report with a cohort next to other charts: the date filter they share does not reach the source', () => {
  const f = pill('c:day', { rel: 'l6' }), co = specOf(view({ filters: [f] })), bar = W.norm({ mark: 'bar', sh: { cols: [pill('c:region')], rows: [pill('c:revenue', { agg: 'sum' })], filters: [f] } }), sb = specOf(bar), g = G.design(PUB, [co, sb], {}); assert.deepEqual(g.pushed, []);
  const at = report([co, sb]); same(at(co), Object.fromEntries(ask(co).map((r) => [r[0] + '|' + r[1], r[2]])), 'cohort'); assert.deepEqual(at(sb).map((r) => r.map((x) => typeof x === 'number' ? Math.round(x * 10) : x)), ask(sb).map((r) => r.map((x) => typeof x === 'number' ? Math.round(x * 10) : x)));
  // A click in another chart reaches it: a region as rows, a month as the cohort of that month.
  const click = specOf(view(), [{ col: 'day', level: 'month', op: 'in', values: ['2025-06-01'] }, { col: 'region', op: 'in', values: ['North'] }]); same(report([co, click])(click), Object.fromEntries(Object.entries(plain(ROWS.filter((r) => r.region === 'North'), 'month')).filter(([k]) => k.startsWith('2025-06'))), 'click');
});

test('median, a formula and a parameter as the measure', () => {
  const med = specOf(view(null, pill('c:revenue', { agg: 'median' }))), a = ask(med), b = report([med])(med); assert.equal(a.length, b.length); const k = new Map(b.map((r) => [r[0] + r[1], r[2]])); a.forEach((r) => assert.ok(Math.abs(k.get(r[0] + r[1]) - r[2]) < 1e-9));
  const locals = [{ name: 'Up', expr: '0.1', param: { min: 0, max: 1, step: 0.1, start: 0.1 } }, { name: 'New revenue', expr: 'SUM([Revenue]) * (1 + [Up])' }], s = view({ state: { locals } }, pill('l:New revenue')), F = W.fields(PUB, s), sp = W.plans(F, s).plan.spec, x = P.split(F, sp); assert.equal(x.needs, false);
  const got = x.finish(ask(x.ask)), want = plain(ROWS, 'month', true); Object.keys(want).forEach((q) => { want[q] *= 1.1; }); same(got, want, 'parameter'); assert.equal(got[0][4], '2026-08-01', 'the ends of the data stay on the line');
});

test('the triangle: 0 is a number, what lies ahead is empty, an open period is in no average', () => {
  const c = (first, at, v) => ({ first, at, v, lo: '2026-01-01', hi: '2026-04-01' }), cells = [c('2026-01-01', '2026-01-01', 10), c('2026-01-01', '2026-03-01', 4), c('2026-01-01', '2026-04-01', 1), c('2026-02-01', '2026-02-01', 30), c('2026-02-01', '2026-03-01', 15), c('2026-04-01', '2026-04-01', 5)];
  const T = C.triangle(cells, { level: 'month', today: '2026-04-20', zero: true, adds: true }); assert.deepEqual(T.lines.map((l) => l.cells.map((x) => x.share)), [[1, 0, 0.4, 0.1], [1, 0.5, 0], [1]]); assert.equal(T.before, true); assert.equal(T.open, true); assert.equal(T.lines[1].cells[2].open, true);
  assert.deepEqual(T.mean.map((m) => [m.age, +m.share.toFixed(4), m.of]), [[0, 1, 2], [1, 0.375, 2], [2, 0.4, 1]], 'weighted: (0 + 15) of 40');
  assert.equal(C.triangle(cells, { level: 'month', today: '2026-04-20', zero: false, adds: false }).lines[0].cells[1].share, null); assert.deepEqual(C.triangle(cells, { level: 'month', today: '2026-04-20', zero: true, adds: true, cut: true }).lines.map((l) => l.first), ['2026-02-01', '2026-04-01']);
  assert.equal(C.age('2025-11-01', '2026-02-01', 'month'), 3); assert.equal(C.age('2025-10-01', '2026-04-01', 'quarter'), 2); assert.equal(C.age('2025-12-29', '2026-01-12', 'week'), 2); assert.equal(C.age('2026-02-27', '2026-03-02', 'day'), 3);
});

test('what is drawn: a table and curves, or what is missing', () => {
  const draw = (s, F) => { F = F || W.fields(PUB, s); const pl = W.plans(F, s), a = W.answer(F, s, pl, pl.cohort ? ask(pl.plan.spec) : []); return V.render(W.vm(F, s, a.groups.length ? a.groups : [{ v: {}, m: {} }], 900, 400, { today: '2026-08-05' })); };
  const t = draw(view()); assert.equal(t.label, 'Cohort retention'); assert.match(t.html, /Months later/); assert.match(t.html, /Weighted average/); assert.match(t.html, /\*<\/td>/); assert.match(t.html, /data starts in Jan 2025/); assert.ok(t.marks.every((g) => g.tip && !Object.keys(g.v).length), 'a cell is no filter');
  const cv = draw(view({ state: { cohort: { curve: true } } })); assert.match(cv.html, /<polyline/); assert.doesNotMatch(cv.html, /NaN|undefined/); assert.match(draw(view({ state: { cohort: { num: true } } }, pill('c:revenue', { agg: 'avg' }))).html, /does not add up/);
  assert.match(draw(W.norm({ mark: 'cohort', sh: { rows: [pill('c:day', { level: 'month' })] } })).html, /requires a date, a field that says who/); assert.match(draw(view(null, pill('c:revenue', { agg: 'sum', calc: 'run' }))).html, /without a comparison/); assert.match(draw(view(null, null, 'moy')).html, /by day, week, month/);
  assert.equal(W.title(W.fields(PUB, view()), view()), 'Retention of Customer ID by month');
  assert.equal(C.who(W.fields(PUB, view())), 'c:cust'); assert.equal(C.who(W.fields({ fields: [col('order_id', 'Order ID', 'string', 'dimension'), col('customer_name', 'Customer name', 'string', 'dimension')] }, view())), '');
});

test('the SQL of every source', () => {
  for (const t of ['postgres', 'mysql', 'sqlserver', 'snowflake', 'databricks', 'bigquery', 'dixi']) {
    const q = S.compileView(t, { database: 'd', project: 'p' }, MODEL, specOf(view({ filters: [pill('c:day', { rel: 'l6' }), pill('c:region', { vals: ['North'] })] }, pill('c:revenue', { agg: 'median' }))), { scope: null, today: TODAY });
    assert.match(q.sql, /MIN\(.+\) OVER \(PARTITION BY .cust.\) AS c/, t); assert.match(q.sql, /WHERE .region. IN \(N?'North'\) AND .cust. IS NOT NULL/, t); assert.match(q.sql, /WHERE d0 >= N?'2026-0\d-01' AND d0 < /, t); assert.equal((q.sql.match(/\(/g) || []).length, (q.sql.match(/\)/g) || []).length, t); if (process.env.SHOW) console.log(t, q.sql, '\n');
  }
});

test('«customer retention by month» in words, and a file with the numbers', () => {
  const A = require('../query/ask.js'), F = W.fields(PUB, view()), a = A.parse('customer retention by quarter', F, {}); assert.equal(a.state.mark, 'cohort'); assert.equal(W.title(W.fields(PUB, a.state), a.state), 'Retention of Customer ID by quarter'); assert.deepEqual(a.unknown, []);
  assert.equal(A.parse('cohort of revenue', F, {}).state.sh.color[0].f, 'c:revenue');
  const named = { fields: MODEL.columns.concat(col('ret', 'Retention', 'number', 'measure')) }; assert.notEqual(A.parse('retention by region', W.fields(named, view()), {}).state.mark, 'cohort');
  const s = view(), pl = W.plans(F, s), x = require('../viz/retention.js').lines(W.vm(F, s, W.answer(F, s, pl, ask(pl.plan.spec)).groups, 900, 400, { today: '2026-08-05' })); assert.equal(x[0].length, x[1].length); assert.deepEqual(x[1].slice(0, 3), ['2025-01-01', 0, '2025-01-01']); assert.equal(x[1][5], 1);
});
