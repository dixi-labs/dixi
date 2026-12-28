// signin.ts — Dixi's own sign-in page, in the customer's branding (Settings → Branding), 16.12.2026.
//
// Two modes, chosen by the reverse proxy per request with the `x-dixi-signin` header (trusted only together with the
// proxy secret, see dixi-auth.js):
//   form  Name + password (deploy/Caddyfile.basic). Replaces the browser's own password box, which cannot carry a logo.
//         The password is still checked by Caddy against deploy/users.caddy (bcrypt, `caddy hash-password`): Dixi
//         sends it to Caddy's internal check address (DIXI_SIGNIN_CHECK_URL, default http://caddy:8091/, never
//         published) and keeps no password of its own. A good password gives a signed session cookie; the person must
//         still be in users.caddy on every request (DIXI_USERS_FILE, mounted read-only), so removing a line signs
//         them out at once.
//   sso   Single sign-on (deploy/Caddyfile.sso): this page replaces oauth2-proxy's plain one; its button goes to
//         /oauth2/start. oauth2-proxy still does the sign-in itself.
//
// Rules: wrong passwords are slowed down per name and per address (5 tries, then 15 minutes); the sign-in form only
// accepts a same-site POST; the cookie is HttpOnly, SameSite=Lax, Secure over https; `rd` (where to go back) must be a
// path on this site.

import type { Dict, Req, Res } from '../types/core.js';
import fs = require('node:fs');
import crypto = require('node:crypto');
import http = require('node:http');

const COOKIE = 'dixi_s';
const SHORT_STAY = 12 * 3600 * 1000;           // without «Keep me signed in»: 12 hours, cookie dies with the browser
const LONG_STAY = 30 * 86400 * 1000;           // with it: 30 days
const MAX_TRIES = 5, LOCK_MS = 15 * 60 * 1000;    // 5 wrong tries → 15 minutes
const NAME_RE = /^[A-Za-z0-9._%+@-]{1,128}$/;
const esc = (v: string | null) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' } as Dict<string>)[c]);

let KEY: any = null;
/** dixi-auth.js hands over a secret it already holds (the proxy secret); else a random one (sessions end on restart). */
function init(secret: any) {
  KEY = crypto.createHash('sha256').update('dixi-signin|').update(secret && secret.length ? secret : crypto.randomBytes(32)).digest();
}

// ── who may sign in: deploy/users.caddy, re-read when it changes ─────────────────────────────────────────────────
const USERS = () => process.env.DIXI_USERS_FILE || '/etc/dixi/users.caddy';
let dsCache: Dict = { mtime: -1, names: null }, warned = false;
function userExists(name: string) {
  let st;
  try { st = fs.statSync(USERS()); } catch (e) {
    if (!warned) { warned = true; console.log(`[signin] ${USERS()} is not readable: removing someone from users.caddy only takes effect when their session ends`); }
    return true;
  }
  if (st.mtimeMs !== dsCache.mtime) {
    const names = new Set<any>();
    for (const line of fs.readFileSync(USERS(), 'utf8').split(/\r?\n/)) {
      const m = /^\s*([^#\s]+)\s+\S/.exec(line); if (m) names.add(m[1]);
    }
    dsCache = { mtime: st.mtimeMs, names };
  }
  return dsCache.names.has(name);
}

/** This person was taken off the list of users (sign-in with a password). false whenever the list does not decide: single sign-on, no list, an empty one. */
function left(email: string) {
  if (!/^(basic)?$/.test(String(process.env.DIXI_AUTH || '').trim().toLowerCase())) return false;
  const e = String(email || '').toLowerCase(), at = e.lastIndexOf('@');
  if (at < 1 || userExists(e) || !dsCache.names || !dsCache.names.size) return false;
  const own = String(process.env.DIXI_BASIC_DOMAIN || 'local').trim().toLowerCase().replace(/^@/, '');
  for (const n of dsCache.names) { const x = String(n).toLowerCase(); if (x === e || (!x.includes('@') && `${x}@${own}` === e)) return false; }
  return true;
}

// ── session cookie: base64url(JSON {u, exp}) . HMAC ─────────────────────────────────────────────────────────────────
const sign = (p: any) => crypto.createHmac('sha256', KEY).update(p).digest('base64url');
function cookieOf(req: Req) {
  const m = new RegExp('(?:^|;\\s*)' + COOKIE + '=([^;]+)').exec(String(req.headers.cookie || ''));
  return m ? m[1] : '';
}
/** The signed-in name from the session cookie, or '' (bad, expired, or no longer in users.caddy). */
function user(req: Req) {
  const v = cookieOf(req); const i = v.lastIndexOf('.');
  if (i < 1 || !KEY) return '';
  const p = v.slice(0, i), s = v.slice(i + 1);
  const a = Buffer.from(s), b = Buffer.from(sign(p));
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return '';
  let o; try { o = JSON.parse(Buffer.from(p, 'base64url').toString()); } catch (e) { return ''; }
  if (!o || typeof o.u !== 'string' || !NAME_RE.test(o.u) || !(o.exp > Date.now())) return '';
  return userExists(o.u) ? o.u : '';
}
const https = (req: Req) => String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https';
function setCookie(req: Req, res: Res, name: string, remember: boolean) {
  // Removing someone from users.caddy must end their session. If this process cannot read that file, it cannot see the
  // removal, so no 30-day sessions: 12 hours at most.
  if (remember) { try { fs.accessSync(USERS(), fs.constants.R_OK); } catch (e) { remember = false; } }
  const exp = Date.now() + (remember ? LONG_STAY : SHORT_STAY);
  const p = Buffer.from(JSON.stringify({ u: name, exp })).toString('base64url');
  res.setHeader('set-cookie', `${COOKIE}=${p}.${sign(p)}; Path=/; HttpOnly; SameSite=Lax${https(req) ? '; Secure' : ''}${remember ? `; Max-Age=${Math.floor(LONG_STAY / 1000)}` : ''}`);
}
const clearCookie = (req: Req, res: Res) => res.setHeader('set-cookie', `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax${https(req) ? '; Secure' : ''}; Max-Age=0`);

/** Where to go back after signing in: a path on this site only (no «//host», no scheme). */
function safeReturn(rd: string | null) {
  const s = String(rd || '');
  return /^\/(?![\\/])[^\s]*$/.test(s) && !s.startsWith('/_signin') && !s.startsWith('/_signout') ? s.slice(0, 2000) : '/';
}

// ── wrong-password brake ─────────────────────────────────────────────────────────────────────────────────────────────
const failures = new Map();   // key → { n, until }
function lockedFor(k: string) { const x = failures.get(k); return x && x.until > Date.now() ? Math.ceil((x.until - Date.now()) / 60000) : 0; }
function addFailure(k: string) {
  const x = failures.get(k) || { n: 0, until: 0 };
  x.n += 1; if (x.n >= MAX_TRIES) { x.until = Date.now() + LOCK_MS; x.n = 0; }
  failures.set(k, x);
  if (failures.size > 5000) for (const [key, v] of failures) if (v.until < Date.now()) failures.delete(key);
}

// ── password check: Caddy's internal address answers 204 for a good name + password, 401 otherwise ────────────────────
function checkPassword(name: string, password: string) {
  const u = new URL(process.env.DIXI_SIGNIN_CHECK_URL || 'http://caddy:8091/');
  return new Promise<any>((ok) => {
    const r = http.request({ hostname: u.hostname, port: u.port || 80, path: u.pathname, method: 'GET', timeout: 8000,
      headers: { authorization: 'Basic ' + Buffer.from(`${name}:${password}`).toString('base64') } }, (res) => {
      res.resume(); ok(res.statusCode! >= 200 && res.statusCode! < 300 ? 'ok' : (res.statusCode === 401 ? 'sai' : 'loi'));
    });
    r.on('timeout', () => r.destroy(new Error('timeout')));
    r.on('error', (e) => { console.log(`[signin] cannot reach the password check at ${u.href}: ${e.message}`); ok('loi'); });
    r.end();
  });
}

// ── the page ─────────────────────────────────────────────────────────────────────────────────────────────────────────
function providerOf() {
  const name = String(process.env.OAUTH2_PROXY_PROVIDER_DISPLAY_NAME || '').replace(/[<>&"'`]/g, '').trim();
  if (name) return name.slice(0, 40);
  const p = String(process.env.OAUTH2_PROXY_PROVIDER || '').toLowerCase();
  const iss = String(process.env.OAUTH2_PROXY_OIDC_ISSUER_URL || '').toLowerCase();
  if (p === 'google' || /accounts\.google\./.test(iss)) return 'Google';
  if (p === 'azure' || p === 'entra-id' || /microsoftonline|login\.microsoft/.test(iss)) return 'Microsoft';
  if (p === 'github') return 'GitHub';
  if (p === 'gitlab') return 'GitLab';
  if (/okta/.test(p + iss)) return 'Okta';
  if (/keycloak/.test(p)) return 'Keycloak';
  return '';
}
function page(mode: string, o: Dict) {
  let br = null, bm = null;
  try { br = (require('../system/branding.js') as typeof import('../system/branding.js')); } catch (e) { /* page still works, unbranded */ }
  try { bm = (require('../system/brandmark.js') as typeof import('../system/brandmark.js')); } catch (e) { /* no badge */ }
  const name = br ? br.name() : 'Dixi';
  const set = br ? br.org() : '';
  const org = set === 'your organization' || set.toLowerCase() === name.toLowerCase() ? '' : set;   // «to Dixi · Dixi» says nothing
  const provider = providerOf();
  const body = mode === 'sso'
    ? `<a class="pri" href="/oauth2/start?rd=${encodeURIComponent(o.rd)}">${esc(provider ? 'Sign in with ' + provider : 'Sign in')}</a>`
      + `<p class="note">You will be redirected to ${esc(provider || 'your organization’s sign-in page')} and returned to Dixi after sign-in.</p>`
    : `<form method="post" action="/_signin" autocomplete="on">
<input type="hidden" name="rd" value="${esc(o.rd)}">
<label for="u">Name</label><input id="u" name="u" autocomplete="username" autocapitalize="none" spellcheck="false" required maxlength="128" value="${esc(o.u || '')}"${o.u ? '' : ' autofocus'}>
<label for="p">Password</label><input id="p" name="p" type="password" autocomplete="current-password" required maxlength="200"${o.u ? ' autofocus' : ''}>
<label class="nho"><input type="checkbox" name="nho" value="1"${o.nho ? ' checked' : ''}> Keep me signed in for 30 days</label>
<button class="pri" type="submit">Sign in</button></form>
<p class="note">To reset your password, contact your Dixi administrator.</p>`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><title>Sign in · ${esc(name)}</title>${br ? br.faviconTag() : ''}<script src="/_i18n.js"></script>
<style>
:root{--bg:#f5f6f9;--surface:#fff;--line:#e2e5ec;--text:#1b2030;--muted:#5c6579;--brand:#344fa2;--brand-ink:#fff;--err:#c0392b;--err-soft:#fbe9e7}
@media (prefers-color-scheme:dark){:root:not([data-theme="light"]){--bg:#12151d;--surface:#1a1e29;--line:#2d3345;--text:#e6e8ef;--muted:#9aa3b5;--brand:#7d95e6;--brand-ink:#0f1320;--err:#ef6b5c;--err-soft:#3a1d1a}}
*{box-sizing:border-box}html{-webkit-text-size-adjust:100%;text-size-adjust:100%}
body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px 16px;background:var(--bg);color:var(--text);font:15px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
.card{width:100%;max-width:400px;background:var(--surface);border:1px solid var(--line);border-radius:14px;overflow:hidden;box-shadow:0 1px 2px rgba(16,24,40,.06),0 12px 32px rgba(16,24,40,.08)}
header{background:#344fa2;color:#fff;min-height:64px;display:flex;align-items:center;justify-content:center;padding:14px 20px}
.logo{font-weight:700;font-size:18px;display:flex;align-items:center;line-height:0}.logo svg{height:32px;width:auto}.logo small{display:none}
.logo:not(:has(svg,img)){line-height:1.3}
.in{padding:22px 24px 24px}h1{font-size:20px;margin:0 0 4px}.sub{color:var(--muted);margin:0 0 18px;font-size:14px}
label{display:block;font-weight:600;font-size:13px;margin:12px 0 5px}
input:not([type=checkbox]){width:100%;height:42px;padding:0 12px;font:inherit;color:var(--text);background:var(--surface);border:1px solid var(--line);border-radius:9px}
input:focus{outline:2px solid var(--brand);outline-offset:1px;border-color:var(--brand)}
label.nho{display:flex;align-items:center;gap:8px;font-weight:400;font-size:14px;margin:14px 0 4px;cursor:pointer}
.pri{display:flex;align-items:center;justify-content:center;width:100%;height:44px;margin-top:16px;border:0;border-radius:9px;background:var(--brand);color:var(--brand-ink);font-family:inherit;font-size:15px;font-weight:600;text-decoration:none;cursor:pointer}
.pri:hover{filter:brightness(1.07)}
.note{color:var(--muted);font-size:13px;margin:14px 0 0}
.err{background:var(--err-soft);color:var(--err);border-radius:8px;padding:9px 12px;font-size:14px;margin:0 0 6px}
.pb{margin-top:16px;text-align:center;font-size:12px;color:var(--muted)}.pb a{color:inherit;text-decoration:none}.pb b{color:var(--brand)}
${br ? br.appCss() : ''}
</style></head><body><main class="card">
<header><div class="logo">${br ? br.logoHtml() : 'Dixi'}</div></header>
<div class="in"><h1>Sign in</h1><p class="sub">to ${esc(name)}${org ? ' · <span translate="no">' + esc(org) + '</span>' : ''}</p>
${o.err ? `<div class="err" role="alert">${esc(o.err)}</div>` : ''}${body}
${bm && bm.on() ? `<div class="pb"><a href="${bm.SITE}" target="_blank" rel="noopener">Powered by <b>Dixi</b></a></div>` : ''}</div></main></body></html>`;
}
function sendPage(res: Res, code: number, html: string) {
  res.writeHead(code, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-frame-options': 'DENY',
    'referrer-policy': 'same-origin', 'content-security-policy': "default-src 'self'; img-src 'self' data:; style-src 'unsafe-inline'; script-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'" });
  res.end(html);
}

function readForm(req: Req, max: number) {
  return new Promise<any>((ok, fail) => {
    let n = 0; const parts: any = [];
    req.on('data', (c) => { n += c.length; if (n > max) { fail(new Error('too large')); req.destroy(); } else parts.push(c); });
    req.on('end', () => ok(new URLSearchParams(Buffer.concat(parts).toString('utf8'))));
    req.on('error', fail);
  });
}
const ip = (req: Req) => String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || String(req.socket && req.socket.remoteAddress || '');
function samePage(req: Req) {   // the POST must come from this site's own page
  const o = req.headers.origin || req.headers.referer || '';
  if (!o) return true;      // some privacy settings drop both; SameSite + same-host form still applies
  try { return new URL(o).host === String(req.headers['x-forwarded-host'] || req.headers.host || ''); } catch (e) { return false; }
}

/** Sign-in routes. Returns true when the request was answered. */
function handle(req: Req, res: Res, mode: string) {
  const url = new URL(req.url!, 'http://x');
  const p = url.pathname;
  if (p === '/_signout') {
    if (mode === 'sso') { res.writeHead(302, { location: '/oauth2/sign_out?rd=%2F', 'cache-control': 'no-store' }); res.end(); return true; }
    clearCookie(req, res);
    res.writeHead(302, { location: '/_signin', 'cache-control': 'no-store' }); res.end();
    return true;
  }
  if (p !== '/_signin') return false;
  if (req.method === 'GET' || req.method === 'HEAD') {
    if (mode === 'form' && user(req)) { res.writeHead(302, { location: safeReturn(url.searchParams.get('rd')) }); res.end(); return true; }
    sendPage(res, 200, page(mode, { rd: safeReturn(url.searchParams.get('rd')) }));
    return true;
  }
  if (req.method !== 'POST' || mode !== 'form') { res.writeHead(405); res.end(); return true; }
  if (!/^application\/x-www-form-urlencoded/i.test(String(req.headers['content-type'] || '')) || !samePage(req)) {
    res.writeHead(403, { 'content-type': 'text/plain' }); res.end('Use the Dixi sign-in page to sign in.'); return true;
  }
  readForm(req, 8192).then(async (f) => {
    const name = String(f.get('u') || '').trim(), password = String(f.get('p') || ''), rd = safeReturn(f.get('rd')), remember = f.get('nho') === '1';
    const again = (code: number, err: string) => sendPage(res, code, page('form', { rd, u: name, nho: remember, err }));
    if (!NAME_RE.test(name) || !password) return again(400, 'Enter your name and password.');
    const ipKey = 'ip:' + ip(req), nameKey = 'u:' + name.toLowerCase();
    const minutes = Math.max(lockedFor(ipKey), lockedFor(nameKey));
    if (minutes) return again(429, `Too many failed attempts. Try again in ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}.`);
    // Removed from users.caddy but caddy not restarted yet: caddy would still accept the password — this list wins.
    const result = userExists(name) ? await checkPassword(name, password) : 'sai';
    if (result === 'loi') return again(503, 'Sign-in is temporarily unavailable. Try again in one minute or contact your Dixi administrator.');
    if (result !== 'ok') {
      addFailure(ipKey); addFailure(nameKey);
      console.log(`[signin] wrong name or password for «${name}» from ${ip(req)}`);
      return again(401, 'Wrong name or password.');
    }
    failures.delete(nameKey);
    setCookie(req, res, name, remember);
    console.log(`[signin] ${name} signed in from ${ip(req)}${remember ? ' (30 days)' : ''}`);
    res.writeHead(303, { location: rd, 'cache-control': 'no-store' }); res.end();
  }).catch(() => { if (!res.headersSent) { res.writeHead(400); res.end(); } });
  return true;
}

/** Paths a signed-out person may load in form mode: the page itself and what it needs. */
const isOpenPath = (p: string) => p === '/_signin' || p === '/_signout' || p === '/_i18n.js' || p.endsWith('/_i18n.js');
/** Not signed in (form mode): pages go to the sign-in page; scripts and API calls get a plain 401. */
function askSignIn(req: Req, res: Res) {
  const url = new URL(req.url!, 'http://x');
  if (req.method === 'GET' && /text\/html/.test(String(req.headers.accept || ''))) {
    res.writeHead(302, { location: '/_signin?rd=' + encodeURIComponent(url.pathname + url.search), 'cache-control': 'no-store' });
  } else {
    res.writeHead(401, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    res.write(JSON.stringify({ error: 'Your session has ended. Reload the page to sign in again.' }));
  }
  res.end();
}

export { init, handle, user, left, isOpenPath as MO, askSignIn, safeReturn, providerOf, COOKIE };
