/* Access → Reports: who can open each report, its share links, and who would see it empty. Part of the cockpit page: see index.js. */
  function renderMine() {
    var mine = (S.data.reports || []).filter(function (r: any) { return r.canManage; });
    $('#mineList').innerHTML = mine.length ? sortRows(mine).map(rowHtml).join('') : '<div class="empty">You do not manage any reports.</div>';
    $('#mineNote').textContent = '';
  }
  /** The reports whose access this person decides: all of them for an admin, their own for a report owner. */
  function ownReports() { return ((S.data || {}).reports || []).filter(function (r: any) { return r.canOwn && !r.isPreview && r.quyen; }); }
  /** Share links of those reports. Empty when an admin of the server switched links off (DIXI_SHARE=0). */
  function loadLinks(fresh?: boolean): Promise<any> {
    if (S.links && !fresh) return Promise.resolve(S.links);
    if (S.data.env.share === false) return Promise.resolve(S.links = { items: [], reports: [], off: true });
    return fetch('_shares').then(okJson).then(function (d: any) { return S.links = d; });
  }
  function linksOf(id: any) { return ((S.links || {}).items || []).filter(function (l: any) { return l.report === id; }); }
  /** Opening the tab reads the links and the row limits again; the list itself comes with the page. */
  function renderReportsTab() {
    var box = $('#aclReports'); if (!box) return;
    accessFrame(box, 'rep', '', 'Search reports', S.acq); drawReports();
    var done = function () { drawReports(); }, err = function (e: any) { toast(e.message, true); };
    loadLinks(true).then(done).catch(err);
    fetch('_access_rows').then(okJson).then(function (d: any) { S.rowsOf = {}; d.reports.forEach(function (r: any) { S.rowsOf[r.id] = r; }); done(); }).catch(err);
  }
  function drawReports() {
    var box = $('#repList'); if (!box) return;
    var q = String(S.acq || '').trim().toLowerCase(), f = S.acf || {}, all = ownReports(), today = S.data.env.today, adm = S.data.me.isAdmin;
    var ownersOfReport = function (r: any) { return r.quyen.filter(function (g: any) { return g.vai === 'chu' && g.kieu !== 'all'; }).map(function (g: any) { var n = g.kieu === 'nhom' ? null : knownPerson(g.id); return g.kieu === 'nhom' ? groupName(g.id) : (n && n.ten) || g.id; }); };
    var active = function (r: any) { return linksOf(r.id).filter(function (l: any) { return l.status === 'active'; }); };
    var is: Record<string, any> = { every: function (r: any) { return r.quyen.some(function (g: any) { return g.kieu === 'all'; }); }, link: function (r: any) { return active(r).length > 0; }, limited: function (r: any) { return !!r.rls; } };
    var owners: any[] = []; all.forEach(function (r: any) { ownersOfReport(r).forEach(function (c: any) { if (owners.indexOf(c) < 0) owners.push(c); }); }); owners.sort();
    var owner = (S.acs || {}).owner || ''; if (owner && owner !== '-' && owners.indexOf(owner) < 0) owner = S.acs.owner = '';
    var count = function (k: string) { return all.filter(is[k]).length; };
    redraw($('#repFlt'), (adm ? accessSelect('owner', 'Owner', [['', 'Any owner']].concat(owners.map(function (o: any) { return [o, o, 1]; }), [['-', 'No owner']])) : '')
      + accessChip('every', 'Everyone', count('every')) + (S.data.env.share === false ? '' : accessChip('link', 'Has link', S.links ? count('link') : '…')) + accessChip('limited', 'Limited rows', count('limited')));
    var ds = all.filter(function (r: any) { var o = ownersOfReport(r); return (!q || (r.title + ' ' + codeOf(r.id) + ' ' + o.join(' ')).toLowerCase().indexOf(q) >= 0) && (!owner || (owner === '-' ? !o.length : o.indexOf(owner) >= 0)) && Object.keys(is).every(function (k) { return !f[k] || is[k](r); }); });
    redraw(box, accessTable([['Report', ''], ['Who can open it', '22%'], ['Share links', '14%', 'c2'], ['Limited by', '16%', 'c3'], ['Would see it empty', '20%', 'c2']], ds.map(function (r: any) {
      var live = r.quyen.filter(function (g: any) { return g.kieu !== 'all' && !(g.den && g.den < today); }), nG = live.filter(function (g: any) { return g.kieu === 'nhom'; }).length, nP = live.length - nG;
      var gone = r.quyen.filter(function (g: any) { return g.den && g.den < today; }).length, o = ownersOfReport(r), L = active(r), x = (S.rowsOf || {})[r.id];
      var next = L.map(function (l: any) { return l.exp; }).sort(function (a: any, b: any) { return a - b; })[0];
      return [accessName('report:' + r.id, r.title, o.length ? '<span>Owner</span>: <span translate="no">' + esc(o.join(', ')) + '</span>' : '<span class="badge b-err">No owner</span>'),
        (is.every(r) ? '<div><span class="badge b-ok">Everyone</span></div>' : '') + '<span class="note">' + [nP ? countOf(nP, 'person', 'people') : '', nG ? countOf(nG, 'group', 'groups') : ''].filter(Boolean).map(function (t) { return '<span>' + t + '</span>'; }).join(' · ') + '</span>' + (gone ? '<div><span class="badge b-warn">' + gone + ' expired</span></div>' : ''),
        !S.links ? '<span class="note">…</span>' : L.length ? '<span>' + L.length + ' active</span><div class="note">next ends ' + esc(fmtD(vnISO(next).slice(0, 10))) + '</div>' : '<span class="note">—</span>',
        x && x.dims.length ? '<span translate="no">' + esc(x.dims.join(', ')) + '</span>' : r.rls ? 'Limited' : '<span class="note">Not limited</span>',
        emptyFor(r, x)];
    }), all.length ? 'No reports match.' : 'No reports.') + (ds.length ? accessCount('rep', countOf(ds.length, 'report', 'reports')) : ''));
  }
  /** Who can open the report and would see nothing in it. */
  function emptyFor(r: any, x: any) {
    if (!r.rls && !x) return '<span class="note">—</span>';
    if (!x) return S.rowsOf ? '<span class="note">—</span>' : '<span class="note">…</span>';
    if (x.locked) return '<span class="badge b-err">Closed</span><div class="note">the package no longer declares the column</div>';
    if (x.stale) return '<span class="badge b-warn">Refresh needed</span><div class="note">the published period is split another way</div>';
    return x.none ? '<span class="badge b-warn">' + x.none + ' of ' + x.viewers + '</span><div class="note" translate="no" title="' + esc(x.names.join(', ')) + '">' + esc(x.names.slice(0, 2).join(', ')) + (x.none > 2 ? ' …' : '') + '</div>' : 'Nobody';
  }

  // ── Share links of one report: a card on its Sharing tab ────────────────────
  var LINK_STATE: Record<string, string> = { expired: 'Expired', revoked: 'Revoked', gone: 'Report deleted', orphaned: 'Owner lost access' };
  function drawLinks() {
    var box = $('#paneLinks'); if (!box || !S.cur) return;
    var all = linksOf(S.cur), old = all.filter(function (l: any) { return l.status !== 'active'; }), list = S.linksAll ? all : all.filter(function (l: any) { return l.status === 'active'; });
    redraw(box, '<h3>Share links</h3><p class="note" style="margin-top:0">Anyone with the link can open the report without signing in until it expires or is revoked.</p>'
      + (!S.links ? '<p class="note"><span class="spin"></span></p>' : list.length ? '<ul class="ac-li">' + list.map(function (l: any) {
        var live = l.status === 'active';
        return '<li><span class="g"><b' + (l.note ? ' translate="no"' : '') + '>' + esc(l.note || 'No note') + '</b>' + (l.scope ? ' <span class="ac-v" translate="no">' + esc(l.scope.join(', ')) + '</span>' : '') + (live ? '' : ' <span class="badge b-mute">' + LINK_STATE[l.status] + '</span>')
          + '<div class="note"><span>' + (l.period ? 'Period ' + esc(fmtD(l.period)) : 'Latest period') + '</span> · <span>' + (live ? 'ends ' : 'ended ') + esc(fmtD(vnISO(l.revokedAt || l.exp).slice(0, 10))) + '</span> · <span>' + countOf(l.opens, 'view', 'views') + '</span> · <span>by ' + esc(l.by) + '</span>'
          + (l.replaced ? '<br>Refreshed after the link was created' : '') + (l.copies ? '<br><span title="Every copy is recorded">Copied ' + l.copies + '× · last by ' + esc(l.lastCopy ? l.lastCopy.by : '') + '</span>' : '') + (l.revokedBy ? '<br>Revoked by ' + esc(l.revokedBy) : '') + '</div></span>'
          + (!live ? '' : '<span class="ac-acts">' + (l.copyable ? '<button type="button" class="btn sm" data-lcopy="' + esc(l.lid) + '">Copy link</button>' : '<span class="note" title="This link was displayed only once, at creation. Revoke it and create a new one.">Shown once</span>') + '<button type="button" class="btn sm danger" data-lrevoke="' + esc(l.lid) + '">Revoke</button></span>') + '</li>';
      }).join('') + '</ul>' : '<p class="note">' + (S.linksAll ? 'No links.' : 'No active links.') + '</p>')
      + '<div class="actions"><button type="button" class="btn sm" data-side="link:' + esc(S.cur) + '">＋ New link</button>' + (old.length ? '<label class="check note"><input type="checkbox" id="lkAll"' + (S.linksAll ? ' checked' : '') + '> Show expired and revoked</label>' : '') + '</div>');
  }
  function copyText(text: string) { return navigator.clipboard && navigator.clipboard.writeText ? navigator.clipboard.writeText(text) : Promise.reject(); }
  function linkUrl(j: any) { return j.url || new URL(j.path, location.href).href; }
  function copyLink(lid: string) {
    var url = post('_shares/copy', { lid: lid }).then(linkUrl);
    // Safari only lets a page write the clipboard inside the click itself: hand it a ClipboardItem whose text is still
    // on its way. Elsewhere (or if that is refused) write the text once it is here; last resort, show it to copy by hand.
    var copied = window.ClipboardItem && navigator.clipboard && navigator.clipboard.write ? navigator.clipboard.write([new ClipboardItem({ 'text/plain': url.then(function (l: any) { return new Blob([l], { type: 'text/plain' }); }) })]) : Promise.reject();
    return copied.catch(function () { return url.then(copyText); }).then(function () { toast('Link copied.'); }, function () { return url.then(function (l: any) { window.prompt('Copy the link:', l); }); })
      .catch(function (e: any) { toast(e.message, true); }).then(function () { return loadLinks(true).then(drawLinks); });
  }
  function revokeLink(lid: string) {
    confirmBox('<h3>Revoke this link?</h3><p class="note">It stops working immediately. This action cannot be undone.</p>', function () {
      post('_shares/revoke', { lid: lid }).then(function () { toast('Link revoked.'); return accessChanged(); }).catch(function (e: any) { toast(e.message, true); });
    }, 'Revoke link');
  }
  function sideLink(report: string) {
    var key = 'link:' + report;
    sideOpen(key, { title: 'New link', body: '<div class="empty"><span class="spin"></span></div>' });
    loadLinks().then(function (d: any) {
      if (SIDE.key !== key) return;
      var reps = d.reports, id = reps.some(function (r: any) { return r.id === report; }) ? report : (reps[0] || {}).id, days = [1, 7, 30, 90, 365].filter(function (n) { return n < d.maxDays; }).concat(d.maxDays);
      if (!reps.length) return sideFill(key, { title: 'New link', body: '<div class="empty">' + (d.off ? 'Share links are turned off.' : 'No reports to share.') + '</div>' });
      SIDE.form = true;
      sideFill(key, { title: 'New link', sub: 'Opens one report without an account, until it ends or is revoked.',
        body: (d.base ? '' : '<div class="callout">DIXI_PUBLIC_URL is not set. Links use the address you opened Dixi with.</div>')
          + '<div class="field"><label for="lkRep">Report</label><select class="sel" id="lkRep">' + reps.map(function (r: any) { return '<option value="' + esc(r.id) + '"' + (r.id === id ? ' selected' : '') + ' translate="no">' + esc(r.title) + '</option>'; }).join('') + '</select></div><div id="lkMore"></div>'
          + '<div class="field"><label for="lkDays">Ends after</label><select class="sel" id="lkDays">' + days.map(function (n) { return '<option value="' + n + '"' + (n === 7 ? ' selected' : '') + '>' + countOf(n, 'day', 'days') + '</option>'; }).join('') + '</select></div>'
          + '<div class="field"><label for="lkNote">Note <span class="note">optional</span></label><input id="lkNote" maxlength="120" placeholder="e.g. Supplier review"></div><p class="ac-err" id="lkErr" role="alert"></p>',
        foot: '<button type="button" class="btn primary" id="lkSave">Create link</button><button type="button" class="btn" data-sideclose>Cancel</button>' });
      var more = function () {
        var r = reps.filter(function (x: any) { return x.id === $('#lkRep').value; })[0];
        $('#lkMore').innerHTML = '<div class="field"><label for="lkPer">Period</label><select class="sel" id="lkPer"><option value="">Latest (follows new periods)</option>' + r.periods.map(function (p: any) { return '<option value="' + esc(p.id) + '">Pinned: ' + esc(p.ten) + '</option>'; }).join('') + '</select></div>'
          + r.rls.map(function (x: any, i: number) { return '<div class="field"><label for="lkS' + i + '"><span>Rows the link shows</span>: <span translate="no">' + esc(x) + '</span></label><input id="lkS' + i + '" data-lks="' + esc(x) + '" maxlength="2000" placeholder="e.g. North, Central, or * for all data"></div>'; }).join('')
          + (r.rls.length ? '<p class="note" style="margin-top:-8px">Only inside what you see yourself.</p>' : '');
      };
      more(); $('#lkRep').onchange = more; $('#lkRep').focus();
      $('#lkSave').onclick = function () {
        var b: Dict = { report: $('#lkRep').value, period: $('#lkPer').value, days: Number($('#lkDays').value), note: $('#lkNote').value.trim() }, fs = $$('[data-lks]'), go = $('#lkSave');
        if (fs.length === 1) b.scope = fs[0].value; else if (fs.length) { b.scope = {}; fs.forEach(function (x) { b.scope[x.dataset.lks] = x.value; }); }
        go.disabled = true; $('#lkErr').textContent = '';
        post('_shares', b).then(function (j: any) {
          var url = linkUrl(j); if (SIDE.key !== key) return accessChanged();
          SIDE.form = false; sideFill(key, { title: 'Link created', sub: '<span>Ends ' + esc(fmtD(vnISO(j.item.exp).slice(0, 10))) + '</span>', body: '<p>' + (j.item.copyable ? 'It can also be copied later, on the Sharing tab of the report.' : 'Copy it now. It is displayed only once.') + '</p><pre class="code" translate="no">' + esc(url) + '</pre>',
            foot: '<button type="button" class="btn primary" id="lkCopy" data-copytext="' + esc(url) + '">Copy link</button><button type="button" class="btn" data-sideclose>Close</button>' });
          $('#lkCopy').focus(); return accessChanged();
        }).catch(function (e: any) { if ($('#lkErr')) { $('#lkErr').textContent = e.message; go.disabled = false; } else toast(e.message, true); });
      };
    }).catch(function (e: any) { sideFill(key, { title: 'New link', body: '<div class="empty">' + esc(e.message) + '</div>' }); });
  }
