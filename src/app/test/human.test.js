// The check for visitors without an account (human.js + dixi-auth.js): scripts stay out, a browser gets in once a day,
// signed-in people and customers without the proxy header never notice.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('child_process');
const crypto = require('crypto');
const fs = require('fs'), net = require('net'), os = require('os'), path = require('path'), vm = require('vm');
const human = require('../human.js');
const SECRET = 's'.repeat(40), UA = 'Mozilla/5.0 (test)';
const solve = (q) => { for (let n = 0; ; n++) if (!(crypto.createHash('sha256').update(`${q}:${n}`).digest().readUInt32BE(0) >>> (32 - human.BITS))) return `${q}:${n}`; };

test('an answer counts once, only for our own question, only for five minutes', () => {
  const q = human.deBai(), a = solve(q);
  assert.equal(human.dung(a.replace(/\d+$/, (n) => Number(n) + 1)), false, 'wrong number');
  assert.equal(human.dung(a, Date.now() + 6 * 60000), false, 'too late');
  assert.equal(human.dung(solve('abc.def.ghi')), false, 'a question we never asked');
  assert.equal(human.dung(a), true);
  assert.equal(human.dung(a), false, 'used twice');
});

let child, PORT, work, logs = '';
const freePort = () => new Promise((r) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });
const call = (p, h, o) => fetch(`http://127.0.0.1:${PORT}${p}`, Object.assign({ redirect: 'manual' }, o, { headers: Object.assign({ 'user-agent': UA, 'x-dixi-proxy-secret': SECRET }, h) }));
const G = { 'x-remote-user': 'guest', 'x-dixi-guests': 'check' }, HTML = { accept: 'text/html' };
test.before(async () => {
  work = fs.mkdtempSync(path.join(os.tmpdir(), 'dixi-human-')); PORT = await freePort();
  child = spawn(process.execPath, ['-r', './dixi-auth.js', 'server.js'], { cwd: path.join(__dirname, '..'), stdio: ['ignore', 'pipe', 'pipe'],
    env: Object.assign({}, process.env, { PORT: String(PORT), DIXI_BIND: '127.0.0.1', WORK_DIR: work, DATA_DIR: path.join(work, '_data'), DIXI_PROXY_SECRET: SECRET,
      ADMIN_EMAILS: 'a@example.com', DIXI_GUEST_USER: 'guest', DIXI_SECRET_KEY: 'k'.repeat(44), NODE_ENV: 'test' }) });
  child.stdout.on('data', (b) => { logs += b; }); child.stderr.on('data', (b) => { logs += b; });
  for (let i = 0; i < 150; i++) {
    try { if ((await fetch(`http://127.0.0.1:${PORT}/healthz`)).ok) return; } catch (e) { /* not up yet */ }
    if (child.exitCode !== null) break;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('Dixi did not start:\n' + logs.slice(-2000));
});
test.after(() => { if (child) child.kill(); try { fs.rmSync(work, { recursive: true, force: true }); } catch (e) { /* ignore */ } });

test('guest: the check first, then in; the page’s own script finds the answer', async () => {
  const r = await call('/', Object.assign({}, G, HTML)), html = await r.text();
  assert.equal(r.status, 403); assert.doesNotMatch(html, /DIXI_CFG|_cockpit/, 'nothing of the app in it');
  for (const p of ['/_cockpit', '/_models/engine.js', '/builder/']) assert.equal((await call(p, G)).status, 401, p);
  // run the script exactly as a browser would
  const answer = await new Promise((ok) => {
    const t = {}, w = { document: { getElementById: () => t }, navigator: { language: 'vi-VN' }, location: { href: '/', reload() {} }, Date, Math, Int32Array, setTimeout,
      fetch: (u, o) => { ok(o.headers['x-dixi-answer']); return new Promise(() => {}); } };
    vm.runInNewContext(/<script>([\s\S]*?)<\/script>/.exec(html)[1], w);
  });
  const bad = await call('/', Object.assign({ 'x-dixi-answer': answer + '1' }, G), { method: 'POST' });
  assert.equal(bad.status, 403); assert.equal(bad.headers.get('set-cookie'), null);
  const good = await call('/', Object.assign({ 'x-dixi-answer': answer, 'x-forwarded-proto': 'https' }, G), { method: 'POST' });
  assert.equal(good.status, 204, await good.text());
  const c = good.headers.get('set-cookie'); assert.match(c, /^dixi_h=.*HttpOnly; SameSite=Lax; Secure$/);
  const cookie = c.split(';')[0], page = await call('/', Object.assign({ cookie }, G, HTML));
  assert.equal(page.status, 200); assert.match(await page.text(), /DIXI_CFG/);
  assert.equal((await call('/_cockpit', Object.assign({ cookie }, G))).status, 200);
  assert.equal((await call('/_cockpit', Object.assign({ cookie }, G, { 'user-agent': 'python' }))).status, 401, 'the cookie does not travel to another program');
  assert.equal((await call('/_cockpit', Object.assign({ cookie: cookie.slice(0, -2) + 'zz' }, G))).status, 401);
});

test('nobody else is asked: signed-in people, installs without the header, monitoring', async () => {
  assert.equal((await call('/', Object.assign({}, HTML, { 'x-remote-user': 'a@example.com', 'x-dixi-guests': 'check' }))).status, 200);
  assert.equal((await call('/', Object.assign({}, HTML, { 'x-remote-user': 'guest' }))).status, 200);
  assert.equal((await call('/healthz', G)).status, 200);
  assert.equal((await call('/_dixi/version', G)).status, 200);
});
