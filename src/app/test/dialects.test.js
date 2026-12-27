// One set of questions (lib/dialect-cases.js), one set of answers, whatever the source. DuckDB (files on S3 / Google Cloud Storage) runs here every time.
// A real server of the other kinds is asked when there is one:
//   DIXI_TEST_CLICKHOUSE, DIXI_TEST_ORACLE, DIXI_TEST_TRINO = {"config":{…},"secret":{…}} of a connection whose account may create tables.
// .github/workflows/connectors.yml starts them and runs this file. Without a server the test is skipped, and says so.
//   cd app && npm run build && node --test ../build/test/dialects.test.js
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const D = require('./lib/dialect-cases.js');
const S = require('../query/sql.js');
const X = require('../query/sqltext.js');

const quoted = (v) => `'${String(v).replace(/'/g, "''")}'`, plain = (k, v) => (k === 'int' || k === 'dec' || k === 'bool' ? String(v) : quoted(v));
const say = (out) => out.slice(0, 5).map((x) => `${x.name}\n  ${x.error || `wanted ${x.want}\n  got    ${x.got}   (lines ${x.lines})`}\n  ${x.sql.slice(0, 600)}`).join('\n');
/** The columns of the last lists of the catalogue are read by explore.js in this order. */
async function check(t, schema, run, o) { const out = await D.differences(t, schema, run, o); assert.equal(out.length, 0, `${out.length} of ${D.cases.length} answers differ:\n${say(out)}`); }

test(`DuckDB: ${D.cases.length} questions, the same answers`, async () => {
  const { DuckDBInstance } = require('@duckdb/node-api'), db = await (await DuckDBInstance.create(':memory:')).connect();
  for (const s of D.setup({ int: 'INTEGER', date: 'DATE', time: 'TIMESTAMP', text: 'VARCHAR', dec: 'DECIMAL(12,2)', bool: 'BOOLEAN' }, plain)) await db.run(s);
  await check('duckdb', 'main', async (sql) => (await db.runAndReadAll(sql)).getRowsJson());
});
const given = (name) => { const v = process.env['DIXI_TEST_' + name.toUpperCase()]; return v ? Object.assign({ id: 'test', type: name }, JSON.parse(v)) : null; };
/** → a connection's own way to ask, through the driver every report uses. */
const asker = async (c) => { const { runQuery } = await import('../datasources/dixi-connect.mjs'); return async (sql) => (await runQuery(c, { sql, timeoutMs: 120000 })).rows; };

test('ClickHouse, a real server', { skip: !given('clickhouse') && 'no server (DIXI_TEST_CLICKHOUSE)' }, async () => {
  const c = given('clickhouse'), url = `http${c.config.sslMode === 'disable' ? '' : 's'}://${c.config.host}:${c.config.port}/?database=${c.config.database || 'default'}`;
  const ddl = async (s) => { const r = await fetch(url, { method: 'POST', body: s, headers: { 'x-clickhouse-user': c.config.user, 'x-clickhouse-key': c.secret.password || '' } }); if (!r.ok) throw new Error(await r.text()); };
  for (const x of ['sales', 'stores']) await ddl(`DROP TABLE IF EXISTS "${x}"`);
  for (const s of D.setup({ int: 'Nullable(Int32)', date: 'Nullable(Date)', time: 'DateTime', text: 'Nullable(String)', dec: 'Nullable(Decimal(12,2))', bool: 'Bool' }, (k, v) => (k === 'text' ? S.qStr('clickhouse', v) : plain(k, v)), { after: () => ' ENGINE = MergeTree ORDER BY tuple()' })) await ddl(s);
  await check('clickhouse', c.config.database || 'default', await asker(c));
});
test('Oracle, a real server', { skip: !given('oracle') && 'no server (DIXI_TEST_ORACLE)' }, async () => {
  const c = given('oracle'), db = require('oracledb'), conn = await db.getConnection({ user: c.config.user, password: c.secret.password, connectString: `${c.config.host}:${c.config.port || 1521}/${c.config.database}` });
  for (const x of ['sales', 'stores']) await conn.execute(`DROP TABLE "${x}"`).catch(() => {});
  for (const s of D.setup({ int: 'NUMBER(10)', date: 'DATE', time: 'TIMESTAMP', text: 'VARCHAR2(200)', dec: 'NUMBER(12,2)', bool: 'NUMBER(1)' },
    (k, v) => (k === 'date' ? `DATE '${v}'` : k === 'time' ? `TIMESTAMP '${v}'` : k === 'bool' ? (v ? '1' : '0') : plain(k, v)), { all: true })) await conn.execute(s);
  await conn.commit(); await conn.close();
  const ask = await asker(c), owner = c.config.user.toUpperCase();
  assert.deepEqual((await ask(`SELECT "order_date", "sold_at", "amount", "city" FROM "sales" WHERE "id" = 0`))[0], { order_date: '2024-01-29', sold_at: '2024-01-29 00:00:00', amount: 0, city: 'Đà Nẵng' });
  await check('oracle', owner, ask, { emptyIsNull: true });
});
test('Trino, a real server', { skip: !given('trino') && 'no server (DIXI_TEST_TRINO)' }, async () => {
  const c = given('trino'), schema = c.config.schema || 'default';
  const ddl = async (sql) => { let j = await (await fetch(`http://${c.config.host}:${c.config.port}/v1/statement`, { method: 'POST', body: sql, headers: { 'x-trino-user': c.config.user, 'x-trino-catalog': c.config.catalog, 'x-trino-schema': schema } })).json();
    for (;;) { if (j.error) throw new Error(j.error.message); if (!j.nextUri) return; await new Promise((r) => setTimeout(r, 50)); j = await (await fetch(j.nextUri, { headers: { 'x-trino-user': c.config.user } })).json(); } };
  for (const x of ['sales', 'stores']) await ddl(`DROP TABLE IF EXISTS "${x}"`);
  for (const s of D.setup({ int: 'INTEGER', date: 'DATE', time: 'TIMESTAMP(3)', text: 'VARCHAR', dec: 'DECIMAL(12,2)', bool: 'BOOLEAN' }, (k, v) => (k === 'date' ? `DATE '${v}'` : k === 'time' ? `TIMESTAMP '${v}'` : plain(k, v)))) await ddl(s);
  await check('trino', schema, await asker(c));
});

test('every dialect: a text cannot leave its quotation marks, a name cannot leave its own', () => {
  const bad = ["'", "\\'", "\\", "a\\' OR 1=1 --", "'' OR 1=1 --", "\\\\'"];
  for (const t of ['clickhouse', 'redshift', 'oracle', 'trino', 'duckdb']) for (const v of bad) {
    const sql = `SELECT ${S.qStr(t, v)} AS x`, T = X.tokens(sql, t);
    assert.deepEqual(T.map((x) => x.k), ['k', 's', 'k', 'w'], `${t}: ${sql}`);
    if (t === 'redshift') assert.deepEqual(X.tokens(sql, 'trino').map((x) => x.k), ['k', 's', 'k', 'w'], 'also when the server does not read the backslash');
  }
  for (const t of ['redshift', 'trino', 'duckdb']) assert.equal(S.qId(t, 'a"b'), '"a""b"');
  for (const t of ['clickhouse', 'oracle']) assert.throws(() => S.qId(t, 'a"b'), /Unsupported name/);
});
test('functions that reach files or other systems are refused in SQL of people and AIs', () => {
  for (const [t, sql] of [['clickhouse', "SELECT * FROM url('http://x/', CSV)"], ['clickhouse', "SELECT * FROM s3('https://b/x.csv')"], ['clickhouse', 'SELECT * FROM remote(\'h\', a.b)'], ['oracle', "SELECT utl_http.request('http://x/') FROM dual"], ['oracle', 'SELECT dbms_pipe.receive_message(1) FROM dual'],
    ['duckdb', "SELECT * FROM read_csv('/etc/passwd')"], ['trino', "SELECT * FROM TABLE(pg.system.query(query => 'x'))"], ['redshift', 'SELECT pg_terminate_backend(1)']]) assert.ok(X.guard(sql, t, null), `${t}: ${sql}`);
  for (const [t, sql] of [['clickhouse', 'SELECT toStartOfMonth(d), uniqExact(c) FROM s FINAL'], ['oracle', 'SELECT TRUNC(d), LISTAGG(a) FROM s GROUP BY TRUNC(d)'], ['trino', "SELECT date_trunc('month', d) FROM s"], ['duckdb', 'SELECT * FROM sales']]) assert.equal(X.guard(sql, t, null), null, `${t}: ${sql}`);
});
