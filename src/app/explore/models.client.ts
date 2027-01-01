// models.client.ts — the «Models» tab of Explore: list, create and look after models (server: models.js).
// Served as _models/manage.js; the Explore hub (explore-canvas.client.ts) calls DIXI_MODELS.render(el, { open }).
// UI text is English; other languages come from the i18n layer.
(function () {
  'use strict';
  var S: Dict = { list: null, edit: null, err: '', busy: '', schemas: [], tables: [] };
  var EL: any = null, OPTS: Dict = {}, BENCH: any = null;     // BENCH: the SQL editor of the model being edited (sql-editor.client.ts)
  var ROLE = [['dimension', 'Dimension'], ['measure', 'Measure']];
  var AGG = [['sum', 'Sum'], ['avg', 'Average'], ['min', 'Minimum'], ['max', 'Maximum'], ['count', 'Count'], ['countd', 'Count distinct'], ['median', 'Median'], ['p90', '90th percentile'], ['stdev', 'Standard deviation']];
  var FMT = [['', 'Auto']].concat(window.DixiLook.FORMAT_NAMES);

  // Names and values of the data are marked, so that the language layer leaves them as they are (dixi-i18n.js).
  var I = window.DIXI_I18N || {}, own = I.own || String, part = I.part || String;
  function esc(v: any) { return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c as '&']; }); }
  function getJson(r: any) { return r.json().then(function (j: any) { if (!r.ok) throw new Error(j.error || ('HTTP ' + r.status)); return j; }); }
  var TURN = Promise.resolve();
  /** Questions to a source go one after the other: a person has two places for queries, and opening a model with several tables needs more. */
  function post(p: string, b: any) {
    var ask = function () { return fetch(p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) }).then(getJson); };
    if (!/^_explore\/|discover$|check-facts$|save$/.test(p)) return ask();
    var mine = TURN.then(ask); TURN = mine.catch(function () { /* said by whoever asked */ }); return mine;
  }
  function get(p: string) { return fetch(p).then(getJson); }
  function opt(list: any, v: any) { return list.map(function (o: any) { return '<option value="' + esc(o[0]) + '"' + (String(o[0]) === String(v || '') ? ' selected' : '') + '>' + esc(o[0] && o[0] === o[1] ? own(o[1]) : o[1]) + '</option>'; }).join(''); }
  function when(t: any) { if (!t) return ''; var d = new Date(t); return d.toISOString().slice(0, 10); }
  function css() {
    if (document.getElementById('mdCss')) return;
    var s = document.createElement('style'); s.id = 'mdCss';
    s.textContent = '.md-t{width:100%;border-collapse:collapse;font-size:13px}.md-t th,.md-t td{border-bottom:1px solid var(--line);padding:7px 8px;text-align:left;vertical-align:middle}'
      + '.md-t th{font-size:11.5px;text-transform:uppercase;letter-spacing:.04em;color:var(--muted);font-weight:600}.md-t td .sel,.md-t td input.btn{max-width:none;width:100%}'
      + '.md-badge{display:inline-block;font-size:11px;border-radius:6px;padding:1px 6px;background:var(--surface-2);color:var(--muted);margin-left:6px}.md-badge.w{background:var(--warn-soft);color:var(--warn)}'
      + '.md-sec{background:var(--surface);border:1px solid var(--line);border-radius:var(--radius);padding:14px 16px;margin:0 0 12px}.md-sec h3{margin:0 0 4px;font-size:14px}.md-sec>p.note{margin:0 0 10px}'
      + '.md-g{display:grid;grid-template-columns:150px minmax(0,1fr);gap:8px 12px;align-items:center}.md-g>label{color:var(--muted);font-size:12.5px}'
      + '.md-sec:has(.md-t){overflow-x:auto}'
      + '.md-err{background:var(--err-soft);color:var(--err);border-radius:8px;padding:8px 12px;margin:0 0 12px}.md-ok{background:var(--ok-soft);color:var(--ok);border-radius:8px;padding:8px 12px;margin:0 0 12px}'
      + '.md-row{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin:6px 0}.md-hid td{opacity:.55}.md-chk{width:16px;height:16px}'
      + '.md-jn{border:1px solid var(--line);border-radius:8px;padding:4px 10px;margin:0 0 8px;background:var(--surface-2)}';
    document.head.appendChild(s);
  }

  function napList() { return get('_models/list').then(function (j: any) { S.list = j; }); }
  function render(el: any, opts: any) {
    EL = el; OPTS = opts || {}; css();
    if (!el.getAttribute('data-md-wired')) { el.setAttribute('data-md-wired', '1'); wire(el); }
    if (!S.list || !S.edit) napList().then(draw).catch(fail);   // fresh every visit: models made or shared elsewhere show up
    draw();
  }
  function fail(e: any) { S.err = String((e && e.message) || e); S.busy = ''; draw(); }

  function draw() {
    if (!EL) return;
    if (S.edit) return drawEdit();
    var L = S.list;
    if (!L) { EL.innerHTML = '<p class="note">Loading…</p>'; return; }
    var h = (S.err ? '<div class="md-err">' + esc(S.err) + '</div>' : '') + (S.okMsg ? '<div class="md-ok">' + esc(S.okMsg) + '</div>' : '');
    h += '<div class="md-row" style="margin-bottom:12px"><span class="note">A model names the fields and measures of a table or a SELECT, with the tables joined to it, and says who may see what. People explore the model; they get no access to the connection.</span><span style="flex:1"></span>'
      + (L.canCreate ? '<button class="btn" data-md="newsql" title="Write a SELECT, run it and open the result in Explore">＋ New from SQL</button><button class="btn primary" data-md="new">＋ New model</button>' : '') + '</div>';
    if (!L.models.length) h += '<div class="md-sec"><p class="note" style="margin:0">' + (L.canCreate ? 'No models yet. Choose a table with New model, or write a SELECT with New from SQL. Both open the same page.' : 'No models are shared with you. Request access from a model owner.') + '</p></div>';
    else h += '<table class="t fit"><thead><tr><th>Model</th><th class="c3" style="width:16%">Source</th><th class="c3" style="width:70px">Fields</th><th class="c2" style="width:15%">Owner</th><th class="c2" style="width:120px">Updated</th><th style="width:225px"></th></tr></thead><tbody>'
      + L.models.map(function (m: any) {
        var badges = (m.rls ? '<span class="md-badge" style="margin-left:0" title="Rows are limited by user">Row-level security</span> ' : '') + (m.proposals ? '<span class="md-badge w" style="margin-left:0">' + m.proposals + ' proposal' + (m.proposals > 1 ? 's' : '') + '</span> ' : '');
        return '<tr><td class="nm"><b>' + esc(own(m.name)) + '</b>' + (badges || m.description ? '<div class="note">' + badges + '<span>' + esc(own(m.description)) + '</span></div>' : '') + '</td><td class="c3">' + esc(m.connName || '—') + '</td><td class="c3">' + m.fields + '</td><td class="c2" title="' + esc(own(m.owner)) + '">' + esc(own(String(m.owner || '').split('@')[0])) + '</td><td class="c2">' + when(m.updated) + '</td>'
          + '<td class="act"><button class="btn sm primary" data-md="open" data-id="' + esc(m.id) + '">Explore</button>'
          + (m.canManage ? ' <button class="btn sm" data-md="edit" data-id="' + esc(m.id) + '">Edit</button> <button class="btn sm" data-md="del" data-id="' + esc(m.id) + '" title="Move to Deleted (restorable for 30 days)">Delete</button>' : '') + '</td></tr>';
      }).join('') + '</tbody></table>';
    if (L.deleted && L.deleted.length) h += '<h3 style="margin:18px 0 6px;font-size:13px">Deleted (retained for 30 days)</h3><table class="t fit"><tbody>' + L.deleted.map(function (m: any) {
      return '<tr><td class="nm">' + esc(own(m.name)) + '</td><td class="note">deleted ' + when(m.deletedAt) + '</td><td class="act"><button class="btn sm" data-md="restore" data-id="' + esc(m.id) + '">Restore</button></td></tr>'; }).join('') + '</tbody></table>';
    EL.innerHTML = h;
  }

  // ── editor ─────────────────────────────────────────────────────────────────────────────────────
  function blankModel(sql: boolean) {
    var src = (S.list.sources || [])[0];
    S.edit = { isNew: true, model: { name: '', description: '', source: { conn: src ? src.id : '', kind: sql ? 'sql' : 'table', schema: '', table: '', sql: '' }, columns: [], calcs: [], build: [], rls: { column: '', rules: [] }, dateFilter: '', allowExport: true, joins: [] } };
    S.err = ''; S.okMsg = ''; S.schemas = []; S.tables = []; BENCH = null;
    if (src && !sql) napSchemas();
    draw();
  }
  function editModel(id: any) {
    BENCH = null; S.busy = 'Loading…'; S.err = ''; S.okMsg = ''; draw();
    get('_models/get?id=' + encodeURIComponent(id)).then(function (j: any) {
      var m = j.model;
      S.edit = { isNew: false, dateFilter: m.dateFilter, saved: m.columns.filter(function (c: any) { return !c.hidden; }).map(function (c: any) { return c.name; }), model: { id: m.id, name: m.name, description: m.description, source: Object.assign({ schema: '', table: '', sql: '' }, m.source), columns: m.columns, calcs: m.calcs || [],
        build: m.build || [], rls: m.rlsDef || { column: '', rules: [] }, dateFilter: m.dateFilter || '', allowExport: m.allowExport, spots: m.spots, guest: !!m.guest,
        joins: (m.joins || []).map(function (j: any) { return Object.assign({}, j, { on: (j.on || []).map(function (p: any) { return { fact: p.fact, dim: p.dim }; }) }); }), facts: m.facts, factLabel: m.factLabel || '' } };
      S.busy = ''; S.schemas = []; S.tables = [];
      napSchemas();
      S.edit.model.joins.forEach(function (j: any, i: any) { napJTables(i); napJCols(i, false); });
      FACTS.open(S.edit.model, FH);
      draw();
    }).catch(fail);
  }
  function napSchemas() {
    var s = S.edit.model.source;
    if (!s.conn) return;
    post('_explore/schemas', { conn: s.conn }).then(function (j: any) { S.schemas = j.schemas || []; if (s.schema) return napTables(); draw(); }).catch(fail);
  }
  /** Tables of a schema. The source, the dimension tables and the fact tables mostly share one: it is asked once. */
  var LISTS: Dict = {};
  function tablesOf(conn: any, schema: any) {
    var k = conn + '|' + schema, drop = function () { delete LISTS[k]; };
    if (!LISTS[k]) { LISTS[k] = post('_explore/tables', { conn: conn, schema: schema }); LISTS[k].then(function () { setTimeout(drop, 30000); }, drop); }
    return LISTS[k];
  }
  function napTables() {
    var s = S.edit.model.source;
    return tablesOf(s.conn, s.schema).then(function (j: any) { S.tables = j.tables || []; draw(); }).catch(fail);
  }
  function discover() {
    var s = S.edit.model.source;
    S.busy = 'Loading columns…'; S.err = ''; draw();
    post('_models/discover', { conn: s.conn, kind: s.kind, schema: s.schema, table: s.table, sql: s.sql }).then(function (j: any) {
      var byName: Dict = {}; S.edit.model.columns.forEach(function (c: any) { byName[c.name] = c; });
      var PII = /(phone|mobile|email|address|salary|passport|id_card|national_id|birth|bank|password|token)/i;
      S.edit.model.columns = j.columns.map(function (c: any) {
        var o = byName[c.name]; if (o) return Object.assign({}, o, { srcType: c.type, time: c.time });
        var meas = c.type === 'number' && !/(^|_)(id|code|year|month|day|zip|phone)$/i.test(c.name);
        return { name: c.name, srcType: c.type, type: c.type, time: c.time, description: c.description, label: c.label || c.name.replace(/[_\-.]+/g, ' ').replace(/\b\w/g, function (x: any) { return x.toUpperCase(); }),
          role: meas ? 'measure' : 'dimension', agg: meas ? 'sum' : undefined, hidden: PII.test(c.name) || /^_/.test(c.name) };
      }).concat(S.edit.model.columns.filter(function (c: any) { return c.t; }));
      S.edit.dbt = j.dbt; if (j.dbt && !S.edit.model.description) S.edit.model.description = j.dbt.description;
      S.busy = ''; draw();
    }).catch(fail);
  }
  // ── dimension tables (the Explore design notes «multi-table models») ─────────────────────────────────
  // Same alias rule as the server (models.js aliasOf): the field names «alias__column» are known before saving.
  function aliasOf(t: any) { return (String(t).toLowerCase().replace(/^(dim|d|tbl|vw|v)_+/, '').replace(/[^a-z0-9_]+/g, '_').replace(/^_+|_+$/g, '').replace(/^(\d)/, 't$1').slice(0, 24)) || 'dim'; }
  function nameOf(n: any) { return String(n).replace(/[_\-.]+/g, ' ').replace(/\s+/g, ' ').trim().replace(/\b\w/g, function (x) { return x.toUpperCase(); }).replace(/\bId\b/g, 'ID'); }
  function napJTables(i: any) {
    var m = S.edit.model, j = m.joins[i]; if (!j) return;
    j._tables = null;
    tablesOf(m.source.conn, j.schema || '').then(function (r: any) { j._tables = r.tables || []; draw(); }).catch(fail);
  }
  /** Columns of a dimension table; fresh = it was just picked (alias, label, key and fields are set from it). */
  function napJCols(i: any, fresh: boolean) {
    var m = S.edit.model, j = m.joins[i]; if (!j || !j.table) return;
    j._cols = null; draw();
    post('_models/discover', { conn: m.source.conn, kind: 'table', schema: j.schema, table: j.table }).then(function (r: any) {
      j._cols = r.columns || [];
      if (!fresh) return draw();
      var used: Record<string, number> = { f: 1 }; m.joins.forEach(function (x: any) { if (x !== j && x.alias) used[x.alias] = 1; });
      var a = aliasOf(j.table), base = a, n = 2; while (used[a]) a = base.slice(0, 21) + '_' + n++;
      var oldAlias = j.alias; j.alias = a; j.label = nameOf(j.table.replace(/^(dim|d|tbl|vw|v)_+/i, ''));
      // Suggest the key: a column with the same name on both sides, ids and codes first.
      var fact = m.columns.filter(function (c: any) { return !c.t; }).map(function (c: any) { return c.name; });
      var same = j._cols.map(function (c: any) { return c.name; }).filter(function (n: any) { return fact.indexOf(n) >= 0; });
      same.sort(function (x: any, y: any) { return (/(id|code|key)$/i.test(y) ? 1 : 0) - (/(id|code|key)$/i.test(x) ? 1 : 0); });
      var key = ((r.dbt && r.dbt.keys) || []).filter(function (k: any) { return k.length === 1 && same.indexOf(k[0]) >= 0; })[0];      // dbt tests it as unique
      if (j._on) j._on.forEach(function (o: any) { var c = j._cols.filter(function (x: any) { return x.name.toLowerCase() === o.dim.toLowerCase(); })[0]; o.dim = c ? c.name : ''; });      // as the source writes it
      j.on = j._on || (key || same.length ? [{ fact: key ? key[0] : same[0], dim: key ? key[0] : same[0] }] : [{ fact: '', dim: '' }]); delete j._on;
      fieldsOf(j, oldAlias); draw();
    }).catch(fail);
  }
  /** The fields of a dimension table in the Fields list (the server checks and keeps them on Save). */
  function fieldsOf(j: any, oldAlias: any) {
    var m = S.edit.model, keys = j.on.map(function (p: any) { return p.dim; });
    var PII = /(phone|mobile|email|address|salary|passport|id_card|national_id|birth|bank|password|token)/i;
    m.columns = m.columns.filter(function (c: any) { return c.t !== j.alias && (!oldAlias || c.t !== oldAlias); }).concat((j._cols || []).map(function (c: any) {
      var meas = c.type === 'number' && !/(^|_)(id|code|year|month|day|zip|phone)$/i.test(c.name);
      return { name: j.alias + '__' + c.name, t: j.alias, src: c.name, srcType: c.type, type: c.type, description: c.description, label: (j.label + ' · ' + (c.label || nameOf(c.name))).slice(0, 80),
        role: meas ? 'measure' : 'dimension', agg: meas ? 'sum' : undefined, hidden: keys.indexOf(c.name) >= 0 || PII.test(c.name) || /^_/.test(c.name) };
    }));
  }
  function drawJoins(m: any) {
    var fact = m.columns.filter(function (c: any) { return !c.t; });
    var h = '<div class="md-sec"><h3>2 · Dimension tables</h3><p class="note">Lookup tables, such as stores, products or regions, joined to the fact table by a key. '
      + 'Each key must be unique in its table; this is verified at the source on save. Rows without a match are retained and shown as (empty).</p>';
    h += (m.joins || []).map(function (j: any, i: any) {
      var cols = j._cols || [];
      var r = '<div class="md-jn"><div class="md-row"><b style="min-width:20px">' + (i + 1) + '.</b>'
        + '<select class="sel" data-js="' + i + '" data-k="schema" title="Schema">' + opt([['', 'Select a schema']].concat(S.schemas.map(function (x: any) { return [x, x]; })), j.schema) + '</select>'
        + '<select class="sel" data-js="' + i + '" data-k="table" title="Table">' + opt([['', j._tables ? 'Select a table' : 'Loading…']].concat((j._tables || []).map(function (x: any) { return [x.name, own(x.name) + (x.type === 'view' ? ' (view)' : '')]; })).concat(j.table && !(j._tables || []).some(function (x: any) { return x.name === j.table; }) ? [[j.table, j.table]] : []), j.table) + '</select>'
        + (j.table ? '<label class="note">Display name</label><input class="btn" style="text-align:left;width:160px" data-js="' + i + '" data-k="label" value="' + esc(j.label || '') + '">' : '')
        + '<span style="flex:1"></span><button class="btn sm" data-jx="' + i + '" title="Remove this table and its fields">✕</button></div>';
      if (j.table) r += (j.on || []).map(function (p: any, k: any) {
        return '<div class="md-row" style="padding-left:28px"><span class="note" style="min-width:34px">' + (k ? 'and' : 'Key') + '</span>'
          + '<select class="sel" data-jk="' + i + '" data-p="' + k + '" data-side="fact">' + opt([['', 'Select a fact column']].concat(fact.map(function (c: any) { return [c.name, c.name]; })), p.fact) + '</select>'
          + '<span>=</span><select class="sel" data-jk="' + i + '" data-p="' + k + '" data-side="dim">' + opt([['', cols.length ? 'Select a ' + own(j.table) + ' column' : 'Loading…']].concat(cols.map(function (c: any) { return [c.name, c.name]; })).concat(p.dim && !cols.some(function (c: any) { return c.name === p.dim; }) ? [[p.dim, p.dim]] : []), p.dim) + '</select>'
          + (k ? '<button class="btn sm" data-jkx="' + i + '" data-p="' + k + '" title="Remove this key column">✕</button>' : (j.on.length < 3 ? '<button class="btn sm" data-jka="' + i + '" title="Add a key column (up to three)">＋ column</button>' : ''))
          + (j.checked && !k ? '<span class="md-badge" title="Verified at the source when the model was saved">Unique key ✓</span>' : '') + '</div>';
      }).join('');
      return r + '</div>';
    }).join('');
    var known = S.edit.dbt && window.DIXI_DBT ? window.DIXI_DBT.joins(S.edit.dbt, m) : '';
    return h + known + '<div class="md-row"><button class="btn sm" data-md="addjoin"' + ((m.joins || []).length >= 8 ? ' disabled title="Maximum 8 dimension tables"' : '') + '>＋ Add a dimension table</button></div></div>';
  }
  /** The editor for the SELECT, with Run. It outlives the redraws of this page. */
  function sqlBench() {
    var type = function () { var s = S.edit.model.source, c = ((S.list && S.list.sources) || []).filter(function (x: any) { return x.id === s.conn; })[0]; return c ? c.type : ''; };
    return window.DIXI_SQL.bench({ value: S.edit.model.source.sql, type: type, conn: function () { return S.edit ? S.edit.model.source.conn : ''; },
      change: function (v: any) { var s = S.edit.model.source, b = EL.querySelector('[data-md=discover]'); s.sql = v; if (b) b.disabled = !(s.conn && v.trim()); },
      // From a result to a chart in one click. A selected part becomes a new model, never the text of an existing one.
      use: function (sql: any, part: any) { return fromRun(sql, part, type()); } });
  }
  // ── further fact tables: models-facts.client.ts ──────────────────────────────────────────────────────────
  var FACTS = window.DIXI_MODELFACTS, FH = { esc: esc, opt: opt, post: post, nameOf: nameOf, aliasOf: aliasOf, schemas: function () { return S.schemas; }, tablesOf: tablesOf, draw: function () { draw(); }, fail: fail, payload: function () { S.err = ''; return Object.assign(packed(S.edit.model), { name: S.edit.model.name || undefined }); } };
  /** The button over a result: save what ran as a model and open it. The model on the page stays as it is until that succeeded: after a
   *  failure «Save» must store what the editor shows, not the part that ran. */
  function fromRun(sql: any, part: any, type: any) {
    if (part && !S.edit.isNew) return null;
    return { text: S.edit.isNew ? 'Create model and explore' : 'Save model and explore', title: S.edit.isNew ? 'Saves this SELECT as a model, open to you and admins until you share it, and opens it in Explore' : 'Saves the model and opens it in Explore',
      go: function () {
        var m = S.edit.model, t = window.DixiSqlText.tablesAt(sql, sql.length, type)[0], n = t && (t.parts ? t.parts[t.parts.length - 1] : t.alias);
        var copy = Object.assign({}, m, { source: Object.assign({}, m.source, { sql: sql }), name: m.name.trim() ? m.name : n ? nameOf(n) + ' (SQL)' : 'SQL model' });
        return post('_models/save', { model: packed(copy) }).then(function (j: any) { S.edit = null; S.list = null; BENCH = null; if (OPTS.open) OPTS.open(j.model.id); });
      } };
  }
  /** The model as it is sent: without what the editor keeps for itself. */
  function packed(m: any) {
    return Object.assign({}, m, { _factNotes: undefined, facts: FACTS.out(m), columns: m.columns.map(function (c: any) { return Object.assign({}, c, { _lock: undefined }); }),
      joins: (m.joins || []).filter(function (j: any) { return j.table; }).map(function (j: any) { return { alias: j.alias, label: j.label, schema: j.schema, table: j.table, on: j.on.filter(function (p: any) { return p.fact || p.dim; }) }; }) });
  }
  function saveModel(explore?: boolean) {
    S.busy = 'Saving…'; S.err = ''; draw();
    post('_models/save', { model: packed(S.edit.model) }).then(function (j: any) {
      var lostFields = j.model.removedFields || [];
      S.okMsg = part('Model ' + own('"' + j.model.name + '"') + ' saved (version ' + own(j.model.version) + ').') + (lostFields.length ? ' ' + part('Fields no longer available to builders: ' + own(lostFields.join(', ')) + '. Views that use them will show an error.') : '') + (j.model.warnings || []).map(function (x: any) { return ' ' + x; }).join('');
      S.edit = null; S.busy = ''; S.list = null;
      if (explore && OPTS.open && !lostFields.length && !(j.model.warnings || []).length) { S.okMsg = ''; return OPTS.open(j.model.id); }      // with something to read, the list opens instead
      return napList().then(draw);
    }).catch(fail);
  }
  function personRow(g: any, i: any, kind: string) {
    var groups = (S.list && S.list.groups) || [];
    return '<div class="md-row"><select class="sel" data-' + kind + 'k="' + i + '">' + opt([['all', 'All signed-in users'], ['nguoi', 'Person'], ['nhom', 'Group']], g.kieu) + '</select>'
      + (g.kieu === 'nguoi' ? '<input class="btn" style="min-width:240px;text-align:left" placeholder="name@company.com" data-' + kind + 'id="' + i + '" value="' + esc(g.id) + '">' : '')
      + (g.kieu === 'nhom' ? '<select class="sel" data-' + kind + 'id="' + i + '">' + opt([['', 'Select a group']].concat(groups.map(function (x: any) { return [x.id, own(x.name)]; })), g.id) + '</select>' : '')
      + (kind === 'r' ? '<input class="btn" style="min-width:260px;text-align:left" placeholder="Allowed values, separated by commas (* = all rows)" data-rv="' + i + '" value="' + esc((g.values || []).join(', ')) + '">' : '')
      + '<button class="btn sm" data-' + kind + 'x="' + i + '" title="Remove">✕</button></div>';
  }
  function drawEdit() {
    var E = S.edit, m = E.model, s = m.source, conns = (S.list && S.list.sources) || [];
    var h = '<div class="md-row" style="margin-bottom:10px"><button class="btn" data-md="back">← Models</button><h2 style="margin:0 8px;font-size:16px">' + (E.isNew ? 'New model' : esc(own(m.name))) + '</h2><span style="flex:1"></span>'
      + (S.busy ? '<span class="note">' + esc(S.busy) + '</span>' : '') + '<button class="btn' + (s.kind === 'sql' ? ' primary' : '') + '" data-md="save"' + (m.columns.length ? '' : ' disabled title="Load the columns before saving"') + '>Save model</button>'
      + (s.kind === 'sql' ? '' : '<button class="btn primary" data-md="saveopen"' + (m.columns.length ? '' : ' disabled title="Load the columns before saving"') + '>Save and explore</button>') + '</div>';
    if (S.err) h += '<div class="md-err">' + esc(S.err) + '</div>';
    h += '<div class="md-sec"><h3>1 · Source</h3><p class="note">Queries run under the connection account. The connection and its other tables are not visible to builders.</p><div class="md-g">'
      + '<label>Name</label><input class="btn" style="text-align:left" data-mf="name" value="' + esc(m.name) + '" placeholder="e.g. Sales by store">'
      + '<label>Description</label><input class="btn" style="text-align:left" data-mf="description" value="' + esc(m.description) + '" placeholder="Content, refresh frequency and contact person">'
      + '<label>Connection</label><select class="sel" data-ms="conn">' + opt([['', 'Select…']].concat(conns.map(function (c: any) { return [c.id, own(c.name) + ' · ' + (c.typeName || c.type)]; })), s.conn) + '</select>'
      + '<label>Defined by</label><span><select class="sel" data-ms="kind">' + opt([['table', 'Table or view'], ['sql', 'SELECT statement']], s.kind) + '</select></span>';
    if (s.kind === 'sql') h += '<div data-sqlat style="grid-column:1/-1;min-width:0"></div>';
    else h += '<label>Schema</label><select class="sel" data-ms="schema">' + opt([['', 'Select…']].concat(S.schemas.map(function (x: any) { return [x, x]; })), s.schema) + '</select>'
      + '<label>Table</label><select class="sel" data-ms="table">' + opt([['', 'Select…']].concat(S.tables.map(function (x: any) { return [x.name, own(x.name) + (x.type === 'view' ? ' (view)' : '')]; })), s.table) + '</select>';
    h += '<span></span><span><button class="btn" data-md="discover"' + (s.conn && (s.kind === 'sql' ? s.sql : s.table) ? '' : ' disabled') + '>' + (m.columns.length ? 'Reload columns' : 'Load columns') + '</button></span></div></div>';
    if (m.columns.length) h += drawJoins(m) + FACTS.draw(m, FH);
    if (m.columns.length) {
      var dims = m.columns.filter(function (c: any) { return c.role === 'dimension'; });
      h += '<div class="md-sec"><h3>4 · Fields</h3><p class="note">Labels are shown to users and used in formulas. Hidden columns cannot be viewed, filtered, grouped or downloaded. Columns that appear to contain personal data are hidden by default.</p>'
        + '<table class="md-t"><thead><tr><th>Column</th><th>Label</th><th>Type</th><th>Role</th><th>Aggregation</th><th>Format</th><th>Drill down to</th><th title="Hidden">Hide</th></tr></thead><tbody>'
        + m.columns.map(function (c: any, i: any) {
          var types = c.srcType === 'string' || c.type === 'date' && c.srcType === 'string' ? [['string', 'Text'], ['date', 'Date (text)']] : [[c.type, { number: 'Number', date: 'Date', string: 'Text', boolean: 'Yes / no' }[c.type as 'number'] || c.type]];
          var tj = c.t && (m.joins || []).concat(m.facts || []).filter(function (j: any) { return j.alias === c.t; })[0];
          return '<tr class="' + (c.hidden ? 'md-hid' : '') + '"><td>' + (c.t ? '<span class="md-badge" style="margin:0 6px 0 0">' + esc(own(tj ? tj.label : c.t)) + '</span><code>' + esc(c.src) + '</code>' : '<code>' + esc(c.name) + '</code>') + (c.description ? '<div class="note">' + esc(own(c.description)) + '</div>' : '') + '</td><td><input class="btn" style="text-align:left" data-mc="' + i + '" data-k="label" value="' + esc(c.label) + '"></td>'
            + '<td><select class="sel" data-mc="' + i + '" data-k="type">' + opt(types, c.type) + '</select>' + (c.type === 'date' && c.time ? '<label class="note" style="display:block;white-space:nowrap" title="Select when the source stores these times in UTC. Days, weeks and hours are then read on the clock of this installation."><input type="checkbox" class="md-chk" data-mc="' + i + '" data-k="utc"' + (c.utc ? ' checked' : '') + '> Times are in UTC</label>' : '') + '</td>'
            + '<td><select class="sel" data-mc="' + i + '" data-k="role">' + opt(ROLE, c.role) + '</select></td>'
            + '<td>' + (c.role === 'measure' ? '<select class="sel" data-mc="' + i + '" data-k="agg">' + opt(c.type === 'number' ? AGG.some(function (a) { return a[0] === c.agg; }) ? AGG : AGG.concat([[c.agg, String(c.agg).toUpperCase()]]) : AGG.slice(4, 6), c.agg) + '</select>' : '') + '</td>'
            + '<td>' + (c.role === 'measure' ? '<select class="sel" data-mc="' + i + '" data-k="format">' + opt(FMT, c.format) + '</select>' : c.type === 'string' && !c.hidden ? '<button class="btn sm" data-mv="' + i + '" title="Order and colors of the values">Order and colors…</button> <span class="note">' + esc(window.DIXI_VALUES.summary(c)) + '</span>' : '') + '</td>'
            + '<td>' + (c.role === 'dimension' ? '<select class="sel" data-mc="' + i + '" data-k="drill">' + opt([['', '—']].concat(dims.filter(function (d: any) { return d.name !== c.name && (d.fact ? d.t : '') === (c.fact ? c.t : ''); }).map(function (d: any) { return [d.name, own(d.label)]; })), c.drill) + '</select>' : '') + '</td>'
            + '<td><input type="checkbox" class="md-chk" data-mc="' + i + '" data-k="hidden"' + (c.hidden ? ' checked' : '') + (c._lock ? ' disabled title="Matched to a field of the model, which stands for it"' : '') + '></td></tr>';
        }).join('') + '</tbody></table></div>';
      h += '<div class="md-sec"><h3>5 · Calculated fields</h3><p class="note">Shared definitions. With a total, e.g. SUM([Gross profit]) / SUM([Net sales]), a field is a measure. Without one, e.g. IF [Net sales] >= 500 THEN "Large" ELSE "Small" END, it is calculated for each row and used to group and filter. Fields proposed by builders in Explore become available to all users after approval.</p>'
        + (m.calcs.length ? '<table class="md-t"><thead><tr><th>Name</th><th>Formula</th><th>Format</th><th>Status</th><th></th></tr></thead><tbody>' + m.calcs.map(function (c: any, i: any) {
          return '<tr><td><input class="btn" style="text-align:left" data-cc="' + i + '" data-k="name" value="' + esc(c.name) + '"></td><td><input class="btn" style="text-align:left;font-family:ui-monospace,Consolas,monospace;min-width:320px" data-cc="' + i + '" data-k="expr" value="' + esc(c.expr) + '"></td>'
            + '<td><select class="sel" data-cc="' + i + '" data-k="format">' + opt(FMT, c.format) + '</select></td><td>' + (c.status === 'proposed' ? '<span class="md-badge w">Proposed by ' + esc(own(c.by)) + '</span> <button class="btn sm" data-ca="' + i + '">Approve</button>' : '<span class="md-badge">Approved</span>') + '</td>'
            + '<td><button class="btn sm" data-cx="' + i + '" title="Remove">✕</button></td></tr>'; }).join('') + '</tbody></table>' : '')
        + '<div class="md-row"><button class="btn sm" data-md="addcalc">＋ Add a calculated field</button></div></div>';
      var dates = m.columns.filter(function (c: any) { return c.type === 'date' && !c.fact; });
      h += '<div class="md-sec"><h3>6 · Restrictions</h3><div class="md-g"><label>Required date filter</label><span><select class="sel" data-mf="dateFilter">' + opt([['', 'None']].concat(dates.map(function (c: any) { return [c.name, own(c.label)]; })), m.dateFilter) + '</select> <span class="note">For large tables. Every query must filter on this date, usually the partition column.</span></span>'
        + '<label>Row-level detail</label><label style="color:var(--text)"><input type="checkbox" class="md-chk" data-mf="allowExport"' + (m.allowExport !== false ? ' checked' : '') + '> Allow builders to view and download the underlying rows</label>'
        + '<label>Worth a look</label><label style="color:var(--text)"><input type="checkbox" class="md-chk" data-mf="spots"' + (m.spots !== false ? ' checked' : '') + '> Point out unusual values when the model is opened (up to 5 queries every 4 hours)</label>'
        + (S.list && S.list.guestOn ? '<label>Live demo</label><label style="color:var(--text)"><input type="checkbox" class="md-chk" data-mf="guest"' + (m.guest ? ' checked' : '') + '> Allow visitors who are not signed in to explore this model (read-only). Its figures become public.</label>' : '')
        + '</div></div>';
      h += '<div class="md-sec"><h3>7 · Build access</h3><p class="note">Builders can explore the model, use it in views and dashboards, and query it through AI, within their permitted rows. The model owner and admins always have access.</p>'
        + m.build.map(function (g: any, i: any) { return personRow(g, i, 'b'); }).join('') + '<div class="md-row"><button class="btn sm" data-md="addb">＋ Add</button></div></div>';
      h += '<div class="md-sec"><h3>8 · Row-level security</h3><p class="note">Select the column that determines row access, such as Region. When a column is selected, builders without a rule see no rows. The model owner and admins see all rows.</p>'
        + '<div class="md-g"><label>Column</label><select class="sel" data-rlscol="1">' + opt([['', 'Off: all builders see all rows']].concat(m.columns.filter(function (c: any) { return !c.fact; }).map(function (c: any) { return [c.name, own(c.label) + (c.hidden ? ' (hidden)' : '')]; })), m.rls.column) + '</select></div>'
        + (m.rls.column ? m.rls.rules.map(function (g: any, i: any) { return personRow(g, i, 'r'); }).join('') + '<div class="md-row"><button class="btn sm" data-md="addr">＋ Add a rule</button></div>'
          + ((S.list && S.list.scopeDims || []).length || m.rls.shared ? '<div class="md-g"><label>Shared table</label><span><select class="sel" data-rlsshared="1">' + opt([['', 'Not used (rules above only)']].concat((S.list.scopeDims || []).concat(m.rls.shared && (S.list.scopeDims || []).indexOf(m.rls.shared) < 0 ? [m.rls.shared] : []).map(function (d: any) { return [d, 'Row-level security: ' + own(d)]; })), m.rls.shared || '') + '</select> <span class="note">Users also see the values assigned to them in Access → Row-level security.</span></span></div>' : '') : '') + '</div>';
    }
    var held = BENCH && BENCH.hold(), slot; EL.innerHTML = h;
    if ((slot = EL.querySelector('[data-sqlat]'))) (BENCH = BENCH || sqlBench()).mount(slot, held);
  }

  /** Own order and colors of the values of a field (models-values.client.ts); kept with the model when it is saved. */
  function valuesOf(c: any) {
    var m = S.edit.model, was = (S.edit.saved || []).indexOf(c.name) >= 0;
    window.DIXI_VALUES.open({ column: c, modelId: m.id, changed: !was, dateFilter: S.edit.dateFilter, modal: OPTS.modal, post: post, done: function (order: any, colors: any) { c.order = order; c.colors = colors; draw(); } });
  }

  function wire(el: any) {
    el.addEventListener('click', function (e: any) {
      var b = e.target.closest('[data-md]'), x;
      if (b) {
        var k = b.getAttribute('data-md'), id = b.getAttribute('data-id');
        if (k === 'new' || k === 'newsql') return blankModel(k === 'newsql');
        if (k === 'edit') return editModel(id);
        if (k === 'open') return OPTS.open && OPTS.open(id);
        if (k === 'back') { S.edit = null; S.err = ''; return draw(); }
        if (k === 'discover') return discover();
        if (k === 'save') return saveModel();
        if (k === 'saveopen') return saveModel(true);
        if (k === 'del') { if (!confirm('Delete this model? Users lose access immediately. The model can be restored within 30 days.')) return; return post('_models/delete', { id: id }).then(function () { S.list = null; return napList(); }).then(draw).catch(fail); }
        if (k === 'restore') return post('_models/restore', { id: id }).then(function () { S.list = null; return napList(); }).then(draw).catch(fail);
        if (k === 'addcalc') { S.edit.model.calcs.push({ name: '', expr: '', format: '', status: 'approved' }); return draw(); }
        if (k === 'addb') { S.edit.model.build.push({ kieu: 'nguoi', id: '' }); return draw(); }
        if (k === 'addr') { S.edit.model.rls.rules.push({ kieu: 'nguoi', id: '', values: [] }); return draw(); }
        if (k === 'dbtjoin') { var dj = S.edit.dbt.joins[+id]; S.edit.model.joins = (S.edit.model.joins || []).concat([{ schema: dj.schema, table: dj.table, label: '', _on: [{ fact: dj.fact, dim: dj.dim }], on: [] }]); napJTables(S.edit.model.joins.length - 1); return napJCols(S.edit.model.joins.length - 1, true); }
        if (k === 'addjoin') { var mm = S.edit.model; mm.joins = mm.joins || []; mm.joins.push({ schema: mm.source.kind === 'table' ? mm.source.schema : '', table: '', label: '', on: [] }); if (S.schemas.length) napJTables(mm.joins.length - 1); else napSchemas(); return draw(); }
      }
      if ((x = e.target.getAttribute('data-mv')) !== null) return valuesOf(S.edit.model.columns[+x]);
      if (S.edit && FACTS.click(e, S.edit.model, FH)) return;
      if ((x = e.target.getAttribute('data-ca')) !== null) { S.edit.model.calcs[+x].status = 'approved'; return draw(); }
      if ((x = e.target.getAttribute('data-cx')) !== null) { S.edit.model.calcs.splice(+x, 1); return draw(); }
      if ((x = e.target.getAttribute('data-bx')) !== null) { S.edit.model.build.splice(+x, 1); return draw(); }
      if ((x = e.target.getAttribute('data-rx')) !== null) { S.edit.model.rls.rules.splice(+x, 1); return draw(); }
      if ((x = e.target.getAttribute('data-jx')) !== null) {
        var M = S.edit.model, J = M.joins[+x];
        M.columns = M.columns.filter(function (c: any) { return !J.alias || c.t !== J.alias; }); M.joins.splice(+x, 1); return draw(); }
      if ((x = e.target.getAttribute('data-jka')) !== null) { S.edit.model.joins[+x].on.push({ fact: '', dim: '' }); return draw(); }
      if ((x = e.target.getAttribute('data-jkx')) !== null) { S.edit.model.joins[+x].on.splice(+e.target.getAttribute('data-p'), 1); return draw(); }
    });
    el.addEventListener('change', function (e: any) {
      var t = e.target, m = S.edit && S.edit.model, x;
      if (!m || FACTS.change(t, m, FH)) return;
      if ((x = t.getAttribute('data-mf'))) { m[x] = t.type === 'checkbox' ? t.checked : t.value; return; }
      if ((x = t.getAttribute('data-ms'))) {
        m.source[x] = t.value;
        if (x === 'conn') { m.source.schema = ''; m.source.table = ''; S.schemas = []; S.tables = []; if (m.source.kind !== 'sql') napSchemas(); }
        if (x === 'kind') { if (t.value !== 'sql' && !S.schemas.length) napSchemas(); }
        if (x === 'schema') { m.source.table = ''; S.tables = []; napTables(); }
        return draw();
      }
      if ((x = t.getAttribute('data-mc')) !== null) {
        var c = m.columns[+x], k = t.getAttribute('data-k');
        c[k] = t.type === 'checkbox' ? t.checked : t.value;
        if (k === 'role') { if (c.role === 'measure') c.agg = c.agg || (c.type === 'number' ? 'sum' : 'countd'); else { delete c.agg; delete c.format; } }
        if (k === 'drill' && !t.value) delete c.drill;
        if (k === 'role' || k === 'type' || k === 'hidden') draw();
        return;
      }
      if ((x = t.getAttribute('data-cc')) !== null) { m.calcs[+x][t.getAttribute('data-k')] = t.value; if (t.getAttribute('data-k') === 'expr') delete m.calcs[+x].def; return; }     // a formula written by hand is no longer a group
      if (t.hasAttribute('data-rlscol')) { m.rls.column = t.value; return draw(); }
      if (t.hasAttribute('data-rlsshared')) { m.rls.shared = t.value; return draw(); }
      if ((x = t.getAttribute('data-js')) !== null) {
        var j = m.joins[+x], jk = t.getAttribute('data-k');
        if (jk === 'label') { j.label = t.value; m.columns.forEach(function (c: any) { if (c.t === j.alias) c.label = (j.label + ' · ' + nameOf(c.src)).slice(0, 80); }); return draw(); }
        j[jk] = t.value; delete j.checked;
        if (jk === 'schema') { j.table = ''; j._cols = null; m.columns = m.columns.filter(function (c: any) { return !j.alias || c.t !== j.alias; }); napJTables(+x); }
        if (jk === 'table') { j._cols = null; if (t.value) napJCols(+x, true); else m.columns = m.columns.filter(function (c: any) { return !j.alias || c.t !== j.alias; }); }
        return draw();
      }
      if ((x = t.getAttribute('data-jk')) !== null) {
        var jj = m.joins[+x]; jj.on[+t.getAttribute('data-p')][t.getAttribute('data-side')] = t.value; delete jj.checked;
        var ks = jj.on.map(function (p: any) { return p.dim; });
        if (t.getAttribute('data-side') === 'dim') m.columns.forEach(function (c: any) { if (c.t === jj.alias && ks.indexOf(c.src) >= 0) c.hidden = true; });
        return draw();
      }
      var pairs = [['data-bk', 'build', 'kieu'], ['data-bid', 'build', 'id'], ['data-rk', 'rules', 'kieu'], ['data-rid', 'rules', 'id']];
      for (var i = 0; i < pairs.length; i++) if ((x = t.getAttribute(pairs[i][0])) !== null) {
        var list = pairs[i][1] === 'build' ? m.build : m.rls.rules;
        list[+x][pairs[i][2]] = t.value; if (pairs[i][2] === 'kieu') { list[+x].id = ''; draw(); }
        return;
      }
      if ((x = t.getAttribute('data-rv')) !== null) { m.rls.rules[+x].values = t.value.split(',').map(function (v: any) { return v.trim(); }).filter(Boolean); }
    });
    el.addEventListener('input', function (e: any) {
      var t = e.target, m = S.edit && S.edit.model;
      if (m && t.getAttribute('data-mf') === 'name') m.name = t.value;
    });
  }
  window.DIXI_MODELS = { render: render, refresh: function () { S.list = null; } };
})();
