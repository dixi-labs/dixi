/* Dixi dashboard layout — pure functions shared by the builder, the downloaded .html, the reference report of the
 * skill dixi-build-dashboard, and the tests. Works in the browser (window.DixiLayout) and in Node.
 *
 * check(template)       → [] when a layout meets the quality bar, else plain-English problems (rules below).
 * fit(blocks, width)    → how the same 12-column layout reflows at a given page width (laptop / tablet / phone).
 * seatPages(blocks, n)  → every block with a place (x, y), worked out for a dashboard that has none.
 * seat(), move(), add() → the places of the blocks (x, y), and how they make room for each other.
 * css(), grid()         → what fit() found, as styles for a block and for the grid around it.
 *
 * check() is the bar every template in app/builder/templates/ must pass (test/templates.test.js), and what an AI
 * is told to follow when it lays out a dashboard (skill dixi-build-dashboard, references/layout-standard.md).
 *
 * The rules (blocks without a place fill the rows from left to right on the 12-column grid):
 *   1. The first block is a page header, full width.
 *   2. Filters, if any, sit in ONE row right under the header, with nothing else in that row.
 *   3. When there are KPI cards, they come next: one row, 3–6 cards (a gauge may join them), 8 cards at most in all.
 *   4. Every row fills exactly 12 columns — no holes, no ragged edge.
 *   5. Every block in a row has the same height — rows stay level.
 *   6. One block answers one question: no "A | B · C · D" titles that pack several metrics into one chart.
 *   7. No placeholder notes ("Suggested visual: …") — if the library has no fitting chart, the template waits.
 *   8. Content: a label, a group, an audience, a description, when to use it, and at least 3 business questions.
 */
var GROUPS = ['Executive', 'Sales', 'Finance', 'Marketing', 'Operations', 'People'];
var KPI_ROW: Record<string, number> = { kpi: 1, gauge: 1 };

/** Blocks → rows. With places: those that start at the same height. Without: a block that does not fit starts a new row. */
function rows(blocks: any) {
  var out: any[] = [], cur: any[] = [], used = 0;
  if (blocks.length && blocks.every(placed)) {
    reading(blocks).forEach(function (b) { if (cur.length && cur[0].y !== b.y) { out.push(cur); cur = []; } cur.push(b); }); out.push(cur); return out;
  }
  blocks.forEach(function (b: any) {
    var w = +b.w || 0;
    if (used + w > 12 && cur.length) { out.push(cur); cur = []; used = 0; }
    cur.push(b); used += w;
  });
  if (cur.length) out.push(cur);
  return out;
}

/** The widths that make one row this wide (12 columns), in the proportion they have now; no block gets narrower. */
function fill(row: any[], cols?: number): number[] {
  var all = cols || 12, w = row.map(function (b) { return Math.max(1, Math.min(12, +b.w || 1)); }), used = w.reduce(function (s, x) { return s + x; }, 0);
  if (used >= all) return w;
  var want = w.map(function (x) { return x * all / used; }), out = want.map(Math.floor), left = all - out.reduce(function (s, x) { return s + x; }, 0);
  want.map(function (x, i) { return { i: i, r: x - out[i] }; }).sort(function (a, b) { return b.r - a.r || a.i - b.i; }).slice(0, left).forEach(function (x) { out[x.i]++; });
  return out;
}

/* ── places: a block stays where it was put ────────────────────────────
 * x = column (0–11), y = row of the grid. A row is 4 px: the largest step that both the heights (steps of 8 px) and the
 * gap (12 px) are made of, so every block ends exactly on a row and one can stand 12 px under any other.
 * Three rules, for every step (move, resize, add, remove):
 *   1. blocks never overlap: the one that is in the way moves down;
 *   2. a block moves up only when what stood above it went away or got lower; the others stay where they are;
 *   3. rows that are empty from side to side are closed.
 * A dashboard without x and y is laid out as before: from left to right, in the order of its blocks (flow). */
var ROW = 4, GAP = 12, HOLE = 23;      // HOLE: in rows, the lowest block (80 px) and its gap. A lower hole is of no use to anybody
interface Cell { i: number; x: number; y: number; w: number; n: number; was: number; top: number; fix?: boolean; set?: boolean; least?: number }
interface Spot { x: number; y: number }

function tall(h: any) { return Math.ceil(((+h || 280) + GAP) / ROW); }
function wide(w: any) { return Math.max(1, Math.min(12, Math.round(+w) || 6)); }
function whole(v: any) { return typeof v === 'number' && v >= 0 && v % 1 === 0; }
function placed(b: any): boolean { return !!b && whole(b.x) && whole(b.y); }
function meet(a: Cell, b: Cell) { return a.x < b.x + b.w && b.x < a.x + a.w; }
function clash(a: Cell, b: Cell) { return meet(a, b) && a.y < b.y + b.n && b.y < a.y + a.n; }
function down(a: Cell, b: Cell) { return a.y - b.y || a.x - b.x || a.i - b.i; }
function end(c: Cell) { return c.y + c.n; }
function low(list: Cell[]): number { return list.reduce(function (m, c) { return Math.max(m, end(c)); }, 0); }
function spots(cells: Cell[]): Spot[] { var out: Spot[] = []; cells.forEach(function (c) { out[c.i] = { x: c.x, y: c.y }; }); return out; }

/** The blocks of one page as cells, from top to bottom, each with the end of what stands above it. */
function cells(blocks: any[]): Cell[] {
  var list = blocks.map(function (b, i): Cell { var w = wide(b.w); return { i: i, x: Math.min(b.x, 12 - w), y: b.y, w: w, n: tall(b.h), was: b.y, top: 0 }; }).sort(down);
  list.forEach(function (c) { c.top = low(list.filter(function (o) { return o !== c && meet(o, c) && end(o) <= c.y; })); });
  return list;
}
/** Let the blocks fall into place in this order. Those that stood in one row stay level where they can. */
function settle(order: Cell[]): Cell[] {
  var out: Cell[] = [], fixed = order.filter(function (c) { return c.fix; }), i = 0;
  while (i < order.length) {
    var c = order[i++]; if (c.fix) { out.push(c); continue; }
    if (c.set) { c.y = Math.max(c.y, low(out.filter(meet.bind(null, c)))); out.push(c); continue; }
    var row = [c]; while (i < order.length && !order[i].fix && !order[i].set && order[i].was === c.was) row.push(order[i++]);
    var t = row.map(function (r) { return Math.max(r.least || 0, low(out.filter(meet.bind(null, r)))); }), up = row.map(function (r, k) { return t[k] < r.top; });
    var level = function (k: number) { return t.reduce(function (m, v, j) { return up[j] && v >= t[k] && v - t[k] < HOLE && v < row[k].was ? Math.max(m, v) : m; }, -1); };
    var to = row.map(function (r, k) { var l = level(k); return up[k] ? l : l >= 0 && r.was - r.top < HOLE ? l : Math.max(t[k], r.was); });
    row.forEach(function (r, k) {
      r.y = to[k];
      for (var hit; (hit = fixed.concat(out).filter(clash.bind(null, r))[0]);) r.y = end(hit);
      out.push(r);
    });
  }
  return out;
}
/** Close the rows that are empty from side to side. */
function close(list: Cell[]): Cell[] {
  var at = 0, up = 0; list.sort(down).forEach(function (c) { up += Math.max(0, c.y - up - at); c.y -= up; at = Math.max(at, end(c)); }); return list;
}
/** As before there were places: from left to right, a new row where one is full, each row as high as its highest block. */
function flow(blocks: any[]): Spot[] {
  var y = 0, out: Spot[] = [];
  rows(blocks.map(function (b) { return { w: wide(b.w), h: b.h }; })).forEach(function (r) {
    var x = 0; r.forEach(function (b: any) { out.push({ x: x, y: y }); x += b.w; }); y += Math.max.apply(null, r.map(function (b: any) { return tall(b.h); }));
  });
  return out;
}
/** Where a block without a place goes: at the end of the last row when it fits there, else in a new last row. */
function last(list: Cell[], w: any, h: any): Spot {
  var y = list.reduce(function (m, c) { return Math.max(m, c.y); }, 0), x = list.reduce(function (m, c) { return c.y === y ? Math.max(m, c.x + c.w) : m; }, 0);
  var me: Cell = { i: -1, x: x, y: y, w: wide(w), n: tall(h), was: 0, top: 0 };
  return x + me.w <= 12 && !list.some(clash.bind(null, me)) ? { x: x, y: y } : { x: 0, y: low(list) };
}
/** The place of every block of one page: kept where it is a good one, else worked out. fixed: these must not move. */
function seat(blocks: any[], fixed?: (b: any) => boolean): Spot[] {
  var none = !blocks.some(function (b) { return placed(b) && !(fixed && fixed(b)); }), run = none ? flow(blocks) : [];
  var at = blocks.map(function (b, i): any { return placed(b) ? b : run[i] && { x: run[i].x, y: run[i].y, w: b.w, h: b.h }; }), out: Cell[] = [];
  var cell = function (b: any, i: number): Cell { var w = wide(b.w); return { i: i, x: Math.min(b.x, 12 - w), y: b.y, w: w, n: tall(b.h), was: 0, top: 0 }; };
  at.forEach(function (b, i) { if (b && fixed && fixed(blocks[i])) out.push(cell(b, i)); });
  var held = out.length;
  at.map(function (b, i) { return b && !(fixed && fixed(blocks[i])) ? cell(b, i) : null; }).filter(Boolean).sort(function (a, b) { return down(a!, b!); }).forEach(function (c) {
    for (var hit; (hit = out.filter(clash.bind(null, c!))[0]);) c!.y = end(hit);
    out.push(c!);
  });
  at.forEach(function (b, i) { if (!b) { var to = last(out, blocks[i].w, blocks[i].h); out.push(cell({ x: to.x, y: to.y, w: blocks[i].w, h: blocks[i].h }, i)); } });
  return spots(held ? out : close(out));
}
/** Move or resize the block number i: to = { x, y } where its corner was let go, or { w, h }, or both. → the place of every block.
 *  It goes above a block whose middle is lower than that corner, else below it; it lies against what is above it, unless the hole
 *  is high enough to be meant (HOLE): then it stands level with a neighbour. */
function move(blocks: any[], i: number, to: any): Spot[] {
  var base = cells(blocks), old = base.filter(function (c) { return c.i === i; })[0], others = base.filter(function (c) { return c !== old; });
  var w = wide(to.w === undefined ? old.w : to.w), n = to.h === undefined ? old.n : tall(to.h);
  var x = Math.max(0, Math.min(12 - w, Math.round(to.x === undefined ? old.x : to.x))), y = to.y === undefined ? old.y : Math.max(0, to.y);
  var same = x === old.x && y === old.y; if (same && w === old.w && n === old.n) return spots(base);
  var me: Cell = { i: i, x: x, y: y, w: w, n: n, was: -1, top: 0, set: true };
  var rest = settle(others.map(function (c) { return Object.assign({}, c); })).sort(down), under: Cell[] = [];      // as if the block were not there
  rest.forEach(function (c) { if ((meet(c, me) && c.y + c.n / 2 > y) || under.some(function (u) { return meet(u, c); })) under.push(c); });
  var is = function (c: Cell) { return under.some(function (u) { return u.i === c.i; }); }, over = rest.filter(function (c) { return !is(c); });
  var t = low(over.filter(meet.bind(null, me)));
  if (same) me.y = Math.max(t, y);
  else {
    var line = t; rest.forEach(function (c) { [c.y, end(c)].forEach(function (l) { if (l >= t && Math.abs(l - y) < Math.abs(line - y)) line = l; }); });
    if (old.y >= t && Math.abs(old.y - y) < Math.abs(line - y)) line = old.y;
    me.y = line - t >= HOLE ? line : t;
  }
  var out = spots(close(settle(others.filter(function (c) { return !is(c); }).concat([me], others.filter(is)))));
  return w === old.w && n === old.n && out[i].x === old.x && out[i].y === old.y ? spots(base) : out;
}
/** The block number i right before or after the block number k in reading order: in one row it changes its place there, else it goes above or below it. */
function beside(blocks: any[], i: number, k: number, after: boolean): Spot[] {
  var list = cells(blocks), me = list.filter(function (c) { return c.i === i; })[0], o = list.filter(function (c) { return c.i === k; })[0];
  if (me.y !== o.y) return move(blocks, i, { x: Math.min(o.x, 12 - me.w), y: after ? end(o) : o.y });
  var row = list.filter(function (c) { return c.y === me.y; }), a = row.indexOf(me), b = row.indexOf(o), part = row.slice(Math.min(a, b), Math.max(a, b) + 1);
  var x = part[0].x, to = part.filter(function (c) { return c !== me; });
  to.splice(to.indexOf(o) + (after ? 1 : 0), 0, me);
  var now = blocks.slice(); to.forEach(function (c) { now[c.i] = Object.assign({}, blocks[c.i], { x: x }); x += c.w; });
  return around(now, blocks, function (q) { return to.some(function (c) { return now[c.i] === q; }); });
}
/** The places when the block number i is taken out; its own is left empty. */
function without(blocks: any[], i: number): Spot[] { return spots(close(settle(cells(blocks).filter(function (c) { return c.i !== i; })))); }
/** A new block after another one: beside it when there is room, else below it; without one at the end. The block is the last of the list.
 *  row: below means a new row right across, as for a filter (without another one: at the top); everything under it goes down together. */
function add(blocks: any[], after?: number, row?: boolean): Spot[] {
  var k = blocks.length - 1, b = blocks[k], list = cells(blocks.slice(0, k)), a = list.filter(function (c) { return c.i === after; })[0];
  var to = last(list, b.w, b.h);
  var put = function (y: number, n: number) { return seat(blocks.map(function (o, j) { return Object.assign({}, o, j === k ? { x: 0, y: y } : { y: o.y + (o.y >= y ? n : 0) }); })); };
  if (row && !a) return put(0, tall(b.h));
  if (a) {
    var side: Cell = { i: k, x: a.x + a.w, y: a.y, w: wide(b.w), n: tall(b.h), was: 0, top: 0 };
    var free = side.x + side.w <= 12 && !list.some(clash.bind(null, side));
    if (row && !free) return put(end(a), side.n);
    to = free ? side : { x: Math.min(a.x, 12 - side.w), y: end(a) };
  }
  // It comes from far below, where it is in nobody's way.
  return move(blocks.slice(0, k).concat([Object.assign({}, b, { x: 0, y: low(list) + 1e4 })]), k, { x: to.x, y: to.y });
}
/** After blocks of every page moved, the places on another page that shows them: they stand, the others make room. was: the places before.
 *  leads: what stood below such a block stays below it, wherever it went. */
function around(blocks: any[], was: Spot[], fixed: (b: any) => boolean, leads?: (b: any) => boolean): Spot[] {
  var old = cells(blocks.map(function (b, i) { return Object.assign({}, b, was[i]); }));
  var before = old.map(function (c) { return Object.assign({}, c); });
  old.forEach(function (c) { var b = blocks[c.i]; if (fixed(b)) { c.fix = true; c.x = b.x; c.y = b.y; c.w = wide(b.w); c.n = tall(b.h); } });
  if (leads) old.forEach(function (c, k) {
    if (!c.fix) c.least = low(old.filter(function (f, j) { return f.fix && leads(blocks[f.i]) && meet(before[j], before[k]) && meet(f, c) && end(before[j]) <= before[k].y; }));
  });
  return spots(settle(old.sort(function (a, b) { return a.y - b.y || a.x - b.x; })));
}
/** Page 0 stands on every page. */
function pageNo(b: any, n: number) { return b.page === 0 ? 0 : Math.max(1, Math.min(n, Math.round(+b.page) || 1)); }
/** The blocks of page p got these places (by their number in the list): every page with them. A block of every page never comes to stand
 *  over what is above it on another page, and there the others make room. held: the block that was moved; it stands where it was put. */
function across(blocks: any[], n: number, p: number, to: Spot[], held?: number): any[] {
  var pages = Math.max(1, n || 1), out = blocks.map(function (b, i) { return Object.assign({}, b, to[i] || {}); });
  var all = function (b: any) { return pageNo(b, pages) === 0; };
  var show = function (q: number) { return blocks.map(function (b, i) { return i; }).filter(function (i) { var k = pageNo(blocks[i], pages); return !k || k === q; }); };
  var here = cells(show(p).map(function (i) { return out[i]; })), at = show(p), done: Cell[] = []; if (pages < 2) return out;
  here.forEach(function (c) {
    var i = at[c.i]; if (!all(blocks[i])) return;
    var low0 = done.filter(function (o) { return meet(o, c) && o.was + o.n <= c.y; }).reduce(function (m, o) { return Math.max(m, end(o)); }, 0);
    var y = Math.max(c.y, low0);
    if (i !== held) for (var q = 1; q <= pages; q++) if (q !== p) {
      var list = show(q), was = cells(list.map(function (k) { return blocks[k]; })), old = was.filter(function (o) { return list[o.i] === i; })[0];
      y = Math.max(y, low(was.filter(function (o) { return !all(blocks[list[o.i]]) && meet(o, c) && end(o) <= old.y; })));
    }
    out[i].y = y; done.push(Object.assign({}, c, { y: y, was: c.y }));
  });
  for (var q = 1; q <= pages; q++) {
    var list = show(q), now = list.map(function (i) { return out[i]; });
    var old = list.map(function (i) { return q === p && to[i] ? to[i] : { x: blocks[i].x, y: blocks[i].y }; });
    around(now, old, all, function (b) { return b !== out[held!]; }).forEach(function (s, k) { if (!all(now[k])) { now[k].x = s.x; now[k].y = s.y; } });
  }
  return out;
}
/** Every block with its place, page by page (n pages; page 0 stands on every page). What is missing is worked out, what overlaps makes room.
 *  A block of every page has one place: the lowest it needs; a page with less above it closes the empty rows when it is drawn (shut). */
function seatPages(blocks: any[], n?: number): any[] {
  var out = blocks.map(function (b) { return Object.assign({}, b); }), pages = Math.max(1, n || 1), was: Spot[][] = [], on: number[][] = [];
  var all = function (b: any) { return pageNo(b, pages) === 0; };
  for (var p = 1; p <= pages; p++) {
    on[p] = []; blocks.forEach(function (b, i) { var k = pageNo(b, pages); if (!k || k === p) on[p].push(i); });
    was[p] = seat(on[p].map(function (i) { return blocks[i]; }));
    on[p].forEach(function (i, k) { var b = out[i], s = was[p][k]; if (!all(b)) return; if (p === 1) { b.x = s.x; b.y = s.y; } else b.y = Math.max(b.y, s.y); });
  }
  var both = out.filter(all), free = both.length ? seat(both.map(function (b) { return Object.assign({}, b, { y: b.y + 1 }); })) : [];
  // Two of them can meet only when the places given were no good, or when a page put them lower: then they make room for each other first.
  if (cells(both).some(function (c, i, l) { return l.some(function (o, j) { return j > i && clash(c, o); }); })) both.forEach(function (b, i) { b.x = free[i].x; b.y = free[i].y; });
  for (p = 1; p <= pages; p++) {
    var show = on[p].map(function (i) { return out[i]; }), at = around(show, was[p], all, all);
    show.forEach(function (b, k) { if (!all(b)) { b.x = at[k].x; b.y = at[k].y; } });
  }
  return out;
}
/** The blocks in one row with this one (they start at the same height), and the columns they can fill: up to a higher neighbour that reaches into the row. */
function level(blocks: any[], i: number): { row: number[]; x: number; w: number } {
  var list = cells(blocks), me = list.filter(function (c) { return c.i === i; })[0], row = list.filter(function (c) { return c.y === me.y; });
  var n = Math.max.apply(null, row.map(function (c) { return c.n; }));
  var free = function (x: number) { return !list.some(function (c) { return c.y < me.y && end(c) > me.y && c.y < me.y + n && c.x <= x && x < c.x + c.w; }); };
  var a = me.x, b = me.x + me.w;
  while (a > 0 && free(a - 1)) a--; while (b < 12 && free(b)) b++;
  return { row: row.filter(function (c) { return c.x >= a && c.x < b; }).map(function (c) { return c.i; }), x: a, w: b - a };
}
/** Blocks in the order they are read: by y, then x. Without places: as they are. */
function reading(blocks: any[]): any[] {
  if (!blocks.length || !blocks.every(placed)) return blocks.slice();
  return blocks.map(function (b, i) { return { b: b, i: i }; }).sort(function (p, q) { return p.b.y - q.b.y || p.b.x - q.b.x || p.i - q.i; }).map(function (p) { return p.b; });
}
/** Copies without the empty rows that a block leaves which is not shown on this page. */
function shut(blocks: any[]): any[] {
  if (!blocks.every(placed)) return blocks; var at = spots(close(cells(blocks))); return blocks.map(function (b, i) { return Object.assign({}, b, at[i]); });
}

/** For somebody who reads a list: page by page (what is on every page comes with the first), each page from top to bottom, with the
 *  places the blocks have when that page is drawn. Without places: as they are. n = how many pages. */
function told(blocks: any[], n?: number): any[] {
  if (!blocks.length || !blocks.every(placed)) return blocks.slice();
  var out: any[] = [], pages = Math.max(1, n || 1);
  var on = function (b: any) { return pageNo(b, pages); };
  for (var p = 1; p <= pages; p++) {
    var page = reading(shut(blocks.filter(function (b) { return !on(b) || on(b) === p; })));
    out = out.concat(p === 1 ? page : page.filter(on));
  }
  return out;
}

/** Rows for check(): blocks that stand one under another beside a higher one belong to one row. */
function bands(blocks: any): any[][] {
  var out: any[] = [], at = 0; if (!blocks.length || !blocks.every(placed)) return rows(blocks);
  reading(blocks).forEach(function (b) { if (!out.length || b.y >= at) out.push([]); out[out.length - 1].push(b); at = Math.max(at, b.y + tall(b.h)); });
  return out;
}

function check(t: any) {
  var p: any[] = [], b = (t && t.blocks) || [];
  if (!b.length) return ['No blocks.'];
  var name = function (x: any) { return '«' + (x.title || x.chart) + '»'; };

  // 8. content
  if (!t.label) p.push('Missing label.');
  if (GROUPS.indexOf(t.group) < 0) p.push('Group must be one of: ' + GROUPS.join(', ') + '.');
  if (!t.audience) p.push('Missing audience.');
  if (!t.description) p.push('Missing description.');
  if (!t.useWhen) p.push('Missing useWhen.');
  if (!Array.isArray(t.questions) || t.questions.length < 3) p.push('Needs at least 3 business questions.');

  var R = rows(b), i = 0;
  // 1. header
  if (b[0].chart !== 'header' || +b[0].w !== 12) p.push('The first block must be a full-width page header.');
  else i = 1;
  // 2. filters
  var fRows = R.filter(function (r) { return r.some(function (x: any) { return x.chart === 'filter'; }); });
  if (fRows.length > 1) p.push('Filters are spread over ' + fRows.length + ' rows. Place them in one row.');
  if (fRows.length) {
    if (R[i] !== fRows[0]) p.push('The filter row must come right after the header.');
    else i += 1;
    if (fRows[0].some(function (x: any) { return x.chart !== 'filter'; })) p.push('The filter row holds only filters.');
  }
  // 3. KPI cards
  var kpis = b.filter(function (x: any) { return x.chart === 'kpi'; });
  if (kpis.length > 8) p.push(kpis.length + ' KPI cards. The maximum is 8. Move the others to a table.');
  var kRows = R.filter(function (r) { return r.some(function (x: any) { return x.chart === 'kpi'; }); });
  kRows.forEach(function (r) {
    var k = r.filter(function (x: any) { return x.chart === 'kpi'; }).length;
    if (r.some(function (x: any) { return !KPI_ROW[x.chart]; })) p.push('A KPI row mixes in other charts (' + r.filter(function (x: any) { return !KPI_ROW[x.chart]; }).map(name).join(', ') + ').');
    if (k > 6) p.push('A KPI row has ' + k + ' cards. The maximum is 6.');
    if (r.length < 3) p.push('A KPI row has ' + r.length + ' card(s). The recommended number is 3 to 6.');
  });
  if (kRows.length && R[i] !== kRows[0]) p.push('KPI cards must come right after the header and filters.');
  // 4–5. rows
  bands(b).forEach(function (r, at) {
    if (r.some(function (x: any) { return placed(x) && x.y !== r[0].y; })) {       // blocks one under another beside a higher one: together they must fill a rectangle
      // One row (4 px) may be missing: heights are steps of 8 px and the gap is 12, so two blocks and their gap never end level with one block.
      var c = cells(r), n = low(c) - c[0].y, full = true;
      for (var x = 0; x < 12; x++) if (c.reduce(function (s, k) { return s + (k.x <= x && x < k.x + k.w ? k.n : 0); }, 0) < n - 1) full = false;
      if (!full) p.push('Row ' + (at + 1) + ' has an empty space (' + r.map(name).join(', ') + ').');
      return;
    }
    var sum = r.reduce(function (s: any, x: any) { return s + (+x.w || 0); }, 0);
    if (sum !== 12) p.push('Row ' + (at + 1) + ' fills ' + sum + ' of 12 columns (' + r.map(name).join(', ') + ').');
    var hs = r.map(function (x: any) { return +x.h; });
    if (hs.some(function (h: any) { return h !== hs[0]; })) p.push('Row ' + (at + 1) + ' has uneven heights ' + hs.join('/') + ' px.');
  });
  // 6–7. one question per block, no placeholders
  b.forEach(function (x: any) {
    if (/\|/.test(x.title || '')) p.push(name(x) + ' has several metrics in one title. Use one block per metric.');
    var note = (x.meta && x.meta.note) || '';
    if (/^suggested visual/i.test(note)) p.push(name(x) + ' has a placeholder note: "' + note + '".');
  });
  return p;
}

/* ── fit: one layout, three screens ─────────────────────────────────────
 * Breakpoints go by the width the dashboard really has (its container), not by the device
 * (the Builder in Edit mode keeps the 12 columns down to EDIT_MIN):
 *   ≥ 1100 px  laptop / desktop   12 columns — the layout exactly as drawn
 *   640–1099   tablet             6 columns  — a chart keeps at least half the width (≈ 320 px), KPI cards 2–3 a line
 *   < 640      phone              2 columns  — charts take the full width, KPI cards and filters 2 a line
 * Inside each row of the drawn layout:
 *   - a block drawn at half the width or more (w ≥ 6) takes the full width;
 *   - blocks of equal width (KPI cards, filters, three charts of 4) are spread evenly over as few lines as fit,
 *     so 4 KPI cards on a tablet become 2 + 2, never 3 + 1;
 *   - otherwise blocks keep their order, wrap when a line is full, and the last block of a line stretches to fill it.
 * Heights: KPI cards, filters and headers keep theirs; charts keep theirs on a laptop, and on smaller screens stay
 * between 240 px and 440 px (tablet) / 400 px (phone), so one chart never takes more than about a screen.
 * Blocks with places stand exactly there on 12 columns (x, y, rows); on fewer columns they follow by y, then x (order). */
var SMALL: Record<string, number> = { kpi: 1, filter: 1, gauge: 1 };
function breakpoint(width: any) {
  if (width >= 1100) return { name: 'laptop', cols: 12 };
  if (width >= 640) return { name: 'tablet', cols: 6 };
  return { name: 'phone', cols: 2 };
}
/** Editing needs the drawn 12 columns: a width that is changed must be the width on the screen. Below this it would be too narrow to see. */
var EDIT_MIN = 700;
function fit(blocks: any, width: any, editing?: boolean) {
  var bp = editing && width >= EDIT_MIN ? { name: 'laptop', cols: 12 } : breakpoint(width), C = bp.cols, out: any[] = [];
  var put = blocks.length > 0 && blocks.every(placed);
  var exact = function (b: any) { var w = wide(b.w); return { span: w, h: +b.h, x: Math.min(b.x, 12 - w), y: b.y, rows: tall(b.h) }; };
  var flown = function (b: any) { return { span: Math.max(1, Math.min(12, +b.w || 12)), h: +b.h }; };
  if (C === 12) return { bp: bp.name, cols: 12, placed: put, blocks: blocks.map(put ? exact : flown) };
  var minOf = function (b: any) { return SMALL[b.chart] ? (C === 6 ? 2 : 1) : (C === 6 ? 3 : 2); };
  var spanOf = function (b: any) { var w = +b.w || 12; return b.chart === 'header' || w >= 6 ? C : Math.min(C, Math.max(minOf(b), Math.round(w * C / 12))); };
  var hOf = function (b: any) {
    if (SMALL[b.chart] || b.chart === 'header') return +b.h;
    return Math.max(240, Math.min(C === 6 ? 440 : 400, +b.h));
  };
  var seen = 0;
  rows(blocks).forEach(function (r) {
    var spans: any[] = [], i;
    var same = r.length > 1 && r.every(function (x: any) { return +x.w === +r[0].w && spanOf(x) < C; });
    if (same) {                                      // spread evenly: as few lines as fit, same count per line
      var k = Math.max(1, Math.floor(C / spanOf(r[0]))), lines = Math.ceil(r.length / k), per = Math.ceil(r.length / lines);
      for (i = 0; i < r.length; i += per) {
        var n = Math.min(per, r.length - i), base = Math.floor(C / n), extra = C - base * n;
        for (var j = 0; j < n; j++) spans.push(base + (j >= n - extra ? 1 : 0));
      }
    } else {                                         // keep order, wrap, stretch the last block of each line
      var used = 0;
      r.forEach(function (x: any, n: any) {
        var s = spanOf(x);
        if (used + s > C) { spans[n - 1] += C - used; used = 0; }
        spans.push(s); used += s;
      });
      spans[spans.length - 1] += C - used;
    }
    r.forEach(function (x: any, n: any) { if (put) out[blocks.indexOf(x)] = { span: spans[n], h: hOf(x), order: seen++ }; else out.push({ span: spans[n], h: hOf(x) }); });
  });
  return { bp: bp.name, cols: C, placed: false, blocks: out };
}
/** The styles of the grid and of one block, for what fit() gave. With places the rows are 4 px and the gap below a block is part of its rows. */
function grid(f: any): Record<string, string> {
  var p = f.placed; return { gridTemplateColumns: 'repeat(' + f.cols + ',minmax(0,1fr))', gridAutoRows: p ? ROW + 'px' : '', rowGap: p ? '0' : '', marginBottom: p ? -GAP + 'px' : '' };
}
function css(x: any): Record<string, string> {
  var at = x.x !== undefined;
  return { gridColumn: (at ? x.x + 1 + ' / ' : '') + 'span ' + x.span, gridRow: at ? x.y + 1 + ' / span ' + x.rows : '',
    order: x.order === undefined ? '' : String(x.order), height: x.h + 'px' };
}

export = { EDIT_MIN: EDIT_MIN, ROW: ROW, GAP: GAP, check: check, fit: fit, grid: grid, css: css, rows: rows, fill: fill,
  placed: placed, tall: tall, seat: seat, move: move, beside: beside, without: without, add: add,
  around: around, seatPages: seatPages, across: across, level: level, reading: reading, shut: shut, told: told,
  breakpoint: breakpoint, GROUPS: GROUPS };
