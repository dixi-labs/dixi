// chartlibrary.client.ts: the Chart library page (server side: chartlibrary.ts). Groups on the left, the charts of a group as
// pictures, and one chart open: drawn live, with its code.
(function () {
  'use strict';
  var S: Dict = { d: null, group: '', q: '', open: '', from: 0 }, root: any = null;
  function $(q: string) { return root.querySelector(q); }
  function esc(v: any) { return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c as '&']; }); }
  function toast(t: string, bad?: any) { if (window.DIXI_TOAST) window.DIXI_TOAST(t, bad); }
  function at(what: string, id: any, more?: string) { return '_charts/' + what + '?id=' + encodeURIComponent(id) + '&v=' + S.d.v + (more || ''); }
  function dark() { return (getComputedStyle(document.documentElement).colorScheme || '').indexOf('dark') === 0 || document.documentElement.dataset.theme === 'dark'
    || (document.documentElement.dataset.theme !== 'light' && matchMedia('(prefers-color-scheme:dark)').matches); }
  function label(g: any) { return S.d.groups.filter(function (x: any) { return x.id === g; })[0].label; }

  function css() {
    if (document.getElementById('clCss')) return;
    var s = document.createElement('style'); s.id = 'clCss';
    s.textContent = '.cl{display:grid;grid-template-columns:190px minmax(0,1fr);gap:18px;align-items:start}'
      + '.cl-side{position:sticky;top:68px;display:flex;flex-direction:column;gap:2px;max-height:calc(100vh - 84px);overflow:auto}'
      + '.cl-side button{display:flex;justify-content:space-between;gap:8px;border:0;background:none;color:var(--text);font:inherit;text-align:left;padding:6px 10px;border-radius:8px;cursor:pointer}'
      + '.cl-side button:hover{background:var(--surface-2)}.cl-side button[aria-current=true]{background:var(--brand-soft,var(--surface-2));color:var(--brand);font-weight:600}.cl-side span{color:var(--muted);font-weight:400}'
      + '.cl-top{display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin:0 0 12px}.cl-top input{border:1px solid var(--line);background:var(--surface);color:var(--text);border-radius:8px;padding:6px 10px;font:inherit;width:260px;max-width:100%}'
      + '.cl-h{font-size:14px;margin:20px 0 10px}.cl-h:first-child{margin-top:0}.cl-h span{color:var(--muted);font-weight:400}'
      + '.cl-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(210px,1fr));gap:12px}'
      + '.cl-c{border:1px solid var(--line);background:var(--surface);color:var(--text);border-radius:10px;padding:0;font:inherit;text-align:left;cursor:pointer;overflow:hidden;display:flex;flex-direction:column}'
      + '.cl-c:hover,.cl-c:focus-visible{border-color:var(--brand)}.cl-c img{width:100%;aspect-ratio:3/2;background:#fff;display:block;object-fit:contain}'
      + '.cl-c b{font-weight:500;font-size:13px;padding:8px 10px;border-top:1px solid var(--line);overflow-wrap:anywhere}'
      + '.cl-one{display:grid;grid-template-columns:minmax(0,3fr) minmax(0,2fr);gap:14px}.cl-one iframe{width:100%;height:min(620px,70vh);border:1px solid var(--line);border-radius:10px;background:#fff}'
      + '.cl-code{height:min(620px,70vh);overflow:auto;margin:0;border:1px solid var(--line);border-radius:10px;background:var(--surface);padding:12px;font:12px/1.55 ui-monospace,Consolas,monospace;white-space:pre;tab-size:2}'
      + '.cl-t{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin:0 0 12px}.cl-t h2{font-size:16px;margin:0;flex:1 1 200px}.cl-foot{color:var(--muted);font-size:12px;margin:18px 0 0}'
      + '@media(max-width:1100px){.cl-one{grid-template-columns:minmax(0,1fr)}.cl-code{height:auto;max-height:420px}}'
      + '@media(max-width:760px){.cl{grid-template-columns:minmax(0,1fr);gap:12px}.cl-side{position:static;flex-direction:row;max-height:none;padding-bottom:4px}.cl-side button{white-space:nowrap;border:1px solid var(--line)}.cl-grid{grid-template-columns:repeat(2,minmax(0,1fr))}}';
    document.head.appendChild(s);
  }

  function matches(c: any) { return !S.q || (c.title + ' ' + c.id + ' ' + c.groups.map(label).join(' ')).toLowerCase().indexOf(S.q) >= 0; }
  function cards(l: any) {
    return '<div class="cl-grid">' + l.map(function (c: any) {
      return '<button type="button" class="cl-c" data-open="' + esc(c.id) + '"><img loading="lazy" alt="" src="' + esc(at('thumb', c.id)) + '"><b>' + esc(c.title) + '</b></button>';
    }).join('') + '</div>';
  }
  /** A search looks in every group and names each chart once; without one, each group shows all its charts, as counted in the menu. */
  function drawList() {
    var h = '';
    if (S.q) {
      var l = S.d.charts.filter(matches);
      h = l.length ? '<h2 class="cl-h">Found <span>' + l.length + '</span></h2>' + cards(l) : '<p class="note">No chart with that name.</p>';
    } else S.d.groups.forEach(function (g: any) {
      if (S.group && S.group !== g.id) return;
      var l = S.d.charts.filter(function (c: any) { return c.groups.indexOf(g.id) >= 0; });
      h += '<h2 class="cl-h">' + esc(g.label) + ' <span>' + l.length + '</span></h2>' + cards(l);
    });
    $('#clList').innerHTML = h;
    [].forEach.call(root.querySelectorAll('[data-g]'), function (b: any) { b.setAttribute('aria-current', String(!S.q && b.dataset.g === S.group)); });
  }
  function draw() {
    var d = S.d;
    root.innerHTML = '<div class="cl"><div class="cl-side" role="navigation" aria-label="Chart groups">'
      + '<button type="button" data-g="" aria-current="false">All<span>' + d.charts.length + '</span></button>'
      + d.groups.map(function (g: any) {
        return '<button type="button" data-g="' + esc(g.id) + '" aria-current="false">' + esc(g.label) + '<span>'
          + d.charts.filter(function (c: any) { return c.groups.indexOf(g.id) >= 0; }).length + '</span></button>';
      }).join('') + '</div><div id="clMain"><div class="cl-top"><input type="search" id="clQ" placeholder="Search charts" aria-label="Search charts" value="' + esc(S.q) + '"></div><div id="clList"></div>'
      + '<p class="cl-foot">Sample charts and data from the Apache ECharts examples (Apache License 2.0), ECharts ' + esc(d.version) + '.</p></div></div>';
    drawList();
    $('#clQ').oninput = function () { S.q = this.value.trim().toLowerCase(); drawList(); };
  }
  function copy(text: string, said: string) {
    (navigator.clipboard ? navigator.clipboard.writeText(text) : Promise.reject()).then(function () { toast(said); }, function () { window.prompt('Copy this text:', text); });
  }
  function open(id: any) {
    var c = S.d.charts.filter(function (x: any) { return x.id === id; })[0]; if (!c) return;
    if (!S.open) S.from = window.scrollY;
    S.open = id;
    $('#clMain').innerHTML = '<div class="cl-t"><button type="button" class="btn sm" data-back>← Back</button><h2>' + esc(c.title) + '</h2>'
      + '<button type="button" class="btn sm" data-copy>Copy code</button><button type="button" class="btn sm primary" data-ai>Copy for AI</button>'
      + '<a class="btn sm" href="' + esc(at('page', id, '&download=1')) + '" download="chart-' + esc(id) + '.html">Download page</a></div>'
      + '<div class="cl-one"><iframe title="' + esc(c.title) + '" sandbox="allow-scripts" src="' + esc(at('page', id, dark() ? '&dark=1' : '')) + '"></iframe><pre class="cl-code" translate="no" tabindex="0">Loading…</pre></div>'
      + '<p class="cl-foot">“Copy for AI” gives your AI this chart and the way to use it in a report. The downloaded page opens on its own and can be uploaded as a report.</p>';
    window.scrollTo(0, 0);
    var code = '';
    fetch(at('code', id)).then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.text(); }).then(function (t) {
      code = t; if (S.open === id) $('.cl-code').textContent = t;
    }).catch(function () { if (S.open === id) $('.cl-code').textContent = 'The code could not be loaded. Check the connection and open the chart again.'; });
    $('[data-copy]').onclick = function () { if (code) copy(code, 'Copied.'); };
    $('[data-ai]').onclick = function () {
      if (code) copy('Use this chart in my Dixi report: “' + c.title + '” (chart library, ' + id + ').\n\n' + S.d.how + '\n\nThe code, with its sample data:\n\n```js\n' + code + '```\n', 'Copied. Paste it into your AI.');
    };
  }
  function click(e: any) {
    var g = e.target.closest('[data-g]'), o = e.target.closest('[data-open]');
    if (g) { S.group = g.dataset.g; S.q = ''; S.open = ''; draw(); window.scrollTo(0, 0); }
    else if (o) open(o.dataset.open);
    else if (e.target.closest('[data-back]')) { S.open = ''; draw(); window.scrollTo(0, S.from); }
  }
  function render(el: any) {
    css();
    if (root !== el) { root = el; el.addEventListener('click', click); }
    if (S.d) { S.open = ''; return draw(); }
    el.innerHTML = '<p class="note">Loading…</p>';
    fetch('_charts/index.json', { cache: 'no-store' }).then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); }).then(function (d: any) { S.d = d; draw(); })
      .catch(function () { el.innerHTML = '<p class="note">The chart library could not be loaded. Reload the page to try again.</p>'; });
  }
  window.DIXI_CHARTS = { render: render };
})();
