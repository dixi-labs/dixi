// «Powered by Dixi» (decided 15.12.2026, widened 16.12.2026): a small badge on EVERY report page Dixi serves —
// /r/<id> inside the app and opened directly, share links /s/…, the report file attached to an e-mail — plus a line in
// report e-mails. Turn it off with DIXI_POWERED_BY=off (an installed extension may veto that: extensions.js, allowHidePoweredBy).
//
// The badge is appended AFTER the report file's bytes (the browser puts it into <body>), so the 17–42 MB file is never
// rewritten. A precompressed .gz must hold file + badge in one gzip member: browsers stop after the first member, so
// a second member appended at serve time would be silently dropped. The gzip trailer's ISIZE (uncompressed size
// mod 2^32) says which variant a .gz holds, so a .gz made before the switch changed is never served.

import type { Res } from '../types/core.js';
import fs = require('node:fs');
import zlib = require('node:zlib');
import ext = require('../extensions.js');

const SITE = 'https://usedixi.com';
const TAIL = Buffer.from('\n<style>#__dixi_pb{position:fixed;right:10px;bottom:10px;z-index:2147483000;display:inline-flex;align-items:center;gap:5px;'
  + 'font:500 11px/1.2 -apple-system,"Segoe UI",Roboto,sans-serif;color:#475467;background:rgba(255,255,255,.92);border:1px solid rgba(16,24,40,.10);'
  + 'border-radius:999px;padding:4px 10px 4px 7px;box-shadow:0 1px 3px rgba(16,24,40,.10);text-decoration:none;opacity:.85;transition:opacity .15s}'
  + '#__dixi_pb:hover{opacity:1;color:#1d2939}#__dixi_pb b{font-weight:700;color:#344fa2}'
  + '#__dixi_pb i{display:inline-block;width:9px;height:9px;border-radius:3px;background:#344fa2}'
  + '@media print{#__dixi_pb{position:fixed;opacity:1;box-shadow:none}}</style>'
  + `<a id="__dixi_pb" href="${SITE}" target="_blank" rel="noopener" title="Made with Dixi — reports and dashboards">`
  + '<i aria-hidden="true"></i>Powered by <b>Dixi</b></a>\n');
// A report inside Dixi's own frame (live.js, assistant.js, closedframe.js) is sandboxed: the browser treats a link in it as coming from another site
// and leaves out the sign-in. So a link opens in the whole page, as it does when the report stands alone. Links with a target of
// their own, links within the page and pages outside a frame are left alone.
// In the frame of a closed page (lib/closedframe.ts) two things stay as in a page that stands alone: Ctrl+P prints the report and not the page around
// it, and a kept day of a live report shows its own header.
const LINKS = Buffer.from('\n<script>(function(){if(self===top||!/\\/[rs]\\/[^\\/]+$/.test(location.pathname))return;'
  + 'if(self.name==="dixi_page"){document.documentElement.classList.remove("dixi-framed");document.addEventListener("keydown",function(e){'
  + 'if((e.ctrlKey||e.metaKey)&&!e.shiftKey&&!e.altKey&&String(e.key).toLowerCase()==="p"){e.preventDefault();window.print()}})}document.addEventListener("click",function(e){'
  + 'var a=e.target&&e.target.closest?e.target.closest("a[href]"):null,u;if(!a||a.target||a.hasAttribute("download"))return;try{u=new URL(a.href)}catch(x){return}'
  + 'if(!/^https?:$/.test(u.protocol)||(u.hash&&u.host===location.host&&u.pathname===location.pathname&&u.search===location.search))return;'
  + 'if(u.host===location.host){u.searchParams.delete("ask");u.searchParams.delete("frame");a.href=u.href}a.target="_top"},true)})()</script>\n');
const TAILS = { on: Buffer.concat([LINKS, TAIL]), off: LINKS };

// On unless DIXI_POWERED_BY is off / 0 / false / no. With no extension loaded nothing can veto the switch.
let warned = false;
function on() {
  if (!/^(off|0|false|no)$/i.test(String(process.env.DIXI_POWERED_BY || '').trim())) return true;
  if (ext.hidePoweredByAllowed()) return false;
  if (!warned) { warned = true; console.log('[dixi] DIXI_POWERED_BY=off is not allowed by an installed extension — «Powered by Dixi» stays on'); }
  return true;
}
const tail = () => (on() ? TAILS.on : TAILS.off);

// Does this .gz hold exactly <file> + the current tail, and is it newer than the file?
function gzOk(gz: any, st: any) {
  let fd = null;
  try {
    const g = fs.statSync(gz);
    if (g.mtimeMs < st.mtimeMs || g.size < 18) return false;
    fd = fs.openSync(gz, 'r');
    const b = Buffer.alloc(4);
    fs.readSync(fd, b, 0, 4, g.size - 4);
    return b.readUInt32LE(0) === ((st.size + tail().length) % 0x100000000);
  } catch (e) { return false; }
  finally { if (fd !== null) try { fs.closeSync(fd); } catch (e) { /* ignore */ } }
}
// Compress <src> + tail into <out> (a write stream). Returns the gzip stream (for 'error').
function gzipTo(src: any, out: any) {
  const z = zlib.createGzip({ level: 6 });
  const t = tail();
  const r = fs.createReadStream(src);
  r.on('error', (e) => z.destroy(e));
  r.on('end', () => z.end(t));
  r.pipe(z, { end: false });
  z.pipe(out);
  return z;
}
// Send the file uncompressed with the tail after it (and `extra`, a note for this one answer). content-length = size + tail + extra.
function pipeTo(f: any, res: Res, extra?: any) {
  const t = extra ? Buffer.concat([tail(), extra]) : tail();
  const r = fs.createReadStream(f);
  r.on('error', () => res.destroy());
  r.on('end', () => res.end(t));
  r.pipe(res, { end: false });
}
// Whole file in memory (print view, e-mail attachment): never in a frame, so the badge alone.
const withTail = (buf: any) => (on() ? Buffer.concat([buf, TAIL]) : buf);

// E-mail: the closing line, html and text.
function emailHtml() {
  return '<p style="color:#98a2b3;font-size:12px;margin-top:20px">Sent automatically by a report schedule. You receive this email because you have view access to the report.'
    + (on() ? `<br>Powered by <a href="${SITE}" style="color:#344fa2;text-decoration:none;font-weight:600">Dixi</a>` : '') + '</p>';
}
const emailText = () => (on() ? `Powered by Dixi — ${SITE}` : 'Sent automatically.');

/** Everything Dixi may have put behind a report it served (livedemo-host.js takes it off again). */
const TAILS_ALL = [TAILS.on, TAILS.off];

export { TAILS_ALL, on, tail, gzOk, gzipTo, pipeTo, withTail, emailHtml, emailText, SITE, TAIL };
