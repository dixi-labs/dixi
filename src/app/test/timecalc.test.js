// The same number at another time: last year, the period before, the year so far, a moving average. Checked against totals
// worked out here by hand from the rows, once through SQL and once through JavaScript.
//
//   cd app && node --test test/timecalc.test.js
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Q = require('../query/engine.js');
const S = require('../query/sql.js');
const T = require('../query/timecalc.js');

const COLS = [{ name: 'day', label: 'Order date', type: 'date', role: 'dimension' }, { name: 'store', label: 'Store', type: 'string', role: 'dimension' }, { name: 'customer', label: 'Customer', type: 'string', role: 'dimension' },
  { name: 'sales', label: 'Net sales', type: 'number', role: 'measure', agg: 'sum' }, { name: 'profit', label: 'Gross profit', type: 'number', role: 'measure', agg: 'sum' }];
const MODEL = { id: 'm1', name: 'Sales', source: { conn: 'dixi', kind: 'table', schema: 'main', table: 'sales' }, columns: COLS, calcs: [{ name: 'Margin', expr: 'SUM([Gross profit]) / SUM([Net sales])', status: 'approved' }] };
// One row a day and store from 1 January 2024 to 21 December 2026. «Old» closed on 30 June 2026, «New» opened on 1 October 2026.
const ROWS = [];
for (let d = Date.UTC(2024, 0, 1), i = 0; d <= Date.UTC(2026, 11, 21); d += 86400000, i++) {
  const day = new Date(d).toISOString().slice(0, 10);
  for (const [store, from, to, k] of [['Main', '2024-01-01', '2099-01-01', 10], ['Old', '2024-01-01', '2026-06-30', 4], ['New', '2026-10-01', '2099-01-01', 3]]) if (day >= from && day <= to) ROWS.push({ day, store, customer: 'c' + (i % 5), sales: k + (i % 7), profit: 1 + (i % 3) });
}
const TODAY = new Date('2026-12-22T00:00:00Z'), ASOF = '2026-12-21';
const { DatabaseSync } = require('node:sqlite'), db = new DatabaseSync(':memory:');
db.exec('CREATE TABLE "sales" (day TEXT, store TEXT, customer TEXT, sales REAL, profit REAL)');
{ const ins = db.prepare('INSERT INTO "sales" VALUES (?,?,?,?,?)'); db.exec('BEGIN'); ROWS.forEach((r) => ins.run(r.day, r.store, r.customer, r.sales, r.profit)); db.exec('COMMIT'); }

const env = (o) => Object.assign({ asOf: ASOF, today: TODAY, isDate: (c) => c === 'day', ast: (m) => S.measureAst(MODEL, [], m) }, o);
const close = (a, b) => (typeof a === 'number' && typeof b === 'number' ? Math.abs(a - b) < 1e-9 * Math.max(1, Math.abs(a)) : a === b);
/** Both ways; they must agree row by row. → { rows, note, n (questions asked) } */
function ask(spec, o) {
  const e = env(o), p = T.plan(spec, e);
  const viaSql = p.finish(p.asks.map((s) => db.prepare(S.compileView('dixi', {}, MODEL, s, { scope: null, today: TODAY }).sql).all().map((r) => Object.values(r))));
  const viaJs = p.finish(p.asks.map((s) => Q.run(ROWS, { dims: s.dims, filters: s.filters, measures: s.measures.map((m) => ({ ast: S.measureAst(MODEL, [], m) })) }, { today: TODAY }).rows));
  assert.equal(viaSql.rows.length, viaJs.rows.length, JSON.stringify(spec));
  viaSql.rows.forEach((r, i) => r.forEach((v, k) => assert.ok(close(v, viaJs.rows[i][k]), `${JSON.stringify(spec)}\nSQL ${JSON.stringify(r)}\nJS  ${JSON.stringify(viaJs.rows[i])}`)));
  return { rows: viaSql.rows, note: viaSql.note, n: p.asks.length };
}
/** By hand: a total over days a…b. */
const sum = (a, b, store, col = 'sales') => { const x = ROWS.filter((r) => r.day >= a && r.day <= b && (!store || r.store === store)); return x.length ? x.reduce((s, r) => s + r[col], 0) : null; };
const M = (cmp, more) => Object.assign({ col: 'sales', fn: 'sum' }, cmp && { cmp }, more), rel = (r) => [{ col: 'day', op: 'rel', rel: r }], month = [{ col: 'day', level: 'month' }];
const LY = (show) => ({ to: 'ly', show }), PP = (show) => ({ to: 'pp', show });

test('like with like: 1–21 December against 1–21 December and 1–21 November, never against whole months', () => {
  const r = ask({ dims: month, measures: [M(), M(LY('value')), M(LY('pct')), M(PP('value')), M(PP('diff'))], filters: rel('l3') });
  assert.equal(r.n, 4, 'one question for last year, two for the month before, however many ways they are shown');
  const by = Object.fromEntries(r.rows.map((x) => [x[0], x.slice(1)])), dec = by['2026-12-01'], nov = by['2026-11-01'];
  assert.deepEqual(Object.keys(by), ['2026-10-01', '2026-11-01', '2026-12-01']);
  const now = sum('2026-12-01', '2026-12-21'), ly = sum('2025-12-01', '2025-12-21'), pp = sum('2026-11-01', '2026-11-21');
  assert.deepEqual([dec[0], dec[1], dec[3], dec[4]], [now, ly, pp, now - pp]); assert.ok(close(dec[2], (now - ly) / ly));
  assert.deepEqual([nov[1], nov[3]], [sum('2025-11-01', '2025-11-30'), sum('2026-10-01', '2026-10-31')], 'a month that is over: against the whole month');
  assert.equal(by['2026-10-01'][3], sum('2026-09-01', '2026-09-30'), 'the first month of the view knows the one before it');
  assert.match(r.note, /Dec 2026: 21 days, data to 2026-12-21\. Compared with the same days, to 2025-12-21 and 2026-11-21\./);
});

test('without a date on the axis the whole window moves back', () => {
  const stores = (filters, cmp) => Object.fromEntries(ask({ dims: [{ col: 'store' }], measures: [M(), M(cmp)], filters }).rows.map((x) => [x[0], x.slice(1)]));
  assert.deepEqual(stores(rel('mtd'), LY('value')), { Main: [sum('2026-12-01', '2026-12-21', 'Main'), sum('2025-12-01', '2025-12-21', 'Main')], New: [sum('2026-12-01', '2026-12-21', 'New'), null], Old: [null, sum('2025-12-01', '2025-12-21', 'Old')] }, 'the store that closed stays visible, the new one has nothing to compare with');
  assert.equal(stores(rel('mtd'), PP('value')).Main[1], sum('2026-11-01', '2026-11-21', 'Main'));
  // 1 October – 21 December is 82 days: the three months before are counted to their 82nd day, 20 September.
  assert.equal(stores(rel('l3'), PP('value')).Main[1], sum('2026-07-01', '2026-09-20', 'Main'));
  const both = ask({ dims: [], measures: [M(LY('value')), M(PP('value'))], filters: rel('l3') });
  assert.equal(both.note, '82 days, data to 2026-12-21. Compared with the same days, to 2025-12-21 and 2026-09-20.');
  const q4 = ask({ dims: [{ col: 'day', level: 'quarter' }], measures: [M(), M(PP('value'))], filters: rel('ty') }).rows;
  assert.deepEqual(q4[q4.length - 1], ['2026-10-01', sum('2026-10-01', ASOF), sum('2026-07-01', '2026-09-20')]);
  assert.equal(stores(rel('l7d'), PP('value')).Main[1], sum('2026-12-09', '2026-12-14', 'Main'), '16–21 December has 6 days of data: 9–14 December');
  assert.equal(stores(rel('ly'), LY('value')).Main[1], sum('2024-01-01', '2024-12-31', 'Main'));
  assert.equal(stores([{ col: 'day', level: 'quarter', op: 'in', values: ['2026-04-01'] }], PP('value')).Main[1], sum('2026-01-01', '2026-03-31', 'Main'));
  assert.equal(stores([{ col: 'day', op: 'gte', value: '2026-03-10' }, { col: 'day', op: 'lte', value: '2026-03-19' }], PP('value')).Main[1], sum('2026-02-28', '2026-03-09', 'Main'));
  const d = stores(rel('mtd'), LY('diff')), p = stores(rel('mtd'), LY('pct'));
  assert.deepEqual([d.Old[1], p.Old[1], d.New[1], p.New[1]], [-sum('2025-12-01', '2025-12-21', 'Old'), -1, null, null], 'closed: all of it is gone; new: empty, not +100%');
  // What is gone and what is there add up to the difference of the totals.
  const tot = ask({ dims: [], measures: [M(LY('diff'))], filters: rel('mtd') }).rows[0][0];
  assert.ok(close(d.Main[1] + d.Old[1] + sum('2026-12-01', '2026-12-21', 'New'), tot));
});

test('weeks move by 52 weeks, days by the calendar or by the weekday, 29 February and month ends', () => {
  const w = ask({ dims: [{ col: 'day', level: 'week' }], measures: [M(), M(LY('value')), M(PP('value'))], filters: [{ col: 'day', op: 'gte', value: '2026-12-07' }] }).rows;
  assert.deepEqual(w.map((r) => r[0]), ['2026-12-07', '2026-12-14', '2026-12-21']);
  assert.deepEqual(w[1].slice(2), [sum('2025-12-15', '2025-12-21'), sum('2026-12-07', '2026-12-13')]);
  assert.deepEqual(w[2].slice(1), [sum('2026-12-21', '2026-12-21'), sum('2025-12-22', '2025-12-22'), sum('2026-12-14', '2026-12-14')], 'this week has only its Monday');
  const day = (cmp, v) => ask({ dims: [{ col: 'day', level: 'day' }], measures: [M(cmp)], filters: [{ col: 'day', level: 'day', op: 'in', values: [v] }] }).rows.find((r) => r[0] === v)[1];
  assert.equal(day(LY('value'), '2026-12-20'), sum('2025-12-20', '2025-12-20')); assert.equal(day({ to: 'ly', show: 'value', weekday: true }, '2026-12-20'), sum('2025-12-21', '2025-12-21'), 'a Sunday against a Sunday');
  // February 2025 against February 2024: a whole month against a whole month, 29 days included; and its days one by one.
  const feb = { col: 'day', level: 'month', op: 'in', values: ['2025-02-01'] };
  assert.equal(ask({ dims: month, measures: [M(LY('value'))], filters: [feb] }).rows[0][1], sum('2024-02-01', '2024-02-29'));
  assert.equal(ask({ dims: [], measures: [M(LY('value'))], filters: [feb] }).rows[0][0], sum('2024-02-01', '2024-02-29'));
  assert.equal(ask({ dims: [{ col: 'day', level: 'day' }], measures: [M(), M(LY('value'))], filters: [feb] }).rows.length, 28);
  assert.equal(ask({ dims: [{ col: 'day', level: 'year' }, { col: 'day', level: 'month' }], measures: [M(LY('value')), M(PP('value'))], filters: [{ col: 'day', level: 'month', op: 'in', values: ['2026-01-01'] }] }).rows.map((r) => r.slice(2)).join(), [sum('2025-01-01', '2025-01-31'), sum('2025-12-01', '2025-12-31')].join(), 'January looks at December of the year before');
  // Months that were not asked for do not appear because the month before them was read.
  assert.deepEqual(ask({ dims: month, measures: [M(PP('value'))], filters: [{ col: 'day', level: 'month', op: 'in', values: ['2026-01-01', '2026-03-01'] }] }).rows, [['2026-01-01', sum('2025-12-01', '2025-12-31')], ['2026-03-01', sum('2026-02-01', '2026-02-28')]]);
});

test('ratios are compared as ratios; year to date and averages are worked out from their parts', () => {
  const ratio = (a, b, s) => sum(a, b, s, 'profit') / sum(a, b, s), K = (o) => Object.assign({ calc: 'Margin' }, o);
  const r = ask({ dims: month, measures: [K({ cmp: LY('value') }), K({ over: { kind: 'ytd' } }), M(null, { over: { kind: 'ytd' } }), M(null, { over: { kind: 'avg', n: 3 } }), K({ over: { kind: 'avg', n: 3 } }), M(null, { over: { kind: 'qtd' } })], filters: rel('l6') }).rows, dec = r.at(-1);
  assert.equal(dec[0], '2026-12-01');
  [ratio('2025-12-01', '2025-12-21'), ratio('2026-01-01', ASOF), sum('2026-01-01', ASOF), sum('2026-10-01', ASOF) / 3, ratio('2026-10-01', ASOF), sum('2026-10-01', ASOF)].forEach((v, i) => assert.ok(close(dec[i + 1], v), `${i}: ${dec[i + 1]} vs ${v}`));
  assert.ok(close(r[0][3], sum('2026-01-01', '2026-07-31')), 'the year began before the window of the view');
  // A store that closed in June keeps its year to date in every later month shown.
  const s = ask({ dims: [{ col: 'store' }].concat(month), measures: [M(), M(null, { over: { kind: 'ytd' } })], filters: rel('l3') }).rows.filter((x) => x[0] === 'Old');
  assert.deepEqual(s, ['2026-10-01', '2026-11-01', '2026-12-01'].map((m) => ['Old', m, null, sum('2026-01-01', '2026-06-30', 'Old')]));
  assert.equal(ask({ dims: [{ col: 'day', level: 'day' }], measures: [M(null, { over: { kind: 'mtd' } })], filters: rel('l7d') }).rows.at(-1)[1], sum('2026-12-01', ASOF));
  // No average of fewer periods than asked: the data begins in January 2024.
  assert.deepEqual(ask({ dims: month, measures: [M(null, { over: { kind: 'avg', n: 3 } })], filters: [{ col: 'day', level: 'quarter', op: 'in', values: ['2024-01-01'] }] }).rows.map((x) => x[1] === null), [true, true, false]);
});

test('in a report: the data reaches back far enough, the clock is the report’s own, and the numbers are those of the source', () => {
  const G = require('../query/grain.js'), W = require('../viz/view.js'), PUB = { fields: COLS, calcs: MODEL.calcs };
  const L3 = { col: 'day', op: 'rel', rel: 'l3' }, specs = [
    { dims: month, measures: [M(), M(LY('pct')), M(PP('value')), { calc: 'Margin', over: { kind: 'ytd' } }], filters: [L3] },
    { dims: [{ col: 'store' }], measures: [M(), M(LY('diff'))], filters: [L3, { col: 'store', op: 'top', n: 2, dir: 'top', by: M() }] },
    { dims: [{ col: 'store' }], measures: [M()], filters: [L3] }];
  const g = G.design(PUB, specs), src = G.sourceSpec(g), c = S.compileView('dixi', {}, MODEL, src.spec, { scope: null, grain: true, names: src.names, relPh: true });
  assert.equal(g.pushed.length, 1); assert.equal(g.pushed[0].back, 13, 'one window for all charts, begun 13 months earlier'); assert.match(c.sql, /'-13 months'/);
  const rows = db.prepare(Q.fillPlaceholders(c.sql, Q.placeholders('2026-12-22'))).all();
  const top2 = Object.assign({}, specs[1], { filters: [L3, { col: 'store', op: 'in', values: ['Main', 'New'] }] });            // the source is asked for the Top N first (models.js)
  [[specs[0], specs[0]], [specs[1], top2]].forEach(([mine, theirs]) => { const a = G.answer(rows, g, mine, TODAY), b = ask(theirs); assert.equal(a.length, b.rows.length); assert.equal(a.note, b.note); a.forEach((r, i) => r.forEach((v, k) => assert.ok(close(v, b.rows[i][k]), `${JSON.stringify(r)} vs ${JSON.stringify(b.rows[i])}`))); });
  assert.deepEqual(G.answer(rows, g, specs[2], TODAY).map((r) => [r[0], r[1]]), ['Main', 'New'].map((s) => [s, sum('2026-10-01', ASOF, s)]), 'a chart without comparison shows only its own window');
  // The report built for an older day compares as of that day.
  const old = db.prepare(Q.fillPlaceholders(c.sql, Q.placeholders('2026-05-11'))).all(), r = G.answer(old, g, { dims: [], measures: [M(), M(LY('value'))], filters: [{ col: 'day', op: 'rel', rel: 'mtd' }] }, new Date('2026-05-11T00:00:00Z'));
  assert.deepEqual(r[0], [sum('2026-05-01', '2026-05-11'), sum('2025-05-01', '2025-05-11')]);
  assert.throws(() => G.design({ fields: COLS.concat([{ name: 'd2', label: 'D2', type: 'date' }]), calcs: [] }, [specs[0], { dims: [{ col: 'd2', level: 'month' }], measures: [M(LY('value'))] }]), /two different date fields/);
  // A pill that compares: its name, its format, and its question.
  const st = W.norm({ sh: { cols: [{ id: 'd', f: 'c:day', level: 'month' }], rows: [{ id: 'a', f: 'c:sales', agg: 'sum' }, { id: 'b', f: 'c:sales', agg: 'sum', cmp: LY('pct') }] } }), F = W.fields(PUB, st), P = W.plans(F, st);
  assert.deepEqual(P.plan.spec.measures, [M(), M(LY('pct'))]); assert.equal(W.pname(F, st.sh.rows[1]), 'SUM(Net sales) · % vs last year'); assert.equal(W.vizPill(F, st.sh.rows[1]).fmt, 'pct');
  // Ask.
  const A = require('../query/ask.js'), q = (x) => { const p = A.parse(x, F, { dateField: 'day' }); return [p.picks.measures.map((m) => m.cmp && m.cmp.to), p.picks.dims.map((d) => d.level || d.f), p.picks.filters.map((f) => f.rel), p.unknown]; };
  assert.deepEqual(q('net sales by month vs last year'), [[undefined, 'ly'], ['month'], [], []]); assert.deepEqual(q('net sales by store this month compared with the same period last year'), [[undefined, 'ly'], ['c:store'], ['mtd'], []]);
  assert.deepEqual(q('net sales by store compared with the year before'), q('net sales by store vs last year'));
  assert.deepEqual(q('net sales by store vs last year'), [[undefined, 'ly'], ['c:store'], ['ty'], []]); assert.deepEqual(q('net sales month over month')[0], [undefined, 'pp']); assert.deepEqual(q('net sales last year'), [[undefined], [], ['ly'], []]);
});

test('a missing month does not move the others, filters keep their meaning, and what cannot be compared says so', () => {
  const keep = ROWS.filter((r) => !/^2026-05/.test(r.day)), e = env(), p = T.plan({ dims: month, measures: [M(PP('diff')), M(LY('value'))], filters: rel('l12') }, e);
  const r = Object.fromEntries(p.finish(p.asks.map((s) => Q.run(keep, { dims: s.dims, filters: s.filters, measures: s.measures.map((m) => ({ ast: S.measureAst(MODEL, [], m) })) }, { today: TODAY }).rows)).rows.map((x) => [x[0], x.slice(1)]));
  assert.equal(r['2026-06-01'][0], null, 'June has no May to compare with'); assert.equal(r['2026-05-01'][1], sum('2025-05-01', '2025-05-31'), 'May is there: last year had it');
  assert.equal(r['2026-05-01'][0], -sum('2026-04-01', '2026-04-30'));
  // The stores of this year's Top 2 are looked up in last year, not replaced by last year's Top 2 (models.js resolves the Top N first).
  assert.deepEqual(ask({ dims: [{ col: 'store' }], measures: [M(), M(LY('value'))], filters: rel('mtd').concat([{ col: 'store', op: 'in', values: ['Main', 'New'] }]) }).rows.map((x) => x[0]), ['Main', 'New']);
  assert.deepEqual(ask({ dims: [{ col: 'store' }], measures: [M(), M(LY('value'))], filters: rel('mtd'), having: [{ m: 0, min: 1 }] }).rows.length, 2 + 0 * 1, 'a filter on the measure decides which rows there are');
  const bad = (spec, re, o) => assert.throws(() => T.plan(spec, env(o)), re);
  bad({ dims: [{ col: 'store' }], measures: [M(LY('value'))], filters: [] }, /add a date to Columns or Rows/);
  bad({ dims: [{ col: 'store' }], measures: [M(null, { over: { kind: 'ytd' } })], filters: rel('ty') }, /requires a date on/);
  bad({ dims: [{ col: 'day', level: 'year' }], measures: [M(null, { over: { kind: 'ytd' } })], filters: [] }, /smaller date level/);
  bad({ dims: month, measures: [{ col: 'customer', fn: 'countd', over: { kind: 'ytd' } }], filters: [] }, /distinct counts/);
  bad({ dims: month.concat([{ col: 'day', level: 'week' }]), measures: [M(LY('value'))], filters: [] }, /Weeks do not fit/);
  assert.equal(ask({ dims: month, measures: [{ col: 'customer', fn: 'countd', cmp: LY('value') }], filters: rel('mtd') }).rows[0][1], 5, 'distinct counts compare');
});
