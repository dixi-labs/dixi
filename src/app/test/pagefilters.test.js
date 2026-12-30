// Filters a reader sets, pages, big numbers with a comparison, the timeline (the Builder design notes).
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const Q = require('../query/engine.js');
const G = require('../query/grain.js');
const V = require('../viz/viz.js');
const W = require('../viz/view.js');
const FL = require('../viz/filters.js');

const TODAY = '2026-08-17', day = (d, n) => Q.shiftLevel(d, 'day', n);
const col = (name, type, role, more) => Object.assign({ name, label: name[0].toUpperCase() + name.slice(1), type, role: role === 'm' ? 'measure' : 'dimension' }, more);
const MODEL = { id: 'm1', name: 'Orders', version: 1, source: { conn: 'dixi', kind: 'table', schema: 'main', table: 'orders' }, calcs: [],
  columns: [col('day', 'date', 'd'), col('region', 'string', 'd'), col('store', 'string', 'd'), col('secret', 'string', 'd', { hidden: true }), col('amount', 'number', 'm', { agg: 'sum', format: 'money' }), col('cost', 'number', 'm', { agg: 'sum', format: 'money' })] };
let DB = null;
function db() {
  if (DB) return DB;
  DB = new DatabaseSync(':memory:'); DB.exec('CREATE TABLE orders (day TEXT, region TEXT, store TEXT, secret TEXT, amount REAL, cost REAL)');
  const add = DB.prepare('INSERT INTO orders VALUES (?,?,?,?,?,?)'); let x = 7;
  for (let d = '2023-01-01'; d <= TODAY; d = day(d, 1)) ['North', 'South', 'West'].forEach((r, i) => { x = (x * 48271) % 2147483647; if (x % 5) add.run(d, r, r[0] + (x % 3), 's' + i, 10 + x % 90, 3 + x % 40); });
  return DB;
}
const models = { get: (id) => (id === 'm1' ? MODEL : null), canManage: () => true }, connectors = { has: () => true, typeOf: () => 'dixi', configOf: () => ({}) };
const D = require('../builder/dash-report.js');
D.init({ models, connectors, isAdmin: () => true, explore: { run: async () => ({ ok: true, rows: [{ n: 1 }] }) } });
const F_DAY = { id: 'fd', f: 'c:day', rel: 'l12' }, m = (id, f) => ({ id, f, agg: 'sum' });
const chart = (id, state, more) => Object.assign({ id, chart: 'bar', title: id, w: 6, h: 240, view: { model: 'm1', state } }, more);
const flt = (id, kind, on, more) => Object.assign({ id, chart: 'filter', title: id, w: 3, h: 80, filter: FL.clean(Object.assign({ kind, on: [{ model: 'm1', col: on }] }, more && more.f)) }, more && more.b);

/** What the page of a report does: the rows its SQL gives, then a chart with what the reader chose. */
async function report(blocks, more) {
  const b = await D.build({ email: 'a@example.com' }, { code: 'HL-1', title: 'Board' }, 1, Object.assign({ blocks }, more));
  const L = JSON.parse(/id="dixi-dashboard">([\s\S]*?)<\/script>/.exec(b.files.find((f) => /report\.html$/.test(f.path)).content)[1]), lab = Object.keys(L.models)[0], pub = L.models[lab].model;
  const sql = b.files.find((f) => /\.sql$/.test(f.path)).content.replace(/\{\{rel_(\w+?)_(from|to)\}\}/g, (a, r, e) => Q.relRange(r, new Date(TODAY + 'T00:00:00Z'))[e === 'from' ? 0 : 1]);
  const rows = db().prepare(sql).all(), mine = L.blocks.filter((x) => x.view), filters = L.blocks.filter((x) => x.filter), specs = [];
  mine.forEach((x) => { const S = W.norm(x.view.state), F = W.fields(pub, S), all = FL.wide(filters, x, F, S), P = W.plans(F, S, all); specs.push(P.plan.spec); if (P.plan2) specs.push(P.plan2.spec); });
  const g = G.design(pub, specs, { extraDims: L.models[lab].extraDims, reach: FL.dates(filters, mine) });
  const today = new Date(TODAY + 'T00:00:00Z');
  return { L, b, rows, sql, g, pub, ask(id, chosen) {
    const x = mine.find((y) => y.id === id), S = W.norm(JSON.parse(JSON.stringify(x.view.state))), F = W.fields(pub, S), extra = [];
    FL.split(filters, x).on.forEach((y) => { const c = (chosen || {})[y.f.id] || y.f.filter.start; if (y.f.filter.kind === 'period') FL.without(S, F, y.col); const q = FL.toFilter(y.f.filter, y.col, c, TODAY); if (q) extra.push(q); });
    const P = W.plans(F, S, extra), run = (p) => G.answer(rows, g, p.spec, today), r = run(P.plan), a = W.answer(F, S, P, r, P.plan2 && run(P.plan2)), vm = W.vm(F, S, a.groups, 600, 300, { today: TODAY, extra, kpi: P.kpi, note: a.note }); vm.grand = a.grand;
    return { S, F, P, a, extra, out: V.render(vm) };
  } };
}
const sum = (where, what = 'SUM(amount)') => db().prepare(`SELECT ${what} AS n FROM orders WHERE ${where}`).get().n;
const near = (a, b, s) => assert.ok(Math.abs(Number(a) - Number(b)) < 1e-6 * Math.max(1, Math.abs(b)), `${s || ''} ${a} is not ${b}`);
const BY_REGION = { sh: { rows: [{ id: 'r', f: 'c:region' }], cols: [m('a', 'c:amount')], filters: [F_DAY] } };
const total = (x) => x.a.groups.reduce((s, g) => s + g.m.a, 0);

test('what is stored of a filter: one field per model, a period that exists, nothing else', () => {
  assert.equal(FL.clean(null), null); assert.equal(FL.clean({ kind: 'list', on: [] }), null); assert.equal(FL.clean({ kind: 'list', on: [{ model: 'm1' }] }), null);
  const f = FL.clean({ kind: 'period', on: [{ model: 'm1', col: 'day', x: 1 }, { model: 'm1', col: 'other' }], start: { rel: 'toString' }, back: 9, extra: 1 });
  assert.deepEqual(f, { kind: 'period', on: [{ model: 'm1', col: 'day' }], start: { rel: 'ty' }, back: 1 });
  assert.deepEqual(FL.choice('period', { from: '2026-03-01', to: '2026-01-01' }), { from: '2026-01-01', to: '2026-03-01' }); assert.deepEqual(FL.choice('period', { from: '2026-02-31', to: '2026-03-01' }), { rel: 'ty' });
  assert.deepEqual(FL.choice('list', { vals: ['a', { b: 1 }, null, 2] }), { vals: ['a', null, 2] });
  assert.deepEqual(FL.pages(['Sales']), []); assert.deepEqual(FL.pages(['Sales', '']), ['Sales', 'Page 2']); assert.equal(FL.pages(Array(30).fill('x')).length, 10);
  assert.deepEqual([{ page: 0 }, {}, { page: 2 }, { page: 9 }].map((b) => FL.pageOf(b, 3)), [0, 1, 2, 1]);
});

test('a dashboard is saved with its pages and filters; one without them is saved as before', () => {
  const clean = require('../builder/dashboards.js').clean, old = { name: 'x', blocks: [{ id: 'b1', chart: 'bar', title: 't', w: 6, h: 240, meta: {} }] };
  assert.deepEqual(Object.keys(clean(old).spec), ['format', 'version', 'name', 'blocks']); assert.deepEqual(Object.keys(clean(old).spec.blocks[0]), ['id', 'chart', 'title', 'w', 'h', 'meta']);
  const s = clean({ name: 'x', pages: ['A', 'B'], blocks: [Object.assign(flt('f1', 'list', 'region'), { page: 0 }), chart('c1', BY_REGION, { page: 2, nofilter: true }), chart('c2', BY_REGION, { page: 7 })] }).spec;
  assert.deepEqual(s.pages, ['A', 'B']); assert.equal(s.blocks[0].filter.on[0].col, 'region'); assert.deepEqual(s.blocks.map((b) => b.page), [0, 2, 1]); assert.deepEqual(s.blocks.map((b) => b.nofilter), [undefined, true, undefined]);
});

test('a report with filters: every period and value gives the numbers of the source', async () => {
  const r = await report([flt('per', 'period', 'day', { f: { back: 2 } }), flt('reg', 'list', 'region'), chart('sales', BY_REGION), chart('fixed', BY_REGION, { nofilter: true })]);
  assert.match(r.sql, /WHERE/); assert.ok(r.rows.every((x) => x.day__day >= '2024-01-01'), 'nothing older than what can be chosen');
  near(total(r.ask('sales')), sum("day >= '2026-01-01'"), 'this year');
  near(total(r.ask('sales', { per: { year: 2024 } })), sum("day LIKE '2024%'"), '2024');
  near(total(r.ask('sales', { per: { rel: 'ly' }, reg: { vals: ['North', 'West'] } })), sum("day LIKE '2025%' AND region IN ('North','West')"), 'last year, two regions');
  near(total(r.ask('sales', { per: { from: '2025-11-05', to: '2026-02-03' } })), sum("day BETWEEN '2025-11-05' AND '2026-02-03'"), 'both days are in');
  near(total(r.ask('sales', { per: { from: '2020-01-01', to: '2024-01-31' } })), sum("day BETWEEN '2024-01-01' AND '2024-01-31'"), 'not before the data');
  for (const [rel, from] of [['l7d', '2026-08-11'], ['l30d', '2026-07-19'], ['mtd', '2026-08-01'], ['l3', '2026-06-01'], ['l12', '2025-09-01']]) near(total(r.ask('sales', { per: { rel } })), sum(`day >= '${from}'`), rel);
  // outside of the filters: its own period, whatever is chosen
  near(total(r.ask('fixed', { per: { year: 2024 }, reg: { vals: ['North'] } })), sum("day >= '2025-09-01'"), 'fixed');
  assert.deepEqual(G.values(r.rows, r.g, 'region').sort(), ['North', 'South', 'West']);
  const spec = JSON.parse(r.b.files.find((f) => f.path === 'spec.json').content); assert.ok(spec.model.scope.includes('Day: this year and 2 before it. Readers choose the period.'), JSON.stringify(spec.model.scope));
  assert.doesNotMatch(JSON.stringify(r.L), /secret/i);
});

test('a filter works on the charts it is seen with', async () => {
  const pages = ['One', 'Two'], r = await report([flt('per', 'period', 'day', { b: { page: 1 } }), chart('c1', BY_REGION, { page: 1 }), chart('c2', BY_REGION, { page: 2 })], { pages });
  assert.deepEqual(r.L.pages, pages); near(total(r.ask('c1', { per: { rel: 'ly' } })), sum("day LIKE '2025%'")); near(total(r.ask('c2', { per: { rel: 'ly' } })), sum("day >= '2025-09-01'"), 'the other page');
  assert.deepEqual([[1, 1], [1, 2], [0, 2], [undefined, 1]].map(([a, b]) => FL.together({ page: a }, { page: b })), [true, false, true, true]);
  // weekdays and a Top N of a date are no period: they stay
  const S = W.norm({ sh: { filters: [F_DAY, { id: 'x', f: 'c:day', level: 'weekday', vals: [1] }] } }); FL.without(S, W.fields({ fields: MODEL.columns, calcs: [] }, S), 'day'); assert.deepEqual(S.sh.filters.map((p) => p.id), ['x']);
});

test('a filter that cannot work says so before a report is made', async () => {
  await assert.rejects(report([flt('Who', 'list', 'secret'), chart('c', BY_REGION)]), /The filter "Who" uses a field that is no longer in the model/);
  await assert.rejects(report([flt('When', 'list', 'day'), chart('c', BY_REGION)]), /The filter "When": the type of its field was changed/);
  const r = await report([Object.assign(flt('x', 'list', 'region'), { filter: { kind: 'list', on: [{ model: 'gone', col: 'region' }] } }), chart('c', BY_REGION)]); assert.equal(r.L.blocks[0].filter, undefined, 'a filter on a model no chart uses');
});

const KPI = (kpi, filters) => ({ sh: { label: [m('a', 'c:amount'), m('c', 'c:cost')], filters: filters || [{ id: 'fd', f: 'c:day', rel: 'ty' }] }, kpi });
test('a big number next to last year and to the period before, with its line', async () => {
  const r = await report([flt('per', 'period', 'day', { f: { back: 1 } }), chart('k', KPI({ cmp: 'ly', line: true, down: { 'c:cost': 1 } }), { chart: 'kpi' }), chart('p', KPI({ cmp: 'pp' }), { chart: 'kpi' })]);
  const k = r.ask('k'), g = k.a.groups[0]; near(g.m.a, sum("day >= '2026-01-01'")); near(g.m['a~was'], sum("day BETWEEN '2025-01-01' AND '2025-08-17'"), 'the same days of last year');
  const days = k.a.grand.byCol, months = Object.keys(days).map((x) => JSON.parse(x)[0]).sort(); assert.equal(months.length, 8); near(days['["2026-03-01"]'].a, sum("day LIKE '2026-03%'"), 'the line');
  assert.match(k.out.html, /vs a year ago/); assert.equal((k.out.html.match(/class="vz-spark"/g) || []).length, 2); assert.match(k.out.html, /stroke-dasharray="3 4"/, 'the month that is not over');
  // cost: more is worse. The arrow says up, the colour says bad.
  const up = g.m.c > g.m['c~was']; assert.equal(new RegExp(up ? 'vz-bad">▲' : 'vz-good">▼').test(k.out.html), true);
  // another period: compared with the days before it, or with the year before the data begins
  const p = r.ask('p', { per: { from: '2026-03-01', to: '2026-03-10' } }).a.groups[0]; near(p.m.a, sum("day BETWEEN '2026-03-01' AND '2026-03-10'")); near(p.m['a~was'], sum("day BETWEEN '2026-02-19' AND '2026-02-28'"), 'ten days before');
  const y = r.ask('k', { per: { rel: 'ly' } }).a.groups[0]; near(y.m['a~was'], sum("day LIKE '2024%'"), 'the year before the first that can be chosen is in the data too');
  const half = r.ask('p', { per: { from: '2025-01-10', to: '2026-08-17' } }); assert.equal(half.a.groups[0].m['a~was'], null, 'half of a period is no comparison'); assert.match(half.a.note, /begins before the data of this report/); assert.match(half.out.html, /No figure for the previous period/);
  assert.equal(r.ask('k', { per: { rel: 'l30d' } }).P.kpi.level, 'day');
});
test('a big number without a date filter says what is missing, a percentage changes by points', () => {
  const pub = { id: 'm1', fields: MODEL.columns.filter((c) => !c.hidden), calcs: [{ name: 'Margin', expr: '1 - SUM([Cost]) / SUM([Amount])', format: 'pct', status: 'approved' }] };
  const S = W.norm(KPI({ cmp: 'ly' }, [{ id: 'x', f: 'c:region', vals: ['North'], mode: 'in' }])), F = W.fields(pub, S), P = W.plans(F, S); assert.equal(P.plan.spec.measures.length, 2); assert.match(P.kpi.why, /Add a date filter/);
  const draw = (now, was, kpi, fmt, w, h) => V.render({ shelves: { cols: [], rows: [], color: [], size: [], label: [{ id: 'a', kind: 'm', label: 'Margin', fmt }], detail: [], tooltip: [] }, groups: [{ v: {}, m: { a: now, 'a~was': was } }], mark: 'auto', labels: false, fit: 'width', totals: false, analytics: [], width: w || 300, height: h || 160, kpi: Object.assign({ cmp: 'pp', down: {} }, kpi) }).html;
  assert.match(draw(0.25, 0.22, {}, 'pct'), /▲ \+3\.0 points/); assert.match(draw(80, 100, {}, 'number'), /vz-bad">▼ −20\.0%/); assert.match(draw(80, 100, { down: { a: 1 } }, 'number'), /vz-good">▼ −20\.0%/); assert.match(draw(100, 100, {}, 'number'), /class="">= 0\.0%/);
  assert.match(draw(5, null, {}, 'number'), /No figure for the previous period/); assert.match(draw(5, 0, {}, 'number'), /Nothing in the previous period/); assert.match(draw(5, null, { why: 'Add a date filter to compare.' }, 'number'), /Add a date filter/); assert.match(draw(-50, -100, {}, 'number'), /▲ \+50\.0%/, 'a smaller loss is better');
  // drawn as before when nothing is asked for
  const S0 = W.norm(KPI(undefined)); assert.equal(W.vm(W.fields(pub, S0), S0, [{ v: {}, m: { a: 1, c: 2 } }], 600, 300, {}).kpi, null);
});

test('the timeline: one bar per task from its first start to its last end, what has no dates is said', () => {
  const pub = { id: 't', fields: [col('task', 'string', 'd'), col('team', 'string', 'd'), col('start', 'date', 'd'), col('end', 'date', 'd'), col('done', 'number', 'm', { agg: 'avg', format: 'pct' })], calcs: [] };
  const S = W.norm({ mark: 'gantt', sh: { rows: [{ id: 't', f: 'c:task' }], cols: [{ id: 's', f: 'c:start', level: 'day' }, { id: 'e', f: 'c:end', level: 'day' }], color: [{ id: 'g', f: 'c:team' }], label: [{ id: 'd', f: 'c:done', agg: 'avg' }] } }), F = W.fields(pub, S);
  const row = (t, g, s, e, d) => ({ v: { t, g, s, e }, m: { d } }), draw = (groups, w, h) => V.render(W.vm(F, S, groups, w || 800, h || 400, { today: TODAY }));
  const out = draw([row('Build', 'A', '2026-08-10', '2026-09-20', 0.4), row('Design', 'A', '2026-07-01', '2026-08-01', 1), row('Test', 'B', '2026-09-01', null, 0), row('Lost', 'B', null, '2026-09-01', 0), row('Wrong', 'B', '2026-09-01', '2026-08-01', 0), row('Roll out', 'B', '2026-10-01', '2026-10-05', 0.2), row('Roll out', 'B', '2026-10-08', '2026-10-20', 0.9)]);
  assert.equal(out.label, 'Timeline'); assert.equal(out.nMarks, 4); assert.deepEqual(out.marks.map((g) => g.v.t), ['Design', 'Build', 'Test', 'Roll out'], 'by the first day');
  assert.deepEqual(out.marks[3].tip.map((x) => x[1]), ['2026-10-01', '2026-10-20', '20 days']); assert.deepEqual(out.marks[2].tip[2], ['Length', '1 day']);
  assert.match(out.html, /Without usable dates, not drawn: 2\./); assert.match(out.html, /without a percentage: 1\./); assert.match(out.html, />Today</); assert.match(out.html, />40%</); assert.match(out.html, />100%</); assert.doesNotMatch(out.html, /NaN|undefined|Infinity/);
  assert.deepEqual(Object.keys(out.marks[0].v).sort(), ['g', 't'], 'a click filters by the task, not by its dates');
  for (const w of [300, 1200]) assert.doesNotMatch(draw([row('One', 'A', '2026-08-17', '2026-08-17', null)], w, 200).html, /NaN|undefined|Infinity/);
  assert.match(draw([]).html || '', /./); const few = W.norm({ mark: 'gantt', sh: { rows: [{ id: 't', f: 'c:task' }], cols: [] } }); assert.match(V.render(W.vm(F, few, [{ v: { t: 'x' }, m: {} }], 600, 300, {})).html, /requires a field on Rows/);
  assert.equal(V.bare(W.title(F, S)), 'Timeline of Task');
});

test('the control in words: what is chosen, what can be chosen, and values that are code are only text', () => {
  const def = FL.clean({ kind: 'period', on: [{ model: 'm1', col: 'day' }], back: 3 }), list = FL.clean({ kind: 'list', on: [{ model: 'm1', col: 'region' }] });
  assert.equal(FL.said(def, { rel: 'l12' }), 'Last 12 months'); assert.equal(FL.said(def, { year: 2024 }), '2024'); assert.equal(FL.said(list, { vals: [] }), 'All'); assert.equal(FL.said(list, { vals: ['a', 'b', 'c'] }), '3 selected');
  assert.deepEqual(FL.periods(def, TODAY).slice(-2).map((x) => x.c), [{ year: 2024 }, { year: 2023 }]); assert.match(FL.panel(def, { rel: 'ty' }, TODAY), /min="2023-01-01" max="2026-08-17"/);
  const evil = '<img src=x onerror=alert(1)>', html = FL.panel(list, { vals: [evil] }, TODAY, [evil, null, 'North']) + FL.button('b"1', list, { vals: [evil] }, evil); assert.doesNotMatch(html, /<img/); assert.match(html, /\(empty\)/);
  assert.match(FL.panel(list, { vals: ['Gone'] }, TODAY, ['North']), /Gone/, 'a chosen value that is not in the data can be taken out');
});
