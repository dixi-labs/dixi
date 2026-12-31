// The places of the blocks (x, y) for everybody who reads a dashboard: what is stored, the versions, the downloads, the connector for AI,
// the report made from it and the brief. A dashboard without places is stored and drawn as before.
//
//   cd build && node --test test/builder-places-readers.test.js        (the pictures need Chrome or Edge; without one these tests are skipped)
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const { freePort } = require('./lib/port.js');
const { launch } = require('./lib/browser.js');
const L = require('../builder/layout.js');
const RP = require('../reports/reportpage.js');
const DP = require('../builder/draft-page.js');
const DR = require('../builder/dash-report.js');
const charts = require('../builder/charts.js');
const { clean } = require('../builder/dashboards.js');

const APP = path.join(__dirname, '..'), SECRET = 'test-proxy-secret-places-' + process.pid, ADMIN = 'admin@example.com';
let PORT = 0, child = null, work = '', logs = '', token = '', browser = null, page = null, site = null, files = {};

const b = (id, chart, w, h, x, y, more) => Object.assign({ id, chart, title: id, w, h, meta: { metric: 'Metric of ' + id } },
  x === undefined ? {} : { x, y }, more);
const at = (blocks) => Object.fromEntries(blocks.map((k) => [k.id, `${k.x},${k.y}`]));
const spec = (blocks, more) => Object.assign({ format: 'dixi-dashboard', version: 1, name: 'Places' }, more, { blocks });
/** One chart beside two others, one under another: only places can say that. The list is not in reading order. */
const BLOCKS = () => [b('low', 'bar', 6, 280, 6, 96), b('head', 'header', 12, 80, 0, 0), b('tall', 'line', 6, 576, 0, 23), b('top', 'hbar', 6, 280, 6, 23)];
const ORDER = ['head', 'tall', 'top', 'low'];

async function call(p, { method = 'GET', body, headers = {} } = {}) {
  const h = Object.assign({ 'x-dixi-proxy-secret': SECRET, 'x-remote-user': ADMIN }, headers); if (body !== undefined) h['content-type'] = 'application/json';
  const r = await fetch(`http://127.0.0.1:${PORT}${p}`, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) }),
    text = await r.text();
  let json = null; try { json = JSON.parse(text.replace(/^\uFEFF/, '')); } catch { /* a page */ }
  return { status: r.status, text, json };
}
const post = (p, body) => call(p, { method: 'POST', body });
const ok = (r) => { assert.equal(r.status, 200, r.text.slice(0, 600)); return r.json; };
async function tool(name, args) {
  const r = await call('/mcp', { method: 'POST', body: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } },
    headers: { authorization: 'Bearer ' + token, accept: 'application/json' } });
  assert.ok(r.json && r.json.result, r.text.slice(0, 400));
  return { bad: r.json.result.isError, text: r.json.result.content[0].text, json: r.json.result.structuredContent };
}

test.before(async () => {
  work = fs.mkdtempSync(path.join(os.tmpdir(), 'dixi-places-')); PORT = await freePort();
  child = spawn(process.execPath, ['-r', './dixi-auth.js', 'server.js'], { cwd: APP, stdio: ['ignore', 'pipe', 'pipe'],
    env: Object.assign({}, process.env, { PORT: String(PORT), DIXI_BIND: '127.0.0.1', WORK_DIR: work, DATA_DIR: path.join(work, '_data'),
      DIXI_PROXY_SECRET: SECRET, ADMIN_EMAILS: ADMIN, DIXI_SECRET_KEY: 'k'.repeat(44), NODE_ENV: 'test' }) });
  child.stdout.on('data', (x) => { logs += x; }); child.stderr.on('data', (x) => { logs += x; });
  for (let i = 0; ; i++) {
    try { if ((await fetch(`http://127.0.0.1:${PORT}/healthz`)).ok) break; } catch { /* not up yet */ }
    if (child.exitCode !== null || i > 600) throw new Error('Dixi did not start:\n' + logs.slice(-3000));
    await new Promise((r) => setTimeout(r, 100));
  }
  token = ok(await post('/_mcp_tokens', { name: 'ai', scope: 'edit', days: 1 })).token;
  site = http.createServer((q, r) => { const f = files[q.url.slice(1)]; r.writeHead(f ? 200 : 404, { 'content-type': 'text/html; charset=utf-8' });
    r.end(f || ''); });
  await new Promise((r) => site.listen(0, '127.0.0.1', r));
  browser = await launch(); if (browser) page = await browser.page();
});
test.after(async () => {
  if (page) await page.close(); if (browser) await browser.close(); if (site) { site.close(); site.closeAllConnections(); }
  if (child) child.kill(); try { fs.rmSync(work, { recursive: true, force: true }); } catch { /* Windows lets go of it later */ }
});

// ── what is stored ──────────────────────────────────────────────────────────────────────────────
test('a place that is not one is refused, with the name of the block and what to do', () => {
  const no = (x, y, re, w = 6) => { const r = clean(spec([Object.assign(b('a', 'bar', w, 280), { title: 'Revenue', x, y })]));
    assert.match(String(r.error), re, `${x}, ${y}`); assert.match(r.error, /^"Revenue"/); };
  no(3, undefined, /x but no y.*both/); no(undefined, 3, /y but no x.*both/); no(null, 3, /y but no x/);
  for (const x of [-1, 12, 1.5, '3', NaN, {}]) no(x, 0, /x is the first column.*whole number from 0 to 11/);
  for (const y of [-4, 0.5, '0', 20001, 1e300, [], true]) no(0, y, /y is the row.*whole number from 0 to 20000/);
  no(7, 0, /does not fit into the 12 columns: x is 7 and the width is 6.*smaller/); no(11, 0, /does not fit/, 2);
  assert.equal(clean(spec([b('a', 'bar', 6, 280, 6, 0)])).error, undefined);
  assert.match(clean(spec([b('', 'bar', 6, 280, 9, 0)])).error, /^"[A-Z]/, 'without a title it has the name of its chart');
});

test('a dashboard without places is stored as before, with the same keys in the same order', () => {
  const s = clean(spec([b('two', 'bar', 6, 280), b('one', 'line', 6, 280), b('n', 'note', 12, 80, null, null)])).spec;
  assert.deepEqual(s.blocks.map((k) => k.id), ['two', 'one', 'n']);
  s.blocks.forEach((k) => assert.deepEqual(Object.keys(k), ['id', 'chart', 'title', 'w', 'h', 'meta']));
});

test('blocks with places are stored in reading order; one without a place gets one, and two never overlap', () => {
  const s = clean(spec(BLOCKS())).spec; assert.deepEqual(s.blocks.map((k) => k.id), ORDER); assert.deepEqual(at(s.blocks), at(BLOCKS()));
  assert.deepEqual(clean(s).spec, s, 'saved again nothing changes');
  const more = clean(spec([...s.blocks, b('new', 'bar', 6, 320)])).spec.blocks; assert.equal(more[4].id, 'new');
  assert.deepEqual([more[4].x, more[4].y], [0, 170], 'what Explore adds goes into a new last row');
  const beside = clean(spec([b('head', 'header', 12, 80, 0, 0), b('a', 'bar', 6, 280, 0, 23), b('new', 'bar', 6, 320)])).spec.blocks;
  assert.deepEqual(at(beside), { head: '0,0', a: '0,23', new: '6,23' }, 'or beside the last one, when there is room');
  const over = clean(spec([b('p', 'bar', 6, 280, 0, 0), b('q', 'bar', 6, 280, 3, 10)])).spec.blocks; assert.deepEqual(at(over), { p: '0,0', q: '3,73' });
  const paged = clean(spec([b('z', 'bar', 6, 280, 0, 23, { page: 2 }), b('head', 'header', 12, 80, 0, 0, { page: 0 }),
    b('a', 'bar', 6, 280, 0, 23, { page: 1 })], { pages: ['One', 'Two'] })).spec.blocks;
  assert.deepEqual(at(paged), { head: '0,0', z: '0,23', a: '0,23' }, 'two pages may use the same place');
});

test('places stay through save, versions, the connector for AI, export and import', async () => {
  const bad = await post('/_dash/save', { id: '', spec: spec([b('a', 'bar', 6, 280, 8, 0)]), note: 'x' }); assert.equal(bad.status, 400);
  assert.match(bad.json.error, /"a" does not fit/);
  const id = ok(await post('/_dash/save', { id: '', spec: spec(BLOCKS()), note: 'first' })).id,
    get = async (n) => ok(await call(`/_dash/get?id=${id}&n=${n}`)).spec;
  const v1 = await get(1); assert.deepEqual(at(v1.blocks), at(BLOCKS()));
  ok(await post('/_dash/save', { id, spec: spec(BLOCKS().map(({ x, y, ...k }) => k)), note: 'no places' }));
  assert.deepEqual((await get(2)).blocks.map((k) => [k.id, 'x' in k, 'y' in k]), BLOCKS().map((k) => [k.id, false, false]));
  assert.deepEqual(await get(1), v1, 'an older version is not touched');
  const down = async (as) => (await call(`/_dash/download?id=${id}&n=1&as=${as}`)), file = ok(await down('json')); assert.deepEqual(file, v1);
  const again = ok(await post('/_dash/save', { id: '', spec: file, note: 'imported' })).id; assert.deepEqual(ok(await call('/_dash/get?id=' + again)).spec, v1);
  assert.deepEqual([...(await down('csv')).text.matchAll(/^"\d+","(\w+)"/gm)].map((x) => x[1]), ORDER, 'the metric sheet follows the page');

  const code = ok(await call('/_dash/get?id=' + id)).dashboard.code, read = await tool('get_version', { dashboard: code, version: 1, for_build: true });
  assert.deepEqual(read.json.spec, v1); assert.deepEqual(read.json.page.blocks.map((k) => k.title), ['tall', 'top', 'low']);
  const moved = v1.blocks.map((k) => (k.id === 'low' ? { ...k, w: 4, x: 8 } : k)),
    saved = await tool('save_version', { dashboard: code, spec: { ...v1, blocks: moved }, note: 'narrower' });
  assert.equal(saved.bad, false, saved.text); assert.equal(at((await get(3)).blocks).low, '8,96');
  const no = await tool('save_version', { dashboard: code, spec: { ...v1, blocks: [{ ...v1.blocks[0], x: undefined }] }, note: 'half a place' });
  assert.equal(no.bad, true); assert.match(no.text, /"head" has y but no x/);
});

// ── the brief for an AI ─────────────────────────────────────────────────────────────────────────
test('told: page by page, with the places a page has when it is drawn', () => {
  const p = (n, ...k) => Object.assign(b(...k), { page: n }), list = [p(2, 'z', 'bar', 6, 280, 0, 23), p(0, 'foot', 'note', 12, 80, 0, 169),
    p(1, 'a', 'bar', 6, 572, 0, 23), p(0, 'head', 'header', 12, 80, 0, 0), p(2, 'under', 'bar', 6, 280, 0, 192)];
  assert.deepEqual(L.told(list, 2).map((k) => `${k.id} ${k.x},${k.y}`), ['head 0,0', 'a 0,23', 'foot 0,169', 'z 0,23', 'under 0,119'],
    'the footer moved up to row 96 on the second page');
  const old = [b('q', 'bar', 6, 280), b('r', 'bar', 6, 280)]; assert.deepEqual(L.told(old, 2), old); assert.deepEqual(L.told([], 1), []);
});

test('the brief names the blocks in reading order and says where each one stands; without places it is the brief of before', async () => {
  const brief = async (blocks) => { const id = ok(await post('/_dash/save', { id: '', spec: spec(blocks), note: 'brief' })).id;
    return (await call(`/_dash/download?id=${id}&as=ai`)).text; };
  const now = await brief(BLOCKS()), lines = (t) => [...t.matchAll(/^\d+\. \*\*(\w+)\*\* — (.*)$/gm)].map((x) => [x[1], x[2]]);
  assert.deepEqual(lines(now).map((x) => x[0]), ORDER); assert.match(lines(now)[3][1], /width 6\/12, height 280px, columns 7–12, 384px from the top$/);
  assert.match(now, /In reading order/);
  const old = await brief(BLOCKS().map(({ x, y, ...k }) => k)); assert.deepEqual(lines(old).map((x) => x[0]), ['low', 'head', 'tall', 'top']);
  assert.match(lines(old)[0][1], /width 6\/12, height 280px$/); assert.doesNotMatch(old, /from the top|reading order/);
  assert.deepEqual(RP.fromLayout(spec(BLOCKS())).blocks.map((k) => k.title), ['tall', 'top', 'low']);
  assert.ok(RP.fromLayout(spec(BLOCKS())).blocks.every((k) => !('x' in k) && !('y' in k)), 'the page kit knows no places');
});

// ── the report made from it ─────────────────────────────────────────────────────────────────────
const MODEL = { id: 'm1', name: 'Orders', version: 1, source: { conn: 'dixi', kind: 'table', schema: 'main', table: 'orders' }, calcs: [],
  columns: [{ name: 'region', label: 'Region', type: 'string', role: 'dimension' },
    { name: 'amount', label: 'Amount', type: 'number', role: 'measure', agg: 'sum' }] };
DR.init({ models: { get: (id) => (id === 'm1' ? MODEL : null), canManage: () => true },
  connectors: { has: () => true, typeOf: () => 'dixi', configOf: () => ({}) }, isAdmin: () => true,
    explore: { run: async () => ({ ok: true, rows: [{ n: 1 }] }) } });
const live = (k) => Object.assign(k, { view: { model: 'm1', state: { sh: { rows: [{ id: 'r', f: 'c:region' }],
  cols: [{ id: 'a', f: 'c:amount', agg: 'sum' }], filters: [] } } } });
const report = async (blocks, more) => (await DR.build({ email: ADMIN }, { code: 'DB-0001', name: 'Places' }, 1, spec(blocks, more))).files;
/** Two pages, a filter without a field in a row of its own, and a block under another. */
const PAGES = ['One', 'Two'], FULL = () => clean(spec([b('head', 'header', 12, 80, 0, 0, { page: 0 }), b('empty', 'filter', 12, 80, 0, 23, { page: 0 }),
  live(b('tall', 'bar', 6, 576, 0, 46, { page: 1 })), live(b('top', 'bar', 6, 280, 6, 46, { page: 1 })),
    b('low', 'note', 6, 280, 6, 119, { page: 1, meta: { note: 'Read this' } }),
  live(b('two', 'bar', 4, 280, 8, 46, { page: 2 })), b('foot', 'note', 12, 80, 0, 193, { page: 0, meta: { note: 'Net of tax' } })], { pages: PAGES })).spec;

test('the report carries the places, and what an AI reads of it follows the page', async () => {
  const sp = FULL(), out = await report(sp.blocks, { pages: PAGES }), lay = DP.layoutOf(out); assert.deepEqual(at(lay.blocks), at(sp.blocks));
  assert.deepEqual(DP.outline(out).shows.map((k) => k.title), ['empty', 'tall', 'top', 'low', 'foot', 'two']);
  const old = DP.layoutOf(await report([b('head', 'header', 12, 80), live(b('a', 'bar', 6, 280))]));
  assert.ok(old.blocks.every((k) => !('x' in k) && !('y' in k)));
});

// ── in a browser ────────────────────────────────────────────────────────────────────────────────
const it = (name, fn) => test(name, async (t) => { if (!browser) return t.skip('no Chrome or Edge on this computer'); page.errors.length = 0; await fn(t);
  assert.deepEqual(page.errors, []); });
let nth = 0;
async function open(html, width) {
  const name = `p${++nth}.html`; files = { [name]: html }; await page.size(width, 900);
  await page.goto(`http://127.0.0.1:${site.address().port}/${name}`); await page.until('document.querySelector("#grid > *")', 'the page');
}
/** What a person sees: the title of each block, its column, how far it is from the top of the grid, its columns and height. */
const seen = () => page.js(`(()=>{const g=document.querySelector('#grid'),G=g.getBoundingClientRect(),c=(G.width+12)/12;return [...g.querySelectorAll('.blk')].map((e)=>{const r=e.getBoundingClientRect(),t=e.querySelector('.ttl,h2,h3');
  return [t?t.textContent:'',Math.round((r.left-G.left)/c),Math.round(r.top-G.top),Math.round((r.width+12)/c),Math.round(r.height)].join(' ');});})()`);
const drawn = (blocks) => blocks.map((k) => [k.id, k.x, k.y * L.ROW, k.w, k.h].join(' '));
const zip = (rows) => zlib.gzipSync(JSON.stringify({ name: 'm1_orders.json', data: { meta: {}, columns: [], rows } })).toString('base64');
const opened = async (blocks, width, more) => { await open((await report(blocks, more)).find((f) => /report\.html$/.test(f.path)).content, 1440);
  if (width !== 1440) await page.size(width, 900); await page.js(`ingestInlineGz([${JSON.stringify(zip([]))}])`);
  await page.until('document.querySelector("#grid .blk")', 'the charts'); await page.sleep(250); };
const html = async (sp) => { const r = await post('/_dash/render?as=html', { spec: sp }); assert.equal(r.status, 200, r.text.slice(0, 300)); return r.text; };

it('the .html file has the places of the Builder, and follows the reading order on a phone', async () => {
  await open(await html(spec(BLOCKS())), 1440); assert.deepEqual(await seen(), drawn(L.reading(BLOCKS())));
  assert.equal(await page.js('getComputedStyle(document.querySelector("#grid")).rowGap'), '0px');
  await page.size(390, 800); await page.until('document.querySelector("#grid").style.gridTemplateColumns.startsWith("repeat(2")', 'two columns');
  await page.sleep(200);
  const phone = await page.js('[...document.querySelectorAll("#grid .blk")].map((e)=>[e.querySelector(".ttl").textContent,Math.round(e.getBoundingClientRect().top)])');
  assert.deepEqual(phone.map((x) => x[0]), ORDER); phone.slice(1).forEach((x, i) => assert.ok(x[1] > phone[i][1], x[0] + ' is below the one before'));
});

it('the .html file of a dashboard with pages opens them as tabs, without the empty rows of another page', async () => {
  const sp = FULL(); await open(await html(sp), 1440); const on = (n) => drawn(L.reading(L.shut(sp.blocks.filter((k) => !k.page || k.page === n))));
  assert.deepEqual(await seen(), on(1)); await page.js('document.querySelector("#tabs [data-page=\\"2\\"]").click()'); assert.deepEqual(await seen(), on(2));
  await page.key('ArrowLeft'); assert.deepEqual(await seen(), on(1)); assert.equal(await page.js('document.activeElement.textContent'), 'One');
});

it('the .html file can change its width with every chart on it: marks inside a chart are not taken for blocks', async () => {
  const all = Object.keys(charts.byId).filter((id) => id !== 'header').slice(0, 80).map((id) => b(id, id, 6, 280));
  await open(await html(spec(all)), 1440);
  assert.ok(await page.js('document.querySelectorAll("#grid .bd [data-i]").length') > 0, 'some charts number their marks');
  const drawnNow = () => page.js('[...document.querySelectorAll("#grid .bd")].filter((e)=>e.innerHTML.length>20).length'), before = await drawnNow();
  await page.size(800, 900); await page.until('document.querySelector("#grid").style.gridTemplateColumns.startsWith("repeat(6")', 'six columns');
  await page.sleep(300); assert.equal(await drawnNow(), before);
});

it('the report has the places of the Builder: no overlap, and no hole where a filter without a field is left out', async () => {
  const sp = FULL(); await opened(sp.blocks, 1440, { pages: PAGES });
  const on = (n) => drawn(L.reading(L.shut(sp.blocks.filter((k) => k.id !== 'empty' && (!k.page || k.page === n)))));
  assert.deepEqual(await seen(), on(1)); assert.equal(on(1)[1], 'tall 0 92 6 576', 'right under the header');
  await page.js('document.querySelector("#tabs [data-page=\\"2\\"]").click()'); assert.deepEqual(await seen(), on(2));
  await opened(BLOCKS().map((k) => (k.chart === 'header' ? k : live(k))), 390); assert.deepEqual((await seen()).map((x) => x.split(' ')[0]), ORDER);
});

it('a dashboard without places is drawn as before: a gap of 12 px between rows, each block at its height', async () => {
  const old = [b('head', 'header', 12, 80), live(b('one', 'bar', 4, 280)), live(b('two', 'bar', 4, 320)), live(b('three', 'bar', 6, 200))];
  await open(await html(spec(old)), 1440); assert.deepEqual(await seen(), ['head 0 0 12 80', 'one 0 92 4 280', 'two 4 92 4 320', 'three 0 424 6 200']);
  assert.deepEqual(await page.js('[document.querySelector("#grid").style.gridAutoRows,document.querySelector("#grid").style.marginBottom,document.querySelector("#tabs")]'), ['', '', null]);
  await opened(old, 1440); const now = await seen(), head = +now[0].split(' ')[4], y = head + 12;
  assert.ok(head < 80, 'the header of a report is as high as its text');
  assert.deepEqual(now.slice(1), [`one 0 ${y} 4 280`, `two 4 ${y} 4 320`, `three 0 ${y + 332} 6 200`]);
});
