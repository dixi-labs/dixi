// «Ask» (app/query/ask.js): a question in plain words → pills on Explore's shelves, and a compiler spec → the same
// pills (the links MCP answers carry). Deterministic: the same words always give the same view; words it does not
// know are reported, never guessed.
//
//   cd app && node --test test/ask.test.js
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const A = require('../query/ask.js');
const W = require('../viz/view.js');

const PUB = { id: 'm1', name: 'Sales', fields: [
  { name: 'order_date', label: 'Order date', type: 'date', role: 'dimension' },
  { name: 'region', label: 'Region', type: 'string', role: 'dimension', drill: 'store' },
  { name: 'store', label: 'Store', type: 'string', role: 'dimension' },
  { name: 'channel', label: 'Channel', type: 'string', role: 'dimension' },
  { name: 'net_sales', label: 'Net sales', type: 'number', role: 'measure', agg: 'sum', format: 'money' },
  { name: 'gross_profit', label: 'Gross profit', type: 'number', role: 'measure', agg: 'sum' },
], calcs: [{ name: 'Gross margin %', expr: 'SUM([Gross profit]) / SUM([Net sales])', status: 'approved' }] };
const F = W.fields(PUB, W.norm({}));
const ask = (q, o) => A.parse(q, F, Object.assign({ dateField: 'order_date' }, o));
/** What the view asks the source: the shared plan of viz/view.js. */
const plan = (r) => W.plans(W.fields(PUB, r.state), r.state).plan.spec;

test('a question becomes the view a person would have dragged', () => {
  let r = ask('Net sales by region');
  assert.equal(r.ok, true);
  assert.deepEqual(plan(r).dims, [{ col: 'region' }]);
  assert.deepEqual(plan(r).measures, [{ col: 'net_sales', fn: 'sum' }]);
  assert.equal(r.state.sh.rows[0].f, 'c:region'); assert.equal(r.state.sh.cols[0].f, 'c:net_sales');

  r = ask('average net sales per month over the last 6 months, by channel');
  assert.deepEqual(plan(r).dims, [{ col: 'order_date', level: 'month' }, { col: 'channel' }]);
  assert.deepEqual(plan(r).measures, [{ col: 'net_sales', fn: 'avg' }]);
  assert.deepEqual(plan(r).filters, [{ col: 'order_date', op: 'rel', rel: 'l6' }]);
  assert.equal(r.state.sh.cols[0].f, 'c:order_date', 'a date goes on Columns'); assert.equal(r.state.sh.color[0].f, 'c:channel');

  r = ask('top 5 stores by gross profit this year');
  assert.deepEqual(plan(r).dims, [{ col: 'store' }]);
  assert.deepEqual(plan(r).filters.map((f) => f.op + ':' + (f.rel || f.n)), ['top:5', 'rel:ty']);
  assert.deepEqual(plan(r).filters[0].by, { col: 'gross_profit', fn: 'sum' });

  r = ask('gross margin % by quarter');
  assert.deepEqual(plan(r).dims, [{ col: 'order_date', level: 'quarter' }]);
  assert.deepEqual(plan(r).measures, [{ calc: 'Gross margin %' }]);

  r = ask('number of orders by region');
  assert.deepEqual(plan(r).measures, [{ fn: 'count' }], 'orders without an orders field = number of rows');

  r = ask('how many stores per region');
  assert.deepEqual(plan(r).measures, [{ calc: 'Distinct Store' }], 'counting a dimension is COUNTD, never rows');
  assert.deepEqual(r.state.locals, [{ name: 'Distinct Store', expr: 'COUNTD([Store])', format: 'number' }]);

  r = ask('net sales trend');
  assert.deepEqual(plan(r).dims, [{ col: 'order_date', level: 'month' }], 'a trend uses the model date field');

  r = ask('net sales and gross profit');
  assert.equal(r.state.sh.label.length, 2, 'no dimension → big numbers');

  r = ask('net sales by channel pie');
  assert.equal(r.state.mark, 'pie');
});

test('values become filters only when the model has them; unknown words are said, not guessed', () => {
  const values = { region: ['North', 'South', 'West', "O'Brien Hill"], channel: ['Online', 'In store'] };
  let r = ask('net sales in West by store, online only', { values });
  assert.deepEqual(plan(r).filters.map((f) => [f.col, f.values].join('=')), ['region=West', 'channel=Online']);
  r = ask('net sales for in store by month', { values });
  assert.deepEqual(plan(r).filters.map((f) => f.values), [['In store']]);
  r = ask('net sales by colour of the wobbly widgets');
  assert.deepEqual(r.unknown.sort(), ['colour', 'widgets', 'wobbly']);
  r = ask('the weather tomorrow');
  assert.equal(r.ok, false);
  // Nothing that is not a field can reach the spec: hidden columns are not in the registry at all.
  r = ask('customer phone by region');
  assert.ok(!JSON.stringify(plan(r)).includes('phone'));
});

test('a compiler spec opens as the same pills (links in MCP answers)', () => {
  const spec = { dims: [{ col: 'Order date', level: 'month' }, { col: 'region' }], measures: [{ col: 'net_sales', fn: 'sum' }, { calc: 'Gross margin %' }],
    filters: [{ col: 'order_date', op: 'rel', rel: 'l12' }, { col: 'region', op: 'notin', values: ['East'] }, { col: 'store', op: 'top', n: 3, by: { col: 'net_sales', fn: 'sum' } }],
    having: [{ m: 0, min: 100 }] };
  const S = A.fromSpec(F, spec), back = W.plans(W.fields(PUB, S), S).plan.spec;
  assert.deepEqual(back.dims, [{ col: 'order_date', level: 'month' }, { col: 'region' }]);
  assert.deepEqual(back.measures, [{ col: 'net_sales', fn: 'sum' }, { calc: 'Gross margin %' }]);
  assert.deepEqual(back.filters.map((f) => f.op), ['rel', 'notin', 'top']);
  assert.deepEqual(back.having, [{ m: 0, min: 100, max: undefined }]);
  assert.throws(() => A.fromSpec(F, { dims: [{ col: 'customer_phone' }] }), /No field/);
});
