/* The Library: its tabs, rows and order, and Getting started. Part of the cockpit page: see index.js. */
  // An item is a report (read) or an app (used), and may have a topic: a free label. The server says both, and where the numbers come
  // from (r.data, cockpit-core/items.ts). «none» = an app without data: nothing about the age of its numbers applies.
  function isApp(r: any) { return (r && r.type) === 'app'; }
  function hasData(r: any) { return (r && r.data) !== 'none'; }
  /** The topics in use among these items: [{ name, n }], A–Z. */
  function topicsOf(items: any[]) {
    var n: Dict = {};
    items.forEach(function (r: any) { if (r.topic) n['=' + r.topic] = (n['=' + r.topic] || 0) + 1; });
    return Object.keys(n).map(function (k) { return { name: k.slice(1), n: n[k] }; }).sort(function (a, b) { return a.name.localeCompare(b.name, 'vi', { sensitivity: 'base', numeric: true }); });
  }
  // Which group, what the group is called, and group order — one small function per grouping. Order
  // (`uu`) decides which group sits on top: what needs attention comes first, not a mechanical A–Z.
  var GROUPINGS: Dict = {
    // Not in the menu: how a tab is divided while nobody groups it.
    type: function (r: any) { return isApp(r) ? { khoa: 'app', ten: 'Apps', uu: '1' } : { khoa: 'report', ten: 'Reports', uu: '0' }; },
    // `own`: the heading is a word of the people here, so it is not translated.
    topic: function (r: any) { return r.topic ? { khoa: 't:' + r.topic, ten: r.topic, uu: '0' + r.topic.toLowerCase(), own: true } : { khoa: 'none', ten: 'No topic', uu: '1' }; },
    lich: function (r: any) {
      var t = scheduleState(r);
      var rank = { 'overdue, not run': '1', 'running': '2', 'queued': '2', 'not yet due': '3',
        'ran today': '4', 'paused': '5', 'not scheduled': '6' }[t.chu] || '9';
      return { khoa: t.chu, ten: t.chu, uu: rank };
    },
    chu: function (r: any) {
      var ds = (r.chu || []).map(function (g: any) { return g.kieu === 'nhom' ? groupName(g.id) : String(g.id).split('@')[0]; });
      if (!ds.length) return { khoa: '~', ten: r.canManage ? 'No owner' : 'Shared with you', uu: '0' };   // missing owner goes first, that's work to do; a viewer is not told who owns it
      return { khoa: ds.join(', '), ten: ds.join(', '), uu: '1' + ds.join(', ') };
    },
    tuoi: function (r: any) {
      var n = ageDays(r.activePeriod), a = r.age;
      if (!hasData(r)) return { khoa: 'n', ten: 'Without data', uu: '5' };
      // Monthly, weekly: «older than a week» is what they are; what matters is whether this is the latest one.
      if (a && a.every !== 'day' && a.every !== 'once' && n! > 2) return a.state === 'ok' ? { khoa: 'm', ten: 'Latest month or week', uu: '1' } : { khoa: 'd', ten: 'Older than a week', uu: '4' };
      if (n === null) return { khoa: 'x', ten: 'Never refreshed', uu: '0' };
      if (n === 0) return { khoa: 'a', ten: 'Today', uu: '1' };
      if (n <= 2) return { khoa: 'b', ten: 'Within 2 days', uu: '2' };
      if (n <= 7) return { khoa: 'c', ten: 'Within a week', uu: '3' };
      return { khoa: 'd', ten: 'Older than a week', uu: '4' };
    },
  };
  function foldedGroups(by: any) {
    try { return JSON.parse(localStorage.getItem('dixi-nhom-gap.' + by) || '[]'); } catch (e) { return []; }
  }
  function setFolded(by: any, ds: any) {
    try { localStorage.setItem('dixi-nhom-gap.' + by, JSON.stringify(ds.slice(0, 40))); } catch (e) { /* ignore */ }
  }
  // ── What a row (rowHtml) and the card of an app (appCard, apps.ts) have in common ──
  function openHref(r: any) { return r.ready ? 'r/' + esc(r.id) + (r.snap ? '?period=' + esc(r.activePeriod) : '') + (r.canManage ? '#dixi-edit' : '') : ''; }
  function errorBadge(r: any) { return '<span class="badge b-err" title="' + esc(r.error) + '">' + (friendlyError(r.error) ? 'No data access' : 'Error: ' + esc(r.error.slice(0, 70))) + '</span>'; }
  // The source note must stay reachable, but it is long and only needed when someone wonders —
  // hang it on the ⓘ next to the title, full text on hover. The full version is in the Manage panel.
  function noteMark(r: any) { return r.ghiChu ? '<span class="r-info" title="' + esc(r.ghiChu) + '">i</span>' : ''; }
  function periodSelect(r: any) {
    return r.snap && hasData(r) && r.periods && r.periods.length ? '<select class="sel" data-period="' + esc(r.id) + '" title="Data period">' + periodPicker(r.periods, r.activePeriod) + '</select>' : '';
  }
  /** Secondary actions go into one button, so every row has the same height on the right. Print / PDF and the data as Excel are for EVERY
   *  reader (15.12.2026: viewers had no way to reach them, they lived only in the Manage panel). Both follow the period picked on the row. */
  function moreMenu(r: any) {
    var busy = r.phase === 'dang-dung' || r.phase === 'cho-dung';
    var openLink = r.ready ? '<a href="r/' + esc(r.id) + (r.snap ? '?period=' + esc(r.activePeriod) + '&' : '?') + 'print=1" id="print-' + esc(r.id) + '" target="_blank" rel="noopener"'
        + ' title="Opens the report and the print dialog. Select Save as PDF to create a PDF file.">' + ic('doc') + 'Print / PDF</a>'
        + (hasData(r) ? '<button data-xlsx="' + esc(r.id) + '" data-xperiod="' + esc(r.snap && r.activePeriod || '') + '" id="xl-' + esc(r.id) + '" title="Report data, one sheet per dataset">' + ic('download') + 'Download data (Excel)</button>' : '') : '';
    var manageHtml = r.canManage ? (r.external
          ? '<button data-upnew="' + esc(r.id) + '">' + ic('refresh') + 'Upload new version</button>'
          : !hasData(r) ? '' : '<button data-refresh="' + esc(r.id) + '"' + (busy ? ' disabled' : '') + '>' + ic('refresh') + 'Refresh data</button>')
        + '<button data-manage="' + esc(r.id) + '">' + ic('gear') + 'Manage</button>' : '';
    if (!openLink && !manageHtml) return '';
    return '<div class="more"><button class="btn" data-more="' + esc(r.id) + '" aria-expanded="false" title="More actions" aria-label="More actions for ' + esc(r.title) + '">' + ic('more') + '</button>'
      + '<div class="more-menu" id="mm-' + esc(r.id) + '">' + openLink + manageHtml + '</div></div>';
  }
  function rowHtml(r: any) {
    // Status badge shows ONLY when something is up: "Ready" stuck on every row
    // says nothing and just makes the row longer.
    // The code is for the people who look after the report; a reader knows it by its name.
    var meta = r.canManage ? ['<span class="rid">' + esc(codeOf(r.id)) + '</span>'] : [];
    if (isApp(r)) meta.push('<span class="badge b-mute" title="Type">App</span>');
    if (r.topic) meta.push('<span class="badge b-mute" title="Topic" translate="no">' + esc(r.topic) + '</span>');
    if (r.phase !== 'san-sang') meta.push(phaseBadge(r));
    var sender = r.isPreview && r.preview && r.preview.by || '';
    if (sender && sender.toLowerCase() !== String(S.data.me.email).toLowerCase()) meta.push('<span>Sent by <span translate="no">' + esc(sender) + '</span></span>');
    // "Manual upload" says exactly what to do to update it, while "built elsewhere"
    // only describes where it comes from — people browsing the list don't need that.
    if (r.external && hasData(r)) meta.push('<span class="badge b-brand" title="Updated by uploading a new file">Manual</span>');
    if (r.snap && !r.isPreview) meta.push('<span class="badge b-mute" title="Keeps a version of each period">Snapshots</span>');
    var sc = schedChip(r); if (sc) meta.push(sc);
    var lc = liveChip(r); if (lc) meta.push(lc);
    // At the end of the sub-line everyone reads it as the last update — so drop the word "Updated".
    if (r.builtAt) {
      meta.push('<span title="Last updated">' + esc(fmtDM(vnISO(r.builtAt).slice(0, 10)))
        + ' ' + esc(clock(r.builtAt)) + '</span>');
    }
    if (r.approval && !r.error) meta.push('<span class="badge ' + (r.approval === 'approved' ? 'b-ok' : 'b-warn') + '">' + { you: 'Waiting for your approval', other: 'Waiting for approval', approved: 'Approved', changes: 'Changes requested' }[r.approval as 'you'] + '</span>');
    // Build duration is an admin concern — it is already in the Manage panel, so dropped here.
    if (r.error) meta.push(errorBadge(r));

    var right = [ageBadge(r), periodSelect(r)];
    // With no build yet, the left-hand badge already says so; don't repeat it.
    if (r.ready) right.push('<a class="btn" id="open-' + esc(r.id) + '" href="' + openHref(r) + '" target="_blank" rel="noopener">Open</a>');
    // A draft whose last run failed has nothing to publish: the same place opens the reason.
    if (r.choKichHoat) right.push(r.error ? '<button class="btn" data-drafterr="' + esc(r.id) + '">View error</button>'
      : r.approval === 'changes' ? '<button class="btn" data-drafterr="' + esc(r.id) + '">Changes requested</button>'
      : r.approval === 'you' && !S.data.env.mayPackage ? '<button class="btn primary" data-drafterr="' + esc(r.id) + '">Review</button>'
      : !S.data.env.mayPackage ? '<span class="note">Waiting for an admin to publish</span>'
      : '<button class="btn primary" data-kichhoat="' + esc(r.id.replace(/-preview$/, '')) + '">Publish</button>');
    right.push(moreMenu(r));
    var name = r.ready ? '<a class="r-n" data-name="' + esc(r.id) + '" href="' + openHref(r) + '" target="_blank" rel="noopener" translate="no">' + esc(r.title) + '</a>' : '<span translate="no">' + esc(r.title) + '</span>';
    return '<div class="row lib"' + (r.canManage ? ' data-row="' + esc(r.id) + '" title="Click to manage"' : '') + '><div><div class="r-title">' + name + noteMark(r) + '</div><div class="r-meta">' + meta.join('') + '</div></div>'
      + '<div class="r-right">' + right.join('') + '</div></div>';
  }
  /** Old data is a matter of what is published; a draft is new, whatever its period. */
  function isLate(r: any) { return hasData(r) && !r.isPreview && (!r.age || r.age.late); }
  /** What a person has to do something about comes first: it failed, its figures changed oddly, its data is late; then the rest. */
  function attention(r: any) {
    return r.error || r.approval === 'you' ? 0 : (r.look || []).length ? 1 : isLate(r) ? 2 : 3;
  }
  function sortRows(rows: any, how?: string) {
    var by = how || S.sort, byName = function (a: any, b: any) { return String(a.title).localeCompare(String(b.title), 'vi', { sensitivity: 'base', numeric: true }); };
    return rows.slice().sort(function (a: any, b: any) {
      // Apps are found by their place, like on a phone: among the ones that need nothing the order is the name, not the last upload.
      if (by === 'attention') return attention(a) - attention(b) || (isApp(a) && isApp(b) ? byName(a, b) : (b.builtAt || 0) - (a.builtAt || 0));
      // localeCompare: 'p&l' and 'P&L' sort together, and accented letters sort in alphabet order.
      if (by === 'name') return byName(a, b);
      // Sort by ma(id) — the SAME function that draws the label on screen. It used to sort by the technical key
      // (like `sales`, `006`), so the picker said «Report code» while the order shown was
      // A006 · A004 · A005 · A002 · A001. numeric:true puts A2 before A10.
      if (by === 'id') return codeOf(a.id).localeCompare(codeOf(b.id), 'vi', { numeric: true });
      if (by === 'fresh') return (b.builtAt || 0) - (a.builtAt || 0);
      if (hasData(a) !== hasData(b)) return hasData(a) ? -1 : 1;              // no data, so not the oldest
      return String(a.builtFor || '') < String(b.builtFor || '') ? -1 : 1;    // oldest data first
    });
  }
  // ── Getting started (15.12.2026): five steps from a fresh install to a report the team receives ─────────────
  // Admins only, hidden once every step is done or when dismissed. Steps tick themselves from what exists.
  function renderStart() {
    var box = $('#startCard'); if (!box || !S.data) return;
    var d = S.data, me = d.me || {};
    var hideStart = false; try { hideStart = localStorage.getItem('dixi-start-hidden') === '1'; } catch (e) {}
    if (!me.isAdmin || me.isDemo || hideStart || S.view !== 'catalog' || S.drafts) { box.innerHTML = ''; return; }
    if (S.connN === undefined) {
      S.connN = 0;
      fetch('_connections').then(readJson).then(function (j: any) { S.connN = (j.items || []).length; renderStart(); }).catch(function () {});
    }
    var rs = (d.reports || []).filter(function (r: any) { return !r.isPreview; });
    var isSample = function (r: any) { return /^sample-/.test(r.id); };
    var ownRows = rs.filter(function (r: any) { return !isSample(r); });
    var canRefresh = ownRows.filter(function (r: any) { return !r.external && hasData(r); });       // an uploaded page or an app without data has nothing to refresh
    var steps = [
      { xong: rs.some(isSample) || ownRows.length > 0, ten: 'Explore sample reports', mo: 'Fictional data: three finished reports, one that refreshes and shows each person only their region, and sales data to explore.', nut: '<button class="btn sm" id="stSamples">Load samples</button>' },
      { xong: S.connN > 0, ten: 'Connect your data', mo: 'Databricks, BigQuery, Postgres, SQL Server, Oracle, Snowflake, Redshift, ClickHouse, files on S3, Google Sheets, Excel 365…', nut: '<button class="btn sm" data-go="conn">Open Connections</button>' },
      { xong: ownRows.length > 0, ten: 'Build your first report with AI', mo: 'Describe the report to Claude, ChatGPT or another AI assistant, review the preview, then publish it.', nut: '<button class="btn sm" id="stAi">Build with AI</button> <a class="lk" href="help/first-report" target="_blank" rel="noopener">Step-by-step guide</a> · <a class="lk" href="help/where-to-start" target="_blank" rel="noopener">Never made a report before?</a>' },
      { xong: ownRows.some(function (r: any) { return (r.quyen || []).some(function (g: any) { return g.vai !== 'chu'; }); }), ten: 'Share the report with your team', mo: 'Add people or groups on the Sharing tab of the report.', nut: ownRows.length ? '<button class="btn sm" data-stopen="' + esc(ownRows[0].id) + '" data-sttab="acl">Open Sharing</button>' : '' },
      { xong: ownRows.some(function (r: any) { return r.sched && r.sched.enabled; }), ten: 'Schedule refresh and delivery', mo: 'Refresh the report automatically and email it to its viewers.', nut: canRefresh.length ? '<button class="btn sm" data-stopen="' + esc(canRefresh[0].id) + '" data-sttab="sched">Open Schedule</button>' : '' },
    ];
    var n = steps.filter(function (b) { return b.xong; }).length;
    if (n === steps.length) { box.innerHTML = ''; return; }
    box.innerHTML = '<div class="card" style="margin-bottom:14px"><div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap"><h3 style="margin:0">Get started</h3>'
      + '<span class="note">' + n + ' of ' + steps.length + ' complete</span><span style="flex:1;min-width:80px;height:6px;border-radius:3px;background:var(--surface-2);overflow:hidden">'
      + '<i style="display:block;height:100%;width:' + Math.round(n / steps.length * 100) + '%;background:var(--ok)"></i></span><button class="lk" id="stHide">Hide</button></div>'
      + '<ol style="margin:10px 0 0;padding-left:20px">' + steps.map(function (b) {
        return '<li style="margin:8px 0' + (b.xong ? ';color:var(--muted)' : '') + '"><b>' + (b.xong ? '✓ ' : '') + esc(b.ten) + '</b>'
          + (b.xong ? '' : '<div class="note" style="margin:2px 0 4px">' + esc(b.mo) + '</div>' + b.nut) + '</li>';
      }).join('') + '</ol></div>';
  }
  /** Access requests waiting for this person (cockpit-core/requests.js), above the list. A request without a report comes from
   *  somebody who sees nothing yet: the admin chooses the report. Not redrawn while a report is being chosen. */
  function renderAsks() {
    var box = $('#askCard'), ds = (S.data.asks || []); if (!box) return;
    if (!ds.length || S.view !== 'catalog') { box.innerHTML = ''; S.asksDrawn = ''; return; }
    var mark = JSON.stringify(ds); if (S.asksDrawn === mark) return;
    S.asksDrawn = mark;
    var own = (S.data.reports || []).filter(function (r: any) { return r.canOwn && !r.isPreview; });
    box.innerHTML = '<div class="card" style="margin-bottom:14px"><h3 style="margin:0 0 6px">Access requests</h3>' + ds.map(function (a: any) {
      var r = a.id && rep(a.id);
      return '<div data-ask="' + esc(a.email) + '" data-askid="' + esc(a.id) + '" style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:8px 0;border-top:1px solid var(--line)"><div style="flex:1;min-width:220px"><b translate="no">' + esc(a.name || a.email) + '</b>'
        + (a.name ? ' <span class="note" translate="no">' + esc(a.email) + '</span>' : '') + '<div class="note">' + (a.id ? esc(codeOf(a.id) + ' · ' + (r ? r.title : a.id)) : 'No report yet') + ' · ' + esc(fmtDM(vnISO(a.at).slice(0, 10)))
        + (a.note ? '</div><div>“' + esc(a.note) + '”' : '') + '</div></div>'
        + (a.id ? '' : '<select class="sel btn" data-askrep aria-label="Report"><option value="">Select a report…</option>' + own.map(function (x: any) { return '<option value="' + esc(x.id) + '">' + esc(codeOf(x.id) + ' · ' + x.title) + '</option>'; }).join('') + '</select>')
        + '<button class="btn sm primary" data-asky="1">Allow viewing</button><button class="btn sm" data-asky="">Decline</button></div>';
    }).join('') + '</div>';
  }
  /** The empty list of somebody without access: say so, and let them ask. */
  function emptyForNewcomer(d: any) {
    if (d.me.isGuest) return 'No reports are available.';
    if (d.asked) return d.asked.declined ? 'No reports are shared with you yet. Your request was declined. You can ask again after 7 days.'
      : 'No reports are shared with you yet. Request sent on ' + esc(fmtD(vnISO(d.asked.at).slice(0, 10))) + '. Reports appear here as soon as an admin allows it.';
    return 'Dixi is where your organization publishes its reports. No reports are shared with you yet. If you were sent a link to a report, open it to request access to that report.'
      + '<div style="margin-top:12px;display:flex;gap:8px;justify-content:center;flex-wrap:wrap"><input class="btn" id="askNote" maxlength="300" style="cursor:text;min-width:260px" placeholder="Which reports do you need? (optional)" aria-label="Which reports do you need? (optional)"><button class="btn primary" id="askGo">Request access</button></div>';
  }
  /** The tabs of the Library are pages with an address (navigation.ts): All · Reports · Apps say what an item is. Below them
   *  Published · Drafts say how far it is (S.drafts): a draft is a report or an app that readers do not see yet.
   *  Saved dashboards are not here (01.01.2027): they are work in Dashboard builder, and its page opens on them. The report made from one is here. */
  var LIBRARY: Dict = { catalog: 'All', reports: 'Reports', apps: 'Apps' };
  function isLibrary(view: any) { return Object.hasOwn(LIBRARY, view); }
  function inTab(view: any, r: any) { return view === 'catalog' || (view === 'apps') === isApp(r); }
  /** In that tab, and published or a draft. */
  function inList(view: any, drafts: any, r: any) { return inTab(view, r) && !!r.isPreview === !!drafts; }
  /** Waiting for somebody to publish it: it built, and nobody asked for changes. */
  function isWaiting(r: any) { return !!r.choKichHoat && !r.error && r.approval !== 'changes'; }
  /** Also by display code: typing «A004» must find it. */
  function matches(r: any) {
    if (S.topic && r.topic !== S.topic) return false;
    return !S.q || (r.title + ' ' + r.id + ' ' + codeOf(r.id) + ' ' + (r.topic || '')).toLowerCase().indexOf(S.q) >= 0;
  }
  /** Draw a part of the page again without losing the keyboard: the button or link that had the focus gets it back. */
  function redraw(box: any, html: string) {
    var a: any = document.activeElement, key = '';
    if (a && a !== box && box.contains(a)) ['id', 'data-side', 'data-acf', 'data-lcopy', 'data-lrevoke', 'data-lock', 'data-go', 'data-more', 'data-name', 'data-nhom', 'data-period', 'data-manage', 'data-look'].some(function (k) { var v = a.getAttribute(k); if (v) key = '[' + k + '="' + CSS.escape(v) + '"]'; return !!v; });
    box.innerHTML = html;
    if (key && (a = box.querySelector(key))) a.focus({ preventScroll: true });
  }
  /** Reports are rows, apps are cards. A draft is always a row: its sender, its state and Publish need the room. */
  function itemsHtml(ds: any[]) {
    var cards = ds.filter(function (r) { return isApp(r) && !r.isPreview; });
    return ds.filter(function (r) { return cards.indexOf(r) < 0; }).map(rowHtml).join('') + (cards.length ? '<div class="app-cards">' + cards.map(appCard).join('') + '</div>' : '');
  }
  function drawTabs(items: any[]) {
    var tabs = $('#catTabs'), n = function (view: any) { return items.filter(function (r) { return inTab(view, r); }).length; };
    var shown = Object.keys(LIBRARY).filter(function (v) {
      if (v === S.view || v === 'catalog') return true;
      // Nothing to divide while there is only one type. An admin sees the tabs all the same: they are the ones who add apps.
      return S.data.me.isAdmin || (n('reports') > 0 && n('apps') > 0);
    });
    tabs.hidden = !items.length || shown.length < 2;
    redraw(tabs, shown.map(function (v) {
      return '<button data-go="' + v + '"' + (S.drafts ? ' data-drafts' : '') + (v === S.view ? ' aria-current="page"' : '') + '>' + LIBRARY[v] + ' (' + n(v) + ')' + '</button>';
    }).join(''));
    showOpenTab(tabs);
    // Published · Drafts, for people who have a draft to see: readers never do, so their Library has one row of tabs at most.
    var states = $('#catStates'), here = items.filter(function (r) { return inList(S.view, true, r); }), waiting = here.filter(isWaiting).length;
    states.hidden = !S.drafts && !items.some(function (r) { return r.isPreview; });
    var state = function (id: string, drafts: boolean, label: string, count: number, more: string) {
      return '<button class="tab" id="' + id + '" data-go="' + S.view + '"' + (drafts ? ' data-drafts' : '') + (drafts === !!S.drafts ? ' aria-current="page"' : '') + more + '>' + label + ' (' + count + ')</button>';
    };
    redraw(states, state('catPublished', false, 'Published', n(S.view) - here.length, '')
      + state('catDrafts', true, 'Drafts', here.length, waiting ? ' data-waiting title="' + waiting + ' waiting for review"' : ''));
  }
  /** Why the list is empty, and the way on. */
  function emptyText(items: any[]) {
    var d = S.data, adm = d.me.isAdmin, view = S.view;
    if (!items.length) return adm ? 'No reports yet. Add a report or build one with AI.' : emptyForNewcomer(d);
    if (!S.q && !S.topic) {
      if (S.drafts) return 'No drafts. A report or app that an editor or an AI sends waits here until it is published.';
      if (view === 'apps') return adm ? 'No apps yet. An app is something people use, such as a calculator or a checklist.<div style="margin-top:12px"><button class="btn" data-addrep="app">＋ Add app</button></div>' : 'No apps are shared with you.';
      return 'No reports yet.';
    }
    // What was searched for may stand in the other list of this tab, or in another tab.
    var hits = function (v: string, drafts: boolean) { return items.filter(function (r) { return inList(v, drafts, r) && matches(r); }).length; }, s = !!S.drafts;
    var at = ([[view, !s], ['catalog', s], ['catalog', !s]] as [string, boolean][]).filter(function (x) { return hits(x[0], x[1]); })[0], more = at ? hits(at[0], at[1]) : 0;
    var place = !at ? '' : at[1] !== s ? (at[1] ? 'Drafts' : 'Published') : 'All';
    return (s ? 'No drafts match.' : view === 'apps' ? 'No apps match.' : adm || more ? 'No reports match.'
      : 'No reports match. You see only the reports shared with you. If a colleague has one you need, ask for its link: opening it lets you request access.')
      + (more ? '<div style="margin-top:12px"><button class="btn" data-go="' + at[0] + '"' + (at[1] ? ' data-drafts' : '') + '>' + (more === 1 ? 'Show 1 match in ' + place : 'Show ' + more + ' matches in ' + place) + '</button></div>' : '');
  }
  /** Dashboard builder is for everybody who has it in the menu. */
  function mayDash() {
    var d = S.data; if (d.me.isGuest || !(d.env.tools || {}).builder) return false;
    return !!(d.me.isAdmin || (d.reports || []).some(function (r: any) { return r.canManage; }));
  }
  /** «Build with AI» is for people who may send a new report, or edit one. */
  function mayBuild() { return !!S.data.env.mayDraft || (S.data.reports || []).some(function (r: any) { return r.canManage; }); }
  /** ＋ Add: everything a person can begin here, in one place. Without anything to begin there is no button. */
  function drawAdd() {
    var d = S.data, may: Record<string, boolean> = { ai: !d.me.isGuest && mayBuild(), report: !!d.me.isAdmin, app: !!d.me.isAdmin, dash: mayDash() }, any = false;
    $$('#mm-add [data-new]').forEach(function (b) { var on = may[b.dataset.new]; b.style.display = on ? '' : 'none'; any = any || on; });
    $('#catAdd').style.display = any ? '' : 'none';
  }
  function renderCatalog() {
    if (!isLibrary(S.view)) return;                   // redrawn when somebody comes back to it (go)
    renderStart(); renderAsks();
    var d = S.data, items: any[] = d.reports || [];
    // The topic filter is remembered across visits: people who mostly look at Sales don't pick it again.
    if (S.topic === undefined) {
      try { S.topic = localStorage.getItem('dixi-topic') || ''; } catch (x) { S.topic = ''; }
    }
    if (S.nhom === undefined) {
      try { S.nhom = localStorage.getItem('dixi-nhom-theo') || ''; } catch (x) { S.nhom = ''; }
    }
    var by = Object.hasOwn(GROUPINGS, S.nhom) && S.nhom !== 'type' ? S.nhom : '';      // «by type» is what the tabs do now
    var appsTab = S.view === 'apps';
    // Nothing to group, sort or filter: a new installation, or a person without access.
    $('#catFilter').style.display = items.length ? '' : 'none';
    drawAdd();
    $('#catMore').style.display = d.me.isAdmin && d.env.luuBen ? '' : 'none';
    drawTabs(items);
    // The topics to choose from are the ones in use among the items this person sees. The number is for the open tab.
    var topics = topicsOf(items), here = items.filter(function (r) { return inList(S.view, S.drafts, r); });
    // Apps without data have no schedule and no age: those choices would do nothing, so the tab does not offer them.
    var still = appsTab && !here.some(hasData), sort = still && (S.sort === 'attention' || S.sort === 'stale') ? 'name' : S.sort;
    if (still && (by === 'lich' || by === 'tuoi')) by = '';
    var offer = function (select: string, value: string, on: boolean) { var o = $(select + ' option[value=' + value + ']'); o.hidden = o.disabled = !on; };
    offer('#nhomTheo', 'lich', !still); offer('#nhomTheo', 'tuoi', !still); offer('#sort', 'attention', !still); offer('#sort', 'stale', !still);
    var codes = items.some(function (r) { return r.canManage; }); offer('#sort', 'id', codes); if (!codes && sort === 'id') sort = 'name';
    $('#nhomTheo').value = by; $('#sort').value = sort;
    if (S.topic && !topics.some(function (x) { return x.name === S.topic; })) S.topic = '';     // renamed or gone: an empty list nobody can explain
    var sel = $('#topicSel'), options = '<option value="">All topics</option>' + topics.map(function (x) {
      var n = here.filter(function (r) { return r.topic === x.name; }).length;
      return n || x.name === S.topic ? '<option value="' + esc(x.name) + '" translate="no">' + esc(x.name) + ' (' + n + ')</option>' : '';
    }).join('');
    if (S.topicsDrawn !== options) sel.innerHTML = S.topicsDrawn = options;
    sel.value = S.topic || '';
    $('#topicRow').style.display = topics.length ? '' : 'none';
    // A topic hides items, also on the next visit: the button says which one. Order and grouping hide nothing.
    var filterText = S.topic ? '<span>Filter:</span> <span class="flt-t" translate="no">' + esc(S.topic) + '</span>' : 'Filter';
    if (S.filterDrawn !== filterText) $('#filterBtn').innerHTML = S.filterDrawn = filterText;
    $('#filterBtn').classList.toggle('on', !!S.topic);

    var rows = sortRows(here.filter(matches), sort), apps = rows.filter(isApp).length, reports = rows.length - apps;
    // The tabs count everything; this line says what the search and the filter left, and what is waiting.
    var late = rows.filter(isLate).length, sub: string[] = [];
    if (S.q || S.topic) {
      if (!appsTab && (reports || !apps)) sub.push(reports + (reports === 1 ? ' report' : ' reports'));
      if (appsTab || apps) sub.push(apps + (apps === 1 ? ' app' : ' apps'));
    }
    var waiting = rows.filter(isWaiting).length;
    if (waiting) sub.push(waiting + ' waiting for review');
    if (late) sub.push(late + ' with outdated data');
    $('#catSub').innerHTML = sub.map(function (x) { return '<span>' + x + '</span>'; }).join(' · ');      // one span each, so that each is translated by itself
    // Cards stand on the page itself, rows in the usual frame.
    $('#list').classList.toggle('bare', appsTab && !by && rows.length > 0 && !S.drafts);
    if (!rows.length) {
      // What is being typed in the request survives the redraw every ten seconds.
      if ($('#askNote') && !items.length && !d.asked) return;
      return redraw($('#list'), '<div class="empty">' + emptyText(items) + '</div>');
    }
    // Without a grouping the reports still stand above the apps, each under its heading. Drafts are few, and a row says when it is an app.
    var how = S.groupedBy = by || (apps && reports && !S.drafts ? 'type' : '');
    if (!how) return redraw($('#list'), itemsHtml(rows));
    // Keep the sort order WITHIN each group: grouping only gathers rows, it does not reshuffle the order the person just picked.
    var grouping = GROUPINGS[how], order: any[] = [], byGroup: Dict = {};
    rows.forEach(function (r: any) {
      var g = grouping(r);
      if (!byGroup[g.khoa]) { byGroup[g.khoa] = { ten: g.ten, uu: g.uu, own: g.own, ds: [] }; order.push(g.khoa); }
      byGroup[g.khoa].ds.push(r);
    });
    order.sort(function (a: any, b: any) { return String(byGroup[a].uu) < String(byGroup[b].uu) ? -1 : 1; });
    var gap = foldedGroups(how);
    redraw($('#list'), order.map(function (k) {
      var g = byGroup[k], isFolded = gap.indexOf(k) >= 0;
      return '<button class="nh" type="button" data-nhom="' + esc(k) + '" aria-expanded="' + (isFolded ? 'false' : 'true') + '">'
        + '<span class="mui">▾</span>' + (g.own ? '<span translate="no">' + esc(g.ten) + '</span>' : esc(g.ten))
        + '<span class="dem">' + g.ds.length + '</span></button>'
        + (isFolded ? '' : itemsHtml(g.ds));
    }).join(''));
  }
