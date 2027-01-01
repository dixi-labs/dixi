// compare.client.ts — «Move from another tool»: the old report's numbers next to the new ones (server side: compare.js).
// The cockpit opens it in its dialog: DIXI_MOVE.open(element, { id, title, publish(id) }). Without an id it asks which report to
// move and lists the ones being moved. UI text is English (i18n layer on top).
(function () {
  'use strict';
  var D: any = null, O: Dict = {}, EL: any = null;        // the move on screen (GET /_compare), the options, the element
  var OLD = window.DIXI_OLD;                    // the project of an old Power BI report (move/project.client.ts)
  var U: Dict = {};                             // what is open: { item, edit: map being edited, accept, picked, ask, add, msg, bad, busy, P: the project: { file, report, reports, full, show, open } }
  var TOOLS = ['Power BI', 'Tableau', 'Looker', 'Excel', 'Other'];
  var FN = [['sum', 'added up'], ['avg', 'average'], ['min', 'lowest'], ['max', 'highest'], ['distinct', 'number of different'], ['count', 'number of rows']];
  var SCALE = [[1, 'as written'], [1000, 'in thousands'], [1e6, 'in millions'], [1e9, 'in billions'], [0.01, 'in percent (12.5 = 12.5%)']];
  function esc(v: any) { return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c as '&']; }); }
  function $(q: string) { return EL.querySelector(q); }
  function $$(q: string): any[] { return [].slice.call(EL.querySelectorAll(q)); }
  function count(n: any, w: string, ws?: any) { return Number(n).toLocaleString('en-US') + ' ' + (n === 1 ? w : ws || w + 's'); }
  function getJson(r: any) { return r.json().catch(function () { return {}; }).then(function (j: any) { if (!r.ok) throw new Error(j.error || ('HTTP ' + r.status)); return j; }); }
  function post(p: string, b: any) { return fetch('_compare/' + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(Object.assign({ id: D && D.id }, b)) }).then(getJson); }
  function when(ms: any) { return new Date(ms).toLocaleString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }); }
  function show(v: any, digits: number) { return v === null || v === undefined ? '–' : Number(v).toLocaleString('en-US', { maximumFractionDigits: digits }); }
  /** Two numbers written so that a difference can be seen. */
  function pair(a: any, b: any) { var d = Math.max(Math.abs(a || 0), Math.abs(b || 0)) >= 1000 ? 0 : 2; while (d < 8 && a !== null && b !== null && show(a, d) === show(b, d)) d += 2; return [show(a, d), show(b, d)]; }
  function options(list: any, val: any) { return list.map(function (o: any) { return '<option value="' + esc(o[0]) + '"' + (String(o[0]) === String(val == null ? '' : val) ? ' selected' : '') + '>' + esc(o[1]) + '</option>'; }).join(''); }
  function pick(attr: string, list: any, val: any, label: string) { return '<select class="sel" ' + attr + ' aria-label="' + esc(label) + '">' + options(list, val) + '</select>'; }
  function css() {
    if (document.getElementById('dmvCss')) return;
    var s = document.createElement('style'); s.id = 'dmvCss';
    s.textContent = '.modal .box.move{width:min(1040px,100%)}.dmv h3{margin:0 0 2px}.dmv .steps{display:flex;flex-wrap:wrap;gap:4px 18px;margin:12px 0;padding:0;list-style:none;font-size:13px;color:var(--muted)}'
      + '.dmv .steps li::before{content:"○";margin-right:6px}.dmv .steps li.now{color:var(--text);font-weight:600}.dmv .steps li.now::before{content:"●";color:var(--brand)}.dmv .steps li.done::before{content:"✓";color:var(--ok)}'
      + '.dmv .top{display:flex;gap:10px;align-items:center;flex-wrap:wrap;justify-content:space-between;padding:10px 12px;background:var(--surface-2);border-radius:8px;margin-bottom:12px}.dmv .top b{font-size:14px}'
      + '.dmv .it{border:1px solid var(--line);border-radius:8px;margin-bottom:8px}.dmv .it>button{all:unset;box-sizing:border-box;cursor:pointer;display:flex;gap:12px;width:100%;padding:10px 12px;align-items:center;flex-wrap:wrap}.dmv .it>button:focus-visible{outline:2px solid var(--brand);border-radius:8px}'
      + '.dmv .it .n{flex:1;min-width:160px;font-weight:600}.dmv .in{border-top:1px solid var(--line);padding:12px}.dmv .ok{color:var(--ok)}.dmv .err{color:var(--err)}.dmv .scroll{overflow-x:auto;max-height:360px;overflow-y:auto}'
      + '.dmv td.r,.dmv th.r{text-align:right!important;font-variant-numeric:tabular-nums;white-space:nowrap}.dmv table.t th{position:sticky;top:0;background:var(--surface)}.dmv .sel{max-width:230px}.dmv .actions{display:flex;gap:8px;flex-wrap:wrap;align-items:center}.dmv textarea{width:100%;box-sizing:border-box;min-height:220px;border:1px solid var(--line);border-radius:8px;padding:10px;background:var(--surface);color:var(--text);font:12px/1.5 ui-monospace,monospace}'
      + '.dmv input.btn{text-align:left;cursor:text}.dmv .drop{border:1px dashed var(--line);border-radius:8px;padding:14px;margin:12px 0}.dmv #mvOld{text-align:left}.dmv .drop.over{border-color:var(--brand);background:var(--brand-soft)}.dmv .flt{display:flex;gap:8px;flex-wrap:wrap;margin-bottom:6px}'
      + '@media(max-width:640px){.dmv .pc{display:none}}';
    document.head.appendChild(s);
  }

  // ── which report ───────────────────────────────────────────────────────────────────────────────
  function paintStart(moves: any) {
    EL.innerHTML = '<div class="dmv"><h3>Move from another tool</h3><p class="note">Keep the old report running. Dixi compares its numbers with the new report, and publishes only when every difference is corrected or accepted.</p>'
      + (moves.length ? '<div class="card"><h3>In progress</h3>' + moves.map(function (m: any) { return '<p style="margin:6px 0"><button class="lnk" data-mv="go" data-id="' + esc(m.id) + '"><b>' + esc(m.title) + '</b></button> <span class="note">from ' + esc(m.from) + ' · ' + count(m.items, 'chart') + ' · ' + esc(when(m.at)) + '</span></p>'; }).join('') + '</div>' : '')
      + '<div class="field"><label for="mvName">Report name</label><input id="mvName" maxlength="120" placeholder="e.g. Weekly sales review" value="' + esc(U.name || '') + '"></div>'
      + '<div class="field"><label for="mvCode">Report code</label><input id="mvCode" maxlength="32" autocomplete="off" placeholder="e.g. SALES-WEEKLY" value="' + esc(U.code || '') + '"><span class="note">Letters, digits and hyphens. Cannot be changed after creation.</span></div>'
      + '<div class="field"><label for="mvFrom">Current tool</label><select id="mvFrom">' + options(TOOLS.map(function (t) { return [t, t]; }), U.from) + '</select></div>'
      + '<div id="mvPbi"' + (U.from && U.from !== 'Power BI' ? ' hidden' : '') + '>' + (U.P.full ? '<div class="it"><div class="in" style="border-top:0">' + OLD.draw(U.P.full, { edit: true, open: U.P.open }) + '<div class="actions"><button class="btn sm" data-mv="olddrop">Clear</button><span class="note">Nothing is saved until you choose Continue.</span></div></div></div>' : oldBox('Check first what of it moves to Dixi')) + '</div>'
      + message() + '<div class="actions"><button class="btn primary" data-mv="start">Continue</button></div></div>';
    bindDrop();
  }
  /** Where the project of a Power BI report is added. */
  function oldBox(title: string) {
    return '<div class="drop pc" id="mvOld"><b>' + title + '</b><p class="note" style="margin:4px 0 10px">In Power BI Desktop: File → Save as → Power BI project (.pbip). Then select the folder it was saved in, or drop it here. Dixi reads the pages, charts, formulas and queries. The copy of the data in the folder is not uploaded.</p>'
      + (U.P.reports ? '<p style="margin:0 0 6px">This folder holds several reports. Which one?</p><div class="actions">' + U.P.reports.map(function (r: any) { return '<button class="btn sm" data-mv="oldpick" data-r="' + esc(r) + '" translate="no">' + esc(r) + '</button>'; }).join('') + '</div>'
        : '<div class="actions"><button class="btn" data-mv="oldfolder">Select the folder…</button><button class="btn" data-mv="oldzip">Select a .zip…</button></div>')
      + '<input type="file" id="mvDir" webkitdirectory hidden><input type="file" id="mvZip" accept=".zip,.pbix" hidden></div>';
  }
  function message() { return '<div aria-live="polite">' + (U.msg ? '<div class="callout ' + (U.bad ? 'loi' : 'info') + '">' + esc(U.msg) + '</div>' : '') + '</div>'; }

  // ── the move ───────────────────────────────────────────────────────────────────────────────────
  function steps() {
    var s = D.sum, has = D.items.length > 0, built = !!(D.target && D.target.ready), agreed = has && built && !s.open && !s.errors && !D.problem && s.compared > 0;
    var names = (D.old ? [['Check fit', true]] as any[] : []).concat([['Old numbers', has], ['Build with AI', built], ['Compare', agreed], ['Publish', D.status === 'moved']]), now = names.findIndex(function (x) { return !x[1]; });
    return '<ol class="steps">' + names.map(function (x, i) { return '<li class="' + (x[1] ? 'done' : i === now && D.status === 'moving' ? 'now' : '') + '">' + x[0] + '</li>'; }).join('') + '</ol>';
  }
  function resultOf(i: any) {
    var c = i.counts, off: any[] = [];
    if (i.state === 'setup') return D.target && D.target.ready ? '<span class="badge b-warn">Match its columns</span>' : '<span class="note">Waiting for the new report</span>';
    if (i.state === 'wait') return '<span class="note">Waiting for the new report</span>';
    if (i.state === 'error') return '<span class="err">✕ Could not be compared</span>';
    ['different', 'missing', 'extra'].forEach(function (k) { if (c[k]) off.push(c[k].toLocaleString('en-US') + ' ' + k); });
    if (i.open) return '<span class="err">✕ ' + off.join(' · ') + (i.accepted ? ' · ' + i.accepted.toLocaleString('en-US') + ' accepted' : '') + '</span>';
    if (i.accepted) return '<span class="ok">✓ ' + count(i.accepted, 'difference') + ' accepted</span>';
    if (!c.match && !c.rounding) return '<span class="note">– Not compared</span>';
    return '<span class="ok">✓ Match' + (c.rounding ? ' (' + c.rounding.toLocaleString('en-US') + ' within rounding)' : '') + '</span>';
  }
  function paint() {
    var t = D.target, moving = D.status === 'moving', s = D.sum;
    var where = !t ? 'The new report does not exist yet.' : !t.ready ? 'The preview is not built yet.' : 'Compared with the ' + (t.preview ? 'preview' : 'published report') + ', period ' + esc(t.period) + '.';
    var h = '<div class="dmv"><h3>' + esc(D.title) + '</h3><p class="note" style="margin:0">' + esc(D.code) + ' · from ' + esc(D.from) + '</p>' + steps();
    if (D.status === 'moved') h += '<div class="callout info">This report was published. The record of its numbers is below.</div>';
    if (D.status === 'ended') h += '<div class="callout">The comparison was stopped.</div>';
    if (D.items.length) h += '<div class="top"><div><b>' + esc(t && t.ready ? D.line : count(s.none, 'old number')) + '</b><div class="note">' + where + '</div></div><a class="btn sm pc" href="_compare/record?id=' + encodeURIComponent(D.id) + '">Download record</a></div>';
    if (D.problem) h += '<div class="callout loi">' + esc(D.problem) + '</div>';
    h += message();
    if (D.old) h += '<div class="it"><button data-mv="old" aria-expanded="' + !!U.P.show + '"><span aria-hidden="true">' + (U.P.show ? '⌄' : '›') + '</span><span class="n">What moves over</span><span class="note" translate="no">' + esc(D.old.name) + '</span><span>' + OLD.badge(D.old.verdict) + '</span></button>'
      + (U.P.show ? '<div class="in">' + (U.P.full ? OLD.draw(U.P.full, { edit: moving, open: U.P.open }) : '<p class="note">Loading…</p>') + (moving ? '<div class="actions"><button class="btn sm pc" data-mv="oldnew">Replace project…</button><button class="btn sm danger" data-mv="oldgone">Remove project</button></div>' : '') + '</div>' : '') + '</div>';
    if (moving && (D.old ? U.P.again || U.P.reports : D.from === 'Power BI')) h += oldBox(D.old ? 'Replace the project' : 'Check what of it moves to Dixi');
    if (!D.items.length && moving) h += '<p>Export the data of each chart from the old report, as Excel or CSV, and add the files here. In Power BI: the chart\'s menu → Export data → Summarized data.</p><p class="note">Export as someone who sees every row, and note which filters are on.</p>';
    var ready = D.items.filter(function (i: any) { return i.state === 'setup' && i.suggested; });
    if (moving && ready.length > 1) h += '<div class="callout info">Dixi found a likely match for the columns of ' + count(ready.length, 'chart') + '. <button class="btn sm" data-mv="mapall">Compare them now</button></div>';
    h += D.items.map(function (i: any) { return '<div class="it"><button data-mv="open" data-id="' + i.id + '" aria-expanded="' + (U.item === i.id) + '"><span aria-hidden="true">' + (U.item === i.id ? '⌄' : '›') + '</span><span class="n">' + esc(i.name) + '</span><span class="note">' + (i.single ? '1 number' : count(i.rows, 'row')) + '</span><span>' + resultOf(i) + '</span></button>' + (U.item === i.id ? '<div class="in">' + inside(i, moving) + '</div>' : '') + '</div>'; }).join('');
    if (moving) h += '<div class="drop pc" id="mvDrop"><div class="actions"><button class="btn' + (D.items.length ? '' : ' primary') + '" data-mv="file">Add exported files…</button><button class="btn" data-mv="one">Type one number…</button><span class="note">Excel or CSV, or drop the files here</span></div><input type="file" id="mvFile" accept=".xlsx,.csv" multiple hidden>'
      + (U.add ? '<div class="actions" style="margin-top:10px"><input class="btn" id="mvOneN" maxlength="120" placeholder="Name, e.g. Total revenue" aria-label="Name"><input class="btn" id="mvOneV" maxlength="60" placeholder="Number as shown, e.g. 1.2M" aria-label="Number"><button class="btn primary" data-mv="addone">Add</button></div>' : '') + '</div>';
    if (U.ask) h += askBox();
    if ((D.records || []).length) h += '<p class="note">Records: ' + D.records.map(function (r: any) { return '<a href="_compare/record?id=' + encodeURIComponent(D.id) + '&r=' + encodeURIComponent(r.r) + '">' + esc(when(r.at)) + '</a> (' + esc(r.line) + ')'; }).join(' · ') + '</p>';
    if (moving) {
      var building = !t || !t.ready;
      h += '<div class="actions">' + (D.items.length || D.old ? '<button class="btn' + (building && D.items.length ? ' primary' : '') + '" data-mv="ask">' + (building ? 'Request for AI' : 'Fix with AI') + '</button>' : '')
        + (t && t.ready && t.preview && O.publish ? '<button class="btn' + (s.open || s.errors || D.problem ? '' : ' primary') + '" data-mv="publish"' + (s.open || s.errors || D.problem ? ' disabled' : '') + '>Publish…</button>' : '')
        + (s.open ? '<span class="note">Before publishing: ' + count(s.open, 'number') + ' to correct or accept</span>' : '') + '<span style="flex:1"></span>' + (D.mayAccept ? '<button class="lnk" data-mv="stop">Stop comparing…</button>' : '') + '</div>'
        + (U.stop ? '<div class="callout" style="margin-top:12px">The report can then be published without comparing its numbers.<div class="actions" style="margin-top:8px"><input class="btn" id="mvStopWhy" maxlength="500" style="flex:1;min-width:220px" placeholder="Reason, at least 5 characters" aria-label="Reason"><button class="btn danger" data-mv="stopnow">Stop comparing</button></div></div>' : '');
    } else h += '<div class="actions"><button class="btn" data-mv="again">Compare again</button></div>';
    EL.innerHTML = h + '</div>';
    bindDrop();
  }
  /** One chart, opened: its columns, or what differs. */
  function inside(i: any, moving: boolean) {
    if (moving && (U.edit || i.state === 'setup' || i.state === 'error') && D.target && D.target.ready && D.sets.length) return (i.error ? '<div class="callout loi">' + esc(i.error) + '</div>' : '') + matcher(i);
    var h = '', keys = i.columns.filter(function (c: any, n: any) { return ((i.map && i.map.cols[n]) || c).role === 'key'; }).map(function (c: any) { return c.name; });
    if (i.filters) h += '<p class="note">Filters in the old report: ' + esc(i.filters) + '</p>';
    var read = Object.keys(i.orders).map(function (k) { return esc(k) + ' is read as ' + (i.orders[k] === 'mdy' ? 'month/day/year' : 'day/month/year'); }).join(' · ');
    if (read) h += '<p class="note">' + read + '.</p>';
    if (i.state === 'setup' || i.state === 'wait') h += '<div class="scroll"><table class="t"><thead><tr>' + i.columns.map(function (c: any) { return '<th>' + esc(c.name) + '</th>'; }).join('') + '</tr></thead><tbody>' + i.head.map(function (r: any) { return '<tr>' + r.map(function (v: any) { return '<td>' + esc(v) + '</td>'; }).join('') + '</tr>'; }).join('') + '</tbody></table></div>';
    if (i.causes.length && i.open) h += '<div class="callout">' + i.causes.map(function (c: any) { return '<div>' + esc(c.text) + '</div>'; }).join('') + '</div>';
    if (i.cells.length) {
      var many = i.columns.filter(function (c: any, n: any) { return i.map && i.map.cols[n].role === 'value' && i.map.cols[n].to; }).length > 1, tick = moving && D.mayAccept;
      h += '<div class="scroll"><table class="t"><thead><tr>' + (tick ? '<th style="width:32px"></th>' : '') + keys.map(function (k: any) { return '<th>' + esc(k) + '</th>'; }).join('') + (many ? '<th>Number</th>' : '') + '<th class="r">Old</th><th class="r">New</th><th class="r">Difference</th></tr></thead><tbody>'
        + i.cells.map(function (c: any) {
          var p = pair(c.old, c.now), d = c.kind === 'different' ? (c.old ? (c.now > c.old ? '+' : '−') + show(Math.abs((c.now - c.old) / c.old) * 100, Math.abs((c.now - c.old) / c.old) < 0.001 ? 4 : 1) + '%' : 'was 0') : c.kind;
          return '<tr>' + (tick ? '<td>' + (c.accepted ? '' : '<input type="checkbox" data-tok="' + c.token + '"' + (U.picked && U.picked[c.token] ? ' checked' : '') + ' aria-label="Select this row">') + '</td>' : '') + c.key.map(function (k: any) { return '<td>' + esc(k) + '</td>'; }).join('') + (many ? '<td>' + esc(c.column) + '</td>' : '')
            + '<td class="r">' + p[0] + '</td><td class="r">' + p[1] + '</td><td class="r">' + (c.accepted ? '<span class="ok" title="' + esc(c.accepted.by + ', ' + when(c.accepted.at) + ': ' + c.accepted.reason) + '">' + d + ' ✓ accepted</span>' : '<span class="err">' + d + '</span>') + '</td></tr>';
        }).join('') + '</tbody></table></div>' + (i.more ? '<p class="note">and ' + count(i.more, 'more difference') + '. The record lists all of them.</p>' : '');
    } else if (i.state === 'ok' && (i.counts.match || i.counts.rounding)) h += '<p class="note">' + count(i.counts.match + i.counts.rounding, 'number') + ' compared, no difference.' + (i.counts.none ? ' ' + count(i.counts.none, 'number') + ' not compared.' : '') + '</p>';
    if (!moving) return h;
    var n = Object.keys(U.picked || {}).length;
    h += '<div class="actions" style="margin-top:10px">' + (i.open ? '<button class="btn sm" data-mv="ask" data-id="' + i.id + '">Fix with AI</button>' + (D.mayAccept ? '<button class="btn sm" data-mv="accept">' + (n ? 'Accept ' + count(n, 'selected number') + '…' : 'Accept all ' + count(i.open, 'new number') + '…') + '</button>' : '') : '')
      + (i.map ? '<button class="btn sm pc" data-mv="edit">Change matching</button>' : '') + (i.accepted && D.mayAccept ? '<button class="btn sm" data-mv="reopen">Withdraw acceptance</button>' : '') + (i.single ? '' : '<button class="btn sm pc" data-mv="newer">Replace file…</button>') + '<button class="btn sm danger pc" data-mv="remove">Remove</button></div>';
    if (i.open && !D.mayAccept) h += '<p class="note">Only the report owner can accept a difference.</p>';
    if (U.accept) h += '<div class="callout" style="margin-top:10px">The new number is correct and the old one is not, or the difference is intended. Your name and this reason are kept in the record.<div class="actions" style="margin-top:8px"><input class="btn" id="mvWhy" maxlength="500" style="flex:1;min-width:220px" placeholder="Reason, at least 5 characters" aria-label="Reason"><button class="btn primary" data-mv="acceptnow">Accept</button></div></div>';
    if (U.sure) h += '<div class="callout" style="margin-top:10px">Remove these old numbers? They are no longer compared. <button class="btn sm danger" data-mv="removenow">Remove</button></div>';
    return h;
  }
  /** Which old column is which new column. */
  function matcher(i: any) {
    if (!U.edit) U.edit = JSON.parse(JSON.stringify(i.map && D.sets.some(function (s: any) { return s.name === i.map.dataset; }) ? i.map : i.suggested || { dataset: D.sets[0].name, cols: i.columns.map(function (c: any) { return { role: c.role, to: '' }; }), where: [] }));
    var m = U.edit, set = D.sets.filter(function (s: any) { return s.name === m.dataset; })[0] || D.sets[0], cols = set.columns.map(function (c: any) { return [c.name, c.label]; });
    var nums = D.metrics.filter(function (x: any) { return x.sets.indexOf(set.name) >= 0; }).map(function (x: any) { return ['metric:' + x.id, 'Metric: ' + x.name]; }).concat(cols);
    return '<p class="note">' + (i.map ? 'Change' : i.suggested ? 'Suggested by name and content. Check' : 'Select') + ' what each column of the old report is compared with.</p>'
      + '<div class="field"><label>Dataset of the new report</label>' + pick('data-m="set"', D.sets.map(function (s: any) { return [s.name, s.name + ' (' + count(s.rows, 'row') + ')']; }), set.name, 'Dataset') + '</div>'
      + '<div class="scroll" style="max-height:none"><table class="t"><thead><tr><th>Old column</th><th>Use</th><th>New column</th><th></th></tr></thead><tbody>' + i.columns.map(function (c: any, n: any) {
        var x = m.cols[n] || { role: 'skip' }, eg = i.head.map(function (r: any) { return r[n]; }).filter(function (v: any, k: any, all: any) { return v !== null && all.indexOf(v) === k; }).slice(0, 2).join(', ');
        return '<tr><td><b>' + esc(c.name) + '</b><div class="note">' + esc(eg) + '</div></td><td>' + pick('data-m="role" data-n="' + n + '"', [['key', 'Identifies the row'], ['value', 'Number to compare'], ['skip', 'Do not use']], x.role, 'Use of ' + c.name) + '</td><td>'
          + (x.role === 'skip' ? '' : pick('data-m="to" data-n="' + n + '"', [['', x.role === 'value' ? 'Not compared' : 'Select a column']].concat(x.role === 'value' ? nums : cols), x.to, 'New column for ' + c.name)) + '</td><td>'
          + (x.role === 'value' && x.to ? (/^metric:/.test(x.to) ? '' : pick('data-m="fn" data-n="' + n + '"', FN, x.fn || 'sum', 'Calculation') + ' ') + pick('data-m="scale" data-n="' + n + '"', SCALE, x.scale || 1, 'Old numbers are') + ' ' + pick('data-m="decimal" data-n="' + n + '"', [['', 'decimal sign: detect'], ['.', '1,234.5'], [',', '1.234,5']], x.decimal || '', 'Decimal sign') : '') + '</td></tr>';
      }).join('') + '</tbody></table></div>'
      + '<div class="field" style="margin-top:12px"><label>Only these rows of the new report</label>' + (i.filters ? '<span class="note">Filters in the old report: ' + esc(i.filters) + '</span>' : '')
      + (m.where || []).map(function (w: any, n: any) { return '<div class="flt">' + pick('data-m="wcol" data-n="' + n + '"', cols, w.column, 'Column') + pick('data-m="wop" data-n="' + n + '"', [['is', 'is'], ['from', 'from'], ['to', 'up to']], w.op, 'Condition') + '<input class="btn" data-m="wval" data-n="' + n + '" value="' + esc(w.value) + '" aria-label="Value"><button class="btn sm" data-mv="unwhere" data-n="' + n + '" aria-label="Remove condition">✕</button></div>'; }).join('')
      + '<div><button class="btn sm" data-mv="where">Add a condition</button></div></div>'
      + '<div class="actions"><button class="btn primary" data-mv="map">Compare</button>' + (i.map ? '<button class="btn" data-mv="unedit">Cancel</button>' : '<button class="btn danger" data-mv="removenow">Remove</button>') + '</div>';
  }
  function askBox() {
    return '<div class="card"><h3>Request for AI</h3><p class="note" style="margin-top:0">Paste it into Claude, ChatGPT or another assistant, with screenshots of the old report. An assistant connected to Dixi reads the old numbers by itself.</p>'
      + '<label class="check"><input type="checkbox" id="mvRows"' + (U.ask.rows ? ' checked' : '') + '> ' + (D.old ? 'Include example rows and the values written in the formulas' : 'Include example rows') + ' (real data leaves Dixi when you paste it)</label>'
      + '<textarea id="mvText" readonly aria-label="Request">' + esc(U.ask.text || 'Loading…') + '</textarea><div class="actions" style="margin-top:8px"><button class="btn primary" data-mv="copy">Copy</button><button class="btn" data-mv="unask">Close</button></div></div>';
  }

  // ── doing things ───────────────────────────────────────────────────────────────────────────────
  function say(msg: any, bad?: boolean) { U.msg = msg; U.bad = bad; }
  /** Send, show the new state; an error stays on the screen next to what was typed. */
  function run(p: string, b: any, done?: any) {
    if (U.busy) return; U.busy = true; var id = D && D.id;
    return post(p, b).then(function (d: any) { U.busy = false; if (D && D.id !== id) return; D = d; say(''); if (done) done(d); paint(); })
      .catch(function (e: any) { U.busy = false; say(e.message, true); if (D) { keepTyped(paint); } else paintStart(U.moves || []); });
  }
  function keepTyped(f: any) { var v: Dict = {}; $$('input[id]:not([type=file])').forEach(function (x: any) { v[x.id] = x.type === 'checkbox' ? x.checked : x.value; }); f(); Object.keys(v).forEach(function (k) { var x = document.getElementById(k); if (x) { if (x.type === 'checkbox') x.checked = v[k]; else x.value = v[k]; } }); }
  function b64(f: any) { return new Promise(function (ok, no) { var r = new FileReader(); r.onload = function () { ok(String(r.result).split(',')[1] || ''); }; r.onerror = function () { no(new Error('The file could not be read.')); }; r.readAsDataURL(f); }); }
  /** One after the other: a file that is refused does not stop the rest. */
  function addFiles(files: any, item?: any) {
    var bad: any[] = [], done = 0; files = [].slice.call(files); if (!files.length || U.busy) return; U.busy = true; say('Reading ' + count(files.length, 'file') + '…'); paint();
    files.reduce(function (p: any, f: any) { return p.then(function () { if (f.size > 5 * 1048576) throw new Error('larger than 5 MB'); return b64(f); }).then(function (x: any) { return post('item', { item: item, fileName: f.name, b64: x }); }).then(function (d: any) { D = d; done++; }).catch(function (e: any) { bad.push(f.name + ': ' + e.message); }); }, Promise.resolve()).then(function () {
      U.busy = false; U.edit = null; if (done && !item) U.item = D.items[D.items.length - 1].id; say(bad.join(' '), bad.length > 0); paint(); });
  }
  /** The project of the old report: packed here, read by the server. Before the move is started nothing is kept. */
  function sendOld(more?: any) {
    var id = D && D.id, body = Object.assign({ files: U.P.file, report: U.P.report }, U.P.full && !D ? { skip: U.P.full.skip } : {}, more); U.busy = true;
    return post(D ? 'project' : 'check', body).then(function (j: any) {
      U.busy = false; if ((D && D.id) !== id) return; say('');
      if (j.reports && !j.counts) { U.P.reports = j.reports; return repaint(); }
      U.P.reports = null;
      if (!id) { U.P.full = j; return repaint(); }
      D = j; U.P = { show: true, open: U.P.open }; paint(); return showOld();
    }).catch(oops);
  }
  function oops(e: any) { U.busy = false; say(e.message, true); repaint(); }
  function repaint() { if (D) keepTyped(paint); else keepTyped(function () { U.from = $('#mvFrom') ? $('#mvFrom').value : U.from; paintStart(U.moves || []); }); }
  function addOld(files: any) {
    if (U.busy) return; U.busy = true; say('Reading the project…'); repaint();
    return Promise.resolve(files).then(function (l: any) { return OLD.pack([].slice.call(l)); }).then(function (packed: any) { U.P.file = packed; U.P.report = undefined; if (!D) U.P.full = null; return sendOld(); }).catch(oops);
  }
  function showOld() { var id = D.id; return fetch('_compare/project?id=' + encodeURIComponent(id), { cache: 'no-store' }).then(getJson).then(function (j: any) { if (!D || D.id !== id) return; U.P.full = j; repaint(); }).catch(oops); }
  /** Which pages are moved: the answer is about those only. */
  function pages() {
    var skip = $$('[data-pg]').filter(function (x: any) { return !x.checked; }).map(function (x: any) { return x.dataset.pg; });
    if (U.busy) return repaint();
    if (!D) return sendOld({ skip: skip });
    U.busy = true; return post('pages', { skip: skip }).then(function (d: any) { U.busy = false; D = d; return showOld(); }).catch(oops);
  }
  function dropOn(d: any, take: any) {
    ['dragenter', 'dragover'].forEach(function (k) { d.addEventListener(k, function (e: any) { e.preventDefault(); d.classList.add('over'); }); });
    ['dragleave', 'drop'].forEach(function (k) { d.addEventListener(k, function (e: any) { e.preventDefault(); d.classList.remove('over'); }); });
    d.addEventListener('drop', function (e: any) { take(e.dataTransfer); });
  }
  function bindDrop() {
    var o = $('#mvOld'), d = $('#mvDrop');
    if (o) { dropOn(o, function (t: any) { addOld(OLD.dropped(t.items)); }); $('#mvDir').onchange = $('#mvZip').onchange = function (this: any) { if (this.files.length) addOld(this.files); }; }
    if (!d) return;
    dropOn(d, function (t: any) { addFiles(t.files); });
    $('#mvFile').onchange = function () { addFiles(this.files, U.newer); U.newer = ''; };
  }
  function ask(item: any, rows: any) { U.ask = { item: item, rows: rows, text: '' }; paint(); post('brief', { item: item, rows: rows }).then(function (j: any) { if (!U.ask) return; U.ask.text = j.text; var t = $('#mvText'); if (t) { t.value = j.text; t.scrollIntoView({ block: 'nearest' }); } }).catch(function (e: any) { say(e.message, true); U.ask = null; paint(); }); }
  function fresh() { U.edit = null; U.accept = U.sure = U.stop = false; U.picked = {}; }
  var current = function () { return D.items.filter(function (x: any) { return x.id === U.item; })[0]; };
  function click(e: any) {
    var b = e.target.closest('[data-mv]'); if (!b || !EL.contains(b)) return; var k = b.dataset.mv, i = D && current();
    if (k === 'go') return load(b.dataset.id);
    if (k === 'start') { U.name = $('#mvName').value; U.code = $('#mvCode').value; U.from = $('#mvFrom').value; var kept = U.from === 'Power BI' && U.P.full ? { file: U.P.file, report: U.P.report, skip: U.P.full.skip } : null;
      return run('start', { id: U.code.trim().toLowerCase(), title: U.name, from: U.from }, function () { U.P = { open: {} }; if (kept) { U.P.file = kept.file; U.P.report = kept.report; setTimeout(function () { sendOld({ skip: kept!.skip }); }); } }); }
    if (k === 'oldfolder') return $('#mvDir').click();
    if (k === 'oldzip') return $('#mvZip').click();
    if (k === 'oldpick') { if (U.busy) return; U.P.report = b.dataset.r; return sendOld(); }
    if (k === 'olddrop') { U.P = { open: {} }; say(''); return repaint(); }
    if (k === 'old') { U.P.show = !U.P.show; repaint(); if (U.P.show && !U.P.full) showOld(); return; }
    if (k === 'oldnew') { U.P.again = !U.P.again; repaint(); return; }
    if (k === 'oldgone') return run('forget', {}, function () { U.P = { open: {} }; });
    if (k === 'again') return run('start', { from: D.from, title: D.title });
    if (k === 'open') { U.item = U.item === b.dataset.id ? '' : b.dataset.id; fresh(); say(''); return paint(); }
    if (k === 'file') { U.newer = ''; return $('#mvFile').click(); }
    if (k === 'newer') { U.newer = i.id; return $('#mvFile').click(); }
    if (k === 'one') { U.add = !U.add; paint(); if (U.add) $('#mvOneN').focus(); return; }
    if (k === 'addone') return run('item', { name: $('#mvOneN').value, value: $('#mvOneV').value }, function (d: any) { U.add = false; fresh(); U.item = d.items[d.items.length - 1].id; });
    if (k === 'edit') { fresh(); U.edit = JSON.parse(JSON.stringify(i.map)); return paint(); }
    if (k === 'unedit') { fresh(); return paint(); }
    if (k === 'where') { U.edit.where = (U.edit.where || []).concat({ column: D.sets.filter(function (s: any) { return s.name === U.edit.dataset; })[0].columns[0].name, op: 'is', value: '' }); return paint(); }
    if (k === 'unwhere') { U.edit.where.splice(Number(b.dataset.n), 1); return paint(); }
    if (k === 'map') return run('map', { item: i.id, map: U.edit }, fresh);
    if (k === 'mapall') { var list = D.items.filter(function (x: any) { return x.state === 'setup' && x.suggested; }), errs: any[] = []; if (U.busy) return; U.busy = true; fresh();
      return list.reduce(function (p: any, x: any) { return p.then(function () { return post('map', { item: x.id, map: x.suggested }); }).then(function (d: any) { D = d; }).catch(function (er: any) { errs.push(x.name + ': ' + er.message); }); }, Promise.resolve()).then(function () { U.busy = false; say(errs.join(' '), errs.length > 0); paint(); }); }
    if (k === 'accept') { U.accept = !U.accept; paint(); if (U.accept) $('#mvWhy').focus(); return; }
    if (k === 'acceptnow') { var t = Object.keys(U.picked || {}); return run('accept', Object.assign({ item: i.id, reason: $('#mvWhy').value }, t.length ? { tokens: t } : { all: true, count: i.open }), fresh); }
    if (k === 'reopen') return run('reopen', { item: i.id }, fresh);
    if (k === 'remove') { U.sure = !U.sure; return paint(); }
    if (k === 'removenow') return run('remove', { item: i.id }, function () { fresh(); U.item = ''; });
    if (k === 'stop') { U.stop = !U.stop; paint(); if (U.stop) $('#mvStopWhy').focus(); return; }
    if (k === 'stopnow') return run('end', { reason: $('#mvStopWhy').value }, fresh);
    if (k === 'ask') return ask(b.dataset.id || '', false);
    if (k === 'unask') { U.ask = null; return paint(); }
    if (k === 'copy') { var x = $('#mvText'); return navigator.clipboard.writeText(x.value).then(function () { b.textContent = 'Copied'; }).catch(function () { x.select(); document.execCommand('copy'); b.textContent = 'Copied'; }); }
    if (k === 'publish') return O.publish(D.id);
  }
  function change(e: any) {
    var x = e.target; if (x.dataset.pg) return pages();
    if (x.id === 'mvFrom' && !D && $('#mvPbi')) { $('#mvPbi').hidden = x.value !== 'Power BI'; return; }
    if (x.id === 'mvRows') return ask(U.ask.item, x.checked);
    if (x.dataset.tok) { U.picked = U.picked || {}; if (x.checked) U.picked[x.dataset.tok] = 1; else delete U.picked[x.dataset.tok]; var top = $('.scroll').scrollTop; keepTyped(paint); $('.scroll').scrollTop = top; return; }
    var k = x.dataset.m, n = Number(x.dataset.n), m = U.edit; if (!k || !m) return;
    if (k === 'set') { m.dataset = x.value; m.cols.forEach(function (c: any) { c.to = ''; }); m.where = []; }
    else if (k === 'role') m.cols[n] = { role: x.value, to: '' };
    else if (k === 'to' || k === 'fn' || k === 'decimal') m.cols[n][k] = x.value;
    else if (k === 'scale') m.cols[n].scale = Number(x.value);
    else { m.where[n][{ wcol: 'column', wop: 'op', wval: 'value' }[k as 'wcol']] = x.value; if (k === 'wval') return; }
    paint();
  }
  function load(id: any) {
    U = { picked: {}, P: { open: {} } };
    return fetch('_compare?id=' + encodeURIComponent(id), { cache: 'no-store' }).then(getJson).then(function (d: any) { D = d; paint(); })
      .catch(function (e: any) { if (!O.id || !/not being moved/.test(e.message)) { EL.innerHTML = '<div class="callout loi">' + esc(e.message) + '</div>'; return; }
        // A report that exists already: ask only what it replaces.
        D = null; EL.innerHTML = '<div class="dmv"><h3>Compare with the old report</h3><p>Add numbers exported from the report this one replaces. Dixi compares them one by one with ' + (O.preview ? 'the preview, and publishes it only when every difference is corrected or accepted.' : 'the published version. The next package is published only when every difference is corrected or accepted.') + '</p><div class="field"><label for="mvFrom">Current tool</label><select id="mvFrom">' + options(TOOLS.map(function (t) { return [t, t]; }), '') + '</select></div><div class="actions"><button class="btn primary" id="mvBegin">Continue</button></div><div id="mvErr"></div></div>';
        $('#mvBegin').onclick = function () { post('start', { id: O.id, title: O.title, from: $('#mvFrom').value }).then(function (d: any) { D = d; paint(); }).catch(function (x: any) { $('#mvErr').innerHTML = '<div class="callout loi" style="margin-top:12px">' + esc(x.message) + '</div>'; }); }; });
  }
  function open(el: any, o: any) {
    css(); EL = el; O = o || {}; D = null; U = { picked: {}, P: { open: {} } };
    el.addEventListener('click', click); el.addEventListener('change', change);
    el.addEventListener('toggle', function (e: any) { var x = e.target; if (x.dataset && x.dataset.sec) U.P.open[x.dataset.sec] = x.open; }, true);   // what was open stays open when the answer is drawn again
    el.innerHTML = '<p class="note">Loading…</p>';
    if (O.id) return load(O.id);
    return fetch('_compare?list=1', { cache: 'no-store' }).then(getJson).then(function (j: any) { U.moves = j.moves; paintStart(j.moves); }).catch(function (e: any) { el.innerHTML = '<div class="callout loi">' + esc(e.message) + '</div>'; });
  }
  window.DIXI_MOVE = { open: open };
})();
