/* A draft before it is published: why it was sent, what it changes, which numbers move, who approves it. Part of the cockpit page: see index.js. */
  function loadReview(id: any, wait?: boolean) {
    return fetch('_draft_review?id=' + encodeURIComponent(id) + (wait ? '' : '&wait=0')).then(function (x) { return x.json().catch(function () { return {}; }).then(function (j: any) { if (!x.ok) throw new Error(j.error || 'HTTP ' + x.status); return j; }); });
  }
  function whenText(ms: any) { return ms ? fmtD(vnISO(ms).slice(0, 10)) + ' ' + clock(ms) : ''; }
  function plural(n: any, one: string, many: string) { return n + ' ' + (n === 1 ? one : many); }

  /** Published | This draft | Change, one line per number. */
  function numberRows(rows: any) {
    var cell = function (d: any, first: boolean) { return '<tr' + (first ? '' : ' class="rv-in"') + '><td>' + (first ? '<b translate="no">' + esc(d.name) + '</b>' + [d.query, d.slice, d.period].filter(Boolean).map(function (x) { return ' <span class="note">· ' + esc(x) + '</span>'; }).join('')
      : '<span class="note">largest: </span><span translate="no">' + esc(d.name) + '</span>') + '</td><td class="so" data-l="Published">' + esc(d.from) + '</td><td class="so" data-l="This draft">' + esc(d.to) + '</td><td class="so" data-l="Change">' + esc(d.change || '') + '</td></tr>'; };
    return rows.map(function (d: any) { return cell(d, true) + (d.largest ? cell(d.largest, false) : ''); }).join('');
  }
  var RV_HEAD = '<thead><tr><th>Number</th><th class="so">Published</th><th class="so">This draft</th><th class="so">Change</th></tr></thead>';
  function numbersHtml(n: any) {
    if (!n) return '';
    if (n.none) return '<p class="note">' + esc(n.none) + '</p>';
    var one = n.basis === 'columns' ? ['column total is', 'column totals are'] : ['metric is', 'metrics are'], h = '';
    var moved = n.rows.length + n.other.length, solo = (n.added || []).map(function (m: any) { return '<tr><td><b translate="no">' + esc(m.name) + '</b> <span class="note">· new</span></td><td class="so" data-l="Published">–</td><td class="so" data-l="This draft">' + esc(m.value || '–') + '</td><td class="so"></td></tr>'; })
      .concat((n.removed || []).map(function (m: any) { return '<tr><td><b translate="no">' + esc(m.name) + '</b> <span class="note">· removed</span></td><td class="so" data-l="Published">–</td><td class="so" data-l="This draft">–</td><td class="so"></td></tr>'; })).join('');
    if (n.basis === 'columns') h += '<p class="note">The report declares no metrics. These are the totals of its columns.</p>';
    if (n.rows.length || solo) h += '<table class="t rv">' + RV_HEAD + '<tbody>' + numberRows(n.rows) + solo + '</tbody></table>';
    if (!moved && n.same) h += '<p><b>No number changed.</b> ' + plural(n.same, one[0], one[1]) + ' the same.</p>';
    else if (n.same) h += '<p class="note">' + plural(n.same, one[0], one[1]) + ' the same.</p>';
    else if (!moved) h += '<p class="note">No number could be compared.</p>';
    if (n.other.length) h += '<h4>Different, but not touched by this change</h4><table class="t rv">' + RV_HEAD + '<tbody>' + numberRows(n.other) + '</tbody></table>';
    if (n.more) h += '<p class="note">and ' + n.more + ' more</p>';
    (n.notes || []).slice(0, 8).forEach(function (x: any) { h += '<p class="note">' + esc(x) + '</p>'; });
    var at = n.readAt || [];
    if (at[0] && at[1] && Math.abs(at[0] - at[1]) > 60000) h += '<p class="note">The published data was read on ' + esc(whenText(at[0])) + ', this draft on ' + esc(whenText(at[1])) + '.' + (moved ? ' Part of a difference may come from the source.' : '') + '</p>';
    return h;
  }
  function changeGroups(ds: any) {
    var heavy = ds.filter(function (d: any) { return d.level === 'second'; }), light = ds.filter(function (d: any) { return d.level !== 'second'; });
    return (heavy.length ? '<h4 class="rv-warn">Check carefully: this change can alter numbers</h4>' + changesList(heavy) : '') + (light.length ? '<h4>Appearance only</h4>' + changesList(light) : '');
  }
  /** A new report: each query with its connection and its SQL. */
  function readsHtml(ds: any) {
    var names: Dict = {}; ds.forEach(function (q: any) { if (q.connection) names[q.connection] = 1; });
    return ds.length ? '<h4>What it reads</h4>' + (Object.keys(names).length ? '<p style="margin:4px 0"><span>Connections:</span> <b translate="no">' + esc(Object.keys(names).join(', ')) + '</b></p>' : '')
      + ds.map(function (q: any) { return !q.text ? '<p style="margin:4px 0"><span>Query</span> <code translate="no">' + esc(q.query) + '</code> · <span class="note">reads everything the connection returns</span></p>'
        : '<details class="rv-sql"><summary>Query <code translate="no">' + esc(q.query) + '</code></summary><pre translate="no">' + esc(q.text) + '</pre></details>'; }).join('') : '';
  }
  /** Sent with the git command (gitpush.js): with which token, from which commit. A token can be in the hands of a script or an AI, and what git says about
   *  a commit is not checked: the token is named, an author never. The address of the link is shown, because the sender chose it. */
  function sourceHtml(s: any) {
    if (!s) return '';
    var by = s.token ? 'with the token <span translate="no" style="overflow-wrap:anywhere">“' + esc(s.token) + '”</span>' : ''; if (!s.commit) return by;
    var id = '<code translate="no">' + esc(s.commit.slice(0, 7)) + '</code>', link = /^https:\/\/([^\s"'<>\/]+)\/[^\s"'<>]+$/.exec(s.url || '');
    return (by ? by + ' · ' : '') + 'from git, commit ' + (link ? '<a href="' + esc(s.url) + '" target="_blank" rel="noopener noreferrer" title="' + esc(s.url) + '">' + id + '</a> <span translate="no" style="overflow-wrap:anywhere">(' + esc(link[1]) + ')</span>' : id)
      + (s.branch ? ' on <span translate="no" style="overflow-wrap:anywhere">' + esc(s.branch) + '</span>' : '') + (s.changed ? ' <span class="badge b-warn" title="The files that were sent are not the same as in this commit">with uncommitted changes</span>' : '');
  }
  /** The whole summary. `edit` = with a box for the reason when nobody gave one. */
  function reviewHtml(x: any, edit?: boolean) {
    var a = x.approval, h = '<p class="note"><b translate="no">' + esc(x.v) + '</b> · sent by <span translate="no">' + esc(x.sender) + '</span>' + (x.ai ? ' via AI' : '') + ' · ' + esc(whenText(x.at)) + (x.source ? ' · ' + sourceHtml(x.source) : '') + '</p>';
    if (a.ask) h += '<div class="callout loi"><b>Changes requested by <span translate="no">' + esc(a.ask.by) + '</span></b><p style="margin:6px 0 0;overflow-wrap:anywhere" translate="no">' + esc(a.ask.reason) + '</p><p style="margin:6px 0 0">This draft cannot be published. Send a corrected version.</p></div>';
    h += '<h4>Why</h4>' + (x.why ? '<p style="overflow-wrap:anywhere;margin:4px 0"><span translate="no">“' + esc(x.why) + '”</span> <span class="note">' + (x.whyBy ? 'written by <span translate="no">' + esc(x.whyBy) + '</span>' : { commit: 'commit message, sent with the token', token: 'sent with the token', ai: 'sent via AI' }[x.whyFrom as 'commit'] || 'written by the sender') + '</span></p>'
      : '<p class="note">No reason given.</p>' + (edit ? '<div class="field"><input class="btn" style="width:100%;box-sizing:border-box;cursor:text" id="rvWhy" maxlength="280" aria-label="Reason for the change" placeholder="Why is this change made?"></div>' : ''));
    if (x.noData) h += '<div class="callout"><b>This app declares no data source.</b><p style="margin:6px 0 0">Dixi does not refresh or check the figures in it. If the page shows real figures, ask where they come from before you publish.</p></div>';
    if ((x.blocked || []).length) h += '<div class="callout"><b>' + (x.opensLater ? 'This report uses other addresses.' : x.noData ? 'This app uses other addresses, and Dixi blocks them.' : 'This page uses other addresses, and Dixi blocks them.') + '</b><p style="margin:6px 0 0;overflow-wrap:anywhere" translate="no">' + esc(x.blocked.join(', ')) + '</p><p style="margin:6px 0 0">' + (x.opensLater
      ? 'Dixi blocks them in the draft, but not after publishing, because a person uploaded this package. The page could then send the data of the report there. Publish it only if you trust these addresses, or ask the sender to put everything into the page.'
      : 'Try the draft: parts of it may not work. Ask the sender to put everything into the page, or let an admin allow an address with ✎ after publishing.') + '</p></div>';
    if (x.error) h += '<div class="callout loi">' + esc(x.error) + '</div>';
    else if (x.isNew) h += '<p class="note">' + (x.noData ? 'This is a new app.' : 'This is a new report.') + ' Only the sender and the admins can open the draft.</p>' + readsHtml(x.reads || []);
    else if (x.converted) h += '<h4 class="rv-warn">Check carefully: this change can alter numbers</h4><p class="note">The published report is an uploaded file. This draft replaces it with a report that Dixi refreshes.</p>';
    else h += x.changes.length ? changeGroups(x.changes) : '<p>Nothing changed compared with the published version.</p>';
    if (!x.isNew) h += '<h4>Numbers</h4><div id="rvNums">' + numbersHtml(x.numbers) + '</div>';
    if (a.ok) h += '<div class="callout info">Approved by <b translate="no">' + esc(a.ok.by) + '</b> · ' + esc(whenText(a.ok.at)) + '</div>';
    else if (a.needed && !a.ask && !a.mayApprove) h += '<div class="callout"><b>' + (a.mine ? 'Someone other than you must approve this' : 'The report owner or an admin must approve this') + '</b><p style="margin:6px 0 0">' + (a.who.length ? '<span translate="no">' + esc(a.who.join(', ')) + '</span>' : 'No other person can approve it yet. An admin can make someone the report owner.') + '</p></div>';
    return h;
  }
  /** The page of a draft: the same summary for people who cannot publish, with the buttons of an approver. */
  function drawReview(r: any) {
    var id = r.id.replace(/-preview$/, ''), tag = id + '|' + (r.draftV || '') + '|' + r.phase + '|' + r.builtAt + '|' + (r.approval || '');
    var put = function (html: string) { var box = $('#rvBox'); if (box && S.cur === r.id) box.innerHTML = html; };
    var show = function (x: any) {
      var a = x.approval, may = a.on && a.mayApprove && !a.ask && x.level === 'second';
      put('<h3>What this draft changes</h3>' + reviewHtml(x) + (may ? '<div class="actions">' + (a.needed && !a.mayPublish ? '<button class="btn primary" data-rvok="' + esc(id) + '">Approve</button>' : '') + '<button class="btn" data-rvask="' + esc(id) + '">Request changes…</button></div>' : ''));
    };
    if (S.rv && S.rv.tag === tag) return show(S.rv.x);
    var keep = function (x: any) { S.rv = { tag: tag, x: x }; show(x); }, fail = function (e: any) { put('<h3>What this draft changes</h3><div class="callout loi">' + esc(e.message) + '</div>'); };
    loadReview(id).then(function (x: any) {
      show(x);
      if (x.numbers && x.numbers.wait && r.phase === 'san-sang') return loadReview(id, true).then(keep);       // the figures take a moment: the list is there first
      if (!(x.numbers && x.numbers.wait)) keep(x);
    }).catch(fail);
  }
  function approveDraft(id: any) {
    var x = S.rv && S.rv.x; if (!x || x.id !== id) return;
    post('_pkg_approve', { id: id, v: x.seen.v, base: x.seen.base }).then(function (k: any) { toast(k.message); S.rv = null; S.sig = ''; return load(); }).catch(function (err: any) { S.rv = null; toast(err.message, true); S.sig = ''; load(); });
  }
  function askForChanges(id: any, seen?: any) {
    seen = seen || (S.rv && S.rv.x && S.rv.x.id === id ? S.rv.x.seen : null); if (!seen) return;
    var b: Dict = { id: id, v: seen.v, base: seen.base };
    confirmBox('<h3>Request changes?</h3><p class="note">The draft cannot be published until a new version is sent. The sender and their AI assistant can read the reason.</p><div class="field"><label for="rvReason">What should change</label><textarea class="btn" id="rvReason" rows="4" maxlength="1000" style="width:100%;box-sizing:border-box;cursor:text;font:inherit;text-align:left;white-space:pre-wrap"></textarea></div>', function () {
      post('_pkg_request_changes', b).then(function (k: any) { toast(k.message); S.rv = null; S.sig = ''; return load(); }).catch(function (err: any) { toast(err.message, true); });
    }, 'Request changes');
    $('#mYes').disabled = true;
    $('#rvReason').oninput = function () { b.reason = this.value; $('#mYes').disabled = this.value.trim().length < 5; };
    $('#rvReason').focus();
  }

  /** Settings → Approvals. */
  function drawApprovals() {
    var draw = function (j: any) {
      var box = $('#apCard'); if (!box) return;
      var last = j.log[0];
      box.innerHTML = '<h3>Approvals</h3><label class="check"><input type="checkbox" id="apOn"' + (j.on ? ' checked' : '') + '> <span><b>Changes that can alter numbers need a second person</b></span></label>'
        + '<p class="note">The second person is the report owner or an admin, other than whoever sent the draft. New reports, appearance changes and going back to a published version need one person.</p>'
        + (j.alone.length ? '<div class="callout"><b>' + (j.alone.length === 1 ? 'One report has no second person' : j.alone.length + ' reports have no second person') + '</b><p style="margin:6px 0 0" translate="no">' + j.alone.slice(0, 12).map(function (r: any) { return esc(r.code + ' ' + r.title); }).join(', ') + (j.alone.length > 12 ? ', …' : '') + '</p><p style="margin:6px 0 0">Add a report owner or another admin, or nobody can approve what the only person in charge sends.</p></div>' : '')
        + (last ? '<p class="note">' + (last.on ? 'Turned on' : 'Turned off') + ' by <span translate="no">' + esc(last.by) + '</span> · ' + esc(whenText(last.at)) + '</p>' : '');
      $('#apOn').onchange = function () {
        var on = this.checked, go = function () { post('_approvals', { on: on }).then(function (k: any) { toast(on ? 'Approvals turned on.' : 'Approvals turned off.'); draw(k); S.sig = ''; return load(); }).catch(function (err: any) { toast(err.message, true); draw(j); }); };
        if (on) return go();
        confirmBox('<h3>Turn off approvals?</h3><p class="note">One person can then publish changes that alter numbers, also changes they sent themselves.</p>', go, 'Turn off', 'Cancel', function () { draw(j); });
      };
    };
    fetch('_approvals').then(readJson).then(function (j: any) { if (j.log) draw(j); }).catch(function () { /* the card stays on Loading */ });
  }
