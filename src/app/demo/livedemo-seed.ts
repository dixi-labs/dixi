// livedemo-seed.ts — what the copy of the public live demo is filled with (livedemo-host.ts): the sample reports of «Getting started»
// and the company around them. Harbor Lane Market, its people, addresses and servers do not exist; «.example» never will.
// A step that fails is said in the log and left out: a demo without one screen is better than no demo.

import type { Dict, Fn } from '../types/core.js';
import fs = require('node:fs');
import path = require('node:path');
import tz = require('../lib/tz.js');

const DOMAIN = 'harborlane.example', ORG = 'Harbor Lane Market', ADMIN = `demo@${DOMAIN}`, DAY = 86400000;
const at = (n: string) => `${n}@${DOMAIN}`;
const PEOPLE: [string, string, number, string][] = [                          // address, name, opens a day, days off the ledger
  ['ana.reyes', 'Ana Reyes', 5, ''], ['ben.carter', 'Ben Carter', 4, ''], ['chloe.martin', 'Chloe Martin', 3, ''], ['david.kim', 'David Kim', 3, ''],
  ['store.riverside', 'Riverside store', 2, ''], ['store.midtown', 'Midtown store', 2, ''], ['store.bayfront', 'Bayfront store', 1, ''], ['emma.novak', 'Emma Novak', 1, '']];
const LIVE = 'sample-sales', PAGES = ['sales-weekly', 'store-scorecard', 'inventory-health'];       // samples: the one that refreshes, and finished pages

/** Returns the ids of the reports in the demo. */
async function fill({ call, log, sleep, copyReports, upload, sets }: { call: Fn; log: Fn; sleep: Fn; copyReports: Fn; upload: Fn; sets: Dict[] }): Promise<string[]> {
  const failed: string[] = [];
  const step = async (name: string, f: Fn) => { try { return await f(); } catch (e) { failed.push(name); log(`${name}: ${e.message}`); return null; } };
  const post = (p: string, b: any) => call('POST', p, b);
  const report = async (id: string) => (await call('GET', '/_cockpit')).reports.find((r: Dict) => r.id === id);

  await step('refreshable sample', () => post('/_samples/install', { only: 'live' }));
  // The reports of the real Dixi that everybody may open; then the sample pages it does not have.
  const taken: string[] = (await step('public reports', () => copyReports(new Set([LIVE])))) || [];
  await step('sample pages', async () => {
    // In the image they are in samples/static (Dockerfile), in a checkout next to app/.
    const dir = [path.join(__dirname, '..', 'samples', 'static'), path.join(__dirname, '..', '..', 'samples', 'dist')].find((d) => fs.existsSync(path.join(d, 'manifest.json'))) || '';
    for (const m of JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8')) as Dict[]) {
      if (!PAGES.includes(m.id) || taken.includes(m.id)) continue;
      await post('/_external', { id: m.id, title: m.title, note: 'Sample report with fictional data.' });
      await upload(m.id, tz.day(Date.now()), fs.readFileSync(path.join(dir, `${m.id}.html`)));
      taken.push(m.id);
    }
  });
  const all = [...taken, LIVE];
  await step('profile', () => post('/_profile', { name: 'Demo admin' }));
  await step('groups', async () => {
    await post('/_groups', { id: 'store-managers', ten: 'Store managers', moTa: 'One address per store', loai: 'tay', emails: ['store.riverside', 'store.midtown', 'store.bayfront'].map(at).join(',') });
    await post('/_groups', { id: 'finance', ten: 'Finance', moTa: 'Agrees the numbers', loai: 'tay', emails: ['ana.reyes', 'chloe.martin'].map(at).join(',') });
    await post('/_groups', { id: 'leadership', ten: 'Leadership', moTa: '', loai: 'tay', emails: ['david.kim', 'emma.novak'].map(at).join(',') });
  });
  const who = (kieu: string, id: string, vai: string) => ({ kieu, id: kieu === 'nguoi' ? at(id) : id, vai, den: '' });
  const grants: Dict<Dict[]> = {
    'sales-weekly': [who('nguoi', 'ana.reyes', 'chu'), who('nhom', 'leadership', 'xem'), who('nhom', 'finance', 'sua')],
    'store-scorecard': [who('nguoi', 'ben.carter', 'chu'), who('nhom', 'store-managers', 'xem'), who('nhom', 'leadership', 'xem')],
    'inventory-health': [who('nguoi', 'ben.carter', 'chu'), who('nguoi', 'chloe.martin', 'xem')],
    'sample-sales': [who('nguoi', 'ana.reyes', 'chu'), who('nhom', 'store-managers', 'xem'), who('nhom', 'finance', 'sua'), who('nhom', 'leadership', 'xem')],
  };
  for (const id of all) await step(`access ${id}`, async () => post('/_grants', { id, v: (await report(id)).quyenV, ds: grants[id] || [who('nguoi', 'ana.reyes', 'chu'), { kieu: 'all', id: '', vai: 'xem', den: '' }] }));
  await step('schedule', () => post('/_schedule', { id: LIVE, daily: { enabled: true, times: ['07:00'] }, weekly: { enabled: false }, monthly: { enabled: false }, dates: { enabled: false } }));
  await step('rows by person', async () => {
    for (const [name, region] of [['store.riverside', 'North'], ['store.midtown', 'Central'], ['store.bayfront', 'South']]) await post('/_scopes/add', { who: at(name), dimension: 'region', values: [region], note: 'Region of the store' });
    for (const g of ['group:finance', 'group:leadership']) await post('/_scopes/add', { who: g, dimension: 'region', values: ['*'] });
  });
  await step('connections', async () => {
    const make = (id: string, name: string, type: string, config: Dict, secret: Dict) => post('/_connections', { id, name, type, config, secret, isNew: true, dung: [{ kieu: 'nhom', id: 'finance' }] });
    await make('sales-warehouse', 'Sales warehouse', 'postgres', { host: 'warehouse.harborlane.example', port: '5432', database: 'sales', user: 'dixi_reader', sslMode: 'require' }, { password: 'not-a-real-password' });
    await make('finance-lake', 'Finance lake', 'databricks', { host: 'finance.harborlane.example', warehouseId: 'a1b2c3d4e5f60718', catalog: 'finance', schema: 'gold' }, { token: 'not-a-real-token' });
    await make('inventory', 'Inventory', 'sqlserver', { host: 'inventory.harborlane.example', port: '1433', database: 'stock', user: 'dixi_reader' }, { password: 'not-a-real-password' });
  });
  const source = { conn: 'dixi', kind: 'table', schema: 'main', table: 'sample_sales' };
  const model = await step('model', async () => (await post('/_models/save', { model: { name: 'Harbor Lane sales', description: 'Sales per month, store and category. Fictional data.', source,
    columns: [{ name: 'month', label: 'Month', type: 'date' }, { name: 'region', label: 'Region', drill: 'store' }, { name: 'store', label: 'Store' }, { name: 'category', label: 'Category' },
      { name: 'revenue', label: 'Revenue', format: 'money' }, { name: 'orders', label: 'Orders' }, { name: 'shrinkage', label: 'Shrinkage', format: 'money' }],
    calcs: [{ name: 'Average order value', expr: 'SUM([Revenue]) / SUM([Orders])', format: 'money', status: 'approved', description: 'Revenue per order' }],
    build: [{ kieu: 'nhom', id: 'finance' }] } })).model);
  if (model) await step('metrics', async () => {
    await post('/_metrics/dept', { id: 'finance', name: 'Finance', owners: at('ana.reyes') });
    const metric = async (id: string, name: string, expr: string, format: string, desc: string) => { const m = await post('/_metrics/save', { id, name, kind: 'model', model: model.id, expr, format, desc }); return m; };
    for (const [id, name, expr, format, desc] of [['net_revenue', 'Net revenue', 'SUM([Revenue])', 'money', 'Sales after returns, without tax.'], ['orders', 'Orders', 'SUM([Orders])', 'number', 'Number of paid orders.'],
      ['shrinkage_rate', 'Shrinkage rate', 'SUM([Shrinkage]) / SUM([Revenue])', 'pct', 'Shrinkage as a share of net revenue.']]) { await metric(id, name, expr, format, desc); await post('/_metrics/certify', { ref: id, n: 1 }); }
    await metric('basket', 'Average basket', 'SUM([Revenue]) / SUM([Orders])', 'money', 'Net revenue per order. Waiting for Finance.');
  });
  await step('handbook', async () => {
    for (const text of ['«Net revenue» means sales after returns, without tax. Every report uses this one unless its title says otherwise.', 'A store that opened less than 12 months ago is left out of comparisons with the previous year.']) {
      const x = await post('/_handbook/save', { kind: 'term', text, always: true, tables: [] }); await post('/_handbook/approve', { id: x.id, at: x.draft.at });
    }
  });
  await step('data entry', async () => {
    await post('/_datasets/save', { isNew: true, code: 'store_targets', name: 'Store targets', description: 'Revenue target per store and month', mode: 'append', columns: [{ name: 'Store', type: 'STRING' }, { name: 'Month', type: 'DATE' }, { name: 'Target', type: 'NUMBER' }] });
    const c = await post('/_datasets/check', { code: 'store_targets', fileName: 'store-targets.csv', b64: Buffer.from('Store,Month,Target\n' + ['Riverside', 'Old Town', 'Midtown', 'Bayfront'].map((s, i) => `Harbor Lane ${s},2027-01-01,${64000 + i * 3500}`).join('\n') + '\n').toString('base64') });
    await post('/_datasets/commit', { token: c.token });
    await post('/_datasets/save', { isNew: true, code: 'store_visits', name: 'Store visit check', description: 'Filled in by area managers', mode: 'append', columns: [{ name: 'Store', type: 'STRING' }, { name: 'Score', type: 'INTEGER' }] });
    await post('/_datasets/form/save', { code: 'store_visits', title: 'Store visit check', intro: '', enabled: true, audience: 'all', destination: 'portal', sections: [],
      questions: [{ id: 'q1', column: 'Store', label: 'Which store?', type: 'text', required: true }, { id: 'q2', column: 'Score', label: 'Shelves in order', type: 'rating', required: false, scale: { min: 1, max: 5 } }] });
    for (const [Store, Score] of [['Harbor Lane Riverside', '4'], ['Harbor Lane Midtown', '5']]) await post('/_datasets/row', { code: 'store_visits', values: { Store, Score } });
  });
  const channel = await step('channels', () => post('/_telegram/hook', { name: 'Leadership', kind: 'slack', url: 'https://hooks.slack.com/services/' + ['T00000000', 'B00000000', 'NotARealWebhookAddress00'].join('/') }));
  if (channel) await step('deliveries', () => post('/_telegram/job', { id: 'weekly-sales', report: 'sales-weekly', hook: channel.id, repeat: 'weekly', weekdays: [1], time: '08:00', note: 'For the Monday meeting' }));
  await step('share link', () => post('/_shares', { report: 'inventory-health', days: 30, note: 'Supplier review' }));

  await step('workspace', () => post('/_sets', { id: 'weekly-pack', ten: 'Harbor Lane: weekly pack', moTa: 'What the Monday meeting looks at', nhom: [{ ten: 'Sales', items: ['sales-weekly', LIVE] }, { ten: 'Stores', items: ['store-scorecard', 'inventory-health'] }] }));
  for (const s of sets) if (s && s.id !== 'weekly-pack') await step(`workspace ${s.id}`, () => post('/_sets', { id: s.id, ten: s.ten, moTa: s.moTa || '', nhom: s.nhom }));
  // The refreshable sample builds itself: wait until its first numbers are there.
  for (let i = 0; i < 90; i++) { const r = await report(LIVE).catch((): null => null); if (!r || r.ready || r.phase === 'loi') break; await sleep(1000); }
  if (failed.length) log(`left out: ${failed.join(', ')}`);
  return all;
}

/** The past: 30 days of opens and visits, tested connections, deliveries. The same on every reset, seen from today.
 *  And the codes and kinds of the public reports, so the demo lists them in the same groups as the real Dixi. */
function files(DATA: string, ids: string[], list: Dict | null) {
  const read = (f: string, none: any) => { try { return JSON.parse(fs.readFileSync(path.join(DATA, f), 'utf8')); } catch { return none; } };
  const write = (f: string, v: any) => fs.writeFileSync(path.join(DATA, f), JSON.stringify(v), { mode: 0o600 });
  const codes = read('codes.json', {}), kindOf = read('tags.json', {}), kinds = read('kinds.json', {});
  const shown = ((list && list.reports) || []).filter((r: Dict) => ids.includes(r.id));
  const taken = new Set(shown.map((r: Dict) => r.ma));
  for (const id of Object.keys(codes)) if (taken.has(codes[id])) delete codes[id];         // a sample in the way gets the next free code
  for (const r of shown) {
    if (r.ma) codes[r.id] = r.ma;
    // Only kinds in use here: the other names are nobody's business outside.
    if (r.tag && list!.kinds[r.tag]) { kindOf[r.id] = r.tag; kinds[r.tag] = list!.kinds[r.tag]; }
  }
  write('codes.json', codes); write('tags.json', kindOf); write('kinds.json', kinds);
  const now = Date.now(), day = (n: number) => tz.day(now - n * DAY);
  const opens: Dict = { tong: 0, dong: [], ngay: {} }, seen: Dict = {};
  let r = 7; const rnd = () => { r = (r * 1103515245 + 12345) % 2147483648; return r / 2147483648; };
  for (let n = 45; n >= 1; n--) {
    const d = day(n), weekend = [0, 6].includes(new Date(d + 'T00:00:00Z').getUTCDay()), b: Dict = opens.ngay[d] = {};
    for (const [a, , often] of PEOPLE) for (const id of ids) {
      const k = Math.floor(rnd() * (often + 1) * (weekend ? 0.35 : 1) * (id === 'sales-weekly' || id === LIVE ? 1 : 0.4));
      if (!k) continue;
      (b[id] || (b[id] = {}))[at(a)] = k; opens.tong += k;
      if (n <= 2) opens.dong.push({ luc: new Date(now - n * DAY).toISOString(), lucVN: `${d} 0${7 + Math.floor(rnd() * 3)}:${String(10 + Math.floor(rnd() * 49))}:00`, id, ky: '', ai: at(a), status: 200, encoding: 'gzip', bytes: 90000, msHeader: 20, msXong: 140 + Math.floor(rnd() * 700) });
    }
  }
  PEOPLE.forEach(([a, name], i) => { seen[at(a)] = { ten: name, ngay: day(i < 5 ? 1 : i - 2), lan: now - (i < 5 ? 1 : i - 2) * DAY, docDen: 0 }; });
  write('usage.json', opens);
  write('seen.json', Object.assign(seen, read('seen.json', {})));
  const c = read('connections.json', null);
  if (c && Array.isArray(c.items)) { c.items.forEach((x: Dict, i: number) => { x.lastTest = { ok: true, at: now - (i + 1) * 3600000, ms: 180 + i * 95, error: '' }; }); write('connections.json', c); }
  const t = read('telegram.json', null);
  if (t && Array.isArray(t.log)) { t.log = [2, 9, 16].map((n) => ({ at: now - n * DAY, job: 'weekly-sales', report: 'sales-weekly', why: 'schedule', ms: 640, ok: true })); write('telegram.json', t); }
}

export = { ADMIN, ORG, DOMAIN, fill, files };
