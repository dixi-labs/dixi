// Reading SQL (query/lineage.js): which tables, joined how, one row per what. It must be right or say it cannot read —
// never a guess. The «repeated keys» queries it writes are run on real SQLite at the end.
//
//   cd app && node --test test/lineage.test.js
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { read } = require('../query/lineage.js');

const names = (r) => r.tables.map((t) => t.name).sort();
const rel = (r) => r.joins.map((j) => `${j.right}(${j.rightCols}) → ${j.left}(${j.leftCols}) ${j.how}${j.keeps ? ' keeps' : ''}`);
const ok = (sql, type) => { const r = read(sql, type || 'bigquery'); assert.equal(r.ok, true, r.note); return r; };

test('one table behind a one-row WITH part: no relation, the grain comes from GROUP BY', () => {
  const r = ok(`-- failed deliveries; a comment with a ' quote and JOIN in it
WITH m AS (SELECT DATE_TRUNC(MAX(day), MONTH) AS cur FROM \`my-proj\`.\`ops\`.\`delivery\` WHERE day <= DATE '{{run_date}}')
SELECT f.day AS day, f.carrier_name AS carrier, SUM(f.orders) AS orders
FROM \`my-proj.ops.delivery\` f, m
WHERE f.day >= DATE_SUB(m.cur, INTERVAL 11 MONTH)
GROUP BY day, carrier ORDER BY day, carrier;`);
  assert.deepEqual(names(r), ['my-proj.ops.delivery']);
  assert.deepEqual(r.joins, []);
  assert.equal(r.skipped, 0);
  assert.deepEqual(r.grain, ['day', 'carrier']);
});

test('a star: LEFT JOIN keeps, JOIN drops, columns used are collected', () => {
  const r = ok(`SELECT DATE_TRUNC(f.sale_date, MONTH) AS month, COALESCE(s.region, 'Unknown') AS region, p.category,
    SUM(f.net_amount) AS revenue, COUNT(DISTINCT f.order_id) AS orders
    FROM sales.fact_sales f LEFT JOIN sales.dim_store AS s ON f.store_id = s.store_id
    INNER JOIN sales.dim_product p ON p.product_id = f.product_id AND p.is_current = TRUE
    WHERE f.status = 'completed' GROUP BY 1, region, p.category`);
  assert.deepEqual(rel(r), ['sales.dim_store(store_id) → sales.fact_sales(store_id) left keeps', 'sales.dim_product(product_id) → sales.fact_sales(product_id) inner']);
  assert.deepEqual(r.grain, ['month', 'region', 'category']);
  assert.deepEqual(r.tables.find((t) => t.key === 'sales.dim_store').cols.sort(), ['region', 'store_id']);
  assert.match(r.joins[1].check.right, /^SELECT p\.product_id AS dixi_k0, COUNT\(\*\) AS dixi_n FROM sales\.dim_product p WHERE \(p\.is_current = TRUE\) AND p\.product_id IS NOT NULL GROUP BY p\.product_id HAVING COUNT\(\*\) > 1 LIMIT 5$/);
});

test('WHERE on the looked-up table undoes a LEFT JOIN; IS NULL does not', () => {
  assert.equal(ok("SELECT f.a FROM t.f f LEFT JOIN t.d d ON f.k = d.k WHERE d.region = 'N'").joins[0].keeps, false);
  assert.equal(ok('SELECT f.a FROM t.f f LEFT JOIN t.d d ON f.k = d.k WHERE d.k IS NULL').joins[0].keeps, true);
});

test('WITH parts and sub-queries are followed back to the real tables', () => {
  const r = ok(`WITH s AS (SELECT store_id, region FROM sales.dim_store WHERE closed = FALSE),
       b AS (SELECT region, month, SUM(amount) AS budget FROM fin.budget GROUP BY region, month),
       x AS (SELECT o.store_id AS sid, o.amount, o.month FROM sales.orders o)
    SELECT s.region, x.month, SUM(x.amount) AS revenue, MAX(b.budget) AS budget
    FROM x JOIN s ON x.sid = s.store_id LEFT JOIN b ON b.region = s.region AND b.month = x.month
    GROUP BY s.region, x.month`);
  assert.deepEqual(names(r), ['fin.budget', 'sales.dim_store', 'sales.orders']);
  assert.equal(rel(r)[0], 'sales.dim_store(store_id) → sales.orders(store_id) inner');
  assert.equal(r.joins[1].right, 'fin.budget');
  assert.equal(r.joins[1].rightAs, 'b');
  // the question is asked about the WITH part as joined, with both keys
  assert.match(r.joins[1].check.right, /^WITH s AS \([\s\S]*\),\nb AS \([\s\S]*\),\nx AS \([\s\S]*\)\nSELECT b\.region AS dixi_k0, b\.month AS dixi_k1, COUNT/);
  assert.deepEqual(r.grain, ['region', 'month']);
});

test('old comma joins, USING, RIGHT JOIN, casts', () => {
  assert.deepEqual(rel(ok('SELECT a.x FROM s.a a, s.b b WHERE a.id = b.id AND a.x > 1', 'mysql')), ['s.b(id) → s.a(id) inner']);
  assert.deepEqual(rel(ok('SELECT a.x FROM s.a a JOIN s.b b USING (id)', 'postgres')), ['s.b(id) → s.a(id) inner']);
  assert.deepEqual(rel(ok('SELECT a.x FROM s.d d RIGHT JOIN s.a a ON a.id = d.id', 'postgres')), ['s.d(id) → s.a(id) left keeps']);
  assert.deepEqual(rel(ok('SELECT a.x FROM s.a a JOIN s.b b ON CAST(a.id AS VARCHAR) = b.id::text', 'postgres')), ['s.b(id) → s.a(id) inner']);
});

test('a table joined to itself (this year and last year) is not a relation', () => {
  const r = ok('WITH c AS (SELECT k, v FROM s.f), l AS (SELECT k, v FROM s.f) SELECT c.k, c.v, l.v AS ly FROM c LEFT JOIN l ON c.k = l.k');
  assert.deepEqual(names(r), ['s.f']);
  assert.deepEqual(r.joins, []);
});

test('names as each database writes them', () => {
  assert.deepEqual(names(ok('SELECT TOP 10 f.[Net Sales] FROM [dw].[dbo].[Fact Sales] f WITH (NOLOCK) JOIN dbo.Store s ON f.[Store ID] = s.[Store ID]', 'sqlserver')), ['dbo.Store', 'dw.dbo.Fact Sales']);
  assert.deepEqual(names(ok('SELECT f.x FROM "Sales"."Fact" f JOIN public.store s ON f."sId" = s.id', 'postgres')), ['Sales.Fact', 'public.store']);
  assert.deepEqual(names(ok('SELECT f.x, u FROM my-proj.ds.orders f, UNNEST(f.lines) u, f.tags', 'bigquery')), ['my-proj.ds.orders']);
  assert.deepEqual(names(ok('SELECT f.x FROM main.sales.f f LATERAL VIEW explode(f.items) t AS item JOIN main.sales.d d ON d.id = f.id', 'databricks')), ['main.sales.d', 'main.sales.f']);
  assert.deepEqual(names(ok('SELECT month, SUM(revenue) AS revenue FROM sample_sales GROUP BY month', 'dixi')), ['sample_sales']);
});

test('tables inside WHERE, UNION and the SELECT list are read too', () => {
  const r = ok(`SELECT a.x, (SELECT MAX(d) FROM s.cal) AS m FROM s.a a WHERE a.id IN (SELECT id FROM s.vip) AND EXTRACT(YEAR FROM a.d) = 2026
    UNION ALL SELECT b.x, 1 FROM s.b b`, 'postgres');
  assert.deepEqual(names(r), ['s.a', 's.b', 's.cal', 's.vip']);
  assert.equal(r.grain, null);
});

test('SELECT * EXCEPT, a passed-through grain, DISTINCT', () => {
  assert.deepEqual(ok('WITH g AS (SELECT region, month, SUM(v) AS v FROM s.f GROUP BY region, month) SELECT * FROM g').grain, ['region', 'month']);
  assert.deepEqual(names(ok('SELECT * EXCEPT (phone) FROM s.f')), ['s.f']);
  assert.deepEqual(ok('SELECT DISTINCT f.region AS region, f.store FROM s.f f').grain, ['region', 'store']);
  assert.equal(ok('SELECT SUM(v) AS v FROM s.f GROUP BY DATE_TRUNC(d, MONTH)').grain, null);
});

test('a join it cannot be sure about is left out and counted, or marked unchecked', () => {
  const a = ok('SELECT f.x FROM s.f f JOIN s.rates r ON f.d BETWEEN r.a AND r.b');
  assert.deepEqual(a.joins, []); assert.equal(a.skipped, 1);
  const b = ok('SELECT f.x FROM s.f f JOIN s.price p ON f.sku = p.sku AND f.d >= p.valid_from');
  assert.equal(b.joins.length, 1); assert.equal(b.joins[0].check, null);   // the key alone is not the whole story
});

test('what it cannot read, it says', () => {
  for (const [sql, type] of [["SELECT 'a FROM t", 'postgres'], ['SELECT a FROM t; DELETE FROM t', 'mysql'], ['SELECT a FROM (t', 'postgres'], ['', 'mysql'],
    ['WITH RECURSIVE r AS (SELECT 1 AS n UNION ALL SELECT n + 1 FROM r) SELECT n FROM r', 'postgres'], ['SELECT a FROM t PIVOT (SUM(v) FOR m IN (1, 2)) p', 'sqlserver'], ['UPDATE t SET a = 1', 'mysql']]) {
    const r = read(sql, type);
    assert.equal(r.ok, false, sql); assert.ok(r.note);
  }
});

test('the repeated-keys queries find duplicates on a real database', () => {
  const { DatabaseSync } = require('node:sqlite');
  const d = new DatabaseSync(':memory:');
  d.exec(`CREATE TABLE f (store_id TEXT, sku TEXT, v REAL); CREATE TABLE store (store_id TEXT, open INT); CREATE TABLE sku (sku TEXT, name TEXT);
    INSERT INTO f VALUES ('S1','A',1),('S1','B',2),('S2','A',3),(NULL,'A',4);
    INSERT INTO store VALUES ('S1',1),('S1',0),('S2',1),(NULL,1),(NULL,1); INSERT INTO sku VALUES ('A','x'),('A','y'),('B','z');`);
  const run = (sql) => d.prepare(sql).all().map((r) => Object.values(r));
  const r = ok('WITH o AS (SELECT store_id FROM store WHERE open = 1) SELECT f.sku, SUM(f.v) AS v FROM f JOIN o ON f.store_id = o.store_id JOIN sku k ON k.sku = f.sku GROUP BY f.sku', 'dixi');
  assert.equal(r.joins.length, 2);
  assert.deepEqual(run(r.joins[0].check.right), []);                       // unique among open stores, and empty keys do not count
  assert.deepEqual(run(r.joins[1].check.right), [['A', 2]]);               // «A» is there twice: sales of A are counted twice
  assert.deepEqual(run(r.joins[1].check.left), [['A', 3]]);
});
