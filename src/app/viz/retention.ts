/* viz/retention.ts — cohort retention: a table with one row per cohort, or curves. The numbers come from query/cohort.ts.
 *
 * The table reads like the ones analysts draw by hand: first period, size, then 1, 2, 3… periods later. The top row is the average
 * weighted by size over the cohorts that have finished that period. viz.js calls this with its own helpers (kit K), as steps.js.
 * Marks carry no value of a field: a cell stands for people who started in one period AND came in another, no filter says that.
 *
 * Pure. Browser: window.DixiCohortChart (needs window.DixiCohort; load it before viz.js). Node: require('./viz/retention.js'). */
import type { CohortCell, DrawContext, Group, ViewModel, VizPill } from '../types/view.js';
import type { Dict } from '../types/core.js';
import Q = require('../query/engine.js');
import C = require('../query/cohort.js');
type Kit = Dict<any>;

var LATER: Dict<string> = { day: 'Days later', week: 'Weeks later', month: 'Months later', quarter: 'Quarters later', year: 'Years later' };
var NAME = 'Cohort retention';

/** The triangle of a view. */
function of(vm: ViewModel) {
  var co = vm.cohort!, m = co.m;
  return C.triangle(vm.groups.map(function (g) { return g.co!; }).filter(Boolean) as CohortCell[], { level: co.level!, today: vm.today!, zero: !m || !!co.zero, adds: !m || !!m.adds, cut: vm.groups.length >= 5000 });
}
/** The numbers as a list, for a file: one line per cohort and period. */
function lines(vm: ViewModel): any[][] {
  var lv = vm.cohort!.level!, out: any[][] = [['First period', LATER[lv], 'Period', 'Size', 'Value', 'Share of the first period', 'Not over yet']];
  of(vm).lines.forEach(function (l) { l.cells.forEach(function (c) { out.push([l.first, c.age, c.at, l.size, c.v, c.share === null ? null : +c.share.toFixed(6), c.open ? 1 : 0]); }); });
  return out;
}

function cohort(ctx: DrawContext, K: Kit) {
  var vm = ctx.vm, co = vm.cohort, no = function (t: string) { return K.need(K.esc(t), NAME); };
  if (!co) return no('Cohort retention requires a date, a field that says who, such as a customer ID on Detail, and at most one measure.');
  if (co.why) return no(co.why);
  var lv = co.level!, m = co.m, pct = !co.num, MEAN = pct ? 'Weighted average' : 'Average', share = { fmt: 'pct', st: ctx.st } as VizPill, count = { fmt: 'number', st: ctx.st } as VizPill;
  var fmt = function (v: any) { return m ? K.num(m, v) : v === null ? '–' : K.counted(count) ? K.num(count, v) : Number(v).toLocaleString('en-US'); }, P = function (v: number | null) { return v === null ? '–' : K.num(share, v); };
  var T = of(vm);
  if (!T.lines.length) return no('No data for the current filters.');
  var say = function (v: any) { return K.shown(K.own(Q.levelLabel(v, lv))); }, first = K.part('First ' + co.name), sizeName = m ? K.head(m) : 'Size', later = LATER[lv];
  var tip = function (rows: [string, string][]) { ctx.nMarks++; return ctx.mark({ v: {}, m: {}, tip: rows } as Group); };
  var tipOf = function (l: { first: string; size: number | null }, c: { age: number; at: string; v: number | null; share: number | null; open: boolean }) {
    return tip(([[first, say(l.first)], [later, K.own(c.age + ' · ' + Q.levelLabel(c.at, lv))], [sizeName, K.own(fmt(l.size))], [m ? K.head(m) : 'Came back', K.own(fmt(c.v))], ['Share', K.own(P(c.share))]] as [string, string][]).concat(c.open ? [['Not over yet', K.own('*')]] : [])); };
  ctx.nMarks = 0;
  var out = co.curve ? curves() : table(), said: string[] = [];
  said.push(co.curve ? 'Each line is the group that started in one period.' : 'Each row is the group that started in one period. The columns show what it did later.');
  if (T.before) said.push('The data starts in ' + K.own(say(T.lines[0].first)) + ': who was there before that counts as new in the first rows.');
  if (T.open) said.push(co.curve ? 'Periods that are not over yet are left out.' : '* This period is not over yet. It is not part of the average.');
  if (m && !m.adds) said.push('This measure does not add up over cohorts, so there is no average.');
  if (vm.groups.length >= 5000) said.push('Only the latest cohorts are shown: ' + T.lines.length + '.');
  else if (T.total > T.lines.length) said.push('The latest ' + T.lines.length + ' of ' + T.total + ' cohorts are shown.');
  return { html: out + '<div class="vz-note">' + said.map(function (s) { return '<span>' + K.esc(s) + '</span>'; }).join(' ') + '</div>', label: NAME };

  function table() {
    ctx.legend = '';
    var most = 0; T.lines.forEach(function (l) { l.cells.slice(1).forEach(function (c) { var v = pct ? c.share : c.v; if (v !== null && v > most) most = v; }); });
    var td = function (k: number, v: number | null, text: string, open?: boolean) { var on = v !== null && most > 0 && v > 0, t = on ? v! / most : 0; return '<td data-k="' + k + '" class="' + (open ? 'vz-open' : '') + '" style="' + (on ? 'background:' + ctx.seq(v!, 0, most) + ';color:' + ((ctx.vm.pal ? K.inkOn(ctx.seq(v!, 0, most)) === '#fff' : t > 0.55) ? '#fff' : '#16123F') : '') + '">' + K.esc(text) + (open ? '*' : '') + '</td>'; };
    var h = '<table class="vz-xt vz-co"><thead><tr><th class="rh" rowspan="2">' + K.esc(first) + '</th><th rowspan="2">' + K.esc(sizeName) + '</th>' + (T.ages ? '<th class="vz-later" colspan="' + T.ages + '">' + later + '</th>' : '') + '</tr><tr>';
    for (var a = 1; a <= T.ages; a++) h += '<th>' + a + '</th>';
    h += '</tr></thead><tbody>';
    if (T.mean.length > 1) {
      h += '<tr class="top"><td class="rh">' + MEAN + '</td><td>' + K.esc(pct ? fmt(T.size) : fmt(T.mean[0].v)) + '</td>';
      for (var i = 1; i <= T.ages; i++) { var x = T.mean.filter(function (y) { return y.age === i; })[0]; h += x ? td(tip([[later, K.own(i)], [MEAN, K.own(pct ? P(x.share) : fmt(x.v))], ['Cohorts', K.own(x.of)]]), pct ? x.share : x.v, pct ? P(x.share) : fmt(x.v)) : '<td></td>'; }
      h += '</tr>';
    }
    T.lines.forEach(function (l) {
      h += '<tr><td class="rh">' + K.esc(say(l.first)) + '</td><td data-k="' + tipOf(l, l.cells[0]) + '">' + K.esc(fmt(l.size)) + (l.cells[0].open ? '*' : '') + '</td>';
      for (var a = 1; a <= T.ages; a++) { var c = l.cells[a]; h += c ? td(tipOf(l, c), pct ? c.share : c.v, pct ? P(c.share) : fmt(c.v), c.open) : '<td></td>'; }
      h += '</tr>';
    });
    return h + '</tbody></table>';
  }

  function curves() {
    var W = vm.width || 800, H = Math.max(180, (vm.height || 400) - K.room(180, W)), l = 62, r = 14, top = 18, bot = H - 40, val = function (c: { share: number | null; v: number | null }) { return pct ? c.share : c.v; };
    // 100% at the start says nothing and flattens the rest: shares begin one period later.
    var a0 = pct ? 1 : 0, avg = T.mean.filter(function (x) { return x.age >= a0; }), lines = T.lines.map(function (x) { return { l: x, cells: x.cells.filter(function (c) { return !c.open && val(c) !== null && c.age >= a0; }) }; }).filter(function (x) { return x.cells.length > 1 - a0; });
    if (!lines.length) return '<div class="vz-empty">No cohort has finished a later period yet.</div>';
    var hi = 0, lo = 0, n = 1; lines.forEach(function (x) { x.cells.forEach(function (c) { hi = Math.max(hi, val(c)!); lo = Math.min(lo, val(c)!); n = Math.max(n, c.age); }); }); n = Math.max(n, a0 + 1);
    var fake = { fmt: pct ? 'pct' : m ? K.pfmt(m) : 'number', st: ctx.st } as VizPill; if (K.counted(fake)) l = Math.max(l, K.side(fake, lo, hi) - 6);
    var ax = K.nice(lo, hi, Math.max(3, Math.floor((bot - top) / 48)), fake), X = function (a: number) { return l + 6 + (a - a0) / (n - a0) * (W - l - r - 12); }, Y = function (v: number) { return bot - (v - ax.lo) / ((ax.hi - ax.lo) || 1) * (bot - top); }, s = '';
    ax.ticks.forEach(function (t: number) { s += '<line class="vz-grid" x1="' + l + '" x2="' + (W - r) + '" y1="' + Y(t).toFixed(1) + '" y2="' + Y(t).toFixed(1) + '"/>' + K.T(l - 6, Y(t) + 4, K.tickV(ax, t, fake), { anchor: 'end' }); });
    var step = Math.max(1, Math.ceil(n / Math.max(1, Math.floor((W - l - r) / 34)))); for (var a = a0; a <= n; a += step) s += K.T(X(a), bot + 16, a, { anchor: 'middle' });
    s += K.T((l + W - r) / 2, bot + 32, later, { anchor: 'middle' });
    var path = function (cs: { age: number }[], v: (c: any) => number) { return cs.map(function (c) { return X(c.age).toFixed(1) + ',' + Y(v(c)).toFixed(1); }).join(' '); }, col = ctx.pal[0], mean = avg.length > 1;
    lines.forEach(function (x) { s += '<polyline points="' + path(x.cells, function (c) { return val(c)!; }) + '" fill="none" stroke="' + col + '" stroke-opacity="' + (mean ? 0.22 : 0.6) + '" stroke-width="1.4"/>'; });
    lines.forEach(function (x) { x.cells.forEach(function (c) { s += '<circle data-k="' + tipOf(x.l, c) + '" cx="' + X(c.age).toFixed(1) + '" cy="' + Y(val(c)!).toFixed(1) + '" r="5" fill="' + col + '" fill-opacity="0"/>'; }); });
    if (mean) {
      s += '<polyline points="' + path(avg, function (c) { return pct ? c.share : c.v; }) + '" fill="none" stroke="' + col + '" stroke-width="2.6"/>';
      avg.forEach(function (x) { s += '<circle data-k="' + tip([[later, K.own(x.age)], [MEAN, K.own(pct ? P(x.share) : fmt(x.v))], ['Cohorts', K.own(x.of)]]) + '" cx="' + X(x.age).toFixed(1) + '" cy="' + Y(pct ? x.share : x.v).toFixed(1) + '" r="4" fill="' + col + '" stroke="var(--surface,#fff)" stroke-width="1.5"/>'; });
    }
    ctx.legend = '<div class="vz-legend">' + (mean ? '<span><i style="background:' + col + '"></i>' + MEAN + '</span>' : '') + '<span><i style="background:' + col + ';opacity:.3"></i>One line for each cohort</span></div>';
    return '<svg class="vz" width="' + W + '" height="' + H + '">' + s + '</svg>';
  }
}

export = { cohort, lines };
