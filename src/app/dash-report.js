// dash-report.js — «Make report draft»: a dashboard version whose charts come from models becomes a report package,
// with no AI and no hand-written SQL (the Explore design notes «v4» §3, step A3; Dashboard Builder D2/D3).
//
// Per model the dashboard uses, ONE query at the dashboard's common level of detail (query/grain.js): every dimension a
// chart shows, filters on, drills to or counts distinct, with base aggregates that re-aggregate exactly. The page
// (viz/report.html + the shared engine, renderer and board) recomputes each chart from those rows, so a viewer can click
// to cross-filter and drill without asking the source again — and an embedded report stays a snapshot: offline, e-mail,
// row-level security per viewer, periods, schedules, all as before. The package goes through cockpit.receivePackage like any
// other: a preview is built with real numbers, and a person presses Activate.
//
// Rules that keep it safe:
//   • An admin, or a person who can edit a report, may draft (cockpit.draftRefused: the package holds SQL and Dixi's own page, no
//     code for the server; an admin publishes it), and a non-admin must manage every model used: a report shows ALL rows of a model to its viewers unless row-level security says otherwise.
//   • A model's row-level security becomes the report's (same rule format); its rules are copied when the report has none.
//   • Hidden columns never reach the package — the compiler refuses them, as in Explore.
//   • The common level of detail is counted at the source first; over MAX_ROWS rows the draft is refused with what to cut.
'use strict';
const fs = require('fs');
const path = require('path');
const Q = require('./query/sql.js');
const E = require('./query/engine.js');
const G = require('./query/grain.js');
const W = require('./viz/view.js');
const M = require('./query/metric.js');
const RM = require('./reportmodel.js');

let ctx = null;   // { models, connectors, explore (runtime), receivePackage, refused, codeInUse, rls, isAdmin, owns }
const MAX_ROWS = 100000;
function init(c) { ctx = c; }

const slug = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'model';
const fail = (m) => { const e = new Error(m); e.user = true; return e; };
/** The model as the page sees it: visible fields and calculated fields — never hidden columns, the source or the rules. */
function pubOf(m) {
  return { id: m.id, name: m.name, version: m.version,
    fields: m.columns.filter((c) => !c.hidden).map((c) => ({ name: c.name, label: c.label, type: c.type, role: c.role, agg: c.agg, format: c.format, drill: c.drill })),
    calcs: (m.calcs || []).filter((c) => c.status === 'approved' || c.status === 'proposed').map((c) => ({ name: c.name, expr: c.expr, def: c.def, format: c.format, status: c.status })) };
}
/** What the page and the server both work out from the blocks of one model: their specs and the extra grain columns. */
function plan(pub, blocks, rlsCol) {
  const specs = [], extra = [], errors = [];
  for (const b of blocks) {
    try {
      const S = W.norm(b.view.state), F = W.fields(pub, S), P = W.plans(F, S);
      if (!P) { errors.push(`"${b.title || 'Untitled'}" is an empty view.`); continue; }
      specs.push(P.plan.spec); if (P.plan2) specs.push(P.plan2.spec);
      W.DRAW.forEach((s) => S.sh[s].forEach((p) => { const f = F[p.f]; if (f && f.role === 'd' && f.drill && F[f.drill]) extra.push({ col: F[f.drill].col }); }));
    } catch (e) { errors.push(`"${b.title || 'Untitled'}": ${e.message}`); }
  }
  if (rlsCol) extra.push({ col: rlsCol });
  return { specs, extra, errors };
}

/** The numbers of one model's charts for spec.json «model»: the page already calculates with these very formulas (grain.js). */
function figures(pub, g, blocks, label, scopeOut) {
  const lab = (n) => (pub.fields.find((f) => f.name === n) || {}).label || n;
  g.dims.forEach((d) => { scopeOut.columns[d.name] = { label: (d.label || lab(d.col)) + (d.level ? ` (${d.level})` : ''), use: 'filter' }; });
  g.measures.forEach((m) => { scopeOut.columns[m.name] = { label: m.col ? `${m.label || (m.row ? 'Calculated value' : lab(m.col))} (${{ sum: 'sum', cnt: 'count', min: 'lowest', max: 'highest' }[m.fn] || m.fn})` : 'Number of rows' }; });
  // filters every chart of this model shares are applied at the source: readers should know which rows are left out
  (g.pushed || []).forEach((f) => {
    const v = (f.values || []).map((x) => (f.level ? E.levelLabel(x, f.level) : x === null ? '(empty)' : x)).join(', ');
    const t = { in: `is ${v}`, notin: `is not ${v}`, gte: `at least ${f.value}`, lte: `at most ${f.value}`, contains: `contains ${f.value}`, isnull: 'is empty', notnull: 'is not empty', rel: String(E.RELATIVE[f.rel] || f.rel || '').toLowerCase() }[f.op];
    const x = t && `${lab(f.col)} ${t}`.slice(0, 200); if (x && !scopeOut.scope.includes(x) && scopeOut.scope.length < 10) scopeOut.scope.push(x);
  });
  for (const b of blocks) {
    const S = W.norm(b.view.state), F = W.fields(pub, S), P = W.plans(F, S); if (!P) continue;
    const re = g.rewrite(P.plan.spec), ids = [];
    P.use.forEach((p) => {
      const k = P.plan.mi[p.id]; if (k === undefined || p.cmp || p.over) return;          // a comparison is not a number of its own
      const formula = M.text(re.measures[k].ast), name = W.pname(F, p).slice(0, 80);
      let x = scopeOut.metrics.find((y) => y.formula === formula && y.name === name);
      if (!x) {
        let id = slug(name).slice(0, 34).replace(/^(\d)/, 'n$1'), n = 2; while (scopeOut.metrics.some((y) => y.id === id)) id = `${id.replace(/_\d+$/, '')}_${n++}`;
        const f = F[p.f] || {}; x = { id, name, formula, format: f.fmt === 'money' || f.fmt === 'pct' ? f.fmt : 'number' };
        if (f.desc) x.desc = String(f.desc).slice(0, 400);
        scopeOut.metrics.push(x);
      }
      if (!ids.includes(x.id)) ids.push(x.id);
    });
    if (ids.length) { scopeOut.visuals[String(b.id)] = { title: String(b.title || 'Untitled').slice(0, 120), query: label, metrics: ids }; scopeOut.info[b.id] = ids; }
  }
}

/** Build the package of one dashboard version. → { id, files, title, models: [{ name, rows }], rls } (throws e.user) */
async function build(user, d, n, sp) {
  const vb = sp.blocks.filter((b) => b.view && typeof b.view.model === 'string' && b.view.state);
  if (!vb.length) throw fail('No chart in this version uses a model. Add charts from Explore ("Add to dashboard"). Charts with sample values have no data to publish.');
  const ids = [...new Set(vb.map((b) => b.view.model))];
  if (ids.length > 10) throw fail('A report can read at most 10 models. This dashboard uses ' + ids.length + '.');
  const admin = ctx.isAdmin(user);
  const files = [], queries = [], lay = {}, info = [], scopeOut = { scope: [], columns: {}, metrics: [], visuals: {}, info: {} };
  let rls = null;
  for (let i = 0; i < ids.length; i++) {
    const m = ctx.models.get(ids[i]);
    const modelName = (vb.find((b) => b.view.model === ids[i]).view.modelName) || ids[i];
    if (!m) throw fail(`The model "${modelName}" no longer exists. Remove its charts or restore the model.`);
    if (!admin && !ctx.models.canManage(user, m)) throw fail(`Only the owner of the model "${m.name}" or an admin can publish its data in a report.`);
    if (!ctx.connectors.has(m.source.conn)) throw fail(`The connection of the model "${m.name}" no longer exists.`);
    if (!admin && !ctx.connectors.canUse(user, m.source.conn)) throw fail(`You may no longer use the connection of the model "${m.name}". Ask its owner to share it with you.`);
    const pub = pubOf(m), rc = m.rls && m.rls.column && m.columns.some((c) => c.name === m.rls.column) ? m.rls.column : '';
    const mine = vb.filter((b) => b.view.model === m.id);
    const P = plan(pub, mine, rc);
    if (P.errors.length) throw fail(`Model "${m.name}": ${P.errors.join(' ')}`);
    let g;
    try { g = G.design(pub, P.specs, { extraDims: P.extra }); } catch (e) { throw fail(`Model "${m.name}": ${e.message}`); }
    const src = G.sourceSpec(g), t = ctx.connectors.typeOf(m.source.conn), k = ctx.connectors.configOf(m.source.conn);
    let c;
    try { c = Q.compileView(t, k, m, src.spec, { scope: null, grain: true, names: src.names, relPh: true, utcMin: ctx.models.utcMin ? ctx.models.utcMin() : 0 }); }
    catch (e) {
      if (/needs a filter on/.test(e.message)) throw fail(`The model "${m.name}" requires a date filter on "${(m.columns.find((x) => x.name === m.dateFilter) || {}).label || m.dateFilter}". A report reads each model once for all its charts. Apply the same date filter (e.g. Last 12 months) to every chart on this model.`);
      throw fail(`Model "${m.name}": ${e.message}`);
    }
    // Size of the common level of detail, counted at the source with today's dates.
    const probe = await ctx.explore.run(m.source.conn, `SELECT COUNT(*) AS n FROM (${c.sql}) dixi_g`, 1);
    if (!probe.ok) throw fail(`Model "${m.name}": the source did not respond to the size check. ${String(probe.error || '').slice(0, 300)}`);
    const rows = Number((Object.values((probe.rows || [])[0] || {}))[0]) || 0;
    if (rows > MAX_ROWS) {
      const cols = g.dims.map((x) => (pub.fields.find((f) => f.name === x.col) || {}).label || x.label || 'a calculated field');
      throw fail(`Model "${m.name}": the report would embed ${rows.toLocaleString('en-US')} rows (at most ${MAX_ROWS.toLocaleString('en-US')}). The data contains one row per ${cols.join(' × ')}. Remove a detailed field (e.g. a drill level or a count of distinct values), apply a shorter date filter, or split the dashboard.`);
    }
    const label = (`m${i + 1}_${slug(m.name)}`).slice(0, 20).replace(/_+$/, '');
    files.push({ path: `queries/${label}.sql`, content: `-- Generated by Dixi from dashboard ${d.code} v${n} — model «${m.name}» v${m.version}, at the common level of detail of its charts.\n`
      + '-- Do not edit by hand: change the dashboard (or the model) and press «Make report draft» again.\n' + c.sql + '\n' });
    // The date column of the embedded rows, so the page and the cockpit can say how far the data really goes (period.js).
    const nd = g.dims.filter((x) => (m.columns.find((y) => y.name === x.col) || {}).type === 'date' && [undefined, '', 'day', 'month'].includes(x.level));
    const dateCols = nd.find((x) => x.col === m.dateFilter) || nd[0];
    queries.push(Object.assign({ label, connection: m.source.conn, file: `queries/${label}.sql` }, dateCols && /^[A-Za-z_][\w .-]{0,63}$/.test(dateCols.name) ? { time: dateCols.name } : {}));
    lay[label] = { model: pub, extraDims: P.extra, rows };
    try { figures(pub, g, mine, label, scopeOut); } catch (e) { /* the report works without the descriptions */ }
    info.push({ name: m.name, rows, label });
    if (rc) {
      if (rls && rls.column !== rc) throw fail('Two models of this dashboard use different row-level security columns. A report made from a dashboard supports only one. Use one model, or models secured by the same column.');
      if (rls && (rls.shared || '') !== (m.rls.shared || '')) throw fail('The models of this dashboard use different Data scopes dimensions. A report made from a dashboard supports only one.');
      rls = { column: rc, shared: m.rls.shared || '', label, rules: m.rls.rules || [], model: m.name, dims: Object.assign(rls ? rls.dims : {}, { [label]: g.dims.find((x) => x.col === rc).name }) };
    }
  }
  const spec = { title: d.name || d.code, version: `${d.code}-v${n}`, note: `From dashboard ${d.code} v${n}`, builder: 'builder/report.html', queries,
    source: { dashboard: d.code, version: n } };
  const block = { scope: scopeOut.scope, columns: scopeOut.columns, metrics: scopeOut.metrics, visuals: scopeOut.visuals };
  if (scopeOut.metrics.length && !RM.check(Object.assign({}, spec, { model: block }))) spec.model = block; else scopeOut.info = {};
  if (rls) spec.rls = { dimension: String(rls.shared || rls.column).replace(/[^A-Za-z0-9_ -]/g, '_').slice(0, 40) || 'scope', datasets: rls.dims, public: queries.map((q) => q.label).filter((l) => !rls.dims[l]) };
  const layout = { title: d.name || d.code, code: d.code, version: n, made: new Date().toISOString(), by: String(user.email || ''),
    models: lay, blocks: sp.blocks.map((b) => ({ id: b.id, chart: b.chart, title: b.title, w: b.w, h: b.h, note: b.chart === 'note' ? (b.meta || {}).note || '' : undefined,
      info: scopeOut.info[b.id],
      view: b.view && b.view.state ? { model: b.view.model, state: b.view.state } : undefined,
      label: b.view ? Object.keys(lay).find((l) => lay[l].model.id === b.view.model) : undefined })) };
  files.push({ path: 'spec.json', content: JSON.stringify(spec, null, 2) });
  files.push({ path: 'builder/report.html', content: page(layout) });
  return { files, spec, info, rls };
}

/** The report page: the template with the shared scripts and the layout inlined (a builder page must be self-contained). */
function page(layout) {
  const rd = (...p) => fs.readFileSync(path.join(__dirname, ...p), 'utf8').replace(/<\/script/gi, '<\\/script');
  const V = require('./viz/viz.js');
  const parts = { ENGINE: rd('query', 'engine.js'), TIME: rd('query', 'timecalc.js'), GRAIN: rd('query', 'grain.js'), VIZ: rd('viz', 'viz.js'), PNG: rd('viz', 'png.js'), VIEW: rd('viz', 'view.js'), LAYOUTJS: rd('builder', 'layout.js'),
    BOARD: rd('viz', 'board.js'), CSS: V.CSS, LAYOUT: JSON.stringify(layout).replace(/</g, '\\u003c'), TITLE: String(layout.title).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])) };
  // The template itself is read as is — only what goes INSIDE its <script> tags is escaped.
  return fs.readFileSync(path.join(__dirname, 'viz', 'report.html'), 'utf8').replace(/\/\*@(\w+)@\*\/|@@(\w+)@@/g, (all, a, b) => { const k = a || b; return k in parts ? parts[k] : all; });
}

/** «Make report draft»: build the package and hand it to Reports › Drafts. → { report, preview, version, models, rls, warnings } */
async function draft(user, d, n, sp) {
  const id = String(d.reportId || d.code || '').toLowerCase();
  if (!/^[a-z0-9][a-z0-9-]{0,38}$/.test(id)) throw fail('This dashboard has no code. Save a version to assign one.');
  const refused = ctx.refused(user, id);
  if (refused) throw fail(refused);
  const other = ctx.codeInUse(id);
  if (other && other !== id) throw fail(`The code ${id.toUpperCase()} is already used by report ${other.toUpperCase()}.`);
  const b = await build(user, d, n, sp);
  const result = ctx.receivePackage(id, b.files, { by: user.email, title: b.spec.title, note: `From dashboard ${d.code} v${n} (Make report draft)` });
  if (result.error) throw fail(result.error);
  const warnings = [];
  if (b.rls) {
    let found = [];
    try { found = ctx.rls.rulesOf(id) || []; } catch { found = []; }
    if (found.length) warnings.push(`Row-level security: the report keeps its ${found.length} existing rule(s). The rules of the model "${b.rls.model}" were not copied.`);
    else if (!ctx.owns(user, id)) warnings.push(`Row-level security: the rules of the model "${b.rls.model}" were not copied, because only the report owner can set them. Until then, viewers who match no rule see no rows.`);
    else {
      try { ctx.rls.setRules(id, b.rls.rules, user.email); warnings.push(`Row-level security: the ${b.rls.rules.length} rule(s) of the model "${b.rls.model}" now apply to this report. Viewers see only the rows assigned to them.`); }
      catch (e) { warnings.push(`Row-level security: the model rules could not be copied (${e.message}). Set the rules in the Sharing tab of the report before publishing. Until then, viewers who match no rule see no rows.`); }
    }
  }
  return { report: id, preview: result.preview, version: result.version, models: b.info, rls: !!b.rls, warnings };
}

module.exports = { init, draft, build, page, MAX_ROWS };
