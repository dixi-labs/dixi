// The Format panel of the Dashboard Builder in a real browser, with a mouse and keys as a person uses them: on sample charts and on
// charts from a model, wide and narrow. Skipped on a computer without Chrome or Edge. SHOTS=<folder> also writes pictures.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { launch } = require('./lib/browser.js');

const APP = path.join(__dirname, '..'), SECRET = 'test-proxy-secret-format-' + process.pid, ADMIN = 'admin@example.com', MATE = 'mate@example.com';
const as = (user) => ({ 'x-dixi-proxy-secret': SECRET, 'x-remote-user': user });
let base = '', child = null, work = '', logs = '', browser = null, page = null, MID = '';

async function post(p, body, user = ADMIN) {
  const r = await fetch(base + p, { method: 'POST', headers: { ...as(user), 'content-type': 'application/json' }, body: JSON.stringify(body) }), text = await r.text();
  assert.equal(r.status, 200, p + ' ' + text); return JSON.parse(text);
}
const save = async (blocks, o = {}, user = ADMIN) => (await post('/_dash/save', { id: o.id || '', note: 'test', spec: { format: 'dixi-dashboard', version: 1, name: 'Looks', blocks } }, user)).id;
const block = (id, chart, w, x, y, o) => Object.assign({ id, chart, title: id, w, h: 280, x, y, meta: { metric: 'm' } }, o);
const pill = (id, f, agg) => ({ id, f, ...(agg ? { agg } : {}) });
const live = (id, w, x, y, mark, sh, style) => block(id, mark === 'line' ? 'line' : 'bar', w, x, y, { style, view: { model: MID, modelName: 'Orders', state: { mark, labels: false, fit: 'width', totals: false, an: [], locals: [],
  sh: { cols: [pill('a', 'c:region')], rows: [pill('b', 'c:sales', 'sum')], filters: [], color: [], size: [], label: [], tooltip: [], detail: [], ...sh } } } });

test.before(async () => {
  browser = await launch(); if (!browser) return;
  const port = await require('./lib/port.js').freePort(); base = `http://127.0.0.1:${port}`; work = fs.mkdtempSync(path.join(os.tmpdir(), 'dixi-format-'));
  const env = { ...process.env, PORT: String(port), DIXI_BIND: '127.0.0.1', WORK_DIR: work, DATA_DIR: path.join(work, '_data'), DIXI_PROXY_SECRET: SECRET, ADMIN_EMAILS: ADMIN, DIXI_SECRET_KEY: 'k'.repeat(44), APP_BRAND_DIR: 'brand', DIXI_EXPLORE_PER_MIN: '900', NODE_ENV: 'test' };
  child = spawn(process.execPath, ['-r', './dixi-auth.js', 'server.js'], { cwd: APP, env, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.on('data', (b) => { logs += b; }); child.stderr.on('data', (b) => { logs += b; });
  for (let i = 0; ; i++) {
    try { if ((await fetch(base + '/healthz')).ok) break; } catch { /* not up yet */ }
    if (child.exitCode !== null || i > 600) throw new Error('Dixi did not start:\n' + logs.slice(-3000));
    await new Promise((r) => setTimeout(r, 100));
  }
  const rows = ['region,sales', 'North,120', 'Quayside,90', 'Riverside,60'];
  await post('/_datasets/save', { isNew: true, code: 'orders', name: 'orders', mode: 'replace', columns: [{ name: 'region', type: 'STRING' }, { name: 'sales', type: 'NUMBER' }] });
  const c = await post('/_datasets/check', { code: 'orders', fileName: 'o.csv', b64: Buffer.from(rows.join('\n') + '\n').toString('base64') }); await post('/_datasets/commit', { token: c.token });
  MID = (await post('/_models/save', { model: { name: 'Orders', source: { conn: 'dixi', kind: 'table', schema: 'main', table: 'orders' }, columns: [{ name: 'region', label: 'Region' }, { name: 'sales', label: 'Sales' }],
    build: [{ kieu: 'nguoi', id: MATE }], rls: { column: 'region', rules: [{ kieu: 'nguoi', id: MATE, values: ['North', 'Riverside'] }] } } })).model.id;
  page = await browser.page({ headers: as(ADMIN) }); await page.motion(false);
});
test.after(async () => {
  if (page) await page.close(); if (browser) await browser.close();
  if (child) child.kill(); if (work) try { fs.rmSync(work, { recursive: true, force: true }); } catch { /* Windows lets go of it later */ }
});

const it = (name, fn) => test(name, async (t) => { if (!browser) return t.skip('no Chrome or Edge on this computer'); page.errors.length = page.dialogs.length = 0; await fn(t); assert.deepEqual(page.errors, []); });
async function open(id, width = 1440, height = 900, p = page) {
  await p.size(width, height); await p.goto(`${base}/builder/?id=${id}`); await p.js('localStorage.clear()'); await p.until('document.querySelector("#grid .blk .bd")?.innerHTML', 'the blocks');
}
const shot = async (name, p = page) => { if (process.env.SHOTS) { fs.mkdirSync(process.env.SHOTS, { recursive: true }); await p.png(path.join(process.env.SHOTS, name + '.png')); } };
const card = (id) => `#grid>.blk[data-id="${id}"]`, bd = (id, p = page) => p.js(`document.querySelector('${card(id)} .bd').innerHTML`);
const spec = (p = page) => p.js("JSON.parse(localStorage.getItem('dixi-builder-draft:'+new URLSearchParams(location.search).get('id'))).spec"), styles = async () => Object.fromEntries((await spec()).blocks.map((b) => [b.id, b.style]));
const press = async (id, p = page) => { const b = await p.box(card(id)); await p.move(b.x + b.w / 2, b.y + 60); await p.click(card(id) + ' [data-fmt]'); };
/** Choose in a list as the keyboard does it: one change event. */
const choose = (f, text, p = page) => p.js(`(()=>{const s=document.querySelector('#fmt [data-f="${f}"]'),o=[...s.options].find(o=>o.text===${JSON.stringify(text)});if(!o)throw new Error('no '+${JSON.stringify(text)}+' in '+[...s.options].map(o=>o.text));s.focus();s.value=o.value;s.dispatchEvent(new Event('change',{bubbles:true}))})()`);
const fields = (p = page) => p.js('[...new Set([...document.querySelectorAll("#fmt [data-f]")].map(e=>e.dataset.f))]'), toast = () => page.js('document.querySelector("#toast.on")?.innerText||""');
const samples = () => save([block('Bars', 'bar', 6, 0, 0), block('Trend', 'line', 6, 6, 0), block('Total', 'kpi', 3, 0, 24, { h: 160 }), block('Rows', 'table', 6, 3, 24), block('Words', 'note', 3, 9, 24)]);

it('Format opens on the right, shows every change at once, and the dashboard keeps its 12 columns beside it', async () => {
  await open(await samples()); await press('Bars'); assert.equal(await page.js('document.querySelector("#fmt h2+p").innerText'), 'Bars');
  const p = await page.box('#fmt'), g = await page.box('#grid'); assert.ok(p.x + p.w >= 1424 && g.x + g.w <= p.x, 'the panel covers no chart');
  assert.equal(await page.js('getComputedStyle(document.querySelector("#grid")).gridTemplateColumns.split(" ").length'), 12);
  assert.deepEqual(await fields(), ['highlight', 'line.value', 'line.label', 'labels', 'numbers', 'decimals', 'prefix', 'unit', 'grid', 'axis', 'color'], 'a column chart has no choice about zero, and no legend');
  const plain = await bd('Bars'), others = await bd('Trend'); await choose('highlight', 'South'); const lit = await bd('Bars'); assert.notEqual(lit, plain);
  await choose('numbers', 'Full'); const full = await bd('Bars'); assert.match(full, /\$\d{3},000/); assert.equal(await bd('Trend'), others); await shot('format-bars');
  assert.deepEqual((await styles()).Bars, { highlight: 'South', numbers: 'full' });
  for (const w of [1190, 900]) { await page.size(w, 800); await page.sleep(250); assert.equal(await page.js('getComputedStyle(document.querySelector("#grid")).gridTemplateColumns.split(" ").length'), 12, w + ' px'); }
});

it('one choice is one step of Undo, and so is one text that was typed; Reset and Undo give the old picture back', async () => {
  await open(await samples()); await press('Bars'); const plain = await bd('Bars');
  await choose('labels', 'On'); const labels = await bd('Bars');
  await page.click('#fmt [data-f="axis"]'); for (const c of 'Sales') await page.key(c); assert.match(await bd('Bars'), />Sales</); assert.equal((await styles()).Bars.axis, 'Sales');
  await page.click('#btnUndo'); assert.equal(await bd('Bars'), labels); assert.equal(await page.js('document.querySelector("#fmt [data-f=axis]").value'), '');
  await page.click('#btnUndo'); assert.equal(await bd('Bars'), plain); assert.equal(await page.js('document.querySelector("#btnUndo").disabled'), true);
  await page.click('#btnRedo'); await page.click('#btnRedo'); await page.click('#fmt [data-do=reset]'); assert.equal(await bd('Bars'), plain); assert.equal((await styles()).Bars, undefined); assert.match(await toast(), /back to automatic.*Undo/s);
  await page.click('#toast button'); assert.equal((await styles()).Bars.axis, 'Sales');
});

it('a mistake is said under its field, the chart keeps what it had, and nothing wrong is stored', async () => {
  await open(await samples()); await press('Bars');
  assert.equal(await page.js('document.querySelector("#fmt [data-f=\'line.label\']").disabled'), true, 'a label without a line');
  await page.click('#fmt [data-f="line.value"]'); await page.type('300000'); await page.click('#fmt [data-f="line.label"]'); await page.type('Goal'); const good = await bd('Bars'); assert.match(good, /Goal/);
  await page.type(' <b>'); assert.match(await page.js('document.querySelector("#fmt .fmt-e").innerText'), /plain text: remove </); assert.equal((await styles()).Bars.line.label, 'Goal'); assert.equal(await bd('Bars'), good); await shot('format-mistake');
  await page.click('#btnMode'); await page.click('#btnMode'); await press('Bars'); assert.equal(await page.js('document.querySelector("#fmt [data-f=\'line.label\']").value'), 'Goal'); assert.equal(await page.js('document.querySelector("#fmt .fmt-e")'), null);
});

it('the panel works with the keyboard: Enter opens it, Escape goes back to the chart, and it follows the selection', async () => {
  await open(await samples()); await page.js(`document.querySelector('${card('Bars')}').focus()`); await page.key('Enter'); assert.equal(await page.js('document.activeElement.dataset.f'), 'highlight');
  await page.key('Escape'); assert.equal(await page.js('document.querySelector("#fmt").hidden'), true); assert.equal(await page.js('document.activeElement.dataset.id'), 'Bars');
  await page.key('Enter'); await page.js(`document.querySelector('${card('Trend')}').focus()`); assert.equal(await page.js('document.querySelector("#fmt h2+p").innerText'), 'Trend'); assert.ok((await fields()).includes('from'));
  await page.js(`document.querySelector('${card('Words')}').focus()`); assert.match(await page.js('document.querySelector("#fmt").innerText'), /This block has no format/); assert.equal(await page.js(`document.querySelector('${card('Words')} [data-fmt]').offsetWidth`), 0);
  await press('Trend'); await press('Trend'); assert.equal(await page.js('document.querySelector("#fmt").hidden'), true, 'a second press closes it'); await press('Trend');
  await page.click('#btnMode'); assert.equal(await page.js('document.querySelector("#fmt").hidden'), true, 'View has no panel');
  assert.deepEqual(await page.js('[...document.querySelectorAll("#fmt input,#fmt select")].filter(e=>!e.closest("label")&&!e.getAttribute("aria-label")).length'), 0);
});

it('Copy and Paste carry a format to other charts, and say what a chart cannot show', async () => {
  await open(await samples()); await press('Bars'); assert.equal(await page.js('document.querySelector("#fmt [data-do=paste]").disabled'), true);
  await choose('highlight', 'South'); await choose('labels', 'On'); await choose('decimals', '1'); await page.click('#fmt [data-f=color][value="#1a9ab8"]'); await page.click('#fmt [data-do=copy]');
  await press('Total'); await page.click('#fmt [data-do=paste]'); assert.equal(await page.js('document.querySelector("#fmt h2+p").innerText'), 'Total', 'Format on another chart goes there');
  assert.deepEqual((await styles()).Total, { decimals: 1, color: '#1a9ab8' }); assert.match(await toast(), /Left out, because this chart cannot show it: Highlight, Value labels\./);
  await press('Rows'); await page.click('#fmt [data-do=paste]'); assert.deepEqual((await styles()).Rows, { decimals: 1 });
  await page.click('#btnUndo'); assert.equal((await styles()).Rows, undefined, 'a paste is one step');
});

it('on a chart of percents the reference line is typed as a percent', async () => {
  await open(await save([block('Split', 'share', 6, 0, 0)])); await press('Split'); assert.match(await page.js('document.querySelector("#fmt fieldset").innerText'), /Reference line \(%\)/);
  await page.click('#fmt [data-f="line.value"]'); await page.type('50'); assert.deepEqual((await styles()).Split, { line: { value: 0.5 } }); assert.match(await bd('Split'), />50(\.0)?%</);
  await page.click('#fmt [data-do=close]'); await press('Split'); assert.equal(await page.js('document.querySelector("#fmt [data-f=\'line.value\']").value'), '50');
});

it('on a narrow window it is a sheet at the bottom and the chart stays in sight above it', async () => {
  await open(await samples(), 700, 900); await page.js(`document.querySelector('${card('Rows')}').focus()`); await page.key('Enter'); await page.sleep(300);
  const p = await page.box('#fmt'), c = await page.box(card('Rows')); assert.ok(p.w >= 680 && p.y > 400 && Math.abs(p.y + p.h - 900) < 2, JSON.stringify(p)); assert.ok(c.y >= 0 && c.y + 100 < p.y, 'the chart is above the sheet'); await shot('format-sheet');
  await choose('decimals', '2'); assert.deepEqual((await styles()).Rows, { decimals: 2 });
});

it('a chart from a model offers the values in its rows and shows the same in Edit, in View and after a save', async () => {
  const id = await save([live('Shops', 6, 0, 0, 'bar'), live('Lines', 6, 6, 0, 'line')]); await open(id); await page.until('document.querySelectorAll("#grid svg.vz").length===2', 'both charts');
  await press('Shops'); const list = await page.js('[...document.querySelector("#fmt [data-f=highlight]").options].map(o=>o.text)'); assert.deepEqual([...list].sort(), ['None', 'North', 'Quayside', 'Riverside']);
  const before = await page.js('performance.getEntriesByType("resource").filter(e=>/_models\\/query/.test(e.name)).length'), plain = await bd('Shops');
  await choose('highlight', 'Quayside'); await choose('labels', 'On'); await page.click('#fmt [data-f="line.value"]'); await page.type('100'); const now = await bd('Shops'); assert.notEqual(now, plain); await shot('format-live');
  assert.equal(await page.js('performance.getEntriesByType("resource").filter(e=>/_models\\/query/.test(e.name)).length'), before, 'the source is not asked again');
  await page.click('#fmt [data-do=close]'); const edit = await bd('Shops'); await page.click('#btnMode'); await page.sleep(200); const fills = (h) => [...h.matchAll(/(?:fill|stroke)="([^"]+)"/g)].map((m) => m[1]).join(); assert.equal(fills(await bd('Shops')), fills(edit)); await page.click('#btnMode');
  await page.click('#btnSave'); await page.click('#saveNote'); await page.type('look'); await page.click('#saveOk'); await page.until('!document.querySelector("#dlgSave").open', 'the save');
  await page.goto(`${base}/builder/?id=${id}`); await page.until('document.querySelectorAll("#grid svg.vz").length===2', 'both charts'); assert.equal(fills(await bd('Shops')), fills(edit));
});

it('the same format gives the same chart in Edit, in View, in the .html file and in the report draft', async () => {
  const look = { highlight: 'North', labels: 'on', numbers: 'full', unit: 'pcs', line: { value: 100, label: 'Goal' }, color: '#c2418f' };
  const id = await save([block('Bars', 'bar', 6, 0, 0, { style: { ...look, line: { value: 300000, label: 'Goal' } } }), live('Shops', 6, 6, 0, 'bar', {}, look)]);
  /** What a person sees of a chart: the colors of its marks and its words. The size of a card differs a little between pages. */
  const see = (sel, p = page) => p.js(`(()=>{const s=document.querySelector(${JSON.stringify(sel)}+' svg');return {fills:[...s.querySelectorAll('rect,path')].map(e=>e.getAttribute('fill')).filter(f=>/^#/.test(f||'')),words:[...s.querySelectorAll('text')].map(e=>e.textContent).filter(t=>/pcs|North|Goal/.test(t)).sort()}})()`);
  await open(id); await page.until('document.querySelectorAll("#grid .bd svg").length===2', 'both charts'); const edit = { Bars: await see(card('Bars') + ' .bd'), Shops: await see(card('Shops') + ' .bd') };
  for (const k of ['Bars', 'Shops']) { assert.ok(edit[k].fills.includes('#c2418f') && edit[k].fills.includes('#a3aabb'), k + ' ' + JSON.stringify(edit[k])); assert.ok(edit[k].words.some((t) => /Goal/.test(t)) && edit[k].words.some((t) => /\d pcs/.test(t))); }
  await page.click('#btnMode'); await page.sleep(200); for (const k of ['Bars', 'Shops']) assert.deepEqual(await see(card(k) + ' .bd'), edit[k], 'View, ' + k);
  const file = path.join(work, 'looks.html'); fs.writeFileSync(file, await (await fetch(`${base}/_dash/download?id=${id}&as=html`, { headers: as(ADMIN) })).text());
  await page.goto(require('node:url').pathToFileURL(file).href); await page.until('document.querySelectorAll("#grid .bd svg").length===2', 'the file'); assert.deepEqual(await see('#grid .blk:first-child .bd'), edit.Bars, '.html'); await shot('format-file');
  const r = await post('/_dash/draft', { id, n: 1 }); let ph = ''; for (let i = 0; i < 400 && !['san-sang', 'loi'].includes(ph); i++) { await page.sleep(100); ph = ((await (await fetch(base + '/_status', { headers: as(ADMIN) })).json())[r.report + '-preview'] || {}).phase || ''; } assert.equal(ph, 'san-sang');
  await page.goto(`${base}/r/${r.report}-preview`); page.inside(true); await page.until('document.querySelector("svg.vz [data-k]")', 'the report'); await page.sleep(300); assert.deepEqual(await see('[data-dxb]'), edit.Shops, 'report draft'); await shot('format-report'); page.inside(false);
});

it('row-level security: the panel, the page and the answers never name a value outside the rows of the person', async () => {
  const id = await save([live('Shops', 6, 0, 0, 'bar')], {}, MATE), hide = (v) => save([live('Shops', 6, 0, 0, 'bar', {}, { highlight: v })], { id }); await hide('Quayside');
  const mate = await browser.page({ headers: as(MATE) }), values = () => mate.js('[...document.querySelector("#fmt [data-f=highlight]").options].map(o=>o.text)');
  try {
    await mate.motion(false); const seen = []; await mate.js("0");
    const watch = `(()=>{const f=window.fetch;window.SEEN=[];window.fetch=(...a)=>f(...a).then(async(r)=>{window.SEEN.push(await r.clone().text());return r})})()`;
    await open(id, 1440, 900, mate); await mate.until('document.querySelector("#grid svg.vz")', 'the chart'); await press('Shops', mate); assert.deepEqual((await values()).sort(), ['A value you do not see', 'None', 'North', 'Riverside']);
    seen.push(await mate.js('document.documentElement.outerHTML'), await mate.js('JSON.stringify(window.DixiViz&&document.querySelector("#fmt").innerText)')); await mate.js(watch); await shot('format-hidden', mate);
    const ask = (body) => post('/_models/query', Object.assign({ id: MID, spec: { dims: [{ col: 'region' }], measures: [{ fn: 'sum', col: 'sales' }], filters: [] } }, body), MATE), of = (version, chart = 'Shops') => ({ highlight: { dashboard: id, version, chart } });
    seen.push(JSON.stringify(await ask(of(2))), await mate.js('window.SEEN.join()')); for (const s of seen) assert.doesNotMatch(s, /Quayside/);
    await hide('Riverside'); assert.equal((await ask(of(3))).highlight, 'Riverside', 'among their rows: it comes with the answer'); assert.equal((await ask(of(3, 'other'))).highlight, undefined); assert.equal((await ask({})).highlight, undefined);
    const other = await save([live('Shops', 6, 0, 0, 'bar', {}, { highlight: 'North' })]); assert.equal((await ask({ highlight: { dashboard: other, version: 1, chart: 'Shops' } })).highlight, undefined, 'a dashboard they may not open');
    await open(id, 1440, 900, mate); await mate.until('document.querySelector("#grid svg.vz")', 'the chart'); await press('Shops', mate); assert.equal(await mate.js('document.querySelector("#fmt [data-f=highlight]").selectedOptions[0].text'), 'Riverside');
    const fills = await mate.js(`[...new Set([...document.querySelectorAll('${card('Shops')} svg [data-k]')].map(e=>e.getAttribute('fill')))].length`); assert.equal(fills, 2, 'one in color, one grey');
    assert.deepEqual(mate.errors, []);
  } finally { await mate.close(); }
});
