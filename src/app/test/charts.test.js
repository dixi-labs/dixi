'use strict';
// The charts of step 7 of Explore (viz/viz.js: treemap, box plot, map, dual axis) and the texts around an image (viz/png.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const V = require('../viz/viz.js');
const W = require('../viz/view.js');
const P = require('../viz/png.js');

const d = (id, o) => Object.assign({ id, kind: 'd', label: id }, o), m = (id, o) => Object.assign({ id, kind: 'm', label: id, fmt: 'number' }, o);
const view = (mark, sh, groups, o) => Object.assign({ mark, groups, shelves: Object.assign({ cols: [], rows: [], color: [], size: [], label: [], detail: [], tooltip: [] }, sh), labels: false, fit: 'width', analytics: [], width: 800, height: 400 }, o);
const draw = (...a) => { const r = V.render(view(...a)); assert.doesNotMatch(r.html, /NaN|Infinity|undefined/, 'only real numbers in the drawing'); return r; };
const nums = (html, re) => [...html.matchAll(re)].map((x) => Number(x[1]));

test('treemap: areas follow the values, nothing overlaps, and values that cannot be drawn are named', () => {
  const vals = [50, 30, 10, 6, 3, 1], r = V.squarify(vals.map((v) => ({ v })), 0, 0, 200, 100);
  r.forEach((x) => assert.ok(Math.abs(x.w * x.h - x.it.v * 200) < 1e-6));
  for (const a of r) { assert.ok(a.x >= -1e-9 && a.y >= -1e-9 && a.x + a.w <= 200 + 1e-6 && a.y + a.h <= 100 + 1e-6); for (const b of r) if (a !== b) assert.ok(a.x + a.w <= b.x + 1e-6 || b.x + b.w <= a.x + 1e-6 || a.y + a.h <= b.y + 1e-6 || b.y + b.h <= a.y + 1e-6); }
  const gs = [['N', 'a', 5], ['N', 'b', 3], ['S', 'c', 4], ['S', 'd', -2], ['S', 'e', 0]].map(([x, y, v]) => ({ v: { r: x, s: y }, m: { v } }));
  const o = draw('treemap', { color: [d('r')], detail: [d('s')], size: [m('v')] }, gs);
  assert.equal(o.label, 'Treemap'); assert.equal(o.marks.length, 3); assert.match(o.html, /not drawn: 2\./);
  assert.match(draw('treemap', { size: [m('v')] }, [{ v: {}, m: { v: 1 } }]).html, /requires a dimension/);
});

test('box plot: quartiles as in a spreadsheet, whiskers at 1.5 times the box, the points outside stand out', () => {
  const b = V.boxOf([1, 2, 3, 4, 5, 6, 7, 8, 30]);
  assert.deepEqual([b.q1, b.med, b.q3, b.lo, b.hi, b.n], [3, 5, 7, 1, 8, 9]);
  assert.deepEqual(Object.values(V.boxOf([4])), [1, 4, 4, 4, 4, 4]);
  const gs = [1, 2, 3, 4, 5, 6, 7, 8, 30].map((v, i) => ({ v: { s: 'x', d: i }, m: { v } })).concat([{ v: { s: 'y', d: 0 }, m: { v: null } }]);
  const o = draw('box', { cols: [d('s')], rows: [m('v')], detail: [d('d')] }, gs);
  assert.equal(o.marks.length, 9); assert.equal((o.html.match(/r="4"/g) || []).length, 1); assert.match(o.html, /median 5, middle half 3 to 7, 9 values/);
  assert.match(draw('box', { cols: [d('s')], rows: [m('v')] }, gs).html, /dimension on Detail/);
  const big = Array.from({ length: 1000 }, (_, i) => ({ v: { d: i }, m: { v: i === 7 ? 1e6 : i % 50 } }));
  assert.equal(draw('box', { rows: [m('v')], detail: [d('d')] }, big).marks.length, 1, 'of many points only the ones outside');
});

test('dual axis: both scales have their zero at the same height, also below zero', () => {
  const run = (a, b) => draw('dual', { cols: [d('x')], rows: [m('a'), m('b')] }, a.map((v, i) => ({ v: { x: i }, m: { a: v, b: b[i] } })));
  const zero = (o) => {                                     // the axis line of each measure is drawn at its own 0
    const y = nums(o.html, /y1="([\d.-]+)" y2="[\d.-]+" class="vz-axis"\/>(?!<text)/g); return y;
  };
  for (const [a, b] of [[[5, 9, 3], [100, 900, 400]], [[5, -4, 3], [100, 900, 400]], [[-5, -4, -3], [1, 2, 3]], [[-5, -4], [-100, -300]], [[0, 0], [0, 0]]]) {
    const y = zero(run(a, b)); assert.equal(y.length, 2, JSON.stringify([a, b])); assert.ok(Math.abs(y[0] - y[1]) < 0.01, JSON.stringify([a, b, y]));
  }
  const o = run([5, 9, 3], [100, 900, 400]);
  assert.equal(o.marks.length, 6); assert.match(o.legend, />a<.*>b</); assert.doesNotMatch(o.html, /<polyline/, 'values of a text field are not joined');
  const t = draw('dual', { cols: [d('x', { level: 'month' })], rows: [m('a'), m('b')] }, ['2026-01-01', '2026-02-01'].map((x, i) => ({ v: { x }, m: { a: i + 1, b: 5 } })), { analytics: [{ t: 'avg' }] });
  assert.match(t.html, /<polyline/); assert.equal((t.html.match(/Average /g) || []).length, 1, 'a reference line belongs to the left axis');
  assert.match(draw('dual', { cols: [d('x')], rows: [m('a')] }, [{ v: { x: 1 }, m: { a: 1 } }]).html, /two measures on Rows/);
});

test('map: north is up, east is right, unusable coordinates are counted, and one point is enough', () => {
  const g = (n, x, y, v) => ({ v: { s: n }, m: { x, y, v } }), sh = { cols: [m('x')], rows: [m('y')], detail: [d('s')], size: [m('v')] };
  const o = draw('map', sh, [g('Hanoi', 105.85, 21.03, 10), g('Saigon', 106.7, 10.78, 40), g('none', null, null, 1), g('zero', 0, 0, 1), g('swapped', 21, 105.8, 1)]);
  assert.deepEqual(o.marks.map((x) => x.v.s), ['Saigon', 'Hanoi'], 'large points first, small ones on top');
  const cx = nums(o.html, /cx="([\d.-]+)"/g), cy = nums(o.html, /cy="([\d.-]+)"/g);
  assert.ok(cx[0] > cx[1] && cy[0] > cy[1]); assert.match(o.html, /not drawn: 3\./); assert.match(o.html, /°N/); assert.match(o.html, / km</);
  assert.equal(draw('map', sh, [g('one', 105, 21, 5)]).marks.length, 1);
  assert.match(draw('map', sh, [g('bad', 500, 500, 5)]).html, /No usable coordinates/);
  assert.match(draw('map', { rows: [m('y')], detail: [d('s')] }, [g('a', 1, 1, 1)]).html, /longitude field on Columns/);
});

test('view: coordinate fields are found by name, and filters are written out for an image', () => {
  const field = (name, o) => Object.assign({ name, label: name, type: 'number', role: 'measure', agg: 'sum' }, o);
  const F = W.fields({ fields: [field('store_lat'), field('LNG'), field('platform'), field('store', { type: 'string', role: 'dimension' }), field('day', { type: 'date', role: 'dimension' })] });
  assert.deepEqual(W.geo(F), { lat: 'c:store_lat', lon: 'c:LNG' });
  assert.equal(W.geo(W.fields({ fields: [field('platform'), field('along')] })), null);
  assert.deepEqual(W.geo(W.fields({ fields: [field('a', { label: 'Vĩ độ' }), field('b', { label: 'Kinh độ' })] })), { lat: 'c:a', lon: 'c:b' });
  const S = W.norm({ sh: { filters: [{ id: '1', f: 'c:day', rel: 'l12' }, { id: '2', f: 'c:store', mode: 'in', vals: ['a', 'b', 'c', 'd', 'e', 'f', 'g'] }, { id: '3', f: 'c:store', mode: 'out', vals: [null] }, { id: '4', f: 'c:store' }, { id: '5', f: '#rows', min: 10 }] } });
  assert.equal(W.title(F, W.norm({ mark: 'map', sh: { cols: [{ id: 'a', f: 'c:LNG' }], rows: [{ id: 'b', f: 'c:store_lat' }], detail: [{ id: 'c', f: 'c:store' }], size: [{ id: 'd', f: 'c:platform' }] } })), 'platform by store');
  assert.deepEqual(W.filterTexts(F, S), ['day: Last 12 months', 'store: a, b, c, d, e +2', 'store: excluding (empty)', 'Number of rows ≥ 10']);
});

test('image: a safe file name, and long titles over several lines', () => {
  assert.equal(P.fileName('Sales: "Net/Gross" by month?'), 'Sales Net Gross by month.png'); assert.equal(P.fileName(' '), 'chart.png');
  assert.deepEqual(P.wrap('one two three four', 9, (t) => t.length), ['one two', 'three', 'four']); assert.deepEqual(P.wrap('', 9, (t) => t.length), []);
});
