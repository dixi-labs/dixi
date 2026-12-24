'use strict';
// viz/steps.js: waterfall, conversion funnel, bullet chart and gauge. What is checked: the bars meet the totals, nothing is left
// out in silence, the shares are right, and what cannot be drawn honestly is refused in words.
const test = require('node:test');
const assert = require('node:assert/strict');
const V = require('../viz/viz.js'), W = require('../viz/view.js'), A = require('../query/ask.js');

const d = (id, o) => Object.assign({ id, f: id, kind: 'd', label: id }, o), m = (id, o) => Object.assign({ id, f: id, kind: 'm', label: id, fmt: 'number', adds: true }, o);
const view = (mark, sh, groups, o) => Object.assign({ mark, groups, shelves: Object.assign({ cols: [], rows: [], color: [], size: [], label: [], detail: [], tooltip: [] }, sh), labels: false, fit: 'width', analytics: [], width: 800, height: 400 }, o);
const draw = (...a) => { const r = V.render(view(...a)); assert.doesNotMatch(r.html + r.legend, /NaN|Infinity|undefined/, 'only real numbers in the drawing'); return r; };
const near = (a, b, e) => assert.ok(Math.abs(a - b) < (e || 0.11), `${a} ≈ ${b}`);
const by = (key, rows, ...names) => rows.map((r) => ({ v: { [key]: r[0] }, m: Object.fromEntries(names.map((n, i) => [n, r[i + 1]])) }));
const bars = (html) => [...html.matchAll(/<rect(?: data-k="(\d+)")? x="([\d.-]+)" y="([\d.-]+)" width="([\d.]+)" height="([\d.]+)" fill="([^"]+)"/g)].map((x) => ({ k: x[1], x: +x[2], y: +x[3], w: +x[4], h: +x[5], c: x[6] }));
const tip = (r, g) => V.tooltip(view('x', {}, []), g);
const target = (v) => ({ analytics: [{ t: 'const', v }] });

/* ── waterfall ── */
test('waterfall: every bar starts where the one before ends, and the last one is the sum', () => {
  const r = draw('waterfall', { cols: [d('item', { order: ['Sales', 'Cost', 'Rent'] })], rows: [m('v')] }, by('item', [['Rent', -50], ['Sales', 200], ['Cost', -100], ['Gift', null]], 'v')), b = bars(r.html);
  assert.equal(r.label, 'Waterfall'); assert.equal(b.length, 4); assert.deepEqual(r.marks.map((g) => g.v.item), ['Sales', 'Cost', 'Rent'], 'the order of the model');
  const one = b[0].h / 200; near(b[1].y, b[0].y); near(b[1].h, 100 * one); near(b[2].y, b[1].y + b[1].h); near(b[2].h, 50 * one);
  near(b[3].h, 50 * one); near(b[3].y + b[3].h, b[0].y + b[0].h); assert.equal(b[3].k, undefined, 'the total is no value of the data: nothing to filter on');
  assert.notEqual(b[0].c, b[1].c); assert.match(r.html, /\+200</); assert.match(r.html, />-100</); assert.match(r.html, /Values that are empty are not drawn: 1\./); assert.match(r.legend, /Increase.*Decrease.*Total/);
  assert.match(tip(r, r.marks[1]), /Total after this step<\/span><b>100</);
});
test('waterfall with two measures: from the first to the second, a value in one of them only still counts', () => {
  const rows = [['N', 100, 190], ['S', 80, 30], ['New', null, 25], ['Gone', 15, null]], sh = { cols: [d('r', { sort: 'md' })], rows: [m('was'), m('now')] };
  const r = draw('waterfall', sh, by('r', rows, 'was', 'now')), b = bars(r.html), one = b[0].h / 195;
  assert.deepEqual(r.marks.map((g) => g.v.r), ['N', 'New', 'Gone', 'S'], 'from the largest gain to the largest loss'); near(b[5].h / one, 245, 0.5); near(b[1].h / one, 90, 0.5);
  assert.match(r.html, /counted as 0 in the other: 2\./); assert.match(tip(r, r.marks[0]), /Change in percent<\/span><b>\+90\.0%/); assert.doesNotMatch(tip(r, r.marks[1]), /in percent/, 'no percentage of nothing');
  assert.doesNotMatch(r.html, /does not start at 0/);
  const small = draw('waterfall', sh, by('r', [['N', 1000, 1010], ['S', 1000, 995]], 'was', 'now')); assert.match(small.html, /The axis does not start at 0.*do not compare the heights/); assert.equal((small.html.match(/stroke-width="4"/g) || []).length, 2, 'both totals are cut');
});
test('waterfall: the smallest steps become Other and the total stays complete; periods are never put together', () => {
  const many = Array.from({ length: 60 }, (_, i) => [`Store ${i}`, 60 - i]), r = draw('waterfall', { cols: [d('s', { sort: 'md' })], rows: [m('v')] }, by('s', many, 'v')), b = bars(r.html), sum = many.reduce((s, x) => s + x[1], 0);
  assert.ok(b.length < 20); near(b[b.length - 1].h / b[0].h, sum / 60, 0.3); assert.match(r.html, new RegExp(`The ${60 - (b.length - 2)} smallest steps`));
  near(b[b.length - 2].y, b[b.length - 1].y, 0.2); assert.equal(b[b.length - 2].k, undefined);
  const days = Array.from({ length: 60 }, (_, i) => [new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10), 1]), t = draw('waterfall', { cols: [d('day', { level: 'day' })], rows: [m('v')] }, by('day', days, 'v'));
  assert.equal(bars(t.html).length, 61); assert.ok(+/width="(\d+)/.exec(t.html)[1] > 1500, 'wider instead');
});
test('waterfall: what does not add up is refused', () => {
  const gs = by('r', [['N', 1, 2]], 'v', 'w'), no = (sh, re) => { const r = draw('waterfall', sh, gs); assert.match(r.html, re); assert.equal(r.marks.length, 0); };
  no({ cols: [d('r')], rows: [m('v', { adds: false })] }, /must add up to a total\. &quot;v&quot; does not/); no({ rows: [m('v')] }, /requires a dimension on Columns/); no({ cols: [d('r')], rows: [m('v'), m('w', { fmt: 'duration_s' })] }, /not in the same unit/);
});

/* ── conversion funnel ── */
test('conversion funnel: shares of the step before and of the first, and where the most are lost', () => {
  const rows = [['Paid', 40], ['Visit', 1000], ['Cart', 200], ['Search', null]], r = draw('steps', { rows: [d('s')], cols: [m('v')] }, by('s', rows, 'v')), b = bars(r.html);
  assert.deepEqual(r.marks.map((g) => g.v.s), ['Visit', 'Cart', 'Paid'], 'from large to small'); near(b[1].w / b[0].w, 0.2, 0.001); near(b[0].x + b[0].w / 2, b[2].x + b[2].w / 2);
  assert.match(tip(r, r.marks[2]), /previous step<\/span><b>20\.0%.*first step<\/span><b>4\.0%.*Lost since the previous step<\/span><b>160</);
  assert.match(r.html, /Largest loss: Visit → Cart, 800 \(80\.0%\)\./); assert.match(r.html, /Steps without a value are not drawn: 1\./); assert.doesNotMatch(r.html, /larger than the one before/);
  const own = draw('steps', { rows: [d('s', { order: ['Cart', 'Visit', 'Paid'] })], cols: [m('v')] }, by('s', rows.slice(0, 3), 'v')); assert.deepEqual(own.marks.map((g) => g.v.s), ['Cart', 'Visit', 'Paid']); assert.match(own.html, /A step is larger than the one before it/);
});
test('conversion funnel of measures: in their order; a click on a step stands for the whole view', () => {
  const g = { v: {}, m: { visits: 500, orders: 50, paid: 45 } }, r = draw('steps', { rows: [m('visits'), m('orders'), m('paid')] }, [g]);
  assert.equal(r.marks.length, 3); assert.ok(r.marks.every((x) => x.part.length === 1)); assert.match(V.tooltip(view('steps', { rows: [m('visits'), m('orders'), m('paid')] }, []), r.marks[1]), /^<div><span>orders<\/span><b>50<\/b><\/div><div><span>Share of the previous step<\/span><b>10\.0%/);
  const no = (sh, gs, re) => { const x = draw('steps', sh, gs); assert.match(x.html, re); assert.equal(x.marks.length, 0); };
  no({ rows: [m('visits')] }, [g], /requires the steps of a process/); no({ rows: [m('visits', { fmt: 'pct' }), m('orders')] }, [g], /is not an amount/);
  no({ rows: [d('s')], cols: [m('v')] }, by('s', [['a', 3], ['b', -1]], 'v'), /below zero, and &quot;b&quot; is -1/); no({ rows: [d('s')], cols: [m('v')] }, by('s', [['a', 0]], 'v'), /No values above zero/);
});

/* ── bullet chart and gauge ── */
test('bullet chart: the bar, the target and the share; one target line serves every row', () => {
  const gs = () => by('r', [['N', 80, 100], ['S', 60, 40], ['E', 30, null], ['W', null, 10]], 'v', 'plan'), sh = { rows: [d('r')], cols: [m('v'), m('plan')] }, r = draw('bullet', sh, gs()), b = bars(r.html);
  assert.deepEqual(r.marks.map((g) => g.v.r), ['E', 'N', 'S']); assert.match(r.html, />80\.0%</); assert.match(r.html, />150\.0%</); assert.match(r.html, /not drawn: 1\..*Without a target: 1\./);
  near(b[2].w / b[1].w, 0.8, 0.005); assert.match(tip(r, r.marks[1]), /Of the target<\/span><b>80\.0%.*Difference<\/span><b>-20</);
  const c = draw('bullet', { rows: [d('r')], cols: [m('v')] }, gs(), target(50)); assert.match(tip(c, c.marks[2]), /Target<\/span><b>50<.*120\.0%/); assert.match(c.legend, /Target/);
  const pct = draw('bullet', { rows: [d('r')], cols: [m('v', { fmt: 'pct', adds: false })] }, by('r', [['N', 0.25]], 'v'), target(0.3)); assert.match(tip(pct, pct.marks[0]), /Difference<\/span><b>-5\.0 pp/); assert.doesNotMatch(tip(pct, pct.marks[0]), /Of the target/, 'no percentage of a percentage');
  assert.match(draw('bullet', { rows: [d('r')], cols: [m('v')] }, gs()).html, /add a Target line from Analytics/); assert.match(draw('bullet', { rows: [d('r')], cols: [m('v'), m('plan', { fmt: 'pct' })] }, gs()).html, /not in the same unit/);
});
test('gauge: the dial ends at the target, or at the value above it; one dial per value, at most 24', () => {
  const end = (r) => { const p = /A[\d.]+,[\d.]+ 0 0 1 ([\d.]+),([\d.]+)L/.exec(r.html.split('<path data-k').filter((x) => x.includes('fill="#4C3FE0"'))[0]), c = /<text x="([\d.]+)" y="([\d.]+)"/.exec(r.html); return 1 - Math.atan2(+c[2] + 4 - p[2], p[1] - c[1]) / Math.PI; };
  near(end(draw('gauge', { cols: [m('v')] }, [{ v: {}, m: { v: 25 } }], target(100))), 0.25, 0.001); near(end(draw('gauge', { cols: [m('v')] }, [{ v: {}, m: { v: 150 } }], target(100))), 1, 0.001);
  near(end(draw('gauge', { cols: [m('v', { fmt: 'pct', adds: false })] }, [{ v: {}, m: { v: 0.4 } }])), 0.4, 0.001);
  const r = draw('gauge', { rows: [d('r')], cols: [m('v'), m('plan')] }, by('r', Array.from({ length: 30 }, (_, i) => ['R' + i, i + 1, 20]), 'v', 'plan')); assert.equal(r.marks.length, 24); assert.match(r.html, /Showing the first 24 of 30\./);
  assert.match(draw('gauge', { cols: [m('v')] }, [{ v: {}, m: { v: -5 } }], target(100)).html, /-5\.0% of target 100/); draw('gauge', { cols: [m('v')] }, [{ v: {}, m: { v: 0 } }], target(0)); assert.match(draw('gauge', { cols: [m('v')] }, [{ v: {}, m: { v: 5 } }]).html, /requires a measure and its target/);
});

test('a question in words can ask for a waterfall or a funnel; the title names the fields', () => {
  const F = W.fields({ fields: [{ name: 'region', label: 'Region', type: 'string', role: 'dimension' }, { name: 'revenue', label: 'Revenue', type: 'number', role: 'measure', agg: 'sum' }], calcs: [] });
  const S = (picks) => A.place(F, Object.assign({ dims: [{ f: 'c:region' }], measures: [{ f: 'c:revenue' }], filters: [] }, picks)), w = S({ chart: 'waterfall' }), s = S({ chart: 'steps' });
  assert.deepEqual([w.mark, w.sh.cols[0].f, w.sh.cols[0].sort, w.sh.rows[0].f], ['waterfall', 'c:region', 'md', 'c:revenue']); assert.deepEqual([s.mark, s.sh.rows[0].f, s.sh.cols[0].f], ['steps', 'c:region', 'c:revenue']);
  assert.equal(W.title(F, w), 'Revenue by Region');
});

test('waterfall in a small card: the note about the axis stays, and names that begin alike stay apart', () => {
  const rows = ['Lakeside', 'Old Town', 'Southpoint', 'Bayfront', 'Riverside', 'Midtown'].map((s, i) => [`Harbor Lane ${s}`, 1000, 1004 + i]);
  const sh = { cols: [d('store')], rows: [m('was'), m('now')] }, r = draw('waterfall', sh, by('store', rows, 'was', 'now'), { width: 560, height: 220 });
  assert.match(r.html, /The axis does not start at 0\./); assert.ok(+/height="(\d+)/.exec(r.html)[1] <= 170, 'room for the note');
  for (const w of ['Lake', 'Old', 'Sout', 'Bay', 'Riv', 'Mid']) assert.match(r.html, new RegExp(`>…${w}`));
  assert.match(V.tooltip(view('waterfall', sh, []), r.marks[0]), /Harbor Lane/, 'the full name is in the tooltip');
});
