// areamaps.client.ts — Settings → «Maps» (admins): the areas of filled maps in Explore. Server side: areamaps.js.
// The shapes are drawn before anything is saved, by the same code that draws the chart (viz/marks.js).
(function () {
  'use strict';
  var K: Dict = {}, box: any = null, MAPS: any = null, E: any = null;        // E: the map being added or changed { id?, name, text (the file), file, r (what the server read), err }
  function esc(v: any) { return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c as '&']; }); }
  function $(id: string) { return document.getElementById(id); }
  var num = function (n: any) { return Number(n || 0).toLocaleString('en-US'); };
  /** One sentence in an element of its own: the language layer translates text by text. */
  function say(s: string) { return '<span>' + s + '</span>'; }
  function call(what: string, body?: string) {
    return fetch('_maps/' + what, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: body } : { cache: 'no-store' })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (j: any) { if (!r.ok) throw Object.assign(new Error(j.error || 'HTTP ' + r.status), { j: j }); return j; }); });
  }
  // The file goes as it is, not parsed and written again: a large one is read once, on the server.
  function body(o: any) { var s = JSON.stringify(o); return E && E.text ? s.slice(0, -1) + (s.length > 2 ? ',' : '') + '"geo":' + E.text + '}' : s; }

  function settings(el: any, kit: any) {
    K = kit; box = el; if (!box) return; box.hidden = !kit.admin; if (!kit.admin) return;
    if (!MAPS) box.innerHTML = '<h3>Maps</h3><p class="note">Loading…</p>';
    call('list').then(function (d: any) { MAPS = d.maps; draw(); }).catch(function (e: any) { box.innerHTML = '<h3>Maps</h3><p class="note">' + esc(e.message) + '</p>'; });
  }
  function picture(areas: any) {
    var W = Math.min(520, Math.max(260, box.clientWidth - 40)), H = Math.round(W * 0.62);
    return '<svg width="' + W + '" height="' + H + '" style="display:block;max-width:100%;border:1px solid var(--line);border-radius:8px;background:var(--surface)" role="img" aria-label="Preview of the map">' + window.DixiMarks.project(areas, W, H, 10).map(function (a: any) {
      return '<path d="' + a.d + '" style="fill:var(--brand-soft);stroke:var(--brand);stroke-width:.8;stroke-linejoin:round"><title>' + esc(a.n) + '</title></path>'; }).join('') + '</svg>';
  }
  function draw() {
    var h = '<h3>Maps</h3><p class="note" style="margin-top:0">Areas for the chart "Filled map" in Explore, such as sales regions. Dixi has no borders of its own: upload a GeoJSON file with the areas your data uses. Everyone who can explore data sees the names of all areas, so a map file must not hold confidential names.</p>';
    if (!E) {
      h += MAPS.map(function (m: any) { return '<div class="field"><div class="actions" style="margin:0"><b translate="no">' + esc(m.name) + '</b><span class="note">' + num(m.areas) + ' areas · names from "<span translate="no">' + esc(m.prop) + '</span>"</span><button class="btn sm" data-map="edit" data-id="' + esc(m.id) + '">Change</button><button class="btn sm danger" data-map="delete" data-id="' + esc(m.id) + '">Delete…</button></div></div>'; }).join('')
        + '<div class="actions"><button class="btn' + (MAPS.length ? '' : ' primary') + '" data-map="add">Add a map</button></div>';
      box.innerHTML = h; return;
    }
    var r = E.r, p = E.props || [], can = r || (E.id && !E.file);      // a file that could not be read: nothing to save
    h += '<div class="field"><label for="mpF">' + (E.id ? 'New file (only to replace the areas)' : 'GeoJSON file') + '</label><input type="file" id="mpF" accept=".geojson,.json,application/geo+json,application/json"' + (E.file ? ' hidden' : '') + '>' + (E.file ? '<div class="actions" style="margin:0"><button class="btn sm" data-map="pick">Choose another file</button><span class="note" translate="no">' + esc(E.file) + '</span></div>' : '') + '<p class="note" style="margin:4px 0 0">Up to 10 MB, with longitude and latitude (WGS 84).</p></div>';
    if (p.length) h += '<div class="field"><label for="mpP">Property with the names of the areas</label><select class="sel" id="mpP" style="width:auto;max-width:100%" translate="no">' + p.map(function (x: any) { return '<option value="' + esc(x.name) + '"' + (x.name === E.prop ? ' selected' : '') + '>' + esc(x.name + ': ' + x.sample.join(', ')) + (x.distinct > x.sample.length ? '…' : '') + '</option>'; }).join('') + '</select><p class="note" style="margin:4px 0 0">These names must match the values in your data. Case and accents do not matter.</p></div>';
    if (E.busy) h += '<p class="note">Reading the file…</p>';
    if (r) {
      h += '<div class="field">' + picture(r.areas) + '<p class="note" style="margin:6px 0 0">' + say(num(r.areas.length) + ' areas.') + (r.merged ? ' ' + say(num(r.merged) + ' shapes share a name with another and were joined to it.') : '')
        + (r.kept < r.points ? ' ' + say(num(r.points) + ' points were reduced to ' + num(r.kept) + ', which a screen shows the same way.') : '') + (r.dropped ? ' ' + say(num(r.dropped) + ' very small parts, such as islets, were left out.') : '') + '</p>'
        + '<details style="margin-top:4px"><summary class="note" style="cursor:pointer">Names of the areas</summary><p class="note" translate="no" style="max-height:160px;overflow:auto">' + r.areas.map(function (a: any) { return a.n; }).sort(function (a: any, b: any) { return a.localeCompare(b); }).map(esc).join(' · ') + '</p></details></div>';
    }
    if (can) h += '<div class="field"><label for="mpN">Name of the map</label><input class="btn" id="mpN" maxlength="80" style="width:260px;max-width:100%;text-align:left" value="' + esc(E.name) + '" placeholder="e.g. Sales regions"></div>';
    h += '<p class="note" id="mpE" role="alert" style="color:var(--err)">' + esc(E.err || '') + '</p><div class="actions">' + (can ? '<button class="btn primary" data-map="save">Save</button>' : '') + '<button class="btn" data-map="cancel">Cancel</button></div>';
    box.innerHTML = h;
  }
  function check(prop?: any) {
    var mine = E; E.err = ''; E.busy = true; E.r = null; draw();
    return call('check', body(prop ? { prop: prop } : {})).then(function (r: any) { if (E !== mine) return; E.busy = false; E.r = r; E.props = r.props; E.prop = r.prop; draw(); })
      .catch(function (e: any) { if (E !== mine) return; E.busy = false; E.err = e.message; if (e.j && e.j.props) { E.props = e.j.props; E.prop = e.j.prop; } draw(); });
  }
  document.addEventListener('input', function (e) { if (E && e.target && e.target.id === 'mpN') E.name = e.target.value; });
  document.addEventListener('change', function (e) {
    var t = e.target; if (!box || !E || !t) return;
    if (t.id === 'mpP') check(t.value);
    if (t.id !== 'mpF' || !t.files[0]) return;
    var f = t.files[0], mine = E; E.file = f.name; E.text = ''; E.r = null; E.props = null;
    if (f.size > 10 * 1024 * 1024) { E.err = 'The file is larger than 10 MB. Use one with less detail.'; return draw(); }
    f.text().then(function (s: any) {
      if (E !== mine) return;
      s = s.replace(/^\uFEFF/, '').trim(); try { JSON.parse(s); } catch (x) { E.err = 'This file is not valid JSON.'; return draw(); }
      E.text = s; if (!E.name) E.name = f.name.replace(/\.(geo)?json$/i, '').replace(/[_-]+/g, ' ').slice(0, 80); check();
    });
  });
  document.addEventListener('click', function (e) {
    var b = e.target!.closest && e.target!.closest('[data-map]'); if (!b || !box || !box.contains(b)) return;
    var w = b.dataset.map, m = (MAPS || []).filter(function (x: any) { return x.id === b.dataset.id; })[0];
    if (w === 'add') { E = { name: '' }; draw(); }
    if (w === 'cancel') { E = null; draw(); }
    if (w === 'pick') { var fi = document.getElementById('mpF'); if (fi) fi.click(); }
    if (w === 'edit') { E = { id: m.id, name: m.name }; draw(); call('get?id=' + m.id).then(function (j: any) { if (E && E.id === m.id && !E.file) { E.r = { areas: j.areas }; draw(); } }).catch(function (x: any) { K.toast(x.message, true); }); }
    if (w === 'delete') K.confirm('<h3>Delete the map "' + esc(m.name) + '"</h3><p class="note">Charts in Explore and in dashboards that use it show a message instead. Reports already published keep their own copy.</p>', function () {
      call('delete', JSON.stringify({ id: m.id })).then(function (d: any) { MAPS = d.maps; draw(); K.toast('The map was deleted.'); }).catch(function (x: any) { K.toast(x.message, true); }); });
    if (w === 'save' && (E.r || (E.id && !E.file))) {
      b.disabled = true; var o: Dict = { name: E.name }; if (E.id) o.id = E.id; if (E.text) o.prop = E.prop;
      call('save', body(o)).then(function (d: any) { MAPS = d.maps; E = null; draw(); K.toast('The map is saved. Select it in Explore: Marks → Filled map.'); }).catch(function (x: any) { b.disabled = false; $('mpE')!.textContent = E.err = x.message; });
    }
  });
  window.DIXI_MAPS = { settings: settings };
})();
