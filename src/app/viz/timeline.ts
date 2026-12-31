/* viz/timeline.ts — the timeline (Gantt) of viz.js: one bar per value of the fields on Rows, from a first day to a last day.
 *
 *   Rows     what the bars are: a task, or a group and a task
 *   Columns  two dates: the start and the end (one date alone: a bar of one day)
 *   Color    a field (optional)       a percentage on any shelf fills the bar as far as it is done (optional)
 * Several rows of data for one bar: it runs from the earliest start to the latest end. Their percentages cannot be put together from
 * here, so none is shown. What has no usable dates is left out, and said.
 *
 * Pure, like viz.js. Browser: window.DixiTimeline (needs window.DixiQuery; load it before viz.js). Node: require('./viz/timeline.js'). */
import type { DrawContext, Group, VizPill } from '../types/view.js';
import type { Dict } from '../types/core.js';
/** What viz.ts lends these drawings: its own helpers. */
type Kit = Dict<any>;
interface Bar { key: string; g: Group; from: string; to: string; done: number | null; rows: number; at: number; color?: any }
import Q = require('../query/engine.js');

var NAME = 'Timeline', MAX = 300, DAY = 864e5;
var num = function (d: string) { return Date.parse(d + 'T00:00:00Z') / DAY; }, day = function (n: number) { return new Date(n * DAY).toISOString().slice(0, 10); };
var note = function (h: string) { return '<div class="vz-note">' + h + '</div>'; }, say = function (s: any) { return '<span>' + s + '</span>'; };

function gantt(ctx: DrawContext, K: Kit) {
  var vm = ctx.vm, sh = vm.shelves, isDate = function (p: VizPill) { return p.kind === 'd' && !!p.level && Q.LEVELS.indexOf(p.level) >= 0; };
  var dates = sh.cols.concat(sh.rows).filter(isDate), names = sh.rows.filter(function (p) { return p.kind === 'd' && !isDate(p); }), hue = sh.color.filter(function (p) { return p.kind === 'd'; })[0], pct = ctx.ms.filter(function (p) { return K.pfmt(p) === 'pct'; })[0];
  if (!dates.length || !names.length) return K.need('A timeline requires a field on Rows, such as the task, and two dates on Columns: the start and the end.', NAME);
  var A = dates[0], B = dates[1], by: Dict<Bar> = {}, bars: Bar[] = [], lost: Dict = {}, joined = 0;
  vm.groups.forEach(function (g) {
    var key = JSON.stringify(names.map(function (p) { return g.v[p.id]; })), a = Q.isoDay(g.v[A.id]), z = B ? Q.isoDay(g.v[B.id]) : null, b = by[key];
    if (z && B.level !== 'day') z = Q.shiftLevel(Q.shiftLevel(z, B.level, 1), 'day', -1);           // an end by month: its last day
    if (!a || (z && z < a)) { lost[key] = 1; return; }
    z = z || a;
    if (!b) { b = by[key] = { key: key, g: g, from: a, to: z, done: pct ? g.m[pct.id] : null, rows: 1, at: bars.length, color: hue && g.v[hue.id] }; bars.push(b); return; }
    b.rows++; if (a < b.from) b.from = a; if (z > b.to) b.to = z; b.done = null; if (hue && b.color !== g.v[hue.id]) b.color = undefined;
  });
  var missing = Object.keys(lost).filter(function (k) { return !by[k]; }).length;
  if (!bars.length) return { html: note('No row has a start date that is on or before its end date.'), label: NAME };
  if (pct) joined = bars.filter(function (b) { return b.rows > 1; }).length;
  var order: ((x: any, y: any) => number)[] = names.map(K.cmpOf), sorts = names.some(function (p) { return p.sort === 'az' || p.sort === 'za'; });
  bars.sort(function (x, y) {
    for (var i = 0; i < names.length; i++) { var p = names[i], last = i === names.length - 1; if (last && !sorts) break; var c = order[i](x.g.v[p.id], y.g.v[p.id]); if (c) return p.sort === 'za' ? -c : c; }
    return x.from < y.from ? -1 : x.from > y.from ? 1 : x.to < y.to ? -1 : x.to > y.to ? 1 : x.at - y.at;
  });
  var all = bars.length, W = Math.max(260, vm.width || 800); bars = bars.slice(0, MAX);
  var notes = [all > MAX ? 'Showing the first ' + MAX + ' of ' + all + '.' : '', missing ? 'Without usable dates, not drawn: ' + missing + '.' : '', joined ? 'Bars that stand for several rows run from the first start to the last end, without a percentage: ' + joined + '.' : ''].filter(Boolean);
  var lo = Math.min.apply(null, bars.map(function (b) { return num(b.from); })), hi = Math.max.apply(null, bars.map(function (b) { return num(b.to) + 1; })), pad = Math.max(1, (hi - lo) * 0.02); lo -= pad; hi += pad;
  var text = bars.map(function (b) { return names.map(function (p) { return K.said(p, b.g.v[p.id]); }).join(' · '); }), long = text.reduce(function (m, t) { return Math.max(m, K.shown(t).length); }, 0);
  var left = Math.min(W * 0.36, long * 6.4 + 14), right = pct ? 44 : 10, top = 26, under = notes.length ? K.room(notes.join(' ').length, W) : 0, room = (vm.height || 400) - top - 8 - under, rh = Math.max(22, Math.min(38, room / bars.length)), H = top + rh * bars.length + 6, bh = Math.min(18, rh - 8);
  if (H + under > (vm.height || 400)) W -= 18;                                  // the scroll bar of the card needs its place
  var X = function (d: number) { return left + (W - left - right) * (d - lo) / (hi - lo); }, s = '', today = vm.today ? num(vm.today) : NaN, now = today > lo && today < hi, mark = K.shown('Today'), tx = now ? Math.max(left, Math.min(W - mark.length * 6.2, X(today) - mark.length * 3.1)) : 0;
  ticks(lo, hi, Math.max(2, Math.floor((W - left - right) / 58))).forEach(function (t) {
    var x = X(t.at), w = t.text.length * 5.6; if (x < left - 1) return; s += '<line x1="' + x.toFixed(1) + '" x2="' + x.toFixed(1) + '" y1="' + (top - 6) + '" y2="' + (H - 4) + '" class="vz-grid"/>';
    if (x + w < W && !(now && x < tx + mark.length * 6.2 + 4 && x + w > tx - 4)) s += K.T(x + 2, 13, K.part(t.text), { size: 10 });
  });
  bars.forEach(function (b, i) {
    var y = top + rh * i + rh / 2, x = X(num(b.from)), w = Math.max(4, X(num(b.to) + 1) - x), c = hue ? b.color === undefined ? 'var(--muted,#8a94ad)' : ctx.color(b.color) : ctx.tint(undefined, null, vm.pal ? vm.pal[0] : 'var(--brand,#4C3FE0)'), q = b.done === null || b.done === undefined || !isFinite(b.done) ? null : Math.max(0, Math.min(1, b.done)), g: Group = { v: {}, m: b.rows > 1 ? {} : b.g.m, c: b.g.c };
    names.forEach(function (p) { g.v[p.id] = b.g.v[p.id]; }); if (hue && b.color !== undefined) g.v[hue.id] = b.color;
    g.tip = [['Start', Q.levelLabel(b.from, 'day')], ['End', Q.levelLabel(b.to, 'day')], ['Length', (num(b.to) - num(b.from) + 1) + (b.to === b.from ? ' day' : ' days')]];
    var full = K.shown(text[i]), most = Math.max(3, Math.floor((left - 10) / 6.2)), k = ctx.mark(g), box = function (bw: number, o: number) { return '<rect data-k="' + k + '" x="' + x.toFixed(1) + '" y="' + (y - bh / 2).toFixed(1) + '" width="' + bw.toFixed(1) + '" height="' + bh.toFixed(1) + '" rx="4" fill="' + c + '" fill-opacity="' + o + '"/>'; };
    s += K.T(0, y + 4, full.length > most ? K.own(full.slice(0, most - 1) + '…') : text[i], { size: 11.5, ink: 1 }) + box(w, pct && q !== null ? 0.28 : 0.9) + (q ? box(Math.max(3, w * q), 1) : '') + (q === null ? '' : K.T(x + w + 5, y + 4, K.fmtV(b.done, 'pct').replace('.0%', '%'), { size: 10 }));
  });
  if (now) s += K.T(tx, 13, K.part('Today'), { size: 10, ink: 1, weight: 700 }) + '<line x1="' + X(today).toFixed(1) + '" x2="' + X(today).toFixed(1) + '" y1="' + (top - 8) + '" y2="' + (H - 2) + '" stroke="#d92d20" stroke-width="1.5" stroke-dasharray="4 3"/>';
  ctx.nMarks = bars.length;
  return { label: NAME, html: '<svg class="vz vz-tree" width="' + W + '" height="' + H + '" role="img" aria-label="Timeline">' + s + '</svg>' + (notes.length ? note(notes.map(say).join(' ')) : '') };
}
/** Mondays, first days of months, quarters or years: the finest that leaves room for the words. */
function ticks(lo: number, hi: number, most: number) {
  var lv = ['week', 'month', 'quarter', 'year'].filter(function (l) { return (hi - lo) / ({ week: 7, month: 30, quarter: 91, year: 365 } as Dict<number>)[l] <= most; })[0] || 'year', out: { at: number; text: string }[] = [], d = Q.levelOf(day(Math.floor(lo)), lv), seen = '';
  for (var i = 0; i < 400 && num(d) <= hi; i++, d = Q.shiftLevel(d, lv, 1)) {
    if (num(d) < lo) continue;
    var y = d.slice(0, 4), mo = Q.MON[Number(d.slice(5, 7)) - 1]; out.push({ at: num(d), text: lv === 'year' ? y : (lv === 'week' ? Number(d.slice(8)) + ' ' : '') + mo + (y !== seen && lv !== 'week' ? ' ' + y : '') }); seen = y;
  }
  return out;
}

export = { gantt, ticks };
