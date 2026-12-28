// connect-oauth.ts — «Sign in with Microsoft / Google / Databricks» for data connections (13.12.2026).
//
// Before this, every connection ran on a fixed secret (token, service-account key, password). That is still
// the recommended way for production reports. This module adds the Power BI style alternative: an admin signs in
// with their own account in a pop-up, Dixi keeps the REFRESH TOKEN (encrypted with the other secrets) and turns it
// into a short-lived access token before each refresh.
//
// Rules:
//   1. The refresh token never leaves the main process. A query's child process only receives the access token
//      (valid ~1 hour), never the refresh token or the OAuth client secret.
//   2. Authorization code flow with PKCE and a one-time `state` bound to the admin who started it (10 minutes).
//   3. Each install registers ITS OWN OAuth app with each provider (Dixi is self-hosted, so the redirect URI is
//      the customer's own address). Nothing goes through a Dixi-run server. Settings come from the environment:
//        Microsoft   DIXI_MS_CLIENT_ID, DIXI_MS_CLIENT_SECRET, DIXI_MS_TENANT (default «organizations»)
//        Google      DIXI_GOOGLE_CLIENT_ID, DIXI_GOOGLE_CLIENT_SECRET
//        Databricks  DIXI_DBX_OAUTH_CLIENT_ID, DIXI_DBX_OAUTH_CLIENT_SECRET (secret optional: public client + PKCE)
//      Endpoint overrides for national clouds (and tests): DIXI_MS_AUTHORITY, DIXI_GRAPH_URL,
//      DIXI_GOOGLE_AUTH_URL, DIXI_GOOGLE_TOKEN_URL.
//   4. A refresh that the provider refuses (invalid_grant: password changed, consent revoked, token expired) marks
//      the connection «sign-in expired»; the Connections page shows it and the build log says who must sign in.

import type { Dict } from '../types/core.js';
import crypto = require('node:crypto');

const env = (k: string, d?: string | undefined) => String(process.env[k] || d || '').trim();
const msAuthority = () => env('DIXI_MS_AUTHORITY', 'https://login.microsoftonline.com').replace(/\/+$/, '');
const graphUrl = () => env('DIXI_GRAPH_URL', 'https://graph.microsoft.com/v1.0').replace(/\/+$/, '');
const dbxHost = (config: Dict) => String((config && config.host) || '').replace(/^https?:\/\//, '').replace(/\/+$/, '');

/** «Sign in with Databricks» sends the client secret of this installation to the host of the connection, and an editor types that host. So: only
 *  Databricks itself, and what an admin adds in DIXI_DBX_OAUTH_HOSTS (names or endings, separated by commas). */
function dbxHostOk(host: string) {
  const h = String(host || '').toLowerCase();
  if (/^[a-z0-9.-]+\.(azuredatabricks\.net|cloud\.databricks\.com|gcp\.databricks\.com|databricks\.azure\.(us|cn)|cloud\.databricks\.us)$/.test(h)) return true;
  return env('DIXI_DBX_OAUTH_HOSTS').toLowerCase().split(',').map((x) => x.trim()).filter(Boolean).some((x) => h === x || (x.startsWith('.') && h.endsWith(x)));
}
/** Which provider signs in for which connection type. */
const PROVIDER_OF: Dict = { excel365: 'microsoft', gsheet: 'google', bigquery: 'google', databricks: 'databricks' };
const PROVIDER_NAME: Dict = { microsoft: 'Microsoft', google: 'Google', databricks: 'Databricks' };

/** Provider settings for one connection. Scopes are the least each connection type needs (read-only). */
function provider(type: any, config: Dict) {
  const p = PROVIDER_OF[type];
  if (p === 'microsoft') {
    const tenant = env('DIXI_MS_TENANT', 'organizations');
    return { id: p, name: 'Microsoft', clientId: env('DIXI_MS_CLIENT_ID'), clientSecret: env('DIXI_MS_CLIENT_SECRET'),
      authUrl: `${msAuthority()}/${encodeURIComponent(tenant)}/oauth2/v2.0/authorize`,
      tokenUrl: `${msAuthority()}/${encodeURIComponent(tenant)}/oauth2/v2.0/token`,
      scope: 'offline_access openid email profile https://graph.microsoft.com/Files.Read.All https://graph.microsoft.com/Sites.Read.All',
      scopeOnRefresh: true, extra: { prompt: 'select_account' } };
  }
  if (p === 'google') {
    return { id: p, name: 'Google', clientId: env('DIXI_GOOGLE_CLIENT_ID'), clientSecret: env('DIXI_GOOGLE_CLIENT_SECRET'),
      authUrl: env('DIXI_GOOGLE_AUTH_URL', 'https://accounts.google.com/o/oauth2/v2/auth'),
      tokenUrl: env('DIXI_GOOGLE_TOKEN_URL', 'https://oauth2.googleapis.com/token'),
      // Sheets: read-only, unless the connection lets Forms add rows (config.allowWrite) — then edit access.
      scope: 'openid email ' + (type === 'bigquery' ? 'https://www.googleapis.com/auth/bigquery.readonly'
        : config && config.allowWrite === 'yes' ? 'https://www.googleapis.com/auth/spreadsheets' : 'https://www.googleapis.com/auth/spreadsheets.readonly'),
      // offline + consent: Google only returns a refresh token on a consent screen.
      extra: { access_type: 'offline', prompt: 'consent', include_granted_scopes: 'true' } };
  }
  if (p === 'databricks') {
    const typed = dbxHost(config), host = dbxHostOk(typed) ? typed : '';
    return { id: p, name: 'Databricks', clientId: env('DIXI_DBX_OAUTH_CLIENT_ID'), clientSecret: env('DIXI_DBX_OAUTH_CLIENT_SECRET'),
      publicOk: true, authUrl: host ? `https://${host}/oidc/v1/authorize` : '', tokenUrl: host ? `https://${host}/oidc/v1/token` : '',
      scope: 'all-apis offline_access', basicAuth: true, host };        // no host = no address to send the secret to
  }
  return null;
}
const configured = (pv: any) => !!(pv && pv.clientId && (pv.clientSecret || pv.publicOk) && pv.authUrl);
/** For the Connections page: which providers this install has set up. */
const statusOf = () => ({
  microsoft: configured(provider('excel365', {})),
  google: configured(provider('gsheet', {})),
  databricks: !!env('DIXI_DBX_OAUTH_CLIENT_ID'),
});

// ── authorization: begin → provider → callback ─────────────────────────────────────────────────────
const pending = new Map();          // state → { id, email, verifier, redirectUri, type, config, exp }
function cleanUp() { const now = Date.now(); for (const [k, v] of pending) if (v.exp < now) pending.delete(k); }

/** Returns { url } to open in a pop-up, or { error }. `base` = the page's own folder (…/admin/), which decides
 *  the redirect URI the admin registered with the provider: <base>_connections/oauth/callback. */
function startSignIn({ id, type, config, email, base }: Dict) {
  const pv = provider(type, config);
  if (!pv) return { error: 'This connection type does not support sign-in.' };
  if (pv.id === 'databricks' && dbxHost(config) && !pv.host) return { error: `"${dbxHost(config).slice(0, 80)}" is not an address of Databricks. For a workspace under its own domain, an admin adds it to DIXI_DBX_OAUTH_HOSTS in .env.` };
  if (!configured(pv)) return { error: `${pv.name} sign-in is not configured on this server. An administrator must register an OAuth app and set ${pv.id === 'microsoft' ? 'DIXI_MS_CLIENT_ID / DIXI_MS_CLIENT_SECRET' : pv.id === 'google' ? 'DIXI_GOOGLE_CLIENT_ID / DIXI_GOOGLE_CLIENT_SECRET' : 'DIXI_DBX_OAUTH_CLIENT_ID'} (see docs/customer/sign-in-connections.md).` };
  let b;
  try { b = new URL(String(base || '')); } catch (e) { return { error: 'Invalid page address.' }; }
  const local = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(b.hostname);
  if (b.protocol !== 'https:' && !(b.protocol === 'http:' && local)) return { error: 'Sign-in requires Dixi to use https.' };
  const redirectUri = b.origin + b.pathname.replace(/[^/]*$/, '') + '_connections/oauth/callback';
  cleanUp();
  const state = crypto.randomBytes(24).toString('base64url');
  const verifier = crypto.randomBytes(48).toString('base64url');
  const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
  pending.set(state, { id, email, verifier, redirectUri, type, config, exp: Date.now() + 10 * 60_000 });
  const q = new URLSearchParams(Object.assign({ client_id: pv.clientId, response_type: 'code', redirect_uri: redirectUri,
    scope: pv.scope, state, code_challenge: challenge, code_challenge_method: 'S256' }, pv.extra || {}));
  return { url: `${pv.authUrl}?${q}`, redirectUri };
}

async function callToken(pv: any, form: any) {
  const headers: Dict = { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' };
  const body = new URLSearchParams(form);
  if (pv.clientSecret && pv.basicAuth) headers.authorization = 'Basic ' + Buffer.from(`${pv.clientId}:${pv.clientSecret}`).toString('base64');
  else if (pv.clientSecret) body.set('client_secret', pv.clientSecret);
  body.set('client_id', pv.clientId);
  const res = await fetch(pv.tokenUrl, { method: 'POST', headers, body, redirect: 'error' });
  const text = await res.text();
  let j: Dict = {};
  try { j = JSON.parse(text); } catch (e) { /* not JSON */ }
  if (!res.ok || !j.access_token) {
    const err = new Error(`${pv.name} sign-in: ${j.error_description || j.error || ('HTTP ' + res.status)}`.slice(0, 400));
    err.invalidGrant = j.error === 'invalid_grant' || j.error === 'interaction_required' || j.error === 'consent_required';
    throw err;
  }
  return j;
}
/** Who signed in: e-mail from the id_token (received straight from the token endpoint over TLS), else ask the provider. */
async function accountOf(pv: any, tok: any) {
  if (tok.id_token) {
    try {
      const c = JSON.parse(Buffer.from(String(tok.id_token).split('.')[1], 'base64url').toString());
      const e = c.email || c.preferred_username || c.upn || c.unique_name;
      if (e) return String(e);
    } catch (e) { /* fall through */ }
  }
  try {
    if (pv.id === 'databricks') {
      const r = await fetch(`https://${pv.host}/api/2.0/preview/scim/v2/Me`, { headers: { authorization: `Bearer ${tok.access_token}` } });
      if (r.ok) { const j = await r.json(); return String(j.userName || (j.emails && j.emails[0] && j.emails[0].value) || ''); }
    }
    if (pv.id === 'microsoft') {
      const r = await fetch(`${graphUrl()}/me?$select=mail,userPrincipalName`, { headers: { authorization: `Bearer ${tok.access_token}` } });
      if (r.ok) { const j = await r.json(); return String(j.mail || j.userPrincipalName || ''); }
    }
  } catch (e) { /* the account name is only for display */ }
  return '';
}

/** Callback: returns { id, email (of the admin who began), oauth: { provider, refreshToken, account, scope, at } }. */
async function finishSignIn(params: any, email: string) {
  cleanUp();
  const st = pending.get(String(params.get('state') || ''));
  if (!st) throw new Error('This sign-in link has expired or was already used. Sign in again from the Connections page.');
  pending.delete(String(params.get('state')));
  if (st.email !== email) throw new Error('This sign-in was started by another account.');
  if (params.get('error')) throw new Error(`Sign-in cancelled: ${params.get('error_description') || params.get('error')}`.slice(0, 300));
  const code = String(params.get('code') || '');
  if (!code) throw new Error('The provider returned no code.');
  const pv = provider(st.type, st.config);
  const tok = await callToken(pv, { grant_type: 'authorization_code', code, redirect_uri: st.redirectUri, code_verifier: st.verifier });
  if (!tok.refresh_token) {
    throw new Error(`${pv!.name} returned no refresh token. Scheduled refreshes are not possible.`
      + (pv!.id === 'microsoft' ? ' The app requires the "offline_access" permission.' : ''));
  }
  const account = await accountOf(pv, tok);
  return { id: st.id, oauth: { provider: pv!.id, refreshToken: tok.refresh_token, account, scope: tok.scope || pv!.scope, at: Date.now(), host: pv!.host || undefined },
    access: { token: tok.access_token, exp: Date.now() + (Number(tok.expires_in) || 3600) * 1000 } };
}

// ── access tokens for builds ─────────────────────────────────────────────────────────────────────
const accessCache = new Map();            // connection id → { token, exp, rt }  (rt = refresh token it was made from)
/** Access token for a connection. `oauth` = the decrypted { provider, refreshToken, … }.
 *  Returns { token, refreshToken? } — refreshToken is set when the provider ROTATED it and the caller must save it. */
async function getAccess(id: string, type: string | number, config: any, oauth: Dict) {
  const c = accessCache.get(id);
  if (c && c.rt === oauth.refreshToken && c.exp > Date.now() + 120_000) return { token: c.token };
  const pv = provider(type, config);
  if (!configured(pv)) throw new Error(`${PROVIDER_NAME[PROVIDER_OF[type]] || 'OAuth'} sign-in is no longer configured on this server (client ID or secret missing).`);
  const form: Dict = { grant_type: 'refresh_token', refresh_token: oauth.refreshToken };
  if (pv!.scopeOnRefresh) form.scope = pv!.scope;
  const j = await callToken(pv, form);
  const renewed = j.refresh_token && j.refresh_token !== oauth.refreshToken ? j.refresh_token : '';
  accessCache.set(id, { token: j.access_token, exp: Date.now() + (Number(j.expires_in) || 3600) * 1000, rt: renewed || oauth.refreshToken });
  return { token: j.access_token, refreshToken: renewed || undefined };
}
const forget = (id: string) => accessCache.delete(id);
/** Remember the access token obtained at sign-in, so the first Test right after does not refresh again. */
const rememberAccess = (id: string, access: Dict, rt: any) => accessCache.set(id, { token: access.token, exp: access.exp, rt });

export { PROVIDER_OF, PROVIDER_NAME, provider, statusOf, startSignIn, finishSignIn, getAccess, forget, rememberAccess, graphUrl, msAuthority };
