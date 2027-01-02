// The rows of a detail table through the real server (reports/rows.ts). Each test is somebody
// who tries to read more than the report shows them: another store, another person's answer, a report that is not theirs, a page of
// another site, a package an AI sent.
//   cd app && npm run build && node --test ../build/test/rows.test.js
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), zlib = require('node:zlib');
const { removeDir } = require('../lib/atomic.js');
const { freePort } = require('./lib/port.js');

const APP = path.join(__dirname, '..'), SECRET = 'test-proxy-secret-rows-' + process.pid;
const ADMIN = 'admin@example.com', OWNER = 'owner@example.com', EDITOR = 'editor@example.com', ANA = 'ana@example.com', LEO = 'leo@example.com', OUT = 'out@example.com', GUEST = 'guest';
let PORT = 0, child = null, work = '', logs = '';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function call(p, { as = ADMIN, method = 'GET', body, raw, headers: more } = {}) {
  const headers = Object.assign(as === GUEST ? {} : { 'x-dixi-proxy-secret': SECRET, 'x-remote-user': as }, body !== undefined ? { 'content-type': 'application/json' } : {}, more);
  const r = await fetch(`http://127.0.0.1:${PORT}${p}`, { method, headers, body: raw || (body === undefined ? undefined : JSON.stringify(body)), redirect: 'manual' }), text = await r.text();
  let json = null; try { json = JSON.parse(text); } catch { /* a page */ }
  return { status: r.status, text, json };
}
const post = (p, body, as) => call(p, { method: 'POST', body, as });
async function ok(p) { const r = await p; assert.equal(r.status, 200, r.text.slice(0, 600) + logs.slice(-1500)); return r.json; }
const no = async (p, code, re) => { const r = await p; assert.equal(r.status, code, r.text.slice(0, 400)); assert.match(r.json ? r.json.error : r.text, re); };
async function table(code, cols, csv) {
  await ok(post('/_datasets/save', { isNew: true, code, name: code, mode: 'replace', columns: cols.map(([name, type]) => ({ name, type: type || 'STRING' })) }));
  const c = await ok(post('/_datasets/check', { code, fileName: code + '.csv', b64: Buffer.from(csv).toString('base64') })); assert.equal(c.ok, true, JSON.stringify(c)); await ok(post('/_datasets/commit', { token: c.token }));
}
const PAGE = '<!doctype html><html><head><title>t</title></head><body><script>async function ingestInlineGz(list) { document.title = String(list.length); }</script></body></html>';
const C = (name, type = 'string') => ({ name, label: name, type });
const DETAIL = { title: 'Receipts', connection: 'dixi', file: 'queries/detail_rows.sql', columns: [C('day', 'date'), C('receipt'), C('store'), C('qty', 'number')], filters: [C('region')], date: 'day', find: ['receipt'] };
const SQL = 'SELECT day, receipt, store, region, qty FROM lines';
function pkg(spec, sql = SQL) {
  return { note: 'for the tests', title: 'Shop', files: [{ path: 'spec.json', content: JSON.stringify(Object.assign({ title: 'Shop', builder: 'builder/report.html', queries: [{ label: 'sales', connection: 'dixi', file: 'queries/sales.sql' }] }, spec)) },
    { path: 'builder/report.html', content: PAGE }, { path: 'queries/sales.sql', content: 'SELECT store, qty FROM sales' }, { path: 'queries/detail_rows.sql', content: sql }] };
}
async function upload(id, p) {
  const raw = Buffer.from(JSON.stringify(p));
  return call(`/_upload_pkg?id=${id}&seq=1&total=1&sha256=${crypto.createHash('sha256').update(raw).digest('hex')}`, { method: 'POST', raw: zlib.gzipSync(raw) });
}
async function publish(id, p) {
  const r = await upload(id, p); assert.equal(r.status, 200, r.text);
  let ph = ''; for (let i = 0; i < 300 && !['san-sang', 'loi'].includes(ph); i++) { await sleep(100); ph = ((await call('/_status')).json[id + '-preview'] || {}).phase || ''; }
  assert.equal(ph, 'san-sang', logs.slice(-2500)); await ok(post('/_pkg_activate', { id }));
  const c = (await call('/_cockpit')).json.reports.find((x) => x.id === id), g = (e, role) => ({ kieu: 'nguoi', id: e, vai: role, den: '' });
  await ok(post('/_grants', { id, ds: c.quyen.concat([g(ANA, 'xem'), g(LEO, 'xem'), g(EDITOR, 'sua'), g(OWNER, 'chu')]), v: c.quyenV }));
}
const WEEK = { col: 'day', op: 'span', from: '2026-03-01', to: '2026-03-08' };
const ask = (as, more = {}, id = 'shop') => post(`/r/${id}/_rows`, Object.assign({ block: 'rows', filters: [WEEK] }, more), as);
const stores = (j) => [...new Set(j.rows.map((r) => r[2]))].sort();

test.before(async () => {
  work = fs.mkdtempSync(path.join(os.tmpdir(), 'dixi-rows-')); PORT = await freePort();
  const env = Object.assign({}, process.env, { PORT: String(PORT), DIXI_BIND: '127.0.0.1', WORK_DIR: work, DATA_DIR: path.join(work, '_data'), DIXI_PROXY_SECRET: SECRET, ADMIN_EMAILS: ADMIN, DIXI_GUEST_USER: GUEST,
    DIXI_EMAIL_DOMAINS: 'example.com', DIXI_SECRET_KEY: 'k'.repeat(44), DIXI_LICENSE: '', NODE_ENV: 'test', DIXI_PUBLIC_URL: '' });
  child = spawn(process.execPath, ['-r', './dixi-auth.js', 'server.js'], { cwd: APP, env, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.on('data', (b) => { logs += b; }); child.stderr.on('data', (b) => { logs += b; });
  for (let i = 0; i < 600; i++) { try { if ((await fetch(`http://127.0.0.1:${PORT}/healthz`)).ok) break; } catch { /* not up yet */ } if (child.exitCode !== null) throw new Error('Dixi did not start:\n' + logs.slice(-3000)); await sleep(100); }
  const lines = ['day,receipt,store,region,qty'];
  for (let i = 0; i < 3000; i++) lines.push(`2026-03-${String(1 + (i % 28)).padStart(2, '0')},R${10000 + i},${['Pier 1', 'Old Town', 'Hill Road'][i % 3]},${['North', 'South', 'South'][i % 3]},${i % 9}`);
  await table('lines', [['day', 'DATE'], ['receipt'], ['store'], ['region'], ['qty', 'NUMBER']], lines.join('\n') + '\n');
  await table('sales', [['store'], ['qty', 'NUMBER']], 'store,qty\nPier 1,1\nOld Town,2\n');
  await publish('shop', pkg({ rls: { dimension: 'store', datasets: { sales: 'store' } }, detail: { rows: Object.assign({ rls: { store: { col: 'store', type: 'string' } } }, DETAIL) } }));
  await publish('open', pkg({ detail: { rows: DETAIL } }));
  await ok(post('/_scopes/add', { who: ANA, dimension: 'store', values: ['Pier 1'] }));
});
test.after(async () => { if (child) { child.kill(); await new Promise((r) => { if (child.exitCode !== null) r(); else child.on('exit', r); }); } await sleep(300); try { removeDir(work); } catch { /* ignore */ } });

test('each person reads the rows of their own stores; without a store, none; the owner, all', async () => {
  const all = await ok(ask(OWNER)); assert.deepEqual(stores(all), ['Hill Road', 'Old Town', 'Pier 1']); assert.equal(all.more, false);
  assert.deepEqual(stores(await ok(ask(ANA))), ['Pier 1']);
  const leo = await ok(ask(LEO)); assert.deepEqual(leo.rows, []); assert.equal(leo.none, true);
  // An editor is a reader here: who may change the page still sees only their rows.
  assert.deepEqual((await ok(ask(EDITOR))).rows, []);
});
test('what a person adds to the question does not change whose rows they get', async () => {
  const tricks = { scope: null, rls: {}, sql: 'SELECT * FROM lines', connection: 'other', file: 'spec.json', public: true, columns: ['region'], today: '2030-01-01', as: '' };
  assert.deepEqual(stores(await ok(ask(ANA, tricks))), ['Pier 1']);
  assert.deepEqual((await ok(ask(ANA, { filters: [WEEK, { col: 'store', op: 'in', values: ['Old Town'] }] }))).rows, []);
  assert.deepEqual((await ok(ask(ANA, { filters: [{ col: 'receipt', op: 'eq', value: 'R10001' }] }))).rows, []);
  assert.deepEqual(await ok(ask(ANA, { filters: [{ col: 'receipt', op: 'eq', value: 'R10001' }], count: true })).then((x) => x.n), 0);
  await no(ask(ANA, { filters: [WEEK, { col: 'cost', op: 'eq', value: '1' }] }), 422, /no such column/);
  await no(ask(ANA, { filters: [] }), 422, /Select a period/);
});
test('«as another user» is for the owner, and shows what that person gets', async () => {
  await no(ask(ANA, { as: OWNER }), 403, /Only the report owner/); await no(ask(EDITOR, { as: OWNER }), 403, /Only the report owner/);
  assert.deepEqual(stores(await ok(ask(OWNER, { as: ANA }))), ['Pier 1']);
  await no(ask(OWNER, { as: OUT }), 403, /does not have view access/);
});
test('no access to the report, no rows: a stranger, a guest, another report, another block', async () => {
  await no(ask(OUT), 403, /do not have access/); await no(ask(OUT, {}, 'open'), 403, /do not have access/);
  const g = await ask(GUEST); assert.ok([401, 403].includes(g.status), g.text); assert.ok(!/Pier 1/.test(g.text));
  assert.equal((await ask(ANA, {}, 'nothing')).status, 404);
  for (const block of ['other', '__proto__', 'constructor', '', null, ['rows'], { rows: 1 }]) await no(ask(ANA, { block }), 404, /no longer part/);
  await no(ask(ANA, {}, 'shop-preview'), 404, /./);           // no draft there now
});
test('a page of another site, or the code of the report itself, cannot ask in the name of the reader', async () => {
  for (const origin of ['null', 'https://evil.example']) await no(call('/r/shop/_rows', { method: 'POST', as: ANA, body: { block: 'rows', filters: [WEEK] }, headers: { origin } }), 403, /Cross-site/);
  const plain = await call('/r/shop/_rows', { method: 'POST', as: ANA, raw: JSON.stringify({ block: 'rows', filters: [WEEK] }), headers: { 'content-type': 'text/plain' } }); assert.equal(plain.status, 415);
  assert.notEqual((await call('/r/shop/_rows', { as: ANA })).status, 200);
});
test('a report with a detail table stands in a frame, closed to other addresses, and only the page around it may ask', async () => {
  const open = (q, dest) => fetch(`http://127.0.0.1:${PORT}/r/shop${q}`, { headers: { 'x-dixi-proxy-secret': SECRET, 'x-remote-user': ANA, accept: 'text/html', 'sec-fetch-dest': dest } });
  const around = await open('', 'document'), csp = around.headers.get('content-security-policy'), html = await around.text();
  assert.match(csp, /connect-src 'self'; frame-src 'self'(;|$)/); assert.match(html, /rows-answer/); assert.match(html, /<iframe id="r"/); assert.doesNotMatch(html, /Pier 1/);
  const inside = await open('?frame=1', 'iframe'), own = inside.headers.get('content-security-policy');
  assert.match(own, /connect-src data: blob:;/); assert.match(own, /sandbox /); assert.doesNotMatch(own, /allow-same-origin/); assert.doesNotMatch(await inside.text(), /rows-answer/);
});
test('the same question is asked once, and one person never gets the answer of another', async () => {
  const q = { filters: [WEEK, { col: 'qty', op: 'gte', value: 3 }] };
  const a = await ok(ask(OWNER, q)); assert.equal(a.kept, undefined); assert.equal((await ok(ask(OWNER, q))).kept, true);
  const ana = await ok(ask(ANA, q)); assert.equal(ana.kept, undefined, 'the rows of the owner stand under the same question'); assert.deepEqual(stores(ana), ['Pier 1']);
  assert.equal((await ok(ask(OWNER, Object.assign({ as: ANA }, q)))).kept, true);                     // the very same rows: nobody asks the source twice
  // A new store for Ana: her next question is another one, at once.
  await ok(post('/_scopes/add', { who: ANA, dimension: 'store', values: ['Hill Road'] }));
  assert.deepEqual(stores(await ok(ask(ANA, q))), ['Hill Road', 'Pier 1']);
  const dir = path.join(work, 'tmp', 'rows'), files = fs.readdirSync(dir); assert.ok(files.length > 2); assert.ok(files.every((f) => /^[a-f0-9]{64}\.json$/.test(f)), 'a name of a file says who or what');
});
test('1,000 rows at most, and the number of all of them when somebody wants it', async () => {
  const q = { filters: [{ col: 'day', op: 'span', from: '2026-03-01', to: '2026-04-01' }] }, r = await ok(ask(OWNER, q));
  assert.deepEqual([r.rows.length, r.more], [1000, true]); assert.equal((await ok(ask(OWNER, Object.assign({ count: true }, q)))).n, 3000);
  assert.ok(r.rows.every((x) => x.length === 4), 'the filter column is not in the answer');
});
test('the log says who asked and for which columns, not for which values', async () => {
  await ok(ask(ANA, { filters: [{ col: 'receipt', op: 'eq', value: 'R10003' }] }));
  const last = fs.readFileSync(path.join(work, '_data', 'explore-log.jsonl'), 'utf8').trim().split('\n').pop();
  assert.ok(!last.includes('R10003'), last); const o = JSON.parse(last); assert.deepEqual([o.user, o.report, o.block, o.filters], [ANA, 'shop', 'rows', ['receipt eq']]);
});
test('an error of the source is for the people who work on the report', async () => {
  await publish('broken', pkg({ detail: { rows: DETAIL } }, 'SELECT day, receipt, store, region, qty FROM secret_name'));
  const r = await ask(ANA, {}, 'broken'); assert.equal(r.status, 502); assert.ok(!/secret_name/.test(r.text), r.text);
  assert.match((await ask(OWNER, {}, 'broken')).text, /secret_name/);
});
test('a package that leaves out whose rows a detail table holds is refused', async () => {
  const rls = { dimension: 'store', datasets: { sales: 'store' } };
  await no(upload('shop', pkg({ rls, detail: { rows: DETAIL } })), 422, /does not say which column limits its rows/);
  await no(upload('shop', pkg({ rls, detail: { rows: Object.assign({}, DETAIL, { file: 'queries/none.sql' }) } })), 422, /must point to/);
});
test('an AI or a token keeps the detail tables that are there, and adds or changes none', () => {
  const D = require('../query/detail.js'), was = { spec: { detail: { rows: DETAIL } }, read: () => SQL }, now = (d, sql = SQL) => D.moved({ detail: d }, () => sql, [was]);
  assert.equal(now({ rows: DETAIL }), false); assert.equal(D.moved({}, () => '', [was]), false);
  assert.equal(now({ rows: DETAIL }, 'SELECT * FROM salaries'), true); assert.equal(now({ rows: Object.assign({}, DETAIL, { public: true }) }), true); assert.equal(now({ rows: DETAIL, more: DETAIL }), true);
  assert.equal(D.moved({ detail: { rows: DETAIL } }, () => SQL, []), true);
});
