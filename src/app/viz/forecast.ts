/* viz/forecast.ts — the next periods of a line, and how far off they can be.
 *
 * Exponential smoothing with a trend that fades and a season that repeats (Holt-Winters; ETS(A,Ad,A) and its simpler relatives, on the
 * values or on their logarithms). Nobody has to believe it: it is tested on the last periods first, which are forecast from the ones
 * before them, next to the simplest forecast there is — the same period a year ago again. When that one is as good, it is used, and
 * the words below the chart say so. The range comes from the variance of the method, and is widened when the test was further off
 * than the method thought. No random numbers: the same data gives the same forecast.
 *
 * It knows the past of one line and nothing else: no promotions, no new stores, no Lunar New Year that moves between two months.
 *
 * Pure, like viz.js. Browser: window.DixiForecast (needs window.DixiQuery, DixiMarks and DixiTrend; load it before viz.js).
 * Node: require('./viz/forecast.js'). See the forecast design notes. */
import type { Analytic, Category, Forecast, ForecastAxis, VizPill } from '../types/view.js';
import type { Dict } from '../types/core.js';
import Q = require('../query/engine.js');
import X = require('./marks.js');
import R = require('./trend.js');

/** Per date level: periods in a season, how many are needed, how many of the past are read, what is offered (the second is usual), what the simplest forecast repeats. */
var UNIT: Dict<{ m: number; need: number; keep: number; ahead: number[]; again: string }> = {
  day: { m: 7, need: 56, keep: 420, ahead: [7, 14, 28], again: 'the week before' }, week: { m: 52, need: 104, keep: 260, ahead: [4, 13, 26], again: 'the year before' },
  month: { m: 12, need: 24, keep: 120, ahead: [3, 6, 12], again: 'the year before' }, quarter: { m: 4, need: 8, keep: 60, ahead: [2, 4], again: 'the year before' }, year: { m: 1, need: 6, keep: 60, ahead: [1, 2], again: 'the year before' }
};

/* ── one method on one line ───────────────────────────────────────────────────────────────────── */
/** Where a method stands after the last value: the next values, and how much one surprise weighs j periods later (w[0] = 1). */
interface State { s2: number; df: number; k: number; score: number; next: (j: number) => number; w: (j: number) => number }
/** What a period adds because of its place in the season, from all the seasons there are: the distance to the average of the season around it. */
function season(y: number[], m: number) {
  var sum = new Array(m).fill(0), n = new Array(m).fill(0), h = m >> 1;
  for (var i = h; i + h < y.length; i++) {
    var c = 0; for (var j = -h; j <= h; j++) c += y[i + j] * (m % 2 === 0 && (j === -h || j === h) ? 0.5 : 1);
    sum[i % m] += y[i] - c / m; n[i % m]++;
  }
  var s = sum.map(function (v, q) { return n[q] ? v / n[q] : 0; }), mean = s.reduce(function (a, b) { return a + b; }, 0) / m;
  return s.map(function (v) { return v - mean; });
}
/** Smooth the line once. p = [level, trend, season, fading], each 0 … 1. */
function pass(y: number[], m: number, s0: number[] | null, l0: number, b0: number, p: number[], tr: number) {
  var a = 0.001 + 0.989 * p[0], b = tr ? a * p[1] : 0, g = s0 ? (1 - a) * p[2] : 0, f = tr === 2 ? 1 : tr ? 0.8 + 0.18 * p[3] : 0, l = l0, d = tr ? b0 : 0, s = s0 ? s0.slice() : null, sse = 0;
  for (var i = 0; i < y.length; i++) { var q = i % m, base = l + f * d, e = y[i] - base - (s ? s[q] : 0); sse += e * e; l = base + a * e; d = f * d + b * e; if (s) s[q] += g * e; }
  return { sse: sse, l: l, d: d, s: s, a: a, b: b, g: g, f: f };
}
/** What follows from there: the values to come, and how much a surprise in one period changes the one j later. */
function after(B: ReturnType<typeof pass>, n: number, m: number): Pick<State, 'next' | 'w'> {
  var fade = function (j: number) { return B.f === 1 ? j : B.f ? B.f * (1 - Math.pow(B.f, j)) / (1 - B.f) : 0; };
  return { next: function (j) { return B.l + fade(j) * B.d + (B.s ? B.s[(n + j - 1) % m] : 0); }, w: function (j) { return j ? B.a + B.b * fade(j) + (B.s && j % m === 0 ? B.g : 0) : 1; } };
}
/** The best parameters for one shape. tr: 0 = no trend, 1 = one that fades, 2 = a straight one. */
function shape(y: number[], m: number, seasonal: boolean, tr: number): State | null {
  var n = y.length, s0 = seasonal ? season(y, m) : null, k = 2 + (tr ? 2 : 0) + (tr === 1 ? 1 : 0) + (s0 ? m : 0); if (n - k < 2) return null;
  // Where the line begins: a straight line through the first values, without their season.
  var c = Math.min(n, s0 ? Math.max(10, 2 * m) : 10), mx = (c + 1) / 2, my = 0, sxy = 0, sxx = 0, i, v = function (j: number) { return y[j] - (s0 ? s0[j % m] : 0); };
  for (i = 0; i < c; i++) my += v(i) / c; for (i = 0; i < c; i++) { sxy += (i + 1 - mx) * (v(i) - my); sxx += (i + 1 - mx) * (i + 1 - mx); }
  var b0 = tr ? sxy / sxx : 0, l0 = my - b0 * mx, use = [true, tr > 0, !!s0, tr === 1], best = pass(y, m, s0, l0, b0, [0, 0, 0, 1], tr);
  [[0.3, 0.1, 0.1, 0.8], [0.05, 0.02, 0.02, 1], [0.8, 0.1, 0.2, 0.8]].forEach(function (p) {
    var now = pass(y, m, s0, l0, b0, p, tr);
    for (var step = 0.2; step > 0.006; step /= 2) for (var moved = true, turn = 0; moved && turn < 6; turn++) {
      moved = false;
      for (var j = 0; j < 4; j++) if (use[j]) [step, -step].forEach(function (d) { var q = p.slice(); q[j] = Math.min(1, Math.max(0, q[j] + d)); if (q[j] === p[j]) return; var t = pass(y, m, s0, l0, b0, q, tr); if (t.sse < now.sse * (1 - 1e-9)) { now = t; p = q; moved = true; } });
    }
    if (now.sse < best.sse) best = now;
  });
  var B = best, size = y.reduce(function (t, x) { return t + x * x; }, 0), sse = B.sse <= 1e-20 * size ? 0 : B.sse;
  return Object.assign({ s2: sse / (n - k), df: n - k, k: k, score: n * Math.log(Math.max(sse, 1e-20 * size) / n || 1e-300) + 2 * k + 2 * k * (k + 1) / (n - k - 1) }, after(B, n, m));
}
/** The same shape of season again: what the last one was, or the last value when there is none. */
function again(y: number[], m: number): State {
  var n = y.length, t = 0; for (var i = m; i < n; i++) t += Math.pow(y[i] - y[i - m], 2);
  return { s2: t / Math.max(1, n - m), df: Math.max(1, n - m), k: 0, score: 0, next: function (j) { return y[n - m + (j - 1) % m]; }, w: function (j) { return j % m ? 0 : 1; } };
}
/** The methods: with or without a season, on the values or their logarithms. In each, the trend that explains the line best without waste. */
interface Way { id: string; log: boolean; seasonal?: boolean; make: (y: number[]) => State | null }
function ways(m: number, positive: boolean): Way[] {
  var out: Way[] = [];
  (m > 1 ? [false, true] : [false]).forEach(function (seasonal) { (positive ? [false, true] : [false]).forEach(function (log) {
    out.push({ id: (seasonal ? 'season' : 'line') + (log ? '-log' : ''), log: log, seasonal: seasonal, make: function (y) {
      if (seasonal && y.length < 2 * m) return null; var v = log ? y.map(Math.log) : y;
      return [0, 1, 2].map(function (tr) { return shape(v, m, seasonal, tr); }).reduce(function (a: State | null, b) { return !a || (b && b.score < a.score) ? b : a; }, null);
    } });
  }); });
  return out;
}

/* ── the forecast ─────────────────────────────────────────────────────────────────────────────── */
var KEPT: { key: string; out: Forecast }[] = [];
/** y: the complete periods, one after the other; h: how many to forecast; p: how likely the range holds the value (0.8, 0.95). */
function make(y: number[], unit: string, h: number, p?: number): Forecast {
  var U = UNIT[unit], share = p || 0.8, key = JSON.stringify([unit, h, share, y]), was = KEPT.filter(function (x) { return x.key === key; })[0]; if (was) return was.out;
  if (y.length < U.need) return { n: y.length, why: 'few', need: U.need };
  y = y.slice(-U.keep); h = Math.max(1, Math.min(h, U.ahead[U.ahead.length - 1]));
  var n = y.length, m = U.m, W = Math.min(n - Math.max(2 * m, unit === 'year' ? 5 : 0), Math.max(h, Math.min(m, 13))), tested = W >= (m < 7 ? 2 : 3) ? W : 0, step = Math.max(1, Math.ceil(tested / 6));
  var all = ways(m, y.every(function (v) { return v > 0; })), base: Way = { id: 'again', log: false, make: function (v) { return again(v, m); } }, spread = function (s: State, j: number) { var t = 0; for (var i = 0; i < j; i++) t += Math.pow(s.w(i), 2); return Math.sqrt(s.s2 * t); };
  /** The spread of several periods together: one surprise moves all the periods after it, so the ranges do not simply add up. */
  var plus = function (a: number, b: number) { return a + b; }, together = function (s: State, v: number[], log: boolean) { var t = 0; for (var i = 0; i < v.length; i++) { var e = 0; for (var j = i; j < v.length; j++) e += (log ? v[j] : 1) * s.w(j - i); t += e * e; } return Math.sqrt(s.s2 * t); };
  /** The last periods, each time from what was known before them → { off: the average miss as a share of the values, z: the miss compared with what the method expected, all: the same for the periods together }. */
  var test = function (w: Way) {
    var miss = 0, sum = 0, z = 0, c = 0, zt = 0, ct = 0;
    for (var o = n - tested; o < n; o += step) { var s = w.make(y.slice(0, o)); if (!s) return null;
      var v0: number[] = [], late = 0;
      for (var j = 1; j <= h && o + j <= n; j++) { var v = y[o + j - 1], f = s.next(j), sd = spread(s, j); miss += Math.abs(v - (w.log ? Math.exp(f) : f)); sum += Math.abs(v); c++; z += sd > 0 ? Math.pow(((w.log ? Math.log(v) : v) - f) / sd, 2) : 0; v0.push(w.log ? Math.exp(f) : f); late += v; }
      var ts = together(s, v0, w.log); if (v0.length > 1 && ts > 0) { zt += Math.pow((late - v0.reduce(plus, 0)) / ts, 2); ct++; } }
    return { off: sum ? miss / sum : miss ? Infinity : 0, z: Math.sqrt(z / c), all: ct ? Math.sqrt(zt / ct) : 1 };
  };
  var plain = tested ? test(base) : null, pick = all[0], got: ReturnType<typeof test> = null;
  // A season has to earn its place: in pure noise one of the methods is always a little ahead by chance.
  if (tested) all.forEach(function (w) { var t = test(w); if (t && (!got || t.off < got.off * (w.seasonal && !pick.seasonal ? 0.95 : 1 - 1e-9))) { got = t; pick = w; } });
  // Too short to be tested: a season only when it explains more than the figures it needs.
  else { var fits = all.map(function (w) { return { w: w, s: w.make(y) }; }).filter(function (x) { return x.s && !x.w.log; }); pick = fits.reduce(function (a, b) { return b.s!.s2 < a.s!.s2 ? b : a; }).w; }
  var same = !!(plain && got && plain.off > 0 && plain.off <= (got as any).off); if (same) { pick = base; got = plain; }
  var S = pick.make(y)!, worse = function (z: number) { return R.tCrit(S.df, 1 - share) * Math.max(1, Math.min(4, z)); }, wide = worse(got ? (got as any).z : 1), low = y.every(function (v) { return v >= 0; }), v: number[] = [], lo: number[] = [], hi: number[] = [], j: number;
  var back = function (x: number) { return pick.log ? Math.exp(x) : x; }, floor = function (x: number) { return low ? Math.max(0, x) : x; };
  for (j = 1; j <= h; j++) { var f = S.next(j), r = wide * spread(S, j); v.push(floor(back(f))); lo.push(floor(back(f - r))); hi.push(floor(back(f + r))); }
  var total = v.reduce(plus, 0), R2 = worse(got ? Math.max((got as any).z, (got as any).all) : 1) * together(S, v, pick.log), sum = pick.log ? { v: total, lo: total * Math.exp(-R2 / total), hi: total * Math.exp(R2 / total) } : { v: total, lo: floor(total - R2), hi: total + R2 };
  var out: Forecast = { n: n, v: v, lo: lo, hi: hi, sum: sum, share: share, way: pick.id, tested: tested, off: got ? (got as any).off : undefined, plain: plain ? plain.off : undefined };
  KEPT.push({ key: key, out: out }); if (KEPT.length > 12) KEPT.shift(); return out;
}

/* ── on an axis of dates ──────────────────────────────────────────────────────────────────────── */
function wanted(an: Analytic[] | undefined) { return (an || []).filter(function (a) { return a.t === 'forecast'; })[0] || null; }
/** How many periods: what was chosen, as far as this date level goes. */
function ahead(a: Analytic, unit: string) { var l = UNIT[unit].ahead, n = Number(a.n) || (l.length > 1 ? l[Math.min(1, l.length - 1)] : l[0]); return Math.max(1, Math.min(l[l.length - 1], Math.round(n))); }
/** Which places of the axis hold complete periods, and what the periods after them are called.
 *  one: a single line; open: the periods that are not over or that a filter cuts (marks.js). → { from, to: places; days: of the forecast; unit } or { why } */
function axis(catP: VizPill[], cats: Category[], m: VizPill, one: boolean, open: Dict | null, a: Analytic): ForecastAxis {
  var f = catP.length ? catP[0].f || catP[0].id : '', P = cats.map(function (c) { return X.periodOf(catP, c.vals); }), first = P.filter(Boolean)[0], places = P.map(X.place);
  if (!first || catP.some(function (p) { return (p.f || p.id) !== f; }) || first.hour !== undefined || !UNIT[first.level]) return { why: 'A forecast needs one date field on Columns, by day, week, month, quarter or year.' };
  if (!one) return { why: 'A forecast needs one line. Remove the field that splits it, or filter to one value.' };
  if (m.carry || m.change || m.calc) return { why: 'A forecast needs values that stand on their own. Remove the comparison, the running total or the table calculation.' };
  if (catP.some(function (p) { return p.sort === 'md' || p.sort === 'ma'; }) || X.inTime(catP, cats).wrong || (places.length > 1 && places.filter(function (x) { return x !== null; })[1]! < places.filter(function (x) { return x !== null; })[0]!)) return { why: 'A forecast needs the periods in the order of time. Remove the sorting.' };
  var ok = P.map(function (p, i) { return !!p && !(open && open[i]); }), from = ok.indexOf(true), to = ok.lastIndexOf(true); if (from < 0) return { why: 'A forecast needs complete periods. Here none is over yet.' };
  var days: string[] = [], day = P[to]!.day, n = ahead(a, first.level); for (var i = 0; i < n; i++) { day = Q.shiftLevel(day, first.level, 1)!; days.push(day); }
  return { from: from, to: to, days: days, unit: first.level };
}
/** The values of a measure at those places. gaps: how many periods are missing; when enough follow the last gap, only these are used (cut). */
function values(ax: ForecastAxis, catP: VizPill[], cats: Category[], v: (number | null)[]): { y: number[]; gaps: number; cut?: boolean } {
  var y: number[] = [], run = 0, first: number | null = null, last: number | null = null, end = X.place(X.periodOf(catP, cats[ax.to!].vals))!;
  for (var i = ax.from!; i <= ax.to!; i++) {
    var at = X.place(X.periodOf(catP, cats[i].vals)); if (at === null || v[i] === null || v[i] === undefined || !isFinite(v[i]!)) continue;
    if (first === null) first = at; if (last !== null && at - last > 1) run = y.length; y.push(v[i]!); last = at;
  }
  var gaps = first === null ? 0 : end - first + 1 - y.length; if (gaps && last === end && y.length - run >= UNIT[ax.unit!].need) return { y: y.slice(run), gaps: 0, cut: true };
  return { y: y, gaps: gaps };
}
/** The group values of a period that is not in the data, one for each date field of the axis. */
function named(catP: VizPill[], day: string) { return catP.map(function (p) { return p.level === 'moy' ? Number(day.slice(5, 7)) : p.level === 'weekday' ? (new Date(day + 'T00:00:00Z').getUTCDay() + 6) % 7 + 1 : Q.levelOf(day, p.level!); }); }

/* ── drawn ────────────────────────────────────────────────────────────────────────────────────── */
/** xs: where the forecast periods stand; start: the last complete one [x, y]; bars: how wide they are, 0 for a line; tips: what is read over each. */
function draw(f: Forecast, xs: number[], Y: (v: number) => number, top: number, bot: number, start: number[], color: string, bars: number, tips: string[]) {
  var y = function (v: number) { return Math.max(top, Math.min(bot, Y(v))); }, n1 = function (v: number) { return v.toFixed(1); }, pt = function (x: number, v: number) { return n1(x) + ',' + n1(v); }, s = '';
  if (bars) f.v!.forEach(function (v, i) {
    var a = y(v), b = y(0), x = xs[i], up = y(f.hi![i]), dn = y(f.lo![i]), c = Math.min(8, bars / 2);
    s += '<g><title>' + tips[i] + '</title><rect x="' + n1(x - bars / 2) + '" y="' + n1(Math.min(a, b)) + '" width="' + n1(bars) + '" height="' + n1(Math.max(1, Math.abs(a - b))) + '" rx="2" fill="' + color + '" fill-opacity=".18" stroke="' + color + '" stroke-dasharray="4 3"/>'
      + '<path d="M' + pt(x, up) + 'V' + n1(dn) + 'M' + pt(x - c / 2, up) + 'h' + c + 'M' + pt(x - c / 2, dn) + 'h' + c + '" fill="none" class="vz-trend" stroke-width="1.3"/></g>';
  });
  else {
    s += '<polygon points="' + [pt(start[0], start[1])].concat(f.hi!.map(function (v, i) { return pt(xs[i], y(v)); }), f.lo!.map(function (v, i) { return pt(xs[i], y(v)); }).reverse()).join(' ') + '" fill="' + color + '" fill-opacity=".14" pointer-events="none"/>'
      + '<polyline points="' + [pt(start[0], start[1])].concat(f.v!.map(function (v, i) { return pt(xs[i], y(v)); })).join(' ') + '" fill="none" stroke="' + color + '" stroke-width="2.2" stroke-dasharray="6 4" stroke-linejoin="round" pointer-events="none"/>';
    f.v!.forEach(function (v, i) { s += '<g><title>' + tips[i] + '</title><circle cx="' + n1(xs[i]) + '" cy="' + n1(y(v)) + '" r="' + (xs.length > 14 ? 2 : 3) + '" fill="' + color + '"/><circle cx="' + n1(xs[i]) + '" cy="' + n1(y(v)) + '" r="11" fill="transparent"/></g>'; });
  }
  return s;
}

/* ── in words ─────────────────────────────────────────────────────────────────────────────────── */
interface Words { fmt: (v: number) => string; own: (s: any) => string; unit: string; from: string; to: string; name?: string; adds?: boolean; cut?: boolean; gaps?: number }
var pct = function (v: number) { return isFinite(v) ? (v * 100).toFixed(v < 0.0995 ? 1 : 0) + '%' : '> 999%'; };
/** The sentences below a chart, each on its own: the language layer translates them one by one. */
function words(f: Forecast, o: Words): string[] {
  if (o.gaps) return ['A forecast needs every period. Periods without a value here: ' + o.gaps + '.'];
  if (f.why) return ['A forecast by ' + o.unit + ' needs at least ' + f.need + ' complete periods. Here there are ' + f.n + '.'];
  var one = f.v!.length === 1, last = f.v!.length - 1, x = o.adds && !one ? f.sum! : { v: f.v![last], lo: f.lo![last], hi: f.hi![last] }, U = UNIT[o.unit], out: string[] = [], p = function (v?: number) { return o.own(pct(v!)); }, r = o.own(Math.round(f.share! * 100) + '%') + ' range: ' + o.own(o.fmt(x.lo)) + ' to ' + o.own(o.fmt(x.hi));
  out.push(o.adds && !one ? 'Forecast for ' + o.from + ' to ' + o.to + ', in total: ' + o.own(o.fmt(x.v)) + ' (' + r + ').' : 'Forecast for ' + o.to + ': ' + o.own(o.fmt(x.v)) + ' (' + r + ').');
  if (!f.tested) out.push('There are too few periods to test this forecast on the past.');
  else if (f.way === 'again') out.push('Tested on the last ' + f.tested + ' periods, no method was better than repeating ' + U.again + ', which was off by ' + p(f.off) + ' on average. The forecast repeats it.');
  else out.push('Tested on the last ' + f.tested + ' periods, it was off by ' + p(f.off) + ' on average. Repeating ' + U.again + ' would have been off by ' + p(f.plain) + '.');
  if (o.cut) out.push('Periods before the last gap in the data are left out.');
  return out;
}
/** What holds for every forecast, said once. */
function caution(unit: string) { return 'It continues the pattern of the past. It does not know about promotions, new stores or holidays that move, such as Lunar New Year.' + (unit === 'day' ? ' By day, it does not know the seasons of the year either.' : ''); }

export = { UNIT, pass, after, make, wanted, ahead, axis, values, named, draw, words, caution };
