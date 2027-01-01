// rls.client.ts — «Row-level security» card in a report's Access tab (server side: rls.js, the row-level security design notes).
// Loaded by the cockpit page as `_rls.client.js`; the cockpit calls DIXI_RLS.render(reportId, element, ctx) each time
// it redraws the drawer, so the working copy of the rules lives HERE (not in the DOM) and survives redraws.
// ctx.grants() returns the report's access list as currently edited in the card above (to suggest people and to warn
// about viewers with no rule); DIXI_RLS.refresh() is called when that list changes.
// Rules save themselves: adding or removing a rule saves at once, changing a rule's values saves after a short pause —
// so this card has no Save button of its own next to «Save access».
// One dimension: a rule is { kieu, id, values }. Several (d.dimensions): { kieu, id, scope: { region: [...], category: [...] } },
// one value list per dimension; a list is addressed as «<rule>|<dimension in lower case>».
// UI text is English; other languages come from the i18n layer.
(function () {
  'use strict';
  var cache: Dict = {};   // report id → { d, rules, msg, bad, open, q, newWho, newVals, peek } | { loading } | { err }
  var ctxOf: Dict = {};   // report id → ctx passed by the cockpit
  var ALL = '*';
  var timer: any = null;

  function esc(v: any) { return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c as '&']; }); }
  function clone(rules: any) { return (rules || []).map(function (g: any) {
    if (!g.scope) return { kieu: g.kieu, id: g.id, values: (g.values || []).slice() };
    var o: Dict = {}; Object.keys(g.scope).forEach(function (k) { o[k] = g.scope[k].slice(); }); return { kieu: g.kieu, id: g.id, scope: o }; }); }
  function dk(x: any) { return String(x).trim().toLowerCase(); }
  function dims(c: any) { return c.d.dimensions || [c.d.dimension]; }
  function multi(c: any) { return dims(c).length > 1; }
  function getJson(r: any) { return r.json().then(function (j: any) { if (!r.ok) throw new Error(j.error || ('HTTP ' + r.status)); return j; }); }
  function fetchData(id: any) { return fetch('_rls?id=' + encodeURIComponent(id), { cache: 'no-store' }).then(getJson); }
  function mail(s: any) { return String(s || '').trim().toLowerCase(); }
  function fmt(n: any) { return Number(n || 0).toLocaleString(); }
  function group(c: any, gid: any) { return (c.d.groups || []).filter(function (x: any) { return x.id === gid; })[0] || null; }
  function groupName(c: any, gid: any) { var g = group(c, gid); return g ? (g.ten || gid) : gid; }
  function grants(id: any) { var x = ctxOf[id]; try { return (x && x.grants && x.grants()) || []; } catch (e) { return []; } }

  // ── styles (once) ───────────────────────────────────────────────────────────
  function css() {
    if (document.getElementById('rlsCss')) return;
    var s = document.createElement('style');
    s.id = 'rlsCss';
    s.textContent = ''
      + '.rls-head{display:flex;align-items:center;gap:6px}.rls-head h3{margin:0}'
      + '.rls-sum{margin:6px 0 0;font-size:13px;color:var(--muted)}.rls-sum b{color:var(--text)}'
      + '.rls-t{width:100%;border-collapse:collapse;margin-top:12px}.rls-t th{font-size:11px;text-transform:uppercase;letter-spacing:.04em;color:var(--muted);text-align:left;padding:6px 8px;border-bottom:1px solid var(--line)}'
      + '.rls-t td{padding:8px;border-bottom:1px solid var(--line);vertical-align:top}.rls-t th .rls-col{text-transform:none;letter-spacing:0;color:var(--text);font-weight:600}'
      + '.rls-who{display:flex;align-items:center;gap:6px;min-height:30px;word-break:break-all}.rls-who .ic{width:15px;height:15px;flex:none;opacity:.7}'
      + '.rls-pick{position:relative}'
      + '.rls-box{display:flex;flex-wrap:wrap;gap:4px;align-items:center;min-height:30px;padding:3px 30px 3px 6px;border:1px solid var(--line);border-radius:8px;background:var(--surface);cursor:pointer;position:relative}'
      + '.rls-box:hover,.rls-box.on{border-color:var(--brand)}.rls-box .ph{color:var(--muted);font-size:13px}'
      + '.rls-box .car{position:absolute;right:9px;top:50%;transform:translateY(-50%);color:var(--muted);font-size:11px}'
      + '.rls-chip{display:inline-flex;align-items:center;gap:3px;background:var(--brand-soft);color:var(--brand);border-radius:6px;padding:1px 4px 1px 8px;font-size:12.5px;line-height:20px}'
      + '.rls-chip.all{background:var(--ok-soft);color:var(--ok)}.rls-chip.new{background:var(--warn-soft);color:var(--warn)}'
      + '.rls-chip button{border:0;background:none;color:inherit;cursor:pointer;font-size:14px;line-height:1;padding:0 3px;opacity:.7}.rls-chip button:hover{opacity:1}'
      + '.rls-pop{position:absolute;z-index:30;left:0;right:0;top:calc(100% + 4px);background:var(--surface);border:1px solid var(--line);border-radius:10px;box-shadow:var(--shadow);padding:6px;max-height:280px;overflow:auto;min-width:220px}'
      + '.rls-pop input.q{width:100%;box-sizing:border-box;margin-bottom:4px}'
      + '.rls-opt{display:flex;align-items:center;gap:8px;padding:6px 8px;border-radius:6px;cursor:pointer;font-size:13px}.rls-opt:hover{background:var(--surface-2)}'
      + '.rls-opt .tag{margin-left:auto;font-size:11px;color:var(--warn)}.rls-opt.sep{border-bottom:1px solid var(--line);border-radius:6px 6px 0 0;margin-bottom:2px}'
      + '.rls-act{white-space:nowrap;text-align:right}'
      + '.rls-x{border:0;background:none;color:var(--muted);cursor:pointer;width:28px;height:28px;border-radius:6px;font-size:17px;line-height:1}.rls-x:hover{background:var(--err-soft);color:var(--err)}'
      + '.rls-eye{border:0;background:none;color:var(--muted);cursor:pointer;width:28px;height:28px;border-radius:6px;font-size:14px}.rls-eye:hover,.rls-eye.on{background:var(--brand-soft);color:var(--brand)}'
      + '.rls-peek{font-size:12.5px;color:var(--muted);margin-top:5px}.rls-peek b{color:var(--text)}'
      + '.rls-warn{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin-top:10px;padding:8px 10px;border-radius:8px;background:var(--warn-soft);color:var(--warn);font-size:13px}'
      + '.rls-dim{display:grid;grid-template-columns:100px minmax(0,1fr);gap:8px;align-items:center}.rls-dim+.rls-dim{margin-top:6px}.rls-dim>span{font-size:12.5px;color:var(--muted);overflow:hidden;text-overflow:ellipsis}.rls-add{display:grid;grid-template-columns:minmax(180px,1fr) minmax(200px,1.4fr) auto;gap:8px;margin-top:10px;align-items:start}'
      + '.rls-add input.who{width:100%;box-sizing:border-box;text-align:left}'
      + '@media(max-width:640px){.rls-add{grid-template-columns:1fr}.rls-dim{grid-template-columns:1fr;gap:2px}}'
      + '.rls-st{font-size:12px;margin-top:6px}';
    document.head.appendChild(s);
  }

  // ── who ─────────────────────────────────────────────────────────────────────
  var IC_PERSON = '<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 4-6 8-6s8 2 8 6"/></svg>';
  var IC_GROUP = '<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="9" cy="8" r="3.5"/><circle cx="17" cy="9" r="2.5"/><path d="M2 20c0-3.5 3-5.5 7-5.5s7 2 7 5.5M16 14.5c3 0 6 1.5 6 4.5"/></svg>';
  var IC_ALL = '<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18"/></svg>';
  function whoHtml(c: any, g: any) {
    if (g.kieu === 'all') return '<span class="rls-who">' + IC_ALL + '<b>Everyone</b></span>';
    if (g.kieu === 'nhom') return '<span class="rls-who">' + IC_GROUP + '<b>' + esc(groupName(c, g.id)) + '</b></span>';
    return '<span class="rls-who" translate="no">' + IC_PERSON + esc(g.id) + '</span>';
  }
  /** People with view access who would open an empty report, as the server sees them (rules of the report and rules for all reports
   *  together). Asked again after every save and after every change of the access list. */
  function uncovered(id: any, c: any) {
    var opens: Dict = {}; grants(id).forEach(function (x: any) { if (x.vai !== 'chu') opens[x.kieu + ':' + mail(x.id)] = 1; });
    return (c.d.without || []).filter(function (x: any) { return opens[x.kieu + ':' + mail(x.id)]; });
  }
  function grantLabel(c: any, x: any) { return x.kieu === 'all' ? 'Everyone' : x.kieu === 'nhom' ? groupName(c, x.id) : x.id; }
  function suggestions(id: any, c: any) {
    var seen: Dict = {}, out: any[] = [];
    function add(v: any, label: string) { var k = mail(v); if (!k || seen[k]) return; seen[k] = 1; out.push({ v: v, label: label }); }
    grants(id).forEach(function (x: any) {
      if (x.kieu === 'nguoi') add(x.id, '👤 has access to this report');
      else if (x.kieu === 'nhom') add(groupName(c, x.id), '👥 group · has access');
    });
    (c.d.groups || []).forEach(function (g: any) { add(g.ten || g.id, '👥 group'); });
    add('Everyone', '🌐 everyone who can view');
    return out;
  }
  function parseWho(c: any, text: any) {
    var t = String(text || '').trim();
    if (!t) return { err: 'Select a user or a group.' };
    if (/^everyone$/i.test(t)) return { kieu: 'all', id: '' };
    var g = (c.d.groups || []).filter(function (x: any) { return mail(x.ten) === mail(t) || mail(x.id) === mail(t); })[0];
    if (g) return { kieu: 'nhom', id: g.id };
    if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(t)) return { kieu: 'nguoi', id: mail(t) };
    return { err: '"' + t + '" is not an email address or a group name.' };
  }

  // ── value picker ────────────────────────────────────────────────────────────
  function known(c: any, key: any) { var i = String(key).indexOf('|'), v = c.d.values || []; return i < 0 ? (Array.isArray(v) ? v : []) : v[key.slice(i + 1)] || []; }
  function chips(c: any, vals: any, key: string) {
    if (!vals.length) return '<span class="ph">' + (multi(c) ? 'Nothing from this rule' : 'Select values') + '</span>';
    if (vals.indexOf(ALL) >= 0) return '<span class="rls-chip all">All data<button type="button" data-rls-unchip="' + key + '" data-v="' + ALL + '" aria-label="Remove">×</button></span>';
    var isKnown = known(c, key);
    return vals.map(function (v: any) {
      var nw = isKnown.length && isKnown.indexOf(v) < 0;
      return '<span class="rls-chip' + (nw ? ' new' : '') + '"' + (nw ? ' title="Not in the current data"' : '') + ' translate="no">' + esc(v)
        + '<button type="button" data-rls-unchip="' + key + '" data-v="' + esc(v) + '" aria-label="Remove">×</button></span>';
    }).join('');
  }
  function pop(c: any, vals: any, key: string) {
    var q = mail(c.q);
    var isKnown = known(c, key);
    var list = isKnown.filter(function (v: any) { return !q || mail(v).indexOf(q) >= 0; }).slice(0, 200);
    var exact = q && isKnown.some(function (v: any) { return mail(v) === q; });
    var isAll = vals.indexOf(ALL) >= 0;
    return '<div class="rls-pop" data-rls-pop="' + key + '">'
      + '<input class="btn q" data-rls-q="' + key + '" placeholder="Search values…" value="' + esc(c.q || '') + '" autocomplete="off">'
      + (!q ? '<label class="rls-opt sep"><input type="checkbox" data-rls-opt="' + key + '" data-v="' + ALL + '"' + (isAll ? ' checked' : '') + '> <b>All data</b></label>' : '')
      + list.map(function (v: any) {
        return '<label class="rls-opt"><input type="checkbox" data-rls-opt="' + key + '" data-v="' + esc(v) + '"' + (!isAll && vals.indexOf(v) >= 0 ? ' checked' : '') + '> <span translate="no">' + esc(v) + '</span></label>';
      }).join('')
      + (q && !exact ? '<div class="rls-opt" data-rls-typed="' + key + '"><span>Add "<span translate="no">' + esc(c.q.trim()) + '</span>"</span><span class="tag">not in the current data</span></div>' : '')
      + (!list.length && !q ? '<p class="note" style="margin:6px 8px">No values. Refresh the report or enter a value above.</p>' : '')
      + '</div>';
  }
  function picker(c: any, vals: any, key: string) {
    var open = c.open === key;
    return '<div class="rls-pick"><div class="rls-box' + (open ? ' on' : '') + '" data-rls-toggle="' + key + '" role="button" tabindex="0">'
      + chips(c, vals, key) + '<span class="car">▾</span></div>' + (open ? pop(c, vals, key) : '') + '</div>';
  }
  function at(key: any) { var i = key.indexOf('|'); return i < 0 ? [key, ''] : [key.slice(0, i), key.slice(i + 1)]; }
  function isNew(key: any) { return at(key)[0] === 'new'; }
  function valsOf(c: any, key: any) { var a = at(key); if (a[1]) return (a[0] === 'new' ? c.newScope : c.rules[Number(a[0])].scope)[a[1]] || []; return a[0] === 'new' ? c.newVals : c.rules[Number(a[0])].values; }
  function setVals(c: any, key: any, vals: any) { var a = at(key); if (a[1]) (a[0] === 'new' ? c.newScope : c.rules[Number(a[0])].scope)[a[1]] = vals; else if (a[0] === 'new') c.newVals = vals; else c.rules[Number(a[0])].values = vals; }
  /** One value list, or one per dimension. */
  function pickers(c: any, key: string) {
    if (!multi(c)) return picker(c, valsOf(c, key), key);
    return dims(c).map(function (d: any) { var k = key + '|' + dk(d); return '<div class="rls-dim"><span translate="no" title="' + esc(d) + '">' + esc(d) + '</span>' + picker(c, valsOf(c, k), k) + '</div>'; }).join('');
  }

  // ── «View as» ───────────────────────────────────────────────────────────────
  function filtered(c: any) { return Object.keys(c.d.datasets || {}); }
  /** "1,240 / 3,600 rows of sales", the largest dataset first. */
  function rowsText(rows: any) {
    var r = (rows || []).slice().sort(function (a: any, b: any) { return b.total - a.total; })[0];
    return r ? '<b>' + fmt(r.n) + '</b> / ' + fmt(r.total) + ' rows of <code>' + esc(r.name) + '</code>' : '';
  }
  function peekHtml(id: any, c: any, i: any) {
    var p = c.peek;
    if (!p || p.i !== i) return '';
    if (p.loading) return '<div class="rls-peek"><span class="spin"></span></div>';
    if (p.err) return '<div class="rls-peek" style="color:var(--err)">' + esc(p.err) + '</div>';
    if (p.rule) return '<div class="rls-peek">' + esc(p.who) + ': <span translate="no">' + esc(p.rule) + '</span> <span class="note">(from this rule only; other rules can grant more)</span></div>';
    if (!p.t.opens) return '<div class="rls-peek">' + esc(p.who) + ' cannot open this report. Grant access under "Report access" first.</div>';
    var t = p.t, txt = rowsText(t.rows);
    // Data values are names (never translated); «all data» / «no data» are UI words (translated).
    var what = t.scope === null ? '<span>all data</span>' : t.lacking.length ? '<span>no data</span>: nothing for <span translate="no">' + esc(t.lacking.join(', ')) + '</span>' : '<span translate="no">' + esc(t.text) + '</span>';
    return '<div class="rls-peek"><span translate="no">' + esc(p.who) + '</span> sees ' + (txt ? txt + ' · ' : '') + what
      + (t.all ? '' : ' <a target="_blank" rel="noopener" href="r/' + encodeURIComponent(id) + '?as=' + encodeURIComponent(p.who) + '">Open as this person</a>') + '</div>';
  }
  function ruleText(c: any, g: any) {
    var l = function (v: any) { return !v || !v.length ? 'nothing' : v[0] === ALL ? 'all data' : v.join(', '); };
    return multi(c) ? dims(c).map(function (d: any) { return d + ': ' + l(g.scope[dk(d)]); }).join(' · ') : l(g.values);
  }
  function doPeek(id: any, c: any, i: number) {
    var g = c.rules[i];
    if (c.peek && c.peek.i === i) { c.peek = null; return paint(id); }
    // A group or Everyone: what this rule alone gives; a member may get more from other rules.
    if (g.kieu !== 'nguoi') { c.peek = { i: i, who: g.kieu === 'all' ? 'Everyone' : groupName(c, g.id), rule: ruleText(c, g) }; return paint(id); }
    c.peek = { i: i, who: g.id, loading: true };
    paint(id);
    fetch('_rls/try?id=' + encodeURIComponent(id) + '&who=' + encodeURIComponent(g.id), { cache: 'no-store' }).then(getJson).then(function (j: any) {
      if (c.peek && c.peek.i === i) { c.peek = { i: i, who: g.id, t: j }; paint(id); }
    }).catch(function (e: any) { if (c.peek && c.peek.i === i) { c.peek = { i: i, err: e.message }; paint(id); } });
  }

  // ── save ────────────────────────────────────────────────────────────────────
  function save(id: any, c: any, now?: boolean) {
    clearTimeout(timer);
    c.dirty = true;
    var go = function () {
      c.saving = true; c.msg = ''; paint(id);
      fetch('_rls', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: id, rules: c.rules }) })
        .then(getJson)
        .then(function (j: any) { c.d.rules = j.rules; c.d.without = j.without || []; c.peek = null; c.dirty = false; c.saving = false; c.msg = 'Saved'; c.bad = false; paint(id); })
        .catch(function (err: any) { c.saving = false; c.msg = err.message; c.bad = true; paint(id); });
    };
    if (now) go(); else { timer = setTimeout(go, 700); paint(id); }
  }

  // ── paint ───────────────────────────────────────────────────────────────────
  function paint(id: any) {
    var el = document.getElementById('paneRls');
    if (!el || el.getAttribute('data-rls-id') !== id) return;
    var c = cache[id];
    if (!c || c.loading) { el.innerHTML = ''; return; }
    if (c.err) { el.innerHTML = '<div class="card"><h3>Row-level security</h3><p class="note">' + esc(c.err) + '</p></div>'; return; }
    var d = c.d;
    if (!d.on && !d.locked) { el.innerHTML = ''; return; }
    css();
    if (d.locked) {
      el.innerHTML = '<div class="card"><div class="rls-head"><h3>Row-level security</h3></div>'
        + '<div class="rls-warn"><span>This report has ' + (d.rules.length === 1 ? '1 rule' : d.rules.length + ' rules') + ' for row-level security, but the published package does not define the column to use. '
        + 'For security, users with a limited scope cannot open it.</span></div>'
        + '<p class="rls-sum">To restore access, publish a package that has the "rls" block. Alternatively, switch off row-level security: everyone who can open the report then sees all rows.</p>'
        + '<div style="margin-top:10px">' + (c.askOff ? '<button type="button" class="btn danger" data-rls-off="yes">Show all rows to everyone</button> <button type="button" class="btn" data-rls-off="no">Cancel</button>'
          : '<button type="button" class="btn" data-rls-off="ask">Switch off…</button>') + '</div>'
        + (c.msg ? '<div class="rls-st"><span style="color:var(--err)">' + esc(c.msg) + '</span></div>' : '') + '</div>';
      return;
    }
    // Remember focus in the search box across the redraw.
    var fq = document.activeElement && document.activeElement.getAttribute && document.activeElement.getAttribute('data-rls-q');
    var fw = document.activeElement && document.activeElement.id === 'rlsAi';

    // A dataset that a dimension does not limit is said out loud: its totals can be larger than those of the others.
    var filters = filtered(c).map(function (k) { var x = d.datasets[k], openDims = multi(c) && x && !x.via ? dims(c).filter(function (y: any) { return x[y] === false; }) : []; return '<code>' + esc(k) + '</code>' + (openDims.length ? ' <span style="color:var(--warn)">(not limited by <span translate="no">' + esc(openDims.join(', ')) + '</span>)</span>' : ''); }).join(', ');
    var publicKeys = (d.public || []).map(function (k: any) { return '<code>' + esc(k) + '</code>'; }).join(', ');
    var tip = 'Each viewer receives a copy of the report that contains only their rows. The file does not include any other rows. '
      + 'A user matched by several rules (their own, a group, Everyone) receives the values of all these rules. '
      + 'Datasets: ' + filtered(c).map(function (k) { var x = d.datasets[k]; return k + (typeof x === 'string' ? ' (' + x + ')' : x.via ? ' (via ' + x.via + ' on ' + x.key + ')' : ' (' + dims(c).map(function (y: any) { return x[y] === false ? 'not limited by ' + y : x[y]; }).join(', ') + ')'); }).join(', ') + '.';
    var notReady = (d.periods || []).filter(function (p: any) { return !p.ready; }).map(function (p: any) { return p.date; });
    var missing = uncovered(id, c);

    var rows = c.rules.map(function (g: any, i: any) {
      return '<tr><td style="width:38%">' + whoHtml(c, g) + peekHtml(id, c, i) + '</td>'
        + '<td>' + pickers(c, String(i)) + '</td>'
        + '<td class="rls-act"><button type="button" class="rls-eye' + (c.peek && c.peek.i === i ? ' on' : '') + '" data-rls-peek="' + i + '" title="View as…" aria-label="View as">👁</button>'
        + '<button type="button" class="rls-x" data-rls-del="' + i + '" title="Remove rule" aria-label="Remove rule">×</button></td></tr>';
    }).join('');

    el.innerHTML = '<div class="card">'
      + '<div class="rls-head"><h3>Row-level security</h3><span class="r-info" title="' + esc(tip) + '">i</span></div>'
      + (multi(c) ? '<p class="rls-sum">Viewers see only rows that match all of these: <b translate="no">' + esc(dims(c).join(', ')) + '</b>. Nothing for one of them means no data' + ((d.free || []).length ? ', except <b translate="no">' + esc(d.free.join(', ')) + '</b>, which does not limit people without a row' : '') + '. Owners and admins always see all rows.</p>'
        : '<p class="rls-sum">Viewers see only rows whose <b translate="no">' + esc(d.dimension) + '</b> matches their rule. No rule means no data. Owners and admins always see all rows.</p>')
      + (d.shared ? '<p class="rls-sum">' + (d.shared.rows ? 'Also from <b>Access → Row-level security</b>: ' + fmt(d.shared.rows) + (d.shared.rows === 1 ? ' row for ' : ' rows for ') + fmt(d.shared.people) + (d.shared.people === 1 ? ' user or group' : ' people and groups') + ', shared by all reports that use <b translate="no">' + esc(dims(c).join(', ')) + '</b>' + ((d.shared.above || []).length ? ', given through <b translate="no">' + esc(d.shared.above.join(', ')) + '</b> too' : '') + '. The rules below apply to this report only.'
        : 'The rules below apply to this report only.' + (d.admin ? ' To set rules for all reports, use <b>Access → Row-level security</b>.' : '')) + (d.admin ? ' <button type="button" class="lk" data-go="scopes">Rules for all reports</button>' : '') + '</p>' : '')
      + '<p class="rls-sum">Applies to: ' + (filters || '—') + (publicKeys ? ' · Not filtered: ' + publicKeys : '') + '</p>'
      + ((d.beyond || []).length ? '<p class="rls-sum">' + d.beyond.map(function (b: any) { return (b.rows === 1 ? '1 more row' : fmt(b.rows) + ' more rows') + ' by <b translate="no">' + esc(b.name) + '</b>' + (b.used ? '' : ', which this report no longer uses'); }).join('; ') + '. Managed in Access → Row-level security.</p>' : '')
      + (notReady.length ? '<div class="rls-warn">Viewers with a limited scope cannot open ' + esc(notReady.slice(0, 6).join(', ')) + (notReady.length > 6 ? ' …' : '')
        + ' until these periods are refreshed.</div>' : '')
      + '<div style="overflow-x:auto"><table class="rls-t"><thead><tr><th>User or group</th><th>Allowed values' + (multi(c) ? '' : ' (<span class="rls-col" translate="no">' + esc(d.dimension) + '</span>)') + '</th><th></th></tr></thead><tbody>'
      + (rows || '<tr><td colspan="3" class="note">' + (d.shared && d.shared.rows ? 'No rules for this report. The rules for all reports apply.' : 'No rules. Only owners and admins see any rows.') + '</td></tr>')
      + '</tbody></table></div>'
      + (missing.length ? '<div class="rls-warn" title="' + esc(missing.map(function (x: any) { return grantLabel(c, x); }).join(', ')) + '">⚠ <span>'
        + esc(missing.length === 1 ? '1 viewer has no rule and will see no data' : missing.length + ' viewers have no rule and will see no data')
        + ':</span> <b translate="no">' + esc(missing.slice(0, 3).map(function (x: any) { return grantLabel(c, x); }).join(', ')) + (missing.length > 3 ? ' …' : '') + '</b>'
        + '<button type="button" class="btn sm" id="rlsQuick" data-who="' + esc(grantLabel(c, missing[0])) + '">Add rule</button></div>' : '')
      + '<div class="rls-add">'
      + '<input class="btn who" id="rlsAi" list="rlsWho" placeholder="Search people or groups…" autocomplete="off" value="' + esc(c.newWho || '') + '">'
      + '<datalist id="rlsWho">' + suggestions(id, c).map(function (s) { return '<option value="' + esc(s.v) + '">' + esc(s.label) + '</option>'; }).join('') + '</datalist>'
      + '<div>' + pickers(c, 'new') + '</div>'
      + '<button type="button" class="btn primary" id="rlsThem">+ Add</button></div>'
      + '<div class="rls-st">' + (c.saving ? '<span class="note">Saving…</span>'
        : c.msg ? '<span style="color:' + (c.bad ? 'var(--err)' : 'var(--ok)') + '">' + esc(c.msg) + (c.bad ? '' : ' ✓') + '</span>'
        : c.dirty ? '<span class="note">Waiting to save…</span>' : '') + '</div>'
      + '</div>';

    if (fq) { var q = el.querySelector('[data-rls-q="' + fq + '"]'); if (q) { q.focus(); var n = q.value.length; q.setSelectionRange(n, n); } }
    else if (c.open != null) { var q2 = el.querySelector('[data-rls-q]'); if (q2) q2.focus(); }
    if (fw) { var w = document.getElementById('rlsAi'); if (w) { w.focus(); var m = w.value.length; w.setSelectionRange(m, m); } }
  }

  function render(id: any, el: any, ctx?: any) {
    if (ctx) ctxOf[id] = ctx;
    el.setAttribute('data-rls-id', id);
    if (!el.getAttribute('data-rls-wired')) wire(el);
    if (!cache[id]) {
      cache[id] = { loading: true };
      fetchData(id).then(function (d: any) { cache[id] = { d: d, rules: clone(d.rules), newVals: [], newScope: {}, newWho: '', open: null, q: '' }; paint(id); })
        .catch(function (e: any) { cache[id] = { err: e.message }; paint(id); });
    }
    paint(id);
  }

  function toggleVal(c: any, key: any, v: any, on: any) {
    var vals = valsOf(c, key).slice();
    if (v === ALL) vals = on ? [ALL] : [];
    else {
      vals = vals.filter(function (x: any) { return x !== ALL; });
      if (on && vals.indexOf(v) < 0) vals.push(v);
      if (!on) vals = vals.filter(function (x: any) { return x !== v; });
    }
    setVals(c, key, vals);
  }

  function wire(el: any) {
    el.setAttribute('data-rls-wired', '1');
    var cur = function () { var id = el.getAttribute('data-rls-id'); return { id: id, c: cache[id] }; };
    el.addEventListener('input', function (e: any) {
      var x = cur(); if (!x.c || !x.c.rules) return;
      if (e.target.hasAttribute('data-rls-q')) { x.c.q = e.target.value; paint(x.id); }
      else if (e.target.id === 'rlsAi') x.c.newWho = e.target.value;
    });
    el.addEventListener('keydown', function (e: any) {
      var x = cur(); if (!x.c || !x.c.rules) return;
      var t = e.target;
      if (t.hasAttribute('data-rls-q')) {
        var key = t.getAttribute('data-rls-q');
        if (e.key === 'Escape') { e.preventDefault(); x.c.open = null; x.c.q = ''; paint(x.id); }
        if (e.key === 'Enter') {
          e.preventDefault();
          var q = x.c.q.trim(); if (!q) return;
          var hit = known(x.c, key).filter(function (v: any) { return mail(v) === mail(q); })[0] || q;
          toggleVal(x.c, key, hit, true); x.c.q = '';
          if (!isNew(key)) save(x.id, x.c);
          paint(x.id);
        }
      } else if (t.hasAttribute('data-rls-toggle') && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); t.click(); }
      else if (t.id === 'rlsAi' && e.key === 'Enter') { e.preventDefault(); var b = document.getElementById('rlsThem'); if (b) b.click(); }
    });
    el.addEventListener('change', function (e: any) {
      var x = cur(); if (!x.c || !x.c.rules) return;
      var t = e.target;
      if (!t.hasAttribute('data-rls-opt')) return;
      var key = t.getAttribute('data-rls-opt');
      toggleVal(x.c, key, t.getAttribute('data-v'), t.checked);
      if (!isNew(key)) save(x.id, x.c); else paint(x.id);
    });
    el.addEventListener('click', function (e: any) {
      e.rlsSeen = true;   // the redraw below may detach e.target; the document listener must not read that as «clicked outside»
      var x = cur(); var c = x.c, id = x.id;
      if (!c || !c.rules) return;
      var t = e.target;
      var off = t.closest('[data-rls-off]');
      if (off) {
        var offId = off.getAttribute('data-rls-off');
        c.askOff = offId === 'ask'; c.msg = '';
        if (offId !== 'yes') return paint(id);
        fetch('_rls', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: id, off: true }) }).then(getJson)
          .then(function () { delete cache[id]; render(id, el); }).catch(function (err: any) { c.msg = err.message; paint(id); });
        return;
      }
      var un = t.closest('[data-rls-unchip]');
      if (un) {
        e.stopPropagation();
        var k0 = un.getAttribute('data-rls-unchip');
        toggleVal(c, k0, un.getAttribute('data-v'), false);
        if (!isNew(k0)) save(id, c); else paint(id);
        return;
      }
      var tg = t.closest('[data-rls-toggle]');
      if (tg) { var k = tg.getAttribute('data-rls-toggle'); c.open = c.open === k ? null : k; c.q = ''; return paint(id); }
      var typed = t.closest('[data-rls-typed]');
      if (typed) { var k2 = typed.getAttribute('data-rls-typed'); toggleVal(c, k2, c.q.trim(), true); c.q = ''; if (!isNew(k2)) save(id, c); else paint(id); return; }
      if (t.closest('.rls-pop')) return;
      var del = t.closest('[data-rls-del]');
      if (del) { c.rules.splice(Number(del.getAttribute('data-rls-del')), 1); c.open = null; c.peek = null; return save(id, c, true); }
      var pk = t.closest('[data-rls-peek]');
      if (pk) return doPeek(id, c, Number(pk.getAttribute('data-rls-peek')));
      if (t.id === 'rlsQuick') {
        c.newWho = t.getAttribute('data-who'); c.open = 'new' + (multi(c) ? '|' + dk(dims(c)[0]) : ''); c.q = ''; paint(id);
        return;
      }
      if (t.id === 'rlsThem') {
        var w = parseWho(c, document.getElementById('rlsAi')!.value);
        if (w.err) { c.msg = w.err; c.bad = true; return paint(id); }
        var hasValues = multi(c) ? dims(c).some(function (d: any) { return (c.newScope[dk(d)] || []).length; }) : c.newVals.length;
        if (!hasValues) { c.msg = 'Select the allowed values.'; c.bad = true; return paint(id); }
        var same = c.rules.filter(function (g: any) { return g.kieu === w.kieu && mail(g.id) === mail(w.id); })[0];
        if (same) {
          // Same person or group again: merge the values into their rule instead of refusing.
          var to = String(c.rules.indexOf(same));
          if (multi(c)) dims(c).forEach(function (d: any) { (c.newScope[dk(d)] || []).forEach(function (v: any) { toggleVal(c, to + '|' + dk(d), v, true); }); });
          else c.newVals.forEach(function (v: any) { toggleVal(c, to, v, true); });
        } else if (multi(c)) { var o: Dict = {}; dims(c).forEach(function (d: any) { o[dk(d)] = (c.newScope[dk(d)] || []).slice(); }); c.rules.push({ kieu: w.kieu, id: w.id, scope: o }); }
        else c.rules.push({ kieu: w.kieu, id: w.id, values: c.newVals.slice() });
        c.newVals = []; c.newScope = {}; c.newWho = ''; c.open = null; c.q = '';
        return save(id, c, true);
      }
      if (c.open != null) { c.open = null; c.q = ''; paint(id); }
    });
    // A click anywhere else on the page closes an open value list.
    document.addEventListener('click', function (e) {
      var x = cur(); if (!x.c || x.c.open == null) return;
      if (e.rlsSeen || el.contains(e.target)) return;
      x.c.open = null; x.c.q = ''; paint(x.id);
    });
  }

  window.DIXI_RLS = { 
    render: render,
    reset: function (id: any) { delete cache[id]; },
    // The access list above changed (added or removed a viewer): redraw the warning and suggestions.
    refresh: function () {
      var el = document.getElementById('paneRls'), id = el && el.getAttribute('data-rls-id'), c = id && cache[id]; if (!el) return;
      paint(id);
      // The list saves itself a moment later; then ask again whom the rules for all reports reach.
      if (c && c.d && c.d.on) { clearTimeout(c.hoi); c.hoi = setTimeout(function () { fetchData(id).then(function (d: any) { c.d.shared = d.shared; var before = uncovered(id, c).length; c.d.without = d.without; paint(id);
        // Said beside «Saved» too: the warning itself stands further down and is easy to miss.
        var st = document.getElementById('qSt');
        if (st && uncovered(id, c).length > before) st.innerHTML = '<span style="color:var(--warn)">Saved, but the person or group you added will see no data yet. Add a rule under Row-level security.</span>'; }).catch(function () { /* the old answer stays */ }); }, 1500); }
    },
  };
})();
