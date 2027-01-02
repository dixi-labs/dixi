// A Detail table asks the source for rows when somebody filters it (query/detail.ts).
// First of all this file tries to get more than a reader may see: other people's rows, a column the table does not have, SQL of one's own.
// The questions run on a real SQLite database, so a trick that only looks harmless as text shows itself in the rows.
//
//   cd app && node --test test/detail.test.js
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const D = require('../query/detail.js');
const Q = require('../query/sql.js');

const TODAY = '2026-03-31';
const C = (name, type) => ({ name, label: name, type });
const COLS = [C('day', 'date'), C('receipt', 'string'), C('store', 'string'), C('item', 'string'), C('qty', 'number'), C('paid', 'boolean')];
/** The table of the shop: 3 stores, 90 days, and a column with what nobody but the owner may see (cost). */
const db = new DatabaseSync(':memory:');
db.exec('CREATE TABLE lines (day TEXT, receipt TEXT, store TEXT, region TEXT, item TEXT, qty REAL, paid INTEGER, cost REAL); CREATE TABLE secrets (word TEXT)');
const ins = db.prepare('INSERT INTO lines VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
for (let i = 0; i < 900; i++) {
  const day = new Date(Date.UTC(2026, 0, 1 + (i % 90))).toISOString().slice(0, 10), s = i % 3;
  ins.run(day, 'R' + String(10000 + i), ['Pier 1', 'Old Town', "O'Hara"][s], ['North', 'South', 'South'][s], ['Tea', '100% juice', 'a_b'][i % 3], i % 7, i % 2, 1.5);
}
db.exec("INSERT INTO secrets VALUES ('harbor')");
const BASE = 'SELECT day, receipt, store, region, item, qty, paid FROM lines';
const block = (o) => Object.assign({ title: 'Receipts', connection: 'shop', file: 'queries/detail_rows.sql', columns: COLS, filters: [C('region', 'string')], date: 'day', find: ['receipt'] }, o);
const MARCH = { col: 'day', op: 'span', from: '2026-03-01', to: '2026-04-01' };
const ask = (filters, o = {}) => D.compile(o.t || 'dixi', BASE, o.def || block(), { filters, sort: o.sort }, { today: TODAY, scope: o.scope });
const rows = (q) => db.prepare(q.rows).all();
const count = (q) => db.prepare(q.count).get().n;
const stopped = (filters, re, o) => assert.throws(() => ask(filters, o), (e) => e.user === true && re.test(e.message));
const LIMITED = block({ rls: { Store: { col: 'store', type: 'string' } } }), TWO = block({ rls: { store: { col: 'store', type: 'string' }, Region: { col: 'region', type: 'string' } } });

// ── whose rows ──────────────────────────────────────────────────────────────────────────────────────
test('a person gets the rows of their own stores, whatever they ask for', () => {
  const scope = { store: ['Pier 1'] };
  assert.deepEqual([...new Set(rows(ask([MARCH], { def: LIMITED, scope })).map((r) => r.store))], ['Pier 1']);
  // Asking for another store does not add it: both conditions must hold.
  assert.equal(rows(ask([MARCH, { col: 'store', op: 'in', values: ['Old Town'] }], { def: LIMITED, scope })).length, 0);
  // Looking up a receipt of another store finds nothing, and the count does not give it away either.
  const other = ask([{ col: 'receipt', op: 'eq', value: 'R10001' }], { def: LIMITED, scope });
  assert.equal(rows(other).length, 0); assert.equal(count(other), 0);
  assert.equal(rows(ask([{ col: 'receipt', op: 'eq', value: 'R10000' }], { def: LIMITED, scope })).length, 1);
});
test('every dimension of row-level security counts, and a person without a value sees no row', () => {
  assert.equal(rows(ask([MARCH], { def: TWO, scope: { store: ['Old Town'], region: ['North'] } })).length, 0);
  assert.ok(rows(ask([MARCH], { def: TWO, scope: { store: null, region: ['South'] } })).every((r) => r.store !== 'Pier 1'));
  const none = ask([MARCH], { def: TWO, scope: { store: [], region: null } });
  assert.equal(none.none, true); assert.equal(rows(none).length, 0);
});
test('a dimension the table says nothing about is refused, not skipped', () => {
  stopped([MARCH], /Row-level security of this table is incomplete/, { def: LIMITED, scope: { store: ['Pier 1'], region: ['North'] } });
  stopped([MARCH], /incomplete/, { def: block(), scope: { store: ['Pier 1'] } });
  // «Not limited by this one» has to be written down.
  assert.ok(rows(ask([MARCH], { def: block({ rls: { store: { col: 'store', type: 'string' }, region: false } }), scope: { store: ['Pier 1'], region: ['South'] } })).length > 0);
});
test('a value of row-level security is a value, not SQL', () => {
  assert.deepEqual([...new Set(rows(ask([MARCH], { def: LIMITED, scope: { store: ["O'Hara"] } })).map((r) => r.store))], ["O'Hara"]);
  assert.equal(rows(ask([MARCH], { def: LIMITED, scope: { store: ["x') OR 1=1 --"] } })).length, 0);
});

// ── which columns ───────────────────────────────────────────────────────────────────────────────────
test('a column the table does not have cannot be read, filtered or sorted', () => {
  for (const col of ['cost', 'word', 'DAY', 'day"', '*', '', null, undefined, {}, ['day'], '__proto__', 'constructor', 'qty" OR 1=1 --']) stopped([MARCH, { col, op: 'eq', value: 1 }], /no such column/);
  for (const col of ['cost', 'region', 'qty DESC, cost', { name: 'qty' }]) stopped([MARCH], /cannot be sorted/, { sort: { col, dir: 'asc' } });
  stopped([MARCH], /cannot be sorted/, { sort: { col: 'qty', dir: 'asc; DROP TABLE lines' } });
});
test('a filter column nobody sees works as a filter and is never in the answer', () => {
  const q = ask([MARCH, { col: 'region', op: 'in', values: ['North'] }]);
  assert.deepEqual(q.cols.map((c) => c.name), COLS.map((c) => c.name));
  const r = rows(q); assert.ok(r.length > 0); assert.ok(r.every((x) => x.store === 'Pier 1' && !('region' in x) && !('cost' in x)));
});

// ── SQL of one's own ────────────────────────────────────────────────────────────────────────────────
test('what a person types is a value in every comparison', () => {
  const tricks = ["x' OR '1'='1", "x') OR 1=1 --", "x' UNION SELECT word, word, word, word, 1, 1 FROM secrets --", "'; DROP TABLE lines; --", '\\', "\\' OR 1=1 --", '/*', '--', '%', '_', '{{run_date}}'];
  for (const value of tricks) for (const f of [{ op: 'eq', value }, { op: 'in', values: [value] }, { op: 'prefix', value }, { op: 'contains', value }]) {
    const got = rows(ask([MARCH, Object.assign({ col: 'store' }, f)]));
    assert.equal(got.length, 0, `${f.op} ${value}`);
  }
  assert.equal(db.prepare('SELECT COUNT(*) n FROM lines').get().n, 900);
});
test('% and _ are characters, not signs, in every source', () => {
  assert.ok(rows(ask([MARCH, { col: 'item', op: 'prefix', value: '100%' }])).every((r) => r.item === '100% juice'));
  assert.ok(rows(ask([MARCH, { col: 'item', op: 'contains', value: '_' }])).every((r) => r.item === 'a_b'));
  assert.equal(rows(ask([MARCH, { col: 'item', op: 'prefix', value: '_' }])).length, 0);
  const like = (t) => Q.conditionExpr(t, { op: 'prefix', value: "a%_[\\'^" }, 'x', 'string');
  assert.equal(like('postgres'), "x LIKE 'a\\%\\_[\\\\''^%' ESCAPE '\\'");
  assert.equal(like('sqlserver'), "x LIKE N'a\\%\\_\\[\\\\''^%' ESCAPE '\\'");
  assert.equal(like('snowflake'), "x LIKE 'a^%^_[\\\\\\'^^%' ESCAPE '^'");
});
test('a number, a date and a yes/no take nothing else', () => {
  for (const value of ['1 OR 1=1', '', null, NaN, {}, [1], '0x10', "1'"]) stopped([MARCH, { col: 'qty', op: 'eq', value }], /number/);
  for (const from of ["2026-03-01' OR 1=1 --", '2026-3-1', '2026-02-31', 20260301, null]) stopped([{ col: 'day', op: 'span', from, to: '2026-04-01' }], /Invalid date/);
  stopped([MARCH, { col: 'paid', op: 'eq', value: '1 OR 1=1' }], /Invalid value/);
  stopped([{ col: 'day', op: 'rel', rel: 'constructor' }], /Unknown period/);
  stopped([{ col: 'day', op: 'rel', rel: '__proto__' }], /Unknown period/);
});
test('only the comparisons of the page exist', () => {
  for (const op of ['notin', 'isnull', 'notnull', 'like', 'raw', 'sql', '', undefined, 'constructor']) stopped([MARCH, { col: 'store', op, value: 'x', values: ['x'] }], /cannot be filtered this way/);
  stopped([MARCH, { col: 'qty', op: 'contains', value: 1 }], /cannot be filtered this way/);
  stopped([{ col: 'day', op: 'eq', value: '2026-03-01' }], /by a period only/);
  stopped('all', /at most/); stopped([null], /Invalid filter/); stopped(Array(21).fill(MARCH), /at most 20/);
  stopped([MARCH, { col: 'store', op: 'in', values: Array(501).fill('x') }], /1 to 500/);
  stopped([MARCH, { col: 'store', op: 'in', values: [] }], /1 to 500/);
  stopped([MARCH, { col: 'store', op: 'contains', value: 'x'.repeat(401) }], /at most 400/);
});

// ── what the source has to read ─────────────────────────────────────────────────────────────────────
test('a question names a period, unless it looks up one thing', () => {
  stopped([], /Select a period/);
  stopped([{ col: 'store', op: 'in', values: ['Pier 1'] }], /Select a period/);
  stopped([{ col: 'receipt', op: 'contains', value: 'R1000' }], /Select a period/);
  stopped([{ col: 'receipt', op: 'prefix', value: 'R1' }], /Select a period/);          // two characters: half the table
  stopped([{ col: 'store', op: 'eq', value: 'Pier 1' }], /Select a period/);           // not a column to look things up by
  stopped([{ col: 'day', op: 'span', from: '1900-01-01', to: '2026-04-01' }], /shorter period/);
  stopped([{ col: 'day', op: 'span', from: '2026-04-01', to: '2026-03-01' }], /ends before/);
  assert.equal(rows(ask([{ col: 'receipt', op: 'eq', value: 'R10005' }])).length, 1);
  assert.equal(rows(ask([{ col: 'receipt', op: 'prefix', value: 'R1000' }])).length, 10);
  assert.ok(rows(D.compile('dixi', BASE, block({ date: undefined, columns: COLS.slice(1) }), { filters: [] }, { today: TODAY })).length > 0);     // a table without a date
});
test('the newest rows come first, 1,000 and one at most, and the count is that of the filter', () => {
  const q = ask([MARCH]), r = rows(q);
  assert.equal(r[0].day, '2026-03-31'); assert.ok(/LIMIT 1001$/.test(q.rows)); assert.equal(count(q), r.length);
  const up = rows(ask([MARCH], { sort: { col: 'receipt', dir: 'asc' } })).map((x) => x.receipt);
  assert.deepEqual(up, [...up].sort());
});
test('the periods of the page filters mean the same days here', () => {
  const days = (f) => { const d = rows(ask([f])).map((r) => r.day); return [d.at(-1), d[0]]; };
  assert.deepEqual(days({ col: 'day', op: 'rel', rel: 'l7d' }), ['2026-03-25', '2026-03-31']);
  assert.deepEqual(days({ col: 'day', op: 'in', level: 'year', values: ['2026-01-01'] }), ['2026-01-01', '2026-03-31']);
  stopped([{ col: 'day', op: 'in', values: ['2026-03-01'] }], /by a period only/);
});
test('a date that the clock moves is also compared as it is stored, a day wider', () => {
  const q = ask([MARCH], { def: block({ raw: true }) });
  assert.ok(q.rows.includes(`"${D.RAW}" >= '2026-02-28' AND "${D.RAW}" < '2026-04-02'`), q.rows);
});

// ── what a package may declare ──────────────────────────────────────────────────────────────────────
const FILES = new Set(['spec.json', 'queries/detail_rows.sql']);
const bad = (b, re, rls) => assert.match(D.check({ rls, detail: { rows: b } }, FILES), re);
test('a package with a detail table is checked before it is stored', () => {
  assert.equal(D.check({}, FILES), ''); assert.equal(D.check({ detail: { rows: block() } }, FILES), '');
  bad(block({ file: 'queries/other.sql' }), /must point to/); bad(block({ file: '../../etc/passwd' }), /must point to/); bad(block({ file: 'queries/x.mjs' }), /must point to/);
  bad(block({ connection: '' }), /needs "connection"/); bad(block({ columns: [] }), /1 to 40/); bad(block({ columns: [C('a', 'json')] }), /type/);
  bad(block({ filters: [C('store', 'string')] }), /twice/); bad(block({ date: 'store' }), /type date/); bad(block({ find: ['day'] }), /"find"/); bad(block({ days: 0 }), /"days"/);
  assert.match(D.check({ detail: [] }, FILES), /must be an object/); assert.match(D.check({ detail: { 'a b': block() } }, FILES), /short id/);
  assert.match(D.check({ detail: Object.fromEntries(Array.from({ length: 11 }, (_, i) => ['b' + i, block()])) }, FILES), /at most 10/);
});
test('with row-level security on, a table that does not say whose rows it holds is refused', () => {
  const one = { dimension: 'store', datasets: {} }, two = { dimensions: ['store', 'region'], datasets: {} };
  bad(block(), /does not say which column limits its rows/, one);
  bad(block({ rls: { store: 'store' } }), /must be \{ col, type \}/, one);
  bad(block({ rls: { store: { col: 'store', type: 'string' } } }), /holds "region"/, two);
  bad(block({ rls: { store: false, region: false } }), /limited by no dimension/, two);
  bad(block({ public: true, rls: { store: { col: 'store', type: 'string' } } }), /both public and limited/, one);
  bad(block({ rls: { store: { col: 'store', type: 'string' } } }), /the report has none/);
  assert.equal(D.check({ rls: two, detail: { rows: TWO } }, FILES), ''); assert.equal(D.check({ rls: one, detail: { rows: block({ public: true }) } }, FILES), '');
});
