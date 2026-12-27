'use strict';
// A draft before it is published: the summary (what changes, which numbers move), who may see it, and who has to approve it.
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const crypto = require('node:crypto'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), zlib = require('node:zlib');
const { freePort } = require('./lib/port.js');
const APP = path.join(__dirname, '..'), SECRET = 's' + process.pid;
const ADMIN = 'admin@example.com', OTHER = 'second@example.com', OWNER = 'owner@example.com', EDITOR = 'editor@example.com', VIEWER = 'viewer@example.com';
let PORT, child, work, logs = '';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function call(p, { as = ADMIN, method = 'GET', body, raw, headers } = {}) {
  const r = await fetch(`http://127.0.0.1:${PORT}${p}`, { method, body: raw || (body === undefined ? undefined : JSON.stringify(body)),
    headers: Object.assign(headers || { 'x-dixi-proxy-secret': SECRET, 'x-remote-user': as }, body === undefined ? {} : { 'content-type': 'application/json' }) });
  const text = await r.text(); let json = null; try { json = JSON.parse(text); } catch { /* not JSON */ }
  return { status: r.status, text, json };
}
const post = (p, body, as) => call(p, { method: 'POST', body, as });
const ok = (r) => { assert.equal(r.status, 200, r.text.slice(0, 500)); return r.json; };
const SPEC = { title: 'Sales', queries: [{ label: 'main', connection: 'dixi', file: 'queries/main.sql', time: 'month' }],
  model: { columns: { region: { label: 'Region', use: 'filter' } }, metrics: [{ id: 'revenue', name: 'Revenue', formula: 'SUM([amount])' }, { id: 'share', name: 'Share of cost', formula: 'SUM([cost]) / SUM([amount])', format: 'pct' }] },
  page: { filters: ['region'], blocks: [{ chart: 'kpi', metric: 'revenue', query: 'main' }, { chart: 'table', metrics: ['revenue', 'share'], query: 'main', by: ['region'] }] } };
/** The package, changed by `f`. */
function pkg(f) {
  const s = structuredClone(SPEC), o = { sql: 'SELECT month, region, SUM(amount) AS amount, SUM(cost) AS cost FROM sales GROUP BY month, region' };
  if (f) f(s, o);
  return [{ path: 'spec.json', content: JSON.stringify(s) }, { path: 'queries/main.sql', content: o.sql }];
}
const TWICE = (s, o) => { o.sql = o.sql.replace('SUM(amount)', 'SUM(amount) * 2'); };
const TITLE = (s) => { s.page.blocks[0].title = `Card ${s.title}`; };
async function phase(id) {
  let ph = ''; for (let i = 0; i < 600 && !['san-sang', 'loi'].includes(ph); i++) { await sleep(50); ph = ((await call('/_status')).json[id] || {}).phase || ''; }
  assert.equal(ph, 'san-sang', logs.slice(-1500));
}
async function draft(f, as, id = 'sales', wait = true) {
  const raw = Buffer.from(JSON.stringify({ title: 'Sales', note: 'Returned orders no longer count.', files: pkg(f) }));
  const r = ok(await call(`/_upload_pkg?id=${id}&seq=1&total=1&sha256=${crypto.createHash('sha256').update(raw).digest('hex')}`, { method: 'POST', raw: zlib.gzipSync(raw), as }));
  if (wait) await phase(`${id}-preview`);
  return r.version;
}
const review = async (as, id = 'sales') => ok(await call(`/_draft_review?id=${id}`, { as }));
const publish = async (as, more, id = 'sales') => post('/_pkg_activate', Object.assign({ id, periodOk: true, joinsOk: true }, (await review(as, id)).seen, more), as);
const approve = async (as, seen) => post('/_pkg_approve', Object.assign({ id: 'sales' }, seen || (await review(as)).seen), as);
const approvals = (on) => post('/_approvals', { on }).then(ok);
const report = async (id, as) => (await call('/_cockpit', { as })).json.reports.find((x) => x.id === id);
async function data(csv) {
  const c = ok(await post('/_datasets/check', { code: 'sales', fileName: 'a.csv', b64: Buffer.from(csv).toString('base64') })); ok(await post('/_datasets/commit', { token: c.token }));
}

test.before(async () => {
  work = fs.mkdtempSync(path.join(os.tmpdir(), 'dixi-review-')); PORT = await freePort();
  child = spawn(process.execPath, ['-r', './dixi-auth.js', 'server.js'], { cwd: APP, stdio: ['ignore', 'pipe', 'pipe'],
    env: Object.assign({}, process.env, { PORT: String(PORT), DIXI_BIND: '127.0.0.1', WORK_DIR: work, DATA_DIR: path.join(work, '_data'), DIXI_PROXY_SECRET: SECRET, ADMIN_EMAILS: `${ADMIN},${OTHER}`,
      DIXI_SECRET_KEY: 'k'.repeat(44), NODE_ENV: 'test', DIXI_WORK_MEM_MB: '700' }) });      // the room of a server with 1 GB
  child.stdout.on('data', (b) => { logs += b; }); child.stderr.on('data', (b) => { logs += b; });
  for (let i = 0; ; i++) { try { if ((await call('/_cockpit')).status === 200) break; } catch { /* not up yet */ } if (i > 600) throw new Error('Dixi did not start:\n' + logs.slice(-3000)); await sleep(100); }
  ok(await post('/_datasets/save', { isNew: true, code: 'sales', name: 'sales', mode: 'replace', columns: [{ name: 'month', type: 'DATE' }, { name: 'region', type: 'TEXT' }, { name: 'amount', type: 'NUMBER' }, { name: 'cost', type: 'NUMBER' }] }));
  await data('month,region,amount,cost\n2026-10-01,North,10,4\n2026-10-01,South,5,1\n2026-11-01,North,20,8\n2026-11-01,South,10,2\n');
  await approvals(true);                                                       // a new report needs one person, also with approvals on
  await draft(); const r = await review(); assert.deepEqual([r.isNew, r.level, r.approval.needed], [true, 'one', false]); assert.match(r.numbers.none, /new/);
  ok(await publish(ADMIN)); await phase('sales'); await approvals(false);
  const x = await report('sales');
  ok(await post('/_grants', { id: 'sales', ds: x.quyen.filter((g) => g.id !== ADMIN).concat([[OWNER, 'chu'], [EDITOR, 'sua'], [VIEWER, 'xem']].map(([id, vai]) => ({ kieu: 'nguoi', id, vai, den: '' }))), v: x.quyenV }));
});
test.after(() => { if (child) child.kill('SIGKILL'); try { fs.rmSync(work, { recursive: true, force: true }); } catch { /* ignore */ } });

test('the summary: why, what, and the numbers of both versions; approvals are off by default', async () => {
  await draft(TWICE);
  const x = await review(EDITOR);
  assert.equal(x.why, 'Returned orders no longer count.'); assert.deepEqual([x.level, x.changes.map((c) => c.kind)], ['second', ['source']]);
  const rev = x.numbers.rows.find((n) => n.name === 'Revenue'), share = x.numbers.rows.find((n) => n.name === 'Share of cost');
  assert.deepEqual([rev.period, rev.from, rev.to, rev.change, rev.largest.name], ['1 Nov 2026', '30', '60', '+100.0%', 'North'].map((v, i) => (i ? v : rev.period)));
  assert.match(rev.period, /Nov 2026/); assert.deepEqual([share.from, share.to], ['33.3%', '16.7%']); assert.deepEqual(x.numbers.other, []);
  assert.deepEqual([x.approval.on, x.approval.needed], [false, false]);
  assert.equal((await call('/_draft_review?id=sales', { as: VIEWER })).status, 403);
  assert.equal((await post('/_pkg_approve', { id: 'sales', ...x.seen }, OWNER)).status, 409, 'nothing to approve while the setting is off');
});

test('a newer draft while the dialog is open: Publish is refused', async () => {
  const seen = (await review()).seen; await draft(TWICE);
  const no = await post('/_pkg_activate', Object.assign({ id: 'sales', periodOk: true }, seen)); assert.equal(no.status, 409); assert.equal(no.json.moved, true);
  ok(await publish(ADMIN)); await phase('sales');                              // off: one admin publishes what they sent, as before
  const d = ok(await call('/_reportsources/diff?id=sales&v=v3', { as: OWNER }));
  assert.deepEqual([d.review.sent, d.review.approved, d.review.by, d.review.level], ['admin', '', 'admin', 'second']); assert.ok(d.review.numbers.rows.length);
  assert.deepEqual([d.to, d.changes.map((c) => c.kind)], ['v1', ['source']], 'compared with what readers had, not with v2, a draft that was never published');
  const line = (await report('sales', EDITOR)).versions.items.find((v) => v.v === 'v3'); assert.equal(line.review.by, ADMIN); assert.equal(line.review.numbers, undefined, 'the list carries no figures');
});

test('the source moved, the calculation did not: kept apart, with both times', async () => {
  await data('month,region,amount,cost\n2026-10-01,North,10,4\n2026-10-01,South,5,1\n2026-11-01,North,21,8\n2026-11-01,South,10,2\n');
  await sleep(1100);   // read times are kept to the second: the draft must be read in a later one
  await draft((s, o) => { TWICE(s, o); TITLE(s); });
  const n = (await review()).numbers; assert.deepEqual(n.rows, []); assert.ok(n.other.some((x) => x.name === 'Revenue' && x.from === '60' && x.to === '62')); assert.ok(n.readAt[1] > n.readAt[0]);
});

test('with approvals on: appearance needs one person, numbers need somebody other than the sender', async () => {
  const s = await approvals(true); assert.equal(s.log[0].by, ADMIN); assert.deepEqual(s.alone, []);
  assert.equal((await post('/_approvals', { on: false }, OWNER)).status, 403);
  assert.deepEqual([(await review()).level, (await review()).approval.needed], ['one', false]); ok(await publish(ADMIN)); await phase('sales');
  await draft();
  const mine = await review(ADMIN); assert.deepEqual([mine.approval.needed, mine.approval.mine, mine.approval.mayApprove], [true, true, false]); assert.deepEqual(mine.approval.who.sort(), ['owner', 'second']);
  let no = await publish(ADMIN); assert.equal(no.status, 403); assert.match(no.json.error, /Someone other than you must approve this: /);
  assert.equal((await approve(ADMIN)).status, 403); assert.equal((await approve(EDITOR)).status, 403);
  assert.equal((await post('/_pkg_activate', { id: 'sales', periodOk: true }, OTHER)).status, 409, 'a page that does not say what it showed');
  assert.equal((await report('sales-preview', OWNER)).approval, 'you'); assert.equal((await report('sales-preview', EDITOR)).approval, 'other');
  ok(await approve(OWNER)); assert.equal((await publish(OWNER)).status, 403, 'the owner approves, and cannot publish');
  assert.equal((await review(ADMIN)).approval.ok.by, 'owner');
  ok(await publish(ADMIN)); await phase('sales');
  const line = (await report('sales')).versions.items[1].review; assert.deepEqual([line.sent, line.approved, line.by], [ADMIN, OWNER, ADMIN]);
});

test('an approval ends with a new draft and with a new published version', async () => {
  await draft(TWICE); const seen = (await review(OWNER)).seen; ok(await approve(OWNER)); await draft(TWICE);
  assert.equal((await approve(OWNER, seen)).status, 409); assert.equal((await publish(ADMIN)).status, 403);
  ok(await approve(OWNER));
  ok(await post('/_version_activate', { id: 'sales', v: 'v1' }, EDITOR));      // back to a published version: one person
  const x = await review(ADMIN); assert.equal(x.base, 'v1'); assert.equal(x.approval.ok, null); assert.equal((await publish(ADMIN)).status, 403);
  ok(await publish(OTHER)); await phase('sales');                              // approve and publish in one step
  assert.equal((await report('sales')).versions.items[1].review.approved, OTHER);
});

test('changes requested: blocked until a new version, and the reason reaches the assistant', async () => {
  const t = ok(await post('/_mcp_tokens', { name: 'test', scope: 'edit', days: 1 })), token = t.token;
  const tool = async (name, args) => { const r = await call('/mcp', { method: 'POST', headers: { authorization: `Bearer ${token}`, accept: 'application/json, text/event-stream' }, body: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } } }); const m = /\{"jsonrpc".*\}/s.exec(r.text); assert.ok(m, r.text.slice(0, 300)); const c = JSON.parse(m[0]).result; return { error: !!c.isError, text: c.content.map((x) => x.text).join('') }; };
  const files = pkg();
  const short = await tool('propose_change', { report: 'sales', files, note: 'x' }); assert.ok(short.error); assert.match(short.text, /at least 10 characters/);
  const sent = await tool('propose_change', { report: 'sales', files, note: 'Finance wants single amounts again' }); assert.equal(sent.error, false, sent.text); await phase('sales-preview');
  const x = await review(ADMIN); assert.deepEqual([x.ai, x.why, x.sender, x.approval.mine], [true, 'Finance wants single amounts again', 'admin', true], 'the person behind the token is the sender');
  assert.equal((await publish(ADMIN)).status, 403);
  let st = JSON.parse((await tool('get_build_status', { report: 'sales' })).text).draft_review;
  assert.equal(st.approval.state, 'needs a second person'); assert.ok(st.changes[0].can_alter_numbers); assert.ok(st.numbers.changed.some((n) => n.number === 'Revenue'));
  assert.equal((await post('/_pkg_request_changes', { id: 'sales', ...x.seen, reason: '' }, OWNER)).status, 422);
  ok(await post('/_pkg_request_changes', { id: 'sales', ...x.seen, reason: 'Keep the double amounts for October.' }, OWNER));
  st = JSON.parse((await tool('get_build_status', { report: 'sales' })).text).draft_review; assert.deepEqual([st.approval.state, st.approval.reason], ['changes requested', 'Keep the double amounts for October.']);
  const no = await publish(OTHER); assert.equal(no.status, 409); assert.match(no.json.error, /requested changes: Keep the double/);
  await draft(); ok(await publish(OTHER)); await phase('sales');
});

// 27.12.2026: the comparison then had no draft to write about, and the room it had taken (lib/children.ts) never came back: no refresh started any more.
test('published while its numbers are still being compared: nothing breaks, and the next draft is built', async () => {
  await approvals(false);
  for (let i = 0; i < 4; i++) { await draft((s) => { s.title = `Sales ${i}`; TITLE(s); }); ok(await post('/_pkg_activate', { id: 'sales', periodOk: true, joinsOk: true })); await phase('sales'); }
  await draft(); ok(await publish(ADMIN)); await phase('sales');                  // back to what the other tests expect
  let w; for (let i = 0; i < 100; i++) { w = (await call('/_health')).json.work; if (!w.usedMb) break; await sleep(100); }
  assert.deepEqual([w.usedMb, w.running, w.waiting], [0, 0, 0], 'all room is given back'); assert.doesNotMatch(logs, /uncaughtException|unhandledRejection/);
});

test('limited rows: the list of changes, never a figure', async () => {
  await approvals(false);
  const RLS = (s) => { s.rls = { dimension: 'region', datasets: { main: 'region' } }; };
  await draft(RLS); assert.deepEqual((await review()).changes.map((c) => c.kind), ['rls']); ok(await publish(ADMIN)); await phase('sales');
  await draft((s, o) => { RLS(s); TWICE(s, o); });
  const full = await review(OWNER); assert.ok(full.numbers.rows.length);
  const x = await review(EDITOR); assert.equal(x.changes.length, 1); assert.match(x.numbers.none, /row-level security/); assert.equal(x.numbers.rows, undefined);
  assert.equal((await call('/_reportsources/diff?id=sales&v=v2', { as: EDITOR })).status, 403);
});
