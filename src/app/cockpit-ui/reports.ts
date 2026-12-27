/* Reports: the list, its rows and order, and Getting started. Part of the cockpit page: see index.js. */
  // Report kind was inferred from the FIRST LETTER of the display code — the first convention (A001… are
  // periodic reports, B001 are analyses). No new field, so nothing to type by hand and
  // no second source of truth; change the code and the group follows.
  // Read from the admin-managed book file (env.loai); keep the two built-in kinds as a base so the
  // right names still show before the book file exists or when the connection drops.
  function kindTable() { return Object.assign({ report: 'Report', dashboard: 'Dashboard', analysis: 'Analysis', tool: 'Tool' }, (S.data && S.data.env && S.data.env.loai) || {}); }
  /** A tool (kind «tool») is listed under Tools, everything else under Reports. */
  function isTool(r: any) { return (r && r.tag) === 'tool'; }
  function kindName(id: any) { return kindTable()[id] || String(id || ''); }
  function kindOf(r: any) {
    // The tag is what the server returns (set by hand, or inferred from the code when nobody set one). The UI
    // does NOT guess any more — that guess was exactly what forced a code change to change the tag.
    var tg = r.tag || '';
    if (!tg) return { ma: '', ten: 'Untagged' };
    return { ma: tg, ten: kindName(tg) };
  }
  // Which group, what the group is called, and group order — one small function per grouping. Order
  // (`uu`) decides which group sits on top: what needs attention comes first, not a mechanical A–Z.
  var GROUPINGS: Dict = {
    // Reports first, then the other built-in kinds, then the kinds people added, by name.
    loai: function (r: any) {
      var kindInfo = kindOf(r), at = ['report', 'dashboard', 'analysis', 'tool'].indexOf(kindInfo.ma);
      return { khoa: kindInfo.ma || 'z', ten: kindInfo.ten, uu: at >= 0 ? String(at) : '9' + String(kindInfo.ten || '').toLowerCase() };
    },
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
      // Monthly, weekly: «older than a week» is what they are; what matters is whether this is the latest one.
      if (a && a.every !== 'day' && n! > 2) return a.state === 'ok' ? { khoa: 'm', ten: 'Latest month or week', uu: '1' } : { khoa: 'd', ten: 'Older than a week', uu: '4' };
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
  function rowHtml(r: any) {
    // Status badge shows ONLY when something is up: "Ready" stuck on every row
    // says nothing and just makes the row longer.
    var meta = ['<span class="rid">' + esc(codeOf(r.id)) + '</span>'];
    var kindInfo = kindOf(r);
    if (kindInfo.ma) meta.push('<span class="badge b-mute" title="Kind">' + esc(kindInfo.ten) + '</span>');
    if (r.phase !== 'san-sang') meta.push(phaseBadge(r));
    if (r.isPreview) meta.push('<span class="badge b-warn" title="Not published">Draft</span>');
    var sender = r.isPreview && r.preview && r.preview.by || '';
    if (sender && sender.toLowerCase() !== String(S.data.me.email).toLowerCase()) meta.push('<span>Sent by <span translate="no">' + esc(sender) + '</span></span>');
    // "Manual upload" says exactly what to do to update it, while "built elsewhere"
    // only describes where it comes from — people browsing the list don't need that.
    if (r.external) meta.push('<span class="badge b-brand" title="Updated by uploading a new file">Manual</span>');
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
    if (r.error) {
      var friendly = friendlyError(r.error);
      meta.push('<span class="badge b-err" title="' + esc(r.error) + '">' + (friendly ? 'No data access' : 'Error: ' + esc(r.error.slice(0, 70))) + '</span>');
    }

    var right = [ageBadge(r)];
    if (r.snap && r.periods && r.periods.length) {
      right.push('<select class="sel" data-period="' + esc(r.id) + '" title="Data period">'
        + periodPicker(r.periods, r.activePeriod) + '</select>');
    }
    // With no build yet, the left-hand badge already says so; don't repeat it.
    if (r.ready) right.push('<a class="btn primary" id="open-' + esc(r.id) + '" href="r/' + esc(r.id) + (r.snap ? '?period=' + esc(r.activePeriod) : '') + (r.canManage ? '#dixi-edit' : '') + '" target="_blank" rel="noopener">Open</a>');
    // A draft whose last run failed has nothing to publish: the same place opens the reason.
    if (r.choKichHoat) right.push(r.error ? '<button class="btn" data-drafterr="' + esc(r.id) + '">View error</button>'
      : r.approval === 'changes' ? '<button class="btn" data-drafterr="' + esc(r.id) + '">Changes requested</button>'
      : r.approval === 'you' && !S.data.env.mayPackage ? '<button class="btn primary" data-drafterr="' + esc(r.id) + '">Review</button>'
      : !S.data.env.mayPackage ? '<span class="note">Waiting for an admin to publish</span>'
      : '<button class="btn primary" data-kichhoat="' + esc(r.id.replace(/-preview$/, '')) + '">Publish</button>');
    // Secondary actions go into one button, so the right column has the same height on every row.
    var busy = r.phase === 'dang-dung' || r.phase === 'cho-dung';
    // Print / PDF and the data as Excel are for EVERY reader (15.12.2026: viewers had no way to reach them — they
    // lived only in the Manage panel). Both follow the period picked on the row.
    var openLink = r.ready ? '<a href="r/' + esc(r.id) + (r.snap ? '?period=' + esc(r.activePeriod) + '&' : '?') + 'print=1" id="print-' + esc(r.id) + '" target="_blank" rel="noopener"'
        + ' title="Opens the report and the print dialog. Select Save as PDF to create a PDF file.">' + ic('doc') + 'Print / PDF</a>'
        + '<button data-xlsx="' + esc(r.id) + '" data-xperiod="' + esc(r.snap && r.activePeriod || '') + '" id="xl-' + esc(r.id) + '" title="Report data, one sheet per dataset">' + ic('download') + 'Download data (Excel)</button>' : '';
    var manageHtml = r.canManage ? (r.external
          ? '<button data-upnew="' + esc(r.id) + '">' + ic('refresh') + 'Upload new version</button>'
          : '<button data-refresh="' + esc(r.id) + '"' + (busy ? ' disabled' : '') + '>' + ic('refresh') + 'Refresh data</button>')
        + '<button data-manage="' + esc(r.id) + '">' + ic('gear') + 'Manage</button>'
        + (S.data.me.isAdmin && r.goDuoc && !r.isPreview ? '<button data-delreport="' + esc(r.id) + '">' + ic('trash') + 'Delete report…</button>' : '') : '';
    if (openLink || manageHtml) {
      right.push('<div class="more"><button class="btn" data-more="' + esc(r.id) + '" title="More actions" aria-label="More actions for ' + esc(r.title) + '">' + ic('more') + '</button>'
        + '<div class="more-menu" id="mm-' + esc(r.id) + '">' + openLink + manageHtml + '</div></div>');
    }
    // The source note must stay reachable, but it is long and only needed when someone wonders —
    // hang it on the ⓘ next to the title, full text on hover. The full version is in the Manage panel.
    var info = r.ghiChu ? '<span class="r-info" title="' + esc(r.ghiChu) + '">i</span>' : '';
    return '<div class="row"' + (r.canManage ? ' data-row="' + esc(r.id) + '" title="Click to manage"' : '') + '><div><div class="r-title">' + esc(r.title) + info + '</div><div class="r-meta">' + meta.join('') + '</div></div>'
      + '<div class="r-right">' + right.join('') + '</div></div>';
  }
  function sortRows(rows: any) {
    var by = S.sort;
    return rows.slice().sort(function (a: any, b: any) {
      // localeCompare: 'p&l' and 'P&L' sort together, and accented letters sort in alphabet order.
      if (by === 'name') return String(a.title).localeCompare(String(b.title), 'vi', { sensitivity: 'base', numeric: true });
      // Sort by ma(id) — the SAME function that draws the label on screen. It used to sort by the technical key
      // (like `sales`, `006`), so the picker said «Report code» while the order shown was
      // A006 · A004 · A005 · A002 · A001. numeric:true puts A2 before A10.
      if (by === 'id') return codeOf(a.id).localeCompare(codeOf(b.id), 'vi', { numeric: true });
      if (by === 'fresh') return (b.builtAt || 0) - (a.builtAt || 0);
      return String(a.builtFor || '') < String(b.builtFor || '') ? -1 : 1;    // oldest data first
    });
  }
  // ── Getting started (15.12.2026): five steps from a fresh install to a report the team receives ─────────────
  // Admins only, hidden once every step is done or when dismissed. Steps tick themselves from what exists.
  function renderStart() {
    var box = $('#startCard'); if (!box || !S.data) return;
    var d = S.data, me = d.me || {};
    var hideStart = false; try { hideStart = localStorage.getItem('dixi-start-hidden') === '1'; } catch (e) {}
    if (!me.isAdmin || me.isDemo || hideStart || S.view !== 'catalog') { box.innerHTML = ''; return; }
    if (S.connN === undefined) {
      S.connN = 0;
      fetch('_connections').then(function (r) { return r.json(); }).then(function (j: any) { S.connN = (j.items || []).length; renderStart(); }).catch(function () {});
    }
    var rs = (d.reports || []).filter(function (r: any) { return !r.isPreview; });
    var isSample = function (r: any) { return /^sample-/.test(r.id); };
    var ownRows = rs.filter(function (r: any) { return !isSample(r); });
    var canRefresh = ownRows.filter(function (r: any) { return !r.external; });       // an uploaded page has nothing to refresh
    var steps = [
      { xong: rs.some(isSample) || ownRows.length > 0, ten: 'Explore sample reports', mo: 'Fictional data: three finished reports, one that refreshes and shows each person only their region, and a table for Explore.', nut: '<button class="btn sm" id="stSamples">Load samples</button>' },
      { xong: S.connN > 0, ten: 'Connect your data', mo: 'Databricks, BigQuery, Postgres, SQL Server, Snowflake, Google Sheets, Excel 365…', nut: '<button class="btn sm" data-go="conn">Open Connections</button>' },
      { xong: ownRows.length > 0, ten: 'Build your first report with AI', mo: 'Describe the report to Claude, ChatGPT or another AI assistant, review the preview, then publish it.', nut: '<button class="btn sm" id="stAi">Build with AI</button> <a class="lk" href="help/first-report" target="_blank" rel="noopener">Step-by-step guide</a> · <a class="lk" href="help/where-to-start" target="_blank" rel="noopener">Never made a report before?</a>' },
      { xong: ownRows.some(function (r: any) { return (r.quyen || []).some(function (g: any) { return g.vai !== 'chu'; }); }), ten: 'Share the report with your team', mo: 'Viewers are free of charge. Add people or groups on the Sharing tab of the report.', nut: ownRows.length ? '<button class="btn sm" data-stopen="' + esc(ownRows[0].id) + '" data-sttab="acl">Open Sharing</button>' : '' },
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
  function renderCatalog() {
    renderStart(); renderAsks();
    var d = S.data, q = S.q;
    // The kind filter choice is remembered across visits — people who mostly view Analysis don't pick it again.
    if (S.loai === undefined) {
      try { S.loai = localStorage.getItem('dixi-loc-loai') || ''; } catch (x) { S.loai = ''; }
    }
    if (S.nhom === undefined) {
      try {
        var savedGrouping = localStorage.getItem('dixi-nhom-theo');
        S.nhom = savedGrouping === null ? 'loai' : savedGrouping;     // never chosen → group by kind
      } catch (x) { S.nhom = 'loai'; }
    }
    var wantPreview = S.view === 'preview';
    var wantTools = S.view === 'tools';
    $('#catTitle').textContent = wantTools ? 'Tools' : 'Reports';
    var noneYet = !(d.reports || []).length;         // nothing to group, sort or search: a new installation, or a person without access
    if ($('#nhomTheo')) $('#nhomTheo').style.display = wantTools || noneYet ? 'none' : '';
    // Sorting, «Sync from storage» and «Add report» belong to Reports: Tools reuses this view but has none of them.
    if ($('#sort')) $('#sort').style.display = wantTools || noneYet ? 'none' : '';
    if ($('#addRep')) $('#addRep').style.display = !wantTools && d.me.isAdmin ? '' : 'none';
    if ($('#aiOpen')) $('#aiOpen').style.display = !wantTools && !d.me.isGuest ? '' : 'none';
    if ($('#catMore')) $('#catMore').style.display = !wantTools && d.me.isAdmin && d.env.luuBen ? '' : 'none';
    // Published | Drafts: a draft (preview) is a state of a report, so it is a tab here, not a menu item.
    var draftCount = (d.reports || []).filter(function (r: any) { return r.isPreview; }).length;
    var tabs = $('#catTabs');
    if (tabs) {
      tabs.hidden = wantTools || (!draftCount && !wantPreview);
      tabs.innerHTML = '<button data-go="catalog" role="tab" aria-pressed="' + !wantPreview + '">Published</button>'
        + '<button data-go="preview" role="tab" aria-pressed="' + wantPreview + '" title="Not published">Drafts (' + draftCount + ')</button>';
    }
    // The kind list is built from the data itself, so adding a C-code later gets its own filter entry.
    var all = (d.reports || []).filter(function (r: any) { return !r.isPreview && (!wantTools || isTool(r)); });
    var kindList: any[] = [];
    all.forEach(function (r: any) {
      var kindInfo = kindOf(r);
      if (kindInfo.ma && !kindList.some(function (x) { return x.ma === kindInfo.ma; })) kindList.push(kindInfo);
    });
    kindList.sort(function (a: any, b: any) { return a.ma < b.ma ? -1 : 1; });
    var sel = $('#locLoai');
    if (sel) {
      var needsRedraw = sel.options.length !== kindList.length + 1;
      if (needsRedraw) {
        sel.innerHTML = '<option value="">All kinds</option>' + kindList.map(function (x) {
          return '<option value="' + esc(x.ma) + '">' + esc(x.ten) + ' ('
            + all.filter(function (r: any) { return kindOf(r).ma === x.ma; }).length + ')</option>';
        }).join('');
      }
      sel.value = S.loai || '';
      // With a single kind the filter just takes up space; Tools has one kind by definition.
      sel.style.display = kindList.length > 1 && !wantTools ? '' : 'none';
    }
    var rows = sortRows((d.reports || []).filter(function (r: any) {
      if (wantPreview !== !!r.isPreview) return false;
      if (!wantPreview && wantTools && !isTool(r)) return false;
      if (!wantTools && S.loai && kindOf(r).ma !== S.loai) return false;
      // Also search by display code: typing «A004» must find it. Same slip as the sorting —
      // v40 added the code where rows are drawn but forgot two other places that read the report identity.
      return !q || (r.title + ' ' + r.id + ' ' + codeOf(r.id)).toLowerCase().indexOf(q) >= 0;
    }));
    var stale = rows.filter(function (r: any) { return !r.age || r.age.late; }).length;
    // "keep the latest N periods" is already in the Manage panel; not repeated here.
    var tools = wantTools && !q ? toolSan(d) : [];
    // One big card per tool: icon, name, what it is for, how many things it holds, one main action.
    // Every action button has the same size; the Builder opens in a new tab, said by its title, not by a wider label.
    var toolsHtml = tools.length ? '<div class="tool-cards">' + tools.map(function (t) {
      var buttons = t.href
        ? '<a class="btn primary tc-go" href="' + esc(t.href) + '" target="_blank" rel="noopener" title="Opens in a new tab">Open</a>'
        : '<button class="btn primary tc-go" data-go="' + t.view + '">Open</button>';
      return '<div class="tool-card"' + (t.view ? ' data-go="' + t.view + '"' : '') + '>'
        + '<div class="tc-ic">' + ic(t.icon) + '</div>'
        + '<div class="tc-t">' + esc(t.ten) + '</div>'
        + '<div class="tc-d">' + esc(t.moTa) + '</div>'
        + '<div class="tc-f"><span class="tc-n">' + t.dem.map(esc).join(' · ') + '</span>' + buttons + '</div></div>';
    }).join('') + '</div>'
      + (rows.length ? '<h4 class="tool-h">Uploaded tools</h4>' : '') : '';
    var total = rows.length + tools.length;
    $('#catSub').textContent = total + (wantTools ? (total === 1 ? ' tool' : ' tools') : (rows.length === 1 ? ' report' : ' reports'))
      + (S.loai && !wantTools ? ' · ' + kindName(S.loai) : '')
      + (stale ? ' · ' + stale + ' with outdated data' : '');
    var by = S.nhom && GROUPINGS[S.nhom] ? S.nhom : '';
    var selN = $('#nhomTheo'); if (selN) selN.value = by;
    if (wantTools) by = '';                          // Tools has no grouping control
    // Tools: the cards stand on the page itself; uploaded tools keep the usual bordered list below them.
    $('#list').classList.toggle('bare', wantTools && !!tools.length);
    if (!rows.length && tools.length) {
      $('#list').innerHTML = toolsHtml;
    } else if (!rows.length) {
      // What is being typed in the request survives the redraw every ten seconds.
      var typed = $('#askNote'); if (typed && noneYet && !d.asked) return;
      $('#list').innerHTML = '<div class="empty">' + (wantPreview ? 'No drafts.' : wantTools ? 'No tools match.' : noneYet ? (d.me.isAdmin ? 'No reports yet. Add a report or build one with AI.'
        : emptyForNewcomer(d)) : !S.q && !S.loai && !d.reports.some(function (r: any) { return !r.isPreview; }) ? 'No published reports yet. Review and publish a report in Drafts.' : d.me.isAdmin ? 'No reports match.' : 'No reports match. You see only the reports shared with you. If a colleague has one you need, ask for its link: opening it lets you request access.') + '</div>';
    } else if (!by) {
      $('#list').innerHTML = tools.length ? toolsHtml + '<div class="list">' + rows.map(rowHtml).join('') + '</div>' : rows.map(rowHtml).join('');
    } else {
      // Keep the sort order WITHIN each group: grouping only gathers rows, it does not reshuffle
      // the order the person just picked.
      var grouping = GROUPINGS[by], order: any[] = [], byGroup: Dict = {};
      rows.forEach(function (r: any) {
        var g = grouping(r);
        if (!byGroup[g.khoa]) { byGroup[g.khoa] = { ten: g.ten, uu: g.uu, ds: [] }; order.push(g.khoa); }
        byGroup[g.khoa].ds.push(r);
      });
      order.sort(function (a: any, b: any) { return String(byGroup[a].uu) < String(byGroup[b].uu) ? -1 : 1; });
      var gap = foldedGroups(by);
      $('#list').innerHTML = toolsHtml + order.map(function (k) {
        var g = byGroup[k], isFolded = gap.indexOf(k) >= 0;
        return '<button class="nh" type="button" data-nhom="' + esc(k) + '" aria-expanded="' + (isFolded ? 'false' : 'true') + '">'
          + '<span class="mui">▾</span>' + esc(g.ten)
          + '<span class="dem">' + g.ds.length + '</span></button>'
          + (isFolded ? '' : g.ds.map(rowHtml).join(''));
      }).join('');
    }
  }
