// sql-editor.client.ts — a place to write SQL: colours, line numbers, suggestions, errors beside the line, and Run with its result.
// Served as _models/sql-editor.js after _models/sqltext.js, which does the reading. Two doors:
//   DIXI_SQL.attach(textarea, { conn, type, run, runs })  the editor around a text box of any form (Access → Row-level security);
//   DIXI_SQL.bench({ value, conn, type, change, use })    the editor with Run and the result under it (Explore → Models).
//
// What a person writes in stays a real <textarea>: typing, undo, input methods, screen readers and phones work as in any other box. Its
// letters are transparent; the same text, coloured, lies under it. Only the lines on screen are drawn, so 500 lines cost what 20 cost.
// Names come from the endpoints Explore browses with (_explore/schemas, tables, columns): asked for when the caret needs them, one at a
// time, kept per connection while the page is open. They refuse what the person may not see, so a suggestion cannot show it either.
// UI text is English; other languages come from the i18n layer. SQL, names and values are data: translate="no".
(function () {
  'use strict';
  var X = window.DixiSqlText, LH = 19, PAD = 8, KEEP = 10 * 60000, uid = 0, ACTIVE: any = null;
  var TYPE: Record<string, string> = { number: 'Number', date: 'Date', string: 'Text', boolean: 'Yes / no' }, KIND: Record<string, string> = { table: 'Table', view: 'View', schema: 'Schema', keyword: 'Keyword', call: 'Function', alias: 'Alias', part: 'WITH' };
  var CTRL = /Mac|iPhone|iPad/.test(navigator.platform || '') ? 'Cmd' : 'Ctrl';

  function esc(v: any) { return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c as '&']; }); }
  function $(q: string, el: any): any { return el.querySelector(q); }
  function post(p: string, b: any) { return fetch(p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) }).then(function (r) { return r.json().then(function (j: any) { if (!r.ok) throw Object.assign(new Error(j.error || 'HTTP ' + r.status), { at: j.at }); return j; }); }); }
  function css() {
    if (document.getElementById('sqeCss')) return;
    var s = document.createElement('style'); s.id = 'sqeCss';
    var font = 'font:12.5px/' + LH + 'px ui-monospace,Consolas,monospace;letter-spacing:0;tab-size:4;white-space:pre;';
    s.textContent = '.sqe{position:relative;display:flex;border:1px solid var(--line);border-radius:8px;background:var(--surface);text-align:left}.sqe:focus-within{border-color:var(--brand);box-shadow:0 0 0 1px var(--brand)}'
      + '.sqe-n{' + font + 'flex:none;overflow:hidden;position:relative;background:var(--surface-2);border-radius:8px 0 0 8px;color:var(--muted);user-select:none}.sqe-n pre,.sqe-h pre{' + font + 'margin:0;position:absolute;top:0;background:none;border:0;padding:0;overflow:visible}'
      + '.sqe-n pre{right:0;padding:0 7px 0 0;text-align:right}.sqe-n b{color:var(--err)}.sqe-m{position:relative;flex:1;min-width:0}.sqe-h{position:absolute;inset:0;overflow:hidden;pointer-events:none;color:var(--text);border-radius:0 8px 8px 0}.sqe-h pre{left:10px}'
      + '.sqe .sqe-m textarea{' + font + 'position:relative;display:block;width:100%;max-width:none;min-height:var(--sqe-h,130px);height:var(--sqe-h,130px);box-sizing:border-box;margin:0;border:0;border-radius:0 8px 8px 0;padding:' + PAD + 'px 10px;background:transparent;color:transparent;caret-color:var(--text);resize:vertical;outline:0;overflow:auto}'
      + '.sqe textarea::placeholder{color:var(--muted);opacity:.75}.sqe textarea::selection{background:rgba(90,120,230,.32);color:transparent}'
      + '.sqe-h .k{color:var(--brand)}.sqe-h .s{color:var(--ok)}.sqe-h .c{color:var(--muted)}.sqe-h .n{color:var(--warn)}.sqe-h .b{background:var(--brand-soft);outline:1px solid var(--brand);border-radius:2px}.sqe-h .x{color:var(--err);outline:1px solid var(--err);border-radius:2px}.sqe-h .e{text-decoration:underline wavy var(--err);text-underline-offset:3px}'
      + '.sqe-h .m{margin-left:3ch;padding:0 6px;border-radius:4px;background:var(--err-soft);color:var(--err);font-family:inherit}'
      + '.sqe-p{position:absolute;z-index:30;min-width:200px;max-width:min(420px,100%);max-height:216px;overflow:auto;background:var(--surface);border:1px solid var(--line);border-radius:8px;box-shadow:0 6px 24px rgba(16,24,40,.18);padding:4px;font-size:12.5px}'
      + '.sqe-p div{display:flex;gap:14px;align-items:baseline;padding:3px 8px;border-radius:5px;cursor:pointer}.sqe-p div span:first-child{font-family:ui-monospace,Consolas,monospace;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.sqe-p div .t{margin-left:auto;color:var(--muted);font-size:11px;white-space:nowrap}.sqe-p div[aria-selected=true]{background:var(--brand-soft)}.sqe-p p{margin:2px 8px;color:var(--muted);font-size:11.5px}'
      + '.sqe-i{margin:4px 0 0;font-size:11.5px;color:var(--muted)}'
      + '.sqw-b{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin:8px 0 0}.sqw-b .sqe-i{margin:0;flex:1;min-width:200px}.sqw-s{display:flex;gap:8px 12px;align-items:center;flex-wrap:wrap;margin:12px 0 6px}.sqw-s .g{flex:1}'
      + '.sqw-t{overflow:auto;max-height:320px;border:1px solid var(--line);border-radius:8px}.sqw-t table{border-collapse:separate;border-spacing:0;font-size:12.5px;min-width:100%}.sqw-t th,.sqw-t td{padding:5px 10px;text-align:left;border-bottom:1px solid var(--line);white-space:pre;max-width:360px;overflow:hidden;text-overflow:ellipsis}.sqw-t tr:last-child td{border-bottom:0}'
      + '.sqw-t th{position:sticky;top:0;background:var(--surface-2);font-weight:600}.sqw-t th small{display:block;font-weight:400;color:var(--muted)}.sqw-t .r{text-align:right;font-variant-numeric:tabular-nums}.sqw-t i{color:var(--muted)}.sqw-old .sqw-t{opacity:.45}.sqw-e{display:flex;gap:10px;align-items:center;flex-wrap:wrap;background:var(--err-soft);color:var(--err);border-radius:8px;padding:8px 12px;margin:10px 0 0;overflow-wrap:anywhere}'
      // Colours chosen by the system: the text box shows its own letters again.
      + '@media (forced-colors:active){.sqe .sqe-m textarea{color:CanvasText}.sqe-h{display:none}}';
    document.head.appendChild(s);
  }

  // ── names of a connection ──
  var BOOK = Object.create(null), turn = Promise.resolve();
  /** What is known, or null while it is asked for. One question at a time: a person may have two queries running, and Run needs one. */
  function names(conn: any, key: string, path: string, body: any, field: string) {
    var b = BOOK[conn] || (BOOK[conn] = Object.create(null)), e = b[key];
    if (e && Date.now() - e.at < KEEP) return e.v;
    e = b[key] = { at: Date.now(), v: null, err: '' };
    turn = turn.then(function () { return post('_explore/' + path, Object.assign({ conn: conn }, body)); }).then(function (j: any) { e.v = j[field] || []; }, function (x: any) { e.v = []; e.err = x.message; e.at = Date.now() - KEEP + 60000; })      // refused: again in a minute, not with every letter
      .then(function () { if (ACTIVE && ACTIVE.asking) ACTIVE.suggest(true); });
    return null;
  }
  function troubleOf(conn: any) { var b = BOOK[conn] || {}; for (var k in b) if (b[k].err) return b[k].err; return ''; }

  /** What fits at the caret: { from, to, items, wait, idle } or null. */
  function offers(ed: any) {
    var type = ed.type(), conn = ed.conn(), c = X.complete(ed.ta.value, ed.ta.selectionStart, type), out: any[] = [], wait = false;
    if (!c) return null;
    var schemas = c.kind === 'keyword' || !conn ? [] : names(conn, 's', 'schemas', {}, 'schemas'); if (!schemas) { wait = true; schemas = []; }
    var lower = c.word && c.word === c.word.toLowerCase(), quote = function (n: any) { return X.quoteName(type, n); };
    function tables(schema: any) { var t = names(conn, 't\n' + schema, 'tables', { schema: schema }, 'tables'); if (!t) wait = true; return t || []; }
    function columns(x: any) {                       // of a table, a WITH part or a SELECT in brackets
      if (!x.parts) return x.cols.map(function (n: any) { return { name: n }; }).concat(x.from.reduce(function (a: any, y: any) { return a.concat(columns(y)); }, []));
      var l = X.locate(x.parts, schemas, type); if (!l) return [];
      var t = tables(l.schema).filter(function (y: any) { return y.name === l.table; })[0] || tables(l.schema).filter(function (y: any) { return y.name.toLowerCase() === l.table.toLowerCase(); })[0]; if (!t) return [];
      var r = names(conn, 'c\n' + l.schema + '\n' + t.name, 'columns', { schema: l.schema, table: t.name }, 'columns'); if (!r) wait = true; return r || [];
    }
    function addColumns(x: any, many?: boolean) { columns(x).forEach(function (y: any) { out.push({ name: y.name, kind: 'column', put: quote(y.name), note: (many ? x.alias + (y.type ? ' · ' : '') : ''), type: y.type }); }); }
    function addTables(schema: any) { tables(schema).forEach(function (y: any) { out.push({ name: y.name, kind: y.type === 'view' ? 'view' : 'table', put: quote(y.name) }); }); }
    if (c.path.length) {
      var p = c.path.join('.').toLowerCase(), hit = c.kind === 'table' ? [] : c.tables.filter(function (x: any) { return x.alias.toLowerCase() === p || (x.parts && x.parts.join('.').toLowerCase() === p); });
      if (hit.length) addColumns(hit[0]);
      else {
        var l = X.locate(c.path.concat('x'), schemas, type); if (l) addTables(l.schema);
        schemas.forEach(function (s: any) { if (s.toLowerCase().indexOf(p + '.') === 0) out.push({ name: s.slice(p.length + 1), kind: 'schema', put: quote(s.slice(p.length + 1)) + '.', more: true }); });
      }
    } else if (c.kind === 'table') {
      c.names.forEach(function (n: any) { out.push({ name: n, kind: 'part', put: quote(n) }); });
      var home = X.locate(['x'], schemas, type); if (home) addTables(home.schema);
      if (schemas.length > 1) schemas.forEach(function (s: any) { var i = type === 'databricks' ? s.indexOf('.') : -1; out.push({ name: s, kind: 'schema', put: (i < 0 ? quote(s) : quote(s.slice(0, i)) + '.' + quote(s.slice(i + 1))) + '.', more: true }); });
    } else {
      if (c.kind === 'column') {
        c.given.forEach(function (n: any) { out.push({ name: n, kind: 'alias', put: quote(n) }); });
        c.tables.forEach(function (x: any) { addColumns(x, c.tables.length > 1); });
        c.tables.forEach(function (x: any) { out.push({ name: x.alias, kind: 'alias', put: quote(x.alias) }); });
        X.vocabulary(type).calls.forEach(function (w: any) { out.push({ name: w, kind: 'call', put: (lower ? w.toLowerCase() : w) + '()', back: 1 }); });
      }
      X.vocabulary(type).words.forEach(function (w: any) { out.push({ name: w, kind: 'keyword', put: lower ? w.toLowerCase() : w }); });
    }
    out = X.rank(out, c.word, 60);
    // The word is already there: Enter must give a new line, not the same word again.
    if (c.word && out[0] && (out[0].name === c.word || (out[0].kind === 'keyword' && out[0].name === c.word.toUpperCase()))) out = out[1] && out[1].name.toLowerCase() === c.word.toLowerCase() ? out : [];
    return { from: c.from, to: c.to, word: c.word, kind: c.kind, path: c.path, items: out, wait: wait };
  }

  // ── the editor ──
  function attach(ta: any, o: any) {
    css();
    var id = 'sqe' + (++uid), box = document.createElement('div'); box.className = 'sqe';
    box.innerHTML = '<div class="sqe-n" aria-hidden="true" translate="no"><pre></pre></div><div class="sqe-m"><div class="sqe-h" aria-hidden="true" translate="no"><pre></pre></div></div>';
    var info = document.createElement('p'); info.className = 'sqe-i'; info.id = id + 'i';
    info.textContent = (o.runs ? CTRL + '+Enter ' + o.runs + '. ' : '') + 'Ctrl+Space suggests names, Tab takes the first. Esc, then Tab, leaves the editor.';
    ta.parentNode.insertBefore(box, ta); box.after(info); box.lastChild!.appendChild(ta);
    ta.setAttribute('wrap', 'off'); ta.setAttribute('spellcheck', 'false'); ta.setAttribute('translate', 'no');
    [['autocomplete', 'off'], ['autocapitalize', 'off'], ['autocorrect', 'off'], ['aria-autocomplete', 'list'], ['aria-describedby', info.id]].forEach(function (a) { ta.setAttribute(a[0], a[1]); });
    var num = $('.sqe-n', box), numPre = num.firstChild, pre = $('.sqe-h pre', box), pop: any = null, sel = -1, got: any = null, free = false, quiet = false;
    var T: any[] = [], off = [0], err: any = null, mark: any = null, top = 0, left = 0, first = 0;
    var ed = { ta: ta, box: box, info: info, asking: false, conn: o.conn || function () { return ''; }, type: function () { return (o.type && o.type()) || ''; }, suggest: suggest,
      refresh: function () { read(); paint(); }, error: function (e: any) { err = e; paint(); if (e) show(e.at); }, go: function (p: any) { ta.focus(); ta.setSelectionRange(p, p); show(p); },
      hold: function () { return { focus: document.activeElement === ta, a: ta.selectionStart, b: ta.selectionEnd, top: top, left: left }; },
      back: function (h: any) { if (!h) return; ta.scrollTop = h.top; ta.scrollLeft = h.left; if (h.focus) { ta.focus({ preventScroll: true }); ta.setSelectionRange(h.a, h.b); } } };

    function read() { var s = ta.value, p = -1; T = X.tokens(s, ed.type()); off = [0]; while ((p = s.indexOf('\n', p + 1)) >= 0) off.push(p + 1); num.style.width = (Math.max(2, String(off.length).length) * 7.5 + 16) + 'px'; }
    function lineOf(p: any) { var a = 0, b = off.length - 1; while (a < b) { var m = (a + b + 1) >> 1; if (off[m] <= p) a = m; else b = m - 1; } return a; }
    function colour(a: any, b: any) {
      var s = ta.value, h = '', p = a, lo = 0, hi = T.length;
      while (lo < hi) { var m = (lo + hi) >> 1; if (T[m].b <= a) lo = m + 1; else hi = m; }
      for (var i = lo; i < T.length && T[i].a < b; i++) {
        var t = T[i], x = Math.max(t.a, a), y = Math.min(t.b, b), c = { k: 'k', s: 's', c: 'c', n: 'n', p: 'n' }[t.k as 'k'] || '';
        if (mark && (t.a === mark.a || t.a === mark.b)) c = mark.b < 0 ? 'x' : 'b';
        if (err && err.at >= t.a && err.at < t.b) c += ' e';
        if (!c) continue;                        // names and signs are joined to the plain text between
        h += esc(s.slice(p, x)) + '<span class="' + c + '">' + esc(s.slice(x, y)) + '</span>'; p = y;
      }
      return h + esc(s.slice(p, b));
    }
    function paint() {
      var n = Math.ceil((ta.clientHeight || 130) / LH) + 6, bad = err ? lineOf(err.at) : -1, end = function (l: number) { return l + 1 < off.length ? off[l + 1] - 1 : ta.value.length; };
      first = Math.max(0, Math.min(off.length - 1, Math.floor((top - PAD) / LH) - 3));
      var last = Math.min(off.length - 1, first + n), nums: any[] = []; for (var i = first; i <= last; i++) nums.push(i === bad ? '<b>' + (i + 1) + '</b>' : i + 1);
      pre.innerHTML = bad >= first && bad <= last ? colour(off[first], end(bad)) + '<span class="m">' + esc(err.message.slice(0, 160)) + '</span>' + colour(end(bad), end(last)) : colour(off[first], end(last));
      numPre.innerHTML = nums.join('\n');
      pre.style.transform = 'translate(' + -left + 'px,' + (PAD + first * LH - top) + 'px)'; numPre.style.transform = 'translateY(' + (PAD + first * LH - top) + 'px)';
    }
    function show(p: any) { var y = lineOf(p) * LH; if (y < ta.scrollTop || y > ta.scrollTop + ta.clientHeight - 2 * LH) ta.scrollTop = Math.max(0, y - ta.clientHeight / 2); }
    function brackets() { var m = document.activeElement === ta && ta.selectionStart === ta.selectionEnd ? X.bracketAt(ta.value, ed.type(), ta.selectionStart) : null; if (JSON.stringify(m) !== JSON.stringify(mark)) { mark = m; paint(); } }
    /** Put text in place of [a, b) the way typing does, so that Ctrl+Z takes it back. */
    function put(a: any, b: any, text: any, sa: any, sb: any) {
      quiet = true; ta.focus(); ta.setSelectionRange(a, b);
      if (text !== ta.value.slice(a, b) && !document.execCommand(text ? 'insertText' : 'delete', false, text)) { ta.setRangeText(text, a, b, 'end'); ta.dispatchEvent(new Event('input', { bubbles: true })); }
      ta.setSelectionRange(sa, sb); quiet = false; brackets();
    }

    // ── suggestions ──
    function close() { ed.asking = false; got = null; sel = -1; if (pop) { pop.remove(); pop = null; } ta.removeAttribute('aria-controls'); ta.removeAttribute('aria-activedescendant'); }
    /** The left edge of the caret in the coloured text, which has the same letters in the same places. */
    function caretX(p: any) {
      var need = p - off[lineOf(p)], from = off[lineOf(p)] - off[first], r = document.createRange(), w = document.createTreeWalker(pre, NodeFilter.SHOW_TEXT), at0 = 0, open = false, node;
      if (!need || from < 0) return 10 - left;
      while ((node = w.nextNode())) {
        var len = node.nodeValue!.length; if ((node.parentNode as Element).className === 'm') continue;
        if (!open && at0 + len > from) { r.setStart(node, from - at0); open = true; }
        if (open && at0 + len >= from + need) { r.setEnd(node, from + need - at0); return r.getBoundingClientRect().right - pre.parentNode.getBoundingClientRect().left; }
        at0 += len;
      }
      return 10 - left;
    }
    function suggest(force: boolean) {
      ACTIVE = ed; if (document.activeElement !== ta) return close();
      var c = offers(ed), few = c && !force && (c.kind === 'keyword' ? c.word.length < 2 : !c.word && !c.path.length && c.kind !== 'table');
      if (!c || few || (!c.items.length && !c.wait && !troubleOf(ed.conn()))) return close();
      if (!c.items.length && !c.wait && !c.path.length && c.kind !== 'table') return close();
      // Nothing is chosen until an arrow key chooses it: Enter after a finished word is a new line, whatever begins like that word. The choice
      // stays when names arrive later, and is gone with the next letter.
      var key = function (x: any) { return x.kind + '\n' + x.name + '\n' + (x.note || ''); }, chosen = force && got && got.items[sel];
      got = c; ed.asking = c.wait; sel = chosen ? c.items.map(key).indexOf(key(chosen)) : -1;
      if (!pop) { pop = document.createElement('div'); pop.className = 'sqe-p'; pop.id = id + 'p'; pop.setAttribute('role', 'listbox'); pop.setAttribute('aria-label', 'Suggestions'); box.appendChild(pop);
        pop.addEventListener('mousedown', function (e: any) { e.preventDefault(); }); pop.addEventListener('click', function (e: any) { var d = e.target.closest('[data-i]'); if (d) accept(+d.getAttribute('data-i')); }); }
      pop.innerHTML = c.items.map(function (x, i) { return '<div role="option" id="' + id + 'o' + i + '" data-i="' + i + '" aria-selected="' + (i === sel) + '"><span translate="no">' + esc(x.name) + '</span><span class="t">' + (x.note ? '<span translate="no">' + esc(x.note) + '</span>' : '') + (x.kind === 'column' ? TYPE[x.type] || '' : KIND[x.kind]) + '</span></div>'; }).join('')
        + (c.wait ? '<p>Loading names…</p>' : !c.items.length && troubleOf(ed.conn()) ? '<p>The names could not be loaded.</p><p translate="no">' + esc(troubleOf(ed.conn())) + '</p>' : !c.items.length ? '<p>No match</p>' : '');
      ta.setAttribute('aria-controls', pop.id); if (sel >= 0) ta.setAttribute('aria-activedescendant', id + 'o' + sel); else ta.removeAttribute('aria-activedescendant');
      place();
    }
    function place() {
      if (!pop || !got) return;
      var line = lineOf(ta.selectionStart), y = PAD + (line + 1) * LH - top + 2, r = box.getBoundingClientRect(), h = pop.offsetHeight;
      if (r.top + y + h > window.innerHeight && r.top + y - LH - h - 4 > 0) y -= LH + h + 4;      // no room below
      pop.style.top = y + 'px'; pop.style.left = Math.max(0, Math.min(num.offsetWidth + caretX(got.from), box.clientWidth - pop.offsetWidth)) + 'px';
    }
    function move(d: number) {
      var n = got.items.length; if (!n) return; var was = pop.children[sel]; if (was) was.setAttribute('aria-selected', 'false');
      sel = sel < 0 ? (d > 0 ? 0 : n - 1) : (sel + d + n) % n; var now = pop.children[sel]; now.setAttribute('aria-selected', 'true'); now.scrollIntoView({ block: 'nearest' }); ta.setAttribute('aria-activedescendant', now.id);
    }
    function accept(i: number) {
      var x = got.items[i], c = got; close(); if (!x) return;
      var to = c.to, put0 = x.put; if (x.back && ta.value[to] === '(') put0 = put0.slice(0, -2);
      var p = c.from + put0.length - (put0 !== x.put ? 0 : x.back || 0); put(c.from, to, put0, p, p); if (x.more) suggest(true);
    }

    // ── events ──
    ta.addEventListener('input', function (e: any) {
      if (err) err = null;
      mark = null; read(); paint(); brackets(); if (o.change) o.change(ta.value);
      var d = (e as InputEvent).data; if (quiet) return;
      if (pop || (d && /[\p{L}\p{N}_."`[]$/u.test(d)) || (d === ' ' && (offers(ed) || {}).kind === 'table')) suggest(false); else close();
    });
    ta.addEventListener('scroll', function () { top = ta.scrollTop; left = ta.scrollLeft; paint(); place(); });
    ta.addEventListener('keydown', function (e: any) {
      if (e.isComposing || e.keyCode === 229) return;                      // an input method is at work
      var mod = e.ctrlKey || e.metaKey, a = ta.selectionStart, b = ta.selectionEnd, s = ta.value, r, was = free;
      if (e.key !== 'Shift') free = false;
      if (pop && !mod && !e.altKey) {
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); return move(e.key === 'ArrowDown' ? 1 : -1); }
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); return close(); }
        if (got.items.length && ((e.key === 'Enter' && sel >= 0) || (e.key === 'Tab' && !e.shiftKey))) { e.preventDefault(); return accept(Math.max(0, sel)); }
        if (e.key === 'Enter' || e.key === 'ArrowLeft' || e.key === 'ArrowRight' || e.key === 'Home' || e.key === 'End') close();
      }
      if (mod && e.key === 'Enter') { e.preventDefault(); close(); if (o.run) o.run(); }
      else if (mod && (e.key === '/' || e.code === 'Slash')) { e.preventDefault(); r = X.comment(s, a, b); put(r.from, r.to, r.text, r.a, r.b); }
      else if (e.ctrlKey && e.code === 'Space') { e.preventDefault(); suggest(true); }
      else if (e.key === 'Escape') free = true;
      else if (e.key === 'Tab' && !mod && !e.altKey) {
        if (was) return close();                 // Esc was pressed before: Tab goes to the next control, as everywhere else
        e.preventDefault();
        if (a === b && !e.shiftKey) return put(a, a, '  ', a + 2, a + 2);
        r = X.indent(s, a, b, e.shiftKey); put(r.from, r.to, r.text, r.a, r.b);
      } else if (e.key === 'Enter' && !e.shiftKey && !e.altKey) {
        r = /^[ \t]*/.exec(s.slice(s.lastIndexOf('\n', a - 1) + 1, a))![0]; if (r) { e.preventDefault(); put(a, b, '\n' + r, a + 1 + r.length, a + 1 + r.length); show(a); }
      }
    });
    ta.addEventListener('blur', function () { close(); mark = null; paint(); });
    ['keyup', 'mouseup', 'focus'].forEach(function (n) { ta.addEventListener(n, function () { brackets(); if (o.caret) o.caret(); }); });
    ta.addEventListener('mousedown', close);
    if (window.ResizeObserver) new ResizeObserver(function () { paint(); }).observe(ta);
    read(); paint();
    return ed;
  }

  // ── the editor with Run ──
  /** o = { value, label, conn(), type(), change(text), use(sql, part) → { text, title, go() → Promise } | null } */
  function bench(o: any) {
    css();
    var el = document.createElement('div'), ran: any = null, running = false, conn = '';
    el.style.setProperty('--sqe-h', '230px');
    el.innerHTML = '<textarea aria-label="SELECT statement" placeholder="SELECT order_date, region, store, net_sales&#10;FROM   sales&#10;WHERE  …"></textarea><div class="sqw-b"><button type="button" class="btn" data-sq="run">Run</button></div><div class="sqw-r"></div>';
    var ta = $('textarea', el), bar = $('.sqw-b', el), out = $('.sqw-r', el), go = bar.firstChild; ta.value = o.value || '';
    function part() { var a = ta.selectionStart, b = ta.selectionEnd, t = ta.value.slice(a, b); return t.trim() && t.trim() !== ta.value.trim() ? { at: a, sql: t } : null; }
    function button() { go.disabled = running || !o.conn() || !ta.value.trim(); go.textContent = running ? 'Running…' : part() ? 'Run selected part' : 'Run'; }
    function stale() { var old = !!ran && ran.text !== ta.value, w = out.querySelector('[data-sq=old]'); if (ran && w) { out.classList.toggle('sqw-old', old); w.hidden = !old; var u = out.querySelector('[data-sq=use]'); if (u) u.disabled = old; } }
    var ed = attach(ta, { conn: o.conn, type: o.type, runs: 'runs the statement, or the selected part', run: run, caret: button, change: function (v: any) { if (o.change) o.change(v); button(); stale(); } });
    bar.appendChild(ed.info);

    function run() {
      if (running || !o.conn() || !ta.value.trim()) return;
      var p = part(), me = ran = { text: ta.value, sql: p ? p.sql : ta.value, at: p ? p.at : 0, part: !!p, res: null };
      running = true; ed.error(null); button(); out.classList.remove('sqw-old'); out.innerHTML = '<p class="sqe-i" role="status"><span class="spin"></span> Running the query…</p>';
      post('_models/run', { conn: conn = o.conn(), sql: me.sql }).then(function (j: any) { if (ran === me) { me.res = j; result(); } }, function (e: any) { if (ran === me) failed(e.message, e.at === undefined ? undefined : e.at + me.at); }).then(function () { running = false; button(); });
    }
    function failed(message: any, at: any) {
      var line = 0, col = 0;
      if (at !== undefined && ran && ran.text === ta.value) { var before = ta.value.slice(0, at).split('\n'); line = before.length; col = before[line - 1].length + 1; ed.error({ at: at, message: message }); }
      out.innerHTML = '<div class="sqw-e" role="alert"><span>' + (line ? '<b>Line ' + line + ', column ' + col + '</b> · ' : '') + '<span>' + esc(message) + '</span></span>' + (line ? '<button type="button" class="btn sm" data-sq="go" data-at="' + at + '">Go to line ' + line + '</button>' : '') + '</div>';
    }
    function result() {
      var j = ran.res, u = j.rows.length && o.use && o.use(ran.sql, ran.part), n = j.rows.length;
      out.innerHTML = '<div class="sqw-s"><span role="status"><b>' + (j.truncated ? 'First ' + n + ' rows shown' : n === 1 ? '1 row' : n + ' rows') + '</b></span><span class="note">' + (ran.part ? '<span>Selected part</span> · ' : '') + '<span>' + (j.columns.length === 1 ? '1 column' : j.columns.length + ' columns') + '</span>' + (j.ms === undefined ? '' : ' · <span>' + (j.ms < 100 ? 'under 0.1' : (j.ms / 1000).toFixed(j.ms < 9950 ? 1 : 0)) + ' s</span>') + '</span>'
        + '<span class="note" data-sq="old" hidden style="color:var(--warn)">The SQL has changed since this run.</span><span class="g"></span>' + (u ? '<button type="button" class="btn primary" data-sq="use" title="' + esc(u.title) + '">' + esc(u.text) + '</button>' : '') + '</div>'
        + (j.ordered && n > 1 ? '<p class="sqe-i" style="margin:0 0 6px">A model does not keep ORDER BY, and some databases ignore it here. Sort in the chart.</p>' : '')
        + '<div class="sqw-t" tabindex="0" role="region" aria-label="Query result"><table><thead><tr>' + j.columns.map(function (c: any) { return '<th scope="col"' + (c.type === 'number' ? ' class="r"' : '') + '><span translate="no">' + esc(c.name) + '</span><small>' + (TYPE[c.type] || '') + '</small></th>'; }).join('') + '</tr></thead><tbody translate="no">'
        + j.rows.map(function (r: any) { return '<tr>' + r.map(function (v: any, i: any) { return '<td' + (j.columns[i].type === 'number' ? ' class="r"' : '') + '>' + (v === null ? '<i>null</i>' : esc(v)) + '</td>'; }).join('') + '</tr>'; }).join('') + '</tbody></table></div>';
      stale();
    }
    el.addEventListener('click', function (e) {
      var b = e.target!.closest('[data-sq]'), k = b && b.getAttribute('data-sq'), u;
      if (k === 'run') run();
      if (k === 'go') ed.go(+b.getAttribute('data-at'));
      if (k === 'use' && ran && ran.res && (u = o.use(ran.sql, ran.part))) { b.disabled = true; b.textContent = 'Saving…'; u.go().catch(function (x: any) { result(); var m = document.createElement('div'); m.className = 'sqw-e'; m.setAttribute('role', 'alert'); m.textContent = x.message; out.insertBefore(m, out.children[1]); }); }
    });
    el.addEventListener('mousedown', function (e) { if (e.target === go) e.preventDefault(); });      // the selection stays visible
    button();
    return { hold: ed.hold,
      /** Put it (back) into the page. The page around it is drawn again and again; the text, the caret and the result stay. (The browser forgets what Ctrl+Z would take back.) */
      mount: function (slot: any, held: any) { slot.appendChild(el); if (ran && conn !== o.conn()) { ran = null; out.innerHTML = ''; ed.error(null); } ed.refresh(); ed.back(held); button(); if (ran && ran.res) result(); } };
  }
  window.DIXI_SQL = { attach: attach, bench: bench };
})();
