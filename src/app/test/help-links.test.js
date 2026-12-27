'use strict';
// The «?» in the top bar opens the guide to the open page: every address in GUIDES must lead to a guide and to a heading in it.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const APP = path.join(__dirname, '..');
// The same two places as system/help.ts: help/ in the image, docs/customer in a checkout.
const DOCS = [path.join(APP, 'help'), path.join(APP, '..', 'docs', 'customer')].find((d) => fs.existsSync(d));
const slug = (s) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/&[a-z#0-9]+;/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const code = fs.readFileSync(path.join(APP, 'cockpit-ui', 'navigation.js'), 'utf8');
const list = /GUIDES\s*=\s*\{([\s\S]*?)\}/.exec(code)[1];
const guides = [...list.matchAll(/(\w+):\s*'([^']+)'/g)].map((m) => [m[1], m[2]]);

test('every page of the app has a guide behind its «?»', () => {
  assert.ok(guides.length >= 15, `only ${guides.length} pages found`);
  for (const [page, to] of guides) {
    const [file, hash] = to.split('#'), full = path.join(DOCS, file + '.md');
    assert.ok(fs.existsSync(full), `${page}: no guide ${file}.md`);
    if (!hash) continue;
    const heads = [...fs.readFileSync(full, 'utf8').matchAll(/^#{1,4}\s+(.+?)\s*$/gm)].map((m) => slug(m[1]));
    assert.ok(heads.includes(hash), `${page}: no heading «${hash}» in ${file}.md`);
  }
});

test('every page of the app is in the list', () => {
  const page = fs.readFileSync(path.join(APP, 'cockpit-core', 'page.js'), 'utf8');
  const views = [...new Set([...page.matchAll(/data-view="([a-z]+)"/g)].map((m) => m[1]))].filter((v) => !['lock', 'account'].includes(v));
  assert.deepEqual(views.filter((v) => !guides.some(([p]) => p === v)), []);
});

test('every setting of .env.example is in the reference', (t) => {
  const file = path.join(APP, '..', '.env.example');
  if (!fs.existsSync(file)) return t.skip('.env.example is not in the image');
  // Only for usedixi.com itself, or for the edition with a license: the guides do not describe them.
  const ours = /^(DIXI_(LICENSE|SITE_URL|TEMPLATES_URL)|DIXI_(TRY|COMMUNITY|LIVE_DEMO)_\w+)$/;
  const page = fs.readFileSync(path.join(DOCS, 'settings.md'), 'utf8');
  const names = [...new Set([...fs.readFileSync(file, 'utf8').matchAll(/^#?\s?([A-Z][A-Z0-9_]+)=/gm)].map((m) => m[1]))].filter((n) => !ours.test(n));
  assert.ok(names.length > 50, `only ${names.length} settings found`);
  assert.deepEqual(names.filter((n) => !page.includes('`' + n + '`')), [], 'write them into docs/customer/settings.md');
});

test('every guide starts with a title and one sentence, and has at most one title', () => {
  for (const f of fs.readdirSync(DOCS).filter((x) => x.endsWith('.md') && x !== 'README.md')) {
    const s = fs.readFileSync(path.join(DOCS, f), 'utf8').replace(/\r\n?/g, '\n'), outside = s.replace(/^```[\s\S]*?^```/gm, '');
    assert.match(s, /^# [^\n:]{4,60}(: [^\n]{4,40})?\n\n[A-Z“]/, f);
    assert.equal((outside.match(/^# /gm) || []).length, 1, f);
  }
});
