// Questions about models WITHOUT further fact tables, for every kind of source: the SQL of each is frozen in model-sql.json (its SHA-256,
// shortened), written by the code of before several fact tables existed. facts.test.js compares: not one character may change.
// The Snowflake entries were written again on 2026-12-23; nothing else in them changed.
'use strict';
const S = require('../../query/sql.js');
const sha = (x) => require('node:crypto').createHash('sha256').update(x).digest('hex').slice(0, 20);
const COLS = [
  { name: 'order_date', label: 'Order date', type: 'date', role: 'dimension', time: true },
  { name: 'store_id', label: 'Store ID', type: 'string', role: 'dimension' },
  { name: 'channel', label: 'Channel', type: 'string', role: 'dimension' },
  { name: 'amount', label: 'Amount', type: 'number', role: 'measure', agg: 'sum' },
  { name: 'secret', label: 'Secret', type: 'string', role: 'dimension', hidden: true },
];
const CALCS = [{ name: 'Average order', expr: 'SUM([Amount]) / COUNT([Store ID])', status: 'approved' }, { name: 'Size', expr: 'IF [Amount] >= 50 THEN "Large" ELSE "Small" END', status: 'approved' }];
const PLAIN = { id: 'p', name: 'Plain', source: { conn: 'c', kind: 'table', schema: 'a.b', table: 'orders' }, columns: COLS, calcs: CALCS, rls: { column: 'store_id' } };
const JOINED = Object.assign({}, PLAIN, { id: 'j', joins: [{ alias: 'store', label: 'Store', schema: 'a.b', table: 'stores', on: [{ fact: 'store_id', dim: 'store_id' }] }],
  columns: COLS.concat([{ name: 'store__region', t: 'store', src: 'region', label: 'Store · Region', type: 'string', role: 'dimension' }]), rls: { column: 'store__region' } });
const MODELS = { plain: PLAIN, joined: JOINED, sql: Object.assign({}, PLAIN, { source: { conn: 'c', kind: 'sql', sql: 'SELECT * FROM orders;' } }),
  utc: Object.assign({}, PLAIN, { dateFilter: 'order_date', columns: COLS.map((c) => (c.name === 'order_date' ? Object.assign({ utc: true }, c) : c)) }) };
const day = { col: 'order_date', op: 'rel', rel: 'l3' };
const SPECS = [
  { dims: [{ col: 'store_id' }], measures: [{ col: 'amount', fn: 'sum' }, { fn: 'count' }, { calc: 'Average order' }], filters: [day] },
  { dims: [{ col: 'Order date', level: 'month' }, { col: 'Size' }], measures: [{ col: 'store_id', fn: 'countd' }], filters: [day, { col: 'channel', op: 'notin', values: ['Web', null] }], order: { m: 0, dir: 'desc' }, limit: 10 },
  { dims: [], measures: [{ expr: 'SUM([Amount]) / COUNTD([Store ID])' }], filters: [day, { col: 'Size', op: 'in', values: ['Large'] }], having: [{ m: 0, min: 5 }] },
  { dims: [{ col: 'order_date', level: 'weekday' }], measures: [{ col: 'amount', fn: 'avg' }], filters: [{ col: 'order_date', op: 'span', from: '2026-01-01', to: '2026-03-01' }, { col: 'channel', op: 'contains', value: '50%' }] },
];
const TYPES = ['dixi', 'postgres', 'mysql', 'sqlserver', 'snowflake', 'databricks', 'bigquery'];
function all() {
  const out = {}, opts = { scope: ['S1', "O'Hara"], today: new Date('2026-12-23T00:00:00Z'), utcMin: 420 };
  for (const [n, m] of Object.entries(MODELS)) for (const t of TYPES) {
    SPECS.forEach((s, i) => { out[`${n} ${t} view ${i}`] = S.compileView(t, { projectId: 'proj' }, m, s, opts).sql; });
    out[`${n} ${t} grain`] = S.compileView(t, { projectId: 'proj' }, m, SPECS[0], Object.assign({ grain: true, relPh: true, names: { dims: ['store'], measures: ['a', 'b', 'c'] } }, opts)).sql;
    out[`${n} ${t} rows`] = S.compileRows(t, { projectId: 'proj' }, m, { filters: [day, { col: 'Size', op: 'in', values: ['Large'] }] }, opts).sql;
    out[`${n} ${t} values`] = S.compileValues(t, { projectId: 'proj' }, m, 'channel', undefined, Object.assign({ filters: [day] }, opts)).sql;
  }
  return out;
}
const hashes = () => Object.fromEntries(Object.entries(all()).map(([k, v]) => [k, sha(v)]));
module.exports = { all, hashes, MODELS };
