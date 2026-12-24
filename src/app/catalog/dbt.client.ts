// dbt.client.ts — what comes from dbt, on the Catalog page and in the form of an Explore model (server side: dbt.js).
//   the import     select the files → see what is new, changed and gone → choose where Dixi and dbt differ → import
//   the notes      descriptions, column types and keys next to the tables that reports and models read
// The catalog page (catalog.client.ts) owns the dialog and the requests, and passes them in as `kit`. The files are read here, in
// the browser (query/dbt.js), and only the parts Dixi uses are sent: the SQL of the models stays on this computer.
(function () {
  'use strict';
  var K: any = null, S: any = null, others = 0;
  function esc(v: any) { return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c as '&']; }); }
  function el(id: string) { return document.getElementById(id); }
  function num(n: any) { return Number(n).toLocaleString('en-US'); }
  function many(n: any, w: string, ws?: any) { return num(n) + ' ' + (n === 1 ? w : ws || w + 's'); }
  function raw(t: any) { return '<span translate="no">' + esc(t) + '</span>'; }
  function css() {
    if (el('dbCss')) return;
    var s = document.createElement('style'); s.id = 'dbCss';
    s.textContent = '.db-sum{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:8px;margin:14px 0 0}.db-sum div{border:1px solid var(--line);border-radius:10px;padding:9px 12px}.db-sum b{display:block;font-size:18px}.db-sum span{color:var(--muted);font-size:13px}'
      + '.db-note{background:var(--warn-soft);color:var(--text);border-radius:8px;padding:8px 11px;margin:8px 0 0;font-size:13px}.db-l{margin:8px 0 0}.db-l summary{cursor:pointer;font-weight:600;font-size:13px}.db-l ul{margin:6px 0 0;padding-left:18px;max-height:220px;overflow:auto}.db-l li{margin:0 0 3px;overflow-wrap:anywhere}'
      + '.db-m{border:1px solid var(--line);border-radius:10px;padding:10px 12px;margin:0 0 8px}.db-m p{margin:4px 0 0}.db-two{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:8px}.db-two label,.db-two>div{display:block;border:1px solid var(--line);border-radius:8px;padding:8px 10px;overflow-wrap:anywhere;font-size:13px}.db-two label{cursor:pointer}.db-two code{display:block;margin-top:4px;white-space:pre-wrap;overflow-wrap:anywhere}'
      + '.db-t{color:var(--muted);font-size:13px;margin:4px 0 0;overflow-wrap:anywhere}@media(max-width:620px){.db-two{grid-template-columns:1fr}}';
    document.head.appendChild(s);
  }

  // ── step 1: the files ──
  function open(kit: any) {
    K = kit; css();
    return K.get('_dbt/state').then(function (st: any) {
      S = { files: null, answer: null, choices: {} };
      var last = st.projects[0], dept = last ? last.dept : '';
      var dl = K.dialog('<h3>Import from dbt</h3><p class="note" style="margin:0">Dixi takes the descriptions of tables and columns, the tests that tell a key, and the metrics. It does not run dbt and does not connect to it. Nothing is stored until you have seen the changes and click <b>Import</b>.</p>'
        + st.projects.map(function (p: any) { return '<p class="note" style="margin:8px 0 0">' + raw(p.name) + ': last import ' + K.day(p.at) + ' by ' + esc(String(p.by).split('@')[0]) + ', ' + many(p.tables, 'table') + ', ' + many(p.metrics, 'metric') + '.</p>'; }).join('')
        + '<div class="ct-f"><label class="w">manifest.json<input class="ct-in" type="file" id="dbM" accept=".json,application/json"><small>In the folder "target" of your dbt project, written by dbt build, dbt compile or dbt parse. Use the production target, so that the table names are the ones reports use.</small></label>'
        + '<label>catalog.json (optional)<input class="ct-in" type="file" id="dbC" accept=".json,application/json"><small>Adds column types. Written by dbt docs generate.</small></label><label>semantic_manifest.json (optional)<input class="ct-in" type="file" id="dbS" accept=".json,application/json"><small>Only needed when manifest.json has no metrics.</small></label>'
        + '<label class="w">Metrics belong to<select class="ct-in" id="dbD"><option value="">Company (shared by all departments)</option>' + st.departments.map(function (d: any) { return '<option value="' + esc(d.id) + '"' + (d.id === dept ? ' selected' : '') + '>' + esc(d.name) + '</option>'; }).join('') + '</select></label></div>'
        + '<div class="ct-err" id="ctErr" role="alert"></div><div class="ct-act"><span class="note" id="dbBusy" role="status"></span><button type="button" class="btn" data-close>Cancel</button><button type="button" class="btn primary" data-dbt="look">Check the files</button></div>');
      dl.dataset.form = '1';
      el('dbM')!.focus();
    }).catch(function (e: any) { K.toast(e.message, true); });
  }
  function error(m: any) { var x = el('ctErr'); if (x) { x.textContent = m; if (m) x.scrollIntoView({ block: 'nearest' }); } }
  function busy(t: string) { var x = el('dbBusy'), b = document.querySelector('#ctDlg .btn.primary'); if (x) x.textContent = t; if (b) b.disabled = !!t; }
  function reader() {
    if (window.DixiDbt) return Promise.resolve(window.DixiDbt);
    return new Promise(function (yes, no) { var s = document.createElement('script'); s.src = '_dbt/read.js'; s.onload = function () { yes(window.DixiDbt); }; s.onerror = function () { no(new Error('The page could not load the reader. Reload the page.')); }; document.head.appendChild(s); });
  }
  function file(id: string, what: string) {
    var f = el(id)!.files[0]; if (!f) return Promise.resolve(null);
    if (f.size > 400 * 1048576) return Promise.reject(new Error(what + ' is larger than 400 MB.'));
    return f.text().then(function (t: any) { try { return JSON.parse(t.replace(/^\uFEFF/, '')); } catch (e) { throw new Error('The file selected for ' + what + ' is not valid JSON.'); } });
  }
  function look() {
    if (!el('dbM')!.files[0]) return error('Select manifest.json.');
    error(''); busy('Reading the files…'); var dept = el('dbD')!.value;
    Promise.all([reader(), file('dbM', 'manifest.json'), file('dbS', 'semantic_manifest.json'), file('dbC', 'catalog.json')]).then(function (r) {
      S.dept = dept; S.files = r[0].pick({ manifest: r[1], semantic: r[2] || undefined, catalog: r[3] || undefined }); S.choices = {};
      if (!S.files.manifest || !S.files.manifest.nodes) throw new Error('This is not the manifest.json of a dbt project. Select the file manifest.json in the folder "target".');
      if (r[3] && !(S.files.catalog && Object.keys(S.files.catalog.nodes).length + Object.keys(S.files.catalog.sources).length)) throw new Error('The file selected for catalog.json has no tables.');
      return K.get('_dbt/look', { files: S.files, dept: dept });
    }).then(function (a: any) { S.answer = a; preview(a); }).catch(function (e: any) { busy(''); error(e.message); });
  }

  // ── step 2: what would change ──
  var GROUPS = [['choose', 'Dixi and dbt differ', 'Choose one for each. A definition you do not choose is not lost: Dixi keeps earlier versions.'],
    ['new', 'New metrics', 'They become drafts. A person certifies them.'], ['update', 'Changed in dbt', 'A draft is replaced. A certified metric gets a new version as a draft and stays in use until that one is certified.'],
    ['own', 'Definition of Dixi kept', ''], ['linked', 'Already in the catalog', 'The same calculation exists. That metric is used.'], ['left', 'Not in Dixi any more', 'Imported earlier and discarded here. Select one to bring it back.'], ['skipped', 'Left out', ''],
    ['refused', 'Not imported', 'A formula in Dixi would not give the same number, or a rule of the catalog is against it.'], ['same', 'Unchanged', '']];
  function list(title: string, x: any, fn: any) {
    if (!x.count) return '';
    return '<details class="db-l"><summary>' + title + ': ' + num(x.count) + '</summary><ul>' + x.first.map(function (t: any) { return '<li>' + fn(t) + '</li>'; }).join('') + (x.count > x.first.length ? '<li class="note">and ' + num(x.count - x.first.length) + ' more</li>' : '') + '</ul></details>';
  }
  function def(d: any) { return '<code translate="no">' + esc(d.expr) + '</code>' + (d.table ? ' <span class="note">Table: ' + raw(d.table) + '</span>' : '') + (d.scope && d.scope.length ? '<br><span class="note">Scope: ' + raw(d.scope.join(' and ')) + '</span>' : ''); }
  function card(m: any, done: boolean) {
    var h = '<div class="db-m"><b>' + esc(m.label) + '</b> ' + (done && m.ref === m.name ? '' : raw(m.name)) + (m.ref && !done ? m.ref === m.name ? '' : ' <span class="note">→ ' + raw(m.ref) + '</span>' : m.ref ? ' <button type="button" class="ct-lnk" data-ref="' + esc(m.ref) + '" translate="no">' + esc(m.ref) + '</button>' : '');
    if (m.text) h += '<p class="note">' + esc(m.text) + '</p>';
    var both = m.now && m.dbt, nm = 'db_' + m.name;
    if (both && m.ask && !m.words && !done) h += '<div class="db-two" role="radiogroup" aria-label="' + esc(m.label) + '"><label><input type="radio" name="' + esc(nm) + '" data-dbm="' + esc(m.name) + '" value="keep"' + (m.take ? '' : ' checked') + '> Keep Dixi' + def(m.now) + '</label><label><input type="radio" name="' + esc(nm) + '" data-dbm="' + esc(m.name) + '" value="dbt"' + (m.take ? ' checked' : '') + '> Take dbt, as a draft' + def(m.dbt) + '</label></div>';
    else if (m.words && m.ask && !done) h += (both ? '<div class="db-two"><div>In Dixi' + def(m.now) + '</div><div>In dbt' + def(m.dbt) + '</div></div>' : '')
      + '<div class="db-two" role="radiogroup" aria-label="' + esc(m.label) + '">' + [['keep', 'Keep Dixi', m.words.now], ['dbt', 'Take dbt', m.words.dbt]].map(function (x) { return '<label><input type="radio" name="' + esc(nm) + '" data-dbm="' + esc(m.name) + '" value="' + x[0] + '"' + (m.take === (x[0] === 'dbt') ? ' checked' : '') + '> ' + x[1] + '<br><b>' + esc(x[2].name) + '</b><br>' + esc(x[2].desc) + '</label>'; }).join('') + '</div>';
    else if (both && !done) h += '<div class="db-two"><div>In Dixi' + def(m.now) + '</div><div>In dbt' + def(m.dbt) + '</div></div>';
    else if (done && both && m.state === 'choose') h += '<p>Not chosen, so Dixi keeps its own: ' + def(m.now) + '</p>';
    else if (m.dbt && m.state !== 'same') h += '<p>' + def(m.dbt) + '</p>';
    if (!both && m.ask && !m.words && !done) h += '<p><label><input type="checkbox" data-dbm="' + esc(m.name) + '"' + (m.take ? ' checked' : '') + '> Import this metric</label></p>';
    if (m.state === 'new' && m.dbt) h += '<p class="note">' + (m.dixi ? 'Calculated by Dixi, on the Explore model of this table.' : !m.dbt.table ? 'Follows the metrics it is built on.' : m.plain ? 'Compared with reports. Dixi can also calculate it when an Explore model on this table has this column: create the model, then import again.' : 'Compared with reports. Dixi does not calculate SQL expressions.') + '</p>';
    return h + '</div>';
  }
  function body(a: any, done: boolean) {
    var T = a.tables, h = '<p class="note" style="margin:0">' + raw(a.project) + (a.dbt ? ' · dbt ' + raw(a.dbt) : '') + (a.made ? ' · ' + (done ? '' : 'file written ') + raw(a.made.slice(0, 16).replace('T', ' ')) : '') + (a.last ? ' · compared with the import of ' + K.day(a.last.at) : ' · first import') + '</p>';
    h += a.notices.map(function (n: any) { return '<div class="db-note">' + esc(n) + '</div>'; }).join('');
    h += '<div class="db-sum"><div><b>' + num(T.count) + '</b><span>tables, ' + num(T.described) + ' with a description</span></div><div><b>' + num(T.inUse) + '</b><span>of them used by reports or models here</span></div><div><b>' + num(a.metrics.length) + '</b><span>metrics</span></div></div>';
    h += '<h4>Tables</h4><p class="db-t">Schemas: ' + T.schemas.map(function (s: any) { return raw(s.name) + ' (' + num(s.n) + ')'; }).join(', ') + (T.more ? ' and ' + num(T.more) + ' more' : '') + '</p>'
      + list('New', T.added, function (t: any) { return raw(t.name); }) + list('Changed', T.changed, function (t: any) { return raw(t.name) + ' <span class="note">' + esc(t.what.join('; ')) + '</span>'; }) + list('No longer in dbt (marked, not deleted)', T.gone, function (t: any) { return raw(t.name); })
      + (T.added.count + T.changed.count + T.gone.count ? '' : '<p class="note">No changes.</p>');
    if (a.metrics.length || a.metricsGone.length) {
      h += '<h4>Metrics</h4>' + GROUPS.map(function (g) {
        var ms = a.metrics.filter(function (m: any) { return m.state === g[0]; }); if (!ms.length) return '';
        return '<details class="db-l"' + (g[0] === 'choose' || (g[0] !== 'same' && ms.length <= 8) ? ' open' : '') + '><summary>' + g[1] + ': ' + num(ms.length) + '</summary>' + (g[2] && !(done && g[0] === 'choose') ? '<p class="note" style="margin:4px 0 8px">' + g[2] + '</p>' : '') + ms.map(function (m: any) { return card(m, done); }).join('') + '</details>';
      }).join('') + (a.metricsGone.length ? '<details class="db-l" open><summary>No longer in dbt: ' + num(a.metricsGone.length) + '</summary><p class="note" style="margin:4px 0 0">They stay in the catalog with a mark: ' + a.metricsGone.map(raw).join(', ') + '</p></details>' : '');
    }
    return h;
  }
  function preview(a: any) {
    var dl = K.dialog('<h3>Check before you import</h3>' + body(a, false)
      + '<p class="note" style="margin-top:14px">Everybody who can edit a report can read these descriptions, and the AI of authors receives them. A metric built on one you leave out is left out as well.</p><div class="ct-err" id="ctErr" role="alert"></div><div class="ct-act"><span class="note" id="dbBusy" role="status"></span><button type="button" class="btn" data-dbt="open">Back</button><button type="button" class="btn primary" data-dbt="import">Import</button></div>');
    dl.dataset.form = '1';
    dl.onchange = function (e: any) { var n = e.target.dataset.dbm; if (n) S.choices['m:' + n] = e.target.type === 'checkbox' ? (e.target.checked ? 'dbt' : 'keep') : e.target.value; };
  }
  function send() {
    var c = Object.create(null); Object.keys(S.choices).forEach(function (k) { c[k.slice(2)] = S.choices[k]; });
    error(''); busy('Importing…');
    K.get('_dbt/import', { files: S.files, dept: S.dept, seen: S.answer.seen, choices: c }).then(function (a: any) {
      S = null;
      return K.reload().then(function () { K.toast('Imported from dbt.'); K.dialog('<h3>Imported</h3>' + body(a, true) + '<div class="ct-act"><button type="button" class="btn primary" data-close>Close</button></div>'); });
    }).catch(function (e: any) { busy(''); error(e.message); });
  }
  function click(t: any, kit: any) { if (t.dbt === 'open') open(kit); else if (t.dbt === 'look') look(); else if (t.dbt === 'import') send(); }

  // ── the notes on Catalog → Tables ──
  function col(t: any, c: any) { return t.dbt ? t.dbt.cols.filter(function (x: any) { return x.name.toLowerCase() === String(c).toLowerCase(); })[0] : null; }
  function note(t: any, kit: any) {
    var d = t.dbt; if (!d) return '';
    return '<p>' + (d.desc ? esc(d.desc) + ' ' : '') + '<span class="note">From dbt, ' + kit.day(d.at) + (d.gone ? ' · no longer in dbt' : '') + (d.keys.length ? ' · unique: ' + raw(d.keys.map(function (k: any) { return k.join(' + '); }).join(', ')) : '') + '</span></p>'
      + (d.joins.length ? '<p class="note">' + d.joins.map(function (j: any) { return raw(j.col + ' → ' + j.to + '.' + j.toCol); }).join('<br>') + '</p>' : '');
  }
  function tip(t: any, c: any) { var x = col(t, c); return x ? ' title="' + esc((x.type ? x.type + '. ' : '') + x.desc) + '"' : ''; }
  function column(t: any, c: any) { var x = col(t, c); return x ? '<p>' + (x.desc ? esc(x.desc) + ' ' : '') + '<span class="note">' + raw(x.type) + (x.gone ? ' · no longer in dbt' : '') + '</span></p>' : ''; }
  /** Tables described in dbt that no report or model reads. Only for people who may use connections; for others the answer is empty. */
  function rest(kit: any, q: any) {
    var box = el('ctDbt'), mine = ++others; if (!box) return;
    setTimeout(function () {
      if (mine !== others) return;
      kit.get('_dbt/tables?q=' + encodeURIComponent(q || '')).then(function (r: any) {
        if (mine !== others || !el('ctDbt')) return;
        if (!r.count && !q) { box!.innerHTML = ''; return; }
        if (!el('dbRest')) box!.innerHTML = '<h3 class="ct-g">Described in dbt, not used here yet</h3>' + (el('ctTq') ? '' : '<div class="ct-bar"><input class="ct-in" id="ctTq" type="search" style="width:320px" placeholder="Search tables and columns" aria-label="Search tables and columns"></div>') + '<div id="dbRest"></div>';
        el('dbRest')!.innerHTML = r.tables.map(function (t: any) { return '<div class="ct-c"><b translate="no">' + esc(t.name) + '</b>' + (t.cols ? ' <span class="note">' + many(t.cols, 'column') + '</span>' : '') + (t.desc ? '<p>' + esc(t.desc) + '</p>' : '') + '</div>'; }).join('')
          + (r.count > r.tables.length ? '<p class="note">' + num(r.tables.length) + ' of ' + num(r.count) + ' tables are shown. Search to find the others.</p>' : !r.count ? '<p class="note">No results.</p>' : '');
      }).catch(function () { box!.innerHTML = ''; });
    }, q ? 250 : 0);
  }
  /** A metric that came from dbt, in its dialog. */
  function origin(m: any, kit: any) {
    var d = m.dbt;
    return raw(d.name) + ' <span class="note">' + esc(d.project) + ', ' + kit.day(d.at) + '</span>' + (d.changed ? '<br><span class="note">The definition was changed in Dixi.</span>' : '') + (d.gone ? '<br><span class="badge b-warn">No longer in dbt</span> <span class="note">since the import of ' + kit.day(d.gone) + '</span>' : '')
      + (d.stale ? '<br><span class="badge b-warn">Not updated</span> <span class="note">' + esc(d.stale) + '</span>' : '');
  }
  /** Models → Dimension tables: the joins dbt tests with «relationships», one button each (models.client.ts adds the table). */
  function joins(d: any, model: any) {
    var xs = d.joins.map(function (j: any, i: any) { return [j, i]; }).filter(function (x: any) { return !(model.joins || []).some(function (y: any) { return y.table === x[0].table && y.schema === x[0].schema; }); });
    if (!xs.length || (model.joins || []).length >= 8) return '';
    return '<p class="note">Suggested by dbt:</p>' + xs.map(function (x: any) { var j = x[0]; return '<div class="md-row"><button class="btn sm" data-md="dbtjoin" data-id="' + x[1] + '">＋ ' + raw(j.table) + '</button> <span class="note">' + raw(j.fact + ' = ' + j.dim) + (j.about ? ' · ' + esc(j.about) : '') + '</span></div>'; }).join('');
  }
  window.DIXI_DBT = { click: click, note: note, tip: tip, column: column, others: rest, origin: origin, joins: joins };
})();
