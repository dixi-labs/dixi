// DESIGN.md (system/design.ts), the looks it is made from (viz/style.ts) and the two places that use them: the theme «company» and
// get_design. What the docs and the Theme panel promise about color-blind readers is counted here, for every two colors of every look.
//
//   cd build && node --test test/design.test.js
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const D = require('../system/design.js');
const S = require('../viz/style.js');
const L = require('../query/look.js');
const B = require('../system/branding.js');
const RP = require('../reports/reportpage.js');

const IDS = Object.keys(S.LOOKS), OWN = IDS.filter((x) => x !== 'dixi'), MODES = ['light', 'dark'];
const pairs = (p) => p.flatMap((a, i) => p.slice(i + 1).map((b) => [a, b]));
const file = (colors, rest = '') => `---\nname: Test\ncolors:\n${Object.entries(colors).map(([k, v]) => `  ${k}: "${v}"`).join('\n')}\n${rest}---\n\n# Rules\n\nQuiet.\n`;
const LIGHT = { primary: '#0b6e4f', background: '#f0f7f4', card: '#ffffff', border: '#d5e5de', text: '#102a22', 'text-muted': '#4d6a60' };
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'dixi-design-')), book = (x) => { fs.writeFileSync(path.join(DATA, 'branding.json'), JSON.stringify(x)); B.init({ DATA, isAdmin: () => true }); };
test.after(() => fs.rmSync(DATA, { recursive: true, force: true }));

test('every look of Dixi but the first: EVERY two of its six chart colors look different to a reader with normal sight and with each kind of color blindness', () => {
  assert.equal(OWN.length, 6);
  for (const id of OWN) {
    const six = S.LOOKS[id].colors.map((c) => c[0]); assert.equal(new Set(six).size, 6);
    for (const [a, b] of pairs(six)) assert.ok(S.apart(a, b) >= 10, `${id}: ${a} and ${b} ${S.apart(a, b).toFixed(1)}`);
    for (const c of six) { assert.equal(L.hard(c), '', id + ' ' + c); for (const m of MODES) assert.ok(L.contrast(c, S.LOOKS[id][m].card) >= 2, `${id} ${m} ${c}`); for (const s of S.SIGNS.light) assert.equal(L.near(c, s), false, c + ' is not taken for good or bad'); }
  }
  assert.ok(S.apart('#2e8b57', '#a0522d') < S.apart('#1f6fb5', '#a64b00'), 'the count sees a pair that red-green blindness brings together');
});

test('words are read on every look, light and dark, on the card and on the page', () => {
  for (const id of IDS) for (const m of MODES) {
    const g = S.LOOKS[id][m]; for (const k of ['ink', 'text', 'muted']) for (const on of ['card', 'bg']) assert.ok(L.contrast(g[k], g[on]) >= 4.5, `${id} ${m} ${k} on ${on} ${L.contrast(g[k], g[on]).toFixed(2)}`);
    for (const c of S.SIGNS[m]) assert.ok(L.contrast(c, g.card) >= 4.5, `${id} ${m} good and bad`);
    assert.ok(m === 'light' ? L.contrast(g.card, '#ffffff') < 1.6 : L.contrast(g.card, '#000000') < 1.6, id + ' ' + m);
  }
});

test('a file Dixi writes is read back to the same colors, in light and in dark, and says the promise about color-blind readers only when it holds', () => {
  for (const id of IDS) {
    const text = D.write(id), d = D.read(text), g = S.LOOKS[id]; assert.ok(text.length < 8000); assert.deepEqual(d.problems.filter((x) => id !== 'dixi' || !/color-blind/.test(x)), [], id);
    assert.deepEqual(d.brand.charts, S.palette({ look: id }).map((c) => c[0]), id); for (const m of MODES) assert.deepEqual(d.brand[m], { bg: g[m].bg, card: g[m].card, line: g[m].line, text: g[m].text, muted: g[m].muted }, id + ' ' + m);
    assert.equal(/\*\*Easy to tell apart for color-blind readers:\*\*/.test(text), id !== 'dixi', id); assert.equal(d.notes.some((x) => /easy to tell apart for color-blind/.test(x)), id !== 'dixi', id);
    assert.match(text, /prefers-color-scheme:dark/); assert.doesNotMatch(text, /https?:|undefined|NaN/); assert.equal(D.clean(text), text);
  }
  const ours = D.write('company', { name: 'Harbor Lane Market', brand: '#0b6e4f' }); assert.match(ours, /name: "Harbor Lane Market reports"/); assert.equal(D.read(ours).brand.color, '#0b6e4f');
});

test('the forms a file from elsewhere has: other names, quotes, comments, references, short colors, a nested dark block, a head without colors', () => {
  const c = D.colors("---\nversion: alpha\ncolors: # all\n  Primary: '#abc' # main\n  canvas: \"#ffffff\"\n  on_surface: '{colors.ink}'\n  ink: \"#101010\"\n  gone: '{colors.nowhere}'\n  loop: '{colors.loop}'\n  glass: rgba(0,0,0,.5)\n  dark:\n    canvas: \"#111111\"\ntypography:\n  body: \"#123456\"\n---\ntext\n");
  assert.deepEqual(c, { primary: '#aabbcc', canvas: '#ffffff', 'on-surface': '#101010', ink: '#101010', 'canvas-dark': '#111111' });
  const d = D.read(file({ primary: '#533afd', canvas: '#ffffff', ink: '#0d253d', 'ink-mute': '#64748d' })); assert.equal(d.brand.color, '#533afd'); assert.equal(d.brand.light.card, '#ffffff'); assert.equal(d.brand.dark, null); assert.ok(d.notes.some((x) => /No dark/.test(x)));
  for (const t of ['# Only words', '---\nname: x\n---\n# y', file({ primary: 'red' })]) { const e = D.read(t); assert.equal(e.brand, null); assert.match(e.notes[0], /An AI reads it all the same/); }
  const night = D.read(file({ primary: '#ff6a3d', background: '#0b0b0f', card: '#15151c', text: '#f5f5fa' })); assert.equal(night.brand.light, null); assert.equal(night.brand.dark.card, '#15151c', 'a brand that is dark to begin with');
});

test('a file never makes a page nobody can read: a pale text, a card between light and dark, and chart colors that look alike are named', () => {
  const pale = D.read(file({ ...LIGHT, text: '#c9d6d0' })); assert.equal(pale.brand.light, null); assert.match(pale.problems.join(), /text color #c9d6d0 is hard to read/);
  const mid = D.read(file({ ...LIGHT, card: '#8fa89e' })); assert.equal(mid.brand.light, null); assert.match(mid.problems.join(), /not light enough/);
  const muted = D.read(file({ ...LIGHT, 'text-muted': '#b9c9c2' })); assert.ok(L.contrast(muted.brand.light.muted, '#ffffff') >= 4.5); assert.match(muted.problems.join(), /muted text #b9c9c2/);
  const same = D.read(file({ ...LIGHT, 'chart-1': '#2e8b57', 'chart-2': '#a0522d', 'chart-3': '#2f8a58' })); assert.match(same.problems.join(), /color-blind reader cannot tell/); assert.ok(!same.notes.some((x) => /easy to tell apart/.test(x)));
});

test('what is not a DESIGN.md is refused and says why', () => {
  for (const [t, re] of [['', /empty/], ['   \n', /empty/], [7, /text file/], ['x'.repeat(D.MAX + 1), /64 KB/], ['<!doctype html><html>', /web page/], ['%PDF-1.7', /web page/], ['a\u0000b', /not a text file/]]) assert.throws(() => D.clean(t), re);
  assert.equal(D.clean('\uFEFF# a\r\nb\r\n'), '# a\nb\n');
});

test('only colors leave the file for a style sheet: nothing in a name or a value reaches a page', () => {
  const evil = file({ primary: '#0b6e4f', card: '#fff;}</style><script>alert(1)</script>', text: 'url(https://x.example/a)', background: '#ffffff"><img src=x>' }); book({ design: { text: evil } });
  assert.match(B.brand(), /^\{/); const html = RP.html({ page: { title: 'T', theme: 'company', blocks: [{ chart: 'bar', metric: 'x', by: 'y' }] }, model: { metrics: [] }, queries: [] }); assert.doesNotMatch(html, /alert\(1\)|x\.example|<img src=x/); assert.match(html, /--dx-c1:#0b6e4f/);
});

test('the company look: DESIGN.md comes before the main color, the main color alone is enough, and without both there is none', () => {
  book({}); assert.equal(B.brand(), ''); assert.throws(() => B.design('company'), /Settings → Branding/); let d = B.design(); assert.equal(d.page_theme, null); assert.match(d.source, /«Dixi»/); assert.equal(d.looks.length, IDS.length);
  book({ color: '#1f7ae0', org: 'Harbor Lane Market' }); assert.equal(B.brand(), '#1f7ae0'); d = B.design(); assert.equal(d.page_theme, 'company'); assert.match(d.design_md, /Harbor Lane Market reports[\s\S]*primary: "#1f7ae0"/); assert.deepEqual(S.skin({ look: 'company' }, B.brand()).colors[0], '#1f7ae0');
  book({ color: '#1f7ae0', design: { text: file(LIGHT) } }); const f = S.firm(B.brand()); assert.equal(f.color, '#0b6e4f'); assert.equal(f.light.bg, '#f0f7f4'); d = B.design(); assert.equal(d.design_md, file(LIGHT)); assert.match(d.how_to_use, /"theme": "company"/); assert.equal(B.color(), '#1f7ae0', 'the bar of the app keeps its color');
  const k = S.skin({ look: 'company' }, B.brand()); assert.match(k.ground.light, /--dx-bg:#f0f7f4/); assert.match(k.ground.dark, /--dx-bg:#101018/, 'the side the file does not name is the one of Dixi'); assert.match(S.sheet(k), /^:root\{[^}]+\}@media \(prefers-color-scheme:dark\)/);
  book({ color: '#1f7ae0', design: { text: '# Only words' } }); assert.equal(B.brand(), '#1f7ae0'); assert.equal(B.design().design_md, '# Only words'); d = B.design('paper'); assert.equal(d.page_theme, 'paper'); book({});
});

test('"theme" of a declared page: one word or a few choices, in the page of light and of dark, and a mistake is named', () => {
  const spec = (theme) => ({ page: { title: 'T', theme, blocks: [] }, model: { metrics: [] }, queries: [] }), plain = RP.html(spec(undefined)), css = (t) => RP.html(spec(t)).replace(plain, '');
  assert.doesNotMatch(plain, /--dx-bg:#/, 'without a theme the page is the one of Dixi'); const p = css('paper'); assert.match(p, /:root\{--dx-scheme:light;--dx-bg:#f6f1e7/); assert.match(p, /prefers-color-scheme:dark\)\{:root\{--dx-scheme:dark;--dx-bg:#17140f/); assert.match(p, /--dx-c1:#1f7a85;--dx-c2:#a0832a/); assert.match(p, /"colors":\["#1f7a85"/);
  const dark = css({ look: 'paper', mode: 'dark' }); assert.match(dark, /:root\{--dx-scheme:dark;--dx-bg:#17140f/); assert.match(dark, /@media print\{:root\{--dx-scheme:light/, 'paper is light'); const day = css({ mode: 'light' }); assert.match(day, /--dx-c1:#4c3fe0/, 'always light: the colors of Dixi for light');
  const errs = (theme) => { const e = []; RP.check({ page: { title: 'T', theme, blocks: [{ chart: 'kpi', metric: 'x' }] }, model: { metrics: [{ id: 'x' }] }, queries: [] }, (m) => e.push(m)); return e.join('\n'); };
  const src = fs.readFileSync(path.join(__dirname, '../page-kit/page.css'), 'utf8'); for (const m of src.matchAll(/var\((--dx-[a-z0-9-]+)/g)) assert.ok(/--dx-(font|line|round|on|size)$/.test(m[1]) || p.includes(m[1] + ':') || day.includes(m[1] + ':'), m[1] + ' is set by a look');
  for (const t of ['nope', { look: 'paper', text: 'large' }, { shade: 1 }, 7]) assert.match(errs(t) || (() => { try { RP.html(spec(t)); return ''; } catch (e) { return 'theme ' + e.message; } })(), /theme/, JSON.stringify(t));
  assert.deepEqual(RP.forPage({ look: 'plum', text: 'large' }), { look: 'plum' }); assert.equal(RP.forPage({ text: 'large' }), undefined); assert.equal(RP.forPage(null), undefined); assert.equal(RP.fromLayout({ name: 'N', theme: { look: 'plum', text: 'small' }, blocks: [] }).theme.look, 'plum');
});
