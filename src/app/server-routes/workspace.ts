// server-routes/workspace.ts — /a/<workspace>[/<report>]: several reports behind one address, with a menu on the left.

import type { Dict } from '../types/core.js';
import cockpit = require('../cockpit.js');
import branding = require('../system/branding.js');
import period = require('../reports/period.js');
import closedframe = require('../lib/closedframe.js');
import detail = require('../query/detail.js');
import rowsbridge = require('../lib/rowsbridge.js');

export = (server: Dict) => {
  const {
    userIsAdmin, REPORTS, esc, vnDate, page,
  } = server;

  // ── Workspaces: one view grouping several reports, with a menu on the left ───────
  // Do NOT inject the menu into the report file itself. The /r/<id> route sends the file directly (17–42 MB),
  // preferring the prebuilt .gz and returning 304 via ETag; adding bytes there loses both
  // gzip and 304, and the menu would be frozen at build time. So it is wrapped from outside with an iframe:
  // this page is a few KB, the old route stays intact, and every /r/<id> link already sent keeps working.
  // Paths come in TWO forms:
  //   /a/<workspace id>              → opens the first report of the workspace
  //   /a/<workspace id>/<report id>  → opens that exact report, so direct links and F5 both keep it
  // The old form /a/<workspace id>?r=<technical key> is still accepted, so links already sent do not die.
  function workspacePage({ res, url, user, send }: any, mSet: any[]) {
    // The page sits one or TWO levels deep depending on the path form, and the app is served under a sub-
    // folder, so absolute paths CANNOT be used. Precompute the part that goes back to the app root and
    // paste it into every link — get this wrong and the report returns 404, which looks just like it is gone.
    const baseId = mSet[2] ? '../../' : '../';
    const set = cockpit.getSet(mSet[1], user);
    if (!set) {
      return send(404, 'text/html; charset=utf-8', page('Workspace not found',
        `<h1>Workspace not found</h1><p class="sub">The workspace was deleted or the link is incorrect.</p><a class="btn" href="${baseId}">Back to the list</a>`, 0));
    }
    // A workspace is a way of LAYING OUT, not of granting access: getSet has already filtered each group by the permissions of
    // the person opening it. Reports someone cannot access do not show in the menu, and
    // a group with no reports left loses its group heading too.
    const sets = set.items || [];
    if (!sets.length) {
      return send(403, 'text/html; charset=utf-8', page('No access',
        `<h1>${esc(set.ten || mSet[1])}</h1><p class="sub">You do not have access to any report in this workspace. Ask a report owner for access.</p><a class="btn" href="${baseId}">Back to the list</a>`, 0));
    }
    // Choosing the report: prefer the path segment (display code A004, or the technical key),
    // then the old form's ?r=. A code not in the workspace falls back to the first report.
    const codeOf = cockpit.codeOf || ((x) => String(x).toUpperCase());
    const byCode = (x: any) => sets.filter((rid: string) => rid === String(x).toLowerCase()
      || codeOf(rid).toUpperCase() === String(x).toUpperCase())[0] || '';
    const wanted = mSet[2] ? byCode(mSet[2]) : String(url.searchParams.get('r') || '');
    const picked = sets.indexOf(wanted) >= 0 ? wanted : sets[0];
    // Data period: accept ?period= if that period REALLY EXISTS for this report, otherwise use the official
    // period. Each report has its own set of periods, so the period is NOT carried over when switching reports — carrying
    // it over would point at a non-existent period and the viewer would think the report is broken.
    const periodList = (cockpit.listPeriods && cockpit.listPeriods(picked)) || [], periodKeys = periodList.map((p: Dict) => p.date);
    const wantedPeriod = String(url.searchParams.get('period') || '');
    // Do NOT read state[chon].activePeriod directly: the state book in the store may still point
    // to a period whose file is gone, and this page would build a link to it — the viewer gets
    // a «building» page forever while the period selector still shows the newest period, so nobody
    // notices the link is wrong (seen once with a period whose file had been removed). cockpit.activePeriod() already has
    // the fall-back-to-newest rule; periodKeys is the second fence.
    const defaultPeriod = (cockpit.activePeriod && cockpit.activePeriod(picked)) || '';
    const usedPeriod = wantedPeriod ? cockpit.resolveKey(picked, wantedPeriod) : '';        // a plain date may mean the last run of that day
    const shownPeriod = periodKeys.indexOf(usedPeriod) >= 0 ? usedPeriod
      : (periodKeys.indexOf(defaultPeriod) >= 0 ? defaultPeriod : (periodKeys[0] || ''));
    const titleOf = (rid: any) => { const r = REPORTS.filter((x: Dict) => x.id === rid)[0]; return (r && r.title) || rid; };
    const linkOf = (rid: string) => `${baseId}a/${encodeURIComponent(mSet[1])}/${encodeURIComponent(codeOf(rid))}`;
    // Freshness of each report (UI review 12.12.2026, item 3): counted from the data PERIOD being served,
    // not from the build time — the same way the All reports page counts. ≤2 days green, ≤7 amber, older red.
    const today = vnDate();
    const ageLabel = (rid: string) => {
      if (cockpit.dataOf(rid) === 'none') return null;         // an app without data has no age
      const k = (cockpit.activePeriod && cockpit.activePeriod(rid)) || '';
      if (!period.VER_RE.test(k)) return { lop: 'none', chu: 'No data' };
      const freshness = cockpit.freshOf(rid);                  // by the last day the source had, when it was measured
      if (freshness && freshness.empty) return { lop: 'old', chu: 'No data found' };
      const n = freshness ? freshness.behind : Math.max(0, Math.round((Date.parse(today) - Date.parse(period.dayPart(k))) / 86400000));
      return { lop: n! <= 2 ? 'ok' : n! <= 7 ? 'warn' : 'old',
        chu: n === 0 ? 'Data as of today' : n === 1 ? 'Data as of yesterday' : `Data ${n} days old` };
    };
    // Initials for the collapsed bar (item 2): first letters of the first two words — «Weekly Sales» → WS.
    const initialsOf = (rid: any) => {
      const words = String(titleOf(rid)).split(/[^0-9A-Za-zÀ-ỹ]+/).filter(Boolean);
      const t = (words.length > 1 ? words[0][0] + words[1][0] : (words[0] || rid).slice(0, 2));
      return t.toUpperCase();
    };
    const menuEntry = (rid: any) => {
      const on = rid === picked;
      const directUrl = `${baseId}r/${encodeURIComponent(rid)}`;
      const tt = ageLabel(rid);
      return `<a class="it${on ? ' on' : ''}" href="${esc(linkOf(rid))}" data-thang="${esc(directUrl)}"`
        + ` title="${esc(titleOf(rid))}${tt ? ` — ${esc(tt.chu)}` : ''}"${on ? ' aria-current="page"' : ''}>`
        + `<span class="ab" aria-hidden="true">${esc(initialsOf(rid))}${tt ? `<i class="dot d-${tt.lop}"></i>` : ''}</span>`
        + `<span class="lb"><span class="nm">${esc(titleOf(rid))}</span>${tt ? `<span class="tu"><i class="dot d-${tt.lop}"></i>${esc(tt.chu)}</span>` : ''}</span></a>`;
    };
    // Unnamed groups print NO heading: workspaces with a single group (and every workspace created before
    // 30.11.2026) must look exactly as before, without an empty heading line appearing on its own.
    // The group heading is a collapse / expand button, with a report count so you still know what is inside when collapsed.
    const setGroups = set.nhom || [];
    // SINGLE-group workspaces (and every workspace created before 30.11.2026) stay as is: no heading, no button.
    // MULTI-group workspaces need a heading even for an unnamed group — otherwise collapsing the group above
    // leaves these items floating right under the heading just collapsed, looking like a broken collapse button.
    const menu = setGroups.map((g: Dict, i: any) => {
      const ds = g.items.map(menuEntry).join('');
      if (!g.ten && setGroups.length < 2) return ds;
      const groupName = g.ten || 'Other';
      const idDs = `grds${i}`;
      const isOpening = g.items.indexOf(picked) >= 0;   // the group containing the report being viewed
      return `<button class="gr" type="button" aria-controls="${idDs}" aria-expanded="true"`
        + ` data-gr="${esc(g.ten || `#${i}`)}"${isOpening ? ' data-dangmo="1"' : ''}>`
        + `<span class="mt" aria-hidden="true">▾</span><span class="tn">${esc(groupName)}</span>`
        + `<span class="dem">${g.items.length}</span></button>`
        + `<div class="ds" id="${idDs}">${ds}</div>`;
    }).join('');
    // A report with a detail table may not take its frame to another site: that one could ask for the rows in its name (lib/rowsbridge.ts).
    if (detail.has(cockpit.specOf(picked))) res.setHeader('content-security-policy', `${res.getHeader('content-security-policy')}; ${closedframe.frameSrc(cockpit.hostsOf(picked))}`);
    const src = `${baseId}r/${encodeURIComponent(picked)}${shownPeriod && cockpit.isSnap(picked) ? `?period=${encodeURIComponent(shownPeriod)}` : ''}`;
    // Dates are shown as 30/11/2026 to match the All reports page; the VALUE is still ISO because
    // the ?period= path and the /r/ route both read ISO.
    const day = (d: string) => (/^\d{4}-\d{2}-\d{2}$/.test(d) ? d.slice(8, 10) + '/' + d.slice(5, 7) + '/' + d.slice(0, 4) : d);
    // Always a select box, even with only ONE period (UI review 12.12.2026, item 1): plain text looks
    // fixed, so readers would not know to pick a new period here once there is one. Applies to the open report.
    // A report that keeps only its latest data has nothing to choose.
    const periodBox = periodKeys.length && cockpit.isSnap(picked)
      ? `<div class="kyhop"><label for="ky">Period</label>`
        + `<select id="ky"${periodKeys.length < 2 ? ' title="Only one period available"' : ''}>`
        + periodList.map((p: Dict) => `<option value="${esc(p.date)}"${p.date === shownPeriod ? ' selected' : ''}>${esc(day(p.day))}${p.ten ? ' · ' + esc(p.ten) : ''}${p.date === defaultPeriod && !/^latest/.test(p.ten) ? ' (latest)' : ''}</option>`).join('')
        + `</select></div>`
      : '';
    // Menu footer (item 4): «← All reports» only for admins — a regular reader clicking it would land on the
    // admin page. Readers see the OTHER workspaces they can open, to switch without going back home.
    const otherSets = (cockpit.listSets ? cockpit.listSets(user) : []).filter((b) => b.id !== mSet[1] && (b.items || []).length);
    const menuFoot = userIsAdmin(user)
      ? `<a href="${baseId}">← Reports</a>`
      : (otherSets.length
        ? `<div class="ftt">Other workspaces</div>` + otherSets.map((b) => `<a class="bk" href="${baseId}a/${encodeURIComponent(b.id)}">${esc(b.ten || b.id)}</a>`).join('')
        : '');
    const showSearch = sets.length > 6;   // item 5: search box when the list is long
    return send(200, 'text/html; charset=utf-8', `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(titleOf(picked))} · ${esc(set.ten || mSet[1])}</title>${branding.faviconTag()}<script src="_i18n.js"></script>
<style>*{box-sizing:border-box}html,body{height:100%;margin:0}
body{display:flex;font-family:system-ui,'Segoe UI',sans-serif;background:#f5f7fb;color:#16233b}
aside{width:240px;flex:0 0 240px;background:#f7f8fb;border-right:1px solid #e3e6ef;display:flex;flex-direction:column;overflow:auto;transition:width .15s ease,flex-basis .15s ease}
aside .hd{display:flex;align-items:flex-start;gap:8px;padding:13px 10px 12px 14px;border-bottom:1px solid #e6e9f1}
aside .hd .tt{flex:1;min-width:0}
.nut{flex:0 0 auto;width:26px;height:26px;padding:0;border:0;border-radius:6px;background:#eceef4;color:#4a5675;font-size:15px;line-height:1;cursor:pointer}
.nut:hover{background:#e0e4ed;color:#16123F}
aside .hd b{display:block;font-size:15px;color:#16123F;line-height:1.35}
aside .hd span{display:block;margin-top:3px;font-size:12px;color:#6b7590;line-height:1.4}
aside .kyhop{padding:10px 14px 11px;border-bottom:1px solid #e6e9f1}
aside .kyhop label{display:block;font-size:11px;font-weight:700;letter-spacing:.04em;color:#7a849c;margin-bottom:5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
aside .kyhop select{width:100%;padding:6px 8px;border-radius:6px;border:1px solid #d9deea;background:#fff;color:#24304a;font-size:13px;cursor:pointer}
aside .tim{padding:10px 12px 4px}
aside .tim input{width:100%;padding:7px 9px;border-radius:6px;border:1px solid #d9deea;background:#fff;color:#24304a;font-size:13px}
aside nav{padding:6px 0}
/* A group title is a BAND with a background, not faint text: both a label and a button. Group names WRAP. */
aside .gr{display:flex;align-items:flex-start;gap:8px;width:100%;box-sizing:border-box;padding:9px 14px 8px;margin-top:6px;font-size:11px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:#4a5675;background:#eef1f6;border:0;border-top:1px solid #e3e6ef;font-family:inherit;text-align:left;cursor:pointer}
aside nav>.gr:first-child{margin-top:0;border-top:0}
aside .gr:hover{background:#e6eaf2;color:#16123F}
aside .gr:focus-visible{outline:2px solid #4C3FE0;outline-offset:-2px}
aside .gr .mt{flex:0 0 auto;width:11px;text-align:center;font-size:14px;line-height:1.05;color:#7a849c;transition:transform .12s ease}
aside .gr[aria-expanded="false"] .mt{transform:rotate(-90deg)}
aside .gr .tn{flex:1;min-width:0;line-height:1.3}
aside .gr .dem{flex:0 0 auto;min-width:18px;padding:1px 5px;border-radius:9px;background:#dfe3ec;color:#44506b;font-size:10px;font-weight:700;letter-spacing:0;line-height:1.5;text-align:center}
aside .ds{padding-bottom:4px}
aside .ds[hidden]{display:none}
aside .it{display:flex;align-items:center;gap:10px;padding:8px 14px;color:#2b3753;text-decoration:none;font-size:14px;line-height:1.3;border-left:3px solid transparent}
aside .it:hover{background:#eceff5;color:#16123F}
aside .it.on{background:#EEEDFD;color:#16123F;border-left-color:#4C3FE0;font-weight:600}
aside .it .ab{display:none;position:relative;flex:0 0 auto;width:32px;height:32px;border-radius:8px;background:#e6e9f2;color:#3b4663;font-size:11px;font-weight:700;letter-spacing:.02em;align-items:center;justify-content:center}
aside .it.on .ab{background:#4C3FE0;color:#fff}
aside .it .ab .dot{position:absolute;top:-2px;right:-2px;border:2px solid #f7f8fb}
aside .it .lb{display:flex;flex-direction:column;min-width:0}
aside .it .tu{display:flex;align-items:center;gap:5px;margin-top:2px;font-size:11px;font-weight:400;color:#7a849c}
.dot{display:inline-block;flex:0 0 auto;width:7px;height:7px;border-radius:50%;background:#b8bfcd}
.dot.d-ok{background:#1f9d63}.dot.d-warn{background:#e0a100}.dot.d-old{background:#d64545}.dot.d-none{background:#b8bfcd}
aside .it.an{display:none}
aside .ft{margin-top:auto;padding:12px 14px;border-top:1px solid #e6e9f1}
aside .ft a{display:block;color:#4a5675;text-decoration:none;font-size:13px;padding:3px 0}
aside .ft a:hover{color:#16123F}
aside .ft .ftt{font-size:11px;font-weight:700;letter-spacing:.04em;color:#7a849c;margin-bottom:4px}
aside .ft:empty{display:none}
/* Collapsed bar (item 2): no longer an empty strip — one initials tile + freshness dot per report,
   hover shows the name (title), a click switches report at once without expanding the menu. */
body.thu aside{width:58px;flex:0 0 58px}
body.thu aside .hd{padding:13px 10px;border-bottom-color:transparent;justify-content:center}
body.thu aside .hd .tt,body.thu aside .kyhop,body.thu aside .tim,body.thu aside .ft{display:none}
body.thu aside .gr{display:block;height:1px;min-height:0;padding:0;margin:6px 12px;background:#e0e4ec;border:0;overflow:hidden;color:transparent;pointer-events:none}
body.thu aside .ds[hidden]{display:block}
body.thu aside .it{justify-content:center;padding:5px 0;border-left-width:0}
body.thu aside .it.on{background:none}
body.thu aside .it .ab{display:flex}
body.thu aside .it .lb{display:none}
main{position:relative;flex:1;min-width:0;display:flex;padding:10px 10px 10px 12px}
/* Leave a gutter between the menu and the report: flush against the navy edge, the report's number tables
   look like part of the menu and the eye cannot separate the two areas. */
iframe{flex:1;width:100%;height:100%;border:0;border-radius:8px;background:#fff;box-shadow:0 1px 3px rgba(16,32,64,.10)}
#dangTai{position:absolute;inset:10px 10px 10px 12px;z-index:2;display:flex;align-items:center;justify-content:center;background:#fff;border-radius:8px;text-align:center}
#dangTai .sp{width:34px;height:34px;margin:0 auto 14px;border:3px solid #dce5f5;border-top-color:#4e8cff;border-radius:50%;animation:quay .9s linear infinite}
#dangTai p{margin:0 0 6px;font-size:15px;font-weight:600;color:#16233b}
#dangTai small{color:#6b7a99;font-size:12px}
@keyframes quay{to{transform:rotate(360deg)}}
#loiKhung,main>noscript{flex:1;display:flex;align-items:center;justify-content:center;padding:24px}
#loiKhung[hidden]{display:none}
.hop{max-width:430px;text-align:center}
.hop b{display:block;font-size:17px;margin-bottom:10px}
.hop p{margin:0 0 16px;font-size:14px;line-height:1.55;color:#4a5878}
.hop .nho{margin:14px 0 0;font-size:12px;color:#8793ad}
.hop .mo{display:inline-block;padding:10px 18px;background:#13234d;color:#fff;border-radius:6px;text-decoration:none;font-size:14px;font-weight:600}
.hop .mo:hover{background:#1c3268}
.mobar{display:none}
#nenMenu{display:none}
/* Phones: the menu NO LONGER stacks above the report. The old way gave it 40vh — measured
   on a 375×812 screen that is 325px, leaving the iframe 467px and the number tables squeezed to 312px. Now it is a
   drawer that slides out over the report, which keeps its full height; at the top there is only a 52px bar. */
@media(max-width:720px){
  body{display:block}
  .mobar{display:flex;align-items:center;gap:6px;height:52px;padding:0 6px;background:#16123F;color:#fff}
  .mobar b{flex:1;min-width:0;font-size:14px;font-weight:600;line-height:1.25;max-height:36px;overflow:hidden}
  .mobtn{flex:0 0 auto;width:44px;height:44px;border:0;border-radius:8px;background:none;color:#fff;font-size:20px;line-height:1;cursor:pointer}
  .mobtn:active{background:rgba(255,255,255,.16)}
  main{height:calc(100% - 52px);padding:8px}
  aside{position:fixed;top:0;left:0;bottom:0;width:min(86vw,300px);flex:0 0 auto;z-index:40;transform:translateX(-100%);transition:transform .18s ease;box-shadow:6px 0 28px rgba(5,12,30,.45)}
  body:not(.thu) aside{transform:none}
  body.thu aside{width:min(86vw,300px)}
  /* A closed drawer must keep its contents so they show immediately when it slides out — undo all the
     hiding rules of the 46px desktop bar. */
  body.thu aside .hd{padding:13px 10px 12px 14px;border-bottom-color:#e6e9f1}
  body.thu aside .hd .tt,body.thu aside nav,body.thu aside .ft,body.thu aside .kyhop,body.thu aside .tim{display:block}
  body.thu aside .gr{display:flex;height:auto;padding:9px 14px 8px;margin-top:6px;background:#eef1f6;color:#4a5675;pointer-events:auto}
  body.thu aside .it{justify-content:flex-start;padding:12px 14px;border-left-width:3px}
  body.thu aside .it .ab{display:none}
  body.thu aside .it .lb{display:flex}
  #nenMenu{display:block;position:fixed;inset:0;z-index:35;background:rgba(6,12,28,.55);border:0}
  body.thu #nenMenu{display:none}
  /* Touch targets: the recommended size for touch screens is 44px. */
  aside .it{min-height:44px;padding:12px 16px}
  aside .gr{min-height:44px;align-items:center}
  aside .kyhop select{min-height:44px;font-size:16px}
  #nutThu{width:44px;height:44px;font-size:18px}
}</style></head><body>
<div class="mobar">
  <button class="mobtn" id="nutMo" type="button" aria-label="Open menu" aria-expanded="false" aria-controls="menuBo">&#9776;</button>
  <b>${esc(titleOf(picked))}</b>
</div>
<div id="nenMenu"></div>
<aside id="menuBo">
  <div class="hd">
    <div class="tt"><b>${esc(set.ten || mSet[1])}</b>${set.moTa ? `<span>${esc(set.moTa)}</span>` : ''}</div>
    <button class="nut" id="nutThu" type="button" aria-expanded="true">«</button>
  </div>
  ${periodBox}
  ${showSearch ? '<div class="tim"><input id="timBc" type="search" placeholder="Find a report…" aria-label="Find a report" autocomplete="off"></div>' : ''}
  <nav>${menu}</nav>
  <div class="ft">${menuFoot}</div>
</aside>
<main>
  <iframe id="khung" data-src="${esc(src)}" title="${esc(titleOf(picked))}"></iframe>
  <div id="dangTai"><div>
    <div class="sp"></div>
    <p>Loading report…</p>
    <small>The first load can take up to one minute.</small>
  </div></div>
  <div id="loiKhung" hidden><div class="hop">
    <b>${esc(titleOf(picked))}</b>
    <p>This report cannot be displayed here. Open it in a new tab.</p>
    <a class="mo" href="${esc(src)}" target="_blank" rel="noopener">Open in new tab</a>
  </div></div>
  <noscript><div class="hop"><a class="mo" href="${esc(src)}">Open report</a></div></noscript>
</main>
<script>
(function () {
  // Changing period: keep the path AS IS (so it is still the report being viewed), only change the parameter.
  var sel = document.getElementById('ky');
  if (!sel) return;
  sel.addEventListener('change', function () {
    location.href = location.pathname + (this.value ? '?period=' + encodeURIComponent(this.value) : '');
  });
})();
(function () {
  // Menu collapse / expand button. Reports are very wide, so sometimes they need the full width;
  // remember the choice in localStorage so people who like it collapsed do not have to collapse it every time they open the workspace.
  var button = document.getElementById('nutThu');
  var openButton = document.getElementById('nutMo');
  var backdrop = document.getElementById('nenMenu');
  var STORE_KEY = 'dixi-bo-thu';
  var NARROW = 900;        // below this the sidebar takes nearly 30% of the width and the report toolbar wraps
  var DT = 720;         // below this the sidebar is a DRAWER, not a column
  var ownChoice = null;    // null = the user has NOT chosen yet, follow the window width
  function isPhone() { return window.innerWidth <= DT; }
  function setFolded(folded) {
    document.body.classList.toggle('thu', folded);
    button.textContent = folded ? '»' : '«';
    button.title = folded ? 'Open menu' : 'Collapse menu';
    button.setAttribute('aria-label', button.title);
    button.setAttribute('aria-expanded', folded ? 'false' : 'true');
    if (openButton) openButton.setAttribute('aria-expanded', folded ? 'false' : 'true');
  }
  // Once the user has clicked, RESPECT that choice, even when the window is resized.
  // If they never clicked, follow the width: on narrow screens the menu opens already collapsed.
  try { var savedFold = localStorage.getItem(STORE_KEY); if (savedFold === '0' || savedFold === '1') ownChoice = savedFold === '1'; } catch (e) { /* ignore */ }
  // On phones the drawer is ALWAYS closed when the page opens, even if the user left the menu open
  // on desktop: a choice made on a 1600px screen must not cover the report on a 375px screen.
  function followScreen() { setFolded(isPhone() ? true : (ownChoice === null ? window.innerWidth < NARROW : ownChoice)); }
  followScreen();
  function toggle() {
    var folded = !document.body.classList.contains('thu');
    setFolded(folded);
    if (isPhone()) return;   // closing / opening on a phone only applies to this view
    ownChoice = folded;
    try { localStorage.setItem(STORE_KEY, folded ? '1' : '0'); } catch (e) { /* storage blocked, fine */ }
  }
  button.addEventListener('click', toggle);
  if (openButton) openButton.addEventListener('click', toggle);
  if (backdrop) backdrop.addEventListener('click', function () { setFolded(true); });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && isPhone() && !document.body.classList.contains('thu')) setFolded(true);
  });
  var wasPhone = isPhone();
  window.addEventListener('resize', function () {
    var isPhoneNow = isPhone();
    if (isPhoneNow !== wasPhone) { wasPhone = isPhoneNow; return followScreen(); }   // mode changed, re-layout
    if (!isPhoneNow && ownChoice === null) followScreen();
  });
})();
(function () {
  // Report search box (UI review 12.12.2026, item 5) — shown only when the workspace has more than 6 reports.
  var o = document.getElementById('timBc');
  if (!o) return;
  o.addEventListener('input', function () {
    var q = o.value.trim().toLowerCase();
    var ns = document.querySelectorAll('aside nav .gr');
    var its = document.querySelectorAll('aside nav .it');
    for (var i = 0; i < its.length; i++) {
      var nm = (its[i].querySelector('.nm') || its[i]).textContent.toLowerCase();
      its[i].classList.toggle('an', !!q && nm.indexOf(q) < 0);
    }
    for (var j = 0; j < ns.length; j++) {
      var ds = document.getElementById(ns[j].getAttribute('aria-controls'));
      if (!ds) continue;
      var left = ds.querySelectorAll('.it:not(.an)').length;
      ns[j].style.display = q && !left ? 'none' : '';
      if (q) ds.hidden = !left; else ds.hidden = ns[j].getAttribute('aria-expanded') === 'false';
    }
  });
})();
(function () {
  // Collapse / expand each report group. Multi-group workspaces make the menu taller than the screen, needing a scroll to
  // see the lower groups. Remember the choice PER WORKSPACE: collapsing a group in one workspace does not affect another.
  var STORE_KEY = 'dixi-nhom-thu.' + ${JSON.stringify(mSet[1])};
  var savedFold = {};
  try { var t = JSON.parse(localStorage.getItem(STORE_KEY) || '{}'); if (t && typeof t === 'object') savedFold = t; } catch (e) { /* ignore */ }
  var ns = document.querySelectorAll('aside nav .gr');
  for (var i = 0; i < ns.length; i++) (function (button) {
    var ds = document.getElementById(button.getAttribute('aria-controls'));
    var groupName = button.getAttribute('data-gr');
    function setFolded(folded) {
      button.setAttribute('aria-expanded', folded ? 'false' : 'true');
      button.title = folded ? 'Expand group' : 'Collapse group';
      if (ds) ds.hidden = !!folded;
    }
    // The group containing the report BEING VIEWED is always open: collapsing it would make the viewer lose track of where they are.
    setFolded(button.getAttribute('data-dangmo') ? false : savedFold[groupName] === 1);
    button.addEventListener('click', function () {
      var folded = button.getAttribute('aria-expanded') === 'true';   // open -> click collapses
      setFolded(folded);
      savedFold[groupName] = folded ? 1 : 0;
      try { localStorage.setItem(STORE_KEY, JSON.stringify(savedFold)); } catch (e) { /* ignore */ }
    });
  })(ns[i]);
})();
(function () {
  // The public gateway sets CSP 'frame-ancestors none', which blocks ALL framing, even
  // a page framing a page of its own (measured 30.11.2026); a gateway that sets 'self' lets the iframe
  // work normally. Here we DETECT it from THIS page's own headers instead of hardcoding the
  // domain: once the CSP is relaxed this block turns itself off, no code change needed.
  // That is also why src is assigned AFTER detection — framing first and being blocked afterwards wastes tens of MB of download.
  var k = document.getElementById('khung');
  var src = k.getAttribute('data-src');
  // Remove the waiting panel once the report has loaded. The report builds its own overlay while
  // decompressing, so handing over at exactly this moment is seamless, with no flash of white background.
  function endWait() { var d = document.getElementById('dangTai'); if (d && d.parentNode) d.parentNode.removeChild(d); }
  function embed() { k.addEventListener('load', endWait); k.src = src; }
  function openDirect() {
    endWait();
    if (k.parentNode) k.parentNode.removeChild(k);
    var errorBox = document.getElementById('loiKhung');
    if (errorBox) errorBox.hidden = false;
    var ds = document.querySelectorAll('aside .it');   // the menu becomes a launcher: open directly, in a new tab
    for (var i = 0; i < ds.length; i++) {
      var t = ds[i].getAttribute('data-thang');
      if (!t) continue;
      ds[i].setAttribute('href', t);
      ds[i].setAttribute('target', '_blank');
      ds[i].setAttribute('rel', 'noopener');
    }
  }
  try {
    fetch(location.href, { cache: 'no-store' }).then(function (r) {
      var csp = (r.headers.get('content-security-policy') || '').toLowerCase();
      var m = /frame-ancestors([^;]*)/.exec(csp);
      // No frame-ancestors declared, or 'self' / '*' already allowed → can be framed.
      if (!m || m[1].indexOf("'self'") >= 0 || m[1].indexOf('*') >= 0) embed();
      else openDirect();
    }).catch(embed);     // if detection fails, frame it anyway and let the browser sort it out
  } catch (e) { embed(); }
})();
${rowsbridge.SCRIPT}
</script>
</body></html>`);
  }

  return workspacePage;
};
