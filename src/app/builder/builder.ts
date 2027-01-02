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
  var C = window.DixiCharts, L = window.DixiLayout;
  var $ = function (s: string): any { return document.querySelector(s); };
  var esc = C.esc, FL = window.DixiFilters;
  var API = '../_dash/';
  var HMIN = 80, HMAX = 920, HSTEP = 8;   // height snaps to 8 px

  var S: Dict = {
    id: '',            // dashboard id on the server ('' = not saved yet)
    n: 0,              // version the editor started from
    current: 0,        // version pinned as current on the server
    canEdit: true,
    name: '',
    blocks: [],        // each with its place x, y (layout.ts), in the order they are read
    pages: [],         // names of the pages; none = one page without tabs
    license: null,     // the stamp of a layout that was bought on usedixi.com (lib/template-license.ts); the server checks it on every save
    theme: null,       // colors, text and cards of the whole dashboard (viz/style.ts); null = as always
    page: 1,           // the page on the screen
    dirty: false,
    view: false,
    openMeta: '',      // block id whose metric panel is open
    sel: '',           // block id that the keys work on; a new chart goes after it
  };
  var seq = 1;
  var newId = function () { return 'b' + Date.now().toString(36) + (seq++); };

  /* ── helpers ─────────────────────────────────────────────────────────── */
  /** back: the message is about a step that its Undo button takes back. */
  /** `back`: with Undo. `next`: { label, act }, what people usually do after this. */
  function toast(msg: any, err?: boolean, back?: boolean, next?: any) {
    var t = $('#toast'); t.textContent = msg; t.className = 'toast on' + (err ? ' err' : '') + (back || next ? ' back' : '');
    if (back || next) {
      var b = document.createElement('button'); b.type = 'button'; b.textContent = next ? next.label : 'Undo';
      b.onclick = function () { t.className = 'toast'; if (next) next.act(); else step(-1); }; t.appendChild(b);
    }
    clearTimeout((toast as any).t); (toast as any).t = setTimeout(function () { t.className = 'toast'; }, next ? 12000 : err || back ? 6000 : 3000);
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
    var o: Dict = { format: 'dixi-dashboard', version: 1, name: S.name };
    if (S.license) o.license = S.license;
    if (S.pages.length) o.pages = S.pages;
    if (S.theme) o.theme = S.theme;
    o.blocks = S.blocks.map(function (b: any) { return more(b, { id: b.id, chart: b.chart, title: b.title, w: b.w, h: b.h, meta: b.meta || {} }); });
    return o;
  }
  /** What only some blocks have: a place (a file from before has none), a view from Explore, a format, the field of a filter, its page, standing outside the filters. */
  function more(b: any, o: Dict) {
    ['x', 'y', 'view', 'style', 'filter', 'detail', 'page', 'nofilter'].forEach(function (k) { if (b[k] !== undefined && b[k] !== null && b[k] !== false) o[k] = b[k]; });
    return o;
  }
  function draftKey() { return 'dixi-builder-draft:' + (S.id || 'new'); }
  /** The dashboard changed. field: typing in one field, or holding one slider, is one step of Undo. */
  function markDirty(field?: string) {
    if (!S.blocks.every(L.placed)) reseat();
    S.dirty = true; remember(field);
    if ($('#toast').classList.contains('back')) $('#toast').className = 'toast';      // its Undo would take back this change, not the one it names
    keepDraft(); status();
  }
  function keepDraft() { try { localStorage.setItem(draftKey(), JSON.stringify({ at: Date.now(), from: S.n, spec: spec() })); } catch (e) { /* full or blocked */ } }

  /* ── undo and redo ─────────────────────────────────────────────────────
   * Each step keeps the whole dashboard as text, so whatever markDirty() is called for can be taken back. */
  var STEPS = 100, PAST: string[] = [], NEXT: string[] = [], NOW = '', FIELD = '';
  function remember(field?: string) {
    var was = NOW; NOW = JSON.stringify(spec());
    if (NOW === was) return;
    if (!field || field !== FIELD) { PAST.push(was); if (PAST.length > STEPS) PAST.shift(); }
    FIELD = field || ''; NEXT = []; steps();
  }
  /** A dashboard that was opened starts with no steps. */
  function forget() { PAST = []; NEXT = []; FIELD = ''; NOW = JSON.stringify(spec()); steps(); }
  function steps() { $('#btnUndo').disabled = !PAST.length; $('#btnRedo').disabled = !NEXT.length; $('#btnUndo').hidden = $('#btnRedo').hidden = S.view; }
  function step(way: number) {
    var from = way < 0 ? PAST : NEXT, to = way < 0 ? NEXT : PAST; if (!from.length || S.view || DG || RS) return;
    var was = places();
    to.push(NOW); NOW = from.pop()!; FIELD = ''; put(JSON.parse(NOW)); S.dirty = true; $('#toast').className = 'toast'; keepDraft(); draw(); steps(); glide(was);
  }
  /** Put a remembered dashboard on the screen. A block that did not change stays the same object; the page opens where something did. */
  function put(sp: any) {
    var was: Dict = {}, looks = function (b: any) { return JSON.stringify([b.filter, b.view && b.view.state && b.view.state.locals]); }, reset = false;
    S.blocks.forEach(function (b: any) { was[b.id] = b; });
    var one = function (b: any) { return JSON.stringify(more(b, { id: b.id, chart: b.chart, title: b.title, w: b.w, h: b.h, meta: b.meta || {} })); };
    var moved: any[] = sp.blocks.filter(function (b: any) { return !was[b.id] || one(was[b.id]) !== one(b); });
    moved.forEach(function (b: any) { if (looks(b) !== (was[b.id] ? looks(was[b.id]) : '[null,null]')) reset = true; });
    S.blocks = sp.blocks.map(function (b: any) { return moved.indexOf(b) < 0 ? was[b.id] : b; });
    S.name = sp.name; $('#dashName').value = S.name; S.theme = sp.theme || null; S.pages = sp.pages || []; S.page = Math.max(1, Math.min(S.page, S.pages.length));
    var at = moved.length && FL ? FL.pageOf(moved[0], S.pages.length) : 0; if (at && !shown().some(function (b: any) { return moved.indexOf(b) >= 0; })) S.page = at;
    if (!S.blocks.some(function (b: any) { return b.id === S.openMeta; })) S.openMeta = '';
    // The selection goes to the block that came back, else it stays on one that changed; the others only made room.
    var sel = moved.filter(function (b: any) { return !was[b.id]; })[0] || moved.filter(function (b: any) { return b.id === S.sel; })[0] || moved[0];
    if (sel) S.sel = sel.id; else if (!S.blocks.some(function (b: any) { return b.id === S.sel; })) S.sel = '';
    if (reset && board) { board.reset(); DREW = {}; FILTERS = ''; }                 // the board remembers what was chosen in a filter and on a slider
  }
  /** A field with letters in it has the browser's own undo. */
  function writing(e: any) { return !!e && (e.tagName === 'TEXTAREA' || e.isContentEditable || (e.tagName === 'INPUT' && !/^(checkbox|radio|range|button)$/.test(e.type))); }
  document.addEventListener('keydown', function (e) {
    var k = e.key.toLowerCase(); if (!(e.ctrlKey || e.metaKey) || e.altKey || (k !== 'z' && k !== 'y')) return;
    if (S.view || writing(document.activeElement) || document.querySelector('dialog[open]')) return;
    e.preventDefault(); step(k === 'y' || e.shiftKey ? 1 : -1);
  });
  document.addEventListener('focusout', function () { FIELD = ''; });
  function clearDraft() { try { localStorage.removeItem(draftKey()); } catch (e) { /* ignore */ } }
  /** «Licensed to Harbor Lane Market · T-7K4M-92QX», in the words of lib/template-license.ts. */
  function licensed(l: any) { return l ? 'Licensed to ' + l.to + ' · ' + l.order : ''; }
  function status() {
    var s = $('#status');
    if (S.dirty) { s.textContent = 'Unsaved changes' + (S.n ? ' · based on v' + S.n : ''); s.className = 'status dirty'; }
    else if (S.n) { s.textContent = 'v' + S.n + (S.n === S.current ? ' · current' : ' · not current'); s.className = 'status'; }
    else { s.textContent = 'Not saved'; s.className = 'status'; }
    $('#licensed').hidden = !S.license; $('#licensed').textContent = licensed(S.license);
    $('#dashCode').textContent = S.code || ''; $('#dashCode').hidden = !S.code;
    document.title = (S.code ? S.code + ' ' : '') + (S.name || 'Untitled dashboard') + ' · Dashboard Builder · ' + (document.documentElement.dataset.app || 'Dixi');
    $('#btnSave').disabled = !S.canEdit;
    $('#btnVersions').disabled = !S.id;
    $('#btnVersions').title = S.id ? 'Version history' : 'No versions. Click "Save version" to create the first one.';
  }
  function load(sp: any) {
    S.name = sp.name || '';
    var ids: Dict = {};
    S.blocks = (sp.blocks || []).filter(function (b: any) { return C.byId[b.chart]; }).map(function (b: any) {
      var id = b.id && !ids[b.id] ? b.id : newId(); ids[id] = 1;
      return more(b, { id: id, chart: b.chart, title: b.title || '', w: clampW(b.w), h: clampH(b.h), meta: b.meta || {} });
    });
    S.license = sp.license || null; S.theme = sp.theme || null; S.pages = FL ? FL.pages(sp.pages) : []; S.page = 1; reseat();
    $('#dashName').value = S.name; if (board) board.reset();
    S.openMeta = ''; S.sel = ''; forget(); $('#grid').textContent = '';
    drawAll();
  }
  var clampW = function (w: any) { return Math.max(1, Math.min(12, Math.round(+w || 6))); };
  var clampH = function (h: any) { return Math.max(HMIN, Math.min(HMAX, Math.round((+h || 280) / HSTEP) * HSTEP)); };

  /* ── extension point ───────────────────────────────────────────────────
   * When the server names a template site (DIXI_TEMPLATES_URL, only on usedixi.com), its script is loaded at the end of
   * this file and fills these in: model(id) / run(id, spec) = charts on its fictional data sets, panel(block, i) = its
   * part of the ⓘ panel, added(block) = a chart was added or changed type, drawn() = after every draw. */
  var HOOK: Dict = { ready: null };

  /* ── drawing ─────────────────────────────────────────────────────────── */
  /** The blocks on the screen: those of the open page and those of every page. */
  function shown() { return S.pages.length ? S.blocks.filter(function (b: any) { var p = FL.pageOf(b, S.pages.length); return !p || p === S.page; }) : S.blocks; }
  /* Places. PLAN: while a block is held, the blocks of the page as they will stand when it is let go. */
  var PLAN: any[] | null = null;
  /** Copies of the blocks of the page with the places they have on the screen. */
  function stood(): any[] { return PLAN || L.shut(shown()); }
  /** The blocks of the page as they are when these get these places; more: what else changes on the block number i. */
  function planned(on: any[], to: any[], i?: number, more?: any) { return on.map(function (b: any, k: number) { return Object.assign({}, b, to[k], k === i ? more : null); }); }
  /** Keep what was planned; the other pages make room for a block of every page. held: the block that was moved. */
  function keep(plan: any[], held?: any) {
    var by: Dict = {}; plan.forEach(function (c) { by[c.id] = { x: c.x, y: c.y }; });
    L.across(S.blocks, S.pages.length, S.page, S.blocks.map(function (b: any) { return by[b.id]; }), S.blocks.indexOf(held)).forEach(function (c: any, k: number) { S.blocks[k].x = c.x; S.blocks[k].y = c.y; });
    S.blocks = L.reading(S.blocks);
  }
  /** Give a place to every block that has none, on every page. */
  function reseat() {
    L.seatPages(S.blocks, S.pages.length).forEach(function (c: any, k: number) { S.blocks[k].x = c.x; S.blocks[k].y = c.y; }); S.blocks = L.reading(S.blocks);
  }
  /** Move or resize one block, and let the others make room. to: { x, y } and { w, h }, as in layout.ts. */
  function change(b: any, to: any) {
    var on = shown(), i = on.indexOf(b), spots = L.move(stood(), i, to);
    if (to.w) b.w = to.w; if (to.h) b.h = to.h; keep(planned(on, spots), b); markDirty();
  }
  /** Another width. Where the page ends too soon for it, the block gets a row of its own below: its neighbours keep theirs. */
  function widen(b: any, w: number) {
    var list = stood(), me = list[shown().indexOf(b)], n = L.tall(me.h); if (me.x + w <= 12) return change(b, { w: w });
    var beside = list.filter(function (o: any) { return o !== me && o.y < me.y + n && o.y + L.tall(o.h) > me.y; });
    change(b, { w: w, x: 0, y: beside.reduce(function (m: number, o: any) { return Math.max(m, o.y + L.tall(o.h)); }, me.y) });
  }
  /** Put a new block on the page: after another one, or at the end. row: in a row of its own when there is no room beside that one. */
  function insert(b: any, after?: any, row?: boolean) {
    delete b.x; delete b.y; S.blocks.push(b);
    var on = shown(), rest = on.filter(function (x: any) { return x !== b; }), list = L.shut(rest).concat([b]); keep(planned(list, L.add(list, after ? rest.indexOf(after) : -1, row)), b);
  }
  /** Each block keeps its element, by id: only what changed is touched, so the focus, the scrolling and a chart that is there stay. */
  function draw() {
    var g = $('#grid'), on = shown(), back = keepFocus(on), els: Dict = {}, pk = JSON.stringify([S.pages, S.page, S.view, !S.blocks.length]);
    $('#empty').hidden = on.length > 0;
    if (FL && pk !== PAGES) { PAGES = pk; drawPages(); }
    cards().forEach(function (el) { if (on.some(function (b: any) { return b.id === el.dataset.id; })) els[el.dataset.id] = el; else { el.remove(); delete DREW[el.dataset.id]; } });
    on.forEach(function (b: any, k: number) {
      var el = els[b.id] || build(b); dress(el, b);
      if (g.children[k + 1] === el) g.appendChild(g.children[k]);       // the one that is here went further down: move that one only
      if (g.children[k] !== el) g.insertBefore(el, g.children[k] || null);
    });
    paint();
    status(); back(); FM.refresh(); TH.refresh();
    if (HOOK.drawn) HOOK.drawn();
  }
  var PAGES = '', DREW: Dict = {}, FILTERS = '';      // DREW: by block, what its picture was drawn from and at what size
  /** Draw every picture again: the dashboard, the models or the mode is another one. */
  function drawAll() { PAGES = FILTERS = ''; DREW = {}; draw(); }
  function build(b: any) {
    var el = document.createElement('section'); el.className = 'blk'; el.dataset.id = b.id;
    el.innerHTML = '<div class="hd">'
      + '<span class="grip" title="Drag to move" aria-hidden="true">⠿</span>'
      + '<input class="ttl" data-ttl="1" aria-label="Chart title">'
      + '<span class="about"></span>'
      + '<button class="info" data-info="1" aria-label="Metric notes">ⓘ</button>'
      + tools()
      + '</div>'
      + '<div class="bd"></div>'
      + '<span class="rs rs-e" data-rs="e" title="Drag to resize" aria-hidden="true"></span>'
      + '<span class="rs rs-s" data-rs="s" title="Drag to resize" aria-hidden="true"></span>'
      + '<span class="rs rs-se" data-rs="se" title="Drag to resize" aria-hidden="true"></span>';
    return el;
  }
  /** Everything of a block but its picture, as it is now. */
  function dress(el: any, b: any) {
    var i = S.blocks.indexOf(b), t = C.byId[b.chart], q = function (s: string): any { return el.querySelector(s); }, ttl = q('.ttl'), info = q('.info');
    var html = function (at: any, h: string) { if (at.was !== h) { at.was = h; at.innerHTML = h; } };
    el.dataset.i = i; el.classList.toggle('sel', S.sel === b.id && !S.view);
    if (S.view) el.removeAttribute('tabindex'); else el.tabIndex = 0;
    el.setAttribute('role', 'group'); el.setAttribute('aria-label', nameOf(b));
    if (ttl.value !== b.title) ttl.value = b.title; ttl.placeholder = t.label; ttl.dataset.empty = b.title ? 0 : 1;
    html(q('.about'), '<span class="kind">' + esc(t.label) + (b.view && b.view.state || b.filter || b.detail ? ' · live' : '') + (S.pages.length && b.page === 0 && !S.view ? ' · every page' : '') + '</span>'
      + (b.view && b.view.state && LIVE && !b.view.q ? '<a class="btn sm" href="' + esc(exploreLink(b)) + '" target="_blank" rel="noopener" title="Open this chart in Explore (requires Build access to its model)">Explore</a>' : ''));
    var need = b.chart !== 'note' && !b.filter && b.chart !== 'header' && !b.detail, said = C.describe(b);
    info.className = 'info ' + (said ? 'has' : need ? 'miss' : '');
    info.title = said || (b.chart === 'filter' && FL ? (b.filter ? 'Settings of this filter' : 'Select the field of this filter') : b.chart === 'detail' ? (b.detail ? 'Columns of this table' : 'Select the model of this table') : need ? 'No metric. Click to add one.' : 'Metric notes');
    var name = WIDTHS.filter(function (x) { return x[0] === b.w; })[0]; q('.wv').textContent = name ? name[1] : b.w + '/12';
    [].forEach.call(el.querySelectorAll('[data-width]'), function (x: any) { x.setAttribute('aria-checked', String(+x.dataset.width === b.w)); });
    q('[data-fmt]').hidden = PLAIN.indexOf(b.chart) >= 0; q('[data-fmt]').setAttribute('aria-expanded', String(FM.isOpen() && S.sel === b.id));
    var lv = level(b); q('[data-fill]').disabled = lv.row.reduce(function (s: number, x: any) { return s + x.w; }, 0) >= lv.w;
    var m = q('.meta'), h = S.openMeta === b.id && !S.view ? metaPanel(b, i) : '';
    if (!h) { if (m) m.remove(); return; }
    if (!m) { m = document.createElement('div'); m.className = 'meta'; m.setAttribute('role', 'dialog'); m.setAttribute('aria-label', 'Metric notes'); el.appendChild(m); }
    html(m, h);
  }
  function nameOf(b: any): string { return b.title || C.byId[b.chart].label; }
  /** The control that has the focus gets it back when its part of the page was written again or moved. */
  function keepFocus(on: any[]) {
    var a: any = document.activeElement, el = a && a.closest('#grid > .blk'); if (!el || !on.some(function (b: any) { return b.id === el.dataset.id; })) return function () { /* nothing to give back */ };
    var k = [].filter.call(a.attributes, function (x: any) { return /^data-/.test(x.name); })[0] as any, text = writing(a), from = text && a.selectionStart, to = text && a.selectionEnd;
    return function () {
      if (document.activeElement === a) return;
      var now = card(el.dataset.id), at: any = a.isConnected ? a : now && a !== el && k && now.querySelector('[' + k.name + '="' + CSS.escape(k.value) + '"]'); if (!at) return;
      at.focus({ preventScroll: true }); if (text && at.setSelectionRange) at.setSelectionRange(from, to);
    };
  }
  var WIDTHS: [number, string][] = [[3, '1/4'], [4, '1/3'], [6, '1/2'], [8, '2/3'], [12, 'Full']];
  /** The toolbar of a block: width, fill the row, duplicate, change type, remove. Fine sizes are for the handles.
   *  Every button keeps its place: a second click must meet the same one. */
  function tools() {
    return '<span class="ctl"><span class="size">'
      + '<button class="btn sm" data-wm="1" aria-haspopup="menu" aria-expanded="false" title="Width of this chart"><span class="wv"></span> ▾</button>'
      + '<span class="wmenu" role="menu" aria-label="Width" hidden>' + WIDTHS.map(function (x) { return '<button role="menuitemradio" data-width="' + x[0] + '">' + x[1] + '</button>'; }).join('') + '</span>'
      + '<button class="btn sm" data-fill="1" title="Spread the widths of this row over the free columns">Fill row</button></span>'
      + '<button class="btn sm" data-fmt="1" title="Format this chart (Enter)">Format</button>'
      + '<button class="btn sm" data-dup="1" title="Duplicate this chart" aria-label="Duplicate this chart">⧉</button>'
      + '<button class="btn sm" data-type="1" title="Change chart type" aria-label="Change chart type">⇄</button>'
      + '<button class="btn sm danger" data-del="1" title="Remove this chart" aria-label="Remove this chart">✕</button></span>';
  }
  /** The blocks that start at the height of this one, from left to right, and the columns they can fill together. */
  function level(b: any): { row: any[]; x: number; w: number } { var on = shown(), l = L.level(stood(), on.indexOf(b)); return { row: l.row.map(function (k: number) { return on[k]; }), x: l.x, w: l.w }; }
  function fillRow(b: any) {
    var on = shown(), l = level(b), ws = L.fill(l.row, l.w), x = l.x, plan = stood();
    l.row.forEach(function (o: any, k: number) { o.w = ws[k]; Object.assign(plan[on.indexOf(o)], { x: x, w: ws[k] }); x += ws[k]; });
    keep(planned(plan, L.seat(plan)));
  }
  function metaPanel(b: any, i: number) {
    var m = b.meta || {}, f = function (k: string, label: string, ph: string, area?: boolean) {
      return '<label class="fld">' + label + (area
        ? '<textarea data-meta="' + i + ':' + k + '" placeholder="' + esc(ph) + '">' + esc(m[k] || '') + '</textarea>'
        : '<input data-meta="' + i + ':' + k + '" value="' + esc(m[k] || '') + '" placeholder="' + esc(ph) + '">') + '</label>';
    };
    return '<h4>Chart definition</h4>'
      + extras(b, i)
      + (b.chart === 'filter' && FL ? '' : b.chart === 'detail' && DT ? DT.panel(b) : b.chart === 'note' ? f('note', 'Text', 'Commentary shown in the block', true)
        : HOOK.panel && HOOK.panel(b, i) ? HOOK.panel(b, i)
        : f('metric', 'Metric', 'e.g. Net sales = SUM(net_amount)')
          + f('by', 'Broken down by', 'e.g. Region > Store')
          + f('filter', 'Filter', 'e.g. Year = this year, excluding B2B')
          + f('format', 'Number format', 'e.g. $ compact, 1 decimal')
          + f('note', 'Note', 'Additional information for the report author', true))
      + '<div style="text-align:right"><button class="btn sm" data-info="1">Done</button></div>';
  }
  /* ── what a block does on the page: its page, its filter, the look of a big number (viz/filters.ts) ── */
  function choices(attr: string, val: any, list: [any, string, any?][]) {
    return '<select ' + attr + '>' + list.map(function (o) { return '<option value="' + esc(o[0]) + '"' + (String(o[0]) === String(val) ? ' selected' : '') + '>' + esc(o[1]) + '</option>'; }).join('') + '</select>';
  }
  function extras(b: any, i: number) {
    if (!FL) return '';
    var out = '', fld = function (label: string, ctl: string) { return '<label class="fld">' + label + ctl + '</label>'; }, tick = function (attr: string, on: any, label: string) { return '<label class="tick"><input type="checkbox" ' + attr + (on ? ' checked' : '') + '><span>' + label + '</span></label>'; };
    if (S.pages.length) out += fld('Page', choices('data-x="' + i + ':page"', FL.pageOf(b, S.pages.length), ([[0, 'Every page']] as [any, string][]).concat(S.pages.map(function (n: string, k: number) { return [k + 1, window.DixiViz ? window.DixiViz.own(n) : n]; }))));
    if (b.chart === 'filter') out += filterPanel(b, i, fld);
    var k = b.view && b.view.state && b.chart === 'kpi' && MODELS[b.view.model] ? b.view.state.kpi || {} : null;
    if (k) {
      out += fld('Compare with', choices('data-x="' + i + ':cmp"', k.cmp || '', [['', 'No comparison'], ['ly', 'Same period last year'], ['pp', 'Previous period']])) + tick('data-x="' + i + ':line"', k.line, 'Show the trend line');
      if (k.cmp) { var F = window.DixiView.fields(MODELS[b.view.model], b.view.state); window.DixiView.pills(b.view.state).filter(function (p: any) { return window.DixiView.isM(F, p); }).forEach(function (p: any) { out += tick('data-x="' + i + ':down:' + esc(p.f) + '"', k.down && k.down[p.f], window.DixiView.pname(F, p) + ': lower is better'); }); }
    }
    if (b.view && S.blocks.some(function (x: any) { return x.filter; })) out += tick('data-x="' + i + ':nofilter"', b.nofilter, 'Ignore the filters of the page');
    return out;
  }
  /** The models of the charts on this dashboard, those a filter can work on. */
  function usedModels() { var seen: Dict = {}; return S.blocks.filter(function (b: any) { return b.view && (b.view.state || b.detail) && !seen[b.view.model] && (seen[b.view.model] = 1); }).map(function (b: any) { return { id: b.view.model, name: (MODELS[b.view.model] || {}).name || b.view.modelName || b.view.model }; }); }
  function filterPanel(b: any, i: number, fld: (label: string, ctl: string) => string) {
    var ms = usedModels(), W = window.DixiView, f = b.filter;
    if (!ms.length) return '<p class="note">A filter works on charts of a model. Add one from Explore first ("Add to dashboard").</p>';
    if (ms.some(function (m: any) { return !MODELS[m.id] && MLOAD[m.id] !== 'x'; })) { Promise.all(ms.map(function (m: any) { return model(m.id); })).then(function () { if (S.openMeta === b.id) draw(); }); return '<p class="note">Loading…</p>'; }
    ms = ms.filter(function (m: any) { return MODELS[m.id]; });
    var first = f && ms.filter(function (m: any) { return m.id === f.on[0].model; })[0], own = window.DixiViz.own;
    var opts = '<option value="">Select a field…</option>' + ms.map(function (m: any) {
      return '<optgroup label="' + esc(m.name) + '">' + FL.usable(W.fields(MODELS[m.id], null)).map(function (x: any) { var v = m.id + '|' + x.col; return '<option value="' + esc(v) + '"' + (first && f.on[0].model + '|' + f.on[0].col === v ? ' selected' : '') + '>' + esc(own(x.label)) + (x.type === 'date' ? ' (date)' : '') + '</option>'; }).join('') + '</optgroup>';
    }).join('');
    var out = fld('Field', '<select data-x="' + i + ':field">' + opts + '</select>'); if (!first) return out;
    var like = W.fields(MODELS[first.id], null)['c:' + f.on[0].col];
    ms.filter(function (m: any) { return m !== first; }).forEach(function (m: any) {
      out += fld('Same field in "' + own(m.name) + '"', choices('data-x="' + i + ':on:' + esc(m.id) + '"', FL.colOn(f, m.id), ([['', 'Not filtered']] as [any, string][]).concat(FL.usable(W.fields(MODELS[m.id], null)).filter(function (x: any) { return like && x.type === like.type; }).map(function (x: any) { return [x.col, own(x.label)]; }))));
    });
    if (f.kind === 'period') out += fld('Earliest period in a report', choices('data-x="' + i + ':back"', FL.back(f), FL.BACK.map(function (n: number) { return [n, n === 1 ? 'Last year' : n + ' years back']; })))
      + '<p class="note">The period chosen on the page replaces the period of each chart.</p>';
    return out + '<p class="note">What is selected now is what the page opens with.</p>';
  }
  // The settings of a detail table (builder/detail.client.ts).
  ['change', 'click'].forEach(function (on) {
    $('#grid').addEventListener(on, function (e: any) {
      var t = e.target.closest('[data-dt]'); if (!t || !DT || (t.tagName === 'BUTTON') !== (on === 'click')) return;
      if (/^(INPUT|SELECT)$/.test(t.tagName) || on === 'click') DT.act(t.dataset.dt, S.blocks[+t.closest('.blk').dataset.i], t.type === 'checkbox' ? t.checked : t.value);
    });
  });
  $('#grid').addEventListener('change', function (e: any) {
    var x = e.target.dataset && e.target.dataset.x; if (!x) return;
    var p = x.split(':'), b = S.blocks[+p[0]], v = e.target.type === 'checkbox' ? e.target.checked : e.target.value, rest = p.slice(2).join(':'), st = b.view && b.view.state, k = st && (st.kpi = Object.assign({}, st.kpi));
    if (p[1] === 'page') toPage(b, +v);
    else if (p[1] === 'nofilter') b.nofilter = v;
    else if (p[1] === 'cmp') k.cmp = v;
    else if (p[1] === 'line') k.line = v;
    else if (p[1] === 'down') { k.down = Object.assign({}, k.down); if (v) k.down[rest] = 1; else delete k.down[rest]; }
    else if (p[1] === 'back') b.filter.back = +v;
    else if (p[1] === 'on') { b.filter.on = b.filter.on.filter(function (o: any) { return o.model !== rest; }); if (v) b.filter.on.push({ model: rest, modelName: MODELS[rest].name, col: v }); }
    else if (p[1] === 'field') setField(b, v);
    if (st && !(k.cmp || k.line)) delete st.kpi;
    markDirty(); draw();
  });
  /** To another page: at its end. A block that is now on every page stays where it is, and the others make room. */
  function toPage(b: any, p: number) {
    if (p) { take(b); delete b.x; delete b.y; S.blocks.push(b); } b.page = p; reseat();
  }
  /** Take a block off the page. */
  function take(b: any) {
    var on = shown(), i = on.indexOf(b), plan = planned(on, L.without(stood(), i)); plan.splice(i, 1); S.blocks.splice(S.blocks.indexOf(b), 1); keep(plan);
  }
  /** The field of a filter, and the same field in the other models of the dashboard as a proposal. */
  function setField(b: any, v: string) {
    if (!v) { delete b.filter; return; }
    var at = v.indexOf('|'), mid = v.slice(0, at), col = v.slice(at + 1), W = window.DixiView, f = W.fields(MODELS[mid], null)['c:' + col], was = b.filter;
    var on = [{ model: mid, modelName: MODELS[mid].name, col: col }];
    usedModels().forEach(function (m: any) { if (m.id === mid || !MODELS[m.id]) return; var t = FL.twin(W.fields(MODELS[m.id], null), f); if (t) on.push({ model: m.id, modelName: m.name, col: t }); });
    b.filter = FL.clean({ kind: f.type === 'date' ? 'period' : 'list', on: on, back: was && was.back }); if (board) board.forget(b.id);
    if (!b.title || b.auto) { b.title = f.label; b.auto = true; }
  }

  /* ── pages ── */
  function drawPages() {
    var el = $('#pages'), n = S.pages.length; el.hidden = !n && (S.view || !S.blocks.length); if (el.hidden) return;
    el.innerHTML = '<div class="dxt" role="tablist" aria-label="Pages"></div>' + (S.view ? '' : '<span class="pgs">'
      + (n ? '<button class="btn sm" data-pg="name" title="Rename this page">Rename</button><button class="btn sm" data-pg="left" title="Move this page left" aria-label="Move this page left"' + (S.page < 2 ? ' disabled' : '') + '>◀</button><button class="btn sm" data-pg="right" title="Move this page right" aria-label="Move this page right"' + (S.page >= n ? ' disabled' : '') + '>▶</button><button class="btn sm danger" data-pg="del" title="Remove this page" aria-label="Remove this page">✕</button>' : '')
      + '<button class="btn sm" data-pg="add"' + (n >= FL.MAX_PAGES ? ' disabled' : '') + '>＋ Add page</button></span>');
    FL.tabs(el.firstChild, S.pages, function () { return S.page; }, function (k: number) { S.page = k; S.openMeta = ''; draw(); });
  }
  function renamePage() {
    var t = document.querySelector('#pages [aria-selected=true]') as any, i = S.page - 1; if (!t) return;
    var inp = document.createElement('input'); inp.className = 'pgname'; inp.maxLength = 40; inp.value = S.pages[i]; inp.setAttribute('aria-label', 'Page name');
    var done = function (keep: boolean) { if (!inp.isConnected) return; var v = inp.value.trim(); inp.onblur = null; if (keep && v && v !== S.pages[i]) { S.pages[i] = v; markDirty(); } drawPages(); };
    inp.onblur = function () { done(true); }; inp.onkeydown = function (e) { e.stopPropagation(); if (e.key === 'Enter') done(true); if (e.key === 'Escape') done(false); };
    t.replaceWith(inp); inp.focus(); inp.select();
  }
  $('#pages').addEventListener('dblclick', function (e: any) { if (!S.view && e.target.closest('[aria-selected=true]')) renamePage(); });
  $('#pages').addEventListener('click', function (e: any) {
    var t = e.target.closest('[data-pg]'), n = S.pages.length, p = S.page; if (!t) return;
    var swap = function (q: number) { var x = S.pages[p - 1]; S.pages[p - 1] = S.pages[q - 1]; S.pages[q - 1] = x; S.blocks.forEach(function (b: any) { var at = FL.pageOf(b, n); if (at === p) b.page = q; else if (at === q) b.page = p; }); S.page = q; };
    if (t.dataset.pg === 'name') return renamePage();
    if (t.dataset.pg === 'add') {
      // The first pages: the title and the filters that are there stay in sight on both.
      if (!n) { S.pages = ['Page 1']; S.blocks.forEach(function (b: any) { b.page = b.chart === 'header' || b.chart === 'filter' ? 0 : 1; }); }
      S.pages.push('Page ' + (S.pages.length + 1)); S.page = S.pages.length; S.openMeta = ''; markDirty(); draw(); return renamePage();
    }
    if (t.dataset.pg === 'left') swap(p - 1);
    if (t.dataset.pg === 'right') swap(p + 1);
    if (t.dataset.pg === 'del') {
      var to = p > 1 ? p - 1 : 2, k = S.blocks.filter(function (b: any) { return FL.pageOf(b, n) === p; }).length;
      if (!confirm('Remove the page "' + S.pages[p - 1] + '"?' + (k ? ' Its charts (' + k + ') move to "' + S.pages[to - 1] + '".' : ''))) return;
      // Its charts go below those that are there.
      var low = S.blocks.reduce(function (m: number, b: any) { return FL.pageOf(b, n) === p ? m : Math.max(m, b.y + L.tall(b.h)); }, 0);
      S.blocks.forEach(function (b: any) { var at = FL.pageOf(b, n); if (at === p) { at = to; b.y += low; } b.page = at > p ? at - 1 : at; });
      S.pages.splice(p - 1, 1); S.page = Math.max(1, p - 1);
      if (S.pages.length < 2) { S.pages = []; S.page = 1; S.blocks.forEach(function (b: any) { delete b.page; }); }
      reseat();
    }
    S.openMeta = ''; markDirty(); draw();
  });
  /** Reflow the 12-column layout for the width the grid really has (laptop 12 · tablet 6 · phone 2 columns,
   *  builder/layout.ts). While editing, 12 columns down to 700 px. The saved spec never changes: w / h stay as drawn. */
  function applyLayout() {
    var g = $('#grid'), on = shown(), f = L.fit(stood(), g.clientWidth + ((FM.isOpen() || TH.isOpen()) && window.innerWidth >= FWIDE ? FPX : 0), !S.view);      // the panel makes charts narrower, not the layout another one
    Object.assign(g.style, L.grid(f));
    g.dataset.bp = f.bp; document.body.dataset.bp = f.bp; $('#narrow').hidden = S.view || f.cols === 12 || !on.length;
    [].forEach.call(g.querySelectorAll(':scope > .blk'), function (el: any) {
      var x = f.blocks[on.indexOf(S.blocks[+el.dataset.i])]; if (!x || el.classList.contains('resizing')) return;
      Object.assign(el.style, L.css(x));
    });
  }
  /** Draw the pictures that changed, at their real size (measured, so text never stretches). */
  function paint() {
    var th = JSON.stringify(S.theme); if (th !== THEMED) { THEMED = th; SKIN = skinOf(S.theme); lay($('#main'), SKIN); }
    applyLayout();
    var fs = shown().filter(function (b: any) { return b.filter; }), key = JSON.stringify(fs.map(function (f: any) { return [f.id, f.title, asked(f.filter)]; }));
    if (board && key !== FILTERS) { FILTERS = key; DREW = {}; board.setFilters(fs); }      // the filters work on every chart
    cards().forEach(function (el) {
      var b = S.blocks[+el.dataset.i], bd = el.querySelector('.bd'), had = DREW[b.id], size = bd.clientWidth + 'x' + bd.clientHeight;
      var from = JSON.stringify([b.chart, b.title, b.meta, b.view, b.detail, asked(b.filter), b.nofilter, b.page, b.style && b.style.kept]), look = JSON.stringify([b.style, S.theme]);
      DREW[b.id] = { from: from, size: size, look: look };
      if (!had || had.from !== from) picture(b, bd); else if (had.look !== look) restyled(b, bd); else if (had.size !== size) resized(b, bd);
    });
    if (board) board.controls();                       // the sliders of a chart that was removed go with it
  }
  /** The theme as the drawings need it (viz/style.ts), null without one. */
  var THEMED = 'null', SKIN: any = null;
  /** The canvas in the light of the theme, or dark when that was chosen: «as the reader has it» is light here, like the Builder itself. */
  function lay(el: any, k: any) { var g = k && k.ground; el.style.cssText = [k ? k.css : '', g ? g.mode === 'dark' ? g.dark : g.light : ''].filter(Boolean).join(';'); el.classList.toggle('look', !!g); }
  function skinOf(theme: any) { return window.DixiStyle ? window.DixiStyle.skin(theme, document.documentElement.dataset.brand) : null; }
  /** A filter without what is chosen in it: the board knows that by itself. */
  function asked(f: any) { return f && Object.assign({}, f, { start: 0 }); }
  function picture(b: any, el: any) {
    el.classList.remove('flt');
    if (b.view && b.view.state && LIVE) return live(el, b);
    if (b.detail && b.view && DT) return DT.live(b, el);
    if (b.filter && LIVE) { el.classList.add('flt'); Promise.all(b.filter.on.map(function (x: any) { return model(x.model); })).then(function () { if (el.isConnected) board.draw(el, b); }); return; }
    el.removeAttribute('data-dxb'); el.innerHTML = C.renderBlock(b, el.clientWidth - 20, el.clientHeight - 12, SKIN);
  }
  /** The same picture with another format: a live chart draws the answer it has. */
  function restyled(b: any, el: any) { if (b.view && b.view.state && LIVE) board.restyle(b); else picture(b, el); }
  /** The same picture at another size: a live chart draws the answer it has, never the sample rows. */
  function resized(b: any, el: any) {
    if (b.view && b.view.state && LIVE) { board.repaint(b.id); return; }
    if (!((b.filter || b.detail) && LIVE)) picture(b, el);
  }

  /* ── charts from Explore draw their data (v4, A3) ─────────────────────
   * A block added from Explore keeps its view (model + shelves + filters). Here it asks the model live, with the
   * person's own Build and row-level security, through the same compiler as Explore. In View mode a click on a bar,
   * cell or slice filters the other charts on the same model; ↓ drills down. A report made from this version
   * («Make report draft») behaves the same, on its embedded data. */
  var LIVE = !!(window.DixiBoard && window.DixiView && window.DixiViz && window.DixiQuery);
  var MODELS: Dict = {}, MLOAD: Dict = {}, QCACHE: Dict = {}, SHAPES: Dict = {}, board: any = null, DT: any = null;
  if (LIVE) {
    var st = document.createElement('style'); st.textContent = window.DixiViz.CSS + window.DixiBoard.CSS + (window.DixiDetail ? window.DixiDetail.CSS : '') + '.blk .bd[data-dxb]{padding:6px 8px;overflow:hidden}'; document.head.appendChild(st);
    board = window.DixiBoard.create({
      models: MODELS, interactive: false,
      run: function (mid: any, spec: any, b?: any) {
        var own = HOOK.run && HOOK.run(mid, spec); if (own) return own;
        // A highlight this person was not told comes with the answer when it is among their rows.
        var of = b && b.style && b.style.kept && S.id ? { dashboard: S.id, version: S.n, chart: b.style.kept } : undefined, k = mid + '|' + JSON.stringify([spec, of]);
        if (!QCACHE[k]) QCACHE[k] = queued(function () {
          return fetch('../_models/query', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: mid, spec: spec, highlight: of }) })
            .then(function (r) { return r.json().then(function (j: any) { if (!r.ok) { var e: any = new Error(j.error || ('HTTP ' + r.status)); e.status = r.status; throw e; } var rows = j.rows || []; rows.highlight = j.highlight; rows.note = [j.note, j.truncated ? 'First 5,000 groups shown. Add a filter to narrow the result.' : ''].filter(Boolean).join(' '); rows.look = j.look; return rows; }); });
        }).catch(function (e: any) { delete QCACHE[k]; throw e; });
        return QCACHE[k];
      },
      shapes: function (id: any) {                           // areas of a filled map (areamaps.js)
        if (!SHAPES[id]) SHAPES[id] = fetch('../_maps/get?id=' + encodeURIComponent(id)).then(function (r) { return r.json(); }).catch(function (e: any) { delete SHAPES[id]; throw e; });
        return SHAPES[id];
      },
      skin: function () { return SKIN; },
      noModel: 'The model of this chart was deleted or is not shared with you (Build access).',
      onChange: function () { board.chips($('#xchips')); if (DT) DT.refresh(); },
      onDrawn: function (id: string) { if (id === S.sel) FM.refresh(); },      // now the panel knows what this chart can show
      // While editing, the value of a slider is part of the dashboard: a report opens with it. In View it is only a look.
      onParam: function (name: any, expr: any) {
        if (S.view) return; var n = 0;
        S.blocks.forEach(function (b: any) { ((b.view && b.view.state && b.view.state.locals) || []).forEach(function (c: any) { if (c.param && c.name.toLowerCase() === name.toLowerCase() && c.expr !== expr) { c.expr = expr; n++; } }); });
        if (n) markDirty('slider:' + name);
      },
      // The same for a filter: what is chosen while editing is what the page opens with.
      onFilter: function (id: string, choice: any) { if (S.view) return; var b = S.blocks.filter(function (x: any) { return x.id === id; })[0]; if (b && b.filter) { b.filter.start = choice; markDirty('choice:' + id); } },
      values: function (mid: string, col: string) {
        var own = HOOK.run && HOOK.run(mid, { dims: [{ col: col }], measures: [{ fn: 'count' }], filters: [] }), k = mid + '||' + col, m = MODELS[mid], first = function (rows: any[]) { return rows.map(function (r) { return r[0]; }); };
        if (own) return Promise.resolve(own).then(first);
        if (!QCACHE[k]) QCACHE[k] = queued(function () {
          return fetch('../_models/values', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: mid, col: col, spec: { filters: m && m.dateFilter ? [{ col: m.dateFilter, op: 'rel', rel: 'l12', back: 12 }] : [] } }) })
            .then(function (r) { return r.json().then(function (j: any) { if (!r.ok) { var e: any = new Error(j.error || ('HTTP ' + r.status)); e.status = r.status; throw e; } return first(j.rows || []); }); });
        }).catch(function (e: any) { delete QCACHE[k]; throw e; });
        return QCACHE[k];
      }
    });
    board.controls($('#xparams'));
    if (window.DIXI_DETAILS && window.DixiDetail) DT = window.DIXI_DETAILS.make({ esc: esc, models: MODELS, load: model, used: usedModels, reader: board.reader, queued: queued, redraw: function () { if (S.openMeta) draw(); },
      changed: function () { markDirty(); draw(); }, today: function () { var d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10); } });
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
  /** The public form of a model, once; the promise ends without it when it is gone or not shared. */
  function model(mid: any) {
    if (MODELS[mid] || MLOAD[mid] === 'x') return Promise.resolve();
    if (!MLOAD[mid]) MLOAD[mid] = Promise.resolve(HOOK.ready).then(function () { return HOOK.model && HOOK.model(mid); })
      .then(function (own: any) { return own ? { model: own } : fetch('../_models/get?id=' + encodeURIComponent(mid)).then(function (r) { return r.json(); }); })
      .then(function (j: any) { if (j && j.model) MODELS[mid] = j.model; else MLOAD[mid] = 'x'; }, function () { MLOAD[mid] = 'x'; });
    return Promise.resolve(MLOAD[mid]);
  }
  function live(el: any, b: any) {
    var mid = b.view.model;
    if (MODELS[mid] || MLOAD[mid] === 'x') return board.draw(el, b);
    el.innerHTML = '<div class="dxb-msg">Loading…</div>';
    model(mid).then(function () { if (el.isConnected) board.draw(el, b); });
  }
  function exploreLink(b: any) {
    try { return '../#explore=' + btoa(unescape(encodeURIComponent(JSON.stringify({ v: 2, m: b.view.model, s: b.view.state })))); } catch (e) { return ''; }
  }
  var rz: any;
  window.addEventListener('resize', function () { clearTimeout(rz); rz = setTimeout(paint, 120); });
  // The bar can take two rows: the panel at the side starts below it, wherever that is.
  new ResizeObserver(function () { document.documentElement.style.setProperty('--bar-h', $('.bar').offsetHeight + 'px'); }).observe($('.bar'));

  /* ── editing events ──────────────────────────────────────────────────── */
  $('#grid').addEventListener('click', function (e: any) {
    var s = e.target.closest('.dx-filter'), at = s && +s.closest('.blk').dataset.i;      // a filter without a field: choose one
    if (s && !S.view && FL && S.openMeta !== S.blocks[at].id) { S.openMeta = S.blocks[at].id; return draw(); }
    var t = e.target.closest('button'); if (!t || !t.closest('.blk') || t.closest('.dxd,[data-dt]')) return;      // a detail table has buttons of its own
    var d = t.dataset;
    var i = +t.closest('.blk').dataset.i, me = S.blocks[i];
    if (d.wm) return widthMenu(t, true);
    if (d.width) { widen(me, +d.width); closeWidths(); redraw(); if (!e.detail) card(me.id).querySelector('[data-wm]').focus({ preventScroll: true }); return; }
    if (d.dup) return duplicate(me);
    if (d.fill) { fillRow(me); markDirty(); return redraw(); }
    if (d.del) {
      return remove(me, !e.detail);
    }
    if (d.info !== undefined) {
      var bb = me;
      if (S.view) return toast(C.describe(bb) || 'No metric for this chart.');
      S.openMeta = S.openMeta === bb.id ? '' : bb.id; return draw();
    }
    if (d.type) return openTypes(i);
    if (d.fmt) return format(me, true);
  });
  /** Draw after a step on one block: the others glide, and the toolbar under the pointer stays where it is until the pointer goes away. */
  var HOLD: any = null, AT = { x: 0, y: 0 };
  function redraw() {
    var was = places(), bar: any = document.querySelector('.ctl:hover'), id = bar && bar.closest('.blk').dataset.id, at = bar && bar.getBoundingClientRect();
    draw(); if (id) delete was[id]; glide(was);
    var on = S.sel && card(S.sel); if (on && S.sel !== id) seat(on);
    var el = id && card(id); if (!el) return;
    HOLD = { left: at.left, right: at.right, top: at.top, low: Math.max(at.bottom, AT.y) + 12 }; bar.classList.add('held');
    var r = el.getBoundingClientRect(); bar.style.left = at.left - r.left - el.clientLeft + 'px'; bar.style.top = at.top - r.top - el.clientTop + 'px';
  }
  function duplicate(b: any) {
    var c = JSON.parse(JSON.stringify(b)); c.id = newId(); insert(c, b); markDirty(); redraw(); return c;
  }
  /** keys: the focus goes to the block that comes next, so that one can go on with the keys. */
  function remove(b: any, keys?: boolean) {
    var on = shown(), i = on.indexOf(b), next = on[i + 1] || on[i - 1];
    take(b); if (S.sel === b.id) S.sel = ''; markDirty(); redraw();
    if (keys && next) pick(next, true);
    toast('Removed "' + nameOf(b) + '".', false, true);
  }

  /* ── a selected block, and the keys ───────────────────────────────────
   * Arrows move it, Shift and the arrows change its size, Delete removes it, Ctrl+D duplicates it; #say tells a screen reader
   * what came of it. */
  var KEYH = 40, sayT: any = null;
  function say(text: string) { clearTimeout(sayT); $('#say').textContent = ''; sayT = setTimeout(function () { $('#say').textContent = text; }, 60); }
  function pick(b: any, focus?: boolean) {
    S.sel = b ? b.id : ''; cards().forEach(function (el) { var on = el.dataset.id === S.sel, f = el.querySelector('[data-fmt]'); el.classList.toggle('sel', on); if (f) f.setAttribute('aria-expanded', String(on && FM.isOpen())); });
    if (b && focus) card(b.id).focus({ preventScroll: true });
    FM.refresh();
  }
  $('#main').addEventListener('pointerdown', function (e: any) {
    if (S.view || e.target.closest('.meta')) return;
    var el = e.target.closest('#grid > .blk'); if (!el) { if (!e.target.closest('button,input,select')) pick(null); return; }
    pick(S.blocks[+el.dataset.i]);
  });
  $('#grid').addEventListener('focusin', function (e: any) { if (!S.view && !RS && !DG) pick(S.blocks[+e.target.closest('.blk').dataset.i]); });
  function place(b: any) {
    var on = shown(), r = L.rows(on).findIndex(function (x: any) { return x.indexOf(b) >= 0; });
    return nameOf(b) + ': ' + (on.indexOf(b) + 1) + ' of ' + on.length + ', row ' + (r + 1) + ', column ' + (b.x + 1);
  }
  function show(b: any) { var el = card(b.id), r = el.getBoundingClientRect(), top = $('.bar').getBoundingClientRect().bottom + 40; if (r.top < top || r.bottom > window.innerHeight) window.scrollBy(0, r.top < top || r.height > window.innerHeight - top ? r.top - top : r.bottom - window.innerHeight + 12); }
  /** The next place in that direction: one column aside, or past the neighbour that is there; above or below the next block. */
  function moveKey(b: any, key: string) {
    var on = shown(), i = on.indexOf(b), list = stood(), me = list[i], way = key === 'ArrowLeft' || key === 'ArrowUp' ? -1 : 1, to: any = null, x;
    var aside = function (x: number) {                          // where it moves nobody
      var s = x >= 0 && x + me.w <= 12 && L.move(list, i, { x: x, y: me.y }); return s && s[i].x === x && s.every(function (p: any, k: number) { return p.y === list[k].y && (k === i || p.x === list[k].x); }) ? s : null;
    };
    if (colPx().cols < 12) to = on[i + way] && L.beside(list, i, i + way, way > 0);      // reflowed for a narrow window: one place on in the order
    else if (key === 'ArrowLeft' || key === 'ArrowRight') {
      var next = list.findIndex(function (o: any) { return o.y === me.y && (way > 0 ? o.x === me.x + me.w : o.x + o.w === me.x); });
      to = aside(me.x + way) || (next >= 0 && L.beside(list, i, next, way > 0));
      for (x = me.x + way; !to && x >= 0 && x + me.w <= 12; x += way) to = aside(x);
      if (!to && me.x + way >= 0 && me.x + way + me.w <= 12) to = L.move(list, i, { x: me.x + way, y: me.y });
    } else {
      var gone = L.without(list, i), lines: number[] = [];
      list.forEach(function (o: any, k: number) { if (k !== i) [o, gone[k]].forEach(function (p: any) { lines.push(p.y, p.y + L.tall(o.h)); }); });
      lines.forEach(function (y) { var s = L.move(list, i, { x: me.x, y: y }), by = (s[i].y - me.y) * way; if (by > 0 && (!to || by < (to[i].y - me.y) * way)) to = s; });
    }
    if (!to) return say(place(b));
    keep(planned(on, to), b); markDirty(); redraw(); show(b); say(place(b));
  }
  function sizeKey(b: any, key: string) {
    var wide = key === 'ArrowRight' ? 1 : key === 'ArrowLeft' ? -1 : 0, w = Math.min(12 - b.x, clampW(b.w + wide)), h = wide ? b.h : clampH(b.h + (key === 'ArrowDown' ? KEYH : -KEYH));
    if (colPx().cols < 12) return toast('Widths are edited on a wider window');
    if (w !== b.w || h !== b.h) { change(b, wide ? { w: w } : { h: h }); redraw(); }
    say(nameOf(b) + ': ' + b.w + ' of 12 columns, ' + b.h + ' pixels high');
  }
  document.addEventListener('keydown', function (e: any) {
    var b = S.blocks.filter(function (x: any) { return x.id === S.sel; })[0], a: any = document.activeElement; if (!b || S.view || DG || RS || e.altKey || e.defaultPrevented) return;
    if (document.querySelector('dialog[open]') || (a !== document.body && !a.closest('#grid')) || a.closest('.meta') || writing(a) || a.tagName === 'SELECT') return;
    var ctrl = e.ctrlKey || e.metaKey;
    if (ctrl && e.key.toLowerCase() === 'd') { var c = duplicate(b); pick(c, true); show(c); say(place(c)); }
    else if (ctrl) return;
    else if (/^Arrow/.test(e.key)) (e.shiftKey ? sizeKey : moveKey)(b, e.key);
    else if (e.key === 'Delete' || e.key === 'Backspace') remove(b, true);
    else if (e.key === 'Enter' && (a === document.body || a.classList.contains('blk')) && PLAIN.indexOf(b.chart) < 0) format(b);
    else if (e.key === 'Escape' && a !== document.body && a.classList.contains('blk')) { a.blur(); pick(null); } else return;
    e.preventDefault();
  });
  /* ── the format of one chart (builder/format.client.ts, viz/style.ts) ── */
  var PLAIN = ['note', 'header', 'filter', 'detail'], FWIDE = 900, FPX = 300, FM: any = window.DIXI_FORMAT.make({
    el: $('#fmt'), esc: esc, toast: toast, name: nameOf, colors: function () { return window.DixiStyle.palette(S.theme, document.documentElement.dataset.brand); },
    block: function () { return shown().filter(function (b: any) { return b.id === S.sel; })[0] || null; },
    look: function (b: any) {
      if (b.view && b.view.state && LIVE) return board.look(b.id);
      var Y = window.DixiStyle; return { kind: b.chart, options: Y.can(b.chart), values: C.values(b.chart).map(function (v: string) { return { v: v, name: v }; }) };
    },
    set: function (b: any, style: Dict, field: string) { if (Object.keys(style).length) b.style = style; else delete b.style; markDirty(field); paint(); },
    shut: function (quiet?: boolean) { frame(false); var b = card(S.sel); if (!quiet && b) b.focus({ preventScroll: true }); }
  });
  /* A press selects its block, and the panel follows: which block it was open for BEFORE the press says if Format opens or closes it. */
  var FOR = '';
  ['pointerdown', 'keydown'].forEach(function (t) { document.addEventListener(t, function () { FOR = FM.isOpen() ? S.sel : ''; }, true); });
  /** Open the panel for this chart, or close it when it is open for it. */
  function format(b: any, toggle?: boolean) {
    if (toggle && FM.isOpen() && FOR === b.id) return FM.shut();
    TH.shut(true); S.openMeta = ''; pick(b); FM.show(); frame(true); show(b);
  }
  /** Make room for the panel: beside the page on a wide window, below it on a narrow one. */
  function frame(on: boolean) { document.body.classList.toggle('fmt-on', on); draw(); }
  /* ── the theme of the whole dashboard (builder/theme.client.ts, viz/style.ts): in the same place, one of the two is open ── */
  var TH: any = window.DIXI_THEME.make({
    el: $('#theme'), esc: esc, toast: toast, brand: document.documentElement.dataset.brand,
    theme: function () { return S.theme; }, set: function (t: any) { S.theme = t; markDirty(); paint(); FM.refresh(); },
    sample: function (t: any) { return C.renderBlock({ chart: 'donut', style: { legend: 'off' }, meta: {} }, 96, 72, skinOf(t)); },
    shut: function (quiet?: boolean) { $('#btnTheme').setAttribute('aria-expanded', 'false'); frame(false); if (!quiet) $('#btnTheme').focus(); }
  });
  $('#btnTheme').onclick = function () { if (TH.isOpen()) return TH.shut(); FM.shut(true); TH.show(); this.setAttribute('aria-expanded', 'true'); frame(true); };
  /* The toolbar stands above its block. Where the window ends it moves in: under the header, so that the title and ⓘ stay free. */
  function seat(el: any) {
    var bar = el.querySelector('.ctl'); if (!bar || S.view || bar.classList.contains('held')) return;
    var r = el.getBoundingClientRect(), h = bar.offsetHeight, low = r.top - h < $('.bar').getBoundingClientRect().bottom;
    bar.style.top = (low ? Math.max(el.querySelector('.hd').offsetHeight, $('.bar').getBoundingClientRect().bottom + 6 - r.top) : 2 - h) + 'px';
    bar.style.left = Math.max(12 - r.left, Math.min(8, document.documentElement.clientWidth - 12 - bar.offsetWidth - r.left)) + 'px';
  }
  ['pointerover', 'focusin'].forEach(function (n) { $('#grid').addEventListener(n, function (e: any) { var el = e.target.closest('.blk'); if (el) seat(el); }); });
  document.addEventListener('pointermove', function (e: any) {
    AT.x = e.clientX; AT.y = e.clientY; if (!HOLD || (e.target.closest && e.target.closest('.ctl.held')) || (AT.x > HOLD.left - 12 && AT.x < HOLD.right + 12 && AT.y > HOLD.top - 12 && AT.y < HOLD.low)) return;
    HOLD = null; [].forEach.call(document.querySelectorAll('.ctl.held'), function (bar: any) { bar.classList.remove('held'); });
  });
  /** Open or close the widths; the arrow keys go through them. */
  function widthMenu(btn: any, on: boolean) {
    var m = btn.nextElementSibling, open = on && m.hidden; closeWidths(); if (!open) return;
    m.hidden = false; btn.setAttribute('aria-expanded', 'true'); (m.querySelector('[aria-checked=true]') || m.firstChild).focus({ preventScroll: true });
  }
  function closeWidths() { [].forEach.call(document.querySelectorAll('.wmenu:not([hidden])'), function (m: any) { m.hidden = true; m.previousElementSibling.setAttribute('aria-expanded', 'false'); }); }
  document.addEventListener('click', function (e: any) { if (!e.target.closest('.size')) closeWidths(); });
  $('#grid').addEventListener('keydown', function (e: any) {
    var m = e.target.closest('.wmenu'), all: any[] = m ? [].slice.call(m.children) : [], way = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0; if (!m) return;
    if (way) all[(all.indexOf(e.target) + way + all.length) % all.length].focus();
    else if (e.key === 'Escape') { closeWidths(); m.previousElementSibling.focus(); } else return;
    e.preventDefault(); e.stopPropagation();
  });
  $('#grid').addEventListener('input', function (e: any) {
    var t = e.target, d = t.dataset;
    if (d.ttl) { var me = S.blocks[+t.closest('.blk').dataset.i]; me.title = t.value; delete me.auto; t.dataset.empty = t.value ? 0 : 1; markDirty('title:' + me.id); }
    if (d.meta) {
      var p = d.meta.split(':'), b = S.blocks[+p[0]];
      b.meta = b.meta || {}; b.meta[p[1]] = t.value; markDirty(p[1] + ':' + b.id);
      var btn: any = t.closest('.blk').querySelector('.info');
      if (btn) { var inf = C.describe(b); btn.className = 'info ' + (inf ? 'has' : (b.chart !== 'note' ? 'miss' : '')); btn.title = inf || btn.title; }
      if (b.chart === 'note') picture(b, t.closest('.blk').querySelector('.bd'));
    }
  });
  /* ── resize by dragging an edge or the corner ─────────────────────────
   * While the pointer moves, the block follows it pixel by pixel and the chart is redrawn at that size
   * (one paint per animation frame), so nothing jumps. A dashed outline shows where it will land: width
   * on the 12-column grid, height on an 8 px step, pulled to the lower edge of a neighbour when within 12 px (rows stay
   * level). The others make room while it is held. On release the block glides to that outline. */
  var RS: any = null;
  function colPx() {
    var g = $('#grid'), cs = getComputedStyle(g), gap = parseFloat(cs.columnGap) || 12;
    var cols = cs.gridTemplateColumns.split(' ').length || 12;
    return { col: (g.clientWidth - gap * (cols - 1)) / cols, gap: gap, cols: cols };
  }
  var spanPx = function (w: any, c: any) { return w * c.col + (w - 1) * c.gap; };
  /** Heights that end level with a block beside this one. */
  function levels(list: any[], me: any): number[] {
    return list.filter(function (o: any) { return o !== me && o.y <= me.y && o.y + L.tall(o.h) > me.y; }).map(function (o: any) { return (o.y + L.tall(o.h) - me.y) * L.ROW - L.GAP; })
      .filter(function (h) { return h >= HMIN && h <= HMAX && h % HSTEP === 0; });
  }
  /** Show the blocks where they will stand, without keeping it yet. */
  function preview(plan: any[] | null, held: string) { var was = places(); PLAN = plan; applyLayout(); delete was[held]; glide(was); }
  $('#grid').addEventListener('pointerdown', function (e: any) {
    var h = e.target.closest('[data-rs]'); if (!h || S.view || e.button !== 0) return;
    var blk = h.closest('.blk'), i = +blk.dataset.i, b = S.blocks[i], c = colPx();
    if (c.cols < 12) return;                                   // narrow screens stack blocks: the handles are hidden there
    e.preventDefault(); h.setPointerCapture(e.pointerId);
    var r = blk.getBoundingClientRect(), list = stood(), k = shown().indexOf(b);
    RS = { blk: blk, list: list, k: k, b: b, mode: h.dataset.rs, x0: e.clientX, y0: e.clientY, w0: r.width, h0: r.height, c: c,
      left: blk.offsetLeft, maxW: $('#grid').clientWidth - blk.offsetLeft, mates: levels(list, list[k]),
      w: b.w, h: b.h, raf: 0, rest: 0, bd: blk.querySelector('.bd') };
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
    var w = RS.mode === 's' ? RS.b.w : Math.max(1, Math.min(12 - RS.b.x, Math.round((pw + c.gap) / (c.col + c.gap))));
    var h = RS.mode === 'e' ? RS.b.h : clampH(ph);
    if (RS.mode !== 'e') RS.mates.forEach(function (m: any) { if (Math.abs(m - ph) <= 12) h = m; });
    if (w !== RS.w || h !== RS.h) { RS.w = w; RS.h = h; preview(planned(RS.list, L.move(RS.list, RS.k, { w: w, h: h }), RS.k, { w: w, h: h }), RS.b.id); }
    RS.blk.style.width = pw + 'px'; RS.blk.style.height = ph + 'px';
    var gs = RS.ghost.style; gs.left = RS.left + 'px'; gs.top = (PLAN || RS.list)[RS.k].y * L.ROW + 'px';
    gs.width = Math.min(spanPx(w, c), $('#grid').clientWidth - RS.left) + 'px'; gs.height = h + 'px';
    RS.tag.textContent = w + '/12 · ' + h + 'px';
    if (!RS.raf) RS.raf = requestAnimationFrame(function () {
      if (!RS) return; RS.raf = 0; var t = performance.now(); if (t < RS.rest) return;
      resized(RS.b, RS.bd); var took = performance.now() - t; if (took > 8) RS.rest = performance.now() + took * 3;      // a heavy chart is drawn less often; the block still follows the pointer
    });
  }
  function rsEnd() {
    if (!RS) return;
    var r = RS; RS = null;
    cancelAnimationFrame(r.raf);
    r.ghost.remove(); r.tag.remove(); document.body.style.cursor = ''; document.body.classList.remove('is-resizing');
    var changed = r.w !== r.b.w || r.h !== r.b.h, plan = PLAN; if (!changed) preview(null, r.b.id);
    // glide to the snapped size, then hand the block back to the grid
    r.blk.classList.add('snap');
    r.blk.style.width = Math.min(spanPx(r.w, r.c), $('#grid').clientWidth - r.left) + 'px'; r.blk.style.height = r.h + 'px';
    setTimeout(function () {
      r.blk.classList.remove('resizing', 'snap');
      r.b.w = r.w; r.b.h = r.h; PLAN = null; if (changed && plan) keep(plan, r.b);
      r.blk.style.width = ''; DREW[r.b.id].size = '';
      if (changed) { markDirty(); redraw(); } else { paint(); }
    }, 130);
  }
  document.addEventListener('pointermove', rsMove);
  document.addEventListener('pointerup', rsEnd);
  document.addEventListener('pointercancel', rsEnd);
  document.addEventListener('keydown', function (e) {            // Esc cancels: back to the size it had
    if (e.key !== 'Escape' || !RS) return;
    RS.w = RS.b.w; RS.h = RS.b.h; rsEnd();
  });

  /* ── move by dragging the header ──────────────────────────────────────
   * With pointer events, as resizing: a mouse and a pen start after 4 px, a finger after a long press (a short one scrolls
   * the page; on the grip it starts at once). A light copy follows the pointer. The block itself stands where it will be when
   * it is let go, as an outline of its real size, and the others make room at once. The place is where its corner is: the
   * column it is nearest to, and the height; what is in the way goes down (builder/layout.ts, move). In a narrow window, where
   * the blocks are reflowed, a line shows above or below which block it goes. */
  var DG: any = null, LONG = 350, calm = function () { return matchMedia('(prefers-reduced-motion: reduce)').matches; };
  function cards(): any[] { return [].slice.call(document.querySelectorAll('#grid > .blk')); }
  function card(id: string) { return cards().filter(function (el) { return el.dataset.id === id; })[0]; }
  /** Where the blocks are now, so that they glide from there to where the next draw puts them. */
  function places() { var o: Dict = {}; cards().forEach(function (el) { o[el.dataset.id] = el.getBoundingClientRect(); }); return o; }
  function glide(was: Dict) {
    if (calm()) return;
    cards().forEach(function (el) {
      var a = was[el.dataset.id], b = el.getBoundingClientRect(); if (!a || (Math.abs(a.left - b.left) < 1 && Math.abs(a.top - b.top) < 1)) return;
      el.animate([{ transform: 'translate(' + (a.left - b.left) + 'px,' + (a.top - b.top) + 'px)' }, { transform: 'none' }], { duration: 150, easing: 'ease-out' });
    });
  }
  $('#grid').addEventListener('pointerdown', function (e: any) {
    var hd = e.target.closest('.hd'); if (!hd || S.view || DG || e.button !== 0 || e.target.closest('input,button,a,.ctl')) return;
    var blk = hd.closest('.blk');
    DG = { pid: e.pointerId, blk: blk, b: S.blocks[+blk.dataset.i], x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, wait: e.pointerType !== 'mouse' && !e.target.closest('.grip') };
    if (DG.wait) DG.timer = setTimeout(function () { if (DG) { DG.wait = false; lift(); } }, LONG);
  });
  document.addEventListener('pointermove', function (e: any) {
    if (!DG || e.pointerId !== DG.pid) return;
    DG.x = e.clientX; DG.y = e.clientY; if (DG.on) return;
    var far = Math.max(Math.abs(DG.x - DG.x0), Math.abs(DG.y - DG.y0));
    if (DG.wait) { if (far > 10) land(false); } else if (far >= 4) lift();
  });
  document.addEventListener('pointerup', function (e: any) { if (DG && e.pointerId === DG.pid) land(true); });
  document.addEventListener('pointercancel', function (e: any) { if (DG && e.pointerId === DG.pid) land(false); });
  window.addEventListener('blur', function () { if (DG) land(false); });
  // A finger that holds a block must not scroll the page or open the menu of the browser.
  document.addEventListener('touchmove', function (e) { if (DG && DG.on) e.preventDefault(); }, { passive: false });
  $('#grid').addEventListener('contextmenu', function (e: any) { if (DG && !e.target.closest('input')) e.preventDefault(); });
  function lift() {
    var d = DG, r = d.blk.getBoundingClientRect(), g = $('#grid');
    d.on = true; d.grid = colPx(); d.list = stood(); d.k = shown().indexOf(d.b); d.to = null; d.gx = d.x0 - r.left; d.gy = d.y0 - r.top;
    var c = d.copy = d.blk.cloneNode(true); c.className = 'blk copy'; c.setAttribute('aria-hidden', 'true'); c.style.cssText += ';' + $('#main').style.cssText; c.querySelector('.ttl').value = d.b.title;
    [].forEach.call(c.querySelectorAll('.ctl,.rs,.meta'), function (x: any) { x.remove(); });
    d.scale = Math.min(1, 360 / r.width, 240 / r.height); d.dx = d.gx * d.scale; d.dy = d.gy * d.scale;
    c.style.cssText = 'width:' + r.width + 'px;height:' + r.height + 'px'; document.body.appendChild(c);
    if (d.grid.cols < 12) { d.line = document.createElement('div'); d.line.className = 'dline'; d.line.hidden = true; g.appendChild(d.line); }
    d.blk.classList.add(d.line ? 'away' : 'drag'); document.body.classList.add('is-moving');
    follow();
  }
  /** Every frame while a block is held: the copy under the pointer, the page scrolling near an edge, the place. */
  function follow() {
    var d = DG; if (!d || !d.on) return;
    d.raf = requestAnimationFrame(follow);
    d.copy.style.transform = 'translate(' + (d.x - d.dx) + 'px,' + (d.y - d.dy) + 'px) scale(' + d.scale + ')';
    var top = Math.max(0, $('.bar').getBoundingClientRect().bottom) + 50, low = window.innerHeight - 60;
    var by = d.y < top ? d.y - top : d.y > low ? d.y - low : 0; if (by) window.scrollBy(0, Math.max(-18, Math.min(18, by / 3)));
    if (d.line) return line(d);
    var G = $('#grid').getBoundingClientRect(), x = Math.round((d.x - d.gx - G.left) / (d.grid.col + d.grid.gap)), y = Math.round((d.y - d.gy - G.top) / L.ROW);
    if (d.at === x + ',' + y) return;
    d.at = x + ',' + y; var to = L.move(d.list, d.k, { x: x, y: y }); if (d.to && same(to, d.to)) return;
    d.to = to; preview(planned(d.list, to), '');
  }
  function same(a: any[], b: any[]) { return a.every(function (s, k) { return s.x === b[k].x && s.y === b[k].y; }); }
  /** Reflowed for a narrow window: above the block under the pointer, or below it. */
  function line(d: any) {
    var G = $('#grid').getBoundingClientRect(), y = d.y - G.top, on = shown(), all = cards().map(function (el) { return { el: el, k: on.indexOf(S.blocks[+el.dataset.i]), t: el.offsetTop, h: el.offsetHeight, l: el.offsetLeft, w: el.offsetWidth }; });
    var row = all.filter(function (o) { return y < o.t + o.h + 6; }), o = row.filter(function (p) { return p.t === row[0].t && d.x - G.left < p.l + p.w + 6; })[0] || row[0] || all[all.length - 1], after = y > o.t + o.h / 2;
    d.to = o.k === d.k ? null : L.beside(d.list, d.k, o.k, after); d.line.hidden = !d.to || same(d.to, d.list);
    Object.assign(d.line.style, { left: o.l + 'px', width: o.w + 'px', height: '4px', top: (after ? o.t + o.h + 4 : o.t - 8) + 'px' });
  }
  function land(ok: boolean) {
    var d = DG; DG = null; clearTimeout(d.timer); if (!d.on) return;
    var was = places(), c = d.copy.getBoundingClientRect(); was[d.b.id] = c;      // it glides from where the copy was let go
    cancelAnimationFrame(d.raf); d.copy.remove(); if (d.line) d.line.remove(); d.blk.classList.remove('drag', 'away'); document.body.classList.remove('is-moving'); PLAN = null;
    if (ok && d.to && !same(d.to, d.list)) { keep(planned(d.list, d.to), d.b); markDirty(); draw(); say(place(d.b)); } else applyLayout();
    glide(was);
  }
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && DG) land(false); });
  $('#dashName').addEventListener('input', function (this: any) { S.name = this.value; markDirty('name'); });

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
      var h = Math.round(b.h * 0.7), put = L.placed(b) ? b.x + 1 + '/span ' + b.w + ';grid-row:' + (b.y + 1) + '/span ' + L.tall(b.h) : 'span ' + b.w;
      return '<div class="mb" style="grid-column:' + put + ';height:' + h + 'px">' + C.renderBlock(b, b.w * 1000 / 12 - 24, h - 12, skinOf(t.theme)) + '</div>';
    }).join('');
    el.innerHTML = '<div class="mini"' + (t.blocks.every(L.placed) ? ' style="grid-auto-rows:2.8px;row-gap:0"' : '') + '>' + html + '</div>';
    el.firstChild.style.transform = 'scale(' + (el.clientWidth / 1000).toFixed(4) + ')';
  }
  var io = 'IntersectionObserver' in window ? new IntersectionObserver(function (es) {
    es.forEach(function (e) { if (e.isIntersecting) { tplPreview(e.target); io!.unobserve(e.target); } });
  }, { rootMargin: '200px' }) : null;
  var GALLERY = '';      // the public templates, only on usedixi.com (list → templatesUrl)
  function showTab(tab: any) {
    [].forEach.call(document.querySelectorAll('#dlgAdd .tab'), function (b: any) { b.classList.toggle('on', b.dataset.tab === tab); });
    $('#addList').hidden = tab !== 'charts'; $('#tplList').hidden = tab !== 'templates'; $('#mineList').hidden = tab !== 'mine';
    $('#addSearch').value = ''; filterAdd();
    $('#addCharts').hidden = tab !== 'charts'; $('#addGallery').hidden = tab !== 'templates' || !GALLERY; $('#addGallery a').href = GALLERY;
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
    load({ name: t.label, theme: t.theme, blocks: t.blocks.map(function (x: any) {
      return { id: newId(), chart: x.chart, title: x.title || '', w: x.w, h: x.h, x: x.x, y: x.y, style: x.style, meta: Object.assign({}, x.meta || {}) };
    }) });
    markDirty();
    toast('Dashboard created from "' + t.label + '". Rename it, adjust the charts and save a version.');
  });
  $('#addList').addEventListener('click', function (e: any) {
    var b = e.target.closest('[data-add]'); if (!b) return;
    var t = C.byId[b.dataset.add];
    var blk: Dict = { id: newId(), chart: t.id, title: '', w: t.size.w, h: t.size.h, meta: {} };
    if (S.pages.length) blk.page = t.id === 'filter' || t.id === 'header' ? 0 : S.page;
    // After the selected block, or at the end. A filter goes next to the others, under the header: that is where people look for it.
    var on = shown(), last = function (id: string) { return on.filter(function (b: any) { return b.chart === id; }).pop(); };
    if (HOOK.added) HOOK.added(blk);
    if (t.id === 'filter') insert(blk, last('filter') || last('header'), true); else insert(blk, on.filter(function (b: any) { return b.id === S.sel; })[0]);
    S.openMeta = t.id === 'note' || (t.id === 'filter' && FL) || (t.id === 'detail' && DT) || (blk.view && blk.view.q) ? blk.id : '';
    $('#dlgAdd').close(); markDirty(); redraw(); pick(blk, true); say(place(blk));
    var el = card(blk.id); el.scrollIntoView({ behavior: calm() ? 'auto' : 'smooth', block: 'center' }); el.classList.add('new'); setTimeout(function () { el.classList.remove('new'); }, 1200);
  });
  var typeFor = -1;
  function openTypes(i: number) {
    typeFor = i;
    $('#typeList').innerHTML = typeCards('data-to');
    $('#dlgType').showModal(); previews($('#typeList'));
  }
  $('#typeList').addEventListener('click', function (e: any) {
    var b = e.target.closest('[data-to]'); if (!b || typeFor < 0) return;
    var was = S.blocks[typeFor], to = b.dataset.to;
    // A chart and a table of rows have nothing in common but their place and title.
    if (to !== was.chart && was.chart === 'detail') { delete was.detail; delete was.view; }
    if (to !== was.chart && to === 'detail') { delete was.style; delete was.view; }
    was.chart = to; if (to !== 'filter') delete was.filter; if (HOOK.added) HOOK.added(S.blocks[typeFor]); reseat();
    $('#dlgType').close(); markDirty(); redraw();
  });

  /* ── view mode ───────────────────────────────────────────────────────── */
  function setView(v: boolean) {
    S.view = v; S.openMeta = ''; if (v) { FM.shut(true); TH.shut(true); }
    document.body.className = v ? 'view' : 'edit';
    $('#btnMode').textContent = v ? 'Edit' : 'View';
    if (board) { board.setInteractive(v); board.chips($('#xchips')); }
    steps(); drawAll();
  }
  $('#btnUndo').onclick = function () { step(-1); }; $('#btnRedo').onclick = function () { step(1); };
  $('#btnMode').onclick = function () { setView(!S.view); };

  /* ── save / versions ─────────────────────────────────────────────────── */
  function missing() {
    return S.blocks.filter(function (b: any) { return PLAIN.indexOf(b.chart) < 0 && !(b.meta && b.meta.metric); }).length;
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
  /** A saved version is usually on its way to a report: charts from Explore become a draft here, the others are for an AI. */
  function afterSave(n: number) {
    return S.blocks.some(function (b: any) { return b.view && b.view.model; }) ? { label: 'Make report draft', act: function () { openDraft(n); } } : { label: 'Build with AI', act: function () { openAi(n); } };
  }
  $('#saveOk').onclick = function () {
    var note = $('#saveNote').value.trim();
    if (!note) { $('#saveNote').focus(); return toast('Enter a change note.', true); }
    var b = this; b.disabled = true;
    var was = draftKey();
    api('save', { id: S.id, name: S.name, note: note, spec: spec() }).then(function (j: any) {
      try { localStorage.removeItem(was); } catch (e) { /* ignore */ }
      S.id = j.id; S.n = j.n; S.current = j.current; S.dirty = false; S.code = j.code || S.code;
      S.versions = (S.versions || []).concat({ n: j.n, status: 'draft' });
      clearDraft();
      history.replaceState(null, '', '?id=' + encodeURIComponent(S.id));
      $('#dlgSave').close(); status(); toast('Saved version ' + j.n + '.', false, false, afterSave(j.n));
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
  /** After a change to a version: the list, when it is on the screen. */
  function redrawVersions() { if ($('#dlgVersions').open) openVersions(); }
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
    return api('status', { id: S.id, n: n, status: status, report: report }).then(redrawVersions);
  }
  $('#aiCopy').onclick = function () {
    var t = $('#aiPrompt').value;
    (navigator.clipboard ? navigator.clipboard.writeText(t) : Promise.reject()).then(function () { toast('Prompt copied. Paste it into the AI.'); },
      function () { $('#aiPrompt').select(); });
    // Handing the version over is what «sent» means: mark it (only moves draft forward, never undoes «built»).
    var v = (S.versions || []).filter(function (x: any) { return x.n === S.aiN; })[0];
    if (v && v.status === 'draft') setStatus(S.aiN, 'sent').catch(function () { /* the list stays as it was */ });
  };
  $('#aiMd').addEventListener('click', function () { setTimeout(redrawVersions, 800); });
  function openDraft(n: number) {
    S.draftN = n; $('#draftLabel').textContent = vLabel(n); $('#draftOut').innerHTML = ''; $('#draftOk').disabled = false; $('#dlgDraft').showModal();
  }
  $('#draftOk').onclick = function () {
    var btn = this; btn.disabled = true;
    $('#draftOut').innerHTML = 'Counting the rows at the source and building the package…';
    api('draft', { id: S.id, n: S.draftN }).then(function (j: any) {
      $('#draftOut').innerHTML = '<b>Draft ready: ' + esc(String(j.report).toUpperCase()) + ' ' + esc(j.version) + '.</b> '
        + j.models.map(function (m: any) { return esc(m.name) + ': ' + Number(m.rows).toLocaleString('en-US') + ' rows embedded'; }).join(' · ')
        + '. The preview is being built with real data. <a href="../r/' + encodeURIComponent(j.preview) + '" target="_blank" rel="noopener">Open the preview</a>, then click Publish in Library › Drafts.'
        + ' <a href="../#ai-draft=' + encodeURIComponent(j.report) + '">Continue with AI</a> to change it first.'
        + (j.warnings && j.warnings.length ? '<br>' + j.warnings.map(esc).join('<br>') : '');
      redrawVersions();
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
    if (b.dataset.mkdraft) return openDraft(+b.dataset.mkdraft);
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
        toast('Imported ' + S.blocks.length + ' charts. ' + (S.license ? licensed(S.license) + '. ' : '') + 'Save a version to keep them.');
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
  /** The Dashboards tab of the library: everything this person saved or may edit. */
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
    if (j.templatesUrl) { GALLERY = j.templatesUrl.replace(/\/$/, ''); if (!$('#tplList').hidden) { $('#addGallery').hidden = false; $('#addGallery a').href = GALLERY; } }
    if (j.templatesUrl) return loadTemplateSite(j.templatesUrl, j.guest);
  }).catch(function () { /* the list opens later anyway */ });
  function loadTemplateSite(url: any, guest: any) {
    Object.assign(HOOK, { url: url, query: QUERY, guest: guest, S: S, charts: C, load: load, draw: function () { reseat(); drawAll(); }, markDirty: markDirty, toast: toast, newId: newId, openAdd: openAdd });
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
  else if (q.get('template') || q.get('new') || q.get('edit') || q.get('share') || q.get('bought')) { newDash(); HOOK.ready.then(function () { if (!HOOK.url) openAdd('templates'); }); }   // the template site opens it
  else {
    newDash();
    try {
      var d0 = JSON.parse(localStorage.getItem('dixi-builder-draft:new') || 'null');
      if (d0 && d0.spec && (d0.spec.blocks || []).length && confirm('Restore the unsaved dashboard from ' + when(d0.at) + '?')) { load(d0.spec); S.dirty = true; status(); return; }
    } catch (e) { /* ignore */ }
    // The builder starts on its library: what this person saved, or the templates while there is nothing of theirs yet.
    LISTED.then(function (j: any) { return j.dashboards.length ? 'mine' : 'templates'; }, function () { return 'templates'; })
      .then(function (tab: string) { if (!S.blocks.length && !document.querySelector('dialog[open]')) openAdd(tab); });
  }
})();
