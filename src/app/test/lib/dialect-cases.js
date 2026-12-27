// One small sales table and a list of questions that touch every rule a dialect can get wrong: periods, parts of dates, text beyond A–Z,
// division, averages of whole numbers, percentiles, empty values, joins without a match, totals of totals, first periods.
// The answers of SQLite (checked against JavaScript in query.test.js, rowfields.test.js, spread.test.js…) are what every other source must give.
'use strict';
const S = require('../../query/sql.js');
const TODAY = new Date(Date.UTC(2026, 5, 15));
const pad = (n) => String(n).padStart(2, '0');
const COLS = [['id', 'int'], ['order_date', 'date'], ['sold_at', 'time'], ['region', 'text'], ['city', 'text'], ['customer', 'text'], ['store', 'text'], ['qty', 'int'], ['amount', 'dec'], ['paid', 'bool']];
const ROWS = [];
for (let i = 0; i < 400; i++) {
  const d = new Date(Date.UTC(2024, 0, 29) + ((i * 53) % 880) * 86400000), day = d.toISOString().slice(0, 10);
  ROWS.push([i, i % 97 === 5 ? null : day, `${day} ${pad((i * 7) % 24)}:${pad((i * 13) % 60)}:00`, ['North', 'South', "O'Brien Hill", 'East'][i % 4], ['Đà Nẵng', 'ĐỒNG THÁP', '50%_off\\x', 'Huế', 'a'][i % 5],
    i % 11 === 3 ? null : `C${(i * 17) % 60}`, `S${i % 7}`, i % 13 === 4 ? null : (i * 31) % 19 - 3, i % 17 === 2 ? null : ((i * 7919) % 100000) / 100, i % 3 === 0]);
}
const DIM = [['store', 'text'], ['area', 'text'], ['size', 'int']], STORES = [0, 1, 2, 3, 4, 5].map((i) => [`S${i}`, i % 2 ? 'Coast' : 'Hills', 100 * i]);        // S6 has no line: its area is empty

/** DDL and INSERTs. types = { int, date, time, text, dec, bool }; lit(kind, value) → the constant; batch = lines per INSERT. */
function setup(types, lit, o = {}) {
  const q = o.q || ((s) => `"${s}"`), out = [];
  for (const [name, cols, rows] of [['sales', COLS, ROWS], ['stores', DIM, STORES]]) {
    const t = (o.prefix || '') + q(name);
    out.push(`CREATE TABLE ${t} (${cols.map(([c, k]) => `${q(c)} ${types[k]}`).join(', ')})${o.after ? o.after(name) : ''}`);
    const lines = rows.map((r) => r.map((v, i) => (v === null ? 'NULL' : lit(cols[i][1], v))).join(', '));
    for (let i = 0; i < lines.length; i += 100) out.push(o.all ? `INSERT INTO ${t} ${lines.slice(i, i + 100).map((x) => `SELECT ${x} FROM dual`).join(' UNION ALL ')}` : `INSERT INTO ${t} VALUES ${lines.slice(i, i + 100).map((x) => `(${x})`).join(', ')}`);
  }
  return out;
}
const MODEL = (schema) => ({ id: 'm', name: 'Sales', source: { conn: 'c', kind: 'table', schema, table: 'sales' }, rls: { column: 'region' },
  columns: [{ name: 'order_date', label: 'Order date', type: 'date' }, { name: 'sold_at', label: 'Sold at', type: 'date', time: true }, ...['region', 'city', 'customer', 'store'].map((n) => ({ name: n, label: n[0].toUpperCase() + n.slice(1), type: 'string' })),
    { name: 'qty', label: 'Qty', type: 'number' }, { name: 'amount', label: 'Amount', type: 'number' }, { name: 'paid', label: 'Paid', type: 'boolean' }] });
const withStores = (schema) => { const m = MODEL(schema); m.joins = [{ alias: 'st', label: 'Store', schema, table: 'stores', on: [{ fact: 'store', dim: 'store' }] }];
  m.columns = m.columns.concat([{ name: 'st__area', t: 'st', src: 'area', label: 'Area', type: 'string' }, { name: 'st__size', t: 'st', src: 'size', label: 'Size', type: 'number' }]); return m; };
const utc = (schema) => { const m = MODEL(schema); m.columns = m.columns.map((c) => (c.name === 'sold_at' ? Object.assign({ utc: true }, c) : c)); return m; };

const FNS = ['sum', 'avg', 'min', 'max', 'count', 'countd', 'median', 'p90', 'stdev'];
const F = (expr, name = 'x') => [{ name, expr }];
const cases = [];
const add = (name, spec, opts, model) => cases.push({ name, spec, opts: opts || {}, model: model || MODEL });
for (const level of ['day', 'week', 'month', 'quarter', 'year', 'hour', 'moy', 'weekday']) add('by ' + level, { dims: [{ col: 'Sold at', level }], measures: [{ fn: 'count' }, { col: 'Amount', fn: 'sum' }] });
add('a day that can be empty', { dims: [{ col: 'Order date', level: 'month' }], measures: [{ fn: 'count' }, { col: 'Order date', fn: 'min' }, { col: 'Order date', fn: 'max' }] });
for (const col of ['Amount', 'Qty']) add('every aggregation of ' + col, { dims: [{ col: 'Region' }], measures: FNS.map((fn) => ({ col, fn })) });
add('no group', { dims: [], measures: FNS.map((fn) => ({ col: 'Qty', fn })) });
add('nothing left', { dims: [], measures: [{ col: 'Amount', fn: 'sum' }, { col: 'Qty', fn: 'avg' }, { fn: 'count' }, { col: 'Amount', fn: 'median' }, { col: 'Region', fn: 'countd' }], filters: [{ col: 'Region', op: 'in', values: ['nowhere'] }] });
add('division', { dims: [{ col: 'Region' }], measures: [{ expr: 'SUM([Qty]) / COUNT([Customer])' }, { expr: 'COUNT([Customer]) / COUNT([Region])' }, { expr: 'SUM([Amount]) / COUNTD([Customer])' }, { expr: 'ROUND(SUM([Amount]) / SUM([Qty]), 2)' }, { expr: 'SUM([Qty] / 7)' }, { expr: 'SUM([Qty] / 0)' }, { expr: 'ABS(MIN([Qty]))' }] });
add('Top N', { dims: [{ col: 'City' }], measures: [{ col: 'Amount', fn: 'sum' }], order: { m: 0, dir: 'desc' }, limit: 3 });
add('a condition on the total', { dims: [{ col: 'Store' }], measures: [{ col: 'Amount', fn: 'sum' }], having: [{ m: 0, min: 27000 }] });
for (const f of [{ col: 'City', op: 'contains', value: 'đà' }, { col: 'City', op: 'contains', value: '0%_o' }, { col: 'City', op: 'contains', value: 'f\\x' }, { col: 'Region', op: 'contains', value: "o'b" }, { col: 'Customer', op: 'in', values: ['C1', null] }, { col: 'Customer', op: 'notin', values: ['C1', 'C2'] },
  { col: 'Customer', op: 'notin', values: ['C1', null] }, { col: 'Customer', op: 'isnull' }, { col: 'Amount', op: 'gte', value: '500' }, { col: 'Qty', op: 'in', values: [3, '5'] }, { col: 'Order date', op: 'rel', rel: 'l12' }, { col: 'Order date', op: 'rel', rel: 'l3', back: 12 }, { col: 'Sold at', op: 'rel', rel: 'l12' },
  { col: 'Order date', op: 'span', from: '2025-01-31', to: '2025-06-30' }, { col: 'Sold at', op: 'span', from: '2025-01-31', to: '2025-06-30' }, { col: 'Order date', op: 'gte', value: '2026-01-01' }, { col: 'Sold at', op: 'lte', value: '2024-12-31' }, { col: 'Order date', level: 'month', op: 'in', values: ['2025-03-01', '2025-04-01'] },
  { col: 'Order date', level: 'weekday', op: 'in', values: [1, 7] }, { col: 'Sold at', level: 'hour', op: 'in', values: [8] }]) add('filter ' + JSON.stringify(f), { dims: [{ col: 'Region' }], measures: [{ fn: 'count' }, { col: 'Qty', fn: 'sum' }], filters: [f] });
add('row-level security', { dims: [{ col: 'Region' }], measures: [{ fn: 'count' }] }, { scope: ["O'Brien Hill", 'East'] });
for (const [n, e] of Object.entries({ if: 'IF [Qty] >= 5 AND [Paid] THEN "Large" ELSE "Small" END', bool: '[Qty] > 3 OR [Amount] < 100', paid: 'IF [Paid] THEN "yes" ELSE "no" END', upper: 'UPPER([City])', lower: 'LOWER([City])', left: 'LEFT([City], 3)', right: 'RIGHT([City], 4)', length: 'LENGTH([City])',
  replace: 'REPLACE([Region], "\'", "-")', concat: 'CONCAT([Region], " / ", [Customer])', ifnull: 'IFNULL([Customer], "nobody")', contains: 'IF CONTAINS([City], "%_o") THEN 1 ELSE 0 END', starts: 'IF STARTSWITH([City], "Đ") THEN "a" ELSE "b" END', isnull: 'ISNULL([Customer])', floor: 'FLOOR([Amount] / 100)', ceil: 'CEILING([Amount] / 100)',
  year: 'YEAR([Order date])', quarter: 'QUARTER([Sold at])', month: 'MONTH([Order date])', weekday: 'WEEKDAY([Sold at])', hour: 'HOUR([Sold at])', plusMonth: 'DATEADD("month", 1, [Order date])', minusMonth: 'DATEADD("month", -13, [Sold at])', plusYear: 'DATEADD("year", 1, [Order date])', plusWeek: 'DATEADD("week", 2, [Order date])', minusDay: 'DATEADD("day", -3, [Sold at])',
  days: 'DATEDIFF("day", [Order date], DATE("2026-06-15"))', months: 'DATEDIFF("month", [Sold at], TODAY())', date: 'IF [Order date] >= DATE("2025-06-01") THEN "new" ELSE "old" END', today: 'IF [Sold at] < TODAY() THEN "past" ELSE "later" END' })) {
  const calcs = F(e, 'Field'); add('field ' + n, { dims: [{ col: 'Field' }], measures: [{ fn: 'count' }, { col: 'Qty', fn: 'sum' }], calcs }); add('rows by ' + n, { dims: [{ col: 'Region' }], measures: [{ expr: 'COUNT([Field])' }, { expr: 'COUNTD([Field])' }], calcs });
}
add('a join without a match', { dims: [{ col: 'Area' }], measures: [{ fn: 'count' }, { col: 'Size', fn: 'sum' }, { col: 'Amount', fn: 'avg' }] }, {}, withStores);
add('a filter on the joined table', { dims: [{ col: 'Store' }], measures: [{ fn: 'count' }], filters: [{ col: 'Area', op: 'in', values: ['Coast', null] }] }, {}, withStores);
add('total of totals', { dims: [{ col: 'Region' }], measures: [{ expr: 'AVG(PER([Customer], SUM([Amount])))' }, { expr: 'MAX(PER([Customer], COUNT([Region])))' }, { col: 'Amount', fn: 'sum' }] });
add('total of totals, median', { dims: [], measures: [{ expr: 'MEDIAN(PER([Customer], SUM([Qty])))' }] });
add('names that repeat a column', { dims: [{ col: 'Order date', level: 'year' }], measures: [{ col: 'Amount', fn: 'sum' }, { col: 'Qty', fn: 'sum' }], filters: [{ col: 'Order date', op: 'span', from: '2025-03-01', to: '2026-02-01' }] }, { grain: true, names: { dims: ['order_date'], measures: ['amount', 'qty'] } });
for (const level of ['month', 'week']) add('cohort by ' + level, { cohort: { id: 'Customer', date: 'Order date', level }, measures: [{ col: 'Customer', fn: 'countd' }, { col: 'Amount', fn: 'sum' }] });
add('cohort, median', { cohort: { id: 'Customer', date: 'Order date', level: 'quarter' }, measures: [{ col: 'Amount', fn: 'median' }] });
add('times in UTC', { dims: [{ col: 'Sold at', level: 'day' }], measures: [{ fn: 'count' }], filters: [{ col: 'Sold at', op: 'span', from: '2025-01-01', to: '2025-07-01' }] }, { utcMin: 420 }, utc);
add('hours in UTC', { dims: [{ col: 'Sold at', level: 'hour' }], measures: [{ fn: 'count' }] }, { utcMin: 420 }, utc);

/** The SQL of a case for one kind of source. */
const sqlOf = (t, c, schema, k = {}) => S.compileView(t, k, c.model(schema), c.spec, Object.assign({ today: TODAY }, c.opts));
/** One answer as text to compare: numbers to 9 digits, dates to the day when they carry no time, lines in a fixed order. */
function shape(rows, emptyIsNull) {
  const cell = (v) => {
    if (v === null || v === undefined || (emptyIsNull && v === '')) return '∅';
    if (typeof v === 'boolean') return v ? '1' : '0';
    if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}[T ]00:00:00/.test(v)) return v.slice(0, 10);
    const n = typeof v === 'number' || /^-?\d+(\.\d+)?(e[+-]?\d+)?$/i.test(v) ? Number(v) : NaN;
    return Number.isFinite(n) ? String(Number(n.toPrecision(9)) + 0) : String(v);
  };
  return rows.map((r) => (Array.isArray(r) ? r : Object.values(r)).map(cell).join(' | ')).sort();
}
/** The answers of SQLite. */
function truth() {
  const { DatabaseSync } = require('node:sqlite'), db = new DatabaseSync(':memory:');
  db.function('lower', { deterministic: true }, (v) => (v === null ? null : String(v).toLowerCase())); db.function('upper', { deterministic: true }, (v) => (v === null ? null : String(v).toUpperCase()));
  for (const s of setup({ int: 'INTEGER', date: 'TEXT', time: 'TEXT', text: 'TEXT', dec: 'REAL', bool: 'INTEGER' }, (k, v) => (k === 'int' || k === 'dec' ? String(v) : k === 'bool' ? (v ? '1' : '0') : `'${String(v).replace(/'/g, "''")}'`))) db.exec(s);
  return cases.map((c) => { const v = sqlOf('dixi', c, 'main'); return db.prepare(v.sql).all().slice(0, v.max); });
}
/** Ask another source the same: run(sql) → rows. → the cases with a different answer. */
async function differences(t, schema, run, o = {}) {
  const want = truth(), out = [];
  for (let i = 0; i < cases.length; i++) {
    const c = cases[i], v = sqlOf(t, c, schema, o.k);
    let got; try { got = shape((await run(v.sql)).slice(0, v.max), o.emptyIsNull); } catch (e) { out.push({ name: c.name, error: String(e.message).slice(0, 300), sql: v.sql }); continue; }
    const w = shape(want[i], o.emptyIsNull);
    if (JSON.stringify(w) !== JSON.stringify(got)) { const at = w.findIndex((x, n) => x !== got[n]); out.push({ name: c.name, want: w[at < 0 ? w.length : at], got: got[at < 0 ? w.length : at], lines: `${w.length} / ${got.length}`, sql: v.sql }); }
  }
  return out;
}
module.exports = { cases, setup, sqlOf, shape, truth, differences, ROWS };
