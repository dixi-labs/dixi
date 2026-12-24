/* Account settings and AI access (personal tokens). Part of the cockpit page: see index.js. */
  // ── Account page (12.12.2026): my profile, preferences, my access, sign out ─────────
  function renderAccount() {
    var d = S.data; if (!d || !$('#accWrap')) return;
    var me = d.me, pf = me.profile || {};
    if (me.isGuest) { $('#accWrap').innerHTML = '<div class="empty">Guests have no account.</div>'; return; }
    var ds = (d.reports || []).filter(function (r: any) { return !r.isPreview && r.vai; });
    var byRole: Dict = {}; ds.forEach(function (r: any) { byRole[r.vai] = (byRole[r.vai] || 0) + 1; });
    var summary = me.isAdmin ? 'You are an <b>admin</b>: you can view and manage all reports.'
      : ['chu', 'sua', 'xem'].filter(function (v) { return byRole[v]; }).map(function (v) {
        return byRole[v] + ' ' + ({ chu: 'as owner', sua: 'as editor', xem: 'as viewer' })[v];
      }).join(' · ') || 'No reports are shared with you.';
    var opt = function (v: string, t: string) { return '<option value="' + v + '"' + (pf.start === v ? ' selected' : '') + '>' + t + '</option>'; };
    $('#accWrap').innerHTML =
      '<div class="card"><h3 style="margin-top:0">Profile</h3>'
      + '<div class="field"><label>Email</label><input value="' + esc(me.email) + '" readonly></div>'
      + '<div class="field"><label for="accName">Display name</label><input id="accName" maxlength="60" value="' + esc(pf.name) + '" placeholder="' + esc(me.ssoName && me.ssoName !== me.email ? me.ssoName : 'e.g. Minh Tran') + '"></div>'
      + '<div class="field"><label for="accStart">Start page</label><select id="accStart" class="sel">'
      + opt('', 'Default') + opt('bo', 'Workspaces') + opt('catalog', 'Reports') + opt('tools', 'Tools') + opt('lich', 'Schedules') + '</select></div>'
      + '<div class="field"><label>Language</label><span id="accLangSlot"></span></div>'
      + '<button class="btn primary" id="accSave">Save</button></div>'
      + '<div class="card"><h3 style="margin-top:0">Your access</h3><p>' + summary + '</p>'
      + (ds.length && !me.isAdmin ? '<table class="tbl" style="width:100%;border-collapse:collapse"><thead><tr><th style="text-align:left">Report</th><th style="text-align:left">Code</th><th style="text-align:left">Role</th></tr></thead><tbody>'
        + ds.map(function (r: any) { return '<tr><td>' + esc(r.title) + '</td><td>' + esc(r.ma || r.id) + '</td><td>' + esc(r.vaiText || r.vai) + '</td></tr>'; }).join('')
        + '</tbody></table><p class="note">To request access, contact the report owner.</p>' : '')
      + '</div>'
      + '<div class="card" id="accMcp"><h3 style="margin-top:0">AI access</h3><div class="empty">Loading…</div></div>'
      + '<div class="card"><h3 style="margin-top:0">Session</h3>'
      + (window.DIXI_CFG.logout
        ? '<a class="btn" href="' + esc(window.DIXI_CFG.logout) + '" target="_top">Sign out</a>'
        : '<p class="note">Close the browser to sign out.</p>')
      + '</div>';
    // Language picker (dixi-i18n.js), same as in the account menu: applies at once, kept in localStorage.
    if (window.DIXI_I18N && $('#accLangSlot')) $('#accLangSlot').appendChild(window.DIXI_I18N.picker());
    drawMcp();
  }
  // ── AI access (MCP, mcp.js): personal tokens. The raw token is shown ONCE, right after creating it. ──
  function drawMcp(fresh?: any) {
    var box = $('#accMcp'); if (!box) return;
    var me = S.data.me;
    fetch('_mcp_tokens' + (me.isAdmin && S.mcpAll ? '?all=1' : ''), { cache: 'no-store' })
      .then(function (r) { return r.json(); }).then(function (j: any) {
        var url = location.origin + '/mcp';
        var dayOf = function (ms: any) { return ms ? vnISO(ms).slice(0, 10) : '—'; };
        var h = '<h3 style="margin-top:0">AI access</h3>'
          + '<p>Connect Claude, ChatGPT or another AI assistant to your reports. Its access is limited to your own permissions.'
          + (j.enabled !== false && (j.tokens || []).some(function (t: any) { return t.status === 'active' && t.email === me.email; }) ? ' <button class="lk" id="mcpBuild">Build a report with AI</button>' : '') + '</p>'
          + '<ul class="note" style="margin-top:0"><li>Read: list reports and read their data model and data.</li>'
          + '<li>Read and propose changes: the same, and also send changes. Changes take effect only after they are published.</li>'
          + '<li>It cannot change access, connections, schedules or admins, or delete anything.</li></ul>';
        if (j.enabled === false) h += '<div class="empty">AI access is turned off (DIXI_MCP=0).</div>';
        else h += '<details id="mcpSetup"' + (S.mcpSetup || !(j.tokens || []).length ? ' open' : '') + ' style="margin:0 0 12px"><summary style="cursor:pointer"><b>Connect an AI</b></summary><div id="mcpSetupBox" style="padding-top:10px"></div></details>'
          + '<details id="gitSetup"' + (S.gitSetup ? ' open' : '') + ' style="margin:0 0 12px"><summary style="cursor:pointer"><b>Reports in git</b></summary><div style="padding-top:10px">'
          + '<p style="margin-top:0">Keep the files of your reports in git and send them from a command line or from CI. A push makes a draft. Readers see it after it is published.</p>'
          + '<ol class="note"><li>Download the command and commit it next to your reports. It requires Node 18 or later.</li><li>Create a token below with the scope “Read and propose changes”.</li><li>Set the address and the token, then run the command:</li></ol>'
          + '<pre translate="no" style="white-space:pre-wrap;word-break:break-all">DIXI_URL=' + esc(location.origin) + '\nDIXI_TOKEN=…\n\nnode dixi.mjs pull sales reports\nnode dixi.mjs push reports --dry-run\nnode dixi.mjs push reports</pre>'
          + '<div class="actions"><a class="btn" href="_git/dixi.mjs" download="dixi.mjs">Download dixi.mjs</a><a class="btn" href="help/git" target="_blank" rel="noopener">Open the guide</a></div></div></details>';
        if (fresh) {
          h += '<div class="card" style="border-color:var(--ok,#0aac23)"><b>Copy your new token now. It will not be shown again.</b>'
            + '<div class="field" style="margin-top:8px"><input id="mcpTok" readonly value="' + esc(fresh) + '" style="font-family:ui-monospace,monospace"></div>'
            + '<button class="btn" id="mcpCopy">Copy token</button>'
            + '<p class="note" style="margin-top:12px">Claude Code (run in a terminal):</p>'
            + '<pre style="white-space:pre-wrap;word-break:break-all">claude mcp add --transport http dixi ' + esc(url) + ' --header "Authorization: Bearer ' + esc(fresh) + '"</pre>'
            + '<p class="note">Claude Desktop (add to claude_desktop_config.json, then restart):</p>'
            + '<pre style="white-space:pre-wrap;word-break:break-all">' + esc(JSON.stringify({ mcpServers: { dixi: { command: 'npx', args: ['-y', 'mcp-remote', url, '--header', 'Authorization: Bearer ' + fresh] } } }, null, 2)) + '</pre></div>';
        }
        h += '<h4 style="margin:16px 0 2px">Tokens</h4><p class="note" style="margin:0 0 8px">For the git command and for apps that cannot sign in. Most AI apps sign in with your Dixi account and do not require a token.</p>'
          + '<div class="row" style="display:flex;gap:8px;flex-wrap:wrap;align-items:flex-end">'
          + '<div class="field" style="flex:1;min-width:160px"><label for="mcpName">Token name</label><input id="mcpName" maxlength="60" placeholder="e.g. Claude on my laptop"></div>'
          + '<div class="field"><label for="mcpScope">Scope</label><select id="mcpScope" class="sel"><option value="read">Read only (recommended)</option><option value="edit">Read and propose changes</option></select></div>'
          + '<div class="field"><label for="mcpDays">Expires after</label><select id="mcpDays" class="sel"><option value="30">30 days</option><option value="90" selected>90 days</option><option value="180">180 days</option><option value="365">365 days</option></select></div>'
          + '<div class="field"><button class="btn primary" id="mcpNew">Create token</button></div></div>'
          ;
        var ds = j.tokens || [];
        if (me.isAdmin) h += '<label class="note" style="display:block;margin:6px 0"><input type="checkbox" id="mcpAll"' + (S.mcpAll ? ' checked' : '') + '> Show the tokens of all users</label>';
        h += ds.length
          ? '<table class="tbl" style="width:100%;border-collapse:collapse"><thead><tr>'
            + (S.mcpAll ? '<th style="text-align:left">Person</th>' : '')
            + '<th style="text-align:left">Name</th><th style="text-align:left">Scope</th><th style="text-align:left">Expires</th><th style="text-align:left">Last used</th><th style="text-align:right">Calls</th><th style="text-align:left">Status</th><th></th></tr></thead><tbody>'
            + ds.map(function (t: any) {
              return '<tr>' + (S.mcpAll ? '<td>' + esc(t.email) + '</td>' : '')
                + '<td>' + esc(t.name) + (t.kind === 'app' ? ' <span class="note">(connected app)</span>' : '') + '</td><td>' + esc(t.scope === 'edit' ? 'Read and propose changes' : 'Read') + '</td>'
                + '<td>' + dayOf(t.expires) + '</td><td>' + dayOf(t.lastUsed) + '</td><td style="text-align:right">' + (t.calls || 0) + '</td>'
                + '<td>' + esc(t.status === 'active' ? 'Active' : t.status === 'expired' ? 'Expired' : 'Revoked') + '</td>'
                + '<td>' + (t.status === 'active' ? '<button class="btn sm" data-mcprevoke="' + esc(t.id) + '">Revoke</button>' : '') + '</td></tr>';
            }).join('') + '</tbody></table>'
          : '<p class="note">No tokens.</p>';
        if (me.isAdmin && S.mcpAll && ds.some(function (t: any) { return t.status === 'active'; })) h += '<p><button class="btn danger" id="mcpRevokeAll">Revoke all active tokens</button></p>';
        box.innerHTML = h;
        if (S.mcpCuon) { S.mcpCuon = false; box.scrollIntoView({ block: 'start' }); }
        var q = function (id: string) { return box.querySelector(id); };
        if (q('#mcpCopy')) q('#mcpCopy').onclick = function () { navigator.clipboard.writeText(fresh).then(function () { toast('Copied.'); }); };
        if (q('#mcpBuild')) q('#mcpBuild').onclick = function () { openAi(); };
        if (q('#mcpSetupBox') && window.DIXI_AI) window.DIXI_AI.setup(q('#mcpSetupBox'));
        if (q('#mcpSetup')) q('#mcpSetup').ontoggle = function () { S.mcpSetup = this.open; };
        if (q('#gitSetup')) q('#gitSetup').ontoggle = function () { S.gitSetup = this.open; };
        if (q('#mcpAll')) q('#mcpAll').onchange = function () { S.mcpAll = this.checked; drawMcp(); };
        q('#mcpNew').onclick = function () {
          var b = this; b.disabled = true;
          post('_mcp_tokens', { name: q('#mcpName').value, scope: q('#mcpScope').value, days: Number(q('#mcpDays').value) })
            .then(function (r: any) { drawMcp(r.token); }).catch(function (e: any) { toast(e.message, true); b.disabled = false; });
        };
        Array.prototype.forEach.call(box.querySelectorAll('[data-mcprevoke]'), function (b) {
          b.onclick = function () {
            if (!confirm('Revoke this token? AI access through it ends immediately.')) return;
            post('_mcp_tokens/revoke', { id: b.getAttribute('data-mcprevoke') }).then(function () { toast('Token revoked.'); drawMcp(); }).catch(function (e: any) { toast(e.message, true); });
          };
        });
        if (q('#mcpRevokeAll')) q('#mcpRevokeAll').onclick = function () {
          if (!confirm('Revoke all active AI tokens of all users?')) return;
          post('_mcp_tokens/revoke', { all: true }).then(function (r: any) { toast(r.revoked + ' token(s) revoked.'); drawMcp(); }).catch(function (e: any) { toast(e.message, true); });
        };
      }).catch(function (e: any) { box.innerHTML = '<h3 style="margin-top:0">AI access</h3><div class="empty">Could not load: ' + esc(e.message) + '</div>'; });
  }
  function saveAccount() {
    var b = $('#accSave'); if (b) b.disabled = true;
    post('_profile', { name: ($('#accName') || {}).value || '', start: ($('#accStart') || {}).value || '' })
      .then(function (j: any) { toast(j.message || 'Saved.'); S.sig = ''; return load(); })
      .then(function () { renderAccount(); })
      .catch(function (e: any) { toast(e.message, true); if (b) b.disabled = false; });
  }

