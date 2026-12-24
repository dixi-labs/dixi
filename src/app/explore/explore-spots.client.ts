// explore-spots.client.ts — «Worth a look»: on an empty canvas, the few points of the model that fall outside their own usual
// range (worked out on the server, query/spots.js, within the reader's rows). Open draws the point in its history; Explain
// also opens the Explain dialog on it. Served as _models/spots.js, before canvas.js.
// UI text is English; other languages come from the i18n layer.
(function () {
  'use strict';
  var Q = window.DixiQuery, V = window.DixiViz;

  /** h = the canvas: { C, esc, $, post, commit, blank, mk, nameTaken, buildFields, explain, viewPills, isM } */
  window.DIXI_SPOTS = function (h: any) {
    var C = h.C, esc = h.esc, kept: Dict = {};
    var pct = function (v: any) { return (v * 100).toFixed(1) + '%'; };
    function fmt(s: any) { var F = s.measure && C.F['c:' + s.measure]; return function (v: any) { return V.fmt(v, (F && F.fmt) || 'number'); }; }
    function title(s: any) {
      var at = function (l: string) { return V.said({ level: l }, s.period); }, when = V.part(s.level === 'week' ? 'Week of ' + at('day') : s.level === 'day' ? at('weekday') + ' ' + at('day') : at('month'));
      return s.field ? V.said({}, s.member) + ' · ' + when : when;
    }
    /** What happened, as HTML. The names and numbers of the reader's data stand apart from the words, which are translated. */
    function text(s: any) {
      var f = fmt(s), m = s.measureLabel, own = function (t: any) { return '<b>' + esc((s.measure ? V.own(m) : V.part(m)) + ': ' + V.own(t)) + '</b> '; }, say = function (t: string) { return '<span>' + esc(t) + '</span>'; };
      switch (s.kind) {
        case 'gap': return say('No rows on this day. The same weekday had rows in each of the 8 weeks before.');
        case 'stopped': return say('No rows in this month. Usually ' + V.own(pct(s.lo)) + ' to ' + V.own(pct(s.hi)) + ' of ' + (s.measure ? V.own(m) : V.part(m)) + '.');
        case 'new': return own(pct(s.value)) + say('of the total. No rows in the months before.');
        case 'share': return own(pct(s.value)) + say('of the total, usually ' + pct(s.lo) + ' to ' + pct(s.hi) + '.');
        case 'week': return own(f(s.value)) + say('usually ' + f(s.lo) + ' to ' + f(s.hi) + ' a week.');
        default: return own(f(s.value)) + say('usually ' + f(s.lo) + ' to ' + f(s.hi) + ' on the same weekday.');
      }
    }
    var down = function (s: any) { return s.kind === 'gap' || s.kind === 'stopped' || (s.kind !== 'new' && s.value < s.lo); };

    /** Into the empty canvas. Asked once per model and visit; the server keeps the answer for the others. */
    function draw(cv: any) {
      var el = document.createElement('div'); el.className = 'xc-spots'; cv.appendChild(el);
      var id = C.modelId, k = kept[id]; if (k) return paint(el, k);
      if (!C.model.spots) return;
      kept[id] = { busy: true }; paint(el, kept[id]); load(id, false);
    }
    function load(id: any, fresh: boolean) {
      h.post('_models/spots', { id: id, fresh: fresh || undefined }).then(function (j: any) { kept[id] = j; }, function (e: any) { kept[id] = { error: e.message }; }).then(function () {
        var el = C.el && h.$('.xc-spots', C.el); if (el && C.modelId === id) paint(el, kept[id]);
      });
    }
    function paint(el: any, k: any) {
      if (k.busy) { el.innerHTML = '<p class="note">Looking for unusual points…</p>'; return; }
      if (k.error || k.none || !k.spots) { el.innerHTML = ''; return; }              // no date, too little data, or the source refused: the canvas is as before
      if (!k.spots.length) { el.innerHTML = '<p class="note"><span>No unusual points in the data up to ' + esc(Q.levelLabel(k.asOf, 'day')) + '.</span> <button class="xc-link" data-spotnew="1">Check again</button></p>'; return; }
      el.innerHTML = '<h4>Worth a look</h4><div class="xc-spotg">' + k.spots.map(function (s: any, i: any) {
        var see = s.kind !== 'gap' && s.kind !== 'stopped';
        return '<div class="xc-spot ' + (down(s) ? 'dn' : 'up') + '"><div class="t"><span aria-hidden="true">' + (down(s) ? '▼' : '▲') + '</span> <b>' + esc(title(s)) + '</b></div><div class="d">' + text(s) + '</div>'
          + '<div class="a"><button class="btn sm" data-spot="' + i + '">Open</button>' + (see ? '<button class="btn sm" data-spotx="' + i + '">Explain…</button>' : '') + '</div></div>'; }).join('') + '</div>'
        + '<p class="note"><span>Each point is compared with its own past, up to ' + esc(Q.levelLabel(k.asOf, 'day')) + '. It may have a good reason, such as a promotion or a holiday.</span> <button class="xc-link" data-spotnew="1">Check again</button></p>';
    }
    /** A click on the page. True = it was about these points. */
    function click(e: any) {
      var n = e.target.closest('[data-spotnew]'), o = e.target.closest('[data-spot]'), x = e.target.closest('[data-spotx]'), k = kept[C.modelId];
      if (n) { kept[C.modelId] = { busy: true }; paint(h.$('.xc-spots', C.el), kept[C.modelId]); load(C.modelId, true); return true; }
      if (!o && !x) return false;
      open(k.spots[+(o || x).getAttribute(o ? 'data-spot' : 'data-spotx')], !!x); return true;
    }

    /** The share of one value as a formula: the line then shows what the card says. */
    function shareExpr(s: any) {
      var f = '[' + s.fieldLabel + ']', c = s.member === null ? 'ISNULL(' + f + ')' : f + ' = "' + String(s.member).split('"').join('""') + '"', m = s.measure ? '[' + s.measureLabel + ']' : '1';
      return 'SUM(IF ' + c + ' THEN ' + m + ' ELSE 0 END) / ' + (s.measure ? 'SUM(' + m + ')' : 'SUM(IF ' + c + ' THEN 1 ELSE 1 END)');
    }
    function open(s: any, why: boolean) {
      var share = s.field && !why && s.kind !== 'new', expr = share ? shareExpr(s) : '';
      if (share) { try { Q.parse(expr, h.resolver(), { rows: true }); } catch (e) { share = false; } }             // e.g. a label with a bracket in it
      var old = (Date.now() - Date.parse(s.period)) / 86400000, rel = s.level === 'day' && old <= 29 ? 'l30d' : s.level === 'day' && old <= 60 ? 'l3' : s.level === 'week' && old <= 90 ? 'l6' : 'l12', date: any;
      h.commit(function () {
        var sh = h.blank().sh, name = '', n = 1;
        if (share) {
          var base = (s.member === null ? '(empty)' : String(s.member)).replace(/[[\]]/g, '').slice(0, 60); base = V.shown(V.own(base) + ': share of ' + V.own(s.measureLabel.replace(/[[\]]/g, '').slice(0, 40)));
          var same = C.S.locals.filter(function (l: any) { return l.expr === expr; })[0]; name = same ? same.name : base;
          if (!same) { while (h.nameTaken()(name)) name = base + ' (' + (++n) + ')'; C.S.locals.push({ name: name, expr: expr, format: 'pct' }); h.buildFields(); }
        }
        date = h.mk('c:' + s.date, { level: s.level });
        sh.cols = [date]; sh.rows = [share ? h.mk('l:' + name) : h.mk(s.measure ? 'c:' + s.measure : '#rows')];
        sh.filters = [h.mk('c:' + s.date, { level: undefined, rel: rel })];
        if (s.field && !share) sh.filters.push(h.mk('c:' + s.field, { mode: 'in', vals: [s.member] }));
        C.S.sh = sh; C.S.mark = 'line'; C.S.an = [];
      });
      if (why) C.after = function () {
        var g = C.res.groups.filter(function (x: any) { return x.v[date.id] === s.period; })[0]; if (!g) return;
        // A day is best compared with the same weekday a week before.
        h.explain(g, h.viewPills().filter(function (p: any) { return !h.isM(p) && p.id in g.v; }), s.level === 'day' ? Q.shiftLevel(s.period, 'day', -7) : undefined);
      };
    }
    return { draw: draw, click: click };
  };
  window.DIXI_SPOTS.css = '.xc-spots{width:100%;max-width:860px;margin-top:18px;text-align:left}.xc-spots>.note{text-align:center}.xc-spots h4{margin:0 0 8px;font-size:13.5px;color:var(--text)}.xc-spotg{display:grid;grid-template-columns:repeat(auto-fill,minmax(250px,1fr));gap:8px}'
    + '.xc-spot{border:1px solid var(--line);border-radius:8px;padding:9px 11px;background:var(--surface);display:flex;flex-direction:column;gap:5px;color:var(--text);font-size:13px}.xc-spot .t span{color:var(--ok)}.xc-spot.dn .t span{color:var(--err)}.xc-spot .d{color:var(--muted);flex:1}.xc-spot .d b{font-weight:600;color:var(--text)}.xc-spot .a{display:flex;gap:6px}'
    + '.xc-link{border:0;background:none;color:var(--brand);cursor:pointer;font:inherit;padding:0;text-decoration:underline}.xc-empty.tall{height:auto;min-height:100%;padding:18px 0}';
})();
