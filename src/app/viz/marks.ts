/* viz/marks.ts — the marks of viz.js that need more than a scale: control limits on a line, the funnel plot, the sunburst
 * and the filled map. viz.js decides which drawing a view is and calls these with its own helpers (kit K); the numbers
 * behind them (control, binomial, tree, match) are plain functions, tested on their own (test/marks.test.js).
 *
 *   control   individuals chart (X-mR): mean ± 2.66 × the average difference between neighbouring points
 *   funnel    rates of units of different size: exact binomial limits around the overall rate
 *   sunburst  2 or 3 levels of parts of a whole: angle = share
 *   areas     a map whose areas an admin uploaded (areamaps.js): vm.shapes = { name, areas: [{ n, p: [[ring, hole…]…] }] },
 *             a ring being [x, y, x, y, …] in degrees, outer rings counter-clockwise and holes clockwise; or { error }
 *
 * Pure, like viz.js. Browser: window.DixiMarks (needs window.DixiQuery and window.DixiStyle; load it before viz.js). Node: require('./viz/marks.js'). */
import type { Category, Cut, DrawContext, Group, MapArea, Shapes, Value, VizPill } from '../types/view.js';
import type { Dict } from '../types/core.js';
/** What viz.ts lends these drawings: its own helpers. */
type Kit = Dict<any>;
/** A period of the axis: its first day, its level, and the hour when it is one. */
interface Period { day: string; level: string; hour?: number }
import Q = require('../query/engine.js');
import L = require('../query/look.js');
import S = require('./style.js');

// Points that ask for attention: a colour AND a shape. Seen on light and dark cards (contrast above 3 on both).
var OUT = '#d92d20', ODD = '#c77700', LOW = '#e4572e', MID = '#e6e8ee', HIGH = '#4C3FE0', REST = '#8a94ad';
var FORGET = '<span></span>';                          // no legend
var note = function (h: string) { return '<div class="vz-note">' + h + '</div>'; }, say = function (s: any) { return '<span>' + s + '</span>'; };
function diamond(k: number, x: number, y: number, r: number, col: string) { return '<path data-k="' + k + '" d="M' + x + ',' + (y - r) + 'L' + (x + r) + ',' + y + 'L' + x + ',' + (y + r) + 'L' + (x - r) + ',' + y + 'Z" fill="' + col + '" stroke="var(--surface,#fff)"/>'; }
function square(k: number, x: number, y: number, r: number, col: string) { return '<rect data-k="' + k + '" x="' + (x - r) + '" y="' + (y - r) + '" width="' + 2 * r + '" height="' + 2 * r + '" fill="' + col + '" stroke="var(--surface,#fff)"/>'; }

/* ── control limits ─────────────────────────────────────────────────────────────────────────────── */
var POINTS = 10, RUN = 8, FACTOR = 2.66;              // 2.66 = 3 / 1.128: three standard deviations, estimated from pairs of neighbours
/** vals: one number per place, in order (null = no value: skipped); skip: { place: true } = drawn, but not part of the calculation. */
function control(vals: (number | null | undefined)[], skip?: Dict | false | null) {
  var at: any[] = []; vals.forEach(function (v, i) { if (v !== null && v !== undefined && isFinite(v) && !(skip && skip[i])) at.push(i); });
  if (at.length < POINTS) return { few: at.length };
  var mean = at.reduce(function (s, i) { return s + vals[i]; }, 0) / at.length, mr = 0, j;
  for (j = 1; j < at.length; j++) mr += Math.abs(vals[at[j]]! - vals[at[j - 1]]!);
  mr /= at.length - 1;
  var lo = mean - FACTOR * mr, hi = mean + FACTOR * mr, tiny = 1e-9 * Math.max(Math.abs(lo), Math.abs(hi)), out: Dict = {}, run: Dict = {}, runs = 0, from = 0;
  at.forEach(function (i) { if (vals[i]! > hi + tiny || vals[i]! < lo - tiny) out[i] = true; });
  var side = function (n: number) { var d = n < at.length ? vals[at[n]]! - mean : 0; return d > tiny ? 1 : d < -tiny ? -1 : 0; };        // a point on the mean ends a run
  for (j = 1; j <= at.length; j++) if (j === at.length || side(j) !== side(from)) { if (side(from) && j - from >= RUN) { runs++; at.slice(from, j).forEach(function (i) { run[i] = true; }); } from = j; }
  return { n: at.length, mean: mean, mr: mr, lo: lo, hi: hi, out: out, run: run, runs: runs };
}
var PART: Dict<string[]> = { moy: ['year', 'quarter'], weekday: ['week'], hour: ['day'] };        // a part of a date, next to the level it goes on from
/** The first day and the level of the period at a place of a date axis (and the hour); null when it is not a stretch of time. */
function periodOf(catP: VizPill[], vals: Value[]): Period | null {
  var fine: any = null, part: any = null, l: any, v: any, day: any;
  catP.forEach(function (p, i) { if (PART[p.level!]) part = { l: p.level, i: i }; if (Q.LEVELS.indexOf(p.level!) >= 0 && (!fine || Q.LEVELS.indexOf(p.level!) > Q.LEVELS.indexOf(fine.l))) fine = { l: p.level, i: i }; });
  l = fine && fine.l; day = fine && vals[fine.i] ? Q.levelOf(vals[fine.i], l) : null; if (!day) return null; if (!part) return { day: day, level: l };
  v = vals[part.i]; if (v === null || v === undefined || PART[part.l].indexOf(l) < 0) return null;
  return part.l === 'moy' ? { day: day.slice(0, 5) + (v < 10 ? '0' : '') + v + '-01', level: 'month' } : part.l === 'weekday' ? { day: Q.shiftLevel(day, 'day', v - 1), level: 'day' } : { day: day, level: 'day', hour: Number(v) };
}
/** The number of a period on a line of time: neighbors are 1 apart, a period that is missing in between counts. */
function place(p: Period | null) {
  if (!p || !p.day) return null;
  var days = Date.parse(p.day + 'T00:00:00Z') / 864e5, mo = Number(p.day.slice(0, 4)) * 12 + Number(p.day.slice(5, 7)) - 1;
  return p.hour !== undefined ? days * 24 + p.hour : p.level === 'day' ? days : p.level === 'week' ? Math.floor((days + 3) / 7) : p.level === 'month' ? mo : Math.floor(mo / (p.level === 'quarter' ? 3 : 12));
}
/** The periods of an axis on a line of time: { wrong: they do not go one way, gaps: periods in between that are not there }. */
function inTime(catP: VizPill[], cats: Category[]) {
  var at = cats.map(function (c) { return place(periodOf(catP, c.vals)); }).filter(function (x) { return x !== null; }) as number[];
  var up = at.length > 1 && at[1] > at[0]; return { wrong: at.some(function (x, i) { return i && (up ? x <= at[i - 1] : x >= at[i - 1]); }), gaps: at.length ? Math.abs(at[at.length - 1] - at[0]) + 1 - at.length : 0 };
}
/** Why a view cannot have control limits, or ''. one: a single line; cats: the places of the axis; ms: the measures. */
function controlWhy(catP: VizPill[], line: boolean, one: boolean, cats: Category[], ms?: VizPill[]) {
  var last = catP[catP.length - 1], date = catP.some(function (p) { return Q.LEVELS.indexOf(p.level!) >= 0; }), f = last && (last.f || last.id), carry = (ms || []).filter(function (m) { return m.carry || m.calc === 'run'; })[0];
  if (!line) return 'Control limits need a line: select Line in Marks.';
  if (!one) return 'Control limits need one line. Remove the field that splits it, or filter to one value.';
  if (carry) return 'Control limits need values that stand on their own. "' + carry.label + '" carries earlier periods along: remove the running total, the total to date or the moving average.';
  if (!last || last.sort === 'md' || last.sort === 'ma' || (last.sort && L.isList(last.order))) return 'Control limits need points in their own order. Remove the sorting.';
  if (date ? catP.some(function (p) { return (p.f || p.id) !== f; }) || !cats || cats.length && !cats.some(function (c) { return periodOf(catP, c.vals); }) : catP.length > 1 || !last.seq || last.level) return 'Control limits need points that follow each other: one date field, a number, or a field with an order in the model.';
  if (date && inTime(catP, cats).wrong) return 'Control limits need every period once, in the order of time. Put the longer period first, such as the year before the month, and sort both the same way.';
  return '';
}
/** Does a date filter keep only some days of a period? c: { from, to } (days, to is not included) · { level, vals: { value: 1 }, out }
 *  · { level, top }: which periods are the top ones is not known here. A part of a date (Mondays, January) cuts every period
 *  the same way, so they can still be compared; only a week that lies in two months is cut by a month. */
function cutBy(p: Period, next: string, c: Cut) {
  var inside = function (x: string | null | undefined) { return x && p.day < x && next > x; }, i = Q.LEVELS.indexOf(c.level!), step = c.level, u, k, any = false, all = true;
  if (!c.level) return inside(c.from) || inside(c.to);
  if (c.top) return i >= 0 && c.level !== p.level && (i > Q.LEVELS.indexOf(p.level) || p.level === 'week');
  if (PART[c.level]) { if (c.level !== 'moy' || p.level !== 'week') return false; step = 'day'; }
  for (u = Q.levelOf(p.day, step); u < next; u = Q.shiftLevel(u, step, 1)) { k = !!c.vals![Q.levelOf(u, c.level)] !== !!c.out; any = any || k; all = all && k; }
  return any && !all;
}
/** Places of the axis that are not a whole period: today's and later ones, and those a date filter cuts (cuts: see cutBy). */
function unfinished(catP: VizPill[], cats: Category[], today?: string, cuts?: Cut[]) {
  var skip: Dict = {}, any = false;
  cats.forEach(function (c, i) {
    var p = periodOf(catP, c.vals); if (!p || !p.day) return;
    var next = Q.shiftLevel(p.day, p.level, 1); if ((today && next > today) || (cuts || []).some(function (x) { return cutBy(p!, next, x); })) { skip[i] = true; any = true; }
  });
  return any ? skip : null;
}
/** What the sentence under a control chart says. gaps: periods without rows or without a value. */
function controlText(c: any, f: (v: number) => string, skipped: number, name: string, cut: boolean, gaps: number) {
  var of = name ? '<b>' + name + '</b> ' : '';
  if (c.few !== undefined) return note(of + say('Control limits need at least ' + POINTS + ' points. This line has ' + c.few + (skipped ? ', not counting periods that are not over or that a filter cuts' : '') + '.'));
  var n = Object.keys(c.out).length;
  return note(of + say('Control limits: mean ' + f(c.mean) + ' ± ' + FACTOR + ' × average difference between neighboring points (' + f(c.mr) + ').') + ' '
    + say(n ? 'Outside the limits (diamonds): ' + n + '.' : 'No point is outside the limits.') + (c.runs ? ' ' + say('Runs of ' + RUN + ' or more points on one side of the mean (squares): ' + c.runs + '.') : '')
    + (skipped ? ' ' + say('Periods that are not over or that a filter cuts are drawn pale and left out: ' + skipped + '.') : '') + (gaps ? ' ' + say('Periods without a value are skipped, not counted as 0: ' + gaps + '.') : '') + (cut ? ' ' + say('The axis does not start at 0.') : ''));
}

/* ── funnel plot ────────────────────────────────────────────────────────────────────────────────── */
var TAILS = [0.025, 0.001];                           // 95 % and 99.8 %: this much on each side
function lgamma(x: number) {
  var s = 0; while (x < 10) { s -= Math.log(x); x++; } var i = 1 / (x * x);
  return s + (x - 0.5) * Math.log(x) - x + 0.9189385332046727 + (1 / 12 - i * (1 / 360 - i * (1 / 1260 - i / 1680))) / x;
}
/** Rates between which a unit of size n stays when its true rate is p: for each tail a, a count k is below the lower limit
 *  exactly when P(X ≤ k) ≤ a, and above the upper one exactly when P(X ≥ k) ≤ a (binomial). Between two counts the limit is
 *  placed by the probability, so the line is smooth. The usual «p ± 1.96 standard errors» is wrong for small units: it goes
 *  below 0 and calls ordinary units unusual. Large units: the same limits by an expansion that agrees to a hundredth of a count. */
function binomial(n: number, p: number, tails?: number[]) {
  tails = tails || TAILS; var q = 1 - p, s2 = n * p * q, sd = Math.sqrt(s2), cut = function (k: number) { return Math.max(0, Math.min(1, k / n)); };
  if (!(s2 > 0)) return tails.map(function () { return [p, p]; });
  if (s2 > 20000) return tails.map(function (a) { var z = normal(1 - a), c = (1 - 2 * p) * (z * z - 1) / 6; return [cut(n * p - z * sd - 0.5 + c), cut(n * p + z * sd + 0.5 + c)]; });
  var k = Math.max(0, Math.floor(n * p - 12 * sd - 20)), end = Math.min(n, Math.ceil(n * p + 12 * sd + 20));
  var pm = Math.exp((k ? lgamma(n + 1) - lgamma(k + 1) - lgamma(n - k + 1) + k * Math.log(p) : 0) + (n - k) * Math.log1p(-p)), F = pm, lo: any[] = [], hi: any[] = [];
  for (;;) {
    for (var i = 0; i < tails.length; i++) {
      if (lo[i] === undefined && F >= tails[i]) lo[i] = k - (F - tails[i]) / pm;
      if (hi[i] === undefined && F >= 1 - tails[i]) hi[i] = k + 1 - (F - 1 + tails[i]) / pm;
    }
    if (k >= end) break;
    pm *= (n - k) / (k + 1) * p / q; k++; F += pm;
  }
  return tails.map(function (a, i) { return [cut(lo[i] === undefined ? 0 : lo[i]), cut(hi[i] === undefined ? n : hi[i])]; });
}
/** The value a standard normal variable stays below with probability a (Acklam), sharpened by one step of Newton. */
function normal(a: number) {
  var t = Math.sqrt(-2 * Math.log(1 - a)), z = t - (2.515517 + 0.802853 * t + 0.010328 * t * t) / (1 + 1.432788 * t + 0.189269 * t * t + 0.001308 * t * t * t);      // a > 0.5
  for (var i = 0; i < 4; i++) { var s = 0, x = z, term = z; for (var j = 1; j < 120; j++) { s += term; term *= x * x / (2 * j + 1); } z -= (0.5 + s * Math.exp(-z * z / 2) / 2.5066282746310002 - a) / (Math.exp(-z * z / 2) / 2.5066282746310002); }
  return z;
}
var pct = function (v: number, step?: number) { return (v * 100).toFixed(step ? Math.max(0, Math.min(6, Math.ceil(-Math.log10(step * 100) - 1e-9))) : v && Math.abs(v) < 0.01 ? 2 : 1) + '%'; };

function funnel(ctx: DrawContext, K: Kit) {
  var vm = ctx.vm, sh = vm.shelves, D = K.dimsOf(sh), nm = sh.rows.filter(K.isM)[0], dm = sh.cols.filter(K.isM)[0], name = 'Funnel plot', no = function (t: string) { return K.need(K.esc(t), name); };
  if (!nm || !dm || !D.length) return no('A funnel plot requires two counts and a dimension: the part on Rows (such as returned orders), the whole on Columns (such as all orders), and the units to compare on Detail (such as stores).');
  var bad = [nm, dm].filter(function (p) { return !p.adds || p.fmt === 'money' || p.fmt === 'pct' || L.isDuration(p.fmt); })[0];
  if (bad) return no('"' + K.head(bad) + '" is not a count. The limits of a funnel plot are those of a proportion: a number of cases out of a number of cases. Use sums of counts, or counts of rows.');
  var unit = function (g: Group) { return D.map(function (p: VizPill) { return K.said(p, g.v[p.id]); }).join(' · '); };
  // An empty count is not 0: such a unit would look like the best of all.
  var none = function (v: any) { return v === null || v === undefined || v === ''; }, full = vm.groups.filter(function (g) { return !none(g.m[nm.id]) && !none(g.m[dm.id]); }), empty = vm.groups.length - full.length;
  var gs = full.map(function (g) { return { g: g, k: Number(g.m[nm.id]), n: Number(g.m[dm.id]) }; }), pts: any[] = gs.filter(function (x) { return x.n > 0 || x.k; }), left = gs.length - pts.length;
  var part = pts.filter(function (x) { return [x.k, x.n].some(function (v) { return Math.abs(v - Math.round(v)) > 1e-6; }); })[0];
  if (part) return no('The values of "' + unit(part.g) + '" are not whole numbers. The limits of a funnel plot are those of a proportion: a number of cases out of a number of cases.');
  var over = pts.filter(function (x) { return x.k < 0 || x.n <= 0 || x.k > x.n; })[0];
  if (over) return no('"' + unit(over.g) + '" has ' + over.k.toLocaleString('en-US') + ' out of ' + over.n.toLocaleString('en-US') + ', which is not between 0% and 100%. The field on Rows must be a part of the field on Columns. If they are the wrong way round, click Swap.');
  if (!pts.length) return no('No data for the current filters.');
  var K0 = pts.reduce(function (s, x) { return s + x.k; }, 0), N0 = pts.reduce(function (s, x) { return s + x.n; }, 0), p0 = K0 / N0, memo: Dict = {}, lim = function (n: number) { return memo[n] || (memo[n] = binomial(n, p0)); };
  var W = vm.width || 800, H = Math.max(170, (vm.height || 400) - 10 - K.room(240 + (left ? 50 : 0) + (empty ? 80 : 0), W)), l = 72, B = 36, top = 24, R = K.counted(dm) ? 30 : 16, big = pts.reduce(function (m, x) { return Math.max(m, x.n); }, 1);
  var mid = lim(pts.map(function (x) { return x.n; }).sort(function (a, b) { return a - b; })[pts.length >> 1]), rates = pts.map(function (x) { return x.k / x.n; });
  var ax = K.nice(0, big, Math.max(2, Math.floor((W - l - R) / Math.max(90, K.side(dm, 0, big)))), dm), ay = K.nice(Math.min(mid[1][0], rates.reduce(function (a, b) { return Math.min(a, b); })), Math.max(mid[1][1], rates.reduce(function (a, b) { return Math.max(a, b); })), Math.max(2, Math.floor((H - B - top) / 45)));
  var X = function (v: number) { return l + (v - ax.lo) / (ax.hi - ax.lo) * (W - l - R); }, Y = function (v: number) { return H - B - (v - ay.lo) / (ay.hi - ay.lo) * (H - B - top); }, step = ay.ticks[1] - ay.ticks[0], s = K.T(4, 12, K.head(nm) + ' / ' + K.head(dm), { weight: 700, ink: 1 });
  var every = K.thin(dm, ax, W - l - R); ax.ticks.forEach(function (t: number, i: number) { s += '<line x1="' + X(t) + '" x2="' + X(t) + '" y1="' + top + '" y2="' + (H - B) + '" class="vz-grid"/>' + (i % every ? '' : K.T(X(t), H - B + 14, K.tickV(ax, t, dm), { anchor: 'middle', size: 10 })); });
  ay.ticks.forEach(function (t: number) { s += '<line x1="' + l + '" x2="' + (W - R) + '" y1="' + Y(t) + '" y2="' + Y(t) + '" class="vz-grid"/>' + K.T(l - 6, Y(t) + 3, pct(t, step), { anchor: 'end', size: 10 }); });
  s += K.T((l + W) / 2, H - 4, K.head(dm), { anchor: 'middle', weight: 700, ink: 1 });
  // The limits, cut where the drawing ends: the ones of very small units reach from 0% to 100%.
  var ns: Dict = {}; for (var i = 1; i <= 120; i++) ns[Math.max(1, Math.round(ax.hi * i * i / 14400))] = 1;
  var curve = Object.keys(ns).map(Number).sort(function (a, b) { return a - b; }), inside = '';
  TAILS.forEach(function (a, j) { [0, 1].forEach(function (e) {
    inside += '<polyline points="' + curve.map(function (n) { return (X(n) - l).toFixed(1) + ',' + (Math.max(-9999, Math.min(9999, Y(lim(n)[j][e]) - top))).toFixed(1); }).join(' ') + '" fill="none" class="vz-trend" stroke-width="1.2" stroke-opacity="' + (j ? 0.8 : 0.55) + '" stroke-dasharray="' + (j ? 'none' : '5 4') + '"/>'; }); });
  s += '<svg x="' + l + '" y="' + top + '" width="' + (W - l - R) + '" height="' + (H - B - top) + '" overflow="hidden">' + inside + '</svg>';
  s += '<line x1="' + l + '" x2="' + (W - R) + '" y1="' + Y(p0) + '" y2="' + Y(p0) + '" class="vz-trend" stroke-width="1.5"/>';
  var used: any[] = [], free = function (r: number[]) { return r[0] >= l && r[2] <= W - 2 && r[1] >= top - 8 && r[3] <= H - B && !used.some(function (u) { return r[0] < u[2] && r[2] > u[0] && r[1] < u[3] && r[3] > u[1]; }); };
  K.drawn(ctx, pts.map(function (x) { return x.g; })); var sf = K.series(ctx), n95 = 0, n998 = 0, far: any[] = [];
  pts.forEach(function (x) {
    var r = x.k / x.n, b = lim(x.n), side = r > p0 ? 1 : -1, lev = r > b[1][1] || r < b[1][0] ? 2 : r > b[0][1] || r < b[0][0] ? 1 : 0; x.lev = lev; x.x = X(x.n); x.y = Y(r);
    if (lev) n95++; if (lev > 1) n998++; if (lev || (ctx.hot(x.g) && !sf.cp)) far.push(x);
    x.g.tip = [['Rate', pct(r)], ['95% limits', pct(b[0][0]) + ' – ' + pct(b[0][1])], ['99.8% limits', pct(b[1][0]) + ' – ' + pct(b[1][1])]].concat(lev ? [[(side > 0 ? 'Above' : 'Below') + ' the limits', lev > 1 ? '99.8%' : '95%']] : []);
  });
  // Beside a highlighted unit the others turn grey, but not the ones outside the limits: that color is a message of its own.
  pts.sort(function (a, b) { return a.lev - b.lev; }).forEach(function (x) {
    var c = !sf.cp && x.lev ? x.lev > 1 ? OUT : ODD : ctx.hue(x.g), k = ctx.mark(x.g); used.push([x.x - 6, x.y - 6, x.x + 6, x.y + 6]);
    s += x.lev > 1 ? diamond(k, x.x, x.y, 7, c) : x.lev ? square(k, x.x, x.y, 5, c) : '<circle data-k="' + k + '" cx="' + x.x + '" cy="' + x.y + '" r="4.5" fill="' + c + '" fill-opacity=".85" stroke="var(--surface,#fff)"/>';
    if (ctx.hot(x.g)) s += '<circle cx="' + x.x + '" cy="' + x.y + '" r="9.5" fill="none" class="vz-trend" stroke-width="1.4" pointer-events="none"/>';
  });
  var unnamed = 0;
  far.sort(function (a, b) { return Number(ctx.hot(b.g)) - Number(ctx.hot(a.g)) || b.lev - a.lev || b.n - a.n; }).forEach(function (x) {
    var t = K.shown(unit(x.g)).slice(0, 28), w = 6 * t.length, y = x.y, off = ctx.hot(x.g) ? 13 : 9, at = [[x.x + off, y, 'start'], [x.x - off, y, 'end'], [x.x, y - off - 5, 'middle'], [x.x, y + off + 5, 'middle']].filter(function (a: any[]) { var x1 = a[2] === 'start' ? a[0] : a[2] === 'end' ? a[0] - w : a[0] - w / 2; a[3] = [x1, a[1] - 7, x1 + w, a[1] + 7]; return free(a[3]); })[0];
    if (!at) { unnamed++; return; } used.push(at[3]); s += K.T(at[0], at[1] + 3.5, K.own(t), { anchor: at[2], size: 10, ink: 1, halo: 1 });
  });
  // What the lines are, near their right end, where no unit is in the way. A name stands on its own line: above or below it, with
  // the lines this close, «95%» would be read as the name of the other one.
  var onLine = function (j: number, e: number) { return function (x: number) { return Y(lim(Math.max(1, Math.round(ax.lo + (x - l) / (W - l - R) * (ax.hi - ax.lo))))[j][e]); }; };
  [{ t: 'Overall ' + pct(p0), y: function () { return Y(p0); } }, { t: '99.8%', y: onLine(1, 1) }, { t: '95%', y: onLine(0, 1) }, { t: '99.8%', y: onLine(1, 0) }, { t: '95%', y: onLine(0, 0) }].forEach(function (t) {
    var w = 5.8 * t.t.length, at = [0, 1, 2, 3, 4, 5, 6, 7].map(function (i): any[] { var x = W - R - 4 - i * 40, y = t.y(x - w / 2); return [x, y + 3.5, [x - w - 2, y - 6, x + 2, y + 6]]; }).filter(function (a) { return free(a[2]); })[0];
    if (at) { used.push(at[2]); s += K.T(at[0], at[1], t.t, { anchor: 'end', size: 10, ink: 1, halo: 1 }); }
  });
  ctx.nMarks = pts.length; if (sf.cm && !sf.cp) ctx.legend = FORGET;      // a measure on Color: the colors here say which units are unusual
  return { label: name, html: '<svg class="vz" width="' + W + '" height="' + H + '">' + s + '</svg>' + note(say('Overall rate of the units shown: ' + pct(p0) + '. Limits: exact binomial probabilities, 95% (dashed) and 99.8% (solid).') + ' '
    + say('Outside 95%: ' + n95 + ' of ' + pts.length + ' (by chance alone about 1 in 20).') + ' ' + say('Outside 99.8% (diamonds): ' + n998 + '.') + (unnamed ? ' ' + say('Without a name for lack of room: ' + unnamed + '.') : '') + (left ? ' ' + say('Units without cases are not drawn: ' + left + '.') : '') + (empty ? ' ' + say('Units left out because the part or the whole is empty: ' + empty + '.') : '')) };
}

/* ── sunburst ───────────────────────────────────────────────────────────────────────────────────── */
var SMALL = 0.01;                                     // of the whole: 3.6 degrees, about the least one can see and point at
/** Leaves [{ keys: [a value per level], v, g }] → nested parts, in the order the levels ask for; slices below 1 % of the whole
 *  that share a parent become one «Other» when there are two or more. */
function tree(leaves: any[], by: any[]) {
  var tot = leaves.reduce(function (s, x) { return s + x.v; }, 0);
  var level = function (list: any[], d: number) {
    var m = new Map();
    list.forEach(function (x) { var k = JSON.stringify(x.keys[d]), e = m.get(k); if (!e) m.set(k, e = { key: x.keys[d], v: 0, all: [] }); e.v += x.v; e.all.push(x); });
    var a = Array.from(m.values()).sort(by[d] ? function (x, y) { return by[d](x.key, y.key); } : function (x, y) { return y.v - x.v; }), small = a.filter(function (x) { return x.v < SMALL * tot; });
    if (small.length > 1) a = a.filter(function (x) { return small.indexOf(x) < 0; }).concat({ other: small.length, v: small.reduce(function (s, x) { return s + x.v; }, 0), all: [] });
    a.forEach(function (x) { x.kids = !x.other && d + 1 < by.length ? level(x.all, d + 1) : []; });
    return a;
  };
  return { v: tot, kids: level(leaves, 0) };
}
function tint(c: string, t: number) { return '#' + [1, 3, 5].map(function (i) { var v = parseInt(c.substr(i, 2), 16); return ('0' + Math.round(v + (255 - v) * t).toString(16)).slice(-2); }).join('') + c.slice(7); }      // a pale color stays pale
function ring(cx: number, cy: number, r1: number, r2: number, a: number, b: number) {
  var P = function (r: number, t: number) { return (cx + r * Math.cos(t)).toFixed(2) + ',' + (cy + r * Math.sin(t)).toFixed(2); }, m = (a + b) / 2, arc = function (r: number, t: number, w: number) { return 'A' + r + ',' + r + ' 0 0 ' + w + ' ' + P(r, t); };
  if (b - a >= 2 * Math.PI - 1e-6) return 'M' + P(r2, a) + arc(r2, m, 1) + arc(r2, b, 1) + 'ZM' + P(r1, a) + arc(r1, m, 0) + arc(r1, b, 0) + 'Z';
  return 'M' + P(r2, a) + arc(r2, m, 1) + arc(r2, b, 1) + 'L' + P(r1, b) + arc(r1, m, 0) + arc(r1, a, 0) + 'Z';      // two halves each: no arc is ever longer than half a turn
}
function sunburst(ctx: DrawContext, K: Kit) {
  var vm = ctx.vm, sh = vm.shelves, D = K.splitBy(sh, ['color', 'cols', 'rows', 'detail', 'label', 'size', 'tooltip'], []), M0 = sh.size.filter(K.isM)[0] || sh.label.filter(K.isM)[0] || ctx.ms[0], name = 'Sunburst';
  if (!M0 || D.length < 2) return K.need('A sunburst requires 2 or 3 dimensions, from the outer group to the detail (the first on Color, the others on Detail), and a measure on Size.', name);
  if (D.length > 3) return K.need('A sunburst shows at most 3 levels. Remove a dimension.', name);
  if (!M0.adds) return K.need(K.esc('The parts of a sunburst must add up to a whole. "' + K.head(M0) + '" does not: use a sum or a count, without a table calculation.'), name);
  var all = vm.groups.map(function (g) { return { g: g, v: Number(g.m[M0.id]) || 0, keys: D.map(function (p: VizPill) { return g.v[p.id] === undefined ? null : g.v[p.id]; }) }; }), leaves = all.filter(function (x) { return x.v > 0; }), left = all.length - leaves.length, neg = all.filter(function (x) { return x.v < 0; })[0];
  if (neg) return K.need(K.esc('A sunburst cannot show values below zero, and "' + D.map(function (p: VizPill, i: any) { return K.said(p, neg.keys[i]); }).join(' · ') + '" is ' + K.num(M0, neg.v) + '. Without it every total would be wrong. Use bars.'), name);
  K.tableCalcs(ctx, [], function () { return ''; }, function () { return 0; });
  if (!leaves.length) return K.need('No values above zero for the current filters.', name);
  var root = tree(leaves, D.map(function (p: VizPill) { return p.sort === 'az' ? Q.compare : p.sort === 'za' ? function (a: number, b: number) { return -Q.compare(a, b); } : p.sort === 'ma' ? null : p.level || p.bin || (!p.sort && L.isList(p.order)) ? K.cmpOf(p) : null; }));
  var dom = K.uniq(vm.groups.map(function (g) { return g.v[D[0].id]; })).sort(Q.compare), auto = L.paint(dom, D[0].colors, ctx.pal), paint = sh.color.indexOf(D[0]) >= 0 ? ctx.color : function (v: Value) { return ctx.tint(D[0], v, auto(v)); };
  K.drawn(ctx, root.kids.filter(function (x) { return !x.other; }).map(function (x) { var v: Dict = {}; v[D[0].id] = x.key; return { v: v, m: {} }; })); var rest = ctx.st.highlight === undefined ? REST : S.GREY;
  var W = vm.width || 800, H = Math.max(160, (vm.height || 400) - 10 - K.NOTE * (left ? 2 : 1)), R = Math.min(W, H) / 2 - 4, cx = W / 2, cy = H / 2, r0 = R * (D.length === 2 ? 0.32 : 0.25), w = (R - r0) / D.length, s = '', others = false, f = function (v: any) { return K.num(M0, v); }, share = function (v: number, of: number) { return pct(v / of); };
  ctx.nMarks = 0;
  var draw = function (kids: any[], d: number, a: number, from: number, col: string, path: any[]) {
    kids.forEach(function (x) {
      var b = a + (x.v / root.v) * 2 * Math.PI, c = x.other ? (d ? tint(col, 0.75) : rest) : d ? tint(col, d * 0.32) : paint(x.key), r1 = r0 + w * d, text = K.shown(x.other ? 'Other' : K.said(D[d], x.key)), k = '', g: any = null; ctx.nMarks++;
      if (x.other) others = true;
      else if (d === D.length - 1) { g = x.all[0].g; g.tip = [['Share of the total', share(x.v, root.v)], [K.part('Share of ' + K.said(D[d - 1], path[d - 1])), share(x.v, from)]]; }
      else {                                           // an inner slice stands for the slices around it: their sum, and they are what a selection picks
        g = { v: {}, m: {}, c: {}, part: x.all.map(function (y: Dict) { return y.g; }) }; path.concat([x.key]).forEach(function (v, i) { ([] as VizPill[]).concat(sh.color, sh.cols, sh.rows, sh.detail, sh.label, sh.size, sh.tooltip).forEach(function (p) { if (p.id === D[i].id || (!K.isM(p) && p.f && p.f === D[i].f && p.level === D[i].level)) g.v[p.id] = v; }); });
        g.m[M0.id] = x.v; g.tip = [['Share of the total', share(x.v, root.v)]].concat(d ? [[K.part('Share of ' + K.said(D[d - 1], path[d - 1])), share(x.v, from)]] : []);
      }
      if (g) k = ' data-k="' + ctx.mark(g) + '"';
      s += '<path' + k + ' d="' + ring(cx, cy, r1, r1 + w, a, b) + '" fill-rule="evenodd" fill="' + c + '" stroke="var(--surface,#fff)" stroke-width="' + (d ? 1 : 1.5) + '"' + (x.other ? '><title>' + K.esc(K.own(text) + ': ' + K.part(K.own(x.other) + ' values') + ', ' + f(x.v) + ', ' + share(x.v, root.v)) + '</title></path>' : '/>');
      // The name, when the box of the text lies inside the slice.
      var t = (a + b) / 2, rm = r1 + w / 2, co = Math.abs(Math.cos(t)), si = Math.abs(Math.sin(t)), n = text.length, fits = function (n: number) { var tw = 6.2 * n; return tw * co + 11 * si <= w - 6 && tw * si + 11 * co <= 2 * rm * Math.sin(Math.min(Math.PI / 2, (b - a) / 2)) - 5; };
      while (n > 3 && !fits(n)) n--; if (fits(n) && (n === text.length || n > 3)) s += K.T((cx + rm * Math.cos(t)).toFixed(1), (cy + rm * Math.sin(t) + 4).toFixed(1), K.own(n < text.length ? text.slice(0, n - 1) + '…' : text), { anchor: 'middle', fill: K.inkOn(c), weight: d ? 0 : 600 });
      if (x.kids.length) draw(x.kids, d + 1, a, x.v, d ? col : c, path.concat([x.key]));
      a = b;
    });
  };
  draw(root.kids, 0, -Math.PI / 2, root.v, '', []);
  s += K.T(cx, cy - 1, f(root.v), { anchor: 'middle', size: K.within(M0, f(root.v), 1.8 * r0, Math.min(18, r0 / 2.4)), weight: 800, ink: 1 }) + K.T(cx, cy + 14, M0.label.length * 5.4 < 2 * r0 ? K.named(M0) : 'Total', { anchor: 'middle', size: 10 });
  ctx.legend = '<div class="vz-legend" title="' + K.esc(K.named(D[0])) + '">' + root.kids.slice(0, 20).map(function (x) { return '<span><i style="background:' + (x.other ? rest : paint(x.key)) + '"></i>' + (x.other ? 'Other' : K.esc(K.said(D[0], x.key))) + '</span>'; }).join('') + (root.kids.length > 20 ? '<span>+' + (root.kids.length - 20) + '</span>' : '') + '</div>';
  return { label: name, html: '<svg class="vz vz-tree" width="' + W + '" height="' + H + '">' + s + '</svg>' + (others ? note(say('Slices below 1% of the total are drawn together as "Other".')) : '') + (left ? note(say('Values that are empty or zero are not drawn: ' + left + '.')) : '') };
}

/* ── filled map ─────────────────────────────────────────────────────────────────────────────────── */
/** A name without case, accents and extra spaces: «Île  du Nord» and «ile du nord» are one. */
function fold(s: any) { return String(s === null || s === undefined ? '' : s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[đĐ]/g, 'd').replace(/[øØ]/g, 'o').replace(/[łŁ]/g, 'l').toLowerCase().replace(/\s+/g, ' ').trim(); }
/** Values → areas. The exact name first, then the folded one when it means a single area and a single value: «Cote» is not
 *  painted where «Côte» and «Coté» are both on the map, nor on the one «Côte» next to a value «Coté». One value per area: a second
 *  spelling of the same name is not added to the first (an average would come out wrong), it stays without an area.
 *  twins: { index: true } = another area folds to the same name, though its name is not here (see only()).
 *  → { at: [index of the area, or -1, per value], loose: [index of a value that matched without being the same text] } */
function match(values: Value[], names: any[], twins?: any) {
  var exact: Dict = {}, loose: Dict = {}, taken: Dict = {}, said: Dict = {}, near: any[] = [], none = function (v: any) { return v === null || v === undefined || v === ''; };
  names.forEach(function (n, i) { if (none(n)) return; exact['=' + n] = i; var k = '=' + fold(n); loose[k] = k in loose || (twins && twins[i]) ? -1 : i; });
  var at = values.map(function (v) { var a = none(v) ? undefined : exact['=' + v]; if (a === undefined || taken[a]) return -1; taken[a] = 1; return a; });
  values.forEach(function (v, i) { if (none(v) || at[i] >= 0) return; var k = '=' + fold(v); said[k] = k in said && said[k] !== String(v) ? null : String(v); });
  values.forEach(function (v, i) { if (none(v) || at[i] >= 0) return; var k = '=' + fold(v), a = loose[k]; if (a !== undefined && a >= 0 && !taken[a] && said[k] !== null) { at[i] = a; taken[a] = 1; near.push(i); } });
  return { at: at, loose: near };
}
/** The areas for a file made for one person: a name none of their values belongs to is taken away (it would say that such a
 *  store or region exists); the shape stays. twin: another area had the same name but for case and accents. */
function only(areas: MapArea[], values: Value[]) {
  var n: Dict = {}, same: Dict = {}, near: Dict = {}; areas.forEach(function (a) { var k = '=' + fold(a.n); n[k] = (n[k] || 0) + 1; });
  values.forEach(function (v) { same['=' + v] = 1; near['=' + fold(v)] = 1; });
  return areas.map(function (a) { var k = '=' + fold(a.n), twin = n[k] > 1; return !same['=' + a.n] && (twin || !near[k]) ? { n: '', p: a.p } : twin ? { n: a.n, p: a.p, twin: true } : a; });
}
// The maps inside a report file. This text stands in the page too: it must not match itself.
var OPEN = '<' + 'script type="application/json" id="dixi-maps">', CLOSE = '<' + '/script>', MAPS = new RegExp(OPEN + '([\\s\\S]*?)' + CLOSE);
function mapsBlock(maps: any) { return OPEN + JSON.stringify(maps).replace(/</g, '\\u003c') + CLOSE; }
/** Areas as SVG paths in a box: → [{ n, d, x, y, w, h (its box), lx, ly, lw (where a name fits: the widest place in the middle) }] */
function project(areas: MapArea[], W: number, H: number, pad: number) {
  var x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  areas.forEach(function (a) { a.p.forEach(function (rs) { for (var i = 0; i < rs[0].length; i += 2) { x0 = Math.min(x0, rs[0][i]); x1 = Math.max(x1, rs[0][i]); y0 = Math.min(y0, rs[0][i + 1]); y1 = Math.max(y1, rs[0][i + 1]); } }); });
  // Longitudes shrink towards the poles: one factor for the whole map, right in its middle.
  var cos = Math.max(0.1, Math.cos((y0 + y1) / 2 * Math.PI / 180)), k = Math.min((W - 2 * pad) / Math.max((x1 - x0) * cos, 1e-9), (H - 2 * pad) / Math.max(y1 - y0, 1e-9)), mx = (x0 + x1) / 2, my = (y0 + y1) / 2;
  return areas.map(function (a) {
    var o: Dict = { n: a.n, d: '', x: Infinity, y: Infinity, w: -Infinity, h: -Infinity }, best: any = null, most = -1;
    a.p.forEach(function (rs) {
      var out = rs.map(function (r) {
        var q = [], px = null, py = null; for (var i = 0; i < r.length; i += 2) { var x = Math.round((W / 2 + (r[i] - mx) * cos * k) * 10) / 10, y = Math.round((H / 2 - (r[i + 1] - my) * k) * 10) / 10; if (x === px && y === py) continue; q.push(px = x, py = y); }
        o.d += 'M' + q[0] + ',' + q[1] + (q.length > 2 ? 'L' + q.slice(2).join(' ') : '') + 'Z'; return q;
      }), q0 = out[0], b = [Infinity, Infinity, -Infinity, -Infinity], j;
      for (j = 0; j < q0.length; j += 2) { b[0] = Math.min(b[0], q0[j]); b[2] = Math.max(b[2], q0[j]); b[1] = Math.min(b[1], q0[j + 1]); b[3] = Math.max(b[3], q0[j + 1]); }
      o.x = Math.min(o.x, b[0]); o.y = Math.min(o.y, b[1]); o.w = Math.max(o.w, b[2]); o.h = Math.max(o.h, b[3]);
      var size = (b[2] - b[0]) * (b[3] - b[1]); if (size > most) { most = size; best = { rs: out, b: b }; }
    });
    o.w -= o.x; o.h -= o.y; o.lx = (best.b[0] + best.b[2]) / 2; o.ly = (best.b[1] + best.b[3]) / 2; o.lw = 0;
    var across = function (y: number) {                          // the pieces of a line across the largest part, holes taken out
      var xs: any[] = [], o = []; best.rs.forEach(function (r: number[]) { for (var i = 0; i < r.length; i += 2) { var j = (i + 2) % r.length, ya = r[i + 1], yb = r[j + 1]; if ((ya > y) !== (yb > y)) xs.push(r[i] + (y - ya) / (yb - ya) * (r[j] - r[i])); } });
      xs.sort(function (p, q) { return p - q; }); for (var i = 0; i + 1 < xs.length; i += 2) o.push([xs[i], xs[i + 1]]); return o;
    };
    [0.5, 0.4, 0.6, 0.3, 0.7, 0.2, 0.8].forEach(function (t) {     // two lines of text are 26 high: room at the top, in the middle and at the bottom of them
      var y = best.b[1] + (best.b[3] - best.b[1]) * t + 0.03; if (o.h < 28 && t !== 0.5) return;
      var free = across(y); if (o.h >= 28) [-13, 13].forEach(function (d) { var b = across(y + d), c: any[] = []; free.forEach(function (p) { b.forEach(function (q) { var x1 = Math.max(p[0], q[0]), x2 = Math.min(p[1], q[1]); if (x2 > x1) c.push([x1, x2]); }); }); free = c; });
      free.forEach(function (p) { if (p[1] - p[0] > o.lw * (o.lw ? 1.15 : 1)) { o.lw = p[1] - p[0]; o.lx = (p[0] + p[1]) / 2; o.ly = y; } });
    });
    return o;
  });
}
function mix(a: string, b: string, t: number) { return [1, 3, 5].map(function (i) { var x = parseInt(a.substr(i, 2), 16), y = parseInt(b.substr(i, 2), 16); return Math.round(x + (y - x) * t); }); }
var rgb = function (c: number[]) { return 'rgb(' + c.join(',') + ')'; };
/** The colors of more and less: Dixi's own, or the first two of a theme, which are the ones furthest apart. */
function ways(ctx: DrawContext) { var p = ctx.vm.pal; return { up: p ? p[0] : HIGH, down: p ? p[1] : LOW }; }
/** Above 0 one hue, below 0 the other, no change grey; both sides on one scale. */
function diverging(v: number, most: number, w?: { up: string; down: string }) { var t = most > 0 ? Math.min(1, Math.abs(v) / most) : 0; return rgb(mix(MID, v < 0 ? w ? w.down : LOW : w ? w.up : HIGH, t)); }

function areas(ctx: DrawContext, K: Kit) {
  var vm = ctx.vm, sh = vm.shelves, D = K.dimsOf(sh), M0 = sh.color.filter(K.isM)[0] || sh.size.filter(K.isM)[0] || ctx.ms[0], map = vm.shapes as Required<Shapes>, name = 'Filled map';
  if (!M0 || !D.length) return K.need('A filled map requires a dimension whose values are names of areas, on Detail, and a measure on Color.', name);
  if (D.length > 1) return K.need(K.esc('A filled map shows one value per area. Keep one dimension: ' + D.map(K.named).join(', ') + '.'), name);
  if (!map || map.error || !map.areas) return K.need(K.esc((map && map.error) || 'Select a map under Marks.'), name);
  K.tableCalcs(ctx, [], function () { return ''; }, function () { return 0; });
  var D0 = D[0], gs = vm.groups, f = function (v: any) { return K.num(M0, v); }, out = function (v: any) { return K.written(M0, v); }, val = function (g: Group) { var v = ctx.val(g, M0); return v === null || v === undefined || !isFinite(v) ? null : Number(v); };
  var text = gs.map(function (g) { return D0.level || D0.bin ? K.dimLabel(D0, g.v[D0.id]) : g.v[D0.id]; }), fit = match(text, map.areas.map(function (a) { return a.n; }), map.areas.map(function (a) { return a.twin; })), at = fit.at, of: Dict = {}, lost: any[] = [], near: Dict = {};
  fit.loose.forEach(function (i) { near[at[i]] = String(text[i]); });
  gs.forEach(function (g, i) { if (at[i] >= 0) of[at[i]] = g; else lost.push(g); });
  lost.sort(function (a, b) { return Math.abs(val(b) || 0) - Math.abs(val(a) || 0); });
  var on = Object.keys(of).map(function (i) { return val(of[i]); }).filter(function (v) { return v !== null; }), lo = on.reduce(function (a, b) { return Math.min(a, b); }, Infinity), hi = on.reduce(function (a, b) { return Math.max(a, b); }, -Infinity);
  var two = on.length && (lo < 0 || M0.change), most = Math.max(Math.abs(lo), Math.abs(hi)), way = ways(ctx), col = function (v: number) { return two ? diverging(v, most, way) : ctx.seq(v, lo, hi); };
  var alike = Object.keys(near), size = alike.slice(0, 12).reduce(function (s, i) { return s + near[i].length + map.areas[i as any].n.length + 6; }, 60);
  var SHOWN = 12, W = vm.width || 800, H = Math.max(150, (vm.height || 400) - 10 - (alike.length ? K.room(size, W) : 0) - (lost.length ? K.room(70 + lost.slice(0, SHOWN).reduce(function (s, g) { return s + K.dimLabel(D0, g.v[D0.id]).length + 9; }, 0), W) : 0)), ps = project(map.areas, W, H, 8), s = '', dots = '', words = '', blank = 0, away = 0, named = vm.labels || sh.label.length;
  ps.forEach(function (a, i) {
    var g = of[i], v = g ? val(g) : null, c = v === null ? '' : col(v), k = g ? ' data-k="' + ctx.mark(g) + '"' : '';
    if (g && v === null) blank++; if (!g) away++;
    if (near[i] !== undefined) g.tip = [['Name in the data', K.own(near[i])], ['Area on the map', K.own(a.n)]];
    s += '<path' + k + ' d="' + a.d + '" ' + (c ? 'fill="' + c + '" stroke="var(--surface,#fff)" stroke-width="1"' : 'class="vz-nd"') + ' stroke-linejoin="round"' + (g ? '/>' : '><title>' + K.esc(a.n ? K.own(a.n) + ': not in this view' : 'No data') + '</title></path>');
    if (c && a.w < 6 && a.h < 6) dots += '<circle' + k + ' cx="' + (a.x + a.w / 2) + '" cy="' + (a.y + a.h / 2) + '" r="4" fill="' + c + '" stroke="var(--text,#16123F)" stroke-width=".8"/>';      // too small to see: a dot in its place
    if (!named || !c) return;
    var t = f(v), n = Math.floor((a.lw - 6) / 6), ink = K.inkOn(c), both = a.h > 34 && n >= 4; if (t.length > n && !both) return;
    if (both) words += K.T(a.lx, a.ly - 2, K.own(a.n.length > n ? a.n.slice(0, n - 1) + '…' : a.n), { anchor: 'middle', fill: ink, weight: 600 });
    if (t.length <= n) words += K.T(a.lx, a.ly + (both ? 12 : 4), t, { anchor: 'middle', fill: ink, size: 10 });
  });
  ctx.nMarks = Object.keys(of).length;
  var stops = two ? [rgb(mix(way.down, MID, 0)), rgb(mix(MID, MID, 0)), rgb(mix(way.up, MID, 0))] : vm.pal ? [ctx.seq(0, 0, 1), ctx.seq(1, 0, 1)] : null, end = function (x: string) { return '<span>' + x + '</span>'; };
  ctx.legend = '<div class="vz-legend">' + (on.length ? end(K.esc(K.part(K.head(M0))) + ': ' + (two ? out(-most) : out(lo))) + '<span class="vz-grad"' + (stops ? K.grad(stops) : '') + '></span>' + end(out(two ? most : hi)) : '') + (blank || away ? '<span><i class="vz-nd" style="background:#f1f2f6"></i>' + (!away ? 'No data' : blank ? 'No data, or not in this view' : 'Not in this view') + '</span>' : '') + '</div>';
  // Values without an area: named with their numbers, and still marks that can be clicked.
  var rest = '';
  if (lost.length) {
    var sum = function (a: Group[]) { return a.reduce(function (t, g) { return t + (val(g) || 0); }, 0); }, one = lost.length === 1;
    rest = note(say(one ? '1 value has no area on this map:' : lost.length + ' values have no area on this map:') + ' ' + lost.slice(0, SHOWN).map(function (g) { return '<span class="vz-lost" data-k="' + ctx.mark(g) + '">' + K.esc(K.said(D0, g.v[D0.id])) + ' <b>' + out(val(g)) + '</b></span>'; }).join(', ')
      + (lost.length > SHOWN ? ', +' + (lost.length - SHOWN) : '') + '.' + (M0.adds && !one ? ' ' + say('Together ' + out(sum(lost)) + ' of ' + out(sum(gs)) + '.') : ''));
  }
  if (alike.length) rest += note(say('Matched although the names are not written the same:') + ' ' + alike.slice(0, SHOWN).map(function (i) { return '<span>' + K.esc(K.own(near[i])) + ' → ' + K.esc(K.own(map.areas[i as any].n)) + '</span>'; }).join(', ') + (alike.length > SHOWN ? ', +' + (alike.length - SHOWN) : '') + '.');
  return { label: name, html: '<svg class="vz vz-tree" width="' + W + '" height="' + H + '" role="img" aria-label="' + K.esc(map.name ? K.own(map.name) : name) + '">' + s + dots + words + '</svg>' + rest };
}

export = { control, controlWhy, unfinished, periodOf, place, inTime, lgamma, controlText, binomial, normal, funnel, tree, ring, sunburst, fold, match, only, MAPS, mapsBlock, project, diverging, ways, areas, diamond, square, OUT, LOW, HIGH, REST, ODD };
