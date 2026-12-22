/* query/engine.js — the part of Dixi's query compiler that is the SAME in the browser and on the server.
 *
 *   • The formula language of calculated fields: parse once, then either translate to SQL (query/sql.js, per dialect)
 *     or evaluate in JavaScript. One parser, so a formula that is valid in Explore is valid at the source.
 *   • Date levels (year / quarter / month / day) as plain strings, the way both targets return them.
 *   • A small engine that runs a view spec on rows already in memory (a report's embedded data, tests), giving the
 *     same groups and numbers the SQL target gives at the source.
 *   • Quick table calculations (running total, percent of total, difference, rank) — always computed AFTER
 *     aggregation, here, so they are identical whatever the source.
 *
 * No dependencies; works as a browser script (window.DixiQuery) and as a Node module (require).
 * Design: the Explore design notes, «v4», §2–§4. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.DixiQuery = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var AGG = ['SUM', 'AVG', 'MIN', 'MAX', 'COUNT', 'COUNTD'];
  var SCALAR = ['ABS', 'ROUND'];
  var LEVELS = ['year', 'quarter', 'month', 'day'];
  var MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  /* ── formula language ─────────────────────────────────────────────────────────────────────────────
   * expr   := term (('+' | '-') term)*
   * term   := factor (('*' | '/') factor)*
   * factor := number | '-' factor | '(' expr ')' | AGG '(' [Field] ')' | ABS '(' expr ')' | ROUND '(' expr [',' int] ')'
   *         | [Calculated field]
   * resolve(name) → { kind: 'col', name, type } | { kind: 'calc', name, ast } | null. A plain column must sit inside an
   * aggregation: a formula always yields one number per group, which is what makes it safe to push to any source. */
  function parse(src, resolve) {
    src = String(src == null ? '' : src);
    if (src.length > 2000) throw new Error('The formula exceeds the limit of 2,000 characters.');
    var toks = [], i = 0, m, re = /\s*(\d+(?:\.\d+)?|\[[^\]]{1,120}\]|[A-Za-z_]+|[()+\-*\/,])/y;
    while (i < src.length) {
      if (/\s/.test(src[i])) { i++; continue; }
      re.lastIndex = i; m = re.exec(src);
      if (!m) throw new Error('Unexpected "' + src.slice(i, i + 10) + '".');
      toks.push(m[1]); i = re.lastIndex;
    }
    if (!toks.length) throw new Error('Enter a formula, e.g. SUM([Gross profit]) / SUM([Net sales]).');
    if (toks.length > 400) throw new Error('The formula is too long.');
    var k = 0, depth = 0;
    function peek() { return toks[k]; }
    function next() { return toks[k++]; }
    function want(t, what) { if (next() !== t) throw new Error('Missing "' + t + '"' + (what ? ' ' + what : '') + '.'); }
    function field(tok, fn) {
      if (!tok || tok[0] !== '[') throw new Error(fn + ' requires a [Field].');
      var name = tok.slice(1, -1), f = resolve(name);
      if (!f) throw new Error('No field ' + tok + '.');
      return f;
    }
    function expr() { var a = term(); while (peek() === '+' || peek() === '-') { var op = next(); a = { t: 'op', op: op, a: a, b: term() }; } return a; }
    function term() { var a = fac(); while (peek() === '*' || peek() === '/') { var op = next(); a = { t: 'op', op: op, a: a, b: fac() }; } return a; }
    function fac() {
      if (++depth > 60) throw new Error('The formula has too many nested levels.');
      try {
        var tk = next();
        if (tk == null) throw new Error('The formula is incomplete.');
        if (/^\d/.test(tk)) return { t: 'num', v: Number(tk) };
        if (tk === '-') return { t: 'neg', a: fac() };
        if (tk === '(') { var e = expr(); want(')'); return e; }
        if (tk[0] === '[') {
          var f = resolve(tk.slice(1, -1));
          if (!f) throw new Error('No field ' + tk + '.');
          if (f.kind === 'calc') return { t: 'calc', name: f.name, ast: f.ast };
          throw new Error('Wrap ' + tk + ' in an aggregation, e.g. SUM(' + tk + ').');
        }
        var fn = tk.toUpperCase();
        if (AGG.indexOf(fn) >= 0) {
          want('(', 'after ' + fn);
          var c = field(next(), fn);
          if (c.kind === 'calc') throw new Error('[' + (c.label || c.name) + '] is already aggregated. Use it without ' + fn + '.');
          if (c.type !== 'number' && fn !== 'COUNT' && fn !== 'COUNTD' && !(fn === 'MIN' || fn === 'MAX'))
            throw new Error(fn + ' requires a numeric field. Use COUNTD([' + (c.label || c.name) + ']) to count distinct values.');
          want(')', 'after [' + (c.label || c.name) + ']');
          return { t: 'agg', fn: fn.toLowerCase(), col: c.name };
        }
        if (SCALAR.indexOf(fn) >= 0) {
          want('(', 'after ' + fn);
          var a = expr(), n = null;
          if (fn === 'ROUND' && peek() === ',') { next(); var d = next(); if (!/^\d+$/.test(d || '') || Number(d) > 10) throw new Error('ROUND accepts 0 to 10 decimals.'); n = Number(d); }
          want(')', 'to close ' + fn);
          return { t: 'fn', fn: fn.toLowerCase(), a: a, n: n };
        }
        throw new Error('Unknown function or term "' + tk + '". Available functions: ' + AGG.concat(SCALAR).join(', ') + '.');
      } finally { depth--; }
    }
    var ast = expr();
    if (k < toks.length) throw new Error('Unexpected "' + toks[k] + '".');
    return ast;
  }
  /** Columns a formula reads (to check them against the model and against hidden columns). */
  function columnsOf(ast, out) {
    out = out || [];
    if (!ast) return out;
    if (ast.t === 'agg' && out.indexOf(ast.col) < 0) out.push(ast.col);
    if (ast.t === 'calc') columnsOf(ast.ast, out);
    if (ast.a) columnsOf(ast.a, out);
    if (ast.b) columnsOf(ast.b, out);
    return out;
  }
  /** Translate a formula with a per-dialect callback: agg(fn, col) → SQL text. Division never fails on zero. */
  function toSql(ast, agg) {
    function w(n) {
      switch (n.t) {
        case 'num': return String(n.v);
        case 'neg': return '(-' + w(n.a) + ')';
        case 'agg': return agg(n.fn, n.col);
        case 'calc': return '(' + w(n.ast) + ')';
        case 'fn': return n.fn === 'abs' ? 'ABS(' + w(n.a) + ')' : 'ROUND(' + w(n.a) + ', ' + (n.n || 0) + ')';
        case 'op': return n.op === '/' ? '(' + w(n.a) + ' * 1.0 / NULLIF(' + w(n.b) + ', 0))' : '(' + w(n.a) + ' ' + n.op + ' ' + w(n.b) + ')';
      }
      throw new Error('Invalid formula.');
    }
    return w(ast);
  }

  /* ── aggregation in JavaScript ──────────────────────────────────────────────────────────────────── */
  function num(v) { if (v === null || v === undefined || v === '') return null; var n = Number(v); return isFinite(n) ? n : null; }
  function agg(rows, col, fn) {
    if (fn === 'count' && !col) return rows.length;
    if (fn === 'count') { var c = 0; for (var i = 0; i < rows.length; i++) if (rows[i][col] !== null && rows[i][col] !== undefined) c++; return c; }
    if (fn === 'countd') { var s = new Set(); rows.forEach(function (r) { var v = r[col]; if (v !== null && v !== undefined) s.add(String(v)); }); return s.size; }
    if (fn === 'min' || fn === 'max') {
      var best = null;
      rows.forEach(function (r) { var v = r[col]; if (v === null || v === undefined) return; var nv = num(v), cmp = nv !== null && best !== null && num(best) !== null;
        if (best === null || (cmp ? (fn === 'min' ? nv < num(best) : nv > num(best)) : (fn === 'min' ? String(v) < String(best) : String(v) > String(best)))) best = v; });
      return best === null ? null : (num(best) !== null ? num(best) : best);
    }
    var sum = 0, n = 0;
    rows.forEach(function (r) { var v = num(r[col]); if (v !== null) { sum += v; n++; } });
    if (!n) return null;
    return fn === 'avg' ? sum / n : sum;
  }
  function evalAst(ast, rows) {
    switch (ast.t) {
      case 'num': return ast.v;
      case 'neg': { var a = evalAst(ast.a, rows); return a === null ? null : -a; }
      case 'agg': return agg(rows, ast.col, ast.fn);
      case 'calc': return evalAst(ast.ast, rows);
      case 'fn': { var x = evalAst(ast.a, rows); if (x === null) return null; if (ast.fn === 'abs') return Math.abs(x); var p = Math.pow(10, ast.n || 0); return Math.round(x * p) / p; }
      case 'op': {
        var l = evalAst(ast.a, rows), r = evalAst(ast.b, rows);
        if (l === null || r === null) return null;
        if (ast.op === '+') return l + r; if (ast.op === '-') return l - r; if (ast.op === '*') return l * r;
        return r === 0 ? null : l / r;
      }
    }
    return null;
  }

  /* ── dates ──────────────────────────────────────────────────────────────────────────────────────── */
  /** «2026-07-14», «2026-07-14T08:00:00Z», «2026-07», a Date → «2026-07-14» (or null). */
  function isoDay(v) {
    if (v === null || v === undefined || v === '') return null;
    if (v instanceof Date) return isNaN(v.getTime()) ? null : v.toISOString().slice(0, 10);
    var s = String(v), m = /^(\d{4})-(\d{2})(?:-(\d{2}))?/.exec(s);
    if (!m) return null;
    return m[1] + '-' + m[2] + '-' + (m[3] || '01');
  }
  /** The value a date takes at a level — the SAME string the SQL target returns (first day of the period). */
  function levelOf(v, level) {
    var d = isoDay(v); if (!d) return null;
    if (level === 'year') return d.slice(0, 4) + '-01-01';
    if (level === 'quarter') { var q = Math.floor((Number(d.slice(5, 7)) - 1) / 3) * 3 + 1; return d.slice(0, 4) + '-' + (q < 10 ? '0' : '') + q + '-01'; }
    if (level === 'month') return d.slice(0, 7) + '-01';
    if (level === 'week') { var t = new Date(d + 'T00:00:00Z'); t.setUTCDate(t.getUTCDate() - (t.getUTCDay() + 6) % 7); return t.toISOString().slice(0, 10); }      // its Monday
    return d;
  }
  /** The period n steps later (or earlier) at a level: ('2026-01-01', 'month', -1) → 2025-12-01. */
  function shiftLevel(v, level, n) {
    var d = levelOf(v, level); if (d === null) return null;
    var y = Number(d.slice(0, 4)), m = Number(d.slice(5, 7)) - 1, day = Number(d.slice(8, 10));
    if (level === 'year') y += n; else if (level === 'quarter') m += 3 * n; else if (level === 'month') m += n; else day += level === 'week' ? 7 * n : n;
    return new Date(Date.UTC(y, m, day)).toISOString().slice(0, 10);
  }
  /** Human label of a period value: 2026 · 2026 Q3 · Jul 2026 · 2026-07-14. */
  function levelLabel(v, level) {
    var d = isoDay(v); if (!d) return v === null || v === undefined ? '(empty)' : String(v);
    if (level === 'year') return d.slice(0, 4);
    if (level === 'quarter') return d.slice(0, 4) + ' Q' + (Math.floor((Number(d.slice(5, 7)) - 1) / 3) + 1);
    if (level === 'month') return MON[Number(d.slice(5, 7)) - 1] + ' ' + d.slice(0, 4);
    return d;
  }
  /** Relative date windows → [from, to) as ISO days, from «today» (a Date, default now). */
  var RELATIVE = { l7d: 'Last 7 days', l30d: 'Last 30 days', l3: 'Last 3 months', l6: 'Last 6 months', l12: 'Last 12 months', mtd: 'This month', ty: 'This year', ly: 'Last year' };
  function relRange(rel, today) {
    var t = today instanceof Date ? today : new Date(), y = t.getUTCFullYear(), mo = t.getUTCMonth(), d = t.getUTCDate();
    var day = function (yy, mm, dd) { return new Date(Date.UTC(yy, mm, dd)).toISOString().slice(0, 10); };
    var end = day(y, mo, d + 1);
    switch (rel) {
      case 'l7d': return [day(y, mo, d - 6), end];
      case 'l30d': return [day(y, mo, d - 29), end];
      case 'l3': return [day(y, mo - 2, 1), end];
      case 'l6': return [day(y, mo - 5, 1), end];
      case 'l12': return [day(y, mo - 11, 1), end];
      case 'mtd': return [day(y, mo, 1), end];
      case 'ty': return [day(y, 0, 1), end];
      case 'ly': return [day(y - 1, 0, 1), day(y, 0, 1)];
    }
    throw new Error('Unknown relative date "' + String(rel).slice(0, 12) + '".');
  }

  /** Date placeholders of a report's SQL for one run date (YYYY-MM-DD, default today): {{run_date}}, {{month_start}},
   *  {{prev_month_start}}, {{year_start}}, and for every relative window {{rel_<code>_from}} / {{rel_<code>_to}} (to is
   *  exclusive) — so a dashboard's «Last 12 months» rebuilt for an old period gives that period's window. */
  function placeholders(runDate) {
    var d = /^\d{4}-\d{2}-\d{2}$/.test(String(runDate || '')) ? new Date(runDate + 'T00:00:00Z') : new Date(Date.now() + 7 * 3600e3);
    var iso = function (x) { return x.toISOString().slice(0, 10); }, y = d.getUTCFullYear(), m = d.getUTCMonth();
    var o = { run_date: iso(d), month_start: iso(new Date(Date.UTC(y, m, 1))), prev_month_start: iso(new Date(Date.UTC(y, m - 1, 1))), year_start: iso(new Date(Date.UTC(y, 0, 1))) };
    Object.keys(RELATIVE).forEach(function (k) { var w = relRange(k, d); o['rel_' + k + '_from'] = w[0]; o['rel_' + k + '_to'] = w[1]; });
    return o;
  }
  function fillPlaceholders(s, v) { return String(s).replace(/\{\{\s*([a-z0-9_]+)\s*\}\}/g, function (all, k) { return k in v ? v[k] : all; }); }

  /* ── running a spec on rows in memory ───────────────────────────────────────────────────────────── */
  // spec: { dims: [{ col, level? }], measures: [{ col, fn } | { ast }], filters: [{ col, level?, op, values?, value?, rel? }] }
  function keyOf(r, dims) { return dims.map(function (d) { return d.level ? levelOf(r[d.col], d.level) : r[d.col]; }); }
  function passes(r, f, today) {
    var v = f.level ? levelOf(r[f.col], f.level) : r[f.col];
    switch (f.op) {
      case 'in': return (f.values || []).some(function (x) { return String(x) === String(v); });
      case 'notin': return v === null || v === undefined || !(f.values || []).some(function (x) { return String(x) === String(v); });
      case 'gte': return v !== null && v !== undefined && (num(v) !== null && num(f.value) !== null ? num(v) >= num(f.value) : String(v) >= String(f.value));
      case 'lte': return v !== null && v !== undefined && (num(v) !== null && num(f.value) !== null ? num(v) <= num(f.value) : String(v) <= String(f.value));
      case 'contains': return v !== null && v !== undefined && String(v).toLowerCase().indexOf(String(f.value || '').toLowerCase()) >= 0;
      case 'isnull': return v === null || v === undefined || v === '';
      case 'notnull': return !(v === null || v === undefined || v === '');
      case 'rel': { var d = isoDay(r[f.col]), w = relRange(f.rel, today); return !!d && d >= w[0] && d < w[1]; }
    }
    return true;
  }
  function measureOf(rows, m) { return m.ast ? evalAst(m.ast, rows) : agg(rows, m.col, m.fn || 'sum'); }
  /** → { rows: [[dim values…, measure values…]] } in group order (sorted by dims). */
  function run(data, spec, opts) {
    opts = opts || {};
    var dims = spec.dims || [], ms = spec.measures || [], fs = spec.filters || [];
    var rows = data.filter(function (r) { return fs.every(function (f) { return passes(r, f, opts.today); }); });
    var groups = new Map();
    rows.forEach(function (r) { var k = keyOf(r, dims), key = JSON.stringify(k), g = groups.get(key); if (!g) { g = { k: k, rows: [] }; groups.set(key, g); } g.rows.push(r); });
    if (!dims.length && !groups.size) groups.set('[]', { k: [], rows: [] });
    var out = [];
    groups.forEach(function (g) { out.push(g.k.concat(ms.map(function (m) { return measureOf(g.rows, m); }))); });
    out.sort(function (a, b) { for (var i = 0; i < dims.length; i++) { var c = compare(a[i], b[i]); if (c) return c; } return 0; });
    return { rows: out };
  }
  function compare(a, b) {
    if (a === b) return 0; if (a === null || a === undefined) return 1; if (b === null || b === undefined) return -1;
    var numA = num(a), numB = num(b);
    if (numA !== null && numB !== null && typeof a === 'number' && typeof b === 'number') return numA - numB;
    return String(a).localeCompare(String(b), 'en', { numeric: true });
  }

  /* ── quick table calculations (after aggregation) ───────────────────────────────────────────────── */
  var CALCS = { run: 'Running total', pct: 'Percent of total', diff: 'Difference', pdiff: 'Percent difference', rank: 'Rank' };
  /** items: [{ v: number|null, part: key, order: number }] → array of results in the same order. */
  function tableCalc(kind, items) {
    var out = new Array(items.length).fill(null);
    if (kind === 'pct') { var tot = 0; items.forEach(function (x) { tot += x.v || 0; }); items.forEach(function (x, i) { out[i] = tot && x.v !== null ? x.v / tot : null; }); return out; }
    var parts = new Map();
    items.forEach(function (x, i) { if (!parts.has(x.part)) parts.set(x.part, []); parts.get(x.part).push(i); });
    parts.forEach(function (idx) {
      idx.sort(function (a, b) { return items[a].order - items[b].order; });
      if (kind === 'run') { var s = 0; idx.forEach(function (i) { s += items[i].v || 0; out[i] = s; }); }
      else if (kind === 'rank') { idx.slice().sort(function (a, b) { return (items[b].v === null ? -Infinity : items[b].v) - (items[a].v === null ? -Infinity : items[a].v); }).forEach(function (i, r) { out[i] = items[i].v === null ? null : r + 1; }); }
      else idx.forEach(function (i, j) {
        var pv = j ? items[idx[j - 1]].v : null, v = items[i].v;
        out[i] = pv === null || v === null ? null : kind === 'diff' ? v - pv : pv ? (v - pv) / Math.abs(pv) : null;
      });
    });
    return out;
  }

  return { VERSION: 1, AGG: AGG, LEVELS: LEVELS, RELATIVE: RELATIVE, CALCS: CALCS, MON: MON,
    parse: parse, columnsOf: columnsOf, toSql: toSql, evalAst: evalAst, agg: agg,
    isoDay: isoDay, levelOf: levelOf, shiftLevel: shiftLevel, levelLabel: levelLabel, relRange: relRange, placeholders: placeholders, fillPlaceholders: fillPlaceholders,
    run: run, compare: compare, tableCalc: tableCalc };
});
