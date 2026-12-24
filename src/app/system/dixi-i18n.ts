// dixi-i18n.ts — UI translation layer. English is the source language of every page; this module
// serves `/_i18n.js`, a small browser script that translates the rendered DOM into the user's language.
//
// Why a DOM translator instead of wrapping every string in t(): the UI is built from thousands of
// string concatenations across server-side templates and client scripts. Translating the rendered
// text nodes (exact match, or a pattern with `{}` placeholders for dynamic parts) covers all of them
// without touching rendering code, and anything without a dictionary entry simply stays English.
//
// Dictionaries: app/i18n/<lang>.json — `{ "English text": "translation" }`.
//   - Keys with `{}` are patterns; `{}` matches any dynamic part (numbers, names, dates).
//   - In the translation, `{}` takes the dynamic parts in order, or use `{1}`, `{2}`… to reorder.
//   - `{!}` (or `{1!}`) in the translation puts the part back as it was: names of fields, quoted values.
//   - Keys with `{*}` belong to texts that scripts build around data: DIXI_I18N.own(name) marks a name or value of the
//     user (never translated), DIXI_I18N.part(text) a phrase translated on its own. The marks are characters without a
//     width and are taken out here. 'Filter ' + own('Region') is looked up as «Filter {*}», so data and words cannot be
//     confused, however many words the data has. The translation refers to the marked parts with {}, {1}, {2}…
// Never translated: <script>, <style>, <code>, <pre>, <textarea>, inputs' typed values, and anything
// inside an element with translate="no" or class "notranslate" (use it for user data).

import type { Dict, Req, Res } from '../types/core.js';
import zlib = require('node:zlib');
import crypto = require('node:crypto');
import fs = require('node:fs');
import path = require('node:path');

const LANGS: Dict = { en: 'English', vi: 'Tiếng Việt', ja: '日本語', ko: '한국어', zh: '简体中文' };
const DEFAULT = String(process.env.DIXI_DEFAULT_LANG || '').toLowerCase();

function loadDicts() {
  const out: Dict = {};
  for (const l of Object.keys(LANGS)) {
    if (l === 'en') continue;
    try { out[l] = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'i18n', `${l}.json`), 'utf8')); }
    catch (e) { out[l] = {}; if (e.code !== 'ENOENT') console.log(`[i18n] cannot read i18n/${l}.json: ${e.message}`); }
  }
  return out;
}

let cache: string | null = null;
function script() {
  if (cache) return cache;
  const dicts = loadDicts();
  const payload = JSON.stringify({ langs: LANGS, def: LANGS[DEFAULT] ? DEFAULT : '', dicts }).replace(/</g, '\\u003c');
  cache = `(function(){
var CFG = ${payload};
var KEY = 'dixi-lang';
function pick(){
  try { var s = localStorage.getItem(KEY); if (s && CFG.langs[s]) return s; } catch (e) {}
  if (CFG.def) return CFG.def;
  var n = (navigator.languages || [navigator.language || 'en']);
  for (var i = 0; i < n.length; i++) { var p = String(n[i]).slice(0, 2).toLowerCase(); if (CFG.langs[p]) return p; }
  return 'en';
}
var lang = pick();
// Compiled dictionary of the current language: exact map + pattern list.
var EX = {}, PAT = [], MARKED = {};
function esc(s){ return s.replace(/[.*+?^$()|[\\]\\\\]/g, '\\\\$&'); }
function compile(){
  EX = {}; PAT = []; MARKED = {};
  var d = CFG.dicts[lang] || {};
  Object.keys(d).forEach(function(k){
    // Whitespace is normalized on both sides: HTML source wraps long paragraphs over several indented
    // lines, while the dictionary keys hold the sentence with single spaces.
    var nk = k.replace(/\\s+/g, ' ').trim();
    if (nk.indexOf('{*}') >= 0) { MARKED[nk] = d[k]; return; }
    if (nk.indexOf('{}') < 0) { EX[nk] = d[k]; return; }
    var raw = nk.split('{}');
    if (!/[A-Za-z]/.test(raw.join(''))) return;                  // "{}", "{} · {}": nothing to translate
    var parts = raw.map(function(p){ return esc(p).replace(/\\{|\\}/g, function(c){ return '\\\\' + c; }); });
    // A placeholder at the very start or end has literal text on one side only, so a lazy "anything"
    // would swallow whole sentences ("{} reports" matching "Data sources for … reports"). There it
    // matches one token (a number, a code, an email); between two literal pieces it may be anything.
    var src = '^', last = parts.length - 1;
    for (var i = 0; i < last; i++) {
      src += parts[i] + (((i === 0 && raw[0] === '') || (i === last - 1 && raw[last] === '')) ? '(\\\\S+)' : '([\\\\s\\\\S]+?)');
    }
    try { PAT.push({ re: new RegExp(src + parts[last] + '$'), to: d[k], n: last, len: nk.length }); } catch (e) {}
  });
  PAT.sort(function(a, b){ return b.len - a.len; });            // most specific pattern first
}
function fill(to, vals){
  var i = 0;
  return to.replace(/\\{(\\d*)(!?)\\}/g, function(_, n, asIs){ var v = n ? vals[Number(n) - 1] : vals[i++]; return v == null ? '' : asIs ? v : tr(v); });
}
/** Translate one string (already trimmed). Returns null when there is no entry. */
// Texts seen on screen without a dictionary entry — DIXI_I18N.missing() lists them, to grow the
// dictionaries from what users actually see.
var MISS = {};
function look(s){
  if (!s || lang === 'en') return null;
  s = s.replace(/\\s+/g, ' ');
  if (Object.prototype.hasOwnProperty.call(EX, s)) return EX[s];
  if (!/[A-Za-z]/.test(s)) return null;                         // a number, a mark: every pattern has words
  for (var i = 0; i < PAT.length; i++) { var m = PAT[i].re.exec(s); if (m) return fill(PAT[i].to, m.slice(1)); }
  if (/[A-Za-z]{2}/.test(s)) MISS[s] = 1;
  return null;
}
// Marks around data (own) and around phrases (part): isolates, which take no room and may be nested.
var OWN = '\u2068', PART = '\u2066', END = '\u2069', MARKS = /[\u2066\u2068\u2069\uE000\uE001]/g;
function own(s){ return OWN + String(s == null ? '' : s).replace(MARKS, '') + END; }
function part(s){ return PART + s + END; }
function bare(s){ return String(s == null ? '' : s).replace(/[\u2066\u2068\u2069]/g, ''); }
function marked(s){
  var v = [], n;
  do { n = v.length; s = s.replace(/([\u2066\u2068])([^\u2066\u2068\u2069]*)\u2069/, function(_, k, x){ v.push(k === PART ? phrase(x) : x); return '\uE000' + (v.length - 1) + '\uE001'; }); } while (v.length > n);
  s = phrase(bare(s));
  for (var i = v.length - 1; i >= 0; i--) s = s.split('\uE000' + i + '\uE001').join(v[i]);
  return s;
}
/** A text whose marked parts are tokens by now: its own entry («Filter {*}»), or as any other text. */
function phrase(s){
  var vals = [], t = s.trim(), k = t.replace(/\\s+/g, ' ').replace(/\uE000\\d+\uE001/g, function(x){ vals.push(x); return '{*}'; });
  if (vals.length && Object.prototype.hasOwnProperty.call(MARKED, k)) return s.replace(t, function(){ return fill(MARKED[k], vals); });
  if (vals.length && lang !== 'en' && /[A-Za-z]{2}/.test(k)) MISS[k] = 1;
  return vals.length === 1 && t === vals[0] ? s : tr(s);
}
function tr(s){
  s = String(s == null ? '' : s);
  if (s.indexOf(END) >= 0) return marked(s);
  var t = s.trim(); if (!t) return s;
  var r = look(t);
  if (r == null && t.indexOf('\\n') >= 0) {                     // multi-line messages (confirm/alert): line by line
    return s.split('\\n').map(function(l){ var x = look(l.trim()); return x == null ? l : l.replace(l.trim(), x); }).join('\\n');
  }
  return r == null ? s : s.replace(t, function(){ return r; });
}
// ── DOM ──
var SKIP = { SCRIPT:1, STYLE:1, CODE:1, PRE:1, TEXTAREA:1, NOSCRIPT:1 };
var ATTRS = ['placeholder', 'title', 'aria-label', 'alt'];
var EN = '__dixiEn', OUT = '__dixiOut';
function skip(el){
  for (var e = el; e && e.nodeType === 1; e = e.parentNode) {
    if (SKIP[e.tagName] || e.getAttribute('translate') === 'no' || (e.classList && e.classList.contains('notranslate')) || e.isContentEditable) return true;
  }
  return false;
}
function doText(n){
  var cur = n.nodeValue;
  if (n[OUT] !== cur) n[EN] = cur;                               // the app changed the text: new English source
  var out = lang === 'en' ? bare(n[EN]) : tr(n[EN]);
  if (out !== cur) { n.nodeValue = out; }
  n[OUT] = out;
}
function doAttrs(el){
  for (var i = 0; i < ATTRS.length; i++) {
    var a = ATTRS[i]; if (!el.hasAttribute(a)) continue;
    var cur = el.getAttribute(a), src = el['__en_' + a], last = el['__out_' + a];
    if (last !== cur) { src = cur; el['__en_' + a] = cur; }
    var out = lang === 'en' ? bare(src) : tr(src);
    if (out !== cur) el.setAttribute(a, out);
    el['__out_' + a] = out;
  }
  if (el.tagName === 'INPUT' && (el.type === 'button' || el.type === 'submit') && el.value) {
    if (el.__out_v !== el.value) el.__en_v = el.value;
    var o = lang === 'en' ? el.__en_v : tr(el.__en_v); if (o !== el.value) el.value = o; el.__out_v = o;
  }
}
function walk(root){
  if (!root) return;
  if (root.nodeType === 3) { if (root.parentNode && !skip(root.parentNode)) doText(root); return; }
  if (root.nodeType !== 1 && root.nodeType !== 9 && root.nodeType !== 11) return;
  if (root.nodeType === 1) { if (skip(root)) return; doAttrs(root); }
  var w = document.createTreeWalker(root, 5, { acceptNode: function(n){
    if (n.nodeType === 1) return (SKIP[n.tagName] || n.getAttribute('translate') === 'no' || (n.classList && n.classList.contains('notranslate'))) ? 2 : 1;
    return n.nodeValue && n.nodeValue.trim() ? 1 : 3;
  } });
  var n; while ((n = w.nextNode())) { if (n.nodeType === 3) doText(n); else doAttrs(n); }
}
var busy = false;
var mo = new MutationObserver(function(list){
  if (busy) return; busy = true;
  try {
    for (var i = 0; i < list.length; i++) {
      var m = list[i];
      if (m.type === 'childList') for (var j = 0; j < m.addedNodes.length; j++) walk(m.addedNodes[j]);
      else if (m.type === 'characterData') { if (m.target.parentNode && !skip(m.target.parentNode)) doText(m.target); }
      else if (m.type === 'attributes' && ATTRS.indexOf(m.attributeName) >= 0 && !skip(m.target)) doAttrs(m.target);
    }
  } finally { mo.takeRecords(); busy = false; }
});
function apply(){
  compile();
  var ps = document.querySelectorAll('select.lang-pick'); for (var i = 0; i < ps.length; i++) ps[i].value = lang;
  document.documentElement.setAttribute('lang', lang === 'zh' ? 'zh-Hans' : lang);
  busy = true; try { walk(document.body); if (document.title) document.title = lang === 'en' ? (document.__enTitle || document.title) : tr(document.__enTitle || (document.__enTitle = document.title)); } finally { mo.takeRecords(); busy = false; }
}
// confirm / alert / prompt show plain strings — translate them too.
['alert', 'confirm', 'prompt'].forEach(function(f){
  var g = window[f]; if (!g) return;
  window[f] = function(msg){ var a = Array.prototype.slice.call(arguments); a[0] = tr(msg); return g.apply(window, a); };
});
function set(l){
  if (!CFG.langs[l]) return;
  lang = l;
  try { localStorage.setItem(KEY, l); } catch (e) {}
  apply();
}
// Another frame (Connections / Telegram run inside the main page) changed the language.
window.addEventListener('storage', function(e){ if (e.key === KEY && e.newValue && e.newValue !== lang) { lang = e.newValue; apply(); } });
window.DIXI_I18N = { get lang(){ return lang; }, langs: CFG.langs, set: set, t: tr, own: own, part: part, bare: bare, missing: function(){ return Object.keys(MISS); },
  /** <select> for a language menu; changes apply at once. */
  picker: function(){
    var s = document.createElement('select');
    s.className = 'lang-pick'; s.setAttribute('aria-label', 'Language'); s.setAttribute('translate', 'no');
    Object.keys(CFG.langs).forEach(function(k){ var o = document.createElement('option'); o.value = k; o.textContent = CFG.langs[k]; s.appendChild(o); });
    s.value = lang; s.addEventListener('change', function(){ set(s.value); });
    return s;
  } };
function start(){
  apply();
  mo.observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ATTRS });
}
if (document.body) start(); else document.addEventListener('DOMContentLoaded', start);
})();`;
  return cache;
}

/** Serve GET /_i18n.js (any prefix depth: /r/_i18n.js is not used). Returns true when handled. */
// The script carries all four dictionaries (~530 KB raw, ~175 KB gzipped): send it gzipped and let
// the browser revalidate with an ETag, so a page load normally costs one 304.
let packed: any = null;
function pack() {
  if (packed) return packed;
  const raw = Buffer.from(script(), 'utf8');
  packed = { raw, gz: zlib.gzipSync(raw, { level: 9 }), etag: '"' + crypto.createHash('sha1').update(raw).digest('base64url').slice(0, 20) + '"' };
  return packed;
}
function handle(req: Req, res: Res, pathname: string) {
  if (req.method !== 'GET' || pathname !== '/_i18n.js') return false;
  const p = pack();
  const head = { 'content-type': 'application/javascript; charset=utf-8', 'cache-control': 'no-cache', etag: p.etag, vary: 'accept-encoding' };
  if (req.headers['if-none-match'] === p.etag) { res.writeHead(304, head); res.end(); return true; }
  if (/\bgzip\b/.test(String(req.headers['accept-encoding'] || ''))) { res.writeHead(200, Object.assign(head, { 'content-encoding': 'gzip' })); res.end(p.gz); return true; }
  res.writeHead(200, head);
  res.end(p.raw);
  return true;
}

export { LANGS, script, handle };
