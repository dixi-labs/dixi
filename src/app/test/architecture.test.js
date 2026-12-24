// The shape of the code, checked like any other promise: who may depend on whom, no copied helpers, no file that only grows.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

// The TypeScript in app/ is what is checked, not the JavaScript made from it. The Docker image holds no source: nothing to check there.
const APP = path.join(__dirname, '..', '..', 'app');
const SOURCE = fs.existsSync(path.join(APP, 'server.ts')) ? {} : { skip: 'the source is not here' };
const FOLDERS = ['', 'cockpit-api', 'server-routes', 'query'];
const files = FOLDERS.flatMap((d) => (fs.existsSync(path.join(APP, d)) ? fs.readdirSync(path.join(APP, d)) : [])
  .filter((f) => /\.(ts|js)$/.test(f) && !f.endsWith('.client.js')).map((f) => path.posix.join(d, f)));
const text = (f) => fs.readFileSync(path.join(APP, f), 'utf8');
const uses = (f) => [...text(f).matchAll(/(?<!typeof )(?:require|import)\(['"](\.{1,2}\/[^'"]+)['"]\)|^(?:import|export) (?!type\b)[^;]*? from ['"](\.{1,2}\/[^'"]+)['"]/gm)]
  .map((m) => path.posix.normalize(path.posix.join(path.posix.dirname(f), m[1] || m[2])).replace(/\.js$/, '')).map((x) => [x + '.ts', x + '.js'].find((y) => files.includes(y))).filter(Boolean);

test('no file needs itself through others (no dependency cycles)', SOURCE, () => {
  assert.ok(files.flatMap(uses).length > 300, 'the scan reads the imports');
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

test('nothing depends on server.ts, and only server.ts needs its parts', SOURCE, () => {
  const parts = ['builds.ts', 'build-queue.ts', 'startup.ts', ...files.filter((f) => f.startsWith('server-routes/'))];
  for (const f of files) for (const x of uses(f)) {
    assert.notEqual(x, 'server.ts', `${f} requires server.ts`);
    if (parts.includes(x)) assert.equal(f, 'server.ts', `${f} requires ${x}`);
  }
});

test('request body, JSON answer and e-mail address come from http-util.ts, not from a copy', SOURCE, () => {
  // deck.ts reads bytes instead of JSON.
  const copied = files.filter((f) => !['http-util.ts', 'deck.ts'].includes(f)
    && (/function (readBody|body)\(req/.test(text(f)) || /const mail = \(x(: \w+)?\) => String\(/.test(text(f)) || /const json = \(code(?:: \w+)?, (o|obj)(?:: \w+)?\) => \{ res\.writeHead\([^;]*; res\.end\(JSON\.stringify\(\1\)\); \};/.test(text(f))));
  assert.deepEqual(copied, []);
});

test('cockpit-core/ is only used by the cockpit; the rest of the app goes through cockpit.ts', SOURCE, () => {
  for (const f of files) for (const x of uses(f)) {
    if (x.startsWith('cockpit-core/')) assert.match(f, /^cockpit(\.ts|-core\/|-api\/)/, `${f} requires ${x}`);
    if (x === 'cockpit.ts') assert.doesNotMatch(f, /^cockpit-/, `${f} requires cockpit.ts`);
  }
});

test('no file grows past 1,500 lines, and cockpit.ts stays the front door it is', SOURCE, () => {
  const limit = (f) => (f === 'cockpit.ts' ? 200 : f.startsWith('cockpit-core/') ? 500 : 1500);
  assert.deepEqual(files.map((f) => [f, text(f).split('\n').length]).filter(([f, n]) => n > limit(f)), []);
});
