// cockpit-core/page.ts — the HTML of the cockpit page. Its styles and browser code: cockpit-ui/, one file per screen.

import type { User } from '../types/core.js';
import branding = require('../system/branding.js');
import { fitCss, TIP_JS } from '../system/dixi-ui.js';
import runtimes = require('../reports/runtimes.js');
import TZ = require('../lib/tz.js');
import { CSS, CLIENT } from '../cockpit-ui/index.js';
import { ICONS, COLORS } from '../lib/appicons.js';
import bought = require('../builder/bought.js');
import { ORG_, EMAIL_OK_SRC, DOMAIN_OK_SRC, EXAMPLE_DOMAIN, DOMAIN_TEN } from './access.js';

// The cockpit page reads these values via window.DIXI_CFG (cockpit-ui/ is static code, cannot interpolate).
// Sign out button (12.12.2026): sign-in is handled by the proxy in front, so sign-out is also a proxy address
// — oauth2-proxy: «/oauth2/sign_out?rd=/». If not set, the account menu keeps the «close the browser» sentence.
const LOGOUT_URL = String(process.env.DIXI_LOGOUT_URL || '').trim().replace(/[<>"'`\s]/g, '').slice(0, 300);
// Sign-in link for guests (14.12.2026): one address serves guests and signed-in people alike; a guest who
// signs in comes back to the same page with more functions. oauth2-proxy: «/oauth2/start?rd=/app/». Empty = no button.
const LOGIN_URL = String(process.env.DIXI_LOGIN_URL || '').trim().replace(/[<>"'`\s]/g, '').slice(0, 300);
// Live demo: the locked pages invite a guest to «Get a free admin copy» — only where this
// install offers trial copies (the try container shares DIXI_TRY_SECRET; DIXI_TRY_URL overrides). A customer's own guest page says «Sign in» instead.
const TRY_URL = String(process.env.DIXI_TRY_URL || (process.env.DIXI_TRY_SECRET ? '../try/' : '')).trim().replace(/[<>"'`\s]/g, '').slice(0, 300);
// The product's public website (17.12.2026), set only on Dixi's own instance (DIXI_SITE_URL=https://usedixi.com): the
// top-left logo links to it and the account menu lists its Terms, Privacy and Security pages. Empty on a
// customer's install: their readers have no use for our website.
const SITE_URL = (/^https?:\/\/[^\s<>"'`]+$/.test(String(process.env.DIXI_SITE_URL || '').trim()) ? String(process.env.DIXI_SITE_URL).trim() : '').replace(/\/+$/, '').slice(0, 200);
// Signed in through Dixi's own sign-in page (signin.js, user.via = form | sso): Sign out goes to _signout unless DIXI_LOGOUT_URL says otherwise.
const DIXI_CFG_JSON = (user: User) => JSON.stringify({ tzName: TZ.name(), org: ORG_(), emailOk: EMAIL_OK_SRC, domainOk: DOMAIN_OK_SRC, viDu: EXAMPLE_DOMAIN, domains: DOMAIN_TEN, logout: LOGOUT_URL || (user && user.via ? '_signout' : ''), login: LOGIN_URL, tryUrl: TRY_URL, site: SITE_URL, appIcons: ICONS, appColors: COLORS })
  .replace(/</g, '\\u003c');

function page(user: User) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${branding.name()}${branding.sub() ? ' ' + branding.sub() : ''}</title>${branding.faviconTag()}<style>html{-webkit-text-size-adjust:100%;text-size-adjust:100%}${CSS}${fitCss('table.t.fit', 1100, 600)}${branding.appCss()}</style><script src="_i18n.js"></script></head><body>
<header>
  <button class="burger" id="burger" aria-label="Menu">&#9776;</button>
  ${SITE_URL ? `<a class="logo" href="${SITE_URL}/" target="_top" title="Dixi home">${branding.logoHtml()}</a>` : `<div class="logo">${branding.logoHtml()}</div>`}
  <div class="search"><input id="q" type="search" aria-label="Search the Library" placeholder="Search by name, code or topic  (press /)"></div>
  <a class="btn primary" id="signIn" href="#" target="_top" style="display:none" title="Sign in to edit and manage reports">Sign in</a>
  <a class="help-l" id="helpLink" href="help/" target="_blank" rel="noopener" title="Guide to this page" aria-label="Guide to this page">?</a>
  <button class="avatar" id="avatar" title="Account"></button>
</header>
<div class="menu" id="meMenu"></div>
<div id="runs"></div>
<div class="app">
  <nav id="nav"></nav>
  <main>
    <div class="lic-note net" id="netNote" role="status" hidden></div>
    <div class="lic-note" id="licNote" role="status" hidden></div>
    <section class="view on" data-view="catalog">
      <div class="toolbar cat">
        <div class="cat-l"><h1 id="catTitle">Library</h1><span class="seg" id="catTabs" role="group" aria-label="Library" hidden></span></div>
        <span class="sub" id="catSub"></span>
        <div class="cat-r">
          <div class="more" id="catFilter"><button class="btn" data-more="filter" id="filterBtn" aria-expanded="false">Filter</button>
            <div class="more-menu flt" id="mm-filter" role="group" aria-label="Filter">
              <label id="topicRow">Topic<select class="sel" id="topicSel"><option value="">All topics</option></select></label>
              <label>Group by<select class="sel" id="nhomTheo">
                <option value="">No grouping</option>
                <option value="topic">Topic</option>
                <option value="lich">Schedule</option>
                <option value="chu">Owner</option>
                <option value="tuoi">Freshness</option>
              </select></label>
              <label>Sort by<select class="sel" id="sort"><option value="attention">Needs attention first</option><option value="fresh">Recently refreshed first</option><option value="stale">Oldest data first</option><option value="name">Name A–Z</option><option value="id">Code A–Z</option></select></label>
              <button type="button" id="filterReset">Reset</button></div></div>
          <div class="more" id="catAdd" style="display:none"><button class="btn primary" data-more="add" aria-expanded="false">＋ Add</button>
            <div class="more-menu" id="mm-add">
              <button type="button" data-new="ai" id="aiOpen" title="Build a report with Claude, ChatGPT, Gemini or another AI assistant">Build with AI</button>
              <button type="button" data-new="report" data-addrep>Report</button>
              <button type="button" data-new="app" data-addrep="app">App</button>
              <a data-new="dash" href="builder/">Dashboard</a></div></div>
          <div class="more" id="catMore" style="display:none"><button class="btn" data-more="cat" title="More actions" aria-label="More actions for the report list">⋯</button>
            <div class="more-menu" id="mm-cat"><button id="syncBtn" title="Reload reports from storage">⟲ Sync from storage</button></div></div>
        </div>
      </div>
      <div class="tabs cat-st" id="catStates" role="group" aria-label="Published or drafts" hidden></div>
      <div id="askCard"></div>
      <div id="startCard"></div>
      <div class="list" id="list"><div class="empty">Loading…</div></div>
    </section>

    <section class="view" data-view="mine">
      <div class="toolbar"><h1>My reports</h1><span class="sub">Reports you can manage</span><span class="spacer"></span>
        <button class="btn" data-addrep>＋ Add report</button></div>
      <div class="list" id="mineList"></div>
      <p class="note" id="mineNote" style="margin-top:12px"></p>
    </section>

    <section class="view" data-view="people">
      <div class="toolbar"><h1>Access</h1><span class="seg" data-ptabs role="group" aria-label="Access"></span><span class="sub" id="pplSub"></span><span class="spacer"></span></div>
      <div id="pplWrap"><div class="empty">Loading…</div></div>
    </section>

    <section class="view" data-view="acl">
      <div class="toolbar"><h1>Access</h1><span class="seg" data-ptabs role="group" aria-label="Access"></span><span class="sub">Report access list</span><span class="spacer"></span>
        <a class="btn" href="_acl_export">Download access file</a></div>
      <div id="aclGroups"></div>
      <div id="aclReports"></div>
    </section>

    <section class="view" data-view="scopes">
      <div class="toolbar"><h1>Access</h1><span class="seg" data-ptabs role="group" aria-label="Access"></span><span class="sub">Who sees which rows, for all reports</span><span class="spacer"></span></div>
      <div id="scopesWrap"></div>
    </section>

    <section class="view" data-view="nhom">
      <div class="toolbar"><h1>Access</h1><span class="seg" data-ptabs role="group" aria-label="Access"></span><span class="sub">Grant access to multiple people at once</span><span class="spacer"></span>
        <button class="btn primary" id="nhomMoi">＋ New group</button></div>
      <div id="nhomWrap"></div>
    </section>

    <section class="view" data-view="bo">
      <div class="toolbar"><h1>Workspaces</h1><span class="sub" id="boSub"></span><span class="spacer"></span>
        <button class="btn primary" id="boMoi" style="display:none">＋ New workspace</button></div>
      <div class="list" id="boWrap"></div>
    </section>

    <section class="view" data-view="metrics">
      <div class="toolbar"><h1>Catalog</h1><span class="sub">Metric definitions, the tables used by each report, and the company handbook</span><span class="spacer"></span></div>
      <div id="ctWrap"></div>
    </section>

    <section class="view" data-view="charts">
      <div class="toolbar"><h1>Chart gallery</h1><span class="sub">Find the chart that fits your question</span><span class="spacer"></span></div>
      <div id="clWrap"></div>
    </section>

    <section class="view" data-view="explore">
      <div class="toolbar"><h1>Explore</h1><span class="sub">Build views, verify figures and inspect rows</span><span class="spacer"></span></div>
      <div id="exWrap"></div>
    </section>

    <section class="view" data-view="lock">
      <div class="toolbar"><h1 id="lockTitle">Locked</h1><span class="seg" data-ptabs role="group" aria-label="Tabs"></span><span class="sub">Locked in the live demo</span><span class="spacer"></span></div>
      <div id="lockWrap"></div>
    </section>

    <section class="view" data-view="trash">
      <div class="toolbar"><h1>Trash</h1><span class="sub">Deleted items are permanently erased after 30 days</span><span class="spacer"></span></div>
      <div id="trashWrap"></div>
    </section>

    <section class="view" data-view="usage">
      <div class="toolbar"><h1>Health</h1><span class="seg" data-ptabs role="group" aria-label="Health"></span><span class="sub">Views and data refreshes</span><span class="spacer"></span>
        <span class="seg" id="usageDays" role="group" aria-label="Period"><button data-ud="7">7 days</button><button data-ud="30" aria-pressed="true">30 days</button><button data-ud="90">90 days</button></span>
        <button class="btn" id="usageReload">Reload</button></div>
      <div id="usageWrap"><div class="empty">Loading…</div></div>
    </section>

    <section class="view" data-view="lich">
      <div class="toolbar"><h1>Schedules</h1><span class="seg" data-ptabs role="group" aria-label="Schedules"></span>
        <span class="spacer"></span><button class="btn" id="lichReload">Reload</button></div>
      <div id="lichWrap"><div class="empty">Loading…</div></div>
    </section>

    <section class="view" data-view="account">
      <div class="toolbar"><h1>Account</h1><span class="spacer"></span></div>
      <div id="accWrap" style="max-width:720px"></div>
    </section>

    <section class="view" data-view="admins">
      <div class="toolbar"><h1>Access</h1><span class="seg" data-ptabs role="group" aria-label="Access"></span><span class="sub">Admins have full access to Dixi</span><span class="spacer"></span></div>
      <div id="admWrap"></div>
    </section>

    <section class="view" data-view="settings">
      <div class="toolbar"><h1>Settings</h1><span class="spacer"></span></div>
      <div id="setWrap"></div>
      <div class="card" id="aiWrap"></div>
      <div class="card" id="mapWrap"></div>
      <div class="card" id="brWrap"></div>
      <div class="card" id="dsWrap" hidden></div>
    </section>

    <section class="view khung" data-view="conn"><iframe class="khung-f" data-src="connections" title="Connections"></iframe></section>
    <section class="view khung" data-view="tele"><div class="toolbar"><h1>Schedules</h1><span class="seg" data-ptabs role="group" aria-label="Schedules"></span><span class="sub">Report delivery · Telegram, Slack, Microsoft Teams</span></div><iframe class="khung-f" data-src="telegram" title="Channels"></iframe></section>
    <section class="view khung" data-view="shares"><div class="toolbar"><h1>Access</h1><span class="seg" data-ptabs role="group" aria-label="Access"></span><span class="sub">For people without a Dixi account</span></div><iframe class="khung-f" data-src="shares" title="Share links"></iframe></section>
    <section class="view khung" data-view="health"><div class="toolbar"><h1>Health</h1><span class="seg" data-ptabs role="group" aria-label="Health"></span><span class="sub">System and data status</span></div><iframe class="khung-f" data-src="health" title="Health"></iframe></section>
    <section class="view khung" data-view="entry"><iframe class="khung-f" data-src="entry" title="Data entry"></iframe></section>

  </main>
</div>
<div class="scrim" id="scrim"></div>
<aside class="drawer" id="drawer" aria-hidden="true">
  <div class="d-head">
    <div class="d-top">
      <button class="x-btn" id="dFull" title="Full screen" aria-label="Full screen" aria-pressed="false" hidden>⤢</button>
      <div class="more"><button class="x-btn" data-more="drawer" title="More" aria-label="More actions">⋯</button><div class="more-menu" id="mm-drawer"></div></div>
      <button class="x-btn" data-close title="Close" aria-label="Close">&times;</button>
    </div>
    <h2><span id="dTitle"></span><span class="rid" id="dId"></span><span id="dState"></span></h2>
    <div class="note" id="dSub"></div>
    <div class="tabs" role="tablist">
      <button class="tab" data-tab="data" aria-selected="true">Overview</button>
      <button class="tab" data-tab="acl"><span>Sharing</span><span class="tab-n" id="tabAclN" hidden></span></button>
      <button class="tab" data-tab="sched">Schedule</button>
      <button class="tab" data-tab="model">Data</button>
      <button class="tab" data-tab="act" id="tabAct">Activity</button>
      <button class="tab" data-tab="hist">History</button>
    </div>
  </div>
  <div class="d-body">
    <section class="pane on" data-pane="data" id="paneData"></section>
    <section class="pane" data-pane="hist" id="paneVer"></section>
    <section class="pane" data-pane="model" id="paneModel"></section>
    <section class="pane" data-pane="sched" id="paneSched"></section>
    <section class="pane" data-pane="acl" id="paneAcl"></section>
    <section class="pane" data-pane="hist" id="paneLog"></section>
    <section class="pane" data-pane="act" id="paneAct"></section>
  </div>
</aside>
<div class="ar-scrim" id="ar" role="dialog" aria-modal="true" aria-labelledby="arTitle">
  <div class="ar-box">
    <div class="ar-head">
      <button class="ar-back" type="button" aria-label="Back" data-ar="back"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 18l-6-6 6-6"/></svg></button>
      <div style="flex:1"><h3 id="arTitle">Add report</h3><p id="arSub">Select how the report is produced</p></div>
      <button class="ar-x" type="button" aria-label="Close" data-ar="close">✕</button>
    </div>
    <div class="ar-body">
      <div class="ar-pane on" data-p="choose">
        <div class="ar-opts">
          <button class="ar-opt" type="button" data-ar="pick" data-kind="file">
            <span class="ar-ico"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M12 18v-6M9 15l3-3 3 3"/></svg></span>
            <span><b>Upload a finished report</b><span class="d">For a completed .html file. The app displays it without changes.</span><span class="tag">Update by uploading a new file</span></span>
            <svg class="ar-chev" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M9 6l6 6-6 6"/></svg>
          </button>
          <button class="ar-opt" type="button" data-ar="pick" data-kind="pkg">
            <span class="ar-ico"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 8l-9-5-9 5 9 5 9-5z"/><path d="M3 8v8l9 5 9-5V8M12 13v8"/></svg></span>
            <span><b>Refresh from a data source</b><span class="d">Upload a report package (spec.json + SQL). The app queries your data sources and refreshes on a schedule.</span><span class="tag">Refreshes automatically</span></span>
            <svg class="ar-chev" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M9 6l6 6-6 6"/></svg>
          </button>
          <button class="ar-opt" type="button" data-ar="move">
            <span class="ar-ico"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h13l-3-3M20 17H7l3 3"/></svg></span>
            <span><b>Move from another tool</b><span class="d">Rebuild a report from Power BI, Tableau, Looker or Excel with AI, and compare every number with the old one.</span><span class="tag">Published only when the numbers are accounted for</span></span>
            <svg class="ar-chev" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M9 6l6 6-6 6"/></svg>
          </button>${bought.offered(user) ? `
          <button class="ar-opt" type="button" data-ar="bought">
            <span class="ar-ico"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 5h16v5a2 2 0 0 0 0 4v5H4v-5a2 2 0 0 0 0-4z"/><path d="M14 5v14"/></svg></span>
            <span><b>Add a template I bought</b><span class="d">Enter the code from your order on usedixi.com/templates.</span><span class="tag">Calls usedixi.com only when you press a button</span></span>
            <svg class="ar-chev" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M9 6l6 6-6 6"/></svg>
          </button>` : ''}
        </div>
      </div>${bought.offered(user) ? `
      <div class="ar-pane" data-p="bought">
        <div class="ar-row">
          <div class="ar-f"><label for="bgMail">E-mail address you bought with</label><input type="text" inputmode="email" id="bgMail" maxlength="200" autocomplete="off" spellcheck="false"></div>
          <div class="ar-f"><label for="bgCode">Code from the order</label><input type="text" id="bgCode" maxlength="40" autocomplete="off" spellcheck="false" placeholder="7K4M-92QX-3FTB-W8HC"></div>
        </div>
        <p class="note">This sends the e-mail address and the code to usedixi.com, and nothing else. Dixi does not call it again until you press one of the buttons here. A dashboard comes to Dashboard builder. An HTML report waits in the Library, under Drafts.</p>
        <p><button class="ar-btn pri" type="button" data-bg="add">Add the template</button></p>
        <div id="bgMsg" class="note" role="status" aria-live="polite"></div>
        <div id="bgList"></div>
      </div>` : ''}
      <div class="ar-pane" data-p="form">
        <div class="ar-row">
          <div class="ar-f ar-id" id="fId"><label for="arId" id="arIdL">Report code</label>
            <input type="text" id="arId" placeholder="e.g. PNL-MONTHLY" autocomplete="off" maxlength="32">
            <div class="h" id="arIdH">Letters, digits and hyphens. Cannot be changed after creation.</div></div>
          <div class="ar-f" id="fName"><label for="arName">Display name</label>
            <input type="text" id="arName" placeholder="e.g. Weekly sales review"></div>
        </div>
        <div data-k="file">
          <div class="ar-f" id="fPeriod"><label for="arPeriod">Data period</label><input type="date" id="arPeriod">
            <div class="h">The date of the data. For a monthly report, select the first day of the month.</div></div>
          <div class="ar-f"><label id="arFileL">Report file</label>
            <div class="fp" data-accept=".html,.htm" data-max-mb="60">
              <input type="file" id="arFile1" accept=".html,.htm">
              <label class="fp-zone" for="arFile1">
                <span class="fp-ico"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 16V4M7 9l5-5 5 5"/><path d="M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3"/></svg></span>
                <span class="fp-txt"><b>Choose .html file</b> or drop it here<span class="fp-hint">Up to 60 MB</span></span>
              </label><div class="fp-err"></div>
            </div></div>
        </div>
        <div data-k="pkg">
          <div class="ar-note"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><path d="M12 8v4M12 16h.01"/></svg>
            <div>The app reads data with a <b>service account</b>. It needs read access to every table this report uses.</div></div>
          <div class="ar-f"><label>Report package</label>
            <div class="fp" data-accept=".zip" data-max-mb="50" data-dir="arFile3">
              <input type="file" id="arFile2" accept=".zip">
              <input type="file" id="arFile3" webkitdirectory directory multiple>
              <label class="fp-zone" for="arFile2">
                <span class="fp-ico"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7a2 2 0 0 1 2-2h4l2 2h6a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z"/></svg></span>
                <span class="fp-txt"><b>Choose .zip package</b> or drop it here<span class="fp-hint">Or <b class="ar-dir">select a folder</b> if the package is not compressed</span></span>
              </label><div class="fp-err"></div>
            </div></div>
          <div class="ar-f" id="fNote"><label for="arNote">Change description</label>
            <input type="text" id="arNote" maxlength="300" autocomplete="off" placeholder="e.g. Add net revenue column">
            <div class="h">Required.</div></div>
          <details class="ar-tech"><summary>Package requirements</summary>
            <p>The package must contain <code>spec.json</code> and <code>queries/</code>. A page in <code>builder/</code> is optional. After upload, review the private <b>preview</b>, then click <b>Publish</b>.</p></details>
        </div>
      </div>
    </div>
    <div class="ar-foot">
      <span class="sp" id="arStep">Step 1/2</span>
      <button class="ar-btn" type="button" data-ar="close">Cancel</button>
      <button class="ar-btn pri" type="button" id="arOk" style="display:none" disabled>Add report</button>
    </div>
  </div>
</div>
<div class="modal" id="modal"><div class="box" id="mBox" role="dialog" aria-modal="true"></div></div>
<div id="toast"></div>
<script>window.DIXI_CFG=${DIXI_CFG_JSON(user)};${TZ.CLIENT}</script>
<script src="_rls.client.js"></script>
<script src="_models/sqltext.js"></script>
<script src="_models/sql-editor.js"></script>
<script src="_scopes.client.js"></script>
<script src="_explore.client.js"></script>
<script src="_models/engine.js"></script>
<script src="_models/look.js"></script>
<script src="_models/time.js"></script>
<script src="_models/style.js"></script>
<script src="_models/marks.js"></script>
<script src="_models/steps.js"></script>
<script src="_models/cohort.js"></script>
<script src="_models/cohortchart.js"></script>
<script src="_models/timeline.js"></script>
<script src="_models/trend.js"></script>
<script src="_models/forecast.js"></script>
<script src="_models/viz.js"></script>
<script src="_models/png.js"></script>
<script src="_models/view.js"></script>
<script src="_models/params.js"></script>
<script src="_models/ask.js"></script>
<script src="_models/values.js"></script>
<script src="_models/facts.js"></script>
<script src="_models/manage.js"></script>
<script src="_models/calc.js"></script>
<script src="_models/paramdialog.js"></script>
<script src="_models/groups.js"></script>
<script src="_models/analyses.js"></script>
<script src="_models/select.js"></script>
<script src="_models/pick.js"></script>
<script src="_models/spots.js"></script>
<script src="_models/canvas.js"></script>
<script src="_email.client.js"></script>
<script src="_alerts.client.js"></script>
<script src="_assistant.settings.js"></script>
<script src="_maps.client.js"></script>
<script src="_compare.project.js"></script>
<script src="_compare.client.js"></script>
<script src="_sources.client.js"></script>
<script src="_handbook.client.js"></script>
<script src="_dbt.client.js"></script>
<script src="_references.client.js"></script>
<script src="_catalog.client.js"></script>
<script src="_charts.client.js"></script>
<script src="_ai.client.js"></script>
<script>${TIP_JS}${runtimes.CLIENT}</script>
<script>${CLIENT}</script>
</body></html>`;
}

export { page };
