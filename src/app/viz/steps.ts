/* viz/steps.ts — charts about getting from one number to another, and about reaching one. viz.js decides which drawing a view
 * is and calls these with its own helpers (kit K), as it does with marks.js.
 *
 *   waterfall  1 measure: how the values of a field build the total. 2 measures: what each value adds between the first and the second
 *   steps      the conversion funnel: values of one field, or measures next to each other, each as a share of the one before
 *   bullet     a value and its target, one row per value of a field
 *   gauge      a value and its target, one dial per value of a field
 * A target is a second measure, or the target line of Analytics (the same number for everything).
 *
 * Pure, like viz.js. Browser: window.DixiSteps (needs window.DixiMarks; load it before viz.js). Node: require('./viz/steps.js'). */
import type { DrawContext, Group, VizPill } from '../types/view.js';
import type { Dict } from '../types/core.js';
/** What viz.ts lends these drawings: its own helpers. */
type Kit = Dict<any>;
/** One bar: its group, its value, its name on the axis. */
interface Item { g: Group; v: number; name: string; from?: number; to?: number; one?: boolean; other?: number }
import Q = require('../query/engine.js');
import L = require('../query/look.js');
import X = require('./marks.js');

var REST = X.REST;         // up and down (ways in marks.ts) also carry a sign: the color is never the only way to tell
var FORGET = '<span></span>';                          // no legend
var MAXROWS = 500, MAXSTEPS = 30, MAXDIALS = 24;
var note = function (h: string) { return '<div class="vz-note">' + h + '</div>'; }, say = function (s: any) { return '<span>' + s + '</span>'; };
var none = function (v: any) { return v === null || v === undefined || v === '' || !isFinite(v); };
/** The measures of a view, the ones on the axes first. */
function measures(ctx: DrawContext, K: Kit): VizPill[] {
  var sh = ctx.vm.shelves, on = sh.rows.concat(sh.cols).filter(K.isM); return on.length ? on : ctx.ms;
}
/** The number of the target line, when there is one. */
function line(ctx: DrawContext) { var a = (ctx.vm.analytics || []).filter(function (x) { return x.t === 'const' && !none(x.v); })[0]; return a ? Number(a.v) : null; }
/** Can two measures stand on one scale? A percentage or a duration only next to its like. */
function alike(K: Kit, a: VizPill, b: VizPill) { var of = function (p: VizPill) { var f = K.pfmt(p); return f === 'pct' || L.isDuration(f) ? f : 'number'; }; return of(a) === of(b); }
function unlike(K: Kit, a: VizPill, b: VizPill) { return '"' + K.head(a) + '" and "' + K.head(b) + '" are not in the same unit, so they cannot stand on one scale.'; }
function nameOf(K: Kit, D: VizPill[], g: Group) { return K.shown(D.map(function (p) { return K.said(p, g.v[p.id]); }).join(' · ')); }
/** Rows in the order the fields ask for: a sort of the last field by the number, else its own order (dates, the order of the model). */
function order(K: Kit, D: VizPill[], items: Item[], free?: boolean) {
  var last = D[D.length - 1], own: ((x: any, y: any) => number)[] = D.map(K.cmpOf);
  return items.slice().sort(function (a, b) {
    for (var i = 0; i < D.length; i++) {
      var p = D[i], x = a.g.v[p.id], y = b.g.v[p.id];
      if (p === last && (p.sort === 'md' || p.sort === 'ma' || (free && !p.sort && !p.level && !p.bin && !L.isList(p.order)))) { if (a.v !== b.v) return p.sort === 'ma' ? a.v - b.v : b.v - a.v; return Q.compare(x, y); }
      var c = p.sort ? Q.compare(x, y) : own[i](x, y); if (c) return p.sort === 'za' ? -c : c;
    }
    return 0;
  });
}
var cut = function (t: string, n: number) { return t.length > n ? t.slice(0, Math.max(1, n - 1)) + '…' : t; };
var svg = function (W: number, H: number, s: string) { return '<svg class="vz vz-tree" width="' + W + '" height="' + H + '">' + s + '</svg>'; };
var rect = function (k: number | null, x: number, y: number, w: number, h: number, c: string, more?: string) {
  return '<rect' + (k === null ? '' : ' data-k="' + k + '"') + ' x="' + x.toFixed(1) + '" y="' + y.toFixed(1) + '" width="' + Math.max(0, w).toFixed(1) + '" height="' + Math.max(0, h).toFixed(1) + '" fill="' + c + '" ' + (more || 'rx="2"') + '/>'; };

/* ── waterfall ──────────────────────────────────────────────────────────────────────────────────── */
var FLAT = 0.25;                                      // steps that all happen in a quarter of the height or less: the axis may leave 0 out
function waterfall(ctx: DrawContext, K: Kit) {
  var UP = X.ways(ctx).up, DOWN = X.ways(ctx).down, vm = ctx.vm, name = 'Waterfall', M = measures(ctx, K), D: VizPill[] = K.dimsOf(vm.shelves), no = function (t: string) { return K.need(K.esc(t), name); };
  if (!D.length || !M.length || M.length > 2) return no('A waterfall requires a dimension on Columns and a measure on Rows: how its values build the total. With two measures on Rows it goes from the first to the second, such as from last year to this year.');
  var bad = M.filter(function (p) { return !p.adds; })[0];
  if (bad) return no('The steps of a waterfall must add up to a total. "' + K.head(bad) + '" does not: use a sum or a count, without a table calculation.');
  if (M[1] && !alike(K, M[0], M[1])) return no(unlike(K, M[0], M[1]));
  var A = M[0], B = M[1], f = function (v: any) { return K.num(A, v); }, mixed = !!B, signed = function (v: number) { return (v > 0 && mixed ? '+' : '') + f(v); }, left = 0, half = 0, items: Item[] = [];
  vm.groups.forEach(function (g) {
    var a = g.m[A.id], b = B ? g.m[B.id] : 0;
    if (none(a) && (!B || none(b))) { left++; return; }
    if (B && (none(a) || none(b))) half++;             // no rows in one of the two: a sum of nothing is 0, and the ends would not meet without it
    items.push({ g: g, v: B ? (Number(b) || 0) - (Number(a) || 0) : Number(a), name: nameOf(K, D, g) });
  });
  if (!items.length) return no('No data for the current filters.');
  mixed = mixed || items.some(function (x) { return x.v < 0; });          // where everything goes up, a plus on every bar says nothing
  items = order(K, D, items);
  var sumOf = function (p: VizPill) { return items.reduce(function (s, x) { return s + (Number(x.g.m[p.id]) || 0); }, 0); }, start = B ? sumOf(A) : 0, end = B ? sumOf(B) : sumOf(A);
  var reach = [Math.min(0, start, end), Math.max(0, start, end)], run = start; items.forEach(function (x) { run += x.v; reach = [Math.min(reach[0], run), Math.max(reach[1], run)]; });
  var W = vm.width || 800, l = K.side(A, reach[0], reach[1]), pad = 10, ends = B ? 2 : 1, room = Math.max(6, Math.floor((W - l - pad) / 46) - ends), inTime = D.some(function (p) { return p.level || p.bin; }), folded = 0;
  // More steps than there is room for: the smallest ones become one. Periods stay, the chart gets wider instead.
  if (!inTime && items.length > room) {
    var keep = items.slice().sort(function (a, b) { return Math.abs(b.v) - Math.abs(a.v); }).slice(0, room - 1), rest = items.filter(function (x) { return keep.indexOf(x) < 0; });
    folded = rest.length; items = items.filter(function (x) { return keep.indexOf(x) >= 0; }).concat({ g: { v: {}, m: {} }, v: rest.reduce(function (s, x) { return s + x.v; }, 0), name: K.shown('Other'), other: folded });
  }
  var at = start, lo = Math.min(start, end), hi = Math.max(start, end);
  items.forEach(function (x) { x.from = at; at += x.v; x.to = at; lo = Math.min(lo, at); hi = Math.max(hi, at); });
  var bars = (B ? [{ total: start, name: K.shown(K.head(A)) }] : [] as any[]).concat(items, [{ total: end, name: B ? K.shown(K.head(B)) : K.shown('Total') }]), n = bars.length, cw = Math.max(26, (W - l - pad) / n), Wt = l + cw * n + pad;
  var tall = (vm.height || 400) - 10, low = tall < 280;                 // a small card: short words, so that the note about the axis is never cut off
  var broken = !!B && lo > 0 && hi - lo < FLAT * hi, notes = [broken ? low ? 'The axis does not start at 0.' : 'The axis does not start at 0, so that the steps can be seen: do not compare the heights of the two totals.' : '', folded ? 'The ' + folded + ' smallest steps are drawn together as "Other".' : '',
    left ? 'Values that are empty are not drawn: ' + left + '.' : '', half ? 'Present in only one of the two measures, counted as 0 in the other: ' + half + '.' : ''].filter(Boolean);
  var longest = bars.reduce(function (m, x) { return Math.max(m, x.name.length); }, 0), turn = cw < Math.min(longest, 14) * 6.2 + 6, H = Math.max(130, tall - (notes.length ? K.room(notes.join(' ').length, W) : 0));
  var foot = turn ? Math.min(112, longest * 5 + 18, Math.max(52, H * 0.4)) : 26, letters = Math.max(6, Math.min(22, Math.round((foot - 14) / 4.4))), bot = H - foot, top = low ? 34 : 40, brief = short(items.filter(function (x) { return !x.other; }).map(function (x) { return x.name; }), letters);
  var ax = K.nice(broken ? lo - (hi - lo) * 0.35 : Math.min(0, lo), broken ? hi : Math.max(0, hi), Math.max(2, Math.floor((bot - top) / 45)), A);
  if (broken) { var from = lo - (hi - lo) * 0.35; ax = { lo: from, hi: hi, ticks: ax.ticks.filter(function (t: number) { return t > from && t <= hi; }) }; }      // no rounding: the steps get all the height
  var base = broken ? ax.lo : 0;
  var Y = function (v: number) { return bot - (v - ax.lo) / (ax.hi - ax.lo) * (bot - top); }, s = K.T(4, 12, B ? K.part(K.head(A) + ' → ' + K.head(B)) : K.head(A), { weight: 700, ink: 1 }), seen: Dict = {}, bw = Math.min(64, cw * 0.72);
  ax.ticks.forEach(function (t: number) { s += '<line x1="' + l + '" x2="' + (Wt - pad) + '" y1="' + Y(t) + '" y2="' + Y(t) + '" class="vz-grid"/>' + K.T(l - 6, Y(t) + 3, K.tickV(ax, t, A), { anchor: 'end', size: 10 }); });
  if (!broken) s += '<line x1="' + l + '" x2="' + (Wt - pad) + '" y1="' + Y(0) + '" y2="' + Y(0) + '" class="vz-axis"/>';
  ctx.nMarks = n;
  bars.forEach(function (x: any, i) {
    var cx = l + cw * i + cw / 2, x0 = cx - bw / 2, isTotal = 'total' in x, a = isTotal ? base : x.from, b = isTotal ? x.total : x.to, y1 = Math.min(Y(a), Y(b)), h = Math.max(1, Math.abs(Y(a) - Y(b))), c = isTotal ? REST : x.v >= 0 ? UP : DOWN, k: number | null = null;
    seen[isTotal ? 'total' : x.v >= 0 ? 'up' : 'down'] = 1;
    if (!isTotal && !x.other) {
      var was = B ? Number(x.g.m[A.id]) || 0 : 0;
      x.g.tip = (B ? [['Change', signed(x.v)]].concat(was > 0 ? [['Change in percent', (x.v > 0 ? '+' : '') + K.fmtV(x.v / was, 'pct')]] : []) : end ? [['Share of the total', K.fmtV(x.v / end, 'pct')]] : []).concat([['Total after this step', f(x.to)]]);
      k = ctx.mark(x.g);
    }
    var bar = rect(k, x0, y1, bw, h, c); s += k === null ? '<g><title>' + K.esc(K.own(x.name) + ': ' + (isTotal ? f(x.total) : signed(x.v))) + '</title>' + bar + '</g>' : bar;
    if (broken && isTotal) s += '<path d="M' + (x0 - 3) + ',' + (bot - 9) + 'l' + (bw + 6) + ',-6" stroke="var(--surface,#fff)" stroke-width="4"/>';       // the bar is cut
    if (i < n - 1) s += '<line x1="' + (x0 + bw) + '" x2="' + (x0 + cw) + '" y1="' + Y(b) + '" y2="' + Y(b) + '" class="vz-trend" stroke-opacity=".45" stroke-dasharray="2 2"/>';
    var t = isTotal ? f(x.total) : signed(x.v); if (t.length * 5.8 <= cw + 4) s += K.T(cx, y1 - 5, t, { anchor: 'middle', size: 10, ink: 1, weight: isTotal ? 700 : 0 });
    s += turn ? K.T(cx + 3, bot + 12, K.own(isTotal ? cut(x.name.length > letters && x.name.indexOf(' · ') > 0 ? '…' + x.name.split(' · ').pop() : x.name, letters - 2) : brief(x.name)), { anchor: 'end', size: 10, rot: -55, ink: 1, weight: isTotal ? 700 : 0 }) : K.T(cx, bot + 16, K.own(cut(x.name, Math.floor(cw / 6))), { anchor: 'middle', size: 10, ink: 1, weight: isTotal ? 700 : 0 });
  });
  ctx.legend = seen.up && !seen.down && !B ? FORGET : '<div class="vz-legend">' + [['up', UP, 'Increase'], ['down', DOWN, 'Decrease'], ['total', REST, 'Total']].filter(function (e) { return seen[e[0]]; }).map(function (e) { return '<span><i style="background:' + e[1] + '"></i>' + e[2] + '</span>'; }).join('') + '</div>';
  return { label: name, html: svg(Wt, H, s) + (notes.length ? note(notes.map(say).join(' ')) : '') };
}

/* ── conversion funnel ──────────────────────────────────────────────────────────────────────────── */
function steps(ctx: DrawContext, K: Kit) {
  var UP = X.ways(ctx).up, vm = ctx.vm, name = 'Conversion funnel', M = measures(ctx, K), D: VizPill[] = K.dimsOf(vm.shelves), no = function (t: string) { return K.need(K.esc(t), name); };
  if (!M.length || D.length > 1 || (!D.length && M.length < 2)) return no('A conversion funnel requires the steps of a process: either one dimension whose values are the steps and one measure, or two or more measures without a dimension, such as visits, orders and paid orders.');
  if (D.length) M = M.slice(0, 1);
  var bad = M.filter(function (p) { var k = K.pfmt(p); return k === 'pct' || k === 'int' || L.isDuration(k); })[0];
  if (bad) return no('"' + K.head(bad) + '" is not an amount. A conversion funnel compares how many are left at each step: use counts or sums.');
  K.tableCalcs(ctx, D, function () { return ''; }, function (g: Group) { return D.length ? g.v[D[0].id] : 0; });
  var g0 = vm.groups[0], raw: Item[] = D.length ? vm.groups.map(function (g) { return { g: g, v: ctx.val(g, M[0]), name: nameOf(K, D, g) }; })
    : M.map(function (p) { var one: Group = { v: {}, m: {}, c: {}, part: [g0] }, v = ctx.val(g0, p); if (p.calc) one.c![p.id] = v; else one.m[p.id] = v; return { g: one, v: v, name: K.shown(K.head(p)) }; });
  var items = raw.filter(function (x) { return !none(x.v); }), left = raw.length - items.length; items.forEach(function (x) { x.v = Number(x.v); });
  var neg = items.filter(function (x) { return x.v < 0; })[0]; if (neg) return no('A conversion funnel cannot show values below zero, and "' + K.own(neg.name) + '" is ' + K.num(M[0], neg.v) + '.');
  if (D.length) items = order(K, D, items, true);
  var more = Math.max(0, items.length - MAXSTEPS); items = items.slice(0, MAXSTEPS);
  var max = items.reduce(function (m, x) { return Math.max(m, x.v); }, 0); if (!max) return no('No values above zero for the current filters.');
  var n = items.length, W = vm.width || 800, f = function (i: number) { return K.num(M[D.length ? 0 : raw.indexOf(items[i])], items[i].v); }, share = function (a: number, b: number) { return b > 0 ? K.fmtV(a / b, 'pct') : '—'; };
  var grows = false, loss = { i: 0, v: 0 }; for (var j = 1; j < n; j++) { var d = items[j - 1].v - items[j].v; if (d < 0) grows = true; if (d > loss.v) loss = { i: j, v: d }; }
  var notes = [n > 2 && loss.i ? 'Largest loss: ' + K.esc(K.own(items[loss.i - 1].name) + ' → ' + K.own(items[loss.i].name)) + ', ' + K.written(M[0], loss.v) + ' (' + share(loss.v, items[loss.i - 1].v) + ').' : '', grows ? 'A step is larger than the one before it. Check the order of the steps: sort the field, or drag the measures.' : '',
    left ? 'Steps without a value are not drawn: ' + left + '.' : '', more ? 'Showing the first ' + MAXSTEPS + ' of ' + (MAXSTEPS + more) + ' steps.' : ''].filter(Boolean);
  var small = W < 460, longest = items.reduce(function (m, x) { return Math.max(m, x.name.length); }, 0), nameW = Math.min(W * 0.3, Math.max(60, longest * 6.4 + 10)), colW = small ? 62 : 84, cols = small ? 1 : 2, zone = Math.max(60, W - nameW - cols * colW - 12), mid = nameW + zone / 2, head = 24;
  var H0 = (vm.height || 400) - 10 - (notes.length ? K.room(notes.join(' ').length, W) : 0), rh = Math.max(26, Math.min(64, (H0 - head) / n)), bh = rh * 0.64, H = head + rh * n, s = '';
  s += K.T(0, 12, D.length ? K.named(D[0]) : K.shown('Step'), { weight: 700, ink: 1 }) + K.T(mid, 12, D.length ? K.head(M[0]) : '', { weight: 700, ink: 1, anchor: 'middle' }) + K.T(W - (cols - 1) * colW - 4, 12, 'Of previous', { anchor: 'end' }) + (small ? '' : K.T(W - 4, 12, 'Of first', { anchor: 'end' }));
  ctx.nMarks = n;
  items.forEach(function (x, i) {
    var w = Math.max(2, x.v / max * zone), y = head + i * rh, t = f(i), nx = items[i + 1], cy = y + bh / 2 + 4;
    x.g.tip = i ? [['Share of the previous step', share(x.v, items[i - 1].v)], ['Share of the first step', share(x.v, items[0].v)], ['Lost since the previous step', K.num(M[0], items[i - 1].v - x.v)]] : [];
    if (nx) { var w2 = Math.max(2, nx.v / max * zone); s += '<path d="M' + (mid - w / 2).toFixed(1) + ',' + (y + bh) + 'L' + (mid + w / 2).toFixed(1) + ',' + (y + bh) + 'L' + (mid + w2 / 2).toFixed(1) + ',' + (y + rh) + 'L' + (mid - w2 / 2).toFixed(1) + ',' + (y + rh) + 'Z" fill="' + UP + '" fill-opacity=".14"/>'; }
    s += rect(ctx.mark(x.g), mid - w / 2, y, w, bh, UP);
    s += K.T(0, cy, K.own(cut(x.name, Math.floor(nameW / 6.2))), { ink: 1 });
    var inside = t.length * 7 + 10 <= w, over = !inside && K.counted(M[0]) && w / 2 + 5 + t.length * 6.8 > zone / 2;      // a long number of a format: on its bar, never on the next column
    s += K.T(inside || over ? mid : mid + w / 2 + 5, cy, t, { anchor: inside || over ? 'middle' : 'start', weight: 700, ink: inside ? 0 : 1, fill: inside ? '#fff' : '', halo: over });
    if (i) s += K.T(W - (cols - 1) * colW - 4, cy, share(x.v, items[i - 1].v), { anchor: 'end', ink: 1, weight: i === loss.i && n > 2 ? 700 : 0 });
    if (!small) s += K.T(W - 4, cy, share(x.v, items[0].v), { anchor: 'end' });
  });
  ctx.legend = FORGET;
  return { label: name, html: svg(W, H, s) + (notes.length ? note(notes.map(say).join(' ')) : '') };
}

/* ── a value and its target ─────────────────────────────────────────────────────────────────────── */
/** What a bullet chart and a gauge share: the value, its target, and what to say when they do not fit together. */
function goal(ctx: DrawContext, K: Kit) {
  var M = measures(ctx, K), con = line(ctx), V = M[0], T = M[1], pct = !!V && K.pfmt(V) === 'pct';
  return { V: V, T: T, con: con, pct: pct, has: !!T || con !== null, clash: V && T && !alike(K, V, T) ? unlike(K, V, T) : '',
    of: function (g: Group) { var t = T ? ctx.val(g, T) : con; return none(t) ? null : Number(t); }, val: function (g: Group) { var v = ctx.val(g, V); return none(v) ? null : Number(v); } };
}
/** The lines of the tooltip: how far a value is from its target. */
function toTarget(K: Kit, o: any, v: number, t: number | null) {
  if (t === null) return [];
  var f = function (x: number) { return K.num(o.V, x); }, d = v - t;
  return (o.T ? [] : [['Target', f(t)]]).concat(o.pct || t <= 0 ? [] : [['Of the target', K.fmtV(v / t, 'pct')]], [['Difference', (d > 0 ? '+' : '') + (o.pct ? (d * 100).toFixed(1) + ' pp' : f(d))]]);
}
function bullet(ctx: DrawContext, K: Kit) {
  var UP = X.ways(ctx).up, vm = ctx.vm, name = 'Bullet chart', o = goal(ctx, K), D: VizPill[] = K.dimsOf(vm.shelves), no = function (t: string) { return K.need(K.esc(t), name); };
  if (!o.V || !o.has) return no('A bullet chart requires a dimension on Rows and two measures on Columns: the value, then its target. When the target is one number for all, add a Target line from Analytics instead of the second measure.');
  if (o.clash) return no(o.clash);
  K.tableCalcs(ctx, [], function () { return ''; }, function () { return 0; });
  var raw = vm.groups.map(function (g) { return { g: g, v: o.val(g), name: D.length ? nameOf(K, D, g) : K.shown(K.head(o.V)) }; }), items = order(K, D, raw.filter(function (x) { return x.v !== null; }) as Item[]), left = raw.length - items.length;
  if (!items.length) return no('No data for the current filters.');
  var more = Math.max(0, items.length - MAXROWS); items = items.slice(0, MAXROWS);
  var goals = items.map(function (x) { return o.of(x.g); }), bare = goals.filter(function (t) { return t === null; }).length, lo = 0, hi = 0; items.forEach(function (x, i) { lo = Math.min(lo, x.v, goals[i] || 0); hi = Math.max(hi, x.v, goals[i] || 0); });
  var notes = [left ? 'Values that are empty are not drawn: ' + left + '.' : '', bare ? 'Without a target: ' + bare + '.' : '', more ? 'Showing ' + MAXROWS + ' of ' + (MAXROWS + more) + ' rows.' : ''].filter(Boolean);
  var W = vm.width || 800, small = W < 460, longest = items.reduce(function (m, x) { return Math.max(m, x.name.length); }, 0), nameW = Math.min(W * 0.32, Math.max(60, longest * 6.4 + 10)), colW = small ? 58 : 78, colV = K.counted(o.V) ? Math.max(colW, 14 + 6.2 * Math.max.apply(null, items.map(function (x) { return K.num(o.V, x.v).length; }))) : colW, plot = Math.max(80, W - nameW - colV - colW - 8), top = 40, H0 = (vm.height || 400) - 10 - (notes.length ? K.NOTE : 0);
  var rh = vm.fit === 'entire' ? Math.max(12, Math.min(40, (H0 - top) / items.length)) : Math.max(24, Math.min(40, (H0 - top) / items.length)), H = top + rh * items.length + 4, f = function (v: any) { return K.num(o.V, v); }, ax = K.nice(lo, hi, Math.max(2, Math.floor(plot / Math.max(90, K.side(o.V, lo, hi)))), o.V);
  var X0 = function (v: number) { return nameW + (v - ax.lo) / (ax.hi - ax.lo) * plot; }, s = K.T(0, 12, D.map(K.named).join(' · '), { weight: 700, ink: 1 }) + K.T(nameW, 12, K.head(o.V), { weight: 700, ink: 1 }) + K.T(W - colW - 4, 12, 'Value', { anchor: 'end' }) + K.T(W - 4, 12, o.pct ? 'Target' : 'Of target', { anchor: 'end' });
  var every = K.thin(o.V, ax, plot); ax.ticks.forEach(function (t: number, i: number) { s += '<line x1="' + X0(t) + '" x2="' + X0(t) + '" y1="' + (top - 6) + '" y2="' + H + '" class="vz-grid"/>' + (i % every ? '' : K.T(X0(t), 28, K.tickV(ax, t, o.V), { anchor: i ? i === ax.ticks.length - 1 ? 'end' : 'middle' : 'start', size: 10 })); });
  s += '<line x1="' + X0(0) + '" x2="' + X0(0) + '" y1="' + (top - 6) + '" y2="' + H + '" class="vz-axis"/>'; ctx.nMarks = items.length;
  items.forEach(function (x, i) {
    var t = goals[i], y = top + i * rh, cy = y + rh / 2, h = Math.max(4, rh * 0.34), H1 = Math.max(8, rh * 0.68), k; x.g.tip = toTarget(K, o, x.v, t) as [string, string][]; k = ctx.mark(x.g);
    // The pale band is what was asked for, the solid bar what was reached, the upright line the target itself.
    if (t !== null) s += rect(k, Math.min(X0(0), X0(t)), cy - H1 / 2, Math.abs(X0(t) - X0(0)), H1, REST, 'fill-opacity=".22"');
    s += rect(k, Math.min(X0(0), X0(x.v)), cy - h / 2, Math.max(1, Math.abs(X0(x.v) - X0(0))), h, UP, 'rx="1.5"');
    if (t !== null) s += '<line data-k="' + k + '" x1="' + X0(t) + '" x2="' + X0(t) + '" y1="' + (cy - H1 / 2) + '" y2="' + (cy + H1 / 2) + '" class="vz-trend" stroke-width="2.6"/>';
    if (rh >= 12) s += K.T(0, cy + 4, K.own(cut(x.name, Math.floor(nameW / 6.4))), { ink: 1 }) + K.T(W - colW - 4, cy + 4, f(x.v), { anchor: 'end', ink: 1 }) + K.T(W - 4, cy + 4, t === null ? '—' : o.pct ? f(t) : t > 0 ? K.fmtV(x.v / t, 'pct') : '—', { anchor: 'end', ink: 1, weight: 700 });
  });
  ctx.legend = '<div class="vz-legend"><span><i style="background:' + UP + '"></i>' + K.esc(K.head(o.V)) + '</span><span><i style="background:' + REST + ';opacity:.45"></i>' + (o.T ? K.esc(K.head(o.T)) : 'Target') + '</span></div>';
  return { label: name, html: svg(W, H, s) + (notes.length ? note(notes.map(say).join(' ')) : '') };
}
function gauge(ctx: DrawContext, K: Kit) {
  var UP = X.ways(ctx).up, vm = ctx.vm, name = 'Gauge', o = goal(ctx, K), D: VizPill[] = K.dimsOf(vm.shelves), no = function (t: string) { return K.need(K.esc(t), name); };
  if (!o.V || (!o.has && !o.pct)) return no('A gauge requires a measure and its target: a second measure, or a Target line from Analytics. A percentage needs no target: the full dial is 100%.');
  if (o.clash) return no(o.clash);
  K.tableCalcs(ctx, [], function () { return ''; }, function () { return 0; });
  var raw = vm.groups.map(function (g) { return { g: g, v: o.val(g), name: D.length ? nameOf(K, D, g) : '' }; }), items = order(K, D, raw.filter(function (x) { return x.v !== null; }) as Item[]), left = raw.length - items.length;
  if (!items.length) return no('No data for the current filters.');
  var more = Math.max(0, items.length - MAXDIALS); items = items.slice(0, MAXDIALS);
  var notes = [left ? 'Values that are empty are not drawn: ' + left + '.' : '', more ? 'Showing the first ' + MAXDIALS + ' of ' + (MAXDIALS + more) + '. For more, use a bullet chart.' : ''].filter(Boolean);
  var W = vm.width || 800, H0 = Math.max(150, (vm.height || 400) - 10 - (notes.length ? K.NOTE : 0)), n = items.length, best = { r: 0, c: 1 }, text = D.length ? 58 : 44, f = function (v: any) { return K.num(o.V, v); }, s = '';
  for (var c = 1; c <= n; c++) { var r0 = Math.min((W / c - 24) / 2, H0 / Math.ceil(n / c) - text - 14); if (r0 > best.r) best = { r: r0, c: c }; }
  if (best.r < 52) best = { r: 52, c: Math.max(1, Math.floor(W / 140)) };          // too many for this height: the chart gets longer, the dials stay readable
  var R = Math.min(best.r, 170), cols = Math.min(n, best.c), cw = W / cols, ch = R + text + 14, H = ch * Math.ceil(n / cols), T = Math.max(9, R * 0.2); ctx.nMarks = n;
  items.forEach(function (x, i) {
    var t = o.of(x.g), top = o.pct ? Math.max(1, x.v, t || 0) : Math.max(t || 0, x.v, 0), cx = cw * (i % cols) + cw / 2, cy = ch * Math.floor(i / cols) + R + 10, at = function (v: number) { return Math.PI + Math.PI * Math.max(0, Math.min(1, top > 0 ? v / top : 0)); }, k;
    x.g.tip = toTarget(K, o, x.v, t) as [string, string][]; k = ctx.mark(x.g);
    s += '<path data-k="' + k + '" d="' + X.ring(cx, cy, R - T, R, Math.PI, 2 * Math.PI) + '" fill="' + REST + '" fill-opacity=".22"/>';
    if (x.v > 0 && top > 0) s += '<path data-k="' + k + '" d="' + X.ring(cx, cy, R - T, R, Math.PI, at(x.v)) + '" fill="' + UP + '"/>';
    if (t !== null && t > 0) { var a = at(t), p = function (r: number) { return (cx + r * Math.cos(a)).toFixed(1) + ',' + (cy + r * Math.sin(a)).toFixed(1); }; s += '<path d="M' + p(R - T - 3) + 'L' + p(R + 4) + '" class="vz-trend" stroke-width="3"/>'; }
    s += K.T(cx, cy - 4, f(x.v), { anchor: 'middle', size: K.within(o.V, f(x.v), 1.9 * (R - T), Math.round(Math.max(13, Math.min(30, R * 0.28)))), weight: 800, ink: 1 });
    var mark = function (v: number) { return K.counted(o.V) ? K.tickV({ ticks: [0, top] }, v, o.V) : f(v); };
    s += K.T(cx - R + T / 2, cy + 13, mark(0), { anchor: 'middle', size: 9 }) + K.T(cx + R - T / 2, cy + 13, mark(top), { anchor: 'middle', size: 9 });
    var under = t === null ? '' : o.pct || t <= 0 ? K.part('Target: ' + K.own(f(t))) : K.part(K.own(K.fmtV(x.v / t, 'pct')) + ' of target ' + K.own(f(t)));
    s += K.T(cx, cy + 28, under || K.head(o.V), { anchor: 'middle', size: K.within(o.V, K.shown(under || K.head(o.V)), cw - 6, 11), ink: under ? 1 : 0 });
    if (D.length) s += K.T(cx, cy + 45, K.own(cut(x.name, Math.floor(cw / 6.8))), { anchor: 'middle', size: 12, weight: 700, ink: 1 });
  });
  ctx.legend = '<div class="vz-legend"><span><i style="background:' + UP + '"></i>' + K.esc(K.head(o.V)) + '</span>' + (o.has ? '<span>' + (o.T ? K.part('Target: ' + K.esc(K.head(o.T))) : 'Target') + '</span>' : '') + '</div>';
  return { label: name, html: svg(W, H, s) + (notes.length ? note(notes.map(say).join(' ')) : '') };
}

/** Names too long for their place: the words that all of them start with go first, because the rest is what tells them apart. */
function short(names: string[], max: number) {
  var words = (names[0] || '').split(' '), n = 0;
  if (names.length > 1 && names.some(function (s) { return s.length > max; })) while (n < words.length - 1 && names.every(function (s) { return s.indexOf(words.slice(0, n + 1).join(' ') + ' ') === 0; })) n++;
  var skip = n ? words.slice(0, n).join(' ').length + 1 : 0;
  return function (s: string) { return cut(skip && names.indexOf(s) >= 0 ? '…' + s.slice(skip) : s, max); };
}

export = { waterfall, steps, bullet, gauge };
