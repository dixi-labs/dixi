// template-license.ts — the stamp on a template somebody bought on usedixi.com/templates: for which organisation, under which order.
//
//   { v: 1, kid: 't1', template, version, order: 'T-7K4M-92QX', to: 'Harbor Lane Market', issued: '2027-01-15', sha, sig }
//
// The signature (Ed25519) covers these words, not the template: whoever bought it may change it. «sha» says what was delivered. It proves that
// usedixi.com issued the stamp; it does not stop anybody from removing it, and Dixi never blocks a template because of it.
// The key that signs is on the server of usedixi.com only. It is NOT the key of Dixi's own licenses (dixi-license.ts).
//
//   verify(x, keys?)     the stamp, cleaned, or null when a letter was changed or nobody we know signed it
//   inHtml(text, keys?)  the stamp of an HTML file, or null
//   stampHtml(text, l)   the file with this stamp, instead of the one it had: a meta tag, and a line at the end of the page
//   line(l)              «Licensed to Harbor Lane Market · T-7K4M-92QX»
//   sign(l, key)         used by the templates service of usedixi.com
'use strict';
import crypto = require('node:crypto');
import type { Dict } from '../types/core.js';

/** Public keys by «kid»: a new key gets a new name, and the old one stays so that older stamps can still be read. */
const KEYS: Dict<string> = { t1: 'MCowBQYDK2VwAyEAQIGomwRm6MFElpR1aWX4bonWSSXdTegZfliSLh7z+7c=' };
if (process.env.NODE_ENV === 'test' && process.env.DIXI_TEMPLATE_TEST_KEY) KEYS.test = process.env.DIXI_TEMPLATE_TEST_KEY;

const FIELDS = ['v', 'kid', 'template', 'version', 'order', 'to', 'issued', 'sha'];
const RULES: Dict<(v: any) => boolean> = {
  v: (v) => v === 1, kid: (v) => /^[a-z0-9]{1,12}$/.test(v), template: (v) => /^[a-z0-9-]{1,80}$/.test(v), version: (v) => Number.isInteger(v) && v > 0 && v < 1e6,
  order: (v) => /^T-[0-9A-Z]{4}-[0-9A-Z]{4}$/.test(v), to: (v) => typeof v === 'string' && v.length > 0 && v.length <= 80 && !/[<>\u0000-\u001f]/.test(v), issued: (v) => /^\d{4}-\d{2}-\d{2}$/.test(v),
  sha: (v) => /^[0-9a-f]{32}$/.test(v),
};
const words = (l: Dict) => Buffer.from(JSON.stringify(FIELDS.map((k) => l[k])), 'utf8');

function sign(l: Dict, key: crypto.KeyObject): Dict {
  const o: Dict = {}; for (const k of FIELDS) { if (!RULES[k](l[k])) throw new Error(`The stamp of a template has no valid «${k}».`); o[k] = l[k]; }
  o.sig = crypto.sign(null, words(o), key).toString('base64url'); return o;
}
function verify(x: any, keys?: Dict<string>): Dict | null {
  if (!x || typeof x !== 'object' || typeof x.sig !== 'string' || x.sig.length > 100 || FIELDS.some((k) => !RULES[k](x[k]))) return null;
  const all: Dict<string> = Object.assign({}, KEYS, keys), der = Object.prototype.hasOwnProperty.call(all, x.kid) ? all[x.kid] : '';
  try {
    if (!der || !crypto.verify(null, words(x), crypto.createPublicKey({ key: Buffer.from(der, 'base64'), format: 'der', type: 'spki' }), Buffer.from(x.sig, 'base64url'))) return null;
  } catch { return null; }
  const o: Dict = {}; for (const k of FIELDS.concat('sig')) o[k] = x[k]; return o;
}

const META = /<meta name="dixi-license" content="([A-Za-z0-9_-]{40,3000})">\n?/;
const LINE = /<p data-dixi-license[^>]{0,300}>[^<]{0,300}<\/p>\n?/g;
const esc = (s: any) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' } as Dict<string>)[c]);
const line = (l: Dict) => `Licensed to ${l.to} · ${l.order}`;
function inHtml(text: string, keys?: Dict<string>): Dict | null {
  const m = META.exec(String(text)); if (!m) return null;
  try { return verify(JSON.parse(Buffer.from(m[1], 'base64url').toString('utf8')), keys); } catch { return null; }
}
function stampHtml(text: string, l: Dict): string {
  const s = String(text).replace(META, '').replace(LINE, '');
  const meta = `<meta name="dixi-license" content="${Buffer.from(JSON.stringify(l), 'utf8').toString('base64url')}">\n`;
  const last = `<p data-dixi-license style="margin:0;padding:10px 16px;text-align:center;font:12px/1.5 system-ui,sans-serif;color:#6b7280;background:#fff">${esc(line(l))}</p>\n`;
  // After the doctype, where the head opens by itself (html.js of the gallery puts its own lines there too); the line goes to the end of the page.
  const d = /^(?:\s|<!--(?:[^-]|-(?!->))*-->)*<!doctype[^>]*>\n?/i.exec(s.slice(0, 4000)), i = d ? d[0].length : 0;
  const head = s.slice(0, i) + meta + s.slice(i), e = head.toLowerCase().lastIndexOf('</body');
  return e < 0 ? head + last : head.slice(0, e) + last + head.slice(e);
}

export = { KEYS, sign, verify, inHtml, stampHtml, line };
