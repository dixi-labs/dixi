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
