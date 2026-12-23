// Several marks picked on a chart: the filter or formula made from them keeps the rows behind these marks and no others —
// the same from SQL and from JavaScript, with empty values, dates at every level and names that contain quotes.
//
//   cd app && node --test test/select.test.js
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Q = require('../query/engine.js');
const S = require('../query/sql.js');
const P = require('../viz/select.js');

const COLS = [{ name: 'at', label: 'Order date', type: 'date', role: 'dimension', time: true }, { name: 'store', label: 'Store', type: 'string', role: 'dimension' }, { name: 'size', label: 'Size', type: 'number', role: 'dimension' }, { name: 'sales', label: 'Net sales', type: 'number', role: 'measure' }];
const MODEL = { id: 'm1', name: 'Sales', source: { conn: 'dixi', kind: 'table', schema: 'main', table: 'sales' }, columns: COLS, calcs: [] };
const ROWS = [];
for (let i = 0; i < 500; i++) {
  const d = new Date(Date.UTC(2025, 9, 3, (i * 5) % 24, 30) + i * 86400000 * 0.9);
  ROWS.push({ at: i % 41 === 0 ? null : d.toISOString().slice(0, 19), store: i % 19 === 0 ? null : i % 5 === 0 ? 'Joe "Big" [East]' : 'Store ' + (i % 5), size: i % 23 === 0 ? null : (i % 4) * 1.5 - 1.5, sales: (i * 37) % 900 });
}
const { DatabaseSync } = require('node:sqlite');
const db = new DatabaseSync(':memory:');
db.exec('CREATE TABLE "sales" ("at" TEXT, store TEXT, size REAL, sales REAL)');
const ins = db.prepare('INSERT INTO "sales" VALUES (?,?,?,?)'); ROWS.forEach((r) => ins.run(r.at, r.store, r.size, r.sales));
const ask = (spec) => db.prepare(S.compileView('dixi', {}, MODEL, spec, { scope: null }).sql).all().map((r) => Object.values(r));
const M = [{ col: 'sales', fn: 'sum' }, { fn: 'count' }];
const key = (r, n) => JSON.stringify(r.slice(0, n));
const DIMS = { store: { name: 'Store', type: 'string', col: 'store' }, size: { name: 'Size', type: 'number', col: 'size' } };
const at = (level) => ({ name: 'Order date', type: 'date', level, col: 'at' });
const marksOf = (dims) => { const spec = dims.map((d) => ({ col: d.col, level: d.level })); return ask({ dims: spec, measures: M }).map((r) => r.map((v, i) => (dims[i] && dims[i].level ? Q.levelOf(v, dims[i].level) : v))); };

test('the rows behind the picked marks and no others, for any selection, from SQL and from JavaScript', () => {
  const views = [[DIMS.store], [DIMS.store, at('month')], [at('week')], [at('weekday'), DIMS.size], [at('hour'), DIMS.store], [at('moy')], [at('year'), at('quarter'), DIMS.store], [DIMS.size, DIMS.store, at('month')], [at('day')]];
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (const dims of views) {
    const all = marksOf(dims), n = dims.length;
    for (const share of [0.1, 0.4, 0.8]) {
      const got = all.filter(() => rnd() < share), pick = got.length ? got : [all[0]], marks = pick.map((r) => r.slice(0, n));
      const calcs = [{ name: 'Picked', expr: P.split(P.condition(marks, dims), null, ['In', 'Out']) }], spec = dims.map((d) => ({ col: d.col, level: d.level }));
      const what = dims.map((d) => d.name + (d.level || '')).join(' × ') + ' ' + share;
      for (const [value, want] of [['In', pick], ['Out', all.filter((r) => !pick.includes(r))]]) {
        const rows = ask({ calcs, dims: spec, measures: M, filters: [{ col: 'Picked', op: 'in', values: [value] }] }).map((r) => r.map((v, i) => (dims[i] && dims[i].level ? Q.levelOf(v, dims[i].level) : v)));
        assert.deepEqual(rows.map((r) => JSON.stringify(r)).sort(), want.map((r) => JSON.stringify(r)).sort(), what + ' ' + value);
      }
      const ast = Q.parse(calcs[0].expr, S.resolver(MODEL, []), { rows: true });
      const js = ROWS.filter((r) => Q.rowValue(ast, r) === 'In');
      assert.equal(js.length, pick.reduce((s, r) => s + r[n + 1], 0), what + ' in JavaScript');
    }
  }
});

test('a block of marks becomes plain lists; a corner, or a view that was cut off, becomes a formula', () => {
  const dims = [DIMS.store, at('month')], all = [];
  for (const s of ['A', 'B', 'C']) for (const m of ['2026-01-01', '2026-02-01', '2026-03-01']) if (!(s === 'C' && m === '2026-02-01')) all.push([s, m]);
  const block = all.filter((m) => m[0] !== 'A' && m[1] < '2026-03-01');           // C has no February: still everything there is
  assert.deepEqual(P.keep(block, all, dims), { lists: [{ d: 0, values: ['B', 'C'] }, { d: 1, values: ['2026-01-01', '2026-02-01'] }] });
  assert.match(P.keep(block, null, dims).cond, /^\(\(/);                          // not known to be everything: exact, by formula
  assert.deepEqual(P.keep(all.filter((m) => m[0] === 'B'), all, dims), { lists: [{ d: 0, values: ['B'] }] });   // all its months
  assert.deepEqual(P.keep(all, all, dims).lists.length, 1);
  const corner = [['A', '2026-01-01'], ['B', '2026-02-01']];
  assert.equal(P.keep(corner, all, dims).cond, '(([Store] IN ("A") AND ([Order date] >= DATE("2026-01-01") AND [Order date] < DATE("2026-02-01"))) OR ([Store] IN ("B") AND ([Order date] >= DATE("2026-02-01") AND [Order date] < DATE("2026-03-01"))))');
  assert.deepEqual(P.drop(all.filter((m) => m[1] === '2026-03-01'), all, dims), { lists: [{ d: 1, values: ['2026-03-01'] }] });
  assert.ok(P.drop(corner, all, dims).cond); assert.ok(P.drop(corner.slice(0, 1), all, dims).cond);
  assert.deepEqual(P.drop([['A'], [null]], [['A'], ['B'], [null]], [DIMS.store]), { lists: [{ d: 0, values: ['A', null] }] });
});

test('twelve months in a row are one stretch of dates; two groups are told apart, and what made them is known', () => {
  const months = Array.from({ length: 12 }, (_, i) => [`2026-${String(i + 1).padStart(2, '0')}-01`]);
  assert.equal(P.condition(months, [at('month')]), '([Order date] >= DATE("2026-01-01") AND [Order date] < DATE("2027-01-01"))');
  const dims = [DIMS.store, at('month')], a = [['Store 1', '2026-01-01']], b = [['Store 1', '2026-02-01']];
  assert.deepEqual(P.differ(a, b, null, dims), [1]);
  assert.deepEqual(P.differ(a, null, a.concat(b, [['Store 2', '2026-01-01']]), dims), [0, 1]);
  const calcs = [{ name: 'G', expr: P.split(P.condition(a, dims), P.condition(b, dims), ['Group A', 'Group B']) }];
  const r = ask({ calcs, dims: [{ col: 'G' }], measures: M }), by = new Map(marksOf(dims).map((x) => [key(x, 2), x]));
  assert.equal(r.find((x) => x[0] === 'Group A')[1], by.get(JSON.stringify(a[0]))[2]);
  assert.equal(r.find((x) => x[0] === 'Group B')[1], by.get(JSON.stringify(b[0]))[2]);
});

test('a filter on a field that left the model stops the view: ignoring it would show other numbers', () => {
  const W = require('../viz/view.js'), F = W.fields({ fields: COLS.filter((c) => c.name !== 'store'), calcs: [] }, null), S0 = W.blank();
  S0.sh.rows = [{ id: 'a', f: '#rows' }]; S0.sh.filters = [{ id: 'b', f: 'c:store' }];
  assert.doesNotThrow(() => W.plans(F, S0));                                    // a filter without values filters nothing
  S0.sh.filters[0].vals = ['Store 1']; S0.sh.filters[0].mode = 'in';
  assert.throws(() => W.plans(F, S0), /no longer in the model/);
});
