/* page-kit/charts.ts — the one set of charts for declared pages (spec.json «page»). Every report that declares its blocks is
 * drawn by this file and draw.ts, so the same request gives the same page: colours, axes, number format, tooltips, empty states.
 *
 *   DixiChart.draw(el, v, w, h, X)   v = DixiRows.build(…) · w, h = the real size of the card body in px
 *   X = { format, hover(el, fn), axis, block, view, again }
 *
 * What the reader does with a chart is kept in X.view = { hidden: { series }, zoom, turn }, which the page holds per block, and
 * X.again() draws the block anew: a click on the legend hides a series, a drag across the plot zooms, a drag turns a 3D chart.
 *
 * Drawn at the real pixel size and drawn again when the size changes: never a stretched viewBox, no text under 12 px.
 * Colours are CSS variables (page.css): --c1 … --c5 for items, --brand for one series, --ly for what it is compared with. */
(function (root) {
  'use strict';
  var D = (root as Dict).DixiDraw, U = D.U, esc = U.esc, r1 = U.r1, svg = U.svg, colour = U.colour, wide = U.wide, cut = U.cut, info = U.info, label = U.label, delta = U.delta, line = U.line, share = U.share, column = U.column, spark = U.spark;

  /* ── the legend, the zoom, the turning ─────────────────────────────────── */
  /** An entry: { c: colour, n: name, k: 'sq' (area) | 'dash' | '' (line), key: the series a click hides, more: html after it }. */
  function legend(v: any, it: any[]) {
    var many = it.filter(function (x) { return x.key !== undefined; }).length > 1, off = v.X.view.hidden;
    return '<div class="legend">' + it.map(function (x) {
      var mark = '<i class="' + (x.k || '') + '" style="' + (x.k === 'dash' ? 'border-color:' : 'background:') + x.c + '"></i>' + esc(x.n);
      return (many && x.key !== undefined ? '<button type="button" data-key="' + esc(x.key) + '" aria-pressed="' + !off[x.key] + '">' + mark + '</button>' : '<span>' + mark + '</span>') + (x.more || '');
    }).join('') + '</div>';
  }
  var last = { key: '', at: 0 };
  /** A click hides or shows a series; a second click right after it leaves only this one. */
  function toggles(el: any, X: any) {
    [].forEach.call(el.querySelectorAll('.legend [data-key]'), function (b: any, i: number, all: any) {
      b.onclick = function (e: any) {
        var k = b.dataset.key, off = X.view.hidden, keys: string[] = [].map.call(all, function (x: any) { return x.dataset.key; }) as any, twice = last.key === k && e.timeStamp - last.at < 400;
        last = { key: k, at: e.timeStamp };
        if (twice) { var alone = keys.every(function (x) { return x === k || X.view.was[x]; }); keys.forEach(function (x) { if (alone || x === k) delete off[x]; else off[x] = 1; }); }
        else { X.view.was = Object.assign({}, off); if (off[k]) delete off[k]; else off[k] = 1; if (keys.every(function (x) { return off[x]; })) keys.forEach(function (x) { delete off[x]; }); }
        X.again(); var again = el.querySelectorAll('.legend [data-key]')[i]; if (again) again.focus();
      };
    });
  }
  /** A drag with the mouse over the plot marks a part of it; done(from, to) gets its two corners in px of the drawing. */
  function zoomable(el: any, X: any, p: { x0: number; x1: number; y0: number; y1: number; both?: boolean }, done: (a: number[], b: number[]) => void) {
    var s = el.querySelector('svg'), from: any = null, mark: any = null; if (!s) return; s.style.cursor = 'crosshair'; s.style.userSelect = 'none';
    var at = function (e: any) { var b = s.getBoundingClientRect(); return [Math.max(p.x0, Math.min(p.x1, e.clientX - b.left)), Math.max(p.y0, Math.min(p.y1, e.clientY - b.top))]; }, end = function () { from = null; if (mark) mark.remove(); mark = null; };
    s.addEventListener('pointerdown', function (e: any) { if (e.pointerType !== 'mouse' || e.button) return; var b = s.getBoundingClientRect(), x = e.clientX - b.left, y = e.clientY - b.top; if (x < p.x0 - 4 || x > p.x1 + 4 || y < p.y0 - 4 || y > p.y1 + 4) return; from = at(e); s.setPointerCapture(e.pointerId); });
    s.addEventListener('pointermove', function (e: any) {
      if (!from) return; e.stopPropagation(); var to = at(e); if (!mark) { if (Math.abs(to[0] - from[0]) < 6 && !(p.both && Math.abs(to[1] - from[1]) >= 6)) return; mark = document.createElementNS('http://www.w3.org/2000/svg', 'rect'); mark.setAttribute('class', 'mark'); s.appendChild(mark); }
      var y0 = p.both ? Math.min(from[1], to[1]) : p.y0, y1 = p.both ? Math.max(from[1], to[1]) : p.y1;
      mark.setAttribute('x', Math.min(from[0], to[0])); mark.setAttribute('width', Math.abs(to[0] - from[0])); mark.setAttribute('y', y0); mark.setAttribute('height', y1 - y0);
    });
    s.addEventListener('pointerup', function (e: any) { if (!from) return; var a = from, b = at(e), real = !!mark; end(); if (real) done([Math.min(a[0], b[0]), Math.min(a[1], b[1])], [Math.max(a[0], b[0]), Math.max(a[1], b[1])]); });
    s.addEventListener('pointercancel', end); s.addEventListener('dblclick', function () { if (X.view.zoom) { X.view.zoom = null; X.again(); } });
  }
  /** The series between the two places the reader marked. */
  function windowed(v: any) {
    var z = v.X.view.zoom, a = z && z.keys && v.axis ? v.axis.indexOf(z.keys[0]) : -1, b = a < 0 ? -1 : v.axis.indexOf(z.keys[1]); if (!v.onTime || !v.series || a < 0 || b <= a) return v;
    v.X.view.on = true; var part = function (l: any) { return l ? l.slice(a, b + 1) : l; };
    return Object.assign({}, v, { axis: part(v.axis), totals: part(v.totals), yearBefore: part(v.yearBefore), beforeKeys: part(v.beforeKeys), partial: v.partial >= a && v.partial <= b ? v.partial - a : undefined,
      series: v.series.map(function (s: any) { return Object.assign({}, s, { values: part(s.values) }); }),
      layers: v.layers && v.layers.map(function (l: any) { return l.t === 'path' ? Object.assign({}, l, { values: part(l.values) }) : l.t === 'at' ? Object.assign({}, l, { i: Math.max(0, l.i - a), j: Math.min(b - a, l.j - a), out: l.j < a || l.i > b }) : l; }).filter(function (l: any) { return !l.out; }) });
  }
  /** A drawing with three axes turns with the pointer or the arrow keys; a finger that moves up or down still scrolls the page. */
  function turning(el: any, v: any, start: [number, number], again: () => void) {
    var box = el.querySelector('.turn'), from: any = null, frame = 0, set = function (a: number, e: number) { v.X.view.turn = [((a + 180) % 360 + 360) % 360 - 180, Math.max(6, Math.min(80, e))]; cancelAnimationFrame(frame); frame = requestAnimationFrame(again); }, now = function (): [number, number] { return v.X.view.turn || start; };
    box.addEventListener('pointerdown', function (e: any) { if (e.button) return; from = [e.clientX, e.clientY, now(), false]; });
    box.addEventListener('pointermove', function (e: any) {
      if (!from) return; var dx = e.clientX - from[0], dy = e.clientY - from[1]; if (!from[3] && Math.abs(dx) + Math.abs(dy) < 5) return;
      if (!from[3]) { from[3] = true; box.setPointerCapture(e.pointerId); } e.stopPropagation(); set(from[2][0] + dx * 0.45, from[2][1] + (e.pointerType === 'mouse' ? dy * 0.35 : 0));
    });
    ['pointerup', 'pointercancel'].forEach(function (n) { box.addEventListener(n, function () { from = null; }); });
    box.addEventListener('keydown', function (e: any) { var d = ({ ArrowLeft: [-10, 0], ArrowRight: [10, 0], ArrowUp: [0, 6], ArrowDown: [0, -6] } as Dict)[e.key]; if (!d) return; e.preventDefault(); var t = now(); set(t[0] + d[0], t[1] + d[1]); });
  }

  /* ── one number ────────────────────────────────────────────────────────── */
  function kpi(el: any, v: any, w: any) {
    var F = v.X.format, pair = v.apart || v, fmt = F.numbers(v.metric, [v.v, pair.b]), ds = v.kind ? delta(v, pair.v, pair.b, v.text.before) : '';
    if (v.apart) ds = '<span class="flat">' + esc(v.text.now) + ':</span> ' + ds;
    var s = v.spark || [], n = s.length, sw = Math.max(40, w), sh = 32;
    el.innerHTML = '<div class="v">' + esc(fmt(v.v)) + '</div><div class="d">' + ds + '</div>' + (n > 2 ? '<div class="spark">' + spark(s, sw, sh) + '</div>' : '');
    var line2 = el.querySelector('.spark'); if (line2 && el.scrollHeight > el.clientHeight + 1) { el.removeChild(line2); n = 0; }     // the number and its comparison come first
    if (n > 2) v.X.hover(el, function (x: any) { var i = Math.max(0, Math.min(n - 1, Math.round((x - 3) / ((sw - 6) / (n - 1))))); return s[i].v === null ? '' : '<b>' + esc(F.date(s[i].k, v.grain)) + '</b>' + line('', v.metric.name, F.numbers(v.metric, [s[i].v], 'full')(s[i].v)); });
  }
  function gauge(el: any, v: any) {
    var F = v.X.format, q = v.b ? v.v / v.b : null, top = Math.max(1, q || 0) * 1.1, good = q === null || !v.metric.good ? null : v.metric.good === 'up' ? q >= 1 : q <= 1;
    el.innerHTML = '<div class="v">' + esc(F.numbers(v.metric, [v.v, v.b])(v.v)) + '</div><div class="d">' + (q === null ? delta(v, null, null) : '<b>' + esc(share(v, q)) + '</b> <span class="flat">' + esc(F.word('of') + ' ' + v.text.before + ' · ' + F.numbers(v.other, [v.v, v.b])(v.b)) + '</span>') + '</div>'
      + '<div class="bar"><i style="width:' + r1(Math.max(0, q || 0) / top * 100) + '%;background:' + (good === null ? 'var(--brand)' : good ? 'var(--good)' : 'var(--bad)') + '"></i>' + (q === null ? '' : '<b style="left:' + r1(100 / top) + '%"></b>') + '</div>';
  }

  /* ── rows of bars: hbar, rank, bullet, funnel, waterfall, variance ─────── */
  function bars(el: any, v: any, w: any, h: any) {
    var F = v.X.format, it = v.items, type = v.chart, fmt = F.numbers(v.metric, it.map(function (x: any) { return x.v; })), full = F.numbers(v.metric, it.map(function (x: any) { return x.v; }).concat(it.map(function (x: any) { return x.b; })), 'full');
    var picked = v.pick[v.X.block.by[0]], list: any, rate = v.metric.format === 'pct', same = v.X.same || function (x: any) { return x; }, over = v.layers || [];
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
        var to = type === 'variance' ? (x.v === null || x.b === null ? null : x.v - x.b) : type === 'bullet' && !rate ? (x.b ? x.v / x.b : null) : x.v;
        return { k: (type === 'rank' ? (i + 1) + '. ' : '') + label(v, x.k, v.dates), from: 0, to: to, x: x, mark: type === 'bullet' ? (rate ? x.b : 1) : type === 'variance' ? 0 : null };
      });
    }
    var all = [0]; list.forEach(function (x: any) { all.push(x.from || 0, x.to || 0, x.mark || 0); });
    over.forEach(function (l: any) { if (l.t === 'h') all.push(l.v); else all.push(l.from, l.to); });
    all = same(all);
    var least = Infinity, base = 0; if (type === 'waterfall' && v.kind) list.forEach(function (x: any) { least = Math.min(least, x.to || 0, x.sum ? Infinity : x.from); });
    least = Math.min.apply(null, same([least]));
    if (type === 'waterfall') { var step = Math.max.apply(null, all) - least; v.cut = least > 0 && isFinite(least) && step < 0.3 * least; if (v.cut) { base = least - step * 0.5; all = all.map(function (x) { return Math.max(x, base); }); list.forEach(function (x: any) { if (x.sum) x.from = base; }); } }      // small changes of a large total: the bars start later, and the subtitle says so
    var lo = Math.min.apply(null, all), hi = Math.max.apply(null, all), size = hi - lo || 1, P = function (x: any) { return r1((x - lo) / size * 100); };
    var steps = list.map(function (x: any) { return x.sum ? x.to : x.d; }), fs = type === 'waterfall' ? F.numbers(v.metric, steps) : fmt, two = v.kind && type !== 'bullet' && type !== 'waterfall' && !(type === 'variance' && rate) || type === 'funnel', fd = F.numbers(v.metric, list.map(function (x: any) { return x.to; }));
    var key = over.map(function (l: any) { return { c: l.t === 'h' ? 'var(--t2)' : 'var(--ly)', n: l.t === 'h' ? (l.name ? l.name + ' ' : '') + fmt(l.v) : l.name || fmt(l.from) + ' – ' + fmt(l.to), k: l.t === 'h' ? 'dash' : 'sq' }; });
    if (key.length && v.X.bare) { v.X.bare(key.map(function (k: any) { return Object.assign(k, { n: k.k === 'dash' && over.some(function (l: any) { return l.own; }) ? k.n.replace(/ [^ ]+$/, '') : k.n }); })); key = []; }
    if (key.length) h -= 26;
    var need = Math.min(two ? 34 : 24, Math.max(two ? 32 : 20, Math.floor(h / list.length) - 2)), gap = Math.max(2, Math.min(20, (h - list.length * need) / list.length - 1));
    var deep = r1((need - 12 + gap) / 2 + 0.5), lines = over.map(function (l: any) { return l.t === 'h' ? '<em style="left:' + P(l.v) + '%"></em>' : '<em class="zone" style="left:' + P(l.from) + '%;width:' + r1(P(l.to) - P(l.from)) + '%"></em>'; }).join('');
    el.innerHTML = (key.length ? legend(v, key) : '') + '<div class="rows' + (key.length ? ' under' : '') + '" style="row-gap:' + r1(gap) + 'px;--rh:' + need + 'px;--deep:' + deep + 'px">' + list.map(function (x: any, i: any) {
      var a = Math.min(x.from, x.to || 0), b = Math.max(x.from, x.to || 0), q = type === 'bullet' && x.x.b ? x.x.v / x.x.b : null, col = 'var(--brand)', val;
      if (type === 'bullet') { col = q === null || !v.metric.good ? 'var(--brand)' : (v.metric.good === 'up' ? q >= 1 : q <= 1) ? 'var(--good)' : 'var(--bad)'; val = rate ? esc(fmt(x.x.v)) : esc(share(v, q)); }
      else if (type === 'waterfall') { col = x.sum ? 'var(--brand)' : !v.kind ? 'var(--brand-2)' : !v.metric.good || !x.d ? 'var(--other)' : (x.d > 0) === (v.metric.good === 'up') ? 'var(--good)' : 'var(--bad)'; val = esc((x.sum || !v.kind || x.d <= 0 ? '' : '+') + fs(x.sum ? x.to : x.d)); }
      else if (type === 'variance') {
        var ch = F.change(v.metric, x.x.v, x.x.b); col = !ch || ch.good === null ? 'var(--brand)' : ch.good ? 'var(--good)' : 'var(--bad)';
        val = rate ? delta(v, x.x.v, x.x.b) : x.to === null ? '—' : esc((x.to > 0 ? '+' : '') + fd(x.to)) + '<small>' + delta(v, x.x.v, x.x.b) + '</small>';
      } else {
        if (x.x.other) col = 'var(--other)';
        val = esc(fmt(x.x.v)) + (type === 'funnel' ? '<small class="flat">' + (i && list[i - 1].x.v ? esc(share(v, x.x.v / list[i - 1].x.v) + ' ' + F.word('of previous')) : '&nbsp;') + '</small>' : v.kind ? '<small>' + delta(v, x.x.v, x.x.b) + '</small>' : '');
      }
      return '<div class="row' + (picked !== undefined && x.x && x.x.k !== picked ? ' dim' : '') + '" data-i="' + i + '"' + (x.x && !x.x.other ? ' data-pick="' + esc(x.x.k) + '"' : '') + '><span class="nm" title="' + esc(x.k) + '">' + esc(x.k) + '</span><span class="bar"><i style="left:' + P(a) + '%;width:' + Math.max(b > a ? 0.6 : 0, P(b) - P(a)) + '%;background:' + col + '"></i>'
        + lines + (x.mark !== null && x.mark !== undefined ? '<b style="left:' + P(x.mark) + '%"></b>' : '') + '</span><span class="val">' + val + '</span></div>';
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
    g += '<text x="' + c + '" y="' + (c - 1) + '" text-anchor="middle" class="big"' + (r < 44 ? ' style="font-size:' + r1(Math.max(11, Math.min(20, 1.7 * r / (wide(fmt(total)) / 12)))) + 'px"' : '') + '>' + esc(fmt(total)) + '</text><text x="' + c + '" y="' + (c + 17) + '" text-anchor="middle">' + esc(F.word('Total').toLowerCase()) + '</text>';
    el.innerHTML = '<div class="ring' + (side ? ' side' : '') + '">' + svg(size, size, g, v.X.title) + '<div class="legend">' + it.map(function (x: any) {
      return '<span><i class="sq" style="background:' + colour(x.colour) + '"></i>' + esc(cut(label(v, x.k), side ? lw - 60 : 150)) + ' <b>' + esc(share(v, x.v / total)) + '</b></span>'; }).join('') + '</div></div>';
    v.X.hover(el, function (x: any, y: any, e: any) {
      var t = e.target.closest && e.target.closest('path[data-i]'); if (!t) return '';
      var o = it[+t.dataset.i]; return '<b>' + esc(label(v, o.k)) + '</b>' + line(colour(o.colour), v.metric.name, full(o.v)) + line('', F.word('of the total'), share(v, o.v / total)) + (v.kind ? '<br>' + delta(v, o.v, o.b, v.text.before) : '');
    });
  }

  /* ── an axis with one or more series: line, area, bar, stacked, combo ──── */
  function plot(el: any, v: any, w: any, h: any) {
    var whole = v; v = windowed(v);
    var F = v.X.format, ALL = v.series, off = v.X.view.hidden, S = ALL.filter(function (s: any) { return !off[s.name]; }), n = v.axis.length, type = v.chart, single = ALL.length === 1 && !v.pal;          // one item left by a filter keeps its name and its colour
    if (!S.length) S = ALL;
    var over = (v.layers || []).filter(function (l: any) { return l.t !== 'path' || S.indexOf(ALL[l.of]) >= 0; }), paths = over.filter(function (l: any) { return l.t === 'path'; }), flags = over.filter(function (l: any) { return l.t === 'at'; });
    var paint = function (s: any) { return s.before ? 'var(--ly)' : single || (ALL.length === 2 && ALL[1].before) ? 'var(--brand)' : colour(s.colour); };
    var ink = function (l: any) { return ALL.length - (ALL[ALL.length - 1].before ? 1 : 0) > 1 ? paint(ALL[l.of]) : l.kind === 'trend' ? 'var(--ink)' : 'var(--c2)'; };
    var isBar = function (s: any) { return type === 'stacked' || type === 'bar' || (type === 'combo' && s === ALL[0]); };
    var key: any[] = single ? [] : ALL.map(function (s: any) { return { c: paint(s), n: s.name, k: isBar(s) ? 'sq' : s.before ? 'dash' : '', key: s.name, more: ALL.length > 1 && s.metric && !s.before && v.X.block.metrics.length > 1 ? info(s.metric) : '' }; });
    paths.forEach(function (l: any) { if (!key.some(function (k) { return k.n === l.name; })) key.push({ c: ALL.length > 1 && !ALL[1].before ? 'var(--t2)' : ink(l), n: l.name, k: l.kind === 'trend' ? 'dash' : '' }); });
    if (v.X.bare) { v.X.bare(key); key = []; }
    el.innerHTML = key.length ? legend(v, key) : '';
    var lh = key.length ? el.firstChild.offsetHeight + 4 : 0, H = Math.max(120, h - lh);
    // Two units never share one axis: they stand one above the other, over the same dates.
    var units = type === 'combo' && S.some(function (s: any) { return s.metric && s.metric.format !== S[0].metric.format; });
    var groups = units ? [S.filter(function (s: any) { return !s.metric || s.metric.format === S[0].metric.format; }), S.filter(function (s: any) { return s.metric && s.metric.format !== S[0].metric.format; })] : [S];
    var years = v.onTime && v.grain !== 'year', B = years ? 34 : 22, lanes: number[] = [], T = 10 + 15 * flagLanes(flags, n, w, lanes), space = H - B - T, panels = groups.map(function (g, i) {
      var ph = units ? (i ? space * 0.38 - 10 : space * 0.62 - 10) : space, top = T + (i ? space * 0.62 + 10 : 0), vals: any[] = [];
      if (type === 'stacked') { vals = v.axis.map(function (a: any, k: any) { return S.reduce(function (s: any, x: any) { return s + (x.before ? 0 : Math.max(0, x.values[k] || 0)); }, 0); }).concat(S.map(function (s: any) { return Math.min.apply(null, [0].concat(s.values)); })); }
      else g.forEach(function (s: any) { vals = vals.concat(s.values); });
      if (!i) over.forEach(function (l: any) { if (l.t === 'h') vals.push(l.v); else if (l.t === 'band') vals.push(l.from, l.to); else if (l.t === 'path') vals = vals.concat(l.values); });
      var A = v.X.axis(vals, ph < 90 ? 2 : ph < 200 ? 3 : 4, !g.some(function (s: any) { return isBar(s); }) && type !== 'area', g[0].metric || v.metric);
      return { s: g, A: A, h: ph, top: top, fmt: F.numbers(g[0].metric || v.metric, A.ticks, 'tick'), Y: function (x: any) { return r1(top + ph * (1 - (x - A.from) / (A.to - A.from))); } };
    });
    var L = 10 + Math.max.apply(null, panels.map(function (p) { return Math.max.apply(null, p.A.ticks.map(function (t: any) { return wide(p.fmt(t)); })); })), right = 12, iw = Math.max(40, w - L - right);
    var barsHere = S.some(isBar), band = iw / n, X = function (i: any) { return r1(barsHere ? L + band * (i + 0.5) : n === 1 ? L + iw / 2 : L + i * iw / (n - 1)); };
    var g = '', one = barsHere ? band : n > 1 ? iw / (n - 1) : iw;
    flags.forEach(function (l: any) { if (l.j > l.i) { var a = Math.max(L, X(l.i) - one / 2), b = Math.min(w - right, X(l.j) + one / 2); g += '<rect x="' + r1(a) + '" y="' + T + '" width="' + r1(b - a) + '" height="' + space + '" class="zone"/>'; } });
    over.forEach(function (l: any) { if (l.t === 'band') { var y2 = panels[0].Y(l.to), y1 = panels[0].Y(l.from); g += '<rect x="' + L + '" y="' + y2 + '" width="' + iw + '" height="' + r1(Math.max(1, y1 - y2)) + '" class="zone"/>'; } });
    panels.forEach(function (p) {
      p.A.ticks.forEach(function (t: any) { g += '<line x1="' + L + '" x2="' + (w - right) + '" y1="' + p.Y(t) + '" y2="' + p.Y(t) + '" stroke="' + (t === 0 ? 'var(--line)' : 'var(--grid)') + '"/><text x="' + (L - 6) + '" y="' + (p.Y(t) + 4) + '" text-anchor="end">' + esc(p.fmt(t)) + '</text>'; });
      var cols = p.s.filter(function (s: any) { return isBar(s); }), lines = p.s.filter(function (s: any) { return cols.indexOf(s) < 0; }), zero = Math.max(0, p.A.from);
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
    g += marks(v, over, flags, lanes, { L: L, R: w - right, T: T, bottom: T + space, X: X, p: panels[0], ink: ink, fmt: function (x: number) { return F.numbers(panels[0].s[0].metric || v.metric, [x])(x); } });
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
    whole.cut = v.cut = panels.some(function (p) { return p.A.cut; });
    var cur = el.querySelector('.cur'), clear = function () { cur.setAttribute('opacity', 0); return ''; };
    v.X.hover(el, function (x: any, y: any) {
      if (y < lh || x < L - 12) return clear();
      var i = Math.max(0, Math.min(n - 1, barsHere ? Math.floor((x - L) / band) : Math.round((x - L) / (iw / Math.max(1, n - 1))))), t = '<b>' + esc(v.onTime ? F.date(v.axis[i], v.grain) : label(v, v.axis[i])) + '</b>';
      cur.setAttribute('opacity', 1); cur.firstChild.setAttribute('x1', X(i)); cur.firstChild.setAttribute('x2', X(i));
      S.forEach(function (s: any) { if (s.values[i] === null && S.length > 3) return; var m = s.metric || v.metric; t += line(paint(s), s.before && v.yearBefore ? F.date(v.yearBefore[i], v.grain) : s.before && v.beforeKeys && v.beforeKeys[i] ? F.date(v.beforeKeys[i], v.grain) : s.name, F.numbers(m, s.values, 'full')(s.values[i])); });
      paths.forEach(function (l: any) { if (l.values[i] !== null) t += line(ink(l), l.name, F.numbers(ALL[l.of].metric || v.metric, l.values, 'full')(l.values[i])); });
      if (v.totals && S.length > 1 && S.length === ALL.length) t += line('', F.word('Total').toLowerCase(), F.numbers(v.metric, v.totals, 'full')(v.totals[i]));
      flags.forEach(function (l: any) { if (i >= l.i && i <= l.j) t += '<br>' + esc(l.name); });
      var was = S.filter(function (s: any) { return s.before; })[0]; if (was && !S[0].before) t += '<br>' + delta(v, S[0].values[i], was.values[i]);
      return t;
    }, clear);
    if (v.onTime && n > 3) zoomable(el, v.X, { x0: L, x1: w - right, y0: T, y1: T + space }, function (a, b) {
      var place = function (x: number) { return Math.max(0, Math.min(n - 1, barsHere ? Math.floor((x - L) / band) : Math.round((x - L) / (iw / (n - 1))))); }, i = place(a[0]), j = place(b[0]); if (j <= i) return;
      v.X.view.zoom = { keys: [v.axis[i], v.axis[j]] }; v.X.again();
    });
  }
  /** The texts of dates on lines of their own above the plot, so that none covers another: how many lines, and in lane[] whose is which. */
  function flagLanes(flags: any[], n: number, w: number, lane: number[]) {
    var ends: number[] = [], iw = w - 60;
    flags.forEach(function (l, k) { var x = 50 + iw * (l.i + (l.j > l.i ? 0 : 0.5)) / n, len = wide(cut(l.name, 170)) + 14, from = x + len > w ? x - len : x, i = 0; while (i < 2 && ends[i] !== undefined && ends[i] > from) i++; ends[i] = from + len; lane[k] = i; });
    return ends.length;
  }
  /** Averages, targets, trends and dates over the marks of a plot. */
  function marks(v: any, over: any[], flags: any[], lane: number[], o: any) {
    var g = '', levels = over.filter(function (l) { return l.t === 'h'; }).sort(function (a, b) { return b.v - a.v; }), ys = D.apart(levels.map(function (l) { return o.p.Y(l.v) - 5; }), 14, o.T + 8, o.bottom - 2);
    over.forEach(function (l) {
      if (l.t === 'path') g += '<path d="' + l.values.map(function (x: any, i: number) { return x === null ? '' : (i && l.values[i - 1] !== null ? 'L' : 'M') + o.X(i) + ' ' + o.p.Y(x); }).join('') + '" fill="none" stroke="' + o.ink(l) + '" stroke-width="' + (l.kind === 'trend' ? '1.5" stroke-dasharray="2 4' : '2') + '" stroke-linejoin="round" stroke-linecap="round"/>';
      if (l.t === 'band' && l.name) g += '<text class="halo" x="' + (o.L + 6) + '" y="' + (o.p.Y(l.to) + 13) + '">' + esc(l.name) + '</text>';
    });
    levels.forEach(function (l, k) { g += '<line x1="' + o.L + '" x2="' + o.R + '" y1="' + o.p.Y(l.v) + '" y2="' + o.p.Y(l.v) + '" stroke="var(--t2)" stroke-width="1.5" stroke-dasharray="6 4"/><text class="lab halo" x="' + o.R + '" y="' + r1(ys[k]) + '" text-anchor="end">' + esc((l.name ? l.name + ' ' : '') + o.fmt(l.v)) + '</text>'; });
    flags.forEach(function (l, k) {
      var x = o.X(l.i), t = cut(l.name, 170), y = o.T - 3 - 15 * lane[k], left = x + 8 + wide(t) > o.R + 10;
      if (l.j === l.i) g += '<line x1="' + x + '" x2="' + x + '" y1="' + (y - 9) + '" y2="' + o.bottom + '" stroke="var(--t2)" stroke-dasharray="3 3"/>';
      g += '<text class="lab" x="' + (left ? x - 5 : x + 5) + '" y="' + y + '"' + (left ? ' text-anchor="end"' : '') + '>' + esc(t) + '</text>';
    });
    return g;
  }
  function narrow(v: any, w: number) { var band = (w - 60) / v.items.length; return v.items.some(function (x: any) { return wide(x.k) > Math.min(130, band) - 4; }); }
  /** Columns by group: names that do not fit under their column stand beside horizontal bars instead. */
  function bar(el: any, v: any, w: any, h: any) {
    if (v.series) return plot(el, v, w, h);
    if (v.X.rows || narrow(v, w)) return bars(el, v, w, h);
    var was: any[] = v.kind ? [{ name: v.text.before, before: true, metric: v.metric, values: v.items.map(function (x: any) { return x.b; }) }] : [];
    plot(el, Object.assign({}, v, { axis: v.items.map(function (x: any) { return x.k; }), onTime: false, series: [{ name: v.text.now || v.metric.name, metric: v.metric, colour: 1, values: v.items.map(function (x: any) { return x.v; }) }].concat(was) }), w, h);
  }

  /* ── two measures per item ─────────────────────────────────────────────── */
  function scatter(el: any, v: any, w: any, h: any) {
    var F = v.X.format, B = v.X.block, ms = B.metrics.map(function (m: any) { return v.X.metrics[m]; }), z = v.X.view.zoom, near = z && z.x ? v.items.filter(function (p: any) { return p.x >= z.x[0] && p.x <= z.x[1] && p.y >= z.y[0] && p.y <= z.y[1]; }) : [], it = near.length ? near : v.items, xs = it.map(function (p: any) { return p.x; }), ys = it.map(function (p: any) { return p.y; });
    if (near.length) v.X.view.on = true;
    var ax = v.X.axis(xs, w < 420 ? 3 : 5, true, ms[0]), ay = v.X.axis(ys, h < 220 ? 3 : 4, true, ms[1]), fx = F.numbers(ms[0], ax.ticks, 'tick'), fy = F.numbers(ms[1], ay.ticks, 'tick');
    var L = 10 + Math.max.apply(null, ay.ticks.map(function (t: any) { return wide(fy(t)); })), T = 24, R = 16, H = h, bottom = 40, iw = w - L - R, ih = H - T - bottom, zm = Math.max.apply(null, it.map(function (p: any) { return Math.abs(p.z || 0); })) || 1;
    var X = function (t: any) { return r1(L + iw * (t - ax.from) / (ax.to - ax.from)); }, Y = function (t: any) { return r1(T + ih * (1 - (t - ay.from) / (ay.to - ay.from))); }, g = '';
    ay.ticks.forEach(function (t: any) { g += '<line x1="' + L + '" x2="' + (w - R) + '" y1="' + Y(t) + '" y2="' + Y(t) + '" stroke="var(--grid)"/><text x="' + (L - 6) + '" y="' + (Y(t) + 4) + '" text-anchor="end">' + esc(fy(t)) + '</text>'; });
    ax.ticks.forEach(function (t: any) { g += '<text x="' + X(t) + '" y="' + (T + ih + 17) + '" text-anchor="middle">' + esc(fx(t)) + '</text>'; });
    g += '<text x="0" y="12" class="yr">↑ ' + esc(ms[1].name) + '</text><text x="' + (w - R) + '" y="' + (H - 4) + '" text-anchor="end" class="yr">' + esc(ms[0].name) + ' →</text>';
    var rad = function (p: any) { return ms[2] ? 4 + 14 * Math.sqrt(Math.abs(p.z || 0) / zm) : 5; };
    it.slice().sort(function (a: any, b: any) { return rad(b) - rad(a); }).forEach(function (p: any) { g += '<circle cx="' + X(p.x) + '" cy="' + Y(p.y) + '" r="' + r1(rad(p)) + '" fill="var(--brand)" fill-opacity=".62" stroke="var(--card)" stroke-width="1.5"/>'; });
    var says: { y: number; s: string }[] = [];          // the texts of the lines, all at the right end
    (v.layers || []).forEach(function (l: any) {
      if (l.t === 'fit') {
        var a = Math.max(ax.from, Math.min.apply(null, xs)), b = Math.min(ax.to, Math.max.apply(null, xs)), at = function (x: number) { return l.a + l.b * x; }, cross = function (y: number) { return (y - l.a) / l.b; };
        if (l.b) { var c1 = cross(ay.from), c2 = cross(ay.to); a = Math.max(a, Math.min(c1, c2)); b = Math.min(b, Math.max(c1, c2)); }
        if (b > a) g += '<line x1="' + X(a) + '" y1="' + Y(at(a)) + '" x2="' + X(b) + '" y2="' + Y(at(b)) + '" stroke="var(--ink)" stroke-width="1.5" stroke-dasharray="2 4" stroke-linecap="round"/>', says.push({ y: +Y(at(b)) + (l.b < 0 ? 15 : -8), s: l.name + ' · R² ' + F.numbers({}, [l.r2])(l.r2) });
      } else if (l.t === 'cross') {
        if (l.x >= ax.from && l.x <= ax.to) g += '<line x1="' + X(l.x) + '" x2="' + X(l.x) + '" y1="' + T + '" y2="' + (T + ih) + '" stroke="var(--t2)" stroke-dasharray="6 4"/><text class="halo" x="' + (+X(l.x) + 5) + '" y="' + (T + 9) + '">' + esc(l.name + ' ' + F.numbers(ms[0], xs.concat(l.x))(l.x)) + '</text>';
        if (l.y >= ay.from && l.y <= ay.to) g += '<line x1="' + L + '" x2="' + (w - R) + '" y1="' + Y(l.y) + '" y2="' + Y(l.y) + '" stroke="var(--t2)" stroke-dasharray="6 4"/>', says.push({ y: +Y(l.y) - 5, s: l.name + ' ' + F.numbers(ms[1], ys.concat(l.y))(l.y) });
      }
    });
    says.sort(function (a, b) { return a.y - b.y; }); D.apart(says.map(function (s) { return s.y; }), 14, T + 10, T + ih - 4).forEach(function (y: number, i: number) { g += '<text class="lab halo" x="' + (w - R) + '" y="' + r1(y) + '" text-anchor="end">' + esc(says[i].s) + '</text>'; });
    var taken: number[][] = []; if (it.length <= 12) it.forEach(function (p: any) {          // a name that would cover another stays in the tooltip
      var name = cut(p.k, 120), len = wide(name), end = X(p.x) + rad(p) + 6 + len > w, x0 = end ? X(p.x) - rad(p) - 4 - len : X(p.x) + rad(p) + 4, y = Y(p.y) + 4; if (x0 < L || taken.some(function (t) { return t[0] < x0 + len && t[1] > x0 && Math.abs(t[2] - y) < 14; })) return; taken.push([x0, x0 + len, y]);
      g += '<text class="lab" x="' + (end ? X(p.x) - rad(p) - 4 : X(p.x) + rad(p) + 4) + '" y="' + y + '"' + (end ? ' text-anchor="end"' : '') + '>' + esc(name) + '</text>';
    });
    el.innerHTML = svg(w, H, g, v.X.title); v.cut = ax.cut || ay.cut;
    v.X.hover(el, function (x: any, y: any) {
      var best: any = null, d = 26 * 26; it.forEach(function (p: any) { var e = Math.pow(X(p.x) - x, 2) + Math.pow(Y(p.y) - y, 2); if (e < d) { d = e; best = p; } });
      return best ? '<b>' + esc(best.k) + '</b>' + ms.map(function (m: any, i: any) { var k = 'xyz'[i]; return line('', m.name, F.numbers(m, it.map(function (p: any) { return p[k]; }), 'full')(best[k])); }).join('') : '';
    });
    zoomable(el, v.X, { x0: L, x1: w - R, y0: T, y1: T + ih, both: true }, function (a, b) {
      var ux = function (x: number) { return ax.from + (x - L) / iw * (ax.to - ax.from); }, uy = function (y: number) { return ay.from + (1 - (y - T) / ih) * (ay.to - ay.from); }, box = { x: [ux(a[0]), ux(b[0])], y: [uy(b[1]), uy(a[1])] };
      if (it.some(function (p: any) { return p.x >= box.x[0] && p.x <= box.x[1] && p.y >= box.y[0] && p.y <= box.y[1]; })) { v.X.view.zoom = box; v.X.again(); }
    });
  }

  /* ── tables ────────────────────────────────────────────────────────────── */
  function heatmap(el: any, v: any) {
    var F = v.X.format, vals: any[] = []; v.items.forEach(function (x: any) { vals = vals.concat(x.cells); });
    var ok = (v.X.same ? v.X.same(vals) : vals).filter(function (x: any) { return x !== null; }), lo = Math.min.apply(null, ok), hi = Math.max.apply(null, ok), fmt = F.numbers(v.metric, vals), names = v.X.labels;
    el.innerHTML = '<div class="tw"><table class="heat"><thead><tr><th scope="col">' + esc(names[v.X.block.by[0]]) + '</th>' + v.cols.map(function (c: any) { return '<th scope="col">' + esc(label(v, c, v.colDates)) + '</th>'; }).join('') + '</tr></thead><tbody>'
      + v.items.map(function (x: any) { return '<tr><th scope="row">' + esc(label(v, x.k, v.dates)) + '</th>' + x.cells.map(function (c: any) { var a = c === null ? 0 : hi === lo ? 0.4 : 0.06 + 0.8 * (c - lo) / (hi - lo); return '<td' + (c === null ? '' : ' style="background:rgba(var(--brand-rgb),' + r1(a * 10) / 10 + ')' + (a > 0.55 ? ';color:var(--dx-o' + Math.floor(a * 10) + ',#fff)' : '') + '"') + '>' + esc(fmt(c)) + '</td>'; }).join('') + '</tr>'; }).join('') + '</tbody></table></div>';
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

  var TYPES: Dict = { kpi: kpi, gauge: gauge, line: plot, area: plot, stacked: plot, combo: plot, bar: bar, hbar: bars, rank: bars, bullet: bars, funnel: bars, waterfall: bars, variance: bars, donut: donut, scatter: scatter, heatmap: heatmap, table: table };
  /** A drawing of draw.ts, put into the page: its tooltip, what a click opens, and the turning of a 3D chart. */
  function drawn(el: any, v: any, w: any, h: any) {
    var o = D.DRAW[v.chart](v, w, h); v.cut = !!o.cut;
    el.innerHTML = o.turn ? '<div class="turn" tabindex="0" role="group" aria-label="' + esc(v.X.title) + '">' + o.html + '</div>' : o.html;
    if (o.hover) v.X.hover(el, function (x: any, y: any, e: any) { return o.hover(x, y, e); });
    var box = el.querySelector('.turn');
    if (o.turn) turning(el, v, o.turn, function () { if (!box.isConnected) return;          // the block was drawn anew meanwhile
      o = D.DRAW[v.chart](v, w, h); box.innerHTML = o.html; });
    el.onclick = o.open ? function (e: any) { var t = e.target.closest('[data-open]'); if (t && o.open(t.dataset.open)) drawn(el, v, w, h); } : null;
  }

  /* ── one small chart per item, on one scale ────────────────────────────── */
  var ROWED: Record<string, number> = { hbar: 1, rank: 1, bullet: 1, funnel: 1, waterfall: 1, variance: 1 }, PLOTS: Record<string, number> = { line: 1, area: 1, bar: 1, stacked: 1, combo: 1, scatter: 1, donut: 1 };
  function facets(el: any, v: any, w: any, h: any) {
    var X = v.X, P = v.facets, n = P.length, type = P[0].v.chart, rowed = ROWED[type], slim = type === 'heatmap' ? Math.min(w, 100 + 58 * P[0].v.cols.length) : rowed ? 240 : 210, fit = Math.max(1, Math.floor((w + 18) / (slim + 18))), cols = Math.min(n, fit, n <= 4 ? n : n <= 8 ? Math.ceil(n / 2) : 4); if (n === 4 && cols === 3) cols = 2;
    var rows = Math.ceil(n / cols), pw = Math.floor((w - (cols - 1) * 18) / cols), heard: any[][] = [], at = 0, key: any[] = [];
    if (type === 'bar' && !P[0].v.series && P.some(function (p: any) { return narrow(p.v, pw); })) rowed = 1;
    var most = Math.max.apply(null, P.map(function (p: any) { return (p.v.items || []).length; })), least = rowed ? Math.max(80, most * (P[0].v.kind && type !== 'bullet' ? 35 : 25)) : PLOTS[type] || type === 'histogram' ? 150 : type === 'heatmap' ? 37 * (most + 1) + (slim < 100 + 58 * P[0].v.cols.length ? 24 : 8) : D.ROWS[type] ? Math.max(110, most * 26 + 28) : 200;
    var pane = function (box: any, p: any, ph: number, same: any) {
      at = 0; p.v.X = Object.assign({}, X, { same: same, rows: rowed && type === 'bar', bare: function (it: any[]) { it.forEach(function (x) { var k = Array.isArray(x) ? { c: x[0], n: x[1], k: x[2] === undefined ? 'sq' : x[2] } : x; if (!key.some(function (y) { return y.n === k.n; })) key.push(k); }); },
        axis: function (vals: any, c: any, l: any, m: any) { return X.axis(same(vals), c, l, m); } });
      (TYPES[p.v.chart] || drawn)(box, p.v, pw, ph);
    };
    // the first round only listens to the values of every panel, the second draws all of them on the scale that holds them all
    var air = document.createElement('div'); P.forEach(function (p: any) { pane(air, p, least, function (vals: any[]) { heard[at] = (heard[at] || []).concat(vals); at++; return vals; }); });
    el.innerHTML = (key.length ? legend(v, key) : '') + '<div class="fac" style="grid-template-columns:repeat(' + cols + ',minmax(0,1fr))">' + P.map(function (p: any) { return '<div class="pan"><h3 title="' + esc(p.t) + '">' + esc(p.t) + '</h3><div class="pb"></div></div>'; }).join('') + '</div>';
    var lh = key.length ? el.firstChild.offsetHeight + 4 : 0, ph = Math.max(least, Math.floor((h - lh - (rows - 1) * 12) / rows) - 24), boxes = el.querySelectorAll('.pb');
    P.forEach(function (p: any, i: number) { boxes[i].style.height = ph + 'px'; pane(boxes[i], p, ph, function () { return heard[at++]; }); });
    v.cut = P.some(function (p: any) { return p.v.cut; });
  }
  function draw(el: any, v: any, w: any, h: any, X: any) {
    v.X = X; if (!X.view) X.view = { hidden: {}, zoom: null, turn: null }; X.view.on = false;
    if (!X.again) X.again = function () { draw(el, v, w, h, X); };
    if (v.empty) { el.innerHTML = '<div class="empty">' + esc(X.format.word('No data for this selection')) + '</div>'; return; }
    var to = v.facets ? facets : TYPES[v.chart] || drawn; to(el, v, w, h);
    if (el.clientWidth && el.clientWidth < w && el.scrollWidth > el.clientWidth) to(el, v, el.clientWidth, h);          // higher than the card: leave room for the scroll bar
    toggles(el, X);
    if (X.view.on) { el.insertAdjacentHTML('beforeend', '<button type="button" class="zr">' + esc(X.format.word('Reset zoom')) + '</button>'); el.querySelector('.zr').onclick = function () { X.view.zoom = null; X.again(); }; }
  }
  (root as Dict).DixiChart = { draw: draw, esc: esc, types: Object.keys(TYPES).concat(Object.keys(D.DRAW)) };
})(typeof self !== 'undefined' ? self : this);
