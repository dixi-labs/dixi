'use strict';
// viz/trend.js: the line through points, its range and its words. The figures are checked against published ones: Student's t
// table, Anscombe's first data set and the Longley-style results of any statistics package for the same points.
const test = require('node:test');
const assert = require('node:assert/strict');
const R = require('../viz/trend.js'), V = require('../viz/viz.js');
const near = (a, b, e) => assert.ok(Math.abs(a - b) < (e || 1e-6), `${a} ≈ ${b}`);
const d = (id, o) => Object.assign({ id, f: id, kind: 'd', label: id }, o), m = (id, o) => Object.assign({ id, f: id, kind: 'm', label: id, fmt: 'number', adds: true }, o);
const month = d('month', { level: 'month', seq: true }), at = (i) => `${2024 + Math.floor(i / 12)}-${String(i % 12 + 1).padStart(2, '0')}-01`;
const draw = (mark, sh, groups, o) => { const r = V.render(Object.assign({ mark, groups, shelves: Object.assign({ cols: [], rows: [], color: [], size: [], label: [], detail: [], tooltip: [] }, sh), labels: false, fit: 'width', width: 900, height: 420, analytics: [{ t: 'trend', band: true, by: true }], today: '2030-01-01' }, o)); assert.doesNotMatch(r.html, /NaN|Infinity|undefined/); return r; };
const text = (r) => r.html.replace(/<svg.*?<\/svg>/s, '').replace(/<[^>]+>/g, ' ').replace(/&lt;/g, '<').replace(/\s+/g, ' ').trim();

test('Student t: the values of the printed table', () => {
  for (const [df, t] of [[1, 12.706205], [2, 4.302653], [5, 2.570582], [9, 2.262157], [30, 2.042272], [120, 1.97993]]) { near(R.tCrit(df), t, 1e-5); near(R.tProb(t, df), 0.05, 1e-6); }
  near(R.tCrit(10, 0.01), 3.169273, 1e-5); near(R.tProb(0, 7), 1); assert.equal(R.tProb(Infinity, 7), 0); near(R.tCrit(1e6), 1.959966, 1e-4);
});
test('Anscombe I: slope, intercept, correlation, R², p and the 95% range', () => {
  const x = [10, 8, 13, 9, 11, 14, 6, 4, 12, 7, 5], y = [8.04, 6.95, 7.58, 8.81, 8.33, 9.96, 7.24, 4.26, 10.84, 4.82, 5.68], f = R.fit(x.map((v, i) => [v, y[i]]));
  near(f.b, 0.5000909, 1e-6); near(f.a, 3.0000909, 1e-6); near(f.r, 0.8164205, 1e-6); near(f.r2, 0.6665425, 1e-6); near(f.p, 0.00216963, 1e-7); assert.equal(f.n, 11);
  near(f.lo, 0.2333701, 1e-5); near(f.hi, 0.7668117, 1e-5);          // 0.5000909 ± 2.262157 × 0.1179055
  near(f.at(9), 7.5009091, 1e-6); const w = f.band(9); near(w[1] - w[0], 2 * 2.262157 * 1.236603 / Math.sqrt(11), 1e-4); assert.ok(f.band(14)[1] - f.band(14)[0] > w[1] - w[0], 'wider away from the middle');
});
test('edges: perfect lines, equal values, equal places, few points, huge and tiny numbers', () => {
  let f = R.fit([[0, 1], [1, 3], [2, 5]]); assert.deepEqual([f.b, f.r2, f.p, f.serial], [2, 1, 0, false]); near(f.lo, 2); near(f.hi, 2);
  f = R.fit([[0, 0.1], [1, 0.1], [2, 0.1]]); assert.ok(f.flat); assert.equal(f.r2, undefined); near(f.at(5), 0.1);
  assert.equal(R.fit([[1, 1], [1, 2], [1, 3]]).why, 'same'); assert.equal(R.fit([[1, 1], [2, 2]]).why, 'few'); assert.equal(R.fit([]).n, 0);
  assert.equal(R.fit([[0, 1], [1, NaN], [2, 3], [3, 4]]).n, 3);
  f = R.fit([[20000, 1e12 + 1], [20001, 1e12 + 2], [20002, 1e12 + 4], [20003, 1e12 + 4]]); near(f.b, 1.1, 1e-3);
  f = R.fit([[0, 1e-9], [1, 2e-9], [2, 3.2e-9]]); assert.ok(!f.flat); near(f.b * 1e9, 1.1, 1e-9);
});
test('constant growth: 10% every period is 10%, and values that are not above 0 are refused', () => {
  const f = R.fit([0, 1, 2, 3, 4, 5].map((i) => [i, 100 * 1.1 ** i * (i % 2 ? 1.001 : 0.999)]), 'exp'); near(Math.exp(f.b) - 1, 0.1, 1e-3); near(f.at(5), 161, 0.5); assert.ok(f.band(5)[0] > 0);
  assert.equal(R.fit([[0, 1], [1, 0], [2, 3]], 'exp').why, 'positive');
});
test('neighbors that move together are named: the range is too narrow then', () => {
  const wave = Array.from({ length: 40 }, (_, i) => [i, i + 10 * Math.sin(i / 5)]); assert.equal(R.fit(wave, '', true).serial, true); assert.equal(R.fit(wave).serial, false, 'only in time');
  assert.equal(R.fit(wave.map(([x], i) => [x, x + (i % 2 ? 3 : -3) + (i % 5)]), '', true).serial, false);
});
test('a missing month is a step of two, and the month that is not over takes no part', () => {
  const v = [10, 20, 30, null, 50, 60, 5], gs = v.map((y, i) => ({ v: { month: at(i) }, m: { v: y } })).filter((g) => g.m.v !== null);
  let t = text(draw('line', { cols: [month], rows: [m('v')] }, gs, { today: '2024-07-15' }));
  assert.match(t, /Trend: \+10 per month\. 95% confidence range: \+10 to \+10\. R² 1\.00, p < 0\.001, 5 points\./); assert.match(t, /left out: 1\./);
  t = text(draw('line', { cols: [month], rows: [m('v')] }, gs, { today: '2024-09-15' })); assert.doesNotMatch(t, /left out/); assert.match(t, /6 points\. The range includes 0: these points show no clear direction\./);
  t = text(draw('bar', { cols: [month], rows: [m('v', { fmt: 'pct' })] }, gs.slice(0, 3).map((g) => ({ v: g.v, m: { v: g.m.v / 1e6 } })))); assert.match(t, /Trend: \+0\.001% per month/, 'a small slope is not 0');
});
test('one line for each color, of the color; stacked columns have one, of their totals', () => {
  const gs = []; for (let i = 0; i < 12; i++) for (const [r, s] of [['North', 5], ['South', -2]]) gs.push({ v: { month: at(i), r }, m: { v: 100 + s * i + (i % 3) } });
  const sh = { cols: [month], rows: [m('v')], color: [d('r')] }, two = draw('line', sh, gs), one = draw('line', sh, gs, { analytics: [{ t: 'trend' }] });
  assert.match(text(two), /North Trend: \+\d.*South Trend: -\d/); assert.equal((two.html.match(/<polygon/g) || []).length, 2); assert.equal((two.html.match(/stroke-dasharray="6 4"/g) || []).length, 2);
  assert.equal((one.html.match(/stroke-dasharray="6 4"/g) || []).length, 1); assert.doesNotMatch(one.html, /<polygon/); assert.match(one.html, /Trend \+1\.\d+ per month/);
  assert.equal((draw('bar', sh, gs).html.match(/stroke-dasharray="6 4"/g) || []).length, 1); assert.match(text(draw('bar', sh, gs)), /Trend: \+3\.\d+ per month/);
  const many = []; for (let r = 0; r < 12; r++) for (let i = 0; i < 5; i++) many.push({ v: { month: at(i), r: 'S' + r }, m: { v: r * i + i % 2 } }); assert.match(text(draw('line', sh, many)), /not described: 4\./);
});
test('refused in words where a line means nothing', () => {
  const gs = ['a', 'b', 'c', 'd'].map((s, i) => ({ v: { s }, m: { v: i } })), no = (sh, g, re, mark, o) => { const r = draw(mark || 'line', sh, g, o); assert.match(text(r), re); assert.doesNotMatch(r.html, /stroke-dasharray="6 4"/); };
  no({ cols: [d('s')], rows: [m('v')] }, gs, /points that follow each other/);
  no({ rows: [d('s')], cols: [m('v')] }, gs, /runs from left to right/, 'bar');
  no({ cols: [d('s', { level: 'weekday', seq: true })], rows: [m('v')] }, [1, 2, 3, 4].map((s) => ({ v: { s }, m: { v: s } })), /come round again/);
  no({ cols: [Object.assign({}, month, { sort: 'md' })], rows: [m('v')] }, [0, 1, 2, 3].map((i) => ({ v: { month: at(i) }, m: { v: i } })), /Remove the sorting/);
  no({ cols: [month], rows: [m('v')] }, [0, 1].map((i) => ({ v: { month: at(i) }, m: { v: i } })), /at least 3 points\. Here there are 2/);
  no({ cols: [month], rows: [m('v')] }, [0, 1, 2, 3].map((i) => ({ v: { month: at(i) }, m: { v: i } })), /needs values above 0/, 'line', { analytics: [{ t: 'trend', fit: 'exp' }] });
  assert.match(text(draw('line', { cols: [month], rows: [m('v')] }, [0, 1, 2, 3].map((i) => ({ v: { month: at(i) }, m: { v: 7 } })))), /All 4 points have the same value: there is no trend/);
});
test('scatter: correlation, a slope for a step of the axis, and the warning about causes', () => {
  const gs = Array.from({ length: 30 }, (_, i) => ({ v: { s: 'S' + i, r: i % 2 ? 'x' : 'y' }, m: { disc: i / 100, v: 1000 - 20 * i + (i % 4) * 15 } })), sh = { cols: [m('disc', { fmt: 'pct' })], rows: [m('v')], detail: [d('s')] };
  const t = text(draw('circle', sh, gs)); assert.match(t, /Trend: -\d+\.\d* for each additional 5\.0% of disc|Trend: -\d+(\.\d+)? for each additional \d+(\.\d)?% of disc/); assert.match(t, /Correlation -0\.99, R² 0\.99, p < 0\.001, 30 points\. Moving together does not prove/);
  assert.equal((draw('circle', Object.assign({ color: [d('r')] }, sh), gs).html.match(/<polygon/g) || []).length, 2);
  assert.doesNotMatch(text(draw('circle', sh, gs, { height: 200 })), /does not prove/, 'a small card gets the figures only');
});
