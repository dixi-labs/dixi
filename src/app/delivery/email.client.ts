// email.client.ts — «Email this report» card in a report's Schedule tab (server side: email.js).
// The cockpit calls DIXI_EMAIL.render(reportId, element) when it draws the tab. UI text is English (i18n layer on top).
(function () {
  'use strict';
  var S: Dict = {};               // report id → { d, edit, msg, bad }
  var WHEN = [['refresh', 'After every refresh'], ['daily', 'Every day'], ['weekdays', 'Monday to Friday'], ['weekly', 'Every week'], ['monthly', 'Every month']];
  var WHAT = [['link', 'Link only'], ['xlsx', 'Link + data (Excel)'], ['html', 'Link + report file (.html)']];
  var DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  function esc(v: any) { return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c as '&']; }); }
  function getJson(r: any) { return r.json().then(function (j: any) { if (!r.ok) throw new Error(j.error || ('HTTP ' + r.status)); return j; }); }
  function post(p: string, b: any) { return fetch(p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) }).then(getJson); }
  function timeText(ms: any) { return ms ? new Date(ms).toLocaleString('en-GB', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : ''; }
  function groupName(c: any, id: any) { var g = (c.d.groups || []).filter(function (x: any) { return x.id === id; })[0]; return g ? g.ten : id; }
  function when(j: any) {
    if (j.repeat === 'refresh') return 'After every refresh';
    var t = ' at ' + j.time;
    if (j.repeat === 'weekly') return 'Every ' + (j.weekdays || []).map(function (n: any) { return DOW[n]; }).join(', ') + t;
    if (j.repeat === 'monthly') return 'Day ' + j.monthDay + ' of every month' + t;
    return (j.repeat === 'weekdays' ? 'Monday to Friday' : 'Every day') + t;
  }
  function load(id: any) {
    return fetch('_email/jobs?report=' + encodeURIComponent(id), { cache: 'no-store' }).then(getJson)
      .then(function (d: any) { S[id] = Object.assign(S[id] || {}, { d: d }); paint(id); })
      .catch(function (e: any) { S[id] = { err: e.message }; paint(id); });
  }
  function selectHtml(id: string, opts: any, val: any) { return '<select class="sel" id="' + id + '">' + opts.map(function (o: any) { return '<option value="' + o[0] + '"' + (o[0] === val ? ' selected' : '') + '>' + esc(o[1]) + '</option>'; }).join('') + '</select>'; }
  function paint(id: any) {
    var el = document.getElementById('paneEmail');
    if (!el || el.getAttribute('data-em-id') !== id) return;
    var c = S[id];
    if (!c || (!c.d && !c.err)) { el.innerHTML = '<div class="card"><h3>Email this report</h3><p class="note">Loading…</p></div>'; return; }
    if (c.err) { el.innerHTML = '<div class="card"><h3>Email this report</h3><p class="note">' + esc(c.err) + '</p></div>'; return; }
    var d = c.d, e = c.edit;
    var h = '<div class="card"><h3>Email this report</h3>'
      + (d.ready ? '<p class="note" style="margin-top:0">Sent from <b>' + esc(d.from) + '</b>, one message per recipient. Only users with view access to this report receive it. Reports with row-level security are always sent as a link.</p>'
        : '<div class="callout" style="background:var(--warn-soft);color:var(--warn)">Email is not set up on this server. An admin must add the SMTP settings (<code>DIXI_SMTP_*</code>) to <code>.env</code>. Schedules can be created in advance.</div>');
    if (d.jobs.length) {
      h += '<div style="overflow-x:auto"><table class="t"><thead><tr><th>To</th><th>Schedule</th><th>Content</th><th>Last sent</th><th></th></tr></thead><tbody>'
        + d.jobs.map(function (j: any) {
          var last = j.last ? (j.last.ok ? '<span class="badge b-ok">Sent ' + j.last.sent + '</span>' : '<span class="badge b-err">Failed</span>') + ' <span class="note">' + esc(timeText(j.last.at)) + '</span>'
            + (j.last.skipped ? '<div class="note">' + j.last.skipped + ' skipped (no access)</div>' : '') + (j.last.error ? '<div class="note" style="color:var(--err)">' + esc(j.last.error) + '</div>' : '') : '<span class="note">Not sent</span>';
          return '<tr' + (j.enabled ? '' : ' class="dim"') + '><td>' + j.to.map(function (g: any) { return esc(g.kieu === 'nhom' ? 'group ' + groupName(c, g.id) : g.id); }).join(', ') + '</td>'
            + '<td>' + esc(when(j)) + (j.enabled ? (j.next ? '<div class="note">next ' + esc(timeText(j.next)) + '</div>' : '') : ' <span class="badge b-mute">Paused</span>') + '</td>'
            + '<td>' + esc((WHAT.filter(function (w) { return w[0] === j.content; })[0] || WHAT[0])[1]) + '</td><td>' + last + '</td>'
            + '<td style="white-space:nowrap;text-align:right"><button class="btn sm" data-em="me" data-j="' + j.id + '" title="Send a test to yourself">Test</button> '
            + '<button class="btn sm" data-em="edit" data-j="' + j.id + '">Edit</button> <button class="btn sm" data-em="toggle" data-j="' + j.id + '">' + (j.enabled ? 'Pause' : 'Resume') + '</button> '
            + '<button class="x-sm" data-em="del" data-j="' + j.id + '" aria-label="Delete">×</button></td></tr>';
        }).join('') + '</tbody></table></div>';
    } else if (!e) h += '<p class="note">No scheduled emails for this report.</p>';
    if (e) {
      h += '<div class="card" style="margin:10px 0 0;background:var(--surface-2)"><div class="field"><label for="emTo">To</label>'
        + '<input class="btn" id="emTo" list="emToL" style="width:100%;text-align:left" placeholder="emails or group names, separated by commas" value="' + esc(e.toText || '') + '">'
        + '<datalist id="emToL">' + (d.groups || []).map(function (g: any) { return '<option value="' + esc(g.ten) + '">group</option>'; }).join('') + '</datalist></div>'
        + '<div class="actions" style="margin:8px 0">' + selectHtml('emWhen', WHEN, e.repeat || 'refresh')
        + (e.repeat && e.repeat !== 'refresh' ? '<input type="time" class="sel" id="emTime" value="' + esc(e.time || '08:00') + '">' : '')
        + (e.repeat === 'monthly' ? '<span class="note">day</span><input type="number" class="sel" id="emDom" min="1" max="31" style="width:70px" value="' + esc(e.monthDay || 1) + '">' : '')
        + selectHtml('emWhat', WHAT, e.content || 'link') + '</div>'
        + (e.repeat === 'weekly' ? '<div class="actions" style="margin:0 0 8px">' + DOW.map(function (n, i) {
          return '<label class="check"><input type="checkbox" data-emdow="' + i + '"' + ((e.weekdays || []).indexOf(i) >= 0 ? ' checked' : '') + '> ' + n + '</label>'; }).join('') + '</div>' : '')
        + '<div class="field"><label for="emNote">Note in the email (optional)</label><input class="btn" id="emNote" style="width:100%;text-align:left" maxlength="500" value="' + esc(e.note || '') + '"></div>'
        + '<div class="actions" style="margin-top:8px"><button class="btn primary" data-em="save">Save</button><button class="btn" data-em="cancel">Cancel</button></div></div>';
    } else h += '<div class="actions" style="margin-top:8px"><button class="btn" data-em="new">+ Schedule email</button></div>';
    if (c.msg) h += '<p class="note" style="color:' + (c.bad ? 'var(--err)' : 'var(--ok)') + '">' + esc(c.msg) + '</p>';
    el.innerHTML = h + '</div>';
  }
  function readForm(c: any) {
    var e = c.edit;
    e.toText = (document.getElementById('emTo') || {}).value || '';
    var w = document.getElementById('emWhen'); if (w) e.repeat = w.value;
    var t = document.getElementById('emTime'); if (t) e.time = t.value;
    var m = document.getElementById('emDom'); if (m) e.monthDay = Number(m.value) || 1;
    var x = document.getElementById('emWhat'); if (x) e.content = x.value;
    var n = document.getElementById('emNote'); if (n) e.note = n.value;
    var dows = [].slice.call(document.querySelectorAll('[data-emdow]')); if (dows.length) e.weekdays = dows.filter(function (i: any) { return i.checked; }).map(function (i: any) { return +i.getAttribute('data-emdow'); });
  }
  function wire(el: any) {
    // The drawer redraws every few seconds: keep what is being typed in the working copy, not only in the DOM.
    el.addEventListener('input', function () { var c = S[el.getAttribute('data-em-id')]; if (c && c.edit) readForm(c); });
    el.addEventListener('change', function (ev: any) {
      var id = el.getAttribute('data-em-id'), c = S[id];
      if (!c || !c.edit) return;
      if (ev.target.id === 'emWhen') { readForm(c); paint(id); }
    });
    el.addEventListener('click', function (ev: any) {
      var b = ev.target.closest('[data-em]'); if (!b) return;
      var id = el.getAttribute('data-em-id'), c = S[id], k = b.getAttribute('data-em'), jid = b.getAttribute('data-j');
      var job = jid ? c.d.jobs.filter(function (x: any) { return x.id === jid; })[0] : null;
      var say = function (msg: any, bad: boolean) { c.msg = msg; c.bad = !!bad; paint(id); };
      if (k === 'new') { c.edit = { repeat: 'refresh', content: 'link', time: '08:00', weekdays: [1] }; c.msg = ''; return paint(id); }
      if (k === 'cancel') { c.edit = null; return paint(id); }
      if (k === 'edit') {
        c.edit = Object.assign({}, job, { toText: job.to.map(function (g: any) { return g.kieu === 'nhom' ? groupName(c, g.id) : g.id; }).join(', ') });
        return paint(id);
      }
      if (k === 'save') {
        readForm(c);
        var gs = c.d.groups || [];
        var to = c.edit.toText.split(',').map(function (x: any) { return x.trim(); }).filter(Boolean).map(function (x: any) {
          var g = gs.filter(function (y: any) { return y.ten.toLowerCase() === x.toLowerCase() || y.id === x.toLowerCase(); })[0];
          return g ? { kieu: 'nhom', id: g.id } : { kieu: 'nguoi', id: x.toLowerCase() };
        });
        var body = Object.assign({}, c.edit, { report: id, to: to });
        return post('_email/job', body).then(function () { c.edit = null; c.msg = 'Saved.'; c.bad = false; return load(id); }).catch(function (er: any) { say(er.message, true); });
      }
      if (k === 'del') return post('_email/job/delete', { id: jid }).then(function () { c.msg = ''; return load(id); }).catch(function (er: any) { say(er.message, true); });
      if (k === 'toggle') return post('_email/job/toggle', { id: jid }).then(function () { return load(id); }).catch(function (er: any) { say(er.message, true); });
      if (k === 'me') {
        b.disabled = true; b.textContent = 'Sending…';
        return post('_email/job/send', { id: jid, toMe: true }).then(function (r: any) { say(r.ok ? 'Test email sent to your address.' : (r.error || 'Not sent.'), !r.ok); })
          .catch(function (er: any) { say(er.message, true); });
      }
    });
  }
  function render(id: any, el: any) {
    el.setAttribute('data-em-id', id);
    if (!el.getAttribute('data-em-wired')) { el.setAttribute('data-em-wired', '1'); wire(el); }
    if (!S[id] || !S[id].d) load(id); else paint(id);
    paint(id);
  }
  window.DIXI_EMAIL = { render: render };
})();
