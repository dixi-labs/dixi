// query/reconcile.ts — old numbers against new numbers, cell by cell (the report migration design notes, section 6).
//
// The old side is a table a person exported from another tool: identifying columns (month, region) and number columns. The new
// side is a dataset of the Dixi report. Nothing here reads files or knows about reports: compare.js does that.
//
//   readTable(rows)                → { columns, rows, filters }     the export without its title, notes and empty lines
//   suggest(table, sets, metrics)  → a map: which old column is which new column or metric
//   compare(table, map, set, calc) → { cells, counts, causes, … }   calc(measure, rows) → the new number
//
// A cell is «match», «rounding» (within the rounding of the number as it was written), «different», «missing» (only the old
// side has it), «extra» (only the new side) or «none» (nothing to compare with: counted, never called a match).

import type { Dict, Fn } from '../types/core.js';
const fold = (s: any) => String(s == null ? '' : s).normalize('NFC').replace(/[\s\u00a0\u202f]+/g, ' ').trim().toLowerCase();
const plain = (s: string) => fold(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd');
const words = (s: any) => plain(s).replace(/[^a-z0-9%]+/g, ' ').trim();
const empty = (v: any) => v === null || v === undefined || String(v).trim() === '';
const TOTAL = /^(grand )?total$|^tong( cong)?$/;

// ── numbers as people write them ────────────────────────────────────────────────────────────────
const UNITS: Dict = { k: 1e3, thousand: 1e3, m: 1e6, mn: 1e6, mil: 1e6, million: 1e6, tr: 1e6, trieu: 1e6, bn: 1e9, b: 1e9, billion: 1e9, ty: 1e9 };
const NUM = /^([-+−–]?)\s*(?:[$€£¥₫₩฿]|usd|vnd|eur)?\s*([-+−–]?)\s*(\d[\d.,'\s\u00a0\u202f]*|[.,]\d+)\s*(%|[a-zà-ỹ]+)?\.?\s*(?:[$€£¥₫₩฿]|usd|vnd|eur|đ)?$/i;
const decimals = (n: number) => { const m = /(?:\.(\d+))?(?:e([-+]?\d+))?$/.exec(String(n)); return Math.max(0, (m![1] || '').length - Number(m![2] || 0)); };
/** Which character is the decimal sign of a column: read from all its values, because «1.234» alone says nothing. */
function decimalOf(values: string[]) {
  let dot = false, comma = false;
  for (const v of values) {
    if (typeof v !== 'string') continue;
    const s = v.replace(/[^\d.,]/g, ''), d = s.lastIndexOf('.'), c = s.lastIndexOf(',');
    if (d >= 0 && c >= 0) return d > c ? '.' : ',';
    const thousands = (ch: string) => new RegExp(`^\\d{1,3}(\\${ch}\\d{3})+$`).test(s);
    if (c >= 0 && !thousands(',')) comma = true;
    if (d >= 0 && !thousands('.')) dot = true;
    if ((s.match(/\./g) || []).length > 1) return ',';
    if ((s.match(/,/g) || []).length > 1) return '.';
  }
  return comma && !dot ? ',' : '.';
}
/** «1.2M», «(3,400)», «12.5%» → { v, step }: step is the size of the last digit written. null when it is not a number. */
function number(x: any, decimal?: string | undefined) {
  if (typeof x === 'number') return Number.isFinite(x) ? { v: x, step: 10 ** -decimals(x) } : null;
  if (typeof x === 'boolean' || empty(x)) return null;
  let s = String(x).trim(), neg = false;
  if (s.length > 200) return null;                                // no amount is this long
  s = s.replace(/[\s\u00a0\u202f]+/g, ' ');                       // NUM tries every way to share out a row of spaces: with hundreds it takes seconds
  const p = /^\((.*)\)$/.exec(s); if (p) { neg = true; s = p[1].trim(); }
  const m = NUM.exec(s); if (!m) return null;
  if (/[-−–]/.test(m[1] + m[2])) neg = !neg;
  let mul = 1;
  if (m[4] === '%') mul = 0.01;
  else if (m[4]) { const u = plain(m[4]); if (u === 'd' || u === 'dong') mul = 1; else if (UNITS[u]) mul = UNITS[u]; else return null; }
  const dec = decimal || '.', digits = m[3].replace(/['\s\u00a0\u202f]/g, '').split(dec === ',' ? '.' : ',').join('');
  const parts = digits.split(dec); if (parts.length > 2) return null;
  const v = Number(parts.join('.')); if (!Number.isFinite(v)) return null;
  const places = (parts[1] || '').length;
  return { v: Number(((neg ? -v : v) * mul).toPrecision(15)), step: 10 ** -places * mul };
}

// ── dates as people write them ──────────────────────────────────────────────────────────────────
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const FULL = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const monthNo = (w: string) => { const i = MONTHS.indexOf(w.slice(0, 3)); return i >= 0 && (w === MONTHS[i] || w === 'sept' || FULL[i] === w) ? i + 1 : 0; };
const real = (y: number, m: number, d: number | undefined) => { const t = new Date(Date.UTC(y, m - 1, d)); return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d; };
const day = (y: number, m: number, d: number) => (real(y, m, d) ? { level: 'day', y, m, d } : null);
const year4 = (y: number) => (y < 100 ? 2000 + y : y);
/** order: 'dmy' or 'mdy' for 03/11/2026. part: what a bare number means here (year, moy, qoy, dom), from the column title. */
function date(x: string, order: string, part?: string | undefined) {
  if (empty(x)) return null;
  const s = plain(x).replace(/^(mon|tues?|wed(nes)?|thu(rs)?|fri|sat(ur)?|sun)(day)?,?\s+/, '');
  let m;
  if (/^\d+(\.\d+)?$/.test(s)) {
    const n = Number(s);
    if (part === 'moy') return n >= 1 && n <= 12 ? { level: 'moy', m: n } : null;
    if (part === 'qoy') return n >= 1 && n <= 4 ? { level: 'qoy', q: n } : null;
    if (part === 'dom') return n >= 1 && n <= 31 ? { level: 'dom', d: n } : null;
    if (n >= 1900 && n <= 2100) return { level: 'year', y: n };
    if (/^(19|20)\d{2}(0[1-9]|1[0-2])$/.test(s)) return { level: 'month', y: Number(s.slice(0, 4)), m: Number(s.slice(4)) };
    if (/^(19|20)\d{6}$/.test(s)) return day(Number(s.slice(0, 4)), Number(s.slice(4, 6)), Number(s.slice(6)));
    if (n > 20000 && n < 80000) { const t = new Date(Date.UTC(1899, 11, 30) + Math.floor(n) * 864e5); return day(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate()); }   // Excel
    return null;
  }
  if ((m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[ t].*)?$/.exec(s))) return day(+m[1], +m[2], +m[3]);
  if ((m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4}|\d{2})(?: .*)?$/.exec(s))) return order === 'mdy' ? day(year4(+m[3]), +m[1], +m[2]) : day(year4(+m[3]), +m[2], +m[1]);
  if ((m = /^(\d{4})[-/.](\d{1,2})$/.exec(s))) return +m[2] >= 1 && +m[2] <= 12 ? { level: 'month', y: +m[1], m: +m[2] } : null;
  if ((m = /^(?:thang |t)?(\d{1,2})[-/. ](\d{4})$/.exec(s))) return +m[1] >= 1 && +m[1] <= 12 ? { level: 'month', y: +m[2], m: +m[1] } : null;
  if ((m = /^(\d{1,2})[ -]([a-z]+)\.?[ ,-]+(\d{4}|\d{2})(?: .*)?$/.exec(s)) && monthNo(m[2])) return day(year4(+m[3]), monthNo(m[2]), +m[1]);
  if ((m = /^([a-z]+)\.? (\d{1,2}),? (\d{4})(?: .*)?$/.exec(s)) && monthNo(m[1])) return day(+m[3], monthNo(m[1]), +m[2]);
  if ((m = /^([a-z]+)\.?[ ,'-]+(\d{4}|\d{2})$/.exec(s)) && monthNo(m[1])) return { level: 'month', y: year4(+m[2]), m: monthNo(m[1]) };
  if ((m = /^(\d{4})[ -]([a-z]+)$/.exec(s)) && monthNo(m[2])) return { level: 'month', y: +m[1], m: monthNo(m[2]) };
  if ((m = /^(?:q|qtr|quarter|quy)\.? ?([1-4])[ ,/-]+(\d{4})$/.exec(s))) return { level: 'quarter', y: +m[2], q: +m[1] };
  if ((m = /^(\d{4})[ /-]*(?:q|qtr|quarter|quy)\.? ?([1-4])$/.exec(s))) return { level: 'quarter', y: +m[1], q: +m[2] };
  if ((m = /^(?:q|qtr|quarter|quy)\.? ?([1-4])$/.exec(s))) return { level: 'qoy', q: +m[1] };
  if ((m = /^(?:thang|month) (\d{1,2})$/.exec(s))) return +m[1] >= 1 && +m[1] <= 12 ? { level: 'moy', m: +m[1] } : null;
  if (monthNo(s)) return { level: 'moy', m: monthNo(s) };
  return null;
}
const SIZE: Dict = { day: 0, month: 1, quarter: 2, year: 3 };          // the others are parts of a date: any date with that part
const two = (n: any) => String(n).padStart(2, '0');
/** A date written at a level, or null when it is not that exact («Nov 2026» has no day). */
function at(d: any, level: string) {
  if (!d) return null;
  if (level === d.level && !(level in SIZE)) return level === 'moy' ? two(d.m) : level === 'qoy' ? 'Q' + d.q : two(d.d);
  if (!(d.level in SIZE)) return null;
  const q = d.q || (d.m ? Math.ceil(d.m / 3) : 0);
  switch (level) {
    case 'day': return d.d ? `${d.y}-${two(d.m)}-${two(d.d)}` : null;
    case 'month': return d.m ? `${d.y}-${two(d.m)}` : null;
    case 'quarter': return q ? `${d.y}-Q${q}` : null;
    case 'year': return String(d.y);
    case 'moy': return d.m ? two(d.m) : null;
    case 'qoy': return q ? 'Q' + q : null;
    case 'dom': return d.d ? two(d.d) : null;
  }
  return null;
}
function partOf(title: any) {
  const t = words(title);
  if (/\b(year|nam)\b/.test(t)) return 'year';
  if (/\b(quarter|qtr|quy)\b/.test(t)) return 'qoy';
  if (/\b(month|thang)\b/.test(t)) return 'moy';
  return /\bday\b/.test(t) && !/\b(date|week)\b/.test(t) ? 'dom' : '';
}
/** 03/11/2026 is March or November? Read from the column when one value can only be one of them, else ''. */
function orderOf(values: any) {
  for (const v of values) { const m = /^\s*(\d{1,2})[-/.](\d{1,2})[-/.]\d{2,4}\b/.exec(String(v)); if (m) { if (+m[1] > 12) return 'dmy'; if (+m[2] > 12) return 'mdy'; } }
  return '';
}
const ambiguous = (values: any[]) => values.some((v: any) => /^\s*\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}\b/.test(String(v))) && !orderOf(values);

// ── the exported table ──────────────────────────────────────────────────────────────────────────
const NOT_A_SUM = /\b(id|code|sku|phone|zip|postal|ma)\b|\b(no|number|year|week|nam|tuan)$/;
/** rows: [{ v: [cells] }] as the file readers return them. */
function readTable(rows: any[]) {
  const lines = rows.map((r: Dict) => r.v).filter((v: any[]) => v.some((x: any) => !empty(x)));
  const filters: any[] = [], isNote = (v: any[]) => /^(applied filters|no filters applied|filters? applied|exported (on|at|by)|source:|note:)/.test(plain(v.find((x: any) => !empty(x))));
  const kept: any[] = [];
  for (const v of lines) {
    if (v.filter((x: any) => !empty(x)).length === 1 && isNote(v)) { filters.push(String(v.find((x: any) => !empty(x))).trim()); continue; }
    kept.push(v);
  }
  const width = Math.max(0, ...kept.map((v) => v.reduce((a: any, x: any, i: number) => (empty(x) ? a : i + 1), 0)));
  const head = kept.findIndex((v) => width <= 1 || v.filter((x: any) => !empty(x)).length > 1);      // a title above the table has one cell
  if (head < 0 || kept.length < head + 2) throw new Error('The file has no rows. Export the data of the chart with its column titles.');
  const seen = new Map(), names: string[] = [];
  for (let i = 0; i < width; i++) {
    let n = empty(kept[head][i]) ? `Column ${i + 1}` : String(kept[head][i]).trim().slice(0, 120);
    const k = seen.get(n) || 0; seen.set(n, k + 1); if (k) n = `${n} (${k + 1})`;
    names.push(n);
  }
  const body = kept.slice(head + 1).map((v) => names.map((n, i) => (empty(v[i]) ? null : typeof v[i] === 'string' ? v[i].trim().slice(0, 400) : v[i])));
  return { columns: names.map((n, i) => describe(n, body.map((r) => r[i]))), rows: body, filters: filters.join(' ').slice(0, 1000) };
}
/** What a column looks like: { name, kind: number | date | text, role: value | key }. */
function describe(name: string, values: any[]) {
  const vs = values.filter((v: any) => !empty(v)), part = partOf(name), t = words(name), order = orderOf(vs) || 'dmy';
  const body = vs.filter((v: any) => !TOTAL.test(plain(v))), dec = decimalOf(body);
  // Bare numbers are dates only under a short title that says so: «Order date» 46327, «Year» 2026, but not «Sales this month» 46327.
  const titled = /^(\w+ )?(date|day|month|quarter|qtr|year|ngay|thang|quy|nam)$/.test(t);
  if (body.length && body.every((v: any) => date(v, order, part)) && (titled || body.every((v: string) => typeof v === 'string' && !/^\d+$/.test(v)))) return { name, kind: 'date', role: 'key' };
  if (vs.length && vs.every((v: any) => number(v, dec))) return { name, kind: 'number', role: NOT_A_SUM.test(t) ? 'key' : 'value' };
  return { name, kind: 'text', role: vs.length ? 'key' : 'skip' };
}

// ── which old column is which new column ────────────────────────────────────────────────────────
const AGG: [RegExp, string][] = [[/^(sum|total) of /, 'sum'], [/^(average|avg|mean) of /, 'avg'], [/^(min|minimum|earliest) of /, 'min'], [/^(max|maximum|latest) of /, 'max'], [/^(count \(distinct\)|distinct count|count distinct) of /, 'distinct'], [/^count of /, 'count']];
const sample = (vs: any[], n: number | undefined) => { const s = [...new Set(vs.filter((v: any) => !empty(v)).map(fold))]; return s.length > n! ? s.slice(0, n) : s; };
/** The new side writes dates as text; a bare number is one only when all are years. */
const isDates = (vs: any[]) => vs.length > 0 && (vs.every((v: string) => typeof v === 'string' && !/^\d+$/.test(v) && date(v, 'dmy')) || vs.every((v: any) => /^(19|20)\d\d$/.test(String(v))));
const looked = new WeakMap();                                    // a set of rows is described once, however many charts are matched with it
function columnsOf(set: any) {
  if (looked.has(set)) return looked.get(set);
  const info = set.columns.map((c: string | number, i: string | number) => {
    const some = set.rows.slice(0, 1000).map((r: Dict) => r[i]).filter((v: any) => !empty(v)), isDate = isDates(some); let all: any = null;
    return { c, label: (set.labels || {} as Dict)[c] || c, date: isDate, num: some.length > 0 && some.every((v: any) => number(v)), values: () => all || (all = new Set<any>(set.rows.map((r: Dict) => r[i]).filter((v: any) => !empty(v)).map(fold))) };
  });
  looked.set(set, info);
  return info;
}
function likeness(a: any, b: any) {
  const x = words(a), y = words(b); if (!x || !y) return 0;
  if (x === y) return 1;
  if (x.replace(/ /g, '') === y.replace(/ /g, '')) return 0.95;
  const p = x.split(' '), q = y.split(' '), both = p.filter((w) => q.includes(w)).length;
  return (both / Math.max(p.length, q.length)) * 0.8;
}
/** sets: [{ name, columns, rows, labels }] · metrics: [{ id, name, columns }] → { dataset, cols: [{ role, to, fn }], where: [] } or null. */
function suggest(table: Dict, sets: any, metrics: any) {
  let best = null;
  for (const set of sets) {
    const taken = new Set<any>(); let score = 0;
    const info = columnsOf(set);
    const cols = table.columns.map((c: Dict, i: string | number) => {
      if (c.role === 'skip') return { role: 'skip' };
      const mine = table.rows.map((r: Dict) => r[i]);
      if (c.role === 'value') {
        const agg = AGG.find(([re]) => re.test(plain(c.name))), name = agg ? plain(c.name).replace(agg[0], '') : c.name, pick = { s: 0.55, to: '' };
        for (const m of metrics) { if (!m.columns.every((x: any) => set.columns.includes(x))) continue; const s = Math.max(likeness(name, m.name), likeness(name, m.id)) + 0.02; if (s > pick.s && !taken.has('metric:' + m.id)) Object.assign(pick, { s, to: 'metric:' + m.id }); }
        for (const x of info) { if (!x.num || x.date) continue; const s = Math.max(likeness(name, x.label), likeness(name, x.c)); if (s > pick.s && !taken.has(x.c)) Object.assign(pick, { s, to: x.c }); }
        if (!pick.to) return { role: 'value', to: '' };
        taken.add(pick.to); score += 2 * pick.s;
        return pick.to.startsWith('metric:') ? { role: 'value', to: pick.to } : { role: 'value', to: pick.to, fn: agg ? agg[1] : 'sum' };
      }
      const pick = { s: 0, to: '' }, few = c.kind === 'date' ? [] : sample(mine, 200);
      for (const x of info) {
        let s = Math.max(likeness(c.name, x.label), likeness(c.name, x.c));
        if (c.kind === 'date') s = x.date ? 0.5 + s / 2 : 0;
        else if (few.length) { const found = few.filter((v) => x.values().has(v)).length / few.length; s = found >= 0.5 ? 0.6 + found * 0.3 + s * 0.1 : s >= 0.7 ? s * 0.6 : 0; }
        if (s > pick.s && (c.kind === 'date' || !taken.has(x.c))) Object.assign(pick, { s, to: x.c });          // Year and Month both come from one date
      }
      if (pick.to && c.kind !== 'date') taken.add(pick.to);
      score += pick.s;
      return { role: 'key', to: pick.to };
    });
    score -= Math.min(0.3, set.rows.length / 1e6);
    if (!best || score > best.score) best = { score, map: { dataset: set.name, cols, where: [] as any[] } };
  }
  return best && best.score > 0.5 ? best.map : null;
}

// ── the comparison ──────────────────────────────────────────────────────────────────────────────
/** Rows the old chart was about. where: [{ column, op: is | from | to, value }] */
function narrow(rows: any[], where: any) {
  for (const w of where || []) {
    if (!w.column || empty(w.value)) continue;
    if (w.op === 'is') { const want = fold(w.value); rows = rows.filter((r: Dict) => fold(r[w.column]) === want); continue; }
    const day0 = date(w.value, 'dmy'), n = number(w.value), sign = w.op === 'from' ? 1 : -1;
    rows = rows.filter((r: Dict) => {
      const x = r[w.column]; if (empty(x)) return false;
      const d = day0 && date(x, 'dmy');
      if (d) { const lv = SIZE[d.level] > SIZE[day0.level] ? d.level : day0.level, a = at(d, lv), b = at(day0, lv); return a === b || (a! > b!) === (sign > 0); }
      const v = number(x); return n && v ? (v.v - n.v) * sign >= 0 : (String(x) >= String(w.value)) === (sign > 0) || String(x) === String(w.value);
    });
  }
  return rows;
}
const near = (a: number, b: number) => Math.abs(a - b) <= 1e-9 * Math.max(Math.abs(a), Math.abs(b), 1e-9);
function judge(old: Dict, now: number) {
  if (near(old.v, now)) return 'match';
  const gap = Math.abs(old.v - now), size = Math.max(Math.abs(old.v), Math.abs(now)), ours = 10 ** -decimals(now);
  if (gap <= (old.step / 2) * (1 + 1e-6)) return 'rounding';
  // The new report may be the one that rounds: accepted only when that is far too small to read as another number.
  return gap <= (ours / 2) * (1 + 1e-6) && gap <= size * 1e-4 ? 'rounding' : 'different';
}
const SEP = '\u001f';
function compare(table: Dict, map: Dict, set: Dict, calc: Fn) {
  const objects = set.rows.map((r: Dict) => { const o: Dict = {}; set.columns.forEach((c: string | number, i: string | number) => { o[c] = r[i]; }); return o; });
  const need = (c: any) => { if (!set.columns.includes(c)) throw new Error(`The dataset "${set.name}" no longer has the column "${c}".`); };
  (map.where || []).forEach((w: Dict) => w.column && need(w.column));
  const rows = narrow(objects, map.where);
  const keys: any[] = [], values: any[] = [];
  table.columns.forEach((c: Dict, i: string | number) => {
    const m = map.cols[i] || { role: 'skip' };
    if (m.role === 'key' && m.to) { need(m.to); keys.push({ i, name: c.name, to: m.to, date: c.kind === 'date', part: partOf(c.name), theirs: partOf(m.to) }); }
    if (m.role === 'value') { const vs = table.rows.map((r: Dict) => r[i]), dec = m.decimal || decimalOf(vs); values.push({ i, name: c.name, m, dec }); }
  });
  if (!values.some((v) => v.m.to)) throw new Error('Select what at least one number is compared with.');

  // dates: the level both sides can answer
  const orders: Dict = {};
  for (const k of keys) {
    if (!k.date) continue;
    const mine = table.rows.map((r: Dict) => r[k.i]).filter((v: any) => !empty(v) && !TOTAL.test(plain(v)));
    const levelIn = (ds: any[]) => ds.reduce((a: string | number, d: Dict) => (d && d.level in SIZE && (!a || SIZE[d.level] > SIZE[a]) ? d.level : a), '');
    const theirs = rows.map((r: Dict) => date(r[k.to], 'dmy', k.theirs));
    const tryOrder = (o: string) => {
      const ds = mine.map((v: any) => date(v, o, k.part)), cyclic = ds.find((d: Dict) => d && !(d.level in SIZE));
      const a = levelIn(ds), b = levelIn(theirs), level = cyclic ? cyclic.level : a && b ? (SIZE[a] > SIZE[b] ? a : b) : a || 'day';
      const have = new Set(theirs.map((d: any) => at(d, level)));
      return { o, level, hits: ds.filter((d: any) => d && have.has(at(d, level))).length };
    };
    const known = orderOf(mine), a = tryOrder(known || 'dmy'), b = !known && ambiguous(mine) ? tryOrder('mdy') : null, use = b && b.hits > a.hits ? b : a;
    k.order = use.o; k.level = use.level;
    if (known || b) orders[k.name] = use.o;
  }
  const oldKey = (k: Dict, v: any) => { if (empty(v)) return ''; if (!k.date) return fold(typeof v === 'number' ? String(v) : v); const s = at(date(v, k.order, k.part), k.level); return s === null ? '?' + fold(v) : s; };
  const newKey = (k: Dict, v: any) => { if (empty(v)) return ''; if (!k.date) return fold(typeof v === 'number' ? String(v) : v); const s = at(date(v, 'dmy', k.theirs), k.level); return s === null ? '?' + fold(v) : s; };

  const groups = new Map(), show = new Map();
  for (const r of rows) {
    const parts = keys.map((k) => newKey(k, r[k.to])), id = parts.join(SEP);
    if (!groups.has(id)) { groups.set(id, []); show.set(id, keys.map((k, j) => (k.date ? parts[j] : empty(r[k.to]) ? '(empty)' : String(r[k.to]).trim()))); }
    groups.get(id).push(r);
  }
  const real0 = keys.map((k) => rows.some((r: Dict) => TOTAL.test(plain(r[k.to]))));                         // «Total» can be a name of the new data too
  const written = keys.map(() => new Map());                      // how the old side writes each value: rows only the new side has read the same
  const cells: any[] = [], counts: Dict = { match: 0, rounding: 0, different: 0, missing: 0, extra: 0, none: 0 }, seen = new Map();
  const add = (kind: string, id: string, label: string[], value: Dict, old: number | null, now: number | null, step: number) => { counts[kind]++; cells.push({ kind, id: id + SEP + value.i, parts: id.split(SEP), key: label, column: value.name, old, now, step }); };
  if (!keys.length && table.rows.length > 1) throw new Error('Select at least one column that identifies the rows.');
  table.rows.forEach((row: Dict, n: number) => {
    const parts = keys.map((k) => oldKey(k, row[k.i]));
    const total = keys.map((k, j) => TOTAL.test(plain(row[k.i])) && !real0[j]), isTotal = total.some(Boolean);
    const id = parts.map((p, j) => (total[j] ? '*' : p)).join(SEP), label = keys.map((k, j) => (empty(row[k.i]) ? '(empty)' : k.date && typeof row[k.i] === 'number' && parts[j] ? parts[j] : String(row[k.i])));
    parts.forEach((p, j) => { if (!total[j] && p && !written[j].has(p)) written[j].set(p, label[j]); });
    if (seen.has(id)) throw new Error(`Rows ${seen.get(id) + 1} and ${n + 1} of the old numbers have the same ${keys.map((k) => k.name).join(' + ') || 'key'} (${label.join(', ')}). Mark one more column as identifying the rows.`);
    seen.set(id, n);
    // A total row leaves the other columns empty: it stands for every row that matches the ones it does name.
    const group = isTotal ? rows.filter((r: Dict) => keys.every((k, j) => total[j] || parts[j] === '' || newKey(k, r[k.to]) === parts[j])) : groups.get(id);
    for (const v of values) {
      const raw = number(row[v.i], v.dec), scale = Number(v.m.scale) || 1;
      if (!v.m.to) { if (raw) add('none', id, label, v, raw.v, null, 0); continue; }
      const old = raw && { v: Number((raw.v * scale).toPrecision(15)), step: raw.step * scale };
      let now = group && group.length ? calc(v.m, group) : null;
      if (typeof now !== 'number' || !Number.isFinite(now)) now = null;
      // An empty number and 0 say the same: tools write one or the other.
      if (!old && !now) { if (row[v.i] !== null && !empty(row[v.i])) add('none', id, label, v, null, now, 0); continue; }
      if (!old) { add('extra', id, label, v, null, now, 0); continue; }
      if (now === null) { add(near(old.v, 0) ? 'match' : 'missing', id, label, v, old.v, null, old.step); continue; }
      add(judge(old, now), id, label, v, old.v, now, old.step);
    }
  });
  groups.forEach((group, id) => {
    if (seen.has(id)) return;
    for (const v of values) { if (!v.m.to) continue; const now = calc(v.m, group); if (typeof now === 'number' && Number.isFinite(now) && !near(now, 0)) add('extra', id, id.split(SEP).map((p: any, j: number) => written[j].get(p) || show.get(id)[j]).slice(0, keys.length), v, null, now, 0); }
  });
  return { cells, counts, keys: keys.map((k) => k.name), orders, levels: Object.fromEntries(keys.filter((k) => k.date).map((k) => [k.name, k.level])), causes: causes(cells, keys) };
}

// ── why: rules, not guesses ─────────────────────────────────────────────────────────────────────
const pct = (x: number) => (Math.abs(x) * 100).toFixed(Math.abs(x) < 0.1 ? 1 : 0) + '%';
/** cells of one chart → sentences, the most telling first. */
function causes(every: any[], keys: any[]) {
  const cells = every.filter((c: Dict) => !c.parts.includes('*'));       // totals repeat what their rows already say
  const out: any[] = [], off = cells.filter((c: Dict) => c.kind === 'different'), miss = cells.filter((c: Dict) => c.kind === 'missing'), extra = cells.filter((c: Dict) => c.kind === 'extra');
  const byCol = new Map(); off.forEach((c: Dict) => byCol.set(c.column, (byCol.get(c.column) || []).concat(c)));
  byCol.forEach((cs, name) => {
    const rs = cs.filter((c: Dict) => !near(c.old, 0)).map((c: Dict) => c.now / c.old); if (rs.length < 3 || rs.length < cs.length) return;
    const mid = [...rs].sort((a, b) => a - b)[rs.length >> 1]; if (!(mid > 0) || !rs.every((r: number) => Math.abs(r / mid - 1) < 0.005)) return;
    const unit = [1000, 1e6, 1e9, 100, 0.01, 1e-3, 1e-6].find((u) => Math.abs(mid / u - 1) < 0.005);
    if (unit) out.push({ code: 'unit', column: name, factor: unit, text: `"${name}": the new numbers are ${unit >= 1 ? unit.toLocaleString('en-US') + ' times larger' : (1 / unit).toLocaleString('en-US') + ' times smaller'}. The two reports use different units.` });
    else if (mid >= 1.9 && Math.abs(mid - Math.round(mid)) < 0.01) out.push({ code: 'repeat', column: name, text: `"${name}": the new numbers are ${Math.round(mid)} times the old ones. A join may repeat rows.` });
    else out.push({ code: 'ratio', column: name, text: `"${name}": every difference is ${pct(mid - 1)} ${mid > 1 ? 'higher' : 'lower'}. Look for tax, a discount or an exchange rate that one side leaves out.` });
  });
  if (miss.length && extra.length && keys.length) {
    const names = (cs: Dict, j: string | number) => new Map<string, any>(cs.map((c: Dict) => [c.parts[j], c.key[j]])), j = keys.findIndex((k: any, n: any) => { const a = names(miss, n), b = names(extra, n); return a.size <= 20 && b.size <= 20 && [...a.keys()].every((x) => x && !b.has(x)); });
    if (j >= 0) { const few = (s: any) => [...s.values()].slice(0, 3).map((x) => `"${x}"`).join(', '); out.push({ code: 'names', text: `Some rows exist on one side only: ${few(names(miss, j))} in the old report, ${few(names(extra, j))} in the new one. The same thing may have two names in "${keys[j].name}".` }); }
  }
  const bad = off.concat(miss, extra);
  if (bad.length >= 2 && !out.length) {
    keys.some((k: Dict, j: string | number) => {
      const p = bad[0].parts[j], v = bad[0].key[j]; if (!p || !bad.every((c: Dict) => c.parts[j] === p)) return false;
      const all = cells.filter((c: Dict) => c.parts[j] !== p && c.kind !== 'none'); if (!all.length) return false;
      const last = k.date && cells.every((c: Dict) => c.parts[j] <= p);
      out.push(last ? { code: 'cutoff', text: `Only the last date differs (${v}). The two reports may have read the source at different times.` } : { code: 'group', text: `Only ${k.name} = ${v} differs. Check how those rows are selected or grouped.` });
      return true;
    });
  }
  byCol.forEach((cs, name) => {
    const mine = cells.filter((c: Dict) => c.column === name && c.kind !== 'none'), sum = (k: string) => mine.reduce((a: any, c: Dict) => a + (c[k] || 0), 0);
    if (mine.length > 2 && cs.length > 1 && !out.some((x) => x.column === name) && Math.abs(sum('old') - sum('now')) <= 1e-6 * Math.abs(sum('old'))) out.push({ code: 'moved', column: name, text: `"${name}": the totals agree. The same amount is divided differently between the rows.` });
  });
  return out.slice(0, 4);
}

export { readTable, describe, suggest, compare, narrow, number, date, at, decimalOf, judge, fold };
