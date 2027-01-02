// live.ts — «direct» queries: refresh a report from its data source when someone opens it (the DirectQuery / Live design notes).
//
// A query declared `"mode": "direct"` in spec.json runs again when the report is opened and today's copy is older than its
// `ttl` (seconds, default 30). Everything after the queries is the ordinary build path: the fresh JSON is embedded into the
// builder by inject-lean.mjs and saved as TODAY's period with cockpit.savePeriod(). So ETag / gzip, row-level security,
// share links, MCP and the data model all see the new numbers without knowing this module exists.
//
//   • Single-flight: 100 people pressing F5 at once cost ONE query run; they all wait for the same refresh.
//   • A viewer waits at most WAIT_MS for the refresh; past that they get the copy on disk and the refresh keeps going.
//   • A failing source is retried at most once per max(ttl, FAIL_COOLDOWN_MS): meanwhile people get the last good copy.
//   • The live frame (framePage) polls /_live/<id> while the tab is visible; its Refresh button (force) skips the ttl, but
//     not more often than FORCE_MIN_MS. Unchanged numbers do not produce a new file, so the frame only reloads on real changes.
//   • Nobody at the screen: the frame asks once a minute after 15 minutes, and stops after an hour until somebody is back
//     («Keep updating without activity» for a screen on a wall). Its own reloads are not counted as views (server.js).
//   • Import queries of a mixed package are NOT re-run: their JSON from the last full build is kept in WORK/<id>/live/json.
//   • Only today's period is refreshed. An older period (?period=…) is a snapshot; so is a period an admin pinned as official.

import type { Dict, Fn } from '../types/core.js';
import fs = require('node:fs');
import path = require('node:path');
import zlib = require('node:zlib');
import crypto = require('node:crypto');
import { spawn } from 'node:child_process';
import P = require('./period.js');
import queryspec = require('./queryspec.js');
import children = require('../lib/children.js');
import TZ = require('../lib/tz.js');
import rowsbridge = require('../lib/rowsbridge.js');

const TTL_DEFAULT = 30;
const TTL_MIN = 10;
const TTL_MAX = 3600;
const FORCE_MIN_MS = 10000;
const WAIT_MS = Number(process.env.LIVE_WAIT_MS || 15000);
const QUERY_TIMEOUT_MS = Number(process.env.LIVE_QUERY_TIMEOUT_SEC || 120) * 1000;
const INJECT_TIMEOUT_MS = 120000;
const FAIL_COOLDOWN_MS = 60000;
const MAX_PARALLEL = Number(process.env.LIVE_MAX_PARALLEL || 2);

let ctx: any = null;
const st = new Map();          // report id → { at, ms, count, error, errAt, running }
const S = (id: string) => { if (!st.has(id)) st.set(id, { at: 0, ms: 0, count: 0, error: '', errAt: 0, running: null }); return st.get(id); };

function init(c: any) { ctx = c; }

// ── spec ──────────────────────────────────────────────────────────────────────
const isDirect = (q: Dict) => !!q && q.mode === 'direct';
/** Validation for checkPackage(): returns an error string or null. */
function checkQuery(q: Dict) {
  if (q.mode === undefined || q.mode === 'import') return null;
  if (q.mode !== 'direct') return `spec.json: query ${q.label} has mode "${String(q.mode).slice(0, 20)}". Use "import" (default) or "direct".`;
  if (!q.connection) return `spec.json: query ${q.label} is "direct" and must declare "connection".`;
  if (typeof q.file === 'string' && !q.file.endsWith('.sql')) return `spec.json: query ${q.label} is "direct": use a .sql file, "range" or "path", not package code (.mjs).`;
  if (q.ttl !== undefined && !(Number.isInteger(q.ttl) && q.ttl >= TTL_MIN && q.ttl <= TTL_MAX)) {
    return `spec.json: query ${q.label}: "ttl" must be a whole number of seconds from ${TTL_MIN} to ${TTL_MAX}.`;
  }
  return null;
}
const ttlOf = (spec: Dict) => Math.min(...(spec.queries || []).filter(isDirect).map((q: Dict) => q.ttl || TTL_DEFAULT));
const hasDirect = (spec: Dict) => !!(spec && Array.isArray(spec.queries) && spec.queries.some(isDirect));

function pkgDirOf(r: any) {
  return ctx.cockpit.packageOf(r);
}
/** { r, pkg, spec, ttl } for a report whose ACTIVE package has direct queries, else null. */
function configOf(id: string) {
  const r = ctx.REPORTS.find((x: Dict) => x.id === id);
  if (!r || r.external || !r.dir) return null;
  try {
    const pkg = pkgDirOf(r);
    const spec = P.mark(JSON.parse(fs.readFileSync(path.join(pkg, 'spec.json'), 'utf8').replace(/^\uFEFF/, '')), (f: string) => fs.readFileSync(path.join(pkg, f), 'utf8'));
    return hasDirect(spec) ? { r, pkg, spec, ttl: ttlOf(spec) } : null;
  } catch { return null; }
}

/** Today on the report's own clock. */
function todayFn(id: string) { const c = configOf(id); return c ? P.keyNow(c.spec) : ctx.vnDate(); }

// ── kept import data ──────────────────────────────────────────────────────────
const liveDir = (id: string) => path.join(ctx.WORK, id, 'live');
const keptDir = (id: string) => path.join(liveDir(id), 'json');
const hasKept = (id: string) => fs.existsSync(path.join(liveDir(id), 'meta.json'));
/** After a full build (savePeriod done): keep the JSON of the IMPORT queries, so a live refresh re-runs only the
 *  direct ones. A package without direct queries leaves nothing behind. */
function keep(id: string, spec: Dict, jsonDir: any) {
  if (!hasDirect(spec)) { fs.rmSync(liveDir(id), { recursive: true, force: true }); st.delete(id); return; }
  const direct = new Set<any>(spec.queries.filter(isDirect).map((q: Dict) => `${q.label}.json`));
  const tmp = `${liveDir(id)}.tmp-${crypto.randomBytes(4).toString('hex')}`;
  fs.mkdirSync(path.join(tmp, 'json'), { recursive: true });
  try {
    for (const f of fs.readdirSync(jsonDir).filter((x) => x.toLowerCase().endsWith('.json') && !direct.has(x))) {
      fs.writeFileSync(path.join(tmp, 'json', `${f}.gz`), zlib.gzipSync(fs.readFileSync(path.join(jsonDir, f)), { level: 6 }));
    }
    fs.writeFileSync(path.join(tmp, 'meta.json'), JSON.stringify({ at: Date.now(), direct: [...direct] }));
    fs.rmSync(liveDir(id), { recursive: true, force: true });
    fs.renameSync(tmp, liveDir(id));
  } catch (e) { fs.rmSync(tmp, { recursive: true, force: true }); throw e; }
  // The full build has just run the direct queries too: its copy counts as fresh, with these numbers.
  const s = S(id);
  Object.assign(s, { at: Date.now(), error: '', errAt: 0, hash: hashDirect(spec, jsonDir) });
}
/** Activate: the preview's kept data travels to the report. */
function carry(fromId: string, toId: string) {
  const src = liveDir(fromId);
  fs.rmSync(liveDir(toId), { recursive: true, force: true });
  if (!fs.existsSync(src)) return;
  fs.mkdirSync(path.dirname(liveDir(toId)), { recursive: true });
  fs.cpSync(src, liveDir(toId), { recursive: true });
}

// ── the live frame ────────────────────────────────────────────────────────────
// A live report opens in a small Dixi page (framePage): a pinned header with the status, Refresh, Pause and the update
// interval, and the report itself in an iframe below. Why a frame: the report runs sandboxed (opaque origin), so code in
// it cannot call Dixi with the viewer's sign-in. The frame is Dixi's own page on Dixi's origin: it asks /_live/<id> when
// the tab is visible, and only when the data really changed it reloads the iframe. The agent below, baked into every
// live report.html, hands the iframe's scroll / filter / sort state across the reload and marks rows that changed.

/** Runs inside the report (sandboxed iframe). Talks to the frame with postMessage only. Does nothing outside a frame. */
function dixiLiveAgent(VER: any) {
  if (window.parent === window) return;
  document.documentElement.classList.add('dixi-framed');
  var css = document.createElement('style');
  css.textContent = 'tr.dixi-chg>td{background:#fef08a!important}tr.dixi-fade>td{transition:background 1.5s ease}';
  document.head.appendChild(css);
  var each = function (list: any, fn: Fn) { return Array.prototype.map.call(list, fn); };
  var rows = function () { return each(document.querySelectorAll('tbody tr'), function (tr: Dict) { return tr.innerText; }); };
  var fields = function () { return document.querySelectorAll('input:not([type=file]):not([type=hidden]),select,textarea'); };
  var scrollers = function () {
    return Array.prototype.filter.call(document.querySelectorAll('div,main,section,table,tbody'), function (el) {
      if (!(el.scrollHeight > el.clientHeight + 2 || el.scrollWidth > el.clientWidth + 2)) return false;
      var o = getComputedStyle(el); return /auto|scroll/.test(o.overflow + o.overflowY + o.overflowX);
    });
  };
  var save = function () {
    return { x: scrollX, y: scrollY, rows: rows(),
      sc: scrollers().map(function (el) { return [el.scrollTop, el.scrollLeft]; }),
      f: each(fields(), function (el: Dict) { return el.type === 'checkbox' || el.type === 'radio' ? el.checked : el.value; }),
      b: window.DIXI_STATE && window.DIXI_STATE.get ? window.DIXI_STATE.get() : null };
  };
  // The builder draws after its data is unpacked: wait until the row count stops moving (at most 4 s).
  var drawn = function (colsB: Fn) {
    var t0 = Date.now(), last = -1, same = 0;
    (function poll() {
      var n = document.querySelectorAll('tr').length;
      if (n === last && n > 0) same += 50; else { same = 0; last = n; }
      if (same >= 250 || Date.now() - t0 > 4000) colsB(); else setTimeout(poll, 50);
    })();
  };
  var restore = function (s: Dict) {
    if (s.b && window.DIXI_STATE && window.DIXI_STATE.set) window.DIXI_STATE.set(s.b);
    else each(fields(), function (el: Dict, i: string | number) {
      var v = (s.f || [])[i]; if (v === undefined) return;
      if (el.type === 'checkbox' || el.type === 'radio') { if (el.checked !== v) { el.checked = v; el.dispatchEvent(new Event('change', { bubbles: true })); } }
      else if (el.value !== v) { el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); }
    });
    var sc = scrollers();
    (s.sc || []).forEach(function (p: any[], i: number) { if (sc[i]) { sc[i].scrollTop = p[0]; sc[i].scrollLeft = p[1]; } });
    scrollTo(s.x || 0, s.y || 0);
    if (!s.rows || !s.rows.length) return 0;
    var old: Dict = {}; s.rows.forEach(function (t: string | number) { old[t] = 1; });
    var n = 0;
    each(document.querySelectorAll('tbody tr'), function (tr: Dict) { if (!old[tr.innerText]) { n++; if (n <= 300) tr.classList.add('dixi-chg'); } });
    setTimeout(function () { each(document.querySelectorAll('tr.dixi-chg'), function (tr: Dict) { tr.classList.add('dixi-fade'); tr.classList.remove('dixi-chg'); }); }, 2500);
    return n;
  };
  addEventListener('message', function (e: Dict) {
    if (e.source !== window.parent || !e.data || typeof e.data !== 'object') return;
    if (e.data.dixi === 'save') window.parent.postMessage({ dixi: 'state', state: save() }, '*');
    if (e.data.dixi === 'restore') drawn(function () { window.parent.postMessage({ dixi: 'restored', changed: restore(e.data.state || {}) }, '*'); });
  });
  // Somebody is using the report: the frame cannot see this from outside. At most one message per 20 seconds.
  var told = 0;
  ['pointermove', 'pointerdown', 'keydown', 'wheel', 'touchstart'].forEach(function (k) {
    addEventListener(k, function () { if (Date.now() - told > 20000) { told = Date.now(); window.parent.postMessage({ dixi: 'active' }, '*'); } }, { passive: true, capture: true });
  });
  drawn(function () { window.parent.postMessage({ dixi: 'ready', ver: VER }, '*'); });
}
const AGENT_MARK = 'data-dixi-agent="2"';       // a new number: today's copies are built once more with the new agent
/** Put the agent into a built report.html (before the last </body>, or at the end). `ms` = when its numbers were fetched. */
function addAgent(file: any, ms: number) {
  let html = fs.readFileSync(file, 'utf8');
  if (html.includes(AGENT_MARK)) return;
  const tag = `<script ${AGENT_MARK}>(${dixiLiveAgent.toString()})(${Number(ms) || 0});</script>`;
  const i = html.lastIndexOf('</body>');
  html = i >= 0 ? html.slice(0, i) + tag + html.slice(i) : html + tag;
  fs.writeFileSync(file, html);
}
/** Does the file end with the agent? Reads only the tail: the agent sits just before </body>. */
function hasAgent(file: any) {
  try {
    const fd = fs.openSync(file, 'r');
    try {
      const size = fs.fstatSync(fd).size, n = Math.min(size, 65536), buf = Buffer.alloc(n);
      fs.readSync(fd, buf, 0, n, size - n);
      return buf.toString('utf8').includes(AGENT_MARK);
    } finally { fs.closeSync(fd); }
  } catch { return false; }
}

/** Runs in the frame page (Dixi's origin, signed in). */
function dixiLiveFrame(C: Dict) {
  var $ = function (i: string) { return document.getElementById(i); };
  var KEY = 'dixi-live-every:' + C.id;
  var every = C.ttl;
  try { var v = localStorage.getItem(KEY); if (v !== null && (Number(v) === 0 || Number(v) >= C.ttl)) every = Number(v); } catch (e) { /* storage blocked */ }
  var lastEvery = every || C.ttl;
  // Nobody at the screen: after 15 minutes ask once a minute, after an hour stop until somebody comes back. A screen on a
  // wall has nobody at it by design: «Keep updating» in the menu.
  var KEEP = 'dixi-live-keep:' + C.id, keep = false, usedAt = Date.now(), SLOW = C.slowMs || 900000, STOP = C.stopMs || 3600000;
  try { keep = localStorage.getItem(KEEP) === '1'; } catch (e) { /* storage blocked */ }
  var idle = function () { var t = Date.now() - usedAt; return keep || !every ? 0 : t >= STOP ? 2 : t >= SLOW ? 1 : 0; };
  var step = function () { return idle() === 1 ? Math.max(every, C.idleEvery || 60) : every; };
  function used() { var was = idle(); usedAt = Date.now(); if (was && every && !document.hidden) poll(false); if (was) render(); }
  var st = { loading: false, err: '', okAt: 0, checkedAt: 0, dataAt: C.dataAt, frameVer: 0, lastPoll: Date.now() };
  var askState: any = null, pending: any = null, reloading = false, chgTimer: any = 0;
  var fr = $('fr');
  var vn = function (ms: number) { return ms ? new Date(ms + dixiOff(ms)).toISOString().slice(11, 19) : '—'; };
  var ago = function (ms: number) {
    var s = Math.max(0, Math.round((Date.now() - ms) / 1000));
    if (s < 5) return 'just now';
    if (s < 60) return s + 's ago';
    if (s < 3600) return Math.floor(s / 60) + ' min ago';
    return Math.floor(s / 3600) + ' h ago';
  };
  // Write only when the ENGLISH text changes: the i18n layer may have translated what is on screen.
  var put = function (el: Dict, txt: string) { if (el._en !== txt) { el._en = txt; el.textContent = txt; } };
  var attr = function (el: Dict, k: string, txt: string) { var c = '_en_' + k; if (el[c] !== txt) { el[c] = txt; el.setAttribute(k, txt); } };
  var save = function (n: number) { every = n; if (n) lastEvery = n; try { localStorage.setItem(KEY, String(n)); } catch (e) { /* storage blocked */ } };
  function render() {
    var dot = 'ok', lbl = 'Live';
    var stale = every && st.okAt && Date.now() - st.okAt > step() * 2000 + 5000;
    if (st.loading || (!st.okAt && !st.err && every)) { dot = 'load'; lbl = 'Updating…'; }
    else if (st.err) { dot = 'err'; lbl = 'Refresh failed'; }
    else if (!every) { dot = 'off'; lbl = 'Paused'; }
    else if (idle() === 2) { dot = 'off'; lbl = 'Paused. Click to continue'; }
    else if (stale) { dot = 'off'; lbl = 'Outdated'; }
    $('dot').className = 'dot ' + dot; $('st').classList.toggle('wait', idle() === 2);
    put($('lbl'), lbl);
    put($('ago'), st.okAt ? ago(st.okAt) : '');
    $('sep').hidden = !st.okAt;
    attr($('st'), 'title', 'Checked at ' + vn(st.checkedAt) + '\nData changed at ' + vn(st.dataAt) + '\nClick to set the update interval');
    put($('chg-at'), 'Data changed at ' + vn(st.dataAt));
    $('errbox').hidden = !st.err;
    if (st.err) attr($('retry'), 'title', st.err);
    $('ref').disabled = st.loading;
    $('ref').classList.toggle('spin', st.loading);
    $('pause').innerHTML = every ? C.icons.pause : C.icons.play;
    attr($('pause'), 'title', every ? 'Pause live updates' : 'Resume live updates');
    attr($('pause'), 'aria-label', every ? 'Pause live updates' : 'Resume live updates');
  }
  function poll(force: boolean) {
    if (st.loading) return;
    st.loading = true; st.lastPoll = Date.now(); render();
    fetch(C.statusUrl + (force ? '?force=1' : ''), { cache: 'no-store', credentials: 'same-origin' })
      .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
      .then(function (j) {
        st.loading = false;
        st.checkedAt = j.checkedAt || st.checkedAt;
        if (j.error) st.err = j.error; else { st.err = ''; st.okAt = Date.now(); }
        if (j.dataAt && st.frameVer && j.dataAt > st.frameVer) reload(j.dataAt);
        if (j.dataAt) st.dataAt = j.dataAt;
        render();
      })
      .catch(function (e) { st.loading = false; st.err = e.message || 'Network error'; render(); });
  }
  var post = function (w: Dict, m: Dict) { try { w.postMessage(m, '*'); } catch (e) { /* frame gone */ } };
  // Double buffer: the new copy loads in a hidden iframe on top of the old one, gets the viewer's state back, and only
  // then takes its place — the viewer never sees an unfiltered, unsorted or scrolled-to-top table in between.
  var nx: any = null, nxVer = 0, swapTimer: any = 0;
  function swap(changed: number) {
    if (!nx) return;
    clearTimeout(swapTimer);
    nx.removeAttribute('style'); nx.id = 'fr';
    fr.parentNode.removeChild(fr);
    fr = nx; nx = null; st.frameVer = nxVer; reloading = false;
    if (changed) showChg(changed);
  }
  function reload(ver: number) {
    if (reloading) return;
    reloading = true;
    var done = false;
    var go = function (state: any) {
      if (done) return; done = true; askState = null; pending = state;
      nxVer = ver;
      nx = document.createElement('iframe');
      nx.title = fr.title;
      nx.style.cssText = 'position:absolute;left:0;width:100%;visibility:hidden;top:' + fr.offsetTop + 'px;height:' + fr.offsetHeight + 'px';
      nx.src = C.src + '&v=' + encodeURIComponent(String(ver)) + C.hash;    // relative: the app may sit under a path prefix (/admin/)
      fr.parentNode.insertBefore(nx, fr.nextSibling);
      swapTimer = setTimeout(function () { swap(0); }, 15000);      // never leave the viewer stuck on old numbers
    };
    askState = go;
    post(fr.contentWindow, { dixi: 'save' });
    setTimeout(function () { go(null); }, 1200);       // an old file without the agent never answers
  }
  function showChg(n: string | number) {
    put($('chg'), n === 1 ? '1 row changed' : n + ' rows changed');
    $('chg').hidden = false;
    clearTimeout(chgTimer); chgTimer = setTimeout(function () { $('chg').hidden = true; }, 6000);
  }
  addEventListener('message', function (e: Dict) {
    if (!e.data || typeof e.data !== 'object') return;
    var m = e.data;
    if (nx && e.source === nx.contentWindow) {
      if (m.dixi === 'ready') { if (pending) { post(nx.contentWindow, { dixi: 'restore', state: pending }); pending = null; } else swap(0); }
      if (m.dixi === 'restored') swap(m.changed || 0);
      return;
    }
    if (e.source !== fr.contentWindow) return;
    if (m.dixi === 'active') used();
    if (m.dixi === 'state' && askState) askState(m.state);
    if (m.dixi === 'ready' && !st.frameVer) { st.frameVer = m.ver || st.dataAt; poll(false); }
  });
  // A report file made before the agent existed never says «ready»: count its own load as the baseline.
  fr.addEventListener('load', function () { setTimeout(function () { if (!st.frameVer) { st.frameVer = C.dataAt || 1; poll(false); } }, 5000); });
  $('ref').addEventListener('click', function () { poll(true); });
  $('retry').addEventListener('click', function () { poll(true); });
  $('pause').addEventListener('click', function () { save(every ? 0 : lastEvery); if (every) poll(false); render(); });
  $('st').addEventListener('click', function (e: Dict) {
    e.stopPropagation();
    var mn = $('menu');
    if (idle() === 2) { used(); return; }           // «Paused. Click to continue»
    if (!mn.hidden) { mn.hidden = true; return; }
    var opts = [C.ttl, 30, 60, 300].filter(function (n, i, a) { return n >= C.ttl && a.indexOf(n) === i; }).sort(function (a, b) { return a - b; });
    mn.innerHTML = '<b>Update every</b>' + opts.map(function (n) {
      return '<button type="button" role="menuitemradio" data-n="' + n + '" aria-checked="' + (every === n) + '">' + (n < 60 ? n + ' seconds' : (n / 60) + (n === 60 ? ' minute' : ' minutes')) + '</button>';
    }).join('') + '<button type="button" role="menuitemradio" data-n="0" aria-checked="' + (every === 0) + '">Off</button>'
      + '<button type="button" role="menuitemcheckbox" data-keep="1" aria-checked="' + keep + '" title="For a screen on a wall. Otherwise updates slow down after 15 minutes without activity and pause after 1 hour.">Keep updating without activity</button>';
    mn.hidden = false;
  });
  $('menu').addEventListener('click', function (e: Dict) {
    if (e.target.closest('button[data-keep]')) {
      keep = !keep; try { localStorage.setItem(KEEP, keep ? '1' : '0'); } catch (x) { /* storage blocked */ }
      $('menu').hidden = true; render(); return;
    }
    var b = e.target.closest('button[data-n]'); if (!b) return;
    save(Number(b.dataset.n)); $('menu').hidden = true;
    if (every) poll(false);
    render();
  });
  document.addEventListener('click', function () { $('menu').hidden = true; });
  ['pointermove', 'keydown', 'touchstart'].forEach(function (k) { addEventListener(k, used, { passive: true }); });
  // Hidden tab: no calls at all (saves the source's quota). Back on the tab: check at once.
  document.addEventListener('visibilitychange', function () { if (!document.hidden) { usedAt = Date.now(); if (every) poll(false); } render(); });
  setInterval(function () {
    if (every && !document.hidden && !st.loading && st.frameVer && idle() < 2 && Date.now() - st.lastPoll >= step() * 1000) poll(false);
    render();
  }, 1000);
  render();
}

const escH = (s: string | null) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' } as Dict<string>)[c]);
const ICON = {
  refresh: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><path d="M21 3v6h-6"/></svg>',
  pause: '<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6" y="5" width="4" height="14" rx="1"/><rect x="14" y="5" width="4" height="14" rx="1"/></svg>',
  play: '<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M7 5v14l12-7z"/></svg>',
};
/** The frame page for a live report. `search` = the request's query string (kept for the iframe).
 *  The iframe has NO sandbox attribute on purpose: its own response (/r/<id>?frame=1) carries the CSP sandbox header,
 *  same rule and same opaque origin as opening the report directly. (Some browsers also refuse to load an iframe whose
 *  sandbox attribute lacks allow-same-origin — measured in the desktop app's browser.) */
function framePage(id: string, opts: Dict) {
  const cfg = configOf(id);
  const r = cfg ? cfg.r : { id, title: id };
  const today = todayFn(id);
  const p = (ctx.cockpit.listPeriods(id) || []).find((x: Dict) => x.date === today);
  const q = new URLSearchParams(opts.search || '');
  q.delete('v'); q.delete('refresh'); q.set('frame', '1');
  const src = `${encodeURIComponent(id)}?${q.toString()}`;
  const title = String(r.title || id);
  const C = { id, hash: opts && opts.edit ? '#dixi-edit' : '', ttl: cfg ? cfg.ttl : TTL_DEFAULT, src, statusUrl: `../_live/${encodeURIComponent(id)}`, dataAt: p ? p.at : 0,
    icons: { pause: ICON.pause, play: ICON.play } };
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escH(title)}</title><script src="_i18n.js"></script>
<style>html{-webkit-text-size-adjust:100%;text-size-adjust:100%}
:root{--ink:#0f172a;--mut:#64748b;--line:#e2e8f0;--ok:#16a34a;--warn:#d97706;--err:#dc2626;--off:#94a3b8}
*{box-sizing:border-box}html,body{margin:0;height:100%}
body{display:flex;flex-direction:column;font:14px/1.4 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:var(--ink);background:#f8fafc}
.top{position:relative;display:flex;align-items:center;gap:10px;padding:10px 16px;background:#fff;border-bottom:1px solid var(--line);flex:none}
.ttl{flex:1;min-width:0}.ttl h1{margin:0;font-size:17px;line-height:1.3;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.sub{color:var(--mut);font-size:12px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.st{display:flex;align-items:center;gap:6px;border:0;background:none;font:inherit;color:var(--ink);cursor:pointer;padding:6px 8px;border-radius:8px;white-space:nowrap}
.st:hover,.st:focus-visible{background:#f1f5f9}
.dot{width:10px;height:10px;border-radius:50%;background:var(--off);flex:none}
.dot.ok{background:var(--ok)}.dot.load{background:var(--warn)}.dot.err{background:var(--err)}
.ago{color:var(--mut)}
.ib{width:34px;height:34px;flex:none;border:1px solid var(--line);background:#fff;border-radius:8px;cursor:pointer;display:grid;place-items:center;color:var(--ink);padding:0}
.ib:hover{background:#f1f5f9}.ib:disabled{cursor:default;opacity:.65}
.spin svg{animation:sp .9s linear infinite}@keyframes sp{to{transform:rotate(360deg)}}
.retry{border:1px solid var(--err);color:var(--err);background:#fff;border-radius:8px;padding:6px 10px;font:inherit;cursor:pointer;white-space:nowrap}
.chg{font-size:12px;background:#fef08a;border-radius:99px;padding:3px 9px;white-space:nowrap}
.menu{position:absolute;right:16px;top:calc(100% - 4px);background:#fff;border:1px solid var(--line);border-radius:10px;box-shadow:0 8px 24px rgba(15,23,42,.14);padding:6px;z-index:5;min-width:180px}
.menu b{display:block;font-size:12px;font-weight:600;color:var(--mut);padding:4px 10px}
.menu button{display:block;width:100%;text-align:left;border:0;background:none;padding:7px 10px;border-radius:6px;font:inherit;color:var(--ink);cursor:pointer}
.menu button:hover{background:#f1f5f9}.menu button[aria-checked=true]{font-weight:700}.menu button[aria-checked=true]::after{content:" ✓"}
iframe{flex:1;width:100%;border:0;display:block;background:#f8fafc}
[hidden]{display:none!important}
@media (max-width:640px){.top{padding:8px 12px;gap:8px}.ttl h1{font-size:15px}.st .txt,#pause,.chg,.sub{display:none}.st.wait .txt{display:inline}.st.wait .ago,.st.wait #sep{display:none}.st{padding:6px}}
@media print{.top{display:none}}
</style></head><body>
<div class="top">
<div class="ttl"><h1>${escH(title)}</h1><div class="sub"><span>Period ${escH(today.slice(8, 10) + '/' + today.slice(5, 7) + '/' + today.slice(0, 4))}</span> · <span id="chg-at"></span></div></div>
<span class="chg" id="chg" hidden></span>
<span id="errbox" hidden><button class="retry" id="retry" type="button">Retry</button></span>
<button class="st" id="st" type="button" aria-haspopup="menu"><span class="dot" id="dot" aria-hidden="true"></span><span class="txt"><span id="lbl">Live</span><span id="sep"> · </span><span class="ago" id="ago"></span></span></button>
<button class="ib" id="ref" type="button" title="Refresh now" aria-label="Refresh now">${ICON.refresh}</button>
<button class="ib" id="pause" type="button"></button>
<div class="menu" id="menu" role="menu" hidden></div>
</div>
<iframe id="fr" src="${escH(src + C.hash)}" title="${escH(title)}"></iframe>
<script>${TZ.CLIENT};(${dixiLiveFrame.toString()})(${JSON.stringify(C).replace(/</g, '\\u003c')});${rowsbridge.SCRIPT}</script>
</body></html>`;
}
/** For the frame: { ttl, checkedAt, dataAt, error, running } of today's copy. */
function status(id: string) {
  const cfg = configOf(id);
  if (!cfg) return { error: 'Live refresh is not enabled for this report.' };
  const s = S(id);
  const p = (ctx.cockpit.listPeriods(id) || []).find((x: Dict) => x.date === todayFn(id));
  return { ttl: cfg.ttl, checkedAt: s.at, dataAt: p ? p.at : 0, error: s.error, running: !!s.running };
}

/** Fingerprint of the direct queries' numbers (columns + rows, not the fetch time) — unchanged data = no new file. */
function hashDirect(spec: Dict, jsonDir: string) {
  const h = crypto.createHash('sha256');
  for (const q of spec.queries.filter(isDirect).sort((a: Dict, b: Dict) => (a.label < b.label ? -1 : 1))) {
    try {
      const j = JSON.parse(fs.readFileSync(path.join(jsonDir, `${q.label}.json`), 'utf8'));
      h.update(q.label).update(JSON.stringify([j.columns, j.rows]));
    } catch { h.update(crypto.randomBytes(8)); }
  }
  return h.digest('hex');
}

// ── refresh ───────────────────────────────────────────────────────────────────
function child(mb: number, args: any, cwd: any, env: any, timeoutMs: number | undefined) {
  return children.run(mb, () => new Promise<any>((resolve, reject) => {
    const p = spawn(process.execPath, args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', err = '';
    const t = setTimeout(() => { p.kill('SIGKILL'); reject(new Error(`Timed out after ${Math.round(timeoutMs! / 1000)} s`)); }, timeoutMs);
    p.stdout.on('data', (c) => { out += c; if (out.length > 2e5) out = out.slice(-2e5); });
    p.stderr.on('data', (c) => { err += c; if (err.length > 2e4) err = err.slice(-2e4); });
    p.on('error', (e) => { clearTimeout(t); reject(e); });
    p.on('close', (code) => {
      clearTimeout(t);
      if (code !== 0) return reject(new Error((err || out).trim().split('\n').slice(-3).join(' ').slice(0, 400) || `exit ${code}`));
      resolve(out);
    });
  }));
}
let running = 0;
const waiting: any[] = [];
async function slot() {
  if (running < MAX_PARALLEL) { running++; return; }
  await new Promise<any>((r) => waiting.push(r));
  running++;
}
function free() { running--; const n = waiting.shift(); if (n) n(); }

async function refresh(id: string, cfg: Dict) {
  const s = S(id);
  const today = todayFn(id);
  await slot();
  const work = path.join(liveDir(id), `w-${crypto.randomBytes(4).toString('hex')}`);
  const t0 = Date.now();
  try {
    // A full build of today is running: it will produce fresh numbers itself, do not race it.
    if (ctx.isBuilding(id, today) || ctx.cockpit.lockOf(id, today)) return;
    const { r, pkg, spec } = cfg, closed = ctx.cockpit.closedVersion(id);
    const json = path.join(work, 'json'), out = path.join(work, 'out');
    fs.mkdirSync(json, { recursive: true }); fs.mkdirSync(out, { recursive: true });
    const imports = spec.queries.filter((q: any) => !isDirect(q));
    if (imports.length) {
      if (!hasKept(id)) throw new Error('This report also has import queries. Refresh the report once to enable live refresh.');
      for (const f of fs.readdirSync(keptDir(id)).filter((x) => x.endsWith('.json.gz'))) {
        fs.writeFileSync(path.join(json, f.replace(/\.gz$/, '')), zlib.gunzipSync(fs.readFileSync(path.join(keptDir(id), f))));
      }
    }
    const heap = ctx.heapOf(id);
    for (const q of spec.queries.filter(isDirect)) {
      // Every live query also tells the Connections page whether its connection works (Status column).
      const lastUsed = (ok: boolean, e?: any) => { if (ctx.markUsed) ctx.markUsed(q.connection, ok, { report: id, error: e && e.message }); };
      try {
        const connEnv = await ctx.envFor(q.connection);
        connEnv.DIXI_REPORT_TITLE = String(r.title || r.id);
        connEnv.DIXI_QUERY = queryspec.forChild(q, pkg);
        if (P.declared(spec)) connEnv.DIXI_VARS = JSON.stringify(P.vars(P.range(spec, q, today, t0)));
        connEnv.DIXI_PERIOD_TZ = P.tzOf(spec);
        connEnv.DIXI_RANGE_FILE = path.join(work, 'range', `${q.label}.json`);
        await child(ctx.workMb(q.connection), ['--import', ctx.PRELOAD, path.join(ctx.ROOT, 'datasources', 'dixi-query.mjs'), `--run-date=${today}`], pkg,
          ctx.childEnv(Object.assign(connEnv, { OUT_DIR: json }), heap), QUERY_TIMEOUT_MS);
        lastUsed(true);
      } catch (e) { lastUsed(false, e); throw e; }
    }
    // Same numbers as the copy on disk: nothing to rebuild. The check counts as a fresh look (viewers see «checked
    // just now»), the file and its ETag stay, so open frames do not reload. A copy without the agent is rebuilt once.
    const hash = hashDirect(spec, json);
    if (hash === s.hash && hasAgent(ctx.cockpit.periodPath(id, today))) {
      if (s.error) ctx.note(id, `live refresh works again (${Date.now() - t0} ms)`);
      Object.assign(s, { at: t0, ms: Date.now() - t0, count: s.count + 1, error: '', errAt: 0 });
      return;
    }
    const rlsCfg = ctx.rls.cfgFromSpec(spec);
    const scopedDir = path.join(work, 'rls');               // the data split by scope value (until 19.12.2026 this folder was missing: reports with RLS never refreshed)
    const rlsScan = rlsCfg ? await ctx.rls.scan(id, json, rlsCfg, heap, scopedDir) : null;
    const templatePage = (require('./reportmodel.js') as typeof import('./reportmodel.js')).template(spec, (require('./reportpage.js') as typeof import('./reportpage.js')).builderFile(spec, pkg, path.join(work, 'page')), path.join(work, 'tpl'));
    // Import queries were not read again: what they covered is what the last full refresh wrote down.
    const current = ctx.cockpit.periodInfo(id, ctx.cockpit.activePeriod(id)), got: Dict = {};
    for (const q of spec.queries) {
      if (isDirect(q)) { try { got[q.label] = JSON.parse(fs.readFileSync(path.join(work, 'range', `${q.label}.json`), 'utf8')); } catch { /* not measured */ } }
      else { const x = current && current.queries && current.queries[q.label]; if (x && x.dataUntil) got[q.label] = { from: x.dataFrom || '', until: x.dataUntil }; else if (x && x.empty) got[q.label] = { empty: true }; }
    }
    const periodInfo = P.payload(spec, today, t0, got);
    // The log keeps full refreshes only; a live page still carries what they wrote.
    const numbers = periodInfo && spec.log && !spec.rls ? (require('./runlog.js') as typeof import('./runlog.js')).embed(id) : [];
    const pageInfo = numbers.length ? Object.assign({}, periodInfo, { log: numbers, logNames: Object.fromEntries(spec.log.map((x: Dict) => [x.id, x.name || x.id])) }) : periodInfo;
    await child(children.PAGE, ['--import', ctx.PRELOAD, path.join(ctx.ROOT, 'reports', 'inject-lean.mjs'), json, '--output', out], pkg,
      ctx.childEnv(Object.assign({ BUILDER_TEMPLATE: templatePage }, pageInfo ? { DIXI_PERIOD: JSON.stringify(pageInfo) } : {}), heap), INJECT_TIMEOUT_MS);
    const built = path.join(out, 'report.html');
    ctx.postProcess(built);
    addAgent(built, t0);
    if (ctx.isBuilding(id, today)) return;           // a full build started meanwhile: let it win
    ctx.cockpit.savePeriod(id, today, built, 'live refresh', t0, periodInfo, { closed });
    if (rlsCfg) await ctx.rls.keep(id, today, scopedDir, templatePage, rlsCfg, rlsScan);
    try { const model = ctx.datamodel.scanJsonDir(json); if (model) ctx.cockpit.saveModel(id, today, model); } catch (e) { /* the data model is optional */ }
    if (s.error) ctx.note(id, `live refresh works again (${Date.now() - t0} ms)`);
    else if (!s.count) ctx.note(id, `live refresh: first run since start-up took ${Date.now() - t0} ms`);
    Object.assign(s, { at: t0, ms: Date.now() - t0, count: s.count + 1, error: '', errAt: 0, hash });
  } catch (e) {
    const msg = String(e.message || e).slice(0, 400);
    if (msg !== s.error) ctx.note(id, `live refresh failed, people see the last good copy: ${msg}`);
    Object.assign(s, { error: msg, errAt: Date.now() });
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
    free();
  }
}

/** Should opening this report (with this ?period=) try a live refresh? Only for today's numbers. */
function wants(id: string, wantedPeriod: any) {
  if (!configOf(id)) return false;
  const today = todayFn(id);
  if (wantedPeriod) return wantedPeriod === today;
  // No period asked: refresh unless an admin pinned an older period as the official copy.
  const ps = (ctx.cockpit.listPeriods(id) || []).map((p: Dict) => p.date);
  const act = ctx.cockpit.activePeriod(id);
  return !act || act === ps[0];
}
/** Resolves once today's copy is fresh enough, or after WAIT_MS. Never rejects. */
function ensureFresh(id: string, opts: Dict) {
  const cfg = configOf(id);
  if (!cfg) return Promise.resolve();
  const s = S(id);
  const now = Date.now();
  const force = !!(opts && opts.force);
  const age = now - s.at;
  // 2 s of slack: a frame polling exactly every ttl would otherwise land just short of it and refresh every other time.
  if (!(force ? age > FORCE_MIN_MS : age > cfg.ttl * 1000 - 2000)) return Promise.resolve();
  const coolDown = Math.max(cfg.ttl * 1000, FAIL_COOLDOWN_MS);
  if (s.errAt && now - s.errAt < (force ? FORCE_MIN_MS : coolDown)) return Promise.resolve();
  if (!s.running) s.running = children.background(() => refresh(id, cfg)).finally(() => { s.running = null; });
  return Promise.race([s.running, new Promise<void>((r) => setTimeout(r, WAIT_MS))]);
}
/** For the cockpit: { ttl, at, ms, count, error } of a live report, null otherwise. */
function info(id: string) {
  const cfg = configOf(id);
  if (!cfg) return null;
  const s = S(id);
  return { ttl: cfg.ttl, at: s.at, ms: s.ms, count: s.count, error: s.error };
}

export = { init, checkQuery, hasDirect, keep, carry, addAgent, wants, ensureFresh, info, status, framePage };
