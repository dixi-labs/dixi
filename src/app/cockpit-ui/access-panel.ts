/* Access: the panel on the right that every row and every button opens, and History. Part of the cockpit page: see index.js. */
  // One panel for everything that opens on the Access page: a person, a group, a form, the dimensions, the history. A report opens the
  // panel it has everywhere (report-drawer.ts), on Sharing. A button says what it opens with data-side="kind:id".
  // `again` draws the open panel anew after something was saved; `dirty` = something was typed into a form that is not saved yet.
  var SIDE: Dict = { key: '', back: '', again: null, dirty: false };
  /** o: { title, sub, body, foot } are HTML, so names come in escaped · form: closing asks before it drops what was typed. */
  function sideOpen(key: string, o: any, again?: any) {
    if (!SIDE.key) { var a: any = document.activeElement, from = a && a.closest && a.closest('[data-side]'); SIDE.back = from ? from.dataset.side : ''; }
    var same = SIDE.key === key;
    SIDE.key = key; SIDE.again = again || null; SIDE.form = !!o.form; SIDE.dirty = false;
    $$('#sideTitle,#sideSub,#sideFoot').forEach(function (e) { e.drawn = null; });      // opened anew: no button stays disabled from last time
    sideFill(key, o);
    $('#side').classList.add('on'); $('#sideScrim').classList.add('on'); $('#side').setAttribute('aria-hidden', 'false');
    if (!same) { $('#sideBody').scrollTop = 0; var first = o.form && $('#sideBody').querySelector('input:not([type=checkbox]),select,textarea'); (first || $('#sideX')).focus({ preventScroll: true }); }
  }
  /** New content for a panel that is still open; what is being typed, the focus and the scroll stay. An answer that comes late draws nothing. */
  function sideFill(key: string, o: any) {
    if (SIDE.key !== key) return;
    var top = $('#sideBody').scrollTop;
    keepTyping($('#side'), function () {
      sidePut('#sideTitle', o.title); sidePut('#sideSub', o.sub || ''); $('#sideBody').innerHTML = o.body; sidePut('#sideFoot', o.foot || ''); $('#sideFoot').hidden = !o.foot;
    });
    $('#sideBody').scrollTop = top;
  }
  /** Only what changed: leaving a field may redraw the panel, and a button replaced under the mouse would lose the click. */
  function sidePut(sel: string, html: string) { var e = $(sel); if (e.drawn !== html) { e.drawn = html; e.innerHTML = html; } }
  function keepTyping(box: any, draw: any) {
    var a: any = document.activeElement, id = a && box.contains(a) ? a.id : '', at: any = null;
    try { at = id && a.selectionStart !== null ? [a.selectionStart, a.selectionEnd] : null; } catch (e) { at = null; }
    draw();
    var b: any = id && document.getElementById(id); if (!b || b === a) return;
    b.focus({ preventScroll: true }); if (at) try { b.setSelectionRange(at[0], at[1]); } catch (e) { /* a date or a time */ }
  }
  function sideClose(sure?: boolean) {
    if (!SIDE.key) return;
    if (SIDE.form && SIDE.dirty && !sure) return confirmBox('<h3>Discard changes?</h3><p class="note">What you entered is not saved yet.</p>', function () { sideClose(true); }, 'Discard changes', 'Keep editing');
    var back = SIDE.back; SIDE = { key: '', back: '', again: null, dirty: false };
    $('#side').classList.remove('on'); $('#sideScrim').classList.remove('on'); $('#side').setAttribute('aria-hidden', 'true');
    var b = back && $$('[data-side="' + CSS.escape(back) + '"]').filter(function (x) { return x.offsetParent; })[0]; if (b) b.focus({ preventScroll: true });
  }
  /** Tab stays inside the open panel; a dialog above it has its own fields. */
  function sideTab(e: any) {
    if (!SIDE.key || $('#modal').classList.contains('on')) return;
    var list = $$('#side button,#side input,#side select,#side textarea,#side a[href],#side summary').filter(function (x) { return !x.disabled && x.offsetParent; }), a = list[0], z = list[list.length - 1];
    if (!a) return;
    if (!$('#side').contains(document.activeElement)) { e.preventDefault(); a.focus(); }
    else if (e.shiftKey && document.activeElement === a) { e.preventDefault(); z.focus(); }
    else if (!e.shiftKey && document.activeElement === z) { e.preventDefault(); a.focus(); }
  }
  function sideGo(what: string) {
    var i = what.indexOf(':'), kind = i < 0 ? what : what.slice(0, i), id = i < 0 ? '' : what.slice(i + 1), rows = window.DIXI_SCOPES;
    if (kind === 'person') return sidePerson(id);
    if (kind === 'group') return sideGroup(id);
    if (kind === 'groupform') return sideGroupForm(id);
    if (kind === 'give') return sideGive(id);
    if (kind === 'link') return sideLink(id);
    if (kind === 'history') return sideHistory();
    if (kind === 'report') { sideClose(true); return openDrawer(id, 'acl'); }
    if (rows) return rows.open(kind, id, scopesKit());            // add · io · dims: Row rules (access/scopes.client.ts)
  }
  /** What the screen of the row rules needs from the page around it. */
  function scopesKit() { return { confirm: confirmBox, toast: toast, go: sideGo, changed: accessChanged, side: { open: sideOpen, fill: sideFill, close: function () { sideClose(true); }, key: function () { return SIDE.key; }, keep: keepTyping } }; }
  /** After any change of access: the numbers of the page, the open tab and the open panel. */
  function accessChanged() {
    S.sig = ''; S.people = null;
    return load().then(function () {
      if (S.view === 'people') renderPeople();
      if (S.view === 'acl') renderReportsTab();
      if (S.cur) loadLinks(true).then(drawLinks);
      if (S.view === 'scopes' && window.DIXI_SCOPES) window.DIXI_SCOPES.reload();
      if (SIDE.again) SIDE.again();
    });
  }

  // ── the same frame on every tab: search, filters, table ─────────────────────
  /** The search field is drawn once, so typing (and an input method in the middle of a word) is never interrupted. */
  function accessFrame(box: any, name: string, before: string, label: string, value: string) {
    if (box.dataset.frame === name) return;
    box.dataset.frame = name;
    box.innerHTML = '<div class="ac-bar">' + before + '<input class="btn ac-q" type="search" id="' + name + 'Q" aria-label="' + label + '" placeholder="' + label + '" value="' + esc(value || '') + '"><span class="ac-flt" id="' + name + 'Flt"></span></div><div id="' + name + 'List"></div>';
  }
  function accessChip(key: string, label: string, n: any) { return '<button type="button" class="ac-chip" data-acf="' + key + '" aria-pressed="' + !!(S.acf || {})[key] + '">' + label + (n === '' ? '' : ' (' + n + ')') + '</button>'; }
  function accessSelect(key: string, label: string, list: any[]) { return '<select class="sel" data-acs="' + key + '" id="acs-' + key + '" aria-label="' + label + '">' + list.map(function (o) { return '<option value="' + esc(o[0]) + '"' + (String((S.acs || {})[key] || '') === o[0] ? ' selected' : '') + (o[2] ? ' translate="no"' : '') + '>' + esc(o[1]) + '</option>'; }).join('') + '</select>'; }
  /** head: [label, width, class] · a row: [what it opens, cells]. The name in the first cell is the button, a click anywhere on the row presses it. */
  function accessTable(head: any[], rows: any[], none: string) {
    return rows.length ? '<div class="card" style="padding:0"><table class="t fit"><thead><tr>' + head.map(function (h) { return '<th' + (h[2] ? ' class="' + h[2] + '"' : '') + (h[1] ? ' style="width:' + h[1] + '"' : '') + '>' + h[0] + '</th>'; }).join('') + '</tr></thead><tbody>'
      + rows.map(function (r) { return '<tr class="dong-mo ac-row">' + r.map(function (c: any, i: number) { var cls = [i ? '' : 'nm', head[i][2] || ''].join(' ').trim(); return '<td' + (cls ? ' class="' + cls + '"' : '') + '>' + c + '</td>'; }).join('') + '</tr>'; }).join('') + '</tbody></table></div>'
      : '<div class="empty">' + none + '</div>';
  }
  function accessName(side: string, name: string, note: string, plain?: boolean) { return '<button type="button" class="ac-open" data-side="' + esc(side) + '"' + (plain ? '' : ' translate="no"') + '>' + esc(name) + '</button>' + (note ? '<div class="note">' + note + '</div>' : ''); }
  function countOf(n: any, one: string, many: string) { return Number(n).toLocaleString('en-US') + ' ' + (Number(n) === 1 ? one : many); }
  function accessCount(name: string, text: string) { return '<p class="note ac-n" id="' + name + 'N">' + text + '</p>'; }

  // ── History: every change of access, newest first ───────────────────────────
  var HISTORY_KINDS: Record<string, string> = { access: 'Access', link: 'Share links', group: 'Groups', admin: 'Admins', row: 'Row rules' };
  function sideHistory() {
    var adm = S.data.me.isAdmin, H: Dict = { kind: '', rows: null, more: false, err: '' }, key = 'history';
    var at = function (ms: any) { var s = vnISO(ms); return fmtD(s.slice(0, 10)) + ' ' + s.slice(11, 16); };
    var draw = function () {
      var kinds = adm ? Object.keys(HISTORY_KINDS) : ['access', 'link'];
      sideFill(key, { title: 'History', sub: adm ? 'Every change of access, newest first.' : 'Changes of access to the reports you own, newest first.',
        body: '<div class="ac-bar"><select class="sel" id="hiKind" aria-label="Kind of change"><option value="">All changes</option>' + kinds.map(function (k) { return '<option value="' + k + '"' + (H.kind === k ? ' selected' : '') + '>' + HISTORY_KINDS[k] + '</option>'; }).join('') + '</select>'
          + (adm ? '<a class="btn" href="_acl_export" style="margin-left:auto">Download access file</a>' : '') + '</div>'
          + (H.err ? '<p class="ac-err" role="alert">' + esc(H.err) + '</p>' : !H.rows ? '<div class="empty"><span class="spin"></span></div>' : !H.rows.length ? '<div class="empty">No changes recorded.</div>'
            : '<ul class="ac-li">' + H.rows.map(function (x: any) {
              return '<li><span class="g">' + (x.kind === 'row' ? '' : '<b translate="no">' + esc(x.by) + '</b> ') + '<span>' + esc(x.text) + '</span><div class="note">' + (x.name ? '<span translate="no">' + esc(x.name) + '</span> · ' : '') + esc(at(x.at)) + (x.kind === 'row' ? ' · <span translate="no">' + esc(x.by) + '</span>' : '') + '</div></span><span class="badge b-mute">' + (HISTORY_KINDS[x.kind] || '') + '</span></li>';
            }).join('') + '</ul>' + (H.more ? '<p style="text-align:center"><button type="button" class="btn sm" id="hiMore">Show older changes</button></p>' : ''))
          + '<p class="note">Changes of access, groups and admins are recorded from the version of Dixi that brought this history. Older ones are not listed.</p>' });
      if (SIDE.key !== key) return;
      $('#hiKind').onchange = function () { H.kind = $('#hiKind').value; H.rows = null; draw(); read(0); };
      if ($('#hiMore')) $('#hiMore').onclick = function () { $('#hiMore').disabled = true; read(H.rows[H.rows.length - 1].at); };
    };
    var read = function (before: any) {
      var kind = H.kind;
      fetch('_access_history?kind=' + kind + (before ? '&before=' + before : '')).then(okJson).then(function (j: any) { if (kind !== H.kind) return; H.rows = (before ? H.rows : []).concat(j.rows); H.more = j.more; draw(); })
        .catch(function (e: any) { H.err = e.message; draw(); });
    };
    sideOpen(key, { title: 'History', body: '' }); draw(); read(0);
  }

  // ── Give access: some people, several reports and groups at once (admins) ───
  function sideGive(email: string) {
    var reps = ownReports(), gs = (S.data.nhoms || []).filter(function (g: any) { return g.loai !== 'quyTac'; }), names = S.data.env.vaiTen, key = 'give:' + email;
    var check = function (attr: string, id: string, label: string) { return '<label class="check"><input type="checkbox" ' + attr + '="' + esc(id) + '"> <span translate="no">' + esc(label) + '</span></label>'; };
    sideOpen(key, { form: true, title: 'Give access', sub: 'Dixi has no list of accounts: a person signs in with the address you enter here.',
      body: '<div class="field"><label for="gvMail">Email address</label><input id="gvMail" autocomplete="off" list="gvKnown" placeholder="name@' + esc(window.DIXI_CFG.viDu) + '" value="' + esc(email) + '"><datalist id="gvKnown">' + (S.data.nguoiDaVao || []).map(function (x: any) { return '<option value="' + esc(x.email) + '">' + esc(x.ten || '') + '</option>'; }).join('') + '</datalist><span class="note">Several people: separate them with commas.</span></div>'
        + '<div class="field"><label for="gvQ">Reports</label>' + (reps.length > 8 ? '<input type="search" id="gvQ" placeholder="Search reports">' : '') + '<div class="ac-pick" id="gvReps">' + (reps.map(function (r: any) { return check('data-gvr', r.id, r.title); }).join('') || '<span class="note">No reports.</span>') + '</div></div>'
        + '<div class="grid2"><div class="field"><label for="gvRole">Role on these reports</label><select class="sel" id="gvRole"><option value="xem">' + esc(names.xem) + '</option><option value="sua">' + esc(names.sua) + '</option><option value="chu">' + esc(names.chu) + '</option></select></div>'
        + '<div class="field"><label for="gvUntil">Until</label><input type="date" id="gvUntil" min="' + esc(S.data.env.today) + '"><span class="note">Empty: no end date.</span></div></div>'
        + (gs.length ? '<div class="field"><span class="lb">Groups</span><div class="ac-pick">' + gs.map(function (g: any) { return check('data-gvg', g.id, g.ten); }).join('') + '</div></div>' : '')
        + '<label class="check"><input type="checkbox" id="gvAdmin"> <span>Make admin: opens everything and manages access</span></label><p class="ac-err" id="gvErr" role="alert"></p>',
      foot: '<button type="button" class="btn primary" id="gvSave">Save</button><button type="button" class="btn" data-sideclose>Cancel</button>' });
    if ($('#gvQ')) $('#gvQ').oninput = function () { var q = $('#gvQ').value.trim().toLowerCase(); $$('#gvReps label').forEach(function (l) { l.hidden = !!q && l.textContent.toLowerCase().indexOf(q) < 0 && !l.querySelector('input').checked; }); };
    $('#gvSave').onclick = function () {
      var b = $('#gvSave'), on = function (attr: string) { return $$('#side [' + attr + ']').filter(function (x) { return x.checked; }).map(function (x) { return x.getAttribute(attr); }); }, mails = $('#gvMail').value.trim();
      b.disabled = true; $('#gvErr').textContent = '';
      post('_people_give', { emails: mails, reports: on('data-gvr'), role: $('#gvRole').value, until: $('#gvUntil').value, groups: on('data-gvg'), admin: $('#gvAdmin').checked }).then(function (j: any) {
        toast(j.message); var one = !/[\s,;]/.test(mails) && mails; sideClose(true); if (S.pplKind === 'groups') S.pplKind = 'people';
        return accessChanged().then(function () { if (one && !SIDE.key) sidePerson(one); });
      }).catch(function (e: any) { if ($('#gvErr')) { $('#gvErr').textContent = e.message; b.disabled = false; } else toast(e.message, true); });
    };
  }
