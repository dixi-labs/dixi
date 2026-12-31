// The places of the blocks on a dashboard (builder/layout.ts): a block stays where it was put, and the others make room.
//
//   cd app && node --test test/builder-places.test.js
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const L = require('../builder/layout.js');

const b = (id, w, h, x, y) => (x === undefined ? { id, w, h } : { id, w, h, x, y });
const at = (blocks, spots) => blocks.map((k, i) => (spots[i] ? Object.assign({}, k, { x: spots[i].x, y: spots[i].y }) : k));
const seated = (...blocks) => at(blocks, L.seat(blocks));
const move = (blocks, id, to) => { const i = blocks.findIndex((k) => k.id === id); return at(blocks, L.move(blocks, i, to)).map((k) => (k.id === id ? Object.assign(k, to.w === undefined ? {} : { w: to.w }, to.h === undefined ? {} : { h: to.h }) : k)); };
const say = (blocks) => Object.fromEntries(blocks.map((k) => [k.id, `${k.x},${k.y}`]));
const end = (k) => k.y + L.tall(k.h);
/** What is wrong with the places: an overlap, a block outside the 12 columns, a row that is empty from side to side. */
function wrong(blocks) {
  const out = [];
  blocks.forEach((p, i) => {
    if (!Number.isInteger(p.x) || !Number.isInteger(p.y) || p.x < 0 || p.y < 0 || p.x + p.w > 12) out.push(`${p.id} is outside: ${p.x},${p.y} width ${p.w}`);
    blocks.slice(i + 1).forEach((q) => { if (p.x < q.x + q.w && q.x < p.x + p.w && p.y < end(q) && q.y < end(p)) out.push(`${p.id} and ${q.id} overlap`); });
  });
  let to = 0; blocks.slice().sort((p, q) => p.y - q.y).forEach((p) => { if (p.y > to) out.push(`empty rows above ${p.id}`); to = Math.max(to, end(p)); });
  return out;
}
/** Big number, Difference bars and Columns: 2 + 6 + 3 columns, always one row for a grid that only knows an order. */
const example = () => seated(b('big', 2, 144), b('diff', 6, 280), b('cols', 3, 312));

test('a dashboard without places is laid out as the grid did: left to right, each row as high as its highest block', () => {
  assert.deepEqual(say(example()), { big: '0,0', diff: '2,0', cols: '8,0' });
  assert.deepEqual(say(seated(b('h', 12, 80), b('a', 4, 280), b('c', 4, 320), b('d', 6, 200))), { h: '0,0', a: '0,23', c: '4,23', d: '0,106' });
  assert.deepEqual(L.seat([]), []);
});

test('a block dropped below one block stays there, without waiting for the end of the block beside it', () => {
  const to = move(example(), 'big', { x: 2, y: 73 });
  assert.deepEqual(say(to), { big: '2,73', diff: '2,0', cols: '8,0' }, '280 px and the gap are 73 rows; Columns goes on to row 81');
  assert.deepEqual(L.seat(to), to.map((k) => ({ x: k.x, y: k.y })), 'and it is still there after saving and opening');
});

test('a block can go below any block, beside it, and into a new last row', () => {
  for (const id of ['diff', 'cols']) {
    const was = example(), up = was.find((k) => k.id === id), to = move(was, 'big', { x: up.x, y: end(up) }), me = to.find((k) => k.id === 'big');
    assert.deepEqual([me.x, me.y], [up.x, end(up)], `below ${id}`); assert.deepEqual(wrong(to), []);
  }
  const under = move(example(), 'big', { x: 5, y: 400 }).find((k) => k.id === 'big'); assert.deepEqual([under.x, under.y], [5, 73], 'far below everything: against what is above it');
  const wide = seated(b('a', 6, 280), b('c', 6, 280), b('d', 4, 280));
  assert.deepEqual(say(move(wide, 'd', { x: 8, y: 73 })), { a: '0,0', c: '6,0', d: '8,73' }, 'a free place in a row keeps the hole before it');
});

test('the block in the way moves down, and blocks beside it stay', () => {
  const was = seated(b('a', 6, 280), b('c', 6, 280), b('d', 6, 280), b('e', 6, 280));
  assert.deepEqual(say(move(was, 'e', { x: 0, y: 0 })), { a: '0,73', c: '6,0', d: '0,146', e: '0,0' });
  assert.deepEqual(say(move(was, 'a', { x: 0, y: 73 })), { a: '0,73', c: '6,0', d: '0,0', e: '6,73' }, 'below its middle: the two change places');
});

test('a block that changes its size pushes and lets go', () => {
  const was = seated(b('a', 6, 280), b('c', 6, 280), b('d', 6, 280), b('e', 6, 280));
  assert.deepEqual(say(move(was, 'a', { h: 320 })), { a: '0,0', c: '6,0', d: '0,83', e: '6,73' });
  assert.deepEqual(say(move(was, 'a', { h: 240 })), { a: '0,0', c: '6,0', d: '0,63', e: '6,73' });
  assert.deepEqual(wrong(move(was, 'a', { w: 8 })), []);
  assert.deepEqual(say(move(was, 'a', { w: 4 })), say(was), 'narrower: nobody has to move');
});

test('taking a block out closes its place, and a new block goes beside or below the one it follows', () => {
  const was = seated(b('a', 6, 280), b('c', 6, 280), b('d', 12, 280)), left = L.without(was, 0);
  assert.equal(left[0], undefined); assert.deepEqual([left[1], left[2]], [{ x: 6, y: 0 }, { x: 0, y: 73 }]);
  assert.deepEqual(L.without(was, 2).slice(0, 2), [{ x: 0, y: 0 }, { x: 6, y: 0 }]);
  const one = seated(b('a', 4, 280), b('d', 12, 280));
  assert.deepEqual(L.add([...one, b('n', 4, 280)], 0), [{ x: 0, y: 0 }, { x: 0, y: 73 }, { x: 4, y: 0 }], 'beside');
  assert.deepEqual(L.add([...was, b('n', 6, 280)], 0), [{ x: 0, y: 0 }, { x: 6, y: 0 }, { x: 0, y: 146 }, { x: 0, y: 73 }], 'below');
  assert.deepEqual(L.add([...one, b('n', 4, 280)]).pop(), { x: 0, y: 146 }, 'at the end'); assert.deepEqual(L.add([b('n', 4, 280)]), [{ x: 0, y: 0 }]);
});

test('500 random moves and resizes: no two blocks overlap, no row is empty, and a block that is not concerned stays', () => {
  let seed = 20261230; const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor(seed / 2147483648 * n); };
  let list = seated(...Array.from({ length: 12 }, (_, i) => b('b' + i, 2 + rnd(6), 80 + 8 * rnd(40)))); assert.deepEqual(wrong(list), []);
  for (let n = 0; n < 500; n++) {
    const me = list[rnd(list.length)], size = n % 3 === 0;
    const to = size ? { w: 1 + rnd(12 - me.x), h: 80 + 8 * rnd(50) } : { x: rnd(13 - me.w), y: rnd(Math.max(...list.map(end)) + 40) };
    const next = move(list, me.id, to), what = `step ${n}, ${me.id} → ${JSON.stringify(to)}`;
    assert.deepEqual(wrong(next), [], what); assert.deepEqual(L.seat(next), next.map((k) => ({ x: k.x, y: k.y })), `${what}: opened again`);
    if (!size) assert.equal(next.find((k) => k.id === me.id).x, to.x, `${what}: in the column where it was dropped`);
    // Concerned: shares a column with the block (where it was or is), or with another one that is concerned.
    const now = next.find((k) => k.id === me.id), near = new Set([me.id]), meet = (p, q) => p.x < q.x + q.w && q.x < p.x + p.w;
    for (let grew = true; grew;) { grew = false; for (const k of list) if (!near.has(k.id) && (meet(k, me) || meet(k, now) || list.some((o) => near.has(o.id) && o.id !== me.id && meet(o, k)))) { near.add(k.id); grew = true; } }
    const far = list.filter((k) => !near.has(k.id)); if (far.length > 1) { const by = far.map((k) => next.find((q) => q.id === k.id).y - k.y); assert.ok(by.every((v) => v <= 0), what); }
    list = next;
  }
});

test('Fill takes the free columns of the row, up to a higher block that reaches into it', () => {
  const was = move(example(), 'big', { x: 2, y: 73 });
  assert.deepEqual(L.level(was, 1), { row: [1, 2], x: 0, w: 12 });
  const low = L.level(was, 0); assert.deepEqual(low.row, [0]); assert.ok(low.x + low.w <= 8, 'Columns still stands beside it');
  assert.deepEqual(L.fill([{ w: 2 }, { w: 2 }], 8), [4, 4]);
});

test('on a phone and a tablet the blocks follow by y, then x', () => {
  const was = move(example(), 'big', { x: 2, y: 73 });
  assert.deepEqual(L.reading(was).map((k) => k.id), ['diff', 'cols', 'big']);
  assert.deepEqual(L.fit(was, 390).blocks.map((k) => k.order), [2, 0, 1]); assert.equal(L.fit(was, 390).placed, false);
  const f = L.fit(was, 1200); assert.equal(f.placed, true); assert.deepEqual(f.blocks[0], { span: 2, h: 144, x: 2, y: 73, rows: 39 });
  assert.deepEqual(L.css(f.blocks[0]), { gridColumn: '3 / span 2', gridRow: '74 / span 39', order: '', height: '144px' });
  assert.equal(L.grid(f).gridAutoRows, '4px'); assert.equal(L.grid(L.fit([b('a', 6, 280)], 1200)).gridAutoRows, '');
});

test('a block on every page keeps its place, and the blocks of the other page make room', () => {
  const page = [Object.assign(b('head', 12, 80, 0, 0), { page: 0 }), Object.assign(b('p', 6, 280, 0, 23), { page: 2 }), Object.assign(b('q', 6, 280, 6, 23), { page: 2 })], was = page.map((k) => ({ x: k.x, y: k.y }));
  page[0].h = 120; const to = at(page, L.around(page, was, (k) => k.page === 0));
  assert.deepEqual(say(to), { head: '0,0', p: '0,33', q: '6,33' });
});

test('places for every page: a block of every page has one, and a page with less above it closes the gap when drawn', () => {
  const p = (page, ...k) => Object.assign(b(...k), { page }), old = [p(0, 'head', 12, 80), p(1, 'a', 12, 400), p(2, 'z', 12, 160), p(0, 'foot', 12, 80), p(1, 'c', 6, 280), p(2, 'y', 6, 280)];
  const to = L.seatPages(old, 2), page = (n) => to.filter((k) => !k.page || k.page === n);
  assert.deepEqual(say(to), { head: '0,0', a: '0,23', z: '0,23', foot: '0,126', c: '0,149', y: '0,149' });
  for (const n of [1, 2]) assert.deepEqual(L.shut(page(n)).map((k) => k.y), L.seat(old.filter((k) => !k.page || k.page === n)).map((k) => k.y), `page ${n} looks as before`);
  assert.deepEqual(L.seatPages(to, 2), to, 'with places nothing changes'); assert.equal(old[0].x, undefined, 'and what came in is left alone');
  const bad = L.seatPages([p(0, 'u', 6, 80, 0, 0), p(0, 'v', 6, 80, 3, 2), p(1, 'w', 12, 80, 0, 0)], 1); assert.deepEqual(wrong(bad), []);
});

test('a block moved on one page: the other pages make room, and a block of every page stays below what is above it there', () => {
  const p = (page, ...k) => Object.assign(b(...k), { page }), sat = L.seatPages([p(0, 'head', 12, 80), p(1, 'a', 12, 400), p(2, 'z', 12, 160), p(0, 'foot', 12, 80), p(1, 'c', 6, 280), p(2, 'y', 6, 280)], 2);
  const on = (list, n) => L.shut(list.filter((k) => !k.page || k.page === n)), put = (n, id, to) => {
    const list = on(sat, n), i = list.findIndex((k) => k.id === id), spots = []; L.move(list, i, to).forEach((s, k) => { spots[sat.findIndex((o) => o.id === list[k].id)] = s; });
    return L.across(sat, 2, n, spots, sat.findIndex((o) => o.id === id));
  };
  const one = put(2, 'y', { x: 6, y: 63 + 23 }); assert.deepEqual(say(on(one, 1)), say(on(sat, 1)), 'page 1 did not change'); assert.deepEqual(on(one, 2).map((k) => k.id + k.x), ['head0', 'z0', 'foot0', 'y6']);
  const top = put(1, 'foot', { x: 0, y: 23 }); for (const n of [1, 2]) { assert.deepEqual(wrong(on(top, n)), []); assert.deepEqual(L.reading(on(top, n)).slice(0, 2).map((k) => k.id), ['head', 'foot'], `page ${n}`); }
});

test('a filter of every page that is pushed down on one page still stands above the charts of another page', () => {
  const p = (page, ...k) => Object.assign(b(...k), { page }), list = [p(0, 'f', 12, 80, 0, 0), p(1, 'a', 12, 240, 0, 23), p(2, 'n', 12, 280, 0, 0)];
  const to = L.across(list, 2, 2, [{ x: 0, y: 73 }, undefined, { x: 0, y: 0 }], 2), one = L.shut([to[0], to[1]]);
  assert.deepEqual(say(one), { f: '0,0', a: '0,23' }, 'page 1 looks as before');
});

test('a new filter gets a row right across when there is no room beside the others', () => {
  const was = seated(b('h', 12, 80), b('f', 6, 80), b('g', 6, 80), b('k1', 6, 144), b('k2', 6, 144), b('t', 12, 280)), to = at([...was, b('n', 3, 80)], L.add([...was, b('n', 3, 80)], 2, true));
  assert.deepEqual(say(to), { h: '0,0', f: '0,23', g: '6,23', n: '0,46', k1: '0,69', k2: '6,69', t: '0,108' });
});

test('a filled rectangle of blocks one under another passes the rules of a template, a hole does not', () => {
  const t = (...blocks) => L.check({ label: 'x', group: 'Sales', audience: 'x', description: 'x', useWhen: 'x', questions: ['a', 'b', 'c'], blocks: [Object.assign(b('h', 12, 80, 0, 0), { chart: 'header' }), ...blocks.map((k) => Object.assign(k, { chart: 'line', title: k.id }))] });
  assert.deepEqual(t(b('a', 6, 572, 0, 23), b('c', 6, 280, 6, 23), b('d', 6, 280, 6, 96)), []);
  assert.match(t(b('a', 6, 572, 0, 23), b('c', 6, 280, 6, 23), b('d', 4, 280, 6, 96)).join(), /empty space/);
  assert.deepEqual(t(b('a', 6, 576, 0, 23), b('c', 6, 280, 6, 23), b('d', 6, 280, 6, 96)), [], 'heights are steps of 8 px: two blocks and their gap come no closer than 4 px');
  assert.match(t(b('a', 6, 584, 0, 23), b('c', 6, 280, 6, 23), b('d', 6, 280, 6, 96)).join(), /empty space/);
});

const DIR = path.join(__dirname, '..', 'builder', 'templates');
test('every template has the places the grid gave it', () => {
  for (const f of fs.readdirSync(DIR).filter((x) => x.endsWith('.json'))) {
    const { blocks } = JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8')), to = at(blocks, L.seat(blocks)); let y = 0;
    assert.deepEqual(wrong(to), [], f);
    L.rows(blocks).forEach((r) => { let x = 0; r.forEach((k) => { const s = to[blocks.indexOf(k)]; assert.deepEqual([s.x, s.y], [x, y], `${f} ${k.title}`); x += k.w; }); y += Math.max(...r.map((k) => L.tall(k.h))); });
  }
});
