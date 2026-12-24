#!/usr/bin/env node
// inject-lean.mjs — the MEMORY-SAVING version of generate-report.mjs (the generic injector of cockpit-report-pack).
// Differs from the original in exactly 2 places: it does not JSON.parse the data files, and it wraps {name,data} then compresses AS A STREAM one file at a time
// (read the file in chunks → gzip → base64 → write out): memory use does not depend on data size (17/11/2026; the previous version
// read the whole file into a Buffer and then joined one more copy — for a 275 MB file that was ~600 MB just to compress).
// Reason: the original keeps every parsed file in memory at once (~1 GB for large reports), exceeding the child process's 1 GB cap.
// Template, overlay, the self-start snippet and the payload format are KEPT VERBATIM.
// ─────────────────────────────────────────────────────────────────────────────
// It does NOT re-render anything. It embeds the author's HTML builder verbatim
// as the template, gzips all JSON produced by the queries, then calls EXACTLY the file-loading
// function that builder itself uses for its drag-and-drop area — so a report built via the CLI
// is always identical to a report built by hand, with no logic to keep in sync in two places.
//
// Contract with the cockpit runner (runner.py):
//     node builder/generate-report.mjs <json-dir> --output <cache-dir>
//   → writes EXACTLY 1 HTML file into <cache-dir>.
//
// Template = the ONLY .html file in the same folder (or the env var BUILDER_TEMPLATE).
// No hardcoded file name → it works whatever the author names the builder.
//
// The builder must have 1 of 3 loading paths (every bundled builder has ≥1):
//   1. ingestInlineGz(b64)            ← preferred: the builder decompresses itself
//   2. classifyAndLoad(files)         ← the injector decompresses and passes an array of {name,data}
//   3. __INLINE_FILES__ + classifyAndLoad  ← legacy path, embeds raw JSON (heavier)
// No path at all → exit code 3 with instructions, NEVER writes a broken HTML.
//
// Exit codes: 0=ok 1=args 2=parse 3=build
'use strict';

import type { Dict } from '../types/core.js';
import { readFileSync, mkdirSync, readdirSync, statSync, openSync, writeSync, closeSync, createReadStream } from 'fs';
import { once } from 'events';
import { resolve, dirname, join, basename } from 'path';
import { fileURLToPath } from 'url';
import { createGzip } from 'zlib';
import { createRequire } from 'module';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

function log(level: string, msg: string) { process.stdout.write(`[${level}] ${msg}\n`); }

// ── Template: env BUILDER_TEMPLATE, or the only .html file next to the script ──────
function findTemplate() {
  const fromEnv = (process.env.BUILDER_TEMPLATE || '').trim();
  if (fromEnv) return resolve(fromEnv);
  const htmls = readdirSync(__dirname).filter(f => f.toLowerCase().endsWith('.html'));
  if (htmls.length === 1) return join(__dirname, htmls[0]);
  if (htmls.length === 0) {
    log('ERR', `No builder .html found in ${__dirname}`);
    process.exit(3);
  }
  log('ERR', `Found ${htmls.length} .html files in builder/ (${htmls.join(', ')}) — `
    + 'keep only 1, or specify one via env BUILDER_TEMPLATE.');
  process.exit(3);
}

// ── Parse CLI args ───────────────────────────────────────────────────────────
const rawArgs = process.argv.slice(2).filter(a => a !== '');
if (rawArgs.length === 0 || rawArgs[0] === '--help') {
  log('ERR', 'Usage: node generate-report.mjs <file-or-dir> [more files...] [--output <dir>]');
  process.exit(1);
}

let outputDir = process.cwd();
const inputs: any[] = [];
for (let i = 0; i < rawArgs.length; i++) {
  if (rawArgs[i] === '--output') {
    if (!rawArgs[i + 1]) { log('ERR', '--output needs a folder path'); process.exit(1); }
    outputDir = resolve(rawArgs[++i]);
  } else {
    inputs.push(rawArgs[i]);
  }
}

// Folder → every *.json inside (the runner passes the whole JSON folder).
const jsonPaths: any[] = [];
for (const inp of inputs) {
  const p = resolve(inp);
  let st;
  try { st = statSync(p); } catch (e) { log('ERR', `Not found: ${p}`); process.exit(1); }
  if (st.isDirectory()) {
    readdirSync(p).filter(f => f.toLowerCase().endsWith('.json')).sort()
      .forEach(f => jsonPaths.push(join(p, f)));
  } else {
    jsonPaths.push(p);
  }
}
if (jsonPaths.length === 0) { log('ERR', 'No .json files to load'); process.exit(1); }

// ── [memory-saving version] NO parsing: only record the files; data is compressed file by file at the embed step ──
const parsed = jsonPaths.map(jp => ({ name: basename(jp), path: jp }));
for (const f of parsed) {
  const st = statSync(f.path);
  if (st.size < 2) { log('ERR', `Empty file: ${f.name}`); process.exit(2); }
}
log('STEP', `Received ${parsed.length} files`);

// ── Template + detect which loading path the builder supports ────────────────
const TEMPLATE_FILE = findTemplate();
let tmpl;
try { tmpl = readFileSync(TEMPLATE_FILE, 'utf8'); }
catch (e) { log('ERR', `Cannot read template ${TEMPLATE_FILE}: ${e.message}`); process.exit(3); }
log('STEP', `Template: ${basename(TEMPLATE_FILE)}`);

// Own order and colors of values (query/look.js) are names of values: keep those that stand in the column they belong to in the
// data of THIS file, so a file made for a person with row-level security names nothing outside their rows.
const LOOK = createRequire(import.meta.url)('../query/look.js'), lookAt = LOOK.BLOCK.exec(tmpl);
if (lookAt && lookAt[2] !== '{}') {
  let kept: Dict = {};
  try {
    const cut = LOOK.cutter(JSON.parse(lookAt[2]));
    for (const f of parsed) if (cut.file(f.name.replace(/\.json$/i, ''))) for await (const s of createReadStream(f.path, { encoding: 'utf8', highWaterMark: 1 << 20 })) cut.feed(s);
    kept = cut.done();
  } catch { log('WARN', 'Own order and colors of values were left out: a data file could not be read.'); }
  tmpl = tmpl.slice(0, lookAt.index) + LOOK.block(kept) + tmpl.slice(lookAt.index + lookAt[0].length);
}

// Filled maps (viz/marks.js) of a report with row-level security: «cut» names the columns that hold the names of areas. An area
// without a row in THIS file keeps its shape and loses its name.
const MARKS = createRequire(import.meta.url)('../viz/marks.js'), mapsAt = MARKS.MAPS.exec(tmpl), maps = mapsAt ? JSON.parse(mapsAt[1]) : {};
if (Object.values<any>(maps).some((m) => m.cut)) {
  const memo = new Map(), same = (v: any) => { let f = memo.get(v); if (f === undefined) { f = MARKS.fold(v); if (memo.size < 1e5) memo.set(v, f); } return f; };
  const want: Dict = {}, met: Dict = {};
  for (const [id, m] of Object.entries<any>(maps)) for (const c of m.cut || []) (want[c.s] = want[c.s] || {})[JSON.stringify([id, c.c])] = { in: c.c, same, order: m.areas.map((a: Dict) => same(a.n)) };
  try {
    const cut = LOOK.cutter(want);
    for (const f of parsed) if (cut.file(f.name.replace(/\.json$/i, ''))) for await (const s of createReadStream(f.path, { encoding: 'utf8', highWaterMark: 1 << 20 })) cut.feed(s);
    for (const [id, m] of Object.entries<any>(maps)) met[id] = (m.cut || []).flatMap((c: Dict) => cut.met(c.s, JSON.stringify([id, c.c])));
  } catch { log('WARN', 'The names of areas were left out: a data file could not be read.'); }
  for (const [id, m] of Object.entries<any>(maps)) if (m.cut) { m.areas = MARKS.only(m.areas, met[id] || []); delete m.cut; }
  tmpl = tmpl.slice(0, mapsAt.index) + MARKS.mapsBlock(maps) + tmpl.slice(mapsAt.index + mapsAt[0].length);
}

// <script data-dixi="echarts"></script> in a page of its own: Dixi puts its copy of ECharts there (chartlibrary.ts), so a report can
// draw the charts of the Chart library and still load nothing from outside.
const ECHARTS = /<script data-dixi="echarts">\s*<\/script>/;
if (ECHARTS.test(tmpl)) {
  const code = readFileSync(join(__dirname, '..', 'chart-library', 'echarts.min.js'), 'utf8').replace(/<\/(script)/gi, '<\\/$1');
  tmpl = tmpl.replace(ECHARTS, () => '<script>' + code + '</script>');
}

const verMatch = tmpl.match(/BUILDER_VERSION:\s*([\w.\-]+)/);
const builderVersion = verMatch ? verMatch[1] : 'unknown';

const hasIngestGz = /function\s+ingestInlineGz/.test(tmpl);
const hasClassify = /function\s+classifyAndLoad/.test(tmpl);
if (!hasIngestGz) { log('ERR', 'The memory-saving embedder needs a builder with ingestInlineGz()'); process.exit(3); }
if (!hasIngestGz && !hasClassify) {
  log('ERR', `Builder ${basename(TEMPLATE_FILE)} has neither ingestInlineGz() nor classifyAndLoad() — `
    + 'the injector does not know where to put the data.');
  log('ERR', 'How to fix: keep the file-loading function of the drag-and-drop area and name it classifyAndLoad(files), '
    + 'with files = [{name, data}].');
  process.exit(3);
}

// ── Embed the payload — WRITTEN INCREMENTALLY to the file, holding only ONE data file in memory at a time ───────────────
// Format identical to the original: `var __INLINE_FILES_GZ__ = [<gz+b64 of {name,data}>, …];`
log('STEP', `Building report (template ${builderVersion}, loading path: ingestInlineGz, incremental write)`);
const outPath = join(outputDir, 'report.html');
try {
  const optOverlay = [
    '<style id="__pack_style__">',
    '#drop-zone-global,#panel-drop{display:none!important}',
    '#__pack_loading__{position:fixed;inset:0;z-index:2147483647;display:flex;flex-direction:column;',
    'align-items:center;justify-content:center;background:#ffffff;',
    "font-family:Montserrat,'Segoe UI',system-ui,sans-serif;color:#123E8C;transition:opacity .35s}",
    '#__pack_loading__ .sp{width:44px;height:44px;border:4px solid #DBEAFE;border-top-color:#123E8C;',
    'border-radius:50%;animation:__packspin 0.9s linear infinite;margin-bottom:16px}',
    '#__pack_loading__ p{margin:4px 0;font-size:15px;font-weight:700}',
    '#__pack_loading__ small{color:#64748b;font-weight:500;font-size:12px}',
    '@keyframes __packspin{to{transform:rotate(360deg)}}',
    '</style>'
  ].join('');

  const optLoadingDiv = '<div id="__pack_loading__"><div class="sp"></div>'
    + '<p>Loading report…</p><small>Preparing the data…</small></div>';

  const autoInit = [
    '<script>',
    "document.addEventListener('DOMContentLoaded', function () {",
    "  var __ov = document.getElementById('__pack_loading__');",
    // Opened by «Build with AI» with #dixi-check: after drawing, try every filter once, then tell the window around it whether
    // anything failed. The report runs in a sandbox, so this message is the only way out, and it carries error text, never data.
    "  var __ck = location.hash === '#dixi-check' && window.parent !== window, __loi = [];",
    "  function __doc(e){ var m=(e&&e.message)||String(e), t=String((e&&e.stack)||'').match(/at (?:async )?([A-Za-z_$][\\w$.]*) \\(/g)||[], a=[];",
    "    t.forEach(function(x){ x=x.replace(/^at (?:async )?/,'').replace(/ \\($/,''); if(!/^__|^Array\\.|^new |^Promise/.test(x)&&a.indexOf(x)<0) a.push(x); });",
    "    return (e&&e.name&&m.indexOf(e.name)<0?e.name+': ':'')+m+(a.length?' (in '+a.slice(0,3).join(', called from ')+')':''); }",
    "  function __ghi(e,khi){ if(__ck&&__loi.length<5){ var m=__doc(e)+(khi||''); if(!__loi.some(function(x){return x.split(' [')[0]===m.split(' [')[0];})) __loi.push(m); } }",
    "  function __gui(ok){ if(!__ck) return; var d=document.documentElement; window.parent.postMessage({ dixi:'page-check', ok:ok&&!__loi.length, errors:__loi.slice(0,5), wide:ok&&d.scrollWidth>d.clientWidth+2 },'*'); }",
    "  var __khi=''; if(__ck) ['error','unhandledrejection'].forEach(function(k){ window.addEventListener(k,function(ev){ __ghi(ev.error||ev.reason||ev.message,__khi); }); });",
    "  function __thu(){ if(!__ck) return;",
    "    var ds=[].slice.call(document.querySelectorAll('select')).filter(function(x){return x.options.length>1&&!x.disabled;}).slice(0,4).map(function(x,i){return x.id?'#'+CSS.escape(x.id):i;});",
    "    var __lay=function(k){ return typeof k==='string'?document.querySelector(k):document.querySelectorAll('select')[k]; };",
    "    var __doi=function(x,i){ x.selectedIndex=i; x.dispatchEvent(new Event('input',{bubbles:true})); x.dispatchEvent(new Event('change',{bubbles:true})); };",
    "    var b=0; (function __di(){ if(b>=ds.length){ __khi=''; return setTimeout(function(){ __gui(true); },300); } var x=__lay(ds[b]), cu=x?x.selectedIndex:0, ten=x?(x.getAttribute('aria-label')||x.id||'filter '+(b+1)):'';",
    "      __khi=' [when the filter «'+ten+'» changes]'; if(x) __doi(x,x.options.length-1);",
    "      setTimeout(function(){ x=__lay(ds[b]); if(x) __doi(x,cu); b++; setTimeout(__di,120); },120); })(); }",
    "  function __done(){ setTimeout(__thu,400); if(__ov){ __ov.style.opacity='0'; setTimeout(function(){ if(__ov&&__ov.parentNode) __ov.parentNode.removeChild(__ov); }, 380); } }",
    "  function __err(e){ console.error(e); __ghi(e); __gui(false); if(__ov){ __ov.innerHTML='<p>Could not load the report</p><small>'+((e&&e.message)||e)+'</small>'; } }",
    "  if (typeof __INLINE_FILES_GZ__ === 'undefined') { __done(); return; }",
    "  window.__IS_INLINE__ = true;",
    "  // Spine files (store x MCH4 detail) are DEFERRED: only expanded when the user clicks a filter or opens",
    "  // the detail view. Expanding everything on open is 474 MB of JSON — measured 01.12.2026, peak 799 MB for",
    "  // tab1 alone — and phones simply die. Keeping it as base64 is ~14x cheaper than expanding to JSON.",
    "  var __ten = (typeof __INLINE_FILES_TEN__ !== 'undefined') ? __INLINE_FILES_TEN__ : [];",
    "  var __ngay = [], __hoan = [];",
    "  for (var __i = 0; __i < __INLINE_FILES_GZ__.length; __i++) {",
    "    var __t = __ten[__i] || '';",
    "    if (/-(spine|luoi)-/.test(__t)) __hoan.push({ ten: __t, b64: __INLINE_FILES_GZ__[__i] });",
    "    else __ngay.push(__INLINE_FILES_GZ__[__i]);",
    "  }",
    "  window.__GZ_HOAN__ = __hoan;",
    "  if (typeof ingestInlineGz === 'function') {",
    "    Promise.resolve(ingestInlineGz(__ngay)).then(__done).catch(__err);",
    "  } else if (typeof classifyAndLoad === 'function') {",
    "    try {",
    "      var __bin = Uint8Array.from(atob(__INLINE_FILES_GZ__), function(c){ return c.charCodeAt(0); });",
    "      new Response(new Blob([__bin]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()",
    "        .then(function(ab){ classifyAndLoad(JSON.parse(new TextDecoder().decode(ab))); __done(); })",
    "        .catch(__err);",
    "    } catch (e) { __err(e); }",
    "  } else { __err(new Error('builder is missing ingestInlineGz/classifyAndLoad')); }",
    "});",
    '</script>'
  ].join('\n');

  // Which dates this file covers (period.js): data in <script id="dixi-period">, window.DIXI_PERIOD for the page's own code, and
  // the ready-made line in every element marked data-dixi="period" — also one the page draws later.
  const periodJson = String(process.env.DIXI_PERIOD || '');
  const periodTag = periodJson.startsWith('{') ? '<script type="application/json" id="dixi-period">' + periodJson.replace(/</g, '\\u003c') + '</script>\n<script>'
    + "(function(){var p=JSON.parse(document.getElementById('dixi-period').textContent);window.DIXI_PERIOD=p;"
    + "function f(){var a=document.querySelectorAll('[data-dixi=\"period\"]');for(var i=0;i<a.length;i++)if(a[i].textContent!==p.text)a[i].textContent=p.text;}"
    + "new MutationObserver(f).observe(document.documentElement,{childList:true,subtree:true});document.addEventListener('DOMContentLoaded',f);})();"
    + '</script>\n' : '';

  const hi = tmpl.indexOf('</head>');
  const bi = tmpl.lastIndexOf('</body>');
  if (hi === -1 || bi === -1) { log('ERR', 'Template is missing </head> or </body>'); process.exit(3); }
  mkdirSync(outputDir, { recursive: true });
  const fd = openSync(outPath, 'w');
  const w = (str: string) => writeSync(fd, str, null, 'utf8');
  w(tmpl.slice(0, hi));
  w(periodTag);
  w('<script>\n' + `/* __INLINE_FILES_GZ__ — embedded by generate-report.mjs (template ${builderVersion}); array: each element is ONE gz+b64 file */\n` + 'var __INLINE_FILES_GZ__ = [');
  let total = 0, largest = 0;
  for (let idx = 0; idx < parsed.length; idx++) {
    const f = parsed[idx];
    w((idx ? ',' : '') + '"');                                           // base64 has no characters that need escaping
    let b64Len = 0;
    let carry: any = null;                                                    // base64 encodes in 3-byte groups: carry the remainder to the next chunk
    // Level 9 by default; rls.js asks for 6 when building a filtered view on demand (6x faster, ~9 % larger).
    const gz = createGzip({ level: Math.min(9, Math.max(1, Number(process.env.INJECT_GZIP_LEVEL) || 9)) });
    gz.on('data', (chunk) => {
      const buf = carry && carry.length ? Buffer.concat([carry, chunk]) : chunk;
      const n = buf.length - (buf.length % 3);
      if (n) { const s = buf.toString('base64', 0, n); b64Len += s.length; w(s); }
      carry = n < buf.length ? Buffer.from(buf.subarray(n)) : null;
    });
    const done = once(gz, 'end');
    const push = async (b: any) => { if (!gz.write(b)) await once(gz, 'drain'); };
    await push(Buffer.from(`{"name":${JSON.stringify(f.name)},"data":`, 'utf8'));
    let started = false;                                                 // have we passed the BOM + leading whitespace yet
    for await (const chunk of createReadStream(f.path, { highWaterMark: 1 << 20 })) {
      let part = chunk;
      if (!started) {
        let i = 0;
        while (i < part.length && (part[i] === 0x20 || part[i] === 0x0a || part[i] === 0x0d || part[i] === 0x09 || part[i] === 0xef || part[i] === 0xbb || part[i] === 0xbf)) i++;
        if (i === part.length) continue;
        if (part[i] !== 0x7b && part[i] !== 0x5b) { log('ERR', `Not JSON: ${f.name}`); process.exit(2); }
        started = true; part = part.subarray(i);
      }
      await push(part);
    }
    if (!started) { log('ERR', `Not JSON: ${f.name}`); process.exit(2); }
    gz.end(Buffer.from('}', 'utf8'));
    await done;
    if (carry && carry.length) { const s = carry.toString('base64'); b64Len += s.length; w(s); }
    w('"');
    total += b64Len; largest = Math.max(largest, b64Len);
  }
  // The file name is INSIDE the gzip part, so the page cannot tell which element is which file before expanding.
  // Also emit a parallel array of names so `autoInit` can decide which ones to defer.
  w('];\nvar __INLINE_FILES_TEN__ = ' + JSON.stringify(parsed.map((f) => f.name)) + ';\n</script>\n' + optOverlay + '\n' + tmpl.slice(hi, bi) + optLoadingDiv + '\n' + autoInit + '\n' + tmpl.slice(bi));
  closeSync(fd);
  log('STEP', `Payload: ${Math.round(total / 1024)} KB (gz+b64, ${parsed.length} files — largest ${Math.round(largest / 1024)} KB)`);
} catch (e) {
  log('ERR', `Build error: ${e.message}`); process.exit(3);
}

log('OK', `Written: ${outPath} (${Math.round(statSync(outPath).size / 1024)} KB)`);
log('OK', `Parity: ${basename(TEMPLATE_FILE)} ${builderVersion} | embedded ${parsed.length} files`);
