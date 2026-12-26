/* query/ask.ts — «Ask» without a hidden model: a question in plain words → pills on the shelves of Explore, which the
 * person sees, corrects and runs (the Explore design notes «v4» §5, step A4).
 *
 *   parse(text, F, opts) → { state, said: [what was understood], unknown: [words not understood], ok }
 *     F = field registry (viz/view.js fields()); opts = { dateField: column, values: { column: [values] } }
 *   place(F, picks)      → an Explore state from chosen fields (the same placement rules as double-click / Show Me)
 *   fromSpec(F, spec)    → an Explore state from a compiler spec (links for answers given through MCP)
 *
 * Deterministic on purpose: it only maps words to the model's own field names, labels, values and a fixed vocabulary
 * (sum / average / count / distinct, by month / quarter / year, last 12 months, top 5…). Nothing leaves Dixi, no key is
 * needed, and the same words always give the same view. Free-form questions go through the person's own AI over MCP
 * (list_models → query_view), which ends in the same spec.
 * Browser: window.DixiAsk (needs window.DixiQuery). Node: require('./query/ask.js'). */
import type { Calc, Field, Fields, Filter, Pill, ViewState } from '../types/view.js';
import type { Dict } from '../types/core.js';
/** Fields chosen for a view, before they have a place on it. */
interface Picks { dims: { f: string; level?: string }[]; measures: { f: string; agg?: string; cmp?: any; over?: any; dimCount?: boolean }[]; filters: Pill[]; chart?: string; locals?: Calc[] }
import Q = require('./engine.js');
import CO = require('./cohort.js');

var seq = 0;
function pid() { return 'a' + Date.now().toString(36) + (++seq); }
function blank(): ViewState { return { sh: { cols: [], rows: [], filters: [], color: [], size: [], label: [], tooltip: [], detail: [] }, mark: 'auto', labels: false, fit: 'width', totals: false, an: [], locals: [] }; }

/** picks = { dims: [{ f, level? }], measures: [{ f, agg? }], filters: [pill], chart?: 'line'|'bar'|'pie'|'table'|'kpi'|'waterfall'|'steps' } */
function place(F: Fields, picks: Dict): ViewState {
  var S = blank(), sh = S.sh;
  var D = (picks.dims || []).map(function (d: { f: string; level?: string }) { var p: Pill = { id: pid(), f: d.f }; if (F[d.f] && F[d.f].type === 'date') p.level = d.level || 'month'; return p; });
  var M = (picks.measures || []).map(function (m: Picks['measures'][0]) { var p: Pill = { id: pid(), f: m.f }; if (F[m.f] && F[m.f].col) p.agg = m.agg || F[m.f].agg || 'sum'; if (m.cmp) p.cmp = m.cmp; else if (m.over) p.over = m.over; return p; });
  sh.filters = (picks.filters || []).slice();
  var dt = D.filter(function (p: any) { return F[p.f].type === 'date'; })[0], nd = D.filter(function (p: any) { return p !== dt; });
  var chart = picks.chart || '';
  if (chart === 'steps' && !D.length && M.length > 1) { sh.rows = M; S.mark = 'steps'; return S; }
  if (chart === 'cohort' && dt && nd.length) { sh.rows = [dt]; sh.detail = [nd[0]]; sh.color = M.slice(0, 1); S.mark = 'cohort'; return S; }
  if (!D.length) { sh.label = M; S.mark = 'auto'; return S; }
  if (!M.length) { sh.rows = D; S.mark = 'text'; return S; }
  if (chart === 'table') { sh.rows = D; sh.label = M; S.mark = 'text'; return S; }
  if (chart === 'pie') { sh.color = [nd[0] || D[0]]; sh.size = [M[0]]; S.mark = 'pie'; return S; }
  if (chart === 'waterfall') { sh.cols = [dt || nd[0]]; sh.rows = [M[0]]; if (!dt && !(F[nd[0].f] || {}).ordered) sh.cols[0].sort = 'md'; S.mark = 'waterfall'; return S; }
  if (chart === 'steps' && nd.length) { sh.rows = [nd[0]]; sh.cols = [M[0]]; S.mark = 'steps'; return S; }
  if (dt && chart !== 'bar') { sh.cols = [dt]; sh.rows = M; if (nd[0]) sh.color = [nd[0]]; sh.detail = nd.slice(1); S.mark = 'auto'; return S; }
  if (dt) { sh.cols = [dt]; sh.rows = M; if (nd[0]) sh.color = [nd[0]]; sh.detail = nd.slice(1); S.mark = 'bar'; return S; }
  sh.rows = [nd[0]]; sh.cols = M; if (nd[1]) sh.color = [nd[1]]; sh.detail = nd.slice(2);
  if (M.length === 1 && !nd[1] && !(F[nd[0].f] || {}).ordered) sh.rows[0].sort = 'md';
  S.mark = chart === 'bar' ? 'bar' : 'auto';
  return S;
}

/* ── the vocabulary ───────────────────────────────────────────────────────────────────────────── */
/** «90th percentile of», «p95», «percentile 90 of» → p90, p95. */
var PCT = /\b(?:p(\d{1,2}(?:\.\d)?)|(\d{1,2}(?:\.\d)?)(?:st|nd|rd|th)? percentile|percentile (\d{1,2}(?:\.\d)?))\s+(?:of\s+)?$/;
var AGG_WORDS: [RegExp, string][] = [[/\bmedian\s+(of\s+)?$/, 'median'], [/\b(standard deviation|std dev|stdev|stddev)\s+(of\s+)?$/, 'stdev'], [/\b(average|avg|mean)\s+(of\s+)?$/, 'avg'], [/\b(total|sum)\s+(of\s+)?$/, 'sum'], [/\b(max|maximum|highest|largest|biggest)\s+(of\s+)?$/, 'max'],
  [/\b(min|minimum|lowest|smallest)\s+(of\s+)?$/, 'min'], [/\b(distinct|unique)\s+$/, 'countd'], [/\b(number of|count of|count|how many)\s+(distinct\s+|unique\s+)?$/, 'count']];
var LEVEL_WORDS: [RegExp, string][] = [[/\b(by weekday|per weekday|weekdays|day of (the )?week|days of (the )?week)\b/, 'weekday'], [/\b(month of (the )?year|months of (the )?year|seasonality)\b/, 'moy'], [/\b(hourly|per hour|by hour|each hour|hours|hour of (the )?day)\b/, 'hour'],
  [/\b(weekly|per week|by week|each week|week by week)\b/, 'week'], [/\b(daily|per day|by day|each day|days)\b/, 'day'], [/\b(monthly|per month|by month|each month|months|month by month)\b/, 'month'],
  [/\b(quarterly|per quarter|by quarter|each quarter|quarters)\b/, 'quarter'], [/\b(yearly|annual|annually|per year|by year|each year|years)\b/, 'year']];
var ROWS_WORDS = /\b(how many|number of|count of|count)\s+(rows|records|orders|transactions|lines|entries)\b|\b(rows|records)\b/;
var STOP = ('a an and are as at be by compare compared show me give what which who is was were how much many of on per for each the to in into with vs versus ' +
  'over time trend chart graph plot table pie bar bars column columns line lines top bottom last past this year years month months day days quarter ' +
  'quarters week weeks ytd mtd to date total sum average avg mean max min count number distinct unique from between all our my by monthly yearly ' +
  'daily quarterly annual breakdown share split where whose than more less highest lowest biggest largest smallest rows records orders').split(' ');

function norm(s: any) { return String(s || '').toLowerCase().replace(/[“”"'’]/g, ' ').replace(/[^\p{L}\p{N}%._\- ]+/gu, ' ').replace(/\s+/g, ' ').trim(); }
function esc(s: string) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

function relOf(t: string) {
  var m;
  if ((m = /\b(last|past|previous)\s+(\d+)\s+days?\b/.exec(t))) return { rel: +m[2] <= 7 ? 'l7d' : 'l30d', hit: m[0] };
  if ((m = /\b(last|past|previous)\s+(\d+)\s+months?\b/.exec(t))) return { rel: +m[2] <= 3 ? 'l3' : +m[2] <= 6 ? 'l6' : 'l12', hit: m[0] };
  if ((m = /\b(last|past|previous)\s+(week|7 days)\b/.exec(t))) return { rel: 'l7d', hit: m[0] };
  if ((m = /\b(last|past|previous)\s+(quarter|3 months)\b/.exec(t))) return { rel: 'l3', hit: m[0] };
  if ((m = /\b(last|past|previous)\s+(12 months|year)\b/.exec(t))) return { rel: m[2] === 'year' ? 'ly' : 'l12', hit: m[0] };
  if ((m = /\b(this year|ytd|year to date|so far this year)\b/.exec(t))) return { rel: 'ty', hit: m[0] };
  if ((m = /\b(this month|mtd|month to date)\b/.exec(t))) return { rel: 'mtd', hit: m[0] };
  return null;
}

/** text → view. */
function parse(text: string, F: Fields, opts?: Dict) {
  opts = opts || {};
  var t = ' ' + norm(text) + ' ', said = [], used = [];
  // The page passes how to mark names of the data (own) and words to translate (part), see viz/viz.js. Elsewhere: as is.
  var own = opts.own || String, part = opts.part || String, nm = function (f: Field) { return f.key === '#rows' ? (f.of ? own(f.of) + ' · ' : '') + part('Number of rows') : own(f.label); };
  var take = function (re: RegExp) { var m = re.exec(t); if (!m) return null; used.push(m[0]); t = t.slice(0, m.index) + ' '.repeat(m[0].length) + t.slice(m.index + m[0].length); return m; };
  // Names people may say for each field: its label, its column name with spaces, a simple plural.
  var names: any[] = [];
  Object.keys(F).forEach(function (k) {
    var f = F[k]; if (f.proposed) return;
    var ns = [f.label]; if (f.col) ns.push(String(f.col).replace(/[_\-.]+/g, ' '));
    ns.forEach(function (n) { n = norm(n); if (!n || n.length < 2) return; names.push({ k: k, n: n }); if (!/s$/.test(n)) names.push({ k: k, n: n + 's' }); });
  });
  names.sort(function (a, b) { return b.n.length - a.n.length; });
  var picks: Picks = { dims: [], measures: [], filters: [] }, chart = '';
  var hasDim = function (k: string) { return picks.dims.some(function (d) { return d.f === k; }); };

  // «vs last year», «compared with the previous month»: before the dates, which would read «last year» as a filter.
  var cmp: any = null, lvl2 = '', vs = '(?:vs\\.?|versus|against|compared (?:to|with)|than|to)\\s+(?:the\\s+)?';
  if (take(new RegExp('\\b' + vs + '(?:(?:same (?:period|month|time|week|quarter)s?\\s+(?:of\\s+)?)?(?:last|previous|prior) year|year before)\\b')) || take(/\b(year[ -]over[ -]year|yoy)\b/)) cmp = 'ly';
  else { var pv = take(new RegExp('\\b' + vs + '(?:last|previous|prior) (period|month|week|quarter|day)\\b')) || take(/\b(month|week|quarter)[ -]over[ -](?:month|week|quarter)\b/); if (pv) { cmp = 'pp'; lvl2 = pv[1] === 'period' ? '' : pv[1]; } }
  // Relative dates first (they hold words like «months» that must not read as a level).
  var rel = relOf(t);
  if (rel) take(new RegExp(esc(rel.hit)));
  // Top / bottom N
  var top = take(/\b(top|bottom)\s+(\d{1,4})\b/);
  // Chart words
  if (take(/\b(waterfall chart|waterfall)\b/)) chart = 'waterfall';
  else if (take(/\b(conversion funnel|funnel chart|funnel)\b(?! plot)/)) chart = 'steps';
  else if (take(/\b(line chart|line|trend|over time)\b/)) chart = 'line';
  else if (take(/\b(pie chart|pie|donut|share of|breakdown)\b/)) chart = 'pie';
  else if (take(/\b(bar chart|bars?|columns? chart)\b/)) chart = 'bar';
  else if (take(/\b(table|crosstab)\b/)) chart = 'table';
  // «customer retention by month»: a date and who, unless the model has a field of that name.
  else if (!names.some(function (x) { return /\b(retention|cohorts?)\b/.test(x.n); }) && take(/\b(retention|cohorts?)( (analysis|table|curves?))?\b/)) chart = 'cohort';
  // «number of rows / orders» when the model has no such field
  var rowsHit = names.some(function (x) { return /^(orders?|transactions?)$/.test(x.n); }) ? null : take(ROWS_WORDS);
  if (rowsHit) { picks.measures.push({ f: '#rows' }); said.push('Number of rows'); }
  // Values of dimensions («in West», «for Online», «In store»): whole words, only values the model really has; read
  // before field names so a value that contains a field's name («In store» vs Store) wins, unless it IS a field name.
  Object.keys(opts.values || {}).forEach(function (col) {
    var k = 'c:' + col; if (!F[k]) return;
    var hits: any[] = [];
    (opts.values[col] || []).slice().sort(function (a: any, b: any) { return String(b).length - String(a).length; }).forEach(function (v: any) {
      var n = norm(v); if (!n || n.length < 2 || names.some(function (x) { return x.n === n; })) return;
      var re = new RegExp('(^|\\s)' + esc(n) + '(?=\\s|$)');
      if (re.test(t)) { hits.push(v); t = t.replace(re, function (all) { return ' '.repeat(all.length); }); }
    });
    if (hits.length) {
      picks.filters.push({ id: pid(), f: k, vals: hits });
      said.push(own(F[k].label + ' = ' + hits.join(', ')));
    }
  });
  // Fields, longest names first; an aggregation word just before a field applies to it.
  var level = '';
  LEVEL_WORDS.some(function (w) { var m = w[0].exec(t); if (m) { level = w[1]; take(w[0]); return true; } return false; });
  names.forEach(function (x) {
    var re = new RegExp('(^|\\s)' + esc(x.n) + '(?=\\s|$)'), m;
    while ((m = re.exec(t))) {
      var before = t.slice(0, m.index + m[1].length), agg = '';
      var pc = PCT.exec(before), pf = pc ? 'p' + Number(pc[1] || pc[2] || pc[3]) : ''; if (pc && Q.isFn(pf)) { agg = pf === 'p50' ? 'median' : pf; t = t.slice(0, pc.index) + ' '.repeat(pc[0].length) + t.slice(pc.index + pc[0].length); }
      else AGG_WORDS.some(function (w) { var a = w[0].exec(before); if (a) { agg = w[1]; t = t.slice(0, a.index) + ' '.repeat(a[0].length) + t.slice(a.index + a[0].length); return true; } return false; });
      t = t.slice(0, m.index) + ' '.repeat(m[0].length) + t.slice(m.index + m[0].length);
      var f = F[x.k];
      if (f.role === 'm') {
        var a = f.col ? agg : '';
        if (!picks.measures.some(function (p) { return p.f === x.k && (p.agg || '') === a; })) picks.measures.push({ f: x.k, agg: a || undefined });
      } else if (agg === 'count' || agg === 'countd') {
        picks.measures.push({ f: x.k, agg: 'countd', dimCount: true });
      } else if (!hasDim(x.k)) picks.dims.push({ f: x.k, level: f.type === 'date' ? (level || 'month') : undefined });
    }
  });
  if (!level && lvl2) level = lvl2;
  // A level or a line with no date field named → the model's date field.
  var dateKey = opts.dateField && F['c:' + opts.dateField] ? 'c:' + opts.dateField : Object.keys(F).filter(function (k) { return F[k].type === 'date' && F[k].role === 'd'; })[0];
  if (chart === 'cohort') {
    var ids = picks.dims.filter(function (d) { return F[d.f].type !== 'date'; }), say = ids.length ? CO.who(Object.fromEntries(ids.map(function (d) { return [d.f, F[d.f]]; }))) || ids[0].f : CO.who(F);
    if (say && dateKey) picks.dims = picks.dims.filter(function (d) { return F[d.f].type === 'date'; }).slice(0, 1).concat({ f: say }); else chart = '';
  }
  if ((level || chart === 'line' || chart === 'cohort') && dateKey && !picks.dims.some(function (d) { return F[d.f].type === 'date'; })) picks.dims.unshift({ f: dateKey, level: level || 'month' });
  if (level) picks.dims.forEach(function (d) { if (F[d.f].type === 'date') d.level = level; });
  // A counted dimension («number of stores») is a local calculated field COUNTD([Store]) — exact, and visible as a
  // formula the person can open; never «number of rows», which would mean something else.
  picks.locals = [];
  picks.measures = picks.measures.map(function (m) {
    if (!m.dimCount) return m;
    var name = 'Distinct ' + F[m.f].label;
    if (!picks.locals!.some(function (l: any) { return l.name === name; })) picks.locals!.push({ name: name, expr: 'COUNTD([' + F[m.f].label + '])', format: 'number' });
    return { f: 'l:' + name };
  });
  var FF = Object.assign({}, F);
  picks.locals.forEach(function (l: any) { FF['l:' + l.name] = { key: 'l:' + l.name, label: l.name, role: 'm', expr: l.expr, fmt: 'number', type: 'number', local: true }; });
  F = FF;
  if (!picks.measures.length && picks.dims.length && chart !== 'cohort') picks.measures.push({ f: '#rows' });
  // Top N on the first non-date dimension, by the first measure.
  if (top) {
    var td = picks.dims.filter(function (d) { return F[d.f].type !== 'date'; })[0];
    if (td) {
      var by = picks.measures[0] ? picks.measures[0].f : '#rows';
      picks.filters.push({ id: pid(), f: td.f, top: { n: Math.min(1000, +top[2]), dir: top[1] === 'bottom' ? 'bottom' : 'top', by: by } });
      said.push((top[1] === 'bottom' ? 'Bottom ' : 'Top ') + own(top[2] + ' ' + F[td.f].label) + ' by ' + nm(F[by]));
    }
  }
  if (rel && dateKey) {
    picks.filters.push({ id: pid(), f: dateKey, rel: rel.rel });
    said.push(own(F[dateKey].label) + ': ' + part(Q.RELATIVE[rel.rel]));
  }
  if (cmp && picks.measures.length) {
    var hasDate = picks.dims.some(function (d) { return F[d.f].type === 'date'; }) || picks.filters.some(function (p) { return F[p.f] && F[p.f].type === 'date'; });
    // Compare what? «vs last year» means this year so far, everything else this month. It is said and shown.
    if (!hasDate && dateKey) { var span = cmp === 'ly' ? 'ty' : 'mtd'; picks.filters.push({ id: pid(), f: dateKey, rel: span }); said.push(own(F[dateKey].label) + ': ' + part(Q.RELATIVE[span])); }
    picks.measures = picks.measures.concat(picks.measures.slice(0, 2).map(function (m) { return Object.assign({}, m, { cmp: { to: cmp, show: 'pct' } }); }));
    said.push(cmp === 'ly' ? '% vs last year' : '% vs previous period');
  }
  picks.chart = chart;
  var ok = picks.measures.length > 0 || picks.dims.length > 0;
  var S = place(F, picks);
  S.locals = picks.locals;
  var desc = picks.measures.map(function (m) { var f = F[m.f]; return f.col ? own((m.agg || f.agg || 'sum').toUpperCase() + '(' + f.label + ')') : nm(f); }).filter(function (x, i, all) { return all.indexOf(x) === i; }).join(', ');
  if (picks.dims.length) desc = part(desc) + ' by ' + part(picks.dims.map(function (d) { var f = F[d.f]; return f.type === 'date' ? part(part(d.level || 'month') + ' of ' + own(f.label)) : own(f.label); }).join(', '));
  if (ok) said.unshift(desc);
  if (chart) said.push({ line: 'Line', pie: 'Pie', bar: 'Bars', table: 'Table', waterfall: 'Waterfall', steps: 'Conversion funnel', cohort: 'Cohort retention' }[chart]);
  var unknown = t.split(' ').filter(function (w) { return w && w.length > 2 && STOP.indexOf(w) < 0 && !/^\d+$/.test(w); }), whoWords = chart === 'cohort' ? ' ' + norm(F[picks.dims[picks.dims.length - 1].f].label) + ' ' : '';
  unknown = unknown.filter(function (w) { return whoWords.indexOf(' ' + w.replace(/s$/, '')) < 0; });       // «customer retention»: the customer is Customer ID
  return { state: S, said: said, unknown: unknown, ok: ok, picks: picks };
}

/** A compiler spec (field names or labels) → an Explore state, for «open this answer in Explore» links. */
function fromSpec(F: Fields, spec: Dict) {
  var byName: Dict = {};
  Object.keys(F).forEach(function (k) { var f = F[k]; if (f.col) byName[String(f.col).toLowerCase()] = k; byName[String(f.label).toLowerCase()] = k; });
  var key = function (n: any) { var k = byName[String(n || '').toLowerCase()]; if (!k) throw new Error('No field "' + String(n).slice(0, 60) + '" in this model.'); return k; };
  var mkey = function (m: any) {
    if (!m) return { f: '#rows' };
    if (m.calc !== undefined) return { f: key(m.calc), cmp: m.cmp, over: m.over };
    if (m.expr !== undefined) throw new Error('Formulas cannot be opened in Explore from a link; use an approved calculated field.');
    if ((m.fn || 'sum') === 'count' && !m.col) return { f: '#rows', cmp: m.cmp, over: m.over };
    return { f: key(m.col), agg: m.fn || undefined, cmp: m.cmp, over: m.over };
  };
  var picks: Picks = { dims: (spec.dims || []).map(function (d: any) { return { f: key(d.col), level: d.level }; }), measures: (spec.measures || []).map(mkey), filters: [] };
  (spec.filters || []).forEach(function (f: Filter) {
    var k = key(f.col), p: Pill = { id: pid(), f: k };
    if (f.level) p.level = f.level;
    if (f.op === 'rel') p.rel = f.rel;
    else if (f.op === 'in' || f.op === 'notin') { p.vals = f.values || []; if (f.op === 'notin') p.mode = 'out'; }
    else if (f.op === 'contains') p.contains = f.value;
    else if (f.op === 'top') { var b = mkey(f.by); p.top = { n: f.n || 10, dir: f.dir === 'bottom' ? 'bottom' : 'top', by: b.f }; }
    else return;
    picks.filters.push(p);
  });
  (spec.having || []).forEach(function (h: any) { var m = picks.measures[Number(h.m)]; if (m) picks.filters.push({ id: pid(), f: m.f, agg: m.agg, min: h.min, max: h.max }); });
  return place(F, picks);
}

export = { parse, place, fromSpec, norm };
