'use strict';
// A template somebody bought on usedixi.com/templates, in their own Dixi: the calls it makes (none by itself), what it keeps, where the
// template lands, and the stamp that stays with it (builder/bought.ts, lib/template-license.ts). And on usedixi.com: a connection of an
// AI for the templates a person bought, which opens nothing else (access/oauth.ts).
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const crypto = require('node:crypto'), fs = require('node:fs'), http = require('node:http'), os = require('node:os'), path = require('node:path');
const { freePort } = require('./lib/port.js');
const LIC = require('../lib/template-license.js');
const APP = path.join(__dirname, '..'), SECRET = 's' + process.pid, ADMIN = 'admin@example.com', VIEWER = 'viewer@example.com';
const pair = crypto.generateKeyPairSync('ed25519'), PUB = pair.publicKey.export({ type: 'spki', format: 'der' }).toString('base64'), KEYS = { test: PUB };
const KEY = 'dxt_' + 'k'.repeat(43), KEY2 = 'dxt_' + 'h'.repeat(43), L = 'T-7K4M-92QX', H = 'T-2222-HHHH';
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'dixi-bought-'));
const stamp = (order, version) => LIC.sign({ v: 1, kid: 'test', template: 'store-review', version, order, to: 'Harbor Lane Market', issued: '2027-01-15', sha: 'a'.repeat(32) }, pair.privateKey);
const block = { id: 'b1', chart: 'bar', title: 'Sales by store', w: 6, h: 280, meta: { metric: 'Net revenue' } };
const layout = (v, title) => ({ format: 'dixi-dashboard', version: 1, name: 'Store review', blocks: [Object.assign({}, block, { title: title || block.title })], license: stamp(L, v) });
let HTML = '<!doctype html><title>Full</title><h1>Full report</h1>', BAD = false, SAY = null, shop; const asked = [], kids = [], dixi = {};
/** usedixi.com, as far as an installation sees it. */
function answer(req, body) {
  const auth = req.headers.authorization, p = new URL(req.url, 'http://x');
  if (SAY) return [200, SAY];
  if (p.pathname.endsWith('/redeem')) {
    if (body.code === 'GOOD-CODE-0000-0001') { const l = layout(1); if (BAD) l.license.to = 'Somebody Else'; return [200, { order: L, name: 'Store review', slug: 'store-review', author: 'An Nguyen', to: 'Harbor Lane Market', kind: 'layout', version: 1, layout: l, key: KEY }]; }
    if (body.code === 'GOOD-CODE-0000-0002') return [200, { order: H, name: 'Full report', slug: 'store-review', author: 'An Nguyen', to: 'Harbor Lane Market', kind: 'html', version: 1, html: LIC.stampHtml(HTML, stamp(H, 1)), key: KEY2 }];
    return [400, { error: 'This code is not valid, or was used already.' }];
  }
  if (p.pathname.endsWith('/pull')) { const h = p.searchParams.get('order') === H; if (auth !== 'Bearer ' + (h ? KEY2 : KEY)) return [403, { error: 'No.' }];
    if (p.searchParams.get('have') === '2') return [200, { order: L, version: 2, same: true }];
    return [200, h ? { order: H, slug: 'store-review', kind: 'html', version: 2, html: LIC.stampHtml(HTML, stamp(H, 2)) } : { order: L, slug: 'store-review', kind: 'layout', version: 2, layout: layout(2, 'Sales by store and week') }]; }
  if (p.pathname.endsWith('/leave')) return auth === 'Bearer ' + KEY ? [200, { ok: true }] : [403, { error: 'This installation is not linked.' }];
  return [404, { error: 'No.' }];
}
async function call(name, p, { as = ADMIN, method = 'GET', body, headers } = {}) {
  const r = await fetch(`http://127.0.0.1:${dixi[name].port}${p}`, { method, redirect: 'manual', body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
    headers: Object.assign({}, headers || { 'x-dixi-proxy-secret': SECRET, 'x-remote-user': as }, body === undefined ? {} : { 'content-type': typeof body === 'string' ? 'application/x-www-form-urlencoded' : 'application/json', origin: `http://127.0.0.1:${dixi[name].port}` }) });
  const text = await r.text(); let json = null; try { json = JSON.parse(text); } catch { /* not JSON */ }
  return { status: r.status, text, json, headers: r.headers };
}
const post = (p, body, as) => call('own', p, { method: 'POST', body, as });
const ok = (r) => { assert.equal(r.status, 200, r.text.slice(0, 500)); return r.json; };
const spec = async (id, n) => { const j = ok(await call('own', `/_dash/get?id=${id}${n ? '&n=' + n : ''}`)); return j.spec || j; };
const boards = async () => ok(await call('own', '/_dash/list')).dashboards;
async function start(name, env) {
  const port = await freePort(), w = path.join(work, name), d = dixi[name] = { port, logs: '', data: path.join(w, '_data') };
  const c = spawn(process.execPath, ['-r', './dixi-auth.js', 'server.js'], { cwd: APP, stdio: ['ignore', 'pipe', 'pipe'], env: Object.assign({}, process.env, { PORT: String(port), DIXI_BIND: '127.0.0.1', WORK_DIR: w, DATA_DIR: d.data,
    DIXI_PROXY_SECRET: SECRET, ADMIN_EMAILS: ADMIN, DIXI_SECRET_KEY: 'k'.repeat(44), NODE_ENV: 'test', DIXI_TEMPLATE_TEST_KEY: PUB, DIXI_UPDATE_CHECK: '0' }, env) });
  kids.push(c); c.stdout.on('data', (b) => { d.logs += b; }); c.stderr.on('data', (b) => { d.logs += b; });
  for (let i = 0; ; i++) { try { if ((await call(name, '/_cockpit')).status === 200) return; } catch { /* not up yet */ } if (i > 400) throw new Error(`${name} did not start:\n` + d.logs.slice(-3000)); await new Promise((r) => setTimeout(r, 100)); }
}
test.before(async () => {
  shop = http.createServer((req, res) => { let b = ''; req.on('data', (c) => { b += c; }); req.on('end', () => {
    const body = b ? JSON.parse(b) : null; asked.push({ url: req.url, body, headers: req.headers });
    const [code, o] = answer(req, body); res.writeHead(code, { 'content-type': 'application/json' }); res.end(typeof o === 'string' ? o : JSON.stringify(o)); }); });
  await new Promise((go) => shop.listen(0, '127.0.0.1', () => go(undefined)));
  const SRC = `http://127.0.0.1:${shop.address().port}/templates/api/`;
  await Promise.all([start('own', { DIXI_TEMPLATE_SOURCE: SRC }), start('site', { DIXI_TEMPLATES_URL: '/templates/', DIXI_TEMPLATE_SOURCE: SRC }), start('off', { DIXI_TEMPLATE_SOURCE: 'off' })]);
});
test.after(() => { for (const c of kids) c.kill('SIGKILL'); shop.closeAllConnections(); shop.close(); try { fs.rmSync(work, { recursive: true, force: true }); } catch { /* ignore */ } });

test('admins only, and not at all when it is off or on usedixi.com itself', async () => {
  assert.match((await call('own', '/')).text, /data-ar="bought"/); assert.doesNotMatch((await call('own', '/', { as: VIEWER })).text, /data-ar="bought"|id="bgCode"/);
  assert.equal((await post('/_bought/add', { email: 'bo@example.com', code: 'GOOD-CODE-0000-0001' }, VIEWER)).status, 403); assert.equal((await call('own', '/_bought/list', { as: VIEWER })).status, 403);
  for (const n of ['off', 'site']) { assert.doesNotMatch((await call(n, '/')).text, /data-ar="bought"|id="bgCode"/); assert.equal((await call(n, '/_bought/list')).status, 404); assert.equal((await call(n, '/_bought/add', { method: 'POST', body: { email: 'a@example.com', code: 'x' } })).status, 404); }
  assert.equal(asked.length, 0, 'opening the page calls nobody');
});
test('a layout: two words travel, it stands in Dashboard builder, and the key is not readable', async () => {
  assert.match((await post('/_bought/add', { email: 'bo@example.com', code: 'NOPE' })).json.error, /not valid/); assert.equal((await boards()).length, 0);
  BAD = true; const r = await post('/_bought/add', { email: 'bo@example.com', code: 'GOOD-CODE-0000-0001' }); BAD = false;
  assert.match(r.json.error, /no valid licence/, 'a changed name is not accepted'); assert.equal((await boards()).length, 0);
  asked.length = 0; const j = ok(await post('/_bought/add', { email: 'Bo@example.com', code: ' GOOD-CODE-0000-0001 ' })); assert.match(j.message, /Added as DB-0001/);
  assert.equal(asked.length, 1); assert.deepEqual(asked[0].body, { email: 'bo@example.com', code: 'GOOD-CODE-0000-0001' });
  const told = JSON.stringify(asked[0].headers); for (const w of [ADMIN, 'dixi', String(dixi.own.port)]) assert.ok(!told.toLowerCase().includes(w), `«${w}» was sent`);
  const d = (await boards())[0]; assert.deepEqual((await spec(d.id)).license, layout(1).license);
  const kept = fs.readFileSync(path.join(dixi.own.data, 'bought-templates.json'), 'utf8'); assert.ok(!kept.includes(KEY)); assert.equal(JSON.parse(kept).length, 1, 'the second try of an order takes the place of the first');
  assert.ok(!JSON.stringify(ok(await call('own', '/_bought/list'))).includes('key'));
});
test('the stamp stays through saves, an AI that leaves it out, and the files; a changed one does not count', async () => {
  const d = (await boards())[0], sp = await spec(d.id); delete sp.license; sp.blocks[0].title = 'Ours';
  ok(await post('/_dash/save', { id: d.id, spec: sp, note: 'Our title' })); assert.equal((await spec(d.id)).license.to, 'Harbor Lane Market');
  const html = (await call('own', `/_dash/download?id=${d.id}&as=html`)).text; assert.equal(LIC.inHtml(html, KEYS).order, L); assert.match(html, />Licensed to Harbor Lane Market · T-7K4M-92QX</);
  assert.match((await call('own', `/_dash/download?id=${d.id}&as=ai`)).text, /Keep this line at the end of the report.*Licensed to Harbor Lane Market/);
  const tk = ok(await post('/_mcp_tokens', { name: 'ai', scope: 'edit', days: 1 })).token;
  sp.blocks[0].title = 'By AI';
  const r = await call('own', '/mcp', { method: 'POST', headers: { authorization: 'Bearer ' + tk }, body: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'save_version', arguments: { dashboard: d.code, note: 'AI', spec: sp } } } });
  assert.ok(!r.json.result.isError, r.text.slice(0, 600)); const now = await spec(d.id); assert.equal(now.blocks[0].title, 'By AI'); assert.equal(now.license.order, L);
  // Another organisation's file: brought in, and it says whose it is. One changed letter: no stamp.
  const mine = ok(await post('/_dash/save', { spec: Object.assign(layout(1), { license: Object.assign(layout(1).license, { to: 'Me' }) }), note: 'x' })); assert.equal((await spec(mine.id)).license, undefined);
  ok(await post('/_dash/delete', { id: mine.id }));
});
test('a new version stands beside the one in use', async () => {
  const d = (await boards())[0], was = (await spec(d.id)).blocks[0].title; const n = (await boards())[0].current;
  const j = ok(await post('/_bought/update', { order: L })); assert.match(j.message, /People still see the version you use now/);
  const after = (await boards())[0]; assert.equal(after.current, n); assert.equal((await spec(d.id)).blocks[0].title, was); assert.equal((await spec(d.id, n + 1)).blocks[0].title, 'Sales by store and week');
  asked.length = 0; assert.match(ok(await post('/_bought/update', { order: L })).message, /latest version \(2\)/); assert.equal(asked[0].url, `/templates/api/pull?order=${L}&have=2`);
});
test('an HTML report waits as a draft, with its stamp', async () => {
  const j = ok(await post('/_bought/add', { email: 'bo@example.com', code: 'GOOD-CODE-0000-0002' })); assert.match(j.message, /as a draft: STORE-REVIEW/); assert.equal(j.item.target.code, 'STORE-REVIEW');
  const reports = ok(await call('own', '/_cockpit')).reports; assert.ok(!reports.some((r) => r.id === 'store-review'), 'nothing is published'); assert.ok(reports.some((r) => r.id === 'store-review-preview'));
  const files = fs.readdirSync(path.join(work, 'own'), { recursive: true }).map(String).filter((f) => /store-review.*app\.html$/.test(f)); assert.ok(files.length); assert.equal(LIC.inHtml(fs.readFileSync(path.join(work, 'own', files[0]), 'utf8'), KEYS).order, H);
  assert.match(ok(await post('/_bought/update', { order: H })).message, /Version 2 came in as a draft/);
});
test('release gives the place back and leaves the dashboard; strange answers change nothing', async () => {
  const before = fs.readFileSync(path.join(dixi.own.data, 'bought-templates.json'), 'utf8');
  for (const x of ['<html>', { order: '../../x', key: KEY }, { order: L, key: 'short' }, '"text"']) { SAY = x; const r = await post('/_bought/add', { email: 'bo@example.com', code: 'GOOD-CODE-0000-0001' }); assert.equal(r.status, 502, r.text); }
  SAY = null; assert.equal(fs.readFileSync(path.join(dixi.own.data, 'bought-templates.json'), 'utf8'), before);
  assert.match(ok(await post('/_bought/release', { order: L })).message, /Released/); assert.equal((await boards()).length, 1); assert.deepEqual(ok(await call('own', '/_bought/list')).items.map((x) => x.order), [H]);
  assert.match(ok(await post('/_bought/release', { order: H })).message, /did not know/); assert.equal((await post('/_bought/update', { order: L })).status, 404);
});

/** An AI app that connects to one address: register, consent, exchange. */
async function connect(name, resource, change) {
  const redirect_uri = 'http://127.0.0.1:9/cb', v = 'v'.repeat(50), open = { headers: {} };
  const c = (await call(name, '/oauth/register', { ...open, method: 'POST', body: { client_name: 'Some AI', redirect_uris: [redirect_uri] } })).json;
  const q = new URLSearchParams({ response_type: 'code', client_id: c.client_id, redirect_uri, code_challenge: crypto.createHash('sha256').update(v).digest('base64url'), code_challenge_method: 'S256', scope: 'read edit', resource });
  const first = await call(name, `/oauth/authorize?${q}`); if (first.status === 302) return { refused: new URL(first.headers.get('location')).searchParams.get('error') };
  const b = new URLSearchParams(); for (const m of first.text.matchAll(/<input type="hidden" name="([^"]*)" value="([^"]*)">/g)) b.set(m[1], m[2].replace(/&amp;/g, '&')); b.set('_scope', 'edit'); b.set('_days', '30'); b.set('_action', 'allow');
  const back = await call(name, '/oauth/authorize', { method: 'POST', body: String(b) }), code = new URL(back.headers.get('location')).searchParams.get('code');
  const grant = (o) => call(name, '/oauth/token', { ...open, method: 'POST', body: String(new URLSearchParams(Object.assign({ client_id: c.client_id }, o))) });
  return { page: first.text, grant, t: await grant({ grant_type: 'authorization_code', redirect_uri, code, code_verifier: v, resource: change || resource }) };
}
test('on usedixi.com: a connection for bought templates opens those and nothing else', async () => {
  const meta = (await call('site', '/.well-known/oauth-protected-resource/templates/mine/mcp', { headers: {} })).json, mine = meta.resource, main = (await call('site', '/.well-known/oauth-protected-resource', { headers: {} })).json.resource;
  assert.match(mine, /\/templates\/mine\/mcp$/); assert.match(main, /\/mcp$/); assert.deepEqual(meta.scopes_supported, ['read']);
  assert.notEqual((await call('own', '/.well-known/oauth-protected-resource/templates/mine/mcp', { headers: {} })).json?.resource, mine, 'a customer has no such address');
  const who = (t) => call('site', '/oauth/templates-user', { headers: { authorization: 'Bearer ' + t } }), dixiSays = async (t) => (await call('site', '/mcp', { method: 'POST', headers: { authorization: 'Bearer ' + t }, body: { jsonrpc: '2.0', id: 1, method: 'tools/list' } })).status;
  const a = await connect('site', mine), d = await connect('site', main); assert.match(a.page, /the templates you bought/); assert.doesNotMatch(a.page, /propose changes/); assert.match(d.page, /propose changes/);
  assert.equal(a.t.json.scope, 'read', 'whatever the form says'); assert.deepEqual((await who(a.t.json.access_token)).json, { email: ADMIN }); assert.equal(await dixiSays(a.t.json.access_token), 401);
  assert.equal(await dixiSays(d.t.json.access_token), 200); assert.equal((await who(d.t.json.access_token)).status, 401); assert.equal((await who(a.t.json.refresh_token)).status, 401);
  // It stays so after a refresh, and a refresh cannot turn it into the other one.
  const swap = await a.grant({ grant_type: 'refresh_token', refresh_token: a.t.json.refresh_token, resource: main }); assert.equal(swap.json.error, 'invalid_target');
  const again = (await a.grant({ grant_type: 'refresh_token', refresh_token: a.t.json.refresh_token })).json; assert.equal(await dixiSays(again.access_token), 401); assert.equal((await who(again.access_token)).status, 200);
  assert.equal((await connect('site', mine, main)).t.json.error, 'invalid_target'); assert.equal((await connect('site', 'https://example.com/mcp')).refused, 'invalid_target'); assert.equal((await connect('own', mine)).refused, 'invalid_target');
});
