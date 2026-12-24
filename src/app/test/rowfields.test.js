// Fields worked out per row (IF, text and date functions): the same formula gives the same value from SQL and from JavaScript,
// is written for every kind of source, behaves like a column in a view, and never reaches a hidden column.
//
//   cd app && node --test test/rowfields.test.js
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Q = require('../query/engine.js');
const S = require('../query/sql.js');
const G = require('../query/grain.js');
const V = require('../viz/viz.js');
const W = require('../viz/view.js');

const COLS = [
  { name: 'order_date', label: 'Order date', type: 'date', role: 'dimension' },
  { name: 'delivered', label: 'Delivered date', type: 'date', role: 'dimension' },
  { name: 'channel', label: 'Channel', type: 'string', role: 'dimension' },
  { name: 'code', label: 'Store code', type: 'string', role: 'dimension' },
  { name: 'net_sales', label: 'Net sales', type: 'number', role: 'measure', agg: 'sum' },
  { name: 'cost', label: 'Cost', type: 'number', role: 'measure', agg: 'sum' },
  { name: 'member', label: 'Is member', type: 'boolean', role: 'dimension' },
  { name: 'salary', label: 'Salary', type: 'number', role: 'measure', hidden: true },
];
const MODEL = { id: 'm1', name: 'Sales', source: { conn: 'dixi', kind: 'table', schema: 'main', table: 'sales' }, columns: COLS, fields: COLS.filter((c) => !c.hidden),
  calcs: [{ name: 'Order size', expr: 'IF [Net sales] >= 500 THEN "Large" ELSEIF [Net sales] >= 100 THEN "Medium" ELSE "Small" END', status: 'approved' },
    { name: 'Online sales', expr: 'SUM(IF [Channel] = "Online" THEN [Net sales] ELSE 0 END)', status: 'approved' }] };
const PUB = { id: MODEL.id, name: MODEL.name, fields: MODEL.fields, calcs: MODEL.calcs };
const TODAY = new Date('2026-06-15T00:00:00Z');
const ROWS = [];
for (let i = 0; i < 240; i++) {
  const d = new Date(Date.UTC(2025, 0, 1 + i * 2));
  ROWS.push({
    order_date: i % 41 === 0 ? null : d.toISOString().slice(0, 10) + (i % 2 ? `T${String(i % 24).padStart(2, '0')}:30:00` : ''),
    delivered: i % 7 === 0 ? null : new Date(d.getTime() + (i % 9) * 86400000).toISOString().slice(0, 10),
    channel: [null, 'Online', 'In store', "O'Brien \"x\"", '  Đà Nẵng '][i % 5],
    code: 'S' + String(i % 30).padStart(3, '0') + (i % 2 ? '-A' : ''),
    net_sales: i % 11 === 0 ? null : (i * 37) % 900 - 20 + (i % 4) / 4,
    cost: i % 13 === 0 ? 0 : (i * 11) % 300,
    member: i % 6 === 0 ? null : i % 2, salary: 1000 + i, id: i,
  });
}
function sqlite() {
  const { DatabaseSync } = require('node:sqlite');
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE "sales" (order_date TEXT, delivered TEXT, channel TEXT, code TEXT, net_sales REAL, cost INTEGER, member INTEGER, salary REAL, id INTEGER)');
  const ins = db.prepare('INSERT INTO "sales" VALUES (?,?,?,?,?,?,?,?,?)');
  ROWS.forEach((r) => ins.run(r.order_date, r.delivered, r.channel, r.code, r.net_sales, r.cost, r.member, r.salary, r.id));
  return db;
}
const near = (a, b) => (typeof a === 'number' && typeof b === 'number' ? Math.abs(a - b) < 1e-6 * Math.max(1, Math.abs(a)) : a === b);
const parse = (x, m = MODEL, locals) => Q.parse(x, S.resolver(m, locals), { rows: true });

const FORMULAS = [
  'IF [Net sales] >= 500 THEN "Large" ELSEIF [Net sales] >= 100 THEN "Medium" ELSE "Small" END', 'IF [Net sales] > 100 THEN [Cost] END',
  'IF NOT [Net sales] > 100 THEN "low" ELSE "high or empty" END', 'IF [Channel] = "Online" AND [Net sales] > 50 OR [Cost] = 0 THEN 1 ELSE 0 END',
  'IF ([Channel] = "Online" OR [Channel] = "In store") AND NOT ISNULL([Net sales]) THEN "known" ELSE "unknown" END', '[Channel] IN ("Online", "In store")', '[Channel] NOT IN ("Online")',
  '[Cost] IN (0, 11, -5)', 'ISNULL([Channel])', 'IFNULL([Channel], "none")', 'IFNULL([Net sales], 0) - [Cost]', '[Net sales] / [Cost]', '[Cost] / 7', '-[Net sales] * 2 + 1',
  'ABS([Net sales])', 'ROUND([Net sales] / 3, 2)', 'ROUND([Net sales])', 'FLOOR([Net sales] / 10)', 'CEILING([Net sales] / 10)', 'FLOOR(-[Cost] / 7)',
  'LEFT([Store code], 2)', 'RIGHT([Store code], 2)', 'RIGHT([Store code], 50)', 'LENGTH([Channel])', 'UPPER([Store code])', 'LOWER([Store code])', 'TRIM([Channel])', 'CONTAINS([Channel], "in")',
  'CONTAINS([Channel], "O\'B")', 'STARTSWITH([Store code], "S00")', 'REPLACE([Store code], "-A", "")', 'REPLACE([Store code], "S0", "Store ")', 'CONCAT([Store code], " / ", [Channel])', '[Channel] = "O\'Brien ""x"""',
  'YEAR([Order date])', 'QUARTER([Order date])', 'MONTH([Order date])', 'DAY([Order date])', 'WEEKDAY([Order date])', 'HOUR([Order date])',
  'DATEDIFF("day", [Order date], [Delivered date])', 'DATEDIFF("month", [Order date], TODAY())', 'DATEDIFF("year", [Order date], TODAY())', 'DATEADD("day", 30, [Order date])', 'DATEADD("week", -2, [Order date])',
  'DATEADD("month", 1, [Order date])', 'DATEADD("month", -1, [Order date])', 'DATEADD("quarter", 1, [Order date])', 'DATEADD("year", -1, [Order date])', '[Order date] >= DATE("2025-06-30")', '[Order date] = [Delivered date]',
  'IF [Order date] < DATEADD("day", -90, TODAY()) THEN "old" ELSE "recent" END', '[Is member]', 'IF [Is member] THEN "member" ELSE "guest" END', '[Is member] = TRUE', 'NOT [Is member]', 'IFNULL([Is member], FALSE)',
  'IF [Cost] > 100 THEN [Is member] ELSE FALSE END', 'IF [Order size] = "Large" THEN [Net sales] * 0.1 ELSE 0 END', "IF [Channel] = 'Online' THEN DATE(\"2026-01-31\") ELSE [Order date] END",
];

test('one formula, one value: every function gives the same from SQLite and from JavaScript, row by row', () => {
  const db = sqlite();
  for (const x of FORMULAS) {
    const ast = parse(x);
    assert.equal(Q.info(ast).level, 'row', x);
    const spec = { calcs: [{ name: 'F', expr: x }, { name: 'Id', expr: '[Cost] * 0 + 1' }], dims: [{ col: 'F' }, { col: 'code' }, { col: 'order_date' }, { col: 'delivered' }, { col: 'channel' }], measures: [{ fn: 'count' }, { col: 'net_sales', fn: 'sum' }] };
    const key = (r) => JSON.stringify([r.code, r.order_date, r.delivered, r.channel]);
    const sql = S.compileView('dixi', {}, MODEL, spec, { scope: null, today: TODAY }).sql;
    let got; try { got = db.prepare(sql).all(); } catch (e) { assert.fail(`${x}\n${e.message}\n${sql}`); }
    const want = new Map(); ROWS.forEach((r) => { const k = key(r); if (!want.has(k)) want.set(k, []); want.get(k).push(Q.rowValue(ast, r, TODAY)); });
    assert.equal(got.reduce((s, r) => s + r.m0, 0), ROWS.length, x);
    for (const r of got) {
      const vals = want.get(JSON.stringify([r.d1, r.d2, r.d3, r.d4]));
      assert.ok(vals.some((v) => near(v, r.d0)), `${x}: SQL ${JSON.stringify(r.d0)}, JavaScript ${JSON.stringify(vals)} for ${JSON.stringify(r)}`);
    }
    // Text → tree → text → the same tree: what travels between a view, a dashboard and a report.
    assert.deepEqual(Q.unparse(parse(Q.unparse(ast))), Q.unparse(ast), x);
    assert.equal(Q.idOf(parse(Q.unparse(ast))), Q.idOf(ast));
  }
});

test('Data entry tables: upper and lower case work beyond A–Z', async () => {
  const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), { DatabaseSync } = require('node:sqlite');
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dixi-case-')), 'd.sqlite'), db = new DatabaseSync(f);
  db.exec("CREATE TABLE t (city TEXT); INSERT INTO t VALUES ('Đà Nẵng'), ('HÀ NỘI'), (NULL)"); db.close();
  const { runQuery } = await import('../datasources/dixi-connect.mjs');
  const m = { source: { kind: 'table', schema: 'main', table: 't' }, columns: [{ name: 'city', label: 'City', type: 'string', role: 'dimension' }], calcs: [{ name: 'Up', expr: 'UPPER([City])', status: 'approved' }] };
  const ask = async (spec) => (await runQuery({ type: 'dixi', config: { path: f }, secret: {} }, { sql: S.compileView('dixi', {}, m, Object.assign({ measures: [{ fn: 'count' }] }, spec), { scope: null }).sql })).rows.map((r) => Object.values(r)[0]);
  assert.deepEqual((await ask({ dims: [{ col: 'Up' }] })).sort(), ['HÀ NỘI', 'ĐÀ NẴNG', null].sort());
  assert.deepEqual(await ask({ dims: [{ col: 'city' }], filters: [{ col: 'City', op: 'contains', value: 'hà nội' }] }), ['HÀ NỘI']);
});

test('a wrong formula is refused in words', () => {
  for (const [x, re] of [
    ['[Net sales] / SUM([Net sales])', /mixes single rows with totals.*Percent of total/], ['IF [Net sales] > 1 THEN "a" ELSE 2 END', /same type.*text and a number/], ['IF [Net sales] THEN 1 END', /condition of IF requires TRUE or FALSE/],
    ['[Order date] >= "2026-01-01"', /DATE\("2026-01-31"\)/], ['[Channel] > "A"', /only with = and <>/], ['[Channel] + "x"', /CONCAT/], ['[Order date] - 1', /DATEDIFF or DATEADD/], ['SUM([Channel])', /requires a numeric field/],
    ['SUM(IF [Cost] > 1 THEN "a" END)', /requires a number, and this gives text/], ['SUM(SUM([Cost]) + 1)', /cannot contain another aggregation/], ['IF [Cost] > 1 THEN 2', /Missing END/], ['CASE WHEN', /Use IF/],
    ['DATE("2026-02-30")', /requires a day/], ['LEFT([Channel], 0)', /between 1 and 4000/], ['LEFT([Channel], [Cost])', /written as a constant/], ['DATEADD("fortnight", 1, [Order date])', /starts with the unit/], ['CONTAINS([Channel], [Store code])', /text constant/],
    ['"always"', /at least one \[Field\]/], ['[Channel] IN ([Store code])', /only constants/], ['"open', /Text is not closed/], ['IF SUM([Cost]) > 1 THEN "a" ELSE "b" END', /must give a number/], ['HOUR(TODAY())', /date field with a time/],
    ['[Salary] > 1000', /No field \[Salary\]/], ['SUM(IF [Salary] > 1000 THEN 1 ELSE 0 END)', /No field \[Salary\]/], ['IF [Cost] > 1; DROP TABLE sales', /Unexpected/],
  ]) assert.throws(() => parse(x), re, x);
  assert.throws(() => parse('IF [Cost] = 1 THEN 1 ' + 'ELSEIF [Cost] = 2 THEN 2 '.repeat(60) + 'END'), /at most 60/);
  // Where only totals make sense (certified metrics, a report's own numbers) nothing changes.
  assert.throws(() => Q.parse('[Net sales]', S.resolver(MODEL)), /Wrap \[Net sales\]/);
  assert.throws(() => Q.parse('SUM(IF [Cost] > 1 THEN 1 ELSE 0 END)', S.resolver(MODEL)), /requires a \[Field\]/);
  assert.throws(() => Q.parse('[Online sales] * 2', S.resolver(MODEL)), /only in models and Explore/);
  assert.equal(Q.info(parse('IF SUM([Cost]) > 0 THEN SUM([Net sales]) / SUM([Cost]) ELSE 0 END')).level, 'agg');
});

test('a field worked out per row behaves like a column: group, filter, Top N, values, aggregate, rows', () => {
  const db = sqlite(), all = (sql) => db.prepare(sql).all().map((r) => Object.values(r));
  const opts = { scope: null, today: TODAY }, size = (v) => (v !== null && v >= 500 ? 'Large' : v !== null && v >= 100 ? 'Medium' : 'Small');
  const rows = all(S.compileView('dixi', {}, MODEL, { dims: [{ col: 'Order size' }], measures: [{ fn: 'count' }, { calc: 'Online sales' }] }, opts).sql);
  for (const s of ['Large', 'Medium', 'Small']) {
    const mine = ROWS.filter((r) => size(r.net_sales) === s), r = rows.find((x) => x[0] === s);
    assert.equal(r[1], mine.length); assert.ok(near(r[2], mine.filter((x) => x.channel === 'Online').reduce((a, x) => a + (x.net_sales || 0), 0)), s);
  }
  const days = [{ name: 'Delivery days', expr: 'DATEDIFF("day", [Order date], [Delivered date])' }, { name: 'Year', expr: 'YEAR([Order date])' }];
  const q = all(S.compileView('dixi', {}, MODEL, { calcs: days, dims: [{ col: 'year' }], measures: [{ col: 'Delivery days', fn: 'avg' }], filters: [{ col: 'Order size', op: 'in', values: ['Large', 'Medium'] }, { col: 'Delivery days', op: 'gte', value: 2 }] }, opts).sql);
  const want = ROWS.filter((r) => size(r.net_sales) !== 'Small' && r.order_date && r.delivered).map((r) => [Number(r.order_date.slice(0, 4)), (Date.parse(r.delivered) - Date.parse(r.order_date.slice(0, 10))) / 86400000]).filter((x) => x[1] >= 2 && x[0] === 2025);
  assert.ok(near(q.find((x) => x[0] === 2025)[1], want.reduce((a, x) => a + x[1], 0) / want.length));
  assert.equal(all(S.compileValues('dixi', {}, MODEL, 'Order size', undefined, opts).sql).length, 3);
  const cr = S.compileRows('dixi', {}, MODEL, { filters: [{ col: 'Order size', op: 'in', values: ['Large'] }] }, opts);
  assert.equal(cr.cols.at(-1).label, 'Order size'); assert.ok(all(cr.sql).every((r) => r.at(-1) === 'Large')); assert.doesNotMatch(cr.sql, /salary/);
  assert.throws(() => S.compileView('dixi', {}, MODEL, { measures: [{ calc: 'Order size' }] }, opts), /calculated for each row/);
  // Row-level security stays first in the WHERE; a required date filter is not satisfied by a field made from the date.
  const secured = Object.assign({}, MODEL, { rls: { column: 'channel' }, dateFilter: 'order_date' });
  assert.throws(() => S.compileView('dixi', {}, secured, { calcs: days, dims: [{ col: 'Year' }], measures: [{ fn: 'count' }], filters: [{ col: 'Year', op: 'gte', value: 2026 }] }, { scope: ['Online'], today: TODAY }), /needs a filter on "Order date"/);
  assert.match(S.compileView('dixi', {}, secured, { dims: [{ col: 'Order size' }], measures: [{ fn: 'count' }], filters: [{ col: 'order_date', op: 'rel', rel: 'l12' }] }, { scope: ['Online'], today: TODAY }).sql, /WHERE "channel" IN \('Online'\) AND/);
});

test('every source: its own spelling, constants escaped, the clock written in', () => {
  const x = 'IF CONTAINS([Channel], "a\'b\\") AND [Order date] >= DATEADD("month", -1, TODAY()) THEN CONCAT(LEFT([Store code], 2), "-", RIGHT([Store code], 1)) ELSE "other" END';
  const more = 'WEEKDAY([Order date]) * 100 + HOUR([Order date]) + LENGTH([Channel]) + DATEDIFF("day", [Order date], [Delivered date]) + ROUND([Net sales] / [Cost], 1) + CEILING([Cost])';
  const out = {};
  for (const t of ['postgres', 'mysql', 'sqlserver', 'snowflake', 'databricks', 'bigquery', 'dixi']) {
    const m = Object.assign({}, MODEL, { source: { kind: 'table', schema: t === 'databricks' ? 'c.s' : 's', table: 'sales' } });
    out[t] = S.compileView(t, { projectId: 'p' }, m, { calcs: [{ name: 'A', expr: x }, { name: 'B', expr: more }, { name: 'C', expr: '[Is member]' }], dims: [{ col: 'A' }, { col: 'C' }], measures: [{ col: 'B', fn: 'max' }] }, { scope: null, today: TODAY }).sql;
    assert.match(out[t], /2026-06-15/, t); assert.doesNotMatch(out[t], /undefined|\[object|NaN/, t); assert.match(out[t], /NULLIF\(/, t);
  }
  assert.match(out.postgres, /STRPOS\(.*'a''b\\'\) > 0/); assert.match(out.postgres, /INTERVAL '-1 month'/); assert.match(out.postgres, /ISODOW/); assert.match(out.postgres, /AS NUMERIC\), 1\)/); assert.match(out.postgres, /"member" = TRUE/);
  assert.match(out.mysql, /LOCATE\('a\\'b\\\\', /); assert.match(out.mysql, /CONCAT\(LEFT/); assert.match(out.mysql, /`member` = 1/);
  assert.match(out.sqlserver, /CHARINDEX\(N'a''b\\', /); assert.match(out.sqlserver, /DATEDIFF\(day, '19000101'/); assert.match(out.sqlserver, /LEN\(\[channel\] \+ N'\.'\) - 1/);
  assert.match(out.databricks, /ADD_MONTHS\(/); assert.match(out.bigquery, /DATE_ADD\(.*INTERVAL -1 MONTH\)/); assert.match(out.bigquery, /DATE_DIFF\(/); assert.match(out.snowflake, /DAYOFWEEKISO\(/);
  // A report keeps «today» as a placeholder, filled with the day of the period being built.
  assert.match(S.compileView('postgres', {}, MODEL, { calcs: [{ name: 'A', expr: '[Order date] = TODAY()' }], dims: [{ col: 'A' }], measures: [{ fn: 'count' }] }, { scope: null, relPh: true }).sql, /CAST\('\{\{run_date\}\}' AS DATE\)/);
});

test('in a view, a dashboard and a report: the field groups, sums and filters the other charts, with the same numbers', () => {
  const state = W.norm({ sh: { cols: [{ id: 'a', f: 'l:Speed' }], rows: [{ id: 'b', f: 'l:Margin value', agg: 'sum' }, { id: 'c', f: 'k:Online sales', calc: 'run' }], color: [{ id: 'd', f: 'k:Order size' }] },
    locals: [{ name: 'Speed', expr: 'IF [Days] <= 2 THEN "fast" ELSE "slow" END' }, { name: 'Days', expr: 'DATEDIFF("day", [Order date], [Delivered date])' }, { name: 'Margin value', expr: '[Net sales] - [Cost]' }] });
  const F = W.fields(PUB, state);
  assert.deepEqual([F['l:Speed'].role, F['l:Days'].role, F['l:Margin value'].role, F['k:Order size'].role, F['k:Online sales'].role], ['d', 'm', 'm', 'd', 'm']);
  assert.ok(F['k:Order size'].row && F['k:Order size'].col === 'Order size' && !F['k:Online sales'].row);
  // Another chart has its own «Speed», meaning something else.
  const other = W.norm({ sh: { rows: [{ id: 'x', f: 'l:Speed' }], cols: [{ id: 'y', f: 'c:net_sales', agg: 'sum' }, { id: 'z', f: 'l:Speed', agg: 'countd' }] }, locals: [{ name: 'Speed', expr: 'IF [Cost] > 100 THEN "costly" ELSE "cheap" END' }] });
  const F2 = W.fields(PUB, other), P1 = W.plans(F, state), P2 = W.plans(F2, other);
  const db = sqlite(), g = G.design(PUB, [P1.plan.spec, P2.plan.spec]), src = G.sourceSpec(g);
  const c = S.compileView('dixi', {}, MODEL, src.spec, { scope: null, grain: true, names: src.names, today: TODAY }), data = db.prepare(c.sql).all();
  const answer = (P) => G.runJs(data, g.rewrite(P.plan.spec), TODAY), direct = (P) => db.prepare(S.compileView('dixi', {}, MODEL, P.plan.spec, { scope: null, today: TODAY }).sql).all().map((r) => Object.values(r));
  const same = (P, what) => { const a = answer(P), n = P.plan.spec.dims.length, m = new Map(a.map((r) => [JSON.stringify(r.slice(0, n)), r])), b = direct(P); assert.equal(a.length, b.length, what); b.forEach((r) => { const x = m.get(JSON.stringify(r.slice(0, n))); r.forEach((v, i) => assert.ok(near(v, x[i]) || (v === null && x[i] === null), `${what}: ${JSON.stringify(r)} vs ${JSON.stringify(x)}`)); }); };
  same(P1, 'first chart'); same(P2, 'second chart');
  // Click «fast» in the first chart: the second one filters on that field, although its own «Speed» is another formula.
  const xf = [{ col: 'Speed', op: 'in', values: ['fast'], def: W.defOf(F, F['l:Speed']) }], P3 = W.plans(F2, other, xf);
  same(P3, 'cross-filtered');
  const fast = ROWS.filter((r) => r.order_date && r.delivered && (Date.parse(r.delivered) - Date.parse(r.order_date.slice(0, 10))) / 86400000 <= 2);
  assert.ok(near(answer(P3).reduce((s, r) => s + r[1], 0), fast.reduce((s, r) => s + (r.net_sales || 0), 0)));
  assert.equal(V.render(W.vm(F, state, W.answer(F, state, P1, answer(P1), null).groups, 800, 400)).type, 'v');
});
