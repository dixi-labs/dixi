// query/facts.ts — a model with several fact tables: sales and targets, sales and stock, side by side.
//
// THE rule: facts are never joined row by row. A store with 30 sales rows and one target would count the target 30 times.
// Each table is totalled on its own to the asked dimensions; the answers are then joined on those, here, so that a store with
// a target and no sales appears, and a side without rows is empty and not 0 (a COUNT there is 0: no rows is what it counts).
//
//   model.facts = [{ alias, label, source: { kind, schema, table | sql }, map: [{ col, src, level? }], checked }]
//     map     col = a field of the model (main table or dimension table), src = the column of this table that holds the same thing;
//             level = one value per month, quarter… when the table is not kept by day
//   model.factDates = { levels: { date column of the main table: 'month' … } }: the main table can be the one kept by month
//   its own columns stand in model.columns with { fact: true, t: alias, src }, named «alias__src»; a matched one stays hidden,
//   because the shared field stands for it (so row-level security has one column to look at, not two).
//
// How: tableOf() writes the model once per table, as an ordinary model of ONE fact table with the fields that table can answer,
// and query/sql.js compiles it like any other: quoting, dates, dimension tables and row-level security are the ones of every model.
// A formula is cut at its totals: each reads one table; what stands between them (a ratio, an IF) is worked out on the joined line.
// What cannot be right is refused in words: a field a table does not have, a day of a table kept by month, a total over two tables.

import type { Dict, Fn } from '../types/core.js';
import E = require('./engine.js');
import Q = require('./sql.js');

const MAX_FACTS = 3, CAP = 20000;              // further tables of a model; lines one table may give before they are joined
const has = (m: any) => Array.isArray(m.facts) && m.facts.length > 0;
/** Date levels a table kept at a level can answer. Weeks fit into nothing: a week belongs to two months. */
const FITS: Dict = { year: ['year'], quarter: ['quarter', 'year'], month: ['month', 'quarter', 'year', 'moy'], week: ['week'], day: E.LEVELS.concat(E.PARTS) };
const PARTS_OF: Dict = { YEAR: 'year', QUARTER: 'quarter', MONTH: 'moy' };
const listed = (ls: any[]) => ls.map((l: string | number) => (E.LEVEL_NAME as Dict)[l]).join(' or ');
const next = (d: string | null, n: number) => E.shiftLevel(d, 'day', n);

// ── one table of a model, as a model of its own ─────────────────────────────────────────────────────
/** The model without its further tables. */
function mainOf(m: Dict) { return has(m) ? Object.assign({}, m, { facts: undefined, columns: m.columns.filter((c: Dict) => !c.fact) }) : m; }
/** → { alias, label, model, level(field name) → 'day' | 'month'…, limited (its rows can be limited by the row-level security column),
 *      daily (main table: fields that are looked up by a day it does not have) } */
function tableOf(m: Dict, alias: any) {
  if (!alias) {
    const lv = (has(m) && m.factDates && m.factDates.levels) || {}, keys = new Map<string, any>((m.joins || []).map((j: Dict) => [j.alias, (j.on || []).map((p: Dict) => lv[p.fact]).find(Boolean)]));
    const of = (c: Dict) => (c && (lv[c.name] || (c.t && !c.fact && keys.get(c.t)))) || 'day';
    return { alias: '', label: m.factLabel || m.name, model: mainOf(m), level: (n: any) => of(m.columns.find((c: Dict) => c.name === n)), limited: true,
      daily: new Map<string, any>(m.columns.filter((c: Dict) => c.type !== 'date' && !c.fact && of(c) !== 'day').map((c: Dict) => [c.name, of(c)])) };
  }
  const f = m.facts.find((x: Dict) => x.alias === alias); if (!f) throw new Error('A table of this view is no longer in the model.');
  const at = new Map<string, any>((f.map || []).map((p: Dict) => [p.col, p])), byDay = (p: any) => !p.level || p.level === 'day';
  const own = m.columns.filter((c: Dict) => c.fact && c.t === alias);
  // A dimension table is reached through its key. Not through a month: its other columns (weekday, holiday) are about one day.
  const joins = (m.joins || []).filter((j: Dict) => (j.on || []).every((p: Dict) => at.has(p.fact) && byDay(at.get(p.fact))))
    .map((j: Dict) => Object.assign({}, j, { on: j.on.map((p: Dict) => ({ fact: at.get(p.fact).src, dim: p.dim })) }));
  const columns = own.map((c: any) => Object.assign({}, c, { t: undefined, fact: undefined }));
  for (const c of m.columns) {
    if (c.fact) continue;
    const p = at.get(c.name), mine = p && own.find((x: Dict) => x.src === p.src);
    if (p) columns.push(Object.assign({}, c, { t: undefined, src: p.src, time: !!(mine && mine.time), utc: !!(mine && mine.utc) }));
    else if (c.t && joins.some((j: Dict) => j.alias === c.t)) columns.push(c);
  }
  const rc = (m.rls || {} as Dict).column;
  return { alias, label: f.label, model: Object.assign({}, m, { source: Object.assign({ conn: m.source.conn }, f.source), facts: undefined, joins, columns }),
    level: (n: any) => (at.get(n) || {} as Dict).level || 'day', limited: !rc || (columns.some((c: Dict) => c.name === rc) && byDay(at.get(rc) || {})) };
}
const tables = (m: Dict) => [''].concat((m.facts || []).map((f: Dict) => f.alias)).map((a) => tableOf(m, a));

// ── can this table answer it? ───────────────────────────────────────────────────────────────────────
const columnsOf = (n: any) => E.columnsOf(n).filter(Boolean);                     // COUNT of rows names none
const colsIn = (c: Dict) => (c.row ? columnsOf(c.row) : [c.name]);
const labelOf = (m: Dict, n: any) => { const c = m.columns.find((x: Dict) => x.name === n); return c ? c.label || c.name : n; };
const lacks = (T: Dict, what: any) => new Error(`"${T.label}" has no field "${what}". Remove "${what}" from the view, or remove the measures of "${T.label}".`);
const coarse = (T: Dict, what: any, lv: string | number) => new Error(`"${T.label}" has one value per ${lv}. Use ${listed(FITS[lv].filter((l: string) => l !== 'moy'))} for "${what}", or remove the measures of "${T.label}".`);
/** The table has the field, and not only for the first day of its month (the weekday of a target dated the 1st says nothing). */
function hasField(m: any, T: Dict, n: any) {
  if (!T.model.columns.some((x: Dict) => x.name === n)) throw lacks(T, labelOf(m, n));
  if (T.daily && T.daily.has(n)) throw new Error(`"${T.label}" has one value per ${T.daily.get(n)}, and "${labelOf(m, n)}" is looked up by day. Remove "${labelOf(m, n)}" from the view, or remove the measures of "${T.label}".`);
}
/** A field used at a level (none = the day itself), or a formula per row: throws when the table cannot answer it. */
function fits(m: any, T: any, c: Dict, level: any) {
  for (const n of colsIn(c)) hasField(m, T, n);
  if (!c.row) return c.type === 'date' ? dateFits(m, T, c.name, level || 'day') : undefined;
  rowFits(m, T, c.row);
}
function dateFits(m: any, T: Dict, name: any, level: string) {
  const lv = T.level(name), c = T.model.columns.find((x: Dict) => x.name === name);
  if (!FITS[lv].includes(level)) throw coarse(T, labelOf(m, name), lv);
  if (level === 'hour' && T.alias && !c.time) throw new Error(`"${T.label}" has no time of day for "${labelOf(m, name)}".`);
}
/** Dates inside a formula: a month can be asked for its MONTH or YEAR, not for its day. */
function rowFits(m: any, T: any, n: Dict, fn?: string | undefined) {
  if (n.t === 'calc') return rowFits(m, T, n.ast, fn);
  if (n.t === 'col') { if (n.type === 'date' && fn !== 'ISNULL') dateFits(m, T, n.col, PARTS_OF[fn!] || (fn === 'HOUR' ? 'hour' : 'day')); return; }
  E.kids(n as any).forEach((x: any) => rowFits(m, T, x, n.t === 'call' ? n.fn : ''));
}
/** A filter, for one table → { filters, note }. A table kept by month takes whole months: a window that starts or ends inside one
 *  would count a target for days it was not asked for. Only the period that is still running counts in full, and it is said so. */
function filterFor(m: any, T: any, f: Dict, c: Dict, today: any): Dict {
  const lv = c.row || c.type !== 'date' ? 'day' : T.level(c.name), same = { filters: [f] };
  if (f.op === 'isnull' || f.op === 'notnull') { fits(m, T, c, lv === 'day' ? '' : lv); return same; }
  if (lv === 'day') { fits(m, T, c, f.level); return same; }
  if (f.level && f.level !== 'day' && f.op !== 'rel' && f.op !== 'span') { dateFits(m, T, c.name, f.level); return same; }
  const day = (v: string | null | undefined) => { const d = E.isoDay(v); if (!d && v !== undefined && v !== null && v !== '') throw new Error('Invalid date.'); return d; };
  let from, to;                                    // from ≤ day < to
  if (f.op === 'rel') [from, to] = E.relRange(f.rel, today);
  else if (f.op === 'span') { from = day(f.from); to = day(f.to); }
  else if (f.op === 'gte') from = day(f.value);
  else if (f.op === 'lte') { const d = day(f.value); to = d && next(d, 1); }
  else throw coarse(T, labelOf(m, c.name), lv);
  const tomorrow = next(E.isoDay(today || new Date()), 1), whole = (d: string | null | undefined) => !d || E.levelOf(d, lv) === d, out: any[] = [];
  if (!whole(from) || !(whole(to) || to === tomorrow)) throw new Error(`"${T.label}" has one value per ${lv}, and the filter on "${labelOf(m, c.name)}" starts or ends inside a ${lv}. Filter on whole periods, e.g. ${lv === 'week' ? 'by Week' : lv === 'month' ? 'Last 3 months' : 'by ' + (E.LEVEL_NAME as Dict)[lv]}, or remove the measures of "${T.label}".`);
  if (from) out.push({ col: f.col, level: lv, op: 'gte', value: from });
  if (to) out.push({ col: f.col, level: lv, op: 'lte', value: E.levelOf(next(to, -1), lv) });
  return { filters: out, note: to && !whole(to) ? `"${T.label}" has one value per ${lv}: ${E.levelLabel(E.levelOf(next(to, -1), lv), lv)} counts in full.` : '' };
}

// ── reading a question ──────────────────────────────────────────────────────────────────────────────
/** Every total in a formula. */
function totals(n: Dict, out: any[]) { if (n.t === 'agg') out.push(n); else E.kids(n as any).forEach((x: any) => totals(x, out)); return out; }
const ownersOf = (m: Dict, names: any[]) => [...new Set(names.map((n: any) => m.columns.find((c: Dict) => c.name === n && c.fact)).filter(Boolean).map((c: Dict) => c.t))];
/** The table a total reads: the one whose own fields are in it; null when it only uses shared ones. */
function ownerOf(m: any, n: Dict) {
  const own = ownersOf(m, columnsOf(n)); if (n.fact !== undefined) own.push(n.fact);
  if (new Set(own).size > 1) throw new Error(`One total can read one table only, and ${n.fn.toUpperCase()}(…) uses fields of ${own.map((a) => `"${tableOf(m, a).label}"`).join(' and ')}. Total each table first, e.g. SUM(…) / SUM(…).`);
  return own.length ? own[0] : null;
}
/** A total on a table: its fields are there, and its dates are not finer than the table. */
function totalFits(m: any, T: any, n: Dict) {
  for (const c of columnsOf(n)) hasField(m, T, c);
  if (n.each) { n.each.by.forEach((b: any) => rowFits(m, T, b)); totals(n.each.a, []).forEach((x: any) => totalFits(m, T, x)); }
  else if (n.row) rowFits(m, T, n.row);
  else if (n.col && !['min', 'max'].includes(n.fn)) { const c = T.model.columns.find((x: Dict) => x.name === n.col); if (c.type === 'date' && T.level(n.col) !== 'day') throw coarse(T, labelOf(m, n.col), T.level(n.col)); }
}
/** → { dims: [{ d, c }], filters: [{ f, c }], measures: [{ ast, totals: [{ n, a }] } | null], home, use: [aliases], notes } */
function read(m: Dict, spec: Dict): Dict {
  const cols = Q.modelCols(m), res = Q.resolver(m, (Array.isArray(spec.calcs) ? spec.calcs : []).slice(0, 50));
  const field = (n: any) => { const c = Q.fieldOf(cols, res, n); if (!c) throw new Error(`No field "${String(n).slice(0, 60)}" in this model.`); return c; };
  const dims = (Array.isArray(spec.dims) ? spec.dims : []).map((d: Dict) => ({ d, c: field(d.col) })), filters = (Array.isArray(spec.filters) ? spec.filters.slice(0, 40) : []).map((f: Dict) => ({ f, c: field(f.col) }));
  for (const { d, c } of dims.concat(filters.map((x: Dict) => ({ d: x.f, c: x.c })))) if (d.level && c.type !== 'date') throw new Error(`"${c.label || c.name}" is not a date.`); else if (d.level && !E.LEVELS.concat(E.PARTS).includes(d.level)) throw new Error('Unknown date level.');
  // Fields that only one further table has make the question about that table; otherwise what no table claims is the main table's.
  const own = ownersOf(m, (dims as Dict[]).concat(filters).flatMap((x: Dict) => colsIn(x.c)));
  if (own.length > 1) throw new Error(`This view uses fields of ${own.map((a) => `"${tableOf(m, a).label}"`).join(' and ')} to group or filter. A field of one table cannot split another. Keep the fields of one of them.`);
  const home = own[0] || '', homeHas = new Set<any>(tableOf(m, home).model.columns.map((c: Dict) => c.name));
  const notes: string[] = [], measures = (Array.isArray(spec.measures) ? spec.measures : []).map((x: Dict) => {
    if (x.skip) return null;
    const ast: any = Q.measureAst(m, spec.calcs, x), n = ast.t === 'agg' && x.fact !== undefined && x.expr === undefined && x.calc === undefined ? Object.assign({ fact: String(x.fact) }, ast) : ast;
    if (E.info(ast).level === 'row') throw new Error(`${x.calc !== undefined ? `"${String(x.calc).slice(0, 60)}"` : 'This formula'} is calculated for each row. Use it as a field, or aggregate it, e.g. SUM.`);
    const c = n.t === 'agg' && n.col && m.columns.find((y: Dict) => y.name === n.col);
    if (c && E.ofNumbers(n.fn) && c.type !== 'number') throw new Error(`"${c.label || c.name}" is not a number field. Use Count or Count distinct.`);
    const all = totals(n, []).map((y: any) => { const a = ownerOf(m, y); return { n: y, a: a !== null ? a : columnsOf(y).every((n1: any) => homeHas.has(n1)) ? home : '' }; });
    // «Target per store» counts the stores of one table: those with a target and no sales are not in it, and nobody would see that.
    const inBoth = (y: Dict, z: Dict) => z.a !== y.a && y.n.fact === undefined && ownerOf(m, y.n) === null && columnsOf(y.n).every((n1: any) => tableOf(m, z.a).model.columns.some((c1: Dict) => c1.name === n1));
    for (const y of all) if (all.some((z: any) => inBoth(y, z))) notes.push(`${y.n.fn.toUpperCase()}(${y.n.col ? `[${labelOf(m, y.n.col)}]` : '…'}) is calculated from "${tableOf(m, y.a).label}" only.`);
    return { ast: n, totals: all };
  });
  const use = [...new Set(measures.flatMap((x: Dict | null) => (x ? x.totals.map((y: Dict) => y.a) : []) as any[]))];
  return { dims, filters, measures, home, use: use.length ? use : [home], notes };
}
/** Throws in words when a table of the question cannot answer it. → [{ T, filters, note }] */
function check(m: any, spec: any, today: any): Dict {
  const R = read(m, spec);
  Q.needsDate(m, R.filters.map((x: Dict) => x.f), Q.modelCols(m));
  R.parts = R.use.map((a: any) => {
    const T = tableOf(m, a), notes: any[] = [], filters: any[] = [];
    R.dims.forEach(({ d, c }: Dict) => fits(m, T, c, d.level));
    R.measures.forEach((x: Dict) => x && x.totals.forEach((y: Dict) => { if (y.a === a) totalFits(m, T, y.n); }));
    R.filters.forEach(({ f, c }: any, i: any) => { const r = filterFor(m, T, f, c, today); r.filters.forEach((g: any) => filters.push({ g, c, i })); if (r.note) notes.push(r.note); });
    return { T, filters, notes };
  });
  return R;
}

// ── asking ──────────────────────────────────────────────────────────────────────────────────────────
/** One name per value, whatever the source returns it as: a date as its period, a number as a number. */
function norm(v: any, type: string, level?: any) {
  if (v === null || v === undefined) return null;
  if (level) return E.levelOf(v, level);
  if (type === 'number') { const s = String(v).trim(); return /^-?\d{16,}$/.test(s) ? s : isFinite(Number(s)) ? Number(s) : s; }          // a long ID does not fit into a number
  if (type === 'boolean') return v === true || v === 1 || /^(true|t|1)$/i.test(String(v));
  return String(v);
}
/** Sources that ignore upper / lower case and trailing spaces when they group: so does joining their answers. */
const FOLDS = new Set(['mysql', 'sqlserver']), fold = (v: string) => (typeof v === 'string' ? v.toLowerCase().replace(/ +$/, '') : v);
const hidden = (T: any, opts: Dict) => opts.scope !== null && opts.scope !== undefined && !T.limited;
const hiddenNote = (T: any) => `"${T.label}" is not limited by the row-level security of this model. Its figures are not shown to you.`;

/** The questions of a view, one per table, and how to join their answers.
 *  → { asks: [{ alias, sql, max } | null (this person may not see the table)], notes, finish(rows of each) → { rows, truncated } } */
function plan(t: string, k: any, m: any, spec: Dict, opts: Dict): Dict {
  opts = opts || {};
  const R = check(m, spec, opts.today), notes = [...new Set<any>(R.parts.flatMap((p: Dict) => (hidden(p.T, opts) ? [hiddenNote(p.T)] : p.notes)).concat(R.notes))], nd = R.dims.length;
  if (!R.measures.length && !nd) throw new Error('Add at least one field.');
  if (R.parts.length === 1 && !R.measures.some((x: any) => !x)) {
    // One table: the whole question goes to the source, as in a model with one fact table (order, limit and conditions there).
    const p = R.parts[0], no = hidden(p.T, opts), c = no ? null : Q.compileView(t, k, p.T.model, Object.assign({}, spec, { filters: p.filters.map((x: Dict) => x.g) }), opts);
    return { asks: [no ? null : { alias: p.T.alias, sql: c!.sql, max: c!.max }], notes, finish: (sets: any[]) => sets[0] || { rows: nd ? [] : [R.measures.map(() => null)], truncated: false } };
  }
  if (nd > 8) throw new Error(`A view can group by at most 8 fields. This one uses ${nd}.`);
  if (R.measures.length > 40) throw new Error(`A view can calculate at most 40 measures. This one uses ${R.measures.length}.`);
  const dims = R.dims.map(({ d, c }: Dict) => ({ c, level: d.level || (c.type === 'date' ? 'day' : ''), type: c.row ? E.info(c.row).type === 'boolean' ? 'string' : E.info(c.row).type : c.type }));
  const at = new Map(), parts = R.parts.map((p: Dict) => {
    const calcs: any[] = [], own = (c: Dict, name: string) => { if (!c.row) return c.name; calcs.push({ name, expr: E.unparse(c.row) }); return name; };
    const sub = { dims: dims.map((d: Dict, i: string) => ({ col: own(d.c, 'dixi d' + i), level: d.level || undefined })), filters: p.filters.map(({ g, c }: any, i: string) => Object.assign({}, g, { col: own(c, 'dixi f' + i) })), measures: [] as any[], calcs };
    R.measures.forEach((x: Dict) => x && x.totals.forEach((y: Dict) => {
      if (y.a !== p.T.alias) return;
      const n = y.n, key = JSON.stringify([y.a, n.fn, n.row || n.each ? E.unparse(n) : n.col || '']);
      if (!at.has(key)) { at.set(key, { a: y.a, i: sub.measures.length, count: /^count/.test(n.fn) }); sub.measures.push(n.row || n.each ? { expr: E.unparse(n) } : n.col ? { col: n.col, fn: n.fn } : { fn: 'count' }); }
      n.at = at.get(key);
    }));
    if (hidden(p.T, opts)) return { T: p.T, ask: null };
    // Names only: a label of one field may be the column name of another.
    const model = Object.assign({}, p.T.model, { calcs: [] as any[], columns: p.T.model.columns.map((c: any) => Object.assign({}, c, { label: undefined })) });
    const c = Q.compileView(t, k, model, sub, Object.assign({}, opts, { grain: true }));
    return { T: p.T, ask: { alias: p.T.alias, sql: nd ? Q.limit(t, c.sql, CAP + 1) : c.sql, max: nd ? CAP : 1 } };
  });
  const swap = (n: any): any => (!n || typeof n !== 'object' ? n : Array.isArray(n) ? n.map(swap) : n.t === 'calc' ? swap(n.ast) : n.t === 'agg' ? { t: 'agg', fn: 'max', col: n.at.a + '|' + n.at.i } : Object.fromEntries(Object.entries<any>(n).map(([a, b]): any => [a, swap(b)])));
  const asts = R.measures.map((x: Dict) => x && swap(x.ast));

  function finish(sets: any[]) {
    sets.forEach((s: Dict, i: string | number) => { if (s && (s.truncated || s.rows.length > CAP)) throw new Error(`"${parts[i].T.label}" has more than ${CAP.toLocaleString('en-US')} combinations of these fields, too many to put several tables side by side. Add a filter or remove a field.`); });
    const join = (folds: boolean) => {
      const lines = new Map();
      for (let i = 0; i < sets.length; i++) {
        const seen = new Set<any>();
        for (const r of sets[i] ? sets[i].rows : []) {
          const v = dims.map((d: Dict, j: string | number) => norm(r[j], d.type, d.level)), key = JSON.stringify(folds ? v.map(fold) : v);
          if (seen.has(key)) return null;                              // two lines of one table under one name: they cannot be told apart
          seen.add(key);
          if (!lines.has(key)) lines.set(key, { v, p: {} as Dict });
          const o = lines.get(key).p; for (let j = nd; j < r.length; j++) o[parts[i].T.alias + '|' + (j - nd)] = r[j];
        }
      }
      if (!nd && !lines.size) lines.set('[]', { v: [] as any[], p: {} as Dict });
      return lines;
    };
    const lines = (FOLDS.has(t) && join(true)) || join(false); if (!lines) throw new Error('The values of these fields could not be matched between the tables: two of them read the same.');
    // A table without a line here has nothing to add up (empty), but it has a number of rows: none. Not for a table this person may not see.
    const none: Dict = {}; at.forEach((x) => { if (x.count && sets[parts.findIndex((p: Dict) => p.T.alias === x.a)]) none[x.a + '|' + x.i] = 0; });
    let rows = [...lines.values()].map((x) => { const p = Object.assign({}, none, x.p); return x.v.concat(asts.map((a: Dict) => (!a ? null : a.t === 'agg' ? (p[a.col] === undefined ? null : p[a.col]) : E.evalAst(a as any, [p], opts.today)))); });
    const num = (v: string | null | undefined) => (v === null || v === undefined || v === '' || !isFinite(Number(v)) ? null : Number(v));
    for (const h of (Array.isArray(spec.having) ? spec.having : []).slice(0, 10)) {
      if (!R.measures[Number(h.m)]) continue;
      const lim = (x: string | null | undefined) => (x !== null && x !== undefined && x !== '' && Q.isNumber(x) ? Number(x) : null), lo = lim(h.min), hi = lim(h.max);
      if (lo !== null || hi !== null) rows = rows.filter((r) => { const v = num(r[nd + Number(h.m)]); return v !== null && (lo === null || v >= lo) && (hi === null || v <= hi); });
    }
    const om = spec.order && R.measures[Number(spec.order.m)] ? nd + Number(spec.order.m) : -1, dir = om >= 0 && spec.order.dir === 'asc' ? 1 : -1;
    rows.sort((a, b) => {
      if (om >= 0) { const x = num(a[om]), y = num(b[om]); if (x !== y) return x === null ? 1 : y === null ? -1 : (x - y) * dir; }          // empty is last either way
      for (let i = 0; i < nd; i++) { const c = E.compare(a[i], b[i]); if (c) return c; }
      return 0;
    });
    const max = Math.min(Q.MAX_GROUPS, Math.max(1, Number(spec.limit) || Q.MAX_GROUPS));
    return { rows: rows.slice(0, max), truncated: rows.length > max && (om < 0 || max === Q.MAX_GROUPS) };       // the first N by a measure is what was asked for
  }
  return { asks: parts.map((p: Dict) => p.ask), notes, finish };
}

/** Values of a field for a filter list: of every table that has it (a store may have a target and no sales), with the rows of the
 *  table the field belongs to. A table that cannot take the other filters is left out: this is a list of names, not a number. */
function planValues(t: string, k: any, m: any, o: Dict, opts: Dict) {
  const R = read(m, { dims: [{ col: o.col, level: o.level }], measures: [] as any[], filters: o.filters, calcs: o.calcs }), c = R.dims[0].c, asks: any[] = [];
  for (const T of tables(m)) {
    if (hidden(T, opts)) continue;
    try {
      fits(m, T, c, o.level);
      const filters = R.filters.flatMap(({ f, c: fc }: Dict) => filterFor(m, T, f, fc, opts.today).filters);
      const q = Q.compileValues(t, k, T.model, o.col, o.level, Object.assign({}, opts, { filters, calcs: o.calcs }));
      asks.push({ alias: T.alias, sql: q.sql, max: q.max });
    } catch (e) { if (T.alias === R.home) throw e; }
  }
  return { asks, notes: [] as any[], finish: (sets: any[]) => {
    const by = new Map(), type = c.row ? E.info(c.row).type === 'number' ? 'number' : 'string' : c.type;
    sets.forEach((s: Dict, i: number) => s.rows.forEach((r: any[]) => { const v = norm(r[0], type, o.level), key = JSON.stringify(FOLDS.has(t) ? fold(v) : v), n = asks[i].alias === R.home ? Number(r[1]) || 0 : 0; if (by.has(key)) by.get(key)[1] += n; else by.set(key, [v, n]); }));
    const rows = [...by.values()].sort((a, b) => E.compare(a[0], b[0]));
    return { rows: rows.slice(0, 1000), truncated: rows.length > 1000 || sets.some((s: Dict) => s.truncated) };
  } };
}
/** The rows behind a view, of ONE table (spec.fact = its alias; when not said, the one the filters name, else the main table). */
function planRows(t: any, k: any, m: any, spec: Dict, opts: Dict): Dict {
  const R = read(m, { dims: [] as any[], measures: [] as any[], filters: spec.filters, calcs: spec.calcs }), T = tableOf(m, spec.fact === undefined ? R.home : String(spec.fact)), parts = R.filters.map(({ f, c }: Dict) => filterFor(m, T, f, c, opts.today));
  const no = hidden(T, opts), c = Q.compileRows(t, k, T.model, Object.assign({}, spec, { filters: parts.flatMap((x: Dict) => x.filters) }), no ? Object.assign({}, opts, { scope: null }) : opts);          // not reached: only the names of its columns are used
  return { asks: [no ? null : { alias: T.alias, sql: c.sql, max: c.max }], notes: no ? [hiddenNote(T)] : parts.map((x: Dict) => x.note).filter(Boolean), cols: c.cols, finish: (sets: any[]) => sets[0] || { rows: [] as any[], truncated: false } };
}
/** Ask a model with several fact tables. exec({ sql, max }) → { rows, truncated }. One table after the other: a person's place is one. */
async function ask(t: any, k: any, m: any, spec: any, opts: any, kind: string | undefined, exec: Fn) {
  const p: Dict = kind === 'rows' ? planRows(t, k, m, spec, opts) : kind === 'values' ? planValues(t, k, m, spec, opts) : plan(t, k, m, spec, opts), sets: any[] = [];
  for (const a of p.asks) sets.push(a ? await exec(a) : null);
  const out = p.finish(sets);
  return { rows: out.rows, truncated: out.truncated, sql: p.asks.filter(Boolean).map((a: Dict) => a.sql).join(';\n\n'), note: p.notes.join(' ') || undefined, cols: p.cols };
}

// ── for the readers of a model ──────────────────────────────────────────────────────────────────────
/** The tables a question reads (aliases; '' = the main table). */
const uses = (m: any, spec: Dict) => (has(m) ? read(m, spec).use : ['']);
/** Only the main table: such a question may go wherever a model with one fact table goes. */
const onlyMain = (m: any, spec: Dict) => uses(m, spec).every((a: string) => a === '');
/** Can the model answer this at all? For lists of fields to try (Explain). */
const answers = (m: any, spec: any, today: Date) => { if (!has(m)) return true; try { check(m, spec, today); return true; } catch { return false; } };
const coarser = (a: string, b: string) => (E.LEVELS.indexOf(a) < E.LEVELS.indexOf(b) ? a : b);
/** The tables that decide how far a comparison along a date goes → { tables: [{ fact (undefined: a model with one fact table), level }],
 *  unit: the coarsest level among them, same: they all have it }. */
function dated(m: any, calcs: any, measures: any[], col: any) {
  if (!has(m)) return { tables: [{ fact: undefined, level: 'day' }], unit: 'day', same: true };
  const ts = uses(m, { measures, calcs }).map((a: any) => tableOf(m, a)).filter((T: Dict) => T.model.columns.some((c: Dict) => c.name === col)).map((T: Dict) => ({ fact: T.alias, level: T.level(col) }));
  const unit = ts.reduce((u: string, x: Dict) => coarser(u, x.level), 'day');
  return { tables: ts, unit, same: ts.every((x: Dict) => x.level === unit) };
}
/** A question of a comparison (query/timecalc.js) that repeats every measure of the view: only the compared ones are needed. A target
 *  per month next to «sales, % vs last year» must not be asked for the first 23 days of last December. */
const compared = (m: any, ask: Dict, first: Dict, measures: Dict) => (has(m) && ask !== first && ask.measures === first.measures ? Object.assign({}, ask, { measures: ask.measures.map((x: any, i: string | number) => (measures[i].cmp ? x : { skip: true })) }) : ask);
/** A calculated field of the model: every total in it reads one table that has its fields. Throws in words. */
function checkCalc(m: any, ast: any) {
  if (!has(m)) return;
  if (E.info(ast).level !== 'agg') {
    const names = columnsOf(ast), own = ownersOf(m, names);
    if (own.length > 1) throw new Error(`One row belongs to one table, and this formula uses fields of ${own.map((a) => `"${tableOf(m, a).label}"`).join(' and ')}. Total each table first, e.g. SUM(…) / SUM(…).`);
    if (own.length) { const T = tableOf(m, own[0]); names.forEach((n: any) => { if (!T.model.columns.some((c: Dict) => c.name === n)) throw new Error(`"${T.label}" has no field "${labelOf(m, n)}", and one row belongs to one table. Total each table first, e.g. SUM(…) / SUM(…).`); }); rowFits(m, T, ast); }
    return;
  }
  for (const n of totals(ast, [])) { const a = ownerOf(m, n); if (a) try { totalFits(m, tableOf(m, a), n); } catch (e) { throw new Error(e.message.replace(/ Remove .*$/, ' One total can read one table only.')); } }
}
/** What each table can be split by, for people and for AI. */
function describe(m: any) {
  return tables(m).map((T) => ({ table: T.label, alias: T.alias, date_level: T.alias ? ((m.facts.find((f: Dict) => f.alias === T.alias).map || []).find((p: Dict) => p.level) || {} as Dict).level : Object.values<any>((m.factDates || {} as Dict).levels || {})[0],
    measures: m.columns.filter((c: Dict) => !c.hidden && c.role === 'measure' && (T.alias ? c.fact && c.t === T.alias : !c.fact)).map((c: Dict) => c.name), split_by: T.model.columns.filter((c: Dict) => !c.hidden && c.role !== 'measure').map((c: Dict) => c.name) }));
}
/** What the owner should know after saving. */
function warnings(m: any) {
  const rc = (m.rls || {} as Dict).column, out: string[] = [];
  if (!has(m)) return out;
  // Weeks of the calendar here begin on Monday. Dates that are all Sundays may end a week or begin one: only the owner knows.
  const weekday = (label: any, src: any, r: Dict, own?: any) => { if (r.weekday) out.push(`"${label}": every "${src}" is a ${r.weekday}. ` + (r.level === 'week' ? `Weeks run from Monday to Sunday here, and each date counts for the week it falls in. If your weeks start on ${r.weekday}, use a SELECT that moves the date to the next Monday.`
    : own ? 'If it has one value per week, set "One value per" to Week.' : 'If it has one value per week, use a SELECT that moves the date to the Monday of its week.')); };
  for (const r of (m.factDates && m.factDates.found) || []) {
    const lb = m.factLabel || m.name, name = labelOf(m, r.col);
    if (r.level) out.push(r.values < 3 ? `"${lb}": "${name}" holds ${r.values === 1 ? 'one date, the first or last day' : r.values + ' dates, each the first or last day'} of a month, so it is taken as one value per month. If the table is kept by day, save the model again when it has more dates.`
      : `"${lb}" has one value per ${r.level} in "${name}". Its figures can be split and filtered by whole periods only.`);
    weekday(lb, name, r);
  }
  for (const f of m.facts) {
    if (rc && !tableOf(m, f.alias).limited) out.push(`"${f.label}" has no column matched to "${labelOf(m, rc)}", the row-level security column. People with limited rows see no figures from "${f.label}". Match a column to show them their own.`);
    for (const r of (f.checked && f.checked.map) || []) weekday(f.label, r.src, r, true);
    for (const r of (f.checked && f.checked.map) || []) if (r.unknown) out.push(`"${f.label}": ${r.unknown.toLocaleString('en-US')} of ${r.values.toLocaleString('en-US')} values of "${r.src}" do not exist in "${labelOf(m, r.col)}" (e.g. ${r.examples.join(', ')}). They appear as lines of their own.`);
  }
  return out;
}

export { MAX_FACTS, CAP, FITS, FOLDS, fold, norm, has, mainOf, tableOf, plan, planValues, planRows, ask, uses, onlyMain, answers, dated, compared, checkCalc, describe, warnings, labelOf };
