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
const ACCESS = ['People & groups', 'Reports', 'Row rules'];

it('an admin sees twelve items in three groups, without scrolling', async () => {
  const page = await tab(ADMIN), m = await menu(page);
  assert.deepEqual(m, { Content: ['Workspaces', 'Library', 'Dashboard builder'], Data: ['Connections', 'Explore', 'Catalog', 'Data entry'], System: ['Schedules', 'Access', 'Health', 'Trash', 'Settings'] });
  assert.ok(await page.js("(()=>{const n=document.querySelector('#nav');return n.scrollHeight<=n.clientHeight+1})()"), 'fits a laptop screen'); await shot(page, 'admin-library');
  const icons = await page.js("[...document.querySelectorAll('#nav .nav-i svg')].map(s=>s.innerHTML)"); assert.equal(new Set(icons).size, icons.length, 'one icon per item');
  assert.deepEqual(page.errors, []); await page.close();
});
it('every address of before opens its page, with the tabs beside it and the item highlighted', async () => {
  const page = await tab(ADMIN);
  for (const [hash, view, item, tabName, tabs] of [['people', 'people', 'Access', 'People & groups', ACCESS], ['groups', 'people', 'Access', 'People & groups', ACCESS], ['shares', 'acl', 'Access', 'Reports', ACCESS], ['access', 'acl', 'Access', 'Reports', ACCESS],
    ['scopes', 'scopes', 'Access', 'Row rules', ACCESS], ['admins', 'people', 'Access', 'People & groups', ACCESS], ['schedules', 'lich', 'Schedules', 'Schedules', ['Schedules', 'Channels']], ['telegram', 'tele', 'Schedules', 'Channels', ['Schedules', 'Channels']],
    ['channels', 'tele', 'Schedules', 'Channels', ['Schedules', 'Channels']], ['health', 'health', 'Health', 'Health', ['Health', 'Usage']], ['usage', 'usage', 'Health', 'Usage', ['Health', 'Usage']]]) {
    assert.deepEqual(await go(page, hash), { view, h1: item, tabs, tab: tabName, item }, '#' + hash); await shot(page, 'admin-' + hash);
  }
  assert.equal((await go(page, 'charts')).view, 'charts'); assert.equal((await go(page, 'trash')).item, 'Trash');
  await page.js("document.querySelector('#nav [data-go=people]').click()"); await page.js("document.querySelector('.view.on [data-ptabs] [data-go=acl]').click()"); await page.sleep(150);
  assert.equal(await page.js('location.hash'), '#access', 'a tab is an address'); await page.js('history.back()'); await page.sleep(250); assert.equal((await seen(page)).view, 'people', 'Back goes to the tab before');
  assert.deepEqual(page.errors, []); await page.close();
});
it('a report owner gets Reports only, with their own, a reader nothing; what is not theirs falls back to the Library', async () => {
  let page = await tab(OWNER), m = await menu(page); assert.deepEqual(m.System, ['Schedules', 'Access', 'Trash']);
  await page.js("[...document.querySelectorAll('#nav .nav-i')].find(b=>/Access/.test(b.textContent)).click()"); await page.sleep(150);
  assert.deepEqual(await seen(page), { view: 'acl', h1: 'Reports you own', tabs: [], tab: '', item: 'Access' });
  await page.until("document.querySelector('#repList tr.ac-row')", 'the report of this owner'); assert.deepEqual(await page.js("[...document.querySelectorAll('#repList .ac-open')].map(b=>b.dataset.side)"), ['report:sample-sales']); await shot(page, 'owner-reports');
  await page.click('.view.on [data-side=history]'); await page.until("document.querySelector('#side .ac-li li')", 'the history of this report');
  assert.deepEqual(await page.js("[...document.querySelectorAll('#hiKind option')].map(o=>o.innerText)"), ['All changes', 'Access', 'Share links']); assert.equal(await page.js("document.querySelector('#side a[href=_acl_export]')"), null); await page.key('Escape');
  assert.equal((await go(page, 'shares')).view, 'acl', 'the address of before');
  assert.deepEqual(await go(page, 'schedules'), { view: 'lich', h1: 'Schedules', tabs: [], tab: '', item: 'Schedules' });
  for (const h of ['people', 'groups', 'telegram', 'usage', 'health', 'admins']) assert.equal((await go(page, h)).view, 'catalog', '#' + h);
  await page.close(); page = await tab(READER); m = await menu(page); assert.deepEqual(m.Content, ['Workspaces', 'Library']); assert.deepEqual(m.System, ['Schedules']);
  for (const h of ['shares', 'charts', 'people']) assert.equal((await go(page, h)).view, 'catalog', '#' + h);
  assert.equal(await page.js("document.querySelector('#catAdd').offsetParent"), null, 'nothing to add'); await shot(page, 'reader'); assert.deepEqual(page.errors, []); await page.close();
});
it('the live demo has the same menu, and a locked page shows its tabs', async () => {
  const page = await tab(GUEST), m = await menu(page); assert.deepEqual(m, { Content: ['Workspaces', 'Library', 'Dashboard builder'], Data: ['Connections', 'Explore', 'Catalog', 'Data entry'], System: ['Schedules', 'Access', 'Health', 'Trash', 'Settings'] });
  await page.js("document.querySelector('#nav [data-lock=people]').click()"); await page.sleep(120);
  assert.deepEqual(await seen(page), { view: 'lock', h1: 'Access', tabs: ACCESS, tab: 'People & groups', item: 'Access' }); await shot(page, 'guest-access');
  await page.js("document.querySelector('.view.on [data-lock=acl]').click()"); await page.sleep(120); const s = await seen(page); assert.deepEqual([s.tab, s.item], ['Reports', 'Access']); assert.match(await page.js("document.querySelector('#lockWrap h3').innerText"), /Reports/);
  assert.equal((await go(page, 'usage')).item, 'Health'); const c = await go(page, 'connections'); assert.deepEqual([c.h1, c.tabs], ['Connections', []]); assert.deepEqual(page.errors, []); await page.close();
});
it('Library: All, Reports and Apps, and ＋ Add holds everything there is to begin', async () => {
  const page = await tab(ADMIN); assert.deepEqual(await page.js("[...document.querySelectorAll('#catTabs button')].map(b=>b.textContent.replace(/ .*/,''))"), ['All', 'Reports', 'Apps']);
  await page.click('#catAdd [data-more=add]'); assert.deepEqual(await page.js("[...document.querySelectorAll('#mm-add.on [data-new]')].filter(b=>b.offsetParent).map(b=>b.innerText)"), ['Build with AI', 'Report', 'App', 'Dashboard']); await shot(page, 'library-add');
  await page.click('#aiOpen'); await page.until("document.querySelector('#modal.on #aiHop').children.length", 'Build with AI'); assert.deepEqual(page.errors, []); await page.close();
});
/** Into an empty or a filled field, as a person does it. */
const put = async (page, sel, text) => { await page.js(`(e=>{e.focus();e.select()})(document.querySelector(${JSON.stringify(sel)}))`); await page.type(text); await page.sleep(80); };
/** A click once the panel has finished sliding in or out. */
const hit = async (page, sel) => { await page.sleep(350); await page.click(sel); };
const side = (page) => page.js("document.querySelector('#side.on')&&document.querySelector('#sideTitle').innerText");
it('People & groups: one panel for a person, old addresses set the filter, and a form asks before it drops what was typed', async () => {
  const page = await tab(ADMIN, '#people'), rows = () => page.js("[...document.querySelectorAll('.view.on .ac-open')].map(b=>b.dataset.side)"); await page.until("document.querySelector('#pplList tr.ac-row')", 'the people');
  assert.match(await page.js("document.querySelector('#pplN').innerText"), /^3 people$/); await put(page, '#pplQ', 'reader'); await page.sleep(150); assert.equal(await page.js("document.querySelector('#pplN').innerText"), '1 person');
  await page.js("document.querySelector('#pplList tr.ac-row td:last-child').click()"); await page.until("document.querySelector('#side.on .sc-per')", 'the panel of a person'); assert.match(await page.js("document.querySelector('#sideBody').innerText"), /Reports \(1 of \d\)[^]*Viewer/); await shot(page, 'access-person');
  await hit(page, '#side [data-side^="give:"]'); await put(page, '#gvMail', 'x'); await page.key('Escape'); await page.until("document.querySelector('#modal.on')", 'the question'); assert.match(await page.js("document.querySelector('#modal').innerText"), /Discard changes\?/); assert.ok(await side(page));
  await page.key('Escape'); await page.sleep(150); assert.ok(await side(page), 'Keep editing'); await page.js("document.querySelector('#sideX').click()"); await page.sleep(100); await page.js("[...document.querySelectorAll('#modal button')].find(b=>/Discard/.test(b.innerText)).click()"); await page.sleep(150); assert.ok(!await side(page));
  await go(page, 'admins'); await page.sleep(200); assert.deepEqual(await rows(), ['person:' + ADMIN]); assert.equal(await page.js("document.querySelector('#pplQ').value"), '', 'the search does not follow');
  await go(page, 'groups'); await hit(page, '#acNew'); await put(page, '#nTen', 'Quản lý cửa hàng'); assert.equal(await page.js("document.querySelector('#nId').value"), 'quan-ly-cua-hang'); await page.js("document.querySelector('#nEmails').value='" + READER + "'"); await hit(page, '#nSave');
  await page.until("/Quản lý/.test((document.querySelector('#side.on #sideTitle')||{}).innerText||'')&&document.querySelector('#side .ac-li')", 'the new group'); await page.key('Escape'); assert.deepEqual(await rows(), ['group:quan-ly-cua-hang']); await shot(page, 'access-groups');
  await go(page, 'people'); await put(page, '#pplQ', 'nobody@example.com'); await page.sleep(150); await hit(page, '#pplList [data-side]'); await page.until("/No access to any report/.test(document.querySelector('#sideBody').innerText)", 'a person who is not in the list'); await page.key('Escape');
  await hit(page, '#acNew'); await put(page, '#gvMail', 'nobody@example.com'); await hit(page, '#gvReps input'); await hit(page, '#gvSave'); await page.until("/Reports \\(1 of \\d\\)/.test(document.querySelector('#sideBody').innerText)", 'access given');
  await page.key('Escape'); await hit(page, '.view.on [data-side=history]'); await page.until("document.querySelector('#side .ac-li li')", 'the history'); assert.match(await page.js("document.querySelector('#side .ac-li').innerText"), /gave nobody@example\.com access as Viewer[^]*created the group/); await shot(page, 'access-history');
  assert.deepEqual(page.errors, []); await page.close();
});
it('Reports and Row rules: a link made and revoked in the panel of the report, a rule added and removed in the panel of the person', async () => {
  const page = await tab(ADMIN, '#access'); await page.until("document.querySelector('#repList [data-side=\"report:sample-sales\"]')", 'the reports'); await hit(page, '#repList [data-side="report:sample-sales"]'); await page.until("document.querySelector('#paneLinks [data-side]')", 'its links');
  await hit(page, '#paneLinks [data-side]'); await page.until("document.querySelector('#lkSave')", 'the form of a link'); await page.js("document.querySelector('#lkNote').value='Board pack'"); if (await page.js("!!document.querySelector('#lkS0')")) await put(page, '#lkS0', '*'); await hit(page, '#lkSave');
  await page.until("document.querySelector('#lkCopy')", 'the link'); assert.match(await page.js("document.querySelector('#side pre').innerText"), /\/s\//); await page.key('Escape'); await page.until("/Board pack/.test(document.querySelector('#paneLinks').innerText)", 'in the list'); await shot(page, 'access-links');
  await hit(page, '#paneLinks [data-lrevoke]'); await page.sleep(100); await page.js("[...document.querySelectorAll('#modal button')].find(b=>/Revoke/.test(b.innerText)).click()"); await page.until("!/Board pack/.test(document.querySelector('#paneLinks').innerText)", 'revoked');
  await go(page, 'shares'); assert.equal(await page.js("document.querySelector('[data-acf=link]').getAttribute('aria-pressed')"), 'true'); assert.equal(await page.js("document.querySelectorAll('#repList tr.ac-row').length"), 0, 'no report has a link any more');
  await go(page, 'scopes'); await hit(page, '.view.on .toolbar [data-side=add]'); await page.until("document.querySelector('#side #scWho')&&document.querySelector('#side .sc-pick input')", 'the form'); await put(page, '#scWho', READER); await put(page, '#side .sc-pick input', 'North'); await page.key('Enter'); await hit(page, '#side [data-sc=addgo]');
  await page.until("/North/.test((document.querySelector('#side .sc-per')||{}).innerText||'')&&/" + READER + "/.test(document.querySelector('#scList').innerText)", 'the rule, in the panel and the table'); await shot(page, 'access-rule');
  await hit(page, '#side [data-sc=remove]'); await page.sleep(150); await page.js("[...document.querySelectorAll('#modal button')].find(b=>/Remove/.test(b.innerText)).click()"); await page.until("/No rule for this person/.test(document.querySelector('#side').innerText)", 'removed'); await page.key('Escape');
  for (const k of ['#scDims', '#scIo']) { await hit(page, k); await page.until("document.querySelector('#side.on #sideBody').innerText.length>40", k); await page.key('Escape'); await page.sleep(100); }
  assert.deepEqual(page.errors, []); await page.close();
});
it('on a phone the tabs scroll sideways and the page stays as wide as the screen', async () => {
  const page = await tab(ADMIN, '#people', 375, 740); await page.sleep(200);
  for (const h of ['admins', 'groups', 'shares', 'scopes', 'telegram', 'usage', 'apps']) {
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
  const lib = () => page.js("(()=>{const on=s=>(document.querySelector(s+' [aria-current]')||{textContent:''}).textContent,rows=[...document.querySelectorAll('#list .row.lib')];return {type:on('#catTabs'),state:on('#catStates'),rows:rows.length,publish:rows.filter(r=>r.querySelector('[data-kichhoat]')).length,hash:location.hash}})()");
  const press = async (s) => { await page.click(s); await page.sleep(150); return lib(); };
  await page.until("document.querySelector('#catStates:not([hidden])')", 'Published and Drafts'); let t = await lib(); assert.equal(t.state, `Published (${t.rows})`); assert.equal(t.publish, 0, 'the Library opens on what readers see'); await shot(page, 'library-published');
  assert.ok(await page.js("document.querySelector('#catDrafts').hasAttribute('data-waiting')"), 'a dot says that a draft waits');
  const all = Number(/\d+/.exec(t.type)[0]); assert.equal(Number(await page.js("document.querySelector('#nav [data-go=catalog] .n').textContent")), all);
  t = await press('#catDrafts'); assert.deepEqual([t.state, t.publish, t.hash], [`Drafts (${t.rows})`, t.rows, '#drafts']); assert.ok(t.rows > 0); await shot(page, 'library-drafts');
  t = await press('#catTabs [data-go=reports]'); assert.deepEqual([/^Reports/.test(t.type), /^Drafts/.test(t.state), t.hash], [true, true, '#reports-drafts'], 'another type keeps the drafts open');
  t = await press('#catTabs [data-go=apps]'); assert.deepEqual([t.state, t.rows], ['Drafts (0)', 0]); assert.match(await page.js("document.querySelector('#list').innerText"), /^No drafts\./);
  t = await press('#nav [data-go=catalog]'); assert.match(t.state, /^Published/, 'the menu opens what is published'); await go(page, 'drafts'); assert.match((await lib()).state, /^Drafts/, 'the address in the mail to an admin');
  await press('#catTabs [data-go=reports]'); await page.js("window.before=1;setTimeout(()=>location.reload(),50)"); await page.until("!window.before&&/^Drafts/.test((document.querySelector('#catStates [aria-current]')||{}).textContent)", 'F5 stays on the drafts'); assert.match((await lib()).type, /^Reports/);
  await page.size(375, 740); await page.sleep(200); assert.ok(await page.js('document.documentElement.scrollWidth<=innerWidth'), 'both rows fit a phone'); await shot(page, 'phone-drafts'); await page.size(1366, 768);
  await page.goto(base + '/builder/'); await page.until("document.querySelector('#dlgAdd[open] #mineList [data-open]')", 'Dashboard builder opens on what was saved'); await shot(page, 'builder-start'); assert.deepEqual(page.errors, []); await page.close();
});
