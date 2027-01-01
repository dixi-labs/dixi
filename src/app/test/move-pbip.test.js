// Reading the project of an old Power BI report (move/): what is found, what is never kept, and how it reaches the screen and an AI.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const { freePort } = require('./lib/port.js');
const { project, older } = require('./lib/pbip.js');
const B = require('../move/pbip.js');
const F = require('../move/fit.js');
const D = require('../move/dax.js');
const M = require('../move/mquery.js');
const J = require('../move/project.js');

const old = (files = project(), want) => B.read(files, want).old;
const full = (o) => J.full(o, F.skipped(o));
const by = (list, name) => list.find((x) => x.name === name);

test('pages, charts, formulas and tables are found, and each is given its class', () => {
  const o = old(), f = full(o);
  assert.deepEqual(f.pages.map((p) => [p.name, p.kind, p.hidden, p.on]), [['Overview', 'page', false, true], ['Store detail', 'drillthrough', true, true], ['Old draft', 'page', true, false]]);
  assert.deepEqual(f.charts.map((c) => [c.type, c.title, c.level, c.dixi]), [['Key influencers', '', 'stay', ''], ['Card', 'Revenue', 'ok', 'Big number'], ['Clustered column chart', '', 'ok', 'Columns']], 'the text box is not a chart; what needs work comes first');
  assert.deepEqual(Object.fromEntries(f.formulas.map((x) => [x.name, x.level])), { Revenue: 'ok', 'Revenue last year': 'check', 'North share': 'check', Label: 'ok' });
  assert.equal(by(f.formulas, 'Label').kind, 'column');
  assert.deepEqual(Object.fromEntries(f.tables.map((x) => [x.name, x.source])), { Sales: 'SQL Server', Store: 'Typed into the report', Calendar: 'Calculated table' });
  assert.match(by(f.tables, 'Sales').text, /^select \* from dbo\.sales/);
  assert.deepEqual(f.rules.map((r) => [r.name, r.source, r.level]), [['North', 'Store', 'ok']]);
  assert.deepEqual(f.ways.map((w) => w.level), ['other', 'check'], 'a drillthrough page and filters in both directions');
  assert.deepEqual(f.filters, ['Store[Region]']);
  assert.deepEqual(f.unused.map((u) => u.name), ['Share of all', 'Nobody uses me'], 'used only on a page that is left out, or nowhere');
  assert.equal(f.verdict, 'changes');
});

test('the answer is about the chosen pages', () => {
  const o = old();
  assert.equal(by(J.full(o, ['two']).formulas, 'Share of all').level, 'review', 'the draft page is now included');
  assert.equal(J.full(o, ['one', 'three']).verdict, 'keep', 'only the key influencers are left');
  assert.equal(J.full(o, ['one', 'two', 'three']).verdict, 'empty');
  assert.deepEqual(J.known(o, ['one', 'not a page']), ['one']);
});

test('older projects: one report.json and model.bim', () => {
  const f = full(old(older()));
  assert.deepEqual(f.charts.map((c) => [c.page, c.type, c.fields]), [['Trend', 'Line chart', ['Sales[Revenue]']]]);
  assert.deepEqual([f.formulas[0].name, f.formulas[0].level, f.formulas[0].text], ['Revenue', 'check', 'SUMX(\n Sales, Sales[Amount])']);
  assert.equal(f.tables[0].source, 'BigQuery: shop'); assert.equal(f.verdict, 'good');
});

test('nothing of the data is kept: no cache, no typed-in rows, no filter values, no text of a row rule, no password', () => {
  const kept = JSON.stringify(old());
  for (const secret of ['ALL THE DATA', 'TYPEDROWS', 'Filtered value', 'Secret region']) assert.ok(!kept.includes(secret), secret);
  const s = M.safe('let a = Web.Contents("https://x.example/a?sig=abc123&b=1", [Headers=[Authorization="Bearer abcdefghijkl", #"api-key"="k-998877"]]), b = File.Contents("C:\\Users\\ann\\sales.xlsx"), c = [Password="p""w"] in b');
  for (const secret of ['abc123', 'abcdefghijkl', 'k-998877', 'ann', 'p""w']) assert.ok(!s.includes(secret), secret + ' in ' + s);
  assert.match(s, /sales\.xlsx/);
});

test('the request for an AI has the formulas; values in them only when asked', () => {
  const o = old(), skip = F.skipped(o), no = J.lines(o, skip, false).join('\n'), yes = J.lines(o, skip, true).join('\n');
  for (const t of ['SUM(Sales[Amount])', "SAMEPERIODLASTYEAR('Calendar'[Date])", 'Store[Region] = "…"', '`Sales[Store id]` → `Store[Store id]`', 'Role `North` limits Store', 'Table.SelectRows']) assert.ok(no.includes(t), t);
  for (const t of ['Secret North', 'Hidden value', 'sql.harborlane.example', 'Share of all']) assert.ok(!no.includes(t), t);
  for (const t of ['Secret North', 'Hidden value']) assert.ok(yes.includes(t), t);
  assert.ok(!yes.includes('Secret region'), 'never what a row rule says');
});

test('a formula with very many brackets is read at once', () => {
  const D = require('../move/dax.js'), t = Date.now(), n = 300000;
  assert.equal(D.look('('.repeat(n) + ')'.repeat(n)).level, 'ok'); assert.equal(D.look('FILTER('.repeat(n / 6)).level, 'review');
  assert.ok(Date.now() - t < 5000, `${Date.now() - t} ms`);          // it was minutes: the open brackets were copied at every closing one
  assert.ok(D.look('CALCULATE(SUM(T[a]), FILTER(T, CALCULATE(1)))').why.includes('Conditions inside conditions')); assert.ok(!D.look('CALCULATE(1) + CALCULATE(2)').why.includes('Conditions inside conditions'));
});

test('formulas: what is unknown is never called easy', () => {
  const l = (d) => D.look(d).level;
  assert.equal(l('SUM(Sales[Amount]) / 1000'), 'ok');
  assert.equal(l('CALCULATE([Revenue], Store[Region] = "North")'), 'check');
  assert.equal(l('CALCULATE([Revenue], CALCULATE([Revenue]) > 1)'), 'review');
  assert.equal(l('BRANDNEWFUNCTION(Sales[Amount])'), 'review');
  assert.equal(l('SUM(Sales[Amount]) -- RANKX(ALL(Store))'), 'ok', 'a comment is not a formula');
  assert.equal(l('"RANKX(ALL(x))" & [Revenue]'), 'ok', 'a text is not a formula');
  assert.deepEqual(D.look("SUM('Shop''s sales'[Net]]x]) + [Revenue]").names, [["Shop's sales", 'Net]x'], ['', 'Revenue']]);
  assert.equal(D.masked('IF([a] = "b ""c""", 1) // note'), 'IF([a] = "…", 1) ');
});

test('several reports in one project: the person chooses', () => {
  const r = B.read(project({ reports: ['Weekly sales', 'Daily sales'] }));
  assert.deepEqual(r.reports, ['Daily sales', 'Weekly sales']); assert.equal(r.old, null);
  assert.equal(old(project({ reports: ['Weekly sales', 'Daily sales'] }), 'Daily sales').name, 'Daily sales');
  assert.throws(() => old(project(), 'Other'), /not in the project/);
});

test('a model in the Power BI service: the charts are checked and the rest is said to be missing', () => {
  const o = old(project({ remote: true })), f = J.full(o, ['two', 'three']);
  assert.equal(f.verdict, 'partly'); assert.equal(f.charts.length, 2); assert.equal(f.formulas.length, 0);
  assert.match(J.lines(o, [], false).join('\n'), /its formulas are not here/);
});

test('what is not a project is refused with the way to make one', () => {
  const no = (files, re) => assert.throws(() => B.read(files), (e) => e.user && re.test(e.message), String(re));
  no({}, /Save as/); no(null, /Select the folder/); no([], /Select the folder/); no({ 'a.pbix': 'x' }, /Save as/);
  const p = project(); delete p['Model.SemanticModel/definition/tables/Sales.tmdl'];
  for (const k of Object.keys(p)) if (k.startsWith('Model.')) delete p[k];
  no(p, /Model\.SemanticModel.*not in this folder/);
  no({ ...project(), 'Weekly sales.Report/definition/pages/one/page.json': '{' }, /not valid JSON/);
  no({ 'A.Report/definition.pbir': '{}' }, /pages of this report are missing/);
  // Paths are names only: nothing outside is read.
  no({ 'A.Report/definition.pbir': '{"datasetReference":{"byPath":{"path":"../../../../etc"}}}', 'A.Report/report.json': '{"sections":[]}' }, /not in this folder/);
});

test('strange input ends quickly and harmlessly', () => {
  const p = project(), q = '"'.repeat(20001), start = Date.now();
  p['Model.SemanticModel/definition/tables/Odd.tmdl'] = `table Odd\n\tmeasure __proto__ = ${'('.repeat(50000)}${q}\n\tmeasure constructor = [${'x'.repeat(50000)}\n\tcolumn toString = ${"'".repeat(20001)}\n`;
  p['Model.SemanticModel/definition/tables/Loop.tmdl'] = 'table Loop\n\tmeasure A1 = [B1]\n\tmeasure B1 = [A1]\n\tpartition Loop = m\n\t\tsource = let Source = Loop, x = #"Loop" in x\n';
  p['Weekly sales.Report/definition/pages/one/visuals/z/visual.json'] = JSON.stringify({ visual: { visualType: '__proto__', query: { a: { Measure: { Expression: { SourceRef: { Entity: 'Loop' } }, Property: 'A1' } } } } });
  p['Model.SemanticModel/definition/relationships.tmdl'] += '\nrelationship\n\tfromColumn\n';
  const f = full(old(p)); assert.ok(by(f.formulas, 'B1')); assert.ok(Date.now() - start < 3000, `${Date.now() - start} ms`);
});

// ── through the server ──────────────────────────────────────────────────────────────────────────
const APP = path.join(__dirname, '..'), SECRET = 'test-proxy-secret', ADMIN = 'ann@harborlane.example', USER = 'ben@harborlane.example';
let child, PORT, work, logs = '';
const send = async (p, body, as = ADMIN) => { const r = await fetch(`http://127.0.0.1:${PORT}${p}`, { method: body === undefined ? 'GET' : 'POST', headers: { 'x-dixi-proxy-secret': SECRET, 'x-remote-user': as, ...(body === undefined ? {} : { 'content-type': 'application/json' }) }, body: body === undefined ? undefined : JSON.stringify(body) }); const t = await r.text(); let j; try { j = JSON.parse(t); } catch { j = t; } return { status: r.status, j }; };
const good = async (p, body, as) => { const r = await send(p, body, as); assert.equal(r.status, 200, JSON.stringify(r.j) + logs.slice(-500)); return r.j; };
const packed = (f) => zlib.gzipSync(JSON.stringify(f)).toString('base64');
test.before(async () => {
  work = fs.mkdtempSync(path.join(os.tmpdir(), 'dixi-pbip-')); PORT = await freePort();
  const env = { ...process.env, PORT: String(PORT), DIXI_BIND: '127.0.0.1', WORK_DIR: work, DATA_DIR: path.join(work, '_data'), DIXI_PROXY_SECRET: SECRET, ADMIN_EMAILS: ADMIN, DIXI_SECRET_KEY: 'k'.repeat(44), NODE_ENV: 'test' };
  child = spawn(process.execPath, ['-r', './dixi-auth.js', 'server.js'], { cwd: APP, env, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.on('data', (b) => { logs += b; }); child.stderr.on('data', (b) => { logs += b; });
  for (let i = 0; ; i++) { try { if ((await fetch(`http://127.0.0.1:${PORT}/healthz`)).ok) break; } catch { /* not yet */ } if (i > 150) throw new Error('The server did not start.\n' + logs.slice(-2000)); await new Promise((r) => setTimeout(r, 200)); }
});
test.after(() => { if (child) child.kill(); try { fs.rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch { /* Windows keeps files open a moment longer */ } });
const book = () => fs.readFileSync(path.join(work, '_data', 'compare', 'weekly.json'), 'utf8');

test('a project can be checked before anything is started, and nothing is kept', async () => {
  const f = await good('/_compare/check', { files: packed(project()) });
  assert.equal(f.verdict, 'changes'); assert.ok(!fs.existsSync(path.join(work, '_data', 'compare')));
  assert.deepEqual((await good('/_compare/check', { files: packed(project({ reports: ['A', 'B'] })) })).reports, ['A', 'B']);
  assert.equal((await good('/_compare/check', { files: packed(project()), skip: ['one', 'three'] })).verdict, 'keep');
  assert.equal((await send('/_compare/check', { files: packed(project()) }, USER)).status, 403);
  assert.equal((await send('/_compare/check', { files: 'not a file' })).status, 422);
  const bomb = zlib.gzipSync(Buffer.alloc(40 * 1048576, 32)).toString('base64');
  const b = await send('/_compare/check', { files: bomb }); assert.equal(b.status, 422); assert.match(b.j.error, /too large/);
});

test('the project is kept with the move: for the screen, the pages that are moved, and the request for an AI', async () => {
  await good('/_compare/start', { id: 'weekly', title: 'Weekly sales', from: 'Power BI' });
  assert.equal((await send('/_compare/project?id=weekly')).status, 404);
  assert.equal((await send('/_compare/project', { id: 'weekly', files: packed(project()) }, USER)).status, 403);
  const d = await good('/_compare/project', { id: 'weekly', files: packed(project()) });
  assert.deepEqual([d.old.name, d.old.verdict], ['Weekly sales', 'changes']); assert.ok(!JSON.stringify(d).includes('SUM('), 'the list stays small: formulas come on request');
  assert.equal((await send('/_compare/project?id=weekly', undefined, USER)).status, 403);
  assert.equal((await good('/_compare/project?id=weekly')).formulas.length, 4);
  assert.equal((await good('/_compare/pages', { id: 'weekly', skip: ['one', 'three'] })).old.verdict, 'keep');
  await good('/_compare/pages', { id: 'weekly', skip: ['three'] });
  const t = (await good('/_compare/brief', { id: 'weekly' })).text;
  assert.match(t, /## The old report, read from its Power BI project/); assert.ok(!t.includes('Secret North'));
  assert.ok((await good('/_compare/brief', { id: 'weekly', rows: true })).text.includes('Secret North'));
  for (const secret of ['ALL THE DATA', 'TYPEDROWS', 'Filtered value', 'Secret region']) assert.ok(!book().includes(secret), secret);
});

test('another project replaces the first; it can be taken away again, and the old numbers stay', async () => {
  await good('/_compare/item', { id: 'weekly', name: 'Total revenue', value: '1.2M' });
  assert.equal((await good('/_compare/project', { id: 'weekly', files: packed(older()) })).old.name, 'Old');
  const d = await good('/_compare/forget', { id: 'weekly' });
  assert.equal(d.old, null); assert.equal(d.items.length, 1); assert.ok(!book().includes('SUMX'));
  assert.equal((await send('/_compare/pages', { id: 'weekly', skip: [] })).status, 404);
});
