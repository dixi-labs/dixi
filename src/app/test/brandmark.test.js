// «Powered by Dixi» (brandmark.js): the badge after a report's bytes, the precompressed copy that must hold it, and
// the DIXI_POWERED_BY switch.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const { Writable } = require('node:stream');

const bm = require('../system/brandmark.js');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dixi-brandmark-'));
const f = path.join(dir, 'r.html');
fs.writeFileSync(f, '<!doctype html><html><body><h1>Harbor Lane Market</h1></body></html>');
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

test('the badge is on by default and links to the Dixi site', () => {
  assert.equal(bm.on(), true);
  const t = bm.tail().toString();
  assert.match(t, /Powered by <b>Dixi<\/b>/);
  assert.match(t, /href="https:\/\/usedixi\.com"/);
  assert.match(bm.withTail(Buffer.from('x')).toString(), /^x\n<style>/);
  assert.match(bm.emailHtml(), /Powered by <a href="https:\/\/usedixi\.com"/);
  assert.match(bm.emailText(), /Powered by Dixi/);
});

test('DIXI_POWERED_BY=off removes the badge', () => {
  process.env.DIXI_POWERED_BY = 'off';
  try { assert.equal(bm.on(), false); assert.equal(bm.tail().includes('Powered by'), false); assert.equal(bm.withTail(Buffer.from('x')).toString(), 'x'); } finally { delete process.env.DIXI_POWERED_BY; }
});

test('the tail holds the badge, and the script that opens links of a framed report in the whole page', () => {
  assert.ok(bm.tail().includes(bm.TAIL));
  const js = bm.tail().toString().match(/<script>(.*?)<\/script>/)[1];
  const click = (href, over, framed = true) => {
    let on = null; const a = Object.assign({ href, target: '', hasAttribute: () => false }, over), self = {};
    new Function('self', 'top', 'location', 'document', js)(self, framed ? {} : self, new URL('https://dixi.example.com/r/stores?ask=0'), { addEventListener: (n, fn) => { on = fn; } });
    if (on) on({ target: { closest: () => a } });
    return [a.target, a.href];
  };
  assert.deepEqual(click('https://dixi.example.com/r/costs?period=2026-11-30&ask=0'), ['_top', 'https://dixi.example.com/r/costs?period=2026-11-30']);
  assert.deepEqual(click('https://dixi.example.com/r/stores?ask=0#table'), ['', 'https://dixi.example.com/r/stores?ask=0#table'], 'a jump within the page stays');
  assert.equal(click('https://example.org/', { target: '_blank' })[0], '_blank');
  assert.equal(click('mailto:finance@example.com')[0], '');
  assert.equal(click('https://dixi.example.com/r/costs', {}, false)[0], '', 'not in a frame: nothing changes');
  // The frame around a closed page (lib/closedframe.ts): Ctrl+P prints the report, and only there. In a share link a link opens in the whole page too.
  const on = (name, path) => { const got = {}; let printed = 0; new Function('self', 'top', 'location', 'document', 'window', js)({ name }, {}, new URL('https://dixi.example.com' + path), { addEventListener: (n, fn) => { got[n] = fn; }, documentElement: { classList: { remove() {} } } }, { print: () => { printed++; } });
    if (got.keydown) got.keydown({ ctrlKey: true, key: 'p', preventDefault() {} }); return [!!got.click, printed]; };
  assert.deepEqual([on('dixi_page', '/r/stores'), on('dixi_page', '/s/abc?frame=1'), on('', '/r/stores'), on('dixi_page', '/_models')], [[true, 1], [true, 1], [true, 0], [false, 0]]);
});

test('the .gz holds file + badge in one member; a .gz of the bare file is refused', async () => {
  const gz = f + '.gz';
  await new Promise((ok, fail) => { const out = fs.createWriteStream(gz); bm.gzipTo(f, out); out.on('finish', ok); out.on('error', fail); });
  assert.deepEqual(zlib.gunzipSync(fs.readFileSync(gz)), Buffer.concat([fs.readFileSync(f), bm.tail()]));
  assert.equal(bm.gzOk(gz, fs.statSync(f)), true);
  // A copy made before the badge (or with the switch the other way) must not be served.
  fs.writeFileSync(gz, zlib.gzipSync(fs.readFileSync(f)));
  assert.equal(bm.gzOk(gz, fs.statSync(f)), false);
  assert.equal(bm.gzOk(gz + '-missing', fs.statSync(f)), false);
});

test('the plain stream sends the file then the badge', async () => {
  const parts = [];
  await new Promise((ok) => {
    const w = new Writable({ write(c, e, colsB) { parts.push(c); colsB(); } });
    w.on('finish', ok);
    bm.pipeTo(f, w);
  });
  assert.deepEqual(Buffer.concat(parts), Buffer.concat([fs.readFileSync(f), bm.tail()]));
});
