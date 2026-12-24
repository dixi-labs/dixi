// The Data tab of a report (sources.js): tables and joins read from the package, join keys asked at the source while the
// preview is built, a repeated key confirmed before Publish, and nobody but editors sees where the data comes from.
// Through the real server, Data entry tables and the child process.
//
//   cd app && node --test test/sources.test.js
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const { definitions } = require('../reports/sources.js');

const APP = path.join(__dirname, '..');
const SECRET = 'test-proxy-secret-sources-' + process.pid;
const ADMIN = 'admin@example.com', EDITOR = 'editor@example.com', VIEWER = 'viewer@example.com', OTHER = 'other@example.com';
let PORT = 0, child = null, work = '', logs = '';

const { freePort } = require('./lib/port.js');
async function call(pathname, { as = ADMIN, method = 'GET', body, raw } = {}) {
  const headers = { 'x-dixi-proxy-secret': SECRET, 'x-remote-user': as };
  if (body !== undefined) headers['content-type'] = 'application/json';
  const r = await fetch(`http://127.0.0.1:${PORT}${pathname}`, { method, headers, body: raw || (body === undefined ? undefined : JSON.stringify(body)), redirect: 'manual' });
  const text = await r.text();
  let json = null; try { json = JSON.parse(text); } catch (e) { /* not JSON */ }
  return { status: r.status, text, json };
}
const post = (p, body, as) => call(p, { method: 'POST', body, as });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function table(code, columns, csv) {
  const s = await post('/_datasets/save', { isNew: true, code, name: code, mode: 'replace', columns });
  assert.equal(s.status, 200, s.text);
  await fill(code, csv);
}
async function fill(code, csv) {
  const c = await post('/_datasets/check', { code, fileName: code + '.csv', b64: Buffer.from(csv).toString('base64') });
  assert.equal(c.json && c.json.ok, true, c.text);
  assert.equal((await post('/_datasets/commit', { token: c.json.token })).status, 200);
}
const S = (name) => ({ name, type: 'STRING' }), N = (name) => ({ name, type: 'NUMBER' });
const PAGE = `<!doctype html><html><head><title>t</title></head><body><script>
var LAYOUT = [
  { id: 'k', chart: 'kpi', w: 3, title: 'Revenue', def: 'SUM(revenue) in the report month. It\\'s net of returns.' },
  { id: 't', chart: 'table', title: "Stores", sub: 'x', def: "One row per store." }
];
async function ingestInlineGz(list) { document.title = String(list.length); }
</script></body></html>`;
const PKG = {
  note: 'first version of the sales report', title: 'Sales by store',
  files: [
    { path: 'spec.json', content: JSON.stringify({ title: 'Sales by store', builder: 'builder/report.html', queries: [
      { label: 'trend', connection: 'dixi', file: 'queries/trend.sql' }, { label: 'stores', connection: 'dixi', file: 'queries/stores.sql' }, { label: 'mix', connection: 'dixi', file: 'queries/mix.sql' }] }) },
    { path: 'queries/trend.sql', content: 'SELECT f.day, s.region, SUM(f.revenue) AS revenue FROM sales f LEFT JOIN stores s ON f.store = s.store GROUP BY f.day, s.region' },
    { path: 'queries/stores.sql', content: '-- one row per store\nSELECT s.store, SUM(f.revenue) AS revenue FROM sales f JOIN stores s ON f.store = s.store GROUP BY s.store' },
    { path: 'queries/mix.sql', content: 'SELECT k.category, SUM(f.revenue) AS revenue FROM sales f JOIN skus k ON f.sku = k.sku GROUP BY k.category' },
    { path: 'builder/report.html', content: PAGE },
  ],
};
async function upload(id, pkg) {
  const raw = Buffer.from(JSON.stringify(pkg)), gz = zlib.gzipSync(raw);
  const r = await call(`/_upload_pkg?id=${id}&seq=1&total=1&sha256=${crypto.createHash('sha256').update(raw).digest('hex')}`, { method: 'POST', raw: gz });
  assert.equal(r.status, 200, r.text);
  let ph = '';
  for (let i = 0; i < 300 && !['san-sang', 'loi'].includes(ph); i++) { await sleep(200); ph = ((await call('/_status')).json[id + '-preview'] || {}).phase || ''; }
  assert.equal(ph, 'san-sang', 'the preview did not build:\n' + logs.slice(-4000));
}
async function sources(id, as) {
  let r;
  for (let i = 0; i < 60; i++) { r = await call('/_reportsources?id=' + id, { as }); if (!r.json || !r.json.checking) return r; await sleep(200); }
  return r;
}
const join = (d, one) => d.joins.find((j) => j.one === one);

test.before(async () => {
  work = fs.mkdtempSync(path.join(os.tmpdir(), 'dixi-sources-'));
  PORT = await freePort();
  const env = Object.assign({}, process.env, {
    PORT: String(PORT), DIXI_BIND: '127.0.0.1', WORK_DIR: work, DATA_DIR: path.join(work, '_data'),
    DIXI_PROXY_SECRET: SECRET, ADMIN_EMAILS: ADMIN, DIXI_SECRET_KEY: 'k'.repeat(44), NODE_ENV: 'test',
  });
  child = spawn(process.execPath, ['-r', './dixi-auth.js', 'server.js'], { cwd: APP, env, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.on('data', (b) => { logs += b; }); child.stderr.on('data', (b) => { logs += b; });
  for (let i = 0; i < 600; i++) {
    try { const r = await fetch(`http://127.0.0.1:${PORT}/healthz`); if (r.ok) break; } catch (e) { /* not up yet */ }
    if (child.exitCode !== null) throw new Error('Dixi did not start:\n' + logs.slice(-3000));
    await sleep(100);
  }
  await table('sales', [S('day'), S('store'), S('sku'), N('revenue')], 'day,store,sku,revenue\n2026-12-01,N1,A,100\n2026-12-01,S1,B,50\n2026-12-02,X9,A,30\n');
  await table('stores', [S('store'), S('region')], 'store,region\nN1,North\nS1,South\n');
  await table('skus', [S('sku'), S('category')], 'sku,category\nA,Milk\nA,Dairy\nB,Juice\n');
  await upload('salesrep', PKG);
});
test.after(() => { if (child) child.kill(); try { fs.rmSync(work, { recursive: true, force: true }); } catch (e) { /* ignore */ } });

test('definitions: title and text of each chart, whatever the quotes', () => {
  assert.deepEqual(definitions(PAGE), [{ title: 'Revenue', def: "SUM(revenue) in the report month. It's net of returns." }, { title: 'Stores', def: 'One row per store.' }]);
  assert.deepEqual(definitions('var x = { def: "no title here" }; { title: "other" }'), []);
});

test('a preview shows its tables and joins, and the source has already been asked about the keys', async () => {
  const r = await sources('salesrep-preview');
  assert.equal(r.status, 200, r.text);
  const d = r.json;
  assert.deepEqual(d.tables.map((t) => t.name).sort(), ['sales', 'skus', 'stores']);
  const s = join(d, 'stores'), k = join(d, 'skus');
  assert.deepEqual([s.many, s.state, s.keeps, s.drops], ['sales', 'ok', ['trend'], ['stores']]);
  assert.deepEqual([k.many, k.state, k.examples], ['sales', 'dup', ['A']], 'sku «A» is twice in skus and twice in sales');
  const q = d.queries.find((x) => x.label === 'stores');
  assert.deepEqual([q.grain, q.rows, q.columns, q.connectionType], [['store'], 2, ['store', 'revenue'], 'Dixi tables']);
  assert.match(q.text, /^-- one row per store/);
  assert.equal(typeof q.seconds, 'number');
  assert.equal(d.defs.length, 2);
});

test('publishing with a key that repeats on both sides needs a person to say so', async () => {
  const ask = await call('/_reportsources/publish?id=salesrep');
  assert.deepEqual(ask.json.joins, [{ one: 'skus', many: 'sales', key: 'sku', examples: ['A'] }]);
  const no = await post('/_pkg_activate', { id: 'salesrep' });
  assert.equal(no.status, 409, no.text);
  assert.match(no.json.error, /sku has duplicate values in skus/);
  const yes = await post('/_pkg_activate', { id: 'salesrep', joinsOk: true });
  assert.equal(yes.status, 200, yes.text);
  const d = (await sources('salesrep')).json;
  assert.equal(join(d, 'stores').state, 'ok', 'the answers travel with the published report');
  assert.equal(d.queries.find((x) => x.label === 'trend').rows, 3);
});

test('who may look: editors, not viewers, not people without access', async () => {
  const c = (await call('/_cockpit')).json.reports.find((x) => x.id === 'salesrep');
  const grants = c.quyen.concat([{ kieu: 'nguoi', id: EDITOR, vai: 'sua', den: '' }, { kieu: 'nguoi', id: VIEWER, vai: 'xem', den: '' }]);
  const g = await post('/_grants', { id: 'salesrep', ds: grants, v: c.quyenV });
  assert.equal(g.status, 200, g.text);
  assert.equal((await call('/_reportsources?id=salesrep', { as: EDITOR })).status, 200);
  assert.equal((await call('/_datamodel?id=salesrep', { as: EDITOR })).status, 200);
  for (const u of ['/_reportsources?id=salesrep', '/_datamodel?id=salesrep']) {
    const v = await call(u, { as: VIEWER });
    assert.equal(v.status, 403, u); assert.doesNotMatch(v.text, /stores|LEFT JOIN/);
  }
  assert.equal((await post('/_reportsources/check', { id: 'salesrep' }, VIEWER)).status, 403);
  assert.equal((await call('/_reportsources?id=salesrep', { as: OTHER })).status, 404);
  assert.equal((await call('/_reportsources?id=nothing')).status, 404);
});

test('the first rows of a dataset come from the report file, for editors only', async () => {
  const u = '/_reportsources/rows?id=salesrep&dataset=';
  const r = await call(u + 'stores', { as: EDITOR });
  assert.equal(r.status, 200, r.text);
  assert.deepEqual([r.json.sets.length, r.json.sets[0].columns, r.json.sets[0].total, r.json.sets[0].rows.length], [1, ['store', 'revenue'], 2, 2]);
  assert.equal((await call(u + 'nothing', { as: EDITOR })).status, 404);
  assert.equal((await call(u + 'stores&period=2001-01-01', { as: EDITOR })).status, 404, 'a period that was never built');
  assert.equal((await call(u + 'stores&period=../../x', { as: EDITOR })).status, 404);
  for (const [who, code] of [[VIEWER, 403], [OTHER, 404]]) { const v = await call(u + 'stores', { as: who }); assert.equal(v.status, code); assert.doesNotMatch(v.text, /columns/); }
});

test('asking again after the source is fixed clears the warning; a good package publishes without questions', async () => {
  await fill('skus', 'sku,category\nA,Milk\nB,Juice\n');
  const r = await post('/_reportsources/check', { id: 'salesrep' }, EDITOR);
  assert.equal(r.status, 200, r.text);
  assert.equal(join(r.json, 'skus').state, 'ok');
  await upload('salesrep', Object.assign({}, PKG, { note: 'same queries, second version' }));
  assert.deepEqual((await call('/_reportsources/publish?id=salesrep')).json.joins, []);
  assert.equal((await post('/_pkg_activate', { id: 'salesrep' })).status, 200);
});

test('a key is checked on the dates the report reads, not on the whole table', async () => {
  const today = new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10);
  await table('prices', [S('sku'), S('day'), N('price')], `sku,day,price\nA,${today},1\nA,${today},2\nB,${today},3\nB,2001-01-01,4\n`);
  await fill('sales', `day,store,sku,revenue\n${today},N1,A,1\n${today},S1,A,2\n${today},N1,B,3\n${today},S1,B,4\n`);
  const sql = `SELECT f.sku, SUM(f.revenue * p.price) AS value FROM sales f JOIN prices p ON f.sku = p.sku AND p.day >= '{{from_date}}' AND p.day < '{{to_date}}' GROUP BY f.sku`;
  await upload('valued', { note: 'prices of the last twelve months', title: 'Valued sales', files: [
    { path: 'spec.json', content: JSON.stringify({ title: 'Valued sales', builder: 'builder/report.html', period: { window: '12_months' }, queries: [{ label: 'v', connection: 'dixi', file: 'queries/v.sql' }] }) },
    { path: 'queries/v.sql', content: sql }, { path: 'builder/report.html', content: PAGE }] });
  const j = join((await sources('valued-preview')).json, 'prices');
  assert.deepEqual([j.state, j.examples], ['dup', ['A']], 'B repeats only in 2001, which this report does not read');
  assert.equal((await post('/_pkg_activate', { id: 'valued', periodOk: true })).json.joins.length, 1, 'ticking the dates does not answer for the joins');
  assert.equal((await post('/_pkg_activate', { id: 'valued', joinsOk: true })).json.needPeriod, true);
  assert.equal((await post('/_pkg_activate', { id: 'valued', joinsOk: true, periodOk: true })).status, 200);
});

test('Connections: a report and its draft count once, with the title', async () => {
  const d = (await call('/_connections')).json, ids = d.dixiReports.map((r) => r.id.replace(/-preview$/, ''));
  assert.equal(new Set(ids).size, ids.length, ids.join());
  const r = d.dixiReports.find((x) => /^salesrep/.test(x.id));
  assert.ok(r && r.title && r.draft === /-preview$/.test(r.id), JSON.stringify(d.dixiReports));
});

test('Usage: opening a report counts, a live page loading itself again does not', async () => {
  const id = 'salesrep', views = async () => ((await call('/_usage?days=7')).json.reports.find((r) => r.id === 'salesrep') || {}).opens || 0;
  const a = await views();
  assert.equal((await call(`/r/${id}`)).status, 200); await sleep(100);
  assert.equal(await views(), a + 1);
  assert.equal((await call(`/r/${id}?frame=1&v=5`)).status, 200); await sleep(100);
  assert.equal(await views(), a + 1);
});

test('Usage: the refreshes of a period', async () => {
  const r = (await call('/_usage?days=7')).json.runs;
  assert.equal(r.daily.length, 7); assert.equal(r.reports.reduce((n, x) => n + x.runs, 0), r.runs);
  assert.ok(r.reports.every((x) => !/-preview$/.test(x.id) && x.title));
});

test('a column a report reads: asked before it is removed, and an empty metric is reported from the first run', async () => {
  const cols = [S('day'), S('store'), N('amount')];
  await table('takings', cols, 'day,store,amount\n2026-12-01,N1,100\n2026-12-01,S1,50\n');
  const files = [
    { path: 'spec.json', content: JSON.stringify({ title: 'Takings', builder: 'builder/report.html', queries: [{ label: 'by_store', connection: 'dixi', file: 'queries/by_store.sql' }] }) },
    { path: 'queries/by_store.sql', content: 'SELECT store, SUM(amount) AS total FROM takings GROUP BY store' }, { path: 'builder/report.html', content: PAGE }];
  await upload('takings-rep', { note: 'takings by store, for the test', title: 'Takings', files });
  assert.equal((await post('/_pkg_activate', { id: 'takings-rep', periodOk: true })).status, 200);
  const look = async () => (await call('/_cockpit')).json.reports.find((x) => x.id === 'takings-rep').look;
  assert.deepEqual(await look(), []);

  // Renamed: «amount» goes, «takings_amount» comes.
  const next = { code: 'takings', name: 'takings', mode: 'replace', columns: [S('day'), S('store'), N('takings_amount')] };
  const ask = await post('/_datasets/save', next);
  assert.equal(ask.status, 409, ask.text); assert.equal(ask.json.needColumns, true);
  assert.deepEqual(ask.json.columns, ['amount']); assert.deepEqual(ask.json.usedBy.map((x) => [x.kind, x.id]), [['report', 'takings-rep']]);
  assert.match(ask.json.error, /"amount" is used by .*Takings/);
  assert.equal((await call('/_datasets')).json.items.find((x) => x.code === 'takings').columns[2].name, 'amount', 'nothing was saved');
  // A column no report reads goes without a question.
  assert.equal((await post('/_datasets/save', Object.assign({}, next, { columns: [S('store'), N('amount')] })).then((r) => r.text)), '{"ok":true}');
  assert.equal((await post('/_datasets/save', Object.assign({}, next, { columnsOk: true }))).status, 200);

  await fill('takings', 'day,store,takings_amount\n2026-12-02,N1,70\n2026-12-02,S1,30\n');
  assert.equal((await post('/_rebuild?id=takings-rep', { overwrite: true })).status < 300, true);
  let seen = [];
  for (let i = 0; i < 150 && !seen.length; i++) { await sleep(200); seen = await look(); }
  assert.deepEqual(seen, ['total has no values']);
  const health = JSON.stringify((await call('/_health/board')).json);
  assert.match(health, /total has no values/);
});
