/* viz/select.ts — several marks picked on a chart → a filter or a formula. No page, no request: what the canvas does with a
 * selection is decided here and tested against SQL (test/select.test.js).
 *
 *   dims  = [{ name, type, level }]        the dimensions of the view, in one order (name: as written in a formula)
 *   marks = [[value, …], …]                one array of values per mark, in the order of dims; null = empty
 *
 *   keep(marks, all, dims)   → { lists: [{ d, values }] } when one list per dimension says it, else { cond }
 *   drop(marks, all, dims)   → { lists: [{ d, values }] } (one list to exclude) or { cond }
 *   condition(marks, dims)   → the formula that is TRUE for the rows behind these marks and no others
 *   split(condA, condB, names) → the formula of a field with two values: group A and group B (or everything else)
 *
 * «all» = every mark of the view, or null when the view was cut off: lists may then only be used when they are exact by
 * themselves. Two stores and two months picked as a block are two lists; picked across a corner they need the formula. */
import type { Value } from '../types/view.js';
import type { Dict } from '../types/core.js';
/** The values of one mark, in the order of the dimensions; a dimension; and the values picked of it. */
type Mark = Value[];
interface SelectDim { name: string; type?: string; level?: string }
interface List { d: number; values: Value[]; set: Dict<number> }
import Q = require('../query/engine.js');

var none = function (v: Value) { return v === null || v === undefined || v === ''; };
var id = function (v: Value) { return none(v) ? '~' : '=' + String(v); };
var keyOf = function (m: Mark) { return JSON.stringify(m.map(id)); };
function uniq(vs: Value[]) { var seen: Dict = {}; return vs.filter(function (v) { var k = id(v); if (seen[k]) return false; seen[k] = 1; return true; }); }
var column = function (marks: Mark[], d: number) { return uniq(marks.map(function (m) { return m[d]; })); };
var text = function (v: Value) { return '"' + String(v).split('"').join('""') + '"'; };
var number = function (v: Value) { var x = Number(v), s = Math.abs(x).toLocaleString('en-US', { useGrouping: false, maximumFractionDigits: 15 }); return x < 0 ? '-' + s : s; };
var or = function (xs: string[]) { return xs.length === 1 ? xs[0] : '(' + xs.join(' OR ') + ')'; };

/** One dimension has one of these values. */
function oneOf(dim: SelectDim, values: Value[]) {
  var f = '[' + dim.name + ']', out = [], vs = values.filter(function (v) { return !none(v); }), i, j;
  if (vs.length < values.length) out.push('ISNULL(' + f + ')');
  if (!vs.length) return or(out);
  var part = dim.level && { weekday: 'WEEKDAY', moy: 'MONTH', hour: 'HOUR' }[dim.level];
  if (part) out.push(part + '(' + f + ') IN (' + vs.map(number).join(', ') + ')');
  else if (dim.type === 'date') {
    // Periods that follow each other become one stretch: a year of months is two dates, not twelve pairs.
    var lv = dim.level || 'day', ds = vs.map(function (v) { return Q.levelOf(v, lv); }).sort();
    for (i = 0; i < ds.length; i = j + 1) {
      for (j = i; j + 1 < ds.length && Q.shiftLevel(ds[j], lv, 1) === ds[j + 1]; j++);
      out.push('(' + f + ' >= DATE("' + ds[i] + '") AND ' + f + ' < DATE("' + Q.shiftLevel(ds[j], lv, 1) + '"))');
    }
  } else if (dim.type === 'boolean') out = out.concat(vs.map(function (v) { return f + ' = ' + (v === true || v === 1 || /^(true|t|1|yes)$/i.test(String(v)) ? 'TRUE' : 'FALSE'); }));
  else for (i = 0; i < vs.length; i += 500) out.push(f + ' IN (' + vs.slice(i, i + 500).map(dim.type === 'number' ? number : text).join(', ') + ')');
  return or(out);
}

/** Rows behind the marks. Values that go with the same rest are written together, so a block stays short. */
function condition(marks: Mark[], dims: SelectDim[]) {
  if (!marks.length || !dims.length) throw new Error('Select at least one mark.');
  var build = function (ms: Mark[], left: number[]) {
    var best = left.map(function (d) { return [column(ms, d).length, d]; }).sort(function (a, b) { return a[0] - b[0]; })[0][1];
    var rest = left.filter(function (d) { return d !== best; });
    if (!rest.length) return oneOf(dims[best], column(ms, best));
    var by: Dict = {}, order: any[] = [];
    column(ms, best).forEach(function (v) {
      var same = build(ms.filter(function (m) { return id(m[best]) === id(v); }), rest);
      if (!by[same]) { by[same] = []; order.push(same); } by[same].push(v);
    });
    return or(order.map(function (s) { return '(' + oneOf(dims[best], by[s]) + ' AND ' + s + ')'; }));
  };
  return build(marks, dims.map(function (x, i) { return i; }));
}

var within = function (m: Mark, lists: List[]) { return lists.every(function (l) { return l.set[id(m[l.d])]; }); };
function lists(marks: Mark[], dims: SelectDim[]) { return dims.map(function (x, d) { var vs = column(marks, d), set: Dict = {}; vs.forEach(function (v) { set[id(v)] = 1; }); return { d: d, values: vs, set: set }; }); }
var clean = function (ls: List[]) { return ls.map(function (l) { return { d: l.d, values: l.values }; }); };
function count(marks: Mark[]) { return uniq(marks.map(keyOf)).length; }

function keep(marks: Mark[], all: Mark[] | null, dims: SelectDim[]) {
  var ls = lists(marks, dims), n = count(marks), exact = ls.reduce(function (p, l) { return p * l.values.length; }, 1) === n;
  if (!exact && all) exact = count(all.filter(function (m) { return within(m, ls); })) === n;
  if (!exact) return { cond: condition(marks, dims) };
  // A dimension of which every value is picked needs no filter, unless that would leave none.
  var need = all ? ls.filter(function (l) { return column(all, l.d).length > l.values.length; }) : ls;
  return { lists: clean(need.length ? need : ls.slice(0, 1)) };
}
function drop(marks: Mark[], all: Mark[] | null, dims: SelectDim[]) {
  var ls = lists(marks, dims), n = count(marks), one = dims.length === 1 ? ls[0] : null;
  if (!one && all) one = ls.filter(function (l) { return count(all.filter(function (m) { return l.set[id(m[l.d])]; })) === n; }).sort(function (a, b) { return a.values.length - b.values.length; })[0];
  return one ? { lists: clean([one]) } : { cond: condition(marks, dims) };
}
function split(a: string, b: string | null, names: string[]) {
  return 'IF ' + a + ' THEN ' + text(names[0]) + (b ? ' ELSEIF ' + b + ' THEN ' + text(names[1]) : ' ELSE ' + text(names[1])) + ' END';
}
/** Dimensions on which two selections differ: they made the difference, so they do not explain it. b = null: everything else. */
function differ(a: any, b: any, all: Mark[] | null, dims: SelectDim[]) {
  return dims.map(function (x, d) { return d; }).filter(function (d) {
    var p = column(a, d).map(id).sort().join('|'), q = column(b || all || [], d).map(id).sort().join('|'); return p !== q;
  });
}
export = { condition, keep, drop, split, differ, keyOf };
