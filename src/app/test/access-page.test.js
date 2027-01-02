// The Access page on a real server: the history of every change, «Add person», and what a report owner may read of their own reports.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

const APP = path.join(__dirname, '..'), SECRET = 'test-proxy-secret-access-page-' + process.pid;
const ADMIN = 'admin@example.com', OWNER = 'owner@example.com', READER = 'reader@example.com', NEW = 'new@example.com';
let base = '', child = null, work = '', logs = '';
async function call(p, { as = ADMIN, body } = {}) {
  const r = await fetch(base + p, { method: body ? 'POST' : 'GET', headers: { 'x-dixi-proxy-secret': SECRET, 'x-remote-user': as, 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
  const text = await r.text(); let json = null; try { json = JSON.parse(text); } catch { /* not JSON */ }
  return { status: r.status, text, json };
}
const ok = async (p, body, as) => { const r = await call(p, { body, as }); assert.equal(r.status, 200, p + ' ' + r.text); return r.json; };
const no = async (p, body, status, as) => { const r = await call(p, { body, as }); assert.equal(r.status, status, p + ' ' + r.text); return r.json.error; };
const report = async (id, as) => (await ok('/_cockpit', undefined, as)).reports.find((r) => r.id === id);
const share = async (id, ds) => ok('/_grants', { id, ds, v: (await report(id)).quyenV, xacNhanToi: true });
const who = (id, vai, den = '') => ({ kieu: 'nguoi', id, vai, den });
const history = async (q = '', as) => (await ok('/_access_history' + q, undefined, as)).rows;
const role = async (id, email) => ((await report(id)).quyen.find((g) => g.id === email) || {});

test.before(async () => {
  work = fs.mkdtempSync(path.join(os.tmpdir(), 'dixi-access-page-')); const port = await require('./lib/port.js').freePort(); base = `http://127.0.0.1:${port}`;
  const env = { ...process.env, PORT: String(port), DIXI_BIND: '127.0.0.1', WORK_DIR: work, DATA_DIR: path.join(work, '_data'), DIXI_PROXY_SECRET: SECRET, ADMIN_EMAILS: ADMIN, DIXI_GUEST_USER: 'guest', DIXI_SECRET_KEY: 'k'.repeat(44), DIXI_LICENSE: '', NODE_ENV: 'test', DIXI_EMAIL_DOMAINS: 'example.com' };
  child = spawn(process.execPath, ['-r', './dixi-auth.js', 'server.js'], { cwd: APP, env, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.on('data', (b) => { logs += b; }); child.stderr.on('data', (b) => { logs += b; });
  for (let i = 0; i < 600; i++) { try { if ((await fetch(base + '/healthz')).ok) break; } catch { /* not up yet */ } if (child.exitCode !== null || i === 599) throw new Error('Dixi did not start:\n' + logs.slice(-3000)); await new Promise((r) => setTimeout(r, 100)); }
  for (const id of ['sales', 'stock']) await ok('/_external', { id, title: id === 'sales' ? 'Sales' : 'Stock' });
});
test.after(() => { if (child) child.kill(); try { fs.rmSync(work, { recursive: true, force: true }); } catch { /* Windows lets go of it later */ } });

test('history: each change of access is one line, and saving the same list again adds none', async () => {
  const ds = [who(ADMIN, 'chu'), who(OWNER, 'chu'), who(READER, 'xem')];
  await share('sales', ds); const n = (await history('?kind=access')).length;
  await share('sales', ds); assert.equal((await history('?kind=access')).length, n, 'nothing changed, nothing written');
  await share('sales', [who(ADMIN, 'chu'), who(OWNER, 'chu'), who(READER, 'sua', '2099-12-31')]);
  let [top] = await history('?kind=access');
  assert.deepEqual([top.by, top.kind, top.report, top.name, top.text], [ADMIN, 'access', 'sales', 'Sales', `changed ${READER} from Viewer to Editor until 31/12/2099`]);
  await share('sales', [who(ADMIN, 'chu'), who(OWNER, 'chu')]); [top] = await history('?kind=access'); assert.equal(top.text, `removed ${READER} (Editor until 31/12/2099)`);
});

test('history: groups and admins', async () => {
  await ok('/_groups', { id: 'field', ten: 'Field team', loai: 'tay', emails: READER });
  await ok('/_groups', { id: 'field', ten: 'Field team', loai: 'tay', emails: OWNER });
  await ok('/_admins', { email: NEW }); await ok('/_admins', { email: NEW, xoa: true }); await ok('/_admins', { email: NEW, xoa: true });
  assert.deepEqual((await history('?kind=group')).map((x) => x.text), [`changed the group Field team: added ${OWNER}; removed ${READER}`, 'created the group Field team: 1 member']);
  assert.deepEqual((await history('?kind=admin')).map((x) => x.text), [`removed admin rights from ${NEW}`, `made ${NEW} an admin`], 'removing somebody who is no admin writes nothing');
});

test('add person: everything is checked before anything is saved', async () => {
  const before = fs.readFileSync(path.join(work, '_data', 'access-log.jsonl'), 'utf8');
  const give = (b, status, as) => no('/_people_give', { emails: NEW, reports: ['sales'], role: 'xem', ...b }, status, as);
  await give({}, 403, OWNER); await give({ reports: [] }, 422); await give({ emails: 'not an address' }, 422); assert.match(await give({ emails: 'x@elsewhere.test' }, 422), /example\.com/);
  await give({ reports: ['sales', 'nothing'] }, 404); await give({ groups: ['nothing'] }, 422); await give({ groups: ['constructor'] }, 422); await give({ role: 'admin' }, 422); await give({ role: 'constructor' }, 422); await give({ until: '2020-01-01' }, 422);
  await ok('/_groups', { id: 'all-staff', ten: 'All staff', loai: 'quyTac', duoi: 'example.com' }); await give({ groups: ['all-staff'] }, 422);
  assert.equal(await report('sales', NEW), undefined, 'still sees nothing');
  assert.equal(fs.readFileSync(path.join(work, '_data', 'access-log.jsonl'), 'utf8').split('\n').length, before.split('\n').length + 1, 'only the new group is in the history');
});

test('add person: several reports, a group and admin at once; what is higher or longer stays', async () => {
  await share('stock', [who(ADMIN, 'chu'), who(OWNER, 'sua'), who(READER, 'xem')]);
  const r = await ok('/_people_give', { emails: `${NEW}, ${OWNER}; ${READER}`, reports: ['sales', 'stock'], role: 'xem', until: '2099-06-30', groups: ['field'] });
  assert.equal(r.kept, 3, 'owner of Sales, editor of Stock, and a viewer without an end');
  assert.deepEqual([(await role('sales', NEW)).den, (await role('sales', OWNER)).vai, (await role('stock', OWNER)).vai, (await role('stock', READER)).den], ['2099-06-30', 'chu', 'sua', '']);
  assert.ok(await report('sales', NEW)); assert.equal((await ok('/_cockpit')).nhoms.find((g) => g.id === 'field').so, 3);
  await ok('/_people_give', { emails: NEW, reports: ['sales'], role: 'sua' }); assert.deepEqual([(await role('sales', NEW)).vai, (await role('sales', NEW)).den], ['sua', '']);
  await ok('/_people_give', { emails: NEW, admin: true });
  const seen = await ok('/_nhu?email=' + NEW); assert.equal(seen.laAdmin, true, 'an admin added in Dixi opens everything, like one from .env'); assert.ok(seen.reports.length >= 2);
  await ok('/_admins', { email: NEW, xoa: true });
});

test('a report owner reads the history and the limits of their own reports only', async () => {
  const mine = await history('', OWNER); assert.ok(mine.length); assert.ok(mine.every((x) => x.report === 'sales' && ['access', 'link'].includes(x.kind)), JSON.stringify(mine.slice(0, 3)));
  assert.deepEqual(await history('?kind=group', OWNER), []); assert.deepEqual(await history('?kind=row', OWNER), []);
  assert.deepEqual((await ok('/_access_rows', undefined, OWNER)).reports, []);
  for (const u of ['/_access_history', '/_access_rows']) for (const as of [READER, 'guest']) { const r = await call(u, { as }); assert.ok(r.status === 401 || r.status === 403, `${as} ${u} ${r.status}`); }
  assert.equal((await call('/_people', { as: OWNER })).status, 403); assert.deepEqual((await ok('/_nhu?email=' + READER, undefined, OWNER)).reports.map((r) => r.id), ['sales']);
});

test('history is read in pages, newest first', async () => {
  const file = path.join(work, '_data', 'access-log.jsonl'), t = Date.now() + 1000;
  fs.appendFileSync(file, Array.from({ length: 250 }, (_, i) => JSON.stringify({ at: t + i, by: ADMIN, kind: 'group', text: 'line ' + i })).join('\n') + '\n{"at":12,"by');
  const a = await ok('/_access_history'); assert.deepEqual([a.rows.length, a.more, a.rows[0].text], [100, true, 'line 249']);
  const b = await ok('/_access_history?before=' + a.rows.at(-1).at); assert.equal(b.rows[0].text, 'line 149'); assert.ok(!b.rows.some((x) => a.rows.some((y) => y.text === x.text)));
});
