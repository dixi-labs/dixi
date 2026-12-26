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
