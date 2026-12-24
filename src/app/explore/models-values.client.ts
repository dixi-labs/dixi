// models-values.client.ts — «Values of a field» in the model editor: the order its values stand in and a color for each, said
// once and used by every chart, table and filter (query/look.js). Served as _models/values.js, before manage.js, which opens it.
//   DIXI_VALUES.open({ column, modelId, dateFilter, changed, modal, post, done(order, colors) })
// Moving works with a mouse, a finger, the arrow keys and the ↑ ↓ buttons. Nothing is saved here: the model is saved by its editor.
(function () {
  'use strict';
  var L = window.DixiLook, SHOW = 300;
  function esc(v: any) { return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c as '&']; }); }
  function css() {
    if (document.getElementById('mvCss')) return;
    var s = document.createElement('style'); s.id = 'mvCss';
    s.textContent = '.mv{list-style:none;margin:8px 0 0;padding:0;max-height:46vh;overflow:auto;border:1px solid var(--line);border-radius:8px;position:relative}.mv li{display:flex;align-items:center;gap:6px;padding:4px 8px;border-bottom:1px solid var(--line);flex-wrap:wrap;background:var(--surface)}.mv li:last-child{border-bottom:0}'
      + '.mv .n{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.mv button{all:unset;box-sizing:border-box;cursor:pointer;min-width:30px;height:30px;text-align:center;border-radius:6px;color:var(--muted);line-height:30px}.mv button:hover{background:var(--surface-2);color:var(--text)}.mv button:focus-visible{outline:2px solid var(--brand)}'
      + '.mv button:disabled{opacity:.3;cursor:default}.mv .g{cursor:grab;touch-action:none}.mv li.on{background:var(--brand-soft)}.mv i{display:inline-block;width:16px;height:16px;border-radius:4px;vertical-align:-3px;box-sizing:border-box}.mv i.auto{border:2px dashed var(--muted)}'
      + '.mv .pal{flex-basis:100%;display:flex;gap:4px;flex-wrap:wrap;align-items:center;padding:4px 0 6px}.mv .pal input{width:96px;text-align:left}.mv .pal button[aria-pressed=true]{outline:2px solid var(--text)}.mv .pal .btn2{padding:0 8px;border:1px solid var(--line)}';
    document.head.appendChild(s);
  }
  /** What the button in the list of fields says. */
  function summary(c: any) {
    var n = Object.keys(c.colors || {}).length, a: any[] = [];
    if (L.isList(c.order)) a.push('own order'); if (n) a.push(n === 1 ? '1 color' : n + ' colors');
    return a.join(', ');
  }

  function open(o: any) {
    css();
    var c = o.column, order = (c.order || []).slice(), colors = Object.assign({}, c.colors), own = order.length > 0, counts: any = null, more = false, find = '', pick = '', say = '', all: any[] = [];
    /** The values of the order first, then the others A → Z: what every chart does. */
    function join() {
      var by = L.comparer(own ? order : null), seen: Dict = {}, list: any[] = [];
      order.concat(Object.keys(colors), counts ? Array.from(counts.keys()) : []).forEach(function (v: any) { if (!seen['v' + v]) { seen['v' + v] = 1; list.push(v); } });
      all = list.sort(by);
    }
    function shown() { return find ? all.filter(function (v) { return v.toLowerCase().indexOf(find) >= 0; }) : all; }
    /** Everything that is listed gets its place. With more values than an order can hold: down to the one moved last. */
    function keep(v: any) { own = true; order = all.length <= L.MAX_ORDER ? all.slice() : all.slice(0, Math.min(L.MAX_ORDER, Math.max(all.indexOf(v) + 1, order.length))); }
    function move(v: any, to: number) { var i = all.indexOf(v); if (i < 0 || to < 0 || to >= all.length || to === i) return; all.splice(i, 1); all.splice(to, 0, v); keep(v); }
    function step(v: any, d: number) { var vis = shown(), next = vis[vis.indexOf(v) + d]; if (next !== undefined) move(v, all.indexOf(next)); }

    o.modal('Values of ' + c.label, '<p class="note" style="margin:0 0 6px">Drag the values into the order that charts, tables and filters use, or press ↑ and ↓. Click a square to select a color. A value has the same color in every chart.</p>'
      + '<div class="xc-row"><input class="btn" id="mvq" placeholder="Search values" aria-label="Search values" style="flex:1;min-width:120px;text-align:left"><button class="btn sm" id="mvaz">Use A → Z</button></div>'
      + '<div id="mvs" class="note" role="status"></div><ul class="mv" id="mvl"></ul>'
      + '<div class="xc-row"><input class="btn" id="mvn" maxlength="200" placeholder="A value that is not in the data yet" aria-label="A value that is not in the data yet" style="flex:1;min-width:120px;text-align:left"><button class="btn sm" id="mva">Add</button></div>'
      + '<p class="note" style="margin:6px 0 0">Values that appear later follow the ordered ones, A to Z. Save the model to apply the changes.</p>',
      [{ label: 'Cancel' }, { label: 'Done', pri: 1, act: function () { o.done(own ? order : [], colors); } }], function (ov: any) {
        var $ = function (s: string): any { return ov.querySelector(s); }, list = $('#mvl');
        function row(v: any, i: any, vis: any) {
          var col = L.own(colors, v), h = col ? L.hard(col) : '', a = ' data-v="' + esc(v) + '"', gone = counts && !more && !counts.has(v);
          return '<li' + a + '><button class="g" data-do="grip"' + a + ' aria-label="' + esc('Move ' + v + ': drag, or press the up or down arrow key') + '">⠿</button>'
            + '<button data-do="pick"' + a + ' aria-expanded="' + (pick === v) + '" aria-label="' + esc('Color of ' + v + (col ? ': ' + col : ': automatic')) + '"><i' + (col ? ' style="background:' + L.readable(col) + '"' : ' class="auto"') + '></i></button>'
            + '<span class="n notranslate" title="' + esc(v) + '">' + esc(v) + '</span>' + (gone ? '<span class="note">no rows</span>' : '')
            + '<button data-do="up"' + a + (i ? '' : ' disabled') + ' aria-label="' + esc('Move ' + v + ' up') + '">↑</button><button data-do="down"' + a + (i < vis.length - 1 ? '' : ' disabled') + ' aria-label="' + esc('Move ' + v + ' down') + '">↓</button>'
            + (gone ? '<button data-do="drop"' + a + ' aria-label="' + esc('Remove ' + v) + '">✕</button>' : '')
            + (pick === v ? '<div class="pal">' + window.DixiViz.COLORS.map(function (x: any) { x = x.toLowerCase(); return '<button data-do="set"' + a + ' data-c="' + x + '" aria-pressed="' + (col === x) + '" aria-label="' + x + '"><i style="background:' + x + '"></i></button>'; }).join('')
              + '<input class="btn" data-hex="' + esc(v) + '" placeholder="#1f9d63" maxlength="7" aria-label="Color as six digits after a #" value="' + esc(col || '') + '"><button class="btn2" data-do="set"' + a + ' data-c="">Automatic</button>'
              + (h ? '<span class="note" style="flex-basis:100%">' + (h === 'light' ? 'Hard to see on a light background.' : 'Hard to see on a dark background.') + ' Charts use ' + L.readable(col) + ' instead.</span>' : '') + '</div>' : '') + '</li>';
        }
        function draw(focus?: any, what?: any) {
          var vis = shown(), at = list.scrollTop;
          list.innerHTML = vis.slice(0, SHOW).map(row).join('') || '<li class="note">' + (find ? 'No value matches.' : 'No values yet.') + '</li>'; list.scrollTop = at;
          $('#mvs').textContent = [say, own ? '' : 'Order: A to Z.', vis.length > SHOW ? 'The first ' + SHOW + ' values are listed. Search for the others.' : ''].filter(Boolean).join(' ');
          $('#mvaz').disabled = !own;
          if (focus !== undefined) { var b: any = [].filter.call(list.querySelectorAll('[data-do="' + what + '"]'), function (x: any) { return x.getAttribute('data-v') === focus; })[0]; if (b && b.disabled) b = b.parentNode.querySelector('.g'); if (b) { b.focus(); b.scrollIntoView({ block: 'nearest' }); } }
        }
        function color(v: any, x: any) {
          if (x === '') delete colors[v]; else { var h = L.hex(x); if (!h) { $('#mvs').textContent = 'Enter a color as six digits after a #, for example #1f9d63.'; return; } colors[v] = h; }
          draw(v, 'pick');
        }
        list.addEventListener('click', function (e: any) {
          var b = e.target.closest('[data-do]'); if (!b) return;
          var v = b.getAttribute('data-v'), k = b.getAttribute('data-do');
          if (k === 'up' || k === 'down') { step(v, k === 'up' ? -1 : 1); draw(v, k); }
          else if (k === 'pick') { pick = pick === v ? '' : v; draw(v, 'pick'); }
          else if (k === 'set') color(v, b.getAttribute('data-c'));
          else if (k === 'drop') { order = order.filter(function (x: any) { return x !== v; }); own = order.length > 0; delete colors[v]; join(); draw(); }
        });
        list.addEventListener('change', function (e: any) { var v = e.target.getAttribute('data-hex'); if (v !== null) color(v, e.target.value.trim()); });
        list.addEventListener('keydown', function (e: any) {
          var b = e.target.closest('.g'), d = e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0;
          if (b && d) { e.preventDefault(); var v = b.getAttribute('data-v'); step(v, d); draw(v, 'grip'); }
        });
        // Pointer events: one way for a mouse and for a finger. The row follows; the order is read when it is let go.
        list.addEventListener('pointerdown', function (e: any) {
          var b = e.target.closest('.g'); if (!b || e.button) return;
          var li = b.closest('li'), v = b.getAttribute('data-v'), moved = false; e.preventDefault(); b.focus(); li.classList.add('on');
          function go(ev: any) {
            var box = list.getBoundingClientRect(); if (ev.clientY < box.top + 24) list.scrollTop -= 12; else if (ev.clientY > box.bottom - 24) list.scrollTop += 12;
            var over: any = [].filter.call(list.children, function (x: any) { var r = x.getBoundingClientRect(); return x !== li && ev.clientY >= r.top && ev.clientY <= r.bottom; })[0]; if (!over) return;
            var r = over.getBoundingClientRect(), below = ev.clientY > r.top + r.height / 2, next = below ? over.nextSibling : over;
            if (next !== li && li.nextSibling !== next) { list.insertBefore(li, next); moved = true; }
          }
          function end(ev: any) {
            document.removeEventListener('pointermove', go); document.removeEventListener('pointerup', end); document.removeEventListener('pointercancel', end); li.classList.remove('on');
            if (moved && ev.type === 'pointerup') {
              var before = li.previousSibling && li.previousSibling.getAttribute('data-v'), after = li.nextSibling && li.nextSibling.getAttribute('data-v'), from = all.indexOf(v);
              all.splice(from, 1); all.splice(before !== null ? all.indexOf(before) + 1 : all.indexOf(after), 0, v); keep(v);
            }
            draw(v, 'grip');
          }
          document.addEventListener('pointermove', go); document.addEventListener('pointerup', end); document.addEventListener('pointercancel', end);
        });
        $('#mvq').addEventListener('input', function (e: any) { find = e.target.value.trim().toLowerCase(); draw(); });
        $('#mvaz').addEventListener('click', function () { own = false; order = []; join(); draw(); });
        function add() {
          var v = $('#mvn').value.trim(); if (!v) return;
          if (all.indexOf(v) < 0) { all.push(v); keep(v); }
          $('#mvn').value = ''; find = ''; $('#mvq').value = ''; draw(v, 'grip');
        }
        $('#mva').addEventListener('click', add); $('#mvn').addEventListener('keydown', function (e: any) { if (e.key === 'Enter') { e.preventDefault(); add(); } });

        join(); say = 'Loading values…'; draw();
        if (!o.modelId || o.changed) { say = 'Save the model to list the values of this field, or add them below.'; return draw(); }
        o.post('_models/values', { id: o.modelId, col: c.name, spec: { filters: o.dateFilter ? [{ col: o.dateFilter, op: 'rel', rel: 'l12' }] : [] } }).then(function (j: any) {
          counts = new Map(); j.rows.forEach(function (r: any) { if (r[0] !== null && r[0] !== undefined && r[0] !== '') counts.set(String(r[0]), Number(r[1])); });
          more = !!j.truncated; say = (more ? 'This field has more than 1,000 values: only some are listed.' : '') + (o.dateFilter ? ' Values of the last 12 months.' : ''); join(); draw();
        }, function (e: any) { say = 'The values could not be loaded: ' + e.message; draw(); });
      });
  }
  window.DIXI_VALUES = { open: open, summary: summary };
})();
