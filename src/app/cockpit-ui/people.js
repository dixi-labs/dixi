/* Sharing → People. Part of the cockpit page: see index.js. */
  // People (14.12.2026): person-centric - who Dixi knows, what each can open, admin label, last sign-in.
  // The report-centric list (old Access) and Admins are tabs of the same menu item.
  function veTabNguoi(cur) {
    var tabs = [['people', 'People'], ['acl', 'By report'], ['scopes', 'Data scopes'], ['admins', 'Admins']];
    $$('[data-ptabs]').forEach(function (el) {
      el.innerHTML = tabs.map(function (t) { return '<button data-go="' + t[0] + '" aria-pressed="' + (t[0] === cur) + '">' + t[1] + '</button>'; }).join('');
    });
  }
  function renderPeople() {
    var box = $('#pplWrap'); if (!box) return;
    fetch('_people').then(function (r) { return r.json(); }).then(function (d) {
      if (d.error) { box.innerHTML = '<div class="empty">' + esc(d.error) + '</div>'; return; }
      S.people = d; vePeople();
    }).catch(function (e) { box.innerHTML = '<div class="empty">Could not read: ' + esc(e.message) + '</div>'; });
  }
  function vePeople() {
    var d = S.people; if (!d || !$('#pplWrap')) return;
    var loc = S.pplLoc || '', q = String(S.pplQ || '').trim().toLowerCase();
    var khop = function (p, f) {
      var loc = f === undefined ? S.pplLoc || '' : f;
      if (q && (p.email + ' ' + (p.name || '')).toLowerCase().indexOf(q) < 0) return false;
      if (loc === 'never') return !p.lastSeen;
      if (loc === 'idle') return !p.lastSeen || ageDays(p.lastSeen) > 90;
      if (loc === 'expiring') return p.expiring > 0;
      if (loc === 'admin') return p.admin;
      if (loc === 'none') return !p.admin && !p.view;
      return true;
    };
    var ds = d.people.filter(function (p) { return khop(p); });
    var dem = function (f) { return d.people.filter(function (p) { return khop(p, f); }).length; };
    $('#pplSub').textContent = ds.length + (ds.length === 1 ? ' person' : ' people');
    // Search + audit filters are drawn once (typing must survive redraws), the table below them is redrawn.
    if (!$('#pplQ')) {
      $('#pplWrap').innerHTML = '<div class="acl-loc"><input class="btn" type="search" id="pplQ" style="flex:1;min-width:220px;text-align:left" placeholder="Search by name or email">'
        + '<select class="sel" id="pplLoc" aria-label="Filter"></select></div><div id="pplBang"></div>';
    }
    $('#pplLoc').innerHTML = [['', 'All people'], ['never', 'Never signed in'], ['idle', 'Not signed in for 90 days'],
      ['expiring', 'Access ending within 14 days'], ['none', 'No access to any report'], ['admin', 'Admins']].map(function (o) {
      return '<option value="' + o[0] + '"' + (loc === o[0] ? ' selected' : '') + '>' + o[1] + (o[0] ? ' (' + dem(o[0]) + ')' : '') + '</option>';
    }).join('');
    $('#pplBang').innerHTML = '<div class="card" style="padding:0"><div><table class="t fit"><thead><tr><th>Person</th><th style="width:15%">Role</th><th style="width:20%">Can open</th><th class="c3" style="width:20%">Groups</th><th class="c2" style="width:130px">Last signed in</th><th style="width:36px"></th></tr></thead><tbody>'
      + (ds.map(function (p) {
        var vai = p.admin ? '<span class="badge b-brand">Admin</span>' : p.own ? 'Owner of ' + p.own : p.edit ? 'Editor' : p.view ? 'Viewer' : '<span class="note">No access</span>';
        var mo = S.pplMo === p.email;
        return '<tr class="dong-mo" data-pplmo="' + esc(p.email) + '" title="View the access of this person"><td class="nm"><b>' + esc(p.name || p.email.split('@')[0]) + '</b><div class="note" translate="no">' + esc(p.email) + '</div></td><td>' + vai + '</td>'
          + '<td>' + (p.admin ? 'All ' + d.reports + ' reports' : p.view + ' of ' + d.reports)
          + (p.expiring ? ' <span class="badge b-warn">' + p.expiring + ' ending soon</span>' : '') + (!p.admin && p.edit ? '<div class="note">can edit ' + p.edit + '</div>' : '') + '</td>'
          + '<td class="note c3">' + (p.groups.length ? esc(p.groups.join(', ')) : '—') + '</td>'
          + '<td class="c2">' + (p.lastSeen ? esc(ngayTruoc(p.lastSeen)) : '<span class="badge b-warn">Never</span>') + '</td>'
          + '<td class="act" style="color:var(--muted)">' + (mo ? '▴' : '▾') + '</td></tr>'
          + (mo ? '<tr><td colspan="6" style="background:var(--surface-2)"><div id="pplChiTiet">' + (S.pplCt || '<p class="note">Loading…</p>') + '</div></td></tr>' : '');
      }).join('') || '<tr><td colspan="6" class="note">No people match.</td></tr>')
      + '</tbody></table></div></div>'
      + '<p class="note">To remove access granted through a group, remove the person from the group. '
      + 'A group defined by an email domain always includes everyone at that domain.</p>';
  }
  /** One person opened in the list: what they can open and why (same answer as «View as»), plus Revoke. */
  function moNguoi(email) {
    if (S.pplMo === email) { S.pplMo = null; S.pplCt = ''; return vePeople(); }
    S.pplMo = email; S.pplCt = ''; vePeople();
    fetch('_nhu?email=' + encodeURIComponent(email))
      .then(function (r) { return r.json().then(function (j) { if (!r.ok) throw new Error(j.error || ('HTTP ' + r.status)); return j; }); })
      .then(function (j) {
        if (S.pplMo !== email) return;
        var p = (S.people.people || []).filter(function (x) { return x.email === email; })[0] || {};
        var mo = j.reports.filter(function (r) { return r.vai; });
        var vaiTen = S.data.env.vaiTen;
        var coRls = mo.some(function (r) { return !!r.rls; });
        S.pplCt = '<div style="padding:4px 2px">'
          + (mo.length ? '<table class="t"><thead><tr><th>Report</th><th>Role</th><th>Access source</th>' + (coRls ? '<th>Data scope</th>' : '') + '</tr></thead><tbody>'
            + mo.map(function (r) {
              var sc = r.rls ? r.rls.scope : undefined;
              return '<tr><td><b>' + esc(r.title) + '</b></td><td>' + esc(vaiTen[r.vai] || r.vai) + '</td><td class="note">'
                + r.nguon.map(function (n) { return esc(n.qua) + (n.het ? ' (expired ' + esc(fmtD(n.den)) + ')' : n.den ? ' (until ' + esc(fmtD(n.den)) + ')' : ''); }).join('<br>') + '</td>'
                + (coRls ? '<td>' + (sc === undefined ? '<span class="note">—</span>' : sc === null ? 'All data' : r.rls.none ? '<span class="badge b-err">No rows</span>' : '<span translate="no">' + esc(r.rls.text) + '</span>') + nguonDl(r) + '</td>' : '') + '</tr>';
            }).join('') + '</tbody></table>'
            : '<p class="note">' + (j.laAdmin ? 'Admins can open all reports.' : 'No access to any report.') + '</p>')
          + (!p.admin && (p.direct || (p.listGroups || []).length)
            ? '<div class="actions" style="margin-top:10px"><button class="btn danger" data-pplthuhoi="' + esc(email) + '">Revoke access…</button>'
              + '<span class="note">' + (p.direct ? 'Direct access to ' + p.direct + ' report' + (p.direct === 1 ? '' : 's') : 'No direct access') + '</span></div>'
            : (p.admin ? '<p class="note">Admins can open every report. Remove admin rights on the Admins tab.</p>' : ''))
          + '</div>';
        if ($('#pplChiTiet')) $('#pplChiTiet').innerHTML = S.pplCt;
      })
      .catch(function (e) { S.pplCt = '<p class="note" style="color:var(--err)">' + esc(e.message) + '</p>'; if ($('#pplChiTiet')) $('#pplChiTiet').innerHTML = S.pplCt; });
  }

  /** Where a person's rows come from: the rules of the report, or «Data scopes» (your database, a file, by hand). */
  function nguonDl(r) {
    var ds = (r.rls && r.rls.rules) || [], TEN = { sync: 'database', file: 'file', manual: 'manual entry' }, ra = [];
    ds.forEach(function (g) {
      var t = g.free ? 'not limited by ' + g.dimension : !g.shared ? 'rule of this report' : 'Data scopes, ' + (TEN[g.source] || g.source) + (g.via ? ', group ' + g.via : '') + (g.from ? ', through ' + g.from.dimension + ' = ' + (g.from.value === '*' ? 'all' : g.from.value) : '') + (g.until ? ', until ' + fmtD(g.until) : '');
      if (ra.indexOf(t) < 0) ra.push(t);
    });
    return ra.length ? '<div class="note" style="font-size:12px">' + ra.map(esc).join('<br>') + '</div>' : '';
  }
