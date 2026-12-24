// The query compiler (app/query/) and the data renderer (app/viz/): one question → the same numbers from SQL and
// from JavaScript, names only from the model, hidden columns and row-level security enforced, every dialect quoted.
//
//   cd app && node --test test/query.test.js
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Q = require('../query/engine.js');
const S = require('../query/sql.js');
const V = require('../viz/viz.js');

// ── a model and its rows ────────────────────────────────────────────────────────────────────────
const MODEL = {
  id: 'm1', name: 'Sales', source: { conn: 'dixi', kind: 'table', schema: 'main', table: 'sales' },
  columns: [
    { name: 'order_date', label: 'Order date', type: 'date', role: 'dimension' },
    { name: 'region', label: 'Region', type: 'string', role: 'dimension' },
    { name: 'store', label: 'Store', type: 'string', role: 'dimension' },
    { name: 'channel', label: 'Channel', type: 'string', role: 'dimension' },
    { name: 'net_sales', label: 'Net sales', type: 'number', role: 'measure', agg: 'sum' },
    { name: 'gross_profit', label: 'Gross profit', type: 'number', role: 'measure', agg: 'sum' },
    { name: 'shrinkage', label: 'Shrinkage', type: 'number', role: 'measure', agg: 'sum' },
    { name: 'customer_phone', label: 'Customer phone', type: 'string', role: 'dimension', hidden: true },
  ],
  calcs: [
    { name: 'Gross margin %', expr: 'SUM([Gross profit]) / SUM([Net sales])', status: 'approved' },
    { name: 'Shrinkage %', expr: 'SUM([Shrinkage]) / SUM([Net sales])', status: 'approved' },
    { name: 'Proposed thing', expr: 'SUM([Net sales]) * 2', status: 'proposed' },
  ],
  rls: { column: 'region' },
};
let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647, (seed - 1) / 2147483646);
const ROWS = [];
for (let i = 0; i < 1500; i++) {
  const y = 2025 + (i % 2), m = 1 + (i % 12), d = 1 + (i % 27);
  ROWS.push({
    order_date: `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`,
    region: ['North', 'South', "O'Brien Hill", 'East'][i % 4],
    store: 'S' + (i % 9),
    channel: i % 5 === 0 ? null : ['In store', 'Online'][i % 2],
    net_sales: i % 37 === 0 ? null : Math.round(rnd() * 1000 * 100) / 100,
    gross_profit: Math.round(rnd() * 300),
    shrinkage: i % 3 ? Math.round(rnd() * 40) : 0,
    customer_phone: '0900' + i,
  });
}
function sqlite() {
  const { DatabaseSync } = require('node:sqlite');
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE "sales" (order_date TEXT, region TEXT, store TEXT, channel TEXT, net_sales REAL, gross_profit REAL, shrinkage REAL, customer_phone TEXT)');
  const ins = db.prepare('INSERT INTO "sales" VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
  db.exec('BEGIN'); ROWS.forEach((r) => ins.run(r.order_date, r.region, r.store, r.channel, r.net_sales, r.gross_profit, r.shrinkage, r.customer_phone)); db.exec('COMMIT');
  return db;
}
const TODAY = new Date(Date.UTC(2026, 5, 15));   // 15 Jun 2026
/** Run one spec both ways and compare: groups, then every number. */
function parity(db, spec, opts) {
  const c = S.compileView('dixi', {}, MODEL, spec, Object.assign({ today: TODAY }, opts));
  const sqlRows = db.prepare(c.sql).all().map((r) => Object.values(r)).slice(0, c.max);
  // The JS engine reads columns by NAME and formulas as trees: translate the spec the way the server does.
  const res = S.resolver(MODEL, spec.calcs);
  const nm = (n) => MODEL.columns.find((x) => x.name.toLowerCase() === String(n).toLowerCase() || (x.label || '').toLowerCase() === String(n).toLowerCase()).name;
  const js = Q.run(ROWS.filter((r) => !opts || opts.scope == null || opts.scope.includes(r.region)), {
    dims: (spec.dims || []).map((d) => ({ col: nm(d.col), level: d.level })),
    measures: (spec.measures || []).map((m) => m.calc ? { ast: res(m.calc).ast } : m.expr ? { ast: Q.parse(m.expr, res) } : { col: m.col ? nm(m.col) : '', fn: m.fn }),
    filters: (spec.filters || []).map((f) => Object.assign({}, f, { col: nm(f.col) })),
  }, { today: TODAY }).rows;
  const key = (r) => JSON.stringify(r.slice(0, (spec.dims || []).length));
  const a = new Map(sqlRows.map((r) => [key(r), r])), b = new Map(js.map((r) => [key(r), r]));
  assert.equal(a.size, b.size, `group count differs for ${JSON.stringify(spec)}\nSQL: ${c.sql}`);
  for (const [k, r] of a) {
    const j = b.get(k);
    assert.ok(j, `group ${k} missing in JS for ${JSON.stringify(spec)}`);
    r.forEach((v, i) => {
      if (typeof v === 'number' || typeof j[i] === 'number') assert.ok(Math.abs(Number(v) - Number(j[i])) < 1e-6 * Math.max(1, Math.abs(Number(v))), `value ${i} of ${k}: SQL ${v} vs JS ${j[i]} — ${c.sql}`);
      else assert.equal(v === undefined ? null : v, j[i] === undefined ? null : j[i], `value ${i} of ${k}`);
    });
  }
  return { sql: c.sql, n: a.size };
}

test('formula language: parses, explains mistakes in words, and never yields free SQL', () => {
  const res = S.resolver(MODEL);
  const ast = Q.parse('ROUND(SUM([Gross profit]) / SUM([Net sales]) * 100, 1) - [Shrinkage %]', res);
  assert.deepEqual(Q.columnsOf(ast).sort(), ['gross_profit', 'net_sales', 'shrinkage']);
  assert.match(S.compileView('postgres', {}, MODEL, { measures: [{ expr: 'ROUND(SUM([Gross profit]) / SUM([Net sales]) * 100, 1) - [Shrinkage %]' }] }).sql, /NULLIF\(SUM\("net_sales"\), 0\)/);
  const bad = [
    ['SUM([Region])', /requires a numeric field\. Use COUNTD\(\[Region\]\)/],
    ['[Net sales] * 2', /Wrap \[Net sales\] in an aggregation/],
    ['SUM([Customer phone])', /No field \[Customer phone\]/],              // hidden column: not even its name resolves
    ['SUM([Net sales]); DROP TABLE x', /Unexpected/],
    ["SUM([Net sales]) + 'a'", /CONCAT/],
    ['SLEEP(5)', /Unknown function/],
    ['SUM([Proposed thing])', /No field/],                                // proposals are not usable until approved
    ['SUM([Gross margin %])', /already aggregated/],
    ['(SUM([Net sales])', /Missing "\)"/],
  ];
  for (const [src, re] of bad) assert.throws(() => Q.parse(src, res), re, src);
  // A calculated field that refers to itself is refused, not looped on.
  const loop = Object.assign({}, MODEL, { calcs: [{ name: 'A', expr: '[B] + 1', status: 'approved' }, { name: 'B', expr: '[A] * 2', status: 'approved' }] });
  assert.throws(() => Q.parse('[A]', S.resolver(loop)), /refers to itself/);
});

test('SQL and JavaScript give the same numbers (levels, aggregations, formulas, filters)', () => {
  const db = sqlite();
  const M = [{ col: 'Net sales', fn: 'sum' }, { col: 'Net sales', fn: 'avg' }, { col: 'Net sales', fn: 'min' }, { col: 'Net sales', fn: 'max' },
    { col: 'Channel', fn: 'count' }, { col: 'Store', fn: 'countd' }, { fn: 'count' }, { calc: 'Gross margin %' }, { expr: 'SUM([Shrinkage]) / SUM([Net sales]) * 100 - 1' }];
  const specs = [
    { dims: [{ col: 'Region' }], measures: M },
    { dims: [{ col: 'Order date', level: 'month' }, { col: 'Channel' }], measures: M },
    { dims: [{ col: 'Order date', level: 'quarter' }], measures: M },
    { dims: [{ col: 'order_date', level: 'year' }, { col: 'region' }], measures: M },
    { dims: [{ col: 'Order date', level: 'day' }], measures: [{ col: 'Net sales', fn: 'sum' }], filters: [{ col: 'Region', op: 'in', values: ["O'Brien Hill"] }] },
    { dims: [{ col: 'Store' }], measures: M, filters: [{ col: 'Channel', op: 'notin', values: ['Online'] }, { col: 'Net sales', op: 'gte', value: 200 }] },
    { dims: [{ col: 'Region' }], measures: M, filters: [{ col: 'Order date', op: 'rel', rel: 'l3' }] },
    { dims: [{ col: 'Channel' }], measures: M, filters: [{ col: 'Order date', op: 'rel', rel: 'ly' }, { col: 'Store', op: 'contains', value: 's1' }] },
    { dims: [{ col: 'Order date', level: 'month' }], measures: M, filters: [{ col: 'Order date', level: 'quarter', op: 'in', values: ['2025-04-01', '2026-01-01'] }] },
    { dims: [], measures: M },
    { dims: [{ col: 'Region' }], measures: M, filters: [{ col: 'Channel', op: 'isnull' }] },
  ];
  for (const s of specs) assert.ok(parity(db, s).n >= 1, JSON.stringify(s));
  // Row-level security narrows the rows the same way on both sides; an empty scope means no rows at all.
  assert.equal(parity(db, { dims: [{ col: 'Region' }], measures: M }, { scope: ['North', "O'Brien Hill"] }).n, 2);
  const none = S.compileView('dixi', {}, MODEL, { dims: [{ col: 'Region' }], measures: [{ fn: 'count' }] }, { scope: [] });
  assert.match(none.sql, /WHERE 1 = 0/);
  assert.equal(db.prepare(none.sql).all().length, 0);
});

test('names come only from the model: hidden columns, unknown names and bad levels are refused', () => {
  const v = (spec) => () => S.compileView('postgres', {}, MODEL, Object.assign({ measures: [{ fn: 'count' }] }, spec));
  assert.throws(v({ dims: [{ col: 'customer_phone' }] }), /No field/);
  assert.throws(v({ dims: [{ col: 'Region' }], filters: [{ col: 'Customer phone', op: 'in', values: ['1'] }] }), /No field/);
  assert.throws(v({ dims: [{ col: 'region"; DROP TABLE sales; --' }] }), /No field/);
  assert.throws(v({ dims: [{ col: 'Region', level: 'month' }] }), /not a date/);
  assert.throws(v({ dims: [{ col: 'Order date', level: 'week; --' }] }), /Unknown date level/);
  assert.throws(v({ measures: [{ col: 'Region', fn: 'sum' }] }), /not a number/);
  assert.throws(v({ measures: [{ calc: 'Proposed thing' }] }), /No calculated field/);
  assert.throws(v({ dims: [{ col: 'Region' }], filters: [{ col: 'Region', op: 'regex', value: 'x' }] }), /Unknown filter/);
  // Rows behind a view never include a hidden column.
  const r = S.compileRows('postgres', {}, MODEL, { filters: [{ col: 'Region', op: 'in', values: ['North'] }] });
  assert.doesNotMatch(r.sql, /customer_phone/);
  assert.match(r.sql, /LIMIT 1001$/);
  // A model that requires a date filter refuses a question without one, and accepts it with one.
  const big = Object.assign({}, MODEL, { dateFilter: 'order_date' });
  assert.throws(() => S.compileView('postgres', {}, big, { dims: [{ col: 'Region' }], measures: [{ fn: 'count' }] }), /needs a filter on "Order date"/);
  assert.ok(S.compileView('postgres', {}, big, { dims: [{ col: 'Region' }], measures: [{ fn: 'count' }], filters: [{ col: 'Order date', op: 'rel', rel: 'l12' }] }, { today: TODAY }).sql);
});

test('every dialect: quoting, date levels, division and row limits', () => {
  const spec = { dims: [{ col: 'Order date', level: 'quarter' }, { col: 'Region' }], measures: [{ col: 'Net sales', fn: 'avg' }, { calc: 'Gross margin %' }],
    filters: [{ col: 'Region', op: 'in', values: ["O'Brien Hill", 'a\\b'] }], having: [{ m: 0, min: 10 }], order: { m: 0, dir: 'desc' }, limit: 10 };
  const k = { projectId: 'proj' };
  const out = {};
  for (const t of ['postgres', 'mysql', 'sqlserver', 'snowflake', 'databricks', 'bigquery', 'dixi']) {
    const m = Object.assign({}, MODEL, { source: { kind: 'table', schema: t === 'databricks' ? 'cat.sch' : 'sch', table: 'sales' } });
    out[t] = S.compileView(t, k, m, spec).sql;
    assert.match(out[t], /NULLIF\(/, t);
    assert.match(out[t], /HAVING .* >= 10/, t);
  }
  assert.match(out.postgres, /'O''Brien Hill'/); assert.match(out.postgres, /date_trunc\('quarter'/); assert.match(out.postgres, /LIMIT 10$/);
  assert.match(out.mysql, /'O\\'Brien Hill'/); assert.match(out.mysql, /'a\\\\b'/); assert.match(out.mysql, /QUARTER\(/);
  assert.match(out.sqlserver, /^SELECT TOP 10 /); assert.match(out.sqlserver, /N'O''Brien Hill'/); assert.match(out.sqlserver, /AVG\(CAST\(\[net_sales\] AS FLOAT\)\)/);
  assert.match(out.databricks, /`cat`\.`sch`\.`sales`/); assert.match(out.bigquery, /`proj`\.`sch`\.`sales`/); assert.match(out.bigquery, /DATE_TRUNC\(DATE\(`order_date`\), QUARTER\)/);
  assert.match(out.snowflake, /DATE_TRUNC\('QUARTER'/);
  // A model defined by SQL is used as a sub-query; its trailing semicolon is dropped.
  const sm = Object.assign({}, MODEL, { source: { kind: 'sql', sql: 'SELECT * FROM sales WHERE 1=1;' } });
  assert.match(S.compileView('postgres', {}, sm, { dims: [{ col: 'Region' }], measures: [{ fn: 'count' }] }).sql, /FROM \(SELECT \* FROM sales WHERE 1=1\) dixi_m GROUP BY/);
  // Relative dates become fixed ranges computed from today.
  assert.deepEqual(Q.relRange('l3', TODAY), ['2026-04-01', '2026-06-16']);
  assert.deepEqual(Q.relRange('ly', TODAY), ['2025-01-01', '2026-01-01']);
});

test('quick table calculations run after aggregation, per series, in category order', () => {
  const it = [{ v: 10, part: 'a', order: 2 }, { v: 5, part: 'a', order: 1 }, { v: 20, part: 'b', order: 1 }, { v: null, part: 'b', order: 2 }, { v: 15, part: 'a', order: 3 }];
  assert.deepEqual(Q.tableCalc('run', it), [15, 5, 20, 20, 30]);
  assert.deepEqual(Q.tableCalc('diff', it), [5, null, null, null, 5]);
  assert.deepEqual(Q.tableCalc('pct', it).map((x) => x === null ? null : Math.round(x * 100)), [20, 10, 40, null, 30]);
  assert.deepEqual(Q.tableCalc('rank', it), [2, 3, 1, null, 1]);
  assert.equal(Q.levelLabel('2026-07-01', 'quarter'), '2026 Q3');
  assert.equal(Q.levelOf('2026-11-30T23:00:00.000Z', 'month'), '2026-11-01');
});

test('the renderer draws every view type from real groups', () => {
  const P = (id, kind, label, extra) => Object.assign({ id, kind, label }, extra || {});
  const r = P('r', 'd', 'Region'), c = P('c', 'd', 'Channel'), d = P('d', 'd', 'Order date', { level: 'month' }), s = P('s', 'm', 'Net sales', { fmt: 'money' }), g = P('g', 'm', 'Gross margin %', { fmt: 'pct' });
  const groups = [];
  ['North', 'South'].forEach((rv, i) => ['In store', 'Online'].forEach((cv, j) => ['2026-01-01', '2026-02-01'].forEach((dv, k) => groups.push({ v: { r: rv, c: cv, d: dv }, m: { s: 100 * (i + 1) + 10 * j + k, g: 0.2 + i / 10 } }))));
  const base = { shelves: { cols: [], rows: [], color: [], size: [], label: [], tooltip: [], detail: [] }, mark: 'auto', width: 900, height: 500, analytics: [] };
  const vm = (sh, extra) => Object.assign({}, base, extra || {}, { shelves: Object.assign({}, base.shelves, sh), groups: JSON.parse(JSON.stringify(groups)) });
  let o = V.render(vm({ rows: [r, c], cols: [s] }));
  assert.equal(o.type, 'h'); assert.equal(o.marks.length, groups.length); assert.match(o.html, /<rect data-k=/);
  o = V.render(vm({ cols: [d], rows: [s], color: [c], detail: [r] }, { analytics: [{ t: 'avg' }, { t: 'trend' }] }));
  assert.equal(o.type, 'v'); assert.equal(o.label, 'Line'); assert.match(o.html, /Average/); assert.match(o.html, /polyline/); assert.match(o.legend, /Online/);
  o = V.render(vm({ cols: [s], rows: [g], color: [r] }));
  assert.equal(o.type, 'scatter');
  o = V.render(vm({ color: [r], size: [s] }, { mark: 'pie' }));
  assert.equal(o.type, 'pie'); assert.equal(o.marks.length, 2);
  o = V.render(vm({ rows: [r], cols: [c], color: [s], label: [s] }, { mark: 'square' }));
  assert.equal(o.type, 'table'); assert.equal(o.label, 'Highlight table'); assert.match(o.html, /background:rgb/);
  o = V.render(Object.assign(vm({ label: [s] }), { groups: [{ v: {}, m: { s: 1234 } }] }));
  assert.equal(o.type, 'kpi'); assert.match(o.html, /\$1\.2K/);
  // Percent of total, computed by the renderer after aggregation.
  o = V.render(vm({ rows: [r], cols: [Object.assign({}, s, { id: 's', calc: 'pct' })] }));
  assert.match(o.html, /Percent of total of Net sales/);
  // Text is escaped.
  o = V.render(Object.assign(vm({ rows: [r], cols: [s] }), { groups: [{ v: { r: '<img src=x onerror=alert(1)>' }, m: { s: 1 } }] }));
  assert.doesNotMatch(o.html, /<img/);
});

test('a value cannot leave its quotes, on any database', () => {
  const S = require('../query/sql.js');
  for (const t of ['postgres', 'mysql', 'sqlserver', 'databricks', 'bigquery', 'snowflake', 'dixi']) {
    const back = new Set(['mysql', 'databricks', 'bigquery', 'snowflake']).has(t);
    for (const v of ["\\' OR 1=1 --", "' OR 1=1 --", '\\', "\\\\' OR 1=1 --", "a'b\\"]) {
      // read the text the way the database does: it has to end at the last sign, and say the value
      const q = S.qStr(t, v), a = t === 'sqlserver' ? 2 : 1; let i = a, out = '';
      for (; i < q.length; i++) { if (back && q[i] === '\\') { out += q[++i]; continue; } if (q[i] === "'") { if (q[i + 1] === "'") { out += "'"; i++; continue; } break; } out += q[i]; }
      assert.equal(i, q.length - 1, t + ' ' + q); assert.equal(out, v, t + ' ' + q);
    }
  }
  assert.equal(S.conditionExpr('snowflake', { op: 'contains', value: '5%_^\\' }, 'x', 'string'), "LOWER(CAST(x AS VARCHAR(4000))) LIKE '%5^%^_^^\\\\%' ESCAPE '^'");
});
