// assistant-tools.ts — what the AI behind «Ask» may do with a report (the AI assistant design notes). No server, no AI and
// no network here: assistant.js hands over the data one person may see, and the tests check this file with plain data.
//
//   open({ title, model, page, sets, period, hidden, notes }) → R, the report as the tools see it
//   tools.describe(R) · tools.calculate(R, input, book) · tools.contribution(R, input, book)
//   fill(book, question, text) → { shown, plain, used, unknown, typed }   puts the numbers into the sentences of the AI; plain = without them
//   language(text) · otherLanguage(text, wanted, book)             a Vietnamese question gets a Vietnamese answer
//
// The rule everything here serves: the AI writes no number. It chooses metrics, groups and periods from what the report declares;
// Dixi calculates with query/metric.js and writes with page-kit/rows.ts, the code the report itself uses. The answer carries
// references such as {t1.r2.net_sales}; digits typed by the AI are found and refused.

import type { Dict } from '../types/core.js';
import M = require('../query/metric.js');
import Q = require('../query/engine.js');
import LOOK = require('../query/look.js');
import { formats, grainOf, isDate } from '../page-kit/rows.js';

const MAX_ROWS = 50, MAX_VALUES = 40, LEVELS = ['day', 'week', 'month', 'quarter', 'year'];
/** A mistake the AI can correct: the text goes back to it. Anything else is a fault of Dixi. */
const bad = (m: string | undefined) => Object.assign(new Error(m), { said: true });
const ms = (d: string) => Date.parse(d + 'T00:00:00Z'), plus = (d: string, n: number) => new Date(ms(d) + n * 86400000).toISOString().slice(0, 10);
const months = (d: string, n: number) => Q.shiftLevel(d, 'month', n), monthEnd = (d: string) => plus(months(d, 1), -1);
const clean = (v: string) => String(v).replace(/[{}|\p{C}]+/gu, ' ').trim();
const nameOf = (v: string | null | undefined) => (v === null || v === undefined || v === '' ? '(empty)' : clean(v));

// ── the report ──────────────────────────────────────────────────────────────────────────────────
function open(o: Dict) {
  const model = o.model || {}, cols = model.columns || {}, page = o.page || {}, hidden = new Set<any>(o.hidden || []), c = M.compile(model.metrics || [], cols);
  const declared = new Set(Object.keys(cols).concat((page.filters || []).map((f: Dict) => f.by)));
  const metrics = (model.metrics || []).filter((m: Dict) => { try { return !c.columns(m.id).some((k: any) => hidden.has(k)); } catch (e) { return false; } });
  const sets = (o.sets || []).filter((s: Dict) => s.rows.length).map((s: Dict) => {
    const names = s.columns, rows = s.rows.map((r: Dict) => (Array.isArray(r) ? Object.fromEntries(names.map((k: any, i: number) => [k, r[i]])) : r));
    const uniq = (k: string | number) => new Set<any>(rows.map((r: Dict) => r[k])), dated = names.filter((k: any) => k !== 'data_until' && !hidden.has(k) && isDate([...uniq(k)]));
    // Several dates in one table: the one people filter by, else the one with the most values.
    const time = dated.filter((k: any) => uniq(k).size > 1).sort((a: any, b: any) => Number((page.filters || []).some((f: Dict) => f.by === b)) - Number((page.filters || []).some((f: Dict) => f.by === a)) || uniq(b).size - uniq(a).size)[0] || dated[0] || '';
    const days = time ? [...new Set<any>(rows.map((r: Dict) => Q.isoDay(r[time])).filter(Boolean))].sort() : [], grain = time ? grainOf([...uniq(time)]) : '';
    const numeric = (k: string | number) => rows.slice(0, 200).some((r: Dict) => typeof r[k] === 'number');
    const dims = names.filter((k: any) => declared.has(k) && !hidden.has(k) && k !== time && k !== 'data_until' && !dated.includes(k) && ((cols[k] || {} as Dict).use || !numeric(k)));
    const said = names.includes('data_until') ? rows.map((r: Dict) => Q.isoDay(r.data_until)).filter(Boolean).sort().pop() : '';
    const last = days[days.length - 1] || '', end = last ? (grain === 'day' ? last : plus(grain === 'week' ? plus(last, 7) : Q.shiftLevel(last, grain, 1), -1)) : '';
    return { name: s.name, names, rows, time, grain, days, first: days[0] || '', last, end, until: said && said < end ? said : end, dims };
  });
  return { title: clean(o.title || ''), scope: model.scope || '', notes: o.notes || '', cols, c, sets, currency: page.currency || '', period: o.period || null, F: formats({ currency: page.currency, locale: page.locale, words: page.words }),
    metrics: metrics.filter((m: Dict) => sets.some((s: Dict) => c.columns(m.id).every((k: any) => s.names.includes(k)))) };
}
const label = (R: Dict, k: any) => (R.cols[k] && R.cols[k].label) || (k.charAt(0).toUpperCase() + k.slice(1)).replace(/_/g, ' ');
function metric(R: Dict, id: string) {
  const m = R.metrics.find((x: Dict) => x.id === id);
  if (!m) throw bad(`There is no metric "${clean(id)}". Metrics: ${R.metrics.map((x: Dict) => x.id).join(', ')}.`);
  return m;
}
const holds = (R: Dict, s: Dict, list: any[]) => list.every((m: Dict) => R.c.columns(m.id).every((k: any) => s.names.includes(k)));
const levelsOf = (s: Dict) => (s.time ? LEVELS.slice(LEVELS.indexOf(s.grain)) : []);
const knows = (s: Dict, d: string) => s.dims.includes(d) || d === s.time || levelsOf(s).includes(d);
/** The table of the report to calculate from: it has the columns of the metrics and the groups. When several do, the one that
 *  holds most of the amounts, so that a «top 10» list is not taken for the whole. */
function tableFor(R: Dict, list: any[], dims: any[]) {
  const able = R.sets.filter((s: any) => holds(R, s, list));
  if (!able.length) throw bad(`These metrics are not in one table of the report. Ask for them one at a time: ${list.map((m: Dict) => m.id).join(', ')}.`);
  const fit = able.filter((s: any) => dims.every((d: any) => knows(s, d)));
  if (!fit.length) {
    const known = [...new Set<any>(able.flatMap((s: Dict) => s.dims.concat(levelsOf(s))))], miss = dims.filter((d: any) => !known.includes(d));
    throw bad(miss.length ? `There is no column "${clean(miss[0])}" for ${list.map((m: Dict) => m.id).join(', ')}. Columns: ${known.join(', ') || 'none'}.` : `The report has no table with ${dims.join(' and ')} together. Use one of them.`);
  }
  const k = M.aggs(R.c.ast(list[0].id)).filter((x: Dict) => x.fn === 'sum').map((x: Dict) => x.col)[0], size = (s: Dict) => (k ? Math.abs(s.rows.reduce((n: number, r: Dict) => n + (Number(r[k]) || 0), 0)) : s.rows.length);
  return fit.map((s: any) => [s, size(s)]).sort((a: any[], b: any[]) => Number(!!b[0].time) - Number(!!a[0].time) || b[1] - a[1])[0][0];
}
function keyOf(s: Dict, d: string) {
  if (s.dims.includes(d)) return (r: Dict) => nameOf(r[d]);
  if (d === s.time && !['month', 'quarter', 'year'].includes(s.grain)) return (r: Dict) => Q.isoDay(r[d]) || '(empty)';
  const level = d === s.time ? s.grain : d;
  return (r: Dict) => { const t = Q.levelOf(r[s.time], level); return !t ? '(empty)' : level === 'month' ? t.slice(0, 7) : level === 'year' ? t.slice(0, 4) : level === 'quarter' ? `${t.slice(0, 4)}-Q${Math.floor((Number(t.slice(5, 7)) + 2) / 3)}` : t; };
}

// ── periods ─────────────────────────────────────────────────────────────────────────────────────
/** One end of a period: 2026 · 2026-Q3 · 2026-11 · 2026-11-30. */
function edge(text: any, end: boolean) {
  const t = String(text || '').trim(), q = /^(\d{4})-?Q([1-4])$/i.exec(t);
  if (/^\d{4}$/.test(t)) return t + (end ? '-12-31' : '-01-01');
  if (q) { const from = `${q[1]}-${String(Number(q[2]) * 3 - 2).padStart(2, '0')}-01`; return end ? monthEnd(months(from, 2)) : from; }
  if (/^\d{4}-\d\d$/.test(t) && !isNaN(ms(t + '-01'))) return end ? monthEnd(t + '-01') : t + '-01';
  if (/^\d{4}-\d\d-\d\d$/.test(t) && !isNaN(ms(t)) && plus(t, 0) === t) return t;
  throw bad('A period is { "from": "YYYY-MM-DD", "to": "YYYY-MM-DD" }; whole months may be written YYYY-MM.');
}
/** Without a period: the newest whole week, month … of the table; for daily data the period of the report, else the newest month. */
function newest(R: Dict, s: Dict) {
  if (s.grain !== 'day') { const whole = s.days.filter((d: any) => (s.grain === 'week' ? plus(d, 6) : plus(Q.shiftLevel(d, s.grain, 1), -1)) <= s.until), d = whole[whole.length - 1] || s.last; return { from: d, to: s.grain === 'week' ? plus(d, 6) : plus(Q.shiftLevel(d, s.grain, 1), -1) }; }
  const p = R.period, from = p && Q.isoDay(p.from), to = p && Q.isoDay(p.to);
  if (from && to && to >= from && ms(to) - ms(from) < 100 * 86400000 && s.days.some((d: string) => d >= from && d <= to)) return { from, to: to > s.until ? s.until : to };
  const m = s.last.slice(0, 7) + '-01'; return { from: m < s.first ? s.first : m, to: s.until };
}
/** → { from, to, notes, asked } inside what the table holds. */
function span(R: any, s: Dict, p: Dict, what: string) {
  if (!s.time) { if (p) throw bad('This table of the report has no dates: it knows only the whole period of the report. Leave "period" and "compare" out.'); return null; }
  if (!p) return Object.assign(newest(R, s), { notes: [] as any[] });
  if (typeof p !== 'object') throw bad('A period is { "from": "YYYY-MM-DD", "to": "YYYY-MM-DD" }.');
  const from = edge(p.from, false), to = edge(p.to || p.from, true), notes: any[] = [];
  if (to < from) throw bad('The period ends before it starts.');
  if (['month', 'quarter', 'year'].includes(s.grain) && (Q.levelOf(from, s.grain) !== from || Q.levelOf(plus(to, 1), s.grain) !== plus(to, 1))) throw bad(`This table has whole ${s.grain}s only, nothing shorter.`);
  if (!s.days.some((d: string) => d >= from && d <= to)) throw bad(`The report has no data for ${what} (${from} to ${to}). It holds ${s.first} to ${s.until}.`);
  const early = s.grain === 'week' ? from <= plus(s.first, -7) : from < s.first, late = to > s.until;
  if (early || late) notes.push(`Only part of ${what} is in the report: it holds ${s.first} to ${s.until}.`);
  return { from, to: late && s.grain === 'day' ? s.until : to, asked: { from, to }, notes };
}
/** The period to compare with. A month that is still running is compared with the same number of days. */
function before(R: any, s: Dict, a: any, cmp: string) {
  const what = 'the period to compare with';
  if (!s.time) throw bad('This table of the report has no dates, so nothing can be compared.');
  if (cmp && typeof cmp === 'object') return span(R, s, cmp, what);
  if (cmp !== 'previous_period' && cmp !== 'previous_year') throw bad('compare is "previous_period", "previous_year" or { "from", "to" }.');
  const year = cmp === 'previous_year', w = a.asked || a, days = Math.round((ms(a.to) - ms(a.from)) / 86400000), whole = w.from.slice(8) === '01' && plus(w.to, 1).slice(8) === '01'; let from, to;
  if (s.grain === 'week') { const n = s.days.filter((d: number) => d >= a.from && d <= a.to), back = year ? 364 : 7 * n.length; from = plus(n[0], -back); to = plus(n[n.length - 1], 6 - back); }
  else if (year || whole) {
    const n = year ? 12 : (Number(w.to.slice(0, 4)) - Number(w.from.slice(0, 4))) * 12 + Number(w.to.slice(5, 7)) - Number(w.from.slice(5, 7)) + 1, back = (d: any) => { const m = months(d, -n), day = plus(m, Number(d.slice(8)) - 1); return day > monthEnd(m) ? monthEnd(m) : day; };
    from = back(a.from); to = plus(a.to, 1).slice(8) === '01' ? monthEnd(months(a.to, -n)) : year ? back(a.to) : plus(from, days);
    if (!year && to >= a.from) to = plus(a.from, -1);
  } else { to = plus(a.from, -1); from = plus(to, -days); }
  return span(R, s, { from, to }, what);
}
const inSpan = (s: Dict, rows: any[], p: any) => (p ? rows.filter((r: Dict) => { const d = Q.isoDay(r[s.time]); return d! >= p.from && d! <= p.to; }) : rows);
function uneven(s: Dict, a: any, b: any) {
  const n = (p: Dict) => s.days.filter((d: number) => d >= p.from && d <= p.to).length;
  return s.grain === 'week' && n(a) !== n(b) ? `This period has ${n(a)} weeks, the one it is compared with has ${n(b)}: sums differ for that reason too.` : '';
}
function filtered(R: any, s: Dict, filters: any) {
  let rows = s.rows; const said: any[] = [];
  if (filters !== undefined && (filters === null || typeof filters !== 'object' || Array.isArray(filters))) throw bad('filters is { "column": ["value", …] }.');
  for (const [d, vs] of Object.entries<any>(filters || {})) {
    const of = keyOf(s, d), all = new Map<string, any>(s.rows.map((r: any) => [of(r).toLowerCase(), of(r)])), list = [].concat(vs).map((v) => clean(v).toLowerCase()), miss = list.findIndex((v) => !all.has(v));
    if (!list.length) continue;
    if (miss >= 0) { const near = [...all.values()].filter((v) => v.toLowerCase().includes(list[miss].slice(0, 4))); throw bad(`"${clean([].concat(vs)[miss])}" is not a value of ${d}. ${near.length ? 'Similar' : 'Values'}: ${(near.length ? near : [...all.values()]).slice(0, MAX_VALUES).join(', ')}.`); }
    rows = rows.filter((r: any) => list.includes(of(r).toLowerCase())); said.push({ column: d, name: label(R, d), values: list.map((v) => all.get(v)) });
  }
  return { rows, said };
}

// ── what a formula allows ───────────────────────────────────────────────────────────────────────
const inner = (t: Dict): any => (t && t.t === 'calc' ? inner(t.ast) : t);
/** Sums and counts, added, subtracted or multiplied by a constant: the parts add up to the whole. */
function linear(ast: any): any {
  const t = inner(ast); if (!t) return false;
  if (t.t === 'agg') return !t.each && (t.fn === 'sum' || t.fn === 'count');
  if (t.t === 'neg') return linear(t.a);
  if (t.t !== 'op') return false;
  if (t.op === '+' || t.op === '-') return linear(t.a) && linear(t.b);
  return t.op === '*' ? (inner(t.a).t === 'num' && linear(t.b)) || (inner(t.b).t === 'num' && linear(t.a)) : t.op === '/' && inner(t.b).t === 'num' && linear(t.a);
}
/** «a / b» or «a / b - 1», both sides adding up: { n, d }. */
function ratio(ast: any) {
  let t = inner(ast), less = false; if (t.t === 'op' && t.op === '-' && inner(t.b).t === 'num') { t = inner(t.a); less = true; }
  return t.t === 'op' && t.op === '/' && inner(t.b).t !== 'num' && linear(t.a) && linear(t.b) ? { n: t.a, d: t.b, less } : null;
}
/** A distinct count must not be added over some columns (reportmodel.js «notAcross»). */
const notAcross = (R: Dict, s: Dict, m: Dict) => [...new Set<any>(R.c.columns(m.id).flatMap((k: string | number) => (R.cols[k] && R.cols[k].notAcross) || []))].filter((k) => s.names.includes(k));
function valueOf(R: Dict, s: any, m: Dict, rows: any[]) {
  if (!rows.length || notAcross(R, s, m).some((k) => new Set(rows.map((r: Dict) => r[k])).size > 1)) return null;
  const v = R.c.value(m.id, rows); return typeof v === 'number' && isFinite(v) ? v : null;
}

// ── tables ──────────────────────────────────────────────────────────────────────────────────────
const signed = (text: string, v: number) => (v > 0 && !/^\+/.test(text) ? '+' + text : text);
const points = (m: Dict, text: string) => (m.format === 'pct' ? text.replace('%', ' pp') : text);
const direction = (v: number | null) => (v === null ? '' : Math.abs(v) < 1e-12 ? 'unchanged' : v > 0 ? 'up' : 'down');
function show(R: Dict, format: string, v: number | null, near: any[]) { return R.F.numbers({ format }, near, format === 'money' && Math.max(0, ...near.map((x: any) => Math.abs(x || 0))) < 1000 ? 'full' : 'short')(v); }
/** Above or below something: a plus sign says which. */
const compares = (R: Dict, m: Dict) => { const r = ratio(R.c.ast(m.id)); return !!(r && r.less) || /\b(vs|versus|over|under|against|growth|change|variance)\b/i.test(m.name || ''); };

/** Keeps the cells for fill(), the table for the person, and returns what the AI reads. rows: [{ id, keys, cells: { ref: { raw, text } } }] */
function keep(R: any, book: Dict, head: Dict, rows: any[], extra: Dict, how: any, heads: any) {
  const id = 't' + (book.n = (book.n || 0) + 1), cells: Dict = {}, out: any[] = [];
  for (const r of rows) {
    const o = Object.assign({ row: r.id }, r.keys);
    for (const [k, v] of Object.entries<any>(r.keys)) cells[`${id}.${r.id}.${k}`] = { raw: v, text: v, name: true };
    for (const [k, c] of Object.entries<any>(r.cells)) { if (!k.endsWith('direction')) cells[`${id}.${r.id}.${k}`] = c; o[k] = c.text; }
    out.push(o);
  }
  cells[`${id}.count`] = { raw: extra.count, text: extra.count.toLocaleString('en-US') };
  const by = Object.keys((rows[0] || {} as Dict).keys || {}), refs = Object.keys(heads);
  book.tables = Object.assign(book.tables || {}, { [id]: { cells, how, view: { columns: by.map((d) => ({ name: label(R, d) })).concat(refs.map((k) => ({ name: heads[k], num: true }))), more: extra.more_rows || 0,
    rows: rows.map((r: Dict) => ({ total: r.id === 'total' && by.length > 0, cells: by.map((d, i) => (r.id === 'total' ? (i ? '' : 'Total') : r.keys[d])).concat(refs.map((k) => (r.cells[k] ? r.cells[k].text : ''))) })) } } });
  return Object.assign({ table: id }, head, { rows: out }, extra);
}
const howOf = (R: any, ms: any[], o: any) => Object.assign({ metrics: ms.map((m: Dict) => ({ id: m.id, name: m.name, desc: m.desc || '', certified: !!m.certified })) }, o);
const range = (p: any) => (p ? `${p.from} to ${p.to}` : 'the whole report');

const tools = {
  describe(R: Dict, a?: any): Dict {
    const all = [...new Set<any>(R.sets.flatMap((s: Dict) => s.dims))], find = clean((a && a.search) || '').toLowerCase(), col = a && a.column;
    if (col !== undefined && !all.includes(col)) throw bad(`There is no column "${clean(col)}". Columns: ${all.join(', ')}.`);
    const values = (d: any) => { const v = [...new Set<any>(R.sets.filter((s: Dict) => s.dims.includes(d)).flatMap((s: Dict) => s.rows.map((r: Dict) => nameOf(r[d]))))].filter((x) => !find || x.toLowerCase().includes(find)).sort(); return { values: v.slice(0, MAX_VALUES), more_values: v.length > MAX_VALUES ? v.length - MAX_VALUES : undefined }; };
    if (col !== undefined) return Object.assign({ column: col, name: label(R, col) }, values(col));
    const timed = R.sets.filter((s: Dict) => s.time), of = (m: any) => [...new Set<any>(R.sets.filter((s: any) => holds(R, s, [m])).flatMap((s: Dict) => s.dims))];
    return { report: R.title, scope: R.scope || undefined, notes: R.notes || undefined,
      data: timed.length ? [...new Map<string, any>(timed.map((s: Dict) => [`${s.grain} ${s.first} ${s.until}`, { from: s.first, until: s.until, smallest_period: s.grain, without_period: range(newest(R, s)), time_columns: levelsOf(s) }])).values()] : 'no dates: the numbers are about the whole period of the report',
      report_period: R.period ? `${R.period.from} to ${R.period.to}` : undefined,
      metrics: R.metrics.map((m: Dict) => { const mine = of(m); return { id: m.id, name: m.name, meaning: m.desc || undefined, unit: m.format === 'money' ? R.currency || 'money' : m.format === 'pct' ? 'percent' : LOOK.isDuration(m.format) ? 'time (h:mm)' : 'number', better: m.good || undefined, only_by: mine.length < all.length ? mine : undefined }; }),
      columns: all.map((d) => Object.assign({ id: d, name: label(R, d), meaning: (R.cols[d] || {} as Dict).desc }, values(d))) };
  },

  calculate(R: Dict, a: any, book: any) {
    const list = [...new Set([].concat(a.metrics || []))].map((id) => metric(R, id)); if (!list.length || list.length > 6) throw bad('Select 1 to 6 metrics.');
    const by = [...new Set([].concat(a.by || []).map(String))]; if (by.length > 2) throw bad('Group by at most 2 columns.');
    const s = tableFor(R, list, by.concat(Object.keys(a.filters || {}))), of = by.map((d) => keyOf(s, d)), f = filtered(R, s, a.filters), p = span(R, s, a.period, 'this period'), notes = p ? p.notes.slice() : [];
    const cmp = a.compare ? before(R, s, p, a.compare) : null; if (cmp) notes.push(...cmp.notes, uneven(s, p, cmp));
    const times = levelsOf(s).concat(s.time || []); if (cmp && by.some((d) => times.includes(d) && !s.dims.includes(d))) throw bad('A comparison cannot be grouped by time. Ask for both periods without "compare".');
    const now = inSpan(s, f.rows, p), then = cmp ? inSpan(s, f.rows, cmp) : [], groups = new Map();
    for (const [rows, side] of [[now, 'a'], [then, 'b']] as [Dict[], 'a' | 'b'][]) for (const r of rows) { const keys = of.map((g) => g(r)), k = JSON.stringify(keys); if (!groups.has(k)) groups.set(k, { keys, a: [] as any[], b: [] as any[] }); groups.get(k)[side].push(r); }
    const vals = (rows: any) => list.map((m) => valueOf(R, s, m, rows)), all = { v: vals(now), b: vals(then) };
    let rows = by.length ? [...groups.values()].map((g) => ({ keys: g.keys, v: vals(g.a), b: vals(g.b) })) : [];
    list.forEach((m, i) => { const no = notAcross(R, s, m); if (no.length && now.length && (by.length ? rows.every((r) => r.v[i] === null) : all.v[i] === null)) throw bad(`${m.id} counts things once and cannot be added up across ${no.join(', ')}. Group by it, or filter to one value.`); });
    const partial = partOnly(R, s, list, f.said, p, now); if (partial) notes.push(partial);
    const at = (ref: any, what: string) => {
      const [id, part] = String(ref || '').split('.'), i = list.findIndex((m) => m.id === id);
      if (i < 0 || (part && !['change', 'change_pct', 'previous'].includes(part))) throw bad(`${what} uses one of the metrics asked for, or <metric>.change or <metric>.change_pct.`);
      if (part && !cmp) throw bad(`${what} by a change needs "compare".`);
      return (r: Dict) => { const x = r.v[i], y = r.b[i]; return !part ? x : part === 'previous' ? y : x === null || y === null ? null : part === 'change' ? x - y : y ? (x - y) / Math.abs(y) : null; };
    };
    if (a.where) {
      const op = ({ '<': (x: number, y: number) => x < y, '>': (x: number, y: number) => x > y, '<=': (x: number, y: number) => x <= y, '>=': (x: number, y: number) => x >= y } as Dict)[a.where.op];
      if (!op || typeof a.where.value !== 'number') throw bad('where is { "metric": …, "op": "<" | ">" | "<=" | ">=", "value": number }. 5% is written 0.05.');
      const g = at(a.where.metric, 'where'); rows = rows.filter((r) => g(r) !== null && op(g(r), a.where.value));
    }
    const timed = by.length && times.includes(by[0]) && !s.dims.includes(by[0]), sort = a.sort || (timed ? null : { metric: list[0].id, order: 'desc' });
    if (sort) { const g = at(sort.metric, 'sort'), o = sort.order === 'asc' ? 1 : -1; rows.sort((x, y) => (g(x) === null ? 1 : 0) - (g(y) === null ? 1 : 0) || o * (g(x) - g(y))); }
    else rows.sort((x, y) => (x.keys[0] < y.keys[0] ? -1 : x.keys[0] > y.keys[0] ? 1 : 0));
    const count = rows.length, limit = Number(a.limit) >= 1 ? Math.min(Math.floor(Number(a.limit)), MAX_ROWS) : MAX_ROWS; rows = rows.slice(0, limit);
    if (by.length && (a.where || count > rows.length) && !partial) notes.push('The row "total" counts every group, also those not listed.');
    const heads: Dict = {};
    const cells = (r: Dict) => {
      const o: Dict = {}, put = (k: string, head: string, raw: number | null, text: any) => { o[k] = { raw, text }; heads[k] = head; };
      list.forEach((m, i) => {
        const near = r === all ? [r.v[i], r.b[i]] : rows.flatMap((x) => (cmp ? [x.v[i], x.b[i]] : [x.v[i]])), v = r.v[i], b = r.b[i];
        put(m.id, m.name, v, compares(R, m) && v !== null ? signed(show(R, m.format, v, near), v) : show(R, m.format, v, near));
        if (cmp) {
          const d = v === null || b === null ? null : v - b, pct = d === null || !b ? null : d / Math.abs(b);
          put(m.id + '.previous', 'Before', b, show(R, m.format, b, near));
          put(m.id + '.change', 'Change', d, d === null ? '—' : points(m, signed(show(R, m.format, d, [d]), d)));
          if (m.format !== 'pct') put(m.id + '.change_pct', 'Change %', pct, pct === null ? '—' : signed(show(R, 'pct', pct, [pct]), pct));
          o[m.id + '.direction'] = { raw: direction(d), text: direction(d) };
        }
        if (a.share && r !== all && !partial && v !== null && all.v[i] && linear(R.c.ast(m.id))) put(m.id + '.share', 'Share', v / all.v[i], show(R, 'pct', v / all.v[i], [v / all.v[i]]));
      });
      return o;
    };
    const out = rows.map((r, i) => ({ id: 'r' + (i + 1), keys: Object.fromEntries(by.map((d, k) => [d, r.keys[k]])), cells: cells(r) }));
    if (!partial) out.push({ id: 'total', keys: {} as Dict, cells: cells(all) });
    if (!out.length) throw bad('No rows match. Say so, or change the filters.');
    const how = howOf(R, list, { by: by.map((d) => label(R, d)), period: p && { from: p.from, to: p.to }, compared: cmp && { from: cmp.from, to: cmp.to }, filters: f.said.map((x) => ({ name: x.name, values: x.values })), where: a.where && count !== groups.size ? `${count} of ${groups.size} rows match the condition` : '' });
    return keep(R, book, { metrics: list.map((m) => m.id), by, period: range(p), compared_with: cmp ? range(cmp) : undefined, filters: a.filters, where: a.where }, out,
      { count: by.length ? count : 1, more_rows: count > rows.length ? count - rows.length : undefined, note: notes.filter(Boolean).join(' ') || undefined }, how, heads);
  },

  contribution(R: Dict, a: Dict, book: any) {
    const m = metric(R, a.metric), d = String(a.by || ''), s = tableFor(R, [m], [d].concat(Object.keys(a.filters || {}))), ast = R.c.ast(m.id), nd = ratio(ast);
    if (!s.dims.includes(d)) throw bad('Contribution needs a column such as a region or a category, not time.');
    if (!nd && !linear(ast)) throw bad(`${m.id} cannot be split into contributions. Use calculate with "compare" and group by ${d}.`);
    const of = keyOf(s, d), f = filtered(R, s, a.filters), p = span(R, s, a.period, 'this period'), cmp = before(R, s, p, a.compare || 'previous_period'), now = inSpan(s, f.rows, p), then = inSpan(s, f.rows, cmp);
    const no = notAcross(R, s, m); if (no.length) throw bad(`${m.id} counts things once and cannot be added up across ${no.join(', ')}, so it has no contributions.`);
    const part = (t: any, rows: any) => (rows.length ? Number(Q.evalAst(t, rows)) || 0 : 0), v1 = valueOf(R, s, m, now), v0 = valueOf(R, s, m, then); if (v1 === null || v0 === null) throw bad('One of the two periods has no value for this metric.');
    const gap = v1 - v0, R0 = nd && part(nd.n, then) / part(nd.d, then), D1 = nd && part(nd.d, now), D0 = nd && part(nd.d, then);
    const list = [...new Set(now.concat(then).map(of))].map((k) => {
      const x = now.filter((r: any) => of(r) === k), y = then.filter((r: any) => of(r) === k);
      // A ratio: what the member adds through its own rate and through its weight. The parts add up to the change of the whole.
      return { k, a: valueOf(R, s, m, x), b: valueOf(R, s, m, y), c: nd ? (part(nd.n, x) - R0! * part(nd.d, x)) / D1! - (part(nd.n, y) - R0! * part(nd.d, y)) / D0! : part(ast, x) - part(ast, y) };
    }).sort((x, y) => (gap < 0 ? 1 : -1) * (x.c - y.c));
    const near = list.flatMap((x) => [x.a, x.b]), cs = list.map((x) => x.c), partial = partOnly(R, s, [m], f.said, p, now);
    const row = (id: string, keys: Dict, x: number | null, y: number | null, c: number) => { const n = id === 'total' ? [x, y] : near; return { id, keys, cells: { value: { raw: x, text: show(R, m.format, x, n) }, previous: { raw: y, text: show(R, m.format, y, n) }, contribution: { raw: c, text: points(m, signed(show(R, m.format, c, cs), c)) },
      share_of_change: { raw: gap ? c / gap : null, text: gap ? show(R, 'pct', c / gap, [c / gap]) : '—' }, direction: { raw: direction(c), text: direction(c) } } }; };
    const shown = list.slice(0, MAX_ROWS), out = shown.map((x, i) => row('r' + (i + 1), { [d]: x.k }, x.a, x.b, x.c)).concat([row('total', {}, v1, v0, gap)]);
    const note = ['The contributions add up to the change of the total. The rows that explain the change come first.', gap && cs.some((c) => c / gap > 1) ? 'Parts pull in both directions here, so a share can be above 100%: give the amounts, not the shares.' : '', partial, ...p!.notes, ...cmp!.notes, uneven(s, p, cmp)].filter(Boolean).join(' ');
    return keep(R, book, { metric: m.id, by: d, period: range(p), compared_with: range(cmp), filters: a.filters }, out, { count: list.length, more_rows: list.length > shown.length ? list.length - shown.length : undefined, note },
      howOf(R, [m], { by: [label(R, d)], period: { from: p!.from, to: p!.to }, compared: { from: cmp!.from, to: cmp!.to }, filters: f.said.map((x) => ({ name: x.name, values: x.values })), where: '' }), { value: m.name, previous: 'Before', contribution: 'Contribution', share_of_change: 'Share of change' });
  }
};
/** A table with fewer amounts than another table of the report for the same period is a list such as «top 10»: no total, no share. */
function partOnly(R: Dict, s: Dict, list: any[], filters: any[], p: any, now: any) {
  const k = M.aggs(R.c.ast(list[0].id)).filter((x: Dict) => x.fn === 'sum').map((x: Dict) => x.col)[0]; if (!k || (R.cols[k] || {} as Dict).notAcross) return '';
  const sum = (rows: any[]) => Math.abs(rows.reduce((n: number, r: Dict) => n + (Number(r[k]) || 0), 0)), mine = sum(now);
  const other = R.sets.some((x: Dict) => x !== s && x.time && s.time && x.names.includes(k) && filters.every((f: Dict) => x.dims.includes(f.column)) && x.first <= p.from && x.until >= p.to && (x.grain === s.grain || (p.from.slice(8) === '01' && plus(p.to, 1).slice(8) === '01' && x.grain !== 'week' && s.grain !== 'week'))
    && !(R.cols[k] || {} as Dict).notAcross && sum(inSpan(x, x.rows.filter((r: Dict) => filters.every((f: Dict) => f.values.includes(nameOf(r[f.column])))), p)) > mine * 1.005);
  return other ? 'This table of the report holds only part of the rows (for example a list of the largest). Say so, and do not present it as the whole.' : '';
}

// ── sentences ───────────────────────────────────────────────────────────────────────────────────
/** Digits an AI may type: dates, names of rows, and numbers that stand in the question. */
const MONTH = '(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*';
const DATES = [new RegExp(`\\b\\d{1,2}(?:st|nd|rd|th)?\\s*(?:[-–]|to|until|and)\\s*\\d{1,2}(?:st|nd|rd|th)?\\s+${MONTH}\\b`, 'gi'), /\b\d{1,2}\s*[-–]\s*\d{1,2}\/20\d\d\b/g, /\b\d{4}-\d\d(?:-\d\d)?\b/g, /\b\d{1,2}\/\d{1,2}(?:\/\d{4})?\b/g, /\b\d{1,2}\/20\d\d\b/g, new RegExp(`\\b\\d{1,2}(?:st|nd|rd|th)?(?:\\s*[-–]\\s*\\d{1,2})?\\s+${MONTH}\\b`, 'gi'),
  new RegExp(`\\b${MONTH}\\s+\\d{1,2}(?:\\s*[-–]\\s*\\d{1,2})?\\b(?!\\d)`, 'gi'), /(?<!\p{L})(?:tháng|ngày|tuần|quý|T)\s*\d{1,2}(?:\s*(?:[-–,]|đến|và|tới)\s*(?:tháng\s*)?\d{1,2})*(?!\d)/giu, /\bQ[1-4]\b/gi, /\b20\d\d\b/g, /(?:20\d\d\s*年|\d{1,2}\s*[月日年분기월일])/g];
/** Amounts written as words are numbers too; «tỷ lệ» (rate) and «phần trăm» (percent) are not amounts. */
const WORDS = /(?<!\p{L})(?:hundreds?|thousands?|millions?|billions?|halved|doubled|tripled|twice|threefold|half of|two thirds|a third of|gấp đôi|gấp ba|gấp bốn|một nửa|(?<!phần\s+)trăm|nghìn|ngàn|triệu|t[ỷỉ](?!\s*(?:lệ|suất|số|giá|trọng)))(?!\p{L})/giu;
const numbersIn = (t: string) => String(t || '').match(/\p{Nd}+(?:[.,]\p{Nd}+)*/gu) || [];
function cellsOf(book: Dict) { return Object.values<any>(book.tables || {}).flatMap((t) => Object.values<any>(t.cells)); }
function fill(book: any, question: any, text: string) {
  const used: any[] = [], unknown: string[] = [], t = String(text || '').replace(/\p{C}+/gu, ' '); let plain = t;
  const shown = t.replace(/\{([^{}]+)\}/g, (all, ref) => {
    const [name, how] = ref.split('|').map((x: string) => x.trim()), table = Object.hasOwn(book.tables || {}, name.split('.')[0]) ? book.tables[name.split('.')[0]] : null, c = table && Object.hasOwn(table.cells, name) ? table.cells[name] : null;
    if (!c || (how && how !== 'abs')) { unknown.push(all + (/direction$/.test(name) ? ' (write the word yourself, in the language of the question)' : '')); return all; }
    used.push({ ref: name, table: name.split('.')[0], raw: c.raw, text: c.text, name: !!c.name }); plain = plain.replace(all, () => (c.name ? c.text : '#')); return how === 'abs' ? c.text.replace(/^[+−-]/, '') : c.text;
  });
  let rest = t.replace(/\{[^{}]*\}/g, ' ');
  for (const n of [...new Set(cellsOf(book).filter((c) => c.name && /\p{L}/u.test(c.text) && /\p{Nd}/u.test(c.text)).map((c) => c.text))].sort((a, b) => b.length - a.length)) rest = rest.split(n).join(' ');
  for (const re of DATES) rest = rest.replace(re, ' ');
  const allowed = new Set(numbersIn(question)), asked = String(question || '').toLowerCase();
  return { shown: shown.trim(), plain: plain.trim(), used, unknown, typed: numbersIn(rest).filter((n) => !allowed.has(n)).concat((rest.match(WORDS) || []).filter((w) => !asked.includes(w.toLowerCase()))) };
}

// ── the language of the question ────────────────────────────────────────────────────────────────
const VIET = /[ăâđêôơưạảấầẩẫậắằẳẵặẹẻẽếềểễệỉịọỏốồổỗộớờởỡợụủứừửữựỳỵỷỹ]/giu;
const PLAIN_VIET = /(?<!\p{L})(?:doanh thu|bao nhieu|cua hang|so voi|tai sao|vi sao|the nao|thang nay|thang truoc|loi nhuan|chi phi|vung nao|nganh hang|nam ngoai|la gi|giam|tang)(?!\p{L})/iu;
const ENGLISH = /(?<!\p{L})(?:the|what|which|how|why|who|when|where|is|are|was|were|did|does|show|compare|list|give|of|by|for|and|than|this|last|most|top|sales|total)(?!\p{L})/giu;
/** Vietnamese · English · Japanese · Korean · Chinese, or '' when it cannot be told (a few names, another language). */
function language(text: string) {
  const t = String(text || '');
  if (/\p{Script=Hangul}/u.test(t)) return 'Korean';
  if (/[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(t)) return 'Japanese';
  if (/\p{Script=Han}/u.test(t)) return 'Chinese';
  if ((t.match(VIET) || []).length >= 2 || PLAIN_VIET.test(t)) return 'Vietnamese';
  return (t.match(ENGLISH) || []).length ? 'English' : '';
}
/** Is this answer in another language than `wanted`? Names of stores and metrics do not count. */
function otherLanguage(text: any, wanted: string, book: any, names: any) {
  let t = String(text || '').replace(/\{[^{}]*\}/g, ' ');
  for (const n of (names || []).concat(cellsOf(book || {}).filter((c) => c.name).map((c) => c.text)).filter((x: any) => x && x.length > 1).sort((a: any, b: any) => b.length - a.length)) t = t.split(n).join(' ');
  const n = (t.match(VIET) || []).length, words = (t.match(/\p{L}+/gu) || []).length; if (!wanted || words < 4) return false;
  if (wanted === 'Vietnamese') return n < 2;
  if (wanted === 'English') return n > 2 || /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(t);
  return language(t) !== wanted;
}
export { open, tools, fill, language, otherLanguage, MAX_ROWS };
