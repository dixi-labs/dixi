/* Workspaces: the list and the edit dialog. Part of the cockpit page: see index.js. */
  function renderBo() {
    if (!$('#boWrap')) return;
    var adm = S.data.me.isAdmin;
    // Regular users only see workspaces that still hold reports they can view; admins also see empty ones,
    // otherwise removing every report would make the workspace vanish with no way to edit it.
    var dsBo = (S.data.bos || []).filter(function (b) { return adm || (b.items || []).length; });
    if ($('#boMoi')) $('#boMoi').style.display = adm ? '' : 'none';
    if ($('#boSub')) $('#boSub').textContent = dsBo.length + (dsBo.length === 1 ? ' workspace' : ' workspaces');
    $('#boWrap').innerHTML = dsBo.length ? dsBo.map(function (b) {
      // Same row frame as the report list: code on the left, Open button on the right.
      var ids = adm ? (b.itemsAll || b.items || []) : (b.items || []);
      var ten = ids.map(function (rid) { var r = rep(rid); return r ? r.title : rid; });
      // Admins also see reports deleted from the app and the count of reports others cannot view.
      var an = adm ? (b.soTat || 0) - (b.items || []).length : 0;
      var meta = '<span class="rid thuong">' + esc(b.id) + '</span>';
      if (b.moTa) meta += '<span>' + esc(b.moTa) + '</span>';
      var sn = (adm ? (b.nhomAll || []) : (b.nhom || [])).filter(function (g) { return (g.items || []).length; }).length;
      // Count only, no list of names (UI review 12.12.2026, item 11): the list grows without end in a
      // large workspace. The full names are in the tooltip.
      meta += '<span class="note" title="' + esc(ten.join(', ')) + '">' + (ten.length
        ? ten.length + (ten.length === 1 ? ' report' : ' reports') + (sn > 1 ? ' · ' + sn + ' groups' : '')
        : 'no reports') + '</span>';
      // Who can view: a workspace grants NO access, so this sums up the access of the reports inside it
      // (only people who manage the reports have the access data).
      if (adm && ids.length) {
        var coQ = ids.map(rep).filter(function (r) { return r && r.quyen; });
        var chung = coQ.filter(function (r) { return r.quyen.some(function (g) { return g.kieu === 'all'; }); }).length;
        meta += chung === coQ.length
          ? '<span class="badge b-ok" title="All reports in this workspace are visible to everyone">Everyone can view</span>'
          : '<span class="badge b-warn" title="Viewers see only the reports they have access to">'
            + (coQ.length - chung) + ' of ' + coQ.length + ' reports private</span>';
      }
      if (an > 0) meta += '<span class="badge b-warn" title="Only the reports you have access to are listed">' + an + ' reports you cannot view</span>';
      return '<div class="row"><div><div class="r-title">' + esc(b.ten) + '</div>'
        + '<div class="r-meta">' + meta + '</div></div><div class="actions">'
        + ((b.items || []).length ? '<button class="btn" data-bcopy="' + esc(b.id) + '" title="Copy the workspace link">Copy link</button>'
          + '<a class="btn primary" href="a/' + encodeURIComponent(b.id)
          + '" target="_blank" rel="noopener" title="Open in a new tab">Open ↗</a>' : '')
        + (adm ? '<button class="btn" data-bsua="' + esc(b.id) + '">Edit</button>'
          // Delete next to Edit invites misclicks (Khoa 05.12.2026). Hidden behind «…»; the
          // confirmation box was already there and is unchanged.
          + '<button class="btn" data-bmenu="' + esc(b.id) + '" aria-expanded="false"'
            + ' title="More actions" aria-label="More actions for ' + esc(b.ten || b.id) + '">…</button>'
          + '<span data-bmore="' + esc(b.id) + '" hidden>'
          + '<button class="btn danger" data-bxoa="' + esc(b.id) + '">Delete</button></span>' : '')
        + '</div></div>';
    }).join('') : '<div class="empty">' + (adm
      ? 'No workspaces.'
      : 'No workspaces.') + '</div>';
  }
  function hopBo(cu) {
    // Previews cannot go into a workspace: they live with the pod, and when the pod restarts tomorrow
    // the menu would point at nothing and viewers would not understand why.
    var ds = sortRows((S.data.reports || []).filter(function (r) { return !r.isPreview; }));
    // An old workspace (no groups yet) opens as ONE unnamed group and can be edited as usual.
    var nhom = cu && cu.nhomAll && cu.nhomAll.length
      ? cu.nhomAll.map(function (g) { return { ten: g.ten || '', items: (g.items || []).slice() }; })
      : [{ ten: '', items: cu ? (cu.itemsAll || cu.items || []).slice() : [] }];
    var moChon = -1;   // which group has its report picker open
    var tim = '';      // text typed in the search box, kept across redraws

    function tenRep(rid) { var r = rep(rid); return (r && r.title) || rid; }
    function daDung() { var a = []; nhom.forEach(function (g) { a = a.concat(g.items); }); return a; }
    function doi(a, i, j) { if (j < 0 || j >= a.length) return false; var t = a[i]; a[i] = a[j]; a[j] = t; return true; }

    /** Re-read group NAMES from the DOM before every redraw — otherwise just-typed text is lost.
     *  The report list now lives in the `nhom` variable, no longer read back from the DOM. */
    function doc() {
      var cac = document.querySelectorAll('#bNhom .nhom');
      if (cac.length !== nhom.length) return;
      [].forEach.call(cac, function (el, i) { nhom[i].ten = (el.querySelector('.nTen') || {}).value || ''; });
    }
    function veMuc(gi, j, rid, so) {
      return '<div class="muc" draggable="true" data-keo="' + gi + ':' + j + '">'
        + '<span class="cam" aria-hidden="true" title="Drag to reorder">⠿</span>'
        + '<span class="rid">' + esc(ma(rid)) + '</span>'
        + '<span class="ten">' + esc(tenRep(rid)) + '</span>'
        + '<button type="button" class="btn sm" data-rlen="' + gi + ':' + j + '" title="Move up" aria-label="Move up"' + (j === 0 ? ' disabled' : '') + '>&uarr;</button>'
        + '<button type="button" class="btn sm" data-rxuong="' + gi + ':' + j + '" title="Move down" aria-label="Move down"' + (j === so - 1 ? ' disabled' : '') + '>&darr;</button>'
        + '<button type="button" class="btn sm bo-x" data-rbo="' + gi + ':' + j + '" title="Remove from this workspace" aria-label="Remove from this workspace">&times;</button></div>';
    }
    // Menu preview (item 9) — same rules as the /a/ page: an unnamed group shows a title only when there are
    // 2 or more groups; empty groups are hidden.
    function veXem() {
      var x = $('#bXem'); if (!x) return;
      var co = nhom.filter(function (g) { return g.items.length; });
      var ten = (($('#bTen') || {}).value || '').trim() || 'Workspace name';
      var mt = (($('#bMoTa') || {}).value || '').trim();
      x.innerHTML = '<div class="xnhan">Menu preview</div><div class="xhd"><b>' + esc(ten) + '</b>' + (mt ? '<span>' + esc(mt) + '</span>' : '') + '</div>'
        + (co.length ? co.map(function (g) {
          return (g.ten || co.length > 1 ? '<div class="xgr">' + esc(g.ten || 'Other') + ' · ' + g.items.length + '</div>' : '')
            + g.items.map(function (rid) { return '<div class="xit">' + esc(tenRep(rid)) + '</div>'; }).join('');
        }).join('') : '<div class="xtrong">Add reports to preview the menu.</div>');
    }
    // The picker only lists reports NOT yet in any group: a report belongs to one group only,
    // so duplicates can't be picked in the first place, instead of erroring after save.
    function veChon(gi) {
      var dung = daDung();
      var con = ds.filter(function (r) { return dung.indexOf(r.id) < 0; });
      return '<div class="chon"><input id="bTim" value="' + esc(tim) + '" placeholder="Search by code or name…" aria-label="Search reports" autocomplete="off">'
        + '<div class="chon-ds">'
        + (con.length ? con.map(function (r) {
          return '<button type="button" class="chon-i" data-rthem="' + gi + ':' + esc(r.id) + '">'
            + '<span class="rid">' + esc(ma(r.id)) + '</span><span class="ten">' + esc(r.title) + '</span></button>';
        }).join('') : '<p class="note" style="margin:4px 2px">All reports are already in a group.</p>')
        + '</div></div>';
    }
    function ve() {
      var wrap = $('#bNhom');
      if (!wrap) return;
      wrap.innerHTML = nhom.map(function (g, i) {
        return '<div class="nhom"><div class="nhom-hd">'
          + '<input class="nTen" value="' + esc(g.ten) + '" placeholder="Group name, e.g. Sales">'
          + '<button type="button" class="btn sm" data-glen="' + i + '" title="Move group up" aria-label="Move group up"' + (i === 0 ? ' disabled' : '') + '>&uarr;</button>'
          + '<button type="button" class="btn sm" data-gxuong="' + i + '" title="Move group down" aria-label="Move group down"' + (i === nhom.length - 1 ? ' disabled' : '') + '>&darr;</button>'
          + (nhom.length > 1 ? '<button type="button" class="btn sm danger" data-gxoa="' + i + '">Delete group</button>' : '')
          + '</div>'
          + (g.items.length
            ? g.items.map(function (rid, j) { return veMuc(i, j, rid, g.items.length); }).join('')
            : '<p class="note" style="margin:2px 6px 8px">No reports in this group.</p>')
          + '<button type="button" class="btn sm" data-gthem="' + i + '">＋ Add report</button>'
          + (moChon === i ? veChon(i) : '')
          + '</div>';
      }).join('');
      if (moChon >= 0) { var o = $('#bTim'); if (o) { o.focus(); loc(); } }
      veXem();
    }
    /** Filter IN PLACE, no redraw — a redraw loses the typing cursor. */
    function loc() {
      var q = (($('#bTim') || {}).value || '').toLowerCase();
      tim = q;
      [].forEach.call(document.querySelectorAll('#bNhom .chon-i'), function (b) {
        b.style.display = !q || b.textContent.toLowerCase().indexOf(q) >= 0 ? '' : 'none';
      });
    }

    confirmBox('<div class="bo-hd"><h3>' + (cu ? 'Edit workspace' : 'Create workspace') + '</h3>'
      + '<p class="note" style="margin:0">A workspace does not grant access. Viewers see only the reports they have access to.</p></div>'
      + '<div class="bo-than"><div class="bo-luoi"><div>'
      + '<div class="grid2">'
      + '<div class="field"><label>Workspace code</label><input id="bId" value="' + esc(cu ? cu.id : '') + '" placeholder="demand-planning"' + (cu ? ' disabled' : '') + '>'
      + '<span class="note">Appears in the link <code>/a/&lt;code&gt;</code>. Cannot be changed after creation.</span></div>'
      + '<div class="field"><label>Display name</label><input id="bTen" value="' + esc(cu ? cu.ten : '') + '" placeholder="Demand Planning"></div>'
      + '</div>'
      + '<div class="field"><label>Description</label><input id="bMoTa" value="' + esc(cu ? (cu.moTa || '') : '') + '"></div>'
      + '<div class="field"><label>Groups in this workspace</label><div id="bNhom"></div>'
      + '<button type="button" class="btn" id="bThemNhom">＋ Add group</button>'
      + '<span class="note" style="display:block;margin-top:6px">Drag ⠿ to reorder. A group without a name has no heading.</span></div>'
      + '</div><div class="bo-xem" id="bXem" aria-label="Menu preview"></div></div></div>',
      function () {
        doc();
        post('_sets', {
          id: cu ? cu.id : (($('#bId') || {}).value || ''),
          ten: (($('#bTen') || {}).value || ''),
          moTa: (($('#bMoTa') || {}).value || ''),
          nhom: nhom,
        }).then(function (j) { toast(j.message || 'Saved.'); S.sig = ''; return load(); })
          .catch(function (err) { toast(err.message, true); });
      }, 'Save workspace');
    $('#mBox').className = 'box bo';   // title and button bar stay put, only the middle scrolls

    // confirmBox builds the HTML in this same tick, so events can be bound right away. Keep state
    // in this function's own variables, not scattered into the shared click handler.
    ve();
    var hop = $('#bNhom');
    if (hop) {
      hop.addEventListener('click', function (e) {
        var t = e.target.closest
          ? e.target.closest('[data-glen],[data-gxuong],[data-gxoa],[data-gthem],[data-rlen],[data-rxuong],[data-rbo],[data-rthem]')
          : null;
        if (!t) return;
        var d = t.dataset, p;
        doc();
        if (d.glen !== undefined) { doi(nhom, +d.glen, +d.glen - 1); moChon = -1; }
        else if (d.gxuong !== undefined) { doi(nhom, +d.gxuong, +d.gxuong + 1); moChon = -1; }
        else if (d.gxoa !== undefined) { nhom.splice(+d.gxoa, 1); if (!nhom.length) nhom = [{ ten: '', items: [] }]; moChon = -1; }
        else if (d.gthem !== undefined) { moChon = moChon === +d.gthem ? -1 : +d.gthem; tim = ''; }
        else if (d.rlen !== undefined) { p = d.rlen.split(':'); doi(nhom[+p[0]].items, +p[1], +p[1] - 1); }
        else if (d.rxuong !== undefined) { p = d.rxuong.split(':'); doi(nhom[+p[0]].items, +p[1], +p[1] + 1); }
        else if (d.rbo !== undefined) { p = d.rbo.split(':'); nhom[+p[0]].items.splice(+p[1], 1); }
        else if (d.rthem !== undefined) { p = d.rthem.split(':'); nhom[+p[0]].items.push(p.slice(1).join(':')); }
        ve();
      });
      hop.addEventListener('input', function (e) {
        if (e.target && e.target.id === 'bTim') loc();
        if (e.target && e.target.classList.contains('nTen')) { doc(); veXem(); }
      });
      // Drag and drop (item 7): drag a report up/down within its group, or drop it in another group — dropping on a
      // report inserts BEFORE it, dropping on a group's empty space appends to the end of that group.
      var keo = null;
      hop.addEventListener('dragstart', function (e) {
        var m = e.target.closest && e.target.closest('.muc[data-keo]');
        if (!m) return;
        keo = m.dataset.keo.split(':').map(Number);
        m.classList.add('keo');
        try { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', m.dataset.keo); } catch (x) { /* IE */ }
      });
      hop.addEventListener('dragend', function () {
        keo = null;
        [].forEach.call(hop.querySelectorAll('.keo,.tha'), function (el) { el.classList.remove('keo', 'tha'); });
      });
      hop.addEventListener('dragover', function (e) {
        if (!keo) return;
        var dich = e.target.closest && (e.target.closest('.muc[data-keo]') || e.target.closest('.nhom'));
        if (!dich) return;
        e.preventDefault();
        [].forEach.call(hop.querySelectorAll('.tha'), function (el) { if (el !== dich) el.classList.remove('tha'); });
        dich.classList.add('tha');
      });
      hop.addEventListener('drop', function (e) {
        if (!keo) return;
        e.preventDefault();
        doc();
        var muc = e.target.closest && e.target.closest('.muc[data-keo]');
        var cacNhom = [].slice.call(hop.querySelectorAll('.nhom'));
        var gDich, jDich;
        if (muc) { var q = muc.dataset.keo.split(':').map(Number); gDich = q[0]; jDich = q[1]; }
        else { var nh = e.target.closest && e.target.closest('.nhom'); gDich = cacNhom.indexOf(nh); jDich = -1; }
        if (gDich < 0) return;
        var rid = nhom[keo[0]].items.splice(keo[1], 1)[0];
        if (jDich < 0) nhom[gDich].items.push(rid);
        else {
          if (gDich === keo[0] && keo[1] < jDich) jDich -= 1;   // one slot above was already taken out
          nhom[gDich].items.splice(jDich, 0, rid);
        }
        keo = null;
        ve();
      });
    }
    ['bTen', 'bMoTa'].forEach(function (id) { var el = $('#' + id); if (el) el.addEventListener('input', veXem); });
    if ($('#bThemNhom')) {
      $('#bThemNhom').onclick = function () {
        doc(); nhom.push({ ten: '', items: [] }); moChon = nhom.length - 1; tim = ''; ve();
      };
    }
  }
