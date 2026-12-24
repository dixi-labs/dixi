// Dixi's own sign-in page (signin.js + dixi-auth.js), end to end against a real Dixi: the proxy marks requests
// «x-dixi-signin: form», a stand-in for Caddy's password check answers 204 / 401, and the users file decides who is
// still allowed. Same start-up as flows.test.js.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');

const APP = path.join(__dirname, '..');
const SECRET = 'test-proxy-secret-signin-' + process.pid;
let PORT = 0, child = null, work = '', logs = '', check = null, users = '';

const { freePort } = require('./lib/port.js');
/** A request as Caddy (Caddyfile.basic) sends it: proxy secret + form mode; `cookie` = the session, if any. */
function viaCaddy(p, { method = 'GET', cookie = '', body, accept = 'text/html', origin, extra = {} } = {}) {
  const headers = Object.assign({ 'x-dixi-proxy-secret': SECRET, 'x-dixi-signin': 'form', accept, 'x-forwarded-for': '203.0.113.7' }, extra);
  if (cookie) headers.cookie = cookie;
  if (body !== undefined) headers['content-type'] = 'application/x-www-form-urlencoded';
  if (origin) headers.origin = origin;
  return fetch(`http://127.0.0.1:${PORT}${p}`, { method, headers, body, redirect: 'manual' });
}
const form = (o) => new URLSearchParams(o).toString();
const sessionOf = (r) => (String(r.headers.get('set-cookie') || '').match(/dixi_s=[^;]+/) || [''])[0];

test.before(async () => {
  work = fs.mkdtempSync(path.join(os.tmpdir(), 'dixi-signin-'));
  users = path.join(work, 'users.caddy');
  fs.writeFileSync(users, 'admin $2a$14$fakehashfakehashfakehashfakehashfakehashfakehashfake\nanna $2a$14$fakehash\n');
  // Stand-in for Caddy's internal password check: admin / right-pass and anna / anna-pass are good.
  check = http.createServer((req, res) => {
    const a = Buffer.from(String(req.headers.authorization || '').replace(/^Basic /, ''), 'base64').toString();
    res.writeHead(a === 'admin:right-pass' || a === 'anna:anna-pass' ? 204 : 401); res.end();
  });
  await new Promise((ok) => check.listen(0, '127.0.0.1', ok));
  PORT = await freePort();
  const env = Object.assign({}, process.env, {
    PORT: String(PORT), DIXI_BIND: '127.0.0.1', WORK_DIR: work, DATA_DIR: path.join(work, '_data'),
    DIXI_PROXY_SECRET: SECRET, ADMIN_EMAILS: 'admin@local', DIXI_SECRET_KEY: 'k'.repeat(44), NODE_ENV: 'test',
    DIXI_USERS_FILE: users, DIXI_SIGNIN_CHECK_URL: `http://127.0.0.1:${check.address().port}/`,
  });
  child = spawn(process.execPath, ['-r', './dixi-auth.js', 'server.js'], { cwd: APP, env, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.on('data', (b) => { logs += b; });
  child.stderr.on('data', (b) => { logs += b; });
  for (let i = 0; i < 600; i++) {
    try { const r = await fetch(`http://127.0.0.1:${PORT}/healthz`); if (r.ok) return; } catch (e) { /* not up yet */ }
    if (child.exitCode !== null) break;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('Dixi did not start:\n' + logs.slice(-3000));
});
test.after(() => {
  if (child) child.kill();
  if (check) check.close();
  try { fs.rmSync(work, { recursive: true, force: true }); } catch (e) { /* ignore */ }
});

test('signed out: pages go to the sign-in page, API calls get 401, the page itself is branded', async () => {
  const r = await viaCaddy('/?x=1');
  assert.equal(r.status, 302);
  assert.equal(r.headers.get('location'), '/_signin?rd=%2F%3Fx%3D1');
  assert.equal((await viaCaddy('/_cockpit', { accept: 'application/json' })).status, 401);
  const pg = await viaCaddy('/_signin?rd=/');
  assert.equal(pg.status, 200);
  const html = await pg.text();
  assert.match(html, /<form method="post" action="\/_signin"/);
  assert.match(html, /<title>Sign in · /);
  assert.equal((await viaCaddy('/_i18n.js', { accept: '*/*' })).status, 200, 'the page needs its translations before sign-in');
});

test('the line under «Sign in» names the organization only when it differs from the app name', () => {
  const js = "require('./access/signin.js').handle({ url: '/_signin', method: 'GET', headers: {}, socket: {} }, { writeHead() {}, end(b) { process.stdout.write(b); } }, 'sso')";
  const line = (app, org) => {
    const env = Object.assign({}, process.env, { APP_TITLE: app, DIXI_ORG_NAME: org, WORK_DIR: path.join(work, 'none'), DATA_DIR: path.join(work, 'none') });
    const html = spawnSync(process.execPath, ['-e', js], { cwd: APP, env, encoding: 'utf8' }).stdout;
    return (html.match(/<p class="sub">(.*?)<\/p>/) || ['', 'no such line'])[1].replace(/<[^>]*>/g, '');
  };
  assert.equal(line('Dixi', 'Dixi'), 'to Dixi');
  assert.equal(line('Dixi', 'DIXI'), 'to Dixi');
  assert.equal(line('Dixi', ''), 'to Dixi');
  assert.equal(line('Dixi', 'Harbor Market'), 'to Dixi · Harbor Market');
});

test('a forged identity header or a mode header without the proxy secret does nothing', async () => {
  const r = await viaCaddy('/_cockpit', { accept: 'application/json', extra: { 'x-remote-user': 'admin' } });
  assert.equal(r.status, 401, 'x-remote-user must be ignored in form mode');
  const noSecret = await fetch(`http://127.0.0.1:${PORT}/_signin`, { headers: { 'x-dixi-signin': 'form' }, redirect: 'manual' });
  assert.notEqual(noSecret.status, 200, 'the sign-in page answered without the proxy secret');
});

test('right password: session cookie, back to where the person was going, signed in as that name', async () => {
  const r = await viaCaddy('/_signin', { method: 'POST', body: form({ u: 'admin', p: 'right-pass', rd: '/?x=1' }) });
  assert.equal(r.status, 303, await r.text());
  assert.equal(r.headers.get('location'), '/?x=1');
  const c = sessionOf(r);
  assert.match(String(r.headers.get('set-cookie')), /HttpOnly; SameSite=Lax/);
  const me = await viaCaddy('/_cockpit', { cookie: c, accept: 'application/json' });
  assert.equal(me.status, 200);
  assert.equal((await me.json()).me.email, 'admin@local');
  const page = await (await viaCaddy('/', { cookie: c })).text();
  assert.match(page, /"logout":"_signout"/, 'Sign out appears for people signed in through the page');
  const out = await viaCaddy('/_signout', { cookie: c });
  assert.equal(out.headers.get('location'), '/_signin');
  assert.match(String(out.headers.get('set-cookie')), /dixi_s=;.*Max-Age=0/);
});

test('a tampered cookie, a foreign rd, and a cross-site POST are refused', async () => {
  const r = await viaCaddy('/_signin', { method: 'POST', body: form({ u: 'admin', p: 'right-pass', rd: '//evil.example/x' }) });
  assert.equal(r.headers.get('location'), '/', 'rd must stay on this site');
  const c = sessionOf(r);
  const bad = c.replace(/.$/, (x) => (x === 'A' ? 'B' : 'A'));
  assert.equal((await viaCaddy('/_cockpit', { cookie: bad, accept: 'application/json' })).status, 401);
  const xs = await viaCaddy('/_signin', { method: 'POST', body: form({ u: 'admin', p: 'right-pass' }), origin: 'https://evil.example',
    extra: { 'x-forwarded-host': 'dixi.example.com' } });
  assert.equal(xs.status, 403);
});

test('wrong passwords: refused, then locked for that name after 5 tries', async () => {
  for (let i = 0; i < 5; i++) {
    const r = await viaCaddy('/_signin', { method: 'POST', body: form({ u: 'anna', p: 'nope' + i }), extra: { 'x-forwarded-for': '198.51.100.' + i } });
    assert.equal(r.status, 401);
    assert.match(await r.text(), /Wrong name or password/);
  }
  const locked = await viaCaddy('/_signin', { method: 'POST', body: form({ u: 'anna', p: 'anna-pass' }), extra: { 'x-forwarded-for': '198.51.100.99' } });
  assert.equal(locked.status, 429, 'the right password must wait out the lock');
});

test('removing a line from users.caddy signs that person out at once', async () => {
  const r = await viaCaddy('/_signin', { method: 'POST', body: form({ u: 'admin', p: 'right-pass', nho: '1' }) });
  const c = sessionOf(r);
  assert.match(String(r.headers.get('set-cookie')), /Max-Age=2592000/, 'Keep me signed in = 30 days');
  assert.equal((await viaCaddy('/_cockpit', { cookie: c, accept: 'application/json' })).status, 200);
  fs.writeFileSync(users, 'anna $2a$14$fakehash\n');
  const t = new Date(Date.now() + 5000); fs.utimesSync(users, t, t);   // a new mtime even on coarse clocks
  assert.equal((await viaCaddy('/_cockpit', { cookie: c, accept: 'application/json' })).status, 401);
});
