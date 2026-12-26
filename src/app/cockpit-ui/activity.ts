/* A report → Activity tab: its runs, opens and latest error. Part of the cockpit page: see index.js. */
  // ── Activity tab of a report (UI review 14.12.2026): the report's own runs, opens and latest error, for its
  // editors and owner — no admin needed. GET _activity?id= (usage.js). Cached a minute per report.
  var ACT: Dict = {};
  function loadActivity(id: any) {
    var el = $('#paneAct'); if (!el) return;
    var c = ACT[id];
    if (c && Date.now() - c.at < 60000) { el.innerHTML = activityHtml(c.d); return; }
    el.innerHTML = '<p class="note">Loading…</p>';
    fetch('_activity?id=' + encodeURIComponent(id)).then(function (r) { return r.json(); }).then(function (d: any) {
      if (d.error) throw new Error(d.error);
      ACT[id] = { at: Date.now(), d: d };
      if (S.cur === id) el.innerHTML = activityHtml(d);
    }).catch(function (e: any) { if (S.cur === id) el.innerHTML = '<p class="note">Could not read: ' + esc(e.message) + '</p>'; });
  }
  function activityHtml(d: any) {
    var resultText = function (x: any) { return x.ok ? '<span class="badge b-ok">Done</span>' : x.result === 'dung' ? '<span class="badge b-mute">Stopped</span>' : '<span class="badge b-err">Error</span>'; };
    return '<div class="card"><h3>Views · last 30 days</h3><p class="note" style="margin-top:0"><b>' + d.opens + '</b> ' + (d.opens === 1 ? 'view' : 'views')
        + ' · <b>' + d.viewers + '</b> signed-in ' + (d.viewers === 1 ? 'viewer' : 'viewers') + '</p>' + dayBars(d.daily, 60) + '</div>'
      + (d.lastError ? '<div class="card" style="border-color:var(--err)"><h3 style="color:var(--err)">Latest error</h3><p class="note" style="margin-top:0">'
        + esc(shortTime(d.lastError.at)) + ' · data period ' + esc(fmtD(d.lastError.period)) + '</p><pre class="code">' + esc(d.lastError.error || 'The run failed.') + '</pre></div>' : '')
      + runTimes(d.time)
      + '<div class="card"><h3>Recent runs</h3>' + (d.runs.length
        ? '<div style="overflow-x:auto"><table class="t"><thead><tr><th>Finished</th><th>Data period</th><th>Duration</th><th>Started by</th><th>Result</th></tr></thead><tbody>'
          + d.runs.map(function (x: any) {
            return '<tr><td class="note">' + esc(shortTime(x.at)) + '</td><td>' + esc(fmtD(x.period)) + '</td><td>' + dixiDur(x.ms) + (x.slow ? ' <span title="' + esc(x.slow) + '" style="color:var(--warn)">⚠</span>' : '') + '</td>'
              + '<td class="note">' + esc(x.by || '—') + '</td><td>' + resultText(x) + (x.error ? '<div class="note">' + esc(String(x.error).slice(0, 120)) + '</div>' : '') + '</td></tr>';
          }).join('') + '</tbody></table></div>'
        : '<p class="note">No runs recorded. Manually uploaded reports have no runs.</p>') + '</div>'
      + '<div class="card"><h3>Viewers</h3>' + (d.people.length
        ? '<table class="t"><thead><tr><th>Viewer</th><th>Views</th><th>Last viewed</th></tr></thead><tbody>'
          + d.people.map(function (p: any) { return '<tr><td>' + (WHO_LABELS[p.kind] || '') + ' ' + esc(p.label) + '</td><td>' + p.opens + '</td><td>' + esc(dayBefore(p.last)) + '</td></tr>'; }).join('')
          + '</tbody></table>'
        : '<p class="note">No views in the last 30 days.</p>') + '</div>';
  }
  /** Refresh times: one column per RUN (the block above counts views per DAY). The dashed line is the median. */
  function runTimes(t: any) {
    if (!t || !t.runs.length) return '';
    var n = t.runs.length, W = 1000, H = 60, bw = Math.min(W / n, 60), max = Math.max.apply(null, [1].concat(t.runs.map(function (x: any) { return x.ms; })));
    var y = t.median === null ? 0 : H - Math.round(t.median / max * H);
    return '<div class="card"><h3>Refresh time · last 30 days</h3><p class="note" style="margin-top:0">'
      + (t.median === null ? '' : '<span>Median</span> <b>' + dixiDur(t.median) + '</b> · <span>Slowest</span> <b>' + dixiDur(t.slowest) + '</b> · ')
      + '<span>Errors</span> <b' + (t.errors ? ' style="color:var(--err)"' : '') + '>' + t.errors + ' / ' + t.count + '</b></p>'
      + (t.slow ? '<p class="note" style="color:var(--warn)">⚠ ' + esc(t.slow.text) + '</p>' : '')
      + (t.rising ? '<p class="note" style="color:var(--warn)">▲ Slower than before: ' + dixiDur(t.rising.from) + ' → ' + dixiDur(t.rising.to) + ' (median of the last 5 runs)</p>' : '')
      + '<svg viewBox="0 0 ' + W + ' ' + (H + 4) + '" preserveAspectRatio="none" role="img" aria-label="Refresh time" style="width:100%;height:' + (H + 4) + 'px;display:block">'
      + t.runs.map(function (x: any, i: any) {
        var h = Math.max(Math.round(x.ms / max * H), x.ok ? 2 : 8);
        return '<rect x="' + (i * bw + bw * 0.15).toFixed(1) + '" y="' + (H - h) + '" width="' + (bw * 0.7).toFixed(1) + '" height="' + h + '" fill="var(--' + (x.ok ? (x.slow ? 'warn' : 'ok') : x.stopped ? 'muted' : 'err') + ')"><title>'
          + esc(shortTime(x.at) + ' · ' + dixiDur(x.ms) + (x.ok ? (x.slow ? ' · slow' : '') : x.stopped ? ' · stopped' : ' · error')) + '</title></rect>'; }).join('')
      + '<line x1="0" x2="' + W + '" y1="' + H + '" y2="' + H + '" stroke="var(--line)"/>'
      + (t.median === null ? '' : '<line x1="0" x2="' + (n * bw).toFixed(1) + '" y1="' + y + '" y2="' + y + '" stroke="var(--muted)" stroke-dasharray="6 5" vector-effect="non-scaling-stroke"/>')
      + '</svg><p class="note" style="margin-bottom:0"><span>One column per run. Red: error.</span>' + (t.count > 60 ? ' <span>Latest 60 runs.</span>' : '') + '</p></div>';
  }
  /** Epoch ms → «14/12 09:30» (today: just «09:30»), same as the rest of the cockpit. */
  function shortTime(ms: any) {
    if (!ms) return '—';
    var x = vnISO(ms), d = x.slice(0, 10), t = x.slice(11, 16);
    return d === (S.data.env || {}).today ? t : d.slice(8, 10) + '/' + d.slice(5, 7) + ' ' + t;
  }

