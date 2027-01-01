// ai.client.ts — «Build with AI» (server side: mcp.js, claude-kit.js, ai-chat.js). UI text is English.
//   DIXI_AI.open(element, { reports, mayNew, mayPackage, layout, account }) — BUILD a report, every time: with the AI that is already
//     connected (a prompt to copy), or with any chat (Dixi writes a brief, the person pastes the answer back).
//   DIXI_AI.setup(element) — CONNECT an AI, once: one tab per assistant. Shown in Account → AI access.
// Setting up and building are kept apart on purpose: side by side, people who wanted a report were reading connector steps.
// Plan names and menu paths were read on the vendors' help pages on 19 and 20.12.2026; they change often, and
// «any chat» never depends on them.
(function () {
  'use strict';
  var TABS = [['claude', 'Claude'], ['chatgpt', 'ChatGPT'], ['gemini', 'Gemini'], ['other', 'Other AI apps']];
  var el: any = null, o: Dict = {}, V: any = null, timer = 0;
  function esc(v: any) { return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c as '&']; }); }
  function getJson(r: any) { return r.json().then(function (j: any) { if (!r.ok) throw new Error(j.error || ('HTTP ' + r.status)); return j; }); }
  function post(p: string, b: any) { return fetch(p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) }).then(getJson); }
  function q(s: string) { return el.querySelector(s); }
  function copy(id: string, txt: any, label?: string) { return '<button type="button" class="btn sm" data-aicopy="' + id + '">' + (label || 'Copy') + '</button><textarea hidden id="' + id + '">' + esc(txt) + '</textarea>'; }
  function line(id: string, txt: string) {
    return '<div style="display:flex;gap:8px;align-items:center;margin:4px 0 10px"><code style="flex:1;min-width:0;padding:6px 8px;background:var(--surface-2);border-radius:6px;word-break:break-all;white-space:pre-wrap">' + esc(txt) + '</code>' + copy(id, txt) + '</div>';
  }
  function h(n: number | string, t: string) { return '<h4 style="margin:18px 0 6px">' + n + (t ? ' · ' + t : '') + '</h4>'; }
  function p(t: string) { return '<p style="margin:0 0 4px">' + t + '</p>'; }
  function note(t: string) { return '<p class="note" style="margin:6px 0 0">' + t + '</p>'; }
  function more(title: string, inner: any) { return '<details style="margin:10px 0"><summary class="note" style="cursor:pointer">' + title + '</summary><div style="padding:8px 0 0">' + inner + '</div></details>'; }
  function asks(k: string, ds: any) {
    return ds.map(function (x: any, i: any) { return '<div style="display:flex;gap:8px;align-items:flex-start;margin:6px 0"><span style="flex:1">' + esc(x) + '</span>' + copy('aiQ' + k + i, x) + '</div>'; }).join('');
  }

  // ── connect an AI (Account → AI access) ──────────────────────────────────────
  function panes() {
    var url = location.origin + '/mcp', testHtml = h('Test it', '') + asks('t', ['Which Dixi reports can I open? Tell me in one line what each one shows.']);
    return {
      claude: h(1, 'Add the Dixi plugin')
        + p('The plugin contains the address of this server and the rules for building Dixi reports.')
        + '<p style="margin:6px 0 10px"><a class="btn sm primary" href="_claude/plugin.zip" download>Download the Dixi plugin</a></p>'
        + p('In Claude (web or desktop app), open your plugins, select Add → Upload plugin and choose the zip file.')
        + h(2, 'Sign in')
        + p('Open the Connectors tab of the plugin, connect Dixi and sign in with your Dixi account.')
        + note('Connectors are available on every Claude plan. The Free plan allows one custom connector. On Team and Enterprise, an owner adds the connector first.')
        + testHtml
        + more('The plugin cannot be uploaded: add the connector only', p('In Settings → Connectors → Add custom connector, enter this address and sign in with your Dixi account.') + line('aiUrl', url))
        + more('For developers: Claude Code', p('Run this command in a terminal, then enter <code>/mcp</code> in Claude Code to sign in.') + line('aiCmd', 'claude mcp add --transport http dixi ' + url)
          + p('For the rules, extract the plugin and copy the folders in <code>skills/</code> to <code>~/.claude/skills/</code>.')),
      chatgpt: '<p style="margin:14px 0 4px"><b>ChatGPT on the web: Business, Enterprise and Edu plans</b></p>'
        + p('An admin or owner opens Plugins → + → Add custom MCP server, enters the name Dixi and this address, and selects OAuth.') + line('aiUrlG', url)
        + '<p style="margin:14px 0 4px"><b>Codex: every ChatGPT plan, including Free</b></p>'
        + p('Run these two commands in a terminal. The second command opens the browser to sign in with your Dixi account.')
        + line('aiCx1', 'codex mcp add dixi --url ' + url) + line('aiCx2', 'codex mcp login dixi')
        + note('ChatGPT on the web on a Free, Go, Plus or Pro plan cannot connect. ' + BUILD) + testHtml,
      gemini: '<p style="margin:14px 0 4px"><b>Gemini on the web: personal accounts in the US, in English</b></p>'
        + p('In Settings → Connected Apps → Add a custom app, enter this address.') + line('aiUrlM', url)
        + note('A Dixi admin must allow Google’s sign-in address first: add <code>oauth-redirect.googleusercontent.com</code> to <code>DIXI_OAUTH_REDIRECT_HOSTS</code>.')
        + note('Other Gemini accounts cannot connect. ' + BUILD) + testHtml,
      other: p('<span style="display:block;margin-top:14px">In any app that supports MCP, add a server with this address and sign in with your Dixi account.</span>') + line('aiUrlO', url) + testHtml
        + more('Advanced configuration', p('Transport: Streamable HTTP. Sign-in: OAuth 2.1. Configuration file used by many editors:') + line('aiJson', JSON.stringify({ mcpServers: { dixi: { type: 'http', url: url } } }, null, 2))
          + note('If the app requires a token instead of a sign-in, create one below and send it as <code>Authorization: Bearer …</code>.')
          + note('Sign-in is refused if the app returns to a web address that is not registered in Dixi. Apps on your own computer are always accepted. For other apps, an admin adds the host to <code>DIXI_OAUTH_REDIRECT_HOSTS</code>.'))
    };
  }
  var BUILD = 'To build a report without connecting, open Library → Build with AI and select any AI chat.';
  function setup(box: any) {
    var P: any = panes(), savedTab = ''; try { savedTab = localStorage.getItem('dixi-ai-tab') || ''; } catch (e) { /* private window */ }
    box.innerHTML = '<span class="seg" role="tablist" style="flex-wrap:wrap">' + TABS.map(function (t) { return '<button type="button" role="tab" data-aitab="' + t[0] + '">' + t[1] + '</button>'; }).join('') + '</span>'
      + note('When you sign in to Dixi, select <b>Read and propose changes</b> to let the AI build reports.')
      + TABS.map(function (t) { return '<div data-aipane="' + t[0] + '" hidden>' + P[t[0]].replace(/aiQt0/g, 'aiQt' + t[0]) + '</div>'; }).join('');
    var tab = function (k: any) {
      try { localStorage.setItem('dixi-ai-tab', k); } catch (e) { /* private window */ }
      Array.prototype.forEach.call(box.querySelectorAll('[role=tab]'), function (b) { var on = b.dataset.aitab === k; b.setAttribute('aria-pressed', on); b.setAttribute('aria-selected', on); });
      Array.prototype.forEach.call(box.querySelectorAll('[data-aipane]'), function (x) { x.hidden = x.dataset.aipane !== k; });
    };
    box.onclick = function (e: any) { var t = e.target.closest('[data-aitab]'); if (t) tab(t.dataset.aitab); };
    tab(TABS.some(function (t) { return t[0] === savedTab; }) ? savedTab : 'claude');
  }

  // ── Any chat: brief → paste → preview ───────────────────────────────────────
  var PICKERS = {
    measures: [['so_far', 'Up to the time of the refresh'], ['closed_period', 'Completed days or months only'], ['current_state', 'Current state, e.g. stock on hand']],
    window: [['month', 'Month to date'], ['day', 'One day'], ['week', 'Week to date (from Monday)'], ['quarter', 'Quarter to date'], ['year', 'Year to date'], ['7_days', 'Last 7 days'], ['30_days', 'Last 30 days'], ['12_months', 'Last 12 months'], ['all', 'All dates']],
    windowDong: [['month', 'Last month'], ['day', 'Yesterday']],
    compare: [['previous_month', 'Previous month'], ['previous_year', 'Previous year'], ['previous_week', 'Previous week'], ['previous_day', 'Previous day'], ['none', 'No comparison']]
  };
  function sel(id: string, ds: any, val?: any) { return '<select id="' + id + '">' + ds.map(function (x: any) { return '<option value="' + esc(x[0]) + '"' + (x[0] === val ? ' selected' : '') + '>' + esc(x[1]) + '</option>'; }).join('') + '</select>'; }
  function f(id: string, label: string, inner: string, more?: any) { return '<div class="field" style="flex:1;min-width:170px' + (more || '') + '"><label for="' + id + '">' + label + '</label>' + inner + '</div>'; }
  var TEXTAREA_CSS = 'width:100%;border:1px solid var(--line);border-radius:8px;padding:8px;background:var(--surface);color:var(--text);font:inherit';
  var WHO_BUILDS = 'To build a report, you need Editor access to at least one report. Ask an admin.';
  /** What an AI may change: published reports, and drafts of new ones, which go by the code of the report they become. */
  function editable() {
    var ds = o.reports || [];
    return ds.filter(function (r: any) { return !r.isPreview && !r.external && r.canManage; }).concat(ds.filter(function (r: any) { return r.isPreview && r.choKichHoat && r.canManage && !ds.some(function (x: any) { return x.id === baseOf(r.id); }); })
      .map(function (r: any) { return { id: baseOf(r.id), title: r.title, draft: true, canManage: true }; }));
  }
  function baseOf(id: string) { return String(id).replace(/-preview$/, ''); }
  /** New report or a change: shared by both ways of building. */
  function splitKinds(ds: any) {
    var kinds = (o.mayNew ? [['new', 'New report'], ['app', 'New app']] : []).concat(ds.length ? [['change', 'Change a report']] : []);
    return kinds.length > 1 ? '<p style="margin:0 0 10px"><span class="seg" role="group" aria-label="Action">' + kinds.map(function (k) { return '<button type="button" data-aikind="' + k[0] + '" aria-pressed="' + (V.kind === k[0]) + '">' + k[1] + '</button>'; }).join('') + '</span></p>' : '';
  }
  function describe(ds: any) {
    var isNew = V.kind === 'new', isApp = V.kind === 'app';
    return (isNew || isApp ? '' : f('aiRep', 'Report or app', sel('aiRep', ds.map(function (r: any) { return [r.id, (r.title || r.id) + (r.draft ? ' (draft)' : '')]; }), V.rep)))
      + '<div class="field"><label for="aiWant">' + (isNew ? 'What should the report show?' : isApp ? 'What should people do with the app?' : 'What should change?') + '</label><textarea id="aiWant" rows="4" maxlength="4000" style="' + TEXTAREA_CSS + '" placeholder="'
      + (isNew ? 'e.g. Revenue and orders by region and month, the top 10 stores, a filter by category' : isApp ? 'e.g. Enter an amount, a rate and a number of years, and see the monthly payment and the total interest' : 'e.g. Add a chart of orders by weekday') + '">' + esc(V.want) + '</textarea></div>'
      + (isNew ? '<div id="aiBoCuc"' + (V.layouts.length ? '' : ' hidden') + '>' + f('aiLay', 'Layout from Dashboard builder (optional)', '<select id="aiLay"></select>') + '</div>' : '');
  }
  /** The layouts this person may open. Each entry is the current version; a version opened from the builder is added as it is. */
  function napLayout() {
    var draw = function () {
      var s = q('#aiLay'); if (!s) return;
      var ds = V.layouts.slice(); if (V.layout && !ds.some(function (x: any) { return x[0] === V.layout; })) ds.unshift([V.layout, V.layout]);
      opts(s, ds, 'No layout: the AI suggests one'); s.value = V.layout || ''; q('#aiBoCuc').hidden = !ds.length;
    };
    draw(); if (V.napLay) return; V.napLay = true;
    fetch('_dash/list').then(getJson).then(function (d: any) {
      V.layouts = (d.dashboards || []).filter(function (x: any) { return x.code; }).map(function (x: any) { return [x.code + '-v' + x.current, x.name + ' (' + x.code + '-v' + x.current + ')']; }); draw();
    }).catch(function () { /* the layout is optional */ });
  }
  function chatPane() {
    var ds = editable(), isNew = V.kind === 'new', isApp = V.kind === 'app', rowCss = 'display:flex;gap:0 12px;flex-wrap:wrap', n = isNew ? 1 : 0;
    return splitKinds(ds) + h(1, 'Describe the ' + (isNew ? 'report' : isApp ? 'app' : 'change')) + describe(ds)
      + (isApp ? f('aiTitle', 'App name', '<input id="aiTitle" maxlength="120" placeholder="e.g. Loan calculator">') : '')
      + (isNew ? '<button type="button" class="btn primary" id="aiTiep">Next: choose the data</button>'
        + '<div id="aiBuocDL" hidden>' + h(2, 'Choose the data')
        + '<div style="' + rowCss + '">' + f('aiTitle', 'Report name', '<input id="aiTitle" maxlength="120" placeholder="e.g. Monthly sales">') + f('aiConn', 'Connection', '<select id="aiConn"><option value="">Loading…</option></select>') + '</div>'
        + '<div style="' + rowCss + '">' + f('aiSch', 'Schema', '<select id="aiSch" disabled></select>') + f('aiTbl', 'Main table', '<select id="aiTbl" disabled></select>') + '</div>'
        + '<div style="' + rowCss + '">' + f('aiWin', 'Period', sel('aiWin', PICKERS.window)) + f('aiCmp', 'Compared with', sel('aiCmp', PICKERS.compare)) + '</div>'
        + '<div id="aiHoi"></div>'
        + more('More options', '<div style="' + rowCss + '">' + f('aiTbl2', 'Second table', '<select id="aiTbl2" disabled></select>') + f('aiMeas', 'Data coverage', sel('aiMeas', PICKERS.measures)) + '</div>'
          + '<label class="check"><input type="checkbox" id="aiSample"> <span>Include 3 sample rows from each table</span></label>') : '')
      + '<p class="note" id="aiRieng" style="margin:0 0 10px"></p>'
      + '<button type="button" class="btn primary" id="aiMake">Generate brief</button>'
      + (isNew ? '</div>' : isApp ? '' : ' <button type="button" class="lk" id="aiCoSan" style="margin-left:8px">I already have an answer from the AI</button>')
      + '<div id="aiLoi" aria-live="polite" style="margin-top:10px"></div>'
      + '<div id="aiBuoc2" hidden><div id="aiCoBrief">' + h(2 + n, 'Give the brief to an AI')
      + '<textarea id="aiBrief" rows="5" readonly style="' + TEXTAREA_CSS + ';font:12px ui-monospace,monospace" aria-label="Brief"></textarea>'
      + '<p style="margin:6px 0 0;display:flex;gap:8px;flex-wrap:wrap">' + linkHtml('chatgpt', 'aiBrief', true) + linkHtml('gemini', 'aiBrief') + linkHtml('claude', 'aiBrief') + '<button type="button" class="btn sm" data-aicopy="aiBrief">Copy only</button><button type="button" class="btn sm" id="aiMd">Download .md</button></p>'
      + note('Paste the brief into the chat and send it. Answer any questions from the AI. Keep the chat open until the preview is correct.') + '</div>'
      + h(3 + n, 'Paste the answer')
      + '<p class="note" style="margin:0 0 6px">In the chat, use the Copy button below the reply. Text selected with the mouse can lose the page code.</p>'
      + '<textarea id="aiAns" rows="6" style="' + TEXTAREA_CSS + ';font:12px ui-monospace,monospace" aria-label="Answer from the AI" placeholder="===== FILE: spec.json ====="></textarea>'
      + '<p style="margin:6px 0 0"><button type="button" class="btn primary" id="aiBuild">Check and preview</button></p><div id="aiKq" aria-live="polite" style="margin-top:10px"></div></div>';
  }
  // ── the AI that is already connected: one prompt, the draft comes back by itself ──
  var ASSISTANTS: Dict = { claude: ['Claude', 'https://claude.ai/new'], chatgpt: ['ChatGPT', 'https://chatgpt.com/'], gemini: ['Gemini', 'https://gemini.google.com/app'] };
  /** Copies the text of #id, then opens the assistant. Nothing is put in the address: it would stay in histories and logs. */
  function linkHtml(k: string, id: string, primary?: boolean) { return '<a class="btn sm' + (primary ? ' primary' : '') + '" data-aimo="' + id + '" href="' + ASSISTANTS[k][1] + '" target="_blank" rel="noopener">Copy and open ' + ASSISTANTS[k][0] + '</a>'; }
  function assistantFor(label: any) { return /code|codex/i.test(label) ? '' : /claude/i.test(label) ? 'claude' : /chatgpt|openai/i.test(label) ? 'chatgpt' : /gemini|google/i.test(label) ? 'gemini' : ''; }
  function buildPrompt() {
    var w = (q('#aiWant').value || '').trim(), askText = w ? w + (/[.!?…]$/.test(w) ? '' : '.') + ' ' : '';
    if (V.kind === 'app') return 'Build a new Dixi app ("type": "app" in spec.json). ' + askText + 'Ask me about anything that is unclear, such as a formula, or whether it should show data from Dixi. Send it to Dixi as a draft for me to review.';
    if (V.kind === 'change') { var r = editable().filter(function (x: any) { return x.id === q('#aiRep').value; })[0] || {}; return (r.draft ? 'Continue the Dixi draft «' : 'Change the Dixi report «') + (r.title || r.id) + '» (' + r.id + '): ' + askText + 'Change nothing else. Send it to Dixi as a draft for me to review.'; }
    var l = q('#aiLay') && q('#aiLay').value;
    return 'Build a new Dixi report. ' + askText + (l ? 'Use layout ' + l + ' from Dixi Dashboard builder. ' : '') + 'Ask me about anything that is unclear, such as the data to use and the dates it covers. Send it to Dixi as a draft for me to review.';
  }
  function minePane() {
    var ds = editable(), allowed = o.mayNew || ds.length, label = V.noi.map(function (t: any) { return t.name; }), app: Dict = {}, ownReports = (o.reports || []).filter(function (x: any) { return !x.isPreview; })[0];
    V.noi.forEach(function (t: any) { var k = assistantFor(t.name); if (k) app[k] = 1; });
    var buttons = Object.keys(app).map(function (k, i) { return linkHtml(k, 'aiPrompt', !i); }).join('');
    var H = '<p class="note" style="margin:10px 0 12px">Connected: <b>' + esc(label.filter(function (x: any, i: any) { return label.indexOf(x) === i; }).slice(0, 3).join(', ')) + '</b></p>';
    if (allowed && !V.noi.some(function (t: any) { return t.scope === 'edit'; })) H += '<div class="callout">This connection can only read reports. To build reports, connect again and allow changes.</div>';
    if (allowed) H += splitKinds(ds) + describe(ds)
      + '<div class="field"><label for="aiPrompt">Prompt for your AI</label><textarea id="aiPrompt" rows="4" readonly style="' + TEXTAREA_CSS + ';background:var(--surface-2)"></textarea></div>'
      + '<p style="margin:0;display:flex;gap:8px;flex-wrap:wrap">' + buttons + '<button type="button" class="btn sm' + (buttons ? '' : ' primary') + '" data-aicopy="aiPrompt">' + (buttons ? 'Copy only' : 'Copy prompt') + '</button></p>'
      + note('Paste the prompt into your AI and answer its questions. The draft then appears in Library → Drafts. Check it there' + (o.mayPackage ? ' and click Publish.' : '. An admin publishes it.'));
    var askText = ['Which Dixi reports can I open? Tell me in one line what each one shows.', 'In the Dixi report «' + (ownReports ? ownReports.title : 'Weekly sales') + '», what changed since the previous period? Quote the numbers and the period.'];
    return H + (allowed ? more('Ask about your reports instead', asks('m', askText)) : note('AI can answer questions about the reports you can open. ' + WHO_BUILDS) + asks('m', askText));
  }
  function showError(box: any, m: any) { box.innerHTML = '<div class="callout" style="white-space:pre-wrap">' + esc(m) + '</div>'; }
  function opts(s: any, ds: any, blank?: string) { s.innerHTML = (blank ? '<option value="">' + blank + '</option>' : '') + ds.map(function (x: any) { return '<option value="' + esc(x[0]) + '">' + esc(x[1]) + '</option>'; }).join(''); s.disabled = !ds.length; }
  function remind() {
    if (V.kind === 'app') { q('#aiRieng').className = 'note'; q('#aiRieng').textContent = 'No data is sent. An app made this way has no data source. For an app that shows your data, use an AI that is connected to Dixi.'; return; }
    var n = q('#aiRieng'), useSample = V.kind === 'new' && q('#aiSample').checked;
    n.className = useSample ? 'callout' : 'note';
    n.textContent = useSample ? 'The brief will contain 3 real rows from each table. They are sent to the provider of the chat you paste the brief into. Do not include them if the data is sensitive.'
      : V.kind === 'change' ? 'No data rows are sent. The brief contains the SQL and the page of the report, and the entries of the company handbook that always apply or are about its tables.' : 'No data rows are sent. The brief contains table and column names, and the entries of the company handbook that always apply or are about these tables.';
  }
  function napConn() {
    var turn = ++V.luot, box = q('#aiLoi');
    fetch('_explore/sources').then(getJson).then(function (d: any) {
      if (turn !== V.luot || !q('#aiConn')) return;
      var ds = (d.sources || []).filter(function (s: any) { return s.type !== 'report'; }).map(function (s: any) { return [s.id, s.name + ' (' + s.typeName + ')']; });
      opts(q('#aiConn'), ds, ds.length ? 'Choose…' : 'No database connections');
      if (ds.length === 1) { q('#aiConn').value = ds[0][0]; napSch(); }
    }).catch(function (e: any) { showError(box, e.message); });
  }
  function napSch() {
    var c = q('#aiConn').value, turn = ++V.luot; opts(q('#aiSch'), []); opts(q('#aiTbl'), []); opts(q('#aiTbl2'), []); if (!c) return;
    q('#aiSch').innerHTML = '<option>Loading…</option>';
    post('_explore/schemas', { conn: c }).then(function (d: any) {
      if (turn !== V.luot) return;
      opts(q('#aiSch'), d.schemas.map(function (x: any) { return [x, x]; }), d.schemas.length > 1 ? 'Choose…' : '');
      if (d.schemas.length === 1) napTbl();
    }).catch(function (e: any) { if (turn === V.luot) { opts(q('#aiSch'), []); showError(q('#aiLoi'), e.message); } });
  }
  function napTbl() {
    var turn = ++V.luot, sch = q('#aiSch').value; opts(q('#aiTbl'), []); opts(q('#aiTbl2'), []); if (!sch) return;
    q('#aiTbl').innerHTML = '<option>Loading…</option>';
    post('_explore/tables', { conn: q('#aiConn').value, schema: sch }).then(function (d: any) {
      if (turn !== V.luot) return;
      var ds = d.tables.map(function (x: any) { return [x.name, x.name]; });
      opts(q('#aiTbl'), ds, 'Choose…'); opts(q('#aiTbl2'), ds, 'None');
    }).catch(function (e: any) { if (turn === V.luot) { opts(q('#aiTbl'), []); showError(q('#aiLoi'), e.message); } });
  }
  function ageText() {
    var m = q('#aiMeas').value, w = q('#aiWin'), oldValue = w.value, ds = m === 'closed_period' ? PICKERS.windowDong : PICKERS.window;
    opts(w, ds); if (ds.some(function (x) { return x[0] === oldValue; })) w.value = oldValue;
    w.disabled = q('#aiCmp').disabled = m === 'current_state';
  }
  function writeBrief() {
    var box = q('#aiLoi'), b, btn = q('#aiMake');
    if (V.kind === 'change') b = { report: q('#aiRep').value, want: q('#aiWant').value };
    else if (V.kind === 'app') b = { app: true, title: q('#aiTitle').value, want: q('#aiWant').value };
    else {
      if (!q('#aiTitle').value.trim()) q('#aiTitle').focus();
      var sch = q('#aiSch').value, m = q('#aiMeas').value, t = [q('#aiTbl').value, q('#aiTbl2').value].filter(function (x, i, a) { return x && a.indexOf(x) === i; });
      b = { title: q('#aiTitle').value, want: q('#aiWant').value, layout: q('#aiLay').value, connection: q('#aiConn').value, tables: t.map(function (x) { return { schema: sch, table: x }; }),
        measures: m, runs: 'once_a_day', sample: q('#aiSample').checked, time_column: q('#aiTime') ? q('#aiTime').value : '' };
      if (m !== 'current_state') { (b as Dict).window = q('#aiWin').value; (b as Dict).compare = q('#aiCmp').value; }
    }
    btn.disabled = true; box.innerHTML = '<p class="note">' + (V.kind === 'change' ? 'Reading the report…' : V.kind === 'app' ? 'Writing the brief…' : 'Analyzing the table…') + '</p>';
    post('_ai/brief', b).then(function (d: any) {
      if (d.ask) {
        // What the table itself could not answer, e.g. two date columns.
        var c = (d.ask || []).filter(function (x: any) { return x.id === 'time_column'; })[0];
        if (c) { q('#aiHoi').innerHTML = f('aiTime', 'Event date column', sel('aiTime', c.options.map(function (x: any) { return [x, x]; }))); box.innerHTML = '<div class="callout">This table has several date columns. Select one above and generate the brief again.</div>'; return; }
        return showError(box, (d.problems || []).join(' ') || (d.ask || []).map(function (x: any) { return x.question; }).join(' '));
      }
      V.kq = d; V.goc = ''; q('#aiBrief').value = d.brief;
      var vd = (d.examples || []).filter(function (x: any) { return x.reads; })[0];
      box.innerHTML = (vd ? '<p class="note">Data range if refreshed now: <b>' + esc(vd.reads) + '</b></p>' : '') + (d.problems || []).map(function (x: any) { return '<div class="callout">' + esc(x) + '</div>'; }).join('');
      q('#aiBuoc2').hidden = false; q('#aiCoBrief').hidden = false; q('#aiKq').innerHTML = '';
      q('#aiBrief').scrollIntoView({ block: 'center', behavior: 'smooth' });
    }).catch(function (e: any) { showError(box, e.message); }).then(function () { btn.disabled = false; });
  }
  /** What to copy back into the chat, written by the server WITH the files: a free chat forgets them when its tab closes. */
  function remember(box: any, b: any) {
    return post('_ai/fix', Object.assign({ report: (V.kq || {}).report, app: V.kind === 'app', base: V.goc || '', text: V.vua || '' }, b)).then(function (d: any) {
      var c = document.createElement('div');
      c.innerHTML = copy('aiErr', d.message, 'Copy message for the AI') + '<span class="note"> The message includes the files and also works in a new chat. Paste the reply above and click the button again.</span>';
      box.appendChild(c); return d;
    });
  }
  function buildAsk() {
    var box = q('#aiKq'), btn = q('#aiBuild'), d = V.kq || {}, text = q('#aiAns').value;
    if (!text.trim()) return showError(box, 'Paste the answer from the AI first.');
    btn.disabled = true; box.innerHTML = '<p class="note">Checking the files…</p>'; clearTimeout(timer); V.vua = text;
    post('_ai/paste', Object.assign({ text: text, base: V.goc || '', note: q('#aiWant').value }, d.report ? { report: d.report } : { code: d.code, title: d.title })).then(function (r: any) {
      V.goc = r.text || V.goc; V.vua = '';                          // the next answer may hold the changed files only
      box.innerHTML = '<p class="note">Files accepted. ' + (V.kind === 'app' ? 'Building the preview…' : 'Building the preview with real data…') + '</p>';
      follow(r.report, r.preview, r.version, 0);
    }).catch(function (e: any) { showError(box, e.message); return remember(box, { error: e.message }).catch(function () { /* the message above is enough */ }); })
      .then(function () { btn.disabled = false; });
  }
  function follow(id: any, pre: any, v: any, n: any) {
    var box = q('#aiKq'); if (!box || !document.body.contains(box)) return;      // the dialog was closed: the build goes on
    fetch('_ai/status?report=' + encodeURIComponent(id), { cache: 'no-store' }).then(getJson).then(function (d: any) {
      var s = d.preview || {};
      if (s.phase === 'san-sang') tryPreview(box, pre, v);
      else if (s.phase === 'loi') {
        var m = 'The preview could not be built: ' + (s.error || 'see the log') + '\n\n' + (s.recent_log || []).slice(-6).join('\n');
        showError(box, m); remember(box, { error: m }).catch(function () { /* shown above */ });
      } else if (n < 200) { if (s.step) box.innerHTML = '<p class="note">Building the preview… ' + esc(s.step) + '</p>'; timer = setTimeout(function () { follow(id, pre, v, n + 1); }, 1500); }
      else box.innerHTML = '<p class="note">The preview is still being built. You can close this window. The report will be available in Library → Drafts.</p>';
    }).catch(function (e: any) { showError(box, e.message); });
  }
  /** Built is not the same as drawn: open the page here, let it try its own filters (#dixi-check, inject-lean.mjs) and say how it went. */
  function tryPreview(box: any, pre: any, v: any) {
    var url = 'r/' + encodeURIComponent(pre);
    box.innerHTML = '<div id="aiTt"><p class="note">Data loaded. Checking the page display…</p></div>'
      + '<iframe id="aiXem" title="Preview" src="' + url + '?frame=1&v=' + encodeURIComponent(v || '') + '#dixi-check" style="width:100%;height:440px;border:1px solid var(--line);border-radius:8px;background:#fff;margin:8px 0"></iframe>'
      + '<p style="margin:0 0 12px"><a class="btn sm" href="' + url + '" target="_blank" rel="noopener">Open the preview in a new tab</a></p>'
      + '<div class="field"><label for="aiKhac">Requested change</label><textarea id="aiKhac" rows="2" maxlength="4000" style="' + TEXTAREA_CSS + '" placeholder="' + (V.kind === 'app' ? 'e.g. Add a button that clears all fields' : 'e.g. Use the same color for each carrier in every chart') + '"></textarea></div>'
      + '<button type="button" class="btn sm" id="aiNho">Generate request for the AI</button><div id="aiNhoKq" aria-live="polite" style="margin-top:8px"></div>';
    var done = false, f = q('#aiXem'), timer: any;
    var finish = function (d: any) {
      if (done) return; done = true; clearTimeout(timer); window.removeEventListener('message', listener);
      var t = q('#aiTt'); if (!t || !f.isConnected) return;
      if (!d) { t.innerHTML = '<p class="note">The preview was built, but the automatic page check did not complete. Review the page below before publishing.</p>'; return; }
      if (!d.ok) {
        var m = 'The data was loaded, but the page could not be displayed:\n' + (d.errors || []).map(function (x: any) { return '• ' + String(x).slice(0, 300); }).join('\n');
        showError(t, m); remember(t, { error: 'The SQL ran and the data arrived, but the page fails while drawing:\n' + (d.errors || []).join('\n') }).catch(function () { /* shown above */ });
        return;
      }
      t.innerHTML = '<p><b>The preview is ready.</b> ' + (V.kind === 'app' ? 'The page opens without errors. ' : 'The page and its filters work. ') + (V.kind === 'app' ? (o.mayPackage ? 'Try it, then click Publish in Library → Drafts.' : 'Try it. The draft waits in Library → Drafts until an admin publishes it.') : o.mayPackage ? 'Check the figures, then click Publish in Library → Drafts.' : 'Check the figures. The draft waits in Library → Drafts until an admin publishes it.') + (V.kind === 'app' ? ' Viewers cannot see the app until it is published.' : ' Viewers cannot see the report until it is published.') + '</p>'
        + (d.wide ? '<div class="callout">The page is wider than this window and scrolls horizontally. It may be difficult to read on a phone.</div>' : '');
    };
    // The page runs in a sandbox without an origin, so the sender is recognised by its window. Its text is shown escaped.
    var listener = function (e: any) { if (e.source === f.contentWindow && e.data && e.data.dixi === 'page-check') finish(e.data); };
    window.addEventListener('message', listener); timer = setTimeout(function () { finish(null); }, 25000);
  }

  // ── the dialog: one question first (how), then one form ──────────────────────
  function choiceCard(way: string, label: string, cardTitle: string, linkHtml: string, buttons: string) {
    return '<div style="flex:1 1 260px;border:1px solid var(--line);border-radius:12px;padding:14px;display:flex;flex-direction:column;gap:6px"><span class="note" style="margin:0">' + label + '</span><b style="font-size:15px">' + cardTitle + '</b><span style="flex:1">' + linkHtml + '</span>'
      + '<span><button type="button" class="btn' + (way === 'connect' ? ' primary' : '') + '" data-aiway="' + way + '">' + buttons + '</button></span></div>';
  }
  function homePane() {
    var allowed = o.mayNew || editable().length;
    return (allowed ? '' : note(WHO_BUILDS + ' With a connected AI, you can ask questions about the reports you can open.'))
      + '<div style="display:flex;gap:12px;flex-wrap:wrap;margin-top:12px">'
      + (V.tat ? '' : choiceCard('connect', 'Recommended · set up once', 'Connect your AI', 'Claude, ChatGPT or another AI reads your data, builds the draft and sends it to Dixi. It has the same access as you.', 'How to connect'))
      + (allowed ? choiceCard('any', 'Free · no setup', 'Use any AI chat', 'Dixi writes a brief. Paste it into ChatGPT, Gemini or another chat, then paste the answer here.', 'Start') : '') + '</div>';
  }
  function draw(way: any) {
    V.way = way; clearTimeout(timer); V.kq = null; V.goc = ''; V.luot++;
    var changeHtml = way === 'mine' ? (o.mayNew || editable().length ? '<button type="button" class="lk" data-aiway="any">Use any AI chat instead</button> · ' : '') + '<button type="button" class="lk" data-aiway="connect">Connection settings</button>'
      : way === 'any' && V.noi.length ? '<button type="button" class="lk" data-aiway="mine">Use your connected AI instead</button>'
      : way === 'any' && !V.tat ? 'Your AI can do this without copying and pasting: <button type="button" class="lk" data-aiway="connect">connect it once</button>' : '';
    el.innerHTML = '<p class="note" style="margin-top:0">AI builds a draft. Viewers cannot see it until ' + (o.mayPackage ? 'you publish it' : 'an admin publishes it') + '.' + (changeHtml ? '<br>' + changeHtml : '') + '</p>'
      + (way === 'mine' ? minePane() : way === 'any' ? chatPane() : homePane());
    if (q('#aiLay')) napLayout();
    if (q('#aiPrompt')) q('#aiPrompt').value = buildPrompt();
    if (way === 'any') remind();
  }
  function keepInputs() { if (q('#aiWant')) V.want = q('#aiWant').value; if (q('#aiRep')) V.rep = q('#aiRep').value; }
  function open(box: any, opt: any) {
    el = box; o = opt || {}; clearTimeout(timer);
    var ds = editable(), allowed = o.mayNew || ds.length;
    V = { luot: 0, kq: null, kind: o.report && ds.some(function (r: any) { return r.id === o.report; }) || (!o.mayNew && ds.length) ? 'change' : 'new', want: '', rep: o.report || '', layout: o.layout || '', layouts: [], napLay: false, noi: [], tat: false, way: '' };
    var mine = V, saved = ''; try { saved = localStorage.getItem('dixi-ai-way') || ''; } catch (e) { /* private window */ }
    el.innerHTML = '<p class="note">Loading…</p>';
    // Connected = an app that signed in, or a token that was used at least once. Those people never see the set-up again.
    fetch('_mcp_tokens', { cache: 'no-store' }).then(getJson).catch(function () { return {}; }).then(function (j: any) {
      if (mine !== V || !document.body.contains(el)) return;
      V.tat = j.enabled === false;
      V.noi = V.tat ? [] : (j.tokens || []).filter(function (t: any) { return t.status === 'active' && (t.kind === 'app' || t.lastUsed); }).sort(function (a: any, b: any) { return (b.lastUsed || 0) - (a.lastUsed || 0); });
      // Opened with a layout = «Write the brief» in Dashboard builder; its own window already has the prompt for a connected AI.
      draw(allowed && (o.layout || saved === 'any' || (saved && !V.noi.length)) ? 'any' : V.noi.length ? 'mine' : 'home');
    });
    el.onclick = function (e: any) {
      var a1 = e.target.closest('[data-aimo]');
      if (a1) {
        if (a1.dataset.aimo === 'aiPrompt' && missing()) { e.preventDefault(); return; }
        var t1 = q('#' + a1.dataset.aimo); if (navigator.clipboard) navigator.clipboard.writeText(t1.value).catch(function () { /* «Copy only» selects the text */ });
        return;
      }
      var t = e.target.closest('button'); if (!t) return;
      if (t.dataset.aicopy === 'aiPrompt' && missing()) { e.stopPropagation(); return; }
      if (t.dataset.aiway) {
        var w = t.dataset.aiway; keepInputs();
        if (w === 'connect') { if (o.account) o.account(); return; }
        try { if (w === 'any') localStorage.setItem('dixi-ai-way', V.noi.length ? 'any' : 'any-until-connected'); else localStorage.removeItem('dixi-ai-way'); } catch (x) { /* private window */ }
        return draw(w);
      }
      if (t.dataset.aikind) { keepInputs(); V.kind = t.dataset.aikind; return draw(V.way); }
      if (t.id === 'aiTiep') {
        if (q('#aiWant').value.trim().length < 10 && !q('#aiLay').value) return showError(q('#aiLoi'), 'Describe the report in at least 10 characters, or select a layout.');
        q('#aiLoi').innerHTML = ''; t.style.display = 'none'; q('#aiBuocDL').hidden = false; nameFromLayout(); napConn(); q('#aiTitle').focus(); return;
      }
      if (t.id === 'aiCoSan') { V.kq = { report: q('#aiRep').value }; V.goc = ''; q('#aiBuoc2').hidden = false; q('#aiCoBrief').hidden = true; q('#aiKq').innerHTML = ''; q('#aiAns').focus(); return; }
      if (t.id === 'aiMake') return writeBrief();
      if (t.id === 'aiBuild') return buildAsk();
      if (t.id === 'aiNho') { var result = q('#aiNhoKq'); result.innerHTML = ''; return remember(result, { want: q('#aiKhac').value }).catch(function (er: any) { showError(result, er.message); }); }
      if (t.id === 'aiMd') {
        var a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([q('#aiBrief').value], { type: 'text/markdown' }));
        a.download = 'dixi-brief-' + ((V.kq || {}).report || (V.kq || {}).code || 'report') + '.md'; document.body.appendChild(a); a.click();
        setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1500);
      }
    };
    el.oninput = function (e: any) { if (q('#aiPrompt') && e.target.id === 'aiWant') { q('#aiPrompt').value = buildPrompt(); e.target.style.borderColor = ''; } };
    el.onchange = function (e: any) {
      var id = e.target.id;
      if (id === 'aiConn') napSch(); else if (id === 'aiSch') napTbl(); else if (id === 'aiMeas') ageText(); else if (id === 'aiSample') remind();
      else if (id === 'aiLay') { V.layout = e.target.value; nameFromLayout(); }
      else if (id === 'aiRep' && V.kq) { V.kq = null; V.goc = ''; q('#aiBuoc2').hidden = true; q('#aiKq').innerHTML = ''; }
      if (q('#aiPrompt')) q('#aiPrompt').value = buildPrompt();
      if (['aiConn', 'aiSch', 'aiTbl'].indexOf(id) >= 0 && q('#aiHoi')) q('#aiHoi').innerHTML = '';
    };
  }
  /** A prompt without a request builds nothing useful: say so instead of copying it. */
  function missing() {
    if (q('#aiWant').value.trim() || (V.kind === 'new' && q('#aiLay').value)) return false;
    q('#aiWant').style.borderColor = 'var(--err)'; q('#aiWant').focus(); return true;
  }
  function nameFromLayout() {
    var t = q('#aiTitle'), x = V.layouts.filter(function (y: any) { return y[0] === V.layout; })[0];
    if (t && x && !t.value.trim() && !/^untitled/i.test(x[1])) t.value = x[1].replace(/ \(DB-[^)]*\)$/, '');
  }
  window.DIXI_AI = { open: open, setup: setup };
})();
