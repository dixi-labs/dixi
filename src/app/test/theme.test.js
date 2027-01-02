// The theme of a dashboard (viz/style.ts, skin): its colors for every reader, on light and dark cards, and what it does to every sample
// chart and to every drawing of Explore. Without a theme nothing changes, to the letter.
//
//   cd build && node --test test/theme.test.js
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../builder/charts.js');
const L = require('../query/look.js');
const S = require('../viz/style.js');
const V = require('../viz/viz.js');
const { views } = require('./lib/views.js');

const NAMES = Object.keys(views()), OWN = { North: '#1f9d63' }, BRANDS = ['#1f9d63', '#ffd400', '#000000', '#ffffff', '#c2372f', '#4c3fe0', '#808080', '#0b2545'];
const PALS = S.THEME.colors.slice(1).map((c) => [c, S.skin({ colors: c }, '#0e7c66')]), GOOD = '#12805c', BAD = '#c2372f';
/** The colors Dixi draws with when there is no theme. None of them may be left in a chart with one. */
const DIXI = /#4c3fe0|#ff6a3d|#f0612e|#1a9ab8|#c98a00|rgb\(76,63,224\)|rgb\(228,225,252\)|#e4572e/i;
const see = (name, more, own) => { const vm = Object.assign(views(own)[name], more), r = V.render(vm); return [r.html, r.legend, r.marks.map((g) => V.tooltip(vm, g)).join('')].join('\n'); };
const sample = (chart, skin, style) => C.renderBlock({ chart, title: 'Net sales', meta: { note: 'x' }, style }, 620, 320, skin);
const pairs = (p) => p.flatMap((a, i) => p.slice(i + 1).map((b, k) => [a, b, k === 0]));

test('every color of every theme is seen on a light and on a dark card, also the ones for a seventh value and more', () => {
  for (const [name, k] of PALS.concat(BRANDS.map((b) => ['brand ' + b, S.skin({ colors: 'company' }, b)]))) {
    assert.ok(k.colors.length >= 13 && new Set(k.colors).size === k.colors.length, name + ' has no color twice'); for (const c of k.colors) assert.equal(L.hard(c), '', name + ' ' + c);
    const main = /--brand:(#[0-9a-f]{6})/.exec(k.css)[1], on = /--dx-on:(#\w+)/.exec(k.css)[1]; assert.equal(L.hard(main, 3), '', name + ': the lines and words in the main color'); assert.ok(L.contrast(main, on === '#fff' ? '#ffffff' : on) >= 3.5, name + ': the word on the main color');
  }
});

test('neighbors look different to a color-blind reader in every theme, and in the safe one every two colors do', () => {
  for (const c of S.THEME.colors) for (const b of c === 'company' ? BRANDS : ['']) for (const [x, y, near] of pairs(S.palette({ colors: c }, b).map((p) => p[0]))) {
    if (near) assert.ok(S.apart(x, y) >= 8, `${c} ${b}: ${x} beside ${y} ${S.apart(x, y)}`);
    if (c === 'safe') assert.ok(S.apart(x, y) >= 10, `${x} and ${y} ${S.apart(x, y)}`);
  }
  for (const c of ['ocean', 'earth', 'sunset', 'safe']) for (const [x] of S.PALETTES[c]) for (const g of [GOOD, BAD]) assert.ok(L.near(x, g) === false, x + ' is not taken for good or bad');
});

test('company: the brand color comes first, a shade nobody can see is changed, and without a brand color the drawings keep theirs', () => {
  assert.deepEqual(S.palette({ colors: 'company' }, '#0b6e4f')[0], ['#0b6e4f', 'Brand color']); const pale = S.palette({ colors: 'company' }, '#ffff00')[0][0]; assert.notEqual(pale, '#ffff00'); assert.equal(L.hard('#ffff00'), 'light');
  for (const b of ['', undefined, 'red']) { const k = S.skin({ colors: 'company', text: 'large' }, b); assert.deepEqual([k.colors, k.size], [null, 1.2]); assert.doesNotMatch(k.css, /--brand/); assert.deepEqual(S.palette({ colors: 'company' }, b), S.PALETTES.dixi); }
});

test('without a theme every chart is as it always was, to the letter', () => {
  for (const t of [null, undefined, {}]) assert.equal(S.skin(t, '#0e7c66'), null);
  for (const t of C.TYPES) assert.equal(sample(t.id, null), sample(t.id), t.id);
  for (const n of NAMES) for (const own of [undefined, OWN]) assert.equal(see(n, { pal: null }, own), see(n, {}, own), n);
  for (const t of [{ corners: 'square' }, { font: 'arial' }, { border: false }]) { const k = S.skin(t); assert.deepEqual([k.colors, k.size], [null, 1]); for (const x of C.TYPES) assert.equal(sample(x.id, k), sample(x.id), x.id + ': cards and font are the page, not the drawing'); }
});

test('the colors of a theme reach every sample chart and every drawing, and nothing of Dixi is left between them', () => {
  const still = [], INK = ['table', 'sparktable', 'kpi', 'note', 'header', 'filter', 'detail', 'variance'];      // a variance chart is all good and bad
  for (const [name, k] of PALS) {
    for (const t of C.TYPES) { const h = sample(t.id, k); assert.doesNotMatch(h, /NaN|undefined/, t.id); assert.doesNotMatch(h.replace(/--brand-2:[^;"]*/, ''), DIXI, name + ' ' + t.id); if (h === sample(t.id)) still.push(t.id); }
    for (const n of NAMES) { const h = see(n, { pal: k.colors }); assert.doesNotMatch(h, /NaN|undefined/, n); assert.doesNotMatch(h, DIXI, name + ' ' + n); if (!['table', 'kpi', 'kpiline'].includes(n)) assert.notEqual(h, see(n), name + ' ' + n); }
  }
  assert.deepEqual([...new Set(still)].filter((x) => !INK.includes(x)), [], 'only charts of words and numbers, and of good and bad, have no color to change');
});

test('good and bad stay green and red in every theme, with a sign or an arrow beside them', () => {
  for (const [name, k] of PALS) {
    for (const t of ['waterfall', 'variance']) { const plain = sample(t), h = sample(t, k); for (const c of [GOOD, BAD]) { assert.ok(h.includes(c)); assert.equal(h.split(c).length, plain.split(c).length, name + ' ' + t); } }
    assert.match(sample('variance', k), />\+\$85.*>-\$78/); assert.match(sample('waterfall', k, { labels: 'on' }), />\+\$96.*>-\$22/); const n = see('kpiline', { pal: k.colors }); assert.match(n, /class="[^"]*vz-good/); assert.match(n, /[▲▼+−]/);
    for (const c of [GOOD, BAD]) assert.ok(!k.colors.includes(c));
  }
});

test('North keeps the color the model gives it in every chart, every theme, and highlighted; the highlight comes before the main color and the theme', () => {
  const by = Object.keys(views()).filter((n) => !['area', 'line', 'percent', 'dual', 'two', 'scaled', 'kpi', 'kpiline', 'table', 'heat', 'cohort', 'curves', 'map', 'areas', 'gantt', 'box', 'waterfall', 'steps', 'bullet', 'gauge'].includes(n));
  assert.ok(by.length >= 10, by.join()); const fill = (h, c) => new RegExp('(fill|stroke|background)(="|:)' + c, 'i').test(h);
  for (const [name, k] of PALS) for (const n of by) {
    assert.ok(fill(see(n, { pal: k.colors }, OWN), OWN.North), name + ' ' + n);
    const o = V.can(views(OWN)[n]).options; if (!o.highlight) continue;
    assert.ok(fill(see(n, { pal: k.colors, style: { highlight: 'North' } }, OWN), OWN.North), name + ' ' + n + ' highlighted'); assert.ok(fill(see(n, { pal: k.colors, style: { highlight: 'South' } }, OWN), OWN.North + S.PALE), name + ' ' + n + ': drawn lighter, not grey');
  }
  const [, k] = PALS[0], col = (style) => see('column', { pal: k.colors, style }); assert.ok(fill(col({}), k.colors[0])); assert.ok(fill(col({ color: '#c2418f' }), '#c2418f') && !fill(col({ color: '#c2418f' }), k.colors[0])); const lit = col({ highlight: 'North', color: '#c2418f' }); assert.ok(fill(lit, '#c2418f') && fill(lit, S.GREY));
});

test('large and small text: the drawing is made for the room it has, so nothing is cut or stretched', () => {
  for (const [text, k] of [['large', 1.2], ['small', 0.9]]) for (const t of C.TYPES) {
    const h = sample(t.id, S.skin({ text })), w = Math.floor(620 / k), at = `<div class="dx-z" style="zoom:${k};width:${w}px;height:${Math.floor(320 / k)}px">`;
    assert.ok(h.startsWith(at), t.id); assert.equal(h.slice(at.length, -6), C.renderBlock({ chart: t.id, title: 'Net sales', meta: { note: 'x' } }, w, Math.floor(320 / k)), t.id + ': the same chart, drawn for fewer pixels');
  }
});

test('a number in a colored cell is read on every shade, also on a dark page', () => {
  for (const pal of [null].concat(PALS.map((p) => p[1].colors))) for (const n of ['heat', 'cohort']) {
    const cells = [...see(n, { pal }).matchAll(/background:(rgb\([\d,]+\));color:(#\w+)/g)]; assert.ok(cells.length > 10, n + ': every colored cell says the color of its number');
    for (const [, bg, ink] of cells) { const c = '#' + bg.match(/\d+/g).map((x) => ('0' + Number(x).toString(16)).slice(-2)).join(''); assert.ok(L.contrast(c, ink === '#fff' ? '#ffffff' : ink) >= 2.9, `${n} ${c} ${ink} ${L.contrast(c, ink === '#fff' ? '#ffffff' : ink)}`); }
  }
});
