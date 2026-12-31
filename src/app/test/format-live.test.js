// The format of one chart on the charts from Explore (viz/viz.ts and its parts, viz/board.ts): without one nothing changes, every option the panel
// offers does something, no other one does, who comes first among the colors, and that Highlight names only what the rows show.
//
//   cd build && node --test test/format-live.test.js
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const V = require('../viz/viz.js');
const S = require('../viz/style.js');

const { views, d, view, byM, byMR, R, Sales, Month } = require('./lib/views.js');
const NAMES = Object.keys(views()), OWN = { North: '#1f9d63' };
/** Everything a person sees of a chart: the drawing, the legend and its place, and what the mouse shows. */
function see(name, style, more, own) {
  const vm = Object.assign(views(own)[name], more, style === undefined ? {} : { style }), r = V.render(vm);
  return [r.html, r.legend, !!(r.legend && r.below), r.marks.map((g) => V.tooltip(vm, g)).join('')].join('\n');
}
const html = (name, style, more, own) => V.render(Object.assign(views(own)[name], more, { style })).html, count = (s, what) => s.split(what).length - 1;
const top = (s) => Math.max(...[...s.matchAll(/text-anchor="end">\$([\d.,]+)M</g)].map((x) => Number(x[1])));

test('there is a view here for every drawing that CAN knows', () => {
  const seen = new Set(NAMES.map((n) => V.can(views()[n]).kind));
  assert.deepEqual([...seen].sort(), Object.keys(S.CAN).filter((k) => k[0] === '=').sort());
  for (const n of NAMES) assert.ok(V.render(views()[n]).marks.length, n + ' draws marks');
});

test('no style, an empty one, and one this chart cannot use: the same chart to the letter', () => {
  for (const n of NAMES) for (const own of [undefined, OWN]) {
    const plain = see(n, undefined, {}, own), o = V.can(views(own)[n]).options, foreign = {};
    const ALL = { highlight: 'North', line: { value: 1, label: 'x' }, labels: 'on', legend: 'bottom', numbers: 'full', decimals: 3, prefix: '€', unit: 'pcs', grid: false, axis: 'Title', from: 'fit', color: '#1a9ab8' };
    for (const k of Object.keys(ALL)) if (!o[k]) foreign[k] = ALL[k];
    for (const st of [{}, { corners: 'square' }, { numbers: 'large' }, foreign]) assert.equal(see(n, st, {}, own), plain, n + ' ' + JSON.stringify(st));
  }
});

test('every choice the panel offers changes the picture', () => {
  const FREE = { line: { value: 1700000, label: 'Goal' }, prefix: '€', unit: 'pcs', axis: 'My title', color: '#1a9ab8' };
  // These say what the chart does anyway: the legend is at the top, labels are off here (off is tried against on), and amounts are short, a big one with two decimals.
  const SAME = (n, k, x) => (k === 'legend' && x === 'top') || (k === 'labels' && x === 'off') || (k === 'numbers' && x === 'compact') || (/^kpi/.test(n) && k === 'decimals' && x === 2);
  for (const n of NAMES) {
    const c = V.can(views()[n]), plain = see(n);
    for (const k of Object.keys(c.options)) {
      const list = k === 'highlight' ? [c.values[1].v] : c.options[k] === true ? [FREE[k]] : c.options[k];
      list.forEach((x, i) => { if (i && !SAME(n, k, x) || list.length === 1) assert.notEqual(see(n, { [k]: x }), plain, `${n}: ${k} = ${JSON.stringify(x)}`); });
      if (k === 'labels') assert.notEqual(see(n, { labels: 'off' }), see(n, { labels: 'on' }), n + ': labels off');
    }
  }
  assert.notEqual(see('stacked', { legend: 'top' }), see('stacked', { legend: 'bottom' })); assert.ok(!V.can(views().stacked).options.color, 'a field gives the colors'); assert.ok(!V.can(views().kpi).options.color, 'no line, no color');
  for (const n of ['column', 'hbar', 'area', 'dual', 'pie']) assert.ok(!V.can(views()[n]).options.from, n + ' starts at zero');
});

test('the color of the model stays, whatever Highlight and the main color say', () => {
  const pale = OWN.North + S.PALE;
  for (const n of ['column', 'hbar', 'circle', 'lines', 'stacked', 'points', 'pie', 'treemap', 'sunburst', 'funnel']) {
    const at = (st) => html(n, st, {}, OWN), other = at({ highlight: 'South' });
    assert.ok(at({ highlight: 'North' }).includes(OWN.North + '"'), n + ': highlighted, it has its own color'); assert.ok(other.includes(pale), n + ': beside a highlight it is pale'); assert.ok(!other.includes(OWN.North + '"'), n);
    assert.ok(other.includes(S.GREY) || n === 'funnel', n + ': the others are grey');
    if (V.can(views(OWN)[n]).options.color) { const c = at({ color: '#1a9ab8' }); assert.ok(c.includes(OWN.North + '"'), n + ': before the main color'); assert.ok(n === 'funnel' || c.includes('#1a9ab8'), n + ': the others take the main color'); }
  }
  assert.ok(!html('column', undefined, {}, OWN).includes(OWN.North), 'a chart nobody formatted has one color, as before'); assert.ok(html('column', { grid: false }, {}, OWN).includes(OWN.North));
  const r = V.render(Object.assign(views(OWN).stacked, { style: { highlight: 'South' } })); assert.ok(r.legend.includes(pale) && r.legend.includes(S.GREY), 'the legend shows the same colors');
  const falls = html('waterfall', { numbers: 'full' }), was = html('waterfall'), inks = (s) => [...new Set(s.match(/fill="#[0-9a-f]+"/gi))].sort(); assert.deepEqual(inks(falls), inks(was), 'up and down keep their colors');
});

test('Highlight names only what the rows show, in the order of the drawing', () => {
  const vm = views().lines; vm.domains = { Region: R }; assert.deepEqual(V.can(vm).values.map((x) => x.v).sort(), ['East', 'North', 'South'], 'a value seen before, that is not in the rows, is not named');
  assert.deepEqual(V.can(views().pie).values.map((x) => x.v), R, 'large first'); assert.deepEqual(V.can(views().column).values.map((x) => x.name), [...R].sort());
  const mine = views().column; mine.groups = mine.groups.slice(1, 3); assert.deepEqual(V.can(mine).values.map((x) => x.v), ['East', 'South']);
  const days = view('bar', { cols: [Month], rows: [Sales] }, byM()), v = V.can(days).values; assert.deepEqual(v[0], { v: '2026-01-01', name: 'Jan 2026' }); assert.ok(V.render(Object.assign(days, { style: { highlight: '2026-01-01' } })).html.includes(S.GREY));
  const many = view('bar', { cols: [d('Shop')], rows: [Sales] }, Array.from({ length: 300 }, (_, i) => ({ v: { Shop: 'Shop ' + i }, m: { Sales: i + 1 } }))); assert.equal(V.can(many).values.length, 200);
  assert.deepEqual(V.can(Object.assign(views().column, { style: { highlight: 'North' } })).values.length, 5, 'the panel keeps all of them while one is chosen');
  for (const n of ['column', 'lines', 'pie', 'treemap', 'sunburst', 'scatter', 'funnel']) assert.equal(see(n, { highlight: 'Atlantis' }), see(n), n + ': a value that is not here turns nothing grey');
});

test('what people wrote is text in the chart', () => {
  const bad = '<b>"x', st = { line: { value: 900000, label: bad }, axis: bad, unit: bad, prefix: '<i>', labels: 'on', numbers: 'full' };
  for (const n of NAMES) { const s = see(n, st); assert.ok(!s.includes('<b>"x') && !s.includes('<i>'), n); }
  assert.match(html('column', st), /&lt;b&gt;&quot;x/);
});

test('a reference line above the data grows the axis, stands upright on lying bars, and only lines and points may leave zero', () => {
  for (const n of ['column', 'line', 'area', 'dual', 'scatter']) { const s = html(n, { line: { value: 2600000, label: 'Goal' } }); assert.ok(top(s) >= 2.6 && top(html(n)) < 2.6, n); assert.match(s, /stroke-dasharray/); assert.ok(s.includes('Goal')); }
  const [, x1, x2] = /<line x1="([\d.]+)" x2="([\d.]+)"[^>]*class="vz-trend"/.exec(html('hbar', { line: { value: 900000, label: 'Goal' } })); assert.equal(x1, x2);
  const zero = (s) => />\$0</.test(s); assert.ok(zero(html('line'))); assert.ok(!zero(html('line', { from: 'fit' }))); assert.ok(zero(html('column', { from: 'fit' })));
  const two = html('two', { line: { value: 900000, label: 'Goal' } }); assert.equal(count(two, 'Goal'), 1, 'it is about the first measure');
});

test('numbers are written alike on the marks, the axis and under the mouse, a percent stays a percent, and nothing is remembered', () => {
  const st = { numbers: 'full', prefix: '€', unit: 'pcs', labels: 'on' }, s = see('column', st); assert.ok(count(s, '€1,284,300 pcs') >= 2); assert.ok(s.includes('€1,000,000<') && !s.includes('$'), 'the axis leaves out the unit');
  const dual = see('dual', st); assert.ok(!/€[\d.]+%|% pcs/.test(dual)); assert.ok(!/€1,200(?!,)/.test(see('scatter', st)), 'orders are not in euros');
  const before = see('column'); see('column', st); assert.equal(see('column'), before);
  assert.ok(html('column', { decimals: 0 }).includes('$500K') && html('line', { from: 'fit', decimals: 0 }).match(/text-anchor="end">\$[\d.KM]+</g).every((x, i, a) => a.indexOf(x) === i), 'no two marks of an axis read the same');
});

test('a dashboard puts the legend below the chart or leaves it out, and the drawing makes room for it', async () => {
  const el = (h) => { const e = { clientWidth: 420, clientHeight: h, innerHTML: '', setAttribute() {}, classList: { add() {}, remove() {} }, get firstChild() { return { offsetHeight: 20 }; } }; return e; };
  const had = {}, fake = { window: { addEventListener() {} }, document: { addEventListener() {}, body: { appendChild() {} } }, getComputedStyle: () => ({}) }; for (const k of Object.keys(fake)) { had[k] = Object.getOwnPropertyDescriptor(globalThis, k); globalThis[k] = fake[k]; }
  try {
    const model = { fields: [{ name: 'month', type: 'date', role: 'dimension', label: 'Month' }, { name: 'region', type: 'string', role: 'dimension', label: 'Region', colors: OWN }, { name: 'sales', type: 'number', role: 'measure', agg: 'sum', format: 'money', label: 'Sales' }], calcs: [] };
    const run = async (id, spec) => byMR().map((g) => spec.dims.map((x) => (x.col === 'month' ? g.v.Month : g.v.Region)).concat(g.m.Sales)), board = require('../viz/board.js').create({ models: { m1: model }, run, today: '2026-12-15' });
    const state = { mark: 'bar', sh: { cols: [{ id: 'a', f: 'c:month', level: 'month' }], rows: [{ id: 'b', f: 'c:sales', agg: 'sum' }], color: [{ id: 'c', f: 'c:region' }] } }, high = (e) => Number(/<svg class="vz"[^>]*height="([\d.]+)"/.exec(e.innerHTML)[1]);
    const draw = async (style) => { const e = el(300); board.draw(e, { id: 'x' + JSON.stringify(style), style, view: { model: 'm1', state } }); for (let i = 0; i < 20 && !e.innerHTML.includes('<svg'); i++) await new Promise((ok) => setImmediate(ok)); return e; };
    const plain = await draw(), low = await draw({ legend: 'bottom' }), off = await draw({ legend: 'off' }), hot = await draw({ highlight: 'South' });
    assert.match(plain.innerHTML, /dxb-top.*vz-legend.*<svg/s); assert.ok(!plain.innerHTML.includes('dxb-bot')); assert.match(low.innerHTML, /<svg.*dxb-bot.*vz-legend/s); assert.ok(!low.innerHTML.includes('dxb-top')); assert.ok(!off.innerHTML.includes('vz-legend'));
    assert.ok(high(off) > high(low) && high(low) + 20 <= 300, 'the card keeps its height'); assert.ok(hot.innerHTML.includes(S.GREY) && hot.innerHTML.includes(OWN.North + S.PALE), 'the format of the block reaches the drawing');
  } finally { for (const k of Object.keys(fake)) if (had[k]) Object.defineProperty(globalThis, k, had[k]); else delete globalThis[k]; }
});
