// page-model.client.ts — baked into a report whose package describes its numbers (reportmodel.js «forPage»), after the formula
// engine. Runs in the report's sandbox, also offline and in a file sent by e-mail: no network, no Dixi needed.
//
//   <span data-dixi-info="avg_basket"></span>   an ⓘ that opens the meaning, the formula and what is counted
//   <div data-dixi="about"></div>               «About these numbers»: every definition, at the end of the page
//   Dixi.metric('avg_basket', rows)             the number, calculated with the declared formula on the rows given
//   Dixi.define('avg_basket')                   { name, formula, desc, … } for a page that draws its own ⓘ
//   …/r/<report>#dixi-chart=<chart id>          the Data tab opens the page at that chart ([data-id] or id, as in «visuals»)
(function () {
  'use strict';
  var D = JSON.parse(document.getElementById('dixi-model')!.textContent), C = window.DixiMetric.compile(D.metrics, D.columns), by: Dict = {};
  D.metrics.forEach(function (m: any) { by[m.id] = m; });
  var X = window.Dixi = window.Dixi || {};
  X.metric = function (id: any, rows: any) { return C.value(id, rows); };
  X.define = function (id: any) { return by[id] || null; };
  window.DIXI_MODEL = D;

  function esc(v: any) { return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c as '&']; }); }
  // Somebody who can edit the report arrives from Dixi with #dixi-edit. Kept in history.state, so a reload keeps it and a copied address does not.
  var edit = false;
  try {
    if (/(^|[#&])dixi-edit\b/.test(location.hash)) { history.replaceState({ dixiEdit: 1 }, '', location.pathname + location.search); edit = true; }
    else edit = !!(history.state && history.state.dixiEdit);
  } catch (e) { /* a file opened from disk */ }
  var mine = (/\/r\/([a-z0-9-]+)$/.exec(location.pathname) || [])[1];

  var css = document.createElement('style');
  css.textContent = '.dixi-i{all:unset;cursor:pointer;display:inline-block;min-width:20px;padding:0 3px;text-align:center;font:400 14px/1.4 system-ui,sans-serif;color:inherit;opacity:.7;border-radius:6px}.dixi-i:hover,.dixi-i[aria-expanded=true]{opacity:1}.dixi-i:focus-visible{outline:2px solid currentColor;opacity:1}'
    + '.dixi-pop{position:absolute;z-index:2147483000;box-sizing:border-box;width:340px;max-width:calc(100vw - 24px);max-height:70vh;overflow:auto;background:#fff;color:#1b2030;border:1px solid #d5dae6;border-radius:12px;box-shadow:0 12px 36px rgba(15,23,42,.22);padding:14px 16px;font:400 14px/1.5 system-ui,sans-serif;text-align:left;white-space:normal;letter-spacing:0;text-transform:none}'
    + '.dixi-pop.dk{background:#1b2030;color:#e8eaf1;border-color:#3a4256}.dixi-pop h4{margin:0 0 8px;font:700 15px/1.3 system-ui,sans-serif;color:inherit}'
    + '.dixi-dl{margin:0}.dixi-dl dt{font-size:12px;opacity:.72;margin:8px 0 0}.dixi-dl dd{margin:0}.dixi-dl code{font:12.5px/1.5 ui-monospace,Consolas,monospace;overflow-wrap:anywhere}.dixi-pop a{display:inline-block;margin-top:12px;color:#4C3FE0;font-weight:600}.dixi-pop.dk a{color:#a49cff}'
    + '.dixi-about details{border-top:1px solid rgba(127,135,155,.35);padding:8px 0}.dixi-about summary{cursor:pointer;font-weight:600}.dixi-about summary span{font-weight:400;opacity:.75}@media print{.dixi-i,.dixi-pop{display:none}}';
  document.head.appendChild(css);

  function row(a: string, b: any) { return b ? '<dt>' + a + '</dt><dd>' + b + '</dd>' : ''; }
  /** A formula with the labels people read on the page instead of column names. */
  function words(f: any) { return esc(f).replace(/\[([^\]]+)\]/g, function (all, n) { var c = D.columns[n]; return '[' + esc((c && c.label) || (by[n] && by[n].name) || n) + ']'; }); }
  function facts(m: any) {
    return '<dl class="dixi-dl">' + row('Meaning', esc(m.desc)) + row('Formula', '<code>' + words(m.formula) + '</code>') + row('Scope', D.scope.map(esc).join('<br>'))
      + row('Not additive across', m.notAcross && esc(m.notAcross.join(', '))) + row('Compared with', esc(m.compare)) + row('Favorable when', m.good && (m.good === 'up' ? 'Higher' : 'Lower')) + row('Shown in', esc(m.shownIn.join(', '))) + '</dl>';
  }
  var pop: any = null, from: any = null;
  function close(back?: boolean) { if (!pop) return; pop.parentNode.removeChild(pop); pop = null; if (from) { from.setAttribute('aria-expanded', 'false'); if (back) from.focus(); } from = null; }
  function dark() { var m = /\d+/g, c = (getComputedStyle(document.body).backgroundColor.match(m) || [255, 255, 255, 0]).map(Number); return c[3] !== 0 && (c[0] * 3 + c[1] * 6 + c[2]) / 10 < 110; }
  function open(b: any, m: any) {
    var was = from === b; close(); if (was) return;
    from = b; b.setAttribute('aria-expanded', 'true');
    pop = document.createElement('div'); pop.className = 'dixi-pop' + (dark() ? ' dk' : ''); pop.setAttribute('role', 'dialog'); pop.setAttribute('aria-label', m.name); pop.tabIndex = -1;
    pop.innerHTML = '<h4>' + esc(m.name) + '</h4>' + facts(m) + (edit && mine ? '<a target="_blank" rel="noopener" href="../#data=' + mine + ':' + esc(m.id) + '">View data source</a>' : '');
    document.body.appendChild(pop);
    var r = b.getBoundingClientRect(), o = document.body.getBoundingClientRect(), fixed = getComputedStyle(document.body).position !== 'static';
    var w = pop.offsetWidth, h = pop.offsetHeight, W = document.documentElement.clientWidth, H = window.innerHeight;
    var x = Math.max(12, Math.min(r.left, W - w - 12)), y = r.bottom + 6 + h > H && r.top - h - 6 > 0 ? r.top - h - 6 : r.bottom + 6;
    pop.style.left = (x - (fixed ? o.left : -window.scrollX)) + 'px'; pop.style.top = (y - (fixed ? o.top : -window.scrollY)) + 'px';
    pop.focus({ preventScroll: true });
  }
  document.addEventListener('click', function (e) {
    var t = e.target!.closest ? e.target : e.target!.parentElement, b = t && t.closest('[data-dixi-info] .dixi-i,button[data-dixi-info]');
    if (b) { var m = by[(b.closest('[data-dixi-info]')).getAttribute('data-dixi-info')]; e.preventDefault(); e.stopPropagation(); if (m) open(b, m); return; }
    if (pop && !(t && t.closest('.dixi-pop'))) close();
  }, true);
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') close(true); });
  // Arriving from the Data tab at one chart. The page draws its charts after the data is unpacked, and cards above may still grow:
  // look for it for a few seconds, then leave the reader alone.
  var goal = (/(?:^|[#&])dixi-chart=([^&]+)/.exec(location.hash) || [])[1];
  if (goal) {
    try { goal = decodeURIComponent(goal); } catch (e) { /* as it is */ }
    var tries = 0, seen = 0, t0 = setInterval(function () {
      var el = document.getElementById(goal) || [].filter.call(document.querySelectorAll('[data-id]'), function (x: any) { return x.getAttribute('data-id') === goal; })[0];
      if (el && el.offsetHeight) { el.scrollIntoView({ block: 'center' }); if (!seen) { el.style.outline = '3px solid #4C3FE0'; el.style.outlineOffset = '3px'; setTimeout(function () { el.style.outline = el.style.outlineOffset = ''; }, 3500); } seen++; }
      if (seen > 3 || ++tries > 40) clearInterval(t0);
    }, 250);
    ['wheel', 'touchstart', 'keydown'].forEach(function (ev) { addEventListener(ev, function () { clearInterval(t0); }, { once: true, passive: true }); });
  }
  function fill() {
    [].forEach.call(document.querySelectorAll('[data-dixi-info]'), function (el: any) {
      var m = by[el.getAttribute('data-dixi-info')]; if (!m) return;
      if (el.tagName === 'BUTTON') { if (!el.hasAttribute('aria-expanded')) { el.setAttribute('aria-expanded', 'false'); if (!el.textContent.trim()) el.textContent = 'ⓘ'; } return; }
      if (!el.querySelector('.dixi-i')) el.innerHTML = '<button type="button" class="dixi-i" aria-expanded="false" aria-haspopup="dialog" aria-label="' + esc('About ' + m.name) + '">ⓘ</button>';
    });
    [].forEach.call(document.querySelectorAll('[data-dixi="about"]'), function (el: any) {
      if (el.querySelector('.dixi-about')) return;
      el.innerHTML = '<section class="dixi-about"><h3>Metric definitions</h3>' + D.metrics.map(function (m: any) { return '<details><summary>' + esc(m.name) + (m.desc ? ' <span>' + esc(m.desc) + '</span>' : '') + '</summary>' + facts(m) + '</details>'; }).join('') + '</section>';
    });
  }
  new MutationObserver(fill).observe(document.documentElement, { childList: true, subtree: true });
  document.addEventListener('DOMContentLoaded', fill);
})();
