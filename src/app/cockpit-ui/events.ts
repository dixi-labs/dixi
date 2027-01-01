/* One listener each for click, change, input and keys: it calls the functions of the files above. Part of the cockpit page: see index.js. */
  function closeMenus(but?: any) {
    $$('.more-menu.on').forEach(function (m) { if (m === but) return; m.classList.remove('on'); var b = m.parentElement.querySelector('[data-more]'); if (b) b.setAttribute('aria-expanded', 'false'); });
  }
  document.addEventListener('focusout', function (e) {
    if (e.target && e.target.hasAttribute && e.target.hasAttribute('data-qden')) {
      setTimeout(function () { if (isUntilOpen() && !(document.activeElement && document.activeElement.hasAttribute('data-qden'))) { S.qDenMo = null; renderQuyen(); } }, 150);
    }
  });
  // Count while typing, not on blur — results show right after pasting.
  document.addEventListener('input', function (e) {
    if (!e.target || !e.target.id) return;
    if (e.target.id === 'nEmails') drawEmailCount();
    if (e.target.id === 'pplQ') { S.pplQ = e.target.value; drawPeople(); }
    if (e.target.id === 'nDuoi') drawRuleMatches();
    if (e.target.id === 'exTitle2') paintLook();
  });
  document.addEventListener('click', function (e) {
    var t = e.target;
    // Phone/tablet: while the side menu is open, a tap outside it only closes the menu — it must not
    // also press the button that happens to sit under the dimmed overlay.
    if ($('#nav').classList.contains('on') && !t!.closest('#nav') && !t!.closest('#burger')) {
      $('#nav').classList.remove('on'); e.preventDefault(); return;
    }
    // The per-row "…" menu and the account menu: opening one closes the other.
    var moreBtn = t!.closest('[data-more]');
    var openedMenu = moreBtn ? $('#mm-' + moreBtn.dataset.more) : null;
    closeMenus(openedMenu || t!.closest('.more-menu.flt'));      // several choices are made in the filter: it stays open
    if (!t!.closest('#meMenu') && t!.id !== 'avatar' && $('#meMenu')) $('#meMenu').classList.remove('on');
    if (moreBtn) { if (openedMenu) moreBtn.setAttribute('aria-expanded', String(openedMenu.classList.toggle('on'))); return; }
    if (t!.id === 'avatar' || t!.closest('#avatar')) { $('#meMenu').classList.toggle('on'); return; }

    var nav = t!.closest('[data-go]');
    if (nav) { if (nav.tagName === 'A') e.preventDefault(); if (nav.closest('#modal')) $('#modal').classList.remove('on'); if (nav.closest('#drawer')) closeDrawer(); if (nav.dataset.lock) S.lock = nav.dataset.lock; return go(nav.dataset.go); }
    var answerBtn = t!.closest('[data-asky]');
    if (answerBtn) {
      var askRow = answerBtn.closest('[data-ask]'), chosen = askRow.querySelector('[data-askrep]'), allow = !!answerBtn.dataset.asky;
      if (allow && chosen && !chosen.value) { chosen.focus(); return toast('Select a report.', true); }
      return post('_access_request/answer', { email: askRow.dataset.ask, id: askRow.dataset.askid, report: chosen ? chosen.value : '', allow: allow })
        .then(function (j: any) { toast(j.message, j.noRows); S.sig = ''; return load().then(function () { if (j.noRows) openDrawer(j.id, 'acl'); }); })
        .catch(function (e: any) { toast(e.message, true); S.sig = ''; load(); });
    }
    if (t!.id === 'askGo') {
      t!.disabled = true;
      return post('_access_request', { note: $('#askNote').value }).then(function (j: any) { toast(j.message); $('#askNote').remove(); S.sig = ''; return load(); })
        .catch(function (e: any) { toast(e.message, true); t!.disabled = false; });
    }
    if (t!.id === 'burger') return $('#nav').classList.toggle('on');
    if (t!.id === 'usageReload') return renderUsage();
    if (t!.id === 'stHide') { try { localStorage.setItem('dixi-start-hidden', '1'); } catch (x) {} return renderStart(); }
    if (t!.id === 'stAi') return openAi();
    var stOpen = t!.closest('[data-stopen]');
    if (stOpen) return openDrawer(stOpen.dataset.stopen, stOpen.dataset.sttab);
    if (t!.id === 'stSamples') {
      t!.disabled = true; t!.textContent = 'Loading…';
      return post('_samples/install', {}).then(function (j: any) { toast(j.message); S.sig = ''; return load(); })
        .catch(function (e: any) { toast(e.message, true); t!.disabled = false; t!.textContent = 'Load samples'; });
    }
    var xl = t!.closest('[data-xlsx]');
    if (xl) {
      xl.disabled = true; var oldText = xl.textContent; xl.textContent = 'Preparing…';
      return fetch('_export/xlsx?id=' + encodeURIComponent(xl.dataset.xlsx) + (xl.dataset.xperiod ? '&period=' + encodeURIComponent(xl.dataset.xperiod) : '')).then(function (r) {
        if (!r.ok) return r.json().then(function (j: any) { throw new Error(j.error || ('HTTP ' + r.status)); });
        var cd = r.headers.get('content-disposition') || '', m = /filename\*=UTF-8''([^;]+)/.exec(cd);
        return r.blob().then(function (b) {
          var a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = m ? decodeURIComponent(m[1]) : 'report.xlsx';
          document.body.appendChild(a); a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
        });
      }).catch(function (e: any) { toast(e.message, true); }).then(function () { xl.disabled = false; xl.textContent = oldText; });
    }
    if (t!.id === 'upSeen') { try { localStorage.setItem('dixi-update-seen', (S.data.env.update || {}).version || ''); } catch (x) {} return licenseWarning(); }
    if (t!.id === 'aiOpen') return openAi();
    if (t!.id === 'netReload') return location.reload();
    if (t!.id === 'filterReset') {
      S.topic = S.nhom = ''; S.sort = 'attention';
      try { ['dixi-topic', 'dixi-nhom-theo', 'dixi-sort'].forEach(function (k) { localStorage.removeItem(k); }); } catch (x) { /* storage blocked */ }
      closeMenus(); $('#filterBtn').focus(); renderCatalog(); return renderMine();
    }
    if (t!.dataset && t!.dataset.aicopy) {
      var src = $('#' + t!.dataset.aicopy); if (!src) return;
      var txt = src.value;
      (navigator.clipboard ? navigator.clipboard.writeText(txt) : Promise.reject()).then(function () { toast('Copied.'); if (t!.textContent !== 'Copied') { var oldLabel = t!.textContent; t!.textContent = 'Copied'; setTimeout(function () { t!.textContent = oldLabel; }, 1500); } },
        function () { window.prompt('Copy this text:', txt); });
      return;
    }
    if (t!.id === 'bkRun') {
      t!.disabled = true; t!.textContent = 'Running…';
      fetch('_backup/run', { method: 'POST' }).then(readJson).then(function (d: any) {
        toast(d.error ? 'Backup failed: ' + d.error : 'Backup saved: ' + d.file, !!d.error); drawBackup();
      }).catch(function (e: any) { toast('Backup failed: ' + e.message, true); drawBackup(); });
      return;
    }
    if (t!.dataset && t!.dataset.checkas) {
      var em = t!.dataset.checkas; go('acl');
      setTimeout(function () { if ($('#nhuIn')) { $('#nhuIn').value = em; if ($('#nhuXem')) $('#nhuXem').click(); } }, 50);
      return;
    }
    var pplRow = t!.closest('[data-pplmo]');
    if (pplRow && !t!.closest('button,a,input,select')) return openPerson(pplRow.dataset.pplmo);
    var revokeBtn = t!.closest('[data-pplthuhoi]');
    if (revokeBtn) {
      var revokeEmail = revokeBtn.dataset.pplthuhoi;
      var pR = (S.people.people || []).filter(function (x: any) { return x.email === revokeEmail; })[0] || {};
      var lg = pR.listGroups || [];
      return confirmBox('<h3>Revoke access for ' + esc(revokeEmail) + '?</h3>'
        + '<p class="note">' + (pR.direct ? 'Removes direct access to ' + pR.direct + ' report' + (pR.direct === 1 ? '' : 's') + '.' : 'This person has no direct access to remove.')
        + ' Access to reports where this person is the only owner is kept until another owner is assigned.</p>'
        + (lg.length ? '<p class="note" style="margin-bottom:4px">Also remove this person from these groups:</p>'
          + lg.map(function (g: any) { return '<label class="check"><input type="checkbox" data-pplnhom="' + esc(g.id) + '" checked> ' + esc(g.ten) + '</label>'; }).join('<br>') : '')
        + (pR.groups && pR.groups.length > lg.length ? '<p class="note">Groups defined by an email domain cannot be changed here. This person keeps that access while the email address is active.</p>' : ''),
        function () {
          var uncheckedGroups = $$('[data-pplnhom]').filter(function (c) { return c.checked; }).map(function (c) { return c.dataset.pplnhom; });
          post('_people_revoke', { email: revokeEmail, groups: uncheckedGroups })
            .then(function (j: any) { toast(j.message); S.pplCt = ''; S.sig = ''; return load(); })
            .then(function () { renderPeople(); if (S.pplMo === revokeEmail) { S.pplMo = null; openPerson(revokeEmail); } })
            .catch(function (err: any) { toast(err.message, true); });
        }, 'Revoke access');
    }
    if (t!.dataset && t!.dataset.umuc) { S.usageMuc = t!.dataset.umuc; return renderUsage(); }
    var usageAct = t!.closest && t!.closest('[data-uact]');
    if (usageAct) return openDrawer(usageAct.dataset.uact, 'act');
    if (t!.dataset && t!.dataset.ud) { S.usageDays = +t!.dataset.ud; return renderUsage(); }
    var ur = t!.closest && t!.closest('[data-ur]');
    if (ur) { var detailRow = document.querySelector('[data-urd="' + ur.dataset.ur + '"]'); if (detailRow) detailRow.hidden = !detailRow.hidden; return; }
    if (t!.id === 'accSave') return saveAccount();
    if (t!.dataset && t!.dataset.bcopy) {
      var url = new URL('a/' + encodeURIComponent(t!.dataset.bcopy), location.href).href;
      var onCopied = function () { toast('Link copied: ' + url); };
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(url).then(onCopied, function () { prompt('Copy this link:', url); });
      else prompt('Copy this link:', url);
      return;
    }
    if (t!.id === 'lichReload') { S.sig = ''; return load(); }
    var schedEdit = t!.closest('[data-lichsua]');
    if (schedEdit) { openDrawer(schedEdit.dataset.lichsua); return setTimeout(function () { selTab('sched'); }, 0); }
    if (t!.id === 'schDateAdd') {
      var vNew = ($('#schDateNew') || {}).value || '';
      if (!/^\d{4}-\d{2}-\d{2}$/.test(vNew)) return toast('Select a date first.', true);
      if (vNew < todayIso()) return toast('This date is in the past.', true);
      var have = $$('#schDateList [data-date]').map(function (x) { return x.dataset.date; });
      if (have.indexOf(vNew) >= 0) return toast('This date is already in the list.', true);
      $('#schDateList').innerHTML = dayChips(have.concat([vNew]));
      $('#schDateNew').value = '';
      return;
    }
    if (t!.closest('[data-schdatedel]')) {
      var chip = t!.closest('[data-date]');
      if (chip) chip.remove();
      if (!$$('#schDateList [data-date]').length) $('#schDateList').innerHTML = dayChips([]);
      return;
    }
    var gt = t!.closest('[data-giothem],[data-giobot]');
    if (gt) {
      var gk = gt.dataset.giothem || gt.dataset.giobot;
      if (gt.dataset.giobot) gt.parentNode.remove();
      var gs = $$('#sch' + gk + 'Times input[data-gio]').map(function (i) { return i.value; });
      if (gt.dataset.giothem) {                                   // suggest a time five hours after the last one
        var lastGroup = gs.length ? gs[gs.length - 1] : '';
        gs.push(lastGroup && Number(lastGroup.slice(0, 2)) < 19 ? ('0' + (Number(lastGroup.slice(0, 2)) + 5)).slice(-2) + lastGroup.slice(2) : '');
      }
      $('#sch' + gk + 'Times').innerHTML = timeInputs(gk, gs);
      syncKeep();
      return;
    }
    if (t!.id === 'schSave' || t!.id === 'schPause') {
      var dows = $$('#schWeekly input[data-dow]').filter(function (i) { return i.checked; })
        .map(function (i) { return Number(i.dataset.dow); });
      // Split on anything that is not a digit, so "1, 15", "1 15" or "1;15" all work.
      var doms = ($('#schDoms') ? $('#schDoms').value : '').split(/[^0-9]+/)
        .map(Number).filter(function (n: any) { return n >= 1 && n <= 31; });
      var toggle = t!.id === 'schPause';
      var body: Dict = {
        id: S.cur,
        daily: { enabled: !toggle && $('#schDailyEn').checked, times: readTimes('Daily') },
        weekly: { enabled: !toggle && $('#schWeeklyEn').checked, times: readTimes('Weekly'), dows: dows },
        monthly: { enabled: !toggle && $('#schMonthlyEn').checked, times: readTimes('Monthly'), doms: doms },
        dates: {
          enabled: !toggle && $('#schDatesEn').checked, times: readTimes('Dates'),
          list: $$('#schDateList [data-date]').map(function (x) { return x.dataset.date; }),
        },
      };
      // Block it here rather than letting the server silently keep the old schedule: a user who leaves it
      // empty thinks it was saved, and the report keeps running on the old schedule without anyone knowing.
      if (body.weekly.enabled && !dows.length) return toast('Weekly is on but no weekday is selected.', true);
      if (body.monthly.enabled && !doms.length) return toast('Monthly is on but no day is entered, e.g. 1, 15.', true);
      if (body.dates.enabled && !body.dates.list.filter(function (x: any) { return x >= todayIso(); }).length) {
        return toast('Specific dates is on but no upcoming date is added.', true);
      }
      var missingFreq = ['daily', 'weekly', 'monthly', 'dates'].filter(function (k) { return body[k].enabled && !body[k].times.length; })[0];
      if (missingFreq) return toast('Set at least one run time for the ' + missingFreq + ' schedule.', true);
      if (!$('#schKeep').hidden) body.keep = ($('#schKeep input:checked') || { value: 'run' }).value;
      return post('_schedule', body).then(function (j: any) {
        toast(j.enabled
          ? 'Schedule saved: ' + describeSchedule(j)
          : 'Schedule paused.');
        return load();
      }).catch(function (err: any) { toast(err.message, true); });
    }
    var segb = t!.closest('#aclSeg button');
    if (segb) {
      $$('#aclSeg button').forEach(function (b) { b.setAttribute('aria-pressed', b === segb ? 'true' : 'false'); });
      $('#aclReports').style.display = segb.dataset.s === 'reports' ? '' : 'none';
      $('#aclGroups').style.display = segb.dataset.s === 'groups' ? '' : 'none';
      return;
    }
    var fix = t!.closest('[data-aclfix]');
    if (fix) return openDrawer(fix.dataset.aclfix, 'acl');
    var upnew = t!.closest('[data-upnew]');
    if (upnew) return openDrawer(upnew.dataset.upnew, 'data');   // open straight at the new-build upload
    var restoreBtn = t!.closest('[data-racve]');
    if (restoreBtn) return restoreAdmin(restoreBtn.dataset.racve);
    var purgeBtn = t!.closest('[data-racxoa]');
    if (purgeBtn) {
      var xr = (S.data.trash || []).filter(function (x: any) { return x.id === purgeBtn.dataset.racxoa; })[0] || {};
      // Deleting for good cannot be undone: type the name to confirm.
      confirmBox('<h3>Permanently delete ' + esc(xr.title || '') + '?</h3>'
        + '<p class="note">This cannot be undone. Enter the report name to confirm.</p>'
        + '<div class="field"><input id="racXacNhan" autocomplete="off" placeholder="' + esc(xr.title || '') + '"></div>', function () {
        if (String(($('#racXacNhan') || {}).value || '').trim() !== String(xr.title || '').trim()) return toast('The name does not match. Nothing was deleted.', true);
        post('_trash', { id: xr.id, action: 'purge' })
          .then(function (j: any) { toast(j.message); S.sig = ''; return load(); })
          .then(function () { renderTrash(); })
          .catch(function (err: any) { toast(err.message, true); });
      }, 'Delete permanently');
      return;
    }
    var delrep = t!.closest('[data-delreport]');
    if (delrep) {
      var rid2 = delrep.dataset.delreport;
      var rr2 = rep(rid2) || {};
      return confirmBox('<h3>Delete ' + esc(rr2.title || rid2) + '?</h3>'
        + '<p class="note">The report is moved to Trash and can be restored for 30 days.</p>', function () {
        post('_external', { id: rid2, remove: true })
          .then(function (j: any) {
            closeDrawer(true); S.sig = '';
            toastUndo('Deleted ' + (rr2.title || rid2) + '.', 'Undo', function () { restoreAdmin(rid2); });
            return load();
          })
          .catch(function (err: any) { toast(err.message, true); });
      }, 'Move to Trash');
    }
    var refr = t!.closest('[data-refresh]');
    if (refr) {
      return openRefresh(refr.dataset.refresh);
    }
    var man = t!.closest('[data-manage]');
    var lookBtn = t!.closest('[data-look]'); if (lookBtn) return openDrawer(lookBtn.dataset.look, 'model');
    if (man) return openDrawer(man.dataset.manage);
    // Click anywhere on a report row (not on its buttons, links or period picker) = open Manage.
    var reportRow = t!.closest('.row[data-row]');
    if (reportRow && !t!.closest('button,a,select,input,label,.more-menu')) return openDrawer(reportRow.dataset.row);
    if (t!.closest('[data-close]') || t!.id === 'scrim') return closeDrawer();
    var tab = t!.closest('.tab');
    if (tab) return selTab(tab.dataset.tab);

    var stopb = t!.closest('[data-stop]');
    if (stopb) {
      var sid = stopb.dataset.stop, sky = stopb.dataset.stopky;
      var srep = rep(sid) || {};
      return confirmBox('<h3>Stop run: ' + esc(srep.title || sid) + ' ' + esc(fmtDM(sky)) + '?</h3>'
        + '<p class="note">The published report and existing periods are not affected.</p>',
        function () {
          post('_stop', { id: sid, ky: sky })
            .then(function (j: any) {
              toast(j.ket === 'bo-hang-doi' ? 'Removed period ' + fmtDM(sky) + ' from the queue.'
                : 'Stopped the run for period ' + fmtDM(sky) + '.');
              return load();
            })
            .catch(function (err: any) { toast(err.message, true); });
        }, 'Stop run');
    }

    var lockBtn = t!.closest('[data-khoaky]');
    if (lockBtn) {
      var sendLock = function (note: any) {
        post('_period_lock', { id: S.cur, period: lockBtn.dataset.khoaky, lock: !!lockBtn.dataset.khoa, note: note })
          .then(function (j: any) { toast(j.message); S.sig = ''; return load(); }).catch(function (err: any) { toast(err.message, true); });
      };
      if (!lockBtn.dataset.khoa) return sendLock('');
      return confirmBox('<h3>Lock period ' + esc(fmtD(lockBtn.dataset.khoaky)) + '?</h3><p class="note">For reported figures that must not change. Refreshes, schedules and cleanup do not affect this version until it is unlocked.</p>'
        + '<div class="field"><label for="khoaGhi">Note (optional)</label><input id="khoaGhi" maxlength="120" placeholder="e.g. month-end close, sent to the board"></div>',
        function () { sendLock($('#khoaGhi').value.trim()); }, 'Lock');
    }
    if (t!.closest('[data-bfdung]')) return post('_backfill', { id: S.cur, stop: true }).then(function (j: any) { toast(j.message); S.sig = ''; return load(); }).catch(function (err: any) { toast(err.message, true); });
    var kpk = t!.closest('[data-khoiphucky]');
    if (kpk) return post('_period_restore', { id: S.cur, name: kpk.dataset.khoiphucky })
      .then(function (j: any) { toast(j.message); S.sig = ''; return load(); }).catch(function (err: any) { toast(err.message, true); });
    var setper = t!.closest('[data-setper]');
    if (setper) {
      return post('_period_activate', { id: S.cur, period: setper.dataset.setper })
        .then(function (j: any) { toast('Period ' + j.active + ' is now published.'); return load(); })
        .catch(function (err: any) { toast(err.message, true); });
    }
    var delper = t!.closest('[data-delper]');
    if (delper) {
      var d0 = delper.dataset.delper;
      return confirmBox('<h3>Delete period ' + esc(d0) + '?</h3><p class="note">To recreate it, refresh the period again.</p>', function () {
        post('_period_delete', { id: S.cur, period: d0 })
          .then(function () { toast('Deleted period ' + d0 + '.'); return load(); })
          .catch(function (err: any) { toast(err.message, true); });
      });
    }
    var actver = t!.closest('[data-actver]');
    if (actver) {
      var v0 = actver.dataset.actver;
      var idv = S.cur;
      return fetch('_version_plan?id=' + encodeURIComponent(idv) + '&v=' + encodeURIComponent(v0)).then(function (x) { return x.ok ? x.json() : {}; }).catch(function () { return {}; }).then(function (j: any) {
        confirmBox('<h3>Use package ' + esc(v0) + '?</h3><p class="note">The package is used from the next refresh. The published report does not change until then'
          + (j.rls && j.rls.off ? ', but its rows become visible to everyone immediately' : '') + '.</p>' + (j.used === 'unknown' ? '<div class="callout">Dixi has no record that this version was published. Check its numbers before you use it.</div>' : '') + rlsWarning(j), function () {
          post('_version_activate', { id: idv, v: v0, rlsOk: !!j.rls, unknownOk: j.used === 'unknown' })
            .then(function (k: any) { toast('Now using ' + k.active + '. ' + (k.hint || '')); if (window.DIXI_RLS) window.DIXI_RLS.reset(idv); return load(); })
            .catch(function (err: any) { toast(err.message, true); });
        });
        if (j.rls) { $('#mYes').disabled = true; if ($('#pbRls')) $('#pbRls').onchange = function () { $('#mYes').disabled = !this.checked; }; }
      });
    }
    var draftver = t!.closest('[data-draftver]');
    if (draftver) {
      var draftV = draftver.dataset.draftver, did = S.cur, waiting = !!rep(did + '-preview');
      return confirmBox('<h3>Open ' + esc(draftV) + ' as a draft?</h3><p class="note">This version was never published. Dixi builds its preview; readers see it only after you click Publish.</p>' + (waiting ? '<div class="callout">It replaces the draft that is waiting now.</div>' : ''), function () {
        post('_version_draft', { id: did, v: draftV }).then(function (k: any) { toast(k.message); S.sig = ''; return load(); }).catch(function (err: any) { toast(err.message, true); });
      }, 'Open as draft');
    }
    var qbo = t!.closest('[data-qbo]');
    if (qbo) { S.ds.splice(Number(qbo.dataset.qbo), 1); S.qDenMo = null; renderQuyen(); return saveGrants(); }
    var untilOpen = t!.closest('[data-qdenmo]');
    if (untilOpen) { S.qDenMo = Number(untilOpen.dataset.qdenmo); return renderQuyen(); }
    if (t!.id === 'chuDoi') {
      // Change owner = add (or pick) the new person with the «Report owner» role.
      if ($('#qVai')) $('#qVai').value = 'chu';
      if ($('#qIn')) { $('#qIn').placeholder = 'Email of the new owner'; $('#qIn').focus(); }
      return;
    }
    if (t!.id === 'qThem') {
      var inp = $('#qIn'); var val = (inp.value || '').trim();
      grantsError('');
      if (!val) return grantsError('Enter an email or a group name.');
      var role = $('#qVai').value;
      // Match on the group CODE first, then the display name — two groups with the same name
      // can still be told apart by code, but not by name.
      var g = (S.data.nhoms || []).filter(function (x: any) { return x.id === val.toLowerCase(); })[0]
        || (S.data.nhoms || []).filter(function (x: any) { return x.ten.toLowerCase() === val.toLowerCase(); })[0];
      var duplicate = g ? null : (S.data.nhoms || []).filter(function (x: any) { return x.ten.toLowerCase() === val.toLowerCase(); });
      if (duplicate && duplicate.length > 1) return grantsError(duplicate.length + ' groups have this name. Enter the group code instead.');
      var entry = g ? { kieu: 'nhom', id: g.id, vai: role, den: '' } : { kieu: 'nguoi', id: val.toLowerCase(), vai: role, den: '' };
      if (!g) {
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(entry.id)) return grantsError('Enter an email or a group name.');
        if (!new RegExp(window.DIXI_CFG.emailOk).test(entry.id)) return grantsError('Only email addresses at ' + window.DIXI_CFG.domains + ' are accepted.');
        if (!knownPerson(entry.id)) grantsError('This person has never signed in. Verify the email address.');
      }
      var existing = S.ds.filter(function (x: any) { return x.kieu === entry.kieu && x.id === entry.id; })[0];
      if (existing) existing.vai = role; else S.ds.push(entry);
      inp.value = ''; renderQuyen(); return saveGrants();
    }
    var viewGroup = t!.closest('[data-nxem]');
    if (viewGroup) {
      var gx = (S.data.nhoms || []).filter(function (x: any) { return x.id === viewGroup.dataset.nxem; })[0] || {};
      var ems = gx.emails || [];
      return confirmBox('<h3>Members of group “' + esc(gx.ten || '') + '”</h3>'
        + (ems.length
          ? '<div class="chips">' + ems.map(function (e: any) {
            var n = knownPerson(e);
            return '<span class="chip' + (n ? '' : ' cho') + '" title="' + esc(e) + '">' + esc(n && n.ten ? n.ten : e.split('@')[0])
              + (n ? '' : ' <i>never signed in</i>') + '</span>';
          }).join('') + '</div>'
          : '<p class="note">This group has no members.</p>'), null, '', 'Close');
    }
    var useGroup = t!.closest('[data-ndung]');
    if (useGroup) {
      var gid2 = useGroup.dataset.ndung;
      var gy = (S.data.nhoms || []).filter(function (x: any) { return x.id === gid2; })[0] || {};
      var rows = (S.data.reports || []).map(function (r: any) {
        var c = (r.quyen || []).filter(function (x: any) { return x.kieu === 'nhom' && x.id === gid2; })[0];
        return c ? '<tr><td>' + esc(r.title) + '</td><td><b>' + esc(S.data.env.vaiTen[c.vai] || c.vai) + '</b></td>'
          + '<td class="note">' + (c.den ? 'until ' + esc(fmtD(c.den)) : 'No expiry') + '</td></tr>' : '';
      }).filter(Boolean).join('');
      return confirmBox('<h3>Reports accessible to group “' + esc(gy.ten || gid2) + '”</h3>'
        + (rows ? '<table class="t"><thead><tr><th>Report</th><th>Role</th><th>Expiry</th></tr></thead><tbody>' + rows + '</tbody></table>'
          : '<p class="note">No access to any report you manage.</p>'), null, '', 'Close');
    }
    var adx = t!.closest('[data-adxoa]');
    if (adx) {
      var removeEmail = adx.dataset.adxoa;
      return confirmBox('<h3>Remove admin rights from ' + esc(removeEmail) + '?</h3>'
        + '<p class="note">Access granted on individual reports is kept.</p>', function () {
        post('_admins', { email: removeEmail, xoa: true })
          .then(function (j: any) { toast(j.message); return load(); })
          .catch(function (err: any) { toast(err.message, true); });
      }, 'Remove admin');
    }
    if (t!.id === 'admThem') {
      var newAdmin = ($('#admIn').value || '').trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(newAdmin)) return toast('Enter an email address.', true);
      return confirmBox('<h3>Make ' + esc(newAdmin) + ' an admin?</h3>'
        + '<p class="note">Admins can manage every report, its access, and other admins.</p>', function () {
        post('_admins', { email: newAdmin })
          .then(function (j: any) { toast(j.message); $('#admIn').value = ''; return load(); })
          .catch(function (err: any) { toast(err.message, true); });
      }, 'Make admin');
    }
    if (t!.id === 'nhuXem') {
      var asEmail = ($('#nhuIn').value || '').trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(asEmail)) return toast('Enter an email address.', true);
      $('#nhuRa').innerHTML = '<p class="note">Loading…</p>';
      return fetch('_nhu?email=' + encodeURIComponent(asEmail))
        .then(okJson)
        .then(renderViewAs)
        .catch(function (err: any) { $('#nhuRa').innerHTML = ''; toast(err.message, true); });
    }
    if (t!.id === 'boMoi') return setDialog(null);
    var editSet = t!.closest('[data-bsua]');
    if (editSet) return setDialog((S.data.bos || []).filter(function (x: any) { return x.id === editSet.dataset.bsua; })[0]);
    if (t!.id === 'toiLamChu' || t!.id === 'chuToi' || t!.id === 'chuDat') {
      var ownerEmail = t!.id === 'chuDat'
        ? String(($('#chuIn') && $('#chuIn').value) || '').trim()
        : String((S.data && S.data.me && S.data.me.email) || '');
      if (!ownerEmail) { toast('Enter the owner’s email.', true); return; }
      return post('_owner', { id: S.cur, email: ownerEmail })
        .then(function (j: any) { toast(j.message || 'Report owner set.'); S.sig = ''; return load(); })
        .catch(function (err: any) { toast(err.message, true); });
    }
    var topicEdit = t!.closest('[data-topicren],[data-topicdel]');
    if (topicEdit) {
      var topicName = topicEdit.dataset.topicren || topicEdit.dataset.topicdel, sendTopic = function (to: string) {
        post('_topics', { from: topicName, to: to }).then(function (j: any) { toast(j.message || 'Saved.'); S.sig = ''; return load(); }).catch(function (err: any) { toast(err.message, true); });
      };
      if (topicEdit.dataset.topicdel) return confirmBox('<h3>Remove topic “<span translate="no">' + esc(topicName) + '</span>”?</h3><p class="note">Its reports and apps stay, without a topic. Codes and links do not change.</p>', function () { sendTopic(''); }, 'Remove topic');
      return confirmBox('<h3>Rename topic “<span translate="no">' + esc(topicName) + '</span>”</h3><div class="field"><label for="topicTo">Topic name</label><input id="topicTo" maxlength="40" value="' + esc(topicName) + '">'
        + '<span class="note">The name of another topic joins the two.</span></div>', function () {
        var to = String(($('#topicTo') || {}).value || '').trim();
        if (!to) return toast('Topic name cannot be empty.', true);
        if (to !== topicName) sendTopic(to);
      }, 'Save');
    }
    var groupBy = t!.closest('[data-nhom]');
    if (groupBy) {
      var groupMode = S.groupedBy || 'type';
      var ds = foldedGroups(groupMode), k = groupBy.dataset.nhom, i = ds.indexOf(k);
      if (i >= 0) ds.splice(i, 1); else ds.push(k);
      setFolded(groupMode, ds);
      return renderCatalog();
    }
    var bmenu = t!.closest('[data-bmenu]');
    if (bmenu) {
      var openBox = document.querySelector('[data-bmore="' + String(bmenu.dataset.bmenu).replace(/"/g, '') + '"]');
      if (openBox) {
        var isHidden = openBox.hasAttribute('hidden');
        if (isHidden) openBox.removeAttribute('hidden'); else openBox.setAttribute('hidden', '');
        bmenu.setAttribute('aria-expanded', isHidden ? 'true' : 'false');
      }
      return;
    }
    var deleteSet = t!.closest('[data-bxoa]');
    if (deleteSet) {
      var bid = deleteSet.dataset.bxoa;
      var bq = (S.data.bos || []).filter(function (x: any) { return x.id === bid; })[0] || {};
      return confirmBox('<h3>Delete workspace “' + esc(bq.ten || bid) + '”?</h3>'
        + '<p class="note">The link <code>/a/' + esc(bid) + '</code> will stop working. Reports are not affected.</p>', function () {
        post('_sets', { id: bid, xoa: true })
          .then(function (j: any) { toast(j.message || 'Deleted.'); S.sig = ''; return load(); })
          .catch(function (err: any) { toast(err.message, true); });
      }, 'Delete workspace');
    }
    if (t!.id === 'nhomMoi') { groupDialog(null); return setTimeout(onGroupKind, 0); }
    var editGroup = t!.closest('[data-nsua]');
    if (editGroup) {
      var gg = (S.data.nhoms || []).filter(function (x: any) { return x.id === editGroup.dataset.nsua; })[0];
      groupDialog(gg); return setTimeout(onGroupKind, 0);
    }
    var deleteGroup = t!.closest('[data-nxoa]');
    if (deleteGroup) {
      var g2 = (S.data.nhoms || []).filter(function (x: any) { return x.id === deleteGroup.dataset.nxoa; })[0] || {};
      return confirmBox('<h3>Delete group “' + esc(g2.ten || deleteGroup.dataset.nxoa) + '”?</h3>', function () {
        post('_groups', { id: deleteGroup.dataset.nxoa, xoa: true })
          .then(function (j: any) { toast(j.message || 'Deleted.'); return load(); })
          .catch(function (err: any) { toast(err.message, true); });
      }, 'Delete group');
    }
    var addBtn = t!.closest('[data-addrep]'); if (addBtn) return addBtn.dataset.addrep === 'app' ? arOpenApp() : arOpen();
    var dv = t!.closest('[data-doiver]');
    if (dv) {
      return fetch('_reportsources/diff?id=' + encodeURIComponent((S.cur || '').replace(/-preview$/, '')) + '&v=' + encodeURIComponent(dv.dataset.doiver)).then(function (x) { return x.json().then(function (j: any) { if (!x.ok) throw new Error(j.error || 'HTTP ' + x.status); return j; }); })
        .then(function (j: any) { confirmBox('<h3>Changes in ' + esc(j.v) + '</h3>' + (j.first ? '<p class="note">This is the earliest available version.</p>' : '<p class="note">Compared with ' + esc(j.to) + '</p>' + (j.changes.length ? changeGroups(j.changes) : '<p>Nothing changed.</p>'))
          + (j.review ? '<h4>When it was published</h4><p class="note">Sent by <span translate="no">' + esc(j.review.sent) + '</span>' + (j.review.approved ? ' · approved by <span translate="no">' + esc(j.review.approved) + '</span>' : '') + ' · published by <span translate="no">' + esc(j.review.by) + '</span> · ' + esc(whenText(j.review.at)) + '</p>' + numbersHtml(j.review.numbers) : ''), null, '', 'Close'); $('#mBox').className = 'box wide'; })
        .catch(function (er: any) { toast(er.message, true); });
    }
    var download = t!.closest('[data-taiver]');
    if (download) return downloadPackage((S.cur || '').replace(/-preview$/, ''), download.dataset.taiver);
    var gv = t!.closest('[data-ghiver]');
    if (gv) {
      var editVersion = gv.dataset.ghiver, editId = (S.cur || '').replace(/-preview$/, '');
      var editReport = rep(S.cur) || {};
      var editItem = (((editReport.versions || {}).items) || []).filter(function (x: any) { return x.v === editVersion; })[0] || {};
      return confirmBox('<h3>Describe the changes in ' + esc(editItem.specVersion || editVersion) + '</h3>'
                + '<div class="field"><label>Description</label>'
        + '<input id="vNote2" maxlength="300" value="' + esc(withNote(editItem.note) ? editItem.note : '') + '" placeholder="e.g. Add net revenue column">'
        + '</div>', function () {
        post('_version_note', { id: editId, v: editVersion, note: String(($('#vNote2') || {}).value || '').trim() })
          .then(function (j: any) { toast(j.message); return load(); })
          .catch(function (err: any) { toast(err.message, true); });
      }, 'Save');
    }
    var xv = t!.closest('[data-xoaver]');
    if (xv) {
      var deleteVersionOf = xv.dataset.xoaver, deleteId = (S.cur || '').replace(/-preview$/, '');
      return confirmBox('<h3>Delete version ' + esc(deleteVersionOf) + '?</h3>'
        + '<p class="note">This package is deleted permanently. Download the .zip first to keep a copy.</p>', function () {
        post('_version_delete', { id: deleteId, v: deleteVersionOf })
          .then(function (j: any) { toast(j.message); return load(); })
          .catch(function (err: any) { toast(err.message, true); });
      }, 'Delete version');
    }
    var mv = t!.closest('[data-move]'); if (mv) return openMove(mv.dataset.move);
    var npk = t!.closest('[data-newpkg]');
    if (npk) { var rp = rep(npk.dataset.newpkg) || {}; return arOpen({ id: npk.dataset.newpkg, title: rp.title }); }
    if (t!.id === 'boPreview') {
      // The route appends the `-preview` suffix itself (server.js:554 calls previewId), so send the BASE code.
      // Sending `pnl-preview` as is makes it look up `pnl-preview-preview` and return 404.
      var pBase = (S.cur || '').replace(/-preview$/, '');
      var pr = rep(S.cur) || {};
      return confirmBox('<h3>Discard preview ' + esc(pr.title || pBase) + '?</h3>'
        + '<p class="note">The uploaded package and its preview will be deleted. The published report is not affected.</p>', function () {
        post('_preview_discard?id=' + encodeURIComponent(pBase), {})
          .then(function () { toast('Preview discarded.'); closeDrawer(); S.sig = ''; return load(); })
          .catch(function (err: any) { toast(err.message, true); });
      }, 'Discard preview');
    }
    var approve = t!.closest('[data-rvok]'); if (approve) return approveDraft(approve.dataset.rvok);
    var askChanges = t!.closest('[data-rvask]'); if (askChanges) return askForChanges(askChanges.dataset.rvask);
    var failedDraft = t!.closest('[data-drafterr]');
    if (failedDraft) return openDrawer(failedDraft.dataset.drafterr, 'data');
    if (t!.id === 'aiDraft') return openAi('', (S.cur || '').replace(/-preview$/, ''));
    if (t!.id === 'kichHoatPkg' || t!.closest('[data-kichhoat]')) {
      var kid = t!.id === 'kichHoatPkg' ? (S.cur || '').replace(/-preview$/, '') : t!.closest('[data-kichhoat]').dataset.kichhoat;
      return openPublish(kid);
    }
    if (t!.id === 'dFull') { S.full = !S.full; return selTab(S.tab); }
    var cpt = t!.closest('[data-copytext]');
    if (cpt) {
      // If copying works, say so; if not (old browser, page not on https) show the text to copy — never claim it was copied.
      var copied = cpt.dataset.copytext; $$('.more-menu').forEach(function (m) { m.classList.remove('on'); });
      return (navigator.clipboard && navigator.clipboard.writeText ? navigator.clipboard.writeText(copied) : Promise.reject()).then(function () { toast('Copied: ' + copied); }, function () { window.prompt('Copy:', copied); });
    }
    if (t!.id === 'suaExt' || t!.id === 'suaTen') {
      var rx = rep(S.cur) || {};
      // The source note is only asked for hand-uploaded reports — app-built reports have no such concept.
      confirmBox('<h3>' + (rx.external ? 'Edit name and note' : 'Rename') + '</h3>'
        + '<p class="note" style="margin-top:0">Existing links remain valid when the name or code changes.</p>'
        + '<div class="grid2">'
        + '<div class="field"><label>Display name</label><input id="exTitle2" value="' + esc(rx.title || '') + '"></div>'
        + '<div class="field"><label>Display code</label><input id="exMa2" value="' + esc(rx.ma || '') + '" placeholder="A001">'
        + '<span class="note">Uppercase letters, digits, hyphens. Leave empty to use the technical key.</span></div></div>'
        // A topic is typed or picked in ONE box: a list to choose from only would need a second way to add one.
        + '<div class="grid2"><div class="field"><label for="exType">Type</label><select class="btn" id="exType" style="width:100%"' + (S.data.me.isAdmin ? '' : ' disabled') + '>'
        + '<option value="report"' + (isApp(rx) ? '' : ' selected') + '>Report</option><option value="app"' + (isApp(rx) ? ' selected' : '') + '>App</option></select>'
        + '<span class="note">' + (S.data.me.isAdmin ? 'People read a report and use an app. An uploaded app has no data age.' : 'Only an admin can change the type.') + '</span></div>'
        + '<div class="field"><label for="exTopic">Topic</label><input id="exTopic" list="exTopics" maxlength="40" autocomplete="off" placeholder="Select or enter a topic" value="' + esc(rx.topic || '') + '">'
        + '<datalist id="exTopics">' + topicsOf(S.data.reports || []).map(function (x) { return '<option value="' + esc(x.name) + '"></option>'; }).join('') + '</datalist>'
        + '<span class="note">For example Sales or Finance. Leave empty for none.</span></div></div>'
        + lookPicker(rx) + netField(rx)
        + (rx.external
          ? '<div class="field"><label>Source note</label><input id="exNote2" value="' + esc(rx.ghiChu || '') + '">'
            + '<span class="note">Shown as ⓘ next to the name.</span></div>'
          : '')
        // Build memory cap (08.12.2026) — admins only; the server sends rx.heap only to them.
        + (rx.heap
          ? '<div class="field"><label>Memory limit (MB)</label>'
            + '<input id="exHeap" type="number" min="256" max="' + (rx.heap.tran || 3072) + '" step="128"'
            + ' value="' + (rx.heap.dat || '') + '" placeholder="package default: ' + (rx.heap.goi || rx.heap.macDinh) + '">'
            + '<span class="note">Currently <b>' + rx.heap.mb + ' MB</b>'
            + (rx.heap.dat ? ' (custom)' : rx.heap.goi ? ' (declared by package)' : ' (app default)')
            + (rx.builtPeakMb ? ', last run peaked at ' + rx.builtPeakMb + ' MB' : '')
            + '. Increase the limit if a run fails with SIGABRT. Maximum: ' + (rx.heap.tran || 3072) + ' MB. Leave empty to use the package default.</span></div>'
          : ''), function () {
        var body: Dict = { id: S.cur, title: String(($('#exTitle2') || {}).value || '').trim() };
        if ($('#exMa2')) body.ma = String($('#exMa2').value || '').trim();
        if ($('#exNote2')) body.note = String($('#exNote2').value || '').trim();
        var look = chosenLook(), hosts = String($('#exHosts').value || '').trim();
        var topic = $('#exTopic') ? String($('#exTopic').value || '').trim() : null, type = $('#exType') ? $('#exType').value : '';
        var oldReport = rep(S.cur) || {};
        var newHeap = $('#exHeap') ? Math.round(Number($('#exHeap').value) || 0) : null;
        // Renaming is for the owner, the topic for every editor: nothing renamed, nothing asked.
        var renamed = body.title !== (oldReport.title || '') || (body.ma !== undefined && body.ma !== (oldReport.ma || '')) || (body.note !== undefined && body.note !== (oldReport.ghiChu || ''));
        (renamed ? post('_rename', body) : Promise.resolve({ message: 'Saved.' }))
          .then(function (j: any) {
            // The memory cap goes through its own route like the type and topic: only sent when it really changed.
            if (newHeap === null || newHeap === ((oldReport.heap || {}).dat || 0)) return j;
            return post('_heap', { id: body.id, mb: newHeap }).then(function (h: any) { toast(h.message); return j; });
          })
          .then(function (j: any) {
            // Type and topic go through their own route: they are not part of renaming, and if one fails the other must still save.
            var next: Dict = { id: body.id };
            if (topic !== null && topic !== (oldReport.topic || '')) next.topic = topic;
            if (type && type !== (oldReport.type || 'report')) next.type = type;
            if (type === 'app' && (look.icon !== (oldReport.icon || '') || look.color !== oldReport.color)) { next.icon = look.icon; next.color = look.color; }
            if (type === 'app' && S.data.me.isAdmin && hosts !== (oldReport.hosts || []).join(', ')) next.hosts = hosts;
            return Object.keys(next).length > 1 ? post('_item', next).then(function () { if (next.type === 'app') tellBlocked(body.id); return j; }) : j;
          })
          .then(function (j: any) { toast(j.message || 'Saved.'); return load(); })
          .catch(function (err: any) { toast(err.message, true); });
      }, 'Save');
      if (isApp(rx)) askBlocked(rx.id).then(function (list: any[]) { if (list.length && $('#exBlocked')) $('#exBlocked').innerHTML = 'Blocked now: <b translate="no">' + esc(list.join(', ')) + '</b>'; });
      return paintLook();
    }
    if (t!.id === 'syncBtn') {
      var sb = t; sb!.disabled = true; sb!.textContent = '⟲ Syncing…'; toast('Syncing from storage…');
      return post('_sync', {})
        .then(function (j: any) { toast(j.message || 'Synced.'); S.sig = ''; return load(); })
        .catch(function (err: any) { toast(err.message, true); })
        .then(function () { sb!.disabled = false; sb!.textContent = '⟲ Sync from storage'; });
    }
    if (t!.id === 'upBtn') return uploadPeriod();
    if (t!.id === 'runBtn') return openRefresh(S.cur);
    if (t!.id === 'buildAgain') { (t as HTMLButtonElement).disabled = true; return post('_rebuild?id=' + encodeURIComponent(S.cur), {}).then(function () { toast('Building the page…'); return load(); }).catch(function (e: any) { toast(e.message, true); return load(); }); }
  });
  document.addEventListener('keydown', function (e) {
    // Escape closes one layer: an open list inside the panel handles it first (preventDefault), then the dialog, then the panel.
    if (e.key === 'Escape' && !e.defaultPrevented) {
      var openMenu = $('.more-menu.on');
      if ($('#modal').classList.contains('on')) $('#modal').classList.remove('on');
      else if (openMenu) { closeMenus(); openMenu.parentElement.querySelector('[data-more]').focus(); }
      else { closeDrawer(); $('#nav').classList.remove('on'); }
    }
    if (e.key === '/' && !e.ctrlKey && !e.metaKey && !/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement!.tagName)) { e.preventDefault(); $('#q').focus(); }
    // Enter in «Check a person's access» / «Add a person or group» = press the button next to it.
    if (e.key === 'Enter' && e.target && (e.target.id === 'nhuIn' || e.target.id === 'qIn')) {
      e.preventDefault(); var button = $(e.target.id === 'nhuIn' ? '#nhuXem' : '#qThem'); if (button) button.click();
    }
  });
  $('#q').addEventListener('input', function (e: any) {
    S.q = e.target.value.trim().toLowerCase();
    if (!isLibrary(S.view)) go('catalog');
    renderCatalog();
  });
  // "Add report" dialog: wire it up once, since its frame is already in the page.
  (function () {
    var ar = $('#ar'); if (!ar) return;
    $$('#ar .fp').forEach(function (fp) {
      fp._emptyHtml = fp.querySelector('.fp-zone').innerHTML;
      [].forEach.call(fp.querySelectorAll('input[type=file]'), function (inp: any) {
        inp.addEventListener('change', function () {
          if (!inp.files || !inp.files.length) return;
          if (inp.hasAttribute('webkitdirectory')) return arTakeFolder(fp, [].slice.call(inp.files));
          arTakeFile(fp, inp.files[0]);
        });
      });
      ['dragenter', 'dragover'].forEach(function (ev) { fp.addEventListener(ev, function (v: any) { v.preventDefault(); fp.classList.add('over'); }); });
      ['dragleave', 'drop'].forEach(function (ev) { fp.addEventListener(ev, function (v: any) { v.preventDefault(); fp.classList.remove('over'); }); });
      fp.addEventListener('drop', function (v: any) { if (v.dataTransfer.files[0]) arTakeFile(fp, v.dataTransfer.files[0]); });
    });
    ar.addEventListener('click', function (e: any) {
      if (e.target === ar) return arClose();
      // The "pick the whole package folder" text sits inside <label for=arFile2>: stop the label,
      // otherwise clicking it opens the .zip file picker instead.
      var dir = e.target.closest('.ar-dir');
      if (dir) { e.preventDefault(); e.stopPropagation(); if ($('#arFile3')) $('#arFile3').click(); return; }
      var a = e.target.closest('[data-ar],[data-bg]'); if (!a) return;
      if (a.dataset.ar === 'close') return arClose();
      if (a.dataset.ar === 'back') return arOpen();
      if (a.dataset.ar === 'pick') return arPick(a.dataset.kind);
      if (a.dataset.ar === 'move') { arClose(); return openMove(''); }
      if (a.dataset.ar === 'bought') return arBought();
      if (a.dataset.bg) return boughtClick(a);
    });
    ar.addEventListener('input', arCheck);
    ar.addEventListener('change', function (e: any) { if (e.target.id === 'arPeriod') arCheck(); });
    $('#arOk').addEventListener('click', arSend);
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && ar.classList.contains('on')) arClose(); });
  })();
  $('#sort').value = S.sort;
  $('#sort').addEventListener('change', function (e: any) {
    S.sort = e.target.value;
    try { localStorage.setItem('dixi-sort', S.sort); } catch (x) {}
    renderCatalog(); renderMine();
  });
  document.addEventListener('change', function (e) {
    // Once it is public, the email block means nothing — hide it so people do not
    // type names into a list nobody reads.
    if (e.target && e.target.id === 'nLoai') return onGroupKind();
    if (e.target && e.target.id === 'qChung') { renderQuyen(); return saveGrants(); }
    var qv = e.target && e.target.closest && e.target.closest('[data-qvai]');
    if (qv) { S.ds[Number(qv.dataset.qvai)].vai = qv.value; return saveGrants(); }
    var untilInput = e.target && e.target.closest && e.target.closest('[data-qden]');
    if (untilInput) { S.ds[Number(untilInput.dataset.qden)].den = untilInput.value || ''; S.qDenMo = null; renderQuyen(); return saveGrants(); }
    if (e.target && e.target.id === 'pplLoc') { S.pplLoc = e.target.value; return drawPeople(); }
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
    if (e.target && (e.target.id === 'exType' || e.target.closest('#exLook'))) return paintLook();
    if (e.target && e.target.id === 'topicSel') {
      S.topic = e.target.value || '';
      try { localStorage.setItem('dixi-topic', S.topic); } catch (x) { /* storage blocked, never mind */ }
      return renderCatalog();
    }
    if (e.target && e.target.id === 'upFile') {
      var f = e.target.files && e.target.files[0];
      // KEEP the File object: when the Manage drawer redraws, the file input is empty while the green box
      // still says «selected» — pressing Upload then said «pick a file first», the opposite of what
      // is on screen (it happened on 05.12.2026). The File object survives redraws.
      S.up = f ? { id: S.cur, phase: 'chon', file: f, fileName: f.name, fileSize: f.size, period: ($('#upPeriod') || {}).value, time: ($('#upTime') || {}).value } : null;
      return paintUp();
    }
    if (e.target && e.target.id === 'upTime' && S.up && S.up.phase === 'chon') { S.up.time = e.target.value; return; }
    if (e.target && e.target.id === 'snapOn') {
      return post('_snapshot', { id: S.cur, on: e.target.checked }).then(function (j: any) { toast(j.message); S.sig = ''; return load(); })
        .catch(function (err: any) { e.target!.checked = !e.target!.checked; toast(err.message, true); });
    }
    if (e.target && e.target.id === 'upPeriod' && S.up && S.up.phase === 'chon') {
      S.up.period = e.target.value;
      return paintUp();
    }
    // Period picker on the row: changing it makes the «Open» button open that period, not the published version.
    if (e.target && e.target.dataset && e.target.dataset.period) {
      var id = e.target.dataset.period, chosen = e.target.value;
      $$('#open-' + CSS.escape(id) + ', [data-name="' + CSS.escape(id) + '"]').forEach(function (link) { link.href = 'r/' + encodeURIComponent(id) + '?period=' + encodeURIComponent(chosen) + ((rep(id) || {}).canManage ? '#dixi-edit' : ''); });
      var pr = document.getElementById('print-' + id), xlb = document.getElementById('xl-' + id);
      if (pr) pr.href = 'r/' + encodeURIComponent(id) + '?period=' + encodeURIComponent(e.target.value) + '&print=1';
      if (xlb) xlb.dataset.xperiod = e.target.value;
      return;
    }
    if (e.target && e.target.id === 'nEmails') return drawEmailCount();
    if (e.target && e.target.id === 'nDuoi') return drawRuleMatches();
    if (e.target && e.target.dataset && e.target.dataset.luat) {
      var schedBox = $('#sch' + e.target.dataset.luat);
      if (schedBox) schedBox.classList.toggle('on', e.target.checked);
      syncKeep();
    }
  });

  load();
  setInterval(load, 10000);
