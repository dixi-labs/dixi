/* query/grain.ts — a dashboard's data at ONE common level of detail, and every block recomputed from it in JavaScript.
 *
 * A published Dixi report is a snapshot with its data embedded. To make a dashboard interactive (click a bar → the other
 * charts filter; drill Region → Store) without asking the source again, «Make report draft» asks the source ONCE per model
 * for the union of what the blocks need — the «grain» — and the page recomputes each block from those rows
 * (the Explore design notes «v4» §3, step A3).
 *
 *   design(model, specs, opts) → the grain: dimensions (each column at the finest level any block uses), base aggregates
 *                                 (SUM / COUNT / MIN / MAX per column, number of rows), filters every block shares (pushed
 *                                 to the source), and a rewrite of each block's spec onto the grain's columns.
 *   runJs(rows, jsSpec, today)  → the block's answer rows [dims…, measures…], the same shape the source gives.
 *
 * Re-aggregation is exact: SUM of sums, COUNT = SUM of counts, AVG = SUM of sums / SUM of counts, MIN of mins, MAX of
 * maxes; COUNT DISTINCT keeps the counted column in the grain and counts it here;
 * a median or a percentile keeps its column too, with the number of rows of each value. Formulas are rewritten the same way.
 * What depends per row on a parameter ([Limit] in IF [Revenue] > [Limit]…) cannot be totalled beforehand: the columns it reads stay, with
 * the number of rows, and the page works the field out again for each value of the parameter (made).
 *   answer(rows, grain, spec, today) → the rows of a block, comparisons with another period included (query/timecalc.js).
 * Browser: window.DixiGrain (needs window.DixiQuery; window.DixiTime for comparisons). Node: require('./query/grain.js'). */
import type { Ast, Calc, Made, Measure, Named, Resolver, Row, Spec } from '../types/view.js';
import type { Dict } from '../types/core.js';
import Q = require('./engine.js');
import CO = require('./cohort.js');
const time = () => require('./timecalc.js') as typeof import('./timecalc.js');

var FINE: Dict<number> = { year: 1, quarter: 2, month: 3, day: 4, '': 5 };       // '' = the raw value; weeks and parts of a date: see design()
var DAY_REL: Dict<number> = { l7d: 1, l30d: 1, mtd: 1 };                          // windows that do not start on a month boundary

/** Formula resolver on a model's public form (fields by name or label, approved calcs, + local ones) — the same rules
 *  as query/sql.js resolver(), so a formula means the same thing in the browser and at the source. */
function resolverOf(model: Dict, locals?: Calc[]) {
  var cols: Dict = {}, calcs: Dict = {}, busy: Dict = {};
  (model.fields || model.columns || []).forEach(function (c: any) { if (c.hidden) return; cols[String(c.name).toLowerCase()] = c; if (c.label) cols[String(c.label).toLowerCase()] = c; });
  var all = (model.calcs || []).filter(function (c: any) { return c.status === 'approved'; }).concat(locals || []);
  var res = function (name: string): Named | null {
    var k = String(name).toLowerCase(), c = cols[k];
    if (c) return { kind: 'col', name: c.name, label: c.label || c.name, type: c.type };
    var f = all.filter(function (x: any) { return String(x.name).toLowerCase() === k; })[0];
    if (!f) return null;
    if (!calcs[k]) { if (busy[k]) throw new Error('[' + f.name + '] refers to itself.'); busy[k] = 1; try { calcs[k] = Q.parse(f.expr, res, { rows: true }); if (f.param) calcs[k] = Q.param(calcs[k], f.name); } finally { delete busy[k]; } }
    return { kind: 'calc', name: f.name, ast: calcs[k] };
  };
  return res;
}
function typeOf(model: Dict, col: string) { var c = (model.fields || model.columns || []).filter(function (x: any) { return x.name === col; })[0]; return c ? c.type : ''; }
/** A field named by its column name or its label → { key, type, row? }. A field calculated per row is named after its formula, so
 *  two charts that each have an «Order size» of their own never share a column. Hidden columns do not exist here. */
function fieldsOf(model: Dict) {
  var canon = canonOf(model);
  return function (col: any, res?: Resolver): { key: string; type: string; row?: Ast } {
    try { var c = canon(col); return { key: c, type: typeOf(model, c) }; } catch (e) {
      var f = res && res(String(col == null ? '' : col)); if (!f || f.kind !== 'calc') throw e;
      var o = Q.info(f.ast); if (o.level !== 'row') throw e;
      return { key: Q.idOf(f.ast), type: o.type === 'boolean' ? 'string' : o.type, row: f.ast };
    }
  };
}
function canonOf(model: Dict) {
  var by: Dict = {};
  (model.fields || model.columns || []).forEach(function (c: any) { if (c.hidden) return; by[String(c.name).toLowerCase()] = c.name; if (c.label) by[String(c.label).toLowerCase()] = c.name; });
  return function (col: string) { var k = by[String(col == null ? '' : col).toLowerCase()]; if (!k) throw new Error('No field "' + String(col).slice(0, 60) + '" in this model.'); return k; };
}
function measureAst(m: Measure, res: Resolver, field: any): Ast {
  if (m.calc !== undefined) { var r = res(m.calc); if (!r || r.kind !== 'calc') throw new Error('No calculated field "' + String(m.calc).slice(0, 60) + '".'); return r.ast; }
  if (m.expr !== undefined) return Q.parse(m.expr, res, { rows: true });
  if ((m.fn || 'sum') === 'count' && !m.col) return { t: 'agg', fn: 'count', col: null } as any;
  var f = field(m.col, res);
  return f.row ? { t: 'agg', fn: m.fn || 'sum', row: f.row, name: String(m.col) } as any : { t: 'agg', fn: m.fn || 'sum', col: f.key };
}
function walkAggs(ast: Ast, fn: any) {
  if (!ast) return;
  if (ast.t === 'agg') return fn(ast);
  Q.kids(ast).forEach(function (x) { walkAggs(x, fn); });
}
var KEY = function (f: any) { return JSON.stringify(f); };

/**
 * model: public form ({ fields, calcs }); specs: compiler specs of every block (and totals / sub-questions) on it.
 * opts.extraDims: [{ col, level? }] kept in the grain whatever the blocks say (row-level security column, drill
 * levels, cross-filter fields).
 * opts.reach: dates whose period the reader of the page sets (viz/filters.ts). Every chart then asks for a relative window on that date; the
 * source is asked for one that holds them all, and the page cuts it. → { dims, measures, pushed, rewrite(spec) → jsSpec }
 */
function design(model: Dict, specs: Spec[], opts?: Dict) {
  opts = opts || {};
  var field = fieldsOf(model), rows: Dict = {}, labels: Dict = {};                // rows: key of a calculated field → its formula
  // Charts that compare with another period need days, and days from before the window they show. Their date filter is then
  // applied in the browser; the source is asked for the same window, begun earlier.
  var timed = specs.filter(function (sp) { return time() && time().has(sp); }), when: any = null, early: any = null, back = 0;
  var env = function (sp: Spec) { var res = resolverOf(model, sp.calcs); return { isDate: function (c: any) { try { return field(c, res).type === 'date'; } catch (e) { return false; } }, today: new Date() }; };
  if (timed.length) {
    when = field(time().dateOf(timed[0], env(timed[0])), resolverOf(model, timed[0].calcs)).key;
    timed.forEach(function (sp) { if (field(time().dateOf(sp, env(sp)), resolverOf(model, sp.calcs)).key !== when) throw new Error('The charts of this dashboard compare periods on two different date fields. Use one date field in all of them.'); });
    back = Math.max.apply(null, timed.map(function (sp) { return time().monthsBack(sp, env(sp)); }));
    var on = specs.map(function (sp) { return (sp.filters || []).filter(function (f) { return f.op !== 'top' && Q.PARTS.indexOf(f.level!) < 0 && safeKey(f, sp) === when; }); });
    var rels = on.map(function (fs) { return fs.filter(function (f) { return f.op === 'rel'; })[0]; });
    if (rels.every(function (f) { return f && f.rel === rels[0].rel; })) early = { col: when, op: 'rel', rel: rels[0].rel, back: back };
    else if (!rels.some(Boolean) && on.every(function (fs) { return time().windowOf(fs, new Date()).lo; })) early = { col: when, op: 'span', from: Q.addDate(on.map(function (fs) { return time().windowOf(fs, new Date()).lo; }).sort()[0], 'month', -back) };
  }
  // The widest of the windows on a date the reader moves; null when a chart has none, and so needs all of it.
  var START: Dict<number> = { l7d: 1, l30d: 1, l3: 2, l6: 5, l12: 11, mtd: 0, ty: 0, ly: 12 }, reach: Dict = {};          // months before January of this year in which a window can begin
  (opts.reach || []).forEach(function (c: any) {
    var key = field(c).key, most = 0, all = specs.length > 0 && specs.every(function (sp) {
      if (sp.cohort) return false;
      var own = (sp.filters || []).filter(function (f) { return f.op === 'rel' && safeKey(f, sp) === key; }).map(function (f) { return START[f.rel!] + (Number(f.back) || 0); });
      if (own.length) most = Math.max(most, Math.min.apply(null, own)); return own.length > 0;
    });
    reach[key] = all ? { col: key, op: 'rel', rel: 'ty', back: most + (when === key ? back : 0) } : null;
    if (when === key) early = null;
  });
  if (early && early.col !== model.dateFilter && specs.some(function (sp) { return sp.cohort && field(sp.cohort.date, resolverOf(model, sp.calcs)).key === when; })) early = null;      // cohorts look for the first order in all rows
  /** Does a filter choose cohorts, and not rows (query/cohort.ts)? */
  function starts(f: any, sp: Spec) { if (!sp.cohort) return false; var d = safeKey({ col: sp.cohort.date }, sp); return d !== model.dateFilter && safeKey(f, sp) === d; }
  function safeKey(f: any, sp: Spec) { try { return field(f.col, resolverOf(model, sp.calcs)).key; } catch (e) { return ''; } }
  // Filters every block shares go to the source (smaller grain); a required date filter can only be honoured this way.
  var shared: any = null;
  specs.forEach(function (sp) {
    // (a filter on a field calculated per row stays in the browser: its name can mean something else in another chart)
    var mine = (sp.filters || []).filter(function (f) { if (f.op === 'top' || starts(f, sp) || (Q.PARTS.indexOf(f.level!) < 0 && (when && safeKey(f, sp) === when || safeKey(f, sp) in reach))) return false; try { return !field(f.col, resolverOf(model, sp.calcs)).row; } catch (e) { return true; } }).map(KEY);
    shared = shared === null ? mine : shared.filter(function (k: any) { return mine.indexOf(k) >= 0; });
  });
  shared = shared || [];
  var pushed = shared.map(function (k: any) { return JSON.parse(k); }).concat(early ? [early] : [], Object.keys(reach).map(function (k) { return reach[k]; }).filter(Boolean));
  var dims: Dict = {}, order: any[] = [], base: Dict = {}, border: any[] = [];
  // Year ⊃ quarter ⊃ month ⊃ day: one column at the finest level serves them all. Weeks cut across months, and weekdays, months of
  // the year and hours come round again: each is a column of its own, worked out by the source.
  var APART: Dict<number> = { week: 1 }; Q.PARTS.forEach(function (p) { APART[p] = 1; });
  var keyAt = function (key: any, level?: string) { return level && APART[level] ? key + '@' + level : key; };
  var made: Dict = {};                                                                                   // key of a field that depends on a parameter
  function needMade(ast: Ast) { made[Q.idOf(ast)] = 1; Q.columnsOf(ast).forEach(function (c) { needDim(c, ''); }); needBase('n'); }
  function needDim(name: string | undefined, level?: string, res?: Resolver) {
    var f = field(name, res); if (f.row && Q.usesParam(f.row)) return needMade(f.row);
    var col = f.key, lv = level || '';
    if (APART[lv] && f.type === 'date') { var k = keyAt(col, lv); if (f.row) { rows[col] = f.row; labels[col] = String(name); } if (!(k in dims)) { dims[k] = lv; order.push(k); } return; }
    if (f.row) { rows[col] = f.row; labels[col] = String(name); }
    if (lv && f.type !== 'date') lv = '';
    if (!(col in dims)) { dims[col] = lv; order.push(col); }
    else if (FINE[lv] > FINE[dims[col]]) dims[col] = lv;
  }
  function needBase(fn: any, a?: any) { var col = a ? a.row ? Q.idOf(a.row) : a.col : '', k = fn + ':' + col; if (!base[k]) { base[k] = { fn: fn, col: col || null, row: a && a.row }; border.push(k); } if (a && a.name) labels[col] = labels[col] || a.name; }
  function needRow(ast: Ast) { var k = Q.idOf(ast); rows[k] = ast; if (!(k in dims)) order.push(k); dims[k] = ''; }
  function needAgg(a: any): any {
    if (a.each) {                                                         // a total per customer: the customers stay in the data, a date by day
      a.each.by.forEach(function (b: Ast) { if (b.t === 'col') needDim(b.col, b.type === 'date' ? 'day' : ''); else if (Q.usesParam(b)) needMade(b); else needRow(b); });
      return walkAggs(a.each.a, needAgg);
    }
    if (a.row && Q.usesParam(a.row)) return needMade(a.row);
    if (a.fn === 'count' && !a.col && !a.row) return needBase('n');
    if (a.fn === 'sum') return needBase('sum', a);
    if (a.fn === 'avg') { needBase('sum', a); return needBase('cnt', a); }
    if (a.fn === 'count') return needBase('cnt', a);
    if (a.fn === 'min' || a.fn === 'max') return needBase(a.fn, a);
    if (a.fn === 'stdev') { needBase('sum', a); needBase('cnt', a); return needBase('ss', a); }
    if (Q.share(a.fn) !== null) needBase('n');
    if (a.fn === 'countd' || Q.share(a.fn) !== null) return a.row ? needRow(a.row) : needDim(a.col, '');
    throw new Error('Unknown aggregation ' + a.fn + '.');
  }
  function needFilter(f: any, res: Resolver) {
    if (shared.indexOf(KEY(f)) >= 0 && f.op !== 'top') return;
    if (f.op === 'rel') return needDim(f.col, DAY_REL[f.rel] ? 'day' : 'month', res);
    needDim(f.col, f.level || '', res);
  }
  specs.forEach(function (sp) {
    var res = resolverOf(model, sp.calcs);
    (sp.dims || []).forEach(function (d) { needDim(d.col, d.level, res); });
    (sp.measures || []).forEach(function (m) { walkAggs(measureAst(m, res, field), needAgg); });
    (sp.filters || []).forEach(function (f) { needFilter(f, res); if (f.op === 'top') walkAggs(measureAst(f.by || { fn: 'count' }, res, field), needAgg); });
  });
  specs.forEach(function (sp) { if (sp.cohort) needDim(sp.cohort.id, '', resolverOf(model, sp.calcs)); });
  if (when) needDim(when, 'day');
  (opts.extraDims || []).forEach(function (d: any) { needDim(d.col, d.level); });
  if (!border.length) needBase('n');
  var named = function (key: any) { return dims[key] ? key.split('@')[0] + '__' + dims[key] : key; };
  var keyOf = function (col: any, res?: Resolver, level?: string) { var k = field(col, res).key; return k in made ? k : keyAt(k, level); }, dname = function (col: any, res?: Resolver, level?: string) { return named(keyOf(col, res, level)); };
  var bname = function (b: any) { return b.fn === 'n' ? 'n__rows' : b.fn + '__' + b.col; };
  var gDims = order.map(function (c) { var b = c.split('@')[0], d: Dict = { col: b, level: dims[c] || undefined, name: named(c) }; if (rows[b]) { d.row = rows[b]; d.label = labels[b]; } return d; });
  var gMeas = border.map(function (k) { var b = base[k]; var o: Dict = { fn: b.fn, col: b.col, name: bname(b) }; if (b.row) { o.row = b.row; o.label = labels[b.col]; } return o; });

  function reAst(ast: Ast, put: (row: Ast) => string) { return Q.reaggregate(ast, function (col, row) { return row ? named(Q.idOf(row)) : dname(col); }, put); }
  /** A block's spec on the grain: columns renamed, measures as re-aggregations, shared filters dropped (already applied). */
  function rewrite(sp: Spec) {
    var res = resolverOf(model, sp.calcs);
    var out: Made[] = [], put = function (row: Ast) { if (!Q.usesParam(row)) return ''; var k = Q.idOf(row); if (!out.some(function (m) { return m.name === k; })) out.push({ name: k, ast: row }); return k; };
    var dim = function (d: any) { var f = field(d.col, res), k = keyOf(d.col, res, d.level); if (f.row) put(f.row); if (!(k in dims) && !(k in made)) throw new Error('"' + d.col + '" is not in the data of this report.'); return d.level ? { col: dname(d.col, res, d.level), level: d.level } : { col: dname(d.col, res) }; };
    var co = sp.cohort && { id: dim({ col: sp.cohort.id }).col, date: dim({ col: sp.cohort.date, level: sp.cohort.level }).col, level: sp.cohort.level }, dates = (sp.filters || []).filter(function (f) { return starts(f, sp) && f.op !== 'top'; });
    return {
      made: out, cohort: co, dates: dates,
      dims: (sp.dims || []).map(dim),
      measures: (sp.measures || []).map(function (m) { return { ast: reAst(measureAst(m, res, field), put) }; }),
      filters: (sp.filters || []).filter(function (f) { return f.op === 'top' || starts(f, sp) || shared.indexOf(KEY(f)) < 0; }).filter(function (f) { return dates.indexOf(f) < 0; }).map(function (f) {
        var r = field(f.col, res).row; if (r) put(r);
        var o: Dict = Object.assign({}, f, { col: dname(f.col, res, f.level) });
        if (f.op === 'top') o.by = { ast: reAst(measureAst(f.by || { fn: 'count' }, res, field), put) };
        return o;
      }),
      having: sp.having || []
    };
  }
  /** A filter from outside a block (a cross-filter) on the grain's columns; null when the grain does not hold it. */
  function has(col: any) { try { return field(col).key in dims; } catch (e) { return false; } }
  function filterOn(f: any) { return has(f.col) ? Object.assign({}, f, { col: dname(f.col) }) : null; }
  return { dims: gDims, measures: gMeas, pushed: pushed, held: when ? reach[when] || null : null, reach: Object.keys(reach).map(function (k) { return reach[k]; }).filter(Boolean), nameOf: dname, rewrite: rewrite, filterOn: filterOn, has: has, day: when ? named(when) : '',
    astOf: function (m: Measure, calcs: any) { return measureAst(m, resolverOf(model, calcs), field); }, isDate: function (c: any, calcs: any) { try { return field(c, resolverOf(model, calcs)).type === 'date'; } catch (e) { return false; } } };
}

/** The SQL-side spec of a grain (for query/sql.js compileView with opts.grain + opts.names). */
function sourceSpec(g: any) {
  var seen: Dict = {}, calcs = g.dims.filter(function (d: any) { return d.row && !seen[d.col] && (seen[d.col] = 1); }).map(function (d: any) { return { name: d.col, expr: Q.unparse(d.row) }; });
  return {
    spec: { dims: g.dims.map(function (d: any) { return d.level ? { col: d.col, level: d.level } : { col: d.col }; }),
      measures: g.measures.map(function (b: any) { var fn = b.fn === 'cnt' ? 'count' : b.fn; return b.fn === 'n' ? { fn: 'count' } : b.row ? { expr: fn.toUpperCase() + '(' + Q.unparse(b.row) + ')' } : { col: b.col, fn: fn }; }),
      filters: g.pushed, calcs: calcs },
    names: { dims: g.dims.map(function (d: any) { return d.name; }), measures: g.measures.map(function (b: any) { return b.name; }) }
  };
}

/** Run a block's grain spec on the embedded rows → [[dims…, measures…]], like the source answers. Top N and
 *  measure filters (having) are resolved here, the way models.js resolves them at the source. */
/** The rows with the fields that depend on a parameter, for its value now. The charts of a page ask one after another: the last few stay. */
var KEPT: { rows: Row[]; key: string; out: Row[] }[] = [];
function withMade(rows: Row[], made: Made[] | undefined, today?: any): Row[] {
  if (!made || !made.length) return rows;
  var key = made.map(function (m) { return Q.unparse(m.ast); }).join('|') + (today || ''), was = KEPT.filter(function (k) { return k.rows === rows && k.key === key; })[0]; if (was) return was.out;
  var out = rows.map(function (r) { var o = Object.assign({}, r); made.forEach(function (m) { o[m.name] = Q.rowValue(m.ast, r, today); }); return o; });
  KEPT.push({ rows: rows, key: key, out: out }); if (KEPT.length > 4) KEPT.shift(); return out;
}
function topValues(data: Row[], js: any, today?: any) {
  var rows = withMade(data, js.made, today);
  var plain = js.filters.filter(function (f: any) { return f.op !== 'top'; });
  return js.filters.filter(function (f: any) { return f.op === 'top'; }).map(function (f: any) {
    var r = Q.run(rows, { dims: [{ col: f.col, level: f.level }], measures: [f.by], filters: plain }, { today: today }).rows;
    var dir = f.dir === 'bottom' ? 1 : -1, n = Math.max(1, Math.min(1000, Number(f.n) || 10));
    // dir −1 = top (largest first), 1 = bottom; groups without a number are never in a Top N.
    r = r.filter(function (x) { return x[0] !== null && x[0] !== undefined && x[1] !== null && x[1] !== undefined; })
      .sort(function (a, b) { return dir * (a[1] - b[1]) || Q.compare(a[0], b[0]); });
    return { col: f.col, level: f.level, op: 'in', values: r.slice(0, n).map(function (x) { return x[0]; }) };
  });
}
function answer(rows: Row[], g: any, spec: Spec, today?: any) {
  var T = time(); if (!T || !T.has(spec)) return runJs(rows, g.rewrite(spec), today);
  // Top N first, in the period shown: the comparison is about the same members.
  var tops = topValues(rows, g.rewrite(Object.assign({}, spec, { measures: [{ fn: 'count' }] })), today), i = 0;
  var sp = Object.assign({}, spec, { filters: (spec.filters || []).map(function (f) { return f.op === 'top' ? { col: f.col, level: f.level, op: 'in', values: tops[i++].values } : f; }) });
  var day = today instanceof Date ? today.toISOString().slice(0, 10) : new Date().toISOString().slice(0, 10), asOf = '';
  rows.forEach(function (r) { var d = Q.isoDay(r[g.day]); if (d && d <= day && d > asOf) asOf = d; });
  var held = g.held, from = held && Q.addDate(Q.relRange(held.rel, new Date(day + 'T00:00:00Z'))[0], 'month', -held.back);      // the first day the source was asked for
  var p = T.plan(sp, { asOf: asOf || day, from: from, today: new Date(day + 'T00:00:00Z'), ast: function (m: Measure) { return g.astOf(m, sp.calcs); }, isDate: function (c: any) { return g.isDate(c, sp.calcs); } });
  var a = p.finish(p.asks.map(function (s) { return runJs(rows, g.rewrite(s), today); })), out: any = a.rows; out.note = a.note; return out;
}
/** The values of a field in the rows of a report, for the list of a filter. */
function values(rows: Row[], g: any, col: string) { var k = g.nameOf(col), seen = new Set(); rows.forEach(function (r) { seen.add(r[k] === undefined ? null : r[k]); }); return Array.from(seen); }
function runJs(data: Row[], js: any, today?: any) {
  var rows = withMade(data, js.made, today);
  var plain = js.filters.filter(function (f: any) { return f.op !== 'top'; }), tops = topValues(data, js, today);
  if (js.cohort) return CO.run(rows, { cohort: js.cohort, measures: js.measures, filters: plain.concat(tops.filter(function (f: any) { return f.col !== js.cohort.date; })), dates: js.dates.concat(tops.filter(function (f: any) { return f.col === js.cohort.date; })) }, today);
  var out = Q.run(rows, { dims: js.dims, measures: js.measures, filters: plain.concat(tops) }, { today: today }).rows;
  var nd = js.dims.length;
  (js.having || []).forEach(function (h: any) {
    var i = nd + Number(h.m);
    out = out.filter(function (r) {
      var v = r[i]; if (v === null || v === undefined) return false;
      if (h.min !== null && h.min !== undefined && h.min !== '' && isFinite(h.min) && v < Number(h.min)) return false;
      if (h.max !== null && h.max !== undefined && h.max !== '' && isFinite(h.max) && v > Number(h.max)) return false;
      return true;
    });
  });
  return out;
}

export = { design, sourceSpec, runJs, answer, values, resolverOf };
