// fit.ts — «Check fit»: what of an old report moves to Dixi as it is, what has to be written again, and what is better left where it is
// (the rules are in docs/architecture.md, "What of a Power BI report moves over"). Fixed rules over what the project says; no AI decides here.
//
// Only what somebody looks at counts: a formula no page uses is listed as unused and does not make the report look harder than it is.

import type { Level } from './dax.js';
import type { Model, Table } from './tmdl.js';
import type { Ref, Report } from './pages.js';
import D = require('./dax.js');
import M = require('./mquery.js');

/** ok: moves over · check: moves over, compare it · review: written again and read by a person · other: done differently in Dixi · stay: better left in the old tool */
export type Class = Level | 'other' | 'stay';
export interface Part { id: string; kind: string; name: string; table?: string; level: Class; why: string[]; text?: string; sql?: string; source?: string; dixi?: string; uses?: string[] }
export interface OldPage { id: string; name: string; kind: string; hidden: boolean; filters: string[]; uses: string[]; charts: { type: string; name: string; title: string; level: Class; why: string[]; dixi: string; fields: string[]; uses: string[] }[] }
/** What Dixi keeps of a project. */
export interface Old { name: string; remote: boolean; bookmarks: number; filters: string[]; uses: string[]; pages: OldPage[]; parts: Part[]; links: { from: string; to: string; active: boolean; both: boolean; many: boolean }[] }

// ── charts ──────────────────────────────────────────────────────────────────────────────────────
// Names as the Chart gallery of Dixi uses them.
const CHARTS: Record<string, string> = Object.fromEntries(([
  ['Big number', 'card cardVisual multiRowCard kpi cardNew'], ['Progress to target', 'gauge'], ['Columns', 'columnChart clusteredColumnChart'], ['Bars', 'barChart clusteredBarChart'],
  ['Shares over time', 'hundredPercentStackedColumnChart hundredPercentStackedAreaChart'], ['Bars', 'hundredPercentStackedBarChart'], ['Line', 'lineChart'], ['Area', 'areaChart stackedAreaChart'],
  ['Columns and line', 'lineClusteredColumnComboChart lineStackedColumnComboChart'], ['Ranking over time', 'ribbonChart'], ['Build-up', 'waterfallChart'], ['Conversion funnel', 'funnel'],
  ['Scatter', 'scatterChart'], ['Donut', 'pieChart donutChart'], ['Treemap', 'treemap'], ['Table', 'tableEx table pivotTable matrix'], ['Breakdown tree', 'decompositionTreeVisual'],
  ['Filter', 'slicer advancedSlicerVisual listSlicer textSlicer'],
] as [string, string][]).flatMap(([to, from]) => from.split(' ').map((f) => [f, to])));
const DECOR = new Set(['textbox', 'image', 'shape', 'basicShape', 'actionButton', 'pageNavigator', 'bookmarkNavigator', 'visualGroup', '']);
const SPECIAL: Record<string, [Class, string, string]> = {
  map: ['check', 'Map with points', 'Places need a latitude and a longitude'], azureMap: ['check', 'Map with points', 'Places need a latitude and a longitude'],
  filledMap: ['check', 'Map with points', 'Coloured areas need a map file with their borders'], shapeMap: ['check', 'Map with points', 'Coloured areas need a map file with their borders'],
  esriVisual: ['other', 'Map with points', 'A map of another company'],
  scriptVisual: ['other', '', 'Drawn by an R script'], pythonVisual: ['other', '', 'Drawn by a Python script'],
  qnaVisual: ['other', '', 'Questions in words: the assistant beside a report'], aiNarratives: ['other', '', 'Text written by Power BI'], narrativeVisual: ['other', '', 'Text written by Power BI'],
  keyDriversVisual: ['stay', '', 'Power BI works out the key influencers itself'],
  PowerApps_PBI_CV_C29F1DCC_81F5_4973_94AD_0517D44CC06A: ['stay', '', 'People change data in it'], flowVisual: ['stay', '', 'Starts a flow'], rdlVisual: ['stay', '', 'A paginated report'],
};
/** Charts people download for Power BI that Dixi has of its own. */
const TWINS: [RegExp, string][] = [[/sankey/i, 'Flow'], [/histogram/i, 'Histogram'], [/box.?(and.?)?whisker|box.?plot/i, 'Box plot'], [/violin/i, 'Violin plot'], [/bullet/i, 'Target bars'], [/gantt/i, 'Timeline'], [/calendar/i, 'Calendar'], [/radar/i, 'Radar'], [/sunburst/i, 'Sunburst'], [/heat.?map/i, 'Heatmap'], [/mekko|marimekko/i, 'Size and mix'], [/waterfall/i, 'Build-up'], [/dumbbell/i, 'Before and after'], [/tornado/i, 'Two sides']];
const TYPE_NAMES: Record<string, string> = { tableEx: 'Table', pivotTable: 'Matrix', cardVisual: 'Card', multiRowCard: 'Multi-row card', kpi: 'KPI', lineClusteredColumnComboChart: 'Line and clustered column chart', lineStackedColumnComboChart: 'Line and stacked column chart', hundredPercentStackedBarChart: '100% stacked bar chart', hundredPercentStackedColumnChart: '100% stacked column chart', qnaVisual: 'Q&A', keyDriversVisual: 'Key influencers', decompositionTreeVisual: 'Decomposition tree', scriptVisual: 'R visual', pythonVisual: 'Python visual', aiNarratives: 'Smart narrative', esriVisual: 'ArcGIS map', rdlVisual: 'Paginated report', flowVisual: 'Power Automate', advancedSlicerVisual: 'Slicer', PowerApps_PBI_CV_C29F1DCC_81F5_4973_94AD_0517D44CC06A: 'Power Apps' };
const own = <T>(o: Record<string, T>, k: string): T | undefined => (Object.hasOwn(o, k) ? o[k] : undefined);
/** clusteredColumnChart → «Clustered column chart»; the name of a downloaded chart loses its identifier. */
function typeName(t: string) {
  const known = own(TYPE_NAMES, t); if (known) return known;
  const s = t.replace(/(_?[0-9A-F]{8}_?[0-9A-F]{4}_?[0-9A-F]{4}_?[0-9A-F]{4}_?[0-9A-F]{12}|[0-9A-F]{16,}|\d{10,})$/i, '').replace(/^PBI_CV_?/i, '').replace(/By[A-Z]{2,}.*$/, '').replace(/([a-z])([A-Z])/g, (_, a, b) => a + ' ' + b.toLowerCase()).trim();
  return s ? s[0].toUpperCase() + s.slice(1, 60) : 'Downloaded chart';
}

// ── the project → what Dixi keeps ───────────────────────────────────────────────────────────────
const SEP = '\u001f', low = (s: string) => s.toLowerCase();
function build(name: string, model: Model | null, report: Report): Old {
  const m: Model = model || { tables: [], relations: [], roles: [], expressions: [] }, tables = new Map<string, Table>(m.tables.map((t) => [low(t.name), t]));
  for (const x of report.measures) { let t = tables.get(low(x.table)); if (!t) { t = { name: x.table, hidden: false, auto: false, choice: false, refresh: false, columns: [], measures: [], parts: [], levels: {}, group: null }; tables.set(low(x.table), t); } if (!t.measures.some((y) => low(y.name) === low(x.name))) t.measures.push({ name: x.name, dax: x.dax, hidden: false }); }
  // A table of NAMEOF is a field parameter, also where the project does not say so.
  for (const t of tables.values()) if (t.parts[0] && t.parts[0].kind === 'calculated' && /\bNAMEOF\s*\(/i.test(t.parts[0].text)) t.choice = true;
  const ids = new Map<string, string>(), measureHome = new Map<string, string>();                    // lower-case key → id of a formula; name of a measure → its id
  const idOf = (t: string, f: string) => low(t) + SEP + low(f);
  for (const t of tables.values()) { t.measures.forEach((x) => { ids.set(idOf(t.name, x.name), 'f:' + t.name + SEP + x.name); measureHome.set(low(x.name), 'f:' + t.name + SEP + x.name); }); t.columns.filter((c) => c.dax).forEach((c) => ids.set(idOf(t.name, c.name), 'f:' + t.name + SEP + c.name)); }
  const tableId = (t: string) => { const x = tables.get(low(t)); return x && !x.auto ? 't:' + x.name : ''; };
  /** What a field of the model needs: its formula, if it has one, and its table. */
  const fieldUses = (t: string, f: string) => { const x = tables.get(low(t)), c = x && x.columns.find((y) => low(y.name) === low(f)); return [ids.get(idOf(t, f)) || '', x && x.measures.some((y) => low(y.name) === low(f)) ? '' : tableId(t), c && c.sortBy ? ids.get(idOf(t, c.sortBy)) || '' : ''].filter(Boolean); };
  const real = (r: Ref) => { const t = tables.get(low(r.table)); return r.hier && t ? t.levels[r.hier + SEP + r.name] || r.name : r.name; };
  const refUses = (list: Ref[]) => [...new Set(list.flatMap((r) => fieldUses(r.table, real(r))))];
  const label = (list: Ref[]) => [...new Set(list.map((r) => `${r.table}[${real(r)}]`))];
  /** What a formula needs. A name without a table is a measure, or a column of the table the formula stands in. */
  const daxUses = (dax: string, home: string) => { const l = D.look(dax); return { l, uses: [...new Set([...l.names.flatMap(([t, f]) => (t ? fieldUses(t, f) : measureHome.has(low(f)) ? [measureHome.get(low(f))!] : fieldUses(home, f))), ...l.tables.map(tableId)].filter(Boolean))] }; };

  const parts: Part[] = [];
  for (const t of tables.values()) {
    if (t.auto) continue;
    const add = (kind: string, n: string, dax: string) => {
      const id = 'f:' + t.name + SEP + n; if (!dax) { parts.push({ id, kind, name: n, table: t.name, level: 'review', why: ['Its formula is not in the project'] }); return; }
      const { l, uses } = daxUses(dax, t.name); parts.push({ id, kind, name: n, table: t.name, level: l.level, why: l.why, text: dax.slice(0, 20000), uses: uses.filter((u) => u !== id) });
    };
    t.measures.forEach((x) => add('measure', x.name, x.dax));
    t.columns.filter((c) => c.dax).forEach((c) => add('column', c.name, c.dax));
    parts.push(tablePart(t, m, daxUses));
  }
  m.roles.forEach((r) => {
    let level: Class = 'ok'; const why = new Set<string>();
    r.filters.forEach((f) => { const l = D.look(f.dax), who = l.functions.some((x) => /^USER/.test(x)), hard = l.functions.some((x) => !/^(USERPRINCIPALNAME|USERNAME|LOWER|UPPER|TRIM|AND|OR|NOT|IN|TRUE|FALSE)$/.test(x));
      if (hard) { level = 'review'; why.add('The rule looks up who may see what'); } else if (who) { if (level === 'ok') level = 'check'; why.add('The rule depends on who signs in: Dixi needs the same list of people'); } });
    if (r.hides) { level = 'other'; why.add('Hides whole tables or columns'); }
    parts.push({ id: 'r:' + r.name, kind: 'role', name: r.name, level, why: [...why], source: r.filters.map((f) => f.table).join(', '), dixi: 'Data scopes', uses: r.filters.map((f) => tableId(f.table)).filter(Boolean) });
  });
  const pages = report.pages.map((p): OldPage => ({ id: p.id, name: p.name, kind: p.kind, hidden: p.hidden, filters: label(p.filters), uses: refUses(p.uses), charts: p.visuals.filter((v) => !DECOR.has(v.type)).map((v) => {
    const s = own(SPECIAL, v.type), to = own(CHARTS, v.type), choice = v.uses.some((r) => tables.get(low(r.table))?.choice);
    const twin = TWINS.find(([re]) => re.test(v.type));
    const c: [Class, string, string] = s || (to ? ['ok', to, ''] : twin ? ['check', twin[1], 'A downloaded chart; Dixi has one of the same kind'] : ['other', '', 'A downloaded chart: build it from a screenshot']);
    return { type: v.type, name: typeName(v.type), title: v.title, level: choice && c[0] !== 'stay' ? 'other' as const : c[0], why: [c[2], choice ? 'People choose the field or the number in it' : ''].filter(Boolean), dixi: c[1], fields: label(v.uses), uses: refUses(v.uses) };
  }) }));
  const seen = (t: string) => !tables.get(low(t))?.auto;
  return { name, remote: !model, bookmarks: report.bookmarks, filters: label(report.filters), uses: refUses(report.uses), pages, parts,
    links: m.relations.filter((r) => seen(r.from[0]) && seen(r.to[0])).map((r) => ({ from: `${r.from[0]}[${r.from[1]}]`, to: `${r.to[0]}[${r.to[1]}]`, active: r.active, both: r.both, many: r.many })) };
}
function tablePart(t: Table, m: Model, daxUses: (dax: string, home: string) => { l: ReturnType<typeof D.look>; uses: string[] }): Part {
  const base: Part = { id: 't:' + t.name, kind: 'table', name: t.name, level: 'ok', why: [] };
  const up = (l: Class, why: string) => { const r: Class[] = ['ok', 'check', 'review', 'other', 'stay']; if (r.indexOf(l) > r.indexOf(base.level)) base.level = l; if (why && !base.why.includes(why)) base.why.push(why); };
  if (t.group) { base.source = 'Calculation group'; base.text = t.group.map((g) => `${g.name} = ${g.dax}`).join('\n\n').slice(0, 20000); up('review', 'Changes every number it is used with'); return base; }
  if (t.choice) { base.source = 'Field parameter'; up('other', 'People choose the field or the number in it'); return base; }
  const p = t.parts[0]; if (!p) { base.source = t.measures.length && !t.columns.length ? 'Only formulas' : ''; return base; }
  if (p.kind === 'calculated') { const { l, uses } = daxUses(p.text, t.name); base.source = 'Calculated table'; base.text = p.text.slice(0, 20000); base.uses = uses.filter((u) => u !== base.id); up(l.level, ''); l.why.forEach((w) => up('ok', w)); return base; }
  if (p.kind === 'entity' || p.mode === 'directlake') { base.source = 'Microsoft Fabric: ' + p.text; up('other', 'Dixi has no connection of this kind: bring the table into a database it reads'); return base; }
  if (p.kind !== 'm') { base.source = 'SQL'; base.sql = M.safe(p.text); return base; }
  // A query may start from another one of the project: follow it to the system.
  const named = new Map<string, string>([...m.expressions.map((e): [string, string] => [low(e.name), e.text]), ...m.tables.filter((x) => x.parts[0] && x.parts[0].kind === 'm').map((x): [string, string] => [low(x.name), x.parts[0].text])]);
  const seen = new Set([low(t.name)]), texts = [p.text], sources: M.Source[] = [];
  for (let i = 0; i < texts.length && i < 20; i++) {
    const s = M.steps(texts[i]); if (s.source) sources.push(s.source); if (s.level !== 'ok') up(s.level, ''); s.why.forEach((w) => up('ok', w));
    s.from.forEach((n) => { const k = low(n), x = named.get(k); if (x !== undefined && !seen.has(k) && !/\bIsParameterQuery\s*=\s*true/i.test(x)) { seen.add(k); texts.push(x); } });
  }
  const kinds = sources.filter((s, i) => sources.findIndex((y) => y.name === s.name && y.object === s.object) === i);
  base.source = kinds.map((s) => s.name + (s.object ? ': ' + s.object : '')).join(' · ') || 'Not recognised';
  base.sql = sources.map((s) => s.sql).filter(Boolean).map(M.safe).join('\n\n;\n\n') || undefined;
  base.text = texts.map(M.safe).join('\n\n// ── the query it starts from ──\n\n').slice(0, 40000);
  if (!kinds.length) up('review', 'Where its rows come from was not recognised');
  if (kinds.some((s) => s.name === 'File on a computer')) up('check', 'A file on a computer: upload it in Data entry, or put it where Dixi reads it');
  if (kinds.some((s) => s.name === 'Typed into the report')) up('check', 'Rows typed into the report: move them to Data entry');
  if (kinds.some((s) => !s.dixi)) up('other', 'Dixi has no connection of this kind: bring the table into a database it reads');
  if (p.mode === 'directquery' || p.mode === 'dual') up('check', 'Asks the source at every click: a live query in Dixi, or a refresh on a schedule');
  if (t.refresh) up('check', 'Refreshes only the latest days: agree the dates with the AI');
  return base;
}

// ── the answer ──────────────────────────────────────────────────────────────────────────────────
/** A page people do not see is left out at first, unless another page leads to it. */
const skipped = (old: Old) => old.pages.filter((p) => p.hidden && p.kind === 'page').map((p) => p.id);
/** «Sales[Store]» → ['Sales', 'Store'] */
const splitRef = (s: string): [string, string] => { const n = s.indexOf('['); return [s.slice(0, n), s.slice(n + 1, -1)]; };
function judge(old: Old, skip: string[]) {
  const pages = old.pages.filter((p) => !skip.includes(p.id)), byId = new Map(old.parts.map((p) => [p.id, p])), used = new Set<string>();
  // The table a measure is kept in says nothing: many models have a table only for their measures.
  const walk = (id: string) => { if (used.has(id)) return; used.add(id); const p = byId.get(id); if (!p) return; if (p.kind === 'column' && p.table) walk('t:' + p.table); (p.uses || []).forEach(walk); };
  old.uses.forEach(walk); pages.forEach((p) => { p.uses.forEach(walk); p.charts.forEach((c) => c.uses.forEach(walk)); });
  const roles = old.parts.filter((p) => p.kind === 'role'); roles.forEach((r) => walk(r.id));
  // Two tables that are used are joined by their key columns, and a key can be a formula too.
  for (let n = -1; n !== used.size;) { n = used.size; old.links.forEach((l) => { const ends = [l.from, l.to].map(splitRef); if (ends.every(([t]) => used.has('t:' + t))) ends.forEach(([t, c]) => { if (byId.has('f:' + t + SEP + c)) walk('f:' + t + SEP + c); }); }); }
  const parts = old.parts.filter((p) => used.has(p.id)), charts = pages.flatMap((p) => p.charts.map((c) => Object.assign({ page: p.name }, c))), data = charts.filter((c) => c.dixi !== 'Filter');
  const names = new Set(parts.filter((p) => p.kind === 'table').map((p) => p.name)), links = old.links.filter((l) => names.has(splitRef(l.from)[0]) && names.has(splitRef(l.to)[0]));
  const extra: Part[] = [];
  const ways = (k: string, n: number, name: string, why: string, level: Class = 'other') => { if (n) extra.push({ id: 'x:' + k, kind: 'way', name, level, why: [why] }); };
  ways('drill', pages.filter((p) => p.kind === 'drillthrough').length, 'Pages opened from a row of another page', 'In Dixi: a page with a filter, or a report of its own');
  ways('tip', pages.filter((p) => p.kind === 'tooltip').length, 'Pages shown while pointing at a chart', 'In Dixi: the text that appears while pointing, or a small table beside the chart');
  ways('marks', old.bookmarks, 'Bookmarks', 'In Dixi: tabs, or buttons that set the filters');
  ways('both', links.filter((l) => l.both).length, 'Tables that filter each other', 'Filters run in both directions: compare the totals', 'check');
  ways('many', links.filter((l) => l.many).length, 'Tables joined many to many', 'A plain join would count rows twice', 'review');
  ways('off', links.filter((l) => !l.active).length, 'Relationships that are switched off', 'Used only where a formula asks for them', 'check');
  const sections = { charts: charts.map((c) => c.level), formulas: parts.filter((p) => p.kind === 'measure' || p.kind === 'column').map((p) => p.level), tables: parts.filter((p) => p.kind === 'table').map((p) => p.level), rules: roles.map((p) => p.level), ways: extra.map((p) => p.level) };
  const count = (list: Class[]) => { const n: Record<Class, number> = { ok: 0, check: 0, review: 0, other: 0, stay: 0 }; list.forEach((l) => n[l]++); return n; };
  const all = count(Object.values(sections).flat()), stay = data.filter((c) => c.level === 'stay').length;
  const verdict = !charts.length ? 'empty' : stay * 2 >= data.length && stay > 0 ? 'keep' : old.remote ? 'partly' : all.review + all.other + all.stay === 0 ? 'good' : 'changes';
  return { verdict, counts: Object.fromEntries(Object.entries(sections).map(([k, v]) => [k, count(v)])) as Record<keyof typeof sections, Record<Class, number>>, all, charts, parts: parts.concat(extra), links,
    unused: old.parts.filter((p) => !used.has(p.id) && (p.kind === 'measure' || p.kind === 'column' || p.kind === 'table')).map((p) => ({ id: p.id, kind: p.kind, name: p.name, table: p.table })) };
}

export { build, judge, skipped, typeName };
