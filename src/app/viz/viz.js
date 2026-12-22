/* viz/viz.js — Dixi's data renderer: draws a view (shelves + aggregated groups) as SVG / HTML.
 *
 * Used by the Explore canvas today; dashboards and published reports use the same renderer when their blocks get
 * data (v4, A3). Pure: same input → same output, no DOM access, no globals read. Colours of text, grid and lines
 * come from CSS variables (--text, --muted, --line) so it follows the page theme, light or dark.
 *
 * Input — a view model:
 *   { shelves: { cols, rows, color, size, label, detail, tooltip }   arrays of pills
 *       pill = { id, kind: 'd'|'m', label, level?, fmt?: 'number'|'money'|'pct', calc?: 'run'|'pct'|'diff'|'pdiff'|'rank', sort? }
 *     groups: [{ v: { pillId: value }, m: { pillId: number }, n?: rows }]
 *     mark: 'auto'|'bar'|'line'|'area'|'circle'|'square'|'text'|'pie', labels: bool, fit: 'width'|'entire'|'standard',
 *     totals: bool, grand?: { m: { pillId: number }, byCol?: { colKey: { pillId: number } } }, analytics: [{ t, v? }],
 *     width, height, domains?: { pillId: [values in colour order] } }
 * Output — { html, type, label, marks: [group], nMarks, legend }. Marks carry data-k="<index into marks>".
 * Browser: window.DixiViz (needs window.DixiQuery). Node: require('./viz/viz.js'). */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('../query/engine.js'));
  else root.DixiViz = factory(root.DixiQuery);
})(typeof self !== 'undefined' ? self : this, function (Q) {
  'use strict';
  var COLORS = ['#4C3FE0', '#FF6A3D', '#1f9d63', '#e0a100', '#7B70FF', '#3aa3c9', '#8a94ad', '#d9467a', '#5b8c2a', '#a0522d', '#2f6db3', '#b07ce8', '#c98b00', '#4aa89a', '#e05050'];
  var ACCENT = '#FF6A3D';

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function isM(p) { return p.kind === 'm'; }
  function fmtV(v, k) {
    if (v === null || v === undefined || !isFinite(v)) return '—';
    if (k === 'pct') return (v * 100).toFixed(1) + '%';
    if (k === 'int') return '#' + Math.round(v);
    var a = Math.abs(v), s = v < 0 ? '-' : '', p = k === 'money' ? '$' : '';
    if (a >= 1e9) return s + p + (a / 1e9).toFixed(2) + 'B'; if (a >= 1e6) return s + p + (a / 1e6).toFixed(2) + 'M';
    if (a >= 1e3) return s + p + (a / 1e3).toFixed(1) + 'K';
    return s + p + (Math.round(a * 100) / 100).toLocaleString('en-US');
  }
  function pfmt(p) { return p.calc === 'pct' || p.calc === 'pdiff' ? 'pct' : p.calc === 'rank' ? 'int' : (p.fmt || 'number'); }
  function dimLabel(p, v) { return p.level ? Q.levelLabel(v, p.level) : v === null || v === undefined || v === '' ? '(empty)' : String(v); }
  function title(p) { return (p.calc ? Q.CALCS[p.calc] + ' of ' : '') + p.label; }
  function T(x, y, s, o) {
    o = o || {};
    return '<text x="' + x + '" y="' + y + '" font-size="' + (o.size || 11) + '" class="' + (o.ink ? 'vz-ink' : 'vz-mu') + '" text-anchor="' + (o.anchor || 'start') + '"'
      + (o.weight ? ' font-weight="' + o.weight + '"' : '') + (o.fill ? ' style="fill:' + o.fill + '"' : '') + (o.rot ? ' transform="rotate(' + o.rot + ' ' + x + ' ' + y + ')"' : '') + '>' + esc(s) + '</text>';
  }
  function nice(lo, hi, n) {
    n = n || 5; if (!(hi > lo)) hi = lo + 1;
    var span = hi - lo, step0 = span / n, p = Math.pow(10, Math.floor(Math.log10(step0))), e = step0 / p;
    var step = (e <= 1 ? 1 : e <= 2 ? 2 : e <= 2.5 ? 2.5 : e <= 5 ? 5 : 10) * p;
    var a = Math.floor(lo / step) * step, b = Math.ceil(hi / step) * step, t = [];
    for (var v = a; v <= b + step / 2; v += step) t.push(+v.toFixed(10));
    return { lo: a, hi: b, ticks: t };
  }
  function seq(v, lo, hi) { var t = hi > lo ? Math.max(0, Math.min(1, (v - lo) / (hi - lo))) : 1, a = [228, 225, 252], b = [76, 63, 224]; return 'rgb(' + a.map(function (x, i) { return Math.round(x + (b[i] - x) * t); }).join(',') + ')'; }
  function uniq(a) { var s = new Set(), o = []; a.forEach(function (x) { var k = JSON.stringify(x); if (!s.has(k)) { s.add(k); o.push(x); } }); return o; }
  function cmp(a, b) { return Q.compare(a, b); }

  /** Which drawing a view resolves to (also what Show Me marks as «current»). */
  function resolve(vm) {
    var sh = vm.shelves, all = [].concat(sh.cols, sh.rows, sh.color, sh.size, sh.label, sh.tooltip, sh.detail);
    if (!all.length) return 'empty';
    if (vm.mark === 'pie') return 'pie';
    if (vm.mark === 'text' || vm.mark === 'square') return 'table';
    var cM = sh.cols.filter(isM), rM = sh.rows.filter(isM);
    if (cM.length && rM.length) return 'scatter';
    if (!all.some(function (p) { return !isM(p); }) && vm.mark === 'auto' && !cM.length && !rM.length) return 'kpi';
    if (!cM.length && !rM.length) return all.some(function (p) { return !isM(p); }) ? 'table' : 'kpi';
    if (!all.some(function (p) { return !isM(p); }) && vm.mark === 'auto') return 'kpi';
    return cM.length ? 'h' : 'v';
  }

  function render(vm) {
    var ctx = { vm: vm, marks: [], nMarks: 0 };
    var type = resolve(vm), sh = vm.shelves, gs = vm.groups || [];
    var allP = [].concat(sh.cols, sh.rows, sh.color, sh.size, sh.label, sh.tooltip, sh.detail);
    ctx.ms = uniq(allP.filter(isM).map(function (p) { return p.id; })).map(function (id) { return allP.filter(function (p) { return p.id === id; })[0]; });
    ctx.val = function (g, p) { return p.calc ? (g.c ? g.c[p.id] : null) : g.m[p.id]; };
    ctx.mark = function (g) { ctx.marks.push(g); return ctx.marks.length - 1; };
    ctx.color = colorer(vm);
    if (type === 'empty') return { html: '', type: type, label: '', marks: [], nMarks: 0, legend: '' };
    if (!gs.length) return { html: '<div class="vz-empty">No data for the current filters.</div>', type: type, label: '', marks: [], nMarks: 0, legend: '' };
    gs.forEach(function (g) { g.c = g.c || {}; });
    var out;
    if (type === 'h' || type === 'v') out = drawAxis(ctx, type === 'h');
    else if (type === 'scatter') out = drawScatter(ctx);
    else if (type === 'pie') out = drawPie(ctx);
    else if (type === 'kpi') out = drawKpi(ctx);
    else out = drawTable(ctx);
    return { html: out.html, type: type, label: out.label, marks: ctx.marks, nMarks: ctx.nMarks, legend: type === 'pie' ? '' : legend(ctx) };
  }

  function colorer(vm) {
    var cp = vm.shelves.color.filter(function (p) { return !isM(p); })[0];
    var dom = cp ? ((vm.domains && vm.domains[cp.id]) || uniq(vm.groups.map(function (g) { return g.v[cp.id]; })).sort(cmp)) : [];
    return function (v) { var i = dom.findIndex(function (x) { return String(x) === String(v); }); return COLORS[Math.max(0, i) % COLORS.length]; };
  }
  function seriesFn(ctx) {
    var sh = ctx.vm.shelves, cp = sh.color.filter(function (p) { return !isM(p); })[0], cm = sh.color.filter(isM)[0], dp = sh.detail.filter(function (p) { return !isM(p); });
    return { cp: cp, cm: cm, dp: dp, key: function (g) { return JSON.stringify([cp ? g.v[cp.id] : ''].concat(dp.map(function (p) { return g.v[p.id]; }))); } };
  }
  function legend(ctx) {
    var sf = seriesFn(ctx), gs = ctx.vm.groups;
    if (sf.cp) {
      var vals = uniq(gs.map(function (g) { return g.v[sf.cp.id]; })).sort(cmp);
      return '<div class="vz-legend" title="' + esc(sf.cp.label) + '">' + vals.slice(0, 20).map(function (v) { return '<span><i style="background:' + ctx.color(v) + '"></i>' + esc(dimLabel(sf.cp, v)) + '</span>'; }).join('')
        + (vals.length > 20 ? '<span>+' + (vals.length - 20) + '</span>' : '') + '</div>';
    }
    if (sf.cm) {
      var vs = gs.map(function (g) { return ctx.val(g, sf.cm); }).filter(function (v) { return v !== null && v !== undefined; });
      if (!vs.length) return '';
      return '<div class="vz-legend"><span>' + esc(title(sf.cm)) + ': ' + fmtV(Math.min.apply(null, vs), pfmt(sf.cm)) + '</span><span class="vz-grad"></span><span>' + fmtV(Math.max.apply(null, vs), pfmt(sf.cm)) + '</span></div>';
    }
    return '';
  }
  /** Category order: by the dimensions; the innermost one may be sorted by the first measure. */
  function catOrder(gs, catP, sortM, val) {
    var m = new Map();
    gs.forEach(function (g) {
      var vals = catP.map(function (p) { return g.v[p.id]; }), k = JSON.stringify(vals), c = m.get(k);
      if (!c) { c = { k: k, vals: vals, tot: 0 }; m.set(k, c); }
      if (sortM) c.tot += Number(g.m[sortM.id]) || 0;
    });
    var arr = Array.from(m.values());
    arr.sort(function (a, b) {
      for (var i = 0; i < catP.length; i++) {
        var p = catP[i];
        if (i === catP.length - 1 && (p.sort === 'md' || p.sort === 'ma')) { var d = a.tot - b.tot; return p.sort === 'md' ? -d : d; }
        var c = cmp(a.vals[i], b.vals[i]); if (c) return p.sort === 'za' ? -c : c;
      }
      return 0;
    });
    return arr;
  }
  function tableCalcs(ctx, catKey, partKey, catIdx) {
    ctx.ms.forEach(function (p) {
      if (!p.calc) return;
      var gs = ctx.vm.groups, r = Q.tableCalc(p.calc, gs.map(function (g) { return { v: g.m[p.id] === undefined ? null : g.m[p.id], part: partKey(g), order: catIdx(g) }; }));
      gs.forEach(function (g, i) { g.c[p.id] = r[i]; });
    });
  }
  function hiddenLines(ctx, tots) {
    return (ctx.vm.analytics || []).map(function (a) {
      var vs = tots.filter(function (v) { return v !== null && isFinite(v); }); if (!vs.length && a.t !== 'const') return null;
      if (a.t === 'avg') return { v: vs.reduce(function (s, v) { return s + v; }, 0) / vs.length, l: 'Average' };
      if (a.t === 'median') { var s = vs.slice().sort(function (x, y) { return x - y; }), h = s.length >> 1; return { v: s.length % 2 ? s[h] : (s[h - 1] + s[h]) / 2, l: 'Median' }; }
      if (a.t === 'const' && isFinite(a.v)) return { v: Number(a.v), l: 'Target' };
      return null;
    }).filter(Boolean);
  }

  function drawAxis(ctx, horiz) {
    var vm = ctx.vm, sh = vm.shelves, mShelf = horiz ? 'cols' : 'rows', cShelf = horiz ? 'rows' : 'cols', val = ctx.val;
    var ms = sh[mShelf].filter(isM), catP = sh[cShelf].filter(function (p) { return !isM(p); }).concat(sh[mShelf].filter(function (p) { return !isM(p); }));
    var gs = vm.groups, sf = seriesFn(ctx);
    var cats = catOrder(gs, catP, ms[0], val), ci = new Map(cats.map(function (c, i) { return [c.k, i]; }));
    var catKey = function (g) { return JSON.stringify(catP.map(function (p) { return g.v[p.id]; })); };
    tableCalcs(ctx, catKey, sf.key, function (g) { return ci.get(catKey(g)); });
    var lastDate = catP.length && catP[catP.length - 1].level;
    var mark = vm.mark === 'auto' ? (!horiz && lastDate ? 'line' : 'bar') : vm.mark;
    var label = { bar: horiz ? 'Bars' : 'Columns', line: 'Line', area: 'Area', circle: 'Circle' }[mark] || 'Bars';
    var cmVals = sf.cm ? gs.map(function (g) { return val(g, sf.cm); }).filter(function (v) { return v !== null; }) : [];
    var cmLo = Math.min.apply(null, cmVals.concat([0])), cmHi = Math.max.apply(null, cmVals.concat([1]));
    var colr = function (g) { return sf.cp ? ctx.color(g.v[sf.cp.id]) : sf.cm ? seq(val(g, sf.cm), cmLo, cmHi) : COLORS[0]; };
    var serOrder = uniq(gs.map(sf.key)).sort(cmp);
    var byCat = cats.map(function () { return []; });
    gs.forEach(function (g) { byCat[ci.get(catKey(g))].push(g); });
    byCat.forEach(function (a) { a.sort(function (x, y) { return serOrder.indexOf(sf.key(x)) - serOrder.indexOf(sf.key(y)); }); });
    var showLbl = function (m) { return vm.labels || sh.label.some(function (p) { return p.id === m.id; }); };
    var W = vm.width || 800, H0 = vm.height || 400, svg = '';
    ctx.nMarks = gs.length * ms.length;
    var stackExt = function (m) { var lo = 0, hi = 0; byCat.forEach(function (a) { var p = 0, n = 0; a.forEach(function (g) { var v = Number(val(g, m)) || 0; if (mark === 'bar') { if (v >= 0) p += v; else n += v; } else { p = Math.max(p, v); n = Math.min(n, v); } }); hi = Math.max(hi, p); lo = Math.min(lo, n); }); return [lo, hi]; };
    // One value per category for reference and trend lines: stacked bars add up; lines and points (often ratios) average.
    var totals = function (m) { return byCat.map(function (a) { var vs = a.map(function (g) { return val(g, m); }).filter(function (v) { return v !== null && v !== undefined; }).map(Number); if (!vs.length) return null; var s = vs.reduce(function (x, y) { return x + y; }, 0); return mark === 'bar' ? s : s / vs.length; }); };
    if (horiz) {
      var colWs = catP.map(function (p) { return Math.max(70, Math.min(240, 14 + 6.6 * Math.max(p.label.length, Math.max.apply(null, cats.map(function (c) { return dimLabel(p, c.vals[catP.indexOf(p)]).length; }))))); });
      var colX = colWs.map(function (w, i) { return colWs.slice(0, i).reduce(function (s, x) { return s + x; }, 0); });
      var headW = colWs.reduce(function (s, x) { return s + x; }, 0), gap = 18, n = Math.max(1, ms.length), pw = Math.max(140, (W - headW - gap * n) / n);
      var rowH = vm.fit === 'entire' ? Math.max(5, Math.min(30, (H0 - 44) / Math.max(1, cats.length))) : 24;
      var top = 38, H = top + cats.length * rowH + 6, Wt = headW + n * (pw + gap);
      catP.forEach(function (p, i) { svg += T(colX[i] + 2, 30, p.label, { weight: 700, ink: 1 }); });
      cats.forEach(function (c, ri) {
        var y = top + ri * rowH;
        catP.forEach(function (p, i) {
          var prev = cats[ri - 1], same = prev && c.vals.slice(0, i + 1).every(function (v, j) { return String(prev.vals[j]) === String(v); });
          if (!same && rowH >= 9) svg += T(colX[i] + 2, y + rowH / 2 + 4, dimLabel(p, c.vals[i]).slice(0, 36), { ink: 1 });
          if (!same && i === 0 && ri > 0 && catP.length > 1) svg += '<line x1="0" x2="' + Wt + '" y1="' + y + '" y2="' + y + '" class="vz-sep"/>';
        });
      });
      ms.forEach(function (m, mi) {
        var x0 = headW + mi * (pw + gap), ext = stackExt(m), ax = nice(Math.min(0, ext[0]), Math.max(0, ext[1]), Math.max(2, Math.floor(pw / 90)));
        var X = function (v) { return x0 + (v - ax.lo) / (ax.hi - ax.lo) * pw; };
        svg += T(x0, 12, title(m), { weight: 700, ink: 1 });
        ax.ticks.forEach(function (t, tickIdx) { svg += '<line x1="' + X(t) + '" x2="' + X(t) + '" y1="' + (top - 4) + '" y2="' + H + '" class="vz-grid"/>' + T(X(t), 30, fmtV(t, pfmt(m)), { anchor: tickIdx === 0 ? 'start' : tickIdx === ax.ticks.length - 1 ? 'end' : 'middle', size: 10 }); });
        svg += '<line x1="' + X(0) + '" x2="' + X(0) + '" y1="' + (top - 4) + '" y2="' + H + '" class="vz-axis"/>';
        byCat.forEach(function (a, ri) {
          var y = top + ri * rowH, bh = Math.max(2, rowH * 0.68), p = 0, ng = 0, tot = 0;
          a.forEach(function (g) {
            var v = val(g, m); if (v === null || v === undefined) return; v = Number(v); tot += v; var k = ctx.mark(g);
            if (mark === 'bar') { var b0 = v >= 0 ? p : ng + v; if (v >= 0) p += v; else ng += v; var xa = X(b0), xb = X(b0 + Math.abs(v));
              svg += '<rect data-k="' + k + '" x="' + Math.min(xa, xb) + '" y="' + (y + (rowH - bh) / 2) + '" width="' + Math.max(1, Math.abs(xb - xa)) + '" height="' + bh + '" fill="' + colr(g) + '" rx="2"/>'; }
            else svg += '<circle data-k="' + k + '" cx="' + X(v) + '" cy="' + (y + rowH / 2) + '" r="' + Math.min(6, rowH / 2.5) + '" fill="' + colr(g) + '"/>';
          });
          if (showLbl(m) && rowH >= 12) svg += T(X(mark === 'bar' ? (tot >= 0 ? p : ng) : tot) + (tot >= 0 ? 4 : -4), y + rowH / 2 + 4, fmtV(tot, pfmt(m)), { size: 10, anchor: tot >= 0 ? 'start' : 'end', ink: 1 });
        });
        hiddenLines(ctx, totals(m)).forEach(function (l) { svg += '<line x1="' + X(l.v) + '" x2="' + X(l.v) + '" y1="' + (top - 4) + '" y2="' + H + '" stroke="' + ACCENT + '" stroke-dasharray="4 3" stroke-width="1.5"/>' + T(X(l.v) + 3, H - 4, l.l + ' ' + fmtV(l.v, pfmt(m)), { size: 10, fill: ACCENT, weight: 600 }); });
      });
      return { html: '<svg class="vz" width="' + Wt + '" height="' + H + '">' + svg + '</svg>', label: label };
    }
    var leftW = 72, nc = cats.length, plotW0 = W - leftW - 10;
    var colW = vm.fit === 'standard' ? Math.max(34, plotW0 / nc) : Math.max(4, plotW0 / nc);
    var innerP = catP[catP.length - 1], maxLbl = innerP ? Math.max.apply(null, cats.map(function (c) { return dimLabel(innerP, c.vals[catP.length - 1]).length; })) : 0;
    var rot = innerP && colW < maxLbl * 6.2 + 6, step = Math.max(1, Math.ceil(12 / colW));
    var lblH = rot ? Math.min(84, maxLbl * 5 + 14) : 20, bottomH = lblH + Math.max(0, catP.length - 1) * 18 + 6;
    var nP = Math.max(1, ms.length), panelH = vm.fit === 'standard' ? 240 : Math.max(120, (H0 - bottomH - 4) / nP - 10);
    var Wt2 = leftW + colW * nc + 10, H2 = nP * (panelH + 10) + bottomH;
    var CX = function (i) { return leftW + colW * i + colW / 2; };
    ms.forEach(function (m, mi) {
      var y0 = mi * (panelH + 10), top = y0 + 30, bot = y0 + panelH, stacked = mark === 'bar', lo, hi;
      if (stacked) { var e = stackExt(m); lo = e[0]; hi = e[1]; }
      else { var vs = gs.map(function (g) { return val(g, m); }).filter(function (v) { return v !== null && v !== undefined; }).map(Number); lo = Math.min.apply(null, [0].concat(vs)); hi = Math.max.apply(null, [0].concat(vs)); }
      (vm.analytics || []).forEach(function (a) { if (a.t === 'const' && isFinite(a.v)) hi = Math.max(hi, Number(a.v)); });
      var ax = nice(lo, hi, Math.max(2, Math.floor((bot - top) / 45))), Y = function (v) { return bot - (v - ax.lo) / (ax.hi - ax.lo) * (bot - top); };
      svg += T(4, y0 + 12, title(m), { weight: 700, ink: 1 });
      ax.ticks.forEach(function (t) { svg += '<line x1="' + leftW + '" x2="' + (Wt2 - 10) + '" y1="' + Y(t) + '" y2="' + Y(t) + '" class="vz-grid"/>' + T(leftW - 6, Y(t) + 3, fmtV(t, pfmt(m)), { anchor: 'end', size: 10 }); });
      svg += '<line x1="' + leftW + '" x2="' + (Wt2 - 10) + '" y1="' + Y(0) + '" y2="' + Y(0) + '" class="vz-axis"/>';
      if (stacked) {
        byCat.forEach(function (a, i) {
          var p = 0, ng = 0, tot = 0, bw = Math.max(1, colW * 0.72);
          a.forEach(function (g) { var v = val(g, m); if (v === null || v === undefined) return; v = Number(v); tot += v; var b0 = v >= 0 ? p : ng + v; if (v >= 0) p += v; else ng += v;
            var ya = Y(b0), yb = Y(b0 + Math.abs(v)); svg += '<rect data-k="' + ctx.mark(g) + '" x="' + (CX(i) - bw / 2) + '" y="' + Math.min(ya, yb) + '" width="' + bw + '" height="' + Math.max(1, Math.abs(ya - yb)) + '" fill="' + colr(g) + '" rx="2"/>'; });
          if (showLbl(m) && colW > 26) svg += T(CX(i), Y(tot >= 0 ? p : ng) - 4, fmtV(tot, pfmt(m)), { anchor: 'middle', size: 10, ink: 1 });
        });
      } else {
        var ser = new Map(); gs.forEach(function (g) { var k = sf.key(g); if (!ser.has(k)) ser.set(k, []); ser.get(k).push(g); });
        ser.forEach(function (arr) {
          arr.sort(function (a, b) { return ci.get(catKey(a)) - ci.get(catKey(b)); });
          var col = colr(arr[0]), pts = arr.filter(function (g) { return val(g, m) !== null && val(g, m) !== undefined; }).map(function (g) { return [CX(ci.get(catKey(g))), Y(Number(val(g, m))), g]; });
          if (mark === 'area' && pts.length) svg += '<path d="M' + pts[0][0] + ',' + Y(0) + ' ' + pts.map(function (p) { return 'L' + p[0] + ',' + p[1]; }).join(' ') + ' L' + pts[pts.length - 1][0] + ',' + Y(0) + 'Z" fill="' + col + '" fill-opacity=".18"/>';
          if (mark !== 'circle') svg += '<polyline points="' + pts.map(function (p) { return p[0] + ',' + p[1]; }).join(' ') + '" fill="none" stroke="' + col + '" stroke-width="2.2" stroke-linejoin="round"/>';
          pts.forEach(function (p) {
            svg += '<circle data-k="' + ctx.mark(p[2]) + '" cx="' + p[0] + '" cy="' + p[1] + '" r="' + (mark === 'circle' ? 5 : pts.length > 40 ? 2.5 : 3.5) + '" fill="' + (mark === 'circle' ? col : 'var(--surface,#fff)') + '" stroke="' + col + '" stroke-width="2"/>';
            if (showLbl(m) && pts.length <= 40) svg += T(p[0], p[1] - 7, fmtV(val(p[2], m), pfmt(m)), { anchor: 'middle', size: 10, ink: 1 });
          });
        });
      }
      var tots = totals(m);
      hiddenLines(ctx, tots).forEach(function (l) { svg += '<line x1="' + leftW + '" x2="' + (Wt2 - 10) + '" y1="' + Y(l.v) + '" y2="' + Y(l.v) + '" stroke="' + ACCENT + '" stroke-dasharray="5 4" stroke-width="1.5"/>' + T(leftW + 6, Y(l.v) - 4, l.l + ' ' + fmtV(l.v, pfmt(m)), { size: 10, fill: ACCENT, weight: 600 }); });
      if ((vm.analytics || []).some(function (a) { return a.t === 'trend'; }) && nc > 2) {
        var tp = tots.map(function (v, x) { return [x, v]; }).filter(function (p) { return p[1] !== null; }), nn = tp.length || 1;
        var mx = tp.reduce(function (s, p) { return s + p[0]; }, 0) / nn, my = tp.reduce(function (s, p) { return s + p[1]; }, 0) / nn, num = 0, den = 0;
        tp.forEach(function (p) { num += (p[0] - mx) * (p[1] - my); den += (p[0] - mx) * (p[0] - mx); }); if (!den) den = 1;
        var b = num / den, a0 = my - b * mx;
        svg += '<line x1="' + CX(0) + '" x2="' + CX(nc - 1) + '" y1="' + Y(a0) + '" y2="' + Y(a0 + b * (nc - 1)) + '" class="vz-trend" stroke-dasharray="2 3" stroke-width="1.5"/>'
          + T(CX(nc - 1), Y(a0 + b * (nc - 1)) - 6, 'Trend ' + (b >= 0 ? '+' : '') + fmtV(b, pfmt(m)) + ' per period', { anchor: 'end', size: 10, weight: 600, ink: 1 });
      }
    });
    var yb = nP * (panelH + 10);
    cats.forEach(function (c, i) {
      catP.forEach(function (p, lineIdx) {
        if (lineIdx === catP.length - 1) {
          if (i % step) return; var s = dimLabel(p, c.vals[lineIdx]);
          svg += rot ? T(CX(i) + 3, yb + 8, s.slice(0, 18), { anchor: 'end', size: 10, rot: -55, ink: 1 }) : T(CX(i), yb + 13, s, { anchor: 'middle', size: 10, ink: 1 });
        } else {
          var prev = cats[i - 1]; if (prev && c.vals.slice(0, lineIdx + 1).every(function (v, j) { return String(prev.vals[j]) === String(v); })) return;
          var y = yb + lblH + (catP.length - 2 - lineIdx) * 18 + 14;
          svg += '<line x1="' + (leftW + colW * i) + '" x2="' + (leftW + colW * i) + '" y1="0" y2="' + (y - 10) + '" class="vz-sep"/>' + T(leftW + colW * i + 4, y, dimLabel(p, c.vals[lineIdx]), { size: 11, weight: 700, ink: 1 });
        }
      });
    });
    return { html: '<svg class="vz" width="' + Wt2 + '" height="' + H2 + '">' + svg + '</svg>', label: label };
  }

  function drawScatter(ctx) {
    var vm = ctx.vm, sh = vm.shelves, val = ctx.val, gs = vm.groups;
    var xm = sh.cols.filter(isM)[0], ym = sh.rows.filter(isM)[0], sm = sh.size.filter(isM)[0], lp = sh.label.filter(function (p) { return !isM(p); }), sf = seriesFn(ctx);
    tableCalcs(ctx, function () { return ''; }, function () { return ''; }, function () { return 0; });
    var W = vm.width || 800, H = (vm.height || 400) - 10, L = 72, B = 36, Tp = 10, R = 16;
    var pts = gs.filter(function (g) { return val(g, xm) !== null && val(g, ym) !== null; });
    var xs = pts.map(function (g) { return Number(val(g, xm)); }), ys = pts.map(function (g) { return Number(val(g, ym)); });
    var ax = nice(Math.min.apply(null, [0].concat(xs)), Math.max.apply(null, [1].concat(xs))), ay = nice(Math.min.apply(null, [0].concat(ys)), Math.max.apply(null, [1].concat(ys)));
    var X = function (v) { return L + (v - ax.lo) / (ax.hi - ax.lo) * (W - L - R); }, Y = function (v) { return H - B - (v - ay.lo) / (ay.hi - ay.lo) * (H - B - Tp); };
    var ss = sm ? pts.map(function (g) { return Number(val(g, sm)) || 0; }) : [], smin = Math.min.apply(null, ss.concat([0])), smax = Math.max.apply(null, ss.concat([1]));
    var cmv = sf.cm ? pts.map(function (g) { return Number(val(g, sf.cm)) || 0; }) : [], cmLo = Math.min.apply(null, cmv.concat([0])), cmHi = Math.max.apply(null, cmv.concat([1]));
    var s = '';
    ax.ticks.forEach(function (t) { s += '<line x1="' + X(t) + '" x2="' + X(t) + '" y1="' + Tp + '" y2="' + (H - B) + '" class="vz-grid"/>' + T(X(t), H - B + 14, fmtV(t, pfmt(xm)), { anchor: 'middle', size: 10 }); });
    ay.ticks.forEach(function (t) { s += '<line x1="' + L + '" x2="' + (W - R) + '" y1="' + Y(t) + '" y2="' + Y(t) + '" class="vz-grid"/>' + T(L - 6, Y(t) + 3, fmtV(t, pfmt(ym)), { anchor: 'end', size: 10 }); });
    s += T((L + W) / 2, H - 4, title(xm), { anchor: 'middle', weight: 700, ink: 1 }) + T(14, (H - B) / 2, title(ym), { anchor: 'middle', weight: 700, rot: -90, ink: 1 });
    pts.forEach(function (g) {
      var r = sm ? 4 + 12 * Math.sqrt(smax > smin ? ((Number(val(g, sm)) || 0) - smin) / (smax - smin) : 0.5) : 6;
      var col = sf.cp ? ctx.color(g.v[sf.cp.id]) : sf.cm ? seq(Number(val(g, sf.cm)) || 0, cmLo, cmHi) : COLORS[0];
      s += '<circle data-k="' + ctx.mark(g) + '" cx="' + X(Number(val(g, xm))) + '" cy="' + Y(Number(val(g, ym))) + '" r="' + r + '" fill="' + col + '" fill-opacity=".75" stroke="var(--surface,#fff)"/>';
      if (lp.length && pts.length <= 80) s += T(X(Number(val(g, xm))) + r + 3, Y(Number(val(g, ym))) + 3, lp.map(function (p) { return dimLabel(p, g.v[p.id]); }).join(' · '), { size: 10, ink: 1 });
    });
    if ((vm.analytics || []).some(function (a) { return a.t === 'trend'; }) && pts.length > 2) {
      var n = xs.length, mx = xs.reduce(function (a, b) { return a + b; }, 0) / n, my = ys.reduce(function (a, b) { return a + b; }, 0) / n, num = 0, den = 0;
      xs.forEach(function (x, i) { num += (x - mx) * (ys[i] - my); den += (x - mx) * (x - mx); });
      var b = den ? num / den : 0, a0 = my - b * mx, x1 = Math.min.apply(null, xs), x2 = Math.max.apply(null, xs);
      s += '<line x1="' + X(x1) + '" x2="' + X(x2) + '" y1="' + Y(a0 + b * x1) + '" y2="' + Y(a0 + b * x2) + '" class="vz-trend" stroke-dasharray="3 3" stroke-width="1.5"/>';
    }
    ctx.nMarks = pts.length;
    return { html: '<svg class="vz" width="' + W + '" height="' + H + '">' + s + '</svg>', label: 'Scatter' };
  }

  function drawPie(ctx) {
    var vm = ctx.vm, sh = vm.shelves, all = [].concat(sh.cols, sh.rows, sh.color, sh.size, sh.label, sh.tooltip, sh.detail);
    var D0 = sh.color.filter(function (p) { return !isM(p); })[0] || all.filter(function (p) { return !isM(p); })[0];
    var M0 = sh.size.filter(isM)[0] || sh.label.filter(isM)[0] || all.filter(isM)[0];
    if (!D0 || !M0) return { html: '<div class="vz-empty">A pie chart requires a dimension on Color and a measure on Size.</div>', label: 'Pie' };
    // One slice per value of D0: the caller asks the source for exactly that grouping (no double counting).
    var by = new Map();
    vm.groups.forEach(function (g) { var k = JSON.stringify(g.v[D0.id]), e = by.get(k); if (!e) { e = { g: g, v: 0 }; by.set(k, e); } e.v += Number(g.m[M0.id]) || 0; });
    var sl = Array.from(by.values()).sort(function (a, b) { return b.v - a.v; });
    var tot = sl.reduce(function (s, x) { return s + Math.max(0, x.v); }, 0), H = Math.min((vm.height || 400) - 10, 420), lgW = 58 + 6.2 * Math.max.apply(null, sl.slice(0, 18).map(function (x) { return (dimLabel(D0, x.g.v[D0.id]) + ' — ' + fmtV(Math.max(0, x.v), pfmt(M0))).length; }).concat([0])), R = Math.max(54, Math.min(H / 2 - 20, ((vm.width || 800) - 34 - lgW) / 2)), cx = R + 30, cy = H / 2, a = -Math.PI / 2, s = '';
    sl.forEach(function (x, i) {
      var v = Math.max(0, x.v), angle = tot ? v / tot * 2 * Math.PI : 0, a2 = a + angle, big = angle > Math.PI ? 1 : 0, col = ctx.color(x.g.v[D0.id]);
      var P = function (r, t) { return (cx + r * Math.cos(t)).toFixed(1) + ',' + (cy + r * Math.sin(t)).toFixed(1); };
      if (angle >= 2 * Math.PI - 1e-6) s += '<circle data-k="' + ctx.mark(x.g) + '" cx="' + cx + '" cy="' + cy + '" r="' + (R * 0.775) + '" fill="none" stroke="' + col + '" stroke-width="' + (R * 0.45) + '"/>';
      else s += '<path data-k="' + ctx.mark(x.g) + '" d="M' + P(R, a) + ' A' + R + ',' + R + ' 0 ' + big + ' 1 ' + P(R, a2) + ' L' + P(R * 0.55, a2) + ' A' + (R * 0.55) + ',' + (R * 0.55) + ' 0 ' + big + ' 0 ' + P(R * 0.55, a) + 'Z" fill="' + col + '" stroke="var(--surface,#fff)" stroke-width="2"/>';
      if (angle > 0.25) s += T(cx + R * 0.78 * Math.cos(a + angle / 2), cy + R * 0.78 * Math.sin(a + angle / 2) + 4, (v / tot * 100).toFixed(0) + '%', { anchor: 'middle', fill: '#fff', weight: 700, size: 11 });
      if (i < 18) s += '<rect x="' + (cx + R + 40) + '" y="' + (20 + i * 22) + '" width="11" height="11" rx="2" fill="' + col + '"/>' + T(cx + R + 58, 30 + i * 22, dimLabel(D0, x.g.v[D0.id]) + ' — ' + fmtV(v, pfmt(M0)), { ink: 1 });
      a = a2;
    });
    s += T(cx, cy - 2, fmtV(tot, pfmt(M0)), { anchor: 'middle', size: 18, weight: 800, ink: 1 }) + T(cx, cy + 16, M0.label, { anchor: 'middle', size: 10 });
    ctx.nMarks = sl.length;
    return { html: '<svg class="vz" width="' + Math.min(cx + R + 320, Math.max(vm.width || 800, cx + R + lgW)) + '" height="' + H + '">' + s + '</svg>', label: 'Pie' };
  }

  function drawKpi(ctx) {
    var g = ctx.vm.groups[0];
    tableCalcs(ctx, function () { return ''; }, function () { return ''; }, function () { return 0; });
    ctx.nMarks = ctx.ms.length;
    var k = ctx.mark(g);
    return { html: '<div class="vz-kpis">' + ctx.ms.map(function (m) { return '<div class="vz-kpi" data-k="' + k + '"><div class="l">' + esc(title(m)) + '</div><div class="v">' + fmtV(ctx.val(g, m), pfmt(m)) + '</div></div>'; }).join('') + '</div>', label: 'Big number' };
  }

  function drawTable(ctx) {
    var vm = ctx.vm, sh = vm.shelves, gs = vm.groups, val = ctx.val;
    var rowP = sh.rows.filter(function (p) { return !isM(p); }).concat(sh.detail.filter(function (p) { return !isM(p); })), colP = sh.cols.filter(function (p) { return !isM(p); });
    var cellM = sh.label.filter(isM); if (!cellM.length) cellM = sh.color.filter(isM); if (!cellM.length) cellM = sh.size.filter(isM); if (!cellM.length) cellM = ctx.ms;
    var colorM = sh.color.filter(isM)[0] || (vm.mark === 'square' ? cellM[0] : null);
    var rcats = catOrder(gs, rowP, cellM[0], val), ccats = catOrder(gs, colP, cellM[0], val);
    var rk = function (g) { return JSON.stringify(rowP.map(function (p) { return g.v[p.id]; })); }, ck = function (g) { return JSON.stringify(colP.map(function (p) { return g.v[p.id]; })); };
    var cIdx = new Map(ccats.map(function (c, i) { return [c.k, i]; }));
    tableCalcs(ctx, ck, rk, function (g) { return cIdx.get(ck(g)); });
    var map = new Map(); gs.forEach(function (g) { map.set(rk(g) + '|' + ck(g), g); });
    var cvs = colorM ? gs.map(function (g) { return Number(val(g, colorM)); }).filter(function (v) { return isFinite(v); }) : [], clo = Math.min.apply(null, cvs.concat([0])), cMax = Math.max.apply(null, cvs.concat([1]));
    var measAsCols = !colP.length && cellM.length > 1, MAXR = 500;
    var h = '<table class="vz-xt"><thead>';
    if (colP.length) colP.forEach(function (p, lineIdx) {
      h += '<tr>' + rowP.map(function (rp) { return '<th class="rh">' + (lineIdx === colP.length - 1 ? esc(rp.label) : '') + '</th>'; }).join('');
      var i = 0;
      while (i < ccats.length) { var j = i + 1; while (j < ccats.length && ccats[j].vals.slice(0, lineIdx + 1).every(function (v, x) { return String(ccats[i].vals[x]) === String(v); })) j++; h += '<th colspan="' + (j - i) + '">' + esc(dimLabel(p, ccats[i].vals[lineIdx])) + '</th>'; i = j; }
      h += '</tr>';
    });
    else h += '<tr>' + rowP.map(function (p) { return '<th class="rh">' + esc(p.label) + '</th>'; }).join('') + (measAsCols ? cellM.map(function (m) { return '<th>' + esc(title(m)) + '</th>'; }).join('') : '<th>' + (cellM[0] ? esc(title(cellM[0])) : '') + '</th>') + '</tr>';
    h += '</thead><tbody>';
    function cell(g, ms) {
      if (!g) return '<td></td>';
      var cv = colorM ? Number(val(g, colorM)) : null, bg = colorM && isFinite(cv) ? seq(cv, clo, cMax) : '', dark = colorM && isFinite(cv) && (cv - clo) / ((cMax - clo) || 1) > 0.55;
      return '<td data-k="' + ctx.mark(g) + '" style="' + (bg ? 'background:' + bg + ';' : '') + (dark ? 'color:#fff;' : '') + '">' + (ms.length ? ms.map(function (m) { return fmtV(val(g, m), pfmt(m)); }).join('<br>') : 'Abc') + '</td>';
    }
    rcats.slice(0, MAXR).forEach(function (r, ri) {
      h += '<tr>' + rowP.map(function (p, i) { var prev = rcats[ri - 1], same = prev && r.vals.slice(0, i + 1).every(function (v, j) { return String(prev.vals[j]) === String(v); }); return '<td class="rh">' + (same ? '' : esc(dimLabel(p, r.vals[i]))) + '</td>'; }).join('');
      if (measAsCols) { var g = map.get(r.k + '|' + JSON.stringify([])); h += cellM.map(function (m) { return cell(g, [m]); }).join(''); }
      else h += ccats.map(function (c) { return cell(map.get(r.k + '|' + c.k), cellM); }).join('');
      h += '</tr>';
    });
    if (vm.totals && rowP.length && vm.grand) {
      h += '<tr class="tot"><td class="rh" colspan="' + rowP.length + '">Grand total</td>';
      if (measAsCols || !colP.length) h += cellM.map(function (m) { return '<td>' + (m.calc ? '' : fmtV(vm.grand.m[m.id], pfmt(m))) + '</td>'; }).join('');
      else ccats.forEach(function (c) { var t = (vm.grand.byCol || {})[c.k] || {}; h += '<td>' + cellM.map(function (m) { return m.calc ? '' : fmtV(t[m.id], pfmt(m)); }).join('<br>') + '</td>'; });
      h += '</tr>';
    }
    h += '</tbody></table>';
    if (rcats.length > MAXR) h += '<div class="vz-note">Showing ' + MAXR + ' of ' + rcats.length + ' rows. Apply a filter, or download the CSV file for all rows.</div>';
    ctx.nMarks = gs.length;
    return { html: h, label: colorM ? 'Highlight table' : 'Text table' };
  }

  /** Tooltip content for a mark. */
  function tooltip(vm, g) {
    var sh = vm.shelves, all = [].concat(sh.cols, sh.rows, sh.color, sh.size, sh.label, sh.tooltip, sh.detail), seen = new Set(), h = '';
    all.filter(function (p) { return !isM(p); }).forEach(function (p) { var k = p.id; if (seen.has(k) || !(p.id in g.v)) return; seen.add(k); h += '<div><span>' + esc(p.label) + '</span><b>' + esc(dimLabel(p, g.v[p.id])) + '</b></div>'; });
    all.filter(isM).forEach(function (p) { if (seen.has(p.id)) return; seen.add(p.id); var v = p.calc ? (g.c || {})[p.id] : g.m[p.id]; h += '<div><span>' + esc(title(p)) + '</span><b>' + fmtV(v, pfmt(p)) + '</b></div>'; });
    return h;
  }
  /** Stylesheet the page includes once (uses the page's theme variables, with fallbacks for standalone pages). */
  var CSS = '.vz text{font-family:inherit}.vz-ink{fill:var(--text,#16123F)}.vz-mu{fill:var(--muted,#7a849c)}.vz-grid{stroke:var(--line,#eceef4)}.vz-axis{stroke:var(--muted,#b9bdcc);stroke-opacity:.6}'
    + '.vz-sep{stroke:var(--line,#d5d8e3)}.vz-trend{stroke:var(--text,#16123F)}.vz [data-k]{cursor:pointer}.vz [data-k]:hover{opacity:.82}'
    + '.vz-legend{display:flex;gap:10px;flex-wrap:wrap;font-size:12px;color:var(--muted,#7a849c);align-items:center}.vz-legend i{display:inline-block;width:10px;height:10px;border-radius:2px;margin-right:4px;vertical-align:-1px}'
    + '.vz-grad{display:inline-block;width:90px;height:10px;border-radius:3px;background:linear-gradient(90deg,rgb(228,225,252),rgb(76,63,224))}'
    + '.vz-xt{border-collapse:collapse;font-size:12.5px}.vz-xt th,.vz-xt td{border:1px solid var(--line,#e3e6ef);padding:4px 9px;text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums}'
    + '.vz-xt th{background:var(--surface-2,#f8f9fc);font-weight:600;text-align:center}.vz-xt .rh{text-align:left;font-weight:600;background:var(--surface-2,#fbfbfe)}.vz-xt tr.tot td{font-weight:700;border-top:2px solid var(--line,#e3e6ef)}'
    + '.vz-xt td[data-k]{cursor:pointer}.vz-xt td[data-k]:hover{outline:2px solid var(--brand,#4C3FE0);outline-offset:-2px}'
    + '.vz-kpis{display:flex;gap:16px;flex-wrap:wrap;padding:12px 4px}.vz-kpi{border:1px solid var(--line,#e3e6ef);border-radius:10px;padding:16px 20px;min-width:180px;cursor:pointer}'
    + '.vz-kpi .l{color:var(--muted,#7a849c);font-size:12px}.vz-kpi .v{font-size:30px;font-weight:800;margin-top:4px}.vz-empty,.vz-note{color:var(--muted,#7a849c);padding:12px 2px;font-size:12.5px}';

  return { VERSION: 1, COLORS: COLORS, CSS: CSS, render: render, resolve: resolve, tooltip: tooltip, fmt: fmtV, pfmt: pfmt, dimLabel: dimLabel, title: title, esc: esc };
});
