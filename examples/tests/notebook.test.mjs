// Starts a real Dixi on an empty folder, loads the samples, gives one person the rows of North, and runs the notebook against it.
//   cd src/app && npm ci && npm run build && node --test ../../examples/tests/notebook.test.mjs      (needs pandas and matplotlib)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url)), BUILD = path.join(HERE, '..', '..', 'src', 'build');
const SECRET = 'examples-test-secret', ADMIN = 'admin@example.com', NORTH = 'north@example.com';
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const freePort = () => new Promise((ok) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => ok(port)); }); });

test('the notebook runs against a new installation', { timeout: 180000 }, async (t) => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'dixi-examples-')), url = `http://127.0.0.1:${await freePort()}`;
  let logs = '';
  const dixi = spawn(process.execPath, ['-r', './dixi-auth.js', 'server.js'], { cwd: BUILD, env: { ...process.env, PORT: new URL(url).port, DIXI_BIND: '127.0.0.1',
    WORK_DIR: work, DATA_DIR: path.join(work, '_data'), DIXI_PROXY_SECRET: SECRET, ADMIN_EMAILS: ADMIN, DIXI_SECRET_KEY: 'k'.repeat(44), NODE_ENV: 'test' } });
  for (const s of [dixi.stdout, dixi.stderr]) s.on('data', (b) => { logs += b; });
  t.after(() => { dixi.kill(); try { fs.rmSync(work, { recursive: true, force: true }); } catch { /* Windows: a file is still open */ } });

  const call = async (address, body, as = ADMIN) => {
    const r = await fetch(url + address, { method: body ? 'POST' : 'GET', body: body && JSON.stringify(body),
      headers: { 'x-dixi-proxy-secret': SECRET, 'x-remote-user': as, 'content-type': 'application/json' } });
    assert.equal(r.status, 200, `${address}: ${await r.clone().text()}`);
    return r.json();
  };
  const until = async (what, look) => {
    for (let i = 0; i < 240; i++) { const v = await look(); if (v) return v; assert.equal(dixi.exitCode, null, logs.slice(-3000)); await pause(250); }
    throw new Error(`Timed out: ${what}\n${logs.slice(-3000)}`);
  };
  await until('start', () => fetch(url + '/healthz').then((r) => r.ok, () => false));
  await call('/_samples/install', {});
  const report = await until('the sample report', async () => (await call('/_cockpit')).reports.find((r) => r.id === 'sample-sales' && r.ready));
  await call('/_grants', { id: 'sample-sales', ds: [...report.quyen, { kieu: 'nguoi', id: NORTH, vai: 'xem', den: '' }], v: report.quyenV });
  await call('/_rls', { id: 'sample-sales', rules: [{ kieu: 'nguoi', id: NORTH, values: ['North'] }] });
  const token = async (as, scope) => (await call('/_mcp_tokens', { name: 'notebook', scope }, as)).token;

  let said = '';
  const python = spawn(process.env.PYTHON || (process.platform === 'win32' ? 'python' : 'python3'), [path.join(HERE, 'run_cells.py')],
    { env: { ...process.env, DIXI_URL: url, DIXI_TOKEN: await token(ADMIN, 'edit'), DIXI_TOKEN_NORTH: await token(NORTH, 'read') } });
  for (const s of [python.stdout, python.stderr]) s.on('data', (b) => { said += b; });
  assert.equal(await new Promise((r) => python.on('close', r)), 0, said);
  // The draft must also build: a preview that a person can look at.
  await until('the preview of the draft', async () => {
    const r = (await call('/_cockpit')).reports.find((x) => x.id === 'revenue-outlook-preview');
    assert.ok(!(r && r.error), r && r.error); return r && r.phase === 'san-sang';
  });
});
