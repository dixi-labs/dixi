// theme.client.ts — the Theme panel of the Dashboard Builder: colors, text and cards of the WHOLE dashboard. It opens in the place of the
// Format panel, which is about one chart. Served as theme.client.js, before builder.js, which calls DIXI_THEME.make(h).
// What a theme can hold, and what it does to a chart and its page: viz/style.ts.
(function () {
  'use strict';
  var Y = window.DixiStyle, L = window.DixiLook;
  var PALS: [string, string, string][] = [['dixi', 'From the look', ''], ['ocean', 'Ocean', ''], ['earth', 'Earth', ''], ['sunset', 'Sunset', ''], ['safe', 'Accessible', 'Color-blind safe'], ['company', 'Company', 'Your brand color']];
  var FONTS: [string, string][] = [['system', 'Same as Dixi'], ['arial', 'Arial'], ['tahoma', 'Tahoma'], ['times', 'Times New Roman']];

  /** h = { el, esc, brand: the color of the organization or '', theme() → the theme or null, set(theme or null) = keep it and draw,
   *  sample(theme) → a small chart in these colors, toast, shut() = the panel was closed } */
  function make(h: any) {
    var el = h.el, esc = h.esc, open = false, F = Y.firm(h.brand), brand = F.color, LOOKS = Object.keys(Y.LOOKS).concat('company');
    var q = function (s: string): any { return el.querySelector(s); };
    /** What is chosen now, the default included. */
    var now = function (k: string): any { var t = h.theme() || {}; return t[k] === undefined ? Y.THEME[k][0] : t[k]; };
    function radio(k: string, v: any, more?: string) { return '<input type="radio" name="theme-' + k + '" data-t="' + k + '" value="' + v + '"' + (more || '') + '>'; }
    function choice(k: string, name: string, list: [any, string][]) {
      return '<div class="fld" role="radiogroup" aria-labelledby="th-' + k + '"><span id="th-' + k + '">' + name + '</span><div class="fmt-seg">' + list.map(function (x) { return '<label>' + radio(k, x[0]) + x[1] + '</label>'; }).join('') + '</div></div>';
    }
    /** Every look: a small page with a chart in it. «Company» needs a DESIGN.md or a main color. */
    function looks() {
      return '<div class="fld" role="radiogroup" aria-labelledby="th-look"><div data-eyes></div><div class="fmt-pals fmt-looks">' + LOOKS.map(function (id: string) {
        var off = id === 'company' && !h.brand, side = now('mode') === 'dark' ? 'dark' : 'light', t = { look: id, mode: side }, g = Y.ground(id, side, F);
        return '<label>' + radio('look', id, (off ? ' disabled' : '') + ' aria-describedby="th-l-' + id + '"') + '<span class="pv" aria-hidden="true" style="background:' + g.card + ';box-shadow:0 0 0 6px ' + g.bg + ',0 0 0 7px ' + g.line + ';' + Y.skin(t, h.brand).ground[side] + '">' + h.sample(t) + '</span>'
          + (id === 'company' ? 'Company' : Y.LOOKS[id].name) + '<small id="th-l-' + id + '">' + (id === 'company' ? off ? 'No design yet' : 'Your design' : Y.LOOKS[id].for) + '</small></label>'; }).join('') + '</div></div>';
    }
    /** Every palette with a chart in it. Without a brand color there is nothing to build the last one from: it says where to set one. */
    function colors() {
      return '<div class="fld" role="radiogroup" aria-labelledby="th-colors"><div class="fmt-pals">' + PALS.map(function (p) {
        var off = p[0] === 'company' && !brand;
        return '<label>' + radio('colors', p[0], (off ? ' disabled' : '') + (p[2] ? ' aria-describedby="th-' + p[0] + '"' : '')) + '<span class="pv" aria-hidden="true">' + h.sample(p[0] === 'dixi' ? { look: now('look') } : { colors: p[0] }) + '</span>' + p[1]
          + (p[2] ? '<small id="th-' + p[0] + '">' + (off ? 'No brand color' : p[2]) + '</small>' : '') + '</label>'; }).join('') + '</div><div data-note></div></div>';
    }
    function build() {
      el.innerHTML = '<div class="fmt-h"><div><h2>Theme</h2><p>For the whole dashboard</p></div><button type="button" class="btn sm" data-do="close" aria-label="Close" title="Close (Esc)">✕</button></div><div class="fmt-b">'
        + '<fieldset><legend id="th-look">Look</legend>' + looks() + choice('mode', 'Light or dark', [['auto', 'Auto'], ['light', 'Light'], ['dark', 'Dark']]) + '<div class="fmt-n">Auto follows the device of the reader. The Builder shows it light.</div>' + '</fieldset>'
        + '<fieldset><legend id="th-colors">Chart colors</legend>' + colors() + '</fieldset>'
        + '<fieldset><legend>Text</legend>' + choice('text', 'Size', [['small', 'Small'], ['medium', 'Medium'], ['large', 'Large']])
        + '<label class="fld">Font<select data-t="font">' + FONTS.map(function (f) { return '<option value="' + f[0] + '">' + esc(f[1]) + '</option>'; }).join('') + '</select></label></fieldset>'
        + '<fieldset><legend>Cards</legend>' + choice('border', 'Border', [['true', 'Border'], ['false', 'No border']]) + choice('corners', 'Corners', [['round', 'Round'], ['square', 'Square']]) + '</fieldset>'
        + '</div><div class="fmt-f"><button type="button" class="btn sm" data-do="reset">Reset</button></div>';
    }
    /** Bring the controls up to date: after a choice, an undo, or another version. */
    function refresh() {
      if (!open) return;
      [].forEach.call(el.querySelectorAll('[data-t]'), function (c: any) { var v = String(now(c.dataset.t)); if (c.type === 'radio') c.checked = c.value === v; else c.value = v; });
      var hard = brand && L.hard(brand), none = now('colors') === 'company' && !brand;
      q('[data-eyes]').innerHTML = '<span class="fmt-n">' + eyes() + '</span>';
      q('[data-note]').innerHTML = now('colors') === 'company' && hard ? '<span class="fmt-n">Your brand color is hard to see on a ' + hard + ' card, so the nearest shade that reads well is drawn.</span>'
        : !brand ? '<span class="fmt-n">' + (none ? 'The brand color was removed, so the Dixi colors are drawn. ' : '') + 'For "Company", an admin sets the main color in Settings → Branding.</span>' : '';
      q('[data-do=reset]').disabled = !h.theme();
    }
    /** Can a color-blind reader tell the chart colors of this theme apart? Worked out from the colors, not promised. */
    function eyes() {
      var six = Y.palette(h.theme(), h.brand), least = 100; six.forEach(function (a: any, i: number) { six.slice(i + 1).forEach(function (b: any) { least = Math.min(least, Y.apart(a[0], b[0])); }); });
      return least >= 8 ? '✓ These chart colors are easy to tell apart for color-blind readers.' : 'Some of these chart colors look alike to a color-blind reader. Colors that stand side by side differ.';
    }
    function change(c: any) {
      var k = c.dataset.t, t = Object.assign({}, h.theme()); t[k] = k === 'border' ? c.value === 'true' : c.value;
      h.set(Y.cleanTheme(t) || null);
      if (k === 'look' || k === 'mode') { var at = q('.fmt-b').scrollTop; build(); refresh(); q('.fmt-b').scrollTop = at; q('[data-t=' + k + ']:checked').focus({ preventScroll: true }); } else refresh();      // the small charts show it too
    }
    el.addEventListener('change', function (e: any) { if (e.target.dataset.t) change(e.target); });
    el.addEventListener('click', function (e: any) {
      var d = e.target.closest('[data-do]'); if (!d) return;
      if (d.dataset.do === 'close') return shut();
      h.set(null); build(); refresh(); q('[data-do=close]').focus(); h.toast('The theme is back to the one of Dixi.', false, true);
    });
    el.addEventListener('keydown', function (e: any) { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); shut(); } });
    function show() { open = true; el.hidden = false; build(); refresh(); q('[data-t=look]:checked').focus({ preventScroll: true }); }
    function shut(quiet?: boolean) { if (!open) return; open = false; el.hidden = true; el.textContent = ''; h.shut(quiet); }
    return { show: show, shut: shut, refresh: refresh, isOpen: function () { return open; } };
  }
  window.DIXI_THEME = { make: make };
})();
