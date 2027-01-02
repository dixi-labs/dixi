/* Dialogs: Build with AI, confirm, Refresh, Publish. Part of the cockpit page: see index.js. */
  function withNote(s: any) {
    var t = String(s || '').trim();
    return !!t && ROUTE_NOTES.indexOf(t.toLowerCase()) < 0;
  }

  // ── «Build with AI»: connect Claude, ChatGPT, Gemini or another AI to this Dixi — or copy a brief into any chat and
  // paste the answer back. The dialog lives in ai.client.ts; the server side in claude-kit.js (plugin) and ai-chat.js.
  function openAi(layout?: string, report?: string) {
    confirmBox('<h3>Build with AI</h3><div id="aiHop"></div>', null, '', 'Close');
    $('#mBox').className = 'box wide';
    window.DIXI_AI.open($('#aiHop'), { reports: S.data.reports || [], mayNew: !!S.data.env.mayDraft, mayPackage: !!S.data.env.mayPackage, layout: typeof layout === 'string' ? layout : '', report: report || '',
      account: openConnections });
  }
  /** «Move from another tool» (compare.client.ts): the old report's numbers next to the new ones. No id = choose or start one. */
  function openMove(id: any) {
    var baseId = String(id || '').replace(/-preview$/, ''), r = rep(baseId) || rep(baseId + '-preview') || {};
    confirmBox('<div id="mvHop"></div>', null, '', 'Close', load);
    $('#mBox').className = 'box move'; $('#mBox').setAttribute('aria-label', 'Compare with the old report');
    window.DIXI_MOVE.open($('#mvHop'), { id: baseId, title: r.title || '', preview: !!rep(baseId + '-preview'), publish: openPublish });
  }
  /** Connecting an AI is done once, so it lives in Account → AI access, not in the dialog people open for every report. */
  function openConnections() {
    $('#modal').classList.remove('on'); S.mcpSetup = S.mcpCuon = true; go('account');
  }
  function confirmBox(html: string, onOk: any, okLabel?: string, noLabel?: string, onNo?: any) {
    $('#mBox').className = 'box';   // drop the previous dialog's own class so it does not leak into this one
    $('#mBox').innerHTML = html + '<div class="actions" style="margin-top:16px;justify-content:flex-end"><button class="btn" id="mNo">' + (noLabel || 'Cancel') + '</button>' + (okLabel === '' ? '' : '<button class="btn primary" id="mYes">' + (okLabel || 'OK') + '</button>') + '</div>';
    // The screen-reader label comes from the dialog's own heading.
    var tdHop = $('#mBox').querySelector('h3');
    $('#mBox').setAttribute('aria-label', tdHop ? tdHop.textContent : 'Dialog');
    $('#modal').classList.add('on');
    $('#mNo').onclick = function () { $('#modal').classList.remove('on'); if (onNo) onNo(); };
    if ($('#mYes')) $('#mYes').onclick = function () { $('#modal').classList.remove('on'); onOk(); };
  }

  /** «Numbers of each run»: one line per run, with the change since the same time the day before (or since the previous day). */
  function drawRunLog(r: any) {
    var tag = r.id + '|' + r.builtAt, draw = function (j: any) {
      var box = $('#soChay'); if (!box || S.cur !== r.id) return;
      if (j.error) { box.innerHTML = '<h3>Key figures by run</h3><p class="note">' + esc(j.error) + '</p>'; return; }
      var ks = Object.keys(j.names), seenCols: Dict = {}, nf = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 });
      j.rows.forEach(function (x: any) { if (!(x.key in seenCols)) seenCols[x.key] = x; });       // newest reading of each version
      var dayBefore = function (k: any) { var d = new Date(Date.parse(k.slice(0, 10) + 'T00:00:00Z') - 86400000).toISOString().slice(0, 10); return seenCols[d + k.slice(10)]; };
      box.innerHTML = '<h3>Key figures by run <a class="note" style="text-transform:none;letter-spacing:0" href="_runlog?id=' + encodeURIComponent(r.id) + '&csv=1">Download .csv</a></h3>'
        + (j.rows.length ? '<div style="overflow:auto;max-height:340px"><table class="t"><thead><tr><th>Run</th>' + ks.map(function (k) { return '<th style="text-align:right">' + esc(j.names[k]) + '</th>'; }).join('') + '</tr></thead><tbody>'
          + j.rows.slice(0, 60).map(function (x: any) {
            var c = dayBefore(x.key);
            return '<tr><td><b>' + esc(fmtD(x.key)) + '</b><div class="note">read ' + esc(x.readAt.slice(11, 16)) + (x.partial ? ' · partial' : '') + (seenCols[x.key] !== x ? ' · replaced' : '') + '</div></td>'
              + ks.map(function (k) {
                var v = x.v[k], u = c && c.v[k], d = v != null && u ? (v - u) / Math.abs(u) * 100 : null;
                return '<td style="text-align:right">' + (v == null ? '—' : esc(nf.format(v))) + (d === null ? '' : '<div class="note" title="Compared with the same run on the previous day">' + (d > 0 ? '▲ ' : d < 0 ? '▼ ' : '') + Math.abs(d).toFixed(1) + '%</div>') + '</td>';
              }).join('') + '</tr>';
          }).join('') + '</tbody></table></div>' : '<p class="note">No runs recorded.</p>');
    };
    if (S.soChay && S.soChay.dau === tag) return draw(S.soChay.j);
    fetch('_runlog?id=' + encodeURIComponent(r.id)).then(readJson).then(function (j: any) { S.soChay = { dau: tag, j: j }; draw(j); }).catch(function (e: any) { draw({ error: e.message }); });
  }
  function closeDialog() { $('#modal').classList.remove('on'); }
  function describeAll(ds: any) {
    return '<table class="t ky-doc"><tbody>' + ds.map(function (q: any) {
      return '<tr><td><code>' + esc(q.label) + '</code></td><td>' + esc(q.reads) + '</td></tr>'; }).join('') + '</tbody></table>';
  }
  /** Refresh a report: «the latest numbers» or «a past date». Before anything runs it says which dates will be read and
   *  which period will be replaced (GET _refresh_plan — the server decides, this only shows it). */
  function openRefresh(id: any) {
    var r = rep(id) || {}, plan: any = null, turn = 0;
    $('#mBox').className = 'box';
    $('#mBox').setAttribute('aria-label', 'Refresh data');
    $('#mBox').innerHTML = '<h3>Refresh ' + esc(r.title || id) + '</h3>'
      + '<label class="check"><input type="radio" name="kyRf" value="" checked> <span>Latest data</span></label>'
      // Only a report with snapshots keeps past dates.
      + '<div' + (r.snap ? '' : ' hidden') + '><label class="check"><input type="radio" name="kyRf" value="1"> <span>One past date</span>'
      + '<input type="date" class="btn" id="rfNgay" max="' + esc(S.data.env.today) + '" aria-label="Last day of the data" disabled></label>'
      + '<label class="check" style="flex-wrap:wrap"><input type="radio" name="kyRf" value="n"> <span>Multiple past dates</span>'
      + '<input type="date" class="btn" id="rfTu" max="' + esc(S.data.env.today) + '" aria-label="First date" disabled> <span>→</span> <input type="date" class="btn" id="rfDen" max="' + esc(S.data.env.today) + '" aria-label="Last date" disabled></label></div>'
      + '<div id="rfTin" aria-live="polite"></div>'
      + '<div class="actions" style="margin-top:16px;justify-content:flex-end"><button class="btn" id="rfNo">Cancel</button><button class="btn primary" id="rfYes" disabled>Refresh</button></div>';
    $('#modal').classList.add('on');
    var chosenWay = function () { return $('#mBox').querySelector('[name=kyRf]:checked').value; };
    var isOldWay = function () { return chosenWay() === '1'; };
    var update = function () {
      var l = $('#rfLyDo');
      $('#rfYes').disabled = !plan || !plan.allowed || (!!l && l.value.trim().length < 3);
    };
    var askPlan = function () {
      var day = isOldWay() ? $('#rfNgay').value : '', n = ++turn;
      plan = null; $('#rfNgay').disabled = !isOldWay(); $('#rfTu').disabled = $('#rfDen').disabled = chosenWay() !== 'n'; update();
      if (chosenWay() === 'n') return askMany(n);
      if (isOldWay() && !day) { $('#rfTin').innerHTML = '<p class="note">Select the last day of the data. The first day is determined by the report.</p>'; return; }
      $('#rfTin').innerHTML = '<p class="note">Checking…</p>';
      fetch('_refresh_plan?id=' + encodeURIComponent(id) + (day ? '&date=' + day : '')).then(readJson).then(function (j: any) {
        if (n !== turn || !$('#rfTin')) return;
        if (j.error) { $('#rfTin').innerHTML = '<div class="callout">' + esc(j.error) + '</div>'; return; }
        plan = j;
        var h = '';
        if (!j.allowed) h = '<div class="callout">' + esc(j.why) + '</div>';
        else {
          if (j.reads) h += '<p class="note">Data to read</p>' + describeAll(j.reads);
          if (j.warning) h += '<div class="callout">' + esc(j.warning) + '</div>';
          if (j.replaces) h += '<p class="note"><span>Replaces period</span> <b>' + esc(fmtD(j.replaces.period)) + '</b>, <span>refreshed</span> ' + esc(clock(j.replaces.builtAt)) + ' ' + esc(fmtDM(vnISO(j.replaces.builtAt).slice(0, 10))) + '.</p>';
          else if (r.snap) h += '<p class="note"><span>Adds period</span> <b>' + esc(fmtD(j.period)) + '</b>.</p>';
          if ((j.others || []).length) h += '<p class="note"><span>Scheduled versions of that day are not affected:</span> ' + esc(j.others.join(', ')) + '.</p>';
          if (j.past && j.replaces) h += '<p class="note">The replaced version is retained for 30 days.</p><div class="field"><label for="rfLyDo">Reason for replacement</label><input id="rfLyDo" maxlength="200" placeholder="e.g. returns for that day were corrected in the source"></div>';
        }
        $('#rfTin').innerHTML = h;
        if ($('#rfLyDo')) $('#rfLyDo').oninput = update;
        update();
      }).catch(function (e: any) { if (n === turn && $('#rfTin')) $('#rfTin').innerHTML = '<div class="callout">' + esc(e.message) + '</div>'; });
    };
    /** Many dates: say how many will run, what is skipped and how long it takes. */
    var askMany = function (n: number) {
      var from = $('#rfTu').value, to = $('#rfDen').value, replace = $('#rfThay') ? $('#rfThay').checked : false, reason = $('#rfLyDo') ? $('#rfLyDo').value : '';
      if (!from || !to) { $('#rfTin').innerHTML = '<p class="note">Each day in the range is refreshed separately, newest first.</p>'; return; }
      fetch('_backfill?id=' + encodeURIComponent(id) + '&from=' + from + '&to=' + to + (replace ? '&replace=1' : '')).then(readJson).then(function (j: any) {
        if (n !== turn || !$('#rfTin')) return;
        plan = { allowed: !!j.allowed, nhieu: { from: from, to: to } };
        var h = '', countLine = function (k: string, label: string) { return (j[k] || []).length ? '<p class="note"><span>' + label + '</span> <b>' + j[k].length + '</b></p>' : ''; };
        if (j.allowed) h += '<p>' + (j.dates.length === 1 ? '1 date' : j.dates.length + ' dates') + ' will be refreshed. Estimated time: ' + (j.seconds < 90 ? j.seconds + ' s' : Math.round(j.seconds / 60) + ' min') + '.</p>';
        else h += '<div class="callout">' + esc(j.error || j.why) + '</div>';
        h += (replace ? '' : countLine('existing', 'Skipped, already available:')) + countLine('locked', 'Skipped, locked:') + countLine('dropped', 'Skipped, outside the ' + j.keeps + '-day retention:');
        if ((j.existing || []).length) h += '<label class="check"><input type="checkbox" id="rfThay"' + (replace ? ' checked' : '') + '> <span>Also replace existing versions (retained for 30 days)</span></label>';
        if (replace && j.allowed) h += '<div class="field"><label for="rfLyDo">Reason for replacement</label><input id="rfLyDo" maxlength="200" value="' + esc(reason) + '" placeholder="e.g. returns for that day were corrected in the source"></div>';
        $('#rfTin').innerHTML = h;
        if ($('#rfThay')) $('#rfThay').onchange = askPlan;
        if ($('#rfLyDo')) $('#rfLyDo').oninput = update;
        update();
      }).catch(function (e: any) { if (n === turn && $('#rfTin')) $('#rfTin').innerHTML = '<div class="callout">' + esc(e.message) + '</div>'; });
    };
    Array.prototype.forEach.call($('#mBox').querySelectorAll('[name=kyRf]'), function (x) { x.onchange = askPlan; });
    $('#rfNgay').onchange = $('#rfTu').onchange = $('#rfDen').onchange = askPlan;
    $('#rfNo').onclick = closeDialog;
    $('#rfYes').onclick = function () {
      if (plan.nhieu) {
        var bn = { id: id, from: plan.nhieu.from, to: plan.nhieu.to, replace: !!($('#rfThay') && $('#rfThay').checked), reason: $('#rfLyDo') ? $('#rfLyDo').value.trim() : '' };
        closeDialog();
        return post('_backfill', bn).then(function (j: any) { toast(j.message); S.sig = ''; return load(); }).catch(function (err: any) { toast(err.message, true); });
      }
      var b = { run_date: plan.past ? plan.period : '', overwrite: true, reason: $('#rfLyDo') ? $('#rfLyDo').value.trim() : '' };
      closeDialog();
      post('_rebuild?id=' + encodeURIComponent(id), b)
        .then(function (j: any) { toast(j.message || 'Refresh queued.'); return load(); })
        .catch(function (err: any) { toast(err.message, true); });
    };
    askPlan();
  }
  /** Publish a package. For a report that reads a connection, the person first sees which dates it covers — in words, with
   *  today as the example — and ticks that this is right, the first time and whenever the rule changes. */
  /** The warning of a package that opens rows limited today, with the tick only an owner gets. */
  function rlsWarning(j: any) {
    if (!j.rls) return '';
    return '<div class="callout loi"><b>' + (j.rls.off ? 'Row-level security will be turned off' : 'More rows will be visible to everyone') + '</b><p style="margin:6px 0 0">' + esc(j.rls.text) + '</p>'
      + '<p style="margin:6px 0 0">If this is not intended, cancel and ask the package author to keep the "rls" block.</p></div>'
      + (j.mayOpen ? '<label class="check"><input type="checkbox" id="pbRls"> <b>I confirm that everyone who can open this report may see these rows</b></label>'
        : '<p class="note">Only the report owner can allow this.</p>');
  }
  /** What a package changed, in words (changereview.diff). */
  function changesList(ds: any) {
    var c = function (x: any) { return '<code translate="no">' + esc(x) + '</code>'; }, b = function (x: any) { return '<b>' + esc(x) + '</b>'; }, from = function (d: any) { return '<br><span class="note">from</span> ' + c(d.from || '(none)') + '<br><span class="note">to</span> ' + c(d.to || '(none)'); };
    var T: Dict = { 'metric-added': function (d: any) { return 'New metric ' + b(d.name) + ': ' + c(d.to); }, 'metric-removed': function (d: any) { return 'Metric removed: ' + b(d.name); }, formula: function (d: any) { return 'Formula of ' + b(d.name) + from(d); },
      'metric-setting': function (d: any) { return ({ format: 'Number format', good: 'Good direction', compare: 'Comparison', owner: 'Owner', metric: 'Catalog metric', differs: 'Stated difference from the catalog' }[d.field as 'format'] || 'Setting') + ' of ' + b(d.name) + from(d); },
      'column-setting': function (d: any) { return ({ use: 'Use', source: 'Stated source', notAcross: '“Not additive” rule' }[d.field as 'use'] || 'Setting') + ' of column ' + b(d.name) + from(d); }, 'column-look': function (d: any) { return 'Order or colors of the values of column ' + b(d.name); }, label: function (d: any) { return 'Label or description of column ' + c(d.name); },
      model: function (d: any) { return 'Data model: ' + ({ tables: 'tables', datasets: 'datasets', reconcile: 'totals that must agree' }[d.field as 'tables'] || esc(d.field)) + ' changed'; },
      connection: function (d: any) { return 'Query ' + c(d.name) + ' reads another connection' + from(d); }, mode: function (d: any) { return d.from === d.to ? 'Caching of query ' + c(d.name) + ' changed' : 'Query ' + c(d.name) + (d.to === 'direct' ? ' now reads the source when the report is opened' : ' now reads the source only on refresh'); },
      'time-column': function (d: any) { return 'Date column of query ' + c(d.name) + from(d); }, window: function (d: any) { return 'Dates read by query ' + c(d.name) + from(d); }, 'sql-comment': function (d: any) { return 'Only comments or spacing in the SQL of query ' + c(d.name); },
      rls: function (d: any) { return 'Row-level security' + from(d); }, title: function (d: any) { return 'Title: ' + b(d.from || '(none)') + ' is now ' + b(d.to || '(none)'); }, type: function (d: any) { return 'Type: ' + (d.from === 'app' ? 'app' : 'report') + ' is now ' + (d.to === 'app' ? 'app' : 'report'); }, icon: function () { return 'Icon or color of the app changed'; }, memory: function () { return 'Memory limit changed'; }, order: function (d: any) { return d.field === 'charts' ? 'Order of the charts changed' : 'Order of the metrics changed'; },
      'chart-added': function (d: any) { return 'New chart ' + b(d.name); }, 'chart-removed': function (d: any) { return 'Chart removed: ' + b(d.name); }, 'chart-look': function (d: any) { return 'Display of chart ' + b(d.name) + ' <span class="note">(' + esc(d.field) + ')</span>'; },
      'chart-numbers': function (d: any) { return 'Chart ' + b(d.name) + ' shows other data <span class="note">(' + esc(d.field) + ')</span>' + from(d); }, 'page-text': function (d: any) { return 'Text of the page changed' + (d.from || d.to ? from(d) : ''); }, 'page-look': function () { return 'Text or styles of the page changed'; },
      'page-setting': function (d: any) { return 'Page setting <span class="note">(' + esc(d.field) + ')</span>' + from(d); }, 'page-code': function () { return 'Code of the page changed'; }, 'page-kind': function () { return 'The page is built in another way'; },
      file: function (d: any) { return (d.from && d.to ? 'File changed: ' : d.to ? 'File added: ' : 'File removed: ') + c(d.name); }, other: function (d: any) { return 'Other settings changed: ' + c(d.name); },
      renamed: function (d: any) { return 'Renamed: ' + b(d.from) + ' is now ' + b(d.to); }, meaning: function (d: any) { return 'Definition of ' + b(d.name) + ' changed'; }, scope: function (d: any) { return 'Data included in the report' + from(d); },
      source: function (d: any) { return 'Calculation of ' + b(d.name) + ' changed in query ' + c(d.query) + from(d); }, rows: function (d: any) { return 'Row filter of query ' + c(d.name) + ' changed' + from(d); }, 'column-added': function (d: any) { return 'New column ' + c(d.name) + ' in query ' + c(d.query); }, 'column-removed': function (d: any) { return 'Column ' + c(d.name) + ' removed from query ' + c(d.query); },
      tables: function (d: any) { return 'Tables read by query ' + c(d.name) + ' changed' + from(d); }, joins: function (d: any) { return 'Table joins of query ' + c(d.name) + ' changed'; }, grain: function (d: any) { return 'Meaning of one row in query ' + c(d.name) + ' changed' + from(d); },
      'query-added': function (d: any) { return 'New query ' + c(d.name); }, 'query-removed': function (d: any) { return 'Query ' + c(d.name) + ' removed'; }, sql: function (d: any) { return 'SQL of query ' + c(d.name) + ' changed'; },
      'detail-added': function (d: any) { return 'New detail table ' + b(d.name) + ': readers can ask the source for rows with ' + esc(d.to); }, 'detail-removed': function (d: any) { return 'Detail table ' + b(d.name) + ' removed'; },
      'detail-columns': function (d: any) { return 'Columns of detail table ' + b(d.name) + ' changed' + (d.to ? '. Added: ' + esc(d.to) : '') + (d.from ? '. Removed: ' + esc(d.from) : ''); },
      'detail-source': function (d: any) { return 'Detail table ' + b(d.name) + ' reads other rows: its connection or SQL changed'; }, 'detail-settings': function (d: any) { return 'Settings of detail table ' + b(d.name) + ' changed'; }, period: function () { return 'Dates covered by the report changed'; } };
    return '<ul class="ky-doi" style="margin:8px 0 0;padding-left:18px">' + ds.slice(0, 40).map(function (d: any) { return '<li style="margin:6px 0;overflow-wrap:anywhere">' + (T[d.kind] ? T[d.kind](d) : esc(d.kind)) + '</li>'; }).join('') + '</ul>' + (ds.length > 40 ? '<p class="note">and ' + (ds.length - 40) + ' more</p>' : '');
  }
  /** Published: what people see now, and the two things to do next. */
  function published(id: any, isNew: boolean, k: any, owner: any) {
    var r = rep(id) || {}, same = function (a: any, b: any) { return String(a).toLowerCase() === String(b).toLowerCase(); };
    confirmBox('<h3>' + esc(r.title || codeOf(id)) + ' is published</h3><p>' + (k.mang ? '' : 'The first refresh is running. The report opens when it is complete. ')
      + (isNew ? (owner && !same(owner, S.data.me.email) ? '<span translate="no">' + esc(owner) + '</span> is the owner. Only the owner and the admins can open it until it is shared.' : 'Only you and the admins can open it until you share it.') : 'Everyone with access now sees this version.') + '</p>'
      + (r.sched && hasData(r) ? '<p class="note">' + (r.next ? 'Next refresh: ' + esc(fmtD(r.next.date)) + ' ' + esc(r.next.time) + '.' : 'No automatic refresh.') + '</p>' : ''), null, '', 'Close');
    var box = $('#mNo').parentNode;
    if (r.canOwn) box.insertAdjacentHTML('beforeend', '<button class="btn' + (isNew ? ' primary' : '') + '" id="pdShare">Share</button>');
    if (r.ready) box.insertAdjacentHTML('beforeend', '<a class="btn' + (isNew && r.canOwn ? '' : ' primary') + '" id="pdOpen" href="r/' + esc(id) + '" target="_blank" rel="noopener">' + (isApp(r) ? 'Open app' : 'Open report') + '</a>');
    if ($('#pdShare')) $('#pdShare').onclick = function () { closeDialog(); openDrawer(id, 'acl'); };
  }
  function openPublish(id: any) {
    // Nothing here may fail quietly: a dialog that lacks the summary would read as «nothing to see».
    var fetchJson = function (u: string): Promise<any> { return fetch(u + '?id=' + encodeURIComponent(id)).then(function (x) { return x.json().catch(function () { return {}; }).then(function (j: any) { if (!x.ok) throw new Error(j.error || 'HTTP ' + x.status); return j; }); }); };
    // Join keys are usually answered while the preview is being looked at; a first answer can take some seconds.
    var slowTimer = setTimeout(function () { toast('Comparing the draft with the published version…'); }, 700);
    return Promise.all([fetchJson('_publish_plan'), fetchJson('_reportsources/publish').catch(function (e: any) { return { failed: e.message }; }), loadReview(id, true)]).then(function (both) {
      clearTimeout(slowTimer);
      var j = both[0], joins = both[1].joins || [], R = both[2], A = R.approval;
      var t = j.summary, h = '<h3>Publish ' + esc(codeOf(id)) + '?</h3><p class="note">The preview becomes the published ' + (isApp(rep(id + '-preview')) ? 'app' : 'report') + '.</p>' + reviewHtml(R, true) + (both[1].failed ? '<div class="callout">' + esc(both[1].failed) + '</div>' : '') + rlsWarning(j);
      if (t) {
        h += '<table class="t ky-doc"><tbody><tr><td>Data per run</td><td>' + esc(t.reads) + '</td></tr>'
          + '<tr><td>Past dates</td><td>' + esc(t.pastDates) + '</td></tr>'
          + (t.compare ? '<tr><td>Compared with</td><td>' + esc(t.compare) + '</td></tr>' : '')
          + (j.preview ? '<tr><td>This preview</td><td>' + esc(j.preview) + '</td></tr>' : '') + '</tbody></table>'
          + '<p class="note">Example: run at the current time</p>' + describeAll(t.example.queries);
      }
      if (j.isNew && j.owner && j.owner !== String(S.data.me.email).toLowerCase()) h += '<p class="note"><span>Report owner after publishing:</span> <b translate="no">' + esc(j.owner) + '</b>. <span>The owner shares the report with others.</span></p>';
      // From now on Dixi refreshes it by itself: say when, and let the person change it here.
      var st = j.starts;
      if (st) h += '<div class="pb-lich"><label class="check"><input type="checkbox" id="pbLich" checked> <span>' + (st.on === 'monthly' ? 'Refresh on the 1st of every month at' : 'Refresh every day at') + '</span></label> '
        + (st.times.length > 1 ? '<span>' + esc(st.times.join(', ')) + '</span> <span class="note">' + (st.keep === 'day' ? '(the last run replaces earlier runs)' : '(every run is retained)') + '</span>'
          : '<input type="time" class="btn" id="pbGio" required value="' + esc(st.times[0]) + '" aria-label="Refresh time">') + '<div class="note" id="pbLichTin">Other days and times: Schedule tab.</div></div>';
      if (j.compare) h += '<div class="callout ' + (!j.compare.ok ? 'loi' : j.compare.none || !j.compare.compared ? '' : 'info') + '"><b>Compared with the old report</b><p style="margin:6px 0 0">' + esc(j.compare.line) + '</p>' + (j.compare.text ? '<p style="margin:6px 0 0">' + esc(j.compare.text) + '</p>' : '') + '<p style="margin:6px 0 0"><button class="lnk" type="button" id="pbSo">Open the comparison</button></p></div>';
      if ((j.warnings || []).length) h += '<div class="callout">' + j.warnings.map(function (w: any, i: any) { return '<p style="margin:' + (i ? '6px' : '0') + ' 0 0">' + esc(w) + '</p>'; }).join('')
        + ((j.fixes || []).length ? '<details style="margin-top:8px"><summary>How to correct this (for the author of the report)</summary><p class="note" id="pbSua" style="white-space:pre-line;overflow-wrap:anywhere">' + esc(j.fixes.join('\n')) + '</p>'
          + '<button class="btn sm" type="button" id="pbChep">Copy for the AI assistant</button></details>' : '') + '</div>';
      var K = both[1], mismatches = (K.metrics || []).filter(function (x: any) { return x.block; }), notices = (K.metrics || []).filter(function (x: any) { return !x.block && x.state !== 'variant'; });
      (K.checks || []).forEach(function (c: any) { h += '<div class="callout"><b>' + esc(c.title) + '</b>' + (c.detail ? '<p style="margin:6px 0 0">' + esc(c.detail) + '</p>' : '') + '</div>'; });
      if (K.sql && K.described === false) h += '<p class="note">The metrics of this report have no definitions for viewers to consult. The Data tab provides a request for an AI assistant to add them.</p>';
      notices.forEach(function (c: any) { h += '<p class="note">' + esc(c.text) + '</p>'; });
      if (mismatches.length) h += '<div class="callout loi"><b>Different from the catalog</b>' + mismatches.map(function (c: any) { return '<p style="margin:6px 0 0">' + esc(c.text) + (c.why.length ? ' <span class="note">' + esc(c.why.join(' ')) + '</span>' : '') + '</p>'; }).join('') + '</div>'
        + (K.mayOverride ? '<div class="field"><label for="pbLyDo">Reason for publishing</label><input class="btn" style="width:100%;box-sizing:border-box;cursor:text" id="pbLyDo" maxlength="300" placeholder="At least 5 characters. Recorded in Catalog → Review."></div>' : '<p class="note">Update the report or contact an admin.</p>');
      if ((K.personal || []).length) h += '<div class="callout"><b>Possible personal data: ' + K.personal.map(function (c: any) { return '<span translate="no">' + esc(c) + '</span>'; }).join(', ') + '</b><p style="margin:6px 0 0">Everyone who opens the report or receives the file can read these columns.</p></div><label class="check"><input type="checkbox" id="pbCaNhan"> <b>I confirm that they may see these columns</b></label>';
      if (joins.length) h += '<div class="callout"><b>Some rows may be counted more than once</b>' + joins.map(function (k: any) {
        return '<p style="margin:6px 0 0"><b translate="no">' + esc(k.key) + '</b> has duplicate values in <b translate="no">' + esc(k.one) + '</b>'
          + (k.examples.length ? ' (for example ' + esc(k.examples.join(', ')) + ')' : '') + '. Each duplicate counts the matching rows of <b translate="no">' + esc(k.many) + '</b> again.</p>'; }).join('') + '</div>'
        + '<label class="check"><input type="checkbox" id="pbLap"> <b>I have checked the figures and confirm that this is intended</b></label>';
      if (j.needConfirm) h += '<label class="check"><input type="checkbox" id="pbOk"> <b>I confirm that this report should cover these dates</b></label>';
      var b: Dict = { id: id, v: R.seen.v, base: R.seen.base }, approves = A.needed && A.mayApprove, locked = !!A.ask || (A.needed && !A.mayApprove);
      if (A.on && A.mayApprove && !A.ask && R.level === 'second') h += '<p><button class="lnk" type="button" id="pbAsk">Request changes instead…</button></p>';
      confirmBox(h, function () {
        var why = String(b.why || '').trim(); delete b.why;
        b.periodOk = !!j.needConfirm;
        b.joinsOk = joins.length > 0;
        b.rlsOk = !!j.rls;
        b.personalOk = (K.personal || []).length > 0;
        (why.length >= 5 ? post('_version_note', { id: id, v: R.v, note: why }) : Promise.resolve()).then(function () { return post('_pkg_activate', b); })
          .then(function (k: any) {
            if (window.DIXI_RLS) window.DIXI_RLS.reset(id);
            closeDrawer(); S.sig = '';
            return load().then(function () { go('catalog'); published(id, !!j.isNew, k, j.owner); });
          })
          .catch(function (err: any) { toast(err.message, true); });
      }, approves ? 'Approve and publish' : 'Publish');
      $('#mBox').className = 'box wide';
      if ($('#rvWhy')) $('#rvWhy').oninput = function () { b.why = this.value; };
      if ($('#pbAsk')) $('#pbAsk').onclick = function () { askForChanges(id, R.seen); };
      if (st) {
        var timeIn = $('#pbGio'), readSchedule = function () {
          var on = $('#pbLich').checked;
          b.schedule = { on: on }; if (on && timeIn && timeIn.value) b.schedule.time = timeIn.value;
          if (timeIn) timeIn.disabled = !on;
          $('#pbLichTin').textContent = on ? 'Other days and times: Schedule tab.' : 'No automatic refresh. Set one later in the Schedule tab.';
        };
        $('#pbLich').onchange = readSchedule; if (timeIn) timeIn.oninput = readSchedule; readSchedule();
      }
      if ($('#pbChep')) $('#pbChep').onclick = function () {
        var text = $('#pbSua').textContent;
        (navigator.clipboard ? navigator.clipboard.writeText(text) : Promise.reject()).then(function () { toast('Copied.'); }, function () { window.prompt('Copy this text:', text); });
      };
      var reasonIn = $('#pbLyDo'); if (reasonIn) reasonIn.oninput = function () { b.metricsReason = reasonIn.value; checkReady(); };
      var recheck = ['#pbRls', '#pbOk', '#pbLap', '#pbCaNhan'].map(function (k) { return $(k); }).filter(Boolean);       // every tick is needed
      var checkReady = function () { $('#mYes').disabled = locked || (!!j.compare && !j.compare.ok) || (!!j.rls && !j.mayOpen) || (mismatches.length > 0 && !(reasonIn && reasonIn.value.trim().length >= 5)) || recheck.some(function (o) { return !o.checked; }); };
      if ($('#pbSo')) $('#pbSo').onclick = function () { openMove(id); };
      if (recheck.length || j.rls || mismatches.length || j.compare || locked) { checkReady(); recheck.forEach(function (o) { o.onchange = checkReady; }); }
    }).catch(function (e: any) {
      clearTimeout(slowTimer);
      confirmBox('<h3>Publish ' + esc(codeOf(id)) + '?</h3><div class="callout loi"><b>The summary of this draft could not be loaded</b><p style="margin:6px 0 0">' + esc(e.message) + '</p></div><p class="note">It cannot be published without the summary. Try again.</p>', function () {}, 'Publish', 'Close');
      $('#mYes').disabled = true;
    });
  }

