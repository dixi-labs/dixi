/* viz/view.ts — what a VIEW means, in one place: Explore's canvas state («S»: shelves of pills, filters, mark, analytics,
 * local calculated fields) on a model → the compiler spec(s) to ask for → the groups → the view model DixiViz draws.
 *
 * The Explore canvas, the Dashboard Builder (blocks drawing live data), the server («Make report draft» works out which
 * numbers a dashboard needs) and a published report (drawing from its embedded data) all read a view through this file,
 * so the same view always asks the same question and is drawn the same way. Stateless: every function takes the field
 * registry F and the state S. Design: the Explore design notes «v4», §2 and A3.
 *
 * Browser: window.DixiView (needs window.DixiQuery, window.DixiLook, window.DixiViz and window.DixiTime). Node: require('./viz/view.js'). */
import type { Answer, AnswerRow, Calc, Field, Fields, Filter, Group, Measure, Named, Pill, Plan, Plans, Shelf, ViewModel, ViewState, VizPill, Value } from '../types/view.js';
import type { Dict } from '../types/core.js';
import Q = require('../query/engine.js');
import V = require('./viz.js');
const time = () => require('../query/timecalc.js') as typeof import('../query/timecalc.js');
import L = require('../query/look.js');
import CO = require('../query/cohort.js');

/** A pill without its place on a shelf: what names it and what it asks for. */
type PillParts = Omit<Pill, 'id'>;
var SHELVES: Shelf[] = ['cols', 'rows', 'filters', 'color', 'size', 'label', 'detail', 'tooltip'];
var DRAW: Exclude<Shelf, 'filters'>[] = ['cols', 'rows', 'color', 'size', 'label', 'tooltip', 'detail'];
var AGGN: Dict<string> = { sum: 'SUM', avg: 'AVG', count: 'CNT', countd: 'CNTD', min: 'MIN', max: 'MAX', median: 'MEDIAN', stdev: 'STDEV' };
function aggName(fn: string) { return AGGN[fn] || fn.toUpperCase(); }                  // p90 → P90

function blank(): ViewState { return { sh: { cols: [], rows: [], filters: [], color: [], size: [], label: [], tooltip: [], detail: [] }, mark: 'auto', labels: false, fit: 'width', totals: false, an: [], locals: [] }; }
/** A state read from a link, storage or a dashboard block may be older or partial: fill in what is missing. */
function norm(S: any): ViewState {
  var b = blank(); if (!S || typeof S !== 'object') return b;
  var o = Object.assign(b, S); o.sh = Object.assign(blank().sh, S.sh || {});
  Object.keys(o.sh).forEach(function (k) { if (!Array.isArray(o.sh[k])) o.sh[k] = []; });
  if (!Array.isArray(o.an)) o.an = []; if (!Array.isArray(o.locals)) o.locals = [];
  return o;
}

/** Field registry of a model (its public form: fields + calcs) + the view's local calculated fields + «Number of rows».
 *  Keys: c:<column> · k:<approved calc> · p:<proposed calc> · l:<local> · #rows. A parameter (viz/params.ts) is a local one with a range. */
function fields(model: Dict, S?: ViewState | null) {
  var F: Dict = {}, more = (model.tables || []).some(function (t: any) { return t.fact; });             // several fact tables: whose rows?
  (model.fields || []).forEach(function (c: any) {
    F['c:' + c.name] = { key: 'c:' + c.name, col: c.name, label: c.label, type: c.type, role: c.role === 'measure' ? 'm' : 'd', agg: c.agg, fmt: c.format || 'number', desc: c.description, time: c.time, table: c.table, fact: c.fact, drill: c.drill ? 'c:' + c.drill : '', order: c.order, colors: c.colors, ordered: c.ordered || L.isList(c.order) };
  });
  Object.keys(F).forEach(function (k) { if (F[k].drill && F[F[k].drill]) F[F[k].drill].parent = k; });
  (model.calcs || []).filter(function (c: any) { return c.status === 'approved'; }).forEach(function (c: any) { F['k:' + c.name] = { key: 'k:' + c.name, label: c.name, role: 'm', def: c.def, calcName: c.name, expr: c.expr, fmt: c.format || 'number', type: 'number' }; });
  (model.calcs || []).filter(function (c: any) { return c.status === 'proposed'; }).forEach(function (c: any) { F['p:' + c.name] = { key: 'p:' + c.name, label: c.name, role: 'm', expr: c.expr, fmt: c.format || 'number', type: 'number', proposed: true }; });
  F['#rows'] = { key: '#rows', label: more ? model.tables[0].label + ' · Number of rows' : 'Number of rows', role: 'm', fmt: 'number', type: 'number', rows: true, of: more ? model.tables[0].label : '' };
  ((S && S.locals) || []).forEach(function (c) { F['l:' + c.name] = { key: 'l:' + c.name, label: c.name, role: c.param ? 'p' : 'm', param: c.param, def: c.def, expr: c.expr, fmt: c.format || 'number', type: 'number', local: true }; });
  // A formula worked out per row is a field like a column: text, dates and TRUE / FALSE group, numbers are aggregated.
  var res = resolver(F);
  Object.keys(F).forEach(function (k) {
    var f = F[k]; if (f.expr === undefined) return;
    var o, ast; try { ast = Q.parse(f.expr, res, { rows: true }); o = Q.info(ast); } catch (e) { return; }      // a broken formula says so when it is used
    if (o.level !== 'row') return;
    if (f.def && f.def.kind === 'bins') f.bin = f.def;
    f.row = true; f.col = f.label; f.type = o.type === 'boolean' ? 'string' : o.type; f.role = o.type === 'number' && !Q.isLabel(ast) && !f.bin ? 'm' : 'd';
    if (f.role === 'm') f.agg = 'sum';
  });
  return F;
}
/** Resolver of the formula language on a registry (labels, case-insensitive). Proposed fields are not usable in formulas. */
function resolver(F: Fields, except?: Field) {                       // except: a field being edited cannot use itself
  var byLabel: Dict = {}, memo: Dict = {};
  Object.keys(F).forEach(function (k) { byLabel[F[k].label.toLowerCase()] = F[k]; });
  var res = function (name: string): Named | null {
    var f = byLabel[String(name).toLowerCase()]; if (!f || f.proposed || f.rows || f === except) return null;
    if (f.col && !f.row) return { kind: 'col', name: f.col, label: f.label, type: f.type };
    if (!memo[f.key]) { memo[f.key] = 'busy'; memo[f.key] = Q.parse(f.expr, res, { rows: true }); if (f.param) memo[f.key] = Q.param(memo[f.key], f.label); } else if (memo[f.key] === 'busy') throw new Error('[' + f.label + '] refers to itself.');
    return { kind: 'calc', name: f.label, ast: memo[f.key] };
  };
  return res;
}

function isM(F: Fields, p: Pill) { return !!F[p.f] && F[p.f].role === 'm'; }
function pills(S: ViewState) { var s = S.sh; return ([] as Pill[]).concat(s.cols, s.rows, s.color, s.size, s.label, s.tooltip, s.detail); }
function timeOf(p: any) { return p.cmp || p.over ? time().label(p) : ''; }
/** Names for the screen, marked as data for the language layer (viz.js): of a field, of a pill. */
function fname(f: Field | undefined) { return !f ? '?' : f.rows ? (f.of ? V.own(f.of) + ' · ' : '') + V.part('Number of rows') : V.own(f.label); }
function said(F: Fields, p: Pill) {
  var f = F[p.f]; if (!f) return '(missing field)';
  var s = pname(F, { f: p.f, agg: p.agg, level: p.level }), at = s.lastIndexOf(f.label);
  return V.part(s.slice(0, at) + fname(f) + s.slice(at + f.label.length)) + (timeOf(p) ? ' · ' + V.part(timeOf(p)) : '');
}
function pname(F: Fields, p: PillParts) {
  var f = F[p.f]; if (!f) return '(missing field)';
  if (f.role === 'm') return (f.col ? aggName(p.agg || f.agg || 'sum') + '(' + f.label + ')' : f.label) + (timeOf(p) ? ' · ' + timeOf(p) : '');
  if (f.type === 'date' && p.level) return (p.level === 'moy' ? 'MONTH OF YEAR' : p.level.toUpperCase()) + '(' + f.label + ')';
  return f.label;
}
/** Does the measure of a pill add up over the values of a dimension? A sum and a count do; an average, a ratio, a distinct
 *  count, a table calculation, a percentage and a total to date (January is in February's too) do not. */
function adds(F: Fields, p: Pill) {
  var f = F[p.f]; if (!f || p.calc || (p.cmp && p.cmp.show === 'pct') || p.over) return false; if (f.rows) return true;
  if (f.col) return /^(sum|count)$/.test(p.agg || f.agg || 'sum');
  try { return Q.runningParts(Q.parse(f.expr, resolver(F), { rows: true })) === null; } catch (e) { return false; }
}
/** A running total of a measure that does not simply add up (a ratio, an average, a formula): what it is made of. */
function runOf(F: Fields, p: Pill) {
  var f = F[p.f]; if (p.calc !== 'run' || !f || f.rows) return null;
  if (f.col && !f.row) return Q.runningParts({ t: 'agg', fn: p.agg || f.agg || 'sum', col: f.col });
  var ast = Q.parse(f.expr, resolver(F), { rows: true });
  return Q.runningParts(f.row ? { t: 'agg', fn: p.agg || f.agg || 'sum', row: ast } : ast);
}
/** The number format of a pill; how many there are of a duration is not a duration. */
function fmtOf(f: any, p: Pill) { return L.isDuration(f.fmt) && /^count/.test(p.agg || f.agg || '') ? 'number' : f.fmt || 'number'; }
function vizPill(F: Fields, p: Pill): VizPill { var f = F[p.f] || ({} as Field); return { id: p.id, f: p.f, run: runOf(F, p) || undefined, bin: f.bin, kind: f.role === 'm' ? 'm' : 'd', label: pname(F, p), said: said(F, p), level: f.role === 'd' && f.type === 'date' ? p.level : undefined, fmt: p.cmp && p.cmp.show === 'pct' ? 'pct' : fmtOf(f, p), calc: p.calc, sort: p.sort, order: f.order, colors: f.colors,
  adds: f.role === 'm' ? adds(F, p) : undefined, change: !!(p.cmp && p.cmp.show !== 'value') || p.calc === 'diff' || p.calc === 'pdiff' || undefined, carry: !!p.over || p.calc === 'run' || undefined, seq: f.role === 'd' && (f.type === 'date' || f.type === 'number' || !!f.bin || !!f.ordered || L.isList(f.order)) || undefined }; }

/** The coordinate fields of a model, found by name: numbers called latitude / longitude (or lat, lng, vĩ độ, kinh độ …). */
function geo(F: Fields) {
  var find = function (re: RegExp) { return Object.keys(F).filter(function (k) { var f = F[k]; return f.col && f.type === 'number' && !f.bin && (re.test(String(f.col).toLowerCase().replace(/_/g, ' ')) || re.test(String(f.label).toLowerCase().replace(/_/g, ' '))); })[0]; };
  var lat = find(/(^| )(lat|latitude|vi do|vĩ độ)( |$)/), lon = find(/(^| )(lng|lon|long|longitude|kinh do|kinh độ)( |$)/);
  return lat && lon ? { lat: lat, lon: lon } : null;
}

/* ── state → compiler spec ──────────────────────────────────────────────────────────────────── */
/** A measure of a pill, next to another period when the pill says so ({ cmp } | { over }: query/timecalc.js). */
function measDef(F: Fields, p: PillParts) { var d = measBase(F, p); if (p.cmp) d.cmp = p.cmp; else if (p.over) d.over = p.over; return d; }
function measBase(F: Fields, p: PillParts): Measure { var f = F[p.f]; if (!f) throw new Error('A field of this view is no longer in the model.'); if (f.rows) return Object.keys(F).some(function (k) { return F[k].fact; }) ? { fn: 'count', fact: '' } : { fn: 'count' }; if (f.row) return { col: f.col, fn: p.agg || f.agg || 'sum' }; if (f.calcName || f.local) return { calc: f.label }; if (f.proposed) return { expr: f.expr }; return { col: f.col, fn: p.agg || f.agg || 'sum' }; }
function dimDef(F: Fields, p: Pill) { var f = F[p.f]; if (!f) throw new Error('A field of this view is no longer in the model.'); return f.type === 'date' && p.level ? { col: f.col, level: p.level } : { col: f.col }; }
function filterDefs(F: Fields, S: ViewState, skipId?: string) {
  var out: any[] = [], having: any[] = [];
  S.sh.filters.forEach(function (p) {
    if (p.id === skipId) return;
    var f = F[p.f];
    // Left out silently, the view would show more rows than it says.
    if (!f) { if (p.vals || p.rel || p.top || p.contains || p.min != null || p.max != null) throw new Error('A filter of this view uses a field that is no longer in the model. Remove the filter.'); return; }
    if (f.role === 'm') { if (p.min != null || p.max != null) having.push({ def: measDef(F, p), min: p.min, max: p.max }); return; }
    if (p.rel) return out.push({ col: f.col, op: 'rel', rel: p.rel });
    if (p.top) return out.push(Object.assign(dimDef(F, p), { op: 'top', n: p.top.n, dir: p.top.dir, by: measDef(F, { f: p.top.by, agg: (F[p.top.by] || {}).agg }) }));
    if (p.contains) return out.push({ col: f.col, op: 'contains', value: p.contains });
    if (p.vals) out.push(Object.assign(dimDef(F, p), { op: p.mode === 'out' ? 'notin' : 'in', values: p.vals }));
  });
  return { filters: out, having: having };
}
/** The formulas a question carries: the view's own fields, proposed ones it uses, and those of filters from other charts. */
function calcsOf(F: Fields, S: ViewState, ps: Pill[], extra?: Filter[]) {
  var out = S.locals.map(function (c) { return c.param ? { name: c.name, expr: c.expr, param: 1 } : { name: c.name, expr: c.expr } as Calc; });
  ps.concat(S.sh.filters).forEach(function (p) { var f = F[p.f]; if (f && f.proposed && f.row && !out.some(function (c) { return c.name === f.label; })) out.push({ name: f.label, expr: f.expr! }); });
  (extra || []).forEach(function (x) {
    if (!x.def || out.some(function (c) { return c.name === x.def!.name; })) return;
    var expr = x.def.expr;                             // a parameter of another chart: this one may use its name for something else
    (x.def.uses || []).forEach(function (p: Calc) { var c = out.filter(function (y) { return y.name.toLowerCase() === p.name.toLowerCase(); })[0]; if (!c) out.push({ name: p.name, expr: p.expr, param: 1 }); else if (!c.param) expr = expr.split('[' + p.name + ']').join('(' + p.expr + ')'); });
    out.push({ name: x.def.name, expr: expr });
  });
  return out;
}
/** A calculated field on its own, readable outside its view: the formula written out, under a name no other field has. */
function defOf(F: Fields, f: Field) { var ast = Q.parse(f.expr, resolver(F), { rows: true }); var o: Calc = { name: Q.idOf(ast), expr: Q.unparse(ast, true) }, uses = Object.keys(F).filter(function (k) { return F[k].param && o.expr.indexOf('[' + F[k].label + ']') >= 0; }).map(function (k) { return { name: F[k].label, expr: F[k].expr! }; }); if (uses.length) o.uses = uses; return o; }
/** Spec for a set of pills; di / mi say where each pill's value sits in an answer row. */
function specFor(F: Fields, S: ViewState, ps: Pill[], extra?: Filter[]): Plan {
  var dims: any[] = [], meas: any[] = [], dimIdx: Dict = {}, mi: Dict = {}, k: any;
  ps.forEach(function (p) {
    if (isM(F, p)) { k = JSON.stringify(measDef(F, p)); var i = meas.findIndex(function (x) { return JSON.stringify(x) === k; }); if (i < 0) { meas.push(measDef(F, p)); i = meas.length - 1; } mi[p.id] = i; }
    else { k = JSON.stringify(dimDef(F, p)); var j = dims.findIndex(function (x) { return JSON.stringify(x) === k; }); if (j < 0) { dims.push(dimDef(F, p)); j = dims.length - 1; } dimIdx[p.id] = j; }
  });
  var f = filterDefs(F, S);
  var having = f.having.map(function (h) { var k2 = JSON.stringify(h.def), i = meas.findIndex(function (x) { return JSON.stringify(x) === k2; }); if (i < 0) { meas.push(h.def); i = meas.length - 1; } return { m: i, min: h.min, max: h.max }; });
  // Running totals of ratios: ask for their parts too, after everything else (the places of the measures do not move).
  var pi: Dict = {};
  ps.forEach(function (p) {
    var r = isM(F, p) ? runOf(F, p) : null; if (!r || !r.parts) return;
    pi[p.id] = {};
    r.parts.forEach(function (x) {
      var d = x.row ? { expr: x.fn.toUpperCase() + '(' + Q.unparse(x.row, true) + ')' } : x.col ? { col: x.col, fn: x.fn } : { fn: 'count' }, k3 = JSON.stringify(d), at = meas.findIndex(function (y) { return JSON.stringify(y) === k3; });
      if (at < 0) { meas.push(d); at = meas.length - 1; } pi[p.id][x.name] = at;
    });
  });
  return { spec: { dims: dims, measures: meas, filters: f.filters.concat((extra || []).map(function (x) { return x.def ? Object.assign({}, x, { def: undefined, col: x.def!.name }) : x; })), having: having, calcs: calcsOf(F, S, ps, extra) }, di: dimIdx, mi: mi, pi: pi };
}
function perIn(F: Fields, src: string) { try { return Q.hasPer(Q.parse(src, resolver(F), { rows: true })); } catch (e) { return false; } }
/** The fields of a cohort view: a date, who, at most one measure. why = what is missing or too much, in words. */
function cohortOf(F: Fields, S: ViewState): { why?: string; date: Pill; id: Pill; m?: Pill; level: string } {
  var seen: Dict = {}, ps = pills(S).filter(function (p) { var k = JSON.stringify([p.f, p.agg, p.cmp, p.over]); return F[p.f] && !seen[k] && (seen[k] = 1); }), ds = ps.filter(function (p) { return !isM(F, p); }), ms = ps.filter(function (p) { return isM(F, p); });
  var date = ds.filter(function (p) { return F[p.f].type === 'date'; })[0], ids = ds.filter(function (p) { return p !== date; }), m = ms[0], lv = (date && date.level) || 'month', why = '';
  if (!date || ids.length !== 1 || ms.length > 1) why = 'Cohort retention requires a date, a field that says who, such as a customer ID on Detail, and at most one measure.';
  else if (CO.LEVELS.indexOf(lv) < 0) why = 'In a cohort, the date needs to be by day, week, month, quarter or year.';
  else if (m && (m.cmp || m.over || m.calc)) why = 'A cohort needs the measure itself, without a comparison or a table calculation.';
  else if (m && F[m.f] && F[m.f].expr !== undefined && perIn(F, F[m.f].expr!)) why = 'PER is not available in a cohort. Use a measure without it.';
  else if (S.sh.filters.some(function (p) { return isM(F, p) && (p.min != null || p.max != null); })) why = 'A filter on a measure is not available in a cohort. Remove it.';
  else if (ps.concat(S.sh.filters).some(function (p) { return F[p.f] && F[p.f].fact; })) why = 'A cohort reads the main table of a model, not a further fact table.';
  return { why: why, date: date, id: ids[0], m: m, level: lv };
}
/** Everything one view asks for: the main question, and the column totals of a table when Totals is on.
 *  extra = filters added from outside the view (a dashboard's cross-filters). */
function plans(F: Fields, S: ViewState, extra?: Filter[]): Plans | null {
  var ps = pills(S);
  if (!ps.length) return null;
  var type = V.resolve(vm(F, S, [], 800, 400));
  var use = ps;
  if (type === 'cohort') {
    var co = cohortOf(F, S); if (co.why) return { type: type, use: [], plan: specFor(F, S, S.sh.filters.length ? [] : ps.slice(0, 1), extra), plan2: null, colP: null };
    var pl = specFor(F, S, [co.date, co.id].concat(co.m || []), extra), who = pl.spec.dims[pl.di[co.id.id]].col, at = { col: F[co.date.f].col!, level: co.level };
    if (!co.m) pl.spec.measures = [{ col: who, fn: 'countd' }];
    pl.spec.dims = [at, at]; pl.spec.cohort = { id: who, date: at.col, level: co.level }; pl.di = {};
    return { cohort: true, type: type, use: co.m ? [co.m] : [], plan: pl, plan2: null, colP: null };
  }
  if (type === 'kpi' && S.kpi && (S.kpi.cmp || S.kpi.line)) return numbers(F, S, ps, type, extra);
  if (type === 'pie') { var D0 = S.sh.color.filter(function (p) { return !isM(F, p); })[0] || ps.filter(function (p) { return !isM(F, p); })[0]; use = ps.filter(function (p) { return isM(F, p) || p === D0; }); }
  var plan = specFor(F, S, use, extra), plan2 = null, colP = null;
  if (S.totals && type === 'table') { colP = S.sh.cols.filter(function (p) { return !isM(F, p); }); plan2 = specFor(F, S, colP.concat(ps.filter(function (p) { return isM(F, p); })), extra); }
  return { type: type, use: use, plan: plan, plan2: plan2, colP: colP };
}
/** Big numbers with the same number of another period next to them, and their line over time (a second question). */
function numbers(F: Fields, S: ViewState, ps: Pill[], type: string, extra?: Filter[]): Plans {
  var k = S.kpi!, ms = ps.filter(function (p) { return isM(F, p) && !p.cmp && !p.over && !p.calc; }), use = ps.slice(), plan = specFor(F, S, ps, extra), plan2 = null, colP: any = null, out: any = {};
  var dates = Object.keys(F).filter(function (x) { return F[x].role === 'd' && F[x].type === 'date' && F[x].col && !F[x].row; }), on = function (key: string) { return plan.spec.filters.filter(function (f) { return f.col === F[key].col && Q.PARTS.indexOf(f.level!) < 0; }); };
  var shown = dates.filter(function (x) { return on(x).length; });
  if (k.cmp) {
    if (!shown.some(function (x) { return time().windowOf(on(x), new Date()).lo; })) out.why = 'Add a date filter to compare.';
    else { ms.forEach(function (p) { use.push(Object.assign({}, p, { id: p.id + '~was', cmp: { to: k.cmp, show: 'value' } })); }); plan = specFor(F, S, use, extra); }
  }
  if (k.line) {
    var at = k.date && dates.indexOf(k.date) >= 0 ? k.date : shown[0] || dates[0];
    if (at) { out.level = lineLevel(on(at)); colP = [{ id: '~t', f: at, level: out.level }]; plan2 = specFor(F, S, colP.concat(ms), extra); }
  }
  return { type: type, use: use, plan: plan, plan2: plan2, colP: colP, kpi: out };
}
/** The steps of that line: days for a period of three months or less, else months. Decided from the filters alone, never from the clock:
 *  a report and the server that made its data must ask for the same thing. */
function lineLevel(fs: Filter[]) {
  return fs.some(function (f) {
    if (f.op === 'rel') return !f.back && ['l7d', 'l30d', 'mtd', 'l3'].indexOf(f.rel!) >= 0;
    if (f.op === 'in') return f.level !== 'year' && f.level !== 'quarter' && (f.values || []).length <= (f.level === 'month' ? 3 : f.level === 'week' ? 14 : 100);
    return f.op === 'span' && !!f.from && !!f.to && (Date.parse(f.to) - Date.parse(f.from)) / 864e5 <= 100;
  }) ? 'day' : 'month';
}
function toGroups(rows: AnswerRow[], plan: Plan, ps: Pill[]) {
  var nd = plan.spec.dims.length, val = function (r: AnswerRow, i: number) { var x = r[nd + i]; return x === null || x === undefined || x === '' ? null : Number(x); };
  return rows.map(function (r) {
    var g: Group = { v: {}, m: {}, c: {} };
    Object.keys(plan.pi || {}).forEach(function (id) { g.parts = g.parts || {}; g.parts[id] = {}; Object.keys(plan.pi[id]).forEach(function (n) { g.parts![id][n] = val(r, plan.pi[id][n]); }); });
    ps.forEach(function (p) {
      if (p.id in plan.di) { var v = r[plan.di[p.id]], d = plan.spec.dims[plan.di[p.id]]; g.v[p.id] = d.level ? Q.levelOf(v, d.level) : p.bin && v !== null && v !== undefined && v !== '' ? Number(v) : v; }
      if (p.id in plan.mi) g.m[p.id] = val(r, plan.mi[p.id]);
    });
    return g;
  });
}
function binned(F: Fields, ps: Pill[]) { return ps.map(function (p) { var f = F[p.f]; return f && f.bin ? Object.assign({}, p, { bin: 1 }) : p; }); }
/** Ranges of a number on an axis: the ones without rows are drawn too, at 0 — leaving them out would bend the distribution. */
function fillBins(F: Fields, S: ViewState, groups: Group[]) {
  var ax = S.sh.cols.concat(S.sh.rows).filter(function (p) { return !isM(F, p); }), p = ax.length === 1 && F[ax[0].f] && F[ax[0].f].bin ? ax[0] : null;
  if (!p || !groups.length || p.sort === 'md' || p.sort === 'ma') return groups;
  var have: Dict = {}, lo = Infinity, hi = -Infinity;
  groups.forEach(function (g) { var v = g.v[p!.id]; if (v === null || v === undefined) return; have[v] = 1; lo = Math.min(lo, v); hi = Math.max(hi, v); });
  Q.binSteps(F[p.f].bin!, lo, hi).forEach(function (x) {
    if (have[x]) return;
    var g: Group = { v: Object.assign({}, groups[0].v), m: {}, c: {} }, ms = pills(S).filter(function (q) { return isM(F, q); });
    g.v[p!.id] = x; pills(S).forEach(function (q) { if (q.f === p!.f) g.v[q.id] = x; });
    ms.forEach(function (q) { var f = F[q.f], fn = q.agg || f.agg; g.m[q.id] = f.rows || (f.col && (fn === 'sum' || fn === 'count' || fn === 'countd')) ? 0 : null; });
    groups.push(g);
  });
  return groups;
}
/** Answers (rows of the main plan, rows of the totals plan or null) → { groups, grand }. */
function answer(F: Fields, S: ViewState, P: Plans, rows: Answer, rows2?: AnswerRow[] | null) {
  if (rows.look) L.apply(F, rows.look);              // a person with a scope: order and colours of the values in these rows
  if (P.cohort) return { groups: rows.map(function (r): Group { var v = r[2] === null || r[2] === undefined || r[2] === '' ? null : Number(r[2]), m: Dict = {}; P.use.forEach(function (p) { m[p.id] = v; }); return { v: {}, m: m, co: { first: r[0], at: r[1], v: v, lo: r[3], hi: r[4] } }; }), grand: null, note: rows.note || '', look: rows.look };
  var groups = fillBins(F, S, toGroups(rows, P.plan, binned(F, P.use))), grand: any = null;
  if (P.plan2 && rows2) {
    var g2 = toGroups(rows2, P.plan2, P.colP!.concat(pills(S).filter(function (p) { return isM(F, p); })));
    grand = { m: {}, byCol: {} };
    g2.forEach(function (g) { var k = JSON.stringify(P.colP!.map(function (p) { return g.v[p.id]; })); grand!.byCol![k] = g.m; if (!P.colP!.length) grand!.m = g.m; });
  }
  return { groups: groups, grand: grand, note: rows.note || '', look: rows.look };
}
/** The date filters on the field of the axis, for the periods they cut in two (marks.js, cutBy). extra: filters from other charts. */
function cutsOf(F: Fields, S: ViewState, extra: Filter[] | undefined, day: string) {
  var ax = S.sh.cols.map(function (q) { return F[q.f] || {}; }).filter(function (f) { return f.type === 'date'; }), on = function (f: Field | undefined) { return f && ax.some(function (a) { return a === f || (f.col && a.col === f.col); }); }, out: any[] = [];
  var list = function (level: string | undefined, vals: Value[], no?: boolean) { var v: Dict<number> = {}; level = level || 'day'; vals.forEach(function (x) { if (x !== null) v[Q.levelOf(x, level)] = 1; }); out.push({ level: level, vals: v, out: no }); };
  S.sh.filters.forEach(function (p) {
    if (!on(F[p.f])) return;
    if (p.rel) { var w = Q.relRange(p.rel, new Date(day + 'T00:00:00Z')); out.push({ from: w[0], to: w[1] }); } else if (p.top) out.push({ level: p.level || 'day', top: true }); else if (p.vals) list(p.level, p.vals, p.mode === 'out');
  });
  (extra || []).forEach(function (x) {
    if (x.def || !ax.some(function (a) { return a.col === x.col; })) return;
    if (x.values) list(x.level, x.values, x.op === 'notin'); else if (x.op === 'rel') { var w = Q.relRange(x.rel, new Date(day + 'T00:00:00Z')); out.push({ from: w[0], to: w[1] }); } else if (x.op === 'span') out.push({ from: x.from, to: x.to });
  });
  return out;
}
/** opts: { today: ISO day (default: the clock of this computer), shapes: areas of a filled map, extra: filters from outside the view, kpi: of its plans, note: of its answer } */
function vm(F: Fields, S: ViewState, groups: Group[], width: number, height: number, opts?: Dict): ViewModel {
  var o = opts || {}, now = new Date(), day = o.today || new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  var sh = S.sh, P = function (a: Pill[]) { return a.map(function (p) { return vizPill(F, p); }); };
  var co: any = null; if (S.mark === 'cohort') { var c = cohortOf(F, S), cf = c.m && F[c.m.f]; co = { why: c.why, level: c.level, name: c.date && fname(F[c.date.f]), m: c.m && vizPill(F, c.m), zero: !!cf && (cf.rows || /^(count|countd)$/.test(c.m!.agg || cf.agg || '') || adds(F, c.m!)), num: !!(S.cohort && S.cohort.num), curve: !!(S.cohort && S.cohort.curve) }; }
  var kpi: any = null; if (S.kpi && (S.kpi.cmp || S.kpi.line)) { kpi = Object.assign({ cmp: S.kpi.cmp, line: S.kpi.line, down: {}, note: o.note }, o.kpi); pills(S).forEach(function (p) { if (S.kpi!.down && S.kpi!.down[p.f]) kpi.down[p.id] = 1; }); }
  return { cohort: co, kpi: kpi, shelves: { cols: P(sh.cols), rows: P(sh.rows), color: P(sh.color), size: P(sh.size), label: P(sh.label), tooltip: P(sh.tooltip), detail: P(sh.detail) },
    groups: groups, mark: S.mark, labels: S.labels, fit: S.fit, totals: S.totals, analytics: S.an, today: day, cuts: cutsOf(F, S, o.extra, day), shapes: o.shapes, width: width, height: height };
}
/** The filters of a view in words, for a picture of it: the values themselves, not only how many. Marked, as is the title. */
function filterTexts(F: Fields, S: ViewState) { return S.sh.filters.filter(function (p) { return F[p.f]; }).map(function (p) { return filterText(F, p, 5); }).filter(Boolean); }
/** One filter in words; most = how many values are written out (none: their number). '' = it filters nothing. */
function filterText(F: Fields, p: Pill, most?: number) {
  var f = F[p.f], own = V.own, name = V.part(f.role === 'm' || (f.type === 'date' && p.level && !p.rel) ? said(F, p) : fname(f));
  if (f.role === 'm') return p.min == null && p.max == null ? '' : name + (p.min != null ? ' ≥ ' + V.fmt(p.min, fmtOf(f, p)) : '') + (p.max != null ? ' ≤ ' + V.fmt(p.max, fmtOf(f, p)) : '');
  if (p.rel) return name + ': ' + V.part(Q.RELATIVE[p.rel]);
  if (p.top) return name + ': ' + V.part((p.top.dir === 'bottom' ? 'Bottom ' : 'Top ') + own(p.top.n) + ' by ' + fname(F[p.top.by]));
  if (p.contains) return name + ' contains ' + own('"' + p.contains + '"');
  if (!p.vals) return '';
  if (!most) return name + ': ' + V.part(p.mode === 'out' ? 'excluding ' + own(p.vals.length) : own(p.vals.length) + ' selected');
  var shown = p.vals.slice(0, most).map(function (v) { return V.said(vizPill(F, p), v); }).join(', ') + (p.vals.length > most ? ' +' + (p.vals.length - most) : '');
  return name + ': ' + (p.mode === 'out' ? V.part('excluding ' + V.part(shown)) : shown);
}
function title(F: Fields, S: ViewState) {
  if (S.mark === 'cohort') { var c = cohortOf(F, S); if (!c.why) return V.part((c.m ? V.part(fname(F[c.m.f]) + ' after the first ' + fname(F[c.date.f])) : V.part('Retention of ' + fname(F[c.id.f]))) + ' by ' + V.part(Q.LEVEL_NAME[c.level].toLowerCase())); }
  if (S.mark === 'gantt') { var bars = S.sh.rows.filter(function (p) { return !isM(F, p) && !(F[p.f] && F[p.f].type === 'date'); }).map(function (p) { return fname(F[p.f]); }); if (bars.length) return V.part('Timeline of ' + V.part(bars.join(', '))); }
  var map = S.mark === 'map', part = V.part, m = (map ? S.sh.size.concat(S.sh.color) : S.sh.rows.concat(S.sh.cols)).filter(function (p) { return isM(F, p); }); if (!m.length && !map) m = pills(S).filter(function (p) { return isM(F, p); });
  var d = S.sh.rows.concat(S.sh.cols, S.sh.color, map || ['treemap', 'sunburst', 'funnel', 'areas', 'waterfall', 'steps', 'bullet', 'gauge'].indexOf(S.mark) >= 0 ? S.sh.detail : []).filter(function (p) { return !isM(F, p); });
  var names: any[] = []; m.forEach(function (p) { var n = (p.calc ? part(part(Q.CALCS[p.calc]) + ' of ' + fname(F[p.f])) : fname(F[p.f])) + (timeOf(p) ? ' ' + part(timeOf(p)) : ''); if (names.indexOf(n) < 0) names.push(n); });
  var dn: any[] = []; d.forEach(function (p) { var f = F[p.f] || {}; var n = f.type === 'date' && p.level ? part(Q.LEVEL_NAME[p.level].toLowerCase()) : fname(F[p.f]); if (dn.indexOf(n) < 0) dn.push(n); });
  var what = names.length ? names.join(S.mark === 'funnel' ? ' / ' : ', ') : map ? 'Map' : 'Rows';
  return dn.length ? part(what) + ' by ' + part(dn.join(', ')) : what;
}

export = { SHELVES, DRAW, AGGN, blank, norm, fields, resolver, isM, pills, cohortOf,
  defOf, geo, pname, said, fname, filterText, fmtOf, vizPill, measDef, dimDef, filterDefs, specFor, plans,
  toGroups, answer, vm, title, filterTexts };
