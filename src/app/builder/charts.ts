/* Dixi chart library — pure functions that return SVG / HTML strings, plus the chart-type
 * REGISTRY. The registry is the single source of truth for: the builder's «Add chart» menu, the
 * renderer, the downloaded HTML, and (later) the MCP tools that list and recommend chart types.
 * Adding a chart type = one renderer function + one registry entry.
 *
 * Rules:
 *  - Every renderer is pure: same input → same string. No DOM access, no globals read.
 *  - Charts only DRAW. Metrics are defined once in the dashboard spec, never inside a chart.
 *  - Sample data is fictional («Harbor Lane Market»).
 *
 * Names, groups and the words «when to use it» come from the Chart gallery (chart-library/library.ts), and so do the charts
 * without a renderer here: page-kit/draw.ts draws them with the sample rows of the library, as a report draws them with its own.
 *
 * How a person formatted a chart (block.style) comes from viz/style.ts, which knows what each type can take; a renderer finds it in o.st,
 * and the colors in o.pal: those below, or those of the theme of the dashboard (skin in viz/style.ts). Without a format and a theme every line of the output is as it always was.
 *
 * Works in the browser (window.DixiCharts; needs _charts/kit.js before it) and in Node (require) — the server reads the registry
 * to validate dashboards. */
import type { Dict } from '../types/core.js';
import LIB = require('../chart-library/library.js');
import D = require('../page-kit/draw.js');
import L = require('../query/look.js');
import Y = require('../viz/style.js');

var COLORS = ['#4C3FE0', '#f0612e', '#1a9ab8', '#c98a00', '#c2418f', '#8f86f0', '#98a0b3'];        // --c1 … --c5, --brand-2 and --ly of page-kit/page.css
var INK = '#16123F', DARK = '#16123f', MUTED = '#7a849c', GRID = '#e6e9f1';

function esc(s: any) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c as '&'];
  });
}
/** Compact number: 1.28M, 85.6K, 23.6 */
function fmt(v: any, kind?: string) {
  if (v == null || isNaN(v)) return '—';
  if (kind === 'pct') return (v * 100).toFixed(1) + '%';
  var a = Math.abs(v), s = v < 0 ? '-' : '', pre = kind === 'money' ? '$' : '';
  if (a >= 1e9) return s + pre + (a / 1e9).toFixed(2) + 'B';
  if (a >= 1e6) return s + pre + (a / 1e6).toFixed(2) + 'M';
  if (a >= 1e3) return s + pre + (a / 1e3).toFixed(1) + 'K';
  return s + pre + (Math.round(a * 10) / 10);
}
/** Round an axis maximum up to a readable step (1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10 × 10^k),
 *  so the tallest bar fills most of the chart instead of half of it. */
function niceMax(v: number) {
  if (v <= 0) return 1;
  var p = Math.pow(10, Math.floor(Math.log10(v))), n = v / p;
  var steps = [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10];
  for (var i = 0; i < steps.length; i++) if (n <= steps[i] + 1e-9) return steps[i] * p;
  return 10 * p;
}
/** Round an axis minimum down to the same kind of step (for charts that need not start at zero). */
function niceMin(v: number) {
  if (v <= 0) return 0;
  var p = Math.pow(10, Math.floor(Math.log10(v)));
  return Math.floor(v / p * 2) / 2 * p;
}
function svg(w: any, h: any, body: string) {
  return '<svg class="dx-svg" width="' + w + '" height="' + h + '" viewBox="0 0 ' + w + ' ' + h
    + '" xmlns="http://www.w3.org/2000/svg" font-family="system-ui,Segoe UI,sans-serif">' + body + '</svg>';
}
function text(x: number, y: any, s: any, o: any) {
  o = o || {};
  return '<text x="' + x + '" y="' + y + '" font-size="' + (o.size || 11) + '" fill="' + (o.fill || MUTED)
    + '" text-anchor="' + (o.anchor || 'start') + '"' + (o.weight ? ' font-weight="' + o.weight + '"' : '') + (o.more || '') + '>' + esc(s) + '</text>';
}

/* ── the format of a chart: st = what viz/style.ts lets this type take ─── */
var HALO = ' paint-order="stroke" stroke="#fff" stroke-width="3" stroke-linejoin="round"';          // a text over marks stays readable
/** Px of a text, a little generous: nothing here can measure a page. */
function wide(s: any, size: number) {
  var em = function (c: string) { return /[mwMW@%]/.test(c) ? 0.88 : /[A-Z&]/.test(c) ? 0.68 : /[ilj.,:;|'! ]/.test(c) ? 0.29 : c > '\u2e80' ? 1.02 : 0.57; };
  return String(s).split('').reduce(function (n, c) { return n + em(c); }, 0) * size;
}
function widest(list: any[], size: number) { return Math.max.apply(null, [0].concat(list.map(function (s) { return wide(s, size); }))); }
/** Room beside the bars for these values: as always, or what longer ones need. */
function side(w: number, least: number, list: string[], gap: number) { return Math.max(least, Math.min(Math.ceil(widest(list, 10)) + gap, w - 64 - 40)); }
function cut(s: string, px: number, size: number) {
  if (wide(s, size) <= px) return s;
  while (s && wide(s + '…', size) > px) s = s.slice(0, -1);
  return s + '…';
}
/** A text on at most two lines of this many px. */
function wrap(s: string, px: number, size: number): string[] {
  if (wide(s, size) <= px) return [s];
  var a = '', rest = s.split(' ');
  while (rest.length > 1 && wide(a + rest[0], size) <= px) a += rest.shift() + ' ';
  return a ? [a.trim(), cut(rest.join(' '), px, size)] : [cut(s, px, size)];
}
/** How this chart writes its values, or the marks of its axis (tick). */
function writer(st: Dict, kind?: string, tick?: boolean) { return function (v: any) { return Y.counts(st) ? Y.number(st, v, kind, tick) : fmt(v, kind); }; }
/** A share that stands as a whole percent until somebody asks for decimals. */
function whole(st: Dict, v: number) { return st.decimals === undefined ? Math.round(v * 100) + '%' : Y.number(st, v, 'pct'); }
function rgb(c: string) { var n = parseInt(c.slice(1), 16); return [n >> 16 & 255, n >> 8 & 255, n & 255]; }
/** A color on a white card at this opacity, as a color of its own. */
function pale(c: string, a: number) {
  return '#' + rgb(c).map(function (x) { return ('0' + Math.round(255 + (x - 255) * a).toString(16)).slice(-2); }).join('');
}
/** The value axis: from low to max in n steps. From zero to a round number, unless the reference line lies below zero or a chart without
 *  bars should fit its values (bottom = the lowest). The reference line is always on it. */
function scale(st: Dict, top: number, bottom?: number) {
  var line = st.line ? st.line.value : 0, fit = st.from === 'fit' && bottom !== undefined, hi = Math.max(top, line);
  var lo = fit ? Math.min(bottom as number, st.line ? line : bottom as number) : Math.min(0, line);
  if (!fit && !lo) return { low: 0, max: niceMax(hi), n: 4 };
  if (fit) { var room = (hi - lo) * 0.08; lo = lo >= 0 ? Math.max(0, lo - room) : lo - room; }
  var raw = (hi - lo) / (fit ? 7 : 4) || 1, p = Math.pow(10, Math.floor(Math.log10(raw))),
    step = [1, 2, 2.5, 5, 10].map(function (x) { return x * p; }).filter(function (x) { return x >= raw * 0.999; })[0];
  var a = Math.floor(lo / step + 1e-9), b = Math.ceil(hi / step - 1e-9); return { low: a * step, max: b * step, n: b - a };
}
/** Texts that never touch: each takes its place, one that would cover another or leave the picture is left out. x is its middle.
 *  max: the px it may take beside its neighbours. Over a line a text has a white edge, over an area a pale box (box), and none where it
 *  stands inside its own mark (bare). */
function places(w: number, h: number, left: number) {
  var taken: number[][] = [];
  return function (x: number, y: number, s: any, o?: any): string {
    o = o || {}; var size = o.size || 10, half = wide(s, size) / 2, c = Math.max(left + half + 1, Math.min(w - half - 1, x)),
      b = [c - half - 2, y - size * 0.85, c + half + 2, y + size * 0.25];
    if (half * 2 + 2 > w - left || half * 2 > (o.max || w) || b[1] < 0 || b[3] > h
      || taken.some(function (t) { return b[0] < t[2] && b[2] > t[0] && b[1] < t[3] && b[3] > t[1]; })) return '';
    taken.push(b); return (o.box ? '<rect x="' + r1(b[0]) + '" y="' + r1(b[1]) + '" width="' + r1(b[2] - b[0]) + '" height="' + r1(b[3] - b[1])
      + '" rx="2" fill="#fff" fill-opacity=".86"/>' : '')
      + text(r1(c), r1(y), s, { anchor: 'middle', size: size, fill: o.fill || INK, more: o.bare || o.box ? '' : HALO });
  };
}
var r1 = function (n: number) { return Math.round(n * 10) / 10; };
/** The reference line from one point to another. */
function dashed(x1: number, y1: number, x2: number, y2: number) {
  return '<line class="dx-ref" x1="' + r1(x1) + '" y1="' + r1(y1) + '" x2="' + r1(x2) + '" y2="' + r1(y2) + '" stroke="' + INK
    + '" stroke-width="1.5" stroke-dasharray="6 4"/>';
}
/** «Goal $450K»; in a narrow chart the words alone, then a shorter form of them. */
function refText(st: Dict, write: (v: any) => string, px: number) {
  var v = write(st.line.value), s = st.line.label; if (!s) return cut(v, px, 10);
  return wide(s + ' ' + v, 10) <= px ? s + ' ' + v : wide(s, 10) <= px ? s : cut(s, px, 10);
}
/** The reference line of a vertical chart. at: on which side its label stands. Its label takes its place before those of the values. */
function refLine(st: Dict, w: number, pad: any, y: number, put: any, write: (v: any) => string, at: string) {
  if (!st.line) return ['', ''];
  var s = refText(st, write, w - pad.l - pad.r - 4), half = wide(s, 10) / 2, x = at === 'left' ? pad.l + half + 4 : w - pad.r - half - 2;
  return [dashed(pad.l, y, w - pad.r, y), put(x, y - 15 < pad.t - 8 ? y + 12 : y - 5, s, { box: true })];
}

/* ── fictional sample data ─────────────────────────────────────────────── */
var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** Rows of mixed text and numbers. */
var SAMPLE: any = {
  regions: [['North', 412e3], ['South', 368e3], ['East', 297e3], ['West', 251e3], ['Central', 188e3]],
  months: MONTHS.map(function (m, i) { return [m, 820e3 + 60e3 * Math.sin(i / 1.7) + i * 22e3, 760e3 + 50e3 * Math.cos(i / 2.1) + i * 15e3]; }),
  mix: [['Fresh', 0.38], ['Grocery', 0.27], ['Household', 0.17], ['Beverage', 0.12], ['Other', 0.06]],
  bridge: [['Last year', 1180e3, 'total'], ['Volume', 96e3], ['Price', 41e3], ['Mix', -22e3], ['Shrinkage', -35e3], ['This year', 1260e3, 'total']],
  table: [['North', 412e3, 0.241, 0.064], ['South', 368e3, 0.236, 0.041], ['East', 297e3, 0.229, -0.012], ['West', 251e3, 0.244, 0.083], ['Central', 188e3, 0.219, 0.025]],
};

function regions(): string[] { return SAMPLE.regions.map(function (r: any) { return r[0]; }); }

/* ── renderers: o = { w, h (pixels of the chart area), st, pal, own: the theme has colors } ── */
/** Sample value for a KPI card, picked from its title so a template's six cards do not all read «$1.28M». */
function kpiSample(title: any, st: Dict) {
  var t = String(title || 'Net sales'), hsh = 0, dec = function (x: number) { return x.toFixed(st.decimals === undefined ? 1 : st.decimals); };
  for (var i = 0; i < t.length; i++) hsh = (hsh * 31 + t.charCodeAt(i)) >>> 0;
  var r = (hsh % 1000) / 1000, titleLow = t.toLowerCase();
  if (/(%|rate|margin|share|score|conversion|attainment|utili[sz]ation|churn|attrition)/.test(titleLow)) return {
    v: writer(st, 'pct')(0.12 + r * 0.6), d: (r > 0.4 ? '▲ ' : '▼ ') + dec(0.3 + r * 3) + ' pt', up: r > 0.4,
  };
  if (/(orders|customers|units|items|deals|visits|sessions|employees|headcount|tickets|calls|users|leads|count|#|days)/.test(titleLow)) return {
    v: writer(st)(800 + r * 90000), d: (r > 0.35 ? '▲ ' : '▼ ') + dec(1 + r * 12) + '%', up: r > 0.35,
  };
  return { v: writer(st, 'money')(0.2e6 + r * 4.8e6), d: (r > 0.3 ? '▲ ' : '▼ ') + dec(1 + r * 9) + '%', up: r > 0.3 };
}
function kpi(o: any, block: any) {
  var k = kpiSample(block && block.title, o.st), label = (block && block.title) || 'Net sales';
  var w = o.w, h = o.h, pts = SAMPLE.months.map(function (m: any) { return m[1]; });
  var mx = Math.max.apply(null, pts), mn = Math.min.apply(null, pts);
  var sw = w - 24, sh = Math.max(16, h * 0.28), sy = h - sh - 8;
  var d = pts.map(function (v: any, i: any) { return (i ? 'L' : 'M') + (12 + i * sw / (pts.length - 1)).toFixed(1) + ',' + (sy + sh - (v - mn) / (mx - mn) * sh).toFixed(1); }).join('');
  var big = Math.max(18, Math.min(40, h * 0.26, w * 0.16));
  if (Y.counts(o.st)) big = r1(Math.max(9, Math.min(big, sw / wide(k.v, 1.04))));                    // $1,284,300 needs more room than $1.28M
  return svg(w, h, text(12, 18, label, { size: 12 })
    + text(12, 18 + big + 4, k.v, { size: big, fill: INK, weight: 700 })
    + text(12, 18 + big + 22, k.d + ' vs last year', { size: 11, fill: k.up ? '#12805c' : '#c2372f', weight: 600 })
    + (h > 110 ? '<path d="' + d + '" fill="none" stroke="' + Y.tint(o.st, '', undefined, o.pal[0]) + '" stroke-width="2"/>' : ''));
}
/** The value axis with its lines. It is drawn first: pad.l grows by what long numbers and the title of the axis need. */
function axesY(w: any, h: any, pad: any, S: { low: number; max: number; n: number }, kind: string, st: Dict) {
  var s = '', write = writer(st, kind, true), marks: string[] = [], i, y;
  for (i = 0; i <= S.n; i++) marks.push(write(S.low + (S.max - S.low) * i / S.n));
  if (Y.counts(st) || st.line || st.from) pad.l = Math.max(pad.l, Math.ceil(widest(marks, 10)) + 10);
  if (st.axis) wrap(st.axis, h - 8, 10).forEach(function (t, k) {
    var x = 12 + k * 13; pad.l += k ? 13 : 16;
    s += text(x, h / 2, t, { anchor: 'middle', size: 10, more: ' transform="rotate(-90 ' + x + ' ' + h / 2 + ')"' });
  });
  pad.l = Math.min(pad.l, Math.max(46, Math.round(w * 0.7)));                                       // whatever the numbers need, some chart is left
  var thin = S.n > 4 && (h - pad.t - pad.b) / S.n < 13;
  for (i = 0; i <= S.n; i++) {
    if (thin && i % 2) continue;
    y = pad.t + (h - pad.t - pad.b) * (1 - i / S.n);
    if (st.grid !== false || !i) s += '<line x1="' + pad.l + '" x2="' + (w - pad.r) + '" y1="' + y + '" y2="' + y + '" stroke="' + GRID + '"/>';
    s += text(pad.l - 6, y + 4, marks[i], { anchor: 'end', size: 10 });
  }
  if (S.low < 0 && S.max > 0) {                                                                    // zero is not at the foot then
    y = r1(pad.t + (h - pad.t - pad.b) * S.max / (S.max - S.low));
    s += '<line x1="' + pad.l + '" x2="' + (w - pad.r) + '" y1="' + y + '" y2="' + y + '" stroke="' + COLORS[6] + '"/>';
  }
  return s;
}
function bar(o: any) {
  var w = o.w, h = o.h, rows = SAMPLE.regions, pad = { t: o.st.labels === 'on' ? 18 : 10, r: 10, b: 22, l: 46 }, st = Y.among(o.st, regions()),
    write = writer(st, 'money');
  var S = scale(st, Math.max.apply(null, rows.map(function (r: any) { return r[1]; }))), max = S.max - S.low, s = axesY(w, h, pad, S, 'money', st);
  var bw = (w - pad.l - pad.r) / rows.length, ih = h - pad.t - pad.b, zero = h - pad.b + ih * S.low / max, put = places(w, h - pad.b + 2, pad.l), labels = '';
  var ref = refLine(st, w, pad, st.line ? zero - ih * st.line.value / max : 0, put, write, 'right');
  rows.forEach(function (r: any, i: any) {
    var bh = (h - pad.t - pad.b) * r[1] / max, x = pad.l + i * bw + bw * 0.18;
    s += '<rect x="' + x.toFixed(1) + '" y="' + (zero - bh).toFixed(1) + '" width="' + (bw * 0.64).toFixed(1) + '" height="' + bh.toFixed(1)
      + '" rx="3" fill="' + Y.tint(st, r[0], undefined, o.pal[0]) + '"/>'
      + text(pad.l + i * bw + bw / 2, h - 6, r[0], { anchor: 'middle', size: 10 });
    if (st.labels === 'on') labels += put(pad.l + i * bw + bw / 2, zero - bh - 4, write(r[1]), { max: bw * 1.4 });
  });
  return svg(w, h, s + ref[0] + labels + ref[1]);
}
function hbar(o: any) {
  var w = o.w, h = o.h, rows = SAMPLE.regions, st = Y.among(o.st, regions()), write = writer(st, 'money'), off = st.labels === 'off',
    line = st.line ? st.line.value : 0;
  var title = st.axis ? wrap(st.axis, w - 12, 10) : [], pad = { t: st.line ? 20 : 6, r: off ? 10 : 56, b: 6 + title.length * 14, l: 64 };
  if (!off && Y.counts(st)) pad.r = side(w, 56, rows.map(function (r: any) { return write(r[1]); }), 10);
  var low = Math.min(0, line), max = Math.max(line, Math.max.apply(null, rows.map(function (r: any) { return r[1]; }))) - low;
  var rh = (h - pad.t - pad.b) / rows.length, s = '', values = '', iw = w - pad.l - pad.r, zero = r1(pad.l - iw * low / max);
  rows.forEach(function (r: any, i: any) {
    var bw = (w - pad.l - pad.r) * r[1] / max, y = pad.t + i * rh + rh * 0.2;
    s += text(pad.l - 8, y + rh * 0.42, r[0], { anchor: 'end', size: 11, fill: INK })
      + '<rect x="' + zero + '" y="' + y.toFixed(1) + '" width="' + bw.toFixed(1) + '" height="' + (rh * 0.6).toFixed(1) + '" rx="3" fill="'
        + Y.tint(st, r[0], undefined, o.pal[0]) + '"/>';
    var v = off ? '' : text(zero + bw + 6, y + rh * 0.42, write(r[1]), { size: 10, more: st.line ? HALO : '' });
    if (st.line) values += v; else s += v;                                                         // over the reference line, which is over the bars
  });
  if (st.line) { var x = zero + iw * line / max; s += dashed(x, pad.t - 4, x, h - pad.b) + values + places(w, h, 0)(x, 11, refText(st, write, w - 4)); }
  title.forEach(function (t, k) {
    var half = wide(t, 10) / 2, mid = Math.max(half + 4, Math.min(w - half - 4, pad.l + iw / 2));
    s += text(r1(mid), h - 6 - (title.length - 1 - k) * 13, t, { anchor: 'middle', size: 10 });
  });
  return svg(w, h, s);
}
/** The two series of each chart over time, as its legend names them. */
var SERIES: Dict<string[]> = { stacked: ['In store', 'Online'], share: ['In store', 'Online'], line: ['This year', 'Last year'],
  cumulative: ['This year', 'Last year'], combo: ['Net sales', 'Target'], area: ['Net sales'] };
function series(o: any, mode: string) {
  var w = o.w, h = o.h, rows = SAMPLE.months, share = mode === 'share', sum = [0, 0], names = SERIES[mode], st = Y.among(o.st, names),
    top = st.legend !== 'bottom' && st.legend !== 'off';
  var pad = { t: top ? 22 : st.labels === 'on' ? 16 : 10, r: 10, b: st.legend === 'bottom' ? 40 : 22, l: 46 }, kind = share ? 'pct' : 'money',
    write = writer(st, kind);
  if (share) { rows = rows.map(function (r: any, i: number) { var a = r[1] / (r[1] + r[2]) + 0.012 * i; return [r[0], a, 1 - a]; }); mode = 'stacked'; }
  if (mode === 'cumulative') { rows = rows.map(function (r: any) { sum = [sum[0] + r[1], sum[1] + r[2]]; return [r[0], sum[0], sum[1]]; }); mode = 'line'; }
  var S = scale(st, Math.max.apply(null, rows.map(function (r: any) { return mode === 'stacked' ? r[1] + r[2] : Math.max(r[1], r[2]); })),
    Math.min.apply(null, rows.map(function (r: any) { return Math.min(r[1], r[2]); }))), max = S.max - S.low;
  var s = axesY(w, h, pad, S, kind, st), iw = w - pad.l - pad.r, ih = h - pad.t - pad.b, n = rows.length;
  var X = function (i: number) { return pad.l + (mode === 'stacked' || mode === 'combo' ? (i + 0.5) * iw / n : i * iw / (n - 1)); };
  var at = function (v: any) { return pad.t + ih * (1 - (v - S.low) / max); };
  // The main color is that of the first series; the one it is compared with keeps its own. Only Highlight speaks for both.
  var c0 = Y.tint(st, names[0], undefined, o.pal[0]), c1 = Y.tint({ highlight: st.highlight }, names[1], undefined, o.pal[mode === 'line' ? 6 : 1]);
  if (mode === 'stacked' || mode === 'combo') {
    var bw = iw / n * (st.labels === 'on' ? 0.9 : 0.62);
    rows.forEach(function (r: any, i: any) {
      var x = X(i) - bw / 2;
      s += '<rect x="' + x.toFixed(1) + '" y="' + at(r[1]).toFixed(1) + '" width="' + bw.toFixed(1) + '" height="' + (ih * r[1] / max).toFixed(1)
        + '" fill="' + c0 + '"/>';
      if (mode === 'stacked') s += '<rect x="' + x.toFixed(1) + '" y="' + at(r[1] + r[2]).toFixed(1) + '" width="' + bw.toFixed(1) + '" height="'
        + (ih * r[2] / max).toFixed(1) + '" fill="' + c1 + '"/>';
    });
  }
  var line = function (k: number, c: string, dash?: boolean) {
    return '<path d="' + rows.map(function (r: any, i: any) { return (i ? 'L' : 'M') + X(i).toFixed(1) + ',' + at(r[k]).toFixed(1); }).join('')
      + '" fill="none" stroke="' + c + '" stroke-width="' + (st.highlight === names[k - 1] && st.highlight ? 3 : 2) + '"'
        + (dash ? ' stroke-dasharray="4 3"' : '') + '/>';
  };
  if (mode === 'area') {
    s += '<path d="M' + X(0) + ',' + at(0) + rows.map(function (r: any, i: any) { return 'L' + X(i).toFixed(1) + ',' + at(r[1]).toFixed(1); }).join('')
      + 'L' + X(n - 1) + ',' + at(0) + 'Z" fill="' + c0 + '" fill-opacity=".18"/>' + line(1, c0);
  } else if (mode === 'line') {
    s += st.highlight === names[0] ? line(2, c1, true) + line(1, c0) : line(1, c0) + line(2, c1, true);
  } else if (mode === 'combo') {
    s += line(2, c1);
  }
  var put = places(w, h - pad.b + 2, pad.l), ref = refLine(st, w, pad, st.line ? at(st.line.value) : 0, put, write, 'left'), labels = '';
  // The newest value first: where there is no room for all, that is the one to read.
  if (st.labels === 'on') rows.map(function (r: any, i: number) { return i; }).reverse().forEach(function (i: number) {
    var r = rows[i], inside = function (from: number, v: number, c: string) {
      var t = write(v), fits = wide(t, 9) <= bw - 2;
      return ih * v / max < 13 ? '' : put(X(i), (at(from) + at(from + v)) / 2 + 3.5, t,
        { size: 9, max: iw / n * 2.2, bare: fits, box: !fits, fill: fits && L.contrast(c, '#ffffff') >= 3 ? '#ffffff' : DARK });
    };
    if (mode === 'stacked') labels += inside(0, r[1], c0) + inside(r[1], r[2], c1);
    else if (mode === 'combo') labels += put(X(i), at(r[2]) - 6, write(r[2]), { size: 9, box: true, max: iw / n * 2.2 }) + inside(0, r[1], c0);
    else {                                                                                         // the upper line has its value above, the lower one below
      var up = mode === 'area' || r[1] >= r[2]; labels += put(X(i), at(r[1]) + (up ? -7 : 14), write(r[1]), { max: iw / 3 });
      if (mode === 'line') labels += put(X(i), at(r[2]) + (up ? 14 : -7), write(r[2]), { max: iw / 3 });
    }
  });
  s += ref[0] + labels + ref[1];
  rows.forEach(function (r: any, i: any) {
    if (n <= 12 && (iw / n > 26 || i % 2 === 0)) s += text(X(i), h - pad.b + 16, r[0], { anchor: 'middle', size: 10 });
  });
  var lx = pad.l, ly = top ? 6 : h - 13;
  if (st.legend !== 'off') names.forEach(function (l, i) {
    s += '<rect x="' + lx + '" y="' + ly + '" width="10" height="10" rx="2" fill="' + (i ? c1 : c0) + '"/>' + text(lx + 14, ly + 9, l, { size: 10 });
    lx += 18 + l.length * 6;
  });
  return svg(w, h, s);
}
function donut(o: any) {
  var st = Y.among(o.st, SAMPLE.mix.map(function (m: any) { return m[0]; })),
    names = SAMPLE.mix.map(function (m: any) { return m[0] + ' · ' + whole(st, m[1]); }), off = st.legend === 'off';
  var w = o.w, h = o.h, r = Math.max(20, Math.min(h / 2 - 8, w * 0.28));
  if (st.decimals !== undefined && !off) r = Math.max(20, Math.min(r, (w - widest(names, 11) - 46) / 2));          // «Household · 17.000%» is not cut
  var cx = off ? w / 2 : r + 12, cy = h / 2, a = -Math.PI / 2, s = '',
    fill = function (i: number) { return Y.tint(st, SAMPLE.mix[i][0], undefined, o.pal[i % o.pal.length]); };
  SAMPLE.mix.forEach(function (m: any, i: any) {
    var b = a + m[1] * Math.PI * 2, big = m[1] > 0.5 ? 1 : 0;
    var p = function (ang: number, rr: number) { return (cx + rr * Math.cos(ang)).toFixed(1) + ',' + (cy + rr * Math.sin(ang)).toFixed(1); };
    s += '<path d="M' + p(a, r) + 'A' + r + ',' + r + ' 0 ' + big + ' 1 ' + p(b, r) + 'L' + p(b, r * 0.6) + 'A' + (r * 0.6) + ',' + (r * 0.6) + ' 0 ' + big
      + ' 0 ' + p(a, r * 0.6) + 'Z" fill="' + fill(i) + '"/>';
    a = b;
  });
  var lx = cx + r + 16, legendY = Math.max(14, cy - SAMPLE.mix.length * 9);
  SAMPLE.mix.forEach(function (m: any, i: any) {
    if (lx + 60 > w || off) return;
    s += '<rect x="' + lx + '" y="' + (legendY + i * 18 - 9) + '" width="10" height="10" rx="2" fill="' + fill(i) + '"/>'
      + text(lx + 15, legendY + i * 18, names[i], { size: 11, fill: INK });
  });
  return svg(w, h, s);
}
function waterfall(o: any) {
  var w = o.w, h = o.h, rows = SAMPLE.bridge, st = o.st, pad = { t: st.labels === 'on' ? 18 : 10, r: 10, b: 22, l: 46 }, write = writer(st, 'money'),
    labels = '';
  // A bridge does not start at zero: the drivers are small next to the totals, and a zero baseline
  // would flatten them into slivers. The axis starts a little below the lowest running value.
  var lows: any[] = [], r0 = 0;
  rows.forEach(function (r: any) { r0 = r[2] === 'total' ? r[1] : r0 + r[1]; lows.push(r0); });
  var low = niceMin(Math.min.apply(null, lows) * 0.9), max = niceMax(Math.max.apply(null, lows) * 1.02);
  var s = axesY(w, h, pad, { low: low, max: max, n: 4 }, 'money', st), iw = w - pad.l - pad.r, ih = h - pad.t - pad.b, bw = iw / rows.length, run = 0,
    put = places(w, h - pad.b, pad.l);
  var at = function (v: number) { return pad.t + ih * (1 - (Math.max(v, low) - low) / (max - low)); };
  rows.forEach(function (r: any, i: any) {
    var from, to, c;
    if (r[2] === 'total') { from = 0; to = r[1]; run = r[1]; c = o.pal[0]; }
    else { from = run; to = run + r[1]; run = to; c = r[1] >= 0 ? '#12805c' : '#c2372f'; }
    var y1 = at(Math.max(from, to)), y2 = at(Math.min(from, to));
    if (st.labels === 'on') labels += put(pad.l + i * bw + bw / 2, y1 - 4, (r[2] !== 'total' && r[1] > 0 ? '+' : '') + write(r[1]), { max: bw * 1.4 });
    s += '<rect x="' + (pad.l + i * bw + bw * 0.15).toFixed(1) + '" y="' + y1.toFixed(1) + '" width="' + (bw * 0.7).toFixed(1) + '" height="' + Math.max(1, y2 - y1).toFixed(1) + '" fill="' + c + '"/>'
      + text(pad.l + i * bw + bw / 2, h - 6, r[0], { anchor: 'middle', size: 9 });
  });
  return svg(w, h, s + labels);
}
function table(o: any) {
  var money = writer(o.st, 'money'), pct = writer(o.st, 'pct'), head = ['Region', 'Net sales', 'Margin', 'vs LY'];
  var rows = SAMPLE.table.slice(0, Math.max(1, Math.floor((o.h - 30) / 28)));
  // Long numbers are written smaller instead of being cut at the edge of the card.
  var need = 208 + widest(rows.map(function (r: any) { return money(r[1]); }), 12.5) + widest(rows.map(function (r: any) { return pct(r[2]); }), 12.5);
  return '<table class="dx-table"' + (Y.counts(o.st) && need > o.w ? ' style="font-size:' + r1(Math.max(7, 12.5 * (o.w - 68) / (need - 68))) + 'px"' : '')
    + '><thead><tr>' + head.map(function (x, i) { return '<th' + (i ? ' class="n"' : '') + '>' + x + '</th>'; }).join('') + '</tr></thead><tbody>'
    + rows.map(function (r: any) {
      return '<tr><td>' + esc(r[0]) + '</td><td class="n">' + esc(money(r[1])) + '</td><td class="n">' + pct(r[2]) + '</td>'
        + '<td class="n" style="color:' + (r[3] >= 0 ? '#12805c' : '#c2372f') + '">' + (r[3] >= 0 ? '▲ ' : '▼ ') + pct(Math.abs(r[3])) + '</td></tr>';
    }).join('') + '</tbody></table>';
}
function note(o: any, block: any) {
  var t = (block && block.meta && block.meta.note) || 'Add commentary, definitions or next steps here.';
  return '<div class="dx-note">' + esc(t) + '</div>';
}

/* ── the registry ──────────────────────────────────────────────────────── */
/* ── layout blocks and more chart types (added for the template library) ── */
function header(o: any, block: any) {
  // The sample shows tabs; a header with a title shows those its note names. Real pages: spec.pages (viz/filters.ts).
  var tabs = String((block && block.meta && block.meta.note) || (block && block.title ? '' : 'Overview · Details')).split(/\s*[·|,]\s*/).filter(Boolean);
  return '<div class="dx-hdr"><div class="dx-hdr-t">' + esc((block && block.title) || 'Dashboard title') + '</div>'
    + (tabs.length ? '<div class="dx-tabs">' : '<div hidden>') + tabs.map(function (t, i) { return '<span class="' + (i ? '' : 'on') + '">' + esc(t) + '</span>'; }).join('') + '</div></div>';
}
function filter(o: any, block: any) {
  var label = (block && block.title) || 'Filter';
  return '<div class="dx-filter"><span class="dx-fl">' + esc(label) + '</span><span class="dx-fv">All <b>▾</b></span></div>';
}
/** Single rows, as a sample: order, store, product, amount. */
function detail(o: any) {
  var rows: string[][] = [['A-10482', 'Harbor Road', 'Green tea 500 ml', '4.80'], ['A-10481', 'Mill Lane', 'Oat bread', '3.20'], ['A-10480', 'Station Square', 'Olive oil 1 L', '11.50'], ['A-10479', 'Harbor Road', 'Apples 1 kg', '2.90'],
    ['A-10478', 'Mill Lane', 'Ground coffee', '7.40'], ['A-10477', 'Old Market', 'Rice 2 kg', '5.60'], ['A-10476', 'Station Square', 'Dark chocolate', '2.10'], ['A-10475', 'Old Market', 'Yoghurt 4 pack', '3.70']];
  var tall = o.h >= 200;      // a card of the library has room for the rows only
  return (tall ? '<div class="dx-filter" style="margin-bottom:6px"><span class="dx-fl">Order no.</span><span class="dx-fv">starts with A-10</span></div>' : '') + '<table class="dx-table"><thead><tr><th>Order no.</th><th>Store</th><th>Product</th><th class="n">Amount</th></tr></thead><tbody>'
    + rows.slice(0, Math.max(1, Math.floor((o.h - (tall ? 90 : 30)) / 28))).map(function (r) { return '<tr>' + r.map(function (x, i) { return '<td' + (i === 3 ? ' class="n"' : '') + '>' + esc(x) + '</td>'; }).join('') + '</tr>'; }).join('') + '</tbody></table>';
}
function variance(o: any) {
  var w = o.w, h = o.h, rows: [string, number][] = [['East', 85e3], ['West', 79e3], ['North', 57e3], ['Central', -12e3], ['South', -78e3]],
    write = writer(o.st, 'money'), off = o.st.labels === 'off', values = rows.map(function (r) { return (r[1] > 0 ? '+' : '') + write(r[1]); });
  var pad = { l: 64, r: off ? 10 : Y.counts(o.st) ? side(w, 60, values, 14) : 60 }, rh = (h - 8) / rows.length, iw = w - pad.l - pad.r,
    zero = pad.l + iw * 78 / 163, s = '';
  rows.forEach(function (r, i) {
    var y = 4 + i * rh, bw = iw * Math.abs(r[1]) / 163e3;
    s += text(pad.l - 8, y + rh * 0.6, r[0], { anchor: 'end', size: 11, fill: INK }) + '<rect x="' + (r[1] < 0 ? zero - bw : zero).toFixed(1) + '" y="' + (y + rh * 0.24).toFixed(1) + '" width="' + bw.toFixed(1) + '" height="' + (rh * 0.52).toFixed(1) + '" rx="3" fill="' + (r[1] < 0 ? '#c2372f' : '#12805c') + '"/>'
      + (off ? '' : text(w - 4, y + rh * 0.6, values[i], { anchor: 'end', size: 10 }));
  });
  return svg(w, h, s + '<line x1="' + zero.toFixed(1) + '" x2="' + zero.toFixed(1) + '" y1="4" y2="' + (h - 4) + '" stroke="' + INK + '" stroke-width="1.5"/>');
}
function gauge(o: any) {
  var w = o.w, h = o.h, r = Math.max(24, Math.min(w / 2 - 12, h - 34)), cx = w / 2, cy = Math.min(h - 18, r + 14), v = 0.72, t = 0.8;
  var pt = function (f: number, rr: number) { var a = Math.PI * (1 - f); return (cx + rr * Math.cos(a)).toFixed(1) + ',' + (cy - rr * Math.sin(a)).toFixed(1); };
  var arc = function (f0: number, f1: number, c: string) { return '<path d="M' + pt(f0, r) + 'A' + r + ',' + r + ' 0 0 1 ' + pt(f1, r) + '" fill="none" stroke="' + c + '" stroke-width="' + Math.max(8, r * 0.22).toFixed(0) + '"/>'; };
  return svg(w, h, arc(0, 1, '#e6e9f2') + arc(0, v, Y.tint(o.st, '', undefined, o.pal[0]))
    + '<line x1="' + pt(t, r * 0.62).split(',')[0] + '" y1="' + pt(t, r * 0.62).split(',')[1] + '" x2="' + pt(t, r * 1.18).split(',')[0] + '" y2="' + pt(t, r * 1.18).split(',')[1] + '" stroke="' + o.pal[1] + '" stroke-width="2.5"/>'
    + text(cx, cy - 4, whole(o.st, v), { anchor: 'middle', size: Math.max(16, r * 0.38), fill: INK, weight: 700 })
    + text(cx, cy + 14, 'target ' + whole(o.st, t), { anchor: 'middle', size: 11 }));
}
var STAGES: [string, number][] = [['Visits', 48200], ['Product views', 21900], ['Add to cart', 6400], ['Checkout', 3100], ['Orders', 2240]];
function funnel(o: any) {
  var w = o.w, h = o.h, st = Y.among(o.st, STAGES.map(function (x) { return x[0]; }));
  var values = STAGES.map(function (x, i) { return i ? whole(st, x[1] / STAGES[i - 1][1]) : writer(st)(x[1]); });
  var rh = (h - 8) / STAGES.length, s = '', lw = Math.min(110, w * 0.32), right = Y.counts(st) ? side(w, 60, values, 14) : 60;
  STAGES.forEach(function (x, i) {
    var bw = (w - lw - right) * x[1] / STAGES[0][1], y = 4 + i * rh, cx = lw + (w - lw - right) / 2;
    s += text(lw - 8, y + rh * 0.58, x[0], { anchor: 'end', size: 11, fill: INK })
      + '<rect x="' + (cx - bw / 2).toFixed(1) + '" y="' + (y + rh * 0.12).toFixed(1) + '" width="' + bw.toFixed(1) + '" height="' + (rh * 0.76).toFixed(1)
        + '" rx="3" fill="' + Y.tint(st, x[0], undefined, o.pal[0]) + '" fill-opacity="' + (1 - i * 0.13).toFixed(2) + '"/>'
      + text(w - 6, y + rh * 0.58, values[i], { anchor: 'end', size: 10 });
  });
  return svg(w, h, s);
}
function bullet(o: any) {
  var w = o.w, h = o.h, rows: [string, number][] = [['North', 0.94], ['South', 1.08], ['East', 0.81], ['West', 1.02], ['Central', 0.73]];
  var values = rows.map(function (r) { return whole(o.st, r[1]); }), color = Y.tint(o.st, '', undefined, o.pal[0]);
  var pad = { l: 64, r: o.st.decimals ? side(w, 44, values, 12) : 44 }, rh = (h - 8) / rows.length, s = '', iw = w - pad.l - pad.r, max = 1.2;
  rows.forEach(function (r, i) {
    var y = 4 + i * rh;
    s += text(pad.l - 8, y + rh * 0.6, r[0], { anchor: 'end', size: 11, fill: INK })
      + '<rect x="' + pad.l + '" y="' + (y + rh * 0.2).toFixed(1) + '" width="' + iw.toFixed(1) + '" height="' + (rh * 0.6).toFixed(1) + '" fill="#eef0f6"/>'
      + '<rect x="' + pad.l + '" y="' + (y + rh * 0.32).toFixed(1) + '" width="' + (iw * Math.min(r[1], max) / max).toFixed(1) + '" height="'
        + (rh * 0.36).toFixed(1) + '" fill="' + (r[1] >= 1 ? '#12805c' : color) + '"/>'
      + '<line x1="' + (pad.l + iw / max).toFixed(1) + '" x2="' + (pad.l + iw / max).toFixed(1) + '" y1="' + (y + rh * 0.14).toFixed(1) + '" y2="' + (y + rh * 0.86).toFixed(1) + '" stroke="' + INK + '" stroke-width="2"/>'
      + text(w - 4, y + rh * 0.6, values[i], { anchor: 'end', size: 10 });
  });
  return svg(w, h, s);
}
/** The scale goes from a pale to the full main color. Who says how the numbers are written wants to see them, so then they stand in the
 *  cells too; with values in the cells it shows as many months as can be read. */
function heatmap(o: any) {
  var st = o.st, write = writer(st, 'money'), color = Y.tint(st, '', undefined, o.pal[0]), on = st.labels === 'on' || (st.labels !== 'off' && Y.counts(st));
  var level = function (i: number, j: number) { return 0.5 + 0.45 * Math.sin(i * 1.3 + j * 0.7); },
    value = function (i: number, j: number) { return on ? write(Math.round(level(i, j) * 96e2)) : ''; };
  var rows = regions(), cell = 34;
  if (on) rows.forEach(function (r, i) { MONTHS.forEach(function (m, j) { cell = Math.max(cell, Math.ceil(wide(value(i, j), 10)) + 6); }); });
  var cols = MONTHS.slice(0, Math.max(on ? 1 : 3, Math.min(12, Math.floor((o.w - 70) / cell))));
  var look = function (i: number, j: number) {
    var a = (0.12 + level(i, j) * 0.78).toFixed(2);
    return 'background:rgba(' + rgb(color).join(',') + ',' + a + ')'
      + (on ? ';text-align:center;font-size:10px;white-space:nowrap;color:' + (L.contrast(pale(color, +a), '#ffffff') >= 4 ? '#ffffff' : INK) : '');
  };
  return '<table class="dx-heat"><thead><tr><th></th>' + cols.map(function (c) { return '<th>' + c + '</th>'; }).join('') + '</tr></thead><tbody>'
    + rows.map(function (r, i) { return '<tr><td>' + r + '</td>'
      + cols.map(function (c, j) { return '<td style="' + look(i, j) + '">' + esc(value(i, j)) + '</td>'; }).join('') + '</tr>'; }).join('')
    + '</tbody></table>';
}
function scatter(o: any) {
  var w = o.w, h = o.h, st = o.st, pad = { t: 10, r: 10, b: 22, l: 46 }, pts: number[][] = [], i, color = Y.tint(st, '', undefined, o.pal[0]);
  for (i = 0; i < 28; i++) { var px = (i * 37 % 100) / 100; pts.push([px, Math.min(0.95, 0.15 + px * 0.6 + ((i * 53) % 30 - 15) / 100)]); }
  var ys = pts.map(function (p) { return p[1] * 400e3; }), S = scale(st, st.from ? Math.max.apply(null, ys) : 400e3, Math.min.apply(null, ys)),
    s = axesY(w, h, pad, S, 'money', st), iw = w - pad.l - pad.r, ih = h - pad.t - pad.b,
    at = function (v: number) { return pad.t + ih * (1 - (v - S.low) / (S.max - S.low)); };
  pts.forEach(function (p) {
    s += '<circle cx="' + (pad.l + p[0] * iw).toFixed(1) + '" cy="' + at(p[1] * 400e3).toFixed(1) + '" r="4" fill="' + color + '" fill-opacity=".75"/>';
  });
  return svg(w, h, s + refLine(st, w, pad, st.line ? at(st.line.value) : 0, places(w, h, pad.l), writer(st, 'money'), 'left').join('')
    + text(pad.l + iw / 2, h - 6, 'Sales →', { anchor: 'middle', size: 10 }));
}
var PRODUCTS: [string, number][] = [['Organic oat milk', 48.2e3], ['Sourdough loaf', 41.7e3], ['Free-range eggs', 37.9e3], ['Cold brew coffee', 31.4e3],
  ['Greek yogurt', 28.8e3], ['Avocado 4-pack', 24.1e3], ['Sparkling water', 19.6e3], ['Granola', 15.2e3]];
function rank(o: any) {
  var rows = PRODUCTS.slice(0, Math.max(3, Math.floor((o.h - 4) / 30))), st = Y.among(o.st, rows.map(function (r) { return r[0]; })),
    write = writer(st, 'money');
  return '<ol class="dx-rank">' + rows.map(function (r) {
    var c = Y.tint(st, r[0], undefined, o.own ? o.pal[0] : '');                                      // '' = the color of builder.css
    return '<li><span class="nm">' + esc(r[0]) + '</span><span class="br"><i style="width:' + Math.round(r[1] / rows[0][1] * 100) + '%'
      + (c && ';background:' + c) + '"></i></span><span class="v">' + esc(write(r[1])) + '</span></li>';
  }).join('') + '</ol>';
}

/** What draw.ts needs to write the numbers of a chart this way: a format of its own. Counts beside the metric (how many orders) stay as they are. */
function format(F: Dict, st: Dict): Dict {
  if (!Y.counts(st)) return F;
  return Object.assign({}, F, {
    numbers: function (m: any, values: any, mode: any) {
      return m && m.id ? function (v: any) { return Y.number(st, v, m.format, mode === 'tick'); } : F.numbers(m, values, mode);
    },
    longest: function (m: any, values: any) { return widest(values.map(function (v: any) { return Y.number(st, v, m.format); }), 12.6); },
    change: function (m: any, a: any, b: any) {
      var c = F.change(m, a, b); if (!c || st.decimals === undefined) return c;
      return Object.assign({}, c, { text: Math.abs(c.d).toFixed(st.decimals) + (/ pt$/.test(c.text) ? ' pt' : '%') });
    },
  });
}
/** The names a chart of parts can highlight: those of its largest groups. */
function groups(v: any): string[] { return v.items.filter(function (x: any) { return !x.other; }).map(function (x: any) { return String(x.k); }); }
/** Px a drawing with its values beside the marks needs when the longest takes n px. A narrower card shows it smaller, down to half. */
var ROOM: Dict<(n: number) => number> = { slope: function (n) { return (n + 50) / 0.36; }, butterfly: function (n) { return 2 * n + 160; },
  multiples: function (n) { return 2 * n + 180; }, tree: function (n) { return 3.5 * n + 200; } };
/** All values of a drawing: of its items, their parts and the time before, or of its series. */
function amounts(v: any): number[] {
  var out: number[] = v.total ? [v.total] : [];
  var walk = function (l: any[]) { l.forEach(function (x) { out.push(x.v || 0, x.b || 0, x.w || 0); walk(x.kids || []); }); };
  walk(v.items || []); (v.series || []).forEach(function (s: any) { out = out.concat(s.values); }); return out;
}
/** Px a table of draw.ts needs: the widest cell of every column. A cell without text holds a small line. */
function tableWidth(html: string) {
  var cols: number[] = [];
  html.split('<tr>').forEach(function (tr) {
    tr.split(/<t[hd]\b/).slice(1).forEach(function (c, i) { cols[i] = Math.max(cols[i] || 0, /<svg/.test(c) ? 72 : wide(('<' + c).replace(/<[^>]*>/g, ''), 12.5)); });
  });
  return cols.reduce(function (n, x) { return n + x + 17; }, 0);
}
/** A chart of page-kit/draw.ts with the sample rows of the library. */
function kit(id: string) {
  return function (o: any) {
    var x = LIB.sample(id), v: Dict = x.v, k = Math.min(1, o.w / 340, o.h / 210), draw = D.DRAW[x.v.chart], css: string[] = [], st: Dict = o.st;
    if (o.own) css.push('--brand:' + o.pal[0] + ';--brand-2:' + pale(o.pal[0], 0.6) + o.pal.slice(0, 5).map(function (c: string, i: number) { return ';--c' + (i + 1) + ':' + c; }).join(''));
    if (Object.keys(st).length) {                                                                   // on copies: the sample belongs to everybody
      if (st.highlight !== undefined) st = Y.among(st, groups(v));
      v = Object.assign({}, v, { X: Object.assign({}, v.X, { format: format(v.X.format, st) }) });
      if (st.labels === 'off') v.X.share = function () { return ''; };
      else if (st.decimals !== undefined && v.chart !== 'pareto') v.X.share = function (n: number) { return Y.number(st, n, 'pct'); };
      if (st.highlight !== undefined) v.items = v.items.map(function (g: any) {
        return String(g.k) === st.highlight ? g : Object.assign({}, g, { colour: Y.GREY });
      });
      if (st.color) { var c = Y.tint(st, '', undefined, ''); css.push('--brand:' + c + ';--brand-2:' + pale(c, 0.6)); }
    }
    if (ROOM[v.chart] && Y.counts(st)) k = Math.min(k, Math.max(0.5, o.w / ROOM[v.chart](v.X.format.longest(v.metric, amounts(v)))));
    if (v.chart === 'sparktable' && Y.counts(st)) k = Math.min(k, o.w / tableWidth(draw(v, 340, 210).html));
    var html = draw(v, Math.floor(o.w / k), Math.floor(o.h / k)).html;
    // In a small card the whole chart gets smaller, so that it stays readable as a shape.
    if (k < 1) css.unshift('zoom:' + k.toFixed(3) + ';width:' + Math.floor(o.w / k) + 'px;height:' + Math.floor(o.h / k) + 'px');
    if (v.chart === 'calendar' && Y.counts(st)) html = html.replace('<svg ', '<svg style="overflow:visible" ');          // its key may be longer than its weeks
    // The total stands in the hole of the rings, which is 34% of them. The share of a Pareto chart has a narrow column and stays whole.
    if (v.chart === 'sunburst' && Y.counts(st)) html = html.replace(/(<svg width=")(\d+)([^]*?class="big")>([^<]*)/,
      function (all, a, size, b, t) { return a + size + b + ' style="font-size:' + r1(Math.max(7, Math.min(20, (size / 2 - 2) * 0.62 / wide(t, 1.05))))
      + 'px">' + t; });
    return '<div class="dxk"' + (css.length ? ' style="' + css.join(';') + '"' : '') + '>' + html + '</div>';
  };
}
/** Drawn here: { chart: [renderer, width of 12, height, shape] }. The others have the size of the library. */
var S1 = { dims: [1, 1], metrics: [1, 1], time: false }, OWN: Dict = {
  kpi: [kpi, 3, 160, { dims: [0, 1], metrics: [1, 1], time: false }], gauge: [gauge, 3, 200, { dims: [0, 0], metrics: [1, 2], time: false }],
  bar: [bar, 6, 280, S1], hbar: [hbar, 6, 280, S1], bullet: [bullet, 6, 300, { dims: [1, 1], metrics: [2, 2], time: false }],
  line: [function (o: any) { return series(o, 'line'); }, 6, 280, { dims: [1, 2], metrics: [1, 3], time: true }], area: [function (o: any) { return series(o, 'area'); }, 6, 280, { dims: [1, 1], metrics: [1, 1], time: true }],
  stacked: [function (o: any) { return series(o, 'stacked'); }, 6, 280, { dims: [2, 2], metrics: [1, 1], time: true }], combo: [function (o: any) { return series(o, 'combo'); }, 6, 280, { dims: [1, 1], metrics: [2, 2], time: true }],
  share: [function (o: any) { return series(o, 'share'); }, 8, 340, { dims: [2, 2], metrics: [1, 1], time: true }], cumulative: [function (o: any) { return series(o, 'cumulative'); }, 8, 340, { dims: [1, 1], metrics: [1, 1], time: true }], variance: [variance, 6, 340, S1],
  donut: [donut, 4, 240, S1], waterfall: [waterfall, 6, 280, S1], funnel: [funnel, 5, 320, S1], scatter: [scatter, 6, 300, { dims: [1, 1], metrics: [2, 2], time: false }], heatmap: [heatmap, 6, 260, { dims: [2, 2], metrics: [1, 1], time: false }],
  rank: [rank, 4, 300, S1], table: [table, 6, 240, { dims: [1, 3], metrics: [1, 8], time: false }],
};
var TYPES: any[] = [];
LIB.ENTRIES.forEach(function (e) {
  var id = e.block.chart, o = OWN[id], b = LIB.planned(e.block), n = b.by.length + (b.split ? 1 : 0), m = b.metrics.length;
  if (LIB.ofChart(id) !== e) return;                  // «Several lines» is a use of the chart line: one card per chart here
  TYPES.push({ id: id, label: e.name, group: e.group, useWhen: e.use, avoidWhen: e.avoid, render: o ? o[0] : kit(e.id), size: o ? { w: o[1], h: o[2] } : { w: LIB.SIZE[id][0], h: LIB.SIZE[id][1] }, shape: o ? o[3] : { dims: [n, n], metrics: [m, m], time: b.by[0] === b.time } });
});
TYPES.push(
  { id: 'note', label: 'Text note', group: 'Layout', render: note, size: { w: 12, h: 120 },
    useWhen: 'Commentary, definitions or next steps next to the charts.',
    avoidWhen: 'Numbers that should be a chart or a table.',
    shape: { dims: [0, 0], metrics: [0, 0], time: false } },
  { id: 'header', label: 'Page header', group: 'Layout', render: header, size: { w: 12, h: 120 },
    useWhen: 'Dashboard title with page tabs. Enter the tab names in the note, separated by "·".',
    avoidWhen: 'More than one per dashboard.',
    shape: { dims: [0, 0], metrics: [0, 0], time: false } },
  { id: 'filter', label: 'Filter', group: 'Layout', render: filter, size: { w: 3, h: 80 },
    useWhen: 'A slicer that limits the page by date range, region or category.',
    avoidWhen: 'For a fixed filter, state it in the chart notes.',
    shape: { dims: [1, 1], metrics: [0, 0], time: false } },
  { id: 'detail', label: 'Detail table', group: 'Layout', render: detail, size: { w: 12, h: 400 },
    useWhen: 'Single rows of a large table, such as orders. Rows stay in the source, which is asked when a reader filters.',
    avoidWhen: 'Totals or a ranking: use a table chart, which is faster and works in e-mails and downloads.',
    shape: { dims: [1, 40], metrics: [0, 0], time: false } });
var BY_ID: Dict = {};
TYPES.forEach(function (t) { BY_ID[t.id] = t; });

/** On a card of another color (the look of a theme) the words, lines and edges take theirs from the page. What stands on a mark keeps its own:
 *  it is written '#ffffff' or DARK, which this leaves alone. */
var THEIRS: [RegExp, string][] = [[/(fill|stroke)="#16123F"/g, '$1="var(--dx-ink,#16123F)"'], [/(fill|stroke)="#7a849c"/g, '$1="var(--dx-muted,#7a849c)"'], [/(fill|stroke)="#e6e9f1"/g, '$1="var(--dx-grid,#e6e9f1)"'], [/(fill|stroke)="#fff"/g, '$1="var(--dx-card,#fff)"'],
  [/(="|color:)#12805c/g, '$1var(--dx-good,#12805c)'], [/(="|color:)#c2372f/g, '$1var(--dx-bad,#c2372f)']];
function onCard(html: string) { THEIRS.forEach(function (x) { html = html.replace(x[0], x[1]); }); return html; }
/** Chart body for one block of a dashboard spec, at w×h pixels. skin: the theme of the dashboard (viz/style.ts), null without one. Larger
 *  text is a drawing for fewer pixels, shown larger: so everything in it keeps its room, and nothing is measured twice. */
function renderBlock(block: any, w: any, h: any, skin?: any) {
  var t = BY_ID[block.chart], k = skin ? skin.size : 1, own = !!(skin && skin.colors);
  if (!t) return '<div class="dx-note">Unknown chart type "' + esc(block.chart) + '"</div>';
  var o = { w: Math.max(60, Math.floor(w / k)), h: Math.max(40, Math.floor(h / k)), st: Y.use(block.style, block.chart), own: own,
    pal: own ? skin.colors.slice(0, 6).concat(COLORS[6]) : COLORS }, html = t.render(o, block);
  if (skin && skin.ground) html = onCard(html);
  return k === 1 ? html : '<div class="dx-z" style="zoom:' + k + ';width:' + o.w + 'px;height:' + o.h + 'px">' + html + '</div>';
}
/** The values a person can highlight in the sample of a chart; none where the type has no Highlight. */
function values(chart: string): string[] {
  if (!Y.can(chart).highlight) return [];
  if (SERIES[chart]) return SERIES[chart].slice();
  if (chart === 'donut' || chart === 'rank' || chart === 'funnel') return (chart === 'donut' ? SAMPLE.mix : chart === 'rank' ? PRODUCTS
    : STAGES).map(function (r: any) { return r[0]; });
  return chart === 'treemap' || chart === 'sunburst' ? groups(LIB.sample(LIB.ofChart(chart).id).v) : regions();
}
/** Plain-language summary of what a block shows — for the ⓘ tooltip and the metric sheet. */
function describe(block: any) {
  var m = block.meta || {}, p: any[] = [];
  if (m.metric) p.push(m.metric);
  if (m.by) p.push('by ' + m.by);
  if (m.filter) p.push('filter: ' + m.filter);
  if (m.format) p.push('format: ' + m.format);
  if (m.note && block.chart !== 'note') p.push(m.note);
  return p.join(' · ');
}
/** Registry without the render functions — safe to send as JSON (MCP, API). */
function catalog() {
  return TYPES.map(function (t) {
    return { id: t.id, label: t.label, group: t.group, useWhen: t.useWhen, avoidWhen: t.avoidWhen, shape: t.shape, size: t.size };
  });
}

export = { VERSION: '1.0.0', TYPES: TYPES, byId: BY_ID, renderBlock: renderBlock, values: values, describe: describe, catalog: catalog, fmt: fmt, esc: esc };
