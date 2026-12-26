// The language layer (dixi-i18n.js): words are translated, names and values of the user's data are not. The browser script
// runs here in a bare context, without a page.
'use strict';
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs'), path = require('path'), vm = require('vm');

function load(lang) {
  let js = '';
  require('../system/dixi-i18n.js').handle({ method: 'GET', headers: {} }, { writeHead() {}, end(b) { js = String(b); } }, '/_i18n.js');
  const w = { addEventListener() {}, confirm: (m) => m };
  vm.runInNewContext(js, { window: w, document: { addEventListener() {} }, navigator: { language: lang }, localStorage: { getItem: () => lang, setItem() {} },
    MutationObserver: class { observe() {} takeRecords() {} } });
  // The dictionary is compiled when the page starts: set() does it here, and stops at the page that is not there.
  try { w.DIXI_I18N.set(lang); } catch (e) { /* no document */ }
  return Object.assign({}, w.DIXI_I18N, { confirm: w.confirm });
}
const vi = load('vi'), en = load('en');
const dict = (l) => JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'i18n', l + '.json'), 'utf8'));

test('a marked name or value stays as it is, also when it is a word Dixi translates', () => {
  assert.equal(vi.t('Rows'), 'Dòng'); assert.equal(vi.t(vi.own('Rows')), 'Rows');
  assert.equal(vi.t('Filter ' + vi.own('Status')), 'Lọc Status');
  assert.equal(vi.t(vi.part(vi.own('Net sales')) + ' by ' + vi.part('month')), 'Net sales theo tháng');
  assert.equal(vi.t(vi.part(vi.part('Dec') + ' ' + vi.own(2026)) + ' · ' + vi.part('% vs last year')), 'Thg 12 2026 · % so với năm trước');
  assert.equal(vi.t('Filter ' + vi.own('$& {1} [a|b]')), 'Lọc $& {1} [a|b]', 'signs in a name mean nothing');
  assert.equal(vi.confirm('Close ' + vi.own('"Save"') + '?'), 'Đóng "Save"?');
});
test('messages of the server keep the names they quote', () => {
  assert.equal(vi.t('No field "Size" in this model.'), 'Mô hình này không có trường "Size".');
  assert.equal(vi.t('"=" cannot compare text and a number.'), '"=" không so sánh được chữ với số.');
});
test('no mark is ever left: in English, or without an entry', () => {
  assert.equal(en.t('Filter ' + en.own('Status')), 'Filter Status');
  assert.equal(en.confirm('Close ' + en.own('"A"') + '?'), 'Close "A"?');
  assert.equal(vi.t('Zzz ' + vi.part('qqq ' + vi.own('Size'))), 'Zzz qqq Size');
});
test('every translation uses only parts its text has', () => {
  for (const l of ['vi', 'ja', 'ko', 'zh']) for (const [k, v] of Object.entries(dict(l))) {
    const n = (k.match(/\{\*?\}/g) || []).length; let i = 0;
    for (const m of v.matchAll(/\{(\d*)!?\}/g)) assert.ok((m[1] ? +m[1] : ++i) <= n, `${l}: ${k}`);
  }
});
test('the words of Explore are in the Vietnamese dictionary', () => {
  const d = dict('vi'), Q = require('../query/engine.js');
  for (const t of ['Columns', 'Rows', 'Filters', 'Marks', 'Color', 'Size', 'Label', 'Detail', 'Show Me', 'Dimensions', 'Measures', 'Text table', 'Worth a look', ...Object.values(Q.RELATIVE)]) assert.ok(d[t], t);
});
test('every kind of chart marks the names and values of the data, and still knows durations and the order of values', () => {
  const V = require('../viz/viz.js'), D = (id, o) => Object.assign({ id, f: id, kind: 'd', label: 'Status' }, o), M = (id, o) => Object.assign({ id, f: id, kind: 'm', label: 'Size', fmt: 'number', adds: true }, o);
  const box = (n, x) => ({ n, b: [x, 0, x + 1, 1], p: [[[x, 0, x + 1, 0, x + 1, 1, x, 1]]] });
  const gs = ['Rows', 'Total', 'Filters'].flatMap((a, i) => ['Label', 'Detail'].map((b, j) => ({ v: { a, b }, m: { v: 40 + 10 * i + j, w: 100 + 10 * i }, c: {} })));
  const sh = (o) => Object.assign({ cols: [], rows: [], color: [], size: [], label: [], detail: [], tooltip: [] }, o), a = D('a', { order: ['Total', 'Rows', 'Filters'] }), b = D('b'), v = M('v'), w = M('w');
  const kinds = [['bar', { cols: [a], rows: [M('v', { fmt: 's' })], color: [b] }], ['line', { cols: [a], rows: [v], color: [b] }], ['pie', { color: [a], size: [v] }], ['treemap', { color: [a], detail: [b], size: [v] }], ['box', { cols: [a], rows: [v], detail: [b] }],
    ['text', { rows: [a, b], label: [v] }], ['kpi', { label: [v] }], ['circle', { cols: [w], rows: [v], detail: [a, b] }], ['funnel', { cols: [w], rows: [v], detail: [a, b] }], ['sunburst', { color: [a], detail: [b], size: [v] }], ['areas', { detail: [a], color: [v] }],
    ['waterfall', { cols: [a, b], rows: [v, w] }], ['steps', { rows: [a], cols: [v] }], ['bullet', { rows: [a, b], cols: [v, w] }], ['gauge', { rows: [a, b], cols: [v, w] }]];
  global.window = { DIXI_I18N: vi };
  try {
    for (const [mark, s] of kinds) {
      const only = mark === 'kpi' ? gs.slice(0, 1) : ['areas', 'pie', 'steps'].includes(mark) ? gs.filter((g) => g.v.b === 'Label') : gs;
      const vm = { mark, shelves: sh(s), groups: JSON.parse(JSON.stringify(only)), labels: true, fit: 'width', analytics: [{ t: 'trend' }, { t: 'avg' }], width: 800, height: 400, shapes: { name: 'Color', areas: [box('Rows', 0), box('Filters', 2)] } };
      const r = V.render(vm), page = r.html + (mark === 'waterfall' ? '' : r.legend) /* «Total» there is a word of Dixi */ + r.marks.map((g) => V.tooltip(vm, g)).join('');
      assert.doesNotMatch(page, /NaN|undefined/, mark); assert.ok(r.marks.length, mark);
      for (const [, attr, text] of page.matchAll(/(?:title|aria-label)="([^"]*)"|>([^<]+)</g)) {
        const t = attr || text, out = vi.t(t); if (!/Rows|Total|Label|Detail|Status|Size|Color|Filters/.test(vi.bare(t))) continue;
        if (t === 'Total after this step') continue;                       // words of Dixi too; a value named «Total» carries a mark
        for (const name of vi.bare(t).match(/Rows|Total|Label|Detail|Status|Size|Color|Filters/g)) assert.ok(out.includes(name), `${mark}: «${vi.bare(t)}» became «${out}»`);
      }
    }
  } finally { delete global.window; }
});
