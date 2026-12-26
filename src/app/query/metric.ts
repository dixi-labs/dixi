/* query/metric.ts — the numbers a report declares (spec.json «model»), calculated from its own rows with the formula language
 * of query/engine.js. The server checks a package with it and the page calculates with it, so a formula is written once
 * (the report data model design notes, D2 and D4).
 *
 *   { id: 'avg_basket', name: 'Average basket', formula: 'SUM([revenue]) / SUM([orders])' }
 *
 * Inside an aggregation [name] is a column of the data, by name or by its label; on its own [name] is another number of the
 * same report, by id or name: «[revenue_total] / [orders_total]».
 * Browser: window.DixiMetric (needs window.DixiQuery). Node: require('./query/metric.js'). */
import type { Ast, Named } from '../types/view.js';
import type { Dict } from '../types/core.js';
import Q = require('./engine.js');

var key = function (s: any) { return String(s).trim().toLowerCase(); };

/** metrics: [{ id, name, formula }] · columns: { name: { label } } → { ids, get(id), ast(id), columns(id), value(id, rows) } */
function compile(metrics: any[], columns: Dict) {
  var by: Dict = {}, cols: Dict = {}, done: Dict = {}, ids: any[] = [];
  (metrics || []).forEach(function (m) { ids.push(m.id); by[key(m.id)] = m; });
  (metrics || []).forEach(function (m) { if (m.name && !by[key(m.name)]) by[key(m.name)] = m; });
  Object.keys(columns || {}).forEach(function (c) { if (columns[c] && columns[c].label) cols[key(columns[c].label)] = c; });
  Object.keys(columns || {}).forEach(function (c) { cols[key(c)] = c; });                 // a real name wins over a label
  function resolve(name: string): Named {
    if (name.charAt(0) !== '=') return { kind: 'col', name: cols[key(name)] || name.trim(), type: 'number' };
    var m = by[key(name.slice(1))];
    if (!m) throw new Error('[' + name.slice(1) + '] is not a metric of this report. A column must be used inside an aggregation, e.g. SUM([' + name.slice(1) + ']).');
    return { kind: 'calc', name: m.name || m.id, ast: ast(m.id) };
  }
  function ast(id: any): Ast {
    var m = by[key(id)]; if (!m) throw new Error('There is no metric "' + id + '" in this report.');
    if (done[m.id] === 'busy') throw new Error('"' + (m.name || m.id) + '" refers to itself.');
    if (done[m.id]) return done[m.id];
    done[m.id] = 'busy';
    try {
      // mark the names that stand alone, so the two meanings of [name] never mix
      var src = String(m.formula || '').replace(new RegExp('((?:' + Q.AGG.join('|') + ')\\s*\\(\\s*)?\\[([^\\]]+)\\]', 'gi'), function (all, fn, n) { return fn ? all : '[=' + n + ']'; });
      done[m.id] = Q.parse(src, resolve);
    } catch (e) { delete done[m.id]; throw new Error(String(e.message).replace(/\[=/g, '[')); }
    return done[m.id];
  }
  return {
    ids: ids,
    get: function (id: any) { return by[key(id)] || null; },
    ast: ast,
    columns: function (id: any) { return Q.columnsOf(ast(id)); },
    value: function (id: any, rows: any) { return Q.evalAst(ast(id), rows || []); }
  };
}
/** Every aggregation of a formula: [{ fn, col }] */
function aggs(ast: Ast, out?: any[]) {
  out = out || [];
  if (!ast) return out;
  if (ast.t === 'agg') out.push({ fn: ast.fn, col: ast.col });
  if (ast.t === 'calc') aggs(ast.ast, out);
  aggs((ast as any).a, out); aggs((ast as any).b, out);
  return out;
}
/** A parsed formula back as text. name(col, fn) → what to write between the brackets. */
function text(ast: Ast, name?: any) {
  function w(n: Ast, up?: number): string {
    switch (n.t) {
      case 'num': return String(n.v);
      case 'neg': return '-' + w(n.a, 3);
      case 'agg': return Q.aggText(n.fn, '[' + (name ? name(n.col, n.fn) : n.col) + ']');
      case 'calc': return w(n.ast, up);
      case 'fn': return n.fn.toUpperCase() + '(' + w(n.a, 0) + (n.n === null || n.n === undefined ? '' : ', ' + n.n) + ')';
      case 'op': { var p = n.op === '+' || n.op === '-' ? 1 : 2, s: string = w(n.a, p) + ' ' + n.op + ' ' + w(n.b, p + (n.op === '-' || n.op === '/' ? 1 : 0)); return p < (up || 0) ? '(' + s + ')' : s; }
    }
    return Q.unparse(n);                                // conditions on totals
  }
  return w(ast, 0);
}
export = { compile, aggs, text };
