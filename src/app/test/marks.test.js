'use strict';
// viz/marks.js and areamaps.js: control limits, the funnel plot, the sunburst and the filled map; the numbers against values
// worked out elsewhere, the refusals, and that a limited person's map says nothing about the values of others.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), os = require('os'), path = require('path');
const zlib = require('zlib'), { spawn } = require('child_process');
const { freePort } = require('./lib/port.js');
const X = require('../viz/marks.js'), V = require('../viz/viz.js'), W = require('../viz/view.js'), M = require('../explore/areamaps.js');

const APP = path.join(__dirname, '..'), ADMIN = 'admin@harborlane.example', MATE = 'mate@harborlane.example', SECRET = 'marks-' + process.pid;
let PORT = 0, work = '', child = null, logs = '', MID = '', GID = '';
const d = (id, o) => Object.assign({ id, f: id, kind: 'd', label: id }, o), m = (id, o) => Object.assign({ id, f: id, kind: 'm', label: id, fmt: 'number', adds: true }, o);
const view = (mark, sh, groups, o) => Object.assign({ mark, groups, shelves: Object.assign({ cols: [], rows: [], color: [], size: [], label: [], detail: [], tooltip: [] }, sh), labels: false, fit: 'width', analytics: [], width: 800, height: 400 }, o);
const draw = (...a) => { const r = V.render(view(...a)); assert.doesNotMatch(r.html, /NaN|Infinity|undefined/, 'only real numbers in the drawing'); return r; };
const near = (a, b, e) => assert.ok(Math.abs(a - b) < (e || 1e-6), `${a} ≈ ${b}`);

/* ── control limits ── */
test('control limits: mean ± 2.66 × the average moving range, points outside and runs of eight', () => {
  const v = [10, 12, 11, 13, 12, 10, 11, 12, 13, 11], c = X.control(v);          // differences 2 1 2 1 2 1 1 1 2 = 13 / 9
  near(c.mean, 11.5); near(c.mr, 13 / 9); near(c.hi, 11.5 + 2.66 * 13 / 9); near(c.lo, 11.5 - 2.66 * 13 / 9); assert.deepEqual([c.out, c.run, c.runs], [{}, {}, 0]);
  assert.deepEqual(X.control(v.slice(0, 9)), { few: 9 });
  assert.deepEqual(X.control(v.slice(0, 5).concat(null, v.slice(5), 99), { 11: true }).n, 10, 'an empty place is skipped, an unfinished one left out');
  assert.deepEqual(Object.keys(X.control([5, 6, 5, 6, 5, 6, 20, 5, 6, 5, 6, 5]).out), ['6']);
  const run = X.control([1, 3, 1, 3, 1, 1, 1, 1, 1, 1, 1, 1, 3, 3, 3, 3, 3]); assert.equal(run.runs, 1); assert.deepEqual(Object.keys(run.run), ['4', '5', '6', '7', '8', '9', '10', '11']);
  assert.equal(X.control([0, 4, 4, 4, 4, 2, 4, 4, 4, 0, 0, 0, 0, 0, 2]).runs, 0, 'a point on the mean ends a run');
  const flat = X.control(Array(12).fill(0.1)); assert.deepEqual([flat.out, flat.runs], [{}, 0]);
  assert.ok(X.control([0, 9, 1, 0, 7, 2, 0, 1, 8, 0]).lo < 0, 'a limit below zero stays below zero');
});
test('control limits on a line: drawn with shapes, the unfinished period pale and named, refused in words where they mean nothing', () => {
  const days = Array.from({ length: 12 }, (_, i) => `2026-12-${String(i + 1).padStart(2, '0')}`), an = { analytics: [{ t: 'control' }] }, day = d('day', { level: 'day', seq: true });
  const gs = (f) => days.map((x, i) => ({ v: { day: x }, m: { v: f(i) } })), o = draw('line', { cols: [day], rows: [m('v')] }, gs((i) => (i === 5 ? 90 : i === 11 ? 1 : 50 + (i % 2) * 3)), Object.assign({ today: '2026-12-12' }, an));
  assert.match(o.html, /Outside the limits \(diamonds\): 1\..*Periods that are not over or that a filter cuts are drawn pale and left out: 1\./s); assert.match(o.html, /opacity="\.45" data-k/); assert.equal((o.html.match(/<path data-k/g) || []).length, 1);
  assert.match(V.tooltip(view('line', { cols: [day], rows: [m('v')] }, []), o.marks.find((g) => g.m.v === 90)), /Outside the control limits/);
  assert.doesNotMatch(draw('line', { cols: [day], rows: [m('v')] }, gs(() => 5), Object.assign({ today: '2026-12-13' }, an)).html, /drawn pale/);
  assert.match(draw('line', { cols: [day], rows: [m('v')] }, gs((i) => (i % 3) * 4), Object.assign({ today: '2027-01-01' }, an)).html, /Lower -\d/);
  assert.match(draw('line', { cols: [day], rows: [m('v')] }, gs(() => 5).slice(0, 9), an).html, /at least 10 points\. This line has 9/);
  assert.match(draw('bar', { cols: [day], rows: [m('v')] }, gs(() => 5), an).html, /need a line/);
  assert.match(draw('line', { cols: [d('s')], rows: [m('v')] }, gs(() => 5).map((g) => ({ v: { s: g.v.day }, m: g.m })), an).html, /points that follow each other/);
  assert.match(draw('line', { cols: [day], rows: [m('v')], color: [d('r')] }, gs(() => 5).concat(gs(() => 6)).map((g, i) => ({ v: { day: g.v.day, r: i % 2 ? 'a' : 'b' }, m: g.m })), an).html, /need one line/);
  assert.equal((draw('line', { cols: [d('month', { level: 'month', seq: true })], rows: [m('v')] }, days.map((_, i) => ({ v: { month: `2026-${String(i + 1).padStart(2, '0')}-01` }, m: { v: i } })), Object.assign({ today: '2026-12-31', cuts: [{ from: '2026-01-15', to: '2027-01-01' }] }, an)).html.match(/opacity="\.45" data-k/g) || []).length, 2, 'the last month until it is over, and the first one a filter cuts in two');
});
test('control limits: only whole periods, in the order of time, and gaps are said', () => {
  const an = { analytics: [{ t: 'control' }], today: '2026-12-23' }, Y = d('y', { f: 'd', level: 'year', seq: true }), Mo = d('mo', { f: 'd', level: 'moy', seq: true }), mon = (y, i) => `${y}-${String(i).padStart(2, '0')}-01`;
  const two = [2024, 2025].flatMap((y) => Array.from({ length: 12 }, (_, i) => ({ v: { y: y + '-01-01', mo: i + 1 }, m: { v: 100 + i } }))), line = (cols, gs, ms, o) => draw('line', { cols, rows: ms || [m('v')] }, gs, Object.assign({}, an, o)).html;
  assert.match(line([Mo, Y], two), /every period once, in the order of time/, 'all Januaries, then all Februaries'); assert.match(line([d('y', { f: 'd', level: 'year', seq: true, sort: 'za' }), Mo], two), /in the order of time/);
  assert.match(line([Y, Mo], two), /Control limits: mean/); assert.match(line([d('y', { f: 'd', level: 'year', seq: true, sort: 'za' }), d('mo', { f: 'd', level: 'moy', seq: true, sort: 'za' })], two), /Control limits: mean/, 'backwards is one direction too');
  assert.match(line([d('o', { seq: true, order: ['S', 'M'], sort: 'az' })], [{ v: { o: 'S' }, m: { v: 1 } }]), /Remove the sorting/);
  for (const o of [{ calc: 'run' }, { carry: true }]) assert.match(line([Y, Mo], two, [m('v', o)]), /&quot;v&quot; carries earlier periods along/);
  const month = d('mo', { level: 'month', seq: true }), at = (list, f) => list.map(([y, i], k) => ({ v: { mo: mon(y, i) }, m: { v: f ? f(k) : 5 + (k % 2) } })), all = [2025, 2026, 2027].flatMap((y) => Array.from({ length: 12 }, (_, i) => [y, i + 1]));
  assert.match(line([month], at(all)), /left out: 13\./, 'this month and the twelve to come'); assert.doesNotMatch(line([month], at(all.slice(0, 23))), /without a value/);
  assert.match(line([month], at(all.slice(0, 20).filter((_, i) => i !== 4 && i !== 5), (k) => (k === 9 ? null : 5))), /Periods without a value are skipped, not counted as 0: 3\./, 'two months without rows, one without a value');
  // Which periods a filter cuts, from the view as it is saved.
  const F = W.fields({ fields: [{ name: 'a', label: 'Sales', type: 'number', role: 'measure', agg: 'sum' }, { name: 'd', label: 'Day', type: 'date' }, { name: 'e', label: 'Due', type: 'date' }] }, null);
  const cut = (level, days, f, extra) => { const S = W.norm({ sh: { cols: [{ id: 'x', f: 'c:d', level }], rows: [{ id: 'y', f: 'c:a', agg: 'sum' }], filters: f ? [Object.assign({ id: 'z', f: 'c:d' }, f)] : [] }, mark: 'line', an: [{ t: 'control' }] });
    const v = W.vm(F, S, [], 800, 400, { today: '2026-12-23', extra }); return Object.keys(X.unfinished(v.shelves.cols, days.map((x) => ({ vals: [x] })), v.today, v.cuts) || {}).join(); };
  const q = ['2023-01-01', '2023-04-01', '2023-07-01'], months = ['2023-03-01', '2023-04-01', '2023-05-01', '2023-06-01'];
  assert.equal(cut('quarter', q, { level: 'month', mode: 'in', vals: months }), '0', 'the first quarter has only March'); assert.equal(cut('quarter', q, { level: 'month', mode: 'out', vals: ['2023-08-01'] }), '2');
  assert.equal(cut('month', ['2023-01-01'], { level: 'year', mode: 'in', vals: ['2023-01-01'] }), ''); assert.equal(cut('week', ['2023-01-23', '2023-01-30'], { level: 'month', mode: 'in', vals: ['2023-01-01'] }), '1'); assert.equal(cut('week', ['2023-01-23', '2023-01-30'], { level: 'moy', mode: 'in', vals: [1] }), '1');
  assert.equal(cut('month', ['2026-11-01', '2026-12-01'], { rel: 'l30d' }), '0,1'); assert.equal(cut('month', months, { f: 'c:e', level: 'day', mode: 'in', vals: ['2023-03-05'] }), '', 'another date'); assert.equal(cut('quarter', q, { level: 'week', top: { n: 3, by: '#rows' } }), '0,1,2');
  assert.equal(cut('quarter', q, null, [{ col: 'd', level: 'month', op: 'in', values: months }]), '0', 'a filter from another chart of the dashboard');
  assert.equal(W.vizPill(F, { id: 'x', f: 'c:a', over: { kind: 'ytd' } }).carry, true);
});

/* ── funnel plot ── */
test('funnel limits: exact binomial, as a statistics package gives them', () => {
  // scipy.stats.binom: the smallest k with cdf(k) ≥ a, less (cdf(k) − a) / pmf(k); the other side from the survival function.
  const want = [[5, 0.1, [0, 0.5548971], [0, 0.7866667]], [20, 0.04, [0, 0.175875], [0, 0.2496768]], [100, 0.04, [0.0011565, 0.0878934], [0, 0.1178878]], [250, 0.5, [0.4360702, 0.5639298], [0.400469, 0.599531]],
    [1000, 0.03, [0.0193565, 0.0415335], [0.014214, 0.0484889]], [3000, 0.97, [0.9635797, 0.9761253], [0.9597679, 0.9793265]], [130000, 0.2, [0.197824, 0.2021804], [0.1965744, 0.2034387]]];
  for (const [n, p, a, b] of want) { const g = X.binomial(n, p); near(g[0][0], a[0], 2e-7); near(g[0][1], a[1], 2e-7); near(g[1][0], b[0], 2e-7); near(g[1][1], b[1], 2e-7); }
  // By hand: 3 of 3 with a rate of 0.1 has a chance of 0.001, so it is just at the 99.8 % limit.
  near(X.binomial(3, 0.1)[1][1], 1, 1e-9); near(X.normal(0.975), 1.959963985, 1e-8); assert.deepEqual(X.binomial(10, 0), [[0, 0], [0, 0]]);
});
test('funnel plot: units outside are named and shaped, what is not a proportion is refused', () => {
  const sh = { cols: [m('n')], rows: [m('k')], detail: [d('s')] }, g = (s, k, n, o) => ({ v: Object.assign({ s }, o), m: { k, n } });
  const gs = Array.from({ length: 20 }, (_, i) => g('S' + i, 5 + (i % 3), 120)).concat(g('Quayside', 40, 120), g('empty', 0, 0)), o = draw('funnel', sh, gs);
  assert.equal(o.label, 'Funnel plot'); assert.equal(o.marks.length, 21); assert.match(o.html, />Quayside</); assert.match(o.html, /Outside 99\.8% \(diamonds\): 1\./); assert.match(o.html, /Units without cases are not drawn: 1\./); assert.doesNotMatch(o.html, />S3</);
  assert.match(V.tooltip(view('funnel', sh, []), o.marks.find((x) => x.v.s === 'Quayside')), /Rate<\/span><b>33\.3%.*Above the limits/s);
  const no = (gg, re, s) => assert.match(draw('funnel', Object.assign({}, sh, s), gg).html, re);
  no([g('a', 5, 4)], /&quot;a&quot; has 5 out of 4, which is not between 0% and 100%/); no([g('a', -1, 4)], /not between/); no([g('a', 1, 0)], /not between/); no([g('a', 1.5, 4)], /not whole numbers/);
  no([g('a', 1, 4)], /is not a count/, { rows: [m('k', { fmt: 'money' })] }); no([g('a', 1, 4)], /is not a count/, { cols: [m('n', { adds: false })] }); no([g('a', 1, 4)], /requires two counts/, { detail: [] });
  const e = draw('funnel', sh, gs.concat(g('NoData', null, 120), g('NoWhole', 3, null))); assert.match(e.html, /the part or the whole is empty: 2\./); assert.equal(e.marks.length, 21, 'an empty count is not 0 of 120');
  draw('funnel', sh, [g('a', 0, 5), g('b', 0, 9)]); draw('funnel', sh, [g('a', 5, 5)]);
});

/* ── sunburst ── */
test('sunburst: angles are shares, small slices of one parent become Other, what does not add up is refused', () => {
  const t = X.tree([['a', 'x', 60], ['a', 'y', 0.4], ['a', 'z', 0.3], ['b', 'x', 38.9], ['b', 'w', 0.4]].map(([p, q, v]) => ({ keys: [p, q], v })), [null, null]);
  near(t.v, 100); assert.deepEqual(t.kids.map((k) => [k.key, k.kids.map((c) => c.other || c.key)]), [['a', ['x', 2]], ['b', ['x', 'w']]]); near(t.kids[0].kids[1].v, 0.7);
  const D = { color: [d('r', { order: ['S', 'N'], colors: { N: '#1f9d63' } })], detail: [d('s')], size: [m('v')] }, gs = [['N', 'a', 6], ['N', 'b', 2], ['S', 'c', 2], ['S', 'd', 0], ['S', 'e', null]].map(([r, s, v]) => ({ v: { r, s }, m: { v } })), o = draw('sunburst', D, gs);
  assert.equal(o.label, 'Sunburst'); assert.equal(o.marks.length, 5); assert.match(o.html, /not drawn: 2\./); assert.match(o.legend, /S<\/span>.*#1f9d63.*N<\/span>/s, 'the order and the colors of the model');
  const N = o.marks.find((x) => x.part && x.v.r === 'N'); assert.equal(N.m.v, 8); assert.equal(N.part.length, 2); assert.match(V.tooltip(view('sunburst', D, []), N), /Share of the total<\/span><b>80\.0%/);
  assert.match(V.tooltip(view('sunburst', D, []), o.marks.find((x) => x.v.s === 'a')), /Share of N<\/span><b>75\.0%/);
  assert.match(draw('sunburst', D, gs.concat({ v: { r: 'N', s: 'z' }, m: { v: -3 } })).html, /cannot show values below zero, and &quot;N · z&quot; is -3\..*Use bars/);
  // Angle: S is first with 2 of 10, so N begins at 72° from the top.
  const p = /d="M([\d.]+),([\d.]+)/.exec(o.html.split('<path').filter((h) => h.includes('fill="#1f9d63"'))[0]); near((Math.atan2(p[1] - 400, (400 - 10 - 88) / 2 - p[2]) * 180) / Math.PI, 72, 0.1);
  assert.match(draw('sunburst', Object.assign({}, D, { size: [m('v', { adds: false })] }), gs).html, /must add up/); assert.match(draw('sunburst', Object.assign({}, D, { detail: [] }), gs).html, /2 or 3 dimensions/);
  assert.match(draw('sunburst', Object.assign({}, D, { detail: [d('s'), d('t'), d('u')] }), gs).html, /at most 3 levels/);
  draw('sunburst', D, [{ v: { r: 'N', s: 'a' }, m: { v: 1 } }]);      // one full circle
});
test('which measures add up', () => {
  const F = W.fields({ fields: [{ name: 'a', label: 'A', type: 'number', role: 'measure', agg: 'sum' }, { name: 'r', label: 'R', type: 'string' }], calcs: [['S', 'SUM([A])'], ['T', 'SUM([A])*2'], ['D', 'COUNTD([R])'], ['V', 'AVG([A])']].map(([name, expr]) => ({ name, expr, status: 'approved' })) }, null);
  const adds = (f, o) => W.vizPill(F, Object.assign({ id: 'x', f }, o)).adds;
  assert.deepEqual([adds('c:a'), adds('c:a', { agg: 'count' }), adds('#rows'), adds('k:S')], [true, true, true, true]);
  assert.deepEqual([adds('c:a', { agg: 'avg' }), adds('c:a', { agg: 'countd' }), adds('c:a', { calc: 'pct' }), adds('k:D'), adds('k:V'), adds('c:a', { cmp: { to: 'py', show: 'pct' } }), adds('k:T')], Array(7).fill(false));
  assert.deepEqual(['ytd', 'qtd', 'mtd', 'avg'].map((kind) => adds('c:a', { over: { kind, n: 3 } })).concat(adds('c:a', { calc: 'run' })), Array(5).fill(false), 'January is in the total to February too');
});

/* ── filled map ── */
// An invented island: two regions with a common border of `n` points, a lake that is a region of its own, and an islet.
function island(n, o) {
  const border = Array.from({ length: n + 1 }, (_, i) => [-29 + (i % 2) * 0.02 + Math.max(0, 0.4 - Math.abs(i / n - 0.5) * 4), 40 + (i / n) * 2]), lake = [[-28, 40.8], [-27.6, 40.8], [-27.6, 41.2], [-28, 41.2], [-28, 40.8]], f = (name, type, coordinates) => ({ type: 'Feature', properties: { code: name.length, name }, geometry: { type, coordinates } });
  return Object.assign({ type: 'FeatureCollection', features: [
    f('Vesterholm', 'MultiPolygon', [[[[-31, 40], ...border, [-31, 42], [-31, 40]]], [[[-31.6, 41], [-31.4, 41], [-31.4, 41.2], [-31.6, 41]]]]),
    f('Côte Haute', 'Polygon', [[[-26, 42], ...border.slice().reverse(), [-26, 40], [-26, 42]], lake]),      // clockwise: the wrong way round
    f('Lakeside', 'Polygon', [lake])] }, o);
}
const signed = (r) => { let s = 0; for (let i = 0; i < r.length; i += 2) { const j = (i + 2) % r.length; s += r[i] * r[j + 1] - r[j] * r[i + 1]; } return s; };
test('a GeoJSON file: names, orientation, holes, and a common border that stays common when points are taken away', () => {
  const r = M.read(island(100)); assert.equal(r.prop, 'name'); assert.deepEqual(r.areas.map((a) => a.n), ['Vesterholm', 'Côte Haute', 'Lakeside'], 'large ones first');
  const cote = r.areas[1]; assert.equal(cote.p[0].length, 2); assert.ok(signed(cote.p[0][0]) > 0); assert.ok(signed(cote.p[0][1]) < 0); assert.equal(r.areas[0].p.length, 2);
  const big = M.read(island(60000)); assert.ok(big.kept <= M.MAX_POINTS + 20 && big.kept > 1000, String(big.kept));
  const pts = (ring) => { const s = new Set(); for (let i = 0; i < ring.length; i += 2) if (ring[i] > -29.1 && ring[i] < -28.4) s.add(ring[i] + ',' + ring[i + 1]); return s; };
  const a = pts(big.areas[0].p[0][0]), b = pts(big.areas[1].p[0][0]); assert.ok(a.size > 100); assert.deepEqual([...a].sort(), [...b].sort()); assert.ok([...a].some((k) => /^-28\.[56]/.test(k)), 'the point that sticks out stays');
});
test('a GeoJSON file that would draw a wrong map is refused in words', () => {
  const no = (g, re, prop) => assert.throws(() => M.read(g, prop), (e) => e.user && re.test(e.message) || assert.fail(e.message));
  const with1 = (geometry) => { const g = island(4); g.features[2].geometry = geometry; return g; }, sq = (x, y) => [[[x, y], [x + 1, y], [x + 1, y + 1], [x, y]]];
  no(null, /not a GeoJSON/); no({ type: 'Topology' }, /TopoJSON/); no({ type: 'FeatureCollection', features: [] }, /no areas/);
  no(with1({ type: 'Point', coordinates: [1, 2] }), /Area 3 \("Lakeside"\) is a Point/); no(with1(null), /without a shape/); no(with1({ type: 'Polygon', coordinates: sq(500000, 4200000) }), /500000, 4200000 is not a longitude and a latitude/);
  no(with1({ type: 'Polygon', coordinates: [[['a', 1], [1, 2], [2, 3]]] }), /not a pair of numbers/); no(with1({ type: 'Polygon', coordinates: [[[1, 1], [2, 2], [3, 3], [1, 1]]] }), /lie on one line/);
  no(island(4, { crs: { properties: { name: 'urn:ogc:def:crs:EPSG::3857' } } }), /EPSG::3857/); assert.ok(M.read(island(4, { crs: { properties: { name: 'urn:ogc:def:crs:OGC:1.3:CRS84' } } })));
  no(island(4), /3 of 3 areas have no value in "zone"/, 'zone'); no({ type: 'FeatureCollection', features: Array(2001).fill(island(4).features[2]) }, /2,001 areas/);
  const far = M.read({ type: 'FeatureCollection', features: [['East', 178], ['West', -180]].map(([name, x]) => ({ properties: { name }, geometry: { type: 'Polygon', coordinates: sq(x, 10) } })) });
  const xs = far.areas.flatMap((a) => a.p[0][0].filter((_, i) => !(i % 2))); assert.ok(Math.max(...xs) - Math.min(...xs) < 4, 'both sides of the 180th meridian next to each other');
  const box = (name, a, b, c, e) => ({ properties: { name }, geometry: { type: 'Polygon', coordinates: [[[a, b], [c, b], [c, e], [a, e], [a, b]]] } }), world = M.read({ type: 'FeatureCollection', features: [box('East', 30, 50, 180, 75), box('West', -180, 62, -170, 70), box('Middle', -8.6, 19, 11.9, 37)] });
  assert.deepEqual(world.areas.find((a) => a.n === 'Middle').p[0][0], [-8.6, 19, 11.9, 19, 11.9, 37, -8.6, 37], 'a map of the world is not cut at Greenwich');
  const speck = M.read({ type: 'FeatureCollection', features: [box('Big', 0, 0, 100, 50), { properties: { name: 'Speck' }, geometry: { type: 'MultiPolygon', coordinates: [[[]], [[[5, 5], [5.000001, 5], [5.000001, 5.000001], [5, 5]], []]] } }] }); assert.equal(speck.areas[1].p[0][0].length, 8, 'an empty ring first');
  const comb = (n) => ({ type: 'FeatureCollection', features: [{ properties: { name: 'Comb' }, geometry: { type: 'Polygon', coordinates: [Array.from({ length: n }, (_, i) => [(i / n) * 10, (i % 2) * (5 + (5 * i) / n)])] } }] }), t0 = process.cpuUsage();
  const z = M.read(comb(200000)); assert.ok(z.kept > 1000 && z.kept <= M.MAX_POINTS && process.cpuUsage(t0).user < 5e6, 'a zigzag does not hold the server: ' + z.kept); assert.equal(M.read(comb(15000)).kept, 15000);
});
test('matching: exact first, then without case and accents, one value per area', () => {
  const names = ['Côte Haute', 'Midland', 'MIDLAND', 'Đảo Nam'];
  assert.deepEqual(X.match(['cote  haute', 'Midland', 'midland', 'dao nam', null, 'Online'], names).at, [0, 1, -1, 3, -1, -1], '«midland» could be two areas');
  assert.deepEqual(X.match(['cote haute', 'Côte Haute'], names), { at: [-1, 0], loose: [] }); assert.deepEqual(X.match(['cote haute', 'Midland'], names), { at: [0, 1], loose: [0] });
  assert.deepEqual(X.match(['cote haute', 'COTE HAUTE'], names).at, [-1, -1], 'two values for one area: neither is the right one');
  const A = names.map((n) => ({ n, p: [] })); assert.deepEqual(X.only(A, ['Midland', 'dao nam']).map((a) => a.n), ['', 'Midland', '', 'Đảo Nam']); assert.deepEqual(X.only(A, ['midland']).map((a) => a.n), ['', '', '', '']);
  const cut = X.only(A, ['Midland']); assert.deepEqual(X.match(['midland'], cut.map((a) => a.n), cut.map((a) => a.twin)).at, [-1], 'still two areas when the name of one is gone');
});
test('filled map: areas by name, the values without an area with their numbers, change around zero', () => {
  const shapes = { name: 'Island', areas: M.read(island(10)).areas }, sh = { detail: [d('r')], color: [m('v')] }, gs = (o) => Object.entries(o).map(([r, v]) => ({ v: { r }, m: { v } }));
  const o = draw('areas', sh, gs({ vesterholm: 10, 'COTE HAUTE': 30, Online: 7, '<b>Pier': 5 }), { shapes, labels: true });
  assert.equal(o.label, 'Filled map'); assert.equal(o.marks.length, 4); assert.match(o.html, /2 values have no area on this map:.*Online <b>7<\/b>.*&lt;b&gt;Pier <b>5<\/b>.*Together 12 of 52\./s); assert.match(o.html, /class="vz-nd"[^>]*><title>Lakeside: not in this view/); assert.match(o.legend, />Not in this view/);
  assert.match(o.html, /Matched although the names are not written the same:.*vesterholm → Vesterholm.*COTE HAUTE → Côte Haute/s); assert.match(V.tooltip(view('areas', sh, []), o.marks.find((x) => x.v.r === 'vesterholm')), /Name in the data<\/span><b>vesterholm.*Area on the map<\/span><b>Vesterholm/s);
  const e = draw('areas', sh, gs({ Vesterholm: 1, Lakeside: null }), { shapes }); assert.match(e.legend, /No data, or not in this view/); assert.doesNotMatch(e.html, /Matched although/); assert.doesNotMatch(o.legend, /data-g/);
  assert.doesNotMatch(draw('areas', Object.assign({}, sh, { color: [m('v', { adds: false })] }), gs({ a: 1, b: 2 }), { shapes }).html, /Together/, 'averages have no sum');
  const c = draw('areas', sh, gs({ Vesterholm: -4, 'Côte Haute': 2, Lakeside: 0 }), { shapes }); assert.match(c.legend, /-4<\/span>.*data-g="[^"]+".*<span>4</s); assert.match(c.html, /fill="rgb\(230,232,238\)"/, 'no change is grey'); assert.equal(X.diverging(-4, 4), 'rgb(228,87,46)');
  assert.match(draw('areas', sh, gs({ Vesterholm: 1 }), { shapes: { error: 'The map was deleted.' } }).html, /The map was deleted\./); assert.match(draw('areas', sh, gs({ a: 1 })).html, /Select a map/);
  assert.match(draw('areas', { detail: [d('r'), d('s')], color: [m('v')] }, gs({ a: 1 }), { shapes }).html, /one value per area/);
});

test('Settings → Maps: after a file that cannot be read there is nothing to save, and what the server says is shown', async () => {
  const on = {}, toasts = [], sent = [], box = { hidden: false, innerHTML: '', clientWidth: 400, contains: () => true }, tick = () => new Promise((r) => setTimeout(r, 5)); let answer;
  const win = { DixiMarks: X }, doc = { addEventListener: (k, f) => { on[k] = f; }, getElementById: () => ({ textContent: '' }) };
  const fetchIt = async (u, o) => { sent.push(u); const [status, j] = /list/.test(u) ? [200, { maps: [{ id: 'g1', name: 'Island', areas: 1, prop: 'name' }] }] : /get/.test(u) ? [200, { areas: M.read(island(4)).areas }] : answer; return { ok: status === 200, status, json: async () => j }; };
  new Function('window', 'document', 'fetch', fs.readFileSync(path.join(APP, 'explore', 'areamaps.client.js'), 'utf8'))(win, doc, fetchIt);
  const click = async (map, id) => { const b = { dataset: { map, id } }; on.click({ target: { closest: () => b } }); await tick(); }, file = async (text) => { on.change({ target: { id: 'mpF', files: [{ name: 'a.geojson', size: text.length, text: async () => text }] } }); await tick(); };
  win.DIXI_MAPS.settings(box, { admin: true, toast: (t) => toasts.push(t) }); await tick(); assert.match(box.innerHTML, /must not hold confidential names/);
  await click('edit', 'g1'); assert.match(box.innerHTML, /data-map="save"/);
  await file('not json'); assert.match(box.innerHTML, /not valid JSON/); assert.doesNotMatch(box.innerHTML, /data-map="save"/); await click('save'); assert.ok(!sent.some((u) => /save/.test(u))); assert.deepEqual(toasts, []);
  answer = [422, { error: 'The file holds no areas.' }]; await file('{}'); assert.match(box.innerHTML, /The file holds no areas\./); assert.doesNotMatch(box.innerHTML, /data-map="save"/);
  answer = [200, M.read(island(4))]; await file('{}'); assert.match(box.innerHTML, /data-map="save"/); assert.doesNotMatch(box.innerHTML, /holds no areas/);
});

/* ── through the server ── */
async function call(p, { as = ADMIN, method = 'GET', body } = {}) {
  const headers = { 'x-dixi-proxy-secret': SECRET, 'x-remote-user': as }; if (body !== undefined) headers['content-type'] = 'application/json';
  const r = await fetch(`http://127.0.0.1:${PORT}${p}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), redirect: 'manual' }), text = await r.text();
  let json = null; try { json = JSON.parse(text); } catch { /* not JSON */ }
  return { status: r.status, text, json };
}
const post = (p, body, as) => call(p, { method: 'POST', body, as });
const ok = async (r) => { const x = await r; assert.equal(x.status, 200, x.text); return x.json; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function phase(id) { let ph = ''; for (let i = 0; i < 400 && !['san-sang', 'loi'].includes(ph); i++) { await sleep(100); ph = ((await call('/_status')).json[id] || {}).phase || ''; } assert.equal(ph, 'san-sang', logs.slice(-3000)); }

test.before(async () => {
  work = fs.mkdtempSync(path.join(os.tmpdir(), 'dixi-marks-')); PORT = await freePort();
  child = spawn(process.execPath, ['-r', './dixi-auth.js', 'server.js'], { cwd: APP, stdio: ['ignore', 'pipe', 'pipe'],
    env: Object.assign({}, process.env, { PORT: String(PORT), DIXI_BIND: '127.0.0.1', WORK_DIR: work, DATA_DIR: path.join(work, '_data'), DIXI_PROXY_SECRET: SECRET, ADMIN_EMAILS: ADMIN, DIXI_SECRET_KEY: 'k'.repeat(44), NODE_ENV: 'test' }) });
  child.stdout.on('data', (b) => { logs += b; }); child.stderr.on('data', (b) => { logs += b; });
  for (let i = 0; ; i++) { try { if ((await call('/_cockpit')).status === 200) break; } catch { /* not up yet */ } if (i > 600) throw new Error('Dixi did not start:\n' + logs.slice(-3000)); await sleep(100); }
  await ok(post('/_datasets/save', { isNew: true, code: 'orders', name: 'orders', mode: 'replace', columns: [{ name: 'region', type: 'STRING' }, { name: 'orders', type: 'NUMBER' }] }));
  const c = await ok(post('/_datasets/check', { code: 'orders', fileName: 'o.csv', b64: Buffer.from('region,orders\nvesterholm,60\nCote Haute,30\nPaper Isle,7\nOnline,5\n').toString('base64') })); await ok(post('/_datasets/commit', { token: c.token }));
  MID = (await ok(post('/_models/save', { model: { name: 'Orders', source: { conn: 'dixi', kind: 'table', schema: 'main', table: 'orders' }, columns: [{ name: 'region', label: 'Region' }, { name: 'orders', label: 'Orders' }],
    build: [{ kieu: 'nguoi', id: MATE }], rls: { column: 'region', rules: [{ kieu: 'nguoi', id: MATE, values: ['vesterholm', 'Online'] }] } } }))).model.id;
});
test.after(() => { if (child) child.kill(); try { fs.rmSync(work, { recursive: true, force: true }); } catch { /* still open on Windows */ } });

test('maps: only admins change them, everybody signed in may draw them, and only shapes and names are kept', async () => {
  const geo = island(20); geo.features[0].properties.note = 'internal remark';
  for (const what of ['check', 'save', 'delete']) { assert.equal((await post('/_maps/' + what, { name: 'x', geo }, MATE)).status, 403); assert.equal((await call('/_maps/' + what)).status, 405); }
  assert.equal((await post('/_maps/list', {})).status, 405); assert.equal((await call('/_maps/list', { as: '' })).status >= 400, true);
  const c = await ok(post('/_maps/check', { geo })); assert.equal(c.prop, 'name'); assert.equal(c.areas.length, 3);
  const bad = await post('/_maps/check', { geo, prop: 'note' }); assert.equal(bad.status, 422); assert.match(bad.json.error, /2 of 3 areas have no value/); assert.ok(bad.json.props.length, 'another property can still be chosen');
  assert.equal((await post('/_maps/save', { geo, prop: 'name' })).status, 422); GID = (await ok(post('/_maps/save', { name: 'Sales island', geo, prop: 'name' }))).map.id;
  assert.match((await post('/_maps/save', { name: 'sales ISLAND', geo })).json.error, /already a map/); await ok(post('/_maps/save', { id: GID, name: 'The island' }));
  for (const p of ['list', 'get?id=' + GID]) { const x = await call('/_maps/' + p, { as: 'visitor@harborlane.example' }); assert.equal(x.status, 403); assert.doesNotMatch(x.text, /island|Lakeside/i, 'someone who can open no model'); }
  const l = await ok(call('/_maps/list', { as: MATE })); assert.deepEqual(l.maps.map((x) => [x.name, x.areas]), [['The island', 3]]); const g = await call('/_maps/get?id=' + GID, { as: MATE }); assert.equal(g.json.areas.length, 3); assert.doesNotMatch(g.text, /internal remark|harborlane/);
  assert.equal((await call('/_maps/get?id=../models')).status, 404);
  const big = await post('/_maps/check', { geo, pad: 'x'.repeat(11 * 1024 * 1024) }).catch(() => ({ status: 413 })); assert.equal(big.status, 413);
});
test('a report made from a dashboard carries the map it uses; a limited person gets no other value, not even as one without an area', async () => {
  const other = (await ok(post('/_maps/save', { name: 'Unused', prop: 'name', geo: { type: 'FeatureCollection', features: [{ properties: { name: 'Nowhere Bay' }, geometry: island(4).features[2].geometry }] } }))).map.id;
  const state = (map) => W.norm({ sh: { detail: [{ id: 'a', f: 'c:region' }], color: [{ id: 'b', f: 'c:orders', agg: 'sum' }] }, mark: 'areas', map });
  const dash = (map) => ok(post('/_dash/save', { name: 'Island', note: 'x', spec: { title: 'Island', blocks: [{ id: 'b1', chart: 'scatter', title: 'Orders', w: 12, h: 300, view: { model: MID, modelName: 'Orders', state: state(map) } }] } }));
  const gone = await dash('g0123456789'), no = await post('/_dash/draft', { id: gone.id, n: gone.n || 1 }); assert.notEqual(no.status, 200); assert.match(no.text, /the map of this chart was deleted/);
  const x = await dash(GID), r = await ok(post('/_dash/draft', { id: x.id, n: x.n || 1 })); await phase(r.report + '-preview'); await ok(post('/_pkg_activate', { id: r.report, periodOk: true })); await phase(r.report);
  const c = (await call('/_cockpit')).json.reports.find((q) => q.id === r.report); await ok(post('/_grants', { id: r.report, ds: c.quyen.concat([{ kieu: 'nguoi', id: MATE, vai: 'xem', den: '' }]), v: c.quyenV }));
  const opened = (t) => t + [...t.matchAll(/H4sI[A-Za-z0-9+/=]+/g)].map((x) => zlib.gunzipSync(Buffer.from(x[0], 'base64')).toString()).join('\n');
  const page = async (as) => opened((await call(`/r/${r.report}?frame=1`, { as })).text), all = await page(ADMIN), mine = await page(MATE);
  for (const t of [all, mine]) { const maps = JSON.parse(/id="dixi-maps">(.*?)<\/script>/.exec(t)[1]); assert.deepEqual(Object.keys(maps), [GID]); assert.equal(maps[GID].areas.length, 3); assert.ok(!t.includes('Nowhere Bay') && !t.includes(other)); }
  const names = (t) => Object.values(JSON.parse(/id="dixi-maps">(.*?)<\/script>/.exec(t)[1]))[0].areas.map((a) => a.n);
  assert.deepEqual(names(all), ['Vesterholm', 'Côte Haute', '']); assert.deepEqual(names(mine), ['Vesterholm', '', ''], 'an area without a row of theirs has no name'); assert.ok(!/Haute|Lakeside|"cut"/.test(mine));
  assert.match(all, /Paper Isle/); assert.match(mine, /Online/); assert.doesNotMatch(mine, /Paper Isle|Cote Haute/);
  const q = await post('/_models/query', { id: MID, spec: { dims: [{ col: 'region' }], measures: [{ col: 'orders', fn: 'sum' }] } }, MATE); assert.doesNotMatch(q.text, /Paper Isle|Cote Haute/);
  await ok(post('/_maps/delete', { id: other })); assert.equal((await call('/_maps/get?id=' + other)).status, 404); assert.equal((await post('/_maps/delete', { id: other })).status, 422);
});
