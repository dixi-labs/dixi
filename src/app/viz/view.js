/* viz/view.js — what a VIEW means, in one place: Explore's canvas state («S»: shelves of pills, filters, mark, analytics,
 * local calculated fields) on a model → the compiler spec(s) to ask for → the groups → the view model DixiViz draws.
 *
 * The Explore canvas, the Dashboard Builder (blocks drawing live data), the server («Make report draft» works out which
 * numbers a dashboard needs) and a published report (drawing from its embedded data) all read a view through this file,
 * so the same view always asks the same question and is drawn the same way. Stateless: every function takes the field
 * registry F and the state S. Design: the Explore design notes «v4», §2 and A3.
 *
 * Browser: window.DixiView (needs window.DixiQuery and window.DixiViz). Node: require('./viz/view.js'). */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('../query/engine.js'), require('./viz.js'));
  else root.DixiView = factory(root.DixiQuery, root.DixiViz);
})(typeof self !== 'undefined' ? self : this, function (Q, V) {
  'use strict';
  var SHELVES = ['cols', 'rows', 'filters', 'color', 'size', 'label', 'detail', 'tooltip'];
  var DRAW = ['cols', 'rows', 'color', 'size', 'label', 'tooltip', 'detail'];
  var AGGN = { sum: 'SUM', avg: 'AVG', count: 'CNT', countd: 'CNTD', min: 'MIN', max: 'MAX' };

  function blank() { return { sh: { cols: [], rows: [], filters: [], color: [], size: [], label: [], tooltip: [], detail: [] }, mark: 'auto', labels: false, fit: 'width', totals: false, an: [], locals: [] }; }
  /** A state read from a link, storage or a dashboard block may be older or partial: fill in what is missing. */
  function norm(S) {
    var b = blank(); if (!S || typeof S !== 'object') return b;
    var o = Object.assign(b, S); o.sh = Object.assign(blank().sh, S.sh || {});
    Object.keys(o.sh).forEach(function (k) { if (!Array.isArray(o.sh[k])) o.sh[k] = []; });
    if (!Array.isArray(o.an)) o.an = []; if (!Array.isArray(o.locals)) o.locals = [];
    return o;
  }

  /** Field registry of a model (its public form: fields + calcs) + the view's local calculated fields + «Number of rows».
   *  Keys: c:<column> · k:<approved calc> · p:<proposed calc> · l:<local> · #rows. */
  function fields(model, S) {
    var F = {};
    (model.fields || []).forEach(function (c) {
      F['c:' + c.name] = { key: 'c:' + c.name, col: c.name, label: c.label, type: c.type, role: c.role === 'measure' ? 'm' : 'd', agg: c.agg, fmt: c.format || 'number', desc: c.description, drill: c.drill ? 'c:' + c.drill : '' };
    });
    Object.keys(F).forEach(function (k) { if (F[k].drill && F[F[k].drill]) F[F[k].drill].parent = k; });
    (model.calcs || []).filter(function (c) { return c.status === 'approved'; }).forEach(function (c) { F['k:' + c.name] = { key: 'k:' + c.name, label: c.name, role: 'm', calcName: c.name, expr: c.expr, fmt: c.format || 'number', type: 'number' }; });
    (model.calcs || []).filter(function (c) { return c.status === 'proposed'; }).forEach(function (c) { F['p:' + c.name] = { key: 'p:' + c.name, label: c.name, role: 'm', expr: c.expr, fmt: c.format || 'number', type: 'number', proposed: true }; });
    F['#rows'] = { key: '#rows', label: 'Number of rows', role: 'm', fmt: 'number', type: 'number', rows: true };
    ((S && S.locals) || []).forEach(function (c) { F['l:' + c.name] = { key: 'l:' + c.name, label: c.name, role: 'm', expr: c.expr, fmt: c.format || 'number', type: 'number', local: true }; });
    return F;
  }
  /** Resolver of the formula language on a registry (labels, case-insensitive). Proposed fields are not usable in formulas. */
  function resolver(F) {
    var byLabel = {}, memo = {};
    Object.keys(F).forEach(function (k) { byLabel[F[k].label.toLowerCase()] = F[k]; });
    var res = function (name) {
      var f = byLabel[String(name).toLowerCase()]; if (!f || f.proposed || f.rows) return null;
      if (f.col) return { kind: 'col', name: f.col, label: f.label, type: f.type };
      if (!memo[f.key]) { memo[f.key] = 'busy'; memo[f.key] = Q.parse(f.expr, res); } else if (memo[f.key] === 'busy') throw new Error('[' + f.label + '] refers to itself.');
      return { kind: 'calc', name: f.label, ast: memo[f.key] };
    };
    return res;
  }

  function isM(F, p) { return !!F[p.f] && F[p.f].role === 'm'; }
  function pills(S) { var s = S.sh; return [].concat(s.cols, s.rows, s.color, s.size, s.label, s.tooltip, s.detail); }
  function pname(F, p) {
    var f = F[p.f]; if (!f) return '(missing field)';
    if (f.role === 'm') return f.col ? AGGN[p.agg || f.agg || 'sum'] + '(' + f.label + ')' : f.label;
    if (f.type === 'date' && p.level) return p.level.toUpperCase() + '(' + f.label + ')';
    return f.label;
  }
  function vizPill(F, p) { var f = F[p.f] || {}; return { id: p.id, kind: f.role === 'm' ? 'm' : 'd', label: pname(F, p), level: f.role === 'd' && f.type === 'date' ? p.level : undefined, fmt: f.fmt || 'number', calc: p.calc, sort: p.sort }; }

  /* ── state → compiler spec ──────────────────────────────────────────────────────────────────── */
  function measDef(F, p) { var f = F[p.f]; if (!f) throw new Error('A field of this view is no longer in the model.'); if (f.rows) return { fn: 'count' }; if (f.calcName || f.local) return { calc: f.label }; if (f.proposed) return { expr: f.expr }; return { col: f.col, fn: p.agg || f.agg || 'sum' }; }
  function dimDef(F, p) { var f = F[p.f]; if (!f) throw new Error('A field of this view is no longer in the model.'); return f.type === 'date' && p.level ? { col: f.col, level: p.level } : { col: f.col }; }
  function filterDefs(F, S, skipId) {
    var out = [], having = [];
    S.sh.filters.forEach(function (p) {
      if (p.id === skipId) return;
      var f = F[p.f]; if (!f) return;
      if (f.role === 'm') { if (p.min != null || p.max != null) having.push({ def: measDef(F, p), min: p.min, max: p.max }); return; }
      if (p.rel) return out.push({ col: f.col, op: 'rel', rel: p.rel });
      if (p.top) return out.push(Object.assign(dimDef(F, p), { op: 'top', n: p.top.n, dir: p.top.dir, by: p.top.by === '#rows' ? { fn: 'count' } : measDef(F, { f: p.top.by, agg: (F[p.top.by] || {}).agg }) }));
      if (p.contains) return out.push({ col: f.col, op: 'contains', value: p.contains });
      if (p.vals) out.push(Object.assign(dimDef(F, p), { op: p.mode === 'out' ? 'notin' : 'in', values: p.vals }));
    });
    return { filters: out, having: having };
  }
  /** Spec for a set of pills; di / mi say where each pill's value sits in an answer row. */
  function specFor(F, S, ps, extra) {
    var dims = [], meas = [], dimIdx = {}, mi = {}, k;
    ps.forEach(function (p) {
      if (isM(F, p)) { k = JSON.stringify(measDef(F, p)); var i = meas.findIndex(function (x) { return JSON.stringify(x) === k; }); if (i < 0) { meas.push(measDef(F, p)); i = meas.length - 1; } mi[p.id] = i; }
      else { k = JSON.stringify(dimDef(F, p)); var j = dims.findIndex(function (x) { return JSON.stringify(x) === k; }); if (j < 0) { dims.push(dimDef(F, p)); j = dims.length - 1; } dimIdx[p.id] = j; }
    });
    var f = filterDefs(F, S);
    var having = f.having.map(function (h) { var k2 = JSON.stringify(h.def), i = meas.findIndex(function (x) { return JSON.stringify(x) === k2; }); if (i < 0) { meas.push(h.def); i = meas.length - 1; } return { m: i, min: h.min, max: h.max }; });
    return { spec: { dims: dims, measures: meas, filters: f.filters.concat(extra || []), having: having, calcs: S.locals.map(function (c) { return { name: c.name, expr: c.expr }; }) }, di: dimIdx, mi: mi };
  }
  /** Everything one view asks for: the main question, and the column totals of a table when Totals is on.
   *  extra = filters added from outside the view (a dashboard's cross-filters). */
  function plans(F, S, extra) {
    var ps = pills(S);
    if (!ps.length) return null;
    var type = V.resolve(vm(F, S, [], 800, 400));
    var use = ps;
    if (type === 'pie') { var D0 = S.sh.color.filter(function (p) { return !isM(F, p); })[0] || ps.filter(function (p) { return !isM(F, p); })[0]; use = ps.filter(function (p) { return isM(F, p) || p === D0; }); }
    var plan = specFor(F, S, use, extra), plan2 = null, colP = null;
    if (S.totals && type === 'table') { colP = S.sh.cols.filter(function (p) { return !isM(F, p); }); plan2 = specFor(F, S, colP.concat(ps.filter(function (p) { return isM(F, p); })), extra); }
    return { type: type, use: use, plan: plan, plan2: plan2, colP: colP };
  }
  function toGroups(rows, plan, ps) {
    var nd = plan.spec.dims.length;
    return rows.map(function (r) {
      var g = { v: {}, m: {}, c: {} };
      ps.forEach(function (p) {
        if (p.id in plan.di) { var v = r[plan.di[p.id]], d = plan.spec.dims[plan.di[p.id]]; g.v[p.id] = d.level ? Q.levelOf(v, d.level) : v; }
        if (p.id in plan.mi) { var x = r[nd + plan.mi[p.id]]; g.m[p.id] = x === null || x === undefined || x === '' ? null : Number(x); }
      });
      return g;
    });
  }
  /** Answers (rows of the main plan, rows of the totals plan or null) → { groups, grand }. */
  function answer(F, S, P, rows, rows2) {
    var groups = toGroups(rows, P.plan, P.use), grand = null;
    if (P.plan2 && rows2) {
      var g2 = toGroups(rows2, P.plan2, P.colP.concat(pills(S).filter(function (p) { return isM(F, p); })));
      grand = { m: {}, byCol: {} };
      g2.forEach(function (g) { var k = JSON.stringify(P.colP.map(function (p) { return g.v[p.id]; })); grand.byCol[k] = g.m; if (!P.colP.length) grand.m = g.m; });
    }
    return { groups: groups, grand: grand };
  }
  function vm(F, S, groups, width, height) {
    var sh = S.sh, P = function (a) { return a.map(function (p) { return vizPill(F, p); }); };
    return { shelves: { cols: P(sh.cols), rows: P(sh.rows), color: P(sh.color), size: P(sh.size), label: P(sh.label), tooltip: P(sh.tooltip), detail: P(sh.detail) },
      groups: groups, mark: S.mark, labels: S.labels, fit: S.fit, totals: S.totals, analytics: S.an, width: width, height: height };
  }
  function title(F, S) {
    var m = S.sh.rows.concat(S.sh.cols).filter(function (p) { return isM(F, p); }); if (!m.length) m = pills(S).filter(function (p) { return isM(F, p); });
    var d = S.sh.rows.concat(S.sh.cols, S.sh.color).filter(function (p) { return !isM(F, p); });
    var names = []; m.forEach(function (p) { var n = (p.calc ? Q.CALCS[p.calc] + ' of ' : '') + ((F[p.f] || {}).label || '?'); if (names.indexOf(n) < 0) names.push(n); });
    var dn = []; d.forEach(function (p) { var f = F[p.f] || {}; var n = f.type === 'date' && p.level ? p.level : f.label; if (dn.indexOf(n) < 0) dn.push(n); });
    return (names.length ? names.join(', ') : 'Rows') + (dn.length ? ' by ' + dn.join(', ') : '');
  }

  return { SHELVES: SHELVES, DRAW: DRAW, AGGN: AGGN, blank: blank, norm: norm, fields: fields, resolver: resolver, isM: isM, pills: pills,
    pname: pname, vizPill: vizPill, measDef: measDef, dimDef: dimDef, filterDefs: filterDefs, specFor: specFor, plans: plans,
    toGroups: toGroups, answer: answer, vm: vm, title: title };
});
