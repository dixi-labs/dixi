// Row-level security with several dimensions and with levels (store → region), through the real server
// (the row-level security v2 design notes). What matters most here: nobody gets a row that one of the dimensions forbids, and whenever
// Dixi cannot tell, it refuses.
//
//   cd app && node --test test/rls-dims.test.js
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const fs = require('node:fs'), net = require('node:net'), os = require('node:os'), path = require('node:path'), zlib = require('node:zlib');
const { checkSpec, cfgFromSpec } = require('../rls.js');

const APP = path.join(__dirname, '..'), SECRET = 'test-proxy-secret-dims-' + process.pid;
const ADMIN = 'admin@example.com', ANA = 'ana@example.com', LEO = 'leo@example.com', MIA = 'mia@example.com', NEW = 'new@example.com', OWNER = 'owner@example.com';
let PORT = 0, child = null, work = '', logs = '';
const freePort = () => new Promise((ok, fail) => { const s = net.createServer(); s.unref(); s.on('error', fail); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });
async function call(p, { as = ADMIN, method = 'GET', body, raw } = {}) {
  const headers = as ? { 'x-dixi-proxy-secret': SECRET, 'x-remote-user': as } : {};
  if (body !== undefined) headers['content-type'] = 'application/json';
  const r = await fetch(`http://127.0.0.1:${PORT}${p}`, { method, headers, body: raw || (body === undefined ? undefined : JSON.stringify(body)), redirect: 'manual' }), text = await r.text();
  let json = null; try { json = JSON.parse(text); } catch (e) { /* a page */ }
  return { status: r.status, text, json };
}
const post = (p, body, as) => call(p, { method: 'POST', body, as }), sc = (p, body, as) => post('/_scopes' + p, body, as);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function ok(p) { const r = await p; assert.equal(r.status, 200, r.text.slice(0, 600)); return r.json; }
const no = async (p, code, re) => { const r = await p; assert.equal(r.status, code, r.text.slice(0, 400)); assert.match(r.json.error, re); };
const S = (name) => ({ name, type: 'STRING' });
async function fill(code, csv) { const c = await ok(post('/_datasets/check', { code, fileName: code + '.csv', b64: Buffer.from(csv).toString('base64') })); assert.equal(c.ok, true, JSON.stringify(c)); await ok(post('/_datasets/commit', { token: c.token })); }
async function table(code, cols, csv) { await ok(post('/_datasets/save', { isNew: true, code, name: code, mode: 'replace', columns: cols.map(S) })); await fill(code, csv); }
const PAGE = '<!doctype html><html><head><title>t</title></head><body><script>async function ingestInlineGz(list) { document.title = String(list.length); }</script></body></html>';
const Q = { sales: 'SELECT region, category, store, mark FROM sales', targets: 'SELECT region, mark FROM targets', lines: 'SELECT store, mark FROM lines' };
function pkg(rls, labels) {
  return { note: 'for the tests', title: 'T', files: [{ path: 'spec.json', content: JSON.stringify(Object.assign({ title: 'T', builder: 'builder/report.html', queries: labels.map((l) => ({ label: l, connection: 'dixi', file: `queries/${l}.sql` })) }, rls ? { rls } : {})) },
    { path: 'builder/report.html', content: PAGE }].concat(labels.map((l) => ({ path: `queries/${l}.sql`, content: Q[l] }))) };
}
async function upload(id, p) {
  const raw = Buffer.from(JSON.stringify(p)), r = await call(`/_upload_pkg?id=${id}&seq=1&total=1&sha256=${crypto.createHash('sha256').update(raw).digest('hex')}`, { method: 'POST', raw: zlib.gzipSync(raw) });
  if (r.status !== 200) return r;
  let ph = ''; for (let i = 0; i < 300 && !['san-sang', 'loi'].includes(ph); i++) { await sleep(120); ph = ((await call('/_status')).json[id + '-preview'] || {}).phase || ''; }
  assert.equal(ph, 'san-sang', logs.slice(-2500)); return r;
}
async function report(id, rls, labels) {
  const r = await upload(id, pkg(rls, labels)); assert.equal(r.status, 200, r.text); await ok(post('/_pkg_activate', { id }));
  const c = (await call('/_cockpit')).json.reports.find((x) => x.id === id), g = (e, vai) => ({ kieu: 'nguoi', id: e, vai, den: '' });
  await ok(post('/_grants', { id, ds: c.quyen.concat([g(ANA, 'xem'), g(LEO, 'xem'), g(MIA, 'xem'), g(NEW, 'xem'), g(OWNER, 'chu')]), v: c.quyenV }));
}
const opened = (t) => [...t.matchAll(/H4sI[A-Za-z0-9+/=]+/g)].map((m) => { try { return zlib.gunzipSync(Buffer.from(m[0], 'base64')).toString(); } catch (e) { return ''; } }).join(' ');
const marks = (t) => [...new Set(opened(t).match(/[a-z]+#[a-z0-9-]+/g) || [])].sort().join(' ');
async function sees(as, id, url) { const r = await call(url || `/r/${id}?frame=1`, { as }); return r.status === 200 ? marks(r.text) : r.status; }
const TWO = { dimensions: ['region', 'category'], datasets: { sales: { region: 'region', category: 'category' }, targets: { region: 'region', category: false }, lines: { via: 'sales', key: 'store' } } };
const clean = async (who) => { const rows = (await ok(call('/_scopes/person?who=' + who))).rows; if (rows.length) await ok(sc('/remove', { ids: rows.map((r) => r.id) })); };

test.before(async () => {
  work = fs.mkdtempSync(path.join(os.tmpdir(), 'dixi-dims-')); PORT = await freePort();
  const env = Object.assign({}, process.env, { PORT: String(PORT), DIXI_BIND: '127.0.0.1', WORK_DIR: work, DATA_DIR: path.join(work, '_data'), DIXI_PROXY_SECRET: SECRET, ADMIN_EMAILS: ADMIN,
    DIXI_EMAIL_DOMAINS: 'example.com', DIXI_SECRET_KEY: 'k'.repeat(44), NODE_ENV: 'test', DIXI_PUBLIC_URL: '' });
  child = spawn(process.execPath, ['-r', './dixi-auth.js', 'server.js'], { cwd: APP, env, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.on('data', (b) => { logs += b; }); child.stderr.on('data', (b) => { logs += b; });
  for (let i = 0; i < 300; i++) { try { if ((await fetch(`http://127.0.0.1:${PORT}/healthz`)).ok) break; } catch (e) { /* not up yet */ } if (child.exitCode !== null) throw new Error('Dixi did not start:\n' + logs.slice(-3000)); await sleep(100); }
  // One store sells one category here, so «lines» can take the limits of its store.
  await table('sales', ['region', 'category', 'store', 'mark'], 'region,category,store,mark\nNorth,Fresh,N1,s#n-fresh\nNorth,Dairy,N2,s#n-dairy\nSouth,Fresh,S1,s#s-fresh\nSouth,Dairy,S2,s#s-dairy\n,Fresh,X1,s#none-fresh\n');
  await table('targets', ['region', 'mark'], 'region,mark\nNorth,t#n\nSouth,t#s\n');
  await table('lines', ['store', 'mark'], 'store,mark\nN1,l#n1\nS2,l#s2\nZZ,l#lost\n');
  await table('geo', ['shop', 'area'], 'shop,area\nN1,North\nN2,North\nS1,South\nS2,South\n');
  await report('two', TWO, ['sales', 'targets', 'lines']);
  await report('bystore', { dimension: 'store', datasets: { sales: 'store' } }, ['sales']);
});
test.after(() => { if (child) child.kill(); try { fs.rmSync(work, { recursive: true, force: true }); } catch (e) { /* ignore */ } });

test('spec.json: every dataset answers every dimension, nothing is assumed', () => {
  const c = (rls) => checkSpec({ queries: [{ label: 'a', file: 'queries/a.sql' }], rls });
  assert.equal(c({ dimensions: ['region', 'category'], datasets: { a: { region: 'r', category: false } } }), 'spec.json: no dataset is limited by "category". Remove it from rls.dimensions.');
  assert.equal(c({ dimensions: ['region', 'category'], datasets: { a: { region: 'r', category: 'c' } } }), '');
  assert.match(c({ dimensions: ['region', 'category'], datasets: { a: { region: 'r' } } }), /does not say which column holds "category"/);
  assert.match(c({ dimensions: ['region', 'category'], datasets: { a: 'r' } }), /must give a column for each dimension/);
  assert.match(c({ dimensions: ['region', 'category'], datasets: { a: { region: 'r', category: 'c', brand: 'b' } } }), /"brand", which is not in/);
  assert.match(c({ dimensions: ['region', 'Region'], datasets: { a: { region: 'r' } } }), /twice/);
  assert.match(c({ dimension: 'region', dimensions: ['region'], datasets: { a: 'r' } }), /not both/);
  assert.match(c({ dimensions: ['region', 'category'], datasets: { b: { region: 'r', category: 'c' } } }), /query "a" is not in/);
  assert.match(c({ dimensions: ['region', 'via'], datasets: { a: { region: 'r', via: 'c' } } }), /not a valid name/);
  // One name in the list is the old form.
  assert.deepEqual(cfgFromSpec({ rls: { dimensions: ['region'], datasets: { a: { region: 'r' } } } }), { dimension: 'region', dimensions: ['region'], datasets: { a: 'r' }, public: [] });
  assert.equal(c({ dimension: 'region', datasets: { a: 'r' } }), '');
});

test('two dimensions: a row must match both; a person without a row in one sees nothing', async () => {
  assert.equal(await sees(ADMIN, 'two'), 'l#lost l#n1 l#s2 s#n-dairy s#n-fresh s#none-fresh s#s-dairy s#s-fresh t#n t#s');
  assert.equal(await sees(OWNER, 'two'), await sees(ADMIN, 'two'));
  assert.equal(await sees(ANA, 'two'), '');
  await ok(sc('/add', { who: ANA, dimension: 'region', values: ['North'] }));
  assert.equal(await sees(ANA, 'two'), '', 'region alone is not enough');
  const t = await ok(call('/_rls/try?id=two&who=' + ANA));
  assert.deepEqual([t.opens, t.lacking, t.rows.map((r) => r.n)], [true, ['category'], [0, 0, 0]]);
  await ok(sc('/add', { who: ANA, dimension: 'category', values: ['Fresh'] }));
  // targets has no category: it is limited by region only, as its package says.
  assert.equal(await sees(ANA, 'two'), 'l#n1 s#n-fresh t#n');
  // Several people, both dimensions at once, a group of values.
  await ok(sc('/add', { who: LEO, grants: [{ dimension: 'region', values: ['North', 'South'] }, { dimension: 'category', values: ['Dairy'] }] }));
  assert.equal(await sees(LEO, 'two'), 'l#s2 s#n-dairy s#s-dairy t#n t#s');
  const r = await ok(call('/_rls/try?id=two&who=' + LEO));
  assert.deepEqual(r.rows, [{ name: 'sales', total: 5, n: 2 }, { name: 'targets', total: 2, n: 2 }, { name: 'lines', total: 3, n: 1 }]);
  assert.equal(r.text, 'region: North, South · category: Dairy');
  // «All data» in one dimension: rows without a region count too, rows of another category do not.
  await ok(sc('/add', { who: MIA, grants: [{ dimension: 'region', values: ['*'] }, { dimension: 'category', values: ['Fresh'] }] }));
  assert.equal(await sees(MIA, 'two'), 'l#n1 s#n-fresh s#none-fresh s#s-fresh t#n t#s');
  // «as» shows the same file, and only to somebody who may look.
  assert.equal(await sees(OWNER, 'two', '/r/two?frame=1&as=' + ANA), 'l#n1 s#n-fresh t#n');
  assert.equal(await sees(ANA, 'two', '/r/two?frame=1&as=' + LEO), 403);
});

test('the page says which part of the data it shows', async () => {
  const a = (await call('/r/two?frame=1', { as: ANA })).text, n = (await call('/r/two?frame=1', { as: NEW })).text, all = (await call('/r/two?frame=1')).text;
  assert.match(a, /<b>Your data:<\/b> region North · category Fresh<\/summary>/);
  assert.match(n, /No rows are assigned to you in this report\.<\/b> It shows rows by region and category\./);
  assert.doesNotMatch(all, /dixiScope/);
  assert.match((await call('/r/two?frame=1', { as: MIA })).text, /<b>Your data:<\/b> category Fresh<\/summary>/, 'a dimension without a limit is not named');
});

test('a dimension may leave people without a row unlimited, but never a stranger', async () => {
  await no(sc('/dimension', { dimension: 'nothing', missing: 'all' }), 404, /does not exist/);
  await ok(sc('/dimension', { dimension: 'category', missing: 'all' }));
  assert.equal(await sees(NEW, 'two'), '', 'no row anywhere: still nothing');
  await ok(sc('/add', { who: NEW, dimension: 'region', values: ['South'] }));
  assert.equal(await sees(NEW, 'two'), 'l#s2 s#s-dairy s#s-fresh t#s');
  assert.equal(await sees(ANA, 'two'), 'l#n1 s#n-fresh t#n', 'a row in the dimension still limits');
  // A report with one dimension never uses it: that would show every row to everybody.
  await ok(sc('/dimension', { dimension: 'region', missing: 'all' }));
  await ok(sc('/dimension', { dimension: 'store', missing: 'all' }));
  assert.equal(await sees(NEW, 'bystore'), '');
  for (const d of ['category', 'region', 'store']) await ok(sc('/dimension', { dimension: d, missing: 'none' }));
  assert.equal(await sees(NEW, 'two'), '');
});

test('levels: a region reaches its stores, a store never its region', async () => {
  assert.equal(await sees(ANA, 'bystore'), '', 'nothing says which store is in North');
  const L = (text, more) => sc('/level/check', Object.assign({ dimension: 'store', parent: 'region', text }, more));
  const bad = await ok(L('N1\tNorth\nN1\tSouth\nN2\n'));
  assert.equal(bad.token, undefined); assert.equal(bad.errorCount, 2); assert.match(bad.errors[0].message, /already belongs to "North"/);
  await no(L('N1\tNorth', { parent: 'store' }), 422, /belong to itself/);
  const good = await ok(L('store\tregion\nN1\tNorth\nN2\tNorth\nS1\tSouth\n'));
  assert.deepEqual([good.rows, good.parents, good.add, good.missing], [3, 2, 3, ['S2', 'X1']]);
  await no(sc('/level/commit', { token: good.token }, ANA), 403, /Only admins/);
  await ok(sc('/level/commit', { token: good.token }));
  assert.equal(await sees(ANA, 'bystore'), 's#n-dairy s#n-fresh');
  assert.equal(await sees(LEO, 'bystore'), 's#n-dairy s#n-fresh s#s-fresh', 'S2 is not in the list');
  assert.equal(await sees(MIA, 'bystore'), 's#n-dairy s#n-fresh s#none-fresh s#s-dairy s#s-fresh', 'all regions = all stores');
  // The other way round gives nothing.
  await clean(NEW); await ok(sc('/add', { who: NEW, dimension: 'store', values: ['S1'] }));
  assert.equal(await sees(NEW, 'bystore'), 's#s-fresh'); assert.equal(await sees(NEW, 'two'), '');
  await no(L('North\tEast', { dimension: 'region', parent: 'store' }), 422, /circle/);
  // Why: the person page names the row above.
  const p = await ok(call('/_scopes/person?who=' + ANA)), st = p.dims.find((d) => d.name === 'store');
  assert.deepEqual([st.count, st.values, st.why[0].from], [2, ['N1', 'N2'], { dimension: 'region', value: 'North' }]);
  assert.equal(p.reports.find((r) => r.id === 'bystore').text, 'store: N1, N2');
  // A new store in the list: nobody's rows change, everybody of the region sees it.
  await ok(sc('/level/commit', { token: (await ok(L('N1;North\nN2;North\nS1;South\nS2;South'))).token }));
  assert.equal(await sees(LEO, 'bystore'), 's#n-dairy s#n-fresh s#s-dairy s#s-fresh');
  // A third level.
  await ok(sc('/level/commit', { token: (await ok(sc('/level/check', { dimension: 'region', parent: 'country', text: 'North,Upland\nSouth,Upland' }))).token }));
  await clean(NEW); await ok(sc('/add', { who: NEW, dimension: 'country', values: ['Upland'] }));
  assert.equal(await sees(NEW, 'bystore'), 's#n-dairy s#n-fresh s#s-dairy s#s-fresh');
  await ok(sc('/level/clear', { dimension: 'region' }));
  assert.equal(await sees(NEW, 'bystore'), '', 'no longer connected: closed again');
  await clean(NEW);
});

test('a list from the database: copied, and held back when it looks wrong', async () => {
  const q = { dimension: 'store', parent: 'region', connection: 'dixi', sql: 'SELECT shop AS value, area AS parent FROM geo', time: '05:00' };
  await no(sc('/level/test', Object.assign({}, q, { sql: 'SELECT shop, area FROM geo' })), 422, /two columns/);
  await no(sc('/level/save', Object.assign({}, q, { sql: 'DELETE FROM geo' })), 422, /SELECT|Only read/);
  assert.deepEqual([(await ok(sc('/level/test', q))).rows, (await ok(sc('/level/save', q))).ok], [4, true]);
  assert.equal((await ok(sc('/level/run', { dimension: 'store' }))).ok, true);
  assert.equal(await sees(ANA, 'bystore'), 's#n-dairy s#n-fresh');
  await fill('geo', 'shop,area\nN1,North\n');
  const h = await ok(sc('/level/run', { dimension: 'store' }));
  assert.equal(h.ok, false); assert.match(h.held.why, /fewer than half/);
  assert.equal(await sees(ANA, 'bystore'), 's#n-dairy s#n-fresh', 'nothing changed');
  assert.ok((await ok(call('/_health/board'))).issues.some((i) => /store → region requires review/.test(i.title)));
  await fill('geo', 'shop,area\nN1,North\nN1,South\nN2,North\nS1,South\n');
  await no(sc('/level/run', { dimension: 'store' }), 422, /already belongs to/);
  assert.equal(await sees(ANA, 'bystore'), 's#n-dairy s#n-fresh', 'a value with two parents changes nothing');
  await fill('geo', 'shop,area\nN1,North\n');
  assert.equal((await ok(sc('/level/run', { dimension: 'store', force: true }))).ok, true);
  assert.equal(await sees(ANA, 'bystore'), 's#n-fresh');
});

test('rules of one report with two dimensions', async () => {
  await clean(ANA); await clean(LEO); await clean(MIA);
  const save = (rules, as) => post('/_rls', { id: 'two', rules }, as), me = (scope) => [{ kieu: 'nguoi', id: ANA, scope }];
  await no(save([{ kieu: 'nguoi', id: ANA, values: ['North'] }]), 422, /give the values of each/);
  await no(save(me({ region: ['North'], brand: ['x'] })), 422, /does not limit rows by "brand"/);
  await no(save(me({ region: ['North'] }), LEO), 403, /owner/);
  let r = await ok(save(me({ region: ['North'], category: ['Dairy'] }), OWNER));
  assert.deepEqual(r.rules, me({ region: ['North'], category: ['Dairy'] }));
  assert.equal(await sees(ANA, 'two'), 's#n-dairy t#n'); assert.equal(await sees(ANA, 'bystore'), '', 'this report only');
  // A row on the level above, for this report only, is made in Data scopes and survives «Save» on the Sharing tab.
  await no(sc('/add', { who: ANA, report: 'bystore', dimension: 'category', values: ['Fresh'] }), 422, /limits rows by store/);
  await ok(sc('/add', { who: ANA, report: 'bystore', dimension: 'region', values: ['North'] }));
  assert.equal(await sees(ANA, 'bystore'), 's#n-fresh');
  await ok(post('/_rls', { id: 'bystore', rules: [{ kieu: 'nguoi', id: ANA, values: ['S1'] }] }));
  assert.equal(await sees(ANA, 'bystore'), 's#n-fresh s#s-fresh');
  const g = await ok(call('/_rls?id=bystore')); assert.deepEqual([g.rules.length, g.beyond], [1, [{ name: 'region', rows: 1, used: true }]]);
  // Everyone in one dimension, a person in the other.
  r = await ok(save([{ kieu: 'all', id: '', scope: { region: ['*'], category: [] } }, ...me({ region: [], category: ['Fresh'] })]));
  assert.equal(await sees(ANA, 'two'), 'l#n1 s#n-fresh s#none-fresh s#s-fresh t#n t#s'); assert.equal(await sees(LEO, 'two'), '');
  assert.deepEqual((await ok(call('/_rls?id=two'))).without.map((x) => x.id).sort(), [LEO, MIA, NEW]);
  await ok(save([])); await clean(ANA);
});

test('the pages of an admin: people, reports', async () => {
  await ok(sc('/add', { who: ANA, grants: [{ dimension: 'region', values: ['North', 'Nort'] }, { dimension: 'category', values: ['*'] }], note: 'spring' }));
  const l = await ok(call('/_scopes/people?full=1&q=ana')), me = l.people[0];
  assert.deepEqual([l.total, me.who, me.rows, me.access.map((a) => [a.dimension, a.count, a.values[0].value, a.values[0].unknown])], [1, ANA, 3, [['category', 1, '*', false], ['region', 2, 'Nort', true]]], 'an unknown value first');
  const region = l.dims.find((d) => d.key === 'region'); assert.deepEqual(region.odd, ['Nort']);
  const a = (await ok(call('/_scopes/reports'))).reports.find((r) => r.id === 'two');
  assert.deepEqual([a.dims, a.viewers, a.none, a.names, a.stale], [['region', 'category'], 4, 3, [LEO, MIA, NEW], false]);
  for (const p of ['/people', '/person?who=' + ANA, '/reports', '/level?dimension=store']) assert.equal((await call('/_scopes' + p, { as: ANA })).status, 403, p);
  assert.equal((await call('/_rls/try?id=two&who=' + ANA, { as: LEO })).status, 403);
});

test('a share link carries values for both dimensions', async () => {
  const mk = (scope, as) => post('/_shares', { report: 'two', days: 7, scope }, as);
  await no(mk('North'), 400, /\(region\)/); await no(mk({ region: 'North' }), 400, /\(category\)/);
  const l = await ok(mk({ region: 'North', category: '*' }));
  assert.deepEqual(l.item.scope, ['region: North', 'category: *']);
  const r = await call('/' + l.path, { as: '' }); assert.equal(marks(r.text), 'l#n1 s#n-dairy s#n-fresh t#n'); assert.match(r.text, /Your data:<\/b> region North</);
});

test('a package that drops a dimension, or stops limiting a dataset by it, waits for the owner', async () => {
  const one = { dimension: 'region', datasets: { sales: 'region', targets: 'region', lines: { via: 'sales', key: 'store' } } };
  const before = await sees(ANA, 'two'); assert.equal(before, 'l#n1 s#n-dairy s#n-fresh t#n');
  await ok(sc('/remove', { ids: (await ok(call('/_scopes/person?who=' + ANA))).rows.filter((r) => r.value === '*').map((r) => r.id) }));
  await ok(sc('/add', { who: ANA, dimension: 'category', values: ['Dairy'] }));
  let up = await upload('two', pkg(Object.assign({}, TWO, { datasets: Object.assign({}, TWO.datasets, { sales: { region: 'region', category: 'category' }, lines: { region: 'region', category: 'category' }, targets: { region: 'region', category: false } }) }), ['sales', 'targets']));
  up = await upload('two', pkg(one, ['sales', 'targets', 'lines']));
  assert.match(up.json.rls_warning, /limited by category/);
  const p = await post('/_pkg_activate', { id: 'two' }); assert.equal(p.status, 409); assert.deepEqual(p.json.rls.dropped, ['category']);
  assert.equal(await sees(ANA, 'two'), 's#n-dairy t#n', 'the published report is untouched');
  assert.notEqual(await sees(ANA, 'two', '/r/two-preview?frame=1'), 's#n-dairy s#n-fresh t#n', 'and the preview does not show more');
  await ok(post('/_pkg_activate', { id: 'two', rlsOk: true }));
  assert.equal(await sees(ANA, 'two'), 'l#n1 s#n-dairy s#n-fresh t#n', 'the owner said yes: region only');
  // Back to two dimensions: stricter, no question. The link and the period are made for what they were made for.
  await upload('two', pkg(TWO, ['sales', 'targets', 'lines'])); await ok(post('/_pkg_activate', { id: 'two' }));
  assert.equal(await sees(ANA, 'two'), 's#n-dairy t#n');
});

test('a period that was kept without one of the dimensions is refused to people limited by it', async () => {
  const dir = path.join(work, 'two', 'periods'), kept = fs.readdirSync(dir).filter((f) => f.endsWith('.rls'))[0], f = path.join(dir, kept, 'meta.json'), m = JSON.parse(fs.readFileSync(f, 'utf8'));
  fs.rmSync(path.join(dir, kept, 'views'), { recursive: true, force: true });
  fs.writeFileSync(f, JSON.stringify(Object.assign({}, m, { cfg: { dimension: 'region', datasets: { sales: 'region' }, public: ['targets', 'lines'] }, values: ['North', 'South'] })));
  assert.equal(await sees(ANA, 'two'), 403);
  assert.equal((await ok(call('/_scopes/reports'))).reports.find((r) => r.id === 'two').stale, true);
  assert.equal(await sees(ADMIN, 'two'), 'l#lost l#n1 l#s2 s#n-dairy s#n-fresh s#none-fresh s#s-dairy s#s-fresh t#n t#s');
  fs.writeFileSync(f, JSON.stringify(m));
  assert.equal(await sees(ANA, 'two'), 's#n-dairy t#n');
});

// ── found by an independent review on 20.12.2026, before this version was published ─────────────────────────────────────
const pkgSpec = (id) => { const d = path.join(work, '_data', 'pkg', id), v = fs.readdirSync(d).sort((a, b) => Number(a.slice(1)) - Number(b.slice(1))).pop(); return path.join(d, v, 'spec.json'); };
const db = (sql, ...a) => { const d = new DatabaseSync(path.join(work, '_data', 'rls.sqlite')); try { return d.prepare(sql).run(...a); } finally { d.close(); } };

test('review 1: a rule written for category never becomes a rule for region', async () => {
  for (const w of [ANA, LEO, MIA, NEW]) await clean(w);
  await report('drop', TWO, ['sales', 'targets', 'lines']);
  await ok(post('/_rls', { id: 'drop', rules: [{ kieu: 'nguoi', id: ANA, scope: { region: ['North'], category: ['*'] } }, { kieu: 'all', id: '', scope: { region: [], category: ['*'] } }] }));
  assert.equal(await sees(ANA, 'drop'), 'l#n1 s#n-dairy s#n-fresh t#n'); assert.equal(await sees(LEO, 'drop'), '');
  await upload('drop', pkg({ dimension: 'region', datasets: { sales: 'region', targets: 'region', lines: { via: 'sales', key: 'store' } } }, ['sales', 'targets', 'lines']));
  await ok(post('/_pkg_activate', { id: 'drop', rlsOk: true }));
  assert.equal(await sees(ANA, 'drop'), 'l#n1 s#n-dairy s#n-fresh t#n', 'category = * is not region = *');
  assert.equal(await sees(LEO, 'drop'), '', 'nor for Everyone');
  assert.deepEqual((await ok(call('/_rls?id=drop'))).beyond, [{ name: 'category', rows: 2, used: false }]);
  // A row for all regions on a report limited by store stops counting when store no longer belongs to region.
  await ok(sc('/level/commit', { token: (await ok(sc('/level/check', { dimension: 'store', parent: 'region', text: 'N1,North\nN2,North\nS1,South\nS2,South' }))).token }));
  await ok(sc('/add', { who: NEW, report: 'bystore', dimension: 'region', values: ['*'] }));
  assert.equal(await sees(NEW, 'bystore'), 's#n-dairy s#n-fresh s#none-fresh s#s-dairy s#s-fresh');
  await ok(sc('/level/clear', { dimension: 'store' })); assert.equal(await sees(NEW, 'bystore'), ''); await clean(NEW);
});

test('review 2: adding a dimension while a dataset loses another one is loosening too', async () => {
  await report('widen', { dimension: 'region', datasets: { sales: 'region', targets: 'region' } }, ['sales', 'targets']);
  await ok(sc('/add', { who: ANA, dimension: 'region', values: ['North'] }));
  const q = ['sales', 'targets'], up = await upload('widen', pkg({ dimensions: ['region', 'category'], datasets: { sales: { region: 'region', category: 'category' }, targets: { region: false, category: 'mark' } } }, q));
  assert.match(up.json.rls_warning, /region \(targets\)/);
  assert.equal(await sees(ANA, 'widen', '/r/widen-preview?frame=1'), 403, 'the preview does not show the South');
  const p = await post('/_pkg_activate', { id: 'widen' }); assert.equal(p.status, 409); assert.deepEqual(p.json.rls.dropped, ['region (targets)']);
  // The same through another dataset, and by leaving the dimension out.
  await upload('widen', pkg({ dimensions: ['region', 'category'], datasets: { sales: { region: false, category: 'category' }, targets: { via: 'sales', key: 'mark' }, lines: { region: 'store', category: false } } }, q.concat('lines')));
  assert.deepEqual((await post('/_pkg_activate', { id: 'widen' })).json.rls.dropped, ['region (sales)', 'region (targets)']);
  await upload('widen', pkg({ dimension: 'category', datasets: { sales: 'category', targets: 'mark' } }, q));
  assert.deepEqual((await post('/_pkg_activate', { id: 'widen' })).json.rls.dropped, ['region']);
  // Stricter needs no question.
  const fine = await upload('widen', pkg({ dimensions: ['region', 'category'], datasets: { sales: { region: 'region', category: 'category' }, targets: { region: 'region', category: false } } }, q));
  assert.equal(fine.json.rls_warning, undefined); await ok(post('/_pkg_activate', { id: 'widen' }));
});

test('review 3: «not limited» is for people who never had a row there', async () => {
  await clean(ANA); await ok(sc('/add', { who: ANA, grants: [{ dimension: 'region', values: ['North'] }] }));
  await ok(sc('/dimension', { dimension: 'category', missing: 'all' }));
  assert.equal(await sees(ANA, 'widen'), 's#n-dairy s#n-fresh t#n', 'never had a row for category');
  await ok(sc('/add', { who: ANA, dimension: 'category', values: ['Fresh'], until: '2099-01-01' }));
  assert.equal(await sees(ANA, 'widen'), 's#n-fresh t#n');
  db("UPDATE scope SET until = '2020-01-01' WHERE principal = ? AND dkey = 'category'", ANA);
  assert.equal(await sees(ANA, 'widen'), '', 'the row ended: less, not more');
  assert.deepEqual((await ok(call('/_rls/try?id=widen&who=' + ANA))).lacking, ['category']);
  db("DELETE FROM scope WHERE principal = ? AND dkey = 'category'", ANA);
  // The database names a person for category without a value: left out, and still limited.
  await table('hrs', ['email', 'dim', 'val'], `email,dim,val\n${ANA},region,North\n${ANA},category,\n${LEO},region,South\n`);
  await ok(sc('/sync/save', { connection: 'dixi', sql: 'SELECT email, dim AS dimension, val AS value FROM hrs', time: '06:00' })); assert.equal((await ok(sc('/sync/run', {}))).last.skipped, 1);
  assert.equal(await sees(ANA, 'widen'), ''); assert.equal(await sees(LEO, 'widen'), 's#s-dairy s#s-fresh t#s');
  await ok(sc('/sync/off', { remove: true }));
  // Category given through a level above: disconnecting it must not open category.
  await ok(sc('/level/commit', { token: (await ok(sc('/level/check', { dimension: 'category', parent: 'department', text: 'Fresh,Food\nDairy,Cold' }))).token }));
  await ok(sc('/add', { who: MIA, grants: [{ dimension: 'region', values: ['North'] }, { dimension: 'department', values: ['Food'] }] }));
  assert.equal(await sees(MIA, 'widen'), 's#n-fresh t#n');
  await ok(sc('/level/clear', { dimension: 'category' }));
  assert.equal(await sees(MIA, 'widen'), '');
  assert.equal((await ok(call('/_scopes/people?full=1'))).dims.find((d) => d.key === 'category').missing, 'none');
  await clean(MIA);
});

test('review 4 and 5: a region with thousands of stores opens; a store with two regions is found behind many other mistakes', async () => {
  const many = Array.from({ length: 12000 }, (_, i) => `A rather long store name number ${i},North`).join('\n');
  await ok(sc('/level/commit', { token: (await ok(sc('/level/check', { dimension: 'store', parent: 'region', text: 'N1,North\nS1,South\n' + many }))).token }));
  await clean(ANA); await ok(sc('/add', { who: ANA, dimension: 'region', values: ['North'] }));
  assert.equal(await sees(ANA, 'bystore'), 's#n-fresh');
  await fill('geo', 'shop,area\n' + Array.from({ length: 60 }, (_, i) => `B${i},`).join('\n') + '\nN1,North\nN1,South\n');
  await ok(sc('/level/save', { dimension: 'store', parent: 'region', connection: 'dixi', sql: 'SELECT shop AS value, area AS parent FROM geo', time: '05:00' }));
  await no(sc('/level/run', { dimension: 'store', force: true }), 422, /already belongs to/);
  assert.equal(await sees(ANA, 'bystore'), 's#n-fresh');
});

test('review 6: region and store in one report: a person with a store of their own keeps to it', async () => {
  await report('both', { dimensions: ['region', 'store'], datasets: { sales: { region: 'region', store: 'store' } } }, ['sales']);
  await ok(sc('/level/commit', { token: (await ok(sc('/level/check', { dimension: 'store', parent: 'region', text: 'N1,North\nN2,North\nS1,South' }))).token }));
  await clean(ANA); await ok(sc('/add', { who: ANA, dimension: 'region', values: ['North'] }));
  assert.equal(await sees(ANA, 'both'), 's#n-dairy s#n-fresh', 'no store named: the region stands for its stores');
  await ok(sc('/add', { who: ANA, dimension: 'store', values: ['N1'] }));
  assert.equal(await sees(ANA, 'both'), 's#n-fresh');
  assert.equal(await sees(ANA, 'bystore'), 's#n-dairy s#n-fresh', 'alone, rows add up as always');
});

test('review 8, 10, 12: a package that cannot be read, and a period kept before a dataset was limited', async () => {
  const f = pkgSpec('both'), t = fs.readFileSync(f, 'utf8');
  fs.writeFileSync(f, t.slice(0, 40)); assert.equal(await sees(ANA, 'both'), 403, 'damaged: closed, not open'); assert.match(await sees(ADMIN, 'both'), /s#s-dairy/);
  const j = JSON.parse(t); delete j.rls; fs.writeFileSync(f, JSON.stringify(j));
  await ok(sc('/add', { who: ANA, dimension: 'scope', values: ['*'] })); db("INSERT INTO scope (principal, dimension, dkey, value, report, source, by, at) VALUES (?, 'store', 'store', '*', 'both', 'manual', 'x', 1)", ANA);
  assert.equal(await sees(ANA, 'both'), 403, 'rules, but a package that declares nothing');
  fs.writeFileSync(f, t); db("DELETE FROM scope WHERE report = 'both'");
  // targets was open to every category when this period was kept; today's package limits it.
  const g = pkgSpec('widen'), k = fs.readFileSync(g, 'utf8'), now = JSON.parse(k);
  await ok(sc('/add', { who: ANA, dimension: 'category', values: ['Fresh'] })); assert.equal(await sees(ANA, 'widen'), 's#n-fresh t#n');
  now.rls.datasets.targets.category = 'mark'; fs.writeFileSync(g, JSON.stringify(now));
  assert.equal(await sees(ANA, 'widen'), 403); assert.equal((await ok(call('/_scopes/reports'))).reports.find((r) => r.id === 'widen').stale, true);
  fs.writeFileSync(g, k); assert.equal(await sees(ANA, 'widen'), 's#n-fresh t#n');
});
