// explore-params.client.ts — the parameters of a view in Explore: the line of sliders above the chart, and the dialog that makes one.
// What a parameter is and how one question serves all its values: viz/params.ts. Served as _models/paramdialog.js, before
// canvas.js, which calls DIXI_PARAMS.make(h) with its own helpers. UI text is English; other languages come from the i18n layer.
(function () {
  'use strict';
  var P = window.DixiParams, V = window.DixiViz, Q = window.DixiQuery;

  /** h = { C, esc, modal, toast, menu, commit, taken(field) → is the name taken?, again() = calculate again, kept() = the value stays } */
  function make(h: any) {
    var C = h.C, esc = h.esc, before = '', frame = 0;
    var find = function (n: any) { return P.of(C.S).filter(function (c: any) { return c.name === n; })[0]; };

    function draw(el: any) {
      if (!el) return;
      var list = P.of(C.S), use = P.used(C.F, C.S), idle = list.filter(function (c: any) { return use.indexOf(c) < 0; });
      el.hidden = !list.length;
      el.innerHTML = P.bar(list, function (c: any) { return '<button type="button" class="dxp-m" data-dxpm="' + esc(c.name) + '" title="Edit or delete" aria-label="Edit or delete" aria-haspopup="menu">▾</button>'; })
        + (idle.length ? '<div class="note" style="flex-basis:100%"><span>Not used in this view yet:</span> <span class="notranslate">' + idle.map(function (c: any) { return '[' + esc(c.name) + ']'; }).join(', ') + '</span>. <span>Write the name in a calculated field, e.g.</span> <span class="notranslate">' + esc(example(idle[0])) + '</span></div>' : '');
      P.wire(el, find, moved);
      if (el._m) return; el._m = 1;
      el.addEventListener('click', function (e: any) {
        var b = e.target.closest('[data-dxpm]'), c = b && find(b.getAttribute('data-dxpm')); if (!c) return;
        e.stopPropagation(); var r = b.getBoundingClientRect();
        h.menu(r.left, r.bottom + 4, [{ label: 'Edit…', act: function () { open(c); } }, { label: 'Delete', act: function () { drop(c); } }]);
      });
    }
    /** A formula with a measure of this model, ready to copy. */
    function example(c: any) {
      var k = Object.keys(C.F).filter(function (x) { return C.F[x].role === 'm' && C.F[x].col && !C.F[x].row; })[0], m = k ? 'SUM([' + C.F[k].label + '])' : 'COUNT([…])';
      return c.format === 'pct' ? m + ' * (1 + [' + c.name + '])' : m + ' * [' + c.name + ']';
    }
    function moved(c: any, v: number, done: boolean) {
      if (!before) before = JSON.stringify(C.S);
      var t = P.text(v), same = c.expr === t; c.expr = t;
      if (!same) { cancelAnimationFrame(frame); frame = requestAnimationFrame(h.again); }
      if (done) { if (before !== JSON.stringify(C.S)) h.kept(before); before = ''; }
    }
    function readers(c: any) { return C.S.locals.filter(function (x: any) { return x !== c && x.expr.toLowerCase().indexOf('[' + c.name.toLowerCase() + ']') >= 0; }); }
    function drop(c: any) {
      var r = readers(c); if (r.length) return h.toast('Used by ' + r.map(function (x: any) { return V.own('"' + x.name + '"'); }).join(', ') + '. Remove it from the formula first.');
      h.commit(function () { C.S.locals = C.S.locals.filter(function (x: any) { return x.name !== c.name; }); });
    }

    function open(c?: any) {
      var d = c ? c.param : { min: -0.2, max: 0.2, step: 0.01, start: 0 }, fmt = c ? c.format || 'number' : 'pct', sc = function (f: string) { return f === 'pct' ? 100 : 1; }, show = function (x: number, f: string) { return P.text(x * sc(f)); };
      var box = function (id: string, label: string, v: number) { return '<label class="xc-pf"><span>' + label + '</span><input class="btn" type="number" step="any" id="' + id + '" value="' + show(v, fmt) + '"></label>'; };
      h.modal(c ? 'Edit parameter' : 'Create parameter', '<p class="note" style="margin-top:0">A parameter is a number that a reader of this view can move to ask "what if". Use its name in calculated fields.</p>'
        + '<div class="xc-row"><input class="btn" id="xpn" style="flex:1;text-align:left" maxlength="60" placeholder="Name, e.g. Price change" aria-label="Name" value="' + esc(c ? c.name : '') + '"><select class="sel" id="xpf" aria-label="Number format" title="Number format"><option value="number">Number</option><option value="money">Currency</option><option value="pct">Percent</option></select></div>'
        + '<div class="xc-pfs">' + box('xpa', 'Lowest', d.min) + box('xpb', 'Highest', d.max) + box('xps', 'Step', d.step) + box('xpv', 'Start value', d.start) + '</div><div id="xpe" class="note" style="min-height:18px;margin-top:6px"></div>',
      [{ label: 'Cancel' }, { label: c ? 'Save' : 'Create', pri: 1, act: function (ov: any) {
        var q = function (s: string) { return ov.querySelector(s); }, f = q('#xpf').value, name = q('#xpn').value.trim(), n = function (id: string) { return q(id).value === '' ? NaN : Number(P.text(Number(q(id).value) / sc(f))); };
        var nd = { min: n('#xpa'), max: n('#xpb'), step: n('#xps'), start: n('#xpv') };
        var err = !name ? 'Enter a name.' : /[[\]]/.test(name) ? 'A name cannot contain [ or ].' : h.taken(c && C.F['l:' + c.name])(name) ? 'A field with this name already exists.' : P.check(nd);
        if (err) { q('#xpe').innerHTML = '<span style="color:var(--err)">✕ <span>' + esc(err) + '</span></span>'; return false; }
        h.commit(function () {
          if (!c) return C.S.locals.push({ name: name, expr: P.text(nd.start), format: f, param: nd });
          var x = find(c.name), old = '[' + x.name + ']';
          C.S.locals.forEach(function (y: any) { if (y !== x) y.expr = y.expr.replace(/\[[^\]]*\]/g, function (t: string) { return t.toLowerCase() === old.toLowerCase() ? '[' + name + ']' : t; }); });
          x.expr = P.text(x.param.start === nd.start ? P.clamp(nd, P.value(x)) : nd.start); x.name = name; x.format = f; x.param = nd;
        });
        return true;
      } }], function (ov: any) {
        var s = ov.querySelector('#xpf'), was = fmt; s.value = fmt;
        // 5 stays 5 when percent becomes a number: people think in what they see. Only a new parameter gets a fitting range.
        s.addEventListener('change', function () { if (!c && (was === 'pct') !== (s.value === 'pct')) (s.value === 'pct' ? [-20, 20, 1, 0] : [0, 100, 1, 10]).forEach(function (v, i) { ov.querySelector(['#xpa', '#xpb', '#xps', '#xpv'][i]).value = v; }); was = s.value; });
        ov.querySelector('#xpn').focus();
      });
    }
    /** Is a formula tied to a parameter of this view? The model has none. */
    function tied(expr: string) { try { return Q.usesParam(Q.parse(expr, window.DixiView.resolver(C.F), { rows: true })); } catch (e) { return false; } }
    return { draw: draw, open: open, tied: tied };
  }
  var css = '.xc-params{padding:7px 12px;border-bottom:1px solid var(--line)}.dxp-m{font:inherit;border:0;background:none;color:var(--muted);cursor:pointer;padding:2px 4px;border-radius:5px;margin-left:-6px}.dxp-m:hover{background:var(--surface-2)}'
    + '.xc-pfs{display:grid;grid-template-columns:repeat(4,1fr);gap:8px;margin-top:8px}.xc-pf span{display:block;font-size:12px;color:var(--muted);margin-bottom:3px}.xc-pf input{width:100%;text-align:left}@media (max-width:600px){.xc-pfs{grid-template-columns:repeat(2,1fr)}}';
  window.DIXI_PARAMS = { make: make, css: css };
})();
