// cockpit-api/: one file per screen. The first file that answers wins, so an address must live in one file only.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const DIR = path.join(__dirname, '..', 'cockpit-api');
const files = fs.readdirSync(DIR).filter((f) => f !== 'index.js');
const read = (f) => fs.readFileSync(path.join(DIR, f), 'utf8');

test('cockpit-api: every file is loaded by index.js', () => {
  const index = read('index.js');
  for (const f of files) assert.ok(index.includes(`require('./${f}')`), `${f} is not in index.js`);
});

test('cockpit-api: an address is answered by one file only, and the head of that file names it', () => {
  const seen = new Map();
  for (const f of files) {
    const src = read(f), head = src.slice(0, src.indexOf('module.exports'));
    for (const a of new Set([...src.matchAll(/\bp === '(\/[^']+)'/g)].map((m) => m[1]))) {
      assert.ok(!seen.has(a), `${a} is in ${seen.get(a)} and in ${f}`);
      seen.set(a, f);
      assert.ok(head.includes(a), `${a} is missing from the head of ${f}`);
    }
  }
  assert.ok(seen.size > 40, `only ${seen.size} addresses found`);
});
