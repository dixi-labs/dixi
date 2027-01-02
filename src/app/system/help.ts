// help.ts — the customer documents (docs/customer/*.md) as pages inside Dixi, at help/<name>.
//
// The same files ship in the package for the customer's administrator; serving them here means a link in the app
// (the live-demo lock cards, the Connections page) opens the guide on every installation, with no website needed.
// Source folder: /app/help in the image (Dockerfile copies docs/customer there), ../docs/customer in a checkout.
// Every signed-in person and the live-demo guest may read them: they hold no data, only how to set Dixi up.
// The Markdown renderer covers what these documents use — headings, paragraphs, lists (nested), tables, fenced
// code, block quotes, bold / italic / code / links, pictures of the img/ folder — and escapes everything else.

import type { Dict, Req, Res } from '../types/core.js';
import fs = require('node:fs');
import path = require('node:path');

const DIRS = [path.join(__dirname, '..', 'help'), path.join(__dirname, '..', '..', 'docs', 'customer')];
const NAME_RE = /^[a-z0-9][a-z0-9-]{0,60}$/;
const HIDDEN = new Set(['readme']);   // the folder's index holds our own release checklist
const PIC_RE = /^img\/[a-z0-9][a-z0-9-]{0,60}\.png$/;
const FILE_RE = /^files\/[a-z0-9][a-z0-9-]{0,60}\.(csv|xlsx)$/;
// By reader first (who uses Dixi, who runs it, who writes code for it), then by what a person came to do. A guide that is missing
// here still shows, under «More».
const GROUPS: [string, string, [string, string][]][] = [
  ['Users', 'Start here', [
    ['what-dixi-does', 'Reports written by AI, checked by a person, read through one link.'],
    ['quick-start', 'Run Dixi on your own computer, with sample data.'],
    ['where-to-start', 'Never made a report? From a question to the right numbers, and four examples to choose from.'],
    ['first-report', 'An AI writes a report from sample data, you publish it, and two people open one link and see different numbers.']]],
  ['Users', 'Learn by example', [
    ['case-raw-file', 'From an export or a data set to a report that somebody can plan with.'],
    ['case-first-metrics', 'Let an AI interview you, agree on five metrics, put them in the Catalog, build the report.'],
    ['case-weekly-excel', 'Explain a messy file once. After that, Monday is one upload.'],
    ['case-no-data', 'Turn a complaint into a form, collect for a week, and answer it.']]],
  ['Users', 'Read and explore', [
    ['read-reports', 'Open, filter, print and download reports. One page to forward to colleagues.'],
    ['explore-data', 'Drag fields, filter, drill down, look at the rows, save and share the view.'],
    ['choose-a-chart', 'Which chart answers which question, and how to set it up.'],
    ['calculated-fields', 'Groups, ranges, ratios, last year.'],
    ['find-trends', 'Forecasts, clusters, tests, unusual values.'],
    ['write-sql', 'Query a connection, and turn the result into a chart.']]],
  ['Users', 'Build reports', [
    ['build-reports', 'Describe a report, check the preview, publish it and share it.'],
    ['create-a-model', 'Name the fields of a table, connect tables, and decide who explores them.'],
    ['data-entry', 'Upload a file, clean it, or collect rows with a form.'],
    ['design-reports', 'Your colors in every dashboard and report, and a DESIGN.md that every AI follows.'],
    ['add-an-app', 'A calculator, a checklist or another small tool beside the reports.'],
    ['use-a-template', 'Start from a report that already works, and show yours to others.'],
    ['move-a-report', 'Rebuild a Power BI, Tableau or Excel report and compare the old numbers with the new ones.'],
    ['metrics-catalog', 'Agree on one definition of revenue for every report. Import definitions from dbt.'],
    ['reference-figures', 'Compare every refresh with a total you know is right.'],
    ['handbook', 'The rules behind the numbers, for people and for the AI.']]],
  ['Users', 'Publish and manage', [
    ['publish-a-report', 'What Publish checks, who may do it, and how to go back.'],
    ['share-a-report', 'People, groups, workspaces, and links without an account.'],
    ['refresh-a-report', 'New numbers, past periods, and what to do when a refresh fails.'],
    ['schedule-a-report', 'Refresh by the clock, send by email or to a channel, get an alert.'],
    ['manage-reports', 'Topics, favorites, who reads it, delete and restore.']]],
  ['Admins', 'Install and run', [
    ['install', 'Requirements, sign-in, upgrade, backup, security checklist.'],
    ['settings', 'Every setting of the server, with its default.'],
    ['maintain-dixi', 'What needs attention, memory, messages when something fails.'],
    ['release-notes', 'What changed in each version.']]],
  ['Admins', 'Connect data', [
    ['connect-your-data', 'Choose a source, add it, and find out why a test fails.'],
    ['sign-in-connections', 'Register “Sign in with Microsoft / Google / Databricks”.']]],
  ['Admins', 'Data sources', [
    ['connect-postgresql', 'A read-only user, the firewall, the fields.'],
    ['connect-mysql', 'A read-only user, the firewall, the fields.'],
    ['connect-sql-server', 'A read-only SQL login, also for Azure SQL.'],
    ['connect-oracle', 'Version 12.1 or later, by service name.'],
    ['connect-clickhouse', 'A server of your own or ClickHouse Cloud.'],
    ['connect-bigquery', 'A service account with two roles.'],
    ['connect-snowflake', 'A service user with a key pair.'],
    ['connect-databricks', 'A SQL warehouse, with a service principal or a token.'],
    ['connect-redshift', 'A cluster or a serverless workgroup. Beta.'],
    ['connect-athena', 'A data lake on S3 with Glue. Beta.'],
    ['connect-trino', 'One catalog per connection, also for Starburst.'],
    ['connect-s3-files', 'CSV, Parquet and JSON files in a bucket, as tables.'],
    ['connect-google-sheets', 'By public link, sign-in or service account.'],
    ['connect-excel-365', 'One file, or all files of a folder in SharePoint or OneDrive.'],
    ['connect-url', 'Any address that returns CSV or JSON.']]],
  ['Admins', 'Access and security', [
    ['who-can-do-what', 'The roles, what only admins do, and what Dixi protects.'],
    ['data-scopes', 'Row-level security in one table, for all reports.'],
    ['add-row-security', 'A report is in use and everyone sees everything. Limit it by person, with the table in your database.']]],
  ['Admins', 'Channels and AI', [
    ['slack-teams', 'Send alerts and report links to a channel.'],
    ['ai-assistant', 'Let readers ask questions beside a report, with your own AI key.']]],
  ['Developers', 'Build on Dixi', [
    ['git', 'Send reports from a command line or CI.']]],
];
// Guides that were split or merged: their old address leads to the page that took over.
const MOVED: Dict<string> = { 'user-guide': 'explore-data', 'try-locally': 'quick-start' };
const esc = (v: any) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' } as Dict<string>)[c]);

function dir() { return DIRS.find((d) => { try { return fs.statSync(d).isDirectory(); } catch (e) { return false; } }) || ''; }
/** The documents on offer: name (file name without .md) and title (its first heading). */
function list() {
  const d = dir(); if (!d) return [];
  return fs.readdirSync(d).filter((f) => f.endsWith('.md')).map((f) => f.slice(0, -3))
    .filter((n) => NAME_RE.test(n) && !HIDDEN.has(n)).sort()
    .map((n) => { const m = /^#\s+(.+)$/m.exec(fs.readFileSync(path.join(d, n + '.md'), 'utf8')); return { name: n, title: m ? m[1].trim() : n }; });
}

/** The title of a guide; a link written as [data-scopes.md](data-scopes.md) shows it instead of the file name. */
const titleOf = (name: string) => (list().find((d) => d.name === name) || { title: name }).title;

/** The documents by reader and task: [{ who, title, items: [{ name, title, about }] }]. */
function groups() {
  const have = new Map(list().map((d) => [d.name, d]));
  const out = GROUPS.map(([who, title, items]) => ({ who, title, items: items.filter(([n]) => have.has(n)).map(([n, about]) => { const d = have.get(n); have.delete(n); return Object.assign({ about }, d); }) }));
  return out.concat([{ who: 'More', title: '', items: [...have.values()].map((d) => Object.assign({ about: '' }, d)) }]).filter((g) => g.items.length);
}

const slug = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/<[^>]+>/g, '').replace(/&[a-z#0-9]+;/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
function safeUrl(u: string) {
  u = u.trim();
  if (/^(https?:|mailto:)/i.test(u) || /^#/.test(u)) return u;
  if (/^[a-z][a-z0-9+.-]*:/i.test(u) || u.startsWith('//')) return '';
  // Another document of this folder: other.md(#part) → other(#part), so links between the guides keep working.
  return u.replace(/^(?:\.\/)?([a-z0-9-]+)\.md(#.*)?$/i, (x: any, n: string, h: any) => n.toLowerCase() + (h || ''));
}
function inline(s: string) {
  const keep: any[] = [];
  const put = (h: string) => '\u0000' + (keep.push(h) - 1) + '\u0000';
  s = s.replace(/`([^`]+)`/g, (x: any, c: any) => put('<code>' + esc(c) + '</code>'));
  s = esc(s);
  s = s.replace(/&lt;(https?:\/\/[^\s<>]+?)&gt;/g, (x: any, u: string) => put('<a href="' + u + '" target="_blank" rel="noopener">' + u + '</a>'));
  s = s.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (x: any, alt: string, u: string) => (PIC_RE.test(u) ? put('<img src="' + u + '" alt="' + alt + '" loading="lazy">') : alt));
  s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (x: any, t: string, u: string) => { const h = safeUrl(u.replace(/&amp;/g, '&')); if (t === u.replace(/#.*$/, '')) t = esc(titleOf(t.replace(/\.md$/, ''))); return h ? put('<a href="' + esc(h) + '"' + (/^https?:/i.test(h) ? ' target="_blank" rel="noopener"' : '') + '>') + t + put('</a>') : t; });
  s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>').replace(/(^|[^*\w])\*([^*\s][^*]*?)\*(?!\w)/g, '$1<em>$2</em>');
  return s.replace(/\u0000(\d+)\u0000/g, (x: any, i: string | number) => keep[+i]);
}
const LIST_RE = /^(\s*)([-*]|\d+\.)\s+(.*)$/;
const startsBlock = (l: string) => /^(#{1,6})\s/.test(l) || /^```/.test(l) || /^>/.test(l) || LIST_RE.test(l) || /^\s*\|/.test(l) || /^-{3,}\s*$/.test(l);
const cells = (l: string) => l.trim().replace(/^\||\|$/g, '').split('|').map((c: string) => c.trim());
/** Markdown → HTML for the customer documents. */
function render(md: string) {
  const L = String(md).replace(/\r\n?/g, '\n').split('\n');
  const out: any[] = [];
  let i = 0;
  while (i < L.length) {
    const l = L[i];
    if (!l.trim()) { i++; continue; }
    let m;
    if ((m = /^```\s*([\w-]*)/.exec(l))) {
      const code: any[] = []; i++;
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
      const rows: any[] = [];
      while (i < L.length && /^\s*\|/.test(L[i])) rows.push(cells(L[i++]));
      out.push('<div class="tw"><table><thead><tr>' + head.map((c: any) => '<th>' + inline(c) + '</th>').join('') + '</tr></thead><tbody>'
        + rows.map((r) => '<tr>' + r.map((c: any) => '<td>' + inline(c) + '</td>').join('') + '</tr>').join('') + '</tbody></table></div>');
      continue;
    }
    if (/^>/.test(l)) {
      const q: any[] = [];
      while (i < L.length && /^>/.test(L[i])) q.push(L[i++].replace(/^>\s?/, ''));
      out.push('<blockquote>' + render(q.join('\n')) + '</blockquote>'); continue;
    }
    if ((m = LIST_RE.exec(l))) {
      const ind = m[1].length, ol = /\d/.test(m[2]);
      const items: any[] = [];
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

function shell(title: string, body: string, back: string) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)} · Dixi help</title><script src="_i18n.js"></script>
<style>html{-webkit-text-size-adjust:100%;text-size-adjust:100%}body{font-family:system-ui,'Segoe UI',sans-serif;margin:0;background:#f5f7fb;color:#16233b;line-height:1.55}
main{max-width:860px;margin:0 auto;padding:24px 18px 60px}.top{display:flex;gap:16px;font-size:14px;margin-bottom:18px}.top a{color:#4C3FE0;text-decoration:none}.top a:hover{text-decoration:underline}
h1{font-size:26px;margin:0 0 12px}h2{font-size:20px;margin:34px 0 10px;padding-top:6px;border-top:1px solid #dfe5ef}h3{font-size:16.5px;margin:24px 0 8px}
a{color:#4C3FE0}code{background:#eceaf9;border-radius:4px;padding:1px 5px;font-size:.92em}pre{background:#0f1b33;color:#d7e3ff;font-size:13px;padding:12px 14px;border-radius:8px;overflow:auto}pre code{background:none;padding:0;color:inherit}
.tw{overflow-x:auto;margin:10px 0 14px}table{border-collapse:collapse;background:#fff;font-size:14px;min-width:100%}th,td{border:1px solid #dfe5ef;padding:7px 10px;text-align:left;vertical-align:top}th{background:#eef1f7}
blockquote{margin:12px 0;padding:8px 14px;background:#fff;border-left:4px solid #7B70FF;border-radius:0 8px 8px 0}li{margin:3px 0}img{display:block;max-width:100%;height:auto;margin:14px 0;border:1px solid #dfe5ef;border-radius:8px}ul.docs{list-style:none;padding:0}ul.docs span{display:block;color:#56657f;font-size:14px}h3.g{font-size:15px;color:#56657f;margin:18px 0 6px}.more{font-size:14px}ul.docs li{background:#fff;border:1px solid #dfe5ef;border-radius:10px;padding:12px 16px;margin:8px 0}</style>
</head><body><main><div class="top"><a href="${esc(back)}" target="_top">← Back to Dixi</a>${title === 'Help' ? '' : '<a href="./">All guides</a>'}</div>${body}</main></body></html>`;
}

/** GET help/ and help/<name>. Returns true when it answered. */
function serve(req: Req, res: Res, url: URL) {
  const m = /^\/help(?:\/([^/]*))?$/.exec(url.pathname);
  const pic = /^\/help\/(img\/[^/]+)$/.exec(url.pathname);
  if (pic && req.method === 'GET') {
    const file = PIC_RE.test(pic[1]) && dir() ? path.join(dir(), pic[1]) : '';
    let data = null; try { data = file ? fs.readFileSync(file) : null; } catch (e) { /* no such picture */ }
    res.writeHead(data ? 200 : 404, data ? { 'content-type': 'image/png', 'cache-control': 'private, max-age=3600' } : { 'content-type': 'text/plain' });
    res.end(data || 'not found'); return true;
  }
  // The sample files of the examples: files/coffee-orders.csv is a link in the text.
  const file = /^\/help\/(files\/[^/]+)$/.exec(url.pathname);
  if (file && req.method === 'GET') {
    let data = null; try { data = FILE_RE.test(file[1]) && dir() ? fs.readFileSync(path.join(dir(), file[1])) : null; } catch (e) { /* no such file */ }
    const name = file[1].slice(6);
    res.writeHead(data ? 200 : 404, data ? { 'content-type': name.endsWith('.csv') ? 'text/csv; charset=utf-8' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'content-disposition': `attachment; filename="${name}"`, 'cache-control': 'private, max-age=3600' } : { 'content-type': 'text/plain' });
    res.end(data || 'not found'); return true;
  }
  if (!m || req.method !== 'GET') return false;
  const send = (code: number, html: string) => { res.writeHead(code, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache' }); res.end(html); };
  if (m[1] === undefined) { res.writeHead(301, { location: 'help/' }); res.end(); return true; }
  let name = '';
  try { name = decodeURIComponent(m[1] || '').toLowerCase(); } catch (e) { name = '\u0000'; }
  if (!name) {
    const all = groups();
    const items = [...new Set(all.map((g) => g.who))].map((who) => '<section><h2>' + esc(who) + '</h2>' + all.filter((g) => g.who === who).map((g) =>
      (g.title ? '<h3 class="g">' + esc(g.title) + '</h3>' : '') + '<ul class="docs">'
        + g.items.map((d: Dict) => '<li><a href="' + esc(d.name) + '">' + inline(d.title) + '</a>' + (d.about ? '<span>' + esc(d.about) + '</span>' : '') + '</li>').join('') + '</ul>').join('')
      + (who === 'Developers' ? '<p class="more"><a href="https://usedixi.com/docs/developers" target="_blank" rel="noopener">Architecture, MCP server and how to contribute, on the website</a></p>' : '') + '</section>').join('');
    send(200, shell('Help', '<h1>Help</h1>' + (items || '<p>No guides in this installation.</p>'), '../'));
    return true;
  }
  if (MOVED[name] && Object.hasOwn(MOVED, name)) { res.writeHead(301, { location: MOVED[name] }); res.end(); return true; }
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

export { serve, render, list, groups, dir };
