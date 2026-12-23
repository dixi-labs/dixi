/* query/metric.js — the numbers a report declares (spec.json «model»), calculated from its own rows with the formula language
 * of query/engine.js. The server checks a package with it and the page calculates with it, so a formula is written once
 * (the report data model design notes, D2 and D4).
 *
 *   { id: 'avg_basket', name: 'Average basket', formula: 'SUM([revenue]) / SUM([orders])' }
 *
 * Inside an aggregation [name] is a column of the data, by name or by its label; on its own [name] is another number of the
 * same report, by id or name: «[revenue_total] / [orders_total]».
 * Browser: window.DixiMetric (needs window.DixiQuery). Node: require('./query/metric.js'). */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./engine.js'));
  else root.DixiMetric = factory(root.DixiQuery);
})(typeof self !== 'undefined' ? self : this, function (Q) {
  'use strict';
  var key = function (s) { return String(s).trim().toLowerCase(); };

  /** metrics: [{ id, name, formula }] · columns: { name: { label } } → { ids, get(id), ast(id), columns(id), value(id, rows) } */
  function compile(metrics, columns) {
    var by = {}, cols = {}, done = {}, ids = [];
    (metrics || []).forEach(function (m) { ids.push(m.id); by[key(m.id)] = m; });
    (metrics || []).forEach(function (m) { if (m.name && !by[key(m.name)]) by[key(m.name)] = m; });
    Object.keys(columns || {}).forEach(function (c) { if (columns[c] && columns[c].label) cols[key(columns[c].label)] = c; });
    Object.keys(columns || {}).forEach(function (c) { cols[key(c)] = c; });                 // a real name wins over a label
    function resolve(name) {
      if (name.charAt(0) !== '=') return { kind: 'col', name: cols[key(name)] || name.trim(), type: 'number' };
      var m = by[key(name.slice(1))];
      if (!m) throw new Error('[' + name.slice(1) + '] is not a metric of this report. A column must be used inside an aggregation, e.g. SUM([' + name.slice(1) + ']).');
      return { kind: 'calc', name: m.name || m.id, ast: ast(m.id) };
    }
    function ast(id) {
      var m = by[key(id)]; if (!m) throw new Error('There is no metric "' + id + '" in this report.');
      if (done[m.id] === 'busy') throw new Error('"' + (m.name || m.id) + '" refers to itself.');
      if (done[m.id]) return done[m.id];
      done[m.id] = 'busy';
      try {
        // mark the names that stand alone, so the two meanings of [name] never mix
        var src = String(m.formula || '').replace(/((?:SUM|AVG|MIN|MAX|COUNTD|COUNT)\s*\(\s*)?\[([^\]]+)\]/gi, function (all, fn, n) { return fn ? all : '[=' + n + ']'; });
        done[m.id] = Q.parse(src, resolve);
      } catch (e) { delete done[m.id]; throw new Error(String(e.message).replace(/\[=/g, '[')); }
      return done[m.id];
    }
    return {
      ids: ids,
      get: function (id) { return by[key(id)] || null; },
      ast: ast,
      columns: function (id) { return Q.columnsOf(ast(id)); },
      value: function (id, rows) { return Q.evalAst(ast(id), rows || []); }
    };
  }
  /** Every aggregation of a formula: [{ fn, col }] */
  function aggs(ast, out) {
    out = out || [];
    if (!ast) return out;
    if (ast.t === 'agg') out.push({ fn: ast.fn, col: ast.col });
    if (ast.t === 'calc') aggs(ast.ast, out);
    aggs(ast.a, out); aggs(ast.b, out);
    return out;
  }
  /** A parsed formula back as text. name(col, fn) → what to write between the brackets. */
  function text(ast, name) {
    function w(n, up) {
      switch (n.t) {
        case 'num': return String(n.v);
        case 'neg': return '-' + w(n.a, 3);
        case 'agg': return n.fn.toUpperCase() + '([' + (name ? name(n.col, n.fn) : n.col) + '])';
        case 'calc': return w(n.ast, up);
        case 'fn': return n.fn.toUpperCase() + '(' + w(n.a, 0) + (n.n === null || n.n === undefined ? '' : ', ' + n.n) + ')';
        case 'op': { var p = n.op === '+' || n.op === '-' ? 1 : 2, s = w(n.a, p) + ' ' + n.op + ' ' + w(n.b, p + (n.op === '-' || n.op === '/' ? 1 : 0)); return p < (up || 0) ? '(' + s + ')' : s; }
      }
      return Q.unparse(n);                                // conditions on totals
    }
    return w(ast, 0);
  }
  return { compile: compile, aggs: aggs, text: text };
});
