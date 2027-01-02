/* page-kit/page.ts — the page itself: header, filters, the grid and the redraw. The blocks come from <script id="dixi-page">
 * (reportpage.js wrote and checked them), the numbers from rows.js, the drawing from charts.js.
 * Runs in the sandbox of a report, also in a file sent by e-mail: no network. */
/* eslint-disable no-unused-vars -- ingestInlineGz is called by Dixi */
var DixiPage = (function () {
  'use strict';
  var R = window.DixiRows, C = window.DixiChart, L = window.DixiLook, esc = C.esc, $ = function (s: string, el?: any): any { return (el || document).querySelector(s); };
  var P = JSON.parse($('#dixi-page').textContent), F = R.formats(P), W = F.word;
  if (P.colors) R.kit(P.colors);                                                                       // the theme of the page (viz/style.ts)
  var LOOK = JSON.parse($('#dixi-look').textContent).page || {};        // own order and colours of values, per column
  var rows: Dict = {}, columns: Dict = {}, state: Dict = {}, sorts: Dict = {}, opened: Dict = {}, views: Dict = {}, metrics: Dict = {}, palettes: Dict = {}, loaded = false;
  (window.DIXI_MODEL ? window.DIXI_MODEL.metrics : []).forEach(function (m: any) { metrics[m.id] = m; });
  var metric = function (id: any, rs: any) { return window.Dixi.metric(id, rs); };

  /* ── tooltip: hover with a mouse, tap with a finger ───────────────────── */
  var tip = $('#tip'), owner: any = null;
  function hide() { tip.classList.remove('on'); if (owner && owner.off) owner.off(); owner = null; }
  function show(x: any, y: any, html: any, el: any) {
    tip.innerHTML = html; tip.classList.add('on'); owner = el;
    var r = tip.getBoundingClientRect(), vw = document.documentElement.clientWidth, vh = document.documentElement.clientHeight, left = x + 14, top = y + 14;
    if (left + r.width > vw - 8) left = x - r.width - 14;
    if (top + r.height > vh - 8) top = y - r.height - 14;
    tip.style.left = Math.max(8, left) + 'px'; tip.style.top = Math.max(8, top) + 'px';
  }
  function hover(el: any, fn: any, off: any) {
    el.off = off || null;
    var go = function (e: any) { var r = el.getBoundingClientRect(), html = fn(e.clientX - r.left + el.scrollLeft, e.clientY - r.top + el.scrollTop, e); if (html) show(e.clientX, e.clientY, html, el); else if (owner === el) hide(); };
    el.onpointermove = function (e: any) { if (e.pointerType === 'mouse') go(e); };
    el.onpointerdown = function (e: any) { if (e.pointerType !== 'mouse') { if (owner && owner !== el) hide(); e.stopPropagation(); go(e); } };
    el.onpointerleave = function (e: any) { if (e.pointerType === 'mouse' && owner === el) hide(); };
  }
  document.addEventListener('pointerdown', function () { if (owner) hide(); });
  window.addEventListener('scroll', function () { if (owner) hide(); }, { passive: true });

  /* ── filters: values come from the data, one value alone is not a choice ─ */
  function choices(f: any) {
    var vals: any[] = [], seen: Dict = {}, grain = f.grain;
    Object.keys(rows).forEach(function (q) { if (columns[q].indexOf(f.by) >= 0) rows[q].forEach(function (r: any) { if (r[f.by] !== null && r[f.by] !== undefined && r[f.by] !== '') vals.push(r[f.by]); }); });
    if (R.isDate(vals)) { f.grain = grain = grain || R.grainOf(vals); f.date = true; vals = Array.from(R.groupBy(vals.map(function (v) { return { v: v }; }), 'v', grain).keys()); }
    vals.forEach(function (v) { seen[String(v)] = 1; });
    var out = Object.keys(seen).sort(L.comparer((L.own(LOOK, f.by) || {}).order));
    return f.date ? out.reverse() : out;
  }
  function drawFilters() {
    var html = P.filters.map(function (f: any, i: any) {
      if (f.values.length < 2) return '';
      var one = P.blocks.some(function (b: any) { return b.time === f.by && b.period === 'latest'; }), first = W(f.date && one ? 'Latest' : 'All'), name = function (v: any) { return f.date ? F.date(v, f.grain) : v; }, now = state[f.by];
      if (f.values.length <= 6) return '<div class="f" role="group" aria-label="' + esc(f.label) + '"><span>' + esc(f.label) + '</span>' + [''].concat(f.values).map(function (v) { return '<button type="button" class="chip" data-f="' + i + '" data-v="' + esc(v) + '" aria-pressed="' + ((now || '') === v) + '">' + esc(v === '' ? first : name(v)) + '</button>'; }).join('') + '</div>';
      return '<label class="f">' + esc(f.label) + ' <select id="f-' + i + '" data-f="' + i + '" aria-label="' + esc(f.label) + '"><option value="">' + esc(first) + '</option>' + f.values.map(function (v: any) { return '<option value="' + esc(v) + '"' + (now === v ? ' selected' : '') + '>' + esc(name(v)) + '</option>'; }).join('') + '</select></label>';
    }).join('');
    if (html && P.filters.some(function (f: any) { return state[f.by]; })) html += '<button type="button" class="chip reset" data-reset="1">' + esc(W('Reset')) + '</button>';
    $('#filters').innerHTML = html; $('#filters').hidden = !html;
  }
  function choose(by: any, v: any) { if (v) state[by] = v; else delete state[by]; hide(); drawFilters(); drawAll(); }
  $('#filters').addEventListener('click', function (e: any) {
    var t = e.target.closest('button'); if (!t) return;
    if (t.dataset.reset) { state = {}; drawFilters(); drawAll(); return; }
    var i = t.dataset.f, v = t.dataset.v; choose(P.filters[i].by, v);
    var again: any = [].filter.call($('#filters').querySelectorAll('.chip'), function (b: any) { return b.dataset.f === i && b.dataset.v === v; })[0]; if (again) again.focus();
  });
  $('#filters').addEventListener('change', function (e: any) { if (e.target.dataset.f) { var id = e.target.id; choose(P.filters[e.target.dataset.f].by, e.target.value); if ($('#' + id)) $('#' + id).focus(); } });

  /* ── the grid ──────────────────────────────────────────────────────────── */
  var TALL: Record<string, number> = { table: 1, calendar: 1, multiples: 1, gantt: 1, ridge: 1 };                       // on a phone as high as they need
  var grid = $('#grid'), kinds: Record<string, number> = { kpi: 1, gauge: 1 }, PLOT: Record<string, number> = { line: 1, area: 1, bar: 1, stacked: 1, combo: 1, scatter: 1, share: 1, cumulative: 1 };       // their labels may stand past the edge of the card body
  grid.innerHTML = P.blocks.map(function (b: any, i: any) {
    return '<section class="card' + (kinds[b.chart] ? ' kpi' : '') + '" id="b-' + esc(b.id) + '" data-id="' + esc(b.id) + '"><div class="hd"><h2>' + esc(b.title) + '<small></small></h2>' + (b.metrics.length === 1 ? '<span data-dixi-info="' + esc(b.metrics[0]) + '"></span>' : '') + (kinds[b.chart] || b.chart === 'note' ? '' : '<button type="button" class="mx" data-max="' + i + '" aria-label="' + esc(W('Make larger')) + '" title="' + esc(W('Make larger')) + '"><svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M8.5 1.5h4v4M5.5 12.5h-4v-4M12.5 1.5 8 6M1.5 12.5 6 8"/></svg></button>') + '</div><div class="bd' + (PLOT[b.chart] && !b.facet ? ' plot' : '') + '" data-i="' + i + '"></div></section>';
  }).join('');
  /** The colours of a column's items: one set for the whole page, from all rows, so neither a filter nor another chart changes them. */
  function palette(col: any) {
    return palettes[col] || (palettes[col] = R.palette(col, P.blocks.filter(function (b: any) { return R.colouredBy(b) === col; })
      .map(function (b: any) { return { rows: rows[b.query] || [], value: function (rs: any) { return metric(b.metrics[0], rs); } }; }), (L.own(LOOK, col) || {}).colors));
  }
  var heights: number[] = [];          // of the cards with one chart per group: they grow with the number of groups
  function drawOne(b: any, i: number) {
    if (heights[i]) grid.children[i].style.height = heights[i] + 'px';
    var card = grid.children[i], el = $('.bd', card), small = $('h2 small', card), px = function (k: 'width' | 'height', n: number) { return Math.min(n, Math.floor(parseFloat(getComputedStyle(el)[k])) || n); },          // clientWidth rounds up, and one pixel too many brings scroll bars
      w = px('width', el.clientWidth), high = function () { return card.style.height === 'auto' && !card.classList.contains('max') ? 0 : px('height', el.clientHeight); };
    try {
      if (b.chart === 'note') { el.innerHTML = '<div class="note">' + b.text.split(/\n+/).map(function (p: any) { return '<p>' + esc(p) + '</p>'; }).join('') + '</div>'; return; }
      var X = { rows: rows, columns: columns, metric: metric, metrics: metrics, filters: P.filters, state: state, period: window.DIXI_PERIOD || null, format: F, palette: palette, look: LOOK, today: new Date().toISOString().slice(0, 10) };
      var v = R.build(b, X), sub = function () { return [b.sub].concat(v.sub, v.notes, v.cut ? [W('axis does not start at zero')] : []).filter(Boolean).join(' · '); };
      small.textContent = sub(); card.classList.toggle('small', w < 170); card.classList.toggle('can', P.filters.some(function (f: any) { return f.by === b.by[0]; }) && !kinds[b.chart]);
      el.onpointermove = el.onpointerdown = el.onpointerleave = el.onclick = null;
      C.draw(el, v, w, high(), { format: F, hover: hover, axis: R.axis, block: b, metrics: metrics, labels: P.labels, title: b.title, locale: P.locale, sort: sorts[b.id] || R.sortOf(b, LOOK), all: opened[b.id], view: views[b.id] || (views[b.id] = { hidden: {}, zoom: null, turn: null }), again: function () { hide(); drawOne(b, i); } });
      if (v.cut) { var h = small.offsetHeight; small.textContent = sub(); if (small.offsetHeight !== h) C.draw(el, v, w, high(), v.X); }
      var more = heights[i] && !card.classList.contains('max') ? el.scrollHeight - el.clientHeight : 0; if (more > 0) { card.style.height = heights[i] + more + 'px'; C.draw(el, v, px('width', el.clientWidth), high(), v.X); }
    } catch (e) {
      el.innerHTML = '<div class="empty">' + esc(W('Could not draw this chart')) + '</div>';
      setTimeout(function () { throw e; });                                    // the other charts stay; the page check of Dixi hears about it
    }
  }
  function drawAll() { if (loaded) P.blocks.forEach(drawOne); }
  function arrange() {
    var f = window.DixiLayout.fit(P.blocks, grid.clientWidth);
    grid.style.gridTemplateColumns = 'repeat(' + f.cols + ',minmax(0,1fr))';
    P.blocks.forEach(function (b: any, i: any) {
      var s = grid.children[i].style, free = b.chart === 'note' || ((TALL[b.chart] || b.facet) && f.cols === 2), grow = !free && !b.facet && (b.chart === 'table' || b.chart === 'heatmap') && f.blocks[i].span === f.cols;
      s.gridColumn = 'span ' + f.blocks[i].span; s.height = free || grow ? 'auto' : f.blocks[i].h + 'px'; s.maxHeight = free ? 'none' : grow ? f.blocks[i].h + 'px' : '';
      heights[i] = b.facet && !free && f.blocks[i].span === f.cols ? f.blocks[i].h : 0;
      grid.children[i].classList.toggle('grow', grow);                         // a table or a heatmap with a row of its own is as high as its rows, up to h
    });
  }
  grid.addEventListener('click', function (e: any) {
    var bd = e.target.closest('.bd'); if (!bd) return;
    var b = P.blocks[+bd.dataset.i], t = e.target.closest('[data-sort],[data-all],[data-pick]'); if (!t) return;
    if (t.dataset.sort !== undefined) { var c = +t.dataset.sort, s = sorts[b.id] || R.sortOf(b, LOOK); sorts[b.id] = { c: c, dir: s.c === c ? -s.dir : c < b.by.length ? 1 : -1 }; drawOne(b, +bd.dataset.i); $('[data-sort="' + c + '"]', bd).focus(); }
    else if (t.dataset.all) { opened[b.id] = true; drawOne(b, +bd.dataset.i); }
    else { var f = P.filters.filter(function (x: any) { return x.by === b.by[0] && x.values.length > 1; })[0]; if (f) choose(f.by, state[f.by] === t.dataset.pick ? '' : t.dataset.pick); }
  });
  /* ── one chart as large as the window ──────────────────────────────────── */
  var large = -1, came = 0;
  function enlarge(i: number) {
    var old = large; if (old < 0) came = window.scrollY;
    if (old >= 0) grid.children[old].classList.remove('max');
    large = i === old ? -1 : i; $('.page').classList.toggle('maxed', large >= 0); hide();
    [old, large].forEach(function (n) { if (n < 0) return; var c = grid.children[n], m = $('.mx', c); c.classList.toggle('max', n === large); m.title = W(n === large ? 'Close' : 'Make larger'); m.setAttribute('aria-label', m.title); drawOne(P.blocks[n], n); });
    if (large < 0) window.scrollTo(0, came);
  }
  document.addEventListener('click', function (e: any) { var m = e.target.closest && e.target.closest('[data-max]'); if (m) enlarge(+m.dataset.max); else if (large >= 0 && e.target === $('.page')) enlarge(large); });
  document.addEventListener('keydown', function (e: any) { if (e.key === 'Escape' && large >= 0) { var m = $('.mx', grid.children[large]); enlarge(large); m.focus({ preventScroll: true }); } });
  var width = 0, frame = 0;
  function resize() { if (grid.clientWidth === width) return; width = grid.clientWidth; arrange(); cancelAnimationFrame(frame); frame = requestAnimationFrame(drawAll); }
  arrange(); new ResizeObserver(resize).observe(grid);
  window.addEventListener('beforeprint', drawAll);

  function ready() {
    P.filters.forEach(function (f: any) { f.values = choices(f); });
    P.filters.forEach(function (f: any) { if (f.values.length < 2) delete state[f.by]; });
    loaded = true; grid.removeAttribute('aria-busy'); drawFilters(); width = grid.clientWidth; arrange(); drawAll();
  }
  return { ready: ready, add: function (name: any, data: any) { var rs = data && data.rows || (Array.isArray(data) ? data : []); rows[name] = rs; columns[name] = data && data.columns ? data.columns.map(function (c: any) { return c.name || c; }) : Object.keys(rs[0] || {}); palettes = {}; } };
})();
async function ingestInlineGz(list: any) {                    // called by Dixi with the data: gzip + base64, one item per query
  for (const b64 of list) {
    const s = new Blob([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))]).stream().pipeThrough(new DecompressionStream('gzip'));
    const f = JSON.parse(await new Response(s).text());
    DixiPage.add(f.name.replace(/\.json$/, ''), f.data);
  }
  DixiPage.ready();
}
