/* The frame around the screens: menu, running builds, locked pages of the public demo. Part of the cockpit page: see index.js. */
  /** The sign-in address, with «rd=» set to the page the guest is on, so signing in comes back to it (a shared report,
   *  not the catalog). Only when the configured address already carries rd= (oauth2-proxy: /oauth2/start?rd=…). */
  function signInLink() {
    var u = String(window.DIXI_CFG.login || '');
    if (!/[?&]rd=/.test(u)) return u;
    var w = window.top === window ? window : window.top;
    var here = ''; try { here = w!.location.pathname + w!.location.search + w!.location.hash; } catch (e) { here = location.pathname; }
    return u.replace(/([?&]rd=)[^&#]*/, '$1' + encodeURIComponent(here));
  }

  function render() {
    var d = S.data; if (!d) return;
    // Initials come from the display name (Account page) if set: «Minh Tran» → MT; otherwise from the email.
    var shownName = d.me.profile && d.me.profile.name;
    var initials = shownName
      ? shownName.split(' ').filter(Boolean).map(function (w: any) { return w.charAt(0); }).join('').slice(0, 2).toUpperCase()
      : String(d.me.email || '').split('@')[0].replace(/[^a-zA-Z]/g, '').slice(0, 2).toUpperCase();
    initials = initials || 'U';
    if ($('#avatar')) $('#avatar').textContent = initials;
    // Guest + a sign-in address configured → a «Sign in» button instead of the avatar.
    var visitor = d.me.isGuest || d.me.isDemo;           // isDemo: the copy a visitor of the live demo sees as an admin (livedemo.js)
    var signInUrl = visitor && window.DIXI_CFG.login;
    // style.display, not [hidden]: .btn and .avatar set their own display, which beats the hidden attribute.
    if ($('#signIn')) { $('#signIn').style.display = signInUrl ? '' : 'none'; if (signInUrl) $('#signIn').href = signInLink(); }
    // On Dixi's own site a guest keeps the avatar too: its menu holds the links to Terms, Privacy…
    var site = window.DIXI_CFG.site;
    if ($('#avatar')) $('#avatar').style.display = signInUrl && !site ? 'none' : '';
    if ($('#meMenu')) {
      // Avatar menu (17.12.2026): who you are on top, then rows grouped by purpose — you (account, language), help, sign out —
      // one action per row, icon on the left. Sign out is a plain row at the end; Terms / Privacy / Security are small print.
      var cfg = window.DIXI_CFG, guest = !!visitor;
      var roleText = guest ? 'Live demo · view only' : d.me.isAdmin ? 'Admin'
        : (d.reports || []).some(function (r: any) { return r.canManage; }) ? 'Editor' : 'Viewer';
      var row = function (icon: string, label: string, attrs: string, cls?: string) { return '<a class="mi' + (cls ? ' ' + cls : '') + '" ' + attrs + '>' + ic(icon) + '<span>' + label + '</span></a>'; };
      var menuGroup = function (h: string) { return h ? '<div class="mg">' + h + '</div>' : ''; };
      $('#meMenu').innerHTML = '<div class="mh"><span class="mav">' + esc(initials) + '</span><div>'
          + '<b>' + esc(shownName || (guest ? 'Guest' : String(d.me.email || '').split('@')[0])) + '</b>'
          + (d.me.email && !guest ? '<div class="note mm-mail" title="' + esc(d.me.email) + '">' + esc(d.me.email) + '</div>' : '')
          + '<div class="note">' + esc(roleText) + (cfg.org ? ' · ' + esc(cfg.org) : '') + '</div></div></div>'
        + menuGroup((guest ? '' : row('person', 'Account settings', 'href="#account" data-go="account"'))
          + '<label class="mi lang-row">' + ic('globe') + '<span>Language</span><span id="langSlot"></span></label>')
        + menuGroup(row('help', 'Help & guides', 'href="help/" target="_blank" rel="noopener"')
          + row('spark', 'Release notes', 'href="help/release-notes" target="_blank" rel="noopener"')
          + '<div class="mk">Shortcuts: <kbd>/</kbd> search · <kbd>Esc</kbd> close</div>')
        + menuGroup(guest
          ? (cfg.login ? row('person', 'Sign in', 'href="' + esc(signInLink()) + '" target="_top"', 'pri') : '')
          : cfg.logout ? row('out', 'Sign out', 'href="' + esc(cfg.logout) + '" target="_top"')
          : '<div class="mk">Close the browser to sign out.</div>')
        + (site ? '<div class="mfoot">' + [['/terms', 'Terms'], ['/privacy', 'Privacy'], ['/security', 'Security']]
          .map(function (l) { return '<a href="' + esc(site + l[0]) + '" target="_blank" rel="noopener">' + l[1] + '</a>'; }).join(' · ') + '</div>' : '');
      // Language picker (dixi-i18n.js). The choice is kept in localStorage and also applies to Connections / Telegram.
      if (window.DIXI_I18N && $('#langSlot')) $('#langSlot').appendChild(window.DIXI_I18N.picker());
    }
    renderRuns();
    renderNav();
    renderCatalog();
    renderMine();
    if (S.view === 'people' && S.pplKind === 'groups') drawGroups();
    if (S.view === 'acl') drawReports();
    if (S.view === 'lich') renderSchedules();      // schedule status changes every minute, redraw on the same beat
    renderSets();                       // everyone has the Workspaces page, not only admins
    if (d.me.isAdmin) renderSettings();
    if ($('#acLink')) $('#acLink').style.display = d.env.share === false ? 'none' : '';
    if (S.view === 'trash') renderTrash();
    // First draw: the page the address stands for (navigation.js), else the start page of this person.
    if (!S.hashXong) {
      S.hashXong = true;
      // #form=<code>: a form link for signed-in colleagues — open Data entry straight on that form.
      var mf = /^#form=([a-z0-9_]+)$/.exec(location.hash);
      if (mf && (d.env.tools || {}).entry) {
        var fr = document.querySelector('[data-view="entry"] iframe'); if (fr) fr.setAttribute('src', 'entry#fill=' + mf[1]);
        go('entry', 'replace');
      }
      // From the ⓘ of a report: «See where it comes from» → the Data tab, on that number.
      else if (/^#data=/.test(location.hash)) {
        var md = /^#data=([a-z0-9-]+)(?::([a-z0-9_]+))?$/.exec(location.hash);
        if (md && rep(md[1]) && rep(md[1]).canManage) { if (window.DIXI_DATA && md[2]) window.DIXI_DATA.want(md[1], md[2]); openDrawer(md[1], 'model'); }
        else toast('You need edit access on this report.', true);
        try { history.replaceState(null, '', location.pathname + location.search); } catch (e) {}
      }
      else if (/^#activity=/.test(location.hash)) {
        var startCode = location.hash.slice(10);
        if (rep(startCode) && rep(startCode).canManage) openDrawer(startCode, 'act'); else toast('You need edit access on this report.', true);
        try { history.replaceState(null, '', location.pathname + location.search); } catch (e) {}
      }
      else if (/^#ai(=DB-\d+-v\d+)?$/.test(location.hash) && !d.me.isGuest) {   // «Build with AI», linked from the builder with the layout to draw
        openAi(location.hash.slice(4)); try { history.replaceState(null, '', location.pathname + location.search); } catch (e) {}
      } else if (/^#ai-draft=[a-z0-9-]+$/.test(location.hash) && !d.me.isGuest) {      // the draft just made in Dashboard builder
        openAi('', location.hash.slice(10)); try { history.replaceState(null, '', location.pathname + location.search); } catch (e) {}
      } else if (location.hash === '#ai-connect' && !d.me.isGuest) openConnections();
      else goToAddress('replace');
    }
  }

  function renderRuns() {
    // The Usage page only draws when opened; the «Builds in flight» table would freeze while the chip strip at
    // the top keeps moving. When a run starts or ends, redraw that page — compare by the list's SIGNATURE,
    // not by the minute, otherwise «Loading…» would flash once every minute.
    var runList = ((S.data.env || {}).dsDung || [])
      .map(function (x: any) { return x.id + '|' + x.ky + '|' + x.trangThai; }).sort().join(',');
    if (S.view === 'usage' && S._runList !== undefined && S._runList !== runList) renderUsage();
    S._runList = runList;
    var running = (S.data.reports || []).filter(function (r: any) { return r.phase === 'dang-dung' || r.phase === 'cho-dung'; });
    var runs = $('#runs');
    runs.className = running.length ? 'on' : '';
    var dd = (S.data.env || {}).dangDung;
    // Show the budget right away: seeing «2/3 · 1.078/2.200 MB» tells you why the third one has to wait.
    var runChip = dd && dd.so ? '<span class="run-chip"><b>' + dd.so + '/' + dd.tranSo + ' running</b> · '
      + dd.mb.toLocaleString('en-US') + '/' + dd.tranMb.toLocaleString('en-US') + ' MB</span>' : '';
    runs.innerHTML = runChip + running.map(function (r: any) {
      // One chip PER PERIOD. Merging two periods into one chip, you cannot tell which period Stop stops, and
      // the running time is wrong too: the two runs started at different times.
      var ds = r.chay || [];
      if (!ds.length) {           // waiting for its turn, no run record yet
        return '<span class="run-chip"><span class="spin"></span><b>' + esc(r.title) + '</b> · '
          + esc(r.phaseText) + (r.step ? ' · ' + esc(r.step.slice(0, 80)) : '') + '</span>';
      }
      return ds.map(function (l: any) {
        var minutes = l.startedAt ? Math.round((Date.now() - l.startedAt) / 60000) : 0;
        return '<span class="run-chip"><span class="spin"></span><b>' + esc(r.title) + '</b>'
          + ' <span class="ky">' + esc(fmtDM(l.ky)) + '</span>'
          + (l.startedAt ? ' · ' + minutes + ' min' : '')
          + (l.step ? ' · ' + esc(String(l.step).slice(0, 60)) : '')
          + (r.canManage
            ? '<button class="run-stop" type="button" data-stop="' + esc(r.id) + '"'
              + ' data-stopky="' + esc(l.ky) + '" title="Stop this run"'
              + ' aria-label="Stop run ' + esc(r.title) + ' ' + esc(fmtDM(l.ky)) + '">■</button>'
            : '')
          + '</span>';
      }).join('');
    }).join('');
  }

  /** One menu item, several pages: they are tabs of each other. The key is the item, its first tab the person may open is where it leads. */
  var NAV_TABS: Record<string, string[][]> = {
    access: [['people', 'People & groups'], ['acl', 'Reports'], ['scopes', 'Row rules']],
    lich: [['lich', 'Schedules'], ['tele', 'Channels']],
    health: [['health', 'Health'], ['usage', 'Usage']],
  };
  /** A tab that stands alone: its own heading. */
  var NAV_ALONE: Record<string, string> = { acl: 'Reports you own' };
  var NAV_TITLE: Record<string, string> = { access: 'Access', lich: 'Schedules', health: 'Health' };
  /** The menu item a page belongs to, '' for a page without tabs. */
  function tabsOf(view: any) { return Object.keys(NAV_TABS).filter(function (k) { return NAV_TABS[k].some(function (t) { return t[0] === view; }); })[0] || ''; }
  /** Report owners see who opens their reports, and share them by link; Schedules is for everybody; the other tabs are for admins. In the live demo they are locked. */
  function tabOpen(view: string) {
    var d = S.data, me = d.me;
    if (me.isGuest) return false;
    if (view === 'acl') return !!me.isAdmin || ownReports().length > 0;
    return view === 'lich' || !!me.isAdmin;
  }
  function openTabs(item: string) { return NAV_TABS[item].filter(function (t) { return tabOpen(t[0]); }); }
  /** The heading and the tabs of the open page. A person with one tab reads its name as the heading, without a strip of one. */
  function drawNavTabs(view: string) {
    var locked = view === 'lock', cur = locked ? S.lock : view, item = tabsOf(cur), box = $('.view[data-view="' + view + '"]'), el = box && box.querySelector('[data-ptabs]'); if (!el) return;
    if (!item) { el.hidden = true; return; }
    var tabs = locked ? NAV_TABS[item].filter(function (t) { return LOCKS[t[0]]; }) : openTabs(item);
    box.querySelector('h1').textContent = tabs.length > 1 ? NAV_TITLE[item] : tabs.length ? NAV_ALONE[tabs[0][0]] || tabs[0][1] : NAV_TITLE[item];
    el.hidden = tabs.length < 2;
    redraw(el, tabs.map(function (t) {
      return '<button data-go="' + (locked ? 'lock" data-lock="' : '') + t[0] + '"' + (t[0] === cur ? ' aria-current="page"' : '') + '>' + esc(t[1]) + '</button>';
    }).join(''));
    showOpenTab(el);
  }
  /** On a phone a strip of tabs scrolls sideways: the open tab is the one to see. */
  function showOpenTab(el: any) {
    var on: any = el.querySelector('[aria-current]'); if (on && el.scrollWidth > el.clientWidth) el.scrollLeft = on.offsetLeft - el.offsetLeft - 24;
  }
  /** A menu item stays highlighted on all its tabs: those of the Library, and those of NAV_TABS. */
  function navActive(view: any) {
    return S.view === view || (view === 'catalog' && isLibrary(S.view)) || (!!tabsOf(view) && tabsOf(view) === tabsOf(S.view));
  }
  // Frame pages ask the cockpit to open another view, e.g. {dixi:'open', view:'entry', frame:'entry#fill=…'}.
  window.addEventListener('message', function (e) {
    if (e.origin !== location.origin || !e.data || e.data.dixi !== 'open') return;
    var KH: Record<string, number> = { entry: 1 };
    if (!KH[e.data.view]) return;
    go(e.data.view);
    var f = document.querySelector('[data-view="' + e.data.view + '"] iframe');
    if (f && /^[a-z]+#[a-z0-9_=-]*$/.test(String(e.data.frame || ''))) f.setAttribute('src', e.data.frame);
  });
  function navBtn(view: string, icon: string, label: string, n: any) {
    return '<button class="nav-i" data-go="' + view + '" aria-current="' + (navActive(view) ? 'true' : 'false') + '">'
      + '<span>' + ic(icon) + esc(label) + '</span><span class="n">' + (n === '' ? '' : n) + '</span></button>';
  }
  /** One menu group: heading + items. A group with no visible item is not drawn at all. */
  function navGroup(heading: string, html: string) { return html ? '<h4>' + esc(heading) + '</h4><div>' + html + '</div>' : ''; }
  /** Menu (01.01.2027): three groups named by what is inside them: CONTENT to read and build, DATA behind it, SYSTEM around it.
   *  Twelve items at most, so an admin sees all of them without scrolling. Rules for every future item:
   *   1. A page about the same thing as another one is a TAB of it (NAV_TABS, and LIBRARY in reports.ts), not a new item.
   *      An item of its own needs its own question: «who may see what» is Access, whether by person, group or link.
   *   2. What belongs to a tool is inside the tool: the charts to choose from and the templates are in Dashboard builder.
   *   3. One icon per item, never reused.
   *   4. A number has one of two meanings only: grey = how many objects the page lists; red = problems to handle (Health).
   *   5. Hidden by role, never shown greyed out (except in the live demo). Workspaces and Schedules ALWAYS show
   *      (12.12.2026), Workspaces first (01.12.2026). Trash stays an item: people look for it when something is gone.
   *   6. An address never dies: a page that becomes a tab keeps the one it had (HASH in navigation.ts). */
  function lockActive(key: any) { return S.view === 'lock' && (S.lock === key || (!!tabsOf(key) && tabsOf(key) === tabsOf(S.lock))); }
  function navBuilder() { return '<a class="nav-i" href="builder/"><span>' + ic('layout') + 'Dashboard builder</span><span class="n"></span></a>'; }
  /** A menu item of the live demo that a guest sees but cannot use: it opens the locked page of that feature. */
  function navLock(key: any, icon: any, label: any) {
    return '<button class="nav-i nav-lock" data-go="lock" data-lock="' + key + '" aria-current="' + (lockActive(key) ? 'true' : 'false') + '" title="Locked in the live demo">'
      + '<span>' + ic(icon) + esc(label) + '</span><span class="n">' + ic('lock') + '</span></button>';
  }
  /** Live demo (guest): the same menu as an admin. Reports, dashboards, Explore and the Builder work on sample data;
   *  the rest shows what it does, greyed out, with a lock. The server refuses every write of a guest anyway. */
  function renderNavGuest(d: any) {
    var all = d.reports || [], t = d.env.tools || {}, L = navLock;
    var viewSets = (d.bos || []).filter(function (b: any) { return (b.items || []).length; });
    $('#nav').innerHTML = navGroup('Content',
        navBtn('bo', 'folder', 'Workspaces', viewSets.length)
        + navBtn('catalog', 'list', 'Library', all.length)
        + (t.builder ? navBuilder() : ''))
      + navGroup('Data', L('conn', 'db', 'Connections') + navBtn('explore', 'explore', 'Explore', '')
        + L('metrics', 'book', 'Catalog') + L('entry', 'form', 'Data entry'))
      + navGroup('System', L('lich', 'cal', 'Schedules') + L('people', 'users', 'Access') + L('health', 'pulse', 'Health')
        + L('trash', 'trash', 'Trash') + L('settings', 'gear', 'Settings'));
  }
  // What each locked page says, and the sample rows drawn (blurred) behind the card. Sample names only (Harbor Lane).
  // g = the setup guide (help.js, docs/customer) the card links to: how to do this in your own copy.
  var LOCKS: Dict = {
    conn: { t: 'Connections', g: 'connect-your-data', d: 'Connect a database (Postgres, MySQL, SQL Server, Oracle, ClickHouse), a data warehouse (BigQuery, Snowflake, Databricks, Redshift, Athena, Trino), files on S3 or Google Cloud Storage, Google Sheets, Excel 365 or a CSV / JSON link. Passwords are encrypted and never shown again. Reports read data through a read-only account.',
      h: ['Connection', 'Type', 'Status', 'Used by'], r: [['Sales warehouse', 'Postgres', 'OK · tested 09:30', 'Weekly sales review'], ['Store budget', 'Google Sheets', 'OK', 'Store scorecard'], ['Inventory', 'SQL Server', 'OK', 'Inventory health'], ['Finance lake', 'Databricks', 'OK', '—']] },
    metrics: { t: 'Catalog', d: 'One definition for each metric, certified by its owner, and the list of reports that read each table. Reports and AI assistants use the same definitions.',
      h: ['Metric', 'Definition', 'Status', 'Used by'], r: [['Net revenue', 'Sales after returns, without tax', 'Certified', '6 reports'], ['Orders', 'Number of paid orders', 'Certified', '4 reports'], ['Average basket', 'Net revenue per order', 'Draft', '—']] },
    entry: { t: 'Data entry', g: 'data-entry', d: 'Teams upload Excel or CSV files, or fill in a web form: targets, weekly stock counts, price lists. Every row is checked before it is saved, recorded with its author, and available to reports.',
      h: ['Name', 'Rows', 'Last entry', 'Source'], r: [['Store targets 2027', '1,240', '15/12 08:10', 'Excel file'], ['Weekly stock count', '42', 'today', 'Form'], ['Price list', '9,812', '12/12 10:05', 'Excel file']] },
    lich: { t: 'Schedules', d: 'Refresh each report daily, weekly or monthly. Past periods are retained, so viewers can open last month as it was reported.',
      h: ['Report', 'Schedule', 'Retention', 'Next run'], r: [['Weekly sales review', 'Mondays 07:30', 'every week', 'Mon 22/12'], ['Store scorecard', 'daily 09:30', '24 periods', 'tomorrow'], ['Inventory health', 'daily 06:00', '24 periods', 'tomorrow']] },
    tele: { t: 'Channels', d: 'Send reports by email or Telegram after each refresh, with key figures in the message and a link to the report.',
      h: ['Channel', 'Kind', 'Reports'], r: [['Store managers', 'Email · 38 people', 'Store scorecard'], ['Leadership', 'Telegram group', 'Weekly sales review']] },
    people: { t: 'People & groups', d: 'See who can open what, and why. Give access to one person, or to an entire team at once, such as store managers, finance or leadership.',
      h: ['Person', 'Role', 'Can open', 'Last signed in'], r: [['ana@harborlane.example', 'Admin', 'All 12', 'today'], ['ben@harborlane.example', 'Editor', '4 of 12', 'yesterday'], ['store.manager.12@harborlane.example', 'Viewer', '2 of 12', 'today']] },
    acl: { t: 'Reports', d: 'For each report: who can open it, and its share links. A share link opens one report without an account until it expires, for example for a supplier, an auditor or a board member.',
      h: ['Report', 'Who can open it', 'Share links', 'Limited by'], r: [['Store scorecard', '1 group', '2 active', 'region'], ['Weekly sales review', 'Everyone', '1 active', '—'], ['Inventory health', '2 groups', '—', 'region, category']] },
    scopes: { t: 'Row rules', d: 'One report for everybody, and each person sees only their rows, for example one region. The rules come from your own database, an Excel file, or are entered by hand.',
      h: ['Person or group', 'Limited by', 'Sees'], r: [['store.manager.12@harborlane.example', 'region', 'North'], ['Finance', 'region', 'All data'], ['Store managers', 'category', 'Fresh food, Drinks']] },
    health: { t: 'Health', d: 'Status, duration and errors of every refresh, with a warning when the data of a report is late.',
      h: ['Report', 'Last refresh', 'Time', 'State'], r: [['Weekly sales review', '15/12 07:30', '41 s', 'OK'], ['Store scorecard', '16/12 09:30', '12 s', 'OK'], ['Inventory health', '16/12 06:00', '2 min', 'Slow']] },
    usage: { t: 'Usage', d: 'Report views by person and date, to identify the reports in use and the reports that can be retired.',
      h: ['Report', 'Viewers (30 days)', 'Views', 'Last viewed'], r: [['Weekly sales review', '46', '312', 'today'], ['Store scorecard', '38', '1,204', 'today'], ['Inventory health', '9', '57', 'yesterday']] },
    trash: { t: 'Trash', d: 'Deleted reports and dashboards are retained for 30 days and can be restored.',
      h: ['Item', 'Deleted', 'By'], r: [['Old regional view', '10/12', 'ben'], ['Promo test', '02/12', 'ana']] },
    settings: { t: 'Settings', d: 'Branding, sign-in and nightly backups, all on your own server.',
      h: ['Setting', 'Value'], r: [['Organization', 'Your company'], ['Sign-in', 'Google Workspace'], ['Backups', 'nightly 02:00 · 14 kept']] },
  };
  function renderLock() {
    var k = LOCKS[S.lock] ? S.lock : 'conn', L = LOCKS[k], cfg = window.DIXI_CFG || {};
    var tableHtml = '<table class="lk-t"><thead><tr>' + L.h.map(function (x: any) { return '<th>' + esc(x) + '</th>'; }).join('') + '</tr></thead><tbody>'
      + L.r.map(function (r: any) { return '<tr>' + r.map(function (x: any) { return '<td>' + esc(x) + '</td>'; }).join('') + '</tr>'; }).join('') + '</tbody></table>';
    var button = cfg.tryUrl ? '<a class="btn primary" href="' + esc(cfg.tryUrl) + '">Get a free admin copy</a>'
      : cfg.login ? '<a class="btn primary" href="' + esc(signInLink()) + '">Sign in</a>' : '';
    $('#lockTitle').textContent = L.t;
    $('#lockWrap').innerHTML = '<div class="lk-box"><div class="lk-bg" aria-hidden="true"><div class="lk-bar"><span></span><span></span><span class="pri"></span></div>' + tableHtml + '</div>'
      + '<div class="lk-card" role="note"><div class="lk-ic">' + ic('lock') + '</div><h3>' + esc(L.t) + ': available in your own copy</h3><p>' + esc(L.d) + '</p>'
      + (L.g ? '<p class="lk-doc"><a href="help/' + esc(L.g) + '" target="_blank" rel="noopener">How to connect your data →</a></p>' : '')
      + '<p class="note">This live demo uses sample data. Reports, dashboards, Explore and the Dashboard Builder are available; settings and saving are locked.</p>'
      + '<div class="lk-act">' + button + '<button class="btn" data-go="catalog">Back to the Library</button></div></div></div>';
  }
  function renderNav() {
    licenseWarning();
    var d = S.data;
    if (d.me.isGuest) return renderNavGuest(d);
    var all = d.reports || [];
    var mine = all.filter(function (r: any) { return r.canManage; });
    var sets = d.bos || [];
    var viewSets = sets.filter(function (b: any) { return (b.items || []).length; });
    var adm = d.me.isAdmin, canEdit = adm || mine.length > 0;
    var t = d.env.tools || {};
    var hn = Number(d.env.healthN) || 0, access = openTabs('access');
    // People who edit nothing still get Explore when a team shares a connection with them: ask once.
    if (S.exploreN === undefined && !canEdit && !d.me.isGuest) {
      S.exploreN = 0;
      fetch('_explore/sources').then(readJson).then(function (j: any) { S.exploreN = (j.sources || []).length + (j.models || 0); if (S.exploreN) renderNav(); }).catch(function () {});
    }
    $('#nav').innerHTML = navGroup('Content',
        navBtn('bo', 'folder', 'Workspaces', viewSets.length)
        + navBtn('catalog', 'list', 'Library', all.length)
        + (canEdit && t.builder ? navBuilder() : ''))
      + navGroup('Data',
        // Connections: admins, and (DIXI_CONNECTIONS_BY) people who may add their team's connections.
        ((adm || (d.env.connBy === 'editors' && canEdit) || (d.env.connBy === 'everyone' && !d.me.isGuest)) ? navBtn('conn', 'db', 'Connections', '') : '')
        // Explore: editors and admins, or anyone a connection is shared with (S.exploreN, fetched once).
        + ((canEdit || S.exploreN > 0) && !d.me.isGuest ? navBtn('explore', 'explore', 'Explore', '') : '')
        // Catalog: one definition per number, and which report reads which table (metrics.js).
        + (t.metrics ? navBtn('metrics', 'book', 'Catalog', '') : '')
        // Data entry: data that people send in, by file or by form (Connections = data from systems).
        + (t.entry ? navBtn('entry', 'form', 'Data entry', '') : ''))
      + navGroup('System',
        navBtn('lich', 'cal', 'Schedules', all.filter(function (r: any) { return r.sched && r.sched.enabled; }).length)
        + (access.length ? navBtn(access[0][0], 'users', 'Access', '') : '')
        + (adm ? navBtn('health', 'pulse', 'Health', hn ? '<span class="n-bad">' + hn + '</span>' : '') : '')
        // Trash always shows for people who can delete something (14.12.2026), even when empty.
        + (canEdit ? navBtn('trash', 'trash', 'Trash', (d.trash || []).length || '') : '')
        + (adm ? navBtn('settings', 'gear', 'Settings', '') : ''));
  }

