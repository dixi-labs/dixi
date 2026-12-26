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
 *   b.controls(el)         the sliders of the parameters its charts use: one per name, for all of them (viz/params.ts)
 * Browser only: needs window.DixiQuery, DixiViz, DixiView. */
import type { Calc, Fields, Filter, ViewState } from '../types/view.js';
import type { Dict, Fn } from '../types/core.js';
/** One chart of a dashboard, and what the page gives the board to work with (see above). */
interface Block { id: string; title?: string; view: { model: string; state: any } }
interface BoardOptions { models?: Dict; run: (model: string, spec: any) => Promise<any>; canDrill?: (model: string, col: any) => boolean; shapes?: Fn; today?: string; interactive?: boolean; onChange?: () => void; /** A parameter was set by hand: a page that keeps the dashboard keeps the value. */ onParam?: (name: string, expr: string) => void; kpiGrow?: boolean; noModel?: string }
/** A cross-filter: what was clicked, in which block, on which model. */
interface Cross { model: string; from: string; col: string; level?: string; def?: Calc; values: any[]; text: string }
/** Everything the board remembers, by block: the drill steps, the answers, the elements, the blocks and the number of the last question. */
interface Runtime { models: Dict; xf: Cross[]; drill: Dict<Dict<{ from: string; to: string }>>; res: Dict; els: Dict; blocks: Dict<Block>; seq: Dict<number>; interactive: boolean; /** The parameters of all charts, by name in small letters, and which charts use them. */ params: Dict<{ c: Calc; by: Dict<number> }> }
import V = require('./viz.js');
import W = require('./view.js');
import P = require('./params.js');
function esc(s: any) { return V.esc(s); }

function create(o: BoardOptions) {
  var B: Runtime = { models: o.models || {}, xf: [], drill: {}, res: {}, els: {}, blocks: {}, seq: {}, interactive: o.interactive !== false, params: {} };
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
  function reset() { B.blocks = {}; B.els = {}; B.res = {}; B.drill = {}; B.xf = []; B.params = {}; due = {}; shown = ''; if (ctl) { ctl.innerHTML = ''; ctl.hidden = true; } chips(null); }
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
    B.els[block.id] = el; B.blocks[block.id] = block;
    el.setAttribute('data-dxb', block.id);
    var model = B.models[block.view && block.view.model];
    if (!model) { el.innerHTML = '<div class="dxb-msg">' + esc(o.noModel || 'The model of this chart is not available to you.') + '</div>'; return; }
    var S = stateOf(block), F = W.fields(model, S), A: any; join(block, F, S);
    try { A = W.plans(F, S, extraFor(block)); } catch (e) { el.innerHTML = '<div class="dxb-msg err">' + esc(e.message) + '</div>'; return; }
    if (!A) { el.innerHTML = '<div class="dxb-msg">This view is empty.</div>'; return; }
    var my = B.seq[block.id] = (B.seq[block.id] || 0) + 1;
    if (!el.innerHTML) el.innerHTML = '<div class="dxb-msg">Loading…</div>';
    var one = P.split(F, A.plan.spec), two = A.plan2 && P.split(F, A.plan2.spec);
    Promise.all([o.run(block.view.model, one.ask), two ? o.run(block.view.model, two.ask) : null, S.mark === 'areas' && S.map ? Promise.resolve(o.shapes ? o.shapes(S.map) : null).catch(function (e) { return { error: e.message }; }) : undefined]).then(function (r) {
      if (B.seq[block.id] !== my) return;
      var a = W.answer(F, S, A, one.finish(r[0] || []), r[1] && two!.finish(r[1]));
      B.res[block.id] = { needs: one.needs || !!two && two.needs, F: F, S: S, a: a, o: { today: o.today, extra: extraFor(block), shapes: r[2] === null ? { error: 'The map of this chart is not available here.' } : r[2] } };
      paint(block.id);
    }).catch(function (e) {
      if (B.seq[block.id] !== my) return;
      el.innerHTML = '<div class="dxb-msg err">' + esc((e && e.message) || e) + '</div>';
    });
  }
  function paint(id: string) {
    var el = B.els[id], R = B.res[id], block = B.blocks[id];
    if (!el || !R) return;
    var top = drillButtons(block, R.F, R.S);
    var probe = V.render(Object.assign(W.vm(R.F, R.S, R.a.groups, 600, 300, R.o), { grand: R.a.grand }));
    var hasTop = !!(top || probe.legend);
    var cs = getComputedStyle(el), px = function (k: string) { return parseFloat((cs as any)[k]) || 0; };
    var w = Math.max(160, el.clientWidth - px('paddingLeft') - px('paddingRight') - 6), h = Math.max(90, el.clientHeight - px('paddingTop') - px('paddingBottom') - (hasTop ? 32 : 4) - (R.a.note ? 30 : 0));
    var v = W.vm(R.F, R.S, R.a.groups, w, h, R.o); v.grand = R.a.grand; v.minPanel = 70;      // a card is small: low charts first, then scroll
    var out = V.render(v);
    R.vm = v; R.marks = out.marks;
    el.innerHTML = (hasTop ? '<div class="dxb-top">' + top + '<span style="flex:1"></span>' + out.legend + '</div>' : '') + (R.a.note ? '<div class="dxb-n" title="' + esc(V.note(R.a.note)) + '">' + esc(V.note(R.a.note)) + '</div>' : '') + '<div class="dxb-c" style="max-height:' + (h + 6) + 'px">' + out.html + '</div>'
      + (window.DixiPng && B.interactive && out.marks.length ? '<button class="dxb-png" data-png="' + esc(id) + '" title="Download as an image" aria-label="Download as an image">⤓</button>' : '');
    // Big numbers wrap onto more lines on a narrow screen: let their block grow instead of cutting cards off.
    if (o.kpiGrow && out.type === 'kpi') { var sec = el.closest('section'); if (sec) { sec.style.minHeight = sec.style.height; sec.style.height = 'auto'; } }
    var on = B.xf.filter(function (x) { return x.from === id; });
    if (on.length) el.classList.add('dxb-src'); else el.classList.remove('dxb-src');
  }
  function redrawAll(model?: string) { Object.keys(B.blocks).forEach(function (id) { var b = B.blocks[id]; if (!model || (b.view && b.view.model === model)) draw(B.els[id], b); }); if (o.onChange) o.onChange(); }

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
    el.innerHTML = B.xf.length ? '<span class="dxb-chl">Filtered by</span>' + B.xf.map(function (x, i) { return '<span class="dxb-chip">' + esc(x.text) + '<b data-xfrm="' + i + '" title="Remove">✕</b></span>'; }).join('') + '<button class="dxb-clear" data-xfclear="1">Clear</button>' : '';
    el.hidden = !B.xf.length;
  }

  function image(id: string, btn: any) {
    var R = B.res[id], el = B.els[id], b = B.blocks[id]; if (!R || !el) return;
    var on = B.xf.filter(function (x) { return x.model === b.view.model && x.from !== id; }).map(function (x) { return x.text; });
    window.DixiPng.save(el.querySelector('.dxb-c'), { title: b.title || V.shown(W.title(R.F, R.S)), sub: W.filterTexts(R.F, R.S).concat(on, P.texts(P.used(R.F, R.S))), legend: el.querySelector('.vz-legend') }).catch(function (e: any) { btn.title = e.message; btn.textContent = '!'; });
  }
  function onClick(e: any) {
    var t = e.target;
    var rm = t.closest && t.closest('[data-xfrm]');
    var im = t.closest && t.closest('[data-png]');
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
    tip.style.display = 'block';
    var x = e.clientX + 14, y = e.clientY + 14, r = tip.getBoundingClientRect();
    if (x + r.width > innerWidth - 8) x = e.clientX - r.width - 10;
    if (y + r.height > innerHeight - 8) y = e.clientY - r.height - 10;
    tip.style.left = x + 'px'; tip.style.top = y + 'px';
  }
  document.addEventListener('click', onClick);
  document.addEventListener('mousemove', onMove);
  document.addEventListener('scroll', function () { if (tip) tip.style.display = 'none'; }, true);

  return { draw: draw, repaint: paint, chips: chips, controls: controls, reset: reset, state: B, setInteractive: function (v: any) { B.interactive = !!v; if (!v && B.xf.length) { B.xf = []; redrawAll(); } } };
}

var CSS = P.CSS + '.dxb-ctl{margin:0 0 10px;padding:8px 12px;background:var(--surface,#fff);border:1px solid var(--line,#e3e6ef);border-radius:10px}[data-dxb]{position:relative}.dxb-png{position:absolute;right:4px;bottom:4px;width:26px;height:26px;padding:0;border:1px solid var(--line,#e3e6ef);border-radius:6px;background:var(--surface,#fff);color:var(--text,#16123F);cursor:pointer;opacity:0}[data-dxb]:hover .dxb-png,.dxb-png:focus{opacity:1}@media(hover:none){.dxb-png{opacity:.55}}@media print{.dxb-png{display:none}}.dxb-top{display:flex;align-items:center;gap:6px;min-height:24px;margin-bottom:4px;flex-wrap:wrap}.dxb-c{overflow:auto}.dxb-n{font-size:11.5px;line-height:15px;max-height:30px;overflow:hidden;color:var(--muted,#7a849c)}'
  + '.dxb-dr{font:inherit;font-size:11.5px;border:1px solid var(--line,#e3e6ef);background:var(--surface,#fff);color:var(--text,#16123F);border-radius:999px;padding:1px 9px;cursor:pointer}.dxb-dr:hover{border-color:var(--brand,#4C3FE0)}'
  + '.dxb-msg{color:var(--muted,#7a849c);font-size:12.5px;padding:10px 4px}.dxb-msg.err{color:var(--err,#c0392b)}'
  + '.dxb-src{box-shadow:inset 0 0 0 2px var(--brand-soft,#e4e1fc);border-radius:6px}'
  + '.dxb-chips{display:flex;gap:6px;flex-wrap:wrap;align-items:center;margin:0 0 10px}.dxb-chl{font-size:12px;color:var(--muted,#7a849c)}'
  + '.dxb-chip{display:inline-flex;gap:6px;align-items:center;font-size:12px;background:var(--brand-soft,#e4e1fc);color:var(--brand-ink,#2a1f9e);border-radius:999px;padding:2px 10px}.dxb-chip b{cursor:pointer;font-weight:600}'
  + '.dxb-clear{font:inherit;font-size:12px;background:none;border:0;color:var(--brand,#4C3FE0);cursor:pointer;text-decoration:underline}'
  + '.dxb-tip{position:fixed;z-index:3000;pointer-events:none;background:var(--surface,#fff);color:var(--text,#16123F);border:1px solid var(--line,#e3e6ef);border-radius:8px;box-shadow:0 6px 20px rgba(0,0,0,.14);padding:8px 10px;font-size:12px;display:none;min-width:180px}'
  + '.dxb-tip div{display:flex;justify-content:space-between;gap:16px}.dxb-tip span{color:var(--muted,#7a849c)}.dxb-tiph{display:block;margin-top:4px;font-size:11px}';

export = { create, CSS };
