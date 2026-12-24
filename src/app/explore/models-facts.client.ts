// models-facts.client.ts — «More fact tables» in the model editor (models.client.ts): add a table, match its columns to the
// fields of the model, and check the matches at the source. Served as _models/facts.js; server: modelfacts.js.
//
//   DIXI_MODELFACTS.draw(m, h) → HTML      out(m) → what is sent      open(m, h) after a model is loaded      click / change / input → handled?
//   m.facts = [{ alias, label, source: { kind, schema, table, sql }, map: [{ col, src, level? }] }]
//   h = { esc, opt, post, nameOf, aliasOf, schemas(), tablesOf(conn, schema), draw(), fail(e), payload() }
// UI text is English; other languages come from the i18n layer.
(function () {
  'use strict';
  var own = (window.DIXI_I18N || {}).own || String;      // names of the data are marked: the language layer leaves them as they are (dixi-i18n.js)
  var MAX = 3, LEVEL = [['', 'Detect automatically'], ['day', 'Day'], ['week', 'Week'], ['month', 'Month'], ['quarter', 'Quarter'], ['year', 'Year']];
  var PII = /(phone|mobile|email|address|salary|passport|id_card|national_id|birth|bank|password|token)/i, KEY = /(^|_)(id|code|year|month|day|zip|postal|phone)$/i;
  /** The field names «alias__column» are known before saving: the same rule as on the server (modelfacts.js). */
  function aliasFor(m: any, f: any, h: any) {
    var used: Record<string, number> = { f: 1 }, a = h.aliasOf(String(f.source.table || f.label || 'table').toLowerCase().replace(/^(fact|fct|f)_+/, '')), base = a, n = 2;
    (m.joins || []).concat(m.facts).forEach(function (x: any) { if (x !== f && x.alias) used[x.alias] = 1; });
    while (used[a]) a = base.slice(0, 21) + '_' + n++;
    return a;
  }
  var shared = function (m: any) { return m.columns.filter(function (c: any) { return !c.fact; }); };
  var drop = function (m: any, alias: any) { m.columns = m.columns.filter(function (c: any) { return !(c.fact && c.t === alias); }); };
  var colOf = function (m: any, n: any) { return shared(m).filter(function (c: any) { return c.name === n; })[0]; };
  function clean(f: any) { return f.source.kind === 'sql' ? { kind: 'sql', sql: f.source.sql } : { kind: 'table', schema: f.source.schema, table: f.source.table }; }

  function tables(m: any, f: any, h: any) {
    f._tables = null;
    h.tablesOf(m.source.conn, f.source.schema || '').then(function (r: any) { f._tables = r.tables || []; h.draw(); }).catch(h.fail);
  }
  /** Its columns, when the table was just picked: name, matches and fields are suggested from them. */
  function columns(m: any, f: any, h: any) {
    f._cols = null; f._wait = true; h.draw();
    h.post('_models/discover', Object.assign({ conn: m.source.conn }, clean(f))).then(function (r: any) {
      f._wait = false; f._cols = r.columns || [];
      drop(m, f.alias);
      f.label = f.source.kind === 'sql' ? f.label || 'Table ' + (m.facts.indexOf(f) + 2) : h.nameOf(f.source.table.replace(/^(fact|fct|f)_+/i, ''));
      f.alias = aliasFor(m, f, h); f.map = suggest(m, f); delete f._found;
      fields(m, f, h); h.draw();
    }).catch(function (e: any) { f._wait = false; h.draw(); h.fail(e); });
  }
  /** Columns with the same name on both sides, and the date. A suggestion: the check asks the source whether the values are the same. */
  function suggest(m: any, f: any) {
    var out: any[] = [], mine = shared(m).filter(function (c: any) { return !c.hidden && !/^_/.test(c.name); });
    f._cols.forEach(function (c: any) {
      var d = mine.filter(function (x: any) { return x.name.toLowerCase() === c.name.toLowerCase() && (x.role !== 'measure' || KEY.test(x.name)) && (x.type === 'date') === (c.type === 'date'); })[0];
      if (d) out.push({ col: d.name, src: c.name, level: '' });
    });
    var date = mine.filter(function (c: any) { return c.type === 'date' && !c.t; })[0], theirs = f._cols.filter(function (c: any) { return c.type === 'date'; })[0];
    if (date && theirs && !out.some(function (p) { return p.col === date.name || p.src === theirs.name; })) out.push({ col: date.name, src: theirs.name, level: '' });
    return out.length ? out : [{ col: '', src: '', level: '' }];
  }
  /** Its columns in the Fields list. A matched one stays hidden: the field of the model stands for it. */
  function fields(m: any, f: any, h: any) {
    var old: Dict = {}, matched = f.map.map(function (p: any) { return p.src; });
    m.columns.forEach(function (c: any) { if (c.fact && c.t === f.alias) old[c.src] = c; });
    drop(m, f.alias);
    m.columns = m.columns.concat((f._cols || []).map(function (c: any) {
      var o = old[c.name], lock = matched.indexOf(c.name) >= 0, meas = c.type === 'number' && !KEY.test(c.name);
      if (o && !!o._lock === lock) return o;
      return { name: f.alias + '__' + c.name, t: f.alias, src: c.name, fact: true, _lock: lock, srcType: c.type, type: c.type, time: c.time, label: o ? o.label : (f.label + ' · ' + h.nameOf(c.name)).slice(0, 80),
        role: meas && !lock ? 'measure' : 'dimension', agg: meas && !lock ? 'sum' : undefined, hidden: lock || !meas || PII.test(c.name) || /^_/.test(c.name) };
    }));
  }

  function draw(m: any, h: any) {
    var esc = h.esc, opt = h.opt, fs = m.facts || [], s = '<div class="md-sec"><h3>3 · More fact tables</h3><p class="note">Other tables of figures, such as targets or stock, shown side by side with the main table. Each table is totaled on its own and then joined on the fields you match here, so no row is counted twice. '
      + 'A store with a target and no sales is shown, with empty sales.</p>';
    if (fs.length) s += '<div class="md-row"><label class="note" for="mfMain">Name of the main table</label><input id="mfMain" class="btn" style="text-align:left;width:180px" data-mfmain="1" value="' + esc(m.factLabel || '') + '" placeholder="' + esc(h.nameOf(m.source.table || m.name || 'Main table')) + '"></div>';
    s += fs.map(function (f: any, i: any) {
      var cols = f._cols || [], sql = f.source.kind === 'sql', name = esc(f.label || 'table ' + (i + 2));
      var r = '<div class="md-jn"><div class="md-row"><b style="min-width:20px">' + (i + 1) + '.</b><select class="sel" data-mfs="' + i + '" data-k="kind" aria-label="Defined by">' + opt([['table', 'Table or view'], ['sql', 'SELECT statement']], f.source.kind) + '</select>'
        + (sql ? '' : '<select class="sel" data-mfs="' + i + '" data-k="schema" aria-label="Schema">' + opt([['', 'Select a schema']].concat(h.schemas().map(function (x: any) { return [x, x]; })).concat(f.source.schema && h.schemas().indexOf(f.source.schema) < 0 ? [[f.source.schema, f.source.schema]] : []), f.source.schema) + '</select>'
          + '<select class="sel" data-mfs="' + i + '" data-k="table" aria-label="Table">' + opt([['', f._tables ? 'Select a table' : 'Loading…']].concat((f._tables || []).map(function (x: any) { return [x.name, own(x.name) + (x.type === 'view' ? ' (view)' : '')]; })).concat(f.source.table && !(f._tables || []).some(function (x: any) { return x.name === f.source.table; }) ? [[f.source.table, f.source.table]] : []), f.source.table) + '</select>')
        + (f.alias ? '<label class="note" for="mfL' + i + '">Display name</label><input id="mfL' + i + '" class="btn" style="text-align:left;width:160px" data-mfs="' + i + '" data-k="label" value="' + esc(f.label || '') + '">' : '')
        + '<span style="flex:1"></span><button class="btn sm" data-mfx="' + i + '" title="Remove this table and its fields" aria-label="Remove ' + name + '">✕</button></div>';
      if (sql) r += '<textarea class="md-sql" data-mfsql="' + i + '" spellcheck="false" aria-label="SELECT" placeholder="SELECT month_start, store_id, target FROM targets">' + esc(f.source.sql || '') + '</textarea><div class="md-row"><button class="btn sm" data-mfload="' + i + '">Load columns</button></div>';
      if (f._wait) r += '<div class="note" role="status" style="padding-left:28px">Loading columns…</div>';
      if (f.alias) {
        r += '<div class="md-row note">Which field of the model does each column hold?</div>' + f.map.map(function (p: any, k: any) {
          var c = colOf(m, p.col), at = ' data-mfp="' + i + '" data-p="' + k + '"', found = f._found && f._found[k];
          return '<div class="md-row" style="padding-left:28px"><select class="sel"' + at + ' data-side="src" aria-label="Column of ' + name + '">' + opt([['', cols.length ? 'Select a column' : 'Loading…']].concat(cols.map(function (x: any) { return [x.name, x.name]; })).concat(p.src && !cols.some(function (x: any) { return x.name === p.src; }) ? [[p.src, p.src]] : []), p.src) + '</select>'
            + '<span>=</span><select class="sel"' + at + ' data-side="col" aria-label="Field of the model">' + opt([['', 'Select a field of the model']].concat(shared(m).map(function (x: any) { return [x.name, own(x.label) + (x.hidden ? ' (hidden)' : '')]; })), p.col) + '</select>'
            + (c && c.type === 'date' ? '<label class="note">One value per</label><select class="sel"' + at + ' data-side="level" aria-label="One value per">' + opt(LEVEL, p.level) + '</select>' : '')
            + '<button class="btn sm" data-mfpx="' + i + '" data-p="' + k + '" title="Remove this match" aria-label="Remove this match">✕</button>' + (found ? result(found, h) : '') + '</div>';
        }).join('') + '<div class="md-row" style="padding-left:28px"><button class="btn sm" data-mfpa="' + i + '">＋ Match a column</button></div>';
      }
      return r + '</div>';
    }).join('');
    if (m._factNotes) s += m._factNotes.length ? m._factNotes.map(function (x: any) { return '<div class="md-row"><span class="md-badge w" style="margin:0">' + 'Check</span><span class="note" style="flex:1 1 240px">' + esc(x) + '</span></div>'; }).join('') : '<div class="md-ok" role="status">The matches fit.</div>';
    return s + '<div class="md-row"><button class="btn sm" data-mfadd="1"' + (fs.length >= MAX ? ' disabled title="Maximum 3 further fact tables"' : '') + '>＋ Add a fact table</button>'
      + (fs.length ? '<button class="btn sm" data-mfcheck="1"' + (m._factBusy ? ' disabled' : '') + '>' + (m._factBusy ? 'Checking…' : 'Check the matches') + '</button><span class="note">The matches are also checked at the source on save.</span>' : '') + '</div></div>';
  }
  /** What the source said about one match. */
  function result(r: any, h: any) {
    var n = function (x: any) { return Number(x).toLocaleString('en-US'); };
    if (r.from) return '<span class="md-badge">' + h.esc(r.from) + ' – ' + h.esc(r.to) + ' · one value per ' + h.esc(r.level || 'day') + '</span>';
    return '<span class="md-badge' + (r.unknown ? ' w' : '') + '">' + n(r.values) + ' values' + (r.unknown ? ', ' + n(r.unknown) + ' unknown' : r.unknown === 0 ? ', all known' : '') + '</span>';
  }

  function out(m: any) {
    return (m.facts || []).filter(function (f: any) { return f.source.kind === 'sql' ? f.source.sql : f.source.table; }).map(function (f: any) {
      return { alias: f.alias, label: f.label, source: clean(f), map: f.map.filter(function (p: any) { return p.col || p.src; }).map(function (p: any) { return { col: p.col, src: p.src, level: p.level || undefined }; }) }; });
  }
  /** A model that was opened: the lists for its selects, and what was found when it was saved. */
  function open(m: any, h: any) {
    m.facts = (m.facts || []).map(function (f: any) { return { alias: f.alias, label: f.label, source: Object.assign({ schema: '', table: '', sql: '' }, f.source), map: f.map.map(function (p: any) { return { col: p.col, src: p.src, level: p.level || 'day' }; }), _found: f.checked && f.checked.map }; });
    m.facts.forEach(function (f: any) {
      m.columns.forEach(function (c: any) { if (c.fact && c.t === f.alias) c._lock = f.map.some(function (p: any) { return p.src === c.src; }); });
      f._cols = m.columns.filter(function (c: any) { return c.fact && c.t === f.alias; }).map(function (c: any) { return { name: c.src, type: c.srcType || c.type, time: c.time }; });       // as saved: nothing to ask
      if (f.source.kind !== 'sql') tables(m, f, h);
    });
  }
  function check(m: any, h: any) {
    m._factBusy = true; m._factNotes = null; h.draw();
    h.post('_models/check-facts', { model: h.payload() }).then(function (r: any) {
      r.facts.forEach(function (x: any) {
        var f = m.facts.filter(function (y: any) { return y.alias === x.alias; })[0]; if (!f) return;
        f._found = f.map.map(function (p: any) { return x.checked.map.filter(function (y: any) { return y.col === p.col && y.src === p.src; })[0]; });
        f.map.forEach(function (p: any, k: any) { if (f._found[k] && f._found[k].from) p.level = f._found[k].level || 'day'; });
      });
      m._factBusy = false; m._factNotes = r.warnings || []; h.draw();
    }).catch(function (e: any) { m._factBusy = false; h.fail(e); });
  }
  var stale = function (m: any, f?: any) { m._factNotes = null; if (f) delete f._found; };

  function click(e: any, m: any, h: any) {
    var t = e.target, at = function (n: string) { return t.getAttribute(n); }, f;
    if (at('data-mfadd')) { m.facts = m.facts || []; f = { source: { kind: 'table', schema: m.source.kind === 'table' ? m.source.schema : '', table: '', sql: '' }, label: '', map: [] }; m.facts.push(f); stale(m); if (f.source.schema) tables(m, f, h); else (f as Dict)._tables = []; h.draw(); return true; }
    if (at('data-mfcheck')) { check(m, h); return true; }
    if (at('data-mfx') !== null) { f = m.facts.splice(+at('data-mfx'), 1)[0]; if (f.alias) drop(m, f.alias); stale(m); h.draw(); return true; }
    if (at('data-mfload') !== null) { f = m.facts[+at('data-mfload')]; stale(m, f); columns(m, f, h); return true; }
    if (at('data-mfpa') !== null) { f = m.facts[+at('data-mfpa')]; f.map.push({ col: '', src: '', level: '' }); stale(m, f); h.draw(); return true; }
    if (at('data-mfpx') !== null) { f = m.facts[+at('data-mfpx')]; f.map.splice(+at('data-p'), 1); stale(m, f); fields(m, f, h); h.draw(); return true; }
    return false;
  }
  function change(t: any, m: any, h: any) {
    var at = function (n: string) { return t.getAttribute(n); }, f: any, k;
    if (at('data-mfmain')) { m.factLabel = t.value; return true; }
    if (at('data-mfsql') !== null) { m.facts[+at('data-mfsql')].source.sql = t.value; return true; }
    if (at('data-mfs') !== null) {
      f = m.facts[+at('data-mfs')]; k = at('data-k');
      if (k === 'label') { f.label = t.value; m.columns.forEach(function (c: any) { if (c.fact && c.t === f.alias) c.label = (f.label + ' · ' + h.nameOf(c.src)).slice(0, 80); }); h.draw(); return true; }
      f.source[k] = t.value; stale(m, f);
      if (k === 'table' && t.value) columns(m, f, h); else { if (f.alias) drop(m, f.alias); delete f.alias; f.map = []; f._cols = null; if (k !== 'table') f.source.table = ''; if (k === 'schema') tables(m, f, h); }
      h.draw(); return true;
    }
    if (at('data-mfp') !== null) { f = m.facts[+at('data-mfp')]; f.map[+at('data-p')][at('data-side')] = t.value; stale(m, f); if (at('data-side') === 'src') fields(m, f, h); h.draw(); return true; }
    return false;
  }
  window.DIXI_MODELFACTS = { draw: draw, out: out, open: open, click: click, change: change };
})();
