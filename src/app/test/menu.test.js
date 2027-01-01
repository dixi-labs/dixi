// The menu in a real browser on a real Dixi, for an admin, a report owner, a reader and a guest of the live demo: what each one sees,
// that every page can be reached, that the addresses of before still open the same page, and the ways from one tool to the next.
// Needs Chrome or Edge and is skipped without. SHOTS=<folder> also writes pictures.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { launch } = require('./lib/browser.js');

const APP = path.join(__dirname, '..'), SECRET = 'test-proxy-secret-menu-' + process.pid;
const ADMIN = 'admin@example.com', OWNER = 'owner@example.com', READER = 'reader@example.com', GUEST = 'guest';
const as = (user) => ({ 'x-dixi-proxy-secret': SECRET, 'x-remote-user': user });
let base = '', child = null, work = '', logs = '', browser = null, dash = null;
async function call(p, body, user = ADMIN) {
  const r = await fetch(base + p, { method: body ? 'POST' : 'GET', headers: { ...as(user), 'content-type': 'application/json' }, body: body && JSON.stringify(body) }), text = await r.text();
  assert.equal(r.status, 200, p + ' ' + text.slice(0, 400)); return JSON.parse(text);
}
const until = async (what, f) => { for (let i = 0; i < 240; i++) { if (await f()) return; await new Promise((r) => setTimeout(r, 250)); } throw new Error(what + '\n' + logs.slice(-2000)); };

test.before(async () => {
  browser = await launch(); if (!browser) return;
  const port = await require('./lib/port.js').freePort(); base = `http://127.0.0.1:${port}`; work = fs.mkdtempSync(path.join(os.tmpdir(), 'dixi-menu-'));
  const env = { ...process.env, PORT: String(port), DIXI_BIND: '127.0.0.1', WORK_DIR: work, DATA_DIR: path.join(work, '_data'), DIXI_PROXY_SECRET: SECRET, ADMIN_EMAILS: ADMIN, DIXI_GUEST_USER: GUEST, DIXI_SECRET_KEY: 'k'.repeat(44), NODE_ENV: 'test', REBUILD_AT: '23:59' };
  child = spawn(process.execPath, ['-r', './dixi-auth.js', 'server.js'], { cwd: APP, env, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.on('data', (b) => { logs += b; }); child.stderr.on('data', (b) => { logs += b; });
  await until('Dixi did not start', async () => { try { return (await fetch(base + '/healthz')).ok; } catch { return false; } });
  await call('/_samples/install', {});
  let r; await until('the reports', async () => { r = (await call('/_cockpit')).reports.find((x) => x.id === 'sample-sales'); return r && r.ready; });
  await call('/_grants', { id: r.id, v: r.quyenV, xacNhanToi: true, ds: [{ kieu: 'nguoi', id: ADMIN, vai: 'chu', den: '' }, { kieu: 'nguoi', id: OWNER, vai: 'chu', den: '' }, { kieu: 'nguoi', id: READER, vai: 'xem', den: '' }] });
  dash = await call('/_dash/save', { id: '', note: 'First', spec: { format: 'dixi-dashboard', version: 1, name: 'Store overview', blocks: [{ chart: 'bar', title: 'Sales', w: 6, h: 320, meta: {} }] } });
});
test.after(async () => {
  if (browser) await browser.close(); if (child) child.kill();
  if (work) try { fs.rmSync(work, { recursive: true, force: true }); } catch { /* Windows lets go of it later */ }
});

const it = (name, fn) => test(name, async (t) => { if (!browser) return t.skip('no Chrome or Edge on this computer'); await fn(); });
const shot = async (page, name) => { if (process.env.SHOTS) { fs.mkdirSync(process.env.SHOTS, { recursive: true }); await page.sleep(400); await page.png(path.join(process.env.SHOTS, name + '.png')); } };
async function tab(user, at = '', w = 1366, h = 768) {
  const page = await browser.page({ headers: as(user), width: w, height: h });
  await page.goto(base + '/' + at); await page.until('document.querySelector("#nav .nav-i")', 'the menu'); return page;
}
/** The menu as { group: [items] }. */
const menu = (page) => page.js(`(()=>{const o={};let g;for(const e of document.querySelector('#nav').children){if(e.tagName==='H4'){o[g=e.textContent]=[];continue}for(const b of e.querySelectorAll('.nav-i'))o[g].push(b.querySelector('span').textContent.trim())}return o})()`);
/** The page on the screen: its heading, its tabs, the open one, and the highlighted menu item. */
const seen = (page) => page.js(`(()=>{const v=document.querySelector('.view.on'),s=[...v.querySelectorAll('[data-ptabs] button')].filter(b=>b.offsetParent);const on=document.querySelector('#nav [aria-current="true"] span');
  return {view:v.dataset.view,h1:(v.querySelector('h1')||{}).textContent,tabs:s.map(b=>b.textContent),tab:(s.find(b=>b.getAttribute('aria-current'))||{}).textContent||'',item:on?on.textContent.trim():''}})()`);
const go = async (page, hash) => { await page.js(`location.hash=${JSON.stringify(hash)}`); await page.sleep(120); return seen(page); };
const ACCESS = ['People', 'Groups', 'Share links', 'By report', 'Row-level security', 'Admins'];

it('an admin sees twelve items in three groups, without scrolling', async () => {
  const page = await tab(ADMIN), m = await menu(page);
  assert.deepEqual(m, { Content: ['Workspaces', 'Library', 'Dashboard builder'], Data: ['Connections', 'Explore', 'Catalog', 'Data entry'], System: ['Schedules', 'Access', 'Health', 'Trash', 'Settings'] });
  assert.ok(await page.js("(()=>{const n=document.querySelector('#nav');return n.scrollHeight<=n.clientHeight+1})()"), 'fits a laptop screen'); await shot(page, 'admin-library');
  const icons = await page.js("[...document.querySelectorAll('#nav .nav-i svg')].map(s=>s.innerHTML)"); assert.equal(new Set(icons).size, icons.length, 'one icon per item');
  assert.deepEqual(page.errors, []); await page.close();
});
it('every address of before opens its page, with the tabs beside it and the item highlighted', async () => {
  const page = await tab(ADMIN);
  for (const [hash, view, item, tabName, tabs] of [['people', 'people', 'Access', 'People', ACCESS], ['groups', 'nhom', 'Access', 'Groups', ACCESS], ['shares', 'shares', 'Access', 'Share links', ACCESS], ['access', 'acl', 'Access', 'By report', ACCESS],
    ['scopes', 'scopes', 'Access', 'Row-level security', ACCESS], ['admins', 'admins', 'Access', 'Admins', ACCESS], ['schedules', 'lich', 'Schedules', 'Schedules', ['Schedules', 'Channels']], ['telegram', 'tele', 'Schedules', 'Channels', ['Schedules', 'Channels']],
    ['channels', 'tele', 'Schedules', 'Channels', ['Schedules', 'Channels']], ['health', 'health', 'Health', 'Health', ['Health', 'Usage']], ['usage', 'usage', 'Health', 'Usage', ['Health', 'Usage']]]) {
    assert.deepEqual(await go(page, hash), { view, h1: item, tabs, tab: tabName, item }, '#' + hash); await shot(page, 'admin-' + hash);
  }
  assert.equal((await go(page, 'charts')).view, 'charts'); assert.equal((await go(page, 'trash')).item, 'Trash');
  await page.js("document.querySelector('#nav [data-go=people]').click()"); await page.js("document.querySelector('.view.on [data-ptabs] [data-go=tele], .view.on [data-ptabs] [data-go=shares]').click()"); await page.sleep(150);
  assert.equal(await page.js('location.hash'), '#shares', 'a tab is an address'); await page.js('history.back()'); await page.sleep(250); assert.equal((await seen(page)).view, 'people', 'Back goes to the tab before');
  assert.deepEqual(page.errors, []); await page.close();
});
it('a report owner gets Share links only, a reader neither; what is not theirs falls back to the Library', async () => {
  let page = await tab(OWNER), m = await menu(page); assert.deepEqual(m.System, ['Schedules', 'Access', 'Trash']);
  await page.js("[...document.querySelectorAll('#nav .nav-i')].find(b=>/Access/.test(b.textContent)).click()"); await page.sleep(150);
  assert.deepEqual(await seen(page), { view: 'shares', h1: 'Share links', tabs: [], tab: '', item: 'Access' }); await shot(page, 'owner-shares');
  assert.deepEqual(await go(page, 'schedules'), { view: 'lich', h1: 'Schedules', tabs: [], tab: '', item: 'Schedules' });
  for (const h of ['people', 'groups', 'telegram', 'usage', 'health', 'admins']) assert.equal((await go(page, h)).view, 'catalog', '#' + h);
  await page.close(); page = await tab(READER); m = await menu(page); assert.deepEqual(m.Content, ['Workspaces', 'Library']); assert.deepEqual(m.System, ['Schedules']);
  for (const h of ['shares', 'charts', 'people']) assert.equal((await go(page, h)).view, 'catalog', '#' + h);
  assert.equal(await page.js("document.querySelector('#catAdd').offsetParent"), null, 'nothing to add'); await shot(page, 'reader'); assert.deepEqual(page.errors, []); await page.close();
});
it('the live demo has the same menu, and a locked page shows its tabs', async () => {
  const page = await tab(GUEST), m = await menu(page); assert.deepEqual(m, { Content: ['Workspaces', 'Library', 'Dashboard builder'], Data: ['Connections', 'Explore', 'Catalog', 'Data entry'], System: ['Schedules', 'Access', 'Health', 'Trash', 'Settings'] });
  await page.js("document.querySelector('#nav [data-lock=people]').click()"); await page.sleep(120);
  assert.deepEqual(await seen(page), { view: 'lock', h1: 'Access', tabs: ['People', 'Groups', 'Share links'], tab: 'People', item: 'Access' }); await shot(page, 'guest-access');
  await page.js("document.querySelector('.view.on [data-lock=shares]').click()"); await page.sleep(120); const s = await seen(page); assert.deepEqual([s.tab, s.item], ['Share links', 'Access']); assert.match(await page.js("document.querySelector('#lockWrap h3').innerText"), /Share links/);
  assert.equal((await go(page, 'usage')).item, 'Health'); const c = await go(page, 'connections'); assert.deepEqual([c.h1, c.tabs], ['Connections', []]); assert.deepEqual(page.errors, []); await page.close();
});
it('Library: All, Reports and Apps, and ＋ Add holds everything there is to begin', async () => {
  const page = await tab(ADMIN); assert.deepEqual(await page.js("[...document.querySelectorAll('#catTabs button')].map(b=>b.textContent.replace(/ .*/,''))"), ['All', 'Reports', 'Apps']);
  await page.click('#catAdd [data-more=add]'); assert.deepEqual(await page.js("[...document.querySelectorAll('#mm-add.on [data-new]')].filter(b=>b.offsetParent).map(b=>b.innerText)"), ['Build with AI', 'Report', 'App', 'Dashboard']); await shot(page, 'library-add');
  await page.click('#aiOpen'); await page.until("document.querySelector('#modal.on #aiHop').children.length", 'Build with AI'); assert.deepEqual(page.errors, []); await page.close();
});
it('on a phone the tabs scroll sideways and the page stays as wide as the screen', async () => {
  const page = await tab(ADMIN, '#admins', 375, 740); await page.sleep(200);
  for (const h of ['admins', 'shares', 'telegram', 'usage', 'apps']) {
    await go(page, h); assert.ok(await page.js('document.documentElement.scrollWidth<=innerWidth'), '#' + h); await shot(page, 'phone-' + h);
    assert.ok(await page.js("(()=>{const v=document.querySelector('.view.on'),b=v.querySelector('.seg [aria-current=page]'),r=b.getBoundingClientRect();return r.left>=0&&r.right<=innerWidth})()"), h + ': the open tab is on the screen');
  }
  await page.close();
});
it('Dashboard builder: Open, the Chart gallery, and the next step after Save version', async () => {
  const page = await browser.page({ headers: as(ADMIN), width: 1366, height: 768 }); await page.goto(`${base}/builder/?id=${dash.id}`); await page.until("document.querySelector('#grid [data-id]')", 'the dashboard');
  assert.equal(await page.js("document.querySelector('#btnOpen').innerText"), 'Open'); await page.click('#btnAdd');
  assert.equal(await page.js("new URL(document.querySelector('#addCharts a').href).hash"), '#charts'); assert.equal(await page.js("document.querySelector('#addGallery').hidden"), true, 'only on usedixi.com'); await shot(page, 'builder-add');
  await page.js("document.querySelector('#dlgAdd').close()"); await page.click('#btnSave'); await page.js("document.querySelector('#saveNote').value='Second'"); await page.click('#saveOk');
  await page.until("document.querySelector('#toast.on button')", 'the next step'); assert.match(await page.js("document.querySelector('#toast').innerText"), /Saved version 2\..*Build with AI/s, 'no chart from Explore: for an AI'); await shot(page, 'builder-saved');
  await page.click('#toast button'); assert.match(await page.js("document.querySelector('#dlgAI[open] #aiPrompt').value"), /-v2/); assert.deepEqual(page.errors, []); await page.close();
});
it('Explore → dashboard → report draft: each result says where to go on, with one click', async () => {
  const page = await tab(ADMIN, '#explore'); await page.until("document.querySelector('#xcAsk')", 'Explore'); await page.js("document.querySelector('#xcAsk').focus()"); await page.type('revenue by region'); await page.key('Enter');
  await page.until("document.querySelectorAll('.xc-work .xc-pill').length>1", 'the view'); await page.sleep(500);
  await page.js("[...document.querySelectorAll('.view.on button')].find(b=>/Add to dashboard/.test(b.textContent)).click()"); await page.until("document.querySelector('.xc-ov #xdd')", 'the dialog');
  await page.js("[...document.querySelectorAll('.xc-ov .ft button')].find(b=>b.textContent==='Add').click()"); await page.until("document.querySelector('.xc-toast.go a')", 'the way to the dashboard'); await shot(page, 'explore-added');
  const to = await page.js("document.querySelector('.xc-toast.go a').getAttribute('href')"); assert.match(to, /^builder\/\?id=/); assert.equal(await page.js("getComputedStyle(document.querySelector('.xc-toast')).pointerEvents"), 'auto');
  await page.js("document.querySelector('.xc-toast.go a').click()"); await page.until("document.querySelector('#grid [data-id]')", 'the dashboard in the Builder');
  await page.click('#btnSave'); await page.js("document.querySelector('#saveNote').value='Ready'"); await page.click('#saveOk'); await page.until("document.querySelector('#toast.on button')", 'the next step');
  assert.match(await page.js("document.querySelector('#toast').innerText"), /Make report draft/); await page.click('#toast button'); await page.click('#dlgDraft[open] #draftOk');
  await page.until("/Draft ready/.test(document.querySelector('#draftOut').innerText)", 'the draft'); assert.equal(await page.js("document.querySelector('#dlgVersions').open"), false, 'the list of versions does not open by itself');
  await until('the draft', async () => (await call('/_cockpit')).reports.some((r) => r.isPreview && r.ready)); await page.goto(base + '/');
  const top = () => page.js("(()=>{const l=[...document.querySelector('#list').children],g=l.filter(e=>e.matches('.nh')).map(e=>e.childNodes[1].textContent);return {groups:g,first:(l[1]||{}).innerText||''}})()");
  await page.until("document.querySelector('#list [data-nhom=draft]')", 'the drafts'); let t = await top(); assert.deepEqual(t.groups.slice(0, 2), ['Drafts', 'Reports']); assert.match(t.first, /Publish/); await shot(page, 'library-drafts');
  assert.equal(await page.js("[...document.querySelectorAll('#catTabs button, #nav [data-go=catalog] .n')].map(e=>(/\\d+/.exec(e.textContent)||[])[0]).join()"), await page.js("(()=>{const n=document.querySelectorAll('#list .row.lib').length;return [n,n,n,0].join()})()"), 'the numbers count what the tab lists');
  await go(page, 'apps'); assert.equal(await page.js("document.querySelector('#list [data-nhom=draft]')"), null, 'the draft of a report is not among the apps'); await go(page, 'reports'); assert.deepEqual((await top()).groups, ['Drafts', 'Reports']); await shot(page, 'library-reports');
  await page.click('#list [data-nhom=draft]'); assert.doesNotMatch((await top()).first, /Publish/, 'folded'); await go(page, 'drafts'); t = await top(); assert.match(t.first, /Publish/, 'the address of the drafts unfolds them');
  await page.goto(base + '/builder/'); await page.until("document.querySelector('#dlgAdd[open] #mineList [data-open]')", 'Dashboard builder opens on what was saved'); await shot(page, 'builder-start'); assert.deepEqual(page.errors, []); await page.close();
});
