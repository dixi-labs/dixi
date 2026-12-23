/* The frame around the screens: menu, running builds, locked pages of the public demo. Part of the cockpit page: see index.js. */
  /** The sign-in address, with «rd=» set to the page the guest is on, so signing in comes back to it (a shared report,
   *  not the catalog). Only when the configured address already carries rd= (oauth2-proxy: /oauth2/start?rd=…). */
  function signInLink() {
    var u = String(window.DIXI_CFG.login || '');
    if (!/[?&]rd=/.test(u)) return u;
    var w = window.top === window ? window : window.top;
    var here = ''; try { here = w.location.pathname + w.location.search + w.location.hash; } catch (e) { here = location.pathname; }
    return u.replace(/([?&]rd=)[^&#]*/, '$1' + encodeURIComponent(here));
  }

  function render() {
    var d = S.data; if (!d) return;
    // Initials come from the display name (Account page) if set: «Minh Tran» → MT; otherwise from the email.
    var shownName = d.me.profile && d.me.profile.name;
    var initials = shownName
      ? shownName.split(' ').filter(Boolean).map(function (w) { return w.charAt(0); }).join('').slice(0, 2).toUpperCase()
      : String(d.me.email || '').split('@')[0].replace(/[^a-zA-Z]/g, '').slice(0, 2).toUpperCase();
    initials = initials || 'U';
    if ($('#avatar')) $('#avatar').textContent = initials;
    // Guest + a sign-in address configured → a «Sign in» button instead of the avatar.
    var signInUrl = d.me.isGuest && window.DIXI_CFG.login;
    // style.display, not [hidden]: .btn and .avatar set their own display, which beats the hidden attribute.
    if ($('#signIn')) { $('#signIn').style.display = signInUrl ? '' : 'none'; if (signInUrl) $('#signIn').href = signInLink(); }
    // On Dixi's own site a guest keeps the avatar too: its menu holds the links to Pricing, Terms…
    var site = window.DIXI_CFG.site;
    if ($('#avatar')) $('#avatar').style.display = signInUrl && !site ? 'none' : '';
    if ($('#meMenu')) {
      // Avatar menu (17.12.2026): who you are on top, then rows grouped by purpose — you (account, language), help, sign out —
      // one action per row, icon on the left. Sign out is a plain row at the end; Terms / Privacy / Security are small print.
      var cfg = window.DIXI_CFG, guest = !!d.me.isGuest;
      var roleText = guest ? 'Live demo · view only' : d.me.isAdmin ? 'Admin'
        : (d.reports || []).some(function (r) { return r.canManage; }) ? 'Editor' : 'Viewer';
      var row = function (icon, label, attrs, cls) { return '<a class="mi' + (cls ? ' ' + cls : '') + '" ' + attrs + '>' + ic(icon) + '<span>' + label + '</span></a>'; };
      var menuGroup = function (h) { return h ? '<div class="mg">' + h + '</div>' : ''; };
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
        + (site ? '<div class="mfoot">' + (guest ? [['/price', 'Pricing']] : []).concat([['/terms', 'Terms'], ['/privacy', 'Privacy'], ['/security', 'Security']])
          .map(function (l) { return '<a href="' + esc(site + l[0]) + '" target="_blank" rel="noopener">' + l[1] + '</a>'; }).join(' · ') + '</div>' : '');
      // Language picker (dixi-i18n.js). The choice is kept in localStorage and also applies to Connections / Telegram.
      if (window.DIXI_I18N && $('#langSlot')) $('#langSlot').appendChild(window.DIXI_I18N.picker());
    }
    if ($('#addRep')) $('#addRep').style.display = d.me.isAdmin ? '' : 'none';
    if ($('#catMore')) $('#catMore').style.display = (d.me.isAdmin && d.env.luuBen) ? '' : 'none';
    renderRuns();
    renderNav();
    renderCatalog();
    renderMine();
    if (S.view === 'nhom') renderGroups();
    if (S.view === 'lich') renderSchedules();      // schedule status changes every minute, redraw on the same beat
    renderSets();                       // everyone has the Workspaces page, not only admins
    if (d.me.isAdmin) { renderAclPage(); renderAdmins(); renderSettings(); }
    if (S.view === 'trash') renderTrash();
    // First draw: if the address has #connections / #telegram (opening /connections directly also redirects here), go to that page.
    if (!S.hashXong) {
      S.hashXong = true;
      var h = { '#connections': 'conn', '#telegram': 'tele', '#shares': 'shares', '#entry': 'entry', '#portal': 'entry', '#forms': 'entry', '#health': 'health', '#channels': 'tele', '#uploads': 'entry', '#people': 'people', '#access': 'acl', '#scopes': 'scopes', '#usage': 'usage', '#schedules': 'lich', '#explore': 'explore', '#catalog': 'metrics' }[location.hash] || (/^#(explore|analysis)=/.test(location.hash) ? 'explore' : '');
      var ownsReport = (d.reports || []).some(function (r) { return r.canOwn; });
      var cc = d.env.tools || {};
      // #form=<code>: a form link for signed-in colleagues — open Data entry straight on that form.
      var mf = /^#form=([a-z0-9_]+)$/.exec(location.hash);
      if (mf && cc.entry) { var fr = document.querySelector('[data-view="entry"] iframe'); if (fr) fr.setAttribute('src', 'entry#fill=' + mf[1]); h = 'entry'; }
      // #explore / #explore=<view>: anyone signed in (the page itself says what they may explore — models shared with them).
      if (h && (d.me.isAdmin || (h === 'shares' && ownsReport) || (h === 'entry' && cc.entry) || (h === 'metrics' && cc.metrics) || h === 'explore')) go(h);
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
      else if (location.hash === '#account' && !d.me.isGuest) go('account');
      else if (/^#ai(=DB-\d+-v\d+)?$/.test(location.hash) && !d.me.isGuest) {   // «Build with AI», linked from the builder with the layout to draw
        openAi(location.hash.slice(4)); try { history.replaceState(null, '', location.pathname + location.search); } catch (e) {}
      } else if (location.hash === '#ai-connect' && !d.me.isGuest) openConnections();
      else if (!h && d.me.profile && d.me.profile.start && d.me.profile.start !== S.view) go(d.me.profile.start);
    }
  }

  function renderRuns() {
    // The Usage page only draws when opened; the «Builds in flight» table would freeze while the chip strip at
    // the top keeps moving. When a run starts or ends, redraw that page — compare by the list's SIGNATURE,
    // not by the minute, otherwise «Loading…» would flash once every minute.
    var runList = ((S.data.env || {}).dsDung || [])
      .map(function (x) { return x.id + '|' + x.ky + '|' + x.trangThai; }).sort().join(',');
    if (S.view === 'usage' && S._runList !== undefined && S._runList !== runList) renderUsage();
    S._runList = runList;
    var running = (S.data.reports || []).filter(function (r) { return r.phase === 'dang-dung' || r.phase === 'cho-dung'; });
    var runs = $('#runs');
    runs.className = running.length ? 'on' : '';
    var dd = (S.data.env || {}).dangDung;
    // Show the budget right away: seeing «2/3 · 1.078/2.200 MB» tells you why the third one has to wait.
    var runChip = dd && dd.so ? '<span class="run-chip"><b>' + dd.so + '/' + dd.tranSo + ' running</b> · '
      + dd.mb.toLocaleString('vi-VN') + '/' + dd.tranMb.toLocaleString('vi-VN') + ' MB</span>' : '';
    runs.innerHTML = runChip + running.map(function (r) {
      // One chip PER PERIOD. Merging two periods into one chip, you cannot tell which period Stop stops, and
      // the running time is wrong too: the two runs started at different times.
      var ds = r.chay || [];
      if (!ds.length) {           // waiting for its turn, no run record yet
        return '<span class="run-chip"><span class="spin"></span><b>' + esc(r.title) + '</b> · '
          + esc(r.phaseText) + (r.step ? ' · ' + esc(r.step.slice(0, 80)) : '') + '</span>';
      }
      return ds.map(function (l) {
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

  /** Drafts are a tab of Reports, so the «Reports» item stays highlighted on the Drafts tab. */
  function navActive(view) {
    return S.view === view || (view === 'catalog' && (S.view === 'preview' || S.view === 'tools'))
      || (view === 'people' && (S.view === 'acl' || S.view === 'admins' || S.view === 'scopes'));
  }
  /** Built-in tools shown as cards on the Tools page, for the people who may use them.
   *  Only TOOLS go here: a form is data made with the Forms tool, so it is listed inside Forms, not here. */
  function toolSan(d) {
    var t = (d && d.env && d.env.tools) || {}, ds = [];
    var count = function (n, one, many) { return n + ' ' + (n === 1 ? one : many); };
    // Dashboard Builder (D1, 12.12.2026): a full-page tool, opens in its own tab.
    if (t.builder) {
      var bs = t.builderStats || { dashboards: 0, versions: 0 };
      ds.push({ href: 'builder/', icon: 'chart', ten: 'Dashboard Builder', moTa: 'Design dashboards from chart and layout templates, save versions and build them with AI.',
        dem: [count(bs.dashboards, 'dashboard', 'dashboards'), count(bs.versions, 'version', 'versions')] });
    }
    if (t.entry) ds.push({ view: 'entry', icon: 'form', ten: 'Data entry', moTa: 'Users upload Excel or CSV files, or fill in a form. Every row is checked and available to reports.',
      dem: [count(t.entryCount || 0, 'item', 'items')] });
    return ds;
  }
  // Frame pages ask the cockpit to open another view, e.g. {dixi:'open', view:'entry', frame:'entry#fill=…'}.
  window.addEventListener('message', function (e) {
    if (e.origin !== location.origin || !e.data || e.data.dixi !== 'open') return;
    var KH = { entry: 1 };
    if (!KH[e.data.view]) return;
    go(e.data.view);
    var f = document.querySelector('[data-view="' + e.data.view + '"] iframe');
    if (f && /^[a-z]+#[a-z0-9_=-]*$/.test(String(e.data.frame || ''))) f.setAttribute('src', e.data.frame);
  });
  function navBtn(view, icon, label, n) {
    return '<button class="nav-i" data-go="' + view + '" aria-current="' + (navActive(view) ? 'true' : 'false') + '">'
      + '<span>' + ic(icon) + esc(label) + '</span><span class="n">' + (n === '' ? '' : n) + '</span></button>';
  }
  /** One menu group: heading + items. A group with no visible item is not drawn at all. */
  function navGroup(heading, html) { return html ? '<h4>' + esc(heading) + '</h4><div>' + html + '</div>' : ''; }
  /** Menu (14.12.2026): five groups named by what is inside them - REPORTS, DATA, AUTOMATION, SHARING,
   *  SYSTEM. Design rules, kept for every future item:
   *   1. 2-4 items per group, no group of one; a variant of a page is a TAB of that page, not a new item.
   *   2. One icon per item, never reused.
   *   3. A number has one of two meanings only: grey = how many objects the page lists; red = problems to
   *      handle (Health). Nothing else gets a number.
   *   4. Hidden by role, never shown greyed out: viewers see REPORTS; editors also see the builder and DATA;
   *      admins see everything. Kept from earlier decisions: Workspaces and Schedules ALWAYS show
   *      (12.12.2026), Workspaces first (01.12.2026).
   *   5. Daily items on top, settings at the bottom. */
  /** A menu item of the live demo that a guest sees but cannot use: it opens the locked page of that feature. */
  function navLock(key, icon, label) {
    return '<button class="nav-i nav-lock" data-go="lock" data-lock="' + key + '" aria-current="' + (S.view === 'lock' && S.lock === key ? 'true' : 'false') + '" title="Locked in the live demo">'
      + '<span>' + ic(icon) + esc(label) + '</span><span class="n">' + ic('lock') + '</span></button>';
  }
  /** Live demo (guest): the same menu as an admin. Reports, dashboards, Explore and the Builder work on sample data;
   *  the rest shows what it does, greyed out, with a lock. The server refuses every write of a guest anyway. */
  function renderNavGuest(d) {
    var all = d.reports || [], t = d.env.tools || {}, L = navLock;
    var viewSets = (d.bos || []).filter(function (b) { return (b.items || []).length; });
    $('#nav').innerHTML = navGroup('Reports',
        navBtn('bo', 'folder', 'Workspaces', viewSets.length)
        + navBtn('catalog', 'list', 'Reports', all.length)
        + (t.builder ? '<a class="nav-i" href="builder/"><span>' + ic('layout') + 'Dashboard builder</span><span class="n"></span></a>' : ''))
      + navGroup('Data', L('conn', 'db', 'Connections') + navBtn('explore', 'explore', 'Explore', '') + L('entry', 'form', 'Data entry'))
      + navGroup('Automation', L('lich', 'cal', 'Schedules') + L('tele', 'send', 'Channels'))
      + navGroup('Sharing', L('people', 'person', 'People') + L('nhom', 'users', 'Groups') + L('shares', 'link', 'Share links'))
      + navGroup('System', L('health', 'pulse', 'Health') + L('usage', 'chart', 'Usage') + L('trash', 'trash', 'Trash') + L('settings', 'gear', 'Settings'));
  }
  // What each locked page says, and the sample rows drawn (blurred) behind the card. Sample names only (Harbor Lane).
  // g = the setup guide (help.js, docs/customer) the card links to: how to do this in your own copy.
  var LOCKS = {
    conn: { t: 'Connections', g: 'connect-your-data', d: 'Connect Postgres, SQL Server, MySQL, Snowflake, Databricks, BigQuery, Google Sheets, Excel 365 or a CSV / JSON link. Passwords are encrypted and never shown again. Reports read data through a read-only account.',
      h: ['Connection', 'Type', 'Status', 'Used by'], r: [['Sales warehouse', 'Postgres', 'OK · tested 09:30', 'Weekly sales review'], ['Store budget', 'Google Sheets', 'OK', 'Store scorecard'], ['Inventory', 'SQL Server', 'OK', 'Inventory health'], ['Finance lake', 'Databricks', 'OK', '—']] },
    entry: { t: 'Data entry', g: 'connect-your-data#data-entry-upload-a-file-or-fill-in-a-form', d: 'Teams upload Excel or CSV files, or fill in a web form: targets, weekly stock counts, price lists. Every row is checked before it is saved, recorded with its author, and available to reports.',
      h: ['Name', 'Rows', 'Last entry', 'Source'], r: [['Store targets 2027', '1,240', '15/12 08:10', 'Excel file'], ['Weekly stock count', '42', 'today', 'Form'], ['Price list', '9,812', '12/12 10:05', 'Excel file']] },
    lich: { t: 'Schedules', d: 'Refresh each report daily, weekly or monthly. Past periods are retained, so viewers can open last month as it was reported.',
      h: ['Report', 'Schedule', 'Retention', 'Next run'], r: [['Weekly sales review', 'Mondays 07:30', 'every week', 'Mon 22/12'], ['Store scorecard', 'daily 09:30', '24 periods', 'tomorrow'], ['Inventory health', 'daily 06:00', '24 periods', 'tomorrow']] },
    tele: { t: 'Channels', d: 'Send reports by email or Telegram after each refresh, with key figures in the message and a link to the report.',
      h: ['Channel', 'Kind', 'Reports'], r: [['Store managers', 'Email · 38 people', 'Store scorecard'], ['Leadership', 'Telegram group', 'Weekly sales review']] },
    people: { t: 'People', d: 'Viewers are free of charge. Grant edit and owner access per report, to individual people or groups.',
      h: ['Person', 'Role', 'Reports', 'Last seen'], r: [['ana@harborlane.example', 'Admin', 'all', 'today'], ['ben@harborlane.example', 'Editor', '4', 'yesterday'], ['store.manager.12@harborlane.example', 'Viewer', '2', 'today']] },
    nhom: { t: 'Groups', d: 'Grant access to an entire team at once, such as store managers, finance or leadership. Access follows the group membership.',
      h: ['Group', 'People', 'Reports'], r: [['Store managers', '38', '3'], ['Finance', '6', '9'], ['Leadership', '5', '4']] },
    shares: { t: 'Share links', d: 'A link with an expiry date that opens one report without an account, for example for a supplier, an auditor or a board member.',
      h: ['Report', 'Link', 'Expires'], r: [['Store scorecard', '…/s/7Kq2…', '31/12'], ['Weekly sales review', '…/s/Lm9x…', 'in 7 days']] },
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
    var tableHtml = '<table class="lk-t"><thead><tr>' + L.h.map(function (x) { return '<th>' + esc(x) + '</th>'; }).join('') + '</tr></thead><tbody>'
      + L.r.map(function (r) { return '<tr>' + r.map(function (x) { return '<td>' + esc(x) + '</td>'; }).join('') + '</tr>'; }).join('') + '</tbody></table>';
    var button = cfg.tryUrl ? '<a class="btn primary" href="' + esc(cfg.tryUrl) + '">Get a free admin copy</a>'
      : cfg.login ? '<a class="btn primary" href="' + esc(signInLink()) + '">Sign in</a>' : '';
    $('#lockTitle').textContent = L.t;
    $('#lockWrap').innerHTML = '<div class="lk-box"><div class="lk-bg" aria-hidden="true"><div class="lk-bar"><span></span><span></span><span class="pri"></span></div>' + tableHtml + '</div>'
      + '<div class="lk-card" role="note"><div class="lk-ic">' + ic('lock') + '</div><h3>' + esc(L.t) + ': available in your own copy</h3><p>' + esc(L.d) + '</p>'
      + (L.g ? '<p class="lk-doc"><a href="help/' + esc(L.g) + '" target="_blank" rel="noopener">How to connect your data →</a></p>' : '')
      + '<p class="note">This live demo uses sample data. Reports, dashboards, Explore and the Dashboard Builder are available; settings and saving are locked.</p>'
      + '<div class="lk-act">' + button + '<button class="btn" data-go="catalog">Back to reports</button></div></div></div>';
  }
  function renderNav() {
    licenseWarning();
    var d = S.data;
    if (d.me.isGuest) return renderNavGuest(d);
    var all = d.reports || [];
    var mine = all.filter(function (r) { return r.canManage; });
    var prev = all.filter(function (r) { return r.isPreview; });
    var list = all.length - prev.length;
    var sets = d.bos || [];
    var viewSets = sets.filter(function (b) { return (b.items || []).length; });
    var adm = d.me.isAdmin, canEdit = adm || mine.length > 0;
    var t = d.env.tools || {};
    var hn = Number(d.env.healthN) || 0;
    // People who edit nothing still get Explore when a team shares a connection with them: ask once.
    if (S.exploreN === undefined && !canEdit && !d.me.isGuest) {
      S.exploreN = 0;
      fetch('_explore/sources').then(function (r) { return r.json(); }).then(function (j) { S.exploreN = (j.sources || []).length + (j.models || 0); if (S.exploreN) renderNav(); }).catch(function () {});
    }
    $('#nav').innerHTML = navGroup('Reports',
        navBtn('bo', 'folder', 'Workspaces', viewSets.length)
        + navBtn('catalog', 'list', 'Reports', list)
        + (canEdit && t.builder ? '<a class="nav-i" href="builder/"><span>' + ic('layout') + 'Dashboard builder</span><span class="n"></span></a>' : ''))
      + navGroup('Data',
        // Connections: admins, and (DIXI_CONNECTIONS_BY) people who may add their team's connections.
        ((adm || (d.env.connBy === 'editors' && canEdit) || (d.env.connBy === 'everyone' && !d.me.isGuest)) ? navBtn('conn', 'db', 'Connections', '') : '')
        // Explore: editors and admins, or anyone a connection is shared with (S.exploreN, fetched once).
        + ((canEdit || S.exploreN > 0) && !d.me.isGuest ? navBtn('explore', 'explore', 'Explore', '') : '')
        // Catalog: one definition per number, and which report reads which table (metrics.js).
        + (t.metrics ? navBtn('metrics', 'book', 'Catalog', '') : '')
        // Data entry: data that people send in, by file or by form (Connections = data from systems).
        + (t.entry ? navBtn('entry', 'form', 'Data entry', '') : ''))
      + navGroup('Automation',
        navBtn('lich', 'cal', 'Schedules', all.filter(function (r) { return r.sched && r.sched.enabled; }).length)
        // Channels = WHERE reports are sent (Telegram today). WHEN they are sent shows on Schedules too.
        + (adm ? navBtn('tele', 'send', 'Channels', '') : ''))
      + navGroup('Sharing',
        // People has three tabs: People, By report (the old Access page), Admins (granting admin stays apart).
        (adm ? navBtn('people', 'person', 'People', '') + navBtn('nhom', 'users', 'Groups', (d.nhoms || []).length) : '')
        + ((adm || mine.some(function (r) { return r.canOwn; })) && d.env.share !== false ? navBtn('shares', 'link', 'Share links', '') : ''))
      + navGroup('System',
        (adm ? navBtn('health', 'pulse', 'Health', hn ? '<span class="n-bad">' + hn + '</span>' : '')
          + navBtn('usage', 'chart', 'Usage', '') : '')
        // Trash always shows for people who can delete something (14.12.2026), even when empty.
        + (canEdit ? navBtn('trash', 'trash', 'Trash', (d.trash || []).length || '') : '')
        + (adm ? navBtn('settings', 'gear', 'Settings', '') : ''));
  }

