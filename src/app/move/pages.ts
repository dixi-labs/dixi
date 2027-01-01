// pages.ts — the pages of a Power BI report and what each chart on them uses. Two ways Power BI Desktop writes them:
//   definition/pages/<page>/…   one JSON file per page and per chart (PBIR)
//   report.json                 everything in one document, with more JSON inside its texts
// Pure. Values people filtered by («Customer is …») are never taken over: only which field a filter is on, and whether it is set.

import type { Dict } from '../types/core.js';

/** A field of the model a chart, a filter or a page refers to. A level of a hierarchy is `hier` + `name`. */
export interface Ref { table: string; name: string; hier?: string }
export interface Visual { id: string; type: string; title: string; uses: Ref[] }
/** kind: page · drillthrough (opened from another page) · tooltip (shown while pointing) */
export interface Page { id: string; name: string; kind: string; hidden: boolean; visuals: Visual[]; uses: Ref[]; filters: Ref[] }
export interface Report { pages: Page[]; uses: Ref[]; filters: Ref[]; bookmarks: number; measures: { table: string; name: string; dax: string }[] }

const arr = (v: unknown): any[] => (Array.isArray(v) ? v : []);
const same = (r: Ref) => [r.table, r.hier || '', r.name].join('\u001f').toLowerCase();
const once = (list: Ref[]) => { const seen = new Set<string>(); return list.filter((r) => { const k = same(r); if (seen.has(k)) return false; seen.add(k); return true; }); };

/** Every field named anywhere inside `x`: in a role of the chart, its sorting, its conditional colours, its filters. */
function refs(x: any, out: Ref[] = [], names: Dict<string> = {}, depth = 0): Ref[] {
  if (!x || typeof x !== 'object' || depth > 60) return out;
  if (Array.isArray(x)) { x.forEach((v) => refs(v, out, names, depth + 1)); return out; }
  // «From» gives each table of a query a short name; the expressions next to it use that one.
  if (Array.isArray(x.From)) { names = Object.assign({}, names); x.From.forEach((f: Dict) => { if (f && f.Name && f.Entity) names[f.Name] = f.Entity; }); }
  const tableOf = (e: any): string => { const s = e && e.SourceRef; return s ? String(s.Entity || names[s.Source] || '') : ''; };
  for (const k of ['Measure', 'Column']) { const m = x[k]; if (m && m.Property && m.Expression) { const t = tableOf(m.Expression); if (t) out.push({ table: t, name: String(m.Property) }); } }
  const h = x.HierarchyLevel, in_ = h && h.Expression && h.Expression.Hierarchy;
  if (in_ && in_.Expression) {
    const auto = in_.Expression.PropertyVariationSource;                                     // the calendar Power BI adds to a date column: the field is that column
    if (auto) { const t = tableOf(auto.Expression); if (t) out.push({ table: t, name: String(auto.Property || '') }); }
    else { const t = tableOf(in_.Expression); if (t) out.push({ table: t, name: String(h.Level || ''), hier: String(in_.Hierarchy || '') }); }
  }
  for (const k of Object.keys(x)) refs(x[k], out, names, depth + 1);
  return out;
}
/** Filters that are set to something. An empty one on the filter pane changes nothing. */
const set = (filters: any) => once(arr(filters).filter((f) => f && f.filter).flatMap((f) => { const r = refs(f.field || f.expression); return r.length ? r : refs(f.filter); }));
const literal = (v: any) => { const m = /^'([\s\S]*)'$/.exec(String(v && v.expr && v.expr.Literal ? v.expr.Literal.Value : '')); return m ? m[1].replace(/''/g, "'").trim().slice(0, 120) : ''; };
const titleOf = (o: any) => { const t = arr(o && o.title)[0]; return t && t.properties ? (/^false$/i.test(String(t.properties.show && t.properties.show.expr && t.properties.show.expr.Literal ? t.properties.show.expr.Literal.Value : '')) ? '' : literal(t.properties.text)) : ''; };

function measuresOf(list: any) { return arr(list).flatMap((e) => arr(e && e.measures).map((m) => ({ table: String(e.name || ''), name: String((m && m.name) || ''), dax: String((m && m.expression) || '') }))).filter((m) => m.name); }

/** PBIR: `files` are the parsed JSON files below definition/, by their path. */
function fromFolder(files: Dict): Report {
  const order = arr((files['pages/pages.json'] || {} as Dict).pageOrder), pages: Page[] = [];
  for (const [p, j] of Object.entries(files)) {
    const at = /^pages\/([^/]+)\/page\.json$/.exec(p); if (!at || !j) continue;
    const dir = `pages/${at[1]}/visuals/`, kind = String((j.pageBinding && j.pageBinding.type) || j.type || '').toLowerCase();
    const visuals = Object.entries(files).filter(([f, v]) => f.startsWith(dir) && f.endsWith('/visual.json') && v && v.visual).map(([f, v]) => ({ id: String(v.name || f.slice(dir.length).split('/')[0]), type: String(v.visual.visualType || ''), title: titleOf(v.visual.visualContainerObjects) || titleOf(v.visual.objects), uses: once(refs({ v: v.visual, f: arr(v.filterConfig && v.filterConfig.filters).filter((x) => x && x.filter) })) }));
    pages.push({ id: String(j.name || at[1]), name: String(j.displayName || at[1]), kind: /drill/.test(kind) ? 'drillthrough' : /tooltip/.test(kind) ? 'tooltip' : 'page', hidden: /hidden/i.test(String(j.visibility || '')), visuals, uses: once(refs(j)), filters: set(j.filterConfig && j.filterConfig.filters) });
  }
  const place = (id: string) => { const n = order.indexOf(id); return n < 0 ? 1e6 : n; };
  pages.sort((a, b) => place(a.id) - place(b.id));
  const top = files['report.json'] || {} as Dict, filters = set(top.filterConfig && top.filterConfig.filters);
  return { pages, uses: filters, filters, bookmarks: Object.keys(files).filter((p) => /^bookmarks\/.+\.bookmark\.json$/.test(p)).length, measures: measuresOf((files['reportExtensions.json'] || {} as Dict).entities) };
}

const inner = (v: any): any => { if (typeof v !== 'string') return v || {}; try { return JSON.parse(v) || {}; } catch { return {}; } };
/** report.json of the older form: «config» and «filters» are texts that hold JSON again. */
function fromOne(j: Dict): Report {
  const top = inner(j.config), filters = set(inner(j.filters));
  const pages = arr(j.sections).map((s, n): Page => {
    const c = inner(s.config), f = inner(s.filters), type = Number(c.type !== undefined ? c.type : s.type), drill = type === 2 || arr(f).some((x) => x && (x.howCreated === 5 || x.howCreated === 'Drillthrough'));
    const visuals = arr(s.visualContainers).map((v, k): Visual | null => { const one = inner(v && v.config), sv = one.singleVisual; if (!sv) return null;
      return { id: String(one.name || k), type: String(sv.visualType || ''), title: titleOf(sv.vcObjects) || titleOf(sv.objects), uses: once(refs({ v: sv, f: arr(inner(v.filters)).filter((x) => x && x.filter) })) }; }).filter((v) => v !== null);
    return { id: String(s.name || n), name: String(s.displayName || s.name || 'Page ' + (n + 1)), kind: type === 1 ? 'tooltip' : drill ? 'drillthrough' : 'page', hidden: Number(c.visibility !== undefined ? c.visibility : s.visibility) === 1, visuals, uses: once(refs(f)), filters: set(f) };
  });
  const marks = (list: any): number => arr(list).reduce((n, b) => n + (b && Array.isArray(b.children) ? marks(b.children) : 1), 0);
  return { pages, uses: filters, filters, bookmarks: marks(top.bookmarks), measures: arr(top.modelExtensions).flatMap((e) => measuresOf(e && e.entities)) };
}

export { refs, fromFolder, fromOne };
