/* Dixi chart library — pure functions that return SVG / HTML strings, plus the chart-type
 * REGISTRY. The registry is the single source of truth for: the builder's «Add chart» menu, the
 * renderer, the downloaded HTML, and (later) the MCP tools that list and recommend chart types.
 * Adding a chart type = one renderer function + one registry entry.
 *
 * Rules:
 *  - Every renderer is pure: same input → same string. No DOM access, no globals read.
 *  - Charts only DRAW. Metrics are defined once in the dashboard spec, never inside a chart.
 *  - Sample data is fictional («Harbor Lane Market»).
 *
 * Works in the browser (window.DixiCharts) and in Node (require) — the server reads the registry
 * to validate dashboards. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.DixiCharts = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var COLORS = ['#4C3FE0', '#FF6A3D', '#1f9d63', '#e0a100', '#7B70FF', '#3aa3c9', '#8a94ad'];
  var INK = '#16123F', MUTED = '#7a849c', GRID = '#e6e9f1';

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  /** Compact number: 1.28M, 85.6K, 23.6 */
  function fmt(v, kind) {
    if (v == null || isNaN(v)) return '—';
    if (kind === 'pct') return (v * 100).toFixed(1) + '%';
    var a = Math.abs(v), s = v < 0 ? '-' : '', pre = kind === 'money' ? '$' : '';
    if (a >= 1e9) return s + pre + (a / 1e9).toFixed(2) + 'B';
    if (a >= 1e6) return s + pre + (a / 1e6).toFixed(2) + 'M';
    if (a >= 1e3) return s + pre + (a / 1e3).toFixed(1) + 'K';
    return s + pre + (Math.round(a * 10) / 10);
  }
  /** Round an axis maximum up to a readable step (1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10 × 10^k),
   *  so the tallest bar fills most of the chart instead of half of it. */
  function niceMax(v) {
    if (v <= 0) return 1;
    var p = Math.pow(10, Math.floor(Math.log10(v))), n = v / p;
    var steps = [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10];
    for (var i = 0; i < steps.length; i++) if (n <= steps[i] + 1e-9) return steps[i] * p;
    return 10 * p;
  }
  /** Round an axis minimum down to the same kind of step (for charts that need not start at zero). */
  function niceMin(v) {
    if (v <= 0) return 0;
    var p = Math.pow(10, Math.floor(Math.log10(v)));
    return Math.floor(v / p * 2) / 2 * p;
  }
  function svg(w, h, body) {
    return '<svg class="dx-svg" width="' + w + '" height="' + h + '" viewBox="0 0 ' + w + ' ' + h
      + '" xmlns="http://www.w3.org/2000/svg" font-family="system-ui,Segoe UI,sans-serif">' + body + '</svg>';
  }
  function text(x, y, s, o) {
    o = o || {};
    return '<text x="' + x + '" y="' + y + '" font-size="' + (o.size || 11) + '" fill="' + (o.fill || MUTED)
      + '" text-anchor="' + (o.anchor || 'start') + '"' + (o.weight ? ' font-weight="' + o.weight + '"' : '') + '>' + esc(s) + '</text>';
  }

  /* ── fictional sample data ─────────────────────────────────────────────── */
  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  /** @type {any} rows of mixed text and numbers */
  var SAMPLE = {
    regions: [['North', 412e3], ['South', 368e3], ['East', 297e3], ['West', 251e3], ['Central', 188e3]],
    months: MONTHS.map(function (m, i) { return [m, 820e3 + 60e3 * Math.sin(i / 1.7) + i * 22e3, 760e3 + 50e3 * Math.cos(i / 2.1) + i * 15e3]; }),
    mix: [['Fresh', 0.38], ['Grocery', 0.27], ['Household', 0.17], ['Beverage', 0.12], ['Other', 0.06]],
    bridge: [['Last year', 1180e3, 'total'], ['Volume', 96e3], ['Price', 41e3], ['Mix', -22e3], ['Shrinkage', -35e3], ['This year', 1260e3, 'total']],
    table: [['North', 412e3, 0.241, 0.064], ['South', 368e3, 0.236, 0.041], ['East', 297e3, 0.229, -0.012], ['West', 251e3, 0.244, 0.083], ['Central', 188e3, 0.219, 0.025]],
  };

  /* ── renderers: o = { w, h } (pixels of the chart area) ────────────────── */
  /** Sample value for a KPI card, picked from its title so a template's six cards do not all read «$1.28M». */
  function kpiSample(title) {
    var t = String(title || 'Net sales'), hsh = 0;
    for (var i = 0; i < t.length; i++) hsh = (hsh * 31 + t.charCodeAt(i)) >>> 0;
    var r = (hsh % 1000) / 1000, titleLow = t.toLowerCase();
    if (/(%|rate|margin|share|score|conversion|attainment|utili[sz]ation|churn|attrition)/.test(titleLow)) return { v: fmt(0.12 + r * 0.6, 'pct'), d: (r > 0.4 ? '▲ ' : '▼ ') + (0.3 + r * 3).toFixed(1) + ' pt', up: r > 0.4 };
    if (/(orders|customers|units|items|deals|visits|sessions|employees|headcount|tickets|calls|users|leads|count|#|days)/.test(titleLow)) return { v: fmt(800 + r * 90000), d: (r > 0.35 ? '▲ ' : '▼ ') + (1 + r * 12).toFixed(1) + '%', up: r > 0.35 };
    return { v: fmt(0.2e6 + r * 4.8e6, 'money'), d: (r > 0.3 ? '▲ ' : '▼ ') + (1 + r * 9).toFixed(1) + '%', up: r > 0.3 };
  }
  function kpi(o, block) {
    var k = kpiSample(block && block.title), label = (block && block.title) || 'Net sales';
    var w = o.w, h = o.h, pts = SAMPLE.months.map(function (m) { return m[1]; });
    var mx = Math.max.apply(null, pts), mn = Math.min.apply(null, pts);
    var sw = w - 24, sh = Math.max(16, h * 0.28), sy = h - sh - 8;
    var d = pts.map(function (v, i) { return (i ? 'L' : 'M') + (12 + i * sw / (pts.length - 1)).toFixed(1) + ',' + (sy + sh - (v - mn) / (mx - mn) * sh).toFixed(1); }).join('');
    var big = Math.max(18, Math.min(40, h * 0.26, w * 0.16));
    return svg(w, h, text(12, 18, label, { size: 12 })
      + text(12, 18 + big + 4, k.v, { size: big, fill: INK, weight: 700 })
      + text(12, 18 + big + 22, k.d + ' vs last year', { size: 11, fill: k.up ? '#1f9d63' : '#d64545', weight: 600 })
      + (h > 110 ? '<path d="' + d + '" fill="none" stroke="' + COLORS[0] + '" stroke-width="2"/>' : ''));
  }
  function axesY(w, h, pad, max, kind, min) {
    var s = '', low = min || 0;
    for (var i = 0; i <= 4; i++) {
      var y = pad.t + (h - pad.t - pad.b) * (1 - i / 4);
      s += '<line x1="' + pad.l + '" x2="' + (w - pad.r) + '" y1="' + y + '" y2="' + y + '" stroke="' + GRID + '"/>'
        + text(pad.l - 6, y + 4, fmt(low + (max - low) * i / 4, kind), { anchor: 'end', size: 10 });
    }
    return s;
  }
  function bar(o) {
    var w = o.w, h = o.h, rows = SAMPLE.regions, pad = { t: 10, r: 10, b: 22, l: 46 };
    var max = niceMax(Math.max.apply(null, rows.map(function (r) { return r[1]; })));
    var bw = (w - pad.l - pad.r) / rows.length, s = axesY(w, h, pad, max, 'money');
    rows.forEach(function (r, i) {
      var bh = (h - pad.t - pad.b) * r[1] / max, x = pad.l + i * bw + bw * 0.18;
      s += '<rect x="' + x.toFixed(1) + '" y="' + (h - pad.b - bh).toFixed(1) + '" width="' + (bw * 0.64).toFixed(1) + '" height="' + bh.toFixed(1) + '" rx="3" fill="' + COLORS[i === 0 ? 1 : 0] + '"/>'
        + text(pad.l + i * bw + bw / 2, h - 6, r[0], { anchor: 'middle', size: 10 });
    });
    return svg(w, h, s);
  }
  function hbar(o) {
    var w = o.w, h = o.h, rows = SAMPLE.regions, pad = { t: 6, r: 56, b: 6, l: 64 };
    var max = Math.max.apply(null, rows.map(function (r) { return r[1]; }));
    var rh = (h - pad.t - pad.b) / rows.length, s = '';
    rows.forEach(function (r, i) {
      var bw = (w - pad.l - pad.r) * r[1] / max, y = pad.t + i * rh + rh * 0.2;
      s += text(pad.l - 8, y + rh * 0.42, r[0], { anchor: 'end', size: 11, fill: INK })
        + '<rect x="' + pad.l + '" y="' + y.toFixed(1) + '" width="' + bw.toFixed(1) + '" height="' + (rh * 0.6).toFixed(1) + '" rx="3" fill="' + COLORS[0] + '"/>'
        + text(pad.l + bw + 6, y + rh * 0.42, fmt(r[1], 'money'), { size: 10 });
    });
    return svg(w, h, s);
  }
  function series(o, mode) {
    var w = o.w, h = o.h, rows = SAMPLE.months, pad = { t: 22, r: 10, b: 22, l: 46 };
    var max = niceMax(Math.max.apply(null, rows.map(function (r) { return mode === 'stacked' ? r[1] + r[2] : Math.max(r[1], r[2]); })));
    var iw = w - pad.l - pad.r, ih = h - pad.t - pad.b, n = rows.length;
    var X = function (i) { return pad.l + (mode === 'stacked' || mode === 'combo' ? (i + 0.5) * iw / n : i * iw / (n - 1)); };
    var Y = function (v) { return pad.t + ih * (1 - v / max); };
    var s = axesY(w, h, pad, max, 'money');
    if (mode === 'stacked' || mode === 'combo') {
      var bw = iw / n * 0.62;
      rows.forEach(function (r, i) {
        var x = X(i) - bw / 2;
        s += '<rect x="' + x.toFixed(1) + '" y="' + Y(r[1]).toFixed(1) + '" width="' + bw.toFixed(1) + '" height="' + (ih * r[1] / max).toFixed(1) + '" fill="' + COLORS[0] + '"/>';
        if (mode === 'stacked') s += '<rect x="' + x.toFixed(1) + '" y="' + Y(r[1] + r[2]).toFixed(1) + '" width="' + bw.toFixed(1) + '" height="' + (ih * r[2] / max).toFixed(1) + '" fill="' + COLORS[4] + '"/>';
      });
    }
    var line = function (k, c, dash) {
      return '<path d="' + rows.map(function (r, i) { return (i ? 'L' : 'M') + X(i).toFixed(1) + ',' + Y(r[k]).toFixed(1); }).join('')
        + '" fill="none" stroke="' + c + '" stroke-width="2"' + (dash ? ' stroke-dasharray="4 3"' : '') + '/>';
    };
    if (mode === 'area') {
      s += '<path d="M' + X(0) + ',' + Y(0) + rows.map(function (r, i) { return 'L' + X(i).toFixed(1) + ',' + Y(r[1]).toFixed(1); }).join('') + 'L' + X(n - 1) + ',' + Y(0) + 'Z" fill="' + COLORS[0] + '" fill-opacity=".18"/>' + line(1, COLORS[0]);
    } else if (mode === 'line') {
      s += line(1, COLORS[0]) + line(2, COLORS[6], true);
    } else if (mode === 'combo') {
      s += line(2, COLORS[1]);
    }
    rows.forEach(function (r, i) { if (n <= 12 && (iw / n > 26 || i % 2 === 0)) s += text(X(i), h - 6, r[0], { anchor: 'middle', size: 10 }); });
    var leg = mode === 'stacked' ? [['In store', COLORS[0]], ['Online', COLORS[4]]]
      : mode === 'line' ? [['This year', COLORS[0]], ['Last year', COLORS[6]]]
      : mode === 'combo' ? [['Net sales', COLORS[0]], ['Target', COLORS[1]]] : [['Net sales', COLORS[0]]];
    var lx = pad.l;
    leg.forEach(function (l) { s += '<rect x="' + lx + '" y="6" width="10" height="10" rx="2" fill="' + l[1] + '"/>' + text(lx + 14, 15, l[0], { size: 10 }); lx += 18 + l[0].length * 6; });
    return svg(w, h, s);
  }
  function donut(o) {
    var w = o.w, h = o.h, r = Math.max(20, Math.min(h / 2 - 8, w * 0.28)), cx = r + 12, cy = h / 2, a = -Math.PI / 2, s = '';
    SAMPLE.mix.forEach(function (m, i) {
      var b = a + m[1] * Math.PI * 2, big = m[1] > 0.5 ? 1 : 0;
      var p = function (ang, rr) { return (cx + rr * Math.cos(ang)).toFixed(1) + ',' + (cy + rr * Math.sin(ang)).toFixed(1); };
      s += '<path d="M' + p(a, r) + 'A' + r + ',' + r + ' 0 ' + big + ' 1 ' + p(b, r) + 'L' + p(b, r * 0.6) + 'A' + (r * 0.6) + ',' + (r * 0.6) + ' 0 ' + big + ' 0 ' + p(a, r * 0.6) + 'Z" fill="' + COLORS[i % COLORS.length] + '"/>';
      a = b;
    });
    var lx = cx + r + 16, legendY = Math.max(14, cy - SAMPLE.mix.length * 9);
    SAMPLE.mix.forEach(function (m, i) {
      if (lx + 60 > w) return;
      s += '<rect x="' + lx + '" y="' + (legendY + i * 18 - 9) + '" width="10" height="10" rx="2" fill="' + COLORS[i % COLORS.length] + '"/>'
        + text(lx + 15, legendY + i * 18, m[0] + ' · ' + Math.round(m[1] * 100) + '%', { size: 11, fill: INK });
    });
    return svg(w, h, s);
  }
  function waterfall(o) {
    var w = o.w, h = o.h, rows = SAMPLE.bridge, pad = { t: 10, r: 10, b: 22, l: 46 };
    // A bridge does not start at zero: the drivers are small next to the totals, and a zero baseline
    // would flatten them into slivers. The axis starts a little below the lowest running value.
    var lows = [], r0 = 0;
    rows.forEach(function (r) { r0 = r[2] === 'total' ? r[1] : r0 + r[1]; lows.push(r0); });
    var low = niceMin(Math.min.apply(null, lows) * 0.9), max = niceMax(Math.max.apply(null, lows) * 1.02);
    var iw = w - pad.l - pad.r, ih = h - pad.t - pad.b, bw = iw / rows.length;
    var Y = function (v) { return pad.t + ih * (1 - (Math.max(v, low) - low) / (max - low)); }, s = axesY(w, h, pad, max, 'money', low), run = 0;
    rows.forEach(function (r, i) {
      var from, to, c;
      if (r[2] === 'total') { from = 0; to = r[1]; run = r[1]; c = COLORS[0]; }
      else { from = run; to = run + r[1]; run = to; c = r[1] >= 0 ? '#1f9d63' : '#d64545'; }
      var y1 = Y(Math.max(from, to)), y2 = Y(Math.min(from, to));
      s += '<rect x="' + (pad.l + i * bw + bw * 0.15).toFixed(1) + '" y="' + y1.toFixed(1) + '" width="' + (bw * 0.7).toFixed(1) + '" height="' + Math.max(1, y2 - y1).toFixed(1) + '" fill="' + c + '"/>'
        + text(pad.l + i * bw + bw / 2, h - 6, r[0], { anchor: 'middle', size: 9 });
    });
    return svg(w, h, s);
  }
  function table(o) {
    var head = ['Region', 'Net sales', 'Margin', 'vs LY'];
    var rows = SAMPLE.table.slice(0, Math.max(1, Math.floor((o.h - 30) / 28)));
    return '<table class="dx-table"><thead><tr>' + head.map(function (x, i) { return '<th' + (i ? ' class="n"' : '') + '>' + x + '</th>'; }).join('') + '</tr></thead><tbody>'
      + rows.map(function (r) {
        return '<tr><td>' + esc(r[0]) + '</td><td class="n">' + fmt(r[1], 'money') + '</td><td class="n">' + fmt(r[2], 'pct') + '</td>'
          + '<td class="n" style="color:' + (r[3] >= 0 ? '#1f9d63' : '#d64545') + '">' + (r[3] >= 0 ? '▲ ' : '▼ ') + fmt(Math.abs(r[3]), 'pct') + '</td></tr>';
      }).join('') + '</tbody></table>';
  }
  function note(o, block) {
    var t = (block && block.meta && block.meta.note) || 'Add commentary, definitions or next steps here.';
    return '<div class="dx-note">' + esc(t) + '</div>';
  }

  /* ── the registry ──────────────────────────────────────────────────────── */
  /* ── layout blocks and more chart types (added for the template library) ── */
  function header(o, block) {
    var tabs = String((block && block.meta && block.meta.note) || 'Overview · Details').split(/\s*[·|,]\s*/).filter(Boolean);
    return '<div class="dx-hdr"><div class="dx-hdr-t">' + esc((block && block.title) || 'Dashboard title') + '</div>'
      + '<div class="dx-tabs">' + tabs.map(function (t, i) { return '<span class="' + (i ? '' : 'on') + '">' + esc(t) + '</span>'; }).join('') + '</div></div>';
  }
  function filter(o, block) {
    var label = (block && block.title) || 'Filter';
    return '<div class="dx-filter"><span class="dx-fl">' + esc(label) + '</span><span class="dx-fv">All <b>▾</b></span></div>';
  }
  function gauge(o) {
    var w = o.w, h = o.h, r = Math.max(24, Math.min(w / 2 - 12, h - 34)), cx = w / 2, cy = Math.min(h - 18, r + 14), v = 0.72, t = 0.8;
    var pt = function (f, rr) { var a = Math.PI * (1 - f); return (cx + rr * Math.cos(a)).toFixed(1) + ',' + (cy - rr * Math.sin(a)).toFixed(1); };
    var arc = function (f0, f1, c) { return '<path d="M' + pt(f0, r) + 'A' + r + ',' + r + ' 0 0 1 ' + pt(f1, r) + '" fill="none" stroke="' + c + '" stroke-width="' + Math.max(8, r * 0.22).toFixed(0) + '"/>'; };
    return svg(w, h, arc(0, 1, '#e6e9f2') + arc(0, v, COLORS[0])
      + '<line x1="' + pt(t, r * 0.62).split(',')[0] + '" y1="' + pt(t, r * 0.62).split(',')[1] + '" x2="' + pt(t, r * 1.18).split(',')[0] + '" y2="' + pt(t, r * 1.18).split(',')[1] + '" stroke="' + COLORS[1] + '" stroke-width="2.5"/>'
      + text(cx, cy - 4, '72%', { anchor: 'middle', size: Math.max(16, r * 0.38), fill: INK, weight: 700 })
      + text(cx, cy + 14, 'target 80%', { anchor: 'middle', size: 11 }));
  }
  function funnel(o) {
    var w = o.w, h = o.h, /** @type {[string, number][]} */ st = [['Visits', 48200], ['Product views', 21900], ['Add to cart', 6400], ['Checkout', 3100], ['Orders', 2240]];
    var rh = (h - 8) / st.length, s = '', lw = Math.min(110, w * 0.32);
    st.forEach(function (x, i) {
      var bw = (w - lw - 60) * x[1] / st[0][1], y = 4 + i * rh, cx = lw + (w - lw - 60) / 2;
      s += text(lw - 8, y + rh * 0.58, x[0], { anchor: 'end', size: 11, fill: INK })
        + '<rect x="' + (cx - bw / 2).toFixed(1) + '" y="' + (y + rh * 0.12).toFixed(1) + '" width="' + bw.toFixed(1) + '" height="' + (rh * 0.76).toFixed(1) + '" rx="3" fill="' + COLORS[0] + '" fill-opacity="' + (1 - i * 0.13).toFixed(2) + '"/>'
        + text(w - 6, y + rh * 0.58, i ? Math.round(x[1] / st[i - 1][1] * 100) + '%' : fmt(x[1]), { anchor: 'end', size: 10 });
    });
    return svg(w, h, s);
  }
  function bullet(o) {
    var w = o.w, h = o.h, /** @type {[string, number][]} */ rows = [['North', 0.94], ['South', 1.08], ['East', 0.81], ['West', 1.02], ['Central', 0.73]];
    var pad = { l: 64, r: 44 }, rh = (h - 8) / rows.length, s = '', iw = w - pad.l - pad.r, max = 1.2;
    rows.forEach(function (r, i) {
      var y = 4 + i * rh;
      s += text(pad.l - 8, y + rh * 0.6, r[0], { anchor: 'end', size: 11, fill: INK })
        + '<rect x="' + pad.l + '" y="' + (y + rh * 0.2).toFixed(1) + '" width="' + iw.toFixed(1) + '" height="' + (rh * 0.6).toFixed(1) + '" fill="#eef0f6"/>'
        + '<rect x="' + pad.l + '" y="' + (y + rh * 0.32).toFixed(1) + '" width="' + (iw * Math.min(r[1], max) / max).toFixed(1) + '" height="' + (rh * 0.36).toFixed(1) + '" fill="' + (r[1] >= 1 ? '#1f9d63' : COLORS[0]) + '"/>'
        + '<line x1="' + (pad.l + iw / max).toFixed(1) + '" x2="' + (pad.l + iw / max).toFixed(1) + '" y1="' + (y + rh * 0.14).toFixed(1) + '" y2="' + (y + rh * 0.86).toFixed(1) + '" stroke="' + INK + '" stroke-width="2"/>'
        + text(w - 4, y + rh * 0.6, Math.round(r[1] * 100) + '%', { anchor: 'end', size: 10 });
    });
    return svg(w, h, s);
  }
  function heatmap(o) {
    var rows = ['North', 'South', 'East', 'West', 'Central'], cols = MONTHS.slice(0, Math.max(3, Math.min(12, Math.floor((o.w - 70) / 34))));
    var cell = function (i, j) { var v = 0.5 + 0.45 * Math.sin(i * 1.3 + j * 0.7); return 'rgba(76,63,224,' + (0.12 + v * 0.78).toFixed(2) + ')'; };
    return '<table class="dx-heat"><thead><tr><th></th>' + cols.map(function (c) { return '<th>' + c + '</th>'; }).join('') + '</tr></thead><tbody>'
      + rows.map(function (r, i) { return '<tr><td>' + r + '</td>' + cols.map(function (c, j) { return '<td style="background:' + cell(i, j) + '"></td>'; }).join('') + '</tr>'; }).join('')
      + '</tbody></table>';
  }
  function scatter(o) {
    var w = o.w, h = o.h, pad = { t: 10, r: 10, b: 22, l: 46 }, s = axesY(w, h, pad, 400e3, 'money'), iw = w - pad.l - pad.r, ih = h - pad.t - pad.b;
    for (var i = 0; i < 28; i++) {
      var x = (i * 37 % 100) / 100, y = Math.min(0.95, 0.15 + x * 0.6 + ((i * 53) % 30 - 15) / 100);
      s += '<circle cx="' + (pad.l + x * iw).toFixed(1) + '" cy="' + (pad.t + ih * (1 - y)).toFixed(1) + '" r="4" fill="' + COLORS[i % 7 === 0 ? 1 : 0] + '" fill-opacity=".75"/>';
    }
    return svg(w, h, s + text(pad.l + iw / 2, h - 6, 'Sales →', { anchor: 'middle', size: 10 }));
  }
  function rank(o) {
    /** @type {[string, number][]} */
    var rows = [['Organic oat milk', 48.2e3], ['Sourdough loaf', 41.7e3], ['Free-range eggs', 37.9e3], ['Cold brew coffee', 31.4e3], ['Greek yogurt', 28.8e3], ['Avocado 4-pack', 24.1e3], ['Sparkling water', 19.6e3], ['Granola', 15.2e3]];
    rows = rows.slice(0, Math.max(3, Math.floor((o.h - 4) / 30)));
    return '<ol class="dx-rank">' + rows.map(function (r) {
      return '<li><span class="nm">' + esc(r[0]) + '</span><span class="br"><i style="width:' + Math.round(r[1] / rows[0][1] * 100) + '%"></i></span><span class="v">' + fmt(r[1], 'money') + '</span></li>';
    }).join('') + '</ol>';
  }

  var TYPES = [
    { id: 'kpi', label: 'KPI card', group: 'Single value', render: kpi, size: { w: 3, h: 160 },
      useWhen: 'One headline number with its change versus a comparison period.',
      avoidWhen: 'For comparing several categories, use a bar chart.',
      shape: { dims: [0, 1], metrics: [1, 1], time: false } },
    { id: 'bar', label: 'Column chart', group: 'Compare', render: bar, size: { w: 6, h: 280 },
      useWhen: 'Compare a metric across up to ~8 categories with short names.',
      avoidWhen: 'For more than about 12 categories or long names, use a horizontal bar chart.',
      shape: { dims: [1, 1], metrics: [1, 1], time: false } },
    { id: 'hbar', label: 'Horizontal bar chart', group: 'Compare', render: hbar, size: { w: 6, h: 280 },
      useWhen: 'Rank many categories, or categories with long names.',
      avoidWhen: 'For values over time, use a line chart.',
      shape: { dims: [1, 1], metrics: [1, 1], time: false } },
    { id: 'stacked', label: 'Stacked columns', group: 'Compare', render: function (o) { return series(o, 'stacked'); }, size: { w: 6, h: 280 },
      useWhen: 'Show a total and its 2–4 components over time or by category.',
      avoidWhen: 'For precise comparison of the inner parts, use grouped bars or lines.',
      shape: { dims: [2, 2], metrics: [1, 1], time: true } },
    { id: 'line', label: 'Line chart', group: 'Over time', render: function (o) { return series(o, 'line'); }, size: { w: 6, h: 280 },
      useWhen: 'A trend over 6 or more periods, optionally against last year or a target.',
      avoidWhen: 'For fewer than 4 periods, use columns.',
      shape: { dims: [1, 2], metrics: [1, 3], time: true } },
    { id: 'area', label: 'Area chart', group: 'Over time', render: function (o) { return series(o, 'area'); }, size: { w: 6, h: 280 },
      useWhen: 'A single trend where volume is as important as direction.',
      avoidWhen: 'For several series that would overlap, use lines.',
      shape: { dims: [1, 1], metrics: [1, 1], time: true } },
    { id: 'combo', label: 'Columns + line', group: 'Over time', render: function (o) { return series(o, 'combo'); }, size: { w: 6, h: 280 },
      useWhen: 'Actuals as columns against a target or a rate as a line.',
      avoidWhen: 'The two measures have unrelated scales that readers will misread.',
      shape: { dims: [1, 1], metrics: [2, 2], time: true } },
    { id: 'donut', label: 'Donut', group: 'Part of whole', render: donut, size: { w: 4, h: 240 },
      useWhen: 'Share of a total across 2–6 parts.',
      avoidWhen: 'For more than 6 parts or negative values, use a horizontal bar chart.',
      shape: { dims: [1, 1], metrics: [1, 1], time: false } },
    { id: 'waterfall', label: 'Waterfall', group: 'Part of whole', render: waterfall, size: { w: 6, h: 280 },
      useWhen: 'Explain the change from a starting value to an ending value by positive and negative drivers.',
      avoidWhen: 'Without a start and end value, use columns.',
      shape: { dims: [1, 1], metrics: [1, 1], time: false } },
    { id: 'table', label: 'Table', group: 'Detail', render: table, size: { w: 6, h: 240 },
      useWhen: 'Exact values for reference, with several metrics per row.',
      avoidWhen: 'For a trend or a comparison, use a chart.',
      shape: { dims: [1, 3], metrics: [1, 8], time: false } },
    { id: 'note', label: 'Text note', group: 'Layout', render: note, size: { w: 12, h: 120 },
      useWhen: 'Commentary, definitions or next steps next to the charts.',
      avoidWhen: 'Numbers that should be a chart or a table.',
      shape: { dims: [0, 0], metrics: [0, 0], time: false } },
    { id: 'header', label: 'Page header', group: 'Layout', render: header, size: { w: 12, h: 120 },
      useWhen: 'Dashboard title with page tabs. Enter the tab names in the note, separated by "·".',
      avoidWhen: 'More than one per dashboard.',
      shape: { dims: [0, 0], metrics: [0, 0], time: false } },
    { id: 'filter', label: 'Filter', group: 'Layout', render: filter, size: { w: 3, h: 80 },
      useWhen: 'A slicer that limits the page by date range, region or category.',
      avoidWhen: 'For a fixed filter, state it in the chart notes.',
      shape: { dims: [1, 1], metrics: [0, 0], time: false } },
    { id: 'gauge', label: 'Gauge', group: 'Single value', render: gauge, size: { w: 3, h: 200 },
      useWhen: 'One rate against a target, e.g. attainment or utilisation.',
      avoidWhen: 'Without a target, use a KPI card.',
      shape: { dims: [0, 0], metrics: [1, 2], time: false } },
    { id: 'funnel', label: 'Funnel', group: 'Compare', render: funnel, size: { w: 5, h: 320 },
      useWhen: 'Steps of a process where each step keeps part of the previous one, e.g. visits to orders.',
      avoidWhen: 'For categories that are not consecutive steps, use a bar chart.',
      shape: { dims: [1, 1], metrics: [1, 1], time: false } },
    { id: 'bullet', label: 'Actual vs target bars', group: 'Compare', render: bullet, size: { w: 6, h: 300 },
      useWhen: 'Each category against its own target, e.g. quota by sales rep or budget by department.',
      avoidWhen: 'Without targets, use a horizontal bar chart.',
      shape: { dims: [1, 1], metrics: [2, 2], time: false } },
    { id: 'heatmap', label: 'Heatmap table', group: 'Detail', render: heatmap, size: { w: 6, h: 260 },
      useWhen: 'High and low values across two dimensions, e.g. region × month.',
      avoidWhen: 'For exact values, use a table.',
      shape: { dims: [2, 2], metrics: [1, 1], time: false } },
    { id: 'scatter', label: 'Scatter plot', group: 'Compare', render: scatter, size: { w: 6, h: 300 },
      useWhen: 'The relationship between two metrics across many items, e.g. sales vs margin by product.',
      avoidWhen: 'For fewer than about 10 items, use a table or bars.',
      shape: { dims: [1, 1], metrics: [2, 2], time: false } },
    { id: 'rank', label: 'Ranked list', group: 'Detail', render: rank, size: { w: 4, h: 300 },
      useWhen: 'Top N items with their values, e.g. top products or top stores.',
      avoidWhen: 'For items of equal importance, use a table.',
      shape: { dims: [1, 1], metrics: [1, 1], time: false } },
  ];
  var BY_ID = {};
  TYPES.forEach(function (t) { BY_ID[t.id] = t; });

  /** Chart body for one block of a dashboard spec, at w×h pixels. */
  function renderBlock(block, w, h) {
    var t = BY_ID[block.chart];
    if (!t) return '<div class="dx-note">Unknown chart type "' + esc(block.chart) + '"</div>';
    return t.render({ w: Math.max(60, Math.floor(w)), h: Math.max(40, Math.floor(h)) }, block);
  }
  /** Plain-language summary of what a block shows — for the ⓘ tooltip and the metric sheet. */
  function describe(block) {
    var m = block.meta || {}, p = [];
    if (m.metric) p.push(m.metric);
    if (m.by) p.push('by ' + m.by);
    if (m.filter) p.push('filter: ' + m.filter);
    if (m.format) p.push('format: ' + m.format);
    if (m.note && block.chart !== 'note') p.push(m.note);
    return p.join(' · ');
  }
  /** Registry without the render functions — safe to send as JSON (MCP, API). */
  function catalog() {
    return TYPES.map(function (t) {
      return { id: t.id, label: t.label, group: t.group, useWhen: t.useWhen, avoidWhen: t.avoidWhen, shape: t.shape, size: t.size };
    });
  }

  return { VERSION: '1.0.0', TYPES: TYPES, byId: BY_ID, renderBlock: renderBlock, describe: describe, catalog: catalog, fmt: fmt, esc: esc };
});
