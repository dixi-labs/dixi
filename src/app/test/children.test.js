// lib/children.js: one memory limit for all child processes, who goes first, and what a person reads when there is no room.
'use strict';
Object.assign(process.env, { DIXI_WORK_WAIT_MS: '4000' }); delete process.env.DIXI_WORK_MEM_MB; delete process.env.BUILD_BUDGET_MB;
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const C = require('../lib/children.js');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dixi-children-'));
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));
C.init(path.join(dir, 'limits.json'));
const tick = () => new Promise((r) => setImmediate(() => setTimeout(() => setImmediate(r), 5)));
/** A job that runs until it is told to end. `who` '' = background. */
function job(who, mb = C.QUERY, log = []) {
  const j = { on: false, error: null };
  const go = () => C.run(mb, () => { j.on = true; log.push(who || '-'); return new Promise((r) => { j.end = r; }); });
  j.done = (who ? new Promise((ok) => { setImmediate(() => { C.person(who); ok(go()); }); }) : C.background(go)).catch((e) => { j.error = e; });
  return j;
}
const end = async (...js) => { for (const j of js) if (j.on) j.end(); await Promise.all(js.map((j) => j.done)); };

test('the limit: automatic from the memory, a smaller one chosen by an admin, kept over a restart', () => {
  const { capMb, mostMb, minMb } = C.limits(); assert.equal(capMb, mostMb); assert.ok(mostMb >= minMb);
  assert.throws(() => C.setLimit(mostMb + 1), (e) => e.user && e.code === 422 && /more memory/.test(e.message));
  for (const no of [1, NaN, 350.5, -5]) if (no) assert.throws(() => C.setLimit(no), /whole number/);
  C.setLimit(300); C.init(path.join(dir, 'limits.json')); assert.equal(C.limits().capMb, 300); assert.equal(C.limits().atOnce, 3);
});

test('never more than fits, and every place is given back, also after an error', async () => {
  const js = Array.from({ length: 12 }, (_, i) => job(`p${i}@example.com`)); await tick();
  assert.equal(js.filter((j) => j.on).length, 3); assert.equal(C.limits().waiting, 9);
  for (let n = 0; n < 12; n++) { const j = js.find((x) => x.on && !x.over); j.over = true; j.end(); await tick(); assert.ok(js.filter((x) => x.on && !x.over).length <= 3); }
  await assert.rejects(C.run(C.QUERY, async () => { throw new Error('database away'); }), /database away/);
  assert.deepEqual([C.limits().usedMb, C.limits().running, C.limits().waiting], [0, 0, 0]);
});

test('a person before background work; whoever has the fewest running before a busy team', async () => {
  const log = [], a = [job('busy@example.com', 100, log), job('busy@example.com', 100, log), job('other@example.com', 100, log)]; await tick();
  const b = [job('', 100, log)]; await tick(); b.push(job('busy@example.com', 100, log)); await tick(); b.push(job('new@example.com', 100, log)); await tick();
  assert.equal(b.filter((j) => j.on).length, 0);
  for (const j of a) { j.end(); await tick(); }
  assert.deepEqual(log.slice(3, 4), ['new@example.com']); assert.equal(log[5], '-');
  await end(...b);
});

test('no room in time: a person is told, background work waits on, Health names it', async () => {
  const a = [job('a@example.com'), job('a@example.com'), job('a@example.com')]; await tick(); const p = job('late@example.com'), bg = job(''); await tick();
  await p.done; assert.equal(p.error.code, 503); assert.ok(p.error.user); assert.match(p.error.message, /Dixi is busy/); assert.equal(bg.on, false);
  const [i] = C.issues(); assert.match(i.detail, /1 query was refused/);
  await end(...a); await tick(); assert.equal(bg.on, true); await end(bg);
});

test('work inside work does not wait for itself', async () => {
  const inside = await C.run(300, () => C.run(300, () => C.run(100, async () => 'done'))); assert.equal(inside, 'done');
  assert.equal(await C.heavy.run(() => C.run(300, async () => C.limits().running)), 0, 'a step of a refresh has its room already');
});

test('work that never ends gives its room back after an hour, once', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let finish; const lost = C.run(200, () => new Promise((r) => { finish = r; })); await new Promise((r) => setImmediate(r)); assert.equal(C.limits().usedMb, 200);
  t.mock.timers.tick(59 * 60000); assert.equal(C.limits().usedMb, 200); t.mock.timers.tick(2 * 60000); assert.deepEqual([C.limits().usedMb, C.limits().running], [0, 0]);
  finish(); await lost; assert.deepEqual([C.limits().usedMb, C.limits().running], [0, 0]);
});

test('one larger than everything still runs, alone', async () => {
  const big = job('a@example.com', 5000); await tick(); assert.equal(big.on, true);
  const small = job('b@example.com'); await tick(); assert.equal(small.on, false);
  await end(big); await tick(); assert.equal(small.on, true); await end(small);
});

test('refreshes: people keep two places, and a waiting refresh gets its room when the queries of the moment end', async () => {
  let taken = 0, starts = 0; C.setLimit(500); C.heavy.init({ taken: () => taken, start: () => { starts++; C.heavy.look(); if (!taken && C.heavy.fits(300)) taken = 300; } });
  const a = [1, 2, 3, 4].map((i) => job(`p${i}@example.com`)); await tick(); assert.equal(a.filter((j) => j.on).length, 4);
  C.heavy.look(); assert.equal(C.heavy.fits(300), false);
  const late = job('late@example.com'); await tick(); assert.equal(late.on, false, 'the refresh is next: new queries leave its room');
  a[0].end(); await tick(); assert.equal(taken, 0); a[1].end(); await tick();
  assert.equal(taken, 300, 'started by itself'); assert.ok(starts >= 2); assert.equal(late.on, false);
  a[2].end(); await tick(); assert.equal(late.on, true, 'two at a time next to a refresh'); await end(...a, late);
  taken = 5000; const two = [job('x@example.com'), job('y@example.com'), job('z@example.com')]; await tick();
  assert.equal(two.filter((j) => j.on).length, 2, 'also next to a refresh that takes everything');
  taken = 0; C.heavy.done(); await tick(); assert.equal(two.filter((j) => j.on).length, 3); await end(...two);
  assert.equal(C.heavy.budget(), 300);
});

test('a limit set on the server wins and cannot be changed on the page', () => {
  process.env.DIXI_WORK_MEM_MB = '700'; process.env.BUILD_BUDGET_MB = '900';
  try { assert.equal(C.limits().capMb, 700); assert.equal(C.heavy.budget(), 900); assert.throws(() => C.setLimit(400), /DIXI_WORK_MEM_MB/); }
  finally { delete process.env.DIXI_WORK_MEM_MB; delete process.env.BUILD_BUDGET_MB; }
});

// ── the whole app ──────────────────────────────────────────────────────────────
test('the app: people are told when it is busy, an admin sees and sets the limit', async (t) => {
  const { spawn } = require('node:child_process'), { freePort } = require('./lib/port.js');
  const APP = path.join(__dirname, '..'), PORT = await freePort(), ADMIN = 'admin@example.com', W = path.join(dir, 'app'), DATA = path.join(W, '_data'); fs.mkdirSync(DATA, { recursive: true });
  const env = Object.assign({}, process.env, { PORT: String(PORT), DIXI_BIND: '127.0.0.1', WORK_DIR: W, DATA_DIR: DATA, DIXI_PROXY_SECRET: 's', ADMIN_EMAILS: ADMIN, DIXI_SECRET_KEY: 'k'.repeat(44), DIXI_WORK_WAIT_MS: '20', DIXI_EXPLORE_PER_MIN: '600', DIXI_FILES_MEMORY_MB: '150', DIXI_FILES_MAX_FILES: '1' });
  const app = spawn(process.execPath, ['-r', './dixi-auth.js', 'server.js'], { cwd: APP, env, stdio: 'ignore' });
  t.after(() => new Promise((r) => { app.once('exit', r); app.kill(); }));
  const call = async (p, body, who = ADMIN) => { const r = await fetch(`http://127.0.0.1:${PORT}${p}`, { method: body ? 'POST' : 'GET', headers: { 'x-dixi-proxy-secret': 's', 'x-remote-user': who, 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
    const text = await r.text(); let json = null; try { json = JSON.parse(text); } catch { /* a page */ } return { s: r.status, json, text }; };
  for (let i = 0; ; i++) { try { if ((await fetch(`http://127.0.0.1:${PORT}/healthz`)).ok) break; } catch { /* not up yet */ } assert.ok(i < 200, 'no start'); await new Promise((r) => setTimeout(r, 100)); }

  assert.equal((await call('/_health/limit', { mb: 300 }, 'viewer@example.com')).s, 403);
  const no = await call('/_health/limit', { mb: '12' }); assert.equal(no.s, 422); assert.match(no.json.error, /whole number/);
  assert.match((await call('/_health/limit', { mb: '300' })).json.message, /300 MB/); assert.equal((await call('/_health')).json.work.chosenMb, 300);
  assert.equal(JSON.parse(fs.readFileSync(path.join(DATA, 'limits.json'), 'utf8')).workMb, 300);

  const ok = async (p, b) => { const r = await call(p, b); assert.equal(r.s, 200, r.text); return r.json; };
  await ok('/_datasets/save', { isNew: true, code: 'sales', name: 'sales', mode: 'replace', columns: [{ name: 'store', type: 'STRING' }, { name: 'amount', type: 'NUMBER' }] });
  const k = await ok('/_datasets/check', { code: 'sales', fileName: 's.csv', b64: Buffer.from('store,amount\nA,1\nB,2').toString('base64') }); await ok('/_datasets/commit', { token: k.token });
  const { model } = await ok('/_models/save', { model: { name: 'M', source: { conn: 'dixi', kind: 'table', schema: 'main', table: 'sales' }, columns: [], build: Array.from({ length: 12 }, (_, i) => ({ kieu: 'nguoi', id: `p${i}@example.com` })) } });
  const all = await Promise.all(Array.from({ length: 12 }, (_, i) => call('/_models/query', { id: model.id, spec: { dims: [{ col: 'store' }], measures: [{ col: 'amount', fn: 'sum' }], limit: 100 + i } }, `p${i}@example.com`)));
  const good = all.filter((r) => r.json.rows), busy = all.filter((r) => r.json.error);
  assert.ok(good.length >= 3, 'those with room are answered'); assert.ok(busy.length >= 1); assert.equal(good.length + busy.length, 12);
  busy.forEach((r) => assert.match(r.json.error, /Dixi is busy.*Try again in a minute/));
  assert.ok((await call('/_health/board')).json.issues.some((i) => i.key === 'work:busy'));
  const w = (await call('/_health')).json.work; assert.deepEqual([w.usedMb, w.running, w.waiting], [0, 0, 0]);
  assert.match((await call('/_health/limit', { mb: '' })).json.message, /automatic/);

  // Files of a bucket: DuckDB takes memory of its own, so the query counts for more; the settings on the server reach the child.
  let held = null; const bucket = require('node:http').createServer(async (q, a) => {
    held = (await call('/_health')).json.work;
    a.end(`<ListBucketResult>${['a.csv', 'b.csv'].map((x) => `<Contents><Key>${x}</Key><Size>4</Size><ETag>1</ETag></Contents>`).join('')}</ListBucketResult>`);
  });
  await new Promise((r) => { bucket.listen(0, '127.0.0.1', r); }); t.after(() => bucket.close());
  const lake = await call('/_connections/test-draft', { id: 'lake', name: 'Lake', type: 'files', config: { authMode: 's3c', endpoint: `http://127.0.0.1:${bucket.address().port}`, bucket: 'shop' }, secret: {} });
  assert.match(lake.json.error || '', /Over 1 files/, lake.text); assert.deepEqual([held.usedMb, held.running], [250, 1]);
});
