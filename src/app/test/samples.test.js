'use strict';
// «Load samples» on a new installation: what a new customer sees first. The report that refreshes must build, look current, and show
// each person only their own region.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { freePort } = require('./lib/port.js');

const APP = path.join(__dirname, '..'), SECRET = 'samples-test-secret', ADMIN = 'admin@example.com', ANA = 'ana@example.com', BEN = 'ben@example.com';
let PORT = 0, child = null, work = '', logs = '';
async function call(pathname, { as = ADMIN, body } = {}) {
  const headers = { 'x-dixi-proxy-secret': SECRET, 'x-remote-user': as };
  if (body !== undefined) headers['content-type'] = 'application/json';
  const r = await fetch(`http://127.0.0.1:${PORT}${pathname}`, { method: body === undefined ? 'GET' : 'POST', headers, body: body === undefined ? undefined : JSON.stringify(body), redirect: 'manual' });
  const text = await r.text(); let json = null; try { json = JSON.parse(text); } catch (e) { /* not JSON */ }
  return { status: r.status, text, json };
}
const post = (p, body, as) => call(p, { body, as });
const report = async (as) => (await call('/_cockpit', { as })).json.reports.find((x) => x.id === 'sample-sales');

test.before(async () => {
  work = fs.mkdtempSync(path.join(os.tmpdir(), 'dixi-samples-')); PORT = await freePort();
  const env = Object.assign({}, process.env, { PORT: String(PORT), DIXI_BIND: '127.0.0.1', WORK_DIR: work, DATA_DIR: path.join(work, '_data'),
    DIXI_PROXY_SECRET: SECRET, ADMIN_EMAILS: ADMIN, DIXI_SECRET_KEY: 'k'.repeat(44), NODE_ENV: 'test' });
  child = spawn(process.execPath, ['-r', './dixi-auth.js', 'server.js'], { cwd: APP, env, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.on('data', (b) => { logs += b; }); child.stderr.on('data', (b) => { logs += b; });
  for (let i = 0; i < 600; i++) {
    try { if ((await fetch(`http://127.0.0.1:${PORT}/healthz`)).ok) break; } catch (e) { /* not up yet */ }
    if (child.exitCode !== null) throw new Error('Dixi did not start:\n' + logs.slice(-3000));
    await new Promise((r) => setTimeout(r, 100));
  }
});
test.after(() => { if (child) child.kill(); try { fs.rmSync(work, { recursive: true, force: true }); } catch (e) { /* ignore */ } });

test('samples: four reports in one click, the first with charts and its table, none of them marked as behind', async () => {
  const a = await post('/_samples/install', {});
  assert.equal(a.status, 200, a.text); assert.equal(a.json.added.length, 4, a.text); assert.equal(a.json.table, true);
  let r = null;
  for (let i = 0; i < 240; i++) { r = await report(); if (r && (r.ready || r.error)) break; await new Promise((ok) => setTimeout(ok, 250)); }
  assert.ok(r && r.ready, `${r && r.error}\n${logs.slice(-2000)}`);
  assert.equal(r.age.text, 'Today', JSON.stringify(r.age)); assert.equal(r.age.late, false);
  const page = await call('/r/sample-sales');
  assert.equal(page.status, 200); assert.match(page.text, /id="dixi-page"/); assert.match(page.text, /Harbor Lane Market/);
  const h = await call('/_health'); assert.doesNotMatch(h.text, /"key":"report:sample-/, 'a new installation starts with a warning');
});

test('samples: Explore opens on the sales at once; loading again adds nothing, also after the model was deleted', async () => {
  const list = async () => (await call('/_models/list')).json.models, [m, ...more] = await list();
  assert.equal(m.name, 'Harbor Lane sales'); assert.deepEqual(more, []);
  const q = await post('/_models/query', { id: m.id, spec: { dims: [{ col: 'region' }], measures: [{ calc: 'Average order value' }, { col: 'revenue', fn: 'sum' }] } });
  assert.equal(q.status, 200, q.text); assert.equal(q.json.rows.length, 3, q.text);
  assert.equal((await post('/_samples/install', {})).json.model, false); assert.equal((await list()).length, 1);
  await post('/_models/delete', { id: m.id }); await post('/_samples/install', {}); assert.deepEqual(await list(), []);
  assert.equal((await post('/_models/restore', { id: m.id })).status, 200);
});

test('samples: shared with two people, each sees their own region; without a rule, nothing', async () => {
  const r = await report();
  const person = (id) => ({ kieu: 'nguoi', id, vai: 'xem', den: '' });
  const g = await post('/_grants', { id: 'sample-sales', ds: r.quyen.concat([person(ANA), person(BEN)]), v: r.quyenV }); assert.equal(g.status, 200, g.text);
  assert.equal((await call('/_rls?id=sample-sales')).json.without.length, 2, 'the owner is told who has no rule');
  const s = await post('/_rls', { id: 'sample-sales', rules: [{ kieu: 'nguoi', id: ANA, values: ['North'] }] }); assert.equal(s.status, 200, s.text);
  const ana = (await call('/_rls/try?id=sample-sales&who=' + ANA)).json, ben = (await call('/_rls/try?id=sample-sales&who=' + BEN)).json;
  assert.match(JSON.stringify(ana), /region: North/); assert.doesNotMatch(JSON.stringify(ana), /South/);
  assert.match(ben.text, /no data/);
  // Ana only ever opens the link of the report: that is a visit too. Ben never came.
  const seen = async (e) => (await call('/_people')).json.people.find((p) => p.email === e).lastSeen;
  assert.equal(await seen(ANA), ''); assert.equal((await call('/r/sample-sales', { as: ANA })).status, 200);
  assert.match(await seen(ANA), /^\d{4}-\d{2}-\d{2}$/); assert.equal(await seen(BEN), '');
});

test('months written without a day («2026-07») are grouped like full dates', () => {
  const { DatabaseSync } = require('node:sqlite'), Q = require('../query/sql.js');
  const db = new DatabaseSync(':memory:'); db.exec("CREATE TABLE s (m TEXT); INSERT INTO s VALUES ('2026-07'), ('2026-07-15'), ('2026-08')");
  const e = Q.bucket('dixi', 'm', 'month');
  assert.deepEqual(db.prepare(`SELECT ${e} AS k, COUNT(*) AS n FROM s GROUP BY 1 ORDER BY 1`).all().map((x) => [x.k, Number(x.n)]), [['2026-07-01', 2], ['2026-08-01', 1]]);
  db.close();
});

test('help: guides by reader and task, every guide listed once, pictures served', async () => {
  const { groups, list } = require('../system/help.js');
  const g = groups();
  assert.deepEqual([...new Set(g.map((x) => x.who))], ['Users', 'Admins', 'Developers'], 'a guide under «More» needs a place in GROUPS');
  assert.deepEqual(g.flatMap((x) => x.items.map((d) => d.name)).sort(), list().map((d) => d.name), 'none missing, none twice');
  const index = await call('/help/', { as: ANA });
  assert.equal(index.status, 200);
  let pictures = 0;
  for (const d of list()) {
    const page = await call('/help/' + d.name, { as: ANA });
    assert.equal(page.status, 200, d.name);
    for (const m of page.text.matchAll(/<img src="([^"]+)" alt="([^"]*)"/g)) {
      assert.ok(m[2], 'every picture has a description');
      const r = await fetch(`http://127.0.0.1:${PORT}/help/${m[1]}`, { headers: { 'x-dixi-proxy-secret': SECRET, 'x-remote-user': ANA } });
      assert.equal(r.status, 200, m[1]); assert.equal(r.headers.get('content-type'), 'image/png'); pictures++;
    }
  }
  assert.ok(pictures >= 6);
  for (const bad of ['/help/img/nope.png', '/help/img/..%2F..%2Fserver.js', '/help/img/x.svg']) assert.equal((await call(bad, { as: ANA })).status, 404, bad);
});

test('help: the sample files of the guides are served, and nothing else', async () => {
  const names = new Set();
  for (const d of require('../system/help.js').list()) for (const m of (await call('/help/' + d.name, { as: ANA })).text.matchAll(/href="(files\/[^"]+)"/g)) names.add(m[1]);
  assert.ok(names.size >= 6, 'the examples have files');
  for (const f of names) {
    const r = await fetch(`http://127.0.0.1:${PORT}/help/${f}`, { headers: { 'x-dixi-proxy-secret': SECRET, 'x-remote-user': ANA } });
    assert.equal(r.status, 200, f); assert.match(r.headers.get('content-disposition'), /^attachment/, f); assert.ok((await r.arrayBuffer()).byteLength > 500, f);
  }
  for (const bad of ['/help/files/nope.csv', '/help/files/..%2FREADME.md', '/help/files/..%2F..%2Fserver.js', '/help/files/']) assert.equal((await call(bad, { as: ANA })).status, 404, bad);
});

test('help: a picture comes from the img/ folder only', () => {
  const { render } = require('../system/help.js');
  assert.match(render('![A "x"](img/a.png)'), /<img src="img\/a\.png" alt="A &quot;x&quot;" loading="lazy">/);
  for (const u of ['https://example.com/a.png', 'img/../a.png', 'javascript:alert(1)', 'img/a.svg']) assert.doesNotMatch(render('![a](' + u + ')'), /<img/, u);
});

test('help: <https://…> becomes a link, anything else in < > stays text; Vietnamese headings keep readable anchors', () => {
  const { render } = require('../system/help.js');
  assert.match(render('Open <https://localhost:8443/a?b=1&c=2>.'), /<a href="https:\/\/localhost:8443\/a\?b=1&amp;c=2" target="_blank" rel="noopener">/);
  for (const bad of ['<javascript:alert(1)>', '<script>x</script>', '<https://a.b/"onclick=x>']) assert.doesNotMatch(render(bad), /<script|href="javascript|"onclick/, bad);
  assert.match(render('## Chia sẻ và phân quyền'), /id="chia-se-va-phan-quyen"/);
  assert.match(render('## Đưa cho AI'), /id="dua-cho-ai"/);
});
