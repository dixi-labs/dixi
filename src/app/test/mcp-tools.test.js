// What the MCP tools promise and what they do: the hints a client reads before it asks the person, query_connection (the only tool
// that asks a database directly), and the dashboard tools. Through the real server and the MCP endpoint, with invented data.
//
//   cd build && node --test test/mcp-tools.test.js
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { freePort } = require('./lib/port.js');

const APP = path.join(__dirname, '..'), SECRET = 'test-proxy-secret-mcp-tools-' + process.pid;
const ADMIN = 'admin@example.com', OTHER = 'other@example.com';
const STORES = 620;                                          // more than one answer may hold (500)
const token = {};
let PORT = 0, child = null, work = '', logs = '';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function call(pathname, { as = ADMIN, method = 'GET', body, headers = {} } = {}) {
  const h = Object.assign({ 'x-dixi-proxy-secret': SECRET, 'x-remote-user': as }, headers);
  if (body !== undefined) h['content-type'] = 'application/json';
  const r = await fetch(`http://127.0.0.1:${PORT}${pathname}`, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body), redirect: 'manual' });
  const text = await r.text(); let json = null; try { json = JSON.parse(text); } catch (e) { /* a page */ }
  return { status: r.status, text, json };
}
// On Windows a virus scanner may hold a book for a moment, and replacing it fails. Nothing was changed then: ask again.
async function post(p, body, as) {
  for (let i = 0; ; i++) { const r = await call(p, { method: 'POST', body, as }); if (process.platform !== 'win32' || r.status !== 500 || !/EPERM|EBUSY/.test(r.text) || i >= 10) return r; await sleep(100); }
}
const ok = (r) => { assert.equal(r.status, 200, r.text.slice(0, 600)); return r.json; };
async function rpc(tk, method, params) {
  const r = await call('/mcp', { method: 'POST', as: '', body: { jsonrpc: '2.0', id: 1, method, params }, headers: { authorization: 'Bearer ' + tk, accept: 'application/json' } });
  assert.ok(r.json && r.json.result, r.text.slice(0, 400)); return r.json.result;
}
const tool = async (tk, name, args) => { const x = await rpc(tk, 'tools/call', { name, arguments: args || {} }); return { bad: x.isError, text: x.content[0].text, json: x.structuredContent }; };
const good = async (tk, name, args) => { const x = await tool(tk, name, args); assert.equal(x.bad, false, name + ': ' + x.text.slice(0, 400)); return x.json; };
const refused = async (tk, name, args, re) => { const x = await tool(tk, name, args); assert.equal(x.bad, true, name + ' was not refused: ' + x.text.slice(0, 300)); assert.match(x.text, re); };

const amount = (i) => i + 1;                                 // 1, 2, 3 …: a wrong set of rows gives another total
const region = (i) => (i % 2 ? 'North' : 'South');
const sumOf = (test) => Array.from({ length: STORES }, (_, i) => i).filter(test).reduce((a, i) => a + amount(i), 0);
const TOTAL = sumOf(() => true);

test.before(async () => {
  work = fs.mkdtempSync(path.join(os.tmpdir(), 'dixi-mcp-tools-')); PORT = await freePort();
  child = spawn(process.execPath, ['-r', './dixi-auth.js', 'server.js'], { cwd: APP, stdio: ['ignore', 'pipe', 'pipe'],
    env: Object.assign({}, process.env, { PORT: String(PORT), DIXI_BIND: '127.0.0.1', WORK_DIR: work, DATA_DIR: path.join(work, '_data'), DIXI_PROXY_SECRET: SECRET,
      ADMIN_EMAILS: ADMIN, DIXI_SECRET_KEY: 'k'.repeat(44), DIXI_EXPLORE_PER_MIN: '500', NODE_ENV: 'test' }) });
  child.stdout.on('data', (b) => { logs += b; }); child.stderr.on('data', (b) => { logs += b; });
  let up = false;
  for (let i = 0; i < 200 && !up; i++) { try { up = (await call('/_cockpit')).status === 200; } catch (e) { /* not up */ } if (!up) await sleep(150); }
  assert.ok(up, 'Dixi did not start: ' + logs.slice(-2000));
  ok(await post('/_datasets/save', { isNew: true, code: 'sales', name: 'sales', mode: 'replace',
    columns: [{ name: 'day', type: 'DATE' }, { name: 'store', type: 'STRING' }, { name: 'region', type: 'STRING' }, { name: 'amount', type: 'NUMBER' }] }));
  const rows = Array.from({ length: STORES }, (_, i) => `2026-0${1 + (i % 3)}-15,S${i},${region(i)},${amount(i)}`);
  const c = ok(await post('/_datasets/check', { code: 'sales', fileName: 'sales.csv', b64: Buffer.from(`day,store,region,amount\n${rows.join('\n')}\n`).toString('base64') }));
  ok(await post('/_datasets/commit', { token: c.token }));
  token.admin = ok(await post('/_mcp_tokens', { name: 'all', scope: 'edit', days: 1 })).token;
  token.read = ok(await post('/_mcp_tokens', { name: 'read only', scope: 'read', days: 1 })).token;
  token.other = ok(await post('/_mcp_tokens', { name: 'other', scope: 'read', days: 1 }, OTHER)).token;
});
test.after(() => { if (child) child.kill('SIGKILL'); try { fs.rmSync(work, { recursive: true, force: true }); } catch (e) { /* Windows still holds a file */ } });

// ── hints ───────────────────────────────────────────────────────────────────────────────────────
const HINTS = ['readOnlyHint', 'destructiveHint', 'idempotentHint', 'openWorldHint'];

test('every tool says what a call can do', async () => {
  const { tools } = await rpc(token.admin, 'tools/list');
  assert.ok(tools.length >= 34, tools.length + ' tools');
  const missing = tools.filter((t) => HINTS.some((h) => typeof (t.annotations || {})[h] !== 'boolean')).map((t) => t.name);
  assert.deepEqual(missing, []);
  for (const t of tools) if (t.annotations.readOnlyHint) assert.notEqual(t.annotations.destructiveHint, true, t.name + ' only reads');
});

test('the tools that can replace a past period say so', async () => {
  const { tools } = await rpc(token.admin, 'tools/list');
  for (const name of ['rebuild', 'backfill']) {
    const a = tools.find((t) => t.name === name).annotations;
    assert.deepEqual([a.readOnlyHint, a.destructiveHint], [false, true], name);
  }
});

test('a token that may only read is not offered a tool that edits, except get_version', async () => {
  const { tools } = await rpc(token.read, 'tools/list');
  // get_version marks a version as sent to AI with for_build: true, so it does not call itself read-only
  assert.deepEqual(tools.filter((t) => !t.annotations.readOnlyHint).map((t) => t.name), ['get_version']);
});

// ── query_connection ────────────────────────────────────────────────────────────────────────────
const SALES = { connection: 'dixi', schema: 'main', table: 'sales' };
const ask = (more) => good(token.admin, 'query_connection', Object.assign({}, SALES, more));
/** Requests that all have to be refused, two at a time: a person may not run more at once. */
async function no(cases) {
  const one = ([more, re]) => refused(token.admin, 'query_connection', Object.assign({}, SALES, more), re);
  for (let i = 0; i < cases.length; i += 2) await Promise.all(cases.slice(i, i + 2).map(one));
}

test('query_connection: only for people the connection is shared with', async () => {
  await refused(token.other, 'query_connection', SALES, /not shared with you/);
  await refused(token.admin, 'query_connection', Object.assign({}, SALES, { connection: 'nothing-here' }), /not shared with you|not a SQL connection/);
});

test('query_connection: a schema, table or column the source does not have is refused', async () => {
  await no([
    [{ schema: 'other' }, /Schema not found/],
    [{ table: 'salaries' }, /Table not found/],
    [{ group_by: [{ column: 'city' }] }, /Column "city" not found/],
    [{ measures: [{ fn: 'sum', column: 'profit' }] }, /Column "profit" not found/],
    [{ filters: [{ column: 'city', op: 'in', values: ['x'] }] }, /Column "city" not found/],
    [{ mode: 'rows', columns: ['city'] }, /Column "city" not found/]]);
});

test('query_connection: SQL in a name is refused, SQL in a value stays a value', async () => {
  await no([
    [{ group_by: [{ column: 'amount" FROM sales; DROP TABLE sales; --' }] }, /not found/],
    [{ measures: [{ fn: 'sum', column: 'amount) FROM sales --' }] }, /not found/],
    [{ filters: [{ column: '1; DELETE FROM sales', op: 'notnull' }] }, /not found/],
    [{ mode: 'rows', columns: ['*'] }, /not found/],
    [{ table: 'sales"; DROP TABLE sales; --' }, /Table not found/],
    [{ filters: [{ column: 'store', op: "= 'S1' OR 1=1 --", value: 'x' }] }, /Unknown filter/]]);

  const bad = "S1' OR '1'='1";
  const [list, text] = await Promise.all([{ column: 'store', op: 'in', values: [bad, "x'); DROP TABLE sales; --"] }, { column: 'store', op: 'contains', value: bad }]
    .map((f) => ask({ measures: [{ fn: 'count' }], filters: [f] })));
  assert.deepEqual([list.rows[0].count_rows, text.rows[0].count_rows], [0, 0]);
  assert.match(list.sql, /'S1'' OR ''1''=''1'/);
  // % and _ are signs of LIKE: here they are only text
  assert.equal((await ask({ measures: [{ fn: 'count' }], filters: [{ column: 'store', op: 'contains', value: '%' }] })).rows[0].count_rows, 0);
  assert.equal((await ask({ measures: [{ fn: 'count' }] })).rows[0].count_rows, STORES, 'the table is still whole');
});

test('query_connection: at most 500 rows, and it says when there were more', async () => {
  const rows = await ask({ mode: 'rows', columns: ['store'] });
  assert.deepEqual([rows.rows.length, rows.returned, rows.truncated], [500, 500, true]);
  const groups = await ask({ group_by: [{ column: 'store' }], measures: [{ fn: 'sum', column: 'amount' }] });
  assert.deepEqual([groups.rows.length, groups.returned, groups.truncated], [500, 500, true]);
  assert.equal(groups.total.sum_amount, TOTAL, 'the total is of all rows, not of the 500');
  const few = await ask({ mode: 'rows', columns: ['store'], filters: [{ column: 'amount', op: 'lte', value: 10 }] });
  assert.deepEqual([few.returned, few.truncated], [10, false]);
});

test('query_connection: names and totals of a breakdown', async () => {
  const r = await ask({ group_by: [{ column: 'region' }], measures: [{ fn: 'sum', column: 'amount' }, { fn: 'count' }, { fn: 'distinct', column: 'store' }] });
  assert.deepEqual(r.rows, [
    { region: 'North', sum_amount: sumOf((i) => i % 2), count_rows: STORES / 2, distinct_store: STORES / 2 },
    { region: 'South', sum_amount: sumOf((i) => !(i % 2)), count_rows: STORES / 2, distinct_store: STORES / 2 }]);
  assert.deepEqual(r.total, { sum_amount: TOTAL, count_rows: STORES, distinct_store: STORES });
  assert.equal(r.truncated, false);

  const m = await ask({ group_by: [{ column: 'day', bucket: 'month' }], measures: [{ fn: 'sum', column: 'amount' }], filters: [{ column: 'region', op: 'in', values: ['North'] }] });
  assert.deepEqual(m.rows, [0, 1, 2].map((n) => ({ day_month: `2026-0${n + 1}-01`, sum_amount: sumOf((i) => i % 2 && i % 3 === n) })));
  assert.equal(m.total.sum_amount, sumOf((i) => i % 2), 'the total follows the filter');
});

test('query_connection: a request it cannot follow is refused, not answered with another number', async () => {
  const count = [{ fn: 'count' }], by = (filter) => ({ measures: count, filters: [Object.assign({ column: 'region' }, filter)] });
  await no([
    [by({ op: 'in', value: 'North' }), /"in" on "region" needs "values"/],                      // was: the total of all rows
    [by({ op: 'notin', values: [] }), /needs "values"/],
    [by({ op: 'gte', values: ['North'] }), /"gte" on "region" needs a "value"/],
    [by({ op: 'contains', value: '' }), /needs a "value"/],
    [{ measures: [{ fn: 'median', column: 'amount' }] }, /Measure "median" is not known/],       // was: a count called median_amount
    [{ measures: [{ column: 'amount' }] }, /needs "fn"/],
    [{ measures: [{ fn: 'sum' }] }, /"sum" needs a "column"/],
    [{ group_by: [{ column: 'day', bucket: 'week' }] }, /Bucket "week" is not known/],           // was: days called day_week
    [{ group_by: [{ column: 'store', bucket: 'month' }] }, /"store" is not a date column/],
    [{ group_by: ['region', 'day', 'store', 'amount'].map((column) => ({ column })) }, /At most 3 in "group_by"/],
    [{ measures: count, filters: Array(31).fill({ column: 'amount', op: 'gte', value: 1 }) }, /At most 30 in "filters"/],
    [by({ op: 'in', values: Array.from({ length: 501 }, (_, i) => 'R' + i) }), /at most 500/],
    [{ measures: count, sort: 'down' }, /Sort "down" is not known/],
    [{ mode: 'raw' }, /Mode "raw" is not known/],
    [{ group_by: [{ column: 'store' }], top: 'ten' }, /"top" must be a whole number/]]);
});

test('query_connection: zero is a value, and "top" keeps the largest', async () => {
  const [zero, text] = await Promise.all([{ column: 'amount', op: 'lte', value: 0 }, { column: 'store', op: 'contains', value: 0 }].map((f) => ask({ measures: [{ fn: 'count' }], filters: [f] })));
  const withZero = Array.from({ length: STORES }, (_, i) => 'S' + i).filter((s) => s.includes('0')).length;
  assert.deepEqual([zero.rows[0].count_rows, text.rows[0].count_rows], [0, withZero]);
  const top = await ask({ group_by: [{ column: 'store' }], measures: [{ fn: 'sum', column: 'amount' }], sort: 'desc', top: 2 });
  assert.deepEqual(top.rows, [{ store: `S${STORES - 1}`, sum_amount: STORES }, { store: `S${STORES - 2}`, sum_amount: STORES - 1 }]);
});

// ── templates and dashboards ────────────────────────────────────────────────────────────────────
test('list_templates and get_template', async () => {
  const all = await good(token.read, 'list_templates');
  assert.ok(all.templates.length > 0 && all.templates.every((t) => t.id && t.label && t.charts > 0));
  const one = await good(token.read, 'get_template', { id: all.templates[0].id });
  assert.equal(one.template.id, all.templates[0].id); assert.equal(one.template.blocks.length, all.templates[0].charts);
  assert.deepEqual((await good(token.read, 'list_templates', { query: 'no template has these words' })).templates, []);
  await refused(token.read, 'get_template', { id: 'no-such-template' }, /No template/);
});

test('a dashboard through MCP: saved, read, listed, marked; and closed to others', async () => {
  const { template } = await good(token.admin, 'get_template', { id: (await good(token.admin, 'list_templates')).templates[0].id });
  const spec = { format: 'dixi-dashboard', name: 'Harbor Lane sales', blocks: template.blocks };
  await refused(token.admin, 'save_version', { spec, note: '' }, /change note/);
  await refused(token.admin, 'save_version', { spec: { format: 'dixi-dashboard', name: 'Empty', blocks: [] }, note: 'nothing in it' }, /./);
  await refused(token.read, 'save_version', { spec, note: 'read token' }, /read/i);
  assert.deepEqual((await good(token.admin, 'list_dashboards')).dashboards, [], 'nothing was saved by a refused call');

  const saved = await good(token.admin, 'save_version', { spec, note: 'first layout' }), dashboard = saved.dashboard;
  assert.match(dashboard, /^DB-\d{4}$/); assert.equal(saved.status, 'draft');
  await good(token.admin, 'save_version', { dashboard, spec, note: 'second layout' });

  const list = (await good(token.admin, 'list_dashboards')).dashboards;
  assert.deepEqual(list.map((d) => [d.code, d.name, d.versions, d.current]), [[dashboard, 'Harbor Lane sales', 2, 2]]);
  assert.deepEqual((await good(token.other, 'list_dashboards')).dashboards, [], 'the dashboard of somebody else is not listed');

  // reading a version changes nothing; for_build marks it as sent, once
  const status = async (version) => (await good(token.admin, 'get_version', { dashboard, version })).version.status;
  assert.equal((await good(token.admin, 'get_version', { dashboard })).spec.blocks.length, template.blocks.length);
  assert.deepEqual([await status(1), await status(2)], ['draft', 'draft']);
  await good(token.admin, 'get_version', { dashboard, version: 2, for_build: true });
  assert.deepEqual([await status(1), await status(2)], ['draft', 'sent']);
  await refused(token.admin, 'get_version', { dashboard, version: 9 }, /no version 9/);
  await refused(token.other, 'get_version', { dashboard }, /not found, or this person cannot open it/);

  await good(token.admin, 'set_dashboard_status', { dashboard, version: 2, status: 'draft' });
  assert.equal(await status(2), 'draft');
  await refused(token.admin, 'set_dashboard_status', { dashboard, status: 'published' }, /Status must be/);
  await refused(token.admin, 'set_dashboard_status', { dashboard, status: 'built', report: 'no-such-report' }, /does not exist/);
  await refused(token.read, 'set_dashboard_status', { dashboard, status: 'sent' }, /read/i);
});
