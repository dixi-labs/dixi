// The connections added on 27.12.2026, through the same door as every other one (dixi-connect.mjs: runQuery), against servers that speak
// their protocol: ClickHouse, Trino, Athena, S3 and Google Cloud Storage. Oracle has a driver, so here only its second try; a real server of each kind: dialects.test.js.
//   cd app && npm run build && node --test ../build/test/connect-more.test.js
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const zlib = require('node:zlib');
const { sign } = require('../datasources/aws-sign.js');

let run; const servers = [], work = fs.mkdtempSync(path.join(os.tmpdir(), 'dixi-more-'));
const serve = (f) => new Promise((r) => { const s = http.createServer((q, a) => { const b = []; q.on('data', (d) => b.push(d)); q.on('end', () => { const u = new URL(q.url, 'http://x'); Promise.resolve(f({ method: q.method, url: u, raw: q.url, headers: q.headers, body: Buffer.concat(b).toString() }, a)).catch((e) => { a.statusCode = 500; a.end(String(e.stack)); }); }); }).listen(0, '127.0.0.1', () => { servers.push(s); r(s.address().port); }); });
const json = (a, o, code = 200) => { a.writeHead(code, { 'content-type': 'application/json' }); a.end(typeof o === 'string' ? o : JSON.stringify(o)); };
test.before(async () => { run = (await import('../datasources/dixi-connect.mjs')).runQuery; });
test.after(() => { servers.forEach((s) => { s.closeAllConnections(); s.close(); }); fs.rmSync(work, { recursive: true, force: true }); });

test('AWS signature: the example of the AWS documentation (GET an object, Signature Version 4)', () => {
  const h = sign({ method: 'GET', url: 'https://examplebucket.s3.amazonaws.com/test.txt', region: 'us-east-1', service: 's3', accessKeyId: 'AKIAIOSFODNN7EXAMPLE', secretAccessKey: 'wJalrXUtnFEMI' + '/K7MDENG' + '/bPxRfiCYEXAMPLEKEY', now: '2013-05-24T00:00:00Z', headers: { range: 'bytes=0-9' } });
  assert.match(h.authorization, /SignedHeaders=host;range;x-amz-content-sha256;x-amz-date, Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41$/);
  const l = sign({ method: 'GET', url: 'https://examplebucket.s3.amazonaws.com/?max-keys=2&prefix=J', region: 'us-east-1', service: 's3', accessKeyId: 'AKIAIOSFODNN7EXAMPLE', secretAccessKey: 'wJalrXUtnFEMI' + '/K7MDENG' + '/bPxRfiCYEXAMPLEKEY', now: '2013-05-24T00:00:00Z' });
  assert.match(l.authorization, /Signature=34b48302e7b5fa45bde8084f4b7868a86f0a534bc59db6670ed5711ef69dc6f7$/);
});

test('ClickHouse: settings that keep the numbers right, big numbers as text, read only, its error in words', async () => {
  const seen = [];
  const port = await serve((q, a) => {
    seen.push(q);
    if (/no_such/.test(q.body)) { a.statusCode = 404; return a.end("Code: 60. DB::Exception: Unknown table expression identifier 'no_such' in scope SELECT * FROM no_such. (UNKNOWN_TABLE) (version 25.8.1.1 (official build))\n"); }
    if (q.headers['x-clickhouse-user'] === 'locked' && q.url.searchParams.get('readonly')) { a.statusCode = 500; return a.end("Code: 164. DB::Exception: Cannot modify 'readonly' setting in readonly mode. (READONLY)"); }
    if (q.headers['x-clickhouse-user'] === 'one') { a.statusCode = 500; return a.end("Code: 164. DB::Exception: Cannot modify 'join_use_nulls' setting in readonly mode. (READONLY)"); }
    json(a, { meta: [{ name: 'd', type: 'Nullable(Date32)' }, { name: 'big', type: 'UInt64' }, { name: 'amt', type: 'LowCardinality(Nullable(Decimal(12, 2)))' }, { name: 'ok', type: 'Bool' }, { name: 's', type: 'String' }, { name: 'l', type: 'Array(UInt8)' }], data: [['2026-01-31', '9007199254740993', '10.50', true, 'Đà Nẵng', [1, 2]], [null, '7', null, false, '', []]] });
  });
  const c = (user = 'dixi') => ({ id: 'ch', type: 'clickhouse', config: { host: '127.0.0.1', port, user, database: 'shop', sslMode: 'disable' }, secret: { password: 'p:w' } });
  const r = await run(c(), { sql: 'SELECT * FROM sales;' });
  assert.deepEqual(r.columns.map((x) => x.type), ['string', 'number', 'number', 'boolean', 'string', 'object']);
  assert.deepEqual(r.rows[0], { d: '2026-01-31', big: '9007199254740993', amt: 10.5, ok: true, s: 'Đà Nẵng', l: [1, 2] }); assert.deepEqual(r.rows[1], { d: null, big: 7, amt: null, ok: false, s: '', l: [] });
  const p = seen[0].url.searchParams; for (const [k, v] of Object.entries({ readonly: '2', join_use_nulls: '1', prefer_column_name_to_alias: '1', aggregate_functions_null_for_empty: '1', database: 'shop' })) assert.equal(p.get(k), v, k);
  assert.equal(seen[0].headers['x-clickhouse-key'], 'p:w'); assert.ok(!seen[0].raw.includes('p%3Aw'), 'the password is in the address'); assert.equal(seen[0].body, 'SELECT * FROM sales');
  assert.equal((await run(c('locked'), { sql: 'SELECT 1' })).rows.length, 2, 'a user who is read-only already');
  await assert.rejects(run(c('one'), { sql: 'SELECT 1' }), /readonly = 2/);
  await assert.rejects(run(c(), { sql: 'SELECT * FROM no_such' }), /^Error: ClickHouse: Unknown table expression identifier 'no_such'/);
  await assert.rejects(run(c(), { sql: 'INSERT INTO sales VALUES (1)' }), /only SELECT/);
});

test('Trino: follows its own address only, keeps bigint, asks again while it is queued, cancels nothing it finished', async () => {
  const seen = []; let port;
  port = await serve((q, a) => {
    seen.push(`${q.method} ${q.url.pathname}`);
    if (q.method === 'POST') { assert.equal(q.headers['x-trino-catalog'], 'hive'); assert.equal(q.headers['x-trino-user'], 'dixi'); if (/boom/.test(q.body)) return json(a, { id: 'q', error: { message: "line 1:8: Column 'boom' cannot be resolved", errorName: 'COLUMN_NOT_FOUND', errorLocation: { lineNumber: 1, columnNumber: 8 } } });
      return json(a, { id: 'q1', nextUri: 'http://trino.internal:8080/v1/statement/queued/q1/1' }); }
    if (seen.filter((x) => /queued/.test(x)).length === 1) { a.statusCode = 503; return a.end(); }
    if (/queued/.test(q.url.pathname)) return json(a, { id: 'q1', nextUri: 'http://trino.internal:8080/v1/statement/executing/q1/2' });
    json(a, '{"id":"q1","columns":[{"name":"big","type":"bigint"},{"name":"amt","type":"decimal(12,2)"},{"name":"ts","type":"timestamp(3)"},{"name":"ok","type":"boolean"},{"name":"x","type":"double"}],"data":[[9007199254740993,"10.50","2026-01-31 08:05:00.000",true,0.5],[7,null,null,false,null]]}');
  });
  const c = { id: 'tr', type: 'trino', config: { host: '127.0.0.1', port, catalog: 'hive', user: 'dixi', sslMode: 'disable' }, secret: {} };
  const r = await run(c, { sql: 'SELECT * FROM t' });
  assert.deepEqual(r.rows[0], { big: '9007199254740993', amt: 10.5, ts: '2026-01-31 08:05:00', ok: true, x: 0.5 }); assert.deepEqual(r.rows[1], { big: 7, amt: null, ts: null, ok: false, x: null });
  assert.deepEqual(seen, ['POST /v1/statement', 'GET /v1/statement/queued/q1/1', 'GET /v1/statement/queued/q1/1', 'GET /v1/statement/executing/q1/2']);
  await assert.rejects(run(c, { sql: 'SELECT boom FROM t' }), (e) => /cannot be resolved/.test(e.message) && e.position === 8);
  await assert.rejects(run({ ...c, secret: { password: 'x' } }, { sql: 'SELECT 1' }), /https only/);
});

test('Athena: start, wait, every page without the line of names, the reason when it fails', async () => {
  const seen = []; let asked = 0;
  const port = await serve((q, a) => {
    const what = q.headers['x-amz-target'].split('.')[1], b = JSON.parse(q.body); seen.push([what, b]);
    assert.match(q.headers.authorization, /^AWS4-HMAC-SHA256 Credential=AKIATEST\/\d{8}\/ap-southeast-1\/athena\/aws4_request/);
    if (what === 'StartQueryExecution') return b.QueryString.includes('denied') ? json(a, { __type: 'InvalidRequestException', message: 'No output location provided.' }, 400) : json(a, { QueryExecutionId: b.QueryString.includes('bad') ? 'bad' : 'e1' });
    if (what === 'GetQueryExecution') return json(a, { QueryExecution: { Status: b.QueryExecutionId === 'bad' ? { State: 'FAILED', StateChangeReason: 'COLUMN_NOT_FOUND: line 1:8' } : { State: ++asked < 2 ? 'RUNNING' : 'SUCCEEDED' } } });
    const info = { ColumnInfo: [{ Name: 'region', Type: 'varchar' }, { Name: 'n', Type: 'bigint' }] }, row = (...v) => ({ Data: v.map((x) => (x === null ? {} : { VarCharValue: x })) });
    json(a, b.NextToken ? { ResultSet: { Rows: [row('', '9007199254740993')], ResultSetMetadata: info } } : { ResultSet: { Rows: [row('region', 'n'), row('North', '5'), row(null, null)], ResultSetMetadata: info }, NextToken: 't2' });
  });
  process.env.DIXI_ATHENA_URL = `http://127.0.0.1:${port}`;
  const c = { id: 'at', type: 'athena', config: { region: 'ap-southeast-1', accessKeyId: 'AKIATEST', schema: 'sales', outputLocation: 's3://b/athena/' }, secret: { secretAccessKey: 'k' } };
  const r = await run(c, { sql: 'SELECT region, count(*) n FROM t GROUP BY 1' });
  assert.deepEqual(r.rows, [{ region: 'North', n: 5 }, { region: null, n: null }, { region: '', n: '9007199254740993' }]);
  assert.deepEqual(seen[0][1].QueryExecutionContext, { Catalog: 'AwsDataCatalog', Database: 'sales' }); assert.equal(seen[0][1].ResultConfiguration.OutputLocation, 's3://b/athena/');
  await assert.rejects(run(c, { sql: 'SELECT bad' }), /COLUMN_NOT_FOUND/); await assert.rejects(run(c, { sql: 'SELECT denied' }), /No output location/);
  delete process.env.DIXI_ATHENA_URL;
});

// ── files ──
const FILES = {
  'lake/orders/2026/01.csv': 'day,store,qty,code,written\n2026-01-30,S1,5,007,01/02/2026\n2026-01-31,S2,7,008,03/02/2026\n',
  'lake/orders/2026/02.csv': 'day,store,qty,code,note,written\n2026-02-01,S1,6,009,"late, very",05/02/2026\n',
  'lake/orders/_SUCCESS': 'x', 'lake/orders/.part.crc': 'x', 'lake/stores.csv': 'store,area\nS1,Hills\nS2,Đà Nẵng\n',
  'lake/sales/year=2025/a.csv': 'n\n1\n2\n', 'lake/sales/year=2026/a.csv': 'n\n10\n', 'lake/events.jsonl.gz': zlib.gzipSync('{"id":1,"at":"2026-01-31T08:00:00Z"}\n{"id":9007199254740993,"at":null}\n'),
  'lake/delta/_delta_log/0000.json': '{}', 'lake/delta/part-0.parquet': 'PAR1', 'lake/mixed/a.csv': 'a\n1\n', 'lake/mixed/b.json': '{"a":1}', 'lake/readme.md': 'no', 'other/secret.csv': 'x\n1\n', 'lake/wéird name+1.csv': 'v\n3\n',
};
const size = (v) => Buffer.byteLength(v), tag = (v) => crypto.createHash('md5').update(v).digest('hex');
test('files on S3: folders are tables, signed requests, no second download, nothing outside the connection', async () => {
  const got = [], now = { ...FILES };
  const port = await serve((q, a) => {
    const h = q.headers, want = sign({ method: q.method, url: `http://127.0.0.1:${port}${q.raw}`, region: 'us-east-1', service: 's3', accessKeyId: 'AK', secretAccessKey: 'sk', now: h['x-amz-date'].replace(/^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z$/, '$1-$2-$3T$4:$5:$6Z') });
    if (h.authorization !== want.authorization) { a.statusCode = 403; return a.end('<Error><Code>SignatureDoesNotMatch</Code><Message>The signature does not match.</Message></Error>'); }
    if (q.url.searchParams.get('list-type')) {
      const all = Object.keys(now).filter((k) => k.startsWith(q.url.searchParams.get('prefix'))).sort(), from = Number(q.url.searchParams.get('continuation-token') || 0), page = all.slice(from, from + 4);
      return a.end(`<ListBucketResult>${page.map((k) => `<Contents><Key>${encodeURIComponent(k).replace(/%2F/g, '/')}</Key><Size>${size(now[k])}</Size><ETag>&quot;${tag(now[k])}&quot;</ETag><LastModified>x</LastModified></Contents>`).join('')}${from + 4 < all.length ? `<NextContinuationToken>${from + 4}</NextContinuationToken>` : ''}</ListBucketResult>`);
    }
    const key = decodeURIComponent(q.url.pathname).slice('/shop/'.length); got.push(key);
    if (!(key in now)) { a.statusCode = 404; return a.end('<Error><Code>NoSuchKey</Code></Error>'); }
    a.end(now[key]);
  });
  const cache = path.join(work, 's3'), c = { id: 'lake', type: 'files', config: { provider: 's3', endpoint: `http://127.0.0.1:${port}`, bucket: 'shop', prefix: 'lake', accessKeyId: 'AK', _cache: cache }, secret: { secretAccessKey: 'sk' } };
  assert.deepEqual((await run(c, { sql: 'SELECT name, kind, files FROM dixi_files ORDER BY name' })).rows.map((r) => `${r.name} ${r.kind} ${r.files}`), ['events json 1', 'orders csv 2', 'sales csv 2', 'stores csv 1', 'wéird name+1 csv 1']);
  assert.equal(got.length, 0, 'the list alone loads no file');
  const r = await run(c, { sql: "SELECT o.day, s.area, o.qty, o.code, o.note, o.written FROM orders o JOIN stores s ON s.store = o.store WHERE o.day >= '2026-01-31' ORDER BY o.day" });
  assert.deepEqual(r.rows, [{ day: '2026-01-31', area: 'Đà Nẵng', qty: 7, code: '008', note: null, written: '03/02/2026' }, { day: '2026-02-01', area: 'Hills', qty: 6, code: '009', note: 'late, very', written: '05/02/2026' }]);      // a date that can be read two ways stays text
  assert.deepEqual(got.sort(), ['lake/orders/2026/01.csv', 'lake/orders/2026/02.csv', 'lake/stores.csv']);
  assert.deepEqual((await run(c, { sql: 'SELECT year, SUM(n) AS n FROM sales GROUP BY year ORDER BY year' })).rows, [{ year: 2025, n: 3 }, { year: 2026, n: 10 }]);
  assert.deepEqual((await run(c, { sql: 'SELECT id, "at" FROM events ORDER BY id' })).rows, [{ id: 1, at: '2026-01-31T08:00:00.000Z' }, { id: '9007199254740993', at: null }]);
  assert.deepEqual((await run(c, { sql: 'SELECT * FROM "wéird name+1"' })).rows, [{ v: 3 }]);
  assert.deepEqual((await run(c, { sql: 'SELECT column_name, column_type FROM (DESCRIBE "stores")' })).rows.map((x) => x.column_name), ['store', 'area']);
  const whole = { ...c, config: { ...c.config, prefix: 'lake/sales/' } };                      // the folder of the connection is the table
  assert.deepEqual((await run(whole, { sql: 'SELECT year, COUNT(*) AS n FROM sales GROUP BY 1 ORDER BY 1' })).rows, [{ year: 2025, n: 2 }, { year: 2026, n: 1 }]);
  const before = got.length; await run(c, { sql: 'SELECT COUNT(*) FROM orders' }); assert.equal(got.length, before, 'the copy of the same file is used again');
  now['lake/orders/2026/02.csv'] = FILES['lake/orders/2026/02.csv'] + '2026-02-02,S1,1,010,,\n';
  assert.equal((await run(c, { sql: 'SELECT COUNT(*) AS n FROM orders' })).rows[0].n, 4); assert.equal(got.length, before + 1, 'a file that changed is loaded again');
  await assert.rejects(run(c, { sql: 'SELECT * FROM delta' }), /Delta Lake table/); await assert.rejects(run(c, { sql: 'SELECT * FROM mixed' }), /csv and json/); await assert.rejects(run(c, { sql: 'SELECT * FROM nothing' }), /no table "nothing" in this bucket\. Tables: delta, events, mixed, orders, sales, stores, "wéird name\+1"\./);
  const other = path.join(work, 'other.csv').replace(/\\/g, '/'); fs.writeFileSync(other, 'a\n1\n');
  for (const sql of [`SELECT * FROM read_csv('${other}')`, `SELECT * FROM '${other}'`, `SELECT * FROM read_text('${other}')`, "SELECT * FROM read_csv('https://example.com/a.csv')"]) await assert.rejects(run(c, { sql }), /disabled by configuration|not allowed/, sql);
  await assert.rejects(run(c, { sql: 'SELECT 1; SET enable_external_access = true' }), /one SQL statement/i);
  await assert.rejects(run({ ...c, secret: { secretAccessKey: 'wrong' } }, { sql: 'SELECT 1' }), /SignatureDoesNotMatch/);
  assert.ok(!fs.readdirSync(cache).some((x) => /^spill/.test(x)));
});
test('files on Google Cloud Storage: a service account, the same tables', async () => {
  const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
  const port = await serve((q, a) => {
    if (q.url.pathname === '/token') return json(a, { access_token: 'tok', expires_in: 3600 });
    assert.equal(q.headers.authorization, 'Bearer tok');
    if (q.url.searchParams.get('alt') === 'media') return a.end(FILES[decodeURIComponent(q.raw.split('/o/')[1].split('?')[0])]);
    const all = Object.keys(FILES).filter((k) => k.startsWith('lake/')), from = Number(q.url.searchParams.get('pageToken') || 0);
    json(a, { items: all.slice(from, from + 5).map((k) => ({ name: k, size: String(size(FILES[k])), etag: tag(FILES[k]), generation: '1' })), ...(from + 5 < all.length ? { nextPageToken: String(from + 5) } : {}) });
  });
  process.env.DIXI_GCS_URL = `http://127.0.0.1:${port}`;
  process.env.DIXI_GOOGLE_TOKEN_URL = `http://127.0.0.1:${port}/token`;      // never the address in the key
  const c = { id: 'g', type: 'files', config: { provider: 'gcs', bucket: 'shop', prefix: 'lake/', _cache: path.join(work, 'gcs') }, secret: { serviceAccountJson: JSON.stringify({ client_email: 'a@b.iam', private_key: privateKey, token_uri: `http://127.0.0.1:${port}/chosen-by-the-key` }) } };
  assert.deepEqual((await run(c, { sql: 'SELECT store, SUM(qty) AS q FROM orders GROUP BY 1 ORDER BY 1' })).rows, [{ store: 'S1', q: 11 }, { store: 'S2', q: 7 }]);
  delete process.env.DIXI_GCS_URL; delete process.env.DIXI_GOOGLE_TOKEN_URL;
});

test('Oracle: a table changed a moment ago (ORA-01466) is asked again in a new read-only transaction, any other error is not', async (t) => {
  const db = require('oracledb'), logs = {};
  t.mock.method(db, 'getConnection', async ({ user }) => {
    const [code, times] = user.split('/'), log = logs[user] = []; let left = Number(times);
    return { execute: async (sql) => {
      log.push(sql.split(' ')[0]);
      if (!sql.startsWith('SELECT')) return {};
      if (left-- > 0) throw Object.assign(new Error(code + ': said by the server'), { code });
      return { metaData: [{ name: 'n', dbType: db.DB_TYPE_NUMBER }], rows: [['7']] };
    }, rollback: async () => { log.push('ROLLBACK'); }, close: async () => { log.push('CLOSE'); } };
  });
  const ask = (user, timeoutMs) => run({ id: 'o', type: 'oracle', config: { host: 'db', user, database: 'FREEPDB1' }, secret: { password: 'x' } }, { sql: 'SELECT 7 AS "n" FROM dual', timeoutMs });
  const one = ['SET', 'SELECT', 'ROLLBACK'];
  await Promise.all([
    ask('ORA-01466/2').then((r) => assert.deepEqual(r.rows, [{ n: 7 }])),
    assert.rejects(ask('ORA-01466/99'), /ORA-01466/, 'it does not ask for ever'),
    assert.rejects(ask('ORA-01466/98', 900), /ORA-01466/, 'no time left for another try'),
    assert.rejects(ask('ORA-00942/1'), /ORA-00942/),
  ]);
  assert.deepEqual(logs['ORA-01466/2'], ['ALTER', ...one, ...one, ...one, 'CLOSE']);
  assert.deepEqual(logs['ORA-01466/99'], ['ALTER', ...Array(6).fill(one).flat(), 'CLOSE']);
  for (const u of ['ORA-01466/98', 'ORA-00942/1']) assert.deepEqual(logs[u], ['ALTER', ...one, 'CLOSE'], u);
});
