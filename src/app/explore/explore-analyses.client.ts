// explore-analyses.client.ts — saved analyses of Explore: the page with the list, and the dialogs for naming, sharing and
// earlier versions. What is open and unsaved belongs to the canvas (explore-canvas.client.ts); the server is analyses.js.
// Served as _models/analyses.js, before canvas.js. U = { build, esc, get, post, modal, menu, toast } comes from the canvas.
// UI text is English; other languages come from the i18n layer.
(function () {
  'use strict';
  var API = '_analyses/', V = window.DixiViz;
  var ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20V4M4 20h16M8 16l4-5 3 3 5-7"/></svg>', LOCK = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>';
  function when(lead: string, t: any) {
    var d = new Date(t), n = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(d).setHours(0, 0, 0, 0)) / 86400000);
    return lead + (n <= 0 ? ' today' : n === 1 ? ' yesterday' : n <= 60 ? ' ' + V.own(n) + ' days ago' : ' ' + V.own(d.toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric' })));
  }
  function exact(t: any) { return new Date(t).toLocaleString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }); }
  function link(id: any) { return location.origin + location.pathname + '#analysis=' + id; }
  function copy(U: any, id: any) { var u = link(id), ok = function () { U.toast('Link copied. It opens only for people this analysis is shared with.'); }; if (navigator.clipboard) navigator.clipboard.writeText(u).then(ok, function () { prompt('Copy this link', u); }); else prompt('Copy this link', u); }

  /** Ask for a name; go(name) → a promise. An error stays in the dialog. */
  function name(U: any, title: string, value: any, button: string, go: any) {
    U.modal(title, '<div class="xc-row"><input class="btn" id="xann" maxlength="120" style="flex:1;text-align:left" placeholder="Name" aria-label="Name" value="' + U.esc(value) + '"></div><p class="note" id="xane" role="alert"></p>',
      [{ label: 'Cancel' }, { label: button, pri: 1, act: function (ov: any) {
        var v = ov.querySelector('#xann').value.trim(), er = ov.querySelector('#xane'); if (!v) { er.textContent = 'Enter a name.'; return false; }
        return go(v).then(null, function (e: any) { er.textContent = e.message; return false; });
      } }], function (ov: any) { var i = ov.querySelector('#xann'); i.focus(); i.select(); i.addEventListener('keydown', function (e: any) { if (e.key === 'Enter') ov.querySelector('.btn.primary').click(); }); });
  }

  /** Who may open and change it. a = the analysis with its grants (from get). */
  function share(U: any, a: any, done: any) {
    Promise.all([U.get(API + 'get?id=' + a.id), U.get(API + 'list')]).then(function (r) {
      var grants = (r[0].analysis.grants || []).map(function (g: any) { return { kieu: g.kieu, id: g.id, role: g.role }; }), groups = r[1].groups || [], warned = '';
      var known = groups.map(function (g: any) { return g.id; }); grants.forEach(function (g: any) { if (g.kieu === 'nhom' && known.indexOf(g.id) < 0) { groups = groups.concat([{ id: g.id, name: 'Another group' }]); known.push(g.id); } });
      var opt = function (list: any, v: any) { return list.map(function (x: any) { return '<option value="' + U.esc(x[0]) + '"' + (x[0] === v ? ' selected' : '') + '>' + U.esc(x[1]) + '</option>'; }).join(''); };
      U.modal('Share analysis', '<div id="xasg"></div><button class="btn sm" id="xasa">+ Add people</button><p class="note">Sharing an analysis does not share its model. Everyone sees the numbers of their own permitted rows.</p><p class="xc-warn" id="xasw" role="alert"></p>',
        [{ label: 'Copy link', act: function () { copy(U, a.id); return false; } }, { label: 'Cancel' }, { label: 'Save', pri: 1, act: function (ov: any) {
          var w = ov.querySelector('#xasw'), b = { id: a.id, grants: grants.filter(function (g: any) { return g.kieu === 'all' || g.id; }) }, key = JSON.stringify(b.grants);
          return U.post(API + 'share', Object.assign({ check: true }, b)).then(function (c: any) {
            // Said before it is shared, once: the second click shares anyway.
            if (c.cannotOpen.length && warned !== key) { warned = key; w.textContent = 'Not able to open it yet, because the model is not shared with them: ' + V.own(c.cannotOpen.join(', ')) + '. Ask the model owner (' + V.own(c.modelOwner) + '). Click Save again to share anyway.'; return false; }
            return U.post(API + 'share', b).then(function (x: any) { U.toast(x.grants.length ? 'Analysis shared.' : 'This analysis is private now.'); if (done) done(x.analysis); });
          }).then(null, function (e: any) { w.textContent = e.message; return false; });
        } }], function (ov: any) {
          var draw = function () {
            ov.querySelector('#xasg').innerHTML = grants.map(function (g: any, i: any) {
              return '<div class="xc-row"><select class="sel" data-gk="' + i + '" aria-label="Who">' + opt([['nguoi', 'Person'], ['nhom', 'Group'], ['all', 'All signed-in users']], g.kieu) + '</select>'
                + (g.kieu === 'nguoi' ? '<input class="btn notranslate" style="flex:1;min-width:190px;text-align:left" placeholder="name@company.com" aria-label="Email" data-gi="' + i + '" value="' + U.esc(g.id) + '">' : g.kieu === 'nhom' ? '<select class="sel" style="flex:1" aria-label="Group" data-gi="' + i + '">' + opt([['', 'Select a group']].concat(groups.map(function (x: any) { return [x.id, x.name === 'Another group' ? x.name : V.own(x.name)]; })), g.id) + '</select>' : '<span style="flex:1"></span>')
                + '<select class="sel" data-gr="' + i + '" aria-label="Access">' + opt([['view', 'Can view'], ['edit', 'Can edit']], g.role) + '</select><button class="btn sm" data-gx="' + i + '" title="Remove" aria-label="Remove">✕</button></div>'; }).join('') || '<p class="note">Only you can open this analysis.</p>';
          };
          ov.querySelector('#xasa').addEventListener('click', function () { grants.push({ kieu: 'nguoi', id: '', role: 'view' }); draw(); });
          ov.addEventListener('click', function (e: any) { var x = e.target.closest('[data-gx]'); if (x) { grants.splice(+x.getAttribute('data-gx'), 1); draw(); } });
          ov.addEventListener('change', function (e: any) {
            var t = e.target, i; if ((i = t.getAttribute('data-gk')) !== null) { grants[+i].kieu = t.value; grants[+i].id = ''; draw(); }
            if ((i = t.getAttribute('data-gi')) !== null) grants[+i].id = t.value.trim(); if ((i = t.getAttribute('data-gr')) !== null) grants[+i].role = t.value; });
          draw();
        });
    }).catch(function (e: any) { U.toast(e.message); });
  }

  /** Earlier versions: who saved, when; one of them can come back (as a new version, so nothing is lost). */
  function versions(U: any, a: any, done: any) {
    U.get(API + 'versions?id=' + a.id).then(function (r: any) {
      var ov = U.modal('Versions', '<p class="note">The last 20 saves are kept. Restoring one adds it as the newest version.</p>' + r.versions.map(function (v: any) {
        return '<div class="xc-row" style="border-bottom:1px solid var(--line);padding:4px 0"><b style="min-width:88px">Version ' + v.n + '</b><span style="flex:1"><span class="notranslate">' + U.esc(v.by) + '</span> · ' + exact(v.at) + ' · <span>' + v.views + (v.views === 1 ? ' view' : ' views') + '</span>' + (v.from ? ' · <span>restored from version ' + v.from + '</span>' : '') + '</span>'
          + (v.n === r.rev ? '<span class="note">current</span>' : '<button class="btn sm" data-vr="' + v.n + '">Restore</button>') + '</div>'; }).join(''));
      ov.addEventListener('click', function (e: any) {
        var b = e.target.closest('[data-vr]'); if (!b) return; b.disabled = true;
        U.post(API + 'restore', { id: a.id, n: +b.getAttribute('data-vr') }).then(function (x: any) { ov.remove(); U.toast('Version restored.'); done(x.analysis); }, function (er: any) { b.disabled = false; U.toast(er.message); });
      });
    }).catch(function (e: any) { U.toast(e.message); });
  }

  /** The page «Analyses»: one row each — name, model and number of views, freshness, whose. */
  function list(el: any, U: any, open: any) {
    var S: Dict = { q: '', all: false, d: null };
    function load() { return U.get(API + 'list' + (S.all ? '?all=1' : '')).then(function (d: any) { S.d = d; draw(); }).catch(function (e: any) { el.innerHTML = '<p class="note">' + U.esc(e.message) + '</p>'; }); }
    function row(a: any) {
      var sub = a.open ? '<span class="notranslate">' + U.esc(a.modelName) + '</span> · <span>' + a.views + (a.views === 1 ? ' view' : ' views') + '</span>' : a.modelGone ? '<span>The model was deleted</span>' : '<span>Ask ' + U.esc(V.own(a.modelOwner)) + ' for access to the model</span>';
      return '<div class="xl-r' + (a.open ? '' : ' off') + '" data-an="' + a.id + '"><span>' + (a.open ? ICON : LOCK) + '</span><div class="xl-n"><button class="lnk notranslate" data-an="' + a.id + '">' + U.esc(a.name) + '</button></div><div class="xl-m">' + sub + '</div>'
        + '<div class="xl-m"><span title="' + U.esc(V.own(exact(a.updated) + ' · ' + a.by)) + '">' + when('Updated', a.updated) + '</span></div><div class="xl-m">' + (a.yours ? a.shared ? 'Yours, shared' : 'Yours' : '<span title="' + U.esc(V.own(a.owner)) + '">Shared by ' + U.esc(V.own(a.owner.split('@')[0])) + '</span>') + '</div>'
        + (a.canEdit ? '<button class="xl-x" data-more="' + a.id + '" title="More actions" aria-label="More actions" aria-haspopup="menu">⋯</button>' : '<span></span>') + '</div>';
    }
    function draw() {
      var d = S.d, q = S.q.toLowerCase(), items = d.analyses.filter(function (a: any) { return !q || (a.name + ' ' + (a.modelName || '') + ' ' + a.owner).toLowerCase().indexOf(q) >= 0; }), had = el.querySelector('#xlq');
      var rows = items.map(row).join('') || '<p class="note" style="padding:14px">' + (d.analyses.length ? 'No matches.' : d.canSave ? 'No saved analyses yet. Build a view in Explore, then click Save.' : 'No analyses are available in this demo.') + '</p>';
      if (had) { el.querySelector('#xll').innerHTML = rows; return; }
      el.innerHTML = '<div class="xc-row"><input class="btn" id="xlq" style="width:260px;text-align:left" placeholder="Search analyses" aria-label="Search analyses" value="' + U.esc(S.q) + '">' + (d.admin ? '<label class="xc-radio"><input type="checkbox" id="xla"' + (S.all ? ' checked' : '') + '> Everyone’s analyses</label>' : '') + '<span style="flex:1"></span>' + (d.canSave && U.build ? '<button class="btn primary" data-new="1">+ New analysis</button>' : '') + '</div>'
        + '<div class="xl" id="xll">' + rows + '</div>'
        + (d.deleted.length ? '<details class="xl-t"><summary>Trash (' + d.deleted.length + ')</summary>' + d.deleted.map(function (a: any) { return '<div class="xc-row"><span class="notranslate" style="flex:1">' + U.esc(a.name) + '</span><span class="note">' + when('Deleted', a.deletedAt) + '</span><button class="btn sm" data-back="' + a.id + '">Restore</button></div>'; }).join('') + '<p class="note">Deleted analyses are removed for good after 30 days.</p></details>' : '');
    }
    function redo() { el.innerHTML = ''; return load(); }
    el.innerHTML = '<p class="note">Loading…</p>';
    if (!el._xl) { el._xl = 1;
      el.addEventListener('input', function (e: any) { if (e.target.id === 'xlq') { S.q = e.target.value; draw(); } });
      el.addEventListener('change', function (e: any) { if (e.target.id === 'xla') { S.all = e.target.checked; redo(); } });
      el.addEventListener('click', function (e: any) {
        var x = e.target, m = x.closest('[data-more]'), b = x.closest('[data-back]'), r = x.closest('[data-an]'), a: any;
        if (x.closest('[data-new]')) return open(null);
        if (b) return U.post(API + 'restore', { id: b.getAttribute('data-back') }).then(redo, function (er: any) { U.toast(er.message); });
        if (m) {
          a = S.d.analyses.filter(function (y: any) { return y.id === m.getAttribute('data-more'); })[0]; var at = m.getBoundingClientRect(); e._xc = 1;
          return U.menu(at.right - 200, at.bottom + 4, ([a.open ? { label: 'Open', act: function () { open(a.id); } } : { label: 'Open', dis: true },
            { label: 'Rename…', act: function () { name(U, 'Rename analysis', a.name, 'Rename', function (v: any) { return U.post(API + 'rename', { id: a.id, name: v }).then(redo); }); } }] as any[])
            .concat(a.canManage ? [{ label: 'Share…', act: function () { share(U, a, redo); } }, { sep: 1 }, { label: 'Delete', act: function () { if (confirm('Delete ' + V.own('"' + a.name + '"') + '? It stays in the trash for 30 days.')) U.post(API + 'delete', { id: a.id }).then(redo, function (er: any) { U.toast(er.message); }); } }] : []));
        }
        if (r) { a = S.d.analyses.filter(function (y: any) { return y.id === r.getAttribute('data-an'); })[0]; if (a.open) open(a.id); else U.toast(a.modelGone ? 'The model of this analysis was deleted. It opens again when the model is restored.' : 'You have no access to the model of this analysis. Ask its owner: ' + V.own(a.modelOwner)); }
      });
    }
    load();
  }
  var CSS = '.xl{border:1px solid var(--line);border-radius:10px;background:var(--surface);margin-top:8px}.xl-r{display:grid;grid-template-columns:18px minmax(0,1.6fr) minmax(0,1.4fr) minmax(130px,auto) minmax(110px,auto) 34px;gap:4px 14px;align-items:center;min-height:52px;padding:6px 14px;border-bottom:1px solid var(--line);cursor:pointer}.xl-r:last-child{border-bottom:0}.xl-r:hover{background:var(--surface-2)}'
    + '.xl-r svg{width:18px;height:18px;fill:none;stroke:var(--muted);stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round;display:block}.xl-r.off .lnk{color:var(--muted)}.xl-n .lnk{border:0;background:none;padding:0;font:inherit;font-weight:600;color:var(--text);cursor:pointer;text-align:left;overflow-wrap:anywhere}.xl-r:hover .lnk{text-decoration:underline}.xl-m{color:var(--muted);font-size:12.5px;overflow-wrap:anywhere}'
    + '.xl-x{border:0;background:none;color:var(--muted);font-size:18px;cursor:pointer;border-radius:6px;height:32px}.xl-x:hover{background:var(--brand-soft)}.xl-t{margin-top:14px;font-size:13px}@media(max-width:760px){.xl-r{grid-template-columns:18px minmax(0,1fr) 34px;padding:10px 12px}.xl-r .xl-m{grid-column:2/-1}.xl-r .xl-x{grid-column:3;grid-row:1}}';
  window.DIXI_ANALYSES = { list: list, share: share, versions: versions, name: name, copy: copy, when: when, css: CSS };
})();
