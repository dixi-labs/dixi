/* System → Usage. Part of the cockpit page: see index.js. */
  // ── Usage (UI review 14.12.2026): «Which reports are used, and by whom?» — one question per page. Server
  // health, build runs and resources moved to Health. Data: GET _usage?days= (usage.js), from the durable
  // per-day ledger (120 days), so the numbers no longer depend on the last restart.
  function dayBefore(d: any) {
    if (!d) return '—';
    var n = ageDays(d);
    return n === 0 ? 'Today' : n === 1 ? 'Yesterday' : n === null ? fmtD(d) : n + ' days ago';
  }
  function compareText(a: any, b: any, days: any) {
    if (!a && !b) return '<span class="note">no activity in either period</span>';
    if (!b) return '<span class="note">none in the previous ' + days + ' days</span>';
    var p = Math.round((a - b) / b * 100);
    return '<span class="note" style="color:' + (p >= 0 ? 'var(--ok)' : 'var(--err)') + '">' + (p >= 0 ? '▲ ' : '▼ ') + Math.abs(p) + '%</span>'
      + '<span class="note"> vs previous ' + days + ' days</span>';
  }
  function dayBars(daily: any, H: number, o?: any) {
    o = o || { v: function (x: any) { return x.opens; }, t: function (x: any) { return x.opens + (x.opens === 1 ? ' view' : ' views'); }, max: function (m: any) { return 'max. ' + m + ' per day'; } };
    var max = Math.max.apply(null, [1].concat(daily.map(o.v)));
    var n = daily.length, W = 1000, bw = W / n;
    return '<svg viewBox="0 0 ' + W + ' ' + (H + 18) + '" preserveAspectRatio="none" style="width:100%;height:' + (H + 18) + 'px;display:block">'
      + daily.map(function (x: any, i: any) {
        var h = Math.round(o.v(x) / max * H);
        return '<rect x="' + (i * bw + bw * 0.15).toFixed(1) + '" y="' + (H - h) + '" width="' + (bw * 0.7).toFixed(1) + '" height="' + Math.max(h, o.v(x) ? 2 : 0)
          + '" fill="var(--' + (x.errors ? 'err' : 'brand') + ')"><title>' + esc(fmtD(x.date) + ': ' + o.t(x)) + '</title></rect>';
      }).join('')
      + '<line x1="0" x2="' + W + '" y1="' + H + '" y2="' + H + '" stroke="var(--line)"/>'
      + '</svg><div style="display:flex;justify-content:space-between" class="note"><span>' + esc(fmtD(daily[0].date)) + '</span><span>' + esc(o.max(max)) + '</span><span>' + esc(fmtD(daily[n - 1].date)) + '</span></div>';
  }
  /** Usage → Data refreshes: which reports weigh on the sources and on this server. */
  function usageRuns(d: any) {
    var r = d.runs, kpi = function (v: any, label: string, color?: any) { return '<div class="kpi"><b' + (color ? ' style="color:var(--err)"' : '') + '>' + v + '</b><span>' + label + '</span></div>'; };
    return (r.oldest && r.oldest > d.from ? '<p class="note">Refreshes are recorded from ' + esc(fmtD(r.oldest)) + '.</p>' : '')
      + '<div class="kpis">' + kpi(r.runs, 'refreshes') + kpi(dixiDur(r.median), 'median time') + kpi(dixiDur(r.slowest), 'slowest') + kpi(r.errors, 'errors', r.errors) + '</div>'
      + '<div class="card"><h3>Refresh time per day</h3>' + dayBars(r.daily, 110, { v: function (x: any) { return x.ms; },
        t: function (x: any) { return dixiDur(x.ms) + ' · ' + x.runs + (x.runs === 1 ? ' refresh' : ' refreshes') + (x.errors ? ' · ' + x.errors + (x.errors === 1 ? ' error' : ' errors') : ''); },
        max: function (m: any) { return r.runs ? 'max. ' + dixiDur(m) + ' per day' : ''; } }) + '<p class="note" style="margin-bottom:0">Total time of all refreshes of the day. Red: a day with errors.</p></div>'
      + '<div class="card"><h3>Reports by refresh time</h3>' + (r.reports.length
        ? '<table class="t fit"><thead><tr><th>Report</th><th style="width:15%">Median</th><th class="c2" style="width:15%">Slowest</th><th class="c3" style="width:13%">Refreshes</th><th class="c3" style="width:15%">Total time</th><th style="width:11%">Errors</th></tr></thead><tbody>'
          + r.reports.map(function (x: any) {
            return '<tr class="u-row" data-uact="' + esc(x.id) + '" style="cursor:pointer" title="Open activity"><td class="nm"><b>' + esc(x.title) + '</b><div class="note">' + esc(x.code) + '</div></td><td><span class="ph"><span>Median</span> </span>' + dixiDur(x.median) + '</td><td class="c2">' + dixiDur(x.slowest)
              + '</td><td class="c3">' + x.runs + '</td><td class="c3">' + dixiDur(x.total) + '</td><td' + (x.errors ? '' : ' class="c2"') + '>' + (x.errors ? '<span class="badge b-err">' + x.errors + '</span>' : '0') + '</td></tr>'; }).join('') + '</tbody></table>'
        : '<p class="note">No refreshes in this period.</p>') + '<p class="note" style="margin-bottom:0">Previews and the automatic updates of live reports are not included.</p></div>';
  }
  var WHO_LABELS: Record<string, string> = { guest: '<span class="badge b-mute">Guest</span>', link: '<span class="badge b-brand">Share link</span>' };
  function renderUsage() {
    var box = $('#usageWrap');
    if (!box) return;
    var days = S.usageDays || 30;
    $$('#usageDays button').forEach(function (b) { b.setAttribute('aria-pressed', String(+b.dataset.ud === days)); });
    box.innerHTML = '<div class="empty">Loading…</div>';
    fetch('_usage?days=' + days).then(function (r) { return r.json(); }).then(function (d: any) {
      if (d.error) { box.innerHTML = '<div class="empty">' + esc(d.error) + '</div>'; return; }
      var tabsHtml = '<div class="seg" style="margin-bottom:14px">' + [['views', 'Views'], ['runs', 'Data refreshes']].map(function (x) {
        return '<button data-umuc="' + x[0] + '" aria-pressed="' + ((S.usageMuc || 'views') === x[0]) + '">' + x[1] + '</button>'; }).join('') + '</div>';
      if (S.usageMuc === 'runs') { box.innerHTML = tabsHtml + usageRuns(d); return; }
      var k = d.kpi;
      var kpi = function (v: any, label: string) { return '<div class="kpi"><b>' + v[0] + '</b><span>' + label + '</span><div>' + compareText(v[0], v[1], d.days) + '</div></div>'; };
      var note = d.oldest && d.oldest > d.from ? '<p class="note">Views are recorded from ' + esc(fmtD(d.oldest)) + '. Earlier days show 0.</p>' : '';
      var reportTable = d.reports.map(function (r: any) {
        return '<tr class="u-row" data-ur="' + esc(r.id) + '" style="cursor:pointer"><td class="nm"><b>' + esc(r.title) + '</b><div class="note">' + esc(r.code) + '</div></td>'
          + '<td><span class="ph"><span>Views</span> </span>' + r.opens + '</td><td class="c2">' + r.viewers + '</td><td>' + esc(dayBefore(r.last)) + '</td>'
          + '<td>' + (r.idle30 ? '<span class="badge b-warn" title="No views in the last 30 days. Consider removing this report.">No views in 30 days</span>' : '') + '</td></tr>'
          + '<tr class="u-det" data-urd="' + esc(r.id) + '" hidden><td colspan="5">' + (r.people.length
            ? r.people.map(function (p: any) { return (WHO_LABELS[p.kind] || '') + ' ' + esc(p.label); }).join('<br>')
            : '<span class="note">No views in this period.</span>') + '</td></tr>';
      }).join('') || '<tr><td colspan="5" class="note">No reports.</td></tr>';
      var peopleTable = d.people.map(function (p: any) {
        return '<tr><td class="nm">' + (WHO_LABELS[p.kind] || '') + ' ' + esc(p.label) + '</td><td><span class="ph"><span>Views</span> </span>' + p.opens + '</td><td class="c2">' + p.reports + '</td><td>' + esc(dayBefore(p.last)) + '</td></tr>';
      }).join('') || '<tr><td colspan="4" class="note">No report views in this period.</td></tr>';
      var openRow = function (x: any) {
        var kt = x.tech.cached ? 'served from the browser cache' : (x.tech.encoding || '—') + (x.tech.bytes ? ' · ' + mb(x.tech.bytes) : '');
        return '<tr><td class="note">' + esc(x.at) + '</td><td class="nm">' + esc(x.title) + '<span class="note"> · ' + esc(x.code) + '</span></td>'
          + '<td>' + (WHO_LABELS[x.kind] || '') + ' ' + esc(x.who) + '</td>'
          + '<td>' + (!x.ok ? '<span class="badge b-err">Error ' + esc(x.status) + '</span>' : x.slow ? '<span class="badge b-warn">Slow</span>' : '<span class="badge b-ok">OK</span>') + '</td>'
          + '<td class="c2" title="' + esc(kt) + '">' + (x.ms >= 1000 ? (Math.round(x.ms / 100) / 10) + ' s' : x.ms + ' ms') + '</td></tr>';
      };
      var head = '<tr><th style="width:150px">Time</th><th>Report</th><th style="width:26%">Viewed by</th><th style="width:100px">Result</th><th class="c2" style="width:90px">Load time</th></tr>';
      box.innerHTML = tabsHtml + note
        + '<div class="kpis">' + kpi(k.opens, 'views') + kpi(k.viewers, 'signed-in viewers') + kpi(k.reports, 'reports viewed') + '</div>'
        + '<div class="card"><h3>Views per day</h3>' + dayBars(d.daily, 110) + '</div>'
        + '<div class="card"><h3>Reports</h3><p class="note" style="margin-top:0">Select a report to see its viewers.</p>'
        + '<div><table class="t fit"><thead><tr><th>Report</th><th style="width:13%">Views</th><th class="c2" style="width:13%">Viewers</th><th style="width:16%">Last viewed</th><th style="width:180px"></th></tr></thead><tbody>' + reportTable + '</tbody></table></div></div>'
        + '<div class="card"><h3>Viewers</h3><p class="note" style="margin-top:0"><b>Guest</b>: viewed the public page without signing in. <b>Share link</b>: viewed through a share link, shown with the note of the link.</p>'
        + '<div style="overflow-x:auto"><table class="t fit"><thead><tr><th>Viewer</th><th style="width:18%">Views</th><th class="c2" style="width:18%">Reports</th><th style="width:22%">Last viewed</th></tr></thead><tbody>' + peopleTable + '</tbody></table></div></div>'
        + '<div class="card"><h3>Failed or slow views</h3>' + (d.problems.length
          ? '<div style="overflow-x:auto"><table class="t fit"><thead>' + head + '</thead><tbody>' + d.problems.map(openRow).join('') + '</tbody></table></div>'
          : '<p class="note">None in this period. All views loaded in under 3 seconds.</p>')
        + '<details style="margin-top:8px"><summary class="note" style="cursor:pointer">All recent views (' + d.recent.length + ')</summary>'
        + '<div style="overflow-x:auto"><table class="t fit"><thead>' + head + '</thead><tbody>' + d.recent.map(openRow).join('') + '</tbody></table></div></details></div>';
    }).catch(function (e: any) { box.innerHTML = '<div class="empty">Could not read: ' + esc(e.message) + '</div>'; });
  }

