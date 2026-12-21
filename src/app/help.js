// help.js — the customer documents (docs/customer/*.md) as pages inside Dixi, at help/<name>.
//
// The same files ship in the package for the customer's administrator; serving them here means a link in the app
// (the live-demo lock cards, the Connections page) opens the guide on every installation, with no website needed.
// Source folder: /app/help in the image (Dockerfile copies docs/customer there), ../docs/customer in a checkout.
// Every signed-in person and the live-demo guest may read them: they hold no data, only how to set Dixi up.
// The Markdown renderer covers what these documents use — headings, paragraphs, lists (nested), tables, fenced
// code, block quotes, bold / italic / code / links — and escapes everything else.
'use strict';
const fs = require('fs');
const path = require('path');

const DIRS = [path.join(__dirname, 'help'), path.join(__dirname, '..', 'docs', 'customer')];
const NAME_RE = /^[a-z0-9][a-z0-9-]{0,60}$/;
const HIDDEN = new Set(['readme']);   // the folder's index holds our own release checklist
const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function dir() { return DIRS.find((d) => { try { return fs.statSync(d).isDirectory(); } catch (e) { return false; } }) || ''; }
/** The documents on offer: name (file name without .md) and title (its first heading). */
function list() {
  const d = dir(); if (!d) return [];
  return fs.readdirSync(d).filter((f) => f.endsWith('.md')).map((f) => f.slice(0, -3))
    .filter((n) => NAME_RE.test(n) && !HIDDEN.has(n)).sort()
    .map((n) => { const m = /^#\s+(.+)$/m.exec(fs.readFileSync(path.join(d, n + '.md'), 'utf8')); return { name: n, title: m ? m[1].trim() : n }; });
}

const slug = (s) => s.toLowerCase().replace(/<[^>]+>/g, '').replace(/&[a-z#0-9]+;/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
function safeUrl(u) {
  u = u.trim();
  if (/^(https?:|mailto:)/i.test(u) || /^#/.test(u)) return u;
  if (/^[a-z][a-z0-9+.-]*:/i.test(u) || u.startsWith('//')) return '';
  // Another document of this folder: other.md(#part) → other(#part), so links between the guides keep working.
  return u.replace(/^(?:\.\/)?([a-z0-9-]+)\.md(#.*)?$/i, (x, n, h) => n.toLowerCase() + (h || ''));
}
function inline(s) {
  const keep = [];
  const put = (h) => '\u0000' + (keep.push(h) - 1) + '\u0000';
  s = s.replace(/`([^`]+)`/g, (x, c) => put('<code>' + esc(c) + '</code>'));
  s = esc(s);
  s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (x, t, u) => { const h = safeUrl(u.replace(/&amp;/g, '&')); return h ? put('<a href="' + esc(h) + '"' + (/^https?:/i.test(h) ? ' target="_blank" rel="noopener"' : '') + '>') + t + put('</a>') : t; });
  s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>').replace(/(^|[^*\w])\*([^*\s][^*]*?)\*(?!\w)/g, '$1<em>$2</em>');
  return s.replace(/\u0000(\d+)\u0000/g, (x, i) => keep[+i]);
}
const LIST_RE = /^(\s*)([-*]|\d+\.)\s+(.*)$/;
const startsBlock = (l) => /^(#{1,6})\s/.test(l) || /^```/.test(l) || /^>/.test(l) || LIST_RE.test(l) || /^\s*\|/.test(l) || /^-{3,}\s*$/.test(l);
const cells = (l) => l.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
/** Markdown → HTML for the customer documents. */
function render(md) {
  const L = String(md).replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  let i = 0;
  while (i < L.length) {
    const l = L[i];
    if (!l.trim()) { i++; continue; }
    let m;
    if ((m = /^```\s*([\w-]*)/.exec(l))) {
      const code = []; i++;
      while (i < L.length && !/^```/.test(L[i])) code.push(L[i++]);
      i++; out.push('<pre><code>' + esc(code.join('\n')) + '</code></pre>'); continue;
    }
    if ((m = /^(#{1,6})\s+(.*)$/.exec(l))) {
      const n = m[1].length, h = inline(m[2].trim());
      out.push('<h' + n + ' id="' + slug(h) + '">' + h + '</h' + n + '>'); i++; continue;
    }
    if (/^-{3,}\s*$/.test(l)) { out.push('<hr>'); i++; continue; }
    if (/^\s*\|/.test(l) && i + 1 < L.length && /^\s*\|?\s*:?-{2,}/.test(L[i + 1])) {
      const head = cells(l); i += 2;
      const rows = [];
      while (i < L.length && /^\s*\|/.test(L[i])) rows.push(cells(L[i++]));
      out.push('<div class="tw"><table><thead><tr>' + head.map((c) => '<th>' + inline(c) + '</th>').join('') + '</tr></thead><tbody>'
        + rows.map((r) => '<tr>' + r.map((c) => '<td>' + inline(c) + '</td>').join('') + '</tr>').join('') + '</tbody></table></div>');
      continue;
    }
    if (/^>/.test(l)) {
      const q = [];
      while (i < L.length && /^>/.test(L[i])) q.push(L[i++].replace(/^>\s?/, ''));
      out.push('<blockquote>' + render(q.join('\n')) + '</blockquote>'); continue;
    }
    if ((m = LIST_RE.exec(l))) {
      const ind = m[1].length, ol = /\d/.test(m[2]);
      const items = [];
      while (i < L.length) {
        const k = LIST_RE.exec(L[i]);
        if (!k || k[1].length !== ind) break;
        const body = [k[3]]; i++;
        // The item goes on while lines are indented deeper than its marker (blank lines between them included).
        while (i < L.length) {
          if (!L[i].trim()) { if (i + 1 < L.length && /^\s+/.test(L[i + 1]) && L[i + 1].search(/\S/) > ind) { body.push(''); i++; continue; } break; }
          if (L[i].search(/\S/) <= ind) break;
          body.push(L[i].slice(Math.min(L[i].search(/\S/), ind + 3))); i++;
        }
        const h = render(body.join('\n'));
        items.push('<li>' + h.replace(/^<p>([\s\S]*?)<\/p>\n?/, '$1') + '</li>');
      }
      out.push((ol ? '<ol>' : '<ul>') + items.join('') + (ol ? '</ol>' : '</ul>')); continue;
    }
    const p = [l.trim()]; i++;
    while (i < L.length && L[i].trim() && !startsBlock(L[i])) p.push(L[i++].trim());
    out.push('<p>' + inline(p.join(' ')) + '</p>');
  }
  return out.join('\n');
}

function shell(title, body, back) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)} · Dixi help</title><script src="_i18n.js"></script>
<style>html{-webkit-text-size-adjust:100%;text-size-adjust:100%}body{font-family:system-ui,'Segoe UI',sans-serif;margin:0;background:#f5f7fb;color:#16233b;line-height:1.55}
main{max-width:860px;margin:0 auto;padding:24px 18px 60px}.top{display:flex;gap:16px;font-size:14px;margin-bottom:18px}.top a{color:#4C3FE0;text-decoration:none}.top a:hover{text-decoration:underline}
h1{font-size:26px;margin:0 0 12px}h2{font-size:20px;margin:34px 0 10px;padding-top:6px;border-top:1px solid #dfe5ef}h3{font-size:16.5px;margin:24px 0 8px}
a{color:#4C3FE0}code{background:#eceaf9;border-radius:4px;padding:1px 5px;font-size:.92em}pre{background:#0f1b33;color:#d7e3ff;font-size:13px;padding:12px 14px;border-radius:8px;overflow:auto}pre code{background:none;padding:0;color:inherit}
.tw{overflow-x:auto;margin:10px 0 14px}table{border-collapse:collapse;background:#fff;font-size:14px;min-width:100%}th,td{border:1px solid #dfe5ef;padding:7px 10px;text-align:left;vertical-align:top}th{background:#eef1f7}
blockquote{margin:12px 0;padding:8px 14px;background:#fff;border-left:4px solid #7B70FF;border-radius:0 8px 8px 0}li{margin:3px 0}ul.docs{list-style:none;padding:0}ul.docs li{background:#fff;border:1px solid #dfe5ef;border-radius:10px;padding:12px 16px;margin:8px 0}</style>
</head><body><main><div class="top"><a href="${esc(back)}" target="_top">← Back to Dixi</a>${title === 'Help' ? '' : '<a href="./">All guides</a>'}</div>${body}</main></body></html>`;
}

/** GET help/ and help/<name>. Returns true when it answered. */
function serve(req, res, url) {
  const m = /^\/help(?:\/([^/]*))?$/.exec(url.pathname);
  if (!m || req.method !== 'GET') return false;
  const send = (code, html) => { res.writeHead(code, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache' }); res.end(html); };
  if (m[1] === undefined) { res.writeHead(301, { location: 'help/' }); res.end(); return true; }
  let name = '';
  try { name = decodeURIComponent(m[1] || '').toLowerCase(); } catch (e) { name = '\u0000'; }
  if (!name) {
    const items = list().map((d) => '<li><a href="' + esc(d.name) + '">' + inline(d.title) + '</a></li>').join('');
    send(200, shell('Help', '<h1>Help</h1><ul class="docs">' + (items || '<li>No guides in this installation.</li>') + '</ul>', '../'));
    return true;
  }
  const d = dir();
  if (!NAME_RE.test(name) || HIDDEN.has(name) || !d || !fs.existsSync(path.join(d, name + '.md'))) {
    send(404, shell('Not found', '<h1>Guide not found</h1><p><a href="./">See all guides</a>.</p>', '../'));
    return true;
  }
  const md = fs.readFileSync(path.join(d, name + '.md'), 'utf8');
  const t = /^#\s+(.+)$/m.exec(md);
  send(200, shell(t ? t[1].trim() : name, render(md), '../'));
  return true;
}

module.exports = { serve, render, list };
