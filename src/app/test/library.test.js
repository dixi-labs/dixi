'use strict';
// The Library in the browser (cockpit-ui/reports.js, apps.js, navigation.js): its tabs and their addresses, the order, and what is a row or a card.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = (f) => fs.readFileSync(path.join(__dirname, '..', 'cockpit-ui', f), 'utf8');
/** The screens are one script without modules: run the three files with the few things of base.js they ask for. */
function screen(S) {
  const names = 'HASH, HASH_OLD, LIBRARY, viewOfHash, hashOf, isLibrary, inTab, inList, matches, sortRows, itemsHtml, rowHtml, isLate, emptyText, appTile, appCard';
  const page = { addEventListener() {}, DIXI_CFG: { appIcons: { dice: '<path d="M0 0"/>' }, appColors: { blue: '#3458b8' } } };
  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`), none = () => '';
  const codeOf = (id) => (S.data.reports.find((r) => r.id === id) || {}).ma || id.toUpperCase();
  return new Function('window', 'S', 'esc', 'codeOf', 'ic', 'phaseBadge', 'schedChip', 'liveChip', 'periodPicker', 'friendlyError', 'localStorage', 'fmtDM', 'vnISO', 'clock', '$',
    `${read('navigation.js')}\n${read('reports.js')}\n${read('apps.js')}\nreturn { ${names} };`)(page, S, esc, codeOf, none, none, none, none, none, none, {}, none, none, none, none);
}
const item = (id, more) => Object.assign({ id, title: id, ma: id.toUpperCase(), type: 'report', topic: '', data: 'manual', phase: 'san-sang', ready: true, builtAt: 1, age: { state: 'ok', text: 'Today', tip: '' } }, more);
const app = (id, more) => item(id, Object.assign({ type: 'app', data: 'none', age: null, icon: '', color: 'blue' }, more));
const state = (reports, more) => Object.assign({ view: 'catalog', q: '', topic: '', sort: 'attention', data: { me: { isAdmin: true, profile: {} }, env: { today: '2026-12-27' }, reports } }, more);

test('every tab has an address, and the ones of before still open something', () => {
  const S = state([]), L = screen(S);
  assert.deepEqual(Object.keys(L.LIBRARY), ['catalog', 'reports', 'apps']);
  for (const v of ['reports', 'apps']) assert.equal(L.viewOfHash(L.hashOf(v)), v);
  assert.equal(L.hashOf('catalog'), ''); S.data.me.profile.start = 'bo'; assert.equal(L.hashOf('catalog'), '#library'); assert.equal(L.viewOfHash('#library'), 'catalog');
  assert.equal(L.viewOfHash('#reports'), 'reports'); assert.equal(L.viewOfHash('#tools'), 'apps'); assert.equal(L.viewOfHash('#drafts'), 'catalog');
  S.drafts = true; for (const v of ['catalog', 'reports', 'apps']) assert.equal(L.viewOfHash(L.hashOf(v)), v, 'the drafts of a tab have an address'); assert.equal(L.hashOf('catalog'), '#drafts'); S.drafts = false;
  assert.equal(L.viewOfHash('#catalog'), 'metrics', 'the catalog of metrics keeps its address'); assert.equal(L.isLibrary('constructor'), false);
});

test('a tab holds its type; published and drafts are two lists of it', () => {
  const all = [item('a'), app('b'), app('b-preview', { isPreview: true })], L = screen(state(all)), ids = (v) => all.filter((r) => L.inTab(v, r)).map((r) => r.id);
  assert.deepEqual([ids('catalog'), ids('reports'), ids('apps')], [['a', 'b', 'b-preview'], ['a'], ['b', 'b-preview']]);
  const list = (v, drafts) => all.filter((r) => L.inList(v, drafts, r)).map((r) => r.id);
  assert.deepEqual([list('catalog', false), list('catalog', true), list('reports', true), list('apps', true)], [['a', 'b'], ['b-preview'], [], ['b-preview']]);
});

test('what needs attention comes first, then the latest; apps by name', () => {
  const late = { state: 'old', late: true, text: '9 days', tip: '' };
  const all = [item('new', { builtAt: 9 }), item('late', { age: late }), item('check', { look: ['x'] }), item('failed', { error: 'no' }), item('older', { builtAt: 2 })];
  const L = screen(state(all)); assert.deepEqual(L.sortRows(all).map((r) => r.id), ['failed', 'check', 'late', 'new', 'older']);
  assert.deepEqual(L.sortRows([app('zebra', { builtAt: 9 }), app('dice'), app('Loan')]).map((r) => r.id), ['dice', 'Loan', 'zebra'], 'an upload does not move the apps around');
});

test('reports are rows and apps are cards; the draft of an app is a row', () => {
  const S = state([item('a'), app('b')]), L = screen(S), html = L.itemsHtml(S.data.reports);
  assert.equal(html.match(/class="row lib"/g).length, 1); assert.equal(html.match(/class="app-card"/g).length, 1); assert.ok(html.indexOf('class="row lib"') < html.indexOf('app-card'));
  assert.doesNotMatch(L.itemsHtml([app('b-preview', { isPreview: true })]), /app-card/);
});

test('the row: its name opens it, only Publish is a strong button, and the code is for editors', () => {
  const L = screen(state([])), mine = L.rowHtml(item('sales', { canManage: true, title: '<b>Sales' })), read = L.rowHtml(item('sales'));
  assert.match(mine, /class="r-n" data-name="sales" href="r\/sales#dixi-edit"[^>]*translate="no">&#60;b&#62;Sales</); assert.match(mine, /class="rid">SALES</); assert.doesNotMatch(mine, /btn primary/);
  assert.doesNotMatch(read, /class="rid"|data-row=/); assert.match(read, /data-name="sales" href="r\/sales"/);
  assert.doesNotMatch(L.rowHtml(item('new', { ready: false })), /<a /, 'nothing to open yet');
});

test('late is said of what is published, not of a draft', () => {
  const L = screen(state([])), age = { state: 'old', late: true, text: '9 days', tip: '' };
  assert.deepEqual([item('a', { age }), item('a-preview', { age, isPreview: true }), app('b')].map(L.isLate), [true, false, false]);
});

test('one missed answer is asked again; three in a row, or an ended session, are said once and taken back', async () => {
  const box = { hidden: true, innerHTML: '' }, el = { appendChild() {}, remove() {} }, toasts = [], later = [];
  let next; const answer = (status, body) => { next = new Response(body, { status }); };
  const page = { createElement: () => el, querySelector: (s) => (s === '#netNote' ? box : { appendChild: (e) => toasts.push(e.textContent) }) };
  const B = new Function('window', 'document', 'localStorage', 'fetch', 'render', 'setTimeout', `${read('base.js')}\nreturn { load, okJson, S };`)({}, page, {}, async () => next, () => {}, (f) => later.push(f));
  answer(200, '{"tag":"1","reports":[]}'); await B.load(); assert.equal(B.S.sig, '1');
  for (let i = 0; i < 2; i++) { answer(502, '<html>Bad gateway'); await B.load(); assert.equal(box.hidden, true); }
  assert.equal(later.length, 2, 'asked again soon'); answer(502, '<html>'); await B.load(); assert.match(box.innerHTML, /Connection to Dixi lost/); assert.equal(box.hidden, false);
  answer(200, '{"same":true}'); await B.load(); assert.equal(box.hidden, true);
  answer(401, '{"error":"no"}'); await B.load(); assert.match(box.innerHTML, /session has ended/); assert.deepEqual(B.S.data.reports, [], 'what is on the screen stays'); assert.deepEqual(toasts, []);
  await assert.rejects(B.okJson(new Response('<html>', { status: 503 })), /restarting/); await assert.rejects(B.okJson(new Response('{"error":"Name is missing."}', { status: 400 })), /Name is missing/);
});

test('the card: one link to open, an icon or the first letter, the freshness only with data', () => {
  const L = screen(state([])), card = L.appCard(app('dice', { title: '«dice» <b>', topic: 'Games' }));
  assert.equal(card.match(/<a class="a-n"/g).length, 1); assert.match(card, /href="r\/dice"/); assert.doesNotMatch(card, /<b>|class="age/); assert.match(card, /translate="no">Games</);
  assert.match(L.appTile('«dice»', '', 'blue'), /#3458b8">D</); assert.match(L.appTile('Dice', 'dice', 'blue'), /<svg/); assert.match(L.appTile('', 'gone', 'gone'), /var\(--brand\)">\?</);
  assert.match(L.appCard(app('x', { data: 'scheduled', age: { state: 'ok', text: 'Today', tip: '' } })), /class="age age-ok"/);
  assert.doesNotMatch(L.appCard(app('x', { ready: false })), /<a class="a-n"/, 'nothing to open yet');
});

test('an empty tab says why and how to go on', () => {
  const S = state([item('a', { title: 'Sales' }), app('b', { title: 'Dice' })], { view: 'apps', q: 'sales' }), L = screen(S);
  assert.match(L.emptyText(S.data.reports), /No apps match\..*data-go="catalog">Show 1 match in All/);
  S.q = 'nothing'; assert.equal(L.emptyText(S.data.reports), 'No apps match.');
  S.q = ''; assert.match(L.emptyText([item('a')]), /data-addrep="app"/);
  S.data.me.isAdmin = false; assert.equal(L.emptyText([item('a')]), 'No apps are shared with you.');
  const D = state([item('a', { title: 'Sales' }), item('n-preview', { title: 'New', isPreview: true })], { q: 'new' }), M = screen(D);
  assert.match(M.emptyText(D.data.reports), /data-go="catalog" data-drafts>Show 1 match in Drafts/); D.drafts = true; D.q = 'sales'; assert.match(M.emptyText(D.data.reports), /No drafts match\..*data-go="catalog">Show 1 match in Published/);
  D.q = ''; assert.match(M.emptyText([item('a')]), /^No drafts\./);
});
