// Alerts on a number (alerts.js): through the real server, a real refresh and a stand-in for Telegram.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const A = require('../delivery/alerts.js');

const APP = path.join(__dirname, '..'), SECRET = 'test-proxy-secret-alerts-' + process.pid;
const ADMIN = 'admin@example.com', USER = 'user@example.com', TOKEN = '123456789:' + 'A'.repeat(35);
let PORT = 0, child = null, tg = null, work = '', logs = '', down = false;
const sent = [], slack = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function call(p, { as = ADMIN, method = 'GET', body, raw } = {}) {
  const headers = { 'x-dixi-proxy-secret': SECRET, 'x-remote-user': as };
  if (body !== undefined) headers['content-type'] = 'application/json';
  const r = await fetch(`http://127.0.0.1:${PORT}${p}`, { method, headers, body: raw || (body === undefined ? undefined : JSON.stringify(body)), redirect: 'manual' });
  const text = await r.text(); let json = null; try { json = JSON.parse(text); } catch (e) { /* not JSON */ }
  return { status: r.status, text, json };
}
const post = (p, body, as) => call(p, { method: 'POST', body, as });
const until = async (what, fn) => { for (let i = 0; i < 300; i++) { const v = await fn(); if (v) return v; await sleep(100); } throw new Error('timed out: ' + what + '\n' + logs.slice(-2500)); };
async function fill(csv) {
  const c = await post('/_datasets/check', { code: 'sales', fileName: 'sales.csv', b64: Buffer.from(csv).toString('base64') });
  assert.equal(c.json && c.json.ok, true, c.text);
  assert.equal((await post('/_datasets/commit', { token: c.json.token })).status, 200);
}
const list = async () => (await call('/_alerts?report=shop')).json;
/** Refresh and wait until the alerts have looked at the new version. */
async function refresh() {
  const t = Math.max(0, ...(await list()).alerts.map((a) => a.at));
  assert.equal((await post('/_rebuild?id=shop', { overwrite: true })).status, 200);
  await until('alerts after the refresh', async () => (await list()).alerts.filter((a) => a.enabled).every((a) => a.at > t));
  await sleep(150);
}
const PAGE = '<!doctype html><html><head><title>t</title></head><body><h1 id="c">Shop</h1><script>async function ingestInlineGz(l){}</script></body></html>';
const PKG = { note: 'a small report with two numbers', title: 'Shop', files: [
  { path: 'spec.json', content: JSON.stringify({ title: 'Shop', builder: 'builder/report.html', queries: [{ label: 'days', connection: 'dixi', file: 'queries/days.sql' }],
    model: { columns: { revenue: { label: 'Revenue' }, cost: { label: 'Cost' }, region: { label: 'Region', use: 'filter' }, day: { label: 'Day' } },
      metrics: [{ id: 'revenue', name: 'Revenue', formula: 'SUM([Revenue])', format: 'money', desc: 'Sales of the day', good: 'up' }, { id: 'margin', name: 'Gross margin', formula: '(SUM([Revenue]) - SUM([Cost])) / SUM([Revenue])', format: 'pct', desc: 'What is left' }],
      visuals: { c: { title: 'Shop', metrics: ['revenue', 'margin'] } } } }) },
  { path: 'queries/days.sql', content: 'SELECT day, region, SUM(revenue) AS revenue, SUM(cost) AS cost FROM sales GROUP BY day, region' },
  { path: 'builder/report.html', content: PAGE }] };
const D1 = 'day,region,revenue,cost\n2026-12-01,North,600,300\n2026-12-01,South,500,300\n';
const TO = { bot: 'news', chatId: '-1001234567890', topicId: '' };
const day2 = (n, s) => `${D1}2026-12-02,North,${n},100\n2026-12-02,South,${s},100\n`;

test.before(async () => {
  tg = http.createServer((q, r) => { let b = ''; q.on('data', (c) => { b += c; }); q.on('end', () => {
    const m = q.url.split('/').pop(); r.setHeader('content-type', 'application/json');
    if (q.url.startsWith('/hooks/')) { slack.push([q.url, JSON.parse(b)]); if (/gone/.test(q.url)) { r.statusCode = 404; return r.end('no_service'); } return r.end('ok'); }
    if (m === 'getMe') return r.end(JSON.stringify({ ok: true, result: { username: 'news_bot' } }));
    if (down) { r.statusCode = 403; return r.end(JSON.stringify({ ok: false, description: 'Forbidden: bot was kicked from the group chat' })); }
    sent.push(JSON.parse(b)); r.end(JSON.stringify({ ok: true, result: {} })); }); });
  await new Promise((r) => tg.listen(0, '127.0.0.1', r));
  work = fs.mkdtempSync(path.join(os.tmpdir(), 'dixi-alerts-'));
  const s = http.createServer(); await new Promise((r) => s.listen(0, '127.0.0.1', r)); PORT = s.address().port; await new Promise((r) => s.close(r));
  const env = Object.assign({}, process.env, { PORT: String(PORT), DIXI_BIND: '127.0.0.1', WORK_DIR: work, DATA_DIR: path.join(work, '_data'), DIXI_PROXY_SECRET: SECRET, ADMIN_EMAILS: ADMIN,
    DIXI_SECRET_KEY: 'k'.repeat(44), NODE_ENV: 'test', DIXI_TELEGRAM_API: `http://127.0.0.1:${tg.address().port}`, DIXI_ALERT_RETRY_MS: '0,20', DIXI_WEBHOOK_HOSTS: `127.0.0.1:${tg.address().port}`, DIXI_PUBLIC_URL: 'https://reports.example.com/' });
  child = spawn(process.execPath, ['-r', './dixi-auth.js', 'server.js'], { cwd: APP, env, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.on('data', (b) => { logs += b; }); child.stderr.on('data', (b) => { logs += b; });
  await until('the server', async () => { try { return (await fetch(`http://127.0.0.1:${PORT}/healthz`)).ok; } catch (e) { return false; } });
  const T = (name, type) => ({ name, type });
  assert.equal((await post('/_datasets/save', { isNew: true, code: 'sales', name: 'sales', mode: 'replace', columns: [T('day', 'STRING'), T('region', 'STRING'), T('revenue', 'NUMBER'), T('cost', 'NUMBER')] })).status, 200);
  await fill(D1);
  const raw = Buffer.from(JSON.stringify(PKG));
  const u = await call(`/_upload_pkg?id=shop&seq=1&total=1&sha256=${crypto.createHash('sha256').update(raw).digest('hex')}`, { method: 'POST', raw: zlib.gzipSync(raw) });
  assert.equal(u.status, 200, u.text);
  await until('the preview', async () => ((await call('/_status')).json['shop-preview'] || {}).phase === 'san-sang');
  const a = await post('/_pkg_activate', { id: 'shop', periodOk: true }); assert.equal(a.status, 200, a.text);
  const b = await post('/_telegram/bot', { id: 'news', name: 'News', token: TOKEN, isNew: true }); assert.equal(b.status, 200, b.text);
});
test.after(() => { if (child) child.kill(); if (tg) tg.close(); try { fs.rmSync(work, { recursive: true, force: true }); } catch (e) { /* ignore */ } });

test('when a limit is crossed and which message it calls for', () => {
  assert.equal(A.crossed({ op: 'below', limit: 10 }, 9), true); assert.equal(A.crossed({ op: 'below', limit: 10 }, 10), false);
  assert.equal(A.crossed({ op: 'drop', limit: 20 }, 80, 100), true); assert.equal(A.crossed({ op: 'drop', limit: 20 }, 81, 100), false);
  assert.equal(A.crossed({ op: 'rise', limit: 50 }, -5, -10), true, 'from −10 to −5 is up by half');
  assert.equal(A.crossed({ op: 'drop', limit: 20 }, 80, undefined), null, 'nothing to compare with'); assert.equal(A.crossed({ op: 'rise', limit: 20 }, 5, 0), null);
  const once = { repeat: 'once', state: { told: true, toldDay: '2026-12-01' } }, daily = { repeat: 'day', state: { told: true, toldDay: '2026-12-01' } };
  assert.equal(A.decide(once, true, '2026-12-02'), ''); assert.equal(A.decide(daily, true, '2026-12-02'), 'alert'); assert.equal(A.decide(daily, true, '2026-12-01'), '');
  assert.equal(A.decide(once, false, '2026-12-02'), 'back'); assert.equal(A.decide({ repeat: 'once' }, false, 'x'), ''); assert.equal(A.decide(once, null, 'x'), '');
  const rows = [{ d: '2026-12-01', r: 'N' }, { d: '2026-12-02', r: 'N' }, { d: '2026-12-02', r: 'S' }];
  assert.equal(A.narrow(rows, { d: '@latest' }).length, 2); assert.equal(A.narrow(rows, { d: '@latest', r: 'S' }).length, 1);
});

test('only admins; wrong settings are refused with the reason', async () => {
  for (const [p, b] of [['/_alerts?report=shop'], ['/_alerts/save', { report: 'shop' }], ['/_alerts/test', { report: 'shop' }]]) assert.equal((b ? await post(p, b, USER) : await call(p, { as: USER })).status, 403, p);
  const d = await list();
  assert.deepEqual(d.metrics.map((m) => [m.name, m.format]), [['Revenue', 'money'], ['Gross margin', 'pct']]); assert.deepEqual(d.bots, [{ id: 'news', name: 'News' }]);
  const ok = { report: 'shop', metric: 'revenue', op: 'below', limit: 1000, to: TO };
  for (const [change, why] of [[{ metric: 'nothing' }, /Select a number/], [{ limit: '' }, /limit/], [{ limit: 'abc' }, /limit/], [{ op: 'like' }, /condition/], [{ op: 'drop', limit: 0 }, /more than 0/], [{ to: { bot: 'x', chatId: '1234' } }, /Select where to send/], [{ to: { hook: 'wh-none' } }, /Select a channel/],
    [{ to: { bot: 'news', chatId: 'hello' } }, /Chat ID/], [{ where: { nope: '1' } }, /no column "nope"/], [{ metric: '', dataset: 'days', fn: 'sum', column: 'region' }, /not a number column/], [{ report: 'other' }, /Report not found/]]) {
    const r = await post('/_alerts/save', Object.assign({}, ok, change)); assert.equal(r.status, 400, JSON.stringify(change)); assert.match(r.json.error, why);
  }
  assert.equal((await list()).alerts.length, 0);
});

test('one message when the limit is crossed, silence while it lasts, one when it is back', async () => {
  const s = await post('/_alerts/save', { report: 'shop', metric: 'revenue', where: { day: '@latest' }, op: 'below', limit: 1000, repeat: 'once', to: TO }); assert.equal(s.status, 200, s.text);
  assert.equal(s.json.alert.now, '1,100'); assert.equal(sent.length, 0, 'saving sends nothing');
  const m = await post('/_alerts/save', { report: 'shop', metric: 'margin', where: { day: '@latest', region: 'North' }, op: 'above', limit: 0.6, repeat: 'once', to: TO, name: 'Margin <North>' }); assert.equal(m.status, 200, m.text);
  assert.equal(m.json.alert.now, '50%');
  await refresh(); assert.equal(sent.length, 0, 'within the limits');
  await fill(day2(200, 300)); await refresh();
  assert.equal(sent.length, 1, JSON.stringify(sent));
  assert.equal(sent[0].chat_id, TO.chatId); assert.match(sent[0].text, /Revenue below 1,000/); assert.match(sent[0].text, /Now <b>500<\/b>/); assert.match(sent[0].text, /https:\/\/reports\.example\.com\/r\/shop/);
  await refresh(); assert.equal(sent.length, 1, 'not again');
  await fill(day2(900, 300)); await refresh();
  assert.equal(sent.length, 3); assert.ok(sent.some((x) => /Back to normal: Revenue below 1,000/.test(x.text)));
  const n = sent.find((x) => /Margin &lt;North&gt;/.test(x.text)); assert.ok(n, 'a name is escaped'); assert.match(n.text, /Now <b>88\.9%<\/b>/); assert.match(n.text, /above 60% · region = North/);
});

test('a message that cannot be sent, or a number that is gone, shows on Health and is tried again', async () => {
  sent.length = 0; down = true; await fill(day2(100, 100)); await refresh();
  let is = (await call('/_health/board')).json.issues.filter((i) => i.kind === 'alert');
  assert.equal(is.length, 2, JSON.stringify(is)); assert.match(is[0].detail, /kicked from the group/); assert.equal(sent.length, 0);
  down = false; await refresh();
  assert.ok(sent.some((x) => /Revenue below 1,000/.test(x.text)), 'told at the next refresh'); assert.equal((await call('/_health/board')).json.issues.filter((i) => i.kind === 'alert').length, 0);
  const c = await post('/_alerts/save', { report: 'shop', metric: '', dataset: 'days', fn: 'sum', column: 'cost', where: { region: 'West' }, op: 'above', limit: 5, to: TO }); assert.equal(c.status, 200, c.text);
  assert.equal(c.json.alert.name, 'Cost (West) above 5'); assert.match(c.json.alert.error, /No rows match/); assert.ok((await call('/_health/board')).json.issues.some((i) => /cannot be calculated/.test(i.title)));
  assert.equal((await post('/_alerts/delete', { id: c.json.alert.id })).status, 200);
});

test('test message, pause, and a bot in use cannot be deleted', async () => {
  sent.length = 0; const a = (await list()).alerts[0];
  assert.deepEqual((await post('/_alerts/try', { report: 'shop', metric: 'revenue', where: { day: '@latest' }, op: 'below', limit: 1000 })).json, { value: '200', over: true });
  assert.equal((await post('/_alerts/test', { id: a.id, report: 'shop', metric: 'revenue', where: { day: '@latest' }, op: 'below', limit: 1000, to: TO })).json.ok, true);
  assert.equal(sent.length, 1); assert.match(sent[0].text, /Test alert/);
  const b = await post('/_telegram/bot/delete', { id: 'news' }); assert.equal(b.status, 409); assert.match(b.json.error, /Used by alerts: /);
  for (const x of (await list()).alerts) assert.equal((await post('/_alerts/toggle', { id: x.id, enabled: false })).status, 200);
  sent.length = 0; await fill(day2(1, 1)); assert.equal((await post('/_rebuild?id=shop', { overwrite: true })).status, 200); await sleep(1500);
  assert.equal(sent.length, 0, 'paused'); assert.equal((await post('/_alerts/toggle', { id: 'nope', enabled: true })).status, 404);
});

test('Slack: an alert and a scheduled link through a webhook; its address never comes back', async () => {
  const base = `http://127.0.0.1:${tg.address().port}/hooks/`, bad = async (b, why) => { const r = await post('/_telegram/hook', b); assert.equal(r.status, 400, r.text); assert.match(r.json.error, why); };
  await bad({ kind: 'slack', name: 'x', url: 'https://example.com/services/T/B/1234567' }, /Not a Slack webhook/); await bad({ kind: 'slack', name: '', url: base + 'ok' }, /Enter a name/); await bad({ kind: 'irc', name: 'x', url: base }, /Select Slack/);
  assert.equal((await post('/_telegram/hook', { kind: 'slack', name: 'x', url: base + 'ok' }, USER)).status, 403);
  const h = await post('/_telegram/hook', { kind: 'slack', name: '#sales', url: base + 'secret-ok' }); assert.equal(h.status, 200, h.text);
  assert.equal((await post('/_telegram/hook/test', { id: h.json.id, name: '#sales' })).json.ok, true, 'the saved address is used'); assert.match(slack[0][1].text, /Test message from Dixi/);
  const list0 = await call('/_telegram'); assert.deepEqual(list0.json.hooks, [{ id: h.json.id, name: '#sales', kind: 'slack', usedBy: 0 }]); assert.doesNotMatch(list0.text, /secret-ok/);
  assert.doesNotMatch(fs.readFileSync(path.join(work, '_data', 'telegram.json'), 'utf8'), /secret-ok/, 'encrypted on disk');
  const a = await post('/_alerts/save', { report: 'shop', metric: 'revenue', where: { day: '@latest' }, op: 'below', limit: 1000, name: '<!channel> *low*', to: { hook: h.json.id } }); assert.equal(a.status, 200, a.text);
  slack.length = 0; await refresh(); assert.equal(slack.length, 1); const t = slack[0][1].text;
  assert.match(t, /\*&lt;!channel&gt; low\*/, 'nobody is called by a name'); assert.match(t, /Now \*2\*/); assert.match(t, /<https:\/\/reports\.example\.com\/r\/shop\|Open the report>/);
  const j = { report: 'shop', hook: h.json.id, time: '08:00', repeat: 'daily', format: 'file', note: 'Morning' };
  slack.length = 0; const s = await post('/_telegram/test', j); assert.deepEqual([s.json.ok, s.json.mode], [true, 'link'], s.text); assert.match(slack[0][1].text, /Morning/);
  assert.equal((await post('/_telegram/job', j)).status, 200);
  const del = await post('/_telegram/hook/delete', { id: h.json.id }); assert.equal(del.status, 409); assert.match(del.json.error, /2 schedules or alerts use "#sales"/);
  assert.equal((await post('/_telegram/hook', { id: h.json.id, name: '#sales', url: base + 'gone-secret' })).status, 200);
  const f = await post('/_telegram/test', j); assert.equal(f.json.ok, false); assert.match(f.json.error, /webhook was removed/); assert.doesNotMatch(f.text, /secret/);
});

test('Teams: the card, the addresses accepted, and errors in words', async () => {
  const W = require('../delivery/webhooks.js'), url = 'https://prod-12.westeurope.logic.azure.com:443/workflows/abc/triggers/manual/paths/invoke?sig=SECRET';
  assert.equal(W.checkUrl('teams', url), ''); assert.equal(W.checkUrl('teams', 'https://default1.2.environment.api.powerplatform.com:443/powerautomate/automations/direct/workflows/x'), '');
  assert.match(W.checkUrl('teams', 'https://acme.webhook.office.com/webhookb2/abc'), /switched off in May 2026/);
  for (const [k, u] of [['teams', 'https://evil-azure.com/workflows/abcdef'], ['teams', 'https://169.254.169.254/latest/meta-data'], ['teams', url.replace('https', 'http')], ['slack', 'https://hooks.slack.com.evil.example/services/T/B/x'], ['slack', 'https://a:b@hooks.slack.com/services/T/B/x'], ['slack', 'nonsense'], ['x', url]]) assert.notEqual(W.checkUrl(k, u), '', u);
  const m = { icon: '⚠️', title: '[click](http://x) **Low**', lines: [[['Now '], ['5', true]], null], link: { url: 'https://r.example/r/a', text: 'Open' } }, card = W.forTeams(m).attachments[0];
  assert.equal(card.contentType, 'application/vnd.microsoft.card.adaptive'); assert.equal(card.content.body[0].text, '⚠️ (click)(http://x) Low'); assert.equal(card.content.body[1].text, 'Now **5**'); assert.equal(card.content.body.length, 2); assert.equal(card.content.actions[0].url, m.link.url);
  const old = global.fetch, answer = async (status, body) => { global.fetch = async (u, o) => { answer.sent = [u, o]; return { status, text: async () => body }; }; try { await W.post('teams', url, m); return ''; } catch (e) { return e.message; } finally { global.fetch = old; } };
  assert.equal(await answer(202, ''), ''); assert.equal(answer.sent[1].redirect, 'manual'); assert.match(await answer(401, 'x'), /must allow "Anyone"/); assert.match(await answer(404, ''), /no longer exists/); assert.match(await answer(302, ''), /HTTP 302/);
  global.fetch = async () => { throw new Error('connect ECONNREFUSED ' + url); }; try { await assert.rejects(W.post('teams', url, m), (e) => /cannot be reached/.test(e.message) && !/SECRET/.test(e.message)); } finally { global.fetch = old; }
});
