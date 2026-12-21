// Access tests: start a real Dixi on an empty data folder and check who may call what.
//
//   cd app && node --test "test/*.test.js"      (or: npm test)
//
// Runs the same command line as the Docker image (auth layer loaded first), on a random port, with a
// throw-away WORK_DIR. Four people: admin, a signed-in user, the anonymous guest of the public page, and a caller
// that does NOT know the proxy secret (must never be trusted, whatever user it claims).
// deploy-vps.sh and build-release.sh run this inside the built image and stop when a test fails.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');

const APP = path.join(__dirname, '..');
const SECRET = 'test-proxy-secret-' + process.pid;
const ADMIN = 'admin@example.com';
const USER = 'viewer@example.com';
const GUEST = 'guest';
let PORT = 0, child = null, work = '', logs = '';

function freePort() {
  return new Promise((ok, fail) => {
    const s = net.createServer(); s.unref(); s.on('error', fail);
    s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); });
  });
}

async function call(pathname, { as = ADMIN, secret = SECRET, method = 'GET', body } = {}) {
  const headers = {};
  if (as) headers['x-remote-user'] = as;
  if (secret) headers['x-dixi-proxy-secret'] = secret;
  if (body !== undefined) headers['content-type'] = 'application/json';
  const r = await fetch(`http://127.0.0.1:${PORT}${pathname}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), redirect: 'manual' });
  const text = await r.text();
  let json = null; try { json = JSON.parse(text); } catch (e) { /* not JSON */ }
  return { status: r.status, text, json };
}

test.before(async () => {
  work = fs.mkdtempSync(path.join(os.tmpdir(), 'dixi-test-'));
  PORT = await freePort();
  const env = Object.assign({}, process.env, {
    PORT: String(PORT), DIXI_BIND: '127.0.0.1', WORK_DIR: work, DATA_DIR: path.join(work, '_data'),
    DIXI_PROXY_SECRET: SECRET, ADMIN_EMAILS: ADMIN, DIXI_GUEST_USER: GUEST,
    DIXI_SECRET_KEY: 'k'.repeat(44), NODE_ENV: 'test',
  });
  child = spawn(process.execPath, ['-r', './dixi-auth.js', 'server.js'], { cwd: APP, env, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.on('data', (b) => { logs += b; });
  child.stderr.on('data', (b) => { logs += b; });
  for (let i = 0; i < 100; i++) {
    try { const r = await fetch(`http://127.0.0.1:${PORT}/healthz`); if (r.ok) return; } catch (e) { /* not up yet */ }
    if (child.exitCode !== null) break;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('Dixi did not start:\n' + logs.slice(-3000));
});

test.after(() => {
  if (child) child.kill();
  try { fs.rmSync(work, { recursive: true, force: true }); } catch (e) { /* ignore */ }
});

test('health check answers', async () => {
  const r = await call('/healthz', { as: '' });
  assert.equal(r.status, 200);
});

test('the cockpit knows each role', async () => {
  const a = await call('/_cockpit');
  assert.equal(a.status, 200);
  assert.equal(a.json.me.isAdmin, true);
  const u = await call('/_cockpit', { as: USER });
  assert.equal(u.status, 200);
  assert.equal(u.json.me.isAdmin, false);
  const g = await call('/_cockpit', { as: GUEST });
  assert.equal(g.status, 200);
  assert.equal(g.json.me.isAdmin, false);
  assert.equal(g.json.me.isGuest, true);
});

test('a caller without the proxy secret is never admin', async () => {
  const r = await call('/_cockpit', { secret: '' });
  assert.notEqual(r.json && r.json.me && r.json.me.isAdmin, true, 'impersonation: claimed admin without the proxy secret');
  const w = await call('/_cockpit', { secret: 'wrong' });
  assert.notEqual(w.json && w.json.me && w.json.me.isAdmin, true, 'impersonation: claimed admin with a wrong proxy secret');
  const p = await call('/_people', { secret: '' });
  assert.notEqual(p.status, 200);
});

// Pages and APIs only an admin may open. Each must answer 200 for the admin and 401/403 for everyone else.
const ADMIN_ONLY = ['/_people', '/_health/board', '/_usage?days=30', '/_telegram', '/_connections', '/_fs', '/_acl_export', '/_backup/list', '/health', '/telegram'];
for (const p of ADMIN_ONLY) {
  test(`admin only: ${p}`, async () => {
    assert.equal((await call(p)).status, 200, 'admin should get 200');
    for (const who of [USER, GUEST]) {
      const r = await call(p, { as: who });
      assert.ok(r.status === 401 || r.status === 403, `${who} got ${r.status}`);
    }
  });
}

test('the guest cannot reach editor tools', async () => {
  for (const p of ['/_datasets']) {
    const r = await call(p, { as: GUEST });
    assert.ok(r.status === 401 || r.status === 403, `${p}: guest got ${r.status}`);
  }
  // Live demo (16.12.2026): the guest opens the Builder and builds in the browser; nothing is stored for them.
  assert.equal((await call('/builder/', { as: GUEST })).status, 200);
  assert.deepEqual((await call('/_dash/list', { as: GUEST })).json.dashboards, []);
  const sv = await call('/_dash/save', { as: GUEST, method: 'POST', body: { name: 'x', note: 'x', spec: { blocks: [] } } });
  assert.equal(sv.status, 403, `guest POST /_dash/save got ${sv.status}`);
  const b = await call('/builder/', { as: USER });
  assert.equal(b.status, 200, 'a signed-in user may open the builder');
  assert.doesNotMatch(b.text, /<!--(LOGO|NAME|ICON)-->|\/\*BAR\*\//, 'the Builder shows the logo and name of the app');
});

test('writes are refused to people without the right', async () => {
  for (const who of [USER, GUEST]) {
    const r = await call('/_schedule', { as: who, method: 'POST', body: { id: 'nope', enabled: true } });
    assert.ok(r.status >= 400 && r.status < 500, `${who} POST /_schedule got ${r.status}`);
    const g = await call('/_groups', { as: who, method: 'POST', body: { id: 'x', ten: 'x', members: [] } });
    assert.ok(g.status === 401 || g.status === 403, `${who} POST /_groups got ${g.status}`);
    const ad = await call('/_admins', { as: who, method: 'POST', body: { add: who } });
    assert.ok(ad.status === 401 || ad.status === 403, `${who} POST /_admins got ${ad.status}`);
    const bk = await call('/_backup/run', { as: who, method: 'POST' });
    assert.equal(bk.status, 403, `${who} POST /_backup/run got ${bk.status}`);
  }
});

test('an unknown share link does not open anything', async () => {
  const r = await call('/s/' + 'x'.repeat(32), { as: '' });
  assert.ok(r.status === 404 || r.status === 410, `got ${r.status}`);
});

test('an admin can take a backup and download it', async () => {
  const r = await call('/_backup/run', { method: 'POST' });
  assert.equal(r.status, 200, r.text);
  assert.match(r.json.file, /^dixi-data-\d{4}-\d{2}-\d{2}-\d{4}\.tar\.gz$/);
  const l = await call('/_backup/list');
  assert.equal(l.json.backups[0].file, r.json.file);
  const d = await fetch(`http://127.0.0.1:${PORT}/_backup/download?f=${r.json.file}`, { headers: { 'x-remote-user': ADMIN, 'x-dixi-proxy-secret': SECRET } });
  assert.equal(d.status, 200);
  const buf = Buffer.from(await d.arrayBuffer());
  assert.equal(buf[0], 0x1f); assert.equal(buf[1], 0x8b);             // gzip
  const tar = require('node:zlib').gunzipSync(buf);
  assert.equal(tar.slice(257, 262).toString(), 'ustar');               // tar header
  const bad = await call('/_backup/download?f=../../etc/passwd');
  assert.equal(bad.status, 400);
});

test('the Claude plugin carries this installation\'s address', async () => {
  assert.equal((await call('/_claude/plugin.zip', { as: GUEST })).status, 403);
  const r = await fetch(`http://127.0.0.1:${PORT}/_claude/plugin.zip`, { headers: { 'x-remote-user': USER, 'x-dixi-proxy-secret': SECRET, 'x-forwarded-proto': 'https', 'x-forwarded-host': 'dixi.example.com' } });
  assert.equal(r.status, 200);
  const buf = Buffer.from(await r.arrayBuffer());
  assert.equal(buf.readUInt32LE(0), 0x04034b50);                          // zip
  // Read the zip's central directory and inflate .mcp.json.
  const end = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  let p = buf.readUInt32LE(end + 16); const n = buf.readUInt16LE(end + 10); const files = {};
  for (let i = 0; i < n; i++) {
    const len = buf.readUInt16LE(p + 28), extra = buf.readUInt16LE(p + 30), cmt = buf.readUInt16LE(p + 32);
    const name = buf.slice(p + 46, p + 46 + len).toString(); const lho = buf.readUInt32LE(p + 42); const csz = buf.readUInt32LE(p + 20);
    const ln = buf.readUInt16LE(lho + 26), le = buf.readUInt16LE(lho + 28);
    files[name] = require('node:zlib').inflateRawSync(buf.slice(lho + 30 + ln + le, lho + 30 + ln + le + csz)).toString();
    p += 46 + len + extra + cmt;
  }
  assert.equal(JSON.parse(files['.mcp.json']).mcpServers.dixi.url, 'https://dixi.example.com/mcp');
  assert.ok(files['skills/dixi/SKILL.md'] && files['skills/dixi-build-dashboard/SKILL.md'], 'skills missing: ' + Object.keys(files).join(', '));
});

test('the version endpoint answers', async () => {
  const r = await call('/_dixi/version', { as: '' });
  assert.equal(r.status, 200);
  assert.match(r.json.version, /^\d+\.\d+\.\d+/);
});
