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
  /** Where the page may send requests. Which addresses it uses, and whether they work, is asked when the dialog opens. */
  function netField(r: any) {
    return '<div class="field" id="exNet"><label for="exHosts">Allowed addresses</label><input id="exHosts" autocomplete="off" spellcheck="false" placeholder="https://api.example.com" value="' + esc((r.hosts || []).join(', ')) + '"' + (S.data.me.isAdmin ? '' : ' disabled') + '>'
      + '<span class="note">' + (S.data.me.isAdmin ? (isApp(r) ? 'Dixi stops an app from contacting other addresses. Enter the ones this app needs, separated by commas. What people type into the app can be sent there.'
        : 'Dixi stops drafts, and reports that an AI or the dixi command sent, from contacting other addresses. Enter the ones this report needs, separated by commas. The data of the report can be sent there.') : 'Only an admin can allow an address.') + '</span>'
      + '<span class="note" id="exBlocked" role="status" style="display:block;overflow-wrap:anywhere"></span></div>';
  }
  /** → { blocked, open }: addresses the page uses and nobody allowed. Those in `open` work, because a person uploaded the report. */
  function askOutside(id: string) { return fetch('_item/blocked?id=' + encodeURIComponent(id)).then(function (r) { return r.ok ? r.json() : {}; }).then(function (j: any) { return { blocked: j.blocked || [], open: j.open || [] }; }, function () { return { blocked: [], open: [] }; }); }
  function showOutside(id: string) {
    return askOutside(id).then(function (o: any) {
      var box = $('#exBlocked'), names = function (list: any[]) { return '<b translate="no">' + esc(list.join(', ')) + '</b>'; }; if (!box) return;
      if (o.blocked.length) box.innerHTML = 'Blocked now: ' + names(o.blocked);
      else if (o.open.length) box.innerHTML = 'This report uses other addresses: ' + names(o.open) + '. Dixi does not block them, because a person uploaded it or it was published before Dixi blocked addresses in reports. Its data could be sent there.';
    });
  }
  /** After an upload: a page that loads its styles from elsewhere looks broken, and nobody would know why. */
  function tellBlocked(id: string) {
    return askOutside(id).then(function (o: any) { if (o.blocked.length) toast('Dixi blocks addresses this app uses: ' + o.blocked.join(', ') + '. See ✎ in Manage.', true); });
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
