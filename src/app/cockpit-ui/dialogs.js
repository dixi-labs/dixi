/* Dialogs: Build with AI, confirm, Refresh, Publish. Part of the cockpit page: see index.js. */
  function coMoTa(s) {
    var t = String(s || '').trim();
    return !!t && NHAN_DUONG.indexOf(t.toLowerCase()) < 0;
  }

  // ── «Build with AI»: connect Claude, ChatGPT, Gemini or another AI to this Dixi — or copy a brief into any chat and
  // paste the answer back. The dialog lives in ai.client.js; the server side in claude-kit.js (plugin) and ai-chat.js.
  function moAI(layout) {
    confirmBox('<h3>Build with AI</h3><div id="aiHop"></div>', null, '', 'Close');
    $('#mBox').className = 'box wide';
    window.DIXI_AI.open($('#aiHop'), { reports: S.data.reports || [], isAdmin: !!S.data.me.isAdmin, layout: typeof layout === 'string' ? layout : '',
      account: moKetNoi });
  }
  /** Connecting an AI is done once, so it lives in Account → AI access, not in the dialog people open for every report. */
  function moKetNoi() {
    $('#modal').classList.remove('on'); S.mcpSetup = S.mcpCuon = true; go('account');
  }
  function confirmBox(html, onOk, nhanOk, nhanNo, onNo) {
    $('#mBox').className = 'box';   // drop the previous dialog's own class so it does not leak into this one
    $('#mBox').innerHTML = html + '<div class="actions" style="margin-top:16px;justify-content:flex-end"><button class="btn" id="mNo">' + (nhanNo || 'Cancel') + '</button>' + (nhanOk === '' ? '' : '<button class="btn primary" id="mYes">' + (nhanOk || 'OK') + '</button>') + '</div>';
    // The screen-reader label comes from the dialog's own heading.
    var tdHop = $('#mBox').querySelector('h3');
    $('#mBox').setAttribute('aria-label', tdHop ? tdHop.textContent : 'Dialog');
    $('#modal').classList.add('on');
    $('#mNo').onclick = function () { $('#modal').classList.remove('on'); if (onNo) onNo(); };
    if ($('#mYes')) $('#mYes').onclick = function () { $('#modal').classList.remove('on'); onOk(); };
  }

  /** «Numbers of each run»: one line per run, with the change since the same time the day before (or since the previous day). */
  function veSoChay(r) {
    var dau = r.id + '|' + r.builtAt, ve = function (j) {
      var box = $('#soChay'); if (!box || S.cur !== r.id) return;
      if (j.error) { box.innerHTML = '<h3>Key figures by run</h3><p class="note">' + esc(j.error) + '</p>'; return; }
      var ks = Object.keys(j.names), co = {}, nf = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 });
      j.rows.forEach(function (x) { if (!(x.key in co)) co[x.key] = x; });       // newest reading of each version
      var truoc = function (k) { var d = new Date(Date.parse(k.slice(0, 10) + 'T00:00:00Z') - 86400000).toISOString().slice(0, 10); return co[d + k.slice(10)]; };
      box.innerHTML = '<h3>Key figures by run <a class="note" style="text-transform:none;letter-spacing:0" href="_runlog?id=' + encodeURIComponent(r.id) + '&csv=1">Download .csv</a></h3>'
        + (j.rows.length ? '<div style="overflow:auto;max-height:340px"><table class="t"><thead><tr><th>Run</th>' + ks.map(function (k) { return '<th style="text-align:right">' + esc(j.names[k]) + '</th>'; }).join('') + '</tr></thead><tbody>'
          + j.rows.slice(0, 60).map(function (x) {
            var c = truoc(x.key);
            return '<tr><td><b>' + esc(fmtD(x.key)) + '</b><div class="note">read ' + esc(x.readAt.slice(11, 16)) + (x.partial ? ' · partial' : '') + (co[x.key] !== x ? ' · replaced' : '') + '</div></td>'
              + ks.map(function (k) {
                var v = x.v[k], u = c && c.v[k], d = v != null && u ? (v - u) / Math.abs(u) * 100 : null;
                return '<td style="text-align:right">' + (v == null ? '—' : esc(nf.format(v))) + (d === null ? '' : '<div class="note" title="Compared with the same run on the previous day">' + (d > 0 ? '▲ ' : d < 0 ? '▼ ' : '') + Math.abs(d).toFixed(1) + '%</div>') + '</td>';
              }).join('') + '</tr>';
          }).join('') + '</tbody></table></div>' : '<p class="note">No runs recorded.</p>');
    };
    if (S.soChay && S.soChay.dau === dau) return ve(S.soChay.j);
    fetch('_runlog?id=' + encodeURIComponent(r.id)).then(function (x) { return x.json(); }).then(function (j) { S.soChay = { dau: dau, j: j }; ve(j); }).catch(function (e) { ve({ error: e.message }); });
  }
  function dongHop() { $('#modal').classList.remove('on'); }
  function dsDoc(ds) {
    return '<table class="t ky-doc"><tbody>' + ds.map(function (q) {
      return '<tr><td><code>' + esc(q.label) + '</code></td><td>' + esc(q.reads) + '</td></tr>'; }).join('') + '</tbody></table>';
  }
  /** Refresh a report: «the latest numbers» or «a past date». Before anything runs it says which dates will be read and
   *  which period will be replaced (GET _refresh_plan — the server decides, this only shows it). */
  function moRefresh(id) {
    var r = rep(id) || {}, plan = null, luot = 0;
    $('#mBox').className = 'box';
    $('#mBox').setAttribute('aria-label', 'Refresh data');
    $('#mBox').innerHTML = '<h3>Refresh ' + esc(r.title || id) + '</h3>'
      + '<label class="check"><input type="radio" name="kyRf" value="" checked> <span>Latest data</span></label>'
      + '<label class="check"><input type="radio" name="kyRf" value="1"> <span>One past date</span>'
      + '<input type="date" class="btn" id="rfNgay" max="' + esc(S.data.env.today) + '" aria-label="Last day of the data" disabled></label>'
      + '<label class="check" style="flex-wrap:wrap"><input type="radio" name="kyRf" value="n"> <span>Multiple past dates</span>'
      + '<input type="date" class="btn" id="rfTu" max="' + esc(S.data.env.today) + '" aria-label="First date" disabled> <span>→</span> <input type="date" class="btn" id="rfDen" max="' + esc(S.data.env.today) + '" aria-label="Last date" disabled></label>'
      + '<div id="rfTin" aria-live="polite"></div>'
      + '<div class="actions" style="margin-top:16px;justify-content:flex-end"><button class="btn" id="rfNo">Cancel</button><button class="btn primary" id="rfYes" disabled>Refresh</button></div>';
    $('#modal').classList.add('on');
    var kieu = function () { return $('#mBox').querySelector('[name=kyRf]:checked').value; };
    var cu = function () { return kieu() === '1'; };
    var xet = function () {
      var l = $('#rfLyDo');
      $('#rfYes').disabled = !plan || !plan.allowed || (!!l && l.value.trim().length < 3);
    };
    var hoi = function () {
      var ngay = cu() ? $('#rfNgay').value : '', n = ++luot;
      plan = null; $('#rfNgay').disabled = !cu(); $('#rfTu').disabled = $('#rfDen').disabled = kieu() !== 'n'; xet();
      if (kieu() === 'n') return hoiNhieu(n);
      if (cu() && !ngay) { $('#rfTin').innerHTML = '<p class="note">Select the last day of the data. The first day is determined by the report.</p>'; return; }
      $('#rfTin').innerHTML = '<p class="note">Checking…</p>';
      fetch('_refresh_plan?id=' + encodeURIComponent(id) + (ngay ? '&date=' + ngay : '')).then(function (x) { return x.json(); }).then(function (j) {
        if (n !== luot || !$('#rfTin')) return;
        if (j.error) { $('#rfTin').innerHTML = '<div class="callout">' + esc(j.error) + '</div>'; return; }
        plan = j;
        var h = '';
        if (!j.allowed) h = '<div class="callout">' + esc(j.why) + '</div>';
        else {
          if (j.reads) h += '<p class="note">Data to read</p>' + dsDoc(j.reads);
          if (j.warning) h += '<div class="callout">' + esc(j.warning) + '</div>';
          if (j.replaces) h += '<p class="note"><span>Replaces period</span> <b>' + esc(fmtD(j.replaces.period)) + '</b>, <span>refreshed</span> ' + esc(clock(j.replaces.builtAt)) + ' ' + esc(fmtDM(vnISO(j.replaces.builtAt).slice(0, 10))) + '.</p>';
          else h += '<p class="note"><span>Adds period</span> <b>' + esc(fmtD(j.period)) + '</b>.</p>';
          if ((j.others || []).length) h += '<p class="note"><span>Scheduled versions of that day are not affected:</span> ' + esc(j.others.join(', ')) + '.</p>';
          if (j.past && j.replaces) h += '<p class="note">The replaced version is retained for 30 days.</p><div class="field"><label for="rfLyDo">Reason for replacement</label><input id="rfLyDo" maxlength="200" placeholder="e.g. returns for that day were corrected in the source"></div>';
        }
        $('#rfTin').innerHTML = h;
        if ($('#rfLyDo')) $('#rfLyDo').oninput = xet;
        xet();
      }).catch(function (e) { if (n === luot && $('#rfTin')) $('#rfTin').innerHTML = '<div class="callout">' + esc(e.message) + '</div>'; });
    };
    /** Many dates: say how many will run, what is skipped and how long it takes. */
    var hoiNhieu = function (n) {
      var tu = $('#rfTu').value, den = $('#rfDen').value, thay = $('#rfThay') ? $('#rfThay').checked : false, lyDo = $('#rfLyDo') ? $('#rfLyDo').value : '';
      if (!tu || !den) { $('#rfTin').innerHTML = '<p class="note">Each day in the range is refreshed separately, newest first.</p>'; return; }
      fetch('_backfill?id=' + encodeURIComponent(id) + '&from=' + tu + '&to=' + den + (thay ? '&replace=1' : '')).then(function (x) { return x.json(); }).then(function (j) {
        if (n !== luot || !$('#rfTin')) return;
        plan = { allowed: !!j.allowed, nhieu: { from: tu, to: den } };
        var h = '', so = function (k, chu) { return (j[k] || []).length ? '<p class="note"><span>' + chu + '</span> <b>' + j[k].length + '</b></p>' : ''; };
        if (j.allowed) h += '<p>' + (j.dates.length === 1 ? '1 date' : j.dates.length + ' dates') + ' will be refreshed. Estimated time: ' + (j.seconds < 90 ? j.seconds + ' s' : Math.round(j.seconds / 60) + ' min') + '.</p>';
        else h += '<div class="callout">' + esc(j.error || j.why) + '</div>';
        h += (thay ? '' : so('existing', 'Skipped, already available:')) + so('locked', 'Skipped, locked:') + so('dropped', 'Skipped, outside the ' + j.keeps + '-day retention:');
        if ((j.existing || []).length) h += '<label class="check"><input type="checkbox" id="rfThay"' + (thay ? ' checked' : '') + '> <span>Also replace existing versions (retained for 30 days)</span></label>';
        if (thay && j.allowed) h += '<div class="field"><label for="rfLyDo">Reason for replacement</label><input id="rfLyDo" maxlength="200" value="' + esc(lyDo) + '" placeholder="e.g. returns for that day were corrected in the source"></div>';
        $('#rfTin').innerHTML = h;
        if ($('#rfThay')) $('#rfThay').onchange = hoi;
        if ($('#rfLyDo')) $('#rfLyDo').oninput = xet;
        xet();
      }).catch(function (e) { if (n === luot && $('#rfTin')) $('#rfTin').innerHTML = '<div class="callout">' + esc(e.message) + '</div>'; });
    };
    Array.prototype.forEach.call($('#mBox').querySelectorAll('[name=kyRf]'), function (x) { x.onchange = hoi; });
    $('#rfNgay').onchange = $('#rfTu').onchange = $('#rfDen').onchange = hoi;
    $('#rfNo').onclick = dongHop;
    $('#rfYes').onclick = function () {
      if (plan.nhieu) {
        var bn = { id: id, from: plan.nhieu.from, to: plan.nhieu.to, replace: !!($('#rfThay') && $('#rfThay').checked), reason: $('#rfLyDo') ? $('#rfLyDo').value.trim() : '' };
        dongHop();
        return post('_backfill', bn).then(function (j) { toast(j.message); S.sig = ''; return load(); }).catch(function (err) { toast(err.message, true); });
      }
      var b = { run_date: plan.past ? plan.period : '', overwrite: true, reason: $('#rfLyDo') ? $('#rfLyDo').value.trim() : '' };
      dongHop();
      post('_rebuild?id=' + encodeURIComponent(id), b)
        .then(function (j) { toast(j.message || 'Refresh queued.'); return load(); })
        .catch(function (err) { toast(err.message, true); });
    };
    hoi();
  }
  /** Publish a package. For a report that reads a connection, the person first sees which dates it covers — in words, with
   *  today as the example — and ticks that this is right, the first time and whenever the rule changes. */
  /** The warning of a package that opens rows limited today, with the tick only an owner gets. */
  function canhBaoRls(j) {
    if (!j.rls) return '';
    return '<div class="callout loi"><b>' + (j.rls.off ? 'Row-level security will be turned off' : 'More rows will be visible to everyone') + '</b><p style="margin:6px 0 0">' + esc(j.rls.text) + '</p>'
      + '<p style="margin:6px 0 0">If this is not intended, cancel and ask the package author to keep the "rls" block.</p></div>'
      + (j.mayOpen ? '<label class="check"><input type="checkbox" id="pbRls"> <b>I confirm that everyone who can open this report may see these rows</b></label>'
        : '<p class="note">Only the report owner can allow this.</p>');
  }
  /** What a package changed, in words (reportmodel.diff). */
  function doiGi(ds) {
    var c = function (x) { return '<code translate="no">' + esc(x) + '</code>'; }, b = function (x) { return '<b>' + esc(x) + '</b>'; }, tu = function (d) { return '<br><span class="note">from</span> ' + c(d.from || '(none)') + '<br><span class="note">to</span> ' + c(d.to || '(none)'); };
    var T = { 'metric-added': function (d) { return 'New metric ' + b(d.name) + ': ' + c(d.to); }, 'metric-removed': function (d) { return 'Metric removed: ' + b(d.name); }, formula: function (d) { return 'Formula of ' + b(d.name) + tu(d); },
      renamed: function (d) { return 'Renamed: ' + b(d.from) + ' is now ' + b(d.to); }, meaning: function (d) { return 'Definition of ' + b(d.name) + ' changed'; }, scope: function (d) { return 'Data included in the report' + tu(d); },
      source: function (d) { return 'Calculation of ' + b(d.name) + ' changed in query ' + c(d.query) + tu(d); }, rows: function (d) { return 'Row filter of query ' + c(d.name) + ' changed' + tu(d); }, 'column-added': function (d) { return 'New column ' + c(d.name) + ' in query ' + c(d.query); }, 'column-removed': function (d) { return 'Column ' + c(d.name) + ' removed from query ' + c(d.query); },
      tables: function (d) { return 'Tables read by query ' + c(d.name) + ' changed' + tu(d); }, joins: function (d) { return 'Table joins of query ' + c(d.name) + ' changed'; }, grain: function (d) { return 'Meaning of one row in query ' + c(d.name) + ' changed' + tu(d); },
      'query-added': function (d) { return 'New query ' + c(d.name); }, 'query-removed': function (d) { return 'Query ' + c(d.name) + ' removed'; }, sql: function (d) { return 'SQL of query ' + c(d.name) + ' changed'; }, period: function () { return 'Dates covered by the report changed'; }, page: function () { return 'Only the page changed. The calculations are unchanged.'; } };
    return '<ul class="ky-doi" style="margin:8px 0 0;padding-left:18px">' + ds.slice(0, 40).map(function (d) { return '<li style="margin:6px 0;overflow-wrap:anywhere">' + (T[d.kind] ? T[d.kind](d) : esc(d.kind)) + '</li>'; }).join('') + '</ul>' + (ds.length > 40 ? '<p class="note">and ' + (ds.length - 40) + ' more</p>' : '');
  }
  function moPublish(id) {
    var lay = /** @returns {Promise<any>} */ function (u) { return fetch(u + '?id=' + encodeURIComponent(id)).then(function (x) { return x.ok ? x.json() : {}; }).catch(function () { return {}; }); };
    // Join keys are usually answered while the preview is being looked at; a first answer can take some seconds.
    var cham = setTimeout(function () { toast('Checking table joins…'); }, 700);
    return Promise.all([lay('_publish_plan'), lay('_reportsources/publish')]).then(function (hai) {
      clearTimeout(cham);
      var j = hai[0], lap = hai[1].joins || [];
      var t = j.summary, h = '<h3>Publish ' + esc(ma(id)) + '?</h3><p class="note">The preview becomes the published report.</p>' + canhBaoRls(j);
      if (t) {
        h += '<table class="t ky-doc"><tbody><tr><td>Data per run</td><td>' + esc(t.reads) + '</td></tr>'
          + '<tr><td>Past dates</td><td>' + esc(t.pastDates) + '</td></tr>'
          + (t.compare ? '<tr><td>Compared with</td><td>' + esc(t.compare) + '</td></tr>' : '')
          + (j.preview ? '<tr><td>This preview</td><td>' + esc(j.preview) + '</td></tr>' : '') + '</tbody></table>'
          + '<p class="note">Example: run at the current time</p>' + dsDoc(t.example.queries);
        if (j.isNew && t.suggest && t.suggest.times) h += '<label class="check"><input type="checkbox" id="pbLich" checked> <span>' + (t.suggest.on === 'monthly' ? 'Refresh on the 1st of every month at' : 'Refresh every day at') + '</span> ' + esc(t.suggest.times.join(', '))
          + (t.suggest.times.length > 1 ? ' <span class="note">' + (t.suggest.keep === 'day' ? '(the last run replaces earlier runs)' : '(every run is retained)') + '</span>' : '') + '</label>';
      }
      (j.warnings || []).forEach(function (w) { h += '<div class="callout">' + esc(w) + '</div>'; });
      var K = hai[1], lech = (K.metrics || []).filter(function (x) { return x.block; }), nhac = (K.metrics || []).filter(function (x) { return !x.block && x.state !== 'variant'; });
      if ((K.changes || []).length) h += '<details class="callout"><summary><b>' + (K.changes.length === 1 ? '1 change' : K.changes.length + ' changes') + '</b></summary>' + doiGi(K.changes) + '</details>';
      (K.checks || []).forEach(function (c) { h += '<div class="callout"><b>' + esc(c.title) + '</b>' + (c.detail ? '<p style="margin:6px 0 0">' + esc(c.detail) + '</p>' : '') + '</div>'; });
      if (K.sql && K.described === false) h += '<p class="note">The metrics of this report have no definitions for viewers to consult. The Data tab provides a request for an AI assistant to add them.</p>';
      nhac.forEach(function (c) { h += '<p class="note">' + esc(c.text) + '</p>'; });
      if (lech.length) h += '<div class="callout loi"><b>Different from the catalog</b>' + lech.map(function (c) { return '<p style="margin:6px 0 0">' + esc(c.text) + (c.why.length ? ' <span class="note">' + esc(c.why.join(' ')) + '</span>' : '') + '</p>'; }).join('') + '</div>'
        + (K.mayOverride ? '<div class="field"><label for="pbLyDo">Reason for publishing</label><input class="btn" style="width:100%;box-sizing:border-box;cursor:text" id="pbLyDo" maxlength="300" placeholder="At least 5 characters. Recorded in Catalog → Review."></div>' : '<p class="note">Update the report or contact an admin.</p>');
      if ((K.personal || []).length) h += '<div class="callout"><b>Possible personal data: ' + K.personal.map(function (c) { return '<span translate="no">' + esc(c) + '</span>'; }).join(', ') + '</b><p style="margin:6px 0 0">Everyone who opens the report or receives the file can read these columns.</p></div><label class="check"><input type="checkbox" id="pbCaNhan"> <b>I confirm that they may see these columns</b></label>';
      if (lap.length) h += '<div class="callout"><b>Some rows may be counted more than once</b>' + lap.map(function (k) {
        return '<p style="margin:6px 0 0"><b translate="no">' + esc(k.key) + '</b> has duplicate values in <b translate="no">' + esc(k.one) + '</b>'
          + (k.examples.length ? ' (for example ' + esc(k.examples.join(', ')) + ')' : '') + '. Each duplicate counts the matching rows of <b translate="no">' + esc(k.many) + '</b> again.</p>'; }).join('') + '</div>'
        + '<label class="check"><input type="checkbox" id="pbLap"> <b>I have checked the figures and confirm that this is intended</b></label>';
      if (j.needConfirm) h += '<label class="check"><input type="checkbox" id="pbOk"> <b>I confirm that this report should cover these dates</b></label>';
      var b = { id: id };
      confirmBox(h, function () {
        b.periodOk = !!j.needConfirm;
        b.joinsOk = lap.length > 0;
        b.rlsOk = !!j.rls;
        b.personalOk = (K.personal || []).length > 0;
        post('_pkg_activate', b)
          .then(function (k) { toast(k.message || 'Published.'); if (window.DIXI_RLS) window.DIXI_RLS.reset(id); closeDrawer(); S.sig = ''; return load(); })
          .catch(function (err) { toast(err.message, true); });
      }, 'Publish');
      if ($('#pbLich')) { b.useSuggested = true; $('#pbLich').onchange = function () { b.useSuggested = this.checked; }; }
      var oLy = $('#pbLyDo'); if (oLy) oLy.oninput = function () { b.metricsReason = oLy.value; du(); };
      var tich = ['#pbRls', '#pbOk', '#pbLap', '#pbCaNhan'].map(function (k) { return $(k); }).filter(Boolean);       // every tick is needed
      var du = function () { $('#mYes').disabled = (!!j.rls && !j.mayOpen) || (lech.length > 0 && !(oLy && oLy.value.trim().length >= 5)) || tich.some(function (o) { return !o.checked; }); };
      if (tich.length || j.rls || lech.length) { du(); tich.forEach(function (o) { o.onchange = du; }); }
    });
  }

