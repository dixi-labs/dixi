// tmdl.ts — the semantic model of a Power BI project, read into one plain shape. Two ways Power BI Desktop writes it:
//   definition/*.tmdl   text, one file per table (the usual one); the tab at the start of a line says what belongs to what
//   model.bim           the same as one JSON document
// Pure: text in, objects out. What it does not know it leaves out; it never runs or evaluates anything of the project.
// Format: learn.microsoft.com/analysis-services/tmdl/tmdl-overview

import type { Dict } from '../types/core.js';

/** One object of a TMDL file: «measure 'Net sales' = SUM(…)» is { type: 'measure', name: 'Net sales', expr: 'SUM(…)' }. */
interface Node { type: string; name: string; expr: string; props: Dict<string>; kids: Node[] }

export interface Measure { name: string; dax: string; hidden: boolean }
export interface Column { name: string; dax: string; hidden: boolean; sortBy: string }
/** Where the rows of a table come from. kind: m = Power Query, calculated = a DAX table, entity = a lakehouse table (Direct Lake). */
export interface Part { kind: string; mode: string; text: string }
export interface Table { name: string; hidden: boolean; auto: boolean; choice: boolean; refresh: boolean; columns: Column[]; measures: Measure[]; parts: Part[]; levels: Dict<string>; group: { name: string; dax: string }[] | null }
export interface Relation { from: [string, string]; to: [string, string]; active: boolean; both: boolean; many: boolean }
export interface Role { name: string; filters: { table: string; dax: string }[]; hides: boolean }
export interface Model { tables: Table[]; relations: Relation[]; roles: Role[]; expressions: { name: string; text: string }[] }

// ── TMDL as a tree ──────────────────────────────────────────────────────────────────────────────
/** A name at the start of `s`: 'It''s a name' or Name. → [name, what follows] */
function nameAt(s: string): [string, string] {
  const q = /^'((?:[^']|'')*)'/.exec(s); if (q) return [q[1].replace(/''/g, "'"), s.slice(q[0].length).trim()];
  const w = /^[^\s=]+/.exec(s); return w ? [w[0], s.slice(w[0].length).trim()] : ['', s.trim()];
}
/** «Sales.'Order date'» → ['Sales', 'Order date'] */
function pathOf(s: string): [string, string] {
  const [a, rest] = s.startsWith("'") ? nameAt(s) : [s.split('.')[0], s.slice(s.split('.')[0].length)];
  return [a, nameAt(rest.replace(/^\./, ''))[0]];
}
function tree(text: string): Node {
  const lines = text.replace(/^\uFEFF/, '').split(/\r\n|\r|\n/), root: Node = { type: '', name: '', expr: '', props: {}, kids: [] };
  // Desktop writes tabs; people and tools may have turned them into spaces.
  const steps = lines.map((l) => /^( +)\S/.exec(l)).filter(Boolean).map((m) => m![1].length), unit = steps.length ? Math.max(1, Math.min(...steps)) : 4;
  const depth = (l: string) => { const t = /^\t*/.exec(l)![0].length; return t || Math.floor(/^ */.exec(l)![0].length / unit); };
  const blank = (l: string) => !l.trim();
  const open: { n: Node; d: number }[] = [{ n: root, d: -1 }];
  let i = 0;
  /** The lines of an expression that starts after «=»; they are deeper than `d`. */
  const block = (first: string, d: number) => {
    if (first === '```') { const out: string[] = []; while (i < lines.length && lines[i].trim() !== '```') out.push(lines[i++]); i++; return shift(out); }
    const out: string[] = [];
    while (i < lines.length) {
      if (blank(lines[i])) { let k = i; while (k < lines.length && blank(lines[k])) k++; if (k >= lines.length || depth(lines[k]) <= d) break; while (i < k) { out.push(''); i++; } continue; }
      if (depth(lines[i]) <= d) break;
      out.push(lines[i++]);
    }
    return [first, shift(out)].filter(Boolean).join('\n');
  };
  while (i < lines.length) {
    const line = lines[i++], s = line.trim(); if (!s || s.startsWith('///')) continue;
    const d = depth(line); while (open[open.length - 1].d >= d) open.pop();
    const up = open[open.length - 1].n;
    const prop = /^([A-Za-z]\w*)\s*:\s*(.*)$/.exec(s); if (prop) { up.props[prop[1].toLowerCase()] = prop[2]; continue; }
    const word = /^([A-Za-z]\w*)\s*(.*)$/.exec(s); if (!word) continue;
    const type = word[1].toLowerCase(), rest = word[2];
    if (type === 'ref') continue;                                                            // only the order of the files
    if (rest.startsWith('=')) { up.props[type] = block(rest.slice(1).trim(), d); continue; }  // «source =», «expression =»
    if (!rest) {                                                                              // «isHidden», or a part without a name: «calculationGroup»
      let k = i; while (k < lines.length && blank(lines[k])) k++;
      if (k >= lines.length || depth(lines[k]) <= d) { up.props[type] = 'true'; continue; }
    }
    const [name, after] = nameAt(rest), n: Node = { type, name, expr: '', props: {}, kids: [] };
    if (after.startsWith('=')) n.expr = block(after.slice(1).trim(), d + 1);                 // one deeper are its properties, two deeper its text
    up.kids.push(n); open.push({ n, d });
  }
  return root;
}
/** Lines moved left by what they all have in common. */
function shift(lines: string[]) {
  const pad = lines.filter((l) => l.trim()).map((l) => /^\s*/.exec(l)![0].length), cut = pad.length ? Math.min(...pad) : 0;
  return lines.map((l) => l.slice(cut).trimEnd()).join('\n').trim();
}

// ── both forms → Model ──────────────────────────────────────────────────────────────────────────
const yes = (v: unknown) => v === true || /^true$/i.test(String(v || ''));
/** The calendars Power BI makes by itself for every date column. */
const AUTO = /^(LocalDateTable|DateTableTemplate)_[0-9a-f-]{8,}$/i;
const table = (name: string): Table => ({ name, hidden: false, auto: AUTO.test(name), choice: false, refresh: false, columns: [], measures: [], parts: [], levels: {}, group: null });

function fromTmdl(files: string[]): Model {
  const m: Model = { tables: [], relations: [], roles: [], expressions: [] };
  for (const f of files) for (const n of tree(f).kids) {
    if (n.type === 'table') {
      let t = m.tables.find((x) => x.name === n.name); if (!t) m.tables.push(t = table(n.name));      // a table may be written in parts
      if (yes(n.props.ishidden)) t.hidden = true;
      for (const k of n.kids) {
        if (k.type === 'measure') t.measures.push({ name: k.name, dax: k.expr || k.props.expression || '', hidden: yes(k.props.ishidden) });
        else if (k.type === 'column') {
          t.columns.push({ name: k.name, dax: k.expr || k.props.expression || '', hidden: yes(k.props.ishidden), sortBy: k.props.sortbycolumn ? nameAt(k.props.sortbycolumn)[0] : '' });
          if (k.kids.some((e) => e.type === 'extendedproperty' && e.name === 'ParameterMetadata')) t.choice = true;
        } else if (k.type === 'partition') {
          const src = k.kids.find((x) => x.type === 'source'), kind = k.expr.toLowerCase();
          t.parts.push({ kind, mode: (k.props.mode || 'import').toLowerCase(), text: k.props.source || (src ? src.props.entityname || src.props.expression || '' : '') });
        } else if (k.type === 'hierarchy') k.kids.filter((x) => x.type === 'level').forEach((l) => { t.levels[k.name + '\u001f' + l.name] = nameAt(l.props.column || l.name)[0]; });
        else if (k.type === 'calculationgroup') t.group = k.kids.filter((x) => x.type === 'calculationitem').map((x) => ({ name: x.name, dax: x.expr }));
        else if (k.type === 'refreshpolicy') t.refresh = true;
      }
    } else if (n.type === 'relationship') {
      const p = n.props; if (!p.fromcolumn || !p.tocolumn) continue;
      m.relations.push({ from: pathOf(p.fromcolumn), to: pathOf(p.tocolumn), active: !/^false$/i.test(p.isactive || ''), both: /^both/i.test(p.crossfilteringbehavior || ''), many: /^many$/i.test(p.tocardinality || '') });
    } else if (n.type === 'role') {
      const perms = n.kids.filter((k) => k.type === 'tablepermission');
      m.roles.push({ name: n.name, filters: perms.filter((k) => k.expr).map((k) => ({ table: k.name, dax: k.expr })), hides: perms.some((k) => /^none$/i.test(k.props.metadatapermission || '') || k.kids.some((c) => c.type === 'columnpermission')) });
    } else if (n.type === 'expression') m.expressions.push({ name: n.name, text: n.expr });
  }
  return m;
}

const text = (v: unknown) => (Array.isArray(v) ? v.join('\n') : String(v == null ? '' : v)).trim();
const arr = (v: unknown): Dict[] => (Array.isArray(v) ? v.filter((x) => x && typeof x === 'object') : []);
function fromBim(json: Dict): Model {
  const b: Dict = json && json.model ? json.model : {};
  return {
    tables: arr(b.tables).map((t) => Object.assign(table(String(t.name || '')), {
      hidden: yes(t.isHidden), refresh: !!t.refreshPolicy,
      choice: arr(t.columns).some((c) => arr(c.extendedProperties).some((e) => e.name === 'ParameterMetadata')),
      columns: arr(t.columns).filter((c) => c.type !== 'rowNumber').map((c) => ({ name: String(c.name || ''), dax: c.type === 'calculated' ? text(c.expression) : '', hidden: yes(c.isHidden), sortBy: String(c.sortByColumn || '') })),
      measures: arr(t.measures).map((x) => ({ name: String(x.name || ''), dax: text(x.expression), hidden: yes(x.isHidden) })),
      parts: arr(t.partitions).map((p) => { const s: Dict = p.source || {}; return { kind: String(s.type || 'm').toLowerCase(), mode: String(p.mode || b.defaultMode || 'import').toLowerCase(), text: text(s.expression || s.query || s.entityName) }; }),
      levels: Object.fromEntries(arr(t.hierarchies).flatMap((h) => arr(h.levels).map((l) => [h.name + '\u001f' + l.name, String(l.column || l.name)]))),
      group: t.calculationGroup ? arr(t.calculationGroup.calculationItems).map((c) => ({ name: String(c.name || ''), dax: text(c.expression) })) : null,
    })),
    relations: arr(b.relationships).filter((r) => r.fromTable && r.toTable).map((r) => ({ from: [String(r.fromTable), String(r.fromColumn)], to: [String(r.toTable), String(r.toColumn)], active: r.isActive !== false, both: /^both/i.test(r.crossFilteringBehavior || ''), many: /^many$/i.test(r.toCardinality || '') })),
    roles: arr(b.roles).map((r) => ({ name: String(r.name || ''), filters: arr(r.tablePermissions).filter((p) => text(p.filterExpression)).map((p) => ({ table: String(p.name), dax: text(p.filterExpression) })), hides: arr(r.tablePermissions).some((p) => /^none$/i.test(p.metadataPermission || '') || arr(p.columnPermissions).length > 0) })),
    expressions: arr(b.expressions).map((e) => ({ name: String(e.name || ''), text: text(e.expression) })),
  };
}

export { tree, fromTmdl, fromBim };
