/* query/engine.ts — the part of Dixi's query compiler that is the SAME in the browser and on the server.
 *
 *   • The formula language of calculated fields: parse once, then either translate to SQL (query/rowsql.js, per dialect)
 *     or evaluate in JavaScript. One parser, so a formula that is valid in Explore is valid at the source.
 *   • Date levels (year / quarter / month / day) as plain strings, the way both targets return them.
 *   • A small engine that runs a view spec on rows already in memory (a report's embedded data, tests), giving the
 *     same groups and numbers the SQL target gives at the source.
 *   • Quick table calculations (running total, percent of total, difference, rank) — always computed AFTER
 *     aggregation, here, so they are identical whatever the source.
 *
 * No dependencies; works as a browser script (window.DixiQuery) and as a Node module (require).
 * Design: the Explore design notes, «v4», §2–§4. */
import type { Aggregate, Ast, AstInfo, BinsDef, Dim, Filter, Level, Measure, Resolver, Row, RunParts, Signature, Value, ValueType, GroupDef } from '../types/view.js';
import type { Dict } from '../types/core.js';

var AGG = ['SUM', 'AVG', 'MIN', 'MAX', 'COUNT', 'COUNTD', 'MEDIAN', 'PERCENTILE', 'STDEV'];
/* How an aggregation is named in a tree and in a request: sum, avg, min, max, count, countd, stdev (of a sample), median, and p90 for the
 * 90th percentile (p97.5 …). A percentile between two values is on the straight line between them, in every source: rank (n - 1) × share. */
/** The share of a percentile: median 0.5, p90 0.9; null for every other aggregation. */
function share(fn: any): number | null { if (fn === 'median') return 0.5; var m = /^p(\d{1,2}(?:\.\d{1,4})?)$/.exec(String(fn)), v = m ? Number(m[1]) : 0; return v > 0 ? Number((v / 100).toFixed(6)) : null; }
function percentile(s: number) { var v = Number((s * 100).toFixed(4)); return v === 50 ? 'median' : 'p' + v; }
function isFn(fn: any) { return typeof fn === 'string' && (['sum', 'avg', 'min', 'max', 'count', 'countd', 'stdev'].indexOf(fn) >= 0 || share(fn) !== null); }
/** Aggregations of numbers only. */
function ofNumbers(fn: string) { return fn === 'sum' || fn === 'avg' || fn === 'stdev' || share(fn) !== null; }
/** Written in a formula: p90 → PERCENTILE([Order value], 0.9). */
function aggText(fn: string, x: string) { var s = share(fn); return s === null || fn === 'median' ? fn.toUpperCase() + '(' + x + ')' : 'PERCENTILE(' + x + ', ' + s + ')'; }
/* Functions worked out on one value at a time: the types they take and the type they give. «lit» = a constant written in the
 * formula (whole number or text), because the sources disagree on everything else. query/rowsql.js writes them per source. */
var FUNCS: Dict<Signature> = {
  ABS: { a: ['number'], r: 'number' }, ROUND: { a: ['number', 'int?'], r: 'number' }, FLOOR: { a: ['number'], r: 'number' }, CEILING: { a: ['number'], r: 'number' },
  LEFT: { a: ['string', 'int'], r: 'string' }, RIGHT: { a: ['string', 'int'], r: 'string' }, LENGTH: { a: ['string'], r: 'number' }, UPPER: { a: ['string'], r: 'string' },
  LOWER: { a: ['string'], r: 'string' }, TRIM: { a: ['string'], r: 'string' }, CONTAINS: { a: ['string', 'text'], r: 'boolean' }, STARTSWITH: { a: ['string', 'text'], r: 'boolean' },
  REPLACE: { a: ['string', 'text', 'text'], r: 'string' }, CONCAT: { a: ['string', 'string'], more: 'string', r: 'string' },
  YEAR: { a: ['date'], r: 'number' }, QUARTER: { a: ['date'], r: 'number' }, MONTH: { a: ['date'], r: 'number' }, WEEKDAY: { a: ['date'], r: 'number' }, DAY: { a: ['date'], r: 'number' },
  HOUR: { a: ['datecol'], r: 'number' }, DATEADD: { a: ['unit', 'int', 'date'], r: 'date' }, DATEDIFF: { a: ['unit', 'date', 'date'], r: 'number' }, TODAY: { a: [], r: 'date' },
  ISNULL: { a: ['any'], r: 'boolean' }, IFNULL: { a: ['any', 'same'], r: 'same' }
};
var UNITS: Dict<string[]> = { DATEADD: ['day', 'week', 'month', 'quarter', 'year'], DATEDIFF: ['day', 'month', 'year'] };
var LEVELS = ['year', 'quarter', 'month', 'week', 'day'];
// Parts of a date that come round again: numbers in their own order, not points in time (weekday 1 = Monday, moy = month of year).
var PARTS = ['weekday', 'moy', 'hour'];
var DOW = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
var MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/* ── formula language ────────────────────────────────────────────────────────────────────────────────
 * expr   := and ('OR' and)* ·  and := not ('AND' not)* ·  not := 'NOT' not | cmp
 * cmp    := sum [('=' | '<>' | '<' | '<=' | '>' | '>=') sum | ['NOT'] 'IN' '(' constant (',' constant)* ')']
 * sum    := term (('+' | '-') term)* ·  term := factor (('*' | '/') factor)*
 * factor := number | "text" | TRUE | FALSE | DATE("2026-01-31") | '-' factor | '(' expr ')' | [Field]
 *         | AGG '(' expr ')' | AGG '(' PER '(' [Field] (',' [Field])* ',' expr ')' ')' | FUNC '(' … ')' | IF expr THEN expr (ELSEIF expr THEN expr)* [ELSE expr] END
 * resolve(name) → { kind: 'col', name, type } | { kind: 'calc', name, ast } | null.
 *
 * A formula lives on ONE of two levels: worked out for each row («IF [Net sales] > 100 THEN "Large" …») or, once a SUM, an
 * AVG… is in it, one number per group. Mixing them has no meaning and is refused. The row level is accepted only where the
 * caller asks for it (opts.rows: models and Explore); everywhere else a plain column must sit inside an aggregation.
 * No text of a person reaches a source: the tree is written out again per source, text and dates as escaped constants. */
var TOKEN = /\s*("(?:[^"]|"")*"|'(?:[^']|'')*'|\d+(?:\.\d+)?|\[[^\]]{1,120}\]|[A-Za-z_]+|<>|<=|>=|[()+\-*\/,=<>])/y;
var TYPE_NAME: Dict<string> = { number: 'a number', string: 'text', date: 'a date', boolean: 'TRUE or FALSE' };
function parse(src: any, resolve: Resolver, opts?: any) {
  src = String(src == null ? '' : src);
  var rowsOk = !!(opts && opts.rows);
  if (src.length > 20000) throw new Error('The formula exceeds the limit of 20,000 characters.');
  var toks: any[] = [], i = 0, m;
  while (i < src.length) {
    if (/\s/.test(src[i])) { i++; continue; }
    TOKEN.lastIndex = i; m = TOKEN.exec(src);
    if (!m) throw new Error(/["']/.test(src[i]) ? 'Text is not closed: ' + src.slice(i, i + 20) + ' …' : 'Unexpected "' + src.slice(i, i + 10) + '".');
    toks.push(m[1]); i = TOKEN.lastIndex;
  }
  if (!toks.length) throw new Error('Enter a formula, e.g. SUM([Gross profit]) / SUM([Net sales]).');
  if (toks.length > 6000) throw new Error('The formula is too long.');
  var k = 0, depth = 0, branches = 0;
  var PER = 'PER stands inside an aggregation and works out a total for each value of a field, e.g. AVG(PER([Customer ID], SUM([Net sales]))): the average total of a customer.';
  function peek() { return toks[k]; }
  function next() { return toks[k++]; }
  function word(w: string) { var t = peek(); return t !== undefined && t.toUpperCase() === w; }
  function want(t: string, what?: string) { if (next() !== t) throw new Error('Missing "' + t + '"' + (what ? ' ' + what : '') + '.'); }
  function wantWord(w: string, after: string) { if (!word(w)) throw new Error('Missing ' + w + ' ' + after + '.'); next(); }
  var quoted = function (t: string | undefined) { return t !== undefined && (t[0] === '"' || t[0] === "'"); };
  var unquote = function (t: string) { var q = t[0]; return t.slice(1, -1).split(q + q).join(q); };
  function expr(): Ast { var a = and(); while (word('OR')) { next(); a = { t: 'or', a: a, b: and() }; } return a; }
  function and(): Ast { var a = not(); while (word('AND')) { next(); a = { t: 'and', a: a, b: not() }; } return a; }
  function not(): Ast { if (word('NOT')) { next(); return { t: 'not', a: deeper(not) }; } return cmp(); }
  function cmp(): Ast {
    var a = sum(), t = peek();
    if (t === '=' || t === '<>' || t === '<' || t === '<=' || t === '>' || t === '>=') { next(); return { t: 'cmp', op: t, a: a, b: sum() }; }
    var neg = word('NOT') && String(toks[k + 1]).toUpperCase() === 'IN'; if (neg) next();
    if (!word('IN')) return a;
    next(); want('(', 'after IN');
    var list = [];
    do {
      var c = fac(), v: Ast = c.t === 'neg' && c.a.t === 'num' ? { t: 'num', v: -c.a.v } : c;
      if (['num', 'str', 'date', 'bool'].indexOf(v.t) < 0) throw new Error('IN accepts only constants, e.g. IN ("North", "South").');
      list.push(v);
    } while (peek() === ',' && next());
    want(')', 'to close IN');
    if (list.length > 500) throw new Error('IN accepts at most 500 values.');
    var r: Ast = { t: 'in', a: a, list: list };
    return neg ? { t: 'not', a: r } : r;
  }
  function sum(): Ast { var a = term(); while (peek() === '+' || peek() === '-') { var op = next(); a = { t: 'op', op: op, a: a, b: term() }; } return a; }
  function term(): Ast { var a = fac(); while (peek() === '*' || peek() === '/') { var op = next(); a = { t: 'op', op: op, a: a, b: fac() }; } return a; }
  function deeper(fn: () => Ast) { if (++depth > 60) throw new Error('The formula has too many nested levels.'); try { return fn(); } finally { depth--; } }
  function fac() { return deeper(factor); }
  function name(tk: string) { return tk.slice(1, -1); }
  function factor(): Ast {
    var tk = next();
    if (tk == null) throw new Error('The formula is incomplete.');
    if (/^\d/.test(tk)) return { t: 'num', v: Number(tk) };
    if (quoted(tk)) return { t: 'str', v: unquote(tk) };
    if (tk === '-') return { t: 'neg', a: fac() };
    if (tk === '(') { var e = expr(); want(')'); return e; }
    if (tk[0] === '[') {
      var f = resolve(name(tk));
      if (!f) throw new Error('No field ' + tk + '.');
      if (f.kind === 'calc') return { t: 'calc', name: f.name, ast: f.ast };
      if (!rowsOk) throw new Error('Wrap ' + tk + ' in an aggregation, e.g. SUM(' + tk + ').');
      return { t: 'col', col: f.name, type: f.type };
    }
    var fn = tk.toUpperCase();
    if (AGG.indexOf(fn) >= 0 || (fn === 'SS' && opts && opts.parts)) return aggregate(fn);         // SS: a part of STDEV, asked for by query/grain.ts only
    if (fn === 'IF') return branch();
    if (fn === 'TRUE' || fn === 'FALSE') return { t: 'bool', v: fn === 'TRUE' };
    if (fn === 'DATE') {
      want('(', 'after DATE'); var d = next(); want(')', 'to close DATE');
      var v = quoted(d) ? unquote(d) : '';
      if (!/^\d{4}-\d{2}-\d{2}$/.test(v) || isNaN(Date.parse(v)) || new Date(v + 'T00:00:00Z').toISOString().slice(0, 10) !== v) throw new Error('DATE requires a day in quotes, e.g. DATE("2026-01-31").');
      return { t: 'date', v: v };
    }
    if (FUNCS[fn]) return call(fn);
    if (fn === 'PER') throw new Error(PER);
    if (fn === 'CASE') throw new Error('CASE is not available. Use IF … THEN … ELSEIF … THEN … ELSE … END.');
    throw new Error('Unknown function or term "' + tk + '". Available functions: ' + AGG.concat(['IF'], Object.keys(FUNCS), ['DATE']).join(', ') + '.');
  }
  function aggregate(fn: string): Ast {
    var num = ['SUM', 'AVG', 'MEDIAN', 'PERCENTILE', 'STDEV', 'SS'].indexOf(fn) >= 0, pc = fn === 'PERCENTILE';
    /** The end of the aggregation → its name in the tree. */
    var end = function (what: string) {
      if (!pc) { want(')', what); return fn.toLowerCase(); }
      var t = next() === ',' ? next() : '', v = /^\d/.test(t || '') ? Number(t) : NaN, shut = next() === ')';
      if (!(v > 0 && v < 1 && shut)) throw new Error('PERCENTILE requires a field and a share between 0 and 1, e.g. PERCENTILE([Order value], 0.9): 90% of the rows have this value or a lower one.');
      return percentile(v);
    };
    want('(', 'after ' + fn);
    if (peek() === undefined || peek() === ')') throw new Error(fn + ' requires a [Field].');
    if (word('PER') && toks[k + 1] === '(') { var each = per(fn); return { t: 'agg', fn: end('to close ' + fn), each: each }; }
    var one = peek()[0] === '[' && toks[k + 1] === (pc ? ',' : ')'), c = one ? resolve(name(peek())) : null;
    if (one && !c) throw new Error('No field ' + peek() + '.');
    if (c && c.kind === 'col') {                                   // SUM([Net sales]): the plain case, kept as { fn, col }
      next();
      if (c.type !== 'number' && num)
        throw new Error(fn + ' requires a numeric field. Use COUNTD([' + (c.label || c.name) + ']) to count distinct values.');
      return { t: 'agg', fn: end('to close ' + fn), col: c.name };
    }
    if (!rowsOk && !c) { if (peek()[0] !== '[') throw new Error(fn + ' requires a [Field].'); next(); want(')', 'after ' + toks[k - 1]); }
    var row = expr(), full = end('to close ' + fn);
    var o = info(row);
    if (o.level === 'agg') throw new Error(c ? '[' + c.name + '] is already aggregated. Use it without ' + fn + '.' : fn + ' cannot contain another aggregation.');
    if (!o.level) throw new Error(fn + ' requires a [Field].');
    if (o.type !== 'number' && num) throw new Error(fn + ' requires a number, and this gives ' + TYPE_NAME[o.type] + '.');
    return { t: 'agg', fn: full, row: row };
  }
  /** PER([Customer ID], SUM([Net sales])): the fields, then what is totalled for each of their values. */
  function per(fn: string) {
    if (!rowsOk) throw new Error('PER is available only in models and Explore.');
    if (fn === 'COUNTD' || fn === 'SS') throw new Error('COUNTD cannot count the results of PER. Use COUNTD([Field]) for the number of different values.');
    next(); next(); var list: Ast[] = [];
    do { list.push(expr()); } while (peek() === ',' && next());
    want(')', 'to close PER');
    var a = list.pop()!, o = info(a);
    if (!list.length || o.level !== 'agg') throw new Error('The last value of PER is a total, after the fields. ' + PER);
    if (list.length > 3) throw new Error('PER accepts at most 3 fields.');
    if (o.type !== 'number') throw new Error('The total in PER must give a number, and this gives ' + TYPE_NAME[o.type] + '.');
    if (hasPer(a)) throw new Error('PER cannot stand inside another PER.');
    list = list.map(function (x) { if (info(x).level !== 'row') throw new Error('Before its last value, PER accepts only fields and calculations per row. ' + PER); while (x.t === 'calc') x = x.ast; return x; });
    return { by: list, a: a };
  }
  function branch(): Ast {
    var cases: { c: Ast; v: Ast }[] = [], last: Ast | null = null;
    do {
      if (++branches > 60) throw new Error('A formula can have at most 60 conditions.');
      var c = expr(); wantWord('THEN', 'after the condition of IF'); cases.push({ c: c, v: expr() });
    } while (word('ELSEIF') && next());
    if (word('ELSE')) { next(); last = expr(); }
    wantWord('END', 'to close IF');
    return { t: 'if', cases: cases, e: last };
  }
  function call(fn: string): Ast {
    var sig = FUNCS[fn], args: Ast[] = [];
    want('(', 'after ' + fn);
    if (peek() !== ')') do { args.push(expr()); } while (peek() === ',' && next());
    want(')', 'to close ' + fn);
    var min = sig.a.filter(function (x: any) { return !/\?$/.test(x); }).length;
    if (args.length < min || (args.length > sig.a.length && !sig.more)) throw new Error(fn + ' requires ' + (sig.a.length === min ? min : min + ' or ' + sig.a.length) + (sig.more ? ' or more' : '') + (min === 1 && sig.a.length === 1 ? ' value.' : ' values.'));
    args = args.map(function (x, n): Ast {
      var kind = (sig.a[n] || sig.more)!.replace('?', ''), neg = x.t === 'neg' && x.a.t === 'num';
      if (kind === 'int') { var v = neg ? -(x as any).a.v : x.t === 'num' ? x.v : NaN, lo = fn === 'DATEADD' ? -36500 : fn === 'ROUND' ? 0 : 1, hi = fn === 'ROUND' ? 10 : fn === 'DATEADD' ? 36500 : 4000;
        if (!(v % 1 === 0 && v >= lo && v <= hi)) throw new Error(fn === 'ROUND' ? 'ROUND accepts 0 to 10 decimals.' : fn + ' requires a whole number between ' + lo + ' and ' + hi + ', written as a constant.'); return { t: 'num', v: v }; }
      if (kind === 'text' && !(x.t === 'str' && x.v !== '') && !(fn === 'REPLACE' && n === 2 && x.t === 'str')) throw new Error(fn + ' requires a text constant, e.g. "North", as value ' + (n + 1) + '.');
      if (kind === 'unit') { var u = x.t === 'str' ? x.v.toLowerCase() : ''; if (UNITS[fn].indexOf(u) < 0) throw new Error(fn + ' starts with the unit: "' + UNITS[fn].join('", "') + '".'); return { t: 'str', v: u }; }
      return x;
    });
    if (fn === 'ABS' || fn === 'ROUND') return { t: 'fn', fn: fn.toLowerCase(), a: args[0], n: args[1] ? (args[1] as any).v : null };
    return { t: 'call', fn: fn, args: args };
  }
  var ast = expr();
  if (k < toks.length) throw new Error('Unexpected "' + toks[k] + '".');
  var o = info(ast);
  if (o.level === 'agg' && o.type !== 'number') throw new Error('A formula with an aggregation must give a number, and this gives ' + TYPE_NAME[o.type] + '.');
  if (!o.level && o.type !== 'number') throw new Error('The formula must use at least one [Field].');
  if (!rowsOk && usesRows(ast)) throw new Error('Calculations per row are available only in models and Explore. Use aggregations of plain fields here.');
  return ast;
}

/** The parts of a node, whatever its kind. */
function kids(n: Ast): Ast[] {
  if (n.t === 'calc') return [n.ast];
  if (n.t === 'agg') return n.each ? n.each.by.concat(n.each.a) : n.row ? [n.row] : [];
  if (n.t === 'if') return n.cases.reduce(function (a: Ast[], x) { return a.concat([x.c, x.v]); }, []).concat(n.e ? [n.e] : []);
  if (n.t === 'call') return n.args;
  return [(n as any).a, (n as any).b].filter(Boolean);
}
/** What a formula gives: { level: 'row' | 'agg' | '' (constants only), type }. Throws, in words, when it makes no sense. */
function info(n: Ast): AstInfo {
  var join = function (list: AstInfo[]) {
    var lv: AstInfo['level'] = ''; list.forEach(function (o) { if (o.level && lv && o.level !== lv) throw new Error('This formula mixes single rows with totals, e.g. [Net sales] / SUM([Net sales]). Use one of them, or the quick calculation "Percent of total".'); lv = lv || o.level; });
    return lv;
  };
  var need = function (o: AstInfo, type: string, where: string) { if (o.type !== type) throw new Error(where + ' requires ' + TYPE_NAME[type] + ', and this is ' + TYPE_NAME[o.type] + '.'); };
  var alike = function (a: AstInfo, b: AstInfo, where: string) { if (a.type !== b.type) throw new Error(where + ' ' + TYPE_NAME[a.type] + ' and ' + TYPE_NAME[b.type] + (a.type === 'date' || b.type === 'date' ? '. Write a date as DATE("2026-01-31").' : '.')); };
  var o: any, all: any;
  switch (n.t) {
    case 'num': return { level: '', type: 'number' };
    case 'str': return { level: '', type: 'string' };
    case 'date': return { level: '', type: 'date' };
    case 'bool': return { level: '', type: 'boolean' };
    case 'col': return { level: 'row', type: (TYPE_NAME[n.type!] ? n.type : 'string') as ValueType };
    case 'calc': return info(n.ast);
    case 'agg': return { level: 'agg', type: 'number' };
    case 'neg': o = info(n.a); need(o, 'number', 'The minus sign'); return o;
    case 'fn': o = info(n.a); need(o, 'number', n.fn.toUpperCase()); return o;
    case 'op':
      all = [info(n.a), info(n.b)];
      all.forEach(function (x: any) { if (n.op === '+' && x.type === 'string') throw new Error('Use CONCAT to join text.'); if (x.type === 'date') throw new Error('Use DATEDIFF or DATEADD to calculate with dates.'); need(x, 'number', '"' + n.op + '"'); });
      return { level: join(all), type: 'number' };
    case 'and': case 'or': all = [info(n.a), info(n.b)]; all.forEach(function (x: any) { need(x, 'boolean', n.t.toUpperCase()); }); return { level: join(all), type: 'boolean' };
    case 'not': o = info(n.a); need(o, 'boolean', 'NOT'); return o;
    case 'cmp':
      all = [info(n.a), info(n.b)]; alike(all[0], all[1], '"' + n.op + '" cannot compare');
      // The sources sort text differently («a» < «B»?): only equality means the same everywhere.
      if ((all[0].type === 'string' || all[0].type === 'boolean') && n.op !== '=' && n.op !== '<>') throw new Error('Text can be compared only with = and <>.');
      return { level: join(all), type: 'boolean' };
    case 'in': o = info(n.a); n.list.forEach(function (x) { alike(o, info(x), 'IN cannot compare'); }); return { level: o.level, type: 'boolean' };
    case 'if':
      all = []; n.cases.forEach(function (x) { var c = info(x.c); need(c, 'boolean', 'The condition of IF'); all.push(c, info(x.v)); }); if (n.e) all.push(info(n.e));
      var vals = all.filter(function (x: any, i: any) { return i % 2 === 1 || i === n.cases.length * 2; });
      vals.forEach(function (x: any) { alike(vals[0], x, 'All results of IF must have the same type. This one has'); });
      return { level: join(all), type: vals[0].type };
    case 'call':
      var sig = FUNCS[n.fn]; all = n.args.map(info);
      n.args.forEach(function (x, i) {
        var kind = (sig.a[i] || sig.more)!.replace('?', '');
        if (kind === 'datecol') { if (x.t !== 'col' || x.type !== 'date') throw new Error('HOUR requires a date field with a time, e.g. HOUR([Order date]).'); }
        else if (kind === 'same') alike(all[0], all[i], n.fn + ' requires two values of the same type. These are');
        else if (TYPE_NAME[kind]) need(all[i], kind, n.fn);
      });
      return { level: join(all), type: (sig.r === 'same' ? all[0].type : sig.r) as ValueType };
  }
  // @ts-ignore: a formula read from a file may hold a node nobody knows
  throw new Error('Invalid formula.');
}
/** Is a total of totals in it (PER)? */
function hasPer(n: Ast): boolean { return n.t === 'agg' && !!n.each || kids(n).some(hasPer); }
/** Does it look at single rows — a condition, a text function, SUM of an expression? */
function usesRows(n: Ast) { return n.t === 'col' || (n.t === 'agg' && !!(n.row || n.each)) || ['str', 'date', 'bool', 'cmp', 'and', 'or', 'not', 'in', 'if', 'call'].indexOf(n.t) >= 0 || kids(n).some(usesRows); }
/** YEAR, MONTH, WEEKDAY… of a date: a number to group by, not to add up. */
function isLabel(n: Ast) { while (n.t === 'calc') n = n.ast; return n.t === 'call' && ['YEAR', 'QUARTER', 'MONTH', 'WEEKDAY', 'DAY', 'HOUR'].indexOf(n.fn) >= 0; }
/** The value of a parameter, marked with its name: the formula stays the same formula when the value changes. */
function param(n: Ast, name: string): Ast { return n.t === 'neg' ? { t: 'neg', a: param(n.a, name) } : n.t === 'num' ? { t: 'num', v: n.v, p: name } : n; }
/** Does a formula depend on a parameter? inRows: inside what it works out per row, where totals cannot be reused. */
function usesParam(n: Ast, inRows?: boolean): boolean { return inRows ? n.t === 'agg' ? kids(n).some(function (x) { return usesParam(x); }) : kids(n).some(function (x) { return usesParam(x, true); }) : n.t === 'num' ? !!n.p : kids(n).concat(n.t === 'in' ? n.list : []).some(function (x) { return usesParam(x); }); }
/** The formula as text again (fields by column name, other calculated fields written out): parsing it gives the same tree.
 *  names: parameters stay [Name]; otherwise their value is written. */
function unparse(n: Ast, names?: boolean): string {
  var q = function (v: any) { return '"' + String(v).split('"').join('""') + '"'; }, w = function (x: Ast) { x = bare(x); return !(names && x.t === 'neg' && x.a.t === 'num' && x.a.p) && ['op', 'neg', 'cmp', 'and', 'or', 'not', 'in'].indexOf(x.t) >= 0 ? '(' + U(x) + ')' : U(x); }, U = function (x: Ast) { return unparse(x, names); };
  var bare = function (x: Ast) { while (x.t === 'calc') x = x.ast; return x; };
  switch (n.t) {
    case 'num': return names && n.p ? '[' + n.p + ']' : n.v < 0 ? '-' + String(-n.v) : String(n.v);
    case 'str': return q(n.v);
    case 'date': return 'DATE(' + q(n.v) + ')';
    case 'bool': return n.v ? 'TRUE' : 'FALSE';
    case 'col': return '[' + n.col + ']';
    case 'calc': return U(n.ast);
    case 'agg': return aggText(n.fn, n.each ? 'PER(' + n.each.by.concat(n.each.a).map(U).join(', ') + ')' : n.row ? U(n.row) : '[' + n.col + ']');
    case 'neg': return names && n.a.t === 'num' && n.a.p ? U(n.a) : '-' + w(n.a);
    case 'fn': return n.fn.toUpperCase() + '(' + U(n.a) + (n.n === null || n.n === undefined ? '' : ', ' + n.n) + ')';
    case 'op': case 'cmp': return w(n.a) + ' ' + n.op + ' ' + w(n.b);
    case 'and': case 'or': return w(n.a) + ' ' + n.t.toUpperCase() + ' ' + w(n.b);
    case 'not': return 'NOT ' + w(n.a);
    case 'in': return w(n.a) + ' IN (' + n.list.map(U).join(', ') + ')';
    case 'if': return 'IF ' + n.cases.map(function (x) { return U(x.c) + ' THEN ' + U(x.v); }).join(' ELSEIF ') + (n.e ? ' ELSE ' + U(n.e) : '') + ' END';
    case 'call': return n.fn + '(' + n.args.map(U).join(', ') + ')';
  }
  // @ts-ignore: a formula read from a file may hold a node nobody knows
  throw new Error('Invalid formula.');
}
/** A short stable name for a formula (same formula → same name), for the columns of a report's data. */
function idOf(n: Ast) { var t = unparse(n, true), h = 0xcbf29ce484222325n; for (var i = 0; i < t.length; i++) h = ((h ^ BigInt(t.charCodeAt(i))) * 0x100000001b3n) & 0xffffffffffffffffn; return 'x' + h.toString(36); }
/** Columns a formula reads (to check them against the model and against hidden columns). */
function columnsOf(ast: Ast | null | undefined, out?: string[]) {
  out = out || [];
  if (!ast) return out;
  if ((ast.t === 'agg' && !ast.row && !ast.each || ast.t === 'col') && out.indexOf(ast.col!) < 0) out.push(ast.col!);
  kids(ast).forEach(function (x) { columnsOf(x, out); });
  return out;
}
/* A formula in terms of numbers that can be added up later: SUM = sum of sums, COUNT = sum of counts, AVG = sum of sums /
 * sum of counts, MIN of mins, MAX of maxes; STDEV = from count, sum and the squared distances to the mean of each part (exact, and
 * without the rounding errors of a sum of squares); a median or a percentile needs every value: the column stays, with its number of rows. Used for a report's data (query/grain.js) and for running totals: the running
 * total of a margin is the margin of everything so far, not the percentages added together. */
function partName(fn: string, col: string | undefined, row?: Ast) { if (row) col = idOf(row); return fn === 'count' && !col ? 'n__rows' : ({ sum: 'sum__', count: 'cnt__', min: 'min__', max: 'max__', ss: 'ss__' } as Dict<string>)[fn] + col!; }
/** The same formula with something else in the place of every total. */
function mapTotals(n: Ast, put: (total: Aggregate) => Ast): Ast {
  var re = function (x: Ast) { return mapTotals(x, put); };
  switch (n.t) {
    case 'agg': return put(n);
    case 'calc': return re(n.ast);
    case 'neg': return { t: 'neg', a: re(n.a) };
    case 'fn': return { t: 'fn', fn: n.fn, a: re(n.a), n: n.n };
    case 'op': case 'cmp': return { t: n.t, op: n.op, a: re(n.a), b: re(n.b) };
    case 'and': case 'or': return { t: n.t, a: re(n.a), b: re(n.b) };
    case 'not': return { t: 'not', a: re(n.a) };
    case 'in': return { t: 'in', a: re(n.a), list: n.list };
    case 'if': return { t: 'if', cases: n.cases.map(function (x) { return { c: re(x.c), v: re(x.v) }; }), e: n.e ? re(n.e) : null };
    case 'call': return { t: 'call', fn: n.fn, args: n.args.map(re) };
  }
  return n;
}
/** The formula rewritten on those numbers. distinct(col) → the name of the column a COUNTD or a percentile reads there.
 *  made(row) → the name of a column with one value per line, for what depends on a parameter; '' = add up as usual. */
function reaggregate(ast: Ast, distinct?: (col: string | undefined, row?: Ast) => string, made?: (row: Ast) => string) {
  var re = function (n: Ast): Ast { return mapTotals(n, one); }, one = function (n: Aggregate): Ast {
    // A total for each customer stays what it is, on the columns that hold the customers and on the parts of the total.
    if (n.each) return { t: 'agg', fn: n.fn, each: { by: n.each.by.map(function (b): Ast { var o = info(b); return { t: 'col', col: b.t === 'col' ? distinct!(b.col) : made && made(b) || distinct!(undefined, b), type: o.type === 'boolean' && b.t !== 'col' && !(made && made(b)) ? 'string' : o.type }; }), a: re(n.each.a) } };
    var mine = made && n.row ? made(n.row) : ''; if (mine) return { t: 'agg', fn: n.fn, col: mine, w: 'n__rows' };
    if (n.fn === 'countd') return { t: 'agg', fn: 'countd', col: distinct!(n.col, n.row) };
    if (share(n.fn) !== null) return { t: 'agg', fn: n.fn, col: distinct!(n.col, n.row), w: 'n__rows' };
    if (n.fn === 'stdev') return { t: 'agg', fn: 'stdev', col: partName('ss', n.col, n.row), of: { sum: partName('sum', n.col, n.row), n: partName('count', n.col, n.row) } };
    if (n.fn === 'avg') return { t: 'op', op: '/', a: { t: 'agg', fn: 'sum', col: partName('sum', n.col, n.row) }, b: { t: 'agg', fn: 'sum', col: partName('count', n.col, n.row) } };
    return { t: 'agg', fn: n.fn === 'min' || n.fn === 'max' ? n.fn : 'sum', col: partName(n.fn, n.col, n.row) };
  };
  return re(ast);
}
/** What a running total needs: { ast, parts: [{ name, fn, col | row }] }; null when the measure simply adds up (a SUM or a COUNT);
 *  { none: true } for a distinct count or a total per customer — the same customer in two months is still one customer — and for a median, a percentile or a
 *  standard deviation, which cannot be put together from those of single periods. */
function runningParts(ast: Ast): RunParts | null {
  while (ast.t === 'calc') ast = ast.ast;
  if (hasPer(ast)) return { none: true };
  if (ast.t === 'agg' && (ast.fn === 'sum' || ast.fn === 'count')) return null;
  var parts: Dict = {}, distinct = false;
  var add = function (fn: string, n: Aggregate) { var name = partName(fn, n.col, n.row); parts[name] = { name: name, fn: fn, col: n.col || null }; if (n.row) parts[name].row = n.row; };
  (function walk(n: any): void {
    if (!n) return;
    if (n.t === 'agg') { if (n.fn === 'countd' || n.fn === 'stdev' || share(n.fn) !== null) distinct = true; else if (n.fn === 'avg') { add('sum', n); add('count', n); } else add(n.fn, n); return; }
    kids(n).forEach(walk);
  })(ast);
  if (distinct) return { none: true };
  return { ast: reaggregate(ast), parts: Object.keys(parts).map(function (k) { return parts[k]; }) };
}
/* ── aggregation in JavaScript ──────────────────────────────────────────────────────────────────── */
function num(v: Value) { if (v === null || v === undefined || v === '') return null; var n = Number(v); return isFinite(n) ? n : null; }
/** The value at a share of the sorted numbers: rank (n - 1) × share, on the straight line between two neighbors. list: [value, how often]. */
function atShare(list: [number, number][], s: number) {
  list.sort(function (a, b) { return a[0] - b[0]; });
  var n = list.reduce(function (t, x) { return t + x[1]; }, 0); if (!n) return null;
  var at = Number(((n - 1) * s).toFixed(9)), lo = Math.floor(at), pick = function (i: number) { for (var k = 0, sum = 0; k < list.length; k++) { sum += list[k][1]; if (i < sum) return list[k][0]; } return list[list.length - 1][0]; };
  var a = pick(lo); return at === lo ? a : a + (pick(lo + 1) - a) * (at - lo);
}
/** more: w = the column that says how many rows a line stands for; of = the parts of a standard deviation (reaggregate). */
function agg(rows: Row[], col: string | null | undefined, fn: string, more?: Partial<Aggregate>) {
  var sh = share(fn), of = more && more.of, times = function (r: Row) { return more && more.w ? num(r[more.w]) || 0 : 1; };
  if (sh !== null) {
    var vals: [number, number][] = []; rows.forEach(function (r) { var v = num(r[col!]), w = times(r); if (v !== null && w > 0) vals.push([v, w]); });
    return atShare(vals, sh);
  }
  if (fn === 'stdev' || fn === 'ss') {
    var N = 0, S = 0, D = 0, part = rows.map(function (r) { var v = num(r[col!]); return of ? { n: num(r[of.n]) || 0, s: num(r[of.sum]) || 0, d: v || 0 } : { n: v === null ? 0 : times(r), s: (v || 0) * times(r), d: 0 }; }).filter(function (p) { return p.n > 0; });
    part.forEach(function (p) { N += p.n; S += p.s; }); if (!N) return null;
    var mean = S / N; part.forEach(function (p) { D += p.d + p.n * Math.pow(p.s / p.n - mean, 2); });
    return fn === 'ss' ? D : N < 2 ? null : Math.sqrt(D / (N - 1));
  }
  if (fn === 'count' && !col) return rows.length;
  if (fn === 'count') { var c = 0; for (var i = 0; i < rows.length; i++) if (rows[i][col!] !== null && rows[i][col!] !== undefined) c += times(rows[i]); return c; }
  if (fn === 'countd') { var s = new Set(); rows.forEach(function (r) { var v = r[col!]; if (v !== null && v !== undefined) s.add(String(v)); }); return s.size; }
  if (fn === 'min' || fn === 'max') {
    var best: any = null;
    rows.forEach(function (r) { var v = r[col!]; if (v === null || v === undefined) return; var nv = num(v), cmp = nv !== null && best !== null && num(best) !== null;
      if (best === null || (cmp ? (fn === 'min' ? nv! < num(best)! : nv! > num(best)!) : (fn === 'min' ? String(v) < String(best) : String(v) > String(best)))) best = v; });
    return best === null ? null : (num(best) !== null ? num(best) : best);
  }
  var sum = 0, n = 0;
  rows.forEach(function (r) { var v = num(r[col!]); if (v !== null) { var w = times(r); sum += v * w; n += w; } });
  if (!n) return null;
  return fn === 'avg' ? sum / n : sum;
}
function bool(v: Value) { return v === null || v === undefined || v === '' ? null : v === true || v === 1 || /^(true|t|1|yes)$/i.test(String(v)); }
/** Half away from zero, as the sources do: ROUND(-2.5) = -3. */
function round(x: number, n?: number | null) { var p = Math.pow(10, n || 0), v = Math.round(Math.abs(x) * p) / p; return x < 0 && v ? -v : v; }
/** The value of a formula: on a group (rows) for its aggregations, on one row for the rest. Empty stays empty, as in SQL. */
function value(n: Ast, rows: Row[] | null, row: Row | null, today: any): Value {
  var v = function (x: any) { return value(x, rows, row, today); }, a: any, b;
  switch (n.t) {
    case 'num': case 'str': case 'date': case 'bool': return n.v;
    case 'col': a = row![n.col]; return a === null || a === undefined ? null : n.type === 'number' ? num(a) : n.type === 'date' ? isoDay(a) : n.type === 'boolean' ? bool(a) : String(a);
    case 'calc': return v(n.ast);
    case 'agg':
      if (n.each) return agg(perEach(n.each, rows!, today), 'x', n.fn);
      if (!n.row) return agg(rows!, n.col, n.fn, n);
      return agg(rows!.map(function (r) { return { x: value(n.row!, null, r, today) }; }), 'x', n.fn);
    case 'neg': a = v(n.a); return a === null ? null : -a;
    case 'fn': a = v(n.a); return a === null ? null : n.fn === 'abs' ? Math.abs(a) : round(a, n.n);
    case 'op':
      a = v(n.a); b = v(n.b); if (a === null || b === null) return null;
      return n.op === '+' ? a + b : n.op === '-' ? a - b : n.op === '*' ? a * b : b === 0 ? null : a / b;
    case 'and': a = v(n.a); b = v(n.b); return a === false || b === false ? false : a === null || b === null ? null : true;
    case 'or': a = v(n.a); b = v(n.b); return a === true || b === true ? true : a === null || b === null ? null : false;
    case 'not': a = v(n.a); return a === null ? null : !a;
    case 'cmp':
      a = v(n.a); b = v(n.b); if (a === null || b === null) return null;
      return n.op === '=' ? a === b : n.op === '<>' ? a !== b : n.op === '<' ? a < b : n.op === '<=' ? a <= b : n.op === '>' ? a > b : a >= b;
    case 'in': a = v(n.a); return a === null ? null : n.list.some(function (x) { return (x as any).v === a; });
    case 'if': for (var i = 0; i < n.cases.length; i++) if (v(n.cases[i].c) === true) return v(n.cases[i].v); return n.e ? v(n.e) : null;
    case 'call': return call(n, v, row, today);
  }
  // @ts-ignore: a formula read from a file may hold a node nobody knows
  return null;
}
/** One line for every value of the fields of a PER, with its total. A row where one of them is empty belongs to nobody. */
function perEach(e: { by: Ast[]; a: Ast }, rows: Row[], today: any): Row[] {
  var sub = new Map<string, Row[]>();
  rows.forEach(function (r) {
    var k = e.by.map(function (b) { return value(b, null, r, today); }); if (k.some(function (x) { return x === null || x === ''; })) return;
    var key = JSON.stringify(k), g = sub.get(key); if (g) g.push(r); else sub.set(key, [r]);
  });
  return Array.from(sub.values()).map(function (g) { return { x: value(e.a, g, null, today) }; });
}
function call(n: Extract<Ast, { t: 'call' }>, v: (x: Ast) => Value, row: Row | null, today: any): Value {
  if (n.fn === 'ISNULL') return v(n.args[0]) === null;
  if (n.fn === 'IFNULL') { var f = v(n.args[0]); return f === null ? v(n.args[1]) : f; }
  if (n.fn === 'TODAY') return isoDay(today instanceof Date ? today : new Date());
  if (n.fn === 'HOUR') { var h = /[T ](\d{2}):/.exec(String(row![(n.args[0] as any).col] == null ? '' : row![(n.args[0] as any).col])); return row![(n.args[0] as any).col] == null ? null : h ? Number(h[1]) : 0; }
  var x = n.args.map(v); if (x.some(function (y) { return y === null; })) return null;
  var chars = function (s: string) { return Array.from(s); }, part = function (i: number, a: number, b: number) { return Number(x[i].slice(a, b)); };
  switch (n.fn) {
    case 'FLOOR': return Math.floor(x[0]); case 'CEILING': return Math.ceil(x[0]);
    case 'LEFT': return chars(x[0]).slice(0, x[1]).join(''); case 'RIGHT': return chars(x[0]).slice(-x[1]).join('');
    case 'LENGTH': return chars(x[0]).length; case 'UPPER': return x[0].toUpperCase(); case 'LOWER': return x[0].toLowerCase(); case 'TRIM': return x[0].replace(/^ +| +$/g, '');
    case 'CONTAINS': return x[0].indexOf(x[1]) >= 0; case 'STARTSWITH': return x[0].indexOf(x[1]) === 0; case 'REPLACE': return x[0].split(x[1]).join(x[2]); case 'CONCAT': return x.join('');
    case 'YEAR': return part(0, 0, 4); case 'MONTH': return part(0, 5, 7); case 'DAY': return part(0, 8, 10); case 'QUARTER': return Math.floor((part(0, 5, 7) - 1) / 3) + 1;
    case 'WEEKDAY': return (new Date(x[0] + 'T00:00:00Z').getUTCDay() + 6) % 7 + 1;                    // 1 = Monday … 7 = Sunday
    case 'DATEADD': return addTo(x[2], x[0], x[1]);
    case 'DATEDIFF': return x[0] === 'day' ? Math.round((Date.parse(x[2]) - Date.parse(x[1])) / 86400000) : x[0] === 'year' ? part(2, 0, 4) - part(1, 0, 4) : (part(2, 0, 4) - part(1, 0, 4)) * 12 + part(2, 5, 7) - part(1, 5, 7);
  }
  return null;
}
/** A day moved by n units; the 31st moved to a shorter month is its last day. */
function addTo(day: string, unit: string, n: number) {
  var y = Number(day.slice(0, 4)), m = Number(day.slice(5, 7)) - 1, d = Number(day.slice(8, 10));
  if (unit === 'day' || unit === 'week') return new Date(Date.UTC(y, m, d + n * (unit === 'week' ? 7 : 1))).toISOString().slice(0, 10);
  m += n * (unit === 'year' ? 12 : unit === 'quarter' ? 3 : 1);
  return new Date(Date.UTC(y, m, Math.min(d, new Date(Date.UTC(y, m + 1, 0)).getUTCDate()))).toISOString().slice(0, 10);
}
function evalAst(ast: Ast, rows: Row[], today?: any) { return value(ast, rows, null, today); }
/** A row-level field of one row, as the sources return it: TRUE / FALSE read «Yes» / «No». */
function rowValue(ast: Ast, row: Row | null, today?: any) { var v = value(ast, null, row, today); return v === true ? 'Yes' : v === false ? 'No' : v; }

/* ── dates ──────────────────────────────────────────────────────────────────────────────────────── */
/** «2026-07-14», «2026-07-14T08:00:00Z», «2026-07», a Date → «2026-07-14» (or null). */
function isoDay(v: Value) {
  if (v === null || v === undefined || v === '') return null;
  if (v instanceof Date) return isNaN(v.getTime()) ? null : v.toISOString().slice(0, 10);
  var s = String(v), m = /^(\d{4})-(\d{2})(?:-(\d{2}))?/.exec(s);
  if (!m) return null;
  return m[1] + '-' + m[2] + '-' + (m[3] || '01');
}
function weekday(d: string) { return (new Date(d + 'T00:00:00Z').getUTCDay() + 6) % 7 + 1; }
/** The value a date takes at a level — the SAME string the SQL target returns (first day of the period). */
function levelOf(v: Value, level?: Level): any {
  if (PARTS.indexOf(level!) >= 0) {
    if (v === null || v === undefined || v === '') return null;
    if (/^\d{1,2}$/.test(String(v))) return Number(v);                          // already the part (the answer of a source)
    if (level === 'hour') { var h = /[T ](\d{2}):/.exec(v instanceof Date ? v.toISOString() : String(v)); return h ? Number(h[1]) : isoDay(v) ? 0 : null; }
  }
  var d = isoDay(v); if (!d) return null;
  if (level === 'moy') return Number(d.slice(5, 7));
  if (level === 'weekday') return weekday(d);
  if (level === 'week') return new Date(Date.parse(d + 'T00:00:00Z') - (weekday(d) - 1) * 86400000).toISOString().slice(0, 10);
  if (level === 'year') return d.slice(0, 4) + '-01-01';
  if (level === 'quarter') { var q = Math.floor((Number(d.slice(5, 7)) - 1) / 3) * 3 + 1; return d.slice(0, 4) + '-' + (q < 10 ? '0' : '') + q + '-01'; }
  if (level === 'month') return d.slice(0, 7) + '-01';
  return d;
}
/** The period n steps away at a level: the first day of a period in, the first day of a period out. */
function shiftLevel(v: Value, level: Level | undefined, n: number) {
  var d = levelOf(v, level); if (d === null) return null;
  // Before Monday, January or 0 o'clock there is nothing in the same turn.
  if (PARTS.indexOf(level!) >= 0) { var x = d + n; return x < (level === 'hour' ? 0 : 1) || x > ({ weekday: 7, moy: 12, hour: 23 } as Dict<number>)[level!] ? null : x; }
  var y = Number(d.slice(0, 4)), m = Number(d.slice(5, 7)) - 1, day = Number(d.slice(8, 10));
  if (level === 'year') y += n; else if (level === 'quarter') m += 3 * n; else if (level === 'month') m += n; else day += level === 'week' ? 7 * n : n;
  return new Date(Date.UTC(y, m, day)).toISOString().slice(0, 10);
}
/** Human label of a period value: 2026 · 2026 Q3 · Jul 2026 · 2026-07-14. */
function levelLabel(v: Value, level?: Level): string {
  if (PARTS.indexOf(level!) >= 0) { var x = levelOf(v, level); return x === null ? '(empty)' : level === 'weekday' ? DOW[x - 1] : level === 'moy' ? MON[x - 1] : (x < 10 ? '0' : '') + x + ':00'; }
  var d: any = isoDay(v); if (!d) return v === null || v === undefined ? '(empty)' : String(v);
  if (level === 'year') return d.slice(0, 4);
  if (level === 'quarter') return d.slice(0, 4) + ' Q' + (Math.floor((Number(d.slice(5, 7)) - 1) / 3) + 1);
  if (level === 'month') return MON[Number(d.slice(5, 7)) - 1] + ' ' + d.slice(0, 4);
  if (level === 'week') d = levelOf(d, 'week');
  if (level === 'week') return Number(d.slice(8, 10)) + ' ' + MON[Number(d.slice(5, 7)) - 1] + ' ' + d.slice(0, 4);       // its Monday
  return d;
}
/** What people read for a level: «Month of year», «Week». */
var LEVEL_NAME: Dict<string> = { year: 'Year', quarter: 'Quarter', month: 'Month', week: 'Week', day: 'Day', weekday: 'Weekday', moy: 'Month of year', hour: 'Hour' };

/* ── fields made by choosing instead of writing: groups of values, ranges of a number ─────────────────────
 * { kind: 'group', col, groups: [{ name, values: [] }], other: 'Other' | null (null = keep its own name) }
 * { kind: 'bins', col, size, start } or { kind: 'bins', col, edges: [0, 100, 500] } — a range holds its lower bound, not its upper one
 * They are written out as a formula, so everything that knows formulas (sources, dashboards, reports, AI) knows them. */
type AnyDef = { kind: string } & Omit<GroupDef, 'kind'> & Omit<BinsDef, 'kind'>;
function checkDef(d: any): AnyDef {
  var bad = function (m: string) { throw new Error(m); };
  if (!d || !d.col || /[[\]]/.test(d.col)) bad('Select a field.');
  var out = { kind: d.kind, col: String(d.col).slice(0, 120) } as AnyDef;
  if (d.kind === 'group') {
    var seen: Dict = {}, names: Dict = {}, n = 0;
    out.groups = (Array.isArray(d.groups) ? d.groups : []).map(function (g: any) {
      var name = String((g && g.name) || '').trim().slice(0, 80); if (!name) bad('Every group requires a name.');
      if (names[name.toLowerCase()]) bad('Two groups are named "' + name + '".'); names[name.toLowerCase()] = 1;
      var vs = (Array.isArray(g.values) ? g.values : []).map(String); if (!vs.length) bad('The group "' + name + '" is empty.');
      vs.forEach(function (v: Value) { if (seen['=' + v]) bad('"' + v + '" is in two groups.'); seen['=' + v] = 1; n++; });
      return { name: name, values: vs };
    });
    if (!out.groups.length) bad('Create at least one group.');
    if (out.groups.length > 50) bad('A field can have at most 50 groups.');
    if (n > 500) bad('Groups can hold at most 500 values. For more, add a table with the groups to the model.');
    out.other = d.other === null ? null : String(d.other || 'Other').trim().slice(0, 80) || 'Other';
    if (out.other !== null && names[out.other.toLowerCase()]) bad('Two groups are named "' + out.other + '".');
    if (Array.isArray(d.rest)) out.rest = d.rest.slice(0, 300).map(String);          // values in no group when it was saved: later ones are pointed out
    return out;
  }
  if (d.kind !== 'bins') bad('Unknown kind of field.');
  if (Array.isArray(d.edges) && d.edges.length) {
    out.edges = d.edges.map(Number);
    if (out.edges!.some(function (x: any, i: any) { return !isFinite(x) || (i && x <= out.edges![i - 1]); })) bad('Enter the bounds as increasing numbers, e.g. 0, 100, 500, 1000.');
    if (out.edges!.length > 50) bad('At most 50 bounds are allowed.');
    return out;
  }
  out.size = Number(d.size); out.start = Number(d.start) || 0;
  if (!(out.size > 0) || !isFinite(out.size)) bad('The width of a range must be greater than 0.');
  return out;
}
var decimals = function (x: number) { var s = String(x); if (/e-/.test(s)) return Math.min(10, Number(s.split('e-')[1])); var i = s.indexOf('.'); return i < 0 ? 0 : Math.min(10, s.length - i - 1); };
function defExpr(def: any) {
  var d = checkDef(def), f = '[' + d.col + ']', q = function (v: any) { return '"' + v.split('"').join('""') + '"'; }, num = function (x: any) { return x < 0 ? '(-' + plain(-x) + ')' : plain(x); };
  var plain = function (x: number) { return x.toFixed(decimals(x)); };
  // An empty value stays empty: it belongs to no group and to no range.
  if (d.kind === 'group') return 'IF ISNULL(' + f + ') THEN ' + f + d.groups.map(function (g: any) { return ' ELSEIF ' + f + ' IN (' + g.values.map(q).join(', ') + ') THEN ' + q(g.name); }).join('') + ' ELSE ' + (d.other === null ? f : q(d.other)) + ' END';
  if (d.edges) return 'IF ISNULL(' + f + ') THEN ' + f + ' ELSEIF ' + f + ' < ' + num(d.edges[0]) + ' THEN ' + num(d.edges[0] - 1)
    + d.edges.slice(1).map(function (e: any, i: any) { return ' ELSEIF ' + f + ' < ' + num(e) + ' THEN ' + num(d.edges![i]); }).join('') + ' ELSE ' + num(d.edges[d.edges.length - 1]) + ' END';
  var base = d.start ? '(' + f + ' - ' + num(d.start) + ')' : f;
  return 'ROUND(FLOOR(' + base + ' / ' + num(d.size) + ') * ' + num(d.size) + (d.start ? ' + ' + num(d.start) : '') + ', ' + Math.max(decimals(d.size), decimals(d.start)) + ')';
}
/** «100 – <200», «< 0», «≥ 1,000». */
function binLabel(d: BinsDef, v: Value) {
  if (v === null || v === undefined || v === '') return '(empty)';
  var x = Number(v), w = function (y: any) { return y.toLocaleString('en-US', { maximumFractionDigits: 10 }); };
  if (d.edges) {
    var i = d.edges.indexOf(x); if (i < 0) return '< ' + w(d.edges[0]);
    return i === d.edges.length - 1 ? '≥ ' + w(x) : w(x) + ' – <' + w(d.edges[i + 1]);
  }
  return w(x) + ' – <' + w(Number((x + d.size).toFixed(Math.max(decimals(d.size), decimals(d.start)))));
}
/** Every range from the lowest to the highest one that has rows: an empty range in between is part of the picture. */
function binSteps(d: BinsDef, lo: number, hi: number) {
  if (d.edges) return [d.edges[0] - 1].concat(d.edges).filter(function (x) { return x >= lo && x <= hi; });
  var n = Math.round((hi - lo) / d.size), k = Math.max(decimals(d.size), decimals(d.start)), out = [];
  if (!(n >= 0) || n > 500) return [];
  for (var i = 0; i <= n; i++) out.push(Number((lo + i * d.size).toFixed(k)));
  return out;
}
/** A round width that cuts lo … hi into 10 to 20 ranges, and where they start. */
function suggestBins(lo: number, hi: number) {
  lo = Number(lo); hi = Number(hi); if (!isFinite(lo) || !isFinite(hi) || hi <= lo) return { size: 1, start: 0 };
  var raw = (hi - lo) / 15, p = Math.pow(10, Math.floor(Math.log10(raw))), size = [1, 2, 5, 10].map(function (m) { return m * p; }).filter(function (s) { return s >= raw * 0.75; })[0];
  return { size: Number(size.toPrecision(3)), start: 0 };
}
/** Relative date windows → [from, to) as ISO days, from «today» (a Date, default now). */
var RELATIVE: Dict<string> = { l7d: 'Last 7 days', l30d: 'Last 30 days', l3: 'Last 3 months', l6: 'Last 6 months', l12: 'Last 12 months', mtd: 'This month', ty: 'This year', ly: 'Last year' };
function relRange(rel: any, today?: any) {
  var t = today instanceof Date ? today : new Date(), y = t.getUTCFullYear(), mo = t.getUTCMonth(), d = t.getUTCDate();
  var day = function (yy: number, mm: number, dd: number) { return new Date(Date.UTC(yy, mm, dd)).toISOString().slice(0, 10); };
  var end = day(y, mo, d + 1);
  switch (rel) {
    case 'l7d': return [day(y, mo, d - 6), end];
    case 'l30d': return [day(y, mo, d - 29), end];
    case 'l3': return [day(y, mo - 2, 1), end];
    case 'l6': return [day(y, mo - 5, 1), end];
    case 'l12': return [day(y, mo - 11, 1), end];
    case 'mtd': return [day(y, mo, 1), end];
    case 'ty': return [day(y, 0, 1), end];
    case 'ly': return [day(y - 1, 0, 1), day(y, 0, 1)];
  }
  throw new Error('Unknown relative date "' + String(rel).slice(0, 12) + '".');
}

/** Date placeholders of a report's SQL for one run date (YYYY-MM-DD, default today): {{run_date}}, {{month_start}},
 *  {{prev_month_start}}, {{year_start}}, and for every relative window {{rel_<code>_from}} / {{rel_<code>_to}} (to is
 *  exclusive) — so a dashboard's «Last 12 months» rebuilt for an old period gives that period's window. */
function placeholders(runDate?: any) {
  var d = /^\d{4}-\d{2}-\d{2}$/.test(String(runDate || '')) ? new Date(runDate + 'T00:00:00Z') : new Date(Date.now() + 7 * 3600e3);
  var iso = function (x: Date) { return x.toISOString().slice(0, 10); }, y = d.getUTCFullYear(), m = d.getUTCMonth();
  var o: Dict<string> = { run_date: iso(d), month_start: iso(new Date(Date.UTC(y, m, 1))), prev_month_start: iso(new Date(Date.UTC(y, m - 1, 1))), year_start: iso(new Date(Date.UTC(y, 0, 1))) };
  Object.keys(RELATIVE).forEach(function (k) { var w = relRange(k, d); o['rel_' + k + '_from'] = w[0]; o['rel_' + k + '_to'] = w[1]; });
  return o;
}
function fillPlaceholders(s: any, v: Dict) { return String(s).replace(/\{\{\s*([a-z0-9_]+)\s*\}\}/g, function (all, k) { return k in v ? v[k] : all; }); }

/* ── running a spec on rows in memory ───────────────────────────────────────────────────────────── */
// spec: { dims: [{ col, level? }], measures: [{ col, fn } | { ast }], filters: [{ col, level?, op, values?, value?, rel? }] }
function keyOf(r: Row, dims: Dim[]) { return dims.map(function (d) { return d.level ? levelOf(r[d.col], d.level) : r[d.col]; }); }
function passes(r: Row, f: Filter, today?: any) {
  var v = f.level ? levelOf(r[f.col], f.level) : r[f.col];
  switch (f.op) {
    case 'in': case 'notin': var empty = v === null || v === undefined, hit = (f.values || []).some(function (x) { return x === null ? empty : !empty && String(x) === String(v); }); return f.op === 'in' ? hit : !hit;
    case 'gte': return v !== null && v !== undefined && (num(v) !== null && num(f.value) !== null ? num(v)! >= num(f.value)! : String(v) >= String(f.value));
    case 'lte': return v !== null && v !== undefined && (num(v) !== null && num(f.value) !== null ? num(v)! <= num(f.value)! : String(v) <= String(f.value));
    case 'contains': return v !== null && v !== undefined && String(v).toLowerCase().indexOf(String(f.value || '').toLowerCase()) >= 0;
    case 'isnull': return v === null || v === undefined || v === '';
    case 'notnull': return !(v === null || v === undefined || v === '');
    case 'rel': { var d = isoDay(r[f.col]), w = relRange(f.rel, today); return !!d && d >= w[0] && d < w[1]; }
    case 'span': { var e = isoDay(r[f.col]); return !!e && (!f.from || e >= f.from) && (!f.to || e < f.to); }        // from ≤ day < to (query/timecalc.js)
  }
  return true;
}
function measureOf(rows: Row[], m: Measure, today?: any) { return m.ast ? evalAst(m.ast, rows, today) : agg(rows, m.col, m.fn || 'sum'); }
/** → { rows: [[dim values…, measure values…]] } in group order (sorted by dims). */
function run(data: Row[], spec: any, opts?: any) {
  opts = opts || {};
  var dims = spec.dims || [], ms = spec.measures || [], fs = spec.filters || [];
  var rows = data.filter(function (r) { return fs.every(function (f: Filter) { return passes(r, f, opts.today); }); });
  var groups = new Map();
  rows.forEach(function (r) { var k = keyOf(r, dims), key = JSON.stringify(k), g = groups.get(key); if (!g) { g = { k: k, rows: [] }; groups.set(key, g); } g.rows.push(r); });
  if (!dims.length && !groups.size) groups.set('[]', { k: [], rows: [] });
  var out: any[] = [];
  groups.forEach(function (g) { out.push(g.k.concat(ms.map(function (m: Measure) { return measureOf(g.rows, m, opts.today); }))); });
  out.sort(function (a, b) { for (var i = 0; i < dims.length; i++) { var c = compare(a[i], b[i]); if (c) return c; } return 0; });
  return { rows: out };
}
function compare(a: any, b: any) {
  if (a === b) return 0; if (a === null || a === undefined) return 1; if (b === null || b === undefined) return -1;
  var numA = num(a), numB = num(b);
  if (numA !== null && numB !== null && typeof a === 'number' && typeof b === 'number') return numA - numB;
  return String(a).localeCompare(String(b), 'en', { numeric: true });
}

/* ── quick table calculations (after aggregation) ───────────────────────────────────────────────── */
var CALCS: Dict<string> = { run: 'Running total', pct: 'Percent of total', diff: 'Difference', pdiff: 'Percent difference', rank: 'Rank' };
/** items: [{ v: number|null, part: key, order: number, at?, before?, parts? }] → array of results in the same order.
 *  On a date axis «at» is the period of an item and «before» the period just before it: a difference then compares with that
 *  period, and is empty when it has no data — never with whatever point happens to be drawn before.
 *  run = runningParts() of the measure, when it does not simply add up; the items then carry «parts» { name: value }. */
function tableCalc(kind: string, items: any[], run?: RunParts | null) {
  var out = new Array(items.length).fill(null);
  if (kind === 'run' && run && run.none) return out;
  if (kind === 'pct') { var tot = 0; items.forEach(function (x) { tot += x.v || 0; }); items.forEach(function (x, i) { out[i] = tot && x.v !== null ? x.v / tot : null; }); return out; }
  var parts = new Map<any, number[]>(), seen: any = null, seenOf: any = null;
  var byPeriod = function (idx: number[]) { if (seenOf !== idx) { seenOf = idx; seen = {}; idx.forEach(function (i) { seen[items[i].at] = items[i]; }); } return seen; };
  items.forEach(function (x, i) { if (!parts.has(x.part)) parts.set(x.part, []); parts.get(x.part)!.push(i); });
  parts.forEach(function (idx) {
    idx.sort(function (a: number, b: number) { return items[a].order - items[b].order; });
    if (kind === 'run' && run) {
      var acc: Dict = {};
      idx.forEach(function (i: any) {
        run.parts!.forEach(function (p) {
          var x = num((items[i].parts || {})[p.name]), a = acc[p.name]; if (x === null) return;
          acc[p.name] = a === undefined ? x : p.fn === 'min' ? Math.min(a, x) : p.fn === 'max' ? Math.max(a, x) : a + x;
        });
        out[i] = evalAst(run.ast!, [acc]);
      });
    }
    else if (kind === 'run') { var s = 0; idx.forEach(function (i: any) { s += items[i].v || 0; out[i] = s; }); }
    else if (kind === 'rank') { idx.slice().sort(function (a: number, b: number) { return (items[b].v === null ? -Infinity : items[b].v) - (items[a].v === null ? -Infinity : items[a].v); }).forEach(function (i, r) { out[i] = items[i].v === null ? null : r + 1; }); }
    else idx.forEach(function (i: any, j: any) {
      var b4 = items[i].before, x = b4 === undefined ? items[idx[j - 1]] : byPeriod(idx)[b4], pv = x ? x.v : null, v = items[i].v;
      out[i] = pv === null || v === null ? null : kind === 'diff' ? v - pv : pv ? (v - pv) / Math.abs(pv) : null;
    });
  });
  return out;
}

export = { VERSION: 1, AGG, FUNCS, PARTS, LEVEL_NAME, checkDef, defExpr, binLabel, binSteps, suggestBins, LEVELS, RELATIVE, CALCS, MON,
  parse, columnsOf, info, kids, usesRows, isLabel, unparse, param, usesParam, idOf, partName, rowValue, hasPer, mapTotals, reaggregate, runningParts, share, percentile, isFn, ofNumbers, aggText, shiftLevel, addDate: addTo, evalAst, agg,
  isoDay, levelOf, levelLabel, relRange, placeholders, fillPlaceholders,
  run, compare, tableCalc };
