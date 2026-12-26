// metrics.ts — the catalog of numbers: one definition for the whole company, and numbers a department defines for itself
// (the metrics layer design notes).
//
//   net_revenue          a company number: an admin certifies it
//   marketing.cac        a number of the department «marketing»: its owners certify it; everybody may use it, under that full name
//
// A definition is one of three kinds:
//   model     a formula on a model of Explore: «SUM([Net sales]) / SUM([Orders])», with the rows it keeps. Dixi can calculate it.
//   sql       the expression as reports write it: «SUM(fact_sales.net_amount)», with the conditions it keeps. Dixi can compare it.
//   derived   a formula on other numbers: «[net_revenue] / [marketing.campaigns]». It follows them when they change.
//
// Rules Dixi enforces, whoever or whatever wrote the definition:
//   • A department never defines a company number again, under any name. It builds on it, or says how its own differs.
//   • A version that was certified is never edited: a change is a new version, and somebody certifies it.
//   • A report that shows a certified number must calculate it that way, or say why not, before it is published.
//
// An AI may propose drafts (mcp.js). Only a person certifies. Book: <DATA>/metrics.json

import type { Dict, Fn, Req, Res, User } from '../types/core.js';
import fs = require('node:fs');
import path = require('node:path');
import E = require('../query/engine.js');
import LOOK = require('../query/look.js');
import M = require('../query/metric.js');
import L = require('../query/lineage.js');
import FX = require('../query/facts.js');
import { jsonTo, mail } from '../lib/http-util.js';

let ctx: any = null;            // { DATA, isAdmin, isGuest, models, connectors, canEditAny, reports(), reportView(id), note, checks: { statusOf, certified, moved, gone } (references.js) }
let book = { depts: {} as Dict, items: {} as Dict, log: [] as any[] };
const bookFile = () => path.join(ctx.DATA, 'metrics.json');
const fail = (m: string | undefined) => { const e = new Error(m); e.user = true; return e; };
const NAME = /^[a-z][a-z0-9_]{0,39}$/, DEPT = /^[a-z][a-z0-9_]{0,29}$/;
const MAX_ITEMS = 1000, MAX_VERSIONS = 50;

function init(c: any) {
  ctx = c;
  try { const x = JSON.parse(fs.readFileSync(bookFile(), 'utf8')); book = { depts: x.depts || {}, items: x.items || {}, log: x.log || [] }; } catch { book = { depts: {} as Dict, items: {} as Dict, log: [] as any[] }; }
}
let held = false;           // batch() works on a copy: nothing is written until it is done
/** The reference figures (references.js) follow what happens to a metric. */
const tell = (what: string, ...a: string[]) => { if (ctx.checks) try { ctx.checks[what](...a); } catch (e) { console.log(`[metrics] reference figures: ${e.message}`); } };
function saveBook() { if (held) return; const t = bookFile() + '.tmp-' + process.pid; fs.writeFileSync(t, JSON.stringify(book), { mode: 0o600 }); fs.renameSync(t, bookFile()); }
/** A name from a request or a file may be «constructor»: only what the book itself holds counts. */
const itemOf = (ref: any) => (Object.hasOwn(book.items, ref) ? book.items[ref] : undefined);
const deptOf = (id: string) => (Object.hasOwn(book.depts, id) ? book.depts[id] : undefined);
// While many definitions are compared, each is read once: versions never change, but one built on others follows them (`built`
// starts again when a metric changes).
let kept: any = null;
function remember(fn: Fn) { if (kept) return fn(); kept = { own: new Map(), built: new Map(), asts: new Map(), only: null }; try { return fn(); } finally { kept = null; } }
const moved = () => { if (kept) kept.built = new Map(); };
/** The kind of database, when there is only one here: SQL that does not say where it runs can only run there. '' = more than one. */
function onlyKind() {
  if (kept && kept.only !== null) return kept.only;
  const ks = ctx.connectors.kinds ? ctx.connectors.kinds() : [], one = ks.length === 1 ? ks[0] : ''; if (kept) kept.only = one;
  return one;
}

// ── who may do what ─────────────────────────────────────────────────────────────────────────────
const isGuest = (u: Dict) => !u || !u.email || !!(ctx.isGuest && ctx.isGuest(u));
const isDeptOwner = (u: any, d: string) => !isGuest(u) && !!deptOf(d) && (deptOf(d).owners || []).includes(mail(u.email));
const certifies = (u: any, dept: any) => !isGuest(u) && (ctx.isAdmin(u) || (!!dept && isDeptOwner(u, dept)));
/** Definitions name tables and columns: for the people who build reports, not for every reader. */
const mayRead = (u: any) => !isGuest(u) && (ctx.isAdmin(u) || ctx.canEditAny(u) || Object.keys(book.depts).some((d) => isDeptOwner(u, d)));

// ── one definition, written one way ─────────────────────────────────────────────────────────────
const plainText = (s: any) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase().replace(/[^a-z0-9%]+/g, ' ').trim();
/** Text of an expression without quotes, table names, spaces or capitals: SUM(f.Net_Amount) and SUM( net_amount ) are the same.
 *  Values stay as they are written: 'A' is not 'a'. What double quotes hold depends on the kind of database (type): text, or a
 *  name. Where it is not known, text next to a comparison or in a list is a value. lists: the values of IN in one order. */
const VALUES = /'(?:[^']|'')*'|\bin\s*\(\s*"[^"]*"(?:\s*,\s*"[^"]*")*\s*\)|(?:[=<>]|\blike\b)\s*"[^"]*"|"[^"]*"/gi;
const TEXTS = /'(?:[^'\\]|\\[^]|'')*'|"(?:[^"\\]|\\[^]|"")*"/g;            // where "…" is text, \ escapes the next character
function canonText(s: any, type?: string | undefined, lists?: any) {
  const texts: any[] = [], keep = (t: string) => `\u0001${texts.push(t) - 1}\u0002`;
  const asText = (x: string) => keep(`'${x.replace(/'/g, "''")}'`), both = L.DQ_STRING.has(type);
  if (both && /'''|"""/.test(String(s))) return String(s).trim();
  let t = String(s || '').replace(/[\u0001\u0002]/g, '');
  t = both ? t.replace(TEXTS, (q) => (q[0] === "'" ? keep(q) : asText(q.slice(1, -1)))) : t.replace(VALUES, (q) => (q[0] === "'" ? keep(q) : q[0] === '"' ? q : q.replace(/"([^"]*)"/g, (all, x) => asText(x))));
  if (t.includes("'") || (both && t.includes('"'))) return String(s).trim();                       // a text that does not end: nothing is taken for the same
  t = t.toLowerCase().replace(/[`"[\]]/g, '').replace(/(?:[a-z_][\w-]*\.)+(?=[a-z_*])/g, '').replace(/\bnot\s+in\s*\(\s*(\u0001\d+\u0002|-?[\d.]+)\s*\)/g, '!= $1').replace(/\bin\s*\(\s*(\u0001\d+\u0002|-?[\d.]+)\s*\)/g, '= $1').replace(/<>/g, '!=').replace(/\s+/g, '');
  const back = (x: string) => x.replace(/\u0001(\d+)\u0002/g, (all: any, n: number) => texts[n]);
  if (lists) t = t.replace(/(not)?in\(([^()]*)\)/g, (all, no, xs) => `${no || ''}in(${xs.split(',').map(back).sort().join(',')})`);
  return back(t);
}
const LONGEST = 20000;       // characters of one calculation written out; beyond that it is not compared
/** A formula as a tree with its text at every step (x); `leaf` writes the aggregations. The order of + and * does not matter.
 *  null when a leaf is unknown. */
function treeOf(ast: any, leaf: any) {
  const w = (n: Dict): any => {
    let r = null;
    switch (n.t) {
      case 'num': return { x: String(n.v) };
      case 'neg': { const a = w(n.a); r = a && { x: `(-${a.x})`, a }; break; }
      case 'agg': return leaf(n.fn, n.col);
      case 'calc': return w(n.ast);
      case 'fn': { const a = w(n.a); r = a && { x: `${n.fn}(${a.x}${n.n ? ',' + n.n : ''})`, a }; break; }
      case 'op': { let a = w(n.a), b = w(n.b); if (!a || !b) return null; const turn = n.op === '+' || n.op === '*'; if (turn && b.x < a.x) [a, b] = [b, a]; r = { x: `(${a.x}${n.op}${b.x})`, a, b, turn }; break; }
    }
    return r && r.x.length <= LONGEST ? r : null;
  };
  return ast ? w(ast) : null;
}
/** The same as text, when the leaves are texts. */
const canonAst = (ast: any, leaf: Fn) => { const r = treeOf(ast, (fn: any, col: any) => { const x = leaf(fn, col); return x === null ? null : { x }; }); return r && r.x; };
const wrapAgg = (fn: string, x: any) => (fn === 'countd' ? `count(distinct${x})` : E.aggText(fn, x).toLowerCase());
/** How the columns of a model are written at the source: the column itself, or the expression of the model's own SELECT. */
function sourceCols(m: Dict) {
  const by = new Map();
  const type = ctx.connectors.typeOf(m.source.conn);
  let outs = new Map();
  if (m.source.kind === 'sql') { const r = L.read(m.source.sql, type); if (r.ok) outs = new Map(r.outputs.map((o: Dict) => [o.name.toLowerCase(), o.expr])); }
  (m.columns || []).forEach((c: Dict) => by.set(c.name, canonText(outs.get(String(c.name).toLowerCase()) || c.src || c.name, type)));
  return by;
}
const filterText = (f: Dict, col: any) => {
  const v = (x: any) => (typeof x === 'number' || /^-?\d+(\.\d+)?$/.test(String(x)) ? String(x) : `'${String(x).replace(/'/g, "''")}'`), vs = (f.values || []).map(v);
  switch (f.op) {
    case 'in': return vs.length === 1 ? `${col}=${vs[0]}` : `${col}in(${vs.slice().sort().join(',')})`;
    case 'notin': return vs.length === 1 ? `${col}!=${vs[0]}` : `${col}notin(${vs.slice().sort().join(',')})`;
    case 'gte': return `${col}>=${v(f.value)}`;
    case 'lte': return `${col}<=${v(f.value)}`;
    case 'isnull': return `${col}isnull`;
    case 'notnull': return `${col}isnotnull`;
    case 'contains': return `lower(${col})like'%${String(f.value).toLowerCase().replace(/[%_\\]/g, (x) => '\\' + x).replace(/'/g, "''")}%'`;      // as query/sql.js asks for it
  }
  return `${col}${f.op}`;
};
/** Lists inside a condition in one order, so IN ('b','a') equals IN ('a','b'). */
const canonRow = (s: any, type: any) => canonText(s, type, true);
/** «contains» does not look at capitals. How a report asks for it differs: LOWER(CAST(x AS STRING)) LIKE '%north%', LOWER(x) LIKE …,
 *  or x LIKE '%North%'. Two conditions that both look at capitals are compared as written. */
const lowered = (r: string) => (/escape'\^'$/.test(r) ? r.replace(/escape'\^'$/, '').replace(/\^([%_^])/g, (_: any, x: string) => (x === '^' ? '^' : '\\' + x)) : r).replace(/liken'/, "like'").replace(/escape'\\{1,2}'$/, '').replace(/^lower\(cast\((.*)as(?:string|text|n?(?:var)?char(?:\(\d+\))?)\)\)like/, 'lower($1)like').replace(/\\\\/g, '\\');
const anyCase = (r: string) => (r.startsWith('lower(') ? r : r.replace(/^(.*?)like('.*')$/, (all: any, col: any, x: string) => `lower(${col})like${x.toLowerCase()}`));
function sameRow(a: any, b: any) {
  if (a === b) return true;
  if (!a.includes('like') || !b.includes('like')) return false;
  const x = lowered(a), y = lowered(b);
  return x === y || ((x.startsWith('lower(') || y.startsWith('lower(')) && anyCase(x) === anyCase(y));
}
const sameRows = (a: any[], b: any[]) => a.length === b.length && a.every((r: any) => b.some((x: any) => sameRow(r, x))) && b.every((r: any) => a.some((x: any) => sameRow(r, x)));

const UNREAD: Dict = { text: null, tree: null, rows: [] as any[], tables: [] as any[] };
/** A version → { text, tree, rows: [], tables: [] } for comparing; text null when it cannot be written out.
 *  as = the kind of database to read SQL for that does not say its own. */
function canon(v: Dict, seen?: any, as?: any) {
  as = as || onlyKind();
  const books = kept && (v.kind === 'derived' ? kept.built : kept.own); if (books && !books.has(as)) books.set(as, new WeakMap());
  const book2 = books && books.get(as), had = book2 && book2.get(v); if (had) return had;
  const k = v.kind === 'derived' ? canonBuilt(v, seen, as) : canonOwn(v, as);
  if (book2 && !k.loose) book2.set(v, k);
  return k;
}
function canonBuilt(v: Dict, seen: any, as: any): Dict {
  const s = new Set<any>(seen || []), ast = translate(v.expr), part = new Map();
  for (const ref of E.columnsOf(ast)) { const it = s.has(ref) ? null : itemOf(ref); part.set(ref, it ? canon(currentVersion(it) || newest(it), [...s, ref], as) : Object.assign({ loose: true }, UNREAD)); }
  // parts that keep the same rows read like one calculation on those rows; parts that do not cannot be one query
  const ks = [...part.values()], sameFilter = ks.every((k) => k.rows.join('&') === ks[0].rows.join('&'));
  const tree = treeOf(ast, (fn: any, ref: any) => { const k = part.get(ref); return !k.tree ? null : sameFilter ? k.tree : { x: `{${k.text}|${k.rows.join('&')}}`, a: k.tree }; });
  return { text: tree && tree.x, tree, rows: sameFilter ? ks[0].rows : [], tables: [...new Set(ks.flatMap((k) => k.tables))], mixed: !sameFilter, loose: ks.some((k) => k.loose) };
}
/** The tables an expression names in front of its columns: «SUM(eu.orders.amount)» → eu.orders. They may also be short names. */
const tablesNamed = (expr: any, type: string) => [...new Set([...String(expr).toLowerCase().replace(L.DQ_STRING.has(type) ? TEXTS : /'(?:[^']|'')*'/g, ' ').replace(/[`"[\]]/g, '').matchAll(/((?:[a-z_][\w$-]*\.)+)[a-z_*]/g)].map((m) => m[1].slice(0, -1)))];
function canonOwn(v: Dict, as: any): Dict {
  // db: the kind of database the number is read from, '' when a person typed SQL and there is more than one here
  const leaf = (text: any, rows: any, tables: any, db: any, named?: any) => ({ text, tree: { x: text, tables, named: tables.length ? tables : named || [], db }, rows, tables });
  if (v.kind === 'sql') { const t = v.db || as; return leaf(canonText(v.expr, t), (v.rows || []).map((r: any) => canonRow(r, t)).sort(), v.table ? [L.tableKey(v.table)] : [], v.db || onlyKind(), tablesNamed(v.expr, t)); }
  const m = ctx.models.get(v.model);
  if (!m) return UNREAD;
  const by = sourceCols(m), Q = (require('../query/sql.js') as typeof import('../query/sql.js'));
  // A formula over several fact tables is not one query on one table: it cannot be compared as text.
  try { if (!FX.onlyMain(m, { measures: [{ expr: v.expr }], filters: v.filters || [] })) return UNREAD; } catch { return UNREAD; }
  let ast; try { ast = E.parse(v.expr, Q.resolver(m, [])); } catch { return UNREAD; }      // the model lost one of its fields
  const db = ctx.connectors.typeOf(m.source.conn), at = (schema: any, table: any) => L.nameAt(db, ctx.connectors.configOf(m.source.conn), [schema, table].filter(Boolean).join('.')), main = m.source.kind === 'sql' ? [] : [at(m.source.schema, m.source.table)];
  const used = new Set<any>();                                 // only the tables the formula reads: the others say nothing about it
  const text = canonAst(ast, (fn: any, col: any) => {
    const c = col && (m.columns || []).find((x: Dict) => x.name === col), j = c && c.t && (m.joins || []).find((x: Dict) => x.alias === c.t);
    (j ? [at(j.schema, j.table)] : main).forEach((t) => used.add(t));
    return wrapAgg(fn, col ? by.get(col) || canonText(col) : '*');
  });
  return text === null ? UNREAD : leaf(text, (v.filters || []).map((f: Dict) => filterText(f, by.get(f.col) || canonText(f.col))).sort(), [...used], db);
}
const leavesIn = (t: Dict): any => (t.tables ? [t] : [t.a, t.b].filter(Boolean).flatMap(leavesIn));
/** Two calculations with the same words, part by part: false when two parts read tables that are known to be different.
 *  known: true only when every part is known to read the same table; whole: a table without its schema is not known;
 *  guess: SQL that does not say its database may be on the same one. */
function sameParts(p: Dict, q: Dict, o: Dict): any {
  if (p.x !== q.x) return false;
  if (p.tables || q.tables) return leavesIn(p).every((a: Dict) => leavesIn(q).every((b: Dict) => {
    if (a.db && b.db ? a.db !== b.db : o && o.known && !o.guess) return false;
    const x = o && o.known ? a.named : a.tables, y = o && o.known ? b.named : b.tables;
    if (!x.length || !y.length) return !(o && o.known);
    return x.some((t: any) => y.some((u: any) => L.sameTable(t, u) && !(o && o.whole && t !== u && !(t.includes('.') && u.includes('.')))));
  }));
  if (!p.a || !q.a) return true;
  return (sameParts(p.a, q.a, o) && (!p.b || sameParts(p.b, q.b, o))) || !!(p.turn && sameParts(p.a, q.b, o) && sameParts(p.b, q.a, o));
}
/** The same words on the same rows, whatever the table: what a department may not write again. */
const sameWords = (a: Dict, b: Dict) => a.text !== null && a.text === b.text && sameRows(a.rows, b.rows);
/** The same calculation, as far as the tables are known. */
const sameCalc = (a: Dict, b: Dict, o?: any) => sameWords(a, b) && sameParts(a.tree, b.tree, o);
/** A derived formula: [ref] stands alone. Parsed with every reference as a leaf «agg» so one tree type is enough. */
function translate(expr: any) {
  const had = kept && kept.asts.get(expr); if (had) return had;
  const refs: any[] = [];
  const src = String(expr || '').replace(/\[([^\]]+)\]/g, (a, n) => { refs.push(n.trim().toLowerCase()); return `MAX([${n}])`; });
  if (new RegExp('\\b(' + E.AGG.join('|') + ')\\s*\\(', 'i').test(String(expr || ''))) throw fail('A metric based on other metrics can use only their names, e.g. [net_revenue] / [orders]. To aggregate a column, define the metric on a model.');
  if (!refs.length) throw fail('Reference at least one metric, e.g. [net_revenue] / [orders].');
  let ast; try { ast = E.parse(src, (n: string) => ({ kind: 'col', name: n.trim().toLowerCase(), type: 'number' })); } catch (e) { throw fail(`Formula: ${e.message}`); }
  if (kept) kept.asts.set(expr, ast);
  return ast;
}
const refsOf = (v: Dict) => (v.kind === 'derived' ? [...new Set<any>(E.columnsOf(translate(v.expr)))] : []);

const currentVersion = (it: any) => it.versions.filter((v: Dict) => v.status === 'certified').pop() || null;
/** Is «net_revenue@3» a definition somebody certified? For people who may not open the catalog: a yes or no, nothing else. */
function isCertified(ref: any) { const [r, n] = String(ref || '').split('@'), it = itemOf(r), v = it && it.versions.find((x: Dict) => x.n === Number(n)); return !!v && ['certified', 'earlier'].includes(v.status); }
const newest = (it: any) => it.versions[it.versions.length - 1];
const statusOf = (it: Dict) => (it.replacedBy ? 'replaced' : currentVersion(it) ? 'certified' : 'draft');

// ── checking a definition before it is kept ─────────────────────────────────────────────────────
const namesOf = (it: any) => [it.ref.split('.').pop().replace(/_/g, ' '), it.name].concat(it.aliases || []).map(plainText).filter(Boolean);
function readVersion(user: User, b: Dict) {
  const kind = ['model', 'sql', 'derived'].includes(b.kind) ? b.kind : b.model ? 'model' : 'derived';
  // Nothing is cut: a formula or a condition without its end is another number.
  const expr = String(b.expr || '').trim(), few = (xs: any, n: number, what: string) => { if (xs.length > n) throw fail(`A metric can have at most ${n} ${what}.`); return xs; };
  if (!expr) throw fail('Enter a formula.');
  if (expr.length > 2000) throw fail('The formula is longer than 2,000 characters. Shorten it, or split it into several metrics.');
  const v: Dict = { kind, expr, note: String(b.note || '').trim().slice(0, 300), by: mail(user.email), at: Date.now(), status: 'draft' };
  if (kind === 'model') {
    const m = ctx.models.find(user, b.model);
    if (!m) throw fail('Select a model that you have access to (Explore → Models).');
    const Q = (require('../query/sql.js') as typeof import('../query/sql.js')), colsOf = Q.modelCols(m);
    try { FX.checkCalc(m, E.parse(expr, Q.resolver(m, []))); } catch (e) { throw fail(`Formula: ${e.message}`); }
    v.model = m.id; v.modelName = m.name;
    v.filters = few(Array.isArray(b.filters) ? b.filters : [], 10, 'conditions').map((f: Dict) => {
      const c = colsOf.get(String((f && f.col) || '').toLowerCase());
      if (!c) throw fail(`The model "${m.name}" has no field "${String((f && f.col) || '').slice(0, 60)}".`);
      if (!['in', 'notin', 'gte', 'lte', 'contains', 'isnull', 'notnull'].includes(f.op)) throw fail(`"${c.label || c.name}": select a valid condition (is one of, is not one of, at least, at most, contains, is empty, is not empty).`);
      const values = few(Array.isArray(f.values) ? f.values : [], 100, 'values in one condition').map((x: any) => (typeof x === 'number' ? x : String(x)));
      if (values.concat(f.value === undefined || f.value === null ? [] : [f.value]).some((x: any) => String(x).length > 200)) throw fail(`"${c.label || c.name}": a value is longer than 200 characters.`);
      if (/^(in|notin)$/.test(f.op) && !values.length) throw fail(`"${c.label || c.name}": enter at least one value.`);
      return Object.assign({ col: c.name, op: f.op }, /^(in|notin)$/.test(f.op) ? { values } : f.value !== undefined ? { value: f.value } : {});
    });
  } else if (kind === 'sql') {
    if (/;|--|\/\*/.test(expr)) throw fail('Enter one expression, e.g. SUM(fact_sales.net_amount), without comments or semicolons.');
    v.rows = few((Array.isArray(b.rows) ? b.rows : []).map((x: any) => String(x).trim()).filter(Boolean), 10, 'conditions');
    if (v.rows.some((x: any) => x.length > 300)) throw fail('A condition is longer than 300 characters. Shorten it, or define the metric on a model.');
  }
  return v;
}
/** Everything that stops a definition. it = the item as it would be; v = the version being added or certified. */
const checkDefinition = (it: any, v: any) => remember(() => check(it, v));
function check(it: Dict, v: any) {
  const mine = namesOf(it), others = Object.values(book.items).filter((x) => x.ref !== it.ref && !x.replacedBy);
  for (const x of others) {
    const clash = namesOf(x).find((n) => mine.includes(n));
    if (!clash) continue;
    if (!x.dept) throw fail(`"${clash}" is already the name of the company metric ${x.ref} ("${x.name}"). Use that metric${it.dept ? `, or rename this metric and describe the difference` : ''}.`);
    if (x.dept === it.dept) throw fail(`"${clash}" is already used by ${x.ref} ("${x.name}") in this department.`);
  }
  for (const r of refsOf(v)) {
    const x = itemOf(r);
    if (!x) throw fail(`Metric "${r}" not found in the catalog.`);
    if (!it.dept && x.dept) throw fail(`A company metric cannot be based on ${r}, which is a department metric. Promote ${r} to a company metric first.`);
    if (r === it.ref || (itemOf(it.ref) && dependsOn(r).has(it.ref))) throw fail(`Circular reference: ${it.ref} refers to itself through ${r}.`);
  }
  const c = canon(v);
  if (c.text !== null) for (const x of others) {
    const h = currentVersion(x) || (x.dept ? null : newest(x)); if (!h) continue;
    const k = canon(h);
    // two company metrics may calculate the same on two tables; a department may not define a company metric again over a view
    if ((x.dept || it.dept ? sameWords(k, c) : sameCalc(k, c)) && (!x.dept || x.dept === it.dept || !it.dept)) {
      if (!x.dept) throw Object.assign(fail(`This calculation is identical to the company metric ${x.ref} ("${x.name}"). Use ${x.ref}; "${it.name}" can be added to its other names.`), { twin: x.ref });
      if (x.dept === it.dept) throw Object.assign(fail(`This calculation is identical to ${x.ref} ("${x.name}").`), { twin: x.ref });
    }
  }
  if (it.variantOf) {
    const parent = itemOf(it.variantOf);
    if (!parent) throw fail(`The metric "${it.variantOf}" selected in "Differs from" was not found.`);
    if (!it.differs) throw fail(`Describe the difference from ${it.variantOf}, e.g. "Excludes closed stores".`);
  }
}
function dependsOn(ref: any, seen?: any) {
  seen = seen || new Set<any>(); const it = itemOf(ref); if (!it || seen.has(ref)) return seen;
  seen.add(ref); it.versions.slice(-1).concat(currentVersion(it) || []).forEach((v: any) => { try { refsOf(v).forEach((r) => dependsOn(r, seen)); } catch { /* an old text */ } });
  return seen;
}

// ── writing ─────────────────────────────────────────────────────────────────────────────────────
/** from = { project, name, sig, table, db }: a definition read from dbt (fromDbt below); never taken from a request. */
function save(user: User, b: Dict, from?: any) {
  if (!mayRead(user)) throw fail('Edit access to at least one report is required to propose a metric.');
  const dept = String(b.dept || '').toLowerCase(), isNew = !b.ref;
  let it;
  if (isNew) {
    if (dept && !deptOf(dept)) throw fail('Department not found.');
    const id = String(b.id || '').toLowerCase().trim();
    if (!NAME.test(id)) throw fail('The short name can contain only lowercase letters, digits and _, e.g. net_revenue.');
    const ref = dept ? `${dept}.${id}` : id;
    if (itemOf(ref)) throw fail(`${ref} already exists. Add a new version to it.`);
    if (Object.keys(book.items).length >= MAX_ITEMS) throw fail(`The catalog limit of ${MAX_ITEMS} metrics has been reached.`);
    it = { ref, dept, versions: [] as any[], created: Date.now(), by: mail(user.email), aliases: [] as any[] };
  } else {
    const existing = itemOf(String(b.ref)); if (!existing) throw fail('Metric not found.');
    it = JSON.parse(JSON.stringify(existing));
  }
  const q = certifies(user, it.dept);
  // Name, meaning and other names describe the number people already agreed on: its owner changes them.
  if (isNew || q || !currentVersion(it)) {
    const t = (k: string, n: number | undefined) => { if (b[k] !== undefined) it[k] = String(b[k]).trim().slice(0, n); };
    t('name', 80); t('desc', 400); t('owner', 120); t('differs', 300); t('variantOf', 80); t('unit', 20);
    if (b.aliases !== undefined) it.aliases = [...new Set((Array.isArray(b.aliases) ? b.aliases : String(b.aliases).split(/[,;\n]/)).map((x: any) => String(x).trim().slice(0, 60)).filter(Boolean))].slice(0, 20);
    if (b.format !== undefined) it.format = LOOK.FORMATS.includes(b.format) ? b.format : 'number';
    if (b.good !== undefined) it.good = ['up', 'down'].includes(b.good) ? b.good : '';
  }
  if (!it.name) throw fail('Enter a metric name.');
  if (b.expr !== undefined) {
    const v: Dict = Object.assign(readVersion(user, b), from ? { dbt: true, note: `From dbt: ${from.name} (${from.project})`.slice(0, 300) } : {}), existing = from ? ofDbt(it) : newest(it);
    if (from && v.kind === 'sql') { v.table = from.table; v.db = from.db; }
    const same = existing && existing.kind === v.kind && existing.expr === v.expr && JSON.stringify(existing.filters || existing.rows || []) === JSON.stringify(v.filters || v.rows || []) && existing.model === v.model && (!from || (existing.table || '') === (v.table || ''));
    if (!same) {
      if (it.versions.length >= MAX_VERSIONS) throw fail('The version limit of this metric has been reached.');
      // a draft nobody certified is replaced by the next one of the same person; a certified version stays as it is
      // (and a draft from dbt by the next one from dbt, whoever imports it)
      if (from) it.versions = it.versions.filter((x: any) => !draftOfDbt(x));
      else if (existing && existing.status === 'draft' && existing.by === v.by) it.versions.pop();
      v.n = (it.versions.reduce((n: number, x: Dict) => Math.max(n, x.n), 0)) + 1;
      it.versions.push(v);
    }
  }
  if (!it.versions.length) throw fail('Enter a formula.');
  checkDefinition(it, newest(it));
  if (from) it.dbt = { project: from.project, name: from.name, sig: from.sig, at: Date.now(), wrote: { name: it.name, desc: it.desc } };
  it.updated = Date.now();
  book.items[it.ref] = it; if (!isNew) moved(); saveBook();
  return it;
}
function certify(user: User, ref: string, n: number) {
  const it = itemOf(ref); if (!it) throw fail('Metric not found.');
  if (!certifies(user, it.dept)) throw fail(it.dept ? `Only an owner of ${deptOf(it.dept).name} or an admin can certify this metric.` : 'Only an admin can certify a company metric.');
  const v = it.versions.find((x: Dict) => x.n === Number(n)); if (!v) throw fail('Version not found.');
  if (it.replacedBy) throw fail(`This metric was replaced by ${it.replacedBy}.`);
  if (v.status === 'certified') return it;
  checkDefinition(it, v);
  for (const r of refsOf(v)) if (!currentVersion(itemOf(r))) throw fail(`${r} is not certified. Certify it first.`);
  it.versions.forEach((x: Dict) => { if (x.status === 'certified') x.status = 'earlier'; });
  Object.assign(v, { status: 'certified', certifiedBy: mail(user.email), certifiedAt: Date.now() });
  it.updated = Date.now(); saveBook(); tell('certified', ref);
  return it;
}
/** A department's number becomes a company number; the old name stays readable and points to the new one. */
function promote(user: User, ref: string, id: string) {
  const it = itemOf(ref); if (!it || !it.dept) throw fail('Select a department metric.');
  if (!ctx.isAdmin(user)) throw fail('Only an admin can create a company metric.');
  id = String(id || ref.split('.').pop()).toLowerCase();
  if (!NAME.test(id)) throw fail('The short name can contain only lowercase letters, digits and _, e.g. net_revenue.');
  if (itemOf(id)) throw fail(`${id} already exists.`);
  const v = Object.assign({}, currentVersion(it) || newest(it), { n: 1, status: 'draft', by: mail(user.email), at: Date.now(), note: `From ${ref}` });
  const isNew = Object.assign({}, it, { ref: id, dept: '', versions: [v], created: Date.now(), by: mail(user.email), variantOf: '', differs: '' });
  it.replacedBy = id;
  try { checkDefinition(isNew, v); } catch (e) { delete it.replacedBy; throw e; }
  book.items[id] = isNew; saveBook(); tell('moved', ref, id);
  return certify(user, id, 1);
}
function saveDept(user: User, b: Dict) {
  if (!ctx.isAdmin(user)) throw fail('Only an admin can manage departments.');
  const id = String(b.id || '').toLowerCase().trim();
  if (!DEPT.test(id)) throw fail('The short name of a department can contain only lowercase letters, digits and _, e.g. marketing.');
  const owners = [...new Set((Array.isArray(b.owners) ? b.owners : String(b.owners || '').split(/[\s,;]+/)).map(mail).filter(Boolean))].slice(0, 50);
  const bad = owners.find((o) => !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(o)); if (bad) throw fail(`"${bad.slice(0, 60)}" is not a valid email address.`);
  book.depts[id] = { id, name: String(b.name || id).trim().slice(0, 60), owners }; saveBook();
  return deptOf(id);
}

// ── definitions that come from dbt (dbt.js) ─────────────────────────────────────────────────────────
/** Several changes as one: fn works on a copy, which replaces the book only when `keep` is true and it could be written. What is
 *  shown before an import and the import itself are therefore the same code. */
function batch(keep: any, fn: any) {
  const was = book;
  book = structuredClone(book); held = true;
  try { const r = remember(fn); held = false; if (keep) { saveBook(); forget(); } else book = was; return r; }
  catch (e) { book = was; throw e; } finally { held = false; }
}
/** Two versions that give the same number: as written, or as Dixi reads them and on tables known to be the same.
 *  alone = no other table of the project has this name, so «orders» can only be this one. db = the kind of database of dbt. */
function sameDefinition(a: Dict, b: Dict, alone: any, db: any, guess: any) {
  const own = (v: Dict) => JSON.stringify([v.kind, v.expr, v.rows || [], v.filters || [], v.model || '', L.tableKey(v.table)]);
  if (own(a) === own(b)) return true;
  // dbt wrote both, and not the same: what a double quote holds, text or a name, is not guessed
  if (a.dbt && [b.expr].concat(b.rows || []).some((x) => x.includes('"'))) return false;
  return sameCalc(canon(a, null, db), canon(b, null, db), { known: true, whole: !alone, guess });
}
const shown = (v: Dict) => ({ kind: v.kind, expr: v.expr, table: v.table || v.modelName || '', scope: v.rows && v.rows.length ? v.rows : (v.filters || []).map((f: Dict) => filterText(f, f.col)), by: v.dbt ? 'dbt' : v.by, status: v.status });
const draftOfDbt = (v: Dict) => !!v.dbt && v.status === 'draft';
/** The version dbt is compared with. While the certified one is dbt's, a draft a person wrote next to it changes nothing here. */
const ofDbt = (it: Dict) => { const cur = currentVersion(it); return cur && cur.dbt ? it.versions.filter((v: any) => v === cur || draftOfDbt(v)).pop() : newest(it); };
/**
 * One metric of dbt into the catalog, inside batch(). It becomes a draft and never replaces what a person wrote.
 *   d = { project, name, label, desc, sig, table, db, alone, inFile(name), def: { kind, expr, … }, dept, take: true | false | undefined, last: its entry of the last import }
 * → { state, ref, exact, ask, take, text, now, words }
 *   new · update · same     in the catalog as dbt says it
 *   own · choose            a person wrote or changed the definition in Dixi: it stays unless take is true
 *                           with `words`: only the name or meaning of a certified metric is asked about
 *   linked                  the catalog has this calculation under another name; that metric is used
 *   skipped · left          left out this time · discarded in Dixi after an earlier import
 *   refused                 against a rule of the catalog; text says which
 * exact = a metric built on it may refer to ref: the number in use there is the one dbt means.
 */
function fromDbt(user: User, d: Dict) {
  const all = Object.values(book.items), id = d.name.toLowerCase(), ref = d.dept ? `${d.dept}.${id}` : id, from = { project: d.project, name: d.name, sig: d.sig, table: d.table, db: d.db };
  const mine = all.filter((x) => x.dbt && x.dbt.project === d.project && x.dbt.name === d.name).sort((a, b) => Number(!!a.replacedBy) - Number(!!b.replacedBy))[0];
  let v: any = null;
  const equal = (x: any, guess?: any) => sameDefinition(x, v, d.alone, d.db, guess), exact = (it: Dict) => !d.blocked && equal(currentVersion(it) || newest(it));
  const refuse = (e: any) => { if (!e.user) throw e; if (mine) mine.dbt.stale = e.message; return { state: 'refused', ref: mine ? mine.ref : '', exact: false, text: e.message }; };
  try { v = readVersion(user, d.def); if (v.kind === 'sql') { v.table = d.table; v.db = d.db; } } catch (e) { return refuse(e); }
  const cur = mine && currentVersion(mine), back = !!cur && !!cur.dbt && equal(cur), n = mine && (back ? cur : ofDbt(mine));
  // built on a metric whose number in use is not the one dbt means: what is here stays, nothing new is made on it
  if (d.blocked && !(mine && !mine.replacedBy && equal(n))) return refuse(fail(d.blocked));
  const write = (it: any, texts: Dict) => save(user, Object.assign({}, d.def, it ? { ref: it.ref } : { dept: d.dept, id }, texts), from);
  if (mine && !mine.replacedBy) {
    const same = equal(n), wrote = mine.dbt.wrote || {}, said = mine.dbt.said || {}, before = shown(n);
    delete mine.dbt.gone; delete mine.dbt.stale;
    // written by hand since: dbt is asked about only when dbt changed as well
    if (!n.dbt && !same && d.take !== true) {
      const asked = mine.dbt.sig === d.sig; mine.dbt.sig = d.sig;
      return { state: asked ? 'own' : 'choose', ref: mine.ref, exact: false, ask: true, take: false, text: asked ? 'Changed in Dixi. The definition in dbt has not changed since.' : 'Changed in Dixi, and changed in dbt since the last import.', now: before };
    }
    // Name and meaning, where nobody changed them here. People agreed on those of a certified metric: a person chooses, once.
    const texts: Dict = {}; if (mine.name === wrote.name) texts.name = d.label; if ((mine.desc || '') === (wrote.desc || '')) texts.desc = d.desc;
    const differ = Object.keys(texts).filter((k) => (mine[k] || '') !== texts[k]), ask = cur && (n.dbt || same) && differ.some((k) => said[k] !== texts[k]) ? differ : [];   // the question shows both, so the answer is about both
    const put = !cur ? differ : d.take === true ? ask : [], wait = ask.length > 0 && !put.length;
    // a certified number is not proposed again only because Dixi could now write it in another way
    const rewrite = !same || (draftOfDbt(n) && (n.kind !== v.kind || n.expr !== v.expr || n.model !== v.model || (n.table || '') !== (v.table || ''))), drop = back && mine.versions.some(draftOfDbt);
    if (!rewrite && !drop && !ask.length && !put.length) { mine.dbt.sig = d.sig; return { state: 'same', ref: mine.ref, exact: exact(mine) }; }
    try {
      if (drop) { mine.versions = mine.versions.filter((x: any) => !draftOfDbt(x)); moved(); }
      const words = Object.fromEntries(put.map((k) => [k, texts[k]])), it = rewrite ? write(mine, words) : put.length ? save(user, Object.assign({ ref: mine.ref }, words), from) : mine;
      const now = (k: string) => (k in texts && (put.includes(k) || !differ.includes(k)) ? texts[k] : wrote[k]);
      it.dbt.sig = d.sig; it.dbt.wrote = { name: now('name'), desc: now('desc') };
      if (wait) it.dbt.said = { name: d.label, desc: d.desc }; else if (cur) it.dbt.said = said;
      const which = (ks: any[]) => ks.map((k: string) => (k === 'desc' ? 'meaning' : 'name')).join(' and ');
      const text = [rewrite ? 'New definition.' : drop ? 'dbt has the certified definition again. The draft of the last import is removed.' : '', put.length ? `New ${which(put)}.` : '', wait ? `The metric is certified. Choose which ${which(ask)} Dixi shows.` : ''].filter(Boolean).join(' ');
      return { state: rewrite || drop || put.length ? (wait && d.take === undefined ? 'choose' : 'update') : d.take === undefined ? 'choose' : 'own', ref: it.ref, exact: exact(it), text, now: rewrite ? before : undefined,
        words: ask.length ? { now: { name: mine.name, desc: mine.desc || '' }, dbt: { name: 'name' in texts ? texts.name : mine.name, desc: 'desc' in texts ? texts.desc : mine.desc || '' } } : undefined, ask: ask.length > 0 || !n.dbt || undefined, take: ask.length ? d.take === true : !n.dbt || undefined };
    } catch (e) { return refuse(e); }
  }
  // somebody wrote a metric with this name, or this calculation without saying on which database: the person chooses
  const choose = (o: Dict) => {
    const inUse = currentVersion(o) || newest(o), now = shown(inUse), asked = d.last && d.last.sig === d.sig && d.last.state === 'own';
    if (d.take !== true) return { state: asked || d.take === false ? 'own' : 'choose', ref: o.ref, exact: false, ask: true, take: false, text: equal(inUse, true) ? `${o.ref} ("${o.name}") has the same formula, but it does not say which kind of database it is for.` : `${o.ref} ("${o.name}") already exists in Dixi with another definition.`, now };
    try { const it = write(o, {}); it.dbt.wrote = {}; return { state: 'update', ref: it.ref, exact: exact(it), ask: true, take: true, text: 'Added as a new draft version. The definition in use stays until the draft is certified.', now }; } catch (e) { return refuse(e); }
  };
  // a metric somebody wrote in Dixi under this name
  const words = [d.label, d.name.replace(/_/g, ' ')].map(plainText).filter(Boolean), other = !mine && (itemOf(ref) || all.find((x) => !x.replacedBy && x.dept === d.dept && namesOf(x).some((t) => words.includes(t))));
  if (other && !other.replacedBy) {
    if (exact(other)) return { state: 'linked', ref: other.ref, exact: true, text: `The catalog already has this calculation: ${other.ref}.` };
    // the other one is a metric of the same file: taking this one would write over it
    if (other.dbt && other.dbt.project === d.project && d.inFile(other.dbt.name)) return refuse(fail(`"${d.label}" and "${other.dbt.name}" would have the same name in Dixi, and they are different metrics. Give one of them another label in dbt.`));
    return choose(other);
  }
  if (mine || other) return refuse(fail(`${(mine || other).ref} was replaced by ${(mine || other).replacedBy}.`));
  if (d.take === false) return { state: 'skipped', ref: '', exact: false, ask: true, take: false, text: 'Left out.' };
  if (d.last && d.take !== true && ['new', 'update', 'same', 'skipped', 'left'].includes(d.last.state)) return { state: d.last.state === 'skipped' ? 'skipped' : 'left', ref: '', exact: false, ask: true, take: false, text: d.last.state === 'skipped' ? 'Left out in the last import.' : 'Discarded in Dixi after the last import.' };
  try { const it = write(null, { name: d.label, desc: d.desc }); return { state: 'new', ref: it.ref, exact: true, ask: true, take: true }; }
  catch (e) {
    const twin = e.twin && itemOf(e.twin);
    if (twin && exact(twin)) return { state: 'linked', ref: twin.ref, exact: true, text: `The catalog already has this calculation: ${twin.ref} ("${twin.name}").` };
    if (twin && twin.dept === d.dept && !twin.dbt && equal(currentVersion(twin) || newest(twin), true)) return choose(twin);
    return refuse(e);
  }
}
/** The Explore model the metric of dbt is on in Dixi, '' when there is none. */
function modelInDbt(project: any, name: any) { const it = Object.values(book.items).find((x) => x.dbt && x.dbt.project === project && x.dbt.name === name && !x.replacedBy), v = it && it.versions.filter((x: Dict) => x.model).pop(); return v ? v.model : ''; }
/** What came from this project and is no longer in it: marked, never deleted. names = every metric the file has. → refs marked now */
function goneFromDbt(project: any, names: Dict) {
  const out: any[] = [];
  for (const it of Object.values(book.items)) if (it.dbt && it.dbt.project === project && !it.replacedBy && !names.has(it.dbt.name) && !it.dbt.gone) { it.dbt.gone = Date.now(); out.push(it.ref); }
  return out;
}
/** A metric that dbt still has but Dixi can no longer follow: the draft stays, with the reason next to it. */
function staleInDbt(project: any, name: any, why: any) { const it = Object.values(book.items).find((x) => x.dbt && x.dbt.project === project && x.dbt.name === name && !x.replacedBy); if (it) { it.dbt.stale = why; delete it.dbt.gone; } return it ? it.ref : ''; }

// ── a report next to the catalog ──────────────────────────────────────────────────────────────
/** A number of a report as the source calculates it. view = reportmodel.view(); ast from its own formula. */
function canonReport(x: Dict, rv: Dict) {
  const outs = new Map(); let known = true;
  x.queries.forEach((l: any) => { const q = rv.queries.find((y: Dict) => y.label === l); if (q && q.read && q.read.ok) q.read.outputs.forEach((o: Dict) => { if (!outs.has(o.name.toLowerCase())) outs.set(o.name.toLowerCase(), { kind: o.kind, expr: canonText(o.expr, q.read.type) }); }); else known = false; });
  const text = canonAst(rv.comp.ast(x.id), (fn: string, col: any) => {
    const o = outs.get(String(col).toLowerCase()); if (!o) return null;
    const e = o.expr;
    // the page adds up what the query already added up (or takes the one value of a row): the same number
    if ((fn === 'sum' && (o.kind === 'sum' || o.kind === 'distinct')) || ((fn === 'max' || fn === 'min') && o.kind !== 'plain')) return e;
    return wrapAgg(fn, e);
  });
  const qs = rv.queries.filter((q: Dict) => x.queries.includes(q.label) && q.read && q.read.ok);
  const rows = [...new Set<any>(qs.flatMap((q: Dict) => q.read.filters.filter((f: Dict) => f.value).map((f: Dict) => canonRow(f.text, q.read.type))))].sort();
  return { type: qs.length ? qs[0].read.type : '', text: known ? text : null, rows, tables: [...new Set<any>(qs.flatMap((q: Dict) => q.read.tables.map((t: Dict) => L.tableKey(t.open ? t.key.split('.').pop() : t.key))))], shown: x.source.map((s: Dict) => s.text).join(' · ') };
}
/** → { same: true | false | null, why: [] } */
function compare(b: Dict, v: any) {
  const k = canon(v, null, b.type), why: any[] = [];
  if (b.text === null || k.text === null || k.mixed) return { same: null, why: ['One of the two calculations could not be analyzed.'] };
  if (b.text !== k.text) why.push(`Report calculation: ${b.text}. Catalog calculation: ${k.text}.`);
  else if (b.tables.length && leavesIn(k.tree).some((x: Dict) => x.tables.length && !x.tables.some((t: any) => b.tables.some((u: any) => L.sameTable(t, u))))) why.push(`Report tables: ${b.tables.join(', ')}. Catalog tables: ${k.tables.join(', ')}.`);
  const missing = k.rows.filter((r: any) => !b.rows.some((x: any) => sameRow(r, x))), extra = b.rows.filter((r: any) => !k.rows.some((x: any) => sameRow(r, x)));
  if (missing.length) why.push(`Missing filter: ${missing.join(' and ')}.`);
  if (extra.length) why.push(`Additional filter: ${extra.join(' and ')}.`);
  return { same: !why.length, why };
}
/**
 * The numbers of one report against the catalog.
 * rv = { metrics (reportmodel.view), comp, queries: [{ label, read }] }
 * → [{ id, name, ref, state, block, text, why }]   state: ok · link · differs · name · variant · draft · newer · unknown · replaced · unread
 */
function review(rv: Dict) {
  const out: any[] = [], all = Object.values(book.items).filter((x) => !x.replacedBy);
  for (const x of (rv && rv.metrics) || []) {
    const b = canonReport(x, rv), add = (state: string, ref: any, text: string, o?: any) => out.push(Object.assign({ id: x.id, name: x.name, ref, state, block: false, text, why: [] as any[] }, o));
    if (x.metric) {
      const [ref, n] = x.metric.split('@'), it = itemOf(ref);
      if (!it) { add('unknown', ref, `"${x.name}" refers to ${ref}, which is not in the catalog.`, { block: true }); continue; }
      if (it.replacedBy) { add('replaced', ref, `${ref} was replaced by ${it.replacedBy}.`); continue; }
      const h = currentVersion(it), v = n ? it.versions.find((y: Dict) => y.n === Number(n)) : h || newest(it);
      if (!v) { add('unknown', ref, `${ref} has no version ${n}.`, { block: true }); continue; }
      const s = compare(b, v);
      if (s.same === false && x.differs) { const twin = namesOf(it).includes(plainText(x.name)); add(twin ? 'name' : 'variant', ref, twin ? `"${x.name}" has the same name as ${ref} but a different calculation. Rename it.` : `Differs from ${ref}: ${x.differs}`, { block: twin && !!h, why: s.why }); continue; }
      if (s.same === false) { add('differs', ref, `"${x.name}" is linked to ${ref} version ${v.n} but uses a different calculation.`, { block: v.status !== 'draft', why: s.why }); continue; }
      if (s.same === null) { add('unread', ref, `"${x.name}" refers to ${ref}. The two calculations could not be compared.`); continue; }
      if (!h) add('draft', ref, `${ref} is a draft and has not been certified.`);
      else if (h.n > v.n) add('newer', ref, `${ref} has a newer certified version (${h.n}); this report uses version ${v.n}.`);
      else add('ok', ref, `${ref} version ${v.n}`);
      continue;
    }
    const words = [x.id.replace(/_/g, ' '), x.name].map(plainText);
    const twin = all.find((it) => !it.dept && namesOf(it).some((t) => words.includes(t))) || null;
    if (twin) {
      const h = currentVersion(twin), v = h || newest(twin), s = compare(b, v);
      if (s.same === false) add('name', twin.ref, `"${x.name}" has the same name as the company metric ${twin.ref} but a different calculation.`, { block: !!h, why: s.why });
      else add('link', twin.ref, s.same ? `"${x.name}" matches ${twin.ref}. Link it with "metric": "${twin.ref}@${v.n}".` : `"${x.name}" may match ${twin.ref}. The two calculations could not be compared.`);
      continue;
    }
    if (b.text) { const it = all.find((y) => { const h = currentVersion(y); return h && compare(b, h).same; }); if (it) add('link', it.ref, `"${x.name}" uses the same calculation as ${it.ref} ("${it.name}"). Link it with "metric": "${it.ref}@${currentVersion(it).n}".`); }
  }
  return out;
}
function logDecision(id: string, user: User, reason: any, ds: any[]) { book.log.unshift({ at: Date.now(), report: id, by: mail(user.email), reason: String(reason).slice(0, 300), items: ds.map((x: Dict) => ({ name: x.name, ref: x.ref, text: x.text })) }); book.log = book.log.slice(0, 300); saveBook(); }

// ── reading ─────────────────────────────────────────────────────────────────────────────────────
let memo: Dict = { at: 0, v: null };
const KEEP_MS = process.env.NODE_ENV === 'test' ? 0 : 30000;
/** ref → [{ id, title, version, state }] of every published report that describes its numbers. Kept for 30 s. */
function usage() {
  if (memo.v && Date.now() - memo.at < KEEP_MS) return memo.v;
  const use = Object.create(null), open: any[] = [];
  for (const r of ctx.reports()) {
    let ds: any[] = []; try { ds = review(ctx.reportView(r.id)); } catch { continue; }
    ds.forEach((x) => {
      if (x.ref && x.state !== 'link') (use[x.ref] = use[x.ref] || []).push({ id: r.id, code: r.code, title: r.title, state: x.state, name: x.name });
      if (!['ok', 'variant'].includes(x.state)) open.push(Object.assign({ report: r.id, code: r.code, title: r.title }, x));
    });
  }
  return (memo = { at: Date.now(), v: { use, open } }).v;
}
const forget = () => { memo = { at: 0, v: null }; };
function shape(user: User, it: any, full?: any) {
  const h = currentVersion(it), v = h || newest(it), q = certifies(user, it.dept);
  const o = { ref: it.ref, dept: it.dept, name: it.name, desc: it.desc || '', aliases: it.aliases || [], format: it.format || 'number', good: it.good || '', owner: it.owner || '', status: statusOf(it),
    version: v.n, kind: v.kind, expr: v.expr, variantOf: it.variantOf || '', differs: it.differs || '', replacedBy: it.replacedBy || '', updated: it.updated || it.created, pending: newest(it).status === 'draft' && !!h, canCertify: q, reference: ctx.checks ? ctx.checks.statusOf(it.ref) : { check: 'none' },
    dbt: it.dbt ? { project: it.dbt.project, name: it.dbt.name, at: it.dbt.at, gone: it.dbt.gone || 0, stale: it.dbt.stale || '', changed: !(h && h.dbt ? h : newest(it)).dbt } : undefined };
  if (full) Object.assign(o, { by: it.by, versions: it.versions.slice().reverse().map((x: any) => Object.assign({}, x, { canonical: (() => { try { return canon(x).text; } catch { return null; } })() })), uses: [...dependsOn(it.ref)].filter((r) => r !== it.ref) });
  return o;
}
/** What the catalog itself should sort out. */
function conflicts(user: User) {
  const ds = Object.values(book.items).filter((x) => !x.replacedBy), out: any[] = [];
  const c = remember(() => new Map(ds.map((x) => { let k; try { k = canon(currentVersion(x) || newest(x)); } catch { k = UNREAD; } return [x.ref, k]; }))), same = (a: any, b: any) => sameWords(c.get(a.ref), c.get(b.ref));
  for (const a of ds.filter((x) => x.dept)) {
    const companyMatch = ds.find((x) => !x.dept && (namesOf(x).some((t) => namesOf(a).includes(t)) || same(a, x)));
    if (companyMatch) out.push({ kind: 'company', refs: [a.ref, companyMatch.ref], text: `${a.ref} duplicates the company metric ${companyMatch.ref}. Use ${companyMatch.ref} in reports.` });
    for (const b of ds.filter((x) => x.dept && x.ref > a.ref && x.dept !== a.dept)) {
      if (same(a, b)) out.push({ kind: 'promote', refs: [a.ref, b.ref], text: `${a.ref} and ${b.ref} use the same calculation. Merge them into one company metric.` });
      else if (a.ref.split('.')[1] === b.ref.split('.')[1]) out.push({ kind: 'twins', refs: [a.ref, b.ref], text: `${a.ref} and ${b.ref} have the same short name but different calculations. Always use the full name.` });
    }
  }
  return out;
}
function list(user: User) {
  const u = usage();
  return { metrics: Object.values(book.items).map((x) => Object.assign(shape(user, x), { reports: (u.use[x.ref] || []).filter((r: Dict) => ctx.canSee(user, r.id)).length })).sort((a, b) => (a.dept === b.dept ? (a.name < b.name ? -1 : 1) : a.dept < b.dept ? -1 : 1)),
    depts: Object.values(book.depts).map((d) => ({ id: d.id, name: d.name, owners: ctx.isAdmin(user) || isDeptOwner(user, d.id) ? d.owners : undefined, mine: isDeptOwner(user, d.id) })),
    conflicts: conflicts(user), reports: u.open.filter((x: Dict) => ctx.canSee(user, x.report)), log: ctx.isAdmin(user) ? book.log.slice(0, 50) : [], isAdmin: ctx.isAdmin(user) };
}
function get(user: User, ref: string | null) {
  const it = itemOf(String(ref || '').split('@')[0]); if (!it) throw fail(`Metric "${String(ref).slice(0, 60)}" not found in the catalog.`);
  return Object.assign(shape(user, it, true), { reports: (usage().use[it.ref] || []).filter((r: Dict) => ctx.canSee(user, r.id)) });
}

// ── calculating (metrics defined on a model) ────────────────────────────────────────────────────
/** The numbers a list of references needs at the source: → Map ref → version */
function leavesOf(refs: any[]) {
  const m = new Map(), walk = (r: any) => {
    const it = itemOf(r); if (!it) throw fail(`Metric "${r}" not found in the catalog.`);
    if (it.replacedBy) return walk(it.replacedBy);
    const v = currentVersion(it) || newest(it);
    if (v.kind === 'derived') refsOf(v).forEach(walk); else m.set(r, v);
  };
  refs.forEach(walk); return m;
}
/** The value of a number from the values of its leaves: { ref: number | null }. */
function evaluate(r: any, v: any): any {
  const it = itemOf(r), parent = it.replacedBy ? itemOf(it.replacedBy) : it, d = currentVersion(parent) || newest(parent);
  if (d.kind !== 'derived') return Object.hasOwn(v, parent.ref) && v[parent.ref] !== undefined ? v[parent.ref] : null;
  const w = (n: Dict): any => { switch (n.t) { case 'agg': return evaluate(n.col, v); case 'num': return n.v; case 'neg': { const a = w(n.a); return a === null ? null : -a; } case 'fn': { const a = w(n.a); if (a === null) return null; return n.fn === 'abs' ? Math.abs(a) : Math.round(a * 10 ** (n.n || 0)) / 10 ** (n.n || 0); }
    case 'op': { const a = w(n.a), c = w(n.b); if (a === null || c === null) return null; return n.op === '+' ? a + c : n.op === '-' ? a - c : n.op === '*' ? a * c : c === 0 ? null : a / c; } } return null; };
  return w(translate(d.expr));
}
/** For references.js: what a number is made of today, by its certified version (the newest when nobody certified one).
 *  null when it is not in the catalog. defs: every definition behind it, so a later look can say which one changed. */
function parts(ref: any) {
  const it = itemOf(ref); if (!it || it.replacedBy) return null;
  const v = currentVersion(it) || newest(it), leaves = [...leavesOf([ref])].map(([r, x]) => ({ ref: r, kind: x.kind, model: x.model || '', modelName: x.modelName || '', expr: x.expr, filters: x.filters || [] }));
  const defs: Dict = {}, note = (r: any) => { const y = itemOf(r); if (!y) return; if (y.replacedBy) return note(y.replacedBy); const d = currentVersion(y) || newest(y); defs[y.ref] = `${d.n}|${d.expr}|${JSON.stringify(d.filters || [])}|${d.model || ''}`; refsOf(d).forEach(note); };
  note(ref);
  return { ref, name: it.name, dept: it.dept, format: it.format || 'number', certified: v.status === 'certified', version: v.n, certifiedAt: v.certifiedAt || 0, leaves, defs };
}
async function query(user: User, b: Dict) {
  const refs = (Array.isArray(b.metrics) ? b.metrics : [b.metrics]).filter(Boolean).map((r: any) => String(r).split('@')[0].toLowerCase()).slice(0, 8);
  if (!refs.length) throw fail('Specify at least one metric.');
  const by = (Array.isArray(b.by) ? b.by : []).slice(0, 4).map((x: Dict) => (typeof x === 'string' ? { col: x } : { col: String(x.field || x.col || ''), level: x.level || undefined }));
  let part = false;                                          // this person sees some of the rows: the answer has to say so
  const need = leavesOf(refs), rows = new Map(), drafts = refs.filter((r: any) => itemOf(r) && !currentVersion(itemOf(r)));
  if (need.size > 8) throw fail('These metrics require more than 8 source queries. Request fewer metrics.');
  for (const [r, v] of need) {
    if (v.kind !== 'model') throw fail(`${r} is defined as a SQL expression. It can be compared with reports but not calculated. Define it on a model to query its values.`);
    const result = await ctx.models.mcp.query(user, { model: v.model, spec: { dims: by, measures: [{ expr: v.expr }], filters: (v.filters || []).concat(Array.isArray(b.filters) ? b.filters : []), limit: 500 } });
    if (result.row_level_security) part = true;
    if (result.truncated) throw fail('The result exceeds 500 rows. Add a filter or use a broader breakdown.');
    result.rows.forEach((x: any) => { const k = JSON.stringify(x.slice(0, by.length)); if (!rows.has(k)) rows.set(k, { k: x.slice(0, by.length), v: Object.create(null) }); rows.get(k).v[r] = x[by.length] === null ? null : Number(x[by.length]); });
  }
  const off = ctx.checks ? refs.filter((r: any) => ctx.checks.statusOf(itemOf(r).replacedBy || r).check === 'does not match') : [];
  return { columns: by.map((d: Dict) => d.col + (d.level ? ` (${d.level})` : '')).concat(refs), rows: [...rows.values()].map((x) => x.k.concat(refs.map((r: any) => evaluate(r, x.v)))), uses_draft: drafts.length ? drafts : undefined,
    row_level_security: part || undefined, does_not_match_reference: off.length ? off : undefined };
}
/** SQL of certified numbers for a report's package: the AI copies it instead of writing its own. */
function sql(user: User, b: Dict) {
  const refs = (Array.isArray(b.metrics) ? b.metrics : [b.metrics]).filter(Boolean).map((r: any) => String(r).split('@')[0].toLowerCase()).slice(0, 12);
  const by = (Array.isArray(b.by) ? b.by : []).slice(0, 6).map((x: Dict) => (typeof x === 'string' ? { col: x } : { col: String(x.field || x.col || ''), level: x.level || undefined }));
  const need = [...leavesOf(refs)], v0 = need[0] && need[0][1];
  if (!need.length) throw fail('Specify at least one metric.');
  if (need.some(([, v]) => v.kind !== 'model')) return { expressions: need.map(([r, v]) => ({ metric: r, expression: v.expr, table: v.table || undefined, keep_only: v.rows || v.filters || [] })), next: 'Write the SQL with exactly these expressions and conditions.' };
  if (need.some(([, v]) => v.model !== v0.model || JSON.stringify(v.filters || []) !== JSON.stringify(v0.filters || []))) throw fail('These metrics use different models or filters. Request them one at a time and use a separate query for each.');
  const m = ctx.models.find(user, v0.model); if (!m) throw fail(`The model "${v0.modelName}" is not shared with you (Build).`);
  if (need.some(([, v]) => !FX.onlyMain(m, { dims: by, measures: [{ expr: v.expr }], filters: v.filters || [] }))) throw fail(`These metrics read a further fact table of the model "${m.name}", and one SQL query cannot total several fact tables correctly. Query their values with query_metrics, or define them on a model of their own.`);
  const Q = (require('../query/sql.js') as typeof import('../query/sql.js')), t = ctx.connectors.typeOf(m.source.conn), colsOf = Q.modelCols(m);
  // a ratio travels as its two parts and an average as sum and count: the page divides after filtering
  const meas: any[] = [], seen = new Map(), words = (fn: string, c: any) => `${c}${fn === 'sum' ? '' : '_' + fn}`.toLowerCase().replace(/[^a-z0-9_]+/g, '_').slice(0, 40);
  const formula = Object.create(null);
  const addPart = (fn: string, col: any) => { const k = `${fn}|${col || ''}`; if (!seen.has(k)) { seen.set(k, words(fn, col || 'rows')); meas.push(col ? { fn, col } : { fn: 'count' }); } return { t: 'agg', fn: fn === 'min' || fn === 'max' ? fn : 'sum', col: seen.get(k) }; };
  const alone = (n: Dict): boolean => (n.t === 'agg' ? !!n.each || n.fn === 'stdev' || E.share(n.fn) !== null : E.kids(n as any).some(alone));
  for (const [r, v] of need) if (alone(E.parse(v.expr, Q.resolver(m, [])))) throw fail(`"${r}" uses MEDIAN, PERCENTILE or STDEV. These cannot be calculated again from grouped rows. Query its values with query_metrics, for exactly the fields the report shows.`);
  const rollUp = (n: Dict): any => (!n ? n : n.t === 'agg' ? (n.fn === 'avg' ? { t: 'op', op: '/', a: addPart('sum', n.col), b: addPart('count', n.col) } : addPart(n.fn, n.col)) : n.t === 'calc' ? rollUp(n.ast) : Object.assign({}, n, { a: rollUp(n.a), b: rollUp(n.b) }));
  for (const [r, v] of need) formula[r] = M.text(rollUp(E.parse(v.expr, Q.resolver(m, []))));
  // numbers built on others: their parts are in the same SQL, so the whole formula can be written out
  const expand = (r: string | number): any => { const d = currentVersion(itemOf(r)) || newest(itemOf(r)); if (d.kind !== 'derived') return formula[r]; const w = (n: Dict): any => (!n ? n : n.t === 'agg' ? E.parse(expand(n.col), (x: any) => ({ kind: 'col', name: x, type: 'number' })) : Object.assign({}, n, { a: w(n.a), b: w(n.b) })); return M.text(w(translate(d.expr))); };
  const c = Q.compileView(t, ctx.connectors.configOf(m.source.conn), FX.mainOf(m), { dims: by, measures: meas, filters: v0.filters || [] }, { scope: null, grain: true, relPh: true, utcMin: ctx.models.utcMin ? ctx.models.utcMin() : 0,
    names: { dims: by.map((d: Dict) => { const x = colsOf.get(String(d.col).toLowerCase()); return ((x && x.name) || d.col) + (d.level ? `_${d.level}` : ''); }), measures: [...seen.values()] } });
  return { connection: m.source.conn, sql: c.sql, formulas: refs.map((r: any) => ({ metric: `${r}@${(currentVersion(itemOf(r)) || newest(itemOf(r))).n}`, formula: expand(r) })),
    next: 'Use this SQL in queries/*.sql and these formulas in "model.metrics". Add the date condition plan_refresh gives you to its WHERE; change nothing else in it. A COUNT DISTINCT column needs "notAcross".' };
}

// ── routes ──────────────────────────────────────────────────────────────────────────────────────
function api(req: Req, res: Res, url: URL, user: User) {
  const p = url.pathname;
  if (req.method === 'GET' && p === '/_catalog.client.js') {
    res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-cache' });
    res.end(fs.readFileSync(path.join(__dirname, 'catalog.client.js'))); return true;
  }
  if (!p.startsWith('/_metrics/')) return false;
  const json = jsonTo(res);
  if (!mayRead(user)) { json(403, { error: 'Edit access to at least one report is required to open the catalog.' }); return true; }
  const sendError = (e: Dict) => json(e && (e.user || e.tool) ? 422 : 500, { error: String((e && e.message) || e).slice(0, 600) });
  const action = p.slice(10);
  if (req.method === 'GET') {
    try { if (action === 'list') json(200, list(user)); else if (action === 'get') json(200, get(user, url.searchParams.get('ref'))); else json(404, { error: 'not found' }); } catch (e) { sendError(e); }
    return true;
  }
  if (req.method !== 'POST') { json(405, { error: 'Method not allowed.' }); return true; }
  if (!/^application\/json/i.test(req.headers['content-type'] || '')) { json(415, { error: 'JSON only.' }); return true; }
  ctx.readBody(req, 60000).then(async (b: Dict) => {
    if (!b) return json(400, { error: 'Invalid request.' });
    if (action === 'save') { const it = save(user, b); forget(); return json(200, get(user, it.ref)); }
    if (action === 'certify') { certify(user, String(b.ref), b.n); forget(); return json(200, get(user, b.ref)); }
    if (action === 'promote') { const it = promote(user, String(b.ref), b.id); forget(); return json(200, get(user, it.ref)); }
    if (action === 'dept') return json(200, saveDept(user, b));
    if (action === 'drop') {
      const it = itemOf(String(b.ref)); if (!it) throw fail('Metric not found.');
      const v = newest(it);
      if (v.status !== 'draft') throw fail('Only a draft can be discarded. Certified versions remain in the history.');
      if (!certifies(user, it.dept) && v.by !== mail(user.email)) throw fail('Only the author, a department owner or an admin can discard a draft.');
      it.versions.pop(); if (!it.versions.length) delete book.items[it.ref]; saveBook(); forget();
      if (!it.versions.length) tell('gone', it.ref);
      return json(200, { ok: true, left: it.versions.length });
    }
    if (action === 'query') return json(200, await query(user, b));
    json(404, { error: 'not found' });
  }).catch(sendError);
  return true;
}

// For the handbook (handbook.js): the same departments, and the names a number already has.
const departments = () => Object.values(book.depts).map((d) => ({ id: d.id, name: d.name }));
const nameOf = (ref: any) => (itemOf(ref) || { name: '' }).name;
const names = () => Object.values(book.items).filter((x) => !x.replacedBy).map((x) => ({ ref: x.ref, name: x.name })).sort((a, b) => (a.name < b.name ? -1 : 1));
const called = (text: any) => { const t = plainText(text), it = t && Object.values(book.items).find((x) => !x.replacedBy && namesOf(x).includes(t)); return it ? it.ref : ''; };

export { init, api, parts, evaluate, isCertified, mayRead, departments, nameOf, names, called, list, get, save, certify, promote, saveDept, review, query, sql, usage, forget, logDecision, certifies, batch, fromDbt, goneFromDbt, staleInDbt, modelInDbt, compare, canonReport as _canonReport, canonText as _canonText, canonRow as _canonRow };
