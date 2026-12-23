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
const { jsonTo, mail } = require('./http-util.js');

let ctx = null;            // { DATA, isAdmin, isGuest, models, connectors, canEditAny, reports(), reportView(id), note, checks: { statusOf, certified, moved, gone } (references.js) }
let book = { depts: {}, items: {}, log: [] };
const bookFile = () => path.join(ctx.DATA, 'metrics.json');
const fail = (m) => { const e = new Error(m); e.user = true; return e; };
const NAME = /^[a-z][a-z0-9_]{0,39}$/, DEPT = /^[a-z][a-z0-9_]{0,29}$/;
const MAX_ITEMS = 1000, MAX_VERSIONS = 50;

function init(c) {
  ctx = c;
  try { const x = JSON.parse(fs.readFileSync(bookFile(), 'utf8')); book = { depts: x.depts || {}, items: x.items || {}, log: x.log || [] }; } catch { book = { depts: {}, items: {}, log: [] }; }
}
/** The reference figures (references.js) follow what happens to a metric. */
const tell = (what, ...a) => { if (ctx.checks) try { ctx.checks[what](...a); } catch (e) { console.log(`[metrics] reference figures: ${e.message}`); } };
function saveBook() { const t = bookFile() + '.tmp-' + process.pid; fs.writeFileSync(t, JSON.stringify(book), { mode: 0o600 }); fs.renameSync(t, bookFile()); }

// ── who may do what ─────────────────────────────────────────────────────────────────────────────
const isGuest = (u) => !u || !u.email || !!(ctx.isGuest && ctx.isGuest(u));
const isDeptOwner = (u, d) => !isGuest(u) && !!book.depts[d] && (book.depts[d].owners || []).includes(mail(u.email));
const certifies = (u, dept) => !isGuest(u) && (ctx.isAdmin(u) || (!!dept && isDeptOwner(u, dept)));
/** Definitions name tables and columns: for the people who build reports, not for every reader. */
const mayRead = (u) => !isGuest(u) && (ctx.isAdmin(u) || ctx.canEditAny(u) || Object.keys(book.depts).some((d) => isDeptOwner(u, d)));

// ── one definition, written one way ─────────────────────────────────────────────────────────────
const plainText = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase().replace(/[^a-z0-9%]+/g, ' ').trim();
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
const wrapAgg = (fn, x) => (fn === 'countd' ? `count(distinct${x})` : `${fn}(${x})`);
/** How the columns of a model are written at the source: the column itself, or the expression of the model's own SELECT. */
function sourceCols(m) {
  const by = new Map();
  let outs = new Map();
  if (m.source.kind === 'sql') { const r = L.read(m.source.sql, ctx.connectors.typeOf(m.source.conn)); if (r.ok) outs = new Map(r.outputs.map((o) => [o.name.toLowerCase(), o.expr])); }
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
    const s = new Set(seen || []), ast = translate(v.expr), part = new Map();
    for (const ref of E.columnsOf(ast)) { const c = !s.has(ref) && book.items[ref] && (currentVersion(book.items[ref]) || newest(book.items[ref])); part.set(ref, c ? canon(c, [...s, ref]) : { text: null, rows: [], tables: [] }); }
    // parts that keep the same rows read like one calculation on those rows; parts that do not cannot be one query
    const ks = [...part.values()], sameFilter = ks.every((k) => k.rows.join('&') === ks[0].rows.join('&'));
    return { text: canonAst(ast, (fn, ref) => { const k = part.get(ref); return k.text === null ? null : sameFilter ? k.text : `{${k.text}|${k.rows.join('&')}}`; }), rows: sameFilter ? ks[0].rows : [], tables: [...new Set(ks.flatMap((k) => k.tables))], mixed: !sameFilter };
  }
  const m = ctx.models.get(v.model);
  if (!m) return { text: null, rows: [], tables: [] };
  const by = sourceCols(m);
  const Q = require('./query/sql.js');
  const ast = E.parse(v.expr, Q.resolver(m, []));
  return { text: canonAst(ast, (fn, col) => wrapAgg(fn, col ? by.get(col) || canonText(col) : '*')),
    rows: (v.filters || []).map((f) => filterText(f, by.get(f.col) || canonText(f.col))).sort(),
    tables: m.source.kind === 'sql' ? [] : [String(m.source.table).toLowerCase()].concat((m.joins || []).map((j) => String(j.table).toLowerCase())) };
}
/** A derived formula: [ref] stands alone. Parsed with every reference as a leaf «agg» so one tree type is enough. */
function translate(expr) {
  const refs = [];
  const src = String(expr || '').replace(/\[([^\]]+)\]/g, (a, n) => { refs.push(n.trim().toLowerCase()); return `MAX([${n}])`; });
  if (/\b(SUM|AVG|MIN|MAX|COUNT|COUNTD)\s*\(/i.test(String(expr || ''))) throw fail('A metric based on other metrics can use only their names, e.g. [net_revenue] / [orders]. To aggregate a column, define the metric on a model.');
  if (!refs.length) throw fail('Reference at least one metric, e.g. [net_revenue] / [orders].');
  return E.parse(src, (n) => ({ kind: 'col', name: n.trim().toLowerCase(), type: 'number' }));
}
const refsOf = (v) => (v.kind === 'derived' ? [...new Set(E.columnsOf(translate(v.expr)))] : []);

const currentVersion = (it) => it.versions.filter((v) => v.status === 'certified').pop() || null;
/** Is «net_revenue@3» a definition somebody certified? For people who may not open the catalog: a yes or no, nothing else. */
function isCertified(ref) { const [r, n] = String(ref || '').split('@'), it = Object.hasOwn(book.items, r) ? book.items[r] : null, v = it && it.versions.find((x) => x.n === Number(n)); return !!v && ['certified', 'earlier'].includes(v.status); }
const newest = (it) => it.versions[it.versions.length - 1];
const statusOf = (it) => (it.replacedBy ? 'replaced' : currentVersion(it) ? 'certified' : 'draft');

// ── checking a definition before it is kept ─────────────────────────────────────────────────────
const namesOf = (it) => [it.ref.split('.').pop().replace(/_/g, ' '), it.name].concat(it.aliases || []).map(plainText).filter(Boolean);
function readVersion(user, b) {
  const kind = ['model', 'sql', 'derived'].includes(b.kind) ? b.kind : b.model ? 'model' : 'derived';
  const expr = String(b.expr || '').trim().slice(0, 2000);
  if (!expr) throw fail('Enter a formula.');
  const v = { kind, expr, note: String(b.note || '').trim().slice(0, 300), by: mail(user.email), at: Date.now(), status: 'draft' };
  if (kind === 'model') {
    const m = ctx.models.find(user, b.model);
    if (!m) throw fail('Select a model that you have access to (Explore → Models).');
    const Q = require('./query/sql.js'), colsOf = Q.modelCols(m);
    try { E.parse(expr, Q.resolver(m, [])); } catch (e) { throw fail(`Formula: ${e.message}`); }
    v.model = m.id; v.modelName = m.name;
    v.filters = (Array.isArray(b.filters) ? b.filters : []).slice(0, 10).map((f) => {
      const c = colsOf.get(String((f && f.col) || '').toLowerCase());
      if (!c) throw fail(`The model "${m.name}" has no field "${String((f && f.col) || '').slice(0, 60)}".`);
      if (!['in', 'notin', 'gte', 'lte', 'contains', 'isnull', 'notnull'].includes(f.op)) throw fail(`"${c.label || c.name}": select a valid condition (is one of, is not one of, at least, at most, contains, is empty, is not empty).`);
      const values = (Array.isArray(f.values) ? f.values : []).map((x) => (typeof x === 'number' ? x : String(x).slice(0, 200))).slice(0, 100);
      if (/^(in|notin)$/.test(f.op) && !values.length) throw fail(`"${c.label || c.name}": enter at least one value.`);
      return Object.assign({ col: c.name, op: f.op }, /^(in|notin)$/.test(f.op) ? { values } : f.value !== undefined ? { value: f.value } : {});
    });
  } else if (kind === 'sql') {
    if (/;|--|\/\*/.test(expr)) throw fail('Enter one expression, e.g. SUM(fact_sales.net_amount), without comments or semicolons.');
    v.rows = (Array.isArray(b.rows) ? b.rows : []).map((x) => String(x).trim().slice(0, 300)).filter(Boolean).slice(0, 10);
  }
  return v;
}
/** Everything that stops a definition. it = the item as it would be; v = the version being added or certified. */
function checkDefinition(it, v) {
  const mine = namesOf(it), others = Object.values(book.items).filter((x) => x.ref !== it.ref && !x.replacedBy);
  for (const x of others) {
    const clash = namesOf(x).find((n) => mine.includes(n));
    if (!clash) continue;
    if (!x.dept) throw fail(`"${clash}" is already the name of the company metric ${x.ref} ("${x.name}"). Use that metric${it.dept ? `, or rename this metric and describe the difference` : ''}.`);
    if (x.dept === it.dept) throw fail(`"${clash}" is already used by ${x.ref} ("${x.name}") in this department.`);
  }
  for (const r of refsOf(v)) {
    const x = book.items[r];
    if (!x) throw fail(`Metric "${r}" not found in the catalog.`);
    if (!it.dept && x.dept) throw fail(`A company metric cannot be based on ${r}, which is a department metric. Promote ${r} to a company metric first.`);
    if (r === it.ref || dependsOn(r).has(it.ref)) throw fail(`Circular reference: ${it.ref} refers to itself through ${r}.`);
  }
  const c = canon(v);
  if (c.text !== null) for (const x of others) {
    const h = currentVersion(x) || (x.dept ? null : newest(x)); if (!h) continue;
    const k = canon(h);
    if (k.text === c.text && k.rows.join('&') === c.rows.join('&') && (!x.dept || x.dept === it.dept || !it.dept)) {
      if (!x.dept) throw fail(`This calculation is identical to the company metric ${x.ref} ("${x.name}"). Use ${x.ref}; "${it.name}" can be added to its other names.`);
      if (x.dept === it.dept) throw fail(`This calculation is identical to ${x.ref} ("${x.name}").`);
    }
  }
  if (it.variantOf) {
    const parent = book.items[it.variantOf];
    if (!parent) throw fail(`The metric "${it.variantOf}" selected in "Differs from" was not found.`);
    if (!it.differs) throw fail(`Describe the difference from ${it.variantOf}, e.g. "Excludes closed stores".`);
  }
}
function dependsOn(ref, seen) {
  seen = seen || new Set(); const it = book.items[ref]; if (!it || seen.has(ref)) return seen;
  seen.add(ref); it.versions.slice(-1).concat(currentVersion(it) || []).forEach((v) => { try { refsOf(v).forEach((r) => dependsOn(r, seen)); } catch { /* an old text */ } });
  return seen;
}

// ── writing ─────────────────────────────────────────────────────────────────────────────────────
function save(user, b) {
  if (!mayRead(user)) throw fail('Edit access to at least one report is required to propose a metric.');
  const dept = String(b.dept || '').toLowerCase(), isNew = !b.ref;
  let it;
  if (isNew) {
    if (dept && !book.depts[dept]) throw fail('Department not found.');
    const id = String(b.id || '').toLowerCase().trim();
    if (!NAME.test(id)) throw fail('The short name can contain only lowercase letters, digits and _, e.g. net_revenue.');
    const ref = dept ? `${dept}.${id}` : id;
    if (book.items[ref]) throw fail(`${ref} already exists. Add a new version to it.`);
    if (Object.keys(book.items).length >= MAX_ITEMS) throw fail(`The catalog limit of ${MAX_ITEMS} metrics has been reached.`);
    it = { ref, dept, versions: [], created: Date.now(), by: mail(user.email), aliases: [] };
  } else {
    const existing = book.items[String(b.ref)]; if (!existing) throw fail('Metric not found.');
    it = JSON.parse(JSON.stringify(existing));
  }
  const q = certifies(user, it.dept);
  // Name, meaning and other names describe the number people already agreed on: its owner changes them.
  if (isNew || q || !currentVersion(it)) {
    const t = (k, n) => { if (b[k] !== undefined) it[k] = String(b[k]).trim().slice(0, n); };
    t('name', 80); t('desc', 400); t('owner', 120); t('differs', 300); t('variantOf', 80); t('unit', 20);
    if (b.aliases !== undefined) it.aliases = [...new Set((Array.isArray(b.aliases) ? b.aliases : String(b.aliases).split(/[,;\n]/)).map((x) => String(x).trim().slice(0, 60)).filter(Boolean))].slice(0, 20);
    if (b.format !== undefined) it.format = ['number', 'money', 'pct'].includes(b.format) ? b.format : 'number';
    if (b.good !== undefined) it.good = ['up', 'down'].includes(b.good) ? b.good : '';
  }
  if (!it.name) throw fail('Enter a metric name.');
  if (b.expr !== undefined) {
    const v = readVersion(user, b), existing = newest(it);
    const same = existing && existing.kind === v.kind && existing.expr === v.expr && JSON.stringify(existing.filters || existing.rows || []) === JSON.stringify(v.filters || v.rows || []) && existing.model === v.model;
    if (!same) {
      if (it.versions.length >= MAX_VERSIONS) throw fail('The version limit of this metric has been reached.');
      // a draft nobody certified is replaced by the next one of the same person; a certified version stays as it is
      if (existing && existing.status === 'draft' && existing.by === v.by) it.versions.pop();
      v.n = (it.versions.reduce((n, x) => Math.max(n, x.n), 0)) + 1;
      it.versions.push(v);
    }
  }
  if (!it.versions.length) throw fail('Enter a formula.');
  checkDefinition(it, newest(it));
  it.updated = Date.now();
  book.items[it.ref] = it; saveBook();
  return it;
}
function certify(user, ref, n) {
  const it = book.items[ref]; if (!it) throw fail('Metric not found.');
  if (!certifies(user, it.dept)) throw fail(it.dept ? `Only an owner of ${book.depts[it.dept].name} or an admin can certify this metric.` : 'Only an admin can certify a company metric.');
  const v = it.versions.find((x) => x.n === Number(n)); if (!v) throw fail('Version not found.');
  if (it.replacedBy) throw fail(`This metric was replaced by ${it.replacedBy}.`);
  if (v.status === 'certified') return it;
  checkDefinition(it, v);
  for (const r of refsOf(v)) if (!currentVersion(book.items[r])) throw fail(`${r} is not certified. Certify it first.`);
  it.versions.forEach((x) => { if (x.status === 'certified') x.status = 'earlier'; });
  Object.assign(v, { status: 'certified', certifiedBy: mail(user.email), certifiedAt: Date.now() });
  it.updated = Date.now(); saveBook(); tell('certified', ref);
  return it;
}
/** A department's number becomes a company number; the old name stays readable and points to the new one. */
function promote(user, ref, id) {
  const it = book.items[ref]; if (!it || !it.dept) throw fail('Select a department metric.');
  if (!ctx.isAdmin(user)) throw fail('Only an admin can create a company metric.');
  id = String(id || ref.split('.').pop()).toLowerCase();
  if (!NAME.test(id)) throw fail('The short name can contain only lowercase letters, digits and _, e.g. net_revenue.');
  if (book.items[id]) throw fail(`${id} already exists.`);
  const v = Object.assign({}, currentVersion(it) || newest(it), { n: 1, status: 'draft', by: mail(user.email), at: Date.now(), note: `From ${ref}` });
  const isNew = Object.assign({}, it, { ref: id, dept: '', versions: [v], created: Date.now(), by: mail(user.email), variantOf: '', differs: '' });
  it.replacedBy = id;
  try { checkDefinition(isNew, v); } catch (e) { delete it.replacedBy; throw e; }
  book.items[id] = isNew; saveBook(); tell('moved', ref, id);
  return certify(user, id, 1);
}
function saveDept(user, b) {
  if (!ctx.isAdmin(user)) throw fail('Only an admin can manage departments.');
  const id = String(b.id || '').toLowerCase().trim();
  if (!DEPT.test(id)) throw fail('The short name of a department can contain only lowercase letters, digits and _, e.g. marketing.');
  const owners = [...new Set((Array.isArray(b.owners) ? b.owners : String(b.owners || '').split(/[\s,;]+/)).map(mail).filter(Boolean))].slice(0, 50);
  const bad = owners.find((o) => !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(o)); if (bad) throw fail(`"${bad.slice(0, 60)}" is not a valid email address.`);
  book.depts[id] = { id, name: String(b.name || id).trim().slice(0, 60), owners }; saveBook();
  return book.depts[id];
}

// ── a report next to the catalog ──────────────────────────────────────────────────────────────
/** A number of a report as the source calculates it. view = reportmodel.view(); ast from its own formula. */
function canonReport(x, rv) {
  const outs = new Map(); let known = true;
  x.queries.forEach((l) => { const q = rv.queries.find((y) => y.label === l); if (q && q.read && q.read.ok) q.read.outputs.forEach((o) => { if (!outs.has(o.name.toLowerCase())) outs.set(o.name.toLowerCase(), o); }); else known = false; });
  const text = canonAst(rv.comp.ast(x.id), (fn, col) => {
    const o = outs.get(String(col).toLowerCase()); if (!o) return null;
    const e = canonText(o.expr);
    // the page adds up what the query already added up (or takes the one value of a row): the same number
    if ((fn === 'sum' && (o.kind === 'sum' || o.kind === 'distinct')) || ((fn === 'max' || fn === 'min') && o.kind !== 'plain')) return e;
    return wrapAgg(fn, e);
  });
  const qs = rv.queries.filter((q) => x.queries.includes(q.label) && q.read && q.read.ok);
  const rows = [...new Set(qs.flatMap((q) => q.read.filters.filter((f) => f.value).map((f) => canonRow(f.text))))].sort();
  return { text: known ? text : null, rows, tables: [...new Set(qs.flatMap((q) => q.read.tables.map((t) => t.key.split('.').pop())))], shown: x.source.map((s) => s.text).join(' · ') };
}
/** → { same: true | false | null, why: [] } */
function compare(b, v) {
  const k = canon(v), why = [];
  if (b.text === null || k.text === null || k.mixed) return { same: null, why: ['One of the two calculations could not be analyzed.'] };
  if (b.text !== k.text) why.push(`Report calculation: ${b.text}. Catalog calculation: ${k.text}.`);
  else if (k.tables.length && b.tables.length && !b.tables.some((t) => k.tables.includes(t))) why.push(`Report tables: ${b.tables.join(', ')}. Catalog tables: ${k.tables.join(', ')}.`);
  const missing = k.rows.filter((r) => !b.rows.includes(r)), extra = b.rows.filter((r) => !k.rows.includes(r));
  if (missing.length) why.push(`Missing filter: ${missing.join(' and ')}.`);
  if (extra.length) why.push(`Additional filter: ${extra.join(' and ')}.`);
  return { same: !why.length, why };
}
/**
 * The numbers of one report against the catalog.
 * rv = { metrics (reportmodel.view), comp, queries: [{ label, read }] }
 * → [{ id, name, ref, state, block, text, why }]   state: ok · link · differs · name · variant · draft · newer · unknown · replaced · unread
 */
function review(rv) {
  const out = [], all = Object.values(book.items).filter((x) => !x.replacedBy);
  for (const x of (rv && rv.metrics) || []) {
    const b = canonReport(x, rv), add = (state, ref, text, o) => out.push(Object.assign({ id: x.id, name: x.name, ref, state, block: false, text, why: [] }, o));
    if (x.metric) {
      const [ref, n] = x.metric.split('@'), it = book.items[ref];
      if (!it) { add('unknown', ref, `"${x.name}" refers to ${ref}, which is not in the catalog.`, { block: true }); continue; }
      if (it.replacedBy) { add('replaced', ref, `${ref} was replaced by ${it.replacedBy}.`); continue; }
      const h = currentVersion(it), v = n ? it.versions.find((y) => y.n === Number(n)) : h || newest(it);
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
function logDecision(id, user, reason, ds) { book.log.unshift({ at: Date.now(), report: id, by: mail(user.email), reason: String(reason).slice(0, 300), items: ds.map((x) => ({ name: x.name, ref: x.ref, text: x.text })) }); book.log = book.log.slice(0, 300); saveBook(); }

// ── reading ─────────────────────────────────────────────────────────────────────────────────────
let memo = { at: 0, v: null };
const KEEP_MS = process.env.NODE_ENV === 'test' ? 0 : 30000;
/** ref → [{ id, title, version, state }] of every published report that describes its numbers. Kept for 30 s. */
function usage() {
  if (memo.v && Date.now() - memo.at < KEEP_MS) return memo.v;
  const use = {}, open = [];
  for (const r of ctx.reports()) {
    let ds = []; try { ds = review(ctx.reportView(r.id)); } catch { continue; }
    ds.forEach((x) => {
      if (x.ref && x.state !== 'link') (use[x.ref] = use[x.ref] || []).push({ id: r.id, code: r.code, title: r.title, state: x.state, name: x.name });
      if (!['ok', 'variant'].includes(x.state)) open.push(Object.assign({ report: r.id, code: r.code, title: r.title }, x));
    });
  }
  return (memo = { at: Date.now(), v: { use, open } }).v;
}
const forget = () => { memo = { at: 0, v: null }; };
function shape(user, it, full) {
  const h = currentVersion(it), v = h || newest(it), q = certifies(user, it.dept);
  const o = { ref: it.ref, dept: it.dept, name: it.name, desc: it.desc || '', aliases: it.aliases || [], format: it.format || 'number', good: it.good || '', owner: it.owner || '', status: statusOf(it),
    version: v.n, kind: v.kind, expr: v.expr, variantOf: it.variantOf || '', differs: it.differs || '', replacedBy: it.replacedBy || '', updated: it.updated || it.created, pending: newest(it).status === 'draft' && !!h, canCertify: q, reference: ctx.checks ? ctx.checks.statusOf(it.ref) : { check: 'none' } };
  if (full) Object.assign(o, { by: it.by, versions: it.versions.slice().reverse().map((x) => Object.assign({}, x, { canonical: (() => { try { return canon(x).text; } catch { return null; } })() })), uses: [...dependsOn(it.ref)].filter((r) => r !== it.ref) });
  return o;
}
/** What the catalog itself should sort out. */
function conflicts(user) {
  const ds = Object.values(book.items).filter((x) => !x.replacedBy), out = [];
  const c = new Map(ds.map((x) => { let k; try { k = canon(currentVersion(x) || newest(x)); } catch { k = { text: null, rows: [] }; } return [x.ref, k.text === null ? null : k.text + '|' + k.rows.join('&')]; }));
  for (const a of ds.filter((x) => x.dept)) {
    const companyMatch = ds.find((x) => !x.dept && (namesOf(x).some((t) => namesOf(a).includes(t)) || (c.get(a.ref) && c.get(a.ref) === c.get(x.ref))));
    if (companyMatch) out.push({ kind: 'company', refs: [a.ref, companyMatch.ref], text: `${a.ref} duplicates the company metric ${companyMatch.ref}. Use ${companyMatch.ref} in reports.` });
    for (const b of ds.filter((x) => x.dept && x.ref > a.ref && x.dept !== a.dept)) {
      if (c.get(a.ref) && c.get(a.ref) === c.get(b.ref)) out.push({ kind: 'promote', refs: [a.ref, b.ref], text: `${a.ref} and ${b.ref} use the same calculation. Merge them into one company metric.` });
      else if (a.ref.split('.')[1] === b.ref.split('.')[1]) out.push({ kind: 'twins', refs: [a.ref, b.ref], text: `${a.ref} and ${b.ref} have the same short name but different calculations. Always use the full name.` });
    }
  }
  return out;
}
function list(user) {
  const u = usage();
  return { metrics: Object.values(book.items).map((x) => Object.assign(shape(user, x), { reports: (u.use[x.ref] || []).filter((r) => ctx.canSee(user, r.id)).length })).sort((a, b) => (a.dept === b.dept ? (a.name < b.name ? -1 : 1) : a.dept < b.dept ? -1 : 1)),
    depts: Object.values(book.depts).map((d) => ({ id: d.id, name: d.name, owners: ctx.isAdmin(user) || isDeptOwner(user, d.id) ? d.owners : undefined, mine: isDeptOwner(user, d.id) })),
    conflicts: conflicts(user), reports: u.open.filter((x) => ctx.canSee(user, x.report)), log: ctx.isAdmin(user) ? book.log.slice(0, 50) : [], isAdmin: ctx.isAdmin(user) };
}
function get(user, ref) {
  const it = book.items[String(ref || '').split('@')[0]]; if (!it) throw fail(`Metric "${String(ref).slice(0, 60)}" not found in the catalog.`);
  return Object.assign(shape(user, it, true), { reports: (usage().use[it.ref] || []).filter((r) => ctx.canSee(user, r.id)) });
}

// ── calculating (metrics defined on a model) ────────────────────────────────────────────────────
/** The numbers a list of references needs at the source: → Map ref → version */
function leavesOf(refs) {
  const m = new Map(), walk = (r) => {
    const it = book.items[r]; if (!it) throw fail(`Metric "${r}" not found in the catalog.`);
    if (it.replacedBy) return walk(it.replacedBy);
    const v = currentVersion(it) || newest(it);
    if (v.kind === 'derived') refsOf(v).forEach(walk); else m.set(r, v);
  };
  refs.forEach(walk); return m;
}
/** The value of a number from the values of its leaves: { ref: number | null }. */
function evaluate(r, v) {
  const it = book.items[r], parent = it.replacedBy ? book.items[it.replacedBy] : it, d = currentVersion(parent) || newest(parent);
  if (d.kind !== 'derived') return v[parent.ref] === undefined ? null : v[parent.ref];
  const w = (n) => { switch (n.t) { case 'agg': return evaluate(n.col, v); case 'num': return n.v; case 'neg': { const a = w(n.a); return a === null ? null : -a; } case 'fn': { const a = w(n.a); if (a === null) return null; return n.fn === 'abs' ? Math.abs(a) : Math.round(a * 10 ** (n.n || 0)) / 10 ** (n.n || 0); }
    case 'op': { const a = w(n.a), c = w(n.b); if (a === null || c === null) return null; return n.op === '+' ? a + c : n.op === '-' ? a - c : n.op === '*' ? a * c : c === 0 ? null : a / c; } } return null; };
  return w(translate(d.expr));
}
/** For references.js: what a number is made of today, by its certified version (the newest when nobody certified one).
 *  null when it is not in the catalog. defs: every definition behind it, so a later look can say which one changed. */
function parts(ref) {
  const it = Object.hasOwn(book.items, ref) ? book.items[ref] : null; if (!it || it.replacedBy) return null;
  const v = currentVersion(it) || newest(it), leaves = [...leavesOf([ref])].map(([r, x]) => ({ ref: r, kind: x.kind, model: x.model || '', modelName: x.modelName || '', expr: x.expr, filters: x.filters || [] }));
  const defs = {}, note = (r) => { const y = book.items[r]; if (!y) return; if (y.replacedBy) return note(y.replacedBy); const d = currentVersion(y) || newest(y); defs[y.ref] = `${d.n}|${d.expr}|${JSON.stringify(d.filters || [])}|${d.model || ''}`; refsOf(d).forEach(note); };
  note(ref);
  return { ref, name: it.name, dept: it.dept, format: it.format || 'number', certified: v.status === 'certified', version: v.n, certifiedAt: v.certifiedAt || 0, leaves, defs };
}
async function query(user, b) {
  const refs = (Array.isArray(b.metrics) ? b.metrics : [b.metrics]).filter(Boolean).map((r) => String(r).split('@')[0].toLowerCase()).slice(0, 8);
  if (!refs.length) throw fail('Specify at least one metric.');
  const by = (Array.isArray(b.by) ? b.by : []).slice(0, 4).map((x) => (typeof x === 'string' ? { col: x } : { col: String(x.field || x.col || ''), level: x.level || undefined }));
  let part = false;                                          // this person sees some of the rows: the answer has to say so
  const need = leavesOf(refs), rows = new Map(), drafts = refs.filter((r) => book.items[r] && !currentVersion(book.items[r]));
  if (need.size > 8) throw fail('These metrics require more than 8 source queries. Request fewer metrics.');
  for (const [r, v] of need) {
    if (v.kind !== 'model') throw fail(`${r} is defined as a SQL expression. It can be compared with reports but not calculated. Define it on a model to query its values.`);
    const result = await ctx.models.mcp.query(user, { model: v.model, spec: { dims: by, measures: [{ expr: v.expr }], filters: (v.filters || []).concat(Array.isArray(b.filters) ? b.filters : []), limit: 500 } });
    if (result.row_level_security) part = true;
    if (result.truncated) throw fail('The result exceeds 500 rows. Add a filter or use a broader breakdown.');
    result.rows.forEach((x) => { const k = JSON.stringify(x.slice(0, by.length)); if (!rows.has(k)) rows.set(k, { k: x.slice(0, by.length), v: {} }); rows.get(k).v[r] = x[by.length] === null ? null : Number(x[by.length]); });
  }
  const off = ctx.checks ? refs.filter((r) => ctx.checks.statusOf(book.items[r].replacedBy || r).check === 'does not match') : [];
  return { columns: by.map((d) => d.col + (d.level ? ` (${d.level})` : '')).concat(refs), rows: [...rows.values()].map((x) => x.k.concat(refs.map((r) => evaluate(r, x.v)))), uses_draft: drafts.length ? drafts : undefined,
    row_level_security: part || undefined, does_not_match_reference: off.length ? off : undefined };
}
/** SQL of certified numbers for a report's package: the AI copies it instead of writing its own. */
function sql(user, b) {
  const refs = (Array.isArray(b.metrics) ? b.metrics : [b.metrics]).filter(Boolean).map((r) => String(r).split('@')[0].toLowerCase()).slice(0, 12);
  const by = (Array.isArray(b.by) ? b.by : []).slice(0, 6).map((x) => (typeof x === 'string' ? { col: x } : { col: String(x.field || x.col || ''), level: x.level || undefined }));
  const need = [...leavesOf(refs)], v0 = need[0] && need[0][1];
  if (!need.length) throw fail('Specify at least one metric.');
  if (need.some(([, v]) => v.kind !== 'model')) return { expressions: need.map(([r, v]) => ({ metric: r, expression: v.expr, keep_only: v.rows || v.filters || [] })), next: 'Write the SQL with exactly these expressions and conditions.' };
  if (need.some(([, v]) => v.model !== v0.model || JSON.stringify(v.filters || []) !== JSON.stringify(v0.filters || []))) throw fail('These metrics use different models or filters. Request them one at a time and use a separate query for each.');
  const m = ctx.models.find(user, v0.model); if (!m) throw fail(`The model "${v0.modelName}" is not shared with you (Build).`);
  const Q = require('./query/sql.js'), t = ctx.connectors.typeOf(m.source.conn), colsOf = Q.modelCols(m);
  // a ratio travels as its two parts and an average as sum and count: the page divides after filtering
  const meas = [], seen = new Map(), words = (fn, c) => `${c}${fn === 'sum' ? '' : '_' + fn}`.toLowerCase().replace(/[^a-z0-9_]+/g, '_').slice(0, 40);
  const formula = {};
  const addPart = (fn, col) => { const k = `${fn}|${col || ''}`; if (!seen.has(k)) { seen.set(k, words(fn, col || 'rows')); meas.push(col ? { fn, col } : { fn: 'count' }); } return { t: 'agg', fn: fn === 'min' || fn === 'max' ? fn : 'sum', col: seen.get(k) }; };
  const rollUp = (n) => (!n ? n : n.t === 'agg' ? (n.fn === 'avg' ? { t: 'op', op: '/', a: addPart('sum', n.col), b: addPart('count', n.col) } : addPart(n.fn, n.col)) : n.t === 'calc' ? rollUp(n.ast) : Object.assign({}, n, { a: rollUp(n.a), b: rollUp(n.b) }));
  for (const [r, v] of need) formula[r] = M.text(rollUp(E.parse(v.expr, Q.resolver(m, []))));
  // numbers built on others: their parts are in the same SQL, so the whole formula can be written out
  const expand = (r) => { const d = currentVersion(book.items[r]) || newest(book.items[r]); if (d.kind !== 'derived') return formula[r]; const w = (n) => (!n ? n : n.t === 'agg' ? E.parse(expand(n.col), (x) => ({ kind: 'col', name: x, type: 'number' })) : Object.assign({}, n, { a: w(n.a), b: w(n.b) })); return M.text(w(translate(d.expr))); };
  const c = Q.compileView(t, ctx.connectors.configOf(m.source.conn), m, { dims: by, measures: meas, filters: v0.filters || [] }, { scope: null, grain: true, relPh: true, utcMin: ctx.models.utcMin ? ctx.models.utcMin() : 0,
    names: { dims: by.map((d) => { const x = colsOf.get(String(d.col).toLowerCase()); return ((x && x.name) || d.col) + (d.level ? `_${d.level}` : ''); }), measures: [...seen.values()] } });
  return { connection: m.source.conn, sql: c.sql, formulas: refs.map((r) => ({ metric: `${r}@${(currentVersion(book.items[r]) || newest(book.items[r])).n}`, formula: expand(r) })),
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
  const json = jsonTo(res);
  if (!mayRead(user)) { json(403, { error: 'Edit access to at least one report is required to open the catalog.' }); return true; }
  const sendError = (e) => json(e && (e.user || e.tool) ? 422 : 500, { error: String((e && e.message) || e).slice(0, 600) });
  const action = p.slice(10);
  if (req.method === 'GET') {
    try { if (action === 'list') json(200, list(user)); else if (action === 'get') json(200, get(user, url.searchParams.get('ref'))); else json(404, { error: 'not found' }); } catch (e) { sendError(e); }
    return true;
  }
  if (req.method !== 'POST') { json(405, { error: 'Method not allowed.' }); return true; }
  if (!/^application\/json/i.test(req.headers['content-type'] || '')) { json(415, { error: 'JSON only.' }); return true; }
  ctx.readBody(req, 60000).then(async (b) => {
    if (!b) return json(400, { error: 'Invalid request.' });
    if (action === 'save') { const it = save(user, b); forget(); return json(200, get(user, it.ref)); }
    if (action === 'certify') { certify(user, String(b.ref), b.n); forget(); return json(200, get(user, b.ref)); }
    if (action === 'promote') { const it = promote(user, String(b.ref), b.id); forget(); return json(200, get(user, it.ref)); }
    if (action === 'dept') return json(200, saveDept(user, b));
    if (action === 'drop') {
      const it = book.items[String(b.ref)]; if (!it) throw fail('Metric not found.');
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
const nameOf = (ref) => (Object.hasOwn(book.items, ref) ? book.items[ref].name : '');
const names = () => Object.values(book.items).filter((x) => !x.replacedBy).map((x) => ({ ref: x.ref, name: x.name })).sort((a, b) => (a.name < b.name ? -1 : 1));
const called = (text) => { const t = plainText(text), it = t && Object.values(book.items).find((x) => !x.replacedBy && namesOf(x).includes(t)); return it ? it.ref : ''; };

module.exports = { init, api, parts, evaluate, isCertified, mayRead, departments, nameOf, names, called, list, get, save, certify, promote, saveDept, review, query, sql, usage, forget, logDecision, certifies, _canonText: canonText, _canonRow: canonRow };
