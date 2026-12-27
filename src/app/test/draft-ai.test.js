// From a dashboard to a finished report with an AI: «Make report draft», then an AI opens the draft that was never published, sees what its
// charts show and what people wrote on them, and sends the next version. Against a real Dixi, a Data entry table and real previews.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { freePort } = require('./lib/port.js');
const DP = require('../builder/draft-page.js');

const APP = path.join(__dirname, '..'), SECRET = 'test-proxy-secret-draftai-' + process.pid;
const ADMIN = 'admin@example.com', EDITOR = 'editor@example.com';
let PORT = 0, child = null, work = '', logs = '', MID = '', DASH = '', RID = '';
const token = {};
async function call(pathname, { as = ADMIN, method = 'GET', body, bearer } = {}) {
  const headers = bearer ? { authorization: 'Bearer ' + bearer } : { 'x-dixi-proxy-secret': SECRET, 'x-remote-user': as };
  if (body !== undefined) headers['content-type'] = 'application/json';
  const r = await fetch(`http://127.0.0.1:${PORT}${pathname}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), redirect: 'manual' });
  const text = await r.text(); let json = null; try { json = JSON.parse(text); } catch { /* not JSON */ }
  return { status: r.status, text, json };
}
const post = (p, body, as) => call(p, { method: 'POST', body, as });
const ok = (r) => { assert.equal(r.status, 200, r.text); return r.json; };
/** A tool of the connector. → { data } or { error }, with the size of the answer. */
async function ask(who, name, args) {
  const r = await call('/mcp', { method: 'POST', bearer: token[who], body: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args || {} } } });
  assert.equal(r.status, 200, r.text); const x = r.json.result, text = x.content[0].text;
  return x.isError ? { error: text } : { data: JSON.parse(text), size: text.length };
}
async function get(who, name, args) { const r = await ask(who, name, args); assert.equal(r.error, undefined, r.error); return r.data; }
const built = async (id) => {
  for (let i = 0; i < 400; i++) { const s = (await call('/_status')).json[id + '-preview'] || {}; if (['san-sang', 'loi'].includes(s.phase)) return s; await new Promise((r) => setTimeout(r, 200)); }
  throw new Error('no preview:\n' + logs.slice(-3000));
};
const specOf = (files) => JSON.parse(files.find((f) => f.path === 'spec.json').content);
const withSpec = (files, change) => files.map((f) => { if (f.path !== 'spec.json') return f; const s = JSON.parse(f.content); change(s); return { path: f.path, content: JSON.stringify(s) }; });
const listed = async (id) => (await call('/_cockpit')).json.reports.some((r) => r.id === id);

const sh = (o) => Object.assign({ cols: [], rows: [], filters: [], color: [], size: [], label: [], tooltip: [], detail: [] }, o);
const state = (o) => ({ sh: sh(o), mark: 'auto', labels: false, fit: 'width', totals: false, an: [], locals: [] });
const revenue = { id: 'm', f: 'c:revenue', agg: 'sum' };
const chart = (type, title, st, meta) => ({ chart: type, title, w: 6, h: 320, meta: Object.assign({ metric: 'SUM(Revenue)', note: 'From Explore · model Sales' }, meta), view: { model: MID, modelName: 'Sales', state: st } });

test.before(async () => {
  work = fs.mkdtempSync(path.join(os.tmpdir(), 'dixi-draft-ai-')); PORT = await freePort();
  const env = Object.assign({}, process.env, { PORT: String(PORT), DIXI_BIND: '127.0.0.1', WORK_DIR: work, DATA_DIR: path.join(work, '_data'), DIXI_PROXY_SECRET: SECRET,
    ADMIN_EMAILS: ADMIN, DIXI_GUEST_USER: 'guest', DIXI_SECRET_KEY: 'k'.repeat(44), NODE_ENV: 'test' });
  child = spawn(process.execPath, ['-r', './dixi-auth.js', 'server.js'], { cwd: APP, env, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.on('data', (b) => { logs += b; }); child.stderr.on('data', (b) => { logs += b; });
  for (let i = 0; i < 600; i++) {
    try { if ((await fetch(`http://127.0.0.1:${PORT}/healthz`)).ok) break; } catch { /* not up yet */ }
    if (child.exitCode !== null) throw new Error('Dixi did not start:\n' + logs.slice(-3000));
    await new Promise((r) => setTimeout(r, 100));
  }
  ok(await post('/_datasets/save', { isNew: true, code: 'sales', name: 'Sales', mode: 'replace', columns: [{ name: 'order_date', type: 'STRING' }, { name: 'region', type: 'STRING' }, { name: 'store', type: 'STRING' }, { name: 'revenue', type: 'NUMBER' }] }));
  const csv = 'order_date,region,store,revenue\n2026-01-05,North,N1,100\n2026-02-10,North,N2,50\n2026-02-11,South,S1,30\n2026-03-01,East,E1,70\n';
  const c = ok(await post('/_datasets/check', { code: 'sales', fileName: 'sales.csv', b64: Buffer.from(csv).toString('base64') })); ok(await post('/_datasets/commit', { token: c.token }));
  MID = ok(await post('/_models/save', { model: { name: 'Sales', source: { conn: 'dixi', kind: 'table', schema: 'main', table: 'sales' },
    columns: [{ name: 'order_date', type: 'date', label: 'Order date' }, { name: 'region', label: 'Region' }, { name: 'store', label: 'Store' }, { name: 'revenue', format: 'money', label: 'Revenue' }],
    rls: { column: 'region', rules: [{ kieu: 'nguoi', id: EDITOR, values: ['North'] }] } } })).model.id;
  const blocks = [
    { chart: 'header', title: 'Sales', w: 12, h: 80, meta: {} },
    chart('kpi', 'Revenue', state({ label: [revenue] })),
    chart('line', 'Revenue by month', state({ cols: [{ id: 'd', f: 'c:order_date', level: 'month' }], rows: [revenue], color: [{ id: 'r', f: 'c:region' }] }), { note: 'Add the target of each month as a line' }),
    chart('hbar', 'Stores', state({ rows: [{ id: 's', f: 'c:store' }], cols: [revenue], filters: [{ id: 'n', f: 'c:region', vals: ['North'] }] })),
    { chart: 'kpi', title: 'Orders', w: 3, h: 160, meta: { metric: 'Number of orders', note: 'Count each order once' } },
    { chart: 'note', title: 'Read this', w: 12, h: 90, meta: { note: 'Figures are net of tax.' } },
  ];
  DASH = ok(await post('/_dash/save', { id: '', spec: { format: 'dixi-dashboard', version: 1, name: 'Sales board', blocks }, note: 'first' })).id;
  RID = ok(await post('/_dash/draft', { id: DASH, n: 1 })).report;
  assert.equal((await built(RID)).phase, 'san-sang', logs.slice(-3000));
  // Somebody who can edit another report, but not this draft.
  ok(await post('/_external', { id: 'theirs', title: 'Their report' }));
  const r = (await call('/_cockpit')).json.reports.find((x) => x.id === 'theirs');
  ok(await post('/_grants', { id: 'theirs', v: r.quyenV, xacNhanToi: true, ds: [{ kieu: 'nguoi', id: ADMIN, vai: 'chu', den: '' }, { kieu: 'nguoi', id: EDITOR, vai: 'sua', den: '' }] }));
  const make = async (as, more) => ok(await post('/_mcp_tokens', Object.assign({ name: 'ai', scope: 'edit', days: 1 }, more), as)).token;
  token.admin = await make(ADMIN); token.editor = await make(EDITOR); token.reader = await make(ADMIN, { scope: 'read' }); token.one = await make(ADMIN, { reports: ['theirs'] });
});
test.after(() => { if (child) child.kill(); try { fs.rmSync(work, { recursive: true, force: true }); } catch { /* ignore */ } });

test('an AI finds the draft, and reads it without the 400 KB page of Dixi', async () => {
  const l = await get('admin', 'list_reports'); assert.deepEqual(l.new_drafts.map((d) => d.report), [RID]); assert.ok(!l.reports.some((r) => r.report === RID));
  const r = await ask('admin', 'get_package', { report: RID }); assert.equal(r.error, undefined, r.error); const p = r.data;
  assert.ok(r.size < 40000, `the answer has ${r.size} characters`);
  assert.deepEqual([p.draft.new_report, p.draft.sent_by, p.editable_through_mcp], [true, ADMIN, true]); assert.match(p.note, /never published/);
  assert.ok(!p.files.some((f) => f.path.startsWith('builder/')) && p.files.some((f) => f.path.endsWith('.sql')));
  const shows = Object.fromEntries(p.page.shows.map((x) => [x.title, x]));
  // What people wrote on the charts arrives, also on a chart without data; what Explore filled in by itself does not.
  assert.deepEqual(shows['Revenue by month'].asked, { note: 'Add the target of each month as a line' });
  assert.equal(shows.Orders.no_data, true); assert.equal(shows.Orders.asked.note, 'Count each order once'); assert.equal(shows.Revenue.asked, undefined);
  assert.deepEqual(shows.Stores.only, ['Region is North']); assert.match(shows.Stores.not_the_same_in_starting_page.join(), /filter of this chart alone/);
  assert.deepEqual(p.page.not_in_starting_page, ['Orders']);
  const b = p.page.starting_page.blocks; assert.deepEqual(b.map((x) => x.chart), ['kpi', 'line', 'hbar', 'note']);
  assert.deepEqual([b[1].by, b[1].split, b[2].by, b[3].text], ['order_date__month', 'region', 'store', 'Figures are net of tax.']);
});

test('only its sender and the admins can: not another editor, not a token for some reports, not a read-only token', async () => {
  assert.match((await ask('editor', 'get_package', { report: RID })).error, /No report/); assert.equal((await get('editor', 'list_reports')).new_drafts, undefined);
  assert.match((await ask('one', 'get_package', { report: RID })).error, /No report/); assert.equal((await get('one', 'list_reports')).new_drafts, undefined);
  assert.match((await ask('reader', 'get_package', { report: RID })).error, /read-only/);
  const files = (await get('admin', 'get_package', { report: RID })).files;
  assert.match((await ask('editor', 'propose_change', { report: RID, files, note: 'take over this draft' })).error, /No report/);
  assert.match((await ask('editor', 'create_report', { code: RID, title: 'Mine', files, note: 'take over this draft' })).error, /already used by a draft|may not use connection/);
});

test('the AI declares the page and sends it back: the next version of the same draft, with the right numbers, still unpublished', async () => {
  const p = await get('admin', 'get_package', { report: RID });
  // "builder" and "model.visuals" were left in by mistake: a declared page takes their place.
  const files = withSpec(p.files, (s) => { s.page = p.page.starting_page; s.page.subtitle = 'Harbor Lane Market'; });
  const r = await get('admin', 'propose_change', { report: RID, files, note: 'the report standard for this page' });
  assert.equal(r.new_report, true); assert.equal(r.title, 'Sales board'); assert.notEqual(r.version, p.version);
  const s = await built(RID); assert.equal(s.phase, 'san-sang', s.error + logs.slice(-3000)); assert.equal(await listed(RID), false);
  const html = (await call('/r/' + RID + '-preview')).text; assert.match(html, /id="dixi-page"/); assert.doesNotMatch(html, /id="dixi-dashboard"/);
  const names = (await get('admin', 'query_report_data', { report: RID, preview: true })).files;
  const rows = (await get('admin', 'query_report_data', { report: RID, preview: true, file: names[0] })).rows; assert.equal(rows.reduce((n, x) => n + Number(x.sum__revenue), 0), 250);
  const now = await get('admin', 'get_package', { report: RID }); assert.equal(now.page, undefined); assert.equal(specOf(now.files).page.subtitle, 'Harbor Lane Market'); assert.equal(specOf(now.files).builder, undefined);
});

test('a change that would show every row to everyone is refused, although nothing is published yet', async () => {
  const p = await get('admin', 'get_package', { report: RID }), label = specOf(p.files).queries[0].label;
  assert.deepEqual(specOf(p.files).rls.datasets, { [label]: 'region' });
  assert.match((await ask('admin', 'propose_change', { report: RID, files: withSpec(p.files, (s) => { delete s.rls; }), note: 'simplify the package' })).error, /limits the rows/);
  assert.match((await ask('admin', 'create_report', { code: RID, title: 'Sales', files: withSpec(p.files, (s) => { s.rls = { dimension: 'region', datasets: {}, public: [label] }; }), note: 'simplify the package' })).error, /limits the rows|rls/);
  assert.equal((await get('admin', 'get_package', { report: RID })).version, p.version);
});

test('any AI chat: the brief of a draft holds what its page shows, and an answer with spec.json alone is enough', async () => {
  const id = ok(await post('/_dash/draft', { id: DASH, n: 1 })).report; assert.equal(id, RID); await built(RID);      // the button again: Dixi's own page is back
  const b = ok(await post('/_ai/brief', { report: RID, want: 'Only change the name of the report' }));
  assert.match(b.brief, /waits as a draft/); assert.match(b.brief, /"starting_page"/); assert.match(b.brief, /Add the target of each month as a line/); assert.ok(b.brief.length < 60000, String(b.brief.length));
  const spec = specOf((await get('admin', 'get_package', { report: RID })).files); spec.title = 'Sales of the regions';
  const r = ok(await post('/_ai/paste', { report: RID, text: `===== FILE: spec.json =====\n${JSON.stringify(spec, null, 1)}\n===== END =====`, note: 'another name for it' }));
  assert.equal(r.title, 'Sales of the regions'); const s = await built(RID); assert.equal(s.phase, 'san-sang', s.error);
  assert.match((await call('/r/' + RID + '-preview')).text, /id="dixi-dashboard"/);                                 // the page it had
  assert.match(ok(await post('/_ai/fix', { report: RID, base: r.text, want: 'Use one color for each region' })).message, /"starting_page"/);
});

test('git gets the whole package, and the same files again are no change', async () => {
  const p = await get('admin', 'git_pull', { report: RID }); assert.equal(p.draft, true); assert.equal(p.waiting, undefined); assert.ok(p.files.some((f) => f.path === 'builder/report.html'));
  const r = await get('admin', 'git_push', { report: RID, title: 'Sales of the regions', files: p.files, note: 'the same files again' }); assert.equal(r.state, 'no_change', JSON.stringify(r));
});

test('once it is published, the published version is read, and the draft that waits is named', async () => {
  ok(await post('/_pkg_activate', { id: RID })); assert.equal(await listed(RID), true);
  const p = await get('admin', 'get_package', { report: RID }); assert.equal(p.draft, undefined); assert.equal(p.waiting_draft, undefined); assert.ok(p.page.starting_page);
  assert.match((await ask('admin', 'get_package', { report: RID, draft: true })).error, /No draft/);
  const files = withSpec(p.files, (s) => { s.page = p.page.starting_page; }), r = await get('admin', 'propose_change', { report: RID, files, note: 'a page that Dixi draws' }); await built(RID);
  const a = await get('admin', 'get_package', { report: RID }); assert.deepEqual([a.version, a.waiting_draft.version], [p.version, r.version]);
  const d = await get('admin', 'get_package', { report: RID, draft: true }); assert.equal(d.version, r.version); assert.equal(d.draft.new_report, false); assert.ok(specOf(d.files).page);
  // An answer that keeps Dixi's page may also follow a draft that no longer has it.
  const back = await get('admin', 'propose_change', { report: RID, files: p.files, note: 'back to the page of the dashboard' }); assert.notEqual(back.version, r.version); assert.equal((await built(RID)).phase, 'san-sang');
});

test('files of any other report pass unchanged', () => {
  const own = [{ path: 'spec.json', content: '{"builder":"builder/report.html"}' }, { path: 'builder/report.html', content: '<html>Generated by hand</html>' }], sent = [own[0]];
  assert.equal(DP.outline(own), null); assert.equal(DP.putBack(sent, [own]), sent); assert.equal(DP.putBack(own, [own]), own);
  assert.equal(DP.putBack('nonsense', []), 'nonsense'); assert.deepEqual(DP.putBack([null], []), [null]);
});
