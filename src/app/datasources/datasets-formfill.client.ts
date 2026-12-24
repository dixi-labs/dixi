// Form renderer shared by the Forms page, the public form link (/f/<token>) and the preview of the form builder.
// Plain browser JS, no build step. Draws questions by type, applies «show only if» rules, collects answers keyed by
// column name. The same visibility rule runs on the server (datasets.js → visibleOf), which decides in the end.
//   var f = DixiForm.render(el, { sections, questions }, { onChange });
//   f.values() → { <column>: answer }   f.errors([{ column, message }])
//   f.reset() → a new empty form; questions with «keep» start with the answer just given
(function () {
  if (window.DixiForm) return;
  var esc = function (s: any) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c as '&']; }); };
  var CSS = '.dxf-sec{margin:22px 0 10px;padding-top:14px;border-top:1px solid var(--line)}.dxf-sec:first-child{margin-top:0;padding-top:0;border-top:0}'
    + '.dxf-sec h2{font-size:17px;margin:0}.dxf-sec p{margin:4px 0 0;color:var(--muted);white-space:pre-wrap}'
    + '.dxf-q{margin-bottom:18px}.dxf-q>label,.dxf-q>.dxf-l{display:block;font-weight:600;margin-bottom:6px}.dxf-q .hint{margin:-2px 0 6px}'
    + '.dxf-opts{display:flex;flex-direction:column;gap:6px}.dxf-opt{display:flex;gap:8px;align-items:center;padding:8px 10px;border:1px solid var(--line);border-radius:8px;cursor:pointer;background:var(--surface)}'
    + '.dxf-opt:hover{border-color:var(--brand)}.dxf-opt input{width:auto;height:auto;margin:0}.dxf-opt.on{border-color:var(--brand);background:var(--brand-soft,rgba(80,100,200,.08))}'
    + '.dxf-seg{display:inline-flex;gap:8px;flex-wrap:wrap}.dxf-seg button{min-width:72px;height:38px;border-radius:8px;border:1px solid var(--line);background:var(--surface);color:var(--text);cursor:pointer;font:inherit;font-weight:600}'
    + '.dxf-seg button[aria-pressed="true"]{background:var(--brand);border-color:var(--brand);color:var(--brand-ink,#fff)}'
    + '.dxf-rate button{min-width:42px;padding:0 10px}.dxf-star button{min-width:44px;font-size:22px;line-height:1;color:var(--muted)}'
    + '.dxf-star button.lit{color:#f5a524;background:var(--surface);border-color:#f5a524}.dxf-star button[aria-pressed="true"]{background:var(--surface);color:#f5a524}'
    + '.dxf-scale{display:flex;justify-content:space-between;font-size:12px;color:var(--muted);margin-top:4px;max-width:360px}'
    + '.dxf-photo img{display:block;max-width:220px;max-height:180px;border-radius:8px;border:1px solid var(--line);margin-top:8px}'
    + '.dxf-pad{border:1px dashed var(--line);border-radius:8px;background:#fff;touch-action:none;width:100%;max-width:520px;height:160px;display:block;cursor:crosshair}'
    + '.dxf-row{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-top:6px}.dxf-q.bad .dxf-opts,.dxf-q.bad .dxf-seg,.dxf-q.bad .dxf-pad{outline:2px solid var(--err,#c0392b);outline-offset:2px;border-radius:8px}';
  function css() {
    if (document.getElementById('dxf-css')) return;
    var s = document.createElement('style'); s.id = 'dxf-css'; s.textContent = CSS; document.head.appendChild(s);
  }
  /** Which questions are shown for these answers. Same rule as datasets.js → visibleOf. */
  function visibleOf(qs: any, v: any) {
    var on: Dict = {};
    qs.forEach(function (q: any) {
      var show = true, si = q.showIf;
      if (si && si.q) {
        var src = qs.filter(function (x: any) { return x.id === si.q; })[0];
        if (!src || !on[src.id]) show = false;
        else {
          var a = v[src.column];
          var arr = (Array.isArray(a) ? a : a === undefined || a === null || a === '' ? [] : [a])
            .map(function (x) { return String(x).trim().toUpperCase(); }).filter(Boolean);
          var hit = arr.indexOf(String(si.value == null ? '' : si.value).trim().toUpperCase()) >= 0;
          show = si.op === 'answered' ? arr.length > 0 : si.op === 'neq' ? !hit : hit;
        }
      }
      on[q.id] = show;
    });
    return on;
  }
  function oQ(q: any, i: any) {
    var id = 'dxf_' + i, k = esc(q.column), req = q.required ? ' <span class="req">*</span>' : '';
    var lab = (['single', 'multi', 'rating', 'yesno', 'signature'].indexOf(q.type) >= 0 ? '<div class="dxf-l" id="' + id + '_l">' : '<label for="' + id + '">') + '<span class="notranslate">' + esc(q.label) + '</span>' + req
      + (['single', 'multi', 'rating', 'yesno', 'signature'].indexOf(q.type) >= 0 ? '</div>' : '</label>');
    var help = q.help ? '<div class="hint notranslate">' + esc(q.help) + '</div>' : '';
    var el = '';
    var t = q.type;
    if (t === 'paragraph') el = '<textarea id="' + id + '" data-k="' + k + '" rows="4" maxlength="4000" style="min-height:90px;font:inherit"></textarea>';
    else if (t === 'number') el = '<input id="' + id + '" type="number" step="any" inputmode="decimal" data-k="' + k + '">';
    else if (t === 'email') el = '<input id="' + id + '" type="email" autocomplete="email" data-k="' + k + '">';
    else if (t === 'date') el = '<input id="' + id + '" type="date" data-k="' + k + '" style="max-width:220px">';
    else if (t === 'dropdown') el = '<select id="' + id + '" data-k="' + k + '"><option value="">Choose…</option>'
      + (q.options || []).map(function (o: any) { return '<option translate="no">' + esc(o) + '</option>'; }).join('') + '</select>';
    else if (t === 'single' || t === 'multi') {
      el = '<div class="dxf-opts" role="' + (t === 'single' ? 'radiogroup' : 'group') + '" aria-labelledby="' + id + '_l">' + (q.options || []).map(function (o: any, j: any) {
        return '<label class="dxf-opt"><input type="' + (t === 'single' ? 'radio' : 'checkbox') + '" name="' + id + '" value="' + esc(o) + '" data-k="' + k + '" data-c="' + t + '" id="' + id + '_' + j + '"><span class="notranslate">' + esc(o) + '</span></label>';
      }).join('') + '</div>';
    } else if (t === 'yesno') {
      el = '<div class="dxf-seg" role="radiogroup" aria-labelledby="' + id + '_l" data-k="' + k + '" data-b="1"><button type="button" data-v="TRUE" aria-pressed="false">Yes</button><button type="button" data-v="FALSE" aria-pressed="false">No</button></div>';
    } else if (t === 'rating') {
      var s = q.scale || { min: 1, max: 5 }, stars = s.min === 1 && s.max <= 5, buttons = '';
      for (var n = s.min; n <= s.max; n++) buttons += '<button type="button" data-v="' + n + '" aria-pressed="false" aria-label="' + n + '">' + (stars ? '★' : n) + '</button>';
      el = '<div class="dxf-seg ' + (stars ? 'dxf-star' : 'dxf-rate') + '" role="radiogroup" aria-labelledby="' + id + '_l" data-k="' + k + '" data-b="1" data-star="' + (stars ? 1 : '') + '">' + buttons + '</div>'
        + (s.minLabel || s.maxLabel ? '<div class="dxf-scale"><span>' + esc(s.minLabel) + '</span><span>' + esc(s.maxLabel) + '</span></div>' : '');
    } else if (t === 'photo') {
      el = '<div class="dxf-photo" data-k="' + k + '" data-m="photo"><div class="dxf-row"><button type="button" data-pick="1">Take or choose a photo</button><button type="button" data-clear="1" hidden>Remove</button></div>'
        + '<input type="file" accept="image/*" capture="environment" hidden><img alt="" hidden></div>';
    } else if (t === 'signature') {
      el = '<div class="dxf-sign" data-k="' + k + '" data-m="signature"><canvas class="dxf-pad" aria-label="Sign here"></canvas><div class="dxf-row"><span class="note">Sign with your finger or mouse.</span><button type="button" data-clear="1">Clear</button></div></div>';
    } else el = '<input id="' + id + '" type="text" maxlength="500" data-k="' + k + '">';
    return '<div class="dxf-q" data-q="' + esc(q.id) + '">' + lab + help + el + '<div class="err" data-for="' + k + '"></div></div>';
  }
  // Photos are shrunk in the browser (longest side 1280 px, JPEG) so an entry stays small on a phone connection.
  function shrinkImage(file: any, colsB: any) {
    var r = new FileReader();
    r.onload = function () {
      var img = new Image();
      img.onload = function () {
        var k = Math.min(1, 1280 / Math.max(img.width, img.height));
        var c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
        c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
        colsB(c.toDataURL('image/jpeg', 0.82));
      };
      img.onerror = function () { colsB(null); };
      img.src = String(r.result);
    };
    r.readAsDataURL(file);
  }
  function render(host: any, form: any, opts: any) {
    css();
    // Everything lives in a fresh inner box: drawing again (reset, builder preview) drops the old listeners with it.
    var root = document.createElement('div'); root.className = 'dxf';
    host.innerHTML = ''; host.appendChild(root);
    opts = opts || {};
    var qs = (form && form.questions) || [], secs = (form && form.sections) || [];
    var val: Dict = {}, html = '', lastSection: any = null;
    qs.forEach(function (q: any, i: any) {
      if ((q.section || '') !== (lastSection || '')) {
        var s = secs.filter(function (x: any) { return x.id === q.section; })[0];
        if (s) html += '<div class="dxf-sec" data-sec="' + esc(s.id) + '"><h2 class="notranslate">' + esc(s.title || 'Section') + '</h2>' + (s.description ? '<p class="notranslate">' + esc(s.description) + '</p>' : '') + '</div>';
      }
      lastSection = q.section || '';
      html += oQ(q, i);
    });
    root.innerHTML = html || '<p class="note">No questions.</p>';
    function refresh() {
      var on = visibleOf(qs, val);
      qs.forEach(function (q: any) { var el = root.querySelector('[data-q="' + q.id + '"]'); if (el) el.hidden = !on[q.id]; });
      // A section header hides when every question under it is hidden.
      Array.prototype.forEach.call(root.querySelectorAll('[data-sec]'), function (h) {
        var rest = qs.filter(function (q: any) { return q.section === h.dataset.sec; });
        h.hidden = rest.length > 0 && rest.every(function (q: any) { return !on[q.id]; });
      });
      if (opts.onChange) opts.onChange(val);
    }
    function clearError(k: any) { var e = root.querySelector('.err[data-for="' + (window.CSS && window.CSS.escape ? window.CSS.escape(k) : k) + '"]'); if (e) { e.textContent = ''; e.parentNode!.classList.remove('bad'); } }
    function onIn(e: any) {
      var t = e.target, k = t.dataset && t.dataset.k; if (!k) return;
      if (t.dataset.c === 'multi') val[k] = Array.prototype.map.call(root.querySelectorAll('input[data-k="' + t.dataset.k + '"]:checked'), function (x) { return x.value; });
      else if (t.dataset.c === 'single') val[k] = t.value;
      else val[k] = t.value;
      if (t.dataset.c) Array.prototype.forEach.call(root.querySelectorAll('input[name="' + t.name + '"]'), function (x) { x.closest('.dxf-opt').classList.toggle('on', x.checked); });
      clearError(k); refresh();
    }
    // Radios and checkboxes fire «change» everywhere, «input» only in some browsers: listen to both (idempotent).
    root.addEventListener('input', onIn);
    root.addEventListener('change', onIn);
    root.addEventListener('click', function (e) {
      var b = e.target!.closest('button'); if (!b || !root.contains(b)) return;
      var seg = b.closest('[data-b]');
      if (seg && b.dataset.v !== undefined) {
        var k = seg.dataset.k, v = b.dataset.v;
        val[k] = val[k] === v ? '' : v;                         // pressing the chosen answer again clears it
        Array.prototype.forEach.call(seg.querySelectorAll('button'), function (x) {
          x.setAttribute('aria-pressed', String(x.dataset.v === val[k]));
          if (seg.dataset.star) x.classList.toggle('lit', val[k] !== '' && Number(x.dataset.v) <= Number(val[k]));
        });
        clearError(k); refresh(); return;
      }
      var ph = b.closest('[data-m="photo"]');
      if (ph && b.dataset.pick) { ph.querySelector('input[type=file]').click(); return; }
      if (ph && b.dataset.clear) { val[ph.dataset.k] = ''; ph.querySelector('img').hidden = true; b.hidden = true; refresh(); return; }
      var sg = b.closest('[data-m="signature"]');
      if (sg && b.dataset.clear) { var cv = sg.querySelector('canvas'); cv.getContext('2d').clearRect(0, 0, cv.width, cv.height); val[sg.dataset.k] = ''; refresh(); }
    });
    Array.prototype.forEach.call(root.querySelectorAll('[data-m="photo"] input[type=file]'), function (inp) {
      inp.addEventListener('change', function () {
        var ph = inp.closest('[data-m="photo"]'), f = inp.files[0]; if (!f) return;
        shrinkImage(f, function (url: any) {
          if (!url) { var er = ph.parentNode.querySelector('.err'); if (er) er.textContent = 'This file is not an image.'; return; }
          val[ph.dataset.k] = url; var img = ph.querySelector('img'); img.src = url; img.hidden = false;
          ph.querySelector('[data-clear]').hidden = false; clearError(ph.dataset.k); refresh();
        });
        inp.value = '';
      });
    });
    // Signature pad: pointer events cover mouse, pen and touch. The canvas keeps its pixel size in step with its box.
    Array.prototype.forEach.call(root.querySelectorAll('[data-m="signature"]'), function (sg) {
      var cv = sg.querySelector('canvas'), ctx2 = cv.getContext('2d'), drawing = false, moved = false;
      function fitFrame() {
        var r = cv.getBoundingClientRect(); if (!r.width) return;
        var d = window.devicePixelRatio || 1;
        if (cv.width !== Math.round(r.width * d)) { cv.width = Math.round(r.width * d); cv.height = Math.round(r.height * d); ctx2.scale(d, d); val[sg.dataset.k] = ''; }
        ctx2.lineWidth = 2.2; ctx2.lineCap = 'round'; ctx2.lineJoin = 'round'; ctx2.strokeStyle = '#16123F';
      }
      function pointOf(e: any) { var r = cv.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; }
      cv.addEventListener('pointerdown', function (e: any) { fitFrame(); drawing = true; moved = true; cv.setPointerCapture(e.pointerId); var p = pointOf(e); ctx2.beginPath(); ctx2.moveTo(p[0], p[1]); });
      cv.addEventListener('pointermove', function (e: any) { if (!drawing) return; var p = pointOf(e); ctx2.lineTo(p[0], p[1]); ctx2.stroke(); });
      var endStroke = function () { if (!drawing) return; drawing = false; if (moved) { val[sg.dataset.k] = cv.toDataURL('image/png'); clearError(sg.dataset.k); refresh(); } };
      cv.addEventListener('pointerup', endStroke); cv.addEventListener('pointercancel', endStroke);
      setTimeout(fitFrame, 0);
    });
    /** Puts an answer back into its control (for «keep the answer for the next entry»). */
    function put(q: any, v: any) {
      var k = q.column, host2 = root.querySelector('[data-q="' + q.id + '"]'); if (!host2) return;
      val[k] = v;
      var seg = host2.querySelector('[data-b]');
      if (seg) Array.prototype.forEach.call(seg.querySelectorAll('button'), function (x) {
        x.setAttribute('aria-pressed', String(x.dataset.v === v)); if (seg!.dataset.star) x.classList.toggle('lit', Number(x.dataset.v) <= Number(v));
      });
      else if (q.type === 'single' || q.type === 'multi') Array.prototype.forEach.call(host2.querySelectorAll('input[data-k]'), function (x) {
        x.checked = ([] as any[]).concat(v).indexOf(x.value) >= 0; x.closest('.dxf-opt').classList.toggle('on', x.checked);
      });
      else { var i = host2.querySelector('[data-k]'); if (i) i.value = v; }
    }
    if (opts.start) qs.forEach(function (q: any) { if (opts.start[q.column] !== undefined) put(q, opts.start[q.column]); });
    refresh();
    return {
      values: function () {
        var on = visibleOf(qs, val), out: Dict = {};
        qs.forEach(function (q: any) { if (on[q.id] && val[q.column] !== undefined && val[q.column] !== '') out[q.column] = val[q.column]; });
        return out;
      },
      errors: function (list: any) {
        var firstBad: any = null;
        (list || []).forEach(function (e: any) {
          var box = root.querySelector('.err[data-for="' + (window.CSS && window.CSS.escape ? window.CSS.escape(e.column) : e.column) + '"]');
          if (box) { box.textContent = e.message; box.parentNode!.classList.add('bad'); var i = box.parentNode!.querySelector('input,select,textarea'); if (i && i.type !== 'radio' && i.type !== 'checkbox' && i.type !== 'file') i.classList.add('bad-in'); firstBad = firstBad || box.parentNode; }
        });
        if (firstBad && firstBad.scrollIntoView) firstBad.scrollIntoView({ block: 'center', behavior: 'smooth' });
        return !!firstBad;
      },
      clearErrors: function () {
        Array.prototype.forEach.call(root.querySelectorAll('.err'), function (e) { e.textContent = ''; });
        Array.prototype.forEach.call(root.querySelectorAll('.bad'), function (e) { e.classList.remove('bad'); });
        Array.prototype.forEach.call(root.querySelectorAll('.bad-in'), function (e) { e.classList.remove('bad-in'); });
      },
      reset: function () {
        var visible: Dict = {};
        qs.forEach(function (q: any) { if (q.keep && q.type !== 'photo' && q.type !== 'signature' && val[q.column] !== undefined && val[q.column] !== '') visible[q.column] = val[q.column]; });
        return render(host, form, Object.assign({}, opts, { start: visible }));
      },
    };
  }
  window.DixiForm = { render: render, visible: visibleOf };
})();
