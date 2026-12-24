// assistant-settings.client.ts — Settings → «AI assistant» (admins) and «Ask on this report» in a report's Sharing tab (its owner).
// Server side: assistant.js and ai-gateway.js. The key goes to the server once and never comes back.
(function () {
  'use strict';
  var K: Dict = {}, D: any = null, box: any = null;
  function esc(v: any) { return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c as '&']; }); }
  function $(id: string) { return document.getElementById(id); }
  function call(what: string, body?: any) {
    return fetch('_assistant/' + what, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : { cache: 'no-store' })
      .then(function (r) { return r.json().then(function (j: any) { if (!r.ok) throw new Error(j.error || 'HTTP ' + r.status); return j; }); });
  }
  var num = function (v: any, d?: number) { return Number(v || 0).toLocaleString('en-US', { maximumFractionDigits: d || 0 }); };
  var money = function (v: any) { return '$' + (v && v < 0.01 ? num(v, 4) : num(v, 2)); };

  // ── Settings ──
  function settings(el: any, kit: any) {
    K = kit; box = el; if (!box) return; box.hidden = !kit.admin; if (!kit.admin) return;
    if (!D) box.innerHTML = '<h3>AI assistant</h3><p class="note">Loading…</p>';
    call('settings').then(function (d: any) { D = d; draw(); }).catch(function (e: any) { box.innerHTML = '<h3>AI assistant</h3><p class="note">' + esc(e.message) + '</p>'; });
  }
  function field(label: string, html: string, hint?: string) { return '<div class="field"><label>' + label + '</label><div class="actions" style="margin:0">' + html + '</div>' + (hint ? '<p class="note" style="margin:4px 0 0">' + hint + '</p>' : '') + '</div>'; }
  function draw() {
    var h = '<h3>AI assistant</h3><p class="note" style="margin-top:0">People who read a report can ask questions about its numbers. Dixi calculates the numbers; the AI selects the calculation and writes the sentences. '
      + 'It uses your own account with an AI provider, and you pay the provider. The provider receives the question, metric names and definitions, column values and summary tables. It does not receive data rows, SQL, table names or the name of the person.</p>';
    if (D.fault) h += '<p class="note" style="color:var(--err)">' + esc(D.fault.text) + '</p>';
    if (!D.connected) {
      if (D.env) h += '<p class="note">DIXI_AI_KEY is set in <code>.env</code>, but DIXI_AI_PROVIDER is not one of: claude, openai, compatible.</p>';
      else if (!D.secretKey) h += '<p class="note"><b>Set <code>DIXI_SECRET_KEY</code> in <code>.env</code> first.</b> Dixi stores the key encrypted with it.</p>';
      else h += field('Provider', '<select class="sel" id="aiP" style="width:auto" aria-label="Provider">' + D.providers.map(function (p: any) { return '<option value="' + p.id + '">' + esc(p.name) + '</option>'; }).join('') + '</select>')
        + '<div id="aiUW" hidden>' + field('Address', '<input class="btn" id="aiU" style="width:340px;text-align:left" aria-label="Address" placeholder="https://ai.example.com/v1" autocapitalize="off" spellcheck="false">', 'A server that uses the format of OpenAI, for example vLLM or Ollama. A server inside your network must be listed in <code>DIXI_AI_HOSTS</code>.') + '</div>'
        + field('API key', '<input class="btn" id="aiK" type="password" style="width:340px;text-align:left" aria-label="API key" autocomplete="off" spellcheck="false"><button class="btn primary" data-ai="connect">Connect</button>', 'Create a key for Dixi alone, with a spending limit at the provider. After saving, the key is not shown again.');
      box.innerHTML = h + '<p class="note" id="aiErr" role="alert" style="color:var(--err)"></p>'; return;
    }
    var s = D.spent, usd = s.unit === 'usd', known = D.models.some(function (m: any) { return m.id === D.model; });
    h += '<p>' + (D.on ? '<span class="badge b-ok">On</span>' : '<span class="badge b-mute">Off</span>') + ' <b translate="no">' + esc(D.providerName) + '</b>' + (D.env ? ' <span class="note">Set by <code>DIXI_AI_KEY</code> in <code>.env</code></span>' : D.by ? ' <span class="note">Changed by ' + esc(D.by) + '</span>' : '') + (D.url && D.provider === 'compatible' ? '<br><code>' + esc(D.url) + '</code>' : '') + '</p>'
      + field('Model', D.envModel ? '<code>' + esc(D.model) + '</code> <span class="note">Set by <code>DIXI_AI_MODEL</code></span>'
        : (D.models.length ? '<select class="sel" id="aiM" style="width:auto;max-width:100%" aria-label="Model" translate="no">' + (D.model && known ? '' : '<option value="' + esc(D.model) + '">' + (esc(D.model) || 'Select a model') + '</option>') + D.models.map(function (m: any) { return '<option value="' + esc(m.id) + '"' + (m.id === D.model ? ' selected' : '') + '>' + esc(m.name) + '</option>'; }).join('') + '</select>'
          : '<input class="btn" id="aiM" style="width:260px;text-align:left" aria-label="Model" placeholder="Name of the model" value="' + esc(D.model) + '">') + '<button class="btn" data-ai="model">Test and use</button><button class="btn" data-ai="models">Update list</button>',
        'The test is one short paid request. It checks that the model can use tools. The smallest models answer simple questions well, but miss more when a question is vague or depends on the handbook.' + (/opus-5-6|fable-5/.test(D.model) ? ' Anthropic stores requests to this model for 30 days.' : ''))
      + '<div class="field"><label class="check" style="margin:0"><input type="checkbox" id="aiAsk"' + (D.ask ? ' checked' : '') + (D.model ? '' : ' disabled') + '> <span>Ask on reports</span></label><p class="note" style="margin:4px 0 0">Report owners can then turn it on for each report, in the Sharing tab.</p></div>'
      + field('Monthly limit', (usd ? '<span>$</span>' : '') + '<input class="btn" id="aiL" inputmode="decimal" style="width:130px;text-align:left" aria-label="Monthly limit" value="' + num(usd ? D.limitUsd : D.limitTokens, 2) + '">' + (usd ? '' : '<span class="note">tokens</span>') + '<button class="btn" data-ai="limits">Save</button>',
        'This month: ' + num(s.questions) + ' questions, ' + (usd ? money(s.usd) + ' (estimate), ' : '') + num(s.tokens) + ' tokens. At the limit the assistant stops until next month.')
      + field('Questions per person per day', '<input class="btn" id="aiD" inputmode="numeric" style="width:90px;text-align:left" aria-label="Questions per person per day" value="' + esc(D.perDay) + '"><button class="btn" data-ai="limits">Save</button>')
      + field('Price per million tokens', '<span>$</span><input class="btn" id="aiI" inputmode="decimal" style="width:90px;text-align:left" aria-label="Input" value="' + esc(D.price ? D.price.in : '') + '"><span class="note">input</span><span>$</span><input class="btn" id="aiO" inputmode="decimal" style="width:90px;text-align:left" aria-label="Output" value="' + esc(D.price ? D.price.out : '') + '"><span class="note">output</span><button class="btn" data-ai="price">Save</button>',
        D.ownPrice ? 'Entered here. Clear both fields to use the price Dixi knows.' : D.price ? 'List price of December 2026. Enter your own price if it differs.' : 'Dixi does not know the price of this model, so the monthly limit counts tokens. Enter the price to set a limit in dollars.')
      + '<div class="actions" style="margin-top:14px"><button class="btn" data-ai="off">' + (D.off ? 'Turn AI on again' : 'Turn off all AI') + '</button>' + (D.env ? '' : '<button class="btn danger" data-ai="disconnect">Disconnect…</button>') + '<span class="note">' + (D.off ? 'All AI is off. The key is kept.' : 'Turning off keeps the key.') + '</span></div>';
    box.innerHTML = h + '<p class="note" id="aiErr" role="alert" style="color:var(--err)"></p>';
  }
  function act(btn: any, what: string, body: any, done: string) {
    if (btn) btn.disabled = true; if ($('aiErr')) $('aiErr')!.textContent = '';
    return call(what, body).then(function (d: any) { D = d; draw(); if (done) K.toast(done); }).catch(function (e: any) { if (btn) btn.disabled = false; if ($('aiErr')) $('aiErr')!.textContent = e.message; else K.toast(e.message, true); });
  }
  var value = function (id: string) { return $(id)!.value.trim().replace(/,/g, ''); };
  document.addEventListener('change', function (e) {
    if (!e.target || !box) return;
    if (e.target.id === 'aiP') $('aiUW')!.hidden = e.target.value !== 'compatible';
    if (e.target.id === 'aiAsk') act(null, 'settings', { ask: e.target.checked }, e.target.checked ? 'Ask on reports is on.' : 'Ask on reports is off.').then(function () { if ($('aiAsk') && D) $('aiAsk')!.checked = D.ask; });
  });
  document.addEventListener('click', function (e) {
    var b = e.target!.closest && e.target!.closest('[data-ai]'), r = e.target!.closest && e.target!.closest('[data-askrep]');
    if (r) return saveReport(r.dataset.askrep);
    if (!b || !box) return;
    var w = b.dataset.ai;
    if (w === 'connect') act(b, 'connect', { provider: $('aiP')!.value, url: $('aiU')!.value.trim(), key: $('aiK')!.value.trim() }, 'Connected. Select a model.');
    if (w === 'model') act(b, 'settings', { model: value('aiM') }, 'The model works and is in use.');
    if (w === 'models') act(b, 'models', {}, 'List updated.');
    if (w === 'limits') { var o: Dict = { perDay: value('aiD') }; o[D.spent.unit === 'usd' ? 'limitUsd' : 'limitTokens'] = value('aiL'); act(b, 'settings', o, 'Saved.'); }
    if (w === 'price') { var i = value('aiI'), u = value('aiO'); act(b, 'settings', { price: i === '' && u === '' ? null : { in: i, out: u } }, 'Saved.'); }
    if (w === 'off') act(b, 'settings', { off: !D.off }, D.off ? 'AI is on again.' : 'All AI is off.');
    if (w === 'disconnect') K.confirm('<h3>Disconnect the AI provider</h3><p class="note">The key is deleted and the assistant stops on every report. The settings of each report are kept.</p>', function () { act(b, 'disconnect', {}, 'Disconnected. The key was deleted.'); }, 'Disconnect');
  });

  // ── one report ──
  var R: Dict = {};
  function report(id: any, el: any) { R.id = id; R.el = el; call('report?report=' + encodeURIComponent(id)).then(function (d: any) { if (R.id === id) { R.d = d; drawReport(); } }).catch(function () { el.innerHTML = ''; }); }
  function drawReport() {
    var d = R.d, h = '<h3>Ask on this report</h3>';
    if (!d.installed && !d.on) { R.el.innerHTML = d.isAdmin && d.possible ? '<div class="card">' + h + '<p class="note" style="margin:0">The AI assistant is off. Turn it on in Settings → AI assistant.</p></div>' : ''; return; }
    if (!d.possible) { R.el.innerHTML = '<div class="card">' + h + '<p class="note" style="margin:0">Not available: this report has no metric definitions, so the assistant has nothing to calculate with. Ask the AI that built the report to add the "model" block to spec.json.</p></div>'; return; }
    R.el.innerHTML = '<div class="card">' + h + '<label class="check"><input type="checkbox" id="askOn"' + (d.on ? ' checked' : '') + '> <span>People who can open this report can ask questions about it</span></label>'
      + '<p class="note">Answers use only the rows each person may see. Share links do not have the assistant.' + (d.installed ? '' : ' <b>The assistant is off for the whole installation at the moment.</b>') + '</p>'
      + '<details class="tech"' + (d.hidden.length ? ' open' : '') + '><summary>Never send to AI' + (d.hidden.length ? ' (' + d.hidden.length + ')' : '') + '</summary><p class="note">Select columns with personal or confidential data. The assistant cannot use them, or metrics calculated from them.</p>'
      + d.columns.map(function (c: any) { return '<label class="check"><input type="checkbox" data-askhide="' + esc(c.id) + '"' + (d.hidden.indexOf(c.id) >= 0 ? ' checked' : '') + '> <span translate="no">' + esc(c.name) + '</span></label>'; }).join('') + '</details>'
      + '<div class="actions" style="margin-top:10px"><button class="btn primary" data-askrep="' + esc(R.id) + '">Save</button><span class="note" id="askErr" role="alert"></span></div>'
      + (d.open.length ? '<details class="tech" open><summary>Questions without a good answer (' + d.open.length + ')</summary><p class="note">From the last ' + d.keep + ' days, without names.</p><table class="t fit"><tbody>'
        + d.open.map(function (q: any) { return '<tr><td translate="no">' + esc(q.q) + (q.note ? '<br><span class="note">' + esc(q.note) + '</span>' : '') + '</td><td class="note" style="width:130px">' + (q.wrong ? 'Marked as not right' : q.sent ? 'Sent to you' : q.kind === 'cannot' ? 'Not in the report' : 'No answer') + '<br>' + esc(q.day) + '</td></tr>'; }).join('') + '</tbody></table></details>' : '') + '</div>';
  }
  function saveReport(id: any) {
    var hidden = [].slice.call(document.querySelectorAll('[data-askhide]')).filter(function (x: any) { return x.checked; }).map(function (x: any) { return x.dataset.askhide; });
    call('report', { report: id, on: $('askOn')!.checked, hidden: hidden }).then(function (d: any) { R.d = d; drawReport(); $('askErr')!.textContent = 'Saved.'; }).catch(function (e: any) { $('askErr')!.textContent = e.message; });
  }
  window.DIXI_ASSISTANT = { settings: settings, report: report };
})();
