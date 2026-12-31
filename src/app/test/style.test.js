// How a chart is formatted and the theme of a dashboard (viz/style.ts): what is stored, what is refused and in which words, that every
// way to store a dashboard keeps it, and that a highlight, which names a value, never reaches a person who may not see that value.
//
//   cd build && node --test test/style.test.js
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Y = require('../viz/style.js');
const W = require('../viz/view.js');
const { clean } = require('../builder/dashboards.js');
const { freePort } = require('./lib/port.js');

const APP = path.join(__dirname, '..'), SECRET = 'test-proxy-secret-style-' + process.pid, ADMIN = 'admin@example.com', MATE = 'mate@example.com';
let PORT = 0, child = null, work = '', logs = '', MID = '', OPEN = '', token = '';

const FULL = { highlight: 'North', line: { value: 1500, label: 'Goal' }, labels: 'on', legend: 'bottom', numbers: 'compact', decimals: 0, prefix: '€', unit: 'pcs',
  grid: false, axis: 'Sales per week', from: 'fit', color: '#1a9ab8' };
const THEME = { colors: 'safe', text: 'large', font: 'times', border: false, corners: 'square' };
const bar = (more) => Object.assign({ id: 'b1', chart: 'bar', title: 'Sales', w: 6, h: 280, meta: { metric: 'Sales' } }, more);
const dash = (blocks, more) => Object.assign({ format: 'dixi-dashboard', version: 1, name: 'Styled' }, more, { blocks });

test('a style keeps every option, and only what differs from the default', () => {
  assert.deepEqual(Y.clean(FULL), FULL); assert.deepEqual(Y.cleanTheme(THEME), THEME);
  assert.equal(Y.clean({ labels: 'auto', legend: 'auto', numbers: 'auto', decimals: 'auto', grid: true, from: 'zero', prefix: '', axis: '  ', highlight: '', line: null }), undefined);
  assert.equal(Y.cleanTheme({ colors: 'dixi', text: 'medium', font: 'system', border: true, corners: 'round' }), undefined);
  for (const none of [undefined, null, {}]) { assert.equal(Y.clean(none), undefined); assert.equal(Y.cleanTheme(none), undefined); }
  assert.deepEqual(Y.clean({ color: '#1F9D63', decimals: 0, highlight: 2026 }), { color: '#1f9d63', decimals: 0, highlight: '2026' });
  assert.deepEqual(Y.clean({ highlight: '<25' }), { highlight: '<25' }, 'an age group is a value like any other');
});

test('an unknown option, a bad color, code and an address are refused in words that say what to do', () => {
  const no = (o, re) => assert.throws(() => Y.clean(o), re), theme = (o, re) => assert.throws(() => Y.cleanTheme(o), re);
  no({ css: 'color:red' }, /no option "css"\. Remove it\. The options are: highlight, /); no({ line: { value: 1, dash: 2 } }, /no option "dash"/); no('bold', /"style" must be an object/); no([], /must be an object/);
  for (const c of ['red', '#fff', '#12345', '#1f9d63;', 'url(#a)', 7]) no({ color: c }, /six digits after a #, e\.g\. #1f9d63/);
  for (const t of ['<b>Goal</b>', 'a{b', 'x;y']) no({ axis: t }, /Axis title is plain text: remove < > \{ \} and ;/);
  for (const t of ['http://a.example', 'www.a.example', 'javascript:go', 'url(x)']) no({ line: { value: 1, label: t } }, /cannot hold a web address/);
  no({ unit: '<i>' }, /Unit is plain text/); no({ prefix: 'EUROS =' }, /Prefix can have at most 6 characters/); no({ axis: 5 }, /Axis title must be a text/);
  no({ line: { label: 'Goal' } }, /needs a value/); for (const v of ['5', NaN, Infinity, 1e16]) no({ line: { value: v } }, /must be a number, e\.g\. 1500/);
  no({ decimals: 4 }, /"4" is not a choice for "decimals"\. Choose one of: auto, 0, 1, 2, 3/); no({ from: 'cut' }, /zero, fit/); no({ grid: 'no' }, /not a choice for "grid"/);
  no({ highlight: { a: 1 } }, /one value/); no({ highlight: 'x'.repeat(201) }, /at most 200/);
  theme({ font: 'https://fonts.example/a.css' }, /Choose one of: system, arial/); theme({ colors: ['#ffffff'] }, /not a choice for "colors"/); theme({ background: 'x' }, /The theme has no option "background"/);
  assert.throws(() => Y.clean(JSON.parse('{"__proto__":{"a":1}}')), /no option "__proto__"/);
});

test('the server stores a clean style and theme, names the chart with a mistake, and adds nothing to a dashboard without them', () => {
  const s = clean(dash([bar({ style: Object.assign({ legend: 'auto' }, FULL, { legend: 'auto' }) }), bar({ id: 'b2', style: { labels: 'auto' } }), bar({ id: 'n', chart: 'note', style: { labels: 'on' } })], { theme: THEME })).spec;
  const want = Object.assign({}, FULL); delete want.legend;
  assert.deepEqual(s.blocks.map((b) => b.style), [want, undefined, undefined]); assert.deepEqual(s.theme, THEME); assert.deepEqual(clean(s).spec, s, 'cleaning twice changes nothing');
  assert.match(clean(dash([bar({ style: { color: 'red' } })])).error, /^"Sales": The color "red" must be written/); assert.match(clean(dash([bar({ title: '', style: { x: 1 } })])).error, /^"Columns": /);
  assert.match(clean(dash([bar({ style: 'x' })])).error, /"style" must be an object/); assert.match(clean(dash([bar()], { theme: { a: 1 } })).error, /^The theme has no option "a"/);
  const plain = clean(dash([bar()])).spec; assert.ok(!('theme' in plain) && !('style' in plain.blocks[0]));
});

test('a drawing gets only what it can take, and a chart that starts at zero has no choice about it', () => {
  assert.deepEqual(Y.use(FULL, 'table'), { numbers: 'compact', decimals: 0, prefix: '€', unit: 'pcs' }); assert.deepEqual(Y.use(FULL, 'note'), {}); assert.deepEqual(Y.use(undefined, 'bar'), {});
  for (const k of ['bar', 'hbar', 'area', 'stacked', 'share', 'combo', 'cumulative', '=bar', '=area', '=dual', '=circle']) assert.ok(!('from' in Y.can(k)), k);
  for (const k of ['line', 'scatter', '=line', '=scatter']) assert.deepEqual(Y.can(k).from, ['zero', 'fit'], k);
  const live = (a) => Object.keys(Y.can('=bar', a)); assert.ok(live({}).includes('color') && !live({}).includes('legend')); assert.ok(!live({ split: true }).includes('color') && live({ split: true }).includes('legend'));
  assert.ok(!live({ many: true }).includes('axis')); assert.ok(!live({ plain: true }).includes('highlight')); assert.deepEqual(Object.keys(Y.can('=table', { pct: true })), ['decimals']); assert.deepEqual(Y.can('=table', { duration: true }), {});
  assert.deepEqual(Y.use({ legend: 'top' }, 'donut'), {}); assert.deepEqual(Y.use({ legend: 'off' }, 'donut'), { legend: 'off' });
});

test('colors: the model first, then the highlight, then the main color, then the theme', () => {
  const own = '#1f9d63', main = '#c2418f', auto = '#4C3FE0', t = (st, v, o) => Y.tint(st, v, o, auto);
  assert.deepEqual([t({}, 'North'), t({ color: main }, 'North'), t({ color: main }, 'North', own)], [auto, main, own]);
  const h = { highlight: 'North', color: main }; assert.deepEqual([t(h, 'North'), t(h, 'South'), t(h, 'North', own), t(h, 'South', own)], [main, Y.GREY, own, own + Y.PALE]);
  assert.deepEqual(Y.among(h, ['South']), { color: main }, 'a value that is not in the chart turns nothing grey'); assert.equal(Y.among(h, ['North']), h); assert.equal(Y.among({ highlight: '2026' }, [2026]).highlight, '2026');
  const L = require('../query/look.js'); for (const c of [Y.GREY]) assert.equal(L.hard(c), ''); assert.equal(L.hard(t({ color: '#ffff00' }, 'x')), '', 'a shade nobody can see is changed');
});

test('numbers: full, compact, decimals, prefix and unit; the marks of an axis stay apart', () => {
  const n = (st, v, k, tick) => Y.number(st, v, k, tick);
  assert.deepEqual([n({ numbers: 'full' }, 1284300, 'money'), n({ numbers: 'compact' }, 1284300, 'money'), n({ numbers: 'compact' }, 12, 'number')], ['$1,284,300', '$1.28M', '12']);
  assert.deepEqual([n({ prefix: '€' }, 85600, 'money'), n({ unit: 'pcs' }, 85600, 'money'), n({ unit: 'pcs', numbers: 'full' }, -85600)], ['€85.6K', '85.6K pcs', '-85,600 pcs']);
  assert.deepEqual([n({ decimals: 0 }, 1284300), n({ decimals: 3 }, 1284300), n({ decimals: 0 }, 0.256, 'pct'), n({ decimals: 0 }, 999960), n({}, 999.6), n({ decimals: 1 }, null)], ['1M', '1.284M', '26%', '1M', '999.6', '—']);
  assert.deepEqual([1000, 1250, 1500].map((v) => n({ decimals: 0, unit: 'pcs' }, v, '', true)), ['1K', '1.25K', '1.5K']);
  assert.ok(!Y.counts({ labels: 'on' }) && Y.counts({ decimals: 0 }));
});

/* ── through the server ── */
async function call(p, { as = ADMIN, method = 'GET', body, headers = {} } = {}) {
  const h = Object.assign({ 'x-dixi-proxy-secret': SECRET, 'x-remote-user': as }, headers); if (body !== undefined) h['content-type'] = 'application/json';
  const r = await fetch(`http://127.0.0.1:${PORT}${p}`, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) }), text = await r.text();
  let json = null; try { json = JSON.parse(text.replace(/^\uFEFF/, '')); } catch { /* not JSON */ }
  return { status: r.status, text, json };
}
const post = (p, body, as) => call(p, { method: 'POST', body, as });
const ok = async (r) => { const x = await r; assert.equal(x.status, 200, x.text.slice(0, 600)); return x.json; };
const save = (id, spec, as) => ok(post('/_dash/save', { id, spec, note: 'x' }, as));
const get = async (id, as, n) => (await ok(call('/_dash/get?id=' + id + (n ? '&n=' + n : ''), { as }))).spec;

test.before(async () => {
  work = fs.mkdtempSync(path.join(os.tmpdir(), 'dixi-style-')); PORT = await freePort();
  child = spawn(process.execPath, ['-r', './dixi-auth.js', 'server.js'], { cwd: APP, stdio: ['ignore', 'pipe', 'pipe'],
    env: Object.assign({}, process.env, { PORT: String(PORT), DIXI_BIND: '127.0.0.1', WORK_DIR: work, DATA_DIR: path.join(work, '_data'),
      DIXI_PROXY_SECRET: SECRET, ADMIN_EMAILS: ADMIN, DIXI_SECRET_KEY: 'k'.repeat(44), APP_BRAND_DIR: 'brand', NODE_ENV: 'test' }) });
  child.stdout.on('data', (b) => { logs += b; }); child.stderr.on('data', (b) => { logs += b; });
  for (let i = 0; ; i++) { try { if ((await call('/_cockpit')).status === 200) break; } catch { /* not up yet */ } if (i > 600) throw new Error('Dixi did not start:\n' + logs.slice(-3000)); await new Promise((r) => setTimeout(r, 100)); }
  await ok(post('/_datasets/save', { isNew: true, code: 'orders', name: 'orders', mode: 'replace', columns: [{ name: 'region', type: 'STRING' }, { name: 'sales', type: 'NUMBER' }] }));
  const c = await ok(post('/_datasets/check', { code: 'orders', fileName: 'o.csv', b64: Buffer.from('region,sales\nNorth,6\nQuayside,9\n').toString('base64') })); await ok(post('/_datasets/commit', { token: c.token }));
  const model = (name, o) => ok(post('/_models/save', { model: Object.assign({ name, source: { conn: 'dixi', kind: 'table', schema: 'main', table: 'orders' }, columns: [{ name: 'region', label: 'Region' }, { name: 'sales', label: 'Sales' }], build: [{ kieu: 'nguoi', id: MATE }] }, o) }));
  MID = (await model('Orders', { rls: { column: 'region', rules: [{ kieu: 'nguoi', id: MATE, values: ['North'] }] } })).model.id; OPEN = (await model('Open orders')).model.id;
});
test.after(() => { if (child) child.kill(); try { fs.rmSync(work, { recursive: true, force: true }); } catch { /* still open on Windows */ } });

const live = (id, model, style) => bar({ id, view: { model, modelName: 'Orders', state: W.norm({ sh: { cols: [{ id: 'a', f: 'c:region' }], rows: [{ id: 'b', f: 'c:sales', agg: 'sum' }] }, mark: 'bar' }) }, style });

test('style and theme survive a save, a second version, a download and an import; a mistake is refused with 400', async () => {
  const one = await save('', dash([bar({ style: FULL }), bar({ id: 'b2' })], { theme: THEME })), s = await get(one.id);
  assert.deepEqual([s.blocks[0].style, s.blocks[1].style, s.theme], [FULL, undefined, THEME]);
  await save(one.id, dash([bar({ style: { labels: 'on' } })])); const now = await get(one.id); assert.deepEqual([now.blocks[0].style, now.theme], [{ labels: 'on' }, undefined]);
  assert.deepEqual((await get(one.id, ADMIN, 1)).blocks[0].style, FULL, 'the first version is as it was');
  const file = await ok(call(`/_dash/download?id=${one.id}&n=1&as=json`)); assert.deepEqual([file.blocks[0].style, file.theme], [FULL, THEME]);
  const again = await get((await save('', file)).id); assert.deepEqual([again.blocks[0].style, again.theme], [FULL, THEME], 'import of that file');
  const bad = await post('/_dash/save', { spec: dash([bar({ style: { axis: '<img src=x>' } })]), note: 'x' }); assert.equal(bad.status, 400); assert.match(bad.json.error, /"Sales": Axis title is plain text/);
});

test('the theme goes into the file, the brief for an AI and the page of the Builder; a dashboard without one gets none of it, and a wrong one is refused', async () => {
  const down = async (id, as) => (await call(`/_dash/download?id=${id}&as=${as}`)).text, blocks = [bar({})];
  const plain = await save('', dash(blocks)), safe = await save('', dash(blocks, { theme: THEME })), firm = await save('', dash(blocks, { theme: { colors: 'company' } }));
  const a = await down(plain.id, 'html'), b = await down(safe.id, 'html'); assert.match(a, /<body class="view"><div/); assert.doesNotMatch(a, /,K=\{/); assert.match(b, /<body class="view" style="--brand:#0075cf;/); assert.match(b, /,K=\{"colors":\["#0075cf"/);
  assert.match(await down(safe.id, 'ai'), /Theme of the dashboard: \{"colors":"safe"/); assert.doesNotMatch(await down(plain.id, 'ai'), /Theme of the dashboard/);
  assert.match((await call('/builder/')).text, /data-brand=""/); assert.equal((await call('/builder/theme.client.js')).status, 200);
  await ok(post('/_branding', { color: '#0b6e4f' })); try { assert.match((await call('/builder/')).text, /data-brand="#0b6e4f"/); assert.match(await down(firm.id, 'html'), /,K=\{"colors":\["#0b6e4f"/); } finally { await ok(post('/_branding', { color: '' })); }
  for (const [t, re] of [[{ background: '#fff' }, /The theme has no option "background"/], [{ colors: '#ff0000' }, /not a choice for "colors"/], [{ font: '<style>' }, /Choose one of: system, arial, tahoma, times/], ['ocean', /"theme" must be an object/]]) { const r = await post('/_dash/save', { spec: dash(blocks, { theme: t }), note: 'x' }); assert.equal(r.status, 400, r.text); assert.match(r.json.error, re); }
});

test('row-level security: a person limited to North never receives the highlight Quayside, and saving does not lose it', async () => {
  const blocks = [live('hid', MID, { highlight: 'Quayside', labels: 'on' }), live('all', OPEN, { highlight: 'Quayside2' }), bar({ id: 'sample', style: { highlight: 'South' } })];
  const d = await save('', dash([bar()]), MATE); await save(d.id, dash(blocks));       // the dashboard of this person, with a version by an admin
  assert.equal((await get(d.id)).blocks[0].style.highlight, 'Quayside', 'who sees every row sees the highlight');
  const mine = await get(d.id, MATE), by = Object.fromEntries(mine.blocks.map((b) => [b.id, b.style]));
  assert.deepEqual(by, { hid: { labels: 'on', kept: 'hid' }, all: { highlight: 'Quayside2' }, sample: { highlight: 'South' } }, 'a model with every row, and sample values, hide nothing');
  for (const as of ['json', 'html', 'csv', 'ai']) assert.doesNotMatch((await call(`/_dash/download?id=${d.id}&as=${as}`, { as: MATE })).text, /Quayside(?!2)/, as);

  const hid = mine.blocks[0];                                                          // they format it, copy it and put it on a model where they see every row
  const copy = Object.assign({}, hid, { id: 'copy' }), moved = Object.assign({}, hid, { id: 'moved', view: Object.assign({}, hid.view, { model: OPEN }) });
  await save(d.id, dash([Object.assign({}, hid, { style: Object.assign({ legend: 'off' }, hid.style) }), copy, moved]), MATE);
  const after = Object.fromEntries((await get(d.id)).blocks.map((b) => [b.id, b.style]));
  assert.deepEqual(after.hid, { highlight: 'Quayside', labels: 'on', legend: 'off' }); assert.equal(after.copy.highlight, 'Quayside'); assert.deepEqual(after.moved, { labels: 'on' });
  assert.doesNotMatch((await call('/_dash/get?id=' + d.id, { as: MATE })).text, /Quayside/);

  await save(d.id, dash([Object.assign({}, hid, { style: { kept: 'hid', highlight: 'North' } })]), MATE); assert.deepEqual((await get(d.id)).blocks[0].style, { highlight: 'North' }, 'another choice counts');
  const other = await save('', dash([hid]), MATE); assert.deepEqual((await get(other.id)).blocks[0].style, { labels: 'on' }, 'another dashboard does not hand it out');
});

test('a report made from a dashboard has the format of every chart; its highlight only in a file with a row of that value', async () => {
  const d = await save('', dash([live('shops', MID, { highlight: 'Quayside', labels: 'on', color: '#1a9ab8' }), live('day', OPEN, { highlight: '2026-03', axis: 'Money' })]));
  const r = await ok(post('/_dash/draft', { id: d.id, n: 1 })), phase = async (id) => { let ph = ''; for (let i = 0; i < 600 && !['san-sang', 'loi'].includes(ph); i++) { await new Promise((go) => setTimeout(go, 100)); ph = ((await call('/_status').catch(() => ({ json: {} }))).json[id] || {}).phase || ''; } assert.equal(ph, 'san-sang', logs.slice(-3000)); };
  await phase(r.report + '-preview'); await ok(post('/_pkg_activate', { id: r.report, periodOk: true })); await phase(r.report);
  const c = (await call('/_cockpit')).json.reports.find((q) => q.id === r.report); await ok(post('/_grants', { id: r.report, ds: c.quyen.concat([{ kieu: 'nguoi', id: MATE, vai: 'xem', den: '' }]), v: c.quyenV }));
  const page = async (as) => (await call(`/r/${r.report}?frame=1`, { as })).text, all = await page(ADMIN), mine = await page(MATE), part = (t, id) => JSON.parse(new RegExp(`id="${id}">(.*?)</script>`).exec(t)[1]);
  for (const t of [all, mine]) assert.deepEqual(part(t, 'dixi-dashboard').blocks.map((b) => b.style), [{ labels: 'on', color: '#1a9ab8' }, { axis: 'Money', highlight: '2026-03' }]);
  assert.deepEqual(Object.values(part(all, 'dixi-look')).map((x) => x['highlight:shops:0']), [{ order: ['Quayside'] }]); assert.deepEqual(part(mine, 'dixi-look'), {}); assert.doesNotMatch(mine, /Quayside/);
});

test('AI: the connector stores a style, names a mistake, and leaves out a highlight like the screen does', async () => {
  token = (await ok(post('/_mcp_tokens', { name: 'ai', scope: 'edit', days: 1 }, MATE))).token; assert.ok(token);
  const tool = async (name, args) => { const r = await call('/mcp', { method: 'POST', body: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, headers: { authorization: 'Bearer ' + token, accept: 'application/json' } }); return r.json.result; };
  const bad = await tool('save_version', { spec: dash([bar({ style: { color: 'blue' } })]), note: 'x' }); assert.equal(bad.isError, true); assert.match(bad.content[0].text, /six digits/);
  const made = await tool('save_version', { spec: dash([live('hid', MID)], { theme: { colors: 'safe' } }), note: 'x' }), code = made.structuredContent.dashboard;
  await save(code, dash([live('hid', MID, { highlight: 'Quayside' })])); const seen = await tool('get_version', { dashboard: code });
  assert.doesNotMatch(JSON.stringify(seen), /Quayside/); assert.deepEqual(seen.structuredContent.spec.blocks[0].style, { kept: 'hid' });
});
