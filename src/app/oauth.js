// oauth.js — OAuth 2.1 authorization server for Dixi's MCP endpoint (P2 of the MCP design notes, 12.12.2026).
//
// Lets claude.ai (web, Desktop, mobile) and Claude Code add Dixi as a connector by URL only: the person signs in
// through Dixi's normal sign-in (Google via the proxy in front), sees a consent screen, picks read or read+propose,
// and Claude receives short-lived access tokens + rotating refresh tokens. What Claude can do afterwards is
// exactly what the MCP server allows that person (mcp.js) — OAuth only replaces copying a personal token by hand.
//
// Implements what Claude's connector docs require (checked 12.12.2026):
//   • 401 from /mcp with  WWW-Authenticate: Bearer resource_metadata="<origin>/.well-known/oauth-protected-resource"
//   • RFC 9728 protected-resource metadata (resource = <origin>/mcp exactly), RFC 8414 AS metadata (+ the OIDC path)
//   • RFC 7591 dynamic client registration (public clients, token_endpoint_auth_method "none")
//   • authorization code + PKCE S256 only; refresh tokens rotate (the new one is returned with the response that
//     invalidates the old); invalid refresh → 400 invalid_grant; /token takes application/x-www-form-urlencoded
//   • redirect URIs: https on an allowed host (claude.ai, claude.com, chatgpt.com by default; DIXI_OAUTH_REDIRECT_HOSTS) or a
//     loopback address (Claude Code). The consent screen shows the redirect hostname.
//   • RFC 8707 resource: when sent, it must be this Dixi's MCP URL (invalid_target otherwise).
'use strict';
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const ACCESS_TTL = 3600e3;                 // 1 hour
const CODE_TTL = 5 * 60e3;                 // authorization codes live 5 minutes, single use
const CONSENT_TTL = 10 * 60e3;             // a consent form must be submitted within 10 minutes
const MAX_CLIENTS = 500;

let ctx = null;          // { DATA, mcp (module), isGuest }
let clients = { items: [] };
const codes = new Map(); // code hash → { clientId, redirectUri, challenge, email, scope, days, exp }
const KHOA_FORM = crypto.randomBytes(32);  // signs consent forms; a restart just invalidates open forms

const goc = () => ctx.mcp.goc();
const resourceUrl = () => `${goc()}/mcp`;
const bam = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// ── client book ───────────────────────────────────────────────────────────────
const tepClients = () => path.join(ctx.DATA, 'oauth-clients.json');
function docClients() {
  try { clients = JSON.parse(fs.readFileSync(tepClients(), 'utf8')); if (!Array.isArray(clients.items)) clients = { items: [] }; }
  catch (e) { clients = { items: [] }; }
}
function ghiClients() {
  const tmp = tepClients() + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(clients, null, 1), { mode: 0o600 });
  fs.renameSync(tmp, tepClients());
}
const timClient = (id) => clients.items.find((c) => c.client_id === id) || null;

function init(c) { ctx = c; docClients(); }

const hostDuoc = () => String(process.env.DIXI_OAUTH_REDIRECT_HOSTS || 'claude.ai,claude.com,chatgpt.com').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
function redirectHopLe(u) {
  let x;
  try { x = new URL(String(u)); } catch (e) { return false; }
  if (x.hash) return false;
  if (x.protocol === 'http:') return ['localhost', '127.0.0.1', '[::1]'].includes(x.hostname);
  return x.protocol === 'https:' && hostDuoc().includes(x.hostname.toLowerCase());
}
/** Loopback redirect URIs match ignoring the port (Claude Code picks an ephemeral one), everything else exactly. */
function khopRedirect(registered, given) {
  if (registered.includes(given)) return true;
  let g; try { g = new URL(given); } catch (e) { return false; }
  if (g.protocol !== 'http:') return false;
  return registered.some((r) => {
    let x; try { x = new URL(r); } catch (e) { return false; }
    const lb = (h) => ['localhost', '127.0.0.1', '[::1]'].includes(h);
    return x.protocol === 'http:' && lb(x.hostname) && lb(g.hostname) && x.pathname === g.pathname;
  });
}

// ── helpers ───────────────────────────────────────────────────────────────────
function json(res, code, o, extra) {
  res.writeHead(code, Object.assign({ 'content-type': 'application/json', 'cache-control': 'no-store', pragma: 'no-cache' }, extra || {}));
  res.end(JSON.stringify(o));
}
const loiOAuth = (res, code, error, desc) => json(res, code, { error, error_description: desc });
function docThan(req, limit) {
  return new Promise((resolve) => {
    const ch = []; let n = 0;
    req.on('data', (c) => { n += c.length; if (n > limit) { req.destroy(); resolve(null); } else ch.push(c); });
    req.on('end', () => resolve(Buffer.concat(ch).toString('utf8')));
    req.on('error', () => resolve(null));
  });
}
function docForm(raw, ct) {
  if (raw == null) return null;
  if (/application\/json/i.test(ct || '')) { try { return JSON.parse(raw || '{}'); } catch (e) { return null; } }
  return Object.fromEntries(new URLSearchParams(raw));
}
const kyForm = (o) => crypto.createHmac('sha256', KHOA_FORM).update(JSON.stringify(o)).digest('base64url');

// ── public endpoints (no sign-in): discovery, registration, token ─────────────
function metaResource() {
  return { resource: resourceUrl(), authorization_servers: [goc()], scopes_supported: ['read', 'edit'],
    bearer_methods_supported: ['header'], resource_name: 'Dixi' };
}
function metaServer() {
  const o = goc();
  return { issuer: o, authorization_endpoint: `${o}/oauth/authorize`, token_endpoint: `${o}/oauth/token`,
    registration_endpoint: `${o}/oauth/register`, revocation_endpoint: `${o}/oauth/revoke`,
    response_types_supported: ['code'], grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'], token_endpoint_auth_methods_supported: ['none'],
    revocation_endpoint_auth_methods_supported: ['none'], scopes_supported: ['read', 'edit'],
    // RFC 9207: every authorization response carries iss. ChatGPT then uses its stable callback
    // https://chatgpt.com/connector_platform_oauth_redirect instead of a per-connector one.
    authorization_response_iss_parameter_supported: true };
}

/** Routes that must work WITHOUT a signed-in user. Returns true when handled. */
function handlePublic(req, res, url) {
  const p = url.pathname;
  if (process.env.DIXI_MCP === '0' && (p.startsWith('/oauth/') || p.startsWith('/.well-known/oauth') || p === '/.well-known/openid-configuration')) {
    json(res, 404, { error: 'not_found' }); return true;
  }
  if (req.method === 'GET' && (p === '/.well-known/oauth-protected-resource' || p === '/.well-known/oauth-protected-resource/mcp')) {
    json(res, 200, metaResource(), { 'access-control-allow-origin': '*' }); return true;
  }
  if (req.method === 'GET' && (p === '/.well-known/oauth-authorization-server' || p === '/.well-known/openid-configuration')) {
    json(res, 200, metaServer(), { 'access-control-allow-origin': '*' }); return true;
  }
  if (p === '/oauth/register') {
    if (req.method !== 'POST') { loiOAuth(res, 405, 'invalid_request', 'Use POST.'); return true; }
    docThan(req, 20000).then((raw) => {
      const b = docForm(raw, 'application/json');
      if (!b || typeof b !== 'object') return loiOAuth(res, 400, 'invalid_client_metadata', 'Body must be JSON.');
      const uris = Array.isArray(b.redirect_uris) ? b.redirect_uris.map(String).slice(0, 10) : [];
      if (!uris.length) return loiOAuth(res, 400, 'invalid_redirect_uri', 'redirect_uris is required.');
      const bad = uris.find((u) => !redirectHopLe(u));
      // Logged so a new AI client (e.g. Gemini on the web) can be allowed quickly: its callback host shows up here.
      if (bad) ctx.mcp.book.audit({ event: 'oauth_register_refused', name: String(b.client_name || '').slice(0, 80), redirect: uris.map((u) => String(u).slice(0, 200)) });
      if (bad) return loiOAuth(res, 400, 'invalid_redirect_uri', `Redirect URI not allowed: ${bad.slice(0, 120)} (https on ${hostDuoc().join(', ')}, or a loopback address).`);
      if (b.token_endpoint_auth_method && b.token_endpoint_auth_method !== 'none') {
        return loiOAuth(res, 400, 'invalid_client_metadata', 'Only public clients are supported (token_endpoint_auth_method "none").');
      }
      docClients();
      if (clients.items.length >= MAX_CLIENTS) {
        // Make room by dropping the clients unused for longest (DCR registers one per fresh connection).
        clients.items.sort((a, c) => (c.lastUsed || c.created) - (a.lastUsed || a.created));
        clients.items = clients.items.slice(0, MAX_CLIENTS - 50);
      }
      const c = { client_id: 'dc_' + crypto.randomBytes(12).toString('base64url'), client_name: String(b.client_name || 'MCP client').replace(/[\u0000-\u001f<>]/g, '').slice(0, 80),
        redirect_uris: uris, created: Date.now(), lastUsed: 0 };
      clients.items.push(c);
      ghiClients();
      ctx.mcp.book.audit({ event: 'oauth_client_registered', client: c.client_id, name: c.client_name, redirect: uris });
      json(res, 201, { client_id: c.client_id, client_id_issued_at: Math.floor(c.created / 1000), client_name: c.client_name,
        redirect_uris: uris, grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: 'none' });
    });
    return true;
  }
  if (p === '/oauth/token') {
    if (req.method !== 'POST') { loiOAuth(res, 405, 'invalid_request', 'Use POST.'); return true; }
    docThan(req, 20000).then((raw) => token(req, res, docForm(raw, req.headers['content-type'])));
    return true;
  }
  if (p === '/oauth/revoke') {
    if (req.method !== 'POST') { loiOAuth(res, 405, 'invalid_request', 'Use POST.'); return true; }
    docThan(req, 20000).then((raw) => {
      const b = docForm(raw, req.headers['content-type']) || {};
      const book = ctx.mcp.book;
      const t = book.find(b.token, 'refresh') || book.find(b.token, 'access');
      if (t && t.family) { book.revokeFamily(t.family, 'client'); book.save(); }
      res.writeHead(200, { 'cache-control': 'no-store' }); res.end();       // RFC 7009: always 200
    });
    return true;
  }
  return false;
}

function capToken(c, email, scope, days, family, refreshExpires) {
  const book = ctx.mcp.book;
  book.read();
  const fam = family || ('f' + crypto.randomBytes(6).toString('hex'));
  const base = { email, scope, clientId: c.client_id, clientName: c.client_name, family: fam, name: c.client_name };
  const access = book.add(Object.assign({ kind: 'access', expires: Date.now() + ACCESS_TTL }, base));
  const refresh = book.add(Object.assign({ kind: 'refresh', expires: refreshExpires || Date.now() + days * 86400e3, days }, base));
  book.save();
  return { access_token: access, token_type: 'Bearer', expires_in: Math.round(ACCESS_TTL / 1000), refresh_token: refresh, scope };
}

function token(req, res, b) {
  if (!b) return loiOAuth(res, 400, 'invalid_request', 'Send the parameters as application/x-www-form-urlencoded.');
  docClients();
  const c = timClient(String(b.client_id || ''));
  if (!c) return loiOAuth(res, 401, 'invalid_client', 'Unknown client_id — register again.');
  if (b.resource && String(b.resource).replace(/\/+$/, '') !== resourceUrl()) return loiOAuth(res, 400, 'invalid_target', `resource must be ${resourceUrl()}`);
  c.lastUsed = Date.now();
  if (b.grant_type === 'authorization_code') {
    const k = bam(String(b.code || ''));
    const m = codes.get(k);
    codes.delete(k);                                          // single use, even when the exchange fails
    if (!m || Date.now() > m.exp || m.clientId !== c.client_id) return loiOAuth(res, 400, 'invalid_grant', 'Authorization code is invalid, used or expired.');
    if (String(b.redirect_uri || '') !== m.redirectUri) return loiOAuth(res, 400, 'invalid_grant', 'redirect_uri does not match the authorization request.');
    const v = String(b.code_verifier || '');
    if (!/^[A-Za-z0-9._~-]{43,128}$/.test(v) || crypto.createHash('sha256').update(v).digest('base64url') !== m.challenge) {
      return loiOAuth(res, 400, 'invalid_grant', 'PKCE verification failed.');
    }
    try { ghiClients(); } catch (e) { /* lastUsed is best effort */ }
    const out = capToken(c, m.email, m.scope, m.days);
    ctx.mcp.book.audit({ email: m.email, event: 'oauth_authorized', client: c.client_id, name: c.client_name, scope: m.scope, days: m.days });
    return json(res, 200, out);
  }
  if (b.grant_type === 'refresh_token') {
    const book = ctx.mcp.book;
    const t = book.find(String(b.refresh_token || ''), 'refresh');
    // Replay of a refresh token that was ALREADY rotated: someone holds a copy (RFC 9700 §4.14.2). Kill the whole
    // connection — the thief's fresh tokens die too; the person simply connects again.
    if (t && t.revoked && t.revokedBy === 'rotated' && t.clientId === c.client_id) {
      const n = book.revokeFamily(t.family, 'refresh-replay');
      book.save();
      book.audit({ email: t.email, event: 'oauth_refresh_replay', client: c.client_id, family: t.family, revoked: n });
      return loiOAuth(res, 400, 'invalid_grant', 'Refresh token was already used. The connection has been closed; connect again.');
    }
    if (!t || t.revoked || Date.now() > t.expires || t.clientId !== c.client_id) return loiOAuth(res, 400, 'invalid_grant', 'Refresh token is invalid, revoked or expired.');
    // Rotate: the old refresh token dies in the same response that hands out the new one.
    t.revoked = Date.now(); t.revokedBy = 'rotated';
    book.save();                       // persist the revocation BEFORE anything re-reads the book from disk
    const out = capToken(c, t.email, t.scope, t.days, t.family, t.expires);
    try { ghiClients(); } catch (e) { /* best effort */ }
    return json(res, 200, out);
  }
  return loiOAuth(res, 400, 'unsupported_grant_type', 'Use authorization_code or refresh_token.');
}

// ── /oauth/authorize (needs the signed-in user) ───────────────────────────────
function loiTrang(res, code, title, msg) {
  res.writeHead(code, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
  res.end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title>`
    + '<style>html{-webkit-text-size-adjust:100%;text-size-adjust:100%}body{font:15px/1.5 system-ui,sans-serif;max-width:520px;margin:12vh auto;padding:0 20px;color:#1f2937}h1{font-size:20px}</style></head>'
    + `<body><h1>${esc(title)}</h1><p>${esc(msg)}</p></body></html>`);
}
function veDongY(res, user, c, q, sig) {
  const host = new URL(q.redirect_uri).host;
  const xinSua = /\bedit\b/.test(String(q.scope || ''));
  const an = Object.entries(q).map(([k, v]) => `<input type="hidden" name="${esc(k)}" value="${esc(v)}">`).join('');
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-frame-options': 'DENY',
    'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self' https: http://localhost:* http://127.0.0.1:*; frame-ancestors 'none'" });
  res.end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Connect to Dixi</title>
<style>:root{--ink:#16123F;--indigo:#4C3FE0;--mut:#5b5b6b;--line:#e6e6ee}*{box-sizing:border-box}body{margin:0;font:15px/1.55 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:#191919;background:#F7F7FB}
header{background:var(--ink);color:#fff;padding:14px 24px;font-weight:700}main{max-width:560px;margin:7vh auto;padding:0 20px}.card{background:#fff;border:1px solid var(--line);border-radius:12px;padding:26px}
h1{margin:0 0 6px;font-size:22px;color:var(--ink)}p,li{color:var(--mut)}code{background:#f1f1f6;padding:1px 6px;border-radius:4px}label{display:block;margin:6px 0;color:#191919}
select{font:inherit;padding:6px 8px;border:1px solid var(--line);border-radius:6px}.row{display:flex;gap:10px;margin-top:20px}button{font:inherit;font-weight:600;padding:10px 18px;border-radius:8px;border:1px solid var(--indigo);cursor:pointer}
.ok{background:var(--indigo);color:#fff}.no{background:#fff;color:var(--indigo)}.note{font-size:13px}</style></head>
<body><header>dixi</header><main><div class="card">
<h1>Connect ${esc(c.client_name)} to Dixi?</h1>
<p>${esc(c.client_name)} will act on behalf of <b>${esc(user.email)}</b> and return to <code>${esc(host)}</code>.</p>
<form method="post" action="authorize">${an}<input type="hidden" name="_sig" value="${esc(sig)}">
<label><input type="radio" name="_scope" value="read"${xinSua ? '' : ' checked'}> Read only: list reports and read their data</label>
<label><input type="radio" name="_scope" value="edit"${xinSua ? ' checked' : ''}> Read and propose changes: each change remains a preview until it is published</label>
<label>Stay connected for <select name="_days"><option value="30">30 days</option><option value="90" selected>90 days</option><option value="180">180 days</option><option value="365">365 days</option></select></label>
<ul class="note"><li>Access is limited to the reports you can view.</li>
<li>It cannot change access, connections, schedules or admins, or delete anything.</li>
<li>To disconnect, open Dixi → Account → AI access.</li></ul>
<div class="row"><button class="ok" name="_action" value="allow">Allow</button><button class="no" name="_action" value="deny">Cancel</button></div>
</form></div></main></body></html>`);
}
function veLai(res, redirectUri, params) {
  const u = new URL(redirectUri);
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== '') u.searchParams.set(k, v);
  res.writeHead(302, { location: u.href, 'cache-control': 'no-store' });
  res.end();
}

/** /oauth/authorize — GET shows consent, POST records the decision. user = the signed-in person. */
function handleAuthorize(req, res, url, user) {
  if (url.pathname !== '/oauth/authorize') return false;
  if (process.env.DIXI_MCP === '0') { loiTrang(res, 404, 'Not available', 'AI access is turned off.'); return true; }
  if (ctx.isGuest(user)) { loiTrang(res, 403, 'Sign-in required', 'Guest accounts cannot connect apps.'); return true; }
  const chay = (q) => {
    docClients();
    const c = timClient(String(q.client_id || ''));
    if (!c) return loiTrang(res, 400, 'Unknown app', 'This app is not registered with Dixi. Connect again from the app.');
    const ru = String(q.redirect_uri || '');
    // Without a matching redirect URI nothing may be redirected anywhere — show the error here instead.
    if (!ru || !khopRedirect(c.redirect_uris, ru)) return loiTrang(res, 400, 'Invalid return address', 'The return address does not match the address registered by the app.');
    if (q.response_type !== 'code') return veLai(res, ru, { error: 'unsupported_response_type', state: q.state, iss: goc() });
    if (!q.code_challenge || q.code_challenge_method !== 'S256' || !/^[A-Za-z0-9_-]{43}$/.test(String(q.code_challenge))) {
      return veLai(res, ru, { error: 'invalid_request', error_description: 'PKCE with code_challenge_method=S256 is required.', state: q.state, iss: goc() });
    }
    if (q.resource && String(q.resource).replace(/\/+$/, '') !== resourceUrl()) return veLai(res, ru, { error: 'invalid_target', state: q.state, iss: goc() });
    return { c, ru };
  };
  if (req.method === 'GET') {
    const q = Object.fromEntries(url.searchParams);
    const ok = chay(q);
    if (!ok || !ok.c) return true;
    const giu = { response_type: 'code', client_id: q.client_id, redirect_uri: q.redirect_uri, code_challenge: q.code_challenge,
      code_challenge_method: 'S256', state: q.state || '', scope: q.scope || '', resource: q.resource || '', _t: String(Date.now()) };
    veDongY(res, user, ok.c, giu, kyForm(Object.assign({ who: user.email }, giu)));
    return true;
  }
  if (req.method === 'POST') {
    docThan(req, 20000).then((raw) => {
      const b = docForm(raw, req.headers['content-type']);
      if (!b) return loiTrang(res, 400, 'Bad request', 'Could not read the form.');
      const giu = { response_type: b.response_type, client_id: b.client_id, redirect_uri: b.redirect_uri, code_challenge: b.code_challenge,
        code_challenge_method: b.code_challenge_method, state: b.state || '', scope: b.scope || '', resource: b.resource || '', _t: b._t };
      // The form is bound to THIS signed-in person and to these exact parameters, and expires after 10 minutes.
      const sig = Buffer.from(String(b._sig || ''));
      const dung = Buffer.from(kyForm(Object.assign({ who: user.email }, giu)));
      if (sig.length !== dung.length || !crypto.timingSafeEqual(sig, dung) || Date.now() - Number(b._t) > CONSENT_TTL) {
        return loiTrang(res, 400, 'Form expired', 'Connect again from the app.');
      }
      const ok = chay(giu);
      if (!ok || !ok.c) return;
      if (b._action !== 'allow') return veLai(res, ok.ru, { error: 'access_denied', state: giu.state, iss: goc() });
      const scope = b._scope === 'edit' ? 'edit' : 'read';
      const days = [30, 90, 180, 365].includes(Number(b._days)) ? Number(b._days) : 90;
      const code = crypto.randomBytes(32).toString('base64url');
      codes.set(bam(code), { clientId: ok.c.client_id, redirectUri: giu.redirect_uri, challenge: giu.code_challenge, email: String(user.email).toLowerCase(),
        scope, days, exp: Date.now() + CODE_TTL });
      for (const [k, v] of codes) if (Date.now() > v.exp) codes.delete(k);
      veLai(res, ok.ru, { code, state: giu.state, iss: goc() });
    });
    return true;
  }
  loiTrang(res, 405, 'Not allowed', 'Use the link from the app.');
  return true;
}

module.exports = { init, handlePublic, handleAuthorize };
