// chartlibrary.ts: the Chart library page. Ready-made charts in groups (line, bar, pie, treemap…), drawn with sample data; the code
// of each can be copied, given to an AI, or downloaded as a page that works on its own. The files are next to this one, taken from
// the public examples of Apache ECharts. Everybody who can sign in may look: it holds no data of
// anybody, and nothing here writes.
//
//   GET /_charts/index.json                    the groups and the charts
//   GET /_charts/code?id=                      the code of one chart
//   GET /_charts/page?id=[&dark=1][&download=1]  one chart as a page: ECharts, the sample data and the code in one file
//   GET /_charts/thumb?id=                     its picture
//
// The page of a chart runs in a sandbox without an origin and may load nothing, so its code reaches neither Dixi nor the internet.

import type { Dict, Req, Res } from '../types/core.js';
import fs = require('node:fs');
import path = require('node:path');
import crypto = require('node:crypto');
import { jsonTo } from '../lib/http-util.js';

type Chart = { id: string; title: string; groups: string[]; files?: string[]; stat?: boolean; own?: boolean };
type Library = { version: string; groups: { id: string; label: string }[]; charts: Chart[]; v: string };

const DIR = __dirname;
const read = (...f: string[]) => fs.readFileSync(path.join(DIR, ...f), 'utf8');
let library: Library | null = null;
function lib(): Library {
  if (!library) { const s = read('index.json'); library = Object.assign(JSON.parse(s), { v: crypto.createHash('sha256').update(s).digest('hex').slice(0, 10) }) as Library; }
  return library;
}
/** Only a chart of the list is ever read from disk: an id from an address is never a path. */
const find = (id: any) => lib().charts.find((c) => c.id === id) || null;
const codeOf = (c: Chart) => read('code', c.id + '.js');

const inScript = (s: string) => s.replace(/<\/(script)/gi, '<\\/$1').replace(/<!--/g, '<\\!--');
const esc = (s: string) => s.replace(/[&<>"]/g, (x) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[x]!);

/** The sample files a chart reads, as one object: JSON as data, a picture as a data: address. */
function filesOf(c: Chart) {
  return '{' + (c.files || []).map((f) => JSON.stringify(f) + ': ' + (/\.png$/.test(f)
    ? JSON.stringify('data:image/png;base64,' + fs.readFileSync(path.join(DIR, 'data', f)).toString('base64')) : read('data', f).trim())).join(',\n') + '}';
}
/** One chart as a page that needs nothing else. */
function page(c: Chart, dark = false) {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(c.title)}</title>
<style>html,body{margin:0;height:100%;background:${dark ? '#100c2a' : '#fff'}}#chart{width:100%;height:100vh;min-height:320px}</style></head><body>
<div id="chart"></div>
<!-- Apache ECharts ${lib().version}, Apache License 2.0, https://echarts.apache.org -->
<script>${inScript(read('echarts.min.js'))}</script>${c.stat ? `\n<!-- echarts-stat, BSD license -->\n<script>${inScript(read('ecStat.min.js'))}</script>` : ''}
<script>
var FILES = ${inScript(filesOf(c))};
// The sample data is in this page: $.get('name.json', use) hands it over. With your own data, set the option directly.
var $ = { get: function (name, use) { setTimeout(function () { use(FILES[name]); }, 0); } };
$.getJSON = $.get;
var app = {}, option, myChart = echarts.init(document.getElementById('chart')${dark ? ", 'dark'" : ''});
window.addEventListener('resize', function () { myChart.resize(); });
</script>
<script>
// ── ${c.title} ──
${inScript(codeOf(c))}</script>
<script>if (option && typeof option === 'object') myChart.setOption(option);</script>
</body></html>
`;
}

/** What somebody (or an AI) has to know to use a chart in a report. Also the answer of the MCP tool. */
const HOW = () => `How to use it in a Dixi report:
- The code is JavaScript for Apache ECharts ${lib().version}. "myChart" is echarts.init(element); "option" is what myChart.setOption(option) draws.
- $.get('name.json', use) only hands over sample data. Replace every sample value with rows of the report's own queries.
- In the page of the report (builder/*.html) write <script data-dixi="echarts"></script> once, before your own scripts. Dixi puts ECharts there
  when it builds the report. Do not load it from another address: a report page may load nothing from outside.${''}
- Numbers still come from Dixi.metric(id, rows). Give the element a height, call myChart.resize() when the window changes size,
  and use echarts.init(element, 'dark') when the page is dark.
- A declared "page" already has the common charts (line, bar, table, big number). Use a page of your own only for a chart it does not have.`;

function list(a: { group?: any; search?: any } = {}) {
  const g = String(a.group || '').trim().toLowerCase(), q = String(a.search || '').trim().toLowerCase(), L = lib();
  const group = g ? L.groups.find((x) => x.id.toLowerCase() === g || x.label.toLowerCase() === g) : null;
  if (g && !group) return { error: `No group "${String(a.group).slice(0, 40)}". Groups: ${L.groups.map((x) => x.label).join(', ')}.` };
  const labels = new Map(L.groups.map((x) => [x.id, x.label]));
  const found = L.charts.filter((c) => (!group || c.groups.includes(group.id)) && (!q || `${c.id} ${c.title} ${c.groups.map((x) => labels.get(x)).join(' ')}`.toLowerCase().includes(q)));
  return { echarts: L.version, groups: L.groups.map((x) => ({ group: x.label, charts: L.charts.filter((c) => c.groups.includes(x.id)).length })),
    charts: group || q ? found.map((c) => ({ id: c.id, title: c.title, groups: c.groups.map((x) => labels.get(x)) })) : [], next: group || q ? 'chart_library with "id" returns the code.' : 'Give "group" or "search" to see the charts.' };
}
/** For the MCP tool: a list, or the code of one chart. */
function forAi(a: Dict) {
  if (!a.id) return list(a);
  const c = find(a.id);
  if (!c) return { error: `No chart "${String(a.id).slice(0, 60)}" in the library. Search first.` };
  return { id: c.id, title: c.title, code: codeOf(c), sample_files: c.files || [], how: HOW() + (c.stat ? '\n- It also needs the library echarts-stat (ecStat), which Dixi does not add: calculate the line or the groups in SQL instead.' : '') };
}

function api(req: Req, res: Res, url: URL) {
  const p = url.pathname;
  if (req.method !== 'GET' || (p !== '/_charts.client.js' && !p.startsWith('/_charts/'))) return false;
  if (p === '/_charts.client.js') {
    res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-cache' });
    res.end(fs.readFileSync(path.join(__dirname, 'chartlibrary.client.js'))); return true;
  }
  const json = jsonTo(res);
  if (p === '/_charts/index.json') { json(200, Object.assign({ how: HOW() }, lib())); return true; }
  const c = find(url.searchParams.get('id'));
  if (!c) { json(404, { error: 'No such chart.' }); return true; }
  // Pictures and pages change only with a new version of Dixi; the page asks for them with ?v=.
  const cache = url.searchParams.get('v') === lib().v ? 'private, max-age=2592000, immutable' : 'no-cache';
  if (p === '/_charts/code') { res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': cache, 'x-content-type-options': 'nosniff' }); res.end(codeOf(c)); return true; }
  if (p === '/_charts/page') {
    const download = url.searchParams.get('download') === '1';
    res.writeHead(200, Object.assign({ 'content-type': 'text/html; charset=utf-8', 'cache-control': cache, 'x-content-type-options': 'nosniff',
      'content-security-policy': "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; frame-ancestors 'self'" },
    download ? { 'content-disposition': `attachment; filename="chart-${c.id}.html"` } : {}));
    res.end(page(c, url.searchParams.get('dark') === '1')); return true;
  }
  if (p === '/_charts/thumb') {
    fs.readFile(path.join(DIR, 'thumbs', c.id + '.webp'), (e, b) => {
      if (e) return json(404, { error: 'No picture.' });
      res.writeHead(200, { 'content-type': 'image/webp', 'cache-control': cache }); res.end(b);
    });
    return true;
  }
  json(404, { error: 'not found' }); return true;
}

export { api, forAi, page, find, lib };
