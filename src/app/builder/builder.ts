/* Dixi Dashboard Builder — editor. Layout on a 12-column grid, one chart per block, a metric note per
 * block, versions saved on the Dixi server (never autosaved there: a version is a milestone the user
 * chooses). Unsaved work is kept in this browser's localStorage so a refresh does not lose it.
 *
 * Server API (relative to the app root — the page lives at <app>/builder/):
 *   GET  ../_dash/list · GET ../_dash/get?id=&n= · POST ../_dash/save · POST ../_dash/pin
 *   GET  ../_dash/download?id=&n=&as=json|html|csv
 */
(function () {
  'use strict';
  var C = window.DixiCharts;
  var $ = function (s: string): any { return document.querySelector(s); };
  var esc = C.esc;
  var API = '../_dash/';
  var HMIN = 80, HMAX = 920, HSTEP = 8, HBTN = 40;   // height snaps to 8 px; the ▲▼ buttons move 40 px

  var S: Dict = {
    id: '',            // dashboard id on the server ('' = not saved yet)
    n: 0,              // version the editor started from
    current: 0,        // version pinned as current on the server
    canEdit: true,
    name: '',
    blocks: [],
    dirty: false,
    view: false,
    openMeta: '',      // block id whose metric panel is open
  };
  var seq = 1;
  var newId = function () { return 'b' + Date.now().toString(36) + (seq++); };

  /* ── helpers ─────────────────────────────────────────────────────────── */
  function toast(msg: any, err?: boolean) {
    var t = $('#toast'); t.textContent = msg; t.className = 'toast on' + (err ? ' err' : '');
    clearTimeout((toast as any).t); (toast as any).t = setTimeout(function () { t.className = 'toast'; }, err ? 6000 : 3000);
  }
  function api(path: string, body?: any) {
    var o = body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {};
    return fetch(API + path, o).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j: any) {
        if (!r.ok) throw new Error(j.error || ('HTTP ' + r.status));
        return j;
      });
    });
  }
  function when(ms: any) {
    if (!ms) return '';
    var d = new Date(ms), p = function (x: number) { return (x < 10 ? '0' : '') + x; };
    return p(d.getDate()) + '/' + p(d.getMonth() + 1) + '/' + d.getFullYear() + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
  }
  function spec() {
    return {
      format: 'dixi-dashboard', version: 1, name: S.name,
      blocks: S.blocks.map(function (b: any) {
        var o: Dict = { id: b.id, chart: b.chart, title: b.title, w: b.w, h: b.h, meta: b.meta || {} };
        if (b.view) o.view = b.view;   // a view from Explore travels with its block
        return o;
      }),
    };
  }
  function draftKey() { return 'dixi-builder-draft:' + (S.id || 'new'); }
  function markDirty() {
    S.dirty = true;
    try { localStorage.setItem(draftKey(), JSON.stringify({ at: Date.now(), from: S.n, spec: spec() })); } catch (e) { /* full or blocked */ }
    status();
  }
  function clearDraft() { try { localStorage.removeItem(draftKey()); } catch (e) { /* ignore */ } }
  function status() {
    var s = $('#status');
    if (S.dirty) { s.textContent = 'Unsaved changes' + (S.n ? ' · based on v' + S.n : ''); s.className = 'status dirty'; }
    else if (S.n) { s.textContent = 'v' + S.n + (S.n === S.current ? ' · current' : ' · not current'); s.className = 'status'; }
    else { s.textContent = 'Not saved'; s.className = 'status'; }
    $('#dashCode').textContent = S.code || ''; $('#dashCode').hidden = !S.code;
    document.title = (S.code ? S.code + ' ' : '') + (S.name || 'Untitled dashboard') + ' · Dashboard Builder · ' + (document.documentElement.dataset.app || 'Dixi');
    $('#btnSave').disabled = !S.canEdit;
    $('#btnVersions').disabled = !S.id;
    $('#btnVersions').title = S.id ? 'Version history' : 'No versions. Click "Save version" to create the first one.';
  }
  function load(sp: any) {
    S.name = sp.name || '';
    S.blocks = (sp.blocks || []).filter(function (b: any) { return C.byId[b.chart]; }).map(function (b: any) {
      var o: Dict = { id: b.id || newId(), chart: b.chart, title: b.title || '', w: clampW(b.w), h: clampH(b.h), meta: b.meta || {} };
      if (b.view) o.view = b.view;
      return o;
    });
    $('#dashName').value = S.name; if (board) board.reset();
    S.openMeta = '';
    draw();
  }
  var clampW = function (w: any) { return Math.max(1, Math.min(12, Math.round(+w || 6))); };
  var clampH = function (h: any) { return Math.max(HMIN, Math.min(HMAX, Math.round((+h || 280) / HSTEP) * HSTEP)); };

  /* ── extension point ───────────────────────────────────────────────────
   * When the server names a template site (DIXI_TEMPLATES_URL, only on usedixi.com), its script is loaded at the end of
   * this file and fills these in: model(id) / run(id, spec) = charts on its fictional data sets, panel(block, i) = its
   * part of the ⓘ panel, added(block) = a chart was added or changed type, drawn() = after every draw. */
  var HOOK: Dict = { ready: null };

  /* ── drawing ─────────────────────────────────────────────────────────── */
  function draw() {
    var g = $('#grid');
    $('#empty').hidden = S.blocks.length > 0;
    g.innerHTML = S.blocks.map(function (b: any, i: any) {
      var t = C.byId[b.chart], need = b.chart !== 'note';
      var info = C.describe(b);
      var infoCls = info ? 'has' : (need ? 'miss' : '');
      var infoTip = info || (need ? 'No metric. Click to add one.' : 'Metric notes');
      return '<section class="blk" data-i="' + i + '" style="grid-column:span ' + b.w + ';height:' + b.h + 'px">'
        + '<div class="hd">'
        + '<span class="grip" draggable="true" title="Drag to move" aria-hidden="true">⠿</span>'
        + '<input class="ttl" data-ttl="' + i + '" value="' + esc(b.title) + '" placeholder="' + esc(t.label) + '" data-empty="' + (b.title ? 0 : 1) + '" aria-label="Chart title">'
        + '<span class="kind">' + esc(t.label) + (b.view && b.view.state ? ' · live' : '') + '</span>'
        + (b.view && b.view.state && LIVE && !b.view.q ? '<a class="btn sm" href="' + esc(exploreLink(b)) + '" target="_blank" rel="noopener" title="Open this chart in Explore (requires Build access to its model)">Explore</a>' : '')
        + '<button class="info ' + infoCls + '" data-info="' + i + '" title="' + esc(infoTip) + '" aria-label="Metric notes">ⓘ</button>'
        + '<span class="ctl">'
        + '<button class="btn sm" data-w="' + i + ':-1" title="Narrower"' + (b.w <= 1 ? ' disabled' : '') + '>◀</button>'
        + '<span class="sz">' + b.w + '/12</span>'
        + '<button class="btn sm" data-w="' + i + ':1" title="Wider"' + (b.w >= 12 ? ' disabled' : '') + '>▶</button>'
        + '<button class="btn sm" data-h="' + i + ':-1" title="Shorter"' + (b.h <= HMIN ? ' disabled' : '') + '>▲</button>'
        + '<span class="sz">' + b.h + 'px</span>'
        + '<button class="btn sm" data-h="' + i + ':1" title="Taller"' + (b.h >= HMAX ? ' disabled' : '') + '>▼</button>'
        + '<button class="btn sm" data-type="' + i + '" title="Change chart type">⇄</button>'
        + '<span class="gap"></span>'
        + '<button class="btn sm danger" data-del="' + i + '" title="Remove this chart" aria-label="Remove this chart">✕</button>'
        + '</span></div>'
        + '<div class="bd" data-bd="' + i + '"></div>'
        + '<span class="rs rs-e" data-rs="e" title="Drag to resize" aria-hidden="true"></span>'
        + '<span class="rs rs-s" data-rs="s" title="Drag to resize" aria-hidden="true"></span>'
        + '<span class="rs rs-se" data-rs="se" title="Drag to resize" aria-hidden="true"></span>'
        + (S.openMeta === b.id && !S.view ? metaPanel(b, i) : '')
        + '</section>';
    }).join('');
    paint();
    status();
    if (HOOK.drawn) HOOK.drawn();
  }
  function metaPanel(b: any, i: number) {
    var m = b.meta || {}, f = function (k: string, label: string, ph: string, area?: boolean) {
      return '<label class="fld">' + label + (area
        ? '<textarea data-meta="' + i + ':' + k + '" placeholder="' + esc(ph) + '">' + esc(m[k] || '') + '</textarea>'
        : '<input data-meta="' + i + ':' + k + '" value="' + esc(m[k] || '') + '" placeholder="' + esc(ph) + '">') + '</label>';
    };
    return '<div class="meta" role="dialog" aria-label="Metric notes"><h4>Chart definition</h4>'
      + (b.chart === 'note' ? f('note', 'Text', 'Commentary shown in the block', true)
        : HOOK.panel && HOOK.panel(b, i) ? HOOK.panel(b, i)
        : f('metric', 'Metric', 'e.g. Net sales = SUM(net_amount)')
          + f('by', 'Broken down by', 'e.g. Region > Store')
          + f('filter', 'Filter', 'e.g. Year = this year, excluding B2B')
          + f('format', 'Format', 'e.g. $ compact, 1 decimal')
          + f('note', 'Note', 'Additional information for the report author', true))
      + '<div style="text-align:right"><button class="btn sm" data-info="' + i + '">Done</button></div></div>';
  }
  /** Render chart bodies at their real size (measured, so text never stretches). */
  /** Reflow the 12-column layout for the width the grid really has (laptop 12 · tablet 6 · phone 2 columns,
   *  builder/layout.ts). The saved spec never changes: w / h stay as drawn for a laptop. */
  function applyLayout() {
    var g = $('#grid'), f = window.DixiLayout.fit(S.blocks, g.clientWidth);
    g.style.gridTemplateColumns = 'repeat(' + f.cols + ',minmax(0,1fr))';
    g.dataset.bp = f.bp; document.body.dataset.bp = f.bp;
    [].forEach.call(g.querySelectorAll(':scope > .blk'), function (el: any) {
      var x = f.blocks[+el.dataset.i]; if (!x || el.classList.contains('resizing')) return;
      el.style.gridColumn = 'span ' + x.span; el.style.height = x.h + 'px';
    });
  }
  function paint() {
    applyLayout();
    [].forEach.call(document.querySelectorAll('[data-bd]'), function (el: any) {
      var b = S.blocks[+el.dataset.bd];
      if (!b) return;
      if (b.view && b.view.state && LIVE) return live(el, b);
      el.innerHTML = C.renderBlock(b, el.clientWidth - 20, el.clientHeight - 12);
    });
    if (board) board.controls();                       // the sliders of a chart that was removed go with it
  }

  /* ── charts from Explore draw their data (v4, A3) ─────────────────────
   * A block added from Explore keeps its view (model + shelves + filters). Here it asks the model live, with the
   * person's own Build and row-level security, through the same compiler as Explore. In View mode a click on a bar,
   * cell or slice filters the other charts on the same model; ↓ drills down. A report made from this version
   * («Make report draft») behaves the same, on its embedded data. */
  var LIVE = !!(window.DixiBoard && window.DixiView && window.DixiViz && window.DixiQuery);
  var MODELS: Dict = {}, MLOAD: Dict = {}, QCACHE: Dict = {}, SHAPES: Dict = {}, board: any = null;
  if (LIVE) {
    var st = document.createElement('style'); st.textContent = window.DixiViz.CSS + window.DixiBoard.CSS + '.blk .bd[data-dxb]{padding:6px 8px;overflow:hidden}'; document.head.appendChild(st);
    board = window.DixiBoard.create({
      models: MODELS, interactive: false,
      run: function (mid: any, spec: any) {
        var own = HOOK.run && HOOK.run(mid, spec); if (own) return own;
        var k = mid + '|' + JSON.stringify(spec);
        if (!QCACHE[k]) QCACHE[k] = queued(function () {
          return fetch('../_models/query', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: mid, spec: spec }) })
            .then(function (r) { return r.json().then(function (j: any) { if (!r.ok) { var e: any = new Error(j.error || ('HTTP ' + r.status)); e.status = r.status; throw e; } var rows = j.rows || []; rows.note = [j.note, j.truncated ? 'First 5,000 groups shown. Add a filter to narrow the result.' : ''].filter(Boolean).join(' '); rows.look = j.look; return rows; }); });
        }).catch(function (e: any) { delete QCACHE[k]; throw e; });
        return QCACHE[k];
      },
      shapes: function (id: any) {                           // areas of a filled map (areamaps.js)
        if (!SHAPES[id]) SHAPES[id] = fetch('../_maps/get?id=' + encodeURIComponent(id)).then(function (r) { return r.json(); }).catch(function (e: any) { delete SHAPES[id]; throw e; });
        return SHAPES[id];
      },
      noModel: 'The model of this chart was deleted or is not shared with you (Build access).',
      onChange: function () { board.chips($('#xchips')); },
      // While editing, the value of a slider is part of the dashboard: a report opens with it. In View it is only a look.
      onParam: function (name: any, expr: any) {
        if (S.view) return; var n = 0;
        S.blocks.forEach(function (b: any) { ((b.view && b.view.state && b.view.state.locals) || []).forEach(function (c: any) { if (c.param && c.name.toLowerCase() === name.toLowerCase() && c.expr !== expr) { c.expr = expr; n++; } }); });
        if (n) markDirty();
      }
    });
    board.controls($('#xparams'));
  }
  // Explore's guards allow 2 queries at a time per person: run the charts two by two, and wait and retry when told to.
  var RUNNING = 0, WAITING: any[] = [];
  function queued(job: any) {
    return new Promise(function (ok, fail) {
      var go = function (tries: any) {
        RUNNING++;
        job().then(function (v: any) { done(); ok(v); }, function (e: any) {
          done();
          if (e && e.status === 429 && tries < 6) return setTimeout(function () { WAITING.push(function () { go(tries + 1); }); next(); }, 800 * (tries + 1));
          fail(e);
        });
      };
      var done = function () { RUNNING--; next(); };
      WAITING.push(function () { go(0); }); next();
    });
  }
  function next() { while (RUNNING < 2 && WAITING.length) WAITING.shift()(); }
  function live(el: any, b: any) {
    var mid = b.view.model;
    if (MODELS[mid] || MLOAD[mid] === 'x') return board.draw(el, b);
    if (!MLOAD[mid]) MLOAD[mid] = Promise.resolve(HOOK.ready).then(function () { return HOOK.model && HOOK.model(mid); })
      .then(function (own: any) { return own ? { model: own } : fetch('../_models/get?id=' + encodeURIComponent(mid)).then(function (r) { return r.json(); }); })
      .then(function (j: any) { if (j && j.model) MODELS[mid] = j.model; else MLOAD[mid] = 'x'; }, function () { MLOAD[mid] = 'x'; });
    el.innerHTML = '<div class="dxb-msg">Loading…</div>';
    Promise.resolve(MLOAD[mid]).then(function () { if (el.isConnected) board.draw(el, b); });
  }
  function exploreLink(b: any) {
    try { return '../#explore=' + btoa(unescape(encodeURIComponent(JSON.stringify({ v: 2, m: b.view.model, s: b.view.state })))); } catch (e) { return ''; }
  }
  var rz: any;
  window.addEventListener('resize', function () { clearTimeout(rz); rz = setTimeout(paint, 120); });

  /* ── editing events ──────────────────────────────────────────────────── */
  $('#grid').addEventListener('click', function (e: any) {
    var t = e.target.closest('button'); if (!t) return;
    var d = t.dataset, p;
    if (d.w) { p = d.w.split(':'); S.blocks[+p[0]].w = clampW(S.blocks[+p[0]].w + +p[1]); markDirty(); return draw(); }
    if (d.h) { p = d.h.split(':'); S.blocks[+p[0]].h = clampH(S.blocks[+p[0]].h + HBTN * +p[1]); markDirty(); return draw(); }
    if (d.del) {
      var b = S.blocks[+d.del];
      if (!confirm('Remove "' + (b.title || C.byId[b.chart].label) + '" from this dashboard?')) return;
      S.blocks.splice(+d.del, 1); markDirty(); return draw();
    }
    if (d.info !== undefined) {
      var bb = S.blocks[+d.info];
      if (S.view) return toast(C.describe(bb) || 'No metric for this chart.');
      S.openMeta = S.openMeta === bb.id ? '' : bb.id; return draw();
    }
    if (d.type !== undefined) return openTypes(+d.type);
  });
  $('#grid').addEventListener('input', function (e: any) {
    var t = e.target, d = t.dataset;
    if (d.ttl !== undefined) { S.blocks[+d.ttl].title = t.value; t.dataset.empty = t.value ? 0 : 1; markDirty(); }
    if (d.meta) {
      var p = d.meta.split(':'), b = S.blocks[+p[0]];
      b.meta = b.meta || {}; b.meta[p[1]] = t.value; markDirty();
      var btn: any = document.querySelector('[data-info="' + p[0] + '"].info');
      if (btn) { var inf = C.describe(b); btn.className = 'info ' + (inf ? 'has' : (b.chart !== 'note' ? 'miss' : '')); btn.title = inf || btn.title; }
      if (b.chart === 'note') { var bd = document.querySelector('[data-bd="' + p[0] + '"]'); if (bd) bd.innerHTML = C.renderBlock(b, bd.clientWidth - 20, bd.clientHeight - 12); }
    }
  });
  /* ── resize by dragging an edge or the corner ─────────────────────────
   * While the pointer moves, the block follows it pixel by pixel and the chart is redrawn at that size
   * (one paint per animation frame), so nothing jumps. A dashed outline shows where it will land: width
   * on the 12-column grid, height on an 8 px step, pulled to the height of a neighbour in the same row
   * when within 12 px (rows stay level). On release the block glides to that outline. */
  var RS: any = null;
  function colPx() {
    var g = $('#grid'), cs = getComputedStyle(g), gap = parseFloat(cs.columnGap) || 12;
    var cols = cs.gridTemplateColumns.split(' ').length || 12;
    return { col: (g.clientWidth - gap * (cols - 1)) / cols, gap: gap, cols: cols };
  }
  var spanPx = function (w: any, c: any) { return w * c.col + (w - 1) * c.gap; };
  function rowMates(blk: any) {
    var top = blk.offsetTop;
    return [].filter.call(document.querySelectorAll('#grid > .blk'), function (x: any) { return x !== blk && Math.abs(x.offsetTop - top) < 2; });
  }
  $('#grid').addEventListener('pointerdown', function (e: any) {
    var h = e.target.closest('[data-rs]'); if (!h || S.view || e.button !== 0) return;
    var blk = h.closest('.blk'), i = +blk.dataset.i, b = S.blocks[i], c = colPx();
    if (c.cols < 12) return;                                   // narrow screens stack blocks: resize on a wide screen
    e.preventDefault(); h.setPointerCapture(e.pointerId);
    var r = blk.getBoundingClientRect();
    RS = { blk: blk, i: i, b: b, mode: h.dataset.rs, x0: e.clientX, y0: e.clientY, w0: r.width, h0: r.height, c: c,
      left: blk.offsetLeft, maxW: $('#grid').clientWidth - blk.offsetLeft, mates: rowMates(blk).map(function (x: any) { return S.blocks[+x.dataset.i].h; }),
      w: b.w, h: b.h, raf: 0, bd: blk.querySelector('[data-bd]') };
    var gh = document.createElement('div'); gh.className = 'rs-ghost'; $('#grid').appendChild(gh); RS.ghost = gh;
    var tag = document.createElement('div'); tag.className = 'rs-tag'; blk.appendChild(tag); RS.tag = tag;
    blk.classList.add('resizing'); document.body.classList.add('is-resizing');
    document.body.style.cursor = getComputedStyle(h).cursor;
    rsMove(e);
  });
  function rsMove(e: any) {
    if (!RS) return;
    var c = RS.c, dx = e.clientX - RS.x0, dy = e.clientY - RS.y0;
    var pw = RS.w0, ph = RS.h0;
    if (RS.mode !== 's') pw = Math.max(c.col * 0.6, Math.min(RS.maxW, RS.w0 + dx));
    if (RS.mode !== 'e') ph = Math.max(HMIN - 20, Math.min(HMAX + 20, RS.h0 + dy));
    // where it will land
    var w = RS.mode === 's' ? RS.b.w : Math.max(1, Math.min(12, Math.round((pw + c.gap) / (c.col + c.gap))));
    var h = RS.mode === 'e' ? RS.b.h : clampH(ph);
    if (RS.mode !== 'e') RS.mates.forEach(function (m: any) { if (Math.abs(m - ph) <= 12) h = m; });
    RS.w = w; RS.h = h;
    RS.blk.style.width = pw + 'px'; RS.blk.style.height = ph + 'px';
    var gs = RS.ghost.style; gs.left = RS.left + 'px'; gs.top = RS.blk.offsetTop + 'px';
    gs.width = Math.min(spanPx(w, c), $('#grid').clientWidth - RS.left) + 'px'; gs.height = h + 'px';
    RS.tag.textContent = w + '/12 · ' + h + 'px';
    if (!RS.raf) RS.raf = requestAnimationFrame(function () {
      if (!RS) return; RS.raf = 0;
      RS.bd.innerHTML = C.renderBlock(RS.b, RS.bd.clientWidth - 20, RS.bd.clientHeight - 12);
    });
  }
  function rsEnd() {
    if (!RS) return;
    var r = RS; RS = null;
    cancelAnimationFrame(r.raf);
    r.ghost.remove(); r.tag.remove(); document.body.style.cursor = ''; document.body.classList.remove('is-resizing');
    var changed = r.w !== r.b.w || r.h !== r.b.h;
    // glide to the snapped size, then hand the block back to the grid
    r.blk.classList.add('snap');
    r.blk.style.width = Math.min(spanPx(r.w, r.c), $('#grid').clientWidth - r.left) + 'px'; r.blk.style.height = r.h + 'px';
    setTimeout(function () {
      r.blk.classList.remove('resizing', 'snap');
      r.b.w = r.w; r.b.h = r.h;
      if (changed) { markDirty(); draw(); } else { r.blk.style.width = ''; r.blk.style.height = r.b.h + 'px'; paint(); }
    }, 130);
  }
  document.addEventListener('pointermove', rsMove);
  document.addEventListener('pointerup', rsEnd);
  document.addEventListener('pointercancel', rsEnd);
  document.addEventListener('keydown', function (e) {            // Esc cancels: back to the size it had
    if (e.key !== 'Escape' || !RS) return;
    RS.w = RS.b.w; RS.h = RS.b.h; rsEnd();
  });

  // drag to reorder: drop on a block = insert before it; drop past the last block = move to the end
  var from = -1;
  $('#grid').addEventListener('dragstart', function (e: any) {
    var blk = e.target.closest('.blk'); if (!blk || S.view) return;
    from = +blk.dataset.i; blk.classList.add('drag');
    try { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', String(from)); e.dataTransfer.setDragImage(blk, 20, 20); } catch (x) { /* old browsers */ }
  });
  $('#grid').addEventListener('dragover', function (e: any) {
    if (from < 0) return;
    var blk = e.target.closest('.blk'); e.preventDefault();
    [].forEach.call(document.querySelectorAll('.blk.over'), function (x: any) { if (x !== blk) x.classList.remove('over'); });
    if (blk && +blk.dataset.i !== from) blk.classList.add('over');
  });
  $('#grid').addEventListener('drop', function (e: any) {
    if (from < 0) return;
    e.preventDefault();
    var blk = e.target.closest('.blk'), to = blk ? +blk.dataset.i : S.blocks.length;
    var b = S.blocks.splice(from, 1)[0];
    if (to > from) to -= 1;
    S.blocks.splice(to, 0, b);
    from = -1; markDirty(); draw();
  });
  $('#grid').addEventListener('dragend', function () {
    from = -1;
    [].forEach.call(document.querySelectorAll('.drag,.over'), function (x: any) { x.classList.remove('drag', 'over'); });
  });
  $('#dashName').addEventListener('input', function (this: any) { S.name = this.value; markDirty(); });

  /* ── chart type pickers ──────────────────────────────────────────────── */
  function typeCards(attr: string) {
    return C.TYPES.map(function (t: any) {
      return '<button class="type" ' + attr + '="' + t.id + '" data-q="' + esc((t.label + ' ' + t.group + ' ' + t.useWhen).toLowerCase()) + '">'
        + '<div class="pv" data-pv="' + t.id + '"></div>'
        + '<span class="g">' + esc(t.group) + '</span><b>' + esc(t.label) + '</b><span class="u">' + esc(t.useWhen) + '</span></button>';
    }).join('');
  }
  function previews(root: any) {
    [].forEach.call(root.querySelectorAll('[data-pv]'), function (el: any) {
      el.innerHTML = C.renderBlock({ chart: el.dataset.pv, meta: {} }, el.clientWidth || 220, 96);
    });
  }
  /* Template library (served from app/builder/templates/*.json). Loaded once, on first open. */
  var TPL: any = null;
  function loadTemplates() {
    if (TPL) return Promise.resolve(TPL);
    return fetch('templates.json').then(function (r) { return r.json(); }).then(function (j: any) { TPL = j.templates || []; return TPL; });
  }
  function tplCards() {
    return TPL.map(function (t: any, i: any) {
      var k = t.blocks.filter(function (b: any) { return b.chart !== 'header' && b.chart !== 'filter'; }).length;
      return '<button class="type tpl" data-tpl="' + i + '" data-q="' + esc((t.label + ' ' + t.group + ' ' + t.description + ' ' + (t.keywords || []).join(' ')).toLowerCase()) + '">'
        + '<div class="tpv" data-tpv="' + i + '"></div>'
        + '<span class="g">' + esc(t.group) + ' · ' + k + ' charts</span><b>' + esc(t.label) + '</b>'
        + '<span class="u">' + esc(t.description) + '</span>' + (t.audience ? '<span class="a">For: ' + esc(t.audience) + '</span>' : '') + '</button>';
    }).join('');
  }
  /** A real miniature: the template is laid out at 1000 px wide with sample charts, then scaled down to the card.
   *  Drawn only when the card scrolls into view, so opening the library stays fast. */
  function tplPreview(el: any) {
    var t = TPL[+el.dataset.tpv]; if (!t || el.dataset.done) return;
    el.dataset.done = '1';
    var html = t.blocks.map(function (b: any) {
      var h = Math.round(b.h * 0.7);
      return '<div class="mb" style="grid-column:span ' + b.w + ';height:' + h + 'px">' + C.renderBlock(b, b.w * 1000 / 12 - 24, h - 12) + '</div>';
    }).join('');
    el.innerHTML = '<div class="mini">' + html + '</div>';
    el.firstChild.style.transform = 'scale(' + (el.clientWidth / 1000).toFixed(4) + ')';
  }
  var io = 'IntersectionObserver' in window ? new IntersectionObserver(function (es) {
    es.forEach(function (e) { if (e.isIntersecting) { tplPreview(e.target); io!.unobserve(e.target); } });
  }, { rootMargin: '200px' }) : null;
  function showTab(tab: any) {
    [].forEach.call(document.querySelectorAll('#dlgAdd .tab'), function (b: any) { b.classList.toggle('on', b.dataset.tab === tab); });
    $('#addList').hidden = tab !== 'charts'; $('#tplList').hidden = tab !== 'templates'; $('#mineList').hidden = tab !== 'mine';
    $('#addSearch').value = ''; filterAdd();
    if (tab === 'mine') drawMine();
    if (tab === 'templates') {
      loadTemplates().then(function () {
        if (!$('#tplList').innerHTML) {
          $('#tplList').innerHTML = tplCards() || '<p class="note">No templates installed.</p>';
          [].forEach.call(document.querySelectorAll('[data-tpv]'), function (el) { if (io) io.observe(el); else tplPreview(el); });
        }
      }).catch(function (er: any) { toast('Could not load templates: ' + er.message, true); });
    }
  }
  function openAdd(tab?: string) {
    if (S.view) setView(false);
    $('#addList').innerHTML = typeCards('data-add');
    $('#dlgAdd').showModal(); previews($('#addList'));
    showTab(tab === 'templates' || tab === 'mine' ? tab : 'charts');
    $('#addSearch').focus();
  }
  $('#btnAdd').onclick = function () { openAdd(); }; $('#btnAdd2').onclick = function () { openAdd(); };
  [].forEach.call(document.querySelectorAll('#dlgAdd .tab'), function (b: any) { b.onclick = function () { showTab(b.dataset.tab); }; });
  function filterAdd() {
    var q = $('#addSearch').value.trim().toLowerCase();
    [].forEach.call(document.querySelectorAll('#addList .type, #tplList .type, #mineList .row[data-q]'), function (b: any) { b.hidden = !!q && b.dataset.q.indexOf(q) < 0; });
  }
  $('#addSearch').addEventListener('input', filterAdd);
  $('#tplList').addEventListener('click', function (e: any) {
    var b = e.target.closest('[data-tpl]'); if (!b) return;
    var t = TPL[+b.dataset.tpl];
    // A template always starts a NEW dashboard: applying it over a saved one would make its next version
    // a different dashboard under the same name and history.
    if ((S.id || S.blocks.length) && !confirm('Start a new dashboard from "' + t.label + '"? The current dashboard is not changed.')) return;
    $('#dlgAdd').close();
    newDash();
    load({ name: t.label, blocks: t.blocks.map(function (x: any) {
      return { id: newId(), chart: x.chart, title: x.title || '', w: x.w, h: x.h, meta: Object.assign({}, x.meta || {}) };
    }) });
    markDirty();
    toast('Dashboard created from "' + t.label + '". Rename it, adjust the charts and save a version.');
  });
  $('#addList').addEventListener('click', function (e: any) {
    var b = e.target.closest('[data-add]'); if (!b) return;
    var t = C.byId[b.dataset.add];
    var blk: Dict = { id: newId(), chart: t.id, title: '', w: t.size.w, h: t.size.h, meta: {} };
    S.blocks.push(blk); if (HOOK.added) HOOK.added(blk); S.openMeta = t.id === 'note' || (blk.view && blk.view.q) ? blk.id : '';
    $('#dlgAdd').close(); markDirty(); draw();
    var last = document.querySelector('.blk:last-child'); if (last) last.scrollIntoView({ behavior: 'smooth', block: 'center' });
  });
  var typeFor = -1;
  function openTypes(i: number) {
    typeFor = i;
    $('#typeList').innerHTML = typeCards('data-to');
    $('#dlgType').showModal(); previews($('#typeList'));
  }
  $('#typeList').addEventListener('click', function (e: any) {
    var b = e.target.closest('[data-to]'); if (!b || typeFor < 0) return;
    S.blocks[typeFor].chart = b.dataset.to; if (HOOK.added) HOOK.added(S.blocks[typeFor]);
    $('#dlgType').close(); markDirty(); draw();
  });

  /* ── view mode ───────────────────────────────────────────────────────── */
  function setView(v: boolean) {
    S.view = v; S.openMeta = '';
    document.body.className = v ? 'view' : 'edit';
    $('#btnMode').textContent = v ? 'Edit' : 'View';
    if (board) { board.setInteractive(v); board.chips($('#xchips')); }
    draw();
  }
  $('#btnMode').onclick = function () { setView(!S.view); };

  /* ── save / versions ─────────────────────────────────────────────────── */
  function missing() {
    return S.blocks.filter(function (b: any) { return b.chart !== 'note' && !(b.meta && b.meta.metric); }).length;
  }
  function openSave() {
    if (S.guest) return toast('Live demo: saving is available in your own installation of Dixi. The draft is stored in this browser.', true);
    if (!S.canEdit) return toast('You have view-only access and cannot save this dashboard.', true);
    if (!S.blocks.length) return toast('Add at least one chart before saving.', true);
    var mi = missing();
    $('#saveNote').value = '';
    $('#saveInfo').textContent = S.blocks.length + ' charts' + (mi ? ' · ' + mi + ' without a metric' : ' · all with a metric');
    $('#dlgSave').showModal(); $('#saveNote').focus();
  }
  $('#btnSave').onclick = openSave;
  document.addEventListener('keydown', function (e) {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); openSave(); }
  });
  $('#saveOk').onclick = function () {
    var note = $('#saveNote').value.trim();
    if (!note) { $('#saveNote').focus(); return toast('Enter a change note.', true); }
    var b = this; b.disabled = true;
    var was = draftKey();
    api('save', { id: S.id, name: S.name, note: note, spec: spec() }).then(function (j: any) {
      try { localStorage.removeItem(was); } catch (e) { /* ignore */ }
      S.id = j.id; S.n = j.n; S.current = j.current; S.dirty = false; S.code = j.code || S.code;
      clearDraft();
      history.replaceState(null, '', '?id=' + encodeURIComponent(S.id));
      $('#dlgSave').close(); status(); toast('Saved version ' + j.n + '.');
    }).catch(function (e: any) { toast(e.message, true); }).then(function () { b.disabled = false; });
  };
  $('#saveNote').addEventListener('keydown', function (e: any) { if (e.key === 'Enter') $('#saveOk').click(); });

  var STATUS_LABELS: Record<string, string> = { draft: 'Draft', sent: 'Sent to AI', built: 'Built' };
  function openVersions() {
    if (!S.id) return;
    $('#verList').innerHTML = '<div class="row note">Loading…</div>';
    if (!$('#dlgVersions').open) $('#dlgVersions').showModal();
    api('get?id=' + encodeURIComponent(S.id)).then(function (j: any) {
      S.current = j.dashboard.current; S.code = j.dashboard.code; S.versions = j.versions;
      $('#verCode').textContent = j.dashboard.code || '';
      $('#verList').innerHTML = j.versions.slice().reverse().map(function (v: any) {
        var dl = function (as: string, label: string) { return '<a class="btn sm" href="' + API + 'download?id=' + encodeURIComponent(S.id) + '&n=' + v.n + '&as=' + as + '">' + label + '</a>'; };
        var st = '<span class="badge st-' + v.status + '">' + STATUS_LABELS[v.status] + '</span>';
        var rep = v.status === 'built' && v.report ? ' · report <a href="../r/' + encodeURIComponent(v.reportId || v.report) + '" target="_blank" rel="noopener"><b>' + esc(v.report) + '</b></a>' : '';
        if (v.draft) rep += ' · report draft <a href="../r/' + encodeURIComponent(v.draft.preview || (v.draft.report + '-preview')) + '" target="_blank" rel="noopener"><b>' + esc(String(v.draft.report).toUpperCase()) + ' ' + esc(v.draft.pkg || '') + '</b></a> ' + when(v.draft.at);
        return '<div class="row"><div class="t"><b>' + esc(v.label) + st + (v.n === j.dashboard.current ? '<span class="badge">current</span>' : '') + (v.n === S.n ? '<span class="badge">open</span>' : '') + '</b>'
          + '<span>' + esc(v.note) + ' · ' + esc(v.by) + ' · ' + when(v.at) + ' · ' + v.blocks + ' charts' + (v.missing ? ' · ' + v.missing + ' without metric' : '') + rep + '</span></div>'
          + '<button class="btn sm primary" data-mkdraft="' + v.n + '" title="Create a report from the Explore charts of this version, in Library › Drafts">Make report draft</button>'
          + '<button class="btn sm" data-ai="' + v.n + '" title="Use AI to build the report from this version">Build with AI</button>'
          + (v.status !== 'built' ? '<button class="btn sm" data-built="' + v.n + '" title="Link the report built from this version">Mark built</button>'
            : '<button class="btn sm" data-draft="' + v.n + '" title="Unlink the report and reset the status to draft">Reset</button>')
          + '<button class="btn sm" data-openv="' + v.n + '">Open</button>'
          + (j.canPin && v.n !== j.dashboard.current ? '<button class="btn sm" data-pin="' + v.n + '" title="Open this version by default">Make current</button>' : '')
          + dl('json', '.json') + dl('html', '.html') + dl('csv', '.csv') + dl('ai', 'For AI') + '</div>';
      }).join('') || '<div class="row note">No versions.</div>';
    }).catch(function (e: any) { $('#verList').innerHTML = '<div class="row note">' + esc(e.message) + '</div>'; });
  }
  $('#btnVersions').onclick = openVersions;
  function vLabel(n: any) { return (S.code || S.id) + '-v' + n; }
  // «Build with AI»: the prompt for Claude with the Dixi connector (skill «dixi-build-dashboard»), or the .md brief.
  function openAi(n: number) {
    $('#aiLabel').textContent = vLabel(n);
    $('#aiPrompt').value = 'Build a Dixi report from dashboard ' + vLabel(n) + ' (' + (S.name || 'dashboard') + '). '
      + 'Ask me about charts without a metric, the data to use and the dates it covers. Send it to Dixi as a draft for me to review.';
    $('#aiAny').href = '../#ai=' + vLabel(n);
    $('#aiMd').href = API + 'download?id=' + encodeURIComponent(S.id) + '&n=' + n + '&as=ai';
    S.aiN = n;
    $('#dlgAI').showModal();
  }
  function setStatus(n: any, status: string, report?: any) {
    return api('status', { id: S.id, n: n, status: status, report: report }).then(function () { openVersions(); });
  }
  $('#aiCopy').onclick = function () {
    var t = $('#aiPrompt').value;
    (navigator.clipboard ? navigator.clipboard.writeText(t) : Promise.reject()).then(function () { toast('Prompt copied. Paste it into the AI.'); },
      function () { $('#aiPrompt').select(); });
    // Handing the version over is what «sent» means: mark it (only moves draft forward, never undoes «built»).
    var v = (S.versions || []).filter(function (x: any) { return x.n === S.aiN; })[0];
    if (v && v.status === 'draft') setStatus(S.aiN, 'sent').catch(function () { /* the list stays as it was */ });
  };
  $('#aiMd').addEventListener('click', function () { setTimeout(openVersions, 800); });
  $('#draftOk').onclick = function () {
    var btn = this; btn.disabled = true;
    $('#draftOut').innerHTML = 'Counting the rows at the source and building the package…';
    api('draft', { id: S.id, n: S.draftN }).then(function (j: any) {
      $('#draftOut').innerHTML = '<b>Draft ready: ' + esc(String(j.report).toUpperCase()) + ' ' + esc(j.version) + '.</b> '
        + j.models.map(function (m: any) { return esc(m.name) + ': ' + Number(m.rows).toLocaleString('en-US') + ' rows embedded'; }).join(' · ')
        + '. The preview is being built with real data. <a href="../r/' + encodeURIComponent(j.preview) + '" target="_blank" rel="noopener">Open the preview</a>, then click Publish in Library › Drafts.'
        + ' <a href="../#ai-draft=' + encodeURIComponent(j.report) + '">Continue with AI</a> to change it first.'
        + (j.warnings && j.warnings.length ? '<br>' + j.warnings.map(esc).join('<br>') : '');
      openVersions();
    }).catch(function (e: any) { $('#draftOut').innerHTML = '<span style="color:#d64545">' + esc(e.message) + '</span>'; btn.disabled = false; });
  };
  $('#builtOk').onclick = function () {
    var r = $('#builtReport').value.trim();
    if (!r) { $('#builtReport').focus(); return toast('Enter the report code, e.g. A004.', true); }
    setStatus(S.builtN, 'built', r).then(function () { $('#dlgBuilt').close(); toast(vLabel(S.builtN) + ' is marked built.'); })
      .catch(function (er: any) { toast(er.message, true); });
  };
  $('#verList').addEventListener('click', function (e: any) {
    var b = e.target.closest('button'); if (!b) return;
    if (b.dataset.ai) return openAi(+b.dataset.ai);
    if (b.dataset.mkdraft) { S.draftN = +b.dataset.mkdraft; $('#draftLabel').textContent = vLabel(S.draftN); $('#draftOut').innerHTML = ''; $('#draftOk').disabled = false; $('#dlgDraft').showModal(); return; }
    if (b.dataset.built) { S.builtN = +b.dataset.built; $('#builtLabel').textContent = vLabel(S.builtN); $('#builtReport').value = ''; $('#dlgBuilt').showModal(); $('#builtReport').focus(); return; }
    if (b.dataset.draft) { setStatus(+b.dataset.draft, 'draft').catch(function (er: any) { toast(er.message, true); }); return; }
    if (b.dataset.openv) {
      if (S.dirty && !confirm('Open version ' + b.dataset.openv + '? Unsaved changes will be lost.')) return;
      openDash(S.id, +b.dataset.openv).then(function () { $('#dlgVersions').close(); });
    }
    if (b.dataset.pin) {
      api('pin', { id: S.id, n: +b.dataset.pin }).then(function (j: any) { S.current = j.current; toast('Version ' + j.current + ' set as current.'); openVersions(); status(); })
        .catch(function (er: any) { toast(er.message, true); });
    }
  });

  /* ── download / import ───────────────────────────────────────────────── */
  function moreMenu(on: any) { $('#ddMore').hidden = !on; $('#btnMore').setAttribute('aria-expanded', String(on)); }
  $('#btnMore').onclick = function (e: any) { e.stopPropagation(); moreMenu($('#ddMore').hidden); };
  document.addEventListener('click', function (e) { if (!e.target!.closest('.dd')) moreMenu(false); });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !$('#ddMore').hidden) { moreMenu(false); $('#btnMore').focus(); } });
  function save(name: string, type: string, text: string) {
    var a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: type }));
    a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 1500);
  }
  var slug = function () { return (S.name || 'dashboard').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'dashboard'; };
  $('#ddMore').addEventListener('click', function (e: any) {
    var b = e.target.closest('[data-dl]'); if (!b) return;
    moreMenu(false);
    // Saved and unchanged → the server builds the file (same output as Version history).
    if (S.id && !S.dirty && S.n) { location.href = API + 'download?id=' + encodeURIComponent(S.id) + '&n=' + S.n + '&as=' + b.dataset.dl; return; }
    // The AI brief names a version (DB-0012-v3), so it only exists for saved work.
    if (b.dataset.dl === 'ai') return toast('Save a version first. The brief for AI requires a saved version.', true);
    if (b.dataset.dl === 'json') return save(slug() + '.json', 'application/json', JSON.stringify(spec(), null, 2));
    // .html / .csv of UNSAVED work: ask the server to build it from the posted spec.
    fetch(API + 'render?as=' + b.dataset.dl, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ spec: spec() }) })
      .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.text(); })
      .then(function (t) { save(slug() + (b.dataset.dl === 'html' ? '.html' : '-metrics.csv'), b.dataset.dl === 'html' ? 'text/html' : 'text/csv', t); })
      .catch(function (er: any) { toast(er.message, true); });
  });
  $('#btnImport').onclick = function () {
    moreMenu(false);
    var inp = document.createElement('input'); inp.type = 'file'; inp.accept = '.json,application/json';
    inp.onchange = function () {
      var f = inp.files![0]; if (!f) return;
      f.text().then(function (t) {
        var d = JSON.parse(t);
        if (!d || d.format !== 'dixi-dashboard' || !Array.isArray(d.blocks)) throw new Error('This is not a Dixi dashboard file.');
        if (S.blocks.length && !confirm('Replace the current layout with "' + (d.name || f.name) + '"?')) return;
        load(d); markDirty();
        toast('Imported ' + S.blocks.length + ' charts. Save a version to keep them.');
      }).catch(function (er: any) { toast('Could not import: ' + er.message, true); });
    };
    inp.click();
  };

  /* ── open / new ──────────────────────────────────────────────────────── */
  function openDash(id: any, n?: number) {
    return api('get?id=' + encodeURIComponent(id) + (n ? '&n=' + n : '')).then(function (j: any) {
      S.id = j.dashboard.id; S.n = j.n; S.current = j.dashboard.current; S.canEdit = j.canEdit; S.dirty = false; S.code = j.dashboard.code || '';
      load(j.spec);
      history.replaceState(null, '', '?id=' + encodeURIComponent(S.id) + (n && n !== j.dashboard.current ? '&n=' + n : ''));
      // Unsaved work from an earlier visit, based on this same version → offer it back.
      try {
        var d = JSON.parse(localStorage.getItem(draftKey()) || 'null');
        if (d && d.from === S.n && d.spec && confirm('Restore unsaved changes from ' + when(d.at) + '?')) { load(d.spec); S.dirty = true; status(); }
        else if (d && d.from === S.n) clearDraft();
      } catch (e) { /* ignore */ }
      status();
    }).catch(function (e: any) { toast(e.message, true); throw e; });
  }
  function newDash() {
    S.id = ''; S.n = 0; S.current = 0; S.canEdit = true; S.dirty = false; S.code = '';
    load({ name: '', blocks: [] });
    history.replaceState(null, '', location.pathname);
    $('#dashName').focus();
  }
  /** «My dashboards» tab of the library (the old Open dialog). */
  function openList() { openAdd('mine'); }
  function drawMine() {
    $('#mineList').innerHTML = '<div class="row note">Loading…</div>';
    api('list').then(function (j: any) {
      $('#mineList').innerHTML = (j.dashboards.length ? j.dashboards.map(function (d: any) {
        return '<div class="row" data-q="' + esc(((d.code || '') + ' ' + d.name).toLowerCase()) + '"><div class="t"><b>' + (d.code ? '<span class="code">' + esc(d.code) + '</span> ' : '') + esc(d.name)
          + ' <span class="badge st-' + esc(d.status || 'draft') + '">' + ({ draft: 'Draft', sent: 'Sent to AI', built: 'Built' }[d.status as 'draft'] || 'Draft') + (d.report ? ' · ' + esc(d.report) : '') + '</span>'
          + '</b><span>' + d.versions + ' versions · current v' + d.current + ' · '
          + esc(d.owner) + ' · updated ' + when(d.updatedAt) + '</span></div>'
          + (d.canDelete ? '<button class="btn sm danger" data-delete="' + esc(d.id) + '" data-name="' + esc((d.code ? d.code + ' ' : '') + '"' + d.name + '"') + '" title="Move to Deleted (can be restored)">Delete</button>' : '')
          + '<button class="btn sm primary" data-open="' + esc(d.id) + '">Open</button></div>';
      }).join('') : '<div class="row note">No dashboards. Start from a template or a blank page.</div>')
        + (j.deleted ? '<div class="row note"><span class="t">' + j.deleted + ' deleted dashboard' + (j.deleted > 1 ? 's' : '') + '</span><button class="btn sm" data-showdeleted="1">Show deleted</button></div>' : '');
    }).catch(function (e: any) { $('#mineList').innerHTML = '<div class="row note">' + esc(e.message) + '</div>'; });
  }
  /** Deleted dashboards (owner or admin): restore puts them back in the list with their code and every version. */
  function drawDeleted() {
    $('#mineList').innerHTML = '<div class="row note">Loading…</div>';
    api('deleted').then(function (j: any) {
      $('#mineList').innerHTML = '<div class="row note"><span class="t"><b>Deleted dashboards</b><span>Deleted dashboards retain all versions and can be restored.</span></span><button class="btn sm" data-showmine="1">Back</button></div>'
        + (j.dashboards.length ? j.dashboards.map(function (d: any) {
          return '<div class="row" data-q="' + esc(((d.code || '') + ' ' + d.name).toLowerCase()) + '"><div class="t"><b>' + (d.code ? '<span class="code">' + esc(d.code) + '</span> ' : '') + esc(d.name) + '</b>'
            + '<span>' + d.versions + ' versions · ' + esc(d.owner) + ' · deleted ' + when(d.deletedAt) + (d.deletedBy ? ' by ' + esc(d.deletedBy) : '') + '</span></div>'
            + '<button class="btn sm primary" data-restore="' + esc(d.id) + '">Restore</button></div>';
        }).join('') : '<div class="row note">No deleted dashboards.</div>');
    }).catch(function (e: any) { $('#mineList').innerHTML = '<div class="row note">' + esc(e.message) + '</div>'; });
  }
  $('#btnOpen').onclick = openList;
  $('#mineList').addEventListener('click', function (e: any) {
    if (e.target.closest('[data-showdeleted]')) return drawDeleted();
    if (e.target.closest('[data-showmine]')) return drawMine();
    var del = e.target.closest('[data-delete]'), res = e.target.closest('[data-restore]');
    if (del) {
      if (!confirm('Delete ' + del.dataset.name + '?\n\nThe dashboard moves to Deleted with all its versions. You or an admin can restore it.')) return;
      return api('delete', { id: del.dataset.delete }).then(function () {
        if (S.id === del.dataset.delete) { clearDraft(); newDash(); }
        toast(del.dataset.name + ' deleted. It can be restored under "Show deleted".'); drawMine();
      }).catch(function (x: any) { toast(x.message, true); });
    }
    if (res) return api('restore', { id: res.dataset.restore }).then(function (j: any) { toast((j.code || 'Dashboard') + ' restored.'); drawMine(); }).catch(function (x: any) { toast(x.message, true); });
    var b = e.target.closest('[data-open]'); if (!b) return;
    if (S.dirty && !confirm('Open another dashboard? Unsaved changes are retained in this browser.')) return;
    openDash(b.dataset.open).then(function () { $('#dlgAdd').close(); });
  });
  $('#btnNew2').onclick = function () {
    if (S.dirty && !confirm('Start a new dashboard? Unsaved changes are retained in this browser.')) return;
    $('#dlgAdd').close(); newDash();
  };
  [].forEach.call(document.querySelectorAll('[data-close]'), function (b: any) { b.onclick = function () { b.closest('dialog').close(); }; });
  window.addEventListener('beforeunload', function (e) { if (S.dirty) { e.preventDefault(); e.returnValue = ''; } });

  /* ── start ───────────────────────────────────────────────────────────── */
  // Live demo: a guest builds freely; saving is for their own copy (the server refuses it anyway) and the draft stays
  // in this browser.
  var q = new URLSearchParams(location.search), QUERY = location.search, LISTED = api('list');
  HOOK.ready = LISTED.then(function (j: any) {
    if (j.templatesUrl) return loadTemplateSite(j.templatesUrl, j.guest);
  }).catch(function () { /* the list opens later anyway */ });
  function loadTemplateSite(url: any, guest: any) {
    Object.assign(HOOK, { url: url, query: QUERY, guest: guest, S: S, charts: C, load: load, draw: draw, markDirty: markDirty, toast: toast, newId: newId, openAdd: openAdd });
    window.DIXI_BUILDER = HOOK;
    var add = function (src: string) { return new Promise(function (ok, no) { var s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = no; document.body.appendChild(s); }); };
    return add('../_models/grain.js').then(function () { return add(url + 'assets/core.js'); }).then(function () { return add(url + 'assets/builder.js'); });
  }
  LISTED.then(function (j: any) {
    if (!j.guest) return;
    S.guest = true; var b = $('#btnSave'); b.textContent = '🔒 Save version';
    b.title = 'Live demo: saving is available in your own installation of Dixi. The draft is stored in this browser.';
  }).catch(function () { /* the list opens later anyway */ });
  if (q.get('id')) openDash(q.get('id'), +q.get('n')! || 0).catch(function () { newDash(); openList(); });
  else if (q.get('template') || q.get('new') || q.get('edit') || q.get('share')) { newDash(); HOOK.ready.then(function () { if (!HOOK.url) openAdd('templates'); }); }   // the template site opens it
  else {
    newDash();
    try {
      var d0 = JSON.parse(localStorage.getItem('dixi-builder-draft:new') || 'null');
      if (d0 && d0.spec && (d0.spec.blocks || []).length && confirm('Restore the unsaved dashboard from ' + when(d0.at) + '?')) { load(d0.spec); S.dirty = true; status(); return; }
    } catch (e) { /* ignore */ }
    openAdd('templates');      // the builder starts on its library
  }
})();
