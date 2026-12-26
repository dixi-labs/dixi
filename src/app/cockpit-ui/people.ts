/* Sharing → People. Part of the cockpit page: see index.js. */
  // People (14.12.2026): person-centric - who Dixi knows, what each can open, admin label, last sign-in.
  // The report-centric list (old Access) and Admins are tabs of the same menu item.
  function drawPeopleTabs(cur: any) {
    var tabs = [['people', 'People'], ['acl', 'By report'], ['scopes', 'Data scopes'], ['admins', 'Admins']];
    $$('[data-ptabs]').forEach(function (el) {
      el.innerHTML = tabs.map(function (t) { return '<button data-go="' + t[0] + '" aria-pressed="' + (t[0] === cur) + '">' + t[1] + '</button>'; }).join('');
    });
  }
  function renderPeople() {
    var box = $('#pplWrap'); if (!box) return;
    fetch('_people').then(function (r) { return r.json(); }).then(function (d: any) {
      if (d.error) { box.innerHTML = '<div class="empty">' + esc(d.error) + '</div>'; return; }
      S.people = d; drawPeople();
    }).catch(function (e: any) { box.innerHTML = '<div class="empty">Could not read: ' + esc(e.message) + '</div>'; });
  }
  function drawPeople() {
    var d = S.people; if (!d || !$('#pplWrap')) return;
    var filter = S.pplLoc || '', q = String(S.pplQ || '').trim().toLowerCase();
    var fits = function (p: any, f?: string) {
      var filter = f === undefined ? S.pplLoc || '' : f;
      if (q && (p.email + ' ' + (p.name || '')).toLowerCase().indexOf(q) < 0) return false;
      if (filter === 'never') return !p.lastSeen;
      if (filter === 'idle') return !p.lastSeen || ageDays(p.lastSeen)! > 90;
      if (filter === 'expiring') return p.expiring > 0;
      if (filter === 'admin') return p.admin;
      if (filter === 'none') return !p.admin && !p.view;
      return true;
    };
    var ds = d.people.filter(function (p: any) { return fits(p); });
    var count = function (f: string) { return d.people.filter(function (p: any) { return fits(p, f); }).length; };
    $('#pplSub').textContent = ds.length + (ds.length === 1 ? ' person' : ' people');
    // Search + audit filters are drawn once (typing must survive redraws), the table below them is redrawn.
    if (!$('#pplQ')) {
      $('#pplWrap').innerHTML = '<div class="acl-loc"><input class="btn" type="search" id="pplQ" style="flex:1;min-width:220px;text-align:left" aria-label="Search people" placeholder="Search by name or email">'
        + '<select class="sel" id="pplLoc" aria-label="Filter"></select></div><div id="pplBang"></div>';
    }
    $('#pplLoc').innerHTML = [['', 'All people'], ['never', 'Never signed in'], ['idle', 'Not signed in for 90 days'],
      ['expiring', 'Access ending within 14 days'], ['none', 'No access to any report'], ['admin', 'Admins']].map(function (o) {
      return '<option value="' + o[0] + '"' + (filter === o[0] ? ' selected' : '') + '>' + o[1] + (o[0] ? ' (' + count(o[0]) + ')' : '') + '</option>';
    }).join('');
    $('#pplBang').innerHTML = '<div class="card" style="padding:0"><div><table class="t fit"><thead><tr><th>Person</th><th style="width:15%">Role</th><th style="width:20%">Can open</th><th class="c3" style="width:20%">Groups</th><th class="c2" style="width:130px">Last signed in</th><th style="width:36px"></th></tr></thead><tbody>'
      + (ds.map(function (p: any) {
        var role = p.admin ? '<span class="badge b-brand">Admin</span>' : p.own ? 'Owner of ' + p.own : p.edit ? 'Editor' : p.view ? 'Viewer' : '<span class="note">No access</span>';
        var isOpen = S.pplMo === p.email;
        return '<tr class="dong-mo" data-pplmo="' + esc(p.email) + '" title="View the access of this person"><td class="nm"><b>' + esc(p.name || p.email.split('@')[0]) + '</b><div class="note" translate="no">' + esc(p.email) + '</div></td><td>' + role + '</td>'
          + '<td>' + (p.admin ? 'All ' + d.reports + ' reports' : p.view + ' of ' + d.reports)
          + (p.expiring ? ' <span class="badge b-warn">' + p.expiring + ' ending soon</span>' : '') + (!p.admin && p.edit ? '<div class="note">can edit ' + p.edit + '</div>' : '') + '</td>'
          + '<td class="note c3">' + (p.groups.length ? esc(p.groups.join(', ')) : '—') + '</td>'
          + '<td class="c2">' + (p.lastSeen ? esc(dayBefore(p.lastSeen)) : '<span class="badge b-warn">Never</span>') + '</td>'
          + '<td class="act" style="color:var(--muted)">' + (isOpen ? '▴' : '▾') + '</td></tr>'
          + (isOpen ? '<tr><td colspan="6" style="background:var(--surface-2)"><div id="pplChiTiet">' + (S.pplCt || '<p class="note">Loading…</p>') + '</div></td></tr>' : '');
      }).join('') || '<tr><td colspan="6" class="note">No people match.</td></tr>')
      + '</tbody></table></div></div>'
      + '<p class="note">To remove access granted through a group, remove the person from the group. '
      + 'A group defined by an email domain always includes everyone at that domain.</p>';
  }
  /** One person opened in the list: what they can open and why (same answer as «View as»), plus Revoke. */
  function openPerson(email: any) {
    if (S.pplMo === email) { S.pplMo = null; S.pplCt = ''; return drawPeople(); }
    S.pplMo = email; S.pplCt = ''; drawPeople();
    fetch('_nhu?email=' + encodeURIComponent(email))
      .then(function (r) { return r.json().then(function (j: any) { if (!r.ok) throw new Error(j.error || ('HTTP ' + r.status)); return j; }); })
      .then(function (j: any) {
        if (S.pplMo !== email) return;
        var p = (S.people.people || []).filter(function (x: any) { return x.email === email; })[0] || {};
        var openable = j.reports.filter(function (r: any) { return r.vai; });
        var roleNames = S.data.env.vaiTen;
        var hasRls = openable.some(function (r: any) { return !!r.rls; });
        S.pplCt = '<div style="padding:4px 2px">'
          + (openable.length ? '<table class="t"><thead><tr><th>Report</th><th>Role</th><th>Access source</th>' + (hasRls ? '<th>Data scope</th>' : '') + '</tr></thead><tbody>'
            + openable.map(function (r: any) {
              var sc = r.rls ? r.rls.scope : undefined;
              return '<tr><td><b>' + esc(r.title) + '</b></td><td>' + esc(roleNames[r.vai] || r.vai) + '</td><td class="note">'
                + r.nguon.map(function (n: any) { return esc(n.qua) + (n.het ? ' (expired ' + esc(fmtD(n.den)) + ')' : n.den ? ' (until ' + esc(fmtD(n.den)) + ')' : ''); }).join('<br>') + '</td>'
                + (hasRls ? '<td>' + (sc === undefined ? '<span class="note">—</span>' : sc === null ? 'All data' : r.rls.none ? '<span class="badge b-err">No rows</span>' : '<span translate="no">' + esc(r.rls.text) + '</span>') + sourceText(r) + '</td>' : '') + '</tr>';
            }).join('') + '</tbody></table>'
            : '<p class="note">' + (j.laAdmin ? 'Admins can open all reports.' : 'No access to any report.') + '</p>')
          + (!p.admin && (p.direct || (p.listGroups || []).length)
            ? '<div class="actions" style="margin-top:10px"><button class="btn danger" data-pplthuhoi="' + esc(email) + '">Revoke access…</button>'
              + '<span class="note">' + (p.direct ? 'Direct access to ' + p.direct + ' report' + (p.direct === 1 ? '' : 's') : 'No direct access') + '</span></div>'
            : (p.admin ? '<p class="note">Admins can open every report. Remove admin rights on the Admins tab.</p>' : ''))
          + '</div>';
        if ($('#pplChiTiet')) $('#pplChiTiet').innerHTML = S.pplCt;
      })
      .catch(function (e: any) { S.pplCt = '<p class="note" style="color:var(--err)">' + esc(e.message) + '</p>'; if ($('#pplChiTiet')) $('#pplChiTiet').innerHTML = S.pplCt; });
  }

  /** Where a person's rows come from: the rules of the report, or «Data scopes» (your database, a file, by hand). */
  function sourceText(r: any) {
    var ds = (r.rls && r.rls.rules) || [], TEN: Record<string, string> = { sync: 'database', file: 'file', manual: 'manual entry' }, out: any[] = [];
    ds.forEach(function (g: any) {
      var t = g.free ? 'not limited by ' + g.dimension : !g.shared ? 'rule of this report' : 'Data scopes, ' + (TEN[g.source] || g.source) + (g.via ? ', group ' + g.via : '') + (g.from ? ', through ' + g.from.dimension + ' = ' + (g.from.value === '*' ? 'all' : g.from.value) : '') + (g.until ? ', until ' + fmtD(g.until) : '');
      if (out.indexOf(t) < 0) out.push(t);
    });
    return out.length ? '<div class="note" style="font-size:12px">' + out.map(esc).join('<br>') + '</div>' : '';
  }
