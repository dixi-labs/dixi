// A detail table in a real browser, from Dashboard Builder to the page of a report that two people open: the owner, and somebody who sees
// one store. Skipped on a computer without Chrome or Edge. SHOTS=<folder> also writes pictures.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { spawn } = require('node:child_process');
const { launch } = require('./lib/browser.js');

const APP = path.join(__dirname, '..'), SECRET = 'test-proxy-secret-detail-' + process.pid, ADMIN = 'admin@example.com', ANA = 'ana@example.com';
const as = (user) => ({ 'x-dixi-proxy-secret': SECRET, 'x-remote-user': user });
let base = '', child = null, work = '', logs = '', browser = null, page = null, MID = '', DASH = '', REPORT = '';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const get = async (p) => (await fetch(base + p, { headers: as(ADMIN) })).json();
async function post(p, body) {
  const r = await fetch(base + p, { method: 'POST', headers: { ...as(ADMIN), 'content-type': 'application/json' }, body: JSON.stringify(body) }), text = await r.text();
  assert.equal(r.status, 200, p + ' ' + text); return JSON.parse(text);
}
/** n days ago on the clock of this computer, which is also the clock of the browser. */
const ago = (n) => { const d = new Date(); return new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate() - n)).toISOString().slice(0, 10); };

test.before(async () => {
  browser = await launch(); if (!browser) return;
  const port = await require('./lib/port.js').freePort(); base = `http://127.0.0.1:${port}`; work = fs.mkdtempSync(path.join(os.tmpdir(), 'dixi-detail-'));
  const env = { ...process.env, PORT: String(port), DIXI_BIND: '127.0.0.1', WORK_DIR: work, DATA_DIR: path.join(work, '_data'), DIXI_PROXY_SECRET: SECRET, ADMIN_EMAILS: ADMIN, DIXI_EMAIL_DOMAINS: 'example.com', DIXI_SECRET_KEY: 'k'.repeat(44),
    DIXI_LICENSE: '', DIXI_EXPLORE_PER_MIN: '900', DIXI_PUBLIC_URL: '', NODE_ENV: 'test' };
  child = spawn(process.execPath, ['-r', './dixi-auth.js', 'server.js'], { cwd: APP, env, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.on('data', (b) => { logs += b; }); child.stderr.on('data', (b) => { logs += b; });
  for (let i = 0; ; i++) { try { if ((await fetch(base + '/healthz')).ok) break; } catch { /* not up yet */ } if (child.exitCode !== null || i > 600) throw new Error('Dixi did not start:\n' + logs.slice(-3000)); await sleep(100); }
  // 2,400 orders, twelve a day: A-5000 today, A-4999 …
  const rows = ['day,order_no,store,amount']; for (let i = 0; i < 2400; i++) rows.push(`${ago(Math.floor(i / 12))},A-${5000 - i},${['Pier 1', 'Old Town', 'Hill Road'][i % 3]},${(i % 90) + 0.5}`);
  await post('/_datasets/save', { isNew: true, code: 'orders', name: 'orders', mode: 'replace', columns: [['day', 'DATE'], ['order_no', 'STRING'], ['store', 'STRING'], ['amount', 'NUMBER']].map(([name, type]) => ({ name, type })) });
  const c = await post('/_datasets/check', { code: 'orders', fileName: 'orders.csv', b64: Buffer.from(rows.join('\n') + '\n').toString('base64') }); await post('/_datasets/commit', { token: c.token });
  MID = (await post('/_models/save', { model: { name: 'Orders', source: { conn: 'dixi', kind: 'table', schema: 'main', table: 'orders' }, columns: [{ name: 'order_no', label: 'Order no.' }, { name: 'amount', label: 'Amount', format: 'money' }],
    rls: { column: 'store', rules: [{ kieu: 'nguoi', id: ANA, values: ['Pier 1'] }] } } })).model.id;
  const view = { model: MID, modelName: 'Orders', state: { mark: 'bar', labels: false, fit: 'width', totals: false, an: [], locals: [], sh: { cols: [{ id: 'a', f: 'c:amount', agg: 'sum' }], rows: [{ id: 'b', f: 'c:store' }], filters: [], color: [], size: [], label: [], tooltip: [], detail: [] } } };
  DASH = (await post('/_dash/save', { id: '', note: 'test', spec: { format: 'dixi-dashboard', version: 1, name: 'Orders', blocks: [{ id: 'c1', chart: 'bar', title: 'Sales', w: 12, h: 240, meta: { metric: 'Sales' }, view }] } })).id;
  page = await browser.page({ headers: as(ADMIN) }); await page.motion(false);
});
test.after(async () => {
  if (page) await page.close(); if (browser) await browser.close(); if (child) child.kill();
  await sleep(200); if (work) try { fs.rmSync(work, { recursive: true, force: true }); } catch { /* Windows lets go of it later */ }
});
const it = (name, fn) => test(name, async (t) => { if (!browser) return t.skip('no Chrome or Edge on this computer'); page.errors.length = page.dialogs.length = 0; await fn(t); assert.deepEqual(page.errors, []); });
const shot = async (name, p = page) => { if (process.env.SHOTS) { fs.mkdirSync(process.env.SHOTS, { recursive: true }); await p.png(path.join(process.env.SHOTS, name + '.png')); } };
/** What stands in the table: how many rows, which stores, the first order and the words under it. */
const SEEN = `(()=>{const t=document.querySelector('.dxd'),r=[...t.querySelectorAll('tbody tr')].map(x=>[...x.children].map(y=>y.textContent));return {n:r.length,stores:[...new Set(r.map(x=>x[2]))].sort(),first:r[0]||null,foot:t.querySelector('.dxd-m').textContent,empty:(t.querySelector('.dxd-e')||{}).textContent}})()`;
const choose = (p, sel, v) => p(`(()=>{const e=document.querySelector(${JSON.stringify(sel)});e.value=${JSON.stringify(v)};e.dispatchEvent(new Event('change',{bubbles:true}))})()`);
const find = async (p, col, v) => { await choose(p, '.dxd [data-col]', col); await p(`document.querySelector('.dxd [data-v]').value=${JSON.stringify(v)};document.querySelector('.dxd [data-add]').click()`); };

it('a detail table is added, set up and saved with the mouse', async () => {
  await page.size(1440, 1000); await page.goto(`${base}/builder/?id=${DASH}`); await page.until('document.querySelector("#grid svg")', 'the chart');
  await page.js('[...document.querySelectorAll("button")].find(b=>b.title==="Add a chart").click()'); await page.until('document.querySelector("dialog[open] [data-add=detail]")', 'the library'); await page.js('document.querySelector("dialog[open] [data-add=detail]").click()');
  await page.until('document.querySelector("[data-dt=model]")', 'its settings'); await page.until(`[...document.querySelector("[data-dt=model]").options].some(o=>o.value===${JSON.stringify(MID)})`, 'the model');
  await choose(page.js, '[data-dt=model]', MID); await page.until('document.querySelectorAll(".dxd tbody tr").length', 'the rows');
  const all = await page.js(SEEN); assert.deepEqual([all.n, all.stores, all.foot], [360, ['Hill Road', 'Old Town', 'Pier 1'], '360 rows'], 'twelve a day for thirty days');
  // A look-up column, and the first rows by another order.
  await page.click('[data-dt="find:order_no"]'); await page.until('document.querySelector("[data-dt=\\"find:order_no\\"]").getAttribute("aria-pressed")==="true"', 'the look-up');
  await page.until('document.querySelector(".dxd [data-v]").placeholder==="Look up in all dates"', 'the table with it'); await shot('detail-builder');
  await find(page.js, 'order_no', 'A-3000'); await page.until('document.querySelectorAll(".dxd tbody tr").length===1', 'an order of long ago'); assert.equal((await page.js(SEEN)).first[1], 'A-3000');
  await page.js('document.querySelector(".dxd [data-rm]").click()'); await page.until('document.querySelectorAll(".dxd tbody tr").length===360', 'all of them again');
  await page.click('#btnSave'); await page.click('#saveNote'); await page.type('with rows'); await page.click('#saveOk'); await page.until('!document.querySelector("#dlgSave").open', 'the save');
  const b = (await get('/_dash/get?id=' + DASH)).spec.blocks[1]; assert.deepEqual(b.detail, { cols: ['day', 'order_no', 'store', 'amount'], days: 30, date: 'day', find: ['order_no'] }); assert.deepEqual(b.view, { model: MID, modelName: 'Orders' });
});

it('the report shows it to its owner, in a closed frame', async () => {
  const d = await post('/_dash/draft', { id: DASH, n: 2 }); REPORT = d.report;
  let ph = ''; for (let i = 0; i < 400 && !['san-sang', 'loi'].includes(ph); i++) { await sleep(100); ph = ((await get('/_status'))[REPORT + '-preview'] || {}).phase || ''; } assert.equal(ph, 'san-sang', logs.slice(-2000)); await post('/_pkg_activate', { id: REPORT });
  const c = (await get('/_cockpit')).reports.find((x) => x.id === REPORT); await post('/_grants', { id: REPORT, ds: c.quyen.concat([{ kieu: 'nguoi', id: ANA, vai: 'xem', den: '' }]), v: c.quyenV });
  await page.goto(`${base}/r/${REPORT}`); await page.untilInFrame('document.querySelectorAll(".dxd tbody tr").length', 'the rows');
  const all = await page.inFrame(SEEN); assert.deepEqual([all.n, all.stores.length], [360, 3]); await shot('detail-report');
  assert.match(await page.inFrame('document.querySelector(".dxd-w").textContent'), /^Charts as of .+ · Rows as of \d\d:\d\d Refresh$/);
});

it('somebody with one store sees the rows of that store, and cannot look up another one', async () => {
  const ana = await browser.page({ headers: as(ANA) });
  try {
    await ana.size(390, 800); await ana.goto(`${base}/r/${REPORT}`); await ana.untilInFrame('document.querySelectorAll(".dxd tbody tr").length', 'the rows');
    const own = await ana.inFrame(SEEN); assert.deepEqual([own.n, own.stores], [120, ['Pier 1']]); await shot('detail-phone', ana);
    assert.ok(await ana.inFrame('document.documentElement.scrollWidth<=innerWidth'), 'the page is not wider than the phone');
    await find((c) => ana.inFrame(c), 'order_no', 'A-4999'); await ana.untilInFrame('document.querySelector(".dxd-e")', 'no rows'); assert.match((await ana.inFrame(SEEN)).empty, /No rows match/);
    await ana.inFrame('document.querySelector(".dxd [data-rm]").click()'); await ana.untilInFrame('document.querySelectorAll(".dxd tbody tr").length===120', 'their rows');
    await find((c) => ana.inFrame(c), 'order_no', 'A-3002'); await ana.untilInFrame('document.querySelectorAll(".dxd tbody tr").length===1', 'an old order of their own');
    // The code of the page itself cannot ask Dixi: only the page around it does.
    assert.equal(await ana.inFrame(`fetch(${JSON.stringify(`${base}/r/${REPORT}/_rows`)},{method:'POST',body:'{}'}).then(()=>'open',()=>'closed')`), 'closed');
  } finally { await ana.close(); }
});
