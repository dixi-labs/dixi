// Own order and colors of values, and durations (query/look.js): said once on a field, the same in charts, tables, reports and
// declared pages; and somebody limited by row-level security is never told a value outside their rows.
//
//   cd app && node --test test/order.test.js
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const L = require('../query/look.js');
const V = require('../viz/viz.js');
const W = require('../viz/view.js');
const R = require('../page-kit/rows.js');
const M = require('../query/metric.js');
const RP = require('../reports/reportpage.js');
const CR = require('../reports/changereview.js');
const { freePort } = require('./lib/port.js');

const APP = path.join(__dirname, '..'), SECRET = 'test-proxy-secret-order-' + process.pid;
const ADMIN = 'admin@example.com', MATE = 'mate@example.com';
const SIZES = ['S', 'M', 'L', 'XL'], COLORS = { Quayside: '#1f9d63', North: '#c2418f' };
let PORT = 0, child = null, work = '', logs = '', MID = '', DASH = '';

/* ── the rules themselves ── */
test('order: listed values first, the others A to Z, empty last; mistakes are named', () => {
  assert.deepEqual(['XS', null, 'XL', 'A', 'S', 'M'].sort(L.comparer(SIZES)), ['S', 'M', 'XL', 'A', 'XS', null]);
  assert.deepEqual([10, 9, 30].sort(L.comparer(['30'])), [30, 9, 10], 'numbers count as their text');
  assert.deepEqual(L.cleanOrder(['S', '', 'M']), ['S', 'M']); assert.deepEqual(L.cleanOrder(undefined), []);
  assert.throws(() => L.cleanOrder(['S', 'S']), /"S" is in the order twice/); assert.throws(() => L.cleanOrder('S,M'), /list of values/);
  assert.throws(() => L.cleanOrder(Array.from({ length: 501 }, (_, i) => 'v' + i)), /at most 500/); assert.throws(() => L.cleanOrder([{ a: 1 }]), /text or a number/);
  assert.deepEqual(L.cleanColors({ North: '1F9D63', Quayside: '#abc', West: '' }), { North: '#1f9d63', Quayside: '#aabbcc' });
  assert.throws(() => L.cleanColors({ North: 'red" onload="x' }), /six digits after a #/); assert.throws(() => L.cleanColors(['#fff']), /form/);
});

test('colors: always visible on a light and a dark card; nobody takes the color given to another value', () => {
  for (const c of ['#ffffff', '#ffff00', '#000000', '#101828', '#1f9d63'].concat(V.COLORS)) { const r = L.readable(c); assert.ok(L.contrast(r, L.CARD.light) >= 2 && L.contrast(r, L.CARD.dark) >= 2, `${c} → ${r}`); }
  assert.equal(L.readable('#1f9d63'), '#1f9d63'); assert.deepEqual([L.hard('#ffff00'), L.hard('#000000'), L.hard('#1f9d63')], ['light', 'dark', '']);
  const pal = V.COLORS, plain = L.paint(['a', 'b', 'c'], undefined, pal); assert.deepEqual(['a', 'b', 'c'].map(plain), pal.slice(0, 3), 'without colors of its own nothing changes');
  const own = L.paint(['a', 'b', 'c'], { c: pal[0] }, pal);                    // c is given the color a had
  assert.equal(own('c'), pal[0].toLowerCase()); assert.equal(own('b'), pal[1]); assert.ok(!L.near(own('a'), pal[0]) && own('a') !== own('b'));
  const absent = L.paint(['a', 'b'], { c: pal[0] }, pal); assert.ok(!L.near(absent('a'), pal[0]), 'also when the value with the color is not in this chart');
});

test('durations: written by length, the marks of one axis alike', () => {
  const s = (v) => L.duration(v, 'duration_s'); assert.deepEqual([0, 0.4, 275, 19800, 187200, -275, null].map(s), ['0:00', '0.4 s', '0:04:35', '5:30', '2 d 4 h', '-0:04:35', '—']);
  assert.equal(L.duration(330, 'duration_min'), '5:30'); assert.equal(L.duration(52, 'duration_h'), '2 d 4 h'); assert.equal(L.duration(5.5, 'duration_h'), '5:30');
  assert.deepEqual([s(3599.7), s(86399)], ['1:00', '1 d 0 h'], 'rounding never writes 60 minutes or 24 hours');
  const t = [0, 21600, 43200, 64800, 86400]; assert.deepEqual(t.map((v) => L.tick(v, 'duration_s', t)), ['0:00', '6 h', '12 h', '18 h', '1 d 0 h']);
  assert.equal(L.stepOf(1700, 'duration_s'), 1800); assert.equal(L.stepOf(5, 'duration_h'), 6);
  assert.equal(CR.pairText(275, 330, 'duration_s').join(), '0:04:35,0:05:30'); assert.equal(CR.pairText(187200, 187260, 'duration_s').join().includes('seconds'), true, 'two that read the same are told apart');
});

/* ── charts ── */
const PUB = { id: 'm', name: 'Orders', fields: [{ name: 'size', label: 'Size', type: 'string', role: 'dimension', order: SIZES, colors: { S: '#1f9d63' } }, { name: 'region', label: 'Region', type: 'string', role: 'dimension' },
  { name: 'wait', label: 'Waiting time', type: 'number', role: 'measure', agg: 'sum', format: 'duration_s' }], calcs: [] };
function drawn(sh, mark, rows, o) {
  const S = W.norm(Object.assign({ sh, mark }, o)), F = W.fields(PUB, S), P = W.plans(F, S), a = W.answer(F, S, P, rows), shelves = {};
  Object.keys(S.sh).forEach((k) => { shelves[k] = S.sh[k].map((p) => W.vizPill(F, p)); });
  return V.render({ mark, shelves, groups: a.groups, labels: true, fit: 'width', analytics: [], width: 700, height: 400 });
}
const at = (html, words) => words.map((w) => html.indexOf('>' + w + '<')), rising = (a) => a.every((x, i) => x >= 0 && (!i || x > a[i - 1]));
const ROWS = [['L', 7200], ['XL', 90], ['Custom', 60], ['S', 187200], ['M', 3600]];

test('Explore: axis, table and legend follow the order; colors stay with their value; A to Z and by value still work', () => {
  const size = { id: 'a', f: 'c:size' }, wait = { id: 'b', f: 'c:wait', agg: 'sum' };
  const bar = drawn({ rows: [size], cols: [wait] }, 'bar', ROWS); assert.ok(rising(at(bar.html, ['S', 'M', 'L', 'XL', 'Custom'])), bar.html.slice(0, 400));
  assert.match(bar.html, /2 d 4 h/); assert.doesNotMatch(bar.html, /187[,.]?200|187\.2K/, 'no raw seconds on the chart');
  assert.ok(rising(at(drawn({ rows: [Object.assign({ sort: 'az' }, size)], cols: [wait] }, 'bar', ROWS).html, ['Custom', 'L', 'M', 'S', 'XL'])));
  assert.ok(rising(at(drawn({ rows: [Object.assign({ sort: 'md' }, size)], cols: [wait] }, 'bar', ROWS).html, ['S', 'L', 'M', 'XL', 'Custom'])));
  assert.ok(rising(at(drawn({ rows: [size], label: [wait] }, 'text', ROWS).html, ['S', 'M', 'L', 'XL', 'Custom'])));
  const st = drawn({ cols: [{ id: 'c', f: 'c:region' }], rows: [wait], color: [size] }, 'bar', [['North', 'XL', 5], ['North', 'S', 9], ['Quayside', 'M', 4], ['Quayside', 'S', 2]].map(([r, s, v]) => [r, s, v]));
  assert.ok((st.html.match(/#1f9d63/g) || []).length >= 2, 'S is green in every bar');
  const pie = drawn({ color: [size], size: [wait] }, 'pie', ROWS).html, inPie = ['S', 'M', 'L', 'XL', 'Custom'].map((w) => pie.indexOf('>' + w + ' — ')); assert.ok(rising(inPie), 'slices and their legend');
  assert.equal(W.vizPill(W.fields(PUB, W.norm({})), { id: 'x', f: 'c:wait', agg: 'count' }).fmt, 'number', 'how many there are is not a time');
});

/* ── declared pages ── */
test('a declared page: order, colors and durations, and what is refused', () => {
  const METRICS = [{ id: 'wait', name: 'Waiting time', formula: 'SUM([wait])', format: 'duration_min' }];
  const spec = (c, b) => ({ title: 'Orders', queries: [{ label: 'main', connection: 'dixi', file: 'queries/main.sql', time: 'month' }], model: { columns: { size: Object.assign({ label: 'Size' }, c) }, metrics: METRICS },
    page: { blocks: [Object.assign({ chart: 'hbar', metric: 'wait', query: 'main', by: 'size' }, b)] } });
  assert.equal(RP.check(spec({ order: SIZES, colors: { S: '#1f9d63' } })), null);
  assert.match(RP.check(spec({ order: ['S', 'S'] })) || require('../reports/reportmodel.js').check(spec({ order: ['S', 'S'] })), /column "size": "S" is in the order twice/);
  const rows = [['L', 120], ['XL', 5], ['Custom', 700], ['S', 90], ['M', 60]].map(([size, wait]) => ({ month: '2026-10-01', size, wait }));
  const comp = M.compile(METRICS, {}), DEF = { wait: METRICS[0] };
  const build = (look, b) => { const s = spec({}, b); assert.equal(RP.check(s), null); return R.build(RP.plan(s).blocks[0], { rows: { main: rows }, columns: { main: ['month', 'size', 'wait'] }, metric: (id, rs) => comp.value(id, rs), metrics: DEF, filters: [], state: {}, period: null,
    format: R.formats({}), look, palette: (c) => R.palette(c, [{ rows, value: (rs) => comp.value('wait', rs) }], (look[c] || {}).colors) }); };
  const LOOK = { size: { order: SIZES, colors: { S: '#1f9d63' } } }, items = (look, b) => build(look, b).items.map((i) => i.k);
  assert.deepEqual(items(LOOK), ['S', 'M', 'L', 'XL', 'Custom']); assert.equal(items({})[0], 'Custom', 'without an order: by value');
  assert.deepEqual(items(LOOK, { sort: 'value' }).slice(0, 2), ['Custom', 'L'], 'a block that says how it is sorted is sorted that way');
  assert.deepEqual(items(LOOK, { top: 3 }), ['L', 'Custom', 'Other'], 'the largest are picked by value, then stand in order');
  const st = build(LOOK, { chart: 'stacked', by: 'month', split: 'size' }); assert.deepEqual(st.series.map((x) => x.name), ['S', 'M', 'L', 'XL', 'Custom']); assert.equal(st.series[0].colour, '#1f9d63');
  assert.equal(R.formats({}).numbers(METRICS[0], [90])(90), '1:30');
});

test('a draft: a new order or color is named, without the values, and one reviewer is enough', () => {
  const S = (c) => ({ spec: { title: 'x', queries: [], model: { columns: { size: Object.assign({ label: 'Size' }, c) }, metrics: [{ id: 'n', name: 'N', formula: 'SUM([n])' }] } }, files: {}, queries: [] });
  const d = CR.diff(S({}), S({ order: ['Secret size'] })); assert.deepEqual(d.map((c) => [c.kind, c.name, c.level]), [['column-look', 'Size', 'one']]); assert.ok(!JSON.stringify(d).includes('Secret'));
});

/* ── what a file made for one person may name ── */
const STORES = ['101', '102', '103', '104', '105'];
/** The lists that stay, with every file read in pieces of n characters. */
function kept(looks, files, n = 7) {
  const c = L.cutter(looks);
  for (const [name, data] of Object.entries(files)) { const t = typeof data === 'string' ? data : JSON.stringify(data); if (c.file(name)) for (let i = 0; i < t.length; i += n) c.feed(t.slice(i, i + n)); }
  return c.done();
}
test('the lists of a file: only values in their own column count, not the same number or text in another one', () => {
  const store = { store: { order: STORES, colors: { 101: '#1f9d63', 104: '#c2418f' } } }, ONLY = { page: { store: { order: ['101'], colors: { 101: '#1f9d63' } } } };
  const meta = { rows: 104, label: '102', note: ['103'], store: '105' }, rows = [['101', 104], ['101', 37], ['101', 103]];
  const asObjects = rows.map(([st, units]) => ({ store: st, units }));
  for (const n of [1, 2, 7, 1000]) {
    assert.deepEqual(kept({ page: store }, { sales: { meta, columns: [{ name: 'store', type: 'text' }, { name: 'units' }], rows } }, n), ONLY, 'arrays, with their columns');
    assert.deepEqual(kept({ page: store }, { sales: { meta, columns: ['units', 'store'], rows: rows.map(([a, b]) => [b, a]) } }, n), ONLY, 'arrays, the column in another place');
    assert.deepEqual(kept({ page: store }, { sales: { meta, columns: ['store', 'units'], rows: asObjects } }, n), ONLY, 'objects');
    assert.deepEqual(kept({ page: store }, { sales: asObjects }, n), ONLY, 'a list of objects'); assert.deepEqual(kept({ page: store }, { sales: '\ufeff' + JSON.stringify(asObjects, null, 2) }, n), ONLY);
  }
  assert.deepEqual(kept({ page: store }, { sales: { rows: [{ units: 102, store: 101 }, { store: null, units: 103 }] } }), ONLY, 'a number in the column itself counts');
  assert.deepEqual(kept({ page: store }, { sales: rows }), {}, 'arrays without column names: left out'); assert.deepEqual(kept({ page: store }, { sales: { rows, columns: ['store', 'units'] } }), {}, 'names that come after the rows: left out');
  assert.deepEqual(kept({ page: store }, { sales: { rows: [], totals: asObjects } }), {}); assert.deepEqual(kept({ page: store }, { sales: { rows: [{ store: { store: '101' }, x: [{ store: '102' }] }] } }), {}, 'inside a cell is not the column');
  assert.deepEqual(kept({ page: store }, { sales: { rows: [{ Store: '101', 'store ': '102' }] } }), {}, 'another name is another column');

  const region = { region: { order: ['Quayside', 'Hidden Hill', 'North', 'Say "hi"\\'], colors: COLORS } }, text = [{ region: 'North', customer: 'Hidden Hill', note: 'Quayside' }, { region: 'Say "hi"\\', customer: 'region', note: '"region":"Quayside"' }];
  const N = { order: ['North', 'Say "hi"\\'], colors: { North: COLORS.North } };
  for (const n of [1, 5, 1000]) { assert.deepEqual(kept({ page: region }, { sales: { rows: text } }, n), { page: { region: N } }); assert.deepEqual(kept({ page: region }, { sales: { columns: ['region', 'customer', 'note'], rows: text.map(Object.values) } }, n), { page: { region: N } }); }
  assert.deepEqual(kept({ m1_a: region, m2_b: region }, { m1_a: { rows: text }, m2_b: { rows: [{ region: 'Quayside' }] } }), { m1_a: { region: N }, m2_b: { region: { order: ['Quayside'], colors: { Quayside: COLORS.Quayside } } } }, 'a list of one dataset is not filled from another');
  // Two columns that swap names between the model and the file: «in» says what the file calls it.
  const swap = { m1: { seller: Object.assign({ in: 'buyer' }, store.store), buyer: { in: 'seller', order: ['102'] } } };
  assert.deepEqual(kept(swap, { m1: { rows: [{ buyer: '101', seller: '104' }] } }), { m1: { seller: ONLY.page.store } });
});

test('the lists of an answer: the column the question meant, and empty is not the text «null»', () => {
  const cols = [{ name: 'a', label: 'store', order: ['101', '102', 'null'] }, { name: 'store', label: 'Shop', order: ['102', '103', 'null'] }];
  assert.deepEqual(L.present(cols, [{ col: 'Store' }], [['102', 101], ['101', 103], [null, 1]]), { store: { order: ['102'] } }, 'as query/sql.js reads the name');
  assert.equal(require('../query/sql.js').modelCols({ columns: cols }).get('store').name, 'store');
  assert.deepEqual(L.present(cols, [{ col: 'a' }, { level: 'x' }], [['7', '101']]), {});
});

test('a declared page through the embedder: the finished file names no store outside its rows', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dixi-cut-')), json = path.join(dir, 'json'), tpl = path.join(dir, 'template.html');
  try {
    fs.mkdirSync(json);
    const s = { title: 'Units', queries: [{ label: 'sales', connection: 'dixi', file: 'queries/sales.sql' }], model: { columns: { store: { label: 'Store', order: ['Quayside', 'Hidden Hill', 'North'], colors: { 'Hidden Hill': '#c2418f' } } }, metrics: [{ id: 'units', name: 'Units', formula: 'SUM([units])' }] },
      page: { filters: ['store'], blocks: [{ chart: 'hbar', metric: 'units', query: 'sales', by: 'store' }] } };
    assert.equal(RP.check(s), null); fs.writeFileSync(tpl, RP.html(s));
    fs.writeFileSync(path.join(json, 'sales.json'), JSON.stringify({ meta: {}, columns: [{ name: 'store' }, { name: 'units' }, { name: 'customer' }], rows: [{ store: 'North', units: 1, customer: 'Hidden Hill' }] }));
    const r = require('node:child_process').spawnSync(process.execPath, ['reports/inject-lean.mjs', json, '--output', dir], { cwd: APP, encoding: 'utf8', env: Object.assign({}, process.env, { BUILDER_TEMPLATE: tpl }) }); assert.equal(r.status, 0, r.stdout + r.stderr);
    const out = fs.readFileSync(path.join(dir, 'report.html'), 'utf8'); assert.deepEqual(JSON.parse(L.BLOCK.exec(out)[2]), { page: { store: { order: ['North'] } } }); assert.doesNotMatch(out, /Hidden Hill|Quayside/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

/* ── through the server ── */
async function call(p, { as = ADMIN, method = 'GET', body, raw } = {}) {
  const headers = { 'x-dixi-proxy-secret': SECRET, 'x-remote-user': as }; if (body !== undefined) headers['content-type'] = 'application/json';
  const r = await fetch(`http://127.0.0.1:${PORT}${p}`, { method, headers, body: raw || (body === undefined ? undefined : JSON.stringify(body)), redirect: 'manual' }), text = await r.text();
  let json = null; try { json = JSON.parse(text); } catch { /* not JSON */ }
  return { status: r.status, text, json };
}
const post = (p, body, as) => call(p, { method: 'POST', body, as });
const ok = async (r) => { const x = await r; assert.equal(x.status, 200, x.text); return x.json; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function phase(id) { let ph = ''; for (let i = 0; i < 400 && !['san-sang', 'loi'].includes(ph); i++) { await sleep(100); ph = ((await call('/_status')).json[id] || {}).phase || ''; } assert.equal(ph, 'san-sang', logs.slice(-3000)); }
const model = (o) => Object.assign({ name: 'Orders', source: { conn: 'dixi', kind: 'table', schema: 'main', table: 'orders' },
  columns: [{ name: 'region', label: 'Region', order: ['Quayside', 'Hidden Hill', 'North'], colors: COLORS }, { name: 'size', label: 'Size', order: SIZES }, { name: 'wait', label: 'Waiting time', format: 'duration_s' }, { name: 'buyer', label: 'size of buyer' }],
  build: [{ kieu: 'nguoi', id: MATE }], rls: { column: 'region', rules: [{ kieu: 'nguoi', id: MATE, values: ['North'] }] } }, o);

test.before(async () => {
  work = fs.mkdtempSync(path.join(os.tmpdir(), 'dixi-order-')); PORT = await freePort();
  child = spawn(process.execPath, ['-r', './dixi-auth.js', 'server.js'], { cwd: APP, stdio: ['ignore', 'pipe', 'pipe'],
    env: Object.assign({}, process.env, { PORT: String(PORT), DIXI_BIND: '127.0.0.1', WORK_DIR: work, DATA_DIR: path.join(work, '_data'), DIXI_PROXY_SECRET: SECRET, ADMIN_EMAILS: ADMIN, DIXI_SECRET_KEY: 'k'.repeat(44), NODE_ENV: 'test' }) });
  child.stdout.on('data', (b) => { logs += b; }); child.stderr.on('data', (b) => { logs += b; });
  for (let i = 0; ; i++) { try { if ((await call('/_cockpit')).status === 200) break; } catch { /* not up yet */ } if (i > 600) throw new Error('Dixi did not start:\n' + logs.slice(-3000)); await sleep(100); }
  await ok(post('/_datasets/save', { isNew: true, code: 'orders', name: 'orders', mode: 'replace', columns: [{ name: 'region', type: 'STRING' }, { name: 'size', type: 'STRING' }, { name: 'wait', type: 'NUMBER' }, { name: 'buyer', type: 'STRING' }] }));
  const csv = 'region,size,wait,buyer\nNorth,M,60,XL\nNorth,S,187200,L\nQuayside,XL,275,S\nQuayside,S,90,S\nHidden Hill,L,30,S\n', c = await ok(post('/_datasets/check', { code: 'orders', fileName: 'o.csv', b64: Buffer.from(csv).toString('base64') }));
  await ok(post('/_datasets/commit', { token: c.token }));
});
test.after(() => { if (child) child.kill(); try { fs.rmSync(work, { recursive: true, force: true }); } catch { /* still open on Windows */ } });

test('the model keeps order, colors and a duration; a mistake is refused in words; an older editor does not wipe them', async () => {
  const r = await ok(post('/_models/save', { model: model() })); MID = r.model.id;
  const col = (m, n) => m.columns.find((c) => c.name === n); assert.deepEqual(col(r.model, 'region').order, ['Quayside', 'Hidden Hill', 'North']); assert.deepEqual(col(r.model, 'region').colors, COLORS); assert.equal(col(r.model, 'wait').format, 'duration_s');
  const bad = async (c, re) => { const x = await post('/_models/save', { model: model({ id: MID, columns: [Object.assign({ name: 'region', label: 'Region' }, c)] }) }); assert.equal(x.status, 422, x.text); assert.match(x.json.error, re); };
  await bad({ order: ['a', 'a'] }, /"Region": "a" is in the order twice/); await bad({ colors: { a: 'red' } }, /"Region": The color of "a"/);
  const old = await ok(post('/_models/save', { model: model({ id: MID, columns: [{ name: 'region', label: 'Region' }, { name: 'size', label: 'Size', order: [] }, { name: 'wait', label: 'Waiting time', format: 'duration_s' }] }) }));
  assert.deepEqual(col(old.model, 'region').order, ['Quayside', 'Hidden Hill', 'North'], 'not sent = kept'); assert.equal(col(old.model, 'size').order, undefined, 'an empty list = removed');
  await ok(post('/_models/save', { model: model({ id: MID }) }));
});

test('row-level security: the model says only that there is an order; an answer names values of its own rows', async () => {
  const get = async (as) => (await ok(call('/_models/get?id=' + MID, { as }))).model.fields.find((f) => f.name === 'region');
  assert.deepEqual((await get(ADMIN)).order, ['Quayside', 'Hidden Hill', 'North']);
  const m = await get(MATE); assert.equal(m.ordered, true); assert.equal(m.order, undefined); assert.equal(m.colors, undefined);
  for (const p of ['/_models/get?id=' + MID, '/_models/list']) assert.doesNotMatch((await call(p, { as: MATE })).text, /Quayside|Hidden Hill/, p);
  const spec = { dims: [{ col: 'region' }, { col: 'size' }], measures: [{ col: 'wait', fn: 'sum' }] }, q = await post('/_models/query', { id: MID, spec }, MATE);
  assert.doesNotMatch(q.text, /Quayside|Hidden Hill/); assert.deepEqual(q.json.look, { region: { order: ['North'], colors: { North: COLORS.North } }, size: { order: ['S', 'M'] } });
  const v = await post('/_models/values', { id: MID, col: 'region' }, MATE); assert.doesNotMatch(v.text, /Quayside|Hidden Hill/); assert.deepEqual(v.json.look, { region: { order: ['North'], colors: { North: COLORS.North } } });
  const all = await ok(post('/_models/query', { id: MID, spec })); assert.equal(all.look, undefined, 'the owner has the lists with the model'); assert.equal(all.rows.length, 5);
});

test('a report made from a dashboard: the file of each person holds the order and colors of their own values only', async () => {
  const state = W.norm({ sh: { rows: [{ id: 'a', f: 'c:region' }, { id: 'c', f: 'c:size' }, { id: 'd', f: 'c:buyer' }], cols: [{ id: 'b', f: 'c:wait', agg: 'sum' }] }, mark: 'bar' });
  const d = await ok(post('/_dash/save', { name: 'Waiting', note: 'x', spec: { title: 'Waiting', blocks: [{ id: 'b1', chart: 'hbar', title: 'Waiting time', w: 12, h: 300, view: { model: MID, modelName: 'Orders', state } }] } })); DASH = d.id;
  const r = await ok(post('/_dash/draft', { id: DASH, n: d.n || 1 })); await phase(r.report + '-preview');
  await ok(post('/_pkg_activate', { id: r.report, periodOk: true })); await phase(r.report);
  const c = (await call('/_cockpit')).json.reports.find((x) => x.id === r.report); await ok(post('/_grants', { id: r.report, ds: c.quyen.concat([{ kieu: 'nguoi', id: MATE, vai: 'xem', den: '' }]), v: c.quyenV }));
  const look = async (as) => { const x = await call(`/r/${r.report}?frame=1`, { as }); assert.equal(x.status, 200, x.text.slice(0, 300)); return { text: x.text, look: Object.values(JSON.parse(L.BLOCK.exec(x.text)[2]))[0] }; };
  const a = await look(ADMIN); assert.deepEqual(a.look.region, { order: ['Quayside', 'Hidden Hill', 'North'], colors: COLORS });
  const m = await look(MATE); assert.deepEqual(m.look.region, { order: ['North'], colors: { North: COLORS.North } }); assert.doesNotMatch(m.text, /Quayside|Hidden Hill/);
  assert.deepEqual([a.look.size, m.look.size], [{ order: SIZES }, { order: ['S', 'M'] }], 'L and XL are buyers in the rows of this person, not sizes');
});
