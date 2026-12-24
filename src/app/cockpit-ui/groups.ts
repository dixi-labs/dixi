/* Sharing → Groups. Part of the cockpit page: see index.js. */
  // ── «Your access just changed» banner ────────────────────────────────────
  // ── User groups page ────────────────────────────────────────────────────
  function renderGroups() {
    var box = $('#nhomWrap'); if (!box) return;
    var ds = S.data.nhoms || [];
    box.innerHTML = '<div class="card">'
      + (ds.length
        ? '<div><table class="t fit"><thead><tr><th>Group</th><th style="width:32%">Members</th><th class="c2" style="width:16%">Used in</th><th style="width:160px"></th></tr></thead><tbody>'
          + ds.map(function (g: any) {
            return '<tr><td class="nm" title="' + esc(g.id) + '"><b>' + esc(g.ten) + '</b>'
              + (g.moTa ? '<div class="note">' + esc(g.moTa) + '</div>' : '<div><code class="magon">' + esc(g.id) + '</code></div>') + '</td>'
              + '<td>' + (g.loai === 'quyTac'
                ? '<span class="badge b-brand">By rule</span><div class="note"><span>all addresses at @' + esc(g.duoi)
                  + '</span> · <span>' + (g.soVao || 0) + ' people have signed in</span></div>'
                : '<button class="lk" data-nxem="' + esc(g.id) + '"><b>' + g.so + '</b> people</button>'
                  + ((g.chuaVao || []).length ? ' <span class="badge b-warn">' + g.chuaVao.length + ' never signed in</span>' : '')) + '</td>'
              + '<td class="c2">' + (g.dungO.length
                ? '<button class="lk" data-ndung="' + esc(g.id) + '" title="' + esc(g.dungO.map(function (x: any) { return codeOf(x); }).join(', ')) + '">' + (g.dungO.length === 1 ? '1 report' : g.dungO.length + ' reports') + '</button>'
                : '<span class="note">—</span>') + '</td>'
              + '<td class="act"><div class="actions" style="justify-content:flex-end;flex-wrap:nowrap">'
              + '<button class="btn sm" data-nsua="' + esc(g.id) + '">Edit</button>'
              + '<button class="btn sm danger" data-nxoa="' + esc(g.id) + '">Delete</button></div></td></tr>';
          }).join('') + '</tbody></table></div>'
        : '<div class="empty">No groups.</div>')
      + '</div>';
  }
  function groupDialog(g: any) {
    g = g || { id: '', ten: '', moTa: '', loai: 'tay', duoi: '', emails: [] };
    var isNew = !g.id;
    return confirmBox('<h3>' + (isNew ? 'New group' : 'Edit group') + '</h3>'
      + '<div class="grid2">'
      + '<div class="field"><label>Group code</label><input id="nId" value="' + esc(g.id) + '"' + (isNew ? '' : ' disabled')
      + ' placeholder="e.g. rsm-north"><span class="note">Lowercase letters, digits, hyphens. Cannot be changed after creation.</span></div>'
      + '<div class="field"><label>Display name</label><input id="nTen" value="' + esc(g.ten) + '" placeholder="e.g. RSM North"></div></div>'
      + '<div class="field"><label>Description <span class="note">optional</span></label><input id="nMoTa" value="' + esc(g.moTa || '') + '"></div>'
      + '<div id="nCanh"></div>'
      + '<div class="field"><label>Members</label>'
      + '<select class="sel" id="nLoai" style="max-width:none;width:100%;height:38px">'
      + '<option value="tay"' + (g.loai === 'tay' ? ' selected' : '') + '>Email list</option>'
      + '<option value="quyTac"' + (g.loai === 'quyTac' ? ' selected' : '') + '>By email domain</option></select></div>'
      + '<div class="field" id="nFTay"><label>Member emails</label>'
      + '<textarea id="nEmails" rows="5" style="width:100%;border:1px solid var(--line);border-radius:8px;padding:8px;'
      + 'background:var(--surface);color:var(--text);font:inherit">' + esc((g.emails || []).join('\n')) + '</textarea>'
      + '<span class="note">Separate emails with new lines, commas or semicolons.</span>'
      + '<div id="nDem"></div></div>'
      + '<div class="field" id="nFQuyTac"><label>Email domain</label><input id="nDuoi" value="' + esc(g.duoi || '') + '" placeholder="' + window.DIXI_CFG.viDu + '">'
      + '<span class="note">Everyone with an email at this domain.</span>'
      + '<div id="nKhop"></div></div>', function () {
      var kind = $('#nLoai').value;
      post('_groups', {
        id: isNew ? $('#nId').value : g.id,
        ten: $('#nTen').value, moTa: $('#nMoTa').value, loai: kind,
        duoi: $('#nDuoi').value, emails: $('#nEmails').value,
      }).then(function (j: any) { toast(j.message || 'Group saved.'); return load(); })
        .catch(function (err: any) { toast(err.message, true); });
    }, 'Save group');
  }
  /** The two member fields are mutually exclusive — show the one that matches the selected type. */
  function onGroupKind() {
    if (!$('#nLoai')) return;
    var manual = $('#nLoai').value === 'tay';
    $('#nFTay').style.display = manual ? '' : 'none';
    $('#nFQuyTac').style.display = manual ? 'none' : '';
    // Switching to «by rule» means the email list is no longer used — say so up front, because
    // the input gets hidden and the user would not see what they are dropping.
    var area = $('#nEmails');
    var sideNote = $('#nCanh');
    var emailCount = area ? countEmails(area.value).ok.length : 0;
    if (sideNote) {
      sideNote.innerHTML = (!manual && emailCount)
        ? '<div class="callout" style="background:var(--warn-soft);color:var(--warn);margin:0 0 10px">'
          + '<b>' + emailCount + ' email(s) in the list will be removed.</b> A domain group has no email list.</div>'
        : '';
    }
    if (manual) drawEmailCount(); else drawRuleMatches();
  }

