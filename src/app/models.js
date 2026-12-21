// models.js — Models: the one semantic layer of Dixi (the Explore design notes, «v4», A1).
//
// A MODEL is a table, or one SELECT, on a connection, described once: which columns are dimensions, measures, dates;
// their names people see; drill paths; hidden columns; approved calculated fields; who may build on it (Build); and
// row-level security. People explore MODELS — they never see the connection's other tables, never a hidden column,
// and never rows outside their scope. The connection's owners and admins still browse raw tables (explore.js).
//
// Every query goes through app/query/sql.js (no free SQL from people) and runs with the guards of explore.js:
// 60 s, 2 at a time and 30 a minute per person, 10-minute cache, one log line per query.
//
// Book: <DATA>/semantic-models.json  { items: [model] } («models.json» is the report data-model ledger of cockpit.js). A deleted model stays 30 days (restorable), then is erased.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const Q = require('./query/sql.js');
const E = require('./query/engine.js');

let ctx = null;            // { DATA, isAdmin, isGuest, connectors, explore (runtime), groups, inGroup }
let so = { items: [] };
const tep = () => path.join(ctx.DATA, 'semantic-models.json');
const mail = (x) => String(x || '').trim().toLowerCase();
const MAX_MODELS = 300, MAX_COLS = 300, MAX_CALCS = 200, TRASH_DAYS = 30;
const PII = /(phone|mobile|email|e_mail|address|salary|wage|passport|id_card|idcard|national_id|cccd|cmnd|ssn|tax_?code|birth|dob|bank|account_no|iban|password|secret|token)/i;

function init(c) {
  ctx = c;
  try { so = JSON.parse(fs.readFileSync(tep(), 'utf8')) || { items: [] }; } catch { so = { items: [] }; }
  if (!Array.isArray(so.items)) so.items = [];
  const han = Date.now() - TRASH_DAYS * 86400e3, truoc = so.items.length;
  so.items = so.items.filter((m) => !m.deletedAt || m.deletedAt > han);
  if (so.items.length !== truoc) ghi();
}
function ghi() {
  const t = tep() + '.tmp-' + process.pid;
  fs.writeFileSync(t, JSON.stringify(so, null, 1), { mode: 0o600 });
  fs.renameSync(t, tep());
}
const tim = (id) => so.items.find((m) => m.id === String(id || '') && !m.deletedAt);

// ── who may do what ─────────────────────────────────────────────────────────────────────────────
const laKhach = (u) => !u || !u.email || !!(ctx.isGuest && ctx.isGuest(u));
/** Create a model: people who may add connections (DIXI_CONNECTIONS_BY), on a connection they may use. */
function duocTao(user) { return !laKhach(user) && (ctx.isAdmin(user) || !!(ctx.connectors.duocTao && ctx.connectors.duocTao(user))); }
/** Change, share, delete: the owner and admins. */
function quanLy(user, m) { return !!m && !laKhach(user) && (ctx.isAdmin(user) || mail(m.owner) === mail(user.email)); }
const trung = (g, e) => g.kieu === 'all' || (g.kieu === 'nguoi' && mail(g.id) === e) || (g.kieu === 'nhom' && ctx.inGroup && ctx.inGroup(g.id, e));
/** Build: explore the model, use it in a view or dashboard, ask AI about it. */
function build(user, m) {
  if (!m) return false;
  // Live demo: a guest (DIXI_GUEST_USER, the public page) explores the models an admin marked «guest», read-only.
  if (laKhach(user)) return !!(m.guest && user && user.email && ctx.isGuest && ctx.isGuest(user));
  if (quanLy(user, m)) return true;
  const e = mail(user.email);
  return (m.build || []).some((g) => trung(g, e));
}
/** Row-level security: null = every row; [] = none; otherwise the values of the RLS column this person sees. */
function pham(user, m) {
  if (!m.rls || !m.rls.column) return null;
  if (quanLy(user, m)) return null;
  const e = mail(user.email), vals = new Set();
  for (const g of m.rls.rules || []) {
    if (!trung(g, e)) continue;
    if (g.values.includes('*')) return null;
    g.values.forEach((v) => vals.add(v));
  }
  // The table every report shares (scopes.js), when the model names its dimension.
  if (m.rls.shared && ctx.shared) for (const r of ctx.shared(m.rls.shared, e)) { if (r.value === '*') return null; vals.add(r.value); }
  return [...vals].sort();
}

// ── checking a definition ───────────────────────────────────────────────────────────────────────
function lintSql(text, t) {
  const bo = String(text || '').replace(/'(?:[^']|'')*'|"(?:[^"]|"")*"|--[^\n]*|\/\*[\s\S]*?\*\//g, ' ').trim().replace(/;\s*$/, '');
  if (!bo) throw new Error('Enter the SELECT statement that defines this model.');
  if (String(text).length > 20000) throw new Error('The SQL exceeds the limit of 20,000 characters.');
  if (/;\s*\S/.test(bo)) throw new Error('Only one SQL statement is allowed.');
  if (!/^(select|with)\b/i.test(bo)) throw new Error('Only a SELECT (or WITH … SELECT) can define a model.');
  if (t === 'sqlserver' && /^with\b/i.test(bo)) throw new Error('SQL Server does not support WITH in a subquery. Use a single SELECT, or create a view at the source.');
  const m = bo.match(/\b(insert|update|delete|merge|drop|alter|create|truncate|grant|revoke|exec|execute|call|copy|put|commit|rollback|into)\b/i);
  if (m) throw new Error(`"${m[1].toUpperCase()}" is not allowed. Models are read-only.`);
}
function locNguoi(ds) {
  const nhom = new Set(((ctx.groups && ctx.groups()) || []).map((g) => g.id)), ra = [], thay = new Set();
  for (const g of (Array.isArray(ds) ? ds : []).slice(0, 300)) {
    const kieu = ['nguoi', 'nhom', 'all'].includes(g && g.kieu) ? g.kieu : '';
    if (!kieu) continue;
    const id = kieu === 'all' ? '' : kieu === 'nguoi' ? mail(g.id) : String(g.id || '').trim();
    if (kieu === 'nguoi' && !/^[^\s@]+@[^\s@]+$/.test(id)) throw new Error(`Not an email address: ${String(g.id).slice(0, 60)}`);
    if (kieu === 'nhom' && !nhom.has(id)) throw new Error(`No such group: ${id.slice(0, 40)}`);
    if (thay.has(kieu + ':' + id)) continue;
    thay.add(kieu + ':' + id);
    ra.push(Object.assign({ kieu, id }, g.values !== undefined ? { values: g.values } : {}));
  }
  return ra;
}
/** Columns of a source, as the source reports them (table: catalogue; SQL: a 50-row probe). */
async function khamPha(user, b) {
  const conn = String(b.conn || '');
  if (!ctx.connectors.coTheDung(user, conn)) throw new Error('This connection is not shared with you.');
  if (!ctx.connectors.laSql(conn)) throw new Error('Models support only SQL connections and Dixi tables.');
  const t = ctx.connectors.loai(conn), k = ctx.connectors.cauHinh(conn), R = ctx.explore;
  if (b.kind === 'sql') {
    lintSql(b.sql, t);
    const sql = Q.limit(t, `SELECT * FROM (${String(b.sql).trim().replace(/;\s*$/, '')}) dixi_m`, 50);
    const kq = await R.chay(conn, sql, 50);
    if (!kq.ok) throw new Error(kq.error || 'No response from the source.');
    const rows = kq.rows || [];
    if (!rows.length) throw new Error('The SELECT returned no rows. At least one row is required to detect the columns.');
    return Object.keys(rows[0]).map((name) => {
      const vs = rows.map((r) => r[name]).filter((v) => v !== null && v !== undefined && v !== '');
      const type = vs.length && vs.every((v) => typeof v === 'number' || (typeof v === 'string' && /^-?\d+(\.\d+)?$/.test(v) && !/^0\d/.test(v))) ? 'number'
        : vs.length && vs.every((v) => /^\d{4}-\d{2}(-\d{2})?([T ]|$)/.test(String(v))) ? 'date' : typeof vs[0] === 'boolean' ? 'boolean' : 'string';
      return { name, type };
    });
  }
  const cols = await R.kiemBang(conn, String(b.schema || ''), String(b.table || ''), mail(user.email));
  return cols.map((c) => ({ name: c.name, type: c.type }));
}
const doanTen = (n) => String(n).replace(/[_\-.]+/g, ' ').replace(/\s+/g, ' ').trim().replace(/\b\w/g, (c) => c.toUpperCase()).replace(/\bId\b/g, 'ID').slice(0, 80);
/** Merge what the person set with what the source has: unknown columns are dropped, new ones get defaults. */
function honCot(nguon, ban, cu) {
  const theo = new Map((Array.isArray(ban) ? ban : []).map((c) => [String(c && c.name), c]));
  const cuTheo = new Map((cu || []).map((c) => [c.name, c]));
  const ra = nguon.slice(0, MAX_COLS).map((s) => {
    const b = theo.get(s.name) || {}, old = cuTheo.get(s.name);
    const type = s.type === 'string' && b.type === 'date' ? 'date' : s.type;
    const role = b.role === 'measure' || b.role === 'dimension' ? b.role : (old ? old.role : type === 'number' && !/(^|_)(id|code|year|month|day|zip|postal|phone)$/i.test(s.name) ? 'measure' : 'dimension');
    const c = { name: s.name, srcType: s.type, label: String(b.label || (old && old.label) || s.label || doanTen(s.name)).trim().slice(0, 80) || s.name, type, role,
      hidden: b.hidden !== undefined ? !!b.hidden : old ? !!old.hidden : !!s.hide || PII.test(s.src || s.name) || /^_/.test(s.src || s.name) };
    if (s.t) { c.t = s.t; c.src = s.src; }
    if (role === 'measure') c.agg = Q.FN.includes(b.agg) ? b.agg : (old && old.agg) || (type === 'number' ? 'sum' : 'countd');
    const f = b.format !== undefined ? b.format : old && old.format;
    if (['number', 'money', 'pct'].includes(f)) c.format = f;
    const d = b.description !== undefined ? b.description : old && old.description;
    if (d) c.description = String(d).slice(0, 300);
    const dr = b.drill !== undefined ? b.drill : old && old.drill;
    if (dr) c.drill = String(dr);
    return c;
  });
  const nhan = new Set();
  for (const c of ra) {
    if (c.drill && !ra.some((x) => x.name === c.drill && x.role === 'dimension' && x.name !== c.name)) delete c.drill;
    if (c.hidden) continue;
    const k = c.label.toLowerCase();
    if (nhan.has(k)) throw new Error(`Two visible fields have the label "${c.label}". Rename one of them.`);
    nhan.add(k);
  }
  return ra;
}
function kiemCalcs(m, calcs, by) {
  const ra = [], ten = new Set((m.columns || []).filter((c) => !c.hidden).map((c) => c.label.toLowerCase()));
  for (const c of (Array.isArray(calcs) ? calcs : []).slice(0, MAX_CALCS)) {
    const name = String((c && c.name) || '').trim().slice(0, 80);
    if (!name) throw new Error('Each calculated field requires a name.');
    if (ten.has(name.toLowerCase())) throw new Error(`The name "${name}" is used more than once. Field names must be unique.`);
    ten.add(name.toLowerCase());
    ra.push({ name, expr: String(c.expr || '').slice(0, 2000), format: ['number', 'money', 'pct'].includes(c.format) ? c.format : '',
      status: c.status === 'proposed' ? 'proposed' : 'approved', by: mail(c.by || by), at: c.at || Date.now(), description: c.description ? String(c.description).slice(0, 300) : undefined });
  }
  // Each one must parse against the model (approved ones see each other; a proposal sees the approved ones).
  const tam = Object.assign({}, m, { calcs: ra });
  for (const c of ra) {
    try { E.parse(c.expr, Q.resolver(c.status === 'approved' ? tam : Object.assign({}, tam, { calcs: ra.filter((x) => x.status === 'approved') }), c.status === 'approved' ? [] : [c])); }
    catch (e) { throw new Error(`Calculated field "${c.name}": ${e.message}`); }
  }
  return ra;
}

// ── public view of a model ──────────────────────────────────────────────────────────────────────
function congKhai(user, m) {
  const ql = quanLy(user, m);
  const o = { id: m.id, name: m.name, description: m.description || '', version: m.version, owner: m.owner, updated: m.updated, canManage: ql,
    dateFilter: m.dateFilter || '', allowExport: m.allowExport !== false, rls: !!(m.rls && m.rls.column), guest: !!m.guest,
    fields: m.columns.filter((c) => !c.hidden).map((c) => ({ name: c.name, label: c.label, type: c.type, role: c.role, agg: c.agg, format: c.format, description: c.description, drill: c.drill, table: c.t || undefined })),
    tables: [{ alias: '', label: m.name }].concat((m.joins || []).map((j) => ({ alias: j.alias, label: j.label }))),
    calcs: (m.calcs || []).filter((c) => c.status === 'approved' || ql || mail(c.by) === mail(user.email)).map((c) => ({ name: c.name, expr: c.expr, format: c.format, status: c.status, by: c.by })) };
  if (ql) Object.assign(o, { source: m.source, columns: m.columns, build: m.build || [], rlsDef: m.rls || { column: '', rules: [] },
    joins: (m.joins || []).map((j) => ({ alias: j.alias, label: j.label, schema: j.schema, table: j.table, on: j.on, checked: j.checked })) });
  return o;
}

// ── running a view ──────────────────────────────────────────────────────────────────────────────
async function chayView(user, m, spec, kind) {
  const R = ctx.explore, conn = m.source.conn;
  if (!ctx.connectors.has(conn)) throw new Error('The connection of this model no longer exists. Contact the model owner.');
  const t = ctx.connectors.loai(conn), k = ctx.connectors.cauHinh(conn), email = mail(user.email);
  const opts = { scope: pham(user, m) };
  spec = Object.assign({}, spec || {});
  // «Top N» filters: first ask the source for the N values, then filter on them.
  const fs0 = Array.isArray(spec.filters) ? spec.filters.slice(0, 40) : [];
  const khac = fs0.filter((f) => f.op !== 'top');
  const tops = [];
  for (const f of fs0.filter((x) => x.op === 'top')) {
    const by = f.by && (f.by.calc || f.by.expr || f.by.col || f.by.fn) ? f.by : { fn: 'count' };
    const c = Q.compileView(t, k, m, { dims: [{ col: f.col, level: f.level }], measures: [by], filters: khac, calcs: spec.calcs, order: { m: 0, dir: f.dir === 'bottom' ? 'asc' : 'desc' },
      limit: Math.min(1000, Math.max(1, Number(f.n) || 10)) }, opts);
    const kq = await R.chay(conn, c.sql, c.max);
    if (!kq.ok) throw new Error(kq.error || 'No response from the source.');
    tops.push({ col: f.col, level: f.level, op: 'in', values: R.giaTri(kq).map((r) => f.level ? E.levelOf(r[0], f.level) : r[0]).filter((v) => v !== null && v !== undefined) });
  }
  spec.filters = khac.concat(tops);
  const c = kind === 'rows' ? Q.compileRows(t, k, m, spec, opts) : kind === 'values' ? Q.compileValues(t, k, m, spec.col, spec.level, Object.assign({ filters: spec.filters }, opts)) : Q.compileView(t, k, m, spec, opts);
  const key = JSON.stringify(['model', m.id, m.version, kind, opts.scope, spec]);
  const hit = spec.fresh ? null : R.tuCache(key);
  if (hit) return Object.assign({ cached: true }, hit);
  const t0 = Date.now();
  const kq = await R.chay(conn, c.sql, c.max);
  if (!kq.ok) throw new Error(kq.error || 'No response from the source.');
  let rows = R.giaTri(kq);
  const truncated = !!kq.truncated || rows.length > c.max;
  rows = rows.slice(0, c.max);
  const ra = { rows, truncated, sql: c.sql, ms: Date.now() - t0 };
  if (kind === 'rows') ra.cols = c.cols.map((x) => ({ name: x.name, label: x.label, type: x.type }));
  R.vaoCache(key, ra);
  R.ghiNhatKy({ user: email, model: m.id, version: m.version, mode: kind, rows: rows.length, ms: ra.ms, ok: true });
  return ra;
}

// ── Explain (v4, A4) ───────────────────────────────────────────────────────────────────────────
// «Why is this point different?» — one mark of a view compared with another along one dimension of the view (June vs
// May; West vs East), then the gap split by every other dimension of the model: which regions, stores, channels moved.
// Everything runs through chayView: the asker's Build and row-level security, cache, log. A sum or a count is additive —
// the members' contributions add up to the whole gap; an average, a ratio or a distinct count is not, and is said so.
const EXPLAIN_DIMS = 8, EXPLAIN_MEMBERS = 8;
async function giaiThich(user, m, b) {
  const sp = b.spec && typeof b.spec === 'object' ? b.spec : {};
  const meas = sp.measures && sp.measures[Number(b.measure) || 0];
  if (!meas) throw new Error('Select a measure to explain.');
  const by = b.by && b.by.col ? { col: String(b.by.col), level: b.by.level || undefined } : null;
  if (!by) throw new Error('Explain requires two points along a field in the view.');
  if (b.this === undefined || b.base === undefined) throw new Error('Specify the point to explain and the point to compare it with.');
  if (String(b.this) === String(b.base)) throw new Error('The two points must be different.');
  const cols = Q.cotModel(m), cot = (n) => cols.get(String(n || '').toLowerCase());
  const byC = cot(by.col); if (!byC) throw new Error(`No field "${String(by.col).slice(0, 60)}" in this model.`);
  const fixed = (Array.isArray(b.fixed) ? b.fixed : []).slice(0, 6).filter((f) => f && cot(f.col))
    .map((f) => (f.value === null || f.value === undefined ? { col: f.col, level: f.level || undefined, op: 'isnull' } : { col: f.col, level: f.level || undefined, op: 'in', values: [f.value] }));
  const filters = (Array.isArray(sp.filters) ? sp.filters : []).concat(fixed, [Object.assign({}, by, { op: 'in', values: [b.this, b.base] })]);
  const base = { measures: [meas], filters, calcs: sp.calcs };
  const lv = (v) => (by.level ? E.levelOf(v, by.level) : v);
  const key = (v) => String(lv(v));
  const tong = await chayView(user, m, Object.assign({}, base, { dims: [by] }), 'query');
  const val = { t: null, b: null };
  for (const r of tong.rows) { if (key(r[0]) === String(b.this)) val.t = r[1] === null ? null : Number(r[1]); if (key(r[0]) === String(b.base)) val.b = r[1] === null ? null : Number(r[1]); }
  const additive = !meas.calc && meas.expr === undefined && (meas.fn === 'sum' || meas.fn === 'count' || (!meas.fn && !!meas.col));
  const gap = (val.t || 0) - (val.b || 0);
  const used = new Set([byC.name].concat(fixed.map((f) => cot(f.col).name)));
  const cand = m.columns.filter((c) => !c.hidden && c.role !== 'measure' && c.type !== 'date' && c.type !== 'number' && !used.has(c.name)).slice(0, EXPLAIN_DIMS);
  const dims = [];
  for (const c of cand) {
    let r;
    try { r = await chayView(user, m, Object.assign({}, base, { dims: [by, { col: c.name }], limit: 5000 }), 'query'); }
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
    note: additive ? 'The changes by value add up to the total difference.' : 'This measure is not a sum (average, ratio or distinct count). The changes by value do not add up to the difference; they indicate where the change was largest.' };
}

// ── for AI through MCP (v4, A4): models, a view, an explanation — same rules as the canvas ──────────────────────
function timTheoTen(user, k) {
  const s = String(k || '').trim().toLowerCase();
  const m = so.items.find((x) => !x.deletedAt && (x.id === String(k || '') || String(x.name).toLowerCase() === s));
  if (!m || !build(user, m)) { const e = new Error(`No model «${String(k || '').slice(0, 60)}» shared with this person (Build). Call list_models.`); e.tool = true; throw e; }
  return m;
}
async function voiLuot(user, fn) {
  const email = mail(user.email), loi = ctx.explore.xinLuot(email);
  if (loi) { const e = new Error(loi); e.tool = true; throw e; }
  try { return await fn(); } catch (e) { if (!e.tool) { e.tool = true; } throw e; } finally { ctx.explore.traLuot(email); }
}
const mcp = {
  list(user) {
    return { models: so.items.filter((m) => !m.deletedAt && build(user, m)).map((m) => {
      const p = congKhai(user, m);
      return { id: m.id, name: m.name, description: m.description || '', owner: m.owner, rowLevelSecurity: p.rls,
        requiredDateFilter: m.dateFilter ? (m.columns.find((c) => c.name === m.dateFilter) || {}).label || m.dateFilter : null,
        fields: p.fields.map((f) => ({ name: f.name, label: f.label, type: f.type, role: f.role, agg: f.agg, format: f.format, drill_to: f.drill || undefined, description: f.description || undefined })),
        calculated_fields: p.calcs.filter((c) => c.status === 'approved').map((c) => ({ name: c.name, formula: c.expr, format: c.format })) };
    }) };
  },
  async query(user, a, link) {
    const m = timTheoTen(user, a.model);
    const spec = Object.assign({}, a.spec || {}, { limit: Math.min(500, Math.max(1, Number((a.spec || {}).limit) || 500)) });
    return voiLuot(user, async () => {
      const r = await chayView(user, m, spec, 'query');
      const cols = (spec.dims || []).map((d) => { const c = Q.cotModel(m).get(String(d.col).toLowerCase()); return (c ? c.label || c.name : d.col) + (d.level ? ` (${d.level})` : ''); })
        .concat((spec.measures || []).map((x) => (x.calc ? x.calc : x.expr ? x.expr : x.col ? `${(x.fn || 'sum').toUpperCase()}(${(Q.cotModel(m).get(String(x.col).toLowerCase()) || {}).label || x.col})` : 'Number of rows')));
      return { model: m.name, columns: cols, rows: r.rows.slice(0, 500), truncated: r.truncated || r.rows.length > 500, sql_ms: r.ms, row_level_security: !!pham(user, m),
        explore_link: link ? link(m, congKhai(user, m), spec) : undefined };
    });
  },
  async explain(user, a) {
    const m = timTheoTen(user, a.model);
    return voiLuot(user, () => giaiThich(user, m, { spec: { measures: [a.measure], filters: a.filters || [], calcs: a.calcs }, measure: 0, by: a.by, this: a.this, base: a.base, fixed: a.fixed }));
  },
};

// ── API ─────────────────────────────────────────────────────────────────────────────────────────
const GUEST_OK = new Set(['list', 'get', 'query', 'rows', 'values', 'explain']);
const GUEST_MSG = 'Live demo: read-only. This feature is available in your own installation of Dixi.';
const guestOn = () => !!String(process.env.DIXI_GUEST_USER || '').trim();
const TINH = { 'engine.js': ['query', 'engine.js'], 'ask.js': ['query', 'ask.js'], 'viz.js': ['viz', 'viz.js'], 'view.js': ['viz', 'view.js'], 'board.js': ['viz', 'board.js'], 'grain.js': ['query', 'grain.js'], 'canvas.js': ['explore-canvas.client.js'], 'manage.js': ['models.client.js'] };
function api(req, res, url, user) {
  const p = url.pathname;
  if (!p.startsWith('/_models/')) return false;
  const json = (code, o) => { res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(o)); };
  const ten = p.slice(9);
  if (req.method === 'GET' && TINH[ten]) {
    res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-cache' });
    res.end(fs.readFileSync(path.join(__dirname, ...TINH[ten])));
    return true;
  }
  // A guest of the live demo may read and query the demo models; everything that writes stays closed (server-side).
  if (laKhach(user) && !(user && user.email && ctx.isGuest && ctx.isGuest(user) && GUEST_OK.has(ten))) {
    json(403, { error: ctx.isGuest && ctx.isGuest(user) ? GUEST_MSG : 'Sign in to use models.' }); return true;
  }
  const email = mail(user.email);
  if (req.method === 'GET' && ten === 'list') {
    const ds = so.items.filter((m) => !m.deletedAt && build(user, m)).map((m) => {
      const o = { id: m.id, name: m.name, description: m.description || '', owner: m.owner, updated: m.updated, version: m.version, canManage: quanLy(user, m),
        fields: m.columns.filter((c) => !c.hidden).length, rls: !!(m.rls && m.rls.column), guest: !!m.guest };
      if (o.canManage) { o.conn = m.source.conn; o.connName = ((ctx.connectors.danhSach(user) || []).find((s) => s.id === m.source.conn) || {}).name || m.source.conn;
        o.proposals = (m.calcs || []).filter((c) => c.status === 'proposed').length; }
      return o;
    });
    const xoa = so.items.filter((m) => m.deletedAt && quanLy(user, m)).map((m) => ({ id: m.id, name: m.name, deletedAt: m.deletedAt }));
    json(200, { models: ds, deleted: xoa, canCreate: duocTao(user), guest: laKhach(user), guestOn: guestOn() && ctx.isAdmin(user), sources: duocTao(user) ? ctx.connectors.danhSach(user).filter((s) => ctx.connectors.laSql(s.id)) : [],
      scopeDims: duocTao(user) && ctx.scopeDims ? ctx.scopeDims() : [],
      groups: duocTao(user) || ds.some((m) => m.canManage) ? ((ctx.groups && ctx.groups()) || []).map((g) => ({ id: g.id, name: g.ten || g.name || g.id })) : [] });
    return true;
  }
  if (req.method === 'GET' && ten === 'get') {
    const m = tim(url.searchParams.get('id'));
    if (!m || !build(user, m)) { json(404, { error: 'Model not found or not shared with you.' }); return true; }
    json(200, { model: congKhai(user, m) });
    return true;
  }
  if (req.method !== 'POST') { json(405, { error: 'Method not allowed.' }); return true; }
  if (!/^application\/json/i.test(req.headers['content-type'] || '')) { json(415, { error: 'JSON only.' }); return true; }
  ctx.explore.docBody(req, 300000).then(async (b) => {
    if (!b) return json(400, { error: 'Invalid JSON.' });
    try {
      if (ten === 'discover') {
        if (!duocTao(user)) return json(403, { error: 'You do not have permission to create models.' });
        const loi = ctx.explore.xinLuot(email); if (loi) return json(429, { error: loi });
        try { return json(200, { columns: await khamPha(user, b) }); } finally { ctx.explore.traLuot(email); }
      }
      if (ten === 'save') return json(200, { model: congKhai(user, await luu(user, b.model || {})) });
      if (ten === 'delete' || ten === 'restore') {
        const m = so.items.find((x) => x.id === String(b.id || ''));
        if (!m || !quanLy(user, m)) return json(404, { error: 'Model not found.' });
        if (ten === 'delete') m.deletedAt = Date.now(); else delete m.deletedAt;
        m.updated = Date.now(); ghi();
        return json(200, { ok: true });
      }
      const m = tim(b.id);
      if (!m || !build(user, m)) return json(404, { error: 'Model not found or not shared with you.' });
      if (ten === 'propose') {
        const name = String(b.name || '').trim();
        const calcs = (m.calcs || []).filter((c) => c.name.toLowerCase() !== name.toLowerCase() || c.status === 'approved');
        if ((m.calcs || []).some((c) => c.status === 'approved' && c.name.toLowerCase() === name.toLowerCase())) return json(422, { error: `The model already has a field "${name}".` });
        m.calcs = kiemCalcs(m, calcs.concat([{ name, expr: b.expr, format: b.format, status: quanLy(user, m) ? 'approved' : 'proposed', by: email, description: b.description }]), email);
        m.version = (m.version || 0) + 1; m.updated = Date.now(); ghi();
        return json(200, { model: congKhai(user, m), status: quanLy(user, m) ? 'approved' : 'proposed' });
      }
      if (ten === 'review') {
        if (!quanLy(user, m)) return json(403, { error: 'Only the model owner or an admin can review proposals.' });
        const c = (m.calcs || []).find((x) => x.name === String(b.name || '') && x.status === 'proposed');
        if (!c) return json(404, { error: 'Proposal not found.' });
        if (b.action === 'approve') { c.status = 'approved'; c.reviewedBy = email; c.at = Date.now(); m.calcs = kiemCalcs(m, m.calcs, email); }
        else m.calcs = m.calcs.filter((x) => x !== c);
        m.version = (m.version || 0) + 1; m.updated = Date.now(); ghi();
        return json(200, { model: congKhai(user, m) });
      }
      if (ten === 'explain') {
        const loi = ctx.explore.xinLuot(email);
        if (loi) return json(429, { error: loi });
        try { return json(200, await giaiThich(user, m, b)); } finally { ctx.explore.traLuot(email); }
      }
      if (!['query', 'rows', 'values'].includes(ten)) return json(404, { error: 'not found' });
      if (ten === 'rows' && m.allowExport === false && !quanLy(user, m)) return json(403, { error: 'The model owner does not allow access to individual rows.' });
      const loi = ctx.explore.xinLuot(email);
      if (loi) return json(429, { error: loi });
      try { return json(200, await chayView(user, m, ten === 'values' ? Object.assign({}, b.spec, { col: b.col, level: b.level }) : b.spec, ten)); }
      finally { ctx.explore.traLuot(email); }
    } catch (e) {
      ctx.explore.ghiNhatKy({ user: email, model: String(b.id || (b.model && b.model.id) || ''), mode: ten, ok: false, error: String(e.message || e).slice(0, 200) });
      return json(422, { error: String(e.message || e).slice(0, 600) });
    }
  }).catch((e) => json(500, { error: String((e && e.message) || e) }));
  return true;
}

// ── dimension tables ────────────────────────────────────────────────────────────────────────────
const MAX_JOINS = 8;
const aliasOf = (t) => (String(t).toLowerCase().replace(/^(dim|d|tbl|vw|v)_+/, '').replace(/[^a-z0-9_]+/g, '_').replace(/^_+|_+$/g, '').replace(/^(\d)/, 't$1').slice(0, 24)) || 'dim';
const sameType = (a, b) => (a === 'date' || b === 'date' ? a === b : a === b || (a !== 'boolean' && b !== 'boolean' && (a === 'number') === (b === 'number')));
/**
 * Check the dimension tables of a model and read their columns.
 *   ds = [{ alias?, label?, schema, table, on: [{ fact, dim }] }] (from the request; the old model's when not sent)
 * Each one: a table of the same connection, 1–3 key pairs whose columns exist and have the same type, and a key that is
 * unique in the dimension table (asked at the source) — a repeated key would count fact rows twice without anyone seeing.
 * → [{ alias, label, schema, table, on, checked, cols: [{ name: alias__col, type, t, src, label, hide }] }]
 */
async function kiemJoins(user, nguon, factCols, ds, cu) {
  ds = Array.isArray(ds) ? ds : [];
  if (!ds.length) return [];
  if (ds.length > MAX_JOINS) throw new Error(`A model can have at most ${MAX_JOINS} dimension tables.`);
  const conn = nguon.conn, t = ctx.connectors.loai(conn), k = ctx.connectors.cauHinh(conn), R = ctx.explore, email = mail(user.email);
  if (t === 'dixi' && !ds.every((j) => j && j.table)) throw new Error('Select a source table for each dimension table.');
  const factBy = new Map(factCols.map((c) => [c.name, c])), seen = new Set(['f']), ra = [];
  for (const j0 of ds) {
    const schema = String((j0 && j0.schema) || (nguon.kind === 'table' ? nguon.schema : '') || ''), table = String((j0 && j0.table) || '');   // same schema as the fact table unless said
    if (!table) throw new Error('Select a source table for each dimension table.');
    if (nguon.kind === 'table' && schema === nguon.schema && table === nguon.table) throw new Error(`"${table}" is the fact table itself. Select another table.`);
    let alias = aliasOf((j0 && j0.alias) || table);
    if (!/^[a-z][a-z0-9_]{0,23}$/.test(alias)) alias = 'dim';
    const base = alias; let n = 2;
    while (seen.has(alias)) alias = (base.slice(0, 21) + '_' + n++);
    seen.add(alias);
    const label = String((j0 && j0.label) || doanTen(table.replace(/^(dim|d|tbl|vw|v)_+/i, ''))).trim().slice(0, 60) || table;
    const old = cu && (cu.joins || []).find((x) => x.schema === schema && x.table === table && x.alias === alias);
    // Columns: read again when the table is new to the model; otherwise the ones already known.
    let dcols;
    if (old) dcols = cu.columns.filter((c) => c.t === alias).map((c) => ({ name: c.src, type: c.srcType || c.type }));
    if (!dcols || !dcols.length) {
      const loi = R.xinLuot(email); if (loi) throw new Error(loi);
      try { dcols = await khamPha(user, { conn, kind: 'table', schema, table }); } finally { R.traLuot(email); }
    }
    const dBy = new Map(dcols.map((c) => [c.name, c]));
    const on = (Array.isArray(j0.on) ? j0.on : []).slice(0, 3).map((p) => ({ fact: String((p && p.fact) || ''), dim: String((p && p.dim) || '') })).filter((p) => p.fact || p.dim);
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
      const tbl = Q.bangDu(t, k, schema, table), ks = on.map((p) => Q.qId(t, p.dim)).join(', ');
      const sql = Q.limit(t, `SELECT ${ks}, COUNT(*) AS n FROM ${tbl} GROUP BY ${ks} HAVING COUNT(*) > 1`, 5);
      const loi = R.xinLuot(email); if (loi) throw new Error(loi);
      let kq;
      try { kq = await R.chay(conn, sql, 5); } finally { R.traLuot(email); }
      if (!kq.ok) throw new Error(`"${label}": the key could not be verified: ${String(kq.error || 'no response from the source').slice(0, 300)}`);
      const dup = R.giaTri(kq);
      if (dup.length) throw new Error(`"${label}": the key ${on.map((p) => p.dim).join(' + ')} is not unique in "${table}" (e.g. ${dup.slice(0, 3).map((r) => r.slice(0, on.length).map((v) => String(v).slice(0, 40)).join(' + ') + ' ×' + r[on.length]).join(', ')}). `
        + 'Fact rows would be counted more than once. Select a unique key, or define the model with a SELECT.');
      checked = { at: Date.now(), keys: sig };
    }
    const keyCols = new Set(on.map((p) => p.dim));
    ra.push({ alias, label, schema, table, on, checked,
      cols: dcols.slice(0, MAX_COLS).map((c) => ({ name: alias + '__' + c.name, type: c.type, t: alias, src: c.name, label: (label + ' · ' + doanTen(c.name)).slice(0, 80), hide: keyCols.has(c.name) })) });
  }
  return ra;
}

/** Create or change a model. */
async function luu(user, b) {
  const email = mail(user.email);
  const cu = b.id ? tim(b.id) : null;
  if (b.id && !cu) throw new Error('Model not found.');
  if (cu && !quanLy(user, cu)) throw new Error('Only the model owner or an admin can edit this model.');
  if (!cu && !duocTao(user)) throw new Error('You do not have permission to create models.');
  if (!cu && so.items.filter((m) => !m.deletedAt).length >= MAX_MODELS) throw new Error(`The limit of ${MAX_MODELS} models has been reached.`);
  const s = b.source || {};
  const nguon = { conn: String(s.conn || ''), kind: s.kind === 'sql' ? 'sql' : 'table' };
  if (nguon.kind === 'sql') nguon.sql = String(s.sql || '').trim();
  else { nguon.schema = String(s.schema || ''); nguon.table = String(s.table || ''); }
  const doiNguon = !cu || JSON.stringify(nguon) !== JSON.stringify(cu.source);
  // Re-read the source's columns when it changed (or always for a new model): names are never taken from the request.
  let cols;
  if (doiNguon) {
    const loi = ctx.explore.xinLuot(email); if (loi) throw new Error(loi);
    try { cols = await khamPha(user, Object.assign({}, nguon)); } finally { ctx.explore.traLuot(email); }
  } else cols = cu.columns.filter((c) => !c.t).map((c) => ({ name: c.name, type: c.srcType || c.type }));
  const name = String(b.name || '').trim().slice(0, 120);
  if (!name) throw new Error('Enter a model name.');
  // Dimension tables (the Explore design notes «multi-table models»): read their columns, check the keys.
  const joins = await kiemJoins(user, nguon, cols, b.joins !== undefined ? b.joins : (cu && cu.joins) || [], cu);
  for (const j of joins) cols = cols.concat(j.cols);
  const m = {
    id: cu ? cu.id : 'mdl_' + crypto.randomBytes(5).toString('hex'), name, description: String(b.description || '').slice(0, 1000),
    owner: cu ? cu.owner : email, created: cu ? cu.created : Date.now(), updated: Date.now(), version: ((cu && cu.version) || 0) + 1,
    source: nguon, allowExport: b.allowExport !== false,
  };
  // «Live demo»: only an admin opens a model to the guest of the public page (read-only; its rows are public then).
  m.guest = ctx.isAdmin(user) ? !!b.guest : !!(cu && cu.guest);   // always written: Object.assign below must be able to turn it off
  if (joins.length) m.joins = joins.map((j) => ({ alias: j.alias, label: j.label, schema: j.schema, table: j.table, on: j.on, checked: j.checked }));
  m.columns = honCot(cols, b.columns, cu && cu.columns);
  m.calcs = kiemCalcs(m, b.calcs !== undefined ? b.calcs : (cu && cu.calcs) || [], email);
  const df = String(b.dateFilter || '');
  if (df && !m.columns.some((c) => c.name === df && c.type === 'date')) throw new Error('The required date filter must be a date column of the model.');
  m.dateFilter = df;
  m.build = locNguoi(b.build !== undefined ? b.build : (cu && cu.build) || []).map((g) => ({ kieu: g.kieu, id: g.id }));
  // Only an object changes the rules: a model sent back in its public form carries «rls: true/false» (a flag), and that
  // must never switch row-level security off.
  const rls = b.rls && typeof b.rls === 'object' ? b.rls : (cu && cu.rls) || { column: '', rules: [] };
  const rc = String((rls && rls.column) || '');
  if (rc && !m.columns.some((c) => c.name === rc)) throw new Error('The row-level security column must be a column of the model.');
  m.rls = { column: rc, rules: rc ? locNguoi((rls.rules || []).map((g) => Object.assign({}, g, { values: g.values }))).map((g) => {
    const values = [...new Set((Array.isArray(g.values) ? g.values : String(g.values || '').split(/[\n,]/)).map((v) => String(v).trim()).filter(Boolean))].slice(0, 500);
    if (values.includes('*') && values.length > 1) throw new Error('"*" (all rows) cannot be combined with other values in the same rule.');
    return { kieu: g.kieu, id: g.id, values: values.map((v) => v.slice(0, 200)) };
  }) : [] };
  const chung = rc ? String(rls.shared || '').trim() : '';
  if (chung && !/^[A-Za-z0-9_][A-Za-z0-9_ -]{0,39}$/.test(chung)) throw new Error('Invalid Data scopes dimension name.');
  if (chung) m.rls.shared = chung;
  // Changing a model never breaks a view silently: the answer names the fields that disappeared or got hidden.
  const mat = cu ? cu.columns.filter((c) => !c.hidden && !m.columns.some((x) => x.name === c.name && !x.hidden)).map((c) => c.label) : [];
  if (cu) Object.assign(cu, m, { removedFields: mat }); else so.items.push(m);
  ghi();
  return cu || m;
}

module.exports = { init, api, build, scopeOf: pham, list: (user) => so.items.filter((m) => !m.deletedAt && build(user, m)).length, _lintSql: lintSql,
  // For «Make report draft» (dash-report.js): the model itself, who manages it, and the form the browser sees.
  get: tim, find: (user, k) => { const s = String(k || '').trim().toLowerCase(), m = so.items.find((x) => !x.deletedAt && (x.id === String(k || '') || String(x.name).toLowerCase() === s)); return m && build(user, m) ? m : null; }, canManage: quanLy, PII, all: () => so.items.filter((m) => !m.deletedAt), visible: (user) => so.items.filter((m) => !m.deletedAt && build(user, m)).map((m) => m.id), publicOf: congKhai, mcp, explain: giaiThich };
