// The Chart library: every chart has its code, its picture and a group; a chart page needs nothing from outside and stays in its
// sandbox; and a report that asks for ECharts gets it when it is built.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), vm = require('node:vm');
const { spawnSync } = require('node:child_process');
const APP = path.join(__dirname, '..'), DIR = path.join(APP, 'chart-library');
const library = require('../chart-library/chartlibrary.js');
const L = library.lib();

function get(url) {
  const r = { code: 0, head: {}, body: '' };
  return new Promise((ok) => {
    const res = { writeHead(c, h) { r.code = c; r.head = h || {}; }, end(b) { r.body = b == null ? '' : b; ok(r); } };
    if (!library.api({ method: 'GET' }, res, new URL(url, 'http://x'))) ok(null);
  });
}

test('every chart has code that is JavaScript, a picture, its sample files and a known group; nothing is left over', () => {
  assert.ok(L.charts.length > 250, `only ${L.charts.length} charts`);
  assert.equal(new Set(L.charts.map((c) => c.id)).size, L.charts.length, 'an id twice');
  const groups = new Set(L.groups.map((g) => g.id)), names = (d, x) => fs.readdirSync(path.join(DIR, d)).map((f) => f.replace(x, '')).sort(), ids = L.charts.map((c) => c.id).sort();
  for (const c of L.charts) {
    assert.ok(c.groups.length && c.groups.every((g) => groups.has(g)), `${c.id}: group`);
    const code = fs.readFileSync(path.join(DIR, 'code', c.id + '.js'), 'utf8');
    assert.doesNotThrow(() => new vm.Script(code), `${c.id}: code`);
    assert.doesNotMatch(code, /ROOT_PATH|CDN_PATH|[一-鿿]/, `${c.id}: something of the original is left`);
    for (const m of code.matchAll(/\$\.get(?:JSON)?\(\s*'([^']+)'/g)) assert.ok((c.files || []).includes(m[1]), `${c.id} reads ${m[1]}`);
  }
  for (const g of L.groups) assert.ok(L.charts.some((c) => c.groups.includes(g.id)), `${g.label} is empty`);
  assert.deepEqual(names('code', /\.js$/), ids); assert.deepEqual(names('thumbs', /\.webp$/), ids);
  assert.deepEqual(names('data', /$^/), [...new Set(L.charts.flatMap((c) => c.files || []))].sort());
});

test('a chart page is complete, asks for nothing from outside and runs in a sandbox', async () => {
  const r = await get('/_charts/page?id=sankey-energy');
  assert.equal(r.code, 200);
  assert.match(r.head['content-security-policy'], /^sandbox allow-scripts; default-src 'none'/); assert.doesNotMatch(r.head['content-security-policy'], /allow-same-origin/);
  assert.match(r.body, /"energy\.json": ?\{/); assert.match(r.body, /<title>[^<]+<\/title>/);
  assert.doesNotMatch(r.body.replace(/<script>[\s\S]*?<\/script>/g, ''), /<(?:script|link|img)[^>]+(?:src|href)=/);
  assert.equal((r.body.match(/<script>/g) || []).length, (r.body.match(/<\/script>/g) || []).length, 'no script ends early');
  assert.match((await get('/_charts/page?id=pie-simple&download=1')).head['content-disposition'], /^attachment; filename="chart-pie-simple\.html"$/);
  assert.match((await get('/_charts/page?id=pie-simple&dark=1')).body, /, 'dark'\)/);
});

test('an id is only looked up in the list, never used as a path', async () => {
  for (const id of ['../index', '..%2F..%2Fserver', 'nope', '', '__proto__']) assert.equal((await get('/_charts/code?id=' + id)).code, 404, id);
  assert.equal(await get('/_maps/list'), null, 'other addresses are not its business');
  const v = await get(`/_charts/thumb?id=bar-simple&v=${L.v}`); assert.equal(v.code, 200); assert.match(v.head['cache-control'], /immutable/);
  assert.equal((await get('/_charts/thumb?id=bar-simple&v=old')).head['cache-control'], 'no-cache');
});

test('an AI finds a chart by group or word, and gets the code with the way to use it', () => {
  const all = library.forAi({}); assert.equal(all.charts.length, 0); assert.ok(all.groups.find((g) => g.group === 'Treemap').charts >= 5);
  const t = library.forAi({ group: 'treemap' }); assert.ok(t.charts.length >= 5 && t.charts.every((c) => c.groups.includes('Treemap')));
  assert.ok(library.forAi({ search: 'waterfall' }).charts.length >= 1);
  assert.match(library.forAi({ group: 'nope' }).error, /Groups: Line, Bar/);
  const c = library.forAi({ id: 'sankey-energy' }); assert.match(c.code, /type: 'sankey'/); assert.match(c.how, /<script data-dixi="echarts"><\/script>/); assert.deepEqual(c.sample_files, ['energy.json']);
});

test('a report page that asks for ECharts carries it after the build; another page does not grow', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dixi-ec-'));
  try {
    const json = path.join(dir, 'json'); fs.mkdirSync(json); fs.writeFileSync(path.join(json, 'a.json'), '{"rows":[]}');
    const build = (extra) => {
      const tpl = path.join(dir, 'page.html'); fs.writeFileSync(tpl, `<!doctype html><html><head><title>t</title>${extra}</head><body><script>async function ingestInlineGz(l){}</script></body></html>`);
      const r = spawnSync(process.execPath, ['reports/inject-lean.mjs', json, '--output', dir], { cwd: APP, encoding: 'utf8', env: Object.assign({}, process.env, { BUILDER_TEMPLATE: tpl }) });
      assert.equal(r.status, 0, r.stdout + r.stderr); return fs.readFileSync(path.join(dir, 'report.html'), 'utf8');
    };
    const w = build('<script data-dixi="echarts"></script>'), code = /<script>([\s\S]*?)<\/script>/.exec(w.slice(w.indexOf('<title>')))[1];
    const page = { navigator: { userAgent: '' } }; page.window = page.self = page; vm.runInNewContext(code, page);
    assert.equal(page.echarts.version, L.version);
    assert.ok(build('').length < 50000);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
