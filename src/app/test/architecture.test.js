// The shape of the code, checked like any other promise: who may depend on whom, no copied helpers, no file that only grows.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// The TypeScript in app/ is what is checked, not the JavaScript made from it. The Docker image holds no source: nothing to check there.
const APP = path.join(__dirname, '..', '..', 'app');
const SOURCE = fs.existsSync(path.join(APP, 'server.ts')) ? {} : { skip: 'the source is not here' };
// brand/, i18n/ and dixi-builder/ hold no code of the server; cockpit-ui/, builder/ and page-kit/ are read for what they require.
const FOLDERS = ['', ...(SOURCE.skip ? [] : fs.readdirSync(APP, { withFileTypes: true }).filter((d) => d.isDirectory() && !['node_modules', 'test', 'types'].includes(d.name)).map((d) => d.name))];
const files = FOLDERS.flatMap((d) => (fs.existsSync(path.join(APP, d)) ? fs.readdirSync(path.join(APP, d)) : [])
  .filter((f) => /\.(ts|js)$/.test(f) && !f.endsWith('.client.ts')).map((f) => path.posix.join(d, f)));
const text = (f) => fs.readFileSync(path.join(APP, f), 'utf8');
const uses = (f) => [...text(f).matchAll(/(?<!typeof )(?:require|import)\(['"](\.{1,2}\/[^'"]+)['"]\)|^(?:import|export) (?!type\b)[^;]*? from ['"](\.{1,2}\/[^'"]+)['"]/gm)]
  .map((m) => path.posix.normalize(path.posix.join(path.posix.dirname(f), m[1] || m[2])).replace(/\.js$/, '')).map((x) => [x + '.ts', x + '.js'].find((y) => files.includes(y))).filter(Boolean);

test('no file needs itself through others (no dependency cycles)', SOURCE, () => {
  assert.ok(files.flatMap(uses).length > 300, 'the scan reads the imports');
  const done = new Set(), found = [];
  const walk = (f, trail) => {
    if (trail.includes(f)) { found.push([...trail.slice(trail.indexOf(f)), f].join(' → ')); return; }
    if (done.has(f)) return;
    uses(f).forEach((x) => walk(x, [...trail, f]));
    done.add(f);
  };
  files.forEach((f) => walk(f, []));
  assert.deepEqual(found, []);
});

test('nothing depends on server.ts, and only server.ts needs its parts', SOURCE, () => {
  const parts = ['reports/builds.ts', 'reports/build-queue.ts', 'system/startup.ts', ...files.filter((f) => f.startsWith('server-routes/'))];
  for (const f of files) for (const x of uses(f)) {
    assert.notEqual(x, 'server.ts', `${f} requires server.ts`);
    if (parts.includes(x)) assert.equal(f, 'server.ts', `${f} requires ${x}`);
  }
});

test('request body, JSON answer and e-mail address come from http-util.ts, not from a copy', SOURCE, () => {
  // deck.ts reads bytes instead of JSON.
  const copied = files.filter((f) => !['lib/http-util.ts', 'deck/deck.ts'].includes(f)
    && (/function (readBody|body)\(req/.test(text(f)) || /const mail = \(x(: \w+)?\) => String\(/.test(text(f)) || /const json = \(code(?:: \w+)?, (o|obj)(?:: \w+)?\) => \{ res\.writeHead\([^;]*; res\.end\(JSON\.stringify\(\1\)\); \};/.test(text(f))));
  assert.deepEqual(copied, []);
});

test('cockpit-core/ is only used by the cockpit; the rest of the app goes through cockpit.ts', SOURCE, () => {
  for (const f of files) for (const x of uses(f)) {
    if (x.startsWith('cockpit-core/')) assert.match(f, /^cockpit(\.ts|-core\/|-api\/)/, `${f} requires ${x}`);
    if (x === 'cockpit.ts') assert.doesNotMatch(f, /^cockpit-/, `${f} requires cockpit.ts`);
  }
});

test('the root of app/ holds the entry points; everything else has a folder, and lib/ needs nothing but itself', SOURCE, () => {
  assert.deepEqual(files.filter((f) => !f.includes('/')).sort(), ['cockpit.ts', 'dixi-auth.ts', 'extensions.ts', 'server.ts']);
  for (const f of files.filter((x) => x.startsWith('lib/'))) for (const x of uses(f)) assert.ok(x.startsWith('lib/'), `${f} requires ${x}`);
});

test('no file grows past 1,500 lines, and cockpit.ts stays the front door it is', SOURCE, () => {
  const limit = (f) => (f === 'cockpit.ts' ? 200 : f.startsWith('cockpit-core/') ? 500 : 1500);
  assert.deepEqual(files.map((f) => [f, text(f).split('\n').length]).filter(([f, n]) => n > limit(f)), []);
});

test('query/, viz/ and the shared parts of builder/, page-kit/ and chart-library/ work in a page too: in the order a page loads them, each puts itself on window', () => {
  const page = vm.createContext({}); vm.runInContext('var self = this;', page);
  const load = { DixiQuery: 'query/engine', DixiLook: 'query/look', DixiMetric: 'query/metric', DixiTime: 'query/timecalc', DixiCohort: 'query/cohort', DixiGrain: 'query/grain', DixiAsk: 'query/ask', DixiSqlText: 'query/sqltext', DixiDbt: 'query/dbt',
    DixiStyle: 'viz/style', DixiMarks: 'viz/marks', DixiSteps: 'viz/steps', DixiCohortChart: 'viz/retention', DixiTimeline: 'viz/timeline', DixiTrend: 'viz/trend', DixiForecast: 'viz/forecast', DixiViz: 'viz/viz', DixiView: 'viz/view', DixiParams: 'viz/params', DixiSelect: 'viz/select', DixiPng: 'viz/png', DixiFilters: 'viz/filters', DixiBoard: 'viz/board',
    DixiShapes: 'page-kit/shapes', DixiRows: 'page-kit/rows', DixiDraw: 'page-kit/draw', DixiLibrary: 'chart-library/library', DixiCharts: 'builder/charts', DixiLayout: 'builder/layout' };
  for (const [name, file] of Object.entries(load)) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', file + '.js'), 'utf8'), page, { filename: file + '.js' });
    assert.deepEqual(Object.keys(page[name]), Object.keys(require('../' + file + '.js')), name);
  }
  assert.equal(page.module, undefined);
  const names = Object.values(load).map((f) => path.basename(f)); assert.equal(new Set(names).size, names.length, 'the build knows a part by its file name: no two alike');
  // …and they find each other there: a formula through the engine, a chart through viz, marks and look.
  assert.equal(page.DixiMetric.text(page.DixiQuery.parse('SUM([a])', () => ({ kind: 'col', name: 'a', type: 'number' }))).length > 0, true);
  const fields = page.DixiView.fields({ fields: [{ name: 'a', label: 'A', type: 'number', role: 'measure' }], calcs: [] }, page.DixiView.blank());
  assert.ok(fields['c:a']);
});

test('a page loads a part after the parts it needs: report, builder and Explore', SOURCE, () => {
  const served = Object.fromEntries([...text('explore/models.ts').matchAll(/'([\w-]+\.js)': \['(\w+)', '([\w-]+)\.js'\]/g)].map((m) => [m[1], m[2] + '/' + m[3]]));
  const slot = Object.fromEntries([...text('builder/dash-report.ts').matchAll(/(\w+): rd\('(\w+)', '([\w-]+)\.js'\)/g)].map((m) => [m[1], m[2] + '/' + m[3]]));
  const pages = { report: [...text('viz/report.html').matchAll(/<script>\/\*@(\w+)@\*\//g)].map((m) => slot[m[1]]), builder: [...text('builder/index.html').matchAll(/_models\/([\w-]+\.js)"/g)].map((m) => served[m[1]]), explore: [...text('cockpit-core/page.ts').matchAll(/_models\/([\w-]+\.js)"/g)].map((m) => served[m[1]]) };
  for (const [name, list] of Object.entries(pages)) {
    assert.ok(list.length > 8, name);
    list.forEach((f, i) => { if (!f || !files.includes(f + '.ts')) return; for (const m of text(f + '.ts').matchAll(/^import \w+ = require\('(\.[^']+)\.js'\)/gm)) { const need = path.posix.join(path.posix.dirname(f), m[1]); assert.ok(list.indexOf(need) >= 0 && list.indexOf(need) < i, `${name}: ${f} needs ${need} before it`); } });
  }
});

test('the screens are scripts a browser reads: the build left no type and no module in them', () => {
  const dir = path.join(__dirname, '..'), screens = [...fs.readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory() && d.name !== 'node_modules')
    .flatMap((d) => fs.readdirSync(path.join(dir, d.name)).map((f) => d.name + '/' + f)).filter((f) => f.endsWith('.client.js')), 'builder/builder.js', 'page-kit/charts.js', 'page-kit/page.js'];
  assert.ok(screens.length > 30, String(screens.length));
  for (const f of screens) {
    const s = fs.readFileSync(path.join(dir, f), 'utf8');
    assert.doesNotThrow(() => new vm.Script(s, { filename: f }), f); assert.doesNotMatch(s, /^(export|import) |\brequire\(/m, f);
  }
});
