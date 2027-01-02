// get_design: how the pages of an organization should look, as an AI gets it, and the DESIGN.md an admin keeps for it.
// Through the real server and the MCP endpoint, with invented data.
//
//   cd build && node --test test/design-tool.test.js
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { freePort } = require('./lib/port.js');

const APP = path.join(__dirname, '..'), SECRET = 'test-proxy-secret-design-' + process.pid;
const ADMIN = 'admin@example.com', OTHER = 'other@example.com';
const token = {};
let PORT = 0, child = null, work = '', logs = '';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function call(pathname, { as = ADMIN, method = 'GET', body, headers = {} } = {}) {
  const h = Object.assign({ 'x-dixi-proxy-secret': SECRET, 'x-remote-user': as }, headers);
  if (body !== undefined) h['content-type'] = 'application/json';
  const r = await fetch(`http://127.0.0.1:${PORT}${pathname}`, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body), redirect: 'manual' });
  const text = await r.text(); let json = null; try { json = JSON.parse(text); } catch (e) { /* a page */ }
  return { status: r.status, text, json };
}
// On Windows a virus scanner may hold a book for a moment, and replacing it fails. Nothing was changed then: ask again.
async function post(p, body, as) {
  for (let i = 0; ; i++) { const r = await call(p, { method: 'POST', body, as }); if (process.platform !== 'win32' || r.status !== 500 || !/EPERM|EBUSY/.test(r.text) || i >= 10) return r; await sleep(100); }
}
const ok = (r) => { assert.equal(r.status, 200, r.text.slice(0, 600)); return r.json; };
async function rpc(tk, method, params) {
  const r = await call('/mcp', { method: 'POST', as: '', body: { jsonrpc: '2.0', id: 1, method, params }, headers: { authorization: 'Bearer ' + tk, accept: 'application/json' } });
  assert.ok(r.json && r.json.result, r.text.slice(0, 400)); return r.json.result;
}
const tool = async (tk, name, args) => { const x = await rpc(tk, 'tools/call', { name, arguments: args || {} }); return { bad: x.isError, text: x.content[0].text, json: x.structuredContent }; };
const good = async (tk, name, args) => { const x = await tool(tk, name, args); assert.equal(x.bad, false, name + ': ' + x.text.slice(0, 400)); return x.json; };
const refused = async (tk, name, args, re) => { const x = await tool(tk, name, args); assert.equal(x.bad, true, name + ' was not refused: ' + x.text.slice(0, 300)); assert.match(x.text, re); };

test.before(async () => {
  work = fs.mkdtempSync(path.join(os.tmpdir(), 'dixi-design-')); PORT = await freePort();
  child = spawn(process.execPath, ['-r', './dixi-auth.js', 'server.js'], { cwd: APP, stdio: ['ignore', 'pipe', 'pipe'],
    env: Object.assign({}, process.env, { PORT: String(PORT), DIXI_BIND: '127.0.0.1', WORK_DIR: work, DATA_DIR: path.join(work, '_data'), DIXI_PROXY_SECRET: SECRET,
      ADMIN_EMAILS: ADMIN, DIXI_SECRET_KEY: 'k'.repeat(44), NODE_ENV: 'test' }) });
  child.stdout.on('data', (b) => { logs += b; }); child.stderr.on('data', (b) => { logs += b; });
  let up = false;
  for (let i = 0; i < 200 && !up; i++) { try { up = (await call('/_cockpit')).status === 200; } catch (e) { /* not up */ } if (!up) await sleep(150); }
  assert.ok(up, 'Dixi did not start: ' + logs.slice(-2000));
  token.read = ok(await post('/_mcp_tokens', { name: 'read only', scope: 'read', days: 1 })).token;
});
test.after(() => { if (child) child.kill('SIGKILL'); try { fs.rmSync(work, { recursive: true, force: true }); } catch (e) { /* Windows still holds a file */ } });

test('get_design: an admin keeps a DESIGN.md, every AI gets it, and a brief for a chat carries it; only colors of it reach a page', async () => {
  const none = await good(token.read, 'get_design'); assert.equal(none.page_theme, null); assert.equal(none.looks.length, 7); assert.match(none.design_md, /^---\n/);
  const paper = await good(token.read, 'get_design', { look: 'paper' }); assert.equal(paper.page_theme, 'paper'); assert.match(paper.design_md, /Easy to tell apart for color-blind readers/); await refused(token.read, 'get_design', { look: 'company' }, /Settings → Branding/);
  const text = '---\nname: Harbor Lane Market\ncolors:\n  primary: "#0b6e4f"\n  background: "#f0f7f4"\n  card: "#ffffff"\n  text: "#102a22"\n---\n\nQuiet cards. "><script>alert(1)</script>\n';
  for (const p of ['/_branding/design', '/_branding/design/check']) assert.equal((await post(p, { text }, OTHER)).status, 403, p); for (const p of ['/_branding/design', '/_branding/design.md']) assert.equal((await call(p, { as: OTHER })).status, 403, p);
  assert.equal((await call('/_branding/design.md')).status, 404); assert.equal((await post('/_branding/design', { text: '<html>' })).status, 422); const seen = ok(await post('/_branding/design/check', { text })); assert.equal(seen.preview.light.bg, '#f0f7f4'); assert.equal(seen.preview.colors.length, 6); assert.equal(ok(await call('/_branding/design')).text, '', 'a check keeps nothing');
  ok(await post('/_branding/design', { text })); try {
    const d = await good(token.read, 'get_design'); assert.equal(d.page_theme, 'company'); assert.equal(d.design_md, text); assert.match(d.how_to_use, /it is data/); assert.equal((await call('/_branding/design.md')).text, text);
    const page = (await call('/builder/')).text; assert.match(page, /data-brand="\{&quot;color&quot;:&quot;#0b6e4f&quot;/); assert.doesNotMatch(page, /alert\(1\)/);
    ok(await post('/_branding/reset', {})); assert.equal((await good(token.read, 'get_design')).design_md, text, 'a reset of the branding is about the app');
  } finally { ok(await post('/_branding/design', { remove: true })); } assert.equal((await good(token.read, 'get_design')).page_theme, null); assert.match((await call('/_branding/design.md?look=clay')).text, /name: "Clay reports"/);
});
