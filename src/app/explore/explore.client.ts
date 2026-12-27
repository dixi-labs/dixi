// explore.client.ts — the Explore page (server side: explore.js, design: the Explore design notes).
// Loaded by the cockpit page as `_explore.client.js`; the cockpit calls DIXI_EXPLORE.render(element) when the
// Explore view opens. Pick a connection → schema → table, then filter / group / sum / count and look at the rows.
// UI text is English; other languages come from the i18n layer.
(function () {
  'use strict';
  var S: Dict = { src: '', schema: '', table: '', sources: null, schemas: [], tables: [], cols: [], groupBy: [], measures: [{ fn: 'count', col: '' }],
    filters: [], result: null, rows: null, profile: null, view: 'table', busy: '', err: '',
    sort: '', top: '', show: 'value', prev: false, recon: null };
  var EL: any = null;
  // Names and values of the data are marked, so that the language layer leaves them as they are (dixi-i18n.js).
  var I = window.DIXI_I18N || {}, own = I.own || String, part = I.part || String;
  var FN = [['count', 'Count rows'], ['sum', 'Sum'], ['avg', 'Average'], ['min', 'Min'], ['max', 'Max'], ['distinct', 'Count distinct']];
  var OPS = [['in', 'is one of'], ['notin', 'is not'], ['contains', part('contains')], ['gte', '≥'], ['lte', '≤'], ['isnull', 'is empty'], ['notnull', 'is not empty']];

  function esc(v: any) { return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c as '&']; }); }
  function getJson(r: any) { return r.json().then(function (j: any) { if (!r.ok) throw new Error(j.error || ('HTTP ' + r.status)); return j; }); }
  function post(p: string, b: any) { return fetch(p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) }).then(getJson); }
  function fmtNum(v: any) {
    if (v === null || v === undefined || v === '') return '<span class="note">—</span>';
    var n = Number(v);
    if (typeof v !== 'boolean' && v !== '' && isFinite(n) && /^-?[\d.eE+]+$/.test(String(v))) return n.toLocaleString('en-US', { maximumFractionDigits: 2 });
    return esc(own(v));
  }
  function col(n: any) { return S.cols.filter(function (c: any) { return c.name === n; })[0] || null; }
  function css() {
    if (document.getElementById('exCss')) return;
    var s = document.createElement('style'); s.id = 'exCss';
    s.textContent = '.ex-row{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin:0 0 10px}.ex-row .sel,.ex-row .btn{max-width:100%}'
      + '.ex-cols{display:flex;flex-wrap:wrap;gap:6px}.ex-col{border:1px solid var(--line);border-radius:8px;padding:3px 9px;font-size:12.5px;cursor:pointer;background:var(--surface)}'
      + '.ex-col:hover,.ex-col.on{border-color:var(--brand);color:var(--brand)}.ex-col i{font-style:normal;color:var(--muted);margin-left:5px;font-size:11px}'
      + '.ex-b{display:grid;grid-template-columns:110px 1fr;gap:8px 12px;align-items:start}.ex-b>b{font-size:12px;text-transform:uppercase;letter-spacing:.04em;color:var(--muted);padding-top:7px}'
      + '.ex-chips{display:flex;flex-wrap:wrap;gap:6px;align-items:center}.ex-chip{display:inline-flex;gap:6px;align-items:center;background:var(--brand-soft);color:var(--brand);border-radius:8px;padding:3px 4px 3px 9px;font-size:12.5px}'
      + '.ex-chip button{border:0;background:none;color:inherit;cursor:pointer;font-size:15px;line-height:1;padding:0 4px}'
      + '.ex-f{display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin-bottom:6px}.ex-f input.btn{min-width:180px;text-align:left}'
      + '.ex-res table td.n,.ex-res table th.n{text-align:right;font-variant-numeric:tabular-nums}.ex-res tr.tot td{font-weight:700;border-top:2px solid var(--line)}'
      + '.ex-res tr.sub td{font-weight:600;background:var(--surface-2)}.ex-res tr.dr{cursor:pointer}.ex-res tr.dr:hover td{background:var(--brand-soft)}'
      + '.ex-bar{display:grid;grid-template-columns:minmax(80px,30%) 1fr;gap:4px 10px;align-items:center;font-size:12.5px}.ex-bar .b{height:16px;background:var(--brand);border-radius:3px;min-width:1px}'
      + '.ex-prof{display:grid;grid-template-columns:repeat(auto-fit,minmax(120px,1fr));gap:8px;margin:8px 0}.ex-prof div{background:var(--surface-2);border-radius:8px;padding:8px}.ex-prof b{display:block;font-size:16px}'
      + '.ex-seg{display:inline-flex;border:1px solid var(--line);border-radius:8px;overflow:hidden}.ex-seg button{border:0;background:none;padding:5px 10px;cursor:pointer;color:var(--muted);font:inherit;font-size:12.5px}'
      + '.ex-seg button[aria-pressed=true]{background:var(--brand-soft);color:var(--brand);font-weight:600}'
      + '.ex-res td.up{color:var(--ok)}.ex-res td.down{color:var(--err)}.ex-res tr.diff td{background:var(--err-soft)}'
      + '.ex-line{width:100%;height:260px}.ex-line text{font-size:11px;fill:var(--muted)}.ex-leg{display:flex;flex-wrap:wrap;gap:10px;font-size:12px;margin-top:4px}.ex-leg i{display:inline-block;width:10px;height:10px;border-radius:2px;margin-right:4px}'
      + '@media(max-width:640px){.ex-b{grid-template-columns:1fr}.ex-b>b{padding-top:0}}';
    document.head.appendChild(s);
  }

  // ── loading ─────────────────────────────────────────────────────────────────
  function loadSources() {
    return fetch('_explore/sources', { cache: 'no-store' }).then(getJson).then(function (j: any) { S.sources = j.sources; draw(); });
  }
  function pickSource(id: any) {
    S.src = id; S.schema = ''; S.table = ''; S.schemas = []; S.tables = []; S.cols = []; S.result = null; S.rows = null; S.profile = null; S.err = '';
    if (!id) return draw();
    S.busy = 'Loading schemas…'; draw();
    post('_explore/schemas', { conn: id }).then(function (j: any) {
      S.schemas = j.schemas; S.busy = '';
      if (j.schemas.length === 1) return pickSchema(j.schemas[0]);
      draw();
    }).catch(fail);
  }
  function pickSchema(sc: any) {
    S.schema = sc; S.table = ''; S.tables = []; S.cols = []; S.result = null; S.rows = null; S.profile = null;
    if (!sc) return draw();
    S.busy = 'Loading tables…'; draw();
    post('_explore/tables', { conn: S.src, schema: sc }).then(function (j: any) { S.tables = j.tables; S.busy = ''; draw(); }).catch(fail);
  }
  function pickTable(t: any) {
    if (!S.tables.some(function (x: any) { return x.name === t; })) return;
    S.table = t; S.cols = []; S.groupBy = []; S.measures = [{ fn: 'count', col: '' }]; S.filters = []; S.result = null; S.rows = null; S.profile = null;
    S.busy = 'Loading columns…'; draw();
    post('_explore/columns', { conn: S.src, schema: S.schema, table: t }).then(function (j: any) { S.cols = j.columns; S.busy = ''; draw(); }).catch(fail);
  }
  function fail(e: any) { S.busy = ''; S.err = e.message; draw(); }
  function spec(extra: any) {
    var b: Dict = { conn: S.src, schema: S.schema, table: S.table, filters: S.filters.filter(function (f: any) { return f.col; }).map(function (f: any) {
      var o: Dict = { col: f.col, op: f.op };
      if (f.op === 'in' || f.op === 'notin') o.values = String(f.value || '').split(',').map(function (x) { return x.trim(); }).filter(Boolean);
      else if (f.op !== 'isnull' && f.op !== 'notnull') o.value = f.value;
      return o;
    }), groupBy: S.groupBy, measures: S.measures, sort: S.sort, top: S.top ? Number(S.top) : undefined };
    for (var k in extra) b[k] = extra[k];
    return b;
  }
  function run(fresh?: boolean) {
    S.busy = 'Running…'; S.err = ''; S.rows = null; if (S.recon) S.recon.out = null; draw();
    var b = spec({ mode: 'agg', fresh: !!fresh });
    post('_explore/query', b).then(function (j: any) { S.result = { spec: b, data: j }; S.busy = ''; draw(); saveLink(); }).catch(fail);
  }
  function showRows(extraCls: any) {
    S.busy = 'Loading rows…'; S.err = ''; draw();
    var b = spec({ mode: 'rows' });
    b.filters = b.filters.concat(extraCls || []);
    post('_explore/query', b).then(function (j: any) { S.rows = { spec: b, data: j }; S.busy = ''; draw();
      var r = document.getElementById('exRowsBox'); if (r) r.scrollIntoView({ behavior: 'smooth', block: 'start' }); }).catch(fail);
  }
  function profileCol(c: any) {
    if (S.profile && S.profile.col === c) { S.profile = null; return draw(); }
    S.profile = { col: c, busy: true }; draw();
    post('_explore/query', spec({ mode: 'profile', col: c })).then(function (j: any) { S.profile = { col: c, data: j }; draw(); })
      .catch(function (e: any) { S.profile = { col: c, err: e.message }; draw(); });
  }
  // The current question in the address (#explore=…), so it can be bookmarked or sent. The receiver still sees only
  // what their own access allows: the link holds the question, never the data.
  function saveLink() {
    try {
      var s = btoa(unescape(encodeURIComponent(JSON.stringify({ c: S.src, s: S.schema, t: S.table, g: S.groupBy, m: S.measures, f: S.filters }))));
      history.replaceState(null, '', location.pathname + location.search + '#explore=' + s);
    } catch (e) { /* the link is a convenience */ }
  }
  function fromLink() {
    var m = /#explore=([^&]+)/.exec(location.hash);
    if (!m) return null;
    try { return JSON.parse(decodeURIComponent(escape(atob(m[1])))); } catch (e) { return null; }
  }

  // ── drawing ─────────────────────────────────────────────────────────────────
  function measureName(m: any) { var f = FN.filter(function (x) { return x[0] === m.fn; })[0]; return m.fn === 'count' && !m.col ? 'Rows' : (f ? f[1] : m.fn) + ' of ' + m.col; }
  /** The same names for the screen (the plain ones go into the CSV file). */
  function said(m: any) { var f = FN.filter(function (x) { return x[0] === m.fn; })[0]; return m.fn === 'count' && !m.col ? 'Rows' : part(part(f ? f[1] : m.fn) + ' of ' + own(m.col)); }
  function saidGroup(g: any) { return own(g.col) + (g.bucket ? ' (' + part(g.bucket) + ')' : ''); }
  function groupName(g: any) { return g.col + (g.bucket ? ' (' + g.bucket + ')' : ''); }
  /** Sources grouped: connections first, then «Report data» (the datasets inside reports you can edit). */
  function sourceGroups(ds: any, val: any) {
    var o = function (s: any) { return '<option value="' + esc(s.id) + '"' + (s.id === val ? ' selected' : '') + '>' + esc(own((s.code ? s.code + ' · ' : '') + s.name) + (s.type === 'report' ? '' : ' · ' + s.typeName)) + '</option>'; };
    var kn = ds.filter(function (s: any) { return s.type !== 'report'; }), reportSources = ds.filter(function (s: any) { return s.type === 'report'; });
    return (kn.length ? '<optgroup label="Connections">' + kn.map(o).join('') + '</optgroup>' : '') + (reportSources.length ? '<optgroup label="Report data">' + reportSources.map(o).join('') + '</optgroup>' : '');
  }
  function selectHtml(id: string, opts: any, val: any, attr?: string) {
    return '<select class="sel" ' + (attr || '') + ' id="' + id + '">' + opts.map(function (o: any) {
      return '<option value="' + esc(o[0]) + '"' + (o[0] === val ? ' selected' : '') + '>' + esc(o[0] === o[1] ? own(o[1]) : o[1]) + '</option>'; }).join('') + '</select>';
  }
  function draw() {
    if (!EL) return;
    css();
    if (S.sources === null) { EL.innerHTML = '<div class="empty">Loading…</div>'; return; }
    if (!S.sources.length) {
      EL.innerHTML = '<div class="card"><h3>No data sources available</h3><p class="note" style="margin:0">Explore reads databases, data warehouses, CSV and Parquet files on S3 or Google Cloud Storage, and the tables of Data entry (admins only). To explore a spreadsheet, load it through Data entry. '
        + 'Request access from a connection owner, or add a connection on the Connections page.</p></div>';
      return;
    }
    var h = '<div class="card"><div class="ex-row">'
      + '<select class="sel" id="exSrc" aria-label="Data source"><option value="">Select a data source…</option>'
      + sourceGroups(S.sources, S.src) + '</select>'
      + (S.schemas.length > 1 ? selectHtml('exSch', [['', 'Schema…']].concat(S.schemas.map(function (x: any) { return [x, x]; })), S.schema, 'aria-label="Schema"') : '')
      + (S.tables.length ? '<input class="btn" id="exTbl" list="exTblL" style="min-width:240px;text-align:left" placeholder="Search tables" value="' + esc(S.table) + '" autocomplete="off">'
        + '<datalist id="exTblL">' + S.tables.map(function (t: any) { return '<option value="' + esc(t.name) + '">' + (t.type === 'view' ? 'view' : '') + '</option>'; }).join('') + '</datalist>'
        + '<span class="note">' + S.tables.length + ' table' + (S.tables.length === 1 ? '' : 's') + '</span>' : (S.schema && !S.busy ? '<span class="note">No accessible tables in this schema.</span>' : ''))
      + '</div><p class="note" style="margin:0">Schemas and tables are limited to those the connection account can read.</p></div>';
    if (S.err) h += '<div class="callout" style="background:var(--err-soft);color:var(--err)">' + esc(S.err) + '</div>';
    if (S.busy) h += '<p class="note"><span class="spin"></span> ' + esc(S.busy) + '</p>';
    if (S.cols.length) h += drawTable();
    if (S.result) h += drawResult();
    if (S.rows) h += drawRows();
    EL.innerHTML = h;
  }
  function drawTable() {
    var colOptions = S.cols.map(function (c: any) { return [c.name, c.name]; });
    var numCols = S.cols.filter(function (c: any) { return c.type === 'number'; }).map(function (c: any) { return [c.name, c.name]; });
    var h = '<div class="card"><h3 style="margin-bottom:6px">' + esc(own(S.table)) + ' <span class="note">· ' + S.cols.length + ' columns. Click a column to view its profile.</span></h3>'
      + '<div class="ex-cols">' + S.cols.map(function (c: any) {
        return '<span class="notranslate ex-col' + (S.profile && S.profile.col === c.name ? ' on' : '') + '" data-exprof="' + esc(c.name) + '" title="' + esc(c.source || c.type) + '">' + esc(c.name) + '<i>' + esc(c.type) + '</i></span>'; }).join('') + '</div>';
    if (S.profile) h += drawProfile();
    h += '</div><div class="card"><div class="ex-b">'
      // Group by
      + '<b>Group by</b><div class="ex-chips">' + S.groupBy.map(function (g: any, i: any) {
        return '<span class="ex-chip">' + esc(saidGroup(g)) + '<button type="button" data-exgdel="' + i + '" aria-label="Remove">×</button></span>'; }).join('')
      + (S.groupBy.length < 3 ? selectHtml('exGCol', [['', '+ column']].concat(colOptions), '', 'aria-label="Group by column"') : '') + '</div>'
      // Measures
      + '<b>Measures</b><div class="ex-chips">' + S.measures.map(function (m: any, i: any) {
        return '<span class="ex-chip">' + esc(said(m)) + (S.measures.length > 1 ? '<button type="button" data-exmdel="' + i + '" aria-label="Remove">×</button>' : '') + '</span>'; }).join('')
      + (S.measures.length < 8 ? selectHtml('exMFn', [['', '+ measure']].concat(FN.map(function (f) { return [f[0], f[1]]; })), '', 'aria-label="Measure"')
        + '<span id="exMColW"></span>' : '') + '</div>'
      // Filters
      + '<b>Filters</b><div>' + S.filters.map(function (f: any, i: any) {
        var c = col(f.col) || { type: 'string' };
        var can = f.op !== 'isnull' && f.op !== 'notnull';
        return '<div class="ex-f">' + selectHtml('', [['', 'Column…']].concat(colOptions), f.col, 'data-exfcol="' + i + '"')
          + selectHtml('', OPS, f.op, 'data-exfop="' + i + '"')
          + (can ? '<input class="btn" data-exfval="' + i + '" value="' + esc(f.value || '') + '" placeholder="' + (f.op === 'in' || f.op === 'notin' ? 'values, separated by commas' : c.type === 'date' ? 'YYYY-MM-DD' : 'value') + '">' : '')
          + '<button type="button" class="x-sm" data-exfdel="' + i + '" aria-label="Remove filter">×</button></div>';
      }).join('') + '<button type="button" class="btn sm" id="exFAdd">+ Add filter</button></div>'
      + '<b>Order</b><div class="ex-chips">' + selectHtml('exSort', [['', 'By group'], ['desc', 'Largest first'], ['asc', 'Smallest first']], S.sort, 'aria-label="Order"')
      + '<span class="note">Top</span><input class="btn" id="exTop" type="number" min="1" max="2000" style="width:90px;text-align:left" placeholder="all" value="' + esc(S.top) + '"></div>'
      + '</div><div class="actions" style="margin-top:12px"><button class="btn primary" id="exRun" type="button">Run query</button>'
      + '<button class="btn" id="exRows" type="button">View rows</button>'
      + (numCols.length ? '' : '<span class="note">No numeric columns in this table. Sum and average are not available.</span>') + '</div></div>';
    return h;
  }
  function drawProfile() {
    var p = S.profile;
    if (p.busy) return '<p class="note"><span class="spin"></span> Profiling ' + esc(own(p.col)) + '…</p>';
    if (p.err) return '<p class="note" style="color:var(--err)">' + esc(p.err) + '</p>';
    var a = p.data.profile || [], n = Number(a[0]) || 0, filled = Number(a[1]) || 0;
    return '<div class="ex-prof"><div>Rows<b>' + fmtNum(n) + '</b></div><div>Empty<b>' + fmtNum(n - filled) + '</b><span class="note">' + (n ? Math.round((n - filled) / n * 1000) / 10 : 0) + '%</span></div>'
      + '<div>Distinct values<b>' + fmtNum(a[2]) + '</b></div><div>Min<b>' + fmtNum(a[3]) + '</b></div><div>Max<b>' + fmtNum(a[4]) + '</b></div></div>'
      + '<table class="t"><thead><tr><th>Top values of ' + esc(own(p.col)) + '</th><th class="n">Rows</th></tr></thead><tbody>'
      + (p.data.top || []).map(function (r: any) { return '<tr><td>' + fmtNum(r[0]) + '</td><td class="n">' + fmtNum(r[1]) + '</td></tr>'; }).join('') + '</tbody></table>';
  }
  /** Result: table (subtotals, % of total, change vs previous), pivot (two groups), or chart (bars / lines). */
  function drawResult() {
    var r = S.result, d = r.data, g = r.spec.groupBy || [], m = r.spec.measures;
    var additive = m.map(function (x: any) { return x.fn === 'sum' || x.fn === 'count'; });
    var isDate = g.length && (g[0].bucket || (col(g[0].col) || {}).type === 'date');
    var vw = S.view === 'pivot' && g.length !== 2 ? 'table' : S.view;
    var seg = function (k: string, label: string) { return '<button type="button" data-exview="' + k + '" aria-pressed="' + (vw === k) + '">' + label + '</button>'; };
    var head = '<div class="actions" style="margin:0 0 8px;gap:8px"><b>' + d.rows.length + (d.truncated ? '+' : '') + ' row' + (d.rows.length === 1 ? '' : 's') + '</b>'
      + '<span class="note">' + (d.cached ? 'from cache · ' : '') + (d.ms ? d.ms + ' ms' : '') + '</span><span class="spacer" style="flex:1"></span>'
      + (g.length ? '<span class="ex-seg">' + seg('table', 'Table') + (g.length === 2 ? seg('pivot', 'Pivot') : '') + seg('chart', 'Chart') + '</span>' : '')
      + (vw !== 'chart' && additive.some(Boolean) && d.total ? selectHtml('exShow', [['value', 'Values'], ['pct', '% of total']], S.show, 'aria-label="Show as"') : '')
      + (vw === 'table' && g.length === 1 && isDate && !r.spec.sort ? '<label class="check note"><input type="checkbox" id="exPrev"' + (S.prev ? ' checked' : '') + '> vs previous</label>' : '')
      + '<button class="btn sm" type="button" id="exCsv">CSV</button><button class="btn sm" type="button" id="exFresh" title="Query the source directly, bypassing the 10-minute cache">Refresh</button>'
      + '<button class="btn sm" type="button" id="exRecon" title="Compare these values with another table, such as report data with its source">Compare…</button></div>'
      + (d.truncated ? '<p class="note">Showing the first ' + d.rows.length + ' groups. Add a filter, use Top, or group by fewer columns.</p>' : '');
    var pct = function (v: any, i: any) { var t = d.total && Number(d.total[i]); return t ? (Number(v) / t * 100).toFixed(1) + '%' : '—'; };
    var o = function (v: any, i: any) { return S.show === 'pct' && additive[i] && d.total ? pct(v, i) : fmtNum(v); };
    var bodyRows;
    if (vw === 'chart' && g.length) bodyRows = isDate ? drawLines(d, g, m) : drawChart(d, g, m);
    else if (vw === 'pivot') bodyRows = drawPivot(d, g, m, o);
    else {
      var rows: any[] = [], prevKey: any = null, sub: any = null;
      var subRow = function () {
        if (sub && g.length > 1) rows.push('<tr class="sub"><td colspan="' + g.length + '">' + fmtNum(prevKey) + ' · <span>subtotal</span></td>' + sub.map(function (v: any, i: any) { return '<td class="n">' + (additive[i] ? o(v, i) : '') + '</td>'; }).join('') + (S.prev ? '<td></td><td></td>' : '') + '</tr>');
      };
      var prevOn = S.prev && g.length === 1 && isDate && !r.spec.sort;
      d.rows.forEach(function (row: any, idx: any) {
        if (g.length > 1 && prevKey !== null && row[0] !== prevKey) { subRow(); sub = null; }
        if (g.length > 1) { if (!sub) sub = m.map(function () { return 0; }); m.forEach(function (x: any, i: any) { if (additive[i]) sub[i] += Number(row[g.length + i]) || 0; }); prevKey = row[0]; }
        var extraCls = '';
        if (prevOn) {
          var mp = 1 + measureIdx(m);
          var a = Number(row[mp]), b = idx ? Number(d.rows[idx - 1][mp]) : NaN;
          var dt = idx ? a - b : NaN, dp = idx && b ? dt / Math.abs(b) * 100 : NaN;
          extraCls = '<td class="n ' + (dt > 0 ? 'up' : dt < 0 ? 'down' : '') + '">' + (isFinite(dt) ? (dt > 0 ? '+' : '') + fmtNum(dt) : '—') + '</td>'
            + '<td class="n ' + (dp > 0 ? 'up' : dp < 0 ? 'down' : '') + '">' + (isFinite(dp) ? (dp > 0 ? '+' : '') + dp.toFixed(1) + '%' : '—') + '</td>';
        }
        rows.push('<tr class="dr" data-exdrill="' + idx + '" title="View these rows">' + row.map(function (v: any, i: any) { return '<td' + (i >= g.length ? ' class="n"' : '') + '>' + (i >= g.length ? o(v, i - g.length) : fmtNum(v)) + '</td>'; }).join('') + extraCls + '</tr>');
      });
      subRow();
      bodyRows = '<div style="overflow-x:auto"><table class="t"><thead><tr>' + g.map(function (x: any) { return '<th>' + esc(saidGroup(x)) + '</th>'; }).join('')
        + m.map(function (x: any) { return '<th class="n">' + esc(said(x)) + '</th>'; }).join('') + (prevOn ? '<th class="n">Change in ' + esc(part(said(m[measureIdx(m)]))) + '</th><th class="n">%</th>' : '') + '</tr></thead><tbody>' + rows.join('')
        + (d.total && g.length ? '<tr class="tot"><td colspan="' + g.length + '">Total</td>' + d.total.map(function (v: any, i: any) { return '<td class="n">' + (S.show === 'pct' && additive[i] ? '100%' : fmtNum(v)) + '</td>'; }).join('') + (prevOn ? '<td></td><td></td>' : '') + '</tr>' : '')
        + '</tbody></table></div>';
    }
    return '<div class="card ex-res">' + head + bodyRows + (S.recon ? drawRecon() : '')
      + '<details class="tech" style="margin-top:8px"><summary>SQL sent to the source</summary><pre class="code">' + esc(d.sql) + '</pre></details></div>';
  }
  /** The measure a chart or pivot shows: the first one that is not a plain row count (else the count). */
  function measureIdx(m: any) { for (var i = 0; i < m.length; i++) if (!(m[i].fn === 'count' && !m[i].col)) return i; return 0; }
  /** Two groups → rows × columns, first measure in the cells, totals on both sides (additive measures). */
  function drawPivot(d: any, g: any, m: any, o: any) {
    var rowKeys: any[] = [], cols: any[] = [], cell: Dict = {}, mi = measureIdx(m);
    d.rows.forEach(function (r: any) {
      var a = String(r[0]), b = String(r[1]);
      if (rowKeys.indexOf(a) < 0) rowKeys.push(a);
      if (cols.indexOf(b) < 0) cols.push(b);
      cell[a + '\u0000' + b] = r[2 + mi];
    });
    cols.sort(); var tooMany = cols.length > 40; if (tooMany) cols = cols.slice(0, 40);
    var additive = m[mi].fn === 'sum' || m[mi].fn === 'count';
    var colTotals = cols.map(function () { return 0; }), grandTotal = 0;
    var body = rowKeys.map(function (a) {
      var rowTotal = 0;
      var tds = cols.map(function (b, j) { var v = cell[a + '\u0000' + b]; if (v != null) { rowTotal += Number(v) || 0; colTotals[j] += Number(v) || 0; } return '<td class="n">' + (v == null ? '<span class="note">—</span>' : o(v, mi)) + '</td>'; }).join('');
      grandTotal += rowTotal;
      return '<tr><td>' + fmtNum(a === 'null' ? null : a) + '</td>' + tds + (additive ? '<td class="n"><b>' + o(rowTotal, mi) + '</b></td>' : '') + '</tr>';
    }).join('');
    return '<p class="note" style="margin-top:0">' + esc(part(said(m[mi])) + ': ' + part(saidGroup(g[0])) + ' in rows, ' + part(saidGroup(g[1])) + ' in columns') + (tooMany ? ' <span>(first 40 columns)</span>' : '') + '</p>'
      + '<div style="overflow-x:auto"><table class="t"><thead><tr><th></th>' + cols.map(function (b) { return '<th class="n">' + fmtNum(b === 'null' ? null : b) + '</th>'; }).join('') + (additive ? '<th class="n">Total</th>' : '') + '</tr></thead><tbody>' + body
      + (additive ? '<tr class="tot"><td>Total</td>' + colTotals.map(function (v) { return '<td class="n">' + o(v, mi) + '</td>'; }).join('') + '<td class="n">' + o(grandTotal, mi) + '</td></tr>' : '') + '</tbody></table></div>';
  }
  function drawChart(d: any, g: any, m: any) {
    var ds = d.rows.slice(0, 40), mi = measureIdx(m);
    var max = Math.max.apply(null, ds.map(function (r: any) { return Math.abs(Number(r[g.length + mi]) || 0); }).concat([1]));
    return '<p class="note" style="margin-top:0">' + esc(part(said(m[mi])) + ' by ' + part(g.map(saidGroup).join(' · '))) + (d.rows.length > 40 ? ' <span>(first 40)</span>' : '') + '</p><div class="ex-bar">'
      + ds.map(function (r: any) {
        var v = Number(r[g.length + mi]) || 0;
        return '<span>' + esc(own(r.slice(0, g.length).join(' · '))) + '</span><span style="display:flex;gap:8px;align-items:center"><span class="b" style="width:' + Math.max(0.5, Math.abs(v) / max * 100) + '%"></span>' + fmtNum(v) + '</span>';
      }).join('') + '</div>';
  }
  /** Dates → a line per series (the second group, up to 8), first measure. */
  function drawLines(d: any, g: any, m: any) {
    var PALETTE = ['#344fa2', '#1f8a5b', '#b26b00', '#c0392b', '#7d3c98', '#1a8fa6', '#6b7a2a', '#a6456b'];
    var x: any[] = [], seri: Dict = {}, label: any[] = [], mi = measureIdx(m);
    d.rows.forEach(function (r: any) {
      var k = String(r[0]), s = g.length > 1 ? String(r[1]) : measureName(m[mi]);
      if (x.indexOf(k) < 0) x.push(k);
      if (!seri[s]) { if (label.length >= 8) return; seri[s] = {}; label.push(s); }
      seri[s][k] = Number(r[g.length + mi]) || 0;
    });
    x.sort();
    var vals: any[] = []; label.forEach(function (s) { x.forEach(function (k) { if (seri[s][k] != null) vals.push(seri[s][k]); }); });
    var min = Math.min.apply(null, vals.concat([0])), hi = Math.max.apply(null, vals.concat([1]));
    var W = 900, H = 240, L = 60, B = 24, R = 10, T = 10;
    var px = function (i: number) { return L + (x.length > 1 ? i / (x.length - 1) : 0.5) * (W - L - R); };
    var py = function (v: any) { return T + (1 - (v - min) / ((hi - min) || 1)) * (H - T - B); };
    var gridLines = [0, 0.25, 0.5, 0.75, 1].map(function (f) { var v = min + (hi - min) * f, y = py(v); return '<line x1="' + L + '" x2="' + (W - R) + '" y1="' + y + '" y2="' + y + '" stroke="var(--line)"/><text x="' + (L - 6) + '" y="' + (y + 4) + '" text-anchor="end">' + Number(v.toPrecision(3)).toLocaleString('en-US') + '</text>'; }).join('');
    var xLabels = x.map(function (k, i) { return i % Math.ceil(x.length / 8) ? '' : '<text x="' + px(i) + '" y="' + (H - 6) + '" text-anchor="middle">' + esc(k.slice(0, 10)) + '</text>'; }).join('');
    var lines = label.map(function (s, j) {
      var pts = x.map(function (k, i) { return seri[s][k] == null ? null : px(i) + ',' + py(seri[s][k]); }).filter(Boolean);
      return '<polyline fill="none" stroke="' + PALETTE[j] + '" stroke-width="2" points="' + pts.join(' ') + '"/>';
    }).join('');
    return '<p class="note" style="margin-top:0">' + esc(g.length > 1 ? part(said(m[mi])) + ' by ' + part(saidGroup(g[1])) : said(m[mi])) + '</p><svg class="ex-line" viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="none">' + gridLines + xLabels + lines + '</svg>'
      + '<div class="ex-leg">' + label.map(function (s, j) { return '<span><i style="background:' + PALETTE[j] + '"></i>' + esc(g.length > 1 ? own(s) : said(m[mi])) + '</span>'; }).join('') + '</div>';
  }

  // ── Reconcile: the same number from two places, group by group ──────────────────────────────
  function drawRecon() {
    var c = S.recon, g = S.result.spec.groupBy[0], m = S.result.spec.measures[measureIdx(S.result.spec.measures)];
    if (!g) return '<div class="card" style="margin-top:10px;background:var(--surface-2)"><p class="note" style="margin:0">Comparison requires grouping by at least one column.</p></div>';
    var h = '<div class="card" style="margin-top:10px;background:var(--surface-2)"><h3 style="margin-bottom:6px">Compare with another table</h3>'
      + '<p class="note" style="margin-top:0">Compares ' + esc(part(said(m)) + ' by ' + part(saidGroup(g))) + ' with the same figure in another table, such as report data with its source. Filters are not applied to the other table.</p>'
      + '<div class="ex-row"><select class="sel" id="rcSrc"><option value="">Select a source…</option>' + sourceGroups(S.sources, c.src) + '</select>'
      + (c.schemas.length > 1 ? selectHtml('rcSch', [['', 'Schema…']].concat(c.schemas.map(function (x: any) { return [x, x]; })), c.schema) : '')
      + (c.tables.length ? selectHtml('rcTbl', [['', 'Table…']].concat(c.tables.map(function (t: any) { return [t.name, t.name]; })), c.table) : '') + '</div>';
    if (c.cols.length) {
      var colOptions = c.cols.map(function (x: any) { return [x.name, x.name]; });
      h += '<div class="ex-row"><span class="note">Group by</span>' + selectHtml('rcG', colOptions, c.gcol) + (m.col ? '<span class="note">' + esc(part((FN.filter(function (x) { return x[0] === m.fn; })[0] || [0, m.fn])[1]) + ' of') + '</span>' + selectHtml('rcM', colOptions, c.mcol) : '<span class="note">count rows</span>')
        + '<button class="btn primary sm" id="rcRun" type="button">Compare</button></div>';
    }
    if (c.busy) h += '<p class="note"><span class="spin"></span> Comparing…</p>';
    if (c.err) h += '<p class="note" style="color:var(--err)">' + esc(c.err) + '</p>';
    if (c.out) {
      var o = c.out, diffCount = o.filter(function (x: any) { return x.lech; }).length;
      h += '<p><b>' + (diffCount ? diffCount + ' of ' + o.length + ' groups differ' : 'All ' + o.length + ' groups match') + '</b> <span class="note">(difference above 0.5%, or group missing on one side)</span></p>'
        + '<div style="overflow-x:auto;max-height:420px"><table class="t"><thead><tr><th>' + esc(saidGroup(g)) + '</th><th class="n">This table</th><th class="n">Other table</th><th class="n">Difference</th><th class="n">%</th></tr></thead><tbody>'
        + o.map(function (x: any) {
          return '<tr' + (x.lech ? ' class="diff"' : '') + '><td>' + fmtNum(x.k) + '</td><td class="n">' + fmtNum(x.a) + '</td><td class="n">' + fmtNum(x.b) + '</td><td class="n">' + (x.d == null ? '—' : fmtNum(x.d)) + '</td><td class="n">' + (x.p == null ? '—' : x.p.toFixed(2) + '%') + '</td></tr>';
        }).join('') + '</tbody></table></div>';
    }
    return h + '</div>';
  }
  function reconPick(k: string, v: any): any {
    var c = S.recon;
    if (k === 'src') { c.src = v; c.schema = ''; c.table = ''; c.schemas = []; c.tables = []; c.cols = []; c.out = null; if (!v) return draw();
      return post('_explore/schemas', { conn: v }).then(function (j: any): any { c.schemas = j.schemas; if (j.schemas.length === 1) return reconPick('sch', j.schemas[0]); draw(); }).catch(function (e: any) { c.err = e.message; draw(); }); }
    if (k === 'sch') { c.schema = v; c.tables = []; c.cols = []; c.out = null;
      return post('_explore/tables', { conn: c.src, schema: v }).then(function (j: any) { c.tables = j.tables; draw(); }).catch(function (e: any) { c.err = e.message; draw(); }); }
    if (k === 'tbl') { c.table = v; c.cols = []; c.out = null;
      return post('_explore/columns', { conn: c.src, schema: c.schema, table: v }).then(function (j: any) {
        c.cols = j.columns;
        var g = S.result.spec.groupBy[0], m = S.result.spec.measures[measureIdx(S.result.spec.measures)];
        var find = function (n: any) { return (j.columns.filter(function (x: any) { return x.name.toLowerCase() === String(n || '').toLowerCase(); })[0] || j.columns[0] || {}).name; };
        c.gcol = find(g && g.col); c.mcol = find(m && m.col); draw();
      }).catch(function (e: any) { c.err = e.message; draw(); }); }
  }
  function reconRun() {
    var c = S.recon, g = S.result.spec.groupBy[0], m = S.result.spec.measures[measureIdx(S.result.spec.measures)];
    c.busy = true; c.err = ''; c.out = null; draw();
    var a = post('_explore/query', Object.assign({}, S.result.spec, { groupBy: [g], measures: [m], sort: '', top: undefined, mode: 'agg' }));
    var b = post('_explore/query', { conn: c.src, schema: c.schema, table: c.table, mode: 'agg', groupBy: [{ col: c.gcol, bucket: g.bucket || '' }],
      measures: [m.col ? { fn: m.fn, col: c.mcol } : { fn: 'count' }], filters: [] });
    Promise.all([a, b]).then(function (k) {
      var key = function (v: any) { return v === null || v === undefined ? '(empty)' : String(v).slice(0, 10).match(/^\d{4}-\d{2}-\d{2}$/) ? String(v).slice(0, 10) : String(v); };
      var A: Dict = {}, B: Dict = {}, allKeys: any[] = [];
      k[0].rows.forEach(function (r: any) { A[key(r[0])] = Number(r[1]); if (allKeys.indexOf(key(r[0])) < 0) allKeys.push(key(r[0])); });
      k[1].rows.forEach(function (r: any) { B[key(r[0])] = Number(r[1]); if (allKeys.indexOf(key(r[0])) < 0) allKeys.push(key(r[0])); });
      allKeys.sort();
      c.out = allKeys.map(function (x) {
        var va = A[x], vb = B[x], both = va != null && vb != null, d = both ? va - vb : null, p = both && vb ? d! / Math.abs(vb) * 100 : (both && !va && !vb ? 0 : null);
        return { k: x, a: va == null ? null : va, b: vb == null ? null : vb, d: d, p: p, lech: !both || (p == null ? d !== 0 : Math.abs(p) > 0.5) };
      });
      c.busy = false; draw();
    }).catch(function (e: any) { c.busy = false; c.err = e.message; draw(); });
  }
  function drawRows() {
    var d = S.rows.data;
    var cols = S.cols.map(function (c: any) { return c.name; });
    return '<div class="card ex-res" id="exRowsBox"><div class="actions" style="margin:0 0 8px"><b>' + d.rows.length + (d.truncated ? '+' : '') + ' rows</b>'
      + (d.truncated ? '<span class="note">first 1,000 shown</span>' : '') + '<span class="spacer" style="flex:1"></span><button class="btn sm" type="button" id="exRowsCsv">CSV</button>'
      + '<button class="btn sm" type="button" id="exRowsClose">Close</button></div><div style="overflow:auto;max-height:520px"><table class="t"><thead><tr>'
      + cols.map(function (c: any) { return '<th>' + esc(own(c)) + '</th>'; }).join('') + '</tr></thead><tbody>'
      + d.rows.map(function (r: any) { return '<tr>' + r.map(function (v: any) { return '<td>' + fmtNum(v) + '</td>'; }).join('') + '</tr>'; }).join('') + '</tbody></table></div></div>';
  }
  function csv(head: any, rows: any, label: string) {
    var q = function (v: any) { v = v == null ? '' : String(v); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
    var txt = '﻿' + [head].concat(rows).map(function (r) { return r.map(q).join(','); }).join('\n');
    var a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([txt], { type: 'text/csv;charset=utf-8' }));
    a.download = label + '.csv'; document.body.appendChild(a); a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }

  // ── events ──────────────────────────────────────────────────────────────────
  function wire(el: any) {
    el.addEventListener('change', function (e: any) {
      var t = e.target;
      if (t.id === 'exSrc') return pickSource(t.value);
      if (t.id === 'exSch') return pickSchema(t.value);
      if (t.id === 'exTbl') return pickTable(t.value);
      if (t.id === 'exGCol' && t.value) {
        var c = col(t.value);
        S.groupBy.push({ col: t.value, bucket: c && c.type === 'date' ? 'month' : '' }); return draw();
      }
      if (t.id === 'exMFn' && t.value) {
        if (t.value === 'count') { S.measures.push({ fn: 'count', col: '' }); return draw(); }
        var countCols = S.cols.filter(function (c: any) { return t.value === 'distinct' || t.value === 'min' || t.value === 'max' || c.type === 'number'; });
        var w = document.getElementById('exMColW')!;
        w.innerHTML = selectHtml('exMCol', [['', 'of column…']].concat(countCols.map(function (c: any) { return [c.name, c.name]; })), '', 'data-fn="' + t.value + '" aria-label="Measure column"');
        return;
      }
      if (t.id === 'exMCol' && t.value) { S.measures.push({ fn: t.getAttribute('data-fn'), col: t.value }); return draw(); }
      if (t.hasAttribute('data-exfcol')) { S.filters[+t.getAttribute('data-exfcol')].col = t.value; return draw(); }
      if (t.id === 'exSort') { S.sort = t.value; return; }
      if (t.id === 'exShow') { S.show = t.value; return draw(); }
      if (t.id === 'exPrev') { S.prev = t.checked; return draw(); }
      if (t.id === 'rcSrc') return reconPick('src', t.value);
      if (t.id === 'rcSch') return reconPick('sch', t.value);
      if (t.id === 'rcTbl') return reconPick('tbl', t.value);
      if (t.id === 'rcG') { S.recon.gcol = t.value; return; }
      if (t.id === 'rcM') { S.recon.mcol = t.value; return; }
      if (t.hasAttribute('data-exfop')) { S.filters[+t.getAttribute('data-exfop')].op = t.value; return draw(); }
    });
    el.addEventListener('input', function (e: any) {
      var t = e.target;
      if (t.hasAttribute('data-exfval')) S.filters[+t.getAttribute('data-exfval')].value = t.value;
      if (t.id === 'exTop') S.top = t.value;
    });
    el.addEventListener('keydown', function (e: any) {
      if (e.key === 'Enter' && e.target.id === 'exTbl') { e.preventDefault(); pickTable(e.target.value); }
      if (e.key === 'Enter' && e.target.hasAttribute('data-exfval')) { e.preventDefault(); run(); }
    });
    el.addEventListener('click', function (e: any) {
      var t = e.target, x;
      if ((x = t.closest('[data-exprof]'))) return profileCol(x.getAttribute('data-exprof'));
      if ((x = t.closest('[data-exgdel]'))) { S.groupBy.splice(+x.getAttribute('data-exgdel'), 1); return draw(); }
      if ((x = t.closest('[data-exmdel]'))) { S.measures.splice(+x.getAttribute('data-exmdel'), 1); return draw(); }
      if ((x = t.closest('[data-exfdel]'))) { S.filters.splice(+x.getAttribute('data-exfdel'), 1); return draw(); }
      if (t.id === 'exFAdd') { S.filters.push({ col: '', op: 'in', value: '' }); return draw(); }
      if (t.id === 'exRun') return run(false);
      if (t.id === 'exFresh') return run(true);
      if (t.id === 'exRows') return showRows([]);
      if (t.id === 'exRowsClose') { S.rows = null; return draw(); }
      if ((x = t.closest('[data-exview]'))) { S.view = x.getAttribute('data-exview'); return draw(); }
      if (t.id === 'exRecon') { S.recon = S.recon ? null : { src: '', schema: '', table: '', schemas: [], tables: [], cols: [], gcol: '', mcol: '', out: null }; return draw(); }
      if (t.id === 'rcRun') return reconRun();
      if (t.id === 'exCsv' && S.result) {
        var r = S.result;
        return csv(r.spec.groupBy.map(groupName).concat(r.spec.measures.map(measureName)), r.data.rows, S.table + '-summary');
      }
      if (t.id === 'exRowsCsv' && S.rows) return csv(S.cols.map(function (c: any) { return c.name; }), S.rows.data.rows, S.table + '-rows');
      // Click a group → the rows behind it (a date grouped by month/year cannot be matched exactly: that column is skipped).
      if ((x = t.closest('[data-exdrill]')) && S.result) {
        var row = S.result.data.rows[+x.getAttribute('data-exdrill')];
        var extraCls: any[] = [];
        S.result.spec.groupBy.forEach(function (g: any, i: any) {
          if (g.bucket) return;
          extraCls.push(row[i] === null ? { col: g.col, op: 'isnull' } : { col: g.col, op: 'in', values: [String(row[i])] });
        });
        return showRows(extraCls);
      }
    });
  }

  function render(el: any) {
    EL = el;
    if (!el.getAttribute('data-ex-wired')) { el.setAttribute('data-ex-wired', '1'); wire(el); }
    if (S.sources === null) {
      var l0 = fromLink();                    // read before anything rewrites the address
      loadSources().then(function () {
        var l = l0;
        if (!l || !S.sources.some(function (s: any) { return s.id === l.c; })) return;
        // Open a shared link: walk source → schema → table, then restore the question.
        S.src = l.c;
        post('_explore/schemas', { conn: l.c }).then(function (j: any) {
          S.schemas = j.schemas; S.schema = l.s;
          return post('_explore/tables', { conn: l.c, schema: l.s });
        }).then(function (j: any) {
          S.tables = j.tables; S.table = l.t;
          return post('_explore/columns', { conn: l.c, schema: l.s, table: l.t });
        }).then(function (j: any) {
          S.cols = j.columns; S.groupBy = l.g || []; S.measures = l.m && l.m.length ? l.m : S.measures; S.filters = l.f || [];
          run(false);
        }).catch(fail);
      }).catch(fail);
    }
    draw();
  }
  window.DIXI_EXPLORE = { render: render };
})();
