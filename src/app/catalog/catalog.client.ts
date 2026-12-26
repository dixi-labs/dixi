// catalog.client.ts — the Catalog page (server side: metrics.js, sources.js «tablesFor»).
//   Metrics  one definition for the whole company, and the numbers each department keeps for itself: meaning, formula, versions,
//            and the closed figures they are compared with (references.client.ts)
//   Tables   which report and which model reads a table or a column, and what can change with it; descriptions from dbt (dbt.client.ts)
//   Handbook what people know and the data does not say (handbook.client.ts)
//   Review   numbers that do not agree with the catalog, and definitions that repeat each other
(function () {
  'use strict';
  var S: Dict = { tab: 'metrics', q: '', tier: '*', tq: '', d: null, t: null, models: null, open: '' }, root: any = null;
  function $(q: string, r?: any) { return (r || root).querySelector(q); }
  function $$(q: string, r: any): any[] { return [].slice.call((r || root).querySelectorAll(q)); }
  function esc(v: any) { return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c as '&']; }); }
  function nn(n: any, w: string, ws?: string) { return Number(n).toLocaleString('en-US') + ' ' + (n === 1 ? w : ws || w + 's'); }
  function day(ms: any) { return new Date(ms + (window.dixiOff as any ? dixiOff(ms) : 0)).toISOString().slice(0, 10).split('-').reverse().join('/'); }
  function code(s: any) { return '<code translate="no">' + esc(s) + '</code>'; }
  function ref(r: any) { return '<button type="button" class="ct-lnk" data-ref="' + esc(r) + '" translate="no">' + esc(r) + '</button>'; }
  function get(u: string, b?: any) {
    return fetch(u, b ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) } : { cache: 'no-store' })
      .then(function (r) { return r.json().then(function (j: any) { if (!r.ok) throw new Error(j.error || 'HTTP ' + r.status); return j; }); });
  }
  function toast(t: any, bad?: boolean) { if (window.DIXI_TOAST) window.DIXI_TOAST(t, bad); }

  function css() {
    if (document.getElementById('ctCss')) return;
    var s = document.createElement('style'); s.id = 'ctCss';
    s.textContent = '.ct-bar{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin:0 0 14px}.ct-tabs{display:flex;gap:4px;background:var(--surface-2);border-radius:10px;padding:4px}.ct-tabs button{border:0;background:none;color:var(--muted);font:inherit;font-weight:600;border-radius:7px;padding:6px 14px;cursor:pointer}.ct-tabs button[aria-selected=true]{background:var(--surface);color:var(--text);box-shadow:0 1px 3px rgba(0,0,0,.14)}'
      + '.ct-in{border:1px solid var(--line);background:var(--surface);color:var(--text);border-radius:8px;padding:6px 10px;font:inherit;max-width:100%}.ct-sp{flex:1}'
      + '.ct-rows{border:1px solid var(--line);border-radius:12px;overflow:hidden;background:var(--surface)}.ct-r{display:grid;grid-template-columns:minmax(180px,1.3fr) minmax(0,2fr) 130px 110px;gap:14px;align-items:center;width:100%;text-align:left;font:inherit;color:var(--text);background:none;border:0;padding:11px 14px;cursor:pointer}.ct-r+.ct-r{border-top:1px solid var(--line)}.ct-r:hover{background:var(--surface-2)}.ct-r:focus-visible{outline:2px solid var(--brand);outline-offset:-2px}'
      + '.ct-r b,.ct-r small{display:block;overflow-wrap:anywhere}.ct-r small{color:var(--muted);font-size:12.5px}.ct-r .m{color:var(--muted);overflow:hidden;text-overflow:ellipsis;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical}.ct-r .n{text-align:right;color:var(--muted);font-size:13px}'
      + '.ct-g{margin:18px 0 8px;font-size:14px}.ct-g:first-child{margin-top:0}.ct-e{border:1px dashed var(--line);border-radius:12px;padding:26px;text-align:center;color:var(--muted)}.ct-e b{color:var(--text)}'
      + '.ct-d{width:min(680px,calc(100vw - 24px));max-width:none;max-height:calc(100vh - 40px);max-height:calc(100dvh - 40px);border:1px solid var(--line);border-radius:14px;background:var(--surface);color:var(--text);padding:20px 22px;overflow:auto}.ct-d::backdrop{background:rgba(10,14,24,.5)}.ct-d h3{margin:0 0 2px;font-size:17px;text-transform:none;letter-spacing:0;color:var(--text)}.ct-d h4{margin:18px 0 8px;font-size:14px}'
      + '.ct-dl{margin:14px 0 0;display:grid;grid-template-columns:140px minmax(0,1fr);gap:7px 12px}.ct-dl dt{color:var(--muted)}.ct-dl dd{margin:0;overflow-wrap:anywhere}.ct-d code{overflow-wrap:anywhere}.ct-v{border:1px solid var(--line);border-radius:10px;padding:10px 12px;margin:0 0 8px}.ct-v p{margin:4px 0 0}'
      + '.ct-f{display:grid;grid-template-columns:1fr 1fr;gap:12px 14px;margin:14px 0 0}.ct-f label{display:block;font-weight:600;font-size:13px}.ct-f label>*{display:block;width:100%;box-sizing:border-box;margin-top:4px;font-weight:400}.ct-f .w{grid-column:1/-1}.ct-f textarea{min-height:64px;resize:vertical}.ct-f small{color:var(--muted);font-weight:400}.ct-act{display:flex;gap:8px;justify-content:flex-end;flex-wrap:wrap;margin-top:18px;align-items:center}'
      + '.ct-lnk{border:0;background:none;padding:0;font:inherit;font-weight:600;color:var(--brand);cursor:pointer}.ct-lnk:hover{text-decoration:underline}.ct-err{background:var(--err-soft);color:var(--err);border-radius:8px;padding:9px 12px;margin:12px 0 0}.ct-err:empty{display:none}.ct-row{display:flex;gap:6px;margin:4px 0 0}.ct-row .ct-in{flex:1;min-width:0}'
      + '.ct-c{border:1px solid var(--line);border-radius:10px;padding:12px 14px;margin:0 0 8px;background:var(--surface)}.ct-c p{margin:4px 0 0}.ct-cols{display:flex;gap:6px;flex-wrap:wrap;margin-top:8px}.ct-cols button{border:1px solid var(--line);background:var(--surface-2);color:var(--text);border-radius:6px;padding:2px 8px;font:12.5px ui-monospace,Consolas,monospace;cursor:pointer}.ct-cols button[aria-pressed=true]{border-color:var(--brand);color:var(--brand)}'
      + '@media(max-width:760px){.ct-bar .ct-sp{display:none}.ct-r{grid-template-columns:minmax(0,1fr) auto}.ct-r .m{grid-column:1/-1;order:3}.ct-r .n{display:none}.ct-f,.ct-dl{grid-template-columns:1fr}.ct-dl{gap:2px}.ct-dl dd{margin-bottom:8px}}';
    document.head.appendChild(s);
  }

  // ── the page ──
  function render(el: any) {
    css(); root = el;
    if (!S.d) el.innerHTML = '<p class="note">Loading the catalog…</p>';
    load().then(draw).then(function () { return window.DIXI_HANDBOOK.waiting(KIT); }).catch(function (e: any) { el.innerHTML = '<div class="ct-e">' + esc(e.message) + '</div>'; });
  }
  function load() { return get('_metrics/list').then(function (d: any) { S.d = d; return d; }); }
  function todo() { return S.d.conflicts.length + S.d.reports.filter(function (x: any) { return x.state !== 'link'; }).length; }
  function draw() {
    var n = todo(), T = [['metrics', 'Metrics', ''], ['tables', 'Tables', ''], ['handbook', 'Handbook', S.hb ? ' ' + S.hb : ''], ['review', 'Review', n ? ' ' + n : '']];
    root.innerHTML = '<div class="ct-bar"><div class="ct-tabs" role="tablist" aria-label="Catalog">' + T.map(function (t) { return '<button type="button" role="tab" data-tab="' + t[0] + '" aria-selected="' + (S.tab === t[0]) + '"><span>' + t[1] + '</span>' + t[2] + '</button>'; }).join('') + '</div><span class="ct-sp"></span>'
      + (S.d.isAdmin && (S.tab === 'metrics' || S.tab === 'tables') ? '<button type="button" class="btn" data-dbt="open">Import from dbt</button>' : '')
      + (S.tab === 'metrics' ? (S.d.isAdmin ? '<button type="button" class="btn" data-depts>Departments</button>' : '') + '<button type="button" class="btn primary" data-new>New metric</button>' : S.tab === 'handbook' ? '<button type="button" class="btn" data-hb="preview">What AI receives</button><button type="button" class="btn primary" data-hb="new">New entry</button>' : '') + '</div><div id="ctBody"></div>';
    root.onclick = click; root.oninput = input; root.onchange = input;
    body();
  }
  function body() {
    if (S.tab === 'metrics') $('#ctBody').innerHTML = metrics();
    else if (S.tab === 'review') $('#ctBody').innerHTML = review();
    else if (S.tab === 'handbook') window.DIXI_HANDBOOK.open(KIT).catch(function (e: any) { $('#ctBody').innerHTML = '<div class="ct-e">' + esc(e.message) + '</div>'; });
    else { $('#ctBody').innerHTML = '<p class="note">Analyzing report SQL…</p>'; tables(); }
  }
  // What the Handbook tab borrows from this page: requests, the dialog, and the place to draw in.
  var KIT = { esc: esc, get: get, toast: toast, day: day, dialog: dialog, body: function () { return $('#ctBody'); }, active: function () { return S.tab === 'handbook' && !!$('#ctBody'); },
    date: function (iso: any) { return String(iso).split('-').reverse().join('/'); }, close: function () { document.getElementById('ctDlg')!.close(); }, reload: function () { S.t = null; return load().then(draw); }, count: function (n: any) { S.hb = n; var b = $('[data-tab=handbook]'); if (b) b.innerHTML = '<span>Handbook</span>' + (n ? ' ' + n : ''); } };
  // …and the reference figures of a metric.
  var RKIT = { esc: esc, get: get, toast: toast, day: day, dialog: dialog, show: show, reload: function () { return load().then(draw); }, refresh: function (r: any) { return load().then(function () { draw(); return show(r); }); } };
  function st(m: any) {
    return m.status === 'certified' ? '<span class="badge b-ok">Certified</span>' : m.status === 'replaced' ? '<span class="badge b-mute">Replaced</span>' : '<span class="badge b-warn">Draft</span>';
  }
  function dept(id: any) { var d = S.d.depts.filter(function (x: any) { return x.id === id; })[0]; return d ? d.name : id; }

  // ── Metrics ──
  function metrics() {
    var D = S.d;
    if (!D.metrics.length) return '<div class="ct-e"><p><b>No metrics defined.</b></p><p>A metric provides one certified calculation for all reports, dashboards and AI. Departments can define their own metrics.</p><button type="button" class="btn primary" data-new>Define a metric</button></div>';
    var q = S.q.trim().toLowerCase();
    var hit = D.metrics.filter(function (m: any) { return (S.tier === '*' || m.dept === S.tier) && (!q || (m.ref + ' ' + m.name + ' ' + m.desc + ' ' + m.aliases.join(' ')).toLowerCase().indexOf(q) >= 0); });
    var h = '<div class="ct-bar"><input class="ct-in" id="ctQ" type="search" style="width:280px" placeholder="Search metrics by name" aria-label="Search metrics" value="' + esc(S.q) + '"><select class="ct-in" id="ctTier" aria-label="Defined by"><option value="*">Company and all departments</option><option value=""' + (S.tier === '' ? ' selected' : '') + '>Company</option>'
      + D.depts.map(function (d: any) { return '<option value="' + esc(d.id) + '"' + (S.tier === d.id ? ' selected' : '') + '>' + esc(d.name) + '</option>'; }).join('') + '</select></div><div id="ctList">';
    return h + list(hit) + '</div>';
  }
  function list(ms: any) {
    if (!ms.length) return '<p class="note">No results.</p>';
    var g: Dict = {}, order: any[] = []; ms.forEach(function (m: any) { if (!g[m.dept]) { g[m.dept] = []; order.push(m.dept); } g[m.dept].push(m); });
    return order.map(function (k) {
      return '<h3 class="ct-g">' + (k ? esc(dept(k)) : 'Company') + '</h3><div class="ct-rows">' + g[k].map(function (m: any) {
        return '<button type="button" class="ct-r" data-ref="' + esc(m.ref) + '"><span><b>' + esc(m.name) + '</b><small translate="no">' + esc(m.ref) + '</small></span><span class="m">' + (m.desc ? esc(m.desc) : code(m.expr)) + '</span><span>' + st(m) + (m.pending ? ' <span class="badge b-warn">New version</span>' : '') + (m.reference.check === 'does not match' ? ' <span class="badge b-warn" title="Dixi no longer calculates a reference figure of this metric">Does not match</span>' : '') + (m.dbt ? ' <span class="badge ' + (m.dbt.gone || m.dbt.stale ? 'b-warn' : 'b-mute') + '">dbt</span>' : '') + '</span><span class="n">' + (m.reports ? nn(m.reports, 'report') : 'Not used') + '</span></button>';
      }).join('') + '</div>';
    }).join('');
  }
  function dialog(html: string) {
    var dl = document.getElementById('ctDlg') || document.body.appendChild(document.createElement('dialog')); dl.id = 'ctDlg'; dl.className = 'ct-d'; dl.innerHTML = html;
    dl.onclick = function (e) { if (e.target === dl) return dl.dataset.form ? null : dl.close(); click(e); };
    dl.onchange = dl.oninput = null;                       // of the form shown before this one
    delete dl.dataset.form; if (!dl.open) dl.showModal(); dl.scrollTop = 0;
    return dl;
  }
  function where(v: any) {
    var x = v.kind === 'sql' ? (v.rows || []) : (v.filters || []).map(function (f: any) { return f.col + ({ in: ' is ', notin: ' is not ', gte: ' at least ', lte: ' at most ', contains: ' contains ', isnull: ' is empty', notnull: ' is not empty' }[f.op as 'in'] || ' ') + (f.values ? f.values.join(', ') : f.value === undefined ? '' : f.value); });
    return x.map(esc).join('<br>');
  }
  function show(r: any) {
    return get('_metrics/get?ref=' + encodeURIComponent(r)).then(function (m: any) {
      var row = function (a: string, b: any) { return b ? '<dt>' + a + '</dt><dd>' + b + '</dd>' : ''; }, v = m.versions.filter(function (x: any) { return x.n === m.version; })[0];
      dialog('<div style="display:flex;gap:10px;align-items:start"><div style="flex:1;min-width:0"><h3>' + esc(m.name) + '</h3><span class="note"><span translate="no">' + esc(m.ref) + '</span> · ' + (m.dept ? esc(dept(m.dept)) : 'Company') + '</span></div>' + st(m) + '</div>'
        + (m.replacedBy ? '<div class="ct-err">Replaced by ' + ref(m.replacedBy) + '</div>' : '')
        + '<dl class="ct-dl">' + row('Meaning', esc(m.desc)) + row('Formula', code(m.expr)) + row('Model', v && v.kind === 'model' ? esc(v.modelName) : '') + row('Scope', v ? where(v) : '') + row('Built on', m.uses.map(ref).join(', ')) + row('Differs from', m.variantOf ? ref(m.variantOf) + ': ' + esc(m.differs) : '')
        + row('Other names', esc(m.aliases.join(', '))) + row('Favorable when', m.good ? (m.good === 'up' ? 'Higher' : 'Lower') : '') + row('Owner', esc(m.owner)) + (m.dbt ? row('From dbt', window.DIXI_DBT.origin(m, KIT)) : '') + row('Used in', m.reports.length ? m.reports.map(function (x: any) { return '<button type="button" class="ct-lnk" data-rep="' + esc(x.id) + '">' + esc(x.title) + '</button>' + (x.state === 'ok' ? '' : ' <span class="badge b-warn">' + ({ variant: 'Documented difference', newer: 'Older version', draft: 'Draft', unread: 'Not compared' }[x.state as 'variant'] || 'Differs') + '</span>'); }).join('<br>') : 'No reports') + '</dl>'
        + (m.replacedBy ? '' : '<div id="rfBox"><h4>Reference figures</h4><p class="note">Loading…</p></div>') + '<h4>Versions</h4>' + m.versions.map(function (x: any) {
          return '<div class="ct-v"><b>Version ' + x.n + '</b> ' + (x.status === 'certified' ? '<span class="badge b-ok">Certified</span>' : x.status === 'draft' ? '<span class="badge b-warn">Draft</span>' : '<span class="badge b-mute">Earlier</span>') + ' <span class="note">' + esc(String(x.by).split('@')[0]) + ', ' + day(x.at) + (x.certifiedBy ? ' · certified by ' + esc(x.certifiedBy.split('@')[0]) + ', ' + day(x.certifiedAt) : '') + '</span><p>' + code(x.expr) + '</p>' + (x.table ? '<p class="note">Table: <span translate="no">' + esc(x.table) + '</span></p>' : '') + (where(x) ? '<p class="note">Scope: ' + where(x) + '</p>' : '') + (x.note ? '<p class="note">' + esc(x.note) + '</p>' : '')
            + (x.status === 'draft' && !m.replacedBy ? '<p>' + (m.canCertify ? '<button type="button" class="btn sm primary" data-cert="' + x.n + '" data-for="' + esc(m.ref) + '">Certify</button> ' : '') + (x.n === m.versions[0].n ? '<button type="button" class="btn sm" data-drop="' + esc(m.ref) + '">Discard draft</button>' : '') + '</p>' + (m.canCertify && m.reports.length ? '<p class="note">' + nn(m.reports.length, 'report uses', 'reports use') + ' this metric. Each report retains its version until the report owner changes it.</p>' : '') : '') + '</div>';
        }).join('') + '<div class="ct-err" id="ctErr"></div><div class="ct-act">' + (m.dept && S.d.isAdmin && !m.replacedBy ? '<button type="button" class="btn" data-promote="' + esc(m.ref) + '">Promote to company metric</button>' : '') + (m.replacedBy ? '' : '<button type="button" class="btn" data-edit="' + esc(m.ref) + '">' + (m.status === 'certified' ? 'New version' : 'Edit') + '</button>') + '<button type="button" class="btn primary" data-close>Close</button></div>');
      if (!m.replacedBy) window.DIXI_REFERENCES.open(RKIT, m.ref);
      return m;
    });
  }

  // ── the form ──
  var OPS = [['in', 'is one of'], ['notin', 'is not one of'], ['gte', 'at least'], ['lte', 'at most'], ['contains', 'contains'], ['isnull', 'is empty'], ['notnull', 'is not empty']];
  function cond(f?: any) { f = f || { op: 'in' }; return '<div class="ct-row" data-cond><select class="ct-in" data-k="col" aria-label="Field"></select><select class="ct-in" data-k="op" aria-label="Condition">' + OPS.map(function (o) { return '<option value="' + o[0] + '"' + (o[0] === f.op ? ' selected' : '') + '>' + o[1] + '</option>'; }).join('') + '</select><input class="ct-in" data-k="v" aria-label="Value" placeholder="completed, paid" value="' + esc(f.values ? f.values.join(', ') : f.value === undefined ? '' : f.value) + '" data-col="' + esc(f.col || '') + '"><button type="button" class="btn sm" data-uncond aria-label="Remove">×</button></div>'; }
  function form(m: any) {
    var isNew = !m, v = m && m.versions[0] || {}, ready = S.models ? Promise.resolve() : get('_models/list').then(function (x: any) { S.models = x.models || []; }).catch(function () { S.models = []; });
    return ready.then(function () {
      var kind = v.kind || (S.models.length ? 'model' : 'sql'), mayName = isNew || m.canCertify || m.status !== 'certified';
      var mine = S.d.depts.filter(function (d: any) { return S.d.isAdmin || d.mine; }), sel = function (a: any, b: any) { return a === b ? ' selected' : ''; }, dis = mayName ? '' : ' disabled';
      var dl = dialog('<h3>' + (isNew ? 'New metric' : esc(m.name)) + '</h3><p class="note" style="margin:0">' + (isNew ? 'New metrics are saved as drafts. ' : m.status === 'certified' ? 'The certified version remains in use until the new version is certified. ' : '') + 'Company metrics are certified by an admin, department metrics by a department owner or an admin.</p><div class="ct-f">'
        + (isNew ? '<label>Defined by<select class="ct-in" id="fDept"><option value="">Company (shared by all departments)</option>' + S.d.depts.map(function (d: any) { return '<option value="' + esc(d.id) + '"' + sel(d.id, S.tier !== '*' ? S.tier : !S.d.isAdmin && mine[0] ? mine[0].id : '') + '>' + esc(d.name) + '</option>'; }).join('') + '</select></label><label>Short name<input class="ct-in" id="fId" placeholder="net_revenue" maxlength="40" autocapitalize="off"></label>' : '')
        + '<label>Name<input class="ct-in" id="fName" maxlength="80" placeholder="Net revenue" value="' + esc(m ? m.name : '') + '"' + dis + '></label><label>Other names<input class="ct-in" id="fAlias" placeholder="Net sales, NSR" value="' + esc(m ? m.aliases.join(', ') : '') + '"' + dis + '></label>'
        + '<label class="w">Meaning<textarea class="ct-in" id="fDesc" maxlength="400" placeholder="Sales after returns, before VAT"' + dis + '>' + esc(m ? m.desc : '') + '</textarea></label>'
        + '<label class="w">Calculation method<select class="ct-in" id="fKind"><option value="model"' + sel(kind, 'model') + '>Explore model (calculated by Dixi)</option><option value="derived"' + sel(kind, 'derived') + '>From other metrics</option><option value="sql"' + sel(kind, 'sql') + '>SQL expression (for comparison with reports only)</option></select></label>'
        + '<label class="w" id="fModelW">Model<select class="ct-in" id="fModel">' + S.models.map(function (x: any) { return '<option value="' + esc(x.id) + '"' + sel(x.id, v.model) + '>' + esc(x.name) + '</option>'; }).join('') + '</select></label>'
        + '<label class="w">Formula<textarea class="ct-in" id="fExpr" spellcheck="false" style="font-family:ui-monospace,Consolas,monospace">' + esc(v.expr || '') + '</textarea><small id="fHint"></small></label>'
        + '<div class="w" id="fRowsW"><b style="font-size:13px">Scope</b><div id="fConds">' + (v.filters || []).map(cond).join('') + '</div><button type="button" class="ct-lnk" data-cond style="margin-top:6px">Add a condition</button></div>'
        + '<label class="w" id="fSqlW">Scope<textarea class="ct-in" id="fSql" spellcheck="false" placeholder="status = \'completed\'">' + esc((v.rows || []).join('\n')) + '</textarea><small>One condition per line, in the same form as in the report SQL.</small></label>'
        + '<label>Shown as<select class="ct-in" id="fFmt"' + dis + '>' + window.DixiLook.FORMAT_NAMES.map(function (o: any) { return '<option value="' + o[0] + '"' + sel(o[0], m ? m.format : 'number') + '>' + o[1] + '</option>'; }).join('') + '</select></label><label>Favorable when<select class="ct-in" id="fGood"' + dis + '><option value="">Not specified</option><option value="up"' + sel('up', m && m.good) + '>Higher</option><option value="down"' + sel('down', m && m.good) + '>Lower</option></select></label>'
        + '<label>Owner<input class="ct-in" id="fOwner" maxlength="120" placeholder="Finance" value="' + esc(m ? m.owner : '') + '"' + dis + '></label><label>Differs from<select class="ct-in" id="fVar"' + dis + '><option value="">No related metric</option>' + S.d.metrics.filter(function (x: any) { return !x.dept && (!m || x.ref !== m.ref) && x.status !== 'replaced'; }).map(function (x: any) { return '<option value="' + esc(x.ref) + '"' + sel(x.ref, m && m.variantOf) + '>' + esc(x.name) + '</option>'; }).join('') + '</select></label>'
        + '<label class="w" id="fDiffW">Description of difference<input class="ct-in" id="fDiff" maxlength="300" placeholder="Excludes closed stores" value="' + esc(m ? m.differs : '') + '"' + dis + '></label>'
        + '<label class="w">Reason for this version<input class="ct-in" id="fNote" maxlength="300"></label></div><div class="ct-err" id="ctErr" role="alert"></div><div class="ct-act"><button type="button" class="btn" data-close>Cancel</button><button type="button" class="btn primary" data-save="' + esc(m ? m.ref : '') + '">Save draft</button></div>');
      dl.dataset.form = '1';
      dl.onchange = function (e) { if (/^(fKind|fModel|fVar)$/.test(e.target!.id)) kindOf(dl); };
      kindOf(dl);
      var f = $('#fId', dl) || $('#fExpr', dl); if (f) f.focus();
    });
  }
  var cols: Dict = {};
  function kindOf(dl: any) {
    var k = $('#fKind', dl).value, on = function (id: string, x: boolean) { $(id, dl).style.display = x ? '' : 'none'; };
    on('#fModelW', k === 'model'); on('#fRowsW', k === 'model'); on('#fSqlW', k === 'sql'); on('#fDiffW', !!$('#fVar', dl).value);
    var hint = function (t: any) { $('#fHint', dl).textContent = t; };
    $('#fExpr', dl).placeholder = { model: 'SUM([Net sales]) / SUM([Orders])', derived: '[net_revenue] / [orders]', sql: 'SUM(fact_sales.net_amount)' }[k as 'model'];
    if (k === 'derived') return hint('Reference metrics by short name: ' + S.d.metrics.filter(function (x: any) { return x.status !== 'replaced'; }).slice(0, 12).map(function (x: any) { return '[' + x.ref + ']'; }).join(' '));
    if (k === 'sql') return hint('One expression, using the table and column names of the source.');
    var id = $('#fModel', dl).value; if (!id) return hint('No models available. Create a model in Explore → Models, or select SQL expression.');
    (cols[id] ? Promise.resolve(cols[id]) : get('_models/get?id=' + encodeURIComponent(id)).then(function (j: any) { return (cols[id] = j.model.fields); })).then(function (fs: any) {
      hint('Fields: ' + fs.filter(function (f: any) { return f.role === 'measure'; }).concat(fs.filter(function (f: any) { return f.role !== 'measure'; })).slice(0, 14).map(function (f: any) { return '[' + f.label + ']'; }).join(' '));
      $$('[data-cond] select[data-k=col]', dl).forEach(function (s: any) { var current = s.value || $('[data-k=v]', s.parentNode).dataset.col; s.innerHTML = fs.map(function (f: any) { return '<option value="' + esc(f.name) + '"' + (f.name === current ? ' selected' : '') + '>' + esc(f.label) + '</option>'; }).join(''); });
    }).catch(function (e: any) { hint(e.message); });
  }
  function save(r: any) {
    var dl = document.getElementById('ctDlg'), v = function (id: string) { var x = $(id, dl); return x ? x.value : undefined; }, b: Dict = { kind: v('#fKind'), expr: v('#fExpr'), note: v('#fNote') };
    if (r) b.ref = r; else { b.dept = v('#fDept'); b.id = v('#fId'); }
    if (!$('#fName', dl).disabled) Object.assign(b, { name: v('#fName'), aliases: v('#fAlias'), desc: v('#fDesc'), format: v('#fFmt'), good: v('#fGood'), owner: v('#fOwner'), variantOf: v('#fVar'), differs: v('#fVar') ? v('#fDiff') : '' });
    if (b.kind === 'model') {
      b.model = v('#fModel');
      b.filters = $$('div[data-cond]', dl).map(function (x) { var op = $('[data-k=op]', x).value, t = $('[data-k=v]', x).value; return Object.assign({ col: $('[data-k=col]', x).value, op: op }, op === 'in' || op === 'notin' ? { values: t.split(',').map(function (y: any) { return y.trim(); }).filter(Boolean) } : { value: t.trim() }); });
    }
    if (b.kind === 'sql') b.rows = v('#fSql').split('\n');
    return act('_metrics/save', b).then(function (m: any) { if (m) { toast('Draft saved.'); show(m.ref); } });
  }
  function act(u: string, b: any) {
    return get(u, b).then(function (x: any) { return load().then(function () { draw(); return x; }); }).catch(function (e: any) { var el = document.querySelector('#ctDlg #ctErr'); if (el) { el.textContent = e.message; el.scrollIntoView({ block: 'nearest' }); } else toast(e.message, true); });
  }
  function depts() {
    var dl = dialog('<h3>Departments</h3><p class="note" style="margin:0">Owners certify the metrics of their department. Other departments can use these metrics under the full name, such as <span translate="no">marketing.cac</span>.</p>'
      + S.d.depts.map(function (d: any) { return '<div class="ct-v"><b>' + esc(d.name) + '</b> <span class="note" translate="no">' + esc(d.id) + '</span><p class="note">' + (d.owners && d.owners.length ? esc(d.owners.join(', ')) : 'No owner. Metrics are certified by an admin.') + '</p><button type="button" class="ct-lnk" data-dept="' + esc(d.id) + '">Edit</button></div>'; }).join('')
      + '<h4>Add or edit a department</h4><div class="ct-f" style="margin:0"><label>Short name<input class="ct-in" id="dId" placeholder="marketing" maxlength="30"></label><label>Name<input class="ct-in" id="dName" placeholder="Marketing" maxlength="60"></label><label class="w">Owners (email addresses)<input class="ct-in" id="dOwn"></label></div><div class="ct-err" id="ctErr" role="alert"></div><div class="ct-act"><button type="button" class="btn" data-close>Close</button><button type="button" class="btn primary" data-savedept>Save department</button></div>');
    dl.dataset.form = '1';
  }

  // ── Tables ──
  function tables() {
    (S.t ? Promise.resolve(S.t) : get('_tables').then(function (t: any) { return (S.t = t); })).then(function (t: any) {
      if (S.tab !== 'tables') return;
      $('#ctBody').innerHTML = (!t.tables.length ? '<div class="ct-e"><p><b>No tables found.</b></p><p>Tables used by reports with SQL queries appear here.</p></div>'
        : '<div class="ct-bar"><input class="ct-in" id="ctTq" type="search" style="width:320px" placeholder="Search tables and columns" aria-label="Search tables and columns" value="' + esc(S.tq) + '"></div><div id="ctTabs">' + tableList() + '</div>'
          + (t.blind.length ? '<p class="note">Tables could not be identified for ' + nn(t.blind.length, 'query', 'queries') + ': ' + t.blind.slice(0, 8).map(function (b: any) { return esc(b.title) + ' (' + esc(b.query) + ')'; }).join(', ') + '</p>' : '')) + '<div id="ctDbt"></div>';
      window.DIXI_DBT.others(KIT, S.tq);
    }).catch(function (e: any) { if (S.tab === 'tables') $('#ctBody').innerHTML = '<div class="ct-e">' + esc(e.message) + '</div>'; });
  }
  function tableList() {
    var q = S.tq.trim().toLowerCase(), one = function (c: any) { return c.toLowerCase(); };
    var ts = S.t.tables.map(function (t: any) {
      var all: any[] = []; t.reports.concat(t.models).forEach(function (r: any) { r.cols.forEach(function (c: any) { if (all.map(one).indexOf(one(c)) < 0) all.push(c); }); });
      return { t: t, cols: all.sort(), hitT: (t.name + ' ' + (t.dbt ? t.dbt.desc : '')).toLowerCase().indexOf(q) >= 0, hitC: q ? all.filter(function (c) { return one(c).indexOf(q) >= 0; }) : [] };
    }).filter(function (x: any) { return !q || x.hitT || x.hitC.length; });
    if (!ts.length) return '<p class="note">No report or model uses this table or column.</p>';
    return ts.slice(0, 100).map(function (x: any) {
      var t = x.t, c = q && !x.hitT && x.hitC.length === 1 ? x.hitC[0] : S.col && S.col.t === t.key ? S.col.c : '', has = function (r: any) { return !c || r.cols.map(one).indexOf(one(c)) >= 0; };
      var rs = t.reports.filter(has), ms = t.models.filter(has);
      return '<div class="ct-c"><b translate="no">' + esc(t.name) + '</b> <span class="note">' + nn(t.reports.length, 'report') + (t.models.length ? ', ' + nn(t.models.length, 'model') : '') + (t.hidden ? ', and ' + nn(t.hidden, 'report') + ' you cannot edit' : '') + '</span>'
        + window.DIXI_DBT.note(t, KIT)
        + '<div class="ct-cols">' + x.cols.slice(0, 60).map(function (k: any) { return '<button type="button" data-col="' + esc(k) + '" data-t="' + esc(t.key) + '" aria-pressed="' + (one(k) === one(c)) + '"' + window.DIXI_DBT.tip(t, k, KIT) + ' translate="no">' + esc(k) + '</button>'; }).join('') + '</div>'
        + (c ? window.DIXI_DBT.column(t, c, KIT) + '<p class="note">Items that use ' + code(c) + ':</p>' : '')
        + rs.map(function (r: any) { return '<p><button type="button" class="ct-lnk" data-rep="' + esc(r.id) + '">' + esc(r.title) + '</button> <span class="note">' + (r.queries.length === 1 ? 'query ' : 'queries ') + '<span translate="no">' + esc(r.queries.join(', ')) + '</span>' + (r.shows.length ? ' · ' + esc(r.shows.slice(0, 6).join(', ')) + (r.shows.length > 6 ? '…' : '') : '') + '</span></p>'; }).join('')
        + ms.map(function (m: any) { return '<p>' + esc(m.name) + ' <span class="note">Explore model</span></p>'; }).join('') + (!rs.length && !ms.length ? '<p class="note">No accessible report or model uses this column.</p>' : '') + '</div>';
    }).join('');
  }

  // ── Review ──
  function review() {
    var D = S.d, bad = D.reports.filter(function (x: any) { return x.state !== 'link'; }), link = D.reports.filter(function (x: any) { return x.state === 'link'; });
    if (!bad.length && !link.length && !D.conflicts.length && !D.log.length) return '<div class="ct-e"><p><b>No items to review.</b></p><p>Reports with metric definitions are compared with the catalog.</p></div>';
    var card = function (x: any) { return '<div class="ct-c"><button type="button" class="ct-lnk" data-rep="' + esc(x.report) + '">' + esc(x.title) + '</button><p>' + esc(x.text) + '</p>' + (x.why.length ? '<p class="note">' + esc(x.why.join(' ')) + '</p>' : '') + (x.ref ? '<p class="note">' + ref(x.ref) + '</p>' : '') + '</div>'; };
    var h = '';
    if (bad.length) h += '<h3 class="ct-g">Reports that differ from the catalog</h3>' + bad.map(card).join('');
    if (D.conflicts.length) h += '<h3 class="ct-g">Overlapping definitions</h3>' + D.conflicts.map(function (c: any) { return '<div class="ct-c"><p style="margin:0">' + esc(c.text) + '</p><p class="note">' + c.refs.map(ref).join(' · ') + '</p></div>'; }).join('');
    if (link.length) h += '<h3 class="ct-g">Matching metrics not linked to the catalog</h3>' + link.map(card).join('');
    if (D.log.length) h += '<h3 class="ct-g">Published with an override reason</h3>' + D.log.map(function (l: any) { return '<div class="ct-c"><button type="button" class="ct-lnk" data-rep="' + esc(l.report) + '">' + esc(l.report) + '</button> <span class="note">' + esc(String(l.by).split('@')[0]) + ', ' + day(l.at) + '</span><p>' + esc(l.reason) + '</p><p class="note">' + esc(l.items.map(function (i: any) { return i.name + ' → ' + i.ref; }).join(', ')) + '</p></div>'; }).join('');
    return h;
  }

  // ── events ──
  function input(e: any) {
    var t = e.target;
    if (S.tab === 'handbook') return window.DIXI_HANDBOOK.input(e);
    if (t.id === 'ctQ' || t.id === 'ctTier') { if (t.id === 'ctQ') S.q = t.value; else S.tier = t.value; var q = S.q.trim().toLowerCase(); $('#ctList').innerHTML = list(S.d.metrics.filter(function (m: any) { return (S.tier === '*' || m.dept === S.tier) && (!q || (m.ref + ' ' + m.name + ' ' + m.desc + ' ' + m.aliases.join(' ')).toLowerCase().indexOf(q) >= 0); })); }
    if (t.id === 'ctTq') { S.tq = t.value; S.col = null; if ($('#ctTabs')) $('#ctTabs').innerHTML = tableList(); window.DIXI_DBT.others(KIT, S.tq); }
  }
  function click(e: any) {
    var b = e.target.closest('button'); if (!b || b.disabled) return; var t = b.dataset, dl = document.getElementById('ctDlg');
    if (t.dbt) window.DIXI_DBT.click(t, KIT);
    else if (t.hb) window.DIXI_HANDBOOK.click(t);
    else if (t.rf) window.DIXI_REFERENCES.click(t, b);
    else if (t.tab) { S.tab = t.tab; draw(); $('[data-tab="' + t.tab + '"]').focus(); }
    else if (t.ref) show(t.ref).catch(function (x: any) { toast(x.message, true); });
    else if (t.new !== undefined) form(null);
    else if (t.edit) get('_metrics/get?ref=' + encodeURIComponent(t.edit)).then(form);
    else if (t.save !== undefined) save(t.save);
    else if (t.close !== undefined) dl!.close();
    else if (t.cert) act('_metrics/certify', { ref: t.for, n: Number(t.cert) }).then(function (m: any) { if (m) { toast('Certified.'); show(m.ref); } });
    else if (t.drop) act('_metrics/drop', { ref: t.drop }).then(function (x: any) { if (x) { toast('Draft discarded.'); if (x.left) show(t.drop); else dl!.close(); } });
    else if (t.promote) act('_metrics/promote', { ref: t.promote }).then(function (m: any) { if (m) { toast('Promoted to company metric.'); show(m.ref); } });
    else if (t.depts !== undefined) depts();
    else if (t.dept) { var d = S.d.depts.filter(function (x: any) { return x.id === t.dept; })[0]; $('#dId', dl).value = d.id; $('#dName', dl).value = d.name; $('#dOwn', dl).value = (d.owners || []).join(', '); $('#dName', dl).focus(); }
    else if (t.savedept !== undefined) act('_metrics/dept', { id: $('#dId', dl).value, name: $('#dName', dl).value || $('#dId', dl).value, owners: $('#dOwn', dl).value }).then(function (x: any) { if (x) { toast('Saved.'); depts(); } });
    else if (t.cond !== undefined) { $('#fConds', dl).insertAdjacentHTML('beforeend', cond()); kindOf(dl); }
    else if (t.uncond !== undefined) b.closest('.ct-row').remove();
    else if (t.col) { S.col = S.col && S.col.t === t.t && S.col.c === t.col ? null : { t: t.t, c: t.col }; $('#ctTabs').innerHTML = tableList(); }
    else if (t.rep) { if (dl && dl.open) dl.close(); if (window.DIXI_OPEN) window.DIXI_OPEN(t.rep, 'model'); }
  }
  window.DIXI_CATALOG = { render: function (el: any) { S.t = null; render(el); }, openTable: function (name: any) { S.tab = 'tables'; S.tq = name; S.col = null; if (window.DIXI_GO) window.DIXI_GO('metrics'); } };
})();
