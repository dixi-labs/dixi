/* Apps: the card of an app in the Library, and choosing its icon and color. Part of the cockpit page: see index.js. */
  // The icons and colors there are: lib/appicons.ts, sent with the page (DIXI_CFG.appIcons, .appColors).
  /** The square with the icon of an app: a drawing, or the first letter of its name. */
  function appTile(title: any, icon: any, color: any) {
    var cfg = window.DIXI_CFG, shapes = cfg.appIcons[icon], letter = /[\p{L}\p{N}]/u.exec(String(title || ''));
    return '<span class="a-ic" aria-hidden="true" translate="no" style="background:' + (cfg.appColors[color] || 'var(--brand)') + '">'
      + (shapes ? '<svg class="ic" viewBox="0 0 24 24">' + shapes + '</svg>' : esc(letter ? letter[0].toUpperCase() : '?')) + '</span>';
  }
  /** An app is something to open: its name is a link and the link covers the card. What stands beside it says only what is up. */
  function appCard(r: any) {
    var up: string[] = [];
    if (r.topic) up.push('<span translate="no">' + esc(r.topic) + '</span>');
    if (r.phase !== 'san-sang') up.push(phaseBadge(r));
    if (r.error) up.push(errorBadge(r));
    var age = ageBadge(r); if (age) up.push(age);
    var href = openHref(r);
    return '<div class="app-card">' + appTile(r.title, r.icon, r.color)
      + '<div class="a-b">' + (href ? '<a class="a-n" id="open-' + esc(r.id) + '" href="' + href + '" target="_blank" rel="noopener" translate="no">' + esc(r.title) + '</a>' : '<span class="a-n" translate="no">' + esc(r.title) + '</span>')
      + noteMark(r) + (up.length ? '<div class="r-meta">' + up.join('') + '</div>' : '') + periodSelect(r) + '</div>' + moreMenu(r) + '</div>';
  }

  // ── Icon and color, in the ✎ dialog ─────────────────────────────────────────
  // Radio buttons drawn as tiles: Tab goes to the group, the arrow keys go through it.
  function lookPicker(r: any) {
    var cfg = window.DIXI_CFG, name = function (k: string) { return k.charAt(0).toUpperCase() + k.slice(1); };
    var one = function (group: string, value: string, label: string, on: boolean, inside: string) {
      return '<label title="' + esc(label) + '"><input type="radio" name="' + group + '" value="' + esc(value) + '" aria-label="' + esc(label) + '"' + (on ? ' checked' : '') + '>' + inside + '</label>';
    };
    return '<div class="field" id="exLook"' + (isApp(r) ? '' : ' hidden') + '><label>Icon and color</label><div class="look"><span id="exTile"></span><div>'
      + '<div class="look-i" role="radiogroup" aria-label="Icon">' + one('exIcon', '', 'First letter of the name', !r.icon, '<span translate="no">A</span>')
      + Object.keys(cfg.appIcons).map(function (k) { return one('exIcon', k, name(k), r.icon === k, '<span><svg class="ic" viewBox="0 0 24 24">' + cfg.appIcons[k] + '</svg></span>'); }).join('') + '</div>'
      + '<div class="look-c" role="radiogroup" aria-label="Color">'
      // A report has no color yet: when it becomes an app without a choice here, the color follows from its code.
      + Object.keys(cfg.appColors).map(function (k) { return one('exColor', k, name(k), r.color === k, '<span style="background:' + cfg.appColors[k] + '"></span>'); }).join('') + '</div></div></div></div>';
  }
  function chosenLook() {
    var on = function (group: string) { var x = $('#mBox [name=' + group + ']:checked'); return x ? x.value : ''; };
    return { icon: on('exIcon'), color: on('exColor') };
  }
  /** The picker belongs to an app: shown and hidden with the type, and the tile follows the name, the icon and the color. */
  function paintLook() {
    var box = $('#exLook'), c; if (!box) return;
    box.hidden = $('#exType').value !== 'app'; c = chosenLook();
    $('#exTile').innerHTML = appTile($('#exTitle2').value, c.icon, c.color);
  }
