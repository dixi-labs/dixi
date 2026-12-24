/* Sharing tab: saves the access list by itself, undo, pasted e-mail lists. Part of the cockpit page: see index.js. */
  // ── Unsaved access changes ────────────────────────────────────────────────
  // Granting access takes two steps (Add then Save), so closing the drawer halfway loses everything while
  // the user thinks it was granted. Keep a signature of the saved state to compare.
  function grantsKey(ds: any, isPublic: any) {
    return ds.filter(function (g: any) { return g.kieu !== 'all'; })
      .map(function (g: any) { return g.kieu + ':' + g.id + ':' + g.vai + ':' + (g.den || ''); })
      .sort().join('|') + '#' + (isPublic ? '1' : '0');
  }
  function confirmOrigin() {
    var r = rep(S.cur);
    var ds = (r && r.quyen) || [];
    S.dsGoc = grantsKey(ds, ds.some(function (g: any) { return g.kieu === 'all'; }));
  }
  function publicChosen() {
    return $('#qChung') ? $('#qChung').value === 'all' : S.ds.some(function (g: any) { return g.kieu === 'all'; });
  }
  function grantsChanged() {
    var r = rep(S.cur);
    if (!r || !r.quyen || !r.canOwn || S.dsGoc === undefined) return false;
    return grantsKey(S.ds, publicChosen()) !== S.dsGoc;
  }
  function drawSaveWarning() {
    // Access saves itself on every change; this line says where that stands.
    var st = $('#qSt');
    if (st) st.innerHTML = Q.st === 'dang' ? '<span class="note">Saving…</span>'
      : Q.st === 'xong' ? '<span style="color:var(--ok)">Saved ✓</span>'
      : Q.st === 'loi' ? '<span style="color:var(--err)">Not saved. Changes were reverted.</span>' : '';
    var cn = $('#qChungNote');
    if (cn) cn.textContent = publicChosen() ? 'All signed-in users at ' + window.DIXI_CFG.org + ' can view this report.' : 'Only the people and groups listed below can view this report.';
    var g = $('#qGoiYNote');
    if (g) g.textContent = publicChosen()
      ? 'Everyone at ' + window.DIXI_CFG.org + ' has view access. Add people only as Editor or Report owner.'
      : '';
    var v = $('#qVai');
    if (v && publicChosen() && v.value === 'xem') v.value = 'sua';
  }
  /** The date picker of one row is open (S.qDenMo = its index); closes when it loses focus without a change. */
  function isUntilOpen() { return S.qDenMo !== null && S.qDenMo !== undefined; }
  // Auto-save of the access list (14.12.2026: one way of saving for the whole Sharing tab, like the RLS card).
  var Q = { busy: false, again: false, st: '' };
  function serverGrants(id: any) {
    var r = rep(id);
    return r && r.quyen ? r.quyen.map(function (g: any) { return { kieu: g.kieu, id: g.id, vai: g.vai, den: g.den || '', boi: g.boi || '', luc: g.luc || 0 }; }) : [];
  }
  /** Put the list back as the server has it (a save failed or the person cancelled a confirmation). */
  function undoGrants(message: boolean) {
    S.ds = serverGrants(S.cur); confirmOrigin(); S.qDenMo = null;
    Q.st = message ? 'loi' : '';
    var r = rep(S.cur), sel = $('#qChung');
    if (sel && r && r.quyen) sel.value = r.quyen.some(function (g: any) { return g.kieu === 'all'; }) ? 'all' : 'rieng';
    renderQuyen();
  }
  function saveGrants(askedDone?: boolean) {
    var r = rep(S.cur);
    if (!r || !r.quyen || !r.canOwn) return;
    if (Q.busy) { Q.again = true; return; }   // one save at a time; the newest list is sent when this one ends
    var id = S.cur;
    var ds = S.ds.filter(function (x: any) { return x.kieu !== 'all'; }).map(function (x: any) { return { kieu: x.kieu, id: x.id, vai: x.vai, den: x.den || '' }; });
    if (publicChosen()) ds = ds.concat([{ kieu: 'all', id: '', vai: 'xem' }]);
    var old = r.quyen || [];
    var isWidened = !old.some(function (x: any) { return x.kieu === 'all'; }) && ds.some(function (x: any) { return x.kieu === 'all'; });
    var today = S.data.env.today;
    var anyoneLeft = ds.some(function (g: any) { return !(g.den && g.den < today); });
    var title = esc(r.title || codeOf(id));
    // Two changes are worth a question before they take effect: nobody left, and making it public.
    if (!askedDone && !anyoneLeft) {
      return confirmBox('<h3>Turn off access for everyone?</h3><p class="note">Only admins will be able to open <b>' + title + '</b>.</p>',
        function () { saveGrants(true); }, 'Turn off access', '', function () { undoGrants(false); });
    }
    if (!askedDone && isWidened) {
      return confirmBox('<h3>Allow everyone at ' + window.DIXI_CFG.org + ' to view this report?</h3>'
        + '<p class="note">Anyone with a ' + window.DIXI_CFG.org + ' account will be able to open <b>' + title + '</b> and all its periods.</p>',
        function () { saveGrants(true); }, 'Allow viewing', '', function () { undoGrants(false); });
    }
    Q.busy = true; Q.st = 'dang'; drawSaveWarning();
    post('_grants', { id: id, ds: ds, v: S.quyenV, xacNhanToi: !anyoneLeft })
      .then(function () { return load(); })
      .then(function () {
        Q.busy = false;
        var r2 = rep(id);
        S.quyenV = (r2 && r2.quyenV) || '';
        if (Q.again) { Q.again = false; return saveGrants(true); }
        if (S.cur === id) { S.ds = serverGrants(id); confirmOrigin(); }
        Q.st = 'xong'; renderDrawer();
      })
      .catch(function (err: any) {
        Q.busy = false; Q.again = false;
        toast(err.message, true);
        if (S.cur === id) undoGrants(true);
      });
  }
  function grantsError(sentence: string) {
    var b = $('#qErr');
    if (b) b.innerHTML = sentence ? '<span style="color:var(--err)">' + esc(sentence) + '</span>' : '';
  }
  /** Who has ever signed in — used for suggestions and for the «pending activation» label. */
  function knownPerson(e: any) {
    return (S.data.nguoiDaVao || []).filter(function (x: any) { return x.email === String(e).toLowerCase(); })[0];
  }
  /** Quick count of a pasted batch of emails, same as the server but runs as you type. */
  function countEmails(raw: any) {
    var parts = String(raw || '').split(/[\s,;]+/).filter(Boolean);
    var ok: any[] = [], skipped: any[] = [], seen: Dict = {}, duplicates = 0;
    parts.forEach(function (x) {
      var e = x.toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) || !new RegExp(window.DIXI_CFG.emailOk).test(e)) { skipped.push(x); return; }
      if (seen[e]) { duplicates++; return; }
      seen[e] = 1; ok.push(e);
    });
    return { ok: ok, bo: skipped, trung: duplicates };
  }
  function drawEmailCount() {
    var area = $('#nEmails'); var box = $('#nDem');
    if (!area || !box) return;
    var d = countEmails(area.value);
    var unknown = d.ok.filter(function (e) { return !knownPerson(e); });
    box.innerHTML = '<div class="note" style="margin-top:6px">Valid <b>' + d.ok.length + '</b> · Skipped <b>' + d.bo.length
      + '</b> · Duplicates <b>' + d.trung + '</b>' + (d.bo.length ? ' — skipped: ' + esc(d.bo.slice(0, 4).join(', ')) : '') + '</div>'
      + (d.ok.length ? '<div class="chips">' + d.ok.slice(0, 60).map(function (e) {
        var n = knownPerson(e);
        return '<span class="chip' + (n ? '' : ' cho') + '" title="' + esc(e) + '">' + esc(n && n.ten ? n.ten : e.split('@')[0])
          + (n ? '' : ' <i>never signed in</i>') + '</span>';
      }).join('') + (d.ok.length > 60 ? '<span class="chip">… ' + (d.ok.length - 60) + ' more</span>' : '') + '</div>' : '')
      + (unknown.length ? '<div class="note"><b>' + unknown.length + '</b> people have never signed in. Verify the email addresses.</div>' : '');
  }
  function drawRuleMatches() {
    var inp = $('#nDuoi'); var box = $('#nKhop');
    if (!inp || !box) return;
    var domain = (inp.value || '').trim().toLowerCase().replace(/^@/, '');
    if (!domain) { box.innerHTML = ''; return; }
    if (!new RegExp(window.DIXI_CFG.domainOk).test(domain)) {
      box.innerHTML = '<div class="note" style="color:var(--err)">The email domain must belong to ' + window.DIXI_CFG.domains + ', e.g. ' + window.DIXI_CFG.viDu + '.</div>';
      return;
    }
    var n = (S.data.nguoiDaVao || []).filter(function (x: any) { return x.email.slice(-domain.length - 1) === '@' + domain; }).length;
    box.innerHTML = '<div class="note"><b>' + n + '</b> signed-in users match this domain.</div>';
  }

