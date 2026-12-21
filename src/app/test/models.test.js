// Models: who may build on a model, what they see (never a hidden column, never rows outside their scope), and
// that every number a model gives is right — through the real server, a Data entry table and the child process.
//
//   cd app && node --test test/models.test.js
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');

const APP = path.join(__dirname, '..');
const SECRET = 'test-proxy-secret-models-' + process.pid;
const ADMIN = 'admin@example.com', MATE = 'mate@example.com', OTHER = 'other@example.com', GUEST = 'guest';
let PORT = 0, child = null, work = '', logs = '', MID = '';

function freePort() {
  return new Promise((ok, fail) => { const s = net.createServer(); s.unref(); s.on('error', fail); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });
}
async function call(pathname, { as = ADMIN, method = 'GET', body } = {}) {
  const headers = { 'x-dixi-proxy-secret': SECRET };
  if (as) headers['x-remote-user'] = as;
  if (body !== undefined) headers['content-type'] = 'application/json';
  const r = await fetch(`http://127.0.0.1:${PORT}${pathname}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), redirect: 'manual' });
  const text = await r.text();
  let json = null; try { json = JSON.parse(text); } catch (e) { /* not JSON */ }
  return { status: r.status, text, json };
}
const post = (p, body, as) => call(p, { method: 'POST', body, as });
const q = (spec, as, id) => post('/_models/query', { id: id || MID, spec }, as);
const by = (r) => Object.fromEntries(r.json.rows.map((x) => [x[0], Number(x[1])]));

test.before(async () => {
  work = fs.mkdtempSync(path.join(os.tmpdir(), 'dixi-models-'));
  PORT = await freePort();
  const env = Object.assign({}, process.env, {
    PORT: String(PORT), DIXI_BIND: '127.0.0.1', WORK_DIR: work, DATA_DIR: path.join(work, '_data'),
    DIXI_PROXY_SECRET: SECRET, ADMIN_EMAILS: ADMIN, DIXI_GUEST_USER: GUEST, DIXI_SECRET_KEY: 'k'.repeat(44), NODE_ENV: 'test',
  });
  child = spawn(process.execPath, ['-r', './dixi-auth.js', 'server.js'], { cwd: APP, env, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.on('data', (b) => { logs += b; }); child.stderr.on('data', (b) => { logs += b; });
  for (let i = 0; i < 100; i++) {
    try { const r = await fetch(`http://127.0.0.1:${PORT}/healthz`); if (r.ok) break; } catch (e) { /* not up yet */ }
    if (child.exitCode !== null) throw new Error('Dixi did not start:\n' + logs.slice(-3000));
    await new Promise((r) => setTimeout(r, 100));
  }
  const s = await post('/_datasets/save', { isNew: true, code: 'sales', name: 'Sales', mode: 'replace',
    columns: [{ name: 'order_date', type: 'STRING' }, { name: 'region', type: 'STRING' }, { name: 'store', type: 'STRING' }, { name: 'revenue', type: 'NUMBER' }, { name: 'customer_phone', type: 'STRING' }] });
  assert.equal(s.status, 200, s.text);
  const csv = 'order_date,region,store,revenue,customer_phone\n2026-01-05,North,N1,100,0901\n2026-02-10,North,N2,50,0902\n2026-02-11,South,S1,30,0903\n2025-12-30,South,S2,20,0904\n2026-03-01,East,E1,70,0905\n';
  const c = await post('/_datasets/check', { code: 'sales', fileName: 'sales.csv', b64: Buffer.from(csv).toString('base64') });
  assert.equal(c.json && c.json.ok, true, c.text);
  assert.equal((await post('/_datasets/commit', { token: c.json.token })).status, 200);
});
test.after(() => { if (child) child.kill(); try { fs.rmSync(work, { recursive: true, force: true }); } catch (e) { /* ignore */ } });

test('models: an owner defines one — columns come from the source, personal data is hidden by default', async () => {
  // Live demo: the guest may list models, and sees only those an admin opened to guests (none here).
  const gl = await call('/_models/list', { as: GUEST });
  assert.equal(gl.status, 200, gl.text); assert.deepEqual(gl.json.models, []);
  assert.equal((await post('/_models/discover', { conn: 'dixi', kind: 'table', schema: 'main', table: 'sales' }, GUEST)).status, 403);
  const d = await post('/_models/discover', { conn: 'dixi', kind: 'table', schema: 'main', table: 'sales' });
  assert.equal(d.status, 200, d.text);
  assert.deepEqual(d.json.columns.map((c) => c.name).filter((n) => n[0] !== '_').sort(), ['customer_phone', 'order_date', 'region', 'revenue', 'store']);
  const r = await post('/_models/save', { model: { name: 'Sales', source: { conn: 'dixi', kind: 'table', schema: 'main', table: 'sales' },
    columns: [{ name: 'order_date', type: 'date', label: 'Order date' }, { name: 'region', drill: 'store' }, { name: 'revenue', format: 'money', label: 'Revenue' },
      { name: 'invented_column', label: 'Nope' }],
    build: [{ kieu: 'nguoi', id: MATE }], rls: { column: 'region', rules: [{ kieu: 'nguoi', id: MATE, values: ['North'] }] } } });
  assert.equal(r.status, 200, r.text);
  MID = r.json.model.id;
  const cols = Object.fromEntries(r.json.model.columns.map((c) => [c.name, c]));
  assert.equal(cols.customer_phone.hidden, true, 'a phone column was not hidden by default');
  assert.equal(cols._uploaded_by.hidden, true, 'a Data entry system column was not hidden by default');
  assert.equal(cols.order_date.type, 'date');
  assert.equal(cols.revenue.role, 'measure');
  assert.equal(cols.region.drill, 'store');
  assert.ok(!cols.invented_column, 'a column the source does not have was accepted');
  // Bad definitions are refused in words.
  const bad = async (model, re) => { const x = await post('/_models/save', { model }); assert.equal(x.status, 422, x.text); assert.match(x.json.error, re); };
  await bad({ name: 'X', source: { conn: 'dixi', kind: 'sql', sql: 'DELETE FROM sales' } }, /Only a SELECT/);
  await bad({ name: 'X', source: { conn: 'dixi', kind: 'sql', sql: 'SELECT * FROM sales; DROP TABLE sales' } }, /Only one SQL statement/);
  await bad({ name: 'X', source: { conn: 'dixi', kind: 'sql', sql: 'SELECT * INTO x FROM sales' } }, /INTO/);
  await bad({ name: 'X', source: { conn: 'dixi', kind: 'table', schema: 'main', table: 'nope' } }, /Table not found/);
  await bad({ name: 'X', source: { conn: 'dixi', kind: 'table', schema: 'main', table: 'sales' }, columns: [{ name: 'region', label: 'Store' }] }, /have the label "Store"/);
});

test('models: Build is needed; people outside see nothing, the owner sees everything', async () => {
  assert.deepEqual((await call('/_models/list', { as: OTHER })).json.models, []);
  assert.equal((await call('/_models/get?id=' + MID, { as: OTHER })).status, 404);
  assert.equal((await q({ measures: [{ fn: 'count' }] }, OTHER)).status, 404);
  const l = (await call('/_models/list', { as: MATE })).json;
  assert.equal(l.models.length, 1); assert.equal(l.models[0].canManage, false); assert.equal(l.canCreate, false);
  const g = (await call('/_models/get?id=' + MID, { as: MATE })).json.model;
  assert.ok(!g.fields.some((f) => f.name === 'customer_phone'), 'a hidden column was shown');
  assert.ok(!g.source && !g.rlsDef, 'a builder got the definition');
  const all = await q({ dims: [{ col: 'Region' }], measures: [{ col: 'Revenue', fn: 'sum' }] });
  assert.equal(all.status, 200, all.text);
  assert.deepEqual(by(all), { East: 70, North: 150, South: 50 });
});

test('models: row-level security — a builder only ever gets their rows', async () => {
  const r = await q({ dims: [{ col: 'Region' }], measures: [{ col: 'Revenue', fn: 'sum' }] }, MATE);
  assert.deepEqual(by(r), { North: 150 });
  const t = await q({ measures: [{ col: 'Revenue', fn: 'sum' }, { fn: 'count' }] }, MATE);
  assert.deepEqual(t.json.rows[0].map(Number), [150, 2]);
  const v = await post('/_models/values', { id: MID, col: 'Region' }, MATE);
  assert.deepEqual(v.json.rows.map((x) => x[0]), ['North']);
  const rows = await post('/_models/rows', { id: MID, spec: {} }, MATE);
  assert.equal(rows.json.rows.length, 2);
  assert.ok(!rows.json.cols.some((c) => c.name === 'customer_phone'), 'rows carried a hidden column');
  // Asking for another region by filter still gives nothing.
  const s = await q({ dims: [{ col: 'Region' }], measures: [{ fn: 'count' }], filters: [{ col: 'Region', op: 'in', values: ['South'] }] }, MATE);
  assert.deepEqual(s.json.rows, []);
});

test('models: hidden columns cannot be reached by any route', async () => {
  for (const spec of [{ dims: [{ col: 'customer_phone' }], measures: [{ fn: 'count' }] }, { measures: [{ col: 'customer_phone', fn: 'countd' }] },
    { measures: [{ fn: 'count' }], filters: [{ col: 'customer_phone', op: 'contains', value: '09' }] }, { measures: [{ expr: 'COUNTD([customer_phone])' }] }]) {
    const r = await q(spec, MATE);
    assert.equal(r.status, 422, JSON.stringify(spec) + ' → ' + r.text);
  }
  assert.equal((await post('/_models/values', { id: MID, col: 'customer_phone' }, MATE)).status, 422);
});

test('models: date levels, relative dates, Top N and formulas', async () => {
  const m = await q({ dims: [{ col: 'Order date', level: 'month' }], measures: [{ col: 'Revenue', fn: 'sum' }] });
  assert.deepEqual(by(m), { '2025-12-01': 20, '2026-01-01': 100, '2026-02-01': 80, '2026-03-01': 70 });
  const y = await q({ dims: [{ col: 'Order date', level: 'year' }], measures: [{ col: 'Revenue', fn: 'sum' }], filters: [{ col: 'Order date', level: 'quarter', op: 'in', values: ['2026-01-01'] }] });
  assert.deepEqual(by(y), { '2026-01-01': 250 });
  const top = await q({ dims: [{ col: 'Store' }], measures: [{ col: 'Revenue', fn: 'sum' }], filters: [{ col: 'Store', op: 'top', n: 2, by: { col: 'Revenue', fn: 'sum' } }] });
  assert.deepEqual(by(top), { E1: 70, N1: 100 });
  const f = await q({ dims: [{ col: 'Region' }], measures: [{ expr: 'SUM([Revenue]) / COUNT([Store])' }] });
  assert.deepEqual(by(f), { East: 70, North: 75, South: 25 });
  assert.equal((await q({ measures: [{ expr: 'SUM([Region])' }] })).status, 422);
});

test('models: a builder proposes a calculated field; it is usable by everyone only once the owner approves', async () => {
  const p = await post('/_models/propose', { id: MID, name: 'Average sale', expr: 'SUM([Revenue]) / COUNT([Store])', format: 'money' }, MATE);
  assert.equal(p.status, 200, p.text); assert.equal(p.json.status, 'proposed');
  assert.equal((await q({ measures: [{ calc: 'Average sale' }] }, MATE)).status, 422, 'a proposal was usable before approval');
  assert.equal((await post('/_models/review', { id: MID, name: 'Average sale', action: 'approve' }, MATE)).status, 403);
  assert.equal((await post('/_models/review', { id: MID, name: 'Average sale', action: 'approve' })).status, 200);
  const r = await q({ measures: [{ calc: 'Average sale' }] }, MATE);
  assert.equal(r.status, 200, r.text);
  assert.equal(Number(r.json.rows[0][0]), 75);
});

test('models: a required date filter, a SQL model, and only owners change or delete', async () => {
  const cur = (await call('/_models/get?id=' + MID)).json.model;
  const s = await post('/_models/save', { model: Object.assign({}, cur, { dateFilter: 'order_date' }) });
  assert.equal(s.status, 200, s.text);
  assert.match((await q({ measures: [{ fn: 'count' }] })).json.error, /needs a filter on "Order date"/);
  assert.equal((await q({ measures: [{ fn: 'count' }], filters: [{ col: 'Order date', op: 'gte', value: '2026-01-01' }] })).status, 200);
  assert.equal((await post('/_models/save', { model: Object.assign({}, cur, { name: 'Mine now' }) }, MATE)).status, 422);
  assert.equal((await post('/_models/delete', { id: MID }, MATE)).status, 404);
  const sq = await post('/_models/save', { model: { name: 'Big sales', source: { conn: 'dixi', kind: 'sql', sql: 'SELECT region, revenue FROM sales WHERE revenue > 40;' } } });
  assert.equal(sq.status, 200, sq.text);
  const r = await q({ dims: [{ col: 'Region' }], measures: [{ col: 'Revenue', fn: 'sum' }] }, ADMIN, sq.json.model.id);
  assert.deepEqual(by(r), { East: 70, North: 150 });
  assert.equal((await post('/_models/delete', { id: sq.json.model.id })).status, 200);
  assert.ok(!(await call('/_models/list')).json.models.some((m) => m.id === sq.json.model.id));
  assert.ok((await call('/_models/list')).json.deleted.some((m) => m.id === sq.json.model.id), 'a deleted model cannot be restored');
  assert.equal((await post('/_models/restore', { id: sq.json.model.id })).status, 200);
  assert.ok((await call('/_models/list')).json.models.some((m) => m.id === sq.json.model.id));
});

test('dashboards: «Make report draft» turns charts from a model into a report that embeds their data (A3)', async () => {
  const sh = (o) => Object.assign({ cols: [], rows: [], filters: [], color: [], size: [], label: [], tooltip: [], detail: [] }, o);
  const S = (o, f) => ({ sh: sh(Object.assign({ filters: [f] }, o)), mark: 'auto', labels: false, fit: 'width', totals: false, an: [], locals: [] });
  const Y26 = { id: 'f1', f: 'c:order_date', level: 'year', vals: ['2026-01-01'] };          // the model requires a date filter
  const view = (state, title) => ({ chart: 'bar', title, w: 6, h: 320, meta: { metric: title }, view: { model: MID, modelName: 'Sales', state } });
  const blocks = (f2) => [
    { chart: 'header', title: 'Sales', w: 12, h: 80, meta: {} },
    view(S({ rows: [{ id: 'r', f: 'c:region' }], cols: [{ id: 'm', f: 'c:revenue', agg: 'sum' }] }, Y26), 'Revenue by region'),
    view(S({ cols: [{ id: 'd', f: 'c:order_date', level: 'month' }], rows: [{ id: 'm', f: 'c:revenue', agg: 'sum' }] }, f2), 'Revenue by month'),
    view(S({ label: [{ id: 'k', f: 'k:Average sale' }] }, Y26), 'Average sale'),
    { chart: 'kpi', title: 'Sample only', w: 3, h: 160, meta: {} },
  ];
  // The test above saved the model back from its public form, where rls is only a flag: that must not switch it off.
  const cur = (await call('/_models/get?id=' + MID)).json.model;
  assert.deepEqual(cur.rlsDef, { column: 'region', rules: [{ kieu: 'nguoi', id: MATE, values: ['North'] }] });
  const sv = await post('/_dash/save', { id: '', spec: { format: 'dixi-dashboard', version: 1, name: 'Sales board', blocks: blocks({ id: 'f2', f: 'c:order_date', rel: 'l12' }) }, note: 'charts from Explore' });
  assert.equal(sv.status, 200, sv.text);
  const id = sv.json.id, code = sv.json.code;
  // The model needs a date filter and the report reads it once for all charts: different date filters are refused in words.
  const d1 = await post('/_dash/draft', { id, n: 1 });
  assert.equal(d1.status, 422, d1.text); assert.match(d1.json.error, /same date filter/);
  const sv2 = await post('/_dash/save', { id, spec: { format: 'dixi-dashboard', version: 1, name: 'Sales board', blocks: blocks(Y26) }, note: 'one date filter' });
  assert.equal(sv2.status, 200, sv2.text);
  // A builder who cannot open the dashboard (and is not an admin) cannot draft a report from it.
  assert.equal((await post('/_dash/draft', { id, n: 2 }, MATE)).status, 404);
  const d2 = await post('/_dash/draft', { id, n: 2 });
  assert.equal(d2.status, 200, d2.text + logs.slice(-2000));
  assert.equal(d2.json.report, code.toLowerCase());
  // One row per region × store (the drill level) × month of 2026: N1 Jan, N2 Feb, S1 Feb, E1 Mar.
  assert.deepEqual(d2.json.models.map((m) => m.rows), [4]);
  assert.equal(d2.json.rls, true);
  assert.match(d2.json.warnings.join(' '), /now apply to this report/);
  const ver = (await call('/_dash/get?id=' + id + '&n=2')).json.versions.find((v) => v.n === 2);
  assert.equal(ver.draft.report, code.toLowerCase());
  // The preview builds with real numbers through the normal report pipeline.
  const pid = d2.json.preview;
  let ph = '';
  for (let i = 0; i < 300 && !['san-sang', 'loi'].includes(ph); i++) { await new Promise((r) => setTimeout(r, 300)); ph = ((await call('/_status')).json[pid] || {}).phase || ''; }
  assert.equal(ph, 'san-sang', 'the preview did not build:\n' + logs.slice(-4000));
  const html = (await call('/r/' + pid)).text;
  assert.match(html, /id="dixi-dashboard"/); assert.match(html, /async function ingestInlineGz/);
  // the draft describes its own numbers: formulas on the embedded columns, behind an ⓘ in each chart's title
  const so = JSON.parse(/id="dixi-model">([\s\S]*?)<\/script>/.exec(html)[1]);
  assert.ok(so.metrics.length >= 1); assert.match(so.metrics[0].formula, /SUM\(\[/); assert.match(html, /data-dixi-info/);
  const mota = (await call('/_reportsources?id=' + pid)).json; assert.deepEqual(mota.model.warnings.map((w) => w.text), [], JSON.stringify(so.metrics)); assert.ok(mota.model.metrics.every((m) => m.calculated && m.queries.length === 1));
  assert.ok((html.match(/<\/script>/g) || []).length >= 10, 'the page lost its </script> tags');
  assert.ok(!/<\\\/script>\s*<script/.test(html), 'a script tag of the page itself was escaped');
  const arr = JSON.parse('[' + /var __INLINE_FILES_GZ__ = \[([\s\S]*?)\];\nvar __INLINE_FILES_TEN__/.exec(html)[1] + ']');
  const zlib = require('node:zlib');
  const data = arr.map((b) => JSON.parse(zlib.gunzipSync(Buffer.from(b, 'base64')).toString('utf8')));
  const rows = data[0].data.rows;
  assert.equal(rows.length, 4);
  assert.deepEqual(Object.keys(rows[0]).sort(), ['cnt__store', 'order_date__month', 'region', 'store', 'sum__revenue']);
  assert.equal(rows.reduce((s, r) => s + Number(r.sum__revenue), 0), 250, 'the embedded rows do not add up to the 2026 revenue');
  assert.ok(!/customer_phone|0901/.test(JSON.stringify(data)), 'a hidden column reached the report');
  // The package: one generated SQL per model, the shared page, row-level security declared on the model's column.
  const spec = JSON.parse(fs.readFileSync(path.join(work, '_data', 'pkg', code.toLowerCase(), d2.json.version, 'spec.json'), 'utf8'));
  assert.deepEqual(spec.rls, { dimension: 'region', datasets: { [spec.queries[0].label]: 'region' }, public: [] });
  assert.equal(spec.source.dashboard, code);
});

test('explain: a gap between two points split by the other fields, within the asker’s rows (A4)', async () => {
  const Y26 = { col: 'order_date', level: 'year', op: 'in', values: ['2026-01-01'] };
  const ex = (as, extra) => post('/_models/explain', Object.assign({ id: MID, spec: { measures: [{ col: 'revenue', fn: 'sum' }], filters: [Y26] }, measure: 0,
    by: { col: 'order_date', level: 'month' }, this: '2026-02-01', base: '2026-01-01' }, extra), as);
  const r = await ex();
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.additive, true);
  assert.deepEqual([r.json.this.measure, r.json.base.measure, r.json.gap], [80, 100, -20]);
  const reg = r.json.dims.find((d) => d.field === 'region');
  assert.deepEqual(reg.top.map((o) => [o.value, o.diff]), [['North', -50], ['South', 30]], 'members: largest move in the direction of the gap first');
  assert.equal(reg.top.reduce((s, o) => s + o.diff, 0), -20, 'contributions add up to the gap');
  assert.ok(!r.json.dims.some((d) => d.field === 'customer_phone'), 'a hidden column was used to explain');
  // Row-level security: a builder who sees only North explains only North.
  const m = await ex(MATE);
  assert.equal(m.status, 200, m.text);
  assert.deepEqual([m.json.this.measure, m.json.base.measure], [50, 100]);
  assert.deepEqual(m.json.dims.find((d) => d.field === 'region').top.map((o) => o.value), ['North']);
  // A ratio is not additive and is said so.
  const q = await ex(ADMIN, { spec: { measures: [{ calc: 'Average sale' }], filters: [Y26] } });
  assert.equal(q.status, 200, q.text); assert.equal(q.json.additive, false); assert.match(q.json.note, /not a sum/);
  assert.equal((await ex(ADMIN, { base: '2026-02-01' })).status, 422);
  assert.equal((await ex(OTHER)).status, 404, 'someone without Build explained a model');
});

test('MCP: list_models, query_view (with an Explore link) and explain_view — Build and row-level security apply (A4)', async () => {
  const tok = async (as, body) => { const r = await post('/_mcp_tokens', Object.assign({ name: 'test', scope: 'read' }, body), as); assert.equal(r.status, 200, r.text); return r.json.token; };
  const mcpCall = async (token, name, args) => {
    const r = await fetch(`http://127.0.0.1:${PORT}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: 'Bearer ' + token, 'x-dixi-proxy-secret': SECRET },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) });
    const j = await r.json();
    assert.ok(j.result, JSON.stringify(j));
    return j.result.isError ? { error: j.result.content[0].text } : j.result.structuredContent;
  };
  const admin = await tok(ADMIN), mate = await tok(MATE);
  const l = await mcpCall(admin, 'list_models', {});
  const sales = l.models.find((m) => m.id === MID);
  assert.ok(sales, JSON.stringify(l));
  assert.equal(sales.requiredDateFilter, 'Order date');
  assert.ok(!sales.fields.some((f) => f.name === 'customer_phone'), 'a hidden column was listed');
  assert.ok(sales.calculated_fields.some((c) => c.name === 'Average sale'));
  const spec = { dims: [{ col: 'Region' }], measures: [{ col: 'Revenue', fn: 'sum' }], filters: [{ col: 'Order date', op: 'gte', value: '2026-01-01' }] };
  const q = await mcpCall(admin, 'query_view', { model: 'Sales', spec });
  assert.deepEqual(q.columns, ['Region', 'SUM(Revenue)']);
  assert.deepEqual(Object.fromEntries(q.rows.map((r) => [r[0], Number(r[1])])), { East: 70, North: 150, South: 30 });
  // The link opens the same view in Explore.
  const st = JSON.parse(Buffer.from(q.explore_link.split('#explore=')[1], 'base64').toString('utf8'));
  assert.equal(st.m, MID); assert.equal(st.s.sh.rows[0].f, 'c:region'); assert.equal(st.s.sh.cols[0].f, 'c:revenue');
  const qm = await mcpCall(mate, 'query_view', { model: MID, spec });
  assert.deepEqual(qm.rows.map((r) => r[0]), ['North'], 'row-level security did not apply through MCP');
  assert.equal(qm.row_level_security, true);
  assert.match((await mcpCall(admin, 'query_view', { model: 'Sales', spec: { dims: [{ col: 'customer_phone' }], measures: [{ fn: 'count' }], filters: spec.filters } })).error, /No field/);
  assert.match((await mcpCall(admin, 'query_view', { model: 'Sales', spec: { measures: [{ fn: 'count' }] } })).error, /needs a filter on "Order date"/);
  const e = await mcpCall(mate, 'explain_view', { model: 'Sales', measure: { col: 'revenue', fn: 'sum' }, by: { col: 'order_date', level: 'month' }, this: '2026-02-01', base: '2026-01-01', filters: spec.filters });
  assert.equal(e.gap, -50);
  // A token limited to some reports does not reach models; someone without Build does not see the model.
  const limited = await tok(ADMIN, { name: 'limited', reports: ['some-report'] });
  assert.match((await mcpCall(limited, 'list_models', {})).error, /limited to some reports/);
  const other = await tok(OTHER);
  assert.ok(!(await mcpCall(other, 'list_models', {})).models.some((m) => m.id === MID));
  assert.match((await mcpCall(other, 'query_view', { model: 'Sales', spec })).error, /No model/);
});
