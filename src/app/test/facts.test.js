// Models on several fact tables (query/facts.js, modelfacts.js): each table is totalled on its own, the answers are joined on
// the shared fields. The right answers below are worked out by hand from the rows of SALES, TARGETS and STOCK.
//
//   cd app && node --test test/facts.test.js
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const F = require('../query/facts.js');
const Q = require('../query/sql.js');
const T = require('../query/timecalc.js');
const E = require('../query/engine.js');
const { levelIn, weekdayIn } = require('../explore/modelfacts.js');
const W = require('../viz/view.js');

const SALES = [['2025-01-10', 'S1', 'Web', 80], ['2025-02-10', 'S2', 'Web', 40], ['2026-01-05', 'S1', 'Web', 100], ['2026-01-20', 'S1', 'Shop', 50], ['2026-01-20', 'S2', 'Shop', 30],
  ['2026-02-03', 'S1', 'Web', 70], ['2026-02-10', 'S2', 'Web', 20], ['2026-02-11', 'S9', 'Shop', 5]];
const TARGETS = [['2026-01-01', 'S1', 200, 'Ann'], ['2026-01-01', 'S2', 40, 'Bo'], ['2026-01-01', 'S3', 60, 'Cy'], ['2026-02-01', 'S1', 100, 'Ann'], ['2026-02-01', 'S2', 50, 'Bo'], ['2026-02-01', 'S3', 60, 'Cy'], ['2026-03-01', 'S1', 120, 'Ann']];
const STOCK = [['2026-01-31', 'S1', 10], ['2026-01-31', 'S2', 4], ['2026-02-28', 'S1', 8]];
const STORES = [['S1', 'North'], ['S2', 'North'], ['S3', 'South'], ['S4', 'South']];
const col = (name, label, type, role, more) => Object.assign({ name, label, type, role }, role === 'measure' ? { agg: 'sum' } : {}, more);
const MODEL = {
  id: 'mf', name: 'Store performance', factLabel: 'Sales', version: 1, source: { conn: 'dixi', kind: 'table', schema: 'main', table: 'sales' },
  joins: [{ alias: 'store', label: 'Store', schema: 'main', table: 'stores', on: [{ fact: 'store_id', dim: 'store_id' }] }],
  facts: [
    { alias: 'targets', label: 'Targets', source: { kind: 'table', schema: 'main', table: 'targets' }, map: [{ col: 'day', src: 'month_start', level: 'month' }, { col: 'store_id', src: 'shop' }] },
    { alias: 'stock', label: 'Stock', source: { kind: 'table', schema: 'main', table: 'stock' }, map: [{ col: 'day', src: 'day' }, { col: 'store_id', src: 'store_id' }] }],
  columns: [col('day', 'Day', 'date', 'dimension'), col('store_id', 'Store ID', 'string', 'dimension'), col('channel', 'Channel', 'string', 'dimension'), col('amount', 'Amount', 'number', 'measure'),
    col('store__region', 'Store · Region', 'string', 'dimension', { t: 'store', src: 'region' }),
    col('targets__month_start', 'Targets · Month', 'date', 'dimension', { t: 'targets', src: 'month_start', fact: true, hidden: true }), col('targets__shop', 'Targets · Shop', 'string', 'dimension', { t: 'targets', src: 'shop', fact: true, hidden: true }),
    col('targets__target', 'Target', 'number', 'measure', { t: 'targets', src: 'target', fact: true }), col('targets__owner', 'Target owner', 'string', 'dimension', { t: 'targets', src: 'owner', fact: true }),
    col('stock__day', 'Stock · Day', 'date', 'dimension', { t: 'stock', src: 'day', fact: true, hidden: true }), col('stock__store_id', 'Stock · Store', 'string', 'dimension', { t: 'stock', src: 'store_id', fact: true, hidden: true }), col('stock__units', 'Units', 'number', 'measure', { t: 'stock', src: 'units', fact: true })],
  calcs: [{ name: 'Achieved', expr: 'SUM([Amount]) / SUM([Target])', status: 'approved' }, { name: 'Store size', expr: 'IF [Store ID] = "S1" THEN "Big" ELSE "Small" END', status: 'approved' }],
};
let DB = null;
function db() {
  if (DB) return DB;
  const { DatabaseSync } = require('node:sqlite'); DB = new DatabaseSync(':memory:');
  DB.exec('CREATE TABLE sales (day TEXT, store_id TEXT, channel TEXT, amount REAL); CREATE TABLE targets (month_start TEXT, shop TEXT, target REAL, owner TEXT); CREATE TABLE stock (day TEXT, store_id TEXT, units REAL); CREATE TABLE stores (store_id TEXT, region TEXT)');
  for (const [t, rows] of [['sales', SALES], ['targets', TARGETS], ['stock', STOCK], ['stores', STORES]]) { const s = DB.prepare(`INSERT INTO ${t} VALUES (${rows[0].map(() => '?').join(', ')})`); rows.forEach((r) => s.run(...r)); }
  return DB;
}
const TODAY = new Date('2026-02-20T00:00:00Z');
const exec = async ({ sql, max }) => { const rows = db().prepare(sql).all().map((r) => Object.values(r)); return { rows: rows.slice(0, max), truncated: rows.length > max }; };
const ask = (spec, opts, kind, m) => F.ask('dixi', {}, m || MODEL, spec, Object.assign({ scope: null, today: TODAY }, opts), kind || 'query', exec);
const rows = async (spec, opts, kind, m) => (await ask(spec, opts, kind, m)).rows;
const refused = (spec, re, opts, kind, m) => assert.rejects(async () => ask(spec, opts, kind, m), re);
const S = { col: 'amount', fn: 'sum' }, G = { col: 'targets__target', fn: 'sum' }, U = { col: 'stock__units', fn: 'sum' }, STORE = { col: 'store_id' }, MONTH = { col: 'day', level: 'month' };
const Y26 = { col: 'day', op: 'gte', value: '2026-01-01' };

test('a model without further fact tables compiles to the same SQL as before, for every source', () => {
  const now = require('./lib/model-cases.js').hashes(), was = require('./lib/model-sql.json');
  assert.equal(Object.keys(now).length, 196);
  assert.deepEqual(now, was);
});

test('each table is totalled on its own: no fan-out, a target without sales appears, empty is not 0', async () => {
  // S1 has 4 sales rows and 3 targets: joined row by row its target would be 4 × 420.
  assert.deepEqual(await rows({ dims: [STORE], measures: [S, G, U] }), [['S1', 300, 420, 18], ['S2', 90, 90, 4], ['S3', null, 120, null], ['S9', 5, null, null]]);
  assert.deepEqual(await rows({ dims: [MONTH], measures: [S, G], filters: [Y26] }), [['2026-01-01', 180, 300], ['2026-02-01', 95, 210], ['2026-03-01', null, 120]]);
  assert.deepEqual(await rows({ dims: [], measures: [S, G, U] }), [[395, 630, 22]]);
  assert.deepEqual(await rows({ dims: [{ col: 'day', level: 'quarter' }, { col: 'store__region' }], measures: [S, G], filters: [Y26] }), [['2026-01-01', 'North', 270, 510], ['2026-01-01', 'South', null, 120], ['2026-01-01', null, 5, null]]);
});

test('ratios, averages, distinct counts and conditions across tables', async () => {
  assert.deepEqual(await rows({ dims: [STORE], measures: [{ calc: 'Achieved' }] }), [['S1', 300 / 420], ['S2', 1], ['S3', null], ['S9', null]]);
  assert.deepEqual(await rows({ dims: [], measures: [{ calc: 'Achieved' }] }), [[395 / 630]], 'the ratio of the totals, not the average of the ratios');
  assert.deepEqual(await rows({ dims: [{ col: 'store__region' }], measures: [{ col: 'amount', fn: 'avg' }, { col: 'targets__target', fn: 'avg' }, { expr: 'COUNTD([Channel])' }, { expr: 'IF ISNULL(SUM([Amount])) THEN 0 ELSE SUM([Amount]) END - SUM([Target])' }] }),
    [['North', 390 / 7, 102, 2, 390 - 510], ['South', null, 60, 0, -120], [null, 5, null, 1, null]]);
  // a calculated field per row splits every table that has its fields
  assert.deepEqual(await rows({ dims: [{ col: 'Store size' }], measures: [S, G] }), [['Big', 300, 420], ['Small', 95, 210]]);
});

test('sorting, top N, conditions on totals and the limit look at the joined lines', async () => {
  const by = (o, more) => rows(Object.assign({ dims: [STORE], measures: [S, G, { calc: 'Achieved' }], order: o }, more)).then((r) => r.map((x) => x[0]));
  assert.deepEqual(await by({ m: 0, dir: 'desc' }), ['S1', 'S2', 'S9', 'S3']);
  assert.deepEqual(await by({ m: 1, dir: 'asc' }), ['S2', 'S3', 'S1', 'S9'], 'an empty value comes last');
  assert.deepEqual(await by({ m: 2, dir: 'desc' }, { limit: 1 }), ['S2']);
  assert.deepEqual(await by({ m: 0, dir: 'desc' }, { having: [{ m: 1, min: 100 }] }), ['S1', 'S3']);
  assert.deepEqual(await by({ m: 0, dir: 'desc' }, { having: [{ m: 0, max: 100 }] }), ['S2', 'S9'], 'empty is not below 100');
});

test('one table alone is asked whole: order and limit at the source', async () => {
  const a = await ask({ dims: [STORE], measures: [G], order: { m: 0, dir: 'desc' }, limit: 2 });
  assert.deepEqual(a.rows, [['S1', 420], ['S3', 120]]);
  assert.match(a.sql, /^SELECT f\."shop" AS d0, SUM\(f\."target"\) AS m0 FROM "targets" f GROUP BY f\."shop" ORDER BY SUM\(f\."target"\) DESC LIMIT 2$/);
  const main = { dims: [STORE, { col: 'store__region' }], measures: [S], filters: [Y26] };
  assert.equal((await ask(main)).sql, Q.compileView('dixi', {}, F.mainOf(MODEL), main, { today: TODAY }).sql);
  assert.deepEqual(await rows({ dims: [{ col: 'targets__owner' }], measures: [G] }), [['Ann', 420], ['Bo', 90], ['Cy', 120]]);
  assert.deepEqual(await rows({ dims: [{ col: 'targets__owner' }], measures: [{ fn: 'count' }] }), [['Ann', 3], ['Bo', 2], ['Cy', 2]], 'split by its own field, rows are its rows');
  assert.deepEqual(await rows({ dims: [], measures: [{ fn: 'count' }, { fn: 'count', fact: 'targets' }] }), [[8, 7]]);
});

test('a field a table does not have is refused in words, for splits and for filters', async () => {
  await refused({ dims: [{ col: 'channel' }], measures: [S, G] }, /"Targets" has no field "Channel"\. Remove "Channel" from the view, or remove the measures of "Targets"/);
  await refused({ dims: [STORE], measures: [S, G], filters: [{ col: 'channel', op: 'in', values: ['Web'] }] }, /"Targets" has no field "Channel"/);
  await refused({ dims: [{ col: 'targets__owner' }], measures: [S, G] }, /"Sales" has no field "Target owner"/);
  await refused({ dims: [], measures: [{ expr: 'SUM([Amount] * [Target])' }] }, /has no field/);
  await refused({ dims: [], measures: [{ expr: 'SUM([Units] * [Target])' }] }, /One total can read one table only/);
  await refused({ dims: [{ col: 'targets__owner' }], measures: [{ fn: 'count' }], filters: [{ col: 'stock__units', op: 'gte', value: 1 }] }, /A field of one table cannot split another/);
  assert.throws(() => F.checkCalc(MODEL, E.parse('SUM([Amount] - [Target])', Q.resolver(MODEL, []), { rows: true })), /has no field "Amount"/);
  assert.throws(() => F.checkCalc(MODEL, E.parse('[Amount] - [Target]', Q.resolver(MODEL, []), { rows: true })), /one row belongs to one table/);
  // whoever forgets facts.js gets an error, never a wrong number
  assert.throws(() => Q.compileView('dixi', {}, MODEL, { dims: [STORE], measures: [G] }, {}), /belongs to another fact table/);
});

test('a table kept by month: no day, no week, no window inside a month', async () => {
  await refused({ dims: [{ col: 'day', level: 'day' }], measures: [S, G] }, /"Targets" has one value per month\. Use Month or Quarter or Year for "Day"/);
  await refused({ dims: [{ col: 'day' }], measures: [G] }, /one value per month/);
  await refused({ dims: [{ col: 'day', level: 'week' }], measures: [G] }, /one value per month/);
  await refused({ dims: [], measures: [S, G], filters: [{ col: 'day', op: 'rel', rel: 'l7d' }] }, /starts or ends inside a month/);
  await refused({ dims: [], measures: [G], filters: [{ col: 'day', op: 'lte', value: '2026-01-15' }] }, /starts or ends inside a month/);
  await refused({ dims: [], measures: [G], filters: [{ col: 'day', op: 'in', values: ['2026-01-01'] }] }, /one value per month/);
  await refused({ dims: [], measures: [{ expr: 'SUM(IF DAY([Day]) = 1 THEN [Target] ELSE 0 END)' }] }, /one value per month/);
  assert.deepEqual(await rows({ dims: [], measures: [G, { expr: 'SUM(IF MONTH([Day]) = 2 THEN [Target] ELSE 0 END)' }], filters: [Y26, { col: 'day', op: 'lte', value: '2026-02-28' }] }), [[510, 210]]);
  assert.deepEqual(await rows({ dims: [], measures: [S, G], filters: [{ col: 'day', level: 'month', op: 'in', values: ['2026-01-01'] }] }), [[180, 300]]);
  // «This month» on 20 February: the target of the whole month, and it is said
  const a = await ask({ dims: [MONTH], measures: [S, G], filters: [{ col: 'day', op: 'rel', rel: 'mtd' }] });
  assert.deepEqual(a.rows, [['2026-02-01', 95, 210]]);
  assert.match(a.note, /"Targets" has one value per month: Feb 2026 counts in full\./);
});

test('row-level security limits every table; a table it does not reach shows nothing', async () => {
  const m = Object.assign({}, MODEL, { rls: { column: 'store__region' } }), spec = { dims: [STORE], measures: [S, G] };
  assert.deepEqual(await rows(spec, { scope: ['North'] }, 'query', m), [['S1', 300, 420], ['S2', 90, 90]]);
  assert.deepEqual(await rows(spec, { scope: ['South'] }, 'query', m), [['S3', null, 120]]);
  assert.deepEqual(await rows(spec, { scope: [] }, 'query', m), []);
  assert.deepEqual(await rows({ col: 'store_id' }, { scope: ['South'] }, 'values', m), [['S3', 0]]);
  // Targets without a store: the column of the rule is out of its reach
  const cut = Object.assign({}, m, { facts: [Object.assign({}, MODEL.facts[0], { map: [MODEL.facts[0].map[0]] })], columns: m.columns.filter((c) => c.t !== 'stock') });
  const a = await ask({ dims: [MONTH], measures: [S, G], filters: [Y26] }, { scope: ['North'] }, 'query', cut);
  assert.deepEqual(a.rows, [['2026-01-01', 180, null], ['2026-02-01', 90, null]]);
  assert.match(a.note, /"Targets" is not limited by the row-level security of this model\. Its figures are not shown to you/);
  assert.doesNotMatch(a.sql, /"targets"/, 'the table is not even asked');
  assert.deepEqual(await rows({ dims: [], measures: [G] }, { scope: ['North'] }, 'query', cut), [[null]]);
  assert.deepEqual(await rows({ dims: [{ col: 'targets__owner' }], measures: [G] }, { scope: ['North'] }, 'query', cut), []);
  assert.deepEqual(await rows({ col: 'targets__owner' }, { scope: ['North'] }, 'values', cut), []);
  assert.deepEqual(await rows({ fact: 'targets' }, { scope: ['North'] }, 'rows', cut), []);
  assert.equal((await rows({ dims: [], measures: [G] }, {}, 'query', cut))[0][0], 630, 'the owner sees all');
  assert.match(F.warnings(cut)[0], /"Targets" has no column matched to "Store · Region", the row-level security column/);
});

test('values and rows of several tables', async () => {
  assert.deepEqual(await rows({ col: 'store_id' }, {}, 'values'), [['S1', 4], ['S2', 3], ['S3', 0], ['S9', 1]]);
  assert.deepEqual(await rows({ col: 'targets__owner' }, {}, 'values'), [['Ann', 3], ['Bo', 2], ['Cy', 2]]);
  const r = await ask({ fact: 'targets', filters: [{ col: 'store__region', op: 'in', values: ['South'] }] }, {}, 'rows');
  assert.deepEqual(r.cols.map((c) => c.name), ['targets__target', 'targets__owner', 'day', 'store_id', 'store__region']);
  assert.deepEqual(r.rows, [[60, 'Cy', '2026-01-01', 'S3', 'South'], [60, 'Cy', '2026-02-01', 'S3', 'South']]);
  assert.equal((await rows({}, {}, 'rows')).length, 8);
});

test('last year next to a target: only the compared measure is asked again', async () => {
  const spec = { dims: [MONTH], measures: [S, Object.assign({ cmp: { to: 'ly', show: 'pct' } }, S), G], filters: [Y26] };
  const env = { asOf: '2026-02-11', today: TODAY, ast: (x) => Q.measureAst(MODEL, [], x), isDate: (n) => n === 'day' }, p = T.plan(spec, env), sets = [];
  for (const s of p.asks) sets.push(await rows(F.compared(MODEL, s, p.asks[0], spec.measures)));
  const a = p.finish(sets).rows;
  assert.deepEqual(a.map((r) => [r[0], r[1], r[3]]), [['2026-01-01', 180, 300], ['2026-02-01', 95, 210], ['2026-03-01', null, 120]]);
  assert.equal(a[0][2], 1.25);          // 180 against 80
  assert.equal(a[1][2], 1.375);         // 95 against 40, both to the 11th
  const D = (ms) => { const d = F.dated(MODEL, MODEL.calcs, ms, 'day'); return [d.tables.map((x) => x.fact + ':' + x.level).join(' '), d.unit, d.same]; };
  assert.deepEqual([D([S]), D([G]), D([S, U]), D([{ calc: 'Achieved' }])], [[':day', 'day', true], ['targets:month', 'month', true], [':day stock:day', 'day', true], [':day targets:month', 'month', false]]);
  assert.deepEqual(F.dated(F.mainOf(MODEL), [], [S], 'day'), { tables: [{ fact: undefined, level: 'day' }], unit: 'day', same: true });
});

test('a comparison of monthly figures takes whole months; next to figures by day only months that are over', async () => {
  const vs = async (spec, env, m) => {
    const p = T.plan(spec, Object.assign({ today: TODAY, ast: (x) => Q.measureAst(m || MODEL, [], x), isDate: (n) => n === 'day' }, env)), sets = [];
    for (const s of p.asks) sets.push(await rows(F.compared(m || MODEL, s, p.asks[0], spec.measures), {}, 'query', m));
    return p.finish(sets);
  };
  const month = { unit: 'month', asOf: '2026-02-28' }, mixed = { unit: 'month', whole: true, asOf: '2026-01-31' }, cmp = (x, to, show) => Object.assign({ cmp: { to, show } }, x), rel = (r) => [{ col: 'day', op: 'rel', rel: r }], R = { calc: 'Achieved' };
  // January 300, February 210: on 20 February February counts whole, in the window that is open until today as well
  assert.deepEqual((await vs({ dims: [MONTH], measures: [cmp(G, 'pp', 'value')], filters: rel('ty') }, month)).rows, [['2026-01-01', null], ['2026-02-01', 300]]);
  assert.deepEqual((await vs({ dims: [MONTH], measures: [cmp(G, 'ly', 'value')], filters: rel('l3') }, month)).rows, [['2026-01-01', null], ['2026-02-01', null]]);
  assert.deepEqual((await vs({ dims: [], measures: [cmp(G, 'pp', 'value')], filters: rel('mtd') }, month)).rows, [[300]]);
  assert.deepEqual((await vs({ dims: [], measures: [cmp(G, 'pp', 'value')], filters: [{ col: 'day', op: 'gte', value: '2026-02-01' }, { col: 'day', op: 'lte', value: '2026-02-28' }] }, month)).rows, [[300]], '28 days before 1 February is no month');
  // the same figures two years later: 29 February belongs to the month
  const leap = Object.assign({}, MODEL, { facts: [Object.assign({}, MODEL.facts[0], { source: { kind: 'sql', sql: "SELECT date(month_start, '+2 years') AS month_start, shop, target FROM targets UNION ALL SELECT date(month_start, '+3 years'), shop, target * 2 FROM targets" } })] });
  assert.deepEqual((await vs({ dims: [], measures: [cmp(G, 'ly', 'value')], filters: [{ col: 'day', op: 'gte', value: '2029-02-01' }, { col: 'day', op: 'lte', value: '2029-02-28' }] }, { unit: 'month', asOf: '2029-02-28' }, leap)).rows, [[210]]);
  // January 180 / 300; February is not over
  const a = await vs({ dims: [MONTH], measures: [R, cmp(R, 'pp', 'value'), cmp(R, 'ly', 'value')], filters: rel('ty'), calcs: MODEL.calcs }, Object.assign({}, mixed, { ast: (x) => Q.measureAst(MODEL, MODEL.calcs, x) }));
  assert.deepEqual(a.rows, [['2026-01-01', 0.6, null, null], ['2026-02-01', 95 / 210, null, null]]);
  assert.match(a.note, /^Compared up to Jan 2026\. The period after it is not over, and a table of this view has one value per month\.$/);
  const b = await vs({ dims: [MONTH], measures: [cmp(R, 'pp', 'value')], filters: rel('ty') }, { unit: 'month', whole: true, asOf: '2026-02-28' });
  assert.deepEqual(b.rows, [['2026-01-01', null], ['2026-02-01', 0.6]], 'February is over: compared with January'); assert.equal(b.note, '');
  await assert.rejects(vs({ dims: [], measures: [cmp(R, 'pp', 'value')], filters: rel('mtd') }, mixed), /compares figures by day with figures by month, and the last month is not over/);
});

test('the number of rows of the first table is asked as such, whatever the view is split by', async () => {
  const pub = { fields: MODEL.columns.filter((c) => !c.hidden).map((c) => ({ name: c.name, label: c.label, type: c.type, role: c.role, agg: c.agg, table: c.t, fact: c.fact })), calcs: [], tables: [{ alias: '', label: 'Sales' }, { alias: 'targets', label: 'Targets', fact: true }] };
  const of = (sh, model) => { const st = W.norm({ sh }); return W.plans(W.fields(model || pub, st), st).plan.spec; }, rowsPill = { id: 'b', f: '#rows' };
  const spec = of({ rows: [{ id: 'a', f: 'c:targets__owner' }], cols: [rowsPill] });
  assert.deepEqual(spec.measures, [{ fn: 'count', fact: '' }]); await refused(spec, /"Sales" has no field "Target owner"/);
  assert.deepEqual(await rows(of({ rows: [{ id: 'a', f: 'c:channel' }], cols: [rowsPill] })), [['Shop', 3], ['Web', 5]]);
  const top = of({ rows: [{ id: 'a', f: 'c:store_id' }], cols: [{ id: 'm', f: 'c:targets__target' }], filters: [{ id: 'c', f: 'c:targets__owner', top: { n: 2, dir: 'top', by: '#rows' } }] });
  assert.deepEqual(top.filters[0].by, { fn: 'count', fact: '' });
  const one = { fields: pub.fields.filter((c) => !c.fact), calcs: [], tables: [{ alias: '', label: 'Sales' }] };
  assert.deepEqual(of({ rows: [{ id: 'a', f: 'c:channel' }], cols: [rowsPill] }, one).measures, [{ fn: 'count' }], 'one fact table: as before');
});

test('no rows: a count is 0 and a total is empty, alone and in a formula; a table that is not shown stays empty', async () => {
  const N = { col: 'amount', fn: 'count' }, ms = [S, N, { expr: 'IF COUNT([Amount]) = 0 THEN 1 ELSE 0 END' }, { expr: 'COUNT([Target]) - COUNTD([Channel])' }, G];
  assert.deepEqual(await rows({ dims: [STORE], measures: ms }), [['S1', 300, 4, 0, 1, 420], ['S2', 90, 3, 0, 0, 90], ['S3', null, 0, 1, 2, 120], ['S9', 5, 1, 0, -1, null]]);
  assert.deepEqual(await rows({ dims: [], measures: ms, filters: [{ col: 'store_id', op: 'in', values: ['S3'] }] }), [[null, 0, 1, 2, 120]], 'the same without a split');
  const m = Object.assign({}, MODEL, { rls: { column: 'store__region' }, facts: [Object.assign({}, MODEL.facts[0], { map: [MODEL.facts[0].map[0]] })], columns: MODEL.columns.filter((c) => c.t !== 'stock') });
  assert.deepEqual(await rows({ dims: [MONTH], measures: [S, { col: 'targets__target', fn: 'count' }, { expr: 'COUNT([Target]) + 0' }], filters: [Y26] }, { scope: ['North'] }, 'query', m), [['2026-01-01', 180, null, null], ['2026-02-01', 90, null, null]]);
});

/** Monthly targets first, with a calendar table; daily sales as the further one. */
const FIRST = { id: 'x', name: 'Goals', factLabel: 'Targets', version: 1, source: { conn: 'dixi', kind: 'table', schema: 'main', table: 'targets' }, joins: [{ alias: 'cal', label: 'Calendar', schema: 'main', table: 'calendar', on: [{ fact: 'month_start', dim: 'date' }] }],
  facts: [{ alias: 'sales', label: 'Sales', source: { kind: 'table', schema: 'main', table: 'sales' }, map: [{ col: 'month_start', src: 'day' }, { col: 'shop', src: 'store_id' }] }], factDates: { levels: { month_start: 'month' }, found: [{ col: 'month_start', level: 'month', values: 3 }] },
  columns: [col('month_start', 'Month', 'date', 'dimension'), col('shop', 'Shop', 'string', 'dimension'), col('target', 'Target', 'number', 'measure'), col('cal__date', 'Date', 'date', 'dimension', { t: 'cal', src: 'date' }), col('cal__weekday', 'Weekday', 'string', 'dimension', { t: 'cal', src: 'weekday' }),
    col('sales__day', 'd', 'date', 'dimension', { t: 'sales', src: 'day', fact: true, hidden: true }), col('sales__store_id', 's', 'string', 'dimension', { t: 'sales', src: 'store_id', fact: true, hidden: true }), col('sales__amount', 'Amount', 'number', 'measure', { t: 'sales', src: 'amount', fact: true })], calcs: [] };
test('the first table can be the one kept by month: the same protection', async () => {
  const A = { col: 'sales__amount', fn: 'sum' }, P = { col: 'target', fn: 'sum' }, week = [{ col: 'month_start', op: 'rel', rel: 'l7d' }], q = (spec) => [spec, {}, 'query', FIRST], no = (spec, re) => refused(spec, re, {}, 'query', FIRST);
  await no({ dims: [], measures: [A, P], filters: week }, /"Targets" has one value per month, and the filter on "Month" starts or ends inside a month/); await no({ dims: [], measures: [P], filters: week }, /inside a month/);
  await no({ dims: [{ col: 'month_start', level: 'day' }], measures: [A, P] }, /"Targets" has one value per month\. Use Month or Quarter or Year/);
  await no({ dims: [{ col: 'cal__weekday' }], measures: [P] }, /"Targets" has one value per month, and "Weekday" is looked up by day/);
  await no({ dims: [{ col: 'cal__date', level: 'week' }], measures: [P] }, /one value per month/);
  assert.deepEqual(await rows({ dims: [], measures: [A], filters: week }, { today: new Date('2026-02-11T00:00:00Z') }, 'query', FIRST), [[25]], 'sales alone have days');
  const a = await ask(...q({ dims: [{ col: 'month_start', level: 'month' }], measures: [A, P], filters: [{ col: 'month_start', op: 'rel', rel: 'mtd' }] }));
  assert.deepEqual(a.rows, [['2026-02-01', 95, 210]]); assert.match(a.note, /"Targets" has one value per month: Feb 2026 counts in full/);
  assert.deepEqual(F.dated(FIRST, [], [A, P], 'month_start'), { tables: [{ fact: 'sales', level: 'day' }, { fact: '', level: 'month' }], unit: 'month', same: false });
  assert.match(F.warnings(FIRST)[0], /^"Targets" has one value per month in "Month"\. Its figures can be split and filtered by whole periods only\.$/);
});

test('a total of shared fields beside a total of another table says which table it reads', async () => {
  const note = async (expr) => (await ask({ dims: [], measures: [{ expr }] })).note;
  assert.equal(await note('SUM([Target]) / COUNTD([Store ID])'), 'COUNTD([Store ID]) is calculated from "Sales" only.');
  assert.equal(await note('SUM([Amount]) / COUNTD([Store ID])'), undefined); assert.equal(await note('SUM([Amount]) / SUM([Target])'), undefined); assert.equal(await note('COUNTD([Channel]) / SUM([Target])'), undefined, 'only sales have a channel');
});

test('dates with a time, no level chosen: asked by day in every table', async () => {
  const src = (sql) => ({ kind: 'sql', sql }), m = { name: 'Clock', factLabel: 'Sales', source: Object.assign({ conn: 'dixi' }, src("SELECT '2026-01-05 08:00:00' AS at, 1 AS amount UNION ALL SELECT '2026-01-05 09:30:00', 2 UNION ALL SELECT '2026-01-06 07:00:00', 4")), joins: [], calcs: [],
    facts: [{ alias: 'visits', label: 'Visits', source: src("SELECT '2026-01-05 10:15:00' AS seen, 7 AS n UNION ALL SELECT '2026-01-05 11:00:00', 1"), map: [{ col: 'at', src: 'seen' }] }],
    columns: [col('at', 'At', 'date', 'dimension', { time: true }), col('amount', 'Amount', 'number', 'measure'), col('visits__seen', 'Seen', 'date', 'dimension', { t: 'visits', src: 'seen', fact: true, hidden: true, time: true }), col('visits__n', 'Visitors', 'number', 'measure', { t: 'visits', src: 'n', fact: true })] };
  assert.deepEqual(await rows({ dims: [{ col: 'at' }], measures: [S, { col: 'visits__n', fn: 'sum' }] }, {}, 'query', m), [['2026-01-05', 3, 8], ['2026-01-06', 4, null]]);
});

test('too many lines are refused, never cut; keys that differ in case join where the source ignores case', () => {
  const p = F.plan('dixi', {}, MODEL, { dims: [STORE], measures: [S, G] }, { scope: null });
  assert.throws(() => p.finish([{ rows: [], truncated: true }, { rows: [], truncated: false }]), /"Sales" has more than 20,000 combinations/);
  assert.match(p.asks[0].sql, /LIMIT 20001$/);
  const two = [{ rows: [['s1 ', 1]] }, { rows: [['S1', 2]] }], lines = (t) => F.plan(t, {}, MODEL, { dims: [STORE], measures: [S, G] }, { scope: null }).finish(two).rows.length;
  assert.equal(lines('sqlserver'), 1); assert.equal(lines('mysql'), 1); assert.equal(lines('postgres'), 2);
  const n = Object.assign({}, MODEL, { columns: MODEL.columns.map((c) => (/store_id|shop/.test(c.name) ? Object.assign({}, c, { type: 'number' }) : c)) });
  assert.deepEqual(F.plan('postgres', {}, n, { dims: [STORE], measures: [S, G] }, { scope: null }).finish([{ rows: [['7', '1.5']] }, { rows: [[7, 2]] }]).rows, [[7, '1.5', 2]], 'a number is a number, whatever the driver returns');
});

test('the SQL of each source: one query per table, quoted its own way', () => {
  const spec = { dims: [MONTH, { col: 'store__region' }], measures: [S, G], filters: [Y26] }, sql = (t, m) => F.plan(t, { projectId: 'proj' }, m || MODEL, spec, { scope: ["O'Hara"], today: TODAY }).asks.map((a) => a.sql);
  const m = Object.assign({}, MODEL, { rls: { column: 'store_id' } });
  const [a, b] = sql('postgres', m);
  assert.doesNotMatch(a, /targets/); assert.doesNotMatch(b, /"sales"/);
  assert.equal(b, `SELECT CAST(date_trunc('month', f."month_start") AS date) AS d0, "store"."region" AS d1, SUM(f."target") AS m0 FROM "main"."targets" f LEFT JOIN "main"."stores" "store" ON f."shop" = "store"."store_id" WHERE f."shop" IN ('O''Hara') AND CAST(date_trunc('month', f."month_start") AS date) >= '2026-01-01' GROUP BY CAST(date_trunc('month', f."month_start") AS date), "store"."region" LIMIT 20001`);
  assert.match(sql('sqlserver', m)[1], /^SELECT TOP 20001 DATEFROMPARTS\(YEAR\(f\.\[month_start\]\), MONTH\(f\.\[month_start\]\), 1\) AS d0.* FROM \[main\]\.\[targets\] f LEFT JOIN \[main\]\.\[stores\] \[store\] ON f\.\[shop\] = \[store\]\.\[store_id\] WHERE f\.\[shop\] IN \(N'O''Hara'\)/);
  assert.match(sql('mysql', m)[1], /FROM `main`\.`targets` f .*f\.`shop` IN \('O\\'Hara'\)/); assert.match(sql('bigquery', m)[1], /FROM `proj`\.`main`\.`targets` f /);
  assert.match(sql('databricks', m)[1], /to_date\(date_trunc\('MONTH', f\.`month_start`\)\)/); assert.match(sql('snowflake', m)[1], /DATE_TRUNC\('MONTH', f\."month_start"\)/);
});

test('one value per month, quarter, week… is seen in the dates', () => {
  assert.equal(levelIn(['2026-01-01', '2026-02-01', '2026-03-01']), 'month'); assert.equal(levelIn(['2026-01-31', '2026-02-28', '2026-04-30']), 'month');
  assert.equal(levelIn(['2025-01-01', '2025-04-01', '2025-10-01']), 'quarter'); assert.equal(levelIn(['2024-01-01', '2025-01-01', '2026-01-01']), 'year');
  assert.equal(levelIn(['2026-02-02', '2026-02-09', '2026-02-16']), 'week'); assert.equal(levelIn(['2026-02-02', '2026-02-03', '2026-02-16']), 'day');
  assert.equal(levelIn(['2026-01-01', '2026-02-01']), 'day'); assert.equal(levelIn(['2026-01-01', '2026-02-01'], true), 'month');
  // Sundays end a week or begin one, Saturdays likewise: said, not assumed
  const sundays = ['2026-02-01', '2026-02-08', '2026-02-15']; assert.equal(levelIn(sundays), 'week'); assert.equal(weekdayIn(sundays), 'Sunday');
  assert.equal(weekdayIn(['2026-02-07', '2026-02-14', '2026-02-21']), 'Saturday'); assert.equal(weekdayIn(['2026-02-02', '2026-02-09', '2026-02-16']), undefined); assert.equal(weekdayIn(['2026-02-01', '2026-02-08']), undefined); assert.equal(weekdayIn(['2026-02-01', '2026-02-08', '2026-02-16']), undefined);
  const w = (r, own) => F.warnings(Object.assign({}, MODEL, own ? { facts: [Object.assign({}, MODEL.facts[1], { checked: { map: [Object.assign({ col: 'day', src: 'week' }, r)] } })] } : { factDates: { levels: {}, found: [Object.assign({ col: 'day', values: 9 }, r)] } })).join('|');
  assert.match(w({ level: 'week', weekday: 'Sunday' }, true), /^"Stock": every "week" is a Sunday\. Weeks run from Monday to Sunday here, .* If your weeks start on Sunday, use a SELECT that moves the date to the next Monday\.$/);
  assert.match(w({ weekday: 'Saturday' }, true), /set "One value per" to Week/); assert.match(w({ level: 'week', weekday: 'Sunday' }), /"Sales" has one value per week in "Day".*\|"Sales": every "Day" is a Sunday/); assert.equal(w({}, true), '');
});

test('readers that write one query: a report of a dashboard and the SQL of a metric read the main table only', async () => {
  const user = { email: 'admin@example.com' }, models = { get: () => MODEL, find: () => MODEL, canManage: () => true, visible: () => ['mf'], all: () => [MODEL] };
  const connectors = { has: () => true, typeOf: () => 'dixi', configOf: () => ({}) }, run = async (c, sql) => ({ ok: true, rows: db().prepare(sql).all() });
  const D = require('../builder/dash-report.js'); D.init({ models, connectors, isAdmin: () => true, explore: { run } });
  const chart = (title, ps) => ({ id: title, title, view: { model: 'mf', state: { sh: { rows: [{ id: 'a', f: 'c:store_id' }], cols: ps.map((x, i) => ({ id: 'b' + i, f: x, agg: 'sum' })) } } } }), d = { code: 'HL-1', title: 'Board' };
  await assert.rejects(D.build(user, d, 1, { blocks: [chart('Sales', ['c:amount']), chart('Goals', ['c:targets__target'])] }), /"Goals" uses a further fact table of the model "Store performance"/);
  await assert.rejects(D.build(user, d, 1, { blocks: [chart('Reached', ['k:Achieved'])] }), /"Reached" uses a further fact table/);
  const r = await D.build(user, d, 1, { blocks: [chart('Sales', ['c:amount'])] }); assert.doesNotMatch(JSON.stringify(r.files), /targets__|Achieved|\[Target/, 'nothing about the other tables goes into the file');

  const M = require('../catalog/metrics.js'), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dixi-facts-m-'));
  M.init({ DATA: dir, models, connectors, isAdmin: () => true, canEditAny: () => true, reports: () => [], reportView: () => null });
  const add = (id, expr) => M.save(user, { id, name: id, kind: 'model', model: 'mf', expr });
  add('sales', 'SUM([Amount])'); add('reached', 'SUM([Amount]) / SUM([Target])');
  assert.throws(() => M.sql(user, { metrics: ['reached'], by: ['store_id'] }), /one SQL query cannot total several fact tables correctly/);
  assert.match(M.sql(user, { metrics: ['sales'], by: ['store_id'] }).sql, /FROM "sales" f GROUP BY/);
  fs.rmSync(dir, { recursive: true, force: true });
  const pub = { fields: MODEL.columns.filter((c) => !c.hidden).map((c) => ({ name: c.name, label: c.label, type: c.type, role: c.role, table: c.t, fact: c.fact })), tables: [{ alias: '', label: 'Sales' }, { alias: 'targets', label: 'Targets', fact: true }] };
  assert.equal(W.fields(pub, null)['#rows'].label, 'Sales · Number of rows'); assert.equal(W.fields(Object.assign({}, pub, { tables: [{ alias: '', label: 'Sales' }] }), null)['#rows'].label, 'Number of rows');
});

// ── through the real server ───────────────────────────────────────────────────────────────────────
const { spawn } = require('node:child_process');
const APP = path.join(__dirname, '..'), SECRET = 'test-proxy-secret-facts-' + process.pid, ADMIN = 'admin@example.com', MATE = 'mate@example.com';
let PORT = 0, child = null, work = '', logs = '';
async function call(pathname, { as = ADMIN, method = 'GET', body } = {}) {
  const headers = { 'x-dixi-proxy-secret': SECRET, 'x-remote-user': as }; if (body !== undefined) headers['content-type'] = 'application/json';
  const r = await fetch(`http://127.0.0.1:${PORT}${pathname}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }), text = await r.text();
  let json = null; try { json = JSON.parse(text); } catch { /* not JSON */ }
  return { status: r.status, text, json };
}
const post = (p, body, as) => call(p, { method: 'POST', body, as });
async function table(code, columns, list) {
  const s = await post('/_datasets/save', { isNew: true, code, name: code, mode: 'replace', columns: columns.map(([name, type]) => ({ name, type })) }); assert.equal(s.status, 200, s.text);
  const c = await post('/_datasets/check', { code, fileName: code + '.csv', b64: Buffer.from([columns.map((x) => x[0])].concat(list).map((r) => r.join(',')).join('\n') + '\n').toString('base64') }); assert.equal(c.json && c.json.ok, true, c.text);
  assert.equal((await post('/_datasets/commit', { token: c.json.token })).status, 200);
}
test.before(async () => {
  work = fs.mkdtempSync(path.join(os.tmpdir(), 'dixi-facts-')); PORT = await require('./lib/port.js').freePort();
  const env = Object.assign({}, process.env, { PORT: String(PORT), DIXI_BIND: '127.0.0.1', WORK_DIR: work, DATA_DIR: path.join(work, '_data'), DIXI_PROXY_SECRET: SECRET, ADMIN_EMAILS: ADMIN, DIXI_SECRET_KEY: 'k'.repeat(44), DIXI_EXPLORE_PER_MIN: '500', NODE_ENV: 'test' });
  child = spawn(process.execPath, ['-r', './dixi-auth.js', 'server.js'], { cwd: APP, env, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.on('data', (b) => { logs += b; }); child.stderr.on('data', (b) => { logs += b; });
  for (let i = 0; i < 600; i++) {
    try { const r = await fetch(`http://127.0.0.1:${PORT}/healthz`); if (r.ok) break; } catch { /* not up yet */ }
    if (child.exitCode !== null) throw new Error('Dixi did not start:\n' + logs.slice(-3000));
    await new Promise((r) => setTimeout(r, 100));
  }
  await table('sales', [['day', 'STRING'], ['store_id', 'STRING'], ['channel', 'STRING'], ['amount', 'NUMBER']], SALES);
  await table('targets', [['month_start', 'STRING'], ['shop', 'STRING'], ['target', 'NUMBER'], ['owner', 'STRING']], TARGETS);
  await table('stores', [['store_id', 'STRING'], ['region', 'STRING']], STORES);
  await table('calendar', [['date', 'STRING'], ['weekday', 'STRING']], TARGETS.slice(0, 1).map((r) => [r[0], 'Thursday']));
});
test.after(() => { if (child) child.kill(); try { fs.rmSync(work, { recursive: true, force: true }); } catch { /* ignore */ } });

test('server: the matches are checked, a limited person sees their rows of every table, on every path', async () => {
  const src = (t) => ({ conn: 'dixi', kind: 'table', schema: 'main', table: t }), joins = [{ table: 'stores', on: [{ fact: 'store_id', dim: 'store_id' }] }];
  const tg = (map, more) => [Object.assign({ source: src('targets'), map }, more)], base = { name: 'Performance', source: src('sales'), joins, build: [{ kieu: 'nguoi', id: MATE }], rls: { column: 'stores__region', rules: [{ kieu: 'nguoi', id: MATE, values: ['South'] }] } };
  const day = { col: 'day', src: 'month_start' }, shop = { col: 'store_id', src: 'shop' };
  const bad = async (facts, re, more) => { const x = await post('/_models/save', { model: Object.assign({}, base, { facts }, more) }); assert.equal(x.status, 422, x.text); assert.match(x.json.error, re); };
  await bad(tg([]), /match at least one of its columns/);
  await bad(tg([{ col: 'store_id', src: 'nope' }]), /has no column "nope"/);
  await bad(tg([{ col: 'store_id', src: 'target' }]), /is text and "target" is a number/);
  await bad(tg([{ col: 'store_id', src: 'owner' }]), /no value of "owner" exists in "Store ID" \(e\.g\. Ann, Bo, Cy\)/);
  await bad(tg([Object.assign({ level: 'day' }, day), shop]), /has one "month_start" per month, so it cannot be used by day/);
  await bad(tg([shop]), /match a column to "Day", the required date filter/, { dateFilter: 'day' });
  await bad([{ source: src('sales'), map: [shop] }], /already in the model/);

  assert.equal((await post('/_models/check-facts', { model: Object.assign({}, base, { facts: tg([day, shop]) }) }, MATE)).status, 422, 'a person who cannot make models cannot check one');
  const dry = await post('/_models/check-facts', { model: Object.assign({}, base, { name: undefined, facts: tg([day, shop]) }) });
  assert.equal(dry.status, 200, dry.text); assert.equal(dry.json.facts[0].map[0].level, 'month'); assert.deepEqual(dry.json.warnings, []);
  assert.equal((await call('/_models/list')).json.models.length, 0, 'checking saves nothing');

  const s = await post('/_models/save', { model: Object.assign({}, base, { facts: tg([day, shop]), calcs: [{ name: 'Achieved', expr: 'SUM([Amount]) / SUM([Targets · Target])', status: 'approved' }] }) }); assert.equal(s.status, 200, s.text);
  const m = s.json.model, id = m.id, c = Object.fromEntries(m.columns.map((x) => [x.name, x]));
  assert.deepEqual(m.facts[0].checked.map, [{ col: 'day', src: 'month_start', level: 'month', values: 3, from: '2026-01-01', to: '2026-03-01' }, { col: 'store_id', src: 'shop', values: 3, unknown: 0, examples: [] }]);
  assert.equal(c.targets__shop.hidden, true); assert.equal(c.targets__target.role, 'measure'); assert.ok(!c.targets__target.hidden);
  const q = (spec, as) => post('/_models/query', { id, spec }, as), G2 = { col: 'targets__target', fn: 'sum' }, all = { dims: [{ col: 'store_id' }], measures: [S, G2, { calc: 'Achieved' }] };
  const a = await q(all); assert.equal(a.status, 200, a.text); assert.deepEqual(a.json.rows, [['S1', 300, 420, 300 / 420], ['S2', 90, 90, 1], ['S3', null, 120, null], ['S9', 5, null, null]]);
  const b = await q(all, MATE); assert.equal(b.status, 200, b.text); assert.deepEqual(b.json.rows, [['S3', null, 120, null]], 'not the cached answer of the admin');
  assert.deepEqual((await post('/_models/values', { id, col: 'store_id', spec: {} }, MATE)).json.rows, [['S3', 0]]);
  assert.deepEqual((await post('/_models/rows', { id, spec: { fact: 'targets' } }, MATE)).json.rows.length, 2);
  assert.deepEqual((await post('/_models/rows', { id, spec: {} }, MATE)).json.rows, []);
  // Top N and a comparison through the real path
  const top = await q({ dims: [{ col: 'store_id' }], measures: [S], filters: [{ col: 'store_id', op: 'top', n: 2, by: G2 }] }); assert.deepEqual(top.json.rows, [['S1', 300]], 'top 2 by target: S1 and S3');
  const ly = await q({ dims: [MONTH], measures: [Object.assign({ cmp: { to: 'ly', show: 'value' } }, S), G2], filters: [{ col: 'day', level: 'year', op: 'in', values: ['2026-01-01'] }] });
  assert.equal(ly.status, 200, ly.text); assert.deepEqual(ly.json.rows, [['2026-01-01', 80, 300], ['2026-02-01', 40, 210], ['2026-03-01', null, 120]]);
  // Explain and «Worth a look»
  const x = await post('/_models/explain', { id, spec: { dims: [MONTH], measures: [G2], filters: [] }, measure: 0, by: MONTH, this: '2026-02-01', base: '2026-01-01' }); assert.equal(x.status, 200, x.text);
  assert.deepEqual([x.json.this.measure, x.json.base.measure], [210, 300]); assert.match(x.json.note, /Not checked, because a table of this measure does not have it: Channel\./);
  assert.ok(x.json.dims.some((d) => /Region/.test(d.label)) && !x.json.dims.some((d) => d.label === 'Channel'));
  assert.equal((await post('/_models/spots', { id }, MATE)).status, 200);
  // A builder sees names of tables, not where they come from
  const g = (await call('/_models/get?id=' + id, { as: MATE })).json.model; assert.deepEqual(g.tables.map((t) => [t.label, !!t.fact]), [['Sales', false], ['Stores', false], ['Targets', true]]); assert.ok(!g.facts && !g.warnings && !/month_start|"shop"/.test(JSON.stringify(g)));
  // A formula over rows of two tables is refused when it is saved
  const f = await post('/_models/save', { model: Object.assign({}, m, { calcs: [{ name: 'X', expr: 'SUM([Amount] - [Targets · Target])', status: 'approved' }] }) }); assert.equal(f.status, 422); assert.match(f.json.error, /Calculated field "X": "Targets" has no field "Amount"\. One total can read one table only/);
  // Saved again without naming the tables: kept, not asked again. The table removed: its fields go with it.
  const again = await post('/_models/save', { model: Object.assign({}, m, { facts: undefined }) }); assert.equal(again.status, 200, again.text); assert.equal(again.json.model.facts[0].checked.at, m.facts[0].checked.at);
  const loose = await post('/_models/save', { model: Object.assign({}, m, { facts: tg([day]), calcs: [] }) }); assert.equal(loose.status, 200, loose.text); assert.match(loose.json.model.warnings[0], /no column matched to/);
  const n = await q({ dims: [MONTH], measures: [G2] }, MATE); assert.deepEqual(n.json.rows, []); assert.match(n.json.note, /not shown to you/);
  const t2 = await q({ dims: [{ col: 'channel' }], measures: [S], filters: [{ col: 'day', level: 'month', op: 'top', n: 1, by: G2 }] }, MATE); assert.equal(t2.status, 200, t2.text); assert.deepEqual(t2.json.rows, []); assert.match(t2.json.note, /not shown to you/, 'a Top N by figures this person may not see says so');
  // A SELECT as a further table
  const sel = await post('/_models/save', { model: Object.assign({}, m, { calcs: [], facts: [{ label: 'Goals', source: { kind: 'sql', sql: 'SELECT month_start, shop, target * 2 AS goal FROM targets' }, map: [day, shop] }] }) }); assert.equal(sel.status, 200, sel.text);
  const two = await q({ dims: [{ col: 'store_id' }], measures: [S, { col: 'goals__goal', fn: 'sum' }] }); assert.equal(two.status, 200, two.text); assert.deepEqual(two.json.rows, [['S1', 300, 840], ['S2', 90, 180], ['S3', null, 240], ['S9', 5, null]]);
  const gone = await post('/_models/save', { model: Object.assign({}, m, { facts: [], calcs: [] }) }); assert.equal(gone.status, 200, gone.text); assert.ok(!gone.json.model.facts && !gone.json.model.columns.some((y) => y.fact));
});

test('server: comparisons and Explain with monthly targets, the first table by month, many stores, weeks from Sunday', async () => {
  const src = (t) => ({ conn: 'dixi', kind: 'table', schema: 'main', table: t }), now = new Date(), D = (k, d) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + k, d)).toISOString().slice(0, 10);
  const sales = [], goals = [], plan = []; for (let k = -14; k <= 0; k++) { goals.push([D(k, 1), 'S1', 1000 + k * 10]); for (let d = 1; d <= 28 && (k < 0 || d <= now.getUTCDate()); d++) sales.push([D(k, d), 'S1', 20 + k]); }
  for (let i = 0; i < 5200; i++) sales.push([D(-6, 5), 'Z' + i, 1]);                                                                   // more stores than one page of the source holds
  for (const d of ['2026-02-01', '2026-02-08', '2026-02-15', '2026-02-22']) plan.push([d, 'S1', 5]);
  await table('till', [['day', 'STRING'], ['store_id', 'STRING'], ['amount', 'NUMBER']], sales); await table('goals', [['month_start', 'STRING'], ['shop', 'STRING'], ['target', 'NUMBER']], goals); await table('plan', [['week', 'STRING'], ['shop', 'STRING'], ['units', 'NUMBER']], plan);
  const calcs = [{ name: 'Achieved', expr: 'SUM([Amount]) / SUM([Goals · Target])', status: 'approved' }], map = [{ col: 'day', src: 'month_start' }, { col: 'store_id', src: 'shop' }];
  const save = async (model) => { const r = await post('/_models/save', { model }); assert.equal(r.status, 200, r.text); return r.json.model; }, m = await save({ name: 'Tills', source: src('till'), facts: [{ source: src('goals'), map }], calcs });
  const q = async (spec, id) => { const r = await post('/_models/query', { id: id || m.id, spec }); assert.equal(r.status, 200, r.text); return r.json; }, G1 = { col: 'goals__target', fn: 'sum' }, l3 = [{ col: 'day', op: 'rel', rel: 'l3' }], with1 = (x, to) => Object.assign({ cmp: { to, show: 'value' } }, x);
  const month = [-2, -1, 0].map((k) => D(k, 1)), done = (k) => 28 * (20 + k) / (1000 + k * 10);
  assert.deepEqual((await q({ dims: [MONTH], measures: [with1(G1, 'ly')], filters: l3 })).rows, month.map((d, i) => [d, 1000 + (i - 14) * 10]));
  assert.deepEqual((await q({ dims: [MONTH], measures: [with1(G1, 'pp')], filters: l3 })).rows, month.map((d, i) => [d, 1000 + (i - 3) * 10]));
  const all = await q({ dims: [MONTH], measures: [with1(G1, 'pp')], filters: [] }); assert.equal(all.rows.length, 15); assert.equal(all.rows[14][1], 990);
  const r = await q({ dims: [MONTH], measures: [with1({ calc: 'Achieved' }, 'pp'), with1({ calc: 'Achieved' }, 'ly')], filters: l3 });
  assert.deepEqual(r.rows.map((x) => x[1]), [done(-3), done(-2), null]); assert.deepEqual(r.rows.map((x) => x[2]), [done(-14), done(-13), null]); assert.match(r.note, /Compared up to .*one value per month/);
  for (const [x, now1, then1] of [[G1, 1000, 990], [{ calc: 'Achieved' }, null, done(-1)]]) {
    const e = await post('/_models/explain', { id: m.id, spec: { dims: [MONTH], measures: [x], filters: l3 }, measure: 0, by: MONTH, this: D(0, 1), base: D(-1, 1) }); assert.equal(e.status, 200, e.text);
    assert.equal(e.json.base.measure, then1); if (now1) assert.equal(e.json.this.measure, now1); else if (now.getUTCDate() < 28) assert.match(e.json.note, /is not over\. Whole periods are compared, not the same days, because a table of this measure has one value per month/);
  }
  const many = await q({ dims: [STORE], measures: [S, G1], order: { m: 0, dir: 'desc' }, limit: 3 }); assert.equal(many.rows.length, 3); assert.equal(many.rows[0][0], 'S1');
  const wide = await q({ dims: [STORE], measures: [S, G1] }); assert.equal(wide.rows.length, 5000); assert.equal(wide.truncated, true);
  // Goals first, sales added: the level of the first table is found on save, and a calendar behind it knows days it does not have
  const g = await save({ name: 'Goals first', source: src('goals'), joins: [{ table: 'calendar', on: [{ fact: 'month_start', dim: 'date' }] }], facts: [{ source: src('till'), map: [{ col: 'month_start', src: 'day' }, { col: 'shop', src: 'store_id' }] }] });
  assert.match(g.warnings[0], /"Goals" has one value per month in/);
  const no = async (spec, re) => { const x = await post('/_models/query', { id: g.id, spec }); assert.equal(x.status, 422, x.text); assert.match(x.json.error, re); }, both = [{ col: 'target', fn: 'sum' }, { col: 'till__amount', fn: 'sum' }];
  await no({ dims: [], measures: both, filters: [{ col: 'month_start', op: 'rel', rel: 'l7d' }] }, /starts or ends inside a month/); await no({ dims: [{ col: 'calendar__weekday' }], measures: [both[0]] }, /is looked up by day/);
  assert.equal((await q({ dims: [{ col: 'month_start', level: 'month' }], measures: both, filters: [{ col: 'month_start', op: 'rel', rel: 'mtd' }] }, g.id)).rows[0][1], 1000);
  const w = await save({ name: 'Weeks', source: src('till'), facts: [{ source: src('plan'), map: [{ col: 'day', src: 'week' }, { col: 'store_id', src: 'shop' }] }] }); assert.equal(w.facts[0].map[0].level, 'week'); assert.match(w.warnings.join('|'), /every "week" is a Sunday/);
});
