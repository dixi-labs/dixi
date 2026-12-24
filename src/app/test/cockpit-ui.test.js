// cockpit-ui/: the browser code of the cockpit is one program in several files, joined in the order of index.ts.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const DIR = path.join(__dirname, '..', 'cockpit-ui');
const ui = require('../cockpit-ui/index.js');

test('cockpit-ui: every file is in the list, says what it is, and parses on its own', () => {
  assert.deepEqual(fs.readdirSync(DIR).filter((f) => f.endsWith('.js') && f !== 'index.js').sort(), ui.FILES.slice().sort());
  for (const f of ui.FILES) {
    const s = fs.readFileSync(path.join(DIR, f), 'utf8');
    assert.match(s, /^\/\* .+ \*\/\r?\n/, f + ': the first line says what the file is');
    assert.doesNotThrow(() => new vm.Script(s, { filename: f }));
  }
  assert.doesNotThrow(() => new vm.Script(ui.CLIENT));
});

test('cockpit-ui: no function is defined twice — the later file would silently win', () => {
  const at = {};
  for (const f of ui.FILES) for (const m of fs.readFileSync(path.join(DIR, f), 'utf8').matchAll(/^ {2}(?:async )?function ([\w$]+)/gm)) (at[m[1]] = at[m[1]] || []).push(f);
  assert.deepEqual(Object.entries(at).filter(([, files]) => files.length > 1), []);
});

test('cockpit-ui: a hidden field is not shown, and Save works when no «several runs per day» choice is ticked', () => {
  assert.match(fs.readFileSync(path.join(DIR, 'cockpit.css'), 'utf8'), /\.field\[hidden\]\{display:none\}/);
  assert.doesNotMatch(ui.CLIENT, /\$\('#schKeep input:checked'\)\.value/, 'nothing ticked = null: Save stopped without a message');
});
