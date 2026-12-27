/* Helpers every screen uses: $, esc, state S, toasts, dates, icons, load() and post(). Part of the cockpit page: see index.js. */
  'use strict';
  var $ = function (s: string): any { return document.querySelector(s); };
  var $$ = function (s: string): any[] { return [].slice.call(document.querySelectorAll(s)); };
  var esc = function (s: any) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c as '&']; }); };
  var S: Dict = { data: null, cur: null, tab: 'data', q: '', viewers: [], view: 'catalog', sort: (function () { try { return localStorage.getItem('dixi-sort') || 'attention'; } catch (e) { return 'attention'; } })(), sig: '' };

  function toast(msg: any, err?: any) {
    var e = document.createElement('div');
    e.className = 'toast' + (err ? ' err' : '');
    e.textContent = msg;
    $('#toast').appendChild(e);
    setTimeout(function () { e.remove(); }, 4500);
  }
  /** A toast with one action (Undo) that stays ~10 s — the quickest way back from a mistaken delete. */
  window.DIXI_TOAST = toast;
  window.DIXI_GO = function (v: any) { closeDrawer(); go(v); };
  window.DIXI_OPEN = function (id: any, tab: any) { openDrawer(id, tab); };
  function toastUndo(msg: string, label: string, undoFn: any) {
    var e = document.createElement('div');
    e.className = 'toast undo';
    var sp = document.createElement('span'); sp.textContent = msg;
    var bt = document.createElement('button'); bt.type = 'button'; bt.textContent = label;
    bt.onclick = function () { e.remove(); undoFn(); };
    e.appendChild(sp); e.appendChild(bt);
    $('#toast').appendChild(e);
    setTimeout(function () { e.remove(); }, 10000);
  }
  function mb(n: any) { return n ? (n / 1048576).toFixed(n > 10485760 ? 0 : 1) + ' MB' : ''; }
  /** Machine timestamp (epoch ms) → ISO string in VIETNAM TIME.
   *  The ONLY place the client converts a machine timestamp to a date/time. A bare `toISOString()` gives
   *  UTC: the period table once showed 02:44 while the app's own log said 09:44 — 7 hours off.
   *  And the DATE shifts too, not just the time: a build at 03:00 Vietnam time showed as
   *  20:00 the previous day. The 09:30 schedule did not hit it yet; early-morning builds hit it at once.
   *  The server already has vnStamp doing exactly this; this is the client version. */
  function vnISO(ms: any) { return ms ? new Date(Number(ms) + dixiOff(ms)).toISOString() : ''; }

  // ── How we write for readers ────────────────────────────────────────────────
  // Dates are always dd/mm/yyyy (never mixing 2026-11-18 with 18/11/2026), times always 24-hour
  // (never let the browser produce "09:30 AM"), report codes always uppercase.
  function fmtD(iso: any) {
    if (!iso || !/^\d{4}-\d{2}-\d{2}/.test(iso)) return iso || '';
    var time = iso.length === 15 && iso.charAt(10) === 'T' ? ' ' + iso.slice(11, 13) + ':' + iso.slice(13) : '';   // a run kept on its own
    return iso.slice(8, 10) + '/' + iso.slice(5, 7) + '/' + iso.slice(0, 4) + time;
  }
  /** Name of one version in a list: the day, plus the time when the day has several. */
  function periodName(p: any) { return fmtD(p.day || p.date) + (p.ten ? ' · ' + p.ten : ''); }
  function fmtDM(iso: any) { return !iso ? '' : iso.slice(8, 10) + '/' + iso.slice(5, 7); }
  function clock(ms: any) { return ms ? vnISO(ms).slice(11, 16) : ''; }
  /** Machine timestamp (epoch ms) → Vietnam time. Same day needs only the time; another day must
   *  include the date, otherwise 09:30 yesterday looks exactly like today. */
  function clockText(ms: any) {
    if (!ms) return '';
    var x = vnISO(ms);
    var d = x.slice(0, 10), t = x.slice(11, 16);
    return d === (S.data.env || {}).today ? t : d.slice(8, 10) + '/' + d.slice(5, 7) + ' ' + t;
  }
  // The ONLY place that prints a report code on screen — change it here and all 13 callers change.
  function codeOf(id: any) {
    var g = String(id || '').replace(/-preview$/, '');
    var r = S.data ? rep(g) : null;
    if (r && r.ma) return r.ma;
    var m: any = (S.data && S.data.maMap) || {};
    return m[g] || g.toUpperCase();
  }
  // Single-color line icons, drawn directly in SVG. No emoji (each machine renders differently) and
  // no external icon set — the app runs in a sandbox with no internet access.
  var ICON: Record<string, string> = {
    layout: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 9h18M9 21V9"/>',
    person: '<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 3.6-7 8-7s8 3 8 7"/>',
    pulse: '<path d="M3 12h4l3-8 4 16 3-8h4"/>',
    cal: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>',
    list: '<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>',
    thu: '<path d="M10 2v7.5L4.6 18A2 2 0 0 0 6.3 21h11.4a2 2 0 0 0 1.7-3L14 9.5V2M8.5 2h7M7 15h10"/>',
    book: '<path d="M4 5a2 2 0 0 1 2-2h14v15H6a2 2 0 0 0-2 2zM4 20a2 2 0 0 0 2 2h14v-4M9 8h7M9 12h5"/>',
    folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
    lock: '<rect x="4" y="10" width="16" height="10" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/>',
    shield: '<path d="M12 3l8 3v6c0 4.5-3.2 7.8-8 9-4.8-1.2-8-4.5-8-9V6z"/>',
    more: '<circle cx="5" cy="12" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="19" cy="12" r="1.3"/>',
    refresh: '<path d="M21 12a9 9 0 1 1-2.6-6.4M21 3v6h-6"/>',
    gear: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.6 1.6 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.6 1.6 0 0 0-1.8-.3 1.6 1.6 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1A1.6 1.6 0 0 0 9 19.4a1.6 1.6 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.6 1.6 0 0 0 .3-1.8 1.6 1.6 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1A1.6 1.6 0 0 0 4.6 9a1.6 1.6 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.6 1.6 0 0 0 1.8.3H9a1.6 1.6 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.6 1.6 0 0 0 1 1.5 1.6 1.6 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.6 1.6 0 0 0-.3 1.8V9a1.6 1.6 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.6 1.6 0 0 0-1.5 1z"/>',
    trash: '<path d="M4 7h16M10 11v6M14 11v6M5 7l1 13a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2l1-13M9 7V4h6v3"/>',
    open: '<path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6M15 3h6v6M10 14L21 3"/>',
    pie: '<path d="M12 3a9 9 0 1 0 9 9h-9z"/><path d="M16 3.5A9 9 0 0 1 20.5 8H16z"/>',
    chart: '<path d="M3 3v18h18M7 15v3M12 10v8M17 6v12"/>',
    send: '<path d="M22 2 11 13M22 2l-7 20-4-9-9-4 20-7z"/>',
    link: '<path d="M10 14a4.5 4.5 0 0 0 6.4 0l3.2-3.2a4.5 4.5 0 0 0-6.4-6.4l-1.1 1.1"/><path d="M14 10a4.5 4.5 0 0 0-6.4 0l-3.2 3.2a4.5 4.5 0 0 0 6.4 6.4l1.1-1.1"/>',
    upload: '<path d="M12 16V4M7 9l5-5 5 5"/><path d="M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3"/>',
    download: '<path d="M12 4v12M7 11l5 5 5-5"/><path d="M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3"/>',
    doc: '<path d="M6 9V3h12v6"/><rect x="3" y="9" width="18" height="8" rx="2"/><path d="M7 14h10v7H7z"/>',
    form: '<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 8h8M8 12h8M8 16h5"/>',
    explore: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.5 15.5 21 21M8 12.5v-2M10.5 12.5v-4M13 12.5v-3"/>',
    db: '<ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v14c0 1.7 3.6 3 8 3s8-1.3 8-3V5M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3"/>',
    users: '<path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8M23 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/>',
    globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>',
    help: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6V14M12 17.5h.01"/>',
    spark: '<path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5 18 18M6 18l2.5-2.5M15.5 8.5 18 6"/>',
    out: '<path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3M10 17l5-5-5-5M15 12H4"/>',
  };
  function ic(name: any) { return '<svg class="ic" viewBox="0 0 24 24">' + (ICON[name] || '') + '</svg>'; }
  /** The answer as an object. While Dixi restarts, the proxy in front answers with a page of its own: «Unexpected token '<'» helps nobody. */
  function readJson(r: Response): Promise<any> {
    return r.text().then(function (text) {
      try { return JSON.parse(text); } catch (e) {
        throw new Error(r.status >= 502 && r.status <= 504 ? 'Dixi is restarting. Wait a minute, then try again.' : 'The server gave an unexpected answer (HTTP ' + r.status + '). Reload the page, then try again.');
      }
    });
  }
  function okJson(r: Response): Promise<any> {
    return readJson(r).then(function (j: any) { if (!r.ok) throw new Error(j.error || ('HTTP ' + r.status)); return j; });
  }
  function post(path: string, body: any) {
    return fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body || {}) })
      .then(okJson);
  }
  /** One quiet line above the page while Dixi cannot be reached or the sign-in has ended; '' takes it away. */
  function netNote(text: string) {
    var box = $('#netNote'); if (!box || S.net === text) return;
    S.net = text; box.hidden = !text;
    box.innerHTML = text ? '<span>' + esc(text) + '</span> <button class="lk" type="button" id="netReload">Reload page</button>' : '';
  }
  /** The state of everything, asked every ten seconds. One failure is normal (an update restarts Dixi): ask again soon, and speak up
   *  only after the third in a row. An ended sign-in does not come back by asking, so that is said at once. */
  function load() {
    return fetch('_cockpit' + (S.sig ? '?have=' + encodeURIComponent(S.sig) : '')).then(function (r) {
      return r.status === 401 ? { out: true } : okJson(r);
    }).then(function (d: any) {
      S.failed = 0;
      netNote(d.out ? 'Your session has ended.' : '');
      if (d.out) return S.data;
      if (d.same) return S.data;            // nothing changed, no redraw — keep whatever is being typed
      S.sig = d.tag || ''; S.data = d;
      render();
      // While a file is uploading do NOT redraw the Manage drawer: a redraw loses the progress bar,
      // loses the selected file too, and the user thinks it broke.
      if (S.cur && !S.uploading) renderDrawer();
      return d;
    }, function () {
      S.failed = (S.failed || 0) + 1;
      if (S.failed < 3) setTimeout(load, S.failed * 2000); else netNote('Connection to Dixi lost. Trying again…');
      return S.data;
    }).catch(function (e: any) { toast('Could not read status: ' + e.message, true); });
  }
  function rep(id: any) { return (S.data.reports || []).filter(function (r: any) { return r.id === id; })[0]; }

  function phaseBadge(r: any) {
    var cls = r.phase === 'san-sang' ? 'b-ok' : r.phase === 'loi' ? 'b-err' : r.phase === 'dang-dung' ? 'b-warn' : 'b-mute';
    var extra = r.phase === 'dang-dung' ? '<span class="spin"></span>' : '';
    return '<span class="badge ' + cls + '">' + extra + esc(r.phaseText) + '</span>';
  }
  // Shared label for parts without a backend yet — says plainly what is needed to make it work.

