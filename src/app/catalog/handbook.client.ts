// handbook.client.ts — Catalog → Handbook (server side: handbook.js): the entries, their drafts, and the very text an AI receives.
// The catalog page (catalog.client.ts) owns the tabs, the dialog and the requests, and passes them in as `kit`.
(function () {
  'use strict';
  var KINDS = [['term', 'Term', 'Terms'], ['convention', 'Convention', 'Conventions'], ['exclusion', 'Exclusion', 'Exclusions'], ['event', 'Event', 'Events'], ['threshold', 'Threshold', 'Thresholds']];
  // What to write first. Each answer becomes one draft.
  var STARTERS = [
    ['convention', 'When does the fiscal year start?', 'The fiscal year starts on 1 April and is named after the year in which it ends.'],
    ['convention', 'Do sales figures include tax?', 'All sales amounts are without tax.'],
    ['convention', 'On which day are returns counted?', 'Returned goods are booked on the day they come back, not on the day of the sale.'],
    ['exclusion', 'Which locations or rows do not count?', 'Training shops do not count in sales figures, unless the person asks for them.'],
    ['term', 'Which short names do people use?', '"Express" stores are shops smaller than 200 m2.'],
    ['threshold', 'What is good and what is bad?', 'Shrinkage of a shop above 2 % of net sales is bad.'],
    ['event', 'What made the numbers unusual in the last 12 months?', 'The tills were offline and most sales are missing.'],
    ['convention', 'Is the data of today complete?', 'The last day is complete from 10:00 the next morning.']];
  var K: any = null, D: any = null, S = { q: '', dept: '*', table: '', retired: false }, tables: any = null, chosen: any[] = [], touched = false;
  function esc(v: any) { return K.esc(v); }
  function el(id: string) { return document.getElementById(id); }
  function kindName(k: any, many?: any) { var x = KINDS.filter(function (y) { return y[0] === k; })[0]; return x ? x[many ? 2 : 1] : k; }
  function deptName(id: any) { var d = D.departments.filter(function (x: any) { return x.id === id; })[0]; return id ? (d ? d.name : id) : 'Company'; }
  function who(m: any) { return String(m || '').split('@')[0]; }
  function css() {
    if (el('hbCss')) return;
    var s = document.createElement('style'); s.id = 'hbCss';
    s.textContent = '.hb-r{grid-template-columns:62px minmax(0,1fr) 210px 104px}.hb-r .t{overflow-wrap:anywhere}.hb-r .w{color:var(--muted);font-size:13px;overflow-wrap:anywhere}.hb-r .s{display:flex;gap:4px;flex-wrap:wrap;justify-content:flex-end}'
      + '.hb-pre{white-space:pre-wrap;overflow-wrap:anywhere;background:var(--surface-2);border:1px solid var(--line);border-radius:10px;padding:12px 14px;margin:6px 0 0;font:12.5px/1.55 ui-monospace,Consolas,monospace;max-height:320px;overflow:auto}'
      + '.hb-chips{display:flex;gap:6px;flex-wrap:wrap;margin-top:6px}.hb-chips button{border:1px solid var(--line);background:var(--surface-2);color:var(--text);border-radius:6px;padding:2px 8px;font:12.5px ui-monospace,Consolas,monospace;cursor:pointer}'
      + '.hb-q{display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:8px;margin-top:14px;text-align:left}.hb-q button{border:1px solid var(--line);background:var(--surface);color:var(--text);border-radius:10px;padding:10px 12px;font:inherit;text-align:left;cursor:pointer}.hb-q button:hover{border-color:var(--brand)}.hb-q small{display:block;color:var(--muted);margin-top:2px}'
      + '.hb-hint{background:var(--warn-soft);color:var(--warn);border-radius:8px;padding:8px 11px;margin:8px 0 0;font-size:13px}'
      + '@media(max-width:760px){.hb-r{grid-template-columns:52px minmax(0,1fr)}.hb-r .w,.hb-r .s{grid-column:2;justify-content:flex-start}}';
    document.head.appendChild(s);
  }

  // ── the list ──
  function open(kit: any) {
    K = kit; css();
    if (!D) K.body().innerHTML = '<p class="note">Loading the handbook…</p>';
    return Promise.all([K.get('_handbook/list'), tables ? 0 : K.get('_tables').then(function (t: any) { tables = t.tables.map(function (x: any) { return x.name; }); }).catch(function () { tables = []; })])
      .then(function (r) { D = r[0]; if (K.active()) draw(); });
  }
  function draw() {
    var b = K.body();
    if (!D.entries.length) {
      b.innerHTML = '<div class="ct-e"><p><b>The handbook is empty.</b></p><p>It holds what people here know and the data does not say. Every AI connected to Dixi receives the approved entries. Start with a question:</p><div class="hb-q">'
        + STARTERS.map(function (q, i) { return '<button type="button" data-hb="start" data-i="' + i + '"><b>' + esc(q[1]) + '</b><small>' + kindName(q[0]) + '</small></button>'; }).join('') + '</div></div>';
      return;
    }
    b.innerHTML = '<div class="ct-bar"><input class="ct-in" id="hbQ" type="search" style="width:260px" placeholder="Search entries" aria-label="Search entries" value="' + esc(S.q) + '">'
      + '<select class="ct-in" id="hbDept" aria-label="Belongs to"><option value="*">Company and all departments</option><option value=""' + (S.dept === '' ? ' selected' : '') + '>Company</option>' + D.departments.map(function (d: any) { return '<option value="' + esc(d.id) + '"' + (S.dept === d.id ? ' selected' : '') + '>' + esc(d.name) + '</option>'; }).join('') + '</select>'
      + '<input class="ct-in" id="hbT" list="hbTabs" style="width:220px" placeholder="Filter by table" aria-label="Filter by table" value="' + esc(S.table) + '">' + datalist()
      + '<label class="note"><input type="checkbox" id="hbOld"' + (S.retired ? ' checked' : '') + '> <span>Show retired</span></label><span class="ct-sp"></span>'
      + '<span class="note">Always sent: ' + D.always.size.toLocaleString('en-US') + ' of ' + D.always.max.toLocaleString('en-US') + ' characters</span></div><div id="hbList">' + list() + '</div>';
  }
  function datalist() { return '<datalist id="hbTabs">' + (tables || []).map(function (t: any) { return '<option value="' + esc(t) + '"></option>'; }).join('') + '</datalist>'; }
  function hit(x: any) {
    var q = S.q.trim().toLowerCase(), t = S.table.trim().toLowerCase(), all = [x].concat(x.draft ? [x.draft] : []);
    return (S.dept === '*' || x.dept === S.dept) && (S.retired || x.status !== 'retired') && all.some(function (v) {
      return (!q || (x.id + ' ' + v.kind + ' ' + v.text + ' ' + v.tables.join(' ')).toLowerCase().indexOf(q) >= 0) && (!t || v.always || v.tables.some(function (n: any) { return n.toLowerCase().indexOf(t) >= 0; })); });
  }
  function when(v: any) {
    return (v.kind === 'event' ? K.date(v.from) + (v.to === v.from ? '' : ' – ' + K.date(v.to)) + ' · ' : '') + (v.always ? '<span>Always</span>' : '<span translate="no">' + esc(v.tables.join(', ')) + '</span>');
  }
  function row(x: any, v: any) {
    var badge = x.status === 'retired' ? '<span class="badge b-mute">Retired</span>' : v === x.draft || x.status === 'draft' ? '<span class="badge b-warn">Draft</span>' : (x.draft ? '<span class="badge b-warn">New version</span>' : '') + (x.ended ? '<span class="badge b-mute">Past</span>' : x.old ? '<span class="badge b-warn">Check again</span>' : '');
    return '<button type="button" class="ct-r hb-r" data-hb="show" data-id="' + esc(x.id) + '"><b translate="no">' + esc(x.id) + '</b><span class="t" translate="no">' + esc(v.text) + '</span><span class="w">' + when(v) + (x.dept ? ' · ' + esc(deptName(x.dept)) : '') + '</span><span class="s">' + badge + '</span></button>';
  }
  function list() {
    var xs = D.entries.filter(hit), waiting = xs.filter(function (x: any) { return x.draft; }), rest = xs.filter(function (x: any) { return x.status !== 'draft'; });
    if (!xs.length) return '<p class="note">No results.</p>';
    return (waiting.length ? '<h3 class="ct-g">Waiting for approval</h3><div class="ct-rows">' + waiting.map(function (x: any) { return row(x, x.draft); }).join('') + '</div>' : '')
      + KINDS.map(function (k) { var g = rest.filter(function (x: any) { return x.kind === k[0]; }); return g.length ? '<h3 class="ct-g">' + k[2] + '</h3><div class="ct-rows">' + g.map(function (x: any) { return row(x, x); }).join('') + '</div>' : ''; }).join('');
  }

  // ── one entry ──
  function facts(x: any, v: any) {
    var r = function (a: string, b: any) { return b ? '<dt>' + a + '</dt><dd>' + b + '</dd>' : ''; }, m = D.metrics.filter(function (y: any) { return y.ref === v.metric; })[0];
    return '<dl class="ct-dl">' + r('Type', kindName(v.kind)) + r('Belongs to', esc(deptName(x.dept))) + r('Sent to AI', v.always ? 'Always' : 'With these tables') + r('Ask on reports', v.viewers ? 'May be used in answers to people who read reports' : 'Not used') + r('Tables', v.tables.length ? '<span translate="no">' + v.tables.map(esc).join('<br>') + '</span>' : '')
      + r('Dates', v.kind === 'event' ? K.date(v.from) + (v.to === v.from ? '' : ' – ' + K.date(v.to)) : '') + r('Metric', v.metric ? esc(m ? m.name : v.metric) : '') + r('Reason', esc(v.note)) + '</dl>';
  }
  function show(id: any) { return K.get('_handbook/get?id=' + encodeURIComponent(id)).then(card); }
  function card(x: any) {
    var used = x.status === 'approved', d = x.draft;
    K.dialog('<h3><span translate="no">' + esc(x.id) + '</span></h3>'
      + (x.status === 'draft' ? '' : '<p style="margin:8px 0 0;font-size:15px" translate="no">' + esc(x.text) + '</p>' + facts(x, x)
        + '<p class="note">Written by ' + esc(who(x.by)) + ', ' + K.day(x.at) + ' · approved by ' + esc(who(x.approvedBy)) + ', ' + K.day(x.approvedAt) + '</p>')
      + (x.status === 'retired' ? '<div class="hb-hint">Retired by ' + esc(who(x.retired.by)) + ', ' + K.day(x.retired.at) + '. No AI receives it.</div>' : '')
      + (x.ended ? '<div class="hb-hint">This event ended more than 13 months ago. An AI finds it only when it looks the dates up.</div>' : '')
      + (x.old ? '<div class="hb-hint">Nobody has checked this entry for 12 months.' + (x.canApprove ? ' <button type="button" class="ct-lnk" data-hb="confirm" data-id="' + esc(x.id) + '">Still correct</button>' : '') + '</div>' : '')
      + (d ? '<h4>' + (used ? 'New version waiting for approval' : 'Draft waiting for approval') + '</h4><div class="ct-v"><p style="margin:0;font-size:15px" translate="no">' + esc(d.text) + '</p>' + facts(x, d) + '<p class="note">Written by ' + esc(who(d.by)) + ', ' + K.day(d.at) + '</p>'
        + d.hints.map(function (h: any) { return '<div class="hb-hint">' + esc(h) + '</div>'; }).join('')
        + '<p>' + (x.canApprove ? '<button type="button" class="btn sm primary" data-hb="approve" data-id="' + esc(x.id) + '" data-at="' + d.at + '">Approve</button> ' : '<span class="note">' + (x.dept ? 'Approved by an owner of the department or an admin.' : 'Approved by an admin.') + '</span> ')
        + (x.canDrop ? '<button type="button" class="btn sm" data-hb="drop" data-id="' + esc(x.id) + '">Discard draft</button>' : '') + '</p></div>' : '')
      + (x.history.length ? '<h4>Earlier versions</h4>' + x.history.map(function (v: any) { return '<div class="ct-v"><span class="note">' + K.day(v.approvedAt) + ' · ' + esc(who(v.approvedBy)) + '</span><p translate="no">' + esc(v.text) + '</p></div>'; }).join('') : '')
      + '<div class="ct-err" id="ctErr" role="alert"></div><div class="ct-act">' + (used && x.canApprove ? '<button type="button" class="btn" data-hb="retire" data-id="' + esc(x.id) + '">Retire</button>' : '')
      + (x.status === 'retired' ? '' : '<button type="button" class="btn" data-hb="edit" data-id="' + esc(x.id) + '">' + (d || !used ? 'Edit draft' : 'New version') + '</button>') + '<button type="button" class="btn primary" data-close>Close</button></div>');
    return x;
  }

  // ── the form ──
  function form(x: any, start?: any) {
    var v = x ? x.draft || x : { kind: start ? start[0] : 'term', text: '', always: true, tables: [] }, sel = function (a: any, b: any) { return a === b ? ' selected' : ''; };
    var mine = D.departments.filter(function (d: any) { return d.mine; });
    chosen = v.tables.slice(); touched = !!x;
    var dl = K.dialog('<h3>' + (x ? esc(x.id) : 'New entry') + '</h3><p class="note" style="margin:0">One entry holds one fact. People who build reports, and the AI they connect, can read it. Do not enter personal data or unannounced plans.</p><div class="ct-f">'
      + (start ? '<p class="w" style="margin:0"><b>' + esc(start[1]) + '</b></p>' : '')
      + '<label>Type<select class="ct-in" id="hKind">' + KINDS.map(function (k) { return '<option value="' + k[0] + '"' + sel(k[0], v.kind) + '>' + k[1] + '</option>'; }).join('') + '</select></label>'
      + (x ? '<span></span>' : '<label>Belongs to<select class="ct-in" id="hDept"><option value="">Company</option>' + D.departments.map(function (d: any) { return '<option value="' + esc(d.id) + '"' + sel(d.id, S.dept !== '*' ? S.dept : !D.isAdmin && mine[0] ? mine[0].id : '') + '>' + esc(d.name) + '</option>'; }).join('') + '</select></label>')
      + '<label class="w">Text<textarea class="ct-in" id="hText" maxlength="' + D.max.text + '" placeholder="' + esc(start ? start[2] : STARTERS[4][2]) + '">' + esc(v.text) + '</textarea><small id="hLeft"></small></label>'
      + '<label id="hFromW">First day<input class="ct-in" id="hFrom" type="date" value="' + esc(v.from || '') + '"></label><label id="hToW">Last day<input class="ct-in" id="hTo" type="date" value="' + esc(v.to || '') + '"></label>'
      + '<label class="w" id="hMetricW">Metric<select class="ct-in" id="hMetric"><option value="">Select a metric</option>' + D.metrics.map(function (m: any) { return '<option value="' + esc(m.ref) + '"' + sel(m.ref, v.metric) + '>' + esc(m.name) + '</option>'; }).join('') + '</select>' + (D.metrics.length ? '' : '<small>No metrics yet. Define one under Metrics first.</small>') + '</label>'
      + '<label class="w">Sent to AI<select class="ct-in" id="hAlways"><option value="1"' + sel(true, v.always) + '>Always</option><option value=""' + sel(false, v.always) + '>Only when the AI looks at one of the tables below</option></select><small id="hWhy"></small></label>'
      + '<label class="w" style="display:flex;gap:8px;align-items:flex-start"><input type="checkbox" id="hViewers"' + (v.viewers ? ' checked' : '') + ' style="margin-top:3px"><span>Can be used to answer viewers<small style="display:block">The Ask assistant beside a report may tell this to everybody who can open the report.</small></span></label>'
      + '<div class="w"><label>Tables<input class="ct-in" id="hTable" list="hbTabs2" placeholder="sales.fact_sales" autocapitalize="off"></label>' + datalist().replace('hbTabs', 'hbTabs2') + '<button type="button" class="ct-lnk" data-hb="addtable" style="margin-top:6px">Add table</button><div class="hb-chips" id="hTables"></div></div>'
      + '<label class="w">Reason<input class="ct-in" id="hNote" maxlength="300" value="' + esc(x && x.draft ? v.note : '') + '"></label></div>'
      + '<div class="ct-err" id="ctErr" role="alert"></div><div class="ct-act"><button type="button" class="btn" data-close>Cancel</button><button type="button" class="btn' + (mayApprove(x) ? '' : ' primary') + '" id="hSave" data-hb="save" data-id="' + esc(x ? x.id : '') + '">Save draft</button><button type="button" class="btn primary" id="hSaveOk" data-hb="save" data-ok="1" data-id="' + esc(x ? x.id : '') + '">Save and approve</button></div>');
    dl.dataset.form = '1';
    dl.oninput = function (e: any) { if (e.target.id === 'hText') left(); };
    dl.onchange = function (e: any) { if (e.target.id === 'hAlways') touched = true; if (e.target.id === 'hTable') addTable(); kindOf(x); };
    chips(); left(); kindOf(x); el('hText')!.focus();
  }
  function mayApprove(x: any) { if (x) return x.canApprove; var d = el('hDept'), id = d ? d.value : ''; return id ? D.departments.some(function (y: any) { return y.id === id && y.mine; }) : D.isAdmin; }
  function left() { el('hLeft')!.textContent = el('hText')!.value.length + ' of ' + D.max.text + ' characters'; }
  function chips() { el('hTables')!.innerHTML = chosen.map(function (t, i) { return '<button type="button" data-hb="untable" data-i="' + i + '" aria-label="Remove ' + esc(t) + '" translate="no">' + esc(t) + ' ×</button>'; }).join(''); }
  function addTable() { var i = el('hTable')!, t = i.value.trim(); if (t && chosen.indexOf(t) < 0) chosen.push(t); i.value = ''; chips(); }
  function kindOf(x: any) {
    var k = el('hKind')!.value, on = function (id: string, y: boolean) { el(id)!.style.display = y ? '' : 'none'; };
    on('hFromW', k === 'event'); on('hToW', k === 'event'); on('hMetricW', k === 'threshold');
    if (!touched) el('hAlways')!.value = k === 'event' ? '' : '1';
    el('hWhy')!.textContent = el('hAlways')!.value ? 'Every AI receives it at the start. Tables are optional and tell the AI where the entry applies.' : k === 'exclusion' ? 'Select the table with the amounts as well, not only the list of shops or products: an AI that reads one table does not see the entries of another.' : 'Select every table for which the entry matters.';
    el('hSaveOk')!.style.display = mayApprove(x) ? '' : 'none';
  }
  function save(t: any) {
    addTable();
    var k = el('hKind')!.value, b: Dict = { kind: k, text: el('hText')!.value, always: !!el('hAlways')!.value, viewers: el('hViewers')!.checked, tables: chosen, note: el('hNote')!.value };
    if (t.id) b.id = t.id; else b.dept = el('hDept')!.value;
    if (k === 'event') { b.from = el('hFrom')!.value; b.to = el('hTo')!.value; }
    if (k === 'threshold') b.metric = el('hMetric')!.value;
    return act('save', b).then(function (x: any) {
      if (!x) return null;
      // Something to think about first: show it instead of approving over it.
      if (!t.ok || x.draft.hints.length) { K.toast('Draft saved.'); return card(x); }
      return act('approve', { id: x.id, at: x.draft.at }).then(function (y: any) { 
        if (y) { K.toast('Approved.'); K.close(); return y; }
        var why = el('ctErr')!.textContent; card(x); el('ctErr')!.textContent = why;         // saved, but it does not fit: say so next to the draft
        return null;
      });
    });
  }
  function act(what: string, b: any) {
    return K.get('_handbook/' + what, b).then(function (x: any) { return K.get('_handbook/list').then(function (d: any) { D = d; draw(); K.count(waiting()); return x; }); })
      .catch(function (e: any) { var m = document.querySelector('#ctDlg #ctErr'); if (m) { m.textContent = e.message; m.scrollIntoView({ block: 'nearest' }); } else K.toast(e.message, true); return null; });
  }
  function waiting() { return D.entries.filter(function (x: any) { return x.draft && x.canApprove; }).length; }

  // ── what an AI receives ──
  function preview() {
    var dl = K.dialog('<h3>What AI receives</h3><p class="note" style="margin:0">The exact text, approved entries only. AI in a chat receives both parts as one text inside the brief.</p><div class="ct-f"><label class="w">Table<input class="ct-in" id="hbP" list="hbTabs3" placeholder="Select a table" autocapitalize="off"></label></div>' + datalist().replace('hbTabs', 'hbTabs3') + '<div id="hbOut"></div><div class="ct-err" id="ctErr" role="alert"></div><div class="ct-act"><button type="button" class="btn primary" data-close>Close</button></div>');
    dl.dataset.form = '1'; dl.oninput = null;
    dl.onchange = function (e: any) { if (e.target.id === 'hbP') fill(); };
    return fill();
  }
  function fill() {
    var t = el('hbP')!.value.trim(), size = function (a: any, b: any) { return ' <span class="note">' + a.toLocaleString('en-US') + ' of ' + b.toLocaleString('en-US') + ' characters</span>'; };
    return K.get('_handbook/preview?table=' + encodeURIComponent(t)).then(function (p: any) {
      if (!el('hbOut')) return;
      el('hbOut')!.innerHTML = '<h4>At the start, with the authoring guide' + size(p.size.always, p.max.always) + '</h4>' + (p.start ? '<pre class="hb-pre" id="hbStart" translate="no">' + esc(p.start) + '</pre>' : '<p class="note">Nothing. No approved entry is sent always.</p>')
        + (t ? '<h4>When it looks at this table' + size(p.size.table, p.max.table) + '</h4>' + (p.table ? '<pre class="hb-pre" id="hbTable" translate="no">' + esc(p.table) + '</pre>' : '<p class="note">Nothing. No approved entry is about this table.</p>') : '');
    }).catch(function (e: any) { el('ctErr')!.textContent = e.message; });
  }

  function click(t: any) {
    if (t.hb === 'show') return show(t.id).catch(function (e: any) { K.toast(e.message, true); });
    if (t.hb === 'new') return form(null);
    if (t.hb === 'start') return form(null, STARTERS[Number(t.i)]);
    if (t.hb === 'edit') return K.get('_handbook/get?id=' + encodeURIComponent(t.id)).then(function (x: any) { form(x); });
    if (t.hb === 'save') return save(t);
    if (t.hb === 'preview') return preview();
    if (t.hb === 'addtable') return addTable();
    if (t.hb === 'untable') { chosen.splice(Number(t.i), 1); return chips(); }
    if (t.hb === 'approve') return act('approve', { id: t.id, at: Number(t.at) }).then(function (x: any) { if (x) { K.toast('Approved.'); card(x); } });
    if (t.hb === 'retire') return act('retire', { id: t.id }).then(function (x: any) { if (x) { K.toast('Retired.'); card(x); } });
    if (t.hb === 'confirm') return act('confirm', { id: t.id }).then(function (x: any) { if (x) { K.toast('Saved.'); card(x); } });
    if (t.hb === 'drop') return act('drop', { id: t.id }).then(function (x: any) { if (x) { K.toast('Draft discarded.'); if (x.left) show(t.id); else K.close(); } });
  }
  function input(e: any) {
    var t = e.target;
    if (t.id === 'hbQ') S.q = t.value; else if (t.id === 'hbDept') S.dept = t.value; else if (t.id === 'hbT') S.table = t.value; else if (t.id === 'hbOld') S.retired = t.checked; else return;
    el('hbList')!.innerHTML = list();
  }
  /** The number on the tab, before anybody opens it. */
  function count(kit: any) { return kit.get('_handbook/list').then(function (d: any) { K = kit; D = d; kit.count(waiting()); }).catch(function () { /* the tab says why when it is opened */ }); }
  window.DIXI_HANDBOOK = { waiting: count, open: open, click: click, input: input };
})();
