// Data entry: one page for data people send in, by file or by form (it was two pages, Uploads and Forms).
// What must hold: one menu item, both ways write into the same table, old addresses still open the page, and a
// person who only fills in a form is never offered the upload, the data or the settings.
//
//   cd app && node --test test/entry.test.js
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');

const APP = path.join(__dirname, '..');
const SECRET = 'test-proxy-secret-entry-' + process.pid;
const ADMIN = 'admin@example.com', UP = 'uploader@example.com', FILL = 'filler@example.com', GUEST = 'guest';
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
const tools = async (as) => (await call('/_cockpit', { as })).json.env.tools;
const item = async (code, as) => (await call('/_datasets', { as })).json.items.find((x) => x.code === code);

test.before(async () => {
  work = fs.mkdtempSync(path.join(os.tmpdir(), 'dixi-entry-'));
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
    try { const r = await fetch(`http://127.0.0.1:${PORT}/healthz`); if (r.ok) break; } catch (e) { /* not up yet */ }
    if (child.exitCode !== null) throw new Error('Dixi did not start:\n' + logs.slice(-3000));
    await new Promise((r) => setTimeout(r, 100));
  }
});
test.after(() => { if (child) child.kill(); try { fs.rmSync(work, { recursive: true, force: true }); } catch (e) { /* busy */ } });

test('menu: admins always have Data entry; other people only when there is something for them', async () => {
  assert.deepEqual(await tools(ADMIN).then((t) => [t.entry, t.entryCount]), [true, 0]);
  assert.equal((await tools(FILL)).entry, false);
  assert.equal((await tools(GUEST)).entry, false);
  const s = await post('/_datasets/save', { isNew: true, code: 'visits', name: 'Store visits', mode: 'append',
    columns: [{ name: 'Store', type: 'STRING', required: true }, { name: 'Score', type: 'INTEGER', min: 1, max: 5 }],
    uploaders: [{ kieu: 'email', id: UP }] });
  assert.equal(s.status, 200, s.text);
  assert.deepEqual(await tools(UP).then((t) => [t.entry, t.entryCount]), [true, 1]);
  assert.equal((await tools(FILL)).entry, false, 'no form yet: nothing for the filler');
});

test('page: one page, also at the two old addresses; guests are refused; its script parses', async () => {
  const e = await call('/entry');
  assert.equal(e.status, 200);
  assert.match(e.text, /<h1 id="fH">Data entry<\/h1>/);
  for (const p of ['/portal', '/forms']) assert.equal((await call(p)).text, e.text, p);
  assert.equal((await call('/entry', { as: GUEST })).status, 403);
  const js = e.text.slice(e.text.lastIndexOf('<script>') + 8, e.text.lastIndexOf('</script>'));
  assert.doesNotThrow(() => new Function(js));
  // Every element the script looks up by id exists in the page.
  const thieu = [...new Set([...js.matchAll(/\$\('#([A-Za-z]+)'\)/g)].map((m) => m[1]))].filter((id) => !e.text.includes(`id="${id}"`));
  assert.deepEqual(thieu, []);
  const ck = (await call('/')).text;
  assert.match(ck, /navBtn\('entry', 'form', 'Data entry'/);
  assert.match(ck, /'#portal': 'entry', '#forms': 'entry'/, 'old bookmarks open the new page');
  assert.doesNotMatch(ck, /data-view="(portal|forms)"/);
});

test('both ways in write to the same table, and the history shows both', async () => {
  const f = await post('/_datasets/form/save', { code: 'visits', title: 'Store visit check', intro: '', enabled: true, audience: 'all', destination: 'portal', sections: [],
    questions: [{ id: 'q1', column: 'Store', label: 'Which store?', type: 'text', required: true }, { id: 'q2', column: 'Score', label: 'Score', type: 'rating', required: false, scale: { min: 1, max: 5 } }] });
  assert.equal(f.status, 200, f.text);
  const c = await post('/_datasets/check', { code: 'visits', fileName: 'v.csv', b64: Buffer.from('Store,Score\nS1,4\nS2,5\n').toString('base64') }, UP);
  assert.equal(c.json.ok, true, c.text);
  assert.equal((await post('/_datasets/commit', { token: c.json.token }, UP)).status, 200);
  const r = await post('/_datasets/row', { code: 'visits', values: { Store: 'S3', Score: '3' } }, FILL);
  assert.equal(r.json.ok, true, r.text);
  const rows = (await call('/_datasets/rows?code=visits')).json;
  assert.equal(rows.total, 3);
  assert.deepEqual(rows.rows.map((x) => x._source).sort(), ['form', 'upload', 'upload']);
  const h = (await call('/_datasets/history?code=visits')).json.items.map((x) => x.source).sort();
  assert.deepEqual(h, ['form', 'upload']);
  // «Updated …» on the card: the last change by file or form; a rejected file is not a change.
  const bad = await post('/_datasets/check', { code: 'visits', fileName: 'bad.csv', b64: Buffer.from('Store,Score\nS9,99\n').toString('base64') }, UP);
  assert.equal(bad.json.ok, false);
  const last = (await item('visits')).last;
  assert.deepEqual([last.by, last.status], [FILL, 'SUCCESS']);
  // «Recent» / «Your last entry»: each person sees their own last time, not someone else's.
  assert.ok((await item('visits', UP)).myLast); assert.ok((await item('visits', FILL)).myLast);
  assert.equal((await item('visits')).myLast, null);
});

test('a person who only fills in the form gets the form, and nothing else', async () => {
  assert.deepEqual(await tools(FILL).then((t) => [t.entry, t.entryCount]), [true, 1]);
  const t = await item('visits', FILL);
  assert.equal(t.canFill, true); assert.equal(t.canUpload, false);
  assert.equal(t.rowCount, undefined); assert.equal(t.last, undefined);
  for (const p of ['rows', 'export', 'template', 'links']) assert.equal((await call(`/_datasets/${p}?code=visits`, { as: FILL })).status, 404, p);
  assert.deepEqual((await call('/_datasets/history', { as: FILL })).json.items, []);
  assert.equal((await post('/_datasets/save', { code: 'visits', name: 'x', columns: [{ name: 'a' }] }, FILL)).status, 403);
});

test('a form added to a table that already has rows keeps its column types and rules', async () => {
  const s = await post('/_datasets/save', { isNew: true, code: 'targets', name: 'Store targets', mode: 'append',
    columns: [{ name: 'Store', type: 'STRING', regex: '^S\\d+$', maxLength: 10 }, { name: 'Target', type: 'INTEGER', min: 0, max: 1000 }, { name: 'Rate', type: 'NUMBER' }] });
  assert.equal(s.status, 200, s.text);
  const c = await post('/_datasets/check', { code: 'targets', fileName: 't.csv', b64: Buffer.from('Store,Target,Rate\nS1,100,0.5\n').toString('base64') });
  assert.equal((await post('/_datasets/commit', { token: c.json.token })).status, 200);
  const truoc = await item('targets');
  // What the builder sends: the questions proposed from the columns, unchanged.
  const f = await post('/_datasets/form/save', { code: 'targets', title: 'Targets', enabled: true, audience: 'all', destination: 'portal', sections: [], questions: truoc.form.questions });
  assert.equal(f.status, 200, f.text);
  const rut = (t) => t.columns.map((x) => [x.name, x.type, x.min, x.max, x.regex]);
  assert.deepEqual(rut(await item('targets')), rut(truoc));
  assert.equal((await item('targets')).columns[0].maxLength, 10);
  const dien = (Store, Target) => post('/_datasets/row', { code: 'targets', values: { Store, Target, Rate: '1.5' } }, FILL);
  assert.equal((await dien('S2', '120')).json.ok, true);
  for (const [a, b] of [['X2', '120'], ['S2', '1.5'], ['S2', '2000']]) assert.notEqual((await dien(a, b)).json.ok, true, a + ' ' + b);
});

test('a removed question stays removed, its answers stay in the table, and it can be put back', async () => {
  const q = (id, label, type, more) => Object.assign({ id, label, type, required: true }, more);
  const luu = (code, questions) => post('/_datasets/form/save', { code, title: 'Stock check', enabled: true, audience: 'all', destination: 'portal', sections: [], questions });
  const a = await luu(undefined, [q('q1', 'Store', 'text', { keep: true }), q('q2', 'Items', 'number'), q('q3', 'Notes', 'paragraph')]);
  assert.equal(a.status, 200, a.text);
  const code = a.json.code;
  const dien = (values) => post('/_datasets/row', { code, values }, FILL);
  assert.equal((await dien({ Store: 'S1', Items: '5', Notes: 'old note' })).json.ok, true);
  let t = await item(code);
  assert.equal(t.form.first, true, 'made from questions');
  assert.deepEqual(t.form.questions.map((x) => [x.column, x.keep]), [['Store', true], ['Items', false], ['Notes', false]]);

  assert.equal((await luu(code, t.form.questions.slice(0, 2))).status, 200);
  t = await item(code);
  assert.deepEqual(t.form.questions.map((x) => x.column), ['Store', 'Items']);
  assert.deepEqual(t.form.unused.map((x) => x.column), ['Notes']);
  assert.equal(t.form.first, true);
  assert.equal((await item(code, FILL)).form.unused, undefined, 'only admins see what was left out');
  assert.equal((await dien({ Store: 'S2', Items: '6' })).json.ok, true, 'not asked, not required');
  const rows = (await call('/_datasets/rows?code=' + code)).json;
  assert.deepEqual(rows.rows.map((r) => r.Notes).sort(), ['old note', null].sort());

  // Saving Settings does not bring it back; a column added there is asked.
  assert.equal((await post('/_datasets/save', { code, name: t.name, mode: 'append', columns: t.columns.concat([{ name: 'Shelf', type: 'STRING' }]) })).status, 200);
  t = await item(code);
  assert.deepEqual(t.form.questions.map((x) => x.column), ['Store', 'Items', 'Shelf']);

  assert.equal((await luu(code, t.form.questions.concat(t.form.unused))).status, 200);
  t = await item(code);
  assert.deepEqual(t.form.questions.map((x) => x.column), ['Store', 'Items', 'Shelf', 'Notes']);
  assert.deepEqual(t.form.unused, []);
});

test('the question of a unique key cannot be removed: every entry would have the same empty key', async () => {
  assert.equal((await post('/_datasets/save', { isNew: true, code: 'assets', name: 'Assets', mode: 'append',
    columns: [{ name: 'Tag', type: 'STRING', key: true, required: true }, { name: 'Room', type: 'STRING' }] })).status, 200);
  const t = await item('assets');
  const r = await post('/_datasets/form/save', { code: 'assets', title: 'Assets', enabled: true, questions: t.form.questions.slice(1) });
  assert.equal(r.status, 400); assert.match(r.json.error, /"Tag" is the unique key/);
});

test('settings keep the form; Replace closes it, because each upload would remove the entries', async () => {
  const t = await item('visits');
  const luu = (mode) => post('/_datasets/save', { code: 'visits', name: 'Store visits', mode, columns: t.columns, uploaders: t.uploaders });
  assert.equal((await luu('append')).status, 200);
  assert.equal((await item('visits')).form.enabled, true);
  assert.equal((await luu('replace')).status, 200);
  assert.equal((await item('visits')).form.enabled, false);
  assert.equal((await item('visits', FILL)), undefined);
  const r = await post('/_datasets/form/save', { code: 'visits', title: 'x', enabled: true, questions: [{ id: 'q1', label: 'a', type: 'text' }] });
  assert.equal(r.status, 400); assert.match(r.json.error, /Append/);
});
