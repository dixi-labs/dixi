// Parameters (viz/params.ts): one question to the source serves every value a reader sets, and the numbers are those the source would
// give for that value; where a parameter works inside single rows, a report works the field out again from its own rows.
//
//   cd app && node --test test/params.test.js
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const E = require('../query/engine.js');
const S = require('../query/sql.js');
const G = require('../query/grain.js');
const W = require('../viz/view.js');
const P = require('../viz/params.js');

const col = (name, label, type, role) => Object.assign({ name, label, type, role }, role === 'measure' ? { agg: 'sum' } : {});
const MODEL = { id: 'm', name: 'Orders', version: 1, source: { conn: 'dixi', kind: 'table', schema: 'main', table: 'orders' }, columns: [col('day', 'Order date', 'date', 'dimension'), col('region', 'Region', 'string', 'dimension'), col('revenue', 'Revenue', 'number', 'measure'), col('cost', 'Cost', 'number', 'measure'), col('items', 'Items', 'number', 'measure')], calcs: [] };
const PUB = { id: 'm', name: 'Orders', fields: MODEL.columns, calcs: [] };
let seed = 9; const rnd = () => (seed = (seed * 16807) % 2147483647, (seed - 1) / 2147483646);
const ROWS = []; for (let i = 0; i < 700; i++) ROWS.push({ day: `2026-0${1 + (i % 9)}-${String(1 + (i % 28)).padStart(2, '0')}`, region: ['North', 'South', 'East'][i % 3], revenue: i % 17 ? Math.round(rnd() * 500) : null, cost: Math.round(rnd() * 300), items: 1 + (i % 6) });
let DB = null;
const db = () => { if (DB) return DB; const { DatabaseSync } = require('node:sqlite'); DB = new DatabaseSync(':memory:'); DB.exec('CREATE TABLE orders (day TEXT, region TEXT, revenue REAL, cost REAL, items INTEGER)'); const s = DB.prepare('INSERT INTO orders VALUES (?, ?, ?, ?, ?)'); ROWS.forEach((r) => s.run(r.day, r.region, r.revenue, r.cost, r.items)); return DB; };
const TODAY = new Date('2026-09-20T00:00:00Z');
const source = (spec) => { return db().prepare(S.compileView('dixi', {}, MODEL, spec, { scope: null, today: TODAY }).sql).all().map((r) => Object.values(r)); };
const par = (name, v, d, format) => ({ name, expr: P.text(v), format, param: Object.assign({ min: -1, max: 1, step: 0.01, start: v }, d) });
const pill = (f, more) => Object.assign({ id: f + JSON.stringify(more || ''), f }, more);
const view = (sh, locals, more) => W.norm(Object.assign({ sh, locals }, more));
const near = (a, b, at) => { assert.equal(a.length, b.length, at + ' rows'); const k = (r) => JSON.stringify(r[0]), m = new Map(b.map((r) => [k(r), r])); a.forEach((r) => { const o = m.get(k(r)); assert.ok(o, at + k(r)); r.forEach((x, i) => (typeof o[i] === 'number' ? assert.ok(x !== null && Math.abs(x - o[i]) < 1e-7 * Math.max(1, Math.abs(o[i])), `${at} ${k(r)} [${i}]: ${x} and not ${o[i]}`) : assert.equal(x, o[i], at + k(r)))); }); };
const LOCALS = (price, limit) => [par('Price change', price, {}, 'pct'), par('Limit', limit, { min: 0, max: 500, step: 10 }), { name: 'New revenue', expr: 'SUM([Revenue]) * (1 + [Price change])' }, { name: 'New margin', expr: '([New revenue] - SUM([Cost])) / [New revenue]' },
  { name: 'Weighted', expr: 'IF AVG([Items]) > 3.4 THEN SUM([Revenue] * [Items]) * [Price change] ELSE COUNT([Region]) END' }, { name: 'Large revenue', expr: 'SUM(IF [Revenue] >= [Limit] THEN [Revenue] END)' }, { name: 'Order size', expr: 'IF [Revenue] >= [Limit] THEN "Large" ELSE "Small" END' }, { name: 'Over', expr: '[Revenue] - [Limit]' }];

test('one question serves every value, with the numbers the source gives for that value', () => {
  const sh = { cols: [pill('c:region')], rows: [pill('l:New revenue'), pill('l:New margin'), pill('l:Weighted'), pill('c:revenue', { agg: 'sum' })], filters: [pill('l:New revenue', { id: 'f', min: 58000 })] };
  let first = '', kept = null;
  for (const v of [0.05, -0.2, 0, 0.375]) {
    const st = view(sh, LOCALS(v, 100)), F = W.fields(PUB, st), pl = W.plans(F, st).plan, s = P.split(F, pl.spec); assert.equal(s.needs, false);
    if (!first) { first = JSON.stringify(s.ask); kept = source(s.ask); } assert.equal(JSON.stringify(s.ask), first, 'the question does not carry the value');
    assert.doesNotMatch(S.compileView('dixi', {}, MODEL, s.ask, { scope: null }).sql, /0\.05|HAVING/);
    near(s.finish(kept), source(pl.spec), 'at ' + v);
  }
  assert.ok(source(W.plans(W.fields(PUB, view(sh, LOCALS(0, 100))), view(sh, LOCALS(0, 100))).plan.spec).length < 3, 'the limit on a total leaves something out');
});

test('inside single rows a parameter is part of the question; without parameters nothing changes', () => {
  const st = view({ cols: [pill('l:Order size')], rows: [pill('c:revenue', { agg: 'sum' }), pill('l:New revenue')] }, LOCALS(0.1, 200)), F = W.fields(PUB, st), pl = W.plans(F, st).plan, s = P.split(F, pl.spec);
  assert.equal(s.needs, true); assert.match(JSON.stringify(s.ask.calcs), /"200"/); near(s.finish(source(s.ask)), source(pl.spec), 'per row');
  for (const f of ['l:Large revenue', 'l:Over']) { const s2 = view({ cols: [pill('c:region')], rows: [pill(f)] }, LOCALS(0.1, 200)), F2 = W.fields(PUB, s2), p2 = W.plans(F2, s2).plan, x = P.split(F2, p2.spec); assert.equal(x.needs, true, f); near(x.finish(source(x.ask)), source(p2.spec), f); }
  const st3 = view({ cols: [pill('c:region')], rows: [pill('c:revenue')] }, []), p3 = W.plans(W.fields(PUB, st3), st3).plan; assert.equal(P.split(W.fields(PUB, st3), p3.spec).ask, p3.spec);
  // A comparison with another period is put together by the server: asked again for each value, never wrong.
  const st4 = view({ cols: [pill('c:day', { level: 'month' })], rows: [pill('l:New revenue', { cmp: { to: 'prev', show: 'pct' } })] }, LOCALS(0.1, 200)), F4 = W.fields(PUB, st4); assert.equal(P.split(F4, W.plans(F4, st4).plan.spec).needs, true);
});

test('a report keeps the rows it needs, once, and is right for every value afterwards', () => {
  const views = (price, limit) => [
    view({ cols: [pill('c:region')], rows: [pill('l:New margin'), pill('l:Weighted')] }, LOCALS(price, limit)),
    view({ cols: [pill('l:Order size')], rows: ['sum', 'avg', 'count', 'countd', 'min', 'max', 'median', 'p90', 'stdev'].map((agg) => pill('c:revenue', { agg })).concat(pill('#rows')) }, LOCALS(price, limit)),
    view({ cols: [pill('c:day', { level: 'month' })], rows: ['sum', 'avg', 'count', 'countd', 'min', 'max', 'median', 'p75', 'stdev'].map((agg) => pill('l:Over', { agg })).concat(pill('l:Large revenue')) }, LOCALS(price, limit)),
    view({ cols: [pill('c:region')], rows: [pill('c:cost')], filters: [pill('l:Order size', { vals: ['Large'] })] }, LOCALS(price, limit)),
    view({ cols: [pill('c:region')], rows: [pill('c:cost')], filters: [pill('c:day', { level: 'month', top: { n: 2, dir: 'top', by: 'l:Large revenue' } })] }, LOCALS(price, limit))];
  const specs = (vs) => vs.map((s) => W.plans(W.fields(PUB, s), s).plan.spec), g = G.design(PUB, specs(views(0.05, 100)), {}), src = G.sourceSpec(g);
  const sql = S.compileView('dixi', {}, MODEL, src.spec, { scope: null, today: TODAY, grain: true, names: src.names }).sql; assert.doesNotMatch(sql, /100/, 'no value of a parameter is in the query of the report');
  const data = db().prepare(sql).all();
  for (const [price, limit] of [[0.05, 100], [-0.3, 350], [0, 0], [0.2, 501]]) {
    const vs = views(price, limit), now = specs(vs), page = G.design(PUB, now, {}); assert.deepEqual(page.dims.map((d) => d.name), g.dims.map((d) => d.name), 'the columns do not depend on the value'); assert.deepEqual(page.measures.map((m) => m.name), g.measures.map((m) => m.name));
    now.forEach((sp, i) => {
      const s = P.split(W.fields(PUB, vs[i]), sp), top = sp.filters.find((f) => f.op === 'top');
      const want = top ? source(Object.assign({}, sp, { filters: [{ col: 'day', level: 'month', op: 'in', values: source({ dims: [{ col: 'day', level: 'month' }], measures: [top.by], filters: [], calcs: sp.calcs, order: { m: 0, dir: 'desc' }, limit: 2 }).map((r) => r[0]) }] })) : source(sp);
      if (top && limit === 501) return;                                    // nothing is above the limit: no best months
      near(s.finish(G.answer(data, g, s.ask, TODAY)), want, `chart ${i + 1} at ${price}, ${limit}`);
    });
  }
});

test('a click on a group made with a parameter filters the other charts, also those without it, and follows the slider', () => {
  const a = view({ cols: [pill('l:Order size')], rows: [pill('#rows')] }, LOCALS(0, 200)), F = W.fields(PUB, a), def = W.defOf(F, F['l:Order size']);
  assert.match(def.expr, /\[Limit\]/); assert.deepEqual(def.uses, [{ name: 'Limit', expr: '200' }]);
  const b = view({ cols: [pill('c:region')], rows: [pill('c:cost')] }, []), Fb = W.fields(PUB, b), x = { col: def.name, op: 'in', values: ['Large'], def }, at = (limit) => ROWS.filter((r) => r.region === 'North' && r.revenue !== null && r.revenue >= limit).reduce((s, r) => s + r.cost, 0);
  const sum = (y, S0, F0) => source(P.split(F0 || Fb, W.plans(F0 || Fb, S0 || b, [y]).plan.spec).ask).find((r) => r[0] === 'North')[1];
  assert.equal(sum(x), at(200)); assert.equal(sum(Object.assign({}, x, { def: Object.assign({}, def, { uses: [{ name: 'Limit', expr: '320' }] }) })), at(320));
  // The other chart has a field of that name which is something else.
  const c = view({ cols: [pill('c:region')], rows: [pill('c:cost')] }, [{ name: 'limit', expr: 'SUM([Cost]) * 2' }]); assert.equal(sum(x, c, W.fields(PUB, c)), at(200));
  const g = G.design(PUB, [W.plans(F, a).plan.spec, W.plans(Fb, b).plan.spec], {}), src = G.sourceSpec(g), data = db().prepare(S.compileView('dixi', {}, MODEL, src.spec, { scope: null, grain: true, names: src.names }).sql).all();
  assert.equal(G.answer(data, g, W.plans(Fb, b, [x]).plan.spec, TODAY).find((r) => r[0] === 'North')[1], at(200), 'in a report');
});

test('a running total, negative values, and what a formula says of itself', () => {
  const st = view({ cols: [pill('c:day', { level: 'month' })], rows: [pill('l:New margin', { calc: 'run' })] }, LOCALS(0.1, 200)), F = W.fields(PUB, st), PL = W.plans(F, st), s = P.split(F, PL.plan.spec); assert.equal(s.needs, false);
  const A = W.answer(F, st, PL, s.finish(source(s.ask))), all = ROWS.reduce((t, r) => [t[0] + (r.revenue || 0), t[1] + r.cost], [0, 0]); const V = require('../viz/viz.js'), vm = W.vm(F, st, A.groups, 800, 400); V.render(vm);
  const last = A.groups.reduce((x, y) => (Object.values(x.v)[0] > Object.values(y.v)[0] ? x : y)); assert.ok(Math.abs(Object.values(last.c)[0] - (all[0] * 1.1 - all[1]) / (all[0] * 1.1)) < 1e-9);
  const res = W.resolver(W.fields(PUB, view({}, LOCALS(-0.2, 1)))), t = E.parse('SUM([Revenue]) - [Price change]', res, { rows: true });
  assert.equal(E.unparse(t), 'SUM([revenue]) - (-0.2)'); assert.equal(E.unparse(t, true), 'SUM([revenue]) - [Price change]'); assert.equal(E.usesParam(t), true); assert.equal(E.usesParam(t, true), false);
  assert.equal(E.idOf(t), E.idOf(E.parse('SUM([Revenue]) - [Price change]', W.resolver(W.fields(PUB, view({}, LOCALS(0.4, 1)))), { rows: true })), 'the same formula at another value');
  assert.doesNotMatch(source.toString() && S.compileView('mysql', {}, MODEL, { dims: [], measures: [{ expr: 'SUM([Revenue]) - [Price change]' }], filters: [], calcs: [{ name: 'Price change', expr: '-0.2', param: 1 }] }, { scope: null }).sql, /--/, 'never the start of a comment');
});

test('the range of a parameter, and only what a view uses', () => {
  const d = (o) => P.check(Object.assign({ min: 0, max: 10, step: 1, start: 5 }, o)); assert.equal(d(), ''); assert.match(d({ min: 10 }), /below the highest/); assert.match(d({ step: 0 }), /above 0/); assert.match(d({ step: 11 }), /fit into the range/); assert.match(d({ start: 11 }), /in the range/); assert.match(d({ max: NaN }), /number in every box/); assert.match(d({ step: 0.0001 }), /too small/);
  assert.equal(P.text(0.1 + 0.2), '0.3'); assert.equal(P.text(-1e-12), '0'); assert.equal(P.text(1500), '1500'); assert.equal(P.text(1e-7), '0.0000001');
  const st = view({ cols: [pill('c:region')], rows: [pill('l:New margin')] }, LOCALS(0.1, 200)), F = W.fields(PUB, st); assert.deepEqual(P.used(F, st).map((c) => c.name), ['Price change']); assert.equal(F['l:Limit'].role, 'p');
  const html = P.bar([par('A <b>', 0.05, { min: -0.2, max: 0.2 }, 'pct')]); assert.match(html, /max="40" step="1" value="25"/); assert.match(html, /value="5" min="-20" max="20"/); assert.doesNotMatch(html, /<b>/); assert.match(html, /aria-valuetext="5\.0%"/);
});
