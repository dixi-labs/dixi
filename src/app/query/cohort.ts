/* query/cohort.ts — cohorts: customers grouped by the period of their first order, and what they do afterwards.
 *
 *   spec.cohort = { id, date, level }     id = the field that says who, date = when, level = day | week | month | quarter | year
 *   the answer:   [first period, period, measures…, the first period of all, the last period with data]
 *
 * Two rules make the numbers mean what people read into them:
 *   1. The first period of a customer is looked up in ALL rows the asker may see. A filter on the date chooses which cohorts are
 *      SHOWN; if it cut the rows, every customer of the last two years would be new two years ago. Every other filter chooses rows:
 *      «Channel = Online» asks about the first online order. (A model that insists on a date filter is read from that date on.)
 *   2. A period that is not over yet is never part of an average, and a period without orders is 0 and not a gap.
 * The source finds the first periods (query/sql.ts, compileCohort); a report does it from its own rows (run). Both use this file.
 *
 * Browser: window.DixiCohort (needs window.DixiQuery). Node: require('./query/cohort.js'). */
import type { Ast, Cohort, CohortCell, Field, Fields, Filter, Row, Spec, Value } from '../types/view.js';
import type { Dict } from '../types/core.js';
import Q = require('./engine.js');

var LEVELS = ['day', 'week', 'month', 'quarter', 'year'], FINE: Dict<number> = { year: 1, quarter: 2, month: 3, week: 4, day: 5 };
/** Cohorts and periods a table shows: the latest ones. */
var MOST = 60;
/** How many periods after the first one. */
function age(first: Value, at: Value, level: string): number {
  var a = Q.levelOf(first, level), b = Q.levelOf(at, level), m = (Number(b.slice(0, 4)) - Number(a.slice(0, 4))) * 12 + Number(b.slice(5, 7)) - Number(a.slice(5, 7));
  return level === 'year' ? m / 12 : level === 'quarter' ? m / 3 : level === 'month' ? m : Math.round((Date.parse(b) - Date.parse(a)) / 86400000) / (level === 'week' ? 7 : 1);
}

/* ── which filter does what ─────────────────────────────────────────────────────────────────── */
/** One condition on the first period of a cohort: from ≤ it < to, or a list at a level. */
interface Start { op: 'span' | 'in' | 'notin'; from?: string | null; to?: string | null; level?: string; values?: Value[] }
/** nameOf(field name or label) → its one name; required = the date the model must be filtered by. */
function split(spec: Spec, nameOf: (n: string) => string, required?: string): { rows: Filter[]; dates: Filter[] } {
  var date = nameOf(spec.cohort!.date), rows: Filter[] = [], dates: Filter[] = [];
  (spec.filters || []).forEach(function (f) { (nameOf(f.col) === date && date !== required ? dates : rows).push(f); });
  return { rows: rows, dates: dates };
}
function starts(dates: Filter[], level: string, today?: Date): Start[] {
  var out: Start[] = [], day = function (v: Value) { var d = Q.isoDay(v); if (!d) throw new Error('Invalid date.'); return d; };
  dates.forEach(function (f) {
    var at = f.level || 'day';
    if (f.op === 'rel') { var w = Q.relRange(f.rel, today); out.push({ op: 'span', from: w[0], to: w[1] }); }
    else if (f.op === 'span') out.push({ op: 'span', from: f.from ? day(f.from) : null, to: f.to ? day(f.to) : null });
    else if (f.op === 'gte') out.push({ op: 'span', from: Q.levelOf(day(f.value), at) });
    else if (f.op === 'lte') out.push({ op: 'span', to: Q.shiftLevel(Q.levelOf(day(f.value), at), at, 1) });
    else if (f.op === 'isnull') out.push({ op: 'in', level: level, values: [] });
    else if ((f.op === 'in' || f.op === 'notin') && at !== 'weekday' && at !== 'hour') {
      // A list of days still names cohorts by month: those the days are in.
      var own = at === 'moy' || FINE[at] <= FINE[level] ? at : level;
      out.push({ op: f.op, level: own, values: (f.values || []).filter(function (v) { return v !== null; }).map(function (v) { return Q.levelOf(v, own); }) });
    } else if (f.op !== 'notnull') throw new Error('In a cohort, the filter on its date chooses which cohorts are shown. Select a relative period, or days, months or years.');
  });
  return out;
}
function shown(first: Value, list: Start[]) {
  return list.every(function (s) {
    if (s.op === 'span') { var d = Q.isoDay(first) || ''; return !!d && (!s.from || d >= s.from) && (!s.to || d < s.to); }
    var v = String(Q.levelOf(first, s.level)), hit = s.values!.some(function (x) { return String(x) === v; }); return s.op === 'in' ? hit : !hit;
  });
}

/* ── in a report ────────────────────────────────────────────────────────────────────────────── */
/** js = { cohort (names of the columns), measures: [{ ast }], filters: on rows, dates: on the first period } → the answer. */
function run(rows: Row[], js: { cohort: Cohort; measures: { ast: Ast }[]; filters: Filter[]; dates: Filter[] }, today?: Date): Value[][] {
  var c = js.cohort, first = new Map<any, string>(), some = function (v: Value) { return v !== null && v !== undefined && v !== ''; };
  var per = Q.run(rows, { dims: [{ col: c.id }, { col: c.date, level: c.level }], measures: [], filters: js.filters }, { today: today }).rows;
  per.forEach(function (r: Value[]) { if (!some(r[0]) || !r[1]) return; var was = first.get(r[0]); if (was === undefined || r[1] < was) first.set(r[0], r[1]); });
  var mine: Row[] = []; rows.forEach(function (r) { var f = first.get(r[c.id]); if (f !== undefined && some(r[c.date])) mine.push(Object.assign({}, r, { c__first: f })); });
  var out = Q.run(mine, { dims: [{ col: 'c__first', level: c.level }, { col: c.date, level: c.level }], measures: js.measures, filters: js.filters }, { today: today }).rows, lo = '', hi = '', list = starts(js.dates, c.level, today);
  out.forEach(function (r: Value[]) { if (!lo || r[0] < lo) lo = r[0]; if (r[1] > hi) hi = r[1]; });
  return out.filter(function (r: Value[]) { return shown(r[0], list); }).map(function (r: Value[]) { return r.concat([lo, hi]); });
}

/* ── the triangle ───────────────────────────────────────────────────────────────────────────── */
/** v = the number, share = of the first period; open = that period is not over yet. */
interface Cell { age: number; at: string; v: number | null; share: number | null; open: boolean }
interface Line { first: string; size: number | null; cells: Cell[] }
interface Mean { age: number; share: number; v: number; of: number }
interface Triangle { lines: Line[]; ages: number; mean: Mean[]; size: number; total: number; before: boolean; open: boolean }
/** zero: no rows is 0 (counts and sums). adds: the numbers of cohorts may be added up, so a weighted average exists. */
function triangle(cells: CohortCell[], o: { level: string; today: string; zero: boolean; adds: boolean; cut?: boolean }): Triangle {
  var lv = o.level, now = Q.levelOf(o.today, lv), by: Dict<Dict<number | null>> = {}, lo = '', hi = '';
  cells.forEach(function (c) { var a = Q.levelOf(c.first, lv); if (!a) return; (by[a] = by[a] || {})[age(a, c.at, lv)] = c.v; lo = Q.levelOf(c.lo, lv); hi = Q.levelOf(c.hi, lv); });
  var firsts = Object.keys(by).sort(), total = firsts.length;
  if (o.cut) firsts.shift();                                             // the answer was cut: its oldest cohort may lack periods that would read as 0
  firsts = firsts.slice(-MOST);
  var lines = firsts.map(function (f): Line {
    var end = Math.min(MOST, age(f, hi, lv)), out: Cell[] = [], size = by[f][0]; if (size === undefined) size = o.zero ? 0 : null;
    for (var a = 0; a <= end; a++) {
      var v = by[f][a], at = Q.shiftLevel(f, lv, a); if (v === undefined) v = o.zero ? 0 : null;
      out.push({ age: a, at: at, v: v, share: v === null || !size ? null : v / size, open: at >= now });
    }
    return { first: f, size: size, cells: out };
  });
  var ages = lines.reduce(function (m, l) { return Math.max(m, l.cells.length - 1); }, 0), mean: Mean[] = [];
  if (o.adds) for (var a = 0; a <= ages; a++) {
    var v = 0, s = 0, n = 0; lines.forEach(function (l) { var c = l.cells[a]; if (!c || c.open || !l.size) return; v += c.v || 0; s += l.size; n++; });
    if (n && s) mean.push({ age: a, share: v / s, v: v / n, of: n });
  }
  return { lines: lines, ages: ages, mean: mean, size: lines.reduce(function (m, l) { return m + (l.size || 0); }, 0), total: total, before: !!firsts.length && firsts[0] === lo, open: lines.some(function (l) { return l.cells.some(function (c) { return c.open; }); }) };
}

/** The field of a model that most likely says who: «Customer ID» before «Order ID». '' = nothing looks like it. */
function who(F: Fields): string {
  var best = '', most = 0;
  Object.keys(F).forEach(function (k) {
    var f: Field = F[k]; if (f.role !== 'd' || f.type === 'date' || f.bin || f.def) return;
    var t = ' ' + (String(f.label) + ' ' + String(f.col || '')).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/[^a-z0-9]+/g, ' ') + ' ';
    var n = (/ (customers?|clients?|members?|users?|buyers?|shoppers?|subscribers?|accounts?|patients?|visitors?|khach|khach hang|hoi vien|thanh vien) /.test(t) ? 4 : 0) + (n0(t) ? 2 : 0) + (/ (phone|email|sdt) /.test(t) ? 3 : 0) - (/ (name|ten|type|loai|group|nhom|segment|tier|hang the|city|region) /.test(t) ? 3 : 0);
    if (n > most && n >= 3) { most = n; best = k; }
  });
  return best;
}
var n0 = function (t: string) { return / (id|code|no|number|key|ma|so) /.test(t); };

export = { LEVELS, MOST, age, split, starts, shown, run, triangle, who };
