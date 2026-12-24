// livedemo.ts — the public live demo: a visitor without an account sees Dixi as an ADMIN sees it, and can change nothing.
//
// Two Dixi processes take part. Both load this file, each uses one half of it:
//
//   the real one     DIXI_LIVE_DEMO_URL=http://show:8090. It never shows a guest its own admin pages: forward() hands the guest's
//                    request to the copy. The copy knows no more than a guest could already open: it asks for the public reports
//                    with DIXI_LIVE_DEMO_SECRET, and feeder() answers it as the guest account, nothing higher.
//   the copy         DIXI_LIVE_DEMO=1, started by livedemo-host.ts with made-up people, connections and groups plus the public
//                    reports. Every visitor is its admin; refuse() stops everything that writes, before any route sees it.
//
// So a lock that was forgotten somewhere costs a copy that is thrown away on the next reset, never the real data.

import type { Fn, Req, Res, User } from '../types/core.js';
import http = require('node:http');
import crypto = require('node:crypto');

const ON = process.env.DIXI_LIVE_DEMO === '1';
const UPSTREAM = String(process.env.DIXI_LIVE_DEMO_URL || '').trim().replace(/\/+$/, '');
const SECRET = Buffer.from(String(process.env.DIXI_LIVE_DEMO_SECRET || '').trim());
delete process.env.DIXI_LIVE_DEMO_SECRET;                        // the code of a report package must not see it
// A copy lives as long as the process that made it (livedemo-host.js talks to it over this channel).
if (process.send && process.env.DIXI_LIVE_DEMO !== undefined) process.on('disconnect', () => process.exit(0));
const MSG = 'Live demo: changes are locked. Start your own admin copy to try this.';

// ── the copy: what a visitor may do ───────────────────────────────────────────
// Questions that are sent as POST because they are long. Everything that is not in this list is refused, so a route added later is
// locked until somebody decides that it only reads.
const READS = new Set(['/_models/query', '/_models/values', '/_models/rows', '/_models/explain', '/_models/spots', '/_models/discover',
  '/_explore/schemas', '/_explore/tables', '/_explore/columns', '/_explore/query', '/_metrics/query', '/_dash/render', '/_rls/try', '/_alerts/try']);
// GET addresses that do something, cost a lot, or tell about the server itself.
const CLOSED = new Set(['/_backup/download', '/_reqlog', '/_manifest', '/_fs', '/_dbx_probe', '/_connections/oauth/callback', '/api/pptx/selftest', '/oauth/authorize']);
function allowed(method: string, p: string) {
  if (method === 'GET' || method === 'HEAD') return !CLOSED.has(p);
  return method === 'POST' && READS.has(p);
}
/** True = answered here with «locked». */
function refuse(req: Req, res: Res, url: URL) {
  if (!ON || allowed(String(req.method), url.pathname)) return false;
  req.resume();
  res.writeHead(403, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify({ error: MSG, demo: true }));
  return true;
}

// ── the real one: guests go to the copy ───────────────────────────────────────
function same(v: any) { const b = Buffer.from(String(v || '')); return SECRET.length > 0 && b.length === SECRET.length && crypto.timingSafeEqual(b, SECRET); }
/** The copy asking for what a guest may see: the list of reports and their pages. It is the guest account, never more. */
function feeder(req: Req, url: URL, guest: string): User | null {
  if (!guest || !same(req.headers['x-dixi-live-demo'])) return null;
  return req.method === 'GET' && (url.pathname === '/_cockpit' || /^\/r\/[a-z0-9-]+$/.test(url.pathname)) ? { email: guest, name: 'guest' } as User : null;
}

const PASS = ['accept', 'accept-encoding', 'accept-language', 'content-type', 'content-length', 'if-none-match', 'range', 'user-agent', 'host', 'origin',
  'sec-fetch-site', 'sec-fetch-mode', 'sec-fetch-dest', 'x-forwarded-proto'];
/** Hands a guest's request to the copy. `own` = answer it here after all: the copy is not there, or it does not know this report
 *  (published a minute ago). `opened(status, bytes, ms)` = a report was shown, for the real Usage page. */
function forward(req: Req, res: Res, url: URL, own: Fn, opened: Fn) {
  if (!UPSTREAM) return false;
  const read = req.method === 'GET' || req.method === 'HEAD', page = /^\/(r|a)\//.test(url.pathname), t0 = Date.now();
  if (!read && !allowed(String(req.method), url.pathname)) {       // refused here already: nothing of it needs to travel
    req.resume();
    res.writeHead(403, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
    res.end(JSON.stringify({ error: MSG, demo: true }));
    return true;
  }
  const headers: Record<string, any> = {};
  for (const k of PASS) if (req.headers[k] !== undefined) headers[k] = req.headers[k];
  const failed = () => {
    if (res.headersSent) return res.destroy();
    if (read) return own();
    res.writeHead(503, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'retry-after': '5' });
    res.end('{"error":"The live demo is starting. Try again in a few seconds."}');
  };
  const up = http.request(UPSTREAM + String(req.url || '/'), { method: req.method, headers, timeout: 130000 }, (r) => {
    const code = Number(r.statusCode);
    if (read && page && (code === 404 || code === 410)) { r.resume(); return own(); }
    const h = Object.assign({}, r.headers);
    delete h['set-cookie'];
    res.writeHead(code, h);
    let bytes = 0;
    r.on('data', (c) => { bytes += c.length; });
    r.on('end', () => { if (read && url.pathname.startsWith('/r/') && (code === 200 || code === 304)) opened(code, bytes, Date.now() - t0); });
    r.on('error', () => res.destroy());
    r.pipe(res);
  });
  up.on('timeout', () => up.destroy(new Error('timeout')));
  up.on('error', failed);
  res.on('close', () => { if (!res.writableEnded) up.destroy(); });
  req.pipe(up);
  return true;
}

export = { ON, MSG, READS, CLOSED, allowed, refuse, feeder, forward };
