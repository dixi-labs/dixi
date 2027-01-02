/* A report → the side panel: Overview, Sharing, Schedule, History. Part of the cockpit page: see index.js. */
  /** Tabs that have nothing to say about this item: an app without data has no Data tab, and no Schedule tab either unless an e-mail
   *  delivery is set up for it. That one keeps running, so there has to be a place to see and stop it. */
  function tabOff(r: any, t: string) { return !!r && !hasData(r) && (t === 'model' || (t === 'sched' && !r.mails)); }
  function selTab(t: any) {
    if (t === 'ver' || t === 'log') t = 'hist';   // old tab names (links, saved state) → History
    var cur = rep(S.cur); if (tabOff(cur, t)) t = 'data';
    S.tab = t;
    $('#drawer').classList.toggle('wide', t === 'model'); $('#drawer').classList.toggle('full', t === 'model' && !!S.full);
    $('#dFull').hidden = t !== 'model'; $('#dFull').setAttribute('aria-pressed', String(!!S.full)); $('#dFull').title = S.full ? 'Exit full screen' : 'Full screen';
    $$('.tab').forEach(function (b) {
      b.hidden = tabOff(cur, b.dataset.tab);
      b.setAttribute('aria-selected', b.dataset.tab === t ? 'true' : 'false');
      var row = b.parentElement; if (b.dataset.tab === t && row) row.scrollLeft += b.getBoundingClientRect().left - row.getBoundingClientRect().left - 40;   // on a phone the tabs are wider than the screen
    });
    $$('.pane').forEach(function (p) { p.classList.toggle('on', p.dataset.pane === t); });
    if (t === 'act' && S.cur) loadActivity(S.cur);
  }

  function renderDrawer() {
    var r = rep(S.cur); if (!r) { closeDrawer(); return; }
    var d = S.data;
    // Redraw because the state changed: keep what the user was typing. ONLY keep it when the previous draw
    // was this same report too — the previous report's panes are still in the DOM, and without this
    // check, opening another report would show the old report's form on top.
    var canKeep = S.keepFor === S.cur;
    var keepOpen = function (sel: string, read: any) { return canKeep && $(sel) ? read($(sel)) : null; };
    var keep = {
      viewer: $('#viewerIn') ? $('#viewerIn').value : '',
      schLuat: !canKeep ? null : ['Daily', 'Weekly', 'Monthly'].reduce(function (a: Dict, k) {
        if ($('#sch' + k + 'En')) a[k] = { en: $('#sch' + k + 'En').checked, t: readTimes(k) };
        return a;
      }, {}),
      schDows: !canKeep ? null : $$('#schWeekly input[data-dow]').filter(function (i) { return i.checked; }).map(function (i) { return i.dataset.dow; }),
      schDoms: keepOpen('#schDoms', function (e: any) { return e.value; }),
      schKeep: keepOpen('#schKeep input:checked', function (e: any) { return e.value; }),
    };
    $('#dId').textContent = codeOf(r.id);
    $('#dTitle').innerHTML = esc(r.title)
      + (r.canManage ? ' <button class="x-btn" id="suaTen" title="Rename" '
        + 'style="float:none;font-size:13px;color:var(--muted);padding:0 6px;vertical-align:3px">✎</button>' : '');
    $('#dState').innerHTML = r.phase === 'san-sang' ? '' : phaseBadge(r);
    // One line: which period, how fresh, and who to ask. Size, raw data and peak memory are in the Log tab.
    var owners = (r.chu || []);
    var withData = hasData(r);
    $('#dSub').innerHTML = (!withData && r.builtAt ? 'Updated ' + esc(clock(r.builtAt)) + ' on ' + esc(fmtDM(vnISO(r.builtAt).slice(0, 10))) : r.builtAt ? 'Period ' + esc(fmtD(r.activePeriod)) + ' · refreshed ' + esc(clock(r.builtAt)) + ' on ' + esc(fmtDM(vnISO(r.builtAt).slice(0, 10))) : 'Not refreshed') + ' · ' + (owners.length
      ? 'owner <b translate="no">' + owners.map(function (g: any) { return esc(g.kieu === 'nhom' ? groupName(g.id) : String(g.id).split('@')[0]); }).join(', ') + '</b>'
      : '<span class="badge b-warn">no owner</span>' + (r.canOwn ? ' <button class="lnk" id="toiLamChu" title="Assign yourself as the report owner">Assign to me</button>' : ''));
    // The A00x code is just a label for readers. The technical key CANNOT change and is what links, folders on the store and admin
    // commands use: whoever receives «A004 is broken» needs it. One click away, so it does not take a line of every report.
    $('#mm-drawer').innerHTML = '<button data-copytext="' + esc(r.id) + '" title="Used in links and admin commands">Copy technical key <code translate="no">' + esc(r.id) + '</code></button>'
      + '<button data-copytext="' + esc(new URL('r/' + r.id, location.href).href) + '">' + (isApp(r) ? 'Copy app link' : 'Copy report link') + '</button>';

    // ── tab Data & periods
    // The estimate comes from `buildSec` of the latest build run — a REAL number, not a hard-coded
    // sentence. It is a single run, so call it "the latest run", not an average: measured on
    // 03.12.2026, the same report varied by up to 35 % between two runs (pnl 302 → 408 seconds),
    // because the slowest part is waiting for the data store to return numbers, not the app itself.
    var slowBuild = function (s: any) {
      if (!s) return '';
      return s >= 90 ? Math.round(s / 60) + ' min' : Math.round(s) + ' s';
    };
    // `busy` is the state of the WHOLE report, not of one period. Using it to disable the
    // «Run update» button disables the wrong thing: since v78 the engine builds two different periods of
    // the same report AT THE SAME TIME (separate work folder per period, queue lock per id+period pair),
    // and the server only refuses when BOTH report AND period match. So only disable the period that is running.
    // `chay` in the cockpit payload is an ARRAY [{ky, startedAt, peakMb, step}] (the snapshot builds it
    // with Object.keys(...).map), NOT an object keyed by period as in the state. Reading it
    // with Object.keys gives ["0"] — the button never disables and the note shows "period 0".
    var runningKeys = (r.chay || []).map(function (x: any) { return x.ky; });
    var per = (r.periods || []).map(function (p: any) {
      var isAct = p.date === r.activePeriod;
      // The published period cannot be deleted: to delete it, make another period published first.
      return '<tr><td><b>' + esc(periodName(p)) + '</b>' + (isAct ? ' <span class="badge b-ok">' + (r.snap ? 'Published' : 'Latest') + '</span>' : '') + (p.partial ? ' <span class="badge b-warn" title="The source data was incomplete at the time of this run">Partial</span>' : '')
        + (p.lock ? ' <span class="badge b-mute" title="' + esc('Locked by ' + p.lock.by + (p.lock.note ? ': ' + p.lock.note : '')) + '">' + ic('lock') + 'Locked</span>' : '') + '</td>'
        + '<td class="note">' + esc(clock(p.at)) + ' on ' + esc(fmtDM(vnISO(p.at).slice(0, 10))) + (p.text ? '<br>' + esc(p.text.replace(/ · read .*$/, '')) : '') + '</td>'
        + '<td><div class="actions"><a class="btn sm" href="r/' + esc(r.id) + (r.snap || !isAct ? '?period=' + esc(p.date) : '') + (r.canManage ? '#dixi-edit' : '') + '" target="_blank" rel="noopener">Open</a>'
        + (isAct || !r.snap ? '' : '<button class="btn sm" data-setper="' + esc(p.date) + '">Publish</button>')
        + (r.canOwn && !r.isPreview ? '<button class="btn sm" data-khoaky="' + esc(p.date) + '" data-khoa="' + (p.lock ? '' : '1') + '" title="' + (p.lock ? 'Allow this version to be refreshed or removed' : 'Final version: cannot be replaced or removed') + '">' + (p.lock ? 'Unlock' : 'Lock') + '</button>' : '')
        + (p.lock ? '' : isAct
          ? '<button class="btn sm" disabled title="' + (r.snap ? 'Publish another period before deleting this one' : 'The latest data cannot be deleted') + '">Delete</button>'
          : '<button class="btn sm danger" data-delper="' + esc(p.date) + '">Delete</button>')
        + '</div></td></tr>';
    }).join('');
    // Upload a pre-built period — this is about DATA, not code,
    // so it sits right under the period table, not mixed into the Version tab.
    // The two report kinds are updated with completely different things, so they don't share one box:
    // Manual reports take a pre-built .html file, app-built reports take a new CODE PACKAGE.
    var uploadDetails = '';
    var upCard = r.external
      ? !withData && !r.snap ? '<div class="card"><h3>Update this app</h3>'         // no data, so no period to ask for: the file counts from today
        + '<div class="field"><label for="upFile">App file (.html)</label><input type="file" id="upFile" accept=".html,.htm"></div><input type="hidden" id="upPeriod" value="' + esc(d.env.today) + '">'
        + '<p class="note">Replaces the current file.</p><div class="actions"><button class="btn primary" id="upBtn">Upload</button></div><div id="upBox">' + upBoxHtml() + '</div></div>'
      : '<div class="card"><h3>Update this report</h3>'
        + '<div class="grid2"><div class="field"><label>Report file (.html)</label><input type="file" id="upFile" accept=".html,.htm"></div>'
        + '<div class="field"><label>Data period <span class="note">required</span></label>'
        + '<input type="date" id="upPeriod" value="' + esc(String((S.up && S.up.period) || (r.snap ? '' : d.env.today)).slice(0, 10)) + '">'
        + '<span class="note">For a monthly report, select the first day of the month.</span></div></div>'
        + (r.snap ? '<div class="field"><label for="upTime">Time <span class="note">optional</span></label><input type="time" id="upTime" value="' + esc((S.up && S.up.time) || '') + '" style="max-width:160px">'
          + '<span class="note">With a time, the file is a separate version of that day. Without one, there is one file per day.</span></div>'
          + '<label class="check"><input type="checkbox" id="upGhiDe"> Overwrite existing period</label>' : '<p class="note">Replaces the current file.</p>')
        + '<div class="actions"><button class="btn primary" id="upBtn">Upload</button></div>'
        + '<div id="upBox">' + upBoxHtml() + '</div>' + uploadDetails + '</div>'
      : !d.env.mayPackage ? '<div class="card"><h3>Update report package</h3><p class="note" style="margin:0">Only an admin can upload and publish a report package. '
        + 'With a connected AI you can send a change as a draft for an admin to publish.</p></div>'
      : '<div class="card"><h3>' + (isApp(r) ? 'Update app package' : 'Update report package') + '</h3>'
        + '<p class="note" style="margin-top:0">' + (withData ? 'Upload a new package to change calculations or columns. Review the preview, then click Publish.' : 'Upload a new package to change the app. Review the preview, then click Publish.') + '</p>'
        + '<div class="actions" style="margin-bottom:0"><button class="btn primary" data-newpkg="' + esc(r.id) + '">Upload new package</button>'
        + (withData ? '<button class="btn" data-move="' + esc(r.id) + '" title="Compare its numbers with the report it replaces">Compare with the old report</button>' : '') + '</div></div>';

    var liveVersion = '';
    if (r.versions) {
      var versionItems = (r.versions.items || []).filter(function (x: any) { return x.v === r.versions.active; })[0];
      liveVersion = (versionItems && versionItems.specVersion) || (r.versions.active === 'src' ? 'built-in' : r.versions.active);
    }
    var errorBox = r.error ? (function () {
      var friendly = friendlyError(r.error);
      return '<div class="callout" style="background:var(--err-soft);color:var(--err)"><b>Last refresh failed.</b> '
        + (friendly || esc(r.error)) + '</div>';
    })() : '';
    var activateBox = r.choKichHoat
      ? r.error ? '<div class="card"><h3>Preview failed</h3><p class="note" style="margin:0">This draft cannot be published. Correct the package and send it again, or refresh the draft if the source was unavailable.</p></div>'
      : '<div class="card" style="border-color:var(--brand)"><h3>Preview ready</h3>'
        + '<p class="note" style="margin-top:0">Open and review the preview. Publishing makes it the live report.</p>'
        + (d.env.mayPackage ? '<button class="btn primary" id="kichHoatPkg">Publish</button>' : '<p class="note" style="margin:0">An admin publishes it.</p>') + '</div>'
        + (r.canManage ? '<div class="card" id="rvBox"><h3>What this draft changes</h3><p class="note">Loading…</p></div>' : '')
      : '';
    // A new report: an AI goes on from this draft. A draft of a published report is changed from the published version.
    if (r.choKichHoat && r.canManage && !rep(r.id.replace(/-preview$/, ''))) activateBox += '<div class="card"><h3>Continue with AI</h3><p class="note" style="margin-top:0">An AI reads this draft, changes what you ask for and sends the next version of the draft.</p><button class="btn" id="aiDraft">Continue with AI</button></div>';
    // The way to discard a test build. Drawn for EVERY test build, NOT tucked into activateBox:
    // that box only shows while a package awaits publishing, and a broken 0-byte build — the one most
    // worth discarding — often has no pending package. Before 27.11.2026 no button called the
    // `_preview_discard` route, so broken packages stayed forever unless published.
    var dropPreviewBox = r.isPreview && r.mayDiscard
      ? '<div class="card" style="border-color:var(--err)"><h3 style="color:var(--err)">Discard preview</h3>'
        + '<p class="note" style="margin-top:0">Deletes this preview. The published report is not affected.</p>'
        + '<button class="btn danger" id="boPreview">Discard preview…</button></div>'
      : '';
    // Take the report away: print / PDF and the data as Excel (the file this person may open — RLS included).
    var getHtml = r.ready && !r.isPreview
      ? '<div class="card"><h3>Export</h3><div class="actions" style="margin:0">'
        + '<a class="btn" href="r/' + encodeURIComponent(r.id) + '" target="_blank" rel="noopener">' + (isApp(r) ? 'Open app' : 'Open report') + '</a>'
        + '<a class="btn" href="r/' + encodeURIComponent(r.id) + '?print=1" target="_blank" rel="noopener" title="Opens the report and the print dialog. Select Save as PDF to create a PDF file.">Print / PDF</a>'
        + (withData ? '<button class="btn" type="button" data-xlsx="' + esc(r.id) + '" title="Report data, one sheet per dataset">Download data (Excel)</button>' : '')
        + '</div></div>'
      : '';
    $('#paneData').innerHTML = activateBox + errorBox + getHtml + (r.external
      ? '<div class="card"><h3>' + (withData ? 'Data source' : 'About') + '</h3>'
        + (r.ghiChu ? '<div class="callout"><b>Note:</b> ' + esc(r.ghiChu) + '</div>' : '')
      + '<div class="actions" style="margin-bottom:0"><button class="btn" id="suaExt">Edit name and note</button></div></div>'
      // An app that is only its page: publishing or going back to a version builds it. The button is for a build that failed.
      : !withData ? '<div class="card"><h3>Page</h3><p class="note" style="margin-top:0">Package version <b>' + esc(liveVersion || '—') + '</b>. This app declares no data source, so there is nothing to refresh.</p>'
        + '<div class="actions" style="margin-bottom:0"><button class="btn" id="buildAgain"' + (runningKeys.length ? ' disabled' : '') + '>Build again</button></div></div>'
      : '<div class="card"><h3>Refresh data</h3>'
      + '<p class="note" style="margin-top:0">'
      + (r.buildSec
        ? 'Last run took <b>' + slowBuild(r.buildSec) + '</b> (period ' + esc(fmtD(r.builtFor)) + ')'
          + (r.dataMb ? ', ' + r.dataMb + ' MB of data' : '') + '.'
        : r.builtAt ? 'Last run: ' + esc(clockText(r.builtAt)) + ' (period ' + esc(fmtD(r.builtFor)) + ').' : 'No runs recorded.') + '</p>'
      + '<p class="note">Package version <b>' + esc(liveVersion || '—') + '</b></p>'
      + '<div class="actions"><button class="btn primary" id="runBtn"'
      + (runningKeys.indexOf(d.env.today) >= 0 ? ' disabled' : '') + '>Refresh…</button></div>'
      + (r.backfill ? '<p class="note">Past dates: <b>' + r.backfill.done + ' / ' + r.backfill.total + '</b>'
        + (r.backfill.running ? ' · ' + esc(fmtD(r.backfill.current)) + ' <button class="btn sm" data-bfdung="1">Stop</button>' : r.backfill.error ? ' · ' + esc(r.backfill.error) : ' · done')
        + (r.backfill.fail ? ' · <span style="color:var(--err)">' + r.backfill.fail + ' failed</span>' : '') + '</p>' : '')
      + (runningKeys.length ? '<p class="note">Refreshing period ' + runningKeys.map(fmtD).join(', ')
        + '. You can refresh another period at the same time.</p>' : '')
      + '</div>')
      // An app without data keeps its files in History; the periods show here only while there is something to choose or to turn off.
      + (!withData && !r.snap && (r.periods || []).length < 2 ? '' : '<div class="card"><h3>' + (r.snap ? 'Periods <span class="note" style="text-transform:none;letter-spacing:0">last ' + d.env.maxPeriods + ' kept</span>' : 'Data') + '</h3>'
      + (r.isPreview ? '' : '<label class="check"><input type="checkbox" id="snapOn"' + (r.snap ? ' checked' : '') + (r.canOwn ? '' : ' disabled') + '> <span><b>Snapshots</b>: keep a version of each period</span></label>'
        + '<p class="note">' + (r.snap ? 'One version per day, or one per run when several runs a day are scheduled (Schedule tab). Readers can choose a period.'
          : 'Off: a refresh replaces the data, and the report link always opens the latest.' + ((r.periods || []).length > 1 ? ' Earlier versions stay until you delete them.' : '')) + '</p>')
      + (per ? '<div style="overflow-x:auto"><table class="t"><thead><tr><th>Data period</th><th>Refreshed</th><th></th></tr></thead><tbody>' + per + '</tbody></table></div>'
        : '<p class="note">No periods.</p>')
      + ((r.old || []).length ? '<details class="ky-cu"><summary>Replaced versions (' + r.old.length + ')</summary><p class="note">Versions of past dates replaced by a refresh, retained for 30 days.</p>'
        + '<table class="t"><tbody>' + r.old.map(function (x: any) {
          return '<tr><td><b>' + esc(fmtD(x.date)) + '</b><div class="note">' + esc(x.text || ('refreshed ' + clock(x.builtAt) + ' ' + fmtDM(vnISO(x.builtAt).slice(0, 10)))) + '</div></td>'
            + '<td class="note">' + esc('replaced ' + clock(x.replacedAt) + ' ' + fmtDM(vnISO(x.replacedAt).slice(0, 10)) + (x.by ? ' by ' + x.by.split('@')[0] : '')) + (x.reason ? '<br>“' + esc(x.reason) + '”' : '') + '</td>'
            + '<td>' + (r.canOwn ? '<button class="btn sm" data-khoiphucky="' + esc(x.name) + '">Restore</button>' : '') + '</td></tr>'; }).join('') + '</tbody></table></details>' : '')
      + '</div>')
      + (r.coSo && !r.isPreview ? '<div class="card" id="soChay"><h3>Key figures by run</h3><p class="note">Loading…</p></div>' : '')
      + upCard + dropPreviewBox;
    if (r.coSo && !r.isPreview) drawRunLog(r);
    if ($('#rvBox')) drawReview(r);

    if (withData) drawModel(r);                       // Data model tab: fetched separately via /_datamodel, cached per (report, period)

    // ── Version tab: code only
    if (r.versions) {
      var vrows = r.versions.items.map(function (it: any, i: any) {
        var act = it.v === r.versions.active;
        // `specVersion` is a string the packager types in spec.json, it does NOT auto-increment — three
        // uploads that forget to change it give three identical rows. What tells them apart: the internal code
        // `it.v` (the app increments v1, v2…) and the upload TIME. The list returned by versionList is already
        // newest first (unshift), with the «Shipped with the app» row stuck on top, so
        // i === 1 is the latest upload.
        // «Gone» was a WRONG label and misled people: the package has been on the store since upload, it just
        // hasn't been pulled to the pod disk yet (the startup restore loop only fetches the active version). Clicking
        // «Use this version» or «Download .zip» fetches it automatically.
        return '<tr><td><b>' + esc(it.specVersion || it.v) + '</b>' + (act ? ' <span class="badge b-ok">In use</span>' : '')
          + (it.missing ? ' <span class="badge b-mute">archived</span>' : '')
          + (it.used === 'never' ? ' <span class="badge b-mute">Never published</span>' : '')
          + (i === 1 && !it.builtin ? ' <span class="badge b-mute">Latest upload</span>' : '')
          + (!it.builtin && !withNote(it.note) ? ' <span class="badge b-warn" title="Click ✎ Note to add a description">No description</span>' : '')
          + '<br><span class="note">' + (it.builtin ? 'Built-in'
            : esc(it.v) + ' · ' + esc(fmtD(vnISO(it.at).slice(0, 10))) + ' ' + esc(vnISO(it.at).slice(11, 16))
              + ' · ' + (it.review ? 'sent by ' : '') + esc(String(it.by).split('@')[0])
              + (it.review && it.review.approved ? ' · approved by ' + esc(it.review.approved.split('@')[0]) : '') + (it.review && it.review.by ? ' · published by ' + esc(it.review.by.split('@')[0]) : '') + (it.source ? ' · ' + sourceHtml(it.source) : '')) + '</span>'
          + (withNote(it.note)
            ? '<br><span class="note" style="color:var(--text)">' + esc(it.note) + '</span>'
            : '') + '</td>'
          + '<td><div class="actions" style="justify-content:flex-end">'
          + (act ? '' : it.used === 'never' ? (d.env.mayPackage && it.v !== (d.reports.filter(function (x: any) { return x.id === r.id + '-preview'; })[0] || {}).draftV ? '<button class="btn sm" data-draftver="' + esc(it.v) + '">Open as draft</button>' : '')
            : it.used === 'unknown' && !d.env.mayPackage ? '' : '<button class="btn sm" data-actver="' + esc(it.v) + '">Use this version</button>')
          + (it.builtin ? '' : '<button class="btn sm" data-doiver="' + esc(it.v) + '">View changes</button>')
          + '<button class="btn sm" data-taiver="' + esc(it.v) + '">Download .zip</button>'
          + (it.builtin ? '' : '<button class="btn sm" data-ghiver="' + esc(it.v) + '" title="Edit description">✎ Note</button>')
          + (act || it.builtin ? '' : '<button class="btn sm danger" data-xoaver="' + esc(it.v) + '" title="Delete this version">Delete</button>')
          + '</div></td></tr>';
      }).join('');
      $('#paneVer').innerHTML = '<div class="card"><h3>Package versions</h3>'
        + '<p class="note" style="margin-top:0">The selected version is used from the next refresh.</p>'
        + '<table class="t"><thead><tr><th>Version</th><th></th></tr></thead><tbody>' + vrows + '</tbody></table>'
        + '</div>';
    } else {
      // Manually uploaded reports have no code package, but they still have versions: the uploaded HTML files themselves
      // (08.12.2026). The list is read straight from the periods kept — NO separate ledger, so it
      // never drifts from the period table in the «Data & runs» tab. That table is about data (which period
      // is served, which to delete); this one is about files (how big, which hash, who uploaded).
      var hrows = (r.periods || []).map(function (p: any) {
        // `nguon` of a manually uploaded period looks like «someone@x uploaded»; app-built periods carry the app default.
        var ai = String(p.nguon || '').split(' ')[0];
        var fileName = (r.ma || r.id) + '-' + p.date + '.html';
        return '<tr><td><b>' + esc(fmtD(p.date)) + '</b>'
          + (p.date === r.activePeriod ? ' <span class="badge b-ok">Published</span>' : '')
          + '<br><span class="note">' + esc(arSize(p.bytes))
          // «uploaded» is only said when we KNOW who uploaded; periods with no trace of a person get neutral wording,
          // don't assert something happened that we don't know happened.
          + ' · ' + (ai.indexOf('@') > 0 ? 'uploaded ' : 'recorded ') + esc(clock(p.at))
          + ' on ' + esc(fmtDM(vnISO(p.at).slice(0, 10)))
          + (ai.indexOf('@') > 0 ? ' · ' + esc(ai.split('@')[0]) : '') + '</span>'
          + (p.sha ? '<br><span class="note">sha256 ' + esc(p.sha.slice(0, 16)) + '…</span>' : '')
          + '</td>'
          + '<td><div class="actions" style="justify-content:flex-end">'
          + '<a class="btn sm" href="r/' + esc(r.id) + (r.snap || p.date !== r.activePeriod ? '?period=' + esc(p.date) : '') + (r.canManage ? '#dixi-edit' : '') + '" target="_blank" rel="noopener">Open</a>'
          + '<a class="btn sm" href="r/' + esc(r.id) + '?' + (r.snap || p.date !== r.activePeriod ? 'period=' + esc(p.date) + '&' : '') + 'download=1" download="' + esc(fileName) + '">Download .html</a>'
          + '</div></td></tr>';
      }).join('');
      $('#paneVer').innerHTML = '<div class="card"><h3>Uploaded files</h3>'
        + '<p class="note" style="margin-top:0">' + (withData ? 'One file per period. ' : '') + 'Upload new files in the <b>Overview</b> tab.</p>'
        + (hrows
          ? '<div style="overflow-x:auto"><table class="t"><thead><tr><th>File</th><th></th></tr></thead><tbody>'
            + hrows + '</tbody></table></div>'
          : '<p class="note">No files.</p>')
        + '</div>';
    }

    // ── Schedules tab
    var sc = r.sched || { enabled: true, freq: 'daily', time: d.env.rebuildAt, dow: 1 };
    var DOW = ['', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
    var L: any = ruleOf(sc);
    // «day» on a once-a-day schedule is only the default: when a second time is added, every run is kept (period.keepOf).
    var keepLast = sc.keep === 'day' && Object.keys(L).some(function (k) { return (L[k].times || []).length > 1; });
    var timeRow = function (k: string, l: any) {
      return '<div class="field"><label>Run times (' + esc(tzName(r)) + ')</label><div class="gios" id="sch' + k + 'Times">'
        + timeInputs(k, l.times && l.times.length ? l.times : [l.time]) + '</div></div>';
    };
    var foldHead = function (k: string, l: any, label: string) {
      return '<div class="luat' + (l.enabled ? ' on' : '') + '" id="sch' + k + '">'
        + '<label class="check"><input type="checkbox" data-luat="' + k + '" id="sch' + k + 'En"'
        + (l.enabled ? ' checked' : '') + '> <b>' + label + '</b></label><div class="luat-than">';
    };
    // A report uploaded by hand has nothing to refresh: say how it is updated instead of showing a schedule that never runs.
    $('#paneSched').innerHTML = !withData ? '' : r.external ? '<div class="card"><h3>Schedule</h3><p class="note" style="margin:0">This report is updated by uploading a file, so there is nothing to refresh on a schedule. '
      + '<button class="lnk" type="button" data-manage="' + esc(r.id) + '">Upload a new period</button></p></div>' : '<div class="card"><h3>Schedule</h3>'
      + '<p class="note" style="margin-top:0">Currently: <b>' + esc(describeSchedule(sc)) + '</b>'
      + '<br>'
      + 'Next run: <b>' + esc(nextRunOf(r)) + '</b></p>'
      + (r.slots && r.slots.length ? '<p class="note">Today: ' + r.slots.map(function (x: any) {
          return '<span class="pill" title="' + esc({ ok: 'done', ahead: 'later today', due: 'due', queued: 'running or queued', retry: 'failed, retrying', failed: 'failed', missed: 'missed: the app was not running', stopped: 'stopped manually', skipped: 'before this schedule was saved' }[x.st as 'ok'] || '') + '">'
            + esc(x.time) + ' ' + ({ ok: '✓', retry: '↻', failed: '✕', missed: '–', stopped: '–', skipped: '–' }[x.st as 'ok'] || '…') + '</span>'; }).join(' ') + '</p>' : '')
      + foldHead('Daily', L.daily, 'Daily') + timeRow('Daily', L.daily) + '</div></div>'
      + foldHead('Weekly', L.weekly, 'Weekly') + timeRow('Weekly', L.weekly)
      + '<div class="field"><label>Weekdays</label><div class="thutuan">'
      + [1, 2, 3, 4, 5, 6, 7].map(function (n) {
          return '<label class="check"><input type="checkbox" data-dow="' + n + '"'
            + ((L.weekly.dows || [1]).indexOf(n) >= 0 ? ' checked' : '') + '> ' + DOW[n] + '</label>';
        }).join('')
      + '</div></div></div></div>'
      + foldHead('Monthly', L.monthly, 'Monthly') + timeRow('Monthly', L.monthly)
      + '<div class="field"><label>Days of the month</label>'
      + '<input id="schDoms" placeholder="1, 15" value="' + esc((L.monthly.doms || [1]).join(', ')) + '">'
      + '<p class="note" style="margin:4px 0 0">Comma-separated, e.g. <code>1, 15</code>. Days past the month end run on the last day.</p></div></div></div>'
      + foldHead('Dates', L.dates, 'Specific dates') + timeRow('Dates', L.dates)
      + '<div class="field"><label>Dates</label>'
      + '<div id="schDateList">' + dayChips(L.dates.list) + '</div>'
      + '<div class="actions" style="margin:6px 0 0"><input id="schDateNew" type="date" class="btn" min="' + todayIso() + '" aria-label="Date to add">'
      + '<button class="btn" type="button" id="schDateAdd">Add date</button></div>'
      + '<p class="note" style="margin:4px 0 0">Past dates are removed when you save.</p></div></div></div>'
      + '<div class="field" id="schKeep" hidden><label>Multiple runs per day</label>'
      + '<label class="check"><input type="radio" name="schKeep" value="run"' + (keepLast ? '' : ' checked') + '> <span>Retain every run as a separate version, for example 10:00 and 15:00</span></label>'
      + '<label class="check"><input type="radio" name="schKeep" value="day"' + (keepLast ? ' checked' : '') + '> <span>Retain one version per day: the last run replaces earlier runs</span></label>'
      + '<p class="note" style="margin:0">Every run is retained for 14 days; after that, only the last run of each day. Failed runs are retried after 5, 15 and 45 minutes.</p></div>'
      + '<p class="note" id="schLast" hidden>Each run replaces the previous one. To keep every run, turn on Snapshots in the Overview tab.</p>'
      + '<div class="actions"><button class="btn primary" id="schSave">Save schedule</button>'
      + '<button class="btn" id="schPause"' + (sc.enabled ? '' : ' disabled') + '>Pause all</button></div>'

      + '</div>';
    syncKeep();
    // E-mail this report (email.client.ts): people who can edit the report set it up.
    if (r.canManage && !r.isPreview && window.DIXI_EMAIL) {
      var emBox = document.createElement('div'); emBox.id = 'paneEmail';
      $('#paneSched').appendChild(emBox);
      window.DIXI_EMAIL.render(r.id, emBox);
    }
    // Alerts on a number (alerts.client.ts): admins, like the channels they use.
    if (S.data.me.isAdmin && !r.isPreview && withData && window.DIXI_ALERTS) {
      var alBox = document.createElement('div'); alBox.id = 'paneAlerts';
      $('#paneSched').appendChild(alBox);
      window.DIXI_ALERTS.render(r.id, alBox);
    }

    // ── Access & status tab
    if (r.quyen) {
      var canEditGrants = !!r.canOwn;
      var ownerList = r.chu || [];
      var isPublic = r.quyen.some(function (g: any) { return g.kieu === 'all'; });
      // Owner = the «Report owner» rows of the list below; here only one line to read it at a glance.
      var ownersHtml = '<div class="acl-owner">'
        + (ownerList.length
          ? '<span class="note">Owner:</span> <b translate="no">' + ownerList.map(function (g: any) { return esc(g.kieu === 'nhom' ? groupName(g.id) : g.id); }).join(', ') + '</b>'
            + (canEditGrants ? ' <span class="note">·</span> <button class="lnk" type="button" id="chuDoi">Change</button>' : '')
          : '<span class="badge b-err">No owner</span>'
            + (canEditGrants ? ' <button class="btn sm" type="button" id="chuToi">Assign to me</button>' : ''))
        + '</div>';
      $('#paneAcl').innerHTML = ownersHtml + '<div class="card"><h3>Report access</h3>'
        + '<div class="actions" style="margin:0 0 10px"><button class="btn sm" type="button" data-copytext="' + esc(new URL('r/' + r.id, location.href).href) + '">Copy report link</button>'
        + '<span class="note">Opens only for people with access.</span></div>'
        + '<div class="field"><label for="qChung">General access</label>'
        + '<select class="sel" id="qChung" style="max-width:340px"' + (canEditGrants ? '' : ' disabled') + '>'
        + '<option value="rieng"' + (isPublic ? '' : ' selected') + '>🔒 Only people added</option>'
        + '<option value="all"' + (isPublic ? ' selected' : '') + '>🏢 Everyone at ' + esc(window.DIXI_CFG.org) + '</option></select>'
        + '<p class="note" id="qChungNote" style="margin:4px 0 0"></p></div>'
        + (canEditGrants
          ? '<div class="actions" style="margin-top:10px">'
            + '<input class="btn" style="flex:1;min-width:220px;text-align:left" id="qIn" list="qGoiY" placeholder="Add a person or group">'
            + '<datalist id="qGoiY">'
              + (S.data.nhoms || []).map(function (g: any) { return '<option value="' + esc(g.ten) + '">group · ' + esc(g.id) + '</option>'; }).join('')
              + (S.data.nguoiDaVao || []).map(function (x: any) { return '<option value="' + esc(x.email) + '">' + esc(x.ten || '') + '</option>'; }).join('')
            + '</datalist>'
            + '<select class="sel" id="qVai"><option value="xem">Viewer</option><option value="sua">Editor</option><option value="chu">Report owner</option></select>'
            + '<button class="btn primary" id="qThem">Add</button></div>'
            + '<p class="note" id="qErr" style="margin:4px 0 0"></p>'
            + '<p class="note" id="qGoiYNote" style="margin:4px 0 0"></p>'
          : '<p class="note">Only the report owner can change access.</p>')
        + '<div id="qDs"></div><div id="qChuaLuu"></div><div class="q-st" id="qSt"></div></div>'
        + '<details class="tech" style="margin-top:10px"><summary>Recent access changes</summary><div id="qNhatKy"></div></details>'
        + '<details class="tech"><summary>Roles</summary>'
        + '<p class="note"><b>Viewer</b>: opens the report and past periods.<br>'
        + '<b>Editor</b>: also refreshes data, edits the schedule and uploads files.<br>'
        + '<b>Report owner</b>: also edits access, deletes periods, renames.<br>'
        + 'Admins have full access.</p></details>';
      renderQuyen();
      // «Ask on this report» (assistant-settings.client.ts): the owner turns the assistant on, once an admin has set it up.
      if (canEditGrants && !r.isPreview && window.DIXI_ASSISTANT) {
        var askBox = document.createElement('div'); askBox.id = 'paneAsk';
        $('#paneAcl').insertBefore(askBox, $('#paneAcl').children[2] || null);
        window.DIXI_ASSISTANT.report(r.id, askBox);
      }
      // Row-level security card (rls.client.ts) — only owners can read the rules; it renders nothing when the report has no RLS.
      if (canEditGrants && window.DIXI_RLS) {
        var rlsBox = document.createElement('div');
        rlsBox.id = 'paneRls';
        $('#paneAcl').insertBefore(rlsBox, $('#paneAcl').children[2] || null);   // after the owner line and «Who can view»
        // grants(): the access list as edited above (unsaved too) — the card suggests these people and warns about viewers with no rule.
        window.DIXI_RLS.render(r.id, rlsBox, { grants: function () { return S.cur === r.id ? S.ds : []; } });
      }
      // Share links (access.ts): the links of this report, kept between redraws and read again each time the panel opens.
      if (canEditGrants && !r.isPreview && S.data.env.share !== false) {
        var linkBox = document.createElement('div'); linkBox.id = 'paneLinks'; linkBox.className = 'card';
        $('#paneAcl').insertBefore(linkBox, $('#paneAcl').children[2] || null);
        drawLinks();
      }
    } else {
      $('#paneAcl').innerHTML = '<p class="note">'
        + (r.isPreview ? 'A preview uses the access of its base report.' : 'Only the report owner can see access.') + '</p>';
    }

    // ── Activity tab: editors and the owner only (the server checks the same), never on a preview.
    var actOk = !!(r.canManage && !r.isPreview);
    if ($('#tabAct')) $('#tabAct').style.display = actOk ? '' : 'none';
    if (S.tab === 'act' && actOk) loadActivity(r.id);
    else if (S.tab === 'act') selTab('data');
    // ── Log tab
    $('#paneLog').innerHTML = '<div class="card"><h3>Last run</h3>'
      + '<table class="t"><tbody>'
      + '<tr><td class="note">Data period (last run)</td><td><b>' + esc(fmtD(r.builtFor) || '—') + '</b></td></tr>'
      + '<tr><td class="note">Published period</td><td><b>' + esc(fmtD(r.activePeriod) || '—') + '</b>'
        + (r.activePeriod && r.builtFor && r.activePeriod !== r.builtFor
          ? ' <span class="badge b-warn">differs from last run</span>' : '')
        + '</td></tr>'
      + '<tr><td class="note">File size</td><td>' + (mb(r.bytes) || '—') + '</td></tr>'
      + (r.buildSec ? '<tr><td class="note">Run time</td><td>' + Math.max(1, Math.round(r.buildSec / 60)) + ' min</td></tr>' : '')
      + (r.dataMb ? '<tr><td class="note">Data fetched</td><td>' + r.dataMb + ' MB</td></tr>' : '')
      + (r.builtPeakMb ? '<tr><td class="note">Peak memory</td><td>' + r.builtPeakMb + ' MB</td></tr>' : '')
      + '<tr><td class="note">Periods kept</td><td>' + ((r.periods || []).length) + '</td></tr>'
      + '</tbody></table></div>'
      + '<div class="card"><h3>Log</h3><pre class="code">' + esc(r.log || '(empty)') + '</pre></div>'
      + (d.me.isAdmin && r.goDuoc
        ? '<div class="card" style="border-color:var(--err)"><h3 style="color:var(--err)">Delete report</h3>'
          + '<p class="note" style="margin-top:0">Moves <b>' + esc(r.title) + '</b> to Trash. It can be restored for 30 days.</p>'
          + '<button class="btn danger" data-delreport="' + esc(r.id) + '">Delete report…</button></div>'
        : '');
    // Sharing tab count: people and groups on the list (not expired), or «all» when everyone can view.
    var nAcl = $('#tabAclN');
    if (nAcl) {
      var qq = r.quyen || [];
      var personalCount = qq.filter(function (g: any) { return g.kieu !== 'all' && !(g.den && g.den < d.env.today); }).length;
      var hasAll = qq.some(function (g: any) { return g.kieu === 'all'; });
      nAcl.hidden = !(r.quyen && (personalCount || hasAll));
      nAcl.textContent = hasAll ? 'all' : String(personalCount);
      nAcl.title = hasAll ? 'Everyone at ' + window.DIXI_CFG.org + ' can view' : personalCount + ' people and groups';
    }

    if (keep.viewer && $('#viewerIn')) $('#viewerIn').value = keep.viewer;
    if (keep.schLuat) {
      Object.keys(keep.schLuat).forEach(function (k) {
        var o = keep.schLuat![k], en = $('#sch' + k + 'En'), timesBox = $('#sch' + k + 'Times'), schedBox = $('#sch' + k);
        if (en) en.checked = o.en;
        if (timesBox && o.t && o.t.length) timesBox.innerHTML = timeInputs(k, o.t);
        if (schedBox) schedBox.classList.toggle('on', o.en);
      });
    }
    if (keep.schDows) {
      $$('#schWeekly input[data-dow]').forEach(function (i) { i.checked = keep.schDows!.indexOf(i.dataset.dow) >= 0; });
    }
    if (keep.schDoms !== null && $('#schDoms')) $('#schDoms').value = keep.schDoms;
    if (keep.schKeep) { var kr = $('#schKeep input[value="' + keep.schKeep + '"]'); if (kr) kr.checked = true; }
    syncKeep();
    S.keepFor = S.cur;
    selTab(S.tab);
  }

  function groupName(gid: any) {
    var g = (S.data.nhoms || []).filter(function (x: any) { return x.id === gid; })[0];
    return g ? g.ten : gid;
  }
  /** List of people and groups with access. The «Everyone at …» entry lives in the General access
   *  section above, so it is not repeated here. */
  function renderQuyen() {
    var box = $('#qDs'); if (!box) return;
    if (window.DIXI_RLS && window.DIXI_RLS.refresh) setTimeout(window.DIXI_RLS.refresh, 0);   // viewers changed → RLS warning/suggestions
    var canEdit = !!(rep(S.cur) || {}).canOwn;
    var ds = S.ds.filter(function (g: any) { return g.kieu !== 'all'; });
    var today = S.data.env.today;
    box.innerHTML = ds.length
      ? '<div style="overflow-x:auto"><table class="t">'
        + '<thead><tr><th>Person or group</th><th>Role</th><th>Access until</th><th></th></tr></thead><tbody>'
        + ds.map(function (g: any, i: any) {
        var grant = S.ds.indexOf(g);
        var expired = !!g.den && g.den < today;
        var redundant = g.vai === 'xem' && publicChosen();
        var grantedBy = g.boi ? ((knownPerson(g.boi) || {}).ten || String(g.boi).split('@')[0]) : '';
        var grantedOn = g.luc ? (function (x) { return ('0' + x.getDate()).slice(-2) + '/' + ('0' + (x.getMonth() + 1)).slice(-2); })(new Date(g.luc)) : '';
        var untilOpen = canEdit && S.qDenMo === grant;
        return '<tr' + (expired ? ' class="dim"' : '') + '><td>' + (g.kieu === 'nhom'
            ? '<span class="vnhom">' + ic('users') + '<b>' + esc(groupName(g.id)) + '</b><span class="note">· group</span></span>'
            : '<span translate="no">' + esc(g.id) + '</span>')
          + (redundant ? ' <span class="badge b-mute" title="Everyone at ' + window.DIXI_CFG.org + ' already has view access">redundant</span>' : '')
          + (expired ? ' <span class="badge b-warn">Expired ' + esc(fmtD(g.den)) + '</span>' : '')
          // Who granted it and when — not for the owner row, and worded so it does not read as a second email.
          + (grantedBy && g.vai !== 'chu' ? '<span class="boi">Granted by <span translate="no">' + esc(grantedBy) + '</span>' + (grantedOn ? ' · ' + esc(grantedOn) : '') + '</span>' : '')
          + '</td><td style="width:160px">'
          + (canEdit
            ? '<select class="sel" data-qvai="' + grant + '">'
              + ['xem', 'sua', 'chu'].map(function (v) {
                return '<option value="' + v + '"' + (g.vai === v ? ' selected' : '') + '>' + esc(S.data.env.vaiTen[v]) + '</option>';
              }).join('') + '</select>'
            : '<span class="note">' + esc(S.data.env.vaiTen[g.vai] || g.vai) + '</span>')
          + '</td><td style="width:150px">'
          + (untilOpen
            ? '<input type="date" class="sel" style="max-width:none;width:100%" data-qden="' + grant + '" value="' + esc(g.den || '') + '" min="' + esc(today) + '" aria-label="Access until">'
            : canEdit
              ? '<button type="button" class="den-btn" data-qdenmo="' + grant + '">' + (g.den ? 'Until ' + esc(fmtD(g.den)) : 'No expiry') + ' ▾</button>'
              : '<span class="note">' + (g.den ? 'Until ' + esc(fmtD(g.den)) : 'No expiry') + '</span>')
          + '</td><td style="width:36px;text-align:right">' + (canEdit ? '<button class="x-sm" type="button" data-qbo="' + grant + '" title="Remove" aria-label="Remove">×</button>' : '') + '</td></tr>';
      }).join('') + '</tbody></table></div>'
      : '<p class="note">No people or groups. ' + (publicChosen()
        ? 'Everyone at ' + window.DIXI_CFG.org + ' has view access.' : 'Only admins have access.') + '</p>';
    if (isUntilOpen()) { var focusInput = box.querySelector('[data-qden]'); if (focusInput) { focusInput.focus(); try { focusInput.showPicker(); } catch (x) { /* not supported */ } } }
    drawSaveWarning();
  }
