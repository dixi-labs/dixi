/* Automation → Schedules, and the schedule rules shown everywhere else. Part of the cockpit page: see index.js. */
  var DOW_EN = ['', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  /** Four rules (daily / weekly / monthly / specific dates), also reads old schedules that only have freq/time.
   *  Returns exactly the shape the Schedule view uses. */
  function luatCua(s) {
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
  function chonKy(ps, act) {
    var ra = '', i = 0, o = function (p, chu) { return '<option value="' + esc(p.date) + '"' + (p.date === act ? ' selected' : '') + '>' + esc(chu) + '</option>'; };
    while (i < ps.length) {
      var j = i; while (j < ps.length && ps[j].day === ps[i].day) j++;
      if (j - i === 1) ra += o(ps[i], fmtD(ps[i].date));
      else ra += '<optgroup label="' + esc(fmtD(ps[i].day)) + '">' + ps.slice(i, j).map(function (p) { return o(p, fmtD(p.day).slice(0, 5) + ' · ' + p.ten); }).join('') + '</optgroup>';
      i = j;
    }
    return ra;
  }
  /** Today in the browser as 'YYYY-MM-DD' (same clock the rest of this view uses for «next run»). */
  function homNayISO() {
    var n = new Date();
    return n.getFullYear() + '-' + ('0' + (n.getMonth() + 1)).slice(-2) + '-' + ('0' + n.getDate()).slice(-2);
  }
  /** "31/12/2026, 05/01/2027 +3 more" — short enough for a table cell. */
  function moTaNgay(list) {
    list = list || [];
    var dau = list.slice(0, 3).map(fmtD).join(', ');
    return list.length > 3 ? dau + ' +' + (list.length - 3) + ' more' : dau;
  }
  /** Time boxes of one schedule rule: one by default, «+ Add a time» for several runs a day. */
  function oNhapGio(k, ds) {
    return ds.map(function (g) {
      return '<span class="gio"><input type="time" step="60" data-gio="' + k + '" value="' + esc(g) + '" aria-label="Run time for the ' + k.toLowerCase() + ' schedule">'
        + (ds.length > 1 ? '<button type="button" data-giobot="' + k + '" aria-label="Remove this time">\u00d7</button>' : '') + '</span>';
    }).join('') + (ds.length < 12 ? '<button type="button" class="btn sm" data-giothem="' + k + '">+ Add time</button>' : '');
  }
  function docGio(k) { return $$('#sch' + k + 'Times input[data-gio]').map(function (i) { return i.value; }).filter(Boolean); }
  /** «Keep every run» only matters when a day has several. */
  function xetKeep() {
    var n = Math.max.apply(null, ['Daily', 'Weekly', 'Monthly', 'Dates'].map(function (k) { return $('#sch' + k + 'En') && $('#sch' + k + 'En').checked ? docGio(k).length : 0; }));
    if ($('#schKeep')) $('#schKeep').hidden = n < 2;
  }
  /** Chips for the specific-dates rule. The chips ARE the list: Save reads them back from data-date. */
  function chipNgay(list) {
    var hom = homNayISO();
    list = (list || []).slice().sort();
    if (!list.length) return '<span class="note" id="schDateEmpty">No dates.</span>';
    return list.map(function (x) {
      return '<span class="pill" data-date="' + esc(x) + '"' + (x < hom ? ' style="opacity:.55" title="Past date, removed on save"' : '') + '>'
        + esc(fmtD(x)) + '<button type="button" data-schdatedel aria-label="Remove date">\u00d7</button></span>';
    }).join('');
  }
  function gioCua(l) { return (l.times && l.times.length ? l.times : [l.time]).join(', '); }
  /** "daily at 09:30 · monthly on day 1 at 06:00" — lists EVERY enabled rule. */
  function moTaLich(s) {
    var L = luatCua(s), ra = [];
    if (L.daily.enabled) ra.push('daily at ' + gioCua(L.daily));
    if (L.weekly.enabled) ra.push('weekly on ' + (L.weekly.dows || [1]).map(function (n) { return DOW_EN[n]; }).join(', ') + ' at ' + gioCua(L.weekly));
    if (L.monthly.enabled) ra.push('monthly on day ' + (L.monthly.doms || [1]).join(', ') + ' at ' + gioCua(L.monthly));
    if (L.dates.enabled) ra.push('on ' + moTaNgay(L.dates.list) + ' at ' + gioCua(L.dates));
    return ra.length ? ra.join(' \u00b7 ') : 'paused';
  }
  /** "09:30 on 19/11" — the next run, worked out by the server (the same rules the scheduler uses, on its clock). */
  function lanChayToi(r) {
    return r.next ? r.next.time + ' on ' + fmtDM(r.next.date) : 'paused';
  }
  /** Schedule status of ONE report, from today's runs as the scheduler sees them.
   *  This is what answers «late or not»: a report that only runs on Fridays still has
   *  on-time data on Tuesday morning even if it is three days old — data age is NOT the yardstick. */
  function trangThaiLich(r) {
    if (!r.sched) return { cls: 'b-mute', chu: 'not scheduled', ghi: 'uploaded manually' };
    if (!r.sched.enabled) return { cls: 'b-mute', chu: 'paused', ghi: 'no rule is enabled' };
    if (r.phase === 'dang-dung') return { cls: 'b-ok', chu: 'running', ghi: r.step || '' };
    if (r.phase === 'cho-dung') return { cls: 'b-warn', chu: 'queued', ghi: 'waiting for memory' };
    var ds = (r.slots || []).filter(function (x) { return x.st !== 'ahead' && x.st !== 'skipped'; });
    var co = function (st) { return ds.filter(function (x) { return x.st === st; }); };
    var gio = function (a) { return a.map(function (x) { return x.time; }).join(', '); };
    if (co('retry').length) return { cls: 'b-warn', chu: 'retrying', ghi: gio(co('retry')) + ' failed, next attempt at ' + clock(co('retry')[0].next) };
    if (co('failed').length) return { cls: 'b-err', chu: 'failed today', ghi: gio(co('failed')) };
    if (co('missed').length) return { cls: 'b-warn', chu: 'missed run', ghi: gio(co('missed')) + ': the app was not running' };
    if (co('due').length) return { cls: 'b-err', chu: 'overdue, not run', ghi: 'due at ' + gio(co('due')) + ' today' };
    if (ds.length) return { cls: 'b-ok', chu: r.slots.length > 1 ? ds.length + ' of ' + r.slots.length + ' runs complete' : 'ran today', ghi: ds.some(function (x) { return x.partial; }) ? 'the source data was incomplete' : '' };
    return { cls: 'b-mute', chu: 'not yet due', ghi: '' };
  }
  function renderLich() {
    var box = $('#lichWrap');
    if (!box || !S.data) return;
    var all = (S.data.reports || []).filter(function (r) { return !r.isPreview; });
    var theoLich = all.filter(function (r) { return r.sched; });
    var tay = all.filter(function (r) { return !r.sched; });
    var bat = theoLich.filter(function (r) { return r.sched.enabled; });
    var treDS = theoLich.filter(function (r) { return trangThaiLich(r).chu === 'overdue, not run'; });
    var hang = theoLich.slice().sort(function (a, b) {
      // What needs attention first: overdue ones, then the ones about to run.
      var ta = trangThaiLich(a).chu === 'overdue, not run' ? 0 : 1;
      var tb = trangThaiLich(b).chu === 'overdue, not run' ? 0 : 1;
      if (ta !== tb) return ta - tb;
      var khoa = function (r) { return r.next ? r.next.date + r.next.time : '9'; };
      return khoa(a) < khoa(b) ? -1 : 1;
    }).map(function (r) {
      var t = trangThaiLich(r);
      var chu = (r.chu || []).map(function (g) { return g.kieu === 'nhom' ? tenNhom(g.id) : String(g.id).split('@')[0]; });
      return '<tr><td class="nm"><b>' + esc(r.title) + '</b><div class="note">' + esc(ma(r.id)) + '</div></td>'
        + '<td class="note c2">' + esc(moTaLich(r.sched)) + '</td>'
        + '<td>' + (r.sched.enabled ? esc(lanChayToi(r)) : '<span class="note">—</span>') + '</td>'
        + '<td class="c3">' + (r.builtAt
          ? esc(fmtD(r.builtFor)) + '<div class="note">' + esc(vnISO(r.builtAt).slice(5, 16).replace('T', ' '))
            + (r.buildSec ? ' · ' + (r.buildSec >= 90 ? Math.round(r.buildSec / 60) + ' min' : Math.round(r.buildSec) + ' s') : '') + '</div>'
          : '<span class="note">never</span>') + '</td>'
        + '<td><span class="badge ' + t.cls + '">' + esc(t.chu) + '</span>'
        + (t.ghi ? '<div class="note">' + esc(String(t.ghi).slice(0, 48)) + '</div>' : '') + '</td>'
        + '<td class="note c3">' + (chu.length ? esc(chu.join(', ')) : '<span class="badge b-warn">no owner</span>') + '</td>'
        + '<td class="act"><div class="actions" style="justify-content:flex-end">'
        + (r.canManage ? '<button class="btn sm" data-lichsua="' + esc(r.id) + '">Edit</button>' : '')
        + '</div></td></tr>';
    }).join('');
    box.innerHTML = '<div class="card">'
      + '<div class="kpis">'
      + '<div class="kpi"><b>' + bat.length + '</b><span>reports on schedule</span></div>'
      + '<div class="kpi"><b>' + (theoLich.length - bat.length) + '</b><span>paused</span></div>'
      + '<div class="kpi"><b' + (treDS.length ? ' style="color:var(--err)"' : '') + '>' + treDS.length + '</b><span>overdue, not run</span></div>'
      + '<div class="kpi"><b>' + tay.length + '</b><span>not scheduled</span></div>'
      + '</div>'
      + (hang
        ? '<div style="overflow-x:auto"><table class="t fit"><thead><tr>'
          + '<th>Report</th><th class="c2" style="width:17%">Schedule</th><th style="width:130px">Next run</th><th class="c3" style="width:130px">Last run</th><th style="width:16%">Status</th><th class="c3" style="width:13%">Owner</th><th style="width:76px"></th>'
          + '</tr></thead><tbody>' + hang + '</tbody></table></div>'
        : '<p class="note">No schedules.</p>')
      + (tay.length
        ? '<p class="note" style="margin-bottom:0"><b>Not scheduled:</b> '
          + tay.map(function (r) { return '<span title="' + esc(ma(r.id)) + '">' + esc(r.title) + '</span>'; }).join(' · ')
          + ' (uploaded manually)</p>'
        : '')
      + '</div>'
      // The schedule page redraws every few seconds: reuse the last sends table, refetch at most once a minute.
      + (S.data.me.isAdmin ? '<div class="card" id="lichGui">' + (S.lichGui ? S.lichGui.html : '<h3>Deliveries</h3><p class="note">Loading…</p>') + '</div>' : '');
    if (S.data.me.isAdmin && (!S.lichGui || Date.now() - S.lichGui.at > 60000)) veLichGui();
  }
  /** Telegram sends on the Schedules page (14.12.2026): one timeline of «what runs when». Edited on Channels. */
  var DOW_EN2 = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  function veLichGui() {
    fetch('_telegram').then(function (r) { return r.json(); }).then(function (d) {
      var el = $('#lichGui'); if (!el) return;
      var khi = function (j) {
        var t = j.time || '';
        if (j.repeat === 'weekdays') return 'Weekdays ' + t;
        if (j.repeat === 'weekly') return 'Weekly ' + (j.weekdays || []).map(function (x) { return DOW_EN2[x]; }).join(', ') + ' ' + t;
        if (j.repeat === 'monthly') return 'Monthly, day ' + (j.monthDay || 1) + ' ' + t;
        return 'Daily ' + t;
      };
      var jobs = d.jobs || [], bc = {};
      (d.reports || []).forEach(function (r) { bc[r.id] = r; });
      var html = '<h3>Deliveries</h3><p class="note" style="margin-top:0">Scheduled report deliveries to channels. Manage them in <button class="lk" data-go="tele">Channels</button>.</p>'
        + (jobs.length ? '<div><table class="t fit"><thead><tr><th>Report</th><th class="c3" style="width:22%">Channel</th><th style="width:24%">Schedule</th><th style="width:24%">Last sent</th></tr></thead><tbody>'
          + jobs.map(function (j) {
            var last = j.last ? (j.last.ok ? '<span class="badge b-ok">Sent</span>' : '<span class="badge b-err">Error</span>') + ' <span class="note">' + esc(gioNgan(j.last.at)) + '</span>'
              + (!j.last.ok && j.last.error ? '<div class="note">' + esc(String(j.last.error).slice(0, 90)) + '</div>' : '') : '<span class="note">Not sent</span>';
            var r = bc[j.report] || {};
            return '<tr><td class="nm"><b>' + esc(r.title || j.report) + '</b><div class="note">' + esc(r.code || '') + '</div></td>'
              + '<td class="c3">Telegram<div class="note">' + esc(j.chatId || '') + '</div></td>'
              + '<td>' + (j.enabled ? esc(khi(j)) : '<span class="badge b-mute">Paused</span>') + '</td>'
              + '<td>' + last + '</td></tr>';
          }).join('') + '</tbody></table></div>'
          : '<p class="note">No deliveries. Add one in Channels.</p>');
      S.lichGui = { at: Date.now(), html: html };
      el.innerHTML = html;
    }).catch(function () { var el = $('#lichGui'); if (el) el.innerHTML = '<h3>Deliveries</h3><p class="note">Could not load the delivery schedules.</p>'; });
  }
  /** Whose clock the schedule follows: the report's own time zone, or the installation's. */
  function tenGio(r) { return r.tzName || window.DIXI_CFG.tzName; }
  function schedChip(r) {
    if (!r.sched) return '';
    if (!r.sched.enabled) return '<span class="badge b-mute">Schedule paused</span>';
    // In the list, what people need to know is whether this report updates ITSELF —
    // the full frequency is kept for the Schedules tab and the tooltip.
    var day = moTaLich(r.sched);
    // r.sched.time is the OLD single-rule field and knows nothing about specific dates: take the first enabled rule.
    var L = luatCua(r.sched);
    var bat = ['daily', 'weekly', 'monthly', 'dates'].filter(function (k) { return L[k] && L[k].enabled; })[0];
    var gs = bat ? (L[bat].times || [L[bat].time]) : [r.sched.time], gio = esc(gs.length > 2 ? gs.length + ' times a day' : gs.join(', '));
    // A live report: the schedule only makes the kept snapshot (one period per day) — say so, so it does not read as
    // «this report updates at 09:30» next to the Live badge.
    if (r.live) return '<span class="badge b-mute" title="Keeps a full snapshot ' + esc(day) + ' (' + esc(tenGio(r)) + ')">Daily snapshot ' + gio + '</span>';
    return '<span class="badge b-mute" title="Refreshes ' + esc(day) + ' (' + esc(tenGio(r)) + ')">Scheduled ' + gio + '</span>';
  }
  /** Direct queries (live.js): the report refreshes from the source while it is open. Green ONLY when the last
   *  refresh worked; red when it failed; grey when it has not run since the app started. */
  function liveChip(r) {
    if (!r.live) return '';
    var ttl = esc(String(r.live.ttl));
    if (r.live.error) return '<span class="badge b-err" title="' + esc(r.live.error) + '">Live refresh failed</span>';
    if (!r.live.at) return '<span class="badge b-mute" title="Not refreshed since the app started. The next refresh runs when the report is opened.">Live (' + ttl + ' s)</span>';
    return '<span class="badge b-ok" title="Updates from the data source while the report is open, at most every '
      + ttl + ' seconds">Live (' + ttl + ' s)</span>';
  }
  // The most common error with a new package: the service account cannot read a table yet. Translate
  // it into plain words with the table name; don't make users read the raw Databricks error.
  function loiThanThien(e) {
    if (!e || !/PERMISSION_DENIED|does not have|UNAUTHORIZED/i.test(e)) return '';
    var m = /on (?:Table|Volume|Schema|Catalog) '([^']+)'/i.exec(e) || /'([a-z0-9_]+\.[a-z0-9_]+\.[a-z0-9_]+)'/i.exec(e);
    return 'The service account cannot read ' + (m ? '<b>' + esc(m[1]) + '</b>' : 'a table this report needs')
      + '. Grant access, then refresh again.';
  }
