// lib/closedframe.ts — a closed page (lib/appnet.ts) never stands alone in a tab: Dixi's own page is around it, and the page is in a frame.
//
// Why: <script type="speculationrules"> makes Chrome and Edge ask for an address in advance, with whatever the page puts into it, and no header
// stops that for a page whose own scripts must run (measured 01.01.2027). In a frame the browser does not do it. The frame also
// stops a page that moves itself to another address: the page around allows only Dixi and the addresses an admin allowed.
//
// Used by the route of a report and by share links. The address the reader sees and copies does not change.

import type { Dict, Req } from '../types/core.js';
import rowsbridge = require('./rowsbridge.js');

const esc = (s: string) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' } as Dict<string>)[c]);

/** Is this page asked for by itself, not for a frame? The browser says so in a header that no page can change. It sends none over plain http;
 *  then the address decides (frame=1, ask=0 = asked by a page of Dixi). A program that takes the file does not ask for a page. */
function alone(req: Req, url: URL): boolean {
  const dest = String(req.headers['sec-fetch-dest'] || '');
  if (dest) return dest === 'document';
  return /\btext\/html\b/.test(String(req.headers.accept || '')) && !url.searchParams.has('frame') && !url.searchParams.has('ask');
}

/** What the frame may show: Dixi, and the addresses an admin allowed (a form may be sent there). */
const frameSrc = (hosts: string[]) => `frame-src ${["'self'", ...hosts].join(' ')}`;
/** For Dixi's page around a closed page. rows: it also asks Dixi for the rows of a detail table (lib/rowsbridge.ts). */
const policy = (hosts: string[], rows = false) => `default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src 'self' data:; ${rows ? "connect-src 'self'; " : ''}${frameSrc(hosts)}`;

/** Runs in Dixi's page. The part after # goes to the report and back: «may edit» stays over a reload and is not in a copied address, as in
 *  reports/page-model.client.ts. */
const CLIENT = `(function (src) {
  var f = document.getElementById('r'), edit = !!(history.state && history.state.dixiEdit);
  if (/(^|[#&])dixi-edit\\b/.test(location.hash)) { edit = true; history.replaceState({ dixiEdit: 1 }, '', location.pathname + location.search); }
  f.onload = function () { f.focus(); };
  f.src = src + (location.hash || (edit ? '#dixi-edit' : ''));
  window.onhashchange = function () { f.src = src + location.hash; };
})`;

/** The page. `name` is the last part of the address: the id of a report, or the token of a link. The frame is called dixi_page: that is how the
 *  lines after a report (system/brandmark.ts) know it is this frame and not the one of a live report. rows: for a reader who is signed in, and a report with a detail table. */
function page(name: string, url: URL, title: string, head = '', rows = false): string {
  const q = new URLSearchParams(url.search); q.set('frame', '1');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title>${head}
<style>html,body{margin:0;height:100%;overflow:hidden}iframe{display:block;width:100%;height:100%;border:0}</style></head><body>
<iframe id="r" name="dixi_page" title="${esc(title)}" allow="clipboard-write *; fullscreen *"></iframe>
<script>${CLIENT}(${JSON.stringify(`${encodeURIComponent(name)}?${q}`).replace(/</g, '\\u003c')});${rows ? rowsbridge.SCRIPT : ''}</script></body></html>`;
}

export = { alone, page, policy, frameSrc };
