// Data entry page (served inline by datasets.js, after datasets-formfill.client.ts). A script of the page: no import/export.
// ONE place for data that people send in (20.12.2026; it was two pages, Uploads and Forms). An item is one table with two
// ways in: upload an Excel / CSV file, or fill in a form. Each item has its tabs: Data · Add data · Form · History · Settings.
// People who only fill in a form see the form alone: never a table code, a column name or a SQL type.
//
// Addresses (#… of this frame): fill=<code> · upload=<code> · data=<code> · form=<code> (form builder) · history=<code> ·
// settings=<code> · new=file · new=form · history. Kept from the two old pages: <code> = fill, edit=<code> = builder, new = new form.
(function () {
  var S: Dict = { items: [], admin: false, types: [], groups: [], cur: null, tab: '', edit: null, up: null, token: null, F: null, B: null, sheets: null, dirty: false };
  var $ = function (s: string): any { return document.querySelector(s); };
  var $$ = function (s: string) { return Array.prototype.slice.call(document.querySelectorAll(s)); };
  var esc = function (s: any) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c as '&']; }); };
  function post(p: string, b: any) {
    return fetch(p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) })
      .then(function (r) { return r.json().then(function (j: any) { if (!r.ok) throw Object.assign(new Error(j.error || ('HTTP ' + r.status)), { answer: j }); return j; }); });
  }
  /** Save a table or a form. When reports read a column that this save takes out, the server says which ones: the person decides. */
  function postColumns(p: string, b: any) {
    return post(p, b).catch(function (e: any) {
      if (!e.answer || !e.answer.needColumns) throw e;
      if (!confirm(e.message + '\n\nSave anyway?')) throw new Error('Not saved.');
      return post(p, Object.assign({}, b, { columnsOk: true }));
    });
  }
  var flashT: any;
  function flash(msg: any, bad?: boolean) { var f = $('#flash'); f.className = 'on ' + (bad ? 'bad' : 'ok'); f.textContent = msg; clearTimeout(flashT); flashT = setTimeout(function () { f.className = ''; }, bad ? 7000 : 3500); }
  function timeText(iso: any) { if (!iso) return ''; return new Date(iso).toLocaleString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }); }
  function cell(v: any) { return v === null || v === undefined ? '<span class="note">—</span>' : esc(v); }
  var TYPES = [['text', 'Short answer'], ['paragraph', 'Paragraph'], ['single', 'Choose one'], ['multi', 'Choose several'], ['dropdown', 'Dropdown'],
    ['rating', 'Rating 1–5'], ['yesno', 'Yes / No'], ['number', 'Number'], ['date', 'Date'], ['email', 'Email'], ['photo', 'Photo'], ['signature', 'Signature']];
  var CHOICE = ['single', 'dropdown', 'multi'];
  function item(code: any) { return S.items.filter(function (x: any) { return x.code === code; })[0]; }
  function hasForm(t: any) { return !!(t.form && (t.form.built || t.form.enabled)); }
  function nameOf(t: any) { return t.canUpload ? t.name : (t.form && t.form.title) || t.name; }
  /** Made from questions, not from an uploaded table (the server decides). */
  function isFormFirst(t: any) { return hasForm(t) && !!t.form.first; }
  /** Entries go to a Google Sheet only: nothing is stored in Dixi, so there is no data to show and no file to upload. */
  /** Files of this item go through cleaning steps first: people upload the file as they get it, so a template would not fit. */
  function cleans(t: any) { return !!(t.prep && t.prep.on); }
  function sheetOnly(t: any) { return isFormFirst(t) && t.form.destination === 'sheet' && !t.rowCount; }

  // ── moving around ──
  function setHash(h: string) { try { history.replaceState(null, '', h ? '#' + h : location.pathname); } catch (e) { /* ignore */ } }
  /** Leaving a form or settings with unsaved changes asks first. */
  function leaveOk() { if (S.dirty && !confirm('Discard unsaved changes?')) return false; S.dirty = false; return true; }
  function view(v: string) {
    $('#vList').hidden = v !== 'list'; $('#vHist').hidden = v !== 'hist'; $('#vItem').hidden = v !== 'item';
    $('#fH').classList.toggle('notranslate', v === 'item' && !!S.cur);      // names people chose are never translated
    $('#tHist').hidden = v !== 'list' || !S.items.some(function (t: any) { return t.canUpload; });
    $('#timKiem').hidden = v !== 'list' || S.items.length < 6;
    $('#fNew').hidden = v !== 'list' || !S.admin;
    $('#crumb').hidden = v === 'list' || (v === 'item' && S.items.length < 2 && !S.admin && !(S.cur && S.cur.canUpload));
    closeMenu();
  }
  function load() {
    return fetch('_datasets').then(function (r) { return r.json(); }).then(function (d: any) {
      if (d.error) { $('#cards').innerHTML = '<div class="warn">' + esc(d.error) + '</div>'; $('#vList').hidden = false; return; }
      S.items = d.items; S.admin = !!d.admin; S.types = d.types; S.groups = d.groups || [];
      var tags: Dict = {}; S.items.forEach(function (t: any) { if (t.canUpload) (t.tags || []).forEach(function (g: any) { tags[g] = 1; }); });
      var cur = $('#tag').value, ds = Object.keys(tags).sort();
      // One filter for both questions: which kind, which tag.
      $('#tag').innerHTML = '<option value="">All</option><option value="k:form">Form</option><option value="k:file">File</option>'
        + (ds.length ? '<optgroup label="Tags">' + ds.map(function (g) { return '<option value="t:' + esc(g) + '">' + esc(g) + '</option>'; }).join('') + '</optgroup>' : '');
      $('#tag').value = cur; if ($('#tag').selectedIndex < 0) $('#tag').value = '';
      var hv = $('#hTable').value;
      $('#hTable').innerHTML = '<option value="">All</option>' + S.items.filter(function (t: any) { return t.canUpload; }).map(function (t: any) { return '<option value="' + esc(t.code) + '">' + esc(t.name) + '</option>'; }).join('');
      $('#hTable').value = hv;
    });
  }
  function route() {
    var h = decodeURIComponent((location.hash || '').slice(1)), i = h.indexOf('='), k = i < 0 ? h : h.slice(0, i), code = i < 0 ? '' : h.slice(i + 1);
    if (S.admin && (h === 'new' || h === 'new=form')) return openNew('form');
    if (S.admin && h === 'new=file') return openNew('file');
    if (h === 'history') return allHistory();
    if (i < 0 && h) { code = h; k = 'fill'; }        // the old Forms page: #<code>
    if (k === 'edit') k = 'form';                    // the old Forms page: #edit=<code>
    var t = item(code);
    if (t && openTab(t, k)) return;
    list();
    if (code) flash('Not available. It is closed, deleted or not shared with you.', true);      // a link that leads nowhere says so
  }

  // ── list ──
  function list() {
    // Someone who has one form and nothing else: the list would be one card with one button. Open the form.
    if (!S.admin && S.items.length === 1 && !S.items[0].canUpload && openTab(S.items[0], 'fill')) return;
    S.cur = null; view('list'); setHash('');
    $('#fH').textContent = 'Data entry'; $('#fSub').textContent = 'Upload a file or fill in a form';
    render();
  }
  /** «Updated today», «Updated 4 days ago»… One sentence per text node, so the translation layer can translate it whole. */
  function openNote(lead: string, iso: any) {
    var d = new Date(iso), n = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(d).setHours(0, 0, 0, 0)) / 86400000);
    return lead + (n <= 0 ? ' today' : n === 1 ? ' yesterday' : n <= 60 ? ' ' + n + ' days ago' : ' ' + d.toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric' }));
  }
  var ICON = {
    file: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 10h18M3 15h18M10 4v16"/></svg>',
    form: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 9l1.5 1.5L12 8M8 15l1.5 1.5L12 14M15 9.5h2M15 15.5h2"/></svg>',
    more: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="5" cy="12" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="19" cy="12" r="1.3"/></svg>'
  };
  // A list, like Reports: this is a page for finding the right item and starting to work. One row = the kind (icon), the
  // name, a badge only when something needs attention, how fresh it is, ONE button (the main way in), the rest under ⋯.
  // The description is the tooltip of the name; it is shown in full once the item is open.
  function rowHtml(t: any) {
    var f = t.form || {}, c = esc(t.code), mota = t.canUpload ? t.description || f.intro : f.intro || t.description, pills = '', note = '', isForm = hasForm(t) || !t.canUpload;
    if (t.canUpload) {
      if ((t.tags || []).some(function (g: any) { return g.toLowerCase() === 'sample'; })) pills += '<span class="pill tag">Sample</span>';
      if (!t.active) pills += '<span class="pill">inactive</span>';
      if (hasForm(t) && !f.enabled) pills += '<span class="pill amb">Form closed</span>';
      if (f.sheetStatus && f.sheetStatus.waiting) pills += '<span class="pill red" title="' + esc(f.sheetStatus.error) + '">' + f.sheetStatus.waiting + ' pending for Google Sheet</span>';
      if (!sheetOnly(t)) note = '<span>' + (t.rowCount || 0).toLocaleString('en-US') + (t.rowCount === 1 ? ' row' : ' rows') + '</span>' + (t.last ? ' · <span title="' + esc(timeText(t.last.at) + ' · ' + t.last.by) + '">' + openNote('Updated', t.last.at) + '</span>' : '');
    } else if (t.myLast) note = '<span title="' + esc(timeText(t.myLast)) + '">' + openNote('Your last entry:', t.myLast) + '</span>';
    var buttons = t.canFill ? '<button class="pri" data-mo="fill" data-code="' + c + '">Fill in form</button>'      // an open form comes first
      : t.canUpload && !sheetOnly(t) ? '<button class="pri" data-mo="upload" data-code="' + c + '">Upload file</button>' : '';
    var openAttr = ' data-mo="' + (!t.canUpload ? 'fill' : sheetOnly(t) ? 'form' : 'data') + '" data-code="' + c + '"';
    return '<div class="lrow"' + openAttr + '><span title="' + (isForm ? 'Form' : 'File') + '">' + (isForm ? ICON.form : ICON.file) + '</span>'
      + '<div class="l-n"><button class="lnk notranslate"' + openAttr + (mota ? ' title="' + esc(mota.slice(0, 300)) + '"' : '') + '>' + esc(nameOf(t)) + '</button>' + pills + '</div>'
      + '<div class="l-m">' + note + '</div><div class="l-b">' + buttons + '</div>'
      + (t.canUpload ? '<button class="l-x" data-menu="' + c + '" title="More actions" aria-label="More actions" aria-haspopup="menu">' + ICON.more + '</button>' : '<span class="l-x0"></span>') + '</div>';
  }
  function render() {
    var q = $('#q').value.trim().toLowerCase(), filter = $('#tag').value, tag = filter.slice(0, 2) === 't:' ? filter.slice(2) : '';
    var ds = S.items.filter(function (t: any) {
      return (!q || (nameOf(t) + ' ' + (t.canUpload ? t.code + ' ' + (t.tags || []).join(' ') : '') + ' ' + t.description + ' ' + ((t.form && t.form.title) || '')).toLowerCase().indexOf(q) >= 0)
        && (!tag || (t.tags || []).indexOf(tag) >= 0) && (filter.slice(0, 2) !== 'k:' || (filter === 'k:form') === (hasForm(t) || !t.canUpload));
    }).sort(function (a: any, b: any) { return nameOf(a).localeCompare(nameOf(b), undefined, { sensitivity: 'base', numeric: true }); });
    if (!ds.length) {
      $('#cards').innerHTML = '<div class="empty">' + (S.items.length ? 'No matches.'
        : S.admin ? 'Nothing here yet. Click "+ New" to collect data through file uploads or a form.' : 'Nothing to upload or fill in.') + '</div>';
      return;
    }
    // A long list starts with the (up to 3) items this person used last; a short one needs no groups.
    var recentOnes = S.items.length < 6 || q || filter ? [] : ds.filter(function (t: any) { return t.myLast && Date.now() - new Date(t.myLast).getTime() < 30 * 86400000; })
      .sort(function (a: any, b: any) { return a.myLast < b.myLast ? 1 : -1; }).slice(0, 3);
    var rest = ds.filter(function (t: any) { return recentOnes.indexOf(t) < 0; });
    $('#cards').innerHTML = '<div class="lst' + (ds.some(function (t: any) { return t.canUpload; }) ? '' : ' nomenu') + '">' + (recentOnes.length ? '<div class="lgrp">Recent</div>' + recentOnes.map(rowHtml).join('') + (rest.length ? '<div class="lgrp">Others</div>' : '') : '') + rest.map(rowHtml).join('') + '</div>';
  }
  // ⋯ of a row: everything that is not the main way in. Deleting stays in Settings, where the code must be typed.
  function openMenu(buttons: any) {
    var t = item(buttons.dataset.menu), m = $('#mnu'), c = esc(t.code), f = t.form || {}, h = '', fromFile = !sheetOnly(t);
    if (!m.hidden && m.dataset.cho === t.code) return closeMenu();
    var menuItem = function (k: string, label: string) { return '<button role="menuitem" data-mo="' + k + '" data-code="' + c + '">' + label + '</button>'; };
    if (fromFile) h += menuItem('data', 'View data');
    if (fromFile && t.canFill) h += menuItem('upload', 'Upload file');
    if (fromFile && !cleans(t)) h += '<a role="menuitem" href="_datasets/template?code=' + encodeURIComponent(t.code) + '">Download template</a>';
    if (hasForm(t) && f.enabled) h += '<button role="menuitem" data-chep="' + c + '">Copy form link</button>';
    if (S.admin && t.mode === 'append') h += menuItem('form', hasForm(t) ? 'Edit form' : 'Create form');
    if (S.admin) h += menuItem('settings', 'Settings');
    m.innerHTML = h; m.hidden = false; m.dataset.cho = t.code; buttons.setAttribute('aria-expanded', 'true');
    var r = buttons.getBoundingClientRect(), menuHeight = m.offsetHeight;
    m.style.left = Math.max(8, r.right - m.offsetWidth) + 'px';
    m.style.top = (r.bottom + 4 + menuHeight > window.innerHeight && r.top - 4 - menuHeight > 0 ? r.top - 4 - menuHeight : r.bottom + 4) + 'px';
    m.querySelector('button,a').focus();
  }
  function closeMenu() {
    var m = $('#mnu'); if (m.hidden) return;
    m.hidden = true; var b = document.querySelector('[data-menu][aria-expanded="true"]'); if (b) b.removeAttribute('aria-expanded');
  }
  function linkForm(t: any) { var top = window.top!.location; return top.origin + top.pathname + '#form=' + t.code; }

  // ── one item and its tabs ──
  /** Opens an item on a tab: data · upload / fill (tab «Add data») · form · history · settings. False = not for this person. */
  function openTab(t: any, k: any) {
    if (k === 'add') k = t.canFill ? 'fill' : 'upload';
    if (!t.canUpload && k !== 'fill') return false;
    if (k === 'fill' && !t.canFill) { if (!t.canUpload) return false; k = sheetOnly(t) ? 'form' : 'data'; }
    if ((k === 'settings' && !S.admin) || ((k === 'data' || k === 'upload') && sheetOnly(t))) k = 'form';
    if (k === 'form' && !S.admin && !hasForm(t)) k = 'data';
    if (['data', 'upload', 'fill', 'form', 'history', 'settings'].indexOf(k) < 0) k = 'data';
    S.cur = t; S.tab = k; S.dirty = false;
    view('item'); setHash(k + '=' + t.code);
    $('#fH').textContent = nameOf(t); $('#fSub').textContent = k === 'data' || k === 'upload' ? t.description : '';
    drawTab();
    if (k === 'data') drawData(); if (k === 'upload') openUpload(t); if (k === 'fill') openItem(t);
    if (k === 'form') openForm(t); if (k === 'history') loadHist(t.code); if (k === 'settings') openEdit(t);
    window.scrollTo(0, 0);
    return true;
  }
  function openNew(kind: any) {
    S.cur = null; S.tab = kind === 'form' ? 'form' : 'settings'; S.dirty = false;
    view('item'); setHash('new=' + kind);
    $('#fH').textContent = kind === 'form' ? 'New form' : 'New file upload'; $('#fSub').textContent = '';
    drawTab();
    if (kind === 'form') openBuilder(null); else openEdit(null);
  }
  function drawTab() {
    var t = S.cur, k = S.tab, add = k === 'upload' || k === 'fill';
    $('#pData').hidden = k !== 'data'; $('#pUp').hidden = k !== 'upload'; $('#pFill').hidden = k !== 'fill';
    $('#pForm').hidden = k !== 'form'; $('#pHist').hidden = k !== 'history'; $('#pSet').hidden = k !== 'settings';
    var L = !t || !t.canUpload ? [] : ([] as any[]).concat(sheetOnly(t) ? [] : [['data', 'Data']],
      !sheetOnly(t) || t.canFill ? [['add', 'Add data']] : [], S.admin || hasForm(t) ? [['form', 'Form']] : [], sheetOnly(t) ? [['history', 'History']] : [], S.admin ? [['settings', 'Settings']] : []);
    $('#itTabs').hidden = !L.length;
    $('#itTabs').innerHTML = L.map(function (x) {
      return '<button role="tab" data-tab="' + x[0] + '" aria-selected="' + (x[0] === (add ? 'add' : k === 'history' && !sheetOnly(t) ? 'data' : k)) + '">' + x[1] + '</button>';
    }).join('');
    // Data: the rows, or the history of uploads and entries that brought them.
    $('#dataMode').hidden = !((k === 'data' || k === 'history') && t && !sheetOnly(t));
    $('#dmRows').setAttribute('aria-pressed', k === 'data'); $('#dmHist').setAttribute('aria-pressed', k === 'history');
    // Both ways in: a switch. Only one: no switch to think about.
    $('#addMode').hidden = !(add && t && t.canUpload && t.canFill && !sheetOnly(t));
    $('#amUp').setAttribute('aria-pressed', k === 'upload'); $('#amFill').setAttribute('aria-pressed', k === 'fill');
  }
  function allHistory() {
    if (!S.items.some(function (t: any) { return t.canUpload; })) return list();
    S.cur = null; view('hist'); setHash('history');
    $('#fH').textContent = 'History'; $('#fSub').textContent = '';
    loadHist('');
  }
  /** The history of everything (code '') or of one item. */
  function loadHist(code: any) {
    var forAll = !code, box = $(forAll ? '#hist' : '#histItem'), span = forAll ? 7 : 6, c = code || $('#hTable').value;
    box.innerHTML = '<tr><td colspan="' + span + '" class="note">Loading…</td></tr>';
    fetch('_datasets/history' + (c ? '?code=' + encodeURIComponent(c) : '')).then(function (r) { return r.json(); }).then(function (d: any) {
      var names: Dict = {}; S.items.forEach(function (t: any) { names[t.code] = t.name; });
      var badgeOf: Record<string, string> = { SUCCESS: 'ok', REJECTED: 'bad', FAILED: 'bad', UNDONE: 'note', CLEANUP: 'note', DELETED: 'bad' };
      box.innerHTML = (d.items || []).length ? d.items.map(function (r: any) {
        var origin = r.source === 'form' ? '<span class="note">Form entry</span>' : r.source === 'link' ? '<span class="note">Form link</span>'
          : r.hasFile ? '<a href="_datasets/file?code=' + encodeURIComponent(r.code) + '&batch=' + encodeURIComponent(r.batch_id) + '">' + esc(r.file_name) + '</a>' : esc(r.file_name);
        return '<tr><td>' + esc(timeText(r.at)) + '</td>' + (forAll ? '<td class="notranslate">' + esc(names[r.code] || r.code) + '</td>' : '')
          + '<td class="' + (forAll ? 'c2' : '') + '">' + esc(String(r.by).split('@')[0]) + '</td><td class="c3">' + origin + '</td>'
          + '<td class="c2">' + (r.rows || 0).toLocaleString('en-US') + '</td>'
          + '<td><span class="' + (badgeOf[r.status] || '') + '">' + esc(r.status) + '</span><div class="note">' + esc(r.message) + '</div>' + (r.prep ? '<button class="lnk" data-prepv="' + r.prep + '" data-code="' + esc(r.code) + '">Cleaning steps v' + r.prep + '</button>' : '') + '</td>'
          + '<td class="act">' + (r.undoable ? '<button data-undo="' + esc(r.batch_id) + '">Undo</button>' : '') + '</td></tr>';
      }).join('') : '<tr><td colspan="' + span + '" class="note">No history.</td></tr>';
    });
  }

  // ── upload ──
  function openUpload(t: any) {
    S.up = t; S.token = null;
    $('#upInfo').innerHTML = (t.mode === 'replace' ? '<b>Replace:</b> a successful upload replaces all existing rows.' : '<b>Append:</b> the rows are added to the existing ones.')
      + ' Columns: ' + t.columns.map(function (c: any) { return '<code>' + esc(c.name) + '</code>' + (c.required ? '*' : ''); }).join(' ') + ' — * required.'
      + (cleans(t) ? '<br>This item cleans each file first. Upload the file as you receive it.' : '');
    $('#upTpl').hidden = cleans(t);
    $('#upTpl').href = '_datasets/template?code=' + encodeURIComponent(t.code);
    $('#upOut').innerHTML = ''; $('#upGo').hidden = true; $('#upFile').value = '';
  }
  function pickFile(file: any) {
    if (!file) return;
    if (file.size > 12 * 1048576) { $('#upOut').innerHTML = '<div class="warn">File too large. The limit is 12 MB.</div>'; return; }
    $('#upOut').innerHTML = '<p class="note">Checking ' + esc(file.name) + '…</p>'; $('#upGo').hidden = true; S.token = null;
    var rd = new FileReader();
    rd.onload = function () {
      var b64 = String(rd.result).split(',')[1] || '';
      post('_datasets/check', { code: S.up.code, fileName: file.name, b64: b64 }).then(function (r: any) {
        var w = (r.warnings || []).map(function (x: any) { return '<div class="warn amber">' + esc(x) + '</div>'; }).join('');
        w = DixiPrep.did(r.prep) + w;
        if (r.prep && r.prep.failed && !r.errors.length) { $('#upOut').innerHTML = w; return; }
        if (!r.ok) {
          $('#upOut').innerHTML = w + '<p class="bad" style="margin:12px 0 4px"><b>' + r.errorCount + ' error(s)</b>. Correct the file and choose it again.'
            + (r.errorCount > r.errors.length ? ' Showing the first ' + r.errors.length + '.' : '') + '</p>'
            + '<div class="errs"><table class="mini"><thead><tr><th>Row</th><th>Column</th><th>Problem</th></tr></thead><tbody>'
            + r.errors.map(function (e: any) { return '<tr><td>' + esc(e.row) + '</td><td>' + esc(e.column) + (e.to ? '<div class="note">→ ' + esc(e.to) + '</div>' : '') + '</td><td>' + esc(e.message) + '</td></tr>'; }).join('')
            + '</tbody></table></div>';
          return;
        }
        S.token = r.token;
        $('#upOut').innerHTML = w + '<p class="ok" style="margin:12px 0 4px"><b>✓ ' + r.rowCount.toLocaleString('en-US') + ' rows passed all checks.</b> '
          + (r.mode === 'replace' ? 'Submitting replaces the ' + r.existing.toLocaleString('en-US') + ' existing rows.' : 'Submitting adds them to the ' + r.existing.toLocaleString('en-US') + ' existing rows.') + '</p>'
          + '<div class="errs"><table class="mini"><thead><tr>' + r.preview.columns.map(function (c: any) { return '<th>' + esc(c) + '</th>'; }).join('') + '</tr></thead><tbody>'
          + r.preview.rows.map(function (row: any) { return '<tr>' + row.map(function (v: any) { return '<td>' + cell(v) + '</td>'; }).join('') + '</tr>'; }).join('')
          + '</tbody></table></div>' + (r.rowCount > 10 ? '<p class="note">First 10 rows shown.</p>' : '');
        $('#upGo').textContent = 'Submit ' + r.rowCount.toLocaleString('en-US') + ' rows'; $('#upGo').hidden = false;
      }).catch(function (e: any) { $('#upOut').innerHTML = '<div class="warn">' + esc(e.message) + '</div>'; });
    };
    rd.readAsDataURL(file);
  }
  function uploadFile() {
    if (!S.token) return;
    $('#upGo').disabled = true; $('#upGo').textContent = 'Saving…';
    post('_datasets/commit', { token: S.token }).then(function (r: any) {
      flash((r.mode === 'replace' ? 'All rows replaced: ' : 'Added ') + r.rowCount.toLocaleString('en-US') + ' rows.');
      return load().then(function () { var t = item(S.up.code); if (t) openTab(t, 'data'); else list(); });
    }).catch(function (e: any) { $('#upOut').insertAdjacentHTML('beforeend', '<div class="warn">' + esc(e.message) + '</div>'); })
      .then(function () { $('#upGo').disabled = false; S.token = null; $('#upGo').hidden = true; });
  }

  // ── data ──
  function drawData() {
    var t = S.cur;
    $('#dataCsv').href = '_datasets/export?code=' + encodeURIComponent(t.code);
    $('#dataOut').innerHTML = '<p class="note">Loading…</p>'; $('#dataNote').textContent = '';
    fetch('_datasets/rows?code=' + encodeURIComponent(t.code)).then(function (r) { return r.json(); }).then(function (d: any) {
      if (S.cur !== t) return;
      if (d.error) { $('#dataOut').innerHTML = '<div class="warn">' + esc(d.error) + '</div>'; return; }
      $('#dataNote').textContent = d.total.toLocaleString('en-US') + ' rows in total' + (d.total > d.rows.length ? ' · newest ' + d.rows.length + ' shown' : '');
      $('#dataOut').innerHTML = d.rows.length ? '<table class="mini"><thead><tr>' + d.columns.map(function (c: any) { return '<th>' + esc(c) + '</th>'; }).join('') + '</tr></thead><tbody>'
        + d.rows.map(function (r: any) { return '<tr>' + d.columns.map(function (c: any) { return '<td>' + oMine(t, c, r[c]) + '</td>'; }).join('') + '</tr>'; }).join('') + '</tbody></table>'
        : '<div class="empty">' + (t.form && t.form.destination === 'sheet' && hasForm(t) ? 'No data. Form entries are saved in the Google Sheet.' : 'No data yet.') + '</div>';
    });
  }

  // ── settings: columns, rules, who may upload (admins) ──
  // One block per column: name · type · required on the first line; the other rules fold under «Rules».
  function ruleCount(c: any) {
    return ['key', 'maxLength', 'min', 'max', 'regex', 'note'].filter(function (k) { return c[k] !== null && c[k] !== undefined && c[k] !== '' && c[k] !== false; }).length
      + ((c.allowed || []).length ? 1 : 0);
  }
  function columnRow(c: any) {
    c = c || { name: '', type: 'STRING' };
    var o = S.types.map(function (t: any) { return '<option' + (t === c.type ? ' selected' : '') + '>' + t + '</option>'; }).join('');
    var v = function (x: any) { return x === null || x === undefined ? '' : esc(x); };
    var n = ruleCount(c);
    return '<div class="colr" data-col="1"><div class="colm"><input data-f="name" value="' + v(c.name) + '" placeholder="Column_name" aria-label="Column name">'
      + '<select data-f="type" aria-label="Type">' + o + '</select>'
      + '<label><input type="checkbox" data-f="required"' + (c.required ? ' checked' : '') + '> Required</label>'
      + '<span class="ct"><button type="button" data-rules="1" aria-expanded="false">Rules' + (n ? ' (' + n + ')' : '') + '</button>'
      + '<button type="button" data-cu="1" title="Move up">↑</button><button type="button" data-cx="1" class="del" title="Remove">✕</button></span></div>'
      + '<div class="colx" hidden>'
      + '<label class="ck"><input type="checkbox" data-f="key"' + (c.key ? ' checked' : '') + '> Part of the unique key</label>'
      + '<label>Max length<input data-f="maxLength" value="' + v(c.maxLength) + '" inputmode="numeric"></label>'
      + '<label>Min<input data-f="min" value="' + v(c.min) + '" inputmode="decimal"></label>'
      + '<label>Max<input data-f="max" value="' + v(c.max) + '" inputmode="decimal"></label>'
      + '<label>Allowed values<input data-f="allowed" value="' + v((c.allowed || []).join(', ')) + '" placeholder="A, B, C"></label>'
      + '<label>Regex<input data-f="regex" value="' + v(c.regex) + '" placeholder="^[A-Z]{3}$"></label>'
      + '<label>Note<input data-f="note" value="' + v(c.note) + '" placeholder="Shown in the upload template"></label></div></div>';
  }
  // «Use in a report»: the SQL and the spec.json line to read this table, with its real column names.
  function openSql() {
    var t = S.cur, code = t.code;
    var cols = t.columns.map(function (c: any) { return /^[A-Za-z_][A-Za-z0-9_]*$/.test(c.name) ? c.name : '"' + c.name + '"'; });
    $('#sqlTitle').textContent = 'Use "' + t.name + '" in a report';
    $('#sqlFile').textContent = 'queries/' + code + '.sql';
    $('#sqlQ').textContent = 'SELECT ' + cols.join(', ') + '\nFROM ' + code + (t.mode === 'append' ? '\nORDER BY _uploaded_at DESC' : '');
    $('#sqlSpec').textContent = '{ "label": "' + code.slice(0, 20) + '", "connection": "dixi", "file": "queries/' + code + '.sql" }';
    $('#sqlCols').textContent = 'Columns: ' + t.columns.map(function (c: any) { return c.name + ' (' + c.type.toLowerCase() + ')'; }).join(', ');
    $('#dSql').showModal();
  }
  function slug(s: any) { return String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').replace(/^(\d)/, 't_$1').slice(0, 40); }
  function openEdit(t: any) {
    S.edit = t || null; S.prep = null; prepNote();
    $$('#pSet .err').forEach(function (e) { e.textContent = ''; });
    $('#eName').value = t ? t.name : ''; $('#eCode').value = t ? t.code : ''; $('#eCode').disabled = !!t; $('#eCode').dataset.tay = t ? '1' : '';
    $('#eDesc').value = t ? t.description : ''; $('#eTags').value = t ? (t.tags || []).join(', ') : '';
    $('#eMode').value = t ? t.mode : 'append'; $('#eRet').value = t ? t.retentionDays : 0; $('#eActive').checked = t ? t.active : true;
    $('#eCols').innerHTML = (t ? t.columns : [null]).map(columnRow).join('');
    var up = (t && t.uploaders) || [];
    $('#eEmails').value = up.filter(function (g: any) { return g.kieu === 'email'; }).map(function (g: any) { return g.id; }).join('\n');
    $('#eGroups').innerHTML = S.groups.length ? S.groups.map(function (g: any) {
      var on = up.some(function (x: any) { return x.kieu === 'nhom' && x.id === g.id; });
      return '<label style="display:inline-flex;gap:4px;margin-right:12px;color:var(--text)"><input type="checkbox" data-g="' + esc(g.id) + '"' + (on ? ' checked' : '') + '>' + esc(g.ten) + '</label>';
    }).join('') : 'No user groups.';
    $('#eDanger').hidden = !t; $('#eDelCode').value = ''; $('#edMsg').textContent = '';
    if (!t) $('#eName').focus();
  }
  // Cleaning steps: edited in a dialog (datasets-prep.client.ts), kept here until Save. null = not changed.
  function prepSteps() { return S.prep || (S.edit && S.edit.prep && S.edit.prep.steps) || []; }
  function prepNote() {
    var L = prepSteps(), n = L.filter(function (s: any) { return !s.off; }).length, p = S.edit && S.edit.prep;
    $('#ePrep').textContent = L.length ? 'Edit steps' : 'Set up steps';
    $('#ePrepNote').textContent = (L.length ? n + (n === 1 ? ' step is on' : ' steps are on') + (p && !S.prep ? ', version ' + p.v : '') + '.' : 'No steps: files are read as they are.') + (S.prep ? ' Click Save to keep the change.' : '');
  }
  function editPrep() {
    DixiPrep.open({ code: S.edit && S.edit.code, steps: prepSteps(), columns: readColumns(), hasFile: !!(S.edit && S.edit.rowCount), done: function (steps: any, cols: any) {
      S.prep = steps; S.dirty = true; prepNote();
      if (cols) $('#eCols').innerHTML = cols.map(columnRow).join('');
      $('#ePrep').focus();
    } });
  }
  function readColumns() {
    return $$('#eCols [data-col]').map(function (tr) {
      var g = function (f: string) { var el = tr.querySelector('[data-f="' + f + '"]'); return el.type === 'checkbox' ? el.checked : el.value.trim(); };
      return { name: g('name'), type: g('type'), required: g('required'), key: g('key'), maxLength: g('maxLength'), min: g('min'), max: g('max'), regex: g('regex'), allowed: g('allowed'), note: g('note') };
    }).filter(function (c) { return c.name; });
  }
  function saveEdit() {
    var cols = readColumns(), code = $('#eCode').value.trim();
    var ok = true;
    var showError = function (id: string, m: string) { var e = document.querySelector('.err[data-for="' + id + '"]'); if (e) e.textContent = m || ''; if (m) ok = false; };
    showError('eName', $('#eName').value.trim() ? '' : 'Required.');
    showError('eCode', !S.edit && !/^[a-z][a-z0-9_]{1,39}$/.test(code) ? '2–40 characters: lowercase a–z, 0–9, _, starting with a letter.' : '');
    showError('eCols', cols.length ? '' : 'Add at least one column.');
    if (!ok) return;
    var up = $('#eEmails').value.split(/[\s,;]+/).filter(Boolean).map(function (e: any) { return { kieu: 'email', id: e }; })
      .concat($$('#eGroups [data-g]:checked').map(function (x) { return { kieu: 'nhom', id: x.dataset.g }; }));
    var b: Dict = { isNew: !S.edit, code: code, name: $('#eName').value.trim(), description: $('#eDesc').value.trim(), tags: $('#eTags').value,
      mode: $('#eMode').value, retentionDays: Number($('#eRet').value) || 0, active: $('#eActive').checked, columns: cols, uploaders: up };
    if (S.prep) b.prep = { steps: S.prep };
    // No «form» field: the server keeps the form as built in the Form tab.
    if (S.edit && S.edit.form && S.edit.form.enabled && b.mode !== 'append'
      && !confirm('Replace removes all rows on each upload, so a form cannot be used with it. Switching to Replace closes the form. Continue?')) return;
    $('#edMsg').textContent = 'Saving…'; $('#edSave').disabled = true;
    postColumns('_datasets/save', b).then(function () {
      S.dirty = false; flash('Saved.');
      return load().then(function () { var t = item(code); if (t) openTab(t, S.edit ? 'settings' : 'upload'); else list(); });
    })
      .catch(function (e: any) { $('#edMsg').innerHTML = '<span class="bad">' + esc(e.message) + '</span>'; })
      .then(function () { $('#edSave').disabled = false; });
  }
  // A sample file fills the column list from its header row, guessing a type from the first values.
  function fromTemplate(file: any) {
    if (!file) return;
    if (/\.csv$/i.test(file.name)) {
      var r2 = new FileReader();
      r2.onload = function () {
        var lines = String(r2.result).replace(/^\uFEFF/, '').split(/\r?\n/).filter(Boolean);
        var sep = [',', ';', '\t'].sort(function (a, b) { return lines[0].split(b).length - lines[0].split(a).length; })[0];
        var head = lines[0].split(sep).map(function (h) { return h.replace(/^"|"$/g, '').trim(); });
        var heads = (lines[1] || '').split(sep).map(function (h) { return h.replace(/^"|"$/g, '').trim(); });
        $('#eCols').innerHTML = head.filter(Boolean).map(function (h, i) {
          var v = heads[i] || '';
          var type = /^-?\d+$/.test(v) ? 'INTEGER' : /^-?\d+([.,]\d+)?$/.test(v) ? 'NUMBER' : /^\d{4}-\d{1,2}-\d{1,2}|^\d{1,2}\/\d{1,2}\/\d{4}/.test(v) ? 'DATE' : /@/.test(v) ? 'EMAIL' : 'STRING';
          return columnRow({ name: h.replace(/[^A-Za-z0-9_]+/g, '_').replace(/^([^A-Za-z])/, 'C_$1'), type: type });
        }).join('');
        flash('Columns filled from the file header. Check the types.');
      };
      r2.readAsText(file);
    } else flash('Use a .csv sample file. Save the sheet as CSV first.', true);
  }

  // ── fill ──
  function openItem(t: any) {
    var f = t.form;
    $('#fIntro').textContent = f.intro || t.description || ''; $('#fIntro').hidden = !(f.intro || t.description);
    S.F = DixiForm.render($('#fQs'), f);
    $('#fMsg').textContent = ''; $('#fMineBox').hidden = true;
    mine();
  }
  // Sharing is for the people who run the form, not for everyone who fills it in.
  function drawShare() {
    var t = S.cur, openItem = !!(t && t.form && t.form.enabled && t.mode === 'append');
    $('#fShareOn').hidden = !openItem; $('#fShareOff').hidden = openItem;
    if (!openItem) return;
    $('#fInLink').value = linkForm(t);
    links();
  }
  var TEN: Record<string, string> = { active: 'Active', expired: 'Expired', revoked: 'Revoked', full: 'Full', off: 'Form off' };
  function dayText(ms: any) { return ms ? new Date(ms).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '—'; }
  function copyText(text: any) {
    (navigator.clipboard ? navigator.clipboard.writeText(text) : Promise.reject()).then(function () { flash('Link copied.'); },
      function () { window.prompt('Copy the link:', text); });
  }
  function links() {
    var t = S.cur; if (!t) return;
    fetch('_datasets/links?code=' + encodeURIComponent(t.code)).then(function (r) { return r.json(); }).then(function (d: any) {
      if (d.error) { $('#fLinks').innerHTML = '<tr><td colspan="7" class="note">' + esc(d.error) + '</td></tr>'; return; }
      S.links = d.items;
      $('#fLinkWarn').innerHTML = d.base ? '' : '<div class="warn amber">DIXI_SHARE_URL or DIXI_PUBLIC_URL is not set. Links are relative paths.</div>';
      $('#fLinks').innerHTML = d.items.length ? d.items.map(function (l: any) {
        var live = l.status === 'active';
        return '<tr' + (live ? '' : ' class="off"') + '><td>' + esc(l.note || '—') + '<div class="note">' + esc(String(l.by).split('@')[0]) + '</div></td>'
          + '<td>' + dayText(l.at) + '</td><td>' + dayText(l.exp) + '</td>'
          + '<td>' + l.entries + (l.maxEntries ? ' / ' + l.maxEntries : '') + '</td><td>' + l.opens + '</td>'
          + '<td><span class="' + (live ? 'ok' : 'note') + '">' + (TEN[l.status] || l.status) + '</span></td>'
          + '<td class="act">' + (live ? '<button data-copy="' + esc(l.lid) + '">Copy link</button> <button class="del" data-revoke="' + esc(l.lid) + '">Revoke</button>' : '') + '</td></tr>';
      }).join('') : '<tr><td colspan="7" class="note">No public links.</td></tr>';
    });
  }
  function createLink() {
    var t = S.cur; if (!t) return;
    $('#fNewLink').disabled = true;
    post('_datasets/links', { code: t.code, days: Number($('#fDays').value), note: $('#fNote').value.trim(), maxEntries: Number($('#fMax').value) || 0 })
      .then(function (r: any) { $('#fNote').value = ''; $('#fMax').value = ''; copyText(r.item.url || new URL(r.item.path, location.href).href); links(); })
      .catch(function (e: any) { flash(e.message, true); }).then(function () { $('#fNewLink').disabled = false; });
  }
  function send() {
    var t = S.cur; if (!t) return;
    S.F.clearErrors();
    $('#fSend').disabled = true; $('#fMsg').textContent = 'Saving…';
    post('_datasets/row', { code: t.code, values: S.F.values() }).then(function (r: any) {
      if (!r.ok) {
        var grouped = S.F.errors(r.errors || []);
        $('#fMsg').innerHTML = '<span class="bad">' + (grouped ? 'Correct the highlighted answers.' : esc((r.errors || []).map(function (e: any) { return e.message; }).join(' '))) + '</span>';
        return;
      }
      S.F = S.F.reset(); $('#fMsg').innerHTML = '<span class="ok">✓ Saved.</span>'; flash('Entry saved.'); mine();
      window.scrollTo(0, 0);
    }).catch(function (e: any) { $('#fMsg').innerHTML = '<span class="bad">' + esc(e.message) + '</span>'; })
      .then(function () { $('#fSend').disabled = false; });
  }
  function oMine(t: any, c: any, v: any) {
    if (v === null || v === undefined || v === '') return '<span class="note">—</span>';
    var q = t.form.questions.filter(function (x: any) { return x.column === c; })[0];
    if (q && q.type === 'yesno') return v ? 'Yes' : 'No';
    if (q && (q.type === 'photo' || q.type === 'signature')) {
      return t.canUpload ? '<a href="_datasets/media?code=' + encodeURIComponent(t.code) + '&f=' + encodeURIComponent(String(v).replace(/^media\//, '')) + '" target="_blank" rel="noopener">' + (q.type === 'photo' ? 'Photo' : 'Signature') + '</a>'
        : (q.type === 'photo' ? 'Photo attached' : 'Signed');
    }
    return esc(v);
  }
  function mine() {
    var t = S.cur; if (!t) return;
    fetch('_datasets/mine?code=' + encodeURIComponent(t.code)).then(function (r) { return r.json(); }).then(function (d: any) {
      $('#fMineBox').hidden = !d.error && !d.toSheet && !d.rows.length;
      if (d.error) { $('#fMine').innerHTML = '<p class="note">' + esc(d.error) + '</p>'; return; }
      if (d.toSheet) { $('#fMine').innerHTML = '<p class="note">Entries of this form are saved in a Google Sheet and are not listed here.</p>'; return; }
      var asked: Dict = {}; t.form.questions.forEach(function (q: any) { asked[q.column] = 1; });
      var cols = d.columns.filter(function (c: any) { return asked[c]; });      // only what the form asks today
      var labelOf = function (c: any) { var q = t.form.questions.filter(function (x: any) { return x.column === c; })[0]; return q ? q.label : c.replace(/_/g, ' '); };
      $('#fMine').innerHTML = d.rows.length ? '<table class="mini"><thead><tr><th>Saved</th>' + cols.map(function (c: any) { return '<th>' + esc(labelOf(c)) + '</th>'; }).join('') + '<th></th></tr></thead><tbody>'
        + d.rows.map(function (r: any) {
          return '<tr><td>' + esc(timeText(r._uploaded_at)) + '</td>' + cols.map(function (c: any) { return '<td>' + oMine(t, c, r[c]) + '</td>'; }).join('')
            + '<td class="act"><button class="del" data-del="' + r._rowid + '">Delete</button></td></tr>';
        }).join('') + '</tbody></table>' : '';
    });
  }

  // ── builder (admins) ──
  // The builder edits ONE ordered list: sections and questions together, like on paper. A question belongs to the
  // nearest section above it. One item is open at a time (S.B.open = its id); the others are one line each: the question,
  // its type and * when required. Saving sends sections + questions; the server creates or updates the table behind.
  var uid = function (p: string) { return p + Math.random().toString(36).slice(2, 8); };
  /** The Form tab: the builder for admins, sharing for the other people who run this item. */
  function openForm(t: any) {
    var replaces = t.mode !== 'append', noForm = !hasForm(t);
    $('#foNone').hidden = !(replaces || noForm); $('#fBuild').hidden = replaces || noForm;
    $('#foText').textContent = replaces ? 'Each upload replaces all rows, so a form cannot be used. Change the write mode to Append in Settings.'
      : 'No form yet. A form lets people send one entry at a time, without a file.';
    $('#foNew').hidden = replaces || !S.admin;
    if (!replaces && !noForm) openBuilder(t);
  }
  function openBuilder(t: any) {
    $('#foNone').hidden = true; $('#fBuild').hidden = false;
    var f = t ? t.form : null;
    var items: any[] = [];
    if (f) {
      var haveCols: Dict = {};
      f.questions.forEach(function (q: any) {
        if (q.section && !haveCols[q.section]) {
          var s = (f.sections || []).filter(function (x: any) { return x.id === q.section; })[0];
          if (s) items.push({ kind: 'section', id: s.id, title: s.title, description: s.description });
          haveCols[q.section] = 1;
        }
        items.push(Object.assign({ kind: 'q' }, JSON.parse(JSON.stringify(q))));
      });
      (f.sections || []).forEach(function (s: any) { if (!haveCols[s.id]) items.push({ kind: 'section', id: s.id, title: s.title, description: s.description }); });
    } else {
      items.push({ kind: 'q', id: uid('q'), column: '', label: '', help: '', type: 'text', required: true, options: [], scale: null, showIf: null });
    }
    S.B = { code: t ? t.code : '', name: t ? t.name : '', items: items, open: t ? '' : items[0].id, unused: (f && f.unused) || [], mode: t ? t.mode : 'append' };
    $('#bTitle').value = f ? f.title || t.name : ''; $('#bIntro').value = f ? f.intro : '';
    $('#bOn').checked = t && hasForm(t) ? !!f.enabled : true; $('#bAud').value = f ? f.audience : 'all';
    var dest = f ? f.destination : 'portal';
    $$('input[name="bDest"]').forEach(function (r) { r.checked = r.value === dest; });
    $('#bSheetUrl').value = f && f.sheet ? 'https://docs.google.com/spreadsheets/d/' + f.sheet.spreadsheet + '/edit' : '';
    $('#bTab').value = f && f.sheet ? f.sheet.tab : '';
    S.B.conn = f && f.sheet ? f.sheet.connection : '';
    $('#bSheetState').innerHTML = f && f.sheetStatus && f.sheetStatus.waiting
      ? '<div class="warn">' + esc(f.sheetStatus.waiting + ' entries are pending transfer to the sheet. Last error: ' + f.sheetStatus.error) + '</div>' : '';
    // One text node per sentence, so the translation layer can translate it whole.
    $('#bTable').textContent = t ? 'Each question is a column. Reports read the answers from the table ' + t.code + ' through the connection dixi.'
      : 'Each question becomes a column that reports can read.';
    $('#bMsg').textContent = '';
    $('#bTabShare').hidden = !t || !hasForm(t); $('#bTabEdit').hidden = $('#bTabSet').hidden = $('#bTabPv').hidden = !S.admin;
    drawBuilder(); dest_(); tabB(S.admin ? 'edit' : 'share');
  }
  // Wide screens: the preview stands beside the questions and follows every change. Narrow ones: it is a tab.
  var WIDE = window.matchMedia('(min-width:1000px)');
  function tabB(v: any) {
    if (v === 'pv' && WIDE.matches) v = 'edit';
    S.B.tab = v;
    $('#bTabEdit').setAttribute('aria-pressed', v === 'edit'); $('#bTabSet').setAttribute('aria-pressed', v === 'set'); $('#bTabPv').setAttribute('aria-pressed', v === 'pv'); $('#bTabShare').setAttribute('aria-pressed', v === 'share');
    var beside = v === 'edit' && WIDE.matches;
    $('#b2').classList.toggle('two', beside); $('#b2').hidden = v !== 'edit' && v !== 'pv'; $('#bTabPv').hidden = WIDE.matches || !S.admin;
    $('#bEdit').hidden = v !== 'edit'; $('#bSet').hidden = v !== 'set'; $('#bPv').hidden = !(v === 'pv' || beside); $('#fShare').hidden = v !== 'share'; $('#bActs').hidden = v === 'share';
    if (v === 'share') drawShare();
    if (v === 'pv' || beside) preview();
  }
  WIDE.addEventListener('change', function () { if (S.B && !$('#fBuild').hidden) tabB(S.B.tab || 'edit'); });
  var pvT: any;
  function previewLater() { clearTimeout(pvT); pvT = setTimeout(function () { if (!$('#bPv').hidden) preview(); }, 200); }
  /** Questions above item i (for «show only if»), excluding photos and signatures. */
  function earlierItems(i: any) { return S.B.items.slice(0, i).filter(function (x: any) { return x.kind === 'q' && x.type !== 'photo' && x.type !== 'signature' && x.label; }); }
  function questionBox(it: any, i: any) {
    var source = earlierItems(i);
    var si = it.showIf || {}, src = source.filter(function (x: any) { return x.id === si.q; })[0];
    var h = '<div class="fb-si"><select data-f="si_q"><option value="">Always show</option>' + source.map(function (x: any) {
      return '<option value="' + esc(x.id) + '"' + (x.id === si.q ? ' selected' : '') + '>Only if "' + esc(x.label.slice(0, 50)) + '"</option>';
    }).join('') + '</select>';
    if (src) {
      h += '<select data-f="si_op"><option value="eq"' + (si.op === 'eq' ? ' selected' : '') + '>is</option><option value="neq"' + (si.op === 'neq' ? ' selected' : '') + '>is not</option><option value="answered"' + (si.op === 'answered' ? ' selected' : '') + '>is answered</option></select>';
      if (si.op !== 'answered') {
        var opts = CHOICE.indexOf(src.type) >= 0 ? src.options : src.type === 'yesno' ? ['TRUE', 'FALSE'] : null;
        h += opts ? '<select data-f="si_v">' + opts.map(function (o: any) { return '<option value="' + esc(o) + '"' + (String(si.value) === o ? ' selected' : '') + '>' + esc(src.type === 'yesno' ? (o === 'TRUE' ? 'Yes' : 'No') : o) + '</option>'; }).join('') + '</select>'
          : '<input data-f="si_v" value="' + esc(si.value || '') + '" placeholder="value">';
      }
    }
    return h + '</div>';
  }
  /** The one-line summary under a closed question: its choices, its scale, its condition. */
  function summaryOf(it: any) {
    var p: any[] = [], o = it.options || [], s = it.scale;
    if (CHOICE.indexOf(it.type) >= 0) p.push(o.slice(0, 4).join(' · ') + (o.length > 4 ? ' · +' + (o.length - 4) : ''));
    if (it.type === 'rating' && s) p.push(s.min + '–' + s.max + (s.minLabel || s.maxLabel ? ' · ' + (s.minLabel || '…') + ' → ' + (s.maxLabel || '…') : ''));
    var src = it.showIf && S.B.items.filter(function (x: any) { return x.id === it.showIf.q; })[0];
    var op = it.showIf && it.showIf.op;
    return (p.length ? '<span class="note notranslate">' + esc(p[0]) + '</span>' : '') + (src ? '<span class="note"><span>Only if "' + esc(src.label.slice(0, 50)) + '"</span> <span>' + (op === 'answered' ? 'is answered' : op === 'neq' ? 'is not' : 'is') + '</span>'
      + (op === 'answered' ? '' : ' <span>' + esc(src.type === 'yesno' ? (it.showIf.value === 'FALSE' ? 'No' : 'Yes') : it.showIf.value || '…') + '</span>') + '</span>' : '');
  }
  function drawBuilder() {
    var n = 0;
    $('#bItems').innerHTML = S.B.items.map(function (it: any, i: any) {
      var isOpen = S.B.open === it.id, q = it.kind === 'q'; if (q) n++;
      if (!isOpen) {
        var typeName = (TYPES.filter(function (t) { return t[0] === it.type; })[0] || ['', 'Section'])[1];
        return '<button type="button" class="fb-row' + (q ? '' : ' sec') + '" data-open="' + esc(it.id) + '" aria-expanded="false">' + (q ? '<span class="note">' + n + '.</span>' : '')
          + '<span class="m"><b>' + (q ? (it.label ? '<span class="notranslate">' + esc(it.label) + '</span>' : '<span class="bad">No question text</span>') : esc(it.title || 'Section')) + '</b>' + (q && it.required ? ' <span class="req" title="Required">*</span>' : '') + (q ? summaryOf(it) : '') + '</span>'
          + '<span class="loai">' + esc(typeName) + '</span></button>';
      }
      var tools = '<span class="spacer"></span><span class="fb-tools"><button type="button" data-mv="-1" title="Move up">↑</button><button type="button" data-mv="1" title="Move down">↓</button>'
        + (q ? '<button type="button" data-dup="1">Duplicate</button>' : '') + '<button type="button" class="del" data-rm="1">Remove</button><button type="button" data-open="">Done</button></span>';
      if (!q) {
        return '<div class="fb-item sec" data-i="' + i + '"><div class="top"><span class="note">Section</span><input data-f="title" value="' + esc(it.title) + '" placeholder="Section title"></div>'
          + '<div class="more"><label>Description</label><input data-f="description" value="' + esc(it.description) + '" placeholder="optional"></div><div class="fb-foot">' + tools + '</div></div>';
      }
      var more = '';
      if (CHOICE.indexOf(it.type) >= 0) more += '<label>Choices</label><textarea data-f="options" placeholder="One choice per line">' + esc((it.options || []).join('\n')) + '</textarea>';
      if (it.type === 'rating') {
        var s = it.scale || { min: 1, max: 5 };
        more += '<label>Scale</label><div class="fb-si"><select data-f="sc_min"><option value="1"' + (s.min !== 0 ? ' selected' : '') + '>from 1</option><option value="0"' + (s.min === 0 ? ' selected' : '') + '>from 0</option></select>'
          + '<select data-f="sc_max">' + [3, 4, 5, 7, 10].map(function (m) { return '<option value="' + m + '"' + (Number(s.max || 5) === m ? ' selected' : '') + '>to ' + m + '</option>'; }).join('') + '</select></div>'
          + '<label>Labels</label><div class="fb-si"><input data-f="sc_lo" value="' + esc(s.minLabel || '') + '" placeholder="lowest, e.g. Poor"><input data-f="sc_hi" value="' + esc(s.maxLabel || '') + '" placeholder="highest, e.g. Excellent"></div>';
      }
      more += '<label>Help text</label><input data-f="help" value="' + esc(it.help) + '" placeholder="optional, shown under the question">';
      if (it.showIf || it.dk) more += '<label>Show</label>' + questionBox(it, i);
      var sw = function (k: string, v: any, label: string) { return '<label class="sw"><input type="checkbox" role="switch" data-f="' + k + '"' + (v ? ' checked' : '') + '><span>' + label + '</span></label>'; };
      return '<div class="fb-item" data-i="' + i + '"><div class="top"><span class="note">' + n + '.</span><input data-f="label" value="' + esc(it.label) + '" placeholder="Question">'
        + '<select data-f="type" aria-label="Type">' + TYPES.map(function (t) { return '<option value="' + t[0] + '"' + (t[0] === it.type ? ' selected' : '') + '>' + esc(t[1]) + '</option>'; }).join('') + '</select></div>'
        + '<div class="more">' + more + '</div><div class="fb-foot">' + sw('required', it.required, 'Required')
        + (it.type !== 'photo' && it.type !== 'signature' ? sw('keep', it.keep, 'Keep the answer for the next entry') : '')
        + (!it.showIf && !it.dk && earlierItems(i).length ? '<button type="button" class="lnk" data-dk="1">+ Add condition</button>' : '') + tools + '</div></div>';
    }).join('') || '<div class="empty">No questions. Add one below.</div>';
    $('#bUnused').hidden = !S.B.unused.length;
    $('#bUnused').innerHTML = '<span class="note" style="align-self:center">Not in the form:</span>' + S.B.unused.map(function (q: any, i: any) { return '<button type="button" data-unused="' + i + '" title="Add this column back to the form">+ <span class="notranslate">' + esc(q.label) + '</span></button>'; }).join('');
    previewLater();
  }
  /** Opens one item of the list (id '' = close all) and puts the cursor in its name. */
  function openQuestion(id: any) {
    S.B.open = id; drawBuilder();
    var el = $('#bItems .fb-item'); if (!el) return;
    var r = el.getBoundingClientRect(); if (r.top < 0 || r.bottom > window.innerHeight) el.scrollIntoView({ block: 'center' });
    var inp = el.querySelector('.top input'); if (inp) inp.focus();
  }
  function itemOf(el: any) { var b = el.closest('[data-i]'); return b ? S.B.items[Number(b.dataset.i)] : null; }
  $('#bItems').addEventListener('input', function (e: any) {
    var t = e.target, it = itemOf(t), f = t.dataset.f; if (!it || !f) return;
    if (f === 'label' || f === 'help' || f === 'title' || f === 'description') it[f] = t.value;
    else if (f === 'options') it.options = t.value.split('\n').map(function (s: any) { return s.trim(); }).filter(Boolean);
    else if (f === 'si_v') it.showIf.value = t.value;
    else if (f === 'sc_lo' || f === 'sc_hi') { it.scale = it.scale || { min: 1, max: 5 }; it.scale[f === 'sc_lo' ? 'minLabel' : 'maxLabel'] = t.value; }
    previewLater();
  });
  $('#bItems').addEventListener('change', function (e: any) {
    var t = e.target, it = itemOf(t), f = t.dataset.f; if (!it || !f) return;
    previewLater();
    if (f === 'type') {
      // A question that already has answers keeps its column; the server refuses a change of kind that would clash.
      it.type = t.value;
      if (CHOICE.indexOf(it.type) >= 0 && !(it.options || []).length) it.options = ['Option 1', 'Option 2'];
      if (it.type === 'rating' && !it.scale) it.scale = { min: 1, max: 5, minLabel: '', maxLabel: '' };
      drawBuilder();
    } else if (f === 'required' || f === 'keep') it[f] = t.checked;
    else if (f === 'si_q') { it.showIf = t.value ? { q: t.value, op: 'eq', value: '' } : null; it.dk = !!it.showIf; if (it.showIf) { var src = S.B.items.filter(function (x: any) { return x.id === t.value; })[0]; it.showIf.value = src && CHOICE.indexOf(src.type) >= 0 ? src.options[0] || '' : src && src.type === 'yesno' ? 'TRUE' : ''; } drawBuilder(); }
    else if (f === 'si_op') { it.showIf.op = t.value; drawBuilder(); }
    else if (f === 'si_v') it.showIf.value = t.value;
    else if (f === 'sc_min' || f === 'sc_max') { it.scale = it.scale || { min: 1, max: 5 }; it.scale[f === 'sc_min' ? 'min' : 'max'] = Number(t.value); }
  });
  $('#bItems').addEventListener('click', function (e: any) {
    var b = e.target.closest('button'); if (!b) return;
    if (b.dataset.open !== undefined) return openQuestion(b.dataset.open);
    var box = b.closest('[data-i]'); if (!box) return;
    var i = Number(box.dataset.i), L = S.B.items;
    if (b.dataset.dk) { L[i].dk = true; return drawBuilder(); }
    if (b.dataset.mv) { var j = i + Number(b.dataset.mv); if (j < 0 || j >= L.length) return; var x = L[i]; L[i] = L[j]; L[j] = x; }
    if (b.dataset.dup) { var c = JSON.parse(JSON.stringify(L[i])); c.id = uid('q'); c.column = ''; S.B.open = c.id; c.label = c.label ? c.label + ' (copy)' : ''; L.splice(i + 1, 0, c); }
    if (b.dataset.rm) {
      if (L[i].kind === 'q' && L[i].column && !confirm('Remove this question? Existing answers remain in the table.')) return;
      var droppedId = L[i].id; if (L[i].column) S.B.unused.push(L[i]); L.splice(i, 1); S.B.open = '';
      L.forEach(function (q: any) { if (q.showIf && q.showIf.q === droppedId) { q.showIf = null; q.dk = false; } });
    }
    // A rule may only look at questions ABOVE: moving can break that, so drop the rules that now point down.
    L.forEach(function (q: any, k: any) { if (q.showIf && !L.slice(0, k).some(function (x: any) { return x.id === q.showIf.q; })) q.showIf = null; });
    S.dirty = true; drawBuilder();
  });
  $('#bEdit').addEventListener('click', function (e: any) {
    var b = e.target.closest('button'), next; if (!b) return;
    if (b.dataset.add === 'sec') next = { kind: 'section', id: uid('s'), title: '', description: '' };
    else if (b.dataset.add) next = { kind: 'q', id: uid('q'), column: '', label: '', help: '', type: 'text', required: true, options: [], scale: null, showIf: null };
    // A column whose question was removed: ask it again, with its old answers.
    else if (b.dataset.unused) next = Object.assign({ kind: 'q' }, S.B.unused.splice(Number(b.dataset.unused), 1)[0], { showIf: null });
    else return;
    S.B.items.push(next); S.dirty = true; openQuestion(next.id);
  });
  function packForm() {
    var sec = '', sections: any[] = [], questions: any[] = [];
    S.B.items.forEach(function (it: any) {
      if (it.kind === 'section') { sec = it.id; sections.push({ id: it.id, title: it.title, description: it.description }); return; }
      questions.push({ id: it.id, column: it.column, label: it.label, help: it.help, type: it.type, required: it.required, keep: !!it.keep,
        options: it.options, scale: it.scale, showIf: it.showIf && it.showIf.q ? it.showIf : null, section: sec });
    });
    var dest = ($$('input[name="bDest"]').filter(function (r) { return r.checked; })[0] || {}).value || 'portal';
    return { code: S.B.code || undefined, title: $('#bTitle').value.trim(), intro: $('#bIntro').value.trim(), enabled: $('#bOn').checked,
      audience: $('#bAud').value, destination: dest, sheet: dest === 'portal' ? null : { connection: $('#bConn').value, spreadsheet: $('#bSheetUrl').value.trim(), tab: $('#bTab').value.trim() },
      sections: sections, questions: questions };
  }
  function preview() {
    var b = packForm();
    $('#pvT').textContent = b.title || 'Untitled form'; $('#pvI').textContent = b.intro; $('#pvI').hidden = !b.intro;
    // Unsaved questions have no column yet: the preview keys their answers by question id, which is all it needs.
    DixiForm.render($('#pvQs'), { sections: b.sections, questions: b.questions.filter(function (q) { return q.label; }).map(function (q) { return Object.assign({}, q, { column: q.column || q.id }); }) });
  }
  function dest_() {
    var d = ($$('input[name="bDest"]').filter(function (r) { return r.checked; })[0] || {}).value || 'portal';
    $('#bSheet').hidden = d === 'portal';
    $('#bDestHint').textContent = d === 'portal' ? 'Answers are stored in Dixi and available to reports.'
      : d === 'sheet' ? 'Answers are stored in the Google Sheet only.'
        : 'Answers are stored in Dixi and in the Google Sheet.';
    if (d !== 'portal' && !S.sheets) {
      $('#bConn').innerHTML = '<option value="">Loading…</option>';
      fetch('_datasets/sheets').then(function (r) { return r.json(); }).then(function (j: any) { S.sheets = j.items || []; drawConn(); }).catch(function () { S.sheets = []; drawConn(); });
    } else if (d !== 'portal') drawConn();
  }
  function drawConn() {
    var ds = S.sheets || [];
    $('#bConn').innerHTML = ds.length ? '<option value="">Choose…</option>' + ds.map(function (c: any) {
      return '<option value="' + esc(c.id) + '"' + (c.writable ? '' : ' disabled') + (c.id === S.B.conn ? ' selected' : '') + '>' + esc(c.name) + (c.authMode === 'oauth' ? ' (signed in)' : ' (service account)') + (c.writable ? '' : ' — read-only') + '</option>';
    }).join('') : '<option value="">No Google Sheets connection</option>';
    var c = ds.filter(function (x: any) { return x.id === $('#bConn').value; })[0];
    $('#bConnHint').innerHTML = !ds.length ? 'An admin must add a Google Sheets connection with "Allow Forms to add rows" set to yes.'
      : c ? esc(c.how.charAt(0).toUpperCase() + c.how.slice(1)) + '.' : 'Read-only connections cannot add rows. Edit them on the Connections page.';
  }
  function saveBuilder() {
    var b = packForm();
    if (!b.title) { tabB('edit'); $('#bTitle').focus(); $('#bMsg').innerHTML = '<span class="bad">A form title is required.</span>'; return; }
    if (!b.questions.length) { $('#bMsg').innerHTML = '<span class="bad">Add at least one question.</span>'; return; }
    $('#bSave').disabled = true; $('#bMsg').textContent = 'Saving…';
    postColumns('_datasets/form/save', b).then(function (r: any) {
      var next = !S.cur || !hasForm(S.cur); flash('Form saved.'); S.dirty = false;
      return load().then(function () {
        var t = item(r.code); if (!t) return list();
        openTab(t, 'form'); $('#bMsg').innerHTML = '<span class="ok">✓ Saved.</span>';
        if (next && t.form.enabled) tabB('share');          // a new form: the next step is sending it
      });
    }).catch(function (e: any) {
      $('#bMsg').innerHTML = '<span class="bad">' + esc(e.message) + '</span>';
      var m = /^Question (\d+)\b/.exec(e.message), q = m && S.B.items.filter(function (x: any) { return x.kind === 'q'; })[Number(m[1]) - 1];
      if (q) { tabB('edit'); openQuestion(q.id); }          // the message names a question: open it
    }).then(function () { $('#bSave').disabled = false; });
  }
  $('#bTitle').addEventListener('input', previewLater); $('#bIntro').addEventListener('input', previewLater);
  $$('input[name="bDest"]').forEach(function (r) { r.addEventListener('change', dest_); });
  $('#bConn').addEventListener('change', function (this: any) { S.B.conn = this.value; drawConn(); });

  // ── events ──
  // Any edit in the form builder or the settings counts as unsaved; sharing a form saves by itself.
  ['input', 'change'].forEach(function (ev) {
    $('#bEdit').addEventListener(ev, function () { S.dirty = true; }); $('#bSet').addEventListener(ev, function () { S.dirty = true; });
    $('#pSet').addEventListener(ev, function (e: any) { if (e.target.id !== 'eDelCode') S.dirty = true; });
  });
  document.addEventListener('click', function (e) {
    var t = e.target!.closest('button,a,.drop,.lrow[data-mo]');
    if (t && t.dataset.menu) return openMenu(t);
    closeMenu();                                        // any other click closes the ⋯ menu
    if (!t) return;
    var d = t.dataset;
    if (d.chep) return copyText(linkForm(item(d.chep)));
    // where to go
    if (d.mo) return openTab(item(d.code), d.mo);
    if (d.tab) { if (leaveOk()) openTab(S.cur, d.tab); return; }
    if (t.id === 'amUp' || t.id === 'amFill') return openTab(S.cur, t.id === 'amUp' ? 'upload' : 'fill');
    if (t.id === 'dmRows' || t.id === 'dmHist') return openTab(S.cur, t.id === 'dmRows' ? 'data' : 'history');
    if (t.id === 'fBack') { if (leaveOk()) list(); return; }
    if (t.id === 'tHist') return allHistory();
    if (t.id === 'fNew') return $('#dNew').showModal();
    if (t.id === 'nwClose') return $('#dNew').close();
    if (d.moi) { $('#dNew').close(); return openNew(d.moi); }
    if (t.id === 'hReload') return loadHist('');
    // upload + data
    if (t.id === 'drop') return $('#upFile').click();
    if (t.id === 'upGo') return uploadFile();
    if (t.id === 'dataSql') return openSql();
    if (t.id === 'sqlClose') return $('#dSql').close();
    if (d.copyq) {
      var txt = $('#' + d.copyq).textContent;
      (navigator.clipboard ? navigator.clipboard.writeText(txt) : Promise.reject()).then(function () { flash('Copied.'); }, function () { window.prompt('Copy:', txt); });
      return;
    }
    if (d.undo && confirm('Undo this upload? Its rows will be removed.')) {
      post('_datasets/undo', { batch: d.undo }).then(function (r: any) {
        flash('Removed ' + r.removed + ' rows.');
        return load().then(function () { if (S.cur) S.cur = item(S.cur.code) || S.cur; loadHist(S.cur ? S.cur.code : ''); });
      }).catch(function (x: any) { flash(x.message, true); });
    }
    // settings
    if (d.rules) {
      var x = t.closest('[data-col]').querySelector('.colx');
      x.hidden = !x.hidden; t.setAttribute('aria-expanded', String(!x.hidden));
    }
    if (t.id === 'edSave') return saveEdit();
    if (t.id === 'edCancel' || t.id === 'bCancel') {
      if (!leaveOk()) return;
      if (S.cur) openTab(S.cur, sheetOnly(S.cur) ? 'form' : 'data'); else list();
      return;
    }
    if (t.id === 'eAddCol') { S.dirty = true; $('#eCols').insertAdjacentHTML('beforeend', columnRow(null)); }
    if (t.id === 'ePrep') return editPrep();
    if (d.prepv) return DixiPrep.version(d.code, Number(d.prepv));
    if (t.id === 'eFromFile') $('#eSample').click();
    if (d.cx) { S.dirty = true; t.closest('[data-col]').remove(); }
    if (d.cu) { var tr = t.closest('[data-col]'); if (tr.previousElementSibling) { S.dirty = true; tr.parentNode.insertBefore(tr, tr.previousElementSibling); } }
    if (t.id === 'eDel') {
      var code = S.edit && S.edit.code;
      if (!code) return;
      if ($('#eDelCode').value.trim() !== code) { flash('Enter the code to confirm.', true); return; }
      post('_datasets/delete', { code: code, confirm: code }).then(function () { S.dirty = false; flash('Deleted.'); return load().then(list); }).catch(function (er: any) { flash(er.message, true); });
    }
    // form: builder, sharing, filling in
    if (t.id === 'foNew') return openBuilder(S.cur);
    if (t.id === 'bTabEdit') tabB('edit');
    if (t.id === 'bTabSet') tabB('set');
    if (t.id === 'bTabPv') tabB('pv');
    if (t.id === 'bTabShare') tabB('share');
    if (t.id === 'bSave') saveBuilder();
    if (t.id === 'fInCopy') copyText($('#fInLink').value);
    if (t.id === 'fNewLink') createLink();
    if (d.copy) { var l = (S.links || []).filter(function (y: any) { return y.lid === d.copy; })[0]; if (l) copyText(l.url || new URL(l.path, location.href).href); }
    if (d.revoke && confirm('Revoke this link? It stops working and cannot be restored.')) {
      post('_datasets/links/revoke', { lid: d.revoke }).then(function () { flash('Link revoked.'); links(); }).catch(function (y: any) { flash(y.message, true); });
    }
    if (t.id === 'fSend') { e.preventDefault(); send(); }
    if (d.del && confirm('Delete this entry?')) {
      post('_datasets/row/delete', { code: S.cur.code, rowid: Number(d.del) }).then(function () { flash('Entry deleted.'); mine(); }).catch(function (y: any) { flash(y.message, true); });
    }
  });
  document.addEventListener('keydown', function (e) {
    if ($('#mnu').hidden) return;
    var b = document.querySelector('[data-menu][aria-expanded="true"]');
    if (e.key === 'Escape') { closeMenu(); if (b) b.focus(); }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      var L = $$('#mnu button, #mnu a'), i = L.indexOf(document.activeElement);
      e.preventDefault(); L[(i + (e.key === 'ArrowDown' ? 1 : L.length - 1) + (i < 0 && e.key === 'ArrowUp' ? 1 : 0)) % L.length].focus();
    }
  });
  window.addEventListener('scroll', closeMenu, true); window.addEventListener('resize', closeMenu); window.addEventListener('blur', closeMenu);
  $('#fForm').addEventListener('submit', function (e: any) { e.preventDefault(); send(); });
  $('#upFile').addEventListener('change', function (this: any) { pickFile(this.files[0]); });
  $('#eSample').addEventListener('change', function (this: any) { S.dirty = true; fromTemplate(this.files[0]); this.value = ''; });
  var dz = $('#drop');
  dz.addEventListener('dragover', function (e: any) { e.preventDefault(); dz.classList.add('on'); });
  dz.addEventListener('dragleave', function () { dz.classList.remove('on'); });
  dz.addEventListener('drop', function (e: any) { e.preventDefault(); dz.classList.remove('on'); pickFile(e.dataTransfer.files[0]); });
  $('#q').addEventListener('input', render);
  $('#tag').addEventListener('change', render);
  $('#hTable').addEventListener('change', function () { loadHist(''); });
  $('#eName').addEventListener('input', function (this: any) { if (!S.edit && !$('#eCode').dataset.tay) $('#eCode').value = slug(this.value); });
  $('#eCode').addEventListener('input', function (this: any) { this.dataset.tay = '1'; });
  // The cockpit opens a given item (a #form= link, for example) by changing this frame's #hash.
  window.addEventListener('hashchange', function () { if (leaveOk()) route(); });
  window.addEventListener('beforeunload', function (e) { if (S.dirty) { e.preventDefault(); e.returnValue = ''; } });
  load().then(function () { if (S.types.length) route(); }).catch(function (e: any) { $('#vList').hidden = false; $('#cards').innerHTML = '<div class="warn">' + esc(e.message) + '</div>'; });
})();
