// One definition per number (metrics.js), the checks before Publish and after a refresh (sources.js, reportchecks.js), and where a
// table is used (D5). Through the real server, uploaded tables, a model of Explore and the MCP endpoint.
//
//   cd app && node --test test/metrics.test.js
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');

const APP = path.join(__dirname, '..');
const SECRET = 'test-proxy-secret-metrics-' + process.pid;
const ADMIN = 'admin@example.com', MKT = 'mkt@example.com', VIEWER = 'viewer@example.com';
let PORT = 0, child = null, work = '', logs = '', model = null;

const { freePort } = require('./lib/port.js');
async function call(pathname, { as = ADMIN, method = 'GET', body, raw, headers = {} } = {}) {
  const h = Object.assign({ 'x-dixi-proxy-secret': SECRET, 'x-remote-user': as }, headers);
  if (body !== undefined) h['content-type'] = 'application/json';
  const r = await fetch(`http://127.0.0.1:${PORT}${pathname}`, { method, headers: h, body: raw || (body === undefined ? undefined : JSON.stringify(body)), redirect: 'manual' });
  const text = await r.text(); let json = null; try { json = JSON.parse(text); } catch (e) { /* a page */ }
  return { status: r.status, text, json };
}
const post = (p, body, as) => call(p, { method: 'POST', body, as });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ok = (r) => { assert.equal(r.status, 200, r.text.slice(0, 600)); return r.json; };
const no = (r, re) => { assert.equal(r.status, 422, r.text.slice(0, 300)); assert.match(r.json.error, re); };
const S = (name) => ({ name, type: 'STRING' }), N = (name) => ({ name, type: 'NUMBER' });
async function fill(code, csv) { const c = ok(await post('/_datasets/check', { code, fileName: code + '.csv', b64: Buffer.from(csv).toString('base64') })); assert.equal(c.ok, true, JSON.stringify(c)); ok(await post('/_datasets/commit', { token: c.token })); }
async function table(code, columns, csv) { ok(await post('/_datasets/save', { isNew: true, code, name: code, mode: 'replace', columns })); await fill(code, csv); }
const SALES = (k = 1) => 'month,store,status,amount,cost,orders\n' + [['2026-10', 'S1', 'done', 100], ['2026-10', 'S2', 'done', 60], ['2026-11', 'S1', 'done', 200 * k], ['2026-11', 'S2', 'done', 80], ['2026-11', 'S2', 'cancelled', 999]].map((r) => [...r, r[3] / 2, 2].join(',')).join('\n') + '\n';

const PAGE = `<!doctype html><html><head><title>t</title></head><body><h1>Sales</h1><span data-dixi-info="net"></span><div data-dixi="about"></div><script>
var LAYOUT = [{ id: 'k', chart: 'kpi', title: 'Net card' }, { id: 't', chart: 'table', title: 'Stores' }];
async function ingestInlineGz(list) { document.title = String(Dixi.metric('net', [])); }
</script></body></html>`;
const MODEL = () => ({ scope: ['Finished sales'], columns: { store: { label: 'Store', use: 'filter' }, month: { use: 'breakdown' }, rev: { label: 'Net revenue' } },
  metrics: [{ id: 'net', name: 'Net revenue', formula: 'SUM([rev])', desc: 'Sales that were finished', metric: 'net_revenue@1' }], visuals: { k: { query: 'trend', metrics: ['net'] }, t: { query: 'stores', metrics: ['net'] } },
  reconcile: [{ metric: 'net', datasets: ['trend', 'stores'] }] });
const pkg = (over = {}) => ({ note: 'a package for the test of metrics', title: 'Sales', files: [
  { path: 'spec.json', content: JSON.stringify({ title: 'Sales', builder: 'builder/report.html', model: over.model === undefined ? MODEL() : over.model, queries: ['trend', 'stores'].map((l) => ({ label: l, connection: 'dixi', file: `queries/${l}.sql` })) }) },
  { path: 'queries/trend.sql', content: over.trend || "SELECT f.month, SUM(f.amount) AS rev FROM sales f WHERE f.status = 'done' GROUP BY f.month" },
  { path: 'queries/stores.sql', content: over.stores || "SELECT f.store, SUM(f.amount) AS rev FROM sales f WHERE f.status = 'done' GROUP BY f.store" },
  { path: 'builder/report.html', content: PAGE }] });
async function send(id, p) {
  const raw = Buffer.from(JSON.stringify(p)), gz = zlib.gzipSync(raw);
  return call(`/_upload_pkg?id=${id}&seq=1&total=1&sha256=${crypto.createHash('sha256').update(raw).digest('hex')}`, { method: 'POST', raw: gz });
}
async function ready(id) { let ph = ''; for (let i = 0; i < 300 && !['san-sang', 'loi'].includes(ph); i++) { await sleep(150); ph = ((await call('/_status')).json[id] || {}).phase || ''; } assert.equal(ph, 'san-sang', logs.slice(-3000)); }
async function upload(id, p) { ok(await send(id, p)); await ready(id + '-preview'); }
const metric = async (b, as) => post('/_metrics/save', b, as);

test.before(async () => {
  work = fs.mkdtempSync(path.join(os.tmpdir(), 'dixi-metrics-')); PORT = await freePort();
  child = spawn(process.execPath, ['-r', './dixi-auth.js', 'server.js'], { cwd: APP, stdio: ['ignore', 'pipe', 'pipe'],
    env: Object.assign({}, process.env, { PORT: String(PORT), DIXI_BIND: '127.0.0.1', WORK_DIR: work, DATA_DIR: path.join(work, '_data'), DIXI_PROXY_SECRET: SECRET, ADMIN_EMAILS: ADMIN, DIXI_SECRET_KEY: 'k'.repeat(44), NODE_ENV: 'test' }) });
  child.stdout.on('data', (b) => { logs += b; }); child.stderr.on('data', (b) => { logs += b; });
  for (let i = 0; i < 100; i++) { try { if ((await call('/_cockpit')).status === 200) break; } catch (e) { /* not up */ } await sleep(150); }
  await table('sales', [S('month'), S('store'), S('status'), N('amount'), N('cost'), N('orders')], SALES());
  model = ok(await post('/_models/save', { model: { name: 'Sales model', source: { conn: 'dixi', kind: 'table', schema: 'main', table: 'sales' }, columns: [{ name: 'amount', label: 'Amount' }, { name: 'status', label: 'Status' }] } })).model;
});
test.after(() => { if (child) child.kill('SIGKILL'); fs.rmSync(work, { recursive: true, force: true }); });

test('company numbers and department numbers: who may write, who certifies', async () => {
  assert.equal((await call('/_metrics/list', { as: VIEWER })).status, 403);
  ok(await post('/_metrics/dept', { id: 'marketing', name: 'Marketing', owners: MKT }));
  assert.equal((await post('/_metrics/dept', { id: 'x', owners: '' }, MKT)).status, 422, 'only an admin adds departments');
  no(await metric({ id: 'net_revenue', name: 'Net revenue', kind: 'model', model: model.id, expr: 'SUM([Nothing])' }), /No field/);
  const m = ok(await metric({ id: 'net_revenue', name: 'Net revenue', aliases: 'Doanh thu thuần, NSR', desc: 'Finished sales', kind: 'model', model: model.id, expr: 'SUM([Amount])', filters: [{ col: 'Status', op: 'in', values: ['done'] }] }));
  assert.equal(m.status, 'draft'); assert.equal(m.versions[0].canonical, 'sum(amount)');
  no(await post('/_metrics/certify', { ref: 'net_revenue', n: 1 }, MKT), /Only an admin can certify/);
  assert.equal(ok(await post('/_metrics/certify', { ref: 'net_revenue', n: 1 })).status, 'certified');
  ok(await metric({ dept: 'marketing', id: 'campaigns', name: 'Campaign orders', kind: 'model', model: model.id, expr: 'SUM([Orders])' }));
  // an owner of a department who was not given the model cannot define numbers on it
  no(await metric({ dept: 'marketing', id: 'reach', name: 'Reach', kind: 'model', model: model.id, expr: 'SUM([Orders])' }, MKT), /Select a model that you have access to/);
  assert.equal(ok(await post('/_metrics/certify', { ref: 'marketing.campaigns', n: 1 }, MKT)).status, 'certified', 'the department certifies its own');
});

test('a department does not define a company number again', async () => {
  const d = (b) => metric(Object.assign({ dept: 'marketing' }, b), MKT);
  no(await d({ id: 'revenue_mkt', name: 'doanh thu thuan', kind: 'sql', expr: 'SUM(x.y)' }), /already the name of the company metric net_revenue/);                 // another name of it, without accents
  no(await d({ id: 'sold', name: 'Sold value', kind: 'sql', expr: 'sum( `sales`.Amount )', rows: ["status IN ('done')"] }), /identical to the company metric net_revenue/);
  no(await d({ id: 'all_sales', name: 'All sales', variantOf: 'net_revenue', kind: 'sql', expr: 'SUM(sales.amount)' }), /Describe the difference/);
  const v = ok(await d({ id: 'all_sales', name: 'All sales', variantOf: 'net_revenue', differs: 'Cancelled sales are counted', kind: 'sql', expr: 'SUM(sales.amount)' }));
  assert.equal(v.variantOf, 'net_revenue');
  const r = ok(await d({ id: 'per_campaign', name: 'Revenue per campaign', kind: 'derived', expr: '[net_revenue] / [marketing.campaigns]' }));
  assert.deepEqual(r.uses.sort(), ['marketing.campaigns', 'net_revenue']);
  no(await d({ id: 'bad', name: 'Bad', kind: 'derived', expr: 'SUM([net_revenue])' }), /only their names/);
  no(await metric({ id: 'company_bad', name: 'Company bad', kind: 'derived', expr: '[marketing.campaigns] * 2' }), /is a department metric/);
  ok(await post('/_metrics/certify', { ref: 'marketing.per_campaign', n: 1 }, MKT));
});

test('what counts as the same calculation: values as written, parts in any order, tables with their schema', async () => {
  const { _canonText: c, _canonRow: r } = require('../catalog/metrics.js');
  assert.equal(c('SUM( f."Net_Amount" )'), 'sum(net_amount)'); assert.notEqual(c("SUM(CASE WHEN a = 'A' THEN b END)"), c("SUM(CASE WHEN a = 'a' THEN b END)")); assert.notEqual(c("h = 'shop.com'"), c("h = 'net.com'")); assert.notEqual(c("k = 'a b'"), c("k = 'ab'"));
  assert.equal(r('T.Status IN ("B", "A")'), r("status in ('A','B')")); assert.equal(r("s IN ('Done')"), r("S = 'Done'")); assert.equal(r('s = "Done"'), r("s = 'Done'")); assert.equal(r("s IN ('a,b', 'c')"), "sin('a,b','c')");
  assert.notEqual(c("a = 'It\\'s A'"), c("a = 'It\\'s a'"), 'a text the reader cannot follow is never called the same');
});

test('a report and a metric on tables of one name: another schema is another number', () => {
  const M = require('../catalog/metrics.js'), L = require('../query/lineage.js'); M.init({ DATA: path.join(work, 'none'), connectors: {} });
  const v = { kind: 'sql', expr: 'SUM(amount)', rows: [], table: 'shop.eu.orders' };
  const same = (sql, type) => { const r = L.read(sql, type); assert.ok(r.ok, r.why); return M.compare(M._canonReport({ id: 'rev', queries: ['q'], source: [] }, { comp: { ast: () => ({ t: 'agg', fn: 'sum', col: 'rev' }) }, queries: [{ label: 'q', read: r }] }), v).same; };
  assert.equal(same('SELECT SUM(amount) AS rev FROM eu.orders', 'postgres'), true); assert.equal(same('SELECT SUM(amount) AS rev FROM orders', 'postgres'), true); assert.equal(same('SELECT SUM(amount) AS rev FROM us.orders', 'postgres'), false); assert.equal(same('SELECT SUM(amount) AS rev FROM other.eu.orders', 'postgres'), false);
  assert.equal(same('SELECT SUM(amount) AS rev FROM `{{set}}.orders`', 'bigquery'), true, 'filled in later: not known'); assert.equal(same('SELECT SUM(amount) AS rev FROM shop..orders', 'sqlserver'), true, 'the schema is left out');
});

test('«contains» does not look at capitals, however a report asks for it; text in double quotes is a value on BigQuery', () => {
  const M = require('../catalog/metrics.js'), L = require('../query/lineage.js'); let type = 'postgres';
  M.init({ DATA: path.join(work, 'none'), models: { get: () => model }, connectors: { typeOf: () => type, configOf: () => ({}), kinds: () => ['postgres', 'bigquery'] } });
  const report = (sql) => { const read = L.read(sql, type); assert.ok(read.ok, read.note); return M._canonReport({ id: 'rev', queries: ['q'], source: [] }, { comp: { ast: () => ({ t: 'agg', fn: 'sum', col: 'rev' }) }, queries: [{ label: 'q', read }] }); };
  const on = (where, v) => M.compare(report(`SELECT SUM(f.cost) AS rev FROM main.sales f WHERE ${where}`), v).same;
  const contains = (value) => ({ kind: 'model', model: model.id, expr: 'SUM([Cost])', filters: [{ col: 'status', op: 'contains', value }] }), typed = (row) => ({ kind: 'sql', expr: 'SUM(cost)', rows: [row] });
  for (const w of ["f.status LIKE '%Don%'", "f.status LIKE '%don%'", "LOWER(f.status) LIKE '%don%' ESCAPE '\\'", "LOWER(CAST(f.status AS VARCHAR(4000))) LIKE '%don%' ESCAPE '\\'"]) assert.equal(on(w, contains('Don')), true, w);
  for (const w of ["f.status LIKE '%Dan%'", "f.status NOT LIKE '%Don%'", "LOWER(f.status) LIKE '%Don%'", "f.store LIKE '%Don%'"]) assert.equal(on(w, contains('Don')), false, w);
  // what Dixi itself sends to each kind of database
  for (type of ['postgres', 'bigquery', 'mysql', 'databricks', 'sqlserver', 'snowflake', 'dixi']) for (const x of ['Don', '5%_a', 'a^b']) assert.equal(on(require('../query/sql.js').conditionExpr(type, { op: 'contains', value: x }, 'f.status', 'string'), contains(x)), true, type + ' ' + x);
  // two conditions that both look at capitals are compared as written
  type = 'postgres'; assert.equal(on("f.status LIKE '%Don%'", typed("status LIKE '%Don%'")), true); assert.equal(on("f.status LIKE '%Don%'", typed("status LIKE '%don%'")), false);
  type = 'bigquery'; const bq = (w) => M.compare(report(`SELECT SUM(IF(STARTS_WITH(sku, ${w}), cost, 0)) AS rev FROM main.sales`), { kind: 'sql', expr: 'SUM(IF(STARTS_WITH(sales.sku, "AB"), sales.cost, 0))', rows: [] }).same;
  assert.deepEqual([bq('"AB"'), bq("'AB'"), bq('"ab"')], [true, true, false]);
});

test('a view over the table of a company number does not make it a number of the department', async () => {
  await table('sales_copy', [S('month'), N('amount'), N('cost')], 'month,amount,cost\n2026-01,1,1\n');
  const copy = ok(await post('/_models/save', { model: { name: 'Copy', source: { conn: 'dixi', kind: 'table', schema: 'main', table: 'sales_copy' }, columns: [{ name: 'amount', label: 'Amount' }] } })).model;
  ok(await metric({ id: 'gross_cost', name: 'Gross cost', kind: 'model', model: model.id, expr: 'SUM([Cost])' })); ok(await metric({ id: 'orders_all', name: 'Orders all', kind: 'model', model: model.id, expr: 'SUM([Orders])' }));
  no(await metric({ dept: 'marketing', id: 'spent', name: 'Spent', kind: 'model', model: copy.id, expr: 'SUM([Cost])' }), /identical to the company metric gross_cost/);
  ok(await metric({ id: 'copy_cost', name: 'Copy cost', kind: 'model', model: copy.id, expr: 'SUM([Cost])' }));                                     // two company numbers on two tables
  no(await metric({ id: 'again', name: 'Again', kind: 'model', model: copy.id, expr: 'SUM([Cost])' }), /identical to the company metric copy_cost/);
  ok(await metric({ id: 'both_costs', name: 'Both costs', kind: 'derived', expr: '[gross_cost] + [copy_cost]' }));
  for (const as of [ADMIN, MKT]) no(await metric({ dept: as === MKT ? 'marketing' : '', id: 'swapped', name: 'Swapped', kind: 'derived', expr: '[copy_cost] + [gross_cost]' }, as), /identical to the company metric both_costs/);
  ok(await metric({ id: 'cost_gap', name: 'Cost gap', kind: 'derived', expr: '[gross_cost] - [copy_cost]' })); ok(await metric({ id: 'cost_gap_back', name: 'Cost gap back', kind: 'derived', expr: '[copy_cost] - [gross_cost]' }));
  for (const x of ['cost_gap_back', 'cost_gap', 'both_costs', 'copy_cost', 'orders_all', 'gross_cost']) ok(await post('/_metrics/drop', { ref: x }));
});

test('a definition is kept whole or refused with a sentence', async () => {
  const sql = (o) => metric(Object.assign({ id: 'long_one', name: 'Long one', kind: 'sql', expr: 'SUM(sales.cost)' }, o)), onModel = (filters) => metric({ id: 'long_one', name: 'Long one', kind: 'model', model: model.id, expr: 'SUM([Cost])', filters });
  no(await sql({ expr: `SUM(${'sales.cost + '.repeat(160)}0)` }), /longer than 2,000 characters/); no(await sql({ rows: ['x'.repeat(301)] }), /longer than 300 characters/); no(await sql({ rows: Array.from({ length: 11 }, (_, i) => `c${i} > 0`) }), /at most 10 conditions/);
  no(await onModel(Array(11).fill({ col: 'Status', op: 'notnull' })), /at most 10 conditions/); no(await onModel([{ col: 'Status', op: 'in', values: Array.from({ length: 101 }, (_, i) => 'v' + i) }]), /at most 100 values/); no(await onModel([{ col: 'Status', op: 'in', values: ['x'.repeat(201)] }]), /longer than 200 characters/);
  for (const expr of ['[net_revenue] +', '[net_revenue', '[net_revenue] ** 2', '([net_revenue]']) no(await metric({ id: 'long_one', name: 'Long one', kind: 'derived', expr }), /./);
  no(await metric({ id: 'long_one', name: 'Long one', kind: 'derived', expr: '[constructor] * 2' }), /not found in the catalog/); assert.equal((await call('/_metrics/get?ref=constructor')).status, 422); no(await metric({ dept: 'constructor', id: 'a', name: 'A', kind: 'sql', expr: 'SUM(a.b)' }), /Department not found/);
});

test('values: every number with its own rows, then combined', async () => {
  const q = ok(await post('/_metrics/query', { metrics: ['net_revenue', 'marketing.campaigns', 'marketing.per_campaign'], by: ['store'] }));
  assert.deepEqual(q.rows.sort((a, b) => (a[0] < b[0] ? -1 : 1)), [['S1', 300, 4, 75], ['S2', 140, 6, 140 / 6]]);
  no(await post('/_metrics/query', { metrics: ['marketing.all_sales'] }), /compared with reports but not calculated/);
});

test('a report that follows the catalog is published; its page explains the number and tables say who reads them', async () => {
  await upload('sales', pkg());
  const p = ok(await call('/_reportsources/publish?id=sales'));
  assert.deepEqual(p.metrics, []); assert.deepEqual(p.checks, []);
  // a number built on two others that keep the same rows equals one query with that condition
  ok(await metric({ id: 'cost', name: 'Cost', kind: 'sql', expr: 'SUM(sales.cost)', rows: ["status = 'done'"] })); ok(await post('/_metrics/certify', { ref: 'cost', n: 1 }));
  ok(await metric({ id: 'cost_share', name: 'Cost share', kind: 'derived', expr: '[cost] / [net_revenue]' })); ok(await post('/_metrics/certify', { ref: 'cost_share', n: 1 }));
  const two = MODEL(); two.metrics.push({ id: 'share', name: 'Cost share', formula: 'SUM([cost]) / SUM([rev])', metric: 'cost_share@1' });
  await upload('share', pkg({ model: two, trend: "SELECT f.month, SUM(f.amount) AS rev, SUM(f.cost) AS cost FROM sales f WHERE f.status = 'done' GROUP BY f.month" }));
  assert.deepEqual(ok(await call('/_reportsources/publish?id=share')).metrics, []); assert.equal(p.described, true); assert.deepEqual(p.personal, []);
  ok(await post('/_pkg_activate', { id: 'sales' })); await ready('sales');
  const html = (await call('/r/sales')).text;
  assert.match(html, /id="dixi-model">/); assert.match(html, /Finished sales/); assert.doesNotMatch(html.slice(html.indexOf('id="dixi-model">'), html.indexOf('</script>', html.indexOf('id="dixi-model">'))), /amount|sales f/);
  const d = ok(await call('/_reportsources?id=sales'));
  assert.equal(d.model.metrics[0].calculated, true); assert.equal(d.model.metrics[0].source[0].text, 'SUM(sales.amount)'); assert.equal(d.catalog[0].state, 'ok');
  assert.deepEqual(d.model.breakdowns.find((x) => x.col === 'store').on, ['Stores']);
  const t = ok(await call('/_tables')).tables.find((x) => x.key === 'sales' || x.key.endsWith('.sales'));
  assert.deepEqual(t.reports.map((r) => [r.id, r.queries]), [['sales', ['trend', 'stores']]]); assert.ok(t.reports[0].cols.includes('amount')); assert.deepEqual(t.models.map((x) => x.name), ['Sales model']);
  assert.equal((await call('/_tables', { as: VIEWER })).status, 403);
  assert.equal(ok(await call('/_metrics/get?ref=net_revenue')).reports[0].state, 'ok');
});

test('another calculation under a certified name: not published without a reason', async () => {
  const wrong = pkg({ trend: "SELECT f.month, SUM(f.cost) AS rev FROM sales f WHERE f.status = 'done' GROUP BY f.month", stores: "SELECT f.store, SUM(f.cost) AS rev FROM sales f WHERE f.status = 'done' GROUP BY f.store" });
  await upload('sales', wrong);
  const p = ok(await call('/_reportsources/publish?id=sales'));
  assert.equal(p.metrics[0].state, 'differs'); assert.equal(p.metrics[0].block, true); assert.ok(ok(await call('/_draft_review?id=sales')).changes.some((c) => c.kind === 'source' && c.to === 'SUM(sales.cost)'));
  const r = await post('/_pkg_activate', { id: 'sales' }); assert.equal(r.status, 409); assert.equal(r.json.metrics[0].ref, 'net_revenue');
  const m = MODEL(); delete m.metrics[0].metric;                          // no link, but the name says the same
  await upload('sales', Object.assign({}, wrong, { files: wrong.files.map((f) => (f.path === 'spec.json' ? pkg({ model: m }).files[0] : f)) }));
  assert.equal(ok(await call('/_reportsources/publish?id=sales')).metrics[0].state, 'name');
  const keep = MODEL(); keep.scope = []; keep.metrics[0].name = 'All sales value'; keep.metrics[0].differs = 'Cancelled sales are counted';
  await upload('sales', pkg({ model: keep, trend: 'SELECT f.month, SUM(f.amount) AS rev FROM sales f GROUP BY f.month', stores: 'SELECT f.store, SUM(f.amount) AS rev FROM sales f GROUP BY f.store' }));
  assert.deepEqual(ok(await call('/_reportsources/publish?id=sales')).metrics.map((x) => [x.state, x.block]), [['variant', false]], 'it says how it differs, under its own name');
  await upload('sales', wrong);
  assert.equal((await post('/_pkg_activate', { id: 'sales', metricsReason: 'no' })).status, 409);
  ok(await post('/_pkg_activate', { id: 'sales', metricsReason: 'trial for one week' })); await ready('sales');
  const l = ok(await call('/_metrics/list')); assert.equal(l.log[0].reason, 'trial for one week');
});

test('personal data is asked about once; two totals that differ are shown before Publish', async () => {
  const p = pkg({ model: Object.assign(MODEL(), { metrics: [Object.assign(MODEL().metrics[0], { name: 'Sales total', metric: undefined })] }), stores: "SELECT f.store AS store_phone, SUM(f.amount) AS rev FROM sales f WHERE f.status = 'done' AND f.store <> 'S2' GROUP BY f.store" });
  await upload('sales', p);
  const x = ok(await call('/_reportsources/publish?id=sales'));
  assert.deepEqual(x.personal, ['store_phone']); assert.ok(x.checks.some((c) => c.kind === 'total' && /does not reconcile/.test(c.title)), JSON.stringify(x.checks));
  const r = await post('/_pkg_activate', { id: 'sales' }); assert.equal(r.status, 409); assert.deepEqual(r.json.personal, ['store_phone']);
  ok(await post('/_pkg_activate', { id: 'sales', personalOk: true })); await ready('sales');
  let d = ok(await call('/_reportsources?id=sales')); const i = d.checks.issues.find((y) => y.kind === 'total'); assert.ok(i, 'it stays in view after Publish');
  assert.ok((await call('/_cockpit')).json.reports.find((y) => y.id === 'sales').look.length);
  no(await post('/_reportsources/accept', { id: 'sales', code: i.code, reason: 'ok' }), /Enter a reason/);
  d = ok(await post('/_reportsources/accept', { id: 'sales', code: i.code, reason: 'store S2 is listed elsewhere' }));
  assert.equal(d.checks.issues.length, 0); assert.equal(d.checks.accepted[0].reason, 'store S2 is listed elsewhere');
  const v = d && ok(await call('/_reportsources/diff?id=sales&v=v2')); assert.equal(v.to, 'v1'); assert.ok(v.changes.some((c) => c.kind === 'source'));
});

test('a new version of a definition: reports keep theirs and are told; two departments with one number', async () => {
  const m = ok(await metric({ ref: 'net_revenue', kind: 'model', model: model.id, expr: 'SUM([Amount]) - SUM([Cost])', filters: [{ col: 'Status', op: 'in', values: ['done'] }], note: 'cost is taken off' }));
  assert.equal(m.version, 1); assert.equal(m.pending, true);
  const c = ok(await post('/_metrics/certify', { ref: 'net_revenue', n: 2 })); assert.deepEqual(c.versions.map((x) => x.status), ['certified', 'earlier']);
  await upload('second', pkg());
  assert.equal(ok(await call('/_reportsources/publish?id=second')).metrics[0].state, 'newer');
  ok(await post('/_metrics/dept', { id: 'sales_dept', name: 'Sales' }));
  ok(await metric({ dept: 'sales_dept', id: 'order_count', name: 'Order count', kind: 'model', model: model.id, expr: 'SUM([Orders])' }));
  assert.ok(ok(await call('/_metrics/list')).conflicts.some((x) => x.kind === 'promote'));
  const g = ok(await post('/_metrics/promote', { ref: 'marketing.campaigns', id: 'campaign_orders' })); assert.equal(g.status, 'certified'); assert.equal(g.dept, '');
  assert.equal(ok(await call('/_metrics/get?ref=marketing.campaigns')).replacedBy, 'campaign_orders');
  assert.deepEqual(ok(await post('/_metrics/query', { metrics: ['marketing.per_campaign'], by: [] })).rows.length, 1, 'numbers built on it still work');
});

test('an AI looks up, proposes and compares, and never certifies', async () => {
  const tk = ok(await post('/_mcp_tokens', { name: 'test', scope: 'edit', days: 1 }));
  const tool = async (name, args) => { const r = await call('/mcp', { method: 'POST', as: '', body: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, headers: { authorization: 'Bearer ' + tk.token, accept: 'application/json' } }); const x = r.json && r.json.result; assert.ok(x, r.text.slice(0, 400)); return { bad: !!x.isError, text: x.content[0].text, json: (() => { try { return JSON.parse(x.content[0].text); } catch (e) { return null; } })() }; };
  const l = await tool('list_metrics', { search: 'doanh thu' }); assert.deepEqual(l.json.metrics.map((x) => x.metric), ['net_revenue@2']);
  const q = await tool('metric_sql', { metrics: ['net_revenue'], by: ['store'] }); assert.match(q.json.sql, /SUM\("amount"\)/); assert.match(q.json.formulas[0].formula, /SUM\(\[amount\]\) - SUM\(\[cost\]\)/);
  ok(await metric({ id: 'mid_amount', name: 'Median amount', kind: 'model', model: model.id, expr: 'MEDIAN([Amount])' })); ok(await post('/_metrics/certify', { ref: 'mid_amount', n: 1 }));
  const mid = await tool('metric_sql', { metrics: ['mid_amount'], by: ['store'] }); assert.ok(mid.bad); assert.match(mid.text, /cannot be calculated again from grouped rows/); assert.equal((await tool('query_metrics', { metrics: ['mid_amount'], by: ['store'] })).bad, false);
  const c = await tool('check_metrics', { files: pkg({ trend: "SELECT f.month, SUM(f.orders) AS rev FROM sales f WHERE f.status = 'done' GROUP BY f.month" }).files });
  assert.match(c.text, /blocks_publishing/); assert.match(c.text, /Do not choose for them/);
  const p = await tool('propose_metric', { short_name: 'margin', name: 'Margin', kind: 'sql', formula: 'SUM(sales.amount) - SUM(sales.cost)', conditions: ["status = 'all'"] }); assert.equal(p.json.status, 'draft', p.text);
  assert.equal((await tool('get_metric', { metric: 'margin' })).json.status, 'draft');
  const t = await call('/mcp', { method: 'POST', as: '', body: { jsonrpc: '2.0', id: 1, method: 'tools/list' }, headers: { authorization: 'Bearer ' + tk.token, accept: 'application/json' } }); assert.doesNotMatch(t.text, /"certify/);
  // the charts: a list for a question, everything about one, and no second tool
  const names = JSON.parse(t.text.slice(t.text.indexOf('{'))).result.tools.map((x) => x.name); assert.ok(names.includes('search_charts')); assert.ok(!names.includes('chart_library'));
  const found = await tool('search_charts', { query: 'share of sales by region' }); assert.ok(found.json.charts.some((x) => x.id === 'donut'), found.text); assert.equal(found.json.groups.length, 9);
  const one = await tool('search_charts', { id: 'pareto' }); assert.equal(one.json.chart.block.chart, 'pareto'); assert.equal(one.json.chart.example_rows.length, 3); assert.match(one.json.how, /never use them as numbers/);
  assert.match((await tool('search_charts', { id: 'candlestick' })).text, /No chart «candlestick»/); assert.match((await tool('search_charts', { group: 'Pie' })).text, /Groups: Single value, Compare/);
  const d = await tool('get_data_model', { report: 'sales' }); assert.equal(d.json.numbers.metrics[0].name, 'Sales total'); assert.equal(d.json.tables[0].name, 'sales');
});
