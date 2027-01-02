/* Access → People & groups: people, and the panel of one person. Part of the cockpit page: see index.js. */
  // People: who Dixi knows, what each can open, admin or not, last sign-in. One person opens in the panel (access-panel.ts): every report,
  // where the access comes from, which rows, and what an admin can change about it. The other half of the tab is groups.ts.
  function loadPeople(fresh?: boolean): Promise<any> {
    if (S.people && !fresh) return Promise.resolve(S.people);
    return fetch('_people').then(okJson).then(function (d: any) { S.people = d; return d; });
  }
  function renderPeople() {
    var box = $('#pplWrap'); if (!box) return;
    var groups = S.pplKind === 'groups', kinds = '<span class="seg soft" role="group" aria-label="Show">' + [['people', 'People'], ['groups', 'Groups']].map(function (k) { return '<button type="button" data-kind="' + k[0] + '" aria-pressed="' + ((S.pplKind || 'people') === k[0]) + '">' + k[1] + '</button>'; }).join('') + '</span>';
    $('#acNew').dataset.side = groups ? 'groupform' : 'give'; $('#acNew').textContent = groups ? '＋ New group' : '＋ Add person';
    accessFrame(box, groups ? 'grp' : 'ppl', kinds, groups ? 'Search groups or members' : 'Search by name or email', S.acq);
    if (groups) return drawGroups();
    if (S.people) drawPeople(); else if (!$('#pplList').firstChild) $('#pplList').innerHTML = '<div class="empty"><span class="spin"></span></div>';
    loadPeople(true).then(drawPeople).catch(function (e: any) { if ($('#pplList')) $('#pplList').innerHTML = '<div class="empty">Could not read: ' + esc(e.message) + '</div>'; });
  }
  /** People or Groups: the same page at two addresses, so Back and a sent link keep the choice. */
  function showKind(kind: string) {
    S.pplKind = kind; S.acq = ''; S.acf = {}; S.acs = {};
    try { history.pushState(null, '', hashOf('people')); } catch (e) { /* the page changes without its address */ }
    renderPeople(); var b = $('[data-kind="' + kind + '"]'); if (b) b.focus();
  }
  var PEOPLE_ROLES = [['admin', 'Admin'], ['own', 'Owner'], ['edit', 'Editor'], ['view', 'Viewer'], ['none', 'No access']];
  function roleOf(p: any) { return p.admin ? 'admin' : p.own ? 'own' : p.edit ? 'edit' : p.view ? 'view' : 'none'; }
  function drawPeople() {
    var d = S.people, box = $('#pplList'); if (!d || !box) return;
    var q = String(S.acq || '').trim().toLowerCase(), f = S.acf || {}, role = (S.acs || {}).role || '', all = d.people;
    var is: Record<string, any> = { never: function (p: any) { return !p.lastSeen; }, idle: function (p: any) { return !!p.lastSeen && ageDays(p.lastSeen)! > 90; }, soon: function (p: any) { return p.expiring > 0; } };
    var count = function (fits: any) { return all.filter(fits).length; };
    redraw($('#pplFlt'), accessSelect('role', 'Role', [['', 'Any role']].concat(PEOPLE_ROLES.map(function (r) { return [r[0], r[1] + ' (' + count(function (p: any) { return roleOf(p) === r[0]; }) + ')']; })))
      + accessChip('never', 'Never signed in', count(is.never)) + accessChip('idle', 'Not seen for 90 days', count(is.idle)) + accessChip('soon', 'Access ending soon', count(is.soon)));
    var ds = all.filter(function (p: any) { return (!q || (p.email + ' ' + (p.name || '')).toLowerCase().indexOf(q) >= 0) && (!role || roleOf(p) === role) && Object.keys(is).every(function (k) { return !f[k] || is[k](p); }); });
    var typed = /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(q) && !all.some(function (p: any) { return p.email === q; });
    redraw(box, accessTable([['Person', ''], ['Role', '16%'], ['Can open', '18%'], ['Groups', '22%', 'c3'], ['Last signed in', '16%', 'c2']], ds.map(function (p: any) {
      return [accessName('person:' + p.email, p.name || p.email.split('@')[0], '<span translate="no">' + esc(p.email) + '</span>'),
        p.admin ? '<span class="badge b-brand">Admin</span>' : p.own ? 'Owner of ' + p.own : p.edit ? 'Editor' : p.view ? 'Viewer' : '<span class="note">No access</span>',
        (p.admin ? '<span>All</span> ' + d.reports : p.view + ' of ' + d.reports) + (p.expiring ? '<div><span class="badge b-warn">' + p.expiring + ' ending soon</span></div>' : ''),
        p.groups.length ? '<span translate="no">' + esc(p.groups.join(', ')) + '</span>' : '<span class="note">—</span>',
        p.lastSeen ? esc(dayBefore(p.lastSeen)) : '<span class="badge b-warn">Never</span>'];
    }), typed ? '<p>This address is not in the list.</p><button type="button" class="btn" data-side="person:' + esc(q) + '">See what ' + esc(q) + ' can open</button>' : 'No people match.')
      + (ds.length ? accessCount('ppl', countOf(ds.length, 'person', 'people')) : ''));
  }

  // ── one person ──────────────────────────────────────────────────────────────
  function sidePerson(email: string) {
    email = String(email).trim().toLowerCase();
    var key = 'person:' + email, j: any = null, err = '', rows = window.DIXI_SCOPES;
    var draw = function () { sideFill(key, personPanel(email, j, err, rows && rows.of(email))); };
    sideOpen(key, personPanel(email, null, '', null), function () { sidePerson(email); });
    fetch('_nhu?email=' + encodeURIComponent(email)).then(okJson).then(function (x: any) { j = x; draw(); }).catch(function (e: any) { err = e.message; draw(); });
    loadPeople().then(draw).catch(function () { /* the report list above says what is wrong */ });
    if (rows) rows.person(email, scopesKit(), draw);
  }
  function personPanel(email: string, j: any, err: string, x: any) {
    var p = ((S.people || {}).people || []).filter(function (y: any) { return y.email === email; })[0], known = knownPerson(email), name = (p && p.name) || (known && known.ten) || '', adm = p ? p.admin : j && j.laAdmin, roleNames = S.data.env.vaiTen;
    var open = j ? j.reports.filter(function (r: any) { return r.vai; }) : [], results: Dict = {}, hasRows = open.some(function (r: any) { return r.rls; });
    ((x && x.reports) || []).forEach(function (r: any) { results[r.id] = r; });
    var line = function (r: any) {
      var rs = r.rls, full = rs && rs.scope === null, seen = !rs ? '<span class="note">Not limited</span>' : full ? 'All rows' : rs.none ? '<span class="badge b-err">Sees no rows</span>' : (results[r.id] && window.DIXI_SCOPES.result(results[r.id])) || '<span translate="no">' + esc(rs.text) + '</span>';
      return '<li><span class="g"><button type="button" class="ac-open" data-side="report:' + esc(r.id) + '" translate="no">' + esc(r.title) + '</button><div class="note">' + esc(roleNames[r.vai] || r.vai) + ' · '
        + r.nguon.map(function (n: any) { return esc(n.qua) + (n.het ? ' (expired ' + esc(fmtD(n.den)) + ')' : n.den ? ' (until ' + esc(fmtD(n.den)) + ')' : ''); }).join(' · ') + '</div>' + (rs && !full ? sourceText(r) : '') + '</span>'
        + '<span>' + seen + '</span>' + (!rs || full ? '' : rs.none ? '<button type="button" class="btn sm" data-side="add:' + esc(email) + '">＋ Add row rule</button>'
          : '<a class="btn sm" target="_blank" rel="noopener" href="r/' + encodeURIComponent(r.id) + '?as=' + encodeURIComponent(email) + '">Open as this person</a>') + '</li>';
    };
    var body = (adm ? '<p><span class="badge b-brand">Admin</span> <span>Opens every report and sees every row.</span></p>' : '<p><b>Role:</b> ' + (!p ? 'not in the list yet' : p.own ? 'Owner of ' + p.own : p.edit ? 'Editor' : p.view ? 'Viewer' : 'No access') + '</p>')
      + '<p><b>Groups:</b> ' + (p && p.groups.length ? '<span translate="no">' + esc(p.groups.join(', ')) + '</span>' : 'none') + '</p>'
      + '<h3>Reports' + (j ? ' (' + open.length + ' of ' + j.reports.length + ')' : '') + '</h3>'
      + (err ? '<p class="ac-err" role="alert">' + esc(err) + '</p>' : !j ? '<p class="note"><span class="spin"></span></p>' : open.length ? '<ul class="ac-li">' + open.map(line).join('') + '</ul>' : '<p class="note">No access to any report.</p>')
      + (hasRows || !j ? '' : open.length ? '<p class="note">None of these reports limits its rows.</p>' : '')
      + '<h3>Row rules</h3>' + (window.DIXI_SCOPES ? window.DIXI_SCOPES.rules(x) : '');
    var groupsHere = p && p.listGroups.length, foot = '<button type="button" class="btn primary" data-side="give:' + esc(email) + '">Give access…</button>'
      + (!p && !j ? '' : adm ? (p && p.adminFixed ? '<span class="note">Built-in admin, set in <code>ADMIN_EMAILS</code></span>' : '<button type="button" class="btn danger" data-adxoa="' + esc(email) + '">Remove admin</button>') : '<button type="button" class="btn" data-admake="' + esc(email) + '">Make admin</button>'
        + (p && (p.direct || groupsHere) ? '<button type="button" class="btn danger" data-pplthuhoi="' + esc(email) + '">Revoke access…</button>' : ''));
    var seen = p && p.lastSeen ? '<span>Last signed in</span>: <span>' + esc(dayBefore(p.lastSeen)) + '</span>' : (p || j) && !(j && j.daVao) ? '<span>Never signed in</span>' : '';
    return { title: '<span translate="no">' + esc(name || email) + '</span>', sub: (name ? '<span translate="no">' + esc(email) + '</span>' + (seen ? ' · ' : '') : '') + seen, body: body, foot: foot };
  }

  /** Where a person's rows come from: the rules of the report, or the rules for all reports (your database, a file, by hand). */
  function sourceText(r: any) {
    var ds = (r.rls && r.rls.rules) || [], TEN: Record<string, string> = { sync: 'database', file: 'file', manual: 'manual entry' }, out: any[] = [];
    ds.forEach(function (g: any) {
      var t = g.free ? 'not limited by ' + g.dimension : !g.shared ? 'rule of this report' : 'rule for all reports, ' + (TEN[g.source] || g.source) + (g.via ? ', group ' + g.via : '') + (g.from ? ', through ' + g.from.dimension + ' = ' + (g.from.value === '*' ? 'all' : g.from.value) : '') + (g.until ? ', until ' + fmtD(g.until) : '');
      if (out.indexOf(t) < 0) out.push(t);
    });
    return out.length ? '<div class="note" style="font-size:12px">' + out.map(esc).join('<br>') + '</div>' : '';
  }
