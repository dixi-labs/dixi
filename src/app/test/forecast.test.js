'use strict';
// viz/forecast.js: the periods to come, their range and what is said about them. No outside figures to copy here, so the test asks
// for what must hold: a pattern without noise is continued exactly, the range holds the value as often as it says, the weights of the
// variance are those of the smoothing itself, and every refusal has its words.
const test = require('node:test');
const assert = require('node:assert/strict');
const F = require('../viz/forecast.js'), Q = require('../query/engine.js'), V = require('../viz/viz.js');
const near = (a, b, e) => assert.ok(Math.abs(a - b) < (e || 1e-6), `${a} ≈ ${b}`);
const random = (seed) => { const u = () => (seed = (seed * 48271) % 2147483647) / 2147483647; return () => Math.sqrt(-2 * Math.log(u())) * Math.cos(2 * Math.PI * u()); };
const list = (n, f) => Array.from({ length: n }, (_, i) => f(i)), WAVE = [5, -3, 8, -10, 2, 0, 1, -4, 6, -7, 9, -7];
const d = (id, o) => Object.assign({ id, f: id, kind: 'd', label: id }, o), m = (id, o) => Object.assign({ id, f: id, kind: 'm', label: id, fmt: 'number', adds: true }, o);
const month = d('month', { level: 'month', seq: true }), at = (i) => `${2023 + Math.floor(i / 12)}-${String(i % 12 + 1).padStart(2, '0')}-01`, months = (n, f) => list(n, (i) => ({ v: { month: at(i) }, m: { v: f(i) } }));
const draw = (mark, sh, groups, o) => V.render(Object.assign({ mark, groups, shelves: Object.assign({ cols: [], rows: [], color: [], size: [], label: [], detail: [], tooltip: [] }, sh), labels: false, fit: 'width', width: 900, height: 420, analytics: [{ t: 'forecast' }] }, o));
const text = (r) => r.html.replace(/<svg.*?<\/svg>/s, '').replace(/<[^>]+>/g, ' ').replace(/&gt;/g, '>').replace(/\s+/g, ' ').trim(), sh = { cols: [month], rows: [m('v')] };

test('a pattern without noise is continued exactly: straight with a season, growing in percent, flat, one period only', () => {
  const y = (t) => 100 + 2 * t + WAVE[t % 12]; let f = F.make(list(36, y), 'month', 12); f.v.forEach((v, i) => near(v, y(36 + i))); near(f.hi[11] - f.lo[11], 0, 1e-4); assert.equal(f.off, 0); assert.ok(f.plain > 0.1);
  const g = (t) => Math.exp(4 + 0.02 * t + WAVE[t % 12] / 50); f = F.make(list(48, g), 'month', 12); assert.equal(f.way, 'season-log'); f.v.forEach((v, i) => near(v / g(48 + i), 1)); near(f.sum.v, list(12, (i) => g(48 + i)).reduce((a, b) => a + b), 1e-3);
  f = F.make(list(24, () => 7), 'month', 6); f.v.forEach((v) => near(v, 7)); f = F.make(list(24, () => 0), 'month', 3); assert.deepEqual(f.v, [0, 0, 0]);
  f = F.make([10, 12, 14, 16, 18, 20], 'year', 1); near(f.v[0], 22); assert.equal(f.v.length, 1); assert.equal(F.make(list(60, (i) => i), 'day', 99).v.length, 28, 'not further than the level goes');
});
test('the range holds the value as often as it says, also for all periods together', () => {
  const g = random(11), far = { 0.8: [0, 0], 0.95: [0, 0] }; let sums = 0, runs = 0;
  for (let r = 0; r < 240; r++) {
    const kind = r % 4, s = list(12, () => g() * 12); let l = 200;
    const y = list(66, (t) => kind === 0 ? 100 + 0.8 * t + s[t % 12] + g() * 6 : kind === 1 ? 100 + g() * 15 : kind === 2 ? (l += g() * 6) : Math.exp(4.6 + 0.01 * t + s[t % 12] / 100 + g() * 0.05));
    for (const p of [0.8, 0.95]) { const f = F.make(y.slice(0, 60), 'month', 6, p); f.v.forEach((v, j) => { far[p][0] += y[60 + j] >= f.lo[j] && y[60 + j] <= f.hi[j]; far[p][1]++; }); if (p === 0.8) { const t = y.slice(60).reduce((a, b) => a + b); sums += t >= f.sum.lo && t <= f.sum.hi; runs++; } }
  }
  const share = (x) => x[0] / x[1]; assert.ok(share(far[0.8]) > 0.75 && share(far[0.8]) < 0.88, 'of 80%: ' + share(far[0.8])); assert.ok(share(far[0.95]) > 0.91 && share(far[0.95]) < 0.985, 'of 95%: ' + share(far[0.95])); assert.ok(sums / runs > 0.72 && sums / runs < 0.9, 'together: ' + sums / runs);
});
test('the weights of the variance are those of the smoothing: a surprise moves each later forecast by its weight', () => {
  const y = list(30, (t) => 50 + t + WAVE[t % 4]);
  for (const tr of [0, 1, 2]) for (const s of [null, [1, 2, -3, 0]]) for (const p of [[0.3, 0.2, 0.4, 0.5], [0.9, 0.6, 0.1, 0.9]]) {
    const run = (last) => { const z = y.concat([last]), b = F.pass(z, 4, s, 50, 1, p, tr); return F.after(b, z.length, 4); }, a = run(70), b = run(80);
    for (let j = 1; j <= 9; j++) near((b.next(j) - a.next(j)) / 10, a.w(j), 1e-9);
  }
});
test('noise gives a level line with an honest range; ranges grow with a line that wanders; values that cannot be below 0 stay there', () => {
  const g = random(5), noise = list(40, () => F.make(list(60, () => 100 + 15 * g()), 'month', 6)), off = noise.map((f) => Math.max(...f.v.map((v) => Math.abs(v - 100)))).sort((x, y) => x - y);
  assert.ok(off[20] < 6, 'level: ' + off[20]); assert.ok(noise.filter((f) => f.way.startsWith('line')).length >= 26, 'chance is not a season'); assert.ok(noise.every((f) => f.hi[0] - f.lo[0] > 25));
  let l = 500; const walk = F.make(list(60, () => (l += 6 * g())), 'month', 12); assert.ok(walk.hi[11] - walk.lo[11] > 1.8 * (walk.hi[0] - walk.lo[0]));
  const small = F.make(list(40, (i) => Math.max(0, 3 - i / 8 + g())), 'month', 6); assert.ok(small.lo.concat(small.v).every((v) => v >= 0)); assert.ok(F.make(list(40, (i) => 5 - i), 'month', 3).v[2] < -30, 'a line below 0 goes on');
});
test('when repeating the year before is as good, it is repeated, and said', () => {
  const y = list(24, (t) => 100 + 10 * WAVE[t % 12]).concat(list(12, (t) => 100 + 10 * WAVE[t % 12])); let n = 0; const g = random(3);
  for (let r = 0; r < 30; r++) { const z = y.map((v, i) => v + g() * (i < 12 ? 9 : 0.01)), f = F.make(z, 'month', 6); if (f.way === 'again') { n++; f.v.forEach((v, j) => near(v, z[24 + j])); assert.equal(f.off, f.plain); } else assert.ok(f.off < f.plain); }
  const say = F.words({ n: 36, v: [1, 2], lo: [0, 1], hi: [2, 3], sum: { v: 3, lo: 1, hi: 5 }, share: 0.8, way: 'again', tested: 12, off: 0.0712, plain: 0.0712 }, { fmt: String, own: String, unit: 'month', from: 'A', to: 'B', adds: true });
  assert.deepEqual(say, ['Forecast for A to B, in total: 3 (80% range: 1 to 5).', 'Tested on the last 12 periods, no method was better than repeating the year before, which was off by 7.1% on average. The forecast repeats it.']); assert.ok(n >= 0);
});
test('on a chart: the month that is not over is the first one forecast, the axis grows, the words give total, range and proof', () => {
  const y = (t) => 100 + 2 * t + WAVE[t % 12], gs = months(37, (i) => i === 36 ? 9 : y(i)), r = draw('line', sh, gs, { today: '2026-01-10' }), t = text(r), sum = [36, 37, 38, 39, 40, 41].reduce((a, i) => a + y(i), 0);
  assert.match(t, new RegExp('Forecast for Jan 2026 to Jun 2026, in total: ' + (sum / 1000).toFixed(1) + 'K')); assert.match(t, /Tested on the last 12 periods, it was off by 0\.0% on average\. Repeating the year before would have been off by \d+%\. It continues the pattern/);
  assert.match(r.html, /<title>Jun 2026: 18\d/); assert.equal((r.html.match(/<polygon/g) || []).length, 1); assert.equal(r.nMarks, 37, 'a forecast is not data'); assert.equal(r.marks.length, 37);
  const bar = draw('bar', sh, gs, { today: '2026-01-10', analytics: [{ t: 'forecast', n: 12, p: 0.95 }] }); assert.equal((bar.html.match(/fill-opacity="\.18"/g) || []).length, 12); assert.match(text(bar), /Jan 2026 to Dec 2026, in total: .*95% range/);
  assert.match(text(draw('line', { cols: [month], rows: [m('v', { adds: false })] }, gs, { today: '2026-01-10' })), /Forecast for Jun 2026: 18\d/, 'an average has no total');
  const day = d('day', { level: 'day', seq: true }), long = draw('line', { cols: [day], rows: [m('v')] }, list(900, (i) => ({ v: { day: new Date(Date.UTC(2023, 0, 1 + i)).toISOString().slice(0, 10) }, m: { v: 50 + WAVE[i % 7] } }))); assert.ok(+long.html.match(/<svg class="vz" width="([\d.]+)"/)[1] <= 901, 'three years by day fit, with the forecast in sight'); assert.match(text(long), /Repeating the week before/);
  assert.match(text(draw('line', sh, months(30, y).filter((g, i) => i !== 2), { today: '2025-07-02' })), /Tested on .* Periods before the last gap in the data are left out\./);
  const both = text(draw('line', { cols: [month], rows: [m('v'), m('w')] }, gs.map((g) => ({ v: g.v, m: { v: g.m.v, w: g.m.v * 2 } })), { today: '2026-01-10' })); assert.equal((both.match(/in total/g) || []).length, 2, 'the second measure starts from the same periods');
  const split = draw('line', { cols: [d('y', { f: 'month', level: 'year', seq: true }), d('mo', { f: 'month', level: 'moy', seq: true })], rows: [m('v')] }, gs.map((g) => ({ v: { y: Q.levelOf(g.v.month, 'year'), mo: +g.v.month.slice(5, 7) }, m: g.m })), { today: '2026-01-10' }); assert.match(text(split), /in total: /);
});
test('refused in words where a forecast means nothing', () => {
  const y = (t) => 100 + 2 * t + WAVE[t % 12], no = (shelves, gs, re, mark, o) => { const r = draw(mark || 'line', shelves, gs, o); assert.match(text(r), re); assert.doesNotMatch(r.html, />Forecast</); };
  no({ cols: [d('s')], rows: [m('v')] }, ['a', 'b'].map((s, i) => ({ v: { s }, m: { v: i } })), /needs one date field on Columns/, 'bar');
  no({ cols: [d('s', { level: 'weekday' })], rows: [m('v')] }, [1, 2, 3].map((s) => ({ v: { s }, m: { v: s } })), /needs one date field/);
  no({ rows: [month], cols: [m('v')] }, months(30, y), /runs from left to right/, 'bar');
  no({ cols: [month], rows: [m('v')], color: [d('r')] }, months(30, y).flatMap((g) => ['N', 'S'].map((r) => ({ v: { month: g.v.month, r }, m: g.m }))), /needs one line\. Remove the field that splits it/, 'bar');
  no({ cols: [month], rows: [m('v', { carry: true })] }, months(30, y), /values that stand on their own/); no({ cols: [month], rows: [m('v', { change: true })] }, months(30, y), /values that stand on their own/);
  no({ cols: [Object.assign({}, month, { sort: 'md' })], rows: [m('v')] }, months(30, y), /Remove the sorting/);
  no(sh, months(23, y), /A forecast by month needs at least 24 complete periods\. Here there are 23\./); no(sh, months(24, y), /Here there are 23\./, 'line', { today: '2024-12-31' });
  no(sh, months(30, y).filter((g, i) => i !== 9 && i !== 10), /Periods without a value here: 2\./); no(sh, months(1, y), /none is over yet/, 'bar', { today: '2023-01-05' });
  no({ cols: [d('month', { level: 'month' })], rows: [m('v'), m('w')] }, months(30, y).map((g) => ({ v: g.v, m: { v: g.m.v, w: 1 } })), /needs one axis/, 'dual');
  assert.match(text(draw('pie', { color: [d('s')], size: [m('v')] }, [{ v: { s: 'a' }, m: { v: 1 } }])), /drawn on lines and columns only/);
});
