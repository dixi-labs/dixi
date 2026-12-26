/* viz/trend.ts — a line through points, and how sure it is.
 *
 * A trend without its uncertainty is a guess that looks like a fact. So every line comes with the range its slope can lie in, how
 * much of the movement it explains, and a plain sentence when the points show no direction at all. Least squares; the range is the
 * usual 95 % confidence interval (Student's t), the band is the one of the line itself, not of single points.
 *   straight line      y = a + b·x
 *   constant growth    ln y = a + b·x: the same percentage every period; its R² is on the logarithmic scale and says so
 * x is a place in time or a number, never just «the third point»: a missing month is a step of two.
 * Periods that are not over, or that a filter cuts, take no part (marks.js, unfinished).
 *
 * Pure, like viz.js. Browser: window.DixiTrend (needs window.DixiMarks; load it before viz.js). Node: require('./viz/trend.js'). */
import type { Analytic, Category, Fit, TrendX, VizPill } from '../types/view.js';
import X = require('./marks.js');

var FEW = 3, MOST = 8;                 // points a line needs; lines that are described below a chart

/* ── the numbers ──────────────────────────────────────────────────────────────────────────────── */
/** Regularized incomplete beta function I_x(a, b), by its continued fraction (Lentz). */
function beta(x: number, a: number, b: number): number {
  if (x <= 0) return 0; if (x >= 1) return 1;
  if (x > (a + 1) / (a + b + 2)) return 1 - beta(1 - x, b, a);
  var front = Math.exp(X.lgamma(a + b) - X.lgamma(a) - X.lgamma(b) + a * Math.log(x) + b * Math.log1p(-x)) / a, tiny = 1e-300, c = 1, d = 1 - (a + b) * x / (a + 1);
  d = 1 / (Math.abs(d) < tiny ? tiny : d); var h = d;
  for (var m = 1; m <= 300; m++) {
    var n = m * (b - m) * x / ((a + 2 * m - 1) * (a + 2 * m)), i, del = 1;
    for (i = 0; i < 2; i++) {
      d = 1 + n * d; d = 1 / (Math.abs(d) < tiny ? tiny : d); c = 1 + n / c; if (Math.abs(c) < tiny) c = tiny; del = c * d; h *= del;
      n = -(a + m) * (a + b + m) * x / ((a + 2 * m) * (a + 2 * m + 1));
    }
    if (Math.abs(del - 1) < 1e-14) break;
  }
  return front * h;
}
/** How often chance alone gives a t value at least this far from 0, on either side. */
function tProb(t: number, df: number) { return isFinite(t) ? beta(df / (df + t * t), df / 2, 0.5) : 0; }
/** The t value that chance passes with probability p, both sides together. */
function tCrit(df: number, p?: number) {
  var lo = 0, hi = 2; p = p || 0.05; while (tProb(hi, df) > p) hi *= 2;
  for (var i = 0; i < 80; i++) { var m = (lo + hi) / 2; if (tProb(m, df) > p) lo = m; else hi = m; }
  return (lo + hi) / 2;
}
/** The line through [x, y] points. inOrder: the points follow each other in time, so their neighbours can be compared. */
function fit(pts: number[][], kind?: string, inOrder?: boolean): Fit {
  var exp = kind === 'exp', p = pts.filter(function (q) { return isFinite(q[0]) && isFinite(q[1]); }), n = p.length;
  if (exp && p.some(function (q) { return q[1] <= 0; })) return { n: n, why: 'positive' };
  if (n < FEW) return { n: n, why: 'few' };
  if (exp) p = p.map(function (q) { return [q[0], Math.log(q[1])]; });
  if (inOrder) p = p.slice().sort(function (a, b) { return a[0] - b[0]; });
  var mx = 0, my = 0, sxx = 0, sxy = 0, syy = 0, sse = 0, top = 0;
  p.forEach(function (q) { mx += q[0] / n; my += q[1] / n; top = Math.max(top, Math.abs(q[1])); });
  p.forEach(function (q) { var dx = q[0] - mx, dy = q[1] - my; sxx += dx * dx; sxy += dx * dy; syy += dy * dy; });
  if (!(sxx > 0)) return { n: n, why: 'same' };
  var flat = syy <= n * Math.pow(1e-12 * top, 2), b = flat ? 0 : sxy / sxx, rest = p.map(function (q) { return flat ? 0 : q[1] - my - b * (q[0] - mx); });
  rest.forEach(function (e) { sse += e * e; });
  var exact = flat || sse <= 1e-20 * syy, df = n - 2, s = exact ? 0 : Math.sqrt(sse / df), se = s / Math.sqrt(sxx), t = tCrit(df), r = flat ? 0 : Math.max(-1, Math.min(1, sxy / Math.sqrt(sxx * syy))), lag = 0;
  for (var i = 1; i < n; i++) lag += rest[i] * rest[i - 1];
  var raw = function (x: number, side: number) { return my + b * (x - mx) + side * t * s * Math.sqrt(1 / n + (x - mx) * (x - mx) / sxx); }, back = function (v: number) { return exp ? Math.exp(v) : v; };
  return { n: n, exp: exp, flat: flat, b: b, a: my - b * mx, lo: b - t * se, hi: b + t * se, r: r, r2: flat ? undefined : exact ? 1 : 1 - sse / syy, p: flat ? 1 : exact ? 0 : tProb(b / se, df),
    serial: !!inOrder && !exact && n >= 8 && lag / sse > 2 / Math.sqrt(n),
    at: function (x) { return back(raw(x, 0)); }, band: function (x) { return [back(raw(x, -1)), back(raw(x, 1))]; } };
}

/* ── on an axis of categories ─────────────────────────────────────────────────────────────────── */
var NEED = 'A trend line needs points that follow each other: one date field, a number, or a field with an order in the model.';
/** Where each place of the axis stands on a line of time or numbers → { x, unit }, or { why } it has no such place. */
function axis(catP: VizPill[], cats: Category[]): TrendX {
  var last = catP[catP.length - 1], f = last && (last.f || last.id); if (!last) return { why: NEED };
  if (last.sort === 'md' || last.sort === 'ma') return { why: 'A trend line needs points in their own order. Remove the sorting.' };
  if (catP.some(function (p) { return p.level; })) {
    if (catP.some(function (p) { return (p.f || p.id) !== f; })) return { why: NEED };
    var P = cats.map(function (c) { return X.periodOf(catP, c.vals); }), one = P.filter(Boolean)[0];
    if (!one) return { why: 'A trend line needs periods that follow each other. Weekdays, months of the year and hours come round again: add the year, the week or the day before them.' };
    if (X.inTime(catP, cats).wrong) return { why: 'A trend line needs every period once, in the order of time. Put the longer period first, such as the year before the month.' };
    return { x: P.map(X.place), unit: one.hour !== undefined ? 'hour' : one.level, time: true };
  }
  if (catP.length > 1 || !last.seq) return { why: NEED };
  var v = cats.map(function (c) { return c.vals[0]; }), none = function (y: any) { return y === null || y === undefined || y === ''; };
  if (!last.bin && v.every(function (y) { return none(y) || isFinite(Number(y)); })) return { x: v.map(function (y) { return none(y) ? null : Number(y); }), unit: 'one' };
  return { x: v.map(function (y, i) { return none(y) ? null : i; }), unit: 'step' };
}
/** The trend a view asks for, or null. band: draw the range of the line; by: one line per colour. */
function wanted(an: Analytic[] | undefined) { return (an || []).filter(function (a) { return a.t === 'trend'; })[0] || null; }

/* ── in words ─────────────────────────────────────────────────────────────────────────────────── */
/** What is written with a line. fmt: a number of the measure; own: marks a name; unit: 'month' …, or 'one' with x (the name of the
 *  other field) and step; name: which line, when there are several; tight: little room; open: periods left out. */
interface Words { fmt: (v: number) => string; own: (s: any) => string; esc: (s: any) => string; unit?: string; x?: string; step?: number; stepText?: string; name?: string; tight?: boolean; open?: number; scatter?: boolean }
/** A small number keeps two figures: a slope of 0.0004 is not 0. */
function signed(v: number, fmt: (v: number) => string) {
  var s = fmt(v); if (v && !/[1-9]/.test(s)) { var pct = /%$/.test(s), y = Number((pct ? v * 100 : v).toPrecision(2)); s = (Math.abs(y) < 1e-6 ? y.toExponential(1) : y.toLocaleString('en-US', { maximumFractionDigits: 8 })) + (pct ? '%' : ''); }
  return (v > 0 ? '+' : '') + s;
}
/** The slope as it is read: an amount, or a percentage for constant growth. */
function slope(f: Fit, b: number, o: Words) { var y = b * (o.step || 1); return f.exp ? signed(Math.exp(y) - 1, function (v) { return (v * 100).toFixed(1) + '%'; }) : signed(y, o.fmt); }
/** Two figures; 1.00 is kept for points that lie on the line. */
var fig = function (v: number) { var s = v.toFixed(2); return Math.abs(v) < 1 && /1\.00$/.test(s) ? s.replace('1.00', '0.99') : s; }, pText = function (p: number) { return p < 0.001 ? '< 0.001' : '= ' + (p < 0.1 ? p.toFixed(3) : p.toFixed(2)); };
/** The sentences below a chart, each on its own: the language layer translates them one by one. */
function words(f: Fit, o: Words, alone?: boolean): string[] {
  var out: string[] = [], what = f.exp ? 'Growth' : 'Trend';
  if (f.why === 'few') out.push('A trend line needs at least ' + FEW + ' points. Here there are ' + f.n + '.');
  else if (f.why === 'positive') out.push('Constant growth needs values above 0. Select a straight line for this trend.');
  else if (f.why === 'same') out.push('A trend line needs different values on the horizontal axis.');
  else if (f.flat) out.push('All ' + f.n + ' points have the same value: there is no trend.');
  else {
    var b = o.own(slope(f, f.b!, o));
    out.push(o.unit === 'one' ? what + ': ' + b + ' for each additional ' + o.own(o.stepText || '1') + ' of ' + o.x + '.' : what + ': ' + b + ' per ' + o.unit + '.');
    out.push('95% confidence range: ' + o.own(slope(f, f.lo!, o)) + ' to ' + o.own(slope(f, f.hi!, o)) + '.');
    out.push((o.scatter ? 'Correlation ' + fig(f.r!) + ', ' : '') + 'R² ' + fig(f.r2!) + (f.exp ? ' on a logarithmic scale' : '') + ', p ' + o.own(pText(f.p!)) + ', ' + f.n + ' points.');
    if (f.lo! <= 0 && f.hi! >= 0) out.push('The range includes 0: these points show no clear direction.');
  }
  return alone === false ? out : out.concat(shared([{ f: f, o: o }]));
}
/** What holds for all the lines is said once. */
function shared(all: { f: Fit; o: Words }[]) {
  var out: string[] = [], o = all[0].o, close = o.tight ? [] : all.filter(function (x) { return !x.f.why && x.f.serial; }), open = Math.max.apply(null, all.map(function (x) { return x.o.open || 0; }));
  if (close.length) out.push(close.length === all.length ? 'Neighboring points move together, so the real range is wider.' : 'Neighboring points move together, so the real range is wider: ' + o.own(close.map(function (x) { return x.o.name; }).join(', ')) + '.');
  if (o.scatter && !o.tight && all.some(function (x) { return !x.f.why && !x.f.flat; })) out.push('Moving together does not prove that one causes the other.');
  if (open) out.push('Periods that are not over or that a filter cuts are left out: ' + open + '.');
  return out;
}
/** The note below a chart: a line for each trend. → { html, chars: the length of each line } */
function note(fits: { f: Fit; o: Words }[]) {
  var most = fits.length && fits[0].o.tight ? 3 : MOST, shown = fits.slice(0, most), one = shown.length === 1, all = one || !shown.length ? [] : shared(shown), lines = shown.map(function (x) { return { w: words(x.f, x.o, one), o: x.o }; }), more = fits.length - lines.length;
  if (!lines.length) return { html: '', chars: [] as number[] };
  return { html: '<div class="vz-note">' + lines.map(function (l) { return '<div>' + (l.o.name ? '<b>' + l.o.esc(l.o.name) + '</b> ' : '') + l.w.map(function (s) { return '<span>' + l.o.esc(s) + '</span>'; }).join(' ') + '</div>'; }).join('')
    + (more > 0 ? '<div><span>Further trend lines, drawn but not described: ' + more + '.</span></div>' : '')
    + (all.length ? '<div>' + all.map(function (s) { return '<span>' + fits[0].o.esc(s) + '</span>'; }).join(' ') + '</div>' : '') + '</div>',
    chars: lines.map(function (l) { return l.w.join(' ').length + (l.o.name || '').length; }).concat(more > 0 ? [50] : [], all.length ? [all.join(' ').length] : []) };
}
/** The height such a note takes. */
function room(chars: number[], W: number) { return chars.length ? 26 + chars.reduce(function (s, c) { return s + 18 * Math.ceil(c * 6.3 / Math.max(180, W - 10)); }, 0) : 0; }

/** The line and its band as a drawing: xy = points [x on the screen, x of the line], Y = the axis, clipped to top … bottom. */
function draw(f: Fit, xy: number[][], Y: (v: number) => number, top: number, bot: number, band: boolean, color?: string) {
  if (f.why || xy.length < 2) return '';
  var y = function (v: number) { return Math.max(top, Math.min(bot, Y(v))).toFixed(1); }, pt = function (x: number, v: number) { return x.toFixed(1) + ',' + y(v); }, ink = color ? 'stroke="' + color + '"' : 'class="vz-trend"', s = '';
  if (band && !f.flat && f.hi! > f.lo!) s += '<polygon points="' + xy.map(function (q) { return pt(q[0], f.band!(q[1])[1]); }).concat(xy.slice().reverse().map(function (q) { return pt(q[0], f.band!(q[1])[0]); })).join(' ') + '" ' + (color ? 'fill="' + color + '"' : 'class="vz-band"') + ' fill-opacity=".12" pointer-events="none"/>';
  return s + '<polyline points="' + xy.map(function (q) { return pt(q[0], f.at!(q[1])); }).join(' ') + '" fill="none" ' + ink + ' stroke-dasharray="6 4" stroke-width="1.8" pointer-events="none"/>';
}

export = { fit, tProb, tCrit, axis, wanted, words, signed, slope, note, room, draw };
