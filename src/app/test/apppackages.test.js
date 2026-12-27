'use strict';
// An app sent as a package (reports/appspec.js): what spec.json may say, an app without queries from draft to reader and back,
// and that what a person chose in Dixi is not undone by the next version.
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { freePort } = require('./lib/port.js');
const AS = require('../reports/appspec.js');
const { ICONS, COLORS } = require('../lib/appicons.js');

const APP = path.join(__dirname, '..'), SECRET = 'test-proxy-secret-apps-' + process.pid, ADMIN = 'admin@example.com', READER = 'reader@example.com';
let PORT = 0, child = null, work = '', logs = '';
async function call(p, { as = ADMIN, body } = {}) {
  const r = await fetch(`http://127.0.0.1:${PORT}${p}`, { method: body === undefined ? 'GET' : 'POST', body: body === undefined ? undefined : JSON.stringify(body), redirect: 'manual',
    headers: { 'x-dixi-proxy-secret': SECRET, 'x-remote-user': as, 'content-type': 'application/json' } });
  const text = await r.text(); let json = null; try { json = JSON.parse(text); } catch { /* a page */ }
  return { status: r.status, text, json };
}
const post = (p, body, as) => call(p, { body, as });
const until = async (what, fn) => { for (let i = 0; i < 300; i++) { const v = await fn(); if (v) return v; await new Promise((r) => setTimeout(r, 100)); } throw new Error(`timed out: ${what}\n${logs.slice(-2500)}`); };
const row = async (id, as) => ((await call('/_cockpit', { as })).json.reports || []).find((x) => x.id === id) || null;
const page = (text) => `<!DOCTYPE html><html><head><title>t</title></head><body><h1>${text}</h1></body></html>`;
const pack = (spec, html) => `===== FILE: spec.json =====\n${JSON.stringify(spec)}\n===== FILE: builder/app.html =====\n${html}\n===== END =====`;
const LOAN = { title: 'Loan calculator', type: 'app', icon: 'calculator', color: 'teal', queries: [], builder: 'builder/app.html' };
/** Send a version and wait until its preview is built. */
async function send(spec, html, first) {
  const r = await post('/_ai/paste', Object.assign({ text: pack(spec, html), note: 'monthly payments for the shop managers' }, first ? { code: 'loan', title: 'Loan calculator' } : { report: 'loan' }));
  assert.equal(r.status, 200, r.text);
  const s = await until('preview', async () => { const j = (await call('/_ai/status?report=loan')).json; return j && j.preview && ['san-sang', 'loi'].includes(j.preview.phase) && j.preview; });
  assert.equal(s.phase, 'san-sang', JSON.stringify(s)); return r.json.version;
}
async function publish() {
  const x = (await call('/_draft_review?id=loan')).json, r = await post('/_pkg_activate', { id: 'loan', v: x.seen.v, base: x.seen.base });
  assert.equal(r.status, 200, r.text);
}

test('spec.json: the type, the icon, the color, and when a package may have no queries', () => {
  const html = [{ path: 'spec.json' }, { path: 'builder/app.html' }], Q = [{ label: 'main' }], bad = (spec, files = html) => AS.check(spec, files);
  assert.equal(bad(LOAN), null); assert.equal(bad({ queries: Q }), null); assert.equal(bad({ type: 'report', queries: Q }), null); assert.equal(bad({ type: 'app', queries: Q, page: {}, period: {} }), null, 'an app may have data');
  assert.match(bad({ type: 'tool', queries: Q }), /"report" or "app"/);
  assert.match(bad({ icon: 'dice', queries: Q }), /only for an app/);
  for (const icon of ['rocket', 'constructor', '<svg>', 1]) assert.match(bad({ ...LOAN, icon }), /"icon" is one of calculator/);
  assert.match(bad({ ...LOAN, color: '#fff' }), /"color" is one of blue/);
  for (const spec of [{ queries: [] }, { type: 'report', queries: [] }, { type: 'app' }, { type: 'app', queries: {} }, { type: 'app', queries: Array(11).fill({}) }]) assert.match(bad(spec), /1–10 queries/, JSON.stringify(spec));
  for (const k of ['page', 'model', 'rls', 'log', 'period', 'suggest']) assert.match(bad({ ...LOAN, [k]: {} }), new RegExp(`"${k}" needs data`));
  assert.match(bad(LOAN, [{ path: 'spec.json' }]), /needs its page/); assert.match(bad({ ...LOAN, builder: undefined }), /name the page of the app/); assert.match(bad(LOAN, html.concat({ path: 'queries/main.sql' })), /lists no query/);
  for (const name of [...Object.keys(ICONS), ...Object.keys(COLORS)]) assert.ok(AS.GUIDE.includes(name), `the guide for an AI names ${name}`);
});

test.before(async () => {
  work = fs.mkdtempSync(path.join(os.tmpdir(), 'dixi-apps-')); PORT = await freePort();
  child = spawn(process.execPath, ['-r', './dixi-auth.js', 'server.js'], { cwd: APP, stdio: ['ignore', 'pipe', 'pipe'],
    env: Object.assign({}, process.env, { PORT: String(PORT), DIXI_BIND: '127.0.0.1', WORK_DIR: work, DATA_DIR: path.join(work, '_data'), DIXI_PROXY_SECRET: SECRET, ADMIN_EMAILS: ADMIN,
      DIXI_SECRET_KEY: 'k'.repeat(44), NODE_ENV: 'test', REBUILD_AT: '23:59' }) });
  child.stdout.on('data', (b) => { logs += b; }); child.stderr.on('data', (b) => { logs += b; });
  await until('start', async () => { try { return (await fetch(`http://127.0.0.1:${PORT}/healthz`)).ok; } catch { if (child.exitCode !== null) throw new Error(logs.slice(-3000)); return false; } });
});
test.after(() => { if (child) child.kill(); try { fs.rmSync(work, { recursive: true, force: true }); } catch { /* ignore */ } });

test('«Build with AI» writes a brief for an app, and refuses what is not one', async () => {
  const b = (await post('/_ai/brief', { app: true, title: 'Loan calculator', want: 'The monthly payment of a loan' })).json;
  assert.equal(b.code, 'loan-calculator'); assert.match(b.brief, /# Build a Dixi app: Loan calculator/); assert.match(b.brief, /"queries": \[\]/); assert.match(b.brief, /===== FILE: builder\/app\.html =====/);
  assert.doesNotMatch(b.brief, /SELECT|queries\/main\.sql|ingestInlineGz\(list\)/);
  assert.equal((await post('/_ai/brief', { app: true, title: 'x', want: 'The monthly payment of a loan' })).status, 422);
  const no = await post('/_ai/paste', { code: 'empty', title: 'Empty', note: 'a report without data', text: pack({ title: 'Empty', queries: [] }, page('x')) });
  assert.equal(no.status, 422); assert.match(no.text, /Only an app may have none/);
  const lib = await post('/_ai/paste', { code: 'lib', title: 'Library', note: 'a script from elsewhere', text: pack(LOAN, page('x<script src="https://cdn.example.com/x.js"></script>')) });
  assert.equal(lib.status, 422); assert.match(lib.text, /self-contained/);
});

test('an app without queries: draft, review, published, opened; nothing about data or a schedule', async () => {
  await send(LOAN, page('First'), true);
  const d = await row('loan-preview'); assert.deepEqual([d.type, d.icon, d.color, d.data, d.age], ['app', 'calculator', 'teal', 'none', null], 'the draft looks like what it will be');
  assert.equal(await row('loan'), null, 'an AI or a person sends a draft, never more');
  const x = (await call('/_draft_review?id=loan')).json; assert.equal(x.noData, true); assert.deepEqual(x.reads, []);
  const plan = (await call('/_publish_plan?id=loan')).json; assert.equal(plan.starts, null, 'no refresh time to choose'); assert.equal(plan.applies, false);
  await publish();
  const r = await row('loan'); assert.deepEqual([r.type, r.icon, r.color, r.data, r.age, r.next], ['app', 'calculator', 'teal', 'none', null, null]); assert.equal(r.sched.enabled, false);
  const html = await until('the page', async () => { const p = await call('/r/loan'); return p.status === 200 && /First/.test(p.text) && p.text; });
  assert.doesNotMatch(html, /__INLINE_FILES_GZ__ = |Loading report…/); assert.match(html, /page-check/, '«Build with AI» can still try the page');
  assert.equal((await call('/_export/xlsx?id=loan')).status, 422);
});

test('without data it cannot be made a report', async () => {
  const r = await post('/_item', { id: 'loan', type: 'report' }); assert.equal(r.status, 422); assert.match(r.text, /no queries/); assert.equal((await row('loan')).type, 'app');
});

test('what a person chose stays when the next version says the same as before; what the version changes counts; going back too', async () => {
  assert.equal((await post('/_item', { id: 'loan', color: 'red' })).status, 200);
  await send(LOAN, page('Second'));
  const x = (await call('/_draft_review?id=loan')).json; assert.equal(x.isNew, false); assert.ok(x.changes.length && !x.changes.some((c) => ['type', 'icon', 'other'].includes(c.kind)), JSON.stringify(x.changes)); assert.match(x.numbers.none, /no data source/);
  assert.equal((await row('loan-preview')).color, 'red');
  await publish(); assert.equal((await row('loan')).color, 'red'); assert.equal((await row('loan')).icon, 'calculator');
  await send({ ...LOAN, icon: 'percent' }, page('Third'));
  const y = (await call('/_draft_review?id=loan')).json; assert.deepEqual(y.changes.filter((c) => c.kind === 'icon').map((c) => c.level), ['one'], 'a look, not a number');
  assert.equal((await row('loan-preview')).icon, 'percent'); assert.equal((await row('loan')).icon, 'calculator', 'not before it is published');
  await publish(); assert.deepEqual([(await row('loan')).icon, (await row('loan')).color], ['percent', 'red']);
  assert.equal((await post('/_version_activate', { id: 'loan', v: 'v1' })).status, 200); assert.equal((await row('loan')).icon, 'calculator');
  await until('the page of v1 again', async () => /First/.test((await call('/r/loan')).text));
});

test('an app with a query is refreshed like a report', async () => {
  const text = pack({ title: 'Loan calculator', type: 'app', icon: 'calculator', color: 'teal', builder: 'builder/app.html', queries: [{ label: 'main', connection: 'dixi', file: 'queries/main.sql' }], period: { window: 'state' } },
    '<!DOCTYPE html><html><head><title>t</title></head><body><script>async function ingestInlineGz(list){}</script></body></html>').replace('===== FILE: builder', '===== FILE: queries/main.sql =====\nSELECT 1 AS rate\n===== FILE: builder');
  const r = await post('/_ai/paste', { report: 'loan', text, note: 'the rate now comes from a table' }); assert.equal(r.status, 200, r.text);
  await until('preview', async () => { const j = (await call('/_ai/status?report=loan')).json; return j && j.preview && ['san-sang', 'loi'].includes(j.preview.phase); });
  const x = (await call('/_draft_review?id=loan')).json; assert.equal(x.noData, undefined); assert.ok(x.changes.some((c) => c.kind === 'query-added'));
  assert.equal((await row('loan-preview')).type, 'app');
  const plan = (await call('/_publish_plan?id=loan')).json; assert.equal(plan.starts.on, 'daily', 'it starts refreshing with this publish, so the person is asked when');
  const p = await post('/_pkg_activate', { id: 'loan', v: x.seen.v, base: x.seen.base, periodOk: true, schedule: { on: true, time: '05:30' } }); assert.equal(p.status, 200, p.text);
  const r2 = await row('loan'); assert.deepEqual([r2.type, r2.data, r2.icon], ['app', 'scheduled', 'calculator']);
});

test('a connected AI: the guide explains apps, create_report takes one as a draft, list_reports says which is which', async () => {
  const { token } = (await post('/_mcp_tokens', { name: 'test', scope: 'edit', days: 7 })).json; assert.ok(token);
  const tool = async (name, args) => {
    const r = await fetch(`http://127.0.0.1:${PORT}/mcp`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) });
    const j = await r.json(); assert.ok(j.result, JSON.stringify(j)); return { bad: !!j.result.isError, text: j.result.content.map((c) => c.text).join('\n') };
  };
  const guide = JSON.parse((await tool('get_authoring_guide', {})).text).guide; assert.match(guide, /## Reports and apps/); assert.match(guide, /"queries": \[\] when it needs no data/); assert.doesNotMatch(guide, /\$\{/);
  const files = (spec) => [{ path: 'spec.json', content: JSON.stringify(spec) }, { path: 'builder/app.html', content: page('Quiz') }];
  const make = (spec) => tool('create_report', { code: 'quiz', title: 'Training quiz', note: 'a quiz for the training day', files: files(spec) });
  const quiz = { title: 'Training quiz', type: 'app', icon: 'idea', queries: [], builder: 'builder/app.html' };
  const no = await make({ ...quiz, type: 'report', icon: undefined }); assert.ok(no.bad); assert.match(no.text, /Only an app may have none/);
  const yes = await make(quiz); assert.ok(!yes.bad, yes.text);
  await until('its preview', async () => ((await row('quiz-preview')) || {}).phase === 'san-sang'); assert.equal((await row('quiz-preview')).icon, 'idea'); assert.equal(await row('quiz'), null);
  const list = (await tool('list_reports', {})).text; assert.match(list, /"type":\s*"app"/); assert.match(list, /"data":\s*"scheduled"/);
  assert.equal((await call('/_cockpit', { as: READER })).json.reports.length, 0, 'nobody else sees an app until it is shared');
});
