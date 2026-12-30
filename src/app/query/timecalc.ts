/* query/timecalc.ts — a number next to the same number of another time: last year, the period before, the year so far, a
 * moving average (the Explore design notes §5). One set of rules for a live source (models.js asks it) and for the data
 * inside a report (query/grain.js), so both say the same.
 *
 *   measure.cmp  = { to: 'ly' | 'pp', show: 'value' | 'diff' | 'pct', weekday?: true (a day against the same weekday, 364 days back) }
 *   measure.over = { kind: 'ytd' | 'qtd' | 'mtd' | 'avg', n? (periods of the average) }
 *
 * THE rule: like with like. When the current period is not over, it is compared with the same number of days — up to the last
 * day that has data («asOf»), never with a whole period. Dates move by the calendar: 29 February against 28 February, a month
 * that is over against the whole month; weeks move by 52 weeks, so that Monday meets Monday.
 *
 *   plan(spec, env) → { asks: [spec…], finish(rows of each ask) → { rows, note } }
 *   env = { asOf: 'YYYY-MM-DD', today: Date, ast(measure) → its formula tree, isDate(col) → bool, main (default column),
 *           unit? (what is compared has one value per month…: windows move by whole ones, and asOf is the end of one),
 *           from? (the first day of the data at hand, when it holds only a stretch: a period from before it is not compared),
 *           whole? (it is compared with figures by day: only periods that are over; asOf = the end of the last one that is) }
 * Browser: window.DixiTime (needs window.DixiQuery). Node: require('./query/timecalc.js'). */
import type { Day, Dim, Measure, RunPart, Spec } from '../types/view.js';
import type { Dict } from '../types/core.js';
import Q = require('./engine.js');

var MONTHS: Dict<number> = { mtd: 1, l3: 3, l6: 6, l12: 12, ty: 12, ly: 12 }, DAYS: Dict<number> = { l7d: 7, l30d: 30 };
var UNIT: Dict<string> = { ytd: 'year', qtd: 'quarter', mtd: 'month' }, NAME: Dict<string> = { ytd: 'Year to date', qtd: 'Quarter to date', mtd: 'Month to date', avg: 'Moving average' };
var plus = function (d: Day, n: number) { return Q.shiftLevel(d, 'day', n); }, start = function (d: Day, lv?: string) { return Q.levelOf(d, lv); };
var end = function (d: Day, lv?: string): Day { return lv === 'day' ? d : plus(Q.shiftLevel(d, lv, 1), -1); };             // last day of the period of d
var days = function (a: Day, b: Day) { return Math.round((Date.parse(b) - Date.parse(a)) / 86400000) + 1; };
/** A last day moved by calendar months: the end of a month stays the end of a month. */
function backEnd(d: Day, months: number) { var x = Q.addDate(d, 'month', -months); return d === end(d, 'month') ? end(x, 'month') : x; }
/** The day «as far into the earlier window as d is into this one». from → d is moved to begin on «before», «months» earlier.
 *  Whole months stay whole months, a year stays on the calendar (29 February); everything else has the same number of days. */
function asFar(from: any, d: Day, before: Day, months: number) { return months && (months % 12 === 0 || d === end(d, 'month')) ? backEnd(d, months) : plus(before, days(from, d) - 1); }
function has(spec: any) { return (spec.measures || []).some(function (m: Measure) { return m && (m.cmp || m.over); }); }
var plain = function (m: any) { var o: Dict = {}; Object.keys(m).forEach(function (k) { if (k !== 'cmp' && k !== 'over') o[k] = m[k]; }); return o; };
var span = function (col: string, from: any, to?: any) { return { col: col, op: 'span', from: from || undefined, to: to ? plus(to, 1) : undefined }; };      // from ≤ x < to; both days included here

/** The date the comparison runs on: the one on the axis, else the one the view filters on. */
function dateOf(spec: Spec, env: any) {
  var dims = (spec.dims || []).filter(function (d) { return d.level && Q.LEVELS.indexOf(d.level) >= 0; }).map(function (d) { return d.col; });
  var fs = (spec.filters || []).filter(function (f) { return env.isDate(f.col) && f.op !== 'isnull' && f.op !== 'notnull' && Q.PARTS.indexOf(f.level!) < 0; }).map(function (f) { return f.col; });
  var uniq = function (a: string[]) { return a.filter(function (x: any, i: any) { return a.indexOf(x) === i; }); }, one = uniq(dims.length ? dims : fs);
  if (!one.length) throw new Error('To compare with another period, add a date to Columns or Rows, or a date filter.');
  if (one.length > 1) { if (env.main && one.indexOf(env.main) >= 0) return env.main; throw new Error('This view uses two date fields. Keep one of them to compare with another period.'); }
  return one[0];
}
/** First and last day the filters on the date let through; null = open. */
function windowOf(fs: any, today: any) {
  var lo: any = null, hi: any = null, low = function (d: Day) { if (d && (!lo || d > lo)) lo = d; }, high = function (d: Day) { if (d && (!hi || d < hi)) hi = d; };
  fs.forEach(function (f: any) {
    if (f.op === 'rel') { var w = Q.relRange(f.rel, today); low(w[0]); high(plus(w[1], -1)); }
    else if (f.op === 'gte') low(Q.isoDay(f.value)); else if (f.op === 'lte') high(Q.isoDay(f.value));
    else if (f.op === 'span') { low(f.from); if (f.to) high(plus(f.to, -1)); }
    else if (f.op === 'in') { var vs = (f.values || []).map(function (v: any) { return start(v, f.level || 'day'); }).filter(Boolean).sort(); if (vs.length) { low(vs[0]); high(end(vs[vs.length - 1], f.level || 'day')); } }
  });
  return { lo: lo, hi: hi };
}

function plan(spec: Spec, env: any) {
  var col = dateOf(spec, env), dims = spec.dims || [], nd = dims.length, ms = spec.measures || [];
  var axis = dims.map(function (d, i) { return d.col === col && Q.LEVELS.indexOf(d.level!) >= 0 ? i : -1; }).filter(function (i) { return i >= 0; });
  var lv = axis.map(function (i) { return dims[i].level; }).sort(function (a, b) { return Q.LEVELS.indexOf(b!) - Q.LEVELS.indexOf(a!); })[0] || '';
  if (axis.length > 1 && axis.some(function (i) { return dims[i].level === 'week'; })) throw new Error('Weeks do not fit into months or years. Use Week alone to compare it with another period.');
  if (lv && lv !== 'day' && dims.some(function (d) { return d.col === col && Q.PARTS.indexOf(d.level!) >= 0; }) && ms.some(function (m) { return (m.cmp && m.cmp.to === 'pp') || m.over; })) throw new Error('Use Month, Week or Day instead of a part of the date to compare with the previous period.');
  var fine = axis.filter(function (i) { return dims[i].level === lv; })[0];
  var onDate = function (f: any) { return f.col === col && Q.PARTS.indexOf(f.level) < 0 && f.op !== 'isnull' && f.op !== 'notnull'; };
  var mine = (spec.filters || []).filter(onDate), rest = (spec.filters || []).filter(function (f) { return !onDate(f); }), win = windowOf(mine, env.today);
  // One value per month: «this year», open until today, holds the whole of the current month.
  var hi = win.hi && env.unit ? end(win.hi, env.unit) : win.hi, last = hi && hi < env.asOf ? hi : env.asOf, late = env.whole && last !== hi;
  if (late && !lv) throw new Error('This view compares figures by day with figures by ' + env.unit + ', and the last ' + env.unit + ' is not over. Add a date to Columns or Rows, or filter on periods that are over.');
  if (late && last !== end(last, lv)) last = plus(start(last, lv), -1);
  var over = !lv || last === end(last, lv);                       // over: the last period is complete
  if (!lv && !win.lo) throw new Error('To compare with another period, add a date to Columns or Rows, or a date filter.');

  var asks = [], ask = function (filters: any, measures: any) { asks.push(Object.assign({}, spec, { measures: measures, filters: rest.concat(filters), having: undefined, order: undefined, limit: undefined })); return asks.length - 1; };
  var base = ms.map(plain); asks.push(Object.assign({}, spec, { measures: base }));
  var keyAt = function (row: any, d: Day) { return JSON.stringify(row.slice(0, nd).map(function (v: any, i: any) { return axis.indexOf(i) >= 0 ? (d ? start(d, dims[i].level) : null) : norm(v, dims[i]); })); };
  var norm = function (v: any, d: Dim) { return v === null || v === undefined ? null : d.level ? Q.levelOf(v, d.level) : v; };
  var dayOf = function (row: any) { return fine === undefined ? null : Q.isoDay(row[fine]); };
  var index = function (rows: any) { var m: Dict = {}; rows.forEach(function (r: any[]) { m[keyAt(r, dayOf(r))] = r; }); return m; };
  /** Is a period one the view itself shows? */
  var shown = function (d: Day) {
    return !d || ((!win.lo || end(d, lv) >= win.lo) && start(d, lv) <= start(last, lv) && mine.every(function (f) {
      if (f.op !== 'in' && f.op !== 'notin') return true;
      return (f.values || []).some(function (v) { return start(v, f.level || 'day') === start(d, f.level || 'day'); }) === (f.op === 'in'); }));
  };
  var early = '', notes: any[] = [], asked: Dict = {}, calc = ms.map(function (m) {
    if (!m.cmp) return m.over ? along(m) : null;
    var k = (m.cmp.to === 'pp' ? 'pp' : 'ly') + (m.cmp.weekday ? 'w' : '');                    // value, difference and % of one comparison: one question
    return Object.assign({}, asked[k] || (asked[k] = compare(m)), { show: ['diff', 'pct'].indexOf(m.cmp.show!) >= 0 ? m.cmp.show : 'value' });
  });

  /** Last year / the period before → { own: the questions it asked, from(row) → which of them answers for this row, key(row) → the
   *  row to look for there, forward(row there) → the day it belongs to here (undefined: nowhere) } */
  function compare(m: Measure) {
    var c = m.cmp!, ly = c.to !== 'pp', wk = ly && (lv === 'week' || env.unit === 'week' || (lv === 'day' && c.weekday)), a: any, b = -1;
    var back = function (d: Day) { return ly ? wk ? plus(d, -364) : Q.addDate(d, 'year', -1) : d; };
    var lastBack = ly ? wk ? plus(last, -364) : backEnd(last, 12) : null;
    if (ly) {
      a = ask(mine.map(function (f) {
        if (f.op === 'in' || f.op === 'notin') return Object.assign({}, f, { values: (f.values || []).map(function (v) { var d = start(v, f.level || 'day'); return d && (f.level === 'week' ? plus(d, -364) : back(d)); }) });
        if (f.op === 'lte' && env.unit) return Object.assign({}, f, { value: wk ? back(end(Q.isoDay(f.value), env.unit)) : backEnd(end(Q.isoDay(f.value), env.unit), 12) });
        if (f.op === 'gte' || f.op === 'lte') return Object.assign({}, f, { value: back(Q.isoDay(f.value)) });
        if (f.op === 'rel' || f.op === 'span') return span(col, back(windowOf([f], env.today).lo));
        return f;
      }).concat([span(col, null, lastBack)]), base);
      if (!lv && env.from && back(win.lo) < env.from) return short();
      if (!over || (!lv && last !== hi)) note(last, lastBack);
      return { own: [a], key: function (r: any[]) { var d = dayOf(r); return keyAt(r, d && back(d)); }, from: function () { return a; },
        forward: function (r: any[]) { var d = dayOf(r); if (!d) return d; var x = wk ? plus(d, 364) : Q.addDate(d, 'year', 1); return back(x) === d && shown(x) ? x : undefined; } };
    }
    if (lv) {
      var step = function (d: Day, n: number) { return Q.shiftLevel(d, lv, n); }, now = start(last, lv), before = step(now, -1), upto = [asFar(now, last, before, ({ year: 12, quarter: 3 } as Dict<number>)[lv]!), plus(now, -1)].sort()[0];
      a = ask([span(col, win.lo && step(start(win.lo, lv), -1), last)], base);
      if (!over) { b = ask([span(col, before, upto)], base); note(last, upto); }
      return { own: b < 0 ? [a] : [a, b], key: function (r: any[]) { var d = dayOf(r); return keyAt(r, d && step(start(d, lv), -1)); }, from: function (r: any[]) { return b >= 0 && start(dayOf(r), lv) === now ? b : a; },
        forward: function (r: any[]) { var d = dayOf(r), x = d && step(start(d, lv), 1); return x && shown(x) ? x : undefined; } };
    }
    // No date on the axis: the whole window moves back by its own length — by months when it is made of months.
    var rel = mine.filter(function (f) { return f.op === 'rel'; })[0], list = mine.filter(function (f) { return f.op === 'in' && f.level && f.level !== 'day' && f.level !== 'week'; })[0], size = 0;
    if (rel && MONTHS[rel.rel!]) size = MONTHS[rel.rel!];
    else if (list && !rel) { var x = win.lo, per = ({ month: 1, quarter: 3, year: 12 } as Dict<number>)[list.level!]; while (x <= win.hi) { size += per; x = Q.addDate(x, 'month', per); } }
    else if (env.unit && env.unit !== 'week') for (var y = win.lo; y <= (hi || last); y = Q.addDate(y, 'month', 1)) size++;             // whole months are counted in months, not in days
    var lo = size ? Q.addDate(win.lo, 'month', -size) : plus(win.lo, -(rel ? DAYS[rel.rel!] : days(win.lo, hi || last))), to = asFar(win.lo, last, lo, size);
    if (to >= win.lo) to = plus(win.lo, -1);
    if (env.from && lo < env.from) return short();
    a = ask([span(col, lo, to)], base); if (hi && last !== hi) note(last, to);
    return { own: [a], key: function (r: any[]) { return keyAt(r, null); }, from: function () { return a; }, forward: function () { return null; } };
  }
  /** Half of a period is no comparison: when the data at hand begins inside it, there is none. */
  function short(): Dict { if (!early) early = 'The period to compare with begins before the data of this report (' + env.from + ').'; return { none: true, own: [] as number[], from: function () { return -1; }, key: function () { return ''; }, forward: function () { return undefined; } }; }
  /** The year so far, a moving average: from the parts that add up, over a window that starts early enough. */
  function along(m: Measure) {
    var o = m.over!, unit = UNIT[o.kind], n = Math.max(2, Math.min(60, Math.round(Number(o.n) || 3)));
    if (!lv) throw new Error(NAME[o.kind] + ' requires a date on Columns or Rows.');
    if (unit && Q.LEVELS.indexOf(lv) <= Q.LEVELS.indexOf(unit)) throw new Error(NAME[o.kind] + ' requires a smaller date level than ' + unit + '.');
    var ast = env.ast(plain(m)), run = Q.runningParts(ast);
    if (run && run.none) throw new Error(NAME[o.kind] + ' is not available for distinct counts, medians, percentiles and standard deviations: they cannot be put together from single periods.');
    var parts = (run ? run.parts : [{ name: 'v', fn: 'sum' }]) as RunPart[];
    var defs = run ? parts.map(function (p) { return p.row ? { expr: p.fn.toUpperCase() + '(' + Q.unparse(p.row, true) + ')' } : p.col ? { col: p.col, fn: p.fn } : { fn: 'count' }; }) : [plain(m)];
    var from = win.lo && (unit ? start(win.lo, unit) : Q.shiftLevel(start(win.lo, lv), lv, 1 - n)), a = ask([span(col, from, win.hi)], defs);
    return { along: true, at: a, value: function (sets: any) {
      // other fields → period → parts
      var by: Dict = {}, seen: Dict = {};
      sets[a].forEach(function (r: any[]) { var d = dayOf(r), p = d && start(d, lv); if (!p) return; seen[p] = 1; var key = keyAt(r, null); (by[key] = by[key] || {})[p] = r.slice(nd); });
      var all = Object.keys(seen).sort(), first = all[0];
      var sum = function (key: any, ps: any) {
        var acc: Dict = {}, any = false;
        ps.forEach(function (p: any) { var v = by[key] && by[key][p]; if (!v) return; any = true; parts.forEach(function (q, i) { var x = v[i] === null || v[i] === undefined || v[i] === '' ? null : Number(v[i]); if (x === null) return;
          var y = acc[q.name]; acc[q.name] = y === undefined ? x : q.fn === 'min' ? Math.min(x, y) : q.fn === 'max' ? Math.max(x, y) : x + y; }); });
        return any ? run ? Q.evalAst(run.ast!, [acc]) : acc.v === undefined ? null : acc.v : null;
      };
      return function (key: any, d: Day) {
        var p = d && start(d, lv); if (!p) return null;
        if (unit) { var s = start(p, unit); return sum(key, all.filter(function (x) { return x >= s && x <= p; })); }
        var ps = [], x = p; for (var i = 0; i < n; i++) { if (x < first || !seen[x]) return null; ps.push(x); x = Q.shiftLevel(x, lv, -1); }       // a period without any data: no average of fewer
        var v = sum(key, ps); return v === null ? null : run ? v : v / n;
      };
    }, unit: unit };
  }
  function note(a: any, b: any) {
    if (win.lo && a < win.lo) return;                                                 // no data yet in the period shown
    var n = lv ? days(start(a, lv), a) : days(win.lo, a), t = (lv ? Q.levelLabel(start(a, lv), lv) + ': ' : '') + n + (n === 1 ? ' day' : ' days') + ', data to ' + a + '. Compared with the same days, to ';
    var one = notes.filter(function (x) { return x.t === t; })[0]; if (!one) notes.push(one = { t: t, b: [] }); if (one.b.indexOf(b) < 0) one.b.push(b);
  }

  function finish(sets: any) {
    var main = sets[0].map(function (r: any[]) { return r.slice(); }), at = sets.map(function (s: any, i: any) { return i ? index(s) : null; }), here: Dict = {};
    main.forEach(function (r: any[]) { here[keyAt(r, dayOf(r))] = 1; });
    // What was there before and is not there now (a store that closed) stays visible, so that totals add up.
    var none = ms.map(function () { return null; }), add = function (r: any[], d: Day) { var x = withDay(r, d).slice(0, nd), key = keyAt(x, d); if (here[key]) return; here[key] = 1; main.push(x.concat(none)); };
    var filtered = spec.having && spec.having.length;                                 // a filter on the measure decides which rows there are
    if (!filtered) calc.forEach(function (c) {
      if (!c || c.along) return;
      c.own.forEach(function (i: any) { sets[i].forEach(function (r: any[]) { var d = c.forward(r); if (d !== undefined && c.from(withDay(r, d)) === i) add(r, d); }); });
    });
    calc.forEach(function (c) {                                                       // a total to date goes on through a period without rows of its own
      if (!c || !c.along || !c.unit || filtered) return;
      var periods: Dict = {}; main.forEach(function (r: any[]) { var d = dayOf(r); if (d) periods[start(d, lv)] = 1; });
      var get = c.value(sets), others: Dict = {}; sets[c.at].forEach(function (r: any[]) { others[keyAt(r, null)] = r; });
      Object.keys(others).forEach(function (o) { Object.keys(periods).forEach(function (p) { if (get(o, p) !== null) add(others[o], p); }); });
    });
    var cut = false, gets = calc.map(function (c) { return c && c.along ? c.value(sets) : null; });
    var num = function (v: any) { return v === null || v === undefined || v === '' ? null : Number(v); };
    var rows = main.map(function (r: any[]) {
      var out = r.slice(), d = dayOf(r);
      calc.forEach(function (c, k) {
        if (!c) return;
        if (c.none) { out[nd + k] = null; return; }
        if (c.along) { out[nd + k] = gets[k](keyAt(r, null), d); return; }
        if (late && d && start(d, lv) > last) { cut = true; out[nd + k] = null; return; }
        var i = c.from(r), row = fine !== undefined && !d ? null : at[i][c.key(r)], b = row ? num(row[nd + k]) : null, v = num(r[nd + k]);
        if (c.show === 'value') { out[nd + k] = b; return; }
        if (v === null && b !== null && adds(ms[k])) v = 0;                                   // no sales now, sales then: minus all of it
        out[nd + k] = v === null || b === null ? null : c.show === 'pct' ? (b ? (v - b) / Math.abs(b) : null) : v - b;
      });
      return out;
    });
    if (!spec.order) rows.sort(function (x: any, y: any) { for (var i = 0; i < nd; i++) { var q = Q.compare(x[i], y[i]); if (q) return q; } return 0; });
    var said = notes.map(function (x) { return x.t + x.b.join(' and ') + '.'; });
    if (early) said.push(early);
    if (cut) said.push('Compared up to ' + Q.levelLabel(start(last, lv), lv) + '. The period after it is not over, and a table of this view has one value per ' + env.unit + '.');
    return { rows: rows, note: said.join(' ') };
  }
  function adds(m: Measure) { try { return Q.runningParts(env.ast(plain(m))) === null; } catch (e) { return false; } }
  function withDay(r: any[], d: any) { return r.map(function (v, i) { return i < nd && axis.indexOf(i) >= 0 ? d && start(d, dims[i].level) : v; }); }
  return { col: col, asks: asks, finish: finish };
}
/** What a comparison is called next to the name of its measure. */
function label(m: any) {
  if (m && m.cmp) { var w = m.cmp.to === 'pp' ? 'previous period' : 'last year'; return ({ value: w, diff: 'vs ' + w, pct: '% vs ' + w } as Dict<string>)[m.cmp.show] || w; }
  if (m && m.over) return m.over.kind === 'avg' ? 'average of ' + (m.over.n || 3) + ' periods' : NAME[m.over.kind].toLowerCase();
  return '';
}
/** How many months before the view a comparison reads (a month more than needed: periods start and end inside months). */
function monthsBack(spec: Spec, env: any) {
  var col = dateOf(spec, env), lv = (spec.dims || []).filter(function (d) { return d.col === col && Q.LEVELS.indexOf(d.level!) >= 0; }).map(function (d) { return d.level; })
    .sort(function (a, b) { return Q.LEVELS.indexOf(b!) - Q.LEVELS.indexOf(a!); })[0], one = ({ year: 12, quarter: 3, month: 1, week: 1, day: 1 } as Dict<number>)[lv!] || 12;
  return Math.max.apply(null, (spec.measures || []).map(function (m) { return m.cmp ? (m.cmp.to === 'pp' ? one : 12) + 1 : m.over ? (m.over.kind === 'avg' ? Math.ceil(one * (m.over.n || 3) / (lv === 'week' ? 4 : lv === 'day' ? 28 : 1)) : 12) + 1 : 0; }));
}
export = { plan, has, windowOf, dateOf, monthsBack, label, NAME };
