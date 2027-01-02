// models.ts — Models: the one semantic layer of Dixi (the Explore design notes, «v4», A1).
//
// A MODEL is a table, or one SELECT, on a connection, described once: which columns are dimensions, measures, dates;
// their names people see; drill paths; hidden columns; approved calculated fields; who may build on it (Build); and
// row-level security. People explore MODELS — they never see the connection's other tables, never a hidden column,
// and never rows outside their scope. The connection's owners and admins still browse raw tables (explore.js).
//
// Every query goes through app/query/sql.js (no free SQL from people) and runs with the guards of explore.js:
// 60 s, 2 at a time and 30 a minute per person, 10-minute cache, one log line per query.
//
// Book: <DATA>/semantic-models.json  { items: [model] } («models.json» is the report data-model ledger of the cockpit, cockpit-core/records.js). A deleted model stays 30 days (restorable), then is erased.

import type { Values } from '../types/access.js';
import type { Dict, Req, Res, User } from '../types/core.js';
import fs = require('node:fs');
import path = require('node:path');
import ledger = require('../lib/ledger.js');
import crypto = require('node:crypto');
import Q = require('../query/sql.js');
import hide = require('../query/scopevalues.js');
import { same } from '../lib/samevalue.js';
import E = require('../query/engine.js');
import DETAIL = require('../query/detail.js');
import LOOK = require('../query/look.js');
import TZ = require('../lib/tz.js');
import liveDemo = require('../demo/livedemo.js');
import T = require('../query/timecalc.js');
import CO = require('../query/cohort.js');
import SP = require('../query/spots.js');
import X = require('../query/sqltext.js');
import runSql = require('../datasources/sqlrun.js');
import FX = require('../query/facts.js');
import MF = require('./modelfacts.js');
import { jsonTo, mail } from '../lib/http-util.js';

let ctx: any = null;            // { DATA, isAdmin, isGuest, connectors, explore (runtime), groups, inGroup, dbt }
let book = { items: [] as any[] };
const bookFile = () => path.join(ctx.DATA, 'semantic-models.json');
const MAX_MODELS = 300, MAX_COLS = 300, MAX_CALCS = 200, TRASH_DAYS = 30;
const PII = /(phone|mobile|email|e_mail|address|salary|wage|passport|id_card|idcard|national_id|cccd|cmnd|ssn|tax_?code|birth|dob|bank|account_no|iban|password|secret|token)/i;

function init(c: any) {
  ctx = c; loadBook();
  const cutoff = Date.now() - TRASH_DAYS * 86400e3, countBefore = book.items.length;
  book.items = book.items.filter((m) => !m.deletedAt || m.deletedAt > cutoff);
  if (book.items.length !== countBefore) try { saveBook(); } catch { /* the next start tries again; Health says why */ }
}
function loadBook() { book = ledger.load(bookFile()) || {}; if (!Array.isArray(book.items)) book.items = []; }
function saveBook() { ledger.save(bookFile(), JSON.stringify(book, null, 1), { mode: 0o600, undo: loadBook }); }
const find = (id: string | null) => book.items.find((m) => m.id === String(id || '') && !m.deletedAt);

// ── who may do what ─────────────────────────────────────────────────────────────────────────────
const isGuest = (u: any) => !u || !u.email || !!(ctx.isGuest && ctx.isGuest(u));
/** Create a model: people who may add connections (DIXI_CONNECTIONS_BY), on a connection they may use. */
function canCreate(user: User) { return !isGuest(user) && (ctx.isAdmin(user) || !!(ctx.connectors.canCreate && ctx.connectors.canCreate(user))); }
/** Change, share, delete: the owner and admins. */
function canManage(user: User, m: any) { return !!m && !isGuest(user) && (ctx.isAdmin(user) || mail(m.owner) === mail(user.email)); }
const matches = (g: Dict, e: string) => g.kieu === 'all' || (g.kieu === 'nguoi' && mail(g.id) === e) || (g.kieu === 'nhom' && ctx.inGroup && ctx.inGroup(g.id, e));
/** Build: explore the model, use it in a view or dashboard, ask AI about it. */
function build(user: User, m: any) {
  if (!m) return false;
  // Live demo: a guest (DIXI_GUEST_USER, the public page) explores the models an admin marked «guest», read-only.
  if (isGuest(user)) return !!(m.guest && user && user.email && ctx.isGuest && ctx.isGuest(user));
  if (canManage(user, m)) return true;
  const e = mail(user.email);
  return (m.build || []).some((g: any) => matches(g, e));
}
/** Row-level security: null = every row; [] = none; otherwise the values of the RLS column this person sees. */
function scopeOf(user: User, m: any): Values {
  if (!m.rls || !m.rls.column) return null;
  if (canManage(user, m)) return null;
  const e = mail(user.email), vals = new Set<string>();
  for (const g of m.rls.rules || []) {
    if (!matches(g, e)) continue;
    if (g.values.includes('*')) return null;
    g.values.forEach((v: any) => vals.add(same(v)));
  }
  // The table every report shares (scopes.js), when the model names its dimension.
  if (m.rls.shared && ctx.shared) for (const r of ctx.shared(m.rls.shared, e)) { if (r.value === '*') return null; vals.add(same(r.value)); }
  return [...vals].sort();
}

// ── checking a definition ───────────────────────────────────────────────────────────────────────
const WRITES = /\b(insert|update|delete|merge|drop|alter|create|truncate|grant|revoke|exec|execute|call|copy|put|commit|rollback|into)\b/i;
function lintSql(text: any, t: string) {
  if (String(text || '').length > 20000) throw new Error('The SQL exceeds the limit of 20,000 characters.');
  const bare = String(text || '').replace(/'(?:[^']|'')*'|"(?:[^"]|"")*"|--[^\n]*|\/\*[\s\S]*?\*\//g, ' ').trim().replace(/;\s*$/, '');
  if (!bare) throw new Error('Enter the SELECT statement that defines this model.');
  if (!/^(select|with)\b/i.test(bare)) throw new Error('Only a SELECT (or WITH … SELECT) can define a model.');
  if (t === 'sqlserver' && /^with\b/i.test(bare)) throw new Error('SQL Server does not support WITH in a subquery. Use a single SELECT, or create a view at the source.');
  const g = X.guard(text, t, WRITES) || X.unfinished(text, t); if (g) throw Object.assign(new Error(g.message), { at: g.at });       // the same, read like this engine reads it
  if (/;\s*\S/.test(bare)) throw new Error('Only one SQL statement is allowed.');
  const m = bare.match(WRITES);
  if (m) throw new Error(`"${m[1].toUpperCase()}" is not allowed. Models are read-only.`);
}
function cleanGrants(ds: any) {
  const groupIds = new Set<any>(((ctx.groups && ctx.groups()) || []).map((g: Dict) => g.id)), out: any[] = [], seen = new Set<any>();
  for (const g of (Array.isArray(ds) ? ds : []).slice(0, 300)) {
    const kind = ['nguoi', 'nhom', 'all'].includes(g && g.kieu) ? g.kieu : '';
    if (!kind) continue;
    const id = kind === 'all' ? '' : kind === 'nguoi' ? mail(g.id) : String(g.id || '').trim();
    if (kind === 'nguoi' && !/^[^\s@]+@[^\s@]+$/.test(id)) throw new Error(`Not an email address: ${String(g.id).slice(0, 60)}`);
    if (kind === 'nhom' && !groupIds.has(id)) throw new Error(`No such group: ${id.slice(0, 40)}`);
    if (seen.has(kind + ':' + id)) continue;
    seen.add(kind + ':' + id);
    out.push(Object.assign({ kieu: kind, id }, g.values !== undefined ? { values: g.values } : {}));
  }
  return out;
}
/** Columns of a source, as the source reports them (table: catalogue; SQL: a 50-row probe). */
async function discover(user: User, b: any) {
  const conn = String(b.conn || '');
  if (!ctx.connectors.canUse(user, conn)) throw new Error('This connection is not shared with you.');
  if (!ctx.connectors.isSql(conn)) throw new Error('Models support only SQL connections and Dixi tables.');
  const t = ctx.connectors.typeOf(conn), R = ctx.explore;
  if (b.kind === 'sql') {
    if (liveDemo.ON) throw new Error(liveDemo.MSG);              // anybody on the internet: no SQL of their own
    lintSql(b.sql, t);
    const sql = Q.limit(t, `SELECT * FROM (${X.body(b.sql, t)}) dixi_m`, 50);
    const result = await R.run(conn, sql, 50);
    if (!result.ok) throw new Error(result.error || 'No response from the source.');
    const rows = result.rows || [];
    if (!rows.length) throw new Error('The SELECT returned no rows. At least one row is required to detect the columns.');
    return typesOf(rows);
  }
  const cols = await R.checkTable(conn, String(b.schema || ''), String(b.table || ''), mail(user.email));
  return cols.map((c: Dict) => ({ name: c.name, type: c.type, time: c.type === 'date' && /time/i.test(String(c.source || '')) }));       // time: it carries hours
}
/** Columns of a SELECT, from what is in its rows. */
function typesOf(rows: any[]) {
  return Object.keys(rows[0]).map((name) => {
    const vs = rows.map((r: Dict) => r[name]).filter((v: string | null | undefined) => v !== null && v !== undefined && v !== '');
    const type = vs.length && vs.every((v: string) => typeof v === 'number' || (typeof v === 'string' && /^-?\d+(\.\d+)?$/.test(v) && !/^0\d/.test(v))) ? 'number'
      : vs.length && vs.every((v: any) => /^\d{4}-\d{2}(-\d{2})?([T ]|$)/.test(String(v))) ? 'date' : typeof vs[0] === 'boolean' ? 'boolean' : 'string';
    return { name, type, time: type === 'date' && vs.some((v: any) => /[T ]\d{2}:\d{2}/.test(String(v)) && !/[T ]00:00(:00(\.0+)?)?Z?$/.test(String(v))) };
  });
}
/** Minutes from UTC of the installation's clock; a zone with daylight saving has two. */
const utcMin = () => Math.round(TZ.off(Date.now()) / 60000);
const fixedClock = () => { const y = new Date().getUTCFullYear(); return TZ.off(Date.UTC(y, 0, 1)) === TZ.off(Date.UTC(y, 6, 1)); };
const guessName = (n: string) => String(n).replace(/[_\-.]+/g, ' ').replace(/\s+/g, ' ').trim().replace(/\b\w/g, (c) => c.toUpperCase()).replace(/\bId\b/g, 'ID').slice(0, 80);
/** Merge what the person set with what the source has: unknown columns are dropped, new ones get defaults. */
function mergeCols(source: any[], tableRows: any, existing: any) {
  const byName = new Map((Array.isArray(tableRows) ? tableRows : []).map((c) => [String(c && c.name), c]));
  const oldById = new Map<string, any>((existing || []).map((c: Dict) => [c.name, c]));
  const out = source.slice(0, MAX_COLS).map((s: Dict) => {
    const b = byName.get(s.name) || {}, old = oldById.get(s.name);
    const type = s.type === 'string' && b.type === 'date' ? 'date' : s.type;
    const role = b.role === 'measure' || b.role === 'dimension' ? b.role : (old ? old.role : type === 'number' && !/(^|_)(id|code|year|month|day|zip|postal|phone)$/i.test(s.name) ? 'measure' : 'dimension');
    const c: Dict = { name: s.name, srcType: s.type, label: String(b.label || (old && old.label) || s.label || guessName(s.name)).trim().slice(0, 80) || s.name, type, role,
      hidden: b.hidden !== undefined ? !!b.hidden : old ? !!old.hidden : !!s.hide || PII.test(s.src || s.name) || /^_/.test(s.src || s.name) };
    if (s.t) { c.t = s.t; c.src = s.src; }
    if (s.fact) { c.fact = true; if (s.lock) c.hidden = true; }                      // a matched column: the shared field stands for it
    if (type === 'date' && (s.time !== undefined ? s.time : old && old.time)) c.time = true;
    if (c.time && (b.utc !== undefined ? b.utc : old && old.utc)) {
      if (!fixedClock()) throw new Error(`"${c.label}": this installation is in a time zone with daylight saving, which one fixed shift cannot follow. Convert the time in the SELECT of the model.`);
      c.utc = true;
    }
    if (role === 'measure') c.agg = E.isFn(b.agg) ? b.agg : (old && old.agg) || (type === 'number' ? 'sum' : 'countd');
    const f = b.format !== undefined ? b.format : old && old.format;
    if (LOOK.FORMATS.includes(f)) c.format = f;
    LOOK.keep(c, b, old);                                     // own order and colours of its values
    const d = b.description !== undefined ? b.description : old && old.description;
    if (d) c.description = String(d).slice(0, 300);
    const dr = b.drill !== undefined ? b.drill : old && old.drill;
    if (dr) c.drill = String(dr);
    return c;
  });
  const labels = new Set<any>();
  for (const c of out) {
    if (c.drill && !out.some((x: Dict) => x.name === c.drill && x.role === 'dimension' && x.name !== c.name)) delete c.drill;
    if (c.hidden) continue;
    const k = c.label.toLowerCase();
    if (labels.has(k)) throw new Error(`Two visible fields have the label "${c.label}". Rename one of them.`);
    labels.add(k);
  }
  return out;
}
function checkCalcs(m: any, calcs: any, by: string) {
  const out: any[] = [], taken = new Set<any>((m.columns || []).filter((c: Dict) => !c.hidden).map((c: Dict) => c.label.toLowerCase()));
  for (const c of (Array.isArray(calcs) ? calcs : []).slice(0, MAX_CALCS)) {
    const name = String((c && c.name) || '').trim().slice(0, 80);
    if (!name) throw new Error('Each calculated field requires a name.');
    if (taken.has(name.toLowerCase())) throw new Error(`The name "${name}" is used more than once. Field names must be unique.`);
    taken.add(name.toLowerCase());
    // Groups and ranges: what was chosen is kept; the formula is always written from it.
    let def; if (c.def) { try { def = E.checkDef(c.def); } catch (e) { throw new Error(`Calculated field "${name}": ${e.message}`); } }
    out.push({ name, def, expr: def ? E.defExpr(def) : String(c.expr || '').slice(0, 20000), format: LOOK.FORMATS.includes(c.format) ? c.format : '',
      status: c.status === 'proposed' ? 'proposed' : 'approved', by: mail(c.by || by), at: c.at || Date.now(), description: c.description ? String(c.description).slice(0, 300) : undefined });
  }
  // Each one must parse against the model (approved ones see each other; a proposal sees the approved ones).
  const trial = Object.assign({}, m, { calcs: out });
  for (const c of out) {
    try { const ast = E.parse(c.expr, Q.resolver(c.status === 'approved' ? trial : Object.assign({}, trial, { calcs: out.filter((x) => x.status === 'approved') }), c.status === 'approved' ? [] : [c]), { rows: true });
      FX.checkCalc(m, ast); }
    catch (e) { throw new Error(`Calculated field "${c.name}": ${e.message}`); }
  }
  return out;
}

// ── public view of a model ──────────────────────────────────────────────────────────────────────
function isPublic(user: User, m: any, raw?: any) {
  const managed = canManage(user, m), scope = raw || managed ? null : scopeOf(user, m);
  // Groups and formulas may name values of the row-level-security column this person may not see. Views name a field, never its formula.
  // The same for the order and the colours of values: a limited person gets them with each answer, for its rows only (lookOf).
  const open = !scope && !(raw && m.rls && m.rls.column), seen = (c: any) => (scope ? hide.calc(c, { model: m, column: m.rls.column, scope }).calc : c);
  const o = { id: m.id, name: m.name, description: m.description || '', version: m.version, owner: isGuest(user) ? '' : m.owner, updated: m.updated, canManage: managed,
    dateFilter: m.dateFilter || '', allowExport: m.allowExport !== false, spots: m.spots !== false, rls: !!(m.rls && m.rls.column), guest: !!m.guest,
    fields: m.columns.filter((c: Dict) => !c.hidden).map((c: Dict) => Object.assign({ name: c.name, label: c.label, type: c.type, role: c.role, agg: c.agg, format: c.format, description: c.description, drill: c.drill, table: c.t || undefined, fact: c.fact, time: c.time }, LOOK.seen(c, open))),
    tables: [{ alias: '', label: FX.has(m) ? m.factLabel : m.name }].concat((m.joins || []).map((j: Dict) => ({ alias: j.alias, label: j.label })), (m.facts || []).map((f: Dict) => ({ alias: f.alias, label: f.label, fact: true }))),
    calcs: (m.calcs || []).filter((c: Dict) => c.status === 'approved' || managed || mail(c.by) === mail(user.email)).map(seen).map((c: Dict) => ({ name: c.name, expr: c.expr, def: c.def, format: c.format, status: c.status, by: c.by })) };
  if (managed) Object.assign(o, { source: m.source, columns: m.columns, build: m.build || [], rlsDef: m.rls || { column: '', rules: [] as any[] },
    joins: (m.joins || []).map((j: Dict) => ({ alias: j.alias, label: j.label, schema: j.schema, table: j.table, on: j.on, checked: j.checked })), facts: m.facts, factLabel: m.factLabel, warnings: FX.warnings(m) });
  return o;
}

/** An answer with the order and colours of the values in it, for somebody who did not get them with the model. */
function lookOf(user: User, m: any, dims: any, r: Dict) {
  if (canManage(user, m) || !scopeOf(user, m)) return r;
  const look = LOOK.present(m.columns, dims, r.rows);
  return Object.keys(look).length ? Object.assign({}, r, { look }) : r;
}
/** The highlight of a chart of the Builder that this person was not told (builder/dashboards.ts, forReader): it comes with the answer when
 *  the value stands in the rows they get, and not a word is said when it does not. */
function marked(user: User, m: any, b: Dict, r: Dict) {
  const n = b.highlight && ctx.highlight && Array.isArray((b.spec || {} as Dict).dims) ? b.spec.dims.length : 0, v = n ? ctx.highlight(user, b.highlight, m.id) : undefined;
  return v !== undefined && r.rows.some((x: any[]) => x.slice(0, n).some((y) => y !== null && String(y) === v)) ? Object.assign({}, r, { highlight: v }) : r;
}
/** One question to the source of a model (kind: a view, its rows, the values of a field) → { rows, truncated, sql, note?, cols? }. */
async function askSource({ t, k, conn }: Dict, m: any, spec: Dict, opts: Dict, kind?: string | undefined): Promise<Dict> {
  const R = ctx.explore, exec = async (c: any) => {
    const result = await R.run(conn, c.sql, c.max);
    if (!result.ok) throw new Error(result.error || 'No response from the source.');
    const rows = R.firstValues(result);
    return { rows: rows.slice(0, c.max), truncated: !!result.truncated || rows.length > c.max, sql: c.sql, cols: c.cols };
  };
  if (FX.has(m) && !spec.cohort) return FX.ask(t, k, m, spec, opts, kind, exec);
  return exec(kind === 'rows' ? Q.compileRows(t, k, m, spec, opts) : kind === 'values' ? Q.compileValues(t, k, m, spec.col, spec.level, Object.assign({ filters: spec.filters, calcs: spec.calcs }, opts)) : Q.compileView(t, k, m, spec, opts));
}

// ── running a view ──────────────────────────────────────────────────────────────────────────────
async function runView(user: User, m: any, spec: any, kind: string) {
  const R = ctx.explore, conn = m.source.conn;
  if (!ctx.connectors.has(conn)) throw new Error('The connection of this model no longer exists. Contact the model owner.');
  const t = ctx.connectors.typeOf(conn), k = ctx.connectors.configOf(conn), email = mail(user.email);
  // «This month», «Last 7 days»… follow the clock of the installation (tz.js), not UTC: at 03:00 on the 1st it is already the 1st.
  const day = TZ.day(Date.now()), opts = { scope: scopeOf(user, m), today: new Date(day + 'T00:00:00Z'), utcMin: utcMin() };
  spec = Object.assign({}, spec || {});
  // «Top N» filters: first ask the source for the N values, then filter on them.
  const fs0 = Array.isArray(spec.filters) ? spec.filters.slice(0, 40) : [];
  // In a cohort, a filter on the date chooses cohorts and not rows (query/cohort.ts): it is no part of «which N».
  const others = fs0.filter((f: Dict) => f.op !== 'top'), cols0 = spec.cohort && Q.modelCols(m), res0 = spec.cohort && Q.resolver(m, (Array.isArray(spec.calcs) ? spec.calcs : []).slice(0, 50));
  const otherFilters = spec.cohort ? CO.split({ cohort: spec.cohort, filters: others } as any, (n: any) => (Q.fieldOf(cols0, res0, n) || { name: String(n) }).name, m.dateFilter).rows : others;
  const tops: any[] = [];
  const said = new Set<any>();
  for (const f of fs0.filter((x: Dict) => x.op === 'top')) {
    const by = f.by && (f.by.calc || f.by.expr || f.by.col || f.by.fn) ? f.by : { fn: 'count' };
    const top = await askSource({ t, k, conn }, m, { dims: [{ col: f.col, level: f.level }], measures: [by], filters: otherFilters, calcs: spec.calcs, order: { m: 0, dir: f.dir === 'bottom' ? 'asc' : 'desc' },
      limit: Math.min(1000, Math.max(1, Number(f.n) || 10)) }, opts);
    if (top.note) said.add(top.note);
    // Several fact tables: a line without the measure (no rows there, or not shown to this person) is in no Top N.
    tops.push({ col: f.col, level: f.level, op: 'in', values: top.rows.filter((r: any) => !FX.has(m) || r[1] !== null).map((r: any[]) => f.level ? E.levelOf(r[0], f.level) : r[0]).filter((v: any) => v !== null && v !== undefined) });
  }
  spec.filters = others.concat(tops);
  if (kind === 'query' && !spec.cohort && T.has(spec)) return timeView(user, m, spec, opts, day, { t, k, conn }, said);
  const key = JSON.stringify(['model', m.id, m.version, kind, opts.scope, day, spec]);      // day: an answer kept over midnight is yesterday's
  const hit = spec.fresh ? null : R.fromCache(key);
  if (hit) return Object.assign({ cached: true }, hit);
  const t0 = Date.now(), a = await askSource({ t, k, conn }, m, spec, opts, kind), rows = a.rows;
  if (a.note) said.add(a.note);
  const out: Dict = { rows, truncated: a.truncated, sql: a.sql, ms: Date.now() - t0, note: [...said].join(' ') || undefined };
  if (kind === 'rows') out.cols = a.cols.map((x: Dict) => ({ name: x.name, label: x.label, type: x.type }));
  R.toCache(key, out);
  R.appendLog({ user: email, model: m.id, version: m.version, mode: kind, rows: rows.length, ms: out.ms, ok: true });
  return out;
}

// ── the rows of a detail table, while somebody draws it in Dashboard Builder ───────────────────────
/** The same SQL a report will ask with (query/detail.ts), limited to the rows of the person who draws. */
async function detailRows(user: User, whole: Dict, b: Dict): Promise<Dict> {
  const m = FX.mainOf(whole), conn = m.source.conn, d = DETAIL.clean(b.detail); if (!d) throw new Error('Select at least one column.');
  if (!ctx.connectors.has(conn)) throw new Error('The connection of this model no longer exists. Contact the model owner.');
  const t = ctx.connectors.typeOf(conn), today = TZ.day(Date.now()), vals = scopeOf(user, m), at = m.rls && m.columns.find((c: Dict) => c.name === m.rls.column);
  const x = DETAIL.fromModel(t, ctx.connectors.configOf(conn), m, d, (Array.isArray(b.extra) ? b.extra : []).map(String).slice(0, 20), utcMin());
  const def = Object.assign(x.def, at ? { rls: { rows: { col: at.name, type: at.type } } } : {});
  const q = DETAIL.compile(t, x.sql, def, { filters: b.filters, sort: b.sort }, { today, scope: vals && { rows: vals } });
  if (q.none) return b.count ? { n: 0 } : { rows: [], more: false, at: Date.now(), none: true };
  const key = JSON.stringify(['detail', m.id, m.version, today, b.count ? q.count : q.rows]), hit = b.fresh ? null : ctx.explore.fromCache(key); if (hit) return hit;
  const t0 = Date.now(), a = await ctx.explore.run(conn, b.count ? q.count : q.rows, b.count ? 1 : q.max + 1); if (!a.ok) throw new Error(a.error || 'The source could not answer.');
  // By name: a column called «2026» would come first among the values. By place where a source writes names its own way.
  const named = !b.count && a.rows.length && q.cols.every((c: Dict) => c.name in a.rows[0]);
  const rows = (a.rows || []).map((r: Dict) => (named ? q.cols.map((c: Dict) => r[c.name]) : Object.values<any>(r))), out = b.count ? { n: Number((rows[0] || [])[0]) || 0, at: Date.now() } : { rows: rows.slice(0, q.max), more: rows.length > q.max, at: Date.now() };
  ctx.explore.toCache(key, out); ctx.explore.appendLog({ user: mail(user.email), model: m.id, version: m.version, mode: b.count ? 'detail-count' : 'detail', rows: rows.length, ms: Date.now() - t0, ok: true });
  return out;
}

// ── Dixi's own questions (references.js) ──────────────────────────────────────────────────────────
/** One answer over EVERY row of a model, asked by Dixi and by nobody's account: the same tonight and next year, whoever leaves the
 *  company. Never kept, not counted for anybody. Only references.js calls it: no route and no MCP tool leads here, because the
 *  answer ignores row-level security. */
async function askAll(id: string, spec: any) {
  const m = find(id); if (!m) throw new Error('The model no longer exists.');
  const R = ctx.explore, conn = m.source.conn;
  if (!ctx.connectors.has(conn)) throw new Error(`The connection of the model "${m.name}" no longer exists.`);
  const today = new Date(TZ.day(Date.now()) + 'T00:00:00Z'), sig = calcSig(m), t0 = Date.now();
  const log = (x: Dict) => R.appendLog(Object.assign({ user: 'dixi', model: m.id, version: m.version, mode: 'reference', ms: Date.now() - t0 }, x));
  let a; try { a = await askSource({ t: ctx.connectors.typeOf(conn), k: ctx.connectors.configOf(conn), conn }, m, spec, { scope: null, today, utcMin: utcMin() }); }
  catch (e) { log({ ok: false, error: String(e.message || e).slice(0, 200) }); throw e; }
  log({ rows: 1, ok: true });
  return { row: a.rows[0] || [], sig };
}
/** What decides the numbers of a model: its source, joins, columns and approved formulas. Sharing it or describing it changes nothing. */
function calcSig(m: any) {
  const what = [m.source, (m.joins || []).map((j: Dict) => [j.alias, j.schema, j.table, j.on]), m.columns.filter((c: Dict) => !c.hidden).map((c: Dict) => [c.name, c.label, c.type, c.t, c.src, !!c.utc]),
    (m.calcs || []).filter((c: Dict) => c.status === 'approved').map((c: Dict) => [c.name, c.expr]), m.dateFilter || ''];
  if (FX.has(m)) what.push(m.facts.map((f: Dict) => [f.alias, f.source, f.map]), m.columns.filter((c: Dict) => c.fact).map((c: Dict) => c.name));
  return crypto.createHash('sha256').update(JSON.stringify(what)).digest('hex').slice(0, 16);
}
/** Does this person see every row of the model? Totals over every row are shown to nobody else. */
const seesAll = (user: User, id: string) => { const m = find(id); return !!m && build(user, m) && scopeOf(user, m) === null; };
/** Somebody saved, deleted or restored a model, or approved a field of it. */
function changed(m: any) { if (ctx.changed) try { ctx.changed(m.id); } catch (e) { console.log(`[models] after a change: ${e.message}`); } }

// ── Worth a look (query/spots.js) ─────────────────────────────────────────────────────────────────
// Kept for four hours per model version and scope, not per person: a hundred people who open the same model with the same
// rows cost the source five questions, not five hundred. A second reader waits for the first one's answer.
const SPOTS_MS = 4 * 3600000, spotted = new Map();
function spots(user: User, m: any, fresh: boolean) {
  const today = TZ.day(Date.now()), key = JSON.stringify([m.id, m.version, scopeOf(user, m), today]), hit = spotted.get(key);
  if (hit && Date.now() - hit.at < (fresh ? 60000 : SPOTS_MS)) return hit.val;
  if (spotted.size > 300) spotted.delete(spotted.keys().next().value);
  const val = SP.look({ model: FX.mainOf(m), today, ask: (spec: any) => runView(user, m, fresh ? Object.assign({ fresh: true }, spec) : spec, 'query') });
  spotted.set(key, { at: Date.now(), val });
  val.catch(() => spotted.delete(key));
  return val;
}

// ── Explain (v4, A4) ───────────────────────────────────────────────────────────────────────────
// «Why is this point different?» — one mark of a view compared with another along one dimension of the view (June vs
// May; West vs East), then the gap split by every other dimension of the model: which regions, stores, channels moved.
// Everything runs through runView: the asker's Build and row-level security, cache, log. A sum or a count is additive —
// the members' contributions add up to the whole gap; an average, a ratio or a distinct count is not, and is said so.
const EXPLAIN_DIMS = 8, EXPLAIN_MEMBERS = 8;
async function explain(user: User, m: any, b: Dict) {
  const sp = b.spec && typeof b.spec === 'object' ? b.spec : {};
  const asked = sp.measures && sp.measures[Number(b.measure) || 0], meas = asked && Object.assign({}, asked, { cmp: undefined, over: undefined });
  if (!meas) throw new Error('Select a measure to explain.');
  const by = b.by && b.by.col ? { col: String(b.by.col), level: b.by.level || undefined } : null;
  if (!by) throw new Error('Explain requires two points along a field in the view.');
  if (b.this === undefined || b.base === undefined) throw new Error('Specify the point to explain and the point to compare it with.');
  if (String(b.this) === String(b.base)) throw new Error('The two points must be different.');
  const cols = Q.modelCols(m), res = Q.resolver(m, (Array.isArray(sp.calcs) ? sp.calcs : []).slice(0, 50)), colOf = (n: string) => Q.fieldOf(cols, res, n);
  const byC = colOf(by.col); if (!byC) throw new Error(`No field "${String(by.col).slice(0, 60)}" in this model.`);
  const fixed = (Array.isArray(b.fixed) ? b.fixed : []).slice(0, 6).filter((f: Dict) => f && colOf(f.col))
    .map((f: Dict) => (f.value === null || f.value === undefined ? { col: f.col, level: f.level || undefined, op: 'isnull' } : { col: f.col, level: f.level || undefined, op: 'in', values: [f.value] }));
  const filters = (Array.isArray(sp.filters) ? sp.filters : []).concat(fixed, [Object.assign({}, by, { op: 'in', values: [b.this, b.base] })]);
  const base = { measures: [meas], filters, calcs: sp.calcs };
  // Two periods of a date, one of them not over yet: the same number of days of both, as everywhere else (query/timecalc.js).
  let sameDays = '';
  const until = FX.dated(m, sp.calcs, [meas], byC.name);                                  // a table with one value per month is compared by whole months
  if (by.level && E.LEVELS.includes(by.level) && byC.type === 'date' && until.tables.length) {
    base.filters = (Array.isArray(sp.filters) ? sp.filters : []).filter((f: Dict) => { const c = colOf(f.col); return !c || c.name !== byC.name || E.PARTS.includes(f.level); }).concat(filters.slice((sp.filters || []).length));
    const [now, then] = [b.this, b.base].map((v) => E.levelOf(v, by.level)), end = (d: any) => (by.level === 'day' ? d : E.shiftLevel(E.shiftLevel(d, by.level, 1), 'day', -1)), today = TZ.day(Date.now());
    if (until.unit !== 'day') {
      const open = [now, then].find((d) => d && d <= today && end(d) > today);
      if (open && !until.same) sameDays = ` ${E.levelLabel(open, by.level)} is not over. Whole periods are compared, not the same days, because a table of this measure has one value per ${until.unit}.`;
    } else if (now && then && [now, then].some((d) => end(d) >= E.shiftLevel(today, 'day', -7))) {
      const last: any[] = [];
      for (const { fact } of until.tables) last.push(E.isoDay(((await runView(user, m, { dims: [] as any[], measures: [{ col: byC.name, fn: 'max', fact }], calcs: sp.calcs, filters: [{ col: byC.name, op: 'span', from: E.shiftLevel(today, 'day', -400), to: E.shiftLevel(today, 'day', 1) }] }, 'query')).rows[0] || [])[0]));
      const asOf = last.filter(Boolean).sort()[0] || today, open = [now, then].find((d) => d <= asOf && end(d) > asOf);
      if (open) {
        const n = Math.round((Date.parse(asOf) - Date.parse(open)) / 86400000), upTo = (d: any) => [E.shiftLevel(d, 'day', n), end(d)].sort()[0], part = (d: any) => `([${byC.name}] >= DATE("${d}") AND [${byC.name}] <= DATE("${upTo(d)}"))`;
        base.calcs = (Array.isArray(sp.calcs) ? sp.calcs : []).concat([{ name: 'dixi same days', expr: `${part(now)} OR ${part(then)}` }]);
        base.filters = base.filters.concat([{ col: 'dixi same days', op: 'in', values: ['Yes'] }]);
        sameDays = ` The current period has data to ${asOf}: both sides count their first ${n + 1} day${n ? 's' : ''}.`;
      }
    }
  }
  const lv = (v: any) => (by.level ? E.levelOf(v, by.level) : v);
  const key = (v: any) => String(lv(v));
  const totals = await runView(user, m, Object.assign({}, base, { dims: [by] }), 'query');
  const val: Dict = { t: null, b: null };
  for (const r of totals.rows) { if (key(r[0]) === String(b.this)) val.t = r[1] === null ? null : Number(r[1]); if (key(r[0]) === String(b.base)) val.b = r[1] === null ? null : Number(r[1]); }
  const additive = !meas.calc && meas.expr === undefined && (meas.fn === 'sum' || meas.fn === 'count' || (!meas.fn && !!meas.col));
  const gap = (val.t || 0) - (val.b || 0);
  // Two groups of marks: the fields that tell them apart made the difference, they do not explain it.
  const skip = (Array.isArray(b.skip) ? b.skip : []).slice(0, 20).map((n: any) => { try { return colOf(n); } catch { return null; } }).filter((c) => !!c).map((c) => c!.name);
  const used = new Set([byC.name].concat(fixed.map((f: Dict) => colOf(f.col)!.name), skip));
  // The model's own calculated fields per row («Order size») can explain a change as well as a column can.
  const perRow = (m.calcs || []).filter((c: Dict) => c.status === 'approved').map((c: Dict) => { try { return colOf(c.name); } catch { return null; } }).filter((c: Dict) => c && c.row);
  const could = m.columns.concat(perRow).filter((c: Dict) => !c.hidden && c.role !== 'measure' && c.type !== 'date' && c.type !== 'number' && !used.has(c.name)), asks = (c: Dict) => FX.answers(m, Object.assign({}, base, { dims: [by, { col: c.name }] }), new Date(TZ.day(Date.now()) + 'T00:00:00Z'));
  const cand = could.filter(asks).slice(0, EXPLAIN_DIMS), lacking = could.filter((c: Dict) => !c.fact && !asks(c)).map((c: Dict) => c.label || c.name);
  const dims: any[] = [];
  for (const c of cand) {
    let r;
    try { r = await runView(user, m, Object.assign({}, base, { dims: [by, { col: c.name }], limit: 5000 }), 'query'); }
    catch (e) { dims.push({ field: c.name, label: c.label || c.name, error: String(e.message).slice(0, 200) }); continue; }
    const mem = new Map();
    for (const x of r.rows) {
      const k = x[1] === null || x[1] === undefined ? null : x[1], id = JSON.stringify(k);
      if (!mem.has(id)) mem.set(id, { value: k, this: null, base: null });
      const o = mem.get(id), v = x[2] === null || x[2] === undefined ? null : Number(x[2]);
      if (key(x[0]) === String(b.this)) o.this = v; else if (key(x[0]) === String(b.base)) o.base = v;
    }
    const list = [...mem.values()].map((o) => Object.assign(o, { diff: (o.this || 0) - (o.base || 0) }));
    const sign = gap < 0 ? -1 : 1, abs = list.reduce((s, o) => s + Math.abs(o.diff), 0);
    list.sort((x, y) => sign * (y.diff - x.diff));
    const top3 = list.slice(0, 3).reduce((s, o) => s + o.diff, 0);
    // How much of the gap the 3 members that moved most explain (additive), or how concentrated the moves are (not).
    const score = additive ? (gap ? Math.max(0, Math.min(1.5, top3 / gap)) : 0) : (abs ? Math.abs(top3) / abs : 0);
    dims.push({ field: c.name, label: c.label || c.name, members: list.length, score: Math.round(score * 1000) / 1000,
      top: list.slice(0, EXPLAIN_MEMBERS).map((o) => Object.assign(o, { share: additive && gap ? Math.round((o.diff / gap) * 1000) / 1000 : null })),
      truncated: !!r.truncated });
  }
  dims.sort((x, y) => (y.score || 0) - (x.score || 0));
  return { additive, this: { value: b.this, measure: val.t }, base: { value: b.base, measure: val.b }, gap, pct: val.b ? gap / Math.abs(val.b) : null,
    by: { col: byC.name, label: byC.label || byC.name, level: by.level || '' }, dims,
    note: (additive ? 'The changes by value add up to the total difference.' : 'This measure is not a sum (average, ratio or distinct count). The changes by value do not add up to the difference; they indicate where the change was largest.') + sameDays + (lacking.length ? ` Not checked, because a table of this measure does not have it: ${lacking.join(', ')}.` : '') };
}

/** A view with numbers of another time next to it (query/timecalc.js): several questions, one answer. The day the data ends is
 *  asked first: an unfinished period is compared with the same number of days, counted to there and not to today. */
async function timeView(user: User, m: Dict, spec: Dict, opts: Dict, day: string, { t, k, conn }: Dict, said: any) {
  const R = ctx.explore, cols = Q.modelCols(m), res = Q.resolver(m, (Array.isArray(spec.calcs) ? spec.calcs : []).slice(0, 50));
  const nameOf = (x: Dict) => { const c = Q.fieldOf(cols, res, x.col); return c ? Object.assign({}, x, { col: c.name }) : x; };          // one name per field, whatever the request calls it
  spec = Object.assign({}, spec, { dims: (spec.dims || []).map(nameOf), filters: (spec.filters || []).map(nameOf) });
  const key = JSON.stringify(['time', m.id, m.version, opts.scope, day, spec]), hit = spec.fresh ? null : R.fromCache(key);
  if (hit) return Object.assign({ cached: true }, hit);
  const env = { asOf: day, today: opts.today, main: m.dateFilter || undefined, ast: (x: any) => Q.measureAst(m, spec.calcs, x), isDate: (n: any) => { const c = Q.fieldOf(cols, res, n); return !!c && c.type === 'date'; } };
  const t0 = Date.now(), sqls: any[] = [], notes = new Set<any>(said);
  const ask = async (s: Dict) => { const a = await askSource({ t, k, conn }, m, s, opts, 'query'); sqls.push(a.sql); if (a.note) notes.add(a.note); return a; };
  if (FX.has(m) && spec.measures.some((x: Dict) => x.over && x.fact)) throw new Error('A running total or moving average is not available for the number of rows of a further table. Count one of its fields instead.');
  const { col } = T.plan(spec as any, env), win = T.windowOf(spec.filters.filter((f: Dict) => f.col === col), opts.today), cmp = spec.measures.filter((x: Dict) => x && x.cmp);
  // A table with one value per month has no «same days»: its current month is compared whole. Next to figures by day, only periods that are over are.
  const D = FX.dated(m, spec.calcs, cmp.length ? cmp : spec.measures.filter((x: any) => T.has({ measures: [x] })), col), end = (d: string, l: string) => E.shiftLevel(E.shiftLevel(E.levelOf(d, l), l, 1), 'day', -1);
  const slow = cmp.length > 0 && D.unit !== 'day', full = (d: any) => (slow && !D.same && end(d, D.unit) !== d ? E.shiftLevel(E.levelOf(d, D.unit), 'day', -1) : d), hi = win.hi && slow ? end(win.hi, D.unit) : win.hi;
  if (slow) Object.assign(env, { unit: D.unit, whole: !D.same, asOf: D.same ? end(day, D.unit) : full(day) });
  if (!hi || hi >= E.shiftLevel(day, 'day', -7)) {            // a period that ended long ago is complete: no need to ask
    const other = m.dateFilter && m.dateFilter !== col ? spec.filters.filter((f: Dict) => f.col === m.dateFilter) : [];
    const last: any[] = [];                                                   // several tables: as far as the slowest of the compared ones
    for (const { fact, level } of D.tables.filter((x: Dict) => slow || x.level === 'day')) {
      const byDay = level === 'day', from = m.dateFilter === col ? E.shiftLevel(day, 'day', -62) : undefined;             // a target may be there for months to come, and the view shows them
      const r = await ask({ dims: [] as any[], measures: [{ col, fn: 'max', fact }], calcs: spec.calcs, filters: other.concat([{ col, op: 'span', from: from && !byDay ? E.levelOf(from, 'year') : from, to: byDay ? E.shiftLevel(day, 'day', 1) : hi ? E.shiftLevel(hi, 'day', 1) : undefined }]) });
      const d = E.isoDay((r.rows[0] || [])[0]); if (d) last.push(full(end(d, level)));
    }
    env.asOf = last.sort()[0] || env.asOf;
  }
  const p = T.plan(spec as any, env), sets: any[] = [];
  for (const s of p.asks) sets.push(await ask(FX.compared(m, s, p.asks[0], spec.measures)));
  const a = p.finish(sets.map((x) => x.rows)), out = { rows: a.rows, truncated: sets.some((x) => x.truncated), sql: sqls.join(';\n\n'), ms: Date.now() - t0, note: [a.note, ...notes].filter(Boolean).join(' ') || undefined, asOf: env.asOf };
  R.toCache(key, out);
  R.appendLog({ user: mail(user.email), model: m.id, mode: 'query', rows: out.rows.length, ms: out.ms, ok: true });
  return out;
}

// ── for AI through MCP (v4, A4): models, a view, an explanation — same rules as the canvas ──────────────────────
function findByName(user: User, k: any) {
  const s = String(k || '').trim().toLowerCase();
  const m = book.items.find((x) => !x.deletedAt && (x.id === String(k || '') || String(x.name).toLowerCase() === s));
  if (!m || !build(user, m)) { const e = new Error(`No model «${String(k || '').slice(0, 60)}» shared with this person (Build). Call list_models.`); e.tool = true; throw e; }
  return m;
}
async function withRun(user: User, fn: any) {
  const email = mail(user.email), refused = ctx.explore.takeRun(email);
  if (refused) { const e = new Error(refused); e.tool = true; throw e; }
  try { return await fn(); } catch (e) { if (!e.tool) { e.tool = true; } throw e; } finally { ctx.explore.releaseRun(email); }
}
const mcp = {
  list(user: User) {
    return { models: book.items.filter((m) => !m.deletedAt && build(user, m)).map((m) => {
      const p = isPublic(user, m);
      return { id: m.id, name: m.name, description: m.description || '', owner: m.owner, rowLevelSecurity: p.rls,
        requiredDateFilter: m.dateFilter ? (m.columns.find((c: Dict) => c.name === m.dateFilter) || {} as Dict).label || m.dateFilter : null,
        fact_tables: FX.has(m) ? { how: 'Each measure is totalled in its own table and joined on the fields of "dims". Split and filter only by fields that every used table has in split_by; date_level is the smallest level of that table. An empty value means that the table has no rows there.', tables: FX.describe(m) } : undefined,
        fields: p.fields.map((f: Dict) => ({ name: f.name, label: f.label, type: f.type, role: f.role, agg: f.agg, format: f.format, drill_to: f.drill || undefined, description: f.description || undefined })),
        // Worked out per row: used like a field, { "col": name }. Aggregated: a measure, { "calc": name }.
        calculated_fields: p.calcs.filter((c: Dict) => c.status === 'approved').map((c: Dict) => { const f = Q.fieldOf(Q.modelCols(m), Q.resolver(m, []), c.name);
          return { name: c.name, formula: c.expr, format: c.format, use_as: f ? 'col' : 'calc', type: f ? f.type : 'number' }; }) };
    }) };
  },
  async query(user: User, a: Dict, link: any) {
    const m = findByName(user, a.model);
    const spec = Object.assign({}, a.spec || {}, { limit: Math.min(500, Math.max(1, Number((a.spec || {} as Dict).limit) || 500)) });
    return withRun(user, async () => {
      const r = await runView(user, m, spec, 'query');
      const cols = (spec.dims || []).map((d: Dict) => { const c = Q.modelCols(m).get(String(d.col).toLowerCase()); return (c ? c.label || c.name : d.col) + (d.level ? ` (${d.level})` : ''); })
        .concat((spec.measures || []).map((x: Dict) => (x.calc ? x.calc : x.expr ? x.expr : x.col ? `${(x.fn || 'sum').toUpperCase()}(${(Q.modelCols(m).get(String(x.col).toLowerCase()) || {} as Dict).label || x.col})` : 'Number of rows') + (T.label(x) ? ` · ${T.label(x)}` : '')));
      return { model: m.name, columns: cols, rows: r.rows.slice(0, 500), truncated: r.truncated || r.rows.length > 500, sql_ms: r.ms, compared: FX.has(m) ? undefined : r.note, note: FX.has(m) ? r.note : undefined, row_level_security: !!scopeOf(user, m),
        explore_link: link ? link(m, isPublic(user, m), spec) : undefined };
    });
  },
  async explain(user: User, a: Dict) {
    const m = findByName(user, a.model);
    return withRun(user, () => explain(user, m, { spec: { measures: [a.measure], filters: a.filters || [], calcs: a.calcs }, measure: 0, by: a.by, this: a.this, base: a.base, fixed: a.fixed }));
  },
};

// ── API ─────────────────────────────────────────────────────────────────────────────────────────
const GUEST_OK = new Set(['list', 'get', 'query', 'rows', 'detail', 'values', 'explain', 'spots']);
const GUEST_MSG = 'Live demo: read-only. This feature is available in your own installation of Dixi.';
const guestOn = () => !!String(process.env.DIXI_GUEST_USER || '').trim();
const STATIC_FILES: Dict = { 'engine.js': ['query', 'engine.js'], 'cohort.js': ['query', 'cohort.js'], 'cohortchart.js': ['viz', 'retention.js'], 'timeline.js': ['viz', 'timeline.js'], 'filters.js': ['viz', 'filters.js'], 'detail.js': ['viz', 'detail.js'], 'look.js': ['query', 'look.js'], 'values.js': ['explore', 'models-values.client.js'], 'ask.js': ['query', 'ask.js'], 'viz.js': ['viz', 'viz.js'], 'style.js': ['viz', 'style.js'], 'marks.js': ['viz', 'marks.js'], 'steps.js': ['viz', 'steps.js'], 'trend.js': ['viz', 'trend.js'], 'forecast.js': ['viz', 'forecast.js'], 'png.js': ['viz', 'png.js'], 'view.js': ['viz', 'view.js'], 'params.js': ['viz', 'params.js'], 'paramdialog.js': ['explore', 'explore-params.client.js'], 'board.js': ['viz', 'board.js'], 'grain.js': ['query', 'grain.js'], 'time.js': ['query', 'timecalc.js'], 'sqltext.js': ['query', 'sqltext.js'], 'sql-editor.js': ['datasources', 'sql-editor.client.js'], 'analyses.js': ['explore', 'explore-analyses.client.js'], 'select.js': ['viz', 'select.js'], 'pick.js': ['explore', 'explore-select.client.js'], 'spots.js': ['explore', 'explore-spots.client.js'], 'calc.js': ['explore', 'explore-calc.client.js'], 'groups.js': ['explore', 'explore-groups.client.js'], 'facts.js': ['explore', 'models-facts.client.js'], 'canvas.js': ['explore', 'explore-canvas.client.js'], 'manage.js': ['explore', 'models.client.js'] };
function api(req: Req, res: Res, url: URL, user: User) {
  const p = url.pathname;
  if (!p.startsWith('/_models/')) return false;
  const json = jsonTo(res);
  const taken = p.slice(9);
  if (req.method === 'GET' && STATIC_FILES[taken]) {
    res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-cache' });
    res.end(fs.readFileSync(path.join(__dirname, '..', ...STATIC_FILES[taken])));
    return true;
  }
  // A guest of the live demo may read and query the demo models; everything that writes stays closed (server-side).
  if (isGuest(user) && !(user && user.email && ctx.isGuest && ctx.isGuest(user) && GUEST_OK.has(taken))) {
    json(403, { error: ctx.isGuest && ctx.isGuest(user) ? GUEST_MSG : 'Sign in to use models.' }); return true;
  }
  const email = mail(user.email);
  if (req.method === 'GET' && taken === 'list') {
    const ds = book.items.filter((m) => !m.deletedAt && build(user, m)).map((m) => {
      const o: Dict = { id: m.id, name: m.name, description: m.description || '', owner: isGuest(user) ? '' : m.owner, updated: m.updated, version: m.version, canManage: canManage(user, m),
        fields: m.columns.filter((c: Dict) => !c.hidden).length, rls: !!(m.rls && m.rls.column), guest: !!m.guest };
      if (o.canManage) { o.conn = m.source.conn; o.connName = ((ctx.connectors.listFor(user) || []).find((s: Dict) => s.id === m.source.conn) || {} as Dict).name || m.source.conn;
        o.proposals = (m.calcs || []).filter((c: Dict) => c.status === 'proposed').length; }
      return o;
    });
    const expiredOnes = book.items.filter((m) => m.deletedAt && canManage(user, m)).map((m) => ({ id: m.id, name: m.name, deletedAt: m.deletedAt }));
    json(200, { models: ds, deleted: expiredOnes, canCreate: canCreate(user), guest: isGuest(user), guestOn: guestOn() && ctx.isAdmin(user), sources: canCreate(user) ? ctx.connectors.listFor(user).filter((s: Dict) => ctx.connectors.isSql(s.id)) : [],
      scopeDims: canCreate(user) && ctx.scopeDims ? ctx.scopeDims() : [],
      groups: canCreate(user) || ds.some((m) => m.canManage) ? ((ctx.groups && ctx.groups()) || []).map((g: Dict) => ({ id: g.id, name: g.ten || g.name || g.id })) : [] });
    return true;
  }
  if (req.method === 'GET' && taken === 'get') {
    const m = find(url.searchParams.get('id'));
    if (!m || !build(user, m)) { json(404, { error: 'Model not found or not shared with you.' }); return true; }
    json(200, { model: isPublic(user, m) });
    return true;
  }
  if (req.method !== 'POST') { json(405, { error: 'Method not allowed.' }); return true; }
  if (!/^application\/json/i.test(req.headers['content-type'] || '')) { json(415, { error: 'JSON only.' }); return true; }
  ctx.explore.readBody(req, 300000).then(async (b: Dict) => {
    if (!b) return json(400, { error: 'Invalid JSON.' });
    try {
      if (taken === 'discover' || taken === 'run') {
        if (!canCreate(user)) return json(403, { error: 'You do not have permission to create models.' });
        const refused = ctx.explore.takeRun(email); if (refused) return json(429, { error: refused });
        try {
          if (taken === 'run') return json(200, await runSql(Object.assign({ lint: lintSql, typesOf }, ctx), user, b));
          const columns = await discover(user, b);
          return json(200, ctx.dbt && b.kind !== 'sql' ? ctx.dbt.describe(String(b.conn), String(b.schema || ''), String(b.table || ''), columns) : { columns });
        } finally { ctx.explore.releaseRun(email); }
      }
      if (taken === 'save') return json(200, { model: isPublic(user, await saveModel(user, b.model || {})) });
      if (taken === 'check-facts') return json(200, await saveModel(user, Object.assign({ name: 'New model' }, b.model || {}), true));       // what saving would find, without saving
      if (taken === 'delete' || taken === 'restore') {
        const m = book.items.find((x) => x.id === String(b.id || ''));
        if (!m || !canManage(user, m)) return json(404, { error: 'Model not found.' });
        if (taken === 'delete') m.deletedAt = Date.now(); else delete m.deletedAt;
        m.updated = Date.now(); saveBook(); changed(m);
        return json(200, { ok: true });
      }
      const m = find(b.id);
      if (!m || !build(user, m)) return json(404, { error: 'Model not found or not shared with you.' });
      if (taken === 'propose') {
        const name = String(b.name || '').trim();
        const calcs = (m.calcs || []).filter((c: Dict) => c.name.toLowerCase() !== name.toLowerCase() || c.status === 'approved');
        if ((m.calcs || []).some((c: Dict) => c.status === 'approved' && c.name.toLowerCase() === name.toLowerCase())) return json(422, { error: `The model already has a field "${name}".` });
        m.calcs = checkCalcs(m, calcs.concat([{ name, expr: b.expr, def: b.def, format: b.format, status: canManage(user, m) ? 'approved' : 'proposed', by: email, description: b.description }]), email);
        m.version = (m.version || 0) + 1; m.updated = Date.now(); saveBook(); changed(m);
        return json(200, { model: isPublic(user, m), status: canManage(user, m) ? 'approved' : 'proposed' });
      }
      if (taken === 'review') {
        if (!canManage(user, m)) return json(403, { error: 'Only the model owner or an admin can review proposals.' });
        const c = (m.calcs || []).find((x: Dict) => x.name === String(b.name || '') && x.status === 'proposed');
        if (!c) return json(404, { error: 'Proposal not found.' });
        if (b.action === 'approve') { c.status = 'approved'; c.reviewedBy = email; c.at = Date.now(); m.calcs = checkCalcs(m, m.calcs, email); }
        else m.calcs = m.calcs.filter((x: any) => x !== c);
        m.version = (m.version || 0) + 1; m.updated = Date.now(); saveBook(); changed(m);
        return json(200, { model: isPublic(user, m) });
      }
      if (taken === 'explain') {
        const refused = ctx.explore.takeRun(email);
        if (refused) return json(429, { error: refused });
        try { return json(200, await explain(user, m, b)); } finally { ctx.explore.releaseRun(email); }
      }
      if (taken === 'spots') {
        if (m.spots === false) return json(200, { spots: [] as any[], none: 'off' });
        const refused = ctx.explore.takeRun(email);
        if (refused) return json(429, { error: refused });
        try { return json(200, await spots(user, m, !!b.fresh)); } finally { ctx.explore.releaseRun(email); }
      }
      if (!['query', 'rows', 'detail', 'values'].includes(taken)) return json(404, { error: 'not found' });
      if (['rows', 'detail'].includes(taken) && m.allowExport === false && !canManage(user, m)) return json(403, { error: 'The model owner does not allow access to individual rows.' });
      const refused = ctx.explore.takeRun(email);
      if (refused) return json(429, { error: refused });
      try {
        if (taken === 'detail') return json(200, await detailRows(user, m, b));
        const r = marked(user, m, b, await runView(user, m, taken === 'values' ? Object.assign({}, b.spec, { col: b.col, level: b.level }) : b.spec, taken));
        return json(200, taken === 'rows' ? r : lookOf(user, m, taken === 'values' ? [{ col: b.col, level: b.level }] : (b.spec || {} as Dict).dims, r));
      }
      finally { ctx.explore.releaseRun(email); }
    } catch (e) {
      ctx.explore.appendLog({ user: email, model: String(b.id || (b.model && b.model.id) || ''), mode: taken, ok: false, error: String(e.message || e).slice(0, 200) });
      return json(422, { error: String(e.message || e).slice(0, 600), at: e.at });
    }
  }).catch((e: Dict) => json(500, { error: String((e && e.message) || e) }));
  return true;
}

// ── dimension tables ────────────────────────────────────────────────────────────────────────────
const MAX_JOINS = 8;
const aliasOf = (t: any) => (String(t).toLowerCase().replace(/^(dim|d|tbl|vw|v)_+/, '').replace(/[^a-z0-9_]+/g, '_').replace(/^_+|_+$/g, '').replace(/^(\d)/, 't$1').slice(0, 24)) || 'dim';
const sameType = (a: string, b: string) => (a === 'date' || b === 'date' ? a === b : a === b || (a !== 'boolean' && b !== 'boolean' && (a === 'number') === (b === 'number')));
/**
 * Check the dimension tables of a model and read their columns.
 *   ds = [{ alias?, label?, schema, table, on: [{ fact, dim }] }] (from the request; the old model's when not sent)
 * Each one: a table of the same connection, 1–3 key pairs whose columns exist and have the same type, and a key that is
 * unique in the dimension table (asked at the source) — a repeated key would count fact rows twice without anyone seeing.
 * → [{ alias, label, schema, table, on, checked, cols: [{ name: alias__col, type, t, src, label, hide }] }]
 */
async function checkJoins(user: User, source: any, factCols: Dict, ds: any[], existing: any) {
  ds = Array.isArray(ds) ? ds : [];
  if (!ds.length) return [];
  if (ds.length > MAX_JOINS) throw new Error(`A model can have at most ${MAX_JOINS} dimension tables.`);
  const conn = source.conn, t = ctx.connectors.typeOf(conn), k = ctx.connectors.configOf(conn), R = ctx.explore, email = mail(user.email);
  if (t === 'dixi' && !ds.every((j: Dict) => j && j.table)) throw new Error('Select a source table for each dimension table.');
  const factBy = new Map<string, any>(factCols.map((c: Dict) => [c.name, c])), seen = new Set(['f']), out: any[] = [];
  for (const j0 of ds) {
    const schema = String((j0 && j0.schema) || (source.kind === 'table' ? source.schema : '') || ''), table = String((j0 && j0.table) || '');   // same schema as the fact table unless said
    if (!table) throw new Error('Select a source table for each dimension table.');
    if (source.kind === 'table' && schema === source.schema && table === source.table) throw new Error(`"${table}" is the fact table itself. Select another table.`);
    let alias = aliasOf((j0 && j0.alias) || table);
    if (!/^[a-z][a-z0-9_]{0,23}$/.test(alias)) alias = 'dim';
    const base = alias; let n = 2;
    while (seen.has(alias)) alias = (base.slice(0, 21) + '_' + n++);
    seen.add(alias);
    const label = String((j0 && j0.label) || guessName(table.replace(/^(dim|d|tbl|vw|v)_+/i, ''))).trim().slice(0, 60) || table;
    const old = existing && (existing.joins || []).find((x: Dict) => x.schema === schema && x.table === table && x.alias === alias);
    // Columns: read again when the table is new to the model; otherwise the ones already known.
    let dcols;
    if (old) dcols = existing.columns.filter((c: Dict) => c.t === alias).map((c: Dict) => ({ name: c.src, type: c.srcType || c.type, time: c.time }));
    if (!dcols || !dcols.length) {
      const refused = R.takeRun(email); if (refused) throw new Error(refused);
      try { dcols = await discover(user, { conn, kind: 'table', schema, table }); } finally { R.releaseRun(email); }
    }
    const dBy = new Map<string, any>(dcols.map((c: Dict) => [c.name, c]));
    const on = (Array.isArray(j0.on) ? j0.on : []).slice(0, 3).map((p: Dict) => ({ fact: String((p && p.fact) || ''), dim: String((p && p.dim) || '') })).filter((p: Dict) => p.fact || p.dim);
    if (!on.length) throw new Error(`"${label}": select a key column in the fact table and the matching column in "${table}".`);
    for (const p of on) {
      const a = factBy.get(p.fact), d = dBy.get(p.dim);
      if (!a) throw new Error(`"${label}": the fact table has no column "${p.fact.slice(0, 60)}".`);
      if (!d) throw new Error(`"${label}": "${table}" has no column "${p.dim.slice(0, 60)}".`);
      if (!sameType(a.type, d.type)) throw new Error(`"${label}": "${p.fact}" (${a.type}) and "${p.dim}" (${d.type}) have different types. Define the model with a SELECT that converts one of them.`);
    }
    // The key must be unique in the dimension table; asked again when the table or its key changed.
    const sig = JSON.stringify(on);
    let checked = old && old.checked && old.checked.keys === sig ? old.checked : null;
    if (!checked) {
      const tbl = Q.tableRef(t, k, schema, table), ks = on.map((p: Dict) => Q.qId(t, p.dim)).join(', ');
      const sql = Q.limit(t, `SELECT ${ks}, COUNT(*) AS n FROM ${tbl} GROUP BY ${ks} HAVING COUNT(*) > 1`, 5);
      const refused = R.takeRun(email); if (refused) throw new Error(refused);
      let result;
      try { result = await R.run(conn, sql, 5); } finally { R.releaseRun(email); }
      if (!result.ok) throw new Error(`"${label}": the key could not be verified: ${String(result.error || 'no response from the source').slice(0, 300)}`);
      const dup = R.firstValues(result);
      if (dup.length) throw new Error(`"${label}": the key ${on.map((p: Dict) => p.dim).join(' + ')} is not unique in "${table}" (e.g. ${dup.slice(0, 3).map((r: any[]) => r.slice(0, on.length).map((v: any) => String(v).slice(0, 40)).join(' + ') + ' ×' + r[on.length]).join(', ')}). `
        + 'Fact rows would be counted more than once. Select a unique key, or define the model with a SELECT.');
      checked = { at: Date.now(), keys: sig };
    }
    const keyCols = new Set<any>(on.map((p: Dict) => p.dim));
    out.push({ alias, label, schema, table, on, checked,
      cols: dcols.slice(0, MAX_COLS).map((c: Dict) => ({ name: alias + '__' + c.name, type: c.type, time: c.time, t: alias, src: c.name, label: (label + ' · ' + guessName(c.name)).slice(0, 80), hide: keyCols.has(c.name) })) });
  }
  return out;
}

/** The further fact tables of a model (modelfacts.js): their columns, and what the source says about the matches. */
async function readFacts(user: User, source: any, cols: any, joins: any[], b: Dict, existing: any): Promise<Dict> {
  const list = Array.isArray(b.facts) ? b.facts : b.facts === undefined && existing && existing.facts || [];
  if (!list.length) return { facts: [] as any[], cols: [] as any[] };
  const R = ctx.explore, conn = source.conn, email = mail(user.email), t = ctx.connectors.typeOf(conn);
  const factLabel = String(b.factLabel || (existing && existing.factLabel) || (source.kind === 'table' ? guessName(source.table.replace(/^(fact|fct|f)_+/i, '')) : b.name) || 'Main table').trim().slice(0, 60);
  if (list.some((f: Dict) => String((f && f.label) || '').trim().toLowerCase() === factLabel.toLowerCase())) throw new Error(`Two tables are named "${factLabel}". Rename one of them.`);
  const refused = R.takeRun(email); if (refused) throw new Error(refused);
  const r = await MF.check({ t, k: ctx.connectors.configOf(conn), main: source, joins, existing: existing && JSON.stringify(existing.source) === JSON.stringify(source) ? existing : null, taken: joins.map((j: Dict) => j.alias), dateFilter: String(b.dateFilter || ''), today: new Date(TZ.day(Date.now()) + 'T00:00:00Z'),
    columns: mergeCols(cols, b.columns, existing && existing.columns), lint: lintSql, aliasOf, guessName, sameType, discover: (s: any) => discover(user, Object.assign({ conn }, s)),
    run: async (sql: any, max: any) => { const x = await R.run(conn, sql, max); if (!x.ok) throw new Error(`The columns could not be compared: ${String(x.error || 'no response from the source').slice(0, 300)}`); return R.firstValues(x); } }, list).finally(() => R.releaseRun(email));
  return Object.assign(r, { factLabel });
}

/** Create or change a model. dry = only say what would be found (further fact tables). */
async function saveModel(user: User, b: Dict, dry?: any) {
  const email = mail(user.email);
  const existing = b.id ? find(b.id) : null;
  if (b.id && !existing) throw new Error('Model not found.');
  if (existing && !canManage(user, existing)) throw new Error('Only the model owner or an admin can edit this model.');
  if (!existing && !canCreate(user)) throw new Error('You do not have permission to create models.');
  if (!existing && book.items.filter((m) => !m.deletedAt).length >= MAX_MODELS) throw new Error(`The limit of ${MAX_MODELS} models has been reached.`);
  const s = b.source || {};
  const source: Dict = { conn: String(s.conn || ''), kind: s.kind === 'sql' ? 'sql' : 'table' };
  if (source.kind === 'sql') source.sql = String(s.sql || '').trim();
  else { source.schema = String(s.schema || ''); source.table = String(s.table || ''); }
  const sourceChanged = !existing || JSON.stringify(source) !== JSON.stringify(existing.source);
  // Re-read the source's columns when it changed (or always for a new model): names are never taken from the request.
  let cols;
  if (sourceChanged) {
    const refused = ctx.explore.takeRun(email); if (refused) throw new Error(refused);
    try { cols = await discover(user, Object.assign({}, source)); } finally { ctx.explore.releaseRun(email); }
  } else cols = existing.columns.filter((c: Dict) => !c.t).map((c: Dict) => ({ name: c.name, type: c.srcType || c.type, time: c.time }));
  const name = String(b.name || '').trim().slice(0, 120);
  if (!name) throw new Error('Enter a model name.');
  // Dimension tables (the Explore design notes «multi-table models»): read their columns, check the keys.
  const joins = await checkJoins(user, source, cols, b.joins !== undefined ? b.joins : (existing && existing.joins) || [], existing);
  for (const j of joins) cols = cols.concat(j.cols);
  const more = await readFacts(user, source, cols, joins, b, existing); cols = cols.concat(more.cols);
  const m: Dict = {
    id: existing ? existing.id : 'mdl_' + crypto.randomBytes(5).toString('hex'), name, description: String(b.description || '').slice(0, 1000),
    owner: existing ? existing.owner : email, created: existing ? existing.created : Date.now(), updated: Date.now(), version: ((existing && existing.version) || 0) + 1,
    source: source, allowExport: b.allowExport !== false, spots: b.spots !== undefined ? b.spots !== false : !(existing && existing.spots === false),
  };
  // «Live demo»: only an admin opens a model to the guest of the public page (read-only; its rows are public then).
  m.guest = ctx.isAdmin(user) ? !!b.guest : !!(existing && existing.guest);   // always written: Object.assign below must be able to turn it off
  if (joins.length) m.joins = joins.map((j) => ({ alias: j.alias, label: j.label, schema: j.schema, table: j.table, on: j.on, checked: j.checked }));
  if (more.facts.length) Object.assign(m, { facts: more.facts, factLabel: more.factLabel, factDates: more.factDates });
  m.columns = mergeCols(cols, b.columns, existing && existing.columns);
  m.calcs = checkCalcs(m, b.calcs !== undefined ? b.calcs : (existing && existing.calcs) || [], email);
  const df = String(b.dateFilter || '');
  if (df && !m.columns.some((c: Dict) => c.name === df && c.type === 'date' && !c.fact)) throw new Error('The required date filter must be a date column of the model.');
  m.dateFilter = df;
  m.build = cleanGrants(b.build !== undefined ? b.build : (existing && existing.build) || []).map((g) => ({ kieu: g.kieu, id: g.id }));
  // Only an object changes the rules: a model sent back in its public form carries «rls: true/false» (a flag), and that
  // must never switch row-level security off.
  const rls = b.rls && typeof b.rls === 'object' ? b.rls : (existing && existing.rls) || { column: '', rules: [] as any[] };
  const rc = String((rls && rls.column) || '');
  if (rc && !m.columns.some((c: Dict) => c.name === rc)) throw new Error('The row-level security column must be a column of the model.');
  if (rc && m.columns.some((c: Dict) => c.name === rc && c.fact)) throw new Error('The row-level security column must be a column of the main table or of a dimension table. The other fact tables are limited through the column matched to it.');
  m.rls = { column: rc, rules: rc ? cleanGrants((rls.rules || []).map((g: any[]) => Object.assign({}, g, { values: g.values }))).map((g) => {
    const values = [...new Set<any>((Array.isArray(g.values) ? g.values : String(g.values || '').split(/[\n,]/)).map((v: any) => String(v).trim()).filter(Boolean))].slice(0, 500);
    if (values.includes('*') && values.length > 1) throw new Error('"*" (all rows) cannot be combined with other values in the same rule.');
    return { kieu: g.kieu, id: g.id, values: values.map((v) => v.slice(0, 200)) };
  }) : [] };
  const shared = rc ? String(rls.shared || '').trim() : '';
  if (shared && !/^[A-Za-z0-9_][A-Za-z0-9_ -]{0,39}$/.test(shared)) throw new Error('Invalid row-level security dimension name.');
  if (shared) m.rls.shared = shared;
  if (dry) return { facts: m.facts || [], warnings: FX.warnings(m), columns: m.columns.filter((c: Dict) => c.fact) };
  // Changing a model never breaks a view silently: the answer names the fields that disappeared or got hidden.
  const lostCols = existing ? existing.columns.filter((c: Dict) => !c.hidden && !m.columns.some((x: Dict) => x.name === c.name && !x.hidden)).map((c: Dict) => c.label) : [];
  if (existing) { if (!m.facts) { delete existing.facts; delete existing.factLabel; delete existing.factDates; } Object.assign(existing, m, { removedFields: lostCols }); } else book.items.push(m);
  saveBook(); changed(existing || m);
  return existing || m;
}

/** «Load samples»: a first model on a table, unless one was ever made on it (a deleted one does not come back). */
async function createOnce(user: User, b: Dict) {
  const s = b.source;
  if (book.items.some((m) => m.source.conn === s.conn && m.source.schema === s.schema && m.source.table === s.table)) return false;
  await saveModel(user, b);
  return true;
}

export = { utcMin, askAll, calcSig, seesAll, init, api, build, scopeOf: scopeOf, list: (user: User) => book.items.filter((m) => !m.deletedAt && build(user, m)).length, _lintSql: lintSql,
  // For «Make report draft» (dash-report.js): the model itself, who manages it, and the form the browser sees.
  get: find, find: (user: User, k: any) => { const s = String(k || '').trim().toLowerCase(), m = book.items.find((x) => !x.deletedAt && (x.id === String(k || '') || String(x.name).toLowerCase() === s)); return m && build(user, m) ? m : null; }, canManage: canManage, PII, all: () => book.items.filter((m) => !m.deletedAt), visible: (user: User) => book.items.filter((m) => !m.deletedAt && build(user, m)).map((m) => m.id), publicOf: (user: User, m: any) => isPublic(user, m, true), mcp, explain: explain, createOnce };
