// The Theme panel of the Dashboard Builder in a real browser, with a mouse and keys as a person uses them: every choice shows at once, is one
// step of Undo, and gives the same charts in Edit, in View, in the .html file and in the report draft. Skipped without Chrome or Edge.
// SHOTS=<folder> also writes pictures.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { launch } = require('./lib/browser.js');

const APP = path.join(__dirname, '..'), SECRET = 'test-proxy-secret-theme-' + process.pid, ADMIN = 'admin@example.com', MATE = 'mate@example.com';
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
  const port = await require('./lib/port.js').freePort(); base = `http://127.0.0.1:${port}`; work = fs.mkdtempSync(path.join(os.tmpdir(), 'dixi-theme-'));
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
const spec = (p = page) => p.js("JSON.parse(localStorage.getItem('dixi-builder-draft:'+new URLSearchParams(location.search).get('id'))).spec");
const press = async (id, p = page) => { const b = await p.box(card(id)); await p.move(b.x + b.w / 2, b.y + 60); await p.click(card(id) + ' [data-fmt]'); };
const board = (o) => save([block('Mix', 'donut', 4, 0, 0), block('Total', 'kpi', 4, 4, 0), live('Shops', 4, 8, 0, 'bar'), live('Split', 12, 0, 73, 'bar', { color: [pill('c', 'c:region')] })], o);
const ready = (p = page) => p.until('document.querySelectorAll("#grid svg.vz").length===2', 'the live charts');
const theme = async (p) => (await spec(p)).theme, radio = (k, v) => `#theme [data-t="${k}"][value="${v}"]`, start = async (w, h) => { const id = await board(); await open(id, w, h); await ready(); await page.click('#btnTheme'); await page.sleep(150); return id; };
/** What a person sees of the charts: the colors of the marks, the font and the size of the letters, and the card around them. */
const LOOK = `(()=>{const o={};document.querySelectorAll('.blk').forEach(b=>{const s=b.querySelector('.bd svg.vz, .bd .dxk svg, .bd svg');if(!s)return;const t=s.querySelector('text'),c=getComputedStyle(b),k=t&&t.getScreenCTM().a;
  o[/\\w+/.exec(b.querySelector('.ttl,h3').value||b.querySelector('.ttl,h3').textContent)[0]]={fills:[...new Set([...s.querySelectorAll('[data-k],path,circle')].map(e=>{const f=e.getAttribute('fill')||'';return /^var/.test(f)?getComputedStyle(e).fill:f}).filter(f=>/^(#|rgb)/.test(f)))].sort(),font:t&&getComputedStyle(t).fontFamily,line:c.borderTopColor,round:c.borderTopLeftRadius}});return o})()`;
const FILE = '---\nname: Harbor Lane Market\ncolors:\n  primary: "#0b6e4f"\n  canvas: "#f0f7f4"\n  surface: "#ffffff"\n  ink: "#102a22"\n  mute: "#4d6a60"\n---\n\n# Harbor Lane Market\n\nQuiet cards.\n';
/** The page, its cards, the title of a card and the words in a sample chart. */
const GROUND = `(()=>{const n=c=>(c.match(/[\\d.]+/g)||[]).slice(0,3).map(Number),b=document.querySelector('.blk'),m=document.querySelector('#main.look')||document.body;return {bg:getComputedStyle(m).backgroundColor,card:getComputedStyle(b).backgroundColor,title:getComputedStyle(b.querySelector('.ttl,h3')).color,
  words:[...document.querySelectorAll('[data-id="Mix"] .bd text,[data-id="Mix"] .bd .big')].map(t=>n(getComputedStyle(t).fill))}})()`;
const pageCss = "(()=>{const s=getComputedStyle(document.querySelector('#grid'));return ['--brand','--dx-size','--dx-font'].map(k=>s.getPropertyValue(k).trim())})()";

it('Theme opens where Format does, beside the dashboard; one of the two is open, and View closes it', async () => {
  await start(); const p = await page.box('#theme'), g = await page.box('#grid'); assert.ok(p.x + p.w >= 1424 && g.x + g.w <= p.x, 'it covers no chart'); await shot('theme-panel');
  assert.equal(await page.js('getComputedStyle(document.querySelector("#grid")).gridTemplateColumns.split(" ").length'), 12); assert.equal(await page.js('document.querySelector("#btnTheme").getAttribute("aria-expanded")'), 'true');
  assert.deepEqual(await page.js('[...document.querySelectorAll("#theme .fmt-pals:not(.fmt-looks) label")].map(l=>[l.innerText.trim().split("\\n")[0],l.querySelectorAll("svg path").length>3])'), [['From the look', true], ['Ocean', true], ['Earth', true], ['Sunset', true], ['Accessible', true], ['Company', true]], 'each with a chart');
  assert.deepEqual(await page.js('[...document.querySelectorAll("#theme .fmt-looks label")].map(l=>[l.innerText.trim().split("\\n")[0],l.querySelectorAll("svg path").length>3])'), ['Dixi', 'Harbor', 'Paper', 'Forest', 'Clay', 'Graphite', 'Plum', 'Company'].map((x) => [x, true])); assert.match(await page.js('document.querySelector("#theme [data-eyes]").innerText'), /look alike/, 'the set of Dixi itself promises neighbors only');
  await press('Mix'); assert.deepEqual(await page.js('[document.querySelector("#theme").hidden,document.querySelector("#fmt").hidden,document.querySelector("#btnTheme").getAttribute("aria-expanded")]'), [true, false, 'false']);
  await page.click('#btnTheme'); assert.deepEqual(await page.js('[document.querySelector("#theme").hidden,document.querySelector("#fmt").hidden]'), [false, true]);
  await page.click('#btnMode'); assert.ok(await page.js('document.querySelector("#theme").hidden&&getComputedStyle(document.querySelector("#btnTheme")).display==="none"&&!document.body.classList.contains("fmt-on")')); await page.click('#btnMode');
});

it('every choice shows at once and is one step of Undo, back to the very same page', async () => {
  await start(); const see = () => page.js(LOOK), first = await see(), steps = [], asked = () => page.js('performance.getEntriesByType("resource").filter(e=>/_models\\/query/.test(e.name)).length'), before = await asked();
  assert.equal(await theme().catch(() => undefined), undefined);
  for (const [k, v, want] of [['colors', 'ocean', 'ocean'], ['text', 'large', 'large'], ['border', 'false', false], ['corners', 'square', 'square']]) { steps.push([JSON.stringify([await see(), await page.js(pageCss)])]); await page.click(radio(k, v)); await page.sleep(80); assert.equal((await theme())[k], want); assert.notEqual(JSON.stringify([await see(), await page.js(pageCss)]), steps.at(-1)[0], k); }
  steps.push([JSON.stringify([await see(), await page.js(pageCss)])]); await page.js("(()=>{const s=document.querySelector('#theme [data-t=font]');s.value='times';s.dispatchEvent(new Event('change',{bubbles:true}))})()"); await page.sleep(80);
  const now = await see(); assert.match(now.Mix.font, /Times/); assert.match(now.Shops.font, /Times/); assert.equal(now.Mix.round, '0px'); assert.equal(now.Mix.line, 'rgba(0, 0, 0, 0)'); assert.ok(now.Shops.fills.includes('#2174cb')); await shot('theme-all');
  assert.equal(await asked(), before, 'the source is not asked again');
  while (steps.length) { await page.js('document.activeElement.blur()'); await page.key('z', 'ctrl'); await page.sleep(80); assert.equal(JSON.stringify([await see(), await page.js(pageCss)]), steps.pop()[0], 'step ' + steps.length); }
  assert.deepEqual(await see(), first); assert.equal(await page.js('document.querySelector("#btnUndo").disabled'), true); assert.equal(await page.js(`document.querySelector('${radio('colors', 'dixi')}').checked`), true, 'the panel follows');
  await page.key('z', 'ctrl', 'shift'); assert.equal((await theme()).colors, 'ocean'); await page.click('#theme [data-do=reset]'); assert.equal(await theme(), undefined); assert.deepEqual(await see(), first); await page.click('#toast button'); assert.equal((await theme()).colors, 'ocean');
});

it('the panel works with the keyboard: Enter opens it, the arrows choose, Escape goes back to the button', async () => {
  await open(await board()); await ready(); await page.js('document.querySelector("#btnTheme").focus()'); await page.key('Enter'); await page.sleep(100);
  const at = () => page.js('(document.activeElement.dataset.t||document.activeElement.dataset.do||document.activeElement.id)+":"+(document.activeElement.value||"")'); assert.equal(await at(), 'look:dixi');
  await page.key('Tab'); assert.equal(await at(), 'mode:auto'); await page.key('Tab'); assert.equal(await at(), 'colors:dixi'); await page.key('ArrowDown'); assert.equal(await at(), 'colors:ocean'); assert.equal((await theme()).colors, 'ocean'); await page.key('Tab'); assert.equal(await at(), 'text:medium'); await page.key('ArrowRight'); assert.equal((await theme()).text, 'large'); assert.equal(await at(), 'text:large');
  assert.deepEqual(await page.js('[...document.querySelectorAll("#theme input,#theme select")].filter(e=>!(e.closest("label")&&e.closest("label").innerText.trim())).length'), 0, 'every control has a label one can see');
  await page.key('Escape'); assert.equal(await at(), 'btnTheme:'); assert.equal(await page.js('document.querySelector("#theme").hidden'), true);
});

it('Format offers the colors of the theme, and a color chosen before stays', async () => {
  const id = await save([block('Bars', 'bar', 6, 0, 0, { style: { color: '#c2418f' } }), block('Other', 'bar', 6, 6, 0)]); await open(id); const list = () => page.js('[...document.querySelectorAll("#fmt .fmt-colors label")].map(l=>l.title)');
  await press('Other'); assert.deepEqual(await list(), ['Automatic', 'Violet', 'Orange', 'Teal', 'Amber', 'Pink', 'Lilac']); await page.click('#btnTheme'); await page.click(radio('colors', 'safe'));
  assert.match(await bd('Bars'), /#c2418f/, 'the main color of a chart comes before the theme'); assert.match(await bd('Other'), /#0075cf/);
  await press('Other'); assert.deepEqual(await list(), ['Automatic', 'Blue', 'Gold', 'Magenta', 'Cyan', 'Brown', 'Sand']); await press('Bars'); assert.deepEqual((await list()).slice(-1), ['#c2418f']);
});

it('the same theme gives the same charts in Edit, in View, in the .html file and in the report draft, on a light and a dark page', async () => {
  const id = await start(); for (const [k, v] of [['colors', 'sunset'], ['text', 'large'], ['corners', 'square'], ['border', 'false']]) await page.click(radio(k, v));
  await page.js("(()=>{const s=document.querySelector('#theme [data-t=font]');s.value='tahoma';s.dispatchEvent(new Event('change',{bubbles:true}))})()"); await page.click('#theme [data-do=close]');
  await page.click('#btnSave'); await page.click('#saveNote'); await page.type('theme'); await page.click('#saveOk'); await page.until('!document.querySelector("#dlgSave").open', 'the save');
  const edit = await page.js(LOOK), css = await page.js(pageCss); assert.ok(edit.Shops.fills.includes('#c54c91') && edit.Mix.fills.length > 3, JSON.stringify(edit)); await page.click('#btnMode'); await page.sleep(200); assert.deepEqual(await page.js(LOOK), edit, 'View'); await shot('theme-view');
  const file = path.join(work, 'theme.html'), text = await (await fetch(`${base}/_dash/download?id=${id}&as=html`, { headers: as(ADMIN) })).text(); fs.writeFileSync(file, text); assert.doesNotMatch(text, /(src|href)="http|@import|@font-face/, 'nothing is loaded');
  await page.goto(require('node:url').pathToFileURL(file).href); await page.until('document.querySelector("#grid .bd svg")', 'the file'); assert.deepEqual((await page.js(LOOK)).Mix, edit.Mix, '.html'); assert.deepEqual(await page.js(pageCss), css); await shot('theme-file');
  const r = await post('/_dash/draft', { id, n: 2 }); let ph = ''; for (let i = 0; i < 400 && !['san-sang', 'loi'].includes(ph); i++) { await page.sleep(100); ph = ((await (await fetch(base + '/_status', { headers: as(ADMIN) })).json())[r.report + '-preview'] || {}).phase || ''; } assert.equal(ph, 'san-sang');
  for (const mode of ['light', 'dark']) {
    await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: mode }] }); await page.goto(`${base}/r/${r.report}-preview`); page.inside(true); await page.until('document.querySelectorAll("svg.vz [data-k]").length>3', 'the report'); await page.sleep(300);
    const seen = await page.js(LOOK); for (const k of ['Shops', 'Split']) assert.deepEqual(seen[k], edit[k], mode + ' report, ' + k); assert.deepEqual(await page.js(pageCss), css); await shot('theme-report-' + mode); page.inside(false);
  }
  await page.send('Emulation.setEmulatedMedia', { features: [] });
});

it('a look changes the page, the cards, their words and the charts, in the Builder, in View, in the .html file and in the report, and says that a color-blind reader can tell the colors apart', async () => {
  const id = await start(), eyes = () => page.js('document.querySelector("#theme [data-eyes]").innerText'), seen = (p = page) => p.js(GROUND);
  for (const l of ['harbor', 'paper', 'forest', 'clay', 'graphite', 'plum']) { await page.click(radio('look', l)); await page.sleep(80); assert.equal((await theme()).look, l); assert.match(await eyes(), /easy to tell apart for color-blind readers/, l); }
  await page.click(radio('look', 'paper')); await page.sleep(80); const light = await seen(); assert.deepEqual([light.bg, light.card, light.title], ['rgb(246, 241, 231)', 'rgb(255, 253, 248)', 'rgb(43, 36, 25)']); assert.match(await bd('Shops'), /#1f7a85/); assert.match(await bd('Mix'), /#1f7a85/); await shot('look-paper');
  await page.click(radio('mode', 'dark')); await page.sleep(80); const dark = await seen(); assert.deepEqual([dark.bg, dark.card, dark.title], ['rgb(23, 20, 15)', 'rgb(34, 30, 23)', 'rgb(247, 241, 230)']); assert.ok(dark.words.every((c) => c[0] + c[1] + c[2] > 400), 'words on a dark card are light ' + JSON.stringify(dark.words)); await shot('look-paper-dark');
  await page.js('document.activeElement.blur()'); await page.key('z', 'ctrl'); await page.sleep(80); assert.deepEqual(await seen(), light, 'one step of Undo'); await page.click('#theme [data-do=close]');
  await page.click('#btnSave'); await page.click('#saveNote'); await page.type('look'); await page.click('#saveOk'); await page.until('!document.querySelector("#dlgSave").open', 'the save'); await page.click('#btnMode'); await page.sleep(150); assert.deepEqual((({ bg, card, title }) => [bg, card, title])(await seen()), [light.bg, light.card, light.title], 'View');
  const file = path.join(work, 'look.html'); fs.writeFileSync(file, await (await fetch(`${base}/_dash/download?id=${id}&as=html`, { headers: as(ADMIN) })).text());
  const r = await post('/_dash/draft', { id, n: 2 }); let ph = ''; for (let i = 0; i < 400 && !['san-sang', 'loi'].includes(ph); i++) { await page.sleep(100); ph = ((await (await fetch(base + '/_status', { headers: as(ADMIN) })).json())[r.report + '-preview'] || {}).phase || ''; } assert.equal(ph, 'san-sang');
  for (const mode of ['light', 'dark']) {
    const want = mode === 'light' ? light : dark; await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: mode }] });
    await page.goto(require('node:url').pathToFileURL(file).href); await page.until('document.querySelector("#grid .bd svg")', 'the file'); const a = await seen(); assert.deepEqual([a.bg, a.card, a.title], [want.bg, want.card, want.title], mode + ' .html follows the reader'); await shot('look-file-' + mode);
    await page.goto(`${base}/r/${r.report}-preview`); page.inside(true); await page.until('document.querySelectorAll("svg.vz [data-k]").length>3', 'the report'); await page.sleep(200); const b = await seen(); assert.deepEqual([b.bg, b.card], [want.bg, want.card], mode + ' report'); assert.equal(await page.js('getComputedStyle(document.querySelector("svg.vz .vz-ink")||document.querySelector(".blk h3")).' + 'color'), want.title, mode + ' words of the report'); await shot('look-report-' + mode); page.inside(false);
  }
  await page.send('Emulation.setEmulatedMedia', { features: [] });
});

it('large text cuts nothing off: the letters are larger, and the chart stays inside its card', async () => {
  await start(); const size = () => page.js(`(()=>{const o={};for(const id of ['Mix','Shops','Split']){const b=document.querySelector('#grid>.blk[data-id="'+id+'"]'),bd=b.querySelector('.bd').getBoundingClientRect(),s=b.querySelector('.bd svg').getBoundingClientRect(),t=b.querySelector('.bd svg text,.bd .legend').getBoundingClientRect();o[id]={in:s.right<=bd.right+1&&s.bottom<=bd.bottom+1&&s.left>=bd.left-1,tall:t.height,wide:s.width}}return o})()`);
  const plain = await size(); await page.click(radio('text', 'large')); await page.sleep(150); const big = await size(); await page.click(radio('text', 'small')); await page.sleep(150); const small = await size();
  for (const k of ['Mix', 'Shops', 'Split']) { assert.ok(big[k].in && small[k].in, k + ' ' + JSON.stringify([big[k], small[k]])); assert.ok(big[k].tall > plain[k].tall * 1.1 && small[k].tall < plain[k].tall, k + ' ' + JSON.stringify([plain[k], big[k], small[k]])); }
  assert.ok(Math.abs(big.Split.wide - plain.Split.wide) < 12, 'a chart is as wide as before');
});

it('the image of a table is the same with every size of text: each cell in its place and none cut off', async () => {
  const id = await save([block('Rows', 'table', 8, 0, 0, { view: { model: MID, modelName: 'Orders', state: { mark: 'text', labels: false, fit: 'width', totals: false, an: [], locals: [], sh: { cols: [], rows: [pill('a', 'c:region')], filters: [], color: [], size: [], label: [pill('b', 'c:sales', 'sum')], tooltip: [], detail: [] } } } })]);
  await open(id); await page.until('document.querySelector("#grid .vz-xt td")', 'the table'); await page.click('#btnTheme');
  // Letters end on whole pixels, so a row can be a pixel higher or lower; a size that was not taken back would be 50 and more.
  const image = () => page.js("window.DixiPng.draw(document.querySelector('#grid .dxb-c'),{title:'Rows'}).then(c=>[c.width,c.height])"), plain = await image();
  for (const t of ['large', 'small']) { await page.click(radio('text', t)); await page.sleep(100); const now = await image(); for (const i of [0, 1]) assert.ok(Math.abs(now[i] - plain[i]) <= 12, t + ' ' + JSON.stringify([plain, now])); }
});

it('on a narrow window it is a sheet at the bottom, and the button is in reach on a phone', async () => {
  await start(894, 900); const p = await page.box('#theme'); assert.ok(p.w >= 870 && p.y > 400 && Math.abs(p.y + p.h - 900) < 2, JSON.stringify(p)); await page.click(radio('colors', 'earth')); assert.equal((await theme()).colors, 'earth'); await shot('theme-894');
  await page.click('#theme [data-do=close]'); await page.size(390, 844); await page.sleep(200); const b = await page.box('#btnTheme'); assert.ok(b.x >= 0 && b.x + b.w <= 390, JSON.stringify(b)); assert.equal(await page.js('document.documentElement.scrollWidth<=innerWidth'), true);
});

it('the bar fits its window at every width: nothing is cut off, also with unsaved work, wide letters and a wide logo', async () => {
  await start(901, 800); await page.click('#theme [data-do=close]'); await page.js("(()=>{const n=document.querySelector('#dashName');n.value='A dashboard with a rather long name';n.dispatchEvent(new Event('input',{bubbles:true}))})()");
  // The letters of Linux are wider than those of Windows, and a logo can be 180 pixels: then a second row, and the panel starts below it.
  for (const css of ['', '.bar{letter-spacing:.6px}', '.bar{letter-spacing:1px}.bar .brand{width:180px}']) for (const w of [901, 940, 1000, 1024, 1100, 1180, 1239, 1241, 1280, 1366]) {
    await page.js(`(()=>{const s=document.querySelector('#wideLetters')||document.head.appendChild(Object.assign(document.createElement('style'),{id:'wideLetters'}));s.textContent=${JSON.stringify(css)}})()`);
    await page.size(w, 800); await page.sleep(60); const r = await page.js("(()=>{const d=document.documentElement,all=[...document.querySelectorAll('.bar .btn,#dashName')].filter(e=>e.offsetWidth).map(e=>e.getBoundingClientRect()).sort((a,b)=>Math.round((a.top-b.top)/20)||a.left-b.left);return {wide:d.scrollWidth-d.clientWidth,right:d.clientWidth-Math.max(...all.map(b=>b.right)),over:all.some((b,i)=>i&&b.top<all[i-1].bottom&&b.left<all[i-1].right),name:document.querySelector('#dashName').offsetWidth}})()");
    assert.ok(r.wide <= 0 && r.right >= 0 && !r.over && r.name >= 90, w + ' ' + css + ' ' + JSON.stringify(r));
  }
  await page.size(901, 800); await page.click('#btnTheme'); await page.sleep(80); const bar = await page.box('.bar'), panel = await page.box('#theme');
  assert.ok(bar.h > 60 && Math.abs(panel.y - bar.h) < 1.5, JSON.stringify([bar, panel])); await shot('bar-two-rows');
});

it('company: without a brand color it cannot be chosen and says where to set one; with one the charts take it, and a shade that is changed is named', async () => {
  await start(); assert.equal(await page.js(`document.querySelector('${radio('colors', 'company')}').disabled`), true); assert.match(await page.js('document.querySelector("#theme [data-note]").innerText'), /Settings → Branding/); assert.equal(await page.js(`document.querySelector('${radio('look', 'company')}').disabled`), true);
  await post('/_branding', { color: '#1f7ae0' }); try {
    await start(); await page.click(radio('colors', 'company')); await page.sleep(80); assert.match(await bd('Shops'), /#1f7ae0/); assert.equal((await page.js(pageCss))[0], '#1f7ae0'); assert.equal(await page.js('document.querySelector("#theme [data-note]").innerText'), ''); await shot('theme-company');
    await post('/_branding', { color: '#ffee00' }); await start(); await page.click(radio('colors', 'company')); await page.sleep(80); assert.match(await page.js('document.querySelector("#theme [data-note]").innerText'), /hard to see on a light card/); assert.doesNotMatch(await bd('Shops'), /#ffee00/);
    await post('/_branding/design', { text: FILE }); await start(); assert.match(await page.js('document.querySelector("#theme .fmt-looks label:last-child").innerText'), /Your design/); await page.click(radio('look', 'company')); await page.sleep(80);
    const g = await page.js(GROUND); assert.deepEqual([g.bg, g.card, g.title], ['rgb(240, 247, 244)', 'rgb(255, 255, 255)', 'rgb(16, 42, 34)'], 'the colors of DESIGN.md'); assert.match(await bd('Shops'), /#0b6e4f/); await shot('look-company');
  } finally { await post('/_branding/design', { remove: true }); await post('/_branding', { color: '' }); }
});

it('row-level security: a person limited to North and Riverside never sees another region in any theme', async () => {
  const id = await save([live('Shops', 6, 0, 0, 'bar'), live('Split', 6, 6, 0, 'bar', { color: [pill('c', 'c:region')] })], {}, MATE), mate = await browser.page({ headers: as(MATE) });
  try {
    await mate.motion(false); await open(id, 1440, 900, mate); await ready(mate); await mate.click('#btnTheme');
    for (const c of ['ocean', 'earth', 'sunset', 'safe']) { await mate.click(radio('colors', c)); await mate.sleep(60); const h = await mate.js('document.documentElement.outerHTML'); assert.match(h, /Riverside/); assert.doesNotMatch(h, /Quayside/); }
    assert.deepEqual(mate.errors, []);
  } finally { await mate.close(); }
});
