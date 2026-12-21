// Models on several tables (the Explore design notes «multi-table models»): one fact table + dimension tables joined
// many-to-one. The compiler joins only the tables a question uses, keeps every fact row (LEFT JOIN), and the numbers
// match a hand count on real SQLite.
//
//   cd app && node --test test/joins.test.js
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const S = require('../query/sql.js');

const MODEL = {
  id: 'mj', name: 'Orders', source: { conn: 'dixi', kind: 'table', schema: 'main', table: 'orders' },
  joins: [
    { alias: 'store', label: 'Store', schema: 'main', table: 'stores', on: [{ fact: 'store_id', dim: 'store_id' }] },
    { alias: 'product', label: 'Product', schema: 'main', table: 'products', on: [{ fact: 'product_id', dim: 'product_id' }] },
  ],
  columns: [
    { name: 'order_date', label: 'Order date', type: 'date', role: 'dimension' },
    { name: 'store_id', label: 'Store ID', type: 'string', role: 'dimension' },
    { name: 'product_id', label: 'Product ID', type: 'string', role: 'dimension', hidden: true },
    { name: 'amount', label: 'Amount', type: 'number', role: 'measure', agg: 'sum' },
    { name: 'qty', label: 'Quantity', type: 'number', role: 'measure', agg: 'sum' },
    { name: 'store__store_id', t: 'store', src: 'store_id', label: 'Store · Store ID', type: 'string', role: 'dimension', hidden: true },
    { name: 'store__name', t: 'store', src: 'name', label: 'Store · Name', type: 'string', role: 'dimension' },
    { name: 'store__region', t: 'store', src: 'region', label: 'Store · Region', type: 'string', role: 'dimension' },
    { name: 'store__opened', t: 'store', src: 'opened', label: 'Store · Opened', type: 'date', role: 'dimension' },
    { name: 'store__manager_phone', t: 'store', src: 'manager_phone', label: 'Store · Manager phone', type: 'string', role: 'dimension', hidden: true },
    { name: 'product__category', t: 'product', src: 'category', label: 'Product · Category', type: 'string', role: 'dimension' },
    { name: 'product__cost', t: 'product', src: 'cost', label: 'Product · Unit cost', type: 'number', role: 'measure', agg: 'avg' },
  ],
  calcs: [{ name: 'Average order', expr: 'SUM([Amount]) / COUNT([Store · Name])', status: 'approved' }],
};
const STORES = [['S1', 'Harbor', 'North', '2024-03-01', '0901'], ['S2', 'Lane', 'North', '2025-07-15', '0902'], ['S3', 'Market', "O'Brien Hill", '2023-01-10', '0903']];
const PRODUCTS = [['P1', 'Milk', 10], ['P2', 'Yogurt', 4], ['P3', 'Juice', 7]];
const ORDERS = [];
for (let i = 0; i < 240; i++) {
  // S9 is in no store row: the LEFT JOIN must keep these orders (Region «(empty)»), not drop them.
  ORDERS.push([`2026-${String(1 + (i % 6)).padStart(2, '0')}-${String(1 + (i % 27)).padStart(2, '0')}`, ['S1', 'S2', 'S3', 'S9'][i % 4], ['P1', 'P2', 'P3'][i % 3], 1 + (i % 5), 10 * (1 + (i % 7))]);
}
function db() {
  const { DatabaseSync } = require('node:sqlite');
  const d = new DatabaseSync(':memory:');
  d.exec('CREATE TABLE "orders" (order_date TEXT, store_id TEXT, product_id TEXT, qty REAL, amount REAL)');
  d.exec('CREATE TABLE "stores" (store_id TEXT, name TEXT, region TEXT, opened TEXT, manager_phone TEXT)');
  d.exec('CREATE TABLE "products" (product_id TEXT, category TEXT, cost REAL)');
  const o = d.prepare('INSERT INTO "orders" VALUES (?, ?, ?, ?, ?)'), s = d.prepare('INSERT INTO "stores" VALUES (?, ?, ?, ?, ?)'), p = d.prepare('INSERT INTO "products" VALUES (?, ?, ?)');
  ORDERS.forEach((r) => o.run(...r)); STORES.forEach((r) => s.run(...r)); PRODUCTS.forEach((r) => p.run(...r));
  return d;
}
const run = (d, spec, opts) => { const c = S.compileView('dixi', {}, MODEL, spec, opts || {}); return { c, rows: d.prepare(c.sql).all().map((r) => Object.values(r)) }; };
const store = (id) => STORES.find((s) => s[0] === id);
const sumBy = (key) => { const m = new Map(); for (const o of ORDERS) { const k = key(o); m.set(k, (m.get(k) || 0) + o[4]); } return m; };

test('a question on fact columns only joins nothing', () => {
  const d = db(), { c, rows } = run(d, { dims: [{ col: 'store_id' }], measures: [{ col: 'amount', fn: 'sum' }] });
  assert.doesNotMatch(c.sql, /JOIN/);
  assert.match(c.sql, /FROM "orders" f /);
  const want = sumBy((o) => o[1]);
  assert.equal(rows.length, want.size);
  for (const [k, v] of rows) assert.equal(v, want.get(k));
});

test('a dimension column joins its table only, LEFT JOIN keeps unmatched orders', () => {
  const d = db(), { c, rows } = run(d, { dims: [{ col: 'store__region' }], measures: [{ col: 'amount', fn: 'sum' }, { fn: 'count' }] });
  assert.match(c.sql, /LEFT JOIN "stores" "store" ON f\."store_id" = "store"\."store_id"/);
  assert.doesNotMatch(c.sql, /"products"/);
  const want = sumBy((o) => (store(o[1]) ? store(o[1])[2] : null));
  assert.equal(rows.length, want.size);
  for (const [k, v, n] of rows) { assert.equal(v, want.get(k)); assert.ok(n > 0); }
  // Every order counted exactly once: the total over regions equals the fact table's total.
  assert.equal(rows.reduce((s, r) => s + r[1], 0), ORDERS.reduce((s, o) => s + o[4], 0));
  assert.equal(rows.reduce((s, r) => s + r[2], 0), ORDERS.length);
});

test('two dimension tables in one view; label names work as field names', () => {
  const d = db(), { c, rows } = run(d, { dims: [{ col: 'Store · Region' }, { col: 'Product · Category' }], measures: [{ col: 'Quantity', fn: 'sum' }] });
  assert.match(c.sql, /LEFT JOIN "stores"/); assert.match(c.sql, /LEFT JOIN "products"/);
  const want = new Map();
  for (const o of ORDERS) { const k = JSON.stringify([store(o[1]) ? store(o[1])[2] : null, PRODUCTS.find((p) => p[0] === o[2])[1]]); want.set(k, (want.get(k) || 0) + o[3]); }
  assert.equal(rows.length, want.size);
  for (const r of rows) assert.equal(r[2], want.get(JSON.stringify([r[0], r[1]])));
});

test('filters, date levels and measures on dimension columns', () => {
  const d = db();
  const a = run(d, { dims: [{ col: 'order_date', level: 'month' }], measures: [{ col: 'amount', fn: 'sum' }], filters: [{ col: 'store__region', op: 'in', values: ["O'Brien Hill"] }] });
  assert.match(a.c.sql, /"store"\."region" IN \('O''Brien Hill'\)/);
  const want = sumBy((o) => (o[1] === 'S3' ? o[0].slice(0, 7) + '-01' : 'x'));
  for (const [k, v] of a.rows) assert.equal(v, want.get(k));
  const b = run(d, { dims: [{ col: 'store__opened', level: 'year' }], measures: [{ col: 'store__name', fn: 'countd' }, { col: 'product__cost', fn: 'avg' }] });
  const yrs = Object.fromEntries(b.rows.map((r) => [r[0], r[1]]));
  assert.deepEqual(yrs, { null: 0, '2023-01-01': 1, '2024-01-01': 1, '2025-01-01': 1 });
});

test('a calculated field over a dimension column joins the table', () => {
  const d = db(), { c, rows } = run(d, { dims: [], measures: [{ calc: 'Average order' }] });
  assert.match(c.sql, /COUNT\("store"\."name"\)/); assert.match(c.sql, /LEFT JOIN "stores"/);
  const matched = ORDERS.filter((o) => store(o[1]));
  assert.ok(Math.abs(rows[0][0] - ORDERS.reduce((s, o) => s + o[4], 0) / matched.length) < 1e-9);
});

test('row-level security on a dimension column: always joined, only the asker’s rows', () => {
  const m = Object.assign({}, MODEL, { rls: { column: 'store__region' } });
  const d = db(), c = S.compileView('dixi', {}, m, { measures: [{ col: 'amount', fn: 'sum' }] }, { scope: ['North'] });
  assert.match(c.sql, /LEFT JOIN "stores" "store"/);
  assert.match(c.sql, /WHERE "store"\."region" IN \('North'\)/);
  const got = d.prepare(c.sql).all().map((r) => Object.values(r))[0][0];
  assert.equal(got, ORDERS.filter((o) => o[1] === 'S1' || o[1] === 'S2').reduce((s, o) => s + o[4], 0));
  const none = S.compileView('dixi', {}, m, { measures: [{ fn: 'count' }] }, { scope: [] });
  assert.equal(d.prepare(none.sql).all().map((r) => Object.values(r))[0][0], 0);
});

test('hidden dimension columns stay hidden; rows behind a view carry every visible column', () => {
  assert.throws(() => S.compileView('dixi', {}, MODEL, { dims: [{ col: 'store__manager_phone' }], measures: [{ fn: 'count' }] }, {}), /No field/);
  const d = db(), c = S.compileRows('dixi', {}, MODEL, { filters: [{ col: 'store__name', op: 'in', values: ['Lane'] }] }, {});
  assert.doesNotMatch(c.sql, /manager_phone/);
  assert.match(c.sql, /"store"\."name" AS "store__name"/);
  const rows = d.prepare(c.sql).all();
  assert.equal(rows.length, ORDERS.filter((o) => o[1] === 'S2').length);
  assert.equal(rows[0].store__region, 'North');
  assert.ok(!('store__manager_phone' in rows[0]));
});

test('values for a filter list on a dimension column', () => {
  const d = db(), c = S.compileValues('dixi', {}, MODEL, 'store__region', undefined, {});
  const vals = d.prepare(c.sql).all().map((r) => Object.values(r)[0]);
  assert.deepEqual(vals.sort(), [null, 'North', "O'Brien Hill"].sort());
});

test('a model without joins compiles exactly as before', () => {
  const plain = { id: 'p', name: 'P', source: { conn: 'dixi', kind: 'table', schema: 'main', table: 'orders' }, columns: MODEL.columns.filter((c) => !c.t), calcs: [] };
  const c = S.compileView('dixi', {}, plain, { dims: [{ col: 'store_id' }], measures: [{ col: 'amount', fn: 'sum' }] }, {});
  assert.equal(c.sql, 'SELECT "store_id" AS d0, SUM("amount") AS m0 FROM "orders" GROUP BY "store_id" ORDER BY "store_id" LIMIT 5001');
});

test('every dialect quotes the joined tables and columns', () => {
  const spec = { dims: [{ col: 'store__region' }], measures: [{ col: 'amount', fn: 'sum' }] };
  const bq = S.compileView('bigquery', { projectId: 'proj' }, MODEL, spec, {}).sql;
  assert.match(bq, /FROM `proj`\.`main`\.`orders` f LEFT JOIN `proj`\.`main`\.`stores` `store` ON f\.`store_id` = `store`\.`store_id`/);
  const ms = S.compileView('sqlserver', {}, MODEL, spec, {}).sql;
  assert.match(ms, /LEFT JOIN \[main\]\.\[stores\] \[store\] ON f\.\[store_id\] = \[store\]\.\[store_id\]/);
  const db2 = S.compileView('databricks', {}, Object.assign({}, MODEL, { source: { kind: 'table', schema: 'cat.sch', table: 'orders' }, joins: [Object.assign({}, MODEL.joins[0], { schema: 'cat.sch' })] }), spec, {}).sql;
  assert.match(db2, /FROM `cat`\.`sch`\.`orders` f LEFT JOIN `cat`\.`sch`\.`stores` `store`/);
  const sq = S.compileView('postgres', {}, Object.assign({}, MODEL, { source: { kind: 'sql', sql: 'SELECT * FROM orders;' } }), spec, {}).sql;
  assert.match(sq, /FROM \(SELECT \* FROM orders\) f LEFT JOIN "main"\."stores" "store"/);
});

// ── through the real server: Data entry tables, the key check, row-level security on a dimension column ──────────
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const APP = path.join(__dirname, '..');
const SECRET = 'test-proxy-secret-joins-' + process.pid;
const ADMIN = 'admin@example.com', MATE = 'mate@example.com';
let PORT = 0, child = null, work = '', logs = '';
const freePort = () => new Promise((ok, fail) => { const s = net.createServer(); s.unref(); s.on('error', fail); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });
async function call(pathname, { as = ADMIN, method = 'GET', body } = {}) {
  const headers = { 'x-dixi-proxy-secret': SECRET, 'x-remote-user': as };
  if (body !== undefined) headers['content-type'] = 'application/json';
  const r = await fetch(`http://127.0.0.1:${PORT}${pathname}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text(); let json = null; try { json = JSON.parse(text); } catch (e) { /* not JSON */ }
  return { status: r.status, text, json };
}
const post = (p, body, as) => call(p, { method: 'POST', body, as });
async function table(code, columns, csv) {
  const s = await post('/_datasets/save', { isNew: true, code, name: code, mode: 'replace', columns });
  assert.equal(s.status, 200, s.text);
  const c = await post('/_datasets/check', { code, fileName: code + '.csv', b64: Buffer.from(csv).toString('base64') });
  assert.equal(c.json && c.json.ok, true, c.text);
  assert.equal((await post('/_datasets/commit', { token: c.json.token })).status, 200);
}

test.before(async () => {
  work = fs.mkdtempSync(path.join(os.tmpdir(), 'dixi-joins-'));
  PORT = await freePort();
  const env = Object.assign({}, process.env, {
    PORT: String(PORT), DIXI_BIND: '127.0.0.1', WORK_DIR: work, DATA_DIR: path.join(work, '_data'),
    DIXI_PROXY_SECRET: SECRET, ADMIN_EMAILS: ADMIN, DIXI_GUEST_USER: 'guest', DIXI_SECRET_KEY: 'k'.repeat(44), NODE_ENV: 'test',
  });
  child = spawn(process.execPath, ['-r', './dixi-auth.js', 'server.js'], { cwd: APP, env, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.on('data', (b) => { logs += b; }); child.stderr.on('data', (b) => { logs += b; });
  for (let i = 0; i < 100; i++) {
    try { const r = await fetch(`http://127.0.0.1:${PORT}/healthz`); if (r.ok) break; } catch (e) { /* not up yet */ }
    if (child.exitCode !== null) throw new Error('Dixi did not start:\n' + logs.slice(-3000));
    await new Promise((r) => setTimeout(r, 100));
  }
  await table('orders', [{ name: 'order_date', type: 'STRING' }, { name: 'store_id', type: 'STRING' }, { name: 'amount', type: 'NUMBER' }],
    'order_date,store_id,amount\n2026-01-05,S1,100\n2026-02-10,S2,50\n2026-02-11,S3,30\n2026-03-01,S1,70\n2026-03-02,S9,5\n');
  await table('stores', [{ name: 'store_id', type: 'STRING' }, { name: 'store_name', type: 'STRING' }, { name: 'region', type: 'STRING' }, { name: 'manager_phone', type: 'STRING' }],
    'store_id,store_name,region,manager_phone\nS1,Harbor,North,0901\nS2,Lane,North,0902\nS3,Market,South,0903\n');
  await table('stores_dup', [{ name: 'store_id', type: 'STRING' }, { name: 'region', type: 'STRING' }],
    'store_id,region\nS1,North\nS1,South\nS2,North\n');
});
test.after(() => { if (child) child.kill(); try { fs.rmSync(work, { recursive: true, force: true }); } catch (e) { /* ignore */ } });

test('server: a model with a dimension table — key checked, fields named by table, RLS on a dimension column', async () => {
  const src = { conn: 'dixi', kind: 'table', schema: 'main', table: 'orders' };
  const bad = async (joins, re) => { const x = await post('/_models/save', { model: { name: 'X', source: src, joins } }); assert.equal(x.status, 422, x.text); assert.match(x.json.error, re); };
  await bad([{ table: 'stores_dup', on: [{ fact: 'store_id', dim: 'store_id' }] }], /not unique in "stores_dup"/);
  await bad([{ table: 'stores', on: [{ fact: 'amount', dim: 'store_id' }] }], /have different types/);
  await bad([{ table: 'stores', on: [{ fact: 'nope', dim: 'store_id' }] }], /fact table has no column/);
  await bad([{ table: 'stores', on: [] }], /select a key column/);
  await bad([{ table: 'orders', on: [{ fact: 'store_id', dim: 'store_id' }] }], /fact table itself/);

  const r = await post('/_models/save', { model: { name: 'Orders', source: src, joins: [{ table: 'stores', on: [{ fact: 'store_id', dim: 'store_id' }] }],
    build: [{ kieu: 'nguoi', id: MATE }], rls: { column: 'stores__region', rules: [{ kieu: 'nguoi', id: MATE, values: ['North'] }] } } });
  assert.equal(r.status, 200, r.text);
  const m = r.json.model, cols = Object.fromEntries(m.columns.map((c) => [c.name, c]));
  assert.equal(m.joins.length, 1); assert.equal(m.joins[0].alias, 'stores');
  assert.equal(cols.stores__region.label, 'Stores · Region');
  assert.equal(cols.stores__region.t, 'stores');
  assert.equal(cols.stores__store_id.hidden, true, 'the key of a dimension table is hidden by default');
  assert.equal(cols.stores__manager_phone.hidden, true, 'personal data of a dimension table is hidden by default');
  const id = m.id;

  const q = (spec, as) => post('/_models/query', { id, spec }, as);
  const a = await q({ dims: [{ col: 'stores__region' }], measures: [{ col: 'amount', fn: 'sum' }] });
  assert.equal(a.status, 200, a.text);
  assert.match(a.json.sql, /LEFT JOIN "stores" "stores"/);
  assert.deepEqual(Object.fromEntries(a.json.rows.map((x) => [x[0], Number(x[1])])), { null: 5, North: 220, South: 30 });
  // MATE sees North only — on every path.
  const b = await q({ measures: [{ col: 'amount', fn: 'sum' }] }, MATE);
  assert.equal(b.status, 200, b.text); assert.equal(Number(b.json.rows[0][0]), 220);
  const v = await post('/_models/values', { id, col: 'Stores · Store Name', spec: {} }, MATE);
  assert.equal(v.status, 200, v.text); assert.deepEqual(v.json.rows.map((x) => x[0]).sort(), ['Harbor', 'Lane']);
  const rows = await post('/_models/rows', { id, spec: {} }, MATE);
  assert.equal(rows.status, 200, rows.text); assert.equal(rows.json.rows.length, 3);
  // MATE sees fields with their table, not the definition.
  const g = await call('/_models/get?id=' + id, { as: MATE });
  assert.equal(g.status, 200, g.text);
  assert.ok(!g.json.model.joins, 'a builder saw the definition of the joins');
  assert.equal(g.json.model.fields.find((f) => f.name === 'stores__region').table, 'stores');
  assert.ok(!g.json.model.fields.some((f) => f.name === 'stores__manager_phone'));
  // Saving the model again from its public form keeps the table and does not ask the source again.
  const again = await post('/_models/save', { model: Object.assign({}, r.json.model, { name: 'Orders 2', joins: undefined }) });
  assert.equal(again.status, 200, again.text); assert.equal(again.json.model.joins.length, 1);
  assert.equal(again.json.model.joins[0].checked.at, m.joins[0].checked.at);
  // Removing the table removes its fields; the RLS column must then be changed too.
  const rm = await post('/_models/save', { model: Object.assign({}, again.json.model, { joins: [] }) });
  assert.equal(rm.status, 422, rm.text); assert.match(rm.json.error, /row-level security column/);
});
