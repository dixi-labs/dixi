/* Access → People & groups: groups, the panel of one group and its form. Part of the cockpit page: see index.js. */
  function drawGroups() {
    var box = $('#grpList'); if (!box) return;
    var q = String(S.acq || '').trim().toLowerCase(), all = S.data.nhoms || [];
    var ds = all.filter(function (g: any) { return !q || [g.ten, g.id, g.moTa, g.duoi].concat(g.emails || []).join(' ').toLowerCase().indexOf(q) >= 0; });
    redraw(box, accessTable([['Group', ''], ['Members', '32%'], ['Used in', '20%', 'c2']], ds.map(function (g: any) {
      return [accessName('group:' + g.id, g.ten, g.moTa ? '<span translate="no">' + esc(g.moTa) + '</span>' : ''),
        g.loai === 'quyTac' ? '<span>' + countOf(g.soVao || 0, 'person has signed in', 'people have signed in') + '</span><div><span class="badge b-mute">By email domain</span></div>'
          : '<span>' + countOf(g.so, 'person', 'people') + '</span>' + ((g.chuaVao || []).length ? '<div><span class="badge b-warn">' + g.chuaVao.length + ' never signed in</span></div>' : ''),
        g.dungO.length ? countOf(g.dungO.length, 'report', 'reports') : '<span class="note">—</span>'];
    }), all.length ? 'No groups match.' : 'No groups yet. A group gives access to many people at once, for example to all store managers.')
      + (ds.length ? accessCount('grp', countOf(ds.length, 'group', 'groups')) : ''));
  }
  function groupById(id: any) { return (S.data.nhoms || []).filter(function (x: any) { return x.id === id; })[0]; }
  /** id: the code of a group, or * for Everyone, who can have row rules of one report. */
  function sideGroup(id: string) {
    var rows = window.DIXI_SCOPES, who = id === '*' ? '*' : 'group:' + id, draw = function () { sideFill('group:' + id, groupPanel(id, rows && rows.of(who))); };
    sideOpen('group:' + id, groupPanel(id, null), function () { if (id === '*' || groupById(id)) sideGroup(id); else sideClose(true); });
    if (rows) rows.person(who, scopesKit(), draw);
  }
  function groupPanel(id: string, x: any) {
    var rules = '<h3>Row rules</h3>' + (window.DIXI_SCOPES ? window.DIXI_SCOPES.rules(x) : '');
    if (id === '*') return { title: 'Everyone', sub: 'Everybody who can open the report', body: rules };
    var g = groupById(id); if (!g) return { title: '(deleted group)', body: '<p class="note">This group no longer exists.</p>' + rules };
    var ems = g.emails || [], used = (S.data.reports || []).map(function (r: any) { return { r: r, g: (r.quyen || []).filter(function (c: any) { return c.kieu === 'nhom' && c.id === id; })[0] }; }).filter(function (u: any) { return u.g && !u.r.isPreview; });
    return { title: '<span translate="no">' + esc(g.ten) + '</span>', sub: g.moTa ? '<span translate="no">' + esc(g.moTa) + '</span>' : 'Group',
      body: '<h3>Members' + (g.loai === 'quyTac' ? '' : ' (' + ems.length + ')') + '</h3>'
        + (g.loai === 'quyTac' ? '<p><span>Every address at @' + esc(g.duoi) + '.</span> <span>' + countOf(g.soVao || 0, 'person has signed in', 'people have signed in') + '.</span></p>'
          : ems.length ? '<ul class="ac-li">' + ems.slice(0, 200).map(function (e: any) { var n = knownPerson(e); return '<li><span class="g"><button type="button" class="ac-open" data-side="person:' + esc(e) + '" translate="no">' + esc(n && n.ten ? n.ten : e.split('@')[0]) + '</button><div class="note" translate="no">' + esc(e) + '</div></span>' + (n ? '' : '<span class="badge b-warn">Never signed in</span>') + '</li>'; }).join('') + '</ul>' + (ems.length > 200 ? '<p class="note">' + (ems.length - 200) + ' more. Edit the group to see all of them.</p>' : '')
            : '<p class="note">This group has no members.</p>')
        + '<h3>Used in</h3>' + (used.length ? '<ul class="ac-li">' + used.map(function (u: any) { return '<li><span class="g"><button type="button" class="ac-open" data-side="report:' + esc(u.r.id) + '" translate="no">' + esc(u.r.title) + '</button></span><span class="note">' + esc(S.data.env.vaiTen[u.g.vai] || u.g.vai) + (u.g.den ? ' · until ' + esc(fmtD(u.g.den)) : '') + '</span></li>'; }).join('') + '</ul>' : '<p class="note">No report.</p>') + rules,
      foot: '<button type="button" class="btn primary" data-side="groupform:' + esc(id) + '">Edit group</button><button type="button" class="btn danger" data-nxoa="' + esc(id) + '">Delete…</button>' };
  }
  function sideGroupForm(id: string) {
    var g: any = (id && groupById(id)) || { id: '', ten: '', moTa: '', loai: 'tay', duoi: '', emails: [] }, isNew = !g.id;
    sideOpen('groupform:' + id, { form: true, title: isNew ? 'New group' : 'Edit group', sub: 'Give access to many people at once.',
      body: '<div class="field"><label for="nTen">Name</label><input id="nTen" value="' + esc(g.ten) + '" placeholder="e.g. Store managers"></div>'
        + '<div class="field"><label for="nId">Group code</label><input id="nId" value="' + esc(g.id) + '"' + (isNew ? '' : ' disabled') + ' placeholder="e.g. store-managers"><span class="note">Lowercase letters, digits, hyphens. Cannot be changed after creation.</span></div>'
        + '<div class="field"><label for="nMoTa">Description <span class="note">optional</span></label><input id="nMoTa" value="' + esc(g.moTa || '') + '"></div><div id="nCanh"></div>'
        + '<div class="field"><label for="nLoai">Members</label><select class="sel" id="nLoai"><option value="tay"' + (g.loai === 'quyTac' ? '' : ' selected') + '>Email list</option><option value="quyTac"' + (g.loai === 'quyTac' ? ' selected' : '') + '>By email domain</option></select></div>'
        + '<div class="field" id="nFTay"><label for="nEmails">Member emails</label><textarea id="nEmails" rows="8">' + esc((g.emails || []).join('\n')) + '</textarea><span class="note">Separate emails with new lines, commas or semicolons.</span><div id="nDem"></div></div>'
        + '<div class="field" id="nFQuyTac"><label for="nDuoi">Email domain</label><input id="nDuoi" value="' + esc(g.duoi || '') + '" placeholder="' + esc(window.DIXI_CFG.viDu) + '"><span class="note">Everyone with an email at this domain.</span><div id="nKhop"></div></div><p class="ac-err" id="nErr" role="alert"></p>',
      foot: '<button type="button" class="btn primary" id="nSave">Save group</button><button type="button" class="btn" data-sideclose>Cancel</button>' });
    onGroupKind();
    // The code follows the name until somebody writes one.
    var own = !isNew; $('#nId').oninput = function () { own = !!$('#nId').value; };
    $('#nTen').oninput = function () { if (!own) $('#nId').value = $('#nTen').value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40); };
    $('#nSave').onclick = function () {
      var b = $('#nSave'), code = isNew ? $('#nId').value.trim() : g.id; b.disabled = true; $('#nErr').textContent = '';
      if (isNew && groupById(code)) { $('#nErr').textContent = 'A group with this code already exists.'; b.disabled = false; return; }
      post('_groups', { id: code, ten: $('#nTen').value, moTa: $('#nMoTa').value, loai: $('#nLoai').value, duoi: $('#nDuoi').value, emails: $('#nEmails').value })
        .then(function (j: any) { toast(j.message || 'Group saved.'); sideClose(true); return accessChanged().then(function () { if (!SIDE.key && groupById(j.id)) sideGroup(j.id); }); })
        .catch(function (e: any) { if ($('#nErr')) { $('#nErr').textContent = e.message; b.disabled = false; } else toast(e.message, true); });
    };
  }
  /** The two member fields are mutually exclusive — show the one that matches the selected type. */
  function onGroupKind() {
    if (!$('#nLoai')) return;
    var manual = $('#nLoai').value === 'tay';
    $('#nFTay').style.display = manual ? '' : 'none';
    $('#nFQuyTac').style.display = manual ? 'none' : '';
    // Switching to «by rule» means the email list is no longer used — say so up front, because
    // the input gets hidden and the user would not see what they are dropping.
    var emailCount = countEmails($('#nEmails').value).ok.length;
    $('#nCanh').innerHTML = !manual && emailCount ? '<div class="callout" style="background:var(--warn-soft);color:var(--warn);margin:0 0 10px"><b>' + emailCount + ' email(s) in the list will be removed.</b> A domain group has no email list.</div>' : '';
    if (manual) drawEmailCount(); else drawRuleMatches();
  }
