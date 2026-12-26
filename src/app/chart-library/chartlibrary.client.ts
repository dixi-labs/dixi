// chartlibrary.client.ts: the Chart library page (server side: chartlibrary.ts). It helps to choose a chart: the charts in groups by
// what they are for, and one chart open with when to use it, how to read it and the data it needs.
// The pictures are no pictures: DixiChart draws them from the sample rows, as it draws a report, each in a shadow root with the
// look of a report page.
(function () {
  'use strict';
  var S: Dict = { group: '', q: '', open: '', from: 0, css: '' }, root: any = null, L: any = null, WIDTH = 480, HEIGHT = 320;
  function $(q: string) { return root.querySelector(q); }
  function esc(v: any) { return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c as '&']; }); }
  function dark() { var t = document.documentElement.dataset.theme; return t === 'dark' || (t !== 'light' && matchMedia('(prefers-color-scheme:dark)').matches); }

  /** One icon for each group, in the line style of the menu of Dixi (svg.ic). '' = all charts. */
  var ICON: Record<string, string> = {
    '': '<rect x="4" y="4" width="6.5" height="6.5" rx="1.2"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.2"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.2"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.2"/>',
    'Single value': '<path d="M4 9h16M4 15h16M10 4 8 20M16 4l-2 16"/>',
    'Compare': '<path d="M4 20h16M7 16v-4M12 16V5M17 16V9"/>',
    'Over time': '<path d="M4 4v16h16M8 14l3.5-4 3 2.5L20 6"/>',
    'Part of whole': '<path d="M20.5 14A9 9 0 1 1 10 3.5"/><path d="M14 3a7.5 7.5 0 0 1 7 7h-7z"/>',
    'Change and flow': '<path d="M3 12h4c5 0 4-6 9-6h5M7 12c5 0 4 6 9 6h5M18.5 3.5 21 6l-2.5 2.5M18.5 15.5 21 18l-2.5 2.5"/>',
    'Relationship': '<path d="M4 4v16h16"/><circle cx="9" cy="14.5" r="1.2"/><circle cx="12.5" cy="10" r="1.2"/><circle cx="15" cy="14" r="1.2"/><circle cx="18" cy="6.5" r="1.2"/>',
    'Distribution': '<path d="M3 9v6M3 12h4M17 12h4M21 9v6M11 7.5v9"/><rect x="7" y="7.5" width="10" height="9" rx="1.2"/>',
    'Places and plans': '<path d="M12 21s-7-6-7-11.3a7 7 0 0 1 14 0C19 15 12 21 12 21z"/><circle cx="12" cy="9.7" r="2.4"/>',
    'Detail': '<rect x="3.5" y="4.5" width="17" height="15" rx="2"/><path d="M3.5 9.5h17M3.5 14.5h17M9.5 9.5v10"/>',
  };
  /** A line of the menu: its icon, its name and how many charts it has. */
  function item(g: string, name: string, n: number) {
    return '<button type="button" data-g="' + esc(g) + '" aria-current="false"><svg class="ic" viewBox="0 0 24 24" aria-hidden="true">' + ICON[g] + '</svg><b>' + esc(name) + '</b><span>' + n + '</span></button>';
  }

  function css() {
    if (document.getElementById('clCss')) return;
    var s = document.createElement('style'); s.id = 'clCss';
    s.textContent = '.cl{display:grid;grid-template-columns:204px minmax(0,1fr);gap:18px;align-items:start}'
      + '.cl-side{position:sticky;top:68px;display:flex;flex-direction:column;gap:2px;max-height:calc(100vh - 84px);overflow:auto}'
      + '.cl-side button{display:flex;align-items:center;gap:9px;border:0;background:none;color:var(--text);font:inherit;text-align:left;padding:6px 10px;border-radius:8px;cursor:pointer}'
      + '.cl-side button:hover{background:var(--surface-2)}.cl-side button[aria-current=true]{background:var(--brand-soft,var(--surface-2));color:var(--brand);font-weight:600}.cl-side span{color:var(--muted);font-weight:400}.cl-side b{flex:1;font-weight:inherit}.cl-side .ic{color:var(--muted)}.cl-side [aria-current=true] .ic{color:inherit}'
      + '.cl-top{display:flex;gap:8px 14px;align-items:center;flex-wrap:wrap;margin:0 0 14px;color:var(--muted);font-size:13px}.cl-top input{border:1px solid var(--line);background:var(--surface);color:var(--text);border-radius:8px;padding:6px 10px;font-size:14px;width:300px;max-width:100%}'
      + '.cl-h{font-size:14px;margin:22px 0 10px}.cl-h:first-child{margin-top:0}.cl-h span{color:var(--muted);font-weight:400}'
      + '.cl-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(250px,1fr));gap:12px}'
      + '.cl-c{border:1px solid var(--line);background:var(--surface);color:var(--text);border-radius:10px;padding:0;font:inherit;text-align:left;cursor:pointer;overflow:hidden;display:flex;flex-direction:column}'
      + '.cl-c:hover,.cl-c:focus-visible{border-color:var(--brand)}.cl-p{display:block;width:100%;aspect-ratio:3/2;overflow:hidden;pointer-events:none;border-bottom:1px solid var(--line)}.cl-p>span{display:block;transform-origin:0 0}'
      + '.cl-c b{font-weight:600;font-size:13px;padding:9px 12px 0}.cl-c small{font-size:12px;line-height:1.45;color:var(--muted);padding:2px 12px 11px}'
      + '.cl-t{display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin:0 0 12px}.cl-t h2{font-size:17px;margin:0}.cl-t .badge{font-weight:400}'
      + '.cl-one{max-width:1040px}.cl-big{display:block}.cl-info{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px;margin-top:12px}'
      + '.cl-info section{border:1px solid var(--line);background:var(--surface);border-radius:10px;padding:12px 14px;min-width:0}.cl-info h3{font-size:13px;margin:0 0 4px}.cl-info p,.cl-info ul{margin:0;line-height:1.5}.cl-info ul{padding-left:18px}.cl-info .w{grid-column:1/-1}'
      + '.cl-info .sc{overflow-x:auto;margin-top:8px}.cl-info table{border-collapse:collapse;font-size:12.5px}.cl-info th,.cl-info td{padding:4px 14px 4px 0;text-align:left;white-space:nowrap;border-bottom:1px solid var(--line)}.cl-info th{color:var(--muted);font-weight:600}.cl-info .m{color:var(--muted);font-size:12.5px;margin-top:8px}'
      + '@media(max-width:760px){.cl{grid-template-columns:minmax(0,1fr);gap:12px}.cl-side{position:static;flex-direction:row;max-height:none;padding-bottom:4px}.cl-side button{white-space:nowrap;border:1px solid var(--line)}.cl-info{grid-template-columns:minmax(0,1fr)}}';
    document.head.appendChild(s);
  }

  /* ── drawing ───────────────────────────────────────────────────────────── */
  /** A place with the look of a report page, apart from the page around it. */
  function host(el: any, html: string) {
    var r = el.shadowRoot || el.attachShadow({ mode: 'open' }); r.innerHTML = '<style>' + S.css + '</style>' + html;
    el.toggleAttribute('data-dark', dark()); return r;
  }
  var small: Record<string, number> = { kpi: 1, gauge: 1 };
  /** The chart as a report shows it: a card with its title, and under it what the numbers are of. */
  function card(e: any, w: number, h: number) {
    return '<section class="card' + (small[e.block.chart] ? ' kpi' : '') + '" style="width:' + w + 'px;height:' + h + 'px"><div class="hd"><h2>' + esc(e.name) + '<small></small></h2></div><div class="bd" style="overflow:visible"></div></section>';
  }
  function paint(r: any, id: string, hover?: any, sort?: any) {
    var el = r.querySelector('.bd'), s = L.sample(id, hover), v = s.v, note = r.querySelector('h2 small'); if (sort) s.X.sort = sort;
    var sub = function () { note.textContent = v.sub.concat(v.notes, v.cut ? [s.X.format.word('axis does not start at zero')] : []).filter(Boolean).join(' · '); };
    el.onpointermove = el.onpointerdown = el.onpointerleave = el.onclick = null;
    sub(); window.DixiChart.draw(el, v, el.clientWidth, el.clientHeight, s.X); if (v.cut) { sub(); window.DixiChart.draw(el, v, el.clientWidth, el.clientHeight, s.X); }
    return s;
  }
  /** Drawn at the size of a report and made smaller as a whole, so that a card shows the proportions somebody will get. */
  function thumb(el: any) {
    var e = L.byId[el.dataset.p], inner = el.firstElementChild, w = small[e.block.chart] ? 330 : WIDTH, h = small[e.block.chart] ? L.SIZE[e.block.chart][1] : HEIGHT, k = el.clientWidth / (small[e.block.chart] ? 380 : WIDTH);
    if (!el.clientWidth) return;
    if (!inner.shadowRoot) { paint(host(inner, '<style>.card{border:0;border-radius:0;background:none}.card .hd{display:none}.tw{overflow:hidden}</style>' + card(e, w, h)), e.id); }
    inner.style.cssText = 'width:' + w + 'px;height:' + h + 'px;transform:' + (small[e.block.chart] ? 'translate(' + (el.clientWidth - w * k) / 2 + 'px,' + (el.clientHeight - h * k) / 2 + 'px) ' : '') + 'scale(' + k + ')';
  }
  var seen: any = null;
  function thumbs() {
    if (seen) seen.disconnect();
    seen = new IntersectionObserver(function (l) { l.forEach(function (x: any) { if (x.isIntersecting) { seen.unobserve(x.target); thumb(x.target); } }); }, { rootMargin: '400px' });
    [].forEach.call(root.querySelectorAll('[data-p]'), function (el: any) { seen.observe(el); });
  }

  /* ── the list ──────────────────────────────────────────────────────────── */
  function cards(l: any) {
    return '<div class="cl-grid">' + l.map(function (e: any) {
      return '<button type="button" class="cl-c" data-open="' + esc(e.id) + '"><span class="cl-p" data-p="' + esc(e.id) + '" aria-hidden="true"><span></span></span><b>' + esc(e.name) + '</b><small>' + esc(e.use) + '</small></button>';
    }).join('') + '</div>';
  }
  function drawList() {
    var h = '';
    if (S.q) {
      var l = L.search(S.q);
      h = l.length ? '<h2 class="cl-h">Found <span>' + l.length + '</span></h2>' + cards(l) : '<p class="note">No chart found. Try what you want to show, such as “share”, “trend” or “target”.</p>';
    } else L.GROUPS.forEach(function (g: any) {
      if (S.group && S.group !== g) return;
      var l = L.search('', g); h += '<h2 class="cl-h">' + esc(g) + ' <span>' + l.length + '</span></h2>' + cards(l);
    });
    $('#clList').innerHTML = h; thumbs();
    [].forEach.call(root.querySelectorAll('[data-g]'), function (b: any) { b.setAttribute('aria-current', String(!S.q && b.dataset.g === S.group)); });
  }
  function draw() {
    root.innerHTML = '<div class="cl"><div class="cl-side" role="navigation" aria-label="Chart groups">'
      + item('', 'All', L.ENTRIES.length) + L.GROUPS.map(function (g: any) { return item(g, g, L.search('', g).length); }).join('')
      + '</div><div id="clMain"><div class="cl-top"><input type="search" id="clQ" placeholder="What do you want to show?" aria-label="Search charts" value="' + esc(S.q) + '"><span>Your AI knows these charts too: ask it for one by name.</span></div><div id="clList"></div></div></div>';
    drawList();
    $('#clQ').oninput = function () { S.q = this.value.trim(); drawList(); };
  }

  /* ── one chart ─────────────────────────────────────────────────────────── */
  function open(id: any) {
    var e = L.byId[id]; if (!e) return;
    if (!S.open) S.from = window.scrollY;
    S.open = id;
    var n = L.needs(e), size = L.sizeOf(e), part = size[0] === 12 ? 'full width' : size[0] === 6 ? 'half the width' : size[0] + ' of 12 columns';
    var box = function (h: string, html: string, wide?: boolean) { return '<section' + (wide ? ' class="w"' : '') + '><h3>' + h + '</h3>' + html + '</section>'; }, p = function (t: string) { return '<p>' + esc(t) + '</p>'; };
    $('#clMain').innerHTML = '<div class="cl-one"><div class="cl-t"><button type="button" class="btn sm" data-back>← Back</button><h2>' + esc(e.name) + '</h2><span class="badge">' + esc(e.group) + '</span></div>'
      + '<div class="cl-big"></div><div class="cl-info">'
      + box('When to use it', p(e.use)) + box('When to choose another', p(e.avoid)) + box('How to read it', p(e.read))
      + box('Good to know', '<ul>' + e.tips.concat(['Size on a report page: ' + part + ', ' + size[1] + ' px high.'], e.explore ? ['In Explore it is called “' + e.explore + '”.'] : []).map(function (t: any) { return '<li>' + esc(t) + '</li>'; }).join('') + '</ul>')
      + box('The data it needs', p(e.data) + '<div class="sc" translate="no"><table><thead><tr>' + n.columns.map(function (c: any) { return '<th>' + esc(c) + '</th>'; }).join('') + '</tr></thead><tbody>'
        + n.rows.map(function (r: any) { return '<tr>' + n.columns.map(function (c: any) { return '<td>' + esc(r[c]) + '</td>'; }).join('') + '</tr>'; }).join('') + '</tbody></table></div><p class="m">First rows of the sample. The company and its numbers are made up.</p>', true)
      + '</div></div>';
    window.scrollTo(0, 0); big();
  }
  function big(again?: boolean) {
    var el = $('.cl-big'), e = L.byId[S.open]; if (!el || !e || !el.clientWidth) return;
    var size = L.sizeOf(e), room = el.clientWidth, w = Math.min(room, small[e.block.chart] ? 330 : Math.max(560, Math.round(1040 * size[0] / 12))), r = host(el, card(e, w, size[1]) + '<div class="tip"></div>'), tip = r.querySelector('.tip'), sort: any = null;
    var hover = function (bd: any, fn: any, off: any) {
      var hide = function () { tip.classList.remove('on'); if (off) off(); };
      bd.onpointermove = bd.onpointerdown = function (ev: any) {
        var b = bd.getBoundingClientRect(), html = fn(ev.clientX - b.left + bd.scrollLeft, ev.clientY - b.top + bd.scrollTop, ev); if (!html) return hide();
        tip.innerHTML = html; tip.classList.add('on');
        var t = tip.getBoundingClientRect(), x = ev.clientX + 14, y = ev.clientY + 14; if (x + t.width > document.documentElement.clientWidth - 8) x = ev.clientX - t.width - 14; if (y + t.height > window.innerHeight - 8) y = ev.clientY - t.height - 14;
        tip.style.left = Math.max(8, x) + 'px'; tip.style.top = Math.max(8, y) + 'px';
      };
      bd.onpointerleave = hide;
    };
    if (!again && el.clientWidth !== room) return big(true);                     // the page got its scroll bar only now
    var now = paint(r, e.id, hover);
    r.querySelector('.card').onclick = function (ev: any) {                     // the headings of a table sort it, as in a report
      var t = ev.target.closest('[data-sort]'); if (!t) return;
      var c = +t.dataset.sort, s = sort || now.X.sort; sort = { c: c, dir: s.c === c ? -s.dir : c < now.X.block.by.length ? 1 : -1 }; now = paint(r, e.id, hover, sort); r.querySelector('[data-sort="' + c + '"]').focus();
    };
  }
  function click(e: any) {
    var g = e.target.closest('[data-g]'), o = e.target.closest('[data-open]');
    if (g) { S.group = g.dataset.g; S.q = ''; S.open = ''; draw(); window.scrollTo(0, 0); }
    else if (o) open(o.dataset.open);
    else if (e.target.closest('[data-back]')) { S.open = ''; draw(); window.scrollTo(0, S.from); }
  }
  var width = 0;
  function resize() { if (!root || !L || root.clientWidth === width) return; width = root.clientWidth; if (S.open) big(); else [].forEach.call(root.querySelectorAll('[data-p]'), function (el: any) { if (el.firstElementChild.shadowRoot) thumb(el); }); }
  /** The page changed between light and dark. */
  function shade() { if (root) [].forEach.call(root.querySelectorAll('.cl-p>span,.cl-big'), function (el: any) { if (el.shadowRoot) el.toggleAttribute('data-dark', dark()); }); }

  function script(src: string) { return new Promise(function (ok, no) { var s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = no; document.head.appendChild(s); }); }
  function render(el: any) {
    css();
    if (root !== el) {
      root = el; el.addEventListener('click', click); new ResizeObserver(resize).observe(el);
      new MutationObserver(shade).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] }); matchMedia('(prefers-color-scheme:dark)').addEventListener('change', shade);
    }
    if (L) { S.open = ''; return draw(); }
    el.innerHTML = '<p class="note">Loading…</p>';
    Promise.all([fetch('_charts/kit.css').then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.text(); }), script('_charts/kit.js')])
      .then(function (a: any) { S.css = a[0]; L = window.DixiLibrary; draw(); })
      .catch(function () { el.innerHTML = '<p class="note">The chart library could not be loaded. Reload the page to try again.</p>'; });
  }
  window.DIXI_CHARTS = { render: render };
})();
