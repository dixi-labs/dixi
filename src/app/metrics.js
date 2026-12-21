// metrics.js — the catalog of numbers: one definition for the whole company, and numbers a department defines for itself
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
'use strict';
const fs = require('fs');
const path = require('path');
const E = require('./query/engine.js');
const M = require('./query/metric.js');
const L = require('./query/lineage.js');

let ctx = null;            // { DATA, isAdmin, isGuest, models, connectors, canEditAny, reports(), reportView(id), note }
let so = { depts: {}, items: {}, log: [] };
const tep = () => path.join(ctx.DATA, 'metrics.json');
const mail = (x) => String(x || '').trim().toLowerCase();
const sai = (m) => { const e = new Error(m); e.user = true; return e; };
const NAME = /^[a-z][a-z0-9_]{0,39}$/, DEPT = /^[a-z][a-z0-9_]{0,29}$/;
const MAX_ITEMS = 1000, MAX_VERSIONS = 50;

function init(c) {
  ctx = c;
  try { const x = JSON.parse(fs.readFileSync(tep(), 'utf8')); so = { depts: x.depts || {}, items: x.items || {}, log: x.log || [] }; } catch { so = { depts: {}, items: {}, log: [] }; }
}
function ghi() { const t = tep() + '.tmp-' + process.pid; fs.writeFileSync(t, JSON.stringify(so), { mode: 0o600 }); fs.renameSync(t, tep()); }

// ── who may do what ─────────────────────────────────────────────────────────────────────────────
const khach = (u) => !u || !u.email || !!(ctx.isGuest && ctx.isGuest(u));
const chuPhong = (u, d) => !khach(u) && !!so.depts[d] && (so.depts[d].owners || []).includes(mail(u.email));
const certifies = (u, dept) => !khach(u) && (ctx.isAdmin(u) || (!!dept && chuPhong(u, dept)));
/** Definitions name tables and columns: for the people who build reports, not for every reader. */
const mayRead = (u) => !khach(u) && (ctx.isAdmin(u) || ctx.canEditAny(u) || Object.keys(so.depts).some((d) => chuPhong(u, d)));

// ── one definition, written one way ─────────────────────────────────────────────────────────────
const khongDau = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase().replace(/[^a-z0-9%]+/g, ' ').trim();
/** Text of an expression without quotes, table names, spaces or capitals: SUM(f.Net_Amount) and SUM( net_amount ) are the same. */
const canonText = (s) => String(s || '').toLowerCase().replace(/[`"[\]]/g, '').replace(/(?:[a-z_][\w-]*\.)+(?=[a-z_*])/g, '').replace(/\bnot\s+in\s*\(\s*('(?:[^']|'')*'|-?[\d.]+)\s*\)/g, '!= $1').replace(/\bin\s*\(\s*('(?:[^']|'')*'|-?[\d.]+)\s*\)/g, '= $1').replace(/<>/g, '!=').replace(/\s+/g, '');
/** A formula as text, with every aggregation written by `leaf`; the order of + and * does not matter. null when a leaf is unknown. */
function canonAst(ast, leaf) {
  const w = (n) => {
    switch (n.t) {
      case 'num': return String(n.v);
      case 'neg': { const a = w(n.a); return a === null ? null : `(-${a})`; }
      case 'agg': return leaf(n.fn, n.col);
      case 'calc': return w(n.ast);
      case 'fn': { const a = w(n.a); return a === null ? null : `${n.fn}(${a}${n.n ? ',' + n.n : ''})`; }
      case 'op': { const a = w(n.a), b = w(n.b); if (a === null || b === null) return null; const p = n.op === '+' || n.op === '*' ? [a, b].sort() : [a, b]; return `(${p[0]}${n.op}${p[1]})`; }
    }
    return null;
  };
  return ast ? w(ast) : null;
}
const goi = (fn, x) => (fn === 'countd' ? `count(distinct${x})` : `${fn}(${x})`);
/** How the columns of a model are written at the source: the column itself, or the expression of the model's own SELECT. */
function cotNguon(m) {
  const by = new Map();
  let outs = new Map();
  if (m.source.kind === 'sql') { const r = L.read(m.source.sql, ctx.connectors.loai(m.source.conn)); if (r.ok) outs = new Map(r.outputs.map((o) => [o.name.toLowerCase(), o.expr])); }
  (m.columns || []).forEach((c) => by.set(c.name, canonText(outs.get(String(c.name).toLowerCase()) || c.src || c.name)));
  return by;
}
const filterText = (f, col) => {
  const v = (x) => (typeof x === 'number' || /^-?\d+(\.\d+)?$/.test(String(x)) ? String(x) : `'${String(x).toLowerCase().replace(/\s+/g, '')}'`), vs = (f.values || []).map(v);
  switch (f.op) {
    case 'in': return vs.length === 1 ? `${col}=${vs[0]}` : `${col}in(${vs.slice().sort().join(',')})`;
    case 'notin': return vs.length === 1 ? `${col}!=${vs[0]}` : `${col}notin(${vs.slice().sort().join(',')})`;
    case 'gte': return `${col}>=${v(f.value)}`;
    case 'lte': return `${col}<=${v(f.value)}`;
    case 'isnull': return `${col}isnull`;
    case 'notnull': return `${col}isnotnull`;
    case 'contains': return `${col}like'%${String(f.value).toLowerCase()}%'`;
  }
  return `${col}${f.op}`;
};
/** Lists inside a condition in one order, so IN ('b','a') equals IN ('a','b'). */
const canonRow = (s) => canonText(s).replace(/(not)?in\(([^()]*)\)/g, (all, no, xs) => `${no || ''}in(${xs.split(',').sort().join(',')})`);

/** A version → { text, rows: [], tables: [] } for comparing; text null when it cannot be written out. */
function canon(v, seen) {
  if (v.kind === 'sql') return { text: canonText(v.expr), rows: (v.rows || []).map(canonRow).sort(), tables: [] };
  if (v.kind === 'derived') {
    const s = new Set(seen || []), ast = dichDan(v.expr), part = new Map();
    for (const ref of E.columnsOf(ast)) { const c = !s.has(ref) && so.items[ref] && (hienHanh(so.items[ref]) || moiNhat(so.items[ref])); part.set(ref, c ? canon(c, [...s, ref]) : { text: null, rows: [], tables: [] }); }
    // parts that keep the same rows read like one calculation on those rows; parts that do not cannot be one query
    const ks = [...part.values()], chung = ks.every((k) => k.rows.join('&') === ks[0].rows.join('&'));
    return { text: canonAst(ast, (fn, ref) => { const k = part.get(ref); return k.text === null ? null : chung ? k.text : `{${k.text}|${k.rows.join('&')}}`; }), rows: chung ? ks[0].rows : [], tables: [...new Set(ks.flatMap((k) => k.tables))], mixed: !chung };
  }
  const m = ctx.models.get(v.model);
  if (!m) return { text: null, rows: [], tables: [] };
  const by = cotNguon(m);
  const Q = require('./query/sql.js');
  const ast = E.parse(v.expr, Q.resolver(m, []));
  return { text: canonAst(ast, (fn, col) => goi(fn, col ? by.get(col) || canonText(col) : '*')),
    rows: (v.filters || []).map((f) => filterText(f, by.get(f.col) || canonText(f.col))).sort(),
    tables: m.source.kind === 'sql' ? [] : [String(m.source.table).toLowerCase()].concat((m.joins || []).map((j) => String(j.table).toLowerCase())) };
}
/** A derived formula: [ref] stands alone. Parsed with every reference as a leaf «agg» so one tree type is enough. */
function dichDan(expr) {
  const refs = [];
  const src = String(expr || '').replace(/\[([^\]]+)\]/g, (a, n) => { refs.push(n.trim().toLowerCase()); return `MAX([${n}])`; });
  if (/\b(SUM|AVG|MIN|MAX|COUNT|COUNTD)\s*\(/i.test(String(expr || ''))) throw sai('A metric based on other metrics can use only their names, e.g. [net_revenue] / [orders]. To aggregate a column, define the metric on a model.');
  if (!refs.length) throw sai('Reference at least one metric, e.g. [net_revenue] / [orders].');
  return E.parse(src, (n) => ({ kind: 'col', name: n.trim().toLowerCase(), type: 'number' }));
}
const refsOf = (v) => (v.kind === 'derived' ? [...new Set(E.columnsOf(dichDan(v.expr)))] : []);

const hienHanh = (it) => it.versions.filter((v) => v.status === 'certified').pop() || null;
const moiNhat = (it) => it.versions[it.versions.length - 1];
const trangThai = (it) => (it.replacedBy ? 'replaced' : hienHanh(it) ? 'certified' : 'draft');

// ── checking a definition before it is kept ─────────────────────────────────────────────────────
const tenCua = (it) => [it.ref.split('.').pop().replace(/_/g, ' '), it.name].concat(it.aliases || []).map(khongDau).filter(Boolean);
function docPhienBan(user, b) {
  const kind = ['model', 'sql', 'derived'].includes(b.kind) ? b.kind : b.model ? 'model' : 'derived';
  const expr = String(b.expr || '').trim().slice(0, 2000);
  if (!expr) throw sai('Enter a formula.');
  const v = { kind, expr, note: String(b.note || '').trim().slice(0, 300), by: mail(user.email), at: Date.now(), status: 'draft' };
  if (kind === 'model') {
    const m = ctx.models.find(user, b.model);
    if (!m) throw sai('Select a model that you have access to (Explore → Models).');
    const Q = require('./query/sql.js'), cot = Q.cotModel(m);
    try { E.parse(expr, Q.resolver(m, [])); } catch (e) { throw sai(`Formula: ${e.message}`); }
    v.model = m.id; v.modelName = m.name;
    v.filters = (Array.isArray(b.filters) ? b.filters : []).slice(0, 10).map((f) => {
      const c = cot.get(String((f && f.col) || '').toLowerCase());
      if (!c) throw sai(`The model "${m.name}" has no field "${String((f && f.col) || '').slice(0, 60)}".`);
      if (!['in', 'notin', 'gte', 'lte', 'contains', 'isnull', 'notnull'].includes(f.op)) throw sai(`"${c.label || c.name}": select a valid condition (is one of, is not one of, at least, at most, contains, is empty, is not empty).`);
      const values = (Array.isArray(f.values) ? f.values : []).map((x) => (typeof x === 'number' ? x : String(x).slice(0, 200))).slice(0, 100);
      if (/^(in|notin)$/.test(f.op) && !values.length) throw sai(`"${c.label || c.name}": enter at least one value.`);
      return Object.assign({ col: c.name, op: f.op }, /^(in|notin)$/.test(f.op) ? { values } : f.value !== undefined ? { value: f.value } : {});
    });
  } else if (kind === 'sql') {
    if (/;|--|\/\*/.test(expr)) throw sai('Enter one expression, e.g. SUM(fact_sales.net_amount), without comments or semicolons.');
    v.rows = (Array.isArray(b.rows) ? b.rows : []).map((x) => String(x).trim().slice(0, 300)).filter(Boolean).slice(0, 10);
  }
  return v;
}
/** Everything that stops a definition. it = the item as it would be; v = the version being added or certified. */
function kiemDinhNghia(it, v) {
  const mine = tenCua(it), others = Object.values(so.items).filter((x) => x.ref !== it.ref && !x.replacedBy);
  for (const x of others) {
    const cung = tenCua(x).find((n) => mine.includes(n));
    if (!cung) continue;
    if (!x.dept) throw sai(`"${cung}" is already the name of the company metric ${x.ref} ("${x.name}"). Use that metric${it.dept ? `, or rename this metric and describe the difference` : ''}.`);
    if (x.dept === it.dept) throw sai(`"${cung}" is already used by ${x.ref} ("${x.name}") in this department.`);
  }
  for (const r of refsOf(v)) {
    const x = so.items[r];
    if (!x) throw sai(`Metric "${r}" not found in the catalog.`);
    if (!it.dept && x.dept) throw sai(`A company metric cannot be based on ${r}, which is a department metric. Promote ${r} to a company metric first.`);
    if (r === it.ref || phuThuoc(r).has(it.ref)) throw sai(`Circular reference: ${it.ref} refers to itself through ${r}.`);
  }
  const c = canon(v);
  if (c.text !== null) for (const x of others) {
    const h = hienHanh(x) || (x.dept ? null : moiNhat(x)); if (!h) continue;
    const k = canon(h);
    if (k.text === c.text && k.rows.join('&') === c.rows.join('&') && (!x.dept || x.dept === it.dept || !it.dept)) {
      if (!x.dept) throw sai(`This calculation is identical to the company metric ${x.ref} ("${x.name}"). Use ${x.ref}; "${it.name}" can be added to its other names.`);
      if (x.dept === it.dept) throw sai(`This calculation is identical to ${x.ref} ("${x.name}").`);
    }
  }
  if (it.variantOf) {
    const goc = so.items[it.variantOf];
    if (!goc) throw sai(`The metric "${it.variantOf}" selected in "Differs from" was not found.`);
    if (!it.differs) throw sai(`Describe the difference from ${it.variantOf}, e.g. "Excludes closed stores".`);
  }
}
function phuThuoc(ref, seen) {
  seen = seen || new Set(); const it = so.items[ref]; if (!it || seen.has(ref)) return seen;
  seen.add(ref); it.versions.slice(-1).concat(hienHanh(it) || []).forEach((v) => { try { refsOf(v).forEach((r) => phuThuoc(r, seen)); } catch { /* an old text */ } });
  return seen;
}

// ── writing ─────────────────────────────────────────────────────────────────────────────────────
function save(user, b) {
  if (!mayRead(user)) throw sai('Edit access to at least one report is required to propose a metric.');
  const dept = String(b.dept || '').toLowerCase(), moi = !b.ref;
  let it;
  if (moi) {
    if (dept && !so.depts[dept]) throw sai('Department not found.');
    const id = String(b.id || '').toLowerCase().trim();
    if (!NAME.test(id)) throw sai('The short name can contain only lowercase letters, digits and _, e.g. net_revenue.');
    const ref = dept ? `${dept}.${id}` : id;
    if (so.items[ref]) throw sai(`${ref} already exists. Add a new version to it.`);
    if (Object.keys(so.items).length >= MAX_ITEMS) throw sai(`The catalog limit of ${MAX_ITEMS} metrics has been reached.`);
    it = { ref, dept, versions: [], created: Date.now(), by: mail(user.email), aliases: [] };
  } else {
    const cu = so.items[String(b.ref)]; if (!cu) throw sai('Metric not found.');
    it = JSON.parse(JSON.stringify(cu));
  }
  const q = certifies(user, it.dept);
  // Name, meaning and other names describe the number people already agreed on: its owner changes them.
  if (moi || q || !hienHanh(it)) {
    const t = (k, n) => { if (b[k] !== undefined) it[k] = String(b[k]).trim().slice(0, n); };
    t('name', 80); t('desc', 400); t('owner', 120); t('differs', 300); t('variantOf', 80); t('unit', 20);
    if (b.aliases !== undefined) it.aliases = [...new Set((Array.isArray(b.aliases) ? b.aliases : String(b.aliases).split(/[,;\n]/)).map((x) => String(x).trim().slice(0, 60)).filter(Boolean))].slice(0, 20);
    if (b.format !== undefined) it.format = ['number', 'money', 'pct'].includes(b.format) ? b.format : 'number';
    if (b.good !== undefined) it.good = ['up', 'down'].includes(b.good) ? b.good : '';
  }
  if (!it.name) throw sai('Enter a metric name.');
  if (b.expr !== undefined) {
    const v = docPhienBan(user, b), cu = moiNhat(it);
    const giong = cu && cu.kind === v.kind && cu.expr === v.expr && JSON.stringify(cu.filters || cu.rows || []) === JSON.stringify(v.filters || v.rows || []) && cu.model === v.model;
    if (!giong) {
      if (it.versions.length >= MAX_VERSIONS) throw sai('The version limit of this metric has been reached.');
      // a draft nobody certified is replaced by the next one of the same person; a certified version stays as it is
      if (cu && cu.status === 'draft' && cu.by === v.by) it.versions.pop();
      v.n = (it.versions.reduce((n, x) => Math.max(n, x.n), 0)) + 1;
      it.versions.push(v);
    }
  }
  if (!it.versions.length) throw sai('Enter a formula.');
  kiemDinhNghia(it, moiNhat(it));
  it.updated = Date.now();
  so.items[it.ref] = it; ghi();
  return it;
}
function certify(user, ref, n) {
  const it = so.items[ref]; if (!it) throw sai('Metric not found.');
  if (!certifies(user, it.dept)) throw sai(it.dept ? `Only an owner of ${so.depts[it.dept].name} or an admin can certify this metric.` : 'Only an admin can certify a company metric.');
  const v = it.versions.find((x) => x.n === Number(n)); if (!v) throw sai('Version not found.');
  if (it.replacedBy) throw sai(`This metric was replaced by ${it.replacedBy}.`);
  if (v.status === 'certified') return it;
  kiemDinhNghia(it, v);
  for (const r of refsOf(v)) if (!hienHanh(so.items[r])) throw sai(`${r} is not certified. Certify it first.`);
  it.versions.forEach((x) => { if (x.status === 'certified') x.status = 'earlier'; });
  Object.assign(v, { status: 'certified', certifiedBy: mail(user.email), certifiedAt: Date.now() });
  it.updated = Date.now(); ghi();
  return it;
}
/** A department's number becomes a company number; the old name stays readable and points to the new one. */
function promote(user, ref, id) {
  const it = so.items[ref]; if (!it || !it.dept) throw sai('Select a department metric.');
  if (!ctx.isAdmin(user)) throw sai('Only an admin can create a company metric.');
  id = String(id || ref.split('.').pop()).toLowerCase();
  if (!NAME.test(id)) throw sai('The short name can contain only lowercase letters, digits and _, e.g. net_revenue.');
  if (so.items[id]) throw sai(`${id} already exists.`);
  const v = Object.assign({}, hienHanh(it) || moiNhat(it), { n: 1, status: 'draft', by: mail(user.email), at: Date.now(), note: `From ${ref}` });
  const moi = Object.assign({}, it, { ref: id, dept: '', versions: [v], created: Date.now(), by: mail(user.email), variantOf: '', differs: '' });
  it.replacedBy = id;
  try { kiemDinhNghia(moi, v); } catch (e) { delete it.replacedBy; throw e; }
  so.items[id] = moi; ghi();
  return certify(user, id, 1);
}
function saveDept(user, b) {
  if (!ctx.isAdmin(user)) throw sai('Only an admin can manage departments.');
  const id = String(b.id || '').toLowerCase().trim();
  if (!DEPT.test(id)) throw sai('The short name of a department can contain only lowercase letters, digits and _, e.g. marketing.');
  const owners = [...new Set((Array.isArray(b.owners) ? b.owners : String(b.owners || '').split(/[\s,;]+/)).map(mail).filter(Boolean))].slice(0, 50);
  const xau = owners.find((o) => !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(o)); if (xau) throw sai(`"${xau.slice(0, 60)}" is not a valid email address.`);
  so.depts[id] = { id, name: String(b.name || id).trim().slice(0, 60), owners }; ghi();
  return so.depts[id];
}

// ── a report next to the catalog ──────────────────────────────────────────────────────────────
/** A number of a report as the source calculates it. view = reportmodel.view(); ast from its own formula. */
function canonBaoCao(x, rv) {
  const outs = new Map(); let biet = true;
  x.queries.forEach((l) => { const q = rv.queries.find((y) => y.label === l); if (q && q.read && q.read.ok) q.read.outputs.forEach((o) => { if (!outs.has(o.name.toLowerCase())) outs.set(o.name.toLowerCase(), o); }); else biet = false; });
  const text = canonAst(rv.comp.ast(x.id), (fn, col) => {
    const o = outs.get(String(col).toLowerCase()); if (!o) return null;
    const e = canonText(o.expr);
    // the page adds up what the query already added up (or takes the one value of a row): the same number
    if ((fn === 'sum' && (o.kind === 'sum' || o.kind === 'distinct')) || ((fn === 'max' || fn === 'min') && o.kind !== 'plain')) return e;
    return goi(fn, e);
  });
  const qs = rv.queries.filter((q) => x.queries.includes(q.label) && q.read && q.read.ok);
  const rows = [...new Set(qs.flatMap((q) => q.read.filters.filter((f) => f.value).map((f) => canonRow(f.text))))].sort();
  return { text: biet ? text : null, rows, tables: [...new Set(qs.flatMap((q) => q.read.tables.map((t) => t.key.split('.').pop())))], shown: x.source.map((s) => s.text).join(' · ') };
}
/** → { same: true | false | null, why: [] } */
function soSanh(b, v) {
  const k = canon(v), why = [];
  if (b.text === null || k.text === null || k.mixed) return { same: null, why: ['One of the two calculations could not be analyzed.'] };
  if (b.text !== k.text) why.push(`Report calculation: ${b.text}. Catalog calculation: ${k.text}.`);
  else if (k.tables.length && b.tables.length && !b.tables.some((t) => k.tables.includes(t))) why.push(`Report tables: ${b.tables.join(', ')}. Catalog tables: ${k.tables.join(', ')}.`);
  const thieu = k.rows.filter((r) => !b.rows.includes(r)), thua = b.rows.filter((r) => !k.rows.includes(r));
  if (thieu.length) why.push(`Missing filter: ${thieu.join(' and ')}.`);
  if (thua.length) why.push(`Additional filter: ${thua.join(' and ')}.`);
  return { same: !why.length, why };
}
/**
 * The numbers of one report against the catalog.
 * rv = { metrics (reportmodel.view), comp, queries: [{ label, read }] }
 * → [{ id, name, ref, state, block, text, why }]   state: ok · link · differs · name · variant · draft · newer · unknown · replaced · unread
 */
function review(rv) {
  const out = [], all = Object.values(so.items).filter((x) => !x.replacedBy);
  for (const x of (rv && rv.metrics) || []) {
    const b = canonBaoCao(x, rv), add = (state, ref, text, o) => out.push(Object.assign({ id: x.id, name: x.name, ref, state, block: false, text, why: [] }, o));
    if (x.metric) {
      const [ref, n] = x.metric.split('@'), it = so.items[ref];
      if (!it) { add('unknown', ref, `"${x.name}" refers to ${ref}, which is not in the catalog.`, { block: true }); continue; }
      if (it.replacedBy) { add('replaced', ref, `${ref} was replaced by ${it.replacedBy}.`); continue; }
      const h = hienHanh(it), v = n ? it.versions.find((y) => y.n === Number(n)) : h || moiNhat(it);
      if (!v) { add('unknown', ref, `${ref} has no version ${n}.`, { block: true }); continue; }
      const s = soSanh(b, v);
      if (s.same === false && x.differs) { const trung = tenCua(it).includes(khongDau(x.name)); add(trung ? 'name' : 'variant', ref, trung ? `"${x.name}" has the same name as ${ref} but a different calculation. Rename it.` : `Differs from ${ref}: ${x.differs}`, { block: trung && !!h, why: s.why }); continue; }
      if (s.same === false) { add('differs', ref, `"${x.name}" is linked to ${ref} version ${v.n} but uses a different calculation.`, { block: v.status !== 'draft', why: s.why }); continue; }
      if (s.same === null) { add('unread', ref, `"${x.name}" refers to ${ref}. The two calculations could not be compared.`); continue; }
      if (!h) add('draft', ref, `${ref} is a draft and has not been certified.`);
      else if (h.n > v.n) add('newer', ref, `${ref} has a newer certified version (${h.n}); this report uses version ${v.n}.`);
      else add('ok', ref, `${ref} version ${v.n}`);
      continue;
    }
    const ten = [x.id.replace(/_/g, ' '), x.name].map(khongDau);
    const trung = all.find((it) => !it.dept && tenCua(it).some((t) => ten.includes(t))) || null;
    if (trung) {
      const h = hienHanh(trung), v = h || moiNhat(trung), s = soSanh(b, v);
      if (s.same === false) add('name', trung.ref, `"${x.name}" has the same name as the company metric ${trung.ref} but a different calculation.`, { block: !!h, why: s.why });
      else add('link', trung.ref, s.same ? `"${x.name}" matches ${trung.ref}. Link it with "metric": "${trung.ref}@${v.n}".` : `"${x.name}" may match ${trung.ref}. The two calculations could not be compared.`);
      continue;
    }
    if (b.text) { const it = all.find((y) => { const h = hienHanh(y); return h && soSanh(b, h).same; }); if (it) add('link', it.ref, `"${x.name}" uses the same calculation as ${it.ref} ("${it.name}"). Link it with "metric": "${it.ref}@${hienHanh(it).n}".`); }
  }
  return out;
}
function ghiXuLy(id, user, reason, ds) { so.log.unshift({ at: Date.now(), report: id, by: mail(user.email), reason: String(reason).slice(0, 300), items: ds.map((x) => ({ name: x.name, ref: x.ref, text: x.text })) }); so.log = so.log.slice(0, 300); ghi(); }

// ── reading ─────────────────────────────────────────────────────────────────────────────────────
let dungTam = { at: 0, v: null };
const GIU_MS = process.env.NODE_ENV === 'test' ? 0 : 30000;
/** ref → [{ id, title, version, state }] of every published report that describes its numbers. Kept for 30 s. */
function usage() {
  if (dungTam.v && Date.now() - dungTam.at < GIU_MS) return dungTam.v;
  const use = {}, open = [];
  for (const r of ctx.reports()) {
    let ds = []; try { ds = review(ctx.reportView(r.id)); } catch { continue; }
    ds.forEach((x) => {
      if (x.ref && x.state !== 'link') (use[x.ref] = use[x.ref] || []).push({ id: r.id, code: r.code, title: r.title, state: x.state, name: x.name });
      if (!['ok', 'variant'].includes(x.state)) open.push(Object.assign({ report: r.id, code: r.code, title: r.title }, x));
    });
  }
  return (dungTam = { at: Date.now(), v: { use, open } }).v;
}
const quen = () => { dungTam = { at: 0, v: null }; };
function shape(user, it, full) {
  const h = hienHanh(it), v = h || moiNhat(it), q = certifies(user, it.dept);
  const o = { ref: it.ref, dept: it.dept, name: it.name, desc: it.desc || '', aliases: it.aliases || [], format: it.format || 'number', good: it.good || '', owner: it.owner || '', status: trangThai(it),
    version: v.n, kind: v.kind, expr: v.expr, variantOf: it.variantOf || '', differs: it.differs || '', replacedBy: it.replacedBy || '', updated: it.updated || it.created, pending: moiNhat(it).status === 'draft' && !!h, canCertify: q };
  if (full) Object.assign(o, { by: it.by, versions: it.versions.slice().reverse().map((x) => Object.assign({}, x, { canonical: (() => { try { return canon(x).text; } catch { return null; } })() })), uses: [...phuThuoc(it.ref)].filter((r) => r !== it.ref) });
  return o;
}
/** What the catalog itself should sort out. */
function conflicts(user) {
  const ds = Object.values(so.items).filter((x) => !x.replacedBy), out = [];
  const c = new Map(ds.map((x) => { let k; try { k = canon(hienHanh(x) || moiNhat(x)); } catch { k = { text: null, rows: [] }; } return [x.ref, k.text === null ? null : k.text + '|' + k.rows.join('&')]; }));
  for (const a of ds.filter((x) => x.dept)) {
    const cty = ds.find((x) => !x.dept && (tenCua(x).some((t) => tenCua(a).includes(t)) || (c.get(a.ref) && c.get(a.ref) === c.get(x.ref))));
    if (cty) out.push({ kind: 'company', refs: [a.ref, cty.ref], text: `${a.ref} duplicates the company metric ${cty.ref}. Use ${cty.ref} in reports.` });
    for (const b of ds.filter((x) => x.dept && x.ref > a.ref && x.dept !== a.dept)) {
      if (c.get(a.ref) && c.get(a.ref) === c.get(b.ref)) out.push({ kind: 'promote', refs: [a.ref, b.ref], text: `${a.ref} and ${b.ref} use the same calculation. Merge them into one company metric.` });
      else if (a.ref.split('.')[1] === b.ref.split('.')[1]) out.push({ kind: 'twins', refs: [a.ref, b.ref], text: `${a.ref} and ${b.ref} have the same short name but different calculations. Always use the full name.` });
    }
  }
  return out;
}
function list(user) {
  const u = usage();
  return { metrics: Object.values(so.items).map((x) => Object.assign(shape(user, x), { reports: (u.use[x.ref] || []).filter((r) => ctx.canSee(user, r.id)).length })).sort((a, b) => (a.dept === b.dept ? (a.name < b.name ? -1 : 1) : a.dept < b.dept ? -1 : 1)),
    depts: Object.values(so.depts).map((d) => ({ id: d.id, name: d.name, owners: ctx.isAdmin(user) || chuPhong(user, d.id) ? d.owners : undefined, mine: chuPhong(user, d.id) })),
    conflicts: conflicts(user), reports: u.open.filter((x) => ctx.canSee(user, x.report)), log: ctx.isAdmin(user) ? so.log.slice(0, 50) : [], isAdmin: ctx.isAdmin(user) };
}
function get(user, ref) {
  const it = so.items[String(ref || '').split('@')[0]]; if (!it) throw sai(`Metric "${String(ref).slice(0, 60)}" not found in the catalog.`);
  return Object.assign(shape(user, it, true), { reports: (usage().use[it.ref] || []).filter((r) => ctx.canSee(user, r.id)) });
}

// ── calculating (metrics defined on a model) ────────────────────────────────────────────────────
/** The numbers a list of references needs at the source: → Map ref → version */
function la(refs) {
  const m = new Map(), di = (r) => {
    const it = so.items[r]; if (!it) throw sai(`Metric "${r}" not found in the catalog.`);
    if (it.replacedBy) return di(it.replacedBy);
    const v = hienHanh(it) || moiNhat(it);
    if (v.kind === 'derived') refsOf(v).forEach(di); else m.set(r, v);
  };
  refs.forEach(di); return m;
}
async function query(user, b) {
  const refs = (Array.isArray(b.metrics) ? b.metrics : [b.metrics]).filter(Boolean).map((r) => String(r).split('@')[0].toLowerCase()).slice(0, 8);
  if (!refs.length) throw sai('Specify at least one metric.');
  const by = (Array.isArray(b.by) ? b.by : []).slice(0, 4).map((x) => (typeof x === 'string' ? { col: x } : { col: String(x.field || x.col || ''), level: x.level || undefined }));
  const need = la(refs), rows = new Map(), drafts = refs.filter((r) => so.items[r] && !hienHanh(so.items[r]));
  if (need.size > 8) throw sai('These metrics require more than 8 source queries. Request fewer metrics.');
  for (const [r, v] of need) {
    if (v.kind !== 'model') throw sai(`${r} is defined as a SQL expression. It can be compared with reports but not calculated. Define it on a model to query its values.`);
    const kq = await ctx.models.mcp.query(user, { model: v.model, spec: { dims: by, measures: [{ expr: v.expr }], filters: (v.filters || []).concat(Array.isArray(b.filters) ? b.filters : []), limit: 500 } });
    if (kq.truncated) throw sai('The result exceeds 500 rows. Add a filter or use a broader breakdown.');
    kq.rows.forEach((x) => { const k = JSON.stringify(x.slice(0, by.length)); if (!rows.has(k)) rows.set(k, { k: x.slice(0, by.length), v: {} }); rows.get(k).v[r] = x[by.length] === null ? null : Number(x[by.length]); });
  }
  const tinh = (r, v) => {
    const it = so.items[r], goc = it.replacedBy ? so.items[it.replacedBy] : it, d = hienHanh(goc) || moiNhat(goc);
    if (d.kind !== 'derived') return v[goc.ref] === undefined ? null : v[goc.ref];
    const w = (n) => { switch (n.t) { case 'agg': return tinh(n.col, v); case 'num': return n.v; case 'neg': { const a = w(n.a); return a === null ? null : -a; } case 'fn': { const a = w(n.a); if (a === null) return null; return n.fn === 'abs' ? Math.abs(a) : Math.round(a * 10 ** (n.n || 0)) / 10 ** (n.n || 0); }
      case 'op': { const a = w(n.a), c = w(n.b); if (a === null || c === null) return null; return n.op === '+' ? a + c : n.op === '-' ? a - c : n.op === '*' ? a * c : c === 0 ? null : a / c; } } return null; };
    return w(dichDan(d.expr));
  };
  return { columns: by.map((d) => d.col + (d.level ? ` (${d.level})` : '')).concat(refs), rows: [...rows.values()].map((x) => x.k.concat(refs.map((r) => tinh(r, x.v)))), uses_draft: drafts.length ? drafts : undefined };
}
/** SQL of certified numbers for a report's package: the AI copies it instead of writing its own. */
function sql(user, b) {
  const refs = (Array.isArray(b.metrics) ? b.metrics : [b.metrics]).filter(Boolean).map((r) => String(r).split('@')[0].toLowerCase()).slice(0, 12);
  const by = (Array.isArray(b.by) ? b.by : []).slice(0, 6).map((x) => (typeof x === 'string' ? { col: x } : { col: String(x.field || x.col || ''), level: x.level || undefined }));
  const need = [...la(refs)], v0 = need[0] && need[0][1];
  if (!need.length) throw sai('Specify at least one metric.');
  if (need.some(([, v]) => v.kind !== 'model')) return { expressions: need.map(([r, v]) => ({ metric: r, expression: v.expr, keep_only: v.rows || v.filters || [] })), next: 'Write the SQL with exactly these expressions and conditions.' };
  if (need.some(([, v]) => v.model !== v0.model || JSON.stringify(v.filters || []) !== JSON.stringify(v0.filters || []))) throw sai('These metrics use different models or filters. Request them one at a time and use a separate query for each.');
  const m = ctx.models.find(user, v0.model); if (!m) throw sai(`The model "${v0.modelName}" is not shared with you (Build).`);
  const Q = require('./query/sql.js'), t = ctx.connectors.loai(m.source.conn), cot = Q.cotModel(m);
  // a ratio travels as its two parts and an average as sum and count: the page divides after filtering
  const meas = [], seen = new Map(), ten = (fn, c) => `${c}${fn === 'sum' ? '' : '_' + fn}`.toLowerCase().replace(/[^a-z0-9_]+/g, '_').slice(0, 40);
  const formula = {};
  const lay = (fn, col) => { const k = `${fn}|${col || ''}`; if (!seen.has(k)) { seen.set(k, ten(fn, col || 'rows')); meas.push(col ? { fn, col } : { fn: 'count' }); } return { t: 'agg', fn: fn === 'min' || fn === 'max' ? fn : 'sum', col: seen.get(k) }; };
  const doi = (n) => (!n ? n : n.t === 'agg' ? (n.fn === 'avg' ? { t: 'op', op: '/', a: lay('sum', n.col), b: lay('count', n.col) } : lay(n.fn, n.col)) : n.t === 'calc' ? doi(n.ast) : Object.assign({}, n, { a: doi(n.a), b: doi(n.b) }));
  for (const [r, v] of need) formula[r] = M.text(doi(E.parse(v.expr, Q.resolver(m, []))));
  // numbers built on others: their parts are in the same SQL, so the whole formula can be written out
  const ghepLai = (r) => { const d = hienHanh(so.items[r]) || moiNhat(so.items[r]); if (d.kind !== 'derived') return formula[r]; const w = (n) => (!n ? n : n.t === 'agg' ? E.parse(ghepLai(n.col), (x) => ({ kind: 'col', name: x, type: 'number' })) : Object.assign({}, n, { a: w(n.a), b: w(n.b) })); return M.text(w(dichDan(d.expr))); };
  const c = Q.compileView(t, ctx.connectors.cauHinh(m.source.conn), m, { dims: by, measures: meas, filters: v0.filters || [] }, { scope: null, grain: true, relPh: true,
    names: { dims: by.map((d) => { const x = cot.get(String(d.col).toLowerCase()); return ((x && x.name) || d.col) + (d.level ? `_${d.level}` : ''); }), measures: [...seen.values()] } });
  return { connection: m.source.conn, sql: c.sql, formulas: refs.map((r) => ({ metric: `${r}@${(hienHanh(so.items[r]) || moiNhat(so.items[r])).n}`, formula: ghepLai(r) })),
    next: 'Use this SQL in queries/*.sql and these formulas in "model.metrics". Add the date condition plan_refresh gives you to its WHERE; change nothing else in it. A COUNT DISTINCT column needs "notAcross".' };
}

// ── routes ──────────────────────────────────────────────────────────────────────────────────────
function api(req, res, url, user) {
  const p = url.pathname;
  if (req.method === 'GET' && p === '/_catalog.client.js') {
    res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-cache' });
    res.end(fs.readFileSync(path.join(__dirname, 'catalog.client.js'))); return true;
  }
  if (!p.startsWith('/_metrics/')) return false;
  const json = (code, o) => { res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); res.end(JSON.stringify(o)); };
  if (!mayRead(user)) { json(403, { error: 'Edit access to at least one report is required to open the catalog.' }); return true; }
  const loi = (e) => json(e && (e.user || e.tool) ? 422 : 500, { error: String((e && e.message) || e).slice(0, 600) });
  const viec = p.slice(10);
  if (req.method === 'GET') {
    try { if (viec === 'list') json(200, list(user)); else if (viec === 'get') json(200, get(user, url.searchParams.get('ref'))); else json(404, { error: 'not found' }); } catch (e) { loi(e); }
    return true;
  }
  if (req.method !== 'POST') { json(405, { error: 'Method not allowed.' }); return true; }
  if (!/^application\/json/i.test(req.headers['content-type'] || '')) { json(415, { error: 'JSON only.' }); return true; }
  ctx.docBody(req, 60000).then(async (b) => {
    if (!b) return json(400, { error: 'Invalid request.' });
    if (viec === 'save') { const it = save(user, b); quen(); return json(200, get(user, it.ref)); }
    if (viec === 'certify') { certify(user, String(b.ref), b.n); quen(); return json(200, get(user, b.ref)); }
    if (viec === 'promote') { const it = promote(user, String(b.ref), b.id); quen(); return json(200, get(user, it.ref)); }
    if (viec === 'dept') return json(200, saveDept(user, b));
    if (viec === 'drop') {
      const it = so.items[String(b.ref)]; if (!it) throw sai('Metric not found.');
      const v = moiNhat(it);
      if (v.status !== 'draft') throw sai('Only a draft can be discarded. Certified versions remain in the history.');
      if (!certifies(user, it.dept) && v.by !== mail(user.email)) throw sai('Only the author, a department owner or an admin can discard a draft.');
      it.versions.pop(); if (!it.versions.length) delete so.items[it.ref]; ghi(); quen();
      return json(200, { ok: true, left: it.versions.length });
    }
    if (viec === 'query') return json(200, await query(user, b));
    json(404, { error: 'not found' });
  }).catch(loi);
  return true;
}

module.exports = { init, api, mayRead, list, get, save, certify, promote, saveDept, review, query, sql, usage, quen, ghiXuLy, certifies, _canonText: canonText, _canonRow: canonRow };
