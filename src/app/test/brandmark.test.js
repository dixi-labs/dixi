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

const bm = require('../brandmark.js');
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
  try { assert.equal(bm.on(), false); assert.equal(bm.tail().length, 0); } finally { delete process.env.DIXI_POWERED_BY; }
});

test('the .gz holds file + badge in one member; a .gz of the bare file is refused', async () => {
  const gz = f + '.gz';
  await new Promise((ok, fail) => { const out = fs.createWriteStream(gz); bm.gzipTo(f, out); out.on('finish', ok); out.on('error', fail); });
  assert.deepEqual(zlib.gunzipSync(fs.readFileSync(gz)), Buffer.concat([fs.readFileSync(f), bm.TAIL]));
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
  assert.deepEqual(Buffer.concat(parts), Buffer.concat([fs.readFileSync(f), bm.TAIL]));
});
