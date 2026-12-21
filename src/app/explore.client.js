// explore.client.js — the Explore page (server side: explore.js, design: the Explore design notes).
// Loaded by the cockpit page as `_explore.client.js`; the cockpit calls DIXI_EXPLORE.render(element) when the
// Explore view opens. Pick a connection → schema → table, then filter / group / sum / count and look at the rows.
// UI text is English; other languages come from the i18n layer.
(function () {
  'use strict';
  var S = { src: '', schema: '', table: '', sources: null, schemas: [], tables: [], cols: [], groupBy: [], measures: [{ fn: 'count', col: '' }],
    filters: [], result: null, rows: null, profile: null, view: 'table', busy: '', err: '',
    sort: '', top: '', show: 'value', prev: false, recon: null };
  var EL = null;
  var FN = [['count', 'Count rows'], ['sum', 'Sum'], ['avg', 'Average'], ['min', 'Min'], ['max', 'Max'], ['distinct', 'Count distinct']];
  var OPS = [['in', 'is one of'], ['notin', 'is not'], ['contains', 'contains'], ['gte', '≥'], ['lte', '≤'], ['isnull', 'is empty'], ['notnull', 'is not empty']];

  function esc(v) { return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function getJson(r) { return r.json().then(function (j) { if (!r.ok) throw new Error(j.error || ('HTTP ' + r.status)); return j; }); }
  function post(p, b) { return fetch(p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) }).then(getJson); }
  function so(v) {
    if (v === null || v === undefined || v === '') return '<span class="note">—</span>';
    var n = Number(v);
    if (typeof v !== 'boolean' && v !== '' && isFinite(n) && /^-?[\d.eE+]+$/.test(String(v))) return n.toLocaleString('en-US', { maximumFractionDigits: 2 });
    return esc(v);
  }
  function col(n) { return S.cols.filter(function (c) { return c.name === n; })[0] || null; }
  function css() {
    if (document.getElementById('exCss')) return;
    var s = document.createElement('style'); s.id = 'exCss';
    s.textContent = '.ex-row{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin:0 0 10px}.ex-row .sel,.ex-row .btn{max-width:none}'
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
  function napNguon() {
    return fetch('_explore/sources', { cache: 'no-store' }).then(getJson).then(function (j) { S.sources = j.sources; ve(); });
  }
  function chonNguon(id) {
    S.src = id; S.schema = ''; S.table = ''; S.schemas = []; S.tables = []; S.cols = []; S.result = null; S.rows = null; S.profile = null; S.err = '';
    if (!id) return ve();
    S.busy = 'Loading schemas…'; ve();
    post('_explore/schemas', { conn: id }).then(function (j) {
      S.schemas = j.schemas; S.busy = '';
      if (j.schemas.length === 1) return chonSchema(j.schemas[0]);
      ve();
    }).catch(loi);
  }
  function chonSchema(sc) {
    S.schema = sc; S.table = ''; S.tables = []; S.cols = []; S.result = null; S.rows = null; S.profile = null;
    if (!sc) return ve();
    S.busy = 'Loading tables…'; ve();
    post('_explore/tables', { conn: S.src, schema: sc }).then(function (j) { S.tables = j.tables; S.busy = ''; ve(); }).catch(loi);
  }
  function chonBang(t) {
    if (!S.tables.some(function (x) { return x.name === t; })) return;
    S.table = t; S.cols = []; S.groupBy = []; S.measures = [{ fn: 'count', col: '' }]; S.filters = []; S.result = null; S.rows = null; S.profile = null;
    S.busy = 'Loading columns…'; ve();
    post('_explore/columns', { conn: S.src, schema: S.schema, table: t }).then(function (j) { S.cols = j.columns; S.busy = ''; ve(); }).catch(loi);
  }
  function loi(e) { S.busy = ''; S.err = e.message; ve(); }
  function spec(extra) {
    var b = { conn: S.src, schema: S.schema, table: S.table, filters: S.filters.filter(function (f) { return f.col; }).map(function (f) {
      var o = { col: f.col, op: f.op };
      if (f.op === 'in' || f.op === 'notin') o.values = String(f.value || '').split(',').map(function (x) { return x.trim(); }).filter(Boolean);
      else if (f.op !== 'isnull' && f.op !== 'notnull') o.value = f.value;
      return o;
    }), groupBy: S.groupBy, measures: S.measures, sort: S.sort, top: S.top ? Number(S.top) : undefined };
    for (var k in extra) b[k] = extra[k];
    return b;
  }
  function chay(fresh) {
    S.busy = 'Running…'; S.err = ''; S.rows = null; if (S.recon) S.recon.out = null; ve();
    var b = spec({ mode: 'agg', fresh: !!fresh });
    post('_explore/query', b).then(function (j) { S.result = { spec: b, data: j }; S.busy = ''; ve(); luuLink(); }).catch(loi);
  }
  function xemDong(them) {
    S.busy = 'Loading rows…'; S.err = ''; ve();
    var b = spec({ mode: 'rows' });
    b.filters = b.filters.concat(them || []);
    post('_explore/query', b).then(function (j) { S.rows = { spec: b, data: j }; S.busy = ''; ve();
      var r = document.getElementById('exRowsBox'); if (r) r.scrollIntoView({ behavior: 'smooth', block: 'start' }); }).catch(loi);
  }
  function hoSo(c) {
    if (S.profile && S.profile.col === c) { S.profile = null; return ve(); }
    S.profile = { col: c, busy: true }; ve();
    post('_explore/query', spec({ mode: 'profile', col: c })).then(function (j) { S.profile = { col: c, data: j }; ve(); })
      .catch(function (e) { S.profile = { col: c, err: e.message }; ve(); });
  }
  // The current question in the address (#explore=…), so it can be bookmarked or sent. The receiver still sees only
  // what their own access allows: the link holds the question, never the data.
  function luuLink() {
    try {
      var s = btoa(unescape(encodeURIComponent(JSON.stringify({ c: S.src, s: S.schema, t: S.table, g: S.groupBy, m: S.measures, f: S.filters }))));
      history.replaceState(null, '', location.pathname + location.search + '#explore=' + s);
    } catch (e) { /* the link is a convenience */ }
  }
  function tuLink() {
    var m = /#explore=([^&]+)/.exec(location.hash);
    if (!m) return null;
    try { return JSON.parse(decodeURIComponent(escape(atob(m[1])))); } catch (e) { return null; }
  }

  // ── drawing ─────────────────────────────────────────────────────────────────
  function tenDo(m) { var f = FN.filter(function (x) { return x[0] === m.fn; })[0]; return m.fn === 'count' && !m.col ? 'Rows' : (f ? f[1] : m.fn) + ' of ' + m.col; }
  function tenNhom(g) { return g.col + (g.bucket ? ' (' + g.bucket + ')' : ''); }
  /** Sources grouped: connections first, then «Report data» (the datasets inside reports you can edit). */
  function nhomNguon(ds, val) {
    var o = function (s) { return '<option value="' + esc(s.id) + '"' + (s.id === val ? ' selected' : '') + '>' + esc((s.code ? s.code + ' · ' : '') + s.name + (s.type === 'report' ? '' : ' · ' + s.typeName)) + '</option>'; };
    var kn = ds.filter(function (s) { return s.type !== 'report'; }), bc = ds.filter(function (s) { return s.type === 'report'; });
    return (kn.length ? '<optgroup label="Connections">' + kn.map(o).join('') + '</optgroup>' : '') + (bc.length ? '<optgroup label="Report data">' + bc.map(o).join('') + '</optgroup>' : '');
  }
  function oChon(id, opts, val, attr) {
    return '<select class="sel" ' + (attr || '') + ' id="' + id + '">' + opts.map(function (o) {
      return '<option value="' + esc(o[0]) + '"' + (o[0] === val ? ' selected' : '') + '>' + esc(o[1]) + '</option>'; }).join('') + '</select>';
  }
  function ve() {
    if (!EL) return;
    css();
    if (S.sources === null) { EL.innerHTML = '<div class="empty">Loading…</div>'; return; }
    if (!S.sources.length) {
      EL.innerHTML = '<div class="card"><h3>No data sources available</h3><p class="note" style="margin:0">Explore supports SQL connections: Databricks, BigQuery, Postgres, MySQL, SQL Server and Snowflake. '
        + 'Request access from a connection owner, or add a connection on the Connections page.</p></div>';
      return;
    }
    var h = '<div class="card"><div class="ex-row">'
      + '<select class="sel" id="exSrc" aria-label="Data source"><option value="">Select a data source…</option>'
      + nhomNguon(S.sources, S.src) + '</select>'
      + (S.schemas.length > 1 ? oChon('exSch', [['', 'Schema…']].concat(S.schemas.map(function (x) { return [x, x]; })), S.schema, 'aria-label="Schema"') : '')
      + (S.tables.length ? '<input class="btn" id="exTbl" list="exTblL" style="min-width:240px;text-align:left" placeholder="Search tables" value="' + esc(S.table) + '" autocomplete="off">'
        + '<datalist id="exTblL">' + S.tables.map(function (t) { return '<option value="' + esc(t.name) + '">' + (t.type === 'view' ? 'view' : '') + '</option>'; }).join('') + '</datalist>'
        + '<span class="note">' + S.tables.length + ' table' + (S.tables.length === 1 ? '' : 's') + '</span>' : (S.schema && !S.busy ? '<span class="note">No accessible tables in this schema.</span>' : ''))
      + '</div><p class="note" style="margin:0">Schemas and tables are limited to those the connection account can read.</p></div>';
    if (S.err) h += '<div class="callout" style="background:var(--err-soft);color:var(--err)">' + esc(S.err) + '</div>';
    if (S.busy) h += '<p class="note"><span class="spin"></span> ' + esc(S.busy) + '</p>';
    if (S.cols.length) h += veBang();
    if (S.result) h += veKetQua();
    if (S.rows) h += veDong();
    EL.innerHTML = h;
  }
  function veBang() {
    var dsCot = S.cols.map(function (c) { return [c.name, c.name]; });
    var so_ = S.cols.filter(function (c) { return c.type === 'number'; }).map(function (c) { return [c.name, c.name]; });
    var h = '<div class="card"><h3 style="margin-bottom:6px">' + esc(S.table) + ' <span class="note">· ' + S.cols.length + ' columns. Click a column to view its profile.</span></h3>'
      + '<div class="ex-cols">' + S.cols.map(function (c) {
        return '<span class="ex-col' + (S.profile && S.profile.col === c.name ? ' on' : '') + '" data-exprof="' + esc(c.name) + '" title="' + esc(c.source || c.type) + '">' + esc(c.name) + '<i>' + esc(c.type) + '</i></span>'; }).join('') + '</div>';
    if (S.profile) h += veHoSo();
    h += '</div><div class="card"><div class="ex-b">'
      // Group by
      + '<b>Group by</b><div class="ex-chips">' + S.groupBy.map(function (g, i) {
        return '<span class="ex-chip">' + esc(tenNhom(g)) + '<button type="button" data-exgdel="' + i + '" aria-label="Remove">×</button></span>'; }).join('')
      + (S.groupBy.length < 3 ? oChon('exGCol', [['', '+ column']].concat(dsCot), '', 'aria-label="Group by column"') : '') + '</div>'
      // Measures
      + '<b>Measures</b><div class="ex-chips">' + S.measures.map(function (m, i) {
        return '<span class="ex-chip">' + esc(tenDo(m)) + (S.measures.length > 1 ? '<button type="button" data-exmdel="' + i + '" aria-label="Remove">×</button>' : '') + '</span>'; }).join('')
      + (S.measures.length < 8 ? oChon('exMFn', [['', '+ measure']].concat(FN.map(function (f) { return [f[0], f[1]]; })), '', 'aria-label="Measure"')
        + '<span id="exMColW"></span>' : '') + '</div>'
      // Filters
      + '<b>Filters</b><div>' + S.filters.map(function (f, i) {
        var c = col(f.col) || { type: 'string' };
        var can = f.op !== 'isnull' && f.op !== 'notnull';
        return '<div class="ex-f">' + oChon('', [['', 'Column…']].concat(dsCot), f.col, 'data-exfcol="' + i + '"')
          + oChon('', OPS, f.op, 'data-exfop="' + i + '"')
          + (can ? '<input class="btn" data-exfval="' + i + '" value="' + esc(f.value || '') + '" placeholder="' + (f.op === 'in' || f.op === 'notin' ? 'values, separated by commas' : c.type === 'date' ? 'YYYY-MM-DD' : 'value') + '">' : '')
          + '<button type="button" class="x-sm" data-exfdel="' + i + '" aria-label="Remove filter">×</button></div>';
      }).join('') + '<button type="button" class="btn sm" id="exFAdd">+ Add filter</button></div>'
      + '<b>Order</b><div class="ex-chips">' + oChon('exSort', [['', 'By group'], ['desc', 'Largest first'], ['asc', 'Smallest first']], S.sort, 'aria-label="Order"')
      + '<span class="note">Top</span><input class="btn" id="exTop" type="number" min="1" max="2000" style="width:90px;text-align:left" placeholder="all" value="' + esc(S.top) + '"></div>'
      + '</div><div class="actions" style="margin-top:12px"><button class="btn primary" id="exRun" type="button">Run</button>'
      + '<button class="btn" id="exRows" type="button">View rows</button>'
      + (so_.length ? '' : '<span class="note">No numeric columns in this table. Sum and average are not available.</span>') + '</div></div>';
    return h;
  }
  function veHoSo() {
    var p = S.profile;
    if (p.busy) return '<p class="note"><span class="spin"></span> Profiling ' + esc(p.col) + '…</p>';
    if (p.err) return '<p class="note" style="color:var(--err)">' + esc(p.err) + '</p>';
    var a = p.data.profile || [], n = Number(a[0]) || 0, filled = Number(a[1]) || 0;
    return '<div class="ex-prof"><div>Rows<b>' + so(n) + '</b></div><div>Empty<b>' + so(n - filled) + '</b><span class="note">' + (n ? Math.round((n - filled) / n * 1000) / 10 : 0) + '%</span></div>'
      + '<div>Distinct values<b>' + so(a[2]) + '</b></div><div>Min<b>' + so(a[3]) + '</b></div><div>Max<b>' + so(a[4]) + '</b></div></div>'
      + '<table class="t"><thead><tr><th>Top values of ' + esc(p.col) + '</th><th class="n">Rows</th></tr></thead><tbody>'
      + (p.data.top || []).map(function (r) { return '<tr><td>' + so(r[0]) + '</td><td class="n">' + so(r[1]) + '</td></tr>'; }).join('') + '</tbody></table>';
  }
  /** Result: table (subtotals, % of total, change vs previous), pivot (two groups), or chart (bars / lines). */
  function veKetQua() {
    var r = S.result, d = r.data, g = r.spec.groupBy || [], m = r.spec.measures;
    var cong = m.map(function (x) { return x.fn === 'sum' || x.fn === 'count'; });
    var laNgay = g.length && (g[0].bucket || (col(g[0].col) || {}).type === 'date');
    var vw = S.view === 'pivot' && g.length !== 2 ? 'table' : S.view;
    var seg = function (k, ten) { return '<button type="button" data-exview="' + k + '" aria-pressed="' + (vw === k) + '">' + ten + '</button>'; };
    var dau = '<div class="actions" style="margin:0 0 8px;gap:8px"><b>' + d.rows.length + (d.truncated ? '+' : '') + ' row' + (d.rows.length === 1 ? '' : 's') + '</b>'
      + '<span class="note">' + (d.cached ? 'from cache · ' : '') + (d.ms ? d.ms + ' ms' : '') + '</span><span class="spacer" style="flex:1"></span>'
      + (g.length ? '<span class="ex-seg">' + seg('table', 'Table') + (g.length === 2 ? seg('pivot', 'Pivot') : '') + seg('chart', 'Chart') + '</span>' : '')
      + (vw !== 'chart' && cong.some(Boolean) && d.total ? oChon('exShow', [['value', 'Values'], ['pct', '% of total']], S.show, 'aria-label="Show as"') : '')
      + (vw === 'table' && g.length === 1 && laNgay && !r.spec.sort ? '<label class="check note"><input type="checkbox" id="exPrev"' + (S.prev ? ' checked' : '') + '> vs previous</label>' : '')
      + '<button class="btn sm" type="button" id="exCsv">CSV</button><button class="btn sm" type="button" id="exFresh" title="Query the source directly, bypassing the 10-minute cache">Refresh</button>'
      + '<button class="btn sm" type="button" id="exRecon" title="Compare these values with another table, such as report data with its source">Compare…</button></div>'
      + (d.truncated ? '<p class="note">Showing the first ' + d.rows.length + ' groups. Add a filter, use Top, or group by fewer columns.</p>' : '');
    var pct = function (v, i) { var t = d.total && Number(d.total[i]); return t ? (Number(v) / t * 100).toFixed(1) + '%' : '—'; };
    var o = function (v, i) { return S.show === 'pct' && cong[i] && d.total ? pct(v, i) : so(v); };
    var than;
    if (vw === 'chart' && g.length) than = laNgay ? veDuong(d, g, m) : veBieuDo(d, g, m);
    else if (vw === 'pivot') than = vePivot(d, g, m, o);
    else {
      var rows = [], truoc = null, sub = null;
      var dongSub = function () {
        if (sub && g.length > 1) rows.push('<tr class="sub"><td colspan="' + g.length + '">' + so(truoc) + ' · subtotal</td>' + sub.map(function (v, i) { return '<td class="n">' + (cong[i] ? o(v, i) : '') + '</td>'; }).join('') + (S.prev ? '<td></td><td></td>' : '') + '</tr>');
      };
      var prevOn = S.prev && g.length === 1 && laNgay && !r.spec.sort;
      d.rows.forEach(function (row, idx) {
        if (g.length > 1 && truoc !== null && row[0] !== truoc) { dongSub(); sub = null; }
        if (g.length > 1) { if (!sub) sub = m.map(function () { return 0; }); m.forEach(function (x, i) { if (cong[i]) sub[i] += Number(row[g.length + i]) || 0; }); truoc = row[0]; }
        var them = '';
        if (prevOn) {
          var mp = 1 + chiSo(m);
          var a = Number(row[mp]), b = idx ? Number(d.rows[idx - 1][mp]) : NaN;
          var dt = idx ? a - b : NaN, dp = idx && b ? dt / Math.abs(b) * 100 : NaN;
          them = '<td class="n ' + (dt > 0 ? 'up' : dt < 0 ? 'down' : '') + '">' + (isFinite(dt) ? (dt > 0 ? '+' : '') + so(dt) : '—') + '</td>'
            + '<td class="n ' + (dp > 0 ? 'up' : dp < 0 ? 'down' : '') + '">' + (isFinite(dp) ? (dp > 0 ? '+' : '') + dp.toFixed(1) + '%' : '—') + '</td>';
        }
        rows.push('<tr class="dr" data-exdrill="' + idx + '" title="View these rows">' + row.map(function (v, i) { return '<td' + (i >= g.length ? ' class="n"' : '') + '>' + (i >= g.length ? o(v, i - g.length) : so(v)) + '</td>'; }).join('') + them + '</tr>');
      });
      dongSub();
      than = '<div style="overflow-x:auto"><table class="t"><thead><tr>' + g.map(function (x) { return '<th>' + esc(tenNhom(x)) + '</th>'; }).join('')
        + m.map(function (x) { return '<th class="n">' + esc(tenDo(x)) + '</th>'; }).join('') + (prevOn ? '<th class="n">Change in ' + esc(tenDo(m[chiSo(m)])) + '</th><th class="n">%</th>' : '') + '</tr></thead><tbody>' + rows.join('')
        + (d.total && g.length ? '<tr class="tot"><td colspan="' + g.length + '">Total</td>' + d.total.map(function (v, i) { return '<td class="n">' + (S.show === 'pct' && cong[i] ? '100%' : so(v)) + '</td>'; }).join('') + (prevOn ? '<td></td><td></td>' : '') + '</tr>' : '')
        + '</tbody></table></div>';
    }
    return '<div class="card ex-res">' + dau + than + (S.recon ? veRecon() : '')
      + '<details class="tech" style="margin-top:8px"><summary>SQL sent to the source</summary><pre class="code">' + esc(d.sql) + '</pre></details></div>';
  }
  /** The measure a chart or pivot shows: the first one that is not a plain row count (else the count). */
  function chiSo(m) { for (var i = 0; i < m.length; i++) if (!(m[i].fn === 'count' && !m[i].col)) return i; return 0; }
  /** Two groups → rows × columns, first measure in the cells, totals on both sides (additive measures). */
  function vePivot(d, g, m, o) {
    var hang = [], cot = [], cell = {}, mi = chiSo(m);
    d.rows.forEach(function (r) {
      var a = String(r[0]), b = String(r[1]);
      if (hang.indexOf(a) < 0) hang.push(a);
      if (cot.indexOf(b) < 0) cot.push(b);
      cell[a + '\u0000' + b] = r[2 + mi];
    });
    cot.sort(); var nhieu = cot.length > 40; if (nhieu) cot = cot.slice(0, 40);
    var cong = m[mi].fn === 'sum' || m[mi].fn === 'count';
    var tongC = cot.map(function () { return 0; }), tongAll = 0;
    var body = hang.map(function (a) {
      var tongH = 0;
      var tds = cot.map(function (b, j) { var v = cell[a + '\u0000' + b]; if (v != null) { tongH += Number(v) || 0; tongC[j] += Number(v) || 0; } return '<td class="n">' + (v == null ? '<span class="note">—</span>' : o(v, mi)) + '</td>'; }).join('');
      tongAll += tongH;
      return '<tr><td>' + so(a === 'null' ? null : a) + '</td>' + tds + (cong ? '<td class="n"><b>' + o(tongH, mi) + '</b></td>' : '') + '</tr>';
    }).join('');
    return '<p class="note" style="margin-top:0">' + esc(tenDo(m[mi])) + ': ' + esc(tenNhom(g[0])) + ' in rows, ' + esc(tenNhom(g[1])) + ' in columns' + (nhieu ? ' (first 40 columns)' : '') + '</p>'
      + '<div style="overflow-x:auto"><table class="t"><thead><tr><th></th>' + cot.map(function (b) { return '<th class="n">' + so(b === 'null' ? null : b) + '</th>'; }).join('') + (cong ? '<th class="n">Total</th>' : '') + '</tr></thead><tbody>' + body
      + (cong ? '<tr class="tot"><td>Total</td>' + tongC.map(function (v) { return '<td class="n">' + o(v, mi) + '</td>'; }).join('') + '<td class="n">' + o(tongAll, mi) + '</td></tr>' : '') + '</tbody></table></div>';
  }
  function veBieuDo(d, g, m) {
    var ds = d.rows.slice(0, 40), mi = chiSo(m);
    var max = Math.max.apply(null, ds.map(function (r) { return Math.abs(Number(r[g.length + mi]) || 0); }).concat([1]));
    return '<p class="note" style="margin-top:0">' + esc(tenDo(m[mi])) + ' by ' + esc(g.map(tenNhom).join(' · ')) + (d.rows.length > 40 ? ' (first 40)' : '') + '</p><div class="ex-bar">'
      + ds.map(function (r) {
        var v = Number(r[g.length + mi]) || 0;
        return '<span>' + esc(r.slice(0, g.length).join(' · ')) + '</span><span style="display:flex;gap:8px;align-items:center"><span class="b" style="width:' + Math.max(0.5, Math.abs(v) / max * 100) + '%"></span>' + so(v) + '</span>';
      }).join('') + '</div>';
  }
  /** Dates → a line per series (the second group, up to 8), first measure. */
  function veDuong(d, g, m) {
    var MAU = ['#344fa2', '#1f8a5b', '#b26b00', '#c0392b', '#7d3c98', '#1a8fa6', '#6b7a2a', '#a6456b'];
    var x = [], seri = {}, ten = [], mi = chiSo(m);
    d.rows.forEach(function (r) {
      var k = String(r[0]), s = g.length > 1 ? String(r[1]) : tenDo(m[mi]);
      if (x.indexOf(k) < 0) x.push(k);
      if (!seri[s]) { if (ten.length >= 8) return; seri[s] = {}; ten.push(s); }
      seri[s][k] = Number(r[g.length + mi]) || 0;
    });
    x.sort();
    var vals = []; ten.forEach(function (s) { x.forEach(function (k) { if (seri[s][k] != null) vals.push(seri[s][k]); }); });
    var lo = Math.min.apply(null, vals.concat([0])), hi = Math.max.apply(null, vals.concat([1]));
    var W = 900, H = 240, L = 60, B = 24, R = 10, T = 10;
    var px = function (i) { return L + (x.length > 1 ? i / (x.length - 1) : 0.5) * (W - L - R); };
    var py = function (v) { return T + (1 - (v - lo) / ((hi - lo) || 1)) * (H - T - B); };
    var luoi = [0, 0.25, 0.5, 0.75, 1].map(function (f) { var v = lo + (hi - lo) * f, y = py(v); return '<line x1="' + L + '" x2="' + (W - R) + '" y1="' + y + '" y2="' + y + '" stroke="var(--line)"/><text x="' + (L - 6) + '" y="' + (y + 4) + '" text-anchor="end">' + Number(v.toPrecision(3)).toLocaleString('en-US') + '</text>'; }).join('');
    var nhan = x.map(function (k, i) { return i % Math.ceil(x.length / 8) ? '' : '<text x="' + px(i) + '" y="' + (H - 6) + '" text-anchor="middle">' + esc(k.slice(0, 10)) + '</text>'; }).join('');
    var duong = ten.map(function (s, j) {
      var pts = x.map(function (k, i) { return seri[s][k] == null ? null : px(i) + ',' + py(seri[s][k]); }).filter(Boolean);
      return '<polyline fill="none" stroke="' + MAU[j] + '" stroke-width="2" points="' + pts.join(' ') + '"/>';
    }).join('');
    return '<p class="note" style="margin-top:0">' + esc(tenDo(m[mi])) + (g.length > 1 ? ' by ' + esc(tenNhom(g[1])) : '') + '</p><svg class="ex-line" viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="none">' + luoi + nhan + duong + '</svg>'
      + '<div class="ex-leg">' + ten.map(function (s, j) { return '<span><i style="background:' + MAU[j] + '"></i>' + esc(s) + '</span>'; }).join('') + '</div>';
  }

  // ── Reconcile: the same number from two places, group by group ──────────────────────────────
  function veRecon() {
    var c = S.recon, g = S.result.spec.groupBy[0], m = S.result.spec.measures[chiSo(S.result.spec.measures)];
    if (!g) return '<div class="card" style="margin-top:10px;background:var(--surface-2)"><p class="note" style="margin:0">Comparison requires grouping by at least one column.</p></div>';
    var h = '<div class="card" style="margin-top:10px;background:var(--surface-2)"><h3 style="margin-bottom:6px">Compare with another table</h3>'
      + '<p class="note" style="margin-top:0">Compares ' + esc(tenDo(m)) + ' by ' + esc(tenNhom(g)) + ' with the same figure in another table, such as report data with its source. Filters are not applied to the other table.</p>'
      + '<div class="ex-row"><select class="sel" id="rcSrc"><option value="">Select a source…</option>' + nhomNguon(S.sources, c.src) + '</select>'
      + (c.schemas.length > 1 ? oChon('rcSch', [['', 'Schema…']].concat(c.schemas.map(function (x) { return [x, x]; })), c.schema) : '')
      + (c.tables.length ? oChon('rcTbl', [['', 'Table…']].concat(c.tables.map(function (t) { return [t.name, t.name]; })), c.table) : '') + '</div>';
    if (c.cols.length) {
      var dsCot = c.cols.map(function (x) { return [x.name, x.name]; });
      h += '<div class="ex-row"><span class="note">Group by</span>' + oChon('rcG', dsCot, c.gcol) + (m.col ? '<span class="note">' + esc(m.fn === 'count' ? 'count' : m.fn) + ' of</span>' + oChon('rcM', dsCot, c.mcol) : '<span class="note">count rows</span>')
        + '<button class="btn primary sm" id="rcRun" type="button">Compare</button></div>';
    }
    if (c.busy) h += '<p class="note"><span class="spin"></span> Comparing…</p>';
    if (c.err) h += '<p class="note" style="color:var(--err)">' + esc(c.err) + '</p>';
    if (c.out) {
      var o = c.out, lech = o.filter(function (x) { return x.lech; }).length;
      h += '<p><b>' + (lech ? lech + ' of ' + o.length + ' groups differ' : 'All ' + o.length + ' groups match') + '</b> <span class="note">(difference above 0.5%, or group missing on one side)</span></p>'
        + '<div style="overflow-x:auto;max-height:420px"><table class="t"><thead><tr><th>' + esc(tenNhom(g)) + '</th><th class="n">This table</th><th class="n">Other table</th><th class="n">Difference</th><th class="n">%</th></tr></thead><tbody>'
        + o.map(function (x) {
          return '<tr' + (x.lech ? ' class="diff"' : '') + '><td>' + so(x.k) + '</td><td class="n">' + so(x.a) + '</td><td class="n">' + so(x.b) + '</td><td class="n">' + (x.d == null ? '—' : so(x.d)) + '</td><td class="n">' + (x.p == null ? '—' : x.p.toFixed(2) + '%') + '</td></tr>';
        }).join('') + '</tbody></table></div>';
    }
    return h + '</div>';
  }
  function reconChon(k, v) {
    var c = S.recon;
    if (k === 'src') { c.src = v; c.schema = ''; c.table = ''; c.schemas = []; c.tables = []; c.cols = []; c.out = null; if (!v) return ve();
      return post('_explore/schemas', { conn: v }).then(function (j) { c.schemas = j.schemas; if (j.schemas.length === 1) return reconChon('sch', j.schemas[0]); ve(); }).catch(function (e) { c.err = e.message; ve(); }); }
    if (k === 'sch') { c.schema = v; c.tables = []; c.cols = []; c.out = null;
      return post('_explore/tables', { conn: c.src, schema: v }).then(function (j) { c.tables = j.tables; ve(); }).catch(function (e) { c.err = e.message; ve(); }); }
    if (k === 'tbl') { c.table = v; c.cols = []; c.out = null;
      return post('_explore/columns', { conn: c.src, schema: c.schema, table: v }).then(function (j) {
        c.cols = j.columns;
        var g = S.result.spec.groupBy[0], m = S.result.spec.measures[chiSo(S.result.spec.measures)];
        var tim = function (n) { return (j.columns.filter(function (x) { return x.name.toLowerCase() === String(n || '').toLowerCase(); })[0] || j.columns[0] || {}).name; };
        c.gcol = tim(g && g.col); c.mcol = tim(m && m.col); ve();
      }).catch(function (e) { c.err = e.message; ve(); }); }
  }
  function reconChay() {
    var c = S.recon, g = S.result.spec.groupBy[0], m = S.result.spec.measures[chiSo(S.result.spec.measures)];
    c.busy = true; c.err = ''; c.out = null; ve();
    var a = post('_explore/query', Object.assign({}, S.result.spec, { groupBy: [g], measures: [m], sort: '', top: undefined, mode: 'agg' }));
    var b = post('_explore/query', { conn: c.src, schema: c.schema, table: c.table, mode: 'agg', groupBy: [{ col: c.gcol, bucket: g.bucket || '' }],
      measures: [m.col ? { fn: m.fn, col: c.mcol } : { fn: 'count' }], filters: [] });
    Promise.all([a, b]).then(function (k) {
      var key = function (v) { return v === null || v === undefined ? '(empty)' : String(v).slice(0, 10).match(/^\d{4}-\d{2}-\d{2}$/) ? String(v).slice(0, 10) : String(v); };
      var A = {}, B = {}, tat = [];
      k[0].rows.forEach(function (r) { A[key(r[0])] = Number(r[1]); if (tat.indexOf(key(r[0])) < 0) tat.push(key(r[0])); });
      k[1].rows.forEach(function (r) { B[key(r[0])] = Number(r[1]); if (tat.indexOf(key(r[0])) < 0) tat.push(key(r[0])); });
      tat.sort();
      c.out = tat.map(function (x) {
        var va = A[x], vb = B[x], co = va != null && vb != null, d = co ? va - vb : null, p = co && vb ? d / Math.abs(vb) * 100 : (co && !va && !vb ? 0 : null);
        return { k: x, a: va == null ? null : va, b: vb == null ? null : vb, d: d, p: p, lech: !co || (p == null ? d !== 0 : Math.abs(p) > 0.5) };
      });
      c.busy = false; ve();
    }).catch(function (e) { c.busy = false; c.err = e.message; ve(); });
  }
  function veDong() {
    var d = S.rows.data;
    var cot = S.cols.map(function (c) { return c.name; });
    return '<div class="card ex-res" id="exRowsBox"><div class="actions" style="margin:0 0 8px"><b>' + d.rows.length + (d.truncated ? '+' : '') + ' rows</b>'
      + (d.truncated ? '<span class="note">first 1,000 shown</span>' : '') + '<span class="spacer" style="flex:1"></span><button class="btn sm" type="button" id="exRowsCsv">CSV</button>'
      + '<button class="btn sm" type="button" id="exRowsClose">Close</button></div><div style="overflow:auto;max-height:520px"><table class="t"><thead><tr>'
      + cot.map(function (c) { return '<th>' + esc(c) + '</th>'; }).join('') + '</tr></thead><tbody>'
      + d.rows.map(function (r) { return '<tr>' + r.map(function (v) { return '<td>' + so(v) + '</td>'; }).join('') + '</tr>'; }).join('') + '</tbody></table></div></div>';
  }
  function csv(head, rows, ten) {
    var q = function (v) { v = v == null ? '' : String(v); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
    var txt = '﻿' + [head].concat(rows).map(function (r) { return r.map(q).join(','); }).join('\n');
    var a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([txt], { type: 'text/csv;charset=utf-8' }));
    a.download = ten + '.csv'; document.body.appendChild(a); a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }

  // ── events ──────────────────────────────────────────────────────────────────
  function wire(el) {
    el.addEventListener('change', function (e) {
      var t = e.target;
      if (t.id === 'exSrc') return chonNguon(t.value);
      if (t.id === 'exSch') return chonSchema(t.value);
      if (t.id === 'exTbl') return chonBang(t.value);
      if (t.id === 'exGCol' && t.value) {
        var c = col(t.value);
        S.groupBy.push({ col: t.value, bucket: c && c.type === 'date' ? 'month' : '' }); return ve();
      }
      if (t.id === 'exMFn' && t.value) {
        if (t.value === 'count') { S.measures.push({ fn: 'count', col: '' }); return ve(); }
        var dsC = S.cols.filter(function (c) { return t.value === 'distinct' || t.value === 'min' || t.value === 'max' || c.type === 'number'; });
        var w = document.getElementById('exMColW');
        w.innerHTML = oChon('exMCol', [['', 'of column…']].concat(dsC.map(function (c) { return [c.name, c.name]; })), '', 'data-fn="' + t.value + '" aria-label="Measure column"');
        return;
      }
      if (t.id === 'exMCol' && t.value) { S.measures.push({ fn: t.getAttribute('data-fn'), col: t.value }); return ve(); }
      if (t.hasAttribute('data-exfcol')) { S.filters[+t.getAttribute('data-exfcol')].col = t.value; return ve(); }
      if (t.id === 'exSort') { S.sort = t.value; return; }
      if (t.id === 'exShow') { S.show = t.value; return ve(); }
      if (t.id === 'exPrev') { S.prev = t.checked; return ve(); }
      if (t.id === 'rcSrc') return reconChon('src', t.value);
      if (t.id === 'rcSch') return reconChon('sch', t.value);
      if (t.id === 'rcTbl') return reconChon('tbl', t.value);
      if (t.id === 'rcG') { S.recon.gcol = t.value; return; }
      if (t.id === 'rcM') { S.recon.mcol = t.value; return; }
      if (t.hasAttribute('data-exfop')) { S.filters[+t.getAttribute('data-exfop')].op = t.value; return ve(); }
    });
    el.addEventListener('input', function (e) {
      var t = e.target;
      if (t.hasAttribute('data-exfval')) S.filters[+t.getAttribute('data-exfval')].value = t.value;
      if (t.id === 'exTop') S.top = t.value;
    });
    el.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' && e.target.id === 'exTbl') { e.preventDefault(); chonBang(e.target.value); }
      if (e.key === 'Enter' && e.target.hasAttribute('data-exfval')) { e.preventDefault(); chay(); }
    });
    el.addEventListener('click', function (e) {
      var t = e.target, x;
      if ((x = t.closest('[data-exprof]'))) return hoSo(x.getAttribute('data-exprof'));
      if ((x = t.closest('[data-exgdel]'))) { S.groupBy.splice(+x.getAttribute('data-exgdel'), 1); return ve(); }
      if ((x = t.closest('[data-exmdel]'))) { S.measures.splice(+x.getAttribute('data-exmdel'), 1); return ve(); }
      if ((x = t.closest('[data-exfdel]'))) { S.filters.splice(+x.getAttribute('data-exfdel'), 1); return ve(); }
      if (t.id === 'exFAdd') { S.filters.push({ col: '', op: 'in', value: '' }); return ve(); }
      if (t.id === 'exRun') return chay(false);
      if (t.id === 'exFresh') return chay(true);
      if (t.id === 'exRows') return xemDong([]);
      if (t.id === 'exRowsClose') { S.rows = null; return ve(); }
      if ((x = t.closest('[data-exview]'))) { S.view = x.getAttribute('data-exview'); return ve(); }
      if (t.id === 'exRecon') { S.recon = S.recon ? null : { src: '', schema: '', table: '', schemas: [], tables: [], cols: [], gcol: '', mcol: '', out: null }; return ve(); }
      if (t.id === 'rcRun') return reconChay();
      if (t.id === 'exCsv' && S.result) {
        var r = S.result;
        return csv(r.spec.groupBy.map(tenNhom).concat(r.spec.measures.map(tenDo)), r.data.rows, S.table + '-summary');
      }
      if (t.id === 'exRowsCsv' && S.rows) return csv(S.cols.map(function (c) { return c.name; }), S.rows.data.rows, S.table + '-rows');
      // Click a group → the rows behind it (a date grouped by month/year cannot be matched exactly: that column is skipped).
      if ((x = t.closest('[data-exdrill]')) && S.result) {
        var row = S.result.data.rows[+x.getAttribute('data-exdrill')];
        var them = [];
        S.result.spec.groupBy.forEach(function (g, i) {
          if (g.bucket) return;
          them.push(row[i] === null ? { col: g.col, op: 'isnull' } : { col: g.col, op: 'in', values: [String(row[i])] });
        });
        return xemDong(them);
      }
    });
  }

  function render(el) {
    EL = el;
    if (!el.getAttribute('data-ex-wired')) { el.setAttribute('data-ex-wired', '1'); wire(el); }
    if (S.sources === null) {
      var l0 = tuLink();                    // read before anything rewrites the address
      napNguon().then(function () {
        var l = l0;
        if (!l || !S.sources.some(function (s) { return s.id === l.c; })) return;
        // Open a shared link: walk source → schema → table, then restore the question.
        S.src = l.c;
        post('_explore/schemas', { conn: l.c }).then(function (j) {
          S.schemas = j.schemas; S.schema = l.s;
          return post('_explore/tables', { conn: l.c, schema: l.s });
        }).then(function (j) {
          S.tables = j.tables; S.table = l.t;
          return post('_explore/columns', { conn: l.c, schema: l.s, table: l.t });
        }).then(function (j) {
          S.cols = j.columns; S.groupBy = l.g || []; S.measures = l.m && l.m.length ? l.m : S.measures; S.filters = l.f || [];
          chay(false);
        }).catch(loi);
      }).catch(loi);
    }
    ve();
  }
  window.DIXI_EXPLORE = { render: render };
})();
