// An Editor sends a NEW report as a draft: SQL or a declared source and a page, never code for the server. Who sees it, who publishes it,
// who owns it afterwards, and which codes are refused. Against a real Dixi with a mail server of the test. A connection that people can be
// given needs a real source over https, so the drafts of the editors fail when they are built: the admin's correction is what gets published.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const net = require('node:net');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { freePort } = require('./lib/port.js');

const APP = path.join(__dirname, '..'), SECRET = 'test-proxy-secret-drafts-' + process.pid;
const ADMIN = 'admin@example.com', ED = 'editor@example.com', ED2 = 'second@example.com', VIEWER = 'viewer@example.com', GUEST = 'guest';
let PORT = 0, child = null, work = '', logs = '', smtp = null;
const mails = [];
async function call(pathname, { as = ADMIN, method = 'GET', body } = {}) {
  const headers = { 'x-dixi-proxy-secret': SECRET, 'x-remote-user': as };
  if (body !== undefined) headers['content-type'] = 'application/json';
  const r = await fetch(`http://127.0.0.1:${PORT}${pathname}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), redirect: 'manual' });
  const text = await r.text(); let json = null; try { json = JSON.parse(text); } catch (e) { /* not JSON */ }
  return { status: r.status, text, json };
}
const post = (p, body, as) => call(p, { method: 'POST', body, as });
const until = async (what, fn) => { for (let i = 0; i < 300; i++) { const v = await fn(); if (v) return v; await new Promise((r) => setTimeout(r, 100)); } throw new Error(`timed out: ${what}\n` + logs.slice(-2500)); };
const rowOf = async (id, as) => ((await call('/_cockpit', { as })).json.reports || []).find((x) => x.id === id) || null;
const built = (id, as) => until('preview of ' + id, async () => { const s = (await call('/_ai/status?report=' + id, { as })).json; return s && s.preview && ['san-sang', 'loi'].includes(s.preview.phase) && s.preview; });

const PAGE = '<!DOCTYPE html><html><head><title>t</title></head><body><span data-dixi="period"></span><script>async function ingestInlineGz(list){}</script></body></html>';
const spec = (more) => JSON.stringify(Object.assign({ title: 'Store list', builder: 'builder/report.html', period: { window: 'state' }, queries: [{ label: 'main', connection: 'stores', path: '' }] }, more));
const text = (s = spec(), extra = '') => `===== FILE: spec.json =====\n${s}\n${extra}===== FILE: builder/report.html =====\n${PAGE}\n===== END =====`;
/** The same report on a table of Dixi, which only admins may query: its preview works. */
const fixed = (more) => text(spec(Object.assign({ queries: [{ label: 'main', connection: 'dixi', file: 'queries/main.sql' }] }, more)), '===== FILE: queries/main.sql =====\nSELECT 1 AS stores\n');
const paste = (code, as, t = text(), title = 'Store list') => post('/_ai/paste', { code, title, text: t, note: 'the stores of my region' }, as);
/** A report that is already published, as an upload, with these people on it. */
async function published(id, rows) {
  assert.equal((await post('/_external', { id, title: id })).status, 200);
  const r = await rowOf(id), g = await post('/_grants', { id, v: r.quyenV, xacNhanToi: true, ds: [{ kieu: 'nguoi', id: ADMIN, vai: 'chu', den: '' }].concat(rows) });
  assert.equal(g.status, 200, g.text);
}
const person = (id, vai) => ({ kieu: 'nguoi', id, vai, den: '' });

test.before(async () => {
  smtp = net.createServer((s) => {
    let data = false, buf = '', msg = '';
    s.on('error', () => {}); s.write('220 test ESMTP\r\n');
    s.on('data', (d) => {
      buf += d.toString('utf8');
      for (let i; (i = buf.indexOf('\r\n')) >= 0;) {
        const l = buf.slice(0, i); buf = buf.slice(i + 2);
        if (data) { if (l === '.') { data = false; mails.push(msg); msg = ''; s.write('250 queued\r\n'); } else msg += l + '\n'; continue; }
        if (/^EHLO/i.test(l)) s.write('250 test\r\n');
        else if (/^DATA/i.test(l)) { data = true; s.write('354 go\r\n'); } else if (/^QUIT/i.test(l)) { s.write('221 bye\r\n'); s.end(); } else s.write('250 ok\r\n');
      }
    });
  });
  await new Promise((ok) => smtp.listen(0, '127.0.0.1', ok));
  work = fs.mkdtempSync(path.join(os.tmpdir(), 'dixi-editor-drafts-')); PORT = await freePort();
  const env = Object.assign({}, process.env, { PORT: String(PORT), DIXI_BIND: '127.0.0.1', WORK_DIR: work, DATA_DIR: path.join(work, '_data'), DIXI_PROXY_SECRET: SECRET,
    ADMIN_EMAILS: ADMIN, DIXI_GUEST_USER: GUEST, DIXI_SECRET_KEY: 'k'.repeat(44), NODE_ENV: 'test', REBUILD_AT: '23:59',
    DIXI_SMTP_HOST: '127.0.0.1', DIXI_SMTP_PORT: String(smtp.address().port), DIXI_SMTP_FROM: 'dixi@example.com', DIXI_SMTP_TLS: 'none', DIXI_SMTP_SECURE: 'none', DIXI_EDITOR_PACKAGES: '' });
  child = spawn(process.execPath, ['-r', './dixi-auth.js', 'server.js'], { cwd: APP, env, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.on('data', (b) => { logs += b; }); child.stderr.on('data', (b) => { logs += b; });
  await until('start', async () => { try { return (await fetch(`http://127.0.0.1:${PORT}/healthz`)).ok; } catch (e) { if (child.exitCode !== null) throw new Error(logs.slice(-3000)); return false; } });
  const c = await post('/_connections', { isNew: true, id: 'stores', name: 'Stores', type: 'http', config: { url: 'https://127.0.0.1:9/stores.csv', format: 'csv' }, secret: {}, dung: [{ kieu: 'nguoi', id: ED }, { kieu: 'nguoi', id: VIEWER }] });
  assert.equal(c.status, 200, c.text);
  const other = await post('/_connections', { isNew: true, id: 'payroll', name: 'Payroll', type: 'http', config: { url: 'https://127.0.0.1:9/payroll.csv', format: 'csv' }, secret: {}, dung: [] });
  assert.equal(other.status, 200, other.text);
  await published('north', [person(ED, 'sua'), person(VIEWER, 'xem')]);
  await published('south', [person(ED2, 'chu')]);
});
test.after(() => { if (child) child.kill(); if (smtp) smtp.close(); try { fs.rmSync(work, { recursive: true, force: true }); } catch (e) { /* ignore */ } });

test('who may send a new report: people who can edit a report and admins, not viewers and guests', async () => {
  const may = async (as) => (await call('/_cockpit', { as })).json.env.mayDraft;
  assert.deepEqual([await may(ADMIN), await may(ED), await may(ED2), await may(VIEWER), await may(GUEST)], [true, true, true, false, false]);
  const no = await paste('viewer-own', VIEWER);
  assert.equal(no.status, 422); assert.match(no.json.error, /Ask an admin for Editor access/);
  assert.equal((await paste('guest-own', GUEST)).status, 403);
});

test('what it may hold: no code for the server, only reading SQL, only connections of the sender', async () => {
  const mjs = await paste('bad', ED, text(spec({ queries: [{ label: 'main', file: 'queries/main.mjs' }] })));
  assert.equal(mjs.status, 422); assert.match(mjs.json.error, /only \.sql files/);
  const write = await paste('bad', ED, text(spec({ queries: [{ label: 'main', connection: 'stores', file: 'queries/main.sql' }] }), '===== FILE: queries/main.sql =====\nDELETE FROM stores\n'));
  assert.equal(write.status, 422); assert.match(write.json.error, /SELECT/);
  const conn = await paste('bad', ED, text(spec({ queries: [{ label: 'main', connection: 'payroll', path: '' }] })));
  assert.equal(conn.status, 422); assert.match(conn.json.error, /may not use connection "payroll"/);
  assert.equal((await call('/_upload_pkg?id=bad&seq=1&total=1', { as: ED, method: 'POST', body: {} })).status, 403, 'a package folder can hold .mjs');
  assert.equal(await rowOf('bad-preview'), null);
});

test('the draft: its sender and the admins see it, nobody else; the sender corrects and refreshes it, an admin publishes it', async () => {
  const r = await paste('store-list', ED);
  assert.equal(r.status, 200, r.text); assert.equal((await built('store-list', ED)).phase, 'loi');
  const mine = await rowOf('store-list-preview', ED);
  assert.ok(mine && mine.canManage && mine.mayDiscard); assert.equal((await call('/r/store-list-preview', { as: ED })).status, 200);
  for (const as of [ED2, VIEWER, GUEST]) {
    assert.equal(await rowOf('store-list-preview', as), null); assert.equal((await call('/r/store-list-preview', { as })).status, 403);
    assert.notEqual((await call('/_draft_review?id=store-list', { as })).status, 200); assert.notEqual((await call('/_ai/status?report=store-list', { as })).status, 200);
    assert.equal((await post('/_preview_discard?id=store-list', {}, as)).status, 403);
  }
  const taken = await paste('store-list', ED2); assert.equal(taken.status, 422); assert.match(taken.json.error, /already used by a draft/);
  assert.equal((await post('/_rebuild?id=store-list-preview', {}, ED)).status, 200); await built('store-list', ED);
  assert.equal((await paste('store-list', ED)).json.version, 'v2'); await built('store-list', ED);
  for (const [p, b] of [['/_pkg_activate', { id: 'store-list', periodOk: true }], ['/_upload_pkg?id=store-list&seq=1&total=1', {}]]) assert.equal((await post(p, b, ED)).status, 403, p);
  assert.equal((await call('/_publish_plan?id=store-list', { as: ED })).status, 403);
  // The sender cannot open the draft to others before it is published.
  for (const id of ['store-list', 'store-list-preview']) {
    const row = await rowOf('store-list-preview', ED);
    assert.ok([403, 404].includes((await post('/_grants', { id, v: row.quyenV, xacNhanToi: true, ds: [person(ED, 'chu'), person(VIEWER, 'xem')] }, ED)).status), id);
    assert.ok([403, 404].includes((await post('/_shares', { report: id, days: 7, note: 'x' }, ED)).status), id);
  }
  // What the admin gets to see. The admin corrects it twice: the draft stays the editor's, and there is one mail, once a preview is ready.
  const x = (await call('/_draft_review?id=store-list')).json;
  assert.equal(x.isNew, true); assert.deepEqual(x.reads.map((q) => [q.query, q.connection]), [['main', 'stores']]);
  assert.equal(x.reads[0].text, '');
  assert.equal((await call('/_publish_plan?id=store-list')).json.owner, ED);
  assert.equal(mails.length, 0, 'a draft that failed was announced');
  for (const v of ['v3', 'v4']) { assert.equal((await paste('store-list', ADMIN, fixed(v === 'v3' ? { queries: [{ label: 'main', connection: 'dixi', file: 'queries/main.sql' }], version: '2' } : {}))).json.version, v); assert.equal((await built('store-list')).phase, 'san-sang'); }
  assert.match((await call('/_draft_review?id=store-list')).json.reads[0].text, /^SELECT 1 AS stores/);
  assert.ok(await rowOf('store-list-preview', ED)); assert.equal((await call('/_publish_plan?id=store-list')).json.owner, ED);
  await until('the mail to the admin', () => mails.length > 0);
  assert.equal(mails.length, 1); assert.match(mails[0], /^To: .*admin@example\.com/m); assert.match(mails[0], /New report to review/);
  const ok = await post('/_pkg_activate', { id: 'store-list', periodOk: true }); assert.equal(ok.status, 200, ok.text);
  const live = await rowOf('store-list', ED); assert.equal(live.vai, 'chu'); assert.deepEqual(live.chu.map((g) => g.id), [ED]);
  assert.equal(await rowOf('store-list', ED2), null);
  await until('the mail to the sender', () => mails.length > 1); assert.match(mails[1], /^To: .*editor@example\.com/m);
  assert.equal((await paste('store-list', ED2)).status, 422, 'a published report is changed, not created again');
});

test('a discarded draft leaves no rights behind, and a code of another report is refused', async () => {
  assert.equal((await paste('second-try', ED)).status, 200); await built('second-try', ED);
  assert.equal((await post('/_preview_discard?id=second-try', {}, ED)).status, 200);
  assert.equal((await paste('second-try', ADMIN)).status, 200); await built('second-try');
  assert.equal(await rowOf('second-try-preview', ED), null, 'the rights of the first sender came back');
  assert.equal((await post('/_preview_discard?id=second-try', {}, ED)).status, 403);
  assert.equal((await post('/_preview_discard?id=second-try', {})).status, 200);
  const again = await paste('second-try', ED); assert.equal(again.status, 422); assert.match(again.json.error, /used by another report before/);
  // Their own discarded code is theirs to use again.
  assert.equal((await paste('own-again', ED)).status, 200); await built('own-again', ED);
  assert.equal((await post('/_preview_discard?id=own-again', {}, ED)).status, 200); assert.equal((await paste('own-again', ED)).status, 200); await built('own-again', ED);
  // A deleted report keeps its access list under its code.
  await published('old-one', [person(VIEWER, 'xem')]); assert.equal((await post('/_external', { id: 'old-one', remove: true })).status, 200);
  assert.match((await paste('old-one', ED)).json.error, /used by another report before/);
  assert.equal((await post('/_trash', { id: 'old-one', action: 'purge' })).status, 200); assert.equal((await paste('old-one', ED)).status, 422);
});

test('an editor of a report withdraws only the draft they sent', async () => {
  // «own-again» is published and shared with a second editor, who sends a change.
  assert.equal((await paste('own-again', ADMIN, fixed())).status, 200); assert.equal((await built('own-again')).phase, 'san-sang');
  assert.equal((await post('/_pkg_activate', { id: 'own-again', periodOk: true })).status, 200);
  const r = await rowOf('own-again'); assert.equal((await post('/_grants', { id: 'own-again', v: r.quyenV, ds: [person(ED, 'chu'), person(ED2, 'sua')] }, ED)).status, 200);
  const change = await post('/_ai/paste', { report: 'own-again', text: fixed({ title: 'Stores' }), note: 'a clearer title for readers' }, ED2);
  assert.equal(change.status, 200, change.text); await built('own-again', ED2);
  assert.equal((await rowOf('own-again-preview', ED)).mayDiscard, false); assert.equal((await post('/_preview_discard?id=own-again', {}, ED)).status, 403);
  assert.equal((await rowOf('own-again-preview', ED2)).mayDiscard, true); assert.equal((await post('/_preview_discard?id=own-again', {}, ED2)).status, 200);
  assert.ok(await rowOf('own-again', ED2), 'the published report stays');
});
