'use strict';
// What a draft changes (changereview.js): every difference has a name and a level, and the figures of two versions side by side.
const test = require('node:test');
const assert = require('node:assert/strict');
const CR = require('../reports/changereview.js');
const L = require('../query/lineage.js');

const SQL = "SELECT day, region, SUM(net) AS net, SUM(cost) AS cost, COUNT(DISTINCT customer_id) AS buyers FROM shop.sales WHERE status = 'done' GROUP BY day, region";
const spec = () => ({ title: 'Sales', queries: [{ label: 'main', connection: 'c1', file: 'queries/main.sql', time: 'day' }], period: { window: 'month' },
  rls: { dimension: 'region', datasets: { main: 'region' } },
  model: { scope: ['Completed orders'], columns: { net: { label: 'Net', use: 'measure' }, region: { label: 'Region', use: 'filter' }, buyers: { notAcross: ['region'] } },
    metrics: [{ id: 'revenue', name: 'Revenue', formula: 'SUM([net])', format: 'number', good: 'up', desc: 'Net sales' }, { id: 'margin', name: 'Margin', formula: '(SUM([net]) - SUM([cost])) / SUM([net])', format: 'pct' }, { id: 'buyers', name: 'Buyers', formula: 'SUM([buyers])' }] },
  page: { filters: ['region'], currency: 'USD', blocks: [{ chart: 'kpi', metric: 'revenue', query: 'main', title: 'Revenue card' }, { chart: 'line', metric: 'margin', query: 'main', by: 'day', title: 'Margin line' }] } });
/** One side: a change to spec.json, the SQL, the page and the other files. */
function side(change, o) {
  o = o || {}; const s = spec(); if (change) change(s); const sql = o.sql || SQL;
  return { spec: s, html: o.html || '', files: Object.assign({ 'spec.json': String(Math.random()), 'queries/main.sql': sql }, o.files), queries: (s.queries || []).map((q) => ({ label: q.label, kind: 'sql', connection: q.connection, mode: q.mode, text: sql, read: L.read(sql, 'bigquery') })) };
}
const diff = (change, b, a) => CR.diff(a || side(), side(change, b)).map((d) => `${d.kind}${d.field ? `:${d.field}` : ''}/${d.level}`);
const own = (s) => { delete s.page; s.builder = 'builder/report.html'; };

test('every kind of change has a name and a level; what one person may publish is a short list', () => {
  assert.deepEqual(diff(), []);
  const cases = [
    [(s) => { s.model.metrics[0].formula = 'SUM([net]) * 2'; }, ['formula/second']],
    [(s) => { s.model.metrics[0].format = 'pct'; }, ['metric-setting:format/second']],
    [(s) => { s.model.metrics[0].good = 'down'; }, ['metric-setting:good/second']],
    [(s) => { s.model.metrics.pop(); }, ['metric-removed/second']],
    [(s) => { s.model.metrics.push({ id: 'cost', name: 'Cost', formula: 'SUM([cost])' }); }, ['metric-added/second']],
    [(s) => { delete s.rls; }, ['rls/second']],
    [(s) => { s.rls.public = ['main']; }, ['rls/second']],
    [(s) => { s.queries[0].connection = 'c2'; }, ['connection/second']],
    [(s) => { s.queries[0].mode = 'direct'; }, ['mode/second']],
    [(s) => { s.queries[0].time = 'region'; }, ['time-column/second']],
    [(s) => { s.queries[0].window = 'year'; }, ['window/second']],
    [(s) => { s.period.window = 'year'; }, ['period/second']],
    [(s) => { s.model.scope = ['All orders']; }, ['scope/second']],
    [(s) => { delete s.model.columns.buyers.notAcross; }, ['column-setting:notAcross/second']],
    [(s) => { s.page.blocks[0].metric = 'buyers'; }, ['chart-numbers:metrics/second']],
    [(s) => { s.page.blocks[1].compare = 'previous_year'; }, ['chart-numbers:compare/second']],
    [(s) => { s.page.currency = 'EUR'; }, ['page-setting:currency/second']],
    [(s) => { s.page.words = { M: 'K' }; }, ['page-setting:units/second']],
    [(s) => { s.surprise = 1; }, ['other:spec.json/second']],
    [(s) => { s.model.metrics[0].surprise = 1; }, ['other:spec.json/second']],
    [(s) => { s.page.blocks[0].surprise = 1; }, ['other:spec.json/second']],
    [(s) => { s.model.metrics[0].name = 'Sales'; }, ['renamed/one']],
    [(s) => { s.model.metrics[0].desc = 'Other words'; }, ['meaning/one']],
    [(s) => { s.model.columns.net.label = 'Net sales'; }, ['label/one']],
    [(s) => { s.title = 'Shop'; }, ['title/one']],
    [(s) => { s.page.subtitle = 'Shop'; }, ['page-text/one']],
    [(s) => { s.page.theme = { look: 'paper', mode: 'dark' }; }, ['page-look/one']],
    [(s) => { s.page.blocks[0].title = 'Card'; }, ['chart-look:title/one']],
    [(s) => { s.page.blocks[1].chart = 'area'; }, ['chart-look:chart/one']],
    [(s) => { s.page.blocks[1].by = 'region'; }, ['chart-look:by/one']],
    [(s) => { s.page.blocks.reverse(); }, ['order:charts/one']],
    [(s) => { s.page.blocks.pop(); }, ['chart-removed/one']],
    [(s) => { s.page.blocks.push({ chart: 'hbar', metric: 'revenue', query: 'main', by: 'region' }); }, ['chart-added/one']],
    [(s) => { s.heapMb = 900; }, ['memory/one']],
  ];
  cases.forEach(([f, want]) => assert.deepEqual(diff(f), want, f.toString()));
  const other = CR.diff(side(), side((s) => { s.surprise = 1; })); assert.equal(other[0].name, 'surprise');
  assert.equal(CR.levelOf({ kind: 'something new' }), 'second');
});

test('SQL: comments are appearance, everything else is not', () => {
  assert.deepEqual(diff(null, { sql: `-- why\n${SQL.replace('SELECT day', 'SELECT  /* x */ day')}` }), ['sql-comment/one']);
  assert.deepEqual(diff(null, { sql: SQL.replace("'done'", "'done  '") }), ['sql/second']);
  assert.deepEqual(diff(null, { sql: SQL.replace('shop.sales', 'shop.orders') }).includes('tables/second'), true);
  ["SELECT 1 --1\n+2", "SELECT 'a\\' -- b' ", 'SELECT $$ -- x $$', 'SELECT /* a /* b */ 1'].forEach((x) => assert.equal(CR.canonSql(x), x, 'when in doubt the text counts as it is'));
  const long = side(); long.files['queries/main.sql'] = 'the end of a very long file differs';
  assert.deepEqual(CR.diff(side(), long).map((d) => d.kind), ['sql']);
});

test('a page of its own: text and styles are appearance, code is not, also next to another change', () => {
  const page = (css, words, code) => `<html><style>${css}</style><body class="a"><h1>${words}</h1><script>${code}</script></body></html>`, a = side(own, { html: page('h1{}', 'Hello', 'draw(1)') });
  const d = (html, f, files) => diff((s) => { own(s); if (f) f(s); }, { html, files }, a);
  assert.deepEqual(d(page('h1{color:red}', 'Hello', 'draw(1)')), ['page-look/one']); assert.deepEqual(d(page('h1{}', 'Goodbye', 'draw(1)')), ['page-look/one']);
  assert.deepEqual(d(page('h1{}', 'Hello', 'draw(2)')), ['page-code/second']); assert.deepEqual(d(page('h1{}', 'Hello', 'draw(1)').replace('class="a"', 'class="a" onload="x()"')), ['page-code/second']);
  assert.deepEqual(d(page('h1{}', 'Hello', 'draw(2)'), (s) => { s.model.metrics[0].name = 'Sales'; }), ['renamed/one', 'page-code/second'], 'both are listed');
  assert.deepEqual(d(page('</style x><script>evil()</script>', 'Hello', 'draw(1)')), ['page-code/second']);
  assert.deepEqual(d(page('h1{}', 'Hello', 'draw(1)').replace('</script>', '') + ' more'), ['page-code/second'], 'a script that is not closed');
  assert.deepEqual(d(page('h1{}', 'Hello', 'draw(1)'), null, { 'vendor/lib.js': 'x' }), ['file/second']);
  assert.deepEqual(diff((s) => { delete s.page; }, {}), ['page-kind/second']);
  const script = (t) => side((s) => { own(s); s.builder = 'builder/build.mjs'; }, { html: t, files: { 'builder/build.mjs': t } });
  assert.deepEqual(CR.diff(script('let k = 1'), script('let k = 2')).map((x) => `${x.kind}/${x.level}`), ['file/second'], 'code is never read as the text of a page');
});

test('a renamed column that changes what a formula means is a change of the formula', () => {
  const named = (s) => { s.model.metrics[0].formula = 'SUM([Net sales])'; s.model.columns.net.label = 'Net sales'; s.model.columns.cost = { label: 'Total cost' }; };
  const kinds = CR.diff(side(named), side((s) => { named(s); s.model.columns.net.label = 'Total cost'; s.model.columns.cost.label = 'Net sales'; }));
  assert.ok(kinds.some((d) => d.kind === 'formula' && d.metric === 'revenue'), JSON.stringify(kinds));
});

// ── the figures ──
const AT = Date.UTC(2026, 11, 22, 6);
const COLS = ['day', 'region', 'net', 'cost', 'buyers'];
/** 1 Oct – 21 Dec, two regions; `f` may change or drop a row. */
function rows(f) {
  const out = [];
  for (let t = Date.UTC(2026, 9, 1); t < AT - 86400000; t += 86400000) for (const region of ['North', 'South']) {
    const r = { day: new Date(t).toISOString().slice(0, 10), region, net: region === 'North' ? 200 : 100, cost: region === 'North' ? 120 : 50, buyers: 10 };
    if (!f || f(r) !== false) out.push(COLS.map((c) => r[c]));
  }
  return out;
}
const S = (change, f, at) => ({ spec: side(change).spec, readAt: at || AT, sets: [{ name: 'main', columns: COLS, rows: rows(f) }] });
const numbers = (a, b) => CR.numbers(a, b, CR.diff(Object.assign(side(), { spec: a.spec }), Object.assign(side(), { spec: b.spec })));

test('the figures: a sum, a ratio and a number that does not add up, against a calculation by hand', () => {
  assert.deepEqual((({ rows: r, other, same }) => [r, other, same])(numbers(S(), S())), [[], [], 3]);
  const b = S(null, (r) => { if (r.region === 'North') r.net = 180; });
  const n = CR.numbers(S(), b, [{ kind: 'rows', name: 'main', query: 'main', level: 'second' }]);
  // November: 30 × (200 + 100) = 9,000 against 30 × (180 + 100) = 8,400 · margin (9,000 − 5,100) / 9,000 = 43.3% against (8,400 − 5,100) / 8,400 = 39.3%
  const [rev, mar] = n.rows;
  assert.deepEqual([rev.name, rev.period, rev.from, rev.to, rev.change], ['Revenue', 'Nov 2026', '9,000', '8,400', '−6.7%']);
  assert.deepEqual([rev.largest.name, rev.largest.from, rev.largest.to], ['North', '6,000', '5,400']);
  assert.deepEqual([mar.name, mar.from, mar.to, mar.change], ['Margin', '43.3%', '39.3%', '−4.0 pts']);
  assert.equal(n.same, 1, 'buyers are the same'); assert.deepEqual(n.other, []);
  const c = CR.numbers(S(), S(null, (r) => { if (r.region === 'South') r.buyers = 11; }), [{ kind: 'rows', query: 'main', level: 'second' }]).rows[0];
  assert.deepEqual([c.name, c.slice, c.from, c.to], ['Buyers', 'Region: South', '300', '330'], 'never added across regions');
});

test('only the days both have; a difference nobody asked for is kept apart', () => {
  const later = S(null, (r) => { if (r.day === '2026-12-03' && r.region === 'South') r.net = 130; }, AT + 8 * 3600000), a = S(null, (r) => r.day < '2026-12-20');
  const n = numbers(a, later);
  assert.deepEqual(n.rows, []); assert.deepEqual([...new Set(n.other.map((x) => x.name))], ['Revenue', 'Margin']);
  const dec = n.other.find((x) => x.name === 'Revenue' && x.change !== 'same');
  assert.deepEqual([dec.period, dec.from, dec.to], ['Dec 2026 (the days both have)', '5,700', '5,730']); assert.deepEqual(n.readAt, [AT, AT + 8 * 3600000]);
  const only = numbers(a, S((s) => { s.model.metrics[1].formula = 'SUM([cost]) / SUM([net])'; }, (r) => { if (r.day === '2026-11-03') r.net += 1; }));
  assert.deepEqual([[...new Set(only.rows.map((x) => x.name))], [...new Set(only.other.map((x) => x.name))]], [['Margin'], ['Revenue']]);
});

test('months against days, no dates in common, no metrics, metrics that come and go', () => {
  const month = { spec: spec(), readAt: AT, sets: [{ name: 'main', columns: COLS, rows: ['2026-10-01', '2026-11-01'].flatMap((d) => [[d, 'North', 200 * (d < '2026-11' ? 31 : 30), 1, 1], [d, 'South', 100 * (d < '2026-11' ? 31 : 30), 1, 1]]) }] };
  const rev = numbers(month, S()); assert.ok(!rev.rows.concat(rev.other).some((x) => x.name === 'Revenue'), JSON.stringify(rev.other));
  const old = S(null, (r) => r.day < '2026-10-05'), recent = S(null, (r) => r.day > '2026-12-05');
  assert.match(numbers(old, recent).notes.join(), /no dates in common/);
  const bare = (s) => { delete s.model; delete s.page; };
  const sums = CR.numbers(S(bare), S(bare, (r) => { r.net += 1; }), [{ kind: 'sql', query: 'main', level: 'second' }]);
  assert.equal(sums.basis, 'columns'); assert.equal(sums.rows[0].name, 'net'); assert.equal(sums.same, 2);
  const n = numbers(S(), S((s) => { s.model.metrics.shift(); s.model.metrics.push({ id: 'cost', name: 'Cost', formula: 'SUM([cost])' }); }));
  assert.deepEqual(n.removed.map((x) => x.name), ['Revenue']); assert.equal(n.added[0].name, 'Cost'); assert.ok(n.added[0].value);
  assert.match(CR.numbers({ spec: spec(), sets: [] }, S(), []).none, /published report has no data inside/);
});

test('numbers that differ are never printed the same', () => {
  assert.deepEqual(CR.pairText(1234567.1, 1234567.4), ['1,234,567.1', '1,234,567.4']);
  assert.deepEqual(CR.pairText(0.43331, 0.43332, 'pct'), ['43.331%', '43.332%']);
  assert.deepEqual(CR.pairText(null, 5), ['–', '5']);
  const n = CR.numbers(S(), S(null, (r) => { if (r.day === '2026-11-03' && r.region === 'North') r.net = 200.0000000001; }), []); assert.equal(n.other.length, 0, 'under one in a billion is equal');
});
