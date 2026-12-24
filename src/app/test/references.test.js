// Reference figures (references.js): what is compared, when, who sees it, and what Health says. First the rules with a source made
// up here and a clock that can be moved; then the real server with an uploaded table, models, row-level security and the MCP endpoint.
//
//   cd app && node --test test/references.test.js
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { freePort } = require('./lib/port.js');
const R = require('../catalog/references.js');
// What a person could read a figure from. The time in milliseconds is left out: its digits can hold any figure by chance.
const shown = (x) => JSON.stringify(x, (k, v) => (typeof v === 'number' && v > 1e12 ? 'time' : v));

const dirs = [], ADMIN = 'admin@example.com', user = { email: ADMIN };
const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'dixi-ref-')); dirs.push(d); return d; };
test.after(() => dirs.forEach((d) => fs.rmSync(d, { recursive: true, force: true })));

// ── the rules ───────────────────────────────────────────────────────────────────────────────────
/** A Dixi with one model and one metric per name; `src` answers for the source. Vietnam time: 23:02 UTC is 06:02. */
function world(names = ['net']) {
  const w = { t: Date.parse('2026-12-20T23:02:00Z'), asked: 0, src: () => 280, rows: 5, sig: 's1', certified: true, DATA: tmp() };
  const model = { id: 'm1', name: 'Sales model', dateFilter: '', columns: [{ name: 'sold_at', label: 'Sold at', type: 'date', role: 'dimension' }, { name: 'region', label: 'Region', type: 'string', role: 'dimension' }, { name: 'amount', label: 'Amount', type: 'number', role: 'measure' }] };
  w.ctx = { DATA: w.DATA, timers: false, now: () => w.t, isAdmin: () => true, readBody: null,
    models: { get: (id) => (id === 'm1' && !w.noModel ? model : undefined), seesAll: () => true, calcSig: () => w.sig, askAll: async (id, spec) => { w.asked++; w.spec = spec; const v = w.src(spec); if (v instanceof Error) throw v; return { row: spec.measures.slice(0, -2).map(() => v).concat(spec.measures.length > 1 ? [w.rows, '2026-11-30 18:30'] : [w.rows]), sig: w.sig }; } },
    metrics: { mayRead: () => true, certifies: () => true, nameOf: (r) => r, evaluate: (r, v) => v[r],
      parts: (ref) => (names.includes(ref) ? { ref, name: ref, dept: '', format: w.format || 'number', certified: w.certified, version: 1, certifiedAt: 0, leaves: [{ ref, kind: 'model', model: 'm1', modelName: 'Sales model', expr: `SUM([${ref}])`, filters: [] }], defs: { [ref]: `1|SUM([${ref}])` } } : null) } };
  R.init(w.ctx);
  w.at = (iso) => { w.t = Date.parse(iso); };
  w.item = (id = 'R-1') => R._book().items[id];
  return w;
}
const send = (body, action = 'save') => new Promise((resolve) => {
  const res = { writeHead(s) { this.s = s; }, end(t) { resolve({ status: this.s, json: JSON.parse(t) }); }, setHeader() {} };
  R.api({ method: 'POST', headers: { 'content-type': 'application/json' } }, res, new URL('http://x/_references/' + action), user);
});
const NOV = { ref: 'net', period: { kind: 'month', value: '2026-11' }, by: { m1: 'sold_at' }, figure: 280, tol: { pct: 0.1 }, source: 'Closing file' };
async function add(w, over = {}) { const b = Object.assign({}, NOV, over); w.ctx.readBody = async () => b; const r = await send(b); assert.equal(r.status, 200, JSON.stringify(r.json)); return r.json; }
async function refused(w, over, re, action) { const b = Object.assign({}, NOV, over); w.ctx.readBody = async () => b; const r = await send(b, action); assert.equal(r.status, 422, JSON.stringify(r.json)); assert.match(r.json.error, re); }

test('how far is too far', () => {
  const it = (figure, tol) => ({ figure, tol });
  assert.equal(R._matches(it(1000, { pct: 0.1 }), 1001), true, 'exactly at the limit');
  assert.equal(R._matches(it(1000, { pct: 0.1 }), 1001.01), false);
  assert.equal(R._matches(it(-1000, { pct: 0.1 }), -999), true, 'a negative figure');
  assert.equal(R._matches(it(-1000, { pct: 0.1 }), -998.9), false);
  assert.equal(R._matches(it(0, { abs: 5 }), 5), true); assert.equal(R._matches(it(0, { abs: 5 }), -5.1), false);
  assert.equal(R._matches(it(0.3, { pct: 0 }), 0.1 + 0.2), true, 'no allowed difference, but computers add this way');
  assert.equal(R._matches(it(0.042, { pct: 0.1 }), 0.04204), true); assert.equal(R._matches(it(0.042, { pct: 0.1 }), 0.0421), false, 'a small share is not rounded away');
  assert.equal(R._matches(it(0, { abs: 0 }), null), true); assert.equal(R._matches(it(280, { pct: 0.1 }), null), false, 'no value is not a match');
});

test('periods end before the day after, and only closed ones are taken', async () => {
  const w = world();
  for (const [p, from, to, text] of [[{ kind: 'month', value: '2026-11' }, '2026-11-01', '2026-12-01', 'Nov 2026'], [{ kind: 'quarter', value: '2026-Q3' }, '2026-07-01', '2026-10-01', 'Q3 2026'], [{ kind: 'year', value: '2025' }, '2025-01-01', '2026-01-01', '2025'],
    [{ kind: 'range', from: '2026-10-26', to: '2026-11-22' }, '2026-10-26', '2026-11-23', '26 Oct 2026 – 22 Nov 2026']]) { const r = R._readPeriod(p); assert.deepEqual([r.from, r.to, R._periodText(r)], [from, to, text]); }
  assert.equal(R._periodText(R._readPeriod({ kind: 'value', value: '202611' })), 'Nov 2026');
  const open = /not over yet/;
  await refused(w, { period: { kind: 'month', value: '2026-12' } }, open); await refused(w, { period: { kind: 'range', from: '2026-12-01', to: '2026-12-21' } }, open); await refused(w, { period: { kind: 'value', value: '2026-12' } }, open);
  await refused(w, { period: { kind: 'range', from: '2026-11-31', to: '2026-12-02' } }, /first and the last day/);
  await refused(w, { source: ' ' }, /where the figure comes from/); await refused(w, { figure: '280' }, /as a number/); await refused(w, { figure: 0 }, /as an amount/);
  await refused(w, { tol: { pct: 50 } }, /between 0 and 10/); await refused(w, { tol: { abs: 300 } }, /smaller than the figure/);
  await refused(w, { by: { m1: 'region' } }, /not a date/); await refused(w, { scope: [{ col: 'shop', value: 'x' }] }, /no field "shop"/);
  // Somebody who edits reports opens the catalog but does not certify this metric.
  w.ctx.metrics.certifies = () => false; w.ctx.isAdmin = () => false; w.ctx.readBody = async () => NOV; const r = await send(NOV); assert.equal(r.status, 403); assert.match(r.json.error, /entered by an admin/);
  assert.deepEqual(R._book().items, {});
});

test('a first difference at night is looked at again; the source had only been loading', async () => {
  const w = world(); await add(w); assert.equal(w.item().last.kind, 'match');
  await R._tick(); w.at('2026-12-21T23:01:00Z'); w.src = () => 100;
  await R._tick();
  assert.equal(w.item().last.kind, 'match'); assert.deepEqual(R.issues(), [], 'nothing is said yet');
  w.at('2026-12-21T23:20:00Z'); const n = w.asked; await R._tick(); assert.equal(w.asked, n, 'not before half an hour');
  w.at('2026-12-21T23:32:00Z'); w.src = () => 280; await R._tick();
  assert.equal(w.asked, n + 1); assert.deepEqual(R.issues(), []); assert.equal(w.item().last.kind, 'match');
});

test('ten differences: one run, one query, all said at the same moment, and gone when the numbers are back', async () => {
  const names = Array.from({ length: 10 }, (_, i) => 'n' + i), w = world(names);
  for (const ref of names) await add(w, { ref });
  await R._tick(); w.at('2026-12-21T23:01:00Z'); w.src = () => 252;
  let n = w.asked; await R._tick(); assert.equal(w.asked, n + 1, 'same model, same rows: one query'); assert.equal(R.issues().length, 0);
  w.at('2026-12-21T23:32:00Z'); await R._tick(); assert.equal(R.issues().length, 10);
  const i = R.issues()[0]; assert.match(i.title, /^n\d · Nov 2026 does not match its reference figure$/);
  assert.match(i.detail, /^10\.0% lower\. It last matched on 21 Dec 2026\. Neither the metric nor its model changed since then, so the source did\.$/);
  assert.doesNotMatch(shown(R.issues()), /252|280/, 'Health and Telegram get no figure');
  w.at('2026-12-22T23:01:00Z'); n = w.asked; await R._tick(); assert.equal(w.asked, n + 1); assert.equal(R.issues().length, 10, 'still open: not looked at twice, not closed in between');
  assert.equal(w.item().last.since, Date.parse('2026-12-21T23:32:00Z'));
  w.at('2026-12-23T23:01:00Z'); w.src = () => 280; await R._tick(); assert.deepEqual(R.issues(), []);
  assert.deepEqual(w.item().nights.map((x) => x.kind), ['match', 'differs', 'differs', 'match']);
});

test('one run a day: a server that was off at 06:00 catches up, and a restart keeps the second look', async () => {
  const w = world(); w.at('2026-12-20T20:00:00Z'); await add(w); let n = w.asked;
  w.at('2026-12-20T22:59:00Z'); await R._tick(); assert.equal(w.asked, n, '05:59');
  w.at('2026-12-21T04:00:00Z'); R.init(w.ctx); await R._tick(); assert.equal(w.asked, n + 1, 'started at 11:00');
  await R._tick(); R.init(w.ctx); w.at('2026-12-21T10:00:00Z'); await R._tick(); assert.equal(w.asked, n + 1, 'not twice');
  w.at('2026-12-21T23:00:00Z'); w.src = () => 1; await R._tick(); assert.equal(w.asked, n + 2); assert.equal(R.issues().length, 0);
  R.init(w.ctx); w.at('2026-12-21T23:31:00Z'); await R._tick(); assert.equal(R.issues().length, 1);
});

test('a source that does not answer: three retries, nothing on Health before the second night, and never a match', async () => {
  const w = world(); await add(w); await R._tick();
  const night = async (d) => { for (const m of ['23:01', '23:07', '23:23']) { w.at(`${d}T${m}:00Z`); await R._tick(); } w.at(new Date(Date.parse(d) + 86400000).toISOString().slice(0, 10) + 'T00:10:00Z'); await R._tick(); };
  w.src = () => new Error('connection refused'); const n = w.asked; await night('2026-12-21');
  assert.equal(w.asked, n + 4); assert.deepEqual(R.issues(), []); assert.equal(R.statusOf('net').check, 'not checked');
  await night('2026-12-22'); const i = R.issues(); assert.equal(i.length, 1); assert.match(i[0].title, /^1 reference figure not checked for 2 nights/); assert.match(i[0].detail, /connection refused/);
  assert.equal(w.item().last.kind, 'match', 'the last answer stays, with its date'); w.at('2026-12-23T23:01:00Z'); w.src = () => 280; await R._tick(); assert.deepEqual(R.issues(), []);
  // An open difference stays open while the source is away: «resolved» would be a lie.
  w.at('2026-12-24T23:01:00Z'); w.src = () => 1; await R._tick(); w.at('2026-12-24T23:32:00Z'); await R._tick(); assert.equal(R.issues().length, 1);
  w.src = () => new Error('down'); await night('2026-12-25'); assert.match(R.issues()[0].title, /does not match/);
});

test('no rows left, a deleted model, months kept as text: said apart, and no match', async () => {
  const w = world(); await add(w); await R._tick();
  w.rows = 0; w.src = () => null; w.at('2026-12-21T23:01:00Z'); await R._tick(); w.at('2026-12-21T23:32:00Z'); await R._tick();
  assert.match(R.issues()[0].title, /the source has no data for this period/); assert.equal(R.statusOf('net').check, 'not checked');
  w.noModel = true; w.sig = 'gone'; R.modelChanged('m1'); await R._tick(); assert.match(w.item().err.msg, /model "Sales model" no longer exists/);
  const v = world(); v.ctx.models.askAll = async () => ({ row: [280, 5, '2026-12'], sig: 's' }); assert.match((await add(v)).figures[0].error, /holds months as text/); assert.equal(R.statusOf('net').check, 'not checked');
});

test('a changed model is checked at once and named; sharing it is no change', async () => {
  const w = world(); await add(w); const n = w.asked;
  R.modelChanged('m1'); await R._tick(); const base = w.asked; assert.ok(base <= n + 1, 'only the night, no extra run');
  w.at('2026-12-21T09:40:00Z'); w.sig = 's2'; w.src = () => 260.4; R.modelChanged('m1'); assert.equal(R.statusOf('net').check, 'not checked', 'until it has been looked at');
  await R._tick(); assert.equal(w.asked, base + 1); assert.match(R.issues()[0].detail, /^7\.0% lower\. It last matched on 21 Dec 2026\. Since then the model "Sales model" was changed \(21 Dec 2026 16:40\)\.$/);
});

test('a run stops after half an hour, and the rest comes first the next night', async () => {
  const w = world(['net', 'b', 'c']); await add(w); await add(w, { period: { kind: 'month', value: '2026-10' } }); await add(w, { period: { kind: 'month', value: '2026-09' } }); await R._tick();
  w.at('2026-12-21T23:01:00Z'); w.src = () => { w.t += 20 * 60000; return 280; }; let n = w.asked; await R._tick(); assert.equal(w.asked, n + 2, 'the third did not start');
  assert.deepEqual(['R-1', 'R-2', 'R-3'].map((k) => !!w.item(k).late), [false, false, true]);
  w.at('2026-12-22T23:01:00Z'); const froms = []; w.src = (s) => { froms.push(s.filters.find((f) => f.op === 'span').from); return 280; }; await R._tick(); assert.equal(froms[0], '2026-09-01');
});

test('a draft waits for its certificate; a percent is entered as it is read; a figure is replaced, not edited', async () => {
  const w = world(); w.certified = false; w.format = 'pct'; w.src = () => 0.042;
  const x = await add(w, { figure: 4.2 }); assert.equal(x.figures[0].figure, '4.2%'); assert.equal(x.figures[0].kind, 'match');
  const n = w.asked; w.at('2026-12-21T23:01:00Z'); await R._tick(); assert.equal(w.asked, n, 'drafts are not checked at night');
  await refused(w, {}, /already a figure/); await refused(w, { replaces: 'R-1', figure: 4.3 }, /why the figure is replaced/);
  const y = await add(w, { replaces: 'R-1', figure: 4.3, reason: 'Closed again' }); assert.equal(y.figures.length, 1); assert.equal(y.figures[0].kind, 'differs'); assert.equal(y.figures[0].never, true); assert.match(y.figures[0].why, /never matched/);
  assert.deepEqual([y.ended[0].figure, y.ended[0].status, y.ended[0].ended.reason], ['4.2%', 'replaced', 'Closed again']); assert.deepEqual(R.issues(), [], 'a draft is no problem for Health');
  w.certified = true; assert.equal(R.issues().length, 1);
  await refused(w, { id: 'R-2' }, /why the figure is removed/, 'remove'); R.moved('net', 'net2'); assert.equal(w.item('R-2').ref, 'net2');
});

// ── the real server ─────────────────────────────────────────────────────────────────────────────
const APP = path.join(__dirname, '..'), SECRET = 'test-proxy-secret-references-' + process.pid;
const OPS = 'ops@example.com', VIEWER = 'viewer@example.com';
let PORT = 0, child = null, work = '', logs = ''; const mdl = {};
async function call(p, { as = ADMIN, method = 'GET', body, headers = {} } = {}) {
  const h = Object.assign({ 'x-dixi-proxy-secret': SECRET, 'x-remote-user': as }, headers); if (body !== undefined) h['content-type'] = 'application/json';
  const r = await fetch(`http://127.0.0.1:${PORT}${p}`, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body), redirect: 'manual' });
  const text = await r.text(); let json = null; try { json = JSON.parse(text); } catch (e) { /* a page */ }
  return { status: r.status, text, json };
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// On Windows a virus scanner may hold a book for a moment, and replacing it fails. Nothing was changed then: ask again.
async function post(p, body, as) { for (let i = 0; ; i++) { const r = await call(p, { method: 'POST', body, as }); if (process.platform !== 'win32' || ![422, 500].includes(r.status) || !/EPERM|EBUSY/.test(r.text) || i >= 10) return r; await sleep(100); } }
const ok = (r) => { assert.equal(r.status, 200, r.text.slice(0, 600)); return r.json; };
const S = (name) => ({ name, type: 'STRING' }), N = (name) => ({ name, type: 'NUMBER' });
async function table(code, columns, csv) { ok(await post('/_datasets/save', { isNew: true, code, name: code, mode: 'replace', columns })); const c = ok(await post('/_datasets/check', { code, fileName: code + '.csv', b64: Buffer.from(csv).toString('base64') })); assert.equal(c.ok, true, JSON.stringify(c)); ok(await post('/_datasets/commit', { token: c.token })); }
const SQL = 'SELECT sold_at, region, status, amount, customer FROM sales';
const save = (b, as) => post('/_references/save', Object.assign({ period: { kind: 'month', value: '2026-11' }, tol: { pct: 0.1 }, source: 'Closing file, Nov 2026' }, b), as);
const list = async (ref, as) => ok(await call('/_references/list?ref=' + ref, { as }));
const health = async () => ok(await call('/_health/board')).issues.filter((i) => i.kind === 'reference');
async function until(fn, what) { for (let i = 0; i < 100; i++) { const x = await fn(); if (x) return x; await sleep(150); } assert.fail(what + '\n' + logs.slice(-2000)); }

test('on the server', { timeout: 120000 }, async (t) => {
  work = tmp(); PORT = await freePort();
  child = spawn(process.execPath, ['-r', './dixi-auth.js', 'server.js'], { cwd: APP, stdio: ['ignore', 'pipe', 'pipe'],
    env: Object.assign({}, process.env, { PORT: String(PORT), DIXI_BIND: '127.0.0.1', WORK_DIR: work, DATA_DIR: path.join(work, '_data'), DIXI_PROXY_SECRET: SECRET, ADMIN_EMAILS: ADMIN, DIXI_SECRET_KEY: 'k'.repeat(44), NODE_ENV: 'test', DIXI_TZ: '', DIXI_TZ_OFFSET_MIN: '-300' }) });
  child.stdout.on('data', (b) => { logs += b; }); child.stderr.on('data', (b) => { logs += b; });
  t.after(async () => { const gone = new Promise((r) => child.once('exit', r)); child.kill('SIGKILL'); await gone; });
  for (let i = 0; i < 100; i++) { try { if ((await call('/_cockpit')).status === 200) break; } catch (e) { /* not up */ } await sleep(150); }

  await table('sales', [S('sold_at'), S('region'), S('status'), N('amount'), S('customer')], 'sold_at,region,status,amount,customer\n' + ['2026-10-05 10:00,North,done,100,a', '2026-11-03 10:00,North,done,200,a', '2026-11-30 18:30,South,done,80,b', '2026-11-12 09:00,South,cancelled,999,b', '2026-12-01 03:00,North,done,40,c'].join('\n') + '\n');
  await table('visits', [S('day'), S('region'), N('visits')], 'day,region,visits\n2026-11-02,North,30\n2026-11-30,South,10\n2026-12-01,South,99\n');
  const cols = (utc) => [{ name: 'amount', label: 'Amount' }, { name: 'status', label: 'Status' }, { name: 'region', label: 'Region' }, { name: 'sold_at', label: 'Sold at', utc }, { name: 'customer', label: 'Customer' }];
  const rls = { column: 'region', rules: [{ kieu: 'nguoi', id: OPS, values: 'North' }] }, build = [{ kieu: 'nguoi', id: OPS }];
  const model = async (name, sql, columns, more) => ok(await post('/_models/save', { model: Object.assign({ name, source: { conn: 'dixi', kind: 'sql', sql }, columns }, more) })).model;
  mdl.sales = await model('Sales model', SQL, cols(false), { rls, build }); mdl.utc = await model('Sales in UTC', SQL, cols(true)); mdl.visits = await model('Visits', 'SELECT day, region, visits FROM visits', [], { build });
  ok(await post('/_metrics/dept', { id: 'ops', name: 'Ops', owners: OPS }));
  const metric = async (b) => { const m = ok(await post('/_metrics/save', b)); return ok(await post('/_metrics/certify', { ref: m.ref, n: 1 })); }, done = [{ col: 'Status', op: 'in', values: ['done'] }];
  await metric({ id: 'net_revenue', name: 'Net revenue', kind: 'model', model: mdl.sales.id, expr: 'SUM([Amount])', filters: done });
  await metric({ id: 'net_utc', name: 'Net local', kind: 'model', model: mdl.utc.id, expr: 'SUM([Amount]) * 1', filters: done });
  await metric({ id: 'buyers', name: 'Buyers', kind: 'model', model: mdl.sales.id, expr: 'COUNTD([Customer])', filters: done });
  await metric({ id: 'visits', name: 'Visits', kind: 'model', model: mdl.visits.id, expr: 'SUM([visits])' });
  await metric({ id: 'per_visit', name: 'Revenue per visit', kind: 'derived', expr: '[net_revenue] / [visits]' });
  await metric({ dept: 'ops', id: 'ops_sales', name: 'Ops sales', kind: 'model', model: mdl.sales.id, expr: 'SUM([Amount])' });
  await metric({ dept: 'ops', id: 'ops_visits', name: 'Ops average', kind: 'model', model: mdl.visits.id, expr: 'AVG([visits])' });
  await metric({ id: 'by_sql', name: 'By SQL', kind: 'sql', expr: 'SUM(sales.net)' });

  await t.test('the numbers: the evening of the 30th, a ratio of two models, a distinct count, a region, another clock', async () => {
    const one = async (b) => { const x = ok(await save(b)), mine = (l) => l.figures.find((f) => f.id === x.saved); return mine(x).at ? mine(x) : mine(ok(await post('/_references/check', { ref: b.ref }))); };
    const f = await one({ ref: 'net_revenue', figure: 280 }); assert.deepEqual([f.kind, f.value, f.period], ['match', '280', 'Nov 2026']);
    assert.equal((await one({ ref: 'per_visit', figure: 7 })).kind, 'match'); assert.equal((await one({ ref: 'buyers', figure: 2 })).kind, 'match');
    assert.equal((await one({ ref: 'net_revenue', figure: 200, scope: [{ col: 'Region', value: 'North' }] })).kind, 'match');
    assert.equal((await one({ ref: 'net_utc', figure: 320 })).kind, 'match', '03:00 UTC on 1 December is still November five hours west of it');
    const d = await one({ ref: 'net_revenue', period: { kind: 'month', value: '2026-10' }, figure: 107.5 }); assert.deepEqual([d.kind, d.gap, d.value, d.never], ['differs', '7.0% lower', '100', true]);
    assert.equal((await one({ ref: 'net_revenue', period: { kind: 'month', value: '2024-01' }, figure: 5 })).kind, 'nodata');
    ok(await post('/_references/remove', { id: d.id, reason: 'only a try' })); assert.equal((await list('net_revenue')).ended.length, 1);
    const l = await list('net_revenue'); ok(await post('/_references/remove', { id: l.figures.find((x) => x.kind === 'nodata').id, reason: 'only a try' })); assert.deepEqual(await health(), []);
    const no = await save({ ref: 'by_sql', figure: 1 }); assert.equal(no.status, 403); assert.match(no.json.error, /cannot calculate/);
  });

  await t.test('a target and a duration: a further fact table is read on its own, and the unit is written', async () => {
    // Targets of the East, where nobody came: rows of the target table only, and still not «no data».
    await table('aims', [S('month'), S('region'), N('aim')], 'month,region,aim\n2026-11-01,North,50\n2026-11-01,South,20\n2026-11-01,East,7\n2026-12-01,North,60\n');
    const src = (tb) => ({ conn: 'dixi', kind: 'table', schema: 'main', table: tb }), facts = [{ label: 'Aims', source: src('aims'), map: [{ col: 'day', src: 'month', level: 'month' }, { col: 'region', src: 'region' }] }];
    const m = ok(await post('/_models/save', { model: { name: 'Visits and aims', source: src('visits'), facts } })).model, before = m.columns.find((c) => c.fact && c.src === 'aim');
    await metric({ id: 'aim', name: 'Aim', kind: 'model', model: m.id, expr: `SUM([${before.label}])`, format: 'duration_min' });
    await metric({ id: 'reached', name: 'Aim reached', kind: 'model', model: m.id, expr: `SUM([Visits]) / SUM([${before.label}])` });
    const one = async (b) => { const x = ok(await save(b)), l = ok(await post('/_references/check', { ref: b.ref })); return l.figures.find((f) => f.id === x.saved); };
    const f = await one({ ref: 'aim', figure: 77 }); assert.deepEqual([f.kind, f.value, f.figure], ['match', '77 minutes', '77 minutes'], JSON.stringify(f));
    assert.equal((await list('aim')).unit, 'minutes');
    assert.equal((await one({ ref: 'aim', figure: 7, scope: [{ col: 'Region', value: 'East' }] })).kind, 'match', 'no visit there, but a target');
    assert.equal((await one({ ref: 'aim', figure: 7, scope: [{ col: 'Region', value: 'West' }] })).kind, 'nodata');
    assert.equal((await one({ ref: 'reached', figure: 40 / 77 })).kind, 'match');
    const sig = async () => (await list('aim')).figures[0].at, was = await sig();
    ok(await post('/_models/save', { model: Object.assign({}, m, { facts: [Object.assign({}, m.facts[0], { source: { conn: 'dixi', kind: 'sql', sql: 'SELECT month, region, aim * 2 AS aim FROM aims' } })] }) }));
    await until(async () => (await sig()) !== was && (await list('aim')).figures.some((x) => x.kind === 'differs' && /the model "Visits and aims" was changed/.test(x.why)), 'the changed target table is not named');
    for (const r of ['aim', 'reached']) for (const x of (await list(r)).figures) ok(await post('/_references/remove', { id: x.id, reason: 'only a try' }));
  });

  await t.test('who enters and who sees: nobody limited to some rows learns a figure, on any way in', async () => {
    ok(await post('/_references/check', { ref: 'net_revenue' }));
    assert.equal((await save({ ref: 'net_revenue', figure: 1 }, VIEWER)).status, 403);
    assert.equal((await call('/_references/list?ref=net_revenue', { as: VIEWER })).status, 403);
    const l = await list('net_revenue', OPS); assert.equal(l.hidden, true); assert.equal(l.canEdit, false); assert.equal(l.figures.length, 2); assert.deepEqual(l.ended, []);
    assert.deepEqual(Object.keys(l.figures[0]).sort(), ['at', 'failed', 'kind', 'period', 'since', 'stale']); assert.doesNotMatch(shown(l), /280|North|Closing/);
    for (const [p, b] of [['save', { ref: 'net_revenue', period: { kind: 'month', value: '2026-09' }, figure: 1, tol: { pct: 0.1 }, source: 'xyz' }], ['check', { ref: 'net_revenue' }], ['remove', { id: 'R-1', reason: 'x' }], ['hour', { hour: '05:00' }]]) assert.equal((await post('/_references/' + p, b, OPS)).status, 403, p);
    const own = await save({ ref: 'ops.ops_sales', figure: 1279 }, OPS); assert.equal(own.status, 403); assert.match(own.json.error, /part of the rows/);
    const f = ok(await save({ ref: 'ops.ops_visits', figure: 20 }, OPS)).figures[0]; assert.equal(f.kind, 'match', 'a department owner who sees every row');
    // The owner leaves the department and the model: the figure lives on.
    ok(await post('/_metrics/dept', { id: 'ops', name: 'Ops', owners: '' })); assert.equal(ok(await post('/_references/check', { ref: 'ops.ops_visits' })).figures[0].kind, 'match'); ok(await post('/_metrics/dept', { id: 'ops', name: 'Ops', owners: OPS }));
    const q = ok(await post('/_metrics/query', { metrics: ['net_revenue'] }, OPS)); assert.equal(q.row_level_security, true); assert.equal(ok(await post('/_metrics/query', { metrics: ['net_revenue'] })).row_level_security, undefined);
  });

  await t.test('somebody edits the model: Health names the metric and the model, the metric stays certified, AI is told', async () => {
    const now = async () => ok(await call('/_models/get?id=' + mdl.sales.id)).model, before = ok(await call('/_metrics/list')).metrics.find((m) => m.ref === 'net_revenue'); assert.equal(before.reference.check, 'matches');
    ok(await post('/_models/save', { model: Object.assign(await now(), { description: 'only a text', rls: undefined }) })); await sleep(700); assert.equal((await list('net_revenue')).figures[0].at, ok(await call('/_references/list?ref=net_revenue')).figures[0].at); assert.deepEqual(await health(), []);
    ok(await post('/_models/save', { model: Object.assign(await now(), { rls: undefined, source: { conn: 'dixi', kind: 'sql', sql: SQL.replace('amount,', 'amount / 1.1 AS amount,') } }) }));
    const i = await until(async () => { const x = (await health()).filter((y) => y.id === 'net_revenue'); return x.length === 2 && x; }, 'Health says nothing');
    assert.match(i[0].title, /^Net revenue · Nov 2026/); assert.match(i[0].detail, /^9\.1% lower\. It last matched on .* Since then the model "Sales model" was changed \(/); assert.doesNotMatch(shown(i), /280|254/);
    assert.ok((await health()).some((y) => y.id === 'per_visit'), 'a number built on it is looked at too');
    const m = ok(await call('/_metrics/get?ref=net_revenue')); assert.deepEqual([m.status, m.reference.check], ['certified', 'does not match']);
    assert.deepEqual(ok(await post('/_metrics/query', { metrics: ['net_revenue', 'buyers'] })).does_not_match_reference, ['net_revenue']);
    const made = await post('/_mcp_tokens', { name: 'test', scope: 'read', days: 1 }); if (made.status === 200) {
      const tk = made.json.token, rpc = async (name, args) => (await call('/mcp', { method: 'POST', as: '', body: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, headers: { authorization: 'Bearer ' + tk, accept: 'application/json' } })).json.result.structuredContent;
      assert.equal((await rpc('get_metric', { metric: 'net_revenue' })).reference_check, 'does not match'); const x = await rpc('list_metrics', {}); assert.equal(x.metrics.find((y) => y.metric === 'by_sql@1').reference_check, 'none'); assert.doesNotMatch(JSON.stringify(x), /280/);
    } else assert.fail('no token: ' + made.text);
    ok(await post('/_models/save', { model: Object.assign(await now(), { rls: undefined, source: { conn: 'dixi', kind: 'sql', sql: SQL } }) })); await until(async () => !(await health()).length, 'Health is not cleared');
  });

  await t.test('a new certified version is checked at once, and a deleted model is not a match', async () => {
    ok(await post('/_metrics/save', { ref: 'net_revenue', kind: 'model', model: mdl.sales.id, expr: 'SUM([Amount])', filters: [] })); assert.deepEqual(await health(), [], 'a draft changes nothing');
    ok(await post('/_metrics/certify', { ref: 'net_revenue', n: 2 })); const i = await until(async () => { const x = (await health()).filter((y) => y.id === 'net_revenue'); return x.length && x; }, 'no check after Certify'); assert.match(i[0].detail, /the metric "Net revenue" changed to version 2/);
    ok(await post('/_models/delete', { id: mdl.visits.id })); await until(async () => (await list('visits')).figures.length === 0 && ok(await call('/_metrics/list')).metrics.find((m) => m.ref === 'ops.ops_visits').reference.check === 'not checked', 'a deleted model still counts as checked');
    ok(await post('/_references/hour', { hour: '05:30' })); assert.equal((await list('net_revenue')).hour, '05:30'); assert.equal((await post('/_references/hour', { hour: '25:00' })).status, 422);
  });
});
