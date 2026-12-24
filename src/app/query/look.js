/* query/look.js — how the values of a field look, said ONCE on the field and used wherever it is drawn: Explore, dashboards,
 * reports, declared pages (page-kit) and their pictures.
 *
 *   order    ['S', 'M', 'L', 'XL']            the values stand in this order; values not named follow it, A → Z
 *   colors   { 'North': '#1f9d63' }           a value has this color in every chart; the others keep the automatic ones
 *   duration a number format beside number, money and pct: the number counts seconds, minutes or hours and is written
 *            0:04:35 · 5:30 · 2 d 4 h
 *
 * Both lists hold NAMES OF VALUES, so they are data. A person limited by row-level security gets them only for values in the
 * rows of the answer they received (present), and a report file holds them only for values in its own rows (cutter, used by
 * inject-lean.mjs for every file, also the ones made per viewer). A place in the order is never sent: it would tell how many
 * values lie between two.
 * Browser: window.DixiLook (needs window.DixiQuery). Node: require('./query/look.js'). */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./engine.js'));
  else root.DixiLook = factory(root.DixiQuery);
})(typeof self !== 'undefined' ? self : this, function (Q) {
  'use strict';
  var MAX_ORDER = 500, MAX_COLORS = 200, MAX_TEXT = 200;
  var UNIT = { duration_s: 1, duration_min: 60, duration_h: 3600 }, UNIT_NAME = { duration_s: 'seconds', duration_min: 'minutes', duration_h: 'hours' };
  var FORMATS = ['number', 'money', 'pct'].concat(Object.keys(UNIT));
  var FORMAT_NAMES = [['number', 'Number'], ['money', 'Money'], ['pct', 'Percent'], ['duration_s', 'Duration (from seconds)'], ['duration_min', 'Duration (from minutes)'], ['duration_h', 'Duration (from hours)']];

  /* ── order ─────────────────────────────────────────────────────────────── */
  function isList(o) { return Array.isArray(o) && o.length > 0; }
  function cleanOrder(o) {
    if (o === undefined || o === null) return [];
    if (!Array.isArray(o)) throw new Error('"order" must be a list of values, e.g. ["S", "M", "L"].');
    if (o.length > MAX_ORDER) throw new Error('An order can hold at most ' + MAX_ORDER + ' values. Values that are not in it follow it, A to Z.');
    var seen = new Set();
    return o.map(text).filter(function (v) { if (v === '') return false; if (seen.has(v)) throw new Error('"' + v.slice(0, 60) + '" is in the order twice.'); seen.add(v); return true; });
  }
  function text(v) {
    if (v !== null && typeof v === 'object') throw new Error('A value must be a text or a number.');
    var s = v === null || v === undefined ? '' : String(v);
    if (s.length > MAX_TEXT) throw new Error('A value of an order or a color can have at most ' + MAX_TEXT + ' characters.');
    return s;
  }
  /** Compares two values: the ones of the order first, as listed; then the others, as everywhere else (empty last). */
  function comparer(order) {
    if (!isList(order)) return Q.compare;
    var at = new Map(); order.forEach(function (v, i) { at.set(String(v), i); });
    return function (a, b) {
      var x = a === null || a === undefined ? undefined : at.get(String(a)), y = b === null || b === undefined ? undefined : at.get(String(b));
      if (x !== undefined && y !== undefined) return x - y;
      return x !== undefined ? -1 : y !== undefined ? 1 : Q.compare(a, b);
    };
  }

  /* ── colors ───────────────────────────────────────────────────────────── */
  function hex(c) {
    var s = String(c === null || c === undefined ? '' : c).trim().toLowerCase(), m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/.exec(s); if (!m) return '';
    return '#' + (m[1].length === 3 ? m[1].replace(/./g, '$&$&') : m[1]);
  }
  function cleanColors(o) {
    if (o === undefined || o === null) return {};
    if (typeof o !== 'object' || Array.isArray(o)) throw new Error('"colors" must have the form { "North": "#1f9d63" }.');
    var ks = Object.keys(o), out = {}; if (ks.length > MAX_COLORS) throw new Error('At most ' + MAX_COLORS + ' values can have a color of their own.');
    ks.forEach(function (k) { var v = text(k); if (v === '' || o[k] === '' || o[k] === null) return; var c = hex(o[k]); if (!c) throw new Error('The color of "' + v.slice(0, 60) + '" must be written as six digits after a #, e.g. #1f9d63.'); Object.defineProperty(out, v, { value: c, enumerable: true, writable: true, configurable: true }); });
    return out;
  }
  var own = function (o, k) { return o && Object.prototype.hasOwnProperty.call(o, k) ? o[k] : undefined; };
  function rgb(c) { var n = parseInt(hex(c).slice(1), 16); return [n >> 16 & 255, n >> 8 & 255, n & 255]; }
  function light(c) { var a = rgb(c).map(function (x) { x /= 255; return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4); }); return 0.2126 * a[0] + 0.7152 * a[1] + 0.0722 * a[2]; }
  function contrast(a, b) { var x = light(a), y = light(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); }
  // The cards charts stand on, light and dark. One file is read in both, so one color has to do for both.
  var CARD = { light: '#ffffff', dark: '#1a1e29' }, LEAST = 2;
  /** Where a color is hard to see: '' | 'light' | 'dark'. */
  function hard(c) { return contrast(c, CARD.light) < LEAST ? 'light' : contrast(c, CARD.dark) < LEAST ? 'dark' : ''; }
  /** The nearest shade that can be seen on a light and on a dark card; the color itself when it already can. */
  function readable(c) {
    var h = hard(c), a = rgb(c), to = h === 'light' ? 0 : 255, out = hex(c);
    for (var t = 0.02; hard(out) && t <= 1; t += 0.02) out = '#' + a.map(function (x) { return ('0' + Math.round(x + (to - x) * t).toString(16)).slice(-2); }).join('');
    return out;
  }
  function near(a, b) { var x = rgb(a), y = rgb(b); return Math.abs(x[0] - y[0]) + Math.abs(x[1] - y[1]) + Math.abs(x[2] - y[2]) < 48; }
  /** The color of every value. pal: the automatic colors, one after the other. A value without a color of its own keeps the
   *  automatic one it always had, unless that was given to another value: then it takes one nobody uses. → function (value) */
  function paint(values, colors, pal) {
    var mine = {}, given = Object.keys(colors || {}).map(function (k) { return readable(colors[k]); }), used = {}, wait = [];
    var free = function (c) { return !given.some(function (g) { return near(g, c); }); };
    values.forEach(function (v, i) {
      var k = 'v' + v, c = own(colors, String(v)); if (k in mine) return;
      if (c) mine[k] = readable(c); else if (!given.length || free(pal[i % pal.length])) used[mine[k] = pal[i % pal.length]] = 1; else { mine[k] = ''; wait.push(k); }
    });
    var rest = pal.filter(free), left = rest.filter(function (c) { return !used[c]; }); if (!rest.length) rest = pal;
    wait.forEach(function (k, i) { mine[k] = left[i] || rest[i % rest.length]; });
    return function (v) { return mine['v' + v] || pal[0]; };
  }

  /* ── on a field ────────────────────────────────────────────────────────── */
  /** What a column of a model keeps: from the request, else what it had. Text used to group only. */
  function keep(c, b, old) {
    if (c.type !== 'string' || c.role !== 'dimension') return;
    try {
      var o = cleanOrder(b.order !== undefined ? b.order : old && old.order), k = cleanColors(b.colors !== undefined ? b.colors : old && old.colors);
      if (o.length) c.order = o; if (Object.keys(k).length) c.colors = k;
    } catch (e) { throw new Error('"' + c.label + '": ' + e.message); }
  }
  /** The field as the browser gets it. open: this person may know every value; else only that there is an order. */
  function seen(c, open) { return open ? { order: c.order, colors: c.colors } : { ordered: isList(c.order) || undefined }; }
  /** { column: { order, colors } } of the values that `has` knows. */
  function cut(looks, has) {
    var out = {};
    Object.keys(looks || {}).forEach(function (n) {
      var l = looks[n] || {}, o = (l.order || []).filter(has), k = {}, any = false;
      Object.keys(l.colors || {}).forEach(function (v) { if (has(v)) { k[v] = l.colors[v]; any = true; } });
      if (o.length || any) out[n] = Object.assign(o.length ? { order: o } : {}, any ? { colors: k } : {});
    });
    return out;
  }
  /** For somebody with a scope: the part about the values in the rows they were given. dims: the first columns of the rows. */
  function present(columns, dims, rows) {
    var out = {};
    (dims || []).forEach(function (d, i) {
      // The column the question meant: when a label is also the name of another column the last one counts, as in query/sql.js modelCols.
      var c = d && d.col && !d.level && columns.filter(function (x) { return !x.hidden && [x.name, x.label].some(function (n) { return n && String(n).toLowerCase() === String(d.col).toLowerCase(); }); }).pop();
      if (!c || !(c.order || c.colors)) return;
      var got = new Set(rows.filter(function (r) { return r[i] !== null && r[i] !== undefined; }).map(function (r) { return String(r[i]); }));
      var one = {}; one[c.name] = c; Object.assign(out, cut(one, function (v) { return got.has(String(v)); }));
    });
    return out;
  }
  /** Put what came with an answer on the fields of a view (viz/view.js); replaces what an earlier answer said. */
  function apply(F, looks) { Object.keys(looks || {}).forEach(function (n) { var f = F['c:' + n]; if (f) { f.order = looks[n].order; f.colors = looks[n].colors; } }); }
  /** The lists of a report travel in a block of their own in the page file. EVERY file is cut to the values in its own columns when the
   *  data goes in (inject-lean.mjs): one made for a person with a scope then names nothing outside it. looks: { dataset: { column: … } } */
  var OPEN = '<' + 'script type="application/json" id="dixi-look">', CLOSE = '<' + '/script>', BLOCK = new RegExp('(' + OPEN + ')([\\s\\S]*?)' + CLOSE);          // this file stands in the page too: its own text must not match
  function block(looks) { return OPEN + JSON.stringify(looks).replace(/</g, '\\u003c') + CLOSE; }
  /** Reads the data files of a report piece by piece and keeps the listed values that stand IN THE COLUMN their list belongs to: a
   *  value that is met elsewhere (101 units, a customer named like a store) would tell that it exists.
   *  Lists of the dataset «page» belong to the column in every file; other datasets are one file each. «in» on a list: what the
   *  column is called in the file, when it has another name in the model.
   *    file(name) → false when no list needs this file (then feed nothing) · feed(text) … · done() → the lists that remain
   *  «same» on a list: a function that makes two spellings one. met(dataset, column) → the values found, as they are written.
   *  A file is [ row, … ] or { columns, rows: [ row, … ] }, a row an object, or an array when «columns» stands before the rows. What
   *  cannot be told apart this way is left out. */
  function cutter(looks) {
    var met = {}, hits, tail, open, root, top, at, key, isObj, i, col, byIndex, head;
    var re = /\s+|"[^"\\]*(?:\\[\s\S][^"\\]*)*"|[{}[\],:]|[^\s"{}[\],:]+/y;
    function start() { tail = ''; open = 0; root = ''; top = ''; at = 0; key = false; isObj = false; i = 0; col = null; byIndex = []; head = null; }
    function token(t, a, b) {
      var c = t[a], row = at && open === at + 1;                                     // directly in a row, not in something a cell holds
      if (head !== null && open > 1) head = head.length < 1e6 ? head + t.slice(a, b) : null;
      if (c === '{' || c === '[') {
        open++;
        if (open === 1) { root = c; at = c === '[' ? 1 : 0; key = c === '{'; }
        else if (open === 2 && root === '{' && c === '[' && top === 'rows') at = 2;
        else if (open === 2 && root === '{' && c === '[' && top === 'columns') head = '[';
        else if (at && open === at + 1) { isObj = c === '{'; key = isObj; i = 0; col = isObj ? null : byIndex[0]; }
      } else if (c === '}' || c === ']') {
        open--;
        if (open === 1 && root === '{') {
          if (at) at = 0;
          if (head !== null) { byIndex = JSON.parse(head).map(function (x) { return hits.get(String(x && x.name !== undefined ? x.name : x)); }); head = null; }
        }
      } else if (c === ',') {
        if (row) { key = isObj; i++; col = isObj ? null : byIndex[i]; } else if (open === 1 && root === '{') { key = true; top = ''; }
      } else if (c === '"') {
        if (open === 1 && root === '{') { if (key) { top = JSON.parse(t.slice(a, b)); key = false; } }
        else if (row && isObj && key) { col = hits.get(JSON.parse(t.slice(a, b))); key = false; }
        else if (row && col) seenIn(JSON.parse(t.slice(a, b)));
      } else if (c !== ':' && row && col) { var w = t.slice(a, b); if (w !== 'null') seenIn(w === 'true' || w === 'false' ? w : String(Number(w))); }
    }
    function seenIn(v) { col.forEach(function (x) { if (x.want.has(x.same ? x.same(v) : v)) x.met.add(v); }); }
    function feed(more) {
      var t = tail + more, p = 0;
      for (;;) {
        re.lastIndex = p; if (!re.test(t)) break;                                    // the end, or a text that goes on in the next piece
        var e = re.lastIndex; if (e === t.length && !/[\s"{}[\],:]/.test(t[p])) break;    // so may a number
        if (t[p].trim()) token(t, p, e);
        p = e;
      }
      tail = t.slice(p);
    }
    start();
    return {
      file: function (name) {
        start(); hits = new Map();
        Object.keys(looks).forEach(function (s) {
          if (s !== 'page' && s !== name) return;
          Object.keys(looks[s]).forEach(function (n) {
            var l = looks[s][n], id = JSON.stringify([s, n]), k = String(l.in || n);
            met[id] = met[id] || { same: l.same, want: new Set((l.order || []).concat(Object.keys(l.colors || {})).map(String)), met: new Set() };
            hits.set(k, (hits.get(k) || []).concat(met[id]));
          });
        });
        return hits.size > 0;
      },
      feed: feed,
      met: function (s, n) { var m = met[JSON.stringify([s, n])]; return m ? Array.from(m.met) : []; },
      done: function () {
        var out = {};
        Object.keys(looks).forEach(function (s) { Object.keys(looks[s]).forEach(function (n) {
          var m = met[JSON.stringify([s, n])], one = {}; one[n] = looks[s][n];
          var x = m && cut(one, function (v) { return m.met.has(String(v)); }); if (x && x[n]) (out[s] = out[s] || {})[n] = x[n];
        }); });
        return out;
      },
    };
  }

  /* ── durations ─────────────────────────────────────────────────────────── */
  function isDuration(f) { return own(UNIT, f) !== undefined; }
  function two(n) { return (n < 10 ? '0' : '') + n; }
  /** Under an hour 0:04:35, under a day 5:30, from a day on «2 d 4 h». step, top (seconds): the marks of one axis read alike. */
  function duration(v, f, step, top) {
    if (v === null || v === undefined || v === '' || !isFinite(v)) return '—';
    var t = Number(v) * UNIT[f], a = Math.abs(t), s = Math.round(a), m = Math.round(a / 60), h = Math.round(a / 3600), sign = t < 0 ? '-' : '', days = function (d) { return Math.floor(d).toLocaleString('en-US') + ' d'; };
    if (a > 0 && a < 1) return sign + +a.toPrecision(2) + ' s';
    if (!s) return step && step % 86400 === 0 ? '0 d' : '0:00' + (step && step < 60 ? ':00' : '');
    var secs = function () { return sign + Math.floor(s / 3600).toLocaleString('en-US') + ':' + two(Math.floor(s / 60) % 60) + ':' + two(s % 60); }, mins = function () { return sign + Math.floor(m / 60).toLocaleString('en-US') + ':' + two(m % 60); };
    if (step) return step < 60 || step % 60 ? secs() : step % 86400 === 0 ? sign + days(h / 24) : top >= 86400 && step % 3600 === 0 ? sign + (h < 24 ? '' : days(h / 24) + ' ') + h % 24 + ' h' : mins();
    return s < 3600 ? secs() : m < 1440 ? mins() : sign + days(h / 24) + ' ' + h % 24 + ' h';
  }
  var STEPS = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200, 10800, 21600, 43200, 86400];
  /** A step of an axis people count in: 15 minutes, 6 hours, 2 days. raw: the step that would just do. */
  function stepOf(raw, f) {
    var s = raw * UNIT[f] * 0.999, unit = s > 86400 ? 86400 : 1, x = s / unit; if (s >= 1 && unit === 1) return STEPS.filter(function (k) { return k >= s; })[0] / UNIT[f];
    var p = Math.pow(10, Math.floor(Math.log10(x)));
    return [1, 2, 5, 10].map(function (k) { return k * p; }).filter(function (k) { return k >= x; })[0] * unit / UNIT[f];
  }
  /** One mark of an axis, written like the others of the same axis. */
  function tick(v, f, ticks) {
    var u = UNIT[f], top = Math.max.apply(null, ticks.map(function (t) { return Math.abs(t * u); }));
    return duration(v, f, ticks.length > 1 ? Math.max(1, Math.round((ticks[1] - ticks[0]) * u)) : 0, top);
  }

  return { MAX_ORDER: MAX_ORDER, FORMATS: FORMATS, FORMAT_NAMES: FORMAT_NAMES, UNIT_NAME: UNIT_NAME, CARD: CARD, cleanOrder: cleanOrder, cleanColors: cleanColors, comparer: comparer, isList: isList, hex: hex, contrast: contrast, hard: hard, readable: readable, near: near, paint: paint, own: own,
    keep: keep, seen: seen, cut: cut, present: present, apply: apply, BLOCK: BLOCK, block: block, cutter: cutter, isDuration: isDuration, duration: duration, stepOf: stepOf, tick: tick };
});
