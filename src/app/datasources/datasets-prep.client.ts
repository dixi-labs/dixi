// Cleaning steps on the Data entry page: the editor (a dialog, opened from Settings), what the steps did to an upload, and the
// steps of an earlier version. A script of the page, served by datasets.js before datasets-entry.client.ts. Every row shown here comes
// from the server, which runs the same steps on the real upload: nothing is cleaned in the browser.
//   DixiPrep.open({ code, steps, columns, hasFile, done(steps, columns or null) })
//   DixiPrep.did(prep) → HTML for an upload     DixiPrep.version(code, v)     DixiPrep.TITLES = names of the steps, set by the page
(function () {
  if (window.DixiPrep) return;
  var esc = function (s: any) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c as '&']; }); };
  var num = function (n: any) { return Number(n || 0).toLocaleString('en-US'); };
  var same = function (a: any, b: any) { return String(a).trim().replace(/\s+/g, ' ').toUpperCase() === String(b).trim().replace(/\s+/g, ' ').toUpperCase(); };
  var holds = function (L: any, x: any) { return (L || []).some(function (y: any) { return same(x, y); }); };
  var plural = function (n: any, one: string, more: string) { return num(n) + ' ' + (n === 1 ? one : more); };
  function post(p: string, b: any) {
    return fetch(p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) })
      .then(function (r) { return r.json().then(function (j: any) { if (!r.ok) throw Object.assign(new Error(j.error || ('HTTP ' + r.status)), { status: r.status }); return j; }); });
  }
  var ORDER: Record<string, string> = { dmy: 'day, month, year (31/12/2026)', mdy: 'month, day, year (12/31/2026)', ymd: 'year, month, day (2026-12-31)', my: 'month and year (Jan 2026)' };
  var WHEN: Record<string, string> = { empty: 'is empty', equals: 'equals', contains: 'contains', starts: 'starts with' };
  var GROUP: Record<string, string> = { '': 'none', '.': 'point (1.234)', ',': 'comma (1,234)', ' ': 'space (1 234)', "'": "apostrophe (1'234)" };
  var title = function (s: any) { return DixiPrep.TITLES[s.map ? 'map' : s.do] || s.do; };
  var q = function (x: any) { return '"' + x + '"'; };
  var names = function (L: any) { return (L || []).slice(0, 8).map(q).join(', ') + ((L || []).length > 8 ? ' and ' + (L.length - 8) + ' more' : ''); };

  /** One step as a short sentence. */
  function words(s: any) {
    var on = (s.columns || []).length ? names(s.columns) : 'all columns';
    switch (s.do) {
      case 'sheet': return q(s.name);
      case 'header': return s.rows === 2 ? 'rows ' + s.row + ' and ' + (s.row + 1) + ', joined' : 'row ' + s.row;
      case 'dropEmpty': return 'rows without any value';
      case 'dropRows': return 'where ' + q(s.column) + ' ' + WHEN[s.when] + (s.when === 'empty' ? '' : ' ' + q(s.text || ''));
      case 'fillDown': return on + ': an empty cell takes the value above' + (s.numbers ? ', also in rows with only numbers' : '');
      case 'trim': return on;
      case 'replace': return q(s.find || '') + ' with ' + q(s.with || '') + ' in ' + on + (s.whole ? ', whole cells only' : '');
      case 'split': return q(s.column || '') + ' at ' + q(s.sep || '') + ' into ' + names(s.into);
      case 'join': return on + ' into ' + q(s.into || '');
      case 'unpivot': return (s.others ? 'all columns except ' + (s.keep.length ? names(s.keep) : 'none') + (s.seen ? ' (' + names(s.seen) + ')' : '') : names(s.columns)) + ', into ' + q(s.nameTo || '') + ' and ' + q(s.valueTo || '');
      case 'rename': return s.columns.map(function (c: any) { return q(c.from) + ' to ' + q(c.to); }).slice(0, 8).join(', ');
      case 'remove': return names(s.columns);
      case 'number': return on + ', written like 1' + s.group + '234' + s.decimal + '56';
      case 'date': return on + ', ' + ORDER[s.order];
    }
    return '';
  }
  var rowText = function (r: any) { return 'row ' + r.n + ': ' + r.v.join(' | '); };
  /** What a step did to this file. Values of the file are text, always escaped. */
  function effect(f: any) {
    var h: any[] = [], p = function (s: string) { h.push(esc(s)); };
    if (f.do === 'sheet') return f.sheet ? '<span class="notranslate">' + esc(q(f.sheet)) + '</span>' : '';
    if (f.do === 'header') {
      if ((f.skipped || []).length) h.push('Skipped above the header: <span class="q notranslate">' + esc(f.skipped.map(rowText).join('; ')) + '</span>.');
      if (f.twice) p('The same header is there twice: the later one is now ' + names(f.twice) + '.');
    }
    if (f.in !== f.out || f.do === 'unpivot') p(num(f.in) + ' rows in, ' + num(f.out) + ' rows out.');
    if ((f.do === 'dropRows' || f.do === 'dropEmpty') && f.in === f.out) p('No row was dropped.');
    var gone = f.dropped.filter(function (r: any) { return r.v.length; });
    if (gone.length) h.push('Dropped: <span class="q notranslate">' + esc(gone.map(rowText).join('; ')) + '</span>' + (f.in - f.out > gone.length ? ' and ' + num(f.in - f.out - gone.length) + ' more.' : '.'));
    if (f.still) h.push('<b>Still looks like a total:</b> <span class="q notranslate">' + esc(f.still.map(rowText).join('; ')) + '</span>.');
    if (f.taken) p('Turned into rows: ' + f.taken.join(', ') + '.');
    if (f.empty) p(plural(f.empty, 'empty cell', 'empty cells') + (f.kept ? ' kept.' : ' without a value.'));
    if (f.changed) p(plural(f.changed, 'cell', 'cells') + ' changed.');
    if (f.examples.length) h.push('Example: <span class="q notranslate">' + f.examples.map(function (e: any) { return 'row ' + e.row + ', ' + esc(e.column) + ': "' + esc(e.from) + '" → "' + esc(e.to) + '"'; }).join('; ') + '</span>');
    if (f.open) p(plural(f.open, 'cell', 'cells') + ' had nothing above to take.');
    if (f.longer) p(plural(f.longer, 'cell has', 'cells have') + ' more parts than new columns; the rest is in the last one.');
    if (f.removed && f.removed.length) p('Removed: ' + names(f.removed) + '.');
    if (f.renamed && f.renamed.length) p('Renamed: ' + f.renamed.map(function (c: any) { return q(c.from) + ' to ' + q(c.to); }).join(', ') + '.');
    if (f.absent) p('Not in this file: ' + names(f.absent) + '.');
    if (f.lost) p('Left out, because another column takes the name: ' + names(f.lost) + '.');
    return h.length ? h.join(' ') : 'Nothing to change in this file.';
  }
  /** The box above the result of an upload. */
  function did(p: any) {
    if (!p) return '';
    var bad = p.failed;
    return '<div class="pr-did">' + (bad ? '<div class="bad"><b>' + (bad.step >= 0 ? esc('Cleaning step ' + (bad.step + 1) + ' (' + bad.title + ') does not fit this file.') : 'The cleaned file does not fit this item.') + '</b></div><div class="notranslate">' + esc(bad.message)
        + '</div><div class="note">Nothing was saved. Correct the file, or ask an admin to change the cleaning steps in Settings.</div>' : '')
      + (p.fx.length ? '<details' + (bad ? '' : ' open') + '><summary>' + esc('What the cleaning steps did (version ' + p.v + ')') + '</summary><ol>' + p.fx.map(function (f: any) { return '<li value="' + (f.step + 1) + '"><b>' + esc(f.title) + '</b> ' + effect(f) + '</li>'; }).join('') + '</ol></details>' : '') + '</div>';
  }

  // ── the dialog ──
  var D: any = null, E: any = null, timer: any = null, asked = 0;
  var $ = function (s: string): any { return D.querySelector(s); };
  function dialog() {
    if (D) return;
    D = document.createElement('dialog'); D.className = 'wide'; D.setAttribute('aria-labelledby', 'prH');
    D.innerHTML = '<div class="dlg-h" id="prH">Cleaning steps</div><div class="dlg-b" id="prB"></div><div class="dlg-f"><span class="msg" id="prMsg" role="status"></span><span class="spacer"></span><button type="button" id="prNo">Cancel</button><button type="button" class="pri" id="prOk">Use these steps</button></div>';
    document.body.appendChild(D);
    D.addEventListener('click', click); D.addEventListener('change', edited); D.addEventListener('input', function (e: any) { if (e.target.type === 'text' || e.target.type === 'number') edited(e); });
    D.addEventListener('cancel', function (e: any) { if (E && !leave()) e.preventDefault(); });
    ['dragover', 'drop'].forEach(function (k) { D.addEventListener(k, function (e: any) { if (!E) return; e.preventDefault(); if (k === 'drop' && e.dataTransfer.files[0]) choose(e.dataTransfer.files[0]); }); });
  }
  var mapStep = function () { var l = E.steps[E.steps.length - 1]; return l && l.map ? l : null; };
  function leave() { return JSON.stringify(E.steps) === E.was || confirm('Discard the changes to the cleaning steps?'); }
  function open(o: any) {
    dialog();
    E = { code: o.code, steps: JSON.parse(JSON.stringify(o.steps || [])), columns: o.columns || [], hasFile: !!o.hasFile, done: o.done, token: null, file: '', sheets: [], res: null, look: -1, edit: -1, error: '' };
    E.was = JSON.stringify(E.steps);
    $('#prH').textContent = 'Cleaning steps'; $('#prOk').hidden = false; $('#prNo').textContent = 'Cancel';
    draw(); D.showModal();
  }
  function choose(file: any) {
    if (file.size > 12 * 1048576) { E.error = 'File too large. The limit is 12 MB.'; return draw(); }
    var rd = new FileReader();
    rd.onload = function () { sample({ fileName: file.name, b64: String(rd.result).split(',')[1] || '' }); };
    rd.readAsDataURL(file);
  }
  function sample(b: any) {
    var me = E; $('#prMsg').textContent = 'Reading the file…';
    post('_datasets/prep/sample', b).then(function (r: any) {
      if (E !== me) return;
      E.token = r.token; E.file = r.fileName; E.sheets = r.sheets; E.kind = r.kind; E.error = ''; E.look = -1; preview();
    }).catch(function (e: any) { if (E !== me) return; E.error = e.message; draw(); });
  }
  /** Ask the server for the rows. Only the last question counts. */
  function preview() {
    if (!E || E.view) return;                // closed while a change was waiting
    if (!E.token) return draw();
    var me = E, n = ++asked; $('#prMsg').textContent = 'Running the steps…'; $('#prOk').disabled = true;
    post('_datasets/prep/preview', { token: E.token, steps: E.steps, look: E.look, columns: E.columns.map(function (c: any) { return c.name; }) }).then(function (r: any) {
      if (E !== me || n !== asked) return;
      // Columns that are no months or weeks: the step remembers their names, so that a new one stops an upload.
      r.fx.forEach(function (f: any) { var s = E.steps[f.step]; if (!f.seen || !s) return; if (f.seen.length) s.seen = f.seen; else delete s.seen; });
      E.res = r; E.error = ''; draw();
    }).catch(function (e: any) { if (E !== me || n !== asked) return; if (e.status === 410) E.token = null; E.res = null; E.error = e.message; draw(); });
  }
  /** Columns a step can use: those in front of it. */
  function columnsAt(i: any) { var r = E.res; return (r && r.stepCols && r.stepCols[i]) || (r && r.ok && i >= E.steps.length ? r.columns : null); }

  function table(t: any) {
    if (!t) return '<p class="note">No rows: a step does not fit this file.</p>';
    return '<div class="pr-tb notranslate" tabindex="0"><table><thead><tr><th>Row</th>' + t.columns.map(function (c: any) { return '<th title="' + esc(c) + '">' + esc(c) + '</th>'; }).join('') + '</tr></thead><tbody>'
      + t.rows.map(function (r: any) { return '<tr><td>' + r.n + '</td>' + t.columns.map(function (c: any, i: any) { var v = r.v[i]; return '<td title="' + esc(v) + '">' + esc(v) + '</td>'; }).join('') + '</tr>'; }).join('') + '</tbody></table></div>';
  }
  // ── the fields of one step ──
  function field(label: any, html: string, forId?: string) { return (forId ? '<label for="' + forId + '">' + label + '</label>' : '<span class="l">' + label + '</span>') + '<div>' + html + '</div>'; }
  function text(f: string, v: any, ph: any, type?: string) { return field(ph[0], '<input type="' + (type || 'text') + '" id="pr_' + f + '" data-pf="' + f + '" value="' + esc(v) + '"' + (ph[1] ? ' placeholder="' + esc(ph[1]) + '"' : '') + ' maxlength="200" autocomplete="off">', 'pr_' + f); }
  function choice(label: string, f: string, v: any, L: any) { return field(label, '<select id="pr_' + f + '" data-pf="' + f + '">' + L.map(function (x: any) { return '<option value="' + esc(x[0]) + '"' + (String(x[0]) === String(v) ? ' selected' : '') + '>' + esc(x[1]) + '</option>'; }).join('') + '</select>', 'pr_' + f); }
  function tick(f: string, v: any, label: string) { return field('', '<label class="pr-ck"><input type="checkbox" data-pf="' + f + '"' + (v ? ' checked' : '') + '> ' + label + '</label>'); }
  function withOwn(L: any, own: any) { return (L || []).concat((own || []).filter(function (x: any) { return x && !holds(L, x); })); }
  function columnList(label: string, f: string, L: any, have: any, hint?: string) {
    return field(label, '<div class="pr-cols notranslate" role="group" aria-label="' + esc(label) + '">' + withOwn(L, have).map(function (c: any) { return '<label><input type="checkbox" data-pc="' + f + '" value="' + esc(c) + '"' + (holds(have, c) ? ' checked' : '') + '> ' + esc(c) + '</label>'; }).join('') + '</div>' + (hint ? '<div class="hint">' + hint + '</div>' : ''));
  }
  var oneColumn = function (label: string, f: string, L: any, v: any) { return choice(label, f, v, (v ? [] : [['', 'Choose…']]).concat(withOwn(L, [v]).map(function (c: any) { return [c, c]; }))); };
  function form(s: any, i: any) {
    var L = columnsAt(i) || [], h = '';
    if (s.do === 'sheet') h = choice('Sheet', 'name', s.name, withOwn(E.sheets.map(function (x: any) { return x.name; }), [s.name]).map(function (n: any) { return [n, n]; }));
    if (s.do === 'header') h = text('row', s.row, ['Row of the header'], 'number') + choice('Header rows', 'rows', s.rows, [[1, 'one row'], [2, 'two rows, joined']]) + field('', '<div class="hint">The rows above the header are skipped.</div>');
    if (s.do === 'dropEmpty') h = field('', '<div class="hint">Nothing to set.</div>');
    if (s.do === 'dropRows') h = oneColumn('Column', 'column', L, s.column) + choice('Drop the row when it', 'when', s.when, Object.keys(WHEN).map(function (k) { return [k, WHEN[k]]; })) + (s.when === 'empty' ? '' : text('text', s.text, ['Text', 'Total']));
    if (s.do === 'fillDown') h = columnList('Columns', 'columns', L, s.columns) + tick('numbers', s.numbers, 'Also fill rows that have only numbers');
    if (s.do === 'trim') h = columnList('Columns', 'columns', L, s.columns, 'None ticked = all columns.');
    if (s.do === 'replace') h = text('find', s.find, ['Text to replace']) + text('with', s.with, ['Replace with', 'empty = remove it']) + tick('whole', s.whole, 'Only when it is the whole cell') + columnList('Columns', 'columns', L, s.columns, 'None ticked = all columns.');
    if (s.do === 'split') h = oneColumn('Column', 'column', L, s.column) + text('sep', s.sep, ['Separator', '-']) + text('into', (s.into || []).join(', '), ['New columns', 'City, Store']) + tick('keep', s.keep, 'Keep the old column too');
    if (s.do === 'join') h = columnList('Columns', 'columns', L, s.columns) + text('sep', s.sep, ['Text between them', 'a space']) + text('into', s.into, ['New column', 'Store']) + tick('keep', s.keep, 'Keep the old columns too');
    if (s.do === 'unpivot') h = columnList('Columns to keep', 'keep', L, s.keep, 'The columns that are not ticked become rows.')
      + choice('Columns to turn into rows', 'others', s.others ? '1' : '', [['1', 'All other columns, new ones too'], ['', 'Only the ones that are here now']])
      + (s.others ? field('', '<div class="hint">A new month, week or number of a series is taken in. Any other new column stops the upload.</div>') : '')
      + text('nameTo', s.nameTo, ['Column for the old headers', 'Month']) + text('valueTo', s.valueTo, ['Column for the values', 'Value']) + tick('empty', s.empty, 'Keep empty cells as rows');
    if (s.do === 'rename') h = withOwn(L, s.columns.map(function (c: any) { return c.from; })).map(function (c: any, k: any) {
      var r = s.columns.filter(function (x: any) { return same(x.from, c); })[0];
      return '<label class="notranslate" for="pr_r' + k + '">' + esc(c) + '</label><div><input type="text" id="pr_r' + k + '" data-pr="' + esc(c) + '" value="' + esc(r ? r.to : '') + '" placeholder="New name" maxlength="200"></div>';
    }).join('');
    if (s.do === 'remove') h = columnList('Columns', 'columns', L, s.columns);
    if (s.do === 'number') h = columnList('Columns', 'columns', L, s.columns) + choice('Decimal sign', 'decimal', s.decimal, [[',', 'comma (0,5)'], ['.', 'point (0.5)']]) + choice('Thousands separator', 'group', s.group, Object.keys(GROUP).map(function (k) { return [k, GROUP[k]]; }));
    if (s.do === 'date') h = columnList('Columns', 'columns', L, s.columns) + choice('Written as', 'order', s.order, Object.keys(ORDER).map(function (k) { return [k, ORDER[k]]; }));
    return '<div class="pr-form" data-form="' + i + '">' + h + '</div>';
  }
  function stepRow(s: any, i: any) {
    var r = E.res, f = r && r.fx.filter(function (x: any) { return x.step === i; })[0], bad = r && r.failed && r.failed.step === i ? r.failed : null, pinned = s.do === 'sheet' || s.do === 'header';
    var prev = E.steps[i - 1], next = E.steps[i + 1], t = esc(title(s));
    var b = function (k: string, label: string, name: string, off?: any) { return '<button type="button" data-p="' + k + '" data-i="' + i + '"' + (off ? ' disabled' : '') + ' title="' + name + '" aria-label="' + name + ': ' + t + '">' + label + '</button>'; };
    return '<li class="pr-s' + (s.off ? ' isoff' : '') + (bad ? ' fail' : '') + (E.look === i ? ' look' : '') + '"><div class="pr-top"><div class="pr-n"><span class="pr-t">' + (i + 1) + '. ' + t + '</span> <span class="pr-w notranslate">' + esc(words(s)) + '</span></div><div class="pr-acts">'
      + '<label class="sw"><input type="checkbox" data-po="' + i + '"' + (s.off ? '' : ' checked') + '> On</label>'
      + (E.token && !s.off ? '<button type="button" data-p="look" data-i="' + i + '" aria-pressed="' + (E.look === i) + '">Show rows</button>' : '')
      + (E.token ? '<button type="button" data-p="edit" data-i="' + i + '" aria-expanded="' + (E.edit === i) + '">Edit</button>' : '')
      + b('up', '↑', 'Move up', pinned || !prev || prev.do === 'sheet' || prev.do === 'header') + b('down', '↓', 'Move down', pinned || !next || next.map) + b('del', '✕', 'Remove') + '</div></div>'
      + (bad ? '<div class="bad notranslate" role="alert">' + esc(bad.message) + (bad.errors || []).slice(1, 5).map(function (e: any) { return '<br>' + esc('Row ' + e.row + ', ' + e.column + ': ' + e.message); }).join('') + (bad.fresh ? '<br><button type="button" data-p="renew" data-i="' + i + '">Take the columns of this file</button>' : '') + '</div>' : f && f.do !== 'sheet' && f.do !== 'rename' ? '<div class="pr-fx">' + effect(f) + '</div>' : '')
      + (E.edit === i && E.token ? form(s, i) : '') + '</li>';
  }
  /** The item's columns, and where each one comes from in the cleaned rows. */
  function matching() {
    var r = E.res, m = mapStep(), at = m ? E.steps.length - 1 : E.steps.length, L = m ? columnsAt(at) : r && r.ok ? r.columns : null;
    if (!r || !L) return '';
    if (!E.columns.length) {
      return !r.ok ? '' : '<h3 class="pr-h">Columns of this item</h3><p class="note" style="margin:0 0 6px">Created from the result. Names, types and rules can be changed in Settings.</p><div class="pr-cols notranslate">'
        + r.guess.map(function (g: any) { return '<span><code>' + esc(g.name) + '</code> <span class="note">' + esc(g.type.toLowerCase()) + '</span></span>'; }).join('') + '</div>';
    }
    var miss: any[] = [];
    var rows = E.columns.map(function (c: any, k: any) {
      var own = m && m.columns.filter(function (x: any) { return same(x.to, c.name); })[0], from = own ? own.from : L.filter(function (x: any) { return same(x, c.name) && !(m && m.columns.some(function (y: any) { return same(y.from, x); })); })[0] || '';
      if (!from) miss.push(c.name);
      return '<tr><td class="notranslate"><code>' + esc(c.name) + '</code></td><td><select data-pm="' + k + '" aria-label="' + esc('Column for ' + c.name) + '"><option value="">Choose…</option>'
        + withOwn(L, [from]).map(function (x: any) { return '<option' + (same(x, from) ? ' selected' : '') + '>' + esc(x) + '</option>'; }).join('') + '</select></td></tr>';
    }).join('');
    return '<h3 class="pr-h">Match the columns</h3>' + (miss.length ? '<div class="warn amber">' + esc('No column yet for ' + names(miss) + '. Uploads are refused until each one has a column.') + '</div>' : '')
      + (r.twins || []).map(function (x: any) { return '<div class="warn amber">' + esc(x + ' Remove or rename one of them in a step. Uploads are refused until then.') + '</div>'; }).join('')
      + (r.failed && m && r.failed.step === at ? '<div class="warn">' + esc(r.failed.message) + '</div>' : '')
      + '<table class="mini pr-map"><thead><tr><th>Column of this item</th><th>Column of the cleaned file</th></tr></thead><tbody>' + rows + '</tbody></table>'
      + (r.ok ? '<div class="row0" style="margin-top:8px"><button type="button" data-p="create">Create the columns from the result</button></div>' : '');
  }
  function draw() {
    if (!E || E.view) return;
    var r = E.res, on = document.activeElement, back = on && D.contains(on) ? { id: on.id, p: on.dataset.p, i: on.dataset.i, a: on.selectionStart } : null, top = $('#prB').scrollTop;
    var h = '<div class="row0" style="align-items:center;flex-wrap:wrap"><button type="button" data-p="file"' + (E.token ? '' : ' class="pri"') + '>' + (E.token ? 'Choose another sample file' : 'Choose a sample file') + '</button>'
      + (E.hasFile && !E.token ? '<button type="button" data-p="last">Use the last uploaded file</button>' : '') + '<input type="file" id="prFile" hidden accept=".xlsx,.csv,text/csv">'
      + '<span class="note notranslate">' + (E.token ? esc(E.file + (r && r.sheet ? ' · ' + r.sheet : '')) : '') + '</span></div>'
      + (E.token ? '' : '<p class="note">Pick a file as you usually receive it. It is only used to try the steps; its rows are not saved.</p>')
      + (E.error ? '<div class="warn" style="margin-top:10px" role="alert">' + esc(E.error) + '</div>' : '');
    if (r && (r.suggest || []).length) {
      h += '<div class="pr-found"><b>Found in this file</b><ul>' + r.suggest.map(function (s: any, k: any) { return '<li><span><span class="pr-t">' + esc(title(s)) + '</span> <span class="pr-w notranslate">' + esc(words(s)) + '</span></span><button type="button" data-p="add1" data-i="' + k + '">Add</button></li>'; }).join('')
        + '</ul>' + (r.suggest.length > 1 ? '<div class="row0" style="margin-top:6px"><button type="button" data-p="addall">Add all</button></div>' : '') + '</div>';
    }
    var list = E.steps.filter(function (s: any) { return !s.map; });
    h += '<h3 class="pr-h">Steps</h3>' + (list.length ? '<ol class="pr-list">' + list.map(stepRow).join('') + '</ol>' : '<p class="note" style="margin:0 0 8px">No steps. The file is read as it is.</p>');
    if (E.token) {
      h += '<select id="prAdd" aria-label="Add step" style="max-width:260px"><option value="">+ Add step</option>' + Object.keys(DixiPrep.TITLES).filter(function (k) {
        return k !== 'map' && !((k === 'sheet' || k === 'header') && list.some(function (s: any) { return s.do === k; })) && !(k === 'sheet' && E.kind !== 'xlsx');
      }).map(function (k) { return '<option value="' + k + '">' + esc(DixiPrep.TITLES[k]) + '</option>'; }).join('') + '</select>';
    } else if (list.length) h += '<p class="note">Choose a sample file to edit or add steps.</p>';
    if (r) {
      var f = r.failed && r.failed.step < 0 ? r.failed : null, s = E.steps[E.look];
      if (f) h += '<div class="warn" style="margin-top:10px" role="alert">' + esc(f.message) + '</div>';
      h += '<h3 class="pr-h">' + (s ? 'Rows before and after step ' + (E.look + 1) : 'Rows before and after all steps') + (s ? ' <button type="button" class="lnk" data-p="lookall">Show all steps</button>' : '') + '</h3>'
        + '<div class="pr-ba"><div><div class="note">Before</div>' + table(r.before) + '</div><div><div class="note">After' + (r.ok && !s ? ' · ' + plural(r.total, 'row', 'rows') : '') + '</div>' + table(r.after) + '</div></div>' + matching();
    }
    $('#prB').innerHTML = h; $('#prB').scrollTop = top;
    $('#prOk').disabled = !!(E.token && (!r || !r.ok));
    $('#prMsg').textContent = r && !r.ok ? 'A step does not fit the sample file.' : '';
    if (back) {
      var el = back.id ? document.getElementById(back.id) : back.p ? D.querySelector('[data-p="' + back.p + '"]' + (back.i ? '[data-i="' + back.i + '"]' : '')) : null;
      if (el && D.contains(el)) { el.focus(); if (el.type === 'text' && back.a != null) try { el.setSelectionRange(back.a, back.a); } catch (x) { /* not a text field */ } }
    }
  }

  // ── changing the list ──
  /** Sheet first, header second, matching last; everything else goes where the person puts it. */
  function insert(s: any) {
    var i = s.do === 'sheet' ? 0 : s.do === 'header' ? (E.steps[0] && E.steps[0].do === 'sheet' ? 1 : 0) : E.steps.length - (mapStep() ? 1 : 0);
    E.steps.splice(i, 0, JSON.parse(JSON.stringify(s))); return i;
  }
  function blank(k: any) {
    var found = ((E.res && E.res.suggest) || []).filter(function (s: any) { return s.do === k; })[0];
    if (found) return found;
    var L = columnsAt(E.steps.length - (mapStep() ? 1 : 0)) || [], first = L[0] || '';
    return { sheet: { do: 'sheet', name: E.sheets.length ? E.sheets[0].name : '' }, header: { do: 'header', row: (E.res && E.res.first) || 1, rows: 1 }, dropEmpty: { do: 'dropEmpty' }, dropRows: { do: 'dropRows', column: first, when: 'empty' },
      fillDown: { do: 'fillDown', columns: [first] }, trim: { do: 'trim', columns: [] }, replace: { do: 'replace', columns: [], find: '', with: '', whole: false }, split: { do: 'split', column: first, sep: '-', into: [], keep: false },
      join: { do: 'join', columns: L.slice(0, 2), sep: ' ', into: '', keep: false }, unpivot: { do: 'unpivot', others: true, keep: [first], nameTo: 'Name', valueTo: 'Value', empty: false }, rename: { do: 'rename', columns: [] }, remove: { do: 'remove', columns: [] },
      number: { do: 'number', columns: [], decimal: ',', group: '.' }, date: { do: 'date', columns: [], order: 'dmy' } }[k as 'sheet'];
  }
  function setMap(k: number, from: any) {
    var m = mapStep(), to = E.columns[k].name;
    if (!m) E.steps.push(m = { do: 'rename', map: true, columns: [] });
    m.columns = m.columns.filter(function (x: any) { return !same(x.to, to) && !same(x.from, from); });
    if (from && !same(from, to)) m.columns.push({ from: from, to: to });
    if (!m.columns.length) E.steps.pop();
  }
  function click(e: any) {
    var t = e.target.closest('button'); if (!t || !E) return;
    if (t.id === 'prNo') { if (E.view || leave()) { E = null; D.close(); } return; }
    if (t.id === 'prOk') return finish();
    var k = t.dataset.p, i = Number(t.dataset.i), S = E.steps, x;
    if (!k) return;
    if (k === 'file') return $('#prFile').click();
    if (k === 'last') return sample({ code: E.code, last: true });
    if (k === 'edit') { E.edit = E.edit === i ? -1 : i; return draw(); }
    if (k === 'look') { E.look = E.look === i ? -1 : i; return preview(); }
    if (k === 'lookall') { E.look = -1; return preview(); }
    if (k === 'create') { if (!confirm('Replace the columns listed in Settings with the columns of the result?')) return; E.columns = []; if (mapStep()) S.pop(); E.look = -1; return preview(); }
    if (k === 'add1') {        // a step found under a header needs that header first
      var L = E.res.suggest, s = L[i]; L.slice(0, i).filter(function (y: any) { return y.do === 'sheet' || y.do === 'header'; }).forEach(insert); insert(s);
    }
    if (k === 'addall') E.res.suggest.forEach(insert);
    if (k === 'up') { x = S[i]; S[i] = S[i - 1]; S[i - 1] = x; }
    if (k === 'down') { x = S[i]; S[i] = S[i + 1]; S[i + 1] = x; }
    if (k === 'renew') delete S[i].seen;
    if (k === 'del') S.splice(i, 1);
    E.edit = -1; E.look = -1; preview();
  }
  function edited(e: any) {
    var t = e.target, d = t.dataset; if (!E || E.view) return;
    if (t.id === 'prFile') { if (t.files[0]) choose(t.files[0]); return; }
    if (t.id === 'prAdd') { if (t.value) { E.edit = insert(blank(t.value)); E.look = -1; preview(); } return; }
    if (d.po) { var o = E.steps[Number(d.po)]; if (t.checked) delete o.off; else o.off = true; E.look = -1; return preview(); }
    if (d.pm) { setMap(Number(d.pm), t.value); return preview(); }
    var box = t.closest('[data-form]'); if (!box) return;
    var i = Number(box.dataset.form), s = E.steps[i], L = columnsAt(i) || [];
    if (d.pc) s[d.pc] = Array.prototype.slice.call(box.querySelectorAll('[data-pc="' + d.pc + '"]')).filter(function (x) { return x.checked; }).map(function (x) { return x.value; });
    else if (d.pr) { s.columns = s.columns.filter(function (c: any) { return !same(c.from, d.pr); }); if (t.value.trim()) s.columns.push({ from: d.pr, to: t.value }); }
    else if (d.pf === 'into' && s.do === 'split') s.into = t.value.split(',').map(function (x: any) { return x.trim(); }).filter(Boolean);
    else if (d.pf === 'others') s.others = !!t.value;
    else if (d.pf) s[d.pf] = t.type === 'checkbox' ? t.checked : d.pf === 'row' || d.pf === 'rows' ? Number(t.value) : t.value;
    // «Only the ones that are here now» writes the names down, so that a new column is noticed.
    if (s.do === 'unpivot') { if (d.pc === 'keep' || d.pf === 'others') delete s.seen; if (s.others) delete s.columns; else s.columns = L.filter(function (c: any) { return !holds(s.keep, c); }); }
    asked++; $('#prOk').disabled = true;      // an answer on its way belongs to the steps before this change
    clearTimeout(timer); timer = setTimeout(preview, e.type === 'input' ? 500 : 50);
  }
  function finish() {
    clearTimeout(timer);
    var r = E.res, cols: any = null;
    if (E.token && !E.columns.length && r && r.ok && !mapStep()) {
      cols = r.guess.map(function (g: any) { return { name: g.name, type: g.type }; });
      var m = r.guess.filter(function (g: any) { return !same(g.from, g.name); }).map(function (g: any) { return { from: g.from, to: g.name }; });
      if (m.length) E.steps.push({ do: 'rename', map: true, columns: m });
    }
    var done = E.done, steps = E.steps; E = null; D.close(); done(steps, cols);
  }
  /** The steps an earlier upload went through, to read only. */
  function version(code: any, v: any) {
    dialog(); E = { view: true };
    $('#prH').textContent = 'Cleaning steps, version ' + v; $('#prB').innerHTML = '<p class="note">Loading…</p>'; $('#prMsg').textContent = ''; $('#prOk').hidden = true; $('#prNo').textContent = 'Close'; D.showModal();
    fetch('_datasets/prep?code=' + encodeURIComponent(code)).then(function (r) { return r.json(); }).then(function (d: any) {
      var x = (d.versions || []).filter(function (y: any) { return y.v === v; })[0];
      $('#prB').innerHTML = !x ? '<p class="note">This version is no longer kept.</p>' : '<p class="note" style="margin-top:0">' + esc('Saved ' + new Date(x.at).toLocaleString('en-GB') + ' by ' + String(x.by).split('@')[0] + (v === d.v ? '. In use now.' : '. Later uploads may use a newer version.')) + '</p><ol class="pr-list">'
        + x.steps.map(function (s: any, i: any) { return '<li class="pr-s' + (s.off ? ' isoff' : '') + '"><span class="pr-t">' + (i + 1) + '. ' + esc(title(s)) + '</span> <span class="pr-w notranslate">' + esc(words(s)) + '</span>' + (s.off ? ' <span class="pill">off</span>' : '') + '</li>'; }).join('') + '</ol>';
    }).catch(function (e: any) { $('#prB').innerHTML = '<div class="warn">' + esc(e.message) + '</div>'; });
  }
  window.DixiPrep = { open: open, did: did, version: version, TITLES: {} };
})();
