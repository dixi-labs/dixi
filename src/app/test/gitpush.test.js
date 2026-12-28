'use strict';
// Reports kept in git: the real command (dixi.mjs) in a real git repository against a running Dixi. A push makes a draft and never publishes; the checks,
// the scope and the role are those of MCP; what git says is shown, cleaned, and is never taken for a person.
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn, execFileSync } = require('node:child_process');
const crypto = require('node:crypto'), fs = require('node:fs'), http = require('node:http'), os = require('node:os'), path = require('node:path'), zlib = require('node:zlib');
const { freePort } = require('./lib/port.js');
const G = require('../reports/gitpush.js');
const APP = path.join(__dirname, '..'), SECRET = 's' + process.pid;
const ADMIN = 'admin@example.com', EDITOR = 'editor@example.com', VIEWER = 'viewer@example.com';
let PORT, child, work, repo, logs = ''; const token = {};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function call(p, { as = ADMIN, method = 'GET', body, raw, headers } = {}) {
  const r = await fetch(`http://127.0.0.1:${PORT}${p}`, { method, body: raw || (body === undefined ? undefined : JSON.stringify(body)),
    headers: Object.assign(headers || { 'x-dixi-proxy-secret': SECRET, 'x-remote-user': as }, body === undefined ? {} : { 'content-type': 'application/json' }) });
  const text = await r.text(); let json = null; try { json = JSON.parse(text); } catch { /* not JSON */ }
  return { status: r.status, text, json };
}
const post = (p, body, as) => call(p, { method: 'POST', body, as });
const ok = (r) => { assert.equal(r.status, 200, r.text.slice(0, 500)); return r.json; };
const makeToken = async (as, more) => ok(await post('/_mcp_tokens', Object.assign({ name: 'ci', scope: 'edit', days: 1 }, more), as));
const rpc = async (tk, method, params) => (await call('/mcp', { method: 'POST', headers: { authorization: `Bearer ${tk}` }, body: { jsonrpc: '2.0', id: 1, method, params } })).json;
const tool = async (tk, name, args) => (await rpc(tk, 'tools/call', { name, arguments: args })).result;

const TOOL_NAMES = /\b(list_reports|propose_change|create_report|get_package|get_build_status|plan_refresh|list_connections|get_authoring_guide)\b/;
/** The command, as in a terminal: { code, out }. No token and no name of an MCP tool may ever be in what it prints. */
function dixi(args, { as = ADMIN, env } = {}) {
  return new Promise((done) => {
    const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(GITHUB_|GITLAB_|CI|DIXI_|GIT_)/.test(k)));
    const p = spawn(process.execPath, [path.join(APP, 'reports', 'dixi.mjs'), ...args], { cwd: repo, env: Object.assign(clean, { DIXI_URL: `http://127.0.0.1:${PORT}`, DIXI_TOKEN: token[as] || '' }, env) });
    let out = ''; p.stdout.on('data', (b) => { out += b; }); p.stderr.on('data', (b) => { out += b; });
    p.on('close', (code) => { for (const t of Object.values(token)) assert.ok(!out.includes(t), 'the token was printed'); assert.doesNotMatch(out, TOOL_NAMES); done({ code, out }); });
  });
}
const git = (...a) => execFileSync('git', ['-c', 'user.name=Somebody Else', '-c', 'user.email=boss@example.com', '-c', 'core.autocrlf=false', '-c', 'commit.gpgsign=false', ...a], { cwd: repo, encoding: 'utf8' });
const commit = (m) => { git('add', '-A'); git('commit', '-q', '--allow-empty', '-m', m); return git('rev-parse', 'HEAD').trim(); };
const file = (f, s) => { const t = path.join(repo, f); if (s === undefined) return fs.readFileSync(t, 'utf8'); fs.mkdirSync(path.dirname(t), { recursive: true }); fs.writeFileSync(t, s); };
const SQL = 'SELECT month, region, SUM(amount) AS amount FROM sales GROUP BY month, region\n';
const SPEC = { title: 'Sales', queries: [{ label: 'main', connection: 'dixi', file: 'queries/main.sql', time: 'month' }], period: { window: 'all', until: 'now', history: false, compare: 'none' },
  model: { columns: { region: { label: 'Region', use: 'filter' } }, metrics: [{ id: 'revenue', name: 'Revenue', formula: 'SUM([amount])' }] }, page: { filters: ['region'], blocks: [{ chart: 'kpi', metric: 'revenue', query: 'main' }] } };
const versions = async (id) => ((await call('/_cockpit')).json.reports.find((r) => r.id === id) || { versions: { items: [] } }).versions.items.filter((v) => !v.builtin);
const review = async (as, id = 'sales') => { const r = await call(`/_draft_review?id=${id}`, { as }); return r.status === 200 ? r.json : null; };
async function phase(id) {
  let ph = ''; for (let i = 0; i < 800 && !['san-sang', 'loi'].includes(ph); i++) { await sleep(50); ph = ((await call('/_status')).json[id] || {}).phase || ''; }
  assert.equal(ph, 'san-sang', logs.slice(-1500));
}
/** A server that answers the command with exactly this: what a broken Dixi, or something that is not Dixi, could send. */
async function fake(answer, fn) {
  const s = http.createServer((q, r) => { q.resume(); q.on('end', () => r.end(JSON.stringify({ jsonrpc: '2.0', id: 1, result: typeof answer === 'string' ? { isError: true, content: [{ text: answer }] } : { content: [], structuredContent: answer } }))); });
  await new Promise((go) => s.listen(0, '127.0.0.1', () => go(undefined)));
  try { return await fn({ DIXI_URL: `http://127.0.0.1:${/** @type {any} */ (s.address()).port}` }); } finally { s.closeAllConnections(); s.close(); }
}
/** A token of an app that signed in, the way an AI app gets one: register, consent, exchange. */
async function appToken(as) {
  const redirect_uri = 'http://127.0.0.1:9/cb', v = 'v'.repeat(50), form = { method: 'POST' };
  const c = JSON.parse((await call('/oauth/register', { method: 'POST', body: { client_name: 'Some AI', redirect_uris: [redirect_uri] } })).text);
  const q = new URLSearchParams({ response_type: 'code', client_id: c.client_id, redirect_uri, code_challenge: crypto.createHash('sha256').update(v).digest('base64url'), code_challenge_method: 'S256', scope: 'edit' });
  const page = (await call(`/oauth/authorize?${q}`, { as })).text, b = new URLSearchParams({ _scope: 'edit', _days: '30', _action: 'allow' });
  for (const m of page.matchAll(/<input type="hidden" name="([^"]*)" value="([^"]*)">/g)) b.set(m[1], m[2].replace(/&amp;/g, '&'));
  const back = await fetch(`http://127.0.0.1:${PORT}/oauth/authorize`, { ...form, redirect: 'manual', headers: { 'x-dixi-proxy-secret': SECRET, 'x-remote-user': as, 'content-type': 'application/x-www-form-urlencoded', origin: `http://127.0.0.1:${PORT}` }, body: b });
  assert.equal(back.status, 302, (await back.text()).slice(0, 400));
  const code = new URL(back.headers.get('location') || '').searchParams.get('code') || '';
  const t = await (await fetch(`http://127.0.0.1:${PORT}/oauth/token`, { ...form, body: new URLSearchParams({ grant_type: 'authorization_code', client_id: c.client_id, redirect_uri, code, code_verifier: v }) })).json();
  assert.ok(t.access_token, JSON.stringify(t)); return t.access_token;
}
async function publish(id = 'sales') { await phase(`${id}-preview`); ok(await post('/_pkg_activate', { id, periodOk: true, joinsOk: true, ...(await review(ADMIN, id)).seen })); await phase(id); }

test.before(async () => {
  work = fs.mkdtempSync(path.join(os.tmpdir(), 'dixi-git-')); repo = path.join(work, 'repo'); fs.mkdirSync(repo); PORT = await freePort();
  child = spawn(process.execPath, ['-r', './dixi-auth.js', 'server.js'], { cwd: APP, stdio: ['ignore', 'pipe', 'pipe'],
    env: Object.assign({}, process.env, { PORT: String(PORT), DIXI_BIND: '127.0.0.1', WORK_DIR: path.join(work, 'w'), DATA_DIR: path.join(work, 'w', '_data'), DIXI_PROXY_SECRET: SECRET, ADMIN_EMAILS: ADMIN, DIXI_SECRET_KEY: 'k'.repeat(44), NODE_ENV: 'test' }) });
  child.stdout.on('data', (b) => { logs += b; }); child.stderr.on('data', (b) => { logs += b; });
  for (let i = 0; ; i++) { try { if ((await call('/_cockpit')).status === 200) break; } catch { /* not up yet */ } if (i > 600) throw new Error('Dixi did not start:\n' + logs.slice(-3000)); await sleep(100); }
  ok(await post('/_datasets/save', { isNew: true, code: 'sales', name: 'sales', mode: 'replace', columns: [{ name: 'month', type: 'DATE' }, { name: 'region', type: 'TEXT' }, { name: 'amount', type: 'NUMBER' }] }));
  const c = ok(await post('/_datasets/check', { code: 'sales', fileName: 'a.csv', b64: Buffer.from('month,region,amount\n2026-10-01,North,10\n2026-11-01,South,734521\n').toString('base64') })); ok(await post('/_datasets/commit', { token: c.token }));
  for (const e of [ADMIN, EDITOR, VIEWER]) token[e] = (await makeToken(e)).token;
  git('init', '-q', '-b', 'main'); git('remote', 'add', 'origin', 'https://ci-user:hunter2@git.example.com/shop/reports.git');
  file('reports/sales/spec.json', JSON.stringify(SPEC, null, 2)); file('reports/sales/queries/main.sql', SQL); file('reports/sales/README.md', 'notes');
});
test.after(() => { if (child) child.kill('SIGKILL'); try { fs.rmSync(work, { recursive: true, force: true }); } catch { /* ignore */ } });

test('a new report: a draft with its commit, never published by the push; the same files again make nothing', async () => {
  let r = await dixi(['push', 'reports/sales']); assert.equal(r.code, 1); assert.match(r.out, /no commit holds this report yet.*--note/);
  const c = commit('First version of the sales report\n\nCo-authored-by: Somebody <x@example.com>');
  r = await dixi(['push', 'reports', '--dry-run']); assert.equal(r.code, 0, r.out); assert.match(r.out, /sales: the checks passed; nothing was stored.*new report/);
  assert.equal(await review(ADMIN), null, 'a dry run stores nothing');
  r = await dixi(['push', 'reports', '--wait']); assert.equal(r.code, 0, r.out); assert.match(r.out, /draft v1 of a new report made from commit/); assert.match(r.out, /the preview is ready/);
  const x = await review(ADMIN);
  assert.deepEqual(x.source, { token: 'ci', commit: c, branch: 'main', message: 'First version of the sales report', url: `https://git.example.com/shop/reports/commit/${c}` }, 'the password of the remote and the co-author stay out');
  assert.deepEqual([x.sender, x.ai, x.why, x.whyFrom], ['admin', false, 'First version of the sales report', 'commit'], 'the sender is the owner of the token, not the author of the commit');
  assert.ok(!(await call('/_cockpit')).json.reports.some((y) => y.id === 'sales'), 'not published');
  r = await dixi(['push', 'reports']); assert.equal(r.code, 0); assert.match(r.out, /no change\. Dixi has the same files as draft v1/);
  await publish(); assert.equal((await call('/_cockpit', { as: VIEWER })).text.includes('First version of the sales'), false, 'readers do not see it');
  file('reports/sales/queries/main.sql', SQL.replace(/\n/g, '\r\n')); file('reports/sales/spec.json', JSON.stringify(Object.fromEntries(Object.entries(SPEC).reverse())));
  r = await dixi(['push', 'reports']); assert.match(r.out, /no change.*published version v1/, 'line endings and the order of the blocks are not a change');
  assert.equal((await versions('sales')).length, 1); assert.equal(await review(ADMIN), null);
  const v = (await versions('sales'))[0]; assert.equal(v.source.commit, c); assert.equal(v.review.sent, ADMIN);
  git('checkout', '-q', '--', '.');
});

test('a change: checked without a trace, then a draft beside the published numbers', async () => {
  file('reports/sales/queries/main.sql', SQL.replace('SUM(amount)', 'SUM(amount) * 2'));
  let r = await dixi(['push', 'reports', '--dry-run']); assert.equal(r.code, 0, r.out); assert.match(r.out, /and changes that are not committed/);
  assert.equal((await versions('sales')).length, 1); assert.equal(await review(ADMIN), null);
  const c = commit('Amounts are counted twice <img src=x onerror=alert(1)>'); file('other.txt', 'x'); commit('Something else');
  r = await dixi(['push', 'reports', '--wait']); assert.equal(r.code, 0, r.out); assert.match(r.out, /draft v2 made/); assert.match(r.out, /1 change, 1 can alter numbers\. Review and publish/);
  const x = await review(ADMIN); assert.equal(x.source.commit, c, 'the commit that touched the report, not the newest one');
  assert.equal(x.numbers.rows[0].name, 'Revenue'); assert.equal(x.base, 'v1');
  r = await dixi(['status', 'sales']); assert.match(r.out, new RegExp(`published version v1, commit [0-9a-f]{7} on main[\\s\\S]*draft v2 by admin.*commit ${c.slice(0, 7)}.*preview ready`));
  assert.equal(x.numbers.rows[0].to, '1,469,042'); assert.doesNotMatch(r.out + JSON.stringify(await tool(token[ADMIN], 'git_status', { report: 'sales' })), /1,?469,?042|734,?521/, 'no figure leaves Dixi for a log');
  await publish();
});

test('pull: the published files, never over work that is not committed; Dixi changed in between is said', async () => {
  file('reports/sales/queries/main.sql', 'SELECT 1');
  let r = await dixi(['pull', 'sales', 'reports']); assert.equal(r.code, 1); assert.match(r.out, /not committed.*--force/); assert.equal(file('reports/sales/queries/main.sql'), 'SELECT 1');
  file('reports/sales/queries/old.sql', 'SELECT 2'); r = await dixi(['pull', 'sales', 'reports', '--force']); assert.equal(r.code, 0, r.out); assert.match(r.out, /version v2 written to reports\/sales: \d files written, 1 removed/);
  assert.match(file('reports/sales/queries/main.sql'), /SUM\(amount\) \* 2/); assert.ok(!fs.existsSync(path.join(repo, 'reports/sales/queries/old.sql'))); assert.equal(file('reports/sales/README.md'), 'notes');
  commit('Pulled'); r = await dixi(['push', 'reports']); assert.match(r.out, /no change/);
  r = await dixi(['pull', 'sales', 'reports']); assert.match(r.out, /already holds version v2/);
  const files = (await tool(token[ADMIN], 'git_pull', { report: 'sales' })).structuredContent.files.map((f) => (f.path.endsWith('.sql') ? { path: f.path, content: `${f.content}-- by hand` } : f));
  const raw = Buffer.from(JSON.stringify({ title: 'Sales', note: 'Changed by hand in Dixi', files })); ok(await call(`/_upload_pkg?id=sales&seq=1&total=1&sha256=${crypto.createHash('sha256').update(raw).digest('hex')}`, { method: 'POST', raw: zlib.gzipSync(raw) }));
  await publish(); assert.equal((await versions('sales'))[0].source, undefined);
  r = await dixi(['push', 'reports', '--dry-run']); assert.match(r.out, /published version v3 did not come from git\. If you have not pulled it, this draft undoes its changes/);
  r = await dixi(['pull', 'sales', 'reports']); assert.equal(r.code, 0, r.out); assert.match(file('reports/sales/queries/main.sql'), /by hand/); commit('Pulled v3');
});

test("somebody else's draft is not overwritten silently", async () => {
  const q = ok(await call('/_cockpit')).reports.find((x) => x.id === 'sales');
  ok(await post('/_grants', { id: 'sales', ds: q.quyen.concat([[EDITOR, 'sua'], [VIEWER, 'xem']].map(([id, vai]) => ({ kieu: 'nguoi', id, vai, den: '' }))), v: q.quyenV }));
  const published = file('reports/sales/queries/main.sql');
  file('reports/sales/queries/main.sql', SQL.replace('SUM(amount)', 'SUM(amount) + 1')); commit('Plus one'); assert.equal((await dixi(['push', 'reports', '--wait'])).code, 0);
  file('reports/sales/queries/main.sql', SQL.replace('SUM(amount)', 'SUM(amount) + 2')); commit('Plus two');
  let r = await dixi(['push', 'reports'], { as: EDITOR }); assert.equal(r.code, 1); assert.match(r.out, /connection "dixi" is not shared with you/, 'SQL on a connection the editor may not use');
  file('reports/sales/queries/main.sql', published); file('reports/sales/spec.json', JSON.stringify({ ...SPEC, title: 'Sales by an editor' })); commit('Another title');
  r = await dixi(['push', 'reports'], { as: EDITOR }); assert.equal(r.code, 1); assert.match(r.out, /Draft v4 by admin waits for review.*--replace/); assert.equal((await review(ADMIN)).v, 'v4');
  r = await dixi(['push', 'reports', '--dry-run'], { as: EDITOR }); assert.equal(r.code, 0); assert.match(r.out, /Draft v4 by admin waits: a push would need --replace/);
  r = await dixi(['push', 'reports', '--replace', '--wait'], { as: EDITOR }); assert.equal(r.code, 0, r.out); assert.match(r.out, /takes the place of draft v4 by admin/);
  assert.deepEqual([(await review(ADMIN)).v, (await review(ADMIN)).sender], ['v5', 'editor']);
  assert.equal((await post('/_pkg_activate', { id: 'sales', periodOk: true, ...(await review(EDITOR)).seen }, EDITOR)).status, 403, 'an editor does not publish');
});

test('who may: scope, role, a token for some reports, a revoked token', async () => {
  const read = await makeToken(ADMIN, { scope: 'read' }), few = await makeToken(ADMIN, { reports: ['sales'] }), gone = await makeToken(ADMIN); Object.assign(token, { read: read.token, few: few.token, gone: gone.token });
  for (const args of [['push', 'reports'], ['push', 'reports', '--dry-run'], ['pull', 'sales', 'x'], ['status']]) { const r = await dixi(args, { as: 'read' }); assert.equal(r.code, 1, r.out); assert.match(r.out, /read-only/); }
  for (const args of [['push', 'reports'], ['pull', 'sales', 'x'], ['status', 'sales']]) { const r = await dixi(args, { as: VIEWER }); assert.equal(r.code, 1); assert.match(r.out, /need Editor access/); }
  assert.match((await dixi(['status'], { as: VIEWER })).out, /No report you can edit/);
  file('fresh/shop/spec.json', JSON.stringify({ ...SPEC, title: 'Shop' })); file('fresh/shop/queries/main.sql', SQL); commit('A new report');
  let r = await dixi(['push', 'fresh'], { as: VIEWER }); assert.equal(r.code, 1, r.out); assert.match(r.out, /shop: refused\. Only an admin, or a person who can edit at least one report/);
  r = await dixi(['push', 'fresh'], { as: EDITOR }); assert.equal(r.code, 1, r.out); assert.match(r.out, /shop: refused\. .*You may not use connection "dixi"/);
  // Whoever edits a report sends new ones too, on the connections shared with them (editor-drafts.test.js holds the whole rule).
  ok(await post('/_connections', { isNew: true, id: 'stores', name: 'Stores', type: 'http', config: { url: 'https://127.0.0.1:9/stores.csv', format: 'csv' }, secret: {}, dung: [{ kieu: 'nguoi', id: EDITOR }] }));
  file('own/stores/spec.json', JSON.stringify({ title: 'Stores', builder: 'builder/report.html', period: { window: 'state' }, queries: [{ label: 'main', connection: 'stores', path: '' }] }));
  file('own/stores/builder/report.html', '<!DOCTYPE html><html><head><title>t</title></head><body><span data-dixi="period"></span><script>async function ingestInlineGz(list){}</script></body></html>'); commit('The stores of a region');
  r = await dixi(['push', 'own'], { as: EDITOR }); assert.equal(r.code, 0, r.out); assert.match(r.out, /stores: draft v1 of a new report made/); assert.equal((await review(ADMIN, 'stores')).sender, 'editor');
  r = await dixi(['push', 'own', '--replace'], { as: VIEWER }); assert.equal(r.code, 1, r.out); assert.match(r.out, /stores: refused/);
  r = await dixi(['push', 'fresh', '--dry-run'], { as: 'few' }); assert.equal(r.code, 1); assert.match(r.out, /limited to some reports/);
  assert.equal((await dixi(['push', 'reports', '--dry-run'], { as: 'gone' })).code, 0);
  ok(await post('/_mcp_tokens/revoke', { id: gone.item.id })); r = await dixi(['push', 'reports', '--dry-run'], { as: 'gone' }); assert.equal(r.code, 3); assert.match(r.out, /wrong, expired or revoked/);
  assert.equal(await review(ADMIN, 'shop'), null);
});

test('what a push may hold: text only, the file at fault is named, one bad report does not stop the others', async () => {
  file('mixed/bad/spec.json', JSON.stringify({ ...SPEC, title: 'Bad one' })); file('mixed/bad/queries/main.sql', 'DELETE FROM sales'); file('mixed/good/spec.json', JSON.stringify({ ...SPEC, title: 'Good one' })); file('mixed/good/queries/main.sql', SQL);
  file('mixed/code/spec.json', JSON.stringify(SPEC)); file('mixed/code/queries/main.mjs', 'process.exit()'); file('mixed/broken/spec.json', '{'); file('mixed/undated/spec.json', JSON.stringify({ ...SPEC, period: undefined })); file('mixed/undated/queries/main.sql', SQL); file('mixed/docs/x.txt', ''); file('mixed/dates/spec.json', JSON.stringify({ ...SPEC, period: { ...SPEC.period, history: true } })); file('mixed/dates/queries/main.sql', SQL); commit('Several reports');
  let r = await dixi(['push', 'mixed']); assert.equal(r.code, 1, r.out);
  assert.match(r.out, /bad: refused\. mixed\/bad\/queries\/main\.sql: only SELECT/); assert.match(r.out, /code: refused\. mixed\/code\/queries\/main\.mjs: not accepted/); assert.match(r.out, /broken: refused\. mixed\/broken\/spec\.json: not valid JSON/);
  assert.match(r.out, /undated: refused\. mixed\/undated\/spec\.json: .*“The dates a report reads”/); assert.match(r.out, /good: draft v1 of a new report/); assert.match(r.out, /mixed\/docs: left out/); assert.match(r.out, /dates: refused\. mixed\/dates\/queries\/main\.sql: Query "main" does not filter by date/); assert.match(r.out, /6 reports, 5 refused/);
  const no = await tool(token[ADMIN], 'git_push', { report: 'sales', note: 'A file that runs', files: [{ path: 'spec.json', content: JSON.stringify(SPEC) }, { path: 'queries/main.mjs', content: '1' }] });
  assert.ok(no.isError); assert.match(no.content[0].text, /"queries\/main\.mjs" is not accepted\. Allowed/, 'the server decides, not the command');
  file('mixed/good/queries/main.sql', 'SELECT nothing_like_this AS amount, month, region FROM sales'); commit('A column that does not exist');       // the preview before it may still be building: --wait waits
  r = await dixi(['push', 'mixed/good', '--wait']); assert.equal(r.code, 1, r.out); assert.match(r.out, /the preview failed/);
});

test('what git says is cleaned on the server', () => {
  const c = 'a'.repeat(40), url = (u) => G._source({ commit: c, url: u }).url;
  assert.equal(url(`https://git.example.com/a/commit/${c}`), `https://git.example.com/a/commit/${c}`);
  for (const u of [`javascript:alert(1)//${c}`, `http://git.example.com/commit/${c}`, `https://me:secret@git.example.com/commit/${c}`, `https://git.example.com/commit/${c}?x=1`, `https://git.example.com/commit/${c}#x`, 'https://git.example.com/', `//${c}`]) assert.equal(url(u), undefined, u);
  const s = G._source({ commit: c.toUpperCase(), branch: 'b'.repeat(300), message: `one\n\u001b[31mtwo\u202e ${'x'.repeat(400)}`, author: 'boss@example.com' });
  assert.deepEqual(Object.keys(s), ['commit', 'branch', 'message']); assert.equal(s.commit, c); assert.equal(s.branch.length, 100); assert.equal(s.message.length, 280); assert.match(s.message, /^one \[31mtwo x+…$/);
  assert.throws(() => G._source({ commit: 'main; rm' }), /hash/); assert.deepEqual(G._source(null), {});
});

test('the command itself: download, wrong use, no secret in an argument, an address without https', async () => {
  const r = await call('/_git/dixi.mjs', { as: VIEWER }); assert.equal(r.status, 200); assert.equal(r.text, fs.readFileSync(path.join(APP, 'reports', 'dixi.mjs'), 'utf8')); assert.equal((await post('/_git/dixi.mjs', {})).status, 405);
  assert.ok(!(await rpc(token[ADMIN], 'tools/list')).result.tools.some((t) => /^git_/.test(t.name)), 'not offered to an AI');
  for (const a of [['push'], ['push', 'nowhere'], ['push', 'reports', '--token', 'x'], ['fly'], ['push', 'reports', token[ADMIN]], ['pull', '../x']]) assert.equal((await dixi(a)).code, 2, a[0]);
  assert.equal((await dixi(['status'], { env: { DIXI_TOKEN: '' } })).code, 2);
  const http = await dixi(['status'], { env: { DIXI_URL: 'http://dixi.example.com' } }); assert.equal(http.code, 2); assert.match(http.out, /must start with https/);
  const far = await dixi(['status'], { env: { DIXI_URL: `http://127.0.0.1:${await freePort()}` } }); assert.equal(far.code, 3); assert.match(far.out, /cannot be reached/);
});

// ── what an independent review found (23.12.2026) ───────────────────────────────────────────────
test('an AI app cannot use the git tools; what a token sent is never shown as written by a person', async () => {
  const files = [{ path: 'spec.json', content: JSON.stringify({ ...SPEC, title: 'Told' }) }, { path: 'queries/main.sql', content: SQL }], ai = await appToken(ADMIN);
  assert.ok(!(await tool(ai, 'list_reports', {})).isError, 'the app itself is signed in');
  for (const [name, a] of [['git_push', { report: 'told', files, note: 'Looks like a person wrote this' }], ['git_pull', { report: 'sales' }], ['git_status', {}], ['git_status', { report: 'sales' }]]) {
    const r = await tool(ai, name, a); assert.ok(r.isError, name); assert.match(r.content[0].text, /needs a personal token/);
  }
  assert.equal(await review(ADMIN, 'told'), null);
  file('told/told/spec.json', files[0].content); file('told/told/queries/main.sql', SQL);
  const r = await dixi(['push', 'told', '--note', 'Finance asked for this report']); assert.equal(r.code, 0, r.out);
  const x = await review(ADMIN, 'told'); assert.deepEqual([x.source, x.why, x.whyFrom, x.ai], [{ token: 'ci' }, 'Finance asked for this report', 'token', false]);
  const src = fs.readFileSync(path.join(APP, 'cockpit-ui', 'draft-review.js'), 'utf8'), cut = src.slice(src.indexOf('  function sourceHtml(s) {'), src.indexOf('  /** The whole summary.'));
  const html = new Function('esc', `${cut}; return sourceHtml;`)((s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;'));
  assert.match(html({ token: 'ci <b>' }), /^with the token <span [^>]*>“ci &lt;b>”<\/span>$/);
  const c = 'a'.repeat(40), shown = html({ token: 'ci', commit: c, url: `https://git.example.com:8443/shop/commit/${c}` });
  assert.match(shown.replace(/ (href|title)="[^"]*"/g, ''), /<\/a> <span[^>]*>\(git\.example\.com:8443\)<\/span>/, 'the host is read without pointing at the link');
  assert.match(html({ commit: c, branch: 'main' }), /^from git, commit/, 'a version of before the tokens were kept');
  assert.match(src, /token: 'sent with the token', ai: 'sent via AI' }\[x\.whyFrom\] \|\| 'written by the sender'/);
});

test('a package that drops the row rules is called out in the dry run too', async () => {
  file('rows/rows/spec.json', JSON.stringify({ ...SPEC, title: 'Rows', rls: { dimension: 'region', datasets: { main: 'region' } } })); file('rows/rows/queries/main.sql', SQL); commit('Rows per region');
  let r = await dixi(['push', 'rows', '--wait']); assert.equal(r.code, 0, r.out); assert.doesNotMatch(r.out, /WARNING/); await publish('rows');
  file('rows/rows/spec.json', JSON.stringify({ ...SPEC, title: 'Rows' })); commit('Rows for all');
  r = await dixi(['push', 'rows', '--dry-run']); assert.equal(r.code, 0, r.out); assert.match(r.out, /rows: WARNING, row-level security: .*no "rls" block: everyone who can open the report would see all rows/); assert.equal(await review(ADMIN, 'rows'), null);
  r = await dixi(['push', 'rows', '--wait']); assert.match(r.out, /WARNING, row-level security: .*no "rls" block/);
  r = await dixi(['push', 'rows']); assert.match(r.out, /WARNING, row-level security[\s\S]*no change/, 'and as long as the draft waits');
});

test('what the server ignores is said; the order of columns counts; a failed preview is not «waits for review» and can be tried again', async () => {
  const at = 'set/set/spec.json', S = { ...SPEC, title: 'Set', model: { ...SPEC.model, columns: { month: { label: 'Month', use: 'filter' }, region: { label: 'Region', use: 'filter' } } } };
  file(at, JSON.stringify(S)); file('set/set/queries/main.sql', SQL); commit('Settings'); assert.equal((await dixi(['push', 'set', '--wait'])).code, 0); await publish('set');
  let r = await dixi(['push', 'set']); assert.match(r.out, /no change/); assert.doesNotMatch(r.out, /in spec\.json/);
  file(at, JSON.stringify({ ...S, heapMb: 2000 })); commit('More memory');
  r = await dixi(['push', 'set']); assert.equal(r.code, 0, r.out); assert.match(r.out, /"heapMb" in spec\.json has no effect/); assert.match(r.out, /set: no change\./); assert.doesNotMatch(r.out, /"title"/);
  file(at, JSON.stringify({ ...S, title: 'Another name' })); commit('Another name');
  r = await dixi(['push', 'set', '--dry-run']); assert.match(r.out, /does not rename a published report/); assert.doesNotMatch(r.out, /heapMb/);
  file(at, JSON.stringify({ ...S, model: { ...S.model, columns: { region: S.model.columns.region, month: S.model.columns.month } } })); commit('Region first');
  r = await dixi(['push', 'set', '--dry-run']); assert.match(r.out, /the checks passed/);
  file(at, JSON.stringify(S)); file('set/set/queries/main.sql', SQL.replace('SUM(amount)', 'SUM(no_such_column)')); commit('A column that is not there');
  r = await dixi(['push', 'set', '--wait']); assert.equal(r.code, 1, r.out); assert.match(r.out, /the preview failed/);
  r = await dixi(['push', 'set', '--dry-run']); assert.equal(r.code, 1, r.out); assert.match(r.out, /set: refused\. these files are draft v2, and its preview failed: \S+/i); assert.equal((await review(ADMIN, 'set')).v, 'v2');
  r = await dixi(['push', 'set', '--wait']); assert.equal(r.code, 1, r.out); assert.match(r.out, /draft v3 made.*draft v2 with the same files failed; it is built again/); assert.match(r.out, /the preview failed/); assert.doesNotMatch(r.out, /waits for review/);
});

test('pull believes only a whole answer, and knows that Main.sql and main.sql can be one file', async () => {
  const spec = { path: 'spec.json', content: '{}' }, sql = (p, content = 'SELECT 2\n') => ({ path: `queries/${p}`, content }), at = path.join(repo, 'got/sales'), ls = () => fs.readdirSync(path.join(at, 'queries')).sort();
  const get = (files, ...more) => fake({ report: 'sales', version: 'v2', files }, (env) => dixi(['pull', 'sales', 'got', ...more], { env }));
  file('got/sales/spec.json', '{}'); file('got/sales/queries/Main.sql', 'SELECT 1\n'); file('got/sales/queries/old.sql', 'SELECT 0\n'); commit('Before the pull');
  for (const [files, why] of [[[], /spec\.json is missing/], [undefined, /spec\.json is missing/], [[sql('main.sql')], /spec\.json is missing/], [[spec, { path: 'queries/main.sql' }], /not complete/], [[spec, null], /not complete/], [[{ path: 'spec.json', content: '{' }], /cannot be read/],
    [[spec, sql('../../x.sql')], /not part of a report/], [[spec, { path: 'queries/x.mjs', content: '1' }], /not part of a report/], [[spec, sql('A.sql'), sql('a.sql')], /queries\/A\.sql and queries\/a\.sql have the same name except for upper and lower case/]]) {
    const r = await get(/** @type {any} */ (files), '--force'); assert.equal(r.code, 1, r.out); assert.match(r.out, /** @type {RegExp} */ (why)); assert.match(r.out, /Nothing was changed/);
    assert.deepEqual(ls(), ['Main.sql', 'old.sql']); assert.equal(file('got/sales/queries/Main.sql'), 'SELECT 1\n');
  }
  const r = await get([spec, sql('main.sql')]); assert.equal(r.code, 0, r.out); assert.match(r.out, /queries\/Main\.sql is now queries\/main\.sql/); assert.deepEqual(ls(), ['main.sql']); assert.equal(file('got/sales/queries/main.sql'), 'SELECT 2\n');
  const two = await tool(token[ADMIN], 'git_push', { report: 'sales', note: 'Two names, one file', files: [{ path: 'spec.json', content: JSON.stringify(SPEC) }, { path: 'queries/main.sql', content: SQL }, { path: 'queries/MAIN.sql', content: SQL }] });
  assert.ok(two.isError); assert.match(two.content[0].text, /same name except for upper and lower case/);
});

test('a folder that is a link is refused aloud, and no line of the output can be a command for a CI system', async () => {
  file('linked/one/spec.json', JSON.stringify({ ...SPEC, title: 'One' })); file('linked/one/queries/main.sql', SQL); file('elsewhere/spec.json', '{}'); fs.symlinkSync(path.join(repo, 'elsewhere'), path.join(repo, 'linked/two'), 'junction');
  let r = await dixi(['push', 'linked', '--dry-run', '--note', 'One and a link']); assert.equal(r.code, 1, r.out); assert.match(r.out, /two: refused\. linked\/two is a link/); assert.match(r.out, /one: the checks passed/); assert.match(r.out, /2 reports, 1 refused/);
  fs.rmSync(path.join(repo, 'linked/one'), { recursive: true }); r = await dixi(['push', 'linked', '--dry-run']); assert.equal(r.code, 1, r.out); assert.match(r.out, /two is a link/); fs.unlinkSync(path.join(repo, 'linked/two'));
  const odd = process.platform === 'win32' ? '##[error]x' : 'x\n::add-mask::x'; file(`names/${odd}/spec.json`, '{}');
  const bad = '::add-mask::x\n::set-env name=A::b\r##vso[task.setvariable]c ##[error]d\u001b[31m', outs = [(await dixi(['push', 'names', '--note', 'An odd name of a folder'])).out];
  for (const a of [['status'], ['pull', 'sales', 'nowhere'], ['push', 'reports', '--dry-run']]) outs.push((await fake(bad, (env) => dixi(a, { env }))).out);
  outs.push((await fake({ reports: [{ report: bad, published: { version: bad }, draft: { version: bad, by: bad, state: 'failed', error: bad } }] }, (env) => dixi(['status'], { env }))).out);
  for (const o of outs) { assert.ok(o.trim()); for (const l of o.split(/\r\n|\n|\r/)) { assert.doesNotMatch(l, /^\s*::|##\[|##vso\[/i, l); assert.ok(!l.includes('\u001b')); } }
  assert.equal((await dixi(['status'], { env: { DIXI_TOKEN: 'dixi_a\n::add-mask::x' } })).code, 2);
});

test('no refusal at the command line names a tool of the AI', () => {
  const src = fs.readFileSync(path.join(APP, 'ai', 'mcp.js'), 'utf8'), part = src.slice(src.indexOf('function checkFiles('), src.indexOf('\n}', src.indexOf('function createReport(')));
  const said = [...part.matchAll(/new ToolError\((.*)\);/g)].map((m) => G._plain(m[1].replace(/^['"`]|['"`]$/g, ''))); assert.ok(said.length > 20, String(said.length));
  for (const s of said) assert.doesNotMatch(s, TOOL_NAMES);
});
