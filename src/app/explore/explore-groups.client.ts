// explore-groups.client.ts — fields made by choosing instead of writing: groups of values («Flagship» = Store 01, Store 04)
// and ranges of a number («100 – <200»). What was chosen is kept with the field ({ def } in query/engine.js), and the formula is
// written from it, so everything that knows formulas knows these. Served as _models/groups.js, before canvas.js.
// UI text is English; other languages come from the i18n layer.
(function () {
  'use strict';
  var Q = window.DixiQuery, V = window.DixiViz;
  var bad = function (o: any, m: any) { return '<span style="color:var(--err)">✕ <span>' + o.esc(m) + '</span></span>'; };
  function nameField(o: any, name: any) { return '<div class="xc-row"><input class="btn" id="xgn" style="flex:1;text-align:left" placeholder="Name" value="' + o.esc(name) + '"></div>'; }
  function finish(o: any, ov: any, def: any) {
    var name = ov.querySelector('#xgn').value.trim(), err = '';
    if (!name) err = 'Enter a name.'; else if (/[[\]]/.test(name)) err = 'A name cannot contain [ or ].'; else if (o.names(name)) err = 'A field with this name already exists.';
    var expr = ''; if (!err) { try { expr = Q.defExpr(def); def = Q.checkDef(def); } catch (e) { err = e.message; } }
    if (err) { ov.querySelector('#xgv').innerHTML = bad(o, err); return false; }
    o.save(name, expr, 'number', def);
  }

  /** o = { esc, modal, post, modelId, F (the field), editing, name, names, save(name, expr, format, def), filters(), calcs() } */
  function groups(o: any) {
    var esc = o.esc, d = o.editing ? JSON.parse(JSON.stringify(o.editing.def)) : { kind: 'group', col: o.F.label, groups: o.start && o.start.length ? [{ name: V.shown('Group ' + V.own(1)), values: o.start }] : [], other: V.shown('Other') }, vals: any = null, picked: Dict = {}, search = '', known = o.editing ? o.editing.def.rest : null;
    var where = function () { var m: Dict = {}; d.groups.forEach(function (g: any, i: any) { g.values.forEach(function (v: any) { m['=' + v] = i; }); }); return m; };
    o.modal(o.editing ? 'Edit group' : 'Create group', nameField(o, o.editing ? o.editing.label : V.shown(V.own(o.F.label) + ' (group)')) + '<div class="note">From the field ' + esc(V.own(d.col)) + '. Select values, then add them to a group.</div>'
      + '<div class="xg"><div><input class="btn" id="xgq" placeholder="Search values" style="width:100%;text-align:left;margin-bottom:6px"><div class="xc-vals" id="xgl"><p class="note">Loading…</p></div><button class="btn sm" id="xgnew">+ New group from the selection</button></div><div id="xgg"></div></div>'
      + '<div class="xc-row"><span>Everything else</span><label class="xc-radio"><input type="radio" name="xgo" value="other"> goes to</label><input class="btn" id="xgother" style="width:130px;text-align:left" aria-label="Name of the rest"><label class="xc-radio"><input type="radio" name="xgo" value="keep"> keeps its own name</label></div><div id="xgv" class="note"></div>',
      [{ label: 'Cancel' }, { label: o.editing ? 'Save' : 'Create', pri: 1, act: function (ov: any) {
        d.other = ov.querySelector('[name=xgo]:checked').value === 'keep' ? null : ov.querySelector('#xgother').value.trim() || V.shown('Other');
        var r = finish(o, ov, d); return r;
      } }], function (ov: any) {
        var $ = function (s: string): any { return ov.querySelector(s); };
        $('[name=xgo][value=' + (d.other === null ? 'keep' : 'other') + ']').checked = true; $('#xgother').value = d.other === null ? V.shown('Other') : d.other;
        var draw = function () {
          var at = where();
          if (vals) {
            var free = vals.filter(function (v: any) { return !(('=' + v[0]) in at) && (!search || String(v[0]).toLowerCase().indexOf(search) >= 0); });
            $('#xgl').innerHTML = free.slice(0, 300).map(function (v: any) { return '<label><input type="checkbox" data-v="' + esc(v[0]) + '"' + (picked['=' + v[0]] ? ' checked' : '') + '> <span class="notranslate">' + esc(v[0]) + '</span> ' + (known && known.indexOf(String(v[0])) < 0 ? '<span class="tag">new</span> ' : '') + '<span class="note">' + Number(v[1]).toLocaleString('en-US') + '</span></label>'; }).join('')
              + (free.length > 300 ? '<div class="note">' + (free.length - 300) + ' more. Search to find them.</div>' : '') || '<p class="note">Every value is in a group.</p>';
          }
          $('#xgg').innerHTML = d.groups.map(function (g: any, i: any) {
            return '<div class="xg-g"><div class="xc-row" style="margin:0"><input class="btn" data-gn="' + i + '" value="' + esc(g.name) + '" style="flex:1;text-align:left" aria-label="Group name"><button class="btn sm" data-ga="' + i + '">Add selection</button><button class="btn sm" data-gd="' + i + '" title="Remove group">✕</button></div>'
              + '<div>' + g.values.map(function (v: any, j: any) { return '<span class="xg-v"><span class="notranslate">' + esc(v) + '</span><b data-gx="' + i + '|' + j + '" title="Take out">✕</b></span>'; }).join('') + '</div></div>'; }).join('') || '<p class="note">No groups yet. Select values on the left.</p>';
        };
        var take = function () { var ks = Object.keys(picked).filter(function (k) { return picked[k]; }).map(function (k) { return k.slice(1); }); picked = {}; return ks; };
        draw();
        o.post('_models/values', { id: o.modelId, col: o.F.col, spec: { filters: o.filters(), calcs: o.calcs() } }).then(function (j: any) {
          vals = j.rows.filter(function (r: any) { return r[0] !== null && r[0] !== undefined && r[0] !== ''; }).map(function (r: any) { return [String(r[0]), r[1]]; });
          if (known) { var at = where(), n = vals.filter(function (v: any) { return !(('=' + v[0]) in at) && known.indexOf(v[0]) < 0; }).length; if (n) $('#xgv').innerHTML = n === 1 ? '1 value is new since this group was saved.' : n + ' values are new since this group was saved.'; }
          draw();
        }).catch(function (e: any) { $('#xgl').innerHTML = bad(o, e.message); });
        $('#xgq').addEventListener('input', function (e: any) { search = e.target.value.toLowerCase(); draw(); });
        ov.addEventListener('change', function (e: any) { var v = e.target.getAttribute('data-v'); if (v !== null) picked['=' + v] = e.target.checked; });
        ov.addEventListener('input', function (e: any) { var i = e.target.getAttribute('data-gn'); if (i !== null) d.groups[+i].name = e.target.value; });
        ov.addEventListener('click', function (e: any) {
          var t = e.target, x, ks;
          if (t.id === 'xgnew') { ks = take(); if (!ks.length) { $('#xgv').innerHTML = 'Select at least one value.'; return; } $('#xgv').innerHTML = ''; d.groups.push({ name: ks.length === 1 ? ks[0] : V.shown('Group ' + V.own(d.groups.length + 1)), values: ks }); draw(); var n = $('[data-gn="' + (d.groups.length - 1) + '"]'); n.focus(); n.select(); }
          if ((x = t.getAttribute('data-ga')) !== null) { d.groups[+x].values = d.groups[+x].values.concat(take()); draw(); }
          if ((x = t.getAttribute('data-gd')) !== null) { d.groups.splice(+x, 1); draw(); }
          if ((x = t.getAttribute('data-gx')) !== null) { ks = x.split('|'); var g = d.groups[+ks[0]]; g.values.splice(+ks[1], 1); if (!g.values.length) d.groups.splice(+ks[0], 1); draw(); }
        });
        // What is left over now is remembered, so that values that appear later can be pointed out.
        ov._rest = function () { var at = where(); return vals && vals.length <= 300 ? vals.map(function (v: any) { return v[0]; }).filter(function (v: any) { return !(('=' + v) in at); }) : undefined; };
        var save = o.save; o.save = function (name: any, expr: any, fmt: any, def: any) { def.rest = ov._rest(); save(name, expr, fmt, def); };
      });
  }

  function bins(o: any) {
    var esc = o.esc, d = o.editing ? JSON.parse(JSON.stringify(o.editing.def)) : { kind: 'bins', col: o.F.label, size: 0, start: 0 };
    var read = function (ov: any) {
      if (ov.querySelector('[name=xgb]:checked').value === 'edges') return { kind: 'bins', col: d.col, edges: ov.querySelector('#xge').value.split(/[;,\s]+/).filter(Boolean).map(Number) };
      return { kind: 'bins', col: d.col, size: Number(ov.querySelector('#xgs').value), start: Number(ov.querySelector('#xgt').value) || 0 };
    };
    o.modal(o.editing ? 'Edit ranges' : 'Create ranges', nameField(o, o.editing ? o.editing.label : V.shown(V.own(o.F.label) + ' (ranges)')) + '<div class="note">Ranges of ' + esc(V.own(d.col)) + '. A range includes its lower bound and not its upper bound.</div>'
      + '<div class="xc-row"><label class="xc-radio"><input type="radio" name="xgb" value="size"> Same width:</label><input class="btn" id="xgs" type="number" step="any" style="width:110px" aria-label="Width"><span>starting at</span><input class="btn" id="xgt" type="number" step="any" style="width:100px" aria-label="Start"></div>'
      + '<div class="xc-row"><label class="xc-radio"><input type="radio" name="xgb" value="edges"> Own bounds:</label><input class="btn" id="xge" style="flex:1;text-align:left" placeholder="0, 100, 500, 1000"></div><div id="xgi" class="note"></div><div id="xgv" class="note"></div>',
      [{ label: 'Cancel' }, { label: o.editing ? 'Save' : 'Create', pri: 1, act: function (ov: any) { return finish(o, ov, read(ov)); } }], function (ov: any) {
        var $ = function (s: string): any { return ov.querySelector(s); };
        $('[name=xgb][value=' + (d.edges ? 'edges' : 'size') + ']').checked = true; $('#xge').value = (d.edges || []).join(', '); $('#xgs').value = d.size || ''; $('#xgt').value = d.start || 0;
        limits(o).then(function (r: any) {
          $('#xgi').innerHTML = '<span>Values from</span> <b class="notranslate">' + Number(r.lo).toLocaleString('en-US') + '</b> <span>to</span> <b class="notranslate">' + Number(r.hi).toLocaleString('en-US') + '</b>';
          if (!o.editing && !$('#xgs').value) { var s = Q.suggestBins(r.lo, r.hi); $('#xgs').value = s.size; $('#xgt').value = s.start; }
        }).catch(function (e: any) { $('#xgi').innerHTML = bad(o, e.message); if (!$('#xgs').value) $('#xgs').value = 1; });
        ['xgs', 'xgt'].forEach(function (k) { $('#' + k).addEventListener('input', function () { $('[name=xgb][value=size]').checked = true; }); }); $('#xge').addEventListener('input', function () { $('[name=xgb][value=edges]').checked = true; });
      });
  }
  /** Lowest and highest value of a number field in the current date filter. */
  function limits(o: any) {
    return o.post('_models/query', { id: o.modelId, spec: { dims: [], measures: [{ col: o.F.col, fn: 'min' }, { col: o.F.col, fn: 'max' }], filters: o.filters(), calcs: o.calcs() } }).then(function (j: any) {
      var r = j.rows[0] || []; if (r[0] === null || r[0] === undefined) throw new Error(V.own('"' + o.F.label + '"') + ' has no values for the current date filter.');
      return { lo: Number(r[0]), hi: Number(r[1]) };
    });
  }
  var CSS = '.xg{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.2fr);gap:14px;margin:8px 0}.xg .xc-vals{max-height:260px;overflow:auto;margin-bottom:6px}.xg-g{border:1px solid var(--line);border-radius:8px;padding:8px;margin-bottom:8px}'
    + '.xg-v{display:inline-flex;gap:6px;background:var(--surface-2);border-radius:999px;padding:1px 9px;margin:6px 4px 0 0;font-size:12px}.xg-v b{cursor:pointer;font-weight:600;color:var(--muted)}@media(max-width:700px){.xg{grid-template-columns:1fr}}';
  var st = document.createElement('style'); st.textContent = CSS; document.head.appendChild(st);
  window.DIXI_GROUPS = { groups: groups, bins: bins, limits: limits };
})();
