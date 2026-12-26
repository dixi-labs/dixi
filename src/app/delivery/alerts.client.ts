// alerts.client.ts — the «Alerts» card in a report's Schedule tab, for admins (server side: alerts.js).
// The cockpit calls DIXI_ALERTS.render(reportId, element) when it draws the tab. UI text is English (i18n layer on top).
(function () {
  'use strict';
  var S: Dict = {};               // report id → { d, edit, msg, bad, now }
  var OPS = [['below', 'is below'], ['above', 'is above'], ['drop', 'drops by at least'], ['rise', 'rises by at least']];
  var FNS = [['sum', 'Sum of'], ['avg', 'Average of'], ['min', 'Lowest'], ['max', 'Highest'], ['distinct', 'Number of different'], ['count', 'Number of rows']];
  var SV: Record<string, string> = { slack: 'Slack', teams: 'Teams' };
  var REP = [['once', 'Once, until it is back to normal'], ['day', 'Every day while it lasts']];
  function esc(v: any) { return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c as '&']; }); }
  function getJson(r: any) { return r.json().then(function (j: any) { if (!r.ok) throw new Error(j.error || ('HTTP ' + r.status)); return j; }); }
  function post(p: string, b: any) { return fetch('_alerts/' + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) }).then(getJson); }
  function when(ms: any) { return ms ? new Date(ms).toLocaleString('en-GB', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : ''; }
  function $(id: any) { return document.getElementById(id); }
  function pick(id: string, opts: any, val: any, label: string) { return '<select class="sel" style="width:auto;max-width:100%" id="' + id + '" aria-label="' + esc(label) + '">' + opts.map(function (o: any) { return '<option value="' + esc(o[0]) + '"' + (String(o[0]) === String(val) ? ' selected' : '') + '>' + esc(o[1]) + '</option>'; }).join('') + '</select>'; }
  function load(id: any) {
    return fetch('_alerts?report=' + encodeURIComponent(id), { cache: 'no-store' }).then(getJson)
      .then(function (d: any) { S[id] = Object.assign(S[id] || {}, { d: d, err: '' }); paint(id); })
      .catch(function (e: any) { S[id] = { err: e.message }; paint(id); });
  }
  function setOf(c: any, name: any) { return c.d.datasets.filter(function (s: any) { return s.name === name; })[0] || c.d.datasets[0]; }
  function metric(c: any, id: any) { return c.d.metrics.filter(function (m: any) { return m.id === id; })[0]; }
  /** A new alert starts on the latest day or month of the data: a sum over two years is never what is meant. */
  function latest(c: any, name: any) { var s = setOf(c, name), d = s && s.columns.filter(function (k: any) { return k.date && k.many > 1; })[0]; var w: Dict = {}; if (d) w[d.name] = '@latest'; return w; }
  function fresh(c: any) {
    var m = c.d.metrics[0], s = m ? m.dataset : (c.d.datasets[0] || {}).name, to = c.d.lastTo || (c.d.bots[0] ? { bot: c.d.bots[0].id, chatId: '', topicId: '' } : { hook: (c.d.hooks[0] || {}).id });
    return { metric: m ? m.id : '', dataset: s, fn: 'sum', column: '', where: latest(c, s), op: m && m.good === 'down' ? 'above' : 'below', limit: '', repeat: 'once', to: Object.assign({}, to), name: '' };
  }

  function form(c: any) {
    var e = c.edit, d = c.d, s = setOf(c, e.dataset), m = e.metric ? metric(c, e.metric) : null;
    var dates = s.columns.filter(function (k: any) { return k.date && k.many > 1; }), rest = s.columns.filter(function (k: any) { return !k.num && dates.indexOf(k) < 0; });
    var fixed = Object.keys(e.where).filter(function (k) { return e.where[k] !== '@latest'; })[0] || e.fcol || '', late = dates.filter(function (k: any) { return e.where[k.name] === '@latest'; })[0];
    var last = late && late.values.length ? String(late.values[late.values.length - 1]) : '', months = !!last && late.values.every(function (v: any) { return /^\d{4}-\d{2}(-01.*)?$/.test(String(v)); });
    var running = months && last.slice(0, 7) === new Date().toISOString().slice(0, 7);
    var pct = e.op === 'drop' || e.op === 'rise', unit = pct ? '% from the previous day' : m && m.format === 'pct' ? '%' : (m && window.DixiLook.UNIT_NAME[m.format]) || '';
    var h = '<div class="card" style="margin:10px 0 0;background:var(--surface-2)">'
      + '<div class="field"><label>Number</label><div class="actions" style="margin:0">'
      + pick('alNum', d.metrics.map(function (x: any) { return [x.id, x.name]; }).concat([['', d.metrics.length ? 'Another column…' : 'A column']]), e.metric, 'Number');
    if (!m) {
      h += (d.datasets.length > 1 ? pick('alSet', d.datasets.map(function (x: any) { return [x.name, 'in ' + x.name]; }), s.name, 'Dataset') : '') + pick('alFn', FNS, e.fn, 'Calculation');
      if (e.fn !== 'count') h += pick('alCol', [['', 'Select a column']].concat(s.columns.filter(function (k: any) { return k.num || e.fn === 'distinct'; }).map(function (k: any) { return [k.name, k.label]; })), e.column, 'Column');
    }
    h += '</div></div>';
    if (dates.length || rest.length) {
      h += '<div class="field"><label>Rows</label><div class="actions" style="margin:0">'
        + (dates.length ? pick('alLate', dates.map(function (k: any) { return [k.name, 'Latest ' + k.label + ' only']; }).concat([['', 'All dates']]), late ? late.name : '', 'Dates') : '')
        + (rest.length ? pick('alFcol', [['', 'All rows']].concat(rest.map(function (k: any) { return [k.name, 'Only where ' + k.label + ' is']; })), fixed, 'Filter') : '')
        + (fixed ? '<input class="btn" id="alFval" list="alVals" style="text-align:left" aria-label="Value" placeholder="value" value="' + esc(e.where[fixed] || '') + '"><datalist id="alVals">'
          + ((s.columns.filter(function (k: any) { return k.name === fixed; })[0] || {}).values || []).map(function (v: any) { return '<option value="' + esc(v) + '">'; }).join('') + '</datalist>' : '') + '</div>'
        + (running ? '<p class="note">The latest month is not over yet, so its total is still growing. A “below” limit on it alerts at the start of every month.</p>' : '') + '</div>';
    }
    h += '<div class="field"><label>Alert when it</label><div class="actions" style="margin:0">' + pick('alOp', OPS, e.op, 'Condition')
      + '<input class="btn" id="alLimit" inputmode="decimal" style="width:140px;text-align:left" aria-label="Limit" value="' + esc(e.limit) + '">' + (unit ? '<span class="note">' + unit + '</span>' : '')
      + '<span class="note" id="alNow">' + esc(c.now || '') + '</span></div></div>'
      + '<div class="field"><label for="alRep">Send</label><div class="actions" style="margin:0">' + pick('alRep', REP, e.repeat, 'How often') + '</div></div>'
      + '<div class="field"><label>To</label><div class="actions" style="margin:0">' + pick('alBot', d.bots.map(function (b: any) { return [b.id, 'Telegram · ' + b.name]; }).concat(d.hooks.map(function (k: any) { return ['hook:' + k.id, SV[k.kind] + ' · ' + k.name]; })), e.to.hook ? 'hook:' + e.to.hook : e.to.bot, 'Channel')
      + (e.to.hook ? '' : '<input class="btn" id="alChat" style="width:190px;text-align:left" aria-label="Chat ID" placeholder="Chat ID, e.g. -100123…" value="' + esc(e.to.chatId || '') + '">'
      + '<input class="btn" id="alTopic" style="width:150px;text-align:left" aria-label="Topic ID" placeholder="Topic ID (optional)" value="' + esc(e.to.topicId) + '">') + '</div></div>'
      + '<div class="field"><label for="alName">Name (optional)</label><input class="btn" id="alName" maxlength="80" style="text-align:left" placeholder="First line of the message" value="' + esc(e.name) + '"></div>'
      + '<div class="actions"><button class="btn primary" data-al="save">Save</button><button class="btn" data-al="test">Send test</button><button class="btn" data-al="cancel">Cancel</button></div></div>';
    return h;
  }
  function paint(id: any) {
    var el = $('paneAlerts'); if (!el || el.getAttribute('data-al-id') !== id) return;
    var c = S[id], head = '<div class="card"><h3>Alerts</h3>';
    if (!c || (!c.d && !c.err)) { el.innerHTML = head + '<p class="note">Loading…</p></div>'; return; }
    if (c.err) { el.innerHTML = head + '<p class="note">' + esc(c.err) + '</p></div>'; return; }
    var d = c.d, h = head + '<p class="note" style="margin-top:0">Sends a message to Telegram, Slack or Teams when a number crosses a limit. Checked after every refresh.'
      + (d.rls ? ' <b>This report limits rows per person; an alert uses the total of all rows.</b>' : '') + '</p>';
    if (d.alerts.length) {
      h += '<div style="overflow-x:auto"><table class="t"><thead><tr><th>Alert</th><th>Now</th><th>Last sent</th><th></th></tr></thead><tbody>' + d.alerts.map(function (a: any) {
        return '<tr' + (a.enabled ? '' : ' class="dim"') + '><td>' + esc(a.name) + (a.enabled ? '' : ' <span class="badge b-mute">Paused</span>') + (!a.auto ? '<div class="note">' + esc(a.condition) + '</div>' : '')
          + (a.error ? '<div class="note" style="color:var(--err)">' + esc(a.error) + '</div>' : '') + '</td>'
          + '<td>' + (a.now ? esc(a.now) : '–') + (a.over ? ' <span class="badge b-warn">Over the limit</span>' : '') + '</td><td>' + (a.toldAt ? esc(when(a.toldAt)) : '<span class="note">Not sent</span>') + '</td>'
          + '<td style="white-space:nowrap;text-align:right"><button class="btn sm" data-al="edit" data-id="' + a.id + '">Edit</button> <button class="btn sm" data-al="toggle" data-id="' + a.id + '">' + (a.enabled ? 'Pause' : 'Resume') + '</button> '
          + '<button class="x-sm" data-al="del" data-id="' + a.id + '" aria-label="Delete">×</button></td></tr>';
      }).join('') + '</tbody></table></div>';
    }
    if (c.edit) h += form(c);
    else if (!d.datasets.length) h += '<p class="note">' + esc(d.note) + '</p>';
    else if (!d.bots.length && !d.hooks.length) h += '<p class="note">Add a Telegram bot, or a Slack or Teams channel, under <b>Channels</b> first.</p>';
    else h += '<div class="actions" style="margin-top:8px"><button class="btn" data-al="new">+ Add alert</button></div>';
    if (c.msg) h += '<p class="note" role="status" style="color:' + (c.bad ? 'var(--err)' : 'var(--ok)') + '">' + esc(c.msg) + '</p>';
    el.innerHTML = h + '</div>';
  }
  /** What is typed → the working copy: the drawer may redraw at any time. */
  function keep(c: any) {
    var e = c.edit, g = function (id: string, old: any) { var x = $(id); return x ? x.value : old; };
    e.metric = g('alNum', e.metric);
    var m = metric(c, e.metric), set = m ? m.dataset : g('alSet', e.dataset);
    if (set !== e.dataset) { e.dataset = set; e.column = ''; e.fcol = ''; e.where = latest(c, set); }
    else {
      var w: Dict = {}, late = g('alLate', ''), f = g('alFcol', ''), v = g('alFval', '');
      if (late) w[late] = '@latest';
      if (f && $('alFval') && f === e.fcolShown) w[f] = v;
      e.where = w; e.fcol = f;
    }
    e.fn = g('alFn', e.fn); e.column = g('alCol', e.column); e.op = g('alOp', e.op); e.limit = g('alLimit', e.limit); e.repeat = g('alRep', e.repeat); e.name = g('alName', e.name);
    var to = g('alBot', e.to.hook ? 'hook:' + e.to.hook : e.to.bot) || '';
    e.to = to.indexOf('hook:') === 0 ? { hook: to.slice(5) } : { bot: to, chatId: g('alChat', e.to.chatId || ''), topicId: g('alTopic', e.to.topicId || '') };
  }
  /** «1,200,000» and «12%» are how people write numbers; a share is stored as a fraction. */
  function body(id: any, c: any) {
    var e = c.edit, m = metric(c, e.metric), t = String(e.limit).replace(/[\s,%]/g, ''), n: any = t === '' ? '' : Number(t), w: Dict = {};
    if (n !== '' && m && m.format === 'pct' && (e.op === 'above' || e.op === 'below')) n = Math.round(n * 1e8) / 1e10;
    Object.keys(e.where).forEach(function (k) { if (e.where[k] !== '') w[k] = e.where[k]; });
    return { id: e.id, report: id, metric: e.metric, dataset: e.dataset, fn: e.fn, column: e.column, where: w, op: e.op, limit: n, repeat: e.repeat, name: e.name, to: e.to, enabled: e.enabled };
  }
  var clock = 0;
  function now(id: any) {                                   // the current value next to the limit, so that the limit can be judged
    clearTimeout(clock);
    clock = setTimeout(function () {
      var c = S[id]; if (!c || !c.edit) return;
      var b = body(id, c), empty = b.limit === '' || isNaN(b.limit); if (empty) b.limit = 1;
      post('try', b).then(function (r: any) { c.now = 'Now: ' + r.value + (empty || r.over === null ? '' : r.over ? ' (would alert)' : ' (within the limit)'); }, function () { c.now = ''; })
        .then(function () { var x = $('alNow'); if (x) x.textContent = c.now; });
    }, 350);
  }
  function wire(el: any) {
    var id = function () { return el.getAttribute('data-al-id'); };
    el.addEventListener('input', function () { var c = S[id()]; if (c && c.edit) { c.edit.fcolShown = c.edit.fcol || Object.keys(c.edit.where).filter(function (k) { return c.edit.where[k] !== '@latest'; })[0] || ''; keep(c); now(id()); } });
    el.addEventListener('change', function (ev: any) { var c = S[id()]; if (c && c.edit && ev.target.tagName === 'SELECT') { paint(id()); var x = $(ev.target.id); if (x) x.focus(); now(id()); } });
    el.addEventListener('click', function (ev: any) {
      var b = ev.target.closest('[data-al]'); if (!b) return;
      var r = id(), c = S[r], k = b.getAttribute('data-al'), a = c.d.alerts.filter(function (x: any) { return x.id === b.getAttribute('data-id'); })[0];
      var say = function (msg: any, bad: boolean) { c.msg = msg; c.bad = !!bad; paint(r); }, bad = function (e: any) { say(e.message, true); };
      if (k === 'new') { c.edit = fresh(c); c.msg = ''; c.now = ''; paint(r); return now(r); }
      if (k === 'cancel') { c.edit = null; c.msg = ''; return paint(r); }
      if (k === 'edit') {
        var m = metric(c, a.metric), share = m && m.format === 'pct' && (a.op === 'above' || a.op === 'below');
        c.edit = { id: a.id, metric: a.metric || '', dataset: a.dataset, fn: a.fn || 'sum', column: a.column || '', where: Object.assign({}, a.where), op: a.op, limit: String(share ? Math.round(a.limit * 1e10) / 1e8 : a.limit), repeat: a.repeat, name: a.auto ? '' : a.name, to: Object.assign({}, a.to), enabled: a.enabled };
        c.msg = ''; c.now = ''; paint(r); return now(r);
      }
      if (k === 'save') return post('save', body(r, c)).then(function () { c.edit = null; c.msg = 'Saved.'; c.bad = false; return load(r); }).catch(bad);
      if (k === 'test') { b.disabled = true; b.textContent = 'Sending…'; return post('test', body(r, c)).then(function (x: any) { say(x.ok ? 'Test message sent.' : x.error, !x.ok); }).catch(bad); }
      if (k === 'toggle') return post('toggle', { id: a.id, enabled: !a.enabled }).then(function () { return load(r); }).catch(bad);
      if (k === 'del') { if (!window.confirm('Delete the alert "' + a.name + '"?')) return; return post('delete', { id: a.id }).then(function () { c.msg = ''; return load(r); }).catch(bad); }
    });
  }
  function render(id: any, el: any) {
    el.setAttribute('data-al-id', id);
    if (!el.getAttribute('data-al-wired')) { el.setAttribute('data-al-wired', '1'); wire(el); }
    if (!S[id] || !S[id].d) load(id);
    paint(id);
  }
  window.DIXI_ALERTS = { render: render };
})();
