/* viz/viz.ts — Dixi's data renderer: draws a view (shelves + aggregated groups) as SVG / HTML.
 *
 * Used by the Explore canvas today; dashboards and published reports use the same renderer when their blocks get
 * data (v4, A3). Pure: same input → same output, no DOM access, no globals read. Colours of text, grid and lines
 * come from CSS variables (--text, --muted, --line) so it follows the page theme, light or dark.
 *
 * Input — a view model:
 *   { shelves: { cols, rows, color, size, label, detail, tooltip }   arrays of pills
 *       pill = { id, kind: 'd'|'m', label, level?, fmt?: 'number'|'money'|'pct', calc?: 'run'|'pct'|'diff'|'pdiff'|'rank', sort? }
 *     groups: [{ v: { pillId: value }, m: { pillId: number }, n?: rows }]
 *     mark: 'auto'|'bar'|'line'|'area'|'circle'|'square'|'text'|'pie'|'treemap'|'box'|'map'|'dual'|'funnel'|'sunburst'|'areas'|
 *           'cohort' (retention.js)|'gantt' (timeline.js)|'waterfall'|'steps'|'bullet'|'gauge' (steps.js; 'funnel' is the funnel plot, 'steps' the conversion funnel), labels: bool, fit: 'width'|'entire'|'standard',
 *     totals: bool, grand?: { m: { pillId: number }, byCol?: { colKey: { pillId: number } } }, analytics: [{ t, v? }],
 *     today?, from? (ISO days: which periods are not finished, for control limits), shapes? (areas of a filled map: marks.js),
 *     width, height, domains?: { pillId: [values in colour order] }, style?: how a person formatted this chart, pal?: the colours of the theme of its dashboard (style.ts) }
 * Output — { html, type, label, marks: [group], nMarks, legend, below: the legend goes under the drawing }. Marks carry data-k="<index into marks>".
 * Browser: window.DixiViz (needs window.DixiQuery, window.DixiLook, window.DixiStyle, window.DixiMarks, window.DixiSteps, window.DixiCohortChart, window.DixiTimeline, window.DixiTrend and window.DixiForecast). Node: require('./viz/viz.js'). */
import type { Forecast, Axis, Category, DrawContext, Drawing, Fit, Group, Shelves, TrendX, Value, ViewModel, VizPill } from '../types/view.js';
import type { Dict } from '../types/core.js';
interface TextOptions { size?: number; ink?: any; anchor?: string; weight?: number; fill?: string; halo?: any; rot?: number }
import Q = require('../query/engine.js');
import L = require('../query/look.js');
import S = require('./style.js');
import X = require('./marks.js');
import Y = require('./steps.js');
import O = require('./retention.js');
import N = require('./timeline.js');
import R = require('./trend.js');
import F = require('./forecast.js');

var COLORS = ['#4C3FE0', '#FF6A3D', '#1f9d63', '#e0a100', '#7B70FF', '#3aa3c9', '#8a94ad', '#d9467a', '#5b8c2a', '#a0522d', '#2f6db3', '#b07ce8', '#c98b00', '#4aa89a', '#e05050'];
var ACCENT = '#FF6A3D';

function esc(s: any) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' } as Dict<string>)[c]; }); }
function isM(p: VizPill) { return p.kind === 'm'; }
function fmtV(v: any, k: string | undefined) {
  if (v === null || v === undefined || !isFinite(v)) return '—';
  if (k === 'pct') return (v * 100).toFixed(1) + '%';
  if (k === 'int') return '#' + Math.round(v);
  if (L.isDuration(k)) return L.duration(v, k);
  var a = Math.abs(v), s = v < 0 ? '-' : '', p = k === 'money' ? '$' : '';
  if (a >= 1e9) return s + p + (a / 1e9).toFixed(2) + 'B'; if (a >= 1e6) return s + p + (a / 1e6).toFixed(2) + 'M';
  if (a >= 1e3) return s + p + (a / 1e3).toFixed(1) + 'K';
  return s + p + (Math.round(a * 100) / 100).toLocaleString('en-US');
}
function pfmt(p: VizPill) { return p.calc === 'pct' || p.calc === 'pdiff' ? 'pct' : p.calc === 'rank' ? 'int' : (p.fmt || 'number'); }
/** Does the format of the chart write the numbers of this measure? 0:04:35 and «#3» have a form of their own. */
function counted(p: VizPill) { var k = pfmt(p); return !!p.st && k !== 'int' && !L.isDuration(k) && S.counts(p.st); }
/** A value of a measure: as the format of the chart writes it, else as always. Everything a drawing works out itself (a share, a change) stays as it is. */
function num(p: VizPill, v: any) { return counted(p) ? S.number(p.st!, v, pfmt(p)) : fmtV(v, pfmt(p)); }
function dimLabel(p: VizPill, v: Value) { return p.bin ? Q.binLabel(p.bin, v) : p.level ? Q.levelLabel(v, p.level) : v === null || v === undefined || v === '' ? '(empty)' : String(v); }
function title(p: VizPill) { return (p.calc ? Q.CALCS[p.calc] + ' of ' : '') + p.label; }
// On screen, names and values of the user's data stand among words of Dixi. They are marked, so that the language layer
// (dixi-i18n.js) translates the words only; without that layer the marks do not exist. bare() = the text without marks.
function lang() { return (typeof window !== 'undefined' && window.DIXI_I18N) || null; }
function own(s: any) { var l = lang(); return l ? l.own(s) : String(s == null ? '' : s); }
function part(s: any) { var l = lang(); return l ? l.part(s) : String(s); }
function bare(s: any) { var l = lang(); return l ? l.bare(s) : String(s); }
function shown(s: any) { var l = lang(); return l ? l.t(s) : String(s); }
var MONTH = new RegExp('\\b(' + Q.MON.join('|') + ')\\b');
/** A value of a dimension, as people read it; n = at most this many letters. */
function said(p: VizPill, v: Value, n?: number) {
  var s = dimLabel(p, v);
  if (p.level || s === '(empty)') return part(s.replace(MONTH, function (m) { return part(m); }));
  return own(n && s.length > n ? s.slice(0, n) : s);
}
function named(p: VizPill) { return p.said || own(p.label); }
function head(p: VizPill) { return p.calc ? part(part(Q.CALCS[p.calc]) + ' of ' + part(named(p))) : named(p); }
function wide(p: VizPill, v: Value) { return p.level ? shown(said(p, v)).length : dimLabel(p, v).length; }
function T(x: number | string, y: number | string, s: any, o?: TextOptions) {
  o = o || {};
  return '<text x="' + x + '" y="' + y + '" font-size="' + (o.size || 11) + '" class="' + (o.ink ? 'vz-ink' : 'vz-mu') + '" text-anchor="' + (o.anchor || 'start') + '"'
    + (o.weight ? ' font-weight="' + o.weight + '"' : '') + (o.fill || o.halo ? ' style="' + (o.fill ? 'fill:' + o.fill : '') + (o.halo ? ';paint-order:stroke;stroke:var(--surface,#fff);stroke-width:3px;stroke-linejoin:round' : '') + '"' : '') + (o.rot ? ' transform="rotate(' + o.rot + ' ' + x + ' ' + y + ')"' : '') + '>' + esc(s) + '</text>';
}
/** A mark of an axis; the marks of a duration read alike. */
function tickV(ax: Axis, t: number, p: VizPill): string {
  var k = pfmt(p), st = counted(p) ? p.st! : null, w = function (v: number) { return st ? S.number(st, v, k, true) : fmtV(v, k); }; if (L.isDuration(k)) return L.tick(t, k, ax.ticks);
  if (!ax.fine || k === 'int' || new Set(ax.ticks.map(w)).size === ax.ticks.length) return w(t);
  // Marks so close that they would read the same: in full, with the decimals of their step.
  var by = k === 'pct' ? 100 : 1, step = (ax.ticks[1] - ax.ticks[0]) * by, d = 0; while (d < 8 && Math.abs(step * Math.pow(10, d) - Math.round(step * Math.pow(10, d))) > 1e-6) d++;
  var pre = k === 'pct' ? '' : st && st.prefix !== undefined ? st.prefix : k === 'money' && !(st && st.unit !== undefined) ? '$' : '';
  return (t < 0 ? '-' : '') + pre + Math.abs(t * by).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }) + (k === 'pct' ? '%' : '');
}
/** The room for the marks of an axis: as always, or more when the format of the chart writes long numbers. */
function side(p: VizPill, lo: number, hi: number, fine?: boolean) {
  if (!fine && !counted(p)) return 72;
  var w = 0; for (var n = 2; n < 9; n++) { var a: Axis = nice(lo, hi, n, p); a.fine = fine; a.ticks.forEach(function (t) { w = Math.max(w, tickV(a, t, p).length); }); }
  return Math.max(72, 12 + 5.8 * w);
}
function nice(lo: number, hi: number, n?: number, pill?: VizPill) {
  n = n || 5; if (!(hi > lo)) hi = lo + 1;
  var span = hi - lo, step0 = span / n, p = Math.pow(10, Math.floor(Math.log10(step0))), e = step0 / p;
  var k = pill && pfmt(pill), step = k && L.isDuration(k) ? L.stepOf(step0, k) : (e <= 1 ? 1 : e <= 2 ? 2 : e <= 2.5 ? 2.5 : e <= 5 ? 5 : 10) * p;
  var a = Math.floor(lo / step) * step, b = Math.ceil(hi / step) * step, t = [];
  for (var v = a; v <= b + step / 2; v += step) t.push(+v.toFixed(10));
  return { lo: a, hi: b, ticks: t };
}
/** The scale of a number: from pale to the main color, Dixi's own or that of a theme. */
var PALE = [228, 225, 252], FULL = [76, 63, 224], rgbOf = function (c: string) { return [1, 3, 5].map(function (i) { return parseInt(c.slice(i, i + 2), 16); }); };
function seq(v: number, lo: number, hi: number, pal?: string[] | null) { var t = hi > lo ? Math.max(0, Math.min(1, (v - lo) / (hi - lo))) : 1, a = pal ? rgbOf(S.shade(pal[0], 0.85)) : PALE, b = pal ? rgbOf(pal[0]) : FULL; return 'rgb(' + a.map(function (x, i) { return Math.round(x + (b[i] - x) * t); }).join(',') + ')'; }
function uniq<A>(a: A[]) { var s = new Set(), o: A[] = []; a.forEach(function (x) { var k = JSON.stringify(x); if (!s.has(k)) { s.add(k); o.push(x); } }); return o; }
function cmp(a: any, b: any) { return Q.compare(a, b); }
/** How the values of a field stand: in the order the model gives them, else A → Z and by date. */
function cmpOf(p?: VizPill | null) { return L.comparer(p && p.order); }

/** On an axis from left to right: every how many marks one is written, so that long numbers of a format do not touch. w: its width. */
function thin(p: VizPill, ax: Axis, w: number) {
  if (!ax.fine && !counted(p)) return 1;
  return Math.ceil((5.8 * Math.max.apply(null, ax.ticks.map(function (t) { return tickV(ax, t, p).length; })) + 8) / Math.max(1, w / Math.max(1, ax.ticks.length - 1)));
}
function clip(s: string, most: number) { return s.length > most ? s.slice(0, Math.max(1, most - 1)) + '…' : s; }
type Spot = [number, number, string];                  // x, y and the anchor of a text
/** Texts of a formatted chart never lie on each other: each is written at the first of its places that is free, inside the box, or not at all.
 *  keep: a place that is taken; soft: one that a text leaves alone when it can (a mark). must: 1 = also on a mark, 2 = in any case. */
function placer(x0: number, y0: number, x1: number, y1: number) {
  var used: number[][] = [], marks: number[][] = [], hits = function (b: number[]) { return function (u: number[]) { return b[0] < u[2] && b[2] > u[0] && b[1] < u[3] && b[3] > u[1]; }; };
  return { soft: function (b: number[]) { marks.push(b); }, keep: function (b: number[]) { used.push(b); },
    put: function (t: string, spots: Spot[], o: TextOptions, must?: number) {
      var w = shown(t).length * (o.weight ? 6.2 : 5.8), at = spots.map(function (p) {
        var x = p[2] === 'middle' ? Math.max(x0 + w / 2, Math.min(x1 - w / 2, p[0])) : p[0], l = p[2] === 'start' ? x : p[2] === 'end' ? x - w : x - w / 2; return { x: x, p: p, b: [l, p[1] - 9, l + w, p[1] + 2] }; });
      var free = at.filter(function (a) { return a.b[0] >= x0 - 1 && a.b[2] <= x1 + 1 && a.b[1] >= y0 && a.b[3] <= y1 && !used.some(hits(a.b)); });
      var a = free.filter(function (c) { return !marks.some(hits(c.b)); })[0] || (must ? free[0] : null) || (must === 2 ? at[0] : null); if (!a) return '';
      used.push(a.b); return T(a.x, a.p[1], t, Object.assign({ size: 10 }, o, { anchor: a.p[2] }));
    } };
}
/** Which drawing a view resolves to (also what Show Me marks as «current»). */
function resolve(vm: ViewModel) {
  var sh = vm.shelves, all = ([] as VizPill[]).concat(sh.cols, sh.rows, sh.color, sh.size, sh.label, sh.tooltip, sh.detail);
  if (!all.length) return 'empty';
  if (['pie', 'treemap', 'box', 'map', 'dual', 'funnel', 'sunburst', 'areas', 'waterfall', 'steps', 'bullet', 'gauge', 'cohort', 'gantt'].indexOf(vm.mark) >= 0) return vm.mark;
  if (vm.mark === 'text' || vm.mark === 'square') return 'table';
  var cM = sh.cols.filter(isM), rM = sh.rows.filter(isM);
  if (cM.length && rM.length) return 'scatter';
  if (!all.some(function (p) { return !isM(p); }) && vm.mark === 'auto' && !cM.length && !rM.length) return 'kpi';
  if (!cM.length && !rM.length) return all.some(function (p) { return !isM(p); }) ? 'table' : 'kpi';
  if (!all.some(function (p) { return !isM(p); }) && vm.mark === 'auto') return 'kpi';
  return cM.length ? 'h' : 'v';
}

/* ── the format of a chart (viz/style.ts) ── */
/** The fields of the axis with the names; do its places follow each other in time? */
function catOf(sh: Shelves, horiz: boolean) { return (horiz ? sh.rows.concat(sh.cols) : sh.cols.concat(sh.rows)).filter(function (p) { return !isM(p); }); }
function onTime(catP: VizPill[]) { return catP.length > 0 && Q.LEVELS.indexOf(catP[catP.length - 1].level!) >= 0; }
/** What a view draws, by its name in viz/style.ts, and what it is about. by: the field whose values Highlight names — the one that gives the
 *  colors, else the one that gives the marks their names. */
function facts(vm: ViewModel) {
  var sh = vm.shelves, type = resolve(vm), dim = function (p: VizPill) { return !isM(p); }, cp = sh.color.filter(dim)[0], cm = sh.color.filter(isM)[0], co = vm.cohort, axis = type === 'h' || type === 'v', catP = catOf(sh, type === 'h');
  var kind = !axis ? type : type === 'h' ? (vm.mark === 'auto' || vm.mark === 'bar' ? 'bar' : 'circle') : vm.mark === 'auto' ? (onTime(catP) ? 'line' : 'bar') : vm.mark, last = function (a: VizPill[]) { return a[a.length - 1]; };
  var all = ([] as VizPill[]).concat(sh.cols, sh.rows, sh.color, sh.size, sh.label, sh.tooltip, sh.detail), has = function (l: string[]) { return l.indexOf(kind) >= 0; };
  var by = kind === 'sunburst' ? splitBy(sh, ['color', 'cols', 'rows', 'detail', 'label', 'size', 'tooltip'], [])[0] : has(['bar', 'line', 'circle', 'scatter', 'pie', 'treemap', 'funnel']) && cp ? cp
    : has(['bar', 'circle']) ? last(catP) : kind === 'scatter' ? splitBy(sh, ['label', 'detail', 'tooltip', 'size', 'cols', 'rows'], [])[0] : kind === 'pie' ? all.filter(dim)[0] : has(['treemap', 'funnel']) ? last(dimsOf(sh)) : undefined;
  var ks = kind === 'cohort' ? (co && !co.num ? ['pct'] : []).concat(co && co.curve && !co.num ? [] : [co && co.m ? pfmt(co.m) : 'number']) : all.filter(isM).map(pfmt);
  var amount = ks.some(function (k) { return k !== 'pct' && k !== 'int' && !L.isDuration(k); }), pct = !amount && ks.indexOf('pct') >= 0;
  return { kind: '=' + kind, by: by, about: { split: !!cp, scale: !!cm && has(['bar', 'line', 'area', 'circle', 'dual', 'scatter', 'treemap']), many: axis && (type === 'h' ? sh.cols : sh.rows).filter(isM).length > 1,
    pct: pct, duration: !amount && !pct, plain: !by, mute: kind === 'kpi' && !(vm.kpi && vm.kpi.line) } };
}
/** The same view with the format on its measures, so that every number of them is written alike. A prefix and a unit speak about the measure
 *  the chart is drawn from: beside sales in €, a number of orders is not in €. */
function dress(vm: ViewModel, st: Dict): ViewModel {
  if (!S.counts(st)) return vm;
  var h = vm.shelves, size = ['pie', 'treemap', 'sunburst'].indexOf(vm.mark) >= 0 ? h.size.concat(h.label) : [], one = size.concat(resolve(vm) === 'scatter' ? h.rows : [], h.cols, h.rows, h.color, h.size, h.label, h.tooltip, h.detail).filter(function (p) { return isM(p) && counted(Object.assign({}, p, { st: st })) && pfmt(p) !== 'pct'; })[0];
  var rest = Object.assign({}, st); delete rest.prefix; delete rest.unit;
  var on = function (p: VizPill): VizPill { return isM(p) ? Object.assign({}, p, { st: !one || pfmt(p) === pfmt(one) ? st : rest }) : p; }, sh = {} as Shelves; (Object.keys(vm.shelves) as (keyof Shelves)[]).forEach(function (k) { sh[k] = vm.shelves[k].map(on); });
  return Object.assign({}, vm, { shelves: sh, cohort: vm.cohort && vm.cohort.m ? Object.assign({}, vm.cohort, { m: on(vm.cohort.m) }) : vm.cohort });
}
/** What the panel of a chart can offer: { kind, options, values }. options: see viz/style.ts, none for a view that cannot be drawn. values: the
 *  ones Highlight can name, as text (v) and as people read them (name), in the order of the drawing — from the rows on the screen, nothing else. */
function can(vm: ViewModel) {
  var f = facts(vm), by = f.by, none = !(vm.groups || []).length, r = render(Object.assign({}, vm, { style: Object.assign({}, vm.style, { highlight: undefined }) })), options = none || r.marks.length ? S.can(f.kind, f.about) : {}, seen: Dict = {}, vals: Value[] = [];
  if (options.highlight && by) {
    r.marks.forEach(function (g) { var v = g.v[by!.id], s = String(v); if (v === undefined || s === '' || s.length > S.VALUE || seen['=' + s]) return; seen['=' + s] = 1; vals.push(v); });
    if (['=pie', '=treemap', '=sunburst'].indexOf(f.kind) < 0 && !((f.kind === '=bar' || f.kind === '=circle') && !f.about.split)) vals.sort(cmpOf(by));
  }
  return { kind: f.kind, options: options, values: vals.slice(0, 200).map(function (v) { return { v: String(v), name: said(by!, v) }; }) };
}

function render(vm: ViewModel) {
  var ctx = { marks: [], nMarks: 0, st: {} } as unknown as DrawContext, by: VizPill | undefined, on = false;
  if (vm.style || vm.pal) {
    var f = facts(vm); by = f.by; ctx.st = S.use(vm.style, f.kind, f.about); on = Object.keys(ctx.st).length > 0 || !!vm.pal;
    if (on) { ctx.st = S.among(ctx.st, by ? (vm.groups || []).map(function (g) { return g.v[by!.id]; }) : []); vm = dress(vm, ctx.st); }
  }
  ctx.vm = vm; ctx.pal = vm.pal || COLORS; ctx.seq = function (v, lo, hi) { return seq(v, lo, hi, vm.pal); };
  var type = resolve(vm), sh = vm.shelves, gs = vm.groups || [];
  var allP = ([] as VizPill[]).concat(sh.cols, sh.rows, sh.color, sh.size, sh.label, sh.tooltip, sh.detail);
  ctx.ms = uniq(allP.filter(isM).map(function (p) { return p.id; })).map(function (id) { return allP.filter(function (p) { return p.id === id; })[0]; });
  ctx.val = function (g: Group, p: VizPill) { return p.calc ? (g.c ? g.c[p.id] : null) : g.m[p.id]; };
  ctx.mark = function (g: Group) { ctx.marks.push(g); return ctx.marks.length - 1; };
  // A chart nobody formatted keeps its colors; in a formatted one, and with the colors of a theme, a value with a color in the model has it everywhere.
  ctx.tint = function (p, v, auto) { return on ? S.tint(ctx.st, v, p && L.own(p.colors, String(v)), auto) : auto; };
  ctx.hot = function (g) { return ctx.st.highlight !== undefined && !!by && String(g.v[by.id]) === ctx.st.highlight; };
  ctx.color = colorer(ctx);
  var cp0 = sh.color.filter(function (p) { return !isM(p); })[0]; ctx.hue = function (g) { return cp0 ? ctx.color(g.v[cp0.id]) : ctx.tint(by, by && g.v[by.id], ctx.pal[0]); };
  if (type === 'empty') return { html: '', type: type, label: '', marks: [], nMarks: 0, legend: '', below: false };
  if (!gs.length) return { html: '<div class="vz-empty">No data for the current filters.</div>', type: type, label: '', marks: [], nMarks: 0, legend: '', below: false };
  gs.forEach(function (g) { g.c = g.c || {}; delete g.tip; });
  var out: Drawing;
  if (type === 'h' || type === 'v') out = drawAxis(ctx, type === 'h');
  else if (type === 'scatter') out = drawScatter(ctx);
  else if (type === 'pie') out = drawPie(ctx);
  else if (type === 'treemap') out = drawTreemap(ctx);
  else if (type === 'box') out = drawBox(ctx);
  else if (type === 'map') out = drawMap(ctx);
  else if (type === 'dual') out = drawDual(ctx);
  else if (type === 'cohort') out = O.cohort(ctx, kit);
  else if (type === 'gantt') out = N.gantt(ctx, kit);
  else if ((Y as Dict)[type]) out = (Y as Dict)[type](ctx, kit);
  else if ((X as Dict)[type]) out = (X as Dict)[type](ctx, kit);
  else if (type === 'kpi') out = drawKpi(ctx);
  else out = drawTable(ctx);
  if (type !== 'h' && type !== 'v' && type !== 'dual' && F.wanted(vm.analytics)) out.html += '<div class="vz-note">A forecast is drawn on lines and columns only.</div>';
  if (ctx.noRun) out.html += '<div class="vz-note">Running total is not available for distinct counts, medians, percentiles and standard deviations: they cannot be put together from single periods.</div>';
  return { html: out.html, type: type, label: out.label, marks: ctx.marks, nMarks: ctx.nMarks, legend: type === 'pie' || ctx.st.legend === 'off' ? '' : ctx.legend || legend(ctx), below: ctx.st.legend === 'bottom' };
}

function colorer(ctx: DrawContext) {
  var vm = ctx.vm, cp = vm.shelves.color.filter(function (p) { return !isM(p); })[0];
  var dom = cp ? ((vm.domains && vm.domains[cp.id]) || uniq(vm.groups.map(function (g) { return g.v[cp.id]; })).sort(cmp)) : [];
  var auto = L.paint(dom, cp && cp.colors, ctx.pal); return function (v: Value) { return ctx.tint(cp, v, auto(v)); };
}
function seriesFn(ctx: DrawContext) {
  var sh = ctx.vm.shelves, cp = sh.color.filter(function (p) { return !isM(p); })[0], cm = sh.color.filter(isM)[0], dp = sh.detail.filter(function (p) { return !isM(p); });
  return { cp: cp, cm: cm, dp: dp, key: function (g: Group) { return JSON.stringify([cp ? g.v[cp.id] : ''].concat(dp.map(function (p) { return g.v[p.id]; }))); } };
}
/** The colors of a scale in its legend; the image of the chart reads them from data-g (png.ts). */
function grad(stops: string[]) { return ' data-g="' + stops.join('|') + '" style="background:linear-gradient(90deg,' + stops.join(',') + ')"'; }
function legend(ctx: DrawContext) {
  var sf = seriesFn(ctx), gs = ctx.vm.groups;
  if (sf.cp) {
    var vals = uniq(gs.map(function (g) { return g.v[sf.cp.id]; })).sort(cmpOf(sf.cp));
    return '<div class="vz-legend" title="' + esc(named(sf.cp)) + '">' + vals.slice(0, 20).map(function (v) { return '<span><i style="background:' + ctx.color(v) + '"></i>' + esc(said(sf.cp, v)) + '</span>'; }).join('')
      + (vals.length > 20 ? '<span>+' + (vals.length - 20) + '</span>' : '') + '</div>';
  }
  if (sf.cm) {
    var vs = gs.map(function (g) { return ctx.val(g, sf.cm); }).filter(function (v) { return v !== null && v !== undefined; });
    if (!vs.length) return '';
    return '<div class="vz-legend"><span>' + esc(part(head(sf.cm))) + ': ' + written(sf.cm, Math.min.apply(null, vs)) + '</span><span class="vz-grad"' + (ctx.vm.pal ? grad([ctx.seq(0, 0, 1), ctx.seq(1, 0, 1)]) : '') + '></span><span>' + written(sf.cm, Math.max.apply(null, vs)) + '</span></div>';
  }
  return '';
}
/** Category order: by the dimensions; the innermost one may be sorted by the first measure. */
function catOrder(gs: Group[], catP: VizPill[], sortM?: VizPill, val?: DrawContext['val']) {
  var m = new Map();
  gs.forEach(function (g) {
    var vals = catP.map(function (p) { return g.v[p.id]; }), k = JSON.stringify(vals), c = m.get(k);
    if (!c) { c = { k: k, vals: vals, tot: 0 }; m.set(k, c); }
    if (sortM) c.tot += Number(g.m[sortM.id]) || 0;
  });
  var arr = Array.from(m.values()), by = catP.map(cmpOf);
  arr.sort(function (a, b) {
    for (var i = 0; i < catP.length; i++) {
      var p = catP[i];
      if (i === catP.length - 1 && (p.sort === 'md' || p.sort === 'ma')) { var d = a.tot - b.tot; return p.sort === 'md' ? -d : d; }
      var c = (p.sort ? cmp : by[i])(a.vals[i], b.vals[i]); if (c) return p.sort === 'za' ? -c : c;
    }
    return 0;
  });
  return arr;
}
/** On a date axis: the period of a group and the one just before it, as keys over all the fields of the axis. The finest
 *  level of the last date field moves one step back; the other levels of the same field (Year next to Month) follow. */
function periodKeys(catP: VizPill[]) {
  var last = catP.filter(function (p) { return p.level; }).pop()!; if (!last) return null;
  var of = function (p: VizPill) { return p.level && (p.f || p.id) === (last.f || last.id); };
  var mine = catP.filter(of), at = function (lv: string) { return mine.filter(function (p) { return p.level === lv; })[0]; };
  if (Q.PARTS.indexOf(last.level!) >= 0) {
    // Year next to month of year (or week next to weekday) is a point in time; a part alone comes round: nothing before Monday.
    var y = at('year'), mo = at('moy'), w = at('week'), dw = at('weekday'), day: any = null;
    if (y && mo && last === mo) day = function (g: Group) { var m = g.v[mo.id]; return g.v[y.id] && m ? String(g.v[y.id]).slice(0, 5) + (m < 10 ? '0' : '') + m + '-01' : null; };
    if (w && dw && last === dw) day = function (g: Group) { return g.v[w.id] && g.v[dw.id] ? Q.shiftLevel(g.v[w.id], 'day', g.v[dw.id] - 1) : null; };
    var keyD = function (g: Group, d: any) { return JSON.stringify(catP.map(function (p) { return of(p) ? Q.levelOf(d, p.level) : g.v[p.id]; })); };
    if (day) return { at: function (g: Group) { var d = day(g); return d ? keyD(g, d) : null; }, before: function (g: Group) { var d = day(g); return d ? keyD(g, Q.shiftLevel(d, last === mo ? 'month' : 'day', -1)) : null; } };
    var keyP = function (g: Group, v: any) { return JSON.stringify(catP.map(function (p) { return p === last ? v : g.v[p.id]; })); };
    return { at: function (g: Group) { return keyP(g, g.v[last.id]); }, before: function (g: Group) { var b = Q.shiftLevel(g.v[last.id], last.level, -1); return b === null ? null : keyP(g, b); } };
  }
  var fine = mine.filter(function (p) { return Q.PARTS.indexOf(p.level!) < 0; }).sort(function (a, b) { return Q.LEVELS.indexOf(b.level!) - Q.LEVELS.indexOf(a.level!); })[0];
  var key = function (g: Group, d: any) { return JSON.stringify(catP.map(function (p) { return of(p) ? Q.levelOf(d, p.level) : g.v[p.id]; })); };
  return { at: function (g: Group) { return key(g, g.v[fine.id]); }, before: function (g: Group) { var d = Q.shiftLevel(g.v[fine.id], fine.level, -1); return d ? key(g, d) : null; } };
}
/** Fields on these shelves that split the groups further than the fields in «known» do (the same field twice splits nothing). */
function splitBy(sh: Shelves, shelves: (keyof Shelves)[], known: VizPill[]) {
  var key = function (p: VizPill) { return p.f ? p.f + '|' + (p.level || '') : p.id; }, has: Dict = {}; known.forEach(function (p) { has[key(p)] = 1; });
  return shelves.reduce(function (a, s) { return a.concat(sh[s] || []); }, [] as VizPill[]).filter(function (p) { if (isM(p) || has[key(p)]) return false; has[key(p)] = 1; return true; });
}
function tableCalcs(ctx: DrawContext, catP: VizPill[], partKey: (g: Group) => string, catIdx: (g: Group) => any) {
  var K = periodKeys(catP), more = splitBy(ctx.vm.shelves, ['label', 'size', 'tooltip'], catP.concat(ctx.vm.shelves.color, ctx.vm.shelves.detail, ctx.vm.shelves.rows, ctx.vm.shelves.cols).filter(function (p) { return !isM(p); }));
  var part = function (g: Group) { return more.length ? JSON.stringify([partKey(g)].concat(more.map(function (p) { return g.v[p.id]; }))) : partKey(g); };
  ctx.ms.forEach(function (p) {
    if (!p.calc) return;
    if (p.calc === 'run' && p.run && p.run.none) ctx.noRun = true;
    var gs = ctx.vm.groups, r = Q.tableCalc(p.calc, gs.map(function (g) {
      return { v: g.m[p.id] === undefined ? null : g.m[p.id], part: part(g), order: catIdx(g), at: K ? K.at(g) : undefined, before: K ? K.before(g) : undefined, parts: g.parts && g.parts[p.id] };
    }), p.run);
    gs.forEach(function (g, i) { g.c![p.id] = r[i]; });
  });
}
/** What is written at the reference line of the format, in at most w pixels: its name and its value, or the name alone. */
function lineText(st: Dict, m: VizPill, w: number) {
  var v = num(m, st.line.value), l = st.line.label || '', most = Math.floor(w / 6.2); return !l ? v : (l + ' ' + v).length <= most ? own(l) + ' ' + v : own(clip(l, most));
}
var LINE = ' class="vz-trend" stroke-width="1.4" stroke-dasharray="5 4"/>';
function hiddenLines(ctx: DrawContext, tots: (number | null)[]) {
  return (ctx.vm.analytics || []).map(function (a) {
    var vs = tots.filter(function (v) { return v !== null && isFinite(v); }); if (!vs.length && a.t !== 'const') return null;
    if (a.t === 'avg') return { v: vs.reduce(function (s, v) { return s! + v!; }, 0)! / vs.length, l: 'Average' };
    if (a.t === 'median') { var s = vs.slice().sort(function (x, y) { return x! - y!; }), h = s.length >> 1; return { v: s.length % 2 ? s[h] : (s[h - 1]! + s[h]!) / 2, l: 'Median of the points shown' }; }
    if (a.t === 'const' && isFinite(a.v)) return { v: Number(a.v), l: 'Target' };
    return null;
  }).filter(Boolean);
}

/** A trend of a drawing: the line, the first place it is drawn at, and what is written about it. */
interface Trend { f: Fit; from: number; color?: string; o: Parameters<typeof R.words>[1] }
function drawAxis(ctx: DrawContext, horiz: boolean, dual?: boolean) {              // dual: two measures in one panel, columns on the left axis, a line on the right one
  var vm = ctx.vm, sh = vm.shelves, mShelf: keyof Shelves = horiz ? 'cols' : 'rows', val = ctx.val;
  var ms = sh[mShelf].filter(isM), catP = catOf(sh, horiz), st = ctx.st, tidy = Object.keys(st).length > 0;
  var gs = vm.groups, sf = seriesFn(ctx);
  var cats = catOrder(gs, catP, ms[0], val), ci = new Map(cats.map(function (c, i) { return [c.k, i]; }));
  var catKey = function (g: Group) { return JSON.stringify(catP.map(function (p: VizPill) { return g.v[p.id]; })); };
  tableCalcs(ctx, catP, sf.key, function (g) { return ci.get(catKey(g)); });
  var lastDate = onTime(catP);      // Mon … Sun come round again: columns, not a line
  var mark = dual ? 'bar' : vm.mark === 'auto' ? (!horiz && lastDate ? 'line' : 'bar') : vm.mark, kindOf = function (mi: number) { return dual && mi ? (lastDate ? 'line' : 'circle') : mark; };   // points between stores are not joined
  var label = { bar: horiz ? 'Bars' : 'Columns', line: 'Line', area: 'Area', circle: 'Circle' }[mark] || 'Bars';
  var cmVals = sf.cm ? gs.map(function (g) { return val(g, sf.cm); }).filter(function (v) { return v !== null; }) : [];
  var cmLo = Math.min.apply(null, cmVals.concat([0])), cmHi = Math.max.apply(null, cmVals.concat([1]));
  var colr = function (g: Group) { return !sf.cp && sf.cm ? ctx.seq(val(g, sf.cm), cmLo, cmHi) : ctx.hue(g); };
  var serBy = (sf.cp ? [sf.cp] : [null]).concat(sf.dp).map(cmpOf), listed = [sf.cp].concat(sf.dp).some(function (p) { return p && L.isList(p.order); });
  var serOrder = uniq(gs.map(sf.key)).sort(!listed ? cmp : function (a, b) { var x = JSON.parse(a), y = JSON.parse(b); for (var i = 0; i < x.length; i++) { var c = serBy[i](x[i], y[i]); if (c) return c; } return 0; });
  var byCat = cats.map(function (): Group[] { return []; });
  gs.forEach(function (g) { byCat[ci.get(catKey(g))!].push(g); });
  byCat.forEach(function (a) { a.sort(function (x, y) { return serOrder.indexOf(sf.key(x)) - serOrder.indexOf(sf.key(y)); }); });
  var innerName = function () { return named(catP[catP.length - 1]); };
  var showLbl = function (m: VizPill) { return st.labels ? st.labels === 'on' : vm.labels || sh.label.some(function (p) { return p.id === m.id; }); };
  var W = vm.width || 800, H0 = vm.height || 400, svg = '', under = '', wants = (vm.analytics || []).some(function (a) { return a.t === 'control'; });
  var why = wants ? X.controlWhy(catP, !horiz && !dual && mark === 'line', !byCat.some(function (a) { return a.length > 1; }) && serOrder.length < 2, cats, ms) : '';
  if (why) under = '<div class="vz-note">' + esc(why) + '</div>';
  if (wants) H0 = Math.max(150, H0 - (why ? room(90, W) : ms.length * room(330, W)));
  var open = X.unfinished(catP, cats, vm.today, vm.cuts), pale = wants && !why && open, onDate = catP.some(function (p: VizPill) { return p.level; });
  ctx.nMarks = gs.length * ms.length;
  var stackExt = function (m: VizPill, kind?: string) { var lo = 0, hi = 0; byCat.forEach(function (a) { var p = 0, n = 0; a.forEach(function (g) { var v = Number(val(g, m)) || 0; if ((kind || mark) === 'bar') { if (v >= 0) p += v; else n += v; } else { p = Math.max(p, v); n = Math.min(n, v); } }); hi = Math.max(hi, p); lo = Math.min(lo, n); }); return [lo, hi]; };
  // One value per category for reference and trend lines: stacked bars add up; lines and points (often ratios) average.
  var totals = function (m: VizPill, kind?: string) { return byCat.map(function (a) { var vs = a.map(function (g) { return val(g, m); }).filter(function (v) { return v !== null && v !== undefined; }).map(Number); if (!vs.length) return null; var s = vs.reduce(function (x, y) { return x + y; }, 0); return (kind || mark) === 'bar' ? s : s / vs.length; }); };
  // Trends are worked out before anything is drawn: the axis makes room for them, and so does the note below.
  var tr = R.wanted(vm.analytics), tx: TrendX | null = !tr ? null : horiz ? { why: 'A trend line runs from left to right. Put the date or the number on Columns.' } : R.axis(catP, cats), tight = H0 < 260;
  var trends = ms.map(function (m: VizPill, mi: number): Trend[] {
    if (!tr || tx!.why || (dual && mi)) return [];                       // reference lines belong to the left axis
    var kind = kindOf(mi), ser = tr.by && kind !== 'bar' && serOrder.length > 1 ? serOrder : [null], tot = totals(m, kind), from = Infinity;
    return ser.map(function (k) {
      var one = k === null ? null : gs.filter(function (g) { return sf.key(g) === k; }), v = one ? [] as (number | null)[] : tot;
      if (one) one.forEach(function (g) { var y = val(g, m); if (y !== null && y !== undefined) v[ci.get(catKey(g))!] = Number(y); });
      from = Infinity; var pts: number[][] = [], left = 0;
      tx!.x!.forEach(function (x, i) { if (x === null || v[i] === null || v[i] === undefined) return; from = Math.min(from, x); if (open && open[i] && tx!.time) left++; else pts.push([x, v[i]!]); });
      var name = one ? sf.cp ? said(sf.cp, one[0].v[sf.cp.id]) : sf.dp.map(function (p) { return said(p, one![0].v[p.id]); }).join(' · ') : ms.length > 1 && !dual ? head(m) : '';
      return { f: R.fit(pts, tr!.fit, tx!.time), from: from, color: one ? colr(one[0]) : undefined, o: { fmt: function (y) { return num(m, y); }, own: own, esc: esc, unit: tx!.unit, x: innerName(), name: name, open: left, tight: tight } };
    });
  });
  if (tr) {
    var said1 = tx!.why ? { html: '<div class="vz-note">' + esc(tx!.why) + '</div>', chars: [tx!.why!.length] } : R.note(trends.reduce(function (a, b) { return a.concat(b); }, []));
    under += said1.html; H0 = Math.max(150, H0 - R.room(said1.chars, W));
  }
  // A forecast adds the periods it speaks about to the axis, and so does it to the note below.
  var fw = F.wanted(vm.analytics), nc0 = cats.length, past = cats.slice(), ahead: (null | { f: Forecast; at: number[]; to: number })[] = [];
  if (fw) {
    var lines: string[][] = [], put = function (m: VizPill, w: string[]) { lines.push(w.concat(ms.length > 1 && !dual ? ['\u0000' + head(m)] : [])); }, unitF = '', placed = new Map(cats.map(function (c, i) { return [X.place(X.periodOf(catP, c.vals)), i]; }));
    (dual ? ms.slice(0, 1) : ms).forEach(function (m: VizPill, mi: number) {
      var fx = horiz ? { why: 'A forecast runs from left to right. Put the date on Columns.' } : dual ? { why: 'A forecast needs one axis. Show the measures below each other instead.' } : F.axis(catP, past, m, serOrder.length < 2 && !byCat.some(function (a) { return a.length > 1; }), open, fw!);
      ahead[mi] = null; if (fx.why) { if (!lines.some(function (l) { return l[0] === fx.why; })) lines.push([fx.why]); return; }
      var y = F.values(fx, catP, past, totals(m, mark)), f: Forecast = y.gaps ? { n: y.y.length } : F.make(y.y, fx.unit!, fx.days!.length, fw!.p), end = function (d: string) { return part(catP.map(function (p: VizPill, i: number) { return said(p, F.named(catP, d)[i]); }).join(' · ')); };
      put(m, F.words(f, { fmt: function (v) { return num(m, v); }, own: own, unit: fx.unit!, from: end(fx.days![0]), to: end(fx.days![fx.days!.length - 1]), adds: m.adds, gaps: y.gaps, cut: y.cut })); if (!f.v) return;
      unitF = fx.unit!; ahead[mi] = { f: f, to: fx.to!, at: fx.days!.map(function (d) {
        var v = F.named(catP, d), k = JSON.stringify(v), at = X.place(X.periodOf(catP, v)); if (!placed.has(at)) { placed.set(at, cats.length); ci.set(k, cats.length); cats.push({ k: k, vals: v, tot: 0 }); byCat.push([]); }
        return placed.get(at)!; }) };
    });
    if (X.inTime(catP, cats).wrong && cats.length > nc0) { cats.splice(nc0); byCat.splice(nc0); ahead = []; lines = [['The data already holds periods that lie ahead, with gaps between them. Filter them out for a forecast.']]; unitF = ''; }
    if (unitF && !tight) lines.push([F.caution(unitF)]);
    under += '<div class="vz-note">' + lines.map(function (l) { var nm = l.filter(function (x) { return x[0] === '\u0000'; })[0]; return '<div>' + (nm ? '<b>' + esc(nm.slice(1)) + '</b> ' : '') + l.filter(function (x) { return x !== nm; }).map(function (x) { return '<span>' + esc(x) + '</span>'; }).join(' ') + '</div>'; }).join('') + '</div>';
    H0 = Math.max(150, H0 - R.room(lines.map(function (l) { return l.join(' ').length; }), W));
  }
  // The reference line of the format speaks about the first measure; the axis makes room for it. Its name is never cut without a sign.
  var goal = function (mi: number, lo: number, hi: number) { return st.line && !mi ? [Math.min(lo, st.line.value), Math.max(hi, st.line.value)] : [lo, hi]; };
  var goalText = function (m: VizPill, w: number) { return lineText(st, m, w); }, title1 = function (m: VizPill, w: number) { return st.axis === undefined ? head(m) : own(clip(st.axis, Math.floor(w / 6.4))); };
  if (horiz) {
    var colWs = catP.map(function (p: VizPill) { return Math.max(70, Math.min(240, 14 + 6.6 * Math.max(p.label.length, Math.max.apply(null, cats.map(function (c) { return wide(p, c.vals[catP.indexOf(p)]); }))))); });
    var colX = colWs.map(function (w: any, i: any) { return colWs.slice(0, i).reduce(function (s: any, x: any) { return s + x; }, 0); });
    var headW = colWs.reduce(function (s: any, x: any) { return s + x; }, 0), most = tidy ? Math.max.apply(null, ms.map(function (m) { return showLbl(m) ? Math.max.apply(null, [0].concat(totals(m).map(function (v) { return v === null ? 0 : num(m, v).length; }))) : 0; })) : 0, gap = Math.max(18, most * 5.8 + 8), n = Math.max(1, ms.length), pw = Math.max(140, (W - headW - gap * n) / n);
    var band = st.line ? 16 : 0, rowH = vm.fit === 'entire' ? Math.max(5, Math.min(30, (H0 - 44 - band) / Math.max(1, cats.length))) : 24;
    var top = 38 + band, H = top + cats.length * rowH + 6, Wt = headW + n * (pw + gap);
    catP.forEach(function (p: VizPill, i: any) { svg += T(colX[i] + 2, 30, named(p), { weight: 700, ink: 1 }); });
    cats.forEach(function (c, ri) {
      var y = top + ri * rowH;
      catP.forEach(function (p: VizPill, i: any) {
        var prev = cats[ri - 1], same = prev && c.vals.slice(0, i + 1).every(function (v: Value, j: any) { return String(prev.vals[j]) === String(v); });
        if (!same && rowH >= 9) svg += T(colX[i] + 2, y + rowH / 2 + 4, said(p, c.vals[i], 36), { ink: 1 });
        if (!same && i === 0 && ri > 0 && catP.length > 1) svg += '<line x1="0" x2="' + Wt + '" y1="' + y + '" y2="' + y + '" class="vz-sep"/>';
      });
    });
    ms.forEach(function (m: VizPill, mi: any) {
      var x0 = headW + mi * (pw + gap), ext = stackExt(m); ext = goal(mi, ext[0], ext[1]); var ax = nice(Math.min(0, ext[0]), Math.max(0, ext[1]), Math.max(2, Math.floor(pw / Math.max(90, side(m, ext[0], ext[1])))), m);
      var X = function (v: number) { return x0 + (v - ax.lo) / (ax.hi - ax.lo) * pw; };
      var P = placer(x0 - 2, top - 4, x0 + pw + gap, H), tags: { t: string; at: Spot[]; hot: boolean }[] = [];
      svg += T(x0, 12, title1(m, Wt - x0), { weight: 700, ink: 1 });
      var every = thin(m, ax, pw); ax.ticks.forEach(function (t, tickIdx) { svg += (st.grid === false ? '' : '<line x1="' + X(t) + '" x2="' + X(t) + '" y1="' + (top - 4) + '" y2="' + H + '" class="vz-grid"/>') + (tickIdx % every ? '' : T(X(t), 30, tickV(ax, t, m), { anchor: tickIdx === 0 ? 'start' : tickIdx === ax.ticks.length - 1 ? 'end' : 'middle', size: 10 })); });
      svg += '<line x1="' + X(0) + '" x2="' + X(0) + '" y1="' + (top - 4) + '" y2="' + H + '" class="vz-axis"/>';
      byCat.forEach(function (a, ri) {
        var y = top + ri * rowH, bh = Math.max(2, rowH * 0.68), p = 0, ng = 0, tot = 0;
        a.forEach(function (g) {
          var v = val(g, m); if (v === null || v === undefined) return; v = Number(v); tot += v; var k = ctx.mark(g);
          if (mark === 'bar') { var b0 = v >= 0 ? p : ng + v; if (v >= 0) p += v; else ng += v; var xa = X(b0), xb = X(b0 + Math.abs(v));
            svg += '<rect data-k="' + k + '" x="' + Math.min(xa, xb) + '" y="' + (y + (rowH - bh) / 2) + '" width="' + Math.max(1, Math.abs(xb - xa)) + '" height="' + bh + '" fill="' + colr(g) + '" rx="2"/>'; }
          else svg += '<circle data-k="' + k + '" cx="' + X(v) + '" cy="' + (y + rowH / 2) + '" r="' + Math.min(6, rowH / 2.5) + '" fill="' + colr(g) + '"/>';
          if (tidy && mark !== 'bar') { P.soft([X(v) - 5, y + rowH / 2 - 5, X(v) + 5, y + rowH / 2 + 5]); tags.push({ t: num(m, v), at: [[X(v) + 8, y + rowH / 2 + 4, 'start'], [X(v) - 8, y + rowH / 2 + 4, 'end']], hot: ctx.hot(g) }); }
        });
        if (tidy) { if (mark === 'bar' && a.some(function (g) { return val(g, m) !== null; })) tags.push({ t: num(m, tot), at: [tot >= 0 ? [X(p) + 4, y + rowH / 2 + 4, 'start'] : [X(ng) - 4, y + rowH / 2 + 4, 'end'], [X(0) + 4, y + rowH / 2 + 4, 'start']], hot: a.some(ctx.hot) }); }
        else if (showLbl(m) && rowH >= 12) svg += T(X(mark === 'bar' ? (tot >= 0 ? p : ng) : tot) + (tot >= 0 ? 4 : -4), y + rowH / 2 + 4, num(m, tot), { size: 10, anchor: tot >= 0 ? 'start' : 'end', ink: 1 });
      });
      if (st.line && !mi) { var gx = X(st.line.value); svg += '<line x1="' + gx + '" x2="' + gx + '" y1="' + (top - 4) + '" y2="' + H + '"' + LINE + placer(0, 0, Wt, H).put(goalText(m, Wt), [[gx, top - 8, 'middle']], { weight: 600, ink: 1 }, 2); }
      hiddenLines(ctx, totals(m)).forEach(function (l) { svg += '<line x1="' + X(l!.v!) + '" x2="' + X(l!.v!) + '" y1="' + (top - 4) + '" y2="' + H + '" stroke="' + ACCENT + '" stroke-dasharray="4 3" stroke-width="1.5"/>'
        + (tidy ? P.put(l!.l + ' ' + num(m, l!.v), [[X(l!.v!) + 3, H - 4, 'start'], [X(l!.v!) - 3, H - 4, 'end'], [X(l!.v!) + 3, H - 16, 'start'], [X(l!.v!) - 3, H - 16, 'end']], { fill: ACCENT, weight: 600, halo: true }, 2) : T(X(l!.v!) + 3, H - 4, l!.l + ' ' + fmtV(l!.v, pfmt(m)), { size: 10, fill: ACCENT, weight: 600 })); });
      if (showLbl(m) && rowH >= 12) svg += writeTags(P, tags, { ink: 1, halo: true });
    });
    return { html: '<svg class="vz" width="' + Wt + '" height="' + H + '">' + svg + '</svg>' + under, label: label };
  }
  var axW = function (m: VizPill, mi: number) { var e = stackExt(m, kindOf(mi)), fine = st.from === 'fit'; e = fine ? fitted(gs.map(function (g) { return val(g, m); })) || e : e; e = goal(mi, e[0], e[1]); return side(m, e[0], e[1], fine); };
  var leftW = Math.max.apply(null, [72].concat((dual ? ms.slice(0, 1) : ms).map(axW))), padR = dual ? axW(ms[1], 1) - 6 : wants && !why ? 92 : 10, nc = cats.length, plotW0 = W - leftW - padR;
  var colW = vm.fit === 'standard' ? Math.max(34, plotW0 / nc) : Math.max(ahead.some(Boolean) ? 0 : 4, plotW0 / nc);      // a forecast is of no use out of sight: then the whole line fits
  var innerP = catP[catP.length - 1], maxLbl = innerP ? Math.max.apply(null, cats.map(function (c) { return wide(innerP, c.vals[catP.length - 1]); })) : 0;
  var rot = innerP && colW < maxLbl * 6.2 + 6, step = Math.max(1, Math.ceil(12 / colW));
  var lblH = rot ? Math.min(84, maxLbl * 5 + 14) : 20, bottomH = lblH + Math.max(0, catP.length - 1) * 18 + 6;
  var nP = dual ? 1 : Math.max(1, ms.length), panelH = vm.fit === 'standard' ? 240 : Math.max(vm.minPanel || 120, (H0 - bottomH - 4) / nP - 10);
  var Wt2 = leftW + colW * nc + padR, H2 = nP * (panelH + 10) + bottomH;
  var CX = function (i: number) { return leftW + colW * i + colW / 2; };
  // Two scales, one zero: with values below zero on one side only, 0 on the left would sit at another height than 0 on the right.
  var both = dual ? ms.map(function (m: VizPill, mi: any) { var e = stackExt(m, kindOf(mi)); e = goal(mi, e[0], e[1]); var a = nice(e[0], e[1], Math.max(2, Math.floor((panelH - 30) / 45)), m); return [Math.min(0, a.lo), Math.max(0, a.hi)]; }) : null;
  if (dual) {
    var below = Math.min(0.95, Math.max.apply(null, both!.map(function (b: any) { return -b[0] / (b[1] - b[0]); })));
    both = both!.map(function (b: any) { if (!below) return b; var hi2 = Math.max(b[1], -b[0] * (1 - below) / below); return [-hi2 * below / (1 - below), hi2]; });
    if (!sf.cp && !sf.cm) ctx.legend = '<div class="vz-legend"><span><i style="background:' + ctx.tint(undefined, null, ctx.pal[0]) + '"></i>' + esc(head(ms[0])) + '</span><span><i style="background:' + ctx.pal[2] + '"></i>' + esc(head(ms[1])) + '</span></div>';
  }
  var P = placer(0, 0, 0, 0);
  ms.forEach(function (m: VizPill, mi: any) {
    var mark = kindOf(mi), right = dual && mi === 1, y0 = dual ? 0 : mi * (panelH + 10), top = y0 + 30, bot = y0 + panelH, stacked = mark === 'bar', tags: { t: string; at: Spot[]; hot: boolean }[] = [], lo: any, hi: any; if (!right) P = placer(leftW, y0 + 14, Wt2 - padR, bot + 13);
    if (dual) { lo = both![mi][0]; hi = both![mi][1]; }
    else if (stacked) { var e = stackExt(m); lo = e[0]; hi = e[1]; }
    else { var vs = gs.map(function (g) { return val(g, m); }).filter(function (v) { return v !== null && v !== undefined; }).map(Number); lo = Math.min.apply(null, [0].concat(vs)); hi = Math.max.apply(null, [0].concat(vs)); var ft = st.from === 'fit' && fitted(vs); if (ft) { lo = ft[0]; hi = ft[1]; } }
    var ctl: any = null; if (wants && !why) {                 // the limits as they are calculated: one below zero is drawn below zero
      var pv = totals(m, mark).map(function (v, i) { return onDate && !X.periodOf(catP, cats[i].vals) ? null : v; }); ctl = X.control(pv, pale);
      var gaps = onDate ? X.inTime(catP, cats).gaps + pv.filter(function (v, i) { return i < nc0 && v === null && X.periodOf(catP, cats[i].vals) && !(pale && pale[i]); }).length : 0;
      if (ctl.few === undefined) { lo = Math.min.apply(null, vs!.concat(ctl.lo)); hi = Math.max.apply(null, vs!.concat(ctl.hi)); }      // about the spread, not the size: the axis fits the limits and the note says so
    }
    (vm.analytics || []).forEach(function (a) { if (a.t === 'const' && isFinite(a.v)) { hi = Math.max(hi, Number(a.v)); if (ctl) lo = Math.min(lo, Number(a.v)); } });
    if (!dual) { var gl = goal(mi, lo, hi); lo = gl[0]; hi = gl[1]; }
    // The line and its band stay in the picture, as long as they do not press the points together.
    if (!dual) { var span = hi - lo, lo0 = lo, hi0 = hi; trends[mi].forEach(function (t) { if (!t.f.why) tx!.x!.forEach(function (x) { if (x === null || x < t.from) return; [t.f.at!(x)].concat(tr!.band ? t.f.band!(x) : []).forEach(function (y) { lo = Math.min(lo, Math.max(y, lo0 - span * 0.25)); hi = Math.max(hi, Math.min(y, hi0 + span * 0.25)); }); }); }); }
    var fc = ahead[mi]; if (fc) { var room0 = (hi - lo) * 0.8, lo1 = lo, hi1 = hi; fc.f.lo!.concat(fc.f.hi!).forEach(function (v) { lo = Math.min(lo, Math.max(v, lo1 - room0)); hi = Math.max(hi, Math.min(v, hi1 + room0)); }); }
    var ax: Axis = nice(lo, hi, Math.max(2, Math.floor((bot - top) / 45)), m); if (st.from === 'fit') ax.fine = true;
    if (ctl) under += X.controlText(ctl, function (v) { return written(m, v); }, Object.keys(pale || {}).length, ms.length > 1 ? esc(head(m)) : '', ax.lo > 0 || ax.hi < 0, gaps!);
    if (dual) ax = { lo: lo, hi: hi, ticks: ax.ticks.filter(function (t) { return t >= lo - 1e-9 && t <= hi + 1e-9; }) };
    var Y = function (v: number) { return bot - (v - ax.lo) / (ax.hi - ax.lo) * (bot - top); };
    if (right) {
      svg += T(Wt2 - 4, 12, head(m), { weight: 700, ink: 1, anchor: 'end' });
      ax.ticks.forEach(function (t) { svg += '<line x1="' + (Wt2 - padR) + '" x2="' + (Wt2 - padR + 4) + '" y1="' + Y(t) + '" y2="' + Y(t) + '" class="vz-axis"/>' + T(Wt2 - padR + 7, Y(t) + 3, tickV(ax, t, m), { size: 10 }); });
    } else svg += T(4, y0 + 12, title1(m, Wt2 - 8), { weight: 700, ink: 1 });
    if (!right) ax.ticks.forEach(function (t) { svg += (st.grid === false ? '' : '<line x1="' + leftW + '" x2="' + (Wt2 - padR) + '" y1="' + Y(t) + '" y2="' + Y(t) + '" class="vz-grid"/>') + T(leftW - 6, Y(t) + 3, tickV(ax, t, m), { anchor: 'end', size: 10 }); });
    var base = Y(Math.min(ax.hi, Math.max(ax.lo, 0))); svg += '<line x1="' + leftW + '" x2="' + (Wt2 - padR) + '" y1="' + base + '" y2="' + base + '" class="vz-axis"/>';
    if (fc) {
      var fs = fc.f, x1 = CX(fc.at[0]) - colW / 2, last = byCat[fc.to][0], names = fc.at.map(function (i, j) { return esc(catP.map(function (p: VizPill, q: number) { return said(p, cats[i].vals[q]); }).join(' · ') + ': ' + own(num(m, fs.v![j])) + ' (' + own(num(m, fs.lo![j])) + ' – ' + own(num(m, fs.hi![j])) + ')'); });
      svg += '<line x1="' + x1 + '" x2="' + x1 + '" y1="' + (top - 14) + '" y2="' + bot + '" class="vz-sep" stroke-dasharray="3 3"/>' + T(x1 + (x1 + 60 > Wt2 ? -5 : 5), top - 6, 'Forecast', { size: 10, weight: 600, ink: 1, anchor: x1 + 60 > Wt2 ? 'end' : 'start' })
        + F.draw(fs, fc.at.map(CX), Y, top, bot, [CX(fc.to), Y(totals(m, mark)[fc.to]!)], colr(last), stacked ? Math.max(1, colW * 0.72) : 0, names);
    }
    if (stacked) {
      byCat.forEach(function (a, i) {
        var p = 0, ng = 0, tot = 0, bw = Math.max(1, colW * (innerP && innerP.bin ? 0.96 : 0.72));          // ranges of a number touch each other
        a.forEach(function (g) { var v = val(g, m); if (v === null || v === undefined) return; v = Number(v); tot += v; var b0 = v >= 0 ? p : ng + v; if (v >= 0) p += v; else ng += v;
          var ya = Y(b0), yb = Y(b0 + Math.abs(v)); svg += '<rect data-k="' + ctx.mark(g) + '" x="' + (CX(i) - bw / 2) + '" y="' + Math.min(ya, yb) + '" width="' + bw + '" height="' + Math.max(1, Math.abs(ya - yb)) + '" fill="' + colr(g) + '" rx="2"/>'; });
        if (tidy) { P.soft([CX(i) - bw / 2, Y(p), CX(i) + bw / 2, Y(ng)]); if (a.some(function (g) { return val(g, m) !== null && val(g, m) !== undefined; })) tags.push({ t: num(m, tot), at: [[CX(i), tot >= 0 ? Y(p) - 4 : Y(ng) + 11, 'middle']], hot: a.some(ctx.hot) && !sf.cp }); }
        else if (showLbl(m) && colW > 26) svg += T(CX(i), Y(tot >= 0 ? p : ng) - 4, fmtV(tot, pfmt(m)), { anchor: 'middle', size: 10, ink: 1 });
      });
    } else {
      var ser = new Map(); gs.forEach(function (g) { var k = sf.key(g); if (!ser.has(k)) ser.set(k, []); ser.get(k).push(g); });
      var lines = Array.from(ser.values()); if (st.highlight !== undefined) lines.sort(function (a, b) { return Number(ctx.hot(a[0])) - Number(ctx.hot(b[0])); });      // the one to look at lies on top
      lines.forEach(function (arr) {
        arr.sort(function (a: any, b: any) { return ci.get(catKey(a))! - ci.get(catKey(b))!; });
        var col = right && !sf.cp ? ctx.pal[2] : colr(arr[0]), pts = arr.filter(function (g: Group) { return val(g, m) !== null && val(g, m) !== undefined; }).map(function (g: Group) { return [CX(ci.get(catKey(g))!), Y(Number(val(g, m))), g]; });
        if (mark === 'area' && pts.length) svg += '<path d="M' + pts[0][0] + ',' + Y(0) + ' ' + pts.map(function (p: any[]) { return 'L' + p[0] + ',' + p[1]; }).join(' ') + ' L' + pts[pts.length - 1][0] + ',' + Y(0) + 'Z" fill="' + col + '" fill-opacity=".18"/>';
        if (mark !== 'circle' && right && sf.cp) svg += '<polyline points="' + pts.map(function (p: any[]) { return p[0] + ',' + p[1]; }).join(' ') + '" fill="none" stroke="var(--surface,#fff)" stroke-width="5"/>';      // the line crosses columns of its own colour
        if (mark !== 'circle') svg += '<polyline points="' + pts.map(function (p: any[]) { return p[0] + ',' + p[1]; }).join(' ') + '" fill="none" stroke="' + col + '" stroke-width="2.2" stroke-linejoin="round"/>';
        pts.forEach(function (p: any[]) {
          var ix = ci.get(catKey(p[2])), dot = (tidy || vm.pal) && mark === 'circle' && !right ? colr(p[2]) : col, odd = ctl && ctl.few === undefined && (ctl.out[ix!] ? 'Outside the control limits' : ctl.run[ix!] ? 'Run of 8 or more on one side of the mean' : '');
          if (odd) { p[2].tip = (p[2].tip || []).concat([[ms.length > 1 ? head(m) : 'Control limits', odd]]); svg += ctl.out[ix!] ? X.diamond(ctx.mark(p[2]), p[0], p[1], 7, X.OUT) : X.square(ctx.mark(p[2]), p[0], p[1], 4.5, X.ODD); }
          else if (colW < 3 && mark !== 'circle') svg += '<circle data-k="' + ctx.mark(p[2]) + '" cx="' + p[0] + '" cy="' + p[1] + '" r="1" fill="' + col + '" stroke="transparent" stroke-width="7"/>';      // too close for rings
          else svg += '<circle' + (pale && pale[ix!] ? ' opacity=".45"' : '') + ' data-k="' + ctx.mark(p[2]) + '" cx="' + p[0] + '" cy="' + p[1] + '" r="' + (mark === 'circle' ? 5 : pts.length > 40 ? 2.5 : 3.5) + '" fill="' + (mark === 'circle' ? dot : 'var(--surface,#fff)') + '" stroke="' + (right && mark === 'circle' ? 'var(--surface,#fff)' : dot) + '" stroke-width="2"/>';
          if (tidy) { P.soft([p[0] - 4, p[1] - 4, p[0] + 4, p[1] + 4]); tags.push({ t: num(m, val(p[2], m)), at: [[p[0], p[1] - 8, 'middle'], [p[0], p[1] + 16, 'middle']], hot: ctx.hot(p[2]) }); }
          else if (showLbl(m) && pts.length <= 40) svg += T(p[0], p[1] - 7, fmtV(val(p[2], m), pfmt(m)), { anchor: 'middle', size: 10, ink: 1 });
        });
      });
    }
    if (ctl && ctl.few === undefined) [['Mean ', ctl.mean, 'stroke-width="1.3"'], ['Upper ', ctl.hi, 'stroke-dasharray="5 4"'], ['Lower ', ctl.lo, 'stroke-dasharray="5 4"']].forEach(function (l: any[]) {
      svg += '<line x1="' + leftW + '" x2="' + (Wt2 - padR) + '" y1="' + Y(l[1]) + '" y2="' + Y(l[1]) + '" class="vz-trend" ' + l[2] + '/>' + (l[1] !== ctl.mean || Y(ctl.lo) - Y(ctl.mean) > 11 ? T(Wt2 - padR + 5, Y(l[1]) + (ctl.hi > ctl.lo ? 3 : l[1] === ctl.hi ? -8 : 14), l[0] + num(m, l[1]), { size: 10, weight: 600, ink: 1 }) : ''); });
    if (right) { if (showLbl(m)) svg += writeTags(P, tags, { ink: 1, halo: true }); return; }                              // reference lines belong to the left axis
    var tots = totals(m, mark), ends = function (v: number): Spot[] { return [[Wt2 - padR - 4, Y(v) - 4, 'end'], [Wt2 - padR - 4, Y(v) + 12, 'end'], [leftW + 6, Y(v) - 4, 'start'], [leftW + 6, Y(v) + 12, 'start'], [(leftW + Wt2 - padR) / 2, Y(v) - 4, 'middle']]; };
    if (st.line && !mi) svg += '<line x1="' + leftW + '" x2="' + (Wt2 - padR) + '" y1="' + Y(st.line.value) + '" y2="' + Y(st.line.value) + '"' + LINE + P.put(goalText(m, Wt2 - padR - leftW - 10), ends(st.line.value), { weight: 600, ink: 1, halo: true }, 2);
    hiddenLines(ctx, tots).forEach(function (l) { svg += '<line x1="' + leftW + '" x2="' + (Wt2 - padR) + '" y1="' + Y(l!.v!) + '" y2="' + Y(l!.v!) + '" stroke="' + ACCENT + '" stroke-dasharray="5 4" stroke-width="1.5"/>'
      + (tidy ? P.put(l!.l + ' ' + num(m, l!.v), ends(l!.v!).slice(2).concat(ends(l!.v!).slice(0, 2)), { fill: ACCENT, weight: 600, halo: true }, 2) : T(leftW + 6, Y(l!.v!) - 4, l!.l + ' ' + fmtV(l!.v, pfmt(m)), { size: 10, fill: ACCENT, weight: 600 })); });
    trends[mi].forEach(function (t) {
      svg += R.draw(t.f, tx!.x!.map(function (x, i) { return [CX(i), x === null || x < t.from ? NaN : x]; }).filter(function (q) { return !isNaN(q[1]); }), Y, top, bot, !!tr!.band, t.color);
      if (trends[mi].length === 1 && !t.f.why && !t.f.flat && tx!.time && tx!.x![nc0 - 1] !== null) {
        var ty = Math.max(top + 8, Math.min(bot - 4, Y(t.f.at!(tx!.x![nc0 - 1]!)) - 7)), tt = 'Trend ' + own(R.slope(t.f, t.f.b!, t.o)) + ' per ' + t.o.unit, to: TextOptions = { anchor: 'end', size: 10, weight: 600, ink: 1, halo: true };
        svg += tidy ? P.put(tt, [[CX(nc0 - 1), ty, 'end'], [CX(nc0 - 1), ty + 19, 'end'], [CX(nc0 - 1), ty - 13, 'end'], [CX(nc0 - 1), ty + 32, 'end']], to, 2) : T(CX(nc0 - 1), ty, tt, to);
      }
    });
    if (showLbl(m)) svg += writeTags(P, tags, { ink: 1, halo: true });
  });
  var yb = nP * (panelH + 10);
  cats.forEach(function (c, i) {
    catP.forEach(function (p: VizPill, lineIdx: any) {
      if (lineIdx === catP.length - 1) {
        if (i % step) return;
        svg += rot ? T(CX(i) + 3, yb + 8, said(p, c.vals[lineIdx], 18), { anchor: 'end', size: 10, rot: -55, ink: 1 }) : T(CX(i), yb + 13, said(p, c.vals[lineIdx]), { anchor: 'middle', size: 10, ink: 1 });
      } else {
        var prev = cats[i - 1]; if (prev && c.vals.slice(0, lineIdx + 1).every(function (v: Value, j: any) { return String(prev.vals[j]) === String(v); })) return;
        var y = yb + lblH + (catP.length - 2 - lineIdx) * 18 + 14;
        svg += '<line x1="' + (leftW + colW * i) + '" x2="' + (leftW + colW * i) + '" y1="0" y2="' + (y - 10) + '" class="vz-sep"/>' + T(leftW + colW * i + 4, y, said(p, c.vals[lineIdx]), { size: 11, weight: 700, ink: 1 });
      }
    });
  });
  return { html: '<svg class="vz" width="' + Wt2 + '" height="' + H2 + '">' + svg + '</svg>' + under, label: label };
}

/** The values at the marks, the highlighted one first; of very many, some. */
function writeTags(P: ReturnType<typeof placer>, tags: { t: string; at: Spot[]; hot: boolean }[], o: TextOptions) {
  var each = Math.ceil(tags.length / 600), out = ''; tags = tags.filter(function (t, i) { return t.hot || i % each === 0; }); tags.filter(function (t) { return t.hot; }).concat(tags.filter(function (t) { return !t.hot; })).forEach(function (t) { out += P.put(t.t, t.at, o, t.hot ? 1 : 0); }); return out;
}
/** The ends of an axis that goes to the data, with a little air: past 0 only when the data goes there. */
function fitted(all: any[]) {
  var vs = all.filter(function (v) { return v !== null && v !== undefined && isFinite(v); }).map(Number); if (!vs.length) return null;
  var a = Math.min.apply(null, vs), b = Math.max.apply(null, vs), air = (b - a) * 0.05 || Math.abs(a) * 0.05 || 1; return [a >= 0 ? Math.max(0, a - air) : a - air, b <= 0 ? Math.min(0, b + air) : b + air];
}

function drawScatter(ctx: DrawContext) {
  var vm = ctx.vm, sh = vm.shelves, val = ctx.val, gs = vm.groups;
  var xm = sh.cols.filter(isM)[0], ym = sh.rows.filter(isM)[0], sm = sh.size.filter(isM)[0], lp = sh.label.filter(function (p) { return !isM(p); }), sf = seriesFn(ctx);
  tableCalcs(ctx, [], function () { return ''; }, function () { return 0; });
  var W = vm.width || 800, H = (vm.height || 400) - 10, L = 72, B = 36, Tp = 10, RR = 16, st = ctx.st, tidy = Object.keys(st).length > 0;
  var pts = gs.filter(function (g) { return val(g, xm) !== null && val(g, ym) !== null; });
  var xs = pts.map(function (g) { return Number(val(g, xm)); }), ys = pts.map(function (g) { return Number(val(g, ym)); });
  var fx = st.from === 'fit' ? fitted(xs) : null, fy = fx && fitted(ys), ey = fy || [Math.min.apply(null, [0].concat(ys)), Math.max.apply(null, [1].concat(ys))]; if (st.line) ey = [Math.min(ey[0], st.line.value), Math.max(ey[1], st.line.value)];
  var ax: Axis = fx ? nice(fx[0], fx[1], 5, xm) : nice(Math.min.apply(null, [0].concat(xs)), Math.max.apply(null, [1].concat(xs)), 5, xm), ay: Axis = nice(ey[0], ey[1], 5, ym); ax.fine = ay.fine = !!fx;
  if (tidy) RR = Math.max(16, 4 + 2.9 * tickV(ax, ax.ticks[ax.ticks.length - 1], xm).length);
  if (tidy) L = Math.max(72, 24 + 5.8 * Math.max.apply(null, ay.ticks.map(function (t) { return tickV(ay, t, ym).length; })));
  var tr = R.wanted(vm.analytics), under = '', keys = tr && tr.by && sf.cp ? uniq(pts.map(function (g) { return g.v[sf.cp.id]; })).sort(cmpOf(sf.cp)) : [undefined], tight = H < 260;
  var trends = !tr ? [] : keys.map(function (k) {
    var mine = pts.filter(function (g) { return keys.length < 2 || JSON.stringify(g.v[sf.cp.id]) === JSON.stringify(k); }), step = ax.ticks[1] - ax.ticks[0];
    return { f: R.fit(mine.map(function (g) { return [Number(val(g, xm)), Number(val(g, ym))]; }), tr!.fit), xs: mine.map(function (g) { return Number(val(g, xm)); }), color: keys.length > 1 ? ctx.color(k) : undefined,
      o: { fmt: function (y: number) { return num(ym, y); }, own: own, esc: esc, unit: 'one', x: head(xm), step: step, stepText: num(xm, step), name: keys.length > 1 ? said(sf.cp, k) : '', scatter: true, tight: tight } };
  });
  if (tr) { var below = R.note(trends); under = below.html; H = Math.max(140, H - R.room(below.chars, W)); }
  var X = function (v: number) { return L + (v - ax.lo) / (ax.hi - ax.lo) * (W - L - RR); }, Y = function (v: number) { return H - B - (v - ay.lo) / (ay.hi - ay.lo) * (H - B - Tp); };
  var ss = sm ? pts.map(function (g) { return Number(val(g, sm)) || 0; }) : [], smin = Math.min.apply(null, ss.concat([0])), smax = Math.max.apply(null, ss.concat([1]));
  var cmv = sf.cm ? pts.map(function (g) { return Number(val(g, sf.cm)) || 0; }) : [], cmLo = Math.min.apply(null, cmv.concat([0])), cmHi = Math.max.apply(null, cmv.concat([1]));
  var s = '';
  var every = thin(xm, ax, W - L - RR), bare1 = st.grid === false;
  ax.ticks.forEach(function (t, i) { s += (bare1 ? '' : '<line x1="' + X(t) + '" x2="' + X(t) + '" y1="' + Tp + '" y2="' + (H - B) + '" class="vz-grid"/>') + (i % every ? '' : T(X(t), H - B + 14, tickV(ax, t, xm), { anchor: 'middle', size: 10 })); });
  ay.ticks.forEach(function (t) { s += (bare1 ? '' : '<line x1="' + L + '" x2="' + (W - RR) + '" y1="' + Y(t) + '" y2="' + Y(t) + '" class="vz-grid"/>') + T(L - 6, Y(t) + 3, tickV(ay, t, ym), { anchor: 'end', size: 10 }); });
  if (bare1) s += '<path d="M' + L + ',' + Tp + 'V' + (H - B) + 'H' + (W - RR) + '" fill="none" class="vz-axis"/>';
  s += T((L + W) / 2, H - 4, head(xm), { anchor: 'middle', weight: 700, ink: 1 }) + T(14, (H - B) / 2, st.axis === undefined ? head(ym) : own(clip(st.axis, Math.floor((H - B) / 6.4))), { anchor: 'middle', weight: 700, rot: -90, ink: 1 });
  // Names of the points: the fields on Label; when the format asks for them, else the field that tells the points apart.
  var P = placer(L, Tp - 8, W, H - B), names = st.labels === 'off' ? [] : lp.length || st.labels !== 'on' ? lp : splitBy(sh, ['detail', 'color', 'tooltip', 'size', 'cols', 'rows'], []).slice(0, 1), tags: { t: string; at: Spot[]; hot: boolean }[] = [];
  if (st.highlight !== undefined) pts = pts.filter(function (g) { return !ctx.hot(g); }).concat(pts.filter(ctx.hot));      // the ones to look at lie on top
  if (st.line) { var gy = Y(st.line.value); s += '<line x1="' + L + '" x2="' + (W - RR) + '" y1="' + gy + '" y2="' + gy + '"' + LINE; }
  pts.forEach(function (g) {
    var r = sm ? 4 + 12 * Math.sqrt(smax > smin ? ((Number(val(g, sm)) || 0) - smin) / (smax - smin) : 0.5) : 6;
    var col = !sf.cp && sf.cm ? ctx.seq(Number(val(g, sf.cm)) || 0, cmLo, cmHi) : ctx.hue(g);
    s += '<circle data-k="' + ctx.mark(g) + '" cx="' + X(Number(val(g, xm))) + '" cy="' + Y(Number(val(g, ym))) + '" r="' + r + '" fill="' + col + '" fill-opacity=".75" stroke="var(--surface,#fff)"/>';
    if (tidy) {
      var px = X(Number(val(g, xm))), py = Y(Number(val(g, ym))); P.soft([px - r, py - r, px + r, py + r]);
      if (names.length) tags.push({ t: names.map(function (p) { return said(p, g.v[p.id]); }).join(' · '), at: [[px + r + 3, py + 3, 'start'], [px - r - 3, py + 3, 'end'], [px, py - r - 4, 'middle'], [px, py + r + 11, 'middle']], hot: ctx.hot(g) });
    } else if (lp.length && pts.length <= 80) s += T(X(Number(val(g, xm))) + r + 3, Y(Number(val(g, ym))) + 3, lp.map(function (p) { return said(p, g.v[p.id]); }).join(' · '), { size: 10, ink: 1 });
  });
  if (st.line) s += P.put(lineText(st, ym, W - RR - L - 10), [[W - RR - 4, gy! - 4, 'end'], [W - RR - 4, gy! + 12, 'end'], [L + 6, gy! - 4, 'start'], [L + 6, gy! + 12, 'start']], { weight: 600, ink: 1, halo: true }, 2);
  s += writeTags(P, tags, { ink: 1, halo: true });
  trends.forEach(function (t) {
    if (t.f.why) return;
    var x1 = Math.min.apply(null, t.xs), x2 = Math.max.apply(null, t.xs), xy = []; for (var i = 0; i <= 32; i++) { var x = x1 + (x2 - x1) * i / 32; xy.push([X(x), x]); }
    s = R.draw(t.f, xy, Y, Tp, H - B, !!tr!.band, t.color) + s;            // behind the points
  });
  ctx.nMarks = pts.length;
  return { html: '<svg class="vz" width="' + W + '" height="' + H + '">' + s + '</svg>' + under, label: 'Scatter' };
}

/** The size of a number in the middle of a drawing: smaller when the format of the chart makes it longer than its place. */
function within(p: VizPill, t: string, w: number, size: number) { return counted(p) ? Math.max(8, Math.min(size, Math.floor(w / (t.length * 0.58)))) : size; }
function drawPie(ctx: DrawContext) {
  var vm = ctx.vm, sh = vm.shelves, all = ([] as VizPill[]).concat(sh.cols, sh.rows, sh.color, sh.size, sh.label, sh.tooltip, sh.detail);
  var D0 = sh.color.filter(function (p) { return !isM(p); })[0] || all.filter(function (p) { return !isM(p); })[0];
  var M0 = sh.size.filter(isM)[0] || sh.label.filter(isM)[0] || all.filter(isM)[0];
  if (!D0 || !M0) return { html: '<div class="vz-empty">A pie chart requires a dimension on Color and a measure on Size.</div>', label: 'Pie' };
  // One slice per value of D0: the caller asks the source for exactly that grouping (no double counting).
  var by = new Map();
  vm.groups.forEach(function (g) { var k = JSON.stringify(g.v[D0.id]), e = by.get(k); if (!e) { e = { g: g, v: 0 }; by.set(k, e); } e.v += Number(g.m[M0.id]) || 0; });
  var sl = Array.from(by.values()).sort(function (a, b) { return !D0.sort && L.isList(D0.order) ? cmpOf(D0)(a.g.v[D0.id], b.g.v[D0.id]) : b.v - a.v; });
  var st = ctx.st, alone = st.legend === 'off';                 // without its legend the pie stands in the middle
  var tot = sl.reduce(function (s, x) { return s + Math.max(0, x.v); }, 0), H = Math.min((vm.height || 400) - 10, 420), lgW = alone ? 0 : 58 + (counted(M0) ? 5.6 : 6.2) * Math.max.apply(null, sl.slice(0, 18).map(function (x) { return (dimLabel(D0, x.g.v[D0.id]) + ' — ' + num(M0, Math.max(0, x.v))).length; }).concat([0])), R = Math.max(54, Math.min(H / 2 - 20, ((vm.width || 800) - 34 - lgW) / 2)), cx = alone ? (vm.width || 800) / 2 : R + 30, cy = H / 2, a = -Math.PI / 2, s = '';
  sl.forEach(function (x, i) {
    var v = Math.max(0, x.v), angle = tot ? v / tot * 2 * Math.PI : 0, a2 = a + angle, big = angle > Math.PI ? 1 : 0, col = ctx.hue(x.g);
    var P = function (r: number, t: number) { return (cx + r * Math.cos(t)).toFixed(1) + ',' + (cy + r * Math.sin(t)).toFixed(1); };
    if (angle >= 2 * Math.PI - 1e-6) s += '<circle data-k="' + ctx.mark(x.g) + '" cx="' + cx + '" cy="' + cy + '" r="' + (R * 0.775) + '" fill="none" stroke="' + col + '" stroke-width="' + (R * 0.45) + '"/>';
    else s += '<path data-k="' + ctx.mark(x.g) + '" d="M' + P(R, a) + ' A' + R + ',' + R + ' 0 ' + big + ' 1 ' + P(R, a2) + ' L' + P(R * 0.55, a2) + ' A' + (R * 0.55) + ',' + (R * 0.55) + ' 0 ' + big + ' 0 ' + P(R * 0.55, a) + 'Z" fill="' + col + '" stroke="var(--surface,#fff)" stroke-width="2"/>';
    if (angle > 0.25 && st.labels !== 'off') s += T(cx + R * 0.78 * Math.cos(a + angle / 2), cy + R * 0.78 * Math.sin(a + angle / 2) + 4, (v / tot * 100).toFixed(0) + '%', { anchor: 'middle', fill: st.highlight === undefined ? '#fff' : inkOn(col), weight: 700, size: 11 });
    if (i < 18 && !alone) s += '<rect x="' + (cx + R + 40) + '" y="' + (20 + i * 22) + '" width="11" height="11" rx="2" fill="' + col + '"/>' + T(cx + R + 58, 30 + i * 22, said(D0, x.g.v[D0.id]) + ' — ' + num(M0, v), { ink: 1 });
    a = a2;
  });
  s += T(cx, cy - 2, num(M0, tot), { anchor: 'middle', size: within(M0, num(M0, tot), R * 1.02, 18), weight: 800, ink: 1 }) + T(cx, cy + 16, named(M0), { anchor: 'middle', size: 10 });
  ctx.nMarks = sl.length;
  return { html: '<svg class="vz" width="' + (alone ? vm.width || 800 : Math.min(cx + R + 320, Math.max(vm.width || 800, cx + R + lgW))) + '" height="' + H + '">' + s + '</svg>', label: 'Pie' };
}

var need = function (text: string, label: string) { return { html: '<div class="vz-empty">' + text + '</div>', label: label }; };
/** Every field that splits the groups, once each. */
function dimsOf(sh: Shelves) { return splitBy(sh, ['cols', 'rows', 'color', 'detail', 'label', 'size', 'tooltip'], []); }
var NOTE = 44;                                         // the height of a note under a chart: the chart leaves room for it
function room(chars: number, W: number) { return 26 + 17 * Math.ceil(chars * 6.4 / Math.max(200, W - 10)); }      // the same for a note of several lines
var noParts = function () { return ''; }, first = function () { return 0; };

function drawDual(ctx: DrawContext) {
  var sh = ctx.vm.shelves;
  if (sh.rows.filter(isM).length !== 2 || sh.cols.some(isM) || !sh.cols.concat(sh.rows).some(function (p) { return !isM(p); })) return need('A dual-axis chart requires a dimension on Columns and two measures on Rows.', 'Dual axis');
  return { html: drawAxis(ctx, false, true).html, label: 'Dual axis' };
}

/** Rectangles whose areas follow the values, each as square as it can be (squarified treemap). items: [{ v }], largest first. */
function squarify(items: any[], x: number, y: number, w: number, h: number) {
  var out: any[] = [], tot = items.reduce(function (s, i) { return s + i.v; }, 0), k = tot > 0 ? w * h / tot : 0, i = 0;
  var worst = function (row: any[], sum: number, side: number) { var a = sum * k; return Math.max(side * side * row[0].v * k / (a * a), a * a / (side * side * row[row.length - 1].v * k)); };
  while (i < items.length) {
    var side = Math.min(w, h), row = [items[i]], sum = items[i].v; i++;
    while (i < items.length && worst(row.concat([items[i]]), sum + items[i].v, side) <= worst(row, sum, side)) { sum += items[i].v; row.push(items[i]); i++; }
    var thick = side > 0 ? sum * k / side : 0, at = 0;
    row.forEach(function (it) { var len = it.v * k / (thick || 1); out.push(w >= h ? { it: it, x: x, y: y + at, w: thick, h: len } : { it: it, x: x + at, y: y, w: len, h: thick }); at += len; });
    if (w >= h) { x += thick; w -= thick; } else { y += thick; h -= thick; }
  }
  return out;
}
function inkOn(col: string) {                                  // black or white text, whichever reads better on this colour
  if (/^#.{8}$/.test(col)) return 'var(--text,#16123F)';        // a pale one lets the card through: the text of the card
  var c = col.charAt(0) === '#' ? [1, 3, 5].map(function (i) { return parseInt(col.substr(i, 2), 16); }) : col.match(/\d+/g)!.map(Number);
  var l = c.slice(0, 3).map(function (v) { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); });
  return 0.2126 * l[0] + 0.7152 * l[1] + 0.0722 * l[2] > 0.3 ? '#16123F' : '#fff';
}
/** Only these groups are drawn: a highlighted value that is not among them turns nothing grey. */
function drawn(ctx: DrawContext, gs: Group[]) { if (ctx.st.highlight !== undefined && !gs.some(ctx.hot)) ctx.st = S.among(ctx.st, []); }
function drawTreemap(ctx: DrawContext) {
  var vm = ctx.vm, sh = vm.shelves, sf = seriesFn(ctx), D = dimsOf(sh), M0 = sh.size.filter(isM)[0] || sh.label.filter(isM)[0] || ctx.ms[0], MAXT = 1500;
  if (!D.length || !M0) return need('A treemap requires a dimension and a measure on Size.', 'Treemap');
  tableCalcs(ctx, [], noParts, first);
  var W = vm.width || 800, all = vm.groups.map(function (g) { return { g: g, v: Number(ctx.val(g, M0)) || 0 }; });
  var items = all.filter(function (x) { return x.v > 0; }).sort(function (a, b) { return b.v - a.v; }), more = Math.max(0, items.length - MAXT), left = all.length - items.length; items = items.slice(0, MAXT); drawn(ctx, items.map(function (x) { return x.g; }));
  var H = Math.max(120, (vm.height || 400) - 10 - (more ? NOTE : 0) - (left ? NOTE : 0));
  var cmv = sf.cm ? items.map(function (x) { return Number(ctx.val(x.g, sf.cm)) || 0; }) : [], lo = Math.min.apply(null, cmv.concat([0])), hi = Math.max.apply(null, cmv.concat([1]));
  var col = function (g: Group) { return !sf.cp && sf.cm ? ctx.seq(Number(ctx.val(g, sf.cm)) || 0, lo, hi) : ctx.hue(g); }, s = '', rects;
  var inner = sf.cp && D.length > 1 ? D.filter(function (p) { return p !== sf.cp; }) : D;
  if (inner !== D) {                                   // the values of the colour field stay together
    var by = new Map(); items.forEach(function (x) { var k = JSON.stringify(x.g.v[sf.cp.id]), e = by.get(k); if (!e) { e = { v: 0, kids: [] }; by.set(k, e); } e.v += x.v; e.kids.push(x); });
    rects = squarify(Array.from(by.values()).sort(function (a, b) { return b.v - a.v; }), 0, 0, W, H).reduce(function (a, r) { return a.concat(squarify(r.it.kids, r.x + 1, r.y + 1, Math.max(0, r.w - 2), Math.max(0, r.h - 2))); }, []);
  } else rects = squarify(items, 0, 0, W, H);
  rects.forEach(function (r: any) {
    var c = col(r.it.g), ink = inkOn(c), name = shown(inner.map(function (p) { return said(p, r.it.g.v[p.id]); }).join(' · ')), n = Math.floor((r.w - 10) / 6.3);
    s += '<rect data-k="' + ctx.mark(r.it.g) + '" x="' + r.x.toFixed(1) + '" y="' + r.y.toFixed(1) + '" width="' + Math.max(0.5, r.w).toFixed(1) + '" height="' + Math.max(0.5, r.h).toFixed(1) + '" fill="' + c + '" stroke="var(--surface,#fff)"/>';
    if (n < 3 || r.h < 18 || ctx.st.labels === 'off') return;
    s += T(r.x + 6, r.y + 14, own(name.length > n ? name.slice(0, n - 1) + '…' : name), { fill: ink, weight: 600 });
    var t = num(M0, r.it.v); if (r.h >= 34 && t.length <= n) s += T(r.x + 6, r.y + 28, t, { fill: ink, size: 10 });
  });
  ctx.nMarks = rects.length;
  return { html: '<svg class="vz vz-tree" width="' + W + '" height="' + H + '">' + s + '</svg>' + (more ? '<div class="vz-note">Showing the ' + MAXT + ' largest of ' + (MAXT + more) + ' values.</div>' : '')
    + (left ? '<div class="vz-note">Values that are empty, zero or below zero are not drawn: ' + left + '.</div>' : ''), label: 'Treemap' };
}

/** The place of a share q in sorted numbers, between two of them when needed (as QUARTILE.INC in Excel). */
function quantile(a: number[], q: number) { var i = (a.length - 1) * q, l = Math.floor(i); return a[l] + (a[Math.min(a.length - 1, l + 1)] - a[l]) * (i - l); }
/** Box: the middle half, with the median. Whiskers: the furthest values within 1.5 times the height of the box. */
function boxOf(values: number[]) {
  var a = values.slice().sort(function (x, y) { return x - y; }), q1 = quantile(a, 0.25), q3 = quantile(a, 0.75), r = 1.5 * (q3 - q1), ins = a.filter(function (v) { return v >= q1 - r && v <= q3 + r; });
  return { n: a.length, q1: q1, med: quantile(a, 0.5), q3: q3, lo: ins[0], hi: ins[ins.length - 1] };
}
function drawBox(ctx: DrawContext) {
  var vm = ctx.vm, sh = vm.shelves, val = ctx.val, M0 = sh.rows.concat(sh.cols).filter(isM)[0] || ctx.ms[0], cat = splitBy(sh, ['cols', 'rows'], []), pts = splitBy(sh, ['color', 'detail', 'label', 'size', 'tooltip'], cat), sf = seriesFn(ctx);
  if (!M0 || !pts.length) return need('A box plot requires a measure, and a dimension on Detail: each of its values is one point.', 'Box plot');
  tableCalcs(ctx, cat, sf.key, first);
  var cats = catOrder(vm.groups, cat, M0, val), ci = new Map(cats.map(function (c, i) { return [c.k, i]; })), by = cats.map(function (): Group[] { return []; });
  vm.groups.forEach(function (g) { var v = val(g, M0); if (v !== null && v !== undefined && isFinite(v)) by[ci.get(JSON.stringify(cat.map(function (p) { return g.v[p.id]; })))!].push(g); });
  var every = by.reduce(function (a, x) { return a.concat(x); }, []).map(function (g) { return Number(val(g, M0)); });
  if (!every.length) return need('No data for the current filters.', 'Box plot');
  var W = vm.width || 800, H = Math.max(150, (vm.height || 400) - 10 - NOTE), L = side(M0, Math.min.apply(null, every), Math.max.apply(null, every)), plot = W - L - 10, cw = vm.fit === 'standard' ? Math.max(48, plot / cats.length) : Math.max(8, plot / cats.length), Wt = L + cw * cats.length + 10;
  var name = function (c: Category) { return shown(cat.map(function (p, i) { return said(p, c.vals[i]); }).join(' · ')); }, longest = Math.max.apply(null, cats.map(function (c) { return name(c).length; })), rot = cat.length && cw < longest * 6.2 + 6, B = !cat.length ? 10 : rot ? Math.min(84, longest * 5 + 14) + 6 : 26, step = Math.max(1, Math.ceil(12 / cw));
  var bot = H - B, ax = nice(every.reduce(function (a, b) { return Math.min(a, b); }), every.reduce(function (a, b) { return Math.max(a, b); }), Math.max(2, Math.floor((bot - 30) / 45)), M0), Y = function (v: number) { return bot - (v - ax.lo) / (ax.hi - ax.lo) * (bot - 30); };
  var s = T(4, 12, head(M0), { weight: 700, ink: 1 });
  ax.ticks.forEach(function (t) { s += '<line x1="' + L + '" x2="' + (Wt - 10) + '" y1="' + Y(t) + '" y2="' + Y(t) + '" class="vz-grid"/>' + T(L - 6, Y(t) + 3, tickV(ax, t, M0), { anchor: 'end', size: 10 }); });
  ctx.nMarks = 0;
  by.forEach(function (a, i) {
    var cx = L + cw * i + cw / 2, bw = Math.max(4, Math.min(56, cw * 0.5)), f = function (v: number) { return num(M0, v); };
    if (a.length) {
      var b = boxOf(a.map(function (g) { return Number(val(g, M0)); })), line = function (x1: number, y1: number, x2: number, y2: number, w: number) { return '<line x1="' + x1 + '" x2="' + x2 + '" y1="' + y1 + '" y2="' + y2 + '" class="vz-trend" stroke-width="' + w + '"/>'; };
      s += '<g><title>' + esc((cat.length ? own(name(cats[i])) + ': ' : '') + part('median ' + own(f(b.med)) + ', middle half ' + own(f(b.q1)) + ' to ' + own(f(b.q3)) + ', ' + own(b.n) + ' values')) + '</title>' + line(cx, Y(b.hi), cx, Y(b.q3), 1) + line(cx, Y(b.q1), cx, Y(b.lo), 1) + line(cx - bw / 4, Y(b.hi), cx + bw / 4, Y(b.hi), 1) + line(cx - bw / 4, Y(b.lo), cx + bw / 4, Y(b.lo), 1)
        + '<rect x="' + (cx - bw / 2) + '" y="' + Y(b.q3) + '" width="' + bw + '" height="' + Math.max(1, Y(b.q1) - Y(b.q3)) + '" fill="' + ctx.pal[0] + '" fill-opacity=".18" stroke="' + ctx.pal[0] + '"/>' + line(cx - bw / 2, Y(b.med), cx + bw / 2, Y(b.med), 2.2) + '</g>';
      // Many points: only the ones outside the whiskers, which are the ones to look at.
      a.forEach(function (g, j) {
        var v = Number(val(g, M0)), out = v < b.lo || v > b.hi; if (a.length > 200 && !out) return;
        var dx = out ? 0 : ((j * 0.618034) % 1 - 0.5) * bw * 0.7; ctx.nMarks++;
        s += '<circle data-k="' + ctx.mark(g) + '" cx="' + (cx + dx).toFixed(1) + '" cy="' + Y(v).toFixed(1) + '" r="' + (out ? 4 : 2.8) + '" fill="' + (sf.cp ? ctx.color(g.v[sf.cp.id]) : out ? ctx.pal[1] : ctx.pal[0]) + '" fill-opacity="' + (out ? 0.95 : 0.55) + '"/>';
      });
      if (vm.labels && cw > 60 && (!counted(M0) || f(b.med).length * 5.8 + 6 < cw - bw / 2)) s += T(counted(M0) ? Math.min(cx + bw / 2 + 4, Wt - 2 - 5.8 * f(b.med).length) : cx + bw / 2 + 4, Y(b.med) + 3, f(b.med), { size: 10, ink: 1, halo: counted(M0) });
    }
    if (cat.length && i % step === 0) { var t = name(cats[i]); s += rot ? T(cx + 3, bot + 12, own(t.slice(0, 18)), { anchor: 'end', size: 10, rot: -55, ink: 1 }) : T(cx, bot + 16, own(t), { anchor: 'middle', size: 10, ink: 1 }); }
  });
  return { html: '<svg class="vz" width="' + Wt + '" height="' + H + '">' + s + '</svg><div class="vz-note">Box: the middle half of the values, with the median. Whiskers: the furthest values within 1.5 times the height of the box.</div>', label: 'Box plot' };
}

/** Points on their coordinates, in the projection of web maps. There is no map underneath: nothing is fetched from outside. */
function drawMap(ctx: DrawContext) {
  var vm = ctx.vm, sh = vm.shelves, lon = sh.cols[0], lat = sh.rows[0], sf = seriesFn(ctx), sm = sh.size.filter(isM)[0], lp = sh.label.filter(function (p) { return !isM(p); });
  if (!lon || !lat) return need('A map requires a longitude field on Columns and a latitude field on Rows.', 'Map');
  tableCalcs(ctx, [], noParts, first);
  var num = function (g: Group, p: VizPill) { var v = isM(p) ? ctx.val(g, p) : g.v[p.id]; return v === null || v === undefined || v === '' ? NaN : Number(v); };
  var my = function (d: number) { return Math.log(Math.tan(Math.PI / 4 + d * Math.PI / 360)) * 180 / Math.PI; }, inv = function (y: number) { return (Math.atan(Math.exp(y * Math.PI / 180)) * 2 - Math.PI / 2) * 180 / Math.PI; };
  // 0, 0 is a point in the ocean: in data it stands for «not known».
  var pts = vm.groups.map(function (g) { return { g: g, x: num(g, lon), y: num(g, lat) }; }).filter(function (p) { return Math.abs(p.x) <= 180 && Math.abs(p.y) <= 85 && !(p.x === 0 && p.y === 0); }), bad = vm.groups.length - pts.length;
  if (!pts.length) return need('No usable coordinates: longitude (−180 to 180) goes on Columns, latitude (−85 to 85) on Rows.', 'Map');
  var W = vm.width || 800, H = Math.max(160, (vm.height || 400) - 10 - (bad ? 2 : 1) * NOTE), pad = 34, xs = pts.map(function (p) { return p.x; }), ys = pts.map(function (p) { return my(p.y); }), lo = function (a: number[]) { return a.reduce(function (x, y) { return Math.min(x, y); }); }, hi = function (a: number[]) { return a.reduce(function (x, y) { return Math.max(x, y); }); };
  var x0 = (lo(xs) + hi(xs)) / 2, y0 = (lo(ys) + hi(ys)) / 2, k = Math.min((W - 2 * pad) / Math.max(hi(xs) - lo(xs), 0.02), (H - 2 * pad) / Math.max(hi(ys) - lo(ys), 0.02));     // one scale for both: shapes stay true
  var X = function (v: number) { return W / 2 + (v - x0) * k; }, Y = function (v: number) { return H / 2 - (my(v) - y0) * k; }, s = '', deg = function (v: number, a: string, b: string) { return Math.abs(+v.toFixed(3)) + '°' + (v > 1e-9 ? a : v < -1e-9 ? b : ''); };
  nice(x0 - W / 2 / k, x0 + W / 2 / k, 6).ticks.forEach(function (t) { if (X(t) > 20 && X(t) < W - 20 && Math.abs(t) <= 180) s += '<line x1="' + X(t) + '" x2="' + X(t) + '" y1="0" y2="' + H + '" class="vz-grid"/>' + T(X(t), H - 4, deg(t, 'E', 'W'), { anchor: 'middle', size: 9 }); });
  nice(inv(y0 - H / 2 / k), inv(y0 + H / 2 / k), 5).ticks.forEach(function (t) { if (Math.abs(t) <= 85 && Y(t) > 10 && Y(t) < H - 16) s += '<line x1="0" x2="' + W + '" y1="' + Y(t) + '" y2="' + Y(t) + '" class="vz-grid"/>' + T(3, Y(t) - 3, deg(t, 'N', 'S'), { size: 9 }); });
  var sv = function (p: any) { return Math.max(0, Number(ctx.val(p.g, sm)) || 0); }, smax = sm ? hi(pts.map(sv)) || 1 : 1, cmv = sf.cm ? pts.map(function (p) { return Number(ctx.val(p.g, sf.cm)) || 0; }) : [0], cl = Math.min(0, lo(cmv)), ch = hi(cmv);
  var big = Math.max(5, Math.min(15, Math.min(W, H) / 30)), rad = function (p: any) { return sm ? 3 + big * Math.sqrt(sv(p) / smax) : 5; };
  pts.sort(function (a, b) { return rad(b) - rad(a); }).forEach(function (p) {
    s += '<circle data-k="' + ctx.mark(p.g) + '" cx="' + X(p.x).toFixed(1) + '" cy="' + Y(p.y).toFixed(1) + '" r="' + rad(p).toFixed(1) + '" fill="' + (sf.cp ? ctx.color(p.g.v[sf.cp.id]) : sf.cm ? ctx.seq(Number(ctx.val(p.g, sf.cm)) || 0, cl, ch) : ctx.pal[0]) + '" fill-opacity=".7" stroke="var(--surface,#fff)"/>';
    if (lp.length && pts.length <= 80) s += T(X(p.x) + rad(p) + 3, Y(p.y) + 3, lp.map(function (q) { return said(q, p.g.v[q.id]); }).join(' · '), { size: 10, ink: 1 });
  });
  var km = 111.32 * Math.cos(inv(y0) * Math.PI / 180) / k, one = Math.pow(10, Math.floor(Math.log10(km * 120))), bar = [5, 2, 1].map(function (n) { return n * one; }).filter(function (n) { return n <= km * 120; })[0];
  s += '<path d="M' + (W - 14 - bar / km) + ',' + (H - 24) + ' v5 h' + bar / km + ' v-5" fill="none" class="vz-trend"/>' + T(W - 14, H - 28, bar >= 1 ? bar + ' km' : Math.round(bar * 1000) + ' m', { anchor: 'end', size: 10, ink: 1 });
  ctx.nMarks = pts.length;
  return { html: '<svg class="vz" width="' + W + '" height="' + H + '">' + s + '</svg><div class="vz-note">Points are placed by longitude and latitude. There is no background map.</div>' + (bad ? '<div class="vz-note">Points without usable coordinates are not drawn: ' + bad + '.</div>' : ''), label: 'Map' };
}

/** What marks.js and steps.js draw with. */
var kit = { esc: esc, T: T, title: title, pfmt: pfmt, fmtV: fmtV, num: num, thin: thin, written: written, side: side, within: within, drawn: drawn, counted: counted, dimLabel: dimLabel, isM: isM, dimsOf: dimsOf, splitBy: splitBy, need: need, NOTE: NOTE, room: room, nice: nice, tickV: tickV, series: seriesFn, cmpOf: cmpOf, uniq: uniq, inkOn: inkOn, grad: grad, tableCalcs: tableCalcs,
  own: own, part: part, shown: shown, said: said, named: named, head: head };

function drawKpi(ctx: DrawContext) {
  var g = ctx.vm.groups[0];
  tableCalcs(ctx, [], function () { return ''; }, function () { return 0; });
  ctx.nMarks = ctx.ms.length;
  var k = ctx.mark(g);
  if (ctx.vm.kpi) return drawNumbers(ctx, g, k);
  return { html: '<div class="vz-kpis">' + ctx.ms.map(function (m) { var t = num(m, ctx.val(g, m)); return '<div class="vz-kpi" data-k="' + k + '"><div class="l">' + esc(head(m)) + '</div><div class="v"' + sized(m, t, (ctx.vm.width || 600) - 52, 30) + '>' + esc(t) + '</div></div>'; }).join('') + '</div>', label: 'Big number' };
}

/** A longer number of a formatted chart stays inside its card. */
function sized(m: VizPill, t: string, w: number, size: number) { var s = within(m, t, w * 0.92, size); return s < size ? ' style="font-size:' + s + 'px;line-height:' + (size < 30 ? 32 : 43) + 'px;white-space:nowrap"' : ''; }
/** Big numbers with what they are next to another period, and their line over time. Up is an arrow and a sign first, a colour second;
 *  a percentage changes by points, not by percent. The period that is not over is a dashed end of the line. */
function drawNumbers(ctx: DrawContext, g: Group, k: number): Drawing {
  var vm = ctx.vm, K = vm.kpi!, n = ctx.ms.length, flat1 = (vm.height || 400) < 200, W = Math.max(110, (vm.width || 600) - (flat1 ? 0 : 20)), per = Math.max(1, Math.min(n, Math.floor((W + 12) / 212))), lines = Math.ceil(n / per), tight = flat1, bare1 = n === 1 && tight;
  var cw = Math.floor((W - 12 * (per - 1)) / per) - 1, padX = bare1 ? 0 : tight ? 16 : 20, inner = cw - 2 * padX - (bare1 ? 0 : 2), used = (tight ? 0 : 14) + (bare1 ? 0 : 38) + (tight ? 32 : 40) + (K.cmp ? 20 : 0), tall = Math.max(24, Math.min(120, (vm.height || 400) / lines - used - (tight ? 10 : 34)));
  var than = K.cmp === 'ly' ? 'a year ago' : 'previous period', by = (vm.grand && vm.grand.byCol) || {}, days = Object.keys(by).map(function (x) { return { d: JSON.parse(x)[0], m: by[x] }; }).filter(function (x) { return !!x.d; }).sort(function (a, b) { return a.d < b.d ? -1 : 1; });
  g.tip = [];
  var cards = ctx.ms.map(function (m) {
    var v = ctx.val(g, m), f = pfmt(m), h = '<div class="vz-kpi" data-k="' + k + '" style="width:' + cw + 'px">' + (bare1 ? '' : '<div class="l">' + esc(head(m)) + '</div>') + '<div class="v"' + sized(m, num(m, v), inner, tight ? 26 : 30) + '>' + esc(num(m, v)) + '</div>';
    if (K.cmp && !m.calc && !m.change && !m.carry) {
      var was = g.m[m.id + '~was'], none = was === null || was === undefined || v === null || v === undefined, d = none ? 0 : v - was!, pts = f === 'pct', no = none || (!pts && !was);
      var t = pts ? (Math.abs(d) * 100).toFixed(1) + ' points' : fmtV(Math.abs(was ? d / Math.abs(was) : 0), 'pct'), flat = !no && Number((pts ? d * 100 : was ? d / Math.abs(was) * 100 : 0).toFixed(1)) === 0, good = (d > 0) === !K.down[m.id];
      h += '<div class="d"' + (K.note ? ' title="' + esc(bare(note(K.note))) + '"' : '') + '>' + (no ? '<span>' + esc(part(K.why || (none ? 'No figure for the ' + than : 'Nothing in the ' + than).replace(/(for|in) the a year/, 'a year'))) + '</span>'
        : '<b class="' + (flat ? '' : good ? 'vz-good' : 'vz-bad') + '">' + (flat ? '= ' : d > 0 ? '▲ +' : '▼ −') + esc(part(t)) + '</b> <span>' + esc(part('vs ' + than)) + '</span>') + '</div>';
      if (!none) g.tip!.push([part(part(head(m)) + ' · ' + part(than)), num(m, was)]);
    }
    return h + (K.line && !m.calc && !m.change && !m.carry ? spark(days.map(function (x) { return { d: x.d, v: x.m[m.id] }; }), inner, tall, ctx.tint(undefined, null, vm.pal ? ctx.pal[0] : 'var(--brand,#4C3FE0)'), K.level, vm.today) : '') + '</div>';
  });
  return { html: '<div class="vz-kpis' + (tight ? ' tight' : '') + (bare1 ? ' one' : '') + '">' + cards.join('') + '</div>', label: 'Big number' };
}
/** The line under a number: no axis, its last value a dot. It shows a course, not sizes, so it does not start at 0. */
function spark(pts: { d: string; v: number | null | undefined }[], w: number, h: number, color: string, level?: string, today?: string) {
  var p = pts.filter(function (x) { return x.v !== null && x.v !== undefined && isFinite(x.v); }) as { d: string; v: number }[]; if (p.length < 2) return '';
  var at = function (d: string) { return Date.parse(d + 'T00:00:00Z'); }, a = at(p[0].d), z = at(p[p.length - 1].d), vs = p.map(function (x) { return x.v; }), lo = Math.min.apply(null, vs), hi = Math.max.apply(null, vs), last = p[p.length - 1];
  var X = function (d: string) { return 3 + (w - 8) * (at(d) - a) / (z - a); }, Y = function (v: number) { return hi === lo ? h / 2 : 4 + (h - 8) * (1 - (v - lo) / (hi - lo)); }, xy = p.map(function (x) { return X(x.d).toFixed(1) + ',' + Y(x.v).toFixed(1); });
  var open = !!today && Q.shiftLevel(last.d, level, 1) > today, solid = open ? xy.slice(0, -1) : xy, line = function (l: string[], more: string) { return l.length > 1 ? '<path d="M' + l.join('L') + '" fill="none" stroke="' + color + '" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"' + more + '/>' : ''; };
  var words = Q.levelLabel(p[0].d, level) + ' – ' + Q.levelLabel(last.d, level);
  return '<svg class="vz-spark" width="' + w + '" height="' + h.toFixed(0) + '" role="img" aria-label="' + esc(words) + '"><title>' + esc(words) + '</title><path d="M' + xy.join('L') + 'L' + X(last.d).toFixed(1) + ',' + h.toFixed(0) + 'L' + X(p[0].d).toFixed(1) + ',' + h.toFixed(0) + 'Z" fill="' + color + '" fill-opacity=".08"/>'
    + line(solid, '') + (open ? line(xy.slice(-2), ' stroke-dasharray="3 4"') : '') + '<circle cx="' + X(last.d).toFixed(1) + '" cy="' + Y(last.v).toFixed(1) + '" r="3" fill="' + (open ? 'var(--surface,#fff)' : color) + '" stroke="' + color + '" stroke-width="1.5"/></svg>';
}

/** A number for HTML: the format of the chart may hold a text of a person. */
function written(m: VizPill, v: any) { return esc(num(m, v)); }
function drawTable(ctx: DrawContext) {
  var vm = ctx.vm, sh = vm.shelves, gs = vm.groups, val = ctx.val;
  var rowP = sh.rows.filter(function (p) { return !isM(p); }), colP = sh.cols.filter(function (p) { return !isM(p); });
  // A field on Detail, Label, Color… splits the numbers too: it gets a column of its own. A cell holds ONE group; without this
  // the groups of a cell would overwrite each other and only the last one would show.
  rowP = rowP.concat(splitBy(sh, ['detail', 'label', 'color', 'size', 'tooltip'], rowP.concat(colP)));
  var cellM = sh.label.filter(isM); if (!cellM.length) cellM = sh.color.filter(isM); if (!cellM.length) cellM = sh.size.filter(isM); if (!cellM.length) cellM = ctx.ms;
  var colorM = sh.color.filter(isM)[0] || (vm.mark === 'square' ? cellM[0] : null);
  var rcats = catOrder(gs, rowP, cellM[0], val), ccats = catOrder(gs, colP, cellM[0], val);
  var rk = function (g: Group) { return JSON.stringify(rowP.map(function (p) { return g.v[p.id]; })); }, ck = function (g: Group) { return JSON.stringify(colP.map(function (p) { return g.v[p.id]; })); };
  // Calculations run across the columns, row by row; a table without column fields has only its rows to run down.
  var along = colP.length ? ccats : rcats, ak = colP.length ? ck : rk, aIdx = new Map(along.map(function (c, i) { return [c.k, i]; }));
  tableCalcs(ctx, colP.length ? colP : rowP, colP.length ? rk : function () { return ''; }, function (g) { return aIdx.get(ak(g)); });
  var map = new Map(); gs.forEach(function (g) { map.set(rk(g) + '|' + ck(g), g); });
  var cvs = colorM ? gs.map(function (g) { return Number(val(g, colorM)); }).filter(function (v) { return isFinite(v); }) : [], clo = Math.min.apply(null, cvs.concat([0])), cMax = Math.max.apply(null, cvs.concat([1]));
  var measAsCols = !colP.length && cellM.length > 1, MAXR = 500;
  var h = '<table class="vz-xt"><thead>';
  if (colP.length) colP.forEach(function (p, lineIdx) {
    h += '<tr>' + rowP.map(function (rp) { return '<th class="rh">' + (lineIdx === colP.length - 1 ? esc(named(rp)) : '') + '</th>'; }).join('');
    var i = 0;
    while (i < ccats.length) { var j = i + 1; while (j < ccats.length && ccats[j].vals.slice(0, lineIdx + 1).every(function (v: Value, x: any) { return String(ccats[i].vals[x]) === String(v); })) j++; h += '<th colspan="' + (j - i) + '">' + esc(said(p, ccats[i].vals[lineIdx])) + '</th>'; i = j; }
    h += '</tr>';
  });
  else h += '<tr>' + rowP.map(function (p) { return '<th class="rh">' + esc(named(p)) + '</th>'; }).join('') + (measAsCols ? cellM.map(function (m) { return '<th>' + esc(head(m)) + '</th>'; }).join('') : '<th>' + (cellM[0] ? esc(head(cellM[0])) : '') + '</th>') + '</tr>';
  h += '</thead><tbody>';
  function cell(g: Group | undefined, ms: VizPill[]) {
    if (!g) return '<td></td>';
    var cv: any = colorM ? Number(val(g, colorM)) : null, bg = colorM && isFinite(cv) ? ctx.seq(cv, clo, cMax) : '', dark = bg && (vm.pal ? inkOn(bg) === '#fff' : (cv - clo) / ((cMax - clo) || 1) > 0.55);
    return '<td data-k="' + ctx.mark(g) + '" style="' + (bg ? 'background:' + bg + ';color:' + (dark ? '#fff;' : '#16123F;') : '') + '">' + (ms.length ? ms.map(function (m) { return written(m, val(g, m)); }).join('<br>') : 'Abc') + '</td>';
  }
  rcats.slice(0, MAXR).forEach(function (r, ri) {
    h += '<tr>' + rowP.map(function (p, i) { var prev = rcats[ri - 1], same = prev && r.vals.slice(0, i + 1).every(function (v: Value, j: any) { return String(prev.vals[j]) === String(v); }); return '<td class="rh">' + (same ? '' : esc(said(p, r.vals[i]))) + '</td>'; }).join('');
    if (measAsCols) { var g = map.get(r.k + '|' + JSON.stringify([])); h += cellM.map(function (m) { return cell(g, [m]); }).join(''); }
    else h += ccats.map(function (c) { return cell(map.get(r.k + '|' + c.k), cellM); }).join('');
    h += '</tr>';
  });
  if (vm.totals && rowP.length && vm.grand) {
    h += '<tr class="tot"><td class="rh" colspan="' + rowP.length + '">Grand total</td>';
    if (measAsCols || !colP.length) h += cellM.map(function (m) { return '<td>' + (m.calc ? '' : written(m, vm.grand!.m[m.id])) + '</td>'; }).join('');
    else ccats.forEach(function (c) { var t = (vm.grand!.byCol || {})[c.k] || {}; h += '<td>' + cellM.map(function (m) { return m.calc ? '' : written(m, t[m.id]); }).join('<br>') + '</td>'; });
    h += '</tr>';
  }
  h += '</tbody></table>';
  if (rcats.length > MAXR) h += '<div class="vz-note">Showing ' + MAXR + ' of ' + rcats.length + ' rows. Apply a filter, or download the CSV file for all rows.</div>';
  ctx.nMarks = gs.length;
  return { html: h, label: colorM ? 'Highlight table' : 'Text table' };
}

/** The sentence of a comparison («Dec 2026: 19 days, data to …», query/timecalc.js), with its dates marked. */
function note(s: any) {
  return String(s || '').replace(/(?:([^:.]+): )?(\d+) (days?), data to ([\d-]+)\. Compared with the same days, to ([^.]+)\./g, function (all, at, n, days, to, back) {
    return part((at ? part(at.replace(MONTH, function (m: VizPill) { return part(m); })) + ': ' : '') + own(n) + ' ' + days + ', data to ' + own(to) + '. Compared with the same days, to ' + own(back.split(' and ').join(', ')) + '.'); });
}

/** Tooltip content for a mark. */
function tooltip(vm: ViewModel, g: Group) {
  if (vm.style) { var f = facts(vm); vm = dress(vm, S.use(vm.style, f.kind, f.about)); }
  var sh = vm.shelves, all = ([] as VizPill[]).concat(sh.cols, sh.rows, sh.color, sh.size, sh.label, sh.tooltip, sh.detail), seen = new Set(), h = '';
  all.filter(function (p) { return !isM(p); }).forEach(function (p) { var k = p.id; if (seen.has(k) || !(p.id in g.v)) return; seen.add(k); h += '<div><span>' + esc(named(p)) + '</span><b>' + esc(said(p, g.v[p.id])) + '</b></div>'; });
  all.filter(isM).forEach(function (p) { if (seen.has(p.id)) return; seen.add(p.id); var v = p.calc ? (g.c || {})[p.id] : g.m[p.id]; if (g.part && v === undefined) return; h += '<div><span>' + esc(head(p)) + '</span><b>' + written(p, v) + '</b></div>'; });
  (g.tip || []).forEach(function (t) { h += '<div><span>' + esc(t[0]) + '</span><b>' + esc(t[1]) + '</b></div>'; });      // what the drawing itself worked out: a share, a rate, a limit
  return h;
}
/** Stylesheet the page includes once (uses the page's theme variables, with fallbacks for standalone pages). */
var CSS = '.vz text{font-family:inherit}.vz-ink{fill:var(--text,#16123F)}.vz-mu{fill:var(--muted,#7a849c)}.vz-grid{stroke:var(--line,#eceef4)}.vz-axis{stroke:var(--muted,#b9bdcc);stroke-opacity:.6}'
  + '.vz-tree [data-k]+text,.vz-tree text{pointer-events:none}.vz-sep{stroke:var(--line,#d5d8e3)}.vz-trend{stroke:var(--text,#16123F)}.vz-band{fill:var(--text,#16123F)}.vz [data-k]{cursor:pointer}.vz [data-k]:hover{opacity:.82}'
  + '.vz-legend{display:flex;gap:10px;flex-wrap:wrap;font-size:12px;color:var(--muted,#7a849c);align-items:center}.vz-legend i{display:inline-block;width:10px;height:10px;border-radius:2px;margin-right:4px;vertical-align:-1px}'
  + '.vz-nd{fill:var(--surface-2,#f1f2f6);stroke:var(--muted,#7a849c);stroke-width:.8;stroke-opacity:.7;stroke-dasharray:2 2}.vz-legend i.vz-nd{background:var(--surface-2,#f1f2f6)!important;outline:1px dashed var(--muted,#7a849c)}.vz-lost{cursor:pointer;white-space:nowrap}.vz-lost b{font-weight:600;color:var(--text,#16123F)}.vz-lost:hover{text-decoration:underline}'
  + '.vz-grad{display:inline-block;width:90px;height:10px;border-radius:3px;background:linear-gradient(90deg,rgb(228,225,252),rgb(76,63,224))}'
  + '.vz-xt{border-collapse:collapse;font-size:12.5px}.vz-xt th,.vz-xt td{border:1px solid var(--line,#e3e6ef);padding:4px 9px;text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums}'
  + '.vz-xt th{background:var(--surface-2,#f8f9fc);font-weight:600;text-align:center}.vz-xt .rh{text-align:left;font-weight:600;background:var(--surface-2,#fbfbfe)}.vz-xt tr.tot td{font-weight:700;border-top:2px solid var(--line,#e3e6ef)}'
  + '.vz-co .top td{font-weight:700;border-bottom:2px solid var(--line,#e3e6ef)}.vz-co .vz-open{font-style:italic}.vz-xt td[data-k]{cursor:pointer}.vz-co td[data-k]{cursor:default}.vz-co th.vz-later{text-align:left}.vz-xt td[data-k]:hover{outline:2px solid var(--brand,#4C3FE0);outline-offset:-2px}'
  + '.vz-kpis{display:flex;gap:16px;flex-wrap:wrap;padding:12px 4px}.vz-kpi{box-sizing:border-box;border:1px solid var(--dx-line,var(--line,#e3e6ef));border-radius:var(--dx-round,10px);padding:16px 20px;min-width:180px;cursor:pointer}'
  + '.vz-kpi .l{color:var(--muted,#7a849c);font-size:12px}.vz-kpi .v{font-size:30px;font-weight:800;margin-top:4px}.vz-kpi .d{font-size:12.5px;line-height:20px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.vz-kpi .d span{color:var(--muted,#6b7590)}.vz-good{color:var(--good,#12805c)}.vz-bad{color:var(--bad,#c2372f)}.vz-spark{display:block;margin-top:6px}'
  + '.vz-kpis.tight{padding:0;gap:12px}.vz-kpis.tight .vz-kpi{padding:0 16px;min-width:0}.vz-kpis.tight .v{font-size:26px;line-height:32px;margin:0}.vz-kpis.one .vz-kpi{border:0;border-radius:0;padding:0}.vz-empty,.vz-note{color:var(--muted,#7a849c);padding:12px 2px;font-size:12.5px}';

export = { VERSION: 1, COLORS, CSS, render, can, resolve, tooltip, squarify, boxOf, fmt: fmtV, pfmt, dimLabel, title, esc, own, part, bare, shown, said, note };
