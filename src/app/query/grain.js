/* query/grain.js — a dashboard's data at ONE common level of detail, and every block recomputed from it in JavaScript.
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
 * maxes; COUNT DISTINCT keeps the counted column in the grain and counts it here. Formulas are rewritten the same way.
 * Browser: window.DixiGrain (needs window.DixiQuery). Node: require('./query/grain.js'). */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./engine.js'));
  else root.DixiGrain = factory(root.DixiQuery);
})(typeof self !== 'undefined' ? self : this, function (Q) {
  'use strict';
  var FINE = { year: 1, quarter: 2, month: 3, day: 4, '': 5 };       // '' = the raw value
  var DAY_REL = { l7d: 1, l30d: 1, mtd: 1 };                          // windows that do not start on a month boundary

  /** Formula resolver on a model's public form (fields by name or label, approved calcs, + local ones) — the same rules
   *  as query/sql.js resolver(), so a formula means the same thing in the browser and at the source. */
  function resolverOf(model, locals) {
    var cols = {}, calcs = {}, busy = {};
    (model.fields || model.columns || []).forEach(function (c) { if (c.hidden) return; cols[String(c.name).toLowerCase()] = c; if (c.label) cols[String(c.label).toLowerCase()] = c; });
    var all = (model.calcs || []).filter(function (c) { return c.status === 'approved'; }).concat(locals || []);
    var res = function (name) {
      var k = String(name).toLowerCase(), c = cols[k];
      if (c) return { kind: 'col', name: c.name, label: c.label || c.name, type: c.type };
      var f = all.filter(function (x) { return String(x.name).toLowerCase() === k; })[0];
      if (!f) return null;
      if (!calcs[k]) { if (busy[k]) throw new Error('[' + f.name + '] refers to itself.'); busy[k] = 1; try { calcs[k] = Q.parse(f.expr, res); } finally { delete busy[k]; } }
      return { kind: 'calc', name: f.name, ast: calcs[k] };
    };
    return res;
  }
  function typeOf(model, col) { var c = (model.fields || model.columns || []).filter(function (x) { return x.name === col; })[0]; return c ? c.type : ''; }
  /** A field named by its column name or its label → the column name (hidden columns do not exist here). */
  function canonOf(model) {
    var by = {};
    (model.fields || model.columns || []).forEach(function (c) { if (c.hidden) return; by[String(c.name).toLowerCase()] = c.name; if (c.label) by[String(c.label).toLowerCase()] = c.name; });
    return function (col) { var k = by[String(col == null ? '' : col).toLowerCase()]; if (!k) throw new Error('No field "' + String(col).slice(0, 60) + '" in this model.'); return k; };
  }
  function measureAst(m, res, canon) {
    if (m.calc !== undefined) { var r = res(m.calc); if (!r || r.kind !== 'calc') throw new Error('No calculated field "' + String(m.calc).slice(0, 60) + '".'); return r.ast; }
    if (m.expr !== undefined) return Q.parse(m.expr, res);
    if ((m.fn || 'sum') === 'count' && !m.col) return { t: 'agg', fn: 'count', col: null };
    return { t: 'agg', fn: m.fn || 'sum', col: canon ? canon(m.col) : m.col };
  }
  function walkAggs(ast, fn) {
    if (!ast) return;
    if (ast.t === 'agg') fn(ast);
    if (ast.t === 'calc') walkAggs(ast.ast, fn);
    if (ast.a) walkAggs(ast.a, fn);
    if (ast.b) walkAggs(ast.b, fn);
  }
  var KEY = function (f) { return JSON.stringify(f); };

  /**
   * model: public form ({ fields, calcs }); specs: compiler specs of every block (and totals / sub-questions) on it.
   * opts.extraDims: [{ col, level? }] kept in the grain whatever the blocks say (row-level security column, drill
   * levels, cross-filter fields). → { dims, measures, pushed, rewrite(spec) → jsSpec }
   */
  function design(model, specs, opts) {
    opts = opts || {};
    var canon = canonOf(model);
    // Filters every block shares go to the source (smaller grain); a required date filter can only be honoured this way.
    var shared = null;
    specs.forEach(function (sp) {
      var mine = (sp.filters || []).filter(function (f) { return f.op !== 'top'; }).map(KEY);
      shared = shared === null ? mine : shared.filter(function (k) { return mine.indexOf(k) >= 0; });
    });
    shared = shared || [];
    var pushed = shared.map(function (k) { return JSON.parse(k); });
    var dims = {}, order = [], base = {}, border = [];
    function needDim(col, level) {
      col = canon(col);
      var lv = level || '';
      if (lv && typeOf(model, col) !== 'date') lv = '';
      if (!(col in dims)) { dims[col] = lv; order.push(col); }
      else if (FINE[lv] > FINE[dims[col]]) dims[col] = lv;
    }
    function needBase(fn, col) { var k = fn + ':' + (col || ''); if (!base[k]) { base[k] = { fn: fn, col: col || null }; border.push(k); } }
    function needAgg(a) {
      if (a.fn === 'count' && !a.col) return needBase('n');
      if (a.fn === 'sum') return needBase('sum', a.col);
      if (a.fn === 'avg') { needBase('sum', a.col); return needBase('cnt', a.col); }
      if (a.fn === 'count') return needBase('cnt', a.col);
      if (a.fn === 'min' || a.fn === 'max') return needBase(a.fn, a.col);
      if (a.fn === 'countd') return needDim(a.col, '');
      throw new Error('Unknown aggregation ' + a.fn + '.');
    }
    function needFilter(f) {
      if (shared.indexOf(KEY(f)) >= 0 && f.op !== 'top') return;
      if (f.op === 'rel') return needDim(f.col, DAY_REL[f.rel] ? 'day' : 'month');
      needDim(f.col, f.level || '');
    }
    specs.forEach(function (sp) {
      var res = resolverOf(model, sp.calcs);
      (sp.dims || []).forEach(function (d) { needDim(d.col, d.level); });
      (sp.measures || []).forEach(function (m) { walkAggs(measureAst(m, res, canon), needAgg); });
      (sp.filters || []).forEach(function (f) { needFilter(f); if (f.op === 'top') walkAggs(measureAst(f.by || { fn: 'count' }, res, canon), needAgg); });
    });
    (opts.extraDims || []).forEach(function (d) { needDim(d.col, d.level); });
    if (!border.length) needBase('n');
    var dname = function (col) { col = canon(col); return dims[col] ? col + '__' + dims[col] : col; };
    var bname = function (b) { return b.fn === 'n' ? 'n__rows' : b.fn + '__' + b.col; };
    var gDims = order.map(function (c) { return { col: c, level: dims[c] || undefined, name: dname(c) }; });
    var gMeas = border.map(function (k) { var b = base[k]; return { fn: b.fn, col: b.col, name: bname(b) }; });

    function reAst(ast) {
      switch (ast.t) {
        case 'agg':
          if (ast.fn === 'count' && !ast.col) return { t: 'agg', fn: 'sum', col: 'n__rows' };
          if (ast.fn === 'sum') return { t: 'agg', fn: 'sum', col: 'sum__' + ast.col };
          if (ast.fn === 'count') return { t: 'agg', fn: 'sum', col: 'cnt__' + ast.col };
          if (ast.fn === 'avg') return { t: 'op', op: '/', a: { t: 'agg', fn: 'sum', col: 'sum__' + ast.col }, b: { t: 'agg', fn: 'sum', col: 'cnt__' + ast.col } };
          if (ast.fn === 'min' || ast.fn === 'max') return { t: 'agg', fn: ast.fn, col: ast.fn + '__' + ast.col };
          return { t: 'agg', fn: 'countd', col: dname(ast.col) };
        case 'calc': return reAst(ast.ast);
        case 'neg': return { t: 'neg', a: reAst(ast.a) };
        case 'fn': return { t: 'fn', fn: ast.fn, a: reAst(ast.a), n: ast.n };
        case 'op': return { t: 'op', op: ast.op, a: reAst(ast.a), b: reAst(ast.b) };
      }
      return ast;
    }
    /** A block's spec on the grain: columns renamed, measures as re-aggregations, shared filters dropped (already applied). */
    function rewrite(sp) {
      var res = resolverOf(model, sp.calcs);
      var dim = function (d) { if (!(canon(d.col) in dims)) throw new Error('"' + d.col + '" is not in the data of this report.'); return d.level ? { col: dname(d.col), level: d.level } : { col: dname(d.col) }; };
      return {
        dims: (sp.dims || []).map(dim),
        measures: (sp.measures || []).map(function (m) { return { ast: reAst(measureAst(m, res, canon)) }; }),
        filters: (sp.filters || []).filter(function (f) { return f.op === 'top' || shared.indexOf(KEY(f)) < 0; }).map(function (f) {
          var o = Object.assign({}, f, { col: dname(f.col) });
          if (f.op === 'top') o.by = { ast: reAst(measureAst(f.by || { fn: 'count' }, res, canon)) };
          return o;
        }),
        having: sp.having || []
      };
    }
    /** A filter from outside a block (a cross-filter) on the grain's columns; null when the grain does not hold it. */
    function has(col) { try { return canon(col) in dims; } catch (e) { return false; } }
    function filterOn(f) { return has(f.col) ? Object.assign({}, f, { col: dname(f.col) }) : null; }
    return { dims: gDims, measures: gMeas, pushed: pushed, rewrite: rewrite, filterOn: filterOn, has: has };
  }

  /** The SQL-side spec of a grain (for query/sql.js compileView with opts.grain + opts.names). */
  function sourceSpec(g) {
    return {
      spec: { dims: g.dims.map(function (d) { return d.level ? { col: d.col, level: d.level } : { col: d.col }; }),
        measures: g.measures.map(function (b) { return b.fn === 'n' ? { fn: 'count' } : { col: b.col, fn: b.fn === 'cnt' ? 'count' : b.fn }; }),
        filters: g.pushed },
      names: { dims: g.dims.map(function (d) { return d.name; }), measures: g.measures.map(function (b) { return b.name; }) }
    };
  }

  /** Run a block's grain spec on the embedded rows → [[dims…, measures…]], like the source answers. Top N and
   *  measure filters (having) are resolved here, the way models.js resolves them at the source. */
  function runJs(rows, js, today) {
    var plain = js.filters.filter(function (f) { return f.op !== 'top'; });
    var tops = js.filters.filter(function (f) { return f.op === 'top'; }).map(function (f) {
      var r = Q.run(rows, { dims: [{ col: f.col, level: f.level }], measures: [f.by], filters: plain }, { today: today }).rows;
      var dir = f.dir === 'bottom' ? 1 : -1, n = Math.max(1, Math.min(1000, Number(f.n) || 10));
      // dir −1 = top (largest first), 1 = bottom; groups without a number are never in a Top N.
      r = r.filter(function (x) { return x[0] !== null && x[0] !== undefined && x[1] !== null && x[1] !== undefined; })
        .sort(function (a, b) { return dir * (a[1] - b[1]) || Q.compare(a[0], b[0]); });
      return { col: f.col, level: f.level, op: 'in', values: r.slice(0, n).map(function (x) { return x[0]; }) };
    });
    var out = Q.run(rows, { dims: js.dims, measures: js.measures, filters: plain.concat(tops) }, { today: today }).rows;
    var nd = js.dims.length;
    (js.having || []).forEach(function (h) {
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

  return { design: design, sourceSpec: sourceSpec, runJs: runJs, resolverOf: resolverOf };
});
