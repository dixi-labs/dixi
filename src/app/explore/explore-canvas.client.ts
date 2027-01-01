// explore-canvas.client.ts — Explore: the hub (Explore · Analyses · Tables · Models) and the drag-and-drop canvas on models.
// Server: models.js (queries through app/query/sql.js). Drawing: app/viz/viz.js. Formulas, date levels, table
// calculations: app/query/engine.js. Design: the Explore design notes «v4» §9; the clickable prototype is
// the Explore prototype design notes. Served as _models/canvas.js; the cockpit calls DIXI_HUB.render(el).
// UI text is English; other languages come from the i18n layer.
(function () {
  'use strict';
  var CO = window.DixiCohort, FC = window.DixiForecast, Q = window.DixiQuery, V = window.DixiViz, W = window.DixiView, L = window.DixiLook;
  function esc(v: any) { return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c as '&']; }); }
  function getJson(r: any) { return r.json().then(function (j: any) { if (!r.ok) throw new Error(j.error || ('HTTP ' + r.status)); return j; }); }
  function post(p: string, b: any, signal?: any) { return fetch(p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b), signal: signal }).then(getJson); }
  function get(p: string) { return fetch(p).then(getJson); }
  function $(s: string, r?: any) { return (r || document).querySelector(s); }
  function $$(s: string, r: any) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); }
  function clone(o: any) { return JSON.parse(JSON.stringify(o)); }

  /* ═════════════ the hub ═════════════ */
  var HUB: Dict = { el: null, tab: '', info: null };
  function linkV2() {
    var m = /#explore=([^&]+)/.exec(location.hash); if (!m) return null;
    try { var o = JSON.parse(decodeURIComponent(escape(atob(m[1])))); return o; } catch (e) { return null; }
  }
  function linkAnalysis() { var m = /#analysis=(a[a-f0-9]{10})/.exec(location.hash); return m && m[1]; }
  // ── full screen («focus»): Explore is a workspace, not a page. The side menu becomes a drawer behind ☰ (the same
  // drawer phones use), the page title goes, and the 1,320 px page width no longer applies. On by default; the choice
  // is kept per browser. Leaving the Explore section (any menu item) gives the page back as it was.
  var FOCUS_KEY = 'dixi-explore-focus';
  function focusOn() { try { return localStorage.getItem(FOCUS_KEY) !== '0'; } catch (e) { return true; } }
  function applyFocus(el: any) {
    var sec = el && el.closest && el.closest('section.view');
    if (sec) {
      if (!sec.classList.contains('xc-sec')) sec.classList.add('xc-sec');   // only when missing: the observer below watches this attribute
      if (!sec._xcObs && window.MutationObserver) {
        sec._xcObs = new MutationObserver(function () { if (!sec.classList.contains('on')) document.body.classList.remove('xc-focus'); else applyFocus(el); });
        sec._xcObs.observe(sec, { attributes: true, attributeFilter: ['class'] });
      }
    }
    var on = focusOn() && (!sec || sec.classList.contains('on'));
    document.body.classList.toggle('xc-focus', on);
    var b = el && el.querySelector && el.querySelector('[data-hubfocus]');
    if (b) { b.textContent = on ? '⤡ Show menu' : '⤢ Full screen'; b.title = on ? 'Show the side menu and the page header' : 'Hide the side menu and the page header'; }
    if (C.res && C.el && C.el.isConnected) setTimeout(drawCanvas, 220);   // the canvas got wider or narrower
  }
  function hubRender(el: any) {
    HUB.el = el; css(); applyFocus(el);
    // Ask the server every time the page opens: a list kept from an earlier visit says «no model yet» after one is made.
    if (!el.querySelector('.xc-hubtabs')) el.innerHTML = '<p class="note">Loading…</p>';
    Promise.all([get('_models/list').catch(function () { return { models: [], canCreate: false }; }), get('_explore/sources').catch(function () { return { sources: [] }; }), get('_analyses/list').catch(function () { return { analyses: [] }; })]).then(function (r) {
      var first = !HUB.info, saved = linkAnalysis();
      HUB.info = { guest: !!r[0].guest, models: r[0].models || [], canCreate: !!r[0].canCreate, manage: (r[0].models || []).some(function (m: any) { return m.canManage; }) || !!r[0].canCreate, tables: (r[1].sources || []).length > 0, analyses: (r[2].analyses || []).length > 0 };
      var l = linkV2();
      if (HUB.info.guest) HUB.tab = 'canvas';   // a guest of the live demo has Explore only
      else if (saved) HUB.tab = 'canvas';
      else if (first || l) HUB.tab = (l && l.v === 2) ? 'canvas' : l ? 'tables' : HUB.info.models.length ? 'canvas' : HUB.info.tables ? 'tables' : 'models';
      if (l && l.v === 2) C.pendingLink = l;
      if (saved && !(C.an && C.an.id === saved)) C.pendingAn = saved;
      hubDraw();
    });
  }
  function hubDraw() {
    var I = HUB.info, el = HUB.el;
    var tabs = [['canvas', 'Explore', I.models.length || I.canCreate || I.guest], ['analyses', 'Analyses', I.models.length || I.canCreate || I.analyses], ['tables', 'Tables', I.tables], ['models', 'Models', (I.manage || I.models.length) && !I.guest]];   // a guest of the live demo: Explore only
    var bar = '<div class="xc-hubtabs" role="tablist">' + tabs.filter(function (t) { return t[2]; }).map(function (t) {
      return '<button role="tab" aria-selected="' + (HUB.tab === t[0]) + '" data-hub="' + t[0] + '">' + t[1] + '</button>'; }).join('')
      + '<span class="note" style="margin-left:10px">' + { canvas: 'Build views by dragging fields from a model', analyses: 'Open and share saved analyses', tables: 'Browse the tables of connections you have access to', models: 'Define and share data models' }[HUB.tab as 'canvas'] + '</span>'
      + '<span style="flex:1"></span><button class="xc-hubfocus" data-hubfocus="1"></button></div>';
    if (!el.querySelector('.xc-hubtabs')) { el.innerHTML = bar + '<div id="xcHubBody"></div>'; if (!el._hubWired) el._hubWired = 1, el.addEventListener('click', function (e: any) { var f = e.target.closest('[data-hubfocus]'); if (f) { try { localStorage.setItem(FOCUS_KEY, focusOn() ? '0' : '1'); } catch (x) { /* private mode */ } return applyFocus(el); }
      var b = e.target.closest('[data-hub]'); if (b) { HUB.tab = b.getAttribute('data-hub'); hubDraw(); } }); }
    else el.querySelector('.xc-hubtabs').outerHTML = bar;
    applyFocus(el);
    var body = $('#xcHubBody', el);
    body.innerHTML = '<div id="xcTab-' + HUB.tab + '"></div>';
    var t = body.firstChild;
    if (HUB.tab === 'tables' && window.DIXI_EXPLORE) window.DIXI_EXPLORE.render(t);
    if (HUB.tab === 'models' && window.DIXI_MODELS) window.DIXI_MODELS.render(t, { modal: modal, open: function (id: any) { HUB.tab = 'canvas'; C.modelId = id; C.model = null; hubDraw(); } });
    if (HUB.tab === 'analyses') window.DIXI_ANALYSES.list(t, U(), function (id: any) { HUB.tab = 'canvas'; if (id) { if (!(C.an && C.an.id === id)) C.pendingAn = id; } else { C.fresh = true; C.an = null; C.model = null; } hubDraw(); });
    if (HUB.tab === 'canvas') { C.models = null; canvasRender(t); }   // fresh list: a model made or shared since must show
  }

  /* ═════════════ the canvas ═════════════ */
  var C: Dict = { models: null, modelId: '', model: null, F: {}, S: null, views: [], cur: 0, undo: [], redo: [], sel: {}, res: null, busy: false, err: '', seq: 0, ctrl: null, timer: 0, el: null, pendingLink: null, MK: [] };
  var SHELVES = W.SHELVES;
  var ICON: Record<string, string> = { date: '📅', number: '#', string: 'Abc', boolean: 'T|F' };
  var pid = 0;
  // What a view means (state → spec → groups → view model) lives in viz/view.js, shared with dashboards and reports.
  function blank() { return W.blank(); }
  function norm(S: any) { return W.norm(S); }
  function isM(p: any) { return W.isM(C.F, p); }
  function mk(f: any, extra?: any) { var F = C.F[f], p: Dict = { id: 'p' + Date.now().toString(36) + (++pid), f: f }; if (F && F.role === 'm' && F.col) p.agg = F.agg || 'sum'; if (F && F.type === 'date' && F.role === 'd') p.level = 'month'; return Object.assign(p, extra || {}); }
  function cloneP(p: any) { var o = clone(p); o.id = 'p' + Date.now().toString(36) + (++pid); return o; }
  function viewPills() { return W.pills(C.S); }
  function findPill(id: any) { for (var i = 0; i < SHELVES.length; i++) { var a = C.S.sh[SHELVES[i]]; for (var j = 0; j < a.length; j++) if (a[j].id === id) return [a[j], SHELVES[i]]; } return [null, null]; }
  function removePill(id: any) { SHELVES.forEach(function (s: any) { C.S.sh[s] = C.S.sh[s].filter(function (x: any) { return x.id !== id; }); }); }
  function pname(p: any) { return W.pname(C.F, p); }
  // On screen: names and values of the data are marked, so that the language layer leaves them as they are (viz/viz.js, own).
  var own = V.own, part = V.part;
  function said(p: any) { return W.said(C.F, p); }
  function viewName(n: any) { return /^(View( \d+)?|New view|Shared view)$/.test(n) ? part(n) : own(n); }        // the names Dixi gives itself
  function vizPill(p: any) { return W.vizPill(C.F, p); }
  function buildFields() { C.F = W.fields(C.model, C.S); if (C.look && C.look.id === C.modelId) L.apply(C.F, C.look.of); }
  function resolver(except: any) { return W.resolver(C.F, except); }
  function measDef(p: any) { return W.measDef(C.F, p); }
  function dimDef(p: any) { return W.dimDef(C.F, p); }
  function filterDefs(skipId?: any) { return W.filterDefs(C.F, C.S, skipId); }

  /* ── running ─────────────────────────────────────────────────────────────────────────────────── */
  function schedule() { clearTimeout(C.timer); C.timer = setTimeout(run, 220); }
  function vm(groups: any) {
    var cv = $('#xcCanvas', C.el);
    return W.vm(C.F, C.S, groups, Math.max(320, (cv ? cv.clientWidth : 800) - 26), Math.max(240, (cv ? cv.clientHeight : 420) - 24 - (histField() || (C.res && C.res.note) ? 24 : 0)), { shapes: shapes(), kpi: C.res && C.res.kpi, note: C.res && C.res.note });
  }
  /** The areas of a filled map: loaded once per map; until then, or when there are none, a sentence in place of the chart. */
  function shapes() {
    if (C.S.mark !== 'areas') return undefined;
    var id = C.S.map, m = (C.maps || []).filter(function (x: any) { return x.id === id; })[0], key = m && m.id + ':' + m.updated;
    if (!C.maps) return { error: 'Loading the map…' };
    if (!C.maps.length) return { error: 'There are no maps yet. An admin adds one under Settings → Maps.' };
    if (!m) return { error: id ? 'The map of this view was deleted. Select another one under Marks.' : 'Select a map under Marks.' };
    if (!C.shapes[key]) { C.shapes[key] = { error: 'Loading the map…' }; get('_maps/get?id=' + id).then(function (j: any) { C.shapes[key] = j; }, function (e: any) { C.shapes[key] = { error: e.message }; setTimeout(function () { delete C.shapes[key]; }, 5000); }).then(function () { if (C.res && C.S.mark === 'areas') drawCanvas(); }); }
    return C.shapes[key];
  }
  /** The map a new filled map starts with: the one used last in this browser, else the first. */
  function firstMap() {
    var last = ''; try { last = localStorage.getItem('dixi-explore:map') || ''; } catch (e) { /* ignore */ }
    return ((C.maps || []).filter(function (m: any) { return m.id === last; })[0] || (C.maps || [])[0] || {}).id;
  }
  /** quick: only the value of a parameter changed. When the answer at hand serves it, nothing is asked. */
  function run(quick?: boolean) {
    if (C.ctrl) C.ctrl.abort();
    var P: any;
    try { P = W.plans(C.F, C.S); } catch (e) { C.err = e.message; C.busy = false; return drawCanvas(); }
    if (!P) { C.res = null; C.err = ''; C.busy = false; return drawCanvas(); }
    var one = PM.split(C.F, P.plan.spec), two = P.plan2 && PM.split(C.F, P.plan2.spec), key = JSON.stringify([C.modelId, one.ask, two && two.ask]), have = quick && C.kept && C.kept.key === key ? C.kept.r : null;
    if (quick && !have) return schedule();
    var my = ++C.seq; C.ctrl = window.AbortController ? new AbortController() : null;
    if (have) return took1(have);
    C.busy = true; drawStatus();

    Promise.all([post('_models/query', { id: C.modelId, spec: one.ask }, C.ctrl && C.ctrl.signal), P.plan2 ? post('_models/query', { id: C.modelId, spec: two!.ask }, C.ctrl && C.ctrl.signal) : null]).then(function (r) {
      if (my !== C.seq) return;
      r[0].rows.look = r[0].look; C.look = { id: C.modelId, of: r[0].look }; C.kept = { key: key, r: r };
      took1(r);
    }).catch(function (e: any) {
      if (e && e.name === 'AbortError') return;
      if (my !== C.seq) return;
      C.err = String((e && e.message) || e); C.busy = false; C.res = null; drawCanvas();
    });
    function took1(r: any) {
      var j = r[0], rows = one.finish(j.rows), a = W.answer(C.F, C.S, P, rows, r[1] && two!.finish(r[1].rows));
      C.res = { groups: a.groups, grand: a.grand, kpi: P.kpi, note: j.note, sql: j.sql, ms: j.ms, cached: j.cached, truncated: j.truncated, plan: P.plan, rows: rows };
      C.err = ''; C.busy = false; drawCanvas();
      if (C.after) { var then = C.after; C.after = null; then(); }
    }
  }

  /* ── state, history, persistence ────────────────────────────────────────────────────────────── */
  var PM = window.DixiParams, PARAMS = window.DIXI_PARAMS.make({ C: C, esc: esc, modal: modal, toast: toast, menu: showMenu, commit: commit, taken: nameTaken, again: function () { buildFields(); run(true); }, kept: function (was: any) { C.undo.push(was); C.redo = []; save(); drawShelves(); drawTabs(); } });
  function commit(fn: any) { C.undo.push(JSON.stringify(C.S)); if (C.undo.length > 100) C.undo.shift(); C.redo = []; fn(); afterChange(); }
  function afterChange() { buildFields(); save(); drawAll(); schedule(); mtabs(); }
  // ── phones (≤ 760 px): one panel at a time — Chart · Fields · Filters (and marks) · Show Me ─────────────────────────
  // Dragging between panels is impossible when only one shows, so on a phone a tap on a field opens its menu (Add to
  // view / Columns / Rows / Filters), a tap on an Analytics line adds it, and a chart type in Show Me goes back to Chart.
  var MPANELS = [['work', 'Chart'], ['left', 'Fields'], ['cards', 'Filters'], ['right', 'Show Me']];
  var PHONE: any = window.matchMedia ? window.matchMedia('(max-width:760px)') : { matches: false };
  function phone() { return !!PHONE.matches; }
  // A finger cannot double-click, right-click or hold Ctrl: a tap on a field opens its menu, on a tablet as on a phone.
  var TOUCH: any = window.matchMedia ? window.matchMedia('(hover:none) and (pointer:coarse)') : { matches: false }, finger = false;
  function byTouch() { return phone() || !!TOUCH.matches; }
  function mtabs() {
    var root = C.el && $('#xcRoot', C.el); if (!root) return;
    root.setAttribute('data-mp', C.mp || 'work');
    var n = C.S ? SHELVES.reduce(function (a: any, k: any) { return a + C.S.sh[k].length; }, 0) : 0;
    $$('#xcMTabs [data-mp]', C.el).forEach(function (b) {
      var k = b.getAttribute('data-mp'); b.setAttribute('aria-selected', String(k === (C.mp || 'work')));
      b.textContent = MPANELS.filter(function (x) { return x[0] === k; })[0][1] + (k === 'work' && n ? ' · ' + n : '');
    });
  }
  function setMP(k: any) { C.mp = k; mtabs(); if (k === 'work' && C.res) drawCanvas(); }
  if (PHONE.addEventListener) PHONE.addEventListener('change', function () { if (C.el && C.el.isConnected && C.res) setTimeout(drawCanvas, 50); });
  // ── saved analyses: C.an = the one that is open ({ id, name, rev, canEdit… }), C.an.base = its views as saved. Work that is not
  // saved yet stays in this browser, per analysis, like the views of a model that were never saved. ─────────────────────────
  function U() { return { build: !!(HUB.info && (HUB.info.models.length || HUB.info.canCreate)), esc: esc, get: get, post: post, modal: modal, menu: showMenu, toast: toast }; }
  function storeKey() { return C.an ? 'dixi-analysis:' + C.an.id : 'dixi-explore:' + C.modelId; }
  function viewsOut() { C.views[C.cur].S = C.S; return C.views.map(function (v: any) { return { name: v.name, S: norm(v.S) }; }); }
  function dirty() { return !!C.an && JSON.stringify(viewsOut()) !== C.an.base; }
  function drawAn() {
    var el = C.el && $('#xcAn', C.el); if (!el) return;
    var d = dirty(), b = $('[data-act=save]', C.el);
    el.innerHTML = C.an ? '<b class="notranslate" title="' + esc(C.an.name) + '">' + esc(C.an.name) + '</b>' + (d ? '<span class="xc-dot" role="img" aria-label="Unsaved changes" title="Unsaved changes"></span>' : '') + '<span class="xc-sep"></span>' : '';
    if (b) { b.classList.toggle('on', d); b.textContent = C.an && !C.an.canEdit ? 'Save a copy' : 'Save'; }
  }
  function took(a: any, keep?: boolean) {
    C.an = { id: a.id, name: a.name, rev: a.rev, canEdit: a.canEdit, canManage: a.canManage, owner: a.owner, removed: a.removed || 0 };
    if (!keep) C.an.base = JSON.stringify(viewsOut());
    var of = C.el && $('#xcOffer', C.el); if (of && of.innerHTML) { of.innerHTML = ''; try { localStorage.setItem('dixi-explore:offered', '1'); } catch (e) { /* blocked */ } }
  }
  function send(b: any) { return post('_analyses/save', Object.assign({ views: viewsOut(), cur: C.cur }, b)); }
  function saveAs(title: string, value: any) {
    window.DIXI_ANALYSES.name(U(), title, V.shown(value), 'Save', function (n: any) {
      return send({ name: n, model: C.modelId }).then(function (j: any) {
        try { localStorage.removeItem(storeKey()); } catch (e) { /* blocked */ }          // these views now live in the analysis
        took(j.analysis); save(); drawAll(); toast('Analysis saved.');
      });
    });
  }
  function saveAnalysis() {
    if (HUB.info && HUB.info.guest) return toast('Live demo: saving is available in your own installation of Dixi. Your views remain in this browser.');
    if (!C.an) return saveAs('Save analysis', viewTitle());
    if (!C.an.canEdit) return saveAs('Save a copy', own(C.an.name) + ' (copy)');
    if (C.saving) return; C.saving = true;
    fetch('_analyses/save', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: C.an.id, rev: C.an.rev, views: viewsOut(), cur: C.cur }) }).then(function (r) { return r.json().then(function (j: any) { return [r.ok, j]; }); }).then(function (r) {
      C.saving = false; var j = r[1];
      if (r[0]) { took(j.analysis); save(); drawAn(); return toast('Analysis saved.'); }
      if (!j.conflict) return modal('Not saved', '<p>' + esc(j.error) + '</p>', [{ label: 'Close' }, { label: 'Save a copy', pri: 1, act: function () { saveAs('Save a copy', own(C.an.name) + ' (copy)'); } }]);
      modal('Not saved', '<p>' + esc(j.error) + '</p><p class="note"><span>' + window.DIXI_ANALYSES.when('Saved', j.at) + '</span>, ' + new Date(j.at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) + '</p>', [{ label: 'Close' },
        { label: 'Discard mine, open theirs', act: function () { dropDraft(); openAnalysis(C.an.id); } }, { label: 'Save mine as a copy', pri: 1, act: function () { saveAs('Save a copy', own(C.an.name) + ' (copy)'); } }]);
    }).catch(function (e: any) { C.saving = false; toast(e.message); });
  }
  function dropDraft() { try { localStorage.removeItem(storeKey()); } catch (e) { /* blocked */ } }
  function openAnalysis(id: any) { C.pendingAn = id; canvasRender(C.el); }
  function closeAnalysis() { C.an = null; C.model = null; C.res = null; canvasRender(C.el); }
  function analysisMenu(b: any) {
    var r = b.getBoundingClientRect(), A = C.an, D = window.DIXI_ANALYSES, it: any[] = [];
    var renamed = function (v: any) { return post('_analyses/rename', { id: A.id, name: v }).then(function (j: any) { A.name = j.analysis.name; drawAn(); }); };
    if (A) it.push({ label: 'Save a copy…', act: function () { saveAs('Save a copy', own(A.name) + ' (copy)'); } });
    if (A && A.canEdit) it.push({ label: 'Rename…', act: function () { D.name(U(), 'Rename analysis', A.name, 'Rename', renamed); } }, { label: 'Versions…', act: function () { D.versions(U(), A, function () { dropDraft(); openAnalysis(A.id); }); } });
    if (A && A.canManage) it.push({ label: 'Share…', act: function () { D.share(U(), A); } });
    if (A) it.push({ sep: 1 }, dirty() ? { label: 'Discard changes', act: function () { if (confirm('Discard the changes since the last save?')) { dropDraft(); openAnalysis(A.id); } } } : { label: 'Discard changes', dis: true }, { label: 'Close analysis', act: closeAnalysis });
    it.push({ label: 'All analyses', act: function () { HUB.tab = 'analyses'; hubDraw(); } });
    showMenu(r.left, r.bottom + 4, it);
  }
  /** Views made before analyses could be saved: offered once per browser. */
  function offer() {
    var el = $('#xcOffer', C.el), KEY = 'dixi-explore:offered', done = function () { try { localStorage.setItem(KEY, '1'); } catch (e) { /* blocked */ } el.innerHTML = ''; }, n, was: string | null = '1';
    if (!el || C.an || (HUB.info && HUB.info.guest)) return;
    try { was = localStorage.getItem(KEY); } catch (e) { return; }
    n = C.hadSaved ? C.views.filter(function (v: any) { return v.S && SHELVES.some(function (s: any) { return s !== 'filters' && v.S.sh[s].length; }); }).length : 0;
    if (was || !n) return was ? undefined : done();
    el.innerHTML = '<div class="xc-offer"><span>' + (n === 1 ? 'Save your view as an analysis? It then opens on any device and can be shared.' : 'Save your ' + n + ' views as an analysis? They then open on any device and can be shared.') + '</span><button class="btn sm primary" data-of="1">Save</button><button class="btn sm" data-of="0">Not now</button></div>';
    el.onclick = function (e: any) { var b = e.target.closest('[data-of]'); if (!b) return; done(); if (b.getAttribute('data-of') === '1') saveAnalysis(); };
  }
  function save() {
    C.views[C.cur].S = C.S;
    try { localStorage.setItem(storeKey(), JSON.stringify({ views: C.views, cur: C.cur, rev: C.an ? C.an.rev : undefined })); } catch (e) { /* full or blocked */ }
    if (C.an) { try { history.replaceState(null, '', location.pathname + location.search + '#analysis=' + C.an.id); } catch (e) { /* ignore */ } return; }
    try { history.replaceState(null, '', location.pathname + location.search + '#explore=' + btoa(unescape(encodeURIComponent(JSON.stringify({ v: 2, m: C.modelId, s: C.S }))))); } catch (e) { /* too long */ }
  }
  function startState() {
    var S = blank();
    if (C.model.dateFilter) { var F = C.F['c:' + C.model.dateFilter]; if (F) S.sh.filters.push({ id: 'p0' + (++pid), f: F.key, rel: 'l12' }); }
    return S;
  }

  /* ── rendering the canvas ───────────────────────────────────────────────────────────────────── */
  function canvasRender(el: any) {
    C.el = el;
    if (!C.models) { el.innerHTML = '<p class="note">Loading models…</p>'; C.shapes = C.shapes || {};
      get('_maps/list').then(function (j: any) { C.maps = j.maps || []; }, function () { C.maps = []; }).then(function () { if (C.S && $('#xcRoot', C.el)) { drawShelves(); drawRight(); if (C.S.mark === 'areas' && C.res) drawCanvas(); } });
      get('_models/list').then(function (j: any) { C.models = j.models || []; C.canCreate = j.canCreate; canvasRender(el); }).catch(function (e: any) { el.innerHTML = '<p class="note">' + esc(e.message) + '</p>'; }); return; }
    if (C.pendingAn) {
      var id = C.pendingAn; C.pendingAn = null; el.innerHTML = '<p class="note">Loading the analysis…</p>';
      var stop = function (t: any) { C.an = null; el.innerHTML = '<div class="xc-emptyhub"><b>' + esc(t[0]) + '</b><p class="note">' + esc(t[1]) + '</p></div>'; };
      return get('_analyses/get?id=' + id).then(function (j: any) {
        var a = j.analysis;
        if (!a.open) return stop([own(a.name), a.modelGone ? 'The model of this analysis was deleted. It opens again when the model is restored.' : 'You have no access to the model of this analysis. Ask its owner: ' + own(a.modelOwner)]);
        C.modelId = a.model; C.model = null; C.opening = a; canvasRender(el);
      }).catch(function (e: any) { stop([e.message, 'Ask the person who sent you the link to share it with you.']); });
    }
    if (!C.models.length && HUB.info && HUB.info.guest) { var cfg = window.DIXI_CFG || {}; el.innerHTML = '<div class="xc-emptyhub"><b>Explore data by dragging fields</b><p class="note">No sample model is available in this demo. In your own installation of Dixi, define a table as a model, then build charts, tables, filters and drill-downs, ask questions in plain language and explain changes.</p>' + (cfg.tryUrl ? '<p><a class="btn primary" href="' + esc(cfg.tryUrl) + '">Get a free admin copy</a></p>' : '') + '</div>'; return; }
    if (!C.models.length) { el.innerHTML = '<div class="xc-emptyhub"><b>No models available.</b><p class="note">' + (C.canCreate ? 'Open <b>Models</b>, then <b>New model</b> (choose a table) or <b>New from SQL</b> (write a SELECT).' : 'Request access from a model owner.') + '</p></div>'; return; }
    var link = C.pendingLink; C.pendingLink = null; if (link) C.an = null;
    if (link && link.m) C.modelId = link.m;
    if (!C.modelId || !C.models.some(function (m: any) { return m.id === C.modelId; })) {
      var last = ''; try { last = localStorage.getItem('dixi-explore:last') || ''; } catch (e) { /* ignore */ }
      C.modelId = C.models.some(function (m: any) { return m.id === last; }) ? last : C.models[0].id;
    }
    if (!C.model || C.model.id !== C.modelId) {
      el.innerHTML = '<p class="note">Loading the model…</p>';
      return get('_models/get?id=' + encodeURIComponent(C.modelId)).then(function (j: any) {
        C.model = j.model; C.S = null; buildFields();
        try { localStorage.setItem('dixi-explore:last', C.modelId); } catch (e) { /* ignore */ }
        var opened = C.opening, saved: any = null, tidy = function (vs: any) { return vs.map(function (v: any) { return { name: String(v.name || 'View'), S: norm(v.S) }; }); }; C.opening = null;
        if (opened) took(opened, true); else if (C.an) C.an = null;
        try { saved = JSON.parse(localStorage.getItem(storeKey()) || 'null'); } catch (e) { /* ignore */ }
        if (C.fresh) { saved = { views: ((saved && saved.views) || []).concat([{ name: 'New view', S: null }]) }; saved.cur = saved.views.length - 1; C.fresh = false; }
        C.hadSaved = !!(saved && saved.views && saved.views.length);
        // An analysis: the unsaved work of this browser if there is any, else what the server has. Work begun on an older version keeps
        // that version's number, so saving it is told apart from the newer one.
        if (opened) { C.an.base = JSON.stringify(tidy(opened.views)); if (C.hadSaved && JSON.stringify(tidy(saved.views)) !== C.an.base && saved.rev) C.an.rev = saved.rev; else saved = { views: opened.views, cur: opened.cur }; }
        C.views = saved && saved.views && saved.views.length ? saved.views.map(function (v: any) { return { name: String(v.name || 'View'), S: v.S ? norm(v.S) : null }; }) : [{ name: 'View 1', S: null }];
        C.cur = saved && saved.views && saved.views.length ? Math.min(saved.cur || 0, saved.views.length - 1) : 0;
        // A link: the view it carries opens in a tab of its own — unless it is one of this person's own views (a reload).
        if (link && link.s) {
          var ls = JSON.stringify(norm(link.s)), at = C.views.findIndex(function (v: any) { return v.S && JSON.stringify(v.S) === ls; });
          if (at >= 0) C.cur = at; else { C.views.push({ name: 'Shared view', S: norm(link.s) }); C.cur = C.views.length - 1; }
        }
        C.S = C.views[C.cur].S || startState(); C.views[C.cur].S = C.S;
        C.undo = []; C.redo = []; C.sel = {}; C.res = null; buildFields();
        layout(); drawAll(); schedule(); offer(); if (C.an) save();
        if (C.an && C.an.removed) toast(C.an.removed + (C.an.removed === 1 ? ' value outside your scope was' : ' values outside your scope were') + ' removed from this analysis.');
      }).catch(function (e: any) { el.innerHTML = '<p class="note">' + esc(e.message) + '</p>'; });
    }
    layout(); drawAll(); schedule();
  }
  function layout() {
    var el = C.el;
    el.innerHTML = '<div class="xc" id="xcRoot">'
      + '<div class="xc-tb" id="xcTb">'
      + '<select class="sel" id="xcModel" title="Model">' + C.models.map(function (m: any) { return '<option value="' + esc(m.id) + '"' + (m.id === C.modelId ? ' selected' : '') + '>' + esc(own(m.name)) + '</option>'; }).join('') + '</select><span class="xc-sep"></span><span id="xcAn" class="xc-anm"></span>'
      + '<button data-act="undo" title="Undo (Ctrl+Z)">↶</button><button data-act="redo" title="Redo (Ctrl+Y)">↷</button><span class="xc-sep"></span>'
      + '<button data-act="swap" title="Swap rows and columns">⇄ Swap</button><button data-act="sortasc" title="Sort ascending by the measure">↑</button><button data-act="sortdesc" title="Sort descending by the measure">↓</button>'
      + '<button data-act="labels" title="Show mark labels">T Labels</button><button data-act="totals" title="Grand totals (tables)">Σ Totals</button>'
      + '<select class="sel" id="xcFit" title="Fit"><option value="width">Fit width</option><option value="entire">Entire view</option><option value="standard">Standard</option></select>'
      + '<button data-act="clear" title="Clear the view">⌫ Clear</button><span class="xc-sep"></span>'
      + '<button data-act="spec" title="View the specification of this view">{ } Spec</button><button data-act="sql" title="The query sent to the source">SQL</button>'
      + '<span style="flex:1"></span><button data-act="csv" title="Download the data of this view">⤓ CSV</button><button data-act="png" title="Download this view as an image">⤓ PNG</button><button data-act="save" title="Save as an analysis (Ctrl+S)">Save</button><button data-act="anmenu" title="Analysis: copy, rename, versions, share" aria-label="Analysis actions" aria-haspopup="menu">▾</button><button data-act="share" title="Share this analysis, or copy a link to this view">Share</button><button data-act="dash" class="pri" title="Add this view as a block of a dashboard">＋ Add to dashboard</button></div>'
      + '<div id="xcOffer"></div><div class="xc-mtabs" id="xcMTabs" role="tablist">' + MPANELS.map(function (x) { return '<button role="tab" data-mp="' + x[0] + '">' + x[1] + '</button>'; }).join('') + '</div>'
      + '<div class="xc-main"><aside class="xc-left"><input class="xc-search" id="xcSearch" placeholder="Search fields" aria-label="Search fields"><div class="xc-flist" id="xcFields"></div>'
      + '<button class="xc-addcalc" data-act="calc">＝ Create calculated field</button><button class="xc-addcalc" data-act="param" style="margin-top:0" title="A number that readers of this view can move to ask: what if">⇿ Create parameter</button>'
      + '<div class="xc-antitle">Analytics <span class="note">' + (byTouch() ? 'Tap to add' : 'Double-click, or drag onto the chart') + '</span></div><div class="xc-an" data-an="avg">┄ Average line</div><div class="xc-an" data-an="median">┄ Median line</div><div class="xc-an" data-an="const">┄ Target line</div><div class="xc-an" data-an="trend">⟋ Trend line</div><div class="xc-an" data-an="forecast" title="The next periods of a line by date, with the range they can lie in">⤳ Forecast</div><div class="xc-an" data-an="control" title="Individuals chart: mean ± 2.66 × the average difference between neighboring points">┇ Control limits</div></aside>'
      + '<aside class="xc-cards"><div class="xc-card"><h4>Filters</h4><div class="xc-drop" data-drop="filters" id="xcsh-filters"></div></div>'
      + '<div class="xc-card"><h4>Marks</h4><select class="sel xc-mark" id="xcMark"><option value="auto">Automatic</option><option value="bar">Bar</option><option value="line">Line</option><option value="area">Area</option><option value="circle">Circle</option><option value="square">Square (highlight table)</option><option value="text">Text (table)</option><option value="pie">Pie</option><option value="treemap">Treemap</option><option value="box">Box plot</option><option value="map">Map</option><option value="dual">Dual axis</option><option value="funnel">Funnel plot</option><option value="sunburst">Sunburst</option><option value="areas">Filled map</option><option value="waterfall">Waterfall</option><option value="steps">Conversion funnel</option><option value="bullet">Bullet chart</option><option value="gauge">Gauge</option><option value="cohort">Cohort retention</option><option value="gantt">Timeline (Gantt)</option></select><select class="sel xc-mark" id="xcArea" aria-label="Map" title="Map" hidden></select>'
      + ['color', 'size', 'label', 'detail', 'tooltip'].map(function (s) { return '<div class="xc-mrow"><label>' + { color: 'Color', size: 'Size', label: 'Label', detail: 'Detail', tooltip: 'Tooltip' }[s] + '</label><div class="xc-drop" data-drop="' + s + '" id="xcsh-' + s + '"></div></div>'; }).join('') + '</div></aside>'
      + '<section class="xc-work"><div class="xc-ask"><label for="xcAsk">✦ Ask</label><input id="xcAsk" autocomplete="off" placeholder="e.g. revenue by month last 12 months · top 5 stores by revenue · number of stores by region"><button data-act="ask" title="Convert the question into fields on the shelves">Apply</button></div><div class="xc-askout" id="xcAskOut" hidden></div>'
      + '<div class="xc-shelf"><label>Columns</label><div class="xc-drop" data-drop="cols" id="xcsh-cols"></div></div><div class="xc-shelf"><label>Rows</label><div class="xc-drop" data-drop="rows" id="xcsh-rows"></div></div><div id="xcParams" class="dxp-bar xc-params" hidden></div>'
      + '<div class="xc-cv"><div class="xc-chead" id="xcHead"></div><div id="xcCanvas" class="xc-canvas" data-drop="canvas"></div><div id="xcPick" class="xc-pick" role="toolbar" aria-label="Selected marks"></div></div></section>'
      + '<aside class="xc-right" id="xcRight"></aside></div>'
      + '<div class="xc-foot"><div id="xcTabs" class="xc-tabs"></div><div class="xc-status" id="xcStatus"></div></div></div><div id="xcTip" class="xc-tip"></div>';
    wire(el); mtabs();
  }
  function drawAll() { if (!C.S || !$('#xcRoot', C.el)) return; drawFields(); drawShelves(); PARAMS.draw($('#xcParams', C.el)); drawRight(); drawTabs(); drawCanvas(); }

  function drawFields() {
    var q = ($('#xcSearch', C.el) || {}).value || '', ql = q.toLowerCase();
    var hit = function (F: any) { return !ql || F.label.toLowerCase().indexOf(ql) >= 0; };
    var row = function (F: any) {
      var ic = F.role === 'm' ? (F.row ? '=#' : F.col ? '#' : '=#') : F.row ? '=' + (F.type === 'date' ? 'D' : 'Abc') : (F.type === 'date' ? ICON.date : ICON[F.type] || 'Abc');
      return '<div class="xc-fld ' + (F.role === 'm' ? 'm' : 'd') + (F.parent ? ' child' : '') + (C.sel[F.key] ? ' sel' : '') + '" tabindex="0" data-field="' + esc(F.key) + '" title="' + esc((F.rows ? W.fname(F) : own(F.label + (F.expr ? ' = ' + F.expr : '') + (F.desc ? ' — ' + F.desc : ''))) + (F.proposed ? ' (pending approval)' : '')) + '">'
        + '<span class="ti">' + ic + '</span><span class="nm">' + esc(W.fname(F)) + '</span>' + (F.local ? '<span class="tag">local</span>' : F.proposed ? '<span class="tag">proposed</span>' : '') + '</div>';
    };
    var keys = Object.keys(C.F), dims: any[] = [], ms: any[] = [];
    // Dimensions with their drill children right under them.
    keys.filter(function (k) { return C.F[k].role === 'd' && !C.F[k].parent; }).sort(function (a, b) { return C.F[a].label.localeCompare(C.F[b].label); }).forEach(function (k) {
      var F = C.F[k], chain = [F]; while (F.drill && C.F[F.drill] && chain.indexOf(C.F[F.drill]) < 0) { F = C.F[F.drill]; chain.push(F); }
      chain.forEach(function (x) { if (hit(x)) dims.push(x); });
    });
    keys.filter(function (k) { return C.F[k].role === 'd' && C.F[k].parent && dims.indexOf(C.F[k]) < 0 && hit(C.F[k]); }).forEach(function (k) { dims.push(C.F[k]); });
    keys.filter(function (k) { return C.F[k].role === 'm' && hit(C.F[k]); }).sort(function (a, b) { var A = C.F[a], B = C.F[b]; return (A.rows ? 1 : 0) - (B.rows ? 1 : 0) || (A.col ? 0 : 1) - (B.col ? 0 : 1) || A.label.localeCompare(B.label); }).forEach(function (k) { ms.push(C.F[k]); });
    // Several fact tables: whose measure is it? Fields that only one of them has stand under its name.
    var T = C.model.tables || [], more = T.some(function (t: any) { return t.fact; }), under = function (list: any, ms?: boolean) {
      if (!more) return list.map(row).join('');
      var group = function (name: any, fs: any) { return fs.length ? (name ? '<div class="xc-tbl">' + esc(name) + '</div>' : '') + fs.map(row).join('') : ''; }, whose = function (F: any) { return F.fact ? F.table : F.col && !F.row || F.rows ? '' : null; };
      return group(ms ? own(T[0].label) : '', list.filter(function (F: any) { return ms ? whose(F) === '' : !F.fact; })) + T.filter(function (t: any) { return t.fact; }).map(function (t: any) { return group(own(t.label), list.filter(function (F: any) { return whose(F) === t.alias; })); }).join('')
        + (ms ? group('Calculated fields', list.filter(function (F: any) { return whose(F) === null; })) : '');
    };
    $('#xcFields', C.el).innerHTML = '<div class="xc-grp">Dimensions<span>' + dims.length + '</span></div>' + under(dims) + '<div class="xc-grp">Measures<span>' + ms.length + '</span></div>' + under(ms, true)
      + '<div class="xc-hint">' + (byTouch() ? 'Tap a field to choose where it goes.' : 'Double-click to add, drag to a shelf, or right-click for options. Ctrl-click to select several fields for Show Me.') + '</div>';
  }
  function drillSign(p: any, shelf: any) {
    var F = C.F[p.f]; if (!F || shelf === 'filters') return '';
    if (F.type === 'date' && F.role === 'd') return Q.PARTS.indexOf(p.level) >= 0 ? '' : p.level === 'day' ? '−' : '+';
    if (F.drill && C.F[F.drill]) { var a = C.S.sh[shelf], i = a.indexOf(p); return a[i + 1] && a[i + 1].f === F.drill ? '−' : '+'; }
    return '';
  }
  function filterName(p: any) {
    var F = C.F[p.f]; if (!F) return '(missing field)';
    return W.filterText(C.F, p) || part(F.role === 'm' || (F.type === 'date' && p.level) ? said(p) : W.fname(F)) + ': all';
  }
  function pillHtml(p: any, shelf: any) {
    var F = C.F[p.f], filt = shelf === 'filters', dr = drillSign(p, shelf), kind = !F ? 'x' : filt ? 'f' : F.role === 'm' ? 'm' : 'd';
    return '<span class="xc-pill ' + kind + '" tabindex="0" data-pid="' + p.id + '" data-shelf="' + shelf + '" title="Drag to move · drag off to remove · ▾ for options">'
      + (dr ? '<b class="dr" data-drill="' + p.id + '" title="' + (dr === '+' ? 'Drill down' : 'Drill up') + '">' + dr + '</b>' : '')
      + (p.calc ? '<i class="tc" title="' + esc(Q.CALCS[p.calc]) + '">Δ</i>' : '') + '<span class="pn">' + esc(filt ? filterName(p) : said(p)) + '</span>'
      + (p.sort ? '<span>' + (p.sort === 'md' || p.sort === 'za' ? '↓' : '↑') + '</span>' : '') + '<b class="cv" data-pmenu="' + p.id + '">▾</b></span>';
  }
  function drawShelves() {
    SHELVES.forEach(function (s: any) { var e = $('#xcsh-' + s, C.el); if (e) e.innerHTML = C.S.sh[s].map(function (p: any) { return pillHtml(p, s); }).join('') || ({ cols: '<span class="ph">' + (phone() ? 'Tap a field in Fields' : 'Drop fields here') + '</span>', rows: '<span class="ph">' + (phone() ? 'Tap a field in Fields' : 'Drop fields here') + '</span>', filters: '<span class="ph">' + (phone() ? 'Tap a field in Fields → Add to Filters' : 'Drop a field to filter') + '</span>' }[s as 'cols'] || ''); });
    var am = $('#xcArea', C.el), known = (C.maps || []).some(function (m: any) { return m.id === C.S.map; }); am.hidden = C.S.mark !== 'areas' || !(C.maps || []).length;
    am.innerHTML = (known ? '' : '<option value="">Select a map</option>') + (C.maps || []).map(function (m: any) { return '<option value="' + esc(m.id) + '"' + (m.id === C.S.map ? ' selected' : '') + '>' + esc(own(m.name)) + '</option>'; }).join('');
    $('#xcMark', C.el).value = C.S.mark; $('#xcFit', C.el).value = C.S.fit;
    var rankB = $('#xcTb', C.el);
    rankB.querySelector('[data-act=labels]').classList.toggle('on', C.S.labels); rankB.querySelector('[data-act=totals]').classList.toggle('on', C.S.totals);
    rankB.querySelector('[data-act=undo]').disabled = !C.undo.length; rankB.querySelector('[data-act=redo]').disabled = !C.redo.length;
  }

  /* Show Me: the same rules as the chart registry (in the product's dashboards and MCP recommend_chart). */
  var SM = [
    { id: 'text', name: 'Text table', need: '1+ dimension', ok: function (c: any) { return c.d >= 1; } },
    { id: 'heat', name: 'Highlight table', need: '1–2 dimensions, 1 measure', ok: function (c: any) { return c.d >= 1 && c.m >= 1; } },
    { id: 'kpi', name: 'Big number', need: '1+ measure', ok: function (c: any) { return c.m >= 1; } },
    { id: 'hbar', name: 'Bars', need: '1+ dimension, 1+ measure', ok: function (c: any) { return c.d >= 1 && c.m >= 1; } },
    { id: 'sbar', name: 'Stacked bars', need: '2+ dimensions, 1 measure', ok: function (c: any) { return c.d >= 2 && c.m >= 1; } },
    { id: 'vbar', name: 'Columns', need: '1+ dimension, 1+ measure', ok: function (c: any) { return c.d >= 1 && c.m >= 1; } },
    { id: 'line', name: 'Line', need: '1 date, 1+ measure', ok: function (c: any) { return c.date && c.m >= 1; } },
    { id: 'area', name: 'Area', need: '1 date, 1+ measure', ok: function (c: any) { return c.date && c.m >= 1; } },
    { id: 'scatter', name: 'Scatter', need: '2+ measures', ok: function (c: any) { return c.m >= 2; } },
    { id: 'pie', name: 'Pie', need: '1 dimension, 1 measure', ok: function (c: any) { return c.d >= 1 && c.m >= 1; } },
    { id: 'treemap', name: 'Treemap', need: '1+ dimension, 1 measure', ok: function (c: any) { return c.d >= 1 && c.m >= 1; } },
    { id: 'box', name: 'Box plot', need: '1+ dimension, 1 measure', ok: function (c: any) { return c.d >= 1 && c.m >= 1; } },
    { id: 'map', name: 'Map', need: '1+ dimension, and number fields named latitude and longitude in the model', ok: function (c: any) { return !!W.geo(C.F) && c.d >= 1; } },
    { id: 'hist', name: 'Histogram', need: '1 number, no dimension', ok: function (c: any) { return c.d === 0 && c.m === 1 && histOf(c); } }, { id: 'dual', name: 'Dual axis', need: '1+ dimension, 2 measures', ok: function (c: any) { return c.d >= 1 && c.m >= 2; } },
    { id: 'funnel', name: 'Funnel plot', need: '1+ dimension and 2 counts: a part and its whole', ok: function (c: any) { return c.d >= 1 && c.m >= 2; } },
    { id: 'sunburst', name: 'Sunburst', need: '2–3 dimensions, 1 measure', ok: function (c: any) { return c.d >= 2 && c.m >= 1; } },
    { id: 'areas', name: 'Filled map', need: '1 dimension, 1 measure, and a map under Settings → Maps', ok: function (c: any) { return c.d >= 1 && c.m >= 1 && (C.maps || []).length > 0; } },
    { id: 'waterfall', name: 'Waterfall', need: '1+ dimension, 1 measure that adds up', ok: function (c: any) { return c.d >= 1 && c.m >= 1; } },
    { id: 'steps', name: 'Conversion funnel', need: '1 dimension with the steps and 1 measure, or 2+ measures', ok: function (c: any) { return c.d ? c.m >= 1 : c.m >= 2; } },
    { id: 'bullet', name: 'Bullet chart', need: '1+ dimension, a measure and its target: a second measure, or a Target line', ok: function (c: any) { return c.d >= 1 && c.m >= 1 && (!!pair(c)[1] || aimed()); } },
    { id: 'gauge', name: 'Gauge', need: 'a measure and its target: a second measure, or a Target line', ok: function (c: any) { return c.m >= 1 && (!!pair(c)[1] || aimed() || C.F[pair(c)[0].f].fmt === 'pct'); } },
    { id: 'cohort', name: 'Cohort retention', need: 'a date and a field that says who, such as a customer ID', ok: function () { var d = cohortFields(); return d.dates.length > 0 && d.who.length > 0; } },
    { id: 'gantt', name: 'Timeline', need: '1+ dimension and 2 dates: the start and the end', ok: function (c: any) { var t = c.fields.filter(function (f: any) { return C.F[f].type === 'date'; }).length; return t >= 2 && c.d > t; } },
  ];
  function cohortFields() { var d = Object.keys(C.F).filter(function (k) { var f = C.F[k]; return f.role === 'd' && !f.fact && !f.bin; }); return { dates: d.filter(function (k) { return C.F[k].type === 'date'; }), who: d.filter(function (k) { return C.F[k].type !== 'date'; }) }; }
  function aimed() { return C.S.an.some(function (a: any) { return a.t === 'const'; }); }
  /** A measure and what to hold it against: its value in the other period when the view compares two, else the second measure in the same unit. */
  function pair(c: any): [any, any, boolean] {
    var ms = viewPills().filter(isM), was = ms.filter(function (p: any) { return p.cmp; })[0], now: any;
    if (was) { was = cloneP(was); now = cloneP(was); delete now.cmp; was.cmp.show = 'value'; return [now, was, true]; }
    var M = c.fields.filter(function (f: any) { return C.F[f].role === 'm'; }).map(function (f: any) { return ms.filter(function (p: any) { return p.f === f; })[0] || mk(f); }), unit = function (p: any) { return C.F[p.f].fmt || 'number'; };
    var two = M[0] && M.slice(1).filter(function (p: any) { return unit(p) === unit(M[0]); })[0];
    return [M[0] && cloneP(M[0]), two && cloneP(two), false];
  }
  function histOf(c: any) { var F = c.fields.map(function (k: any) { return C.F[k]; }).filter(function (x: any) { return x.role === 'm' && x.type === 'number' && x.col; })[0]; return F || null; }
  function smCounts() {
    var fs: Dict = {}; viewPills().forEach(function (p: any) { fs[p.f] = 1; }); Object.keys(C.sel).forEach(function (k) { if (C.sel[k] && C.F[k]) fs[k] = 1; });
    var a = Object.keys(fs).filter(function (k) { return C.F[k]; });
    return { d: a.filter(function (k) { return C.F[k].role === 'd'; }).length, m: a.filter(function (k) { return C.F[k].role === 'm'; }).length, date: a.some(function (k) { return C.F[k].role === 'd' && C.F[k].type === 'date'; }), dates: a.filter(function (k) { return C.F[k].role === 'd' && C.F[k].type === 'date'; }).length, fields: a };
  }
  function recommend(c: any) { if (c.dates === 2 && c.d > 2) return 'gantt'; if (c.date && c.m) return 'line'; if (c.d && c.m) return 'hbar'; if (c.m >= 2) return 'scatter'; if (c.m) return 'kpi'; if (c.d) return 'text'; return ''; }
  var CURMAP: Record<string, string> = { Bars: 'hbar', Columns: 'vbar', Line: 'line', Area: 'area', Scatter: 'scatter', Pie: 'pie', Treemap: 'treemap', 'Box plot': 'box', Map: 'map', 'Dual axis': 'dual', 'Text table': 'text', 'Highlight table': 'heat', 'Big number': 'kpi', Circle: 'vbar', 'Funnel plot': 'funnel', Waterfall: 'waterfall', 'Conversion funnel': 'steps', 'Bullet chart': 'bullet', Gauge: 'gauge', Timeline: 'gantt', 'Cohort retention': 'cohort', Sunburst: 'sunburst', 'Filled map': 'areas' };
  function drawRight() {
    var h = '', fp = C.S.sh.filters.filter(function (p: any) { return !p.hidden; });
    if (fp.length) h += '<div class="xc-sect"><h3>Filters<span>' + fp.length + '</span></h3>' + fp.map(filterCard).join('') + '</div>';
    var c = smCounts(), rec = recommend(c), cur = CURMAP[C.lastLabel] || '';
    if (cur === 'vbar' && histField()) cur = 'hist';
    if (cur === 'hbar' && C.S.sh.color.some(function (p: any) { return !isM(p); })) cur = 'sbar';
    h += '<div class="xc-sect"><h3>Show Me</h3><div class="xc-sm">' + SM.map(function (t) {
      return '<button data-sm="' + t.id + '" class="' + (t.id === cur ? 'cur' : '') + (t.id === rec ? ' rec' : '') + '"' + (!t.ok(c) ? ' disabled' : '') + ' title="' + esc(part(t.name) + ': requires ' + part(t.need)) + '">' + glyph(t.id) + esc(t.name) + '</button>'; }).join('')
      + '</div><div class="xc-smhint">' + (c.fields.length ? '<span>Recommended for ' + c.d + ' dimension(s), ' + c.m + ' measure(s):</span> <b>' + esc((SM.filter(function (t) { return t.id === rec; })[0] || {}).name || '—') + '</b>' : 'Select fields (Ctrl-click) or add them to the view.') + '</div></div>';
    var m = C.model;
    h += '<div class="xc-sect"><h3>About this model</h3><div class="note"><b class="notranslate" style="color:var(--text)">' + esc(m.name) + '</b> · <span>version ' + m.version + '</span>' + (m.description ? '<br>' + esc(own(m.description)) : '')
      + (m.rls ? '<br>Row-level security is enabled. Only your permitted rows are shown.' : '') + (m.dateFilter ? '<br>Every query requires a filter on ' + esc(own((C.F['c:' + m.dateFilter] || {}).label || m.dateFilter)) + '.' : '') + '</div></div>';
    $('#xcRight', C.el).innerHTML = h;
  }
  function filterCard(p: any) {
    var F = C.F[p.f]; if (!F) return '';
    var b = '';
    if (F.role === 'm') b = '<div class="note">At least</div><input type="number" class="btn" data-fmin="' + p.id + '" value="' + (p.min == null ? '' : p.min) + '" placeholder="no minimum"><div class="note">At most</div><input type="number" class="btn" data-fmax="' + p.id + '" value="' + (p.max == null ? '' : p.max) + '" placeholder="no maximum">';
    else if (p.rel) b = '<select class="sel" data-frel="' + p.id + '">' + Object.keys(Q.RELATIVE).map(function (k) { return '<option value="' + k + '"' + (k === p.rel ? ' selected' : '') + '>' + Q.RELATIVE[k] + '</option>'; }).join('') + '</select>';
    else if (p.top) b = '<div class="xc-row"><select class="sel" data-ftopdir="' + p.id + '"><option value="top">Top</option><option value="bottom"' + (p.top.dir === 'bottom' ? ' selected' : '') + '>Bottom</option></select><input type="number" min="1" class="btn" style="width:70px" data-ftopn="' + p.id + '" value="' + p.top.n + '"></div><div class="note">by ' + esc(W.fname(C.F[p.top.by])) + '</div>';
    else if (p.vals || p.contains) b = '<div class="note">' + esc(filterName(p)) + '</div><button class="btn sm" data-fedit="' + p.id + '">Edit…</button>';
    else b = '<div class="note">All values</div><button class="btn sm" data-fedit="' + p.id + '">Edit…</button>';
    return '<div class="xc-fcard"><div class="fh"><span>' + esc(F.type === 'date' && p.level && !p.rel || F.role === 'm' ? said(p) : W.fname(F)) + '</span><b class="cv" data-pmenu="' + p.id + '">▾</b></div><div class="fb">' + b + '</div></div>';
  }
  function drawTabs() {
    drawAn();
    $('#xcTabs', C.el).innerHTML = C.views.map(function (v: any, i: any) { return '<button class="xc-vtab' + (i === C.cur ? ' on' : '') + '" data-xview="' + i + '" title="Double-click to rename">' + esc(viewName(v.name)) + '</button>'; }).join('') + '<button class="xc-vadd" data-act="newview" title="New view">＋</button>'
      + (C.views.length > 1 ? '<button class="xc-vadd" data-act="delview" title="Close this view">✕</button>' : '');
  }
  function drawStatus() {
    var r = C.res, s = '';
    if (C.busy) s += '<span class="xc-spin">Running at the source…</span><button class="btn sm" data-act="cancel">Cancel</button>';
    if (r && !C.busy) {
      s += '<span>' + (C.nMarks || 0).toLocaleString('en-US') + ' marks</span>';
      if (r.truncated) s += '<span class="xc-warn">First 5,000 groups shown. Add a filter to narrow the result.</span>';
      s += '<span title="Time at the source">' + (r.cached ? 'From cache' : 'Updated in ' + r.ms + ' ms') + '</span>';
    }
    $('#xcStatus', C.el).innerHTML = s;
  }
  function viewTitle() { return W.title(C.F, C.S); }
  function drawCanvas() {
    var cv = $('#xcCanvas', C.el), head = $('#xcHead', C.el);
    if (!cv) return;
    var anchips = C.S.an.map(function (a: any, i: any) { return '<span class="xc-anchip">' + (a.t === 'trend' ? '<button data-anset="' + i + '" title="Options of the trend line" aria-haspopup="menu">Trend ▾</button>' : a.t === 'forecast' ? '<button data-anset="' + i + '" title="Options of the forecast" aria-haspopup="menu">Forecast ▾</button>' : { avg: 'Average', median: 'Median', const: 'Target ' + a.v, control: 'Control limits' }[a.t as 'avg']) + '<b data-anrm="' + i + '" title="Remove">✕</b></span>'; }).join('');
    if (C.S.mark === 'cohort') anchips = '<span class="xc-anchip"><button data-cohort title="Options of the cohort chart" aria-haspopup="menu">Cohort ▾</button></span>';     // lines of the analysis pane have no place in it
    if (!viewPills().length) {
      C.lastLabel = ''; C.nMarks = 0; C.MK = [];
      head.innerHTML = '<span class="xc-title">New view</span>';
      cv.innerHTML = '<div class="xc-empty tall">' + (byTouch() ? '<div class="big">Add fields to Columns and Rows</div><div>Tap a field to choose where it goes.</div>' : '<div class="big">Drag fields to Columns and Rows</div><div>Alternatively, double-click a field, or select several fields and a chart type in Show Me.</div>') + '<div class="note"><span>Data source:</span> <b class="notranslate">' + esc(C.model.name) + '</b><span>, limited to your permitted rows.</span></div></div>';
      SPOTS.draw($('.xc-empty', cv)); drawStatus(); drawRight(); PICK.reset(); return;
    }
    if (C.err) {
      PICK.reset();
      var df = C.model.dateFilter && /needs a filter on/.test(C.err);
      head.innerHTML = '<span class="xc-title">' + esc(viewTitle()) + '</span>';
      cv.innerHTML = '<div class="xc-errbox">' + esc(C.err) + (df ? '<div style="margin-top:8px"><button class="btn sm primary" data-act="adddate">Add a filter: Last 12 months</button></div>' : '') + '</div>';
      drawStatus(); return;
    }
    if (!C.res) { if (!C.busy) schedule(); cv.innerHTML = cv.innerHTML || '<div class="xc-empty"><div class="note">Running…</div></div>'; drawStatus(); return; }
    var size = head.offsetHeight, v, o: any, paint = function () { cv.innerHTML = ''; v = vm(C.res.groups); v.grand = C.res.grand; o = V.render(v); };       // empty: scroll bars of the last chart would count
    paint();
    if (o.type === 'kpi') anchips = '<span class="xc-anchip"><button data-kpi title="Compare with another period, show the trend" aria-haspopup="menu">Big number ▾</button></span>';
    head.innerHTML = '<span class="xc-title">' + esc(viewTitle()) + '</span>' + anchips + '<span style="flex:1"></span>' + o.legend;
    if (head.offsetHeight !== size) paint();         // a legend on two lines leaves less room for the chart
    C.MK = o.marks; C.nMarks = o.nMarks; C.lastLabel = o.label;
    cv.innerHTML = (histField() ? '<div class="note" id="xcFacts" style="min-height:18px;margin-bottom:4px"></div>' : '') + o.html;
    if (C.res.note) cv.insertAdjacentHTML('afterbegin', '<div class="note" style="margin-bottom:4px">' + esc(V.note(C.res.note)) + '</div>');
    histFacts();
    var mk = $('#xcMark', C.el); if (mk) mk.options[0].text = 'Automatic' + (C.S.mark === 'auto' && o.label ? ' (' + part(o.label) + ')' : '');
    drawStatus(); drawRight(); PICK.draw();
  }

  /* ── placement rules ────────────────────────────────────────────────────────────────────────── */
  function autoAdd(f: any) {
    var F = C.F[f]; if (!F) return;
    var p = mk(f), sh = C.S.sh;
    var hasM = function (s: string) { return sh[s].some(isM); }, hasD = function (s: string) { return sh[s].some(function (x: any) { return !isM(x); }); };
    if (F.role === 'm') { if (hasM('cols')) sh.cols.push(p); else if (hasM('rows')) sh.rows.push(p); else if (hasD('rows') && !hasD('cols')) sh.cols.push(p); else sh.rows.push(p); }
    else if (F.type === 'date') sh.cols.push(p);
    else if (hasM('rows') && !hasD('cols')) sh.cols.push(p);
    else if (hasD('rows') && (hasM('rows') || hasM('cols')) && !sh.color.length) sh.color.push(p);
    else sh.rows.push(p);
  }
  function applySM(id: any) {
    if (id === 'hist') { var hf = histOf(smCounts()); if (hf) histogram(hf); return; }
    var c = smCounts(), byF = function (f: string) { return viewPills().filter(function (p: any) { return p.f === f; })[0] || mk(f); };
    var D = c.fields.filter(function (f) { return C.F[f].role === 'd'; }).map(function (f) { return cloneP(byF(f)); }), M = c.fields.filter(function (f) { return C.F[f].role === 'm'; }).map(function (f) { return cloneP(byF(f)); });
    var dt = D.filter(function (p) { return C.F[p.f].type === 'date'; })[0], nd = D.filter(function (p) { return p !== dt; });
    // Who is a guess unless the view says it: a date and a customer ID.
    if (id === 'cohort' && !(dt && nd.length === 1 && M.length < 2 && CO.who(Object.fromEntries([[nd[0].f, C.F[nd[0].f]]])))) return cohortDialog();
    var sh = blank().sh, mark = 'auto'; sh.filters = C.S.sh.filters; sh.tooltip = C.S.sh.tooltip;
    switch (id) {
      case 'text': sh.rows = D; sh.label = M; mark = 'text'; break;
      case 'heat': sh.rows = [D[0]]; if (D[1]) sh.cols = [D[1]]; sh.color = [M[0]]; sh.label = [cloneP(M[0])]; mark = 'square'; break;
      case 'kpi': sh.label = M; mark = 'text'; if (!D.length) mark = 'auto'; break;
      case 'hbar': sh.rows = D; sh.cols = M; mark = 'bar'; break;
      case 'sbar': sh.rows = [nd[0] || D[0]]; sh.color = [D.filter(function (p) { return p !== (nd[0] || D[0]); })[0]]; sh.cols = [M[0]]; mark = 'bar'; break;
      case 'vbar': sh.cols = D; sh.rows = M; mark = 'bar'; break;
      case 'line': case 'area': dt.level = dt.level || 'month'; sh.cols = [dt]; sh.rows = M; if (nd[0]) sh.color = [nd[0]]; if (nd.length > 1) sh.detail = nd.slice(1); mark = id; break;
      case 'scatter': sh.cols = [M[0]]; sh.rows = [M[1]]; if (M[2]) sh.size = [M[2]]; if (nd[0]) sh.color = [nd[0]]; sh.detail = nd.slice(1); if (nd.length) sh.label = [cloneP(nd[nd.length - 1])]; mark = 'circle'; break;
      case 'pie': sh.color = [D[0]]; sh.size = [M[0]]; mark = 'pie'; break;
      case 'treemap': sh.color = [D[0]]; sh.detail = D.slice(1); sh.size = [M[0]]; mark = 'treemap'; break;
      // One point per date, or per value of the last field; the other fields give the boxes.
      case 'box': var one = dt || nd[nd.length - 1]; sh.cols = D.filter(function (p) { return p !== one; }); sh.detail = [one]; sh.rows = [M[0]]; mark = 'box'; break;
      case 'map':
        var g = W.geo(C.F), at = function (k: any) { return mk(k, C.F[k].role === 'm' ? { agg: 'avg' } : {}); }, rest = function (a: any) { return a.filter(function (p: any) { return p.f !== g.lat && p.f !== g.lon; }); };
        D = rest(D); M = rest(M); sh.cols = [at(g.lon)]; sh.rows = [at(g.lat)]; sh.detail = D; if (M[0]) sh.size = [M[0]]; if (M[1]) sh.color = [M[1]]; else if (D[1]) { sh.color = [D[0]]; sh.detail = D.slice(1); } mark = 'map'; break;
      case 'dual': var ax = dt || D[0]; sh.cols = [ax]; sh.rows = M.slice(0, 2); sh.color = D.filter(function (p) { return p !== ax; }).slice(0, 1); mark = 'dual'; break;
      // Rows ÷ Columns: of two counts the smaller is the part, when the numbers on screen tell.
      case 'funnel': var tot = function (p: any) { var q = viewPills().filter(function (x: any) { return x.f === p.f && isM(x); })[0]; return q && C.res ? C.res.groups.reduce(function (s: any, g: any) { return s + (Number(g.m[q.id]) || 0); }, 0) : 0; }, flip = tot(M[0]) > tot(M[1]);
        sh.rows = [M[flip ? 1 : 0]]; sh.cols = [M[flip ? 0 : 1]]; sh.detail = D; mark = 'funnel'; break;
      case 'sunburst': sh.color = [D[0]]; sh.detail = D.slice(1, 3); sh.size = [M[0]]; mark = 'sunburst'; break;
      // From the earlier period to this one when both are in the view, else how the values build the total.
      case 'waterfall': var w = pair(c), dated = sh.filters.some(function (q: any) { return C.F[q.f] && C.F[q.f].type === 'date' && (q.rel || q.vals); });      // without a date filter, the comparison needs the date on the axis
        sh.cols = dt && !(w[2] && dated) ? [dt] : [nd[0] || D[0]]; sh.rows = w[2] ? [w[1], w[0]] : [w[0]]; mark = 'waterfall'; break;
      case 'steps': if (D.length) { sh.rows = [nd[0] || D[0]]; sh.cols = [M[0]]; } else sh.rows = M; mark = 'steps'; break;
      case 'bullet': case 'gauge': var goal = pair(c); sh.rows = D; sh.cols = goal[1] && !(aimed() && !goal[2]) ? goal.slice(0, 2) : [goal[0]]; mark = id; break;
      case 'cohort': if (CO.LEVELS.indexOf(dt.level) < 0) dt.level = 'month'; sh.rows = [dt]; sh.detail = nd; sh.color = M; mark = id; break;
      // The start and the end by their names, when these say it the other way round; a field more gives the colors, a percentage how far it is.
      case 'gantt': var two = D.filter(function (p) { return C.F[p.f].type === 'date'; }).slice(0, 2), named = function (p: any, re: RegExp) { return re.test(C.F[p.f].label); };
        if (named(two[0], /end|finish|due|deliver|complet/i) && !named(two[1], /end|finish|due|deliver|complet/i)) two.reverse(); two.forEach(function (p) { p.level = 'day'; });
        nd = D.filter(function (p) { return C.F[p.f].type !== 'date'; }); sh.rows = [nd[0]]; sh.cols = two; sh.color = nd.slice(1, 2); sh.label = M.filter(function (p) { return W.fmtOf(C.F[p.f], p) === 'pct'; }).slice(0, 1); mark = id; break;
      case 'areas': sh.detail = [nd[0] || D[0]]; sh.color = [M[0]]; mark = 'areas'; break;
    }
    if (id === 'kpi' && D.length) { sh.label = M; sh.rows = []; mark = 'auto'; }
    if (id === 'hbar' || id === 'sbar' || id === 'bullet' || id === 'waterfall') { var last = (id === 'waterfall' ? sh.cols : sh.rows).slice(-1)[0]; if (last && C.F[last.f].type !== 'date' && !C.F[last.f].ordered) last.sort = 'md'; }
    commit(function () { C.S.sh = sh; C.S.mark = mark; if (mark === 'areas' && !C.S.map) C.S.map = firstMap(); C.sel = {}; });
  }
  function drill(id: any) {
    commit(function () {
      var r = findPill(id), p = r[0], shelf = r[1]; if (!p) return;
      var F = C.F[p.f], sign = drillSign(p, shelf);
      if (F.type === 'date') { var L = ['year', 'quarter', 'month', 'day'], i = p.level === 'week' ? 2 : L.indexOf(p.level || 'month'); p.level = sign === '+' ? L[Math.min(3, i + 1)] : L[Math.max(0, i - 1)]; return; }
      var a = C.S.sh[shelf], j = a.indexOf(p); if (sign === '+') a.splice(j + 1, 0, mk(F.drill)); else a.splice(j + 1, 1);
    });
  }
  function setFilter(f: any, level: any, conf: any) {
    var e = C.S.sh.filters.filter(function (p: any) { return p.f === f && (p.level || '') === (level || '') && !p.top && !p.rel && !p.contains; })[0];
    if (e) { delete e.vals; delete e.mode; Object.assign(e, conf); } else C.S.sh.filters.push(mk(f, Object.assign({ level: level }, conf)));
  }

  /* ── menus and dialogs ──────────────────────────────────────────────────────────────────────── */
  var menuEl: any = null;
  function closeMenu() { if (menuEl) { menuEl.remove(); menuEl = null; } }
  function showMenu(x: any, y: any, items: any) {
    closeMenu(); menuEl = document.createElement('div'); menuEl.className = 'xc-menu'; menuEl.setAttribute('role', 'menu');
    menuEl.innerHTML = items.map(function (it: any, i: any) { return it.sep ? '<div class="sp"></div>' : it.hd ? '<div class="hd">' + esc(it.hd) + '</div>' : '<div class="it' + (it.dis ? ' dis' : '') + '" role="menuitem" tabindex="-1" data-mi="' + i + '"><span class="ck">' + (it.on ? '✓' : '') + '</span>' + esc(it.label) + '</div>'; }).join('');
    document.body.appendChild(menuEl);
    var r = menuEl.getBoundingClientRect(); menuEl.style.left = Math.max(4, Math.min(x, innerWidth - r.width - 8)) + 'px'; menuEl.style.top = Math.max(4, Math.min(y, innerHeight - r.height - 8)) + 'px';
    menuEl.addEventListener('click', function (e: any) { var d = e.target.closest('[data-mi]'); var it = d && items[+d.getAttribute('data-mi')]; if (it && it.act) { closeMenu(); it.act(); } });
  }
  function modal(title: string, html: string, buttons?: any, onMount?: any) {
    var ov = document.createElement('div'); ov.className = 'xc-ov';
    ov.innerHTML = '<div class="xc-modal" role="dialog" aria-label="' + esc(title) + '"><h2>' + esc(title) + '</h2><div class="bd">' + html + '</div><div class="ft">' + (buttons || [{ label: 'Close' }]).map(function (b: any, i: any) { return '<button class="btn' + (b.pri ? ' primary' : '') + '" data-b="' + i + '">' + esc(b.label) + '</button>'; }).join('') + '</div></div>';
    document.body.appendChild(ov);
    ov.addEventListener('click', function (e) {
      if (e.target === ov) return ov.remove();
      var b = e.target!.closest('[data-b]'); if (!b) return;
      var bt = (buttons || [{}])[+b.getAttribute('data-b')];
      var r = bt.act ? bt.act(ov) : undefined;
      if (r && r.then) r.then(function (x: any) { if (x !== false) ov.remove(); }); else if (r !== false) ov.remove();
    });
    if (onMount) onMount(ov);
    return ov;
  }
  var toastTimer: any;
  /** `go`: { href, label }: where the result is. That toast stays longer and can be clicked. */
  function toast(s: any, go?: any) { var t = $('#xcToast'); if (!t) { t = document.createElement('div'); t.id = 'xcToast'; t.className = 'xc-toast'; document.body.appendChild(t); } t.textContent = s;
    if (go) { var a = document.createElement('a'); a.href = go.href; a.textContent = go.label; t.appendChild(a); }
    t.classList.toggle('go', !!go); t.style.opacity = 1; clearTimeout(toastTimer); toastTimer = setTimeout(function () { t.style.opacity = 0; t.classList.remove('go'); }, go ? 12000 : 3200); }

  /** «Compare with» and «Over time» of a measure (query/timecalc.js): needs a date on the axis, or a date filter. */
  function timeMenu(it: any, p: any, set: any) {
    var axis = viewPills().some(function (q: any) { return !isM(q) && C.F[q.f] && C.F[q.f].type === 'date' && Q.LEVELS.indexOf(q.level) >= 0; });
    var any = axis || C.S.sh.filters.some(function (q: any) { var F = C.F[q.f]; return F && F.type === 'date' && (q.rel || q.vals) && Q.PARTS.indexOf(q.level) < 0; });
    var is = function (k: string, v: any) { return JSON.stringify(p[k] || null) === JSON.stringify(v); };
    var put = function (k?: string, v?: any) { return set(function (q: any) { delete q.cmp; delete q.over; delete q.calc; if (k) q[k] = v; }); };
    it.push({ hd: 'Compare with' }); it.push({ label: 'None', on: !p.cmp && !p.over, act: put() });
    [['ly', 'Same period last year'], ['pp', 'Previous period']].forEach(function (c) { [['value', ''], ['diff', ': difference'], ['pct', ': % difference']].forEach(function (s) { var v = { to: c[0], show: s[0] }; it.push(any ? { label: c[1] + s[1], on: is('cmp', v), act: put('cmp', v) } : { label: c[1] + s[1], dis: true }); }); });
    if (viewPills().some(function (q: any) { return C.F[q.f] && C.F[q.f].type === 'date' && q.level === 'day'; })) it.push({ label: 'Same weekday last year: % difference', on: is('cmp', { to: 'ly', show: 'pct', weekday: true }), act: put('cmp', { to: 'ly', show: 'pct', weekday: true }) });
    if (!any) it.push({ label: 'Add a date to the view, or a date filter, to compare.', dis: true });
    it.push({ hd: 'Over time' });
    ['ytd', 'qtd', 'mtd'].forEach(function (k) { var v = { kind: k }; it.push(axis ? { label: window.DixiTime.NAME[k], on: is('over', v), act: put('over', v) } : { label: window.DixiTime.NAME[k], dis: true }); });
    it.push(axis ? { label: 'Moving average…', on: !!p.over && p.over.kind === 'avg', act: function () {
      var n = prompt('Average of how many periods?', String((p.over && p.over.n) || 3)); if (n === null) return;
      if (!(+n >= 2 && +n <= 60 && +n % 1 === 0)) return toast('Enter a whole number from 2 to 60.');
      put('over', { kind: 'avg', n: +n })();
    } } : { label: 'Moving average…', dis: true });
  }
  function askShare(was: any, done: any) {
    var n = prompt('Which percentile, from 1 to 99? 90 = the value that 90% of the rows do not exceed.', was); if (n === null) return;
    var v = Number(String(n).replace(',', '.')); if (!(v >= 0.1 && v <= 99.9)) return toast('Enter a number between 0.1 and 99.9.');
    done(Q.percentile(v / 100));
  }
  function treeOf(F: any) { try { return Q.parse(F.expr, resolver(F), { rows: true }); } catch (e) { return { t: 'num', v: 0 } as any; } }
  /** Fields a total can be made for: those of the main table that do not group the view already. */
  function perFields() { return Object.keys(C.F).filter(function (k) { var f = C.F[k]; return f.role === 'd' && !f.fact && !f.bin && !f.proposed && !viewPills().some(function (p: any) { return p.f === k && !(f.type === 'date' && p.level !== 'day'); }); }); }
  function perDialog(id: any) {
    var p = findPill(id)[0], F = C.F[p.f], ks = perFields(), fs = Object.fromEntries(ks.map(function (k) { return [k, C.F[k]]; })), who = C.F[CO.who(fs) || ks[0]];
    window.DIXI_CALC.per({ esc: esc, modal: modal, names: nameTaken(), who: who.label, fields: ks.map(function (k) { return [C.F[k].label, C.F[k].type]; }),
      m: { label: F.label, fmt: F.fmt, expr: F.rows ? '' : F.col ? Q.aggText(p.agg || F.agg || 'sum', '[' + F.label + ']') : F.row ? Q.aggText(p.agg || 'sum', '[' + F.label + ']') : '[' + F.label + ']' },
      save: function (name: string, src: string, fmt: string) { commit(function () { C.S.locals.push({ name: name, expr: src, format: fmt }); buildFields(); var q = findPill(id)[0]; q.f = 'l:' + name; delete q.agg; delete q.calc; delete q.cmp; delete q.over; }); } });
  }
  function pillMenu(id: any, x: any, y: any) {
    var r = findPill(id), p = r[0], shelf = r[1]; if (!p) return;
    var F = C.F[p.f] || {}, it: any[] = [];
    var set = function (fn: any) { return function () { commit(function () { fn(findPill(id)[0]); }); }; };
    if (shelf === 'filters') { it.push({ label: 'Edit filter…', act: function () { openFilter(id); } }); it.push({ label: p.hidden ? 'Show filter card' : 'Hide filter card', act: set(function (q: any) { q.hidden = !q.hidden; }) }); }
    else if (F.role === 'm') {
      if (F.col) { it.push({ hd: 'Aggregation' }); var now = p.agg || F.agg, pc = Q.share(now) !== null && now !== 'median'; (F.type === 'number' ? ['sum', 'avg', 'median', 'min', 'max', 'pct', 'stdev', 'count', 'countd'] : ['count', 'countd', 'min', 'max']).forEach(function (a) {
        if (a === 'pct') return it.push({ label: pc ? 'Percentile ' + own(String(now).slice(1)) + '…' : 'Percentile…', on: pc, act: function () { askShare(pc ? String(now).slice(1) : '90', function (fn: any) { set(function (q: any) { q.agg = fn; })(); }); } });
        it.push({ label: ({ sum: 'Sum', avg: 'Average', median: 'Median', stdev: 'Standard deviation', count: 'Count', countd: 'Count distinct', min: 'Minimum', max: 'Maximum' } as Dict)[a], on: now === a, act: set(function (q: any) { q.agg = a; }) }); }); }
      if (perFields().length && !Q.hasPer(treeOf(F))) it.push({ label: 'Per customer, per day…', act: function () { perDialog(id); } });
      it.push({ hd: 'Quick table calculation' }); it.push({ label: 'None', on: !p.calc, act: set(function (q: any) { delete q.calc; }) });
      var noRun = (vizPill(Object.assign({}, p, { calc: 'run' })).run || {}).none;       // a distinct count, a median… does not add up over periods
      Object.keys(Q.CALCS).forEach(function (k) { it.push(k === 'run' && noRun ? { label: 'Running total (not for this aggregation)', dis: true } : { label: Q.CALCS[k], on: p.calc === k, act: set(function (q: any) { delete q.cmp; delete q.over; q.calc = k; }) }); });
      timeMenu(it, p, set);
      it.push({ sep: 1 }); it.push({ label: 'Filter on this measure…', act: function () { var n = mk(p.f, { agg: p.agg }); commit(function () { C.S.sh.filters.push(n); }); openFilter(n.id); } });
    } else {
      if (F.type === 'date') { it.push({ hd: 'Date level' }); Q.LEVELS.concat(Q.PARTS).forEach(function (k: any) { if (k === 'hour' && !F.time) return; if (k === 'weekday') it.push({ sep: 1 }); it.push({ label: Q.LEVEL_NAME[k], on: p.level === k, act: set(function (q: any) { q.level = k; }) }); }); }
      it.push({ hd: 'Sort' });
      [['', F.ordered ? 'Model order' : 'Data order'], ['az', 'A → Z'], ['za', 'Z → A'], ['md', 'By measure, largest first'], ['ma', 'By measure, smallest first']].forEach(function (s) { it.push({ label: s[1], on: (p.sort || '') === s[0], act: set(function (q: any) { if (s[0]) q.sort = s[0]; else delete q.sort; }) }); });
      it.push({ sep: 1 }); it.push({ label: 'Filter…', act: function () { var n = mk(p.f, { level: p.level }); commit(function () { C.S.sh.filters.push(n); }); openFilter(n.id); } });
    }
    it.push({ sep: 1 }); it.push({ label: 'Remove', act: function () { commit(function () { removePill(id); }); } });
    showMenu(x, y, it);
  }
  function fieldMenu(f: any, x: any, y: any) {
    var F = C.F[f]; if (!F) return;
    var it: any[] = [{ label: 'Add to view', act: function () { commit(function () { autoAdd(f); }); } }, { label: 'Add to Columns', act: function () { commit(function () { C.S.sh.cols.push(mk(f)); }); } },
      { label: 'Add to Rows', act: function () { commit(function () { C.S.sh.rows.push(mk(f)); }); } },
      { label: 'Add to Filters…', act: function () { var n = mk(f); commit(function () { C.S.sh.filters.push(n); }); openFilter(n.id); } }];
    if (F.col) it.push({ sep: 1 }, { label: 'Create calculated field from this…', act: function () { calcEditor(F.role === 'm' ? 'SUM([' + F.label + '])' : 'IF [' + F.label + '] = ' + (F.type === 'date' ? 'TODAY()' : F.type === 'number' ? '1' : F.type === 'boolean' ? 'TRUE' : '""') + ' THEN "" ELSE "" END'); } });
    if (F.role === 'd' && F.type === 'string') it.push({ label: 'Create group…', act: function () { groupEditor(F); } });
    if (F.type === 'number' && F.col && !F.bin) it.push({ label: 'Create ranges…', act: function () { groupEditor(F); } });
    if (F.local) it.push({ sep: 1 }, { label: C.model.canManage ? 'Add to model' : 'Propose to the model owner…', act: function () { proposeLocal(F); } }, { label: 'Edit…', act: function () { if (F.def) groupEditor(null, F); else calcEditor(F.expr, F); } }, { label: 'Delete local field', act: function () { commit(function () { C.S.locals = C.S.locals.filter(function (c: any) { return c.name !== F.label; }); SHELVES.forEach(function (s: any) { C.S.sh[s] = C.S.sh[s].filter(function (p: any) { return p.f !== F.key; }); }); }); } });
    showMenu(x, y, it);
  }
  function relevantFilters(skipId?: any) { return filterDefs(skipId).filters.filter(function (f: any) { var F = C.F['c:' + f.col]; return F && F.type === 'date'; }); }
  /** The formulas a request to the server needs when it names calculated fields: the view's own, as in its main question. */
  function calcList() { return W.specFor(C.F, C.S, []).spec.calcs; }
  function openFilter(id: any) {
    var r = findPill(id), p = r[0]; if (!p) return;
    var F = C.F[p.f];
    if (F.role === 'm') {
      return modal('Filter ' + part(said(p)), '<div>Show marks where ' + esc(part(said(p))) + ' is</div><div class="xc-row">at least <input class="btn" id="xfmin" type="number" value="' + (p.min == null ? '' : p.min) + '"> and at most <input class="btn" id="xfmax" type="number" value="' + (p.max == null ? '' : p.max) + '"></div><div class="note">' + (L.isDuration(W.fmtOf(F, p)) ? '<span>Enter ' + L.UNIT_NAME[F.fmt] + '.</span> ' : '') + '<span>Applied after aggregation, at the level of detail of the view.</span></div>',
        [{ label: 'Cancel' }, { label: 'Apply', pri: 1, act: function (ov: any) { commit(function () { var q = findPill(id)[0]; var a = $('#xfmin', ov).value, b = $('#xfmax', ov).value; q.min = a === '' ? null : +a; q.max = b === '' ? null : +b; }); } }]);
    }
    var tab = p.top ? 'top' : p.rel ? 'rel' : p.contains ? 'contains' : 'list', vals: any = null;
    var measures = Object.keys(C.F).filter(function (k) { return C.F[k].role === 'm' && !C.F[k].proposed; });
    var html = '<div class="xc-seg" id="xftab"><button data-t="list">Select from list</button>' + (F.type === 'date' ? '<button data-t="rel">Relative dates</button>' : '<button data-t="top">Top N</button><button data-t="contains">Contains</button>') + '</div>'
      + '<div data-pane="list"><div class="xc-row"><input class="btn" id="xfq" placeholder="Search values" style="flex:1;text-align:left"><select class="sel" id="xfmode"><option value="in">Include</option><option value="out"' + (p.mode === 'out' ? ' selected' : '') + '>Exclude</option></select><button class="btn sm" id="xfall">All</button><button class="btn sm" id="xfnone">None</button></div><div class="xc-vals" id="xfvals"><span class="note">Loading values…</span></div></div>'
      + '<div data-pane="rel">' + Object.keys(Q.RELATIVE).map(function (k) { return '<label class="xc-radio"><input type="radio" name="xfrel" value="' + k + '"' + ((p.rel || 'l12') === k ? ' checked' : '') + '> ' + Q.RELATIVE[k] + '</label>'; }).join('') + '<div class="note">Relative to the current date.</div></div>'
      + '<div data-pane="top"><div class="xc-row"><select class="sel" id="xftdir"><option value="top">Top</option><option value="bottom"' + (p.top && p.top.dir === 'bottom' ? ' selected' : '') + '>Bottom</option></select><input class="btn" id="xftn" type="number" min="1" value="' + (p.top ? p.top.n : 10) + '" style="width:80px"> by <select class="sel" id="xftby">'
      + measures.map(function (k) { return '<option value="' + esc(k) + '"' + (p.top && p.top.by === k ? ' selected' : '') + '>' + esc(C.F[k].col ? 'SUM(' + own(C.F[k].label) + ')' : W.fname(C.F[k])) + '</option>'; }).join('') + '</select></div></div>'
      + '<div data-pane="contains"><input class="btn" id="xfcont" style="width:100%;text-align:left" placeholder="Text contained in the value" value="' + esc(p.contains || '') + '"></div>';
    modal('Filter ' + part(F.type === 'date' && p.level ? said(p) : W.fname(F)), html, [{ label: 'Cancel' }, { label: 'Apply', pri: 1, act: function (ov: any) {
      commit(function () {
        var q = findPill(id)[0]; delete q.vals; delete q.rel; delete q.top; delete q.mode; delete q.contains;
        if (tab === 'rel') q.rel = $('[name=xfrel]:checked', ov).value;
        else if (tab === 'top') q.top = { dir: $('#xftdir', ov).value, n: Math.max(1, +$('#xftn', ov).value || 10), by: $('#xftby', ov).value };
        else if (tab === 'contains') { var cv = $('#xfcont', ov).value.trim(); if (cv) q.contains = cv; }
        else if (vals) {
          var ch = $$('#xfvals input', ov), on = ch.filter(function (c) { return c.checked; }).map(function (c) { return vals[+c.value]; }), mode = $('#xfmode', ov).value;
          if (mode === 'out') { var off = ch.filter(function (c) { return !c.checked; }).map(function (c) { return vals[+c.value]; }); if (off.length) { q.mode = 'out'; q.vals = off; } }
          else if (on.length !== ch.length) { q.mode = 'in'; q.vals = on; }
        }
      });
    } }], function (ov: any) {
      var show = function () { $$('[data-pane]', ov).forEach(function (x) { x.style.display = x.getAttribute('data-pane') === tab ? '' : 'none'; }); $$('#xftab button', ov).forEach(function (b) { b.classList.toggle('on', b.getAttribute('data-t') === tab); }); };
      $('#xftab', ov).addEventListener('click', function (e: any) { var t = e.target.getAttribute('data-t'); if (t) { tab = t; show(); } }); show();
      post('_models/values', { id: C.modelId, col: F.col, level: F.type === 'date' ? p.level : undefined, spec: { filters: relevantFilters(id), calcs: calcList() } }).then(function (j: any) {
        var F2: Dict = {}; F2['c:' + F.col] = F; L.apply(F2, j.look);
        if (L.isList(F.order) && F.type !== 'date') { var by = L.comparer(F.order); j.rows.sort(function (a: any, b: any) { return by(a[0], b[0]); }); }
        vals = j.rows.map(function (x: any) { return F.type === 'date' && p.level ? Q.levelOf(x[0], p.level) : x[0]; });
        var isOn = function (v: any) { return !p.vals ? true : p.mode === 'out' ? !p.vals.some(function (x: any) { return String(x) === String(v); }) : p.vals.some(function (x: any) { return String(x) === String(v); }); };
        $('#xfvals', ov).innerHTML = j.rows.map(function (x: any, i: any) { var v = vals[i], lb = V.said(vizPill(p), v);
          return '<label data-v="' + esc(V.shown(lb).toLowerCase()) + '"><input type="checkbox" value="' + i + '"' + (isOn(v) ? ' checked' : '') + '> ' + esc(lb) + ' <span class="note">' + Number(x[1]).toLocaleString('en-US') + '</span></label>'; }).join('')
          + (j.truncated ? '<div class="note">First 1,000 values shown. Use Contains or Top N for other values.</div>' : '');
      }).catch(function (e: any) { $('#xfvals', ov).innerHTML = '<span class="note">' + esc(e.message) + '</span>'; });
      $('#xfq', ov).addEventListener('input', function (e: any) { var s = e.target.value.toLowerCase(); $$('#xfvals label', ov).forEach(function (l) { l.style.display = l.getAttribute('data-v').indexOf(s) >= 0 ? '' : 'none'; }); });
      $('#xfall', ov).addEventListener('click', function () { $$('#xfvals input', ov).forEach(function (c) { c.checked = true; }); });
      $('#xfnone', ov).addEventListener('click', function () { $$('#xfvals input', ov).forEach(function (c) { c.checked = false; }); });
    });
  }
  function markMenu(k: number, x: any, y: any) {
    var g = C.MK[k]; if (!g) return;
    var dims = viewPills().filter(function (p: any) { return !isM(p) && p.id in g.v; });
    var last = C.S.sh.rows.concat(C.S.sh.cols).filter(function (p: any) { return !isM(p) && p.id in g.v; }).pop() || dims[dims.length - 1];
    var it: any[] = [];
    if (dims.length) {
      it.push({ label: 'Keep only', act: function () { commit(function () { var seen: Dict = {}; dims.forEach(function (p: any) { var key = p.f + (p.level || ''); if (seen[key]) return; seen[key] = 1; setFilter(p.f, p.level, { mode: 'in', vals: [g.v[p.id]] }); }); }); } });
      it.push({ label: 'Exclude ' + V.said(vizPill(last), g.v[last.id]), act: function () { commit(function () { var e = C.S.sh.filters.filter(function (p: any) { return p.f === last.f && (p.level || '') === (last.level || '') && p.mode === 'out'; })[0]; if (e) e.vals.push(g.v[last.id]); else C.S.sh.filters.push(mk(last.f, { level: last.level, mode: 'out', vals: [g.v[last.id]] })); }); } });
      var dp = C.S.sh.rows.concat(C.S.sh.cols).filter(function (p: any) { return drillSign(p, C.S.sh.rows.indexOf(p) >= 0 ? 'rows' : 'cols') === '+'; }).pop();
      if (dp) it.push({ label: 'Drill down', act: function () { drill(dp.id); } });
      it.push({ sep: 1 });
    }
    if (dims.length && viewPills().some(isM)) it.push({ label: 'Explain…', act: function () { explain(g, dims); } });
    if (C.model.allowExport !== false || C.model.canManage) it.push({ label: 'View data', act: function () { viewData(g, dims); } });
    if (dims.length && PICK.can()) it.push({ sep: 1 }, { label: 'Select several marks', act: function () { PICK.several(g); } });
    if (it.length) showMenu(x, y, it);
  }
  /* ── Ask (v4, A4): words → pills, through query/ask.js; nothing leaves Dixi ─────────────────────────── */
  var ASKV: Dict = {};
  function askOut(h: string) { var o = $('#xcAskOut', C.el); if (!o) return; o.innerHTML = h; o.hidden = !h; }
  function askValues() {
    // Values of the text dimensions, once per model, so «in West» or «for Online» become filters (Build + RLS apply).
    var dims = Object.keys(C.F).filter(function (k) { var f = C.F[k]; return f.role === 'd' && f.col && !f.row && f.type === 'string'; }).slice(0, 6);
    var df = C.model.dateFilter ? [{ col: C.model.dateFilter, op: 'rel', rel: 'l12' }] : [];
    var out: Dict = {}, i = 0;
    var next = function (): any {
      if (i >= dims.length) return Promise.resolve(out);
      var F = C.F[dims[i++]];
      return post('_models/values', { id: C.modelId, col: F.col, spec: { filters: df } }).then(function (j: any) { out[F.col] = (j.rows || []).map(function (r: any) { return r[0]; }).filter(function (v: any) { return v !== null && v !== ''; }); }, function () { /* skip this field */ }).then(next);
    };
    return next();
  }
  function ask() {
    var q = (($('#xcAsk', C.el) || {}).value || '').trim(); if (!q) return;
    var A = window.DixiAsk; if (!A) return askOut('Ask is not available.');
    var r = A.parse(q, C.F, { dateField: C.model.dateFilter, values: ASKV[C.modelId] || {}, own: own, part: part });
    if (!ASKV[C.modelId]) {
      askOut('<span class="muted">Searching values…</span>');
      return askValues().then(function (v: any) { ASKV[C.modelId] = v; ask(); });
    }
    if (!r.ok) return askOut('<span class="err">No field of ' + esc(own('"' + C.model.name + '"')) + ' was found in the question.</span> Include a measure or a dimension, e.g. <i class="notranslate">' + esc(exampleAsk()) + '</i>.');
    commit(function () {
      var S = r.state, old = C.S;
      S.locals = old.locals.concat(S.locals.filter(function (l: any) { return !old.locals.some(function (x: any) { return x.name === l.name; }); }));
      S.fit = old.fit;
      // The model's required date filter stays: keep the current one when the question does not name a period.
      if (C.model.dateFilter && !S.sh.filters.some(function (p: any) { return C.F[p.f] && C.F[p.f].col === C.model.dateFilter; })) {
        var keep = old.sh.filters.filter(function (p: any) { return C.F[p.f] && C.F[p.f].col === C.model.dateFilter; });
        S.sh.filters = (keep.length ? keep : [mk('c:' + C.model.dateFilter, { rel: 'l12', level: undefined })]).concat(S.sh.filters);
      }
      C.S = S;
    });
    askOut('Interpreted as: ' + r.said.map(function (x: any) { return '<span class="xc-askchip">' + esc(x) + '</span>'; }).join(' ')
      + (r.unknown.length ? ' <span class="muted">· not recognized: ' + esc(own(r.unknown.join(', '))) + '</span>' : '') + ' <span class="muted">· fields can be edited on the shelves.</span>');
  }
  function exampleAsk() {
    var m = Object.keys(C.F).filter(function (k) { return C.F[k].role === 'm' && C.F[k].col; })[0], d = Object.keys(C.F).filter(function (k) { return C.F[k].role === 'd' && C.F[k].type !== 'date'; })[0];
    return (m ? C.F[m].label.toLowerCase() : 'number of rows') + (d ? ' by ' + C.F[d].label.toLowerCase() : '') + ' last 12 months';
  }

  /* ── Explain (v4, A4): why this point differs from another one ─────────────────────────────────────── */
  function explain(g: any, dims: any, want?: any) {                 // want: the value to compare with, when the view has it
    var P: any; try { P = W.plans(C.F, C.S); } catch (e) { return toast(e.message); }
    var mp = viewPills().filter(function (p: any) { return isM(p) && p.id in P.plan.mi; });
    if (!mp.length) return toast('Add a measure to use Explain.');
    var ax = C.S.sh.cols.concat(C.S.sh.rows).filter(function (p: any) { return !isM(p) && p.id in g.v && C.F[p.f].type === 'date'; })[0]
      || C.S.sh.rows.concat(C.S.sh.cols).filter(function (p: any) { return !isM(p) && p.id in g.v; })[0] || dims[0];
    var others = dims.filter(function (p: any) { return p !== ax && C.F[p.f].col !== C.F[ax.f].col; });
    var same = function (x: any) { return others.every(function (p: any) { return JSON.stringify(x.v[p.id]) === JSON.stringify(g.v[p.id]); }); };
    var vals: any[] = [], seen: Dict = {};
    C.res.groups.filter(same).forEach(function (x: any) { var k = JSON.stringify(x.v[ax.id]); if (!seen[k]) { seen[k] = 1; vals.push(x.v[ax.id]); } });
    vals.sort(L.comparer(C.F[ax.f].order));
    var at = vals.findIndex(function (v) { return JSON.stringify(v) === JSON.stringify(g.v[ax.id]); });
    // The same period last year is a choice even when the view does not show it.
    var axF = C.F[ax.f], ly = axF.type === 'date' && Q.LEVELS.indexOf(ax.level) >= 0 && g.v[ax.id] ? (ax.level === 'week' ? Q.shiftLevel(g.v[ax.id], 'day', -364) : Q.addDate(g.v[ax.id], 'year', -1)) : null;
    var base = at > 0 ? vals[at - 1] : vals[at + 1];
    if (ly && !vals.some(function (v) { return String(v) === ly; })) { vals.unshift(ly); at++; if (base === undefined) base = ly; }
    if (want !== undefined && vals.some(function (v) { return String(v) === String(want); })) base = want;
    if (base === undefined) return toast('This view has no other value of ' + own(C.F[ax.f].label) + ' for comparison.');
    var axP = vizPill(ax), lab = function (v: any) { return V.said(axP, v); };
    var fixed: any[] = [], held: any[] = []; others.forEach(function (p: any) { var f = C.F[p.f]; if (!fixed.some(function (x) { return x.col === f.col; })) { fixed.push({ col: f.col, level: f.type === 'date' ? p.level : undefined, value: g.v[p.id] }); held.push(own(f.label) + ' = ' + V.said(vizPill(p), g.v[p.id])); } });
    var html = '<div class="xc-row"><label>Measure</label><select class="sel" id="xeM">' + mp.map(function (p: any, i: any) { return '<option value="' + i + '">' + esc(said(p)) + '</option>'; }).join('') + '</select>'
      + '<label>' + esc(lab(g.v[ax.id])) + ' compared with</label><select class="sel" id="xeB">' + vals.filter(function (v, i) { return i !== at; }).map(function (v) { return '<option value="' + esc(JSON.stringify(v)) + '"' + (JSON.stringify(v) === JSON.stringify(base) ? ' selected' : '') + '>' + esc(lab(v)) + '</option>'; }).join('') + '</select></div>'
      + (held.length ? '<p class="note"><span>Fixed values:</span> <span>' + held.map(esc).join(' · ') + '</span></p>' : '')
      + '<div id="xeOut"><p class="note">Calculating…</p></div>';
    var ov = modal('Explain ' + lab(g.v[ax.id]), html, [{ label: 'Close', pri: 1 }], function (o: any) {
      var run = function () {
        var p = mp[+$('#xeM', o).value], b = JSON.parse($('#xeB', o).value), fk = V.pfmt(vizPill(p));
        $('#xeOut', o).innerHTML = '<p class="note">Calculating…</p>';
        post('_models/explain', { id: C.modelId, spec: P.plan.spec, measure: P.plan.mi[p.id], by: dimDef(ax), this: g.v[ax.id], base: b, fixed: fixed }).then(function (r: any) {
          o._r = r; $('#xeOut', o).innerHTML = explainHtml(r, fk, lab);
        }).catch(function (e: any) { $('#xeOut', o).innerHTML = '<p class="xc-errbox">' + esc(e.message) + '</p>'; });
      };
      $('#xeM', o).addEventListener('change', run); $('#xeB', o).addEventListener('change', run);
      o.addEventListener('click', function (e: any) { explainClick(e, o); });
      run();
    });
    void ov;
  }
  function explainClick(e: any, o: any) {
        var t = e.target.closest('[data-xetab]'); if (t) { $$('[data-xedim]', o).forEach(function (x) { x.hidden = x.getAttribute('data-xedim') !== t.getAttribute('data-xetab'); }); $$('[data-xetab]', o).forEach(function (x) { x.classList.toggle('on', x === t); }); return; }
        var br = e.target.closest('[data-xebreak]'); if (br) { var col = br.getAttribute('data-xebreak'); o.remove(); commit(function () { C.S.sh.color = C.S.sh.color.filter(isM).concat([mk(C.F['c:' + col] ? 'c:' + col : 'k:' + col)]); }); }
  }
  /** mix: two groups of different size — each value also as its share of the group. */
  function explainHtml(r: any, fk: any, lab: any, mix?: any) {
    var of = function (v: any, t: any) { return mix && r.additive && t ? ' <span class="note">' + (Number(v || 0) / t * 100).toFixed(0) + '%</span>' : ''; };
    var f = function (v: any) { return V.fmt(v, fk); }, sg = function (v: any) { return (v > 0 ? '+' : '') + f(v); };
    var h = '<p class="xc-xehead"><b>' + esc(lab(r.this.value)) + ': ' + f(r.this.measure) + '</b> <span>vs ' + esc(lab(r.base.value) + ': ' + own(f(r.base.measure))) + '</span>'
      + ' — <b class="' + (r.gap < 0 ? 'neg' : 'pos') + '">' + sg(r.gap) + (r.pct !== null ? ' (' + (r.pct > 0 ? '+' : '') + (r.pct * 100).toFixed(1) + '%)' : '') + '</b></p>';
    var ds = r.dims.filter(function (d: any) { return d.top && d.top.length > 1; });
    if (!ds.length) return h + '<p class="note">No other field of the model explains this difference, or each has a single value.</p>';
    h += '<div class="xc-xetabs">' + ds.map(function (d: any, i: any) { return '<button class="' + (i ? '' : 'on') + '" data-xetab="' + esc(d.field) + '">' + esc(own(d.label)) + (r.additive ? ' · ' + Math.round(Math.min(1, d.score) * 100) + '%' : '') + '</button>'; }).join('') + '</div>';
    ds.forEach(function (d: any, i: any) {
      var mx = Math.max.apply(null, d.top.map(function (o: any) { return Math.abs(o.diff); })) || 1;
      h += '<div data-xedim="' + esc(d.field) + '"' + (i ? ' hidden' : '') + '>'
        + '<p class="note">' + (r.additive ? (d.members <= 3 ? 'The ' + own(d.members) + ' values of ' + esc(own(d.label)) + ' explain <b>' : 'The 3 values of ' + esc(own(d.label)) + ' with the largest change explain <b>') + Math.round(Math.min(1.5, d.score) * 100) + '%</b> <span>of the difference.</span>' : '<span>Largest changes by ' + esc(own(d.label)) + '.</span>') + ' <span>' + d.members + ' value' + (d.members > 1 ? 's' : '') + ' in total.</span></p>'
        + '<table class="xc-xet"><tr><th>' + esc(own(d.label)) + '</th><th>' + esc(lab(r.base.value)) + '</th><th>' + esc(lab(r.this.value)) + '</th><th>Difference</th><th></th>' + (r.additive ? '<th>Share of the difference</th>' : '') + '</tr>'
        + d.top.map(function (o: any) { var w = Math.round(Math.abs(o.diff) / mx * 100); return '<tr><td>' + esc(o.value === null ? '(empty)' : own(o.value)) + '</td><td>' + f(o.base) + of(o.base, r.base.measure) + '</td><td>' + f(o.this) + of(o.this, r.this.measure) + '</td><td class="' + (o.diff < 0 ? 'neg' : 'pos') + '">' + sg(o.diff) + '</td><td><span class="xc-xebar ' + (o.diff < 0 ? 'neg' : 'pos') + '" style="width:' + w + 'px"></span></td>' + (r.additive ? '<td>' + (o.share === null ? '' : Math.round(o.share * 100) + '%') + '</td>' : '') + '</tr>'; }).join('')
        + '</table><div class="xc-row" style="justify-content:flex-end"><button class="btn sm" data-xebreak="' + esc(d.field) + '">Split the view by ' + esc(own(d.label)) + '</button></div></div>';
    });
    return h + '<p class="note">' + String(r.note || '').split(/(?= The current period )/).map(function (x) { return '<span>' + esc(x) + '</span>'; }).join('') + ' <span>Calculated at the source, limited to your permitted rows.</span></p>';
  }
  function viewData(g: any, dims: any) {
    var fd = filterDefs();
    dims.forEach(function (p: any) { var d = dimDef(p); fd.filters.push(Object.assign(d, g.v[p.id] === null || g.v[p.id] === undefined ? { op: 'isnull' } : { op: 'in', values: [g.v[p.id]] })); });
    var ov = modal('View data', '<p class="note">Loading…</p>', [{ label: 'Download CSV', act: function () { if (ov._rows) dl('rows.csv', [ov._cols.map(function (c: any) { return c.label; })].concat(ov._rows)); return false; } }, { label: 'Close', pri: 1 }]);
    // Several fact tables: rows belong to one of them. First the one the view measures.
    var T = (C.model.tables || []).filter(function (t: any) { return t.fact; }), used = viewPills().map(function (p: any) { return C.F[p.f]; }).filter(function (F: any) { return F && F.role === 'm'; }), of = T.length ? used.length && used.every(function (F: any) { return F.fact; }) ? used[0].table : '' : undefined;
    var pick = T.length ? '<div class="xc-row"><label class="note" for="xcRowsOf">Rows of</label><select class="sel" id="xcRowsOf">' + [C.model.tables[0]].concat(T).map(function (t) { return '<option value="' + esc(t.alias) + '"' + (t.alias === of ? ' selected' : '') + '>' + esc(own(t.label)) + '</option>'; }).join('') + '</select></div>' : '', turn = 0;
    ov.addEventListener('change', function (e) { if (e.target!.id === 'xcRowsOf') { of = e.target!.value; pick = pick.replace(' selected', '').replace('value="' + esc(of) + '"', 'value="' + esc(of) + '" selected'); load(); } });
    load();
    function load() { var my = ++turn; post('_models/rows', { id: C.modelId, spec: { filters: fd.filters, calcs: calcList(), fact: of } }).then(function (j: any) {
      if (my !== turn) return;
      ov._rows = j.rows; ov._cols = j.cols;
      $('.bd', ov).innerHTML = pick + (j.note ? '<p class="note">' + esc(j.note) + '</p>' : '') + '<p class="note"><span>' + j.rows.length.toLocaleString('en-US') + (j.truncated ? '+ rows (first 1,000)' : ' rows') + '</span> · <span>hidden columns are not included.</span></p><div style="overflow:auto;max-height:60vh"><table class="vz-xt notranslate"><tr>' + j.cols.map(function (c: any) { return '<th>' + esc(c.label) + '</th>'; }).join('') + '</tr>'
        + j.rows.slice(0, 1000).map(function (r: any) { return '<tr>' + r.map(function (v: any) { return '<td' + (typeof v === 'number' ? '' : ' class="rh"') + '>' + esc(v === null ? '' : v) + '</td>'; }).join('') + '</tr>'; }).join('') + '</table></div>';
    }).catch(function (e: any) { if (my === turn) { ov._rows = null; $('.bd', ov).innerHTML = pick + '<p class="note">' + esc(e.message) + '</p>'; } }); }
  }
  function dl(name: string, rows: any) {
    var csv = rows.map(function (r: any) { return r.map(function (v: any) { v = v === null || v === undefined ? '' : String(v); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }).join(','); }).join('\n');
    var a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv' })); a.download = name; document.body.appendChild(a); a.click(); a.remove();
  }
  /** Groups of values, ranges of a number: explore-groups.client.ts. F = the field they are made from; editing = an existing one. */
  function groupOpts(F: any, editing?: any) {
    if (!F) { var n = editing.def.col.toLowerCase(); F = Object.keys(C.F).map(function (k) { return C.F[k]; }).filter(function (x) { return x.label.toLowerCase() === n || (x.col && x.col.toLowerCase() === n); })[0]; }
    return { esc: esc, modal: modal, post: post, modelId: C.modelId, F: F, editing: editing, calcs: calcList, filters: function () { return relevantFilters(); }, names: nameTaken(editing), save: saveLocal(editing) };
  }
  function groupEditor(F: any, editing?: any, start?: any) {
    var o = groupOpts(F, editing); (o as Dict).start = start; if (!o.F) return toast('The field this one is made from is no longer in the model.');
    window.DIXI_GROUPS[(editing ? editing.def.kind : o.F.type === 'number' ? 'bins' : 'group') === 'bins' ? 'bins' : 'groups'](o);
  }
  /** Histogram: round ranges of the number, made at once, and the number of rows in each. */
  function histogram(F: any) {
    var o = groupOpts(F);
    window.DIXI_GROUPS.limits(o).then(function (r: any) {
      var s = Q.suggestBins(r.lo, r.hi), def = { kind: 'bins', col: F.label, size: s.size, start: s.start }, name = V.shown(own(F.label) + ' (ranges)'), same = C.S.locals.filter(function (x: any) { return x.def && x.def.kind === 'bins' && x.def.col === F.label; })[0];
      commit(function () {
        if (same) name = same.name; else { var n = 2; var base = name; while (nameTaken()(name)) name = base + ' ' + (n++); C.S.locals.push({ name: name, expr: Q.defExpr(def), format: 'number', def: def }); }
        buildFields();
        var sh = blank().sh; sh.filters = C.S.sh.filters; sh.cols = [mk('l:' + name)]; sh.rows = [mk('#rows')];
        C.S.sh = sh; C.S.mark = 'bar'; C.sel = {};
      });
    }).catch(function (e: any) { toast(e.message); });
  }
  /** The field a histogram shows: the only thing on the axis is a range of a number. */
  function histField() {
    var ax = C.S.sh.cols.concat(C.S.sh.rows).filter(function (p: any) { return !isM(p); }), b = ax.length === 1 && C.F[ax[0].f] && C.F[ax[0].f].bin; if (!b) return null;
    return Object.keys(C.F).map(function (k) { return C.F[k]; }).filter(function (x) { return x.label === b.col && x.col; })[0] || null;
  }
  /** Rows, lowest, median, average, highest, standard deviation and empty values under the title of a histogram. */
  function histFacts() {
    var F = histField(), my = C.seq, el0 = $('#xcFacts', C.el); if (!F || !el0) return;
    var key = JSON.stringify([C.modelId, F.key, filterDefs().filters, calcList()]);
    if (C.facts && C.facts.key === key) { el0.innerHTML = C.facts.html; return; }          // drawn again (resized, labels): nothing new to ask
    post('_models/query', { id: C.modelId, spec: { dims: [], measures: [{ fn: 'count', fact: F.fact ? F.table : undefined }, { col: F.col, fn: 'count' }, { col: F.col, fn: 'min' }, { col: F.col, fn: 'avg' }, { col: F.col, fn: 'max' }, { col: F.col, fn: 'median' }, { col: F.col, fn: 'stdev' }], filters: filterDefs().filters, calcs: calcList() } }).then(function (j: any) {
      if (my !== C.seq || !j.rows[0]) return;
      var r = j.rows[0].map(function (y: any) { return y === null ? null : Number(y); }), el = $('#xcFacts', C.el), f = function (x: any) { return '<b class="notranslate">' + V.fmt(x, F.fmt) + '</b>'; }; if (!el) return;
      C.facts = { key: key }; el.innerHTML = C.facts.html = '<span>Rows</span> <b class="notranslate">' + r[0].toLocaleString('en-US') + '</b> · <span>Lowest</span> ' + f(r[2]) + ' · <span>Median</span> ' + f(r[5]) + ' · <span>Average</span> ' + f(r[3]) + ' · <span>Highest</span> ' + f(r[4]) + (r[6] === null ? '' : ' · <span>Standard deviation</span> ' + f(r[6])) + ' · <span>Empty</span> <b class="notranslate">' + (r[0] - r[1]).toLocaleString('en-US') + '</b>';
    }).catch(function () { /* the chart itself has already said what is wrong */ });
  }
  function nameTaken(editing?: any) { return function (name: any) { return Object.keys(C.F).some(function (k) { return C.F[k].label.toLowerCase() === name.toLowerCase() && (!editing || C.F[k] !== editing); }); }; }
  function saveLocal(editing: any) {
    return function (name: any, src: any, fmt: any, def: any) {
      commit(function () {
        if (!editing) { C.S.locals.push({ name: name, expr: src, format: fmt, def: def }); buildFields(); autoAdd('l:' + name); return; }
        var c = C.S.locals.filter(function (x: any) { return x.name === editing.label; })[0]; c.name = name; c.expr = src; c.format = fmt; c.def = def;
        // Renamed: the shelves and the other formulas of this view follow.
        C.S.locals.forEach(function (x: any) { if (x === c) return; x.expr = x.expr.split('[' + editing.label + ']').join('[' + name + ']'); if (x.def && x.def.col === editing.label) x.def.col = name; });
        SHELVES.forEach(function (s: any) { C.S.sh[s].forEach(function (p: any) { if (p.f === editing.key) p.f = 'l:' + name; }); });
      });
      toast(own('"' + name + '"') + (editing ? ' saved' : ' created and added to the view'));
    };
  }
  /** The editor itself: explore-calc.client.ts. */
  function calcEditor(init: any, editing?: any) {
    window.DIXI_CALC.open({ esc: esc, modal: modal, post: post, modelId: C.modelId, fields: C.F, init: init, editing: editing, name: V.shown('Calculation ' + own(C.S.locals.length + 1)),
      resolver: resolver, calcs: calcList, filters: function () { return relevantFilters(); },
      names: nameTaken(editing), save: saveLocal(editing) });
  }
  function proposeLocal(F: any) {
    if (PARAMS.tied(F.expr)) return toast('This formula uses a parameter, and a model has none. Write a number in its place first.');
    post('_models/propose', { id: C.modelId, name: F.label, expr: F.expr, def: F.def, format: F.fmt }).then(function (j: any) {
      if (j.status === 'approved') {
        C.model = j.model;
        commit(function () { C.S.locals = C.S.locals.filter(function (c: any) { return c.name !== F.label; }); SHELVES.forEach(function (s: any) { C.S.sh[s].forEach(function (p: any) { if (p.f === F.key) p.f = 'k:' + F.label; }); }); });
        toast(own('"' + F.label + '"') + ' was added to the model. It is available to all users with Build access.');
      } else { C.model = j.model; buildFields(); drawFields(); toast('Sent to the model owner for approval. The field remains local to this view until it is approved.'); }
    }).catch(function (e: any) { toast(e.message); });
  }
  function addAn(t: any) {
    if (t === 'const') { var v = prompt('Target value', ''); if (v === null || v === '' || isNaN(+v)) return; commit(function () { C.S.an.push({ t: t, v: +v! }); }); }
    else commit(function () { if (!C.S.an.some(function (a: any) { return a.t === t; })) C.S.an.push(t === 'trend' ? { t: t, band: true, by: true } : { t: t }); });
  }
  /** What a trend line can be: straight or constant growth, with its range, one for each color. */
  function trendMenu(i: number, x: number, y: number) {
    var a = C.S.an[i], set = function (o: any) { return function () { commit(function () { C.S.an[i] = Object.assign({}, a, o); }); }; };
    if (a.t === 'forecast') {
      var lv = viewPills().map(function (p: any) { return p.level; }).filter(function (l: any) { return FC.UNIT[l]; }).sort(function (p: any, q: any) { return Q.LEVELS.indexOf(q) - Q.LEVELS.indexOf(p); })[0] || 'month', n = FC.ahead(a, lv), u = { day: 'Next {} days', week: 'Next {} weeks', month: 'Next {} months', quarter: 'Next {} quarters', year: 'Next {} years' }[lv as 'day'];
      return showMenu(x, y, ([{ hd: 'Forecast' }] as any[]).concat(FC.UNIT[lv].ahead.map(function (k: number) { return { label: k === 1 ? 'Next year' : u.replace('{}', own(String(k))), on: n === k, act: set({ n: k }) }; }), [{ sep: 1 }, { label: '80% range', on: a.p !== 0.95, act: set({ p: undefined }) }, { label: '95% range', on: a.p === 0.95, act: set({ p: 0.95 }) }]));
    }
    showMenu(x, y, [{ hd: 'Trend line' }, { label: 'Straight line', on: a.fit !== 'exp', act: set({ fit: undefined }) }, { label: 'Constant growth, in %', on: a.fit === 'exp', act: set({ fit: 'exp' }) }, { sep: 1 },
      { label: '95% confidence band', on: !!a.band, act: set({ band: !a.band }) }, { label: 'One line for each color', on: !!a.by, act: set({ by: !a.by }) }]);
  }
  /* A cohort is a date, who, and at most one measure: the dialog asks for them, the menu on the chart changes how it is shown. */
  function cohortDialog() {
    var ps = viewPills().filter(function (p: any) { return C.F[p.f]; }), all = cohortFields(), on = C.S.mark === 'cohort', inView = function (ks: string[]) { return ks.filter(function (k) { return C.sel[k] || ps.some(function (p: any) { return p.f === k; }); }); }, F = C.F;
    var mine = inView(all.who), who = (on && mine[0]) || CO.who(Object.fromEntries(mine.map(function (k) { return [k, F[k]]; }))) || CO.who(F) || mine[0] || all.who[0], date = inView(all.dates)[0] || (all.dates.indexOf('c:' + C.model.dateFilter) >= 0 ? 'c:' + C.model.dateFilter : all.dates[0]);
    var was = ps.filter(function (p: any) { return p.f === date && !isM(p); })[0], lv = was && CO.LEVELS.indexOf(was.level) >= 0 && on ? was.level : 'month', ms = Object.keys(F).filter(function (k) { return F[k].role === 'm' && !F[k].fact && !F[k].proposed; }), m0 = on && ps.filter(isM)[0];
    var sel = function (id: string, label: string, opts: string) { return '<label class="xc-pf"><span>' + label + '</span><select class="sel" id="' + id + '">' + opts + '</select></label>'; }, opt = function (v: string, t: string, is: boolean) { return '<option value="' + esc(v) + '"' + (is ? ' selected' : '') + '>' + esc(t) + '</option>'; }, name = function (at: string) { return function (k: string) { return opt(k, own(F[k].label), k === at); }; };
    modal('Cohort retention', '<p class="note">Everyone is grouped by the period of their first row. The chart shows how many of each group come back in the periods after it.</p><div class="xc-co">'
      + sel('xcoW', 'Who comes back', all.who.map(name(who)).join('')) + sel('xcoD', 'Date', all.dates.map(name(date)).join('')) + sel('xcoL', 'Period', CO.LEVELS.map(function (l: string) { return opt(l, Q.LEVEL_NAME[l], l === lv); }).join(''))
      + sel('xcoM', 'What to follow', opt('', 'How many come back', !m0) + ms.map(name(m0 ? m0.f : '')).join('')) + '</div>',
      [{ label: 'Cancel' }, { label: 'Show', pri: 1, act: function (ov: any) {
        var v = function (id: string) { return $('#' + id, ov).value; }, m = v('xcoM');
        commit(function () { var sh = blank().sh; sh.filters = C.S.sh.filters; sh.rows = [mk(v('xcoD'), { level: v('xcoL') })]; sh.detail = [mk(v('xcoW'))]; if (m) sh.color = [m0 && m0.f === m ? cloneP(m0) : mk(m)]; C.S.sh = sh; C.S.mark = 'cohort'; C.sel = {}; });
        if (phone()) setMP('work');
      } }]);
  }
  function cohortMenu(x: number, y: number) {
    var o = C.S.cohort || {}, co = W.cohortOf(C.F, C.S), set = function (k: any) { return function () { commit(function () { C.S.cohort = Object.assign({}, o, k); }); }; };
    showMenu(x, y, [{ label: 'Percent of the first period', on: !o.num, act: set({ num: undefined }) }, { label: 'Numbers', on: !!o.num, act: set({ num: true }) }, { sep: 1 }, { label: 'Table', on: !o.curve, act: set({ curve: undefined }) }, { label: 'Curves', on: !!o.curve, act: set({ curve: true }) }, { sep: 1 }]
      .concat(co.date ? CO.LEVELS.map(function (l: string) { return { label: Q.LEVEL_NAME[l], on: co.level === l, act: function () { commit(function () { viewPills().forEach(function (p: any) { if (p.f === co.date.f && !isM(p)) p.level = l; }); }); } }; }) as any : [], [{ sep: 1 }, { label: 'Choose the fields…', act: cohortDialog }] as any));
  }
  /** What stands next to a big number (viz/view.ts, numbers). */
  function kpiMenu(x: number, y: number) {
    var o = C.S.kpi || {}, set = function (k: any) { return function () { commit(function () { var n = Object.assign({}, o, k); if (n.cmp || n.line) C.S.kpi = n; else delete C.S.kpi; }); }; }, items: any[] = [['', 'No comparison'], ['ly', 'Same period last year'], ['pp', 'Previous period']].map(function (c) { return { label: c[1], on: (o.cmp || '') === c[0], act: set({ cmp: c[0] }) }; });
    items.push({ sep: 1 }, { label: 'Trend line', on: !!o.line, act: set({ line: !o.line }) });
    if (o.cmp) { items.push({ sep: 1 }); viewPills().filter(isM).forEach(function (p: any) { var d = Object.assign({}, o.down), was = d[p.f]; if (was) delete d[p.f]; else d[p.f] = 1; items.push({ label: part(pname(p) + ': lower is better'), on: !!was, act: set({ down: d }) }); }); }
    showMenu(x, y, items);
  }
  function specOut() {
    var P = function (p: any) { var F = C.F[p.f] || {}, o: Dict = { field: F.label || p.f }; ['agg', 'level', 'calc', 'sort', 'mode', 'vals', 'rel', 'top', 'contains', 'min', 'max'].forEach(function (k) { if (p[k] !== undefined && p[k] !== null) o[k === 'calc' ? 'tableCalc' : k === 'vals' ? 'values' : k] = p[k]; }); if (o.top) o.top = { dir: p.top.dir, n: p.top.n, by: (C.F[p.top.by] || {}).label }; return o; };
    var enc: Dict = {}; ['cols', 'rows', 'color', 'size', 'label', 'detail', 'tooltip'].forEach(function (s) { if (C.S.sh[s].length) enc[s === 'cols' ? 'columns' : s] = C.S.sh[s].map(P); });
    return { model: C.modelId, modelName: C.model.name, modelVersion: C.model.version, mark: C.S.mark === 'auto' ? 'auto:' + (C.lastLabel || '').toLowerCase() : C.S.mark, encoding: enc, filters: C.S.sh.filters.map(P), analytics: C.S.an, calculatedFields: C.S.locals, state: C.S };
  }
  var CHART: Record<string, string> = { Bars: 'hbar', Columns: 'bar', Line: 'line', Area: 'area', Circle: 'scatter', Scatter: 'scatter', Pie: 'donut', 'Big number': 'kpi', 'Text table': 'table', 'Highlight table': 'heatmap', 'Cohort retention': 'heatmap', 'Dual axis': 'combo', Map: 'scatter', 'Box plot': 'scatter', Treemap: 'donut', 'Funnel plot': 'scatter', Sunburst: 'donut', 'Filled map': 'scatter', Waterfall: 'waterfall', 'Conversion funnel': 'funnel', 'Bullet chart': 'bullet', Gauge: 'gauge', Timeline: 'gantt' };
  function addToDashboard() {
    if (!viewPills().length) return toast('Create a view first.');
    var chart = CHART[C.lastLabel] || 'table'; if (chart === 'hbar' && C.S.sh.color.some(function (p: any) { return !isM(p); })) chart = 'stacked';
    get('_dash/list').then(function (j: any) {
      var ds = j.dashboards || [];
      modal('Add to dashboard', '<div class="xc-row"><select class="sel" id="xdd" style="flex:1"><option value="">＋ New dashboard</option>' + ds.map(function (d: any) { return '<option value="' + esc(d.id) + '">' + esc(d.name ? own((d.code ? d.code + ' · ' : '') + d.name) : 'Untitled') + '</option>'; }).join('') + '</select></div>'
        + '<div class="xc-row" id="xddn"><input class="btn" id="xddname" style="flex:1;text-align:left" placeholder="Name of the new dashboard" value="' + esc(C.model.name + ' (Explore)') + '"></div>'
        + '<div class="xc-row"><input class="btn" id="xdtitle" style="flex:1;text-align:left" value="' + esc(V.shown(viewTitle())) + '" placeholder="Title of the chart"></div>'
        + '<p class="note">The block stores this view (model, fields, filters) and shows live data in the Dashboard Builder. The dashboard is saved as a new version. To create a report from it, click "Make report draft" after you save a version.</p>'
        + (viewPills().some(function (p: any) { return C.F[p.f] && C.F[p.f].fact; }) ? '<p class="note"><b>This chart reads a further fact table.</b> It works in the dashboard, but not in a report made from it.</p>' : ''),
        [{ label: 'Cancel' }, { label: 'Add', pri: 1, act: function (ov: any) {
          var id = $('#xdd', ov).value, title = $('#xdtitle', ov).value.trim() || V.shown(viewTitle());
          var m = viewPills().filter(isM).map(function (p: any) { return pname(p); }), d = viewPills().filter(function (p: any) { return !isM(p); }).map(function (p: any) { return pname(p); });
          var block = { chart: chart, title: title, w: chart === 'kpi' ? 3 : chart === 'gantt' ? 12 : 6, h: chart === 'kpi' ? (C.S.kpi && C.S.kpi.line ? 208 : 160) : 320, meta: { metric: m.join(', '), by: d.join(', '), filter: V.bare(C.S.sh.filters.map(filterName).join('; ')), note: 'From Explore · model ' + C.model.name }, view: specOut() };
          var p = id ? get('_dash/get?id=' + encodeURIComponent(id)).then(function (x: any) { var sp = x.spec; sp.blocks.push(block); return post('_dash/save', { id: id, spec: sp, note: 'Added "' + title + '" from Explore' }); })
            : post('_dash/save', { id: '', spec: { format: 'dixi-dashboard', version: 1, name: $('#xddname', ov).value.trim() || 'Explore', blocks: [block] }, note: 'Created from Explore' });
          return p.then(function (r: any) { toast('Added to ' + (r.code ? own(r.code) : part('the dashboard')) + ' (version ' + own(r.n) + ').', { href: 'builder/?id=' + encodeURIComponent(r.id), label: 'Open dashboard' }); return true; }).catch(function (e: any) { toast(e.message); return false; });
        } }], function (ov: any) { var s = $('#xdd', ov); s.addEventListener('change', function () { $('#xddn', ov).style.display = s.value ? 'none' : ''; }); });
    }).catch(function (e: any) { toast(e.message); });
  }
  function act(k: any) {
    var sh = C.S.sh;
    if (k === 'undo' && C.undo.length) { C.redo.push(JSON.stringify(C.S)); C.S = JSON.parse(C.undo.pop()); return afterChange(); }
    if (k === 'redo' && C.redo.length) { C.undo.push(JSON.stringify(C.S)); C.S = JSON.parse(C.redo.pop()); return afterChange(); }
    if (k === 'swap') return commit(function () { var c = sh.cols; sh.cols = sh.rows; sh.rows = c; });
    if (k === 'sortasc' || k === 'sortdesc') return commit(function () { var d = sh.rows.concat(sh.cols).filter(function (p: any) { return !isM(p) && C.F[p.f].type !== 'date'; }).pop(); if (d) d.sort = k === 'sortasc' ? 'ma' : 'md'; else toast('Add a dimension to sort.'); });
    if (k === 'labels') return commit(function () { C.S.labels = !C.S.labels; });
    if (k === 'totals') return commit(function () { C.S.totals = !C.S.totals; });
    if (k === 'clear') return commit(function () { var keep = C.S.sh.filters.filter(function (p: any) { return C.model.dateFilter && C.F[p.f] && C.F[p.f].col === C.model.dateFilter; }); var l = C.S.locals, f = C.S.fit; C.S = blank(); C.S.sh.filters = keep; C.S.locals = l; C.S.fit = f; });
    if (k === 'calc') return calcEditor(''); if (k === 'param') return PARAMS.open();
    if (k === 'cancel') { if (C.ctrl) C.ctrl.abort(); C.busy = false; C.seq++; C.err = 'Cancelled. Change the view to run again.'; return drawCanvas(); }
    if (k === 'ask') return ask();
    if (k === 'adddate') return commit(function () { var F = C.F['c:' + C.model.dateFilter]; C.S.sh.filters.push(mk(F.key, { rel: 'l12', level: undefined })); });
    if (k === 'newview') { C.views[C.cur].S = C.S; C.views.push({ name: 'View ' + (C.views.length + 1), S: null }); C.cur = C.views.length - 1; C.S = startState(); C.views[C.cur].S = C.S; C.undo = []; C.redo = []; C.res = null; return afterChange(); }
    if (k === 'delview') { if (!confirm('Close ' + own('"' + V.shown(viewName(C.views[C.cur].name)) + '"') + '?')) return; C.views.splice(C.cur, 1); C.cur = Math.max(0, C.cur - 1); C.S = C.views[C.cur].S || startState(); C.undo = []; C.redo = []; C.res = null; return afterChange(); }
    if (k === 'spec') return modal('View specification', '<p class="note">This specification is stored in dashboard blocks and compiled to SQL at the source.</p><pre class="xc-pre">' + esc(JSON.stringify(Object.assign(specOut(), { state: undefined }), null, 2)) + '</pre>');
    if (k === 'sql') return modal('Query sent to the source', C.res ? '<p class="note">Generated from this view. Values are escaped, and your row-level security is applied in the WHERE clause.</p><pre class="xc-pre">' + esc(C.res.sql) + '</pre>' : '<p class="note">No query has been run.</p>');
    if (k === 'csv') {
      if (!C.res || !C.res.groups.length) return toast('No data to download.');
      if (C.S.mark === 'cohort' && C.res.groups[0].co) return dl('cohorts.csv', window.DixiCohortChart.lines(vm(C.res.groups)));
      var ps = viewPills(), seen: Dict = {}, cols = ps.filter(function (p: any) { var key = JSON.stringify(isM(p) ? measDef(p) : dimDef(p)) + (p.calc || ''); if (seen[key]) return false; seen[key] = 1; return true; });
      return dl('explore.csv', [cols.map(function (p: any) { var u = L.UNIT_NAME[V.pfmt(vizPill(p))]; return (p.calc ? Q.CALCS[p.calc] + ' of ' : '') + pname(p) + (u ? ' (' + u + ')' : ''); })].concat(C.res.groups.map(function (g: any) { return cols.map(function (p: any) { return isM(p) ? (p.calc ? g.c[p.id] : g.m[p.id]) : V.dimLabel(vizPill(p), g.v[p.id]); }); })));
    }
    if (k === 'png') {
      if (!C.res || C.err || !C.res.groups.length) return toast('No view to download.');
      var fs = W.filterTexts(C.F, C.S);
      return window.DixiPng.save($('#xcCanvas', C.el), { title: ($('.xc-title', C.el) || {}).innerText, sub: [own(C.model.name)].concat(fs, PM.texts(PM.used(C.F, C.S)), [Q.levelLabel(new Date().toISOString().slice(0, 10), 'day')]), legend: $('#xcHead .vz-legend', C.el) }).catch(function (e: any) { toast(e.message); });
    }
    if (k === 'save') return saveAnalysis();
    if (k === 'anmenu') return analysisMenu($('[data-act=anmenu]', C.el));
    if (k === 'share' && C.an) { if (C.an.canManage) return window.DIXI_ANALYSES.share(U(), C.an); return window.DIXI_ANALYSES.copy(U(), C.an.id); }
    if (k === 'share') { save(); var u = location.href; if (navigator.clipboard) navigator.clipboard.writeText(u).then(function () { toast('Link copied. Recipients need Build access to this model and see only their permitted rows.'); }, function () { prompt('Copy this link', u); }); else prompt('Copy this link', u); return; }
    if (k === 'dash') { if (HUB.info && HUB.info.guest) return toast('Live demo: adding to a dashboard is available in your own installation of Dixi. Your views remain in this browser.'); return addToDashboard(); }
  }

  /* ── events ─────────────────────────────────────────────────────────────────────────────────── */
  // Drag with pointer events, not HTML5 drag-and-drop: one code path for mouse, touch and pen (HTML5 DnD does not
  // start from a touch on most tablets and cannot be driven by test tools). A 5 px move turns a press into a drag.
  var drag: any = null, press: any = null, ghost: any = null, dragEnd = 0;
  function dragOf(t: any) {
    if (!t || !t.closest || t.closest('[data-pmenu]')) return null;
    var pe = t.closest('.xc-pill[data-pid]'), fe = t.closest('[data-field]'), anBtn = t.closest('[data-an]');
    if (pe) return { kind: 'pill', pid: pe.getAttribute('data-pid'), from: pe.getAttribute('data-shelf'), label: pe.textContent.replace('▾', '').trim() };
    if (fe) return { kind: 'field', f: fe.getAttribute('data-field'), label: fe.querySelector('.nm').textContent };
    if (anBtn) return { kind: 'an', t: anBtn.getAttribute('data-an'), label: anBtn.textContent.trim() };
    return null;
  }
  function zoneAt(x: number, y: number) { var t = document.elementFromPoint(x, y); return t && C.el && C.el.contains(t) ? t.closest('[data-drop]') : null; }
  function dragStop() {
    var r = C.el && $('#xcRoot', C.el); if (r) r.classList.remove('dragging');
    if (C.el) $$('.over', C.el).forEach(function (x) { x.classList.remove('over'); });
    if (ghost) { ghost.remove(); ghost = null; }
    drag = null; press = null;
  }
  document.addEventListener('pointermove', function (e) {
    if (!press || e.pointerId !== press.id) return;
    if (!drag) {
      if (Math.abs(e.clientX - press.x) + Math.abs(e.clientY - press.y) < 5) return;
      drag = press.d; hideTip(); closeMenu();
      var r = $('#xcRoot', C.el); if (r) r.classList.add('dragging');
      ghost = document.createElement('div'); ghost.className = 'xc-ghost' + (drag.kind === 'field' && C.F[drag.f] && C.F[drag.f].role === 'm' ? ' m' : ''); ghost.textContent = own(drag.label); document.body.appendChild(ghost);
    }
    e.preventDefault();
    ghost.style.transform = 'translate(' + (e.clientX + 12) + 'px,' + (e.clientY + 10) + 'px)';
    var z = zoneAt(e.clientX, e.clientY);
    $$('.over', C.el).forEach(function (x) { if (x !== z) x.classList.remove('over'); });
    if (z && (drag.kind !== 'an' || z.getAttribute('data-drop') === 'canvas')) z.classList.add('over');
  });
  document.addEventListener('pointerup', function (e) {
    if (!press || e.pointerId !== press.id) return;
    var d = drag; if (!d) { press = null; return; }
    var z = zoneAt(e.clientX, e.clientY); dragStop(); dragEnd = Date.now();
    dropOn(d, z, e.clientX, e.clientY);
  });
  document.addEventListener('pointercancel', function (e) { if (press && e.pointerId === press.id) dragStop(); });
  function dropOn(d: any, z: any, cx: number, cy: number) {
    if (!z) { if (d.kind === 'pill') commit(function () { removePill(d.pid); }); return; }
    var t = z.getAttribute('data-drop');
    if (d.kind === 'an') { if (t === 'canvas') addAn(d.t); return; }
    if (t === 'canvas') { if (d.kind === 'field') commit(function () { autoAdd(d.f); }); return; }
    var ps = $$('.xc-pill', z), horiz = t === 'cols' || t === 'rows', idx = ps.length;
    for (var i = 0; i < ps.length; i++) { var r = ps[i].getBoundingClientRect(); if (horiz ? cx < r.left + r.width / 2 && cy < r.bottom : cy < r.top + r.height / 2) { idx = i; break; } }
    var openId: any = null;
    commit(function () {
      var p;
      if (d.kind === 'pill') {
        var f = findPill(d.pid), q = f[0], from = f[1]; if (!q) return;
        if (t === 'filters' && from !== 'filters') p = mk(q.f, { level: q.level, agg: q.agg });
        else { if (from === t) { var j = C.S.sh[t].indexOf(q); if (j < idx) idx--; } removePill(d.pid); p = q; }
      } else p = mk(d.f);
      if (t === 'filters' && !(d.kind === 'pill' && d.from === 'filters')) openId = p.id;
      if ((t === 'color' || t === 'size') && C.S.sh[t].length) C.S.sh[t] = [];
      C.S.sh[t].splice(Math.min(idx, C.S.sh[t].length), 0, p);
    });
    if (openId) openFilter(openId);
  }
  /* several marks at once: explore-select.client.ts */
  var PICK = window.DIXI_PICK({ C: C, esc: esc, $: $, $$: $$, modal: modal, toast: toast, post: post, commit: commit, isM: isM, mk: mk, menu: showMenu, setFilter: setFilter, nameTaken: nameTaken, buildFields: buildFields,
    groupEditor: groupEditor, explainHtml: explainHtml, explainClick: explainClick, still: function () { hideTip(); closeMenu(); } });
  /* «Worth a look»: explore-spots.client.ts */
  var SPOTS = window.DIXI_SPOTS({ C: C, esc: esc, $: $, post: post, commit: commit, blank: blank, mk: mk, nameTaken: nameTaken, buildFields: buildFields, resolver: resolver, explain: explain, viewPills: viewPills, isM: isM });
  function wire(el: any) {
    if (el._xcWired) return; el._xcWired = true;
    el.addEventListener('pointerdown', function (e: any) {
      finger = e.pointerType === 'touch';   // a tablet can have a mouse too: what counts is this press
      if (e.button !== 0 || !e.isPrimary) return;
      PICK.down(e);
      var d = dragOf(e.target); if (!d) return;
      press = { d: d, id: e.pointerId, x: e.clientX, y: e.clientY };
    });
    el.addEventListener('dragstart', function (e: any) { if (dragOf(e.target)) e.preventDefault(); });   // no native drag image over ours
    el.addEventListener('click', function (e: any) {
      e._xc = 1;   // handled here: the page-level listener below must not close a menu this click opens
      if (Date.now() - dragEnd < 350) return;   // the click that ends a drag
      if (menuEl && !e.target.closest('.xc-menu')) closeMenu();
      if (PICK.click(e) || SPOTS.click(e)) return;
      var x = e.target;
      var pm = x.closest('[data-pmenu]'); if (pm) { e.stopPropagation(); var r = pm.getBoundingClientRect(); return pillMenu(pm.getAttribute('data-pmenu'), r.left, r.bottom + 4); }
      var dr = x.closest('[data-drill]'); if (dr) return drill(dr.getAttribute('data-drill'));
      var mp = x.closest('#xcMTabs [data-mp]'); if (mp) return setMP(mp.getAttribute('data-mp'));
      if ((phone() || finger) && x.closest('[data-field]')) { var pf = x.closest('[data-field]'), pr = pf.getBoundingClientRect(); return fieldMenu(pf.getAttribute('data-field'), pr.left + 24, pr.bottom); }
      if ((phone() || finger) && x.closest('[data-an]')) { addAn(x.closest('[data-an]').getAttribute('data-an')); toast('Added to the chart.'); return; }
      var fd = x.closest('[data-field]'); if (fd) { if (e.detail > 1) return; var f = fd.getAttribute('data-field'); if (e.ctrlKey || e.metaKey || e.shiftKey) C.sel[f] = !C.sel[f]; else { var only = C.sel[f] && Object.keys(C.sel).filter(function (k) { return C.sel[k]; }).length === 1; C.sel = {}; if (!only) C.sel[f] = true; }
        $$('[data-field]', el).forEach(function (n) { n.classList.toggle('sel', !!C.sel[n.getAttribute('data-field')]); }); drawRight(); return; }   // in place: rebuilding the list would break the double-click
      var sm = x.closest('[data-sm]'); if (sm && !sm.disabled) { applySM(sm.getAttribute('data-sm')); if (phone()) setMP('work'); return; }
      var mkx = x.closest('#xcCanvas [data-k]'); if (mkx) return markMenu(+mkx.getAttribute('data-k'), e.clientX + 4, e.clientY + 4);
      var as = x.closest('[data-anset]'); if (as) { var ab = as.getBoundingClientRect(); return trendMenu(+as.getAttribute('data-anset'), ab.left, ab.bottom + 4); }
      var cb = x.closest('[data-cohort]'); if (cb) { var cr = cb.getBoundingClientRect(); return cohortMenu(cr.left, cr.bottom + 4); }
      var kb = x.closest('[data-kpi]'); if (kb) { var kr = kb.getBoundingClientRect(); return kpiMenu(kr.left, kr.bottom + 4); }
      var ar = x.closest('[data-anrm]'); if (ar) return commit(function () { C.S.an.splice(+ar.getAttribute('data-anrm'), 1); });
      var fe = x.closest('[data-fedit]'); if (fe) return openFilter(fe.getAttribute('data-fedit'));
      var vt = x.closest('[data-xview]'); if (vt) { C.views[C.cur].S = C.S; C.cur = +vt.getAttribute('data-xview'); C.S = C.views[C.cur].S || startState(); C.views[C.cur].S = C.S; C.undo = []; C.redo = []; C.res = null; return afterChange(); }
      var a = x.closest('[data-act]'); if (a && a.getAttribute('data-act') === 'anmenu') e._xc = 1; if (a && !a.disabled) act(a.getAttribute('data-act'));
    });
    el.addEventListener('dblclick', function (e: any) {
      closeMenu(); var fd = e.target.closest('[data-field]'); if (fd) return commit(function () { autoAdd(fd.getAttribute('data-field')); });
      var anBtn = e.target.closest('[data-an]'); if (anBtn && (phone() || finger)) return; if (anBtn) return addAn(anBtn.getAttribute('data-an'));
      var vt = e.target.closest('[data-xview]'); if (vt) { var i = +vt.getAttribute('data-xview'), n = prompt('View name', C.views[i].name); if (n) { C.views[i].name = n.slice(0, 60); save(); drawTabs(); } }
    });
    el.addEventListener('contextmenu', function (e: any) {
      var p = e.target.closest('.xc-pill[data-pid]'); if (p) { e.preventDefault(); return pillMenu(p.getAttribute('data-pid'), e.clientX, e.clientY); }
      var f = e.target.closest('[data-field]'); if (f) { e.preventDefault(); return fieldMenu(f.getAttribute('data-field'), e.clientX, e.clientY); }
      var m = e.target.closest('#xcCanvas [data-k]'); if (m) { e.preventDefault(); return markMenu(+m.getAttribute('data-k'), e.clientX, e.clientY); }
    });
    el.addEventListener('change', function (e: any) {
      var t = e.target, id: any;
      if (t.id === 'xcModel') { C.an = null; C.modelId = t.value; C.model = null; C.res = null; return canvasRender(C.el); }
      if (t.id === 'xcMark') return commit(function () { C.S.mark = t.value; if (t.value === 'areas' && !C.S.map) C.S.map = firstMap(); if (t.value === 'gantt') viewPills().forEach(function (p: any) { if (C.F[p.f] && C.F[p.f].type === 'date') p.level = 'day'; }); });
      if (t.id === 'xcArea') { if (!t.value) return; try { localStorage.setItem('dixi-explore:map', t.value); } catch (x) { /* ignore */ } return commit(function () { C.S.map = t.value; }); }
      if (t.id === 'xcFit') return commit(function () { C.S.fit = t.value; });
      id = t.getAttribute('data-frel') || t.getAttribute('data-ftopn') || t.getAttribute('data-ftopdir') || t.getAttribute('data-fmin') || t.getAttribute('data-fmax');
      if (!id) return;
      commit(function () { var p = findPill(id)[0]; if (!p) return;
        if (t.hasAttribute('data-frel')) p.rel = t.value; else if (t.hasAttribute('data-ftopn')) p.top.n = Math.max(1, +t.value || 1); else if (t.hasAttribute('data-ftopdir')) p.top.dir = t.value;
        else if (t.hasAttribute('data-fmin')) p.min = t.value === '' ? null : +t.value; else p.max = t.value === '' ? null : +t.value; });
    });
    el.addEventListener('input', function (e: any) { if (e.target.id === 'xcSearch') drawFields(); });
    el.addEventListener('keydown', function (e: any) {
      var p = e.target.closest && e.target.closest('.xc-pill[data-pid]'), f = e.target.closest && e.target.closest('[data-field]');
      if (p && (e.key === 'Delete' || e.key === 'Backspace')) { e.preventDefault(); return commit(function () { removePill(p.getAttribute('data-pid')); }); }
      if (p && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); var r = p.getBoundingClientRect(); return pillMenu(p.getAttribute('data-pid'), r.left, r.bottom + 4); }
      if (f && e.key === 'Enter') { e.preventDefault(); return commit(function () { autoAdd(f.getAttribute('data-field')); }); }
      if (e.target.id === 'xcAsk' && e.key === 'Enter') { e.preventDefault(); return ask(); }
    });
    var tip = $('#xcTip', el);
    el.addEventListener('mousemove', function (e: any) {
      var m = e.target.closest && e.target.closest('#xcCanvas [data-k]'); if (!m || drag || menuEl || e.buttons) return hideTip();
      var g = C.MK[+m.getAttribute('data-k')]; if (!g) return hideTip();
      tip.innerHTML = V.tooltip(vm([]), g) + '<span class="muted">Click for Keep only · Exclude · View data. Drag to select several.</span>'; tip.style.display = 'block';
      var r = tip.getBoundingClientRect(); tip.style.left = Math.min(e.clientX + 14, innerWidth - r.width - 8) + 'px'; tip.style.top = Math.min(e.clientY + 14, innerHeight - r.height - 8) + 'px';
    });
    el.addEventListener('mouseleave', hideTip);
  }
  function hideTip() { var t = C.el && $('#xcTip', C.el); if (t) t.style.display = 'none'; }
  document.addEventListener('keydown', function (e) {
    if (!C.el || !C.el.isConnected || !C.S || HUB.tab !== 'canvas') return;
    if (e.key === 'Escape') { var ov = $('.xc-ov'); if (ov) ov.remove(); else if (!menuEl && PICK.active()) PICK.reset(); closeMenu(); }
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && String(e.key).toLowerCase() === 's' && !$('.xc-ov')) { e.preventDefault(); return act('save'); }
    if ((e.ctrlKey || e.metaKey) && !/INPUT|TEXTAREA|SELECT/.test((document.activeElement || {}).tagName || '') && !$('.xc-ov')) {
      if (e.key === 'z') { e.preventDefault(); act('undo'); } if (e.key === 'y') { e.preventDefault(); act('redo'); }
    }
  });
  document.addEventListener('click', function (e) { if (!e._xc && menuEl && !e.target!.closest('.xc-menu')) closeMenu(); });
  var rz = 0; window.addEventListener('resize', function () { clearTimeout(rz); rz = setTimeout(function () { if (C.el && C.el.isConnected && C.res) drawCanvas(); }, 150); });

  function glyph(id: string) {
    var r = function (x: number, y: number, w: number, h: number, c?: string) { return '<rect x="' + x + '" y="' + y + '" width="' + w + '" height="' + h + '" rx="1" fill="' + (c || 'currentColor') + '"/>'; };
    var g: Record<string, string> = { text: '<text x="3" y="9" font-size="7" fill="currentColor">Abc 12</text><text x="3" y="18" font-size="7" fill="currentColor">Abc 34</text>', heat: r(2, 2, 10, 8) + r(13, 2, 10, 8, '#b9b4f7') + r(24, 2, 10, 8) + r(2, 11, 10, 8, '#dcd9fc') + r(13, 11, 10, 8) + r(24, 11, 10, 8, '#c9c5f9'),
      kpi: '<text x="5" y="16" font-size="12" font-weight="700" fill="currentColor">42</text>', hbar: r(2, 2, 30, 4) + r(2, 8, 22, 4) + r(2, 14, 14, 4), sbar: r(2, 2, 18, 4) + r(20, 2, 12, 4, '#FF6A3D') + r(2, 8, 12, 4) + r(14, 8, 10, 4, '#FF6A3D') + r(2, 14, 8, 4) + r(10, 14, 6, 4, '#FF6A3D'),
      vbar: r(3, 8, 6, 12) + r(11, 4, 6, 16) + r(19, 11, 6, 9) + r(27, 6, 6, 14), line: '<polyline points="2,16 10,10 18,13 26,5 34,8" fill="none" stroke="currentColor" stroke-width="2"/>', area: '<path d="M2,16 L10,10 L18,13 L26,5 L34,8 L34,20 L2,20Z" fill="currentColor" fill-opacity=".45"/>',
      scatter: '<circle cx="6" cy="14" r="2" fill="currentColor"/><circle cx="14" cy="9" r="3" fill="currentColor"/><circle cx="22" cy="12" r="2" fill="currentColor"/><circle cx="29" cy="5" r="3" fill="currentColor"/>',
      pie: '<circle cx="18" cy="11" r="8" fill="currentColor" fill-opacity=".35"/><path d="M18,11 L18,3 A8,8 0 0,1 25,15Z" fill="currentColor"/>', treemap: r(2, 2, 18, 17) + r(21, 2, 13, 9) + r(21, 12, 13, 7),
      box: r(6, 6, 9, 9, '#b9b4f7') + r(10, 2, 1, 4) + r(10, 15, 1, 4) + r(6, 10, 9, 2) + r(22, 8, 9, 8, '#b9b4f7') + r(26, 3, 1, 5) + r(26, 16, 1, 3) + r(22, 12, 9, 2),
      map: '<path d="M8,3 L16,5 L22,3 L28,6 L26,14 L18,18 L10,16 L6,9Z" fill="currentColor" fill-opacity=".5"/>', hist: r(3, 12, 6, 8) + r(10, 6, 6, 14) + r(17, 3, 6, 17) + r(24, 9, 6, 11),
      dual: r(3, 9, 6, 11) + r(13, 5, 6, 15) + r(23, 11, 6, 9) + '<polyline points="4,6 16,12 28,4" fill="none" stroke="#FF6A3D" stroke-width="2"/>',
      funnel: '<path d="M3,1 C8,7 18,8 34,8.5 M3,20 C8,14 18,13 34,12.5" fill="none" stroke="currentColor" stroke-width="1.3"/>' + [[8, 11], [13, 10], [19, 11.5], [26, 10]].map(function (p) { return '<circle cx="' + p[0] + '" cy="' + p[1] + '" r="1.7" fill="currentColor"/>'; }).join('') + '<path d="M24,1.5l2.6,2.6l-2.6,2.6l-2.6,-2.6Z" fill="#FF6A3D"/>',
      sunburst: '<circle cx="18" cy="10.5" r="5" fill="none" stroke="currentColor" stroke-width="4"/><circle cx="18" cy="10.5" r="8.6" fill="none" stroke="currentColor" stroke-opacity=".45" stroke-width="2.4" stroke-dasharray="9 1.5 14 1.5 6 1.5"/>',
      gantt: r(2, 2, 12, 4) + r(9, 8, 14, 4, '#7B70FF') + r(19, 14, 15, 4, '#b9b4f7'), waterfall: r(2, 11, 5, 9, '#8a94ad') + r(9, 6, 5, 5) + r(16, 2, 5, 4) + r(23, 2, 5, 7, '#FF6A3D') + r(30, 9, 5, 11, '#8a94ad'),
      steps: r(2, 2, 32, 4) + r(7, 8, 22, 4, '#7B70FF') + r(12, 14, 12, 4, '#b9b4f7'), bullet: r(2, 3, 32, 6, '#dcd9fc') + r(2, 5, 24, 2) + r(29, 2, 2, 8, '#FF6A3D') + r(2, 12, 26, 6, '#dcd9fc') + r(2, 14, 30, 2) + r(23, 11, 2, 8, '#FF6A3D'),
      cohort: r(2, 2, 7, 4) + r(11, 2, 7, 4, '#7B70FF') + r(20, 2, 7, 4, '#a9a2fb') + r(29, 2, 5, 4, '#d5d2fd') + r(2, 8, 7, 4) + r(11, 8, 7, 4, '#7B70FF') + r(20, 8, 7, 4, '#a9a2fb') + r(2, 14, 7, 4) + r(11, 14, 7, 4, '#7B70FF'),
      gauge: '<path d="M6,18 A12,12 0 0,1 30,18" fill="none" stroke="#dcd9fc" stroke-width="5"/><path d="M6,18 A12,12 0 0,1 24,7.6" fill="none" stroke="currentColor" stroke-width="5"/>',
      areas: '<path d="M5,5 L14,2 L16,11 L6,13Z" fill="currentColor"/><path d="M15,2 L26,4 L24,10 L17,11Z" fill="currentColor" fill-opacity=".35"/><path d="M7,14 L24,11 L31,9 L28,18 L14,19Z" fill="currentColor" fill-opacity=".65"/>' };
    return '<svg width="36" height="21" viewBox="0 0 36 21" aria-hidden="true">' + (g[id] || '') + '</svg>';
  }
  function css() {
    if (document.getElementById('xcCss')) return;
    var s = document.createElement('style'); s.id = 'xcCss';
    s.textContent = (V ? V.CSS : '')
      + '.xc-hubtabs{display:flex;align-items:center;gap:2px;margin:0 0 10px;border-bottom:1px solid var(--line)}'
      // full screen: the side menu as a drawer behind ☰ at every width (as on phones), no page title, no 1,320 px cap
      + 'body.xc-focus .app{grid-template-columns:1fr}body.xc-focus main{max-width:none;padding:10px 14px 12px}body.xc-focus .burger{display:block}body.xc-focus .xc-sec>.toolbar{display:none}'
      + 'body.xc-focus nav{position:fixed;left:0;top:56px;width:240px;z-index:28;transform:translateX(-100%)}body.xc-focus nav.on{transform:none;box-shadow:8px 0 24px rgba(0,0,0,.15);transition:transform .2s}'
      + 'body.xc-focus nav.on + main::after{content:"";position:fixed;inset:56px 0 0 0;background:rgba(10,14,25,.45);z-index:27}'
      + 'body.xc-focus .xc{height:calc(100vh - 126px);height:calc(100dvh - 126px);min-height:480px}body.xc-focus .xc-hubtabs{margin-bottom:8px}'
      + '.xc-hubfocus{border:1px solid var(--line);background:var(--surface);color:var(--text);border-radius:8px;padding:4px 10px;font:inherit;font-size:12.5px;cursor:pointer;margin-bottom:4px}.xc-hubfocus:hover{border-color:var(--brand);color:var(--brand)}.xc-hubfocus{white-space:nowrap}@media (max-width:760px){.xc-hubtabs{overflow-x:auto;overflow-y:hidden}.xc-hubtabs>.note,.xc-hubtabs>.xc-hubfocus{display:none}}'
      + '@media (min-width:1600px){body.xc-focus .xc-main{grid-template-columns:240px 210px minmax(0,1fr) 260px}}.xc-hubtabs button{border:0;background:none;padding:8px 14px;cursor:pointer;font:inherit;color:var(--muted);font-weight:600;border-bottom:2px solid transparent;margin-bottom:-1px}'
      + '.xc-hubtabs button[aria-selected=true]{color:var(--brand);border-bottom-color:var(--brand)}.xc-emptyhub{background:var(--surface);border:1px solid var(--line);border-radius:var(--radius);padding:24px}'
      + '.xc{display:flex;flex-direction:column;height:calc(100vh - 190px);height:calc(100dvh - 190px);min-height:560px;background:var(--surface);border:1px solid var(--line);border-radius:var(--radius);overflow:hidden}'
      + '.xc-tb{display:flex;align-items:center;gap:2px;padding:6px 8px;border-bottom:1px solid var(--line);flex-wrap:wrap}.xc-tb button{border:0;background:none;padding:5px 8px;min-width:24px;min-height:24px;border-radius:6px;cursor:pointer;font:inherit;font-size:12.5px;color:var(--text);white-space:nowrap}'
      + '.xc-tb button:hover:not(:disabled){background:var(--surface-2)}.xc-tb button.on{background:var(--brand-soft);color:var(--brand)}.xc-tb button:disabled{opacity:.35;cursor:default}.xc-tb button.pri{background:var(--brand);color:var(--brand-ink)}'
      + '.xc-co{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:12px;margin-top:10px}.xc-co .sel{width:100%}' + window.DIXI_ANALYSES.css + window.DIXI_PICK.css + window.DIXI_SPOTS.css + PM.CSS + window.DIXI_PARAMS.css + '.xc-anm{display:inline-flex;align-items:center;gap:6px;font-size:13px}.xc-anm b{max-width:220px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.xc-dot{width:8px;height:8px;border-radius:50%;background:var(--brand)}.xc-offer{display:flex;gap:8px;align-items:center;flex-wrap:wrap;padding:8px 12px;background:var(--brand-soft);color:var(--brand);font-size:13px}.xc-offer span{flex:1;min-width:200px}'
      + '.xc-tb .sel{max-width:220px}.xc-sep{width:1px;height:20px;background:var(--line);margin:0 6px}'
      + '.xc-main{flex:1;display:grid;grid-template-columns:210px 196px minmax(0,1fr) 236px;min-height:0}'
      + '.xc-left{border-right:1px solid var(--line);display:flex;flex-direction:column;min-height:0}.xc-search{margin:8px;padding:5px 8px;border:1px solid var(--line);border-radius:6px;background:var(--surface);color:var(--text);font:inherit;font-size:12.5px}'
      + '.xc-flist{overflow:auto;flex:1}.xc-tbl{font-size:11.5px;color:var(--muted);padding:6px 12px 2px}.xc-grp{font-size:11px;text-transform:uppercase;letter-spacing:.05em;color:var(--muted);padding:10px 12px 4px;font-weight:700;display:flex;justify-content:space-between}'
      + '.xc-fld{display:flex;align-items:center;gap:7px;padding:4px 10px;margin:0 4px;border-radius:5px;cursor:grab;user-select:none;font-size:13px}.xc-fld:hover{background:var(--surface-2)}.xc-fld.sel{background:var(--brand-soft)}.xc-fld.child{padding-left:28px}'
      + '.xc-fld .ti{width:24px;font-size:10.5px;font-weight:700;text-align:center;border-radius:4px;padding:1px 0;flex:none}.xc-fld.d .ti{color:var(--brand);background:var(--brand-soft)}.xc-fld.m .ti{color:var(--ok);background:var(--ok-soft)}'
      + '.xc-fld .nm{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.xc-fld .tag{margin-left:auto;font-size:10px;color:var(--muted);border:1px solid var(--line);border-radius:4px;padding:0 4px}'
      + '.xc-hint{font-size:11.5px;color:var(--muted);padding:8px 12px}.xc-addcalc{margin:6px 8px;border:1px dashed var(--line);background:none;border-radius:6px;padding:6px;cursor:pointer;color:var(--brand);font:inherit;font-weight:600;font-size:12.5px}'
      + '.xc-antitle .note{text-transform:none;letter-spacing:0;font-weight:400}.xc-antitle{font-size:11px;text-transform:uppercase;letter-spacing:.05em;color:var(--muted);padding:6px 12px 2px;font-weight:700}.xc-an{padding:4px 10px;margin:2px 6px;border:1px solid var(--line);border-radius:6px;cursor:grab;user-select:none;font-size:12.5px}'
      + '.xc-cards{background:var(--bg);border-right:1px solid var(--line);overflow:auto;padding:8px}.xc-card{background:var(--surface);border:1px solid var(--line);border-radius:8px;margin-bottom:8px}'
      + '.xc-card h4{margin:0;padding:6px 10px;font-size:11.5px;color:var(--muted);border-bottom:1px solid var(--line);text-transform:uppercase;letter-spacing:.04em}.xc-card .xc-drop{flex-direction:column;align-items:stretch;min-height:38px}'
      + '.xc-mark{margin:8px;width:calc(100% - 16px);max-width:none}.xc-mrow{display:flex;align-items:flex-start;border-top:1px solid var(--line)}.xc-mrow>label{min-width:58px;flex:none;padding:9px 0 0 9px;font-size:12px;color:var(--muted)}.xc-mrow .xc-drop{flex:1;min-width:0;min-height:30px}'
      + '.xc-ask{display:flex;align-items:center;gap:6px;padding:6px 10px;border-bottom:1px solid var(--line)}.xc-ask label{font-weight:700;color:var(--brand);font-size:12.5px;white-space:nowrap}.xc-ask input{flex:1;min-width:0;height:30px;border:1px solid var(--line);border-radius:8px;padding:0 10px;background:var(--surface);color:var(--text);font:inherit;font-size:13px}.xc-ask input:focus{outline:none;border-color:var(--brand)}.xc-ask button{height:30px;border:1px solid var(--line);border-radius:8px;background:var(--surface);color:var(--text);font:inherit;font-size:12.5px;padding:0 12px;cursor:pointer}'
      + '.xc-askout{padding:4px 12px 6px;font-size:12px;color:var(--text);border-bottom:1px solid var(--line)}.xc-askout .muted{color:var(--muted)}.xc-askout .err{color:var(--err)}.xc-askchip{display:inline-block;background:var(--brand-soft);color:var(--brand);font-weight:600;border-radius:999px;padding:1px 8px;margin:1px 2px}'
      + '.xc-xehead{font-size:14px;margin:6px 0 10px}.xc-xehead .pos,.xc-xet .pos{color:var(--ok)}.xc-xehead .neg,.xc-xet .neg{color:var(--err)}.xc-xetabs{display:flex;gap:4px;flex-wrap:wrap;margin-bottom:8px}.xc-xetabs button{font:inherit;font-size:12px;border:1px solid var(--line);background:var(--surface);color:var(--text);border-radius:999px;padding:2px 10px;cursor:pointer}.xc-xetabs button.on{background:var(--brand-soft);border-color:var(--brand);color:var(--brand)}'
      + '.xc-xet{border-collapse:collapse;font-size:12.5px;width:100%}.xc-xet th,.xc-xet td{padding:4px 8px;border-bottom:1px solid var(--line);text-align:right;white-space:nowrap}.xc-xet th:first-child,.xc-xet td:first-child{text-align:left}.xc-xebar{display:inline-block;height:9px;border-radius:2px;vertical-align:middle}.xc-xebar.pos{background:var(--ok)}.xc-xebar.neg{background:var(--err)}'
      + '.xc-work{display:flex;flex-direction:column;min-width:0;min-height:0}.xc-shelf{display:flex;align-items:center;border-bottom:1px solid var(--line);min-height:36px}.xc-shelf>label{width:74px;padding-left:12px;color:var(--muted);font-weight:600;font-size:12px;flex:none}'
      + '.xc-drop{flex:1;display:flex;flex-wrap:wrap;gap:4px;padding:3px;min-height:30px;border:1.5px dashed transparent;border-radius:7px;margin:2px 4px;min-width:0}.xc-drop .ph{color:var(--muted);opacity:.6;font-size:12px;padding:4px 2px;pointer-events:none}'
      + '.xc-ghost{position:fixed;left:0;top:0;z-index:1000;pointer-events:none;padding:3px 10px;border-radius:13px;font-size:12px;font-weight:600;background:var(--brand);color:#fff;box-shadow:0 6px 18px rgba(0,0,0,.28);white-space:nowrap}.xc-ghost.m{background:var(--ok)}.xc.dragging,.xc.dragging *{cursor:grabbing!important}.xc-fld,.xc-an{touch-action:pan-y}.xc-pill{touch-action:none}.xc.dragging .xc-drop{border-color:var(--line)}.xc-drop.over,.xc-canvas.over{border-color:var(--brand)!important;background:var(--brand-soft)}'
      + '.xc-pill{display:inline-flex;align-items:center;gap:4px;border-radius:13px;padding:3px 4px 3px 9px;font-size:12px;font-weight:600;cursor:grab;user-select:none;white-space:nowrap;border:1px solid transparent;max-width:100%;min-width:0}'
      + '.xc-pill.d{background:var(--brand);color:var(--brand-ink)}.xc-pill.m{background:var(--ok);color:var(--brand-ink)}.xc-pill.f{background:var(--surface);color:var(--text);border-color:var(--line)}.xc-pill.x{background:var(--err-soft);color:var(--err)}'
      + '.xc-pill:focus{outline:2px solid var(--warn);outline-offset:1px}.xc-pill .pn{overflow:hidden;text-overflow:ellipsis;min-width:0}.xc-pill .cv{cursor:pointer;opacity:.8;padding:0 4px;border-radius:8px}.xc-pill .cv:hover{opacity:1;background:rgba(127,127,127,.25)}'
      + '.xc-pill .dr{cursor:pointer;width:15px;height:15px;border-radius:50%;background:rgba(255,255,255,.3);display:inline-flex;align-items:center;justify-content:center;font-size:12px;line-height:1;flex:none}.xc-pill .tc{font-style:normal;background:rgba(255,255,255,.3);border-radius:4px;padding:0 3px;font-size:10px}'
      + '.xc-cv{flex:1;display:flex;flex-direction:column;margin:8px;border:1px solid var(--line);border-radius:8px;min-height:0}.xc-chead{display:flex;align-items:center;gap:8px;padding:6px 10px;border-bottom:1px solid var(--line);min-height:34px;flex-wrap:wrap}.xc-title{font-weight:700}'
      + '.xc-anchip{font-size:11px;border:1px solid var(--line);border-radius:10px;padding:1px 4px 1px 8px;color:var(--muted)}.xc-anchip b{cursor:pointer;padding:0 3px}.xc-anchip button{font:inherit;color:inherit;background:none;border:0;padding:0;cursor:pointer}.xc-anchip button:hover{color:var(--text)}'
      + '.xc-canvas{flex:1;overflow:auto;padding:10px 12px;position:relative;border:1.5px dashed transparent}.xc-empty{height:100%;display:flex;flex-direction:column;align-items:center;justify-content:center;color:var(--muted);text-align:center;gap:8px}.xc-empty .big{font-size:17px;color:var(--text);font-weight:700}'
      + '.xc-errbox{background:var(--err-soft);color:var(--err);border-radius:8px;padding:12px 14px;margin:8px}'
      + '.xc-right{border-left:1px solid var(--line);overflow:auto}.xc-sect{padding:10px 12px;border-bottom:1px solid var(--line)}.xc-sect h3{margin:0 0 8px;font-size:11.5px;text-transform:uppercase;letter-spacing:.05em;color:var(--muted);display:flex;justify-content:space-between}'
      + '.xc-fcard{border:1px solid var(--line);border-radius:8px;margin-bottom:8px}.xc-fcard .fh{display:flex;justify-content:space-between;padding:5px 8px;font-weight:600;font-size:12px;background:var(--surface-2);border-radius:8px 8px 0 0}.xc-fcard .fh .cv{cursor:pointer}.xc-fcard .fb{padding:6px 8px}.xc-fcard .fb .sel,.xc-fcard .fb input{width:100%;max-width:none;margin:3px 0}'
      + '.xc-sm{display:grid;grid-template-columns:repeat(4,1fr);gap:5px}.xc-sm button{border:1.5px solid var(--line);background:var(--surface);border-radius:8px;padding:5px 1px 3px;cursor:pointer;display:flex;flex-direction:column;align-items:center;gap:2px;font:inherit;font-size:10px;color:var(--muted)}'
      + '.xc-sm button:hover:not(:disabled){border-color:var(--brand);color:var(--brand)}.xc-sm button.rec{border-color:#FF6A3D}.xc-sm button.cur{background:var(--brand-soft);border-color:var(--brand);color:var(--brand)}.xc-sm button:disabled{opacity:.3;cursor:default}.xc-smhint{font-size:12px;color:var(--muted);margin-top:8px}'
      + '.xc-foot{display:flex;align-items:center;border-top:1px solid var(--line);padding:0 8px;gap:4px;min-height:34px}.xc-tabs{display:flex;align-items:center;gap:2px}.xc-vtab{border:1px solid var(--line);background:var(--surface-2);border-radius:6px;padding:3px 12px;cursor:pointer;font:inherit;font-size:12.5px;color:var(--text)}'
      + '.xc-vtab.on{background:var(--surface);color:var(--brand);font-weight:700;border-color:var(--brand)}.xc-vadd{border:0;background:none;cursor:pointer;color:var(--muted);font-size:15px;padding:0 6px;min-width:28px;min-height:28px}'
      + '.xc-status{margin-left:auto;color:var(--muted);font-size:12px;display:flex;gap:14px;align-items:center}.xc-warn{color:var(--warn)}.xc-spin::before{content:"";display:inline-block;width:10px;height:10px;border:2px solid var(--brand);border-right-color:transparent;border-radius:50%;margin-right:6px;vertical-align:-1px;animation:xcspin .8s linear infinite}@keyframes xcspin{to{transform:rotate(360deg)}}'
      + '.xc-menu{position:fixed;z-index:1000;background:var(--surface);color:var(--text);border:1px solid var(--line);border-radius:8px;box-shadow:var(--shadow);padding:4px;min-width:200px;font-size:13px}.xc-menu .it{padding:6px 10px;border-radius:5px;cursor:pointer;display:flex;gap:8px}.xc-menu .it:hover{background:var(--brand-soft)}.xc-menu .it.dis{opacity:.4;pointer-events:none}'
      + '.xc-menu .hd{font-size:10.5px;color:var(--muted);padding:6px 10px 2px;text-transform:uppercase;letter-spacing:.04em}.xc-menu .sp{height:1px;background:var(--line);margin:4px 0}.xc-menu .ck{width:14px;color:var(--brand)}'
      + '.xc-ov{position:fixed;inset:0;background:rgba(10,12,30,.35);z-index:1001;display:flex;align-items:center;justify-content:center}.xc-modal{background:var(--surface);color:var(--text);border-radius:12px;width:min(720px,94vw);max-height:86vh;display:flex;flex-direction:column;box-shadow:var(--shadow)}'
      + '.xc-modal h2{margin:0;padding:14px 18px;font-size:15px;border-bottom:1px solid var(--line)}.xc-modal .bd{padding:14px 18px;overflow:auto}.xc-modal .ft{padding:10px 18px;border-top:1px solid var(--line);display:flex;gap:8px;justify-content:flex-end}'
      + '.xc-pre{background:var(--surface-2);border:1px solid var(--line);border-radius:8px;padding:10px;font-size:12px;overflow:auto;max-height:60vh;margin:0;white-space:pre-wrap}.xc-seg{display:inline-flex;border:1px solid var(--line);border-radius:7px;overflow:hidden;margin-bottom:10px}'
      + '.xc-seg button{border:0;background:var(--surface);color:var(--text);padding:5px 12px;cursor:pointer;font:inherit}.xc-seg button.on{background:var(--brand-soft);color:var(--brand);font-weight:600}.xc-vals{max-height:300px;overflow:auto;border:1px solid var(--line);border-radius:8px;padding:6px 10px;margin-top:8px}'
      + '.xc-vals label,.xc-radio{display:flex;gap:8px;padding:3px 0;cursor:pointer;align-items:center}.xc-row{display:flex;gap:8px;align-items:center;margin:6px 0;flex-wrap:wrap}.xc-calc{display:grid;grid-template-columns:minmax(0,1fr) 270px;gap:12px}.xc-cg{display:block;padding:8px 8px 2px;font-size:11px;text-transform:uppercase;letter-spacing:.04em;color:var(--muted)}@media(max-width:700px){.xc-calc{grid-template-columns:1fr}}'
      + '.xc-code{width:100%;height:120px;border:1px solid var(--line);border-radius:8px;padding:8px;font-family:ui-monospace,Consolas,monospace;font-size:12.5px;background:var(--surface);color:var(--text)}.xc-lst{border:1px solid var(--line);border-radius:8px;max-height:220px;overflow:auto;font-size:12px}.xc-lst div{padding:3px 8px;cursor:pointer}.xc-lst div:hover{background:var(--brand-soft)}'
      + '.xc-tip{position:fixed;z-index:1002;pointer-events:none;background:var(--surface);color:var(--text);border:1px solid var(--line);border-radius:8px;box-shadow:var(--shadow);padding:8px 10px;font-size:12px;display:none;min-width:180px}.xc-tip div{display:flex;justify-content:space-between;gap:16px}.xc-tip span{color:var(--muted)}.xc-tip .muted{display:block;margin-top:4px;font-size:11px}'
      + '.xc-toast{position:fixed;bottom:24px;left:50%;transform:translateX(-50%);background:var(--text);color:var(--surface);padding:9px 16px;border-radius:8px;font-size:12.5px;opacity:0;transition:opacity .2s;z-index:1003;pointer-events:none;max-width:80vw}.xc-toast.go{pointer-events:auto}.xc-toast a{color:inherit;font-weight:700;margin-left:12px}'
      + '@media (max-width:1100px){.xc-main{grid-template-columns:190px 180px minmax(0,1fr)}.xc-right{display:none}}'
      // phones: one panel at a time behind the switch bar; the toolbar scrolls sideways instead of wrapping
      + '.xc-mtabs{display:none}'
      + '@media (max-width:760px){.xc-mtabs{display:flex;gap:4px;padding:6px 8px;border-bottom:1px solid var(--line);overflow-x:auto}'
      + '.xc-mtabs button{flex:1 0 auto;border:1px solid var(--line);background:var(--surface);color:var(--text);border-radius:999px;padding:6px 10px;font:inherit;font-size:13px;white-space:nowrap}'
      + '.xc-mtabs button[aria-selected=true]{background:var(--brand);border-color:var(--brand);color:var(--brand-ink,#fff);font-weight:600}'
      + '.xc-tb{flex-wrap:nowrap;overflow-x:auto;scrollbar-width:none}.xc-tb>*{flex:none}.xc-tb .sel{max-width:150px}'
      + '.xc-main{display:block;position:relative;overflow:hidden}.xc-main>*{display:none!important;height:100%;border:0!important;overflow:auto}'
      + '.xc[data-mp=work] .xc-work,.xc[data-mp=left] .xc-left{display:flex!important}.xc[data-mp=cards] .xc-cards,.xc[data-mp=right] .xc-right{display:block!important}'
      + '.xc-fld{padding:9px 12px;font-size:14px}.xc-cv{margin:6px}.xc-foot{overflow-x:auto}}';
    document.head.appendChild(s);
  }
  window.DIXI_HUB = { render: hubRender, canvas: C };
})();
