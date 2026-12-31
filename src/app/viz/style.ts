/* viz/style.ts — how a person formatted a chart, and the theme of a whole dashboard, said ONCE for every place that draws or stores them.
 *
 *   block.style      { highlight, line: { value, label }, labels, legend, numbers, decimals, prefix, unit, grid, axis, from, color }
 *   dashboard.theme  { colors, text, font, border, corners }
 *
 * Only what differs from the default is kept, so a dashboard nobody formatted holds neither and looks as it always did. Nothing here is
 * ever CSS, HTML or an address: a choice is one word of a list, a color is six digits, and a text is drawn as text.
 * «highlight» is the NAME OF A VALUE, so it is data: builder/dashboards.ts leaves it out for a person who sees only some rows.
 * Browser: window.DixiStyle (needs window.DixiLook). Node: require('./viz/style.js'). */
import type { Dict } from '../types/core.js';
import L = require('../query/look.js');

/** The choices of each option; the first is the default and is never stored. */
var STYLE: Dict<any[]> = { labels: ['auto', 'on', 'off'], legend: ['auto', 'top', 'bottom', 'off'], numbers: ['auto', 'full', 'compact'],
  decimals: ['auto', 0, 1, 2, 3], grid: [true, false], from: ['zero', 'fit'] };
var THEME: Dict<any[]> = { colors: ['dixi', 'ocean', 'earth', 'sunset', 'safe', 'company'], text: ['medium', 'small', 'large'],
  font: ['system', 'arial', 'tahoma', 'times'], border: [true, false], corners: ['round', 'square'] };
/** Texts a person writes: { option: [name on the screen, most characters] }. */
var TEXT: Dict<[string, number]> = { prefix: ['Prefix', 6], unit: ['Unit', 12], axis: ['Axis title', 60] };
var LABEL = 40, VALUE = 200, MOST = 1e15;

function none(v: any) { return v === undefined || v === null || v === ''; }
function show(v: any) { var s = typeof v === 'string' ? v : JSON.stringify(v); return '"' + String(s).slice(0, 40) + '"'; }
function object(o: any, name: string) { if (typeof o !== 'object' || Array.isArray(o)) throw new Error(name + ' must be an object with options, or left out.'); return o; }
function known(o: any, keys: string[], name: string) {
  Object.keys(o).forEach(function (k) { if (keys.indexOf(k) < 0) throw new Error(name + ' has no option ' + show(k) + '. Remove it. The options are: ' + keys.join(', ') + '.'); });
}
/** One word of a list; the default says nothing and is left out. */
function choose(out: Dict, o: any, k: string, list: any[]) {
  if (none(o[k]) || o[k] === list[0]) return;
  if (list.indexOf(o[k]) < 0) throw new Error(show(o[k]) + ' is not a choice for ' + show(k) + '. Choose one of: ' + list.join(', ') + '.');
  out[k] = o[k];
}
/** A text a person wrote. It is drawn as text everywhere; code and addresses are refused all the same, because they are never meant. */
function words(v: any, name: string, most: number) {
  if (typeof v !== 'string') throw new Error(name + ' must be a text.');
  var s = v.replace(/\s+/g, ' ').trim();
  if (s.length > most) throw new Error(name + ' can have at most ' + most + ' characters. Shorten it.');
  if (/[<>{};]/.test(s)) throw new Error(name + ' is plain text: remove < > { } and ;');
  if (/:\/\/|^www\.|\b(javascript|data|url)\s*[:(]/i.test(s)) throw new Error(name + ' cannot hold a web address. Remove it.');
  return s;
}
function finite(v: any, name: string) {
  if (typeof v !== 'number' || !isFinite(v) || Math.abs(v) > MOST) throw new Error(name + ' must be a number, e.g. 1500.');
  return v;
}

/** The style of a chart as it is stored: known options with allowed values, only what differs from the default. undefined = nothing does.
 *  Throws a message that says what to do. */
function clean(o: any): Dict | undefined {
  if (none(o)) return undefined;
  object(o, '"style"'); known(o, ['highlight', 'line', 'color'].concat(Object.keys(STYLE), Object.keys(TEXT)), 'The format of a chart');
  var out: Dict = {};
  if (!none(o.highlight)) {
    // The value of a field, whatever it holds: "<25" is an age group. It is compared with the rows and drawn as text.
    if (typeof o.highlight === 'object') throw new Error('Highlight takes one value, e.g. "North".');
    var v = String(o.highlight); if (v.length > VALUE) throw new Error('Highlight can have at most ' + VALUE + ' characters.');
    out.highlight = v;
  }
  if (!none(o.line)) {
    object(o.line, 'The reference line'); known(o.line, ['value', 'label'], 'The reference line');
    if (none(o.line.value)) throw new Error('The reference line needs a value. Enter a number, or remove the line.');
    out.line = { value: finite(o.line.value, 'The value of the reference line') };
    var label = none(o.line.label) ? '' : words(o.line.label, 'The label of the reference line', LABEL); if (label) out.line.label = label;
  }
  Object.keys(STYLE).forEach(function (k) { choose(out, o, k, STYLE[k]); });
  Object.keys(TEXT).forEach(function (k) { var s = none(o[k]) ? '' : words(o[k], TEXT[k][0], TEXT[k][1]); if (s) out[k] = s; });
  if (!none(o.color)) {
    if (typeof o.color !== 'string' || !/^#[0-9a-f]{6}$/i.test(o.color)) throw new Error('The color ' + show(o.color) + ' must be written as six digits after a #, e.g. #1f9d63.');
    out.color = L.hex(o.color);
  }
  return Object.keys(out).length ? out : undefined;
}
/** The theme of a dashboard as it is stored; the same rules. */
function cleanTheme(o: any): Dict | undefined {
  if (none(o)) return undefined;
  object(o, '"theme"'); known(o, Object.keys(THEME), 'The theme');
  var out: Dict = {}; Object.keys(THEME).forEach(function (k) { choose(out, o, k, THEME[k]); });
  return Object.keys(out).length ? out : undefined;
}

/* ── what a chart can take ─────────────────────────────────────────────── */
/** The options by drawing: the panel shows these and nothing else, and a drawing gets only these (use). A chart with sample values goes by
 *  its id in the registry, a chart from Explore by «=» and what its view draws. «numbers» stands for numbers, decimals, prefix and unit;
 *  «legend-» and «labels-» can only be switched off. A test draws every chart with every option: one that changes nothing is a mistake here.
 *  Columns and bars never have «from»: a cut axis makes a small difference look large. */
var CAN: Dict<string> = {
  bar: 'highlight line labels numbers grid axis color', hbar: 'highlight line labels- numbers axis color',
  line: 'highlight line labels legend numbers grid axis from color', area: 'line labels legend numbers grid axis color', cumulative: 'line labels legend numbers grid axis color',
  stacked: 'highlight line labels legend numbers grid axis', share: 'highlight line labels legend decimals grid axis', combo: 'line labels legend numbers grid axis color',
  scatter: 'line numbers grid axis from color', donut: 'highlight legend- decimals', treemap: 'highlight labels- decimals', sunburst: 'highlight numbers',
  rank: 'highlight numbers color', funnel: 'highlight numbers color', variance: 'labels- numbers', waterfall: 'labels numbers grid axis',
  kpi: 'numbers color', gauge: 'decimals color', bullet: 'decimals color', table: 'numbers', heatmap: 'labels numbers color',
  dumbbell: 'decimals color', slope: 'numbers', butterfly: 'numbers', multiples: 'numbers color', calendar: 'numbers color',
  mekko: 'decimals', pareto: 'decimals prefix unit color', sankey: 'numbers', tree: 'numbers color', histogram: 'decimals prefix unit color',
  box: 'color', violin: 'color', ridge: 'color', surface: 'color', map: 'color', gantt: 'color', sparktable: 'numbers color',
  '=bar': 'highlight line labels legend numbers grid axis color', '=line': 'highlight line labels legend numbers grid axis from color',
  '=area': 'line labels legend numbers grid axis color', '=circle': 'highlight line labels legend numbers grid axis color',
  '=dual': 'line labels legend numbers grid color', '=scatter': 'highlight line labels legend numbers grid axis from color',
  '=pie': 'highlight labels- legend- numbers', '=treemap': 'highlight labels- numbers', '=sunburst': 'highlight numbers', '=funnel': 'highlight numbers color',
  '=waterfall': 'numbers', '=steps': 'numbers', '=bullet': 'numbers', '=gauge': 'numbers', '=table': 'numbers', '=kpi': 'numbers color', '=cohort': 'numbers', '=box': 'numbers', '=map': 'numbers', '=areas': 'numbers', '=gantt': 'color',
};
var NUMBERS = ['numbers', 'decimals', 'prefix', 'unit'];
/** What a chart from Explore is about: split = a field gives the colors, scale = a number does, many = more than one measure,
 *  pct and duration = how its numbers are written, plain = it has no field that names things, mute = nothing in it takes the main color. */
interface About { split?: boolean; scale?: boolean; many?: boolean; pct?: boolean; duration?: boolean; plain?: boolean; mute?: boolean }
/** { option: its choices, or true for a value of one's own } of a drawing. */
function can(kind: string, about?: About): Dict {
  var a = about || {}, live = kind.charAt(0) === '=', out: Dict = {};
  (CAN[kind] || '').split(' ').forEach(function (k) {
    if (!k) return;
    if (k === 'numbers') {                               // 0:04:35 has a form of its own, and a percent is neither compact nor in another unit
      if (!a.duration) NUMBERS.forEach(function (n) { if (!a.pct || n === 'decimals') out[n] = STYLE[n] || true; });
      return;
    }
    if (live && ((k === 'legend' && !a.split && kind !== '=dual') || (k === 'color' && (a.split || a.scale || a.mute)) || (k === 'labels' && a.plain && kind === '=scatter') || (k === 'axis' && a.many) || (k === 'highlight' && (a.plain || (a.scale && !a.split))))) return;
    if (k === 'legend-' || k === 'labels-') out[k.slice(0, -1)] = ['auto', 'off']; else out[k] = STYLE[k] || true;
  });
  return out;
}
/** The part of a style that this drawing can take. Every drawing asks for it, so an option left over from another chart type does nothing. */
function use(style: Dict | undefined, kind: string, about?: About): Dict {
  var out: Dict = {}, c = style ? can(kind, about) : {};
  Object.keys(c).forEach(function (k) { if (style![k] !== undefined && (c[k] === true || c[k].indexOf(style![k]) >= 0)) out[k] = style![k]; });
  return out;
}

/* ── colors ────────────────────────────────────────────────────────────── */
/** Beside a highlighted value: grey, seen on a light and on a dark card. A value with a color of its own in the model keeps it, only paler. */
var GREY = '#a3aabb', PALE = '59';
/** The colors of each theme, in the order they are given out: the first is the main one. Each is seen on a light and on a dark card, and
 *  neighbors stay apart for a color-blind reader too; in «safe» every two of them do (apart, checked in test/theme.test.js). The first is
 *  Dixi's own: with it every drawing keeps the colors it always had. */
var PALETTES: Dict<[string, string][]> = {
  dixi: [['#4c3fe0', 'Violet'], ['#f0612e', 'Orange'], ['#1a9ab8', 'Teal'], ['#c98a00', 'Amber'], ['#c2418f', 'Pink'], ['#8f86f0', 'Lilac']],
  ocean: [['#2174cb', 'Blue'], ['#e8a325', 'Amber'], ['#00afa3', 'Teal'], ['#7143a0', 'Purple'], ['#e57374', 'Coral'], ['#76b8f8', 'Sky']],
  earth: [['#955e30', 'Brown'], ['#27a7a7', 'Teal'], ['#e2a53d', 'Ochre'], ['#6c4d94', 'Plum'], ['#e47a7c', 'Rose'], ['#878e14', 'Olive']],
  sunset: [['#c54c91', 'Magenta'], ['#efa400', 'Gold'], ['#5638bc', 'Indigo'], ['#46abc3', 'Teal'], ['#f55d32', 'Orange'], ['#b89efb', 'Lilac']],
  safe: [['#0075cf', 'Blue'], ['#efa405', 'Gold'], ['#bf328c', 'Magenta'], ['#31c1d8', 'Cyan'], ['#853f16', 'Brown'], ['#ad907b', 'Sand']],
};
/** The color of a value. Who comes first decides: its color in the model (own), then Highlight, then the main color of the chart, then auto,
 *  the color the theme gives it. st: from use(), with a highlight that is among the values of the chart. */
function tint(st: Dict, value: any, own: string | undefined, auto: string): string {
  var c = own ? L.readable(own) : '';
  if (st.highlight !== undefined && String(value) !== st.highlight) return c ? c + PALE : GREY;
  return c || (st.color ? L.readable(st.color) : auto);
}
/** The style without a highlight that no value of the chart has: a filter left it out, or this person may not see it. Then nothing turns grey. */
function among(st: Dict, values: any[]): Dict {
  if (st.highlight === undefined || values.some(function (v) { return String(v) === st.highlight; })) return st;
  var o = Object.assign({}, st); delete o.highlight; return o;
}

/* ── the theme of a dashboard ──────────────────────────────────────────── */
/** Where a color stands for a reader (OKLab × 100), seen by a normal eye and by the three kinds of color blindness: red, green and
 *  the rare blue one (Machado and others 2009). */
var EYES = [[1, 0, 0, 0, 1, 0, 0, 0, 1], [0.1523, 1.0526, -0.2049, 0.1145, 0.7863, 0.0992, -0.0039, -0.0481, 1.052], [0.3673, 0.8606, -0.228, 0.2801, 0.6725, 0.0474, -0.0118, 0.0429, 0.9689],
  [1.2555, -0.0767, -0.1788, -0.0784, 0.9308, 0.1476, 0.0047, 0.6914, 0.3039]];
function lab(c: string, eye: number[]) {
  var a = [1, 3, 5].map(function (i) { var x = parseInt(c.slice(i, i + 2), 16) / 255; return x <= 0.04045 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4); });
  var by = function (v: number[], m: number[]) { return [0, 3, 6].map(function (r) { return m[r] * v[0] + m[r + 1] * v[1] + m[r + 2] * v[2]; }); };
  var rgb = by(a, eye).map(function (x) { return Math.max(0, Math.min(1, x)); });
  return by(by(rgb, [0.4122, 0.5363, 0.0514, 0.2119, 0.6807, 0.1074, 0.0883, 0.2817, 0.63]).map(Math.cbrt), [0.2105, 0.7936, -0.0041, 1.978, -2.4286, 0.4506, 0.0259, 0.7828, -0.8087]);
}
/** How far apart two colors are for the reader who tells them apart worst. Below 8 they look alike to somebody. */
function apart(a: string, b: string): number {
  return Math.min.apply(null, EYES.map(function (e) { var x = lab(a, e), y = lab(b, e); return 100 * Math.sqrt(x.reduce(function (s, v, i) { return s + (v - y[i]) * (v - y[i]); }, 0)); }));
}
/** The colors of an organization: its brand color (Settings → Branding), then the ones of the other themes that stand out best beside it. */
function company(brand: string): [string, string][] {
  var out: [string, string][] = [[L.readable(brand), 'Brand color']], pool: [string, string][] = PALETTES.ocean.concat(PALETTES.sunset);
  while (out.length < 6) {
    var far = function (c: [string, string]) { return Math.min.apply(null, out.map(function (x, i) { return apart(x[0], c[0]) * (i === out.length - 1 ? 1 : 1.6); })); };
    out.push(pool.slice().sort(function (a, b) { return far(b) - far(a); })[0]);
  }
  return out;
}
/** The six main colors a person can choose in this theme, with their names. brand: the color of the organization, '' = none is set. */
function palette(theme?: Dict | null, brand?: string): [string, string][] {
  var c = theme && theme.colors; return c === 'company' ? L.hex(brand) ? company(brand!) : PALETTES.dixi : PALETTES[c] || PALETTES.dixi;
}
/** A shade between a color and white (t > 0) or black (t < 0). */
function shade(c: string, t: number) { return '#' + [1, 3, 5].map(function (i) { var v = parseInt(c.slice(i, i + 2), 16); return ('0' + Math.round(v + ((t > 0 ? 255 : 0) - v) * Math.abs(t)).toString(16)).slice(-2); }).join(''); }
var SIZE: Dict<number> = { small: 0.9, large: 1.2 };
var FONT: Dict<string> = { arial: 'Arial,Helvetica,sans-serif', tahoma: 'Tahoma,Geneva,sans-serif', times: "'Times New Roman',Times,serif" };      // fonts that are on the computer: nothing is loaded
interface Skin { /** The colors one after the other; null = every drawing has its own. */ colors: string[] | null; /** How much larger text is drawn. */ size: number; /** Declarations for the page around the charts. */ css: string }
/** A theme as the drawings and their page need it, and null without one: then every line is as it always was. The page gets variables, and
 *  its own style sheet says what they do (--dx-…; --brand is the name charts, tabs and filters use for the main color). */
function skin(theme?: Dict | null, brand?: string): Skin | null {
  if (!theme || !Object.keys(theme).length) return null;
  var own = theme.colors && theme.colors !== 'dixi' && !(theme.colors === 'company' && !L.hex(brand)), six = palette(theme, brand).map(function (x) { return x[0]; }), size = SIZE[theme.text] || 1, css = [];
  // More values than colors: after grey come other shades of the same six, still seen on both cards.
  var more = six.map(function (c) { return L.readable(shade(c, L.contrast(c, '#ffffff') > 3.4 ? 0.38 : -0.38)); });
  if (own) { var m = L.readable(six[0], 3); css.push('--brand:' + m, '--brand-soft:color-mix(in srgb,' + m + ' 18%,var(--surface,#fff))', '--brand-ink:var(--text,#16123F)', '--dx-on:' + (L.contrast(m, '#ffffff') >= 3.5 ? '#fff' : '#16123F')); }
  if (size !== 1) css.push('--dx-size:' + size);
  if (FONT[theme.font]) css.push('--dx-font:' + FONT[theme.font], 'font-family:' + FONT[theme.font]);
  if (theme.border === false) css.push('--dx-line:transparent');
  if (theme.corners === 'square') css.push('--dx-round:0px');
  return { colors: own ? six.concat('#8a94ad', more) : null, size: size, css: css.join(';') };
}

/* ── numbers ───────────────────────────────────────────────────────────── */
/** Is anything said about the numbers? If not, a drawing writes them as it always did. */
function counts(st: Dict) { return NUMBERS.some(function (k) { return st[k] !== undefined; }); }
/** A number as this style writes it. kind: 'money' | 'pct' | anything else. tick: a mark of an axis; it takes the decimals it needs, because
 *  two marks that read the same would be wrong, and leaves the unit to the values. */
function number(st: Dict, v: any, kind?: string, tick?: boolean): string {
  if (v === null || v === undefined || !isFinite(v)) return '—';
  var n = Number(v), s = n < 0 ? '-' : '', a = Math.abs(n), d = tick ? undefined : st.decimals;
  var write = function (x: number, most: number) { return x.toLocaleString('en-US', { minimumFractionDigits: d === undefined ? 0 : d, maximumFractionDigits: d === undefined ? most : d }); };
  if (kind === 'pct') return s + write(a * 100, 1) + '%';
  var pre = st.prefix !== undefined ? st.prefix : kind === 'money' && st.unit === undefined ? '$' : '', unit = st.unit !== undefined && !tick ? ' ' + st.unit : '';
  if (st.numbers === 'full') return s + pre + write(a, a < 100 ? 2 : 0) + unit;
  var i = a >= 1e9 ? 3 : a >= 1e6 ? 2 : a >= 1e3 ? 1 : 0, most = function () { return i === 1 && !tick ? 1 : 2; };
  if (i < 3 && Number((a / Math.pow(1000, i)).toFixed(d === undefined ? most() : d)) >= 1000) i++;      // 999,960 is 1M, not 1,000K
  return s + pre + write(a / Math.pow(1000, i), most()) + ['', 'K', 'M', 'B'][i] + unit;
}

export = { STYLE, THEME, TEXT, LABEL, VALUE, CAN, PALETTES, GREY, PALE, clean, cleanTheme, can, use, tint, among, apart, palette, shade, skin, counts, number };
