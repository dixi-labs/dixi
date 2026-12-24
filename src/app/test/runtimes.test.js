// How long refreshes take: the median, what counts as slow, and what the book keeps.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const RT = require('../reports/runtimes.js');
const NOW = Date.parse('2026-12-20T10:00:00Z'), H = 3600000;
const run = (i, sec, result, id) => ({ id: id || 'a', batDau: NOW - i * H - sec * 1000, xong: NOW - i * H, giay: Math.round(sec), ket: result || 'ok' });

test('median, slowest and errors; a stopped run is neither', () => {
  const s = RT.stats([run(6, 3), run(5, 2), run(4, 0.4, 'loi'), run(3, 4), run(2, 9, 'dung'), run(1, 3)], NOW, 0);
  assert.deepEqual([s.median, s.slowest, s.errors, s.count, s.runs.length, s.slow], [3000, 4000, 1, 5, 6, null]);
  assert.equal(RT.stats([run(24 * 40, 3)], NOW, 0).count, 0, 'older than 30 days');
});
test('slow: 3 times the median of the runs before AND a minute more', () => {
  const five = (sec) => [6, 5, 4, 3, 2].map((i) => run(i, sec));
  assert.equal(RT.stats([...five(1), run(1, 9)], NOW, 0).slow, null, 'nine seconds is not a problem');
  assert.equal(RT.stats([...five(100), run(1, 250)], NOW, 0).slow, null, 'less than 3 times');
  const s = RT.stats([...five(60), run(1, 200)], NOW, 0);
  assert.equal(s.slow.usual, 60000); assert.equal(RT.slowText(s.slow), 'Took 3 min 20 s. The median is 60 s.');
  assert.equal(RT.stats([...five(60), run(1, 200), run(0, 61)], NOW, 0).slow, null, 'the next normal run ends it');
  assert.equal(RT.stats([...five(60).slice(1), run(1, 900)], NOW, 0).slow, null, 'too few runs to know what is usual');
  assert.equal(RT.stats([...five(60), run(1, 200, 'loi')], NOW, 0).slow, null, 'a failed run is reported as failed');
});
test('a run that is still going is compared too', () => {
  const ds = [6, 5, 4, 3, 2].map((i) => run(i, 60));
  assert.equal(RT.stats(ds, NOW, NOW - 100000).slow, null);
  assert.match(RT.slowText(RT.stats(ds, NOW, NOW - 600000).slow), /^Running for 10 min\. /);
});
test('slower than before: the last five runs against the ones before them', () => {
  const ds = (a, b) => [10, 9, 8, 7, 6].map((i) => run(i, a)).concat([5, 4, 3, 2, 1].map((i) => run(i, b)));
  assert.deepEqual(RT.stats(ds(20, 45), NOW, 0).rising, { from: 20000, to: 45000 });
  assert.equal(RT.stats(ds(2, 5), NOW, 0).rising, null); assert.equal(RT.stats(ds(100, 120), NOW, 0).rising, null);
});
test('a busy report does not push the others out of the book', () => {
  const ds = [run(900, 1, 'ok', 'rare'), ...Array.from({ length: 700 }, (_, i) => run(800 - i, 1, 'ok', 'busy'))], k = RT.keep(ds, 400, 100);
  assert.equal(k.length, 401); assert.equal(k[0].id, 'rare'); assert.equal(k[400], ds[700]);
});
test('durations as text', () => {
  assert.deepEqual([0, 400, 9960, 89000, 90000, 200000, 5400000, 7500000, null].map(RT.dur), ['0 s', '0.4 s', '10 s', '89 s', '1 min 30 s', '3 min 20 s', '1 h 30 min', '2 h 5 min', '—']);
});
