/* Automation → Schedules, and the schedule rules shown everywhere else. Part of the cockpit page: see index.js. */
  var DOW_EN = ['', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  /** Four rules (daily / weekly / monthly / specific dates), also reads old schedules that only have freq/time.
   *  Returns exactly the shape the Schedule view uses. */
  function ruleOf(s: any) {
    s = s || {};
    if (s.daily || s.weekly || s.monthly || s.dates) {
      return {
        daily: s.daily || { enabled: false, time: s.time || '09:30' },
        weekly: s.weekly || { enabled: false, time: s.time || '09:30', dows: [1] },
        monthly: s.monthly || { enabled: false, time: s.time || '09:30', doms: [1] },
        dates: s.dates || { enabled: false, time: s.time || '09:30', list: [] },
      };
    }
    var t = s.time || '09:30';
    var on = s.enabled !== false;
    return {
      daily: { enabled: on && s.freq !== 'weekly' && s.freq !== 'monthly', time: t },
      weekly: { enabled: on && s.freq === 'weekly', time: t, dows: (s.dows && s.dows.length ? s.dows : [Number(s.dow) || 1]) },
      monthly: { enabled: on && s.freq === 'monthly', time: t, doms: (s.doms && s.doms.length ? s.doms : [1]) },
      dates: { enabled: false, time: t, list: [] },
    };
  }
  /** Options of a period picker. A day with several versions becomes a group: pick the day, then the time. */
  function periodPicker(ps: any, act: any) {
    var out = '', i = 0, o = function (p: any, label: any) { return '<option value="' + esc(p.date) + '"' + (p.date === act ? ' selected' : '') + '>' + esc(label) + '</option>'; };
    while (i < ps.length) {
      var j = i; while (j < ps.length && ps[j].day === ps[i].day) j++;
      if (j - i === 1) out += o(ps[i], fmtD(ps[i].date));
      else out += '<optgroup label="' + esc(fmtD(ps[i].day)) + '">' + ps.slice(i, j).map(function (p: any) { return o(p, fmtD(p.day).slice(0, 5) + ' · ' + p.ten); }).join('') + '</optgroup>';
      i = j;
    }
    return out;
  }
  /** Today in the browser as 'YYYY-MM-DD' (same clock the rest of this view uses for «next run»). */
  function todayIso() {
    var n = new Date();
    return n.getFullYear() + '-' + ('0' + (n.getMonth() + 1)).slice(-2) + '-' + ('0' + n.getDate()).slice(-2);
  }
  /** "31/12/2026, 05/01/2027 +3 more" — short enough for a table cell. */
  function describeDays(list: any) {
    list = list || [];
    var head = list.slice(0, 3).map(fmtD).join(', ');
    return list.length > 3 ? head + ' +' + (list.length - 3) + ' more' : head;
  }
  /** Time boxes of one schedule rule: one by default, «+ Add a time» for several runs a day. */
  function timeInputs(k: any, ds: any) {
    return ds.map(function (g: any) {
      return '<span class="gio"><input type="time" step="60" data-gio="' + k + '" value="' + esc(g) + '" aria-label="Run time for the ' + k.toLowerCase() + ' schedule">'
        + (ds.length > 1 ? '<button type="button" data-giobot="' + k + '" aria-label="Remove this time">\u00d7</button>' : '') + '</span>';
    }).join('') + (ds.length < 12 ? '<button type="button" class="btn sm" data-giothem="' + k + '">+ Add time</button>' : '');
  }
  function readTimes(k: string) { return $$('#sch' + k + 'Times input[data-gio]').map(function (i) { return i.value; }).filter(Boolean); }
  /** «Keep every run» only matters when a day has several. */
  function syncKeep() {
    var n = Math.max.apply(null, ['Daily', 'Weekly', 'Monthly', 'Dates'].map(function (k) { return $('#sch' + k + 'En') && $('#sch' + k + 'En').checked ? readTimes(k).length : 0; }));
    var snap = (rep(S.cur) || {}).snap;
    if ($('#schKeep')) $('#schKeep').hidden = n < 2 || !snap;
    if ($('#schLast')) $('#schLast').hidden = n < 2 || !!snap;
  }
  /** Chips for the specific-dates rule. The chips ARE the list: Save reads them back from data-date. */
  function dayChips(list: any) {
    var hom = todayIso();
    list = (list || []).slice().sort();
    if (!list.length) return '<span class="note" id="schDateEmpty">No dates.</span>';
    return list.map(function (x: any) {
      return '<span class="pill" data-date="' + esc(x) + '"' + (x < hom ? ' style="opacity:.55" title="Past date, removed on save"' : '') + '>'
        + esc(fmtD(x)) + '<button type="button" data-schdatedel aria-label="Remove date">\u00d7</button></span>';
    }).join('');
  }
  function timesOf(l: any) { return (l.times && l.times.length ? l.times : [l.time]).join(', '); }
  /** "daily at 09:30 · monthly on day 1 at 06:00" — lists EVERY enabled rule. */
  function describeSchedule(s: any) {
    var L = ruleOf(s), out: any[] = [];
    if (L.daily.enabled) out.push('daily at ' + timesOf(L.daily));
    if (L.weekly.enabled) out.push('weekly on ' + (L.weekly.dows || [1]).map(function (n: any) { return DOW_EN[n]; }).join(', ') + ' at ' + timesOf(L.weekly));
    if (L.monthly.enabled) out.push('monthly on day ' + (L.monthly.doms || [1]).join(', ') + ' at ' + timesOf(L.monthly));
    if (L.dates.enabled) out.push('on ' + describeDays(L.dates.list) + ' at ' + timesOf(L.dates));
    return out.length ? out.join(' \u00b7 ') : 'paused';
  }
  /** "09:30 on 19/11" — the next run, worked out by the server (the same rules the scheduler uses, on its clock). */
  function nextRunOf(r: any) {
    return r.next ? r.next.time + ' on ' + fmtDM(r.next.date) : 'paused';
  }
  /** Schedule status of ONE report, from today's runs as the scheduler sees them.
   *  This is what answers «late or not»: a report that only runs on Fridays still has
   *  on-time data on Tuesday morning even if it is three days old — data age is NOT the yardstick. */
  function scheduleState(r: any) {
    if (!r.sched) return { cls: 'b-mute', chu: 'not scheduled', ghi: 'uploaded manually' };
    if (!r.sched.enabled) return { cls: 'b-mute', chu: 'paused', ghi: 'no rule is enabled' };
    if (r.phase === 'dang-dung') return { cls: 'b-ok', chu: 'running', ghi: r.step || '' };
    if (r.phase === 'cho-dung') return { cls: 'b-warn', chu: 'queued', ghi: 'waiting for memory' };
    var ds = (r.slots || []).filter(function (x: any) { return x.st !== 'ahead' && x.st !== 'skipped'; });
    var countOf = function (st: string) { return ds.filter(function (x: any) { return x.st === st; }); };
    var timesOf = function (a: any) { return a.map(function (x: any) { return x.time; }).join(', '); };
    if (countOf('retry').length) return { cls: 'b-warn', chu: 'retrying', ghi: timesOf(countOf('retry')) + ' failed, next attempt at ' + clock(countOf('retry')[0].next) };
    if (countOf('failed').length) return { cls: 'b-err', chu: 'failed today', ghi: timesOf(countOf('failed')) };
    if (countOf('missed').length) return { cls: 'b-warn', chu: 'missed run', ghi: timesOf(countOf('missed')) + ': the app was not running' };
    if (countOf('due').length) return { cls: 'b-err', chu: 'overdue, not run', ghi: 'due at ' + timesOf(countOf('due')) + ' today' };
    if (ds.length) return { cls: 'b-ok', chu: r.slots.length > 1 ? ds.length + ' of ' + r.slots.length + ' runs complete' : 'ran today', ghi: ds.some(function (x: any) { return x.partial; }) ? 'the source data was incomplete' : '' };
    return { cls: 'b-mute', chu: 'not yet due', ghi: '' };
  }
  function renderSchedules() {
    var box = $('#lichWrap');
    if (!box || !S.data) return;
    var all = (S.data.reports || []).filter(function (r: any) { return !r.isPreview && hasData(r); });     // an app without data has nothing to refresh
    var scheduled = all.filter(function (r: any) { return r.sched; });
    var manual = all.filter(function (r: any) { return !r.sched; });
    var active = scheduled.filter(function (r: any) { return r.sched.enabled; });
    var overdue = scheduled.filter(function (r: any) { return scheduleState(r).chu === 'overdue, not run'; });
    var rows = scheduled.slice().sort(function (a: any, b: any) {
      // What needs attention first: overdue ones, then the ones about to run.
      var rankA = scheduleState(a).chu === 'overdue, not run' ? 0 : 1;
      var rankB = scheduleState(b).chu === 'overdue, not run' ? 0 : 1;
      if (rankA !== rankB) return rankA - rankB;
      var nextKey = function (r: any) { return r.next ? r.next.date + r.next.time : '9'; };
      return nextKey(a) < nextKey(b) ? -1 : 1;
    }).map(function (r: any) {
      var t = scheduleState(r);
      var names = (r.chu || []).map(function (g: any) { return g.kieu === 'nhom' ? groupName(g.id) : String(g.id).split('@')[0]; });
      return '<tr><td class="nm"><b>' + esc(r.title) + '</b><div class="note">' + esc(codeOf(r.id)) + '</div></td>'
        + '<td class="note c2">' + esc(describeSchedule(r.sched)) + '</td>'
        + '<td>' + (r.sched.enabled ? esc(nextRunOf(r)) : '<span class="note">—</span>') + '</td>'
        + '<td class="c3">' + (r.builtAt
          ? esc(fmtD(r.builtFor)) + '<div class="note">' + esc(vnISO(r.builtAt).slice(5, 16).replace('T', ' '))
            + (r.buildSec ? ' · ' + (r.buildSec >= 90 ? Math.round(r.buildSec / 60) + ' min' : Math.round(r.buildSec) + ' s') : '') + '</div>'
          : '<span class="note">never</span>') + '</td>'
        + '<td><span class="badge ' + t.cls + '">' + esc(t.chu) + '</span>'
        + (t.ghi ? '<div class="note">' + esc(String(t.ghi).slice(0, 48)) + '</div>' : '') + '</td>'
        + '<td class="note c3">' + (names.length ? esc(names.join(', ')) : '<span class="badge b-warn">no owner</span>') + '</td>'
        + '<td class="act"><div class="actions" style="justify-content:flex-end">'
        + (r.canManage ? '<button class="btn sm" data-lichsua="' + esc(r.id) + '">Edit</button>' : '')
        + '</div></td></tr>';
    }).join('');
    box.innerHTML = '<div class="card">'
      + '<div class="kpis">'
      + '<div class="kpi"><b>' + active.length + '</b><span>reports on schedule</span></div>'
      + '<div class="kpi"><b>' + (scheduled.length - active.length) + '</b><span>paused</span></div>'
      + '<div class="kpi"><b' + (overdue.length ? ' style="color:var(--err)"' : '') + '>' + overdue.length + '</b><span>overdue, not run</span></div>'
      + '<div class="kpi"><b>' + manual.length + '</b><span>not scheduled</span></div>'
      + '</div>'
      + (rows
        ? '<div style="overflow-x:auto"><table class="t fit"><thead><tr>'
          + '<th>Report</th><th class="c2" style="width:17%">Schedule</th><th style="width:130px">Next run</th><th class="c3" style="width:130px">Last run</th><th style="width:16%">Status</th><th class="c3" style="width:13%">Owner</th><th style="width:76px"></th>'
          + '</tr></thead><tbody>' + rows + '</tbody></table></div>'
        : '<p class="note">No schedules.</p>')
      + (manual.length
        ? '<p class="note" style="margin-bottom:0"><b>Not scheduled:</b> '
          + manual.map(function (r: any) { return '<span title="' + esc(codeOf(r.id)) + '">' + esc(r.title) + '</span>'; }).join(' · ')
          + ' (uploaded manually)</p>'
        : '')
      + '</div>'
      // The schedule page redraws every few seconds: reuse the last sends table, refetch at most once a minute.
      + (S.data.me.isAdmin ? '<div class="card" id="lichGui">' + (S.lichGui ? S.lichGui.html : '<h3>Deliveries</h3><p class="note">Loading…</p>') + '</div>' : '');
    if (S.data.me.isAdmin && (!S.lichGui || Date.now() - S.lichGui.at > 60000)) drawSendList();
  }
  /** Telegram sends on the Schedules page (14.12.2026): one timeline of «what runs when». Edited on Channels. */
  var DOW_EN2 = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  function drawSendList() {
    fetch('_telegram').then(function (r) { return r.json(); }).then(function (d: any) {
      var el = $('#lichGui'); if (!el) return;
      var when = function (j: any) {
        var t = j.time || '';
        if (j.repeat === 'weekdays') return 'Weekdays ' + t;
        if (j.repeat === 'weekly') return 'Weekly ' + (j.weekdays || []).map(function (x: any) { return DOW_EN2[x]; }).join(', ') + ' ' + t;
        if (j.repeat === 'monthly') return 'Monthly, day ' + (j.monthDay || 1) + ' ' + t;
        return 'Daily ' + t;
      };
      var jobs = d.jobs || [], byReport: Dict = {};
      (d.reports || []).forEach(function (r: any) { byReport[r.id] = r; });
      var html = '<h3>Deliveries</h3><p class="note" style="margin-top:0">Scheduled report deliveries to channels. Manage them in <button class="lk" data-go="tele">Channels</button>.</p>'
        + (jobs.length ? '<div><table class="t fit"><thead><tr><th>Report</th><th class="c3" style="width:22%">Channel</th><th style="width:24%">Schedule</th><th style="width:24%">Last sent</th></tr></thead><tbody>'
          + jobs.map(function (j: any) {
            var last = j.last ? (j.last.ok ? '<span class="badge b-ok">Sent</span>' : '<span class="badge b-err">Error</span>') + ' <span class="note">' + esc(shortTime(j.last.at)) + '</span>'
              + (!j.last.ok && j.last.error ? '<div class="note">' + esc(String(j.last.error).slice(0, 90)) + '</div>' : '') : '<span class="note">Not sent</span>';
            var r = byReport[j.report] || {};
            return '<tr><td class="nm"><b>' + esc(r.title || j.report) + '</b><div class="note">' + esc(r.code || '') + '</div></td>'
              + '<td class="c3">Telegram<div class="note">' + esc(j.chatId || '') + '</div></td>'
              + '<td>' + (j.enabled ? esc(when(j)) : '<span class="badge b-mute">Paused</span>') + '</td>'
              + '<td>' + last + '</td></tr>';
          }).join('') + '</tbody></table></div>'
          : '<p class="note">No deliveries. Add one in Channels.</p>');
      S.lichGui = { at: Date.now(), html: html };
      el.innerHTML = html;
    }).catch(function () { var el = $('#lichGui'); if (el) el.innerHTML = '<h3>Deliveries</h3><p class="note">Could not load the delivery schedules.</p>'; });
  }
  /** Whose clock the schedule follows: the report's own time zone, or the installation's. */
  function tzName(r: any) { return r.tzName || window.DIXI_CFG.tzName; }
  function schedChip(r: any) {
    if (!r.sched) return '';
    if (!r.sched.enabled) return '<span class="badge b-mute">Schedule paused</span>';
    // In the list, what people need to know is whether this report updates ITSELF —
    // the full frequency is kept for the Schedules tab and the tooltip.
    var day = describeSchedule(r.sched);
    // r.sched.time is the OLD single-rule field and knows nothing about specific dates: take the first enabled rule.
    var L: any = ruleOf(r.sched);
    var active = ['daily', 'weekly', 'monthly', 'dates'].filter(function (k) { return L[k] && L[k].enabled; })[0];
    var gs = active ? (L[active].times || [L[active].time]) : [r.sched.time], timesOf = esc(gs.length > 2 ? gs.length + ' times a day' : gs.join(', '));
    // A live report with snapshots: the schedule makes the kept version (one period per day) — say so, so it does not read as
    // «this report updates at 09:30» next to the Live badge.
    if (r.live && r.snap) return '<span class="badge b-mute" title="Keeps a full snapshot ' + esc(day) + ' (' + esc(tzName(r)) + ')">Daily snapshot ' + timesOf + '</span>';
    return '<span class="badge b-mute" title="Refreshes ' + esc(day) + ' (' + esc(tzName(r)) + ')">Scheduled ' + timesOf + '</span>';
  }
  /** Direct queries (live.js): the report refreshes from the source while it is open. Green ONLY when the last
   *  refresh worked; red when it failed; grey when it has not run since the app started. */
  function liveChip(r: any) {
    if (!r.live) return '';
    var ttl = esc(String(r.live.ttl));
    if (r.live.error) return '<span class="badge b-err" title="' + esc(r.live.error) + '">Live refresh failed</span>';
    if (!r.live.at) return '<span class="badge b-mute" title="Not refreshed since the app started. The next refresh runs when the report is opened.">Live (' + ttl + ' s)</span>';
    return '<span class="badge b-ok" title="Updates from the data source while the report is open, at most every '
      + ttl + ' seconds">Live (' + ttl + ' s)</span>';
  }
  // The most common error with a new package: the service account cannot read a table yet. Translate
  // it into plain words with the table name; don't make users read the raw Databricks error.
  function friendlyError(e: any) {
    if (!e || !/PERMISSION_DENIED|does not have|UNAUTHORIZED/i.test(e)) return '';
    var m = /on (?:Table|Volume|Schema|Catalog) '([^']+)'/i.exec(e) || /'([a-z0-9_]+\.[a-z0-9_]+\.[a-z0-9_]+)'/i.exec(e);
    return 'The service account cannot read ' + (m ? '<b>' + esc(m[1]) + '</b>' : 'a table this report needs')
      + '. Grant access, then refresh again.';
  }
