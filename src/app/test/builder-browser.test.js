// The Dashboard Builder in a real browser: resizing, moving, undo, the toolbar and the keyboard, with a mouse and keys as a person uses them.
// Skipped on a computer without Chrome or Edge. SHOTS=<folder> also writes pictures.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { launch } = require('./lib/browser.js');

const APP = path.join(__dirname, '..'), SECRET = 'test-proxy-secret-builder-' + process.pid, ADMIN = 'admin@example.com';
const HEAD = { 'x-dixi-proxy-secret': SECRET, 'x-remote-user': ADMIN };
let base = '', child = null, work = '', logs = '', browser = null, page = null, live = '';

async function post(p, body) {
  const r = await fetch(base + p, { method: 'POST', headers: { ...HEAD, 'content-type': 'application/json' }, body: JSON.stringify(body) }), text = await r.text();
  assert.equal(r.status, 200, p + ' ' + text); return JSON.parse(text);
}
/** A dashboard on the server, by its blocks: 'header:12', 'kpi:3:144' … */
const block = (s, i) => { const [chart, w, h] = s.split(':'); return { id: 'b' + (i + 1), chart, title: chart + ' ' + (i + 1), w: +w, h: +h || 200, meta: { metric: 'Metric ' + (i + 1) } }; };
const save = async (name, blocks) => (await post('/_dash/save', { id: '', note: 'test', spec: { format: 'dixi-dashboard', version: 1, name, blocks: blocks.map((b, i) => (typeof b === 'string' ? block(b, i) : b)) } })).id;

test.before(async () => {
  browser = await launch(); if (!browser) return;
  const port = await require('./lib/port.js').freePort(); base = `http://127.0.0.1:${port}`; work = fs.mkdtempSync(path.join(os.tmpdir(), 'dixi-builder-'));
  const env = { ...process.env, PORT: String(port), DIXI_BIND: '127.0.0.1', WORK_DIR: work, DATA_DIR: path.join(work, '_data'), DIXI_PROXY_SECRET: SECRET, ADMIN_EMAILS: ADMIN, DIXI_SECRET_KEY: 'k'.repeat(44), DIXI_EXPLORE_PER_MIN: '900', NODE_ENV: 'test' };
  child = spawn(process.execPath, ['-r', './dixi-auth.js', 'server.js'], { cwd: APP, env, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.on('data', (b) => { logs += b; }); child.stderr.on('data', (b) => { logs += b; });
  for (let i = 0; ; i++) {
    try { if ((await fetch(base + '/healthz')).ok) break; } catch { /* not up yet */ }
    if (child.exitCode !== null || i > 600) throw new Error('Dixi did not start:\n' + logs.slice(-3000));
    await new Promise((r) => setTimeout(r, 100));
  }
  const rows = [['shop', 'amount'], ['Alder', 120], ['Birch', 80], ['Cedar', 40]];
  await post('/_datasets/save', { isNew: true, code: 'sales', name: 'sales', mode: 'replace', columns: [{ name: 'shop', type: 'STRING' }, { name: 'amount', type: 'NUMBER' }] });
  const c = await post('/_datasets/check', { code: 'sales', fileName: 'sales.csv', b64: Buffer.from(rows.map((r) => r.join(',')).join('\n') + '\n').toString('base64') }); await post('/_datasets/commit', { token: c.token });
  const model = (await post('/_models/save', { model: { name: 'Sales', source: { conn: 'dixi', kind: 'table', schema: 'main', table: 'sales' } } })).model.id;
  const view = { model, modelName: 'Sales', state: { mark: 'bar', labels: false, fit: 'width', totals: false, an: [], locals: [], sh: { cols: [{ id: 'a', f: 'c:amount', agg: 'sum' }], rows: [{ id: 'b', f: 'c:shop' }], filters: [], color: [], size: [], label: [], tooltip: [], detail: [] } } };
  live = await save('Live', Array.from({ length: 12 }, (_, i) => ({ id: 'b' + (i + 1), chart: 'bar', title: 'Chart ' + (i + 1), w: 4, h: 240, meta: {}, view })));
  page = await browser.page({ headers: HEAD }); await page.motion(false);
});
test.after(async () => {
  if (page) await page.close(); if (browser) await browser.close();
  if (child) child.kill(); if (work) try { fs.rmSync(work, { recursive: true, force: true }); } catch { /* Windows lets go of it later */ }
});

const it = (name, fn) => test(name, async (t) => { if (!browser) return t.skip('no Chrome or Edge on this computer'); page.errors.length = page.dialogs.length = 0; await fn(t); assert.deepEqual(page.errors, []); });
async function open(id, width = 1440, height = 900) {
  await page.size(width, height); await page.goto(`${base}/builder/?id=${id}`); await page.js('localStorage.clear()');
  await page.until('document.querySelector("#grid .blk")', 'the blocks');
}
/** The blocks as a person sees them, in reading order: title, columns wide, left, top, width, height. */
const seen = () => page.js(`(()=>{const g=document.querySelector('#grid'),G=g.getBoundingClientRect(),c=(G.width+12)/12;return [...g.querySelectorAll(':scope>.blk')].map(e=>{const r=e.getBoundingClientRect();return {t:e.querySelector('.ttl').value,w:Math.round((r.width+12)/c),x:Math.round(r.left-G.left),col:Math.round((r.left-G.left)/c),y:Math.round(r.top-G.top),pw:Math.round(r.width),h:Math.round(r.height)}})})()`);
const names = async () => (await seen()).map((b) => b.t);
const nth = (i) => `#grid>.blk:nth-of-type(${i})`;
const shot = async (name) => { if (process.env.SHOTS) { fs.mkdirSync(process.env.SHOTS, { recursive: true }); await page.png(path.join(process.env.SHOTS, name + '.png')); } };

for (const width of [1440, 1280, 1130, 894]) it(`at ${width} px a chart is resized with the mouse and the picture follows`, async () => {
  const id = await save('Resize', ['header:12:80', 'bar:4', 'line:4', 'donut:4']); await open(id, width);
  const was = (await seen())[1]; assert.equal(was.w, 4);
  const h = await page.box(nth(2) + ' .rs-se'), step = (was.pw + 12) / 4;
  await page.drag({ x: h.x + 8, y: h.y + 8 }, { x: h.x + 8 + 2 * step, y: h.y + 48 }); await page.sleep(350);
  const now = (await seen())[1]; assert.equal(now.w, 6); assert.equal(now.h, was.h + 40); await shot('resized-' + width);
});

it('on a narrow window no control changes a width that is not seen', async () => {
  const id = await save('Narrow', ['header:12:80', 'bar:4', 'line:4', 'donut:4']); await open(id, 620);
  assert.match(await page.js('document.querySelector("#main").innerText'), /Widths are edited on a wider window/);
  await page.move(100, 300); assert.equal(await page.js('[...document.querySelectorAll(".rs,[data-wm],[data-width],[data-fill]")].filter(e=>e.offsetWidth).length'), 0);
  await page.js('document.querySelector("#btnMode").click()'); await page.size(894, 900); await page.sleep(300);
  assert.equal(await page.js('getComputedStyle(document.querySelector("#grid")).gridTemplateColumns.split(" ").length'), 6, 'View still reflows for a tablet');
});

it('a format and the theme stay through Duplicate, Undo, a save and opening it again', async () => {
  const STYLE = { line: { value: 300000, label: 'Goal' }, labels: 'on', color: '#1a9ab8' }, THEME = { colors: 'safe', text: 'large' };
  const bar = { id: 'b1', chart: 'bar', title: 'Styled', w: 6, h: 280, meta: {}, style: STYLE }, kpi = { id: 'k1', chart: 'kpi', title: 'Plain', w: 3, h: 160, meta: {} };
  const id = (await post('/_dash/save', { id: '', note: 'x', spec: { format: 'dixi-dashboard', version: 1, name: 'Styled', theme: THEME, blocks: [bar, kpi] } })).id;
  const looks = (s) => [s.theme, ...s.blocks.map((b) => [b.title, b.style])], spec = () => page.js("JSON.parse(localStorage.getItem('dixi-builder-draft:'+new URLSearchParams(location.search).get('id'))).spec");
  await open(id); await page.move(300, 200); await page.click(nth(1) + ' [data-dup]'); await page.sleep(250);
  const two = looks(await spec()); assert.deepEqual(two[0], THEME); assert.deepEqual(two.slice(1).filter((b) => b[0] !== 'Plain').map((b) => b[1]), [STYLE, STYLE]);
  await page.js('document.activeElement.blur()'); await page.key('z', 'ctrl'); await page.sleep(250); assert.deepEqual(looks(await spec()), [THEME, ['Styled', STYLE], ['Plain', undefined]]);
  await page.key('y', 'ctrl'); await saveIt(); await open(id); await page.move(300, 200); await page.click(nth(1) + ' [data-dup]'); await page.sleep(250);
  assert.deepEqual(looks(await spec()).slice(1).filter((b) => b[0] !== 'Plain').map((b) => b[1]), [STYLE, STYLE, STYLE], 'after opening it again');
});

it('Ctrl+Z brings back a removed chart with its title, notes and size, without a question first', async () => {
  const id = await save('Undo', ['header:12:80', 'bar:5:320', 'line:4', 'donut:3']); await open(id);
  const was = await seen(), spec = () => page.js("JSON.parse(localStorage.getItem('dixi-builder-draft:'+new URLSearchParams(location.search).get('id'))).spec.blocks");
  await page.move(300, 300); await page.click(nth(2) + ' [data-del]'); await page.sleep(250);
  assert.deepEqual(await names(), ['header 1', 'line 3', 'donut 4']); assert.deepEqual(page.dialogs, []);
  assert.match(await page.js('document.querySelector("#toast.on").innerText'), /Removed "bar 2"\..*Undo/s); await shot('removed');
  await page.js('document.activeElement.blur()'); await page.key('z', 'ctrl'); await page.sleep(250);
  assert.deepEqual(await seen(), was); assert.equal((await spec())[1].meta.metric, 'Metric 2');
  await page.key('z', 'ctrl', 'shift'); assert.equal((await names()).length, 3); await page.key('z', 'ctrl'); await page.key('y', 'ctrl'); assert.equal((await names()).length, 3);
  await page.click('#btnUndo'); await page.sleep(250); assert.deepEqual(await seen(), was);
  await page.click(nth(2) + ' [data-del]'); await page.click('#toast button'); await page.sleep(250); assert.deepEqual(await seen(), was);
});

it('typing in one field is one step, and in the field the browser has its own undo', async () => {
  const id = await save('Typing', ['header:12:80', 'bar:6', 'line:6']); await open(id);
  await page.click(nth(2) + ' .ttl'); await page.key('a', 'ctrl'); for (const c of 'Sales') await page.key(c);
  assert.equal((await names())[1], 'Sales'); await page.js('document.activeElement.blur()');
  await page.key('z', 'ctrl'); assert.equal((await names())[1], 'bar 2'); assert.equal(await page.js('document.querySelector("#btnUndo").disabled'), true);
  await page.key('y', 'ctrl'); assert.equal((await names())[1], 'Sales');
  await page.click(nth(3) + ' .ttl'); await page.key('z', 'ctrl'); assert.equal((await names())[1], 'Sales', 'Ctrl+Z in a field is not the undo of the page');
});

it('at least 50 steps can be taken back', async () => {
  const id = await save('Many', ['header:12:80', 'bar:6:200', 'line:6:200']); await open(id);
  const drag = async (dy) => { const h = await page.box(nth(2) + ' .rs-s'), a = { x: h.x + h.w / 2, y: h.y + 5 }; await page.drag(a, { x: a.x, y: a.y + dy }, { steps: 1 }); await page.sleep(160); };
  for (let i = 0; i < 55; i++) await drag(i % 2 ? -24 : 24);
  assert.equal((await seen())[1].h, 224); for (let i = 0; i < 55; i++) await page.key('z', 'ctrl');
  assert.equal((await seen())[1].h, 200); assert.equal(await page.js('document.querySelector("#btnUndo").disabled'), true);
});

/** The grip of a block, and a point in its header that is neither the title nor a button. */
const grip = async (i) => { const k = await page.box(nth(i) + ' .grip'); return { x: k.x + k.w / 2, y: k.y + k.h / 2 }; };
const header = async (i) => { const k = await page.box(nth(i) + ' .kind'), h = await page.box(nth(i) + ' .hd'); return { x: k.x + k.w / 2, y: h.y + h.h - 3 }; };
const spot = async (i, fx, fy = 0.6) => { const b = await page.box(nth(i)); return { x: b.x + b.w * fx, y: b.y + b.h * fy }; };

const touch = (type, at) => page.send('Input.dispatchTouchEvent', { type, touchPoints: at ? [{ x: at.x, y: at.y, id: 1 }] : [] });
const touching = (on) => page.send('Emulation.setTouchEmulationEnabled', { enabled: on });
/** Big number, Difference bars and Columns: 11 columns, so an order alone can never put one below another. */
const EXAMPLE = ['kpi:2:144', 'variance:6:280', 'bar:3:312'];
const saveIt = async () => { await page.click('#btnSave'); await page.click('#saveNote'); await page.type('moved'); await page.click('#saveOk'); await page.until('!document.querySelector("#dlgSave").open', 'the save'); };
/** Where the blocks stand, by title: column, top, width in columns, height. */
const at = async () => Object.fromEntries((await seen()).map((b) => [b.t, [b.col, b.y, b.w, b.h]]));

for (const width of [1534, 1130, 894]) for (const by of ['mouse', 'finger']) it(`at ${width} px a chart dropped below another one with a ${by} stays there, after saving and in every view`, async () => {
  const id = await save('Example', EXAMPLE); await open(id, width); const was = await at();
  assert.deepEqual(was, { 'kpi 1': [0, 0, 2, 144], 'variance 2': [2, 0, 6, 280], 'bar 3': [8, 0, 3, 312] });
  const from = await grip(1), under = await page.box(nth(2)), to = { x: from.x + under.x - (await page.box(nth(1))).x, y: from.y + 312 };
  if (by === 'mouse') await page.drag(from, to, { hold: true }); else { await touching(true); await touch('touchStart', from); for (let i = 1; i <= 8; i++) { await touch('touchMove', { x: from.x + (to.x - from.x) * i / 8, y: from.y + (to.y - from.y) * i / 8 }); await page.sleep(16); } }
  await page.sleep(250); const o = await page.box('.blk.drag'); assert.deepEqual([o.x, o.y, o.h].map(Math.round), [under.x, under.y + 292, 144].map(Math.round), 'the outline is the place where it lands');
  await shot(`example-held-${width}-${by}`);
  if (by === 'mouse') await page.mouse('mouseReleased', to.x, to.y, { button: 'left' }); else { await touch('touchEnd'); await touching(false); }
  await page.sleep(200); const now = { 'kpi 1': [2, 292, 2, 144], 'variance 2': [2, 0, 6, 280], 'bar 3': [8, 0, 3, 312] }; assert.deepEqual(await at(), now); await shot(`example-${width}-${by}`);
  await saveIt(); await open(id, width); assert.deepEqual(await at(), now, 'opened again'); assert.match(await page.js('document.querySelector("#status").textContent'), /^v2/);
  await page.click('#btnMode'); await page.sleep(150); if (width >= 1200) assert.deepEqual(await at(), now, 'View'); else assert.deepEqual(await names(), ['variance 2', 'bar 3', 'kpi 1'], 'reflowed: by y, then x');
});

for (const width of [1534, 1130, 894]) it(`at ${width} px a chart can be dropped below any chart, in any free place and in a new last row`, async () => {
  const id = await save('Anywhere', ['header:12:80', 'bar:4:280', 'line:4:320', 'table:6:240', 'kpi:3:144']); await open(id, width);
  const step = (await page.box(nth(1))).w / 12, put = async (title, col, y) => {
    const i = (await names()).indexOf(title) + 1, b = await page.box(nth(i)), g = await grip(i), G = await page.box('#grid'); await page.drag(g, { x: g.x + G.x + col * (step + 1) - b.x, y: g.y + G.y + y - b.y }); await page.sleep(180); return (await at())[title];
  };
  const was = await at(); assert.deepEqual(was['kpi 5'], [6, 424, 3, 144]);
  assert.deepEqual(await put('kpi 5', 8, 95), [8, 92, 3, 144], 'the free place at the end of the row');
  assert.deepEqual(await put('kpi 5', 0, 390), [0, 384, 3, 144], 'below Bar, which is lower than the chart beside it'); assert.deepEqual((await at())['line 3'], was['line 3']);
  assert.deepEqual(await put('kpi 5', 5, 440), [5, 424, 3, 144], 'below Line'); const t = (await at())['table 4'];
  assert.deepEqual(await put('kpi 5', 0, t[1] + t[3] + 40), [0, 676, 3, 144], 'a new last row');
  await page.key('z', 'ctrl'); await page.key('z', 'ctrl'); await page.key('z', 'ctrl'); await page.key('z', 'ctrl'); await page.sleep(180); assert.deepEqual(await at(), was, 'four steps back');
});

for (const width of [1534, 1130, 894]) it(`at ${width} px the chart in the way moves down, the others stay, and one Ctrl+Z puts every block back`, async () => {
  const id = await save('Room', ['header:12:80', 'bar:6:280', 'line:6:280', 'donut:6:280', 'table:6:280']); await open(id, width); const was = await at(), g = await grip(4), to = await grip(2);
  await page.drag(g, { x: to.x + 4, y: to.y + 4 }, { hold: true }); await page.sleep(220); const held = await at();
  await page.mouse('mouseReleased', to.x + 4, to.y + 4, { button: 'left' }); await page.sleep(200); const now = await at();
  assert.deepEqual(now, { 'header 1': [0, 0, 12, 80], 'donut 4': [0, 92, 6, 280], 'line 3': [6, 92, 6, 280], 'bar 2': [0, 384, 6, 280], 'table 5': [6, 384, 6, 280] }); assert.deepEqual(held, now, 'they make room while the block is held');
  await page.js('document.activeElement.blur()'); await page.key('z', 'ctrl'); await page.sleep(200); assert.deepEqual(await at(), was);
  assert.equal(await page.js('document.querySelector("#btnUndo").disabled'), true, 'one step');
});

it('Add chart, Duplicate, Remove, Fill row, the widths, pages and the keys never lay one block over another', async () => {
  const id = await save('Actions', ['header:12:80', 'filter:3:80', 'table:12:240', 'kpi:3:144', 'bar:6:280', 'line:3:400', 'donut:5:240']); await open(id);
  const over = () => page.js(`(()=>{const r=[...document.querySelectorAll('#grid>.blk')].map(e=>[e.querySelector('.ttl').value,e.getBoundingClientRect()]),out=[];
    r.forEach(([a,p],i)=>r.slice(i+1).forEach(([b,q])=>{if(p.left<q.right-1&&q.left<p.right-1&&p.top<q.bottom-1&&q.top<p.bottom-1)out.push(a+' / '+b)}));return out})()`);
  let seed = 7; const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor(seed / 2147483648 * n); }, press = (i, sel) => page.js(`document.querySelector('${nth(i)} ${sel}').click()`);
  const add = async (type) => { await page.js("document.querySelector('#btnAdd').click()"); await page.js(`document.querySelector('[data-add="${type}"]').click()`); await page.js("document.querySelectorAll('.meta [data-info]').forEach(e=>e.click())"); };
  await add('filter'); const f = (await seen()).filter((b) => b.h === 80 && b.w === 3); assert.equal(f.length, 2); assert.equal(f[0].y, f[1].y, 'a filter goes beside the other filters');
  for (let n = 0; n < 60; n++) {
    const all = await seen(), i = 1 + rnd(all.length), what = rnd(all.length > 11 ? 7 : 9), key = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'][rnd(4)];
    await page.js(`document.querySelector('${nth(i)}').focus({preventScroll:true})`);
    if (what < 3) await page.key(key); else if (what < 4) await page.key(key, 'shift'); else if (what < 5) await press(i, '[data-width="' + [3, 4, 6, 8, 12][rnd(5)] + '"]');
    else if (what < 6) await page.js(`(e=>e.disabled||e.click())(document.querySelector('${nth(i)} [data-fill]'))`); else if (what < 7) { if (all.length > 4) await press(i, '[data-del]'); } else if (what < 8) await press(i, '[data-dup]'); else await add(['bar', 'kpi', 'note'][rnd(3)]);
    await page.sleep(20); assert.deepEqual(await over(), [], `step ${n}: ${what} ${key} on ${all[i - 1].t}`);
  }
  const was = await at(); await page.js("document.querySelector('[data-pg=add]').click()"); await page.key('Enter'); await add('bar'); assert.deepEqual(await over(), []); await page.js("document.querySelector('[data-pg=del]').click()"); await page.sleep(60);
  assert.deepEqual(await over(), []); const now = await at(); for (const t of Object.keys(was)) if (t) assert.deepEqual(now[t], was[t], `${t}: the first page did not change`);
});

it('in a narrow window a line shows above or below which chart a block goes', async () => {
  const id = await save('NarrowMove', ['header:12:80', 'bar:4', 'line:4', 'donut:4']); await open(id, 390, 1000);
  await page.drag(await grip(2), await spot(3, 0.5, 0.8), { hold: true }); await page.sleep(80); const l = await page.box('.dline'), o = await page.box(nth(3)); assert.ok(l.h === 4 && l.y > o.y + o.h && l.y < o.y + o.h + 12);
  const p = await spot(3, 0.5, 0.8); await page.mouse('mouseReleased', p.x, p.y, { button: 'left' }); await page.sleep(120); assert.deepEqual(await names(), ['header 1', 'line 3', 'bar 2', 'donut 4']);
  await page.size(1440, 900); await page.sleep(300); assert.deepEqual((await seen()).map((b) => b.col), [0, 0, 4, 8]);
});

it('dragging over the words of a chart selects nothing, and a field can still be selected', async () => {
  const id = await save('Words', ['header:12:80', 'table:12:320']); await open(id);
  const a = await spot(2, 0.05, 0.3), z = await spot(2, 0.9, 0.9); await page.drag(a, z); assert.equal(await page.js('String(getSelection())'), '');
  await page.click(nth(2) + ' .ttl'); await page.key('a', 'ctrl'); assert.equal(await page.js('(e=>e.value.slice(e.selectionStart,e.selectionEnd))(document.activeElement)'), 'table 2');
  await page.click('#btnMode'); await page.sleep(100); assert.notEqual(await page.js(`getComputedStyle(document.querySelector('${nth(2)} .bd')).userSelect`), 'none', 'in View the words can be copied');
});

it('Esc puts a moved block back, a click or 3 px move nothing, and the title stays a field', async () => {
  const id = await save('Esc', ['header:12:80', 'bar:4', 'line:4', 'donut:4']); await open(id); const was = await names();
  await page.drag(await header(2), await spot(4, 0.9), { hold: true }); await page.key('Escape'); const p = await spot(4, 0.9); await page.mouse('mouseReleased', p.x, p.y, { button: 'left' });
  assert.deepEqual(await names(), was); const h = await header(2); await page.drag(h, { x: h.x + 3, y: h.y }); assert.deepEqual(await names(), was);
  const t = await page.box(nth(2) + ' .ttl'); await page.drag({ x: t.x + 6, y: t.y + 8 }, await spot(4, 0.9)); assert.deepEqual(await names(), was);
  assert.equal(await page.js('document.querySelector("#btnUndo").disabled'), true); const g = await page.box('.grip'); assert.ok(g.w >= 24 && g.h >= 24);
});

it('a finger moves a block after a long press, and scrolls without one', async () => {
  const id = await save('Touch', ['header:12:80', 'bar:4', 'line:4', 'donut:4', 'table:12:900']); await open(id); const was = await names();
  await touching(true);
  const swipe = async (a, b, hold) => { await touch('touchStart', a); await page.sleep(hold); for (let i = 1; i <= 8; i++) { await touch('touchMove', { x: a.x + (b.x - a.x) * i / 8, y: a.y + (b.y - a.y) * i / 8 }); await page.sleep(16); } await touch('touchEnd'); await page.sleep(120); };
  try {
    const h = await header(3); await swipe(h, { x: h.x, y: h.y - 150 }, 0); assert.deepEqual(await names(), was); assert.ok(await page.js('scrollY') > 50, 'the page scrolled');
    await page.sleep(900); /* the page glides on after a swipe, and a touch then only stops it */ await page.js('scrollTo(0,0)');
    await swipe(await header(2), await spot(4, 0.8, 0.95), 500); assert.deepEqual(await names(), ['header 1', 'line 3', 'donut 4', 'bar 2', 'table 5']);
  } finally { await touching(false); }
});

it('the page scrolls while a block is held near its edge', async () => {
  const id = await save('Long', ['header:12:80', 'bar:12:600', 'line:12:600', 'donut:12:600']); await open(id);
  await page.drag(await header(2), { x: 700, y: 890 }, { hold: true }); await page.until('scrollY + innerHeight > document.documentElement.scrollHeight - 40', 'the end of the page');
  await page.mouse('mouseReleased', 700, 890, { button: 'left' }); await page.sleep(100); assert.equal((await names())[1], 'line 3');
});

it('the other blocks glide to their new places, unless the person asked for less motion', async () => {
  const id = await save('Glide', ['header:12:80', 'bar:4', 'line:4', 'donut:4']); await open(id);
  await page.js('window.GL=0;Element.prototype.animate=(f=>function(...a){window.GL++;return f.apply(this,a)})(Element.prototype.animate)');
  await page.drag(await header(2), await spot(4, 0.8)); await page.sleep(80); assert.equal(await page.js('GL'), 0);
  await page.motion(true); await page.drag(await header(2), await spot(4, 0.8)); await page.sleep(80); assert.ok(await page.js('GL') >= 3); await page.motion(false);
});

/** How many of the 12 columns each row on the screen fills. */
const filled = async () => { const by = new Map(); for (const b of await seen()) by.set(b.y, (by.get(b.y) || 0) + b.w); return [...by.values()]; };

for (const width of [1440, 1280, 1130, 894]) it(`at ${width} px a 12-column chart dropped on a row of small cards leaves no hole`, async () => {
  const tpl = require('../builder/templates/budget-actual.json').blocks.map((b, i) => ({ id: 'b' + (i + 1), chart: b.chart, title: b.title || b.chart + i, w: b.w, h: b.h, meta: {} }));
  tpl.push(block('table:12:240', tpl.length)); const id = await save('Budget', tpl); await open(id, width);
  const was = await filled(), last = tpl.length, at = tpl.findIndex((b) => b.chart === 'filter') + 1; assert.ok(was.every((n) => n === 12));
  await page.js(`document.querySelector('${nth(last)}').scrollIntoView({block:'end'})`);
  // the filters are above the window now: hold the chart at the top edge until they are back
  const card = (await seen())[at]; await page.drag(await grip(last), { x: width * 0.6, y: (await page.box('.bar')).h + 10 }, { hold: true }); await page.until('scrollY === 0', 'the top of the page');
  const G = await page.box('#grid'), p = (f) => ({ x: G.x + 30, y: G.y + card.y + card.h * f + 20 });
  for (const f of [0.2, 0.8]) {
    await page.move(p(f).x, p(f).y, { button: 'left', buttons: 1 }); await page.sleep(220); assert.deepEqual(await filled(), was.map(() => 12), f < 0.5 ? 'above the cards' : 'below them');
    const o = await page.box('.blk.drag'); assert.equal(Math.round(o.w), Math.round(G.w), 'the outline lies across the page'); if (f > 0.5) await shot('no-hole-' + width);
  }
  await page.mouse('mouseReleased', p(0.8).x, p(0.8).y, { button: 'left' }); await page.sleep(120);
  assert.deepEqual(await filled(), was.map(() => 12)); const now = await seen(); assert.equal(now.findIndex((b) => b.t === tpl[last - 1].title), at - 1 + tpl.filter((b) => b.chart === 'filter').length);
});

it('Fill row spreads a row over the 12 columns, only when asked', async () => {
  const id = await save('Fill', ['header:12:80', 'bar:3', 'line:3', 'donut:3', 'table:12:240']); await open(id);
  await page.move(100, 300); assert.deepEqual((await seen()).map((b) => b.w), [12, 3, 3, 3, 12]);
  assert.equal(await page.js(`document.querySelector('${nth(1)} [data-fill]').disabled`), true, 'a full row has nothing to fill');
  await page.click(nth(2) + ' [data-fill]'); await page.sleep(80); assert.deepEqual((await seen()).map((b) => b.w), [12, 4, 4, 4, 12]);
});

const width = async (i, w) => { await page.click(nth(i) + ' [data-wm]'); await page.click(nth(i) + ` [data-width="${w}"]`); await page.sleep(80); };

for (const wide of [1440, 894]) it(`at ${wide} px every width in the menu changes the picture, and the toolbar covers neither the title nor ⓘ`, async () => {
  const id = await save('Widths', ['header:12:80', 'bar:3:240', 'line:3:240', 'donut:3:240', 'kpi:3:240']); await open(id, wide);
  for (const i of [1, 2, 3, 4, 5]) {
    const g = await grip(i); await page.move(g.x, g.y); await page.sleep(160); const c = await page.box(nth(i) + ' .ctl'), t = await page.box(nth(i) + ' .ttl'), n = await page.box(nth(i) + ' .info');
    for (const x of [t, n]) assert.ok(c.y + c.h <= x.y || c.y >= x.y + x.h, 'chart ' + i); assert.ok(c.x >= 0 && c.x + c.w <= wide, 'inside the window');
    assert.equal(await page.js(`getComputedStyle(document.querySelector('${nth(i)} .ctl')).opacity`), '1'); if (i === 5) await shot('toolbar-' + wide);
  }
  for (const w of [12, 8, 6, 4, 3]) { await width(5, w); assert.equal((await seen())[4].w, w); }
});

it('the toolbar stays under the pointer: two quick clicks on one control do the same thing twice', async () => {
  const id = await save('Twice', ['header:12:80', 'bar:4:240', 'line:4:240', 'donut:4:240']); await open(id);
  const under = (p) => page.js(`(()=>{const e=document.elementFromPoint(${p.x},${p.y}).closest('button');return e&&JSON.stringify(e.dataset)+e.closest('.blk').dataset.id})()`);
  // the third chart goes to a row of its own when it gets wider: its toolbar does not go with it while the pointer is there
  const g = await grip(4); await page.move(g.x, g.y); await page.sleep(160); let b = await page.box(nth(4) + ' [data-wm]'); const p = { x: b.x + b.w / 2, y: b.y + b.h / 2 }; await page.move(p.x, p.y); await page.press(p.x, p.y);
  await page.click(nth(4) + ' [data-width="8"]'); await page.sleep(80); assert.equal((await seen())[3].w, 8); assert.match(await under(p), /wm.*b4/);
  await page.press(p.x, p.y); await page.click(nth(4) + ' [data-width="6"]'); await page.sleep(80); assert.equal((await seen())[3].w, 6); assert.match(await under(p), /wm.*b4/, 'and once more');
  await page.move(20, 800); await page.sleep(160); const h = await grip(2); await page.move(h.x, h.y); await page.sleep(160); b = await page.box(nth(2) + ' [data-dup]');
  await page.move(b.x + 5, b.y + 5); await page.press(b.x + 5, b.y + 5); await page.press(b.x + 5, b.y + 5, 2); await page.sleep(120);
  assert.equal((await names()).filter((t) => t === 'bar 2').length, 3); assert.equal((await names()).length, 6);
  await page.click(nth(2) + ' [data-type]'); assert.equal(await page.js('document.querySelector("#dlgType").open'), true); await page.click('[data-to="line"]'); await page.sleep(80);
  assert.equal(await page.js(`document.querySelector('${nth(2)} .kind').textContent`), 'Line');
});

it('a step touches only what changed: the elements stay, and so does the focus on the control after Enter', async () => {
  const id = await save('Keep', ['header:12:80', 'bar:4:240', 'line:4:240', 'donut:4:240', 'table:12:900']); await open(id);
  await page.js("document.querySelectorAll('.blk').forEach(e=>{e.mine=e.dataset.id;e.querySelector('.bd').firstElementChild.mine=1})");
  const kept = () => page.js("[...document.querySelectorAll('.blk')].map(e=>[e.mine===e.dataset.id,!!e.querySelector('.bd').firstElementChild.mine])");
  const focused = () => page.js("(e=>e.closest('.blk').dataset.id+' '+Object.keys(e.dataset)[0])(document.activeElement)"), focus = (i, sel) => page.js(`document.querySelector('${nth(i)} ${sel}').focus({preventScroll:true})`);
  await page.js('scrollTo(0,100)'); await focus(2, '[data-dup]'); await page.key('Enter'); await page.key('Enter'); await page.sleep(60);
  assert.equal(await focused(), 'b2 dup'); assert.equal((await names()).length, 7); assert.equal(await page.js('scrollY'), 100);
  assert.deepEqual((await kept()).filter((x) => x[0] && x[1]).length, 5, 'no chart that was there was drawn again');
  await focus(2, '[data-wm]'); await page.key('Enter'); for (let i = 0; i < 2; i++) await page.key('ArrowDown'); await page.key('Enter'); await page.sleep(60); assert.equal((await seen())[1].w, 8); assert.equal(await focused(), 'b2 wm');
  await focus(2, '.info'); await page.key('Enter'); assert.equal(await page.js(`!!document.querySelector('${nth(2)} .meta')`), true); assert.equal(await focused(), 'b2 info'); await page.key('Enter');
  await page.js('scrollTo(0,0)'); await page.drag(await grip(2), await spot(5, 0.8)); await page.sleep(80); assert.equal((await kept()).filter((x) => x[0]).length, 5, 'a move keeps the elements too');
});

it('a live chart never shows sample data while it is resized, and 12 charts stay smooth', async () => {
  await open(live); await page.until("[...document.querySelectorAll('.bd')].every(e=>e.textContent.includes('Alder'))", 'the answers');
  await page.js(`window.SEEN=[];new MutationObserver(()=>SEEN.push(document.querySelector('.bd').innerHTML)).observe(document.querySelector('.bd'),{childList:true,subtree:true});
    window.T=[];(function f(t){T.push(t);window.RQ=requestAnimationFrame(f)})(performance.now())`);
  const h = await page.box(nth(1) + ' .rs-se'); await page.drag({ x: h.x + 8, y: h.y + 8 }, { x: h.x + 380, y: h.y + 160 }, { steps: 60 }); await page.sleep(400);
  const seenHtml = await page.js('cancelAnimationFrame(RQ),SEEN'), gaps = (await page.js('T')).map((t, i, a) => t - a[i - 1]).slice(1).sort((a, b) => a - b);
  assert.ok(seenHtml.length > 10, 'the chart follows the pointer: ' + seenHtml.length); assert.ok(seenHtml.every((x) => /Alder/.test(x) && !/dxk|dx-|North/.test(x))); await shot('live-resized');
  const mid = gaps[gaps.length >> 1], late = gaps.filter((g) => g > 40).length / gaps.length; assert.ok(mid < 20 && late < 0.1, `median ${mid} ms, ${Math.round(late * 100)} % late`);
  assert.ok((await seen())[0].w > 6);
});

it('a new chart goes after the selected block, or at the end when none is selected, and is marked for a second', async () => {
  const id = await save('Add', ['header:12:80', 'bar:6:240', 'line:6:240', 'table:12:240']); await open(id);
  const add = async (type) => { await page.click('#btnAdd'); await page.click(`[data-add="${type}"]`); await page.sleep(80); };
  await add('area'); assert.equal((await page.js("[...document.querySelectorAll('.blk .kind')].map(e=>e.textContent)")).length, 5);
  assert.equal(await page.js(`document.querySelector('${nth(5)}').classList.contains('new')`), true); assert.equal((await seen())[4].t, '');
  const p = await spot(3, 0.5, 0.7); await page.move(p.x, p.y); await page.press(p.x, p.y); assert.equal(await page.js("document.querySelector('.blk.sel').dataset.id"), 'b3');
  await add('donut'); assert.deepEqual((await names()).slice(0, 5), ['header 1', 'bar 2', 'line 3', '', 'table 4']); await shot('added');
  await page.sleep(1300); assert.equal(await page.js("document.querySelectorAll('.blk.new').length"), 0);
});

it('the keys move, resize, duplicate and remove the selected block, and the new place is announced', async () => {
  const id = await save('Keys', ['header:12:80', 'bar:4:240', 'line:4:240', 'donut:4:240', 'table:12:240']); await open(id);
  const said = async () => { await page.sleep(120); return page.js("document.querySelector('#say').textContent"); }, focused = () => page.js("document.activeElement.dataset.id||document.activeElement.tagName");
  await page.js(`document.querySelector('${nth(2)}').focus()`);
  await page.key('ArrowRight'); assert.deepEqual(await names(), ['header 1', 'line 3', 'bar 2', 'donut 4', 'table 5']); assert.equal(await said(), 'bar 2: 3 of 5, row 2, column 5'); assert.equal(await focused(), 'b2');
  await page.key('ArrowLeft'); await page.key('ArrowUp'); assert.deepEqual((await names())[0], 'bar 2'); assert.equal(await said(), 'bar 2: 1 of 5, row 1, column 1'); await page.key('ArrowDown'); assert.deepEqual((await names())[1], 'bar 2');
  await page.key('ArrowRight', 'shift'); await page.key('ArrowDown', 'shift'); const b = (await seen())[1]; assert.deepEqual([b.w, b.h], [5, 280]); assert.equal(await said(), 'bar 2: 5 of 12 columns, 280 pixels high'); await shot('keys');
  await page.key('d', 'ctrl'); assert.equal((await names()).filter((t) => t === 'bar 2').length, 2); assert.notEqual(await focused(), 'b2');
  await page.key('Delete'); assert.equal((await names()).filter((t) => t === 'bar 2').length, 1); assert.notEqual(await focused(), 'BODY', 'one can go on with the keys');
  await page.key('z', 'ctrl'); assert.equal((await names()).filter((t) => t === 'bar 2').length, 2);
  // a wide block does not stop in the middle of a row
  await page.js(`document.querySelector('[data-id=b5]').focus()`); await page.key('ArrowUp'); assert.ok((await filled()).includes(12)); const row = (await seen()).filter((x) => x.t === 'table 5'); assert.equal(row[0].w, 12);
  // in a field the keys belong to the field
  await page.click('[data-id=b3] .ttl'); await page.key('ArrowRight'); await page.key('Delete'); const n = await names(); assert.equal(n.length, 6); assert.deepEqual(n.filter((x) => /^line/.test(x)).length, 1);
});

it('old dashboards open unchanged: the same blocks at the same places, and nothing to save', async () => {
  for (const f of fs.readdirSync(path.join(APP, 'builder/templates'))) {
    const tpl = JSON.parse(fs.readFileSync(path.join(APP, 'builder/templates', f), 'utf8')).blocks.map((b, i) => ({ id: 'b' + i, chart: b.chart, title: b.title || '', w: b.w, h: b.h, meta: b.meta || {} }));
    const id = await save(f, tpl); await open(id); assert.deepEqual((await seen()).map((b) => [b.t, b.w, b.h]), tpl.map((b) => [b.title, b.w, b.h]), f);
    assert.match(await page.js('document.querySelector("#status").textContent'), /^v1/); assert.equal(await page.js('document.querySelector("#btnUndo").disabled'), true);
  }
});
