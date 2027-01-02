// query/detail.ts — the rows behind a report, asked of the source when somebody filters.
//
// A report carries totals. A table with tens of millions of rows stays in the warehouse, and a «Detail table» reads at most 1,000 of its
// rows at a time. The page sends names of columns, comparisons and values, never SQL. What it may name was written down when the
// report was made (spec.json «detail»), so a page that somebody changed by hand can ask for nothing more than a reader sees anyway.
//
//   spec.detail = { <block id>: { title, connection, model?, file: 'queries/<name>.sql', columns: [{ name, label, type, format? }],
//                   filters?: [{ name, type }], date?, raw?, find?: [names], days?,
//                   rls?: { <dimension>: { col, type } | false }, public?: true } }
//     columns  what a reader sees, in this order · filters: columns the filters of the page work on and nobody sees
//     date     the column of the period: a question names one, unless it looks up a value of a «find» column
//     raw      true = the file also gives that date as it is stored (RAW), for sources that skip partitions only then
//     rls      the column of each dimension of the report's row-level security; public = everybody may see every row
//
// Pure: no network and no files. Who may ask is decided in reports/rows.ts; this file decides what can be asked.

import type { Dict } from '../types/core.js';
import E = require('./engine.js');
import Q = require('./sql.js');
import { writings } from '../lib/samevalue.js';

const MAX_ROWS = 1000, MAX_COLS = 40, MAX_BLOCKS = 10, MAX_FILTERS = 20, MAX_VALUES = 500, MAX_TEXT = 400, MIN_PREFIX = 3;
/** The longest period one question may cover: «this year and five before it», the widest filter of a page (viz/filters.ts). */
const MAX_DAYS = 6 * 366 + 1, DAYS = 30;
const RAW = 'dixi_raw_date', TYPES = ['string', 'number', 'date', 'boolean'];
const own = (o: any, k: string) => Object.prototype.hasOwnProperty.call(o || {}, k);
const low = (x: any) => String(x == null ? '' : x).trim().toLowerCase();
const has = (spec: any) => !!(spec && spec.detail && typeof spec.detail === 'object' && Object.keys(spec.detail).length);

/** What a person did wrong, in words for the page. */
const bad = (m: string) => Object.assign(new Error(m), { user: true, status: 422 });

// ── what a package may declare ──────────────────────────────────────────────────────────────────────
/** '' or why this package is refused. files: the paths in it. */
function check(spec: Dict, files: Set<any>): string {
  const d = spec && spec.detail; if (d === undefined) return '';
  const at = (id: string) => `spec.json: detail table "${String(id).slice(0, 40)}"`;
  if (!d || typeof d !== 'object' || Array.isArray(d)) return 'spec.json: "detail" must be an object { "<block>": { connection, file, columns } }.';
  const ids = Object.keys(d); if (ids.length > MAX_BLOCKS) return `spec.json: a report can have at most ${MAX_BLOCKS} detail tables.`;
  const r = spec.rls, dims: string[] = r ? r.dimensions || [r.dimension] : [];
  for (const id of ids) {
    const b = d[id], name = at(id);
    if (!/^[A-Za-z0-9_-]{1,40}$/.test(id)) return `${name} needs a short id (A–Z, a–z, 0–9, _ -).`;
    if (!b || typeof b !== 'object' || Array.isArray(b)) return `${name} must be an object.`;
    if (!/^[a-z0-9][a-z0-9-]{1,39}$/.test(String(b.connection || ''))) return `${name} needs "connection".`;
    if (!/^queries\/[A-Za-z0-9._-]+\.sql$/.test(String(b.file || '')) || !files.has(b.file)) return `${name} must point to a queries/*.sql file of the package.`;
    if (!Array.isArray(b.columns) || !b.columns.length || b.columns.length > MAX_COLS) return `${name} needs 1 to ${MAX_COLS} columns.`;
    const all = b.columns.concat(Array.isArray(b.filters) ? b.filters : []), seen = new Set<string>();
    for (const c of all) {
      if (!c || typeof c.name !== 'string' || !c.name || c.name.length > 200 || !TYPES.includes(c.type)) return `${name}: each column needs a name and a type (${TYPES.join(', ')}).`;
      if (seen.has(c.name)) return `${name} lists the column "${c.name.slice(0, 60)}" twice.`;
      seen.add(c.name);
    }
    const typeOf = (n: any) => (all.find((c: Dict) => c.name === n) || {} as Dict).type;
    if (b.date !== undefined && typeOf(b.date) !== 'date') return `${name}: "date" must be one of its columns of type date.`;
    if (b.find !== undefined && (!Array.isArray(b.find) || b.find.length > 5 || b.find.some((n: any) => !['string', 'number'].includes(typeOf(n))))) return `${name}: "find" must list at most 5 of its text or number columns.`;
    if (b.days !== undefined && !(Number.isInteger(b.days) && b.days >= 1 && b.days <= 366)) return `${name}: "days" must be a whole number from 1 to 366.`;
    // The same rule as for the data of a report: every table says whose rows it holds, nothing is assumed.
    if (!r && b.rls !== undefined) return `${name} has row-level security, but the report has none. Declare "rls" for the report.`;
    if (r && b.public === true && b.rls !== undefined) return `${name} is both public and limited by row-level security.`;
    if (r && b.public !== true) {
      if (!b.rls || typeof b.rls !== 'object' || Array.isArray(b.rls)) return `${name} does not say which column limits its rows. The report has row-level security: give "rls", or "public": true if everyone may see every row.`;
      for (const x of dims) {
        const c = colFor(b.rls, x);
        if (c === undefined) return `${name} does not say which column holds "${String(x).slice(0, 40)}". Write false if its rows are not limited by it.`;
        if (c !== false && (!c || typeof c.col !== 'string' || !c.col || !TYPES.includes(c.type))) return `${name}: rls.${String(x).slice(0, 40)} must be { col, type }, or false.`;
      }
      if (dims.every((x) => colFor(b.rls, x) === false)) return `${name} is limited by no dimension. Write "public": true if everyone may see every row.`;
    }
  }
  return '';
}
function colFor(o: any, dim: any): any { const k = Object.keys(o || {}).find((x) => low(x) === low(dim)); return k === undefined ? undefined : o[k]; }

// ── a detail table drawn in Dashboard Builder ───────────────────────────────────────────────────────
/** What is kept of the settings somebody sent: { cols: names in order, date, find, days }. */
function clean(d: any): Dict | null {
  if (!d || typeof d !== 'object' || !Array.isArray(d.cols)) return null;
  const text = (x: any) => typeof x === 'string' && !!x && x.length <= 200, names = (l: any, most: number) => [...new Set<string>((Array.isArray(l) ? l : []).filter(text))].slice(0, most);
  const o: Dict = { cols: names(d.cols, MAX_COLS), days: [7, 30, 90, 366].includes(d.days) ? d.days : DAYS };
  if (!o.cols.length) return null;
  if (text(d.date)) o.date = d.date;
  const find = names(d.find, 5); if (find.length) o.find = find;
  return o;
}
/** The settings over a model → the SQL of the table and what a page may ask of it (def, without its source). Hidden columns are refused; the
 *  one that limits the rows of a person is read and never shown. extra: columns the filters of the page work on. (throws words for the author) */
function fromModel(t: string, k: any, m: Dict, d: Dict, extra: string[], utcMin: number): { sql: string, def: Dict } {
  const col = (n: string) => { const c = m.columns.find((x: Dict) => x.name === n && !x.hidden); if (!c) throw bad(`The field "${n.slice(0, 60)}" is no longer in the model. Remove it from the table.`); return c; };
  const cols: Dict[] = d.cols.map(col), more: Dict[] = [...new Set<string>(extra.concat(d.date || [], d.find || []))].filter((n) => !d.cols.includes(n)).map(col);
  if (cols.length + more.length > MAX_COLS) throw bad(`A detail table can have at most ${MAX_COLS} columns.`);
  if (!d.date && m.dateFilter) throw bad(`The model requires a period. Select the date column of the table.`);
  if (d.date && col(d.date).type !== 'date') throw bad('The date column of the table is no longer a date.');
  const limit = m.rls && m.rls.column, seen = d.cols.concat(more.map((c) => c.name));
  const s = Q.compileColumns(t, k, m, limit && !seen.includes(limit) ? seen.concat(limit) : seen, { utcMin, raw: d.date, rawName: RAW });
  const one = (c: Dict) => ({ name: c.name, label: c.label || c.name, type: TYPES.includes(c.type) ? c.type : 'string', format: c.format || undefined, plain: (c.type === 'number' && c.role !== 'measure') || undefined });
  return { sql: s.sql, def: { columns: cols.map(one), filters: more.length ? more.map(one) : undefined, date: d.date, raw: s.raw || undefined,
    find: (d.find || []).filter((n: string) => ['string', 'number'].includes(col(n).type)), days: d.days } };
}

// ── a question of the page ──────────────────────────────────────────────────────────────────────────
interface Opts {
  /** Row-level security: undefined = the report has none · null = this person sees every row · { dimension: values | null }. */
  scope?: Dict<string[] | null> | null; today: string;
}
/** A day of the calendar: 31 February is none, and a source would say so in words nobody here understands. */
const day = (v: any) => { const t = typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? Date.parse(v + 'T00:00:00Z') : NaN; if (Number.isNaN(t) || new Date(t).toISOString().slice(0, 10) !== v) throw bad('Invalid date.'); return v; };
const daysOf = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86400e3);

/** One value as the page sent it, checked against the type of its column. */
function value(v: any, type: string) {
  const plain = typeof v === 'string' || typeof v === 'number';
  if (type === 'number') { if (!plain || !Q.isNumber(v)) throw bad('Enter a number.'); return v; }
  if (type === 'boolean') { if (typeof v !== 'boolean' && v !== 0 && v !== 1) throw bad('Invalid value.'); return v; }
  if (!plain) throw bad('Invalid value.');
  const s = String(v); if (s.length > MAX_TEXT || s.includes('\0')) throw bad(`Enter at most ${MAX_TEXT} characters.`);
  return s;
}
/** The stretch of days of a condition on a date: [from, to), or null when it is none. */
function stretch(f: Dict, today: string): [string, string] {
  if (f.op === 'rel') { if (!own(E.RELATIVE, f.rel)) throw bad('Unknown period.'); return E.relRange(f.rel, new Date(today + 'T00:00:00Z')) as [string, string]; }
  if (f.op === 'span') return [day(f.from), day(f.to)];
  if (f.op === 'in' && f.level === 'year' && Array.isArray(f.values) && f.values.length === 1) { const y = day(f.values[0]).slice(0, 4); return [`${y}-01-01`, `${Number(y) + 1}-01-01`]; }
  throw bad('A date can be filtered by a period only.');
}
const OPS: Dict<string[]> = { string: ['in', 'eq', 'prefix', 'contains'], number: ['in', 'eq', 'gte', 'lte'], boolean: ['in', 'eq'] };

/**
 * The SQL of one question.
 *   t = the source · base = the SQL of the table, its dates filled in · def = the block as it was published
 *   ask = { filters: [{ col, op, … }], sort?: { col, dir } }
 * → { rows: SQL, count: SQL, cols: the columns in order, max, none: this person sees no row at all } (throws words for the reader)
 */
function compile(t: string, base: string, def: Dict, ask: any, o: Opts) {
  const all: Dict[] = def.columns.concat(def.filters || []), col = (n: any): Dict => { const c = typeof n === 'string' && all.find((x) => x.name === n); if (!c) throw bad('This table has no such column.'); return c; };
  const id = (n: string) => Q.qId(t, n), where: string[] = [];
  // Whose rows: always first, and from the report alone.
  let none = false;
  if (o.scope) for (const k of Object.keys(o.scope)) {
    const vals = o.scope[k]; if (vals === null) continue;
    const c = def.public === true ? false : colFor(def.rls, k);
    if (c === undefined) throw bad('Row-level security of this table is incomplete. Ask the report owner to make the report again.');
    if (c === false) continue;
    if (!vals.length) { none = true; where.push('1 = 0'); continue; }
    where.push(`${id(c.col)} IN (${vals.flatMap(writings).map((v: any) => Q.qVal(t, v, c.type)).join(', ')})`);
  }
  const fs: any[] = ask && ask.filters !== undefined ? ask.filters : []; if (!Array.isArray(fs) || fs.length > MAX_FILTERS) throw bad(`Use at most ${MAX_FILTERS} filters.`);
  let period = false, looked = false;
  for (const f of fs) {
    if (!f || typeof f !== 'object') throw bad('Invalid filter.');
    const c = col(f.col);
    if (c.type === 'date') {
      const [a, b] = stretch(f, o.today), n = daysOf(a, b);
      if (n < 1) throw bad('The period ends before it starts.');
      where.push(`${id(c.name)} >= ${Q.qDate(t, a)} AND ${id(c.name)} < ${Q.qDate(t, b)}`);
      if (c.name === def.date) {
        if (n > MAX_DAYS) throw bad('Select a shorter period: six years at most.');
        period = true;
        // The stored time itself, a day wider on both sides: the column above is worked out, and a source reads every partition for that.
        if (def.raw) where.push(`${id(RAW)} >= ${Q.qDate(t, E.shiftLevel(a, 'day', -1))} AND ${id(RAW)} < ${Q.qDate(t, E.shiftLevel(b, 'day', 1))}`);
      }
      continue;
    }
    if (!OPS[c.type].includes(f.op)) throw bad('This column cannot be filtered this way.');
    const g: Dict = { op: f.op };
    if (f.op === 'in') {
      if (!Array.isArray(f.values) || !f.values.length || f.values.length > MAX_VALUES) throw bad(`Select 1 to ${MAX_VALUES} values.`);
      g.values = f.values.map((v: any) => (v === null ? null : value(v, c.type)));
    } else {
      g.value = value(f.value, c.type); if (g.value === '') throw bad('Enter a value.');
      if (f.op === 'eq') { g.op = 'in'; g.values = [g.value]; }
    }
    if ((def.find || []).includes(c.name) && (f.op === 'eq' || (f.op === 'prefix' && g.value.length >= MIN_PREFIX))) looked = true;
    where.push(Q.conditionExpr(t, g, id(c.name), c.type));
  }
  if (def.date && !period && !looked) throw bad('Select a period. Without one the source would read the whole table.');
  const cols: Dict[] = def.columns, s = ask && ask.sort, by = s ? cols.find((c) => c.name === s.col) : cols.find((c) => c.name === def.date);
  if (s && (!by || !['asc', 'desc'].includes(s.dir))) throw bad('This table cannot be sorted this way.');
  const from = `FROM (${base}) dixi_q${where.length ? ` WHERE ${where.join(' AND ')}` : ''}`;
  return { rows: Q.limit(t, `SELECT ${cols.map((c) => id(c.name)).join(', ')} ${from}${by ? ` ORDER BY ${id(by.name)} ${s && s.dir === 'asc' ? 'ASC' : 'DESC'}` : ''}`, MAX_ROWS + 1),
    count: `SELECT COUNT(*) AS n ${from}`, cols, max: MAX_ROWS, none };
}

/** Does this package ask for rows in another way than the ones it follows? was: [{ spec, read(path) }], the published one and the draft. */
function moved(spec: Dict, read: (f: string) => string, was: { spec: any, read: (f: string) => string }[]): boolean {
  const same = (a: any, b: any) => JSON.stringify(a) === JSON.stringify(b);
  return has(spec) && Object.keys(spec.detail).some((k) => !was.some((w) => w.spec && own(w.spec.detail, k) && same(w.spec.detail[k], spec.detail[k]) && w.read(spec.detail[k].file) === read(spec.detail[k].file)));
}

export = { has, check, clean, fromModel, moved, compile, MAX_ROWS, MAX_COLS, MAX_BLOCKS, MIN_PREFIX, DAYS, RAW };
