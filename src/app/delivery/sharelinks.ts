// sharelinks.ts — report share links for people WITHOUT an account: /s/<token>.
//
// Why: Dixi's view permission is tied to accounts (people, groups, Everyone). Sending a report to a partner,
// an outside boss… used to mean downloading the .html and sending the file — losing all control: no
// expiry, no revocation, no idea who opened it. Share links keep those three.
//
// Rules (changing any rule means rethinking the whole set):
//   • ONLY the report owner (canOwn) or an admin creates / revokes links — sharing outside is a permission decision,
//     on par with granting Everyone.
//   • Every link has a mandatory EXPIRY: 1–DIXI_SHARE_MAX_DAYS days (default cap 90). No permanent links.
//   • Revocation takes effect IMMEDIATELY on the next open (the book is read straight from RAM, written to disk synchronously).
//   • If the creator loses view access to the report → every link they created for that report dies with it.
//   • Opening a link checks the SHA-256 HASH of the token. Since 16.12.2026 the token itself is ALSO kept, encrypted with
//     DIXI_SECRET_KEY (AES-256-GCM, like connection passwords), so the report owner or an admin can copy an active link
//     again from the list — the way Metabase, Power BI «Publish to web» and Grafana treat public links (links are made to
//     be handed out; sign-in tokens such as MCP tokens stay shown-once). Every copy is logged (who, when). Revoking
//     erases the stored token. No DIXI_SECRET_KEY, or a link made before 16.12.2026 → shown once, as before.
//   • A link points to «the latest period» (default) or is pinned to exactly one period.
//   • /s/ pages send `Referrer-Policy: no-referrer` (links inside the report do not leak the token to other
//     sites) and `X-Robots-Tag: noindex`.
//   • DIXI_SHARE=0 turns it off entirely: every /s/ returns 404 and the create-link button disappears.
//
// UI text is English (canonical); other languages come from the i18n layer. (Until 12.12.2026: English labels/buttons, Vietnamese help text, per the cockpit UI rule.)

import type { Dict, Req, Res, User } from '../types/core.js';
import fs = require('node:fs');
import brandmark = require('../system/brandmark.js');   // «Powered by Dixi» after the report's bytes
import path = require('node:path');
import ledger = require('../lib/ledger.js');
import P = require('../reports/period.js');
import TZ = require('../lib/tz.js');
import closedframe = require('../lib/closedframe.js');
import crypto = require('node:crypto');
import { CSS as FRAME_CSS, TIP_JS } from '../system/dixi-ui.js';
import { readBody, jsonTo } from '../lib/http-util.js';
import { sameAll } from '../lib/samevalue.js';

const ENABLED = () => process.env.DIXI_SHARE !== '0';
const MAX_DAYS = () => Math.max(1, Math.min(3650, Number(process.env.DIXI_SHARE_MAX_DAYS) || 90));
const MAX_ACTIVE_PER_REPORT = 50;
const TOKEN_RE = /^[A-Za-z0-9_-]{24,64}$/;
const DAY_MS = 86400000;
const esc = (v: string | null) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' } as Dict<string>)[c]);
// Trusted reports (DIXI_REPORT_TRUSTED) run WITHOUT the sandbox, same rule as the /r/ route in server.js.
const isTrusted = (id: string) => { const ds = String(process.env.DIXI_REPORT_TRUSTED || '').toLowerCase().split(',').map((s) => s.trim()); return ds.includes('*') || ds.includes(String(id).toLowerCase()); };
const hash = (t: string) => crypto.createHash('sha256').update(String(t)).digest('hex');
// The token, encrypted for «Copy link» later (see the rules above). null = no key, the link is shown once.
const secretKey = () => (process.env.DIXI_SECRET_KEY ? crypto.createHash('sha256').update(process.env.DIXI_SECRET_KEY).digest() : null);
function encrypt(t: string) {
  const k = secretKey(); if (!k) return null;
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', k, iv);
  const ct = Buffer.concat([c.update(String(t), 'utf8'), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), ct]).toString('base64');
}
function decrypt(s: any) {
  const k = secretKey(); if (!k || !s) return '';
  try {
    const b = Buffer.from(s, 'base64');
    const d = crypto.createDecipheriv('aes-256-gcm', k, b.subarray(0, 12), { authTagLength: 16 });
    d.setAuthTag(b.subarray(12, 28));
    return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8');
  } catch (e) { return ''; }   // the key changed: the link still opens, it just cannot be copied again
}

let ctx: any = null;
let book = { items: [] as any[] };

// ── book ──────────────────────────────────────────────────────────────────────
const bookFile = () => path.join(ctx.DATA, 'sharelinks.json');
function loadBook() {
  book = ledger.load(bookFile()); if (!book || !Array.isArray(book.items)) book = { items: [] as any[] };
}
function saveBook() { ledger.save(bookFile(), JSON.stringify(book, null, 1), { mode: 0o600, undo: loadBook }); }
// Opens are just a counter — writes are batched, not written to disk on every open.
let saveTimer: any = null;
function saveLater() { if (!saveTimer) saveTimer = setTimeout(() => { saveTimer = null; try { saveBook(); } catch (e) { /* next time */ } }, 5000); }

function init(c: any) { ctx = c; loadBook(); }

const titleOf = (id: string) => { const r = ctx.reports().find((x: Dict) => x.id === id); return (r && r.title) || id; };
const reportExists = (id: string) => ctx.reports().some((x: Dict) => x.id === id && !x.preview);
function statusOf(it: any, now: number) {
  if (it.revokedAt) return 'revoked';
  if (now > it.exp) return 'expired';
  if (!reportExists(it.report)) return 'gone';
  if (!ctx.cockpit.canView({ email: it.by }, it.report)) return 'orphaned';
  return 'active';
}
function origin() {
  const g = String(process.env.DIXI_SHARE_URL || process.env.DIXI_PUBLIC_URL
    || (process.env.DIXI_DOMAIN ? `https://${process.env.DIXI_DOMAIN}/` : '')).trim();
  return g ? g.replace(/\/?$/, '/') : '';
}
function isPublic(it: any, now: number) {
  return { lid: it.lid, report: it.report, title: titleOf(it.report), period: it.period || '', by: it.by, at: it.at,
    exp: it.exp, replaced: !!alreadySeen(it), note: it.note || '', scope: !it.scope ? null : Array.isArray(it.scope) ? it.scope : Object.keys(it.scope).map((k) => `${k}: ${it.scope[k].join(', ')}`), opens: it.opens || 0, lastAt: it.lastAt || 0, status: statusOf(it, now),
    revokedAt: it.revokedAt || 0, revokedBy: it.revokedBy || '',
    copyable: !!it.tok && statusOf(it, now) === 'active', copies: it.copyN || 0, lastCopy: (it.copies || []).slice(-1)[0] || null };
}

// ── /s/<token>: no sign-in needed ─────────────────────────────────────────────
function errorPage(res: Res, code: number, title: string, sentence: string) {
  res.writeHead(code, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store',
    'referrer-policy': 'no-referrer', 'x-robots-tag': 'noindex, nofollow' });
  res.end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title>${(require('../system/branding.js') as typeof import('../system/branding.js')).faviconTag()}<script src="_i18n.js"></script><style>html{-webkit-text-size-adjust:100%;text-size-adjust:100%}body{font:15px/1.5 system-ui,sans-serif;max-width:520px;margin:14vh auto;padding:0 20px;color:#1f2937}
h1{font-size:21px}p{color:#4b5563}@media (prefers-color-scheme:dark){body{background:#111018;color:#efefef}p{color:#9c9c9c}}</style></head>
<body><h1>${esc(title)}</h1><p>${sentence}</p></body></html>`);
}

function serve(req: Req, res: Res, url: URL) {
  if (!ENABLED()) return errorPage(res, 404, 'Not found', 'This page does not exist.');
  if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); return res.end(); }
  const token = url.pathname.slice(3);
  const notFound = () => errorPage(res, 404, 'Link not found', 'This link does not exist. Check that the full address was copied.');
  if (!TOKEN_RE.test(token)) return notFound();
  const h = hash(token);
  const it = book.items.find((x) => x.hash.length === h.length && crypto.timingSafeEqual(Buffer.from(x.hash), Buffer.from(h)));
  if (!it) return notFound();
  const now = Date.now();
  const st = statusOf(it, now);
  if (st === 'revoked') return errorPage(res, 410, 'Link revoked', 'This link was revoked. Ask the report owner for a new one.');
  if (st === 'expired') return errorPage(res, 410, 'Link expired', `This link expired on ${esc(new Date(it.exp).toISOString().slice(0, 10))}. Ask the report owner for a new one.`);
  if (st !== 'active') return errorPage(res, 410, 'Link no longer valid', 'This link is no longer active. Ask the report owner for a new one.');
  // Direct queries (live.js): a link without a fixed period shows today's numbers, refreshed like /r/<id>.
  const proceed = () => {
    const f = ctx.cockpit.resolvePath(it.report, it.period || '');
    if (!f || !fs.existsSync(f)) {
      return errorPage(res, 404, 'Report not available', it.period
        ? `Period ${esc(it.period)} is no longer available. Ask the report owner for a new link.`
        : 'The report is temporarily unavailable. Try again in a few minutes.');
    }
    // Row-level security (rls.js): a link carries a FIXED data scope chosen at creation. A link with no scope on a
    // report that now uses RLS was made before RLS was on — refuse it rather than hand out every row.
    let scope = null;
    if (ctx.rls && ctx.rls.isOn(it.report)) {
      const ds = ctx.rls.dimsOf(it.report).map((d: string) => d.toLowerCase()), o = it.scope;
      if (ds.length > 1) {
        // Several dimensions: the link was made for exactly these, or it is closed. Never guess what a missing one would allow.
        if (!o || Array.isArray(o) || Object.keys(o).length !== ds.length || ds.some((d: string | number) => !Array.isArray(o[d]) || !o[d].length)) {
          return errorPage(res, 403, 'Link no longer valid', 'The data limits of the report changed after this link was created. Ask the report owner for a new link.');
        }
        if (ds.some((d: string | number) => !o[d].includes('*'))) scope = Object.fromEntries(ds.map((d: string | number) => [d, o[d].includes('*') ? null : o[d].slice().sort()]));
      } else if (!Array.isArray(it.scope)) {
        return errorPage(res, 403, 'Link no longer valid', 'This link was created before row-level security was enabled for the report. Ask the report owner for a new link.');
      }
      else if (!it.scope.includes('*')) scope = it.scope.slice().sort();
    } else if (it.scope && (Array.isArray(it.scope) ? [it.scope] : Object.values<any>(it.scope)).some((v) => !v.includes('*'))) {
      // Made to show some rows only. Row-level security was switched off since: never widen a link already sent to somebody.
      return errorPage(res, 403, 'Link no longer valid', 'This link was limited to part of the data, and row-level security is now off for the report. Ask the report owner for a new link.');
    }
    // A closed page stands in a frame of Dixi: the browser asks for the page itself with the next request, and that one counts.
    if (!isTrusted(it.report) && ctx.cockpit.netPolicy(it.report, it.period || '') && closedframe.alone(req, url)) {
      const around = closedframe.page(token, url, titleOf(it.report), (require('../system/branding.js') as typeof import('../system/branding.js')).faviconTag());
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'private, no-store', 'referrer-policy': 'no-referrer', 'x-robots-tag': 'noindex, nofollow', vary: 'accept-encoding, sec-fetch-dest',
        'content-security-policy': `${res.getHeader('content-security-policy') || "frame-ancestors 'self'"}; ${closedframe.policy(ctx.cockpit.hostsOf(it.report))}` });
      return res.end(req.method === 'HEAD' ? undefined : around);
    }
    it.opens = (it.opens || 0) + 1;
    it.lastAt = now;
    saveLater();
    // Count the open in Usage too, as «Share link · <note>» — before 14.12.2026 share-link opens did not reach
    // usage.json at all, and anonymous /app/ guests were the only «guest» readers.
    try {
      ctx.cockpit.logOpen({ luc: new Date(now).toISOString(), lucVN: TZ.text(now).slice(0, 16).replace('T', ' '),
        id: it.report, ky: it.period || '', ai: 'link:' + it.lid, status: 200, encoding: '', bytes: 0, msHeader: 0, msXong: 0, kenh: 'share' });
    } catch (e) { /* usage is best effort */ }
    if (scope) {
      const period = ctx.cockpit.resolveKey(it.report, it.period || '') || '';
      return ctx.rls.view(it.report, period, scope).then((fv: any) => {
        if (!fv) return errorPage(res, 404, 'Report not available', 'This period is not available for this link. Ask the report owner to refresh the report.');
        return sendFile(req, res, it, fv);
      }).catch((e: Dict) => {
        console.log(`[share] ${it.lid}: could not build the filtered view: ${e.message}`);
        errorPage(res, 500, 'Report not available', 'The report could not be prepared. Try again in a few minutes.');
      });
    }
    return sendFile(req, res, it, f);
  };
  if (ctx.live && ctx.live.wants(it.report, it.period || '')) {
    return ctx.live.ensureFresh(it.report).then(proceed).catch((e: Dict) => {
      console.log(`[share] ${it.lid}: serving failed after refresh: ${e.message}`);
      if (!res.headersSent) errorPage(res, 500, 'Report not available', 'The report could not be prepared. Try again in a few minutes.');
    });
  }
  return proceed();
}
/** A pinned link promises «this version». When the owner refreshed it after the link was made, the reader is told — once, at the
 *  bottom of the page, in words — instead of finding different numbers than last time. */
function alreadySeen(it: Dict) {
  if (!it.period) return null;
  const k = ctx.cockpit.resolveKey(it.report, it.period), p = (ctx.cockpit.listPeriods(it.report) || []).find((x: Dict) => x.date === k);
  if (!p || !(p.at > it.at)) return null;
  const d = TZ.text(p.at), dataTime = `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)} ${d.slice(11, 16)}`;
  return Buffer.from(`\n<div id="__dixi_thay" role="status" style="position:fixed;left:10px;bottom:10px;z-index:2147483000;max-width:min(440px,70vw);font:500 12px/1.4 system-ui,'Segoe UI',sans-serif;color:#7a4b00;background:#fff7e6;border:1px solid #f3d19b;border-radius:8px;padding:8px 12px">`
    + `This data was refreshed on ${dataTime}, after this link was created.</div>\n`);
}
function sendFile(req: Req, res: Res, it: any, f: any) {
  const net = ctx.cockpit.netPolicy(it.report, it.period || '');         // a closed page may not talk to other addresses (lib/appnet.ts)
  const head = { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'private, no-store',
    'referrer-policy': 'no-referrer', 'x-robots-tag': 'noindex, nofollow', vary: net ? 'accept-encoding, sec-fetch-dest' : 'accept-encoding',
    // Reports run in a sandbox (opaque origin) like the /r/ route — see SANDBOX_CSP in server.js.
    'content-security-policy': `${res.getHeader('content-security-policy') || "frame-ancestors 'self'"}${isTrusted(it.report) ? '' : (net ? '; ' + net : '') + '; sandbox allow-scripts allow-popups allow-popups-to-escape-sandbox allow-downloads allow-forms allow-modals' + (net ? ' allow-top-navigation-by-user-activation' : '')}` };       // in the frame a link opens in the whole page
  const fst = fs.statSync(f), countView = alreadySeen(it);
  const gz = `${f}.gz`;
  if (!countView && /\bgzip\b/.test(String(req.headers['accept-encoding'] || '')) && brandmark.gzOk(gz, fst)) {
    res.writeHead(200, Object.assign(head, { 'content-encoding': 'gzip', 'content-length': fs.statSync(gz).size }));
    return req.method === 'HEAD' ? res.end() : fs.createReadStream(gz).pipe(res);
  }
  res.writeHead(200, Object.assign(head, { 'content-length': fst.size + brandmark.tail().length + (countView ? countView.length : 0) }));
  return req.method === 'HEAD' ? res.end() : brandmark.pipeTo(f, res, countView);
}

// ── API for signed-in users ───────────────────────────────────────────────────

/** Versions of a report that a working link points to: they are not pruned while the link lives. */
function pinned(id: string) {
  const now = Date.now();
  return (book.items || []).filter((it) => it.report === id && it.period && statusOf(it, now) === 'active').map((it) => it.period);
}
function myReports(user: User) {
  return ctx.reports()
    .filter((r: Dict) => !r.preview && ctx.cockpit.canOwn(user, r.id))
    .map((r: Dict) => ({ id: r.id, title: r.title || r.id,
      periods: (!ctx.cockpit.isSnap(r.id) ? [] : (ctx.cockpit.listPeriods && ctx.cockpit.listPeriods(r.id)) || []).map((p: Dict) => ({ id: p.date, ten: p.day + (p.ten ? ' · ' + p.ten : '') })).slice(0, 60),
      rls: ctx.rls && ctx.rls.isOn(r.id) ? ctx.rls.dimsOf(r.id) : [] }));
}

function api(req: Req, res: Res, url: URL, user: User) {
  const p = url.pathname;
  if (p !== '/shares' && !p.startsWith('/_shares')) return false;
  const json = jsonTo(res);
  if (!ENABLED()) { json(404, { error: 'Share links are turned off.' }); return true; }
  const admin = ctx.isAdmin(user);
  const mine = myReports(user);
  if (!admin && !mine.length) {
    if (p === '/shares') { res.writeHead(403, { 'content-type': 'text/plain; charset=utf-8' }); res.end('Only report owners can share reports.'); }
    else json(403, { error: 'Only report owners can share reports.' });
    return true;
  }
  if (req.method === 'GET' && p === '/shares') {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    res.end(page());
    return true;
  }
  if (req.method === 'GET' && p === '/_shares') {
    const now = Date.now();
    const canManage = (it: Dict) => admin || ctx.cockpit.canOwn(user, it.report);
    const items = book.items.filter(canManage).map((it) => isPublic(it, now)).sort((a, b) => b.at - a.at);
    json(200, { items, reports: mine, maxDays: MAX_DAYS(), base: origin() });
    return true;
  }
  if (req.method !== 'POST') { json(405, { error: 'Method not allowed.' }); return true; }
  // JSON only: an HTML form on a foreign site cannot send application/json without going through CORS.
  if (!/^application\/json/i.test(req.headers['content-type'] || '')) { json(415, { error: 'JSON only.' }); return true; }
  readBody(req, 20000).then((b) => {
    if (!b || typeof b !== 'object') return json(400, { error: 'Invalid JSON.' });
    const now = Date.now();
    if (p === '/_shares') {
      const report = String(b.report || '');
      if (!reportExists(report)) return json(404, { error: 'No such report.' });
      if (!ctx.cockpit.canOwn(user, report)) return json(403, { error: 'Only the report owner can share it.' });
      const period = String(b.period || '');
      if (period && !ctx.cockpit.isSnap(report)) return json(400, { error: 'This report keeps only its latest data. Leave the period empty, or turn on Snapshots first.' });
      if (period) {
        if (!P.VER_RE.test(period)) return json(400, { error: 'Period must be YYYY-MM-DD, a version of the report, or empty for the latest.' });
        const hasPeriod = ((ctx.cockpit.listPeriods && ctx.cockpit.listPeriods(report)) || []).some((x: Dict) => x.date === period);
        if (!hasPeriod) return json(400, { error: `This report has no period ${period}.` });
      }
      // Row-level security: the link gets a fixed scope, chosen now, inside the creator's own scope.
      let scope;
      if (ctx.rls && ctx.rls.isOn(report)) {
        const names = ctx.rls.dimsOf(report), many = names.length > 1, mine = ctx.rls.scopeFor(user, report), got: Dict = {};
        const raw = many && b.scope && typeof b.scope === 'object' && !Array.isArray(b.scope) ? b.scope : {};
        for (const name of many ? names : ['']) {
          const x = many ? raw[name] : b.scope, what = many ? ` (${name})` : '';
          const ds = sameAll((Array.isArray(x) ? x : String(x || '').split(',')).map((v) => String(v).trim()).filter(Boolean)).slice(0, 200);
          if (!ds.length) return json(400, { error: `This report uses row-level security. Enter the data scope of the link${what}: values, or * for all data.` });
          if (ds.includes('*') && ds.length > 1) return json(400, { error: '"*" (all data) cannot be combined with other values.' });
          if (ds.some((v) => v.length > 120)) return json(400, { error: 'A value is longer than 120 characters.' });
          const own = mine && (many ? mine[name.toLowerCase()] : mine);
          if (own && (ds.includes('*') || ds.some((v) => !own.includes(v)))) return json(403, { error: 'A link can only show data inside your own scope.' });
          got[name.toLowerCase()] = ds;
        }
        scope = many ? got : got[''];
      }
      const days = Math.floor(Number(b.days));
      if (!(days >= 1 && days <= MAX_DAYS())) return json(400, { error: `Expiry must be 1–${MAX_DAYS()} days.` });
      const activeLinks = book.items.filter((x) => x.report === report && statusOf(x, now) === 'active').length;
      if (activeLinks >= MAX_ACTIVE_PER_REPORT) return json(409, { error: `This report already has ${activeLinks} active links. Revoke a link to create a new one.` });
      const token = crypto.randomBytes(24).toString('base64url');
      const it: Dict = { lid: 'l' + crypto.randomBytes(6).toString('hex'), hash: hash(token), report, period,
        by: String(user.email || '').toLowerCase(), at: now, exp: now + days * DAY_MS,
        note: String(b.note || '').slice(0, 120), opens: 0, lastAt: 0 };
      const tok = encrypt(token); if (tok) it.tok = tok;
      if (scope) it.scope = scope;
      book.items.push(it);
      saveBook();
      console.log(`[share] ${it.by} created link ${it.lid} for ${report}${period ? ' period ' + period : ''}, expires in ${days} days`);
      // The token goes out here, and later only through /_shares/copy (owner or admin, logged).
      return json(200, { ok: true, url: origin() ? origin() + 's/' + token : '', path: 's/' + token, item: isPublic(it, now) });
    }
    if (p === '/_shares/revoke') {
      const it = book.items.find((x) => x.lid === String(b.lid || ''));
      if (!it) return json(404, { error: 'No such link.' });
      if (!admin && !ctx.cockpit.canOwn(user, it.report)) return json(403, { error: 'Only the report owner or an admin can revoke this link.' });
      if (!it.revokedAt) {
        it.revokedAt = now; it.revokedBy = String(user.email || '').toLowerCase();
        delete it.tok;   // a revoked link is never handed out again
        saveBook();
        console.log(`[share] ${it.revokedBy} revoked link ${it.lid} of ${it.report}`);
      }
      return json(200, { ok: true, item: isPublic(it, now) });
    }
    if (p === '/_shares/copy') {
      const it = book.items.find((x) => x.lid === String(b.lid || ''));
      if (!it) return json(404, { error: 'No such link.' });
      if (!admin && !ctx.cockpit.canOwn(user, it.report)) return json(403, { error: 'Only the report owner or an admin can copy this link.' });
      if (statusOf(it, now) !== 'active') return json(409, { error: 'This link is no longer active and cannot be copied.' });
      const token = decrypt(it.tok);
      if (!token || hash(token) !== it.hash) return json(409, { error: 'This link was displayed only once, at creation. Revoke it and create a new one.' });
      const ai = String(user.email || '').toLowerCase();
      it.copyN = (it.copyN || 0) + 1;
      it.copies = (it.copies || []).concat({ by: ai, at: now }).slice(-20);
      saveBook();
      console.log(`[share] ${ai} copied link ${it.lid} of ${it.report}`);
      return json(200, { ok: true, url: origin() ? origin() + 's/' + token : '', path: 's/' + token, item: isPublic(it, now) });
    }
    json(404, { error: 'not found' });
  }).catch((e) => json(400, { error: String((e && e.message) || e) }));
  return true;
}

// ── page (runs INSIDE the cockpit frame, view «shares») ──────────────────────
function page() {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Share links</title>
<script src="_i18n.js"></script>
<script>if (window.top === window) location.replace('./#shares');</script>
<style>${FRAME_CSS()}
.st{display:inline-flex;align-items:center;gap:6px;font-size:12.5px;font-weight:600}.st i{width:8px;height:8px;border-radius:50%;display:inline-block}
.st.active i{background:var(--ok)}.st.expired i,.st.revoked i,.st.gone i,.st.orphaned i{background:var(--muted)}.st.active{color:var(--ok)}
.st.expired,.st.revoked,.st.gone,.st.orphaned{color:var(--muted)}
tr.dim td{opacity:.6}
.form{display:grid;grid-template-columns:150px 1fr;gap:10px 14px;align-items:center;max-width:620px;background:var(--surface);border:1px solid var(--line);border-radius:10px;padding:16px}
.form select,.form input{font:inherit;height:32px;padding:0 10px;border:1px solid var(--line);border-radius:8px;background:var(--surface);color:var(--text);width:100%}
.out{margin-top:12px;max-width:620px;background:var(--ok-soft);border:1px solid var(--ok);border-radius:10px;padding:12px 14px}
.out code{display:block;margin:8px 0;padding:8px;word-break:break-all;font-size:12.5px}
#flash{position:fixed;top:12px;right:16px;padding:8px 12px;border-radius:8px;display:none;z-index:9}#flash.on{display:block}
#flash.ok{background:var(--ok-soft);color:var(--ok)}#flash.bad{background:var(--err-soft);color:var(--err)}
</style></head><body>
<div id="flash" role="status" aria-live="polite"></div>
<div class="toolbar"><span class="sub">Anyone with the link can open the report without signing in until it expires or is revoked.</span><span class="spacer"></span><button class="pri" id="moi">+ New link</button></div>
<div id="warn"></div>

<div id="out"></div>
<!-- The create form stays folded behind «+ New link» so the list of links comes first (UX review 12.12.2026). -->
<section id="newSec" hidden><div class="sec-h"><h2>New link</h2></div>
<div class="form">
 <label for="fR">Report</label><select id="fR"></select>
 <label for="fP">Period</label><select id="fP"></select>
 <label for="fD">Expires after</label><select id="fD"></select>
 <span id="fSx" hidden></span>
 <label for="fN">Note</label><input id="fN" maxlength="120" placeholder="e.g. Board pack, Acme Corp">
 <span></span><div><button class="pri" id="tao">Create link</button> <button id="huy">Cancel</button></div>
</div></section>

<section><div class="sec-h"><h2>Links</h2><span class="spacer"></span><label class="note"><input type="checkbox" id="hienHet"> Show expired and revoked</label></div>
<table class="fit"><thead><tr><th>Report</th><th style="width:18%">Note</th><th class="c3" style="width:150px">Created</th><th style="width:150px">Expires</th><th class="c2 c3" style="width:70px">Views</th><th class="c2" style="width:105px">Status</th><th style="width:180px"></th></tr></thead>
<tbody id="ds"><tr><td colspan="7" class="note">Loading…</td></tr></tbody></table></section>

<script>
var $ = function (s) { return document.querySelector(s); };
var S = {};
var STATUS_NAMES = { active: 'Active', expired: 'Expired', revoked: 'Revoked', gone: 'Report deleted', orphaned: 'Owner lost access' };
function esc(v){ return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return { '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c]; }); }
function dayText(ms){ if (!ms) return '—'; var d = new Date(ms); return d.toLocaleDateString('en-GB', { day:'2-digit', month:'short', year:'numeric' }) + ' ' + d.toLocaleTimeString('en-GB', { hour:'2-digit', minute:'2-digit' }); }
var flashT; function flash(msg, bad){ var f = $('#flash'); f.className = 'on ' + (bad ? 'bad' : 'ok'); f.textContent = msg; clearTimeout(flashT); flashT = setTimeout(function(){ f.className = ''; }, bad ? 7000 : 3500); }
function post(p, b){ return fetch(p, { method:'POST', headers:{ 'content-type':'application/json' }, body: JSON.stringify(b) })
  .then(function (r) { return r.json().then(function (j) { if (!r.ok) throw new Error(j.error || ('HTTP ' + r.status)); return j; }); }); }
function load(){ return fetch('_shares').then(function (r) { return r.json(); }).then(function (d) { S = d; render(); }); }
function drawPeriods(){ var r = (S.reports || []).filter(function (x) { return x.id === $('#fR').value; })[0];
  // One field per dimension that limits the rows of this report.
  Array.prototype.forEach.call(document.querySelectorAll('.fscope'), function (x) { x.remove(); });
  ((r && r.rls) || []).forEach(function (d, i) { $('#fSx').insertAdjacentHTML('beforebegin', '<label class="fscope" for="fS' + i + '"><span>Data scope</span> (<span translate="no">' + esc(d) + '</span>)</label><input class="fscope" id="fS' + i + '" data-d="' + esc(d) + '" maxlength="2000" placeholder="e.g. North, Central, or * for all data">'); });
  $('#fP').innerHTML = '<option value="">Latest (follows new periods)</option>' + ((r && r.periods) || []).map(function (p) { return '<option value="' + esc(p.id) + '">Pinned: ' + esc(p.ten) + '</option>'; }).join(''); }
function render(){
  if (!$('#fR').options.length) {
    $('#fR').innerHTML = S.reports.map(function (r) { return '<option value="' + esc(r.id) + '">' + esc(r.title) + '</option>'; }).join('');
    $('#fD').innerHTML = [1, 7, 30, 90, 365].filter(function (n) { return n <= S.maxDays; }).concat(S.maxDays).filter(function (n, i, a) { return a.indexOf(n) === i; })
      .map(function (n) { return '<option value="' + n + '"' + (n === 7 ? ' selected' : '') + '>' + n + (n === 1 ? ' day' : ' days') + '</option>'; }).join('');
    drawPeriods();
    if (!S.reports.length) { $('#tao').disabled = true; $('#fR').innerHTML = '<option>No reports to share</option>'; }
  }
  $('#warn').innerHTML = S.base ? '' : '<div class="warn amber">DIXI_PUBLIC_URL is not set. Links are relative paths until it is set.</div>';
  var showExpired = $('#hienHet').checked;
  var list = (S.items || []).filter(function (it) { return showExpired || it.status === 'active'; });
  $('#ds').innerHTML = list.length ? list.map(function (it) {
    var live = it.status === 'active';
    return '<tr' + (live ? '' : ' class="dim"') + '><td class="nm"><b>' + esc(it.title) + '</b><div class="hint"><span>' + (it.period ? esc(it.period.replace(/T(..)(..)$/, ' $1:$2')) : 'Latest') + '</span>' + (it.replaced ? ' · <span>Refreshed after the link was created</span>' : '') + '</div></td><td>' + esc(it.note || '—') + (it.scope ? '<br><small><span>Data scope:</span> <span translate="no">' + esc(it.scope.join(', ')) + '</span></small>' : '') + '</td>'
      + '<td class="c3">' + dayText(it.at) + '<div class="hint">' + esc(it.by) + '</div></td>'
      + '<td><span class="ph"><span>Expires</span> </span>' + dayText(it.exp) + '</td><td class="c2 c3">' + it.opens + (it.lastAt ? '<div class="hint">last ' + dayText(it.lastAt) + '</div>' : '') + '</td>'
      + '<td class="' + (live ? 'c2' : '') + '"><span class="st ' + it.status + '"><i></i>' + STATUS_NAMES[it.status] + '</span>' + (it.revokedBy ? '<div class="hint">by ' + esc(it.revokedBy) + '</div>' : '')
      + (it.copies ? '<div class="hint" title="Every copy is logged">Copied ' + it.copies + '× · last ' + esc(it.lastCopy ? it.lastCopy.by : '') + '</div>' : '') + '</td>'
      + '<td class="act">' + (live ? (it.copyable ? '<button data-chep="' + esc(it.lid) + '">Copy link</button> '
        : '<span class="hint" title="Links created before 16 Dec 2026 cannot be copied again. Revoke the link and create a new one.">Shown once</span> ')
        + '<button class="del" data-thu="' + esc(it.lid) + '">Revoke</button>' : '') + '</td></tr>';
  }).join('') : '<tr><td colspan="7" class="note">' + (showExpired ? 'No links.' : 'No active links.') + '</td></tr>';
}
${TIP_JS}
$('#fR').addEventListener('change', drawPeriods);
$('#moi').addEventListener('click', function () { $('#newSec').hidden = false; $('#out').innerHTML = ''; $('#fR').focus(); });
$('#huy').addEventListener('click', function () { $('#newSec').hidden = true; });
$('#hienHet').addEventListener('change', render);
$('#tao').addEventListener('click', function () {
  var b = { report: $('#fR').value, period: $('#fP').value, days: Number($('#fD').value), note: $('#fN').value.trim() };
  var fs = document.querySelectorAll('input.fscope');
  if (fs.length === 1) b.scope = fs[0].value; else if (fs.length) { b.scope = {}; Array.prototype.forEach.call(fs, function (x) { b.scope[x.getAttribute('data-d')] = x.value; }); }
  $('#tao').disabled = true;
  post('_shares', b).then(function (j) {
    var link = j.url || new URL(j.path, location.href).href;
    $('#out').innerHTML = '<div class="out"><b>' + (j.item.copyable ? 'Link created. It can also be copied from the list below.' : 'Link created. Copy it now. It is displayed only once.') + '</b><code id="lk">' + esc(link) + '</code>'
      + '<button class="pri" id="chep">Copy link</button> <span class="note">Expires ' + dayText(j.item.exp) + '</span></div>';
    $('#chep').addEventListener('click', function () {
      (navigator.clipboard ? navigator.clipboard.writeText(link) : Promise.reject()).then(function () { flash('Copied.'); },
        function () { var r = document.createRange(); r.selectNodeContents($('#lk')); getSelection().removeAllRanges(); getSelection().addRange(r); flash('Press Ctrl+C to copy.'); });
    });
    $('#fN').value = ''; $('#newSec').hidden = true;
    return load();
  }).catch(function (e) { flash(e.message, true); }).then(function () { $('#tao').disabled = false; });
});
$('#ds').addEventListener('click', function (e) {
  var cl = e.target && e.target.getAttribute('data-chep');
  if (cl) {
    var button = e.target; button.disabled = true;
    var getUrl = post('_shares/copy', { lid: cl }).then(function (j) { return j.url || new URL(j.path, location.href).href; });
    // Safari only lets a page write the clipboard inside the click itself: hand it a ClipboardItem whose text is still
    // on its way. Elsewhere (or if that is refused) write the text once it is here; last resort, show it to copy by hand.
    var copied = (window.ClipboardItem && navigator.clipboard && navigator.clipboard.write)
      ? navigator.clipboard.write([new ClipboardItem({ 'text/plain': getUrl.then(function (l) { return new Blob([l], { type: 'text/plain' }); }) })])
      : Promise.reject();
    return copied.catch(function () { return getUrl.then(function (l) { return navigator.clipboard ? navigator.clipboard.writeText(l) : Promise.reject(); }); })
      .then(function () { flash('Link copied.'); },
        function () { return getUrl.then(function (l) { window.prompt('Copy the link:', l); }); })
      .catch(function (x) { flash(x.message, true); }).then(function () { button.disabled = false; return load(); });
  }
  var revokeId = e.target && e.target.getAttribute('data-thu'); if (!revokeId) return;
  if (!confirm('Revoke this link? It stops working immediately. This action cannot be undone.')) return;
  post('_shares/revoke', { lid: revokeId }).then(function () { flash('Link revoked.'); return load(); }).catch(function (e) { flash(e.message, true); });
});
load().catch(function (e) { flash('Could not load: ' + e.message, true); });
</script></body></html>`;
}

/** lid → the owner's note for that link (Usage shows «Share link · <note>»). */
const names = () => Object.fromEntries(book.items.map((it) => [it.lid, it.note || ctx.cockpit.codeOf(it.report)]));
export { init, serve, api, names, pinned };
