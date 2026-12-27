// lib/ledger.js and what stands on it: a save that fails is said, and a damaged ledger is never written over.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { freePort } = require('./lib/port.js');
const L = require('../lib/ledger.js');

const APP = path.join(__dirname, '..');
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'dixi-ledger-'));
test.after(() => { try { fs.rmSync(work, { recursive: true, force: true }); } catch { /* Windows may still hold a file */ } });
let n = 0;
const fresh = (name = 'grants.json') => path.join(fs.mkdtempSync(path.join(work, `u${n++}-`)), name);
const names = (f) => fs.readdirSync(path.dirname(f)).map((x) => x.replace(/\d{13}/, 'TIME')).sort();
const issue = (f, kind) => L.issues().filter((i) => i.key.startsWith(`ledger:${kind}:${path.basename(f)}`));
/** Nothing can be written under this path while fn runs. */
function noWrites(re, code, fn) {
  const real = fs.writeFileSync;
  fs.writeFileSync = (p, ...a) => { if (re.test(String(p))) throw Object.assign(new Error(code), { code }); return real(p, ...a); };
  try { return fn(); } finally { fs.writeFileSync = real; }
}

test('a save leaves a second copy, a log does not', () => {
  const f = fresh(); L.save(f, '{"a":1}');
  assert.deepEqual(names(f), ['grants.json', 'grants.json.bak']); assert.deepEqual(L.load(f), { a: 1 });
  const g = fresh('usage.json'); L.save(g, '{}', { log: true }); assert.deepEqual(names(g), ['usage.json']);
  assert.equal(L.load(fresh()), undefined); assert.equal(L.read(fresh()).from, 'none');
});

test('a damaged ledger is put aside and the copy takes its place', () => {
  for (const bad of ['{"a":', '', '\0\0\0\0']) {
    const f = fresh('dam.json'); L.save(f, '{"a":2}'); fs.writeFileSync(f, bad);
    assert.deepEqual(L.read(f), { value: { a: 2 }, from: 'copy' });
    assert.deepEqual(names(f), ['dam.json', 'dam.json.bak', 'dam.json.damaged-TIME']);
    assert.equal(fs.readFileSync(f, 'utf8'), '{"a":2}'); assert.equal(L.read(f).from, 'file');
    assert.equal(fs.readFileSync(path.join(path.dirname(f), fs.readdirSync(path.dirname(f)).find((x) => /damaged/.test(x))), 'utf8'), bad);
  }
  assert.equal(issue('dam.json', 'read')[0].sev, 'warn');
});

test('without a copy it is lost, but what is left of it stays', () => {
  const f = fresh('gone.json'); fs.writeFileSync(f, '{"a":'); assert.deepEqual(L.read(f), { value: undefined, from: 'lost' });
  L.save(f, '{"b":1}'); assert.deepEqual(names(f), ['gone.json', 'gone.json.bak', 'gone.json.damaged-TIME']);
  const [i] = issue('gone.json', 'read'); assert.equal(i.sev, 'error'); assert.match(i.detail, /backup.*gone\.json\.damaged-/);
});

test('a missing ledger with a copy comes back; one restored from a backup gets a new copy', () => {
  const f = fresh(); L.save(f, '{"a":3}'); fs.rmSync(f); assert.deepEqual(L.read(f), { value: { a: 3 }, from: 'copy' });
  const g = fresh(); fs.writeFileSync(g, '{"day":"restored"}'); fs.writeFileSync(g + '.bak', '{"day":"other"}');
  assert.equal(L.load(g).day, 'restored'); assert.equal(fs.readFileSync(g + '.bak', 'utf8'), '{"day":"restored"}');
});

test('a ledger that cannot be opened is not written over', () => {
  const f = fresh('shut.json'); L.save(f, '{"a":1}');
  const real = fs.readFileSync; fs.readFileSync = (p, ...a) => { if (p === f) throw Object.assign(new Error('no'), { code: 'EACCES' }); return real(p, ...a); };
  try { assert.deepEqual(L.read(f), { value: { a: 1 }, from: 'copy' }); assert.throws(() => L.save(f, '{}'), /not saved/); } finally { fs.readFileSync = real; }
  assert.equal(fs.readFileSync(f, 'utf8'), '{"a":1}'); assert.deepEqual(names(f), ['shut.json', 'shut.json.bak']);
  L.load(f); L.save(f, '{"a":2}'); assert.deepEqual(L.load(f), { a: 2 });
});

test('a failed save throws words for people, puts the memory back and shows in Health until the next one works', () => {
  const f = fresh('full.json'); L.save(f, '{"a":1}'); let back = 0;
  assert.throws(() => noWrites(/full\.json/, 'ENOSPC', () => L.save(f, '{"a":2}', { undo: () => { back++; } })), (e) => e.user && e.code === 507 && /storage is full/.test(e.message));
  assert.equal(back, 1); assert.deepEqual(L.load(f), { a: 1 }); assert.equal(issue('full.json', 'write').length, 1);
  L.save(f, '{"a":2}'); assert.equal(issue('full.json', 'write').length, 0);
  // Only the copy fails: the change is saved, and no older copy stays behind.
  noWrites(/full\.json\.bak/, 'ENOSPC', () => L.save(f, '{"a":3}')); assert.deepEqual(L.load(f), { a: 3 }); assert.deepEqual(names(f), ['full.json']);
});

// ── the whole app ────────────────────────────────────────────────────────────────────────────────
const g = (id, vai, den = '') => ({ kieu: 'nguoi', id, vai, den });
const OWNER = 'owner@example.com', ADMIN = 'admin@example.com';
async function start(files) {
  const W = fs.mkdtempSync(path.join(work, 'app-')), D = path.join(W, '_data'), port = await freePort(); fs.mkdirSync(D);
  for (const [f, v] of Object.entries(files)) fs.writeFileSync(path.join(D, f), typeof v === 'string' ? v : JSON.stringify(v));
  let child = null, log = '';
  const url = `http://127.0.0.1:${port}`, head = (as) => ({ 'x-remote-user': as, 'x-dixi-proxy-secret': 's', 'content-type': 'application/json' });
  const app = { W, D, log: () => log,
    get: async (p, as = ADMIN) => (await fetch(url + p, { headers: head(as) })).json(),
    post: async (p, b, as = ADMIN) => { const r = await fetch(url + p, { method: 'POST', headers: head(as), body: JSON.stringify(b), signal: AbortSignal.timeout(8000) }); return { status: r.status, json: await r.json() }; },
    up: async () => {
      child = spawn(process.execPath, ['-r', './dixi-auth.js', 'server.js'], { cwd: APP, stdio: ['ignore', 'pipe', 'pipe'],
        env: Object.assign({}, process.env, { PORT: String(port), DIXI_BIND: '127.0.0.1', WORK_DIR: W, DATA_DIR: D, DIXI_PROXY_SECRET: 's', ADMIN_EMAILS: ADMIN, DIXI_SECRET_KEY: 'k'.repeat(44), NODE_ENV: 'test' }) });
      child.stdout.on('data', (b) => { log += b; }); child.stderr.on('data', (b) => { log += b; });
      for (let i = 0; i < 300; i++) { try { if ((await fetch(url + '/healthz')).ok) return; } catch { /* not yet */ } await new Promise((r) => setTimeout(r, 100)); }
      throw new Error('Dixi did not start: ' + log.slice(-2000));
    },
    down: () => new Promise((r) => { child.on('exit', r); child.kill(); }) };
  await app.up(); return app;
}
const who = (c, id) => c.reports.find((r) => r.id === id).quyen.map((x) => `${x.id}=${x.vai}`).join(' ');
const REPORTS = [{ id: 'r1', title: 'R1' }, { id: 'r2', title: 'R2' }];
/** A folder in the place of a file: the rename onto it fails on every system, also for root in a container. */
const block = (f) => { const was = fs.readFileSync(f); fs.rmSync(f); fs.mkdirSync(path.join(f, 'x'), { recursive: true }); return () => { fs.rmSync(f, { recursive: true }); fs.writeFileSync(f, was); }; };

test('access that cannot be saved: the page says so, nobody gets in meanwhile, and it works again afterwards', async () => {
  const a = await start({ 'external.json': REPORTS, 'grants.json': { r1: [g(OWNER, 'chu')], r2: [g(OWNER, 'chu')] }, 'groups.json': { team: { ten: 'Team', loai: 'tay', emails: [OWNER] } } });
  try {
    const free = block(path.join(a.D, 'grants.json')), r = (await a.get('/_cockpit')).reports.find((x) => x.id === 'r1');
    const ask = { id: 'r1', ds: r.quyen.concat([g('new@example.com', 'xem')]), v: r.quyenV };
    const no = await a.post('/_grants', ask); assert.ok(no.status >= 500, JSON.stringify(no)); assert.match(no.json.error, /was not saved/);
    assert.equal(who(await a.get('/_cockpit'), 'r1'), `${OWNER}=chu`, 'the memory holds what was saved, not what was refused');
    free(); await a.down(); await a.up();
    assert.equal(who(await a.get('/_cockpit'), 'r1'), `${OWNER}=chu`);
    const g2 = block(path.join(a.D, 'schedule.json').replace('schedule', 'groups'));
    const gr = await a.post('/_groups', { id: 'team', ten: 'Team', loai: 'tay', emails: 'x@example.com' }); assert.ok(gr.status >= 500); assert.match(gr.json.error, /was not saved/); g2();
    const v = (await a.get('/_cockpit')).reports.find((x) => x.id === 'r1');
    assert.equal((await a.post('/_grants', { id: 'r1', ds: v.quyen.concat([g('new@example.com', 'xem')]), v: v.quyenV })).status, 200);
    assert.ok(who(await a.get('/_cockpit'), 'r1').includes('new@example.com=xem'));
  } finally { await a.down(); }
});

test('a damaged grants.json comes back from its copy; without one every report is closed, also after the next restart', async () => {
  const a = await start({ 'external.json': REPORTS, 'grants.json': { r1: [g(OWNER, 'chu'), g('late@example.com', 'xem', '2020-01-01')], r2: [g(OWNER, 'chu')] },
    'acl.json': { r1: { public: true, viewers: [OWNER, 'late@example.com'] }, r2: { public: false, viewers: [OWNER] } } });
  const F = path.join(a.D, 'grants.json'), cut = () => fs.writeFileSync(F, fs.readFileSync(F, 'utf8').slice(0, -20));
  try {
    const before = who(await a.get('/_cockpit'), 'r1'); await a.down(); cut(); await a.up();
    assert.equal(who(await a.get('/_cockpit'), 'r1'), before);
    assert.ok((await a.get('/_health/board')).issues.some((i) => i.title === 'The file grants.json was damaged' && i.sev === 'warn'));
    await a.down(); cut(); fs.rmSync(F + '.bak'); await a.up();
    for (let i = 0; i < 2; i++) {
      assert.deepEqual([who(await a.get('/_cockpit'), 'r1'), (await a.get('/_cockpit', 'late@example.com')).reports.length], ['', 0], 'the old acl.json knows no end dates: it opens nothing');
      if (!i) assert.ok((await a.get('/_health/board')).issues.some((x) => x.title === 'The file grants.json was damaged' && x.sev === 'error'));
      await a.down(); await a.up();
    }
    assert.equal(fs.readdirSync(a.D).filter((x) => /^grants\.json\.damaged-/.test(x)).length, 2, 'both damaged files are kept');
  } finally { await a.down(); }
});

test('a backup holds the ledgers and what was put aside, not the second copies', async () => {
  const W = fs.mkdtempSync(path.join(work, 'backup-')), D = path.join(W, '_data'); fs.mkdirSync(path.join(W, 'r1'), { recursive: true }); fs.mkdirSync(D);
  L.save(path.join(D, 'grants.json'), '{"a":1}'); fs.writeFileSync(path.join(D, 'grants.json.damaged-1798360533139'), '{'); fs.writeFileSync(path.join(W, 'r1', 'mine.json.bak'), 'of a report');
  const B = require('../system/backup.js'); B.init({ WORK: W, DATA: D, timers: false, vnDate: () => '2026-12-27' });
  const done = await B.run('test'); assert.ok(done.ok, done.error);
  const tar = require('node:zlib').gunzipSync(fs.readFileSync(path.join(W, '_backups', done.file))), names = [];
  for (let i = 0; i + 512 <= tar.length && tar[i];) { names.push(tar.toString('utf8', i, i + 100).replace(/\0.*$/s, '')); i += 512 + Math.ceil(parseInt(tar.toString('utf8', i + 124, i + 135), 8) / 512) * 512; }
  assert.deepEqual(names.filter((x) => !x.endsWith('/')).sort(), ['_data/grants.json', '_data/grants.json.damaged-1798360533139', 'r1/mine.json.bak']);
});
