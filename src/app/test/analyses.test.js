// Saved analyses: who may open, change and share one, that nobody's save overwrites another's, and that filter values
// outside a reader's rows never leave the server.
//
//   cd app && node --test test/analyses.test.js
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Readable } = require('node:stream');
const A = require('../explore/analyses.js');
const hide = require('../query/scopevalues.js');

const OWNER = { email: 'ann@example.com' }, BOB = { email: 'bob@example.com' }, EVE = { email: 'eve@example.com' }, ADMIN = { email: 'admin@example.com' }, GUEST = { email: 'guest' };
const COLS = [{ name: 'store', label: 'Store', type: 'string', role: 'dimension' }, { name: 'day', label: 'Day', type: 'date', role: 'dimension' }, { name: 'sales', label: 'Net sales', type: 'number', role: 'measure', agg: 'sum' }];
const MODELS = { m1: { id: 'm1', name: 'Sales', owner: OWNER.email, columns: COLS, calcs: [], rls: { column: 'store' }, build: [{ kieu: 'nguoi', id: BOB.email }] }, m2: { id: 'm2', name: 'Demo', owner: OWNER.email, columns: COLS, calcs: [], guest: true, build: [] } };
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'dixi-an-'));
const start = () => A.init({ DATA, isAdmin: (u) => u.email === ADMIN.email, isGuest: (u) => u.email === 'guest', groups: () => [{ id: 'g1', name: 'Buyers' }], inGroup: (g, e) => g === 'g1' && [BOB.email, EVE.email].includes(e),
  models: { get: (id) => MODELS[id], build: (u, m) => (u.email === 'guest' ? !!m.guest : [m.owner, ADMIN.email].includes(u.email) || m.build.some((g) => g.id === u.email)), scopeOf: (u, m) => (m.rls && u.email === BOB.email ? ['Store 01'] : null) } });
start();
test.after(() => fs.rmSync(DATA, { recursive: true, force: true }));

function call(user, url, body) {
  return new Promise((resolve) => {
    const req = Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]);
    req.method = body === undefined ? 'GET' : 'POST'; req.headers = { 'content-type': 'application/json' };
    const res = { writeHead: (s) => { res.status = s; }, end: (t) => resolve({ status: res.status, text: t, json: JSON.parse(t) }) };
    assert.equal(A.api(req, res, new URL('http://x' + url), user), true);
  });
}
const view = (vals, more) => ({ name: 'By store', S: Object.assign({ sh: { rows: [{ id: 'a', f: 'c:store' }], label: [{ id: 'b', f: 'c:sales', agg: 'sum' }], filters: vals ? [{ id: 'f', f: 'c:store', vals }] : [] } }, more) });
const save = (u, o) => call(u, '/_analyses/save', Object.assign({ name: 'Ranking', model: 'm1', views: [view()], cur: 0 }, o));

test('saved here, opened there: the same views, after a restart too', async () => {
  const s = await save(OWNER, { views: [view(['Store 01']), { name: 'Trend', S: { sh: { cols: [{ id: 'c', f: 'c:day', level: 'month' }] }, mark: 'line' } }], cur: 1 });
  assert.equal(s.status, 200, s.text); const id = s.json.analysis.id; start();
  const g = (await call(OWNER, '/_analyses/get?id=' + id)).json.analysis;
  assert.deepEqual([g.name, g.modelName, g.cur, g.rev, g.views.map((v) => v.name), g.views[1].S.mark, g.views[0].S.sh.filters[0].vals], ['Ranking', 'Sales', 1, 1, ['By store', 'Trend'], 'line', ['Store 01']]);
  assert.equal((await call(BOB, '/_analyses/get?id=' + id)).status, 404, 'private until shared');
  assert.deepEqual((await call(BOB, '/_analyses/list')).json.analyses, []);
  assert.deepEqual((await call(ADMIN, '/_analyses/list')).json.analyses, [], 'an admin’s own list stays their own'); assert.equal((await call(ADMIN, '/_analyses/list?all=1')).json.analyses.length, 1);
  assert.equal((await call(BOB, '/_analyses/list?all=1')).json.analyses.length, 0);
});

test('Can view cannot change, not even through the address; Can edit can; only the owner shares and deletes', async () => {
  const id = (await save(OWNER)).json.analysis.id, grant = (role) => call(OWNER, '/_analyses/share', { id, grants: [{ kieu: 'nhom', id: 'g1', role }] });
  await grant('view');
  assert.equal((await save(BOB, { id, rev: 1 })).status, 403); assert.equal((await call(BOB, '/_analyses/rename', { id, name: 'x' })).status, 403);
  assert.equal((await call(BOB, '/_analyses/delete', { id })).status, 403); assert.equal((await call(BOB, '/_analyses/restore', { id, n: 1 })).status, 403); assert.equal((await call(BOB, '/_analyses/versions?id=' + id)).status, 403);
  assert.equal((await call(BOB, '/_analyses/share', { id, grants: [{ kieu: 'nguoi', id: BOB.email, role: 'edit' }] })).status, 403);
  await grant('edit');
  assert.equal((await save(BOB, { id, rev: 1, name: 'Ranking 2' })).json.analysis.rev, 2);
  assert.equal((await call(BOB, '/_analyses/delete', { id })).status, 403); assert.equal((await call(BOB, '/_analyses/get?id=' + id)).json.analysis.grants, undefined, 'who else has it is the owner’s to see');
  assert.equal((await call(OWNER, '/_analyses/share', { id, grants: [{ kieu: 'nguoi', id: 'nobody' }] })).status, 422);
});

test('two people save at the same time: the second is told, nothing is lost', async () => {
  const id = (await save(OWNER)).json.analysis.id; await call(OWNER, '/_analyses/share', { id, grants: [{ kieu: 'nguoi', id: BOB.email, role: 'edit' }] });
  const [a, b] = await Promise.all([save(OWNER, { id, rev: 1, views: [view(null, { mark: 'bar' })] }), save(BOB, { id, rev: 1, views: [view(null, { mark: 'line' })] })]);
  assert.deepEqual([a.status, b.status].sort(), [200, 409]);
  const lost = a.status === 409 ? a : b; assert.equal(lost.json.conflict, true); assert.match(lost.json.error, /saved this analysis while you were working/);
  assert.equal((await call(OWNER, '/_analyses/get?id=' + id)).json.analysis.rev, 2);
});

test('the newest 20 versions stay; an earlier one comes back as a new version; the trash gives back', async () => {
  const id = (await save(OWNER)).json.analysis.id;
  for (let rev = 1; rev <= 21; rev++) assert.equal((await save(OWNER, { id, rev, views: [view(null, { mark: 'm' + rev })] })).status, 200);
  const v = (await call(OWNER, '/_analyses/versions?id=' + id)).json.versions; assert.deepEqual([v.length, v[0].n, v[19].n], [20, 22, 3]);
  assert.equal(fs.readdirSync(path.join(DATA, 'analyses', id)).filter((f) => /^v/.test(f)).length, 20);
  assert.equal((await call(OWNER, `/_analyses/get?id=${id}&n=2`)).status, 404); assert.equal((await call(OWNER, `/_analyses/get?id=${id}&n=5`)).json.analysis.views[0].S.mark, 'm4');
  assert.equal((await call(OWNER, '/_analyses/restore', { id, n: 5 })).json.analysis.rev, 23); assert.equal((await call(OWNER, '/_analyses/get?id=' + id)).json.analysis.views[0].S.mark, 'm4');
  await call(OWNER, '/_analyses/delete', { id }); assert.equal((await call(OWNER, '/_analyses/get?id=' + id)).status, 404);
  assert.ok((await call(OWNER, '/_analyses/list')).json.deleted.some((x) => x.id === id)); assert.equal((await call(BOB, '/_analyses/restore', { id })).status, 404);
  assert.equal((await call(OWNER, '/_analyses/restore', { id })).status, 200); assert.equal((await call(OWNER, '/_analyses/get?id=' + id)).json.analysis.rev, 23);
});

test('sharing an analysis does not share its model: the name and whom to ask, and the owner is told beforehand', async () => {
  const id = (await save(OWNER, { views: [view(['Store 07'])] })).json.analysis.id, grants = [{ kieu: 'nguoi', id: EVE.email, role: 'view' }, { kieu: 'nguoi', id: BOB.email, role: 'view' }, { kieu: 'nhom', id: 'g1', role: 'view' }];
  const c = await call(OWNER, '/_analyses/share', { id, grants, check: true }); assert.deepEqual(c.json.cannotOpen, [EVE.email, 'Buyers']);
  assert.equal((await call(EVE, '/_analyses/get?id=' + id)).status, 404, 'a check shares nothing'); await call(OWNER, '/_analyses/share', { id, grants });
  const e = await call(EVE, '/_analyses/get?id=' + id); assert.equal(e.json.analysis.open, false); assert.equal(e.json.analysis.modelOwner, OWNER.email); assert.equal(e.json.analysis.views, 1); assert.doesNotMatch(e.text, /Store 07|"Sales"/);
  const l = (await call(EVE, '/_analyses/list')).json; assert.equal(l.analyses.find((x) => x.id === id).open, false); assert.deepEqual(l.groups.map((g) => g.id), ['g1']); assert.deepEqual((await call(OWNER, '/_analyses/list')).json.groups, []);
  assert.equal((await save(EVE)).status, 404, 'no analysis on a model one may not use');
});

test('filter values outside the reader’s rows are taken out before they leave, and cannot be saved away for the others', async () => {
  const locals = [{ name: 'Tier', expr: '', def: { kind: 'group', col: 'Store', groups: [{ name: 'Flagship', values: ['Store 01', 'Store 07'] }, { name: 'Small', values: ['Store 09'] }], other: 'Other', rest: ['Store 11'] } },
    { name: 'Mine', expr: 'IF [Store] = "Store 01" OR [Store] IN ("Store 07", \'Store 12\') THEN "yes" ELSE "Store 07 rest" END' }, { name: 'Sum', expr: 'SUM(IF [store] = "Store 13" THEN [Net sales] ELSE 0 END)' }, { name: 'Kind', expr: 'IF [Net sales] > 5 THEN "Large" ELSE "Small" END' }];
  const id = (await save(OWNER, { views: [view(['Store 01', 'Store 07'], { locals }), view(['Store 08'])] })).json.analysis.id;
  await call(OWNER, '/_analyses/share', { id, grants: [{ kieu: 'nguoi', id: BOB.email, role: 'edit' }] });
  const r = await call(BOB, '/_analyses/get?id=' + id), g = r.json.analysis;
  assert.doesNotMatch(r.text.replace('Store 07 rest', ''), /Store (07|08|09|11|12|13)/); assert.ok(g.removed >= 7);
  assert.deepEqual(g.views[0].S.sh.filters[0].vals, ['Store 01']); assert.deepEqual(g.views[1].S.sh.filters[0].vals, [hide.GONE], 'an emptied filter shows nothing, not everything');
  assert.deepEqual(g.views[0].S.locals[0].def.groups.map((x) => x.name), ['Flagship', 'Small']); assert.equal(g.views[0].S.locals[3].expr, locals[3].expr, 'other formulas are untouched');
  assert.doesNotMatch((await call(BOB, `/_analyses/get?id=${id}&n=1`)).text.replace('Store 07 rest', ''), /Store 07/);
  const s = await save(BOB, { id, rev: 1, views: g.views }); assert.equal(s.status, 403); assert.match(s.json.error, /outside your scope/); assert.equal((await call(BOB, '/_analyses/restore', { id, n: 1 })).status, 403);
  assert.match((await call(OWNER, '/_analyses/get?id=' + id)).text, /Store 09/); assert.equal((await save(BOB, { views: g.views, name: 'My copy' })).status, 200);
});

test('limits, the live demo, and a model that is gone', async () => {
  assert.equal((await save(OWNER, { views: [] })).status, 422); assert.equal((await save(OWNER, { views: Array(21).fill(view()) })).status, 422); assert.equal((await save(OWNER, { name: ' ' })).status, 422);
  assert.match((await save(OWNER, { views: [view(Array(20000).fill('a long store name'))] })).json.error, /too large/);
  assert.equal((await save(GUEST, { model: 'm2' })).status, 403); const id = (await save(OWNER, { model: 'm2' })).json.analysis.id;
  assert.equal((await call(GUEST, '/_analyses/get?id=' + id)).status, 404); await call(OWNER, '/_analyses/share', { id, grants: [{ kieu: 'all', role: 'edit' }] });
  const g = (await call(GUEST, '/_analyses/get?id=' + id)).json.analysis; assert.equal(g.canEdit, false); assert.equal(g.views.length, 1);
  assert.equal((await call({}, '/_analyses/list')).status, 403);
  const m = MODELS.m2; delete MODELS.m2; const h = (await call(OWNER, '/_analyses/list')).json.analyses.find((x) => x.id === id); assert.deepEqual([h.open, h.modelGone], [false, true]); MODELS.m2 = m;
  assert.equal((await call(OWNER, '/_analyses/list')).json.analyses.find((x) => x.id === id).open, true, 'back when the model is restored');
});
