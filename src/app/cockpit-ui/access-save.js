/* Sharing tab: saves the access list by itself, undo, pasted e-mail lists. Part of the cockpit page: see index.js. */
  // ── Unsaved access changes ────────────────────────────────────────────────
  // Granting access takes two steps (Add then Save), so closing the drawer halfway loses everything while
  // the user thinks it was granted. Keep a signature of the saved state to compare.
  function kyQuyen(ds, congKhai) {
    return ds.filter(function (g) { return g.kieu !== 'all'; })
      .map(function (g) { return g.kieu + ':' + g.id + ':' + g.vai + ':' + (g.den || ''); })
      .sort().join('|') + '#' + (congKhai ? '1' : '0');
  }
  function chotGoc() {
    var r = rep(S.cur);
    var ds = (r && r.quyen) || [];
    S.dsGoc = kyQuyen(ds, ds.some(function (g) { return g.kieu === 'all'; }));
  }
  function congKhaiDangChon() {
    return $('#qChung') ? $('#qChung').value === 'all' : S.ds.some(function (g) { return g.kieu === 'all'; });
  }
  function coDoiQuyen() {
    var r = rep(S.cur);
    if (!r || !r.quyen || !r.canOwn || S.dsGoc === undefined) return false;
    return kyQuyen(S.ds, congKhaiDangChon()) !== S.dsGoc;
  }
  function veCanhBaoLuu() {
    // Access saves itself on every change; this line says where that stands.
    var st = $('#qSt');
    if (st) st.innerHTML = Q.st === 'dang' ? '<span class="note">Saving…</span>'
      : Q.st === 'xong' ? '<span style="color:var(--ok)">Saved ✓</span>'
      : Q.st === 'loi' ? '<span style="color:var(--err)">Not saved. Changes were reverted.</span>' : '';
    var cn = $('#qChungNote');
    if (cn) cn.textContent = congKhaiDangChon() ? 'All signed-in users at ' + window.DIXI_CFG.org + ' can view this report.' : 'Only the people and groups listed below can view this report.';
    var g = $('#qGoiYNote');
    if (g) g.textContent = congKhaiDangChon()
      ? 'Everyone at ' + window.DIXI_CFG.org + ' has view access. Add people only as Editor or Report owner.'
      : '';
    var v = $('#qVai');
    if (v && congKhaiDangChon() && v.value === 'xem') v.value = 'sua';
  }
  /** The date picker of one row is open (S.qDenMo = its index); closes when it loses focus without a change. */
  function moDenDangMo() { return S.qDenMo !== null && S.qDenMo !== undefined; }
  // Auto-save of the access list (14.12.2026: one way of saving for the whole Sharing tab, like the RLS card).
  var Q = { busy: false, again: false, st: '' };
  function quyenServer(id) {
    var r = rep(id);
    return r && r.quyen ? r.quyen.map(function (g) { return { kieu: g.kieu, id: g.id, vai: g.vai, den: g.den || '', boi: g.boi || '', luc: g.luc || 0 }; }) : [];
  }
  /** Put the list back as the server has it (a save failed or the person cancelled a confirmation). */
  function hoanTacQuyen(loi) {
    S.ds = quyenServer(S.cur); chotGoc(); S.qDenMo = null;
    Q.st = loi ? 'loi' : '';
    var r = rep(S.cur), sel = $('#qChung');
    if (sel && r && r.quyen) sel.value = r.quyen.some(function (g) { return g.kieu === 'all'; }) ? 'all' : 'rieng';
    renderQuyen();
  }
  function luuQuyen(daHoi) {
    var r = rep(S.cur);
    if (!r || !r.quyen || !r.canOwn) return;
    if (Q.busy) { Q.again = true; return; }   // one save at a time; the newest list is sent when this one ends
    var id = S.cur;
    var ds = S.ds.filter(function (x) { return x.kieu !== 'all'; }).map(function (x) { return { kieu: x.kieu, id: x.id, vai: x.vai, den: x.den || '' }; });
    if (congKhaiDangChon()) ds = ds.concat([{ kieu: 'all', id: '', vai: 'xem' }]);
    var cu = r.quyen || [];
    var moMa = !cu.some(function (x) { return x.kieu === 'all'; }) && ds.some(function (x) { return x.kieu === 'all'; });
    var homNay = S.data.env.today;
    var conAi = ds.some(function (g) { return !(g.den && g.den < homNay); });
    var ten = esc(r.title || ma(id));
    // Two changes are worth a question before they take effect: nobody left, and making it public.
    if (!daHoi && !conAi) {
      return confirmBox('<h3>Turn off access for everyone?</h3><p class="note">Only admins will be able to open <b>' + ten + '</b>.</p>',
        function () { luuQuyen(true); }, 'Turn off access', '', function () { hoanTacQuyen(false); });
    }
    if (!daHoi && moMa) {
      return confirmBox('<h3>Allow everyone at ' + window.DIXI_CFG.org + ' to view this report?</h3>'
        + '<p class="note">Anyone with a ' + window.DIXI_CFG.org + ' account will be able to open <b>' + ten + '</b> and all its periods.</p>',
        function () { luuQuyen(true); }, 'Allow viewing', '', function () { hoanTacQuyen(false); });
    }
    Q.busy = true; Q.st = 'dang'; veCanhBaoLuu();
    post('_grants', { id: id, ds: ds, v: S.quyenV, xacNhanToi: !conAi })
      .then(function () { return load(); })
      .then(function () {
        Q.busy = false;
        var r2 = rep(id);
        S.quyenV = (r2 && r2.quyenV) || '';
        if (Q.again) { Q.again = false; return luuQuyen(true); }
        if (S.cur === id) { S.ds = quyenServer(id); chotGoc(); }
        Q.st = 'xong'; renderDrawer();
      })
      .catch(function (err) {
        Q.busy = false; Q.again = false;
        toast(err.message, true);
        if (S.cur === id) hoanTacQuyen(true);
      });
  }
  function loiQuyen(cau) {
    var b = $('#qErr');
    if (b) b.innerHTML = cau ? '<span style="color:var(--err)">' + esc(cau) + '</span>' : '';
  }
  /** Who has ever signed in — used for suggestions and for the «pending activation» label. */
  function nguoiBiet(e) {
    return (S.data.nguoiDaVao || []).filter(function (x) { return x.email === String(e).toLowerCase(); })[0];
  }
  /** Quick count of a pasted batch of emails, same as the server but runs as you type. */
  function demEmail(tho) {
    var manh = String(tho || '').split(/[\s,;]+/).filter(Boolean);
    var ok = [], bo = [], thay = {}, trung = 0;
    manh.forEach(function (x) {
      var e = x.toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) || !new RegExp(window.DIXI_CFG.emailOk).test(e)) { bo.push(x); return; }
      if (thay[e]) { trung++; return; }
      thay[e] = 1; ok.push(e);
    });
    return { ok: ok, bo: bo, trung: trung };
  }
  function veDemEmail() {
    var ta = $('#nEmails'); var box = $('#nDem');
    if (!ta || !box) return;
    var d = demEmail(ta.value);
    var chua = d.ok.filter(function (e) { return !nguoiBiet(e); });
    box.innerHTML = '<div class="note" style="margin-top:6px">Valid <b>' + d.ok.length + '</b> · Skipped <b>' + d.bo.length
      + '</b> · Duplicates <b>' + d.trung + '</b>' + (d.bo.length ? ' — skipped: ' + esc(d.bo.slice(0, 4).join(', ')) : '') + '</div>'
      + (d.ok.length ? '<div class="chips">' + d.ok.slice(0, 60).map(function (e) {
        var n = nguoiBiet(e);
        return '<span class="chip' + (n ? '' : ' cho') + '" title="' + esc(e) + '">' + esc(n && n.ten ? n.ten : e.split('@')[0])
          + (n ? '' : ' <i>never signed in</i>') + '</span>';
      }).join('') + (d.ok.length > 60 ? '<span class="chip">… ' + (d.ok.length - 60) + ' more</span>' : '') + '</div>' : '')
      + (chua.length ? '<div class="note"><b>' + chua.length + '</b> people have never signed in. Verify the email addresses.</div>' : '');
  }
  function veKhopQuyTac() {
    var inp = $('#nDuoi'); var box = $('#nKhop');
    if (!inp || !box) return;
    var duoi = (inp.value || '').trim().toLowerCase().replace(/^@/, '');
    if (!duoi) { box.innerHTML = ''; return; }
    if (!new RegExp(window.DIXI_CFG.domainOk).test(duoi)) {
      box.innerHTML = '<div class="note" style="color:var(--err)">The email domain must belong to ' + window.DIXI_CFG.domains + ', e.g. ' + window.DIXI_CFG.viDu + '.</div>';
      return;
    }
    var n = (S.data.nguoiDaVao || []).filter(function (x) { return x.email.slice(-duoi.length - 1) === '@' + duoi; }).length;
    box.innerHTML = '<div class="note"><b>' + n + '</b> signed-in users match this domain.</div>';
  }

