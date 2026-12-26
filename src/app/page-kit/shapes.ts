/* page-kit/shapes.ts — the numbers of the charts that are more than one value per item or one line per series: parts within
 * parts, flows, distributions, plans, places. rows.ts prepares the rows (filters, period, comparison) and calls these; draw.ts
 * draws what they leave in c.out. No drawing here, no DOM: the tests check it without a browser.
 *
 *   OWN[chart](c)     builds the block alone          AFTER[chart](out)   changes the series rows.ts has built
 *   c = the block and its rows, with the helpers of rows.ts: { b, by, out, X, rows, rBefore, value, groupBy, colours, … }
 *
 * Browser: window.DixiShapes. Node: require('./page-kit/shapes.js'). */
import type { Dict } from '../types/core.js';

var DAY = 86400000;
var ms = function (d: string) { return Date.parse(d + 'T00:00:00Z'); }, iso = function (n: number) { return new Date(n).toISOString().slice(0, 10); };

/** How a value of a column is written: a date as a date, an empty one as «(empty)». */
function namer(c: any, col: string) {
  var vals = c.all.map(function (r: any) { return r[col]; }), g = c.isDate(vals) ? c.grainOf(vals) : '';
  return function (k: any) { return k === '(empty)' ? c.F.word('(empty)') : g ? c.F.date(k, g) : String(k); };
}
/** The colours of the items of a column: the same as in every other chart of the page. */
function paint(c: any, col: string, items: any[]) {
  var own = items.filter(function (x) { return !x.other; }), nr = c.colours(own.map(function (x) { return x.k; }), c.X.palette(col), c.look(col).colors), n = 0;
  items.forEach(function (x) { x.colour = x.other ? 0 : nr[n++]; });
}

/* ── parts within parts: treemap, sunburst, breakdown tree ─────────────── */
/** Largest first; at most max[depth] items per level, the others are one item «Other» calculated on its own rows. */
function nest(c: any, rows: any[], cols: string[], max: number[], positive: boolean, lost: Dict): any[] {
  var it: any[] = Array.from(c.groupBy(rows, cols[0]) as Map<string, any[]>).map(function (g) { return { k: g[0], rows: g[1], v: c.value(g[1]) }; }).filter(function (x) {
    if (x.v === null) return false;
    if (positive && x.v <= 0) { lost.n++; return false; }
    return true;
  }).sort(c.byValue);
  if (it.length > max[0]) {
    var rest = it.slice(max[0] - 1), all: any[] = []; rest.forEach(function (x) { all = all.concat(x.rows); });
    it = it.slice(0, max[0] - 1).concat({ k: c.W('Other'), rows: all, v: c.value(all), other: true, n: rest.length });
  }
  var name = namer(c, cols[0]);
  return it.map(function (x) { return { k: x.k, t: x.other ? x.k : name(x.k), v: x.v, other: x.other, kids: cols.length > 1 && !x.other ? nest(c, x.rows, cols.slice(1), max.slice(1), positive, lost) : [] }; });
}
function parts(max: number[], positive: boolean) {
  return function (c: any) {
    var lost = { n: 0 }, out = c.out;
    out.items = nest(c, c.rows, c.by, c.b.top ? [c.b.top].concat(max.slice(1)) : max, positive, lost);
    paint(c, c.by[0], out.items);
    out.total = c.value(c.rows);
    if (lost.n) c.notes.push(lost.n + ' ' + c.W('at zero or below left out'));
    out.empty = !out.items.length;
  };
}

/* ── flow: 2 to 4 columns, from the first to the last ──────────────────── */
function sankey(c: any) {
  var out = c.out, max = c.b.top || 8, stages: any[][] = [], where: Dict[] = [];
  c.by.forEach(function (col: string) {
    var it: any[] = Array.from(c.groupBy(c.rows, col) as Map<string, any[]>).map(function (g) { return { k: g[0], v: c.value(g[1]) }; }).filter(function (x) { return x.v > 0; }).sort(c.byValue), name = namer(c, col), to: Dict = {};
    var keep: any[] = it.length > max ? it.slice(0, max - 1) : it, rest = it.slice(keep.length);
    var nodes: any[] = keep.map(function (x, i) { to[x.k] = i; return { k: x.k, t: name(x.k), v: 0 }; });
    if (rest.length) { rest.forEach(function (x) { to[x.k] = nodes.length; }); nodes.push({ k: c.W('Other'), t: c.W('Other'), v: 0, other: true }); }
    stages.push(nodes); where.push(to);
  });
  var m = new Map<string, any>();
  c.rows.forEach(function (r: any) {
    var at = c.by.map(function (col: string, i: number) { var v = r[col]; return where[i][v === null || v === undefined || v === '' ? '(empty)' : String(v)]; });
    for (var s = 0; s + 1 < at.length; s++) if (at[s] !== undefined && at[s + 1] !== undefined) { var id = [s, at[s], at[s + 1]].join('|'), l = m.get(id); if (l) l.rows.push(r); else m.set(id, { s: s, a: at[s], b: at[s + 1], rows: [r] }); }
  });
  out.links = Array.from(m.values()).map(function (l) { return { s: l.s, a: l.a, b: l.b, v: c.value(l.rows) }; }).filter(function (l) { return l.v > 0; });
  // a node is as high as what runs through it: the larger of what comes in and what goes out
  stages.forEach(function (nodes, s) { nodes.forEach(function (n, i) {
    var sum = function (f: any) { return out.links.filter(f).reduce(function (t: number, l: any) { return t + l.v; }, 0); };
    n.v = Math.max(sum(function (l: any) { return l.s === s && l.a === i; }), sum(function (l: any) { return l.s === s - 1 && l.b === i; }));
  }); });
  paint(c, c.by[0], stages[0]);
  out.stages = stages; out.empty = !out.links.length;
}

/* ── distribution ──────────────────────────────────────────────────────── */
/** As in a spreadsheet (QUARTILE.INC): between two values in proportion. */
function quantile(sorted: number[], q: number) { var p = (sorted.length - 1) * q, i = Math.floor(p); return sorted[i] + (p - i) * ((sorted[i + 1] === undefined ? sorted[i] : sorted[i + 1]) - sorted[i]); }
var up = function (a: number, b: number) { return a - b; };

function histogram(c: any) {
  var out = c.out, vals: number[] = Array.from(c.groupBy(c.rows, c.by[0]) as Map<string, any[]>).map(function (g) { return c.value(g[1]); }).filter(function (v) { return v !== null; }).sort(up);
  out.n = vals.length; out.empty = !vals.length; if (out.empty) return;
  var span = c.same(vals), A = c.axis(span, Math.max(5, Math.min(12, Math.ceil(Math.sqrt(span.length)))), true, out.metric), t = A.ticks;                     // the panels of a facet share their ranges
  if (t.length < 2) t = [t[0], t[0] + 1];
  out.edges = t; out.bins = t.slice(1).map(function () { return 0; });
  vals.forEach(function (v) { var i = 0; while (i < out.bins.length - 1 && v >= t[i + 1]) i++; out.bins[i]++; });       // the last bar holds its upper end too
  out.median = quantile(vals, 0.5); out.low = quantile(vals, 0.25); out.high = quantile(vals, 0.75);
}
/** The items inside each group, smallest first, with their quartiles: box plot, violin and ridgeline. Dates stand in their order. */
function spread(c: any, most: number) {
  var out = c.out, name = namer(c, c.by[0]), inner = namer(c, c.b.split), own = c.stand(c.by[0]);
  var it: any[] = Array.from(c.groupBy(c.rows, c.by[0], c.onTime ? c.grain : '') as Map<string, any[]>).map(function (g, nr) {
    var pts: any[] = Array.from(c.groupBy(g[1], c.b.split) as Map<string, any[]>).map(function (p) { return { t: inner(p[0]), v: c.value(p[1]) }; }).filter(function (p) { return p.v !== null; }).sort(function (a, b) { return a.v - b.v; });
    if (!pts.length) return null;
    var v = pts.map(function (p) { return p.v; }), med = quantile(v, 0.5);
    return { k: g[0], t: c.onTime ? c.F.date(g[0], c.grain) : name(g[0]), n: v.length, q1: quantile(v, 0.25), med: med, q3: quantile(v, 0.75), pts: pts, vals: v, v: med, nr: nr };
  }).filter(Boolean).sort(c.onTime ? function (a: any, b: any) { return c.byText(a.k, b.k); } : c.byValue);
  var max = c.b.top || most; if (it.length > max) { c.notes.unshift(c.onTime ? c.W('the latest') + ' ' + max : c.F.topOf(max, it.length)); it = c.onTime ? it.slice(-max) : it.slice(0, max); }
  if (c.b.sort === 'label') it.sort(function (a, b) { return c.byText(a.k, b.k); }); else if (c.b.sort === 'data') it.sort(function (a, b) { return a.nr - b.nr; }); else if (own && !c.b.sort) it.sort(function (a, b) { return own(a.k, b.k); });
  out.items = it; out.empty = !it.length;
}
function box(c: any) {
  spread(c, 12);
  c.out.items.forEach(function (x: any) {
    var reach = 1.5 * (x.q3 - x.q1), inside = x.vals.filter(function (n: number) { return n >= x.q1 - reach && n <= x.q3 + reach; });
    x.lo = inside[0]; x.hi = inside[inside.length - 1]; x.outs = x.pts.filter(function (p: any) { return p.v < x.q1 - reach || p.v > x.q3 + reach; });
  });
}
/** How close together the values lie, at `steps` places from the smallest to the largest: a smooth histogram (Gaussian kernel, the
 *  width by Silverman's rule). It ends where the values end: it never shows values that nobody has. */
function density(sorted: number[], steps: number): [number, number][] {
  var n = sorted.length, lo = sorted[0], hi = sorted[n - 1], mean = sorted.reduce(function (s, x) { return s + x; }, 0) / n, sd = Math.sqrt(sorted.reduce(function (s, x) { return s + (x - mean) * (x - mean); }, 0) / Math.max(1, n - 1)), iqr = (quantile(sorted, 0.75) - quantile(sorted, 0.25)) / 1.34;
  var wide = 0.9 * (Math.min(sd, iqr || sd) || sd) * Math.pow(n, -0.2), out: [number, number][] = [];
  if (!(wide > 0) || hi === lo) return [];
  for (var i = 0; i < steps; i++) { var x = lo + (hi - lo) * i / (steps - 1), y = 0; for (var k = 0; k < n; k++) { var u = (x - sorted[k]) / wide; if (u > -5 && u < 5) y += Math.exp(-u * u / 2); } out.push([x, y / (n * wide * Math.sqrt(2 * Math.PI))]); }
  return out;
}
/** Fewer than this many items have no shape: they are shown as dots. */
var SHAPE = 8;
function curves(most: number) {
  return function (c: any) {
    spread(c, most);
    c.out.items.forEach(function (x: any) { x.lo = x.vals[0]; x.hi = x.vals[x.n - 1]; x.curve = x.n < SHAPE ? [] : density(x.vals, 48); });
  };
}

/* ── three axes ────────────────────────────────────────────────────────── */
/** One point per item at three metrics; "split" gives the points a colour. */
function scatter3d(c: any) {
  var out = c.out, name = namer(c, c.by[0]), group = c.b.split ? namer(c, c.b.split) : null, seen: Dict = {}, lost = 0;
  var it: any[] = Array.from(c.groupBy(c.rows, c.by[0]) as Map<string, any[]>).map(function (g) {
    var p = c.b.metrics.map(function (m: string) { return c.value(g[1], m); }), s = c.b.split ? g[1][0][c.b.split] : null;
    return { k: g[0], t: name(g[0]), p: p, g: c.b.split ? (s === null || s === undefined || s === '' ? '(empty)' : String(s)) : '', v: p[2] };
  }).filter(function (x) { if (x.p.every(function (n: any) { return n !== null; })) return true; lost++; return false; });
  var max = c.b.top || 400; if (it.length > max) { c.notes.unshift(c.F.topOf(max, it.length)); it = it.sort(c.byValue).slice(0, max); }
  if (lost) c.notes.push(lost + ' ' + c.W('without a value left out'));
  if (group) {
    it.forEach(function (x) { seen[x.g] = (seen[x.g] || 0) + 1; });
    var gs: any[] = Object.keys(seen).map(function (k) { return { k: k, t: group!(k), v: seen[k] }; }).sort(c.byValue), pal = c.X.palette(c.b.split);
    gs.sort(function (a, b) { return (pal[a.k] || 99) - (pal[b.k] || 99); });
    if (gs.length > 5) { var rest = gs.slice(4).map(function (g) { return g.k; }); gs = gs.slice(0, 4).concat({ k: '', t: c.W('Other'), other: true }); it.forEach(function (x) { if (rest.indexOf(x.g) >= 0) x.g = ''; }); }
    paint(c, c.b.split, gs); out.groups = gs;
    it.forEach(function (x) { x.colour = gs.filter(function (g) { return g.k === x.g; })[0].colour; });
  }
  out.items = it; out.empty = !it.length;
}
/** The height of one number over two axes. Both keep their order: dates and numbers from low to high, words as the query returns them. */
function surface(c: any) {
  var out = c.out, side = function (col: string, date: boolean) {
    var m = c.groupBy(c.rows, col, date ? c.grain : '') as Map<string, any[]>, k = Array.from(m.keys()), name = namer(c, col), own = c.stand(col), sorted = date || k.every(function (x) { return x !== '' && !isNaN(Number(x.replace(/[:-]/g, ''))); });
    if (own) k.sort(own); else if (sorted || c.b.sort === 'label') k.sort(c.byText);
    if (k.length > 40) { c.notes.unshift(c.F.topOf(40, k.length)); k = k.slice(-40); }
    return { k: k, t: k.map(function (x) { return date ? c.F.date(x, c.grain) : name(x); }) };
  };
  var a = side(c.by[0], c.onTime), b = side(c.b.split, false), cell = new Map<string, any[]>();
  c.rows.forEach(function (r: any) { var x = c.onTime ? c.levelOf(r[c.by[0]], c.grain) : r[c.by[0]], id = JSON.stringify([x === null || x === undefined || x === '' ? '(empty)' : String(x), r[c.b.split] === null || r[c.b.split] === undefined || r[c.b.split] === '' ? '(empty)' : String(r[c.b.split])]), l = cell.get(id); if (l) l.push(r); else cell.set(id, [r]); });
  out.xs = a; out.ys = b; out.z = a.k.map(function (x) { return b.k.map(function (y) { var l = cell.get(JSON.stringify([x, y])); return l ? c.value(l) : null; }); });
  out.empty = a.k.length < 2 || b.k.length < 2;
}

/* ── layers: what is drawn over a chart to explain it ──────────────────── */
/** A layer as an author writes it → what layers() reads: "average" · "median" · "trend" · "moving_average:3" · { value } · { from, to } ·
 *  { at, until }, each with a "label". undefined = none of them. */
function layerOf(l: any): Dict | undefined {
  if (typeof l === 'string') { var m = /^moving_average(?::(\d{1,2}))?$/.exec(l); return l === 'average' || l === 'median' || l === 'trend' ? { kind: l } : m ? { kind: 'moving', n: m[1] ? +m[1] : 3 } : undefined; }
  if (!l || typeof l !== 'object' || Array.isArray(l)) return undefined;
  var keys = Object.keys(l).filter(function (k) { return k !== 'label'; }).sort().join(), num = function (x: any) { return typeof x === 'number' && isFinite(x); }, day = function (x: any) { return typeof x === 'string' && /^\d{4}-\d\d-\d\d$/.test(x) && !isNaN(Date.parse(x)); };
  if (keys === 'value' && num(l.value)) return { kind: 'value', value: l.value, label: l.label || '' };
  if (keys === 'from,to' && num(l.from) && num(l.to) && l.from < l.to) return { kind: 'range', from: l.from, to: l.to, label: l.label || '' };
  if ((keys === 'at' || keys === 'at,until') && day(l.at) && (l.until === undefined || (day(l.until) && l.until >= l.at))) return { kind: 'at', at: l.at, until: l.until || '', label: l.label || '' };
  return undefined;
}
var middle = function (a: number[]) { return a.reduce(function (s, x) { return s + x; }, 0) / a.length; };
/** The straight line through the points (least squares), and how much of the scatter it explains. */
function fit(pts: [number, number][]) {
  if (pts.length < 3) return null;
  var mx = middle(pts.map(function (p) { return p[0]; })), my = middle(pts.map(function (p) { return p[1]; })), sxx = 0, sxy = 0, syy = 0;
  pts.forEach(function (p) { sxx += (p[0] - mx) * (p[0] - mx); sxy += (p[0] - mx) * (p[1] - my); syy += (p[1] - my) * (p[1] - my); });
  return sxx ? { a: my - sxy / sxx * mx, b: sxy / sxx, r2: syy ? sxy * sxy / (sxx * syy) : 0 } : null;
}
/** b.layers → out.layers, ready to draw: { t: 'h', v } a level · { t: 'band', from, to } · { t: 'path', of, values } a line over the
 *  same axis · { t: 'at', i, j } a date or a span of dates · { t: 'fit' } the line through a scatter. A period that still runs counts
 *  in none of them. at(date) → its place on the axis, or -1. */
function layers(b: any, out: any, W: (s: string) => string, at: (d: string, end?: boolean) => number) {
  var list: any[] = [], add = function (x: any) { list.push(x); };
  var done = function (vals: any[]) { return vals.map(function (v, i) { return i === out.partial ? null : v; }); }, known = function (vals: any[]) { return done(vals).filter(function (v) { return v !== null && v !== undefined; }); };
  var main = out.series ? (out.totals && out.chart === 'stacked' ? out.totals : out.series[0].values) : out.items ? out.items.filter(function (x: any) { return !x.other; }).map(function (x: any) { return x.v; }) : [];
  (b.layers || []).forEach(function (l: any) {
    var word = l.label || '', vals = known(main);
    if (l.kind === 'value') add({ t: 'h', v: l.value, name: word });
    else if (l.kind === 'range') add({ t: 'band', from: l.from, to: l.to, name: word });
    else if (l.kind === 'at') { var i = at(l.at), j = l.until ? at(l.until, true) : i; if (l.until && i < 0 && j >= 0) i = 0; if (i >= 0 && j >= i) add({ t: 'at', i: i, j: j, name: word }); }
    else if (out.chart === 'scatter') {
      var xs = out.items.map(function (p: any) { return p.x; }), ys = out.items.map(function (p: any) { return p.y; }), up2 = function (p: number, q: number) { return p - q; };
      if (l.kind === 'trend') { var f = fit(out.items.map(function (p: any) { return [p.x, p.y]; })); if (f) add(Object.assign({ t: 'fit', name: W('trend') }, f)); }
      else if (xs.length > 1) add(l.kind === 'average' ? { t: 'cross', x: middle(xs), y: middle(ys), name: W('average') } : { t: 'cross', x: quantile(xs.slice().sort(up2), 0.5), y: quantile(ys.slice().sort(up2), 0.5), name: W('median') });
    } else if (l.kind === 'average') { if (vals.length > 1) add({ t: 'h', v: middle(vals), name: W('average'), own: true }); }
    else if (l.kind === 'median') { if (vals.length > 1) add({ t: 'h', v: quantile(vals.slice().sort(up), 0.5), name: W('median'), own: true }); }
    else if (out.series) out.series.forEach(function (s: any, n: number) {
      if (s.before || s.other || (n && !b.split)) return;
      var v = done(out.chart === 'stacked' ? main : s.values); if (out.chart === 'stacked' && n) return;
      if (l.kind === 'trend') { var pts: [number, number][] = []; v.forEach(function (x, i) { if (x !== null) pts.push([i, x]); }); var f = fit(pts); if (f) add({ t: 'path', kind: 'trend', of: n, name: W('trend'), values: v.map(function (x, i) { return i < pts[0][0] || i > pts[pts.length - 1][0] ? null : f!.a + f!.b * i; }) }); }
      else { var k = l.n || 3; add({ t: 'path', kind: 'moving', of: n, name: W('moving average') + ' (' + k + ')', values: v.map(function (x, i) { var part = v.slice(i - k + 1, i + 1); return i < k - 1 || part.some(function (y) { return y === null; }) ? null : middle(part); }) }); }
    });
  });
  if (list.length) out.layers = list;
}

/* ── ranks over time ───────────────────────────────────────────────────── */
function bump(c: any) {
  var out = c.out, axis = c.onTime ? c.keys.slice() : Array.from((c.groupBy(c.rows, c.by[0]) as Map<string, any[]>).keys()), name = namer(c, c.b.split);
  var gs: any[] = Array.from(c.groupBy(c.rows, c.b.split) as Map<string, any[]>).map(function (g) { var m = c.groupBy(g[1], c.by[0], c.onTime ? c.grain : ''); return { k: g[0], t: name(g[0]), values: axis.map(function (a: any) { return c.value(m.get(a) || []); }), ranks: [] as any[] }; });
  axis.forEach(function (a: any, i: number) {
    var here = gs.filter(function (g) { return g.values[i] !== null; }).sort(function (x, y) { return y.values[i] - x.values[i] || c.byText(x.k, y.k); });
    gs.forEach(function (g) { g.ranks[i] = null; }); here.forEach(function (g, n) { g.ranks[i] = n + 1; });
  });
  var end = axis.length - 1, max = c.b.top || 6, last = function (g: any) { return g.ranks[end] || 1e6; };
  gs.sort(function (a, b) { return last(a) - last(b); });
  if (gs.length > max) { c.notes.unshift(c.F.topOf(max, gs.length)); gs = gs.slice(0, max); }
  paint(c, c.b.split, gs);
  out.series = gs; out.axis = axis; out.onTime = c.onTime; out.empty = !axis.length || !gs.length;
  if (c.onTime && axis.length) c.text.now = c.F.span(axis[0], axis[end], c.grain);
}

/* ── days, plans, places ───────────────────────────────────────────────── */
/** Every day from the first to the last, at most the last 53 weeks; a day without rows has no value. */
function calendar(c: any) {
  var out = c.out, m = c.groupBy(c.rows, c.by[0], 'day') as Map<string, any[]>, days = Array.from(m.keys()).filter(function (k) { return /^\d{4}-\d{2}-\d{2}$/.test(k); }).sort();
  out.empty = !days.length; if (out.empty) return;
  var last = ms(days[days.length - 1]), first = Math.max(ms(days[0]), last - 370 * DAY);
  out.items = []; for (var t = first; t <= last; t += DAY) { var k = iso(t); out.items.push({ k: k, v: c.value(m.get(k) || []) }); }
  c.text.now = c.F.span(iso(first), iso(last), 'day');
}
function gantt(c: any) {
  var out = c.out, name = namer(c, c.by[0]), lost = 0, it: any[] = [];
  (c.groupBy(c.rows, c.by[0]) as Map<string, any[]>).forEach(function (rows, k) {
    var from = '', to = ''; rows.forEach(function (r) { var a = c.isoDay(r[c.b.time]), z = c.isoDay(r[c.b.end]) || a; if (a && (!from || a < from)) from = a; if (z && z > to) to = z; });
    if (!from || to < from) { lost++; return; }
    it.push({ k: k, t: name(k), from: from, to: to, v: c.value(rows) });
  });
  if (c.b.sort === 'label') it.sort(function (a, b) { return c.byText(a.k, b.k); }); else if (c.b.sort !== 'data') it.sort(function (a, b) { return a.from < b.from ? -1 : a.from > b.from ? 1 : a.to < b.to ? -1 : 1; });
  var max = c.b.top || 40; if (it.length > max) { c.notes.unshift(c.F.topOf(max, it.length)); it = it.slice(0, max); }
  if (lost) c.notes.push(lost + ' ' + c.W('without dates left out'));
  out.items = it; out.empty = !it.length; if (out.empty) return;
  out.from = it.reduce(function (a, x) { return x.from < a ? x.from : a; }, it[0].from); out.to = it.reduce(function (a, x) { return x.to > a ? x.to : a; }, it[0].to);
  out.today = c.today; c.text.now = c.F.span(out.from, out.to, 'day');
}
function map(c: any) {
  var out = c.out, name = namer(c, c.by[0]), lost = 0, n = function (v: any) { return v === null || v === undefined || v === '' ? NaN : Number(v); }, it: any[] = [];
  (c.groupBy(c.rows, c.by[0]) as Map<string, any[]>).forEach(function (rows, k) {
    var ok = rows.map(function (r) { return [n(r[c.b.lat]), n(r[c.b.lon])]; }).filter(function (p) { return Math.abs(p[0]) <= 85 && Math.abs(p[1]) <= 180; }), v = c.value(rows);
    if (!ok.length || v === null) { lost++; return; }
    var mean = function (i: number) { return ok.reduce(function (s, p) { return s + p[i]; }, 0) / ok.length; };
    it.push({ k: k, t: name(k), lat: mean(0), lon: mean(1), v: v });
  });
  if (lost) c.notes.push(lost + ' ' + c.W('without a place left out'));
  out.items = it.sort(c.byValue); out.empty = !it.length;
}
/** One row per item: its last periods as a small line, its value now, and the change. */
function sparktable(c: any) {
  var out = c.out, col = c.by[0], name = namer(c, col), now = c.groupBy(c.rows, col) as Map<string, any[]>, was = c.groupBy(c.rBefore, col) as Map<string, any[]>, over = c.groupBy(c.kept, col) as Map<string, any[]>;
  var keys = c.keys.filter(function (k: string) { return !c.now || k <= c.now; }).slice(-12), own = c.stand(col);
  var it: any[] = Array.from(now).map(function (g) {
    var m = c.groupBy(over.get(g[0]) || [], c.T, c.grain) as Map<string, any[]>;
    return { k: g[0], t: name(g[0]), v: c.value(g[1]), all: c.b.metrics.map(function (id: string) { return c.value(g[1], id); }), b: c.kind ? c.value(c.kind === 'metric' ? g[1] : was.get(g[0]) || [], c.kind === 'metric' ? c.other : undefined) : null,
      spark: keys.map(function (k: string) { return { k: k, v: c.value(m.get(k) || []) }; }) };
  }).sort(c.byValue);
  if (c.b.sort === 'asc') it.reverse();
  var max = c.b.top || 10; if (it.length > max) { c.notes.unshift(c.F.topOf(max, it.length)); it = it.slice(0, max); }
  if (c.b.sort === 'label') it.sort(function (a, b) { return c.byText(a.k, b.k); }); else if (own && !c.b.sort) it.sort(function (a, b) { return own(a.k, b.k); });
  out.items = it; out.empty = !it.length;
}

/* ── what is made of the series rows.ts has built ──────────────────────── */
/** Each value and all before it. The line ends with its last value: the months ahead stay open. */
function cumulative(out: any) {
  out.series.forEach(function (s: any) {
    var sum = 0, last = -1; s.values.forEach(function (v: any, i: number) { if (v !== null) last = i; });
    s.values = s.values.map(function (v: any, i: number) { return i > last ? null : (sum += v || 0); });
  });
  out.chart = 'line';
}
/** Every column is 100 %: the amounts stay for the tooltip. */
function shares(out: any) {
  out.series.forEach(function (s: any) { s.raw = s.values; s.values = s.values.map(function (v: any, i: number) { return v === null || !out.totals[i] ? null : v / out.totals[i]; }); });
  out.rawMetric = out.metric; out.metric = Object.assign({}, out.metric, { format: 'pct' }); out.rawTotals = out.totals; out.totals = null; out.chart = 'stacked';
}

var OWN: Dict = { treemap: parts([6, 9], true), sunburst: parts([6, 7, 6], true), tree: parts([7, 7, 7, 7], false), sankey: sankey, histogram: histogram, box: box, violin: curves(12), ridge: curves(24), scatter3d: scatter3d, surface: surface, bump: bump, calendar: calendar, gantt: gantt, map: map, sparktable: sparktable };
var AFTER: Dict = { cumulative: cumulative, share: shares };

export = { OWN: OWN, AFTER: AFTER, quantile: quantile, density: density, fit: fit, layers: layers, layerOf: layerOf };
