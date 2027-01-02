// «Build with AI» without a connector: brief → (a chat AI) → answer pasted back → preview. End to end against a real
// Dixi on an empty data folder, plus the reader of chat answers on its own.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { _split: split, _inspect: inspect, _slug: slug, _codeQuote: code } = require('../ai/ai-chat.js');

const PAGE = `<!DOCTYPE html><html><head><title>t</title></head><body><span data-dixi="period"></span><div id="a"></div><script>
var DATA = {};
async function ingestInlineGz(list) { for (const b of list) { const s = new Blob([Uint8Array.from(atob(b), c => c.charCodeAt(0))]).stream().pipeThrough(new DecompressionStream('gzip')); const f = JSON.parse(await new Response(s).text()); DATA[f.name.replace(/\\.json$/, '')] = f.data.rows; } }
</script></body></html>`;

// ── reading an answer ─────────────────────────────────────────────────────────
test('answer: the format of the brief, with Markdown around it and around each file', () => {
  const r = split(['Here you go!', '```text', '===== FILE: spec.json =====', '```json', '{"a":1}', '```', '**===== FILE: queries/main.sql =====**', 'SELECT 1',
    '===== FILE: `builder/report.html` =====', PAGE, '===== END =====', '```', 'Anything else?'].join('\r\n'));
  assert.deepEqual(r.files.map((f) => f.path), ['spec.json', 'queries/main.sql', 'builder/report.html']);
  assert.equal(r.files[0].content, '{"a":1}\n'); assert.equal(r.files[1].content, 'SELECT 1\n'); assert.equal(r.ended, true);
  inspect(r);
});
test('answer: one fenced block per file, name above it or in the first line', () => {
  const r = split(['### 1. `spec.json`', '```json', '{"a":1}', '```', 'And the query:', '```sql', '-- queries/main.sql', 'SELECT 1', '```', '**builder/report.html**', '', '```html', PAGE, '```'].join('\n'));
  assert.deepEqual(r.files.map((f) => f.path), ['spec.json', 'queries/main.sql', 'builder/report.html']); inspect(r);
});
test('answer: an answer cut off, then continued, is put together', () => {
  const half = PAGE.length >> 1, a = '===== FILE: spec.json =====\n{}\n===== FILE: builder/report.html =====\n' + PAGE.slice(0, half);
  assert.throws(() => inspect(split(a)), /cut off/);
  const r = split(a + PAGE.slice(half) + '\n===== END =====');
  inspect(r); assert.match(r.files[1].content, /<\/html>\n$/);
});
test('answer: nothing in it, no loader, or a library from the internet', () => {
  assert.throws(() => inspect(split('Sure! What is your revenue column?')), /No files found/);
  const w = (h) => split(`===== FILE: spec.json =====\n{}\n===== FILE: builder/report.html =====\n${h}\n===== END =====`);
  assert.throws(() => inspect(w('body { margin: 0 }\nShopee failed deliveries')), /Use the Copy button/);
  assert.throws(() => inspect(w('<html></html>')), /ingestInlineGz/);
  assert.throws(() => inspect(w(PAGE.replace('<head>', '<head><script src="https://cdn.example.com/chart.js"></script>'))), /self-contained/);
  assert.deepEqual(split('===== FILE: ../../etc/passwd =====\nx\n===== END =====').files, []);
  assert.equal(code('day'), '`day`'); assert.equal(code('`p`.`s`.`t`'), '`` `p`.`s`.`t` ``');      // BigQuery names keep their own backticks
  assert.equal(slug('Doanh thu tháng — Đà Nẵng'), 'doanh-thu-thang-da-nang');
});

// ── end to end ───────────────────────────────────────────────────────────────
const APP = path.join(__dirname, '..'), SECRET = 'test-proxy-secret-aichat-' + process.pid;
const ADMIN = 'admin@example.com', ED = 'editor@example.com', OTHER = 'other@example.com', GUEST = 'guest';
let PORT = 0, child = null, work = '', logs = '';
const { freePort } = require('./lib/port.js');
async function call(pathname, { as = ADMIN, method = 'GET', body } = {}) {
  const headers = { 'x-dixi-proxy-secret': SECRET, 'x-remote-user': as };
  if (body !== undefined) headers['content-type'] = 'application/json';
  const r = await fetch(`http://127.0.0.1:${PORT}${pathname}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), redirect: 'manual' });
  const text = await r.text(); let json = null; try { json = JSON.parse(text); } catch (e) { /* not JSON */ }
  return { status: r.status, text, json };
}
const post = (p, body, as) => call(p, { method: 'POST', body, as });
const until = async (what, fn) => { for (let i = 0; i < 300; i++) { const v = await fn(); if (v) return v; await new Promise((r) => setTimeout(r, 100)); } throw new Error(`timed out: ${what}\n` + logs.slice(-2500)); };
const day = (n) => new Date(Date.now() + 7 * 3600000 - n * 86400000).toISOString().slice(0, 10);
const built = (id) => until('preview of ' + id, async () => { const s = (await call('/_ai/status?report=' + id)).json; return s && s.preview && ['san-sang', 'loi'].includes(s.preview.phase) && s.preview; });

test.before(async () => {
  work = fs.mkdtempSync(path.join(os.tmpdir(), 'dixi-aichat-')); PORT = await freePort();
  const env = Object.assign({}, process.env, { PORT: String(PORT), DIXI_BIND: '127.0.0.1', WORK_DIR: work, DATA_DIR: path.join(work, '_data'), DIXI_PROXY_SECRET: SECRET,
    ADMIN_EMAILS: ADMIN, DIXI_GUEST_USER: GUEST, DIXI_SECRET_KEY: 'k'.repeat(44), NODE_ENV: 'test', REBUILD_AT: '23:59' });
  child = spawn(process.execPath, ['-r', './dixi-auth.js', 'server.js'], { cwd: APP, env, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.on('data', (b) => { logs += b; }); child.stderr.on('data', (b) => { logs += b; });
  await until('start', async () => { try { return (await fetch(`http://127.0.0.1:${PORT}/healthz`)).ok; } catch (e) { if (child.exitCode !== null) throw new Error(logs.slice(-3000)); return false; } });
  const s = await post('/_datasets/save', { isNew: true, code: 'sales', name: 'Sales', mode: 'replace', columns: [{ name: 'day', type: 'DATE' }, { name: 'region', type: 'TEXT' }, { name: 'revenue', type: 'NUMBER' }] });
  assert.equal(s.status, 200, s.text);
  const csv = 'day,region,revenue\n' + Array.from({ length: 100 }, (x, i) => `${day(i + 1)},SecretRegion${i % 3},1`).join('\n') + '\n';
  const c = await post('/_datasets/check', { code: 'sales', fileName: 's.csv', b64: Buffer.from(csv).toString('base64') });
  assert.equal((await post('/_datasets/commit', { token: c.json.token })).status, 200);
});
test.after(() => { if (child) child.kill(); try { fs.rmSync(work, { recursive: true, force: true }); } catch (e) { /* ignore */ } });

const ASK = { title: 'Daily sales', want: 'Revenue by region and day, with a filter by region', connection: 'dixi', tables: [{ schema: 'main', table: 'sales' }], measures: 'so_far', window: '30_days', runs: 'once_a_day', compare: 'none' };
/** What an AI writes from the brief: its spec.json filled in, the SQL, and the page: declared, or (`html`) a file of its own. */
const answer = (brief, sql, html = PAGE) => {
  const spec = JSON.parse(/## spec\.json[\s\S]*?```json\n([\s\S]*?)\n```/.exec(brief)[1]);
  if (html) { delete spec.page; delete spec.model; spec.builder = 'builder/report.html'; }
  else Object.assign(spec, { model: { metrics: [{ id: 'revenue', name: 'Revenue', formula: 'SUM([revenue])', good: 'up' }] }, page: { filters: ['region'], blocks: [
    { chart: 'kpi', metric: 'revenue', query: 'main', compare: 'previous', period: 'all' }, { chart: 'line', metric: 'revenue', query: 'main', by: 'day' }, { chart: 'hbar', metric: 'revenue', query: 'main', by: 'region' }] } });
  const filter = /filters with `([^`]+)`/.exec(brief)[1];
  return `Here is your report:\n\`\`\`text\n===== FILE: spec.json =====\n${JSON.stringify(spec, null, 1)}\n===== FILE: queries/main.sql =====\n${sql || `SELECT day, region, SUM(revenue) AS revenue FROM sales WHERE ${filter} GROUP BY day, region ORDER BY day`}\n${html ? `===== FILE: builder/report.html =====\n${html}\n` : ''}===== END =====\n\`\`\``;
};

test('brief: columns, agreed dates and format — rows only when asked for', async () => {
  const r = await post('/_ai/brief', ASK);
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.code, 'daily-sales');
  for (const x of [/`region`/, /`revenue`/, /"window": "30_days"/, /\{\{from_date\}\}/, /===== FILE: queries\/main\.sql =====/, /which chart shows which metric/, /"page": \{\}/, /SQLite/]) assert.match(r.json.brief, x);
  assert.doesNotMatch(r.json.brief, /ingestInlineGz|data-dixi|<style|builder\//, 'the AI is not asked for HTML');
  assert.doesNotMatch(r.json.brief, /SecretRegion/, 'data rows left Dixi without being asked for');
  assert.doesNotMatch(r.json.brief, /admin@example\.com/);
  assert.match((await post('/_ai/brief', { ...ASK, sample: true })).json.brief, /SecretRegion/);
  assert.doesNotMatch(r.json.brief, /_batch_id|prev\.sql/);
  const c = (await post('/_ai/brief', { ...ASK, compare: 'previous_month' })).json.brief;
assert.match(c, /"compare": "query:prev"/);
  assert.match(c, /"day"? >= '\{\{prev_from_date\}\}' AND "?day"? < '\{\{prev_to_date\}\}'/); assert.match(c, /===== FILE: queries\/prev\.sql =====/); assert.match(c, /"label": "prev"/);
  assert.equal((await post('/_ai/brief', { ...ASK, want: '' })).status, 422);
  // A layout picked from the list is a request in itself, and wins over a code in the text.
  const saved = (await post('/_dash/save', { name: 'Sales layout', note: 'first version', spec: { title: 'Sales layout', blocks: [{ id: 'b1', chart: 'kpi', title: 'Revenue', w: 4, h: 120 }] } })).json, code = `${saved.code}-v1`;
  const lay = await post('/_ai/brief', { ...ASK, want: '', layout: code });
  assert.equal(lay.status, 200, lay.text); assert.ok(lay.json.brief.includes(`Draw the charts of layout ${code}`)); assert.match(lay.json.brief, /"chart": "kpi",\s+"title": "Revenue"[\s\S]*ask the person/); assert.ok(lay.json.brief.includes(`The report drawn in layout ${code}.`));
  assert.notEqual((await post('/_ai/brief', { ...ASK, layout: 'DB-9999-v1' })).status, 200); assert.equal((await post('/_ai/brief', { ...ASK, want: '', layout: 'x' })).status, 422);
  assert.equal((await post('/_ai/brief', { ...ASK, tables: [{ schema: 'main', table: 'nope' }] })).status, 422);
  assert.ok((await post('/_ai/brief', { ...ASK, window: undefined })).json.ask.some((q) => q.id === 'window'), 'a date rule was chosen for the person');
});

test('paste: a new report becomes a preview with real numbers, and only a person publishes it', async () => {
  const { brief, code, title } = (await post('/_ai/brief', ASK)).json;
  const r = await post('/_ai/paste', { code, title, text: answer(brief, '', ''), note: 'test' });
  assert.equal(r.status, 200, r.text); assert.equal(r.json.preview, 'daily-sales-preview');
  const s = await built(code); assert.equal(s.phase, 'san-sang', JSON.stringify(s));
  assert.equal((await call('/r/daily-sales', { as: OTHER })).status, 404);
  assert.equal((await post('/_pkg_activate', { id: code, periodOk: true })).status, 200);
  const page = await call('/r/daily-sales'); assert.equal(page.status, 200);
  for (const x of [/id="dixi-page"/, /window\.DixiChart|root\.DixiChart/, /id="dixi-model"/, /Revenue by region/]) assert.match(page.text, x);
});

test('rows per person: every brief explains the "rls" block, and an answer written from it limits the rows', async () => {
  const { brief } = (await post('/_ai/brief', { ...ASK, title: 'Own region', want: 'Revenue per day. Each manager sees only their own region.' })).json;
  const part = /## Who sees which rows\n([\s\S]*?)\n## /.exec(brief)[1];
  assert.match(part, /sees every row, unless/); assert.match(part, /ASK first/); assert.match(part, /"public"/); assert.doesNotMatch(part, /@/);
  // The example of the brief, taken as it stands, is a block Dixi accepts.
  const rls = JSON.parse(`{${/```json\n([\s\S]*?)\n```/.exec(part)[1]}}`).rls, two = JSON.parse(`{${/match both\): (.*)\.$/m.exec(part)[1]}}`).rls;
  for (const r of [rls, two]) assert.equal(require('../access/rls.js').checkSpec({ queries: [{ label: 'main', file: 'queries/main.sql' }], rls: r }), '');
  const text = answer(brief, '', '').replace('"queries": [', `"rls": ${JSON.stringify(rls)},\n "queries": [`);
  const r = await post('/_ai/paste', { code: 'own-region', title: 'Own region', text });
  assert.equal(r.status, 200, r.text); assert.equal((await built('own-region')).phase, 'san-sang');
  assert.equal((await post('/_pkg_activate', { id: 'own-region', periodOk: true })).status, 200);
  const rules = (await call('/_rls?id=own-region')).json; assert.equal(rules.dimension, 'region', JSON.stringify(rules).slice(0, 300));
  // Asked for later: in the open chat (fix) and for a published report (change). A repair leaves the block alone.
  const base = r.json.text;
  const later = (await post('/_ai/fix', { base, want: 'Each manager sees only their own region' })).json.message;
  assert.match(later, /## Who sees which rows/); assert.match(later, /"rls"[^\n]*unless the change is about them/);
  const repair = (await post('/_ai/fix', { base, error: 'no such column: regio' })).json.message;
  assert.doesNotMatch(repair, /## Who sees which rows/); assert.match(repair, /"rls", labels and connections in spec\.json as they are\./);
  assert.match((await post('/_ai/brief', { report: 'daily-sales', want: 'Each manager sees only their own region' })).json.brief, /## Who sees which rows/);
});

test('compare: the header names the dates of the report, not the dates it is compared with', async () => {
  const { brief } = (await post('/_ai/brief', { ...ASK, title: 'Compared', compare: 'previous_month' })).json, now = /"day"? >= '\{\{from_date[^`]+/.exec(brief)[0], f = now[0] === '"' ? now : '"' + now;
  const sql = `SELECT day, region, revenue FROM sales WHERE ${f.replace(/^"+/, '"')}`;
  const text = answer(brief, sql).replace('===== FILE: builder', `===== FILE: queries/prev.sql =====\n${sql.replace('{{from', '{{prev_from').replace('{{to', '{{prev_to')}\n===== FILE: builder`)
    .replace('"file": "queries/prev.sql"', '"file": "queries/prev.sql", "time": "day"');                     // what an AI tends to add
  const r = await post('/_ai/paste', { code: 'compared', title: 'Compared', text });
  assert.equal(r.status, 200, r.text); assert.equal((await built('compared')).phase, 'san-sang');
  const d = /Data (\d\d\/\d\d\/\d{4}) → (\d\d\/\d\d\/\d{4})/.exec(JSON.stringify((await call('/_ai/status?report=compared')).json));
  assert.equal(d[2], day(1).split('-').reverse().join('/'), `header says ${d[0]}`);
});

test('paste: the checks of the connector apply — writes, unknown connections, broken SQL', async () => {
  const { brief, title } = (await post('/_ai/brief', ASK)).json, go = (text, as) => post('/_ai/paste', { code: 'bad-one', title, text }, as);
  assert.match((await go(answer(brief, 'DELETE FROM sales'))).json.error, /SELECT/);
  assert.match((await go(answer(brief).replace('"connection": "dixi"', '"connection": "other-db"'))).json.error, /No connection/);
  assert.match((await go(answer(brief).replace(/"period": \{[\s\S]*?\},/, ''))).json.error, /period/);
  assert.equal((await go('hello')).status, 422);
  const ok = await go(answer(brief, "SELECT day, no_such_column FROM sales WHERE day >= '{{from_date}}' AND day < '{{to_date}}'"));
  assert.equal(ok.status, 200, ok.text);
  const s = await built('bad-one'); assert.equal(s.phase, 'loi'); assert.match(JSON.stringify(s), /no_such_column/);
});

test('fix: the request carries the files, and the answer may hold only the file it changed', async () => {
  const { brief } = (await post('/_ai/brief', { ...ASK, title: 'Fix me' })).json;
  const first = await post('/_ai/paste', { code: 'fix-me', title: 'Fix me', text: answer(brief) });
  assert.equal(first.status, 200, first.text); await built('fix-me');
  const base = first.json.text, m = await post('/_ai/fix', { base, error: 'ReferenceError: m is not defined (in lineChart, called from draw)' });
  assert.equal(m.status, 200, m.text);
  for (const x of [/m is not defined/, /===== FILE: spec\.json =====/, /===== FILE: queries\/main\.sql =====/, /CHANGED/, /ingestInlineGz/]) assert.match(m.json.message, x);
  assert.doesNotMatch(m.json.message, /SecretRegion/);
  const only = `===== FILE: builder/report.html =====\n${PAGE.replace('<body>', '<body><!-- fixed -->')}\n===== END =====`;
  assert.match((await post('/_ai/paste', { code: 'fix-me', title: 'Fix me', text: only })).json.error, /spec\.json/, 'without the base a lone file is not a package');
  const second = await post('/_ai/paste', { code: 'fix-me', title: 'Fix me', text: only, base });
  assert.equal(second.status, 200, second.text); assert.equal(second.json.version, 'v2'); assert.match(second.json.text, /fixed[\s\S]*|main\.sql/); assert.match(second.json.text, /queries\/main\.sql/);
  assert.equal((await built('fix-me')).phase, 'san-sang');
  // moving to a declared page: the answer holds spec.json only, and the old page goes with it
  const spec = JSON.parse(/## spec\.json[\s\S]*?```json\n([\s\S]*?)\n```/.exec(brief)[1]);
  Object.assign(spec, { model: { metrics: [{ id: 'revenue', name: 'Revenue', formula: 'SUM([revenue])' }] }, page: { blocks: [{ chart: 'hbar', metric: 'revenue', query: 'main', by: 'region' }] } });
  const moved = await post('/_ai/paste', { code: 'fix-me', title: 'Fix me', text: `===== FILE: spec.json =====\n${JSON.stringify(spec, null, 1)}\n===== END =====`, base });
  assert.equal(moved.status, 200, moved.text); assert.doesNotMatch(moved.json.text, /builder\//); assert.equal((await built('fix-me')).phase, 'san-sang');
  assert.match((await post('/_ai/fix', { base, want: 'One colour per region in every chart' })).json.message, /What should be different[\s\S]*One colour per region/);
  assert.equal((await post('/_ai/fix', { base })).status, 422);
  assert.match((await post('/_ai/fix', { text: base.slice(0, base.length - 60), error: 'cut off' })).json.message, /Continue exactly where you stopped/);
  assert.match((await post('/_ai/fix', { text: 'Sorry, what?', error: 'No files found' })).json.message, /could not use your reply/);
});

/** Run the script Dixi puts into a built page the way the dialog does (#dixi-check), with just enough of a browser around it. */
async function check(html, page) {
  const boot = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]).find((t) => t.includes('page-check'));
  assert.ok(boot, 'the page has no self-check');
  const on = {}, sent = [], sel = { id: 'region', disabled: false, options: [1, 2], selectedIndex: 0, getAttribute: () => 'Region', dispatchEvent(e) { if (e.type === 'change') page.change(this.selectedIndex); } };
  const win = { parent: { postMessage: (m) => sent.push(m) }, addEventListener: (k, f) => { (on[k] = on[k] || []).push(f); } };
  const document = { addEventListener: (k, f) => { (on[k] = on[k] || []).push(f); }, getElementById: () => null, documentElement: { scrollWidth: 500, clientWidth: 500 }, querySelector: () => sel, querySelectorAll: () => [sel] };
  class Event { constructor(type) { this.type = type; } }
  const d0 = sel.dispatchEvent.bind(sel);
  sel.dispatchEvent = (e) => { try { d0(e); } catch (error) { on.error.forEach((f) => f({ error })); } };      // a browser reports it on window
  new Function('window', 'document', 'location', 'CSS', 'Event', '__INLINE_FILES_GZ__', '__INLINE_FILES_TEN__', 'ingestInlineGz', 'console', boot)(
    win, document, { hash: '#dixi-check' }, { escape: (x) => x }, Event, [], [], page.ingest, { error() {} });
  on.DOMContentLoaded.forEach((f) => f());
  for (let i = 0; i < 40 && !sent.length; i++) await new Promise((r) => setTimeout(r, 50));
  assert.equal(sent.length, 1, 'the page never answered'); return sent[0];
}
test('page check: a page that does not draw, or breaks when a filter changes, says so', async () => {
  const html = (await call('/r/fix-me-preview')).text;
  function lineChart() { return nowhere; }                                       // eslint-disable-line no-undef
  const good = await check(html, { ingest: async () => {}, change() {} });
  assert.deepEqual([good.ok, good.errors, good.wide], [true, [], false]);
  const bad = await check(html, { ingest: async function ingest() { lineChart(); }, change() {} });
  assert.equal(bad.ok, false); assert.match(bad.errors[0], /ReferenceError: nowhere is not defined \(in lineChart, called from /);
  const filter = await check(html, { ingest: async () => {}, change(i) { if (i) lineChart(); } });
  assert.equal(filter.ok, false); assert.match(filter.errors[0], /nowhere is not defined .*when the filter «Region» changes/);
});

test('change: the brief carries the files, the answer becomes a proposal; rights stay as they are', async () => {
  const b = await post('/_ai/brief', { report: 'daily-sales', want: 'Rename the report title to Sales per day' });
  assert.equal(b.status, 200, b.text); assert.match(b.json.brief, /"blocks": \[/); assert.match(b.json.brief, /write no HTML/);
  assert.doesNotMatch(b.json.brief, /FILE: builder|ingestInlineGz/, 'a declared page has no HTML to change');
  assert.doesNotMatch(b.json.brief, /SecretRegion/);
  const files = /## The files today\s+```text\n([\s\S]*?===== END =====)/.exec(b.json.brief)[1];
  const r = await post('/_ai/paste', { report: 'daily-sales', text: files.replace('Daily sales', 'Sales per day'), note: 'rename' });
  assert.equal(r.status, 200, r.text); assert.equal((await built('daily-sales')).phase, 'san-sang');
  // a viewer, a stranger and the guest
  assert.equal((await post('/_ai/brief', { report: 'daily-sales', want: 'Change the title please' }, OTHER)).status, 422);
  assert.equal((await post('/_ai/brief', ASK, ED)).status, 422, 'someone without the connection got its columns');
  assert.match((await post('/_ai/paste', { code: 'mine', title: 'Mine', text: files }, ED)).json.error, /admin/i);
  assert.equal((await post('/_ai/brief', ASK, GUEST)).status, 403);
  assert.equal((await call('/_ai/status?report=daily-sales', { as: GUEST })).status, 403);
});

test('the design of the organization is in the brief: one word for a page Dixi draws, and nothing when there is none', async () => {
  const brief = async () => (await post('/_ai/brief', { ...ASK, title: 'Looks', want: 'Revenue per day and per region.' })).json.brief; assert.doesNotMatch(await brief(), /has its own look/);
  assert.equal((await post('/_branding', { color: '#0b6e4f' })).status, 200); try { assert.match(await brief(), /This organization has its own look: put `"theme": "company"` into "page"/); } finally { await post('/_branding', { color: '' }); }
});
