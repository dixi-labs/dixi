/* Going from one screen to another, framed pages, data-age labels. Part of the cockpit page: see index.js. */
  // The address of each page, so F5, Back and a sent link land on the page that was open. The Library has none (it is the first page),
  // except for somebody whose start page is another one: #library. Explore writes its own #explore=… (the question being asked).
  var HASH: Record<string, string> = { reports: 'reports', apps: 'apps', preview: 'drafts', bo: 'workspaces', people: 'people', acl: 'access', scopes: 'scopes', admins: 'admins', nhom: 'groups', lich: 'schedules',
    usage: 'usage', trash: 'trash', settings: 'settings', account: 'account', metrics: 'catalog', charts: 'charts', explore: 'explore', conn: 'connections', tele: 'telegram', shares: 'shares', entry: 'entry', health: 'health' };
  // Older addresses that still work.
  var HASH_OLD: Record<string, string> = { library: 'catalog', tools: 'apps', portal: 'entry', forms: 'entry', uploads: 'entry', channels: 'tele', analysis: 'explore' };
  function startPage() { return (((S.data || {}).me || {}).profile || {}).start || 'catalog'; }
  function hashOf(view: any) {
    var h = view === 'lock' ? HASH[S.lock] : view === 'catalog' ? (startPage() === 'catalog' ? '' : 'library') : HASH[view];
    return h ? '#' + h : '';
  }
  /** The page an address stands for, '' when it stands for none. */
  function viewOfHash(hash: string) {
    var k = (/^#([a-z-]+)(=|$)/.exec(hash) || [])[1]; if (!k) return '';
    if (/=/.test(hash) && k !== 'explore' && k !== 'analysis') return '';                // #data=…, #form=…: an action, not a page (shell.js)
    return Object.keys(HASH).filter(function (v) { return HASH[v] === k; })[0] || HASH_OLD[k] || '';
  }
  /** May this person open that page? What their menu shows, the tabs of those pages, and the pages outside the menu. */
  function mayOpen(view: any) {
    var d = S.data, t = d.env.tools || {}, me = d.me;
    if (view === 'catalog' || view === 'reports' || view === 'apps' || view === 'explore') return true;
    if (view === 'account') return !me.isGuest;
    if (view === 'preview') return (d.reports || []).some(function (r: any) { return r.isPreview; });
    if (view === 'acl' || view === 'scopes' || view === 'admins') return !!me.isAdmin;
    if (view === 'entry' && !me.isGuest) return !!t.entry;
    return !!$('#nav [data-go="' + view + '"]');
  }
  /** Open the page of the current address. In the live demo a locked page is an address too. */
  function goToAddress(how: string) {
    var view = location.hash ? viewOfHash(location.hash) : startPage();
    if (view && mayOpen(view)) return go(view, how);
    if (view && $('#nav [data-lock="' + view + '"]')) { S.lock = view; return go('lock', how); }
    go('catalog', 'replace');
  }
  // Back and Forward (and an address typed over this one): the page changes with it, whatever lies on top of it closes first.
  window.addEventListener('popstate', function () {
    if (!S.data || !S.hashXong) return;
    if (location.hash && !viewOfHash(location.hash)) return;
    $('#modal').classList.remove('on');
    if (S.cur) closeDrawer();
    goToAddress('stay');
  });
  /** `how`: nothing = a step the person can go Back from · 'replace' = the page they start on · 'stay' = the address is already right. */
  /** The «?» in the top bar opens the guide to the open page (test/help-links.test.js checks that each one exists). */
  var GUIDES: any = {
    catalog: 'read-reports', mine: 'read-reports', bo: 'share-a-report#workspaces', charts: 'choose-a-chart',
    explore: 'explore-data', metrics: 'metrics-catalog', conn: 'connect-your-data',
    entry: 'data-entry', lich: 'schedule-a-report', tele: 'schedule-a-report#send-to-telegram-slack-or-teams',
    shares: 'share-a-report#send-a-share-link-to-somebody-without-an-account', people: 'who-can-do-what', acl: 'who-can-do-what', admins: 'who-can-do-what#only-admins',
    scopes: 'data-scopes', nhom: 'share-a-report#groups', health: 'maintain-dixi#read-the-health-page', usage: 'manage-reports#see-who-reads-it',
    trash: 'manage-reports#delete-and-restore', settings: 'maintain-dixi#the-settings-page',
  };
  function go(view: any, how?: string) {
    S.view = view;
    var addr = hashOf(view);
    if (how !== 'stay' && addr !== location.hash && !(view === 'explore' && viewOfHash(location.hash) === 'explore')) {
      try { history[how === 'replace' ? 'replaceState' : 'pushState'](null, '', addr || location.pathname + location.search); } catch (e) {}
    }
    var section = isLibrary(view) ? 'catalog' : view;   // one page, four tabs
    $$('.view').forEach(function (s) { s.classList.toggle('on', s.dataset.view === section); });
    $$('#nav .nav-i').forEach(function (b) { b.setAttribute('aria-current', navActive(b.dataset.go) && (!b.dataset.lock || b.dataset.lock === S.lock) ? 'true' : 'false'); });
    $('#nav').classList.remove('on');
    if ($('#meMenu')) $('#meMenu').classList.remove('on');
    if ($('#helpLink')) $('#helpLink').href = 'help/' + (GUIDES[section] || '');
    if (section === 'account') renderAccount();
    if (section === 'people') renderPeople();
    if (section === 'acl' || section === 'admins' || section === 'people' || section === 'scopes') drawPeopleTabs(section);
    if (section === 'scopes' && window.DIXI_SCOPES) window.DIXI_SCOPES.render($('#scopesWrap'), { confirm: confirmBox, toast: toast });
    if (section === 'catalog') renderCatalog();
    if (section === 'usage') renderUsage();
    if (section === 'trash') renderTrash();
    if (section === 'lock') renderLock();
    // Explore = the hub: drag-and-drop on models · a connection's tables · models (explore-canvas.client.ts).
    if (section === 'explore') { if (window.DIXI_HUB) window.DIXI_HUB.render($('#exWrap')); else if (window.DIXI_EXPLORE) window.DIXI_EXPLORE.render($('#exWrap')); }
    if (section === 'metrics' && window.DIXI_CATALOG) window.DIXI_CATALOG.render($('#ctWrap'));
    if (section === 'charts' && window.DIXI_CHARTS) window.DIXI_CHARTS.render($('#clWrap'));
    if (section === 'nhom') renderGroups();
    if (section === 'bo') renderSets();
    if (section === 'lich') renderSchedules();
    if (section === 'settings') { var kit = { admin: !!(S.data && S.data.me && S.data.me.isAdmin), toast: toast, confirm: confirmBox }; renderSettings(); drawBackup(); drawBranding(); if (window.DIXI_ASSISTANT) window.DIXI_ASSISTANT.settings($('#aiWrap'), kit); if (window.DIXI_MAPS) window.DIXI_MAPS.settings($('#mapWrap'), kit); }
    // Frame page: load on first open.
    var f = document.querySelector('[data-view="' + section + '"] iframe.khung-f');
    if (f) { if (!f.getAttribute('src')) f.setAttribute('src', f.dataset.src); fitFrame(); }
  }
  /** Frame as tall as the rest of the screen — the child page scrolls inside, so its dialogs
   *  always appear centered in the visible area (a content-height frame could put dialogs off screen). */
  function fitFrame() {
    $$('.khung-f').forEach(function (f) {
      var top = f.getBoundingClientRect().top;
      if (top > 0) f.style.height = Math.max(420, window.innerHeight - top) + 'px';
    });
  }
  window.addEventListener('resize', fitFrame);

  // Days the data is stale, counted by period (builtFor), not by build time:
  // rebuilding today but still using numbers from a period 2 weeks ago means the data is still 2 weeks old.
  function ageDays(period: any) {
    if (!period) return null;
    var d = Date.parse(String(period).slice(0, 10) + 'T00:00:00Z');
    if (isNaN(d)) return null;
    var today = Date.parse(S.data.env.today + 'T00:00:00Z');
    return Math.max(0, Math.round((today - d) / 86400000));
  }
  function ageBadge(r: any) {
    return ageLabel(r) + ((r.look || []).length ? ' <button type="button" class="badge b-warn" style="border:0;cursor:pointer;font-family:inherit" data-look="' + esc(r.id) + '" title="' + esc(r.look.join(' · ')) + '">Check figures</button>' : '');
  }
  function ageLabel(r: any) {
    if (!hasData(r)) return '';
    var a = r.age;                       // judged by the server (cockpit-core/age.js): a monthly report is not old after a week
    return a ? '<span class="age age-' + a.state + '" title="' + esc(a.tip) + '">' + esc(a.text) + '</span>' : '<span class="age age-warn">No data</span>';
  }
