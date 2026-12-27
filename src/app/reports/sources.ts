// sources.ts — «where do this report's numbers come from»: the Data tab of a report (the report data model design notes, D1).
//
// Read from the report's own package, nothing to declare: query/lineage.js turns each queries/*.sql into tables and joins;
// the definitions behind the ⓘ of each chart come from the builder page; rows and columns from the period's data model.
//
// Is a join 1-n? SQL cannot say. While a preview is being looked at, Dixi asks the source whether each join key repeats
// (two small SELECTs per join, read-only, 60 s at most, with the connection the report uses). A key that repeats on both
// sides counts rows more than once, so Publish asks the person to confirm it. Answers are kept in <DATA>/join-checks.json
// by the text of the question: the same join in two reports, or in the next version, is not asked again.
//
// Who: people who can edit the report (they can download the same SQL as a package). Not people whose rows are limited by
// row-level security: row counts and key examples are about everyone's rows.

import type { Dict, Fn, Req, Res, User } from '../types/core.js';
import fs = require('node:fs');
import path = require('node:path');
import ledger = require('../lib/ledger.js');
import exportx = require('./exportx.js');      // rows out of a built report file
import crypto = require('node:crypto');
import { read } from '../query/lineage.js';
import E = require('../query/engine.js');
import P = require('./period.js');
import RM = require('./reportmodel.js');
import M = require('../query/metric.js');
import CK = require('./reportchecks.js');
import CR = require('./changereview.js');
import { PII } from '../explore/models.js';

let ctx: any = null;            // { DATA, REPORTS, cockpit, connectors, runtime, rls, isAdmin, pkgDir, note, vnDate, dbt }
let book: Dict = {};               // sha1(connection + SQL) → { at, dup: ['S01', …], err }
const MAX_BOOK = 3000, WAIT_PUBLISH_MS = 25000, MAX_DEFS = 80;
const bookFile = () => path.join(ctx.DATA, 'join-checks.json');
const baseOf = (id: string | null) => String(id || '').replace(/-preview$/, '');
const sig = (conn: string, c: Dict) => crypto.createHash('sha1').update(conn + '\n' + c.sql + (c.dates ? '\n' + c.dates : '')).digest('hex');
/** A question for the source, and which dates it is about: the same {{from}} means other rows in a report with another range. */
const queryKeyOf = (sql: string, dates: string) => ({ sql, dates: P.DATE_VARS.test(sql) ? dates : '' });

function init(c: any) {
  ctx = c;
  book = ledger.load(bookFile()) || {};
}
function saveBook() {
  const ks = Object.keys(book);
  if (ks.length > MAX_BOOK) ks.sort((a, b) => book[b].at - book[a].at).slice(MAX_BOOK).forEach((k) => delete book[k]);
  ledger.save(bookFile(), JSON.stringify(book), { mode: 0o600, log: true });        // answers of the source: it can be asked again
}

// ── what the package says ───────────────────────────────────────────────────────────────────────
const unescape = (s: string) => s.replace(/\\(u[0-9a-fA-F]{4}|[\s\S])/g, (a: any, c: any) => (c[0] === 'u' ? String.fromCharCode(parseInt(c.slice(1), 16)) : c === 'n' ? ' ' : c));
/** Title + definition of each chart, as the builder page writes them for its ⓘ: { …, title: '…', …, def: '…' } */
function definitions(html: any) {
  const out: any[] = [], re = /\bdef\s*:\s*(?:'((?:\\[\s\S]|[^'\\\n])*)'|"((?:\\[\s\S]|[^"\\\n])*)")/g;
  let m;
  while ((m = re.exec(html)) && out.length < MAX_DEFS) {
    const before = html.slice(Math.max(0, m.index - 1200), m.index);
    const insideBraces = before.slice(before.lastIndexOf('{') + 1);
    const t = /\btitle\s*:\s*(?:'((?:\\[\s\S]|[^'\\\n])*)'|"((?:\\[\s\S]|[^"\\\n])*)")/.exec(insideBraces);
    const def = unescape(m[1] !== undefined ? m[1] : m[2]).trim();
    if (t && def) out.push({ title: unescape(t[1] !== undefined ? t[1] : t[2]).trim().slice(0, 160), def: def.slice(0, 1000) });
  }
  return out;
}
function readPackage(r: any, dir?: string | undefined) { dir = dir || ctx.pkgDir(r); return readWith((f: string) => fs.readFileSync(path.join(dir!, f), 'utf8')); }
/** The same with a fingerprint of every file, to compare two versions: a script or a library has no other description. */
function readWhole(r: any, dir?: any) {
  dir = dir || ctx.pkgDir(r);
  const files: Dict = {}, walk = (d: any, at: string) => fs.readdirSync(d, { withFileTypes: true }).forEach((x) => { if (x.isDirectory()) walk(path.join(d, x.name), `${at}${x.name}/`); else files[at + x.name] = crypto.createHash('sha1').update(fs.readFileSync(path.join(d, x.name))).digest('hex'); });
  walk(dir, '');
  return Object.assign(readPackage(r, dir), { files });
}
/** The same from files that are not on disk yet (a package an AI is about to send). */
function readFilesOf(files: any[]) { return readWith((f: any) => { const x = files.find((y: Dict) => y.path === f); if (!x) throw new Error(`${f} is missing`); return x.content; }); }
function readWith(readFile: Fn) {
  const spec = JSON.parse(readFile('spec.json').replace(/^\uFEFF/, ''));
  const queries = (spec.queries || []).map((q: Dict) => {
    const conn = String(q.connection || ''), kind = conn ? ctx.connectors.typeOf(conn) : '';
    const o: Dict = { label: String(q.label), connection: conn, type: kind, mode: q.mode === 'direct' ? 'direct' : 'import' };
    if (typeof q.file === 'string') {
      o.kind = q.file.endsWith('.sql') ? 'sql' : 'script';
      try { o.text = readFile(q.file).replace(/^\uFEFF/, '').slice(0, 200000); } catch { o.text = ''; }
      if (o.kind === 'sql') o.read = read(o.text, kind);
      if (o.read && o.read.ok) {
        const signature = JSON.stringify([spec.period || null, P.windowOf(spec, q)]);
        o.read.joins.forEach((j: Dict) => { if (j.check) j.check = { right: queryKeyOf(j.check.right, signature), left: queryKeyOf(j.check.left, signature) }; });
        o.vars = (key: any) => Object.assign(E.placeholders(key), P.declared(spec) ? P.vars(P.range(spec, q, key, Date.now())) : {});
      }
    } else { o.kind = q.range !== undefined ? 'sheet' : 'url'; o.text = String(q.range || q.path || ''); }
    return o;
  });
  let html = '';
  try { if (spec.builder) html = readFile(spec.builder); } catch { /* a page that cannot be read just has no definitions here */ }
  return { spec, html, queries, defs: definitions(html) };
}

// ── one picture from all the queries ────────────────────────────────────────────────────────────
/** What the source answered about one use of a join: n1 | 1n | dup | unknown | unsure | error */
function answerFor(u: Dict) {
  if (!u.check) return { state: 'unsure' };
  const p = book[sig(u.conn, u.check.right)];
  if (!p) return { state: 'unknown' };
  if (p.err) return { state: 'error', err: p.err, at: p.at };
  if (!p.dup.length) return { state: 'n1', at: p.at };
  const t = book[sig(u.conn, u.check.left)];
  if (!t) return { state: 'unknown' };
  if (t.err) return { state: 'error', err: t.err, at: t.at };
  return t.dup.length ? { state: 'dup', ex: p.dup, at: t.at } : { state: '1n', at: t.at };
}
function joinQueries(queries: any) {
  const tables = new Map(), joins = new Map();
  for (const q of queries) {
    if (!q.read || !q.read.ok) continue;
    for (const t of q.read.tables) {
      const c = tables.get(t.key) || { key: t.key, name: t.name, cols: [] as any[], queries: [] as any[] };
      t.cols.forEach((x: string) => { if (!c.cols.some((y: string) => y.toLowerCase() === x.toLowerCase())) c.cols.push(x); });
      c.queries.push(q.label); tables.set(t.key, c);
    }
    for (const j of q.read.joins) {
      const joinKey = (a: any, b: any, colsA: any[], colsB: any[]) => [a, b, colsA.join(','), colsB.join(',')].join('|').toLowerCase();
      let k = joinKey(j.left, j.right, j.leftCols, j.rightCols), u = { q: q.label, conn: q.connection, keeps: j.keeps, keepsOf: j.left, as: j.rightAs, check: j.check };
      const reverseKey = joinKey(j.right, j.left, j.rightCols, j.leftCols);
      if (!joins.has(k) && joins.has(reverseKey)) { k = reverseKey; u = Object.assign(u, { as: j.leftAs, check: j.check && { right: j.check.left, left: j.check.right } }); }
      if (!joins.has(k)) joins.set(k, { left: j.left, right: j.right, leftCols: j.leftCols, rightCols: j.rightCols, uses: [] as any[] });
      joins.get(k).uses.push(u);
    }
  }
  // the last part of a name is enough, unless two tables share it
  const shortName = (n: string) => n.split('.').pop();
  const tableNames = [...tables.values()].map((t) => shortName(t.name)!.toLowerCase());
  tables.forEach((t) => { const n = shortName(t.name); t.short = tableNames.filter((x) => x === n!.toLowerCase()).length > 1 ? t.name.split('.').slice(-2).join('.') : n; });
  const rel = [...joins.values()].map((j) => {
    const answers = j.uses.map(answerFor), answerOf = (s: string) => answers.find((x: Dict) => x.state === s);
    const x = answerOf('dup') || answerOf('error') || answerOf('unknown') || answerOf('unsure') || answerOf('n1') || answerOf('1n');
    const reversed = x.state === '1n';                              // the key repeats only on the side it was joined FROM
    const kept: any[] = [], omitted: any[] = [];
    j.uses.forEach((u: Dict) => { const a = u.keeps ? kept : omitted; if (!a.includes(u.q)) a.push(u.q); });
    return { one: reversed ? j.left : j.right, many: reversed ? j.right : j.left, oneCols: reversed ? j.leftCols : j.rightCols, manyCols: reversed ? j.rightCols : j.leftCols,
      state: x.state === '1n' || x.state === 'n1' ? 'ok' : x.state, examples: x.ex || [], error: x.err || '', at: x.at || 0,
      from: j.left, to: j.right, keeps: kept, drops: omitted, as: [...new Set<any>(j.uses.map((u: Dict) => u.as).filter(Boolean))] };
  });
  return { tables: [...tables.values()], joins: rel };
}
const filesIn = (model: Dict) => (label: string) => ((model && model.tep) || []).filter((t: Dict) => String(t.tep).replace(/\.json$/, '') === label)[0];
/** The declared numbers next to the SQL (reportmodel.view), with what metrics.js needs to compare them with the catalog. */
function viewOf(g: Dict, model: any) {
  const filesOf = filesIn(model);
  const qs = g.queries.map((q: Dict) => { const t = filesOf(q.label), rows = t && (t.bo || []).filter((b: Dict) => b.ten === 'rows')[0]; return { label: q.label, read: q.read || null, columns: rows ? rows.cot || [] : [] }; });
  return Object.assign(RM.view(g.spec, qs, g.html), { comp: M.compile((g.spec.model || {} as Dict).metrics, (g.spec.model || {} as Dict).columns), queries: qs });
}
/** For the catalog: one published report. */
function reportView(id: string) { const r = ctx.REPORTS.find((x: Dict) => x.id === id); return viewOf(readPackage(r), ctx.cockpit.modelOf(id, ctx.cockpit.activePeriod(id)) || null); }

/** The tables under a model, as the model names them. */
const tablesOfModel = (m: Dict) => [m].concat((m.facts || []).map((f: Dict) => ({ source: Object.assign({ conn: m.source.conn }, f.source) }))).flatMap(tablesOfOne);
const tablesOfOne = (m: Dict) => m.source.kind === 'sql' ? (read(m.source.sql, ctx.connectors.has(m.source.conn) ? ctx.connectors.typeOf(m.source.conn) : '').tables || []).map((t: Dict) => t.name) : [[m.source.schema, m.source.table].filter(Boolean).join('.')].concat((m.joins || []).map((j: Dict) => [j.schema, j.table].filter(Boolean).join('.')));
/** The tables a package reads: { names, places: [{ name, conn }], unread }. unread = the text of queries that could not be analyzed. */
const tablesIn = (g: Dict) => ({ names: [...new Set<any>(g.queries.flatMap((q: Dict) => (q.read && q.read.ok ? q.read.tables.map((t: Dict) => t.name) : [])))],
  places: g.queries.flatMap((q: Dict) => (q.connection && q.read && q.read.ok ? q.read.tables.map((t: Dict) => ({ name: t.name, conn: q.connection })) : [])),
  unread: g.queries.filter((q: Dict) => q.connection && q.text && !(q.read && q.read.ok)).map((q: Dict) => q.text) });
/** The same for whoever cannot do without an answer: a package that cannot be read has no tables. */
const quietly = (fn: Fn) => { try { return tablesIn(fn()); } catch { return { names: [] as any[], places: [] as any[], unread: [] as any[] }; } };

// ── the whole installation: which report reads which table (D5) ─────────────────────────────────
let collected: Dict = { at: 0, v: null };
const KEEP_MS = process.env.NODE_ENV === 'test' ? 0 : 30000;
/** Every table read by a published report or by a model → { key, name, reports: [{ id, code, title, queries, cols, shows }], models }. Kept for 30 s. */
function collect() {
  if (collected.v && Date.now() - collected.at < KEEP_MS) return collected.v;
  const tables = new Map(), blind: any[] = [];
  const tableOf = (key: any, name: any, conn: any) => { if (!tables.has(key)) tables.set(key, { key, name, full: name.includes('.') ? [name] : [], conns: [] as any[], reports: [] as any[], models: [] as any[] }); const t = tables.get(key); if (conn && !t.conns.includes(conn)) t.conns.push(conn); return t; };
  for (const r of ctx.REPORTS) {
    if (r.preview || r.external || !r.dir) continue;
    let g; try { g = readPackage(r); } catch { continue; }
    const tableNames = { id: r.id, code: ctx.cockpit.codeOf(r.id), title: ctx.cockpit.titleOf(r.id) || r.title || r.id };
    let v = null; try { v = RM.has(g.spec) ? viewOf(g, ctx.cockpit.modelOf(r.id, ctx.cockpit.activePeriod(r.id)) || null) : null; } catch { v = null; }
    for (const q of g.queries) {
      if (!q.connection) continue;
      if (q.kind !== 'sql' || !q.read || !q.read.ok) { if (q.kind === 'sql' || q.kind === 'script') blind.push(Object.assign({ query: q.label }, tableNames)); continue; }
      for (const t of q.read.tables) {
        const o = tableOf(t.key, t.name, q.connection);
        let x = o.reports.find((y: Dict) => y.id === r.id);
        if (!x) { x = Object.assign({ queries: [] as any[], cols: [] as any[], shows: [] as any[] }, tableNames); o.reports.push(x); }
        x.queries.push(q.label); t.cols.forEach((c: any) => { if (!x.cols.includes(c)) x.cols.push(c); });
        if (v) v.visuals.filter((w) => w.queries.includes(q.label)).forEach((w) => { if (!x.shows.includes(w.title)) x.shows.push(w.title); });
        // a table read without its alias: the columns are inside the expressions
        if (q.read.tables.length === 1) q.read.outputs.forEach((c: Dict) => (c.expr.match(/[A-Za-z_]\w*/g) || []).forEach((w: string) => { if (!NOT_COLUMNS.has(w.toUpperCase()) && w.toLowerCase() !== t.name.split('.').pop().toLowerCase() && !x.cols.some((y: string) => y.toLowerCase() === w.toLowerCase())) x.cols.push(w); }));
      }
    }
  }
  for (const m of (ctx.models && ctx.models.all()) || []) {
    const ds = tablesOfModel(m);
    // a model names a table without its project or catalog: find the same table as the reports write it
    ds.forEach((n) => { const k = n.toLowerCase(), match = [...tables.keys()].find((x) => x === k || x.endsWith('.' + k) || k.endsWith('.' + x)); const o = tableOf(match || k, n, m.source.conn); if (n.includes('.') && !o.full.includes(n)) o.full.push(n); o.models.push({ id: m.id, name: m.name, cols: m.columns.filter((c: Dict) => !c.hidden).map((c: Dict) => c.src || c.name) }); });
  }
  return (collected = { at: Date.now(), v: { tables, blind } }).v;
}
/** Who uses these columns of a Dixi table (datasets.js asks before a column is removed): published reports and models, by name.
 *  A query that reads the table and has the column's name in it counts, even where the reader is not sure whose column it is:
 *  the answer is a question to a person, and asking once too often is the cheaper mistake. */
function usersOfColumns(table: string, columns: any[]) {
  const wordIn = (text: string, w: any) => new RegExp(`(^|[^A-Za-z0-9_])${String(w).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^A-Za-z0-9_])`, 'i').test(text);
  const isTable = (n: any) => String(n).toLowerCase().split('.').pop()!.replace(/["`]/g, '') === table.toLowerCase(), out: any[] = [];
  const add = (kind: string, id: string, name: string, cols: any) => { if (cols.length) out.push({ kind, id, name, columns: cols }); };
  for (const r of ctx.REPORTS) {
    if (r.preview || r.external || !r.dir) continue;
    let g; try { g = readPackage(r); } catch { continue; }
    const texts = g.queries.filter((q: Dict) => q.type === 'dixi' && q.kind === 'sql').filter((q: Dict) => (q.read && q.read.ok ? q.read.tables.some((t: Dict) => isTable(t.name)) : wordIn(q.text, table)))
      .map((q: Dict) => q.text.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/--[^\n]*/g, ' '));
    add('report', r.id, `${ctx.cockpit.codeOf(r.id)} ${ctx.cockpit.titleOf(r.id) || r.title || ''}`.trim(), columns.filter((c: any) => texts.some((t: any) => wordIn(t, c))));
  }
  for (const m of (ctx.models && ctx.models.all()) || []) {
    if (ctx.connectors.typeOf(m.source.conn) !== 'dixi') continue;
    let names: any[] = []; try { names = tablesOfModel(m); } catch { continue; }
    if (names.some(isTable)) add('model', m.id, m.name, columns.filter((c: string) => (m.columns || []).some((x: Dict) => (!x.hidden || (m.facts || []).some((f: Dict) => f.alias === x.t && f.map.some((p: Dict) => p.src === x.src))) && String(x.src || x.name).toLowerCase() === c.toLowerCase())));
  }
  return out;
}
const NOT_COLUMNS = new Set(('SUM COUNT AVG MIN MAX DISTINCT CASE WHEN THEN ELSE END AS AND OR NOT NULL IS IN DATE DATE_TRUNC TIMESTAMP DATETIME MONTH YEAR DAY WEEK QUARTER CAST COALESCE IF IFNULL NULLIF EXTRACT FROM INTERVAL STRING INT64 FLOAT64 NUMERIC '
  + 'ROUND ABS UPPER LOWER TRIM CONCAT COUNTIF SAFE_DIVIDE SAFE_CAST LEFT RIGHT SUBSTR SUBSTRING FORMAT_DATE STRFTIME TO_CHAR TRUE FALSE BETWEEN LIKE VARCHAR TEXT INTEGER DECIMAL DOUBLE OVER PARTITION BY ORDER').split(' '));
/** The name with its schema: a report may write «sales» where a model says «main.sales». */
const fullOf = (t: Dict) => (t.name.includes('.') ? t.name : t.full.length === 1 ? t.full[0] : t.name);
function content(user: User) {
  const d = collect(), canSee = (x: Dict) => ctx.cockpit.canEdit(user, x.id) && !(ctx.rls && ctx.rls.isOn(x.id) && ctx.rls.scopeFor(user, x.id));
  const ms = new Set<any>(ctx.models.visible(user));
  return { tables: [...d.tables.values()].map((t) => Object.assign({}, t, { reports: t.reports.filter(canSee), hidden: t.reports.filter((x: any) => !canSee(x)).length, models: t.models.filter((m: Dict) => ms.has(m.id)) }))
    .filter((t) => t.reports.length || t.models.length).map((t) => (ctx.dbt ? Object.assign(t, { full: undefined, dbt: ctx.dbt.noteFor(fullOf(t), t.conns, t.reports.concat(t.models).flatMap((x: Dict) => x.cols)) || undefined }) : t)).sort((a, b) => b.reports.length - a.reports.length || (a.name < b.name ? -1 : 1)), blind: d.blind.filter(canSee) };
}

// ── two versions of one package ─────────────────────────────────────────────────────────────────
async function folder(r: Dict, v: any) {
  const it = ctx.cockpit.versionList(r).items.find((x: Dict) => x.v === v); if (!it) return '';
  if (!it.missing) return it.dir;
  return (await ctx.cockpit.restorePkg(r.id, v)) ? ctx.cockpit.pkgDirFor(r.id, v) : '';
}
/** What version `v` changed against `to` (the version before it when not given). */
/** Compared with the version readers had when it was published (the figures shown next to it are from then), else with the one before it in the list. */
async function compareVersions(r: Dict, v: string, to: string) {
  const ds = ctx.cockpit.versionList(r).items.filter((x: Dict) => !x.builtin).map((x: Dict) => x.v), i = ds.indexOf(v), was = ((ctx.cockpit.approvals.itemOf(r.id, v) || {} as Dict).review || {} as Dict).against, target = to || (ds.includes(was) ? was : ds[i + 1]);
  if (i < 0) throw new Error('Version not found in this report.');
  if (!target) return { v, to: '', changes: [] as any[], first: true };
  const [a, b] = [await folder(r, target), await folder(r, v)];
  if (!a || !b) throw new Error('One of the two packages is no longer available.');
  return { v, to: target, changes: CR.diff(readWhole(r, a), readWhole(r, b)) };
}
/** The draft of a report against the version readers have: { a, b, changes }. */
function draftChanges(id: string) {
  const a = readWhole(ctx.REPORTS.find((x: Dict) => x.id === id)), b = readWhole(ctx.REPORTS.find((x: Dict) => x.id === `${id}-preview`));
  return { a, b, changes: CR.diff(a, b) };
}

// ── Publish: everything a person should read before saying yes ──────────────────────────────────
async function preparePublish(id: string) {
  const r = ctx.REPORTS.find((x: Dict) => x.id === `${id}-preview`), out: Dict = { joins: await beforePublish(id), checks: [] as any[], personal: [] as any[], metrics: [] as any[], described: true };
  if (!r) return out;
  const g = readPackage(r), period = ctx.cockpit.activePeriod(r.id), model = ctx.cockpit.modelOf(r.id, period) || null, v = viewOf(g, model), current = ctx.REPORTS.find((x: Dict) => x.id === id && !x.external && x.dir);
  out.described = v.described;
  out.sql = g.queries.some((q: Dict) => q.kind === 'sql' && q.connection);
  const addCheck = (kind: string, title: string, detail: string, queries?: any) => out.checks.push({ kind, title, detail: detail || '', queries: queries || [] });
  CK.state(r.id).issues.filter((i: Dict) => i.build).forEach((i: Dict) => addCheck(i.kind, i.title, i.detail, i.queries));
  const p = joinQueries(g.queries), tableNames = (k: any) => (p.tables.find((t) => t.key === k) || { short: k }).short;
  p.joins.filter((j) => j.keeps.length && j.drops.length).forEach((j) => addCheck('twoways', `${tableNames(j.to)} is joined in two ways`, `Rows of ${tableNames(j.from)} without a match are retained by query ${j.keeps.join(', ')} and excluded by query ${j.drops.join(', ')}. Totals may differ.`, j.keeps.concat(j.drops)));
  // Two detailed tables meeting in one query through a table both look up: each row of one is repeated for every row of the other.
  for (const q of g.queries) {
    const usedOften = new Map();
    p.joins.filter((j) => (j.state === 'ok' || j.state === 'unknown') && q.read && q.read.ok && q.read.joins.some((x: Dict) => [x.left, x.right].includes(j.one) && [x.left, x.right].includes(j.many)))
      .forEach((j) => usedOften.set(j.one, (usedOften.get(j.one) || []).concat(j.many)));
    usedOften.forEach((ms, o) => { if (ms.length > 1) addCheck('fan', `Multiple detail tables in query "${q.label}"`, `${ms.map(tableNames).join(' and ')} are joined to ${tableNames(o)}. Their rows may be counted more than once. Aggregate each table separately before joining.`, [q.label]); });
  }
  v.warnings.forEach((w) => addCheck('model', w.text, '', w.query ? [w.query] : []));
  const colsOf = (x: Dict, m: any) => new Set<any>(x.queries.flatMap((q: Dict) => { const t = filesIn(m)(q.label); return ((t && t.bo) || []).flatMap((b: Dict) => b.cot || []); }));
  let groupColSet = new Set<any>(), lastGroup = null;
  if (current) { try { lastGroup = readPackage(current); groupColSet = colsOf(lastGroup, ctx.cockpit.modelOf(id, ctx.cockpit.activePeriod(id)) || null); } catch { lastGroup = null; } }
  out.personal = [...colsOf(g, model)].filter((c) => PII.test(c) && !groupColSet.has(c));                   // asked once, when the column first appears
  const sets = ((model && model.tep) || []).flatMap((t: Dict) => (t.bo || []).map((b: Dict) => b.dong || 0)).reduce((a: any, b: any) => a + b, 0), mb = Math.round(((ctx.cockpit.listPeriods(r.id).find((x: Dict) => x.date === period) || {} as Dict).bytes || 0) / 1048576);
  if (mb > 25 || sets > 200000) addCheck('heavy', `Large page: ${sets.toLocaleString('en-US')} rows${mb > 1 ? `, ${mb} MB` : ''}`, 'The page may load slowly on mobile devices. Aggregate the data further in the SQL.');
  if (ctx.metrics && v.described) out.metrics = ctx.metrics.review(v).filter((x: Dict) => x.state !== 'ok');
  return out;
}

function describe(r: Dict, period: any, user: User) {
  const g = readPackage(r), p = joinQueries(g.queries), model = ctx.cockpit.modelOf(r.id, period) || null, filesOf = filesIn(model), v = viewOf(g, model), st = CK.state(r.id);
  const k = period && ctx.cockpit.periodInfo ? ctx.cockpit.periodInfo(r.id, period) : null;
  return { tables: p.tables.map((t) => Object.assign({}, t, { also: (collect().tables.get(t.key) || { reports: [] as any[] }).reports.filter((x: Dict) => x.id !== baseOf(r.id) && ctx.cockpit.canView(user, x.id)).length })),
    period: k ? k.text : '', model: { described: v.described, scope: v.scope, labels: v.labels, metrics: v.metrics, breakdowns: v.breakdowns, visuals: v.visuals, warnings: v.warnings },
    catalog: v.described && ctx.metrics ? ctx.metrics.review(v) : [],
    checks: st.key && st.key === period ? { issues: st.issues, accepted: st.accepted, mayAccept: ctx.cockpit.canOwn(user, baseOf(r.id)) } : { issues: [] as any[], accepted: [] as any[] }, joins: p.joins, defs: g.defs, readAt: (model && model.luc) || 0, checking: running.has(r.id),
    queries: g.queries.map((q: Dict) => {
      const t = filesOf(q.label), rows = t && (t.bo || []).filter((b: Dict) => b.ten === 'rows')[0];
      const typeName = ctx.connectors.typeNameOf ? ctx.connectors.typeNameOf(q.connection) : '';
      return { label: q.label, kind: q.kind, text: q.text, mode: q.mode, connection: q.connection, connectionType: q.type === 'dixi' ? 'Dixi tables' : typeName,
        tables: q.read && q.read.ok ? q.read.tables.map((x: Dict) => x.key) : [], grain: (q.read && q.read.grain) || null, skipped: (q.read && q.read.skipped) || 0,
        note: q.read && !q.read.ok ? q.read.note : '', keeps: q.read && q.read.ok ? q.read.filters.filter((f: Dict) => f.value).map((f: Dict) => f.text) : [], rows: rows ? rows.dong : null, columns: rows ? (rows.cot || []) : [], mb: t ? t.mb || 0 : 0,
        datasets: !rows && t ? (t.bo || []).map((b: Dict) => ({ name: b.ten, rows: b.dong, columns: b.cot || [] })) : [],
        seconds: model && model.giay && model.giay[q.label] !== undefined ? model.giay[q.label] : null };
    }) };
}

// ── asking the source ───────────────────────────────────────────────────────────────────────────
const running = new Map();    // report id → promise of the run in progress
async function ask(conn: any, sql: string) {
  if (!ctx.connectors.has(conn)) return { at: Date.now(), dup: [] as any[], err: `connection "${conn}" no longer exists` };
  try {
    const result = await ctx.runtime.run(conn, sql, 5);
    if (!result.ok) return { at: Date.now(), dup: [] as any[], err: String(result.error || 'no response from the source').slice(0, 300) };
    return { at: Date.now(), dup: ctx.runtime.firstValues(result).slice(0, 5).map((h: any[]) => h.slice(0, -1).map((v: any) => String(v).slice(0, 40)).join(' + ')) };
  } catch (e) { return { at: Date.now(), dup: [] as any[], err: String((e && e.message) || e).slice(0, 300) }; }
}
/** Ask about every join of a report that has no answer yet (or all of them, with force). One run per report at a time. */
function check(r: Dict, force: boolean) {
  if (running.has(r.id)) return running.get(r.id);
  const work = (async () => {
    const t0 = Date.now(); let n = 0;
    const askedDone = new Set<any>();
    const day = ctx.cockpit.activePeriod(r.id) || ctx.vnDate();       // the dates of the period people are looking at
    const lookUp = async (q: Dict, c: Dict) => {
      const conn = q.connection, k = sig(conn, c);
      if (askedDone.has(k) || (book[k] && !book[k].err && !force)) return book[k];
      askedDone.add(k); n++; book[k] = await ask(conn, E.fillPlaceholders(c.sql, q.vars(day))); return book[k];
    };
    for (const q of readPackage(r).queries) {
      if (!q.read || !q.read.ok || !ctx.connectors.isSql(q.connection)) continue;
      for (const j of q.read.joins) {
        if (!j.check) continue;
        const p = await lookUp(q, j.check.right);
        if (p && !p.err && p.dup.length) await lookUp(q, j.check.left);
      }
    }
    if (n) { saveBook(); ctx.note(r.id, `join keys: asked the source ${n} question(s) in ${Math.round((Date.now() - t0) / 1000)} s`); }
  })().catch((e) => { ctx.note(r.id, `join keys could not be checked: ${e.message}`); }).finally(() => running.delete(r.id));
  running.set(r.id, work);
  return work;
}
/** Right after a preview is built, so the answer is usually there before anyone presses Publish. */
function afterPreview(r: Dict) { if (r && r.preview) check(r, false); }
/** Joins a person must confirm before this preview is published: the key repeats on both sides. */
async function beforePublish(baseId: string) {
  const r = ctx.REPORTS.find((x: Dict) => x.id === `${baseId}-preview`);
  if (!r) return [];
  try {
    await Promise.race([check(r, false), new Promise<void>((ok) => setTimeout(ok, WAIT_PUBLISH_MS).unref())]);
    const p = joinQueries(readPackage(r).queries), tableNames = (k: any) => (p.tables.find((t) => t.key === k) || { short: k }).short;
    return p.joins.filter((j) => j.state === 'dup').map((j) => ({ one: tableNames(j.one), many: tableNames(j.many), key: j.oneCols.join(' + '), examples: j.examples.slice(0, 3) }));
  } catch (e) { ctx.note(r.id, `join keys: ${e.message}`); return []; }       // never stand between a person and Publish because reading failed
}

// ── routes ──────────────────────────────────────────────────────────────────────────────────────
function api(req: Req, res: Res, url: URL, user: User) {
  const p = url.pathname;
  const json = (code: number, o: any) => { res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); res.end(JSON.stringify(o)); return true; };
  if (req.method === 'GET' && p === '/_sources.client.js') {
    res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-cache' });
    res.end(fs.readFileSync(path.join(__dirname, 'sources.client.js')));
    return true;
  }
  if (p === '/_tables' && req.method === 'GET') {
    if (!ctx.metrics || !ctx.metrics.mayRead(user)) return json(403, { error: 'Edit access to at least one report is required to view this list.' });
    try { return json(200, content(user)); } catch (e) { return json(500, { error: e.message }); }
  }
  if (!['/_reportsources', '/_reportsources/check', '/_reportsources/publish', '/_reportsources/diff', '/_reportsources/accept', '/_reportsources/rows'].includes(p)) return false;
  /** The report, or an answer already sent. */
  const stateOf = (id: string | null) => {
    const r = ctx.REPORTS.find((x: Dict) => x.id === String(id || ''));
    if (!r || !ctx.cockpit.canView(user, baseOf(r.id))) { json(404, { error: 'No report with that code.' }); return null; }
    if (!ctx.cockpit.canEdit(user, baseOf(r.id))) { json(403, { error: 'You need edit access on this report.' }); return null; }
    if (r.external || !r.dir) { json(404, { error: 'This report is an uploaded HTML file and has no queries.' }); return null; }
    if (ctx.rls && ctx.rls.isOn(baseOf(r.id)) && ctx.rls.scopeFor(user, baseOf(r.id))) { json(403, { error: 'This report uses row-level security. Its sources are visible only to users with access to all data.' }); return null; }
    return r;
  };
  const ask = (r: Dict, period: string | null) => { try { json(200, describe(r, period || ctx.cockpit.activePeriod(r.id), user)); } catch (e) { json(500, { error: `The report package could not be read: ${e.message}` }); } };
  // The first rows of one dataset, read from the report file itself: what people see, not a new query.
  if (req.method === 'GET' && p === '/_reportsources/rows') {
    const r = stateOf(url.searchParams.get('id')); if (!r) return true;
    const period = url.searchParams.get('period') || ctx.cockpit.activePeriod(r.id) || '', want = String(url.searchParams.get('dataset') || ''), file = ctx.cockpit.resolvePath(r.id, period);
    if (!file || !fs.existsSync(file)) return json(404, { error: 'This period is not available.' });
    try {
      const sets = exportx.datasets(file).filter((x) => x.name === want);
      if (!sets.length) return json(404, { error: 'The report has no rows of this dataset.' });
      return json(200, { sets: sets.map((x) => ({ name: x.name, columns: x.columns, total: x.rows.length, rows: x.rows.slice(0, 20) })) });
    } catch (e) { return json(422, { error: e.message }); }
  }
  if (req.method === 'GET' && p === '/_reportsources') { const r = stateOf(url.searchParams.get('id')); if (r) ask(r, url.searchParams.get('period')); return true; }
  // The Publish dialog asks first: which joins need a second look?
  if (req.method === 'GET' && p === '/_reportsources/publish') {
    const id = baseOf(url.searchParams.get('id'));
    if (!stateOf(`${id}-preview`)) return true;
    preparePublish(id).then((x) => json(200, Object.assign(x, { mayOverride: ctx.isAdmin(user) }))).catch((e) => json(500, { error: e.message }));
    return true;
  }
  if (req.method === 'GET' && p === '/_reportsources/diff') {
    const r = stateOf(baseOf(url.searchParams.get('id'))); if (!r) return true;
    compareVersions(r, String(url.searchParams.get('v') || ''), String(url.searchParams.get('to') || '')).then((x) => json(200, Object.assign(x, { review: publishedAs(r.id, x.v) }))).catch((e) => json(422, { error: e.message }));
    return true;
  }
  if (req.method === 'POST' && p === '/_reportsources/accept') {
    ctx.runtime.readBody(req, 10000).then((b: Dict) => {
      const r = stateOf(b && b.id); if (!r) return;
      if (!ctx.cockpit.canOwn(user, baseOf(r.id))) { json(403, { error: 'Only the report owner can accept an issue.' }); return; }
      const problem = CK.accept(r.id, String(b.code || ''), b.reason, String(user.email || ''));
      if (problem) { json(422, { error: problem }); return; }
      ask(r, b.period);
    }).catch((e: Dict) => json(400, { error: String((e && e.message) || e) }));
    return true;
  }
  if (req.method === 'POST' && p === '/_reportsources/check') {
    ctx.runtime.readBody(req, 10000).then(async (b: Dict) => {
      const r = stateOf(b && b.id); if (!r) return;
      const email = String(user.email || '').toLowerCase(), problem = ctx.runtime.takeRun(email);
      if (problem) { json(429, { error: problem }); return; }
      try { await check(r, true); } finally { ctx.runtime.releaseRun(email); }
      ask(r, b.period);
    }).catch((e: Dict) => json(400, { error: String((e && e.message) || e) }));
    return true;
  }
  return false;
}

/** Differences after a refresh that nobody has looked at: the mark on the report's row (owners and editors) and Health. */
const openIssues = (id: string) => CK.open(id);

/** Who sent, approved and published a version, and the figures they had in front of them. */
function publishedAs(id: string, v: any) {
  const A = ctx.cockpit.approvals, x = (A.itemOf(id, v) || {} as Dict).review; if (!x) return null;
  return { sent: A.nameOf(x.sent), approved: x.approved ? A.nameOf(x.approved) : '', by: x.by ? A.nameOf(x.by) : '', at: x.at, level: x.level, numbers: x.numbers };
}

export = { init, api, usersOfColumns, afterPreview, beforePublish, preparePublish, draftChanges, reportView,
  /** The numbers of a package next to its SQL and to the catalog, before anything is built. */
  lookAt(files: any) { const v = viewOf(readFilesOf(files), null); return { described: v.described, warnings: v.warnings.map((w) => w.text), catalog: v.described && ctx.metrics ? ctx.metrics.review(v).filter((x: Dict) => x.state !== 'ok') : [] }; },
  // For the handbook (handbook.js): which tables an answer is about.
  tablesOfFiles: (files: any) => quietly(() => readFilesOf(files)),
  tablesOfReport: (id: string) => quietly(() => readPackage(ctx.REPORTS.find((x: Dict) => x.id === id))),
  tablesInUse: () => [...collect().tables.values()].map((t) => ({ name: fullOf(t), conns: t.conns })),
  tablesOfModel: (id: string) => { const m = ctx.models.all().find((x: Dict) => x.id === id); return m ? tablesOfModel(m).map((name) => ({ name, conn: m.source.conn })) : []; },
  describe, tablesFor: content, issues: openIssues, definitions, _joinQueries: joinQueries };
