// A total of totals, AVG(PER([Customer ID], SUM([Revenue]))): the source, a report and a calculation by hand give one number, for
// every filter, scope and parameter, and what cannot be answered is refused in words.
//
//   cd app && node --test test/per.test.js
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const E = require('../query/engine.js');
const S = require('../query/sql.js');
const G = require('../query/grain.js');
const F = require('../query/facts.js');
const W = require('../viz/view.js');
const P = require('../viz/params.js');

const col = (name, label, type, role) => Object.assign({ name, label, type, role }, role === 'measure' ? { agg: 'sum' } : {});
const MODEL = { id: 'm', name: 'Orders', version: 1, source: { conn: 'dixi', kind: 'table', schema: 'main', table: 'orders' },
  columns: [col('id', 'Order ID', 'string', 'dimension'), col('day', 'Order date', 'date', 'dimension'), col('cust', 'Customer ID', 'string', 'dimension'), col('region', 'Region', 'string', 'dimension'), col('revenue', 'Revenue', 'number', 'measure')],
  calcs: [{ name: 'Per customer', expr: 'AVG(PER([Customer ID], SUM([Revenue])))', status: 'approved' }] };
const PUB = { id: 'm', name: 'Orders', fields: MODEL.columns, calcs: MODEL.calcs };
let seed = 11; const rnd = () => (seed = (seed * 16807) % 2147483647, (seed - 1) / 2147483646);
const ROWS = [], day0 = Date.parse('2026-01-01T00:00:00Z');
for (let i = 0; i < 1500; i++) { const c = Math.floor(rnd() * rnd() * 140); ROWS.push({ id: 'o' + (i >> 1), day: new Date(day0 + Math.floor(rnd() * 150) * 864e5).toISOString().slice(0, 10) + (i % 3 ? '' : ' 14:05:00'),
  cust: c === 7 ? null : c === 8 ? '' : 'c' + c, region: [null, 'North', 'South', 'West'][Math.floor(rnd() * 4)], revenue: c === 9 ? null : Math.round(rnd() * 9000) / 100 }); }
const { DatabaseSync } = require('node:sqlite');
const DB = new DatabaseSync(':memory:'); DB.exec('CREATE TABLE orders (id TEXT, day TEXT, cust TEXT, region TEXT, revenue REAL)'); { const s = DB.prepare('INSERT INTO orders VALUES (?, ?, ?, ?, ?)'); ROWS.forEach((r) => s.run(r.id, r.day, r.cust, r.region, r.revenue)); }
const TODAY = new Date('2026-06-10T00:00:00Z');
const run = (c) => DB.prepare(c.sql).all().map((r) => Object.values(r));
const ask = (spec, scope, model) => run(S.compileView('dixi', {}, model || MODEL, spec, { scope: scope || null, today: TODAY }));
const report = (specs) => { const g = G.design(PUB, specs, {}), src = G.sourceSpec(g), data = DB.prepare(S.compileView('dixi', {}, MODEL, src.spec, { scope: null, today: TODAY, grain: true, names: src.names }).sql).all(); return (spec) => G.answer(data, g, spec || specs[0], TODAY); };
const list = (r) => r.rows || r;
const near = (a, b) => (a === null || b === null ? a === b : Math.abs(a - b) < 1e-6 * Math.max(1, Math.abs(b)));
/** Same groups, same numbers; the order of the groups is not looked at. */
function same(got, want, nd, at) {
  const by = (l) => new Map(l.map((r) => [JSON.stringify(r.slice(0, nd)), r.slice(nd)])), a = by(list(got)), b = by(want);
  assert.deepEqual([...a.keys()].sort(), [...b.keys()].sort(), at); b.forEach((v, k) => v.forEach((x, i) => assert.ok(near(a.get(k)[i], x), `${at} ${k} #${i}: ${a.get(k)[i]} is not ${x}`)));
}
/** By hand: group, group again, total, total. */
const groupBy = (rows, key) => { const m = new Map(); rows.forEach((r) => { const k = JSON.stringify(key(r)); if (!m.has(k)) m.set(k, []); m.get(k).push(r); }); return m; };
const sum = (l) => (l.length ? l.reduce((a, b) => a + b, 0) : null), avg = (l) => (l.length ? sum(l) / l.length : null), mid = (l) => { if (!l.length) return null; const s = [...l].sort((a, b) => a - b), h = (s.length - 1) / 2; return (s[Math.floor(h)] + s[Math.ceil(h)]) / 2; };
const total = (rows) => sum(rows.map((r) => r.revenue).filter((v) => v !== null)), filled = (l) => l.filter((v) => v !== null);
const byHand = (rows, dims, f) => [...groupBy(rows, dims)].map(([k, l]) => JSON.parse(k).concat(f(l)));
const per = (rows, key, f) => [...groupBy(rows.filter((r) => key(r).every((x) => x)), key).values()].map(f);
const month = (r) => r.day.slice(0, 7) + '-01', D = (r) => r.day.slice(0, 10);

const CASES = [
  ['AVG(PER([Customer ID], SUM([Revenue])))', (l) => avg(filled(per(l, (r) => [r.cust], total)))],
  ['MEDIAN(PER([Customer ID], SUM([Revenue])))', (l) => mid(filled(per(l, (r) => [r.cust], total)))],
  ['AVG(PER([Order date], SUM([Revenue])))', (l) => avg(filled(per(l, (r) => [D(r)], total)))],
  ['MAX(PER([Region], [Order date], SUM([Revenue])))', (l) => { const v = filled(per(l, (r) => [r.region, D(r)], total)); return v.length ? Math.max(...v) : null; }],
  ['SUM(PER([Customer ID], IF COUNTD([Order ID]) >= 3 THEN 1 ELSE 0 END))', (l) => sum(per(l, (r) => [r.cust], (g) => (new Set(g.map((r) => r.id)).size >= 3 ? 1 : 0)))],
  ['AVG(PER([Customer ID], MEDIAN([Revenue])))', (l) => avg(filled(per(l, (r) => [r.cust], (g) => mid(filled(g.map((r) => r.revenue))))))],
  ['SUM(PER([Customer ID], MAX([Revenue]))) / SUM([Revenue])', (l) => { const a = sum(filled(per(l, (r) => [r.cust], (g) => { const v = filled(g.map((r) => r.revenue)); return v.length ? Math.max(...v) : null; }))), b = total(l); return a === null || !b ? null : a / b; }],
  ['AVG(PER(MONTH([Order date]), COUNT([Order ID])))', (l) => avg(per(l, (r) => [String(+r.day.slice(5, 7))], (g) => g.length))],
  ['AVG(PER(IF [Revenue] > 50 THEN "big" ELSE "small" END, SUM([Revenue])))', (l) => avg(filled(per(l, (r) => [r.revenue > 50 ? 'big' : 'small'], total)))],
  ['COUNT(PER([Customer ID], SUM([Revenue]))) + COUNTD([Customer ID]) * 0', (l) => filled(per(l, (r) => [r.cust], total)).length],
];

test('the source, a report and a calculation by hand agree: with groups, without, and all in one view', () => {
  for (const [dims, key] of [[[], () => []], [[{ col: 'region' }], (r) => [r.region]], [[{ col: 'day', level: 'month' }], (r) => [month(r)]], [[{ col: 'region' }, { col: 'day', level: 'month' }], (r) => [r.region, month(r)]]]) {
    for (const [expr, f] of CASES) { const sp = { dims, measures: [{ expr }], filters: [] }, want = byHand(ROWS, key, (l) => [f(l)]); same(ask(sp), want, dims.length, 'source ' + expr); same(report([sp])(), want, dims.length, 'report ' + expr); }
    const some = CASES.slice(0, 5).concat([['SUM([Revenue])', total], ['COUNT([Order ID])', (l) => l.length]]), sp = { dims, measures: some.map(([expr]) => ({ expr })).concat([{ fn: 'count' }, { col: 'day', fn: 'max' }]), filters: [] };
    const got = ask(sp); same(got.map((r) => r.slice(0, -1)), byHand(ROWS, key, (l) => some.map(([, f]) => f(l)).concat(l.length)), dims.length, 'together');
    const last = byHand(ROWS, key, (l) => [l.map((r) => r.day).sort().pop()]); assert.deepEqual(got.map((r) => r[r.length - 1]).sort(), last.map((r) => r[r.length - 1]).sort(), 'a date next to them stays a date');
  }
});

test('filters, row-level security and a saved field reach the first total', () => {
  const f = [{ col: 'region', op: 'in', values: ['North', 'South'] }, { col: 'day', op: 'span', from: '2026-02-01', to: '2026-04-01' }], rows = ROWS.filter((r) => ['North', 'South'].includes(r.region) && D(r) >= '2026-02-01' && D(r) < '2026-04-01');
  const sp = { dims: [{ col: 'day', level: 'month' }], measures: [{ calc: 'Per customer' }], filters: f }, want = byHand(rows, (r) => [month(r)], (l) => [CASES[0][1](l)]); same(ask(sp), want, 1, 'filter'); same(report([sp])(), want, 1, 'filter in a report');
  const m = Object.assign({}, MODEL, { rls: { column: 'region' } }), all = { dims: [], measures: [{ calc: 'Per customer' }], filters: [] };
  same(ask(all, ['South'], m), [[CASES[0][1](ROWS.filter((r) => r.region === 'South'))]], 0, 'scope'); assert.deepEqual(ask(all, [], m), [[null]]);
});

test('largest first, a limit on the measure and Top N ask for the finished number', () => {
  const sp = { dims: [{ col: 'cust' }], measures: [{ expr: 'AVG(PER([Order date], SUM([Revenue])))' }], filters: [], having: [{ m: 0, min: 40 }], order: { m: 0, dir: 'desc' }, limit: 5 };
  const want = byHand(ROWS, (r) => [r.cust], (l) => [CASES[2][1](l)]).filter((r) => r[1] >= 40).sort((a, b) => b[1] - a[1]).slice(0, 5), got = ask(sp); assert.deepEqual(got.map((r) => r[0]), want.map((r) => r[0]));
  const top = { dims: [{ col: 'region' }], measures: [{ expr: CASES[0][0] }], filters: [{ col: 'region', op: 'top', n: 2, dir: 'top', by: { expr: CASES[0][0] } }] };
  assert.deepEqual(list(report([top])()).map((r) => r[0]).sort(), byHand(ROWS, (r) => [r.region], (l) => [CASES[0][1](l)]).filter((r) => r[0]).sort((a, b) => b[1] - a[1]).slice(0, 2).map((r) => r[0]).sort());
});

test('a parameter inside: every value is a question to the source, and a report works it out again', () => {
  const s = (n) => W.norm({ mark: 'bar', sh: { cols: [{ id: 'a', f: 'c:region' }], rows: [{ id: 'b', f: 'l:Regulars' }] }, locals: [{ name: 'Orders needed', expr: String(n), param: { min: 1, max: 9, step: 1, start: 3 } }, { name: 'Regulars', expr: 'SUM(PER([Customer ID], IF COUNTD([Order ID]) >= [Orders needed] THEN 1 ELSE 0 END))' }] });
  const spec = (n) => { const v = s(n); return W.plans(W.fields(PUB, v), v).plan.spec; }, want = (n) => byHand(ROWS, (r) => [r.region], (l) => [sum(per(l, (r) => [r.cust], (g) => (new Set(g.map((r) => r.id)).size >= n ? 1 : 0)))]);
  const v = s(3), x = P.split(W.fields(PUB, v), spec(3)); assert.equal(x.needs, true);
  const rep = report([spec(3)]); for (const n of [1, 3, 6]) { same(ask(spec(n)), want(n), 1, 'source ' + n); same(rep(spec(n)), want(n), 1, 'report ' + n); }
  // outside of PER the parts are asked for once, and the slider only calculates
  const o = W.norm({ mark: 'bar', sh: { rows: [{ id: 'b', f: 'l:More' }] }, locals: [{ name: 'Rise', expr: '0.1', param: { min: 0, max: 1, step: 0.1, start: 0 } }, { name: 'More', expr: 'AVG(PER([Customer ID], SUM([Revenue]))) * (1 + [Rise])' }] }), fo = W.fields(PUB, o), y = P.split(fo, W.plans(fo, o).plan.spec);
  assert.equal(y.needs, false); same(y.finish(ask(y.ask)), [[CASES[0][1](ROWS) * 1.1]], 0, 'outside');
});

test('every kind of source gets a query it can read', () => {
  const sp = { dims: [{ col: 'region' }], measures: [{ expr: 'MEDIAN(PER([Customer ID], [Order date], SUM([Revenue])))' }, { expr: 'SUM([Revenue]) / AVG(PER([Customer ID], COUNTD([Order ID])))' }], filters: [], having: [{ m: 0, min: 1 }] };
  for (const t of ['postgres', 'mysql', 'sqlserver', 'snowflake', 'databricks', 'bigquery', 'dixi']) {
    const c = S.compileView(t, { projectId: 'p' }, MODEL, sp, { scope: null, today: TODAY }).sql, ranks = ['mysql', 'sqlserver', 'dixi'].includes(t);
    assert.equal(c.split('UNION ALL').length, 3, t); assert.equal(/ROW_NUMBER\(\)/.test(c), ranks, t); assert.equal((c.match(/\(/g) || []).length, (c.match(/\)/g) || []).length, t); assert.doesNotMatch(c, /undefined|\bPER\(/, t);
    assert.equal(/^SELECT TOP 5001 /.test(c), t === 'sqlserver', t); assert.equal(/LIMIT 5001$/.test(c), t !== 'sqlserver', t);
  }
});

test('several fact tables: PER reads the table of its fields, and the answers are put side by side', () => {
  const m = { id: 'x', name: 'Sales and targets', version: 1, source: { conn: 'dixi', kind: 'table', schema: 'main', table: 'orders', label: 'Orders' }, joins: [], calcs: [],
    facts: [{ alias: 'goal', label: 'Targets', source: { kind: 'table', schema: 'main', table: 'goals' }, map: [{ col: 'region', src: 'region' }] }], columns: MODEL.columns.concat([{ name: 'goal__amount', src: 'amount', t: 'goal', fact: true, label: 'Target', type: 'number', role: 'measure', agg: 'sum' }]) };
  let plan; try { plan = F.plan('dixi', {}, m, { dims: [{ col: 'region' }], measures: [{ expr: CASES[0][0] }, { expr: 'SUM([Target])' }], filters: [] }, { scope: null, today: TODAY }); } catch (e) { assert.fail(e.message); }
  DB.exec('CREATE TABLE goals (region TEXT, amount REAL)'); DB.exec("INSERT INTO goals VALUES ('North', 10), ('South', 20)");
  const rows = plan.finish(plan.asks.map((a) => ({ rows: DB.prepare(a.sql).all().map((r) => Object.values(r)) }))).rows;
  same(rows, byHand(ROWS, (r) => [r.region], (l) => [CASES[0][1](l), { North: 10, South: 20 }[l[0].region] || null]), 1, 'two tables');
});

test('what makes no sense is refused in words', () => {
  const res = S.resolver(MODEL, []), bad = (src, re) => assert.throws(() => E.parse(src, res, { rows: true }), re, src);
  bad('PER([Customer ID], SUM([Revenue]))', /stands inside an aggregation/); bad('AVG(PER([Customer ID], [Revenue]))', /last value of PER is a total/); bad('AVG(PER(SUM([Revenue])))', /after the fields/);
  bad('AVG(PER(SUM([Revenue]), SUM([Revenue])))', /only fields/); bad('AVG(PER("x", SUM([Revenue])))', /only fields/); bad('COUNTD(PER([Customer ID], SUM([Revenue])))', /COUNTD cannot/); bad('AVG(PER([Customer ID], AVG(PER([Order ID], SUM([Revenue])))))', /inside another PER/);
  bad('AVG(PER([Order ID], [Per customer]))', /inside another PER/); bad('AVG(PER([Region], [Customer ID], [Order ID], [Order date], SUM([Revenue])))', /at most 3/); bad('AVG(PER([Customer ID], SUM([Revenue])) + 1)', /Missing/); bad('AVG(PER([Customer ID], SUM([Revenue]))) + [Revenue]', /mixes single rows/);
  assert.throws(() => E.parse('AVG(PER([Customer ID], SUM([Revenue])))', res), /only in models/);
  assert.throws(() => ask({ dims: [], measures: ['Customer ID', 'Order ID', 'Region', 'Order date'].map((f) => ({ expr: `AVG(PER([${f}], SUM([Revenue])))` })), filters: [] }), /at most 3 different/);
  const t = E.parse('PERCENTILE(PER([Customer ID], SUM([Revenue]) / COUNTD([Order ID])), 0.9)', res, { rows: true }); assert.equal(E.unparse(t), 'PERCENTILE(PER([cust], SUM([revenue]) / COUNTD([id])), 0.9)'); assert.equal(E.unparse(E.parse(E.unparse(t), res, { rows: true })), E.unparse(t));
  assert.deepEqual(E.columnsOf(t).sort(), ['cust', 'id', 'revenue']); assert.deepEqual(E.runningParts(t), { none: true }); assert.deepEqual(E.runningParts(E.parse('SUM(PER([Customer ID], SUM([Revenue])))', res, { rows: true })), { none: true });
  assert.throws(() => ask({ dims: [], measures: [{ calc: 'Per customer' }], filters: [], cohort: { id: 'cust', date: 'day', level: 'month' } }), /not available in a cohort/);
});
