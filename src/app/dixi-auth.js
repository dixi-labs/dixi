// dixi-auth.js — Dixi's sign-in layer. Loaded before server.js: `node -r ./dixi-auth.js server.js`.
//
// The engine (server.js) only knows the viewer through two headers `x-dixi-user` + `x-dixi-sig`, HMAC-signed
// with DIXI_IDENTITY_KEY. Dixi has no sign-in screen of its own: SIGN-IN is delegated to the reverse proxy in front (Caddy basic auth, oauth2-proxy + OIDC,
// nginx…). The proxy puts the user's name / email into a header; this file reads that header and signs it into
// exactly the form server.js expects. The engine is not changed at all.
//
// Environment variables:
//   DIXI_USER_HEADER      header holding the user (default x-remote-user; oauth2-proxy uses
//                         x-auth-request-email)
//   DIXI_TRUSTED_PROXIES  who is trusted to send that header: "private" (default — loopback + private networks,
//                         enough for Docker), "loopback", or a comma-separated list of IPs
//   DIXI_BASIC_DOMAIN     suffix appended to sign-in names that are not emails (default "local")
//   DIXI_BIND             listen address (default 127.0.0.1; set 0.0.0.0 inside a container)
//   DIXI_PROXY_SECRET     (recommended) secret string the proxy sends in the x-dixi-proxy-secret header. Once set, the
//                         user header is trusted ONLY when the string matches — other processes on the same machine / same
//                         Docker network calling the app port directly can no longer impersonate admin. Empty = rely on IP only, as before.
//
// Dixi's own sign-in page (signin.js, 16.12.2026): the proxy may add `x-dixi-signin: form | sso` (trusted only with the
// proxy secret). form = Caddy no longer asks for the password itself; this layer shows /_signin, keeps a signed session
// cookie and turns it into the user header. sso = only the /_signin page (a branded start for oauth2-proxy).
//
// Public pages (human.js, 20.12.2026): the proxy may add `x-dixi-guests: check` (trusted only with the proxy secret): visitors
// without an account then pass a short check first, so that scripts cannot copy the live demo wholesale.
'use strict';
const http = require('http');
const crypto = require('crypto');

const KEY = crypto.randomBytes(32).toString('base64url');   // regenerated on every start, never stored
process.env.DIXI_IDENTITY_KEY = KEY;
delete process.env.DIXI_DEV;

const HEADER = String(process.env.DIXI_USER_HEADER || 'x-remote-user').toLowerCase().trim();
const DUOI = String(process.env.DIXI_BASIC_DOMAIN || 'local').toLowerCase().replace(/^@/, '');
const HOST = process.env.DIXI_BIND || '127.0.0.1';
const TIN = String(process.env.DIXI_TRUSTED_PROXIES || 'private').trim().toLowerCase();
const TEN_HOP_LE = /^[A-Za-z0-9._%+@-]{1,128}$/;

function boV4(ip) { return String(ip || '').replace(/^::ffff:/, ''); }
function laLoopback(ip) { const v = boV4(ip); return v === '::1' || /^127\./.test(v); }
function laNoiBo(ip) {
  const v = boV4(ip);
  if (laLoopback(v)) return true;
  if (/^10\./.test(v) || /^192\.168\./.test(v)) return true;
  const m = /^172\.(\d+)\./.exec(v); if (m && +m[1] >= 16 && +m[1] <= 31) return true;
  return /^f[cd][0-9a-f]{2}:/i.test(v);                       // IPv6 ULA fc00::/7
}
const DS = TIN === 'private' || TIN === 'loopback' ? null : new Set(TIN.split(',').map((s) => s.trim()).filter(Boolean));
function tinDuoc(ip) {
  if (TIN === 'private') return laNoiBo(ip);
  if (TIN === 'loopback') return laLoopback(ip);
  return DS.has(boV4(ip)) || DS.has(String(ip));
}

const BI_MAT = Buffer.from(String(process.env.DIXI_PROXY_SECRET || '').trim());
delete process.env.DIXI_PROXY_SECRET;                         // child processes (report package code) must not see it
if (!BI_MAT.length) console.log('[dixi-auth] DIXI_PROXY_SECRET is empty: the user header is trusted by proxy IP only');
function biMatKhop(v) {
  if (!BI_MAT.length) return true;
  const b = Buffer.from(String(v || ''));
  return b.length === BI_MAT.length && crypto.timingSafeEqual(b, BI_MAT);
}

const ext = require('./extensions.js');
ext.load();                                                   // DIXI_EXTENSIONS: optional modules (docs/extensions.md); never fatal
const signin = require('./signin.js');
signin.init(BI_MAT);
const human = require('./human.js');
human.init(BI_MAT);
const KHACH = String(process.env.DIXI_GUEST_USER || '').trim().toLowerCase().split('@')[0];
/** The proxy wants this visitor checked: it says so, we trust it, and the visitor is the guest account. */
function canKiem(req) {
  const v = String(req.headers['x-dixi-guests'] || '').trim().toLowerCase();
  delete req.headers['x-dixi-guests'];
  return v === 'check' && !!KHACH && String(req.headers[HEADER] || '').trim().toLowerCase().split('@')[0] === KHACH
    && BI_MAT.length > 0 && biMatKhop(req.headers['x-dixi-proxy-secret']) && tinDuoc(req.socket && req.socket.remoteAddress);
}
/** The sign-in mode the proxy asked for, or ''. Never trusted without the proxy secret from a trusted address. */
function cheDo(req) {
  const v = String(req.headers['x-dixi-signin'] || '').trim().toLowerCase();
  delete req.headers['x-dixi-signin'];
  if (v !== 'form' && v !== 'sso') return '';
  if (!BI_MAT.length || !biMatKhop(req.headers['x-dixi-proxy-secret'])) return '';
  return tinDuoc(req.socket && req.socket.remoteAddress) ? v : '';
}

function kyDanhTinh(req, via) {
  delete req.headers['x-dixi-user'];
  delete req.headers['x-dixi-sig'];
  const bm = req.headers['x-dixi-proxy-secret'];
  delete req.headers['x-dixi-proxy-secret'];
  if (!biMatKhop(bm)) return;
  if (!tinDuoc(req.socket && req.socket.remoteAddress)) return;
  const ten = String(req.headers[HEADER] || '').trim();
  if (!ten || !TEN_HOP_LE.test(ten)) return;
  const email = ten.includes('@') ? ten.toLowerCase() : `${ten.toLowerCase()}@${DUOI}`;
  const payload = Buffer.from(JSON.stringify({ email, name: ten.split('@')[0], sub: email, ts: Date.now(), via: via || undefined })).toString('base64url');
  req.headers['x-dixi-user'] = payload;
  req.headers['x-dixi-sig'] = crypto.createHmac('sha256', KEY).update(payload).digest('base64url');
}

const goc = http.createServer;
http.createServer = function (...args) {
  const i = args.findIndex((a) => typeof a === 'function');
  if (i >= 0) {
    const xuLy = args[i];
    args[i] = function (req, res) {
      const che = cheDo(req);
      if (che === 'sso' && req.url !== '/healthz') {
        const no = ext.ssoRefusal(req);                      // an extension may withhold single sign-on; open default: allowed
        if (no) { res.writeHead(402, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' }); res.end(no); return undefined; }
      }
      if (che) {
        if (signin.handle(req, res, che)) return undefined;
        if (che === 'form') {
          delete req.headers[HEADER];                        // only the session cookie says who this is
          const ten = signin.user(req);
          if (ten) req.headers[HEADER] = ten;
          else if (!signin.MO(String(req.url || '').split('?')[0])) return signin.moiDangNhap(req, res);
        }
      }
      if (canKiem(req) && human.handle(req, res)) return undefined;
      kyDanhTinh(req, che);
      return xuLy.call(this, req, res);
    };
  }
  const srv = goc.apply(this, args);
  const nghe = srv.listen;
  srv.listen = function (port, ...rest) {
    if (typeof port === 'number' || /^\d+$/.test(String(port))) {
      const cb = rest.find((a) => typeof a === 'function');
      return nghe.call(this, Number(port), HOST, cb);
    }
    return nghe.call(this, port, ...rest);
  };
  return srv;
};
