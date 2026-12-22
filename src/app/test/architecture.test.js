// The shape of the code, checked like any other promise: who may depend on whom, no copied helpers, no file that only grows.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const APP = path.join(__dirname, '..');
const FOLDERS = ['', 'cockpit-api', 'server-routes', 'query'];
const files = FOLDERS.flatMap((d) => (fs.existsSync(path.join(APP, d)) ? fs.readdirSync(path.join(APP, d)) : [])
  .filter((f) => f.endsWith('.js') && !f.endsWith('.client.js') && f !== 'eslint.config.js').map((f) => path.posix.join(d, f)));
const text = (f) => fs.readFileSync(path.join(APP, f), 'utf8');
const uses = (f) => [...text(f).matchAll(/require\(['"](\.{1,2}\/[^'"]+)['"]\)/g)]
  .map((m) => path.posix.normalize(path.posix.join(path.posix.dirname(f), m[1]))).map((x) => (x.endsWith('.js') ? x : x + '.js')).filter((x) => files.includes(x));

test('no file needs itself through others (no dependency cycles)', () => {
  const done = new Set(), found = [];
  const walk = (f, trail) => {
    if (trail.includes(f)) { found.push([...trail.slice(trail.indexOf(f)), f].join(' → ')); return; }
    if (done.has(f)) return;
    uses(f).forEach((x) => walk(x, [...trail, f]));
    done.add(f);
  };
  files.forEach((f) => walk(f, []));
  assert.deepEqual(found, []);
});

test('nothing depends on server.js, and only server.js needs its parts', () => {
  const parts = ['builds.js', 'build-queue.js', 'startup.js', ...files.filter((f) => f.startsWith('server-routes/'))];
  for (const f of files) for (const x of uses(f)) {
    assert.notEqual(x, 'server.js', `${f} requires server.js`);
    if (parts.includes(x)) assert.equal(f, 'server.js', `${f} requires ${x}`);
  }
});

test('request body, JSON answer and e-mail address come from http-util.js, not from a copy', () => {
  // deck.js reads bytes instead of JSON.
  const copied = files.filter((f) => !['http-util.js', 'deck.js'].includes(f)
    && (/function (readBody|body)\(req/.test(text(f)) || /const mail = \(x\) => String\(/.test(text(f)) || /const json = \((code), (o|obj)\) => \{ res\.writeHead\([^;]*; res\.end\(JSON\.stringify\(\2\)\); \};/.test(text(f))));
  assert.deepEqual(copied, []);
});

test('no file grows past 1,500 lines', () => {
  // cockpit.js is older than this rule: the number may only go down.
  const limit = (f) => (f === 'cockpit.js' ? 2050 : 1500);
  assert.deepEqual(files.map((f) => [f, text(f).split('\n').length]).filter(([f, n]) => n > limit(f)), []);
});
