// format.client.ts — the Format panel of the Dashboard Builder: how ONE chart looks. It stands on the right of a wide window and at
// the bottom of a narrow one, and follows the selection. Served as format.client.js, before builder.js, which calls DIXI_FORMAT.make(h).
// Which options a chart has, and what may be stored: viz/style.ts. The panel shows those and nothing else.
(function () {
  'use strict';
  var Y = window.DixiStyle, own = function (s: any): string { return window.DixiViz ? window.DixiViz.own(String(s)) : String(s); };      // own: a name of the data, which the language layer leaves alone
  var AUTO = 'Automatic', GROUPS: [string, string[]][] = [['Emphasis', ['highlight', 'line']], ['Labels', ['labels', 'legend']], ['Numbers', ['numbers', 'decimals', 'prefix', 'unit']],
    ['Axis', ['grid', 'axis', 'from']], ['Color', ['color']]];
  var NAME: Dict = { highlight: 'Highlight', line: 'Reference line', labels: 'Value labels', legend: 'Legend', numbers: 'Numbers', decimals: 'Decimals', prefix: 'Prefix', unit: 'Unit', grid: 'Grid lines', axis: 'Axis title', from: 'Axis starts', color: 'Main color' };
  var WORD: Dict = { auto: AUTO, on: 'On', off: 'Off', top: 'Top', bottom: 'Bottom', full: 'Full', compact: 'Compact (K, M, B)', zero: 'At zero', fit: 'Fit the data' };
  var HINT: Dict = { prefix: 'e.g. €', unit: 'e.g. pcs', axis: 'e.g. Net sales' };

  /** h = { el, esc, toast, block() → the selected chart or null, look(b) → { kind, options, values: [{ v, name }] } or null while it is not
   *  drawn yet, set(b, style, field?) = keep a style and draw it, shut() = the panel was closed } */
  function make(h: any) {
    var el = h.el, esc = h.esc, open = false, built = '', copied: Dict | null = null;
    var q = function (s: string): any { return el.querySelector(s); };
    var styleOf = function (b: any): Dict { return b && b.style || {}; };
    /** The highlight on the screen: this person's own, or the one that came with the answer (explore/models.ts, marked). */
    var lit = function (b: any, look: any): string | null { var s = styleOf(b); return s.highlight !== undefined ? s.highlight : s.kept ? look && look.shown !== undefined ? look.shown : null : ''; };

    /** A chart of percents keeps 0.5 and a person types 50. Only such a chart has decimals and no prefix (viz/style.ts, can). */
    var pct = function (o: Dict) { return o.decimals && !o.prefix; };

    /* ── the controls ── */
    function select(k: string, list: [any, string][]) { return '<label class="fld">' + NAME[k] + '<select data-f="' + k + '">' + list.map(function (x) { return '<option value="' + esc(x[0]) + '">' + esc(x[1]) + '</option>'; }).join('') + '</select></label>'; }
    function input(k: string, name: string, most: number, hint: string) { return '<label class="fld">' + name + '<input data-f="' + k + '" maxlength="' + most + '" placeholder="' + esc(hint) + '" autocomplete="off"></label>'; }
    function control(k: string, list: any, look: any, b: any): string {
      if (k === 'highlight') {
        var now = lit(b, look), vals: [any, string][] = look.values.map(function (x: any) { return ['=' + x.v, own(x.name)]; });
        if (now && !vals.some(function (x) { return x[0] === '=' + now; })) vals.unshift(['=' + now, own(now) + ' (not in the data now)']);
        return select(k, ([['', 'None']] as [any, string][]).concat(now === null ? [['?', 'A value you do not see']] : [], vals));
      }
      if (k === 'line') return '<div class="fmt-two"><label class="fld">' + (pct(look.options) ? 'Reference line (%)' : 'Reference line') + '<input data-f="line.value" type="number" step="any" placeholder="Value"></label>' + input('line.label', 'Label of the line', Y.LABEL, 'e.g. Target') + '</div>';
      if (k === 'grid') return '<label class="tick"><input type="checkbox" data-f="grid"><span>Grid lines</span></label>';
      if (k === 'color') return '<div class="fld" role="radiogroup" aria-label="Main color"><span>Main color</span><div class="fmt-colors">' + [['', AUTO]].concat(colors(b)).map(function (c: any) {
        return '<label title="' + esc(c[1]) + '"><input type="radio" name="fmtColor" data-f="color" value="' + c[0] + '" aria-label="' + esc(c[1]) + '"><i' + (c[0] ? ' style="background:' + c[0] + '"' : ' class="auto"') + '></i></label>'; }).join('') + '</div></div>';
      if (Y.TEXT[k]) return input(k, NAME[k], Y.TEXT[k][1], HINT[k]);
      return select(k, list.map(function (x: any) { return [x, x === 0 || typeof x === 'number' ? String(x) : WORD[x]]; }));
    }
    /** The colors of the theme of the dashboard, and one that came with an import or from AI. */
    function colors(b: any): [string, string][] { var c = styleOf(b).color, l: [string, string][] = h.colors().slice(); if (c && !l.some(function (x: any) { return x[0] === c; })) l.push([c, c]); return l; }

    /** Write the panel again when the chart or its options are others, and bring the controls up to date. */
    function refresh() {
      if (!open) return;
      var b = h.block(), look = b && h.look(b), opts = look && look.options, has = opts && Object.keys(opts).length;
      var key = JSON.stringify([b && b.id, b && h.name(b), look && [look.kind, opts, look.values], b && [lit(b, look), styleOf(b).color], h.colors(), !!copied]);
      if (key !== built) {
        var a: any = document.activeElement, at = a && el.contains(a) ? a.getAttribute('data-f') || a.getAttribute('data-do') : ''; built = key;
        el.innerHTML = '<div class="fmt-h"><div><h2>Format</h2><p>' + (b ? esc(own(h.name(b))) : 'No chart is selected') + '</p></div><button type="button" class="btn sm" data-do="close" aria-label="Close" title="Close (Esc)">✕</button></div><div class="fmt-b">'
          + (!b ? '<p class="note">Select a chart to format it.</p>' : !opts ? '<p class="note">This chart shows no data here, so its format cannot be changed now.</p>' : !has ? '<p class="note">This block has no format.</p>'
            : GROUPS.map(function (g) { var ks = g[1].filter(function (k) { return opts[k]; }); return ks.length ? '<fieldset><legend>' + g[0] + '</legend>' + ks.map(function (k) { return control(k, opts[k], look, b); }).join('') + '</fieldset>' : ''; }).join(''))
          + '</div>' + (has ? '<div class="fmt-f"><button type="button" class="btn sm" data-do="reset">Reset</button><button type="button" class="btn sm" data-do="copy">Copy format</button><button type="button" class="btn sm" data-do="paste"' + (copied ? '' : ' disabled title="Copy the format of a chart first"') + '>Paste format</button></div>' : '');
        if (at) { var back = q('[data-f="' + at + '"]' + (at === 'color' ? ':checked' : '')) || q('[data-do="' + at + '"]') || q('[data-do=close]'); if (back) back.focus({ preventScroll: true }); }
      }
      if (!has) return;
      var s = styleOf(b), now = lit(b, look);
      [].forEach.call(el.querySelectorAll('[data-f]'), function (c: any) {
        var k = c.dataset.f, v = k === 'highlight' ? now === null ? '?' : now ? '=' + now : '' : k === 'line.value' ? s.line ? pct(opts) ? Number((s.line.value * 100).toPrecision(12)) : s.line.value : '' : k === 'line.label' ? s.line && s.line.label || '' : s[k];
        if (c.type === 'checkbox') c.checked = v !== false; else if (c.type === 'radio') c.checked = c.value === (v || '');
        else if (c.tagName === 'SELECT') c.value = String(v === undefined ? opts[k] === true ? '' : opts[k][0] : v);
        else if (c !== document.activeElement && !c.getAttribute('aria-invalid') || c.was !== b.id) { c.value = v === undefined ? '' : v; wrong(c, ''); }      // what is being typed is left alone
        c.was = b.id;
        if (k === 'line.label') c.disabled = !s.line;
      });
      q('[data-do=reset]').disabled = !Object.keys(s).length; q('[data-do=copy]').disabled = !Object.keys(s).filter(function (k) { return k !== 'kept'; }).length;
      note(s, opts);
    }
    /** What the person should know about a choice, in a line under it. */
    function note(s: Dict, opts: Dict) {
      [['from', opts.from && s.from === 'fit' ? 'The axis does not start at zero: differences look larger than they are.' : ''],
        ['color', opts.color && s.color && window.DixiLook.hard(s.color) ? 'This shade is hard to see on a ' + window.DixiLook.hard(s.color) + ' card, so the nearest one that reads well is drawn.' : '']].forEach(function (x: any) {
        var c = q('[data-f="' + x[0] + '"]'), f = c && c.closest('.fld'), n = f && f.querySelector('.fmt-n'); if (!f) return;
        if (!x[1]) { if (n) n.remove(); return; }
        if (!n) { n = document.createElement('span'); n.className = 'fmt-n'; f.appendChild(n); } n.textContent = x[1];
      });
    }
    function wrong(c: any, text: string) {
      var f = c.closest('.fld'), e = f.querySelector('.fmt-e');
      if (!text) { c.removeAttribute('aria-invalid'); if (e) e.remove(); return; }
      if (!e) { e = document.createElement('span'); e.className = 'fmt-e'; e.setAttribute('role', 'alert'); f.appendChild(e); } if (e.textContent !== text) e.textContent = text; c.setAttribute('aria-invalid', 'true');
    }

    /* ── a change ── */
    function change(c: any) {
      var b = h.block(), k = c.dataset.f, s = Object.assign({}, styleOf(b)), v = c.value, text = c.tagName === 'INPUT' && !/^(checkbox|radio)$/.test(c.type); if (!b) return;
      if (k === 'highlight') { if (v === '?') return; delete s.kept; if (v) s.highlight = v.slice(1); else delete s.highlight; }
      else if (k === 'line.value') { if (v === '' && !c.validity.badInput) delete s.line; else s.line = Object.assign({}, s.line, { value: v === '' ? NaN : pct(h.look(b).options) ? Number((Number(v) / 100).toPrecision(12)) : Number(v) }); }
      else if (k === 'line.label') s.line = Object.assign({}, s.line, { label: v });
      else if (k === 'grid') s.grid = c.checked;
      else if (k === 'decimals') s.decimals = v === 'auto' ? v : Number(v);
      else s[k] = v;
      var kept = s.kept; delete s.kept;
      try { s = Y.clean(s) || {}; } catch (e) { return wrong(c, e.message); }                  // the chart keeps what it had until this is right
      if (text) wrong(c, ''); if (kept) s.kept = kept;
      h.set(b, s, text ? 'format:' + k + ':' + b.id : ''); refresh();
    }
    /** The copied format on another chart: what this one has no option for is left out, and the message says so. */
    function paste(b: any) {
      var look = h.look(b), s: Dict = {}, out: string[] = []; if (!copied || !look) return;
      Object.keys(copied).forEach(function (k) {
        var l = look.options[k], v = copied![k];
        if (!l || (l !== true && l.indexOf(v) < 0) || (k === 'highlight' && !look.values.some(function (x: any) { return x.v === v; }))) out.push(k); else s[k] = v;
      });
      if (!Object.keys(s).length) return h.toast('Nothing was pasted: this chart has none of the options that were copied.', true);
      h.set(b, s, ''); refresh();
      h.toast('Format pasted.' + (out.length ? ' Left out, because this chart cannot show it: ' + out.map(function (k) { return NAME[k]; }).join(', ') + '.' : ''), false, true);
    }
    el.addEventListener('input', function (e: any) { if (e.target.dataset.f && e.target.tagName === 'INPUT') change(e.target); });
    el.addEventListener('change', function (e: any) { if (e.target.dataset.f && e.target.tagName === 'SELECT') change(e.target); });
    el.addEventListener('focusout', function (e: any) { if (e.target.getAttribute('aria-invalid') && !el.contains(e.relatedTarget)) { wrong(e.target, ''); e.target.was = ''; setTimeout(refresh, 0); } });      // left half written: the field shows again what the chart has
    el.addEventListener('click', function (e: any) {
      var d = e.target.closest('[data-do]'), b = h.block(); if (!d) return;
      if (d.dataset.do === 'close') return shut();
      if (!b) return;
      if (d.dataset.do === 'reset') { h.set(b, {}, ''); refresh(); h.toast('Format of ' + own('"' + h.name(b) + '"') + ' is back to automatic.', false, true); }
      if (d.dataset.do === 'copy') { copied = Object.assign({}, styleOf(b)); delete copied.kept; refresh(); h.toast('Format copied. Select another chart, then click "Paste format".'); }
      if (d.dataset.do === 'paste') paste(b);
    });
    el.addEventListener('keydown', function (e: any) { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); shut(); } });
    function show() { open = true; el.hidden = false; built = ''; refresh(); var c = q('.fmt-b [data-f]') || q('[data-do=close]'); if (c) c.focus({ preventScroll: true }); }
    function shut(quiet?: boolean) { if (!open) return; open = false; el.hidden = true; el.textContent = ''; built = ''; h.shut(quiet); }
    return { show: show, shut: shut, refresh: refresh, isOpen: function () { return open; } };
  }
  window.DIXI_FORMAT = { make: make };
})();
