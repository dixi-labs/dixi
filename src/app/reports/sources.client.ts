// sources.client.ts — the Data tab of a report built from a package (server side: sources.js; design and a clickable mockup:
// the report data model design notes, the report data model prototype design notes).
//   Metrics  what each number means (for readers) and where it comes from (technical), or the words of each ⓘ in an older report
//   Filters  which charts answer to which filter, and by what each chart can be broken down
//   Sources  the datasets on the page with their first rows, then the tables and how they are joined
// The cockpit redraws its drawer often; render() does nothing while the same report and period are on screen, so an opened
// row, the search and the scroll position stay. The drawer is wide here (cockpit.js «wide»); what to show side by side follows
// the width of the panel, not of the window. Panels stay in the page when the tab changes.
(function () {
  'use strict';
  var tabOf: Dict = {};            // report id → last sub-tab, for this visit
  var want: any = null;           // { id, metric } from the ⓘ of a report: open on that number
  function $(q: string, r: any) { return r.querySelector(q); }
  function $$(q: string, r: any): any[] { return [].slice.call(r.querySelectorAll(q)); }
  function esc(v: any) { return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c as '&']; }); }
  function num(n: any) { return Number(n || 0).toLocaleString('en-US'); }
  function nn(n: any, w: string, ws?: any) { return num(n) + ' ' + (n === 1 ? w : ws || w + 's'); }
  function when(ms: any) { var d = new Date(ms + dixiOff(ms)).toISOString(); return d.slice(8, 10) + '/' + d.slice(5, 7) + '/' + d.slice(0, 4) + ' ' + d.slice(11, 16); }   // same clock as the rest of the drawer
  function code(s: any) { return '<code translate="no">' + esc(s) + '</code>'; }
  function name(s: any) { return '<b translate="no">' + esc(s) + '</b>'; }

  function css() {
    if (document.getElementById('dsrcCss')) return;
    var s = document.createElement('style'); s.id = 'dsrcCss';
    s.textContent = ''
      + '.ds-t{display:flex;gap:4px;background:var(--surface-2);border-radius:10px;padding:4px;margin:0 0 16px}.ds-t button{flex:1;border:0;background:none;color:var(--muted);font:inherit;font-weight:600;border-radius:7px;padding:7px 10px;cursor:pointer}'
      + '.ds-t button:hover{color:var(--text)}.ds-t button[aria-selected=true]{background:var(--surface);color:var(--text);box-shadow:0 1px 3px rgba(0,0,0,.14)}'
      + '.ds-p[hidden]{display:none}.ds-h{display:flex;gap:10px;align-items:center;justify-content:space-between;flex-wrap:wrap;margin:0 0 8px}.ds-h h3{margin:0;font-size:15px;text-transform:none;letter-spacing:0;color:var(--text)}.ds-h h3 small{font-weight:500;color:var(--muted);font-size:13px;margin-left:4px}'
      + '.ds-sec{margin:0 0 24px}.ds-find{width:210px;max-width:100%;border:1px solid var(--line);background:var(--surface);color:var(--text);border-radius:8px;padding:5px 10px;font:inherit}'
      + '.ds-rows{border:1px solid var(--line);border-radius:10px;overflow:hidden;background:var(--surface)}.ds-rows>details+details{border-top:1px solid var(--line)}.ds-rows[hidden],.ds-rows details[hidden]{display:none}'
      + '.ds-rows summary{display:flex;gap:10px;align-items:center;padding:10px 12px;cursor:pointer;list-style:none}.ds-rows summary::-webkit-details-marker{display:none}.ds-rows summary:hover{background:var(--surface-2)}.ds-rows summary:focus-visible{outline:2px solid var(--brand);outline-offset:-2px}'
      + '.ds-rows summary:before{content:"";flex:none;width:7px;height:7px;border-right:2px solid var(--muted);border-bottom:2px solid var(--muted);transform:rotate(-45deg)}.ds-rows details[open]>summary:before{transform:rotate(45deg)}'
      + '.ds-rows summary .x{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--muted);font-size:13px}.ds-rows summary b{flex:none;max-width:60%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.ds-rows summary .r{margin-left:auto;color:var(--muted);font-size:13px;white-space:nowrap}'
      + '.ds-rows details.hit>summary{background:var(--brand-soft)}.ds-in{padding:0 14px 13px 29px}.ds-in p{margin:0 0 8px}'
      + '.ds-in pre{background:var(--surface-2);color:var(--text);border-radius:8px;padding:12px;margin:8px 0 0;overflow:auto;max-height:420px;font:12.5px/1.55 ui-monospace,Consolas,monospace;white-space:pre}.ds-in pre b{color:var(--brand)}'
      // The picture is never dropped to save room: a narrow panel scrolls it sideways. Only a phone gets the list instead.
      + '.ds-relbox{overflow-x:auto;margin:0 0 12px;padding:4px 2px}.ds-rel{position:relative;display:flex;justify-content:space-between;gap:110px;align-items:center}.ds-rel>svg{position:absolute;inset:0;width:100%;height:100%;pointer-events:none;overflow:visible}.ds-rel>div{display:flex;flex-direction:column;gap:22px;flex:0 1 210px;min-width:150px;z-index:1}.ds-alone{display:flex;flex-wrap:wrap;gap:14px;margin:0 0 12px}.ds-alone .ds-tb{width:230px;max-width:100%}'
      + '.ds-rel path{fill:none;stroke:var(--muted);stroke-width:1.5}.ds-rel path.q{stroke-dasharray:5 4}.ds-rel path.bad{stroke:var(--err)}.ds-rel text{font-size:13px;font-weight:600;fill:var(--text);paint-order:stroke;stroke:var(--surface);stroke-width:5px;stroke-linejoin:round}.ds-rel text.w{fill:var(--warn)}.ds-rel text.bad{fill:var(--err)}'
      + '.ds-rel.on g:not(.hi){opacity:.18}.ds-rel g.hi path{stroke:var(--brand);stroke-width:2}.ds-rel g.hi path.bad{stroke:var(--err)}.ds-rel.on .ds-tb:not(.hi){opacity:.45}'
      + '.ds-tb{position:relative;display:block;width:100%;padding:0;text-align:left;font:inherit;color:var(--text);background:var(--surface);border:1px solid var(--line);border-radius:10px;overflow:hidden;cursor:pointer}.ds-tb:hover,.ds-tb[aria-pressed=true]{border-color:var(--brand)}.ds-tb:focus-visible{outline:2px solid var(--brand);outline-offset:2px}'
      + '.ds-tb .n{display:flex;gap:8px;align-items:center;padding:7px 10px;font-weight:700;background:var(--surface-2)}.ds-tb .n span{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.ds-tb .n i{flex:none;font-style:normal;font-size:11px;font-weight:600;opacity:.75}.ds-tb.m .n{background:var(--brand-soft);color:var(--brand)}.ds-tb .c{display:block;padding:1px 10px;font-size:13px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.ds-tb .c.k{font-weight:700}.ds-tb .n+.c{margin-top:5px}.ds-tb .c:last-child{margin-bottom:6px}'
      + '.ds-li{margin:0 0 14px;padding-left:18px}.ds-li li{margin:5px 0}.ds-relbox+.ds-li{display:none}'
      + '.ds-b{background:var(--surface-2);border-radius:8px;padding:9px 12px;margin:0 0 10px;font-size:13.5px}.ds-b.bad{background:var(--err-soft);color:var(--err)}.ds-b.warn{background:var(--warn-soft)}'
      + '.ds-lnk{border:0;background:none;padding:0;font:inherit;font-weight:600;color:var(--brand);cursor:pointer}.ds-lnk:hover{text-decoration:underline}.ds-lnk:disabled{opacity:.6;cursor:default}'
      + '.ds-dl{margin:0;display:grid;grid-template-columns:150px minmax(0,1fr);gap:7px 12px}.ds-dl dt{color:var(--muted)}.ds-dl dd{margin:0;min-width:0;overflow-wrap:anywhere}.ds-dl code,.ds-in code{overflow-wrap:anywhere}'
      + '.ds-iss{border:1px solid var(--line);border-left:4px solid var(--warn);border-radius:10px;margin:0 0 10px;background:var(--surface)}.ds-iss summary{padding:10px 12px;cursor:pointer;font-weight:600}.ds-iss .ds-in{padding-left:14px}.ds-act{display:flex;gap:8px;flex-wrap:wrap;margin-top:10px}.ds-acc{display:flex;gap:8px;flex-wrap:wrap;margin-top:10px}.ds-acc[hidden]{display:none}.ds-acc input{flex:1;min-width:200px;border:1px solid var(--line);background:var(--surface);color:var(--text);border-radius:8px;padding:6px 10px;font:inherit}'
      + '.ds-map{width:calc(100vw - 32px);max-width:none;height:calc(100vh - 32px);height:calc(100dvh - 32px);max-height:none;border:1px solid var(--line);border-radius:14px;background:var(--surface);color:var(--text);padding:18px 20px}.ds-map::backdrop{background:rgba(10,14,24,.5)}.ds-cols{position:relative;max-width:1400px;display:grid;grid-template-columns:repeat(4,minmax(150px,1fr));gap:56px;margin-top:14px}.ds-cols svg{position:absolute;inset:0;width:100%;height:100%;pointer-events:none;overflow:visible}.ds-cols path{fill:none;stroke:var(--line);stroke-width:1.5}.ds-cols path.hi{stroke:var(--brand);stroke-width:2.5}.ds-cols path.lo{opacity:.25}'
      + '.ds-cols h4{margin:0 0 8px;font-size:13px;color:var(--muted)}.ds-nd{display:block;width:100%;text-align:left;font:inherit;color:var(--text);background:var(--surface);border:1px solid var(--line);border-radius:8px;padding:7px 10px;margin:0 0 8px;cursor:pointer;overflow-wrap:anywhere}.ds-nd.lo{opacity:.35}.ds-nd[aria-pressed=true],.ds-nd:hover{border-color:var(--brand)}.ds-scroll{overflow-x:auto}'
      // Metrics as a table: every row is a <details>, its summary the cells. Widths follow the panel (container), not the window.
      + '#paneModel{container-type:inline-size}.ds-mt .ds-hd,.ds-mt>details>summary{display:grid;grid-template-columns:14px minmax(120px,1.1fr) minmax(0,2fr) minmax(0,1.3fr) 92px;gap:12px;align-items:center}.ds-mt .ds-hd{padding:7px 12px;font-size:11.5px;font-weight:600;text-transform:uppercase;letter-spacing:.04em;color:var(--muted);background:var(--surface-2);border-bottom:1px solid var(--line)}.ds-mt>details>summary b{max-width:none;white-space:normal}.ds-mt>details>summary .c{min-width:0;font-size:13.5px;color:var(--muted);overflow:hidden;text-overflow:ellipsis;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical}.ds-mt>details>summary .c.m{color:var(--text)}.ds-mt>details[open]>summary .c{-webkit-line-clamp:none}.ds-mt .nar{display:none}.ds-mt>details>summary .r{margin:0;text-align:right}'
      + '.ds-mt .ds-in{padding-top:8px}.ds-two{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:20px 28px;align-items:start}.ds-two h4,.ds-tec>summary{margin:0 0 8px;font-size:13px;font-weight:600;color:var(--muted)}.ds-in .ds-tec>summary{padding:0;background:none;cursor:pointer}.ds-in .ds-tec>summary:hover{background:none;color:var(--text)}'
      + '.ds-chips{display:flex;flex-wrap:wrap;gap:6px}.ds-chip{display:inline-block;border:1px solid var(--line);border-radius:999px;background:var(--surface);color:var(--text);padding:2px 10px;font-size:13px;text-decoration:none}a.ds-chip:hover{border-color:var(--brand);color:var(--brand)}'
      + '.ds-cp{border:0;background:none;color:var(--brand);font:inherit;font-size:12px;cursor:pointer;padding:0 4px;white-space:nowrap}.ds-cp:hover{text-decoration:underline}'
      + '.ds-mx{width:100%;border-collapse:collapse;font-size:13.5px}.ds-mx th,.ds-mx td{padding:8px 10px;border-bottom:1px solid var(--line);text-align:center}.ds-mx th:first-child,.ds-mx td:first-child{text-align:left}.ds-mx thead th{font-weight:600;color:var(--text);background:var(--surface-2);position:sticky;top:0}.ds-mx thead th small{display:block;font-weight:400;font-size:11.5px;color:var(--muted)}.ds-mx tbody th{font-weight:500}.ds-mx tr:last-child>*{border-bottom:0}.ds-mx .y{color:var(--ok);font-weight:700}.ds-mx .no{color:var(--muted);opacity:.6}.ds-box{border:1px solid var(--line);border-radius:10px;overflow:auto;background:var(--surface)}'
      + '.ds-flt{display:grid;grid-template-columns:minmax(110px,180px) minmax(0,1fr);gap:8px 16px;margin:0}.ds-flt dt{font-weight:600}.ds-flt dd{margin:0}'
      + '.ds-smp{margin:10px 0 0;border:1px solid var(--line);border-radius:8px;overflow:auto;max-height:360px}.ds-smp table{border-collapse:collapse;font-size:12.5px;white-space:nowrap;min-width:100%}.ds-smp th,.ds-smp td{padding:5px 10px;border-bottom:1px solid var(--line);text-align:left}.ds-smp th{position:sticky;top:0;background:var(--surface-2)}.ds-smp .n{text-align:right;font-variant-numeric:tabular-nums}'
      + '.ds-ok{font-size:12.5px;font-weight:600;border:0;border-radius:999px;padding:2px 10px;background:var(--ok-soft);color:var(--ok);cursor:pointer;font-family:inherit}.ds-ok.bad{background:var(--err-soft);color:var(--err)}.ds-ok.q{background:var(--warn-soft);color:var(--warn)}'
      + '@container (max-width:760px){.ds-two{grid-template-columns:1fr}.ds-mt .nar{display:block}.ds-mt .ds-hd{display:none}.ds-mt>details>summary{grid-template-columns:14px minmax(0,1fr) auto;gap:2px 10px}.ds-mt>details>summary .c{grid-column:2/4}.ds-mt>details>summary .c.v{display:none}.ds-mt>details>summary .r{grid-row:1;grid-column:3}}'
      + '@container (max-width:600px){.ds-dl,.ds-flt{grid-template-columns:1fr;gap:2px}.ds-dl dd,.ds-flt dd{margin-bottom:8px}.ds-find{width:100%}.ds-in{padding-left:14px}.ds-rows summary .x{display:none}}'
      + '@container (max-width:430px){.ds-relbox{display:none}.ds-relbox+.ds-li{display:block}}';
    document.head.appendChild(s);
  }

  // ── entry points ──
  function render(el: any, o: any) {
    var key = [o.id, o.period, o.stamp].join('|');
    if (el.dataset.ds === key) return;
    css(); el.dataset.ds = key;
    el.innerHTML = '<p class="note">Loading report data…</p>';
    get('_reportsources?id=' + encodeURIComponent(o.id) + '&period=' + encodeURIComponent(o.period || '')).then(function (d: any) { if (el.dataset.ds === key) draw(el, o, d); })
      .catch(function (e: any) { if (el.dataset.ds === key) el.innerHTML = '<div class="card"><h3>Data</h3><p class="note">' + esc(e.message) + '</p></div>'; });
  }
  function leave(el: any) { delete el.dataset.ds; }
  function get(u: string, body?: any) {
    return fetch(u, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : { cache: 'no-store' })
      .then(function (r) { return r.json().then(function (j: any) { if (!r.ok) throw new Error(j.error || 'HTTP ' + r.status); return j; }); });
  }

  function draw(el: any, o: any, d: any, tab?: any) {
    // What wires() needs of each join: kept on the element so a resize can redraw the lines by itself.
    el.dataset.dsj = JSON.stringify(d.joins.map(function (j: any) { return { s: j.state, t: (j.oneCols.length > 1 ? nn(j.oneCols.length, 'column') : j.manyCols[0]) + ' · ' + mark(j), a: j.one, b: j.many, ka: j.oneCols[0].toLowerCase(), kb: j.manyCols[0].toLowerCase(), w: j.keeps.length > 0 && j.drops.length > 0 }; }));
    var target = want && want.id === o.id ? want : null; want = null;
    tab = target ? 'num' : tab || tabOf[o.id] || (d.model.described || d.defs.length ? 'num' : 'src');
    var numB = d.model.breakdowns.length, T = [['num', 'Metrics', numbers(d, o), d.model.metrics.length || d.defs.length], ['flt', 'Filters', filters(d), d.model.breakdowns.filter(function (b: any) { return b.use === 'filter'; }).length], ['src', 'Sources', sources(d), d.queries.length]].filter(function (t) { return t[0] !== 'flt' || numB; });
    if (!T.some(function (t) { return t[0] === tab; })) tab = T[0][0];
    el.innerHTML = issues(d)
      + '<div class="ds-t" role="tablist" aria-label="Data">' + T.map(function (t) { return '<button type="button" role="tab" id="ds-tab-' + t[0] + '" aria-controls="ds-' + t[0] + '" data-dstab="' + t[0] + '"><span>' + t[1] + '</span>' + (t[3] ? ' <span class="tab-n">' + t[3] + '</span>' : '') + '</button>'; }).join('') + '</div>'
      + T.map(function (t) { return '<div class="ds-p" role="tabpanel" id="ds-' + t[0] + '" aria-labelledby="ds-tab-' + t[0] + '">' + t[2] + '</div>'; }).join('');
    el.onclick = function (e: any) { click(e, el, o, d); };
    el.onsubmit = function (e: any) {
      var f = e.target.closest('.ds-acc'); if (!f) return; e.preventDefault();
      get('_reportsources/accept', { id: o.id, period: o.period, code: f.dataset.code, reason: $('input', f).value }).then(function (x: any) { redraw(el, o, x); $('#ds-tab-num', el).focus(); })
        .catch(function (err: any) { f.insertAdjacentHTML('beforeend', '<span style="color:var(--err);width:100%">' + esc(err.message) + '</span>'); });
    };
    el.oninput = function (e: any) { if (e.target.className === 'ds-find') find(el, e.target.value); };
    el.onkeydown = function (e: any) {
      var b = e.target.closest('[data-dstab]'); if (!b || !/^Arrow(Left|Right)$/.test(e.key)) return;
      e.preventDefault(); var all = $$('[data-dstab]', el), n = all[(all.indexOf(b) + (e.key === 'ArrowRight' ? 1 : all.length - 1)) % all.length].dataset.dstab; go(el, o, n); $('#ds-tab-' + n, el).focus();
    };
    go(el, o, tab); wires(el);
    el.onmouseover = function (e: any) { var c = e.target.closest && e.target.closest('.ds-rel .ds-tb'); glow(el, c ? c.dataset.dst : ''); };
    el.onfocusin = el.onmouseover;
    if (target) { var metricEl = document.getElementById('dsm-' + target.metric); if (metricEl) reveal(el, metricEl); }
    if (window.ResizeObserver) { if (el._dsRo) el._dsRo.disconnect(); el._dsRo = new ResizeObserver(function () { wires(el); }); el._dsRo.observe(el); }
    // Keys are asked about while a preview is being looked at: come back for the answer.
    if (d.checking) { var key = el.dataset.ds; setTimeout(function () { if (el.dataset.ds !== key || !document.body.contains(el)) return; get('_reportsources?id=' + encodeURIComponent(o.id) + '&period=' + encodeURIComponent(o.period || '')).then(function (x: any) { if (el.dataset.ds === key) redraw(el, o, x); }).catch(function () {}); }, 4000); }
  }
  /** Draw again with what was open still open. */
  function redraw(el: any, o: any, d: any) {
    var open = $$('details[open]', el).map(function (x: any) { return x.id; }), q = $('.ds-find', el), v = q ? q.value : '', top = el.parentNode ? el.parentNode.scrollTop : 0;
    draw(el, o, d, tabOf[o.id]);
    open.forEach(function (i) { var x = i && document.getElementById(i); if (x) x.open = true; });
    if (v && $('.ds-find', el)) { $('.ds-find', el).value = v; find(el, v); }
    if (el.parentNode) el.parentNode.scrollTop = top;
  }
  function go(el: any, o: any, t: any) {
    tabOf[o.id] = t;
    $$('[data-dstab]', el).forEach(function (b: any) { var on = b.dataset.dstab === t; b.setAttribute('aria-selected', String(on)); b.tabIndex = on ? 0 : -1; $('#ds-' + b.dataset.dstab, el).hidden = !on; });
    wires(el);
  }

  function reveal(el: any, x: any) {
    $$('.hit', el).forEach(function (y: any) { y.classList.remove('hit'); });
    x.hidden = false; x.open = true; x.classList.add('hit'); x.scrollIntoView({ block: 'center' }); $('summary', x).focus({ preventScroll: true });
  }

  // ── something to look at: differences that came with new data ──
  function issues(d: any) {
    return (d.checks.issues || []).map(function (i: any, n: any) {
      return '<details class="ds-iss" id="dsi-' + n + '"><summary>' + esc(i.title) + '</summary><div class="ds-in"><p>' + esc(i.detail) + '</p><div class="ds-act"><button type="button" class="btn sm primary" data-dsfix="' + n + '">Copy fix request for AI</button>'
        + (i.queries.length ? '<button type="button" class="btn sm" data-dsshow="' + n + '">' + (i.queries.length > 1 ? 'Show queries' : 'Show query') + '</button>' : '')
        + (d.checks.mayAccept ? '<button type="button" class="btn sm" data-dsacc="' + n + '" aria-expanded="false">Accept</button>' : '') + '</div>'
        + '<form class="ds-acc" data-code="' + esc(i.code) + '" hidden><input required minlength="5" maxlength="300" aria-label="Reason for accepting" placeholder="Reason for accepting"><button class="btn sm primary">Save</button><span class="note" style="width:100%">The issue reappears if the difference increases by more than 50%.</span></form></div></details>';
    }).join('')
      + (d.checks.accepted || []).map(function (i: any) { return '<p class="note" style="margin:0 0 10px">' + esc(i.title) + ': ' + esc(i.reason) + ' (' + esc(String(i.by).split('@')[0]) + ', ' + when(i.at).slice(0, 10) + ')</p>'; }).join('');
  }

  // ── Numbers ──
  function words(d: any, f: any) { var by: Dict = {}; d.model.metrics.forEach(function (m: any) { by[m.id] = m.name; }); return esc(f).replace(/(\w+\s*\(\s*)?\[([^\]]+)\]/g, function (all, fn, n: any) { var agg = /^(SUM|AVG|MIN|MAX|COUNT|COUNTD|MEDIAN|PERCENTILE|STDEV)\b/i.test(fn || ''); return (fn || '') + '[' + (agg ? esc(d.model.labels[n]) || n : esc(by[n]) || n) + ']'; }); }
  /** The formula as a reader would say it: «(Revenue − Cost) ÷ Revenue». Sums are what numbers on a page are by default; every
   *  other way of adding up is named. */
  function plain(d: any, f: any) {
    var by: Dict = {}, say: Record<string, string> = { avg: 'average of ', min: 'lowest ', max: 'highest ', count: 'number of ', countd: 'number of different ', median: 'median of ', stdev: 'standard deviation of ' }; d.model.metrics.forEach(function (m: any) { by[m.id] = m.name; });
    return String(f).replace(/\bPERCENTILE\s*\(\s*\[([^\]]+)\]\s*,\s*(0?\.\d+)\s*\)/gi, function (all, n: any, s) { return 'percentile ' + Number((s * 100).toFixed(4)) + ' of ' + (d.model.labels[n] || n); })
      .replace(/\b(SUM|AVG|MIN|MAX|COUNTD|COUNT|MEDIAN|STDEV)\s*\(\s*\[([^\]]+)\]\s*\)/gi, function (all, fn, n: any) { return (say[fn.toLowerCase()] || '') + (d.model.labels[n] || n); })
      .replace(/\[([^\]]+)\]/g, function (all, n) { return by[n] || d.model.labels[n] || n; }).replace(/\s*\/\s*/g, ' ÷ ').replace(/\s*\*\s*/g, ' × ').replace(/\s+-\s+/g, ' − ');
  }
  function simple(d: any, f: any) { return /^[^()]*$|^\([^()]*\)[^()]*$/.test(plain(d, f).replace(/\s/g, '')) && plain(d, f).length < 90; }
  /** The charts of a metric; each opens the report at that chart (page-model.client.ts, reports refreshed since 20.12.2026). */
  function chips(d: any, o: any, list: any) {
    var periodQuery = o.period ? '?period=' + encodeURIComponent(o.period) : '';
    return '<div class="ds-chips">' + list.map(function (v: any) { return '<a class="ds-chip" target="_blank" rel="noopener" title="Open the report at this chart" href="r/' + encodeURIComponent(o.id) + periodQuery + '#dixi-chart=' + encodeURIComponent(v.id) + '">' + esc(v.title) + '</a>'; }).join('') + '</div>';
  }
  function cp(t: any) { return ' <button type="button" class="ds-cp" data-dscp="' + esc(t) + '">Copy</button>'; }
  function declared(d: any, o: any) {
    var M = d.model, warn: Dict = {}, cat: Dict = {};
    M.warnings.forEach(function (w: any) { if (w.metric) (warn[w.metric] = warn[w.metric] || []).push(w.text); });
    (d.catalog || []).forEach(function (c: any) { cat[c.id] = c; });
    var row = function (a: string, b: any) { return b ? '<dt>' + a + '</dt><dd>' + b + '</dd>' : ''; };
    var h = '<div class="ds-sec">' + (M.metrics.length > 8 ? '<div class="ds-h"><span></span><input class="ds-find" type="search" placeholder="Search metrics and charts" aria-label="Search metrics and charts"></div>' : '')
      + '<div class="ds-rows ds-mt" id="dsNums"><div class="ds-hd" aria-hidden="true"><span></span><span>Metric</span><span>Meaning</span><span>Compared with</span><span style="text-align:right">Used in</span></div>'
      + M.metrics.map(function (m: any) {
        var w = warn[m.id] || [], c = cat[m.id], hasProblem = w.length || (c && ['differs', 'name', 'unknown'].indexOf(c.state) >= 0), used = M.visuals.filter(function (v: any) { return (v.metrics || []).indexOf(m.id) >= 0; }), calc = simple(d, m.formula) ? plain(d, m.formula) : '';
        return '<details id="dsm-' + esc(m.id) + '" data-f="' + esc((m.name + ' ' + m.desc + ' ' + m.visuals.join(' ')).toLowerCase()) + '"><summary><b>' + esc(m.name) + (hasProblem ? ' <span class="badge b-warn">Check</span>' : '') + '</b><span class="c m">' + (m.desc ? esc(m.desc) : calc ? esc(calc) : '<span class="note">No description</span>') + '</span><span class="c v">' + (esc(m.compare) || '—') + '</span><span class="r">' + nn(used.length, 'chart') + '</span></summary><div class="ds-in">'
          + w.map(function (t: any) { return '<div class="ds-b warn">' + esc(t) + '</div>'; }).join('')
          + (m.calculated ? '' : '<div class="ds-b">The author wrote this formula. Dixi did not check that the page uses it; charts may differ.</div>')
          + '<div class="ds-two"><section><h4>For readers</h4><dl class="ds-dl">' + row('Calculation', calc && calc !== m.name ? esc(calc) : '') + row('Scope', M.scope.map(esc).join('<br>')) + (m.compare ? '<dt class="nar">Compared with</dt><dd class="nar">' + esc(m.compare) + '</dd>' : '') + row('Favorable when', m.good ? (m.good === 'up' ? 'Higher' : 'Lower') : '')
          + row('Not additive across', esc(m.notAcross.join(', '))) + row('Shown in', used.length ? chips(d, o, used) : '') + '</dl></section>'
          + '<details class="ds-tec" id="dst-' + esc(m.id) + '"><summary>Technical details</summary><dl class="ds-dl">' + row('Formula in the report', '<code translate="no">' + words(d, m.formula) + '</code>' + cp(m.formula))
          + row('At the source', m.source.map(function (s: any) { return code(s.text) + (s.from === 'sql' ? cp(s.text) : ' <span class="note">written by the author</span>'); }).join('<br>'))
          + row('Dataset', m.queries.map(function (q: any) { return '<button type="button" class="ds-lnk" data-dsq="' + esc(q) + '" translate="no">' + esc(q) + '</button>'; }).join(', ')) + row('Owner', esc(m.owner))
          + row('Catalog', c ? (c.ref ? '<b translate="no">' + esc(c.ref) + '</b><br>' : '') + esc(c.text) + (c.why.length ? '<br><span class="note">' + esc(c.why.join(' ')) + '</span>' : '') : '') + '</dl></details></div></div></details>';
      }).join('') + '</div><p class="note" id="dsNone" hidden>No results.</p></div>';
    M.warnings.filter(function (w: any) { return !w.metric; }).forEach(function (w: any) { h += '<div class="ds-b warn">' + esc(w.text) + '</div>'; });
    return h;
  }

  // ── Filters ──
  // Two different things, kept apart: a FILTER is a control on the page; a BREAKDOWN is a column the data of a chart is split by,
  // without a control of its own. A tick says that the data behind the chart has the column (reportmodel.js «breakdowns»).
  function filters(d: any) {
    var B = d.model.breakdowns, F = B.filter(function (b: any) { return b.use === 'filter'; }), R = B.filter(function (b: any) { return b.use !== 'filter'; }), h = '';
    var say = function (b: any) {
      var n = b.on.length, all = n + b.off.length;
      return !all ? '<span class="note">The charts it changes are not known.</span>' : !b.off.length ? 'Changes <b>all ' + nn(all, 'chart') + '</b>.' : 'Changes ' + n + ' of ' + nn(all, 'chart') + '. <b>Does not change:</b> <div class="ds-chips" style="margin-top:6px">' + b.off.map(function (t: any) { return '<span class="ds-chip">' + esc(t) + '</span>'; }).join('') + '</div>';
    };
    h += '<div class="ds-sec"><div class="ds-h"><h3>Filters on the page</h3></div>' + (F.length ? '<dl class="ds-flt">' + F.map(function (b: any) { return '<dt>' + esc(b.name) + '</dt><dd>' + say(b) + (b.desc ? '<div class="note">' + esc(b.desc) + '</div>' : '') + '</dd>'; }).join('') + '</dl>' : '<p class="note" style="margin:0">This report declares no filter.</p>') + '</div>';
    if (R.length) {
      var charts: any[] = []; R.forEach(function (b: any) { b.on.concat(b.off).forEach(function (t: any) { if (charts.indexOf(t) < 0) charts.push(t); }); });
      var order = d.model.visuals.map(function (v: any) { return v.title; }); charts.sort(function (a: any, b: any) { return order.indexOf(a) - order.indexOf(b); });
      h += '<div class="ds-sec"><div class="ds-h"><h3>Breakdowns</h3></div><p class="note" style="margin:0 0 10px">What the data behind each chart is split by. These are not filters: a chart without a tick cannot be narrowed to one value of that column.</p>'
        + (charts.length ? '<div class="ds-box"><table class="ds-mx"><thead><tr><th scope="col">Chart</th>' + R.map(function (b: any) { return '<th scope="col"' + (b.desc ? ' title="' + esc(b.desc) + '"' : '') + '>' + esc(b.name) + (b.on.length && !b.off.length ? '<small>all charts</small>' : '') + '</th>'; }).join('') + '</tr></thead><tbody>'
          + charts.map(function (t) { return '<tr><th scope="row">' + esc(t) + '</th>' + R.map(function (b: any) { return b.on.indexOf(t) >= 0 ? '<td class="y"><span aria-label="Yes">✓</span></td>' : '<td class="no"><span aria-label="No">–</span></td>'; }).join('') + '</tr>'; }).join('') + '</tbody></table></div>'
          : '<dl class="ds-flt">' + R.map(function (b: any) { return '<dt>' + esc(b.name) + '</dt><dd>' + esc(b.desc) + '</dd>'; }).join('') + '</dl>') + '</div>';
    }
    return h;
  }
  function numbers(d: any, o: any) {
    if (d.model.described) return declared(d, o);
    var h = '<div class="ds-sec"><div class="ds-h"><h3>Metrics' + (d.defs.length ? ' <small>' + d.defs.length + '</small>' : '') + '</h3>'
      + (d.defs.length > 8 ? '<input class="ds-find" type="search" placeholder="Search metrics" aria-label="Search metrics">' : '') + '</div>';
    if (d.defs.length) h += '<div class="ds-rows" id="dsNums">' + d.defs.map(function (x: any, i: any) { return '<details id="dsn-' + i + '" data-f="' + esc((x.title + ' ' + x.def).toLowerCase()) + '"><summary><b>' + esc(x.title) + '</b><span class="x">' + esc(x.def) + '</span></summary><div class="ds-in">' + esc(x.def) + '</div></details>'; }).join('') + '</div><p class="note" id="dsNone" hidden>No results.</p>'
      + '<p class="note" style="margin-top:8px">Definitions provided by the report author. Not compared with the SQL.</p>';
    else h += '<p class="note" style="margin:0">No metric definitions in this report.</p>';
    if (d.queries.some(function (q: any) { return q.kind === 'sql'; })) h += '<p style="margin:10px 0 0"><button type="button" class="btn sm" data-dsdesc>Copy AI request for metric definitions</button></p>';
    h += '</div><div class="ds-sec"><div class="ds-h"><h3>Data in the report</h3></div><div class="ds-rows">' + d.queries.map(function (q: any) {
      var sets = q.datasets.length ? q.datasets : [{ name: q.label, rows: q.rows, columns: q.columns }];
      return sets.map(function (s: any, i: any) { return '<details id="dsd-' + esc(q.label) + '-' + i + '"><summary>' + name(s.name) + '<span class="x" translate="no">' + esc((s.columns || []).join(', ')) + '</span><span class="r">' + (s.rows == null ? '' : nn(s.rows, 'row')) + '</span></summary><div class="ds-in">' + (s.columns && s.columns.length ? s.columns.map(code).join(' ') : '<span class="note">Columns appear after the next refresh.</span>') + '</div></details>'; }).join('');
    }).join('') + '</div></div>';
    return h;
  }
  function find(el: any, v: any) {
    v = v.trim().toLowerCase(); var n = 0;
    $$('#dsNums>details', el).forEach(function (x: any) { x.hidden = !!v && x.dataset.f.indexOf(v) < 0; if (!x.hidden) n++; });
    $('#dsNone', el).hidden = n > 0; $('#dsNums', el).hidden = n === 0;
  }

  // ── Sources ──
  function short(d: any, k: any) { for (var i = 0; i < d.tables.length; i++) if (d.tables[i].key === k) return d.tables[i].short; return k; }
  function mark(j: any) { return j.state === 'ok' ? '1-n' : j.state === 'dup' ? 'n-n !' : '1-n ?'; }
  function keyText(j: any) { return j.oneCols.join(', ').toLowerCase() === j.manyCols.join(', ').toLowerCase() ? code(j.oneCols.join(', ')) : code(j.oneCols.join(', ')) + ' = ' + code(j.manyCols.join(', ')); }
  function card(d: any, k: any, at: any) {
    var t = d.tables.filter(function (x: any) { return x.key === k; })[0], ks: any[] = [], fact = !d.joins.some(function (j: any) { return j.one === k; });
    d.joins.forEach(function (j: any) { (j.one === k ? j.oneCols : []).concat(j.many === k ? j.manyCols : []).forEach(function (c: any) { if (!ks.some(function (x) { return x.toLowerCase() === c.toLowerCase(); })) ks.push(c); }); });
    // Keys stand in the order of the tables they lead to, so that the lines into one card do not cross.
    var far = function (c: any) { var y: any[] = []; d.joins.forEach(function (j: any) { if (j.many === k && j.manyCols[0].toLowerCase() === c.toLowerCase()) y.push(at[j.one]); if (j.one === k && j.oneCols[0].toLowerCase() === c.toLowerCase()) y.push(at[j.many]); }); return y.length ? Math.min.apply(null, y) : 99; };
    ks.sort(function (a: any, b: any) { return far(a) - far(b); });
    var lone = !ks.length, show = lone ? t.cols.slice(0, 6) : ks, rest = t.cols.filter(function (c: any) { return !show.some(function (x: any) { return x.toLowerCase() === c.toLowerCase(); }); }).length;
    return '<button type="button" class="ds-tb' + (fact && !lone ? ' m' : '') + '" data-dst="' + esc(k) + '" aria-pressed="false" title="' + esc(t.name) + '"><span class="n"><span translate="no">' + esc(t.short) + '</span>' + (lone ? '' : '<i>' + (fact ? 'Fact' : 'Dim') + '</i>') + '</span>'
      + show.map(function (c: any) { return '<span class="c' + (lone ? '' : ' k') + '" translate="no" data-c="' + esc(c.toLowerCase()) + '">' + esc(c) + '</span>'; }).join('') + (rest ? '<span class="c note">+ ' + nn(rest, 'column') + '</span>' : '') + '</button>';
  }
  /** Every table once. Left to right: looked-up tables, what they describe, the facts. A table stands one column after the last
   *  table it looks up; inside a column, next to what it is joined with, so that few lines cross. */
  function picture(d: any) {
    var lv: Dict = {}, ks: any[] = []; d.joins.forEach(function (j: any) { [j.one, j.many].forEach(function (k) { if (lv[k] === undefined) { lv[k] = 0; ks.push(k); } }); });
    for (var n = 0; n < ks.length; n++) d.joins.forEach(function (j: any) { if (j.one !== j.many && lv[j.many] <= lv[j.one] && lv[j.one] < ks.length) lv[j.many] = lv[j.one] + 1; });
    var max = Math.max.apply(null, ks.map(function (k) { return lv[k]; })), cols: any[] = [], at: Dict = {};
    for (var i = 0; i <= max; i++) cols.push(ks.filter(function (k) { return lv[k] === i; }));
    var place = function () { cols.forEach(function (c) { c.forEach(function (k: any, y: any) { at[k] = y - (c.length - 1) / 2; }); }); }; place();
    for (var r = 0; r < 4; r++) cols.forEach(function (c) {
      var want: Dict = {}; c.forEach(function (k: any) { var ys = d.joins.filter(function (j: any) { return j.one === k || j.many === k; }).map(function (j: any) { return at[j.one === k ? j.many : j.one]; }); want[k] = ys.reduce(function (a: any, b: any) { return a + b; }, 0) / (ys.length || 1); });
      c.sort(function (a: any, b: any) { return want[a] - want[b]; }); place();
    });
    var list = '<ul class="ds-li">' + d.joins.map(function (j: any) { return '<li>' + name(short(d, j.one)) + ' ' + mark(j) + ' ' + name(short(d, j.many)) + ' by ' + keyText(j) + '</li>'; }).join('') + '</ul>';
    var n2 = cols.length;
    return '<div class="ds-relbox"><div class="ds-rel" style="min-width:' + (n2 * 150 + (n2 - 1) * 110) + 'px;max-width:' + (n2 * 210 + (n2 - 1) * 450) + 'px"><svg aria-hidden="true"></svg>' + cols.map(function (c) { return '<div>' + c.map(function (k: any) { return card(d, k, at); }).join('') + '</div>'; }).join('') + '</div></div>' + list;
  }
  function qs(a: any) { return a.map(function (q: any) { return 'query <button type="button" class="ds-lnk" data-dsq="' + esc(q) + '" translate="no">' + esc(q) + '</button>'; }).join(', ').replace(/, (?=[^,]*$)/, ' and '); }
  function notes(d: any) {
    var h = '';
    d.joins.slice().sort(function (a: any, b: any) { return Number(b.state === 'dup') - Number(a.state === 'dup'); }).forEach(function (j: any) {     // the worst first
      var one = short(d, j.one), many = short(d, j.many);
      if (j.state === 'dup') h += '<div class="ds-b bad">' + name(j.oneCols.join(' + ')) + ' has duplicate values in ' + name(one) + (j.examples.length ? ' (for example ' + esc(j.examples.slice(0, 3).join(', ')) + ')' : '') + '. Each duplicate counts the matching rows of ' + name(many) + ' again.</div>';
      if (j.keeps.length && j.drops.length) h += '<div class="ds-b warn">' + name(short(d, j.to)) + ' is joined in two ways. Rows of ' + name(short(d, j.from)) + ' without a match are retained by ' + qs(j.keeps) + ' and excluded by ' + qs(j.drops) + '. Totals may differ.</div>';
      if (j.state === 'error') h += '<div class="ds-b">' + name(one) + ' could not be verified: ' + esc(j.error) + '</div>';
    });
    var has = function (s: string) { return d.joins.some(function (j: any) { return j.state === s; }); };
    if (has('unsure')) h += '<p class="note">"1-n ?": a join with an additional condition, such as a date range, cannot be verified.</p>';
    var sk = d.queries.reduce(function (n: any, q: any) { return n + q.skipped; }, 0);
    if (sk) h += '<p class="note">' + nn(sk, 'join') + ' could not be analyzed and ' + (sk === 1 ? 'is' : 'are') + ' not shown. See the SQL below.</p>';
    return h;
  }
  var WORDS = /\b(SELECT|DISTINCT|FROM|LEFT|RIGHT|FULL|INNER|CROSS|OUTER|JOIN|ON|USING|WHERE|AND|OR|NOT|IN|IS|NULL|BETWEEN|GROUP BY|ORDER BY|HAVING|LIMIT|UNION ALL|UNION|WITH|AS|CASE|WHEN|THEN|ELSE|END)\b/g;
  function paint(sql: any) {       // comments and texts are left alone, the rest gets its keywords in bold
    return sql.split(/(--[^\n]*|\/\*[\s\S]*?\*\/|'(?:''|[^'])*')/).map(function (p: any, i: any) { return i % 2 ? (p.charAt(0) === "'" ? esc(p) : '<span class="note">' + esc(p) + '</span>') : esc(p).replace(WORDS, '<b>$1</b>'); }).join('');
  }
  /** One word about all keys, next to the heading; a click asks the source again. */
  function keys(d: any) {
    var has = function (s: string) { return d.joins.some(function (j: any) { return j.state === s; }); }, at = Math.max.apply(null, d.joins.map(function (j: any) { return j.at || 0; }));
    if (d.checking) return '<span class="ds-ok q">Verifying keys…</span>';
    if (has('dup')) return '<button type="button" class="ds-ok bad" data-dscheck title="A key repeats on both sides: see below. Click to verify again.">✕ Duplicate keys</button>';
    if (has('unknown') || has('error')) return '<button type="button" class="ds-ok q" data-dscheck title="Ask the source whether the keys are unique.">Verify keys</button>';
    return at > 0 ? '<button type="button" class="ds-ok" data-dscheck title="Every looked-up key is unique at the source, verified ' + esc(when(at)) + '. Click to verify again.">✓ Keys valid</button>' : '';
  }
  function sources(d: any) {
    var conns: Dict = {}; d.queries.forEach(function (q: any) { if (q.connection) conns[q.connection] = q.connectionType; });
    var cs = Object.keys(conns), nt = d.tables.length;
    var h = '<div class="ds-sec"><div class="ds-h"><h3>Datasets <small>the data in the report' + (cs.length ? ', from ' + cs.map(function (c) { return no2(c) + (conns[c] ? ' (' + esc(conns[c]) + ')' : ''); }).join(', ') : '') + '</small></h3></div>';
    if (d.period) h += '<p class="note" style="margin:-4px 0 10px">' + esc(d.period) + '</p>';
    h += '<div class="ds-rows">' + d.queries.map(function (q: any) {
      var right = [q.rows == null ? '' : nn(q.rows, 'row'), q.seconds == null ? '' : q.seconds + ' s'].filter(Boolean).join(' · ');
      var src = q.kind === 'sql' ? (q.note ? 'The tables of this query could not be identified: ' + esc(q.note) : 'Reads ' + (q.tables.length ? q.tables.map(function (k: any) { return '<span translate="no">' + esc(short(d, k)) + '</span>'; }).join(', ') : 'no table'))
        : q.kind === 'script' ? 'Script (.mjs). The tables it uses cannot be identified.' : q.kind === 'sheet' ? 'Sheet range' : 'Web address';
      return '<details id="dsq-' + esc(q.label) + '"><summary>' + name(q.label) + (q.grain ? '<span class="x">each row = <span translate="no">' + esc(q.grain.map(function (g: any) { return d.model.labels[g] || g; }).join(' × ')) + '</span></span>' : '') + '<span class="r">' + right + '</span></summary><div class="ds-in"><p class="note">' + src
        + (q.mode === 'direct' ? ' · read again when the report is opened' : '') + (q.mb >= 1 ? ' · ' + q.mb + ' MB' : '') + '</p>' + (q.keeps.length ? '<p>Includes only rows where ' + q.keeps.map(code).join(' and ') + '</p>' : '')
        + (q.rows || q.datasets.length ? '<p style="margin:0"><button type="button" class="btn sm" data-dsrows="' + esc(q.label) + '">Show the first 20 rows</button></p><div data-rowsof="' + esc(q.label) + '"></div>' : '')
        + (q.text ? '<details class="ds-tec" id="dsx-' + esc(q.label) + '" style="margin-top:12px"><summary>' + (q.kind === 'sql' ? 'SQL' : 'Definition') + '</summary><pre translate="no" tabindex="0">' + (q.kind === 'sql' ? paint(q.text) : esc(q.text)) + '</pre></details>' : '') + '</div></details>';
    }).join('') + '</div></div>';
    if (!nt) return h;
    h += '<div class="ds-sec"><div class="ds-h"><h3>' + (d.joins.length ? 'Tables and relationships' : 'Tables') + ' <small>' + nt + '</small> ' + (d.joins.length ? keys(d) : '') + '</h3>' + (d.model.visuals.length ? '<button type="button" class="btn sm" data-dsmap>Open full map</button>' : '') + '</div>';
    if (d.joins.length) h += picture(d);
    var inJ: Dict = {}; d.joins.forEach(function (j: any) { inJ[j.one] = inJ[j.many] = 1; });
    var alone = d.tables.filter(function (t: any) { return !inJ[t.key]; });
    if (alone.length) h += (d.joins.length ? '<p class="note" style="margin:0 0 8px">Not joined to the others:</p>' : '') + '<div class="ds-alone">' + alone.map(function (t: any) { return card(d, t.key, {}); }).join('') + '</div>'
      + (d.joins.length ? '' : '<p class="note" style="margin:0 0 10px">' + (nt === 1 ? 'One table. This report has no relationships.' : 'These tables are not joined: each is read by its own query.') + '</p>');
    return h + '<div id="dsInfo" aria-live="polite"></div>' + notes(d) + '</div>';
  }
  function no2(v: string) { return '<span translate="no">' + esc(v) + '</span>'; }
  /** The lines, after the cards are laid out: from the key of the looked-up table to the key of the table that has it many times.
   *  A bar is «one», a crow's foot is «many». */
  function wires(el: any) {
    var st = $('.ds-rel', el); if (!st || !st.offsetWidth) return;
    var o = st.getBoundingClientRect(), J = JSON.parse(el.dataset.dsj || '[]'), T: Dict = {}, out = '';
    $$('.ds-tb', st).forEach(function (c: any) { T[c.dataset.dst] = c; });
    var key = function (c: any, k: any) { var r = c.getBoundingClientRect(), x = $$('.c.k', c).filter(function (y: any) { return y.dataset.c === k; })[0] || c, q = x.getBoundingClientRect(); return { l: r.left - o.left, r: r.right - o.left, y: (q.top + q.bottom) / 2 - o.top }; };
    J.forEach(function (j: any) {
      var a = T[j.a], b = T[j.b]; if (!a || !b || a === b) return;
      var A = key(a, j.ka), B = key(b, j.kb), x1 = A.r, x2 = B.l, m = (x1 + x2) / 2, bad = j.s === 'dup' ? ' bad' : '', q = j.s === 'ok' || j.s === 'dup' ? '' : ' q';
      out += '<g data-a="' + esc(j.a) + '" data-b="' + esc(j.b) + '"><path class="' + (q + bad) + '" d="M' + x1 + ' ' + A.y + 'C' + m + ' ' + A.y + ' ' + m + ' ' + B.y + ' ' + (x2 - 13) + ' ' + B.y + '"/>'
        + (bad ? '<path class="bad" d="M' + (x1 + 13) + ' ' + A.y + 'L' + x1 + ' ' + (A.y - 7) + 'M' + (x1 + 13) + ' ' + A.y + 'L' + x1 + ' ' + (A.y + 7) + '"/>' : '<path d="M' + (x1 + 8) + ' ' + (A.y - 7) + 'v14"/>')
        + '<path class="' + bad + '" d="M' + (x2 - 13) + ' ' + B.y + 'L' + x2 + ' ' + (B.y - 7) + 'M' + (x2 - 13) + ' ' + B.y + 'H' + x2 + 'M' + (x2 - 13) + ' ' + B.y + 'L' + x2 + ' ' + (B.y + 7) + '"/>'
        + '<text class="' + bad + '" text-anchor="middle" x="' + m + '" y="' + ((A.y + B.y) / 2 + 4) + '" translate="no">' + esc(x2 - x1 < 190 ? j.t.split(' · ').pop() : j.t) + '</text>' + (j.w ? '<text class="w" text-anchor="middle" x="' + m + '" y="' + ((A.y + B.y) / 2 + 22) + '">! joined in two ways</text>' : '') + '</g>';
    });
    $('svg', st).innerHTML = out;
  }
  /** The relationships of the table under the pointer stand out. */
  function glow(el: any, k: any) {
    var st = $('.ds-rel', el); if (!st || st.dataset.k === k) return; st.dataset.k = k;
    var near: Dict = {}; near[k] = 1; st.classList.toggle('on', !!k);
    $$('g', st).forEach(function (g: any) { var on = !!k && (g.getAttribute('data-a') === k || g.getAttribute('data-b') === k); g.setAttribute('class', on ? 'hi' : ''); if (on) near[g.getAttribute('data-a')] = near[g.getAttribute('data-b')] = 1; });
    $$('.ds-tb', st).forEach(function (c: any) { c.classList.toggle('hi', !!k && !!near[c.dataset.dst]); });
  }
  function charts(d: any, qsOf: any) {
    var cs = d.model.visuals.filter(function (v: any) { return v.queries.some(function (q: any) { return qsOf.indexOf(q) >= 0; }); }).map(function (v: any) { return v.title; });
    return cs.length ? ' A change may affect ' + (cs.length === 1 ? 'one chart: ' : cs.length + ' charts: ') + esc(cs.join(', ')) + '.' : '';
  }

  // ── the full map: table → query → number → chart ──
  function map(el: any, d: any, sel: any) {
    var P: any[] = [], M = d.model, nm: Dict = {}, byQ: Dict = {};
    M.metrics.forEach(function (m: any) { nm['m:' + m.id] = m.name; });
    d.queries.forEach(function (q: any) { byQ[q.label] = q; });
    M.visuals.forEach(function (v: any, i: any) { nm['c:' + i] = v.title; v.queries.forEach(function (q: any) { v.metrics.forEach(function (m: any) { ((byQ[q] && byQ[q].tables) || []).forEach(function (t: any) { P.push(['t:' + t, 'q:' + q, 'm:' + m, 'c:' + i]); }); }); }); });
    var on: Dict = {}; P.forEach(function (p) { if (!sel || p.indexOf(sel) >= 0) p.forEach(function (x: any) { on[x] = 1; }); });
    var col = function (t: string, ids: any, lab: any) { return '<div><h4>' + t + '</h4>' + ids.map(function (id: any) { return '<button type="button" class="ds-nd' + (on[id] ? '' : ' lo') + '" data-dsm="' + esc(id) + '" aria-pressed="' + (sel === id) + '" translate="no">' + esc(lab(id)) + '</button>'; }).join('') + '</div>'; };
    var dl = document.getElementById('dsMap') || document.body.appendChild(document.createElement('dialog')); dl.id = 'dsMap'; dl.className = 'ds-map'; dl.setAttribute('aria-label', 'Data map');
    var n = Object.keys(on).filter(function (x) { return x.charAt(0) === 'c'; }).length, nameOf = function (id: any) { return id.charAt(0) === 't' ? short(d, id.slice(2)) : nm[id] || id.slice(2); };
    dl.innerHTML = '<div class="ds-h"><div><h3>Data map</h3><span class="note">' + (sel ? '<b translate="no">' + esc(nameOf(sel)) + '</b> is linked to ' + nn(n, 'chart') + '. <button type="button" class="ds-lnk" data-dsm="' + esc(sel) + '">Show all</button>' : 'Select an item to view its upstream and downstream dependencies.') + '</span></div><button type="button" class="btn sm" data-dsclose>Close</button></div>'
      + '<div class="ds-scroll"><div class="ds-cols"><svg aria-hidden="true"></svg>' + col('Table', d.tables.map(function (t: any) { return 't:' + t.key; }), nameOf) + col('Query', d.queries.map(function (q: any) { return 'q:' + q.label; }), nameOf) + col('Metric', M.metrics.map(function (m: any) { return 'm:' + m.id; }), nameOf) + col('Chart', M.visuals.map(function (v: any, i: any) { return 'c:' + i; }), nameOf) + '</div></div>';
    dl.onclick = function (e) {
      if (e.target === dl || e.target!.closest('[data-dsclose]')) { dl.close(); return; }
      var b = e.target!.closest('[data-dsm]'); if (!b) return;
      var id = b.dataset.dsm; map(el, d, sel === id ? '' : id); var f = $$('[data-dsm]', dl).filter(function (x: any) { return x.dataset.dsm === id && x.className.indexOf('ds-nd') >= 0; })[0]; if (f) f.focus();
    };
    if (!dl.open) dl.showModal();
    var v = $('.ds-cols', dl), o = v.getBoundingClientRect(), E: Dict = {}, out = '', at: Dict = {};
    $$('.ds-nd', v).forEach(function (x: any) { at[x.dataset.dsm] = x.getBoundingClientRect(); });
    P.forEach(function (p) { for (var i = 0; i < 3; i++) { var k = p[i] + '\n' + p[i + 1]; E[k] = E[k] || p.indexOf(sel) >= 0; } });
    Object.keys(E).sort(function (a, b) { return E[a] - E[b]; }).forEach(function (k) { var e = k.split('\n'), a = at[e[0]], b = at[e[1]]; if (!a || !b) return; var x1 = a.right - o.left, y1 = (a.top + a.bottom) / 2 - o.top, x2 = b.left - o.left, y2 = (b.top + b.bottom) / 2 - o.top, m = (x1 + x2) / 2; out += '<path class="' + (sel ? (E[k] ? 'hi' : 'lo') : '') + '" d="M' + x1 + ' ' + y1 + 'C' + m + ' ' + y1 + ' ' + m + ' ' + y2 + ' ' + x2 + ' ' + y2 + '"/>'; });
    $('svg', v).innerHTML = out;
  }

  /** A request the person pastes into any AI; the answer goes back through «Build with AI» or the AI's own connection. */
  function ask(b: any, o: any, body: any) {
    var old = b.textContent; b.disabled = true;
    var say = function (t: string) { if (window.DIXI_TOAST) window.DIXI_TOAST(t); else b.textContent = t; };
    get('_ai/brief', Object.assign({ report: String(o.id).replace(/-preview$/, '') }, body)).then(function (x: any) { return copy(x.brief); })
      .then(function () { b.disabled = false; b.textContent = 'Copied'; setTimeout(function () { b.textContent = old; }, 2500); say('Copied. Paste the request into your AI assistant, then paste the response in "Build with AI".'); })
      .catch(function (e: any) { b.disabled = false; b.textContent = old; b.insertAdjacentHTML('afterend', ' <span style="color:var(--err)">' + esc(e.message) + '</span>'); });
  }
  /** The first rows of a dataset, as they are in the report. */
  function rows(b: any, el: any, o: any, label: any) {
    var box = $$('[data-rowsof]', el).filter(function (x: any) { return x.dataset.rowsof === label; })[0];
    if (box.innerHTML) { box.innerHTML = ''; b.textContent = 'Show the first 20 rows'; return; }
    b.disabled = true;
    get('_reportsources/rows?id=' + encodeURIComponent(o.id) + '&period=' + encodeURIComponent(o.period || '') + '&dataset=' + encodeURIComponent(label)).then(function (j: any) {
      b.disabled = false; b.textContent = 'Hide the rows';
      box.innerHTML = j.sets.map(function (x: any) {
        var isN = x.columns.map(function (c: any, i: any) { return x.rows.length > 0 && x.rows.every(function (r: any) { return r[i] === null || typeof r[i] === 'number'; }); });
        return (j.sets.length > 1 ? '<p style="margin:10px 0 0">' + name(x.name) + '</p>' : '') + '<div class="ds-smp"><table translate="no"><thead><tr>' + x.columns.map(function (c: any, i: any) { return '<th' + (isN[i] ? ' class="n"' : '') + '>' + esc(c) + '</th>'; }).join('') + '</tr></thead><tbody>'
          + x.rows.map(function (r: any) { return '<tr>' + r.map(function (v: any, i: any) { return '<td' + (isN[i] ? ' class="n"' : '') + '>' + (v === null || v === undefined ? '<span class="note">empty</span>' : esc(typeof v === 'object' ? JSON.stringify(v) : typeof v === 'number' ? Number(v.toPrecision(13)) : v)) + '</td>'; }).join('') + '</tr>'; }).join('') + '</tbody></table></div><p class="note" style="margin:6px 0 0">' + (x.rows.length < x.total ? 'First ' + x.rows.length + ' of ' + num(x.total) + ' rows.' : nn(x.total, 'row') + '.') + '</p>';
      }).join('') || '<p class="note">No rows in this period.</p>';
    }).catch(function (e: any) { b.disabled = false; box.innerHTML = '<p class="sc-err" style="color:var(--err);margin:8px 0 0">' + esc(e.message) + '</p>'; });
  }
  function copy(t: any) {
    if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(t).catch(function () { return old(t); });
    return Promise.resolve(old(t));
    function old(x: any) { var a = document.createElement('textarea'); a.value = x; a.style.position = 'fixed'; a.style.opacity = '0'; document.body.appendChild(a); a.select(); document.execCommand('copy'); a.remove(); }
  }

  function click(e: any, el: any, o: any, d: any) {
    var b = e.target.closest('button'); if (!b || b.disabled) return; var t = b.dataset;
    if (t.dsdesc !== undefined) return ask(b, o, { kind: 'describe' });
    if (t.dsfix !== undefined) { var i = d.checks.issues[t.dsfix]; return ask(b, o, { want: i.title + '. ' + i.detail + ' Find the cause in the SQL and fix it there.' }); }
    if (t.dsacc !== undefined) { var f = $('.ds-acc', b.closest('.ds-iss')); f.hidden = !f.hidden; b.setAttribute('aria-expanded', String(!f.hidden)); if (!f.hidden) $('input', f).focus(); return; }
    if (t.dsshow !== undefined) { go(el, o, 'src'); var list = d.checks.issues[t.dsshow].queries; $$('.hit', el).forEach(function (y: any) { y.classList.remove('hit'); }); list.forEach(function (q: any, k: any) { var x = document.getElementById('dsq-' + q); if (!x) return; x.open = true; var sq = document.getElementById('dsx-' + q); if (sq) sq.open = true; x.classList.add('hit'); if (!k) { x.scrollIntoView({ block: 'start' }); $('summary', x).focus({ preventScroll: true }); } }); return; }
    if (t.dscp !== undefined) { copy(t.dscp).then(function () { b.textContent = 'Copied'; setTimeout(function () { b.textContent = 'Copy'; }, 1500); }); return; }
    if (t.dsrows !== undefined) return rows(b, el, o, t.dsrows);
    if (t.dsmap !== undefined) return map(el, d, '');
    if (t.dstable !== undefined) { if (window.DIXI_CATALOG) window.DIXI_CATALOG.openTable(t.dstable); return; }
    if (t.dstab) return go(el, o, t.dstab);
    if (t.dsq !== undefined) {
      var x = document.getElementById('dsq-' + t.dsq); if (!x) return;
      go(el, o, 'src');
      $$('.hit', el).forEach(function (y: any) { y.classList.remove('hit'); });
      x.open = true; var sq = document.getElementById('dsx-' + t.dsq); if (sq) sq.open = true; x.classList.add('hit'); x.scrollIntoView({ block: 'nearest' }); $('summary', x).focus({ preventScroll: true }); return;
    }
    if (t.dst !== undefined) {
      var was = b.getAttribute('aria-pressed') === 'true', rankB = d.tables.filter(function (y: any) { return y.key === t.dst; })[0];
      $$('[data-dst]', el).forEach(function (y: any) { y.setAttribute('aria-pressed', String(!was && y.dataset.dst === t.dst)); });
      $('#dsInfo', el).innerHTML = was ? '' : '<div class="ds-b">' + name(rankB.name) + ' is read by ' + qs(rankB.queries) + '.' + (rankB.cols.length ? ' Columns used: ' + rankB.cols.map(code).join(' ') + '.' : '') + charts(d, rankB.queries) + (rankB.also ? ' <button type="button" class="ds-lnk" data-dstable="' + esc(rankB.name) + '">Also used by ' + nn(rankB.also, 'other report') + '</button>' : '') + '</div>'; return;
    }
    if (t.dscheck !== undefined) {
      b.disabled = true; b.textContent = 'Verifying…';
      get('_reportsources/check', { id: o.id, period: o.period }).then(function (x: any) { redraw(el, o, x); var f = $('[data-dscheck]', el) || $('#ds-tab-src', el); f.focus(); })
        .catch(function (err: any) { b.disabled = false; b.textContent = 'Try again'; b.insertAdjacentHTML('afterend', ' <span style="color:var(--err)">' + esc(err.message) + '</span>'); });
    }
  }
  window.DIXI_DATA = { render: render, leave: leave, want: function (id: any, metric: any) { want = { id: id, metric: metric }; } };
})();
