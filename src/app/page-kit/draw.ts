/* page-kit/draw.ts — drawings of the one set of charts of Dixi that are made of numbers alone: DRAW[chart](v, w, h) → { html, hover, … }.
 * charts.ts puts them into the page next to the charts it draws itself, the Dashboard Builder and the Chart gallery show
 * them with sample rows, so a chart looks the same in all three.
 *
 *   v = what DixiRows.build returned, with v.X = { format, axis, metrics, block, title } · w, h = the real size in px
 *   → { html, hover(x, y, e) → text of the tooltip, off() when it leaves, open(value) → true: draw again, cut: the axis does not start at zero,
 *       turn: [angle, height] of a drawing with three axes, which the reader turns (v.X.view.turn holds the next one) }
 *
 * The rules of the set: colours are the variables of page.css and nothing else (--brand for one series, --c1 … --c5 for items,
 * --ly for what it is compared with, --good and --bad only for good and bad); 2 px lines, bars of at most 24 px with 4 px at the end, 2 px
 * of card between areas that touch; text of 12 px in the colours of text, never cut off by its own mark; one scale per chart; drawn
 * at the real size and drawn again when that changes.
 *
 * Pure: the same input gives the same text. Browser: window.DixiDraw. Node: require('./page-kit/draw.js'). */
import type { Dict } from '../types/core.js';

interface Drawn { html: string; hover?: (x: number, y: number, e: any) => string; off?: (el: any) => void; open?: (value: string) => boolean; cut?: boolean; turn?: [number, number] }

/* ── what every drawing needs ──────────────────────────────────────────── */
var esc = function (s: any) { return String(s === null || s === undefined ? '' : s).replace(/[&<>"']/g, function (c) { return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' } as Dict)[c]; }); };
var r1 = function (n: number) { return Math.round(n * 10) / 10; };
var svg = function (w: any, h: any, body: string, label: any) { return '<svg width="' + w + '" height="' + h + '" viewBox="0 0 ' + w + ' ' + h + '" role="img" aria-label="' + esc(label) + '">' + body + '</svg>'; };
var colour = function (n: any) { return typeof n === 'string' ? n : n ? 'var(--c' + n + ')' : 'var(--other)'; };
var wide = function (s: any) { return String(s).length * 6.7; };                         // px of a 12 px label, a little generous
var cut = function (s: any, px: number) { var n = Math.floor(px / 6.7); s = String(s); return s.length <= n ? s : s.slice(0, Math.max(1, n - 1)) + '…'; };
var info = function (m: any) { return m ? '<span data-dixi-info="' + esc(m.id) + '"></span>' : ''; };
var label = function (v: any, k: any, grain?: any) { return k === '(empty)' ? v.X.format.word('(empty)') : grain ? v.X.format.date(k, grain) : k; };
/** «▲ 6.2% vs Dec 2025» */
function delta(v: any, a: any, b: any, against?: any) {
  var F = v.X.format, c = F.change(v.metric, a, b);
  if (!c) return '<span class="flat">' + esc(F.word('no comparison')) + '</span>';
  return '<span class="' + (c.good === null ? 'flat' : c.good ? 'up' : 'dn') + '">' + c.arrow + ' ' + c.text + '</span>' + (against ? ' <span class="flat">' + esc(F.word('vs') + ' ' + against) + '</span>' : '');
}
var line = function (key: string, name: any, value: any) { return '<br>' + (key ? '<i style="background:' + key + '"></i>' : '') + '<b>' + esc(value) + '</b> <span class="m">' + esc(name) + '</span>'; };
/** X.share: the Dashboard Builder writes shares its own way, or none; a report never sets it. */
var share = function (v: any, x: number | null) { return v.X.share && x !== null ? v.X.share(x) : x === null || !isFinite(x) ? '—' : Math.abs(x) >= 0.0995 ? Math.round(x * 100) + '%' : v.X.format.numbers({ format: 'pct' }, [x])(x); };
/** A column or bar: 4 px round where the value ends, square where it starts. */
function column(x: number, y: number, w: number, h: number, round: boolean, fill: string, soft: boolean) {
  var r = round ? Math.min(4, w / 2, h) : 0;
  return '<path d="M' + r1(x) + ' ' + r1(y + h) + 'V' + r1(y + r) + (r ? 'Q' + r1(x) + ' ' + r1(y) + ' ' + r1(x + r) + ' ' + r1(y) : '') + 'H' + r1(x + w - r) + (r ? 'Q' + r1(x + w) + ' ' + r1(y) + ' ' + r1(x + w) + ' ' + r1(y + r) : '') + 'V' + r1(y + h) + 'Z" fill="' + fill + '"' + (soft ? ' opacity=".5"' : '') + '/>';
}
function spark(s: any, w: number, h: number) {
  var ok = s.map(function (p: any) { return p.v; }).filter(function (x: any) { return x !== null; }), lo = Math.min.apply(null, ok), hi = Math.max.apply(null, ok), n = s.length;
  if (!ok.length) return '';
  var X = function (i: any) { return r1(n > 1 ? 3 + i * (w - 6) / (n - 1) : w / 2); }, Y = function (x: any) { return r1(hi === lo ? h / 2 : 4 + (h - 8) * (1 - (x - lo) / (hi - lo))); }, last = s[n - 1];
  return svg(w, h, '<path d="' + s.map(function (p: any, i: any) { return p.v === null ? '' : (i && s[i - 1].v !== null ? 'L' : 'M') + X(i) + ' ' + Y(p.v); }).join('') + '" fill="none" stroke="var(--brand)" stroke-width="2" stroke-linejoin="round"/>'
    + (last.v === null ? '' : '<circle cx="' + X(n - 1) + '" cy="' + Y(last.v) + '" r="3" fill="var(--brand)"/>'), '');
}

var txt = function (x: number, y: number, s: any, o?: Dict) { return '<text x="' + r1(x) + '" y="' + r1(y) + '"' + (o && o.a ? ' text-anchor="' + o.a + '"' : '') + (o && o.c ? ' class="' + o.c + '"' : '') + (o && o.s ? ' style="' + o.s + '"' : '') + '>' + esc(s) + '</text>'; };
var rule = function (x1: number, y1: number, x2: number, y2: number, c?: string, more?: string) { return '<line x1="' + r1(x1) + '" y1="' + r1(y1) + '" x2="' + r1(x2) + '" y2="' + r1(y2) + '" stroke="' + (c || 'var(--grid)') + '"' + (more || '') + '/>'; };
var rect = function (x: number, y: number, w: number, h: number, fill: string, more?: string) { return '<rect x="' + r1(x) + '" y="' + r1(y) + '" width="' + r1(Math.max(0, w)) + '" height="' + r1(Math.max(0, h)) + '" fill="' + fill + '"' + (more || '') + '/>'; };
var dot = function (x: number, y: number, r: number, fill: string, more?: string) { return '<circle cx="' + r1(x) + '" cy="' + r1(y) + '" r="' + r1(r) + '" fill="' + fill + '" stroke="var(--card)" stroke-width="2"' + (more || '') + '/>'; };
var REF = ' stroke-width="1.5" stroke-dasharray="6 4"';                  // a reference line: a median, a target, today
var legend = function (it: [string, string, string?][]) { return '<div class="legend">' + it.map(function (x) { return '<span><i class="' + (x[2] === undefined ? 'sq' : x[2]) + '" style="background:' + x[0] + '"></i>' + esc(x[1]) + '</span>'; }).join('') + '</div>'; };
/** Height of a legend of these names on a card this wide: draw.ts cannot measure the page. */
var legendH = function (names: string[], w: number) { var x = 0, rows = 1; names.forEach(function (n) { var u = wide(n) + 30; if (x && x + u > w) { rows++; x = 0; } x += u; }); return rows * 24 + 4; };
/** The legend over a drawing and its height. The panels of a facet share one: it goes to X.bare instead, and takes no room here. */
var head = function (v: any, w: number, it: [string, string, string?][]): [string, number] { if (v.X.bare) { v.X.bare(it); return ['', 0]; } return [legend(it), legendH(it.map(function (x) { return x[1]; }), w)]; };
/** The tooltip of the mark under the pointer: marks carry data-i, the texts stand in a list. */
var tips = function (list: string[]) { return function (x: number, y: number, e: any) { var t = e.target.closest && e.target.closest('[data-i]'); return t ? list[+t.dataset.i] || '' : ''; }; };
var most = function (a: number[]) { return a.length ? Math.max.apply(null, a) : 0; };
var dimmed = function (v: any, k: any) { var p = v.pick && v.pick[v.X.block.by[0]]; return p !== undefined && k !== p ? ' opacity=".35"' : ''; };
var pickable = function (x: any) { return x.other ? '' : ' data-pick="' + esc(x.k) + '"'; };
/** Rows with a name on the left and one scale below: dumbbell, box plot. Returns the frame and the scale. */
function rowsFrame(v: any, names: string[], vals: any[], w: number, h: number, right: number) {
  var F = v.X.format, n = names.length, L = Math.min(w * 0.36, most(names.map(wide)) + 12), B = 24, iw = Math.max(60, w - L - right), rh = Math.max(24, Math.min(54, (h - B - 4) / n)), H = Math.max(h, rh * n + B + 4), top = 2, foot = top + rh * n;
  var A = v.X.axis(vals, iw < 260 ? 3 : 5, true, v.metric), fmt = F.numbers(v.metric, A.ticks, 'tick'), X = function (t: number) { return L + iw * (t - A.from) / (A.to - A.from); }, g = '';
  A.ticks.forEach(function (t: number, i: number) { g += rule(X(t), top, X(t), foot, t === 0 ? 'var(--line)' : '') + txt(X(t), foot + 17, fmt(t), { a: i === A.ticks.length - 1 && X(t) + wide(fmt(t)) / 2 > w ? 'end' : 'middle' }); });
  names.forEach(function (s, i) { g += txt(0, top + rh * (i + 0.5) + 4, cut(s, L - 10), { c: 'lab' }); });
  return { A: A, X: X, Y: function (i: number) { return top + rh * (i + 0.5); }, L: L, rh: rh, H: Math.min(H, foot + B), g: g, foot: foot };
}

/* ── compare ───────────────────────────────────────────────────────────── */
/** Two dots per item, the line between them is the change. */
function dumbbell(v: any, w: number, h: number): Drawn {
  var F = v.X.format, it = v.items, names = it.map(function (x: any) { return x.other ? x.k : label(v, x.k, v.dates); }), all: any[] = []; it.forEach(function (x: any) { all.push(x.v, x.b); });
  var top = head(v, w, [['var(--brand)', v.text.now || v.metric.name], ['var(--ly)', v.text.before]]), leg = top[0], lh = top[1], R = rowsFrame(v, names, all, w, h - lh, 74), full = F.numbers(v.metric, all, 'full'), g = R.g;
  it.forEach(function (x: any, i: number) {
    var y = R.Y(i), c = F.change(v.metric, x.v, x.b);
    g += '<g data-i="' + i + '"' + pickable(x) + dimmed(v, x.k) + '>' + rect(0, y - R.rh / 2, w, R.rh, 'transparent');
    if (x.v !== null && x.b !== null) g += '<path d="M' + r1(R.X(x.b)) + ' ' + r1(y) + 'H' + r1(R.X(x.v)) + '" stroke="var(--ly)" stroke-opacity=".4" stroke-width="5" stroke-linecap="round"/>';
    if (x.b !== null) g += dot(R.X(x.b), y, 6, 'var(--ly)');
    if (x.v !== null) g += dot(R.X(x.v), y, 6, 'var(--brand)');
    g += '<text x="' + w + '" y="' + r1(y + 4) + '" text-anchor="end" style="fill:' + (c && c.good !== null ? c.good ? 'var(--good)' : 'var(--bad)' : 'var(--t2)') + '">' + esc(c ? c.arrow + ' ' + c.text : '—') + '</text></g>';
  });
  return { html: leg + svg(w, R.H, g, v.X.title), cut: R.A.cut, hover: tips(it.map(function (x: any, i: number) {
    return '<b>' + esc(names[i]) + '</b>' + line('var(--brand)', v.text.now || v.metric.name, full(x.v)) + line('var(--ly)', v.text.before, full(x.b)) + '<br>' + delta(v, x.v, x.b); })) };
}
/** Places for labels at these heights so that none covers another; they stay in their order and inside lo … hi. */
function apart(ys: number[], gap: number, lo: number, hi: number) {
  var o = ys.map(function (y, i) { return { y: y, i: i }; }).sort(function (a, b) { return a.y - b.y; }), out: number[] = [];
  o.forEach(function (p, n) { p.y = Math.max(p.y, n ? o[n - 1].y + gap : lo); });
  for (var n = o.length - 1; n >= 0; n--) o[n].y = Math.min(o[n].y, n === o.length - 1 ? hi : o[n + 1].y - gap);
  o.forEach(function (p) { out[p.i] = p.y; }); return out;
}
/** Before on the left, now on the right: the slope is the change. */
function slope(v: any, w: number, h: number): Drawn {
  var F = v.X.format, it = v.items.filter(function (x: any) { return x.v !== null && x.b !== null; }), names = it.map(function (x: any) { return x.other ? x.k : label(v, x.k, v.dates); });
  if (!it.length) return { html: '<div class="empty">' + esc(F.word('no comparison')) + '</div>' };
  var all: any[] = []; it.forEach(function (x: any) { all.push(x.v, x.b); });
  var fmt = F.numbers(v.metric, all), full = F.numbers(v.metric, all, 'full'), lo = Math.min.apply(null, all), hi = Math.max.apply(null, all), T = 30, H = Math.max(h, it.length * 18 + T + 14), ih = H - T - 14;
  var side = Math.min(w * 0.36, most(names.map(wide)) + most(all.map(function (x) { return wide(fmt(x)); })) + 20), x1 = side, x2 = w - side, Y = function (x: number) { return T + 6 + (ih - 6) * (hi === lo ? 0.5 : 1 - (x - lo) / (hi - lo)); };
  var left = apart(it.map(function (x: any) { return Y(x.b); }), 16, T, H - 6), right = apart(it.map(function (x: any) { return Y(x.v); }), 16, T, H - 6);
  var g = txt(x1, 14, cut(v.text.before, w / 2 - 8), { a: 'middle', c: 'yr' }) + txt(x2, 14, cut(v.text.now || v.metric.name, w / 2 - 8), { a: 'middle', c: 'yr' }) + rule(x1, T - 6, x1, H, 'var(--line)') + rule(x2, T - 6, x2, H, 'var(--line)');
  it.forEach(function (x: any, i: number) {
    var c = F.change(v.metric, x.v, x.b), col = !c || c.good === null ? x.other ? 'var(--other)' : 'var(--brand)' : c.good ? 'var(--good)' : 'var(--bad)', ya = Y(x.b), yb = Y(x.v), nm = cut(names[i], side - 16 - most([wide(fmt(x.v)), wide(fmt(x.b))]));
    g += '<g data-i="' + i + '"><path d="M' + r1(x1) + ' ' + r1(ya) + 'L' + r1(x2) + ' ' + r1(yb) + '" stroke="transparent" stroke-width="14"/><path d="M' + r1(x1) + ' ' + r1(ya) + 'L' + r1(x2) + ' ' + r1(yb) + '" stroke="' + col + '" stroke-width="2"/>' + dot(x1, ya, 5, col) + dot(x2, yb, 5, col)
      + (Math.abs(left[i] - ya) > 3 ? rule(x1 - 8, left[i], x1 - 4, ya, 'var(--ly)') : '') + (Math.abs(right[i] - yb) > 3 ? rule(x2 + 4, yb, x2 + 8, right[i], 'var(--ly)') : '')
      + '<text x="' + r1(x1 - 11) + '" y="' + r1(left[i] + 4) + '" text-anchor="end">' + esc(nm) + ' <tspan class="lab" style="fill:var(--t1)">' + esc(fmt(x.b)) + '</tspan></text><text x="' + r1(x2 + 11) + '" y="' + r1(right[i] + 4) + '"><tspan style="fill:var(--t1)">' + esc(fmt(x.v)) + '</tspan> ' + esc(nm) + '</text></g>';
  });
  return { html: svg(w, H, g, v.X.title), hover: tips(it.map(function (x: any, i: number) { return '<b>' + esc(names[i]) + '</b>' + line('', v.text.now || v.metric.name, full(x.v)) + line('', v.text.before, full(x.b)) + '<br>' + delta(v, x.v, x.b); })) };
}
/** Two groups back to back over the same rows, on one scale. */
function butterfly(v: any, w: number, h: number): Drawn {
  var F = v.X.format, it = v.items, ms = v.X.block.metrics.map(function (m: any) { return v.X.metrics[m]; }), names = it.map(function (x: any) { return x.other ? x.k : label(v, x.k, v.dates); });
  var all: any[] = []; it.forEach(function (x: any) { all.push(x.v, x.w); });
  var fmt = F.numbers(v.metric, all), full = F.numbers(v.metric, all, 'full'), mid = Math.min(w * 0.3, most(names.map(wide)) + 16), T = 24, n = it.length, rh = Math.max(20, Math.min(36, (h - T) / n)), H = T + rh * n, bar = Math.min(20, rh - 6);
  var out = most(all.map(function (x) { return wide(fmt(x)); })) + 8, iw = Math.max(30, (w - mid) / 2 - out), top = most(all.map(function (x) { return Math.abs(x || 0); })) || 1, xl = w / 2 - mid / 2, xr = w / 2 + mid / 2, g = '';
  g += txt(xl, 13, ms[0].name, { a: 'end', c: 'yr' }) + txt(xr, 13, ms[1].name, { c: 'yr' });
  it.forEach(function (x: any, i: number) {
    var y = T + rh * i + (rh - bar) / 2, a = iw * Math.abs(x.v || 0) / top, b = iw * Math.abs(x.w || 0) / top, r = function (n2: number) { return Math.min(4, n2); };
    g += '<g data-i="' + i + '"' + pickable(x) + dimmed(v, x.k) + '>' + rect(0, T + rh * i, w, rh, 'transparent') + txt(w / 2, y + bar / 2 + 4, cut(names[i], mid - 10), { a: 'middle', c: 'lab' })
      + '<path d="M' + r1(xl) + ' ' + r1(y) + 'H' + r1(xl - a + r(a)) + 'q-' + r(a) + ' 0 -' + r(a) + ' 4v' + r1(bar - 8) + 'q0 4 ' + r(a) + ' 4H' + r1(xl) + 'Z" fill="var(--c1)"/><path d="M' + r1(xr) + ' ' + r1(y) + 'H' + r1(xr + b - r(b)) + 'q' + r(b) + ' 0 ' + r(b) + ' 4v' + r1(bar - 8) + 'q0 4 -' + r(b) + ' 4H' + r1(xr) + 'Z" fill="var(--c2)"/>'
      + txt(xl - a - 6, y + bar / 2 + 4, fmt(x.v), { a: 'end' }) + txt(xr + b + 6, y + bar / 2 + 4, fmt(x.w)) + '</g>';
  });
  return { html: svg(w, H, g, v.X.title), hover: tips(it.map(function (x: any, i: number) { return '<b>' + esc(names[i]) + '</b>' + line('var(--c1)', ms[0].name, full(x.v)) + line('var(--c2)', ms[1].name, full(x.w)); })) };
}
/** A few items over 4 to 10 criteria measured on one scale. */
function radar(v: any, w: number, h: number): Drawn {
  var F = v.X.format, S = v.series.filter(function (s: any) { return !s.other; }), n = v.axis.length, one = S.length === 1, names = v.axis.map(function (a: any) { return label(v, a); }), all: any[] = []; S.forEach(function (s: any) { all = all.concat(s.values); });
  var paint = function (s: any) { return s.before ? 'var(--ly)' : one || (S.length === 2 && S[1].before) ? 'var(--brand)' : colour(s.colour); }, A = v.X.axis(all, 4, false, v.metric), fmt = F.numbers(v.metric, A.ticks, 'tick'), full = F.numbers(v.metric, all, 'full');
  var key = one ? ['', 0] as [string, number] : head(v, w, S.map(function (s: any) { return [paint(s), s.name]; })), leg = key[0], H = Math.max(180, h - key[1]), side = Math.min(w * 0.26, most(names.map(wide)) + 8), R = Math.max(50, Math.min(w / 2 - side, H / 2 - 22)), cx = w / 2, cy = H / 2 + 2;
  var at = function (i: number, r: number) { var a = -Math.PI / 2 + i * 2 * Math.PI / n; return [cx + r * Math.cos(a), cy + r * Math.sin(a)]; }, P = function (p: number[]) { return r1(p[0]) + ' ' + r1(p[1]); }, rad = function (x: any) { return R * Math.max(0, ((x === null ? A.from : x) - A.from) / (A.to - A.from)); }, g = '';
  A.ticks.slice(1).forEach(function (t: number) { g += '<path d="M' + names.map(function (x: any, i: number) { return P(at(i, rad(t))); }).join('L') + 'Z" fill="none" stroke="var(--line)"/>'; });
  names.forEach(function (s: any, i: number) { var p = at(i, R), q = at(i, R + 12), c = (q[0] - cx) / R; g += rule(cx, cy, p[0], p[1]) + txt(q[0], q[1] + 4, cut(s, side), { a: Math.abs(c) < 0.2 ? 'middle' : c > 0 ? 'start' : 'end', c: 'lab' }); });
  A.ticks.slice(1).reverse().forEach(function (t: number, i: number) { if (i % 2 === 0) g += txt(cx + 4, cy - rad(t) + 13, fmt(t), { c: 'halo' }); });
  S.slice().sort(function (a: any, b: any) { return (b.before ? 1 : 0) - (a.before ? 1 : 0); }).forEach(function (s: any) {
    g += '<path d="M' + s.values.map(function (x: any, i: number) { return P(at(i, rad(x))); }).join('L') + 'Z" fill="' + paint(s) + '" fill-opacity="' + (s.before ? 0 : 0.1) + '" stroke="' + paint(s) + '" stroke-width="2" stroke-linejoin="round"' + (s.before ? ' stroke-dasharray="5 4"' : '') + '/>' + s.values.map(function (x: any, i: number) { var p = at(i, rad(x)); return x === null ? '' : dot(p[0], p[1], 5, paint(s)); }).join('');
  });
  return { html: leg + svg(w, H, g, v.X.title), hover: function (x, y, e) {
    var box = e.currentTarget && e.currentTarget.querySelector && e.currentTarget.querySelector('svg'), top = box ? box.offsetTop || H && box.getBoundingClientRect().top - e.currentTarget.getBoundingClientRect().top : 0, dx = x - cx, dy = y - top - cy; if (Math.sqrt(dx * dx + dy * dy) > R + 24) return '';
    var i = Math.round((Math.atan2(dy, dx) + Math.PI / 2 + 2 * Math.PI) / (2 * Math.PI / n)) % n;
    return '<b>' + esc(names[i]) + '</b>' + S.map(function (s: any) { return line(paint(s), s.name, full(s.values[i])); }).join('');
  } };
}

/* ── over time ─────────────────────────────────────────────────────────── */
/** One small line per item, all on the same scale. */
function multiples(v: any, w: number, h: number): Drawn {
  var F = v.X.format, S = v.series, n = v.axis.length, cols = Math.max(1, Math.min(S.length, Math.floor(w / (w < 480 ? 150 : 190)), S.length <= 4 ? S.length : S.length <= 8 ? Math.ceil(S.length / 2) : 4)), rows = Math.ceil(S.length / cols), all: any[] = []; S.forEach(function (s: any) { all = all.concat(s.values); });
  var A = v.X.axis(all, 2, true, v.metric), tick = F.numbers(v.metric, A.ticks, 'tick'), fmt = F.numbers(v.metric, all), full = F.numbers(v.metric, all, 'full'), L = most(A.ticks.map(function (t: number) { return wide(tick(t)); })) + 8, gap = 18, B = 22, ph = Math.max(84, (h - B) / rows), H = ph * rows + B, pw = (w - L - gap * (cols - 1)) / cols, T = 24;
  var name = function (i: number) { return v.onTime ? F.date(v.axis[i], v.grain) : label(v, v.axis[i]); }, short = function (i: number) { return v.onTime ? F.tick(v.axis[i], v.grain).filter(Boolean).join(' ') : String(name(i)); }, x0 = function (p: number) { return L + (p % cols) * (pw + gap); }, X = function (p: number, i: number) { return x0(p) + 4 + (n > 1 ? i * (pw - 8) / (n - 1) : (pw - 8) / 2); }, y0 = function (p: number) { return Math.floor(p / cols) * ph; }, Y = function (p: number, x: number) { return y0(p) + T + (ph - T - 10) * (1 - (x - A.from) / (A.to - A.from)); }, g = '';
  S.forEach(function (s: any, p: number) {
    A.ticks.forEach(function (t: number) { g += rule(x0(p), Y(p, t), x0(p) + pw, Y(p, t), t === 0 ? 'var(--line)' : ''); if (p % cols === 0) g += txt(L - 6, Y(p, t) + 4, tick(t), { a: 'end' }); });
    var last = n - 1; while (last > 0 && s.values[last] === null) last--;
    var end = s.values[last] === null ? '' : fmt(s.values[last]);
    g += '<text x="' + r1(x0(p)) + '" y="' + r1(y0(p) + 13) + '" class="lab" style="font-weight:650">' + esc(cut(label(v, s.name), pw - wide(end) - 10)) + '</text>' + txt(x0(p) + pw, y0(p) + 13, end, { a: 'end' })
      + '<path d="' + s.values.map(function (x: any, i: number) { return x === null ? '' : (i && s.values[i - 1] !== null ? 'L' : 'M') + r1(X(p, i)) + ' ' + r1(Y(p, x)); }).join('') + '" fill="none" stroke="var(--brand)" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>' + (end ? dot(X(p, last), Y(p, s.values[last]), 4, 'var(--brand)') : '');
    if (p + cols >= S.length) g += txt(x0(p), y0(p) + ph + 13, short(0)) + (n > 1 && pw > 120 ? txt(x0(p) + pw, y0(p) + ph + 13, short(n - 1), { a: 'end' }) : '');
  });
  return { html: svg(w, H, g, v.X.title), cut: A.cut, hover: function (x, y) {
    var c = Math.floor((x - L) / (pw + gap)), p = Math.floor(y / ph) * cols + c; if (x < L || c < 0 || c >= cols || !S[p]) return '';
    var i = Math.max(0, Math.min(n - 1, Math.round((x - x0(p) - 4) / ((pw - 8) / Math.max(1, n - 1)))));
    return '<b>' + esc(label(v, S[p].name)) + '</b>' + line('var(--brand)', name(i), full(S[p].values[i]));
  } };
}
/** Places instead of amounts: who overtook whom. */
function bump(v: any, w: number, h: number): Drawn {
  var F = v.X.format, S = v.series, n = v.axis.length, all: any[] = []; S.forEach(function (s: any) { all = all.concat(s.values); });
  var full = F.numbers(v.metric, all, 'full'), end = Math.min(w * 0.34, most(S.map(function (s: any) { return wide(s.t); })) + 14), low = most(S.map(function (s: any) { return most(s.ranks.map(function (r: any) { return r || 0; })); })), shown = Math.min(low, S.length + 3), L = 26, T = 12, B = v.onTime && v.grain !== 'year' ? 36 : 22, iw = Math.max(60, w - L - end - 8), H = Math.max(h, T + B + shown * 24), X = function (i: number) { return L + 6 + (n > 1 ? i * (iw - 6) / (n - 1) : iw / 2); }, Y = function (r: number) { return T + (H - T - B) * (shown > 1 ? (r - 0.5) / shown : 0.5); }, g = '';
  for (var r = 1; r <= shown; r++) g += rule(L, Y(r), L + iw, Y(r)) + txt(L - 8, Y(r) + 4, r, { a: 'end' });
  var tick = v.axis.map(function (a: any) { return v.onTime ? F.tick(a, v.grain) : [label(v, a), '']; }), lw = most(tick.map(function (t: any) { return Math.max(wide(t[0]), wide(t[1])); })) + 10, every = Math.max(1, Math.ceil(n * lw / iw)), year = '';
  tick.forEach(function (t: any, i: number) { if ((n - 1 - i) % every) return; g += txt(X(i), H - B + 17, t[0], { a: 'middle' }); if (t[1] && t[1] !== year) { g += txt(X(i), H - B + 31, t[1], { a: 'middle', c: 'yr' }); year = t[1]; } });
  S.slice().reverse().forEach(function (s: any) {
    var i = S.indexOf(s), col = colour(s.colour), d = '', on = false;
    s.ranks.forEach(function (k: any, j: number) { if (k === null || k > shown) { on = false; return; } var x = X(j), y = Y(k); if (!on) d += 'M' + r1(x) + ' ' + r1(y); else { var px = X(j - 1), m = (x - px) / 2; d += 'C' + r1(px + m) + ' ' + r1(Y(s.ranks[j - 1])) + ' ' + r1(x - m) + ' ' + r1(y) + ' ' + r1(x) + ' ' + r1(y); } on = true; });
    g += '<g data-i="' + i + '"><path d="' + d + '" fill="none" stroke="' + col + '" stroke-width="2.5" stroke-linecap="round"/>' + s.ranks.map(function (k: any, j: number) { return k === null || k > shown || (n > 24 && j < n - 1) ? '' : dot(X(j), Y(k), 5, col); }).join('') + (s.ranks[n - 1] ? txt(L + iw + 10, Y(s.ranks[n - 1]) + 4, cut(s.t, end), { c: 'lab' }) : '') + '</g>';
  });
  return { html: svg(w, H, g, v.X.title), hover: function (x, y) {
    if (x < L - 10) return ''; var i = Math.max(0, Math.min(n - 1, Math.round((x - L - 6) / ((iw - 6) / Math.max(1, n - 1))))), here = S.filter(function (s: any) { return s.ranks[i] !== null; }).sort(function (a: any, b: any) { return a.ranks[i] - b.ranks[i]; });
    return '<b>' + esc(v.onTime ? F.date(v.axis[i], v.grain) : label(v, v.axis[i])) + '</b>' + here.map(function (s: any) { return line(colour(s.colour), s.ranks[i] + '. ' + s.t, full(s.values[i])); }).join('');
  } };
}
/** One square per day, a column per week. Cards too narrow for a year break it into two or more lines. */
function calendar(v: any, w: number, h: number): Drawn {
  var F = v.X.format, it = v.items, ok = it.map(function (d: any) { return d.v; }).filter(function (x: any) { return x !== null; }).sort(function (a: number, b: number) { return a - b; }), full = F.numbers(v.metric, ok, 'full'), fmt = F.numbers(v.metric, ok), day = function (k: string) { return (new Date(k + 'T00:00:00Z').getUTCDay() + 6) % 7; };
  var first = day(it[0].k), weeks = Math.ceil((it.length + first) / 7), L = 34, T = 18, per = Math.min(weeks, Math.floor((w - L) / 13)), lines = Math.ceil(weeks / per); if (lines > 1) per = Math.ceil(weeks / lines);
  var s = Math.max(12, Math.min(26, Math.floor((w - L) / per), Math.floor(((h - 24) / lines - T - 8) / 7))), lh = T + s * 7 + 8, H = lh * lines + 24, step = function (x: any) { var n = ok.length, i = 0; while (i < 4 && x > ok[Math.min(n - 1, Math.floor(n * (i + 1) / 5))]) i++; return i; }, tone = [0.14, 0.32, 0.52, 0.74, 1], g = '', month = '';
  for (var l = 0; l < lines; l++) [0, 2, 4].forEach(function (d) { g += txt(0, l * lh + T + s * d + s / 2 + 4, new Date(Date.UTC(2024, 0, 1 + d)).toLocaleDateString(v.X.locale || 'en-US', { weekday: 'short', timeZone: 'UTC' })); });
  it.forEach(function (d: any, i: number) {
    var wk = Math.floor((i + first) / 7), ln = Math.floor(wk / per), x = L + (wk % per) * s, y = ln * lh + T + day(d.k) * s, m = d.k.slice(0, 7);
    if (m !== month && +d.k.slice(8) <= 14 && (wk % per) * s + 26 <= per * s) { g += txt(x, ln * lh + 12, F.tick(m + '-01', 'month')[0]); month = m; }
    g += '<rect data-i="' + i + '" x="' + r1(x) + '" y="' + r1(y) + '" width="' + (s - 2) + '" height="' + (s - 2) + '" rx="' + (s > 16 ? 4 : 3) + '" fill="' + (d.v === null ? 'var(--track)' : 'var(--brand)') + '"' + (d.v === null ? '' : ' fill-opacity="' + tone[step(d.v)] + '"') + '/>';
  });
  if (ok.length) { var a = fmt(ok[0]), z = fmt(ok[ok.length - 1]), y = H - 14, x = L; g += txt(x, y + 9, a); x += wide(a) + 4; tone.forEach(function (t) { g += rect(x, y - 1, 11, 11, 'var(--brand)', ' rx="3" fill-opacity="' + t + '"'); x += 13; }); g += txt(x + 4, y + 9, z); }
  return { html: svg(Math.max(L + per * s, 200), H, g, v.X.title), hover: tips(it.map(function (d: any) { return '<b>' + esc(F.date(d.k, 'day')) + '</b>' + line('', v.metric.name, full(d.v)); })) };
}

/* ── parts of a whole ──────────────────────────────────────────────────── */
/** Rectangles as large as their values, each as square as it can be (squarified treemap); items largest first. */
function squares(items: any[], x: number, y: number, w: number, h: number) {
  var out: any[] = [], total = items.reduce(function (s, i) { return s + i.v; }, 0), scale = total > 0 ? w * h / total : 0, i = 0;
  while (i < items.length && w > 0.5 && h > 0.5) {
    var short = Math.min(w, h), row: any[] = [], sum = 0, worst = Infinity;
    while (i < items.length) {
      var a = items[i].v * scale, s = sum + a, big = Math.max(row.length ? row[0].v * scale : a, a), q = Math.max(short * short * big / (s * s), s * s / (short * short * a));
      if (row.length && q > worst) break;
      row.push(items[i]); sum = s; worst = q; i++;
    }
    var deep = sum / short, at = 0;
    row.forEach(function (r) { var len = r.v * scale / deep; out.push(w >= h ? { it: r, x: x, y: y + at, w: deep, h: len } : { it: r, x: x + at, y: y, w: len, h: deep }); at += len; });
    if (w >= h) { x += deep; w -= deep; } else { y += deep; h -= deep; }
  }
  return out;
}
function treemap(v: any, w: number, h: number): Drawn {
  var F = v.X.format, two = v.X.block.by.length > 1, total = v.items.reduce(function (s: number, x: any) { return s + x.v; }, 0), list: string[] = [], g = '', all: any[] = []; v.items.forEach(function (x: any) { all.push(x.v); x.kids.forEach(function (k: any) { all.push(k.v); }); });
  var full = F.numbers(v.metric, all, 'full'), H = Math.max(120, h), tile = function (r: any, col: string, name: string, sum: number, head?: string) {
    var x = r.x + 1, y = r.y + 1, tw = r.w - 2, th = r.h - 2; if (tw < 1 || th < 1) return '';
    var room = tw - 14, s = '<g data-i="' + (list.push('<b>' + esc(name) + '</b>' + (head ? ' <span class="m">' + esc(head) + '</span>' : '') + line(col, v.metric.name, full(r.it.v)) + line('', F.word('of the total'), share(v, r.it.v / total)) + (head ? line('', F.word('of') + ' ' + head, share(v, r.it.v / sum)) : '')) - 1) + '">' + rect(x, y, tw, th, 'var(--card)', ' rx="4"') + rect(x, y, tw, th, col, ' rx="4" fill-opacity=".2"');
    if (th > 20 && room > 26) s += txt(x + 7, y + 16, cut(name, room), { c: 'lab' });
    if (th > 36 && room > 34) s += txt(x + 7, y + 31, share(v, r.it.v / total));
    return s + '</g>';
  };
  squares(v.items, 0, 0, w, H).forEach(function (r) {
    var col = colour(r.it.colour);
    if (!two || !r.it.kids.length || r.w < 40 || r.h < 44) { g += tile(r, col, r.it.t, total) + rect(r.x + 1, r.y + 1, Math.max(0, r.w - 2), 3, col, ' rx="1.5"'); return; }
    var pct = share(v, r.it.v / total), room = r.w - 6;
    g += rect(r.x + 1, r.y + 1, r.w - 2, 3, col, ' rx="1.5"') + '<text x="' + r1(r.x + 3) + '" y="' + r1(r.y + 18) + '" class="lab" style="font-weight:650">' + esc(cut(r.it.t, room > wide(r.it.t) + wide(pct) + 8 ? room - wide(pct) - 6 : room)) + (room > wide(r.it.t) + wide(pct) + 8 ? ' <tspan style="font-weight:400;fill:var(--t2)">' + esc(pct) + '</tspan>' : '') + '</text>';
    squares(r.it.kids, r.x, r.y + 24, r.w, r.h - 24).forEach(function (k) { g += tile(k, col, k.it.t, r.it.v, r.it.t); });
  });
  return { html: svg(w, H, g, v.X.title), hover: tips(list) };
}
/** 1 to 3 rings, the largest group in the middle ring first; the outer rings are lighter steps of their group. */
function sunburst(v: any, w: number, h: number): Drawn {
  var F = v.X.format, it = v.items, total = it.reduce(function (s: number, x: any) { return s + x.v; }, 0), deep = v.X.block.by.length, side = w >= 380, lw = side ? Math.min(200, w * 0.4) : w, size = Math.max(140, Math.min(side ? w - lw - 16 : w, side ? h : h - 22 * Math.ceil(it.length / 2) - 8, 420)), c = size / 2, R = c - 2, hole = R * 0.34, step = (R - hole) / deep, list: string[] = [], g = '', full = F.numbers(v.metric, [total], 'full');
  var P = function (r: number, a: number) { return r1(c + r * Math.cos(a)) + ' ' + r1(c + r * Math.sin(a)); };
  (function ring(items: any[], a: number, span: number, level: number, col: string, path: string, sum: number) {
    items.forEach(function (x) {
      var b = a + span * x.v / sum, fill = level ? col : colour(x.colour), z = Math.min(b, a + Math.PI * 1.99999), big = z - a > Math.PI ? 1 : 0, r0 = hole + step * level, r9 = r0 + step - 1, name = (path ? path + ' › ' : '') + x.t;
      if (b - a > 0.012) {
        g += '<path data-i="' + (list.push('<b>' + esc(name) + '</b>' + line(fill, v.metric.name, full(x.v)) + line('', F.word('of the total'), share(v, x.v / total))) - 1) + '" d="M' + P(r9, a) + 'A' + r1(r9) + ' ' + r1(r9) + ' 0 ' + big + ' 1 ' + P(r9, z) + 'L' + P(r0, z) + 'A' + r1(r0) + ' ' + r1(r0) + ' 0 ' + big + ' 0 ' + P(r0, a) + 'Z" fill="' + fill + '" fill-opacity="' + [1, 0.5, 0.26][level] + '" stroke="var(--card)" stroke-width="1.5"/>';
        var mid = (a + b) / 2, rm = (r0 + r9) / 2, arc = (b - a) * rm;
        if (level && arc > 15 && step > 34) { var deg = mid * 180 / Math.PI, turn = Math.cos(mid) < 0; g += '<text transform="translate(' + r1(c + rm * Math.cos(mid)) + ' ' + r1(c + rm * Math.sin(mid)) + ') rotate(' + r1(turn ? deg + 180 : deg) + ')" text-anchor="middle" y="4" class="lab" pointer-events="none">' + esc(cut(x.t, step - 6)) + '</text>'; }
        if (x.kids.length) ring(x.kids, a, b - a, level + 1, fill, name, x.v);
      }
      a = b;
    });
  })(it, -Math.PI / 2, Math.PI * 2, 0, '', '', total);
  g += '<text x="' + c + '" y="' + r1(c + 1) + '" text-anchor="middle" class="big">' + esc(F.numbers(v.metric, [total])(total)) + '</text>' + txt(c, c + 18, F.word('Total').toLowerCase(), { a: 'middle' });
  return { html: '<div class="ring' + (side ? ' side' : '') + '">' + svg(size, size, g, v.X.title) + '<div class="legend">' + it.map(function (x: any) { return '<span><i class="sq" style="background:' + colour(x.colour) + '"></i>' + esc(cut(x.t, side ? lw - 60 : 150)) + ' <b>' + esc(share(v, x.v / total)) + '</b></span>'; }).join('') + '</div></div>', hover: tips(list) };
}
/** Columns as wide as their total, split into shares: two proportions in one picture. */
function mekko(v: any, w: number, h: number): Drawn {
  var F = v.X.format, S = v.series, sums = v.axis.map(function (a: any, i: number) { return S.reduce(function (t: number, s: any) { return t + Math.max(0, s.values[i] || 0); }, 0); }), total = sums.reduce(function (a: number, b: number) { return a + b; }, 0) || 1, key = head(v, w, S.map(function (s: any) { return [colour(s.colour), s.name]; })), H = Math.max(140, h - key[1]), L = 40, T = 6, B = 38, ih = H - T - B, iw = w - L - 2, x = L, list: string[] = [], g = '', all: any[] = []; S.forEach(function (s: any) { all = all.concat(s.values); });
  var full = F.numbers(v.metric, all.concat(sums), 'full');
  [0, 0.25, 0.5, 0.75, 1].forEach(function (t) { g += rule(L, T + ih * (1 - t), w, T + ih * (1 - t), t ? '' : 'var(--line)') + txt(L - 6, T + ih * (1 - t) + 4, t * 100 + '%', { a: 'end' }); });
  v.axis.forEach(function (a: any, i: number) {
    var cw = iw * sums[i] / total, y = T + ih, name = label(v, a);
    S.forEach(function (s: any) {
      var q = Math.max(0, s.values[i] || 0) / (sums[i] || 1), sh = ih * q; if (!q) return; y -= sh;
      g += '<g data-i="' + (list.push('<b>' + esc(name) + '</b>' + line(colour(s.colour), s.name, share(v, q)) + line('', v.metric.name, full(s.values[i])) + line('', F.word('Total').toLowerCase(), full(sums[i]))) - 1) + '">' + rect(x + 1, y + 1, cw - 2, sh - 2, colour(s.colour), ' rx="2"') + '</g>';
    });
    if (cw > 24) g += txt(x + cw / 2, T + ih + 16, cut(name, cw - 2), { a: 'middle', c: 'lab' }) + txt(x + cw / 2, T + ih + 31, share(v, sums[i] / total), { a: 'middle' });
    x += cw;
  });
  return { html: key[0] + svg(w, H, g, v.X.title), hover: tips(list) };
}
/** Largest first, with the running share: how few items make 80 %. Both sides are one scale: 100 % is the total. */
function pareto(v: any, w: number, h: number): Drawn {
  var F = v.X.format, it = v.items.filter(function (x: any) { return x.v !== null && x.v >= 0; }), total = it.reduce(function (s: number, x: any) { return s + x.v; }, 0) || 1, run = 0, few = -1, names = it.map(function (x: any) { return x.other ? x.k : String(label(v, x.k, v.dates)); }), all = it.map(function (x: any) { return x.v; });
  var sum = it.map(function (x: any, i: number) { run += x.v; if (few < 0 && run / total >= 0.8 - 1e-9) few = i; return run / total; }), full = F.numbers(v.metric, all, 'full'), fmt = F.numbers(v.metric, all), text = it.map(function (x: any, i: number) { return '<b>' + esc(names[i]) + '</b>' + line('', v.metric.name, full(x.v)) + line('', F.word('of the total'), share(v, x.v / total)) + line('', F.word('running total'), share(v, sum[i])); });
  var col = function (x: any, i: number) { return x.other ? 'var(--other)' : i <= few ? 'var(--brand)' : 'var(--brand-2)'; }, L = 40, R = 6, band = (w - L - R) / it.length;
  if (names.some(function (s: string) { return wide(s) > band - 4; })) {               // names that do not fit under a column stand beside a row
    var rh = Math.max(22, Math.min(34, h / it.length)), nw = Math.min(w * 0.36, most(names.map(wide)) + 10), vw = most(all.map(function (x: any) { return wide(fmt(x)); })) + 6, sw = 40, bw = Math.max(30, w - nw - vw - sw - 8), g2 = '';
    it.forEach(function (x: any, i: number) { var y = rh * i + rh / 2; g2 += '<g data-i="' + i + '"' + pickable(x) + dimmed(v, x.k) + '>' + rect(0, rh * i, w, rh, 'transparent') + txt(0, y + 4, cut(names[i], nw - 8), { c: 'lab' }) + rect(nw, y - 6, bw * x.v / total, 12, col(x, i), ' rx="3"') + (i ? rule(nw + bw * sum[i - 1], y - rh, nw + bw * sum[i], y, 'var(--ink)', ' stroke-width="1.5"') : '') + '<circle cx="' + r1(nw + bw * sum[i]) + '" cy="' + r1(y) + '" r="4" fill="var(--ink)" stroke="var(--card)" stroke-width="2"/>' + txt(w - sw, y + 4, fmt(x.v), { a: 'end', c: 'lab' }) + txt(w, y + 4, share(v, sum[i]), { a: 'end' }) + '</g>'; });
    var x8 = nw + bw * 0.8; g2 = rule(x8, 0, x8, rh * it.length, 'var(--t3)', REF) + g2;
    return { html: svg(w, rh * it.length, g2, v.X.title), hover: tips(text) };
  }
  var H = Math.max(150, h), T = 12, B = 22, ih = H - T - B, Y = function (q: number) { return T + ih * (1 - q); }, X = function (i: number) { return L + band * (i + 0.5); }, cw = Math.min(44, band * 0.7), g = '';
  [0, 0.2, 0.4, 0.6, 0.8, 1].forEach(function (t) { g += (t === 0.8 ? rule(L, Y(t), w - R, Y(t), 'var(--t3)', REF) : rule(L, Y(t), w - R, Y(t), t ? '' : 'var(--line)')) + txt(L - 6, Y(t) + 4, Math.round(t * 100) + '%', { a: 'end' }); });
  it.forEach(function (x: any, i: number) { g += '<g data-i="' + i + '"' + pickable(x) + dimmed(v, x.k) + '>' + rect(X(i) - band / 2, T, band, ih + B, 'transparent') + column(X(i) - cw / 2, Y(x.v / total), cw, ih * x.v / total, true, col(x, i), false) + txt(X(i), H - 5, names[i], { a: 'middle' }) + (wide(fmt(x.v)) >= band ? '' : (sum[i] - x.v / total) * ih > 18 ? txt(X(i), Y(x.v / total) - 5, fmt(x.v), { a: 'middle', c: 'lab' }) : wide(fmt(x.v)) < cw && ih * x.v / total > 30 && !x.other ? txt(X(i), Y(x.v / total) + 20, fmt(x.v), { a: 'middle', s: 'fill:var(--card)' }) : '') + '</g>'; });
  g += '<path pointer-events="none" d="M' + sum.map(function (q: number, i: number) { return r1(X(i)) + ' ' + r1(Y(q)); }).join('L') + '" fill="none" stroke="var(--ink)" stroke-width="2" stroke-linejoin="round"/>' + sum.map(function (q: number, i: number) { return dot(X(i), Y(q), 4, 'var(--ink)', ' pointer-events="none"'); }).join('');
  return { html: svg(w, H, g, v.X.title), hover: tips(text) };
}
/** Where a total comes from, level by level: the largest part is open, a click opens another one. */
function tree(v: any, w: number, h: number): Drawn {
  var F = v.X.format, cols = v.X.block.by, all: any[] = [v.total], open: string[] = v.open || (v.open = []), W = v.X.labels || {};
  (function walk(l: any[]) { l.forEach(function (x) { all.push(x.v); walk(x.kids); }); })(v.items);
  var fmt = F.numbers(v.metric, all), full = F.numbers(v.metric, all, 'full'), levels: any[] = [], kids = v.items, list: string[] = [], sum = v.total;
  for (var i = 0; i < cols.length && kids.length; i++) { var hit = kids.filter(function (x: any) { return x.k === open[i] && x.kids.length; })[0] || (open[i] === undefined ? kids.filter(function (x: any) { return x.kids.length; })[0] : null); levels.push({ items: kids, open: hit, of: sum }); sum = hit ? hit.v : 0; kids = hit ? hit.kids : []; }
  var n = levels.length + 1, gap = w < 360 ? 12 : Math.min(90, Math.max(22, w * 0.07)), cw = Math.max(80, Math.min(320, (w - gap * (n - 1)) / n)), T = 24, rows = most(levels.map(function (l) { return l.items.length; })), rh = Math.max(40, Math.min(58, (h - T) / rows)), H = Math.max(T + rh * rows, 120), Y = function (l: any, j: number) { return T + (H - T - rh * l.items.length) / 2 + rh * j; }, g = '', from = T + (H - T) / 2;
  var ks = v.metric.format !== 'pct', node = function (x: number, y: number, name: string, val: number, q: number | null, on: boolean, tip: string, act: string) {
    return '<g data-i="' + (list.push(tip) - 1) + '"' + act + '>' + rect(x, y + 3, cw, rh - 6, on ? 'var(--brand)' : 'var(--track)', ' rx="6" fill-opacity="' + (on ? '.12' : '.55') + '"') + (q === null ? '' : rect(x + 8, y + rh - 7, (cw - 16) * Math.max(0, Math.min(1, q)), 3, on ? 'var(--brand)' : 'var(--brand-2)', ' rx="1.5"')) + txt(x + 8, y + rh / 2 - (rh > 46 ? 5 : 3), cut(name, cw - 16), { c: 'lab' }) + '<text x="' + r1(x + 8) + '" y="' + r1(y + rh / 2 + (rh > 46 ? 11 : 10)) + '"><tspan style="fill:var(--t1);font-weight:650">' + esc(fmt(val)) + '</tspan>' + (q === null || !ks ? '' : ' ' + esc(share(v, q))) + '</text></g>';
  };
  g += txt(0, 13, cut(v.metric.name, cw), { c: 'yr' }) + node(0, from - rh / 2, F.word('Total'), v.total, null, true, '<b>' + esc(F.word('Total')) + '</b>' + line('', v.metric.name, full(v.total)), '');
  levels.forEach(function (l, d) {
    var x = (cw + gap) * (d + 1), next = from; g += txt(x, 13, cut(W[cols[d]] || cols[d], cw), { c: 'yr' });
    l.items.forEach(function (it: any, j: number) {
      var y = Y(l, j) + rh / 2, on = it === l.open, m = gap / 2, q = l.of ? it.v / l.of : null; if (on) next = y;
      g += '<path d="M' + r1(x - gap) + ' ' + r1(from) + 'C' + r1(x - m) + ' ' + r1(from) + ' ' + r1(x - m) + ' ' + r1(y) + ' ' + r1(x) + ' ' + r1(y) + '" fill="none" stroke="' + (on ? 'var(--brand)' : 'var(--line)') + '" stroke-width="' + (on ? 2 : 1.5) + '"/>'
        + node(x, Y(l, j), it.t, it.v, q, on, '<b>' + esc(it.t) + '</b>' + (it.n ? ' <span class="m">' + it.n + '</span>' : '') + line('', v.metric.name, full(it.v)) + (q === null || !ks ? '' : line('', F.word('of the total'), share(v, it.v / v.total))), it.kids.length ? ' data-open="' + esc(d + '|' + it.k) + '" style="cursor:pointer"' : '');
    });
    from = next;
  });
  var all9 = cw * n + gap * (n - 1);
  return { html: svg(Math.max(w > all9 ? all9 : w, all9), H, g, v.X.title), hover: tips(list), open: function (s) { var p = s.indexOf('|'), d = +s.slice(0, p), k = s.slice(p + 1); if (levels[d].open && levels[d].open.k === k) return false; v.open = levels.slice(0, d).map(function (l) { return l.open.k; }).concat(k); return true; } };
}

/* ── flow ──────────────────────────────────────────────────────────────── */
function sankey(v: any, w: number, h: number): Drawn {
  var F = v.X.format, st = v.stages, n = st.length, all: any[] = [], list: string[] = [], T = 22, gap = 12, nw = 12; st.forEach(function (s: any[]) { s.forEach(function (x) { all.push(x.v); }); });
  var fmt = F.numbers(v.metric, all), full = F.numbers(v.metric, all, 'full'), W = v.X.labels || {}, cols = v.X.block.by, lw = Math.min(w * 0.28, most(st[n - 1].map(function (x: any) { return wide(x.t) + wide(fmt(x.v)) + 20; }))), iw = Math.max(80, w - lw - nw), H = Math.max(h, T + most(st.map(function (s: any[]) { return s.length; })) * 30), sums = st.map(function (s: any[]) { return s.reduce(function (t, x) { return t + x.v; }, 0); });
  var k = Math.min.apply(null, st.map(function (s: any[], i: number) { return (H - T - 4 - gap * (s.length - 1)) / (sums[i] || 1); })), X = function (s: number) { return s * iw / (n - 1); }, g = '', labels = '';
  st.forEach(function (s: any[], i: number) { var used = sums[i] * k + gap * (s.length - 1), y = T + (H - T - 4 - used) / 2; s.forEach(function (x) { x.y = y; x.h = x.v * k; x.in = x.out = y; y += x.h + gap; }); });
  var paint = function (l: any) { return l.s ? 'var(--other)' : colour(st[0][l.a].colour); };
  v.links.slice().sort(function (a: any, b: any) { return a.s - b.s || a.a - b.a || a.b - b.b; }).forEach(function (l: any) { l.y1 = st[l.s][l.a].out; st[l.s][l.a].out += l.v * k; });
  v.links.slice().sort(function (a: any, b: any) { return a.s - b.s || a.b - b.b || a.a - b.a; }).forEach(function (l: any) { l.y2 = st[l.s + 1][l.b].in; st[l.s + 1][l.b].in += l.v * k; });
  v.links.forEach(function (l: any) {
    var a = st[l.s][l.a], b = st[l.s + 1][l.b], x1 = X(l.s) + nw + 1, x2 = X(l.s + 1) - 1, m = (x1 + x2) / 2, t = Math.max(1, l.v * k);
    g += '<path class="flow" data-i="' + (list.push('<b>' + esc(a.t + ' → ' + b.t) + '</b>' + line(paint(l), v.metric.name, full(l.v)) + line('', F.word('of') + ' ' + a.t, share(v, l.v / a.v)) + line('', F.word('of') + ' ' + b.t, share(v, l.v / b.v))) - 1) + '" d="M' + r1(x1) + ' ' + r1(l.y1) + 'C' + r1(m) + ' ' + r1(l.y1) + ' ' + r1(m) + ' ' + r1(l.y2) + ' ' + r1(x2) + ' ' + r1(l.y2) + 'v' + r1(t) + 'C' + r1(m) + ' ' + r1(l.y2 + t) + ' ' + r1(m) + ' ' + r1(l.y1 + t) + ' ' + r1(x1) + ' ' + r1(l.y1 + t) + 'Z" fill="' + paint(l) + '"/>';
  });
  st.forEach(function (s: any[], i: number) {
    var last = i === n - 1; labels += txt(last ? X(i) + nw : X(i), 13, cut(W[cols[i]] || cols[i], iw / (n - 1) - 8), last ? { c: 'yr', a: 'end' } : { c: 'yr' });
    s.forEach(function (x) {
      g += '<g data-i="' + (list.push('<b>' + esc(x.t) + '</b>' + line(i ? '' : colour(x.colour), v.metric.name, full(x.v)) + line('', F.word('of the total'), share(v, x.v / sums[i]))) - 1) + '">' + rect(X(i), x.y, nw, Math.max(1, x.h), i ? 'var(--t3)' : colour(x.colour), ' rx="3"') + '</g>';
      var room = (last ? lw : iw / (n - 1) - nw) - 10, val = fmt(x.v), both = wide(x.t) + wide(val) + 8 <= room;
      labels += '<text pointer-events="none" class="lab halo" x="' + r1(X(i) + nw + 6) + '" y="' + r1(x.y + x.h / 2 + 4) + '">' + esc(cut(x.t, both ? room : room)) + (both ? ' <tspan style="fill:var(--t2)">' + esc(val) + '</tspan>' : '') + '</text>';
    });
  });
  return { html: svg(w, H, g + labels, v.X.title), hover: tips(list) };
}

/* ── distribution ──────────────────────────────────────────────────────── */
function histogram(v: any, w: number, h: number): Drawn {
  var F = v.X.format, e = v.edges, b = v.bins, A = v.X.axis(b, h < 200 ? 3 : 4, false, { format: 'number' }), tk = A.ticks.filter(function (t: number) { return t % 1 === 0; }), fx = F.numbers(v.metric, e, 'tick'), fy = F.numbers({}, tk, 'tick'), full = F.numbers(v.metric, e, 'full'), H = Math.max(150, h), T = 22, B = 38, L = most(tk.map(function (t: number) { return wide(fy(t)); })) + 10, ih = H - T - B, iw = w - L - 14, bw = iw / b.length, X = function (x: number) { return L + iw * (x - e[0]) / (e[e.length - 1] - e[0]); }, Y = function (n: number) { return T + ih * (1 - n / A.to); }, g = '';
  tk.forEach(function (t: number) { g += rule(L, Y(t), L + iw, Y(t), t ? '' : 'var(--line)') + txt(L - 6, Y(t) + 4, fy(t), { a: 'end' }); });
  b.forEach(function (n: number, i: number) { g += '<g data-i="' + i + '">' + rect(L + bw * i, T, bw, ih, 'transparent') + (n ? column(L + bw * i + 1, Y(n), bw - 2, ih * n / A.to, true, 'var(--brand)', false) : '') + '</g>'; });
  var lw = most(e.map(function (x: number) { return wide(fx(x)); })) + 12, every = Math.max(1, Math.ceil(lw / bw)); e.forEach(function (x: number, i: number) { if (i % every === 0) g += txt(X(x), T + ih + 17, fx(x), { a: 'middle' }); });
  var xm = X(v.median), word = F.word('median') + ' ' + F.numbers(v.metric, [v.median])(v.median), right = xm + wide(word) + 8 > w;
  g += rule(xm, 6, xm, T + ih, 'var(--t2)', REF + ' pointer-events="none"') + txt(right ? xm - 6 : xm + 6, 13, word, { c: 'lab', a: right ? 'end' : 'start' }) + txt(L + iw, H - 5, v.metric.name + ' →', { a: 'end', c: 'yr' });
  var what = (v.X.labels || {})[v.X.block.by[0]] || v.X.block.by[0];
  return { html: svg(w, H, g, v.X.title), hover: tips(b.map(function (n: number, i: number) { return '<b>' + esc(full(e[i]) + ' – ' + full(e[i + 1])) + '</b>' + line('', what, F.numbers({}, [n], 'full')(n)) + line('', F.word('of the total'), share(v, n / v.n)); })) };
}
function box(v: any, w: number, h: number): Drawn {
  var F = v.X.format, it = v.items, all: any[] = []; it.forEach(function (x: any) { all.push(x.lo, x.hi); x.outs.forEach(function (p: any) { all.push(p.v); }); });
  var R = rowsFrame(v, it.map(function (x: any) { return x.t; }), all, w, h, 14), full = F.numbers(v.metric, all.concat(it.map(function (x: any) { return x.med; })), 'full'), list: string[] = [], g = R.g, bh = Math.min(20, R.rh - 8), what = (v.X.labels || {})[v.X.block.split] || v.X.block.split;
  it.forEach(function (x: any, i: number) {
    var y = R.Y(i), tip = '<b>' + esc(x.t) + '</b>' + line('', F.word('median'), full(x.med)) + line('', F.word('middle half'), full(x.q1) + ' – ' + full(x.q3)) + line('', F.word('without outliers'), full(x.lo) + ' – ' + full(x.hi)) + line('', what, F.numbers({}, [x.n], 'full')(x.n));
    g += '<g data-i="' + (list.push(tip) - 1) + '">' + rect(R.L, y - R.rh / 2, w - R.L, R.rh, 'transparent') + rule(R.X(x.lo), y, R.X(x.hi), y, 'var(--t3)', ' stroke-width="1.5"') + rule(R.X(x.lo), y - 5, R.X(x.lo), y + 5, 'var(--t3)', ' stroke-width="1.5"') + rule(R.X(x.hi), y - 5, R.X(x.hi), y + 5, 'var(--t3)', ' stroke-width="1.5"')
      + rect(R.X(x.q1), y - bh / 2, Math.max(2, R.X(x.q3) - R.X(x.q1)), bh, 'var(--card)', ' rx="4"') + rect(R.X(x.q1), y - bh / 2, Math.max(2, R.X(x.q3) - R.X(x.q1)), bh, 'var(--brand)', ' rx="4" fill-opacity=".28"') + rect(R.X(x.med) - 1.5, y - bh / 2, 3, bh, 'var(--brand)') + '</g>'
      + x.outs.map(function (p: any) { return '<g data-i="' + (list.push('<b>' + esc(p.t) + '</b> <span class="m">' + esc(x.t) + '</span>' + line('', v.metric.name, full(p.v))) - 1) + '">' + dot(R.X(p.v), y, 10, 'transparent', ' stroke-opacity="0"') + dot(R.X(p.v), y, 5, 'var(--c2)') + '</g>'; }).join('');
  });
  return { html: svg(w, R.H, g, v.X.title), cut: R.A.cut, hover: tips(list) };
}

/** The smooth form of a distribution, on both sides of a line: thick where many items lie. Inside it the middle half and the median. */
function violin(v: any, w: number, h: number): Drawn {
  var F = v.X.format, it = v.items, all: any[] = []; it.forEach(function (x: any) { all.push(x.lo, x.hi); });
  var R = rowsFrame(v, it.map(function (x: any) { return x.t; }), all, w, h, 14), full = F.numbers(v.metric, all.concat(it.map(function (x: any) { return x.med; })), 'full'), list: string[] = [], g = R.g, half = Math.min(30, R.rh / 2 - 2);
  it.forEach(function (x: any, i: number) {
    var y = R.Y(i), top = most(x.curve.map(function (p: any) { return p[1]; })) || 1, up = x.curve.map(function (p: any) { return r1(R.X(p[0])) + ' ' + r1(y - half * p[1] / top); }), down = x.curve.map(function (p: any) { return r1(R.X(p[0])) + ' ' + r1(y + half * p[1] / top); }).reverse();
    g += '<g data-i="' + (list.push(spreadTip(v, x, full)) - 1) + '">' + rect(R.L, y - R.rh / 2, w - R.L, R.rh, 'transparent');
    if (x.curve.length) g += '<path d="M' + up.concat(down).join('L') + 'Z" fill="var(--brand)" fill-opacity=".28" stroke="var(--brand)" stroke-width="1.5" stroke-linejoin="round"/>' + rect(R.X(x.q1), y - 3, Math.max(2, R.X(x.q3) - R.X(x.q1)), 6, 'var(--brand)', ' rx="3"') + dot(R.X(x.med), y, 5, 'var(--card)', ' style="stroke:var(--brand)"') + '</g>';
    else g += '</g>' + x.pts.map(function (p: any) { return '<g data-i="' + (list.push('<b>' + esc(p.t) + '</b> <span class="m">' + esc(x.t) + '</span>' + line('', v.metric.name, full(p.v))) - 1) + '">' + dot(R.X(p.v), y, 5, 'var(--brand)') + '</g>'; }).join('');
  });
  return { html: svg(w, R.H, g, v.X.title), cut: R.A.cut, hover: tips(list) };
}
function spreadTip(v: any, x: any, full: any) {
  var F = v.X.format, what = (v.X.labels || {})[v.X.block.split] || v.X.block.split;
  return '<b>' + esc(x.t) + '</b>' + line('', F.word('median'), full(x.med)) + line('', F.word('middle half'), full(x.q1) + ' – ' + full(x.q3)) + line('', F.word('from the lowest to the highest'), full(x.lo) + ' – ' + full(x.hi)) + line('', what, F.numbers({}, [x.n], 'full')(x.n));
}
/** One hill per group, each a little over the one behind it, all on one scale: how a distribution moves from group to group. */
function ridge(v: any, w: number, h: number): Drawn {
  var F = v.X.format, it = v.items, n = it.length, all: any[] = [], peak = 0; it.forEach(function (x: any) { all.push(x.lo, x.hi); peak = Math.max(peak, most(x.curve.map(function (p: any) { return p[1]; }))); });
  var L = Math.min(w * 0.36, most(it.map(function (x: any) { return wide(x.t); })) + 12), B = 24, iw = Math.max(60, w - L - 14), over = n > 1 ? 1.9 : 1, step = Math.max(16, Math.min(64, (h - B - 8) / (n - 1 + over))), tall = step * over, top = 6, foot = top + tall + step * (n - 1), H = foot + B;
  var A = v.X.axis(all, iw < 260 ? 3 : 5, true, v.metric), tick = F.numbers(v.metric, A.ticks, 'tick'), full = F.numbers(v.metric, all, 'full'), X = function (t: number) { return L + iw * (t - A.from) / (A.to - A.from); }, g = '', list: string[] = [];
  A.ticks.forEach(function (t: number, i: number) { g += rule(X(t), top, X(t), foot, t === 0 ? 'var(--line)' : '') + txt(X(t), foot + 17, tick(t), { a: i === A.ticks.length - 1 && X(t) + wide(tick(t)) / 2 > w ? 'end' : 'middle' }); });
  it.forEach(function (x: any, i: number) {
    var y = top + tall + step * i, c = x.curve.map(function (p: any) { return r1(X(p[0])) + ' ' + r1(y - (tall - 2) * p[1] / (peak || 1)); });
    g += rule(L, y, L + iw, y) + '<g data-i="' + (list.push(spreadTip(v, x, full)) - 1) + '">' + rect(0, y - step, w, step, 'transparent') + txt(0, y - 4, cut(x.t, L - 10), { c: 'lab' });
    if (c.length) { var d = 'M' + r1(X(x.lo)) + ' ' + r1(y) + 'L' + c.join('L') + 'L' + r1(X(x.hi)) + ' ' + r1(y); g += '<path d="' + d + 'Z" fill="var(--card)" fill-opacity=".8"/><path d="' + d + 'Z" fill="var(--brand)" fill-opacity=".3"/><path d="M' + c.join('L') + '" fill="none" stroke="var(--brand)" stroke-width="2" stroke-linejoin="round"/>'; }
    else g += x.pts.map(function (p: any) { return dot(X(p.v), y - 5, 4, 'var(--brand)'); }).join('');
    g += '</g>';
  });
  it.forEach(function (x: any, i: number) { var y = top + tall + step * i; if (x.curve.length) g += rule(X(x.med), y - 8, X(x.med), y, 'var(--ink)', ' stroke-width="2" pointer-events="none"'); });          // last, so that no hill covers them
  return { html: svg(w, H, g, v.X.title), cut: A.cut, hover: tips(list) };
}

/* ── three axes: the reader turns them ─────────────────────────────────── */
/** A box with a floor and the two walls behind, seen from an angle without perspective, so that equal lengths stay equal.
 *  at(x, y, z) takes places from -1 to 1 and returns [px, px, distance]. */
function space(v: any, w: number, h: number, ax: { t: string[]; at: number[]; name: string }[]) {
  var turn: [number, number] = (v.X.view && v.X.view.turn) || [-32, 24], a = turn[0] * Math.PI / 180, e = turn[1] * Math.PI / 180, ca = Math.cos(a), sa = Math.sin(a), ce = Math.cos(e), se = Math.sin(e), Z = 0.72;
  var side = Math.max(60, Math.min(74, w * 0.15)), size = Math.max(40, Math.min((w - 2 * side) / 2.83, (h - 66) / (2 * Z * ce + 2.83 * se))), cx = w / 2, cy = (h - 34) / 2 + 4;
  var at = function (x: number, y: number, z: number) { var p = x * ca - y * sa, q = x * sa + y * ca; return [cx + p * size, cy - (z * Z * ce + q * se) * size, q * ce - z * Z * se]; };
  var fx = at(1, 0, 0)[2] > at(-1, 0, 0)[2] ? 1 : -1, fy = at(0, 1, 0)[2] > at(0, -1, 0)[2] ? 1 : -1, g = '';          // the walls stand on the far sides
  var L = function (p: number[], q: number[], c?: string) { return rule(p[0], p[1], q[0], q[1], c); };
  var plane = function (c: number[][]) { return '<path d="M' + c.map(function (p) { return r1(p[0]) + ' ' + r1(p[1]); }).join('L') + 'Z" fill="var(--track)" fill-opacity=".45" stroke="var(--line)"/>'; };
  g += plane([at(-1, -1, -1), at(1, -1, -1), at(1, 1, -1), at(-1, 1, -1)]) + plane([at(fx, -1, -1), at(fx, 1, -1), at(fx, 1, 1), at(fx, -1, 1)]) + plane([at(-1, fy, -1), at(1, fy, -1), at(1, fy, 1), at(-1, fy, 1)]);
  ax[0].at.forEach(function (x) { g += L(at(x, -1, -1), at(x, 1, -1), 'var(--line)') + L(at(x, fy, -1), at(x, fy, 1), 'var(--line)'); });
  ax[1].at.forEach(function (y) { g += L(at(-1, y, -1), at(1, y, -1), 'var(--line)') + L(at(fx, y, -1), at(fx, y, 1), 'var(--line)'); });
  ax[2].at.forEach(function (z) { g += L(at(fx, -1, z), at(fx, 1, z), 'var(--line)') + L(at(-1, fy, z), at(1, fy, z), 'var(--line)'); });
  // the labels stand outside: along the two near edges of the floor, and on the outer edge of a wall
  var mid = at(0, 0, -1), out = function (p: number[], far: number) { var dx = p[0] - mid[0], dy = p[1] - mid[1], d = Math.sqrt(dx * dx + dy * dy) || 1; return [p[0] + dx / d * far, p[1] + dy / d * far, dx / d]; };
  var edge = function (i: number, place: (n: number) => number[]) {
    var o = place(0), dir = out(o, 0)[2], flat = Math.abs(dir) < 0.25, end = flat ? 'middle' : dir > 0 ? 'start' : 'end', texts = ax[i].t.map(function (s) { return cut(s, side); }), long = most(texts.map(wide));
    var a = ax[i].at.length > 1 ? place(ax[i].at[0]) : [0, 0], b = ax[i].at.length > 1 ? place(ax[i].at[1]) : [1e3, 0], every = 1; while (every * Math.abs(a[0] - b[0]) < long + 6 && every * Math.abs(a[1] - b[1]) < 14 && every < 40) every++;
    ax[i].at.forEach(function (n, k) { if (k % every) return; var p = place(n); g += txt(p[0] + (flat ? 0 : dir > 0 ? 8 : -8), p[1] + 13, texts[k], { a: end }); });
    var name = cut(ax[i].name, w * 0.36), len = wide(name), x = flat ? o[0] : o[0] + (dir > 0 ? 1 : -1) * (long + 20);          // the name stands outside its labels, or under them where the picture ends
    var tight = !flat && (dir > 0 ? x > w - len : x < len), y = tight ? most(ax[i].at.map(function (n) { return place(n)[1]; })) + 30 : o[1] + (flat ? 32 : 22);
    g += txt(flat ? Math.max(len / 2, Math.min(w - len / 2, x)) : dir > 0 ? Math.min(w - len, x) : Math.max(len, x), Math.min(h - 4, y), name, { a: end, c: 'yr', s: 'font-weight:650' });
  };
  edge(0, function (n) { return at(n, -fy, -1); }); edge(1, function (n) { return at(-fx, n, -1); });
  var corners = [[fx, -fy], [-fx, fy]].map(function (c) { return { c: c, x: at(c[0], c[1], 0)[0] }; }).sort(function (p, q) { return p.x - q.x; })[0].c;
  ax[2].at.forEach(function (z, k) { var p = at(corners[0], corners[1], z); if (k) g += txt(p[0] - 7, p[1] + 4, ax[2].t[k], { a: 'end' }); });
  var hi = at(corners[0], corners[1], 1); g += txt(Math.max(0, hi[0] - 7 - wide(ax[2].name) / 2), Math.max(11, hi[1] - 12), ax[2].name, { c: 'yr', s: 'font-weight:650' });
  return { g: g, at: at, turn: turn };
}
/** Ticks of a number axis as places from -1 to 1. */
function along(v: any, vals: any[], m: any) {
  var A = v.X.axis(vals, 4, true, m), f = v.X.format.numbers(m, A.ticks, 'tick'), P = function (x: number) { return 2 * (x - A.from) / (A.to - A.from) - 1; };
  return { t: A.ticks.map(f), at: A.ticks.map(P), name: m.name, P: P, cut: A.cut };
}
function scatter3d(v: any, w: number, h: number): Drawn {
  var F = v.X.format, ms = v.X.block.metrics.map(function (m: any) { return v.X.metrics[m]; }), it = v.items, key = v.groups ? head(v, w, v.groups.map(function (s: any) { return [colour(s.colour), s.t]; })) : ['', 0] as [string, number], H = Math.max(200, h - key[1]);
  var ax = ms.map(function (m: any, i: number) { return along(v, it.map(function (x: any) { return x.p[i]; }), m); }), S = space(v, w, H, ax), full = ms.map(function (m: any, i: number) { return F.numbers(m, it.map(function (x: any) { return x.p[i]; }), 'full'); }), g = S.g;
  var pts = it.map(function (x: any, i: number) { var q = x.p.map(function (n: number, k: number) { return ax[k].P(n); }); return { i: i, p: S.at(q[0], q[1], q[2]), f: S.at(q[0], q[1], -1), c: v.groups ? colour(x.colour) : 'var(--brand)' }; }).sort(function (a: any, b: any) { return b.p[2] - a.p[2]; });
  if (it.length <= 80) pts.forEach(function (p: any) { g += rule(p.p[0], p.p[1], p.f[0], p.f[1], 'var(--ly)', ' stroke-opacity=".55"'); });          // where a point stands on the floor
  pts.forEach(function (p: any) { g += '<g data-i="' + p.i + '">' + dot(p.p[0], p.p[1], 5.5 - p.p[2], p.c, ' fill-opacity=".85"') + '</g>'; });
  return { html: key[0] + svg(w, H, g, v.X.title), turn: S.turn, cut: ax.some(function (a: any) { return a.cut; }), hover: tips(it.map(function (x: any) { return '<b>' + esc(x.t) + '</b>' + ms.map(function (m: any, i: number) { return line('', m.name, full[i](x.p[i])); }).join(''); })) };
}
function surface(v: any, w: number, h: number): Drawn {
  var F = v.X.format, B = v.X.block, names = v.X.labels || {}, all: any[] = []; v.z.forEach(function (r: any) { all = all.concat(r); });
  var ok = all.filter(function (x) { return x !== null; }), lo = Math.min.apply(null, ok), hi = Math.max.apply(null, ok), H = Math.max(200, h), side = function (s: any, col: string) { var n = s.k.length, every = Math.max(1, Math.ceil(n / 6)), at: number[] = [], t: string[] = []; s.k.forEach(function (k: any, i: number) { if (i % every === 0) { at.push(2 * i / (n - 1) - 1); t.push(s.t[i]); } }); return { t: t, at: at, name: names[col] || col }; };
  var az = along(v, all, v.metric), S = space(v, w, H, [side(v.xs, B.by[0]), side(v.ys, B.split), az]), full = F.numbers(v.metric, all, 'full'), g = S.g, n = v.xs.k.length, m = v.ys.k.length, list: string[] = [], quads: any[] = [];
  var P = v.z.map(function (r: any, i: number) { return r.map(function (z: any, j: number) { return z === null ? null : S.at(2 * i / (n - 1) - 1, 2 * j / (m - 1) - 1, az.P(z)); }); });
  for (var i = 0; i + 1 < n; i++) for (var j = 0; j + 1 < m; j++) {
    var c = [[i, j], [i + 1, j], [i + 1, j + 1], [i, j + 1]], p = c.map(function (k) { return P[k[0]][k[1]]; }); if (p.some(function (x) { return x === null; })) continue;
    var mean = c.reduce(function (s, k) { return s + v.z[k[0]][k[1]]; }, 0) / 4;
    quads.push({ d: p.reduce(function (s, x) { return s + x[2]; }, 0) / 4, i: i, j: j, h: '<path d="M' + p.map(function (x) { return r1(x[0]) + ' ' + r1(x[1]); }).join('L') + 'Z" stroke="var(--card)" stroke-width=".7" stroke-linejoin="round" style="fill:color-mix(in srgb,var(--brand) ' + Math.round(14 + 86 * (hi === lo ? 0.5 : (mean - lo) / (hi - lo))) + '%,var(--card))"/>' });
  }
  var tip = function (a: number, b: number) { return '<b>' + esc(v.xs.t[a] + ' · ' + v.ys.t[b]) + '</b>' + line('', v.metric.name, full(v.z[a][b])); };
  quads.sort(function (a, b) { return b.d - a.d; }).forEach(function (q) { g += '<g data-i="' + (list.push(tip(q.i, q.j)) - 1) + '">' + q.h + '</g>'; });
  // the tooltip speaks for the corner that is nearest to the pointer
  return { html: svg(w, H, g, v.X.title), turn: S.turn, cut: az.cut, hover: function (x, y, e) {
    var t = e.target.closest && e.target.closest('[data-i]'); if (!t) return ''; var box = t.ownerSVGElement.getBoundingClientRect(), mx = e.clientX - box.left, my = e.clientY - box.top, best = '', d = 1e9;
    P.forEach(function (r: any, a: number) { r.forEach(function (q: any, b: number) { if (!q) return; var s = Math.pow(q[0] - mx, 2) + Math.pow(q[1] - my, 2); if (s < d) { d = s; best = tip(a, b); } }); }); return best;
  } };
}

/* ── plans and places ──────────────────────────────────────────────────── */
var DAYS = 86400000;
function gantt(v: any, w: number, h: number): Drawn {
  var F = v.X.format, it = v.items, day = function (k: string) { return Date.parse(k + 'T00:00:00Z') / DAYS; }, a = day(v.from), z = day(v.to) + 1, names = it.map(function (x: any) { return x.t; }), T = 24, L = Math.min(w * 0.34, most(names.map(wide)) + 12), right = 44, iw = Math.max(80, w - L - right), rh = Math.max(24, Math.min(38, (h - T - 4) / it.length)), H = T + rh * it.length + 4, X = function (d: number) { return L + iw * (d - a) / (z - a); }, g = '', rate = v.metric.format === 'pct', full = F.numbers(v.metric, it.map(function (x: any) { return x.v; }), 'full'), bh = Math.min(16, rh - 8);
  var d = new Date(a * DAYS), weeks = z - a <= 70, mark = v.today && v.today > v.from && v.today < v.to ? F.word('Today') : '', tx = mark ? Math.max(0, Math.min(w - wide(mark), X(day(v.today)) - wide(mark) / 2)) : 0, last = -1e3, step = weeks ? 0 : 1, at: number; if (weeks) d.setUTCDate(d.getUTCDate() + (8 - (d.getUTCDay() || 7)) % 7); else if (d.getUTCDate() > 1) d = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1));
  for (at = d.getTime() / DAYS; at < z; at = d.getTime() / DAYS) {
    var k = d.toISOString().slice(0, 10), t = F.tick(k, weeks ? 'day' : 'month')[0] + (!weeks && k.slice(5, 7) === '01' ? ' ' + k.slice(0, 4) : ''); g += rule(X(at), T - 4, X(at), H - 4);
    if (X(at) - last > 8 && X(at) + wide(t) < w && (!mark || X(at) + wide(t) + 6 < tx || X(at) > tx + wide(mark) + 4)) { g += txt(X(at) + 2, 13, t); last = X(at) + wide(t); }
    if (step) d.setUTCMonth(d.getUTCMonth() + 1); else d.setUTCDate(d.getUTCDate() + 7);
  }
  it.forEach(function (x: any, i: number) {
    var y = T + rh * i + rh / 2, x1 = X(day(x.from)), bw = Math.max(4, X(day(x.to) + 1) - x1), q = rate && x.v !== null ? Math.max(0, Math.min(1, x.v)) : 0;
    g += '<g data-i="' + i + '">' + rect(0, y - rh / 2, w, rh, 'transparent') + txt(0, y + 4, cut(names[i], L - 10), { c: 'lab' }) + rect(x1, y - bh / 2, bw, bh, 'var(--brand)', ' rx="4" fill-opacity="' + (rate ? '.24' : '.85') + '"') + (q ? rect(x1, y - bh / 2, Math.max(4, bw * q), bh, 'var(--brand)', ' rx="4"') : '') + (rate && x.v !== null ? txt(x1 + bw + 6, y + 4, Math.round(x.v * 100) + '%') : '') + '</g>';
  });
  if (mark) g += txt(tx, 13, mark, { c: 'lab' }) + rule(X(day(v.today)), T - 6, X(day(v.today)), H - 2, 'var(--bad)', REF);
  return { html: svg(w, H, g, v.X.title), hover: tips(it.map(function (x: any, i: number) { return '<b>' + esc(names[i]) + '</b>' + line('', F.span(x.from, x.to, 'day'), (day(x.to) - day(x.from) + 1) + ' ' + F.word('days')) + line('', v.metric.name, full(x.v)); })) };
}
/** Points where they are, as large as their value. There is no street map under it: a report loads nothing from outside. */
function map(v: any, w: number, h: number): Drawn {
  var F = v.X.format, it = v.items, H = Math.max(180, h), lat = it.map(function (p: any) { return p.lat; }), lon = it.map(function (p: any) { return p.lon; }), s0 = Math.min.apply(null, lat), n0 = most(lat), w0 = Math.min.apply(null, lon), e0 = most(lon), full = F.numbers(v.metric, it.map(function (p: any) { return p.v; }), 'full'), fmt = F.numbers(v.metric, it.map(function (p: any) { return p.v; })), top = Math.sqrt(most(it.map(function (p: any) { return Math.abs(p.v); }))) || 1;
  var kx = Math.cos((s0 + n0) / 2 * Math.PI / 180) || 0.01, pad = 34, scale = Math.min((w - pad * 2) / Math.max(1e-4, (e0 - w0) * kx), (H - pad * 2) / Math.max(1e-4, n0 - s0), 4e4), cx = (w0 + e0) / 2, cy = (s0 + n0) / 2, X = function (o: number) { return w / 2 + (o - cx) * kx * scale; }, Y = function (a: number) { return H / 2 - (a - cy) * scale; }, g = rect(0, 0, w, H, 'var(--track)', ' rx="8" fill-opacity=".45"');
  var grid = [0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 45].filter(function (d) { return d * scale * kx > 90; })[0] || 45, i: number, dec = grid < 0.1 ? 2 : grid < 1 ? 1 : 0;
  for (i = Math.ceil((cx - w / 2 / scale / kx) / grid); X(i * grid) < w; i++) g += rule(X(i * grid), 0, X(i * grid), H, 'var(--line)') + (X(i * grid) + 44 > w ? '' : txt(X(i * grid) + 4, H - 6, Math.abs(i * grid).toFixed(dec) + '°' + (i * grid < 0 ? 'W' : 'E')));
  for (i = Math.ceil((cy - H / 2 / scale) / grid); Y(i * grid) > 0; i++) g += rule(0, Y(i * grid), w, Y(i * grid), 'var(--line)') + (Y(i * grid) > 16 && Y(i * grid) < H - 24 ? txt(4, Y(i * grid) - 4, Math.abs(i * grid).toFixed(dec) + '°' + (i * grid < 0 ? 'S' : 'N')) : '');
  var rad = function (p: any) { return 5 + 17 * Math.sqrt(Math.abs(p.v)) / top; }, taken: number[][] = [];
  it.forEach(function (p: any, j: number) { g += '<g data-i="' + j + '"' + pickable(p) + dimmed(v, p.k) + '><circle cx="' + r1(X(p.lon)) + '" cy="' + r1(Y(p.lat)) + '" r="' + r1(rad(p)) + '" fill="var(--brand)" fill-opacity=".62" stroke="var(--card)" stroke-width="1.5"/></g>'; });
  it.slice(0, 12).forEach(function (p: any) {                                           // names of the largest, where nothing stands yet
    var l = cut(p.t, 110), tw = wide(l), tx = X(p.lon) + rad(p) + 5, ty = Y(p.lat); if (tx + tw > w) tx = X(p.lon) - rad(p) - 5 - tw;
    var b = [tx, ty - 8, tx + tw, ty + 8]; if (tx < 0 || taken.some(function (q) { return b[0] < q[2] && b[2] > q[0] && b[1] < q[3] && b[3] > q[1]; }) || it.some(function (q: any) { return q !== p && X(q.lon) + rad(q) * 0.6 > b[0] && X(q.lon) - rad(q) * 0.6 < b[2] && Math.abs(Y(q.lat) - ty) < rad(q) * 0.6 + 6; })) return;
    taken.push(b); g += '<text pointer-events="none" class="lab halo" x="' + r1(tx) + '" y="' + r1(ty + 4) + '">' + esc(l) + '</text>';
  });
  return { html: svg(w, H, g, v.X.title), hover: tips(it.map(function (p: any) { return '<b>' + esc(p.t) + '</b>' + line('', v.metric.name, full(p.v) === fmt(p.v) ? fmt(p.v) : full(p.v)); })) };
}

/* ── detail ────────────────────────────────────────────────────────────── */
function sparktable(v: any, w: number): Drawn {
  var F = v.X.format, B = v.X.block, ms = B.metrics.map(function (m: any) { return v.X.metrics[m]; }), it = v.items, sw = w < 420 ? 72 : Math.min(150, Math.max(90, w * 0.2)), fmt = ms.map(function (m: any, i: number) { return F.numbers(m, it.map(function (x: any) { return x.all[i]; })); }), full = F.numbers(v.metric, it.map(function (x: any) { return x.v; }), 'full');
  var th = function (s: any, m?: any, t?: boolean) { return '<th scope="col"' + (t ? ' class="t"' : '') + '>' + esc(s) + info(m) + '</th>'; };
  var html = '<div class="tw"><table class="spk"><thead><tr>' + th((v.X.labels || {})[B.by[0]] || B.by[0], null, true) + th(F.word('Trend'), null, true) + ms.map(function (m: any) { return th(m.name, m); }).join('') + (v.kind ? th(F.word('vs') + ' ' + v.text.before) : '') + '</tr></thead><tbody>'
    + it.map(function (x: any) { return '<tr><td class="t">' + esc(x.t) + '</td><td class="t">' + spark(x.spark, Math.round(sw), 26) + '</td>' + x.all.map(function (n: any, i: number) { return '<td>' + esc(fmt[i](n)) + '</td>'; }).join('') + (v.kind ? '<td>' + delta(v, x.v, x.b) + '</td>' : '') + '</tr>'; }).join('') + '</tbody></table></div>';
  return { html: html, hover: function (x, y, e) {
    var s = e.target.closest && e.target.closest('td svg'), tr = s && s.closest('tr'); if (!s) return ''; var r = it[tr.sectionRowIndex], b = s.getBoundingClientRect(), n = r.spark.length, i = Math.max(0, Math.min(n - 1, Math.round((e.clientX - b.left - 3) / ((b.width - 6) / Math.max(1, n - 1)))));
    return '<b>' + esc(r.t) + '</b>' + line('var(--brand)', F.date(r.spark[i].k, v.grain), full(r.spark[i].v));
  } };
}

var DRAW: Dict<(v: any, w: number, h: number) => Drawn> = { dumbbell, slope, butterfly, radar, multiples, bump, calendar, treemap, sunburst, mekko, pareto, tree, sankey, histogram, box, violin, ridge, scatter3d, surface, gantt, map, sparktable };

/** The drawings with one row per item: as high as their rows. */
var ROWS: Dict = { dumbbell: 1, butterfly: 1, box: 1, violin: 1, ridge: 1 };

export = { DRAW: DRAW, ROWS: ROWS, U: { esc: esc, r1: r1, svg: svg, colour: colour, wide: wide, cut: cut, info: info, label: label, delta: delta, line: line, share: share, column: column, spark: spark }, squares: squares, apart: apart };
