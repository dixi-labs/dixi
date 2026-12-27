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
    'models.json': { 'a|2026-01-01': { luc: 1 } }, 'kinds.json': { board: 'Board' }, 'tags.json': { a: 'board' }, 'items.json': { a: { type: 'app', topic: 'Sales' } },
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

const put = (f, v) => fs.writeFileSync(path.join(B.books.DATA, f), JSON.stringify(v));
const raw = (f) => fs.readFileSync(path.join(B.books.DATA, f), 'utf8');
const KINDS = { report: 'Report', dashboard: 'Scorecard', analysis: 'Analysis', tool: 'Tool', sales: 'Sales' };
const TAGS = { r: 'report', d: 'dashboard', n: 'analysis', t: 'tool', s: 'sales', set: 'tool', gone: 'no-longer-there' };

test('kinds become types and topics, any number of times, and the old ledgers are copied first', () => {
  put('kinds.json', KINDS); put('tags.json', TAGS); put('items.json', { set: { type: 'report', topic: 'Mine', later: 1 } });
  B.loadBooks();
  const want = { r: { type: 'report' }, d: { type: 'report', topic: 'Scorecard' }, n: { type: 'report' }, t: { type: 'app' }, s: { type: 'report', topic: 'Sales' },
    gone: { type: 'report' }, set: { type: 'report', topic: 'Mine', later: 1 } };
  assert.deepEqual(B.books.items, want, 'what somebody set stays, also a field this version does not know');
  assert.deepEqual(JSON.parse(raw('items.json')), want);
  assert.deepEqual(JSON.parse(raw('kinds.before-types.json')), KINDS); assert.deepEqual(JSON.parse(raw('tags.before-types.json')), TAGS);
  assert.deepEqual([JSON.parse(raw('kinds.json')), JSON.parse(raw('tags.json'))], [KINDS, TAGS], 'an older build that is put back finds its ledgers');
  // Somebody changes an item; the next starts change nothing, not even a byte, and the copies stay the first ones.
  B.writeJson(B.itemsFile(), Object.assign({}, B.books.items, { t: { type: 'report' }, s: { type: 'report' } }));
  put('tags.json', Object.assign({}, TAGS, { r: 'sales' }));
  const now = raw('items.json');
  B.loadBooks(); B.loadBooks();
  assert.equal(raw('items.json'), now); assert.deepEqual(JSON.parse(raw('tags.before-types.json')), TAGS);
});

test('kinds that arrive from the store are turned as well; without a copy of the old ledgers nothing is', () => {
  for (const f of ['items.json', 'items.json.bak', 'kinds.before-types.json', 'tags.before-types.json']) fs.rmSync(path.join(B.books.DATA, f), { force: true });
  put('kinds.json', {}); put('tags.json', {}); B.loadBooks(); assert.deepEqual(B.books.items, {});
  const atomic = require('../lib/atomic.js'), write = atomic.writeFile;
  atomic.writeFile = (f, ...a) => { if (/before-types/.test(f)) throw new Error('disk full'); return write(f, ...a); };
  try { B.applyBooks({ 'kinds.json': KINDS, 'tags.json': { t: 'tool' } }); } finally { atomic.writeFile = write; }
  assert.deepEqual(B.books.items, {});
  B.applyBooks({ 'kinds.json': KINDS, 'tags.json': { t: 'tool', s: 'sales' } });
  assert.deepEqual(B.books.items, { t: { type: 'app' }, s: { type: 'report', topic: 'Sales' } });
  B.applyBooks({ 'kinds.json': KINDS, 'tags.json': { t: 'tool' }, 'items.json': { t: { type: 'report' } } });
  assert.deepEqual(B.books.items, { t: { type: 'report' } }, 'the store knows the types already');
});

test('a broken file without a copy is an empty ledger, not a crash; approvals stay asked for', () => {
  for (const f of ['grants.json', 'approvals.json']) { fs.rmSync(path.join(B.books.DATA, f + '.bak'), { force: true }); fs.writeFileSync(path.join(B.books.DATA, f), '{broken'); }
  B.books.acl = {}; B.writeJson(B.aclFile(), { r: { public: true, viewers: [] } });
  fs.writeFileSync(path.join(B.books.DATA, 'builds.json'), '[]');
  B.loadBooks();
  assert.deepEqual(B.books.grantBook, { r: [] }, 'what acl.json knows is closed, not opened');
  assert.equal(B.books.approvals.on, true);
  assert.deepEqual(B.books.buildBook, { dong: [] });
});

test('a save that fails throws and puts the memory back; a log only says it in Health', () => {
  B.writeJson(B.titlesFile(), B.books.titles = { a: 'kept' });
  const atomic = require('../lib/atomic.js'), write = atomic.writeFile;
  atomic.writeFile = () => { throw Object.assign(new Error('full'), { code: 'ENOSPC' }); };
  try {
    B.books.titles.b = 'never saved'; assert.throws(() => B.writeJson(B.titlesFile(), B.books.titles), /storage is full/);
    B.books.opens.tong = 77; B.writeJson(B.opensFile(), B.books.opens, false);
  } finally { atomic.writeFile = write; }
  assert.deepEqual(B.books.titles, { a: 'kept' }); assert.equal(B.books.opens.tong, 77);
  const keys = require('../lib/ledger.js').issues().map((i) => i.key); assert.ok(keys.includes('ledger:write:usage.json') && keys.includes('ledger:write:titles.json'));
});
