// A real browser for the tests: the Chrome or Edge of this computer, without a window, driven over its DevTools connection.
// No library: Node 22 has WebSocket. Without a browser launch() gives null and the tests that need one are skipped (the Dixi image has none).
//   CHROME=<path>  another browser
'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
function find() {
  const pf = [process.env.PROGRAMFILES, process.env['PROGRAMFILES(X86)'], process.env.LOCALAPPDATA].filter(Boolean);
  return [process.env.CHROME, ...pf.map((d) => path.join(d, 'Google/Chrome/Application/chrome.exe')), ...pf.map((d) => path.join(d, 'Microsoft/Edge/Application/msedge.exe')),
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser'].find((f) => f && fs.existsSync(f));
}
const CODES = { Enter: 13, Escape: 27, Tab: 9, Delete: 46, ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40 };
const KEYS = { alt: 1, ctrl: 2, shift: 8 };

async function launch() {
  const exe = find(); if (!exe) return null;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dixi-browser-'));
  const child = spawn(exe, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${dir}`, '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-gpu', ...(process.platform === 'linux' ? ['--no-sandbox'] : []), 'about:blank'], { stdio: 'ignore' });
  const file = path.join(dir, 'DevToolsActivePort'); let port = 0;
  for (let i = 0; i < 200 && !port; i++) { await sleep(100); try { port = +fs.readFileSync(file, 'utf8').split('\n')[0]; } catch { /* not up yet */ } }
  const close = async () => { child.kill(); await sleep(300); try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* Windows lets go of it later */ } };
  if (!port) { await close(); throw new Error('the browser did not start: ' + exe); }
  return { close, page: (o) => open(port, o) };
}

/** One tab. headers go with every request: that is how the tests sign in. */
async function open(port, { headers = {}, width = 1440, height = 900 } = {}) {
  const t = await (await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' })).json(), ws = new WebSocket(t.webSocketDebuggerUrl), wait = new Map(), errors = [], dialogs = [], frames = new Map();
  let n = 0, loaded = () => {}, deep = false, media = null;
  await new Promise((ok, no) => { ws.onopen = ok; ws.onerror = no; });
  const send = (method, params = {}, sessionId = undefined) => new Promise((ok, no) => { if (method === 'Emulation.setEmulatedMedia' && !sessionId) media = params; const id = ++n; wait.set(id, [ok, no]); ws.send(JSON.stringify({ id, method, params, sessionId })); });
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.id && wait.has(m.id)) { const [ok, no] = wait.get(m.id); wait.delete(m.id); if (m.error) no(new Error(m.error.message)); else ok(m.result); }
    else if (m.method === 'Target.attachedToTarget') { if (m.params.targetInfo.type === 'iframe') { frames.set(m.params.sessionId, m.params.targetInfo); if (media) send('Emulation.setEmulatedMedia', media, m.params.sessionId).catch(() => {}); send('Network.enable', {}, m.params.sessionId).then(() => send('Network.setExtraHTTPHeaders', { headers }, m.params.sessionId)).catch(() => {}); } }
    else if (m.method === 'Target.detachedFromTarget') frames.delete(m.params.sessionId);
    else if (m.sessionId) return;
    else if (m.method === 'Page.loadEventFired') loaded();
    else if (m.method === 'Page.javascriptDialogOpening') { if (m.params.type !== 'beforeunload') dialogs.push(m.params.message); send('Page.handleJavaScriptDialog', { accept: true }); }
    else if (m.method === 'Runtime.exceptionThrown') errors.push((m.params.exceptionDetails.exception || {}).description || m.params.exceptionDetails.text);
  };
  await send('Page.enable'); await send('Runtime.enable'); await send('Network.enable');
  await send('Emulation.setFocusEmulationEnabled', { enabled: true }); await send('Network.setExtraHTTPHeaders', { headers });
  await send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: true });
  const p = {
    errors, dialogs, send, sleep,
    size: (w, h) => send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false }),
    motion: (on) => send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: on ? 'no-preference' : 'reduce' }] }),
    /** Without the question of a page that holds unsaved work. */
    goto: async (url) => {
      await p.js("window.addEventListener('beforeunload',(e)=>e.stopImmediatePropagation(),true)");
      const done = new Promise((ok) => { loaded = ok; }), r = await send('Page.navigate', { url }); if (r.errorText) throw new Error(url + ': ' + r.errorText);
      await done; await p.until(`location.href===${JSON.stringify(url)}&&document.readyState==='complete'`, url);
    },
    js: async (code) => {
      if (deep) return p.inFrame(code);
      const r = await send('Runtime.evaluate', { expression: code, returnByValue: true, awaitPromise: true, userGesture: true });
      if (r.exceptionDetails) throw new Error((r.exceptionDetails.exception || {}).description || r.exceptionDetails.text); return r.result.value;
    },
    /** true: js() and until() look inside the frame of the page, until false. */
    inside: (on) => { deep = on; },
    /** The same, inside the frame of the page: a closed report stands in one (lib/closedframe.ts), which the browser runs apart. */
    inFrame: async (code) => {
      const id = [...frames.keys()].pop(); if (!id) throw new Error('no frame');
      const r = await send('Runtime.evaluate', { expression: code, returnByValue: true, awaitPromise: true, userGesture: true }, id);
      if (r.exceptionDetails) throw new Error((r.exceptionDetails.exception || {}).description || r.exceptionDetails.text); return r.result.value;
    },
    untilInFrame: async (code, what) => { for (let i = 0; i < 150; i++) { if (await p.inFrame(`!!(${code})`).catch(() => false)) return; await sleep(100); } throw new Error('waited in vain for: ' + (what || code)); },
    until: async (code, what) => { if (deep) return p.untilInFrame(code, what); for (let i = 0; i < 150; i++) { if (await p.js(`!!(${code})`)) return; await sleep(100); } throw new Error('waited in vain for: ' + (what || code)); },
    box: (sel) => p.js(`(()=>{const e=document.querySelector(${JSON.stringify(sel)});if(!e)throw new Error('not on the page: '+${JSON.stringify(sel)});const r=e.getBoundingClientRect();return {x:r.left,y:r.top,w:r.width,h:r.height}})()`),
    mouse: (type, x, y, more = {}) => send('Input.dispatchMouseEvent', { type, x, y, ...more }),
    move: (x, y, more) => p.mouse('mouseMoved', x, y, more),
    press: async (x, y, count = 1) => { await p.mouse('mousePressed', x, y, { button: 'left', buttons: 1, clickCount: count }); await p.mouse('mouseReleased', x, y, { button: 'left', clickCount: count }); },
    click: async (sel) => { await p.box(sel); await p.js(`document.querySelector(${JSON.stringify(sel)}).scrollIntoView({block:'nearest'})`); const b = await p.box(sel); await p.move(b.x + b.w / 2, b.y + b.h / 2); await p.press(b.x + b.w / 2, b.y + b.h / 2); },
    /** Press at a, go to b in steps, and let go unless hold is set. */
    drag: async (a, b, { steps = 8, hold = false } = {}) => {
      await p.move(a.x, a.y); await p.mouse('mousePressed', a.x, a.y, { button: 'left', buttons: 1, clickCount: 1 });
      for (let i = 1; i <= steps; i++) { await p.move(a.x + (b.x - a.x) * i / steps, a.y + (b.y - a.y) * i / steps, { button: 'left', buttons: 1 }); await sleep(16); }
      if (!hold) await p.mouse('mouseReleased', b.x, b.y, { button: 'left', clickCount: 1 });
    },
    key: async (key, ...mods) => {
      const modifiers = mods.reduce((s, m) => s + KEYS[m], 0), code = /^[a-z]$/i.test(key) ? 'Key' + key.toUpperCase() : key, vk = CODES[key] || key.toUpperCase().charCodeAt(0);
      const text = key === 'Enter' ? '\r' : key.length === 1 && !modifiers ? key : undefined;
      await send('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', key, code, modifiers, windowsVirtualKeyCode: vk, ...(text ? { text } : {}) });
      await send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, modifiers, windowsVirtualKeyCode: vk });
    },
    type: (text) => send('Input.insertText', { text }),
    png: async (file) => { const r = await send('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(file, Buffer.from(r.data, 'base64')); },
    close: async () => { ws.close(); await fetch(`http://127.0.0.1:${port}/json/close/${t.id}`).catch(() => {}); },
  };
  await p.size(width, height); return p;
}

module.exports = { launch, sleep };
