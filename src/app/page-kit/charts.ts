/* page-kit/charts.ts — the one set of charts for declared pages (spec.json «page»). Every report that declares its blocks is
 * drawn by this file, so the same request gives the same page: colours, axes, number format, tooltips, empty states.
 *
 *   DixiChart.draw(el, v, w, h, X)   v = DixiRows.build(…) · w, h = the real size of the card body in px
 *   X = { format, hover(el, fn), axis, block }
 *
 * Drawn at the real pixel size and drawn again when the size changes: never a stretched viewBox, no text under 12 px.
 * Colours are CSS variables (page.css): --c1 … --c5 for items, --brand for one series, --ly for what it is compared with. */
(function (root) {
  'use strict';
  var esc = function (s: any) { return String(s === null || s === undefined ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c as '&']; }); };
  var r1 = function (n: number) { return Math.round(n * 10) / 10; };
  var svg = function (w: any, h: any, body: string, label: any) { return '<svg width="' + w + '" height="' + h + '" viewBox="0 0 ' + w + ' ' + h + '" role="img" aria-label="' + esc(label) + '">' + body + '</svg>'; };
  var colour = function (n: any) { return typeof n === 'string' ? n : n ? 'var(--c' + n + ')' : 'var(--other)'; };
  var wide = function (s: any) { return String(s).length * 6.7; };                         // px of a 12 px label, a little generous
  var cut = function (s: any, px: number) { var n = Math.floor(px / 6.7); s = String(s); return s.length <= n ? s : s.slice(0, Math.max(1, n - 1)) + '…'; };
  var info = function (m: any) { return m ? '<span data-dixi-info="' + esc(m.id) + '"></span>' : ''; };
  var label = function (v: any, k: any, grain?: any) { return k === '(empty)' ? v.X.format.word('(empty)') : grain ? v.X.format.date(k, grain) : k; };
  /** «▲ 6.2% vs Dec 2025» */
  function delta(v: any, a: any, b: any, against?: any) {
    var F = v.X.format, c = F.change(v.metric, a, b);
    if (!c) return '<span class="flat">' + esc(F.word('no comparison')) + '</span>';
    return '<span class="' + (c.good === null ? 'flat' : c.good ? 'up' : 'dn') + '">' + c.arrow + ' ' + c.text + '</span>' + (against ? ' <span class="flat">' + esc(F.word('vs') + ' ' + against) + '</span>' : '');
  }
  var line = function (key: string, name: any, value: any) { return '<br>' + (key ? '<i style="background:' + key + '"></i>' : '') + '<b>' + esc(value) + '</b> <span class="m">' + esc(name) + '</span>'; };

  /* ── one number ────────────────────────────────────────────────────────── */
  function kpi(el: any, v: any, w: any) {
    var F = v.X.format, pair = v.apart || v, fmt = F.numbers(v.metric, [v.v, pair.b]), ds = v.kind ? delta(v, pair.v, pair.b, v.text.before) : '';
    if (v.apart) ds = '<span class="flat">' + esc(v.text.now) + ':</span> ' + ds;
    var s = v.spark || [], n = s.length, sw = Math.max(40, w), sh = 32;
    el.innerHTML = '<div class="v">' + esc(fmt(v.v)) + '</div><div class="d">' + ds + '</div>' + (n > 2 ? '<div class="spark">' + spark(s, sw, sh) + '</div>' : '');
    var line2 = el.querySelector('.spark'); if (line2 && el.scrollHeight > el.clientHeight + 1) { el.removeChild(line2); n = 0; }     // the number and its comparison come first
    if (n > 2) v.X.hover(el, function (x: any) { var i = Math.max(0, Math.min(n - 1, Math.round((x - 3) / ((sw - 6) / (n - 1))))); return s[i].v === null ? '' : '<b>' + esc(F.date(s[i].k, v.grain)) + '</b>' + line('', v.metric.name, F.numbers(v.metric, [s[i].v], 'full')(s[i].v)); });
  }
  function spark(s: any, w: number, h: number) {
    var ok = s.map(function (p: any) { return p.v; }).filter(function (x: any) { return x !== null; }), lo = Math.min.apply(null, ok), hi = Math.max.apply(null, ok), n = s.length;
    var X = function (i: any) { return r1(3 + i * (w - 6) / (n - 1)); }, Y = function (x: any) { return r1(hi === lo ? h / 2 : 4 + (h - 8) * (1 - (x - lo) / (hi - lo))); }, last = s[n - 1];
    return svg(w, h, '<path d="' + s.map(function (p: any, i: any) { return p.v === null ? '' : (i && s[i - 1].v !== null ? 'L' : 'M') + X(i) + ' ' + Y(p.v); }).join('') + '" fill="none" stroke="var(--brand)" stroke-width="2" stroke-linejoin="round"/>'
      + (last.v === null ? '' : '<circle cx="' + X(n - 1) + '" cy="' + Y(last.v) + '" r="3" fill="var(--brand)"/>'), '');
  }
  function gauge(el: any, v: any) {
    var F = v.X.format, q = v.b ? v.v / v.b : null, top = Math.max(1, q || 0) * 1.1, good = q === null || !v.metric.good ? null : v.metric.good === 'up' ? q >= 1 : q <= 1;
    el.innerHTML = '<div class="v">' + esc(F.numbers(v.metric, [v.v, v.b])(v.v)) + '</div><div class="d">' + (q === null ? delta(v, null, null) : '<b>' + esc(share(v, q)) + '</b> <span class="flat">' + esc(F.word('of') + ' ' + v.text.before + ' · ' + F.numbers(v.other, [v.v, v.b])(v.b)) + '</span>') + '</div>'
      + '<div class="bar"><i style="width:' + r1(Math.max(0, q || 0) / top * 100) + '%;background:' + (good === null ? 'var(--brand)' : good ? 'var(--good)' : 'var(--bad)') + '"></i>' + (q === null ? '' : '<b style="left:' + r1(100 / top) + '%"></b>') + '</div>';
  }
  var share = function (v: any, x: number | null) { return x === null || !isFinite(x) ? '—' : Math.abs(x) >= 0.0995 ? Math.round(x * 100) + '%' : v.X.format.numbers({ format: 'pct' }, [x])(x); };

  /* ── rows of bars: hbar, rank, bullet, funnel, waterfall ───────────────── */
  function bars(el: any, v: any, w: any, h: any) {
    var F = v.X.format, it = v.items, type = v.chart, fmt = F.numbers(v.metric, it.map(function (x: any) { return x.v; })), full = F.numbers(v.metric, it.map(function (x: any) { return x.v; }).concat(it.map(function (x: any) { return x.b; })), 'full');
    var picked = v.pick[v.X.block.by[0]], list: any, rate = v.metric.format === 'pct';
    if (type === 'waterfall') {
      var run = 0; list = [];
      if (v.kind) {
        run = v.totalBefore || 0; list.push({ k: v.text.before, from: 0, to: run, sum: 1 });
        it.forEach(function (x: any) { var d = (x.v || 0) - (x.b || 0); list.push({ k: label(v, x.k, v.dates), from: run, to: run + d, d: d, x: x }); run += d; });
        var gone = (v.total || 0) - run; if (Math.abs(gone) > 0.005 * Math.abs(v.total || 1)) list.push({ k: F.word('No longer there'), from: run, to: run + gone, d: gone });
        list.push({ k: v.text.now || F.word('Total'), from: 0, to: v.total, sum: 1 });
      } else { it.forEach(function (x: any) { list.push({ k: label(v, x.k, v.dates), from: run, to: run + (x.v || 0), d: x.v || 0, x: x }); run += x.v || 0; }); list.push({ k: F.word('Total'), from: 0, to: v.total, sum: 1 }); }
    } else {
      list = it.map(function (x: any, i: any) {
        var to = type === 'bullet' && !rate ? (x.b ? x.v / x.b : null) : x.v;
        return { k: (type === 'rank' ? (i + 1) + '. ' : '') + label(v, x.k, v.dates), from: 0, to: to, x: x, mark: type === 'bullet' ? (rate ? x.b : 1) : null };
      });
    }
    var all = [0]; list.forEach(function (x: any) { all.push(x.from || 0, x.to || 0, x.mark || 0); });
    var lo = Math.min.apply(null, all), hi = Math.max.apply(null, all), size = hi - lo || 1, P = function (x: any) { return r1((x - lo) / size * 100); };
    var steps = list.map(function (x: any) { return x.sum ? x.to : x.d; }), fs = type === 'waterfall' ? F.numbers(v.metric, steps) : fmt, two = v.kind && type !== 'bullet' && type !== 'waterfall' || type === 'funnel';
    var need = Math.min(two ? 34 : 24, Math.max(two ? 32 : 20, Math.floor(h / list.length) - 2)), gap = Math.max(2, Math.min(20, (h - list.length * need) / list.length - 1));
    el.innerHTML = '<div class="rows" style="row-gap:' + r1(gap) + 'px;--rh:' + need + 'px">' + list.map(function (x: any, i: any) {
      var a = Math.min(x.from, x.to || 0), b = Math.max(x.from, x.to || 0), q = type === 'bullet' && x.x.b ? x.x.v / x.x.b : null, col = 'var(--brand)', val;
      if (type === 'bullet') { col = q === null || !v.metric.good ? 'var(--brand)' : (v.metric.good === 'up' ? q >= 1 : q <= 1) ? 'var(--good)' : 'var(--bad)'; val = rate ? esc(fmt(x.x.v)) : esc(share(v, q)); }
      else if (type === 'waterfall') { col = x.sum ? 'var(--brand)' : !v.kind ? 'var(--brand-2)' : !v.metric.good || !x.d ? 'var(--other)' : (x.d > 0) === (v.metric.good === 'up') ? 'var(--good)' : 'var(--bad)'; val = esc((x.sum || !v.kind || x.d <= 0 ? '' : '+') + fs(x.sum ? x.to : x.d)); }
      else {
        if (x.x.other) col = 'var(--other)';
        val = esc(fmt(x.x.v)) + (type === 'funnel' ? '<small class="flat">' + (i && list[i - 1].x.v ? esc(share(v, x.x.v / list[i - 1].x.v) + ' ' + F.word('of previous')) : '&nbsp;') + '</small>' : v.kind ? '<small>' + delta(v, x.x.v, x.x.b) + '</small>' : '');
      }
      return '<div class="row' + (picked !== undefined && x.x && x.x.k !== picked ? ' dim' : '') + '" data-i="' + i + '"' + (x.x && !x.x.other ? ' data-pick="' + esc(x.x.k) + '"' : '') + '><span class="nm" title="' + esc(x.k) + '">' + esc(x.k) + '</span><span class="bar"><i style="left:' + P(a) + '%;width:' + Math.max(b > a ? 0.6 : 0, P(b) - P(a)) + '%;background:' + col + '"></i>'
        + (x.mark !== null && x.mark !== undefined ? '<b style="left:' + P(x.mark) + '%"></b>' : '') + '</span><span class="val">' + val + '</span></div>';
    }).join('') + '</div>';
    v.X.hover(el, function (x: any, y: any, e: any) {
      var row = e.target.closest && e.target.closest('.row'); if (!row) return '';
      var o = list[+row.dataset.i], t = '<b>' + esc(o.x ? label(v, o.x.k, v.dates) : o.k) + '</b>';
      if (!o.x) return t + line('', v.metric.name, F.numbers(v.metric, [o.sum ? o.to : o.d], 'full')(o.sum ? o.to : o.d));
      return t + line('', v.text.now || v.metric.name, full(o.x.v)) + (v.kind ? line('', v.text.before, F.numbers(v.kind === 'metric' ? v.other : v.metric, [o.x.b], 'full')(o.x.b)) + '<br>' + delta(v, o.x.v, o.x.b) : v.total && !rate && type !== 'rank' ? line('', F.word('of the total'), share(v, o.x.v / v.total)) : '');
    });
  }

  /* ── donut ─────────────────────────────────────────────────────────────── */
  function donut(el: any, v: any, w: any, h: any) {
    var F = v.X.format, it = v.items.filter(function (x: any) { return x.v !== null && x.v !== 0; }), total = it.reduce(function (s: any, x: any) { return s + x.v; }, 0), fmt = F.numbers(v.metric, [total]), full = F.numbers(v.metric, it.map(function (x: any) { return x.v; }), 'full');
    if (it.some(function (x: any) { return x.v < 0; })) return bars(el, v, w, h);                // parts of a whole cannot be negative
    var picked = v.pick[v.X.block.by[0]], side = w >= 360, lw = side ? Math.min(190, w * 0.45) : w, size = Math.max(90, Math.min(side ? w - lw - 14 : w, side ? h : h - 24 * Math.ceil(it.length / 2) - 8, 260));
    var R = size / 2 - 3, r = R * 0.62, c = size / 2, a = -Math.PI / 2, g = '';
    var P = function (rr: number, t: number) { return r1(c + rr * Math.cos(t)) + ' ' + r1(c + rr * Math.sin(t)); };
    it.forEach(function (x: any, i: any) {
      var b = a + Math.min(0.99999, x.v / total) * Math.PI * 2, big = b - a > Math.PI ? 1 : 0;
      g += '<path data-i="' + i + '"' + (x.other ? '' : ' data-pick="' + esc(x.k) + '"') + (picked !== undefined && x.k !== picked ? ' opacity=".35"' : '') + ' d="M' + P(R, a) + 'A' + R + ' ' + R + ' 0 ' + big + ' 1 ' + P(R, b) + 'L' + P(r, b) + 'A' + r + ' ' + r + ' 0 ' + big + ' 0 ' + P(r, a) + 'Z" fill="' + colour(x.colour) + '" stroke="var(--card)" stroke-width="2"/>';
      a = b;
    });
    g += '<text x="' + c + '" y="' + (c - 1) + '" text-anchor="middle" class="big">' + esc(fmt(total)) + '</text><text x="' + c + '" y="' + (c + 17) + '" text-anchor="middle">' + esc(F.word('Total').toLowerCase()) + '</text>';
    el.innerHTML = '<div class="ring' + (side ? ' side' : '') + '">' + svg(size, size, g, v.X.title) + '<div class="legend">' + it.map(function (x: any) {
      return '<span><i class="sq" style="background:' + colour(x.colour) + '"></i>' + esc(cut(label(v, x.k), side ? lw - 60 : 150)) + ' <b>' + esc(share(v, x.v / total)) + '</b></span>'; }).join('') + '</div></div>';
    v.X.hover(el, function (x: any, y: any, e: any) {
      var t = e.target.closest && e.target.closest('path[data-i]'); if (!t) return '';
      var o = it[+t.dataset.i]; return '<b>' + esc(label(v, o.k)) + '</b>' + line(colour(o.colour), v.metric.name, full(o.v)) + line('', F.word('of the total'), share(v, o.v / total)) + (v.kind ? '<br>' + delta(v, o.v, o.b, v.text.before) : '');
    });
  }

  /* ── an axis with one or more series: line, area, bar, stacked, combo ──── */
  function plot(el: any, v: any, w: any, h: any) {
    var F = v.X.format, S = v.series, n = v.axis.length, type = v.chart, single = S.length === 1 && !v.pal;          // one item left by a filter keeps its name and its colour
    var paint = function (s: any) { return s.before ? 'var(--ly)' : single || (S.length === 2 && S[1].before) ? 'var(--brand)' : colour(s.colour); };
    var isBar = function (s: any, i: any) { return type === 'stacked' || type === 'bar' || (type === 'combo' && i === 0); };
    el.innerHTML = single ? '' : '<div class="legend">' + S.map(function (s: any, i: any) {
      return '<span><i class="' + (isBar(s, i) ? 'sq' : s.before ? 'ly' : '') + '"' + (s.before && !isBar(s, i) ? '' : ' style="background:' + paint(s) + '"') + '></i>' + esc(s.name) + (S.length > 1 && s.metric && !s.before && v.X.block.metrics.length > 1 ? info(s.metric) : '') + '</span>'; }).join('') + '</div>';
    var lh = single ? 0 : el.firstChild.offsetHeight + 4, H = Math.max(120, h - lh);
    // Two units never share one axis: they stand one above the other, over the same dates.
    var units = type === 'combo' && S.some(function (s: any) { return s.metric && s.metric.format !== S[0].metric.format; });
    var groups = units ? [S.filter(function (s: any) { return !s.metric || s.metric.format === S[0].metric.format; }), S.filter(function (s: any) { return s.metric && s.metric.format !== S[0].metric.format; })] : [S];
    var years = v.onTime && v.grain !== 'year', B = years ? 34 : 22, T = 10, space = H - B - T, panels = groups.map(function (g, i) {
      var ph = units ? (i ? space * 0.38 - 10 : space * 0.62 - 10) : space, top = T + (i ? space * 0.62 + 10 : 0), vals: any[] = [];
      if (type === 'stacked') { vals = v.axis.map(function (a: any, k: any) { return S.reduce(function (s: any, x: any) { return s + (x.before ? 0 : Math.max(0, x.values[k] || 0)); }, 0); }).concat(S.map(function (s: any) { return Math.min.apply(null, [0].concat(s.values)); })); }
      else g.forEach(function (s: any) { vals = vals.concat(s.values); });
      var A = v.X.axis(vals, ph < 90 ? 2 : ph < 200 ? 3 : 4, !g.some(function (s: any) { return isBar(s, S.indexOf(s)); }) && type !== 'area', g[0].metric || v.metric);
      return { s: g, A: A, h: ph, top: top, fmt: F.numbers(g[0].metric || v.metric, A.ticks, 'tick'), Y: function (x: any) { return r1(top + ph * (1 - (x - A.from) / (A.to - A.from))); } };
    });
    var L = 10 + Math.max.apply(null, panels.map(function (p) { return Math.max.apply(null, p.A.ticks.map(function (t: any) { return wide(p.fmt(t)); })); })), right = 12, iw = Math.max(40, w - L - right);
    var barsHere = S.some(isBar), band = iw / n, X = function (i: any) { return r1(barsHere ? L + band * (i + 0.5) : n === 1 ? L + iw / 2 : L + i * iw / (n - 1)); };
    var g = '';
    panels.forEach(function (p) {
      p.A.ticks.forEach(function (t: any) { g += '<line x1="' + L + '" x2="' + (w - right) + '" y1="' + p.Y(t) + '" y2="' + p.Y(t) + '" stroke="' + (t === 0 ? 'var(--line)' : 'var(--grid)') + '"/><text x="' + (L - 6) + '" y="' + (p.Y(t) + 4) + '" text-anchor="end">' + esc(p.fmt(t)) + '</text>'; });
      var cols = p.s.filter(function (s: any) { return isBar(s, S.indexOf(s)); }), lines = p.s.filter(function (s: any) { return cols.indexOf(s) < 0; }), zero = Math.max(0, p.A.from);
      if (type === 'stacked') {
        var bw = Math.max(1, Math.min(44, band * 0.7));
        v.axis.forEach(function (a: any, i: any) {
          var up = 0, fill = cols.filter(function (s: any) { return !s.before && s.values[i] > 0; });
          fill.forEach(function (s: any, k: any) { var y1 = p.Y(up), y2 = p.Y(up + s.values[i]); up += s.values[i]; g += column(X(i) - bw / 2, y2, bw, Math.max(0, y1 - y2 - (k ? 1.5 : 0)), k === fill.length - 1, paint(s), i === v.partial); });
        });
      } else if (cols.length) {
        var each = Math.max(1, Math.min(cols.length === 1 ? 44 : 28, band * 0.74 / cols.length)), all = each * cols.length;
        cols.slice().sort(function (a: any, b: any) { return (b.before ? 1 : 0) - (a.before ? 1 : 0); }).forEach(function (s: any, k: any) { s.values.forEach(function (x: any, i: any) { if (x === null) return; var y1 = p.Y(zero), y2 = p.Y(x); g += column(X(i) - all / 2 + k * each, Math.min(y1, y2), Math.max(1, each - 2), Math.abs(y1 - y2), x >= 0, paint(s), i === v.partial && !s.before); }); });
        var own = cols[0], fmtL = F.numbers(v.metric, own.values), widest = Math.max.apply(null, own.values.map(function (x: any) { return wide(fmtL(x)); }));
        if (single && widest < band - 2 && p.h > 90) own.values.forEach(function (x: any, i: any) { if (x !== null && x >= 0) g += '<text x="' + X(i) + '" y="' + Math.max(10, p.Y(x) - 5) + '" text-anchor="middle" class="lab">' + esc(fmtL(x)) + '</text>'; });
      }
      lines.slice().sort(function (a: any, b: any) { return (b.before ? 1 : 0) - (a.before ? 1 : 0); }).forEach(function (s: any) {
        var d = s.values.map(function (x: any, i: any) { return x === null ? '' : (i && s.values[i - 1] !== null ? 'L' : 'M') + X(i) + ' ' + p.Y(x); }).join('');
        if (type === 'area' && !s.before) s.values.forEach(function (x: any, i: any) { if (x === null || (i && s.values[i - 1] !== null)) return; var j = i; while (j + 1 < n && s.values[j + 1] !== null) j++; g += '<path d="M' + X(i) + ' ' + p.Y(zero) + s.values.slice(i, j + 1).map(function (y: any, k: any) { return 'L' + X(i + k) + ' ' + p.Y(y); }).join('') + 'L' + X(j) + ' ' + p.Y(zero) + 'Z" fill="' + paint(s) + '" opacity=".14"/>'; });
        g += '<path d="' + d + '" fill="none" stroke="' + paint(s) + '" stroke-width="2"' + (s.before ? ' stroke-dasharray="5 4"' : '') + ' stroke-linejoin="round" stroke-linecap="round"/>';
        s.values.forEach(function (x: any, i: any) { var alone = x !== null && (i === 0 || s.values[i - 1] === null) && (i === n - 1 || s.values[i + 1] === null); if (x !== null && !s.before && (alone || i === v.partial)) g += '<circle cx="' + X(i) + '" cy="' + p.Y(x) + '" r="4" fill="' + (i === v.partial ? 'var(--card)' : paint(s)) + '" stroke="' + paint(s) + '" stroke-width="2"/>'; });
      });
    });
    // labels under the axis: as many as fit, the last one always; the year once per year
    var name = v.axis.map(function (a: any) { return v.onTime ? F.tick(a, v.grain) : [label(v, a), '']; });
    var lw = v.onTime ? Math.max.apply(null, name.map(function (x: any) { return Math.max(wide(x[0]), wide(x[1])); })) + 10 : Math.min(130, band), every = v.onTime ? Math.max(1, Math.ceil(n * lw / iw)) : Math.max(1, Math.ceil(44 / band)), lastYear = '';
    name.forEach(function (x: any, i: any) {
      if ((n - 1 - i) % every) return;
      var anchor = v.onTime && !barsHere && n > 1 && i === n - 1 ? 'end' : 'middle', px = anchor === 'end' ? w - 2 : X(i);
      g += '<text x="' + px + '" y="' + (T + space + 17) + '" text-anchor="' + anchor + '">' + esc(v.onTime ? x[0] : cut(x[0], band * every - 4)) + '</text>';
      if (years && x[1] !== lastYear) { g += '<text x="' + px + '" y="' + (T + space + 31) + '" text-anchor="' + anchor + '" class="yr">' + esc(x[1]) + '</text>'; lastYear = x[1]; }
    });
    g += '<g class="cur" opacity="0"><line y1="' + T + '" y2="' + (T + space) + '" stroke="var(--t3)" stroke-dasharray="3 3"/></g>';
    el.insertAdjacentHTML('beforeend', svg(w, H, g, v.X.title));
    v.cut = panels.some(function (p) { return p.A.cut; });
    var cur = el.querySelector('.cur'), off = function () { cur.setAttribute('opacity', 0); return ''; };
    v.X.hover(el, function (x: any, y: any) {
      if (y < lh || x < L - 12) return off();
      var i = Math.max(0, Math.min(n - 1, barsHere ? Math.floor((x - L) / band) : Math.round((x - L) / (iw / Math.max(1, n - 1))))), t = '<b>' + esc(v.onTime ? F.date(v.axis[i], v.grain) : label(v, v.axis[i])) + '</b>';
      cur.setAttribute('opacity', 1); cur.firstChild.setAttribute('x1', X(i)); cur.firstChild.setAttribute('x2', X(i));
      S.forEach(function (s: any) { if (s.values[i] === null && S.length > 3) return; var m = s.metric || v.metric; t += line(paint(s), s.before && v.yearBefore ? F.date(v.yearBefore[i], v.grain) : s.before && v.beforeKeys && v.beforeKeys[i] ? F.date(v.beforeKeys[i], v.grain) : s.name, F.numbers(m, s.values, 'full')(s.values[i])); });
      if (v.totals && S.length > 1) t += line('', F.word('Total').toLowerCase(), F.numbers(v.metric, v.totals, 'full')(v.totals[i]));
      var was = S.filter(function (s: any) { return s.before; })[0]; if (was) t += '<br>' + delta(v, S[0].values[i], was.values[i]);
      return t;
    }, off);
  }
  function column(x: number, y: number, w: number, h: number, round: boolean, fill: string, soft: boolean) {
    var r = round ? Math.min(4, w / 2, h) : 0;
    return '<path d="M' + r1(x) + ' ' + r1(y + h) + 'V' + r1(y + r) + (r ? 'Q' + r1(x) + ' ' + r1(y) + ' ' + r1(x + r) + ' ' + r1(y) : '') + 'H' + r1(x + w - r) + (r ? 'Q' + r1(x + w) + ' ' + r1(y) + ' ' + r1(x + w) + ' ' + r1(y + r) : '') + 'V' + r1(y + h) + 'Z" fill="' + fill + '"' + (soft ? ' opacity=".5"' : '') + '/>';
  }
  /** Columns by group: names that do not fit under their column stand beside horizontal bars instead. */
  function bar(el: any, v: any, w: any, h: any) {
    if (v.series) return plot(el, v, w, h);
    var band = (w - 60) / v.items.length;
    if (v.items.some(function (x: any) { return wide(x.k) > Math.min(130, band) - 4; })) return bars(el, v, w, h);
    var was: any[] = v.kind ? [{ name: v.text.before, before: true, metric: v.metric, values: v.items.map(function (x: any) { return x.b; }) }] : [];
    plot(el, Object.assign({}, v, { axis: v.items.map(function (x: any) { return x.k; }), onTime: false, series: [{ name: v.text.now || v.metric.name, metric: v.metric, colour: 1, values: v.items.map(function (x: any) { return x.v; }) }].concat(was) }), w, h);
  }

  /* ── two measures per item ─────────────────────────────────────────────── */
  function scatter(el: any, v: any, w: any, h: any) {
    var F = v.X.format, B = v.X.block, ms = B.metrics.map(function (m: any) { return v.X.metrics[m]; }), it = v.items, xs = it.map(function (p: any) { return p.x; }), ys = it.map(function (p: any) { return p.y; });
    var ax = v.X.axis(xs, w < 420 ? 3 : 5, true, ms[0]), ay = v.X.axis(ys, h < 220 ? 3 : 4, true, ms[1]), fx = F.numbers(ms[0], ax.ticks, 'tick'), fy = F.numbers(ms[1], ay.ticks, 'tick');
    var L = 10 + Math.max.apply(null, ay.ticks.map(function (t: any) { return wide(fy(t)); })), T = 24, R = 16, H = h, bottom = 40, iw = w - L - R, ih = H - T - bottom, zm = Math.max.apply(null, it.map(function (p: any) { return Math.abs(p.z || 0); })) || 1;
    var X = function (t: any) { return r1(L + iw * (t - ax.from) / (ax.to - ax.from)); }, Y = function (t: any) { return r1(T + ih * (1 - (t - ay.from) / (ay.to - ay.from))); }, g = '';
    ay.ticks.forEach(function (t: any) { g += '<line x1="' + L + '" x2="' + (w - R) + '" y1="' + Y(t) + '" y2="' + Y(t) + '" stroke="var(--grid)"/><text x="' + (L - 6) + '" y="' + (Y(t) + 4) + '" text-anchor="end">' + esc(fy(t)) + '</text>'; });
    ax.ticks.forEach(function (t: any) { g += '<text x="' + X(t) + '" y="' + (T + ih + 17) + '" text-anchor="middle">' + esc(fx(t)) + '</text>'; });
    g += '<text x="0" y="12" class="yr">↑ ' + esc(ms[1].name) + '</text><text x="' + (w - R) + '" y="' + (H - 4) + '" text-anchor="end" class="yr">' + esc(ms[0].name) + ' →</text>';
    var rad = function (p: any) { return ms[2] ? 4 + 14 * Math.sqrt(Math.abs(p.z || 0) / zm) : 5; };
    it.slice().sort(function (a: any, b: any) { return rad(b) - rad(a); }).forEach(function (p: any) { g += '<circle cx="' + X(p.x) + '" cy="' + Y(p.y) + '" r="' + r1(rad(p)) + '" fill="var(--brand)" fill-opacity=".62" stroke="var(--card)" stroke-width="1.5"/>'; });
    if (it.length <= 12) it.forEach(function (p: any) { var end = X(p.x) + rad(p) + 6 + wide(p.k) > w; g += '<text class="lab" x="' + (end ? X(p.x) - rad(p) - 4 : X(p.x) + rad(p) + 4) + '" y="' + (Y(p.y) + 4) + '"' + (end ? ' text-anchor="end"' : '') + '>' + esc(cut(p.k, 120)) + '</text>'; });
    el.innerHTML = svg(w, H, g, v.X.title); v.cut = ax.cut || ay.cut;
    v.X.hover(el, function (x: any, y: any) {
      var best: any = null, d = 26 * 26; it.forEach(function (p: any) { var e = Math.pow(X(p.x) - x, 2) + Math.pow(Y(p.y) - y, 2); if (e < d) { d = e; best = p; } });
      return best ? '<b>' + esc(best.k) + '</b>' + ms.map(function (m: any, i: any) { var k = 'xyz'[i]; return line('', m.name, F.numbers(m, it.map(function (p: any) { return p[k]; }), 'full')(best[k])); }).join('') : '';
    });
  }

  /* ── tables ────────────────────────────────────────────────────────────── */
  function heatmap(el: any, v: any) {
    var F = v.X.format, vals: any[] = []; v.items.forEach(function (x: any) { vals = vals.concat(x.cells); });
    var ok = vals.filter(function (x) { return x !== null; }), lo = Math.min.apply(null, ok), hi = Math.max.apply(null, ok), fmt = F.numbers(v.metric, vals), names = v.X.labels;
    el.innerHTML = '<div class="tw"><table class="heat"><thead><tr><th scope="col">' + esc(names[v.X.block.by[0]]) + '</th>' + v.cols.map(function (c: any) { return '<th scope="col">' + esc(label(v, c, v.colDates)) + '</th>'; }).join('') + '</tr></thead><tbody>'
      + v.items.map(function (x: any) { return '<tr><th scope="row">' + esc(label(v, x.k, v.dates)) + '</th>' + x.cells.map(function (c: any) { var a = c === null ? 0 : hi === lo ? 0.4 : 0.06 + 0.8 * (c - lo) / (hi - lo); return '<td' + (c === null ? '' : ' style="background:rgba(var(--brand-rgb),' + r1(a * 10) / 10 + ')' + (a > 0.55 ? ';color:#fff' : '') + '"') + '>' + esc(fmt(c)) + '</td>'; }).join('') + '</tr>'; }).join('') + '</tbody></table></div>';
  }
  var ROWS = 200;
  function table(el: any, v: any) {
    var F = v.X.format, B = v.X.block, ms = B.metrics.map(function (m: any) { return v.X.metrics[m]; }), S = v.X.sort, nb = B.by.length;
    var cols = B.by.map(function (c: any) { return { t: v.X.labels[c] }; }).concat(ms.map(function (m: any) { return { t: m.name, m: m }; }));
    if (v.kind) cols.splice(nb + 1, 0, { t: F.word('vs') + ' ' + v.text.before, d: 1 });
    var cell = function (x: any, i: any) { return i < nb ? x.k && x.k[i] : cols[i].d ? (x.b === null || x.v[0] === null ? null : (F.change(ms[0], x.v[0], x.b) || { d: null }).d) : x.v[ms.indexOf(cols[i].m)]; };
    var list = v.items.slice().sort(function (a: any, b: any) { var x = cell(a, S.c), y = cell(b, S.c); if (x === y) return 0; if (x === null || x === undefined) return 1; if (y === null || y === undefined) return -1; if (S.c < nb && v.stand[S.c]) return S.dir * v.stand[S.c](x, y); return S.dir * (typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), 'en', { numeric: true })); });
    var max = B.top || (v.X.all ? Infinity : ROWS), more = list.length - max, shown = list.slice(0, max);
    var fmt = ms.map(function (m: any, i: any) { return F.numbers(m, shown.map(function (x: any) { return x.v[i]; }), 'full'); });
    var td = function (x: any, i: any) { return i < nb ? esc(x.k ? (x.k[i] === null || x.k[i] === undefined ? '—' : v.dates[i] ? F.date(String(x.k[i]), v.dates[i]) : x.k[i]) : i ? '' : F.word('Total')) : cols[i].d ? delta(v, x.v[0], x.b).replace(/^<span class="flat">[^<■]*<\/span>$/, '—') : esc(fmt[ms.indexOf(cols[i].m)](x.v[ms.indexOf(cols[i].m)])); };
    var tr = function (x: any) { return '<tr>' + cols.map(function (c: any, i: any) { return '<td' + (i < nb ? ' class="t"' : '') + '>' + td(x, i) + '</td>'; }).join('') + '</tr>'; };
    el.innerHTML = '<div class="tw"><table><thead><tr>' + cols.map(function (c: any, i: any) { return '<th scope="col"' + (i < nb ? ' class="t"' : '') + (S.c === i ? ' aria-sort="' + (S.dir < 0 ? 'descending' : 'ascending') + '"' : '') + '><button type="button" data-sort="' + i + '">' + esc(c.t) + '</button>' + info(c.m) + '</th>'; }).join('')
      + '</tr></thead><tbody>' + shown.map(tr).join('') + '</tbody>' + (v.items.length > 1 ? '<tfoot>' + tr(v.total) + '</tfoot>' : '') + '</table>'
      + (more > 0 ? '<p class="more">' + esc(F.topOf(max, list.length)) + (B.top ? '' : ' · <button type="button" data-all="1">' + esc(F.word('Show all')) + '</button>') + '</p>' : '') + '</div>';
  }

  var TYPES: Dict = { kpi: kpi, gauge: gauge, line: plot, area: plot, stacked: plot, combo: plot, bar: bar, hbar: bars, rank: bars, bullet: bars, funnel: bars, waterfall: bars, donut: donut, scatter: scatter, heatmap: heatmap, table: table };
  function draw(el: any, v: any, w: any, h: any, X: any) {
    v.X = X;
    if (v.empty) { el.innerHTML = '<div class="empty">' + esc(X.format.word('No data for this selection')) + '</div>'; return; }
    TYPES[v.chart](el, v, w, h);
  }
  (root as Dict).DixiChart = { draw: draw, esc: esc, types: Object.keys(TYPES) };
})(typeof self !== 'undefined' ? self : this);
