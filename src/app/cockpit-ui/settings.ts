/* System → Trash, Settings (admins, license, backup, branding, topics). Part of the cockpit page: see index.js. */
  function restoreAdmin(id: any) {
    return post('_trash', { id: id, action: 'restore' })
      .then(function (j: any) { toast(j.message || 'Restored.'); S.sig = ''; return load(); })
      .then(function () { if (S.view === 'trash') renderTrash(); })
      .catch(function (err: any) { toast(err.message, true); });
  }
  function renderTrash() {
    var box = $('#trashWrap'); if (!box) return;
    var ds = S.data.trash || [];
    var adm = !!(S.data.me && S.data.me.isAdmin);
    var dayOf = function (ms: any) { var x = new Date(ms); return ('0' + x.getDate()).slice(-2) + '/' + ('0' + (x.getMonth() + 1)).slice(-2); };
    var nameOf = function (e: any) { var n = knownPerson(e); return n && n.ten ? n.ten : String(e || '').split('@')[0]; };
    box.innerHTML = ds.length
      ? '<div class="card" style="padding:0"><table class="t fit"><thead><tr><th>Name</th><th class="c3" style="width:90px">Type</th><th class="c2" style="width:16%">Deleted by</th><th class="c3" style="width:100px">Deleted on</th><th style="width:100px">Time left</th><th style="width:' + (adm ? 250 : 100) + 'px"></th></tr></thead><tbody>'
        + ds.map(function (x: any) {
          return '<tr><td class="nm"><b>' + esc(x.title) + '</b><br><span class="rid">' + esc(x.ma || x.id) + '</span></td>'
            + '<td class="c3">Report</td><td class="c2" translate="no">' + esc(nameOf(x.by)) + '</td><td class="c3">' + esc(dayOf(x.at)) + '</td>'
            + '<td><span class="ph"><span>Time left</span> </span>' + (x.conLai === 1 ? '1 day' : x.conLai + ' days') + '</td>'
            + '<td class="act"><button class="btn sm" data-racve="' + esc(x.id) + '">Restore</button>'
            + (adm ? ' <button class="btn sm danger" data-racxoa="' + esc(x.id) + '">Delete permanently…</button>' : '') + '</td></tr>';
        }).join('') + '</tbody></table></div>'
        + '<p class="note">Restoring a report also restores its access, row-level security, schedule, share links, versions and data periods. While a report is in Trash, its schedule does not run and its links show that it was deleted.</p>'
      : '<div class="empty">Trash is empty. A deleted report stays here for 30 days.</div>';
  }
  function renderAdmins() {
    var envAdmins = S.data.env.admins || [];
    var addedAdmins = S.data.env.adminThem || [];
    var adminRow = function (e: any, isExtra: boolean) {
      var n = knownPerson(e);
      return '<tr><td class="nm"><b>' + esc(n && n.ten ? n.ten : String(e).split('@')[0]) + '</b>'
        + (n ? '' : ' <span class="badge b-warn">never signed in</span>') + '<div class="note" translate="no">' + esc(e) + '</div></td>'
        + '<td>' + (isExtra ? '<span class="badge b-brand">Built-in</span>' : '<span class="badge b-mute">Added in Dixi</span>') + '</td>'
        + '<td class="act">' + (isExtra ? '' : '<button class="btn sm danger" data-adxoa="' + esc(e) + '">Remove admin</button>') + '</td></tr>';
    };
    $('#admWrap').innerHTML = '<div class="card">'
      + '<p class="note" style="margin-top:0">' + (envAdmins.length + addedAdmins.length) + ' people. Admins can manage every report.</p>'
      + '<div><table class="t fit"><thead><tr><th>Person</th><th style="width:140px">Type</th><th style="width:150px"></th></tr></thead><tbody>'
      + envAdmins.map(function (e: any) { return adminRow(e, true); }).join('')
      + addedAdmins.map(function (e: any) { return adminRow(e, false); }).join('')
      + '</tbody></table></div>'
      + '<div class="actions" style="margin-top:12px">'
      + '<input class="btn" style="flex:1;min-width:240px" id="admIn" list="admGoiY" placeholder="Email address at ' + window.DIXI_CFG.org + '">'
      + '<datalist id="admGoiY">' + (S.data.nguoiDaVao || []).map(function (x: any) {
        return '<option value="' + esc(x.email) + '">' + esc(x.ten || '') + '</option>';
      }).join('') + '</datalist>'
      + '<button class="btn primary" id="admThem">Make admin</button></div>'
      + '<p class="note"><b>Built-in</b> admins are defined in <code>ADMIN_EMAILS</code> and cannot be removed here.</p></div>';
  }
  /** Settings: app-wide lists that are not about people. Topics (report kinds before) used to live on the Admins page,
   *  which is about who administers the app — unrelated (UX review 12.12.2026). */
  // ── Version (Settings) and «Powered by Dixi» state.
  function licenseCard() {
    var v = S.data.env.ver || {};
    return '<div class="card"><h3>About</h3>'
      + '<p style="margin-top:0">Dixi ' + esc(v.version || '') + (v.commit ? ' (' + esc(v.commit) + ')' : '') + ' · open source under the GNU AGPL-3.0</p>'
      + extAbout()
      + '<p class="note" style="margin-bottom:0">"Powered by Dixi" is shown on report pages and in emails. To hide it, set DIXI_POWERED_BY=off in .env.</p></div>';
  }
  // Installed extensions (extensions.js): the edition and lines they add to About, and their own Settings cards. Empty when none is installed.
  function extInfo() { return (S.data.env.ext && S.data.env.ext.info) || []; }
  function extAbout() {
    return extInfo().map(function (i: any) {
      return (i.edition ? '<p style="margin-bottom:0"><b>' + esc(i.edition) + '</b></p>' : '')
        + (i.lines || []).map(function (l: any) { return '<p class="note" style="margin-bottom:0">' + esc(l) + '</p>'; }).join('');
    }).join('');
  }
  function extCards() {
    return ((S.data.env.ext && S.data.env.ext.cards) || []).map(function (c: any) {
      return '<div class="card"' + (c.id ? ' id="ext-' + esc(c.id) + '"' : '') + '>' + (c.title ? '<h3>' + esc(c.title) + '</h3>' : '') + c.html + '</div>';
    }).join('');
  }
  function fmtDay(s: any) { var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || '')); return m ? m[3] + '/' + m[2] + '/' + m[1] : String(s || ''); }
  function licenseWarning() {
    var box = $('#licNote');
    if (!box) return;
    if (S.data && S.data.me.isDemo) {                    // the live demo: nothing about licenses or updates, only what this place is
      if (box.dataset.demo) return;
      var copy = window.DIXI_CFG.tryUrl;
      box.dataset.demo = '1'; box.className = 'demo-note'; box.hidden = false;
      box.innerHTML = '<span><b>Live demo.</b> You see Dixi as an admin does. Changes are locked, and the demo resets itself.</span>'
        + (copy ? '<a class="btn" href="' + esc(copy) + '" target="_top">Get a free admin copy</a>' : '');
      return;
    }
    var msg = '';
    // An installed extension may show a notice here (info().notice), for example a license about to end.
    extInfo().forEach(function (i: any) { if (!msg && i.notice) msg = i.notice; });
    var up = S.data && S.data.env.update;
    // A newer version: one line for admins, with what changed and how to upgrade (docs/customer/install.md → Upgrade).
    if (!msg && up && localStorage.getItem('dixi-update-seen') !== up.version) {
      box.hidden = false;
      box.innerHTML = 'Dixi ' + esc(up.version) + ' is available (current version: ' + esc(up.current) + ').' + (up.notes ? ' ' + esc(up.notes) : '')
        + (up.url && /^https:\/\//.test(up.url) ? ' <a href="' + esc(up.url) + '" target="_blank" rel="noopener">Release notes</a>' : '')
        + ' <button class="lk" id="upSeen">Dismiss</button>';
      return;
    }
    box.hidden = !msg;
    box.innerHTML = msg ? esc(msg) : '';
  }
  function drawBackup() {
    fetch('_backup/list').then(readJson).then(function (d: any) {
      var el = $('#bkCard'); if (!el || d.error) return;
      var kb = function (n: any) { return n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB'; };
      var last = d.last ? (d.last.ok ? '<span class="badge b-ok">OK</span>' : '<span class="badge b-err">Failed</span> <span class="note">' + esc(d.last.error) + '</span>') : '<span class="note">None</span>';
      S.bkHtml = '<h3>Backups</h3>'
        + (d.managed ? '<p class="note" style="margin-top:0">This installation is backed up for you every night. Those backups do not use your storage.</p><p class="note">To keep your own copy, select Back up now, then Download. Only the latest copy is kept here, and it uses your storage. Saved connection passwords must be entered again if you restore this copy elsewhere.</p>'
          : '<p class="note" style="margin-top:0">' + (d.enabled ? 'The entire data folder is backed up every night at ' + esc(d.at) + '. The last ' + d.keep + ' backups are retained on this server.' : 'Automatic backups are off (DIXI_BACKUP=0).')
        + (d.offsite && d.offsite.configured
          ? ' Each backup is also copied to <code>' + esc(d.offsite.where) + '</code>.'
          : ' <b>Backups are stored only on this server.</b> To copy each backup to S3-compatible storage, set <code>DIXI_BACKUP_S3_*</code> in <code>.env</code>. Otherwise, download a backup periodically.')
        + ' Store <code>DIXI_SECRET_KEY</code> from <code>.env</code> in a password manager. Saved connection passwords cannot be recovered without it.</p>')
        + '<p>Last backup: ' + last + (d.last && d.last.ok ? ' <span class="note">' + esc(shortTime(d.last.at)) + '</span>' : '')
        + (d.last && d.last.offsite ? ' · off-site ' + (d.last.offsite.ok ? '<span class="badge b-ok">copied</span>' : '<span class="badge b-err">failed</span> <span class="note">' + esc(d.last.offsite.error) + '</span>') : '') + ' <button class="btn sm" id="bkRun"' + (d.running ? ' disabled' : '') + '>' + (d.running ? 'Running…' : 'Back up now') + '</button></p>'
        + (d.backups.length ? '<div style="overflow-x:auto"><table class="t"><thead><tr><th>File</th><th>Size</th><th></th></tr></thead><tbody>'
          + d.backups.map(function (b: any) { return '<tr><td><code>' + esc(b.file) + '</code></td><td>' + kb(b.bytes) + '</td><td style="text-align:right"><a class="btn sm" href="_backup/download?f=' + encodeURIComponent(b.file) + '">Download</a></td></tr>'; }).join('')
          + '</tbody></table></div>' : '');
      el.innerHTML = S.bkHtml;
    }).catch(function () { /* backups not available */ });
  }
  // ── Settings → Branding (branding.js): name, organization, colour, top bar, logo, favicon. Its own card OUTSIDE
  // #setWrap, which redraws whenever /_cockpit changes — a redraw must not wipe a half-filled form.
  function drawBranding() {
    var el = $('#brWrap'); if (!el) return;
    if (!S.data || !S.data.me || !S.data.me.isAdmin) { el.hidden = true; return; }
    el.hidden = false;
    fetch('_branding').then(readJson).then(function (d: any) {
      if (d.error) { el.innerHTML = '<h3>Branding</h3><p class="note">' + esc(d.error) + '</p>'; return; }
      var v = d.saved, df = d.defaults, images: Dict = {};   // moi: images picked or removed, not saved yet
      var imageHtml = function (src: any, nameOf: string) { return src ? '<img src="' + esc(src) + '" alt="' + nameOf + '" class="br-img">' : '<span class="note">' + (nameOf === 'Favicon' ? (df.kitFavicon ? 'Built-in' : 'None') : (df.kitLogo ? 'Built-in logo' : 'App name as text')) + '</span>'; };
      el.innerHTML = '<h3>Branding</h3>'
        + '<p class="note" style="margin-top:0">Name, color and logo shown in the top bar, the browser tab, sharing, emails and forms. '
        + 'Settings are preserved during upgrades. Empty fields use the default.</p>'
        + '<style>.br-g{display:grid;grid-template-columns:150px 1fr;gap:10px 14px;align-items:center;max-width:720px}.br-g>label{font-weight:600}'
        + '.br-g input[type=text]{height:34px;border:1px solid var(--line);border-radius:8px;padding:0 10px;background:var(--surface);width:100%;max-width:360px}'
        + '.br-row{display:flex;gap:8px;align-items:center;flex-wrap:wrap}.br-img{height:30px;max-width:200px;object-fit:contain;background:var(--surface-2);border:1px solid var(--line);border-radius:6px;padding:3px}'
        + '#brPick{width:40px;height:34px;padding:2px;border:1px solid var(--line);border-radius:8px;background:var(--surface);cursor:pointer}'
        + '.br-hint{grid-column:2;margin-top:-6px}@media (max-width:640px){.br-g{grid-template-columns:1fr;gap:4px 0}.br-g>label{margin-top:8px}.br-hint{grid-column:auto;margin-top:0}}</style>'
        + '<div class="br-g">'
        + '<label for="brName">App name</label><input type="text" id="brName" maxlength="40" value="' + esc(v.name) + '" placeholder="' + esc(df.name) + '">'
        + '<label for="brOrg">Organization</label><div><input type="text" id="brOrg" maxlength="60" value="' + esc(v.org) + '" placeholder="' + esc(df.org) + '">'
        + '<div class="note">Shown in "Everyone at …" when sharing.</div></div>'
        + '<label for="brColor">Main color</label><div class="br-row"><input type="color" id="brPick" value="' + esc(v.color || '#344fa2') + '" aria-label="Select a color">'
        + '<input type="text" id="brColor" maxlength="7" style="width:110px" value="' + esc(v.color) + '" placeholder="Default"></div>'
        + '<label for="brHeader">Top bar</label><select class="btn" id="brHeader" style="max-width:220px">'
        + [['', 'Default'], ['color', 'Main color'], ['dark', 'Dark'], ['light', 'Light']].map(function (o) { return '<option value="' + o[0] + '"' + (v.header === o[0] ? ' selected' : '') + '>' + o[1] + '</option>'; }).join('')
        + '</select><div class="note br-hint">Select a background that contrasts with the logo.</div>'
        + '<label>Logo</label><div class="br-row"><span id="brLogoV">' + imageHtml(v.logo, 'Logo') + '</span>'
        + '<label class="btn sm" style="cursor:pointer">Choose…<input type="file" id="brLogoF" accept="image/svg+xml,image/png,image/jpeg,image/webp" hidden></label>'
        + '<button class="btn sm" id="brLogoX">Remove</button><span class="note">SVG or PNG, up to ' + d.limits.logoKb + ' KB. Shown 30 px high in the top bar.</span></div>'
        + '<label>Favicon</label><div class="br-row"><span id="brFavV">' + imageHtml(v.favicon, 'Favicon') + '</span>'
        + '<label class="btn sm" style="cursor:pointer">Choose…<input type="file" id="brFavF" accept="image/svg+xml,image/png,image/x-icon,image/vnd.microsoft.icon" hidden></label>'
        + '<button class="btn sm" id="brFavX">Remove</button><span class="note">SVG, PNG or ICO, up to ' + d.limits.iconKb + ' KB.</span></div>'
        + '</div>'
        + '<div class="actions" style="margin-top:14px"><button class="btn primary" id="brSave">Save</button><button class="btn" id="brReset">Reset to default</button>'
        + (v.at ? '<span class="note">Last changed ' + esc(String(v.at).slice(0, 10)) + (v.by ? ' by ' + esc(v.by) : '') + '</span>' : '') + '</div>';
      var colorIn = $('#brColor'), pick = $('#brPick');
      pick.addEventListener('input', function () { colorIn.value = pick.value; });
      colorIn.addEventListener('input', function () { if (/^#[0-9a-fA-F]{6}$/.test(colorIn.value.trim())) pick.value = colorIn.value.trim().toLowerCase(); });
      var readImage = function (inp: any, key: string, box: any, nameOf: string, kb: any) {
        inp.addEventListener('change', function () {
          var f = inp.files && inp.files[0]; if (!f) return;
          if (f.size > kb * 1024) { toast(nameOf + ' exceeds ' + kb + ' KB.', true); inp.value = ''; return; }
          var rd = new FileReader();
          rd.onload = function () { images[key] = String(rd.result); box.innerHTML = imageHtml(images[key], nameOf); };
          rd.readAsDataURL(f);
        });
      };
      readImage($('#brLogoF'), 'logo', $('#brLogoV'), 'Logo', d.limits.logoKb);
      readImage($('#brFavF'), 'favicon', $('#brFavV'), 'Favicon', d.limits.iconKb);
      $('#brLogoX').addEventListener('click', function () { images.logo = ''; $('#brLogoV').innerHTML = imageHtml('', 'Logo'); });
      $('#brFavX').addEventListener('click', function () { images.favicon = ''; $('#brFavV').innerHTML = imageHtml('', 'Favicon'); });
      var afterSave = function (msg: string) { toast(msg); setTimeout(function () { location.reload(); }, 700); };
      $('#brSave').addEventListener('click', function () {
        var b: Dict = { name: $('#brName').value, org: $('#brOrg').value, color: colorIn.value.trim().toLowerCase(), header: $('#brHeader').value };
        Object.keys(images).forEach(function (k) { b[k] = images[k]; });
        $('#brSave').disabled = true;
        post('_branding', b).then(function () { afterSave('Branding saved.'); }).catch(function (e: any) { toast(e.message, true); $('#brSave').disabled = false; });
      });
      $('#brReset').addEventListener('click', function () {
        if (!confirm('Reset the name, color, logo and favicon to the defaults?')) return;
        post('_branding/reset', {}).then(function () { afterSave('Branding reset to the default.'); }).catch(function (e: any) { toast(e.message, true); });
      });
    }).catch(function () { el.hidden = true; });
  }
  // ── Settings → Design of reports (system/design.ts): the DESIGN.md an AI reads and dashboards are drawn with. Its own card, for the same
  // reason as the one of Branding. Nothing counts before Save: a file, a start or a change is checked by the server and shown first.
  function drawDesign() {
    var el = $('#dsWrap'); if (!el) return;
    if (!S.data || !S.data.me || !S.data.me.isAdmin) { el.hidden = true; return; }
    var page = function (g: any, colors: string[], name: string) {                                                        // g, colors: hex values the server read
      var high = [34, 22, 28, 15, 25, 18];
      return '<figure class="ds-p"><div style="background:' + esc(g.bg) + '"><div style="background:' + esc(g.card) + ';border:1px solid ' + esc(g.line) + ';color:' + esc(g.text) + '">'
        + '<span style="color:' + esc(g.muted) + '">Net sales</span><b style="color:' + esc(g.ink) + '" translate="no">$1.24M</b><span class="ds-b" aria-hidden="true">'
        + colors.map(function (c, i) { return '<i style="background:' + esc(c) + ';height:' + high[i % 6] + 'px"></i>'; }).join('') + '</span></div></div><figcaption>' + name + '</figcaption></figure>';
    };
    fetch('_branding/design').then(readJson).then(function (d: any) {
      if (d.error) { el.hidden = true; return; }
      el.hidden = false; var kept = d.text, timer: any = 0, turn = 0;
      el.innerHTML = '<style>#dsWrap [hidden]{display:none!important}.ds-v{display:flex;gap:12px;flex-wrap:wrap;margin:12px 0}.ds-p{margin:0;flex:0 1 260px;min-width:200px}.ds-p>div{padding:12px;border-radius:10px;border:1px solid var(--line)}.ds-p>div>div{padding:12px 14px;border-radius:10px;font-size:12.5px}'
        + '.ds-p b{display:block;font-size:22px;margin:2px 0 8px}.ds-b{display:flex;gap:6px;align-items:flex-end;height:34px}.ds-b i{flex:1;border-radius:3px 3px 0 0}.ds-p figcaption{font-size:12px;color:var(--muted);margin-top:4px}'
        + '#dsText{width:100%;height:260px;box-sizing:border-box;font:12.5px/1.5 ui-monospace,Consolas,monospace;border:1px solid var(--line);border-radius:8px;padding:10px;background:var(--surface);color:var(--text);resize:vertical}.ds-l{margin:8px 0;padding-left:18px;font-size:13px}.ds-l li{margin:3px 0}.ds-l .bad{color:var(--err)}</style>'
        + '<h3>Design of reports</h3><p class="note" style="margin-top:0">A DESIGN.md says how reports look: colors, letters, spaces and rules. An AI reads it before it builds a page, '
        + 'and dashboards and reports take its colors when their look is "Company". Use a file of your own, or start from a look of Dixi and change it.</p>'
        + '<div class="actions"><label class="btn" style="cursor:pointer">Upload a file…<input type="file" id="dsFile" accept=".md,.markdown,.txt,text/markdown,text/plain" hidden></label>'
        + '<label class="note" for="dsStart">or start from</label><select class="btn" id="dsStart"><option value="">Choose…</option>' + (d.main ? '<option value="company">Your main color</option>' : '')
        + d.looks.map(function (l: any) { return '<option value="' + esc(l.id) + '">' + esc(l.name) + '</option>'; }).join('') + '</select></div>'
        + '<div id="dsBody" hidden><div id="dsView"></div><label for="dsText" style="display:block;font-weight:600;margin:0 0 6px">Text of DESIGN.md</label><textarea id="dsText" spellcheck="false" translate="no"></textarea>'
        + '<div class="actions" style="margin-top:12px"><button class="btn primary" id="dsSave" disabled>Save</button><button class="btn" id="dsUndo" hidden>Discard changes</button>'
        + '<a class="btn" id="dsGet" href="_branding/design.md">Download</a><button class="btn danger" id="dsDrop">Remove…</button>'
        + '<span class="note" id="dsWhen"></span></div></div>';
      var text = $('#dsText'), view = function (x: any) {
        $('#dsView').innerHTML = (x.preview ? '<div class="ds-v">' + page(x.preview.light, x.preview.colors, 'Light') + page(x.preview.dark, x.preview.colors, 'Dark') + '</div>' : '')
          + '<ul class="ds-l">' + (x.problems || []).map(function (s: string) { return '<li class="bad">' + esc(s) + '</li>'; }).join('') + (x.notes || []).map(function (s: string) { return '<li>' + esc(s) + '</li>'; }).join('') + '</ul>';
      };
      var buttons = function (ok: boolean) {
        var changed = text.value.trim() !== kept.trim(); $('#dsSave').disabled = !changed || !ok || !text.value.trim(); $('#dsUndo').hidden = !changed; $('#dsGet').hidden = $('#dsDrop').hidden = !kept; $('#dsBody').hidden = !kept && !changed;
        $('#dsWhen').textContent = changed ? 'Not saved yet.' : d.at ? 'Last changed ' + String(d.at).slice(0, 10) + (d.by ? ' by ' + d.by : '') : '';
      };
      var check = function () {
        var mine = ++turn; buttons(false); if (!text.value.trim()) { $('#dsView').innerHTML = ''; return; }
        post('_branding/design/check', { text: text.value }).then(function (x: any) { if (mine !== turn) return; view(x); buttons(true); })
          .catch(function (e: any) { if (mine !== turn) return; view({ problems: [e.message] }); buttons(false); });
      };
      var fill = function (s: string) { text.value = s; check(); };
      if (kept) { text.value = kept; view(d); } buttons(true);
      text.addEventListener('input', function () { clearTimeout(timer); turn++; buttons(false); timer = setTimeout(check, 500); });
      var mayReplace = function () { return text.value.trim() === kept.trim() || confirm('Replace the text that is not saved yet?'); };
      $('#dsFile').addEventListener('change', function (e: any) {
        var file = e.target.files && e.target.files[0]; e.target.value = ''; if (!file) return;
        if (file.size > d.maxKb * 1024 * 2) return toast('The file exceeds ' + d.maxKb + ' KB.', true);
        if (mayReplace()) file.text().then(fill);
      });
      $('#dsStart').addEventListener('change', function (e: any) {
        var id = e.target.value; e.target.value = ''; if (!id || !mayReplace()) return;
        fetch('_branding/design.md?look=' + encodeURIComponent(id)).then(function (r) { if (!r.ok) throw new Error('This look could not be read.'); return r.text(); }).then(fill).catch(function (x) { toast(x.message, true); });
      });
      $('#dsUndo').addEventListener('click', function () { clearTimeout(timer); turn++; text.value = kept; view(kept ? d : {}); buttons(true); });
      $('#dsSave').addEventListener('click', function () {
        $('#dsSave').disabled = true;
        post('_branding/design', { text: text.value }).then(function (x: any) { d = x; kept = x.text; text.value = kept; view(x); buttons(true); toast('Design saved.'); }).catch(function (e: any) { toast(e.message, true); buttons(true); });
      });
      $('#dsDrop').addEventListener('click', function () {
        if (!confirm('Remove the DESIGN.md? Dashboards with the look "Company" go back to your main color.')) return;
        post('_branding/design', { remove: true }).then(function () { toast('Design removed.'); drawDesign(); }).catch(function (e: any) { toast(e.message, true); });
      });
    }).catch(function () { el.hidden = true; });
  }
  function renderSettings() {
    if (!$('#setWrap') || !S.data) return;
    var topics = topicsOf((S.data.reports || []).filter(function (r: any) { return !r.isPreview; }));
    $('#setWrap').innerHTML = (S.data.me.isDemo ? '' : licenseCard() + extCards()) + '<div class="card" id="bkCard">' + (S.bkHtml || '<h3>Backups</h3><p class="note">Loading…</p>') + '</div>'
      + '<div class="card" id="apCard"><h3>Approvals</h3><p class="note">Loading…</p></div>'
      // ── Topics: one exists while an item has it, so there is nothing to add here, only to rename or remove everywhere.
      + '<div class="card"><h3>Topics</h3>'
      + '<p class="note" style="margin-top:0">To set the topic of a report or an app, click ✎ next to its name in Manage.</p>'
      + (topics.length ? '<div><table class="t fit"><thead><tr><th>Topic</th><th style="width:24%">In use</th><th style="width:170px"></th></tr></thead><tbody>'
        + topics.map(function (x) {
          return '<tr><td class="nm"><b translate="no">' + esc(x.name) + '</b></td><td class="note">' + x.n + (x.n === 1 ? ' item' : ' items') + '</td>'
            + '<td class="act"><div class="actions" style="justify-content:flex-end;flex-wrap:nowrap"><button class="btn sm" data-topicren="' + esc(x.name) + '">Rename</button>'
            + '<button class="btn sm danger" data-topicdel="' + esc(x.name) + '">Remove</button></div></td></tr>';
        }).join('') + '</tbody></table></div>' : '<p class="note">No topics.</p>')
      + '</div>';
    drawApprovals();
  }

  function openDrawer(id: any, tab?: any) {
    // Opening another report does NOT keep the previous report's form (see the note in renderDrawer).
    if (S.keepFor !== id) S.keepFor = null;
    S.cur = id; S.tab = tab || 'data';
    if (S.tab === 'ver' || S.tab === 'log') S.tab = 'hist';
    S.qDenMo = null; Q.st = '';
    var r = rep(id);
    S.ds = r && r.quyen ? r.quyen.map(function (g: any) { return { kieu: g.kieu, id: g.id, vai: g.vai, den: g.den || '', boi: g.boi || '', luc: g.luc || 0 }; }) : [];
    confirmOrigin();
    S.quyenV = (r && r.quyenV) || '';
    renderDrawer();
    $('#drawer').classList.add('on'); $('#scrim').classList.add('on');
  }
  function closeDrawer(skippedText?: boolean) {
    if (!skippedText && grantsChanged()) {
      return confirmBox('<h3>Unsaved access changes</h3>'
        + '<p class="note">Close without saving? Your changes will be lost.</p>',
        function () { closeDrawer(true); }, 'Discard changes');
    }
    S.cur = null; S.dsGoc = undefined;
    $('#drawer').classList.remove('on'); $('#scrim').classList.remove('on');
  }
