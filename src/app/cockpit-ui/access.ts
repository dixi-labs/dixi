/* Access overview of all reports, and «Check a person’s access». Part of the cockpit page: see index.js. */
  function renderMine() {
    var mine = (S.data.reports || []).filter(function (r: any) { return r.canManage; });
    $('#mineList').innerHTML = mine.length ? sortRows(mine).map(rowHtml).join('') : '<div class="empty">You do not manage any reports.</div>';
    $('#mineNote').textContent = '';
  }
  function renderAclPage() {
    // Read r.quyen (new ledger), not r.acl — the first pass removed the acl field from the snapshot
    // but forgot this page, so it stayed empty even when there were reports.
    var all = (S.data.reports || []).filter(function (r: any) { return r.quyen; });
    var today = S.data.env.today;
    var grantName = function (g: any) { return g.kieu === 'nhom' ? groupName(g.id) : g.id; };
    var ownersOfReport = function (r: any) { return (r.quyen || []).filter(function (g: any) { return g.vai === 'chu' && g.kieu !== 'all'; }).map(grantName); };
    // «Check a person's access» first: the question admins ask most. Built once, so typing survives the 10 s refresh.
    if (!$('#nhuIn')) {
      $('#aclGroups').innerHTML = '<div class="card"><div class="actions" style="margin:0">'
        + '<input class="btn" style="flex:1;min-width:240px;text-align:left" id="nhuIn" type="search" placeholder="Check access by email, e.g. email@' + window.DIXI_CFG.viDu + '">'
        + '<button class="btn primary" id="nhuXem">Check</button></div>'
        + '<p class="note" style="margin:6px 0 0">Shows the accessible reports, the access source and the visible rows.</p>'
        + '<div id="nhuRa"></div></div>';
    }
    var allOwners: any[] = [];
    all.forEach(function (r: any) { ownersOfReport(r).forEach(function (c: any) { if (allOwners.indexOf(c) < 0) allOwners.push(c); }); });
    allOwners.sort();
    var publicFilter = S.aclLocChung || '', ownerFilter = S.aclLocChu || '';
    if (ownerFilter && allOwners.indexOf(ownerFilter) < 0) ownerFilter = S.aclLocChu = '';
    var rows = all.filter(function (r: any) {
      var isPublic = (r.quyen || []).some(function (g: any) { return g.kieu === 'all'; });
      if (publicFilter === 'rieng' && isPublic) return false;
      if (publicFilter === 'all' && !isPublic) return false;
      if (ownerFilter && ownersOfReport(r).indexOf(ownerFilter) < 0) return false;
      return true;
    });
    var count = function (n: any, one: string, many: string) { return n + ' ' + (n === 1 ? one : many); };
    $('#aclReports').innerHTML = '<div class="acl-loc">'
      + '<select class="sel" id="aclLocChung" aria-label="General access">'
      + '<option value=""' + (publicFilter ? '' : ' selected') + '>Any access</option>'
      + '<option value="rieng"' + (publicFilter === 'rieng' ? ' selected' : '') + '>🔒 Only people added</option>'
      + '<option value="all"' + (publicFilter === 'all' ? ' selected' : '') + '>🏢 Everyone at ' + esc(window.DIXI_CFG.org) + '</option></select>'
      + '<select class="sel" id="aclLocChu" aria-label="Owner"><option value="">Any owner</option>'
      + allOwners.map(function (c) { return '<option value="' + esc(c) + '"' + (ownerFilter === c ? ' selected' : '') + ' translate="no">' + esc(c) + '</option>'; }).join('') + '</select>'
      + '<span class="note">' + count(rows.length, 'report', 'reports') + '</span></div>'
      + (rows.length ? '<div class="card" style="padding:0"><table class="t fit"><thead><tr><th>Report</th><th style="width:190px">General access</th><th style="width:20%">People &amp; groups</th><th class="c3" style="width:140px">Row-level security</th><th class="c3" style="width:19%">Owner</th></tr></thead><tbody>'
        + rows.map(function (r: any) {
          var q = r.quyen || [];
          var isPublic = q.some(function (g: any) { return g.kieu === 'all'; });
          var live = q.filter(function (g: any) { return g.kieu !== 'all' && !(g.den && g.den < today); });
          var nN = live.filter(function (g: any) { return g.kieu === 'nguoi'; }).length;
          var nG = live.filter(function (g: any) { return g.kieu === 'nhom'; }).length;
          var expired = q.filter(function (g: any) { return g.den && g.den < today; }).length;
          var ownersOf = ownersOfReport(r);
          var parts: any[] = [];
          if (nN) parts.push(count(nN, 'person', 'people'));
          if (nG) parts.push(count(nG, 'group', 'groups'));
          return '<tr class="dong-mo" data-aclfix="' + esc(r.id) + '" title="Open sharing">'
            + '<td class="nm"><b>' + esc(r.title) + '</b><br><span class="rid">' + esc(codeOf(r.id)) + '</span></td>'
            + '<td>' + (isPublic ? '<span class="badge b-ok">🏢 Everyone</span>' : '<span class="badge b-mute">🔒 Only people added</span>') + '</td>'
            + '<td class="' + (parts.length || expired ? '' : 'c2') + '">' + (parts.length ? esc(parts.join(' · ')) : '<span class="note">—</span>') + (expired ? ' <span class="badge b-warn">' + expired + ' expired</span>' : '') + '</td>'
            + '<td class="c3">' + (r.rls ? '<span class="badge b-brand">On</span>' : '<span class="note">Off</span>') + '</td>'
            + '<td class="' + (ownersOf.length ? 'c3' : '') + '">' + (ownersOf.length ? '<span translate="no">' + esc(ownersOf.join(', ')) + '</span>' : '<span class="badge b-err">No owner</span>') + '</td></tr>';
        }).join('') + '</tbody></table></div>'
        : '<div class="empty">' + (all.length ? 'No reports match these filters.' : 'No reports.') + '</div>');
  }
  function renderViewAs(j: any) {
    var box = $('#nhuRa'); if (!box) return;
    var roleNames = S.data.env.vaiTen;
    // Row-level security column: only when one of the listed reports uses it.
    var hasRls = j.reports.some(function (r: any) { return !!r.rls; });
    var oRls = function (r: any) {
      if (!hasRls) return '';
      if (!r.rls) return '<td class="note">—</td>';
      if (!r.vai) return '<td class="note">—</td>';
      var sc = r.rls.scope;
      return '<td>' + (sc === null ? '<b>All data</b>'
          : r.rls.none ? '<span class="badge b-err">No rows</span>' : '<span translate="no">' + esc(r.rls.text) + '</span>')
        + '<br><a class="note" target="_blank" rel="noopener" href="r/' + encodeURIComponent(r.id) + '?as=' + encodeURIComponent(j.email) + '">View as this person</a></td>';
    };
    box.innerHTML = '<div style="overflow-x:auto;margin-top:12px"><table class="t">'
      + '<thead><tr><th>Report</th><th>Role</th><th>Access source</th>' + (hasRls ? '<th>Data scope</th>' : '') + '</tr></thead><tbody>'
      + j.reports.map(function (r: any) {
        return '<tr><td>' + esc(r.title) + '<br><span class="rid">' + esc(r.id) + '</span></td>'
          + '<td>' + (r.vai ? '<b>' + esc(roleNames[r.vai] || r.vai) + '</b>' : '<span class="badge b-err">No access</span>') + '</td>'
          + '<td class="note">' + (r.nguon.length
            ? r.nguon.map(function (n: any) {
              return esc(n.qua) + ' → ' + esc(roleNames[n.vai] || n.vai) + (n.het ? ' <b>(expired ' + esc(fmtD(n.den)) + ')</b>' : n.den ? ' (until ' + esc(fmtD(n.den)) + ')' : '');
            }).join('<br>')
            : 'no access') + '</td>' + oRls(r) + '</tr>';
      }).join('') + '</tbody></table></div>'
      + '<p class="note">' + esc(j.email) + (j.laAdmin ? ' is an <b>admin</b> and can view all reports.' : '')
      + (j.daVao ? ' Has signed in before.' : ' <b>Never signed in.</b> Verify the email address.') + '</p>';
  }
