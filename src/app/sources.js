// sources.js — «where do this report's numbers come from»: the Data tab of a report (the report data model design notes, D1).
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
'use strict';
const fs = require('fs');
const path = require('path');
const exportx = require('./exportx.js');      // rows out of a built report file
const crypto = require('crypto');
const { read } = require('./query/lineage.js');
const E = require('./query/engine.js');
const P = require('./period.js');
const RM = require('./reportmodel.js');
const M = require('./query/metric.js');
const CK = require('./reportchecks.js');
const { PII } = require('./models.js');

let ctx = null;            // { DATA, REPORTS, cockpit, connectors, runtime, rls, isAdmin, pkgDir, note, vnDate }
let so = {};               // sha1(connection + SQL) → { at, dup: ['S01', …], err }
const MAX_BOOK = 3000, WAIT_PUBLISH_MS = 25000, MAX_DEFS = 80;
const tep = () => path.join(ctx.DATA, 'join-checks.json');
const baseOf = (id) => String(id || '').replace(/-preview$/, '');
const sig = (conn, c) => crypto.createHash('sha1').update(conn + '\n' + c.sql + (c.dates ? '\n' + c.dates : '')).digest('hex');
/** A question for the source, and which dates it is about: the same {{from}} means other rows in a report with another range. */
const cau = (sql, dates) => ({ sql, dates: P.DATE_VARS.test(sql) ? dates : '' });

function init(c) {
  ctx = c;
  try { so = JSON.parse(fs.readFileSync(tep(), 'utf8')) || {}; } catch { so = {}; }
}
function ghi() {
  const ks = Object.keys(so);
  if (ks.length > MAX_BOOK) ks.sort((a, b) => so[b].at - so[a].at).slice(MAX_BOOK).forEach((k) => delete so[k]);
  const t = tep() + '.tmp-' + process.pid;
  fs.writeFileSync(t, JSON.stringify(so), { mode: 0o600 });
  fs.renameSync(t, tep());
}

// ── what the package says ───────────────────────────────────────────────────────────────────────
const bo = (s) => s.replace(/\\(u[0-9a-fA-F]{4}|[\s\S])/g, (a, c) => (c[0] === 'u' ? String.fromCharCode(parseInt(c.slice(1), 16)) : c === 'n' ? ' ' : c));
/** Title + definition of each chart, as the builder page writes them for its ⓘ: { …, title: '…', …, def: '…' } */
function definitions(html) {
  const ra = [], re = /\bdef\s*:\s*(?:'((?:\\[\s\S]|[^'\\\n])*)'|"((?:\\[\s\S]|[^"\\\n])*)")/g;
  let m;
  while ((m = re.exec(html)) && ra.length < MAX_DEFS) {
    const truoc = html.slice(Math.max(0, m.index - 1200), m.index);
    const trong = truoc.slice(truoc.lastIndexOf('{') + 1);
    const t = /\btitle\s*:\s*(?:'((?:\\[\s\S]|[^'\\\n])*)'|"((?:\\[\s\S]|[^"\\\n])*)")/.exec(trong);
    const def = bo(m[1] !== undefined ? m[1] : m[2]).trim();
    if (t && def) ra.push({ title: bo(t[1] !== undefined ? t[1] : t[2]).trim().slice(0, 160), def: def.slice(0, 1000) });
  }
  return ra;
}
function docGoi(r, dir) { dir = dir || ctx.pkgDir(r); return docTep((f) => fs.readFileSync(path.join(dir, f), 'utf8')); }
/** The same from files that are not on disk yet (a package an AI is about to send). */
function docFiles(files) { return docTep((f) => { const x = files.find((y) => y.path === f); if (!x) throw new Error(`${f} is missing`); return x.content; }); }
function docTep(doc) {
  const spec = JSON.parse(doc('spec.json').replace(/^\uFEFF/, ''));
  const queries = (spec.queries || []).map((q) => {
    const conn = String(q.connection || ''), loai = conn ? ctx.connectors.loai(conn) : '';
    const o = { label: String(q.label), connection: conn, type: loai, mode: q.mode === 'direct' ? 'direct' : 'import' };
    if (typeof q.file === 'string') {
      o.kind = q.file.endsWith('.sql') ? 'sql' : 'script';
      try { o.text = doc(q.file).replace(/^\uFEFF/, '').slice(0, 200000); } catch { o.text = ''; }
      if (o.kind === 'sql') o.read = read(o.text, loai);
      if (o.read && o.read.ok) {
        const ky = JSON.stringify([spec.period || null, P.windowOf(spec, q)]);
        o.read.joins.forEach((j) => { if (j.check) j.check = { right: cau(j.check.right, ky), left: cau(j.check.left, ky) }; });
        o.vars = (key) => Object.assign(E.placeholders(key), P.declared(spec) ? P.vars(P.range(spec, q, key, Date.now())) : {});
      }
    } else { o.kind = q.range ? 'sheet' : 'url'; o.text = String(q.range || q.path || ''); }
    return o;
  });
  let html = '';
  try { if (spec.builder) html = doc(spec.builder); } catch { /* a page that cannot be read just has no definitions here */ }
  return { spec, html, queries, defs: definitions(html) };
}

// ── one picture from all the queries ────────────────────────────────────────────────────────────
/** What the source answered about one use of a join: n1 | 1n | dup | unknown | unsure | error */
function traLoi(u) {
  if (!u.check) return { state: 'unsure' };
  const p = so[sig(u.conn, u.check.right)];
  if (!p) return { state: 'unknown' };
  if (p.err) return { state: 'error', err: p.err, at: p.at };
  if (!p.dup.length) return { state: 'n1', at: p.at };
  const t = so[sig(u.conn, u.check.left)];
  if (!t) return { state: 'unknown' };
  if (t.err) return { state: 'error', err: t.err, at: t.at };
  return t.dup.length ? { state: 'dup', ex: p.dup, at: t.at } : { state: '1n', at: t.at };
}
function ghep(queries) {
  const tables = new Map(), joins = new Map();
  for (const q of queries) {
    if (!q.read || !q.read.ok) continue;
    for (const t of q.read.tables) {
      const c = tables.get(t.key) || { key: t.key, name: t.name, cols: [], queries: [] };
      t.cols.forEach((x) => { if (!c.cols.some((y) => y.toLowerCase() === x.toLowerCase())) c.cols.push(x); });
      c.queries.push(q.label); tables.set(t.key, c);
    }
    for (const j of q.read.joins) {
      const khoa = (a, b, ca, cb) => [a, b, ca.join(','), cb.join(',')].join('|').toLowerCase();
      let k = khoa(j.left, j.right, j.leftCols, j.rightCols), u = { q: q.label, conn: q.connection, keeps: j.keeps, keepsOf: j.left, as: j.rightAs, check: j.check };
      const nguoc = khoa(j.right, j.left, j.rightCols, j.leftCols);
      if (!joins.has(k) && joins.has(nguoc)) { k = nguoc; u = Object.assign(u, { as: j.leftAs, check: j.check && { right: j.check.left, left: j.check.right } }); }
      if (!joins.has(k)) joins.set(k, { left: j.left, right: j.right, leftCols: j.leftCols, rightCols: j.rightCols, uses: [] });
      joins.get(k).uses.push(u);
    }
  }
  // the last part of a name is enough, unless two tables share it
  const ngan = (n) => n.split('.').pop();
  const ten = [...tables.values()].map((t) => ngan(t.name).toLowerCase());
  tables.forEach((t) => { const n = ngan(t.name); t.short = ten.filter((x) => x === n.toLowerCase()).length > 1 ? t.name.split('.').slice(-2).join('.') : n; });
  const rel = [...joins.values()].map((j) => {
    const tl = j.uses.map(traLoi), co = (s) => tl.find((x) => x.state === s);
    const x = co('dup') || co('error') || co('unknown') || co('unsure') || co('n1') || co('1n');
    const dao = x.state === '1n';                              // the key repeats only on the side it was joined FROM
    const giu = [], boDi = [];
    j.uses.forEach((u) => { const a = u.keeps ? giu : boDi; if (!a.includes(u.q)) a.push(u.q); });
    return { one: dao ? j.left : j.right, many: dao ? j.right : j.left, oneCols: dao ? j.leftCols : j.rightCols, manyCols: dao ? j.rightCols : j.leftCols,
      state: x.state === '1n' || x.state === 'n1' ? 'ok' : x.state, examples: x.ex || [], error: x.err || '', at: x.at || 0,
      from: j.left, to: j.right, keeps: giu, drops: boDi, as: [...new Set(j.uses.map((u) => u.as).filter(Boolean))] };
  });
  return { tables: [...tables.values()], joins: rel };
}
const tepTrong = (mh) => (label) => ((mh && mh.tep) || []).filter((t) => String(t.tep).replace(/\.json$/, '') === label)[0];
/** The declared numbers next to the SQL (reportmodel.view), with what metrics.js needs to compare them with the catalog. */
function xem(g, mh) {
  const tepCua = tepTrong(mh);
  const qs = g.queries.map((q) => { const t = tepCua(q.label), rows = t && (t.bo || []).filter((b) => b.ten === 'rows')[0]; return { label: q.label, read: q.read || null, columns: rows ? rows.cot || [] : [] }; });
  return Object.assign(RM.view(g.spec, qs, g.html), { comp: M.compile((g.spec.model || {}).metrics, (g.spec.model || {}).columns), queries: qs });
}
/** For the catalog: one published report. */
function reportView(id) { const r = ctx.REPORTS.find((x) => x.id === id); return xem(docGoi(r), ctx.cockpit.modelCua(id, ctx.cockpit.activePeriod(id)) || null); }

// ── the whole installation: which report reads which table (D5) ─────────────────────────────────
let khoDung = { at: 0, v: null };
const GIU_MS = process.env.NODE_ENV === 'test' ? 0 : 30000;
/** Every table read by a published report or by a model → { key, name, reports: [{ id, code, title, queries, cols, shows }], models }. Kept for 30 s. */
function dung() {
  if (khoDung.v && Date.now() - khoDung.at < GIU_MS) return khoDung.v;
  const tables = new Map(), blind = [];
  const lay = (key, name, conn) => { if (!tables.has(key)) tables.set(key, { key, name, conns: [], reports: [], models: [] }); const t = tables.get(key); if (conn && !t.conns.includes(conn)) t.conns.push(conn); return t; };
  for (const r of ctx.REPORTS) {
    if (r.preview || r.external || !r.dir) continue;
    let g; try { g = docGoi(r); } catch { continue; }
    const ten = { id: r.id, code: ctx.cockpit.maCua(r.id), title: ctx.cockpit.tenDat(r.id) || r.title || r.id };
    let v = null; try { v = RM.has(g.spec) ? xem(g, ctx.cockpit.modelCua(r.id, ctx.cockpit.activePeriod(r.id)) || null) : null; } catch { v = null; }
    for (const q of g.queries) {
      if (!q.connection) continue;
      if (q.kind !== 'sql' || !q.read || !q.read.ok) { if (q.kind === 'sql' || q.kind === 'script') blind.push(Object.assign({ query: q.label }, ten)); continue; }
      for (const t of q.read.tables) {
        const o = lay(t.key, t.name, q.connection);
        let x = o.reports.find((y) => y.id === r.id);
        if (!x) { x = Object.assign({ queries: [], cols: [], shows: [] }, ten); o.reports.push(x); }
        x.queries.push(q.label); t.cols.forEach((c) => { if (!x.cols.includes(c)) x.cols.push(c); });
        if (v) v.visuals.filter((w) => w.queries.includes(q.label)).forEach((w) => { if (!x.shows.includes(w.title)) x.shows.push(w.title); });
        // a table read without its alias: the columns are inside the expressions
        if (q.read.tables.length === 1) q.read.outputs.forEach((c) => (c.expr.match(/[A-Za-z_]\w*/g) || []).forEach((w) => { if (!KHONG.has(w.toUpperCase()) && w.toLowerCase() !== t.name.split('.').pop().toLowerCase() && !x.cols.some((y) => y.toLowerCase() === w.toLowerCase())) x.cols.push(w); }));
      }
    }
  }
  for (const m of (ctx.models && ctx.models.all()) || []) {
    const ds = m.source.kind === 'sql' ? (read(m.source.sql, ctx.connectors.has(m.source.conn) ? ctx.connectors.loai(m.source.conn) : '').tables || []).map((t) => t.name) : [[m.source.schema, m.source.table].filter(Boolean).join('.')].concat((m.joins || []).map((j) => [j.schema, j.table].filter(Boolean).join('.')));
    // a model names a table without its project or catalog: find the same table as the reports write it
    ds.forEach((n) => { const k = n.toLowerCase(), co = [...tables.keys()].find((x) => x === k || x.endsWith('.' + k) || k.endsWith('.' + x)); lay(co || k, n, m.source.conn).models.push({ id: m.id, name: m.name, cols: m.columns.filter((c) => !c.hidden).map((c) => c.src || c.name) }); });
  }
  return (khoDung = { at: Date.now(), v: { tables, blind } }).v;
}
const KHONG = new Set(('SUM COUNT AVG MIN MAX DISTINCT CASE WHEN THEN ELSE END AS AND OR NOT NULL IS IN DATE DATE_TRUNC TIMESTAMP DATETIME MONTH YEAR DAY WEEK QUARTER CAST COALESCE IF IFNULL NULLIF EXTRACT FROM INTERVAL STRING INT64 FLOAT64 NUMERIC '
  + 'ROUND ABS UPPER LOWER TRIM CONCAT COUNTIF SAFE_DIVIDE SAFE_CAST LEFT RIGHT SUBSTR SUBSTRING FORMAT_DATE STRFTIME TO_CHAR TRUE FALSE BETWEEN LIKE VARCHAR TEXT INTEGER DECIMAL DOUBLE OVER PARTITION BY ORDER').split(' '));
function noiDung(user) {
  const d = dung(), thay = (x) => ctx.cockpit.canEdit(user, x.id) && !(ctx.rls && ctx.rls.isOn(x.id) && ctx.rls.scopeFor(user, x.id));
  const ms = new Set(ctx.models.visible(user));
  return { tables: [...d.tables.values()].map((t) => Object.assign({}, t, { reports: t.reports.filter(thay), hidden: t.reports.filter((x) => !thay(x)).length, models: t.models.filter((m) => ms.has(m.id)) }))
    .filter((t) => t.reports.length || t.models.length).sort((a, b) => b.reports.length - a.reports.length || (a.name < b.name ? -1 : 1)), blind: d.blind.filter(thay) };
}

// ── two versions of one package ─────────────────────────────────────────────────────────────────
async function thuMuc(r, v) {
  const it = ctx.cockpit.versionList(r).items.find((x) => x.v === v); if (!it) return '';
  if (!it.missing) return it.dir;
  return (await ctx.cockpit.restorePkg(r.id, v)) ? ctx.cockpit.pkgDirFor(r.id, v) : '';
}
/** What version `v` changed against `to` (the version before it when not given). */
async function soPhienBan(r, v, to) {
  const ds = ctx.cockpit.versionList(r).items.filter((x) => !x.builtin).map((x) => x.v), i = ds.indexOf(v), goc = to || ds[i + 1];
  if (i < 0) throw new Error('Version not found in this report.');
  if (!goc) return { v, to: '', changes: [], first: true };
  const [a, b] = [await thuMuc(r, goc), await thuMuc(r, v)];
  if (!a || !b) throw new Error('One of the two packages is no longer available.');
  return { v, to: goc, changes: RM.diff(docGoi(r, a), docGoi(r, b)) };
}

// ── Publish: everything a person should read before saying yes ──────────────────────────────────
async function chuanBiDang(id) {
  const r = ctx.REPORTS.find((x) => x.id === `${id}-preview`), ra = { joins: await truocKhiDang(id), checks: [], personal: [], metrics: [], changes: null, described: true };
  if (!r) return ra;
  const g = docGoi(r), ky = ctx.cockpit.activePeriod(r.id), mh = ctx.cockpit.modelCua(r.id, ky) || null, v = xem(g, mh), cu = ctx.REPORTS.find((x) => x.id === id && !x.external && x.dir);
  ra.described = v.described;
  ra.sql = g.queries.some((q) => q.kind === 'sql' && q.connection);
  const them = (kind, title, detail, queries) => ra.checks.push({ kind, title, detail: detail || '', queries: queries || [] });
  CK.state(r.id).issues.filter((i) => i.build).forEach((i) => them(i.kind, i.title, i.detail, i.queries));
  const p = ghep(g.queries), ten = (k) => (p.tables.find((t) => t.key === k) || { short: k }).short;
  p.joins.filter((j) => j.keeps.length && j.drops.length).forEach((j) => them('twoways', `${ten(j.to)} is joined in two ways`, `Rows of ${ten(j.from)} without a match are retained by query ${j.keeps.join(', ')} and excluded by query ${j.drops.join(', ')}. Totals may differ.`, j.keeps.concat(j.drops)));
  // Two detailed tables meeting in one query through a table both look up: each row of one is repeated for every row of the other.
  for (const q of g.queries) {
    const nhieu = new Map();
    p.joins.filter((j) => (j.state === 'ok' || j.state === 'unknown') && q.read && q.read.ok && q.read.joins.some((x) => [x.left, x.right].includes(j.one) && [x.left, x.right].includes(j.many)))
      .forEach((j) => nhieu.set(j.one, (nhieu.get(j.one) || []).concat(j.many)));
    nhieu.forEach((ms, o) => { if (ms.length > 1) them('fan', `Multiple detail tables in query "${q.label}"`, `${ms.map(ten).join(' and ')} are joined to ${ten(o)}. Their rows may be counted more than once. Aggregate each table separately before joining.`, [q.label]); });
  }
  v.warnings.forEach((w) => them('model', w.text, '', w.query ? [w.query] : []));
  const cot = (x, m) => new Set(x.queries.flatMap((q) => { const t = tepTrong(m)(q.label); return ((t && t.bo) || []).flatMap((b) => b.cot || []); }));
  let cuCot = new Set(), cuG = null;
  if (cu) { try { cuG = docGoi(cu); cuCot = cot(cuG, ctx.cockpit.modelCua(id, ctx.cockpit.activePeriod(id)) || null); } catch { cuG = null; } }
  ra.personal = [...cot(g, mh)].filter((c) => PII.test(c) && !cuCot.has(c));                   // asked once, when the column first appears
  const dong = ((mh && mh.tep) || []).flatMap((t) => (t.bo || []).map((b) => b.dong || 0)).reduce((a, b) => a + b, 0), mb = Math.round(((ctx.cockpit.listPeriods(r.id).find((x) => x.date === ky) || {}).bytes || 0) / 1048576);
  if (mb > 25 || dong > 200000) them('heavy', `Large page: ${dong.toLocaleString('en-US')} rows${mb > 1 ? `, ${mb} MB` : ''}`, 'The page may load slowly on mobile devices. Aggregate the data further in the SQL.');
  if (cuG) ra.changes = RM.diff(cuG, g);
  if (ctx.metrics && v.described) ra.metrics = ctx.metrics.review(v).filter((x) => x.state !== 'ok');
  return ra;
}

function moTa(r, ky, user) {
  const g = docGoi(r), p = ghep(g.queries), mh = ctx.cockpit.modelCua(r.id, ky) || null, tepCua = tepTrong(mh), v = xem(g, mh), st = CK.state(r.id);
  const k = ky && ctx.cockpit.periodInfo ? ctx.cockpit.periodInfo(r.id, ky) : null;
  return { tables: p.tables.map((t) => Object.assign({}, t, { also: (dung().tables.get(t.key) || { reports: [] }).reports.filter((x) => x.id !== baseOf(r.id) && ctx.cockpit.canView(user, x.id)).length })),
    period: k ? k.text : '', model: { described: v.described, scope: v.scope, labels: v.labels, metrics: v.metrics, breakdowns: v.breakdowns, visuals: v.visuals, warnings: v.warnings },
    catalog: v.described && ctx.metrics ? ctx.metrics.review(v) : [],
    checks: st.key && st.key === ky ? { issues: st.issues, accepted: st.accepted, mayAccept: ctx.cockpit.canOwn(user, baseOf(r.id)) } : { issues: [], accepted: [] }, joins: p.joins, defs: g.defs, readAt: (mh && mh.luc) || 0, checking: dang.has(r.id),
    queries: g.queries.map((q) => {
      const t = tepCua(q.label), rows = t && (t.bo || []).filter((b) => b.ten === 'rows')[0];
      const lt = ctx.connectors.TYPES[q.type];
      return { label: q.label, kind: q.kind, text: q.text, mode: q.mode, connection: q.connection, connectionType: q.type === 'dixi' ? 'Dixi tables' : lt ? lt.name : '',
        tables: q.read && q.read.ok ? q.read.tables.map((x) => x.key) : [], grain: (q.read && q.read.grain) || null, skipped: (q.read && q.read.skipped) || 0,
        note: q.read && !q.read.ok ? q.read.note : '', keeps: q.read && q.read.ok ? q.read.filters.filter((f) => f.value).map((f) => f.text) : [], rows: rows ? rows.dong : null, columns: rows ? (rows.cot || []) : [], mb: t ? t.mb || 0 : 0,
        datasets: !rows && t ? (t.bo || []).map((b) => ({ name: b.ten, rows: b.dong, columns: b.cot || [] })) : [],
        seconds: mh && mh.giay && mh.giay[q.label] !== undefined ? mh.giay[q.label] : null };
    }) };
}

// ── asking the source ───────────────────────────────────────────────────────────────────────────
const dang = new Map();    // report id → promise of the run in progress
async function hoi(conn, sql) {
  if (!ctx.connectors.has(conn)) return { at: Date.now(), dup: [], err: `connection "${conn}" no longer exists` };
  try {
    const kq = await ctx.runtime.chay(conn, sql, 5);
    if (!kq.ok) return { at: Date.now(), dup: [], err: String(kq.error || 'no response from the source').slice(0, 300) };
    return { at: Date.now(), dup: ctx.runtime.giaTri(kq).slice(0, 5).map((h) => h.slice(0, -1).map((v) => String(v).slice(0, 40)).join(' + ')) };
  } catch (e) { return { at: Date.now(), dup: [], err: String((e && e.message) || e).slice(0, 300) }; }
}
/** Ask about every join of a report that has no answer yet (or all of them, with force). One run per report at a time. */
function kiem(r, force) {
  if (dang.has(r.id)) return dang.get(r.id);
  const viec = (async () => {
    const t0 = Date.now(); let n = 0;
    const daHoi = new Set();
    const ngay = ctx.cockpit.activePeriod(r.id) || ctx.vnDate();       // the dates of the period people are looking at
    const tra = async (q, c) => {
      const conn = q.connection, k = sig(conn, c);
      if (daHoi.has(k) || (so[k] && !so[k].err && !force)) return so[k];
      daHoi.add(k); n++; so[k] = await hoi(conn, E.fillPlaceholders(c.sql, q.vars(ngay))); return so[k];
    };
    for (const q of docGoi(r).queries) {
      if (!q.read || !q.read.ok || !ctx.connectors.laSql(q.connection)) continue;
      for (const j of q.read.joins) {
        if (!j.check) continue;
        const p = await tra(q, j.check.right);
        if (p && !p.err && p.dup.length) await tra(q, j.check.left);
      }
    }
    if (n) { ghi(); ctx.note(r.id, `join keys: asked the source ${n} question(s) in ${Math.round((Date.now() - t0) / 1000)} s`); }
  })().catch((e) => { ctx.note(r.id, `join keys could not be checked: ${e.message}`); }).finally(() => dang.delete(r.id));
  dang.set(r.id, viec);
  return viec;
}
/** Right after a preview is built, so the answer is usually there before anyone presses Publish. */
function sauXemThu(r) { if (r && r.preview) kiem(r, false); }
/** Joins a person must confirm before this preview is published: the key repeats on both sides. */
async function truocKhiDang(baseId) {
  const r = ctx.REPORTS.find((x) => x.id === `${baseId}-preview`);
  if (!r) return [];
  try {
    await Promise.race([kiem(r, false), new Promise((ok) => setTimeout(ok, WAIT_PUBLISH_MS).unref())]);
    const p = ghep(docGoi(r).queries), ten = (k) => (p.tables.find((t) => t.key === k) || { short: k }).short;
    return p.joins.filter((j) => j.state === 'dup').map((j) => ({ one: ten(j.one), many: ten(j.many), key: j.oneCols.join(' + '), examples: j.examples.slice(0, 3) }));
  } catch (e) { ctx.note(r.id, `join keys: ${e.message}`); return []; }       // never stand between a person and Publish because reading failed
}

// ── routes ──────────────────────────────────────────────────────────────────────────────────────
function api(req, res, url, user) {
  const p = url.pathname;
  const json = (code, o) => { res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); res.end(JSON.stringify(o)); return true; };
  if (req.method === 'GET' && p === '/_sources.client.js') {
    res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-cache' });
    res.end(fs.readFileSync(path.join(__dirname, 'sources.client.js')));
    return true;
  }
  if (p === '/_tables' && req.method === 'GET') {
    if (!ctx.metrics || !ctx.metrics.mayRead(user)) return json(403, { error: 'Edit access to at least one report is required to view this list.' });
    try { return json(200, noiDung(user)); } catch (e) { return json(500, { error: e.message }); }
  }
  if (!['/_reportsources', '/_reportsources/check', '/_reportsources/publish', '/_reportsources/diff', '/_reportsources/accept', '/_reportsources/rows'].includes(p)) return false;
  /** The report, or an answer already sent. */
  const cua = (id) => {
    const r = ctx.REPORTS.find((x) => x.id === String(id || ''));
    if (!r || !ctx.cockpit.canView(user, baseOf(r.id))) { json(404, { error: 'No report with that code.' }); return null; }
    if (!ctx.cockpit.canEdit(user, baseOf(r.id))) { json(403, { error: 'You need edit access on this report.' }); return null; }
    if (r.external || !r.dir) { json(404, { error: 'This report is an uploaded HTML file and has no queries.' }); return null; }
    if (ctx.rls && ctx.rls.isOn(baseOf(r.id)) && ctx.rls.scopeFor(user, baseOf(r.id))) { json(403, { error: 'This report uses row-level security. Its sources are visible only to users with access to all data.' }); return null; }
    return r;
  };
  const tra = (r, ky) => { try { json(200, moTa(r, ky || ctx.cockpit.activePeriod(r.id), user)); } catch (e) { json(500, { error: `The report package could not be read: ${e.message}` }); } };
  // The first rows of one dataset, read from the report file itself: what people see, not a new query.
  if (req.method === 'GET' && p === '/_reportsources/rows') {
    const r = cua(url.searchParams.get('id')); if (!r) return true;
    const ky = url.searchParams.get('period') || ctx.cockpit.activePeriod(r.id) || '', want = String(url.searchParams.get('dataset') || ''), file = ctx.cockpit.resolvePath(r.id, ky);
    if (!file || !fs.existsSync(file)) return json(404, { error: 'This period is not available.' });
    try {
      const sets = exportx.datasets(file).filter((x) => x.name === want);
      if (!sets.length) return json(404, { error: 'The report has no rows of this dataset.' });
      return json(200, { sets: sets.map((x) => ({ name: x.name, columns: x.columns, total: x.rows.length, rows: x.rows.slice(0, 20) })) });
    } catch (e) { return json(422, { error: e.message }); }
  }
  if (req.method === 'GET' && p === '/_reportsources') { const r = cua(url.searchParams.get('id')); if (r) tra(r, url.searchParams.get('period')); return true; }
  // The Publish dialog asks first: which joins need a second look?
  if (req.method === 'GET' && p === '/_reportsources/publish') {
    const id = baseOf(url.searchParams.get('id'));
    if (!cua(`${id}-preview`)) return true;
    chuanBiDang(id).then((x) => json(200, Object.assign(x, { mayOverride: ctx.isAdmin(user) }))).catch((e) => json(500, { error: e.message }));
    return true;
  }
  if (req.method === 'GET' && p === '/_reportsources/diff') {
    const r = cua(baseOf(url.searchParams.get('id'))); if (!r) return true;
    soPhienBan(r, String(url.searchParams.get('v') || ''), String(url.searchParams.get('to') || '')).then((x) => json(200, x)).catch((e) => json(422, { error: e.message }));
    return true;
  }
  if (req.method === 'POST' && p === '/_reportsources/accept') {
    ctx.runtime.docBody(req, 10000).then((b) => {
      const r = cua(b && b.id); if (!r) return;
      if (!ctx.cockpit.canOwn(user, baseOf(r.id))) { json(403, { error: 'Only the report owner can accept an issue.' }); return; }
      const loi = CK.accept(r.id, String(b.code || ''), b.reason, String(user.email || ''));
      if (loi) { json(422, { error: loi }); return; }
      tra(r, b.period);
    }).catch((e) => json(400, { error: String((e && e.message) || e) }));
    return true;
  }
  if (req.method === 'POST' && p === '/_reportsources/check') {
    ctx.runtime.docBody(req, 10000).then(async (b) => {
      const r = cua(b && b.id); if (!r) return;
      const email = String(user.email || '').toLowerCase(), loi = ctx.runtime.xinLuot(email);
      if (loi) { json(429, { error: loi }); return; }
      try { await kiem(r, true); } finally { ctx.runtime.traLuot(email); }
      tra(r, b.period);
    }).catch((e) => json(400, { error: String((e && e.message) || e) }));
    return true;
  }
  return false;
}

/** Differences after a refresh that nobody has looked at: the mark on the report's row (owners and editors) and Health. */
const vanDe = (id) => CK.open(id);

module.exports = { init, api, sauXemThu, truocKhiDang, chuanBiDang, reportView,
  /** The numbers of a package next to its SQL and to the catalog, before anything is built. */
  lookAt(files) { const v = xem(docFiles(files), null); return { described: v.described, warnings: v.warnings.map((w) => w.text), catalog: v.described && ctx.metrics ? ctx.metrics.review(v).filter((x) => x.state !== 'ok') : [] }; },
  moTa, tablesFor: noiDung, issues: vanDe, definitions, _ghep: ghep };
