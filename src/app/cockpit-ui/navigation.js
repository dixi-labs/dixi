/* Going from one screen to another, framed pages, data-age labels. Part of the cockpit page: see index.js. */
  function go(view) {
    S.view = view;
    var section = view === 'preview' || view === 'tools' ? 'catalog' : view;   // drafts and tools share the catalog list
    $$('.view').forEach(function (s) { s.classList.toggle('on', s.dataset.view === section); });
    $$('#nav .nav-i').forEach(function (b) { b.setAttribute('aria-current', navActive(b.dataset.go) && (!b.dataset.lock || b.dataset.lock === S.lock) ? 'true' : 'false'); });
    $('#nav').classList.remove('on');
    if ($('#meMenu')) $('#meMenu').classList.remove('on');
    if (section === 'account') renderAccount();
    if (section === 'people') renderPeople();
    if (section === 'acl' || section === 'admins' || section === 'people' || section === 'scopes') drawPeopleTabs(section);
    if (section === 'scopes' && window.DIXI_SCOPES) window.DIXI_SCOPES.render($('#scopesWrap'), { confirm: confirmBox, toast: toast });
    if (section === 'catalog') renderCatalog();
    if (section === 'usage') renderUsage();
    if (section === 'trash') renderTrash();
    if (section === 'lock') renderLock();
    // Explore = the hub: drag-and-drop on models · a connection's tables · models (explore-canvas.client.js).
    if (section === 'explore') { if (window.DIXI_HUB) window.DIXI_HUB.render($('#exWrap')); else if (window.DIXI_EXPLORE) window.DIXI_EXPLORE.render($('#exWrap')); }
    if (section === 'metrics' && window.DIXI_CATALOG) window.DIXI_CATALOG.render($('#ctWrap'));
    if (section === 'nhom') renderGroups();
    if (section === 'bo') renderSets();
    if (section === 'lich') renderSchedules();
    if (section === 'settings') { renderSettings(); drawBackup(); drawBranding(); }
    // Frame page: load on first open, keep the #connections / #telegram address so F5 and shared links land in the right place.
    var FRAMES = { conn: 'connections', tele: 'telegram', shares: 'shares', entry: 'entry', health: 'health' };
    if (FRAMES[section]) {
      var f = document.querySelector('[data-view="' + section + '"] iframe');
      if (f && !f.getAttribute('src')) f.setAttribute('src', f.dataset.src);
      fitFrame();
    }
    // Explore keeps its own #explore=… (the question being asked), so it can be bookmarked and sent.
    if (section !== 'explore') { try { history.replaceState(null, '', FRAMES[section] ? '#' + FRAMES[section] : location.pathname + location.search); } catch (e) {} }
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
  function ageDays(period) {
    if (!period) return null;
    var d = Date.parse(String(period).slice(0, 10) + 'T00:00:00Z');
    if (isNaN(d)) return null;
    var today = Date.parse(S.data.env.today + 'T00:00:00Z');
    return Math.max(0, Math.round((today - d) / 86400000));
  }
  function ageBadge(r) {
    return ageLabel(r) + ((r.look || []).length ? ' <button type="button" class="badge b-warn" style="border:0;cursor:pointer;font-family:inherit" data-look="' + esc(r.id) + '" title="' + esc(r.look.join(' · ')) + '">Check figures</button>' : '');
  }
  function ageLabel(r) {
    var p = r.activePeriod;
    if (!p) return '<span class="age age-warn">No data</span>';
    // Measured from the data when Dixi could; otherwise from the period's own date.
    if (r.fresh && r.fresh.empty) return '<span class="age age-old" title="' + esc(r.fresh.text) + '">No data found</span>';
    var n = r.fresh ? r.fresh.behind : ageDays(p);
    var cls = n === null ? 'age-warn' : n <= 2 ? 'age-ok' : n <= 7 ? 'age-warn' : 'age-old';
    var label = n === 0 ? 'Data is for today · published period ' + fmtD(p)
      : 'Data is ' + n + (n === 1 ? ' day' : ' days') + ' old · published period ' + fmtD(p);
    if (r.fresh) return '<span class="age ' + cls + '" title="' + esc(r.fresh.text) + '">' + esc(n === 0 ? 'Up to date' : n + (n === 1 ? ' day behind' : ' days behind')) + '</span>';
    return '<span class="age ' + cls + '" title="' + esc(label) + '">' + esc(periodAge(p)) + '</span>';
  }
