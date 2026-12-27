// Which dates a refresh reads (period.js): the rule → real dates → SQL → what the page and the cockpit say. Only reports that
// read a connection declare anything; finished HTML files and packages without a connection are left alone.
//
//   cd app && node --test test/period.test.js
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const P = require('../reports/period.js');
const TZ = require('../lib/tz.js');
const RL = require('../reports/runlog.js');

const vn = (s) => Date.parse(s.replace(' ', 'T') + ':00+07:00');
const spec = (period, q) => ({ queries: [Object.assign({ label: 'a', connection: 'c', file: 'queries/a.sql' }, q)], period });
const show = (r) => [r.from, r.to, r.prevFrom, r.prevTo].map((t) => (t === null ? null : new Date(t).toISOString().slice(0, 16).replace('T', ' ')));
const NOW = vn('2026-12-19 15:20');                  // a Saturday

test('range: a run now stops now; a past date runs to the end of that day; the comparison stops at the same point', () => {
  const s = spec({ window: 'month', until: 'now', compare: 'previous_month' });
  assert.deepEqual(show(P.range(s, s.queries[0], '2026-12-19', NOW)), ['2026-12-01 00:00', '2026-12-19 15:20', '2026-11-01 00:00', '2026-11-19 15:20']);
  assert.deepEqual(show(P.range(s, s.queries[0], '2026-12-18', NOW)), ['2026-12-01 00:00', '2026-12-19 00:00', '2026-11-01 00:00', '2026-11-19 00:00']);
  // a closed month against the whole month before it, not its first 30 days
  assert.deepEqual(show(P.range(s, s.queries[0], '2026-11-30', NOW)), ['2026-11-01 00:00', '2026-12-01 00:00', '2026-10-01 00:00', '2026-11-01 00:00']);
  assert.deepEqual(show(P.range(s, s.queries[0], '2026-03-30', NOW)), ['2026-03-01 00:00', '2026-03-31 00:00', '2026-02-01 00:00', '2026-03-01 00:00']);
  const d = spec({ window: 'day', compare: 'previous_month' });
  assert.deepEqual(show(P.range(d, d.queries[0], '2026-11-30', NOW)), ['2026-11-30 00:00', '2026-12-01 00:00', '2026-10-30 00:00', '2026-10-31 00:00'], 'one day stays one day');
  const y = spec({ window: 'year', compare: 'previous_year' });
  assert.deepEqual(show(P.range(y, y.queries[0], '2028-02-29', vn('2028-03-05 10:00'))), ['2028-01-01 00:00', '2028-03-01 00:00', '2027-01-01 00:00', '2027-03-01 00:00']);
});

test('range: every window, and the label of reports about closed days', () => {
  const f = (w) => show(P.range(spec({ window: w }), { label: 'a' }, '2026-12-19', NOW))[0];
  assert.deepEqual(['day', 'week', 'quarter', 'year', '7_days', '30_days', '12_months', 'all'].map(f),
    ['2026-12-19 00:00', '2026-12-14 00:00', '2026-10-01 00:00', '2026-01-01 00:00', '2026-12-13 00:00', '2026-11-20 00:00', '2026-01-01 00:00', null]);
  assert.equal(P.keyNow(spec({ window: 'day', until: 'yesterday' }), vn('2026-12-19 00:30')), '2026-12-18');
  assert.equal(P.keyNow(spec({ window: 'month', until: 'last_month' }), vn('2026-01-01 07:00')), '2025-12-31');
  assert.equal(P.snap(spec({ window: 'month', until: 'last_month' }), '2026-02-10'), '2026-02-28');
  assert.equal(P.keyNow({ queries: [{ label: 'a', connection: 'c' }] }, NOW), '2026-12-19', 'an undeclared package keeps today');
});

test('vars: three spellings of the same moment; a date column never loses today', () => {
  const s = spec({ window: 'month' }), v = P.vars(P.range(s, s.queries[0], '2026-12-19', NOW));
  assert.deepEqual([v.from, v.to], ['2026-12-01 00:00:00', '2026-12-19 15:20:00']);
  assert.deepEqual([v.from_date, v.to_date], ['2026-12-01', '2026-12-20'], '«< to_date» must include the 19th');
  assert.deepEqual([v.from_utc, v.to_utc], ['2026-11-30T17:00:00Z', '2026-12-19T08:20:00Z']);
  const c = P.vars(P.range(s, s.queries[0], '2026-12-18', NOW));
  assert.deepEqual([c.to, c.to_date], ['2026-12-19 00:00:00', '2026-12-19']);
  assert.equal(P.vars(P.range(spec({ window: 'all' }), { label: 'a' }, '2026-12-18', NOW)).from, '1900-01-01 00:00:00');
});

test('check: a declaration the query cannot keep is refused', () => {
  const ok = "SELECT 1 WHERE d >= '{{from}}' AND d < '{{to}}'";
  const c = (s, sql) => P.check(s, () => sql);
  assert.equal(c(spec({ window: 'month', history: true }), ok), null);
  assert.equal(c(spec({ window: 'month' }), "… '{{month_start}}'"), null, 'the older placeholders count too');
  assert.match(c(spec({ window: 'month' }), 'SELECT * FROM t'), /today's numbers with an old label/);
  assert.equal(c(spec({ window: 'month', history: false }), 'SELECT * FROM t'), null);
  assert.equal(c(spec({ window: 'state' }), 'SELECT * FROM stock'), null);
  assert.match(c(spec({ window: 'state' }), ok), /no dates/);
  assert.equal(c({ period: { window: 'month' }, queries: [{ label: 'a', connection: 'c', file: 'a.sql' }, { label: 'b', connection: 'c', range: 'Stores!A:C', window: 'lookup' }] }, ok), null);
  assert.match(c(spec({ window: 'month' }), ok + " '{{prev_from}}'"), /compare/);
  assert.match(c(spec({ window: 'fortnight' }), ok), /window/);
  assert.match(c(spec({ window: 'day', until: 'yesterday' }, { mode: 'direct' }), ok), /direct/);
  assert.match(P.check({ queries: [{ label: 'a', connection: 'c', file: 'a.sql' }] }, () => ok), /no "period" block/);
  assert.match(P.check({ queries: [{ label: 'a', file: 'queries/a.mjs' }], period: { window: 'day' } }, () => ''), /read a connection/);
  assert.equal(P.check({ queries: [{ label: 'a', connection: 'c', file: 'a.sql' }] }, () => 'SELECT 1'), null, 'older packages keep working');
});

test('measure: how far the data really goes', () => {
  const m = (vs, extra) => P.measure(vs.map((v) => Object.assign({ d: v }, extra)), { time: 'd' });
  assert.deepEqual(m(['2023-05-01', '2023-09-30']), { from: '2023-05-01', until: '2023-09-30', precision: 'day' });
  assert.deepEqual(m(['2026-12-19T01:00:00.000Z', '2026-12-19T08:05:00.000Z']), { from: '2026-12-19T08:00', until: '2026-12-19T15:05', precision: 'minute' }, 'UTC becomes local time');
  assert.equal(m(['2026-12-01 00:00:00', '2026-12-18 00:00:00']).until, '2026-12-18', 'midnights are dates');
  assert.deepEqual(m(['2026-11-01', '2026-12-01']), { from: '2026-11', until: '2026-12', precision: 'month' }, 'rows grouped by month say a month, not its 1st day');
  assert.equal(m(['2026-11-01', '2026-12-01'], { data_until: '2026-12-18' }).until, '2026-12-18');
  assert.deepEqual(P.measure([{ month: '2023-05-01', data_until: '2023-05-31' }, { month: '2023-09-01', data_until: '2023-09-30' }], { time: 'month' }), { from: '2023-05', until: '2023-09-30', precision: 'day' });
  assert.equal(P.measure([{ data_until: '2023-05-31' }, { data_until: '2023-09-30' }], { time: 'data_until' }).from, '', 'the last day of the first month is not the first day of the data');
  assert.equal(P.measure([], { time: 'd' }), null); assert.equal(P.measure([{ d: 'x' }], { time: 'd' }), null);
});

test('payload: the line on the page, and freshness by the data instead of the day it was refreshed', () => {
  const s = spec({ window: 'month', until: 'now' }, { time: 'd' });
  const a = P.payload(s, '2026-12-19', NOW, { a: { from: '2026-12-01', until: '2026-12-19T15:05', precision: 'minute' } });
  assert.equal(a.text, 'Data 01/12/2026 → 19/12/2026 15:05 · to date · read 19/12/2026 15:20');
  assert.equal(P.behind(a, NOW), 0);
  const old = P.payload({ queries: [{ label: 'a', connection: 'c', time: 'd' }] }, '2026-12-19', NOW, { a: { from: '2023-05-01', until: '2023-09-30', precision: 'day' } });
  assert.equal(old.text, 'Data 01/05/2023 → 30/09/2023 · read 19/12/2026 15:20');
  assert.equal(P.behind(old, NOW), 1176);
  assert.match(P.payload({ queries: [{ label: 'a', connection: 'c' }] }, '2026-12-19', NOW, {}).text, /not declared/);
  const lm = P.payload(spec({ window: 'month', until: 'last_month' }, { time: 'd' }), '2026-11-30', NOW, { a: { from: '2026-11', until: '2026-11', precision: 'month' } });
  assert.equal(P.behind(lm, NOW), 0, 'last month is complete: not 19 days old');
  assert.match(P.payload(spec({ window: 'state' }), '2026-12-19', NOW, {}).text, /^State of the source when read/);
  assert.equal(P.payload({ queries: [{ label: 'a', file: 'queries/a.mjs' }] }, '2026-12-19', NOW, {}), null, 'no connection → nothing to say');
});

test('versions: keys, names, run times of a day', () => {
  assert.ok(P.VER_RE.test('2026-12-19') && P.VER_RE.test('2026-12-19T1000')); assert.ok(!P.VER_RE.test('2026-12-19T2500') && !P.VER_RE.test('../x'));
  assert.deepEqual([P.verKey('2026-12-19', '10:00'), P.timePart('2026-12-19T1000'), P.dayPart('2026-12-19T1000'), P.verName('2026-12-19T1000')], ['2026-12-19T1000', '10:00', '2026-12-19', '2026-12-19 10:00']);
  const off = { enabled: false, times: ['01:00'] }, sat = P.keyNow({ queries: [] }, NOW) && Date.parse('2026-12-19T00:00:00Z');
  const s = { daily: { enabled: true, times: ['15:00', '10:00'] }, weekly: { enabled: true, dows: [6], times: ['10:00', '20:00'] }, monthly: off, dates: off };
  assert.deepEqual(P.slots(s, sat), ['10:00', '15:00', '20:00'], 'the same time in two rules runs once');
  assert.deepEqual(P.slots(s, sat + 86400000), ['10:00', '15:00']);
  assert.deepEqual(P.slots({ daily: off, weekly: off, monthly: { enabled: true, doms: [31], times: ['07:00'] }, dates: off }, Date.parse('2026-02-28T00:00:00Z')), ['07:00'], 'the 31st of a shorter month is its last day');
  assert.equal(P.keepOf(s), 'run'); assert.equal(P.keepOf(Object.assign({ keep: 'day' }, s)), 'day'); assert.equal(P.keepOf({ daily: { enabled: true, times: ['09:30'] } }), 'day');
});

test('payload: a run stands for its time even when it starts late; a source that is not loaded yet is «partial»', () => {
  const s = spec({ window: 'month', until: 'now', max_lag_minutes: 60 }, { time: 'd' }), at10 = vn('2026-12-19 10:00'), late = vn('2026-12-19 10:07');
  const a = P.payload(s, '2026-12-19T1000', late, { a: { from: '2026-12-01', until: '2026-12-19T09:58', precision: 'minute' } }, at10);
  assert.equal(a.main.to, '2026-12-19T10:00:00+07:00'); assert.equal(a.readAt.slice(11, 16), '10:07'); assert.equal(a.partial, undefined);
  const b = P.payload(s, '2026-12-19T1000', late, { a: { from: '2026-12-01', until: '2026-12-19T08:40', precision: 'minute' } }, at10);
  assert.equal(b.partial, true); assert.match(b.text, /08:40 · partial · to date · read 19\/12\/2026 10:07$/);
  assert.match(P.check(spec({ window: 'month', max_lag_minutes: 60 }), () => "'{{from}}'"), /needs at least one query with "time"/);
});

test('time zones: days, cut-offs and daylight saving follow the report’s own clock', () => {
  const ny = 'America/New_York';
  assert.equal(TZ.APP, TZ.VN); assert.equal(TZ.name(), 'Vietnam time'); assert.equal(TZ.name(ny), 'New York time'); assert.ok(!TZ.valid('Mars/Base'));
  assert.equal(new Date(P.epoch('2026-12-19', '10:00', ny)).toISOString(), '2026-12-19T15:00:00.000Z'); assert.equal(new Date(P.epoch('2026-07-19', '10:00', ny)).toISOString(), '2026-07-19T14:00:00.000Z');
  assert.equal(new Date(P.epoch('2026-03-08', '02:30', ny)).toISOString(), '2026-03-08T07:30:00.000Z', 'an hour that does not exist moves forward');
  assert.equal(new Date(P.epoch('2026-11-01', '01:30', ny)).toISOString(), '2026-11-01T05:30:00.000Z', 'an hour that happens twice is the first');
  const s = spec({ window: 'day', tz: ny }, { time: 'd' }), now = Date.parse('2026-12-20T02:00:00Z');       // still the 19th in New York
  assert.equal(P.keyNow(s, now), '2026-12-19'); assert.equal(P.keyNow(spec({ window: 'day' }), now), '2026-12-20');
  const v = P.vars(P.range(s, s.queries[0], '2026-12-18', now));
  assert.deepEqual([v.from, v.from_utc, v.to_utc], ['2026-12-18 00:00:00', '2026-12-18T05:00:00Z', '2026-12-19T05:00:00Z']);
  const d = P.vars(P.range(s, s.queries[0], '2026-03-08', now)); assert.equal((Date.parse(d.to_utc) - Date.parse(d.from_utc)) / 3600000, 23, 'that day has 23 hours');
  assert.equal(P.measure([{ d: '2026-12-19T23:30:00Z' }], { time: 'd' }, ny).until, '2026-12-19T18:30');
  const p = P.payload(s, '2026-12-19', now, {}); assert.equal(p.main.to, '2026-12-19T21:00:00-05:00'); assert.match(p.text, /read 19\/12\/2026 21:00 \(New York time\)$/);
  assert.match(P.check(spec({ window: 'day', tz: 'Nowhere' }), () => "'{{from}}'"), /time zone name/);
  const off = new Function(TZ.CLIENT + ';return dixiOff')(); for (const z of [ny, TZ.VN, '+05:30', 'Europe/Berlin']) for (const t of [now, Date.parse('2026-07-01T00:00:00Z')]) assert.equal(off(t, z), TZ.off(t, z), z);
});

test('clocks of the source: columns without a zone that hold UTC, and days kept as midnight UTC', () => {
  const s = { period: { window: 'month', history: true }, queries: [{ label: 'a', connection: 'c', file: 'q.sql', time: 'd', clock: 'utc' }, { label: 'b', connection: 'c', file: 'q.sql', time: 'd' }] };
  const a = P.vars(P.range(s, s.queries[0], '2026-12-19', NOW)), b = P.vars(P.range(s, s.queries[1], '2026-12-19', NOW));
  assert.deepEqual([a.from, a.to], ['2026-11-30 17:00:00', '2026-12-19 08:20:00'], '15:20 here is 08:20 in the source'); assert.equal(b.to, '2026-12-19 15:20:00');
  assert.equal(P.measure([{ d: '2026-12-19 08:05:00' }, { d: '2026-12-01 03:00:00' }], s.queries[0]).until, '2026-12-19T15:05');
  const days = ['2026-12-01T00:00:00.000Z', '2026-12-18T00:00:00.000Z'].map((d) => ({ d }));
  for (const z of [undefined, 'America/New_York']) assert.deepEqual(P.measure(days, { time: 'd' }, z), { from: '2026-12-01', until: '2026-12-18', precision: 'day' }, String(z));
  assert.equal(P.measure([{ d: '2026-12-18 00:00:00+00' }, { d: '2026-12-18 09:30:00+00' }], { time: 'd' }).until, '2026-12-18T16:30', 'one real time and they are moments');
  assert.match(P.check(Object.assign({}, s, { queries: [Object.assign({}, s.queries[0], { clock: 'gmt' })] }), () => "'{{from}}'"), /"clock" must be/);
});

test('no rows: the page says «no data», not the dates it asked for', () => {
  const s = spec({ window: 'day' }, { time: 'd' }), e = { a: { empty: true } };
  assert.equal(P.payload(s, '2026-12-18', NOW, e).text, 'No data for 18/12/2026 → 18/12/2026 · read 19/12/2026 15:20'); assert.equal(P.payload(s, '2026-12-18', NOW, e).queries.a.empty, true);
  assert.equal(P.payload({ queries: [{ label: 'a', connection: 'c', time: 'd' }] }, '2026-12-18', NOW, e).text, 'No data found · read 19/12/2026 15:20');
  assert.equal(P.payload(spec({ window: 'day', max_lag_minutes: 60 }, { time: 'd' }), '2026-12-19', NOW, e).partial, true, 'with a promised lag an empty source is tried again');
  const two = { period: { window: 'day' }, queries: [{ label: 'a', connection: 'c', time: 'd' }, { label: 'b', connection: 'c', time: 'd' }] };
  assert.match(P.payload(two, '2026-12-18', NOW, { a: { empty: true }, b: { from: '2026-12-18', until: '2026-12-18' } }).text, /^Data /);
});

test('run log: the numbers a package names, checked and computed', () => {
  const q = { queries: [{ label: 'k', connection: 'c', file: 'queries/k.sql' }] }, L = (x) => RL.check(Object.assign({ log: [x] }, q));
  assert.equal(L({ id: 'rev', query: 'k', column: 'r', fn: 'sum' }), null); assert.match(L({ id: 'rev', query: 'zz', column: 'r', fn: 'sum' }), /no query/); assert.match(L({ id: 'rev', query: 'k', fn: 'sum' }), /column/); assert.match(L({ id: 'Rev', query: 'k', fn: 'count' }), /"id"/);
  const rows = [{ m: '2026-11', r: 5, c: 'a' }, { m: '2026-12', r: '7', c: 'a' }, { m: '2026-12', r: 3, c: 'b' }, { m: '2026-12', r: null, c: 'b' }];
  assert.deepEqual(RL.compute(rows, [{ id: 's', column: 'r', fn: 'sum', where: { m: '@latest' } }, { id: 'n', fn: 'count' }, { id: 'd', column: 'c', fn: 'distinct' }, { id: 'a', column: 'r', fn: 'avg' }, { id: 'x', column: 'r', fn: 'max', where: { c: 'zz' } }]), { s: 10, n: 4, d: 2, a: 5, x: null });
});

test('a query for the compared stretch does not decide which dates the page covers', () => {
  const s = { period: { window: '30_days', history: true, compare: 'previous_month' }, queries: [{ label: 'now', connection: 'c', file: 'queries/n.sql', time: 'd' }, { label: 'before', connection: 'c', file: 'queries/b.sql', time: 'd' }, { label: 'both', connection: 'c', file: 'queries/x.sql', time: 'd' }] };
  const sql = { 'queries/n.sql': "d >= '{{from}}' AND d < '{{to}}'", 'queries/b.sql': "d >= '{{prev_from}}' AND d < '{{prev_to}}'", 'queries/x.sql': "d >= '{{prev_from}}' AND d < '{{to}}'" };
  P.mark(s, (f) => sql[f]); assert.deepEqual(s.queries.map((q) => !!q.compared), [false, true, false]);
  const got = { now: { from: '2026-11-20', until: '2026-12-18' }, before: { from: '2026-10-20', until: '2026-11-19' } };
  assert.match(P.payload(s, '2026-12-19', NOW, got).text, /^Data 20\/11\/2026 → 18\/12\/2026 · read/);
  const p = P.payload(s, '2026-12-19', NOW, got); assert.equal(p.queries.before.compared, true); assert.equal(p.queries.before.from.slice(0, 10), '2026-10-20');
  assert.equal(P.plan(s, '2026-12-18', NOW)[1].reads, 'comparison: 19/10/2026 → 18/11/2026');
  // a source that stopped long ago, read by SQL that looks for its latest month: the dates found, never «December → September»
  assert.match(P.payload(s, '2026-12-19', NOW, { now: { from: '2023-05-01', until: '2023-09-30' } }).text, /^Data 01\/05\/2023 → 30\/09\/2023 · read/);
  // one query that reads from last month on: its own range starts where the window does
  assert.match(P.payload(s, '2026-12-19', NOW, { both: { from: '2026-10-20', until: '2026-12-18' } }).text, /^Data 20\/11\/2026 → 18\/12\/2026/);
});

// ── the whole way: plan_refresh → create_report → Publish → Refresh ───────────
const APP = path.join(__dirname, '..');
const SECRET = 'test-proxy-secret-period-' + process.pid, ADMIN = 'admin@example.com', ED = 'editor@example.com';
let PORT = 0, child = null, work = '', logs = '', TOKEN = '';
const { freePort } = require('./lib/port.js');
async function call(pathname, { as = ADMIN, method = 'GET', body } = {}) {
  const headers = { 'x-dixi-proxy-secret': SECRET, 'x-remote-user': as };
  if (body !== undefined) headers['content-type'] = 'application/json';
  const r = await fetch(`http://127.0.0.1:${PORT}${pathname}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), redirect: 'manual' });
  const text = await r.text(); let json = null; try { json = JSON.parse(text); } catch (e) { /* not JSON */ }
  return { status: r.status, text, json };
}
const post = (p, body, as) => call(p, { method: 'POST', body, as });
async function mcp(name, args) {
  const r = await fetch(`http://127.0.0.1:${PORT}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json', authorization: `Bearer ${TOKEN}` }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) });
  const j = await r.json();
  return j.result.isError ? { error: j.result.content[0].text } : j.result.structuredContent;
}
const until = async (what, fn) => { for (let i = 0; i < 300; i++) { const v = await fn(); if (v) return v; await new Promise((r) => setTimeout(r, 100)); } throw new Error(`timed out: ${what}\n` + logs.slice(-2500)); };
const rep = async (id, as) => ((await call('/_cockpit', { as })).json.reports || []).find((r) => r.id === id);
const day = (n) => new Date(Date.now() + 7 * 3600000 - n * 86400000).toISOString().slice(0, 10);
const dmy = (s) => s.split('-').reverse().join('/');

test.before(async () => {
  work = fs.mkdtempSync(path.join(os.tmpdir(), 'dixi-period-'));
  PORT = await freePort();
  const env = Object.assign({}, process.env, { PORT: String(PORT), DIXI_BIND: '127.0.0.1', WORK_DIR: work, DATA_DIR: path.join(work, '_data'),
    DIXI_PROXY_SECRET: SECRET, ADMIN_EMAILS: ADMIN, DIXI_SECRET_KEY: 'k'.repeat(44), NODE_ENV: 'test', REBUILD_AT: '23:59', MAX_PERIODS: '10', DIXI_TICK_MS: '300', DIXI_RETRY_MINUTES: '0.02,0.02,0.02' });
  // Two schedules from before the app started, with a run at midnight that nobody was there for.
  fs.mkdirSync(path.join(work, '_data'), { recursive: true });
  const som = { daily: { enabled: true, times: ['00:00', '23:59'] }, keep: 'run' };
  fs.writeFileSync(path.join(work, '_data', 'schedule.json'), JSON.stringify({ 'late-sales': som, 'late-stock': som }));
  child = spawn(process.execPath, ['-r', './dixi-auth.js', 'server.js'], { cwd: APP, env, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.on('data', (b) => { logs += b; }); child.stderr.on('data', (b) => { logs += b; });
  await until('start', async () => { try { return (await fetch(`http://127.0.0.1:${PORT}/healthz`)).ok; } catch (e) { if (child.exitCode !== null) throw new Error(logs.slice(-3000)); return false; } });
  const s = await post('/_datasets/save', { isNew: true, code: 'sales', name: 'Sales', mode: 'replace', columns: [{ name: 'day', type: 'DATE' }, { name: 'revenue', type: 'NUMBER' }] });
  assert.equal(s.status, 200, s.text);
  // one row a day for 100 days, the last one yesterday; revenue 1 a day, so a sum counts the days read
  const csv = 'day,revenue\n' + Array.from({ length: 100 }, (x, i) => `${day(i + 1)},1`).join('\n') + '\n';
  const c = await post('/_datasets/check', { code: 'sales', fileName: 's.csv', b64: Buffer.from(csv).toString('base64') });
  assert.equal(c.json && c.json.ok, true, c.text);
  assert.equal((await post('/_datasets/commit', { token: c.json.token })).status, 200);
  const t = await post('/_mcp_tokens', { name: 'test', scope: 'edit' });
  assert.equal(t.status, 200, t.text); TOKEN = t.json.token || t.json.secret;
});
test.after(() => { if (child) child.kill(); try { fs.rmSync(work, { recursive: true, force: true }); } catch (e) { /* ignore */ } });

const SQL = "SELECT day, revenue FROM sales WHERE day >= '{{from_date}}' AND day < '{{to_date}}' ORDER BY day\n";
const files = (sp, sql) => [{ path: 'spec.json', content: JSON.stringify(sp) }, { path: 'queries/s.sql', content: sql || SQL }];
const Q = { label: 's', connection: 'dixi', file: 'queries/s.sql', time: 'day' };

const mk = async (code, sp, sql) => {
  TOKEN = (await post('/_mcp_tokens', { name: code, scope: 'edit' })).json.token;      // a token may create five new reports a day
  const r = await mcp('create_report', { code, title: code, note: 'for tests', files: files(sp, sql) });
  assert.ok(!r.error, r.error);
  await until('preview ' + code, async () => { const x = await rep(code + '-preview'); return x && x.phase === 'san-sang'; });
  assert.equal((await post('/_pkg_activate', { id: code, periodOk: true })).status, 200);
  assert.equal((await post('/_snapshot', { id: code, on: true })).status, 200);      // these tests are about kept periods; snapshot.test.js has the other kind
};

test('MCP: plan_refresh measures the table, asks what is still open, then returns the block', async () => {
  const a = await mcp('plan_refresh', { connection: 'dixi', schema: 'main', table: 'sales' });
  assert.ok(!a.error, a.error);
  assert.equal(a.measured.column, 'day'); assert.equal(a.measured.data_until, day(1)); assert.equal(a.measured.has_time_of_day, false);
  assert.deepEqual(a.ask_user.map((q) => q.id), ['measures', 'runs', 'compare']); assert.equal(a.spec, null);
  const b = await mcp('plan_refresh', { connection: 'dixi', schema: 'main', table: 'sales', measures: 'so_far', window: '7_days', runs: 'once_a_day', compare: 'none', time_of_day: '08:15' });
  assert.deepEqual(b.ask_user, []);
  assert.deepEqual(b.spec, { period: { window: '7_days', until: 'now', history: true, compare: 'none' }, suggest: { times: ['08:15'], on: 'daily' } });
  assert.match(b.sql_filter, /"?day"? >= '\{\{from_date\}\}' AND "?day"? < '\{\{to_date\}\}'/);
  assert.match(b.examples[1].reads, new RegExp(`→ ${dmy(day(10))}$`));
  const k = await mcp('plan_refresh', { connection: 'dixi', schema: 'main', table: 'sales', measures: 'so_far', window: 'day', runs: 'several_keep', compare: 'none' });
  assert.deepEqual(k.ask_user.map((q) => q.id), ['times']); assert.match(k.problems.join(' '), /no time of day/);
  const k2 = await mcp('plan_refresh', { connection: 'dixi', schema: 'main', table: 'sales', measures: 'so_far', window: 'day', runs: 'several_keep', compare: 'none', times: ['15:00', '10:00'] });
  assert.deepEqual(k2.spec.suggest, { times: ['10:00', '15:00'], on: 'daily', keep: 'run' });
  assert.match(JSON.stringify(k2.examples), /kept as its own version next to 15:00/);
});

test('MCP: a table with one row per month is as old as the end of its newest month; the 1st in a daily table stays a day', async () => {
  const table = async (code, days) => {
    await post('/_datasets/save', { isNew: true, code, name: code, mode: 'replace', columns: [{ name: 'month', type: 'DATE' }, { name: 'revenue', type: 'NUMBER' }] });
    const c = await post('/_datasets/check', { code, fileName: 's.csv', b64: Buffer.from('month,revenue\n' + days.map((d) => d + ',1\n' + d + ',2').join('\n') + '\n').toString('base64') });
    assert.equal((await post('/_datasets/commit', { token: c.json.token })).status, 200, c.text);
    return mcp('plan_refresh', { connection: 'dixi', schema: 'main', table: code });
  };
  const first = (n) => { const d = new Date(day(0)); return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - n, 1)).toISOString().slice(0, 10); };
  const old = (r) => r.problems.filter((p) => /days ago/.test(p)).join();
  const now = await table('months_now', [2, 1, 0].map(first)); assert.equal(now.measured.data_until, first(0).slice(0, 7)); assert.equal(old(now), '');
  const late = await table('months_late', [5, 4, 3].map(first)); assert.match(old(late), new RegExp(`is ${first(3).slice(0, 7)}, which ended \\d+ days ago`));
  const days = []; for (let t = Date.parse(first(4)); t <= Date.parse(first(3)); t += 86400000) days.push(new Date(t).toISOString().slice(0, 10));
  const daily = await table('days_late', days); assert.equal(daily.measured.data_until, first(3)); assert.match(old(daily), new RegExp(`is ${first(3)}, \\d+ days ago`));
});

test('MCP: a new report without the block is refused; with it the preview says what it read', async () => {
  const no = await mcp('create_report', { code: 'sales-7', title: 'Sales 7 days', note: 'for tests', files: files({ title: 'S', queries: [Q] }, 'SELECT * FROM sales') });
  assert.match(no.error, /plan_refresh/);
  const lie = await mcp('create_report', { code: 'sales-7', title: 'Sales 7 days', note: 'for tests', files: files({ title: 'S', period: { window: '7_days' }, queries: [Q] }, 'SELECT * FROM sales') });
  assert.match(lie.error, /old label/);
  const ok = await mcp('create_report', { code: 'sales-7', title: 'Sales 7 days', note: 'for tests', files: files({ title: 'S', period: { window: '7_days', history: true }, suggest: { times: ['08:15'] }, queries: [Q] }) });
  assert.ok(!ok.error, ok.error); assert.match(ok.dates.each_run_reads, /7 days/);
  const p = await until('preview', async () => { const r = await rep('sales-7-preview'); return r && r.phase === 'san-sang' && r; });
  assert.equal(p.fresh.behind, 1);
});

test('Publish: the person confirms the dates; the suggested time becomes the schedule', async () => {
  const pl = (await call('/_publish_plan?id=sales-7')).json;
  assert.equal(pl.needConfirm, true); assert.equal(pl.summary.example.queries[0].reads.split(' → ').length, 2);
  const no = await post('/_pkg_activate', { id: 'sales-7' });
  assert.equal(no.status, 409); assert.equal(no.json.needPeriod, true);
  assert.deepEqual(pl.starts, { on: 'daily', times: ['08:15'], keep: '' }); assert.equal(pl.warnings.length, pl.fixes.length);
  assert.equal((await post('/_pkg_activate', { id: 'sales-7', periodOk: true, schedule: { on: true, time: '25:99' } })).status, 422);
  const ok = await post('/_pkg_activate', { id: 'sales-7', periodOk: true, useSuggested: true });
  assert.equal(ok.status, 200, ok.text);
  assert.equal((await rep('sales-7')).snap, false, 'a new report keeps only its latest data');
  assert.equal((await post('/_snapshot', { id: 'sales-7', on: true })).status, 200);
  const r = await rep('sales-7');
  assert.equal(r.sched.daily.enabled, true); assert.equal(r.sched.daily.time, '08:15');
  assert.match(r.periods[0].text, new RegExp(`^Data ${dmy(day(6))} → ${dmy(day(1))} · read `), 'the period travels with what it covers');
  const html = (await call(`/r/sales-7?period=${day(0)}`)).text;
  assert.match(html, /<script type="application\/json" id="dixi-period">\{"v":1/); assert.match(html, /data-dixi="period"/);
});

test('Refresh: the plan shows the dates first, a past date reads exactly those days', async () => {
  const a = (await call('/_refresh_plan?id=sales-7')).json;
  assert.equal(a.past, false); assert.equal(a.period, day(0)); assert.equal(a.replaces.period, day(0));
  const b = (await call(`/_refresh_plan?id=sales-7&date=${day(20)}`)).json;
  assert.equal(b.reads[0].reads, `${dmy(day(26))} → ${dmy(day(20))}`); assert.equal(b.replaces, null); assert.equal(b.allowed, true);
  assert.match((await call(`/_refresh_plan?id=sales-7&date=${day(-1)}`)).json.why, /future/);
  const pv = await mcp('rebuild', { report: 'sales-7', period: day(20), preview_only: true });
  assert.equal(pv.will_read[0].reads, b.reads[0].reads); assert.equal((await rep('sales-7')).periods.length, 1, 'preview_only runs nothing');
  assert.equal((await post('/_rebuild?id=sales-7', { run_date: day(20) })).status, 200);
  const r = await until('past period', async () => { const x = await rep('sales-7'); return x.periods.length === 2 && x.phase === 'san-sang' && x; });
  assert.equal(r.activePeriod, day(0), 'an old date never becomes what people see');
  assert.match(r.periods[1].text, new RegExp(`^Data ${dmy(day(26))} → ${dmy(day(20))} · read `));
  const d = await mcp('query_report_data', { report: 'sales-7', period: day(20), file: 's.json' });
  assert.ok(!d.error, d.error);
});

test('Refresh: only the owner replaces a past period; the latest numbers stay open to editors', async () => {
  const g = await post('/_grants', { id: 'sales-7', ds: [{ kieu: 'nguoi', id: ADMIN, vai: 'chu', den: '' }, { kieu: 'nguoi', id: ED, vai: 'sua', den: '' }], v: (await rep('sales-7')).quyenV, xacNhanToi: true });
  assert.equal(g.status, 200, g.text);
  assert.match((await call(`/_refresh_plan?id=sales-7&date=${day(20)}`, { as: ED })).json.why, /Only the report owner/);
  assert.equal((await post('/_rebuild?id=sales-7', { run_date: day(20), overwrite: true }, ED)).status, 403);
  assert.equal((await post('/_rebuild?id=sales-7', { overwrite: true }, ED)).status, 200, 'the latest numbers');
  assert.equal((await post('/_rebuild?id=sales-7', { run_date: day(20) })).status, 409, 'an existing period still needs overwrite');
  assert.equal((await post('/_rebuild?id=sales-7', { run_date: day(20), overwrite: true, reason: 'the source corrected it' })).status, 200);
  await until('reason logged', async () => /reason: the source corrected it/.test((await rep('sales-7')).log));
});

test('Refresh: a source that only knows «now» refuses an old date; yesterday’s report is labelled yesterday', async () => {
  await mk('stock-now', { title: 'Stock', period: { window: 'state' }, queries: [{ label: 's', connection: 'dixi', file: 'queries/s.sql' }] }, 'SELECT SUM(revenue) AS units FROM sales');
  const p = (await call(`/_refresh_plan?id=stock-now&date=${day(5)}`)).json;
  assert.equal(p.allowed, false); assert.match(p.why, /only its current state/);
  assert.equal((await post('/_rebuild?id=stock-now', { run_date: day(5) })).status, 422);
  assert.match((await mcp('rebuild', { report: 'stock-now', period: day(5) })).error, /only its current state/);
  await mk('sales-yday', { title: 'Yesterday', period: { window: 'day', until: 'yesterday', history: true }, queries: [Q] });
  const y = await rep('sales-yday');
  assert.equal(y.activePeriod, day(1)); assert.equal(y.fresh.behind, 0);
  assert.equal(y.periods[0].text.split(' · read')[0], `Data ${dmy(day(1))} → ${dmy(day(1))}`);
  assert.match((await call(`/_refresh_plan?id=sales-yday&date=${day(0)}`)).json.why, /closed days only/);
});

test('a day without data: said on the page and in the list', async () => {
  await mk('no-rows', { title: 'None', period: { window: 'day', history: true }, queries: [Q] });       // the table stops yesterday, the report reads today
  const r = await rep('no-rows'); assert.equal(r.fresh.empty, true); assert.match(r.fresh.text, /^No data for /);
  assert.match((await call('/r/no-rows')).text, /"text":"No data for /);
});

test('reports without a connection: nothing asked, nothing added', async () => {
  const f = [{ path: 'spec.json', content: JSON.stringify({ title: 'Code', queries: [{ label: 'x', file: 'queries/x.mjs' }], builder: 'builder/p.html' }) },
    { path: 'queries/x.mjs', content: "import fs from 'node:fs'; import path from 'node:path'; fs.writeFileSync(path.join(process.env.OUT_DIR, 'x.json'), JSON.stringify({ rows: [{ a: 1 }] }));" },
    { path: 'builder/p.html', content: '<!doctype html><html><head><title>x</title></head><body><script>async function ingestInlineGz(l){}</script></body></html>' }];
  const u = await post('/_preview?id=code-only', { files: f, note: 'no connection' });
  assert.equal(u.status, 200, u.text);
  await until('preview', async () => { const x = await rep('code-only-preview'); return x && x.phase === 'san-sang'; });
  assert.deepEqual((await call('/_publish_plan?id=code-only')).json, { applies: false, isNew: true, owner: ADMIN, starts: { on: 'daily', times: ['23:59'], keep: '' } });
  assert.equal((await post('/_pkg_activate', { id: 'code-only', schedule: { on: true, time: '06:45' } })).status, 200);
  assert.deepEqual([(await rep('code-only')).sched.daily.enabled, (await rep('code-only')).sched.daily.time], [true, '06:45'], 'the time chosen in the Publish dialog');
  const r = await rep('code-only');
  assert.equal(r.fresh, null); assert.equal(r.periods[0].text, '');
  assert.doesNotMatch((await call('/r/code-only')).text, /id="dixi-period"/);
  assert.match((await call(`/_refresh_plan?id=code-only&date=${day(3)}`)).json.why, /only its latest data/);
  assert.equal((await post('/_snapshot', { id: 'code-only', on: true })).status, 200);
  assert.equal((await call(`/_refresh_plan?id=code-only&date=${day(3)}`)).json.allowed, true);
});

test('without snapshots: refreshes and scheduled runs replace the one copy; past dates are refused, also in bulk', async () => {
  await mk('latest-only', { title: 'Latest', period: { window: '7_days', history: true }, queries: [Q] });
  assert.equal((await post('/_snapshot', { id: 'latest-only', on: false })).status, 200);
  const f = path.join(pdir('latest-only'), day(0) + '.json'), first = Date.now() - 7200000, t = nowHm();      // read two hours ago, so the run is due
  const m = Object.assign(JSON.parse(fs.readFileSync(f)), { builtAt: first });
  fs.rmSync(f); fs.writeFileSync(f, JSON.stringify(m));                     // a new file, so the list of periods is read again
  assert.equal((await post('/_schedule', { id: 'latest-only', daily: { enabled: true, times: ['00:00', t] } })).json.keep, 'day', 'no version by hour');
  const r = await until('the run', async () => { const x = await rep('latest-only'); return x.phase === 'san-sang' && !x.chay.length && x.periods[0].at > first && x.periods[0].only && x; });
  assert.deepEqual(r.periods.map((p) => p.date), [day(0)]);
  assert.equal((await post('/_rebuild?id=latest-only', {})).status, 200, 'refreshing again needs no overwrite');
  await until('by hand', async () => { const x = await rep('latest-only'); return x.phase === 'san-sang' && !x.chay.length && x.periods[0].at > r.periods[0].at; });
  assert.equal((await post('/_rebuild?id=latest-only', { run_date: day(5) })).status, 422);
  assert.match((await call(`/_backfill?id=latest-only&from=${day(5)}&to=${day(3)}`)).json.why, /only its latest data/);
  const o = await call(`/r/latest-only?period=${day(9)}`); assert.equal(o.status, 302);
});

// ── several runs a day (R3) ───────────────────────────────────────────────────
const nowHm = () => new Date(Date.now() + 7 * 3600000).toISOString().slice(11, 16);
const pdir = (id) => path.join(work, id, 'periods');
const put = (id, key, html, meta) => { fs.writeFileSync(path.join(pdir(id), key + '.html'), `<html><head></head><body>${html}</body></html>`); fs.writeFileSync(path.join(pdir(id), key + '.json'), JSON.stringify(meta)); };
const at = (k, hm) => Date.parse(`${k}T${hm}:00+07:00`);

test('runs: each scheduled run is its own version; Refresh by hand never touches it', async () => {
  await mk('log-day', { title: 'Log', period: { window: '7_days', history: true }, queries: [Q] });
  const t = nowHm(), s = await post('/_schedule', { id: 'log-day', daily: { enabled: true, times: [t, '23:59'] } });
  assert.equal(s.status, 200, s.text); assert.equal(s.json.keep, 'run', 'several times a day are kept unless told otherwise');
  const key = P.verKey(day(0), t);
  let r = await until('the run', async () => { const x = await rep('log-day'); return x.periods.some((p) => p.date === key) && x.phase === 'san-sang' && x; });
  assert.equal(r.slots[0].st, 'ok'); assert.equal(r.next.time, '23:59');
  const v = r.periods.find((p) => p.date === key);
  assert.equal(v.ten, t); assert.equal(JSON.parse(fs.readFileSync(path.join(pdir('log-day'), key + '.json'))).period.main.to.slice(11, 16), t, 'the cut-off is the scheduled time');
  const bytes = fs.readFileSync(path.join(pdir('log-day'), key + '.html'), 'utf8');
  assert.deepEqual((await call('/_refresh_plan?id=log-day')).json.others, [t]);
  assert.equal((await post('/_rebuild?id=log-day', { overwrite: true })).status, 200);
  r = await until('by hand', async () => { const x = await rep('log-day'); return x.phase === 'san-sang' && x.periods[0].date === day(0) && !x.chay.length && x.periods[0].by && x; });
  assert.match(r.periods[0].ten, /^latest \d\d:\d\d$/); assert.equal(r.activePeriod, day(0), 'the newest numbers are what people see');
  assert.equal(fs.readFileSync(path.join(pdir('log-day'), key + '.html'), 'utf8'), bytes);
  assert.equal((await call(`/r/log-day?period=${key}`)).status, 200);
});

test('runs: a scheduled run that goes further takes the place of «latest»', async () => {
  await mk('log-two', { title: 'Log', period: { window: '7_days', history: true }, queries: [Q] });
  const f = path.join(pdir('log-two'), day(0) + '.json'), m = JSON.parse(fs.readFileSync(f));
  m.builtAt = Date.now() - 7200000; m.period.main.to = new Date(Date.now() - 7200000 + 7 * 3600000).toISOString().slice(0, 19) + '+07:00';
  fs.writeFileSync(f, JSON.stringify(m));
  const t = nowHm();
  await post('/_schedule', { id: 'log-two', daily: { enabled: true, times: [t, '23:59'] } });
  const r = await until('the run', async () => { const x = await rep('log-two'); return x.periods.some((p) => p.date === P.verKey(day(0), t)) && x; });
  assert.deepEqual(r.periods.map((p) => p.date), [P.verKey(day(0), t)]); assert.equal(r.activePeriod, P.verKey(day(0), t));
});

test('versions: a plain date opens the last run of that day; old days shrink to their last run; pinned ones stay', async () => {
  const d1 = day(1), d20 = day(20);
  put('log-two', d1 + 'T1000', 'ten', { builtAt: at(d1, '10:00') }); put('log-two', d1 + 'T1500', 'three', { builtAt: at(d1, '15:00') });
  for (const h of ['0800', '1200', '1800']) put('log-two', `${d20}T${h}`, h, { builtAt: at(d20, h.slice(0, 2) + ':00') });
  assert.match((await call(`/r/log-two?period=${d1}`)).text, /three/); assert.match((await call(`/r/log-two?period=${d1}T1000`)).text, /ten/);
  assert.equal((await call(`/r/log-two?period=${d1}T1100`)).status, 404);
  const sh = await post('/_shares', { report: 'log-two', period: `${d20}T0800`, days: 7, note: 'pinned' });
  assert.ok(sh.status < 300, sh.text);
  assert.equal((await post('/_rebuild?id=log-two', { overwrite: true })).status, 200);
  const r = await until('pruned', async () => { const x = await rep('log-two'); return !x.periods.some((p) => p.date === `${d20}T1200`) && x; });
  const ks = r.periods.map((p) => p.date);
  assert.ok(ks.includes(`${d20}T1800`) && ks.includes(`${d20}T0800`) && ks.includes(`${d1}T1000`), ks.join(' '));
});

test('runs: a failed run is tried again until it works, under the same time', async () => {
  const ds = { isNew: true, code: 'flaky', name: 'Flaky', mode: 'replace', columns: [{ name: 'day', type: 'DATE' }, { name: 'revenue', type: 'NUMBER' }] };
  const loadTable = async () => { assert.equal((await post('/_datasets/save', ds)).status, 200); const c = await post('/_datasets/check', { code: 'flaky', fileName: 'f.csv', b64: Buffer.from(`day,revenue\n${day(1)},5\n`).toString('base64') }); await post('/_datasets/commit', { token: c.json.token }); };
  await loadTable();
  await mk('flaky-rep', { title: 'Flaky', period: { window: '7_days', history: true }, queries: [Q] }, SQL.replace('FROM sales', 'FROM flaky'));
  assert.equal((await post('/_datasets/delete', { code: 'flaky', confirm: 'flaky' })).status, 200);
  const t = nowHm(), key = P.verKey(day(0), t);
  await post('/_schedule', { id: 'flaky-rep', daily: { enabled: true, times: [t, '23:59'] } });
  await until('first failure', async () => /run failed: trying again/.test((await rep('flaky-rep')).log));
  assert.ok((await rep('flaky-rep')).ready, 'people keep the last good copy');
  const hb = (await call('/_health/board')).json, hr = hb.reports.find((x) => x.id === 'flaky-rep');
  if (hr.status === 'retry') assert.ok(!hb.issues.some((i) => i.id === 'flaky-rep'), 'no alarm while Dixi is still trying by itself');
  await loadTable();
  const r = await until('recovered', async () => { const x = await rep('flaky-rep'); return x.periods.some((p) => p.date === key) && x.slots[0].st === 'ok' && x; });
  assert.equal(r.activePeriod, r.periods[0].date);
});

test('runs: a missed run is made up for only when the source can answer for that time', async () => {
  if (nowHm() < '01:05') return;                      // just after midnight nothing is late yet
  await mk('late-sales', { title: 'Late', period: { window: '7_days', history: true }, queries: [Q] });
  const r = await until('caught up', async () => { const x = await rep('late-sales'); return x.periods.some((p) => p.date === day(0) + 'T0000') && x; });
  assert.equal(r.slots[0].st, 'ok'); assert.equal(r.activePeriod, day(0), 'a run that stands for midnight is older than the current numbers');
  await mk('late-stock', { title: 'Late stock', period: { window: 'state' }, queries: [{ label: 's', connection: 'dixi', file: 'queries/s.sql' }] }, 'SELECT SUM(revenue) AS units FROM sales');
  const k = await until('missed', async () => { const x = await rep('late-stock'); return x.slots[0].st === 'missed' && x; });
  assert.ok(!k.periods.some((p) => p.time), 'no version pretends to be from midnight');
  const is = (await call('/_health/board')).json.issues.filter((i) => i.id === 'late-stock');
  assert.equal(is.length, 1, JSON.stringify(is)); assert.match(is[0].title, /00:00 run missed/); assert.match(is[0].key, /:once:/, 'told one time, never «resolved» at midnight');
});

test('past dates: the replaced version is kept with its reason and can be put back', async () => {
  const d = day(15), one = async (reason) => {
    assert.equal((await post('/_rebuild?id=log-day', { run_date: d, overwrite: true, reason })).status, 200);
    return until('period ' + d, async () => { const x = await rep('log-day'); return x.periods.some((p) => p.date === d) && x.phase === 'san-sang' && !x.chay.length && x; });
  };
  await one(''); const a = fs.readFileSync(path.join(pdir('log-day'), d + '.json'), 'utf8');
  await new Promise((r) => setTimeout(r, 20));
  await one('returns corrected');
  const r = await until('kept', async () => { const x = await rep('log-day'); return x.old.length === 1 && x; });
  assert.equal(r.old[0].reason, 'returns corrected'); assert.equal(r.old[0].by, ADMIN); assert.equal(r.old[0].date, d);
  assert.equal((await post('/_period_restore', { id: 'log-day', name: r.old[0].name })).status, 200);
  assert.equal(JSON.parse(fs.readFileSync(path.join(pdir('log-day'), d + '.json'))).builtAt, JSON.parse(a).builtAt);
  assert.equal((await rep('log-day')).old.length, 1, 'Restore can itself be undone');
  assert.equal((await post('/_period_restore', { id: 'log-day', name: '../../x' })).status, 404);
});

test('partial: a source that lags is tried again, then reported on Health', async () => {
  await mk('lag-rep', { title: 'Lag', period: { window: '7_days', history: true, max_lag_minutes: 1 }, queries: [Q] });     // the data stops yesterday
  const t = nowHm(); await post('/_schedule', { id: 'lag-rep', daily: { enabled: true, times: [t, '23:59'] } });
  const r = await until('all tries', async () => { const x = await rep('lag-rep'); return x.slots[0].st === 'ok' && x.slots[0].partial && x; });
  assert.match(r.log, /source not fully loaded: trying again/); assert.match(r.log, /stays partial after 4 tries/);
  const is = (await call('/_health/board')).json.issues.filter((i) => i.id === 'lag-rep'); assert.ok(is.some((i) => /data is partial/.test(i.title)), JSON.stringify(is));
});

// ── R4: lock, many past dates, run log, a report on another clock ─────────────
const LOG = [{ id: 'revenue', name: 'Revenue', query: 's', column: 'revenue', fn: 'sum' }];
test('log: every full refresh writes its numbers once; the page carries them', async () => {
  await mk('log-num', { title: 'Num', period: { window: '7_days', history: true }, log: LOG, queries: [Q] });
  let j = (await call('/_runlog?id=log-num')).json;
  assert.equal(j.rows.length, 1, 'the published preview counts as the first run'); assert.equal(j.rows[0].v.revenue, 6, 'six days of data in the last seven');
  assert.equal((await post('/_rebuild?id=log-num', { run_date: day(10) })).status, 200);
  j = await until('second line', async () => { const x = (await call('/_runlog?id=log-num')).json; return x.rows.length === 2 && x; });
  assert.deepEqual(j.rows.map((x) => x.key), [day(0), day(10)], 'newest period first');
  assert.deepEqual([j.rows[1].kind, j.rows[1].v.revenue], ['past', 7]);
  const html = (await call(`/r/log-num?period=${day(10)}`)).text, p = JSON.parse(/id="dixi-period">([\s\S]*?)<\/script>/.exec(html)[1]);
  assert.deepEqual(p.log.map((x) => [x.key, x.values.revenue]), [[day(10), 7], [day(0), 6]]); assert.equal(p.logNames.revenue, 'Revenue');
  assert.match((await call('/_runlog?id=log-num&csv=1')).text, /version,kind,read_at,partial,Revenue/);
  assert.equal((await call('/_runlog?id=log-num', { as: ED })).status, 403);
  TOKEN = (await post('/_mcp_tokens', { name: 'log', scope: 'edit' })).json.token;
  assert.equal((await mcp('get_run_log', { report: 'log-num' })).runs[0].values.revenue, 7);
  assert.match((await mcp('create_report', { code: 'bad-log', title: 'Bad log', note: 'for tests', files: files({ title: 'B', period: { window: '7_days' }, log: [{ id: 'x', query: 'nope', fn: 'count' }], queries: [Q] }) })).error, /no query/);
});

test('lock: nothing replaces, deletes or restores over a locked version', async () => {
  const d = day(10), f = path.join(pdir('log-num'), d + '.html'), a = fs.statSync(f).mtimeMs;
  assert.equal((await post('/_period_lock', { id: 'log-num', period: d, lock: true, note: 'month-end close' })).status, 200);
  assert.equal((await rep('log-num')).periods.find((p) => p.date === d).lock.note, 'month-end close');
  const r = await post('/_rebuild?id=log-num', { run_date: d, overwrite: true, reason: 'try' }); assert.equal(r.status, 422); assert.match(r.json.error, /locked by/);
  assert.equal((await post('/_period_delete', { id: 'log-num', period: d })).status, 409);
  assert.match((await mcp('rebuild', { report: 'log-num', period: d, overwrite: true })).error, /locked/);
  // today's version locked: the refresh of «latest» and the schedule leave it alone too
  await post('/_period_lock', { id: 'log-num', period: day(0), lock: true });
  assert.equal((await post('/_rebuild?id=log-num', { overwrite: true })).status, 422);
  assert.equal(fs.statSync(f).mtimeMs, a);
  for (const k of [d, day(0)]) assert.equal((await post('/_period_lock', { id: 'log-num', period: k, lock: false })).status, 200);
  assert.equal((await call(`/_refresh_plan?id=log-num&date=${d}`)).json.allowed, true);
});

test('backfill: says what it will do, runs one date at a time, skips what exists, is locked or would not be kept', async () => {
  const g = (q) => call(`/_backfill?id=log-num&from=${q[0]}&to=${q[1]}${q[2] || ''}`).then((r) => r.json);
  const a = await g([day(12), day(9)]);
  assert.deepEqual(a.dates, [day(9), day(11), day(12)], 'newest first, without the one that exists'); assert.deepEqual(a.existing, [day(10)]);
  const far = await g([day(60), day(9)]); assert.equal(far.dates.length, 8, 'ten days are kept and two exist'); assert.ok(far.dropped.length > 30);
  assert.match((await g([day(5), day(9)])).why, /after the end date/);
  assert.match((await call(`/_backfill?id=stock-now&from=${day(9)}&to=${day(5)}`)).json.why, /only its current state/);
  assert.match((await call(`/_backfill?id=code-only&from=${day(9)}&to=${day(5)}`)).json.why, /does not read a connection/);
  const pv = await mcp('backfill', { report: 'log-num', from: day(12), to: day(9), preview_only: true }); assert.deepEqual(pv.dates, a.dates);
  assert.equal((await rep('log-num')).backfill, null, 'preview_only starts nothing');
  const s = await post('/_backfill', { id: 'log-num', from: day(12), to: day(9) }); assert.equal(s.status, 200, s.text); assert.equal(s.json.count, 3);
  assert.equal((await post('/_backfill', { id: 'log-num', from: day(12), to: day(9) })).status, 422, 'one at a time');
  const r = await until('all dates', async () => { const x = await rep('log-num'); return x.backfill && !x.backfill.running && x; });
  assert.deepEqual([r.backfill.ok, r.backfill.fail], [3, 0]); for (const k of [9, 10, 11, 12]) assert.ok(r.periods.some((p) => p.date === day(k)), day(k));
  assert.equal(r.activePeriod, day(0));
  assert.equal((await call('/_runlog?id=log-num')).json.rows.length, 5);
});

test('a report on another clock: its own day, its own run times', async () => {
  const z = 'Pacific/Kiritimati';                                   // UTC+14: seven hours ahead of the installation
  const a = await mcp('plan_refresh', { connection: 'dixi', schema: 'main', table: 'sales', measures: 'so_far', window: '7_days', runs: 'once_a_day', compare: 'none', timezone: z });
  assert.equal(a.spec.period.tz, z); assert.match(a.measured.time_zone, /Kiritimati time/);
  await mk('far-away', { title: 'Far', period: { window: '7_days', history: true, tz: z }, queries: [Q] });
  const k = TZ.day(Date.now(), z), r = await rep('far-away');
  assert.equal(r.activePeriod, k); assert.equal(r.tzName, 'Kiritimati time');
  const t = TZ.text(Date.now(), z).slice(11, 16);
  await post('/_schedule', { id: 'far-away', daily: { enabled: true, times: [t, '23:59'] } });
  const x = await until('its run', async () => { const y = await rep('far-away'); return y.periods.some((p) => p.date === P.verKey(k, t)) && y; });
  assert.equal(x.slots[0].st, 'ok');
});

test('share link pinned to a version: the reader is told when it was refreshed afterwards', async () => {
  const d = day(11), sh = await post('/_shares', { report: 'log-num', period: d, days: 7, note: 'pin' });
  assert.ok(sh.status < 300, sh.text);
  const u = '/' + sh.json.path, first = await call(u); assert.equal(first.status, 200);
  assert.doesNotMatch(first.text, /__dixi_thay/);
  await new Promise((r) => setTimeout(r, 20));
  assert.equal((await post('/_rebuild?id=log-num', { run_date: d, overwrite: true, reason: 'corrected' })).status, 200);
  await until('told', async () => /__dixi_thay[\s\S]*refreshed on/.test((await call(u)).text));
});
