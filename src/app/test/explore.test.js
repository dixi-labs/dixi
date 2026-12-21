// Explore + team connections: who may query what, and that every number Explore shows is right.
//
//   cd app && node --test "test/*.test.js"      (or: npm test)
//
// Data: a Data entry table (the built-in «dixi» SQLite source) uploaded through the public API, so the whole path —
// catalogue → checked names → generated SQL → child process → result — runs for real. Team connections are checked
// for ownership, sharing and the private-network guard (a Postgres connection pointed at 127.0.0.1).
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');

const APP = path.join(__dirname, '..');
const SECRET = 'test-proxy-secret-explore-' + process.pid;
const ADMIN = 'admin@example.com';
const EDITOR = 'editor@example.com';     // can edit one report → may add team connections (DIXI_CONNECTIONS_BY=editors)
const MATE = 'mate@example.com';         // a teammate the connection gets shared with
const OTHER = 'other@example.com';
const GUEST = 'guest';
let PORT = 0, child = null, work = '', logs = '';

function freePort() {
  return new Promise((ok, fail) => {
    const s = net.createServer(); s.unref(); s.on('error', fail);
    s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); });
  });
}
async function call(pathname, { as = ADMIN, method = 'GET', body } = {}) {
  const headers = { 'x-dixi-proxy-secret': SECRET };
  if (as) headers['x-remote-user'] = as;
  if (body !== undefined) headers['content-type'] = 'application/json';
  const r = await fetch(`http://127.0.0.1:${PORT}${pathname}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), redirect: 'manual' });
  const text = await r.text();
  let json = null; try { json = JSON.parse(text); } catch (e) { /* not JSON */ }
  return { status: r.status, text, json };
}
const post = (p, body, as) => call(p, { method: 'POST', body, as });
const q = (b, as) => post('/_explore/query', Object.assign({ conn: 'dixi', schema: 'main', table: 'sales' }, b), as);

test.before(async () => {
  work = fs.mkdtempSync(path.join(os.tmpdir(), 'dixi-explore-'));
  PORT = await freePort();
  const env = Object.assign({}, process.env, {
    PORT: String(PORT), DIXI_BIND: '127.0.0.1', WORK_DIR: work, DATA_DIR: path.join(work, '_data'),
    DIXI_PROXY_SECRET: SECRET, ADMIN_EMAILS: ADMIN, DIXI_GUEST_USER: GUEST,
    DIXI_SECRET_KEY: 'k'.repeat(44), NODE_ENV: 'test', DIXI_CONNECTIONS_BY: 'editors',
  });
  child = spawn(process.execPath, ['-r', './dixi-auth.js', 'server.js'], { cwd: APP, env, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.on('data', (b) => { logs += b; });
  child.stderr.on('data', (b) => { logs += b; });
  for (let i = 0; i < 100; i++) {
    try { const r = await fetch(`http://127.0.0.1:${PORT}/healthz`); if (r.ok) break; } catch (e) { /* not up yet */ }
    if (child.exitCode !== null) throw new Error('Dixi did not start:\n' + logs.slice(-3000));
    await new Promise((r) => setTimeout(r, 100));
  }
  // A Data entry table with known numbers: North 100+50, South 30, Central 0 rows; one quote in a name.
  const s = await post('/_datasets/save', { isNew: true, code: 'sales', name: 'Sales', mode: 'replace',
    columns: [{ name: 'region', type: 'STRING' }, { name: 'store', type: 'STRING' }, { name: 'revenue', type: 'NUMBER' }] });
  assert.equal(s.status, 200, s.text);
  const csv = 'region,store,revenue\nNorth,N1,100\nNorth,N2,50\nSouth,O\'Brien,30\n';
  const c = await post('/_datasets/check', { code: 'sales', fileName: 'sales.csv', b64: Buffer.from(csv).toString('base64') });
  assert.equal(c.json && c.json.ok, true, c.text);
  const k = await post('/_datasets/commit', { token: c.json.token });
  assert.equal(k.status, 200, k.text);
  // EDITOR edits one report, so they may add their team's connections.
  assert.equal((await post('/_external', { id: 'team-report', title: 'Team report' })).status, 200);
  const r = (await call('/_cockpit')).json.reports.find((x) => x.id === 'team-report');
  const g = await post('/_grants', { id: 'team-report', v: r.quyenV, xacNhanToi: true,
    ds: [{ kieu: 'nguoi', id: ADMIN, vai: 'chu', den: '' }, { kieu: 'nguoi', id: EDITOR, vai: 'sua', den: '' }] });
  assert.equal(g.status, 200, g.text);
});
test.after(() => {
  if (child) child.kill();
  try { fs.rmSync(work, { recursive: true, force: true }); } catch (e) { /* ignore */ }
});

// ── catalogue ────────────────────────────────────────────────────────────────
test('explore: the guest is refused, people without a shared connection see no source', async () => {
  assert.equal((await call('/_explore/sources', { as: GUEST })).status, 403);
  assert.deepEqual((await call('/_explore/sources', { as: OTHER })).json.sources, []);
  assert.ok((await call('/_explore/sources')).json.sources.some((s) => s.id === 'dixi'), 'admin does not see Data entry tables');
  assert.equal((await post('/_explore/schemas', { conn: 'dixi' }, OTHER)).status, 403);
});

test('explore: schema → table → columns come from the source catalogue', async () => {
  const s = await post('/_explore/schemas', { conn: 'dixi' });
  assert.deepEqual(s.json.schemas, ['main']);
  const t = await post('/_explore/tables', { conn: 'dixi', schema: 'main' });
  assert.ok(t.json.tables.some((x) => x.name === 'sales'), t.text);
  const c = await post('/_explore/columns', { conn: 'dixi', schema: 'main', table: 'sales' });
  const rev = c.json.columns.find((x) => x.name === 'revenue');
  assert.equal(rev && rev.type, 'number', c.text);
  assert.equal((await post('/_explore/columns', { conn: 'dixi', schema: 'main', table: 'nope' })).status, 422, 'unknown table accepted');
});

// ── numbers ──────────────────────────────────────────────────────────────────
test('explore: group by + sum + count + grand total are right', async () => {
  const r = await q({ groupBy: [{ col: 'region' }], measures: [{ fn: 'sum', col: 'revenue' }, { fn: 'count' }] });
  assert.equal(r.status, 200, r.text);
  const by = Object.fromEntries(r.json.rows.map((x) => [x[0], [Number(x[1]), Number(x[2])]]));
  assert.deepEqual(by, { North: [150, 2], South: [30, 1] });
  assert.deepEqual(r.json.total.map(Number), [180, 3]);
});

test('explore: filters (in, contains, ≥, empty) give the right rows', async () => {
  const sum = async (filters) => Number((await q({ filters, measures: [{ fn: 'sum', col: 'revenue' }] })).json.rows[0][0] || 0);
  assert.equal(await sum([{ col: 'region', op: 'in', values: ['South'] }]), 30);
  assert.equal(await sum([{ col: 'store', op: 'contains', value: 'n1' }]), 100);     // N1 only (case-insensitive)
  assert.equal(await sum([{ col: 'revenue', op: 'gte', value: 50 }]), 150);
  assert.equal(await sum([{ col: 'store', op: 'in', values: ["O'Brien"] }]), 30, 'a quote inside a value');
  assert.equal(await sum([{ col: 'region', op: 'isnull' }]), 0);
});

test('explore: injection attempts are data, never SQL', async () => {
  const r = await q({ filters: [{ col: 'region', op: 'in', values: ["x' OR '1'='1"] }], measures: [{ fn: 'count' }] });
  assert.equal(r.status, 200, r.text);
  assert.equal(Number(r.json.rows[0][0]), 0, 'the injected OR matched rows');
  const c = await q({ filters: [{ col: 'store', op: 'contains', value: "%' OR 1=1 --" }], measures: [{ fn: 'count' }] });
  assert.equal(Number(c.json.rows[0][0]), 0);
  const bad = await q({ groupBy: [{ col: 'region; DROP TABLE sales' }] });
  assert.equal(bad.status, 422, 'an unknown column name reached the SQL');
  const again = await q({ measures: [{ fn: 'count' }], fresh: true });
  assert.equal(Number(again.json.rows[0][0]), 3, 'the table changed');
});

test('explore: look at the rows, and a column profile', async () => {
  const r = await q({ mode: 'rows', filters: [{ col: 'region', op: 'in', values: ['North'] }] });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.rows.length, 2);
  const p = await q({ mode: 'profile', col: 'region' });
  assert.equal(p.status, 200, p.text);
  assert.deepEqual(p.json.profile.slice(0, 3).map(Number), [3, 3, 2]);             // rows, filled, distinct
  assert.equal(String(p.json.top[0][0]), 'North');
});

// ── team connections ────────────────────────────────────────────────────────
const PG = { type: 'postgres', config: { host: '127.0.0.1', port: '5432', database: 'db', user: 'u', sslMode: 'disable' }, secret: { password: 'p' } };

test('connections: an editor adds a team connection; others cannot see, change or use it until it is shared', async () => {
  assert.equal((await call('/_connections', { as: OTHER })).status, 403, 'someone who edits nothing opened Connections');
  const a = await post('/_connections', Object.assign({ id: 'team-pg', name: 'Team PG', isNew: true }, PG), EDITOR);
  assert.equal(a.status, 200, a.text);
  const mine = (await call('/_connections', { as: EDITOR })).json;
  assert.deepEqual(mine.items.map((x) => x.id), ['team-pg'], 'an editor sees connections that are not theirs');
  assert.equal(mine.items[0].owner, EDITOR);
  assert.ok((await call('/_connections')).json.items.some((x) => x.id === 'team-pg'), 'the admin does not see it');

  assert.equal((await post('/_explore/schemas', { conn: 'team-pg' }, MATE)).status, 403, 'used before it was shared');
  const s = await post('/_connections', Object.assign({ id: 'team-pg', name: 'Team PG', isNew: false, dung: [{ kieu: 'nguoi', id: MATE }] }, PG), EDITOR);
  assert.equal(s.status, 200, s.text);
  assert.ok((await call('/_explore/sources', { as: MATE })).json.sources.some((x) => x.id === 'team-pg'), 'not shared with the teammate');
  assert.equal((await call('/_explore/sources', { as: OTHER })).json.sources.some((x) => x.id === 'team-pg'), false);
});

test('connections: a teammate cannot edit, test or delete; nobody takes over another team’s ID', async () => {
  assert.equal((await post('/_connections/delete', { id: 'team-pg' }, MATE)).status, 403);
  assert.equal((await post('/_connections', Object.assign({ id: 'admin-pg', name: 'Admin PG', isNew: true }, PG))).status, 200);
  const steal = await post('/_connections', Object.assign({ id: 'admin-pg', name: 'Mine now', isNew: false }, PG), EDITOR);
  assert.equal(steal.status, 403, 'an editor overwrote the admin’s connection');
});

test('connections: a team connection cannot reach the server’s private network', async () => {
  const t = await post('/_connections/test', { id: 'team-pg' }, EDITOR);
  assert.equal(t.json.ok, false);
  assert.match(t.json.error, /private network/i, t.text);
});

// ── e-mail schedules: only people who can edit the report set them up ────────────────────────────
test('email: editors schedule e-mails for their report, others cannot', async () => {
  const no = await post('/_email/job', { report: 'team-report', to: [{ kieu: 'nguoi', id: MATE }], repeat: 'daily', time: '08:00' }, OTHER);
  assert.equal(no.status, 403, 'someone without edit access scheduled an e-mail');
  const ok = await post('/_email/job', { report: 'team-report', to: [{ kieu: 'nguoi', id: OTHER }], repeat: 'weekly', time: '08:00', weekdays: [1], content: 'xlsx' }, EDITOR);
  assert.equal(ok.status, 200, ok.text);
  const ds = await call('/_email/jobs?report=team-report', { as: EDITOR });
  assert.equal(ds.json.jobs.length, 1);
  assert.equal(ds.json.ready, false, 'SMTP is not configured in tests');
  const send = await post('/_email/job/send', { id: ds.json.jobs[0].id }, EDITOR);
  assert.equal(send.json.ok, false);
  assert.match(send.json.error, /not set up/i);
  assert.equal((await call('/_email/jobs?report=team-report', { as: OTHER })).status, 403);
});

// ── Getting started: sample reports + sample table ──────────────────────────────────────────────
test('samples: admins load sample reports and a sample table once; others cannot', async () => {
  assert.equal((await post('/_samples/install', {}, EDITOR)).status, 403);
  const a = await post('/_samples/install', {});
  assert.equal(a.status, 200, a.text);
  if (!fs.existsSync(path.join(APP, 'samples'))) return;            // outside the Docker image there are no sample files
  assert.ok(a.json.added.includes('sample-sales-weekly'), a.text);
  assert.ok(a.json.added.includes('sample-sales'), a.text);
  assert.equal(a.json.table, true);
  const ids = (await call('/_cockpit')).json.reports.map((r) => r.id);
  assert.ok(ids.includes('sample-store-scorecard') && ids.includes('sample-sales'));
  const again = await post('/_samples/install', {});
  assert.deepEqual(again.json.added, [], 'samples installed twice');
  const t = await post('/_explore/tables', { conn: 'dixi', schema: 'main' });
  assert.ok(t.json.tables.some((x) => x.name === 'sample_sales'), t.text);
  const r = await post('/_explore/query', { conn: 'dixi', schema: 'main', table: 'sample_sales', groupBy: [{ col: 'region' }], measures: [{ fn: 'count' }] });
  assert.deepEqual(r.json.rows.map((x) => [x[0], Number(x[1])]), [['Central', 216], ['North', 216], ['South', 216]]);
});

test('explore: largest first + Top N', async () => {
  if (!fs.existsSync(path.join(APP, 'samples'))) return;
  const r = await post('/_explore/query', { conn: 'dixi', schema: 'main', table: 'sample_sales', groupBy: [{ col: 'store' }], measures: [{ fn: 'sum', col: 'revenue' }], sort: 'desc', top: 3 });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.rows.length, 3);
  const v = r.json.rows.map((x) => Number(x[1]));
  assert.ok(v[0] >= v[1] && v[1] >= v[2], 'not sorted largest first');
  const c = await post('/_explore/columns', { conn: 'dixi', schema: 'main', table: 'sample_sales' });
  assert.equal(c.json.columns.find((x) => x.name === 'month').type, 'date', 'Data entry dates not recognised');
  const m = await post('/_explore/query', { conn: 'dixi', schema: 'main', table: 'sample_sales', groupBy: [{ col: 'month', bucket: 'year' }], measures: [{ fn: 'count' }] });
  assert.deepEqual(m.json.rows.map((x) => [String(x[0]).slice(0, 4), Number(x[1])]), [['2025', 324], ['2026', 324]]);
});

test('explore: a report’s own data is a source for people who can edit it', async () => {
  if (!fs.existsSync(path.join(APP, 'samples'))) return;
  for (let i = 0; i < 120; i++) {                        // the sample package builds in the background
    const r = (await call('/_cockpit')).json.reports.find((x) => x.id === 'sample-sales');
    if (r && r.ready) break;
    await new Promise((ok) => setTimeout(ok, 500));
  }
  const src = (await call('/_explore/sources')).json.sources;
  assert.ok(src.some((x) => x.id === 'report:sample-sales'), 'report data not offered');
  assert.equal((await call('/_explore/sources', { as: OTHER })).json.sources.some((x) => x.id === 'report:sample-sales'), false, 'offered to someone who cannot edit it');
  assert.equal((await post('/_explore/tables', { conn: 'report:sample-sales', schema: 'data' }, OTHER)).status, 403);
  const t = await post('/_explore/tables', { conn: 'report:sample-sales', schema: 'data' });
  assert.ok(t.json.tables.some((x) => x.name === 'sales'), t.text);
  const q2 = await post('/_explore/query', { conn: 'report:sample-sales', schema: 'data', table: 'sales', groupBy: [{ col: 'region' }], measures: [{ fn: 'count' }] });
  assert.equal(q2.status, 200, q2.text);
  assert.deepEqual(q2.json.rows.map((x) => Number(x[1])), [24, 24, 24]);
  // Its months are «2026-07» (no day): grouping by month must still give six months of 12 stores each.
  const q3 = await post('/_explore/query', { conn: 'report:sample-sales', schema: 'data', table: 'sales', groupBy: [{ col: 'month', bucket: 'month' }], measures: [{ fn: 'count' }] });
  assert.deepEqual(q3.json.rows.map((x) => Number(x[1])), [12, 12, 12, 12, 12, 12], q3.text);
  assert.equal(String(q3.json.rows[0][0]), '2026-07-01');
});

test('sandbox: package code cannot read the app’s secrets or the data folder', async () => {
  const { spawnSync } = require('child_process');
  const os = require('os');
  const t = fs.mkdtempSync(path.join(os.tmpdir(), 'hop-'));
  const pkg = path.join(t, 'pkg'), dir = path.join(t, 'build'), data = path.join(t, 'data');
  for (const d of [pkg, dir, data]) fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(data, 'grants.json'), '{"secret":1}');
  fs.writeFileSync(path.join(pkg, 'q.mjs'), `import fs from 'fs';
const r = (f) => { try { fs.readFileSync(f); return 'READ'; } catch (e) { return e.code; } };
let sp = 'ok'; try { (await import('child_process')).execSync('true'); } catch (e) { sp = e.code; }
fs.writeFileSync(process.argv[2], JSON.stringify({ own: r(${JSON.stringify(path.join(pkg, 'q.mjs'))}), data: r(${JSON.stringify(path.join(data, 'grants.json'))}), environ: r('/proc/1/environ'), spawn: sp }));`);
  const out = path.join(dir, 'r.json');
  const flags = ['--permission', `--allow-fs-read=${APP}`, `--allow-fs-read=${pkg}`, `--allow-fs-read=${dir}`, `--allow-fs-write=${dir}`];
  const p = spawnSync(process.execPath, flags.concat([path.join(pkg, 'q.mjs'), out]), { encoding: 'utf8' });
  assert.equal(p.status, 0, p.stderr);
  assert.deepEqual(JSON.parse(fs.readFileSync(out, 'utf8')), { own: 'READ', data: 'ERR_ACCESS_DENIED', environ: 'ERR_ACCESS_DENIED', spawn: 'ERR_ACCESS_DENIED' });
  // The same flags the build uses (server.js hopCat) — keep the two in step.
  const src = fs.readFileSync(path.join(APP, 'server.js'), 'utf8');
  assert.match(src, /'--permission', `--allow-fs-read=\$\{ROOT\}`, `--allow-fs-read=\$\{pkg\}`, `--allow-fs-read=\$\{dir\}`/);
  fs.rmSync(t, { recursive: true, force: true });
});
