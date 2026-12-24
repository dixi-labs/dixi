/* Workspaces: the list and the edit dialog. Part of the cockpit page: see index.js. */
  function renderSets() {
    if (!$('#boWrap')) return;
    var adm = S.data.me.isAdmin;
    // Regular users only see workspaces that still hold reports they can view; admins also see empty ones,
    // otherwise removing every report would make the workspace vanish with no way to edit it.
    var sets = (S.data.bos || []).filter(function (b: any) { return adm || (b.items || []).length; });
    if ($('#boMoi')) $('#boMoi').style.display = adm ? '' : 'none';
    if ($('#boSub')) $('#boSub').textContent = sets.length + (sets.length === 1 ? ' workspace' : ' workspaces');
    $('#boWrap').innerHTML = sets.length ? sets.map(function (b: any) {
      // Same row frame as the report list: code on the left, Open button on the right.
      var ids = adm ? (b.itemsAll || b.items || []) : (b.items || []);
      var titles = ids.map(function (rid: any) { var r = rep(rid); return r ? r.title : rid; });
      // Admins also see reports deleted from the app and the count of reports others cannot view.
      var hiddenCount = adm ? (b.soTat || 0) - (b.items || []).length : 0;
      var meta = '<span class="rid thuong">' + esc(b.id) + '</span>';
      if (b.moTa) meta += '<span>' + esc(b.moTa) + '</span>';
      var sn = (adm ? (b.nhomAll || []) : (b.nhom || [])).filter(function (g: any) { return (g.items || []).length; }).length;
      // Count only, no list of names (UI review 12.12.2026, item 11): the list grows without end in a
      // large workspace. The full names are in the tooltip.
      meta += '<span class="note" title="' + esc(titles.join(', ')) + '">' + (titles.length
        ? titles.length + (titles.length === 1 ? ' report' : ' reports') + (sn > 1 ? ' · ' + sn + ' groups' : '')
        : 'no reports') + '</span>';
      // Who can view: a workspace grants NO access, so this sums up the access of the reports inside it
      // (only people who manage the reports have the access data).
      if (adm && ids.length) {
        var visible = ids.map(rep).filter(function (r: any) { return r && r.quyen; });
        var shared = visible.filter(function (r: any) { return r.quyen.some(function (g: any) { return g.kieu === 'all'; }); }).length;
        meta += shared === visible.length
          ? '<span class="badge b-ok" title="All reports in this workspace are visible to everyone">Everyone can view</span>'
          : '<span class="badge b-warn" title="Viewers see only the reports they have access to">'
            + (visible.length - shared) + ' of ' + visible.length + ' reports private</span>';
      }
      if (hiddenCount > 0) meta += '<span class="badge b-warn" title="Only the reports you have access to are listed">' + hiddenCount + ' reports you cannot view</span>';
      return '<div class="row"><div><div class="r-title">' + esc(b.ten) + '</div>'
        + '<div class="r-meta">' + meta + '</div></div><div class="actions">'
        + ((b.items || []).length ? '<button class="btn" data-bcopy="' + esc(b.id) + '" title="Copy the workspace link">Copy link</button>'
          + '<a class="btn primary" href="a/' + encodeURIComponent(b.id)
          + '" target="_blank" rel="noopener" title="Open in a new tab">Open ↗</a>' : '')
        + (adm ? '<button class="btn" data-bsua="' + esc(b.id) + '">Edit</button>'
          // Delete next to Edit invites misclicks (05.12.2026). Hidden behind «…»; the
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
  function setDialog(set: any) {
    // Previews cannot go into a workspace: they live with the pod, and when the pod restarts tomorrow
    // the menu would point at nothing and viewers would not understand why.
    var ds = sortRows((S.data.reports || []).filter(function (r: any) { return !r.isPreview; }));
    // An old workspace (no groups yet) opens as ONE unnamed group and can be edited as usual.
    var groups = set && set.nhomAll && set.nhomAll.length
      ? set.nhomAll.map(function (g: any) { return { ten: g.ten || '', items: (g.items || []).slice() }; })
      : [{ ten: '', items: set ? (set.itemsAll || set.items || []).slice() : [] }];
    var pickerAt = -1;   // which group has its report picker open
    var searchText = '';      // text typed in the search box, kept across redraws

    function reportTitle(rid: any) { var r = rep(rid); return (r && r.title) || rid; }
    function usedIds() { var a: any[] = []; groups.forEach(function (g: any) { a = a.concat(g.items); }); return a; }
    function move(a: any, i: number, j: number) { if (j < 0 || j >= a.length) return false; var t = a[i]; a[i] = a[j]; a[j] = t; return true; }

    /** Re-read group NAMES from the DOM before every redraw — otherwise just-typed text is lost.
     *  The report list now lives in the `nhom` variable, no longer read back from the DOM. */
    function readGroups() {
      var cards = document.querySelectorAll('#bNhom .nhom');
      if (cards.length !== groups.length) return;
      [].forEach.call(cards, function (el: any, i) { groups[i].ten = (el.querySelector('.nTen') || {}).value || ''; });
    }
    function setRow(gIdx: any, j: any, rid: any, order: any) {
      return '<div class="muc" draggable="true" data-keo="' + gIdx + ':' + j + '">'
        + '<span class="cam" aria-hidden="true" title="Drag to reorder">⠿</span>'
        + '<span class="rid">' + esc(codeOf(rid)) + '</span>'
        + '<span class="ten">' + esc(reportTitle(rid)) + '</span>'
        + '<button type="button" class="btn sm" data-rlen="' + gIdx + ':' + j + '" title="Move up" aria-label="Move up"' + (j === 0 ? ' disabled' : '') + '>&uarr;</button>'
        + '<button type="button" class="btn sm" data-rxuong="' + gIdx + ':' + j + '" title="Move down" aria-label="Move down"' + (j === order - 1 ? ' disabled' : '') + '>&darr;</button>'
        + '<button type="button" class="btn sm bo-x" data-rbo="' + gIdx + ':' + j + '" title="Remove from this workspace" aria-label="Remove from this workspace">&times;</button></div>';
    }
    // Menu preview (item 9) — same rules as the /a/ page: an unnamed group shows a title only when there are
    // 2 or more groups; empty groups are hidden.
    function drawSetView() {
      var x = $('#bXem'); if (!x) return;
      var filled = groups.filter(function (g: any) { return g.items.length; });
      var titles = (($('#bTen') || {}).value || '').trim() || 'Workspace name';
      var desc = (($('#bMoTa') || {}).value || '').trim();
      x.innerHTML = '<div class="xnhan">Menu preview</div><div class="xhd"><b>' + esc(titles) + '</b>' + (desc ? '<span>' + esc(desc) + '</span>' : '') + '</div>'
        + (filled.length ? filled.map(function (g: any) {
          return (g.ten || filled.length > 1 ? '<div class="xgr">' + esc(g.ten || 'Other') + ' · ' + g.items.length + '</div>' : '')
            + g.items.map(function (rid: any) { return '<div class="xit">' + esc(reportTitle(rid)) + '</div>'; }).join('');
        }).join('') : '<div class="xtrong">Add reports to preview the menu.</div>');
    }
    // The picker only lists reports NOT yet in any group: a report belongs to one group only,
    // so duplicates can't be picked in the first place, instead of erroring after save.
    function drawPicker(gIdx: any) {
      var inSet = usedIds();
      var unused = ds.filter(function (r: any) { return inSet.indexOf(r.id) < 0; });
      return '<div class="chon"><input id="bTim" value="' + esc(searchText) + '" placeholder="Search by code or name…" aria-label="Search reports" autocomplete="off">'
        + '<div class="chon-ds">'
        + (unused.length ? unused.map(function (r: any) {
          return '<button type="button" class="chon-i" data-rthem="' + gIdx + ':' + esc(r.id) + '">'
            + '<span class="rid">' + esc(codeOf(r.id)) + '</span><span class="ten">' + esc(r.title) + '</span></button>';
        }).join('') : '<p class="note" style="margin:4px 2px">All reports are already in a group.</p>')
        + '</div></div>';
    }
    function draw() {
      var wrap = $('#bNhom');
      if (!wrap) return;
      wrap.innerHTML = groups.map(function (g: any, i: any) {
        return '<div class="nhom"><div class="nhom-hd">'
          + '<input class="nTen" value="' + esc(g.ten) + '" placeholder="Group name, e.g. Sales">'
          + '<button type="button" class="btn sm" data-glen="' + i + '" title="Move group up" aria-label="Move group up"' + (i === 0 ? ' disabled' : '') + '>&uarr;</button>'
          + '<button type="button" class="btn sm" data-gxuong="' + i + '" title="Move group down" aria-label="Move group down"' + (i === groups.length - 1 ? ' disabled' : '') + '>&darr;</button>'
          + (groups.length > 1 ? '<button type="button" class="btn sm danger" data-gxoa="' + i + '">Delete group</button>' : '')
          + '</div>'
          + (g.items.length
            ? g.items.map(function (rid: any, j: any) { return setRow(i, j, rid, g.items.length); }).join('')
            : '<p class="note" style="margin:2px 6px 8px">No reports in this group.</p>')
          + '<button type="button" class="btn sm" data-gthem="' + i + '">＋ Add report</button>'
          + (pickerAt === i ? drawPicker(i) : '')
          + '</div>';
      }).join('');
      if (pickerAt >= 0) { var o = $('#bTim'); if (o) { o.focus(); applyFilter(); } }
      drawSetView();
    }
    /** Filter IN PLACE, no redraw — a redraw loses the typing cursor. */
    function applyFilter() {
      var q = (($('#bTim') || {}).value || '').toLowerCase();
      searchText = q;
      [].forEach.call(document.querySelectorAll('#bNhom .chon-i'), function (b: any) {
        b.style.display = !q || b.textContent.toLowerCase().indexOf(q) >= 0 ? '' : 'none';
      });
    }

    confirmBox('<div class="bo-hd"><h3>' + (set ? 'Edit workspace' : 'Create workspace') + '</h3>'
      + '<p class="note" style="margin:0">A workspace does not grant access. Viewers see only the reports they have access to.</p></div>'
      + '<div class="bo-than"><div class="bo-luoi"><div>'
      + '<div class="grid2">'
      + '<div class="field"><label>Workspace code</label><input id="bId" value="' + esc(set ? set.id : '') + '" placeholder="demand-planning"' + (set ? ' disabled' : '') + '>'
      + '<span class="note">Appears in the link <code>/a/&lt;code&gt;</code>. Cannot be changed after creation.</span></div>'
      + '<div class="field"><label>Display name</label><input id="bTen" value="' + esc(set ? set.ten : '') + '" placeholder="Demand Planning"></div>'
      + '</div>'
      + '<div class="field"><label>Description</label><input id="bMoTa" value="' + esc(set ? (set.moTa || '') : '') + '"></div>'
      + '<div class="field"><label>Groups in this workspace</label><div id="bNhom"></div>'
      + '<button type="button" class="btn" id="bThemNhom">＋ Add group</button>'
      + '<span class="note" style="display:block;margin-top:6px">Drag ⠿ to reorder. A group without a name has no heading.</span></div>'
      + '</div><div class="bo-xem" id="bXem" aria-label="Menu preview"></div></div></div>',
      function () {
        readGroups();
        post('_sets', {
          id: set ? set.id : (($('#bId') || {}).value || ''),
          ten: (($('#bTen') || {}).value || ''),
          moTa: (($('#bMoTa') || {}).value || ''),
          nhom: groups,
        }).then(function (j: any) { toast(j.message || 'Saved.'); S.sig = ''; return load(); })
          .catch(function (err: any) { toast(err.message, true); });
      }, 'Save workspace');
    $('#mBox').className = 'box bo';   // title and button bar stay put, only the middle scrolls

    // confirmBox builds the HTML in this same tick, so events can be bound right away. Keep state
    // in this function's own variables, not scattered into the shared click handler.
    draw();
    var box = $('#bNhom');
    if (box) {
      box.addEventListener('click', function (e: any) {
        var t = e.target.closest
          ? e.target.closest('[data-glen],[data-gxuong],[data-gxoa],[data-gthem],[data-rlen],[data-rxuong],[data-rbo],[data-rthem]')
          : null;
        if (!t) return;
        var d = t.dataset, p;
        readGroups();
        if (d.glen !== undefined) { move(groups, +d.glen, +d.glen - 1); pickerAt = -1; }
        else if (d.gxuong !== undefined) { move(groups, +d.gxuong, +d.gxuong + 1); pickerAt = -1; }
        else if (d.gxoa !== undefined) { groups.splice(+d.gxoa, 1); if (!groups.length) groups = [{ ten: '', items: [] }]; pickerAt = -1; }
        else if (d.gthem !== undefined) { pickerAt = pickerAt === +d.gthem ? -1 : +d.gthem; searchText = ''; }
        else if (d.rlen !== undefined) { p = d.rlen.split(':'); move(groups[+p[0]].items, +p[1], +p[1] - 1); }
        else if (d.rxuong !== undefined) { p = d.rxuong.split(':'); move(groups[+p[0]].items, +p[1], +p[1] + 1); }
        else if (d.rbo !== undefined) { p = d.rbo.split(':'); groups[+p[0]].items.splice(+p[1], 1); }
        else if (d.rthem !== undefined) { p = d.rthem.split(':'); groups[+p[0]].items.push(p.slice(1).join(':')); }
        draw();
      });
      box.addEventListener('input', function (e: any) {
        if (e.target && e.target.id === 'bTim') applyFilter();
        if (e.target && e.target.classList.contains('nTen')) { readGroups(); drawSetView(); }
      });
      // Drag and drop (item 7): drag a report up/down within its group, or drop it in another group — dropping on a
      // report inserts BEFORE it, dropping on a group's empty space appends to the end of that group.
      var dragging: any = null;
      box.addEventListener('dragstart', function (e: any) {
        var m = e.target.closest && e.target.closest('.muc[data-keo]');
        if (!m) return;
        dragging = m.dataset.keo.split(':').map(Number);
        m.classList.add('keo');
        try { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', m.dataset.keo); } catch (x) { /* IE */ }
      });
      box.addEventListener('dragend', function () {
        dragging = null;
        [].forEach.call(box.querySelectorAll('.keo,.tha'), function (el: any) { el.classList.remove('keo', 'tha'); });
      });
      box.addEventListener('dragover', function (e: any) {
        if (!dragging) return;
        var target = e.target.closest && (e.target.closest('.muc[data-keo]') || e.target.closest('.nhom'));
        if (!target) return;
        e.preventDefault();
        [].forEach.call(box.querySelectorAll('.tha'), function (el: any) { if (el !== target) el.classList.remove('tha'); });
        target.classList.add('tha');
      });
      box.addEventListener('drop', function (e: any) {
        if (!dragging) return;
        e.preventDefault();
        readGroups();
        var row = e.target.closest && e.target.closest('.muc[data-keo]');
        var groupEls: any[] = [].slice.call(box.querySelectorAll('.nhom'));
        var dropGroup, dropIdx;
        if (row) { var q = row.dataset.keo.split(':').map(Number); dropGroup = q[0]; dropIdx = q[1]; }
        else { var groupEl = e.target.closest && e.target.closest('.nhom'); dropGroup = groupEls.indexOf(groupEl); dropIdx = -1; }
        if (dropGroup < 0) return;
        var rid = groups[dragging[0]].items.splice(dragging[1], 1)[0];
        if (dropIdx < 0) groups[dropGroup].items.push(rid);
        else {
          if (dropGroup === dragging[0] && dragging[1] < dropIdx) dropIdx -= 1;   // one slot above was already taken out
          groups[dropGroup].items.splice(dropIdx, 0, rid);
        }
        dragging = null;
        draw();
      });
    }
    ['bTen', 'bMoTa'].forEach(function (id) { var el = $('#' + id); if (el) el.addEventListener('input', drawSetView); });
    if ($('#bThemNhom')) {
      $('#bThemNhom').onclick = function () {
        readGroups(); groups.push({ ten: '', items: [] }); pickerAt = groups.length - 1; searchText = ''; draw();
      };
    }
  }
