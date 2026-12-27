// prep.ts: the cleaning steps of a Data entry item. A list of plain JSON steps turns the file people really have (title rows,
// a total at the bottom, one column per month) into rows for the item's columns. Pure: no disk, no network, no clock but the limit.
//
//   check(steps)            → { steps } cleaned, or { error, step }: what may be saved
//   run(file, steps, opt)   → { ok, columns, rows, fx, … } or { ok: false, failed: { step, title, message, errors } }
//   suggest(file, steps)    → steps that this file seems to need; never applied here
//
// file = what tablefile.openFile gives. The rules that keep the numbers right:
//   • A step that does not fit the file stops everything and names itself and what it expected. There is no half-cleaned result.
//   • Every row and column remembers where it was in the file, so an error found later points to that cell (place()).
//   • Texts are compared as texts. There are no formulas and no patterns written by users, and rows, cells, texts and time have limits.

import type { Dict, Fn } from '../types/core.js';
const LIMITS = { steps: 30, names: 300, rows: 200000, cells: 3000000, text: 32767, grown: 30000000, ms: 10000 };
const TITLES: Dict = { sheet: 'Pick the sheet', header: 'Header row', dropEmpty: 'Drop empty rows', dropRows: 'Drop rows', fillDown: 'Fill down', trim: 'Trim spaces',
  replace: 'Replace text', split: 'Split a column', join: 'Join columns', unpivot: 'Turn columns into rows', rename: 'Rename columns', remove: 'Remove columns',
  number: 'Read numbers', date: 'Read dates', map: 'Match the columns' };
const SHOWN = 5;            // examples per step
const titleOf = (s: Dict) => TITLES[s && s.map ? 'map' : s && s.do] || 'Step';

// ── small things ────────────────────────────────────────────────────────────────
const clean = (x: unknown) => (x === null || x === undefined ? '' : String(x).replace(/[\u200B\u2060]/g, '').replace(/\s+/g, ' ').trim());
const key = (x: string) => clean(x).toUpperCase();
const blank = (x: string | null | undefined) => x === '' || x === null || x === undefined || (typeof x === 'string' && clean(x) === '');
const letters = (i: any) => { let s = ''; for (i++; i > 0; i = Math.floor((i - 1) / 26)) s = String.fromCharCode(65 + (i - 1) % 26) + s; return s; };
const quote = (x: string) => `"${clean(x).slice(0, 60)}"`;
const list = (a: any[], n = 12) => a.slice(0, n).map(quote).join(', ') + (a.length > n ? ` and ${a.length - n} more` : '');
class Stop extends Error { constructor(message: string | undefined, more?: any) { super(message); Object.assign(this, more); } }

// ── what may be saved ───────────────────────────────────────────────────────────
const need = (ok: any, message: string | undefined) => { if (!ok) throw new Stop(message); };
const one = (x: any, message: string) => { const s = clean(x).slice(0, 200); need(s, message); return s; };
const many = (x: any, message?: string | undefined) => {
  const seen = new Set<any>(), out = (Array.isArray(x) ? x : []).map((c) => clean(c).slice(0, 200)).filter((c) => c && !seen.has(key(c)) && seen.add(key(c)));
  need(out.length || !message, message); need(out.length <= LIMITS.names, `At most ${LIMITS.names} columns in one step.`);
  return out;
};
const raw = (x: any, max = 200) => String(x === null || x === undefined ? '' : x).slice(0, max);
const pick = (x: any, all: any, message: string) => { need(all.includes(x), message); return x; };
const DATE_ORDERS = ['dmy', 'mdy', 'ymd', 'my'];
const SHAPE: Dict = {
  sheet: (s: Dict) => ({ name: one(s.name, 'Choose the sheet.') }),
  header: (s: Dict) => { const row = Math.round(Number(s.row)); need(row >= 1 && row <= 1000, 'Enter the row number of the header, 1 to 1000.'); return { row, rows: Number(s.rows) === 2 ? 2 : 1 }; },
  dropEmpty: () => ({}),
  dropRows: (s: Dict) => { const when = pick(s.when, ['empty', 'equals', 'contains', 'starts'], 'Choose when a row is dropped.');
    return Object.assign({ column: one(s.column, 'Choose the column to look at.'), when }, when === 'empty' ? {} : { text: one(s.text, 'Enter the text to look for.') }); },
  fillDown: (s: Dict) => Object.assign({ columns: many(s.columns, 'Choose at least one column.') }, s.numbers ? { numbers: true } : {}),
  trim: (s: Dict) => ({ columns: many(s.columns) }),
  replace: (s: Dict) => { need(raw(s.find) !== '', 'Enter the text to replace.'); return { columns: many(s.columns), find: raw(s.find), with: raw(s.with), whole: !!s.whole }; },
  split: (s: Dict) => { need(raw(s.sep, 20) !== '', 'Enter the separator.'); const into = many(s.into, 'Enter the names of the new columns.'); need(into.length >= 2 && into.length <= 20, 'Enter 2 to 20 new column names.');
    return { column: one(s.column, 'Choose the column to split.'), sep: raw(s.sep, 20), into, keep: !!s.keep }; },
  join: (s: Dict) => { const columns = many(s.columns, 'Choose the columns to join.'); need(columns.length >= 2, 'Choose at least two columns to join.');
    return { columns, sep: raw(s.sep, 20), into: one(s.into, 'Enter the name of the new column.'), keep: !!s.keep }; },
  unpivot: (s: Dict) => { const others = s.others !== false, nameTo = one(s.nameTo, 'Enter a name for the column that holds the old headers.'), valueTo = one(s.valueTo, 'Enter a name for the column that holds the values.');
    need(key(nameTo) !== key(valueTo), 'The two new columns need different names.');
    const seen = others ? many(s.seen) : [];            // the names of the sample, when they are no series: only these are taken
    return Object.assign({ others, keep: many(s.keep) }, others ? (seen.length ? { seen } : {}) : { columns: many(s.columns, 'Choose at least one column to turn into rows.') }, { nameTo, valueTo, empty: !!s.empty }); },
  rename: (s: Dict) => {
    const from = new Set<any>(), to = new Set<any>();
    const columns = (Array.isArray(s.columns) ? s.columns : []).slice(0, LIMITS.names).map((c: Dict) => ({ from: one(c && c.from, 'Choose the column to rename.'), to: one(c && c.to, 'Enter the new name.') }));
    need(columns.length || s.map, 'Choose the column to rename.');
    for (const c of columns) { need(!from.has(key(c.from)), `${quote(c.from)} is used twice.`); need(!to.has(key(c.to)), `Two columns would be called ${quote(c.to)}.`); from.add(key(c.from)); to.add(key(c.to)); }
    return Object.assign({ columns }, s.map ? { map: true } : {});
  },
  remove: (s: Dict) => ({ columns: many(s.columns, 'Choose at least one column.') }),
  number: (s: Dict) => { const decimal = pick(s.decimal, [',', '.'], 'Choose the decimal sign.'), group = pick(s.group === undefined ? '' : s.group, ['', '.', ',', ' ', "'"], 'Choose the thousands separator.');
    need(decimal !== group, 'The decimal sign and the thousands separator must be different.'); return { columns: many(s.columns, 'Choose at least one column.'), decimal, group }; },
  date: (s: Dict) => ({ columns: many(s.columns, 'Choose at least one column.'), order: pick(s.order, DATE_ORDERS, 'Choose how the dates are written.') }),
};
function check(steps: any[]) {
  if (!Array.isArray(steps)) return { error: 'The cleaning steps are not a list.', step: null };
  if (steps.length > LIMITS.steps) return { error: `At most ${LIMITS.steps} cleaning steps.`, step: null };
  const out: any[] = [];
  for (const [i, s] of steps.entries()) {
    try {
      need(s && typeof s === 'object' && Object.hasOwn(SHAPE, s.do), 'This step is not known.');
      need(s.do !== 'sheet' || i === 0, 'This must be the first step.');
      need(s.do !== 'header' || i === 0 || (i === 1 && out[0].do === 'sheet'), 'This must come before the other steps.');
      need(!s.map || i === steps.length - 1, 'This must be the last step.');
      out.push(Object.assign({ do: s.do }, SHAPE[s.do](s), s.off ? { off: true } : {}));
    } catch (e) { if (!(e instanceof Stop)) throw e; return { error: `Step ${i + 1} (${titleOf(s)}): ${e.message}`, step: i, message: e.message }; }
  }
  return { steps: out };
}

// ── totals and periods in headers: months, quarters, weeks, years ────────────────
/** Lower case without accents: people write «Tháng 1» and «Thang 1». */
const fold = (x: string) => clean(x).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/đ/g, 'd');
const VN_TOTAL = /^(?:tong|cong|tong cong|tong so|luy ke)$/;
/** Does a header name a total or an average? Without accents a word like «cong» has many meanings, so then it must be the whole name. */
function isTotal(name: any) {
  const f = fold(name), s = clean(name).normalize('NFC').toLowerCase();
  return /(?<![a-z])(?:(?:grand|sub)?[- ]?totals?|sum|ytd|mtd|qtd|cumulative|average|avg)(?![a-z])/.test(f) || /(?<![a-z])(?:luy ke|tong cong(?! ty))(?![a-z])/.test(f)
    || /(?<!\p{L})tổng(?!\p{L}| công ty)/u.test(s) || (/(?<!\p{L})cộng(?!\p{L})/u.test(s) && !/cong (?:dong|hoa|tac|cong)/.test(f)) || VN_TOTAL.test(f.replace(/[^a-z]+/g, ' ').trim());
}
/** Is this cell the label of a total row? Stricter than isTotal: «TotalEnergies» is a customer. */
const totalRow = (x: any) => typeof x === 'string' && (/^(?:grand |sub)?[- ]?totals?(?![a-z])/.test(fold(x)) || VN_TOTAL.test(fold(x).replace(/[^a-z]+/g, ' ').trim()));
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const MONTH_RE = /(?<![a-z])(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)(?![a-z])/g;
const YEAR = '(?:19|20)\\d{2}';
const MONTH_WORD = new RegExp(`^${MONTH_RE.source}$`);
const MONTH_NUM = new RegExp(`^(?:${YEAR}[-/. ](?:0?[1-9]|1[0-2])|(?:0?[1-9]|1[0-2])[-/. ]${YEAR})$`);
/** What kind of period a header names: 'month', 'day', 'year', 'series:q' (Q1, Q2… or any word with a number), or '' for none. */
function kindOf(name: any) {
  const s = fold(name);
  if (!s || isTotal(name)) return '';
  const months = [...s.matchAll(MONTH_RE)];
  if (months.length) {
    // «Jan-Mar» is a sum of months, and «Jan plan» or «Mar growth %» is another figure: only a year or a day may stand beside the month.
    const rest = clean(s.replace(MONTH_RE, ' ').replace(/[\s\-/.,'’_()]+/g, ' '));
    if (months.length > 1 || !new RegExp(`^(?:${YEAR}|\\d{1,2}(?: ${YEAR})?|${YEAR} \\d{1,2})?$`).test(rest)) return '';
    return / /.test(rest) || (/^\d{1,2}$/.test(rest) && /\d/.test(s.slice(0, months[0].index))) ? 'day' : 'month';      // «5 Jan» · «Jan 26»
  }
  if (MONTH_NUM.test(s) || /^(?:19|20)\d{2}(?:0[1-9]|1[0-2])$/.test(s)) return 'month';
  if (/^\d{4}-\d{2}-\d{2}/.test(s) || /^\d{1,2}[/.-]\d{1,2}[/.-]\d{4}$/.test(s) || /^(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])$/.test(s)) return 'day';
  if (/^(19|20)\d{2}$/.test(s)) return 'year';
  if (/^\d{1,2}$/.test(s)) return 'series:#';
  const rest = s.replace(new RegExp(`(?:(?<![a-z])nam )?(?<!\\d)${YEAR}(?!\\d)`, 'g'), ' ').replace(/^[\s/.,_-]+|[\s/.,_-]+$/g, '');      // «T1/2026» · «Q1-26»
  const m = /^([^\d]{1,12}?) ?\d{1,3}(?:[/-]\d{2})?$/.exec(rest) || /^\d{1,3} ?([^\d]{1,6})$/.exec(rest);
  return m ? 'series:' + m[1].trim() : '';
}
const isTime = (k: string) => k && !(k.startsWith('series:') && !/^series:(q|w|wk|week|quarter|m|month|p|period|d|day|h|fy|thang|thg|quy|tuan)$/.test(k));
/** The kind most of these headers share (two of a time kind, three of another series), or ''. */
function mainKind(names: any[]) {
  const n = new Map();
  for (const k of names.map(kindOf)) if (k) n.set(k, (n.get(k) || 0) + 1);
  const best = [...n].sort((a, b) => b[1] - a[1])[0];
  return best && best[1] >= (isTime(best[0]) ? 2 : 3) ? best[0] : '';
}

/** The kind of the columns that are turned into rows: also when there is only one, as in the file of January. */
const groupKind = (names: any[]) => mainKind(names) || (names.length && names.every((x: any) => kindOf(x) === kindOf(names[0])) ? kindOf(names[0]) : '');

// ── numbers and dates in another notation ───────────────────────────────────────
/** One rule for items with and without steps: a comma may only separate thousands (1,234.56 · 12,34,567), and no group of thousands
    starts with 0. «1234,56» would be stored as 123456 and «0,125» as 125. */
const commasFit = (s: any) => !s.includes(',') || /^-?[1-9]\d{0,2}(,\d{2,3})*,\d{3}(\.\d*)?$/.test(s);
const lit = (c: string) => c.replace(/[^\w]/g, '\\$&');
function numberReader(decimal: string, group: string) {
  const re = new RegExp(`^(?:\\d+${group ? `|[1-9]\\d{0,2}(?:${lit(group)}\\d{3})+` : ''})(?:${lit(decimal)}\\d+)?$`);
  return (x: any) => {
    let s = clean(x).replace(/\u2212/g, '-'), minus = false;
    if (/^\(.*\)$/.test(s)) { minus = true; s = s.slice(1, -1).trim(); } else if (/^[-+]/.test(s)) { minus = s[0] === '-'; s = s.slice(1).trim(); }
    if (!re.test(s)) return null;
    const plain = (group ? s.split(group).join('') : s).replace(decimal, '.');
    if (plain.replace(/^[0.]+|\./g, '').length > 15) return null;      // more digits than a number can hold: never a rounded value
    return minus ? -Number(plain) || 0 : Number(plain);
  };
}
const two = (x: number) => String(x).padStart(2, '0');
function readDate(x: string | number, order: string) {
  let s = clean(x), time = '';
  if (typeof x === 'number') {
    if (!(order === 'ymd' && x >= 19000101 && x <= 29991231)) {          // a day number of Excel in a cell without a date format
      return x >= 10000 && x < 2958466 ? new Date(Date.UTC(1899, 11, 30) + Math.round(x * 86400) * 1000).toISOString().slice(0, Math.abs(x % 1) > 1e-6 ? 19 : 10).replace('T', ' ') : null;
    }
    s = String(x);
  }
  const t = /[ T](\d{1,2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?( ?[ap]m)?$/i.exec(s);
  if (t) {
    let h = +t[1]; if (t[4]) { if (h < 1 || h > 12) return null; h = (h % 12) + (/p/i.test(t[4]) ? 12 : 0); }
    if (h > 23 || +t[2] > 59 || +(t[3] || 0) > 59) return null;
    time = ` ${two(h)}:${t[2]}:${t[3] || '00'}`; s = s.slice(0, t.index);
  }
  let p = s.split(/[\s\-/.,]+/).filter(Boolean);
  if (order === 'ymd' && p.length === 1 && /^\d{8}$/.test(p[0])) p = [p[0].slice(0, 4), p[0].slice(4, 6), p[0].slice(6)];
  const month = (a: string) => { const w = String(a).toLowerCase(), m = MONTH_WORD.test(w); return m ? MONTHS.indexOf(w.slice(0, 3)) + 1 : /^\d{1,2}$/.test(a) ? +a : 0; };
  const year = (a: string) => (/^\d{4}$/.test(a) ? +a : /^\d{2}$/.test(a) ? (+a < 80 ? 2000 : 1900) + +a : 0);
  let y, m, d;
  if (p.length === 3 && /^\d{4}$/.test(p[0])) [y, m, d] = p;              // the year in front is never ambiguous: also how Excel dates arrive
  else if (order === 'my' && p.length === 2) [m, y, d] = /^\d{4}$/.test(p[0]) ? [p[1], p[0], '1'] : [p[0], p[1], '1'];
  else if (p.length !== 3 || order === 'my') return null;
  else if (order === 'dmy') [d, m, y] = p; else if (order === 'mdy') [m, d, y] = p; else [y, m, d] = p;
  y = year(y); m = month(m); d = /^\d{1,2}$/.test(d) ? +d : 0;
  const at = new Date(Date.UTC(y, m - 1, d));
  if (!y || !m || !d || at.getUTCFullYear() !== y || at.getUTCMonth() !== m - 1 || at.getUTCDate() !== d) return null;
  return `${y}-${two(m)}-${two(d)}${time}`;
}

// ── the steps at work ───────────────────────────────────────────────────────────
// The table between two steps: cols [{ name, from: [where in the file], twice, bare, head }] and rows [{ n, v: [cells], u, f }].
//   from  a column number of the file, or a word: then each row knows the number (r.u[word]), as after «columns into rows»
//   head  the cell is a header of the file, not a cell of the row · r.f[column] = the row a blank cell was filled from
/** The header row(s) and everything below. at = the row number people see in Excel. */
function headerOf(file: any, at: number, two_: boolean, c: Dict) {
  const rows = file.rows, filled = (r: Dict) => r && r.v.some((x: any) => !blank(x));
  if (!at) { const first = rows.find(filled); if (!first) throw new Stop('The file is empty.'); at = first.n; }
  const get = (n: any) => rows.find((r: Dict) => r.n === n), top = get(at), low = two_ ? get(at + 1) : null;
  const last = rows.length ? rows[rows.length - 1].n : 0;
  if (!filled(top) || (two_ && !filled(low))) throw new Stop(`Expected the header in row ${filled(top) ? at + 1 : at}, but ${last < at ? `the file has only ${last} row${last === 1 ? '' : 's'}` : 'that row is empty'}.`);
  const end = at + (two_ ? 1 : 0), below = rows.filter((r: Dict) => r.n > end);
  const width = [top, low, ...below].reduce((w, r) => Math.max(w, r ? r.v.length : 0), 0);
  const used = new Uint8Array(width);
  for (const r of below) { c.tick(); for (let i = 0; i < r.v.length; i++) if (!used[i] && !blank(r.v[i])) used[i] = 1; }
  const merges = file.merges.filter((m: Dict) => m.r1 <= at && m.r2 >= at && m.c2 > m.c1);
  let left = '';
  const names: any[] = [];
  for (let i = 0; i < width; i++) {
    let name = clean(top.v[i]);
    if (two_) {
      const under = clean(low.v[i]), m = merges.find((x: Dict) => i >= x.c1 && i <= x.c2);
      if (name) left = name;
      // An upper title stands over several columns: the merged cell says which ones; without any merged cell, up to the next title.
      const over = name || (m ? clean((get(m.r1) || top).v[m.c1]) : merges.length || !under ? '' : left);
      name = under && over && key(under) !== key(over) ? `${over} ${under}` : under || over;
    }
    names.push(name.slice(0, 200));
  }
  const seen = new Map(), cols: any[] = [], at_: number[] = [];
  names.forEach((name, i) => {
    if (!name && !used[i]) return;
    const col = { name: name || `Column ${letters(i)}`, from: [i], bare: !name, twice: false };
    const k = key(col.name), n = seen.get(k) || 0; seen.set(k, n + 1);
    c.base.set(i, k);
    if (n) { col.twice = true; col.name = `${col.name} (${n + 1})`; seen.set(key(col.name), 1); c.fx.twice = (c.fx.twice || []).concat(col.name).slice(0, 10); }
    cols.push(col); at_.push(i);
  });
  c.size(below.length, cols.length);
  c.fx.skipped = rows.filter((r: Dict) => r.n < at && filled(r)).slice(0, SHOWN).map(shown);
  c.fx.row = at;
  return { cols, rows: below.map((r: Dict) => ({ n: r.n, v: at_.map((i) => (r.v[i] === undefined ? '' : r.v[i])) })), head: end, first: at, names: cols.map((x) => x.name) };
}
const shown = (r: Dict) => ({ n: r.n, v: r.v.filter((x: any) => !blank(x)).slice(0, 6).map((x: any) => clean(x).slice(0, 40)) });
const dropWhere = (t: Dict, c: Dict, test: Fn) => { const out: any[] = []; for (const r of t.rows) { c.tick(); if (test(r)) { if (c.fx.dropped.push(shown(r)) > SHOWN) c.fx.dropped.pop(); } else out.push(r); } t.rows = out; };
/** Change the cells of some columns: fn(cell, row, column number) → the new cell. */
const mapCells = (t: Dict, c: Dict, columns: any, fn: Fn) => { for (const r of t.rows) { c.tick(); for (const i of columns) { const a = r.v[i], b = fn(a, r, i); if (b !== a) { r.v[i] = b; c.changed(t, r, i, a, b); } } } };
const where = (r: Dict, col: Dict) => [...new Set<any>(col.from.flatMap((f: string | number) => (typeof f === 'number' ? [f] : r.u[f])))];

const DO: Dict = {
  dropEmpty(t: any, s: any, c: any) { dropWhere(t, c, (r: Dict) => r.v.every(blank)); },
  dropRows(t: Dict, s: Dict, c: Dict) {
    const i = c.col(s.column), x = key(s.text);
    dropWhere(t, c, (r: Dict) => { const v = key(r.v[i]); return s.when === 'empty' ? v === '' : s.when === 'equals' ? v === x : s.when === 'starts' ? v.startsWith(x) : v.includes(x); });
    // «Total Jan» was dropped by its name, and this month there is «Total Feb»: said before Submit.
    if (c.i === c.lastDrop && totalRow(s.text)) { const left = t.rows.filter((r: Dict) => totalRow(r.v[i])); if (left.length) c.fx.still = left.slice(0, SHOWN).map(shown); }
  },
  fillDown(t: Dict, s: Dict, c: Dict) {
    const fill = c.cols(s.columns);
    if (!s.numbers) {      // «,,3» may be a total without a label: filled, it would be one more row of the last store
      const merged = c.merged(fill.flatMap((i: string | number) => t.cols[i].from));
      for (const r of t.rows) {
        c.tick();
        if (!fill.every((i: string | number) => blank(r.v[i])) || r.v.every(blank) || !r.v.every((x: any) => blank(x) || (isNumber(x) && !periodLike(x))) || merged(r.n)) continue;
        throw new Stop(`Row ${r.n} has only numbers (${shown(r).v.map(quote).join(', ')}) and no ${s.columns.length === 1 ? quote(s.columns[0]) : 'text'}. It may be a total without a label. Drop this row in a step before, or allow rows with only numbers in this step.`);
      }
    }
    for (const i of fill) {
      const id = t.cols[i].from.join('+'); let last = null, open = 0;
      for (const r of t.rows) {
        c.tick();
        if (!blank(r.v[i])) last = r;
        else if (r.v.every(blank)) continue;               // an empty row stays empty
        else if (!last) open++;
        else { const v = last.v[i]; c.changed(t, r, i, r.v[i], v); r.v[i] = v; r.f = Object.assign({}, r.f, { [id]: (last.f && last.f[id]) || last.n }); }
      }
      if (open) c.fx.open = (c.fx.open || 0) + open;
    }
  },
  trim(t: any, s: Dict, c: any[]) { mapCells(t, c, c.some(s.columns), (x: any) => (typeof x === 'string' ? clean(x) : x)); },
  replace(t: any, s: Dict, c: Dict) {
    mapCells(t, c, c.some(s.columns), (x: string) => {
      if (s.whole) return !blank(x) && clean(x) === clean(s.find) ? s.with : x;
      if (typeof x !== 'string' || !x.includes(s.find)) return x;
      return c.text(x.split(s.find).join(s.with), x.length);
    });
  },
  split(t: Dict, s: Dict, c: Dict) {
    const i = c.col(s.column), n = s.into.length;
    c.fresh(s.into, s.keep ? [] : [i]); c.size(t.rows.length, t.cols.length + n);
    for (const r of t.rows) {
      c.tick();
      const p = blank(r.v[i]) ? [] : String(r.v[i]).split(s.sep);
      if (p.length > n) { p.splice(n - 1, p.length, p.slice(n - 1).join(s.sep)); c.fx.longer = (c.fx.longer || 0) + 1; }
      if (p.length) c.fx.changed++;
      const parts = s.into.map((_: any, k: number) => clean(p[k]));
      if (p.length && c.fx.examples.length < 3) c.fx.examples.push({ row: r.n, column: s.column, from: clean(r.v[i]).slice(0, 80), to: parts.join(' | ').slice(0, 80) });
      r.v.splice(s.keep ? i + 1 : i, s.keep ? 0 : 1, ...parts);
    }
    t.cols.splice(s.keep ? i + 1 : i, s.keep ? 0 : 1, ...s.into.map((name: any) => ({ name, from: t.cols[i].from, head: t.cols[i].head })));
  },
  join(t: Dict, s: Dict, c: Dict) {
    const from = c.cols(s.columns), gone = s.keep ? [] : from, at = Math.min(...from);
    c.fresh([s.into], gone); c.size(t.rows.length, t.cols.length + 1);
    const stay = t.cols.map((_: any, i: any) => i).filter((i: any) => !gone.includes(i)), before = stay.filter((i: number) => i < at).length;
    for (const r of t.rows) {
      c.tick();
      const text = c.text(from.map((i: string | number) => r.v[i]).filter((x: any) => !blank(x)).map(clean).join(s.sep), 0);
      if (text) { c.fx.changed++; if (c.fx.examples.length < 3) c.fx.examples.push({ row: r.n, column: s.into, from: '', to: text.slice(0, 80) }); }
      r.v = stay.map((i: string | number) => r.v[i]); r.v.splice(before, 0, text);
    }
    const made = { name: s.into, from: [...new Set<any>(from.flatMap((i: string | number) => t.cols[i].from))] };
    t.cols = stay.map((i: string | number) => t.cols[i]); t.cols.splice(before, 0, made);
  },
  unpivot(t: Dict, s: Dict, c: Dict) {
    const keep = c.cols(s.keep), all = t.cols.map((_: any, i: any) => i), rest = all.filter((i: any) => !keep.includes(i));
    const take = s.others ? rest : c.cols(s.columns);
    if (!take.length) throw new Stop('No column is left to turn into rows: every column of the file is kept.');
    const bad = take.find((i: string | number) => t.cols[i].twice || t.cols[i].bare);
    if (bad !== undefined) throw new Stop(t.cols[bad].twice ? `Two columns have the same header: ${quote(t.cols[bad].name.replace(/ \(\d+\)$/, ''))}. Expected a different header for each column that is turned into rows.` : `${t.cols[bad].name} has values but no header.`);
    if (s.others) {
      // A total never becomes rows here, whatever stands beside it. New columns are taken in when they continue a series (months, weeks);
      // names without a series are remembered from the sample, and another one stops the file.
      const name = (i: string | number) => t.cols[i].name, sums = take.filter((i: any) => isTotal(name(i))), plain = take.filter((i: any) => !sums.includes(i)), kind = groupKind(plain.map(name));
      const others = kind ? plain.filter((i: any) => kindOf(name(i)) !== kind) : [], fits = kind && !others.length, fresh = s.seen ? plain.filter((i: any) => !s.seen.some((x: any) => key(x) === key(name(i)))) : [];
      const odd = sums.length ? sums : s.seen && !fresh.length ? [] : others, good = plain.filter((i: any) => !odd.includes(i)).map(name);
      if (!odd.length && fresh.length && !(c.learn && fits)) throw new Stop(`Found ${fresh.length === 1 ? 'a new column' : 'new columns'}: ${list(fresh.map(name))}. Expected only ${list(s.seen, 20)}, the columns of the sample file.`, { fresh: true });
      if (!odd.length && !s.seen && !fits && !c.learn) throw new Stop(`${list(plain.map(name), 5)} are not months or another series, so a new column would not be noticed. An admin must open this step with a sample file and save it again.`);
      if (c.learn) c.fx.seen = fits ? [] : s.seen || plain.map(name);
      if (odd.length) throw new Stop(`Expected only columns ${good.length ? 'like ' + list(good, 3) : 'with values to turn into rows'}, but found ${list(odd.map(name))}${sums.length ? ', which looks like a total or an average' : ''}. Keep ${odd.length === 1 ? 'this column' : 'these columns'}, or remove ${odd.length === 1 ? 'it' : 'them'} in a step before.`);
    } else {
      const fresh = rest.filter((i: any) => !take.includes(i));
      if (fresh.length) throw new Stop(`Found ${fresh.length === 1 ? 'a new column' : 'new columns'}: ${list(fresh.map((i: string | number) => t.cols[i].name))}. Expected ${list(s.keep.concat(s.columns), 20)}. Say in this step whether to keep ${fresh.length === 1 ? 'it' : 'them'} or to turn ${fresh.length === 1 ? 'it' : 'them'} into rows.`);
    }
    c.fresh([s.nameTo, s.valueTo], take);
    const id = 'u' + c.i, w = keep.length + 2, out: any[] = [], shared = take.map((i: string | number) => (t.cols[i].from.every((f: any) => typeof f === 'number') ? { [id]: t.cols[i].from } : null));
    c.fx.taken = take.map((i: string | number) => t.cols[i].name); c.fx.empty = 0; c.fx.kept = !!s.empty;
    for (const r of t.rows) {
      c.tick();
      if (r.v.every(blank)) continue;
      const kept = keep.map((i: string | number) => r.v[i]);
      for (const [k, i] of take.entries()) {
        const x = r.v[i];
        if (blank(x)) { c.fx.empty++; if (!s.empty) continue; }
        out.push({ n: r.n, v: kept.concat([t.cols[i].name, x]), u: shared[k] && !r.u ? shared[k] : Object.assign({}, r.u, { [id]: where(r, t.cols[i]) }), f: r.f });
      }
      c.size(out.length, w);
    }
    t.cols = keep.map((i: string | number) => t.cols[i]).concat([{ name: s.nameTo, from: [id], head: true }, { name: s.valueTo, from: [id] }]);
    t.rows = out;
  },
  rename(t: Dict, s: Dict, c: Dict) {
    const from = c.cols(s.columns.map((x: Dict) => x.from)), to = s.columns.map((x: Dict) => x.to);
    if (s.map) {        // the item's column wins over another column of the file that has the same name
      const lost = t.cols.map((_: any, i: any) => i).filter((i: string | number) => !from.includes(i) && to.some((x: any) => key(x) === key(t.cols[i].name)));
      if (lost.length) { c.fx.lost = lost.map((i: string | number) => t.cols[i].name); const was = from.map((i: string | number) => t.cols[i]); without(t, c, lost); from.splice(0, from.length, ...was.map((x: any) => t.cols.indexOf(x))); }
    }
    c.fresh(to, from);
    from.forEach((i: string | number, k: string | number) => { t.cols[i] = Object.assign({}, t.cols[i], { name: to[k], twice: false, bare: false }); });
    c.fx.renamed = s.columns;
  },
  remove(t: Dict, s: Dict, c: Dict) {
    const have = s.columns.filter((x: any) => c.has(x) >= 0), gone = s.columns.filter((x: any) => c.has(x) < 0);
    if (gone.length) c.fx.absent = gone;
    if (have.length >= t.cols.length) throw new Stop('This would remove every column of the file.');
    without(t, c, c.cols(have)); c.fx.removed = have;
  },
  number(t: any, s: Dict, c: Dict) {
    const read = numberReader(s.decimal, s.group), like = `1${s.group}234${s.decimal}56`;
    mapCells(t, c, c.cols(s.columns), (x: any, r: any, i: any) => {
      if (typeof x !== 'string' || blank(x)) return x;
      const n = read(x);
      if (n === null) { c.wrong(t, r, i, `${quote(x)} is not a number written like ${like}.`); return x; }
      return n;
    });
  },
  date(t: any, s: Dict, c: Dict) {
    const like = ({ dmy: '31/12/2026', mdy: '12/31/2026', ymd: '2026-12-31', my: 'Jan 2026' } as Dict)[s.order];
    mapCells(t, c, c.cols(s.columns), (x: any, r: any, i: any) => {
      if (blank(x)) return x;
      const d = readDate(x, s.order);
      if (d === null) { c.wrong(t, r, i, `${quote(x)} is not a date written like ${like}.`); return x; }
      return d;
    });
  },
};
function without(t: Dict, c: Dict, gone: any) {
  const stay = t.cols.map((_: any, i: any) => i).filter((i: any) => !gone.includes(i));
  t.cols = stay.map((i: string | number) => t.cols[i]);
  for (const r of t.rows) { c.tick(); r.v = stay.map((i: string | number) => r.v[i]); }
}

/** Where a cell of the result was in the file: { row, column: «Feb (D)» } and, for a filled cell, a word about it. */
function placeOf(t: Dict, r: Dict, i: number) {
  const col = t.cols[i], at = where(r, col);
  const from = col.from.map((f: string | number) => (r.f || {} as Dict)[f]).find(Boolean) || (r.f || {} as Dict)[col.from.join('+')];
  return { row: col.head ? t.head : r.n, column: at.map((k) => `${t.origin.get(k) || 'no header'} (${letters(k)})`).join(' + '), note: from && from !== r.n ? ` (filled down from row ${from})` : '' };
}

/** What the steps share: limits, columns by name, and the notes for the screen (fx). */
function helper(state: Dict) {
  const c: Dict = {
    i: -1, fx: null, t: null, ticks: 0, grown: 0, learn: !!state.learn, lastDrop: -1, base: new Map(),
    /** Rows whose blank cell lies under a merged cell of these file columns: Excel itself says what belongs there. Asked in the order of the file. */
    merged(from: any[]) {
      const m = state.merges.filter((x: Dict) => x.r2 > x.r1 && from.some((f: number) => f >= x.c1 && f <= x.c2)).sort((a: Dict, b: Dict) => a.r1 - b.r1); let k = 0;
      return (n: number) => { while (k < m.length && m[k].r2 < n) k++; return k < m.length && m[k].r1 < n; };
    },
    tick() { if (!(++c.ticks & 1023) && Date.now() > state.until) throw new Stop(`The cleaning steps took longer than ${Math.round(state.ms / 1000)} seconds. Upload a smaller file.`); },
    size(rows: number, cols: number) {
      if (rows > LIMITS.rows) throw new Stop(`This gives more than ${LIMITS.rows.toLocaleString('en-US')} rows. Upload a smaller file.`);
      if (rows * cols > LIMITS.cells) throw new Stop(`This gives more than ${LIMITS.cells.toLocaleString('en-US')} cells. Upload a smaller file.`);
    },
    text(s: any, was: number) {
      if (s.length > LIMITS.text) throw new Stop(`A cell becomes longer than ${LIMITS.text.toLocaleString('en-US')} characters.`);
      if ((c.grown += Math.max(0, s.length - was)) > LIMITS.grown) throw new Stop('The texts become too long. Upload a smaller file.');
      return s;
    },
    has: (name: any) => { const k = key(name); return c.t.cols.findIndex((x: Dict) => key(x.name) === k); },
    col(name: any) {
      const i = c.has(name);
      if (i >= 0) return i;
      // The usual reason: somebody added or removed a title row above the table.
      const k = key(name), at = state.rows.slice(0, 60).find((r: Dict) => (r.n < c.t.first || r.n > c.t.head) && r.v.some((x: any) => key(x) === k) && r.v.every((x: any) => !isNumber(x) || periodLike(x)));
      throw new Stop(`Expected a column ${quote(name)}. The columns here are ${list(c.t.cols.map((x: Dict) => x.name), 20)}.${at ? ` ${quote(name)} is in row ${at.n} of the file; the header is read from row ${c.t.first}.` : ''}`);
    },
    cols: (names: any[]) => [...new Set<any>(names.map(c.col))],
    some: (names: any) => (names.length ? c.cols(names) : c.t.cols.map((_: any, i: any) => i)),
    fresh(names: any[], gone: any) { const k = names.map(key), i = c.t.cols.findIndex((x: Dict, j: any) => !gone.includes(j) && k.includes(key(x.name))); if (i >= 0) throw new Stop(`There is already a column ${quote(c.t.cols[i].name)}. Choose another name.`); },
    changed(t: Dict, r: Dict, i: string | number, a: any, b: any) { c.fx.changed++; if (c.fx.examples.length < 3) c.fx.examples.push({ row: r.n, column: t.cols[i].name, from: String(a ?? '').slice(0, 80), to: String(b ?? '').slice(0, 80) }); },
    wrong(t: any, r: any, i: any, message: string) {
      const p = placeOf(t, r, i), id = `${p.row}|${p.column}|${message}`;
      if (state.said.has(id)) return;                 // one header cell above many rows is one problem
      if (state.said.size < 20000) state.said.add(id);
      state.wrong++; if (state.errors.length < 200) state.errors.push({ row: p.row, column: p.column, message: message + p.note });
    },
  };
  return c;
}
const cut = (t: Dict, n: any) => ({ columns: t.cols.map((x: Dict) => x.name), rows: t.rows.slice(0, n).map((r: Dict) => ({ n: r.n, v: r.v.slice() })) });
const grid = (file: any, n: any) => { const rows = file.rows.slice(0, n), w = Math.min(60, rows.reduce((m: number, r: Dict) => Math.max(m, r.v.length), 0)); return { columns: Array.from({ length: w }, (_, i) => letters(i)), rows: rows.map((r: Dict) => ({ n: r.n, v: r.v.slice(0, w) })), raw: true }; };

/** opt: look = the step whose rows before and after are wanted (default: the file and the result), sample = how many rows of each. */
function run(book: Dict, steps: any[] | undefined, opt: Dict = {}) {
  const sample = opt.sample || 0, look = Number.isInteger(opt.look) ? opt.look : -1, ms = opt.ms || LIMITS.ms;
  const state = { ms, until: Date.now() + ms, learn: !!opt.learn, merges: [] as any[], rows: [] as any[], errors: [] as any[], wrong: 0, said: new Set<any>() }, c = helper(state), fx: any = [], stepCols: any[] = [];
  const out: Dict = { fx, stepCols, before: null, after: null };
  let t: any = null, file: any = null, sheet = '';
  const start = (i: number) => { c.i = i; c.t = t; c.fx = { step: i, do: i < 0 ? 'header' : steps![i].do, title: i < 0 ? TITLES.header : titleOf(steps![i]), in: t ? t.rows.length : file ? file.rows.length : 0, out: 0, dropped: [] as any[], changed: 0, examples: [] as any[] }; };
  const end = () => { c.fx.out = t ? t.rows.length : file.rows.length; fx.push(c.fx); };
  const load = (k: number) => { file = opt.read ? opt.read(k) : book.read(k); state.rows = file.rows; state.merges = file.merges || []; sheet = (book.sheets[k] || { name: '' }).name; };
  try {
    const on = steps!.map((s: any, i: any) => [s, i]).filter(([s]) => !s.off);
    const first = on[0] && on[0][0].do === 'sheet' ? on.shift() : null;
    if (first) {
      start(first[1]);
      if (book.kind !== 'xlsx') throw new Stop(`Expected an Excel file with a sheet ${quote(first[0].name)}, but this is a CSV file.`);
      const k = book.sheets.findIndex((x: Dict) => key(x.name) === key(first[0].name));
      if (k < 0) throw new Stop(`Expected a sheet ${quote(first[0].name)}. The sheets of this file are ${list(book.sheets.map((x: Dict) => x.name), 20)}.`);
      load(k); c.fx.sheet = sheet; end();
    } else load(0);
    if (look < 0 || look === c.i) out.before = grid(file, sample);
    if (look >= 0 && look === c.i) out.after = grid(file, sample);
    const header = on[0] && on[0][0].do === 'header' ? on.shift() : null;
    start(header ? header[1] : -1);
    if (look >= 0 && look === c.i) out.before = grid(file, sample);
    t = headerOf(file, header ? header[0].row : 0, !!header && header[0].rows === 2, c);
    t.origin = new Map<string, any>(t.cols.map((x: Dict) => [x.from[0], x.name]));
    out.first = t.first;
    if (header) end();
    if (look >= 0 && look === c.i) out.after = cut(t, sample);
    for (const [s, i] of on) if (s.do === 'dropRows') c.lastDrop = i;
    for (const [s, i] of on) {
      start(i); stepCols[i] = t.cols.map((x: Dict) => x.name);
      if (look === i) out.before = cut(t, sample);
      DO[s.do](t, s, c);
      if (state.wrong) throw new Stop(state.wrong === 1 ? state.errors[0].message : `${state.wrong.toLocaleString('en-US')} cells could not be read.`, { errors: state.errors, errorCount: state.wrong });
      end();
      if (look === i) out.after = cut(t, sample);
    }
    if (!t.rows.length) throw new Stop('No rows are left after the cleaning steps.', { after: true });
  } catch (e) {
    if (!(e instanceof Stop)) throw e;
    return Object.assign(out, { ok: false, sheet, failed: { step: (e as Dict)['after'] ? -1 : c.i, title: (e as Dict)['after'] ? '' : c.fx ? c.fx.title : '', message: e.message, errors: (e as Dict)['errors'] || [], errorCount: (e as Dict)['errorCount'] || 1, fresh: (e as Dict)['fresh'] } });
  }
  if (look < 0 || !out.after) out.after = cut(t, sample);
  return Object.assign(out, { ok: true, sheet, columns: t.cols.map((x: Dict) => x.name), rows: t.rows, table: t, state: { file, c },
    /** Headers that are twice in the file while both columns are still here, and only one of them is among names: which one is meant? */
    twins(names: any[]) {
      const used = t.cols.filter((x: Dict) => names.some((n: any) => key(n) === key(x.name))), src = new Map();
      for (const x of used) for (const f of x.from) if (typeof f === 'number') src.set(c.base.get(f), f);
      return t.cols.filter((x: Dict) => x.twice && !used.includes(x) && src.has(c.base.get(x.from[0])))
        .map((x: Dict) => ({ name: x.name.replace(/ \(\d+\)$/, ''), at: [src.get(c.base.get(x.from[0])), x.from[0]].sort((a, b) => a - b).map(letters) }));
    },
    /** row = one of rows, column = a name in columns → its place in the file. */
    place: (r: any, column: any) => { const i = t.cols.findIndex((x: Dict) => key(x.name) === key(column)); return i < 0 ? null : placeOf(t, r, i); } });
}

// ── suggestions ─────────────────────────────────────────────────────────────────
const isNumber = (x: string) => typeof x === 'number' || (typeof x === 'string' && /^[-(+]?\d[\d.,' ]*\)?$/.test(clean(x)));
const periodLike = (x: any) => { const k = kindOf(x); return !!k && k !== 'series:#'; };      // «1» in a row of data is not the header «1»
/** The header is the first row that is about as wide as the table and holds no plain numbers. */
function headerGuess(file: Dict) {
  const rows = file.rows.slice(0, 60).map((r: Dict) => ({ n: r.n, v: r.v, full: r.v.map((x: any, i: any) => (blank(x) ? -1 : i)).filter((i: number) => i >= 0) }));
  const width = Math.max(0, ...rows.map((r: Dict) => r.full.length));
  if (width < 2) return null;
  const words = (r: Dict) => r.full.every((i: string | number) => !isNumber(r.v[i]) || periodLike(r.v[i]));      // a year or a month is a header too
  const k = rows.findIndex((r: Dict) => r.full.length >= Math.max(2, width * 0.6) && words(r));
  if (k < 0) return null;
  // Two header rows: a second row of words fills cells that the upper one leaves empty, and numbers start below it.
  const pair = (u: Dict, l: Dict, d: Dict) => u && l && d && l.n === u.n + 1 && u.full.length > 0 && l.full.length > 1 && words(u) && words(l) && u.full.some((i: number) => i > 0)
    && l.full.some((i: string | number) => blank(u.v[i])) && l.full.some((i: number) => i > 0 && isNumber(d.v[i]) && !periodLike(d.v[i]));
  if (pair(rows[k], rows[k + 1], rows[k + 2])) return { do: 'header', row: rows[k].n, rows: 2 };
  if (pair(rows[k - 1], rows[k], rows[k + 1])) return { do: 'header', row: rows[k - 1].n, rows: 2 };
  return { do: 'header', row: rows[k].n, rows: 1 };
}
const valuesOf = (t: Dict, i: string | number) => t.rows.map((r: Dict) => r.v[i]).filter((x: any) => !blank(x));
const FIND = [
  (t: Dict) => (t.rows.some((r: Dict) => r.v.every(blank)) ? { do: 'dropEmpty' } : null),
  (t: Dict) => {
    for (let i = 0; i < t.cols.length; i++) {
      const hit = t.rows.find((r: Dict) => totalRow(r.v[i]));      // the whole text: «starts with Total» would also drop «TotalEnergies»
      if (hit) return { do: 'dropRows', column: t.cols[i].name, when: 'equals', text: clean(hit.v[i]).slice(0, 200) };
    }
    return null;
  },
  (t: Dict) => {        // a total without a label: only numbers, and blank in a column that every other row fills with text
    const rows = t.rows.filter((r: Dict) => !r.v.every(blank)), bare = rows.filter((r: Dict) => r.v.every((x: any) => blank(x) || (isNumber(x) && !periodLike(x))));
    if (!bare.length || bare.length > rows.length * 0.3) return null;
    const i = t.cols.findIndex((_: any, k: string | number) => rows.every((r: Dict) => blank(r.v[k]) === bare.includes(r) && (blank(r.v[k]) || !isNumber(r.v[k]))));
    return i < 0 ? null : { do: 'dropRows', column: t.cols[i].name, when: 'empty' };
  },
  (t: Dict) => {
    const found: any[] = [];
    for (let i = 0; i < Math.min(4, t.cols.length - 1); i++) {
      const v = t.rows.map((r: Dict) => r.v[i]), gaps = v.filter(blank).length, texts = v.filter((x: any) => typeof x === 'string' && !blank(x) && !isNumber(x)).length;
      if (!v.length || blank(v[0]) || !texts || texts + gaps < v.length || gaps < v.length * 0.3) break;
      found.push(t.cols[i].name);
    }
    return found.length ? { do: 'fillDown', columns: found } : null;
  },
  (t: Dict) => (t.rows.some((r: Dict) => r.v.some((x: string) => typeof x === 'string' && x !== clean(x) && !blank(x))) ? { do: 'trim', columns: [] as any[] } : null),
  (t: Dict) => { const kind = mainKind(t.cols.map((x: Dict) => x.name)), sums = kind ? t.cols.filter((x: Dict) => isTotal(x.name)).map((x: Dict) => x.name) : []; return sums.length ? { do: 'remove', columns: sums } : null; },
  (t: Dict) => {
    const kind = mainKind(t.cols.map((x: Dict) => x.name)), take = kind ? t.cols.filter((x: Dict) => kindOf(x.name) === kind) : [];
    if (!take.length || take.length === t.cols.length) return null;
    const word = ({ month: 'Month', 'series:m': 'Month', 'series:month': 'Month', 'series:thang': 'Month', 'series:thg': 'Month', 'series:quy': 'Quarter', day: 'Date', year: 'Year', 'series:q': 'Quarter', 'series:quarter': 'Quarter', 'series:w': 'Week', 'series:week': 'Week' } as Dict)[kind] || 'Period';
    const keep = t.cols.filter((x: any) => !take.includes(x)).map((x: Dict) => x.name), free = (n: string) => { let k = n, j = 2; while (keep.some((x: any) => key(x) === key(k))) k = `${n} ${j++}`; return k; };
    return { do: 'unpivot', others: true, keep, nameTo: free(word), valueTo: free('Value'), empty: false };
  },
  (t: Dict) => {
    for (const group of ['.', ' ']) {
      const read = numberReader(',', group), cols = t.cols.filter((_: any, i: any) => {
        const v = valuesOf(t, i).filter((x: any) => typeof x === 'string');
        return v.length && v.every((x: any) => read(x) !== null) && v.some((x: any) => /,\d{1,2}\)?$|,\d{4,}\)?$|\..*,|\.\d{3}\./.test(clean(x)));      // «1.234» alone could be either
      }).map((x: Dict) => x.name);
      if (cols.length) return { do: 'number', columns: cols, decimal: ',', group };
    }
    return null;
  },
  ...['mdy', 'dmy', 'my'].map((order) => (t: Dict) => {
    const cols = t.cols.filter((_: any, i: any) => {
      const v = valuesOf(t, i);
      if (!v.length || !v.every((x: any) => typeof x === 'string' && readDate(x, order) !== null)) return false;
      // Only what Data entry does not read by itself: month first, dots, month names.
      if (order === 'mdy') return v.some((x: any) => readDate(x, 'dmy') === null);
      return v.some((x: any) => (order === 'my' ? /[a-z]/i.test(clean(x)) || /^\d{1,2}[/-]\d{4}$|^\d{4}[/-]\d{1,2}$/.test(clean(x)) : /^\d{1,2}(\.\d{1,2}\.|[ -][A-Za-z])/.test(clean(x)) || /^\d{1,2}[/-]\d{1,2}[/-]\d{2}$/.test(clean(x))));
    }).map((x: Dict) => x.name);
    return cols.length ? { do: 'date', columns: cols, order } : null;
  }),
];
function suggest(book: Dict, steps: any[] | undefined, opt: Dict = {}) {
  const found: any[] = [], on = steps!.filter((s: Dict) => !s.off);
  let sheet = on.find((s: Dict) => s.do === 'sheet') || null, header = on.find((s: Dict) => s.do === 'header') || null;
  const read = opt.read || ((k: any) => book.read(k));
  if (!sheet && !on.length && book.kind === 'xlsx' && book.sheets.length > 1) {
    const size = (k: number) => read(k).rows.filter((r: Dict) => r.v.filter((x: any) => !blank(x)).length > 1).length, k = size(0) < 2 ? book.sheets.findIndex((s: Dict, i: any) => i && !s.hidden && size(i) > 1) : -1;
    if (k > 0) found.push(sheet = { do: 'sheet', name: book.sheets[k].name });
  }
  if (!header && on.every((s: Dict) => s.do === 'sheet')) {
    const k = sheet ? book.sheets.findIndex((s: Dict) => key(s.name) === key(sheet.name)) : 0;
    if (k < 0) return [];
    const file = read(k), first = file.rows.find((r: Dict) => r.v.some((x: any) => !blank(x)));
    header = headerGuess(file);
    if (header && first && (header.row !== first.n || header.rows === 2)) found.push(header);
  }
  // The steps that are there already, then each suggestion on top of the one before: they belong together.
  const res = run(book, on.filter((s: Dict) => s.do === 'sheet').concat(found, on.filter((s: Dict) => s.do !== 'sheet')), Object.assign({}, opt, { learn: true }));
  if (!res.ok) return found;
  const { table: t, state } = res;
  find: for (const find of FIND) for (let n = 0; n < 10; n++) {      // «Total» and «Grand total» are two steps
    const s = find(t);
    if (!s) break;
    const c = state.c; c.i = 100 + found.length; c.t = t; c.fx = { dropped: [] as any[], changed: 0, examples: [] as any[] };
    try { DO[s.do](t, s, c); } catch (e) { if (!(e instanceof Stop)) throw e; if (s.do === 'fillDown') break; break find; }      // «Fill down» stops before it changes a row
    found.push(s);
    if (s.do !== 'dropRows') break;
  }
  return found;
}

export = { check, run, suggest, commasFit, titleOf, TITLES, LIMITS, _test: { isTotal, kindOf, mainKind, readDate, numberReader, letters } };
