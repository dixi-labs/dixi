/* page-kit/rows.ts — from the rows of a query to the numbers of one block of a declared page (spec.json «page»,
 * reportpage.js). No drawing here: charts.js draws what this returns, and the tests check it without a browser.
 *
 *   build(block, X) → { empty } or the numbers of the block, see the end of the file
 *   X = { rows: { query: [rows] }, columns: { query: [names] }, metric(id, rows), metrics: { id: definition },
 *         filters: [{ by, label, grain }], state: { column: chosen value }, period: DIXI_PERIOD, format: formats(…),
 *         look: { column: { order, colors } } — how the values of a column look (query/look.js) }
 *
 * The rules every page gets the same way:
 *   - a formula is calculated on the rows of each group, never on numbers that were already added up;
 *   - a period is compared with a whole one: while December runs, November is compared with October;
 *   - both sides of a comparison are named with their dates.
 * Browser: window.DixiRows (needs window.DixiQuery and window.DixiLook). Node: require('./page-kit/rows.js'). */
import type { Dict } from '../types/core.js';
import Q = require('../query/engine.js');
import L = require('../query/look.js');

var DAY = 86400000, COLOURS = 5;
var num = function (v: any) { return typeof v === 'number' && isFinite(v) ? v : null; };
var iso = function (ms: number) { return new Date(ms).toISOString().slice(0, 10); };
var ms = function (d: any) { return Date.parse(d + 'T00:00:00Z'); };
var uniq = function (a: any[]): any[] { return Array.from(new Set(a)); };

/* ── dates ─────────────────────────────────────────────────────────────── */
/** How far apart the values of a date column are: day, week, month, quarter or year. */
function grainOf(values: any) {
  var d = uniq(values.map(Q.isoDay).filter(Boolean)).sort();
  if (!d.length) return 'day';
  if (values.some(function (v: any) { return /^\d{4}-\d{2}$/.test(String(v)); })) return 'month';
  if (d.every(function (x) { return x.slice(8) === '01'; })) {
    var m = uniq(d.map(function (x) { return +x.slice(5, 7); }));
    if (d.length > 1 && m.length === 1 && m[0] === 1) return 'year';
    return d.length > 2 && m.every(function (x) { return x % 3 === 1; }) ? 'quarter' : 'month';
  }
  if (d.length > 1 && d.every(function (x) { return (ms(x) - ms(d[0])) % (7 * DAY) === 0; })) return 'week';
  return 'day';
}
/** Is this column a date? Then its values stand in time order and the gaps show. */
function isDate(values: any) {
  var v = values.filter(function (x: any) { return x !== null && x !== undefined && x !== ''; });
  return v.length > 0 && v.slice(0, 50).every(function (x: any) { return /^\d{4}-\d{2}(-\d{2})?([T ]|$)/.test(String(x)); });
}
function yearBefore(k: any, grain: any) {
  if (grain === 'week') return iso(ms(k) - 52 * 7 * DAY);
  var y = String(+k.slice(0, 4) - 1), d = y + k.slice(4);
  return d.slice(5) === '02-29' ? y + '-02-28' : d;
}
/** First day that is NOT in the data any more: MAX(date) AS data_until when the query returns it, else the end of the range read. */
function untilOf(rows: any, period: any) {
  var last = '';
  rows.forEach(function (r: any) { var d = r.data_until && Q.isoDay(r.data_until); if (d && d > last) last = d; });
  if (last) return iso(ms(last) + DAY);
  var to = period && period.main && period.main.to;
  return to ? String(to).slice(0, 10) : '';
}
/** The period a block speaks about: the chosen one, else the latest that is complete. */
function latest(keys: any, grain: any, until: string, pick: any) {
  if (pick) { var inside = keys.filter(function (k: any) { return Q.levelOf(k, pick.grain) === pick.value || Q.levelOf(pick.value, grain) === k; }); return inside[inside.length - 1] || null; }
  if (!keys.length) return null;
  var whole = until ? keys.filter(function (k: any) { return Q.shiftLevel(k, grain, 1) <= until; }) : keys;
  return whole[whole.length - 1] || keys[keys.length - 1];
}

/* ── groups ────────────────────────────────────────────────────────────── */
function groupBy(rows: any, col: any, grain?: any) {
  var m = new Map();
  rows.forEach(function (r: any) {
    var v = grain ? Q.levelOf(r[col], grain) : r[col], k = v === null || v === undefined || v === '' ? '(empty)' : String(v), g = m.get(k);
    if (g) g.push(r); else m.set(k, [r]);
  });
  return m;
}
var byText = function (a: any, b: any) { return String(a).localeCompare(String(b), 'en', { numeric: true }); };
var byValue = function (a: any, b: any) { return (b.v === null ? -Infinity : b.v) - (a.v === null ? -Infinity : a.v) || byText(a.k, b.k); };

/** Which items of a column have a colour of their own: the five largest over ALL rows, so that a filter never repaints them. */
function palette(col: any, uses: any, own: any) {
  var out: Dict = {};
  uses.forEach(function (u: any) {              // the charts of the page that colour by this column, first to last: an item keeps the number it has
    var top = Array.from(groupBy(u.rows, col)).map(function (g) { return { k: g[0], v: num(u.value(g[1])) }; }).sort(byValue).slice(0, COLOURS).map(function (x) { return x.k; }), nr = colours(top, out, own);
    top.forEach(function (k, i) { if (!out[k] && typeof nr[i] === 'number') out[k] = nr[i]; });
  });
  return out;
}
// --c1 … --c5 of page.css, light and dark: to see which of them is (nearly) a colour somebody gave to a value.
var KIT = [['#4C3FE0', '#7b70ff'], ['#f0612e', '#e8672f'], ['#1a9ab8', '#22a5c4'], ['#c98a00', '#c08a10'], ['#c2418f', '#d0559f']];
/** Colour of each item shown now: a number, 0 = grey, or the «#…» the column gives this item. Items outside the palette take
 *  the numbers nobody uses; a number that looks like a given colour goes last. */
function colours(ks: any, pal: any, given: any) {
  var mine = ks.map(function (k: any) { var c = L.own(given, k); return c ? L.readable(c) : ''; }), hexes = Object.keys(given || {}).map(function (k) { return L.readable(given[k]); });
  var taken = [1, 2, 3, 4, 5].filter(function (n) { return hexes.some(function (h) { return KIT[n - 1].some(function (c) { return L.near(c, h); }); }); });
  var used: any[] = [], own = ks.map(function (k: any, i: any) { var n = pal[k] || 0; if (mine[i] || !n || used.indexOf(n) >= 0 || taken.indexOf(n) >= 0) return 0; used.push(n); return n; }), free = [1, 2, 3, 4, 5].filter(function (n) { return used.indexOf(n) < 0 && taken.indexOf(n) < 0; }).concat(taken);
  return own.map(function (n: any, i: any) { return mine[i] || n || free.shift() || 0; });
}
/** At most `max` groups by name; the others become one group «Other», calculated on its own rows. */
function fold(groups: any, max: any, order: any, word: any) {
  if (groups.size <= max) return order.map(function (k: any) { return { k: k, rows: groups.get(k) }; });
  var keep = order.slice(0, max - 1), rest: any[] = [];
  groups.forEach(function (rows: any, k: any) { if (keep.indexOf(k) < 0) rest = rest.concat(rows); });
  return keep.map(function (k: any) { return { k: k, rows: groups.get(k) }; }).concat({ k: word, rows: rest, other: true });
}

/* ── one block ─────────────────────────────────────────────────────────── */
function build(b: any, X: any) {
  var W = function (s: string) { return X.format.word(s); }, F = X.format, all = X.rows[b.query] || [], cols = X.columns[b.query] || [];
  var by = b.by || [], T = b.time && cols.indexOf(b.time) >= 0 ? b.time : '', notes: any[] = [], pick: any = null;
  var look = function (c: any) { return L.own(X.look, c) || {}; }, stand = function (c: any) { return L.isList(look(c).order) ? L.comparer(look(c).order) : null; };
  var own = by.length && !b.sort ? stand(by[0]) : null;          // the order the column gives its values, unless the block sorts by something else
  var highlight = { bar: 1, hbar: 1, rank: 1, donut: 1, bullet: 1, funnel: 1 }[b.chart as 'bar'];
  var value = function (rows: any, id?: any) { return rows.length ? num(X.metric(id || b.metrics[0], rows)) : null; };
  var dateAxis = by.length === 1 && b.chart !== 'table' && isDate(all.map(function (r: any) { return r[by[0]]; }));
  if (dateAxis && !T) T = by[0];
  var onTime = dateAxis && by[0] === T;

  // filters: rows of the chosen values; a chart that shows the filtered column keeps every item and marks the chosen one
  var tests: any[] = [], chosen: Dict = {};
  (X.filters || []).forEach(function (f: any) {
    var v = X.state[f.by]; if (v === undefined || v === null || v === '') return;
    var here = cols.indexOf(f.by) >= 0;
    if (here && f.by === T) { if (onTime) notes.push(W('all dates')); else pick = { value: v, grain: f.grain || grainOf(all.map(function (r: any) { return r[T]; })) }; return; }
    if (!here) { notes.push(W('not filtered by') + ' ' + f.label); return; }
    if (highlight && by[0] === f.by) { chosen[f.by] = v; return; }
    tests.push(function (r: any) { return (f.grain ? Q.levelOf(r[f.by], f.grain) : String(r[f.by])) === v; });
  });
  var keep = function (rows: any) { return tests.length ? rows.filter(function (r: any) { return tests.every(function (t) { return t(r); }); }) : rows; };
  var rows = keep(all), grain = T ? b.grain || grainOf(all.map(function (r: any) { return r[T]; })) : '';
  var keyOf = function (r: any) { return Q.levelOf(r[T], grain); };
  var keys = T ? uniq(all.map(keyOf)).filter(Boolean).sort() : [];

  // which dates: one period (the latest, or the chosen one) or everything the query returned
  var kind = b.compare ? b.compare.kind : '', same = kind === 'previous' || kind === 'previous_year';
  var one = !!T && !onTime && (b.period === 'latest' || !!pick), now: any = null, before: any = null;
  if (T && !onTime && (one || same)) {
    now = latest(keys, grain, untilOf(all, X.period), pick);
    if (now && same) before = kind === 'previous' ? Q.shiftLevel(now, grain, -1) : yearBefore(now, grain);
  }
  var at = function (list: any, k: any) { return k ? list.filter(function (r: any) { return keyOf(r) === k; }) : []; };
  var rNow = T && now ? at(rows, now) : rows, rShow = one ? rNow : rows, rBefore: any[] = [], other = b.metrics[0];
  var span = function () { return F.span(keys[0], keys[keys.length - 1], grain); };
  var text = { now: '', before: '' };
  if (same) { rBefore = onTime ? rows : at(rows, before); text.before = before ? F.date(before, grain) : ''; }
  if (kind === 'query') { rBefore = keep(X.rows[b.compare.ref] || []); var c = X.period && X.period.compare; text.before = c ? F.range(c.from, c.to) : W('previous period'); }
  if (kind === 'metric') { rBefore = rShow; other = b.compare.ref; text.before = (X.metrics[other] || {}).name || other; }
  var main = X.period && (((X.period.queries || {})[b.query]) || X.period.main);
  text.now = now && (one || same) ? F.date(now, grain) : onTime || T ? span() : main && main.to ? F.range(main.from, main.to) : '';
  var pair = function (r1: any, r2: any, id?: any) { return { v: value(r1, id), b: kind ? value(r2, kind === 'metric' ? other : id) : null }; };
  var out: Dict = { chart: b.chart, kind: kind, text: text, notes: notes, grain: grain, pick: chosen, metric: X.metrics[b.metrics[0]], other: X.metrics[other] };

  if (b.chart === 'kpi' || b.chart === 'gauge') {
    Object.assign(out, pair(kind === 'metric' || kind === 'query' ? rShow : rNow, rBefore));
    var total = value(rShow);
    out.apart = same && !one ? { v: out.v, b: out.b } : null;                 // the value covers all dates, the comparison one period of them
    if (out.apart) out.v = total;
    if (T) out.spark = keys.filter(function (k) { return !now || k <= now; }).slice(-12).map(function (k) { return { k: k, v: value(at(rows, k)) }; });
    out.empty = out.v === null; out.sub = [out.apart ? span() : text.now]; return out;
  }

  if (b.chart === 'table') {
    var tg = new Map(); rShow = kind && kind !== 'metric' && same ? rNow : rShow;
    var id = function (r: any) { return JSON.stringify(by.map(function (c: any) { return c === T && grain ? keyOf(r) : r[c]; })); };
    rShow.forEach(function (r: any) { var k = id(r), g = tg.get(k); if (g) g.push(r); else tg.set(k, [r]); });
    var tb = new Map(); if (kind && kind !== 'metric') rBefore.forEach(function (r) { var k = id(r), g = tb.get(k); if (g) g.push(r); else tb.set(k, [r]); });
    var line = function (r1: any, r2: any, k: any) { return { k: k, v: b.metrics.map(function (m: any) { return value(r1, m); }), b: kind ? value(r2, kind === 'metric' ? other : b.metrics[0]) : null }; };
    out.stand = by.map(stand);
    out.items = Array.from(tg).map(function (g) { return line(g[1], kind === 'metric' ? g[1] : tb.get(g[0]) || [], JSON.parse(g[0])); });
    out.total = line(rShow, rBefore, null); out.dates = by.map(function (c: any) { return c === T ? grain : isDate(all.map(function (r: any) { return r[c]; })) ? grainOf(all.map(function (r: any) { return r[c]; })) : ''; });
    out.empty = !out.items.length; out.sub = [text.now, kind ? W('vs') + ' ' + text.before : '']; return out;
  }

  if (b.chart === 'scatter') {
    out.items = Array.from(groupBy(rShow, by[0])).map(function (g) { return { k: g[0], x: value(g[1], b.metrics[0]), y: value(g[1], b.metrics[1]), z: b.metrics[2] ? value(g[1], b.metrics[2]) : null }; })
      .filter(function (x) { return x.x !== null && x.y !== null; });
    out.empty = !out.items.length; out.sub = [text.now]; return out;
  }

  if (b.chart === 'heatmap') {
    var side = Array.from(groupBy(rShow, by[0], onTime ? grain : '')), topg = groupBy(rShow, b.split);
    var sd = isDate(all.map(function (r: any) { return r[b.split]; })), sg = sd ? grainOf(all.map(function (r: any) { return r[b.split]; })) : '';
    out.cols = Array.from(topg.keys()).sort(stand(b.split) || byText); out.colDates = sg; out.dates = onTime ? grain : '';
    out.items = side.map(function (g) { return { k: g[0], v: value(g[1]), cells: out.cols.map(function (c: any) { return value(g[1].filter(function (r: any) { return String(r[b.split]) === c; })); }) }; });
    out.items.sort(onTime ? function (x: any, y: any) { return byText(x.k, y.k); } : byValue); out.more = Math.max(0, out.items.length - (b.top || 20)); out.items = out.items.slice(0, b.top || 20);
    if (own && !onTime) out.items.sort(function (x: any, y: any) { return own!(x.k, y.k); });
    out.empty = !out.items.length; out.sub = [text.now, out.more ? F.topOf(b.top || 20, out.items.length + out.more) : '']; return out;
  }

  /* series over an axis: line, area, stacked, combo, and columns over time or by group */
  if ({ line: 1, area: 1, stacked: 1, combo: 1 }[b.chart as 'line'] || (b.chart === 'bar' && (onTime || b.split || b.metrics.length > 1))) {
    var axis: any;
    if (onTime) {
      axis = keys.slice();
      if (kind === 'previous_year' && axis.length) { var from = yearBefore(axis[axis.length - 1], grain); axis = axis.filter(function (k: any) { return k > from; }); }
      // a period without rows is a gap, not a shortcut
      for (var k = axis[0], full: any[] = []; k && k <= axis[axis.length - 1] && full.length < 800; k = Q.shiftLevel(k, grain, 1)) full.push(k);
      if (full.length < 800) axis = full;
    } else {
      axis = Array.from(groupBy(rShow, by[0])).map(function (g) { return { k: g[0], v: value(g[1]) }; }).sort(b.sort === 'label' ? function (x, y) { return byText(x.k, y.k); } : b.sort === 'data' ? function () { return 0; } : byValue).map(function (x) { return x.k; });
      if (b.top && axis.length > b.top) { notes.unshift(F.topOf(b.top, axis.length)); axis = axis.slice(0, b.top); }
      if (own) axis.sort(own);
    }
    var map = function (list: any) { return onTime ? groupBy(list, T, grain) : groupBy(list, by[0]); }, base = map(onTime ? rows : rShow);
    var draw = function (m: any, idm?: any) { return axis.map(function (a: any) { return value(m.get(a) || [], idm); }); };
    if (b.split) {
      var gs = groupBy(onTime ? rows : rShow, b.split), pal = X.palette(b.split);
      var order = Array.from(gs).map(function (g) { return { k: g[0], v: value(g[1]) }; }).sort(byValue).map(function (x) { return x.k; }).sort(function (x: any, y: any) { return (pal[x] || 99) - (pal[y] || 99); });
      out.series = fold(gs, COLOURS, order, W('Other')).map(function (g: any) { return { name: g.k, other: g.other, values: draw(map(g.rows)) }; });
      var st = stand(b.split); if (st) out.series.sort(function (x: any, y: any) { return (x.other ? 1 : 0) - (y.other ? 1 : 0) || st!(x.name, y.name); });
      var nr = colours(out.series.filter(function (s: any) { return !s.other; }).map(function (s: any) { return s.name; }), pal, look(b.split).colors), i = 0;
      out.series.forEach(function (s: any) { s.colour = s.other ? 0 : nr[i++]; });
      out.pal = b.split;
    } else out.series = b.metrics.map(function (m: any, n: any) { return { name: (X.metrics[m] || {}).name || m, metric: X.metrics[m], colour: n + 1, values: draw(base, m) }; });
    if (kind && !b.split) {
      var vals;
      if (kind === 'previous_year' && onTime) vals = axis.map(function (a: any) { return value(base.get(yearBefore(a, grain)) || []); });
      else if (kind === 'metric') vals = draw(base, other);
      else if (onTime) { var pm = groupBy(rBefore, T, grain), pk = Array.from(pm.keys()).sort(); vals = axis.map(function (a: any, n: any) { return value(pm.get(pk[n]) || []); }); out.beforeKeys = pk; }
      else { var bm = map(rBefore); vals = axis.map(function (a: any) { return value(bm.get(a) || []); }); }
      out.series.push({ name: kind === 'previous_year' && onTime ? W('Year before') : text.before, before: true, metric: out.metric, values: vals });
      out.yearBefore = kind === 'previous_year' && onTime ? axis.map(function (a: any) { return yearBefore(a, grain); }) : null;
    }
    out.axis = axis; out.onTime = onTime; out.totals = b.chart === 'stacked' ? axis.map(function (a: any) { return value(base.get(a) || []); }) : null;
    out.empty = !out.series.some(function (s: any) { return s.values.some(function (v: any) { return v !== null; }); });
    if (onTime && axis.length) text.now = F.span(axis[0], axis[axis.length - 1], grain);
    var u = onTime && untilOf(all, X.period), end = axis[axis.length - 1];
    if (u && end && end < u && Q.shiftLevel(end, grain, 1) > u && grain !== 'day') { out.partial = axis.length - 1; notes.push(F.date(end, grain) + ' ' + W('is not complete')); }
    out.sub = [text.now, kind && !(kind === 'previous_year' && onTime) ? W('vs') + ' ' + text.before : '']; return out;
  }

  /* one value per item: bar, hbar, rank, donut, bullet, funnel, waterfall */
  var groups = groupBy(kind === 'query' || kind === 'metric' ? rShow : same ? rNow : rShow, by[0], onTime ? grain : ''), was = kind && kind !== 'metric' ? groupBy(rBefore, by[0]) : null;
  var item = function (g: any) { return Object.assign({ k: g.k, other: g.other }, pair(g.rows, kind === 'metric' ? g.rows : (was && was.get(g.k)) || [])); };
  var items = Array.from(groups).map(function (g) { return item({ k: g[0], rows: g[1] }); });
  var count = items.length, max = b.top || { donut: 6, rank: 5, hbar: 12, bar: 12, bullet: 12, funnel: 10, waterfall: 12 }[b.chart as 'donut'];
  if (b.sort === 'label') items.sort(function (x, y) { return byText(x.k, y.k); });
  else if (b.sort !== 'data') items.sort(byValue);
  if (b.sort === 'asc') items.reverse();
  if (count > max) {
    if (b.chart === 'rank' || b.chart === 'bullet' || b.chart === 'funnel') { items = items.slice(0, max); notes.unshift(F.topOf(max, count)); }
    else {
      var f = fold(groups, max, items.map(function (x) { return x.k; }), W('Other')), rest = f[f.length - 1], o = item(rest);
      if (was) { var names = f.map(function (x: any) { return x.k; }), rb: any[] = []; was.forEach(function (r, k2) { if (names.indexOf(k2) < 0 || k2 === rest.k) rb = rb.concat(r); }); o.b = value(rb); }
      items = items.slice(0, max - 1).concat(o);
    }
  }
  if (own && b.chart !== 'rank' && !onTime) items.sort(function (x, y) { return (x.other ? 1 : 0) - (y.other ? 1 : 0) || own!(x.k, y.k); });
  out.items = items; out.dates = onTime ? grain : '';
  var shown = same ? rNow : rShow; out.total = value(shown); out.totalBefore = kind ? value(kind === 'metric' ? shown : rBefore, kind === 'metric' ? other : undefined) : null;
  if (b.chart === 'donut') {
    var p2 = X.palette(by[0]), c2 = colours(items.filter(function (x) { return !x.other; }).map(function (x) { return x.k; }), p2, look(by[0]).colors), n2 = 0;
    items.forEach(function (x: any) { x.colour = x.other ? 0 : c2[n2++]; });
  }
  out.empty = !items.some(function (x) { return x.v !== null; });
  out.sub = [text.now, kind ? W('vs') + ' ' + text.before : '']; return out;
}

/** What a table is sorted by before somebody clicks: the first column when its values have an order of their own. */
function sortOf(b: any, look: any) {
  var c = L.own(look, b.by[0]), own = !b.sort && !b.top && c && L.isList(c.order);
  return own || b.sort === 'label' ? { c: 0, dir: 1 } : { c: b.by.length, dir: -1 };
}

/* ── numbers and dates as text, one way for every chart ────────────────── */
function formats(o: any) {
  o = o || {};
  var locale = o.locale || 'en-US', words = o.words || {}, sign = ['', ''];
  if (o.currency) {
    var t = new Intl.NumberFormat(locale, { style: 'currency', currency: o.currency, currencyDisplay: 'narrowSymbol', maximumFractionDigits: 0 }).format(1);
    sign = [t.slice(0, t.indexOf('1')), t.slice(t.indexOf('1') + 1)];
  }
  var fixed = function (v: number, d: number, min?: number) { return v.toLocaleString(locale, { minimumFractionDigits: min === undefined ? d : min, maximumFractionDigits: d }); };
  var UNITS: [number, string][] = [[1e12, 'T'], [1e9, 'B'], [1e6, 'M'], [1e3, 'K']];
  function compact(a: number, sig: number, tick: boolean) {
    for (var i = 0; i < UNITS.length; i++) if (a >= UNITS[i][0] * 0.9995) { var x = a / UNITS[i][0], d = Math.max(0, sig - Math.ceil(Math.log10(x + 1e-9) || 1)); return fixed(x, Math.min(3, d), tick ? 0 : undefined) + word(UNITS[i][1]); }
    return null;
  }
  var part = function (v: any, fmt: any, body: string) { return (v < 0 ? '−' : '') + (fmt === 'money' ? sign[0] + body + sign[1] : body); };
  /** One formatter for the numbers that stand together (a column, an axis, a row of bars): the same decimals for all, and
   *  as many as it takes that different values do not read the same. mode: 'short' (charts, cards) | 'full' (tooltips, tables). */
  function numbers(metric: any, values: any, mode: any) {
    var fmt = (metric && metric.format) || 'number', took = L.isDuration(fmt), vs = (values || []).filter(function (v: any) { return num(v) !== null; }).slice(0, 300), n = 0;
    var top = Math.max.apply(null, [0].concat(vs.map(Math.abs))), whole = vs.every(function (v: any) { return Number.isInteger(v); });
    var one = function (v: any) {
      if (num(v) === null) return '—';
      var a = Math.abs(v);
      if (took) return part(v, fmt, mode === 'tick' ? L.tick(a, fmt, values) : L.duration(a, fmt));
      if (fmt === 'pct') return part(v, fmt, fixed(a * 100, 1 + n) + '%');
      if (mode !== 'full' && top >= 1000) { var c = compact(a, 3 + n, mode === 'tick'); return part(v, fmt, c || fixed(a, whole || top >= 1e4 ? 0 : Math.min(2, 1 + n), mode === 'tick' ? 0 : undefined)); }
      return part(v, fmt, fixed(a, top >= 1000 || whole ? 0 : Math.min(4, (fmt === 'money' || top < 10 ? 2 : 1) + n), mode === 'tick' ? 0 : undefined));
    };
    var sorted = vs.slice().sort(function (a: any, b: any) { return a - b; });
    var apart = fmt === 'pct' && top < 0.01 ? 0.001 : 0.005;          // three significant digits; under 1% that is 0.267%
    var clash = function () { return sorted.some(function (v: any, i: any) { return i > 0 && v - sorted[i - 1] > apart * Math.max(Math.abs(v), Math.abs(sorted[i - 1])) && one(v) === one(sorted[i - 1]); }); };
    if (vs.length === 1 && fmt === 'pct' && top && top < 0.01) n = 1;
    while (!took && n < 3 && clash()) n++;
    return one;
  }
  /** ▲ 6.2% · ▼ 0.4 pt — a rate moves in points, an amount in percent. good: is the move good news? (null: neither) */
  function change(metric: any, v: any, b: any) {
    if (num(v) === null || num(b) === null) return null;
    var rate = metric && metric.format === 'pct', d = rate ? (v - b) * 100 : b === 0 ? null : (v - b) / Math.abs(b) * 100;
    if (d === null) return null;
    var a = Math.abs(d), dec = a === 0 || a >= 0.1 ? 1 : a >= 0.01 ? 2 : 3, up = d > 0, good = metric && metric.good, flat = a < 0.0005;
    return { d: d, arrow: flat ? '■' : up ? '▲' : '▼', text: (a >= 1000 ? '>999' : fixed(flat ? 0 : a, dec)) + (rate ? ' pt' : '%'), good: flat || !good ? null : (good === 'up') === up };
  }
  var english = /^en\b/.test(locale), viet = /^vi\b/.test(locale), day = function (k: any, opt: any) {
    if (viet) return (opt.day ? +k.slice(8) + '/' : 'T') + +k.slice(5, 7) + (opt.year ? '/' + k.slice(0, 4) : '');
    if (english) return [opt.day && +k.slice(8), Q.MON[+k.slice(5, 7) - 1], opt.year && k.slice(0, 4)].filter(Boolean).join(' ');
    return new Date(ms(k)).toLocaleDateString(locale, Object.assign({ timeZone: 'UTC' }, opt));
  };
  var quarter = function (k: any) { return 'Q' + (Math.floor((+k.slice(5, 7) - 1) / 3) + 1); };
  /** «Dec 2026», «12 Dec 2026», «Q4 2026» — never «1 Dec» for a month. */
  function date(k: any, grain: string) {
    if (!k || !/^\d{4}-\d{2}-\d{2}/.test(k)) return k || '';
    if (grain === 'year') return k.slice(0, 4);
    if (grain === 'quarter') return quarter(k) + ' ' + k.slice(0, 4);
    if (grain === 'month') return day(k, { month: 'short', year: 'numeric' });
    return (grain === 'week' ? word('Week of') + ' ' : '') + day(k, { day: 'numeric', month: 'short', year: 'numeric' });
  }
  /** The short form under an axis; the year stands once, on a line of its own. */
  function tick(k: any, grain: any) {
    if (grain === 'year') return [k.slice(0, 4), ''];
    if (grain === 'quarter') return [quarter(k), k.slice(0, 4)];
    return grain === 'month' ? [day(k, { month: 'short' }), k.slice(0, 4)] : [day(k, { day: 'numeric', month: 'short' }), k.slice(0, 4)];
  }
  function span(a: string, b: any, grain: string) { return !a ? '' : a === b ? date(a, grain) : date(a, grain).replace(grain !== 'year' && a.slice(0, 4) === b.slice(0, 4) ? new RegExp('[\\s/]*' + a.slice(0, 4) + '$') : /$^/, '') + ' – ' + date(b, grain).replace(new RegExp('^' + word('Week of') + ' '), ''); }
  /** A range read by Dixi: `to` is not included; a whole month or year reads as such. */
  function range(from: any, to: any) {
    if (!to) return '';
    var mid = String(to).slice(11, 16) && String(to).slice(11, 16) !== '00:00', end = mid ? String(to).slice(0, 10) : iso(ms(String(to).slice(0, 10)) - DAY);
    if (!from) return date(end, 'day');
    var a = String(from).slice(0, 10);
    if (!mid && a.slice(8) === '01' && String(to).slice(8, 10) === '01') { var last = Q.levelOf(end, 'month'); return a.slice(5) === '01-01' && String(to).slice(5, 10) === '01-01' ? span(a.slice(0, 4) + '-01-01', last.slice(0, 4) + '-01-01', 'year') : span(a, last, 'month'); }
    return span(a, end, 'day');
  }
  function word(s: number | string) { return Object.prototype.hasOwnProperty.call(words, s) ? String(words[s]) : s; }
  return { numbers: numbers, change: change, date: date, tick: tick, span: span, range: range, word: word, topOf: function (n: any, of: any) { return word('top') + ' ' + n + ' ' + word('of') + ' ' + of; } };
}

/** From, to and the round values between them. cut: the axis does not start at zero (lines whose values sit close together). */
function axis(values: any, count: any, line: any, metric: any) {
  var v = values.filter(function (x: any) { return num(x) !== null; });
  if (!v.length) return { from: 0, to: 1, ticks: [0, 1], cut: false };
  var lo = Math.min.apply(null, v), hi = Math.max.apply(null, v), cut = !!line && lo > 0 && hi - lo < hi / 2 && v.length > 1;
  if (cut) { var pad = (hi - lo || hi) * 0.15; lo = Math.max(0, lo - pad); hi += pad; } else { lo = Math.min(0, lo); hi = Math.max(0, hi); }
  if (hi === lo) hi = lo + 1;
  var raw = (hi - lo) / Math.max(1, count), p = Math.pow(10, Math.floor(Math.log10(raw))), step = [1, 2, 2.5, 5, 10].map(function (x) { return x * p; }).filter(function (x) { return x >= raw * 0.999; })[0];
  if (metric && L.isDuration(metric.format)) step = L.stepOf(raw, metric.format);
  var a = Math.floor(lo / step + 1e-9) * step, b = Math.ceil(hi / step - 1e-9) * step, t: any[] = [];
  for (var x = a; x <= b + step / 2; x += step) t.push(+x.toPrecision(12));
  return { from: a, to: t[t.length - 1], ticks: t, cut: cut && a > 0 };
}

export = { build: build, formats: formats, axis: axis, palette: palette, sortOf: sortOf, grainOf: grainOf, isDate: isDate, yearBefore: yearBefore, groupBy: groupBy, COLOURS: COLOURS };
