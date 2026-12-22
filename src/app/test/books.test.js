// cockpit-core/books.js: every ledger comes back after a restart, and the store never erases what this session wrote.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dixi-books-'));
process.env.DATA_DIR = path.join(dir, 'data');
const B = require('../cockpit-core/books.js');
const ROOT = path.join(dir, 'root');
fs.mkdirSync(ROOT, { recursive: true });
B.connect({ ROOT, WORK: path.join(dir, 'work') });
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

const files = Object.keys(B).filter((k) => /File$/.test(k));
const nameOf = (k) => path.basename(B[k]());

test('every ledger with a file is in the list that is read back', () => {
  B.loadBooks();
  assert.deepEqual(files.map(nameOf).sort(), B.BOOKS.slice().sort());
});

test('what is written to disk is there after a restart, for every ledger', () => {
  B.loadBooks();
  const empty = JSON.stringify(B.books);
  const sample = {
    'external.json': [{ id: 'a' }], 'reports.json': [{ id: 'b' }], 'trash.json': [{ id: 'c' }], 'admins.json': ['a@example.com'],
    'usage.json': { tong: 1, dong: [{ id: 'a' }], ngay: {} }, 'builds.json': { dong: [{ id: 'a', xong: 1 }] }, 'boots.json': { dong: [{ at: 1 }] },
    'models.json': { 'a|2026-01-01': { luc: 1 } }, 'kinds.json': { board: 'Board' }, 'tags.json': { a: 'board' },
  };
  const before = JSON.parse(empty);
  for (const f of B.BOOKS) B.writeJson(path.join(B.books.DATA, f), sample[f] || { a: { x: 1 } });
  B.loadBooks();
  const same = Object.keys(before).filter((k) => !['DATA', 'EPHEMERAL'].includes(k) && JSON.stringify(before[k]) === JSON.stringify(B.books[k]));
  assert.deepEqual(same, []);
});

test('the store: logs only fill an empty one, names are joined, lists are replaced, a missing ledger changes nothing', () => {
  B.books.opens = { tong: 5, dong: [{ id: 'now' }], ngay: {} };
  B.books.titles = { a: 'mine', b: 'kept' };
  B.books.external = [{ id: 'old' }];
  B.books.codes = { a: 'A001' };
  B.applyBooks({ 'usage.json': { tong: 1, dong: [], ngay: {} }, 'titles.json': { a: 'store' }, 'external.json': [{ id: 'new' }], 'codes.json': null });
  assert.equal(B.books.opens.tong, 5);
  assert.deepEqual(B.books.titles, { a: 'store', b: 'kept' });
  assert.deepEqual(B.books.external, [{ id: 'new' }]);
  assert.deepEqual(B.books.codes, { a: 'A001' });
});

test('a broken file is an empty ledger, not a crash', () => {
  fs.writeFileSync(path.join(B.books.DATA, 'grants.json'), '{broken');
  fs.writeFileSync(path.join(B.books.DATA, 'builds.json'), '[]');
  B.loadBooks();
  assert.deepEqual(B.books.grantBook, {});
  assert.deepEqual(B.books.buildBook, { dong: [] });
});
