// Template library quality bar: every app/builder/templates/*.json passes the layout rules in
// builder/layout.js (header, one filter row, one KPI row, rows fill 12 columns at one height, one question per
// block, no placeholder notes, enough content) and uses only chart types the library knows.
//
//   cd app && node --test test/templates.test.js
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const rules = require('../builder/layout.js');

test('a dropped block breaks no row up: it goes above or below, unless there is room beside the row', () => {
  const b = (id, w) => ({ id, w, h: 280 }), seated = (...l) => l.map((k, i) => ({ ...k, ...rules.seat(l)[i] })), y = (l) => l.map((k) => k.y);
  const four = ['a', 'b', 'c', 'd'].map((id) => b(id, 3)), all = seated(...four, b('u', 12), b('x', 12));
  assert.deepEqual(y(all), [0, 0, 0, 0, 73, 146]);
  for (const x of [0, 3, 9]) assert.deepEqual(y(rules.move(all, 5, { x, y: 0 })), [73, 73, 73, 73, 146, 0], 'above: the row moves down as one');
  assert.deepEqual(y(rules.move(all, 5, { x: 0, y: 73 })), [0, 0, 0, 0, 146, 73], 'below');
  assert.deepEqual(rules.move(seated(...four.slice(0, 3), b('u', 12), b('x', 3)), 4, { x: 9, y: 0 })[4], { x: 9, y: 0 }, 'it fits: 9 columns and 3');
  assert.deepEqual(rules.seat([]), []); assert.deepEqual(rules.add([b('x', 4)]), [{ x: 0, y: 0 }]);
});

test('Fill row spreads the widths over 12 columns in their proportion and makes none narrower', () => {
  const f = (...w) => rules.fill(w.map((x) => ({ w: x })));
  assert.deepEqual(f(3, 3, 3), [4, 4, 4]); assert.deepEqual(f(4), [12]); assert.deepEqual(f(5, 4), [7, 5]); assert.deepEqual(f(2, 2, 2, 2, 2), [3, 3, 2, 2, 2]); assert.deepEqual(f(6, 6), [6, 6]);
  for (let a = 1; a < 12; a++) for (let b = 1; a + b <= 12; b++) { const [x, y] = f(a, b); assert.ok(x + y === 12 && x >= a && y >= b, `${a}, ${b}`); }
});

test('the Builder edits on the drawn 12 columns down to 700 px; a report of that width still reflows', () => {
  const b = [{ chart: 'bar', w: 4, h: 240 }, { chart: 'line', w: 8, h: 240 }];
  assert.deepEqual(rules.fit(b, 860, true).blocks.map((x) => x.span), [4, 8]);
  assert.equal(rules.fit(b, 860).cols, 6); assert.equal(rules.fit(b, 690, true).cols, 6);
});
const charts = require('../builder/charts.js');

const DIR = path.join(__dirname, '..', 'builder', 'templates');
const files = fs.readdirSync(DIR).filter((f) => f.endsWith('.json'));

test('the template library is not empty', () => { assert.ok(files.length >= 10, `only ${files.length} templates`); });

for (const f of files) {
  test(`template ${f}`, () => {
    const t = JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8'));
    assert.equal(t.id + '.json', f, 'id must match the file name');
    const unknown = t.blocks.filter((b) => !charts.byId[b.chart]).map((b) => b.chart);
    assert.deepEqual(unknown, [], 'unknown chart types');
    assert.deepEqual(rules.check(t), []);
  });
}

test('the rules catch a bad layout', () => {
  const bad = { label: 'x', group: 'Sales', audience: 'x', description: 'x', useWhen: 'x', questions: ['a', 'b', 'c'],
    blocks: [{ chart: 'kpi', w: 4, h: 160, title: 'A' }, { chart: 'line', w: 6, h: 320, title: 'Sales | Profit · Orders' }] };
  const p = rules.check(bad).join('\n');
  assert.match(p, /page header/);
  assert.match(p, /fills 10 of 12/);
  assert.match(p, /uneven heights/);
  assert.match(p, /one block per metric/);
  assert.match(p, /KPI row mixes/);
});

test('fit: one layout reflows for laptop, tablet and phone', () => {
  const t = JSON.parse(fs.readFileSync(path.join(DIR, 'exec-overview.json'), 'utf8'));
  const spans = (w) => rules.fit(t.blocks, w).blocks.map((b) => b.span).join(',');
  // header · 4 KPI (3) · line 8 + donut 4 · hbar 6 + hbar 3 + bullet 3
  assert.equal(spans(1300), '12,3,3,3,3,8,4,6,3,3');
  assert.equal(spans(800), '6,3,3,3,3,6,6,6,3,3');   // KPI 2 + 2, big charts full width, two small ones side by side
  assert.equal(spans(390), '2,1,1,1,1,2,2,2,2,2');   // phone: KPI 2 a line, every chart full width
  for (const w of [1300, 800, 390]) {
    const f = rules.fit(t.blocks, w);
    let used = 0;                                    // every line is full: no holes at any width
    for (const b of f.blocks) { used += b.span; if (used > f.cols) throw new Error(`overflow at ${w}px`); if (used === f.cols) used = 0; }
    assert.equal(used, 0, `last line not full at ${w}px`);
  }
});

test('every template reflows without holes at tablet and phone widths', () => {
  for (const f of files) {
    const t = JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8'));
    for (const w of [1024, 768, 390]) {
      const r = rules.fit(t.blocks, w);
      let used = 0;
      for (const b of r.blocks) { if (used + b.span > r.cols) assert.fail(`${f} at ${w}px: a block does not fit its line`); used = (used + b.span) % r.cols; }
      assert.equal(used, 0, `${f} at ${w}px: the last line has a hole`);
    }
  }
});
