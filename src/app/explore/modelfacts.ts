// modelfacts.ts — further fact tables of a model, checked when it is saved (query/facts.js asks and joins them).
//
// The owner says which column of the new table holds what a field of the model holds. Before that is believed, the source is
// asked: do the types match, are the values the same ones (a store code against a store name matches nothing), and is a date
// column really kept by day? A target dated the 1st of each month, called «by day», would show a month's target on one day.

import type { Dict } from '../types/core.js';
import E = require('../query/engine.js');
import Q = require('../query/sql.js');
import F = require('../query/facts.js');

const LIST = 5000, TYPE: Dict = { number: 'a number', string: 'text', date: 'a date', boolean: 'TRUE or FALSE' };
const START = 'year quarter month week'.split(' ');
/** The coarsest level whose first days (or last days) are all these dates; «day» when there is none, or too few to tell.
 *  few: one or two dates that both start a month are taken for months. Asked by month a table is never wrong, by day it may be. */
function levelIn(days: any[], few?: any) {
  if (!days.length || (days.length < 3 && !few)) return 'day';
  const last = (d: any, lv: string) => E.shiftLevel(E.shiftLevel(E.levelOf(d, lv), lv, 1), 'day', -1);
  return START.filter((lv) => !few || days.length > 2 || lv === 'month').find((lv) => days.every((d: any) => E.levelOf(d, lv) === d) || days.every((d: any) => last(d, lv) === d)) || 'day';
}
/** «Sunday», when all these dates are one: they may begin a week or end it, and Dixi's weeks begin on Monday. */
function weekdayIn(days: any[]) {
  const at = [...new Set(days.map((d: string) => new Date(d + 'T00:00:00Z').getUTCDay()))];
  return days.length > 2 && at.length === 1 && at[0] !== 1 ? 'Sunday Monday Tuesday Wednesday Thursday Friday Saturday'.split(' ')[at[0]] : undefined;
}
const finer = (level: any, than: string) => !F.FITS[than].includes(level);
/** The name a further table's fields begin with; the same rule in models-facts.client.js. */
const aliasOf = (t: any) => String(t).toLowerCase().replace(/^(fact|fct|f)_+/, '');

/**
 * h = { user, t, k, conn, main (source of the main table), columns (fields of the main and dimension tables), joins, dateFilter, existing, taken (aliases),
 *       discover(source), run(sql, max) → rows, lint, aliasOf, guessName, sameType }
 * list = [{ alias?, label?, source, map: [{ col, src, level? }] }]
 * → { facts, cols (their columns, for models.js mergeCols), factDates (the dates of the main table: mainDates) }
 */
async function check(h: Dict, list: any) {
  const out: any = [], cols: any[] = [], taken = new Set([...h.taken, 'f']), byName = new Map<string, any>(h.columns.map((c: Dict) => [c.name, c])), used = new Set<any>();
  if (list.length > F.MAX_FACTS) throw new Error(`A model can have at most ${F.MAX_FACTS} further fact tables.`);
  for (const f0 of list) {
    const s = (f0 && f0.source) || {}, source = s.kind === 'sql' ? { kind: 'sql', sql: String(s.sql || '').trim() } : { kind: 'table', schema: String(s.schema || (h.main.kind === 'table' ? h.main.schema : '') || ''), table: String(s.table || '') };
    if (source.kind === 'sql') h.lint(source.sql, h.t); else if (!source.table) throw new Error('Select a source table for each further fact table.');
    const id = JSON.stringify(source);
    if (used.has(id) || id === JSON.stringify(h.main.kind === 'sql' ? { kind: 'sql', sql: h.main.sql } : { kind: 'table', schema: h.main.schema, table: h.main.table })) throw new Error(`"${source.table || 'This SELECT'}" is already in the model. Select another table.`);
    if (h.joins.some((j: Dict) => source.kind === 'table' && j.schema === source.schema && j.table === source.table)) throw new Error(`"${source.table}" is already a dimension table of this model. Select another table.`);
    used.add(id);
    const label = String((f0 && f0.label) || (source.table ? h.guessName(source.table.replace(/^(fact|fct|f)_+/i, '')) : `Table ${out.length + 2}`)).trim().slice(0, 60);
    if (out.some((x: Dict) => x.label.toLowerCase() === label.toLowerCase())) throw new Error(`Two tables are named "${label}". Rename one of them.`);
    const base = h.aliasOf((f0 && f0.alias) || aliasOf(source.table || label)); let alias = base, n = 2;
    while (taken.has(alias)) alias = base.slice(0, 21) + '_' + n++;
    taken.add(alias);
    const old = h.existing && (h.existing.facts || []).find((x: Dict) => x.alias === alias && JSON.stringify(x.source) === id);
    let mine = old ? h.existing.columns.filter((c: Dict) => c.fact && c.t === alias).map((c: Dict) => ({ name: c.src, type: c.srcType || c.type, time: c.time })) : [];
    if (!mine.length) mine = await h.discover(source);
    const mineBy = new Map<string, any>(mine.map((c: Dict) => [c.name, c])), seen = new Set<any>();
    const map = (Array.isArray(f0.map) ? f0.map : []).slice(0, 30).map((p: Dict) => ({ col: String((p && p.col) || ''), src: String((p && p.src) || ''), level: E.LEVELS.includes(p && p.level) ? p.level : undefined })).filter((p: Dict) => p.col || p.src);
    if (!map.length) throw new Error(`"${label}": match at least one of its columns to a field of the model, such as the store or the date.`);
    for (const p of map) {
      const c = byName.get(p.col), d = mineBy.get(p.src);
      if (!c) throw new Error(p.col ? `"${label}": the model has no field "${p.col.slice(0, 60)}".` : `"${label}": select the field of the model that "${p.src.slice(0, 60)}" matches.`);
      if (!d) throw new Error(p.src ? `"${label}" has no column "${p.src.slice(0, 60)}".` : `"${label}": select the column that matches "${c.label || c.name}".`);
      if (seen.has(p.col)) throw new Error(`"${label}": "${c.label || c.name}" is matched twice. Keep one column.`);
      seen.add(p.col);
      if (c.type === 'date' ? d.type !== 'date' && !(h.t === 'dixi' && d.type === 'string') : !h.sameType(c.type, d.type)) throw new Error(`"${label}": "${c.label || c.name}" is ${TYPE[c.type]} and "${p.src}" is ${TYPE[d.type]}. Use a SELECT that converts one of them.`);
      if (c.type !== 'date') delete p.level;
    }
    if (h.dateFilter && !seen.has(h.dateFilter)) throw new Error(`"${label}": match a column to "${(byName.get(h.dateFilter) || {} as Dict).label || h.dateFilter}", the required date filter of this model. Without it, "${label}" could never be used.`);
    // Asked again only when the table, a match or what it is compared with changed.
    const keyOf = (m: any[]) => JSON.stringify([source, m.map((p: Dict) => [p.col, p.src, p.level || '']), h.main, h.joins.map((j: Dict) => [j.alias, j.schema, j.table, j.on])]);
    let checked = old && old.checked && old.checked.keys === keyOf(map) ? old.checked : null;
    if (!checked) checked = { at: Date.now(), map: await askAll(h, label, source, map, byName, mineBy) };
    map.forEach((p: Dict, i: string | number) => { const lv = checked.map[i].level; if (lv) p.level = lv; else delete p.level; });
    checked.keys = keyOf(map);
    out.push({ alias, label, source, map, checked });
    const matched = new Set<any>(map.map((p: Dict) => p.src));
    for (const c of mine) {
      const measure = c.type === 'number' && !matched.has(c.name) && !/(^|_)(id|code|year|month|day|zip|postal|phone)$/i.test(c.name);
      cols.push({ name: alias + '__' + c.name, type: c.type, time: c.time, t: alias, src: c.name, fact: true, lock: matched.has(c.name), label: (label + ' · ' + h.guessName(c.name)).slice(0, 80), hide: !measure });
    }
  }
  return { facts: out, cols, factDates: await mainDates(h, out) };
}

/** Distinct values of one column of a table, at most LIST. A large main table (required date filter): only what `filters` lets through. */
async function valuesOf(h: Dict, large: Dict, src: any, c: Dict, level: string | undefined, filters: any) {
  const q = Q.compileView(h.t, h.k, { source: src, columns: filters && large.name !== c.name ? [c, Object.assign({}, large, { hidden: false, label: undefined })] : [c], calcs: [] as any[] }, { dims: [{ col: c.name, level }], measures: [{ fn: 'count' }], filters }, { today: h.today });
  return (await h.run(q.sql, q.max)).map((r: any[]) => r[0]).filter((v: string | null | undefined) => v !== null && v !== undefined && v !== '');
}
const largeOf = (h: Dict) => h.columns.find((x: Dict) => x.name === h.dateFilter && !x.t);           // a large main table is read for the last year only

/** The main table can be the coarse one (targets first, sales added): the level of each of its dates that a further table shares,
 *  or that finds the days of a calendar table → { keys, at, levels: { col: 'month' }, found: [{ col, level?, weekday?, values }] } */
async function mainDates(h: Dict, facts: any[]) {
  const used = new Set(facts.flatMap((f: Dict) => f.map.map((p: Dict) => p.col)).concat(h.joins.flatMap((j: Dict) => j.on.map((p: Dict) => p.fact)))), cols = h.columns.filter((c: Dict) => c.type === 'date' && !c.t && used.has(c.name));
  const keys = JSON.stringify([h.main, h.dateFilter, cols.map((c: Dict) => c.name)]), old = h.existing && h.existing.factDates, large = largeOf(h);
  if (old && old.keys === keys && old.found.every((x: Dict) => x.values > 2)) return old;                  // one or two dates tell little: looked at again on every save
  const out = { keys, at: Date.now(), levels: {} as Dict, found: [] as any[] };
  for (const c of cols) {
    const read = async (from: string) => [...new Set<any>((await valuesOf(h, large, h.main, { name: c.name, type: 'date' }, 'day', from && [{ col: large.name, op: 'span', from }])).map((v: any) => E.isoDay(v)).filter(Boolean))].sort();
    let days = await read(large && E.addDate(E.isoDay(h.today)!, 'year', -1)); if (large && days.length < 3) days = await read(E.addDate(E.isoDay(h.today)!, 'year', -5));       // one value per year
    const level = levelIn(days, true), weekday = weekdayIn(days);
    if (level !== 'day') out.levels[c.name] = level;
    if (level !== 'day' || weekday) out.found.push(Object.assign({ col: c.name, values: days.length }, level !== 'day' ? { level } : {}, weekday && (level === 'week' || level === 'day') ? { weekday } : {}));
  }
  return out;
}

/** What the source says about each match → [{ col, src, level?, weekday?, from?, to?, values, unknown?, examples? }] */
async function askAll(h: Dict, label: any, source: any, map: any, byName: any, mineBy: any) {
  const out: any[] = [], large = largeOf(h), list = (src: any, c: any, level?: string | undefined, filters?: any) => valuesOf(h, large, src, c, level, filters);
  for (const p of map) {
    const c = byName.get(p.col), d = mineBy.get(p.src), name = c.label || c.name;
    if (c.type === 'date') {
      const vs = await list(source, { name: d.name, type: d.type }, d.type === 'date' ? 'day' : undefined), bad = vs.find((v: any) => !E.isoDay(v));
      if (bad !== undefined) throw new Error(`"${label}": "${p.src}" holds values that are not days, e.g. "${String(bad).slice(0, 30)}". Use a SELECT that turns it into a date.`);
      const days = [...new Set<any>(vs.map((v: any) => E.isoDay(v)))].sort(), short = vs.some((v: any) => String(v).length === 7), found = levelIn(days), real = found === 'day' && short ? 'month' : found, said = p.level || (real === 'day' ? levelIn(days, true) : real);
      if (p.level && finer(p.level, real)) throw new Error(`"${label}" has one "${p.src}" per ${real}, so it cannot be used by ${p.level}. Set "One value per" to ${(E.LEVEL_NAME as Dict)[real]}.`);
      const weekday = said === 'week' || said === 'day' ? weekdayIn(days) : undefined;
      out.push(Object.assign({ col: p.col, src: p.src, level: said === 'day' ? undefined : said, values: days.length, from: days[0], to: days[days.length - 1] }, weekday ? { weekday } : {}));
      continue;
    }
    // Compared with the shortest list that is complete: the key of a dimension table, else the main table's own values.
    const j = h.joins.find((x: Dict) => (c.t ? x.alias === c.t : x.on.length === 1 && x.on[0].fact === c.name));
    const ref = j ? { src: { kind: 'table', schema: j.schema, table: j.table }, c: { name: c.t ? c.src : j.on[0].dim, type: c.type } } : { src: h.main, c: { name: c.name, type: c.type }, recent: !!large };
    const mine = await list(source, { name: d.name, type: c.type }), there = await list(ref.src, ref.c, undefined, ref.recent ? [{ col: large.name, op: 'rel', rel: 'l12' }] : undefined);
    const say = (v: any) => { const x = F.norm(v, c.type); return F.FOLDS.has(h.t) ? F.fold(x) : x; }, have = new Set<any>(there.map(say)), whole = there.length < LIST && mine.length < LIST && !ref.recent, off = mine.filter((v: any) => !have.has(say(v)));
    if (whole && there.length && mine.length && off.length === mine.length) throw new Error(`"${label}": no value of "${p.src}" exists in "${name}" (e.g. ${off.slice(0, 3).map((v: any) => String(v).slice(0, 40)).join(', ')}). Match another column.`);
    out.push(Object.assign({ col: p.col, src: p.src, values: mine.length }, whole ? { unknown: off.length, examples: off.slice(0, 3).map((v: any) => String(v).slice(0, 40)) } : {}));
  }
  return out;
}
export { check, levelIn, weekdayIn };
