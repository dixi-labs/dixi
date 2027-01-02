/* viz/style.ts — how a person formatted a chart, and the theme of a whole dashboard, said ONCE for every place that draws or stores them.
 *
 *   block.style      { highlight, line: { value, label }, labels, legend, numbers, decimals, prefix, unit, grid, axis, from, color }
 *   dashboard.theme  { look, mode, colors, text, font, border, corners }, also «theme» of a declared page (reports/reportpage.ts)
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
var THEME: Dict<any[]> = { look: ['dixi', 'harbor', 'paper', 'forest', 'clay', 'graphite', 'plum', 'company'], mode: ['auto', 'light', 'dark'], colors: ['dixi', 'ocean', 'earth', 'sunset', 'safe', 'company'], text: ['medium', 'small', 'large'],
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
/** What an organization said about its look. brand is its main color, or, when it has a DESIGN.md (system/design.ts), one line of JSON:
 *  { color, charts: [«#…»], light: { bg, card, line, text, muted }, dark: the same }. One text, so it also fits in an attribute of a page. */
interface Firm { color: string; charts: string[]; light: Ground | null; dark: Ground | null }
function firm(brand?: string): Firm {
  var o: Dict = { color: brand }; if (String(brand || '').charAt(0) === '{') { try { o = JSON.parse(brand!); } catch (e) { o = {}; } }
  var ground = function (g: any): Ground | null { var x: any = g && { bg: L.hex(g.bg), card: L.hex(g.card), line: L.hex(g.line), ink: L.hex(g.text), text: L.hex(g.text), muted: L.hex(g.muted) }; return x && x.bg && x.card && x.line && x.text && x.muted ? x : null; };
  var charts = (Array.isArray(o.charts) ? o.charts : []).map(L.hex).filter(Boolean).slice(0, 6);
  return { color: L.hex(o.color) || charts[0] || '', charts: charts, light: ground(o.light), dark: ground(o.dark) };
}
/** The colors of the organization in the order they are given out: those of its DESIGN.md, filled up from the other themes. */
function ofFirm(f: Firm): [string, string][] {
  if (f.charts.length < 2) return company(f.charts[0] || f.color);
  var out: [string, string][] = f.charts.map(function (c, i) { return [L.readable(c), 'Company ' + (i + 1)]; });
  company(f.charts[0]).slice(1).forEach(function (c) { if (out.length < 6 && !out.some(function (x) { return L.near(x[0], c[0]); })) out.push(c); });
  return out;
}

/* ── looks: the page, its cards and its charts in one choice ────────────── */
/** The ground charts stand on. ink: titles and large numbers. */
interface Ground { bg: string; card: string; line: string; ink: string; text: string; muted: string }
interface Look { name: string; for: string; light: Ground; dark: Ground; colors: [string, string][] }
/** Dixi's own looks. In each, EVERY two of the six colors look different to a color-blind reader, whatever the kind (test/theme.test.js holds
 *  them to it, like the set «safe»), each color is seen on the light and on the dark card, and words have a contrast of 4.5 : 1 or more. */
var LOOKS: Dict<Look> = {
  dixi: { name: 'Dixi', for: 'The look of Dixi: violet on white', colors: PALETTES.dixi,
    light: { bg: '#f5f6fa', card: '#ffffff', line: '#e4e7ef', ink: '#16123f', text: '#1d2238', muted: '#5f6880' }, dark: { bg: '#101018', card: '#1a1a24', line: '#2c2c3a', ink: '#f1f0ff', text: '#ecedf3', muted: '#a5abbd' } },
  harbor: { name: 'Harbor', for: 'Cool and clear: blue on white, navy at night', colors: [['#1f6fb5', 'Harbor blue'], ['#a64b00', 'Rust'], ['#c8a747', 'Sand'], ['#7b566e', 'Mauve'], ['#00ade4', 'Sky'], ['#d36757', 'Coral']],
    light: { bg: '#eef3f8', card: '#ffffff', line: '#d9e2ec', ink: '#0f2338', text: '#1c3046', muted: '#51657a' }, dark: { bg: '#0c1622', card: '#142233', line: '#26384d', ink: '#f0f6fc', text: '#dfe8f2', muted: '#9db0c4' } },
  paper: { name: 'Paper', for: 'Warm and quiet, for reports people read or print', colors: [['#1f7a85', 'Sea green'], ['#a0832a', 'Ochre'], ['#afa4c6', 'Lavender'], ['#566609', 'Olive'], ['#7f84ce', 'Iris'], ['#e69275', 'Peach']],
    light: { bg: '#f6f1e7', card: '#fffdf8', line: '#e6dccb', ink: '#2b2419', text: '#3a3226', muted: '#6b5f4d' }, dark: { bg: '#17140f', card: '#221e17', line: '#3a3327', ink: '#f7f1e6', text: '#ece4d6', muted: '#b5a994' } },
  forest: { name: 'Forest', for: 'Calm greens, for nature, food and sustainability', colors: [['#4a7c2f', 'Leaf'], ['#a7808b', 'Heather'], ['#805789', 'Berry'], ['#b5a3c3', 'Lilac'], ['#e3966a', 'Apricot'], ['#7f84ce', 'Iris']],
    light: { bg: '#f0f4ec', card: '#fdfefb', line: '#dbe4d3', ink: '#1a2a14', text: '#26361f', muted: '#566450' }, dark: { bg: '#101710', card: '#18221a', line: '#2b3a2c', ink: '#f0f6ec', text: '#dfe8da', muted: '#a3b39d' } },
  clay: { name: 'Clay', for: 'Earthy and friendly, for shops, hotels and restaurants', colors: [['#b8622a', 'Clay'], ['#3c62a1', 'Denim'], ['#09b7dc', 'Turquoise'], ['#86525a', 'Wine'], ['#c8942d', 'Honey'], ['#2d8f9e', 'Lagoon']],
    light: { bg: '#f8f1ec', card: '#fffcf9', line: '#ecddd2', ink: '#33201a', text: '#432e25', muted: '#705b50' }, dark: { bg: '#19110d', card: '#261b15', line: '#413027', ink: '#fbf1ea', text: '#f0e3da', muted: '#bfa89b' } },
  graphite: { name: 'Graphite', for: 'Plain greys that leave the color to the charts', colors: [['#64748b', 'Slate'], ['#b77610', 'Amber'], ['#09b7dc', 'Cyan'], ['#cba63a', 'Gold'], ['#845922', 'Brown'], ['#929c89', 'Stone']],
    light: { bg: '#f3f4f6', card: '#ffffff', line: '#dfe2e7', ink: '#16181d', text: '#262a31', muted: '#5a616d' }, dark: { bg: '#141518', card: '#1e2024', line: '#33363d', ink: '#f5f6f8', text: '#e4e6ea', muted: '#a6acb7' } },
  plum: { name: 'Plum', for: 'Rich and modern, for fashion, beauty and events', colors: [['#8a3f8f', 'Plum'], ['#c09910', 'Gold'], ['#3284d0', 'Blue'], ['#797a08', 'Moss'], ['#16b3eb', 'Sky'], ['#c1587d', 'Rose']],
    light: { bg: '#f7f1f8', card: '#fffdff', line: '#e8dbea', ink: '#2c1630', text: '#3a2440', muted: '#6b586f' }, dark: { bg: '#180f1b', card: '#241a28', line: '#3d2e43', ink: '#faf0fb', text: '#ecdfef', muted: '#bba7c0' } },
};
/** Good and bad, on a light and on a dark card. They mean the same in every look. */
var SIGNS = { light: ['#12805c', '#c2372f'], dark: ['#45c98f', '#ff7b72'] };
function mix(a: string, b: string, t: number) { return '#' + [1, 3, 5].map(function (i) { var x = parseInt(a.slice(i, i + 2), 16), y = parseInt(b.slice(i, i + 2), 16); return ('0' + Math.round(x + (y - x) * t).toString(16)).slice(-2); }).join(''); }
/** The ground of a look, light or dark. «company» without a DESIGN.md that says it stands on the ground of Dixi. */
function ground(look: string, mode: 'light' | 'dark', f: Firm): Ground { return (look === 'company' ? f[mode] : LOOKS[look] && LOOKS[look][mode]) || LOOKS.dixi[mode]; }
/** The colors of Dixi itself on a light and on a dark card, as in page-kit/page.css: --brand and --c1 … --c5. Only for a mode that was chosen. */
var KIT = { light: ['#4c3fe0', '#f0612e', '#1a9ab8', '#c98a00', '#c2418f'], dark: ['#7b70ff', '#e8672f', '#22a5c4', '#c08a10', '#d0559f'] };
/** The ground as variables of a page (--dx-…). The style sheets of the pages say what stands in them: builder.css, report.html, page.css.
 *  own: the theme has colors for the charts, else they are those of Dixi for this mode. */
function grounds(g: Ground, mode: 'light' | 'dark', own: boolean) {
  var o: Dict<string> = { scheme: mode, bg: g.bg, card: g.card, soft: mix(g.card, g.text, 0.04), hair: g.line, grid: mix(g.card, g.text, 0.08), track: mix(g.card, g.text, 0.1), ink: g.ink, text: g.text, muted: g.muted,
    ly: mix(g.card, g.text, 0.46), other: mix(g.card, g.text, 0.4), good: SIGNS[mode][0], bad: SIGNS[mode][1] };
  if (!own) { var k = KIT[mode]; Object.assign(o, { brand: k[0], rgb: rgb(k[0]), pale: mix(k[0], g.card, 0.42), tint: mix(k[0], g.card, 0.86), deep: mix(k[0], g.ink, 0.5) }); k.forEach(function (c, i) { o['c' + (i + 1)] = c; }); }
  return Object.keys(o).map(function (k) { return '--dx-' + k + ':' + o[k]; }).join(';');
}
function rgb(c: string) { return [1, 3, 5].map(function (i) { return parseInt(c.slice(i, i + 2), 16); }).join(','); }
/** The style sheet of a page that is read in the light or the dark mode of its reader, or in the one that was chosen. Paper is always light. */
function sheet(k: Skin | null | undefined): string {
  if (!k || !k.ground) return ''; var g = k.ground;
  return ':root{' + (g.mode === 'dark' ? g.dark : g.light) + '}' + (g.mode === 'auto' ? '@media (prefers-color-scheme:dark){:root{' + g.dark + '}}' : '') + (g.mode === 'light' ? '' : '@media print{:root{' + g.light + '}}');
}
/** The same for a declared page (page-kit/page.css), which takes its charts' colors from variables too. */
function pageSheet(k: Skin | null | undefined): string {
  if (!k) return ''; var c = k.colors, own: string[] = []; if (k.css) own.push(k.css);
  if (c) { var m = L.readable(c[0], 3); own.push('--dx-brand:' + m, '--dx-rgb:' + rgb(m), '--dx-pale:color-mix(in srgb,' + m + ' 58%,var(--card))'); c.slice(0, 5).forEach(function (x, i) { own.push('--dx-c' + (i + 1) + ':' + x); }); }
  // A number on a full cell of a heatmap (--dx-o5 … o8, by how full it is) is white or dark, whichever is read better there.
  var on = function (mode: 'light' | 'dark') { var card = k.ground ? /--dx-card:(#\w+)/.exec(k.ground[mode])![1] : LOOKS.dixi[mode].card, m = c ? L.readable(c[0], 3) : KIT[mode][0];
    return [5, 6, 7, 8].map(function (n) { var cell = mix(card, m, n / 10 + 0.05); return '--dx-o' + n + ':' + (L.contrast(cell, '#ffffff') >= L.contrast(cell, '#16123f') ? '#fff' : '#16123F'); }).join(';'); };
  var mode = k.ground ? k.ground.mode : 'auto', cells = c || mode !== 'auto' ? ':root{' + on(mode === 'dark' ? 'dark' : 'light') + '}' + (mode === 'auto' ? '@media (prefers-color-scheme:dark){:root{' + on('dark') + '}}' : '') : '';
  return sheet(k) + cells + (own.length ? ':root{' + own.join(';').replace(/(^|;)--brand[^;]*/g, '').replace(/^;/, '') + '}' : '');
}

/** The six main colors a person can choose in this theme, with their names. brand: see firm, '' = nothing is set. */
function palette(theme?: Dict | null, brand?: string): [string, string][] {
  var t = theme || {}, c = t.colors || (t.look === 'company' ? 'company' : ''), f = firm(brand); if (c === 'company') return f.color ? ofFirm(f) : PALETTES.dixi;
  return PALETTES[c] || (LOOKS[t.look] || LOOKS.dixi).colors;
}
/** A shade between a color and white (t > 0) or black (t < 0). */
function shade(c: string, t: number) { return '#' + [1, 3, 5].map(function (i) { var v = parseInt(c.slice(i, i + 2), 16); return ('0' + Math.round(v + ((t > 0 ? 255 : 0) - v) * Math.abs(t)).toString(16)).slice(-2); }).join(''); }
var SIZE: Dict<number> = { small: 0.9, large: 1.2 };
var FONT: Dict<string> = { arial: 'Arial,Helvetica,sans-serif', tahoma: 'Tahoma,Geneva,sans-serif', times: "'Times New Roman',Times,serif" };      // fonts that are on the computer: nothing is loaded
interface Skin { /** The colors one after the other; null = every drawing has its own. */ colors: string[] | null; /** How much larger text is drawn. */ size: number; /** Declarations for the page around the charts. */ css: string;
  /** The page and its cards, when they are not as always: declarations for light and for dark, and which of the two (sheet). */ ground?: { light: string; dark: string; mode: string } }
/** A theme as the drawings and their page need it, and null without one: then every line is as it always was. The page gets variables, and
 *  its own style sheet says what they do (--dx-…; --brand is the name charts, tabs and filters use for the main color). */
function skin(theme?: Dict | null, brand?: string): Skin | null {
  if (!theme || !Object.keys(theme).length) return null;
  var f = firm(brand), set = theme.colors || theme.look, own = set && set !== 'dixi' && !(set === 'company' && !f.color), six = palette(theme, brand).map(function (x) { return x[0]; }), size = SIZE[theme.text] || 1, css = [];
  // More values than colors: after grey come other shades of the same six, still seen on both cards.
  var more = six.map(function (c) { return L.readable(shade(c, L.contrast(c, '#ffffff') > 3.4 ? 0.38 : -0.38)); });
  if (own) { var m = L.readable(six[0], 3); css.push('--brand:' + m, '--brand-soft:color-mix(in srgb,' + m + ' 18%,var(--surface,#fff))', '--brand-ink:var(--text,#16123F)', '--dx-on:' + (L.contrast(m, '#ffffff') >= 3.5 ? '#fff' : '#16123F')); }
  if (size !== 1) css.push('--dx-size:' + size);
  if (FONT[theme.font]) css.push('--dx-font:' + FONT[theme.font], 'font-family:' + FONT[theme.font]);
  if (theme.border === false) css.push('--dx-line:transparent');
  if (theme.corners === 'square') css.push('--dx-round:0px');
  var out: Skin = { colors: own ? six.concat('#8a94ad', more) : null, size: size, css: css.join(';') }, look = theme.look || 'dixi', mode = theme.mode || 'auto';
  if (theme.look || theme.mode) out.ground = { light: grounds(ground(look, 'light', f), 'light', !!own), dark: grounds(ground(look, 'dark', f), 'dark', !!own), mode: mode };
  return out;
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

export = { STYLE, THEME, TEXT, LABEL, VALUE, CAN, PALETTES, GREY, PALE, clean, cleanTheme, can, use, tint, among, apart, palette, shade, skin, counts, number, LOOKS, SIGNS, firm, ground, sheet, pageSheet, mix };
