// scopes.client.ts — Access → Row rules (server side: scopes.js, scope-levels.js, rls.js; the row-level security v2 design notes).
// The tab is one table: a line per person or group and dimension. Everything else opens in the panel on the right, which belongs to the
// cockpit (cockpit-ui/access-panel.ts): add a rule (add) · import and export (io) · what the company splits its data by (dims). The
// panels of a person and of a group show the rules of that person: person() reads them, rules() draws them.
// The cockpit passes its panel, dialogs and messages in `ctx` (scopesKit). A mistake keeps what was typed. UI text is English; other
// languages come from the i18n layer; data values are marked translate="no".
(function () {
  'use strict';
  var EL: any = null, CTX: Dict = {}, D: any = null, timer: any = null, seq = 0;
  var S: Dict = { panel: '', form: '', f: { q: '', dimension: '', source: '', state: '', page: 0 }, add: null, db: null, file: null, test: null, msg: '', err: '', busy: '', open: '', who: {}, watch: null, pk: { k: '', q: '' }, lv: null };

  function esc(v: any) { return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c as '&']; }); }
  function no(v: any) { return '<span translate="no">' + esc(v) + '</span>'; }
  function n(x: any) { return Number(x || 0).toLocaleString('en-US'); }
  function many(x: any, a: string, b: string) { return n(x) + ' ' + (Number(x) === 1 ? a : b); }
  function low(x: any) { return String(x == null ? '' : x).trim().toLowerCase(); }
  function when(ms: any) { var d = new Date(Number(ms) + (window.dixiOff ? window.dixiOff(ms) : 25200000)).toISOString(); return d.slice(8, 10) + '/' + d.slice(5, 7) + '/' + d.slice(0, 4) + ' ' + d.slice(11, 16); }
  function day(s: any) { return s ? s.split('-').reverse().join('/') : ''; }
  function json(r: any) { return r.json().catch(function () { return {}; }).then(function (j: any) { if (!r.ok) throw new Error(j.error || 'HTTP ' + r.status); return j; }); }
  function get(p: string) { return fetch('_scopes' + p, { cache: 'no-store' }).then(json); }
  function post(p: string, b: any) { return fetch('_scopes' + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b || {}) }).then(json); }
  function opt(list: any, v: any) { return list.map(function (o: any) { return '<option value="' + esc(o[0]) + '"' + (String(o[0]) === String(v || '') ? ' selected' : '') + (o[2] ? ' translate="no"' : '') + '>' + esc(o[1]) + '</option>'; }).join(''); }
  function btn(act: string, text: string, more?: string, cls?: string) { return '<button type="button" class="btn' + (cls ? ' ' + cls : '') + '" data-sc="' + act + '"' + (more || '') + (S.busy ? ' disabled' : '') + '>' + text + '</button>'; }

  function css() {
    if (document.getElementById('scCss')) return;
    var s = document.createElement('style'); s.id = 'scCss';
    s.textContent = '.sc-n{display:inline-block;min-width:18px;padding:0 5px;margin-left:5px;border-radius:9px;background:var(--warn-soft);color:var(--warn);font-size:11.5px;line-height:18px;text-align:center}'
      + '.sc-st{display:flex;flex-wrap:wrap;gap:6px 10px;align-items:center;font-size:13px;color:var(--muted);margin:0 0 14px}.sc-st b{color:var(--text);font-weight:600}'
      + '.sc-g{display:grid;grid-template-columns:150px minmax(0,1fr);gap:12px;align-items:start;max-width:820px}.sc-g>label,.sc-g>.lb{color:var(--muted);font-size:13px;padding-top:7px}'
      + '.sc-g input.btn,.sc-g .sel,.sc-g textarea{width:100%;max-width:none;box-sizing:border-box;text-align:left}.sc-g textarea{min-height:130px;font:12.5px/1.5 ui-monospace,Consolas,monospace;padding:9px 11px;border:1px solid var(--line);border-radius:8px;background:var(--surface);color:var(--text);resize:vertical}'
      + '.sc-g .note{margin:4px 0 0;display:block}.sc-act{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-top:14px}'
      + '.sc-drop{display:block;border:1.5px dashed var(--line);border-radius:10px;padding:22px 14px;text-align:center;color:var(--muted);cursor:pointer}.sc-drop:hover,.sc-drop.on{border-color:var(--brand);color:var(--text)}'
      + '.sc-chip{display:inline-block;background:var(--brand-soft);color:var(--brand);border-radius:6px;padding:1px 8px;font-size:12.5px;line-height:20px;max-width:190px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;vertical-align:middle}'
      + '.sc-chip.all{background:var(--ok-soft);color:var(--ok)}.sc-chip.new{background:var(--warn-soft);color:var(--warn)}.sc-chip.x{padding-right:3px}.sc-chip button{border:0;background:none;color:inherit;cursor:pointer;font-size:14px;line-height:1;padding:0 4px;opacity:.75}.sc-chip button:hover{opacity:1}'
      + '.sc-acc{display:flex;flex-wrap:wrap;gap:4px;align-items:center}.sc-dim{font-size:12px;color:var(--muted);white-space:nowrap}'
      + '.sc-err{color:var(--err);font-size:13px}.sc-ok{color:var(--ok);font-size:13px}.sc-sub{font-size:12px;color:var(--muted)}.sc-l{margin:8px 0 0;padding-left:18px;font-size:13px}.sc-l li{margin:2px 0}'
      + '.sc-p{display:flex;gap:8px;align-items:center;justify-content:flex-end;margin-top:10px;font-size:13px;color:var(--muted)}'
      + '.sc-per{padding:4px 0 10px;white-space:normal}.sc-per h4{margin:16px 0 6px;font-size:13px}.sc-per h4:first-child{margin-top:4px}.sc-dl{border:1px solid var(--line);border-radius:10px;padding:10px 14px;margin:0 0 10px}.sc-dl>button{display:flex;flex-wrap:wrap;gap:2px 12px;align-items:center;width:100%;border:0;background:none;color:inherit;font:inherit;text-align:left;cursor:pointer;padding:2px 0}.sc-dl>button .g{flex:1 1 200px;min-width:0}.sc-k{display:grid;grid-template-columns:130px minmax(0,1fr);gap:8px 14px;font-size:13.5px}.sc-k>b{font-weight:500;color:var(--muted)}.sc-k .sc-sub{margin-top:2px}'
      + '.sc-li{list-style:none;margin:0;padding:0;font-size:13.5px}.sc-li li{display:flex;flex-wrap:wrap;gap:4px 12px;align-items:center;padding:6px 0;border-bottom:1px solid var(--line)}.sc-li li:last-child{border-bottom:0}.sc-li .g{flex:1 1 220px;min-width:0;overflow-wrap:anywhere}'
      + '.sc-pick{position:relative}.sc-box{display:flex;flex-wrap:wrap;gap:4px;align-items:center;min-height:36px;padding:4px 8px;border:1px solid var(--line);border-radius:8px;background:var(--surface);cursor:text}.sc-box:focus-within{border-color:var(--brand)}.sc-box input{flex:1 1 110px;min-width:90px;border:0;background:none;color:var(--text);font:inherit;outline:0;padding:3px 0}'
      + '.sc-all{border:0;background:none;color:var(--brand);font:inherit;font-size:12.5px;cursor:pointer;padding:2px 4px;white-space:nowrap}.sc-all:hover{text-decoration:underline}.sc-pop{position:absolute;z-index:30;left:0;right:0;top:calc(100% + 4px);background:var(--surface);border:1px solid var(--line);border-radius:10px;box-shadow:var(--shadow);padding:6px;max-height:260px;overflow:auto}.sc-opt{display:flex;gap:8px;align-items:center;width:100%;border:0;background:none;color:var(--text);font:inherit;font-size:13.5px;text-align:left;padding:7px 8px;border-radius:6px;cursor:pointer}.sc-opt:hover,.sc-opt.hot{background:var(--surface-2)}.sc-opt .t{margin-left:auto;font-size:11.5px;color:var(--warn)}.sc-opt i{width:14px;font-style:normal;color:var(--brand)}'
      + '.sc-steps{display:grid;gap:10px;margin:0}.sc-steps>div{display:flex;gap:12px;align-items:flex-start}.sc-steps .no{flex:none;width:24px;height:24px;border-radius:50%;background:var(--surface-2);color:var(--muted);font-size:12.5px;font-weight:600;display:grid;place-items:center}.sc-steps .done .no{background:var(--ok-soft);color:var(--ok)}.sc-steps p{margin:2px 0 0}'
      + '.sc-rad{display:flex;gap:8px;align-items:flex-start;padding:5px 0;font-size:13.5px;cursor:pointer}.sc-rad input{margin-top:3px}.sc-seg{display:inline-flex;border:1px solid var(--line);border-radius:8px;overflow:hidden;margin-bottom:8px}.sc-seg button{border:0;background:none;color:var(--muted);font:inherit;font-size:13px;padding:6px 12px;cursor:pointer}.sc-seg button[aria-pressed="true"]{background:var(--brand-soft);color:var(--brand)}'
      + '@media(max-width:640px){.sc-g,.sc-k{grid-template-columns:1fr;gap:4px}.sc-k>div{margin-bottom:8px}.sc-g>label,.sc-g>.lb{padding-top:8px}}';
    document.head.appendChild(s);
  }

  // ── data ────────────────────────────────────────────────────────────────────
  function load(full?: boolean): any {
    var f: any = S.f, my = ++seq, u = '/people?' + ['q', 'dimension', 'source', 'state', 'page'].map(function (k) { return k + '=' + encodeURIComponent(f[k]); }).join('&') + (full || !D ? '&full=1' : '');
    return get(u).then(function (j: any): any {
      if (my !== seq) return;
      D = Object.assign({}, D || {}, j);
      if (D.page > 0 && !D.people.length) { S.f.page = 0; return load(); }
      draw();
    }).catch(function (e: any) { if (my !== seq) return; S.err = e.message; if (!D && EL) EL.innerHTML = '<div class="empty">' + esc(e.message) + '</div>'; draw(); });
  }
  /** The rules of one person or group, for the panel that shows them; `watch` draws that panel. */
  function person(who: any) {
    get('/person?who=' + encodeURIComponent(who)).catch(function (e: any) { return { error: e.message }; }).then(function (j: any) { S.who[who] = j; if (S.watch) S.watch(); });
  }
  /** Run one action: button text while it runs, then the message or the mistake, next to the form. */
  function act(busy: string, p: any, done: any) {
    S.busy = busy; S.err = ''; S.msg = ''; draw();
    p.then(function (j: any) { S.busy = ''; return done(j); }).catch(function (e: any) { S.busy = ''; S.err = e.message; draw(); });
  }
  function said(m: string) { S.msg = ''; S.err = ''; if (CTX.toast) CTX.toast(m); return load(true).then(function () { if (CTX.changed) CTX.changed(); }); }
  function dimOf(name: any) { return (D.dims || []).filter(function (d: any) { return d.key === low(name); })[0]; }
  function nameOf(k: any) { var d = dimOf(k); return d ? d.name : k; }
  function foot() { return S.busy ? '<span class="note"><span class="spin"></span> ' + esc(S.busy) + '</span>' : S.err ? '<span class="sc-err" role="alert">' + esc(S.err) + '</span>' : S.msg ? '<span class="sc-ok">' + esc(S.msg) + '</span>' : ''; }
  var SRC: Record<string, string> = { sync: 'Database', file: 'File', manual: 'Manual' };

  // ── choosing values: chips, a search box, the known values below it ─────────
  // «All data» is a button of its own in the field, not an entry of the list: the list lies over the next field, and a click
  // meant for that field must not open everything.
  function picker(k: any, vals: any, known: any, ph?: any) {
    var on = S.pk.k === k, q = on ? S.pk.q : '', all = vals.indexOf('*') >= 0, lq = low(q);
    var list = on ? known.filter(function (v: any) { return !lq || low(v).indexOf(lq) >= 0; }) : [], exact = known.some(function (v: any) { return low(v) === lq; });
    return '<div class="sc-pick" data-pk="' + esc(k) + '"><div class="sc-box">'
      + (all ? '<span class="sc-chip all x">All data<button type="button" data-sc="unv" data-k="' + esc(k) + '" data-v="*" aria-label="Remove">×</button></span>'
        : vals.map(function (v: any) { var nw = known.length && known.indexOf(v) < 0; return '<span class="sc-chip x' + (nw ? ' new' : '') + '"' + (nw ? ' title="Not found in the data of any report"' : '') + '>' + no(v) + '<button type="button" data-sc="unv" data-k="' + esc(k) + '" data-v="' + esc(v) + '" aria-label="Remove">×</button></span>'; }).join(''))
      + (all ? '' : '<input id="pk-' + esc(k) + '" data-pkq="' + esc(k) + '" autocomplete="off" aria-label="Values" placeholder="' + esc(vals.length ? '' : ph || 'Search or type values') + '" value="' + esc(q) + '">' + (vals.length ? '' : '<button type="button" class="sc-all" data-sc="val" data-k="' + esc(k) + '" data-v="*">All data</button>')) + '</div>'
      + (on && !all ? '<div class="sc-pop">'
        + (lq && !exact ? '<button type="button" class="sc-opt" data-sc="val" data-k="' + esc(k) + '" data-v="' + esc(q.trim()) + '"><i>+</i><span>Add ' + no(q.trim()) + '</span><span class="t">' + (known.length ? 'not in any report' : '') + '</span></button>' : '')
        + list.slice(0, 200).map(function (v: any) { return '<button type="button" class="sc-opt" data-sc="val" data-k="' + esc(k) + '" data-v="' + esc(v) + '"><i>' + (vals.indexOf(v) >= 0 ? '✓' : '') + '</i>' + no(v) + '</button>'; }).join('')
        + (list.length > 200 ? '<p class="note" style="margin:6px 8px">' + n(list.length - 200) + ' more. Type to search.</p>' : '')
        + (!known.length && !lq ? '<p class="note" style="margin:6px 8px">No known values yet. Type one and press Enter.</p>' : '') + '</div>' : '') + '</div>';
  }
  /** What a typed text means: the value spelled like this, or the only one that contains it; '' when several do; a text that
   *  matches nothing is a new value, shown as unknown. */
  function meant(k: any, text: any) {
    var v = low(text), vs = (dimOf(k) || { values: [] }).values, some = vs.filter(function (x: any) { return low(x).indexOf(v) >= 0; });
    return v === '*' ? '' : vs.filter(function (x: any) { return low(x) === v; })[0] || (some.length === 1 ? some[0] : some.length ? '' : String(text).trim());
  }
  function toggle(k: any, v: any) {
    var a = S.add.v[k] || (S.add.v[k] = []), i = a.indexOf(v);
    if (v === '*') S.add.v[k] = i >= 0 ? [] : ['*'];
    else { S.add.v[k] = a = a.filter(function (x: any) { return x !== '*'; }); if (i >= 0) a.splice(a.indexOf(v), 1); else a.push(v); }
  }

  // ── Access: forms ───────────────────────────────────────────────────────────
  function newAdd(o: any) { return Object.assign({ who: '', report: '', v: {}, more: [], until: '', note: '' }, o || {}); }
  /** The dimensions one can give a person: those of the chosen report with the levels above, or every known one; upper levels first. */
  function addDims() {
    var a = S.add, rep = a.report && D.reports.filter(function (r: any) { return r.id === a.report; })[0], ks: any[] = [];
    var put = function (k: string) { if (k && ks.indexOf(k) < 0) ks.push(k); };
    var one = function (k: any) { var d = dimOf(k); (d ? d.above.slice().reverse() : []).forEach(put); put(low(k)); };
    if (rep) rep.dims.forEach(one); else { D.dims.filter(function (d: any) { return d.reports; }).forEach(function (d: any) { one(d.key); }); D.dims.forEach(function (d: any) { one(d.key); }); a.more.forEach(put); }
    return rep ? ks : ks.slice(0, 8).concat(ks.slice(8).filter(function (k) { return a.more.indexOf(k) >= 0 || (a.v[k] || []).length; }));
  }
  function addPanel() {
    var a = S.add, ks = addDims();
    return '<div class="sc-g">'
      + '<label for="scWho">User or group</label><div><input class="btn" id="scWho" data-a="who" list="scWhoL" autocomplete="off" placeholder="Email address or group" value="' + esc(a.who) + '"><datalist id="scWhoL">' + D.groups.map(function (g: any) { return '<option value="' + esc(g) + '">group</option>'; }).join('') + '</datalist></div>'
      + (D.reports.length ? '<label for="scRep">Applies to</label><div><select class="sel" id="scRep" data-a="report">' + opt([['', 'All reports']].concat(D.reports.map(function (r: any) { return [r.id, 'Only: ' + r.name, 1]; })), a.report) + '</select></div>' : '')
      + ks.map(function (k) {
        var d = dimOf(k), kids = D.dims.filter(function (x: any) { return x.above.indexOf(k) >= 0 && ks.indexOf(x.key) >= 0; });
        return '<div class="lb" translate="no">' + esc(nameOf(k)) + '</div><div>' + picker(k, a.v[k] || [], d ? d.values : [])
          + (kids.length ? '<span class="note">Reaches every ' + no(kids.map(function (x: any) { return x.name; }).join(', ')) + ' below it.</span>' : '') + '</div>';
      }).join('')
      + (a.report ? '' : '<label for="scMore">Other dimension</label><div style="display:flex;gap:8px"><input class="btn" id="scMore" data-a="moreText" autocomplete="off" placeholder="region" style="max-width:240px" value="' + esc(a.moreText || '') + '">' + btn('more', 'Add') + '</div>')
      + '<label for="scUntil">Until</label><div><input class="btn" type="date" id="scUntil" data-a="until" value="' + esc(a.until) + '" style="max-width:200px"><span class="note">Empty = no end date. Required for users outside your organization, at most one year.</span></div>'
      + '<label for="scNote">Note</label><div><input class="btn" id="scNote" data-a="note" maxlength="200" placeholder="Temporary cover for the South region" value="' + esc(a.note) + '"></div>'
      + '</div><p class="note" style="margin:12px 0 0">Leave a dimension empty to change nothing in it. In a report limited by several dimensions, a person sees the rows that match all of them.</p>';
  }
  function filePanel() {
    var k = S.file, h = '<h3>Upload a file</h3>';
    if (!k) h += '<p class="note" style="margin-top:0">Excel (.xlsx) or CSV with the columns <code>email</code>, <code>dimension</code>, <code>value</code>. Optional columns: <code>report</code>, <code>valid_to</code>, <code>note</code>. <a href="_scopes/template">Download a template</a></p>'
      + '<label class="sc-drop" data-drop="file">Drop the file here, or <b>click to choose</b><input type="file" data-file="file" accept=".xlsx,.csv,text/csv" hidden></label>'
      + '<p class="note">Rows are added to the table. Existing rows are not removed. A file can be undone later.</p>';
    else {
      h += '<p style="margin:0 0 6px"><b translate="no">' + esc(k.name) + '</b>: ' + many(k.rows, 'row', 'rows') + '</p><ul class="sc-l">'
        + '<li>' + (k.errorCount ? many(k.add, 'valid row', 'valid rows') : many(k.add, 'new row', 'new rows')) + ' for ' + many(k.people, 'user or group', 'people and groups') + '</li>'
        + (k.same ? '<li>' + many(k.same, 'row', 'rows') + ' already in the table, not changed</li>' : '')
        + (k.newDims.length ? '<li>Dimension not used by any report: <b translate="no">' + esc(k.newDims.join(', ')) + '</b></li>' : '')
        + (k.unknownCount ? '<li>Not found in the data of any report. Check the spelling: <b translate="no">' + esc(k.unknown.slice(0, 8).join(' · ')) + '</b>' + (k.unknownCount > 8 ? ' … (' + n(k.unknownCount) + ')' : '') + '</li>' : '') + '</ul>';
      if (k.errorCount) h += mistakes(k, 'No rows were added.');
    }
    h += '<div class="sc-act">' + (k && k.token ? btn('filego', 'Add ' + many(k.add, 'row', 'rows'), '', 'primary') : '') + (k ? btn('fileagain', 'Choose another file') : '') + (S.form === 'db' ? '' : foot()) + '</div>';
    var files = D.files || [];
    if (!k && files.length) h += '<h4 class="sc-h4">Uploaded files</h4><ul class="sc-li">' + files.slice(0, 10).map(function (f: any) {
      return '<li><span class="g"><b translate="no">' + esc(f.name) + '</b><br><span class="sc-sub">' + esc(when(f.at)) + ' · ' + no(f.by) + '</span></span><span>' + many(f.rows, 'row', 'rows') + '</span>' + (f.undone ? '<span class="note">Undone</span>' : btn('undo', 'Undo', ' data-id="' + esc(f.id) + '" data-n="' + esc(f.name) + '"', 'sm')) + '</li>'; }).join('') + '</ul>';
    return h;
  }
  function mistakes(k: any, tail: string) { return '<div class="callout loi" style="margin:12px 0 0"><b>' + many(k.errorCount, 'row contains errors', 'rows contain errors') + '. ' + tail + '</b><ul class="sc-l">' + k.errors.slice(0, 12).map(function (e: any) { return '<li>Row ' + e.row + ': ' + esc(e.message) + '</li>'; }).join('') + (k.errorCount > 12 ? '<li>…</li>' : '') + '</ul></div>'; }
  var EXAMPLE_SQL = 'SELECT LOWER(TRIM(work_email)) AS email,\n       \'region\'                AS dimension,\n       region_code             AS value\nFROM   hr.employees\nWHERE  status = \'active\'';
  function connSel(id: string, key: string, b: any) { return '<select class="sel" id="' + id + '" data-b="' + key + '">' + opt([['', 'Choose…']].concat(D.connections.map(function (c: any) { return [c.id, c.name, 1]; })), b) + '</select>'; }
  function dbPanel() {
    var b = S.db, t = S.test;
    if (!D.connections.length) return '<h3>Database sync</h3><p class="note">A database connection is required. Add it in Data → Connections.</p>';
    if (S.form !== 'db') return '<h3>Database sync</h3><p class="note" style="margin-top:0">A query on your own database copies the rules into the table once a day.' + (D.sync.enabled ? '' : ' Not set up yet.') + '</p>' + syncLine() + '<div class="sc-act">' + btn('dbform', D.sync.enabled ? 'Change the query' : 'Set up') + (D.sync.enabled ? btn('dbrun', 'Sync now') : '') + foot() + '</div>';
    return '<h3>Database sync</h3><p class="note" style="margin-top:0">This query runs once a day and its result is copied into the table. Opening a report does not query the database. Rows that the query no longer returns are removed at the next sync. Rows added manually or from a file are retained.</p><div class="sc-g">'
      + '<label for="scConn">Connection</label><div>' + connSel('scConn', 'connection', b.connection) + '</div>'
      + '<label for="scSql">Query</label><div><textarea id="scSql" data-b="sql" spellcheck="false" translate="no" placeholder="' + esc(EXAMPLE_SQL) + '">' + esc(b.sql) + '</textarea><span class="note">One row per user and value. <code>email</code> is the sign-in address, <code>value</code> must match the report data exactly, <code>*</code> means all data. Recommended: a dedicated view, so that Dixi requires no access to the HR tables. <a href="help/data-scopes" target="_blank" rel="noopener">How to create the view</a></span></div>'
      + '<label for="scTime">Daily at</label><div><input class="btn" type="time" id="scTime" data-b="time" value="' + esc(b.time) + '" style="max-width:130px"></div></div>'
      + (t ? '<div class="callout info" style="margin:12px 0 0"><b>' + many(t.rows, 'row', 'rows') + ' for ' + many(t.people, 'user', 'users') + '</b> · ' + (t.dims.length ? no(t.dims.join(', ')) + ' · ' : '') + n(t.add) + ' to add, ' + n(t.del) + ' to remove'
        + (t.skipped ? '<br>' + many(t.skipped, 'row', 'rows') + ' skipped: ' + esc(t.why.join(' · ')) : '')
        + (t.sample.length ? '<br><span translate="no">' + t.sample.slice(0, 4).map(function (r: any) { return esc(r.principal + ' · ' + r.dimension + ' = ' + r.value); }).join('<br>') + '</span>' : '') + '</div>' : '')
      + '<div class="sc-act">' + btn('dbtest', 'Test query') + btn('dbsave', 'Save', '', 'primary') + (D.sync.enabled ? btn('dbrun', 'Sync now') + btn('dboff', 'Switch off…', '', 'danger') : '') + foot() + '</div>';
  }
  function ioPanel() {
    return filePanel() + dbPanel() + '<h3>Export</h3><p class="note" style="margin-top:0">Every rule, as an Excel file with the columns of an upload.</p><a class="btn" href="_scopes/export">Download</a>';
  }
  function syncLine() {
    var s = D.sync; if (!s.enabled) return '';
    return '<div class="sc-st"><span>Database sync: ' + (s.running ? '<b>syncing…</b>' : s.last ? '<b>' + many(s.last.rows, 'row', 'rows') + ' for ' + many(s.last.people, 'user', 'users') + '</b>, synced ' + esc(when(s.last.at)) + (s.last.skipped ? ', ' + many(s.last.skipped, 'row', 'rows') + ' skipped' : '') : '<b>no sync recorded</b>') + '</span><span>Daily at ' + esc(s.time) + '</span></div>';
  }
  /** What needs somebody: a sync on hold, or one that failed. */
  function status() {
    var s = D.sync, h = ''; if (!s.enabled) return '';
    if (s.held) h += '<div class="callout"><b>A sync is on hold for review. No changes were applied.</b><p style="margin:6px 0 0">' + esc(s.held.why) + (s.held.rows ? ' It would add ' + n(s.held.add) + ' and remove ' + n(s.held.del) + '.' : '') + ' Check the query and the source data.</p>'
      + '<div class="sc-act" style="margin-top:8px">' + btn('dbrun', 'Try again', '', 'sm') + (s.held.rows ? btn('force', 'Apply changes…', '', 'sm danger') : '') + '</div></div>';
    if (s.error) h += '<div class="callout loi"><b>The last sync failed. Access from the last successful sync remains in force.</b><p style="margin:6px 0 0">' + esc(s.error.message) + '</p><div class="sc-act" style="margin-top:8px">' + btn('dbrun', 'Try again', '', 'sm') + '</div></div>';
    return h;
  }

  // ── the table: one line per person or group and dimension ─────────────────
  function chipsOf(a: any, max: number) {
    var vs = a.values.slice(0, max), rest = a.count - vs.length;
    return '<span class="sc-acc">' + vs.map(function (v: any) { return v.value === '*' ? '<span class="sc-chip all">All data</span>' : '<span class="sc-chip' + (v.unknown ? ' new' : '') + '"' + (v.unknown ? ' title="Not found in the data of any report"' : '') + ' translate="no">' + esc(v.value) + '</span>'; }).join('') + (rest > 0 && a.values[0].value !== '*' ? '<span class="sc-dim">+' + n(rest) + '</span>' : '') + '</span>';
  }
  function soon(d: any) { return !!d && Date.parse(d) - Date.now() < 15 * 864e5; }
  function steps() {
    var a = D.reports.length > 0, b = D.all > 0;
    if (a && b) return '';
    var one = function (done: boolean, i: number, t: string, p: string, more?: string) { return '<div' + (done ? ' class="done"' : '') + '><span class="no">' + (done ? '✓' : i) + '</span><div><b>' + t + '</b><p class="note">' + p + '</p>' + (more || '') + '</div></div>'; };
    return '<div class="card"><h3>Set up row-level security</h3><div class="sc-steps">'
      + one(a, 1, 'A report limits its rows', a ? many(D.reports.length, 'report does', 'reports do') + '.' : 'When you build a report with AI, say who may see what, for example: "each manager sees only their region". The report then declares the column.')
      + one(b, 2, 'Say who sees what', 'By hand, from an Excel file, or once a day from your own database.', b ? '' : '<div class="sc-act" style="margin-top:6px"><button type="button" class="btn sm" data-side="add">＋ Add row rule</button><button type="button" class="btn sm" data-side="io">Import / export</button></div>')
      + one(false, 3, 'Check one person', 'Open People &amp; groups, enter an email address and see what that person gets in each report, before you share it.') + '</div></div>';
  }
  /** The filters and the table. The search field above them is drawn once (ctx.side.keep), so typing is never interrupted. */
  function filters() {
    var f = S.f, c = D.counts || {}, w = D.dims.reduce(function (s: any, d: any) { return s + (warnsOf(d) ? 1 : 0); }, 0);
    var chip = function (k: string, t: string, x: any) { return '<button type="button" class="ac-chip" id="scF-' + k + '" data-sc="state" data-k="' + k + '" aria-pressed="' + (f.state === k) + '">' + t + ' (' + n(x) + ')</button>'; };
    return (D.all ? '<select class="sel" id="scDim" data-f="dimension" aria-label="Dimension">' + opt([['', 'Any dimension']].concat(D.dims.filter(function (d: any) { return d.rows; }).map(function (d: any) { return [d.key, d.name, 1]; })), f.dimension) + '</select>'
      + '<select class="sel" id="scSrc" data-f="source" aria-label="Source">' + opt([['', 'Any source'], ['sync', 'Database'], ['file', 'File'], ['manual', 'Manual']], f.source) + '</select>' + chip('ending', 'Ending soon', c.ending) + chip('expired', 'Ended', c.expired) : '')
      + '<span class="sp"></span><button type="button" class="btn" id="scIo" data-side="io">Import / export</button><button type="button" class="btn" id="scDims" data-side="dims">Dimensions' + (w ? '<span class="sc-n">' + w + '</span>' : '') + '</button>';
  }
  function table() {
    var f = S.f, filtering = f.q || f.dimension || f.source || f.state, h = status() + (S.err && !S.panel ? '<p class="sc-err" role="alert">' + esc(S.err) + '</p>' : S.busy && !S.panel ? '<p class="note"><span class="spin"></span> ' + esc(S.busy) + '</p>' : '') + steps(), rows: string[] = [];
    if (!D.all) return h;
    if (!D.people.length) return h + '<div class="empty">' + (filtering ? 'No rules match.' : 'No rule is in force.') + '</div>';
    D.people.forEach(function (p: any) {
      var side = p.principal === '*' ? 'group:*' : (p.group ? '' : 'person:') + p.principal;
      p.access.forEach(function (a: any) {
        rows.push('<tr class="dong-mo ac-row"><td class="nm"><button type="button" class="ac-open" data-side="' + esc(side) + '"' + (p.principal === '*' ? '' : ' translate="no"') + '>' + esc(p.who) + '</button>' + (p.group && p.principal !== '*' ? '<div class="note">Group</div>' : '') + '</td>'
          + '<td><span translate="no">' + esc(a.dimension) + '</span>' + (a.report ? '<div class="note">only <span translate="no">' + esc(a.reportName) + '</span></div>' : '') + '</td><td>' + chipsOf(a, 4) + '</td>'
          + '<td class="c3">' + a.sources.map(function (s: any) { return '<span>' + SRC[s] + '</span>'; }).join(' · ') + '</td>'
          + '<td class="c2">' + (!a.until ? '<span class="note">No end date</span>' : a.expired ? '<span class="badge b-err">Ended ' + esc(day(a.until)) + '</span>' : esc(day(a.until)) + (a.untilAll ? '' : '<div class="note">for some values</div>') + (soon(a.until) ? '<div><span class="badge b-warn">Ending soon</span></div>' : '')) + '</td></tr>');
      });
    });
    return h + '<div class="card" style="padding:0"><table class="t fit"><thead><tr><th>Person or group</th><th style="width:17%">Limited by</th><th style="width:31%">Sees</th><th class="c3" style="width:12%">Source</th><th class="c2" style="width:16%">Until</th></tr></thead><tbody>' + rows.join('') + '</tbody></table></div>'
      + '<div class="sc-p" style="justify-content:flex-start"><span>' + (D.total > D.size ? n(D.page * D.size + 1) + '–' + n(Math.min(D.total, (D.page + 1) * D.size)) + ' of ' : '') + many(D.total, 'person or group', 'people and groups') + '</span>'
      + (D.total > D.size ? '<button class="btn sm" data-sc="prev"' + (D.page ? '' : ' disabled') + '>‹ Previous</button><button class="btn sm" data-sc="next"' + ((D.page + 1) * D.size < D.total ? '' : ' disabled') + '>Next ›</button>' : '') + '</div>' + syncLine();
  }

  // ── one person: what they see, in every report, and the rows behind it ──────
  function reason(w: any) {
    return [w.from ? 'through <span translate="no">' + esc(w.from.dimension) + ' = ' + (w.from.value === '*' ? '</span>all<span>' : esc(w.from.value)) + '</span>' + (w.n ? '' : ' (nothing below it)') : '', w.via ? 'group ' + no(w.via) : '', SRC[w.source] ? '<span>' + SRC[w.source] + '</span>' : '', w.until ? 'until ' + esc(day(w.until)) : ''].filter(Boolean).join(' · ');
  }
  /** What one person gets in a report that limits rows: «96 of 288 rows». */
  function result(r: any) {
    var big = (r.rows || []).slice().sort(function (a: any, b: any) { return b.total - a.total; })[0];
    if (r.all) return 'All rows';
    if (r.lacking.length) return '<span class="badge b-err">Sees no rows</span><div class="sc-sub">nothing for ' + no(r.lacking.join(', ')) + '</div>';
    if (!r.ready) return '<span class="badge b-warn">Refresh needed</span><div class="sc-sub">the published period cannot be split for this person</div>';
    if (!big) return no(r.text);
    // One table: «96 of 288 rows». Several may be limited differently: each by name.
    var one = function (x: any) { return '<b>' + n(x.n) + '</b> of ' + n(x.total) + ' rows'; }, some = r.rows.some(function (x: any) { return x.n; });
    return '<span title="' + esc(r.rows.map(function (x: any) { return x.name + ': ' + n(x.n) + ' / ' + n(x.total); }).join('\n')) + '">' + (r.rows.length === 1 ? one(big) : r.rows.slice(0, 2).map(function (x: any) { return '<span class="sc-dim" translate="no">' + esc(x.name) + '</span> ' + one(x); }).join(' · ') + (r.rows.length > 2 ? ' …' : '')) + '</span>' + (some ? '' : ' <span class="badge b-warn">Nothing in this period</span>');
  }
  /** What a person or group sees per dimension and why, and the rules behind it, each with its Remove. */
  function rules(p: any) {
    css();
    if (!p) return '<p class="note"><span class="spin"></span></p>';
    if (p.error) return '<p class="sc-err" role="alert">' + esc(p.error) + '</p>';
    var rows = p.rows || [], ds = p.dims.filter(function (d: any) { return !p.group && (!d.none || d.free); }), h = '<div class="sc-per">';
    if (ds.length) h += '<div class="sc-k">' + ds.map(function (d: any) {
      var v = d.all ? '<span class="sc-chip all">All data</span>' : d.free ? '<span>Not limited</span> <span class="sc-sub">(no rule; see Dimensions)</span>' : !d.count ? '<span class="sc-err">Nothing</span>'
        : (d.count > 6 ? '<b>' + n(d.count) + '</b> <span class="sc-sub">values:</span> ' : '') + d.values.slice(0, 6).map(function (x: any) { return '<span class="sc-chip" translate="no">' + esc(x) + '</span>'; }).join(' ') + (d.count > 6 ? ' <span class="sc-dim" title="' + esc(d.values.join(', ')) + '">…</span>' : '');
      return '<b translate="no">' + esc(d.name) + '</b><div>' + v + (d.why.length ? '<div class="sc-sub">' + d.why.map(reason).join('<br>') + '</div>' : '') + '</div>';
    }).join('') + '</div>';
    h += (ds.length && rows.length ? '<h4>Rules for this person</h4>' : '') + (rows.length ? '<ul class="sc-li">' + lines(rows).map(function (x) {
      var r = x.r;
      return '<li><span class="g"><span class="sc-dim" translate="no">' + esc(r.dimension) + '</span> ' + x.v.slice(0, 30).map(function (v: any) { return v.value === '*' ? '<span class="sc-chip all">All data</span>' : '<span class="sc-chip' + (v.unknown ? ' new' : '') + '"' + (v.unknown ? ' title="Not found in the data of any report"' : '') + ' translate="no">' + esc(v.value) + '</span>'; }).join(' ') + (x.v.length > 30 ? ' <span class="sc-dim">+' + n(x.v.length - 30) + '</span>' : '')
        + '<div class="sc-sub">' + [r.report ? 'only ' + no(r.reportName) : '', '<span>' + SRC[r.source] + '</span>', r.file ? no(r.file) : '', r.until ? (r.expired ? '<span class="sc-err">ended ' + esc(day(r.until)) + '</span>' : 'until ' + esc(day(r.until))) : '', r.note ? no(r.note) : ''].filter(Boolean).join(' · ') + '</div></span>'
        + (r.source === 'sync' ? '' : btn('remove', 'Remove…', ' data-ids="' + x.ids.join(',') + '" data-who="' + esc(p.principal) + '"', 'sm danger')) + '</li>';
    }).join('') + '</ul>' : ds.length ? '' : '<p class="note">' + (p.group ? 'No rule for this group.' : 'No rule for this person. In a report that limits rows, a person without a rule sees no data.') + '</p>')
      + (rows.some(function (r: any) { return r.source === 'sync'; }) ? '<p class="sc-sub">Rules from the database are changed at the source.</p>' : '')
      + (p.principal === '*' ? '' : '<div class="sc-act"><button type="button" class="btn sm" data-side="add:' + esc(p.who) + '">＋ Add row rule</button>' + (S.panel ? '' : foot()) + '</div>');
    return h + '</div>';
  }
  /** Rows that differ only by their value are one line. */
  function lines(rows: any) {
    var out: any[] = [], current: any = null;
    rows.forEach(function (r: any) {
      var k = [r.dimension, r.report, r.source, r.file, r.until, r.note].join('\n');
      if (!current || current.k !== k) { current = { k: k, r: r, v: [], ids: [] }; out.push(current); }
      current.v.push(r); current.ids.push(r.id);
    });
    return out;
  }
  // ── Dimensions ──────────────────────────────────────────────────────────────
  function warnsOf(d: any) { return (d.oddCount ? 1 : 0) + (d.unlisted.length ? 1 : 0) + (d.level && (d.level.held || d.level.error) ? 1 : 0); }
  function dims() {
    if (!D.dims.length) return '<div class="empty">No dimensions yet. A dimension is what rows are limited by, such as region. It appears here when a report declares it or a user is given a value.</div>';
    return '<p class="note" style="margin:0 0 12px">Let a lower one belong to an upper one, such as store to region: then one region given to a person covers all its stores, including stores that open later.</p>'
      + D.dims.map(function (d: any) {
        var on = S.lv && S.lv.d === d.key;
        return '<div class="sc-dl"><button type="button" id="scD-' + esc(d.key) + '" data-sc="dim" data-d="' + esc(d.key) + '" aria-expanded="' + !!on + '"><span class="g"><b translate="no">' + esc(d.name) + '</b>' + (warnsOf(d) ? ' <span class="badge b-warn">Check</span>' : '')
          + '<div class="note"><span>' + (d.reports ? many(d.reports, 'report', 'reports') : 'no report') + '</span> · <span>' + many(d.people, 'user or group', 'users and groups') + '</span>' + (d.level ? ' · <span>belongs to <b translate="no">' + esc(d.level.parentName) + '</b></span>' : '') + '</div></span>'
          + '<span class="note">' + (d.missing === 'all' ? 'Without a rule: not limited' : 'Without a rule: sees no data') + '</span><span style="color:var(--muted)">' + (on ? '▴' : '▾') + '</span></button>' + (on ? dimCard(d) : '') + '</div>';
      }).join('');
  }
  function listed(a: any) { return '<b translate="no">' + esc(a.slice(0, 12).join(', ')) + '</b>' + (a.length > 12 ? ' …' : ''); }
  function dimCard(d: any) {
    var L = S.lv, lv = d.level, t = L.test, c = L.check, h = '<div class="sc-per">';
    if (d.oddCount) h += '<div class="callout" style="margin:4px 0 10px"><b>Given to users, but in no report:</b> ' + listed(d.odd) + '. Usually a spelling mistake.</div>';
    if (d.unlisted.length) h += '<div class="callout" style="margin:4px 0 10px"><b>In a report, but not in the list:</b> ' + listed(d.unlisted) + '. People who are given ' + no(lv.parentName) + ' do not see these rows.</div>';
    if (lv && lv.held) h += '<div class="callout" style="margin:4px 0 10px"><b>A new list is on hold for review. No changes were applied.</b> ' + esc(lv.held.why) + '<div class="sc-act" style="margin-top:8px">' + btn('lvrun', 'Try again', '', 'sm') + (lv.held.rows ? btn('lvforce', 'Apply changes…', '', 'sm danger') : '') + '</div></div>';
    if (lv && lv.error) h += '<div class="callout loi" style="margin:4px 0 10px"><b>The last read failed. The last list remains in force.</b> ' + esc(lv.error.message) + '<div class="sc-act" style="margin-top:8px">' + btn('lvrun', 'Try again', '', 'sm') + '</div></div>';
    h += '<h4>Belongs to</h4>';
    if (lv && !L.edit) {
      h += '<p style="margin:0">' + no(d.name) + ' belongs to <b translate="no">' + esc(lv.parentName) + '</b>: ' + many(lv.rows, 'value', 'values') + ' in ' + n(lv.parents) + '. <span class="sc-sub">' + (lv.source === 'sync' ? 'Read from ' + no(lv.connection) + ', daily at ' + esc(lv.time) + (lv.last ? ', last ' + esc(when(lv.last.at)) : '') : (lv.source === 'file' ? 'From file ' + no(lv.file) + ', ' : 'Pasted, ') + esc(when(lv.at))) + '</span></p>'
        + '<div class="sc-act">' + btn('lvedit', 'Change the list') + (lv.source === 'sync' ? btn('lvrun', 'Read now') : '') + '<a class="btn" href="_scopes/level/export?dimension=' + encodeURIComponent(d.key) + '">Download</a>' + btn('lvclear', 'Disconnect…', '', 'danger') + (L.mode ? '' : foot()) + '</div>';
    } else {
      var par = D.dims.filter(function (x: any) { return x.key !== d.key && x.above.indexOf(d.key) < 0; }).map(function (x: any) { return [x.name, x.name, 1]; });
      h += '<div class="sc-g"><label for="lvP">Upper dimension</label><div><select class="sel" id="lvP" data-l="parent" style="max-width:280px">' + opt([['', 'None']].concat(par).concat([['+', 'Another name…']]), L.parent) + '</select>' + (L.parent === '+' ? '<input class="btn" id="lvNew" data-l="parentText" placeholder="region" autocomplete="off" style="max-width:280px;margin-top:6px" value="' + esc(L.parentText || '') + '">' : '') + '</div>';
      if (L.parent) {
        var P = L.parent === '+' ? L.parentText || 'region' : L.parent;
        h += '<div class="lb">List</div><div><div class="sc-seg" role="group">' + [['paste', 'Paste'], ['file', 'File'], ['db', 'Database']].map(function (m) { return '<button type="button" data-sc="lvmode" data-m="' + m[0] + '" aria-pressed="' + (L.mode === m[0]) + '">' + m[1] + '</button>'; }).join('') + '</div>'
          + (L.mode === 'paste' ? '<textarea id="lvT" data-l="text" spellcheck="false" translate="no" placeholder="' + esc(d.name + '\t' + P + '\nHarbor Point\tSouth\nRiverside\tNorth') + '">' + esc(L.text || '') + '</textarea><span class="note">Two columns copied from Excel: each ' + no(d.name) + ' and the ' + no(P) + ' it belongs to. The whole list, it replaces the present one.</span>'
            : L.mode === 'file' ? '<label class="sc-drop" data-drop="level">Drop the file here, or <b>click to choose</b><input type="file" data-file="level" accept=".xlsx,.csv,text/csv" hidden></label><span class="note">Excel or CSV with two columns, named ' + no(d.name) + ' and ' + no(P) + '.</span>'
              : !D.connections.length ? '<p class="note">A database connection is required. Add it in Data → Connections.</p>'
                : connSel('lvConn', 'lv.connection', L.connection) + '<div style="margin-top:8px"><textarea id="lvSql" data-l="sql" spellcheck="false" translate="no" placeholder="' + esc('SELECT ' + d.key.replace(/\W+/g, '_') + '_name AS value,\n       ' + low(P).replace(/\W+/g, '_') + '_name AS parent\nFROM   master.' + d.key.replace(/\W+/g, '_')) + '">' + esc(L.sql || '') + '</textarea></div><span class="note">Two columns: <code>value</code> and <code>parent</code>. Read once a day.</span><div style="margin-top:8px"><input class="btn" type="time" id="lvTime" data-l="time" aria-label="Daily at" value="' + esc(L.time || '05:30') + '" style="max-width:130px"></div>') + '</div>';
      }
      h += '</div>';
      var x = c || t;
      if (x) {
        h += x.errorCount ? mistakes(x, 'The list was not saved.') : '<div class="callout info" style="margin:12px 0 0"><b>' + many(x.rows, 'value', 'values') + ' in ' + many(x.parents, 'group', 'groups') + '.</b> ' + n(x.add) + ' new, ' + n(x.moved) + ' moved, ' + n(x.del) + ' removed.' + (x.skipped ? ' ' + many(x.skipped, 'row', 'rows') + ' skipped: ' + esc(x.why.join(' ')) : '')
          + '<ul class="sc-l">' + x.sample.slice(0, 6).map(function (s: any) { return '<li><b translate="no">' + esc(s.parent) + '</b>: ' + no(s.values.join(', ')) + (s.n > s.values.length ? ' +' + n(s.n - s.values.length) : '') + '</li>'; }).join('') + (x.parents > 6 ? '<li>…</li>' : '') + '</ul>'
          + (x.missingCount ? '<p style="margin:8px 0 0"><b>In a report, but not in this list:</b> ' + no(x.missing.join(', ')) + (x.missingCount > x.missing.length ? ' …' : '') + '</p>' : '') + '</div>';
      }
      h += '<div class="sc-act">' + (!L.parent ? '' : L.mode === 'db' ? btn('lvtest', 'Test query') + btn('lvsave', 'Save', '', 'primary') : c && c.token ? btn('lvcommit', 'Save list', '', 'primary') : L.mode === 'paste' ? btn('lvcheck', 'Check list', '', 'primary') : '') + (lv ? btn('lvcancel', 'Cancel') : '') + foot() + '</div>';
    }
    h += '<h4>A person without a row for ' + no(d.name) + '</h4>'
      + '<label class="sc-rad"><input type="radio" name="scMiss" data-miss="none"' + (d.missing === 'all' ? '' : ' checked') + '><span>Sees no data. <span class="sc-sub">Recommended</span></span></label>'
      + '<label class="sc-rad"><input type="radio" name="scMiss" data-miss="all"' + (d.missing === 'all' ? ' checked' : '') + '><span>Is not limited by it. <span class="sc-sub">Only in reports limited by several dimensions, and only for people who have a row in another one. Example: everybody has a region, only buyers are limited to a category. Careful: a buyer whose rows are removed, or who leaves the group that has them, then sees every category. A row that reaches its end date does not open anything.</span></span></label>';
    if (d.free.length) h += '<p class="note" style="margin-top:10px">Values nobody was given by name: ' + no(d.free.slice(0, 12).join(', ')) + (d.free.length > 12 ? ' …' : '') + '</p>';
    return h + '</div>';
  }

  // ── drawing: the table in the page, the open form in the panel ─────────────
  var PANELS: Dict = {
    add: function () { return { form: true, title: 'Add row rule', sub: 'Which rows a person or group sees, in every report with this dimension.', body: addPanel(), foot: btn('addgo', 'Save rule', '', 'primary') + '<button type="button" class="btn" data-sideclose>Cancel</button>' + foot() }; },
    io: function () { return { title: 'Import / export', sub: 'Many rules at once.', body: ioPanel() }; },
    dims: function () { return { title: 'Dimensions', sub: 'What your reports limit rows by.', body: dims() }; }
  };
  function draw() {
    css();
    if (EL && D && EL.offsetParent) {
      if (!document.getElementById('scQ')) EL.innerHTML = '<div class="ac-bar"><input class="btn ac-q" type="search" id="scQ" aria-label="Search people, groups or values" placeholder="Search people, groups or values" value="' + esc(S.f.q) + '"><span class="ac-flt" id="scFlt"></span></div><div id="scList"></div>';
      // Only what changed: a button replaced between press and release of the mouse would lose the click.
      var put = function (id: string, h: string) { var e: any = document.getElementById(id); if (e._h !== h) { e._h = h; e.innerHTML = h; } };
      CTX.side.keep(EL, function () { put('scFlt', filters()); put('scList', table()); });
    }
    if (!CTX.side) return;
    if (S.panel && CTX.side.key() !== 'rows:' + S.panel) S.panel = '';      // closed, or another panel took its place
    if (!S.panel) { if (S.watch) S.watch(); return; }
    CTX.side.fill('rows:' + S.panel, D ? PANELS[S.panel]() : { title: '', body: S.err ? '<div class="empty">' + esc(S.err) + '</div>' : '<div class="empty"><span class="spin"></span></div>' });
    sqlBox('scSql', S.db, 'dbtest'); sqlBox('lvSql', S.lv, 'lvtest');
  }
  /** Open one of PANELS. `who`: the person or group a new rule is for. */
  function open(panel: string, who: string) {
    if (!PANELS[panel]) return;
    S.err = S.msg = ''; S.file = S.test = S.lv = null; S.form = ''; S.pk = { k: '', q: '' }; S.panel = panel;
    if (panel === 'add') S.add = newAdd({ who: who });
    var o = D ? PANELS[panel]() : { title: '', form: panel === 'add', body: '<div class="empty"><span class="spin"></span></div>' };
    CTX.side.open('rows:' + panel, o);
    load(true).then(function () { var i = document.getElementById('scWho'), a = document.activeElement; if (i && S.panel === 'add' && a && a.id === 'sideX') i.focus(); });
  }

  /** The SQL editor (sql-editor.client.ts) around a query box; the box and its buttons stay what they are. */
  function sqlBox(id: string, of: any, test: string) {
    var t = document.getElementById(id); if (!t || !window.DIXI_SQL) return;
    window.DIXI_SQL.attach(t, { conn: function () { return of.connection; }, type: function () { return (D.connections.filter(function (c: any) { return c.id === of.connection; })[0] || {}).type; }, runs: 'tests the query', run: function () { if (!S.busy) DO[test](); } });
  }

  // ── actions ─────────────────────────────────────────────────────────────────
  function readFile(f: any, where: any) {
    if (!f) return;
    if (f.size > 8e6) { S.err = 'The file is larger than 8 MB.'; return draw(); }
    var r = new FileReader();
    r.onload = function () {
      var b64 = String(r.result).split(',')[1] || '';
      if (where === 'level') return checkLevel({ fileName: f.name, b64: b64 });
      act('Checking the file…', post('/file/check', { fileName: f.name, b64: b64 }), function (j: any) { S.file = j; draw(); });
    };
    r.readAsDataURL(f);
  }
  function lvBody(more: any) { var L = S.lv; return Object.assign({ dimension: nameOf(L.d), parent: L.parent === '+' ? L.parentText : L.parent }, more || {}); }
  function checkLevel(o: any) { S.lv.check = null; act('Checking the list…', post('/level/check', lvBody(o)), function (j: any) { S.lv.check = j; draw(); }); }
  function openLevel(d: any) { var lv = d.level || {}; S.lv = { d: d.key, edit: !d.level, parent: lv.parentName || '', mode: lv.source === 'sync' ? 'db' : 'paste', text: '', connection: lv.connection || '', sql: lv.sql || '', time: lv.time || '05:30', check: null, test: null }; }
  var DO: Dict = {
    dbform: function () { S.form = 'db'; S.err = S.msg = ''; S.test = null; S.db = { connection: D.sync.connection, sql: D.sync.sql, time: D.sync.time }; draw(); var i = document.getElementById('scConn'); if (i) i.focus(); },
    state: function (b: any) { var k = b.getAttribute('data-k'); S.f.state = S.f.state === k ? '' : k; S.f.page = 0; load(); },
    prev: function () { S.f.page--; load(); }, next: function () { S.f.page++; load(); },
    val: function (b: any) { var k = b.getAttribute('data-k'); toggle(k, b.getAttribute('data-v')); S.pk = { k: k, q: '' }; draw(); var i = document.getElementById('pk-' + k); if (i) i.focus(); },
    unv: function (b: any) { toggle(b.getAttribute('data-k'), b.getAttribute('data-v')); draw(); },
    more: function () { var t = low(S.add.moreText); if (!t) return; if (S.add.more.indexOf(t) < 0) S.add.more.push(t); S.add.moreText = ''; S.pk = { k: t, q: '' }; draw(); var i = document.getElementById('pk-' + t); if (i) i.focus(); },
    addgo: function () {
      var left = S.pk.k && S.pk.q.trim() && meant(S.pk.k, S.pk.q); if (left && (S.add.v[S.pk.k] || []).indexOf(left) < 0) toggle(S.pk.k, left);      // typed, not confirmed
      S.pk = { k: '', q: '' };
      var a = S.add, gs = Object.keys(a.v).filter(function (k) { return a.v[k].length; }).map(function (k) { return { dimension: nameOf(k), values: a.v[k] }; });
      act('Saving…', post('/add', { who: a.who, report: a.report, until: a.until, note: a.note, grants: gs }), function (j: any) {
        // The person or group opens again with the new rule, and with what it changes in each report.
        var who = low(a.who), at = a.who.indexOf('@') > 0; S.panel = ''; CTX.side.close();
        return said(many(j.rows, 'row', 'rows') + ' added for ' + a.who + '.').then(function () { if (at) return CTX.go('person:' + who); return get('/person?who=' + encodeURIComponent(a.who)).then(function (x: any) { CTX.go(x.principal === '*' ? 'group:*' : x.principal); }); });
      });
    },
    fileagain: function () { S.file = null; S.err = ''; draw(); },
    filego: function () { act('Adding…', post('/file/commit', { token: S.file.token }), function (j: any) { S.file = null; return said(many(j.rows, 'row', 'rows') + ' added.'); }); },
    undo: function (b: any) { var id = b.getAttribute('data-id'); CTX.confirm('<h3>Undo this file?</h3><p class="note">The rows added from <b translate="no">' + esc(b.getAttribute('data-n')) + '</b> will be removed. Users may lose access to rows they can currently see.</p>' + (D.dims.some(function (d: any) { return d.missing === 'all'; }) ? '<p class="note">People who have no other row for ' + no(D.dims.filter(function (d: any) { return d.missing === 'all'; }).map(function (d: any) { return d.name; }).join(', ')) + ' are then not limited by it.</p>' : ''), function () { act('Undoing…', post('/file/undo', { id: id }), function (j: any) { return said(many(j.rows, 'row', 'rows') + ' removed.'); }); }, 'Undo file'); },
    remove: function (b: any) {
      var ids = b.getAttribute('data-ids').split(','), p = S.who[b.getAttribute('data-who')] || { rows: [] };
      // In a dimension that does not limit people without a row, taking the last row away opens it.
      var opens = (D ? D.dims : []).filter(function (d: any) { return d.missing === 'all'; }).filter(function (d: any) { var own = p.rows.filter(function (r: any) { return low(r.dimension) === d.key; }); return own.length && own.every(function (r: any) { return ids.indexOf(String(r.id)) >= 0; }); }).map(function (d: any) { return d.name; });
      CTX.confirm('<h3>Remove ' + many(ids.length, 'row', 'rows') + '?</h3><p class="note">These people and groups immediately lose access to the values, unless another row grants the same access.</p>'
        + (opens.length ? '<div class="callout loi"><b>This opens more, not less.</b> Without a row for ' + no(opens.join(', ')) + ', a person is not limited by it. To give no access, remove the rows of the other dimensions too.</div>' : ''), function () { act('Removing…', post('/remove', { ids: ids }), function (j: any) { return said(many(j.rows, 'row', 'rows') + ' removed.'); }); }, 'Remove');
    },
    dbtest: function () { act('Querying the database…', post('/sync/test', S.db), function (j: any) { S.test = j; draw(); }); },
    dbsave: function () { act('Saving…', post('/sync/save', S.db), function () { S.msg = 'Saved. The next sync runs at ' + S.db.time + '. To run it now, click Sync now.'; return load(true); }); },
    dbrun: function () { act('Querying the database…', post('/sync/run', {}), function (j: any) { return said(j.ok ? 'Synced: ' + n(j.last.add) + ' added, ' + n(j.last.del) + ' removed.' : 'The sync is on hold for review. No changes were applied.'); }); },
    force: function () { var h = D.sync.held; CTX.confirm('<h3>Apply this sync?</h3><p class="note">' + esc(h.why) + ' The query runs again and its result is applied: about ' + many(h.del, 'row', 'rows') + ' removed, ' + n(h.add) + ' added.</p>', function () { act('Querying the database…', post('/sync/run', { force: true }), function (j: any) { return said(j.ok ? 'Synced: ' + n(j.last.add) + ' added, ' + n(j.last.del) + ' removed.' : 'No usable rows were returned. No changes were applied.'); }); }, 'Apply'); },
    dboff: function () { CTX.confirm('<h3>Switch off the sync?</h3><p class="note">Rows from the database are retained until you remove them. They are no longer updated when users change position or leave.</p><label class="check"><input type="checkbox" id="scDel"> Also remove the rows from the database sync</label>', function () {
      var del = !!(document.getElementById('scDel') || {}).checked; act('Switching off…', post('/sync/off', { remove: del }), function () { S.form = ''; return said('Sync switched off.'); }); }, 'Switch off'); },
    dim: function (b: any) { var d = dimOf(b.getAttribute('data-d')); S.err = S.msg = ''; if (S.lv && S.lv.d === d.key) S.lv = null; else openLevel(d); draw(); },
    lvedit: function () { S.lv.edit = true; S.err = ''; draw(); },
    lvcancel: function () { openLevel(dimOf(S.lv.d)); S.err = ''; draw(); },
    lvmode: function (b: any) { S.lv.mode = b.getAttribute('data-m'); S.lv.check = S.lv.test = null; S.err = ''; draw(); },
    lvcheck: function () { checkLevel({ text: S.lv.text }); },
    lvcommit: function () { act('Saving…', post('/level/commit', { token: S.lv.check.token }), function (j: any) { S.lv = { d: S.lv.d, edit: false }; return said(many(j.rows, 'value', 'values') + ' saved.').then(function () { openLevel(dimOf(S.lv.d)); draw(); }); }); },
    lvtest: function () { act('Querying the database…', post('/level/test', lvBody({ connection: S.lv.connection, sql: S.lv.sql, time: S.lv.time })), function (j: any) { S.lv.test = j; draw(); }); },
    lvsave: function () { act('Saving and reading the list…', post('/level/save', lvBody({ connection: S.lv.connection, sql: S.lv.sql, time: S.lv.time })).then(function () { return post('/level/run', { dimension: nameOf(S.lv.d) }); }), lvDone); },
    lvrun: function () { act('Querying the database…', post('/level/run', { dimension: nameOf(S.lv.d) }), lvDone); },
    lvforce: function () { var h = dimOf(S.lv.d).level.held; CTX.confirm('<h3>Apply this list?</h3><p class="note">' + esc(h.why) + ' The query runs again and its result is applied. People may lose or gain rows.</p>', function () { act('Querying the database…', post('/level/run', { dimension: nameOf(S.lv.d), force: true }), lvDone); }, 'Apply'); },
    lvclear: function () { var d = dimOf(S.lv.d); CTX.confirm('<h3>Disconnect ' + no(d.name) + ' from ' + no(d.level.parentName) + '?</h3><p class="note">People who were given ' + no(d.level.parentName) + ' no longer see rows through it, in reports limited by ' + no(d.name) + '. The list is deleted.</p>', function () { act('Saving…', post('/level/clear', { dimension: d.name }), function () { return said('Disconnected.').then(function () { openLevel(dimOf(d.key) || { key: d.key }); draw(); }); }); }, 'Disconnect'); }
  };
  function lvDone(j: any) { return said(j.ok ? many(j.last.rows, 'value', 'values') + ' read.' : 'The list is on hold for review. No changes were applied.').then(function () { openLevel(dimOf(S.lv.d)); draw(); }); }
  /** The list opens on a click, on typing or on the down arrow, never because the field got the focus: a browser window that comes
   *  back gives the focus before the click, and the list would open under the pointer, with «All data» first. */
  function openList(k: any) { if (S.pk.k !== k) { S.pk = { k: k, q: '' }; draw(); } var i = document.getElementById('pk-' + k); if (i) i.focus(); }
  function wire(el: any) {
    el.addEventListener('input', function (e: any) {
      var t = e.target, k;
      if (t.id === 'scQ') { S.f.q = t.value; S.f.page = 0; clearTimeout(timer); timer = setTimeout(load, 300); }
      else if ((k = t.getAttribute('data-pkq'))) { S.pk = { k: k, q: t.value }; draw(); }
      else if ((k = t.getAttribute('data-a')) && t.tagName !== 'SELECT') S.add[k] = t.value;
      else if ((k = t.getAttribute('data-b')) && t.tagName !== 'SELECT') S.db[k] = t.value;
      else if ((k = t.getAttribute('data-l')) && t.tagName !== 'SELECT') { S.lv[k] = t.value; if (S.lv.check && k === 'text') { S.lv.check = null; draw(); } }
    });
    el.addEventListener('keydown', function (e: any) {
      var t = e.target, k = t.getAttribute && t.getAttribute('data-pkq');
      if (k) {
        if (e.key === 'Enter' || (e.key === ',' && t.value.trim())) {
          e.preventDefault(); var v = t.value.trim().replace(/,$/, ''); if (!v) return;
          var hit = meant(k, v); if (!hit) return;                    // several match: the list stays open
          if ((S.add.v[k] || []).indexOf(hit) < 0) toggle(k, hit); S.pk = { k: '', q: '' }; draw(); var i = document.getElementById('pk-' + k); if (i) i.focus();
        } else if (e.key === 'ArrowDown' && S.pk.k !== k) { e.preventDefault(); openList(k);
        } else if (e.key === 'Escape') { e.preventDefault(); S.pk = { k: '', q: '' }; t.blur(); draw(); }
        else if (e.key === 'Backspace' && !t.value && (S.add.v[k] || []).length) { S.add.v[k].pop(); draw(); }
      } else if (e.key === 'Enter' && t.id === 'scMore') { e.preventDefault(); DO.more(); }
    });
    el.addEventListener('change', function (e: any) {
      var t = e.target, k;
      if ((k = t.getAttribute('data-f'))) { S.f[k] = t.value; S.f.page = 0; load(); }
      else if ((k = t.getAttribute('data-a'))) { S.add[k] = t.value; if (k === 'report') { S.add.v = {}; draw(); } }
      else if ((k = t.getAttribute('data-b'))) { if (k === 'lv.connection') S.lv.connection = t.value; else { S.db[k] = t.value; S.test = null; } }
      else if ((k = t.getAttribute('data-l'))) { S.lv[k] = t.value; if (k === 'parent') { S.lv.check = S.lv.test = null; draw(); } }
      else if ((k = t.getAttribute('data-miss'))) { var d = nameOf(S.lv.d); act('Saving…', post('/dimension', { dimension: d, missing: k }), function () { return said('Saved.'); }); }
      else if ((k = t.getAttribute('data-file'))) readFile(t.files[0], k);
    });
    ['dragover', 'dragleave', 'drop'].forEach(function (ev) { el.addEventListener(ev, function (e: any) {
      var d = e.target.closest && e.target.closest('[data-drop]'); if (!d) return;
      e.preventDefault(); d.classList.toggle('on', ev === 'dragover');
      if (ev === 'drop') readFile(e.dataTransfer.files[0], d.getAttribute('data-drop'));
    }); });
    el.addEventListener('click', function (e: any) {
      var b = e.target.closest('[data-sc]');
      if (b) { var f = DO[b.getAttribute('data-sc')]; if (f) f(b); return; }
      var box = e.target.closest('.sc-box'), q = box && box.querySelector('input'); if (q) openList(q.getAttribute('data-pkq'));
    });
  }
  // A click outside closes the list of values. The list redraws on every choice, so ask the page, not the old element.
  document.addEventListener('click', function (e) { if (S.pk.k && !(e.target!.closest && e.target!.closest('.sc-pick'))) { if (S.pk.q.trim() && S.add) { var k = S.pk.k, v = meant(k, S.pk.q); if (v && (S.add.v[k] || []).indexOf(v) < 0) toggle(k, v); } S.pk = { k: '', q: '' }; draw(); } });
  function use(ctx: any) { CTX = ctx; var side = document.getElementById('side'); if (side && !side.hasAttribute('data-rows')) { side.setAttribute('data-rows', ''); wire(side); } }
  window.DIXI_SCOPES = {
    render: function (el: any, ctx: any) {
      use(ctx); if (EL !== el) { EL = el; wire(el); }
      if (!D) el.innerHTML = '<div class="empty"><span class="spin"></span></div>';
      load(true);
    },
    reload: function () { load(true); },
    open: function (panel: string, who: string, ctx: any) { use(ctx); open(panel, who); },
    /** Read the rules of a person or group; `drawn` runs when they are here, and again while one of them is being removed. */
    person: function (who: string, ctx: any, drawn: any) { use(ctx); S.watch = drawn; S.err = S.msg = ''; person(who); if (!D) load(true); },
    of: function (who: string) { return S.who[who]; }, rules: rules, result: result
  };
})();
