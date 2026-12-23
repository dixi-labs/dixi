// «Worth a look»: planted oddities are found, ordinary noise and a strong season are not, and the source is asked at most five times.
//
//   cd app && node --test test/spots.test.js
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const E = require('../query/engine.js');
const S = require('../query/sql.js');
const X = require('../query/spots.js');
const { DatabaseSync } = require('node:sqlite');

const COLS = [{ name: 'at', label: 'Order date', type: 'date', role: 'dimension' }, { name: 'store', label: 'Store', type: 'string', role: 'dimension' }, { name: 'ticket', label: 'Ticket', type: 'string', role: 'dimension' },
  { name: 'note', label: 'Note', type: 'string', role: 'dimension', hidden: true }, { name: 'sales', label: 'Net sales', type: 'number', role: 'measure' }];
const MODEL = { id: 'm1', name: 'Sales', source: { conn: 'dixi', kind: 'table', schema: 'main', table: 'sales' }, columns: COLS, calcs: [] };
const TODAY = '2026-12-22';
/** 13 months of 6 stores with 5 % noise, weekends 40 % higher, December twice as high; change(day, store, value) plants something. */
function world(change, from = '2025-11-20', to = '2026-12-22') {
  let seed = 11; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647, rows = [];
  for (let d = from; d <= to; d = E.shiftLevel(d, 'day', 1)) for (let s = 1; s <= 6; s++) {
    const wd = E.levelOf(d, 'weekday'), v = (100 + s * 10) * (wd >= 6 ? 1.4 : 1) * (d.slice(5, 7) === '12' ? 2 : 1) * (0.95 + rnd() * 0.1), x = change ? change(d, 'Store ' + s, v) : v;
    if (x !== null) rows.push([d, 'Store ' + s, 't' + rows.length, x]);
  }
  const db = new DatabaseSync(':memory:'); db.exec('CREATE TABLE sales (at TEXT, store TEXT, ticket TEXT, sales REAL)');
  const ins = db.prepare('INSERT INTO sales VALUES (?,?,?,?)'); db.exec('BEGIN'); rows.forEach((r) => ins.run(...r)); db.exec('COMMIT');
  const specs = [];
  return { specs, go: (model = MODEL, today = TODAY) => X.look({ model, today, ask: async (spec) => { specs.push(spec); const c = S.compileView('dixi', {}, model, spec, { scope: null, today: new Date(today + 'T00:00:00Z') }); return { rows: db.prepare(c.sql).all().map((r) => Object.values(r)), truncated: false }; } }) };
}

test('ordinary noise, weekends and a season say nothing about a store or a day; the last week in a season does', async () => {
  const quiet = world((d, s, v) => (d.slice(5, 7) === '12' ? v / 2 : v)), r = await quiet.go();
  assert.deepEqual(r.spots, []); assert.equal(r.asOf, TODAY);
  assert.ok(r.asked <= 5, r.asked + ' questions'); assert.ok(!JSON.stringify(quiet.specs).includes('note'), 'a hidden field was looked at');
  assert.ok(!quiet.specs.some((q) => q.dims.some((d) => d.col === 'ticket')), 'a field with thousands of values was looked at');
  const season = (await world().go()).spots;                                    // December doubles everything
  assert.ok(season.some((s) => s.kind === 'week') && !season.some((s) => s.field), JSON.stringify(season));
});

test('what was planted is found: a store that lost half its share, one that stopped, a day without rows, a bad day', async () => {
  const flat = (d, v) => (d.slice(5, 7) === '12' ? v / 2 : v);
  const find = async (f) => (await world((d, s, v) => f(d, s, flat(d, v))).go()).spots;
  const half = await find((d, s, v) => (s === 'Store 4' && d.startsWith('2026-11') ? v / 2 : v));
  assert.deepEqual([half[0].kind, half[0].member, half[0].period, half[0].field, half[0].measure], ['share', 'Store 4', '2026-11-01', 'store', 'sales']);
  assert.ok(half[0].value < half[0].lo && half[0].lo < half[0].hi);
  const gone = await find((d, s, v) => (s === 'Store 2' && d >= '2026-11-01' ? null : v));
  assert.deepEqual([gone[0].kind, gone[0].member], ['stopped', 'Store 2']);
  const gap = await find((d, s, v) => (d === '2026-12-09' ? null : v));
  assert.deepEqual(gap.map((s) => [s.kind, s.period]), [['gap', '2026-12-09']]);
  const bad = await find((d, s, v) => (d === '2026-12-12' ? v * 0.3 : v));
  assert.deepEqual(bad.map((s) => [s.kind, s.period]), [['day', '2026-12-12']]);
  const opened = await find((d, s, v) => (s === 'Store 6' && d < '2026-11-01' ? null : v));
  assert.ok(opened.some((s) => s.kind === 'new' && s.member === 'Store 6'), JSON.stringify(opened));
  // The last day is still filling up: nothing is said about it.
  assert.deepEqual(await find((d, s, v) => (d === TODAY ? v * 0.1 : v)), []);
});

test('too little data, no date, or an old source: no points and no error', async () => {
  assert.equal((await world(null, '2026-12-05').go()).none, 'short');
  assert.equal((await world(null, '2024-01-01', '2024-06-01').go()).none, 'short');
  assert.equal((await X.look({ model: Object.assign({}, MODEL, { columns: COLS.filter((c) => c.type !== 'date') }), today: TODAY, ask: () => { throw new Error('asked'); } })).none, 'date');
  assert.equal(X.outside(5, [5, 5, 5, 5, 5, 5], 0.1), null); assert.equal(X.outside(0, [0, 0, 0, 0, 0, 0], 0.1), null);
});
