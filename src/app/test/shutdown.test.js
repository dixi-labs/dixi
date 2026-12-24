// Stopping: Docker sends SIGTERM and waits 10 seconds. Dixi must end by itself well before that.
//
//   cd app && node --test test/shutdown.test.js
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { freePort } = require('./lib/port.js');

const APP = path.join(__dirname, '..');
const SHUTDOWN = JSON.stringify(path.join(APP, 'system', 'shutdown.js'));
// Windows has no SIGTERM: kill() ends the process at once and no handler runs.
const skip = process.platform === 'win32' ? 'needs POSIX signals' : false;

function start(args, env, t) {
  const p = spawn(process.execPath, args, { cwd: APP, env: Object.assign({}, process.env, env), stdio: ['ignore', 'pipe', 'pipe'] });
  p.log = '';
  p.stdout.on('data', (b) => { p.log += b; }); p.stderr.on('data', (b) => { p.log += b; });
  t.after(() => p.kill('SIGKILL'));
  return p;
}
async function until(fn, what) {
  for (let i = 0; i < 600; i++) { if (await fn()) return; await new Promise((r) => setTimeout(r, 50)); }
  assert.fail('waited too long for ' + what);
}
/** Sends SIGTERM; resolves to { code, signal, ms } when the process ends. */
const stop = (p) => new Promise((r) => { const t0 = Date.now(); p.on('exit', (code, signal) => r({ code, signal, ms: Date.now() - t0 })); p.kill('SIGTERM'); });

test('Dixi ends by itself on SIGTERM, also with a browser connection kept open', { skip }, async (t) => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'dixi-stop-'));
  t.after(() => fs.rmSync(work, { recursive: true, force: true }));
  const PORT = await freePort();
  const p = start(['-r', './dixi-auth.js', 'server.js'], {
    PORT: String(PORT), DIXI_BIND: '127.0.0.1', WORK_DIR: work, DATA_DIR: path.join(work, '_data'),
    DIXI_PROXY_SECRET: 's', ADMIN_EMAILS: 'admin@example.com', DIXI_SECRET_KEY: 'k'.repeat(44), NODE_ENV: 'test',
  }, t);
  const agent = new http.Agent({ keepAlive: true });
  t.after(() => agent.destroy());
  const ok = () => new Promise((r) => { http.get({ port: PORT, host: '127.0.0.1', path: '/healthz', agent }, (s) => { s.resume(); s.on('end', () => r(s.statusCode === 200)); }).on('error', () => r(false)); });
  await until(ok, 'the start: ' + p.log);
  const end = await stop(p);
  assert.equal(end.code, 0, p.log);
  assert.ok(end.ms < 3000, `took ${end.ms} ms`);
  assert.match(p.log, /\[stop\] SIGTERM/);
});

// A small server with one slow answer and, when asked, a «refresh» that ends after BUSY ms.
const SMALL = `const s=require('http').createServer((q,r)=>{r.write('a');setTimeout(()=>r.end('b'),+process.env.ANSWER);console.log('got it')});
const t0=Date.now();require(${SHUTDOWN}).onStop(s,()=>Date.now()-t0<+process.env.BUSY);s.listen(+process.env.PORT,'127.0.0.1',()=>console.log('ready'));`;
async function small(t, ANSWER, BUSY) {
  const PORT = await freePort();
  const p = start(['-e', SMALL], { PORT: String(PORT), ANSWER: String(ANSWER), BUSY: String(BUSY) }, t);
  await until(() => /ready/.test(p.log), 'the small server');
  return { p, PORT };
}

test('an answer being sent is finished first', { skip }, async (t) => {
  const { p, PORT } = await small(t, 800, 0);
  const answer = fetch(`http://127.0.0.1:${PORT}/`).then((r) => r.text());
  await until(() => /got it/.test(p.log), 'the request');
  const end = await stop(p);
  assert.equal(await answer, 'ab');
  assert.equal(end.code, 0);
});

test('an answer that never ends does not hold the stop', { skip }, async (t) => {
  const { p, PORT } = await small(t, 60000, 0);
  fetch(`http://127.0.0.1:${PORT}/`).then((r) => r.text()).catch(() => {});
  await until(() => /got it/.test(p.log), 'the request');
  const end = await stop(p);
  assert.equal(end.code, 0);
  assert.ok(end.ms >= 2500 && end.ms < 6000, `took ${end.ms} ms`);
});

test('a running refresh is waited for, but never as long as Docker waits', { skip }, async (t) => {
  const a = await small(t, 0, 2500), b = await small(t, 0, 60000);
  const [short, long] = await Promise.all([stop(a.p), stop(b.p)]);
  assert.equal(short.code, 0); assert.ok(short.ms > 500 && short.ms < 5000, `took ${short.ms} ms`);
  assert.equal(long.code, 0); assert.ok(long.ms >= 7500 && long.ms < 9800, `took ${long.ms} ms`);
});
