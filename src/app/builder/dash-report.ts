// dash-report.ts — «Make report draft»: a dashboard version whose charts come from models becomes a report package,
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
//   • A detail table embeds nothing. Its SQL and what a reader may ask of it go into spec.json «detail» (query/detail.ts), limited by the same
//     row-level security as the charts, and reports/rows.ts asks the source.

import type { Dict, User } from '../types/core.js';
import fs = require('node:fs');
import path = require('node:path');
import Q = require('../query/sql.js');
import E = require('../query/engine.js');
import G = require('../query/grain.js');
import FX = require('../query/facts.js');
import W = require('../viz/view.js');
import PARAMS = require('../viz/params.js');
import FILTERS = require('../viz/filters.js');
import M = require('../query/metric.js');
import RM = require('../reports/reportmodel.js');
import LOOK = require('../query/look.js');
import MARKS = require('../viz/marks.js');
import DETAIL = require('../query/detail.js');
import STYLE = require('../viz/style.js');
import branding = require('../system/branding.js');
import LIC = require('../lib/template-license.js');
import { plan, filterText } from './draft-page.js';

let ctx: any = null;   // { models, maps, connectors, explore (runtime), receivePackage, refused, codeInUse, rls, isAdmin, owns }
const MAX_ROWS = 100000;
function init(c: any) { ctx = c; }

const slug = (s: any) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'model';
const fail = (m: string | undefined) => { const e = new Error(m); e.user = true; return e; };
/** The model as the page sees it: visible fields and calculated fields — never hidden columns, the source or the rules.
 *  The order and colours of values travel apart (look), because a report file holds only those of the values in its rows. */
function pubOf(m: Dict) {
  return { id: m.id, name: m.name, version: m.version,
    fields: m.columns.filter((c: Dict) => !c.hidden).map((c: Dict) => ({ name: c.name, label: c.label, type: c.type, role: c.role, agg: c.agg, format: c.format, drill: c.drill })),
    calcs: (m.calcs || []).filter((c: Dict) => c.status === 'approved' || c.status === 'proposed').map((c: Dict) => ({ name: c.name, expr: c.expr, def: c.def, format: c.format, status: c.status })) };
}
/** The page is a file people keep: it carries the formulas its charts use, not proposals nobody approved. With row-level security it carries no other
 *  formula at all, because a formula may name values («North») its reader is not given. */
function usedCalcs(pub: Dict, blocks: Dict[], limited: boolean) {
  let text = JSON.stringify(blocks.map((b) => b.view.state)).toLowerCase();
  const keep = new Set<string>();
  for (let more = true; more;) {
    more = false;
    for (const c of pub.calcs) if (!keep.has(c.name) && text.includes(JSON.stringify(String(c.name)).slice(1, -1).toLowerCase())) { keep.add(c.name); text += ' ' + JSON.stringify([c.expr, c.def]).toLowerCase(); more = true; }
  }
  return Object.assign({}, pub, { calcs: pub.calcs.filter((c: Dict) => keep.has(c.name) || (!limited && c.status === 'approved')) });
}
/** The numbers of one model's charts for spec.json «model»: the page already calculates with these very formulas (grain.js). */
function figures(pub: Dict, g: Dict, blocks: any, label: string, scopeOut: Dict) {
  const lab = (n: any) => (pub.fields.find((f: Dict) => f.name === n) || {} as Dict).label || n;
  g.dims.forEach((d: Dict) => { scopeOut.columns[d.name] = { label: (d.label || lab(d.col)) + (d.level ? ` (${d.level})` : ''), use: 'filter' }; });
  g.measures.forEach((m: Dict) => { scopeOut.columns[m.name] = { label: m.col ? `${m.label || (m.row ? 'Calculated value' : lab(m.col))} (${({ sum: 'sum', cnt: 'count', min: 'lowest', max: 'highest' } as Dict)[m.fn] || m.fn})` : 'Number of rows' }; });
  // filters every chart of this model shares are applied at the source: readers should know which rows are left out
  (g.pushed || []).filter((f: Dict) => !(g.reach || []).includes(f)).forEach((f: Dict) => {
    const x = filterText(f, lab); if (x && !scopeOut.scope.includes(x) && scopeOut.scope.length < 10) scopeOut.scope.push(x);
  });
  for (const b of blocks) {
    const S = W.norm(b.view.state), F = W.fields(pub, S), P = W.plans(F, S); if (!P) continue;
    const re = g.rewrite(P.plan.spec), ids: any[] = [];
    P.use.forEach((p) => {
      const k = (P.plan.mi as Dict)[p.id]; if (k === undefined || p.cmp || p.over) return;          // a comparison is not a number of its own
      // What a parameter changes per row is worked out on the page: there is no column to check that number against.
      const ast = re.measures[k].ast; if (re.made.some((x: Dict) => E.columnsOf(ast).includes(x.name))) return;
      const formula = M.text(ast), at = E.usesParam(ast) ? PARAMS.texts(PARAMS.used(F, S).filter((c: Dict) => E.unparse(ast, true).includes(`[${c.name}]`))) : [], name = W.pname(F, p).slice(0, 80);
      let x = scopeOut.metrics.find((y: Dict) => y.formula === formula && y.name === name);
      if (!x) {
        let id = slug(name).slice(0, 34).replace(/^(\d)/, 'n$1'), n = 2; while (scopeOut.metrics.some((y: Dict) => y.id === id)) id = `${id.replace(/_\d+$/, '')}_${n++}`;
        const f = (F as Dict)[p.f] || {}, fmt = W.fmtOf(f, p); x = { id, name, formula, format: LOOK.FORMATS.includes(fmt) ? fmt : 'number' };
        if (f.desc || at.length) x.desc = [f.desc && String(f.desc), at.length && `As the report opens: ${at.join(', ')}. Readers can change this.`].filter(Boolean).join(' ').slice(0, 400);
        scopeOut.metrics.push(x);
      }
      if (!ids.includes(x.id)) ids.push(x.id);
    });
    if (ids.length) { scopeOut.visuals[String(b.id)] = { title: String(b.title || 'Untitled').slice(0, 120), query: label, metrics: ids }; scopeOut.info[b.id] = ids; }
  }
}

/** The format of a chart as the page may say it to everybody: a highlight stays only when it is a date, which names nobody. */
function lookOf(style: Dict | undefined) {
  if (!style) return undefined;
  const { highlight, kept, ...rest } = style; if (/^\d{4}(-\d\d){0,2}$/.test(String(highlight))) rest.highlight = highlight;
  return Object.keys(rest).length ? rest : undefined;
}
/** May this person put the rows of a model into a report? The reason why not, or ''. */
function closedTo(user: User, m: Dict | null, name: string): string {
  if (!m) return `The model "${name}" no longer exists. Remove its charts or restore the model.`;
  const admin = ctx.isAdmin(user);
  if (!admin && !ctx.models.canManage(user, m)) return `Only the owner of the model "${m.name}" or an admin can publish its data in a report.`;
  if (!ctx.connectors.has(m.source.conn)) return `The connection of the model "${m.name}" no longer exists.`;
  if (!admin && !ctx.connectors.canUse(user, m.source.conn)) return `You may no longer use the connection of the model "${m.name}". Ask its owner to share it with you.`;
  return '';
}
/** The detail tables of this version → { detail: for spec.json, files, show: for the page }. rls: what the charts are limited by. */
function details(user: User, blocks: Dict[], flt: Dict[], rls: Dict | null, head: string) {
  const out = { detail: {} as Dict, files: [] as any[], show: {} as Dict };
  if (blocks.length > DETAIL.MAX_BLOCKS) throw fail(`A report can have at most ${DETAIL.MAX_BLOCKS} detail tables.`);
  blocks.forEach((b, i) => {
    const whole = ctx.models.get(b.view.model), m = whole && FX.mainOf(whole), name = `Detail table "${b.title || 'Untitled'}"`, no = closedTo(user, m, b.view.modelName || b.view.model); if (no) throw fail(`${name}: ${no}`);
    if (m.allowExport === false) throw fail(`${name}: the model "${m.name}" does not allow access to individual rows. Its owner can change this in the model, or remove the table.`);
    const k = ctx.connectors.configOf(m.source.conn);
    if (k.authMode === 'oauth') throw fail(`${name}: the connection of the model "${m.name}" works with the sign-in of one person. Readers need one with a service account.`);
    const rc = m.rls && m.rls.column && m.columns.find((c: Dict) => c.name === m.rls.column);
    if (rc && !rls) throw fail(`${name}: the model "${m.name}" limits who sees which rows, and no chart of this dashboard uses a model that does. Add a chart of this model, so that the report has the same row-level security.`);
    if (rc && (rls!.column !== rc.name || rls!.shared !== (m.rls.shared || ''))) throw fail(`${name}: its model uses another row-level security column than the charts. A report made from a dashboard supports only one.`);
    const on = flt.filter((f) => FILTERS.split([f] as any, { id: b.id, page: b.page, nofilter: b.nofilter, view: { model: m.id } } as any).on.length).map((f) => FILTERS.colOn(f.filter, m.id));
    let x; try { x = DETAIL.fromModel(ctx.connectors.typeOf(m.source.conn), k, m, b.detail, on, ctx.models.utcMin ? ctx.models.utcMin() : 0); } catch (e) { throw fail(`${name}: ${e.message}`); }
    const file = `queries/detail_${i + 1}.sql`;
    out.files.push({ path: file, content: `${head}«${String(m.name).replace(/\s+/g, ' ')}» v${m.version}, the rows of detail table ${i + 1}. Read when somebody opens or filters it.\n-- Do not edit by hand: change the dashboard and press «Make report draft» again.\n${x.sql}\n` });
    out.detail[b.id] = Object.assign({ title: String(b.title || '').slice(0, 120) || undefined, connection: m.source.conn, model: m.id, file }, x.def,
      rls ? rc ? { rls: { [dimOf(rls)]: { col: rc.name, type: ['string', 'number', 'date', 'boolean'].includes(rc.type) ? rc.type : 'string' } } } : { public: true } : {});
    out.show[b.id] = { model: m.id, columns: x.def.columns, date: x.def.date, find: x.def.find, days: x.def.days };
  });
  return out;
}
const dimOf = (rls: Dict) => String(rls.shared || rls.column).replace(/[^A-Za-z0-9_ -]/g, '_').slice(0, 40) || 'scope';
/** Build the package of one dashboard version. → { id, files, title, models: [{ name, rows }], rls } (throws e.user) */
async function build(user: User, d: Dict, n: any, sp: Dict) {
  const vb = sp.blocks.filter((b: Dict) => b.view && typeof b.view.model === 'string' && b.view.state);
  const tables = sp.blocks.filter((b: Dict) => b.chart === 'detail' && b.detail && b.view && typeof b.view.model === 'string');
  if (!vb.length && tables.length) throw fail('A report needs at least one chart from a model next to its detail table. Add one from Explore ("Add to dashboard").');
  if (!vb.length) throw fail('No chart in this version uses a model. Add charts from Explore ("Add to dashboard"). Charts with sample values have no data to publish.');
  const ids = [...new Set<any>(vb.map((b: Dict) => b.view.model))];
  if (ids.length > 10) throw fail('A report can read at most 10 models. This dashboard uses ' + ids.length + '.');
  // The filters of the page that stand on a model of this report; one on a model nothing in it uses has nothing to filter.
  const known = [...ids, ...tables.map((b: Dict) => b.view.model)];
  const flt = sp.blocks.filter((b: Dict) => b.chart === 'filter').map((b: Dict) => { const f = FILTERS.clean(b.filter); if (f) f.on = f.on.filter((x) => known.includes(x.model)); return f && f.on.length ? { id: b.id, title: b.title, page: b.page, filter: f } : null; }).filter(Boolean);
  // The values of a list come from the data in the file, and a detail table has none there.
  const alone = flt.find((f: Dict) => f.filter.kind === 'list' && !f.filter.on.some((x: Dict) => ids.includes(x.model)));
  if (alone) throw fail(`The filter "${alone.title || 'Untitled'}" works only on a detail table, and its list of values comes from the charts. Select a field of a model that a chart uses, or remove the filter: the table has a search of its own.`);
  const files: any[] = [], queries: any[] = [], lay: Dict = {}, look: Dict = {}, info: any[] = [], scopeOut = { scope: [] as any[], columns: {} as Dict, metrics: [] as any[], visuals: {} as Dict, info: {} as Dict };
  let rls = null;
  // Filled maps: the shapes travel in the file, only of the maps its charts use. Which areas have numbers is worked out on the
  // page, from the rows in the file. With row-level security the file made for a person names only areas they have rows of
  // (inject-lean.mjs): «cut» = the columns that hold the names, { s: data file, c: column }.
  const maps: Dict = {}, named: any = [];
  for (const b of vb.filter((x: Dict) => x.view.state.mark === 'areas')) {
    const id = String(b.view.state.map || ''), m = ctx.maps.get(id); if (!m) throw fail(`"${b.title || 'Untitled'}": the map of this chart was deleted, or none was selected. Select a map in Explore and add the chart again, or remove it.`);
    maps[id] = ctx.maps.shapes(m);
  }
  for (let i = 0; i < ids.length; i++) {
    const whole = ctx.models.get(ids[i]), m = whole && FX.mainOf(whole);
    const modelName = (vb.find((b: Dict) => b.view.model === ids[i]).view.modelName) || ids[i];
    const no = closedTo(user, m, modelName); if (no) throw fail(no);
    if (FX.has(whole)) m.calcs = (m.calcs || []).filter((c: Dict) => { try { E.parse(c.expr, Q.resolver(m, m.calcs), { rows: true }); return true; } catch { return false; } });       // formulas over the other tables stay out
    const pub = pubOf(m), rc = m.rls && m.rls.column && m.columns.some((c: Dict) => c.name === m.rls.column) ? m.rls.column : '';
    const mine = vb.filter((b: Dict) => b.view.model === m.id);
    // One file holds the numbers of one table at one level of detail; totals of two tables do not fit into it without counting rows twice.
    if (FX.has(whole)) for (const b of mine) {
      const Q1 = plan(pubOf(whole), [b], ''); let one; try { one = Q1.specs.every((s) => FX.onlyMain(whole, s)); } catch (e) { throw fail(`Model "${m.name}": "${b.title || 'Untitled'}": ${e.message}`); }
      if (!one) throw fail(`"${b.title || 'Untitled'}" uses a further fact table of the model "${m.name}". A report made from a dashboard can read only "${m.factLabel}" of this model. Remove it from this version to make the report. The chart keeps working in a dashboard.`);
    }
    const P = plan(pub, mine, rc, flt);
    if (P.errors.length) throw fail(`Model "${m.name}": ${P.errors.join(' ')}`);
    let g;
    try { g = G.design(pub, P.specs, { extraDims: P.extra, reach: P.reach }); } catch (e) { throw fail(`Model "${m.name}": ${e.message}`); }
    const src = G.sourceSpec(g), t = ctx.connectors.typeOf(m.source.conn), k = ctx.connectors.configOf(m.source.conn);
    let c;
    try { c = Q.compileView(t, k, m, src.spec, { scope: null, grain: true, names: src.names, relPh: true, utcMin: ctx.models.utcMin ? ctx.models.utcMin() : 0 }); }
    catch (e) {
      if (/needs a filter on/.test(e.message)) throw fail(`The model "${m.name}" requires a date filter on "${(m.columns.find((x: Dict) => x.name === m.dateFilter) || {} as Dict).label || m.dateFilter}". A report reads each model once for all its charts. Apply the same date filter (e.g. Last 12 months) to every chart on this model.`);
      throw fail(`Model "${m.name}": ${e.message}`);
    }
    // Size of the common level of detail, counted at the source with today's dates.
    const probe = await ctx.explore.run(m.source.conn, `SELECT COUNT(*) AS n FROM (${c.sql}) dixi_g`, 1);
    if (!probe.ok) throw fail(`Model "${m.name}": the source did not respond to the size check. ${String(probe.error || '').slice(0, 300)}`);
    const rows = Number((Object.values<any>((probe.rows || [])[0] || {}))[0]) || 0;
    if (rows > MAX_ROWS) {
      const cols = g.dims.map((x: Dict) => (pub.fields.find((f: Dict) => f.name === x.col) || {} as Dict).label || x.label || 'a calculated field');
      throw fail(`Model "${m.name}": the report would embed ${rows.toLocaleString('en-US')} rows (at most ${MAX_ROWS.toLocaleString('en-US')}). The data contains one row per ${cols.join(' × ')}. Remove a detailed field (e.g. a drill level or a count of distinct values), apply a shorter date filter, or split the dashboard.`);
    }
    const label = (`m${i + 1}_${slug(m.name)}`).slice(0, 20).replace(/_+$/, '');
    files.push({ path: `queries/${label}.sql`, content: `-- Generated by Dixi from dashboard ${d.code} v${n} — model «${m.name}» v${m.version}, at the common level of detail of its charts.\n`
      + '-- Do not edit by hand: change the dashboard (or the model) and press «Make report draft» again.\n' + c.sql + '\n' });
    // The date column of the embedded rows, so the page and the cockpit can say how far the data really goes (period.js).
    const nd = g.dims.filter((x) => (m.columns.find((y: Dict) => y.name === x.col) || {} as Dict).type === 'date' && [undefined, '', 'day', 'month'].includes(x.level));
    const dateCols = nd.find((x) => x.col === m.dateFilter) || nd[0];
    queries.push(Object.assign({ label, connection: m.source.conn, file: `queries/${label}.sql` }, dateCols && /^[A-Za-z_][\w .-]{0,63}$/.test(dateCols.name) ? { time: dateCols.name } : {}));
    lay[label] = { model: usedCalcs(pub, mine, !!rc), extraDims: P.extra, rows };
    m.columns.forEach((c: Dict) => { const x = !c.hidden && (c.order || c.colors) && g.dims.find((y: Dict) => y.col === c.name && !y.level && !y.row); if (x) (look[label] = look[label] || {})[c.name] = { in: x.name, order: c.order, colors: c.colors }; });      // in: its name in the data file
    // A highlight names a value, so it travels with the order and colors of values: every file is cut to the values in its own rows (inject-lean.mts).
    for (const b of mine.filter((x: Dict) => x.style && x.style.highlight !== undefined)) {
      const S = W.norm(b.view.state), P1 = W.plans(W.fields(pub, S), S); if (P1) g.rewrite(P1.plan.spec).dims.forEach((x: Dict, i: number) => { if (!x.level) (look[label] = look[label] || {})[`highlight:${b.id}:${i}`] = { in: x.col, order: [b.style.highlight] }; });
    }
    for (const b of mine.filter((x: Dict) => x.view.state.mark === 'areas')) {
      const S = W.norm(b.view.state), P1 = W.plans(W.fields(pub, S), S); if (P1) g.rewrite(P1.plan.spec).dims.forEach((x: Dict) => named.push([String(b.view.state.map), { s: label, c: x.col }]));
    }
    for (const f of flt) { const col = f.filter.kind === 'period' && FILTERS.colOn(f.filter, m.id), x = col && `${(pub.fields.find((y: Dict) => y.name === col) || {} as Dict).label || col}: this year and ${f.filter.back} before it. Readers choose the period.`; if (x && P.reach.includes(col) && !scopeOut.scope.includes(x)) scopeOut.scope.push(x); }
    try { figures(pub, g, mine, label, scopeOut); } catch (e) { /* the report works without the descriptions */ }
    info.push({ name: m.name, rows, label });
    if (rc) {
      if (rls && rls.column !== rc) throw fail('Two models of this dashboard use different row-level security columns. A report made from a dashboard supports only one. Use one model, or models secured by the same column.');
      if (rls && (rls.shared || '') !== (m.rls.shared || '')) throw fail('The models of this dashboard use different shared row-level security dimensions. A report made from a dashboard supports only one.');
      rls = { column: rc, shared: m.rls.shared || '', label, rules: m.rls.rules || [], model: m.name, dims: Object.assign(rls ? rls.dims : {}, { [label]: g.dims.find((x) => x.col === rc)!.name }) };
    }
  }
  if (rls) for (const id of Object.keys(maps)) maps[id].cut = named.filter((x: string[]) => x[0] === id).map((x: any[]) => x[1]);
  const spec: Dict = { title: d.name || d.code, version: `${d.code}-v${n}`, note: `From dashboard ${d.code} v${n}`, builder: 'builder/report.html', queries,
    source: { dashboard: d.code, version: n } };
  const block = { scope: scopeOut.scope, columns: scopeOut.columns, metrics: scopeOut.metrics, visuals: scopeOut.visuals };
  if (scopeOut.metrics.length && !RM.check(Object.assign({}, spec, { model: block }))) spec.model = block; else scopeOut.info = {};
  if (rls) spec.rls = { dimension: dimOf(rls), datasets: rls.dims, public: queries.map((q) => q.label).filter((l) => !rls.dims[l]) };
  const rows = details(user, tables, flt, rls, `-- Generated by Dixi from dashboard ${d.code} v${n} — model `); files.push(...rows.files);
  if (tables.length) spec.detail = rows.detail;
  const pages = FILTERS.pages(sp.pages);
  const layout = { title: d.name || d.code, code: d.code, version: n, made: new Date().toISOString(), pages: pages.length ? pages : undefined, theme: sp.theme, skin: STYLE.skin(sp.theme, branding.brand()) || undefined,
    models: lay, blocks: sp.blocks.map((b: Dict) => ({ id: b.id, chart: b.chart, title: b.title, w: b.w, h: b.h, x: b.x, y: b.y, note: b.chart === 'note' ? (b.meta || {} as Dict).note || '' : undefined,
      info: scopeOut.info[b.id], page: pages.length ? b.page : undefined, nofilter: b.nofilter || undefined, filter: (flt.find((f: Dict) => f.id === b.id) || {} as Dict).filter,
      style: b.view && b.view.state ? lookOf(b.style) : undefined, view: b.view && b.view.state ? { model: b.view.model, state: b.view.state } : undefined,
      detail: rows.show[b.id], label: b.view && b.view.state ? Object.keys(lay).find((l) => lay[l].model.id === b.view.model) : undefined })) };
  files.push({ path: 'spec.json', content: JSON.stringify(spec, null, 2) });
  files.push({ path: 'builder/report.html', content: sp.license ? LIC.stampHtml(page(layout, look, maps), sp.license) : page(layout, look, maps) });
  return { files, spec, info, rls };
}

/** The report page: the template with the shared scripts and the layout inlined (a builder page must be self-contained). */
function page(layout: Dict, look: any, maps: any) {
  const rd = (...p: string[]) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8').replace(/<\/script/gi, '<\\/script');
  const V = (require('../viz/viz.js') as typeof import('../viz/viz.js'));
  const parts: Dict = { ENGINE: rd('query', 'engine.js'), LOOKJS: rd('query', 'look.js'), LOOK: LOOK.block(look || {}), TIME: rd('query', 'timecalc.js'), GRAIN: rd('query', 'grain.js'), STYLE: rd('viz', 'style.js'), MARKS: rd('viz', 'marks.js'), STEPS: rd('viz', 'steps.js'), COHORT: rd('query', 'cohort.js'), COHORTCHART: rd('viz', 'retention.js'), TIMELINE: rd('viz', 'timeline.js'), FILTERS: rd('viz', 'filters.js'), DETAIL: layout.blocks.some((b: Dict) => b.detail) ? rd('viz', 'detail.js') : '', TREND: rd('viz', 'trend.js'), FORECAST: rd('viz', 'forecast.js'), VIZ: rd('viz', 'viz.js'), MAPS: MARKS.mapsBlock(maps || {}), PNG: rd('viz', 'png.js'), VIEW: rd('viz', 'view.js'), PARAMS: rd('viz', 'params.js'), LAYOUTJS: rd('builder', 'layout.js'),
    BOARD: rd('viz', 'board.js'), CSS: V.CSS, LAYOUT: JSON.stringify(layout).replace(/</g, '\\u003c'), TITLE: String(layout.title).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' } as Dict<string>)[c]) };
  // The template itself is read as is — only what goes INSIDE its <script> tags is escaped.
  return fs.readFileSync(path.join(__dirname, '..', 'viz', 'report.html'), 'utf8').replace(/\/\*@(\w+)@\*\/|@@(\w+)@@/g, (all, a, b) => { const k = a || b; return k in parts ? parts[k] : all; });
}

/** «Make report draft»: build the package and hand it to Library › Drafts. → { report, preview, version, models, rls, warnings } */
async function draft(user: User, d: Dict, n: any, sp: any) {
  const id = String(d.reportId || d.code || '').toLowerCase();
  if (!/^[a-z0-9][a-z0-9-]{0,38}$/.test(id)) throw fail('This dashboard has no code. Save a version to assign one.');
  const refused = ctx.refused(user, id);
  if (refused) throw fail(refused);
  const other = ctx.codeInUse(id);
  if (other && other !== id) throw fail(`The code ${id.toUpperCase()} is already used by report ${other.toUpperCase()}.`);
  const b = await build(user, d, n, sp);
  const result = ctx.receivePackage(id, b.files, { by: user.email, title: b.spec.title, note: `From dashboard ${d.code} v${n} (Make report draft)` });
  if (result.error) throw fail(result.error);
  const warnings: any[] = [];
  if (b.rls) {
    let found: any[] = [];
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

export { init, draft, build, page, MAX_ROWS };
