// Flow tests: sharing, Trash and revoking a person's access, end to end against a real Dixi on an empty data folder.
//
//   cd app && node --test "test/*.test.js"      (or: npm test)
//
// Same start-up as access.test.js (auth layer, random port, throw-away WORK_DIR). Each test builds the
// reports it needs through the public API, the same calls the browser makes — no data is written by hand.
// deploy-vps.sh and build-release.sh run every test/*.test.js inside the built image and stop when one fails.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const APP = path.join(__dirname, '..');
const SECRET = 'test-proxy-secret-flows-' + process.pid;
const ADMIN = 'admin@example.com';
const USER = 'viewer@example.com';
const OTHER = 'other@example.com';
const GUEST = 'guest';
let PORT = 0, child = null, work = '', logs = '';

const { freePort } = require('./lib/port.js');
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
async function report(id, as = ADMIN) {
  const r = await call('/_cockpit', { as });
  return (r.json.reports || []).find((x) => x.id === id) || null;
}
/** A hand-uploaded report owned by the admin (the creator always becomes its owner). */
async function newReport(id, title) {
  const r = await post('/_external', { id, title });
  assert.equal(r.status, 200, r.text);
  return report(id);
}
/** Replace a report's access list the way the Sharing tab does (with the version token it was read with). */
async function setAccess(id, rows) {
  const r = await report(id);
  return post('/_grants', { id, ds: rows, v: r.quyenV, xacNhanToi: true });
}
const OWNER = { kieu: 'nguoi', id: ADMIN, vai: 'chu', den: '' };

test.before(async () => {
  work = fs.mkdtempSync(path.join(os.tmpdir(), 'dixi-flows-'));
  PORT = await freePort();
  const env = Object.assign({}, process.env, {
    PORT: String(PORT), DIXI_BIND: '127.0.0.1', WORK_DIR: work, DATA_DIR: path.join(work, '_data'),
    DIXI_PROXY_SECRET: SECRET, ADMIN_EMAILS: ADMIN, DIXI_GUEST_USER: GUEST,
    DIXI_SECRET_KEY: 'k'.repeat(44), NODE_ENV: 'test',
  });
  child = spawn(process.execPath, ['-r', './dixi-auth.js', 'server.js'], { cwd: APP, env, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.on('data', (b) => { logs += b; });
  child.stderr.on('data', (b) => { logs += b; });
  for (let i = 0; i < 600; i++) {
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

// ── Sharing ──────────────────────────────────────────────────────────────────
test('sharing: a viewer sees the report only after it is shared with them', async () => {
  await newReport('share-a', 'Share A');
  assert.equal(await report('share-a', USER), null, 'visible before sharing');
  const r = await setAccess('share-a', [OWNER, { kieu: 'nguoi', id: USER, vai: 'xem', den: '' }]);
  assert.equal(r.status, 200, r.text);
  const seen = await report('share-a', USER);
  assert.ok(seen, 'not visible after sharing');
  assert.equal(seen.vai, 'xem');
  assert.equal(seen.canOwn, false);
});

test('sharing: a stale version is refused instead of overwriting someone else’s change', async () => {
  await newReport('share-b', 'Share B');
  const old = await report('share-b');
  assert.equal((await setAccess('share-b', [OWNER, { kieu: 'nguoi', id: USER, vai: 'xem', den: '' }])).status, 200);
  const r = await post('/_grants', { id: 'share-b', ds: [OWNER], v: old.quyenV, xacNhanToi: true });
  assert.equal(r.status, 409, `stale save got ${r.status}`);
});

test('sharing: an owner cannot remove the last owner, and expiry cannot be in the past', async () => {
  await newReport('share-c', 'Share C');
  // USER becomes the only owner; they must not be able to save a list without any owner (admins may — by design).
  assert.equal((await setAccess('share-c', [{ kieu: 'nguoi', id: USER, vai: 'chu', den: '' }])).status, 200);
  const mine = await report('share-c', USER);
  const noOwner = await post('/_grants', { id: 'share-c', ds: [{ kieu: 'nguoi', id: USER, vai: 'xem', den: '' }], v: mine.quyenV, xacNhanToi: true }, USER);
  assert.equal(noOwner.status, 422, 'an owner saved a report with no owner');
  const past = await setAccess('share-c', [OWNER, { kieu: 'nguoi', id: USER, vai: 'xem', den: '2020-01-01' }]);
  assert.equal(past.status, 422, 'accepted an expiry in the past');
});

test('sharing: «Everyone» can only view, and the public guest stays a viewer', async () => {
  await newReport('share-d', 'Share D');
  const r = await setAccess('share-d', [OWNER, { kieu: 'all', id: '', vai: 'sua', den: '' }]);
  assert.equal(r.status, 200, r.text);
  const all = (await report('share-d')).quyen.find((g) => g.kieu === 'all');
  assert.equal(all.vai, 'xem', 'Everyone was stored as editor');
  const u = await report('share-d', OTHER);
  assert.ok(u && u.vai === 'xem' && !u.canManage, 'a signed-in colleague got more than view');
  const g = await report('share-d', GUEST);
  if (g) assert.equal(g.canManage, false, 'the guest can manage');
});

test('sharing: only the owner (or an admin) changes access', async () => {
  await newReport('share-e', 'Share E');
  await setAccess('share-e', [OWNER, { kieu: 'nguoi', id: USER, vai: 'sua', den: '' }]);
  const r = await report('share-e', USER);
  const w = await post('/_grants', { id: 'share-e', ds: [OWNER, { kieu: 'nguoi', id: USER, vai: 'chu', den: '' }], v: r.quyenV }, USER);
  assert.equal(w.status, 403, `an editor changed access: ${w.status}`);
});

// ── Trash ────────────────────────────────────────────────────────────────────
test('trash: delete keeps everything and restore brings it back as it was', async () => {
  await newReport('trash-a', 'Trash A');
  await setAccess('trash-a', [OWNER, { kieu: 'nguoi', id: USER, vai: 'xem', den: '' }]);
  const before = await report('trash-a');

  assert.equal((await post('/_external', { id: 'trash-a', remove: true }, USER)).status, 403, 'a viewer deleted a report');
  const del = await post('/_external', { id: 'trash-a', remove: true });
  assert.equal(del.status, 200, del.text);
  assert.equal(del.json.trashed, true);

  const snap = await call('/_cockpit');
  assert.equal((snap.json.reports || []).some((x) => x.id === 'trash-a'), false, 'still listed after delete');
  assert.ok((snap.json.trash || []).some((x) => x.id === 'trash-a'), 'not in Trash');
  assert.equal((await call('/r/trash-a')).status, 410, 'a deleted report link must say it was deleted');

  // Someone who never owned it cannot restore or purge it.
  assert.equal((await post('/_trash', { id: 'trash-a', action: 'restore' }, OTHER)).status, 403);
  assert.equal((await post('/_trash', { id: 'trash-a', action: 'purge' }, USER)).status, 403);

  const res = await post('/_trash', { id: 'trash-a', action: 'restore' });
  assert.equal(res.status, 200, res.text);
  const after = await report('trash-a');
  assert.ok(after, 'not back after restore');
  assert.equal(after.ma, before.ma, 'the report code changed');
  assert.deepEqual(after.quyen.map((g) => `${g.kieu}:${g.id}:${g.vai}`).sort(), before.quyen.map((g) => `${g.kieu}:${g.id}:${g.vai}`).sort(), 'access changed');
  assert.ok(await report('trash-a', USER), 'the viewer lost access after restore');
});

test('trash: a deleted report keeps its code; purge erases it for good', async () => {
  await newReport('trash-b', 'Trash B');
  const code = (await report('trash-b')).ma;
  await post('/_external', { id: 'trash-b', remove: true });
  await newReport('trash-c', 'Trash C');
  assert.notEqual((await report('trash-c')).ma, code, 'the code of a report in Trash went to another report');
  const p = await post('/_trash', { id: 'trash-b', action: 'purge' });
  assert.equal(p.status, 200, p.text);
  const snap = await call('/_cockpit');
  assert.equal((snap.json.trash || []).some((x) => x.id === 'trash-b'), false, 'still in Trash after purge');
  assert.equal((await call('/r/trash-b')).status, 404);
});

// ── People → Revoke ─────────────────────────────────────────────────────────
test('people: revoke removes access by name, keeps reports where they are the only owner', async () => {
  const P = 'leaver@example.com';
  await newReport('ppl-a', 'People A');                       // P is a viewer
  await setAccess('ppl-a', [OWNER, { kieu: 'nguoi', id: P, vai: 'xem', den: '' }]);
  await newReport('ppl-b', 'People B');                       // P is the ONLY owner
  await setAccess('ppl-b', [{ kieu: 'nguoi', id: P, vai: 'chu', den: '' }]);
  const g = await post('/_groups', { id: 'leavers', ten: 'Leavers', loai: 'danhSach', emails: `${P}, ${OTHER}` });
  assert.equal(g.status, 200, g.text);

  const list = await call('/_people');
  const row = list.json.people.find((x) => x.email === P);
  assert.ok(row, 'the person is not listed');
  assert.equal(row.direct, 2);

  assert.equal((await post('/_people_revoke', { email: P }, USER)).status, 403, 'a non-admin revoked access');
  assert.equal((await post('/_people_revoke', { email: ADMIN })).status, 422, 'an admin revoked themself');

  const r = await post('/_people_revoke', { email: P, groups: ['leavers'] });
  assert.equal(r.status, 200, r.text);
  assert.deepEqual(r.json.removed, ['ppl-a']);
  assert.equal(r.json.kept.length, 1, 'the only-owner report was not kept');
  assert.equal(await report('ppl-a', P), null, 'still sees the report after revoke');
  assert.ok(await report('ppl-b', P), 'lost the report they are the only owner of');
  const grp = (await call('/_cockpit')).json.nhoms.find((x) => x.id === 'leavers');
  assert.equal(grp.so, 1, 'not taken out of the group');
});

// ── Dashboards: delete is soft and reversible ───────────────────────────────
const DASH = (name) => ({ format: 'dixi-dashboard', version: 1, name, blocks: [{ chart: 'kpi', w: 3, h: 160, title: 'Revenue', meta: {} }] });
test('dashboards: the owner deletes and restores; the code and versions come back, the code is never reused', async () => {
  const a = await post('/_dash/save', { spec: DASH('Dash A'), note: 'first' }, USER);
  assert.equal(a.status, 200, a.text);
  assert.equal((await post('/_dash/save', { id: a.json.id, spec: DASH('Dash A'), note: 'second' }, USER)).status, 200);
  const listed = async (as) => (await call('/_dash/list', { as })).json;

  assert.equal((await post('/_dash/delete', { id: a.json.id }, OTHER)).status, 404, 'a stranger reached someone else’s dashboard');
  const del = await post('/_dash/delete', { id: a.json.code }, USER);         // by code, as people say it
  assert.equal(del.status, 200, del.text);
  assert.ok(!(await listed(USER)).dashboards.some((d) => d.id === a.json.id), 'still listed after delete');
  assert.equal((await listed(USER)).deleted, 1);
  assert.equal((await call('/_dash/get?id=' + a.json.id, { as: USER })).status, 404, 'a deleted dashboard still opens');
  assert.equal((await call('/_dash/get?id=' + a.json.code, { as: USER })).status, 404, 'a deleted dashboard still opens by code');
  assert.equal((await post('/_dash/save', { id: a.json.id, spec: DASH('Dash A'), note: 'x' }, USER)).status, 404, 'saved into a deleted dashboard');
  assert.equal((await post('/_dash/delete', { id: a.json.id }, USER)).status, 404, 'deleted twice');

  const gone = (await call('/_dash/deleted', { as: USER })).json.dashboards;
  assert.deepEqual(gone.map((d) => d.code), [a.json.code]);
  assert.equal(gone[0].deletedBy, USER);
  assert.equal((await call('/_dash/deleted', { as: OTHER })).json.dashboards.length, 0, 'a stranger sees the deleted list');
  assert.ok((await call('/_dash/deleted')).json.dashboards.some((d) => d.id === a.json.id), 'the admin cannot see it to restore');

  const b = await post('/_dash/save', { spec: DASH('Dash B'), note: 'new' }, USER);
  assert.notEqual(b.json.code, a.json.code, 'a deleted dashboard’s code was handed out again');

  assert.equal((await post('/_dash/restore', { id: a.json.id }, OTHER)).status, 404);
  const back = await post('/_dash/restore', { id: a.json.id }, USER);
  assert.equal(back.status, 200, back.text);
  const g = (await call('/_dash/get?id=' + a.json.code, { as: USER })).json;
  assert.equal(g.dashboard.code, a.json.code);
  assert.equal(g.versions.length, 2, 'versions lost on restore');
  assert.equal((await listed(USER)).deleted, 0);
});

test('dashboards: an admin may delete anyone’s dashboard; a guest may not reach the API', async () => {
  const a = await post('/_dash/save', { spec: DASH('Dash C'), note: 'first' }, USER);
  assert.equal((await post('/_dash/delete', { id: a.json.id }, GUEST)).status, 403, 'the guest reached the dashboards API');
  assert.equal((await post('/_dash/delete', { id: a.json.id })).status, 200, 'the admin could not delete');
  assert.equal((await post('/_dash/restore', { id: a.json.id })).status, 200, 'the admin could not restore');
});

test('every report page carries «Powered by Dixi», plain and precompressed', async () => {
  await newReport('badge-a', 'Badge A');
  const html = '<!doctype html><html><body><h1>Harbor Lane Market</h1></body></html>';
  const sha = require('node:crypto').createHash('sha256').update(html).digest('hex');
  const hdr = { 'x-dixi-proxy-secret': SECRET, 'x-remote-user': ADMIN };
  const up = await fetch(`http://127.0.0.1:${PORT}/_upload_period?id=badge-a&period=2026-12-01&seq=1&total=1&sha256=${sha}`,
    { method: 'POST', headers: Object.assign({ 'content-type': 'application/octet-stream' }, hdr), body: require('node:zlib').gzipSync(Buffer.from(html)) });
  assert.equal(up.status, 200, await up.text());
  const get = () => fetch(`http://127.0.0.1:${PORT}/r/badge-a`, { headers: Object.assign({ 'accept-encoding': 'gzip' }, hdr) });
  let r = await get();
  let body = await r.text();
  assert.equal(r.status, 200, body);
  assert.ok(body.startsWith(html), 'the report itself comes first, untouched');
  assert.match(body, /Powered by <b>Dixi<\/b><\/a>\s*$/);
  // The first open starts the background compression; the compressed copy must hold the badge too.
  let enc = '';
  for (let i = 0; i < 50 && enc !== 'gzip'; i++) {
    await new Promise((ok) => setTimeout(ok, 100));
    r = await get(); enc = r.headers.get('content-encoding') || ''; body = await r.text();
  }
  assert.equal(enc, 'gzip', 'the report should be served precompressed by now');
  assert.ok(body.startsWith(html));
  assert.match(body, /Powered by <b>Dixi<\/b><\/a>\s*$/);
});

test('Settings → Branding: an admin sets name, organization, colour and logo; others cannot; reset goes back', async () => {
  const png = 'data:image/png;base64,' + Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8cfc0f01f0005000201e2a2d2a90000000049454e44ae426082', 'hex').toString('base64');
  assert.equal((await post('/_branding', { name: 'Nope' }, USER)).status, 403, 'a viewer changed branding');
  assert.equal((await post('/_branding', { color: 'red' })).status, 422, 'a colour that is not hex was accepted');
  assert.equal((await post('/_branding', { logo: 'data:text/html;base64,PHNjcmlwdD4=' })).status, 422, 'a non-image logo was accepted');
  const r = await post('/_branding', { name: 'Harbor <b>Lane</b>', org: 'Harbor Lane Market', color: '#0E7C66', header: 'light', logo: png });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.saved.color, '#0e7c66');
  const page = (await call('/')).text;
  assert.match(page, /<title>Harbor bLane\/b<\/title>/, 'the name is cleaned and used as the title');
  assert.match(page, /<img class="brand-logo" src="data:image\/png;base64,/);
  assert.match(page, /--brand:#0e7c66/);
  assert.match(page, /"org":"Harbor Lane Market"/);
  assert.equal((await post('/_branding/reset', {})).status, 200);
  const back = (await call('/')).text;
  assert.doesNotMatch(back, /class="brand-logo"|#0e7c66|Harbor Lane Market/);
});

test('share links: the owner copies an active link again, every copy is logged, a revoked link cannot be copied', async () => {
  await newReport('copy-a', 'Copy A');
  const html = '<!doctype html><html><body>Harbor Lane</body></html>';
  const sha = require('node:crypto').createHash('sha256').update(html).digest('hex');
  const up = await fetch(`http://127.0.0.1:${PORT}/_upload_period?id=copy-a&period=2026-12-01&seq=1&total=1&sha256=${sha}`,
    { method: 'POST', headers: { 'x-dixi-proxy-secret': SECRET, 'x-remote-user': ADMIN, 'content-type': 'application/octet-stream' }, body: require('node:zlib').gzipSync(Buffer.from(html)) });
  assert.equal(up.status, 200, await up.text());
  const made = await post('/_shares', { report: 'copy-a', days: 7, note: 'board' });
  assert.equal(made.status, 200, made.text);
  assert.equal(made.json.item.copyable, true);
  const kindId = made.json.item.lid;
  const again = await post('/_shares/copy', { lid: kindId });
  assert.equal(again.status, 200, again.text);
  assert.equal(again.json.path, made.json.path, 'the copied link is the link that was created');
  assert.equal((await call('/' + again.json.path, { as: '' })).status, 200, 'the copied link opens the report');
  assert.equal((await post('/_shares/copy', { lid: kindId }, USER)).status, 403, 'someone who does not own the report copied the link');
  const list = await call('/_shares');
  const it = list.json.items.find((x) => x.lid === kindId);
  assert.equal(it.copies, 1);
  assert.equal(it.lastCopy.by, ADMIN);
  assert.equal(JSON.stringify(list.json).includes(made.json.path.slice(2)), false, 'the list must never carry the token');
  assert.equal((await post('/_shares/revoke', { lid: kindId })).status, 200);
  assert.equal((await post('/_shares/copy', { lid: kindId })).status, 409, 'a revoked link was handed out again');
});

/** Upload a package the way Reports → Add report does, and wait for its preview to finish. */
async function draft(id, sql) {
  const files = [
    { path: 'spec.json', content: JSON.stringify({ title: 'Failed draft', builder: 'builder/report.html', queries: [{ label: 'days', file: 'queries/days.sql', connection: 'dixi' }] }) },
    { path: 'queries/days.sql', content: sql },
    { path: 'builder/report.html', content: '<!doctype html><html><head><title>t</title></head><body><h1>Days</h1><script>async function ingestInlineGz(l){}</script></body></html>' }];
  const raw = Buffer.from(JSON.stringify({ title: 'Failed draft', note: 'a package for the test', files }));
  const sha = require('node:crypto').createHash('sha256').update(raw).digest('hex');
  const r = await fetch(`http://127.0.0.1:${PORT}/_upload_pkg?id=${id}&seq=1&total=1&sha256=${sha}`, { method: 'POST', headers: { 'x-dixi-proxy-secret': SECRET, 'x-remote-user': ADMIN }, body: require('node:zlib').gzipSync(raw) });
  assert.equal(r.status, 200, await r.text());
  for (let i = 0; i < 200; i++) {
    const s = (await call('/_status')).json[`${id}-preview`] || {};
    if (s.phase === 'loi' || s.phase === 'san-sang') return s;
    await new Promise((ok) => setTimeout(ok, 150));
  }
  throw new Error('the preview did not finish\n' + logs.slice(-1500));
}

test('drafts: a draft whose last run failed cannot be published, and its page says the run failed', async () => {
  const s = await draft('flow-draft', 'SELECT no_such_column FROM no_such_table');
  assert.equal(s.phase, 'loi'); assert.ok(s.error);
  const no = await post('/_pkg_activate', { id: 'flow-draft', periodOk: true });
  assert.equal(no.status, 409, no.text); assert.match(no.json.error, /The preview failed, so it cannot be published/);
  assert.equal(await report('flow-draft'), null, 'nothing was published');
  const page = await call('/r/flow-draft-preview');
  assert.match(page.text, /The last refresh failed/); assert.doesNotMatch(page.text, /The report is refreshing/);
  assert.ok((await draft('flow-draft', 'SELECT 1 AS one')).phase === 'san-sang');
  assert.equal((await post('/_pkg_activate', { id: 'flow-draft', periodOk: true })).status, 200, 'the corrected draft is published');
});

test('the cockpit knows who may publish packages: admins only by default', async () => {
  assert.equal((await call('/_cockpit')).json.env.mayPackage, true);
  await newReport('flow-editor', 'Edited by a colleague');
  assert.equal((await setAccess('flow-editor', [OWNER, { kieu: 'nguoi', id: USER, vai: 'sua', den: '' }])).status, 200);
  assert.equal((await call('/_cockpit', { as: USER })).json.env.mayPackage, false);
});

// ── Access requests ──────────────────────────────────────────────────────────
test('request access: from the «No access» page to the owner, once; allowed or declined; the title is never told', async () => {
  const NEW = 'newcomer@example.com', LEAD = 'lead@example.com';
  await newReport('ask-a', 'Board figures');
  assert.equal((await setAccess('ask-a', [{ kieu: 'nguoi', id: LEAD, vai: 'chu', den: '' }])).status, 200);
  let page = await call('/r/ask-a', { as: NEW });
  assert.equal(page.status, 403); assert.match(page.text, /Request access/); assert.doesNotMatch(page.text, /Board figures|lead@example/);
  assert.doesNotMatch((await call('/r/ask-a', { as: GUEST })).text, /Request access/);
  assert.equal((await post('/_access_request', { id: 'ask-a' }, GUEST)).status, 403, 'a guest has no address to answer to');
  assert.equal((await post('/_access_request', { id: 'no-such' }, NEW)).status, 404);
  assert.equal((await post('/_access_request', { id: 'ask-a' }, LEAD)).status, 409, 'somebody with access asked for it');

  assert.equal((await post('/_access_request', { id: 'ask-a', note: 'For the <b>December</b> close' }, NEW)).status, 200);
  assert.equal((await post('/_access_request', { id: 'ask-a', note: 'again' }, NEW)).status, 200);
  const asks = async (as) => (await call('/_cockpit', { as })).json.asks;
  const seen = await asks(LEAD);
  assert.deepEqual(seen.map((x) => [x.email, x.id, x.note]), [[NEW, 'ask-a', 'For the <b>December</b> close']], 'twice is one request');
  assert.equal((await asks(OTHER)).length, 0); assert.equal((await asks(NEW)).length, 0);
  page = await call('/r/ask-a', { as: NEW }); assert.match(page.text, /Request sent on/); assert.doesNotMatch(page.text, /id="rqGo"/);

  assert.equal((await post('/_access_request/answer', { email: NEW, id: 'ask-a', allow: true }, OTHER)).status, 403);
  assert.equal((await post('/_access_request/answer', { email: NEW, id: 'ask-a', allow: true }, NEW)).status, 403, 'nobody allows themself');
  assert.equal((await post('/_access_request/answer', { email: OTHER, id: 'ask-a', allow: true }, LEAD)).status, 404, 'an answer without a request');
  assert.equal((await post('/_access_request/answer', { email: NEW, id: 'ask-a', allow: true }, LEAD)).status, 200);
  assert.equal((await report('ask-a', NEW)).vai, 'xem'); assert.equal((await asks(LEAD)).length, 0);
  assert.equal((await post('/_access_request/answer', { email: NEW, id: 'ask-a', allow: true }, LEAD)).status, 404, 'answered once');

  assert.equal((await post('/_access_request', { id: 'ask-a' }, OTHER)).status, 200);
  assert.equal((await post('/_access_request/answer', { email: OTHER, id: 'ask-a' }, LEAD)).status, 200);
  assert.equal(await report('ask-a', OTHER), null); assert.equal((await post('/_access_request', { id: 'ask-a' }, OTHER)).status, 409);
  assert.match((await call('/r/ask-a', { as: OTHER })).text, /was declined/);
});

test('request access: somebody who sees no report asks the admins, who choose the report', async () => {
  const NEW = 'first.day@example.com';
  await newReport('ask-b', 'Store scorecard');
  if (await report('share-d')) await setAccess('share-d', [OWNER]);      // an earlier test opened it to everyone
  assert.equal((await post('/_access_request', { note: 'Store scorecard, please' }, NEW)).status, 200);
  assert.ok((await call('/_cockpit', { as: NEW })).json.asked.at);
  assert.ok((await call('/_cockpit')).json.asks.some((x) => x.email === NEW && x.id === ''));
  assert.equal((await post('/_access_request/answer', { email: NEW, id: '', report: 'ask-b', allow: true }, 'lead@example.com')).status, 403, 'an owner is not an admin');
  assert.equal((await post('/_access_request/answer', { email: NEW, id: '', allow: true })).status, 422, 'which report?');
  assert.equal((await post('/_access_request/answer', { email: NEW, id: '', report: 'ask-b', allow: true })).status, 200);
  assert.ok(await report('ask-b', NEW));
  const snap = (await call('/_cockpit')).json; assert.equal(snap.asks.some((x) => x.email === NEW), false);
  // Access given another way also ends the request.
  const SIDE = 'side.door@example.com';
  assert.equal((await post('/_access_request', { id: 'ask-b' }, SIDE)).status, 200);
  await setAccess('ask-b', [OWNER, { kieu: 'nguoi', id: SIDE, vai: 'xem', den: '' }]);
  assert.equal((await call('/_cockpit')).json.asks.some((x) => x.email === SIDE), false);
});
