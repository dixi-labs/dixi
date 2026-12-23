// Connections page: what a row and the details say about a connection that was signed in again, one that expired, and
// what Health makes of them (20.12.2026: a test that failed BEFORE the new sign-in still showed «Error»; Health called an
// expired sign-in «failed»). The ledger is written by hand: a real sign-in needs a provider.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { freePort } = require('./lib/port.js');

const APP = path.join(__dirname, '..'), SECRET = 'test-proxy-secret-' + process.pid, ADMIN = 'admin@example.com';
let PORT = 0, child = null, work = '', logs = '';
const call = async (p) => {
  const r = await fetch(`http://127.0.0.1:${PORT}${p}`, { headers: { 'x-dixi-proxy-secret': SECRET, 'x-remote-user': ADMIN } }), text = await r.text();
  let json = null; try { json = JSON.parse(text); } catch (e) { /* a page */ }
  return { status: r.status, text, json };
};
const T = Date.now() - 3600000;
const plain = (o) => ({ plain: Buffer.from(JSON.stringify(o)).toString('base64') });
const signedIn = (at) => plain({ oauth: { refreshToken: 'x', account: 'ana@example.com', at } });
const bq = (id, more) => Object.assign({ id, name: id, type: 'bigquery', config: { authMode: 'oauth', projectId: 'harbor-lane' }, by: ADMIN, at: T, secret: signedIn(T) }, more);
const ITEMS = [
  bq('again', { lastTest: { ok: false, at: T - 60000, error: 'The sign-in has expired or was revoked.' }, oauthState: { status: 'ok', checkedAt: T } }),
  bq('broken', { lastTest: { ok: false, at: T + 60000, error: 'Access Denied: Table harbor-lane:sales.orders' }, oauthState: { status: 'ok', checkedAt: T } }),
  bq('worked', { lastTest: { ok: true, at: T - 60000, ms: 5 }, oauthState: { status: 'ok', checkedAt: T } }),
  bq('expired', { lastTest: { ok: false, at: T + 60000, error: 'x' }, oauthState: { status: 'expired', error: 'Google sign-in: Token has been expired or revoked.', checkedAt: T } }),
  bq('never', { secret: plain({}) }),
  bq('refreshes', { lastTest: { ok: false, at: T + 60000, error: 'the address redirects' }, lastUse: { ok: true, at: T + 1000, report: 'sales' }, oauthState: { status: 'ok', checkedAt: T } }),
];

test.before(async () => {
  work = fs.mkdtempSync(path.join(os.tmpdir(), 'dixi-conn-'));
  fs.mkdirSync(path.join(work, '_data'), { recursive: true });
  fs.writeFileSync(path.join(work, '_data', 'connections.json'), JSON.stringify({ items: ITEMS }));
  PORT = await freePort();
  const env = Object.assign({}, process.env, { PORT: String(PORT), DIXI_BIND: '127.0.0.1', WORK_DIR: work, DATA_DIR: path.join(work, '_data'),
    DIXI_PROXY_SECRET: SECRET, ADMIN_EMAILS: ADMIN, DIXI_SECRET_KEY: '', NODE_ENV: 'test' });
  child = spawn(process.execPath, ['-r', './dixi-auth.js', 'server.js'], { cwd: APP, env, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.on('data', (b) => { logs += b; }); child.stderr.on('data', (b) => { logs += b; });
  for (let i = 0; i < 600; i++) {
    try { const r = await fetch(`http://127.0.0.1:${PORT}/healthz`); if (r.ok) return; } catch (e) { /* not up yet */ }
    if (child.exitCode !== null) break;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('Dixi did not start:\n' + logs.slice(-3000));
});
test.after(() => { if (child) child.kill(); try { fs.rmSync(work, { recursive: true, force: true }); } catch (e) { /* ignore */ } });

test('a failure from before the last sign-in is not held against the new one', async () => {
  const d = (await call('/_connections')).json, it = (id) => d.items.find((x) => x.id === id);
  assert.equal(it('again').lastTest, null);
  assert.equal(it('broken').lastTest.ok, false, 'a failure after the sign-in stays');
  assert.equal(it('worked').lastTest.ok, true, 'an earlier success stays');
  assert.equal(it('expired').oauth.status, 'expired');
  assert.equal(it('never').oauth.status, 'none');
  assert.deepEqual(it('again').reports, []);
});

test('Health asks for a new sign-in when that is what is wrong', async () => {
  const d = (await call('/_health/board')).json, st = Object.fromEntries(d.connections.map((k) => [k.id, k.status]));
  assert.deepEqual(st, { again: 'unknown', broken: 'error', worked: 'ok', expired: 'signin', never: 'signin', refreshes: 'ok' });
  const keys = d.issues.filter((i) => i.kind === 'connection').map((i) => i.key).sort();
  assert.deepEqual(keys, ['conn:broken:error', 'conn:expired:signin'], 'a connection nobody signed in to and no report uses is not a problem');
});

test('sharing a connection keeps its settings and what the last test said', async () => {
  const of = async () => (await call('/_connections')).json.items.find((x) => x.id === 'broken');
  const before = await of();
  const r = await fetch(`http://127.0.0.1:${PORT}/_connections`, { method: 'POST',
    headers: { 'content-type': 'application/json', 'x-dixi-proxy-secret': SECRET, 'x-remote-user': ADMIN },
    body: JSON.stringify({ id: 'broken', name: before.name, type: before.type, config: before.config, secret: {}, clearSecret: [], isNew: false, dung: [{ kieu: 'nguoi', id: 'mai@example.com' }] }) });
  assert.equal(r.status, 200, await r.text());
  const after = await of();
  assert.deepEqual(after.dung.map((g) => g.id), ['mai@example.com']);
  assert.deepEqual(after.config, before.config);
  assert.deepEqual(after.lastTest, before.lastTest);
  assert.equal(after.oauth.signedIn, before.oauth.signedIn);
});

test('the scripts of the framed pages parse', async () => {
  for (const p of ['/connections', '/health', '/telegram', '/shares']) {
    const r = await call(p); if (p !== '/shares') assert.equal(r.status, 200, p);
    for (const m of r.text.matchAll(/<script>([\s\S]*?)<\/script>/g)) assert.doesNotThrow(() => new Function(m[1]), `${p}: ${m[1].slice(0, 80)}`);
  }
});
