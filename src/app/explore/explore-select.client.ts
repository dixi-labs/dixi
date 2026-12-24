// explore-select.client.ts — picking several marks on the chart: drag a frame around them, or Ctrl-click (on a phone: tap a
// mark → «Select several marks»). A bar under the chart then offers Keep only, Exclude, Group and Compare. What a selection
// means as a filter or a formula is worked out in viz/select.js. Served as _models/pick.js, before canvas.js.
// UI text is English; other languages come from the i18n layer.
(function () {
  'use strict';
  var Q = window.DixiQuery, V = window.DixiViz, W = window.DixiView, P = window.DixiSelect;

  /** h = the canvas: { C, esc, $, $$, modal, toast, post, commit, isM, mk, menu, setFilter, nameTaken, buildFields, groupEditor, explainHtml } */
  window.DIXI_PICK = function (h: any) {
    var C = h.C, esc = h.esc, on: Dict = {}, first: any = null, mode = false, of: any = null, frame: any = null, ended = 0;
    var cv = function () { return C.el && h.$('#xcCanvas', C.el); };

    /** The dimensions of the view as the formula language knows them, one per field and level. */
    function dims() {
      var seen: Dict = {}, res = W.resolver(C.F);
      return W.pills(C.S).filter(function (p: any) {
        var k = p.f + '|' + (p.level || ''); if (!C.F[p.f] || h.isM(p) || seen[k] || !C.res || !(p.id in C.res.plan.di)) return false; seen[k] = 1; return true;
      }).map(function (p: any) {
        var f = C.F[p.f], t = f.type;
        if (f.row && t === 'string') { try { t = Q.info(Q.parse(f.expr, res, { rows: true })).type; } catch (e) { /* said when the formula is used */ } }
        return { p: p, F: f, name: f.label, type: t, level: f.type === 'date' ? p.level || 'day' : '' };
      });
    }
    function valuesOf(g: any, ds: any) { return ds.map(function (d: any) { var v = g.v[d.p.id]; return v === undefined ? null : v; }); }
    function marks(ds: any, set?: any) { return Object.keys(set || on).map(function (k) { return valuesOf((set || on)[k], ds); }); }
    function all(ds: any) { return C.res.truncated ? null : C.res.groups.map(function (g: any) { return valuesOf(g, ds); }); }
    var size = function (set?: any) { return Object.keys(set || on).length; };
    var key = function (g: any) { return P.keyOf(valuesOf(g, dims())); };
    var label = function (d: any, v: any) { return V.said(W.vizPill(C.F, d.p), v); };
    /** «Store 01, Store 04 +3 · Jan 2026». */
    function describe(ds: any, ms: any) {
      return ds.map(function (d: any, i: any) {
        var seen: Dict = {}, ls: any[] = []; ms.forEach(function (m: any) { var l = label(d, m[i]); if (!seen['=' + l]) { seen['=' + l] = 1; ls.push(l); } });
        return ls.slice(0, 4).join(', ') + (ls.length > 4 ? ' +' + (ls.length - 4) : '');
      }).join(' · ');
    }

    function reset() { on = {}; first = null; mode = false; draw(); }
    /** After the chart is drawn: the selection belongs to one answer, and goes with it. */
    function draw() {
      if (of !== C.res) { of = C.res; on = {}; first = null; mode = false; }
      var c = cv(), bar = C.el && h.$('#xcPick', C.el); if (!c || !bar) return;
      var n = size(), f = first ? size(first) : 0;
      c.classList.toggle('picking', !!(n || f));
      if (n || f || c._picked) h.$$('[data-k]', c).forEach(function (el: any) {
        var g = C.MK[+el.getAttribute('data-k')]; el.classList.toggle('pk', picked(g, on)); el.classList.toggle('pa', picked(g, first));
      });
      c._picked = !!(n || f);
      if (!n && !mode) { bar.innerHTML = ''; return; }
      if (first) {
        bar.innerHTML = '<span><b>Group A</b> <span>' + f + (f === 1 ? ' mark' : ' marks') + '</span></span><span>' + (n ? '<b>Group B</b> <span>' + n + (n === 1 ? ' mark' : ' marks') + '</span>' : 'Now select the marks of group B') + '</span>'
          + '<button class="btn sm primary" data-pick="run"' + (n ? '' : ' disabled') + '>Compare</button><button class="btn sm" data-pick="clear">Cancel</button>';
        return;
      }
      var s = sum(), ds = dims(), one = ds.length === 1 && ds[0].type === 'string' && !ds[0].F.def;
      bar.innerHTML = '<span><b>' + n + (n === 1 ? ' mark' : ' marks') + '</b>' + (s ? ' <span class="note">' + esc(s) + '</span>' : '') + '</span>'
        + '<button class="btn sm" data-pick="keep">Keep only</button><button class="btn sm" data-pick="drop">Exclude</button>'
        + (one && n > 1 ? '<button class="btn sm" data-pick="group">Group…</button>' : '')
        + (W.pills(C.S).some(h.isM) ? '<button class="btn sm" data-pick="compare">Compare ▾</button>' : '') + '<button class="btn sm" data-pick="clear" title="Clear the selection (Esc)" aria-label="Clear the selection">✕</button>';
      if (!n) h.$$('[data-pick]:not([data-pick=clear])', bar).forEach(function (b: any) { b.disabled = true; });
    }
    /** The total of the picked marks, for a measure that adds up. */
    function sum() {
      var p = W.pills(C.S).filter(function (q: any) { var f = C.F[q.f]; return h.isM(q) && !q.calc && !q.cmp && !q.over && C.res && q.id in C.res.plan.mi && (f.rows || (f.col && (q.agg || f.agg || 'sum') === 'sum')); })[0];
      if (!p || size() < 2) return '';
      return V.part(W.said(C.F, p)) + ': ' + V.fmt(Object.keys(on).reduce(function (s, k) { return s + (Number(on[k].m[p.id]) || 0); }, 0), V.pfmt(W.vizPill(C.F, p)));
    }
    var can = function () { return !!(C.res && !C.err && dims().length); };
    function toggle(g: any) {                                  // an inner slice of a sunburst (part): the slices around it, all or none
      var gs = g.part || [g], all = gs.every(function (x: any) { return on[key(x)]; });
      gs.forEach(function (x: any) { var k = key(x); if (all) delete on[k]; else if (!first || !first[k]) on[k] = x; }); draw();
    }
    var picked = function (g: any, set: any) { return !!(g && set && (g.part || [g]).every(function (x: any) { return set[key(x)]; })); };

    /* ── the frame ── */
    function touches(el: any, b: any) {
      var r = el.getBoundingClientRect(); if (r.right < b.l || r.left > b.r || r.bottom < b.t || r.top > b.b) return false;
      if (el.tagName !== 'path' || !el.getTotalLength) return el.tagName === 'circle' ? (r.left + r.right) / 2 >= b.l && (r.left + r.right) / 2 <= b.r && (r.top + r.bottom) / 2 >= b.t && (r.top + r.bottom) / 2 <= b.b : true;
      var n = el.getTotalLength(), m = el.getScreenCTM(); if (!m) return false;        // the box around a slice is larger than the slice
      for (var i = 0; i < 24; i++) { var p = el.getPointAtLength(n * i / 24), x = p.x * m.a + p.y * m.c + m.e, y = p.x * m.b + p.y * m.d + m.f; if (x >= b.l && x <= b.r && y >= b.t && y <= b.b) return true; }
      return false;
    }
    function down(e: any) {
      var c = cv(); if (!c || e.button !== 0 || !e.isPrimary || e.pointerType === 'touch' || !c.contains(e.target) || !can()) return;
      if (e.target.closest('button,a,input,select,[data-drill]')) return;
      var r = c.getBoundingClientRect(); if (e.clientX > r.left + c.clientWidth || e.clientY > r.top + c.clientHeight) return;     // the scroll bar
      frame = { id: e.pointerId, x: e.clientX, y: e.clientY, add: e.ctrlKey || e.metaKey || e.shiftKey, el: null };
    }
    function box(e: any) { var r = cv().getBoundingClientRect(), x = Math.max(r.left, Math.min(r.right, e.clientX)), y = Math.max(r.top, Math.min(r.bottom, e.clientY)); return { l: Math.min(x, frame.x), r: Math.max(x, frame.x), t: Math.min(y, frame.y), b: Math.max(y, frame.y) }; }
    function end() { if (frame && frame.el) frame.el.remove(); if (cv()) cv().classList.remove('framing'); frame = null; }
    document.addEventListener('pointermove', function (e) {
      if (!frame || e.pointerId !== frame.id) return;
      if (!cv()) return end();
      if (!frame.el) {
        if (Math.abs(e.clientX - frame.x) + Math.abs(e.clientY - frame.y) < 6) return;
        frame.el = document.createElement('div'); frame.el.className = 'xc-frame'; document.body.appendChild(frame.el); cv().classList.add('framing'); h.still();
        if (window.getSelection) window.getSelection()!.removeAllRanges();
      }
      e.preventDefault(); var b = box(e); frame.el.style.cssText = 'left:' + b.l + 'px;top:' + b.t + 'px;width:' + (b.r - b.l) + 'px;height:' + (b.b - b.t) + 'px';
    });
    document.addEventListener('pointerup', function (e) {
      if (!frame || e.pointerId !== frame.id) return;
      if (!frame.el || !cv()) return end();
      var b = box(e), add = frame.add, hit: Dict = {}; end(); ended = Date.now();
      h.$$('[data-k]', cv()).forEach(function (el: any) { if (!touches(el, b)) return; var g = C.MK[+el.getAttribute('data-k')]; if (g && !g.part) hit[key(g)] = g; });
      if (!add) on = {};
      Object.keys(hit).forEach(function (k) { if (!first || !first[k]) on[k] = hit[k]; });
      draw();
    });
    document.addEventListener('pointercancel', function (e) { if (frame && e.pointerId === frame.id) end(); });

    /** A click on the page. True = it was about the selection. */
    function click(e: any) {
      if (Date.now() - ended < 350) return true;
      var b = e.target.closest('[data-pick]'); if (b) { if (!b.disabled) act(b.getAttribute('data-pick'), b); return true; }
      var c = cv(); if (!c || !c.contains(e.target)) return false;
      var m = e.target.closest('[data-k]'), g = m && C.MK[+m.getAttribute('data-k')], many = e.ctrlKey || e.metaKey || e.shiftKey || mode;
      if (g && many && can()) { h.still(); toggle(g); return true; }
      if (size() && !first) reset();                                  // a plain click starts over, on a mark or beside it
      return false;
    }

    /* ── what to do with them ── */
    function act(k: any, el: any) {
      var ds = dims();
      if (k === 'clear') return reset();
      if (k === 'run') return compare(marks(ds, first), marks(ds));
      if (!size()) return;
      if (k === 'keep' || k === 'drop') return narrow(k, ds);
      if (k === 'group') return h.groupEditor(ds[0].F, null, marks(ds).map(function (m) { return m[0]; }).filter(function (v) { return v !== null && v !== ''; }).map(String));
      if (k === 'compare') {
        var r = el.getBoundingClientRect();
        return h.menu(r.left, r.top - 90, [{ label: 'With everything else in the view', act: function () { compare(marks(ds), null); } },
          { label: 'With another selection…', act: function () { first = on; on = {}; mode = true; draw(); } }]);
      }
    }
    function narrow(k: any, ds: any) {
      var r: any, ms = marks(ds), name = '', expr: any;
      try {
        r = P[k](ms, all(ds), ds);
        if (r.cond) { expr = P.split(r.cond, null, [V.shown('Selected'), V.shown('Not selected')]); Q.parse(expr, W.resolver(C.F), { rows: true }); }
      } catch (e) { return h.toast(e.message); }
      h.commit(function () {
        if (r.lists) return r.lists.forEach(function (l: any) {
          var p = ds[l.d].p, e = k === 'drop' && C.S.sh.filters.filter(function (q: any) { return q.f === p.f && (q.level || '') === (p.level || '') && q.mode === 'out'; })[0];
          if (e) e.vals = e.vals.concat(l.values); else if (k === 'drop') C.S.sh.filters.push(h.mk(p.f, { level: p.level, mode: 'out', vals: l.values })); else h.setFilter(p.f, p.level, { mode: 'in', vals: l.values });
        });
        // Not a block: the marks themselves become a field of the view, which the filter uses. It can be edited like any other.
        var n = 1; var word = V.shown('Selection'); name = word; while (h.nameTaken()(name)) name = word + ' ' + (++n);
        C.S.locals.push({ name: name, expr: expr, format: 'number' }); h.buildFields();
        C.S.sh.filters.push(h.mk('l:' + name, { mode: 'in', vals: [V.shown(k === 'keep' ? 'Selected' : 'Not selected')] }));
      });
      if (name) h.toast('The field ' + V.own('"' + name + '"') + ' holds these marks. The filter uses it.');
    }

    /** a = the marks of group A, b = those of group B, or null: everything else in the view. */
    function compare(a: any, b: any) {
      var ds = dims(), names = b ? ['Group A', 'Group B'] : ['Selected', 'Everything else'], S2 = JSON.parse(JSON.stringify(C.S)), name = 'dixi groups', plan: any, F2;
      var ms = W.pills(C.S).filter(function (p: any) { return h.isM(p) && p.id in C.res.plan.mi; });
      try {
        S2.locals.unshift({ name: name, expr: P.split(P.condition(a, ds), b && P.condition(b, ds), names) });
        Q.parse(S2.locals[0].expr, W.resolver(C.F), { rows: true }); F2 = W.fields(C.model, S2);
        plan = W.specFor(F2, S2, ms);
      } catch (e) { return h.toast(e.message); }
      var rest = all(ds), diff = P.differ(a, b, rest, ds), skip: any[] = [];
      diff.forEach(function (i: any) { skip.push(ds[i].F.col); if (ds[i].F.def && ds[i].F.def.col) skip.push(ds[i].F.def.col); });
      var count = function (n: any) { return n + (n === 1 ? ' mark' : ' marks'); }, nb = b ? b.length : rest ? rest.length - a.length : 0, today = new Date().toISOString().slice(0, 10);
      var open = ds.some(function (d: any, i: any) { return Q.LEVELS.indexOf(d.level) >= 0 && a.concat(b || rest || []).some(function (m: any) { return m[i] && m[i] <= today && Q.shiftLevel(m[i], d.level, 1) > today; }); });
      var note = (nb && nb !== a.length ? 'The groups differ in size: ' + V.part(count(a.length)) + ' and ' + V.part(count(nb)) + '. Totals are compared, not averages.' : ''), late = open ? 'One of the periods is not over yet.' : '';
      h.modal(b ? 'Compare two groups' : 'Compare the selection', '<div class="xc-row"><label>Measure</label><select class="sel" id="xpM">' + ms.map(function (p: any, i: any) { return '<option value="' + i + '">' + esc(W.said(C.F, p)) + '</option>'; }).join('') + '</select></div>'
        + '<p class="note"><b>' + names[0] + '</b>: <span>' + esc(describe(ds, a)) + '</span>' + (b ? '<br><b>' + names[1] + '</b>: <span>' + esc(describe(ds, b)) + '</span>' : '') + '</p>' + (note || late ? '<p class="note"><span>' + note + '</span> <span>' + late + '</span></p>' : '')
        + '<div id="xpOut"><p class="note">Calculating…</p></div>', [{ label: 'Close', pri: 1 }], function (o: any) {
        var run = function () {
          var p = ms[+h.$('#xpM', o).value], out = h.$('#xpOut', o); out.innerHTML = '<p class="note">Calculating…</p>';
          h.post('_models/explain', { id: C.modelId, spec: plan.spec, measure: plan.mi[p.id], by: { col: name }, this: names[0], base: names[1], skip: skip }).then(function (r: any) {
            out.innerHTML = h.explainHtml(r, V.pfmt(W.vizPill(C.F, p)), function (v: any) { return V.part(v); }, true) + (r.additive ? '<p class="note">The percentages are shares of each group.</p>' : '');
          }).catch(function (e: any) { out.innerHTML = '<p class="xc-errbox">' + esc(e.message) + '</p>'; });
        };
        h.$('#xpM', o).addEventListener('change', run);
        o.addEventListener('click', function (e: any) { h.explainClick(e, o); });
        run();
      });
    }
    return { down: down, click: click, draw: draw, reset: reset, active: function () { return !!(size() || first || mode); }, several: function (g: any) { mode = true; on = {}; first = null; toggle(g); }, can: can };
  };
  window.DIXI_PICK.css = '.xc-cv{position:relative}.xc-pick{position:absolute;left:50%;bottom:10px;transform:translateX(-50%);display:flex;flex-wrap:wrap;gap:6px 8px;align-items:center;justify-content:center;width:max-content;max-width:calc(100% - 20px);padding:6px 10px;border:1px solid var(--line);border-radius:10px;background:var(--surface);box-shadow:0 4px 16px rgba(0,0,0,.28);z-index:5;font-size:13px}.xc-pick:empty{display:none}'
    + '.xc-frame{position:fixed;z-index:60;border:1px solid var(--brand);background:var(--brand-soft);opacity:.45;pointer-events:none}.xc-canvas.framing{user-select:none;cursor:crosshair}'
    + '.xc-canvas.picking [data-k]{opacity:.3}.xc-canvas.picking [data-k].pk,.xc-canvas.picking [data-k].pa{opacity:1}.xc-canvas.picking td.pk{outline:2px solid var(--brand);outline-offset:-2px}.xc-canvas.picking td.pa{outline:2px dashed var(--brand);outline-offset:-2px}.xc-canvas.picking svg .pa{stroke:var(--text);stroke-width:1.5;stroke-dasharray:3 2}';
})();
