// filecache.js keeps parsed files, so the one thing it must never do is answer with what a file said before.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const filecache = require('../lib/filecache.js');
const atomic = require('../lib/atomic.js');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dixi-filecache-'));
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));
const f = path.join(dir, 'a.json');
const rest = () => new Promise((r) => setTimeout(r, 160));

test('a file rewritten at once, with the same length, is read again', () => {
  for (let i = 0; i < 200; i++) { atomic.writeFile(f, JSON.stringify({ n: 100 + i })); assert.equal(filecache.json(f).n, 100 + i); }
  for (let i = 0; i < 200; i++) { fs.writeFileSync(f, JSON.stringify({ n: 100 + i })); assert.equal(filecache.json(f).n, 100 + i); }
});

test('an unchanged file is parsed once; a change after that is seen', async () => {
  atomic.writeFile(f, '{"n":1}'); await rest();
  const first = filecache.json(f);
  assert.equal(filecache.json(f), first);
  atomic.writeFile(f, '{"n":2}');
  assert.equal(filecache.json(f).n, 2);
});

test('missing and damaged files are null, and are read once they are fine', async () => {
  assert.equal(filecache.json(path.join(dir, 'none.json')), null);
  fs.writeFileSync(f, '{"n":'); await rest();
  assert.equal(filecache.json(f), null);
  fs.writeFileSync(f, '\uFEFF{"n":3}');
  assert.equal(filecache.json(f).n, 3);
  fs.rmSync(f);
  assert.equal(filecache.json(f), null);
});
