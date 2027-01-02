// The Chart gallery: every entry is complete, its block is a block a report may declare, and it draws, small and large, with the code
// that draws reports. What an AI gets from search_charts comes from the same entries.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const L = require('../chart-library/library.js'), D = require('../page-kit/draw.js'), B = require('../builder/charts.js'), server = require('../chart-library/chartlibrary.js');
const RP = require('../reports/reportpage.js'), S = require('../page-kit/shapes.js');

function get(url, head = {}) {
  const r = { code: 0, head: {}, body: '' };
  const done = server.api({ method: 'GET', headers: head }, { writeHead(c, h) { r.code = c; r.head = h || {}; }, end(b) { r.body = b == null ? '' : b; } }, new URL(url, 'http://x'));
  return done ? r : null;
}

test('every chart of a report is in the library, and every entry says what somebody has to know', () => {
  assert.equal(new Set(L.ENTRIES.map((e) => e.id)).size, L.ENTRIES.length, 'an id twice');
  assert.deepEqual([...new Set(L.ENTRIES.map((e) => e.block.chart))].sort(), Object.keys(RP.CHARTS).filter((c) => c !== 'note').sort());
  assert.deepEqual(L.GROUPS.filter((g) => !L.ENTRIES.some((e) => e.group === g)), []);
  const page = get('/_charts.client.js').body;
  assert.deepEqual(L.GROUPS.filter((g) => !page.includes("'" + g + "': '<")), [], 'a group without an icon in the menu');
  for (const e of L.ENTRIES) {
    assert.ok(L.GROUPS.includes(e.group), e.id);
    for (const k of ['name', 'use', 'avoid', 'read', 'data', 'also']) assert.ok(e[k] && e[k].length > 3, `${e.id}: ${k}`);
    assert.ok(e.use.length < 130, `${e.id}: "use" stands on a card`);
    const c = RP.CHARTS[e.block.chart]; assert.deepEqual(L.SIZE[e.block.chart], [c.w, c.h], `${e.id}: size`);
    if (e.block.facet) assert.deepEqual(L.sizeOf(e), [RP.FACET_SIZE.w, RP.FACET_SIZE.h]);
  }
  assert.deepEqual(Object.keys(L.SIZE).sort(), Object.keys(RP.CHARTS).filter((c) => c !== 'note').sort());
});

test('the block of every entry is one a package may declare', () => {
  const blocks = L.ENTRIES.map((e) => Object.assign({ id: e.id }, e.block)), queries = {};
  for (const q of L.queries) queries[q] = Object.assign({ label: q, connection: 'dixi', file: `queries/${q}.sql` }, L.TIME[q] ? { time: L.TIME[q] } : {});
  for (let i = 0; i < blocks.length; i += 8) {
    const some = blocks.slice(i, i + 8), spec = { title: 'Sample', queries: L.queries.map((q) => queries[q]), model: { metrics: L.METRICS }, page: { blocks: some } };
    assert.equal(RP.check(spec), null);
  }
});

test('every entry draws in a narrow card and in a wide one: no number that is none, nothing without a place', () => {
  for (const e of L.ENTRIES) {
    const s = L.sample(e.id); assert.ok(s.v, e.id);
    const draw = D.DRAW[s.v.chart]; if (!draw) continue;                       // the others are drawn by charts.ts, into an element
    for (const [w, h] of [[280, 200], [420, 300], [1000, 400]]) {
      const o = draw(s.v, w, h);
      assert.doesNotMatch(o.html, /NaN|undefined|Infinity|\[object/, `${e.id} at ${w}`); assert.ok(o.html.length > 400, e.id);
      assert.doesNotMatch(o.html, /#[0-9a-f]{3,6}\b(?!;)/i, `${e.id}: a colour that is no variable of page.css`);
    }
    assert.equal(draw(L.sample(e.id).v, 500, 340).html, draw(L.sample(e.id).v, 500, 340).html, `${e.id}: the same every time`);
  }
});

test('the breakdown tree opens the part that is clicked, and only that one', () => {
  const s = L.sample('tree'), a = D.DRAW.tree(s.v, 900, 400), keys = [...a.html.matchAll(/data-open="0\|([^"]+)"/g)].map((m) => m[1]);
  assert.equal(keys.length, 5); assert.equal(a.open('0|' + keys[0]), false, 'the largest is open already');
  assert.equal(a.open('0|' + keys[2]), true); assert.notEqual(D.DRAW.tree(s.v, 900, 400).html, a.html);
});

/* ── one chart per item, layers, distributions, three axes ─────────────── */
const block = (id, b) => { L.byId[id] = Object.assign({ tips: [] }, { id, name: id, block: b }); try { return L.sample(id).v; } finally { delete L.byId[id]; } };
test('one chart per item: every panel holds its own rows, all on the same axis and in the same order', () => {
  const v = L.sample('hbar-facet').v, rows = L.rowsOf('sales').filter((r) => r.month === '2026-12-01');
  assert.deepEqual(v.facets.map((p) => p.k), ['North', 'East', 'South', 'West', 'Central'], 'the largest first');
  for (const p of v.facets) for (const x of p.v.items) assert.equal(x.v, rows.filter((r) => r.region === p.k && r.category === x.k).reduce((s, r) => s + r.revenue, 0));
  assert.equal(new Set(v.facets.map((p) => p.v.items.map((x) => x.k).join())).size, 1);
  const h = block('h', { chart: 'histogram', metric: 'order_value', query: 'orders', by: 'order_id', facet: 'region' });
  assert.equal(new Set(h.facets.map((p) => p.v.edges.join())).size, 1, 'the same ranges'); assert.equal(h.facets.reduce((s, p) => s + p.v.n, 0), 600);
  const many = block('m', { chart: 'line', metric: 'revenue', query: 'sales', by: 'month', facet: 'month' }); assert.equal(many.facets.length <= 12, true);
  assert.match(block('t', { chart: 'hbar', metric: 'revenue', query: 'stores', by: 'region', facet: 'store' }).notes.join(), /12/, 'says that some are left out');
});
test('layers: averages and trends are calculated, dates find their place, the last word is the numbers', () => {
  const v = block('l', { chart: 'line', metric: 'orders', query: 'sales', by: 'month', layers: ['average', 'median', 'trend', 'moving_average:3', { value: 5, label: 'x' }, { at: '2026-05-01', until: '2026-07-31', label: 'Works' }, { at: '2031-01-01', label: 'later' }] });
  const vals = v.series[0].values, of = (f) => v.layers.filter(f), near = (a, b) => assert.ok(Math.abs(a - b) < 1e-6 * Math.max(1, Math.abs(b)), a + ' = ' + b), skip = v.partial, done = vals.filter((x, i) => i !== skip), sum = (a) => a.reduce((s, x) => s + x, 0);
  near(of((l) => l.name === 'average')[0].v, sum(done) / done.length);
  const ma = of((l) => l.kind === 'moving')[0].values; assert.deepEqual(ma.slice(0, 2), [null, null]); near(ma[5], sum(vals.slice(3, 6)) / 3);
  const at = of((l) => l.t === 'at'); assert.equal(at.length, 1, 'a date after the data is not drawn'); assert.deepEqual([v.axis[at[0].i], v.axis[at[0].j]].map((a) => a.slice(0, 7)), ['2026-05', '2026-07']);
  const f = S.fit([[0, 1], [1, 3], [2, 5]]); near(f.a, 1); near(f.b, 2); near(f.r2, 1); assert.equal(S.fit([[1, 1], [1, 2], [1, 3]]), null);
});
test('density: the area is one, never beyond the values, and few items stay dots', () => {
  const vals = Array.from({ length: 200 }, (_, i) => 50 + 10 * Math.sin(i * 12.9) + i / 20).sort((a, b) => a - b), d = S.density(vals, 200);
  assert.equal(d[0][0], vals[0]); assert.equal(d[199][0], vals[199]); const area = d.reduce((s, p, i) => (i ? s + (p[0] - d[i - 1][0]) * (p[1] + d[i - 1][1]) / 2 : 0), 0); assert.ok(area > 0.85 && area <= 1.001, 'area ' + area);
  assert.deepEqual(S.density([4, 4, 4, 4], 10), []);
  const few = block('v', { chart: 'violin', metric: 'revenue', query: 'stores', by: 'region', split: 'store' }); assert.ok(few.items.every((x) => x.n < 8 && !x.curve.length)); assert.match(D.DRAW.violin(few, 400, 300).html, /<circle/);
});
test('three axes: turning changes the picture, the labels and the box stay inside it', () => {
  for (const id of ['scatter3d', 'surface']) {
    const s = L.sample(id), seen = new Set();
    for (const turn of [[-32, 24], [20, 40], [110, 10], [-150, 80], [179, 6]]) {
      s.v.X.view = { turn }; const o = D.DRAW[id](s.v, 520, 380); assert.deepEqual(o.turn, turn); seen.add(o.html); assert.doesNotMatch(o.html, /NaN/);
      for (const m of o.html.matchAll(/<circle cx="([-\d.]+)" cy="([-\d.]+)"/g)) assert.ok(+m[1] > 0 && +m[1] < 520 && +m[2] > 0 && +m[2] < 380, id + ' ' + turn);
    }
    assert.equal(seen.size, 5);
  }
});

test('the Dashboard Builder has a card for every chart, small and large, with the words of the library', () => {
  for (const t of B.catalog()) {
    for (const [w, h] of [[190, 80], [620, 300]]) { const s = B.renderBlock({ chart: t.id, title: 'Sales', meta: {} }, w, h); assert.ok(s.length > 60, t.id); assert.doesNotMatch(s, /NaN|undefined|Unknown chart/, `${t.id} at ${w}`); }
    if (t.group !== 'Layout') assert.equal(t.useWhen, L.ofChart(t.id).use, t.id);
  }
});

test('people find a chart under the name they know', () => {
  for (const [q, id] of [['pie', 'donut'], ['80/20', 'pareto'], ['spider', 'radar'], ['year over year', 'line-last-year'], ['target', 'gauge'], ['project plan', 'gantt'], ['decomposition', 'tree'], ['sparkline', 'multiples'], ['quartiles', 'box'], ['facet', 'hbar-facet'], ['joyplot', 'ridge'], ['regression', 'scatter-trend'], ['moving average', 'line-layers'], ['kde', 'violin'], ['3d', 'surface']])
    assert.ok(L.search(q).some((e) => e.id === id), `${q} → ${id}, got ${L.search(q).map((e) => e.id)}`);
  for (const [q, id] of [['Which reasons make most of the complaints?', 'pareto'], ['show me the share of sales by region', 'donut'], ['how did the ranking change over time', 'bump']])
    assert.ok(L.search(q).slice(0, 4).some((e) => e.id === id), `${q} → ${L.search(q).map((e) => e.id)}`);
  assert.deepEqual(L.search('candlestick'), []); assert.equal(L.search('').length, L.ENTRIES.length);
  assert.ok(L.search('', 'over time').every((e) => e.group === 'Over time'));
});

test('an AI gets the block, the metrics, the columns with example rows, and the size', () => {
  const c = L.card('gantt'); assert.deepEqual(Object.keys(c.example_rows[0]), ['task', 'start_date', 'end_date', 'steps_done', 'steps']);
  assert.equal(c.block.end, 'end_date'); assert.equal(c.query_time, 'start_date'); assert.equal(c.metrics[0].formula, 'SUM([steps_done]) / SUM([steps])'); assert.deepEqual(c.size, { w: 12, h: 400 });
  assert.equal(L.card('nothing'), null); assert.equal(L.card('constructor'), null);
  for (const e of L.ENTRIES) { const n = L.needs(e); assert.ok(n.columns.length && n.rows.length === 3, e.id); for (const r of n.rows) for (const k of n.columns) assert.notEqual(r[k], undefined, `${e.id}: ${k}`); }
});

test('the page gets its drawing code in one file and the look of a report for a shadow root', () => {
  const js = get('/_charts/kit.js'); assert.equal(js.code, 200);
  const page = vm.createContext({}); vm.runInContext('var self = this, window = this;', page); vm.runInContext(js.body, page);
  assert.equal(page.DixiLibrary.ENTRIES.length, L.ENTRIES.length); assert.equal(typeof page.DixiChart.draw, 'function');
  assert.equal(page.DixiDraw.DRAW.pareto(page.DixiLibrary.sample('pareto').v, 600, 340).html, D.DRAW.pareto(L.sample('pareto').v, 600, 340).html, 'the browser draws what the server draws');
  const css = get('/_charts/kit.css').body; assert.match(css, /^:host\{color-scheme:var\(--dx-scheme,light\)/); assert.match(css, /:host\(\[data-dark\]\)\{color-scheme:var\(--dx-scheme,dark\)[^{}]*--c5:var\(--dx-c5,#d0559f\)\}/);
  assert.doesNotMatch(css, /:root|^body|^html|prefers-color-scheme/m); assert.equal(css.split('{').length, css.split('}').length);
  assert.equal(get('/_charts/kit.js', { 'if-none-match': js.head.etag }).code, 304);
  assert.equal(get('/_charts/code?id=line'), null); assert.equal(get('/_charts/../server.js'), null);
});
