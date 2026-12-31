// The format of one chart (block.style) in the sample charts of the Dashboard Builder (builder/charts.ts): every option a type offers changes its
// picture, no other does, and a chart nobody formatted looks as it always did.
//
//   cd build && node --test test/format-samples.test.js
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../builder/charts.js');
const Y = require('../viz/style.js');

const IDS = C.TYPES.map((t) => t.id), W = 620, H = 320;
const draw = (chart, style, w = W, h = H) => C.renderBlock({ chart, title: 'Net sales', meta: {}, style }, w, h);
/** A value of one's own for the options that are not a list. */
const OWN = (id) => ({ highlight: C.values(id)[1] || 'North', line: { value: id === 'share' ? 0.4 : 330e3, label: 'Goal' }, prefix: '€', unit: 'pcs',
  axis: 'Sales per week', color: '#1f9d63' });
const choices = (id, k, list) => (list === true ? [OWN(id)[k]] : list.slice(1));
const rects = (svg) => [...svg.matchAll(/<rect x="([-\d.]+)" y="([-\d.]+)" width="([-\d.]+)" height="([-\d.]+)"[^>]*? fill="([^"]+)"/g)]
  .map((m) => ({ x: +m[1], y: +m[2], w: +m[3], h: +m[4], fill: m[5] }));
const fills = (html) => new Set([...html.matchAll(/(?:fill|stroke)="(#[0-9a-f]{6}|var\(--c\d\))"|background:(#[0-9a-f]{6}|var\(--c\d\))/gi)]
  .map((m) => m[1] || m[2]));
/** The mark of the reference line: its two points. */
const ref = (svg) => {
  const m = /<line class="dx-ref" x1="([-\d.]+)" y1="([-\d.]+)" x2="([-\d.]+)" y2="([-\d.]+)"/.exec(svg);
  return m && { x1: +m[1], y1: +m[2], x2: +m[3], y2: +m[4] };
};

/** Choices that say what the sample does by itself, so its picture stays. Everything else has to change it. */
const SAME = {
  'labels off': ['bar', 'line', 'area', 'cumulative', 'stacked', 'share', 'combo', 'waterfall', 'heatmap'],           // no values stand in them until somebody asks
  'legend top': ['line', 'area', 'cumulative', 'stacked', 'share', 'combo'],                                         // the legend stands there
  'numbers compact': ['kpi', 'funnel', 'rank'],                                                                       // 1.28M is what they write
  'decimals 0': ['gauge', 'bullet', 'donut', 'multiples', 'slope', 'pareto'],                                         // whole percents, $759K, 412
  'decimals 1': ['hbar', 'variance', 'dumbbell', 'table', 'rank'],                                                    // $412.0K, 24.1%
  'decimals 2': ['butterfly', 'sankey', 'histogram'],                                                                 // 4.10K, $9.29M, $31.73
};

test('a chart without a format, or with one it cannot use, looks as it always did', () => {
  const useless = { css: 'x', from: 'sideways', legend: 'left', numbers: 7, highlight: undefined };
  for (const id of IDS) for (const [w, h] of [[W, H], [300, 180], [190, 80]]) {
    const plain = draw(id, undefined, w, h); assert.equal(draw(id, {}, w, h), plain, id); assert.equal(draw(id, useless, w, h), plain, id);
    assert.equal(draw(id, { highlight: 'Nobody <b>' }, w, h), plain, id + ': a value the chart does not have turns nothing grey');
  }
});

test('every option a type offers changes its picture, whatever is chosen, and no other option does', () => {
  const met = new Set();
  for (const id of IDS) {
    const can = Y.can(id), plain = draw(id);
    for (const [k, list] of Object.entries({ ...Y.STYLE, highlight: true, line: true, prefix: true, unit: true, axis: true, color: true })) {
      for (const v of choices(id, k, k in can ? can[k] : list)) {
        const name = `${k} ${v}`, still = !(k in can) || (SAME[name] || []).includes(id); if (k in can && still) met.add(name + id);
        const got = draw(id, { [k]: v }); assert.doesNotMatch(got, /NaN|undefined|Infinity/, `${id}: ${name}`);
        assert.equal(got === plain, still, `${id}: ${k} ${JSON.stringify(v)}`);
      }
    }
  }
  assert.equal(met.size, Object.values(SAME).flat().length, 'every exception is still one');
});

test('highlight: the named value keeps its color, the others turn grey', () => {
  const some = IDS.filter((id) => Y.can(id).highlight); assert.deepEqual(IDS.filter((id) => C.values(id).length), some);
  const colors = /^(#4C3FE0|#f0612e|#1a9ab8|#c98a00|#c2418f|#98a0b3|var\(--c\d\))$/;                // those of the marks, not of the texts
  for (const id of some.filter((x) => x !== 'rank')) for (const v of C.values(id)) {
    const f = [...fills(draw(id, { highlight: v }))]; assert.ok(f.includes(Y.GREY), `${id}: ${v}`);
    assert.equal(f.filter((c) => colors.test(c)).length, 1, `${id}: ${v} in ${f}`);
  }
  const ranks = draw('rank', { highlight: 'Granola' }); assert.equal(ranks.split(`background:${Y.GREY}`).length - 1, C.values('rank').length - 1);
  assert.match(ranks, /Granola<\/span><span class="br"><i style="width:\d+%"/);
  const by = (v) => rects(draw('bar', { highlight: v, color: '#1f9d63' })).map((r) => r.fill);
  assert.deepEqual(by('South'), [Y.GREY, '#1f9d63', Y.GREY, Y.GREY, Y.GREY]);
  assert.deepEqual(rects(draw('stacked', { highlight: 'Online' })).slice(0, 2).map((r) => r.fill), [Y.GREY, '#f0612e']);
  const parts = [...draw('donut', { highlight: 'Household' }).matchAll(/<path[^>]* fill="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(parts, [Y.GREY, Y.GREY, '#1a9ab8', Y.GREY, Y.GREY]);
  for (const id of ['treemap', 'sunburst']) assert.ok(fills(draw(id, { highlight: C.values(id)[1] })).has('var(--c2)'), id);
  assert.equal(draw('treemap'), draw('treemap', {}), 'the shared sample is as before');
});

test('green and red keep their meaning whatever the main color is', () => {
  const s = draw('bullet', { color: '#c2418f' }); assert.ok(s.includes('#12805c') && s.includes('#c2418f'));
  for (const id of ['variance', 'waterfall', 'table']) {
    const f = draw(id, { numbers: 'full', color: '#c2418f' }); assert.ok(f.includes('#12805c') && f.includes('#c2372f') && !f.includes('#c2418f'), id);
  }
});

test('words a person writes are text, never HTML', () => {
  const bad = '<b>"x"\'</b>', style = { line: { value: 3e5, label: bad }, axis: bad, unit: bad, prefix: bad, labels: 'on' };
  for (const id of IDS) for (const w of [W, 300]) {
    const s = draw(id, style, w); assert.doesNotMatch(s, /<b>"|"x"/, id); assert.equal(s.split('<b>').length, draw(id, undefined, w).split('<b>').length, id);
  }
  assert.match(draw('bar', { axis: bad }), /&lt;b&gt;&quot;x&quot;&#39;&lt;\/b&gt;/);
  assert.match(draw('bar', { line: { value: 1, label: bad } }), /&lt;b&gt;/);
});

test('a reference line beyond the bars is on the picture: the axis grows, below zero too, and a line far away breaks nothing', () => {
  const tall = (style) => Math.max(...rects(draw('bar', style)).filter((r) => r.fill === '#4C3FE0').map((r) => r.h)), plain = tall();
  assert.ok(tall({ line: { value: 9e5 } }) < plain * 0.6); assert.equal(tall({ line: { value: 3e5 } }), plain, 'one among the bars changes no scale');
  for (const id of IDS.filter((x) => Y.can(x).line)) for (const value of [9e5, -3e5, 1e15, -1e15, 0]) for (const [w, h] of [[W, H], [300, 180], [190, 80]]) {
    const s = draw(id, { line: { value, label: 'Goal' } }, w, h), l = ref(s); assert.doesNotMatch(s, /NaN|Infinity|(?:width|height)="-/, `${id} ${value}`);
    assert.ok(l && l.x1 >= 0 && l.x2 <= w && l.y1 >= 0 && l.y2 <= h, `${id} ${value} at ${w}: ${JSON.stringify(l)}`);
    if (w > 200) assert.match(s, />Goal/, `${id} ${value}`);
    assert.equal(l.x1 === l.x2, id === 'hbar', 'it stands upright among bars that lie');
  }
});

test('bars, columns and areas start at zero, whatever is asked', () => {
  for (const id of IDS) assert.equal('from' in Y.can(id), id === 'line' || id === 'scatter', id);
  for (const id of ['bar', 'stacked', 'combo', 'area']) assert.match(draw(id, { from: 'fit', numbers: 'full' }), />\$0</, id);
  assert.match(draw('line', { numbers: 'full' }), />\$0</); assert.doesNotMatch(draw('line', { numbers: 'full', from: 'fit' }), />\$0</);
});

test('numbers: long ones have room, percents only follow the decimals, and labels never lie on each other', () => {
  const s = draw('bar', { numbers: 'full', labels: 'on', unit: 'pcs' }); assert.match(s, />412,000 pcs</);
  assert.match(s, />500,000</, 'the axis leaves the unit to the values');
  assert.match(draw('table', { prefix: '€', decimals: 0 }), />€412K<.*>24%</);
  assert.match(draw('sparktable', { unit: 'pcs', decimals: 2 }), /\dK pcs<.*\d\.\d\d%</);
  for (const id of ['bar', 'line', 'area', 'cumulative', 'waterfall']) for (const w of [W, 300]) {
    const s2 = draw(id, { labels: 'on', numbers: 'full' }, w, 200), found = s2.matchAll(/<text x="([-\d.]+)" y="([-\d.]+)" font-size="10"[^>]*paint-order[^>]*>([^<]+)</g);
    const ts = [...found].map((m) => ({ x: +m[1], y: +m[2], w: m[3].length * 5 })); assert.ok(ts.length > 2, `${id} at ${w}`);
    const apart = (a, b) => Math.abs(a.x - b.x) >= (a.w + b.w) / 2 || Math.abs(a.y - b.y) >= 10;
    ts.forEach((a, i) => ts.slice(i + 1).forEach((b) => assert.ok(apart(a, b), `${id} at ${w}`)));
    for (const t of ts) assert.ok(t.x - t.w / 2 >= 0 && t.x + t.w / 2 <= w, id);
  }
});
