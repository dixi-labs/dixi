// Groups of values, ranges of a number, weeks and the parts of a date: the same from SQL and from JavaScript, nothing lost on
// the way (totals add up), and the same numbers again in a report made from a dashboard.
//
//   cd app && node --test test/groups.test.js
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Q = require('../query/engine.js');
const S = require('../query/sql.js');
const G = require('../query/grain.js');
const V = require('../viz/viz.js');
const W = require('../viz/view.js');
const A = require('../query/ask.js');

const COLS = [{ name: 'at', label: 'Order date', type: 'date', role: 'dimension', time: true }, { name: 'store', label: 'Store', type: 'string', role: 'dimension' }, { name: 'sales', label: 'Net sales', type: 'number', role: 'measure', agg: 'sum' }];
const MODEL = { id: 'm1', name: 'Sales', source: { conn: 'dixi', kind: 'table', schema: 'main', table: 'sales' }, columns: COLS, fields: COLS, calcs: [] };
const ROWS = [];
for (let i = 0; i < 400; i++) {
  const d = new Date(Date.UTC(2025, 10, 20, (i * 7) % 24, 15) + i * 86400000 * 1.3);
  ROWS.push({ at: i % 50 === 0 ? null : d.toISOString().slice(0, 19), store: i % 23 === 0 ? null : 'Store ' + String(i % 7).padStart(2, '0'), sales: i % 29 === 0 ? null : (i * 53) % 1200 - 40 + (i % 10) / 10 });
}
function sqlite(rows = ROWS) {
  const { DatabaseSync } = require('node:sqlite'), db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE "sales" ("at" TEXT, store TEXT, sales REAL)');
  const ins = db.prepare('INSERT INTO "sales" VALUES (?,?,?)'); rows.forEach((r) => ins.run(r.at, r.store, r.sales));
  return (sql) => db.prepare(sql).all().map((r) => Object.values(r));
}
const near = (a, b) => (typeof a === 'number' && typeof b === 'number' ? Math.abs(a - b) < 1e-6 * Math.max(1, Math.abs(a)) : a === b);
const same = (a, b, n, what) => { const m = new Map(b.map((r) => [JSON.stringify(r.slice(0, n)), r])); assert.equal(a.length, b.length, what); a.forEach((r) => { const x = m.get(JSON.stringify(r.slice(0, n))); assert.ok(x, `${what}: ${JSON.stringify(r)} missing`); r.forEach((v, i) => assert.ok(near(v, x[i]), `${what}: ${JSON.stringify(r)} vs ${JSON.stringify(x)}`)); }); };
const sql = (spec, opts) => S.compileView('dixi', {}, MODEL, spec, Object.assign({ scope: null }, opts)).sql;

test('weeks start on Monday, and weekday, month of year and hour are numbers in their own order', () => {
  const all = sqlite();
  for (const level of Q.LEVELS.concat(Q.PARTS)) {
    const spec = { dims: [{ col: 'at', level }], measures: [{ col: 'sales', fn: 'sum' }, { fn: 'count' }] };
    same(all(sql(spec)), Q.run(ROWS, { dims: spec.dims, measures: [{ col: 'sales', fn: 'sum' }, { fn: 'count' }] }).rows, 1, level);
    const f = { dims: [{ col: 'store' }], measures: [{ fn: 'count' }], filters: [{ col: 'at', level, op: 'in', values: [Q.levelOf(ROWS[77].at, level), Q.levelOf(ROWS[200].at, level)] }] };
    // (Row 200 has no date: «(empty)» picked in a list keeps exactly the rows without one, and excluding it leaves them out.)
    for (const op of ['in', 'notin']) { f.filters[0].op = op; same(all(sql(f)), Q.run(ROWS, { dims: f.dims, measures: f.measures, filters: f.filters }).rows, 1, op + ' on ' + level); }
  }
  // The week of 1 January 2027 begins on 28 December 2026.
  assert.equal(Q.levelOf('2027-01-01', 'week'), '2026-12-28'); assert.equal(Q.levelOf('2026-12-28', 'week'), '2026-12-28'); assert.equal(Q.levelOf('2027-01-03', 'week'), '2026-12-28');
  assert.deepEqual(sqlite([{ at: '2027-01-01', store: 'a', sales: 1 }, { at: '2026-12-27', store: 'a', sales: 1 }])(sql({ dims: [{ col: 'at', level: 'week' }], measures: [{ fn: 'count' }] })), [['2026-12-21', 1], ['2026-12-28', 1]]);
  assert.deepEqual(['week', 'weekday', 'moy', 'hour'].map((l) => Q.levelLabel('2027-01-01T08:30:00', l)), ['28 Dec 2026', 'Fri', 'Jan', '08:00']);
  assert.deepEqual([Q.shiftLevel('2026-12-28', 'week', -1), Q.shiftLevel(1, 'weekday', -1), Q.shiftLevel(5, 'moy', -1), Q.shiftLevel(0, 'hour', -1)], ['2026-12-21', null, 4, null]);
  for (const [t, re] of [['postgres', /date_trunc\('week'/], ['mysql', /INTERVAL WEEKDAY\(`at`\) DAY/], ['sqlserver', /DATEDIFF\(day, '19000101', \[at\]\) % 7/], ['snowflake', /DAYOFWEEKISO/], ['databricks', /date_trunc\('WEEK'/], ['bigquery', /ISOWEEK/]])
    assert.match(S.compileView(t, { projectId: 'p' }, Object.assign({}, MODEL, { source: { kind: 'table', schema: t === 'databricks' ? 'c.s' : 's', table: 'x' } }), { dims: [{ col: 'at', level: 'week' }, { col: 'at', level: 'hour' }], measures: [{ fn: 'count' }] }, { scope: null }).sql, re, t);
});

test('times kept in UTC are read on the clock of the installation, in groups, filters and formulas alike', () => {
  const m = Object.assign({}, MODEL, { columns: COLS.map((c) => (c.name === 'at' ? Object.assign({}, c, { utc: true }) : c)) }), rows = [{ at: '2026-03-01T18:30:00', store: 'a', sales: 1 }, { at: '2026-03-01T16:59:00', store: 'b', sales: 2 }], all = sqlite(rows);
  const ask = (spec, o) => all(S.compileView('dixi', {}, m, spec, Object.assign({ scope: null, utcMin: 420, today: new Date('2026-03-02T00:00:00Z') }, o)).sql);
  assert.deepEqual(ask({ dims: [{ col: 'at', level: 'day' }, { col: 'at', level: 'hour' }], measures: [{ col: 'sales', fn: 'sum' }] }), [['2026-03-01', 23, 2], ['2026-03-02', 1, 1]]);
  assert.deepEqual(ask({ dims: [], measures: [{ fn: 'count' }], filters: [{ col: 'at', op: 'gte', value: '2026-03-02' }] }), [[1]]);
  assert.deepEqual(ask({ calcs: [{ name: 'D', expr: 'DAY([Order date])' }], dims: [{ col: 'D' }], measures: [{ fn: 'count' }] }), [[1, 1], [2, 1]]);
  assert.deepEqual(ask({ dims: [], measures: [{ col: 'sales', fn: 'sum' }], filters: [{ col: 'at', op: 'rel', rel: 'l7d' }] }), [[3]]);
  assert.match(S.compileView('postgres', {}, m, { measures: [{ fn: 'count' }], filters: [{ col: 'at', op: 'rel', rel: 'l7d' }] }, { scope: null, utcMin: 420, today: new Date('2026-03-02T00:00:00Z') }).sql, /AND "at" >= '2026-02-23' AND "at" < '2026-03-04'/, 'the column alone too, a day wider, so that partitions are skipped');
});

test('groups: every row is in one group, in the rest, or empty — the total is the total', () => {
  const all = sqlite(), def = { kind: 'group', col: 'Store', groups: [{ name: 'Flagship "A"', values: ['Store 01', 'Store 04'] }, { name: "Peter's", values: ['Store 02'] }], other: 'Other' };
  const spec = (d) => ({ calcs: [{ name: 'Tier', expr: Q.defExpr(d) }], dims: [{ col: 'Tier' }], measures: [{ fn: 'count' }, { col: 'sales', fn: 'sum' }] }), r = all(sql(spec(def)));
  assert.deepEqual(r.map((x) => x[0]).sort(), ['Flagship "A"', 'Other', "Peter's", null].sort());
  assert.equal(r.reduce((s, x) => s + x[1], 0), ROWS.length); assert.ok(near(r.reduce((s, x) => s + x[2], 0), ROWS.reduce((s, x) => s + (x.sales || 0), 0)));
  assert.equal(r.find((x) => x[0] === null)[1], ROWS.filter((x) => x.store === null).length, 'an empty value stays empty, not «Other»');
  assert.equal(all(sql(spec(Object.assign({}, def, { other: null })))).length, 2 + 4 + 1, 'the rest keeps its own names');
  for (const [d, re] of [[{ groups: [] }, /at least one group/], [{ groups: [{ name: 'A', values: ['x'] }, { name: 'a', values: ['y'] }] }, /Two groups are named/], [{ groups: [{ name: 'A', values: ['x'] }, { name: 'B', values: ['x'] }] }, /in two groups/],
    [{ groups: [{ name: '', values: ['x'] }] }, /requires a name/], [{ groups: [{ name: 'Other', values: ['x'] }], other: 'Other' }, /Two groups are named/], [{ groups: [{ name: 'A', values: Array.from({ length: 501 }, (x, i) => 'v' + i) }] }, /at most 500/]])
    assert.throws(() => Q.defExpr(Object.assign({ kind: 'group', col: 'Store' }, d)), re);
  assert.equal(Q.info(Q.parse(Q.defExpr({ kind: 'group', col: 'Store', groups: [{ name: 'Big', values: Array.from({ length: 500 }, (x, i) => 'Store number ' + i) }], other: null }), S.resolver(MODEL), { rows: true })).type, 'string', '500 values fit in a formula');
});

test('ranges: the lower bound belongs to the range, the upper one does not; empty ranges are drawn', () => {
  const five = sqlite([0, 99, 100, 199, 200, null].map((sales) => ({ at: '2026-01-01', store: 'a', sales })));
  const ask = (def) => five(sql({ calcs: [{ name: 'B', expr: Q.defExpr(def) }], dims: [{ col: 'B' }], measures: [{ fn: 'count' }] }));
  const w = { kind: 'bins', col: 'Net sales', size: 100, start: 0 };
  assert.deepEqual(ask(w), [[null, 1], [0, 2], [100, 2], [200, 1]]);
  assert.deepEqual(ask({ kind: 'bins', col: 'Net sales', edges: [50, 100, 200] }).map((r) => [r[0] === null ? '(empty)' : Q.binLabel({ edges: [50, 100, 200] }, r[0]), r[1]]), [['(empty)', 1], ['< 50', 1], ['50 – <100', 1], ['100 – <200', 2], ['≥ 200', 1]]);
  assert.deepEqual([0.1, 0.25, 1000].map((size) => Q.binLabel({ size, start: 0 }, size * 3)), ['0.3 – <0.4', '0.75 – <1', '3,000 – <4,000']);
  // Decimals: 0.1 + 0.2 is not 0.30000000000000004 of a range of its own, from SQL or from a filter on its value.
  const dec = sqlite([0.1, 0.3, 0.35, 0.7].map((sales) => ({ at: null, store: 'a', sales }))), dd = { kind: 'bins', col: 'Net sales', size: 0.1, start: 0 }, c = [{ name: 'B', expr: Q.defExpr(dd) }];
  dec(sql({ calcs: c, dims: [{ col: 'B' }], measures: [{ fn: 'count' }] })).forEach((r) => assert.equal(dec(sql({ calcs: c, dims: [], measures: [{ fn: 'count' }], filters: [{ col: 'B', op: 'in', values: [r[0]] }] }))[0][0], r[1]));
  assert.deepEqual(Q.binSteps({ size: 0.1, start: 0 }, 0.1, 0.5), [0.1, 0.2, 0.3, 0.4, 0.5]);
  for (const [lo, hi] of [[0, 909], [10, 909], [-40, 1160], [0, 1], [3, 7.5], [0, 2500000]]) { const s = Q.suggestBins(lo, hi), n = (hi - lo) / s.size; assert.ok(n >= 6 && n <= 20, `${lo}–${hi}: ${s.size} gives ${n}`); }
  assert.throws(() => Q.defExpr({ kind: 'bins', col: 'x', size: 0 }), /greater than 0/); assert.throws(() => Q.defExpr({ kind: 'bins', col: 'x', edges: [1, 1] }), /increasing/);

  // A histogram: ranges nobody bought in are there, at 0, in order, and named by their bounds.
  const st = W.norm({ sh: { cols: [{ id: 'b', f: 'l:Range' }], rows: [{ id: 'n', f: '#rows' }] }, mark: 'bar', locals: [{ name: 'Range', def: w, expr: Q.defExpr(w) }] }), F = W.fields(MODEL, st);
  assert.equal(F['l:Range'].role, 'd');
  const P = W.plans(F, st), a = W.answer(F, st, P, [[null, 3], [100, 2], ['400', 1]], null), o = V.render(W.vm(F, st, a.groups, 900, 300));
  assert.deepEqual(a.groups.map((g) => [g.v.b, g.m.n]).sort((x, y) => Q.compare(x[0], y[0])), [[100, 2], [200, 0], [300, 0], [400, 1], [null, 3]]);
  assert.match(o.html, /200 – &lt;300/); assert.equal(o.label, 'Columns');
});

test('in a report: weeks, weekdays, groups and ranges together give what the source gives', () => {
  const all = sqlite(), tier = { name: 'Tier', expr: Q.defExpr({ kind: 'group', col: 'Store', groups: [{ name: 'Top', values: ['Store 01', 'Store 02'] }], other: 'Other' }) }, rng = { name: 'Range', expr: Q.defExpr({ kind: 'bins', col: 'Net sales', size: 200, start: 0 }) }, M = [{ col: 'sales', fn: 'sum' }, { col: 'sales', fn: 'avg' }, { fn: 'count' }];
  const specs = [{ dims: [{ col: 'at', level: 'week' }, { col: 'Tier' }], measures: M, calcs: [tier] }, { dims: [{ col: 'at', level: 'month' }], measures: M }, { dims: [{ col: 'at', level: 'weekday' }, { col: 'at', level: 'hour' }], measures: M },
    { dims: [{ col: 'Range' }], measures: M, calcs: [rng] }, { dims: [{ col: 'at', level: 'moy' }], measures: M, filters: [{ col: 'at', level: 'week', op: 'in', values: ['2026-03-02', '2026-03-09'] }] }, { dims: [{ col: 'store' }], measures: M, filters: [{ col: 'at', level: 'weekday', op: 'in', values: [6, 7] }] }];
  const g = G.design(MODEL, specs), src = G.sourceSpec(g), c = S.compileView('dixi', {}, MODEL, src.spec, { scope: null, grain: true, names: src.names });
  assert.deepEqual(g.dims.map((d) => d.name).filter((n) => /^at/.test(n)).sort(), ['at__hour', 'at__month', 'at__moy', 'at__week', 'at__weekday']);
  const raw = all(c.sql), names = src.names.dims.concat(src.names.measures), data = raw.map((r) => Object.fromEntries(names.map((n, i) => [n, r[i]])));
  for (const s of specs) same(all(sql(s)), G.runJs(data, g.rewrite(s)), s.dims.length, JSON.stringify(s.dims));
});

test('difference and Ask know the new levels', () => {
  const draw = (cols, rows) => { const st = W.norm({ sh: { cols, rows: [{ id: 's', f: 'c:sales', agg: 'sum', calc: 'diff' }] } }), F = W.fields(MODEL, st), P = W.plans(F, st), a = W.answer(F, st, P, rows, null); const o = V.render(W.vm(F, st, a.groups, 800, 300)); return [o.label, a.groups.map((x) => x.c.s)]; };
  assert.deepEqual(draw([{ id: 'w', f: 'c:at', level: 'week' }], [['2026-03-02', 10], ['2026-03-09', 15], ['2026-03-23', 9]]), ['Line', [null, 5, null]]);
  // Monday comes after no day; Wednesday without a Tuesday has nothing to compare with.
  assert.deepEqual(draw([{ id: 'w', f: 'c:at', level: 'weekday' }], [[1, 10], [3, 15], [4, 9]]), ['Columns', [null, null, -6]]);
  assert.deepEqual(draw([{ id: 'y', f: 'c:at', level: 'year' }, { id: 'm', f: 'c:at', level: 'moy' }], [['2025-01-01', 12, 10], ['2026-01-01', 1, 15], ['2026-01-01', 3, 9]])[1], [null, 5, null]);
  const F = W.fields(MODEL, W.norm({}));
  for (const [q, level] of [['net sales by week', 'week'], ['net sales by weekday', 'weekday'], ['net sales by hour', 'hour'], ['net sales by month', 'month'], ['net sales by month of year', 'moy']]) assert.equal(A.parse(q, F, { dateField: 'at' }).picks.dims[0].level, level, q);
});
