/* viz/board.ts — a dashboard that draws its data: every block built from a model view (Explore → «Add to dashboard»)
 * is drawn with DixiViz, and the blocks talk to each other — click a bar, a cell or a slice and the other blocks on the
 * same model filter to it (cross-filter, chips on top, click again or ✕ to undo); ↓ drills a block one level down its
 * drill path (Region → Store). Docs: the Explore design notes «v4» §3, step A3.
 *
 * One runtime, two data sources:
 *   • the Dashboard Builder asks the source live (POST _models/query, the asker's own Build + row-level security);
 *   • a published report recomputes from the data embedded in it (query/grain.js) — no server, the viewer's rows only.
 *
 *   var b = DixiBoard.create({ models: { id: modelPublic }, run: function (modelId, spec) → Promise<rows>,
 *                              canDrill?: function (modelId, col) → bool, shapes?: function (mapId) → map | Promise (filled maps),
 *                              today?: ISO day (which periods are unfinished), interactive?: bool, onChange?: fn,
 *                              kpiGrow?: bool (a block of big numbers grows to fit them) });
 *   b.draw(el, block)      el = the block body; block = { id, title, view: { model, state } }
 *   b.chips(el)            the cross-filter chips
 *   b.setFilters(blocks)   the filter blocks on the page: b.draw draws them, and they work on the charts drawn with them
 *   b.controls(el)         the sliders of the parameters its charts use: one per name, for all of them (viz/params.ts)
 * Browser only: needs window.DixiQuery, DixiViz, DixiView. */
import type { Calc, Fields, Filter, Value, ViewState } from '../types/view.js';
import type { Dict, Fn } from '../types/core.js';
/** One chart of a dashboard, and what the page gives the board to work with (see above). */
interface Block { id: string; title?: string; /** How it is formatted (viz/style.ts). */ style?: Dict; page?: number; nofilter?: boolean; filter?: any; view: { model: string; state: any } }
interface BoardOptions { models?: Dict; run: (model: string, spec: any, block?: Block) => Promise<any>; /** A chart was drawn: from here on look(id) says what it can show. */ onDrawn?: (id: string) => void; canDrill?: (model: string, col: any) => boolean; shapes?: Fn; today?: string; interactive?: boolean; onChange?: () => void; /** A parameter was set by hand: a page that keeps the dashboard keeps the value. */ onParam?: (name: string, expr: string) => void; /** The values of a field, for the list of a filter. */ values?: (model: string, col: string) => any; /** A filter was set by hand. */ onFilter?: (id: string, choice: any) => void; kpiGrow?: boolean; noModel?: string; /** The theme of the dashboard (skin in viz/style.ts), null without one. */ skin?: () => { colors: string[] | null; size: number; css: string } | null }
/** A cross-filter: what was clicked, in which block, on which model. */
interface Cross { model: string; from: string; col: string; level?: string; def?: Calc; values: any[]; text: string }
/** Everything the board remembers, by block: the drill steps, the answers, the elements, the blocks and the number of the last question. */
interface Runtime { models: Dict; xf: Cross[]; drill: Dict<Dict<{ from: string; to: string }>>; res: Dict; els: Dict; blocks: Dict<Block>; seq: Dict<number>; interactive: boolean; /** The parameters of all charts, by name in small letters, and which charts use them. */ params: Dict<{ c: Calc; by: Dict<number> }>; /** The filters on the page (viz/filters.ts), and what the reader chose where that is not how the page opens. */ filters: any[]; chosen: Dict }
import Q = require('../query/engine.js');
import V = require('./viz.js');
import W = require('./view.js');
import P = require('./params.js');
import FL = require('./filters.js');
function esc(s: any) { return V.esc(s); }

function create(o: BoardOptions) {
  var B: Runtime = { models: o.models || {}, xf: [], drill: {}, res: {}, els: {}, blocks: {}, seq: {}, interactive: o.interactive !== false, params: {}, filters: [], chosen: {} };
  var fels: Dict = {}, VALS: Dict = {}, pop: any = null, HUES: Dict = {};
  var tip: any = null, ctl: any = null, later: any = null, frame = 0, shown = '', due: Dict<number> = {};

  function stateOf(block: Block) {
    var S = W.norm(JSON.parse(JSON.stringify((block.view && block.view.state) || {})));
    var dr = B.drill[block.id];
    if (dr) W.SHELVES.forEach(function (s) { S.sh[s].forEach(function (p: any) { if (dr[p.id]) { p.f = dr[p.id].to; } }); });
    P.of(S).forEach(function (c) { var x = B.params[c.name.toLowerCase()]; if (x) c.expr = x.c.expr; });
    return S;
  }
  function extraFor(block: Block) {
    var m = block.view.model;
    return B.xf.filter(function (x) { return x.model === m && x.from !== block.id; }).map(function (x) { var f: Filter = { col: x.col, op: 'in', values: x.values }; if (x.level) f.level = x.level; if (x.def) f.def = !x.def.uses ? x.def : Object.assign({}, x.def, { uses: x.def.uses.map(function (u: Calc) { var c = B.params[u.name.toLowerCase()]; return c ? { name: u.name, expr: c.c.expr } : u; }) }); return f; });
  }
  /* ── the filters on the page ── */
  var today = function () { return o.today || new Date().toISOString().slice(0, 10); };
  var chosen = function (f: any) { return B.chosen[f.id] || f.filter.start || FL.choice(f.filter.kind, null); };
  function fieldOf(f: any) { for (var i = 0; i < f.filter.on.length; i++) { var m = B.models[f.filter.on[i].model]; if (m) return W.fields(m, null as any)['c:' + f.filter.on[i].col]; } return undefined; }
  function nameOf(f: any) { var x = fieldOf(f); return f.title ? V.own(f.title) : x ? W.fname(x) : V.part('Filter'); }
  /** What the filters ask of a chart: its own period makes way for theirs. off = the ones it stands outside of. */
  function asked(block: Block, F: Fields, S: ViewState) {
    var x = FL.split(B.filters, block), fs: Filter[] = [], text: string[] = [];
    x.on.forEach(function (y) { var c = chosen(y.f), q = FL.toFilter(y.f.filter, y.col, c, today()); if (y.f.filter.kind === 'period') FL.without(S, F, y.col); if (q) { fs.push(q); text.push(nameOf(y.f) + ': ' + FL.said(y.f.filter, c, fieldOf(y.f))); } });
    return { fs: fs, text: text, off: x.off.filter(function (f) { return f.filter.kind === 'period' || (chosen(f).vals || []).length; }).map(nameOf) };
  }
  /** What the page asks of a table of rows that is no chart (viz/detail.ts): block = { id, page?, nofilter?, view: { model }, date? }. off also
   *  has what was chosen by a click on a chart: that stays among the charts. */
  function reader(block: any) {
    var fs: Filter[] = [], period = false, x = FL.split(B.filters, block);
    x.on.forEach(function (y) { var q = FL.toFilter(y.f.filter, y.col, chosen(y.f), today()); if (q) fs.push(q); if (y.f.filter.kind === 'period' && y.col === block.date) period = true; });
    return { filters: fs, period: period, off: x.off.filter(function (f) { return f.filter.kind === 'period' || (chosen(f).vals || []).length; }).map(nameOf).concat(B.xf.map(function (c) { return c.text; })) };
  }
  function setFilters(list: any[]) { close(); B.filters = list.filter(function (b) { return b.filter; }); fels = {}; }
  function drawFilter(el: any, f: any) { fels[f.id] = el; el.innerHTML = FL.button(f.id, f.filter, chosen(f), nameOf(f), fieldOf(f)); }
  var changed = function () { return B.filters.filter(function (f) { return B.chosen[f.id] && !FL.same(B.chosen[f.id], f.filter.start || FL.choice(f.filter.kind, null)); }); };
  function choose(f: any, c: any, soon?: boolean) {
    B.chosen[f.id] = c; if (o.onFilter) o.onFilter(f.id, c);
    var b = fels[f.id] && fels[f.id].querySelector('.dxf-b'); if (b) { drawFilter(fels[f.id], f); if (pop && pop.f === f) fels[f.id].querySelector('.dxf-b').setAttribute('aria-expanded', 'true'); }
    clearTimeout(pick); pick = setTimeout(function () { redrawAll(); }, soon ? 350 : 0);
  }
  var pick: any = null;
  function close(back?: boolean) { if (!pop) return; var p = pop; pop = null; p.el.remove(); var b = fels[p.f.id] && fels[p.f.id].querySelector('.dxf-b'); if (b) { b.setAttribute('aria-expanded', 'false'); if (back) b.focus(); } }
  function open(f: any, btn: any) {
    if (pop && pop.f === f) return close(true); close();
    var el = document.createElement('div'); el.className = 'dxf-p'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', V.bare(nameOf(f))); var skin = o.skin && o.skin(); if (skin) el.style.cssText = skin.css; document.body.appendChild(el);
    pop = { f: f, el: el, find: '' }; btn.setAttribute('aria-expanded', 'true');
    if (f.filter.kind === 'list' && !VALS[f.id]) values(f).then(function (v) { VALS[f.id] = v; if (pop && pop.f === f) fill(true); });
    fill(true);
    el.addEventListener('input', function (e: any) { if (e.target.className === 'dxf-s') { pop.find = e.target.value; fill(false); var s: any = el.querySelector('.dxf-s'); if (s) { s.focus(); s.setSelectionRange(s.value.length, s.value.length); } } });
    el.addEventListener('change', function (e: any) {
      var t = e.target, c = chosen(f), i = t.getAttribute('data-val');
      if (t.hasAttribute('data-all')) { choose(f, { vals: [] }); return fill(false, '[data-all]'); }
      if (i !== null) { var all = listed(f), v = all[+i], has = (c.vals || []).filter(function (x: any) { return String(x) !== String(v); }); choose(f, { vals: t.checked ? has.concat([v]) : has }, true); return fill(false, '[data-val="' + i + '"]'); }
      if ((i = t.getAttribute('data-per')) !== null) choose(f, FL.periods(f.filter, today())[+i].c, true);
    });
    el.addEventListener('click', function (e: any) {
      if (e.target.hasAttribute('data-custom')) { var a = (el.querySelector('[data-from]') as any).value, b = (el.querySelector('[data-to]') as any).value; if (a && b) { choose(f, FL.choice('period', { from: a, to: b })); close(true); } }
      else if (e.detail && e.target.getAttribute('data-per') !== null) setTimeout(function () { close(true); }, 0);      // chosen with the mouse: done; with the arrow keys one goes on
    });
  }
  /** The values as the panel numbers them: those of the data, then chosen ones that are not there now. */
  function listed(f: any) { var all = (VALS[f.id] || []).slice(); (chosen(f).vals || []).forEach(function (v: Value) { if (!all.some(function (x: Value) { return String(x) === String(v); })) all.push(v); }); return all; }
  function fill(first: boolean, focus?: string) {
    if (!pop) return;
    var f = pop.f, el = pop.el, old = el.querySelector('.dxf-l'), top = old ? old.scrollTop : 0;
    el.innerHTML = FL.panel(f.filter, chosen(f), today(), VALS[f.id], fieldOf(f), pop.find);
    var l = el.querySelector('.dxf-l'); if (l) l.scrollTop = top;
    var b = fels[f.id] && fels[f.id].querySelector('.dxf-b'); if (b) { var r = b.getBoundingClientRect(); el.style.minWidth = Math.min(340, Math.max(220, r.width)) + 'px'; var h = el.offsetHeight; el.style.left = Math.max(8, Math.min(r.left, innerWidth - el.offsetWidth - 8)) + 'px'; el.style.top = Math.max(8, r.bottom + 4 + h > innerHeight - 8 && r.top - h - 4 > 8 ? r.top - h - 4 : Math.min(r.bottom + 4, innerHeight - h - 8)) + 'px'; }
    var on = focus ? el.querySelector(focus) : first ? el.querySelector('.dxf-s, input:checked, input') : null; if (on) on.focus({ preventScroll: true });
  }
  function values(f: any): Promise<any> {
    var ask = f.filter.on.filter(function (x: any) { return B.models[x.model]; });
    return Promise.all(ask.map(function (x: any) { return Promise.resolve(o.values ? o.values(x.model, x.col) : []); })).then(function (all) {
      var seen: Dict = {}, out: Value[] = []; all.forEach(function (l) { l.forEach(function (v: Value) { var k = typeof v + v; if (!seen[k]) { seen[k] = 1; out.push(v); } }); }); return FL.sorted(out, fieldOf(f));
    }).catch(function (e) { return { error: (e && e.message) || String(e) }; });
  }

  /** The parameters this chart uses join the sliders of the page. The same name in two charts is one slider. */
  function join(block: Block, F: Fields, S: ViewState) {
    var use = P.used(F, S), names = use.map(function (c) { return c.name.toLowerCase(); });
    Object.keys(B.params).forEach(function (k) { var x = B.params[k]; if (x.by[block.id] && names.indexOf(k) < 0) delete x.by[block.id]; });
    use.forEach(function (c) {
      var k = c.name.toLowerCase(), x = B.params[k];
      if (!x) x = B.params[k] = { c: Object.assign({}, c, { param: Object.assign({}, c.param, { start: P.value(c) }) }), by: {} };
      else if (c.param.min < x.c.param.min || c.param.max > x.c.param.max) x.c.param = Object.assign({}, x.c.param, { min: Math.min(c.param.min, x.c.param.min), max: Math.max(c.param.max, x.c.param.max) });
      x.by[block.id] = 1;
    });
    controls();
  }
  function controls(el?: any) {
    if (el) ctl = el; if (!ctl) return;
    var list = Object.keys(B.params).map(function (k) { return B.params[k]; }).filter(function (x) { return Object.keys(x.by).some(function (id) { return B.els[id] && B.els[id].isConnected !== false; }); }).map(function (x) { return x.c; });
    var key = list.map(function (c) { return [c.name, c.param.min, c.param.max, c.param.step].join('|'); }).join('||'); if (key === shown && !el) return; shown = key;      // the same sliders stay under the hand
    ctl.innerHTML = P.bar(list); ctl.hidden = !list.length;
    P.wire(ctl, function (n) { return (B.params[n.toLowerCase()] || {} as any).c; }, function (c, v, done) {
      var x = B.params[c.name.toLowerCase()]; if (x.c.expr !== P.text(v)) { x.c.expr = P.text(v); Object.keys(x.by).forEach(function (id) { due[id] = 1; }); }
      if (!frame) frame = window.requestAnimationFrame(function () { frame = 0; moved(done); });
      if (done && o.onParam) o.onParam(c.name, x.c.expr);
    });
  }
  /** Charts whose data stays the same follow the hand; one that needs a new answer waits until the hand rests. */
  function moved(now: boolean) {
    clearTimeout(later);
    Object.keys(due).forEach(function (id) { var b = B.blocks[id]; if (!b || !B.els[id]) { delete due[id]; return; } if (now || !(B.res[id] || {}).needs) { delete due[id]; draw(B.els[id], b); } });
    if (Object.keys(due).length) later = setTimeout(function () { moved(true); }, 250);
  }
  /** Another dashboard on the same page: nothing of the last one stays. */
  function reset() { B.blocks = {}; B.els = {}; B.res = {}; B.drill = {}; B.xf = []; B.params = {}; B.filters = []; B.chosen = {}; fels = {}; VALS = {}; HUES = {}; close(); due = {}; shown = ''; if (ctl) { ctl.innerHTML = ''; ctl.hidden = true; } chips(null); }
  /** Pills that can go one level down (or back up) their drill path. */
  function drillButtons(block: Block, F: Fields, S: ViewState) {
    var out: any[] = [], dr = B.drill[block.id] || {};
    W.DRAW.forEach(function (s) {
      S.sh[s].forEach(function (p: any) {
        var f = F[p.f]; if (!f || f.role !== 'd') return;
        if (dr[p.id]) out.push('<button class="dxb-dr" data-up="' + esc(block.id) + '|' + esc(p.id) + '" title="Drill up">↑ ' + esc(F[dr[p.id].from] ? W.fname(F[dr[p.id].from]) : 'Up') + '</button>');
        else if (f.drill && F[f.drill] && (!o.canDrill || o.canDrill(block.view.model, F[f.drill].col))) out.push('<button class="dxb-dr" data-down="' + esc(block.id) + '|' + esc(p.id) + '|' + esc(f.drill) + '" title="Drill down">↓ ' + esc(W.fname(F[f.drill])) + '</button>');
      });
    });
    return out.join('');
  }

  function draw(el: any, block: Block) {
    if (block.filter) return drawFilter(el, block);
    B.els[block.id] = el; B.blocks[block.id] = block;
    el.setAttribute('data-dxb', block.id);
    var model = B.models[block.view && block.view.model];
    if (!model) { el.innerHTML = '<div class="dxb-msg">' + esc(o.noModel || 'The model of this chart is not available to you.') + '</div>'; return; }
    var S = stateOf(block), F = W.fields(model, S), A: any; join(block, F, S);
    var ask = asked(block, F, S), extra = ask.fs.concat(extraFor(block));
    try { A = W.plans(F, S, extra); } catch (e) { el.innerHTML = '<div class="dxb-msg err">' + esc(e.message) + '</div>'; return; }
    if (!A) { el.innerHTML = '<div class="dxb-msg">This view is empty.</div>'; return; }
    var my = B.seq[block.id] = (B.seq[block.id] || 0) + 1;
    if (!el.innerHTML) el.innerHTML = '<div class="dxb-msg">Loading…</div>';
    var one = P.split(F, A.plan.spec), two = A.plan2 && P.split(F, A.plan2.spec);
    Promise.all([o.run(block.view.model, one.ask, block), two ? o.run(block.view.model, two.ask) : null, S.mark === 'areas' && S.map ? Promise.resolve(o.shapes ? o.shapes(S.map) : null).catch(function (e) { return { error: e.message }; }) : undefined]).then(function (r) {
      if (B.seq[block.id] !== my) return;
      var a = W.answer(F, S, A, one.finish(r[0] || []), r[1] && two!.finish(r[1]));
      B.res[block.id] = { lit: r[0] && r[0].highlight, needs: one.needs || !!two && two.needs, F: F, S: S, a: a, ask: ask, o: { today: o.today, extra: extra, kpi: A.kpi, note: a.note, shapes: r[2] === null ? { error: 'The map of this chart is not available here.' } : r[2] } };
      paint(block.id);
    }).catch(function (e) {
      if (B.seq[block.id] !== my) return;
      el.innerHTML = '<div class="dxb-msg err">' + esc((e && e.message) || e) + '</div>';
    });
  }
  /** A value keeps its color when a filter leaves other values out: the order they were first seen in, by chart. */
  function hues(id: string, v: any) {
    var p = v.shelves.color.filter(function (x: any) { return x.kind === 'd'; })[0]; if (!p) return v;
    var k = id + '|' + p.f + '|' + (p.level || ''), seen = HUES[k] || (HUES[k] = []), has: Dict = {}; seen.forEach(function (x: Value) { has[typeof x + x] = 1; });
    v.groups.map(function (g: any) { return g.v[p.id]; }).filter(function (x: Value) { return !has[typeof x + x] && (has[typeof x + x] = 1); }).sort(Q.compare).forEach(function (x: Value) { seen.push(x); });
    v.domains = {}; v.domains[p.id] = seen; return v;
  }
  function paint(id: string) {
    var el = B.els[id], R = B.res[id], block = B.blocks[id], skin = o.skin && o.skin(), k = skin ? skin.size : 1, pal = skin && skin.colors;
    if (!el || !R) return;
    // Larger text is everything in the card for fewer pixels, shown larger: nothing in it loses its room.
    var sized = function (html: string) { return k === 1 ? html : '<div><div class="dxb-z" style="zoom:' + k + '">' + html + '</div></div>'; };
    // What a big number is compared with stands on the number itself; a chart outside a filter says so.
    var said = [R.S.kpi && R.o.kpi ? '' : V.note(R.a.note), R.ask && R.ask.off.length ? V.bare('Not filtered by ' + R.ask.off.join(', ') + '.') : ''].filter(Boolean).join(' ');
    var top = drillButtons(block, R.F, R.S);
    var probe = V.render(hues(id, Object.assign(W.vm(R.F, R.S, R.a.groups, 600, 300, R.o), { grand: R.a.grand, style: styled(block, R), pal: pal })));
    var low = probe.legend && probe.below, hasTop = !!(top || (probe.legend && !low)), foot = 0;
    var cs = getComputedStyle(el), px = function (k: string) { return parseFloat((cs as any)[k]) || 0; };
    var w = Math.max(160, (el.clientWidth - px('paddingLeft') - px('paddingRight')) / k - 6), h = Math.max(90, (el.clientHeight - px('paddingTop') - px('paddingBottom')) / k - (hasTop ? 32 : 4) - (said ? 30 : 0)), under = function (l: string) { return '<div class="dxb-bot">' + l + '</div>'; };
    if (low) { el.innerHTML = sized(under(probe.legend)); foot = Math.min(44, ((el.firstChild && el.firstChild.offsetHeight) || 18) / k) + 4; h = Math.max(90, h - foot); }      // a legend below takes its lines from the drawing
    var v: any = hues(id, W.vm(R.F, R.S, R.a.groups, w, h, R.o)); v.grand = R.a.grand; v.style = styled(block, R); v.pal = pal; v.minPanel = 70;      // a card is small: low charts first, then scroll
    var out = V.render(v);
    R.vm = v; R.marks = out.marks;
    el.innerHTML = sized((hasTop ? '<div class="dxb-top">' + top + '<span style="flex:1"></span>' + (low ? '' : out.legend) + '</div>' : '') + (said ? '<div class="dxb-n" title="' + esc(said) + '">' + esc(said) + '</div>' : '') + '<div class="dxb-c"' + (o.kpiGrow && out.type === 'kpi' ? '' : ' style="max-height:' + (h + 6) + 'px"') + '>' + out.html + '</div>' + (low ? under(out.legend) : ''))
      + (window.DixiPng && B.interactive && out.marks.length ? '<button class="dxb-png" data-png="' + esc(id) + '" title="Download as an image" aria-label="Download as an image">⤓</button>' : '');
    // Big numbers wrap onto more lines on a narrow screen: let their block grow instead of cutting cards off.
    if (o.kpiGrow && out.type === 'kpi') { var sec = el.closest('section'); if (sec) { sec.style.minHeight = sec.style.height; sec.style.height = 'auto'; } }
    var on = B.xf.filter(function (x) { return x.from === id; });
    if (on.length) el.classList.add('dxb-src'); else el.classList.remove('dxb-src');
    if (o.onDrawn) o.onDrawn(id);
  }
  /** The format of a block. A highlight that this person may see comes with the answer to the question, not with the dashboard. */
  function styled(block: Block, R: any) { return block.style && block.style.kept && R.lit !== undefined ? Object.assign({}, block.style, { highlight: R.lit }) : block.style; }
  /** The same answer with another format. */
  function restyle(block: Block) { B.blocks[block.id] = block; paint(block.id); }
  /** What the panel of the Builder can offer for a chart that is drawn: its options and the values in its rows. */
  function look(id: string) { var R = B.res[id]; return R && R.vm ? Object.assign(V.can(R.vm), { shown: R.lit }) : null; }
  function redrawAll(model?: string) { Object.keys(B.blocks).forEach(function (id) { var b = B.blocks[id]; if (B.els[id].isConnected !== false && (!model || (b.view && b.view.model === model))) draw(B.els[id], b); }); if (o.onChange) o.onChange(); }

  /** Click on a mark → cross-filter the other blocks of the same model on the mark's dimension values. */
  function clickMark(id: string, k: number) {
    var R = B.res[id], block = B.blocks[id]; if (!R || !B.interactive) return;
    var g = R.marks && R.marks[k]; if (!g) return;
    var ps = W.pills(R.S).filter(function (p) { return !W.isM(R.F, p) && (p.id in g.v); }), seen: Dict = {};
    var add: Cross[] = [];
    ps.forEach(function (p) {
      var f = R.F[p.f]; if (!f || !f.col) return;
      var key = f.col + '|' + (p.level || ''); if (seen[key]) return; seen[key] = 1;
      add.push({ model: block.view.model, from: id, def: f.row ? W.defOf(R.F, f) : undefined, col: f.col, level: f.type === 'date' ? p.level : undefined, values: [g.v[p.id]], text: W.fname(f) + ': ' + V.said(W.vizPill(R.F, p), g.v[p.id]) });
    });
    if (!add.length) return;
    var same = add.every(function (a) { return B.xf.some(function (x) { return x.from === id && x.col === a.col && JSON.stringify(x.values) === JSON.stringify(a.values); }); })
      && B.xf.filter(function (x) { return x.from === id; }).length === add.length;
    B.xf = B.xf.filter(function (x) { return x.from !== id; });
    if (!same) B.xf = B.xf.concat(add);
    redrawAll(block.view.model);
  }
  function chips(el: any) {
    if (!el) return;
    var moved = changed().length;
    el.innerHTML = (B.xf.length ? '<span class="dxb-chl">Filtered by</span>' + B.xf.map(function (x, i) { return '<span class="dxb-chip">' + esc(x.text) + '<b data-xfrm="' + i + '" title="Remove">✕</b></span>'; }).join('') + '<button class="dxb-clear" data-xfclear="1">Clear</button>' : '') + (moved ? '<button class="dxb-clear" data-dxfreset="1">Reset filters</button>' : '');
    el.hidden = !B.xf.length && !moved;
  }

  function image(id: string, btn: any) {
    var R = B.res[id], el = B.els[id], b = B.blocks[id]; if (!R || !el) return;
    var on = B.xf.filter(function (x) { return x.model === b.view.model && x.from !== id; }).map(function (x) { return x.text; });
    window.DixiPng.save(el.querySelector('.dxb-c'), { title: b.title || V.shown(W.title(R.F, R.S)), sub: W.filterTexts(R.F, R.S).concat(R.ask ? R.ask.text.map(V.bare) : [], on, P.texts(P.used(R.F, R.S))), legend: el.querySelector('.vz-legend'), below: !!el.querySelector('.dxb-bot') }).catch(function (e: any) { btn.title = e.message; btn.textContent = '!'; });
  }
  function onClick(e: any) {
    var t = e.target;
    var rm = t.closest && t.closest('[data-xfrm]');
    var im = t.closest && t.closest('[data-png]');
    var fb = t.closest && t.closest('[data-dxf]'), ff = fb && B.filters.filter(function (f) { return f.id === fb.getAttribute('data-dxf'); })[0];
    if (ff) return open(ff, fb);
    if (pop && !pop.el.contains(t) && t.isConnected !== false) close();
    if (t.closest && t.closest('[data-dxfreset]')) { B.chosen = {}; Object.keys(fels).forEach(function (id) { var f = B.filters.filter(function (x) { return x.id === id; })[0]; if (f) drawFilter(fels[id], f); }); redrawAll(); return; }
    if (im) return image(im.getAttribute('data-png'), im);
    if (rm) { var x = B.xf[+rm.getAttribute('data-xfrm')]; B.xf.splice(+rm.getAttribute('data-xfrm'), 1); redrawAll(x && x.model); return; }
    if (t.closest && t.closest('[data-xfclear]')) { B.xf = []; redrawAll(); return; }
    var dn = t.closest && t.closest('[data-down]');
    if (dn) { var a = dn.getAttribute('data-down').split('|'), R = B.res[a[0]]; B.drill[a[0]] = B.drill[a[0]] || {}; B.drill[a[0]][a[1]] = { from: R ? (W.pills(R.S).concat(R.S.sh.filters).filter(function (p) { return p.id === a[1]; })[0] || {}).f : '', to: a[2] }; B.xf = B.xf.filter(function (x) { return x.from !== a[0]; }); redrawAll(B.blocks[a[0]].view.model); return; }
    var up = t.closest && t.closest('[data-up]');
    if (up) { var u = up.getAttribute('data-up').split('|'); if (B.drill[u[0]]) delete B.drill[u[0]][u[1]]; B.xf = B.xf.filter(function (x) { return x.from !== u[0]; }); redrawAll(B.blocks[u[0]].view.model); return; }
    var mk = t.closest && t.closest('[data-k]');
    if (mk) { var host = mk.closest('[data-dxb]'); if (host) clickMark(host.getAttribute('data-dxb'), +mk.getAttribute('data-k')); }
  }
  function onMove(e: any) {
    var mk = e.target.closest && e.target.closest('[data-k]'), host = mk && mk.closest('[data-dxb]');
    if (!tip) { tip = document.createElement('div'); tip.className = 'dxb-tip'; document.body.appendChild(tip); }
    if (!host) { tip.style.display = 'none'; return; }
    var R = B.res[host.getAttribute('data-dxb')], g = R && R.marks && R.marks[+mk.getAttribute('data-k')];
    if (!g) { tip.style.display = 'none'; return; }
    tip.innerHTML = V.tooltip(R.vm, g) + (B.interactive ? '<span class="dxb-tiph">Click to filter the other charts</span>' : '');
    tip.style.display = 'block'; if (o.skin && o.skin()) tip.style.fontFamily = getComputedStyle(host).fontFamily;
    var x = e.clientX + 14, y = e.clientY + 14, r = tip.getBoundingClientRect();
    if (x + r.width > innerWidth - 8) x = e.clientX - r.width - 10;
    if (y + r.height > innerHeight - 8) y = e.clientY - r.height - 10;
    tip.style.left = x + 'px'; tip.style.top = y + 'px';
  }
  document.addEventListener('click', onClick);
  document.addEventListener('keydown', function (e: any) { if (e.key === 'Escape' && pop) { e.stopPropagation(); close(true); } }, true);
  window.addEventListener('resize', function () { close(); });
  document.addEventListener('mousemove', onMove);
  document.addEventListener('scroll', function () { if (tip) tip.style.display = 'none'; }, true);

  return { draw: draw, reader: reader, repaint: paint, restyle: restyle, look: look, chips: chips, controls: controls, setFilters: setFilters, forget: function (id: string) { delete B.chosen[id]; delete VALS[id]; }, reset: reset, state: B, setInteractive: function (v: any) { B.interactive = !!v; var was = B.xf.length || changed().length; B.chosen = {}; if (!v) B.xf = []; if (was) redrawAll(); } };
}

var CSS = P.CSS + FL.CSS + '.dxb-ctl{margin:0 0 10px;padding:8px 12px;background:var(--surface,#fff);border:1px solid var(--line,#e3e6ef);border-radius:10px}[data-dxb]{position:relative}.dxb-png{position:absolute;right:4px;bottom:4px;width:26px;height:26px;padding:0;border:1px solid var(--line,#e3e6ef);border-radius:6px;background:var(--surface,#fff);color:var(--text,#16123F);cursor:pointer;opacity:0}[data-dxb]:hover .dxb-png,.dxb-png:focus{opacity:1}@media(hover:none){.dxb-png{opacity:.55}}@media print{.dxb-png{display:none}}.dxb-top{display:flex;align-items:center;gap:6px;min-height:24px;margin-bottom:4px;flex-wrap:wrap}.dxb-c{overflow:auto}.dxb-bot{max-height:44px;margin-top:4px;overflow:auto}.dxb-n{font-size:11.5px;line-height:15px;max-height:30px;overflow:hidden;color:var(--muted,#7a849c)}'
  + '.dxb-dr{font:inherit;font-size:11.5px;border:1px solid var(--line,#e3e6ef);background:var(--surface,#fff);color:var(--text,#16123F);border-radius:999px;padding:1px 9px;cursor:pointer}.dxb-dr:hover{border-color:var(--brand,#4C3FE0)}'
  + '.dxb-msg{color:var(--muted,#7a849c);font-size:12.5px;padding:10px 4px}.dxb-msg.err{color:var(--err,#c0392b)}'
  + '.dxb-src{box-shadow:inset 0 0 0 2px var(--brand-soft,#e4e1fc);border-radius:6px}'
  + '.dxb-chips{display:flex;gap:6px;flex-wrap:wrap;align-items:center;margin:0 0 10px}.dxb-chl{font-size:12px;color:var(--muted,#7a849c)}'
  + '.dxb-chip{display:inline-flex;gap:6px;align-items:center;font-size:12px;background:var(--brand-soft,#e4e1fc);color:var(--brand-ink,#2a1f9e);border-radius:999px;padding:2px 10px}.dxb-chip b{cursor:pointer;font-weight:600}'
  + '.dxb-clear{font:inherit;font-size:12px;background:none;border:0;color:var(--brand,#4C3FE0);cursor:pointer;text-decoration:underline}'
  + '.dxb-tip{position:fixed;z-index:3000;pointer-events:none;background:var(--surface,#fff);color:var(--text,#16123F);border:1px solid var(--line,#e3e6ef);border-radius:8px;box-shadow:0 6px 20px rgba(0,0,0,.14);padding:8px 10px;font-size:12px;display:none;min-width:180px}'
  + '.dxb-tip div{display:flex;justify-content:space-between;gap:16px}.dxb-tip span{color:var(--muted,#7a849c)}.dxb-tiph{display:block;margin-top:4px;font-size:11px}';

export = { create, CSS };
