// references.client.ts — «Reference figures» inside a metric of the Catalog (server side: references.js).
// The catalog page (catalog.client.ts) owns the dialog and the requests, and passes them in as `kit`.
(function () {
  'use strict';
  var K: any = null, L: any = null, M = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  function esc(v: any) { return K.esc(v); }
  function el(id: string) { return document.getElementById(id); }
  function at(ms: any) { return K.day(ms) + ' ' + new Date(ms + (window.dixiOff as any ? dixiOff(ms) : 0)).toISOString().slice(11, 16); }
  function css() {
    if (el('rfCss')) return;
    var s = document.createElement('style'); s.id = 'rfCss';
    s.textContent = '.rf-h{display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin:18px 0 8px}.rf-h h4{margin:0}.rf-h .ct-sp{flex:1}'
      + '.rf-r{display:grid;grid-template-columns:minmax(0,1fr) auto auto;gap:4px 14px;align-items:baseline}.rf-r .n{font-variant-numeric:tabular-nums;font-weight:600;text-align:right;overflow-wrap:anywhere}.rf-r p{grid-column:1/-1;margin:2px 0 0;overflow-wrap:anywhere}.rf-r .a{display:flex;gap:14px;flex-wrap:wrap}'
      + '.rf-old summary{cursor:pointer;color:var(--muted);font-size:13px;margin:4px 0 8px}.rf-pair{display:flex;gap:6px}.rf-pair>*{flex:1;min-width:0;margin:0!important}.rf-bad{color:var(--warn)}'
      + '@media(max-width:760px){.ct-f{grid-template-columns:minmax(0,1fr)}}@media(max-width:560px){.rf-r{grid-template-columns:minmax(0,1fr) auto}.rf-r .s{grid-column:1/-1}}';
    document.head.appendChild(s);
  }

  // ── the list, in the dialog of a metric ──
  function open(kit: any, ref: any) {
    K = kit; css();
    return K.get('_references/list?ref=' + encodeURIComponent(ref)).then(function (x: any) { L = x; draw(); })
      .catch(function (e: any) { if (el('rfBox')) el('rfBox')!.innerHTML = '<div class="ct-err">' + esc(e.message) + '</div>'; });
  }
  function badge(f: any) {
    return f.kind === 'match' ? '<span class="badge b-ok">Matches</span>' : f.kind === 'differs' ? '<span class="badge b-warn">Does not match</span>' : f.kind === 'nodata' ? '<span class="badge b-warn">No data</span>' : '<span class="badge b-mute">Not checked</span>';
  }
  function checked(f: any) {
    if (!f.at) return f.failed ? 'Could not be checked.' : 'Not checked yet.';
    if (f.failed) return ({ match: 'Matched', differs: 'Did not match', nodata: 'Had no data' }[f.kind as 'match']) + ' on ' + K.day(f.at) + '. Not checked since.';
    if (f.stale) return 'Checked ' + at(f.at) + '. The calculation changed after this check.';
    return 'Checked ' + at(f.at) + (f.kind !== 'match' && f.since < f.at && K.day(f.since) !== K.day(f.at) ? ', ' + (f.kind === 'nodata' ? 'no data' : 'different') + ' since ' + K.day(f.since) : '') + '.';
  }
  function name(f: any) { return esc(f.period) + (f.scope || []).map(function (s: any) { return ' · ' + esc(s.label) + ' = ' + esc(s.value); }).join(''); }
  function row(f: any) {
    if (L.hidden) return '<div class="ct-v rf-r"><b>' + esc(f.period) + '</b><span></span><span class="s">' + badge(f) + '</span><p class="note">' + checked(f) + '</p></div>';
    return '<div class="ct-v rf-r"><b>' + name(f) + '</b><span class="n" translate="no">' + esc(f.figure) + '</span><span class="s">' + badge(f) + '</span>'
      + (f.kind === 'differs' ? '<p><b>' + esc(f.gap) + '.</b> <span>Dixi calculates</span> <span translate="no">' + esc(f.value) + '</span>. ' + esc(f.why) + '</p>' : '')
      + (f.kind === 'nodata' ? '<p>The source has no rows for this period. It may delete old data.</p>' : '')
      + (f.error ? '<p class="rf-bad">Could not check: ' + esc(f.error) + '</p>' : '')
      + '<p class="note">' + checked(f) + (f.again ? ' It did not match a moment ago. Checking again at ' + at(f.again).slice(-5) + '.' : '') + (f.nights.all > 1 ? ' Matched on ' + f.nights.ok + ' of the last ' + f.nights.all + ' nights.' : '') + '</p>'
      + '<p class="note">' + esc(f.source) + ' · allowed difference ' + esc(f.allowed) + ' · ' + esc(String(f.by).split('@')[0]) + ', ' + K.day(f.entered) + '</p>'
      + (L.canEdit ? '<p class="a"><button type="button" class="ct-lnk" data-rf="replace" data-id="' + esc(f.id) + '">Replace</button><button type="button" class="ct-lnk" data-rf="remove" data-id="' + esc(f.id) + '">Remove</button></p>' : '') + '</div>';
  }
  function draw() {
    var b = el('rfBox'); if (!b) return;
    var n = L.figures.length, same = L.figures.filter(function (f: any) { return f.kind === 'match' && !f.failed && !f.stale; }).length;
    b.innerHTML = '<div class="rf-h"><h4>Reference figures</h4>' + (n ? '<span class="note">' + same + ' of ' + n + (n === 1 ? ' figure matches' : ' figures match') + '</span>' : '') + '<span class="ct-sp"></span>'
      + (L.canEdit && n ? '<button type="button" class="btn sm" data-rf="check">Check now</button>' : '') + (L.canEdit && n < L.max ? '<button type="button" class="btn sm" data-rf="add">Add figure</button>' : '') + '</div>'
      + (L.hidden && n ? '<p class="note" style="margin:0 0 8px">The figures are hidden because you do not see every row of the models behind this metric.</p>' : '')
      + (n ? L.figures.map(row).join('') : '<p class="note" style="margin:0">No reference figures.' + (L.canEdit ? ' Add a number you already trust, e.g. from a closed month. Dixi calculates it again every night and reports a difference.' : ' ' + esc(L.why)) + '</p>')
      + (n && L.canEdit ? '<p class="note">' + (L.certified ? 'Checked every night at ' + L.hour + ' and after a change of the model or the certified version. Reference figures run about ' + L.queries + (L.queries === 1 ? ' query' : ' queries') + ' a night.' : 'Checked every night once this metric is certified. Until then, use Check now.')
        + (L.isAdmin ? ' <button type="button" class="ct-lnk" data-rf="hour">Change time</button>' : '') + '</p><div id="rfHour"></div>' : '')
      + (L.ended.length ? '<details class="rf-old"><summary>Earlier figures (' + L.ended.length + ')</summary>' + L.ended.map(function (f: any) { return '<div class="ct-v rf-r"><b>' + name(f) + '</b><span class="n" translate="no">' + esc(f.figure) + '</span><span class="badge b-mute">' + (f.status === 'replaced' ? 'Replaced' : 'Removed') + '</span><p class="note">' + esc(f.source) + '</p><p class="note">' + (f.ended.by ? esc(f.ended.by.split('@')[0]) + ', ' : '') + K.day(f.ended.at) + ': ' + esc(f.ended.reason) + '</p></div>'; }).join('') + '</details>' : '')
      + '<div class="ct-err" id="rfErr" role="alert"></div>';
  }

  // ── the form ──
  function opts(xs: any, v?: any) { return xs.map(function (x: any) { return '<option value="' + esc(x[0]) + '"' + (x[0] === v ? ' selected' : '') + '>' + esc(x[1]) + '</option>'; }).join(''); }
  function closed(kind: any) {
    var y = Number(L.today.slice(0, 4)), m = Number(L.today.slice(5, 7)) - 1, out: any[] = [], i, d;
    if (kind === 'year') for (i = 1; i <= 10; i++) out.push([String(y - i), String(y - i)]);
    if (kind === 'quarter') for (i = 1; i <= 16; i++) { d = y * 4 + Math.floor(m / 3) - i; out.push([Math.floor(d / 4) + '-Q' + (d % 4 + 1), 'Q' + (d % 4 + 1) + ' ' + Math.floor(d / 4)]); }
    if (kind === 'month') for (i = 1; i <= 48; i++) { d = y * 12 + m - i; out.push([Math.floor(d / 12) + '-' + String(d % 12 + 1).padStart(2, '0'), M[d % 12] + ' ' + Math.floor(d / 12)]); }
    return out;
  }
  /** «12,480.5» → 12480.5; null when it is not a number written that way. */
  function parse(t: any) { t = String(t).replace(/[\s%]/g, ''); return /^-?(\d{1,3}(,\d{3})+|\d+)(\.\d+)?$/.test(t) ? Number(t.replace(/,/g, '')) : null; }
  function reads() {
    var t = el('rfFig')!.value.trim(), v = parse(t), pct = L.format === 'pct' ? '%' : L.unit ? ' ' + L.unit : '';
    el('rfReads')!.textContent = !t ? 'Enter it as it stands in your source. Dixi shows its own number after you save.' : v === null ? 'Not a number. Use a point for decimals, e.g. 12,480.50.'
      : 'Reads as ' + v.toLocaleString('en-US', { maximumFractionDigits: 10 }) + pct + (/^-?\d{1,3}\.\d{3}$/.test(t) ? '. The point separates decimals: for thousands, write ' + t.replace('.', ',') + '.' : '');
  }
  function common() {
    var has = function (m: any, f: any) { return m.fields.some(function (x: any) { return x.name.toLowerCase() === f.name.toLowerCase() || x.label.toLowerCase() === f.label.toLowerCase(); }); };
    return L.models.length ? L.models[0].fields.filter(function (f: any) { return f.type !== 'date' && L.models.every(function (m: any) { return has(m, f); }); }) : [];
  }
  function cond() { return '<div class="ct-row" data-rfcond><select class="ct-in" data-k="col" aria-label="Field">' + opts(common().map(function (f: any) { return [f.name, f.label]; })) + '</select><input class="ct-in" data-k="v" aria-label="Value" placeholder="North"><button type="button" class="btn sm" data-rf="uncond" aria-label="Remove">×</button></div>'; }
  function form(old: any) {
    var dated = L.models.every(function (m: any) { return m.fields.some(function (f: any) { return f.type === 'date'; }); }), pct = L.format === 'pct' ? ' in percent' : L.unit ? ' in ' + L.unit : '';
    var dl = K.dialog('<h3>' + (old ? 'Replace a reference figure' : 'Add a reference figure') + '</h3><p class="note" style="margin:0">' + (old ? name(old) + ', now ' + esc(old.figure) : 'A closed number that you trust. Dixi compares it with the metric over all rows.') + '</p><div class="ct-f">'
      + (old ? '' : '<label>Period<select class="ct-in" id="rfKind">' + opts([['month', 'Month'], ['quarter', 'Quarter'], ['year', 'Year'], ['range', 'From day to day'], ['value', 'Value of a field']], dated ? 'month' : 'value') + '</select></label><label id="rfWhich"></label>'
        + L.models.map(function (m: any) { return '<label class="w">' + (L.models.length > 1 ? 'Period field in ' + esc(m.name) : 'Period field') + '<select class="ct-in" data-rfby="' + esc(m.id) + '"></select></label>'; }).join('')
        + '<div class="w"><b style="font-size:13px">Scope</b><p class="note" style="margin:2px 0 0">Optional. A total can match while two regions are wrong.</p><div id="rfConds"></div>' + (common().length ? '<button type="button" class="ct-lnk" data-rf="cond" style="margin-top:6px">Add a condition</button>' : '') + '</div>')
      + '<label class="w">Figure' + pct + '<input class="ct-in" id="rfFig" inputmode="decimal" autocomplete="off" placeholder="' + (L.format === 'pct' ? '4.2' : '12,480.50') + '"><small id="rfReads" aria-live="polite"></small></label>'
      + '<div class="w"><b style="font-size:13px">Allowed difference</b><div class="rf-pair" style="margin-top:4px"><input class="ct-in" id="rfTol" inputmode="decimal" aria-label="Allowed difference" value="' + (old ? (old.tol.pct !== undefined ? old.tol.pct : old.tol.abs) : '0.1') + '"><select class="ct-in" id="rfTolKind" aria-label="Allowed difference is">' + opts([['pct', '% of the figure'], ['abs', L.format === 'pct' ? 'percentage points' : 'as an amount']], old && old.tol.pct === undefined ? 'abs' : 'pct') + '</select></div></div>'
      + '<label class="w">Where it comes from<input class="ct-in" id="rfSrc" maxlength="200" placeholder="Finance closing file, Nov 2026" value="' + esc(old ? old.source : '') + '"></label>'
      + (old ? '<label class="w">Why it is replaced<input class="ct-in" id="rfWhy" maxlength="300" placeholder="The books were closed again after returns"></label>' : '')
      + '</div><div class="ct-err" id="ctErr" role="alert"></div><div class="ct-act"><button type="button" class="btn" data-rf="back">Cancel</button><button type="button" class="btn primary" data-rf="save" data-id="' + esc(old ? old.id : '') + '">Check and save</button></div>');
    dl.dataset.form = '1';
    dl.oninput = function (e: any) { if (e.target.id === 'rfFig') reads(); };
    dl.onchange = function (e: any) { if (e.target.id === 'rfKind') which(); };
    if (!old) which();
    reads(); (el('rfKind') || el('rfFig'))!.focus();
  }
  function which() {
    var k = el('rfKind')!.value;
    el('rfWhich')!.innerHTML = k === 'range' ? 'First and last day<span class="rf-pair" style="display:flex"><input class="ct-in" id="rfFrom" type="date" aria-label="First day" max="' + L.today + '"><input class="ct-in" id="rfTo" type="date" aria-label="Last day" max="' + L.today + '"></span>'
      : k === 'value' ? 'Value<input class="ct-in" id="rfVal" placeholder="2026-11">' : ({ month: 'Month', quarter: 'Quarter', year: 'Year' }[k as 'month']) + '<select class="ct-in" id="rfVal">' + opts(closed(k)) + '</select>';
    L.models.forEach(function (m: any) {
      var s = document.querySelector('[data-rfby="' + m.id + '"]')!, fs = m.fields.filter(function (f: any) { return m.dateFilter ? f.name === m.dateFilter : k === 'value' || f.type === 'date'; });
      s.innerHTML = fs.length ? opts(fs.map(function (f: any) { return [f.name, f.label]; }), s.value) : '<option value="">No date field: choose “Value of a field”</option>';
    });
  }
  function err(e: any) { var m = document.querySelector('#ctDlg #ctErr'); if (m) { m.textContent = e.message; m.scrollIntoView({ block: 'nearest' }); } }
  function save(t: any) {
    var v = function (id: string) { var x = el(id); return x ? x.value.trim() : ''; }, fig = parse(v('rfFig')), tol = parse(v('rfTol'));
    if (fig === null) return err(new Error('Enter the figure as a number.'));
    if (tol === null) return err(new Error('Enter the allowed difference as a number.'));
    var b: Dict = { ref: L.ref, figure: fig, tol: v('rfTolKind') === 'pct' ? { pct: tol } : { abs: tol }, source: v('rfSrc') };
    if (t.id) { b.replaces = t.id; b.reason = v('rfWhy'); }
    else {
      var k = v('rfKind'); b.period = k === 'range' ? { kind: k, from: v('rfFrom'), to: v('rfTo') } : { kind: k, value: v('rfVal') };
      b.by = {}; [].slice.call(document.querySelectorAll('[data-rfby]')).forEach(function (s: any) { b.by[s.dataset.rfby] = s.value; });
      b.scope = [].slice.call(document.querySelectorAll('[data-rfcond]')).map(function (d: any) { return { col: d.querySelector('[data-k=col]').value, value: d.querySelector('[data-k=v]').value }; });
    }
    return busy('save', 'Checking…', K.get('_references/save', b)).then(function (x: any) {
      var f = x.figures.filter(function (y: any) { return y.id === x.saved; })[0] || {};
      K.toast(f.kind === 'match' ? 'Saved. It matches.' : f.kind === 'differs' ? 'Saved. It does not match.' : f.kind === 'nodata' ? 'Saved. The source has no data for this period.' : 'Saved. It could not be checked.', f.kind !== 'match');
      return K.refresh(L.ref);
    }).catch(err);
  }
  /** The button waits while the source answers. */
  function busy(what: string, text: string, p: any) {
    var b = document.querySelector('#ctDlg [data-rf=' + what + ']'), was = b && b.textContent; if (b) { b.disabled = true; b.textContent = text; }
    return p.finally(function () { if (b) { b.disabled = false; b.textContent = was; } });
  }
  function remove(f: any) {
    var dl = K.dialog('<h3>Remove a reference figure</h3><p class="note" style="margin:0">' + name(f) + ', ' + esc(f.figure) + '. Dixi stops checking it. It stays under “Earlier figures”.</p><div class="ct-f"><label class="w">Reason<input class="ct-in" id="rfWhy" maxlength="300"></label></div><div class="ct-err" id="ctErr" role="alert"></div><div class="ct-act"><button type="button" class="btn" data-rf="back">Cancel</button><button type="button" class="btn primary" data-rf="removed" data-id="' + esc(f.id) + '">Remove</button></div>');
    dl.dataset.form = '1'; el('rfWhy')!.focus();
  }
  function click(t: any) {
    var f = t.id && L.figures.filter(function (x: any) { return x.id === t.id; })[0];
    if (t.rf === 'add') return form(null);
    if (t.rf === 'replace') return form(f);
    if (t.rf === 'remove') return remove(f);
    if (t.rf === 'back') return K.show(L.ref);
    if (t.rf === 'save') return save(t);
    if (t.rf === 'removed') return K.get('_references/remove', { id: t.id, reason: el('rfWhy')!.value }).then(function () { K.toast('Removed.'); return K.refresh(L.ref); }).catch(err);
    if (t.rf === 'cond') { if (document.querySelectorAll('[data-rfcond]').length < 2) el('rfConds')!.insertAdjacentHTML('beforeend', cond()); return null; }
    if (t.rf === 'check') return busy('check', 'Checking…', K.get('_references/check', { ref: L.ref })).then(function (x: any) { L = x; draw(); return K.reload(); }).catch(function (e: any) { el('rfErr')!.textContent = e.message; });
    if (t.rf === 'hour') { el('rfHour')!.innerHTML = '<div class="ct-row" style="max-width:320px"><input class="ct-in" id="rfTime" type="time" aria-label="Time of the nightly check" value="' + L.hour + '"><button type="button" class="btn sm" data-rf="sethour">Save time</button></div><p class="note">For all metrics. Choose a time after the nightly load of your source.</p>'; el('rfTime')!.focus(); return null; }
    if (t.rf === 'sethour') return K.get('_references/hour', { hour: el('rfTime')!.value }).then(function (x: any) { L.hour = x.hour; draw(); K.toast('Saved.'); }).catch(function (e: any) { el('rfErr')!.textContent = e.message; });
    return null;
  }
  window.DIXI_REFERENCES = { open: open, click: function (t: any, b: any) { if (t.rf === 'uncond') b.closest('.ct-row').remove(); else click(t); } };
})();
