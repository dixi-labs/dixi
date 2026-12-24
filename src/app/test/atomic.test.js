// A full disk must never cost a ledger: a failed write leaves the previous file as it was.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('node:child_process');
const { writeFile, removeDir } = require('../lib/atomic.js');
const { storageIssue, refuseWhenFull, monitorIssues } = require('../system/health.js');

test('a write that fails half-way keeps the old file and leaves no rubbish', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dixi-atomic-'));
  const f = path.join(dir, 'grants.json');
  writeFile(f, '{"a":1}');
  const real = fs.writeFileSync;
  fs.writeFileSync = (p, t, o) => { real(p, String(t).slice(0, 3), o); throw Object.assign(new Error('no space left on device'), { code: 'ENOSPC' }); };
  try { assert.throws(() => writeFile(f, '{"a":2,"b":3}'), /no space/); } finally { fs.writeFileSync = real; }
  assert.strictEqual(fs.readFileSync(f, 'utf8'), '{"a":1}');
  assert.deepStrictEqual(fs.readdirSync(dir), ['grants.json']);
  writeFile(f, '{"a":2}');
  assert.strictEqual(fs.readFileSync(f, 'utf8'), '{"a":2}');
  fs.rmSync(dir, { recursive: true });
});

test('Health warns at 85 % of the storage and turns red at 95 %', () => {
  const gb = 2 ** 30, st = (used, total) => ({ bsize: 4096, blocks: total * gb / 4096, bavail: (total - used) * gb / 4096 });
  assert.strictEqual(storageIssue(st(4, 5)), null);
  assert.strictEqual(storageIssue(st(4.4, 5)).sev, 'warn');
  assert.strictEqual(storageIssue(st(4.9, 5)).sev, 'error');
  assert.match(storageIssue(st(4.4, 5), 'Contact sales@example.com.').detail, /^4\.4 of 5\.0 GB used\..*Contact sales@example\.com\.$/);
  // a big shared disk with plenty of room left is not a problem at 86 %
  assert.strictEqual(storageIssue(st(860, 1000)), null);
});

test('with under 50 MB left, adding data is refused and making room is not', () => {
  const st = (mb) => ({ bsize: 4096, blocks: 1e6, bavail: mb * 256 });
  for (const p of ['/_upload_period', '/_rebuild', '/_preview', '/_datasets/commit']) {
    assert.match(refuseWhenFull('POST', p, st(49)), /Storage is full/);
    assert.strictEqual(refuseWhenFull('POST', p, st(51)), '');
  }
  for (const p of ['/_trash', '/_period_delete', '/_datasets/delete', '/_grants', '/_external']) assert.strictEqual(refuseWhenFull('POST', p, st(1)), '');
  assert.strictEqual(refuseWhenFull('POST', '/_rebuild', null), '');
});

test('problems found by another program on the server are shown, and its silence is one too', () => {
  const now = 1e12, i = { key: 'acme:down', sev: 'error', title: 'acme is down', detail: 'since 10:00' };
  assert.deepStrictEqual(monitorIssues(null, now), []);
  assert.deepStrictEqual(monitorIssues({ at: now - 60000, issues: [] }, now), []);
  const [x] = monitorIssues({ at: now - 60000, issues: [i, { title: 'no key' }, null] }, now);
  assert.deepStrictEqual([x.key, x.sev, x.title], ['monitor:acme:down', 'error', 'acme is down']);
  assert.strictEqual(monitorIssues({ at: now - 60000, issues: [i, { title: 'no key' }, null] }, now).length, 1);
  for (const m of [{ at: now - 31 * 60000, issues: [] }, { issues: [] }]) assert.strictEqual(monitorIssues(m, now)[0].key, 'monitor:late');
});

test('removeDir: a folder another process is writing into is gone afterwards', async () => {
  const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dixi-atomic-')), 'views');
  fs.mkdirSync(dir);
  const child = spawn(process.execPath, ['-e', `const fs = require('fs'), end = Date.now() + 400; let n = 0;
    while (Date.now() < end) { try { fs.writeFileSync(${JSON.stringify(dir)} + '/' + n++, 'x'); } catch (e) { break; } }`]);
  const closed = new Promise((ok) => child.on('close', ok));
  while (!fs.readdirSync(dir).length) await new Promise((ok) => setTimeout(ok, 5));
  removeDir(dir);
  assert.equal(fs.existsSync(dir), false);
  await closed;
  removeDir(dir);                                         // already gone: not an error
});
