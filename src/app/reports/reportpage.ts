// reportpage.ts — a page that is declared, not written: the «page» block of spec.json. The author (or their AI) says which
// chart shows which metric; Dixi draws it with one set of charts (page-kit/). The same request gives the same page.
//
//   "page": {
//     "subtitle": "Harbor Lane Market", "currency": "USD",
//     "filters": ["region"],
//     "blocks": [
//       { "chart": "kpi",   "metric": "revenue", "query": "sales", "compare": "previous_year" },
//       { "chart": "line",  "metric": "revenue", "query": "sales", "by": "month", "compare": "previous_year" },
//       { "chart": "table", "metrics": ["revenue", "orders"], "query": "sales", "by": ["store", "region"] } ] }
//
// This file checks the block (check), fills in what was left out — widths, heights, titles, ids — (plan), says which chart
// shows which metric (visuals, for the Data tab), and writes the page file a build fills with data (builderFile).
// A package with its own builder/*.html works as before; a package with neither gets the default page of tables.

import type { Dict } from '../types/core.js';
import fs = require('node:fs');
import path = require('node:path');
import M = require('../query/metric.js');
import LOOK = require('../query/look.js');
import layout = require('../builder/layout.js');
import SHAPES = require('../page-kit/shapes.js');
import STYLE = require('../viz/style.js');               // the look of the page: "theme"
import branding = require('../system/branding.js');      // the look of the organization

// by: how many columns «by» takes (leastBy: at least) · keys: columns it needs besides · split: may have a second column · metrics: at most · parts: the items add up to a whole
// w: preferred width out of 12 · min: narrowest · h: height in px
const CHARTS: Dict = {
  kpi: { for: 'one number with its change and the last 12 periods', by: 0, metrics: 1, w: 3, min: 2, h: 156 },
  gauge: { for: 'one number against a target', by: 0, metrics: 1, w: 3, min: 2, h: 156, compare: ['metric', 'query'], must: true },
  line: { for: 'a trend over 6 periods or more; "split" gives one line per item', by: 1, split: true, metrics: 5, w: 8, min: 6, h: 340 },
  area: { for: 'the volume of one trend', by: 1, metrics: 1, w: 8, min: 6, h: 340 },
  bar: { for: 'a few periods or a few groups with short names; "split" puts items side by side', by: 1, split: true, metrics: 3, w: 6, min: 5, h: 340 },
  stacked: { for: 'a total and what it is made of, over time or by group; needs "split"', by: 1, split: true, must: true, metrics: 1, parts: true, w: 8, min: 6, h: 340, compare: [] as any[] },
  combo: { for: 'columns with one or two lines above the same dates (revenue and margin)', by: 1, metrics: 3, least: 2, w: 8, min: 6, h: 380, compare: [] as any[] },
  hbar: { for: 'comparing groups, long names, more than 6 items', by: 1, metrics: 1, w: 6, min: 4, h: 340 },
  rank: { for: 'the top 5 (or "top": n)', by: 1, metrics: 1, w: 5, min: 4, h: 340 },
  donut: { for: 'parts of a whole, 2 to 6 parts', by: 1, metrics: 1, parts: true, w: 4, min: 4, h: 340 },
  bullet: { for: 'each item against its target or its earlier value, in percent', by: 1, metrics: 1, w: 4, min: 3, h: 340, must: true },
  waterfall: { for: 'how the parts build the total; with "compare", what moved it', by: 1, metrics: 1, parts: true, w: 6, min: 5, h: 360 },
  funnel: { for: 'steps of a process, each as a share of the one before', by: 1, metrics: 1, w: 5, min: 4, h: 320, compare: [] as any[] },
  scatter: { for: 'the relation of two metrics, one dot per item; a third metric sets the size', by: 1, metrics: 3, least: 2, w: 6, min: 5, h: 360, compare: [] as any[] },
  heatmap: { for: 'two dimensions at once: rows "by", columns "split"', by: 1, split: true, must: true, metrics: 1, w: 12, min: 6, h: 380, compare: [] as any[] },
  variance: { for: 'only the difference to the earlier value or the target, gains and losses on two sides of zero', by: 1, metrics: 1, must: true, w: 6, min: 4, h: 340 },
  dumbbell: { for: 'two values per item, before and now, and the distance between them', by: 1, metrics: 1, must: true, w: 6, min: 5, h: 340 },
  slope: { for: 'who rose and who fell between two periods, up to 8 items', by: 1, metrics: 1, must: true, w: 5, min: 4, h: 360 },
  butterfly: { for: 'two groups back to back over the same rows (women and men by age); two metrics in one unit', by: 1, metrics: 2, least: 2, w: 6, min: 5, h: 340, compare: [] as any[] },
  radar: { for: 'a profile over 4 to 10 criteria on ONE scale ("by": the criterion); "split" compares 2 or 3 items', by: 1, split: true, metrics: 1, w: 5, min: 4, h: 380 },
  cumulative: { for: 'the running total of the year against a target or the year before', by: 1, metrics: 1, parts: true, w: 8, min: 6, h: 340, compare: ['metric', 'previous_year'] },
  share: { for: 'how the mix changes: every column is 100 %; needs "split"', by: 1, split: true, must: true, metrics: 1, parts: true, w: 8, min: 6, h: 340, compare: [] as any[] },
  multiples: { for: 'the same trend for up to 12 items, one small chart each, on one scale; needs "split"', by: 1, split: true, must: true, metrics: 1, w: 12, min: 6, h: 400, compare: [] as any[] },
  bump: { for: 'how the ranking changes over time; needs "split"', by: 1, split: true, must: true, metrics: 1, w: 8, min: 6, h: 340, compare: [] as any[] },
  calendar: { for: 'every day of up to a year as a square: weekdays, holidays, gaps ("by": a date per day)', by: 1, metrics: 1, w: 12, min: 6, h: 280, compare: [] as any[] },
  treemap: { for: 'many parts of a whole, also in groups: "by" takes 1 or 2 columns, the group first', by: 2, metrics: 1, parts: true, w: 6, min: 5, h: 380, compare: [] as any[] },
  sunburst: { for: 'parts within parts, 2 or 3 levels: "by" lists them from the centre out', by: 3, metrics: 1, parts: true, w: 6, min: 5, h: 400, compare: [] as any[] },
  mekko: { for: 'the size of each group and its mix in one picture; needs "split"', by: 1, split: true, must: true, metrics: 1, parts: true, w: 8, min: 6, h: 380, compare: [] as any[] },
  pareto: { for: 'which few items make 80 % of the total', by: 1, metrics: 1, parts: true, w: 8, min: 5, h: 360, compare: [] as any[] },
  tree: { for: 'where a total comes from, level by level; the reader opens a part with a click; "by" lists 2 to 4 columns', by: 4, leastBy: 2, metrics: 1, w: 12, min: 8, h: 400, compare: [] as any[] },
  sankey: { for: 'what flows from where to where; "by" lists 2 to 4 columns, from the first step to the last', by: 4, leastBy: 2, metrics: 1, parts: true, w: 8, min: 6, h: 400, compare: [] as any[] },
  histogram: { for: 'how many items lie in each range of a value ("by": the item that is counted, e.g. order_id or store)', by: 1, metrics: 1, w: 6, min: 5, h: 340, compare: [] as any[] },
  box: { for: 'the spread within each group: median, middle half, outliers; "by": the group, "split": the item inside it', by: 1, split: true, must: true, metrics: 1, w: 6, min: 5, h: 360, compare: [] as any[] },
  violin: { for: 'the shape of the spread within each group, where a box plot would hide two peaks; "by": the group, "split": the item inside it (from about 30 per group)', by: 1, split: true, must: true, metrics: 1, w: 6, min: 5, h: 360, compare: [] as any[] },
  ridge: { for: 'how a spread moves over many groups or months, one hill each; "by": the group or the date, "split": the item inside it', by: 1, split: true, must: true, metrics: 1, w: 6, min: 5, h: 400, compare: [] as any[] },
  scatter3d: { for: 'the relation of THREE metrics, one dot per item, for analysts: the reader turns it; "split" gives colours', by: 1, split: true, metrics: 3, least: 3, w: 6, min: 5, h: 440, compare: [] as any[] },
  surface: { for: 'one number over two ordered dimensions as a landscape the reader turns; "by" and "split"; a heatmap is easier to read', by: 1, split: true, must: true, metrics: 1, w: 6, min: 5, h: 440, compare: [] as any[] },
  map: { for: 'where things are and how large; needs "lat" and "lon", the columns of latitude and longitude', by: 1, keys: ['lat', 'lon'], metrics: 1, w: 6, min: 5, h: 420, compare: [] as any[] },
  gantt: { for: 'a plan: one bar per task from "time" (its first day) to "end" (its last day); a percent metric fills the bar', by: 1, keys: ['time', 'end'], metrics: 1, w: 12, min: 8, h: 400, compare: [] as any[] },
  sparktable: { for: 'one row per item with its trend, its latest values and the change; needs the date column', by: 1, metrics: 4, dated: true, w: 8, min: 6, h: 380 },
  table: { for: 'exact values to look up; "by" may list up to 4 columns', by: 4, metrics: 10, w: 12, min: 8, h: 480 },
  note: { for: 'a short text', by: 0, metrics: 0, w: 12, min: 12, h: 96, compare: [] as any[] },
};
/** "facet": the same chart once per item of a column. The others show many items already, or are one number. */
const FACET = ['line', 'area', 'bar', 'stacked', 'combo', 'hbar', 'rank', 'donut', 'bullet', 'waterfall', 'funnel', 'scatter', 'heatmap', 'variance', 'dumbbell', 'butterfly', 'radar', 'cumulative', 'share', 'pareto', 'histogram', 'box', 'violin', 'ridge'], FACET_SIZE = { w: 12, min: 8, h: 440 };
/** "layers": which of them a chart can carry. Those over time need the date on "by". */
const LEVELS = ['average', 'median', 'value', 'range'], OVER = ['trend', 'moving', 'at'], LAYERS: Dict<string[]> = { line: LEVELS.concat(OVER), area: LEVELS.concat(OVER), bar: LEVELS.concat(OVER), stacked: LEVELS.concat(OVER), combo: LEVELS.concat(OVER), cumulative: ['value', 'range', 'at'], hbar: LEVELS, rank: LEVELS, scatter: ['average', 'median', 'trend'] };
const LAYER_WORD: Dict<string> = { average: '"average"', median: '"median"', trend: '"trend"', moving: '"moving_average:3"', value: '{ "value": … }', range: '{ "from": …, "to": … }', at: '{ "at": "2026-07-01" }' };
const MAX_LAYERS = 6, sizeOf = (b: Dict) => (b.facet ? FACET_SIZE : CHARTS[b.chart]);
const TOP = ['title', 'subtitle', 'theme', 'locale', 'currency', 'words', 'filters', 'blocks'];
/** What a theme of a page may say: as for a dashboard, without the size of the text. */
const PAGE_THEME = Object.keys(STYLE.THEME).filter((k) => k !== 'text');
/** "paper" · { "look": "paper", "mode": "dark" } → the theme as viz/style.ts stores it; undefined = the look of Dixi. Throws what to do. */
function themeOf(x: any) {
  const o = typeof x === 'string' ? { look: x } : x;
  if (isObj(o) && o.text !== undefined) throw new Error('"text" works in a dashboard only. Leave it out of the theme of a page.');
  return STYLE.cleanTheme(o);
}
/** The theme of a dashboard as a page can have it. */
const forPage = (theme: any) => { const t = Object.fromEntries(Object.entries(theme || {}).filter(([k]) => PAGE_THEME.includes(k))); return Object.keys(t).length ? t : undefined; };
const KEYS = ['id', 'chart', 'title', 'sub', 'metric', 'metrics', 'query', 'by', 'split', 'facet', 'layers', 'compare', 'time', 'end', 'lat', 'lon', 'grain', 'period', 'sort', 'top', 'w', 'h', 'text'];
const GRAINS = ['day', 'week', 'month', 'quarter', 'year'], SORTS = ['value', 'asc', 'label', 'data'];
const MAX_BLOCKS = 24, MAX_KPI = 8;
const isObj = (x: any) => !!x && typeof x === 'object' && !Array.isArray(x);
const has = (spec: Dict) => isObj(spec && spec.page);
const list = (x: any) => (x === undefined || x === null ? [] : Array.isArray(x) ? x : [x]);

/** «previous» · «previous_year» · «query:prev» · «metric:target» → { kind, ref } */
function compareOf(x: string | undefined) {
  if (x === undefined || x === 'none') return null;
  if (x === 'previous' || x === 'previous_year') return { kind: x };
  const m = /^(query|metric):([A-Za-z0-9_-]{1,40})$/.exec(String(x));
  return m ? { kind: m[1], ref: m[2] } : undefined;
}
/** Do the parts of this formula add up? SUM and COUNT do, also times or divided by a constant; a ratio or an average does not. */
function additive(ast: any) {
  const kind = (n: Dict): any => {
    if (!n) return 'no';
    if (n.t === 'num') return 'const';
    if (n.t === 'agg') return n.fn === 'sum' || n.fn === 'count' ? 'sum' : 'no';
    if (n.t === 'neg') return kind(n.a);
    if (n.t === 'calc') return kind(n.ast);
    if (n.t !== 'op') return 'no';
    const a = kind(n.a), b = kind(n.b);
    if (n.op === '+' || n.op === '-') return a === b ? a : 'no';
    if (n.op === '*') return a === 'const' && b !== 'no' ? b : b === 'const' ? a : 'no';
    return n.op === '/' && b === 'const' ? a : 'no';
  };
  return kind(ast) === 'sum';
}

/** Check the block of a package. → error text (the package is refused; every mistake found, not only the first) or null. */
function check(spec: Dict) {
  if (!spec || spec.page === undefined) return null;
  const p = spec.page, bad: any[] = [], E = (t: string) => { if (bad.length < 8) bad.push(t); };
  if (!isObj(p)) return 'spec.json "page": must be an object: { "filters": [], "blocks": [] }.';
  if (spec.builder !== undefined) return 'spec.json: declare "page" (Dixi draws the page) or "builder" (your own HTML), not both.';
  if (spec.model && spec.model.visuals !== undefined) E('leave out "model.visuals": Dixi reads from "page.blocks" which chart shows which metric.');
  const metrics = new Map<string, any>(((spec.model || {} as Dict).metrics || []).map((m: Dict) => [m.id, m]));
  if (!metrics.size) return 'spec.json "page": needs the metrics it shows in "model.metrics".';
  const cols = (spec.model || {} as Dict).columns || {}, comp = M.compile(spec.model.metrics, cols), labels = (spec.queries || []).map((q: Dict) => q && q.label);
  const text = (v: any, where: string, max: number) => { if (v !== undefined && !(typeof v === 'string' && v.length <= max)) E(`${where} must be text of at most ${max} characters.`); };
  const col = (c: any) => typeof c === 'string' && c.length > 0 && c.length <= 100;

  Object.keys(p).filter((k) => !TOP.includes(k)).forEach((k) => E(`"${k.slice(0, 40)}" is not one of ${TOP.join(', ')}.`));
  text(p.title, '"title"', 120); text(p.subtitle, '"subtitle"', 200);
  if (p.theme !== undefined) { try { themeOf(p.theme); } catch (e) { E(`"theme": ${(e as Error).message}`); } }
  if (p.locale !== undefined) { try { new Intl.NumberFormat(p.locale); if (typeof p.locale !== 'string') throw new Error('type'); } catch { E('"locale" must be a language tag, e.g. "en-US" or "vi-VN".'); } }
  if (p.currency !== undefined && !/^[A-Z]{3}$/.test(String(p.currency))) E('"currency" must be a currency code, e.g. "USD".');
  if (p.words !== undefined && !(isObj(p.words) && Object.keys(p.words).every((k) => WORDS.includes(k) && typeof p.words[k] === 'string' && p.words[k].length <= 60))) E(`"words" may translate only: ${WORDS.map((w) => `"${w}"`).join(', ')}.`);
  if (p.filters !== undefined && (!Array.isArray(p.filters) || p.filters.length > 4)) E('"filters" must be a list of at most 4 columns, e.g. ["region"].');
  else {
    const seen = new Set<any>();
    list(p.filters).forEach((f) => {
      const o = typeof f === 'string' ? { by: f } : f;
      if (!isObj(o) || !col(o.by)) return E('every entry of "filters" is a column, e.g. "region", or { "by": "day", "grain": "month", "label": "Month" }.');
      if (seen.has(o.by)) E(`two filters use "${o.by}".`);
      seen.add(o.by);
      const k = Object.keys(o).find((x) => !['by', 'label', 'grain'].includes(x)); if (k) E(`filter "${o.by}": "${k.slice(0, 40)}" is not one of by, label, grain.`);
      if (o.grain !== undefined && !GRAINS.includes(o.grain)) E(`filter "${o.by}": "grain" must be one of ${GRAINS.join(', ')}.`);
      text(o.label, `filter "${o.by}": "label"`, 60);
    });
  }

  if (!Array.isArray(p.blocks) || !p.blocks.length || p.blocks.length > MAX_BLOCKS) { E(`"blocks" must be a list of 1 to ${MAX_BLOCKS} charts.`); return finish(bad); }
  const ids = new Set<any>();
  p.blocks.forEach((b: Dict, i: number) => {
    if (!isObj(b)) return E(`block ${i + 1} must be an object.`);
    const at = `block ${i + 1}${b.title || b.id ? ` "${String(b.title || b.id).slice(0, 60)}"` : ''}`, T = Object.prototype.hasOwnProperty.call(CHARTS, b.chart) ? CHARTS[b.chart] : null, X = (t: string) => E(`${at}: ${t}`);
    if (b.chart === 'detail') return X('a detail table can be made only in Dashboard Builder ("Make report draft"). Leave it out.');
    if (b.chart === 'header' || b.chart === 'filter') return X(`leave out the "${b.chart}" block: use "title" and "subtitle", or "filters", of "page".`);
    if (!T) return X(`"chart" must be one of ${Object.keys(CHARTS).join(', ')}.`);
    const no = Object.keys(b).find((k) => !KEYS.includes(k)); if (no) X(`"${no.slice(0, 40)}" is not one of ${KEYS.join(', ')}.`);
    if (b.id !== undefined) { if (!/^[a-z0-9][a-z0-9_-]{0,39}$/i.test(String(b.id))) X('"id" allows letters, digits, _ and -.'); if (ids.has(b.id)) X('another block has the same "id".'); ids.add(b.id); }
    text(b.title, `${at}: "title"`, 120); text(b.sub, `${at}: "sub"`, 200); text(b.text, `${at}: "text"`, 2000);
    if (b.w !== undefined && !(Number.isInteger(b.w) && b.w >= 1 && b.w <= 12)) X('"w" must be 1 to 12 columns.');
    if (b.h !== undefined && !(Number.isInteger(b.h) && b.h >= 60 && b.h <= 1200)) X('"h" must be 60 to 1200 px.');
    if (b.chart === 'note') { if (!b.text) X('needs "text".'); return; }

    const ms = list(b.metrics !== undefined ? b.metrics : b.metric), by = list(b.by), cmp = compareOf(b.compare);
    if (b.metric !== undefined && b.metrics !== undefined) X('use "metric" or "metrics", not both.');
    if (!ms.length) X('needs a "metric" of "model.metrics".');
    const miss = ms.filter((m) => !metrics.has(m)); miss.forEach((m) => X(`"${String(m).slice(0, 40)}" is not in "model.metrics" (${[...metrics.keys()].slice(0, 12).join(', ')}).`));
    if (ms.length > T.metrics) X(`a ${b.chart} shows at most ${T.metrics} metric${T.metrics > 1 ? 's' : ''}.${b.chart === 'kpi' ? ' Use one card per metric.' : ''}`);
    if (T.least && ms.length < T.least) X(`a ${b.chart} needs ${T.least} metrics.`);
    if (!labels.includes(b.query)) X(`"query" must be one of the queries: ${labels.join(', ')}.`);
    if (!by.every(col) || (T.by && !by.length)) X(`needs "by": the column it is broken down by${b.chart === 'line' || b.chart === 'area' ? ', usually the date' : ''}.`);
    if (T.leastBy && by.length && by.length < T.leastBy) X(`"by" lists at least ${T.leastBy} columns, from the first level to the last.`);
    ((T.keys || []) as string[]).forEach((k) => { if (!col(k === 'time' ? b.time || timeOf(spec, b.query) : b[k])) X(`needs "${k}": ${({ time: 'the column of the first day', end: 'the column of the last day', lat: 'the column of the latitude', lon: 'the column of the longitude' } as Dict)[k]}.`); });
    ['end', 'lat', 'lon'].forEach((k) => { if (b[k] !== undefined && !(T.keys || []).includes(k)) X(`a ${b.chart} has no "${k}".`); });
    if (T.dated && !b.time && !timeOf(spec, b.query)) X('needs the date column: add "time" to the query or to this block.');
    if (by.length > T.by) X(T.by ? `"by" takes at most ${T.by} column${T.by > 1 ? 's' : ''}.${T.split ? ' Put the second one in "split".' : ''}` : `a ${b.chart} is one number: it takes no "by".`);
    if (b.split !== undefined && !T.split) X(`a ${b.chart} has no "split".`);
    if (b.split === undefined && T.split && T.must) X('needs "split": the column of the parts.');
    if (b.split !== undefined && !col(b.split)) X('"split" must be a column.');
    if (b.split !== undefined && by[0] === b.split) X('"by" and "split" are the same column.');
    if (b.split !== undefined && ms.length > 1 && b.chart !== 'scatter3d') X('"split" goes with one metric.');
    if (b.facet !== undefined) {
      if (!FACET.includes(b.chart)) X(`a ${b.chart} takes no "facet". Charts that do: ${FACET.join(', ')}.`);
      else if (!col(b.facet)) X('"facet" must be a column: Dixi draws the chart once for each of its items.');
      else if (by.includes(b.facet) || b.facet === b.split) X('"facet" must be another column than "by" and "split".');
    }
    if (b.layers !== undefined) {
      const can = LAYERS[b.chart], dated = by[0] === (b.time || timeOf(spec, b.query)) || !!b.grain;
      if (!can) X(`a ${b.chart} takes no "layers". Charts that do: ${Object.keys(LAYERS).join(', ')}.`);
      else if (!Array.isArray(b.layers) || b.layers.length > MAX_LAYERS) X(`"layers" must be a list of at most ${MAX_LAYERS}, e.g. ["average", { "value": 500000, "label": "Break-even" }].`);
      else b.layers.forEach((l: any) => {
        const o = SHAPES.layerOf(l), says = JSON.stringify(l).slice(0, 60);
        if (!o) return X(`layer ${says} is not known. Use ${can.map((k) => LAYER_WORD[k]).join(', ')}, each { } with a "label".`);
        if (!can.includes(o.kind)) return X(`a ${b.chart} has no layer ${LAYER_WORD[o.kind]}; it takes ${can.map((k) => LAYER_WORD[k]).join(', ')}.`);
        if (OVER.includes(o.kind) && b.chart !== 'scatter' && !dated) X(`layer ${LAYER_WORD[o.kind]} needs a chart over time: "by" is the date column.`);
        if (o.kind === 'moving' && !(o.n >= 2 && o.n <= 24)) X('"moving_average:n" takes 2 to 24 periods.');
        text(l.label, `${at}: the "label" of a layer`, 60); if (o.kind === 'at' && !o.label) X(`layer ${says} needs a "label": what happened then.`);
      });
    }
    if (b.time !== undefined && !col(b.time)) X('"time" must be the date column of the query.');
    if (b.grain !== undefined && !GRAINS.includes(b.grain)) X(`"grain" must be one of ${GRAINS.join(', ')}.`);
    if (b.period !== undefined && !['latest', 'all'].includes(b.period)) X('"period" must be "latest" (one period, named on the chart) or "all" (every date the query returns).');
    if (b.sort !== undefined && !SORTS.includes(b.sort)) X(`"sort" must be one of ${SORTS.join(', ')}.`);
    if (b.top !== undefined && !(Number.isInteger(b.top) && b.top >= 2 && b.top <= 500)) X('"top" must be a whole number from 2 to 500.');
    if (cmp === undefined) X('"compare" must be "previous", "previous_year", "query:<label>" or "metric:<id>".');
    else if (cmp) {
      if (T.compare && !T.compare.includes(cmp.kind)) X(T.compare.length ? `a ${b.chart} compares with ${T.compare.map((c: any) => `"${c}:…"`).join(' or ')}.` : `a ${b.chart} takes no "compare".`);
      else if (b.split !== undefined) X('"compare" and "split" do not go together: one line per item is already a comparison.');
      if (cmp.kind === 'metric' && !metrics.has(cmp.ref!)) X(`"compare" names the metric "${cmp.ref}", which is not in "model.metrics".`);
      if (cmp.kind === 'query' && (!labels.includes(cmp.ref) || cmp.ref === b.query)) X(`"compare" must name another query (${labels.filter((l: any) => l !== b.query).join(', ') || 'there is only one'}).`);
      const time = b.time || timeOf(spec, b.query), onTime = time && by[0] === time;
      if (cmp.kind === 'previous' && onTime) X('a chart over time already shows the period before: use "previous_year" or "query:<label>".');
      if (/^previous/.test(cmp.kind) && !time) X(`"compare": "${cmp.kind}" needs the date column: add "time" to the query "${b.query}" or to this block.`);
    } else if (T.must && !T.split) X(`needs "compare": what the number is measured against.`);
    if (b.period === 'latest' && !b.time && !timeOf(spec, b.query)) X('"period": "latest" needs the date column: add "time" to the query or to this block.');
    if (miss.length || !ms.length) return;
    if (T.parts) ms.forEach((m) => {
      const name = metrics.get(m).name, cs = comp.columns(m), across = by.concat(b.split).filter(Boolean).find((c) => cs.some((x: string | number) => ((cols[x] || {} as Dict).notAcross || []).includes(c)));
      if (!additive(comp.ast(m))) X(`"${name}" is a ratio or an average, so its parts do not add up to a whole. Use hbar, line or table instead of ${b.chart}.`);
      else if (across) X(`"${name}" does not add up across "${across}" ("notAcross"). Use hbar or table instead of ${b.chart}.`);
    });
    if (b.chart !== 'table' && b.chart !== 'sparktable' && b.chart !== 'scatter' && b.chart !== 'scatter3d' && b.chart !== 'combo' && new Set(ms.map((m) => metrics.get(m).format || 'number')).size > 1) X('its metrics have different units. Use one chart per metric, or a combo.');
  });
  if (p.blocks.filter((b: Dict) => b && b.chart === 'kpi').length > MAX_KPI) E(`at most ${MAX_KPI} kpi cards; move the others to a table.`);
  return finish(bad);
}
const finish = (bad: any[]) => (bad.length ? `spec.json "page": ${bad.join('\n')}` : null);
const timeOf = (spec: Dict, label: any) => { const q = (spec.queries || []).find((x: Dict) => x && x.label === label); return (q && q.time) || ''; };
/** The words Dixi writes into a page; "words" replaces them when the report is in another language. */
const WORDS = ['K', 'M', 'B', 'T', 'vs', 'All', 'Latest', 'Reset', 'Total', 'Other', 'top', 'of', 'Year before', 'previous period', 'no comparison', 'all dates', 'not filtered by', 'is not complete', 'of the total', 'of previous',
  'No longer there', 'Show all', 'Week of', '(empty)', 'Trend', 'Today', 'days', 'median', 'middle half', 'without outliers', 'running total', 'at zero or below left out', 'without dates left out', 'without a place left out', 'axis does not start at zero', 'No data for this selection', 'Could not draw this chart',
  'the latest', 'average', 'trend', 'moving average', 'from the lowest to the highest', 'without a value left out', 'Reset zoom', 'Make larger', 'Close'];

// ── what was left out ───────────────────────────────────────────────────────────────────────────
/** Widths and heights: cards first, every row filled to 12 columns at one height. Widths the author gave are kept while they fit. */
function arrange(blocks: any[]) {
  const small = (b: Dict) => b.chart === 'kpi' || b.chart === 'gauge', out: any[] = [], minOf = (b: Dict) => (b.chart === 'table' && b.by.length + b.metrics.length > 5 ? 12 : sizeOf(b).min);
  const give = (row: any[], height?: any) => {
    const free = row.filter((b: string) => !b.fixed), rest = 12 - row.reduce((s: any, b: Dict) => s + (b.fixed ? b.w : 0), 0);
    if (free.length) {
      const pref = free.reduce((s: any, b: Dict) => s + sizeOf(b).w, 0); let left = rest;
      free.forEach((b: Dict, i: number) => { b.w = i === free.length - 1 ? left : Math.max(minOf(b), Math.round(rest * sizeOf(b).w / pref)); left -= b.w; });
    } else row[row.length - 1].w += rest;
    const h = Math.max(...row.map((b: Dict) => b.h || height || sizeOf(b).h));
    row.forEach((b: Dict) => { b.h = h; delete b.fixed; out.push(b); });
  };
  const cards = blocks.filter(small), others = blocks.filter((b: any) => !small(b));
  blocks.forEach((b: Dict) => { b.fixed = b.w !== undefined; });
  if (cards.some((b: string) => b.fixed)) layout.rows(cards.map((b: Dict) => Object.assign(b, { w: b.w || 3 }))).forEach((r) => { r.forEach((b: Dict) => { b.fixed = true; }); give(r); });
  else for (let i = 0, lines = Math.ceil(cards.length / 6), per = Math.ceil(cards.length / lines); i < cards.length; i += per) {
    const row = cards.slice(i, i + per), base = Math.floor(12 / row.length), extra = 12 - base * row.length;
    row.forEach((b: Dict, k: number) => { b.w = base + (k < extra ? 1 : 0); b.fixed = true; }); give(row);
  }
  let row: any[] = [], used = 0;
  others.forEach((b: Dict) => {
    const need = b.fixed ? b.w : minOf(b);
    if (row.length && (used + need > 12 || row.length === 4)) { give(row); row = []; used = 0; }
    row.push(b); used += need;
  });
  if (row.length) give(row);
  return out;
}
/** The declaration with everything filled in, as the page reads it. */
function plan(spec: Dict) {
  const p = spec.page, model = spec.model || {}, cols = model.columns || {}, name = new Map<string, any>((model.metrics || []).map((m: Dict) => [m.id, m.name])), used = new Set<any>((p.blocks || []).map((b: Dict) => b.id).filter(Boolean));
  const label = (c: string | number) => (cols[c] && cols[c].label) || String(c).replace(/_/g, ' ').replace(/^./, (x) => x.toUpperCase());
  const blocks = p.blocks.map((b: Dict) => {
    const ms = list(b.metrics !== undefined ? b.metrics : b.metric), by = list(b.by), compare = compareOf(b.compare) || null, time = b.chart === 'note' ? '' : b.time || timeOf(spec, b.query);
    let id = b.id;
    if (!id) { const base = [b.chart, ms[0], by[0]].filter(Boolean).join('-').toLowerCase().replace(/[^a-z0-9_-]+/g, '-').slice(0, 36); id = base; for (let n = 2; used.has(id); n++) id = `${base}-${n}`; used.add(id); }
    const title = b.title || (b.chart === 'note' ? '' : b.chart === 'table' ? by.map(label).join(' · ') : ms.map((m) => name.get(m) || m).join(', ') + (by.length ? ` by ${b.grain && by[0] === time ? b.grain : by.map((c) => label(c).toLowerCase()).join(', ')}` : '') + (b.split ? ` and ${label(b.split).toLowerCase()}` : '') + (b.facet ? `, per ${label(b.facet).toLowerCase()}` : ''));
    return { id, chart: b.chart, title, sub: b.sub || '', metrics: ms, query: b.query, by, split: b.split || '', facet: b.facet || '', layers: (b.layers || []).map(SHAPES.layerOf), compare, time, end: b.end || '', lat: b.lat || '', lon: b.lon || '', grain: b.grain || '',
      period: b.period || (compare && /^previous/.test(compare.kind) && by[0] !== time ? 'latest' : 'all'), sort: b.sort || '', top: b.top || 0, text: b.text || '', w: b.w, h: b.h };
  });
  const labels: Dict = {}; blocks.forEach((b: Dict) => b.by.concat(b.split || [], b.facet || []).forEach((c: string | number) => { labels[c] = label(c); }));
  return { title: p.title || spec.title || '', subtitle: p.subtitle || '', locale: p.locale || 'en-US', currency: p.currency || '', words: p.words || {}, labels,
    filters: list(p.filters).map((f) => (typeof f === 'string' ? { by: f } : f)).map((f) => ({ by: f.by, label: f.label || label(f.by), grain: f.grain || '' })), blocks: arrange(blocks) };
}
/** Own order and colours of values: { column: { order, colors } }, or null. They stand apart from the plan: a file keeps only the values in its own column. */
function looks(spec: Dict) {
  const cols = (spec.model || {} as Dict).columns || {}, out: Dict = {};
  Object.keys(cols).forEach((c) => { const l = cols[c]; if (l.order || l.colors) out[c] = { order: l.order && LOOK.cleanOrder(l.order), colors: l.colors && LOOK.cleanColors(l.colors) }; });
  return Object.keys(out).length ? out : null;
}
/** Which chart shows which metric, read from the blocks: { id: { title, query, metrics } }. */
function visuals(spec: any) {
  const out: Dict = {};
  plan(spec).blocks.forEach((b) => {
    if (!b.metrics.length) return;
    const c = b.compare, ms = c && c.kind === 'metric' && !b.metrics.includes(c.ref) ? b.metrics.concat(c.ref) : b.metrics;
    out[b.id] = { title: b.title, query: c && c.kind === 'query' ? [b.query, c.ref] : b.query, metrics: ms };
  });
  return out;
}

/** A layout drawn in Dashboard Builder → the «page» block to start from; the metric notes stay as text for the author to replace. */
function fromLayout(sp: Dict) {
  const all = layout.told(sp.blocks || [], (sp.pages || []).length);
  const head = all.find((b: Dict) => b.chart === 'header'), filters = all.filter((b: Dict) => b.chart === 'filter');
  return { title: (head && head.title) || sp.name || sp.title || '', theme: forPage(sp.theme), filters: filters.map((b: Dict) => `<column of «${b.title || (b.meta || {} as Dict).metric || 'filter'}»>`),
    blocks: all.filter((b: Dict) => b.chart !== 'header' && b.chart !== 'filter' && b.chart !== 'detail').map((b: Dict) => {
      const m = b.meta || {}, note = (x: string) => `<${x}>`;
      if (b.chart === 'note') return { chart: 'note', title: b.title || '', text: m.note || b.title || '', w: b.w, h: b.h };
      return Object.assign({ chart: b.chart, title: b.title || '', w: b.w, h: b.h, query: '<query label>', metric: note(m.metric ? `metric id of: ${m.metric}` : 'ask the person') }, m.by ? { by: note(m.by) } : {});
    }) };
}

// ── the page file ───────────────────────────────────────────────────────────────────────────────
const esc = (s: any) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' } as Dict<string>)[c]);
function html(spec: any) {
  const skin = STYLE.skin(themeOf(spec.page.theme), branding.brand()), p: Dict = Object.assign(plan(spec), skin && skin.colors ? { colors: skin.colors.slice(0, 5) } : {}), read = (...f: string[]) => fs.readFileSync(path.join(__dirname, '..', ...f), 'utf8');
  const js = [read('builder', 'layout.js'), read('query', 'look.js'), read('page-kit', 'shapes.js'), read('page-kit', 'rows.js'), read('page-kit', 'draw.js'), read('page-kit', 'charts.js'), read('page-kit', 'page.js')].join('\n').replace(/<\/(script|head|body)/gi, '<\\/$1');
  return `<!DOCTYPE html>
<html lang="${esc(p.locale.slice(0, 2))}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(p.title)}</title>
<style>
${read('page-kit', 'page.css')}${STYLE.pageSheet(skin)}</style>
</head>
<body>
<div class="page">
  <header class="card head"><div><h1>${esc(p.title)}</h1>${p.subtitle ? `<div class="sub">${esc(p.subtitle)}</div>` : ''}<div class="sub" data-dixi="period"></div></div><div class="filters" id="filters" hidden></div></header>
  <main class="grid" id="grid" aria-busy="true"></main>
  <div class="card about" data-dixi="about"></div>
</div>
<div class="tip" id="tip" role="tooltip"></div>
<script type="application/json" id="dixi-page">${JSON.stringify(p).replace(/</g, '\\u003c')}</script>
${LOOK.block(looks(spec) ? { page: looks(spec) } : {})}
<script>
${js}
</script>
</body>
</html>
`;
}
/** The one HTML file a build fills with data: the declared page (written into `dir`), the package's own, or the default page of tables. */
function builderFile(spec: Dict, pkg: string, dir: any) {
  if (has(spec)) { fs.mkdirSync(dir, { recursive: true }); const f = path.join(dir, 'page.html'); fs.writeFileSync(f, html(spec)); return f; }
  const from = spec.builder ? path.join(pkg, path.dirname(spec.builder)) : path.join(__dirname, '..', 'dixi-builder');
  const pages = fs.readdirSync(from).filter((f) => f.toLowerCase().endsWith('.html'));
  if (pages.length !== 1) throw new Error(`Exactly one .html template is required in ${from}. Found: ${pages.length}.`);
  return path.join(from, pages[0]);
}

// ── the block next to the data ──────────────────────────────────────────────────────────────────
/** The columns a query returned, from the head of its JSON file (the file itself may be hundreds of MB). null = not known. */
function columnsOf(file: any) {
  let fd;
  try {
    fd = fs.openSync(file, 'r'); const buf = Buffer.alloc(262144), t = buf.toString('utf8', 0, fs.readSync(fd, buf, 0, buf.length, 0)), m = /"columns"\s*:\s*(\[(?:[^\]"]|"(?:[^"\\]|\\.)*")*\])/.exec(t);
    return m ? JSON.parse(m[1]).map((c: Dict) => (c && c.name) || c) : null;
  } catch { return null; } finally { if (fd !== undefined) fs.closeSync(fd); }
}
/** After the queries ran: does each block find its columns? → error text that names the columns there are, or null. */
function columnsError(spec: Dict, jsonDir: string) {
  if (!has(spec)) return null;
  const comp = M.compile(spec.model.metrics, spec.model.columns), p = plan(spec), got: Dict = {}, bad: string[] = [];
  const cols = (q: string) => (q in got ? got[q] : (got[q] = columnsOf(path.join(jsonDir, `${q}.json`))));
  const look = (q: any, need: any, who: string) => { const c = cols(q); if (!c) return; const no = [...new Set<any>(need)].filter((x) => x && !c.includes(x)); if (no.length && bad.length < 6) bad.push(`${who} uses ${no.map((x) => `"${x}"`).join(', ')}, but query "${q}" returns ${c.slice(0, 30).join(', ')}.`); };
  p.blocks.forEach((b) => {
    if (!b.metrics.length) return;
    const c = b.compare, of = (ids: any[]) => ids.flatMap((m: any) => comp.columns(m));
    look(b.query, b.by.concat(b.split, b.facet, b.time, b.end, b.lat, b.lon, of(b.metrics.concat(c && c.kind === 'metric' ? c.ref : []))), `Block "${b.title}"`);
    if (c && c.kind === 'query') look(c.ref, (b.by[0] === b.time ? b.by.slice(0, 1) : b.by).concat(of(b.metrics.slice(0, 1))), `The comparison of block "${b.title}"`);
  });
  const all = p.blocks.map((b) => b.query).filter(Boolean).map(cols);
  if (all.every(Boolean)) p.filters.forEach((f) => { if (!all.some((c) => c.includes(f.by))) bad.push(`No query returns the filter column "${f.by}".`); });
  return bad.length ? `spec.json "page" does not match the data. ${bad.join(' ')}` : null;
}

/** How to declare a page: one text for AI assistants, in the MCP guide and in the briefs people copy. */
const GUIDE = `spec.json "page" — which chart shows which metric. Dixi draws the page: write no HTML, no CSS, no chart code.
  "page": {
    "subtitle": "Harbor Lane Market", "currency": "USD",
    "filters": ["region"],                                     at most 4 columns, period first
    "blocks": [
      { "chart": "kpi",    "metric": "revenue", "query": "sales", "compare": "previous_year" },
      { "chart": "line",   "metric": "revenue", "query": "sales", "by": "month", "compare": "previous_year" },
      { "chart": "donut",  "metric": "revenue", "query": "sales", "by": "category", "period": "latest" },
      { "chart": "table",  "metrics": ["revenue", "orders", "avg_basket"], "query": "sales", "by": ["store", "region"], "period": "latest" } ] }
Charts:
${Object.keys(CHARTS).map((k) => `- ${k}: ${CHARTS[k].for}`).join('\n')}
A block: "chart", "metric" (or "metrics"), an id of model.metrics · "query", the label of a query · "by", the column on the axis · and, when needed:
- "split": a second column (one line or stack per item; the 5 largest have a colour, the others become Other).
- "facet": a column: the same chart once per item (up to 12), all on one scale. "One small chart per region": "facet": "region". For ${FACET.join(', ')}.
- "layers": what is drawn over the marks to explain them, at most ${MAX_LAYERS}: "average", "median", "trend", "moving_average:3", { "value": 500000, "label": "Break-even" },
  { "from": 0.2, "to": 0.25, "label": "Target range" } (percent as 0.25), { "at": "2026-07-01", "until": "2026-08-31", "label": "Summer sale" }. For ${Object.keys(LAYERS).join(', ')}.
  Write a level or an event only when a person or a query gave it; "average" and "trend" are calculated by Dixi.
- "compare": "previous" (the period before) · "previous_year" · "query:prev" (the same columns from another query) · "metric:target" (another
  metric of the same rows). Every kpi has one. Dixi writes both dates next to the number, and does not compare a period that is still running.
- "period": "latest" (the last complete period; "compare" previous / previous_year sets it by itself) or "all" (every date the query
  returns, the default). All blocks about «this month» on a query that returns many months need "latest".
- "grain": day | week | month | quarter | year, when the query returns finer dates than the chart shows. "time": the date column, when the query has no "time".
- "end": the column of the last day (gantt) · "lat", "lon": the columns of a place (map).
- "sort": value (default; a column with an "order" in model.columns stands in that order) | asc | label | data. "top": how many items; the others become Other (rank, bullet, funnel: they are left out).
- "title", "sub", "text" (note), "id": Dixi fills in titles, dates, comparisons and ids; write a "title" only to say it better.
- "theme", beside "blocks": how the page looks, in light and in dark. Call get_design first: it says which one this organization uses. Leave it out
  for the look of Dixi. ${Object.keys(STYLE.LOOKS).filter((k) => k !== 'dixi').map((k) => `"${k}"`).join(', ')} or "company" · { "look": "paper", "mode": "dark" } always dark, "light" always light,
  without it as the device of the reader is · "colors": "safe", "ocean", "earth", "sunset" or "company" changes the charts alone.
  In every look a color-blind reader can tell the colors of the charts apart.
- "w" (1–12) and "h": leave them out. Dixi fills the rows and fits laptop, tablet and phone. Give them only to follow a dashboard layout.
Order: 3–6 kpi → the main trend → breakdowns → the table. One block = one question.
The reader can hide a line with a click on its name in the legend, zoom with a drag over dates or dots, and open every chart large: declare nothing for it.
3D (scatter3d, surface) hides values behind others: only when a person asks for it or the page is for analysts.
Best: ONE query that returns the finest grain the page needs (month × region × store), with the parts of every ratio. All blocks then read the
same rows, every filter works everywhere, and the numbers agree. For "previous_year" it returns two years (13 months are not enough while a month runs: 25).
Leave out "builder" and "model.visuals". A report in another language: "locale": "vi-VN" and "words": { "vs": "so với", "All": "Tất cả", "M": " tr", … } for
${WORDS.map((w) => `"${w}"`).join(' ')}.
search_charts (Dixi connector) with "id" tells more about one chart: when it fits, how people read it, the columns it needs, and a block to start from.
Only when the person asks for something these charts cannot draw, write your own page instead ("builder").`;

export { CHARTS, FACET, FACET_SIZE, LAYERS, WORDS, GUIDE, fromLayout, has, check, plan, visuals, html, builderFile, columnsError, forPage, additive as _additive };
