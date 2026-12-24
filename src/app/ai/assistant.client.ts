// assistant.client.ts — the Ask panel beside a report (server side: assistant.js). It stands outside the frame of the report, so
// the code of a report cannot read the questions. Everything the AI wrote is shown as text, never as HTML.
(function () {
  'use strict';
  var C = JSON.parse(document.getElementById('askCfg')!.textContent), panel = document.getElementById('askPanel')!, open = document.getElementById('askOpen')!, talk = '', ready = false, stop: any = null, list: any, input: any, go: any;
  // A link inside the report that leads to another period, or another report, opens this page again inside its own frame. The page
  // outside is told, and the frame goes on to the report itself.
  try { if (window.frameElement && window.frameElement.id === 'askReport' && window.parent.DIXI_ASK_AT) { window.parent.DIXI_ASK_AT(C, location.href); if (C.report === window.parent.DIXI_ASK_AT.report) location.replace(C.src); return; } } catch (e) { /* framed by another site: not ours to change */ }
  function el(tag: string, cls?: string, text?: any): any { var x = document.createElement(tag); if (cls) x.className = cls; if (text !== undefined) x.textContent = text; return x; }
  function button(cls: string, text: any, fn: any) { var b = el('button', cls, text); b.type = 'button'; b.addEventListener('click', fn); return b; }
  function call(what: string, body?: any, signal?: any) {
    return fetch('../_assistant/' + what, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: signal } : { cache: 'no-store' })
      .then(function (r) { return r.json().catch(function () { return { error: 'Dixi did not answer. Try again.' }; }).then(function (j: any) { if (!r.ok) throw new Error(j.error || 'HTTP ' + r.status); return j; }); });
  }
  var MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  function day(d: any) { return Number(d.slice(8, 10)) + ' ' + MON[Number(d.slice(5, 7)) - 1] + ' ' + d.slice(0, 4); }
  function range(p: any) { return p.from === p.to ? day(p.from) : day(p.from) + ' – ' + day(p.to); }
  function end() { list.scrollTop = list.scrollHeight; }

  function build() {
    var h = el('div', 'ask-head'), row = el('div'), x = button('ask-x', '×', function () { show(false); }); x.setAttribute('aria-label', 'Close');
    row.append(el('h2', '', 'Ask about this report'), x); h.append(row, el('p', 'ask-scope', 'Loading…'));
    list = el('div', 'ask-list'); list.setAttribute('role', 'log'); list.setAttribute('aria-live', 'polite');
    var f = el('form', 'ask-form'), r = el('div'); input = el('textarea'); input.maxLength = 500; input.setAttribute('aria-label', 'Your question'); input.placeholder = 'Ask about the numbers in this report';
    go = el('button', 'ask-go', 'Ask'); go.type = 'submit'; r.append(input, go); f.append(r, el('p', 'ask-note', 'Filters you select in the report are not known here. Name them in the question.'));
    f.addEventListener('submit', function (e: any) { e.preventDefault(); if (stop) stop.abort(); else send(input.value); });
    input.addEventListener('keydown', function (e: any) { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); if (!stop) send(input.value); } });
    panel.append(h, list, f);
  }
  function show(on: boolean) {
    panel.hidden = !on; open.setAttribute('aria-expanded', String(on));
    if (!on) { open.focus(); return; }
    if (!list) build();
    input.focus(); if (!ready) start();
  }
  function start() {
    list.textContent = '';
    call('state?report=' + encodeURIComponent(C.report) + '&period=' + encodeURIComponent(C.period)).then(function (d: any) {
      ready = true; panel.querySelector('.ask-scope')!.textContent = d.title + (d.until ? ' · data to ' + day(d.until) : '') + (d.scope ? ' · your data: ' + d.scope : '');
      var s = el('div', 'ask-sugg'); d.suggestions.forEach(function (q: any) { s.append(button('ask-chip', q, function () { send(q); })); });
      var n = el('p', 'ask-note', 'Dixi calculates the numbers. ' + (d.provider || 'The AI') + ' selects the calculation and writes the sentences. It receives your question, metric names and summary tables, not your name. The report owner sees questions without an answer, not who asked. The text of a question is erased after ' + d.keep + ' days.');
      n.style.marginTop = '16px'; list.append(el('p', 'ask-text', 'Ask a question about this report, for example:'), s, n);
    }).catch(function (e: any) { panel.querySelector('.ask-scope')!.textContent = ''; list.append(el('p', 'ask-text ask-err', e.message), button('ask-lnk', 'Try again', start)); });
  }

  function table(t: any) {
    if (!t.rows.length || (t.rows.length === 1 && t.columns.length === 1)) return null;
    var box = el('div', 'ask-tbl'), tb = el('table'), head = el('tr'), body = el('tbody'), th = el('thead'); box.setAttribute('translate', 'no');
    t.columns.forEach(function (c: any) { var h = el('th', c.num ? 'n' : '', c.name); h.scope = 'col'; head.append(h); }); th.append(head); tb.append(th, body); box.append(tb);
    var rows = t.rows.slice(), total = rows[rows.length - 1].total ? rows.pop() : null, first = rows.slice(0, 7), rest = rows.slice(7);
    function put(r: any) { var tr = el('tr', r.total ? 't' : ''); r.cells.forEach(function (v: any, i: any) { tr.append(el('td', t.columns[i].num ? 'n' : '', v)); }); return tr; }
    first.forEach(function (r: any) { body.append(put(r)); }); var last = total ? body.appendChild(put(total)) : null, wrap = el('div'); wrap.append(box);
    if (rest.length) { var m = button('ask-lnk', 'Show ' + rest.length + ' more rows', function () { rest.forEach(function (r: any) { body.insertBefore(put(r), last); }); m.remove(); }); wrap.append(m); }
    if (t.more) wrap.append(el('p', 'ask-note', t.more + ' more rows are not listed.'));
    return wrap;
  }
  function howText(h: any) {
    return [h.by.length ? 'By ' + h.by.join(' and ') : '', h.period ? range(h.period) : 'The whole report', h.compared ? 'compared with ' + range(h.compared) : '', h.filters.map(function (f: any) { return f.name + ': ' + f.values.join(', '); }).join(' · '), h.where].filter(Boolean).join(' · ');
  }
  function how(ts: any) {
    var d = el('details', 'ask-how'), seen: Dict = {}; d.append(el('summary', '', 'How this was calculated'));
    ts.forEach(function (t: any) {
      d.append(el('p', '', howText(t.how)));
      t.how.metrics.forEach(function (m: any) { if (seen[m.name]) return; seen[m.name] = 1; d.append(el('p', '', m.name + (m.certified ? ' (certified)' : ' (not certified)') + (m.desc ? ': ' + m.desc : ''))); });
    });
    d.setAttribute('translate', 'no'); return d;
  }
  function answer(a: any, q: any) {
    var box = el('div', 'ask-a'), act = el('div', 'ask-act'), told = false;
    box.append(el('p', 'ask-text', a.kind === 'table' ? 'The sentence could not be checked, so here is the calculation only.' : a.text)); if (a.kind !== 'table') (box.firstChild as Element).setAttribute('translate', 'no');
    a.tables.forEach(function (t: any) { var x = table(t); if (x) box.append(x); });
    if (a.tables.length) box.append(how(a.tables));
    // Said by Dixi, not left to the AI: a part must never be read as the whole.
    if (a.scope && a.tables.length) box.insertBefore(el('p', 'ask-note', 'Counted on your data only: ' + a.scope), box.children[1]);
    if (a.kind === 'ask') { var s = el('div', 'ask-sugg'); a.choices.forEach(function (c: any) { s.append(button('ask-chip', c, function () { send(c); })); }); box.append(s); return box; }
    if (a.kind !== 'cannot') {
      var copy = button('ask-lnk', 'Copy', function () {
        var text = [a.kind === 'table' ? '' : a.text].concat(a.tables.map(function (t: any) { return [t.columns.map(function (c: any) { return c.name; }).join('\t')].concat(t.rows.map(function (r: any) { return r.cells.join('\t'); })).join('\n') + '\n' + howText(t.how); })).filter(Boolean).join('\n\n');
        navigator.clipboard.writeText(text).then(function () { copy.textContent = 'Copied'; }, function () { copy.textContent = 'Could not copy'; });
      }); act.append(copy);
    }
    function tell(b: any, done: string) { if (told) return; told = true; call('feedback', Object.assign({ id: a.id }, b)).then(function () { act.append(el('span', 'ask-note', done)); }).catch(function (e: any) { told = false; act.append(el('span', 'ask-note ask-err', e.message)); }); }
    var owner = button('ask-lnk', a.kind === 'cannot' ? 'Send to the owner' : 'Not right?', function () {
      if (a.kind === 'cannot') { owner.remove(); return tell({ sent: true }, 'Sent, without your name.'); }
      owner.remove(); var f = el('form', 'ask-fb'), i = el('input'), b = el('button', 'ask-go', 'Send'); i.maxLength = 300; i.placeholder = 'What is wrong? (optional)'; i.setAttribute('aria-label', 'What is wrong?'); b.type = 'submit'; f.append(i, b); box.append(f); i.focus();
      f.addEventListener('submit', function (e: any) { e.preventDefault(); f.remove(); tell({ right: false, note: i.value }, 'Sent to the report owner, without your name.'); });
    });
    act.append(owner); box.append(act); return box;
  }
  function send(q: any) {
    q = String(q || '').trim(); if (!q || stop) return;
    var wait = el('p', 'ask-text ask-wait', 'Calculating…'), mine = stop = new AbortController(), e1 = el('div', 'ask-q', q); e1.setAttribute('translate', 'no');
    list.querySelectorAll('.ask-a .ask-chip').forEach(function (b: any) { b.disabled = true; });
    list.append(e1, wait); input.value = ''; go.textContent = 'Stop'; end();
    call('ask', { report: C.report, period: C.period, question: q, talk: talk }, mine.signal).then(function (a: any) {
      talk = a.talk; var x = answer(a, q); wait.replaceWith(x);
    }).catch(function (e: any) { wait.className = 'ask-text ask-err'; wait.textContent = mine.signal.aborted ? 'Stopped.' : e instanceof TypeError ? 'Dixi cannot be reached. Check your connection and try again.' : e.message; if (!input.value) input.value = q; })
      .then(function () { stop = null; go.textContent = 'Ask'; list.scrollTop += e1.getBoundingClientRect().top - list.getBoundingClientRect().top - 12; });   // the question at the top: the sentence is read first, the table after it
  }
  /** The report below shows another period now: the questions follow it. */
  window.DIXI_ASK_AT = function (c: any, href: any) {
    if (c.report !== C.report) { setTimeout(function () { location.replace(href); }, 0); return; }
    if (c.period === C.period) return;
    C.period = c.period; talk = ''; ready = false; if (stop) stop.abort();
    try { history.replaceState(null, '', href); } catch (e) { /* the address stays as it was */ }
    if (!panel.hidden) start();
  };
  window.DIXI_ASK_AT.report = C.report;
  open.addEventListener('click', function () { show(panel.hidden as boolean); });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !panel.hidden) show(false); });
  (document.getElementById('askReport') as HTMLIFrameElement).src = C.src + (/^#[\w=&,.%-]*$/.test(location.hash) ? location.hash : '');
})();
