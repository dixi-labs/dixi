/* A report → Data tab: the data model. Part of the cockpit page: see index.js. */
  // ── tab Data model ─────────────────────────────────────────────────────────
  // Two different levels of certainty, and we MUST say which: a period built by the app is read from
  // the real data at build time; a manually uploaded file can only be scanned as text.
  function soVN(n) { return (Number(n) || 0).toLocaleString('vi-VN'); }
  function bangBo(bo) {
    if (!bo || !bo.length) return '<p class="note">No readable datasets in this file.</p>';
    return '<div style="overflow-x:auto"><table class="t"><thead><tr><th>Dataset</th><th>Type</th>'
      + '<th style="text-align:right">Rows</th><th>Columns</th></tr></thead><tbody>'
      + bo.map(function (b) {
        var cot = b.cot && b.cot.length
          ? esc(b.cot.join(', ')) + (b.cotConLai ? ' <span class="note">… +' + b.cotConLai + ' columns</span>' : '')
          : (b.giaTri != null ? '<span class="note">' + esc(String(b.giaTri)) + '</span>' : '<span class="note">—</span>');
        return '<tr><td><b>' + esc(b.ten) + '</b></td><td class="note">' + esc(b.kieu) + '</td>'
          + '<td style="text-align:right">' + (b.dong == null ? '<span class="note">—</span>' : soVN(b.dong)) + '</td>'
          + '<td>' + cot + '</td></tr>';
      }).join('') + '</tbody></table></div>';
  }
  function bangNguon(meta) {
    if (!meta) return '';
    var ten = { schema: 'Databricks schema', sales_source: 'Sales table', spine_source: 'Spine source',
      runrate_source: 'Run-rate source', sales_formula: 'Sales formula', mtd_start: 'MTD from',
      mtd_end: 'MTD to', mtd_days: 'MTD days', ytd_start: 'YTD from', ytd_end: 'YTD to',
      week_label: 'Week', generated_at: 'Query ran at', version: 'Query version', tab: 'Tab', chain: 'Chain',
      report_id: 'Report code', spine_version: 'Spine version' };
    var ks = Object.keys(meta);
    if (!ks.length) return '';
    return '<table class="t"><tbody>' + ks.map(function (k) {
      return '<tr><td class="note" style="width:38%">' + esc(ten[k] || k) + '</td><td>' + esc(String(meta[k])) + '</td></tr>';
    }).join('') + '</tbody></table>';
  }
  function modelHtml(j, r, ky) {
    var m = j && j.model;
    if (!m) {
      return '<div class="card"><h3>Data model</h3>'
        + '<p class="note" style="margin-top:0">Period <b>' + esc(fmtD(ky)) + '</b> has no data model. Refresh or upload this period again to create one.</p>'
        + ((j && j.coKy && j.coKy.length)
          ? '<p class="note">Periods with a data model: ' + j.coKy.slice(0, 8).map(function (k) { return esc(fmtD(k)); }).join(' · ') + '</p>' : '')
        + '</div>';
    }
    var tay = m.nguon === 'tai-tay';
    var dau = '<div class="card"><h3>Data model <span class="badge ' + (tay ? 'b-warn' : 'b-ok') + '">'
      + (tay ? 'from uploaded file' : 'from refresh') + '</span></h3>'
      + '<p class="note" style="margin-top:0">Period <b>' + esc(fmtD(ky)) + '</b>'
      + (m.luc ? ' · read at ' + esc(vnISO(m.luc).slice(0, 16).replace('T', ' ')) : '')
      + '</p>'
      + (m.gioiHan ? '<div class="callout"><b>Limits:</b> ' + esc(m.gioiHan) + '</div>' : '')
      + ((m.canhBao || []).length
        ? '<div class="callout" style="background:var(--err-soft);color:var(--err)"><b>Note:</b> '
          + m.canhBao.map(esc).join('<br>') + '</div>' : '')
      + '</div>';

    if (tay) {
      var kh = (m.khoi || []).map(function (k) {
        var trong = (k.bang || []).length
          ? '<div style="overflow-x:auto"><table class="t"><thead><tr><th>Table</th><th>Type</th>'
            + '<th style="text-align:right">Rows</th><th>Columns / value</th></tr></thead><tbody>'
            + k.bang.map(function (b) {
              return '<tr><td><b>' + esc(b.ten) + '</b></td><td class="note">' + esc(b.kieu) + '</td>'
                + '<td style="text-align:right">' + (b.dong == null ? '<span class="note">—</span>' : soVN(b.dong)) + '</td>'
                + '<td class="note">' + esc((b.cot && b.cot.length ? b.cot.join(', ') : (b.giaTri != null ? String(b.giaTri) : '—'))) + '</td></tr>';
            }).join('') + '</tbody></table></div>'
          : bangBo([{ ten: k.ten, kieu: k.kieu, dong: k.dong, cot: k.cot || [], cotConLai: 0 }]);
        var qh = (k.quanHe || []).length
          ? '<p class="note" style="margin-bottom:0"><b>Inferred relations</b>: '
            + k.quanHe.map(function (x) { return esc(x.cot) + ' → ' + esc(x.troSang) + ' (' + soVN(x.soMuc) + ' items)'; }).join(' · ')
            + '</p>'
          : '';
        return '<div class="card"><h3>' + esc(k.ten) + ' <span class="note" style="text-transform:none;letter-spacing:0">'
          + esc(k.kieu) + ' · ' + soVN(Math.round(k.co / 1024)) + ' KB</span></h3>' + trong + qh + '</div>';
      }).join('');
      return dau + (kh || '<div class="card"><p class="note">No data blocks found in the file.</p></div>');
    }

    var tep = (m.tep || []).map(function (t) {
      return '<div class="card"><h3>' + esc(t.tep) + ' <span class="note" style="text-transform:none;letter-spacing:0">'
        + (t.mb || 0) + ' MB · ' + soVN((t.bo || []).length) + ' datasets</span></h3>'
        + bangBo(t.bo)
        + (t.meta ? '<details class="tech"><summary>Source and data window</summary>' + bangNguon(t.meta) + '</details>' : '')
        + '</div>';
    }).join('');
    var theoCot = {};
    (m.tep || []).forEach(function (t) {
      (t.bo || []).forEach(function (b) {
        (b.cot || []).forEach(function (cot) {
          (theoCot[cot] = theoCot[cot] || []).push({ bo: b.ten, dong: b.dong, tep: t.tep });
        });
      });
    });
    var chung = Object.keys(theoCot).filter(function (k) { return theoCot[k].length >= 2; })
      .sort(function (a, b) { return theoCot[b].length - theoCot[a].length; }).slice(0, 20);
    var qh = chung.length
      ? '<div class="card"><h3>Relations between datasets <span class="badge b-warn">inferred</span></h3>'
        + '<p class="note" style="margin-top:0">Columns with the same name in several datasets, which may be join keys. Inferred from names only.</p>'
        + '<div style="overflow-x:auto"><table class="t"><thead><tr><th>Shared column</th>'
        + '<th style="text-align:right">Datasets</th><th>Found in</th></tr></thead><tbody>'
        + chung.map(function (k) {
          var ds = theoCot[k];
          return '<tr><td><b>' + esc(k) + '</b></td><td style="text-align:right">' + ds.length + '</td>'
            + '<td class="note">' + ds.slice(0, 8).map(function (x) {
              return esc(x.bo) + (x.dong != null ? ' (' + soVN(x.dong) + ')' : '');
            }).join(' · ') + (ds.length > 8 ? ' … +' + (ds.length - 8) : '') + '</td></tr>';
        }).join('') + '</tbody></table></div></div>'
      : '';
    var gom = (m.bang || []).length
      ? '<div class="card"><h3>Columnar tables <span class="note" style="text-transform:none;letter-spacing:0">inferred</span></h3>'
        + '<p class="note" style="margin-top:0">Arrays of equal length, which may be one table stored by column.</p>'
        + m.bang.map(function (b) {
          return '<p style="margin:6px 0"><b>' + soVN(b.dong) + ' rows</b> × ' + b.cot.length + ' columns '
            + '<span class="note">(' + esc(b.tep) + ')</span><br><span class="note">' + esc(b.cot.join(', ')) + '</span></p>';
        }).join('') + '</div>'
      : '';
    return dau + tep + qh + gom;
  }
  function veModel(r) {
    var el = $('#paneModel'); if (!el) return;
    var ky = r.activePeriod || r.builtFor || '';
    // A report built from a package: Metrics, Filters and Sources (sources.client.js). An uploaded HTML file has no queries to show, only
    // what a scan of the file finds — the list below.
    if (!r.external && window.DIXI_DATA) { window.DIXI_DATA.render(el, { id: r.id, period: ky, stamp: r.builtAt || 0 }); return; }
    if (window.DIXI_DATA) window.DIXI_DATA.leave(el);
    if (!ky) {
      el.innerHTML = '<div class="card"><h3>Data model</h3><p class="note">No periods. Refresh or upload a period first.</p></div>';
      return;
    }
    // The cache key must carry the STAMP of the current version: uploading a new file keeps the period
    // but changes `builtAt`, so the cache misses and the tab asks again. Without it, anyone who opened the tab
    // before the table existed kept seeing «none yet» until reloading the page (Khoa 05.12.2026).
    var khoa = r.id + '|' + ky + '|' + (r.builtAt || 0);
    S.model = S.model || {};
    if (S.model[khoa]) { el.innerHTML = modelHtml(S.model[khoa], r, ky); return; }
    el.innerHTML = '<div class="card"><h3>Data model</h3><p class="note">Loading the data model for period ' + esc(fmtD(ky)) + '…</p></div>';
    fetch('_datamodel?id=' + encodeURIComponent(r.id) + '&period=' + encodeURIComponent(ky))
      .then(function (res) { return res.json().then(function (j) { if (!res.ok) throw new Error(j.error || ('HTTP ' + res.status)); return j; }); })
      .then(function (j) {
        S.model[khoa] = j;
        if (S.cur === r.id) el.innerHTML = modelHtml(j, r, ky);
      })
      .catch(function (e) {
        el.innerHTML = '<div class="card"><h3>Data model</h3><p class="note">Could not read: ' + esc(e.message) + '</p></div>';
      });
  }

