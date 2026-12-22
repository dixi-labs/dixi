/* One listener each for click, change, input and keys: it calls the functions of the files above. Part of the cockpit page: see index.js. */
  document.addEventListener('focusout', function (e) {
    if (e.target && e.target.hasAttribute && e.target.hasAttribute('data-qden')) {
      setTimeout(function () { if (moDenDangMo() && !(document.activeElement && document.activeElement.hasAttribute('data-qden'))) { S.qDenMo = null; renderQuyen(); } }, 150);
    }
  });
  // Count while typing, not on blur — results show right after pasting.
  document.addEventListener('input', function (e) {
    if (!e.target || !e.target.id) return;
    if (e.target.id === 'nEmails') veDemEmail();
    if (e.target.id === 'pplQ') { S.pplQ = e.target.value; vePeople(); }
    if (e.target.id === 'nDuoi') veKhopQuyTac();
  });
  document.addEventListener('click', function (e) {
    var t = e.target;
    // Phone/tablet: while the side menu is open, a tap outside it only closes the menu — it must not
    // also press the button that happens to sit under the dimmed overlay.
    if ($('#nav').classList.contains('on') && !t.closest('#nav') && !t.closest('#burger')) {
      $('#nav').classList.remove('on'); e.preventDefault(); return;
    }
    // The per-row "…" menu and the account menu: opening one closes the other.
    var moreBtn = t.closest('[data-more]');
    var dangMo = moreBtn ? $('#mm-' + moreBtn.dataset.more) : null;
    $$('.more-menu').forEach(function (m) { if (m !== dangMo) m.classList.remove('on'); });
    if (!t.closest('#meMenu') && t.id !== 'avatar' && $('#meMenu')) $('#meMenu').classList.remove('on');
    if (moreBtn) { if (dangMo) dangMo.classList.toggle('on'); return; }
    if (t.id === 'avatar' || t.closest('#avatar')) { $('#meMenu').classList.toggle('on'); return; }

    var nav = t.closest('[data-go]');
    if (nav) { if (nav.closest('#modal')) $('#modal').classList.remove('on'); if (nav.closest('#drawer')) closeDrawer(); if (nav.dataset.lock) S.lock = nav.dataset.lock; return go(nav.dataset.go); }
    if (t.id === 'burger') return $('#nav').classList.toggle('on');
    if (t.id === 'usageReload') return renderUsage();
    if (t.id === 'stHide') { try { localStorage.setItem('dixi-start-hidden', '1'); } catch (x) {} return renderStart(); }
    if (t.id === 'stAi') return moAI();
    var stOpen = t.closest('[data-stopen]');
    if (stOpen) return openDrawer(stOpen.dataset.stopen, stOpen.dataset.sttab);
    if (t.id === 'stSamples') {
      t.disabled = true; t.textContent = 'Loading…';
      return post('_samples/install', {}).then(function (j) { toast(j.message); S.sig = ''; return load(); })
        .catch(function (e) { toast(e.message, true); t.disabled = false; t.textContent = 'Load samples'; });
    }
    var xl = t.closest('[data-xlsx]');
    if (xl) {
      xl.disabled = true; var cu = xl.textContent; xl.textContent = 'Preparing…';
      return fetch('_export/xlsx?id=' + encodeURIComponent(xl.dataset.xlsx) + (xl.dataset.xperiod ? '&period=' + encodeURIComponent(xl.dataset.xperiod) : '')).then(function (r) {
        if (!r.ok) return r.json().then(function (j) { throw new Error(j.error || ('HTTP ' + r.status)); });
        var cd = r.headers.get('content-disposition') || '', m = /filename\*=UTF-8''([^;]+)/.exec(cd);
        return r.blob().then(function (b) {
          var a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = m ? decodeURIComponent(m[1]) : 'report.xlsx';
          document.body.appendChild(a); a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
        });
      }).catch(function (e) { toast(e.message, true); }).then(function () { xl.disabled = false; xl.textContent = cu; });
    }
    if (t.id === 'upSeen') { try { localStorage.setItem('dixi-update-seen', (S.data.env.update || {}).version || ''); } catch (x) {} return canhBaoGiayPhep(); }
    if (t.id === 'aiOpen') return moAI();
    if (t.dataset && t.dataset.aicopy) {
      var src = $('#' + t.dataset.aicopy); if (!src) return;
      var txt = src.value;
      (navigator.clipboard ? navigator.clipboard.writeText(txt) : Promise.reject()).then(function () { toast('Copied.'); if (t.textContent !== 'Copied') { var nhanCu = t.textContent; t.textContent = 'Copied'; setTimeout(function () { t.textContent = nhanCu; }, 1500); } },
        function () { window.prompt('Copy this text:', txt); });
      return;
    }
    if (t.id === 'bkRun') {
      t.disabled = true; t.textContent = 'Running…';
      fetch('_backup/run', { method: 'POST' }).then(function (r) { return r.json(); }).then(function (d) {
        toast(d.error ? 'Backup failed: ' + d.error : 'Backup saved: ' + d.file, !!d.error); veBackup();
      }).catch(function (e) { toast('Backup failed: ' + e.message, true); veBackup(); });
      return;
    }
    if (t.dataset && t.dataset.checkas) {
      var em = t.dataset.checkas; go('acl');
      setTimeout(function () { if ($('#nhuIn')) { $('#nhuIn').value = em; if ($('#nhuXem')) $('#nhuXem').click(); } }, 50);
      return;
    }
    var pplRow = t.closest('[data-pplmo]');
    if (pplRow && !t.closest('button,a,input,select')) return moNguoi(pplRow.dataset.pplmo);
    var thuHoi = t.closest('[data-pplthuhoi]');
    if (thuHoi) {
      var emR = thuHoi.dataset.pplthuhoi;
      var pR = (S.people.people || []).filter(function (x) { return x.email === emR; })[0] || {};
      var lg = pR.listGroups || [];
      return confirmBox('<h3>Revoke access for ' + esc(emR) + '?</h3>'
        + '<p class="note">' + (pR.direct ? 'Removes direct access to ' + pR.direct + ' report' + (pR.direct === 1 ? '' : 's') + '.' : 'This person has no direct access to remove.')
        + ' Access to reports where this person is the only owner is kept until another owner is assigned.</p>'
        + (lg.length ? '<p class="note" style="margin-bottom:4px">Also remove this person from these groups:</p>'
          + lg.map(function (g) { return '<label class="check"><input type="checkbox" data-pplnhom="' + esc(g.id) + '" checked> ' + esc(g.ten) + '</label>'; }).join('<br>') : '')
        + (pR.groups && pR.groups.length > lg.length ? '<p class="note">Groups defined by an email domain cannot be changed here. This person keeps that access while the email address is active.</p>' : ''),
        function () {
          var nhomBo = $$('[data-pplnhom]').filter(function (c) { return c.checked; }).map(function (c) { return c.dataset.pplnhom; });
          post('_people_revoke', { email: emR, groups: nhomBo })
            .then(function (j) { toast(j.message); S.pplCt = ''; S.sig = ''; return load(); })
            .then(function () { renderPeople(); if (S.pplMo === emR) { S.pplMo = null; moNguoi(emR); } })
            .catch(function (err) { toast(err.message, true); });
        }, 'Revoke access');
    }
    if (t.dataset && t.dataset.umuc) { S.usageMuc = t.dataset.umuc; return renderUsage(); }
    var ua = t.closest && t.closest('[data-uact]');
    if (ua) return openDrawer(ua.dataset.uact, 'act');
    if (t.dataset && t.dataset.ud) { S.usageDays = +t.dataset.ud; return renderUsage(); }
    var ur = t.closest && t.closest('[data-ur]');
    if (ur) { var det = document.querySelector('[data-urd="' + ur.dataset.ur + '"]'); if (det) det.hidden = !det.hidden; return; }
    if (t.id === 'accSave') return luuAccount();
    if (t.dataset && t.dataset.bcopy) {
      var url = new URL('a/' + encodeURIComponent(t.dataset.bcopy), location.href).href;
      var xong = function () { toast('Link copied: ' + url); };
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(url).then(xong, function () { prompt('Copy this link:', url); });
      else prompt('Copy this link:', url);
      return;
    }
    if (t.id === 'lichReload') { S.sig = ''; return load(); }
    var lsua = t.closest('[data-lichsua]');
    if (lsua) { openDrawer(lsua.dataset.lichsua); return setTimeout(function () { selTab('sched'); }, 0); }
    if (t.id === 'schDateAdd') {
      var vNew = ($('#schDateNew') || {}).value || '';
      if (!/^\d{4}-\d{2}-\d{2}$/.test(vNew)) return toast('Select a date first.', true);
      if (vNew < homNayISO()) return toast('This date is in the past.', true);
      var cu = $$('#schDateList [data-date]').map(function (x) { return x.dataset.date; });
      if (cu.indexOf(vNew) >= 0) return toast('This date is already in the list.', true);
      $('#schDateList').innerHTML = chipNgay(cu.concat([vNew]));
      $('#schDateNew').value = '';
      return;
    }
    if (t.closest('[data-schdatedel]')) {
      var chip = t.closest('[data-date]');
      if (chip) chip.remove();
      if (!$$('#schDateList [data-date]').length) $('#schDateList').innerHTML = chipNgay([]);
      return;
    }
    var gt = t.closest('[data-giothem],[data-giobot]');
    if (gt) {
      var gk = gt.dataset.giothem || gt.dataset.giobot;
      if (gt.dataset.giobot) gt.parentNode.remove();
      var gs = $$('#sch' + gk + 'Times input[data-gio]').map(function (i) { return i.value; });
      if (gt.dataset.giothem) {                                   // suggest a time five hours after the last one
        var sau = gs.length ? gs[gs.length - 1] : '';
        gs.push(sau && Number(sau.slice(0, 2)) < 19 ? ('0' + (Number(sau.slice(0, 2)) + 5)).slice(-2) + sau.slice(2) : '');
      }
      $('#sch' + gk + 'Times').innerHTML = oNhapGio(gk, gs);
      xetKeep();
      return;
    }
    if (t.id === 'schSave' || t.id === 'schPause') {
      var dows = $$('#schWeekly input[data-dow]').filter(function (i) { return i.checked; })
        .map(function (i) { return Number(i.dataset.dow); });
      // Split on anything that is not a digit, so "1, 15", "1 15" or "1;15" all work.
      var doms = ($('#schDoms') ? $('#schDoms').value : '').split(/[^0-9]+/)
        .map(Number).filter(function (n) { return n >= 1 && n <= 31; });
      var tat = t.id === 'schPause';
      var body = {
        id: S.cur,
        daily: { enabled: !tat && $('#schDailyEn').checked, times: docGio('Daily') },
        weekly: { enabled: !tat && $('#schWeeklyEn').checked, times: docGio('Weekly'), dows: dows },
        monthly: { enabled: !tat && $('#schMonthlyEn').checked, times: docGio('Monthly'), doms: doms },
        dates: {
          enabled: !tat && $('#schDatesEn').checked, times: docGio('Dates'),
          list: $$('#schDateList [data-date]').map(function (x) { return x.dataset.date; }),
        },
      };
      // Block it here rather than letting the server silently keep the old schedule: a user who leaves it
      // empty thinks it was saved, and the report keeps running on the old schedule without anyone knowing.
      if (body.weekly.enabled && !dows.length) return toast('Weekly is on but no weekday is selected.', true);
      if (body.monthly.enabled && !doms.length) return toast('Monthly is on but no day is entered, e.g. 1, 15.', true);
      if (body.dates.enabled && !body.dates.list.filter(function (x) { return x >= homNayISO(); }).length) {
        return toast('Specific dates is on but no upcoming date is added.', true);
      }
      var trong = ['daily', 'weekly', 'monthly', 'dates'].filter(function (k) { return body[k].enabled && !body[k].times.length; })[0];
      if (trong) return toast('Set at least one run time for the ' + trong + ' schedule.', true);
      if (!$('#schKeep').hidden) body.keep = $('#schKeep input:checked').value;
      return post('_schedule', body).then(function (j) {
        toast(j.enabled
          ? 'Schedule saved: ' + moTaLich(j)
          : 'Schedule paused.');
        return load();
      }).catch(function (err) { toast(err.message, true); });
    }
    var segb = t.closest('#aclSeg button');
    if (segb) {
      $$('#aclSeg button').forEach(function (b) { b.setAttribute('aria-pressed', b === segb ? 'true' : 'false'); });
      $('#aclReports').style.display = segb.dataset.s === 'reports' ? '' : 'none';
      $('#aclGroups').style.display = segb.dataset.s === 'groups' ? '' : 'none';
      return;
    }
    var fix = t.closest('[data-aclfix]');
    if (fix) return openDrawer(fix.dataset.aclfix, 'acl');
    var upnew = t.closest('[data-upnew]');
    if (upnew) return openDrawer(upnew.dataset.upnew, 'data');   // open straight at the new-build upload
    var racve = t.closest('[data-racve]');
    if (racve) return khoiPhuc(racve.dataset.racve);
    var racxoa = t.closest('[data-racxoa]');
    if (racxoa) {
      var xr = (S.data.trash || []).filter(function (x) { return x.id === racxoa.dataset.racxoa; })[0] || {};
      // Deleting for good cannot be undone: type the name to confirm.
      confirmBox('<h3>Permanently delete ' + esc(xr.title || '') + '?</h3>'
        + '<p class="note">This cannot be undone. Enter the report name to confirm.</p>'
        + '<div class="field"><input id="racXacNhan" autocomplete="off" placeholder="' + esc(xr.title || '') + '"></div>', function () {
        if (String(($('#racXacNhan') || {}).value || '').trim() !== String(xr.title || '').trim()) return toast('The name does not match. Nothing was deleted.', true);
        post('_trash', { id: xr.id, action: 'purge' })
          .then(function (j) { toast(j.message); S.sig = ''; return load(); })
          .then(function () { renderTrash(); })
          .catch(function (err) { toast(err.message, true); });
      }, 'Delete permanently');
      return;
    }
    var delrep = t.closest('[data-delreport]');
    if (delrep) {
      var rid2 = delrep.dataset.delreport;
      var rr2 = rep(rid2) || {};
      return confirmBox('<h3>Delete ' + esc(rr2.title || rid2) + '?</h3>'
        + '<p class="note">The report is moved to Trash and can be restored for 30 days.</p>', function () {
        post('_external', { id: rid2, remove: true })
          .then(function (j) {
            closeDrawer(true); S.sig = '';
            toastHoanTac('Deleted ' + (rr2.title || rid2) + '.', 'Undo', function () { khoiPhuc(rid2); });
            return load();
          })
          .catch(function (err) { toast(err.message, true); });
      }, 'Move to Trash');
    }
    var refr = t.closest('[data-refresh]');
    if (refr) {
      return moRefresh(refr.dataset.refresh);
    }
    var man = t.closest('[data-manage]');
    var xemSo = t.closest('[data-look]'); if (xemSo) return openDrawer(xemSo.dataset.look, 'model');
    if (man) return openDrawer(man.dataset.manage);
    // Click anywhere on a report row (not on its buttons, links or period picker) = open Manage.
    var dongBC = t.closest('.row[data-row]');
    if (dongBC && !t.closest('button,a,select,input,label,.more-menu')) return openDrawer(dongBC.dataset.row);
    if (t.closest('[data-close]') || t.id === 'scrim') return closeDrawer();
    var tab = t.closest('.tab');
    if (tab) return selTab(tab.dataset.tab);

    var stopb = t.closest('[data-stop]');
    if (stopb) {
      var sid = stopb.dataset.stop, sky = stopb.dataset.stopky;
      var srep = rep(sid) || {};
      return confirmBox('<h3>Stop run: ' + esc(srep.title || sid) + ' ' + esc(fmtDM(sky)) + '?</h3>'
        + '<p class="note">The published report and existing periods are not affected.</p>',
        function () {
          post('_stop', { id: sid, ky: sky })
            .then(function (j) {
              toast(j.ket === 'bo-hang-doi' ? 'Removed period ' + fmtDM(sky) + ' from the queue.'
                : 'Stopped the run for period ' + fmtDM(sky) + '.');
              return load();
            })
            .catch(function (err) { toast(err.message, true); });
        }, 'Stop run');
    }

    var kk = t.closest('[data-khoaky]');
    if (kk) {
      var khoaGui = function (ghi) {
        post('_period_lock', { id: S.cur, period: kk.dataset.khoaky, lock: !!kk.dataset.khoa, note: ghi })
          .then(function (j) { toast(j.message); S.sig = ''; return load(); }).catch(function (err) { toast(err.message, true); });
      };
      if (!kk.dataset.khoa) return khoaGui('');
      return confirmBox('<h3>Lock period ' + esc(fmtD(kk.dataset.khoaky)) + '?</h3><p class="note">For reported figures that must not change. Refreshes, schedules and cleanup do not affect this version until it is unlocked.</p>'
        + '<div class="field"><label for="khoaGhi">Note (optional)</label><input id="khoaGhi" maxlength="120" placeholder="e.g. month-end close, sent to the board"></div>',
        function () { khoaGui($('#khoaGhi').value.trim()); }, 'Lock');
    }
    if (t.closest('[data-bfdung]')) return post('_backfill', { id: S.cur, stop: true }).then(function (j) { toast(j.message); S.sig = ''; return load(); }).catch(function (err) { toast(err.message, true); });
    var kpk = t.closest('[data-khoiphucky]');
    if (kpk) return post('_period_restore', { id: S.cur, name: kpk.dataset.khoiphucky })
      .then(function (j) { toast(j.message); S.sig = ''; return load(); }).catch(function (err) { toast(err.message, true); });
    var setper = t.closest('[data-setper]');
    if (setper) {
      return post('_period_activate', { id: S.cur, period: setper.dataset.setper })
        .then(function (j) { toast('Period ' + j.active + ' is now published.'); return load(); })
        .catch(function (err) { toast(err.message, true); });
    }
    var delper = t.closest('[data-delper]');
    if (delper) {
      var d0 = delper.dataset.delper;
      return confirmBox('<h3>Delete period ' + esc(d0) + '?</h3><p class="note">To recreate it, refresh the period again.</p>', function () {
        post('_period_delete', { id: S.cur, period: d0 })
          .then(function () { toast('Deleted period ' + d0 + '.'); return load(); })
          .catch(function (err) { toast(err.message, true); });
      });
    }
    var actver = t.closest('[data-actver]');
    if (actver) {
      var v0 = actver.dataset.actver;
      var idv = S.cur;
      return fetch('_version_plan?id=' + encodeURIComponent(idv) + '&v=' + encodeURIComponent(v0)).then(function (x) { return x.ok ? x.json() : {}; }).catch(function () { return {}; }).then(function (j) {
        confirmBox('<h3>Use package ' + esc(v0) + '?</h3><p class="note">The package is used from the next refresh. The published report does not change until then'
          + (j.rls && j.rls.off ? ', but its rows become visible to everyone immediately' : '') + '.</p>' + canhBaoRls(j), function () {
          post('_version_activate', { id: idv, v: v0, rlsOk: !!j.rls })
            .then(function (k) { toast('Now using ' + k.active + '. ' + (k.hint || '')); if (window.DIXI_RLS) window.DIXI_RLS.reset(idv); return load(); })
            .catch(function (err) { toast(err.message, true); });
        });
        if (j.rls) { $('#mYes').disabled = true; if ($('#pbRls')) $('#pbRls').onchange = function () { $('#mYes').disabled = !this.checked; }; }
      });
    }
    var qbo = t.closest('[data-qbo]');
    if (qbo) { S.ds.splice(Number(qbo.dataset.qbo), 1); S.qDenMo = null; renderQuyen(); return luuQuyen(); }
    var qdm = t.closest('[data-qdenmo]');
    if (qdm) { S.qDenMo = Number(qdm.dataset.qdenmo); return renderQuyen(); }
    if (t.id === 'chuDoi') {
      // Change owner = add (or pick) the new person with the «Report owner» role.
      if ($('#qVai')) $('#qVai').value = 'chu';
      if ($('#qIn')) { $('#qIn').placeholder = 'Email of the new owner'; $('#qIn').focus(); }
      return;
    }
    if (t.id === 'qThem') {
      var inp = $('#qIn'); var val = (inp.value || '').trim();
      loiQuyen('');
      if (!val) return loiQuyen('Enter an email or a group name.');
      var vai = $('#qVai').value;
      // Match on the group CODE first, then the display name — two groups with the same name
      // can still be told apart by code, but not by name.
      var g = (S.data.nhoms || []).filter(function (x) { return x.id === val.toLowerCase(); })[0]
        || (S.data.nhoms || []).filter(function (x) { return x.ten.toLowerCase() === val.toLowerCase(); })[0];
      var trung = g ? null : (S.data.nhoms || []).filter(function (x) { return x.ten.toLowerCase() === val.toLowerCase(); });
      if (trung && trung.length > 1) return loiQuyen(trung.length + ' groups have this name. Enter the group code instead.');
      var muc = g ? { kieu: 'nhom', id: g.id, vai: vai, den: '' } : { kieu: 'nguoi', id: val.toLowerCase(), vai: vai, den: '' };
      if (!g) {
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(muc.id)) return loiQuyen('Enter an email or a group name.');
        if (!new RegExp(window.DIXI_CFG.emailOk).test(muc.id)) return loiQuyen('Only email addresses at ' + window.DIXI_CFG.domains + ' are accepted.');
        if (!nguoiBiet(muc.id)) loiQuyen('This person has never signed in. Verify the email address.');
      }
      var da = S.ds.filter(function (x) { return x.kieu === muc.kieu && x.id === muc.id; })[0];
      if (da) da.vai = vai; else S.ds.push(muc);
      inp.value = ''; renderQuyen(); return luuQuyen();
    }
    var nxem = t.closest('[data-nxem]');
    if (nxem) {
      var gx = (S.data.nhoms || []).filter(function (x) { return x.id === nxem.dataset.nxem; })[0] || {};
      var ems = gx.emails || [];
      return confirmBox('<h3>Members of group “' + esc(gx.ten || '') + '”</h3>'
        + (ems.length
          ? '<div class="chips">' + ems.map(function (e) {
            var n = nguoiBiet(e);
            return '<span class="chip' + (n ? '' : ' cho') + '" title="' + esc(e) + '">' + esc(n && n.ten ? n.ten : e.split('@')[0])
              + (n ? '' : ' <i>never signed in</i>') + '</span>';
          }).join('') + '</div>'
          : '<p class="note">This group has no members.</p>'), null, '', 'Close');
    }
    var ndung = t.closest('[data-ndung]');
    if (ndung) {
      var gid2 = ndung.dataset.ndung;
      var gy = (S.data.nhoms || []).filter(function (x) { return x.id === gid2; })[0] || {};
      var hang = (S.data.reports || []).map(function (r) {
        var c = (r.quyen || []).filter(function (x) { return x.kieu === 'nhom' && x.id === gid2; })[0];
        return c ? '<tr><td>' + esc(r.title) + '</td><td><b>' + esc(S.data.env.vaiTen[c.vai] || c.vai) + '</b></td>'
          + '<td class="note">' + (c.den ? 'until ' + esc(fmtD(c.den)) : 'No expiry') + '</td></tr>' : '';
      }).filter(Boolean).join('');
      return confirmBox('<h3>Reports accessible to group “' + esc(gy.ten || gid2) + '”</h3>'
        + (hang ? '<table class="t"><thead><tr><th>Report</th><th>Role</th><th>Expiry</th></tr></thead><tbody>' + hang + '</tbody></table>'
          : '<p class="note">No access to any report you manage.</p>'), null, '', 'Close');
    }
    var adx = t.closest('[data-adxoa]');
    if (adx) {
      var em2 = adx.dataset.adxoa;
      return confirmBox('<h3>Remove admin rights from ' + esc(em2) + '?</h3>'
        + '<p class="note">Access granted on individual reports is kept.</p>', function () {
        post('_admins', { email: em2, xoa: true })
          .then(function (j) { toast(j.message); return load(); })
          .catch(function (err) { toast(err.message, true); });
      }, 'Remove admin');
    }
    if (t.id === 'admThem') {
      var em3 = ($('#admIn').value || '').trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(em3)) return toast('Enter an email address.', true);
      return confirmBox('<h3>Make ' + esc(em3) + ' an admin?</h3>'
        + '<p class="note">Admins can manage every report, its access, and other admins.</p>', function () {
        post('_admins', { email: em3 })
          .then(function (j) { toast(j.message); $('#admIn').value = ''; return load(); })
          .catch(function (err) { toast(err.message, true); });
      }, 'Make admin');
    }
    if (t.id === 'nhuXem') {
      var em = ($('#nhuIn').value || '').trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(em)) return toast('Enter an email address.', true);
      $('#nhuRa').innerHTML = '<p class="note">Loading…</p>';
      return fetch('_nhu?email=' + encodeURIComponent(em))
        .then(function (r) { return r.json().then(function (j) { if (!r.ok) throw new Error(j.error || ('HTTP ' + r.status)); return j; }); })
        .then(renderNhu)
        .catch(function (err) { $('#nhuRa').innerHTML = ''; toast(err.message, true); });
    }
    if (t.id === 'boMoi') return hopBo(null);
    var bsua = t.closest('[data-bsua]');
    if (bsua) return hopBo((S.data.bos || []).filter(function (x) { return x.id === bsua.dataset.bsua; })[0]);
    if (t.id === 'toiLamChu' || t.id === 'chuToi' || t.id === 'chuDat') {
      var emChu = t.id === 'chuDat'
        ? String(($('#chuIn') && $('#chuIn').value) || '').trim()
        : String((S.data && S.data.me && S.data.me.email) || '');
      if (!emChu) { toast('Enter the owner’s email.', true); return; }
      return post('_owner', { id: S.cur, email: emChu })
        .then(function (j) { toast(j.message || 'Report owner set.'); S.sig = ''; return load(); })
        .catch(function (err) { toast(err.message, true); });
    }
    if (t.id === 'loaiThem') {
      var tenM = String(($('#loaiTen') || {}).value || '').trim();
      if (!tenM) return toast('Enter a kind name.', true);
      return post('_kinds', { ten: tenM })
        .then(function (j) { toast(j.message || 'Kind added.'); S.sig = ''; return load(); })
        .catch(function (err) { toast(err.message, true); });
    }
    var lsua = t.closest('[data-loaisua]');
    if (lsua) {
      var chS = lsua.dataset.loaisua;
      return confirmBox('<h3>Rename kind “' + esc(tenLoai(chS)) + '”</h3>'
        + '<div class="field"><label>Kind name</label><input id="loaiTen2" maxlength="24" value="' + esc(tenLoai(chS)) + '"></div>',
        function () {
          var t2 = String(($('#loaiTen2') || {}).value || '').trim();
          if (!t2) return toast('Kind name cannot be empty.', true);
          post('_kinds', { id: chS, ten: t2 })
            .then(function (j) { toast(j.message || 'Renamed.'); S.sig = ''; return load(); })
            .catch(function (err) { toast(err.message, true); });
        }, 'Save');
    }
    var lxoa = t.closest('[data-loaixoa]');
    if (lxoa) {
      var chX = lxoa.dataset.loaixoa;
      return confirmBox('<h3>Delete kind “' + esc(tenLoai(chX)) + '”?</h3>'
        + '<p class="note">The kind is removed from its reports. Codes and links do not change.</p>', function () {
        post('_kinds', { id: chX, ten: '', cuXoa: true })
          .then(function (j) { toast(j.message || 'Deleted.'); S.sig = ''; return load(); })
          .catch(function (err) { toast(err.message, true); });
      }, 'Delete kind');
    }
    var nh = t.closest('[data-nhom]');
    if (nh) {
      var cachG = S.nhom || '';
      var ds = nhomDaGap(cachG), k = nh.dataset.nhom, i = ds.indexOf(k);
      if (i >= 0) ds.splice(i, 1); else ds.push(k);
      datNhomGap(cachG, ds);
      return renderCatalog();
    }
    var bmenu = t.closest('[data-bmenu]');
    if (bmenu) {
      var hopMo = document.querySelector('[data-bmore="' + String(bmenu.dataset.bmenu).replace(/"/g, '') + '"]');
      if (hopMo) {
        var dangAn = hopMo.hasAttribute('hidden');
        if (dangAn) hopMo.removeAttribute('hidden'); else hopMo.setAttribute('hidden', '');
        bmenu.setAttribute('aria-expanded', dangAn ? 'true' : 'false');
      }
      return;
    }
    var bxoa = t.closest('[data-bxoa]');
    if (bxoa) {
      var bid = bxoa.dataset.bxoa;
      var bq = (S.data.bos || []).filter(function (x) { return x.id === bid; })[0] || {};
      return confirmBox('<h3>Delete workspace “' + esc(bq.ten || bid) + '”?</h3>'
        + '<p class="note">The link <code>/a/' + esc(bid) + '</code> will stop working. Reports are not affected.</p>', function () {
        post('_sets', { id: bid, xoa: true })
          .then(function (j) { toast(j.message || 'Deleted.'); S.sig = ''; return load(); })
          .catch(function (err) { toast(err.message, true); });
      }, 'Delete workspace');
    }
    if (t.id === 'nhomMoi') { hopNhom(null); return setTimeout(nhomDoiLoai, 0); }
    var nsua = t.closest('[data-nsua]');
    if (nsua) {
      var gg = (S.data.nhoms || []).filter(function (x) { return x.id === nsua.dataset.nsua; })[0];
      hopNhom(gg); return setTimeout(nhomDoiLoai, 0);
    }
    var nxoa = t.closest('[data-nxoa]');
    if (nxoa) {
      var g2 = (S.data.nhoms || []).filter(function (x) { return x.id === nxoa.dataset.nxoa; })[0] || {};
      return confirmBox('<h3>Delete group “' + esc(g2.ten || nxoa.dataset.nxoa) + '”?</h3>', function () {
        post('_groups', { id: nxoa.dataset.nxoa, xoa: true })
          .then(function (j) { toast(j.message || 'Deleted.'); return load(); })
          .catch(function (err) { toast(err.message, true); });
      }, 'Delete group');
    }
    if (t.closest('[data-addrep]')) return arMo();
    var dv = t.closest('[data-doiver]');
    if (dv) {
      return fetch('_reportsources/diff?id=' + encodeURIComponent((S.cur || '').replace(/-preview$/, '')) + '&v=' + encodeURIComponent(dv.dataset.doiver)).then(function (x) { return x.json().then(function (j) { if (!x.ok) throw new Error(j.error || 'HTTP ' + x.status); return j; }); })
        .then(function (j) { confirmBox('<h3>Changes in ' + esc(j.v) + '</h3>' + (j.first ? '<p class="note">This is the earliest available version.</p>' : '<p class="note">Compared with ' + esc(j.to) + '</p>' + (j.changes.length ? doiGi(j.changes) : '<p>No changes that affect the figures.</p>')), null, '', 'Close'); })
        .catch(function (er) { toast(er.message, true); });
    }
    var tai = t.closest('[data-taiver]');
    if (tai) return taiGoi((S.cur || '').replace(/-preview$/, ''), tai.dataset.taiver);
    var gv = t.closest('[data-ghiver]');
    if (gv) {
      var vGhi = gv.dataset.ghiver, idGhi = (S.cur || '').replace(/-preview$/, '');
      var rGhi = rep(S.cur) || {};
      var itGhi = (((rGhi.versions || {}).items) || []).filter(function (x) { return x.v === vGhi; })[0] || {};
      return confirmBox('<h3>Describe the changes in ' + esc(itGhi.specVersion || vGhi) + '</h3>'
                + '<div class="field"><label>Description</label>'
        + '<input id="vNote2" maxlength="300" value="' + esc(coMoTa(itGhi.note) ? itGhi.note : '') + '" placeholder="e.g. Add net revenue column">'
        + '</div>', function () {
        post('_version_note', { id: idGhi, v: vGhi, note: String(($('#vNote2') || {}).value || '').trim() })
          .then(function (j) { toast(j.message); return load(); })
          .catch(function (err) { toast(err.message, true); });
      }, 'Save');
    }
    var xv = t.closest('[data-xoaver]');
    if (xv) {
      var vXoa = xv.dataset.xoaver, idXoa = (S.cur || '').replace(/-preview$/, '');
      return confirmBox('<h3>Delete version ' + esc(vXoa) + '?</h3>'
        + '<p class="note">This package is deleted permanently. Download the .zip first to keep a copy.</p>', function () {
        post('_version_delete', { id: idXoa, v: vXoa })
          .then(function (j) { toast(j.message); return load(); })
          .catch(function (err) { toast(err.message, true); });
      }, 'Delete version');
    }
    var npk = t.closest('[data-newpkg]');
    if (npk) { var rp = rep(npk.dataset.newpkg) || {}; return arMo({ id: npk.dataset.newpkg, title: rp.title }); }
    if (t.id === 'boPreview') {
      // The route appends the `-preview` suffix itself (server.js:554 calls previewId), so send the BASE code.
      // Sending `pnl-preview` as is makes it look up `pnl-preview-preview` and return 404.
      var pBase = (S.cur || '').replace(/-preview$/, '');
      var pr = rep(S.cur) || {};
      var coCo = pr.bytes ? mb(pr.bytes) : '';
      return confirmBox('<h3>Discard preview ' + esc(pr.title || pBase) + '?</h3>'
        + '<p class="note">The uploaded package and its preview will be deleted. The published report is not affected.</p>', function () {
        post('_preview_discard?id=' + encodeURIComponent(pBase), {})
          .then(function () { toast('Preview discarded.'); closeDrawer(); S.sig = ''; return load(); })
          .catch(function (err) { toast(err.message, true); });
      }, 'Discard preview');
    }
    if (t.id === 'kichHoatPkg' || t.closest('[data-kichhoat]')) {
      var kid = t.id === 'kichHoatPkg' ? (S.cur || '').replace(/-preview$/, '') : t.closest('[data-kichhoat]').dataset.kichhoat;
      return moPublish(kid);
    }
    if (t.id === 'dFull') { S.full = !S.full; return selTab(S.tab); }
    var cpt = t.closest('[data-copytext]');
    if (cpt) {
      // If copying works, say so; if not (old browser, page not on https) show the text to copy — never claim it was copied.
      var chuoi = cpt.dataset.copytext; $$('.more-menu').forEach(function (m) { m.classList.remove('on'); });
      return (navigator.clipboard && navigator.clipboard.writeText ? navigator.clipboard.writeText(chuoi) : Promise.reject()).then(function () { toast('Copied: ' + chuoi); }, function () { window.prompt('Copy:', chuoi); });
    }
    if (t.id === 'suaExt' || t.id === 'suaTen') {
      var rx = rep(S.cur) || {};
      // The source note is only asked for hand-uploaded reports — app-built reports have no such concept.
      return confirmBox('<h3>' + (rx.external ? 'Edit name and note' : 'Rename') + '</h3>'
        + '<p class="note" style="margin-top:0">Existing links remain valid when the name or code changes.</p>'
        + '<div class="grid2">'
        + '<div class="field"><label>Display name</label><input id="exTitle2" value="' + esc(rx.title || '') + '"></div>'
        + '<div class="field"><label>Display code</label><input id="exMa2" value="' + esc(rx.ma || '') + '" placeholder="A001">'
        + '<span class="note">Uppercase letters, digits, hyphens. Leave empty to use the technical key.</span></div></div>'
        // The kind label is NOT a separate field — it is the first letter of the code. Show it right here
        // so it can be edited, instead of making users guess the rule (Khoa asked 07.12.2026).
        + '<div class="field"><label>Kind</label>'
        // Type a new name or pick an existing one — in ONE box (Khoa 07.12.2026). Uses input+datalist
        // rather than select, because a select cannot be typed into, and a separate «create tag» button
        // would make people take two paths for one job.
        + '<input class="btn" style="width:100%" id="exLoai" list="exLoaiDS" maxlength="24" autocomplete="off"'
        + ' placeholder="Select or enter a kind" value="' + esc(tenLoai(rx.tag || '')) + '">'
        + '<datalist id="exLoaiDS">'
        + Object.keys(bangLoai()).map(function (lid) { return '<option value="' + esc(tenLoai(lid)) + '"></option>'; }).join('')
        + '</datalist>'
        + '<span class="note">A new name creates a new kind (admins only). Leave empty to remove.</span></div>'
        + (rx.external
          ? '<div class="field"><label>Source note</label><input id="exNote2" value="' + esc(rx.ghiChu || '') + '">'
            + '<span class="note">Shown as ⓘ next to the name.</span></div>'
          : '')
        // Build memory cap (Khoa 08.12.2026) — admins only; the server sends rx.heap only to them.
        + (rx.heap
          ? '<div class="field"><label>Memory limit (MB)</label>'
            + '<input id="exHeap" type="number" min="256" max="' + (rx.heap.tran || 3072) + '" step="128"'
            + ' value="' + (rx.heap.dat || '') + '" placeholder="package default: ' + (rx.heap.goi || rx.heap.macDinh) + '">'
            + '<span class="note">Currently <b>' + rx.heap.mb + ' MB</b>'
            + (rx.heap.dat ? ' (custom)' : rx.heap.goi ? ' (declared by package)' : ' (app default)')
            + (rx.builtPeakMb ? ', last run peaked at ' + rx.builtPeakMb + ' MB' : '')
            + '. Increase the limit if a run fails with SIGABRT. Maximum: ' + (rx.heap.tran || 3072) + ' MB. Leave empty to use the package default.</span></div>'
          : ''), function () {
        var body = { id: S.cur, title: String(($('#exTitle2') || {}).value || '').trim() };
        if ($('#exMa2')) body.ma = String($('#exMa2').value || '').trim();
        if ($('#exNote2')) body.note = String($('#exNote2').value || '').trim();
        var tagChu = $('#exLoai') ? String($('#exLoai').value || '').trim() : null;
        var rCu = rep(S.cur) || {};
        var heapMoi = $('#exHeap') ? Math.round(Number($('#exHeap').value) || 0) : null;
        post('_rename', body)
          .then(function (j) {
            // The memory cap goes through its own route like the tag: only sent when it really changed.
            if (heapMoi === null || heapMoi === ((rCu.heap || {}).dat || 0)) return j;
            return post('_heap', { id: body.id, mb: heapMoi }).then(function (h) { toast(h.message); return j; });
          })
          .then(function (j) {
            // The tag goes through its own route: it is not part of renaming, and if one fails the other
            // must still save. This box accepts BOTH existing names and new ones.
            if (tagChu === null) return j;
            var bang = bangLoai();
            var khop = Object.keys(bang).filter(function (k) {
              return String(bang[k]).toLowerCase() === tagChu.toLowerCase();
            })[0];
            var dangCo = rCu.tag || '';
            if (!tagChu) return dangCo ? post('_tag', { id: body.id, loai: '' }).then(function () { return j; }) : j;
            if (khop) return khop === dangCo ? j : post('_tag', { id: body.id, loai: khop }).then(function () { return j; });
            // Name does not exist yet → create a new kind, then attach it. For non-admins the _kinds route refuses on its own.
            return post('_kinds', { ten: tagChu }).then(function (k) {
              var b2 = k.loai || {};
              var moi = Object.keys(b2).filter(function (x) {
                return String(b2[x]).toLowerCase() === tagChu.toLowerCase();
              })[0];
              return moi ? post('_tag', { id: body.id, loai: moi }).then(function () { return j; }) : j;
            });
          })
          .then(function (j) { toast(j.message || 'Saved.'); return load(); })
          .catch(function (err) { toast(err.message, true); });
      }, 'Save');
    }
    if (t.id === 'syncBtn') {
      var sb = t; sb.disabled = true; sb.textContent = '⟲ Syncing…'; toast('Syncing from storage…');
      return post('_sync', {})
        .then(function (j) { toast(j.message || 'Synced.'); S.sig = ''; return load(); })
        .catch(function (err) { toast(err.message, true); })
        .then(function () { sb.disabled = false; sb.textContent = '⟲ Sync from storage'; });
    }
    if (t.id === 'upBtn') return uploadPeriod();
    if (t.id === 'runBtn') return moRefresh(S.cur);
  });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') { closeDrawer(); $('#modal').classList.remove('on'); $('#nav').classList.remove('on'); }
    if (e.key === '/' && document.activeElement.tagName !== 'INPUT') { e.preventDefault(); $('#q').focus(); }
    // Enter in «Check a person's access» / «Add a person or group» = press the button next to it.
    if (e.key === 'Enter' && e.target && (e.target.id === 'nhuIn' || e.target.id === 'qIn')) {
      e.preventDefault(); var nut = $(e.target.id === 'nhuIn' ? '#nhuXem' : '#qThem'); if (nut) nut.click();
    }
  });
  $('#q').addEventListener('input', function (e) {
    S.q = e.target.value.trim().toLowerCase();
    if (S.view !== 'catalog') go('catalog');
    renderCatalog();
  });
  // "Add report" dialog: wire it up once, since its frame is already in the page.
  (function () {
    var ar = $('#ar'); if (!ar) return;
    $$('#ar .fp').forEach(function (fp) {
      fp._trong = fp.querySelector('.fp-zone').innerHTML;
      [].forEach.call(fp.querySelectorAll('input[type=file]'), function (inp) {
        inp.addEventListener('change', function () {
          if (!inp.files || !inp.files.length) return;
          if (inp.hasAttribute('webkitdirectory')) return arNhanThuMuc(fp, [].slice.call(inp.files));
          arNhanTep(fp, inp.files[0]);
        });
      });
      ['dragenter', 'dragover'].forEach(function (ev) { fp.addEventListener(ev, function (v) { v.preventDefault(); fp.classList.add('over'); }); });
      ['dragleave', 'drop'].forEach(function (ev) { fp.addEventListener(ev, function (v) { v.preventDefault(); fp.classList.remove('over'); }); });
      fp.addEventListener('drop', function (v) { if (v.dataTransfer.files[0]) arNhanTep(fp, v.dataTransfer.files[0]); });
    });
    ar.addEventListener('click', function (e) {
      if (e.target === ar) return arDong();
      // The "pick the whole package folder" text sits inside <label for=arFile2>: stop the label,
      // otherwise clicking it opens the .zip file picker instead.
      var dir = e.target.closest('.ar-dir');
      if (dir) { e.preventDefault(); e.stopPropagation(); if ($('#arFile3')) $('#arFile3').click(); return; }
      var a = e.target.closest('[data-ar]'); if (!a) return;
      if (a.dataset.ar === 'close') return arDong();
      if (a.dataset.ar === 'back') return arMo();
      if (a.dataset.ar === 'pick') return arChon(a.dataset.kind);
    });
    ar.addEventListener('input', arKiem);
    ar.addEventListener('change', function (e) { if (e.target.id === 'arPeriod') arKiem(); });
    $('#arOk').addEventListener('click', arGui);
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && ar.classList.contains('on')) arDong(); });
  })();
  $('#sort').value = S.sort;
  $('#sort').addEventListener('change', function (e) {
    S.sort = e.target.value;
    try { localStorage.setItem('dixi-sort', S.sort); } catch (x) {}
    renderCatalog(); renderMine();
  });
  document.addEventListener('change', function (e) {
    // Once it is public, the email block means nothing — hide it so people do not
    // type names into a list nobody reads.
    if (e.target && e.target.id === 'nLoai') return nhomDoiLoai();
    if (e.target && e.target.id === 'qChung') { renderQuyen(); return luuQuyen(); }
    var qv = e.target && e.target.closest && e.target.closest('[data-qvai]');
    if (qv) { S.ds[Number(qv.dataset.qvai)].vai = qv.value; return luuQuyen(); }
    var qd = e.target && e.target.closest && e.target.closest('[data-qden]');
    if (qd) { S.ds[Number(qd.dataset.qden)].den = qd.value || ''; S.qDenMo = null; renderQuyen(); return luuQuyen(); }
    if (e.target && e.target.id === 'pplLoc') { S.pplLoc = e.target.value; return vePeople(); }
    if (e.target && e.target.id === 'aclLocChung') { S.aclLocChung = e.target.value; return renderAclPage(); }
    if (e.target && e.target.id === 'aclLocChu') { S.aclLocChu = e.target.value; return renderAclPage(); }
    if (e.target && e.target.id === 'aclPub' && $('#viewerWrap')) {
      $('#viewerWrap').style.display = e.target.checked ? 'none' : '';
      return;
    }
    // After picking a file, show right away what was picked, before pressing Upload.
    if (e.target && e.target.id === 'nhomTheo') {
      S.nhom = e.target.value || '';
      try { localStorage.setItem('dixi-nhom-theo', S.nhom); } catch (x) { /* ignore */ }
      return renderCatalog();
    }
    if (e.target && e.target.id === 'locLoai') {
      S.loai = e.target.value || '';
      try { localStorage.setItem('dixi-loc-loai', S.loai); } catch (x) { /* storage blocked, never mind */ }
      return renderCatalog();
    }
    if (e.target && e.target.id === 'upFile') {
      var f = e.target.files && e.target.files[0];
      // KEEP the File object: when the Manage drawer redraws, the file input is empty while the green box
      // still says «selected» — pressing Upload then said «pick a file first», the opposite of what
      // is on screen (Khoa hit this 05.12.2026). The File object survives redraws.
      S.up = f ? { id: S.cur, phase: 'chon', file: f, fileName: f.name, fileSize: f.size, period: ($('#upPeriod') || {}).value } : null;
      return paintUp();
    }
    if (e.target && e.target.id === 'upPeriod' && S.up && S.up.phase === 'chon') {
      S.up.period = e.target.value;
      return paintUp();
    }
    // Period picker on the row: changing it makes the «Open» button open that period, not the published version.
    if (e.target && e.target.dataset && e.target.dataset.period) {
      var id = e.target.dataset.period;
      var link = document.getElementById('open-' + id);
      if (link) link.href = 'r/' + encodeURIComponent(id) + '?period=' + encodeURIComponent(e.target.value) + ((rep(id) || {}).canManage ? '#dixi-edit' : '');
      var pr = document.getElementById('print-' + id), xlb = document.getElementById('xl-' + id);
      if (pr) pr.href = 'r/' + encodeURIComponent(id) + '?period=' + encodeURIComponent(e.target.value) + '&print=1';
      if (xlb) xlb.dataset.xperiod = e.target.value;
      return;
    }
    if (e.target && e.target.id === 'nEmails') return veDemEmail();
    if (e.target && e.target.id === 'nDuoi') return veKhopQuyTac();
    if (e.target && e.target.dataset && e.target.dataset.luat) {
      var kh = $('#sch' + e.target.dataset.luat);
      if (kh) kh.classList.toggle('on', e.target.checked);
      xetKeep();
    }
  });

  load();
  setInterval(load, 10000);
