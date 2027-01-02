// One helper asks the source for everybody who reads a detail table (datasources/askpool.ts): few processes, and a question nobody
// waits for any more ends at the source, where it would cost money. The source here is a server that speaks like Trino.
//   cd app && npm run build && node --test ../build/test/askpool.test.js
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const path = require('node:path');
const pool = require('../datasources/askpool.js');
const children = require('../lib/children.js');

const ROOT = path.join(__dirname, '..'), sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (f, what) => { for (let i = 0; i < 200; i++) { if (f()) return; await sleep(50); } assert.fail(what); };
let server, port = 0, count = 0, started = [], ended = [], most = 0;
const open = new Set(), born = new Map();
test.before(async () => {
  server = http.createServer((q, a) => {
    const say = (o) => { a.writeHead(200, { 'content-type': 'application/json' }); a.end(JSON.stringify(o)); }, id = q.url.split('/').pop();
    if (q.method === 'DELETE') { ended.push(id); open.delete(id); a.writeHead(204); return a.end(); }
    if (q.method === 'POST') {
      let b = ''; q.on('data', (d) => { b += d; }); q.on('end', () => {
        const n = `${(/wait (\d+)/.exec(b) || [0, 60])[1]}-${++count}`; started.push(b); open.add(n); born.set(n, Date.now()); most = Math.max(most, open.size);
        say({ id: n, nextUri: `http://127.0.0.1:${port}/v1/statement/${n}` });
      }); return;
    }
    // Like the real one: an answer within moments, «still working» when the rows are not there yet.
    const at = Number(id.split('-')[0]), left = at - (Date.now() - (born.get(id) || 0));
    if (left > 200) return setTimeout(() => say({ id, nextUri: `http://127.0.0.1:${port}/v1/statement/${id}` }), 200);
    setTimeout(() => {
      if (!open.delete(id)) return say({ id, error: { message: 'gone', errorName: 'X' } });
      say({ id, columns: [{ name: '2026', type: 'varchar' }, { name: 'b', type: 'bigint' }, { name: '1', type: 'varchar' }], data: [['x'.repeat(900), 7, null], ['y', 8, 'z'], ['third', 9, '']] });
    }, Math.max(0, left));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r)); port = server.address().port;
  const conn = (id) => ({ DIXI_CONN: JSON.stringify({ id, type: 'trino', config: { host: '127.0.0.1', port, catalog: 'hive', user: 'dixi', sslMode: 'disable' }, secret: {} }) });
  pool.init({ ROOT, childEnv: (e) => Object.assign({ PATH: process.env.PATH, SystemRoot: process.env.SystemRoot }, e),
    connectors: { workMb: () => children.QUERY, envFor: async (id) => (id === 'table' ? { DIXI_CONN: JSON.stringify({ id, type: 'dixi', config: { path: path.join(ROOT, 'no.sqlite') }, secret: {} }) } : conn(id)) } });
});
test.after(() => { pool.close(); server.closeAllConnections(); server.close(); });

test('rows come as lists in the order of the columns, long texts cut, no more than asked for', async () => {
  const r = await pool.ask('shop', 'SELECT 1', { maxRows: 2 });
  assert.equal(r.ok, true, r.error); assert.equal(r.rows.length, 2); assert.equal(r.rows[0][0].length, 501); assert.deepEqual(r.rows[0].slice(1), [7, null]); assert.deepEqual(r.rows[1], ['y', 8, 'z']);
});
test('20 questions at once: one process, the room of one query, eight at a time at the source', async () => {
  most = 0;
  const all = await Promise.all(Array.from({ length: 20 }, (_, i) => pool.ask('shop', `SELECT ${i}`, { maxRows: 5 })));
  assert.ok(all.every((r) => r.ok), JSON.stringify(all.find((r) => !r.ok))); assert.equal(pool.open().length, 1); assert.ok(most <= pool.AT_ONCE && most > 1, String(most));
  assert.equal(children.limits().usedMb, children.QUERY);
});
test('a question that nobody waits for ends at the source, and one that had not started is never sent', async () => {
  started = []; ended = [];
  const stop = new AbortController(), slow = pool.ask('shop', 'SELECT wait 20000', { maxRows: 5, signal: stop.signal });
  await until(() => started.length === 1, 'the question did not start');
  const t0 = Date.now(); stop.abort();
  const r = await slow; assert.deepEqual([r.ok, r.stopped], [false, true]); assert.ok(Date.now() - t0 < 1000);
  await until(() => ended.length === 1, 'the source was not told');
  const late = new AbortController(); late.abort(); assert.equal((await pool.ask('shop', 'SELECT never', { maxRows: 5, signal: late.signal })).stopped, true);
  assert.ok(!started.some((s) => /never/.test(s)));
});
test('a helper without work makes room for somebody who waits', async () => {
  await pool.ask('other', 'SELECT 1', { maxRows: 1 });
  assert.equal(pool.open().length, 2);
  // More than fits: nothing else could ever start next to the idle helpers.
  await children.background(() => children.run(children.limits().capMb, async () => { assert.equal(pool.open().length, 0); }));
  assert.equal(children.limits().usedMb, 0);
  assert.equal((await pool.ask('shop', 'SELECT 1', { maxRows: 1 })).ok, true, 'the next question starts a new one');
});
test('an error of the source comes back in its words, and a helper that died is replaced', async () => {
  const no = await pool.ask('table', 'SELECT 1', { maxRows: 1 }); assert.equal(no.ok, false); assert.ok(no.error);
  const slow = pool.ask('shop', 'SELECT wait 20000', { maxRows: 1 }); started = [];
  await until(() => started.length === 1, 'not started');
  process.kill(pool.open().find((h) => h.key.startsWith('shop')).pid, 'SIGKILL');
  assert.match((await slow).error, /ended/);
  assert.equal((await pool.ask('shop', 'SELECT 1', { maxRows: 1 })).ok, true);
});
