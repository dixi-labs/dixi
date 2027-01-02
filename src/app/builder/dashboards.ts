// dashboards.ts — Dashboard Builder on the server: serves the builder page, stores dashboards and their
// versions, and builds downloads (.json spec, self-contained .html, .csv metric sheet).
// Design: the Dashboard Builder design notes (phase D1).
//
// Storage: <DATA>/dashboards/<id>/index.json + v<N>.json. A version is only created when someone clicks
// «Save version» with a note — never autosaved. Versions are never rewritten; «Make current» only moves a pointer.
// Access (D1): the creator (owner), people in `editors`, and admins. Guests have no access at all.
// D3 turns a dashboard into a report in Reports; sharing to viewers comes with that.

import type { Dict, Req, Res, User } from '../types/core.js';
import fs = require('node:fs');
import path = require('node:path');
import atomic = require('../lib/atomic.js');
import crypto = require('node:crypto');
import charts = require('./charts.js');
import chartlibrary = require('../chart-library/chartlibrary.js');
import LIB = require('../chart-library/library.js');
import LAYOUT = require('./layout.js');               // the places of the blocks
import FILTERS = require('../viz/filters.js');
import DETAIL = require('../query/detail.js');
import STYLE = require('../viz/style.js');             // Format of a chart, Theme of a dashboard
import reportpage = require('../reports/reportpage.js');  // a layout as the «page» block of a report
import branding = require('../system/branding.js');   // the logo, name, icon and bar colours of the app (Settings → Branding)
import liveDemo = require('../demo/livedemo.js');
import { readBody, jsonTo, failed } from '../lib/http-util.js';
import LIC = require('../lib/template-license.js');    // the stamp of a layout somebody bought on usedixi.com/templates

let ctx: any = null;            // { DATA, ROOT, isAdmin, isGuest, findReport, draftReport }
const DIR = () => path.join(ctx.DATA, 'dashboards');
const MAX_BODY = 512 * 1024;
const MAX_BLOCKS = 80;
const MAX_ROW = 20000;          // the lowest row a block may start at: 80 of the highest blocks, one under another
const MAX_PER_OWNER = 200;
/** Blocks without a format, and without a metric to name. */
const LAYOUT_ONLY = ['note', 'header', 'filter', 'detail'];
const MAX_VERSIONS = 1000;
// usedixi.com only: the address of its public template pages («/templates/»), on the same origin. The Builder then loads
// their script, which adds «Use this template» and «Share as a template». Unset (every customer): nothing is loaded.
const TEMPLATES_URL = /^\/[a-z0-9/-]+\/$/i.test(String(process.env.DIXI_TEMPLATES_URL || '')) ? process.env.DIXI_TEMPLATES_URL : undefined;
const STATIC: Dict = { 'index.html': 'text/html; charset=utf-8', 'builder.js': 'application/javascript; charset=utf-8',
  'builder.css': 'text/css; charset=utf-8', 'charts.js': 'application/javascript; charset=utf-8',
  'layout.js': 'application/javascript; charset=utf-8', 'format.client.js': 'application/javascript; charset=utf-8', 'detail.client.js': 'application/javascript; charset=utf-8',
  'theme.client.js': 'application/javascript; charset=utf-8' };

function init(c: any) { ctx = c; fs.mkdirSync(DIR(), { recursive: true }); }

const mail = (u: any) => String((u && u.email) || '').trim().toLowerCase();
const esc = (s: any) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' } as Dict<string>)[c]);
const okId = (id: string) => /^d[a-f0-9]{8}$/.test(String(id || ''));

function readJson(f: any, fb: any) { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return fb; } }
/** Write via a temp file + rename, so a crash mid-write never leaves half a JSON file. */
const writeJson = (f: any, v: any) => atomic.writeFile(f, JSON.stringify(v, null, 1));
const idxFile = (id: string) => path.join(DIR(), id, 'index.json');
const verFile = (id: string, n: any) => path.join(DIR(), id, `v${n}.json`);
function index(id: string) { return okId(id) ? readJson(idxFile(id), null) : null; }
/** Every dashboard on disk, deleted ones included (they keep their folder and code: a delete is reversible). */
function allIncl() {
  let ids: string[] = [];
  try { ids = fs.readdirSync(DIR()).filter(okId); } catch { /* none yet */ }
  return ids.map(index).filter(Boolean);
}
/** Dashboards in use. A deleted one (archived) is invisible everywhere — list, open, download, MCP — until restored. */
function all() { return allIncl().filter((x) => !x.archived); }
const canSee = (u: any, d: Dict) => !!d && (ctx.isAdmin(u) || d.owner === mail(u) || (d.editors || []).includes(mail(u)));
const canPin = (u: any, d: Dict) => !!d && (ctx.isAdmin(u) || d.owner === mail(u));

/** The place of a block, x and y: both or neither. → { x, y }, {} or { error }, which says what to do. */
function placeOf(b: Dict, w: number, name: string): Dict {
  const none = (v: any) => v === undefined || v === null, whole = (v: any, most: number) => Number.isInteger(v) && v >= 0 && v <= most;
  if (none(b.x) && none(b.y)) return {};
  if (none(b.x) || none(b.y)) return { error: `${name} has ${none(b.x) ? 'y but no x' : 'x but no y'}. Enter both, or leave both out.` };
  if (!whole(b.x, 11)) return { error: `${name}: x is the first column of the block. Enter a whole number from 0 to 11.` };
  if (!whole(b.y, MAX_ROW)) return { error: `${name}: y is the row where the block starts (one row is ${LAYOUT.ROW} px). Enter a whole number from 0 to ${MAX_ROW}.` };
  if (b.x + w > 12) return { error: `${name} does not fit into the 12 columns: x is ${b.x} and the width is ${w}. Enter a smaller x or a smaller width.` };
  return { x: b.x, y: b.y };
}
/** Validate and normalise a spec from the browser or an import. Returns { spec } or { error }. */
function clean(sp: Dict) {
  if (!sp || typeof sp !== 'object' || !Array.isArray(sp.blocks)) return { error: 'Not a dashboard file.' };
  if (sp.blocks.length > MAX_BLOCKS) return { error: `A dashboard can hold at most ${MAX_BLOCKS} charts.` };
  const str = (v: any, n: number | undefined) => String(v == null ? '' : v).slice(0, n);
  let blocks: any[] = []; const pages = FILTERS.pages(sp.pages);
  for (const b of sp.blocks) {
    if (!b || !(charts.byId as Dict)[b.chart]) return { error: `Unknown chart type: ${str(b && b.chart, 40)}` };
    const m = b.meta && typeof b.meta === 'object' ? b.meta : {};
    blocks.push({
      id: /^[A-Za-z0-9_-]{1,40}$/.test(String(b.id || '')) ? String(b.id) : 'b' + crypto.randomBytes(4).toString('hex'),
      chart: b.chart, title: str(b.title, 120),
      w: Math.max(1, Math.min(12, Math.round(+b.w || 6))),
      h: Math.max(80, Math.min(920, Math.round((+b.h || 280) / 8) * 8)),
      meta: { metric: str(m.metric, 500), by: str(m.by, 300), filter: str(m.filter, 500), format: str(m.format, 120), note: str(m.note, 2000) },
    });
    // A block added from Explore carries its view (model + shelves + filters): the data it will show once blocks get
    // data (v4, A3). Kept as given, small, never executed here.
    if (b.view && typeof b.view === 'object' && !Array.isArray(b.view) && typeof b.view.model === 'string' && JSON.stringify(b.view).length <= 20000) blocks[blocks.length - 1].view = b.view;
    // What a reader can do with the page (viz/filters.ts): the field of a filter, the page of a block, a chart outside the filters.
    const o = blocks[blocks.length - 1], f = b.chart === 'filter' && FILTERS.clean(b.filter);
    if (f) o.filter = f;
    // A detail table: a model, and the columns of it that readers see (query/detail.ts).
    const rows = b.chart === 'detail' && o.view && DETAIL.clean(b.detail);
    if (rows) { o.detail = rows; o.view = { model: b.view.model, modelName: str(b.view.modelName, 120) }; } else if (b.chart === 'detail') delete o.view;
    if (pages.length && b.page !== undefined) o.page = FILTERS.pageOf(b, pages.length);
    if (b.nofilter === true && o.view) o.nofilter = true;
    const name = `"${o.title.slice(0, 60) || (charts.byId as Dict)[b.chart].label}"`, at = placeOf(b, o.w, name);
    if (at.error) return { error: at.error as string };
    Object.assign(o, at);
    if (b.style && !LAYOUT_ONLY.includes(b.chart)) {        // a text, a header and a filter have nothing to format
      const st = typeof b.style === 'object' ? Object.assign({}, b.style) : b.style; delete st.kept;     // the mark of forReader() is not a format
      try { const s = STYLE.clean(st); if (s) o.style = s; } catch (e) { return { error: `${name}: ${e.message}` }; }
    }
  }
  let theme; try { theme = STYLE.cleanTheme(sp.theme); } catch (e) { return { error: e.message as string }; }
  // One block has a place: all get one, and no two overlap. None has: the blocks fill the rows in their order, and nothing is added.
  if (blocks.some(LAYOUT.placed)) blocks = LAYOUT.reading(LAYOUT.seatPages(blocks, pages.length));
  const license = LIC.verify(sp.license);                  // a stamp that somebody wrote or changed by hand is not kept
  return { spec: Object.assign({ format: 'dixi-dashboard', version: 1, name: str(sp.name, 120) }, license ? { license } : {}, pages.length ? { pages } : {}, theme ? { theme } : {}, { blocks }) };
}
/** The dashboard as this person may read it. A highlight names a value of a live chart, so it is data: whoever sees only some rows of
 *  the model, or none, gets the chart without it. «kept» says that there is one, and which chart it belongs to (a copy has another id). */
function forReader(user: User, sp: Dict) {
  const hide = (b: Dict) => b.view && b.style && b.style.highlight !== undefined && !(ctx.seesAll && ctx.seesAll(user, b.view.model));
  if (!sp.blocks.some(hide)) return sp;
  return Object.assign({}, sp, { blocks: sp.blocks.map((b: Dict) => {
    if (!hide(b)) return b;
    const style = Object.assign({}, b.style, { kept: b.id }); delete style.highlight;
    return Object.assign({}, b, { style });
  }) });
}
/** The highlight of one chart of a dashboard this person may open, for the server alone: explore/models.ts hands it out with an answer
 *  that has the value in its rows. of: { dashboard, version, chart }, as the page asks. */
function highlightOf(user: User, of: any, model: string): string | undefined {
  const d = of && index(String(of.dashboard || '')); if (!d || d.archived || !canSee(user, d) || !Number.isInteger(of.version)) return undefined;
  const b = (readJson(verFile(d.id, of.version), null) || { blocks: [] }).blocks.find((x: Dict) => x.id === of.chart);
  return b && b.view && b.view.model === model && b.style ? b.style.highlight : undefined;
}
/** …and what they save: a highlight they were not shown stays as it is in the newest version that has this chart, unless they chose another one. */
function keepHidden(spec: any, d: Dict | null) {
  const kept = (b: any) => b && b.view && b.style && typeof b.style.kept === 'string' && b.style.highlight === undefined;
  if (!d || !spec || !Array.isArray(spec.blocks) || !spec.blocks.some(kept)) return spec;
  const want = new Set<string>(spec.blocks.filter(kept).map((b: Dict) => b.style.kept)), had = new Map<string, Dict>();
  for (let i = d.versions.length - 1; i >= 0 && had.size < want.size; i--) {
    for (const b of (readJson(verFile(d.id, d.versions[i].n), null) || { blocks: [] }).blocks) if (want.has(b.id) && !had.has(b.id)) had.set(b.id, b);
  }
  return Object.assign({}, spec, { blocks: spec.blocks.map((b: Dict) => {
    const o = kept(b) && had.get(b.style.kept);
    // Only for the same model: on another one the person may see every row, and would read the value there.
    if (!o || !o.style || o.style.highlight === undefined || !o.view || o.view.model !== b.view.model) return b;
    return Object.assign({}, b, { style: Object.assign({}, b.style, { highlight: o.style.highlight }) });
  }) });
}
// Template library: one JSON file per template in app/builder/templates/ — adding a template = dropping a
// file there (the Dashboard Builder design notes §13). Blocks whose chart type is not in the registry are dropped.
const TEMPLATE_GROUPS = ['Executive', 'Sales', 'Finance', 'Marketing', 'Operations', 'People'];
function templates() {
  const dir = path.join(__dirname, 'templates');
  let fs_: any[] = [];
  try { fs_ = fs.readdirSync(dir).filter((f) => /^[a-z0-9-]+\.json$/.test(f)); } catch { return []; }
  const ds = fs_.map((f) => readJson(path.join(dir, f), null)).filter((t) => t && Array.isArray(t.blocks))
    .map((t) => Object.assign({}, t, { blocks: t.blocks.filter((b: Dict) => (charts.byId as Dict)[b.chart]) }));
  const rankOf = (g: string) => { const i = TEMPLATE_GROUPS.indexOf(g); return i < 0 ? 99 : i; };
  return ds.sort((a, b) => rankOf(a.group) - rankOf(b.group) || String(a.label).localeCompare(String(b.label)));
}
const missing = (sp: any) => sp.blocks.filter((b: Dict) => !LAYOUT_ONLY.includes(b.chart) && !b.meta.metric).length;

/* ── codes, version status, report link (13.12.2026) ───────────────────────
 * Every dashboard gets a code people can say out loud: DB-0001, DB-0002… (own series, never reused, so it cannot
 * clash with report codes A001…). A version is DB-0012-v3. Each version carries a status:
 *   draft  — saved in Dixi, nothing more
 *   sent   — handed to AI to build (Build with AI, the «For AI» download, or an AI reading it through MCP)
 *   built  — a report was built from it; `report` holds that report's code, and the version links to it.
 * Status only moves forward by itself (draft → sent); people may set it back. */
const STATUS = ['draft', 'sent', 'built'];
const CODE_RE = /^DB-\d{4,}$/i;
const codeFile = () => path.join(DIR(), '_codes.json');
function assignCode(d: Dict) {
  if (d.code) return d.code;
  const counter = readJson(codeFile(), { last: 0 });
  // Older dashboards may already hold codes: never hand out one in use.
  const max = allIncl().reduce((m, x) => Math.max(m, x.code ? +String(x.code).slice(3) || 0 : 0), counter.last || 0);
  d.code = 'DB-' + String(max + 1).padStart(4, '0');
  writeJson(codeFile(), { last: max + 1 });
  return d.code;
}
/** Dashboards saved before codes existed get one the first time they are listed, oldest first. */
function needsCodes() {
  const missing = all().filter((d) => !d.code).sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
  for (const d of missing) { assignCode(d); writeJson(idxFile(d.id), d); }
}
/** Find a dashboard by its id (d1a2b3c4d) or its code (DB-0012). */
function findDashboard(key: string | null) {
  const k = String(key || '').trim();
  if (okId(k)) { const d = index(k); return d && !d.archived ? d : null; }
  if (CODE_RE.test(k)) { needsCodes(); return all().find((d) => String(d.code).toUpperCase() === k.toUpperCase()) || null; }
  return null;
}
const versionLabel = (d: Dict, n: any) => `${d.code || d.id}-v${n}`;
function publicVersion(d: any, v: Dict) {
  return Object.assign({}, v, { label: versionLabel(d, v.n), status: STATUS.includes(v.status) ? v.status : 'draft' });
}
/** Set a version's status. `report` (a report code) is required for «built». Returns an error string or null. */
function setStatus(user: User, d: Dict, n: number, status: string, report?: any) {
  const v = d.versions.find((x: Dict) => x.n === n);
  if (!v) return `No version ${n}.`;
  if (!STATUS.includes(status)) return 'Status must be draft, sent or built.';
  if (status === 'built') {
    const r = ctx.findReport ? ctx.findReport(user, report) : null;
    if (!r) return report ? `Report "${String(report).slice(0, 40)}" does not exist or you do not have access.` : 'Select the report built from this version.';
    v.report = r.code; v.reportId = r.id; v.reportTitle = r.title;
  } else if (status === 'draft') { delete v.report; delete v.reportId; delete v.reportTitle; }
  v.status = status; v.statusAt = Date.now(); v.statusBy = mail(user);
  d.updatedAt = Date.now();
  writeJson(idxFile(d.id), d);
  return null;
}
/** draft → sent, automatically, when a version is handed to AI. Never moves a «built» version back. */
function markSentToAi(user: User, d: Dict, n: any) {
  const v = d.versions.find((x: Dict) => x.n === n);
  if (v && (!v.status || v.status === 'draft')) setStatus(user, d, n, 'sent');
}
/** Save a new version (UI and MCP). Returns { error } or { d, n }. */
/** stay: the version people see now stays the current one (an update of a bought layout, bought.ts). */
function saveVersion(user: User, key: any, spec: any, note: string, stay?: boolean) {
  note = String(note || '').trim().slice(0, 200);
  if (!note) return { error: 'Enter a change note.' };
  const seen = key ? findDashboard(key) : null, c = clean(keepHidden(spec, canSee(user, seen) ? seen : null));
  if (c.error) return { error: c.error };
  if (!c.spec!.blocks.length) return { error: 'Add at least one chart before saving.' };
  const who = mail(user), now = Date.now();
  let d;
  if (key) {
    d = findDashboard(key);
    if (!canSee(user, d)) return { error: 'Dashboard not found, or you cannot edit it.' };
    if (d.versions.length >= MAX_VERSIONS) return { error: `This dashboard already has ${MAX_VERSIONS} versions.` };
  } else {
    if (all().filter((x) => x.owner === who).length >= MAX_PER_OWNER) return { error: `You already own ${MAX_PER_OWNER} dashboards.` };
    needsCodes();                   // older dashboards without a code get theirs first, so codes follow creation order
    let id; do { id = 'd' + crypto.randomBytes(4).toString('hex'); } while (fs.existsSync(path.join(DIR(), id)));
    d = { id, name: '', owner: who, editors: [] as any[], createdAt: now, current: 0, versions: [] as any[] };
    assignCode(d);
  }
  // A bought layout stays licensed through its versions, also when whoever writes the next one (an AI, a form) leaves the stamp out.
  if (!c.spec!.license && d.current) { const was = LIC.verify((readJson(verFile(d.id, d.current), null) || {} as Dict).license); if (was) c.spec = Object.assign({}, c.spec, { license: was }); }
  const n = (d.versions.length ? d.versions[d.versions.length - 1].n : 0) + 1;
  writeJson(verFile(d.id, n), c.spec);
  d.name = c.spec!.name || d.name || 'Untitled dashboard';
  d.versions.push({ n, at: now, by: who, note, blocks: c.spec!.blocks.length, missing: missing(c.spec), status: 'draft' });
  if (!stay || !d.current) d.current = n;            // a new version becomes current; «Make current» can roll back
  d.updatedAt = now;
  if (!d.code) { needsCodes(); assignCode(d); }
  writeJson(idxFile(d.id), d);
  console.log(`[dash] ${who} saved ${d.code} v${n} (${c.spec!.blocks.length} charts)`);
  return { d, n };
}

/* ── «For AI» brief: one Markdown file any AI can build the report from ─────────────── */
function aiMd(d: Dict, v: Dict, sp: Dict) {
  const cat = charts.catalog();
  const chartIds = [...new Set<any>(sp.blocks.map((b: Dict) => b.chart))];
  const missing = sp.blocks.filter((b: Dict) => !LAYOUT_ONLY.includes(b.chart) && !b.meta.metric);
  const L: any[] = [];
  L.push(`# ${versionLabel(d, v.n)} — ${sp.name || d.name || 'Dashboard'}`, '');
  L.push(`Dashboard **${d.code}**, version **${v.n}** (saved by ${v.by} on ${new Date(v.at).toISOString().slice(0, 10)}: “${v.note}”).`);
  if (sp.license) L.push(`It started from a template that was bought for one organisation. Keep this line at the end of the report, in a note: «${LIC.line(sp.license)}».`);
  L.push('Build a Dixi report from this layout: the SQL queries and a spec.json that declares these charts. Dixi draws the page: no HTML.', '');
  L.push('## Charts', '');
  const pages = FILTERS.pages(sp.pages);
  const blocks = LAYOUT.told(sp.blocks, pages.length), put = blocks.length > 0 && blocks.every(LAYOUT.placed);
  if (put) L.push('In reading order. Each block says where it stands on the 12 columns and how far from the top of its page. '
    + 'The declared page below fills rows from left to right instead: keep the order.', '');
  if (pages.length) L.push(`${pages.length} pages: ${pages.join(' · ')}. A block without a page below is on every page.`, '');
  blocks.forEach((b: Dict, i: number) => {
    const t = (charts.byId as Dict)[b.chart], at = pages.length ? FILTERS.pageOf(b, pages.length) : 0;
    const where = put ? `, columns ${b.x + 1}–${b.x + b.w}, ${b.y * LAYOUT.ROW}px from the top` : '';
    L.push(`${i + 1}. **${b.title || '(no title)'}** — ${t ? t.label : b.chart} (\`${b.chart}\`), width ${b.w}/12, height ${b.h}px${where}${at ? `, page "${pages[at - 1]}"` : ''}`);
    if (b.filter) L.push(`   - readers choose ${b.filter.kind === 'period' ? 'a period' : 'values'} of: ${b.filter.on.map((x: Dict) => `${x.col} (${x.modelName || x.model})`).join(', ')}`);
    if (b.detail) L.push(`   - rows of ${b.view.modelName || b.view.model}: ${b.detail.cols.join(', ')}. Dixi asks the source when a reader filters. Only «Make report draft» in Dashboard Builder can make this table: leave it out of the package and say so.`);
    const m = b.meta || {};
    if (m.metric) L.push(`   - metric: ${m.metric}`);
    if (m.by) L.push(`   - broken down by: ${m.by}`);
    if (m.filter) L.push(`   - filter: ${m.filter}`);
    if (m.format) L.push(`   - format: ${m.format}`);
    if (m.note) L.push(`   - note: ${m.note}`);
    const s = Object.assign({}, b.style); delete s.kept; if (Object.keys(s).length) L.push(`   - look, set in the Builder: ${JSON.stringify(s)}`);
  });
  if (sp.theme) L.push('', `Theme of the dashboard: ${JSON.stringify(sp.theme)}. The block below has it too${sp.theme.text ? ', except the size of the text: say so' : ''}.`);
  if (blocks.some((b: Dict) => b.style)) L.push('', 'A look says how the chart was formatted: the value that stands out, a reference line, labels, legend, numbers, axis and main color. '
    + 'A declared page formats its charts by itself: say which of these wishes it cannot follow.');
  L.push('');
  if (missing.length) {
    L.push('## Ask the user first', '', 'These charts have no metric yet. Ask which metric each one shows, or whether to keep it without one — do not guess:', '');
    missing.forEach((b: Dict) => L.push(`- «${b.title || b.chart}» (${(charts.byId as Dict)[b.chart] ? (charts.byId as Dict)[b.chart].label : b.chart})`));
    L.push('');
  }
  L.push('## Chart types used', '');
  cat.filter((c) => chartIds.includes(c.id)).forEach((c) => L.push(`- \`${c.id}\` ${c.label}: use when ${c.useWhen}${c.avoidWhen ? ` Alternative: ${c.avoidWhen}` : ''}`));
  L.push('', '## Dixi report package', '',
    '- `spec.json`: `{ "title", "queries": [ { "label", "connection", "file": "queries/<label>.sql" } ], "period", "model", "page" }`',
    '- `queries/*.sql`: one SELECT / WITH statement each. Placeholders: {{run_date}} {{month_start}} {{prev_month_start}} {{year_start}}.',
    '- `page` in `spec.json`: which chart shows which metric. Start from the block below and replace every `<…>` by a metric id of `model.metrics`, a column or a query label.', '',
    '```json', JSON.stringify(reportpage.fromLayout(sp), null, 1), '```', '', '```text', reportpage.GUIDE, '```', '',
    '- Through MCP (Dixi connector): `get_authoring_guide` explains the format; a new or changed report is proposed, a person activates it.',
    '- When the report exists, mark this version as built: `set_dashboard_status` with the report code, or Versions → «Mark built» in the builder.', '');
  L.push('## Spec (JSON)', '', '```json', JSON.stringify(sp, null, 1), '```', '');
  return L.join('\n');
}

/* ── downloads ─────────────────────────────────────────────────────────── */
function csvOf(sp: Dict) {
  const q = (s: any) => `"${String(s == null ? '' : s).replace(/"/g, '""')}"`;
  const rows = [['#', 'Title', 'Chart type', 'Metric', 'Broken down by', 'Filter', 'Format', 'Note', 'Width (/12)', 'Height (px)']];
  LAYOUT.told(sp.blocks, FILTERS.pages(sp.pages).length)
    .forEach((b: Dict, i: number) => rows.push([i + 1, b.title, (charts.byId as Dict)[b.chart].label, b.meta.metric, b.meta.by, b.meta.filter, b.meta.format, b.meta.note, b.w, b.h]));
  return '﻿' + rows.map((r) => r.map(q).join(',')).join('\r\n') + '\r\n';
}
/** One self-contained HTML file: chart library and its sample rows + spec + a small viewer. Opens offline, mails fine. */
function htmlOf(sp: Dict, foot: any) {
  const skin = STYLE.skin(sp.theme, branding.brand()), lib = chartlibrary.kit(false) + '\n' + fs.readFileSync(path.join(__dirname, 'charts.js'), 'utf8')
    + '\n' + fs.readFileSync(path.join(__dirname, 'layout.js'), 'utf8');
  const css = fs.readFileSync(path.join(__dirname, 'builder.css'), 'utf8');
  const inJson = (v: any) => JSON.stringify(v).replace(/</g, '\\u003c'), data = inJson(sp);
  // Blocks with places stand on the page they belong to: two pages in one grid would lie on top of each other. Without places all follow one another.
  const pages = sp.blocks.every(LAYOUT.placed) ? FILTERS.pages(sp.pages) : [];
  const on = sp.blocks.map((b: Dict) => (pages.length ? FILTERS.pageOf(b, pages.length) : 0));
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(sp.name || 'Dashboard')}</title><style>html{-webkit-text-size-adjust:100%;text-size-adjust:100%}${css}
.hdr{padding:18px 20px 4px}.hdr h1{margin:0;font-size:20px;color:var(--dx-ink,#16123F)}.foot{padding:14px 20px 24px;font-size:12px;color:var(--dx-muted,#7a849c)}
.blk .ttl{display:block;padding:3px 6px}.blk .info{cursor:help}${pages.length ? FILTERS.CSS : ''}${STYLE.sheet(skin)}</style></head>
<body class="view${skin && skin.ground ? ' look' : ''}"${skin ? ` style="${esc(skin.css)}"` : ''}><div class="hdr"><h1>${esc(sp.name || 'Dashboard')}</h1></div><main>${pages.length ? '<div id="tabs" class="dxt" role="tablist" aria-label="Pages"></div>' : ''}<div id="grid" class="grid"></div></main>
<div class="foot">${esc(foot)} · Sample values. Layout and metric notes are real. Made with Dixi.</div>
<script>${lib}</script><script>
(function(){var C=window.DixiCharts,L=window.DixiLayout,S=${data},N=${inJson(pages)},P=${inJson(on)}${skin ? `,K=${inJson(skin)}` : ''},page=1,on=[],
g=document.getElementById('grid'),tabs=document.getElementById('tabs');
function show(){on=L.reading(S.blocks.filter(function(b,i){return !P[i]||P[i]===page;}));
g.innerHTML=on.map(function(b){var d=C.describe(b);
return '<section class="blk"><div class="hd"><span class="ttl">'+C.esc(b.title||'')+'</span>'+(d?'<span class="info has" title="'+C.esc(d)+'">ⓘ</span>':'')
+'</div><div class="bd" data-i="'+S.blocks.indexOf(b)+'"></div></section>';}).join('');
if(tabs)tabs.innerHTML=N.map(function(n,i){var me=i+1===page;
return '<button type="button" role="tab" data-page="'+(i+1)+'" aria-selected="'+me+'" tabindex="'+(me?0:-1)+'">'+C.esc(n)+'</button>';}).join('');}
function paint(){var f=L.fit(L.shut(on),g.clientWidth);Object.assign(g.style,L.grid(f));
[].forEach.call(g.children,function(el,i){Object.assign(el.style,L.css(f.blocks[i]));});
[].forEach.call(g.querySelectorAll('.bd[data-i]'),function(el){el.innerHTML=C.renderBlock(S.blocks[+el.dataset.i],el.clientWidth-20,el.clientHeight-12${skin ? ',K' : ''});});}
function open(n){page=n;show();paint();tabs.querySelector('[aria-selected=true]').focus();}
if(tabs){tabs.onclick=function(e){var b=e.target.closest('[data-page]');if(b)open(+b.dataset.page);};
tabs.onkeydown=function(e){var n=e.key==='ArrowRight'?page%N.length+1:e.key==='ArrowLeft'?(page+N.length-2)%N.length+1:0;if(n){e.preventDefault();open(n);}};}
show();paint();var t;window.addEventListener('resize',function(){clearTimeout(t);t=setTimeout(paint,120);});})();
</script></body></html>`;
}

/* ── HTTP ─────────────────────────────────────────────────────────────── */

/** Returns true when the request was handled. */
function api(req: Req, res: Res, url: URL, user: User) {
  const p = url.pathname;
  if (!(p === '/builder' || p.startsWith('/builder/') || p.startsWith('/_dash/'))) return false;
  const json = jsonTo(res);
  // Live demo: a guest opens the Builder and builds freely — the work stays in their browser (draft in localStorage).
  // Nothing is stored for them: the list is empty and every other /_dash/ call is refused here, on the server.
  if (ctx.isGuest && ctx.isGuest(user)) {
    if (req.method === 'GET' && p === '/_dash/list') return json(200, { dashboards: [] as any[], deleted: 0, guest: true, templatesUrl: TEMPLATES_URL }), true;
    if (p.startsWith('/_dash/')) return json(403, { error: 'Live demo: saving is available in your own installation of Dixi. The draft is stored in this browser.' }), true;
    if (req.method !== 'GET') { res.writeHead(403, { 'content-type': 'text/plain; charset=utf-8' }); res.end('Read-only demo.'); return true; }
  }

  // ── the page and its static files ──
  if (req.method === 'GET' && p === '/builder') { res.writeHead(301, { location: 'builder/' }); res.end(); return true; }
  if (req.method === 'GET' && p.startsWith('/builder/')) {
    const f = p.slice('/builder/'.length) || 'index.html';
    if (f === 'templates.json') return json(200, { templates: templates() }), true;
    if (!STATIC[f]) { res.writeHead(404, { 'content-type': 'text/plain' }); res.end('not found'); return true; }
    res.writeHead(200, { 'content-type': STATIC[f], 'cache-control': 'no-cache' });
    const pageFile = fs.readFileSync(path.join(__dirname, f), f === 'index.html' ? 'utf8' : undefined);
    const values: Dict = { LOGO: branding.logoHtml, NAME: branding.name, ICON: branding.faviconTag, BRAND: () => esc(branding.brand()), BAR: branding.builderCss };
    res.end(f === 'index.html' ? String(pageFile).replace(/<!--(LOGO|NAME|ICON|BRAND|BAR)-->|\/\*(BAR)\*\//g, (m: any, a: any, b: any) => values[a || b]()) : pageFile);
    return true;
  }

  // ── read ──
  if (req.method === 'GET' && p === '/_dash/list') {
    needsCodes();
    const ds = all().filter((d) => canSee(user, d)).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    json(200, { dashboards: ds.map((d) => {
      const v = d.versions.find((x: Dict) => x.n === d.current) || {};
      return { id: d.id, code: d.code, name: d.name, owner: d.owner, current: d.current, versions: d.versions.length, updatedAt: d.updatedAt,
        status: STATUS.includes(v.status) ? v.status : 'draft', report: v.report || '', reportId: d.reportId || '', canDelete: canPin(user, d) };
    }), deleted: allIncl().filter((d) => d.archived && canPin(user, d)).length, templatesUrl: TEMPLATES_URL,
      guest: liveDemo.ON || undefined });          // the Builder of the live demo keeps its drafts in the browser
    return true;
  }
  // Deleted dashboards this person may restore (owner or admin), newest delete first.
  if (req.method === 'GET' && p === '/_dash/deleted') {
    const ds = allIncl().filter((d) => d.archived && canPin(user, d)).sort((a, b) => (b.deletedAt || 0) - (a.deletedAt || 0));
    json(200, { dashboards: ds.map((d) => ({ id: d.id, code: d.code, name: d.name, owner: d.owner, versions: d.versions.length,
      deletedAt: d.deletedAt, deletedBy: d.deletedBy })) });
    return true;
  }
  if (req.method === 'GET' && p === '/_dash/get') {
    const d = findDashboard(url.searchParams.get('id'));
    if (!canSee(user, d)) return json(404, { error: 'Dashboard not found, or you do not have access.' }), true;
    if (!d.code) { assignCode(d); writeJson(idxFile(d.id), d); }
    const n = +url.searchParams.get('n')! || d.current;
    const sp = readJson(verFile(d.id, n), null);
    if (!sp) return json(404, { error: `This dashboard has no version ${n}.` }), true;
    json(200, { dashboard: { id: d.id, code: d.code, name: d.name, owner: d.owner, current: d.current }, n, spec: forReader(user, sp),
      versions: d.versions.map((v: any) => publicVersion(d, v)), canEdit: canSee(user, d), canPin: canPin(user, d) });
    return true;
  }
  if (req.method === 'GET' && p === '/_dash/download') {
    const d = findDashboard(url.searchParams.get('id'));
    if (!canSee(user, d)) return json(404, { error: 'Dashboard not found, or you do not have access.' }), true;
    const n = +url.searchParams.get('n')! || d.current;
    const raw = readJson(verFile(d.id, n), null), sp = raw && forReader(user, raw);
    const v = d.versions.find((x: Dict) => x.n === n);
    if (!sp || !v) return json(404, { error: `This dashboard has no version ${n}.` }), true;
    if (url.searchParams.get('as') === 'ai') {
      markSentToAi(user, d, n);
      res.writeHead(200, { 'content-type': 'text/markdown; charset=utf-8', 'content-disposition': `attachment; filename="${versionLabel(d, n)}-${slug(d.name)}-for-ai.md"` });
      res.end(aiMd(d, v, sp));
      return true;
    }
    sendFile(res, url.searchParams.get('as'), sp, `${d.code || ''} ${d.name || 'Dashboard'} · version ${n} · saved by ${v.by} on ${new Date(v.at).toISOString().slice(0, 10)}`.trim(), `${versionLabel(d, n)}-${slug(d.name)}`);
    return true;
  }

  // ── write ──
  if (req.method === 'POST' && p === '/_dash/render') {
    readBody(req, MAX_BODY).then((b) => {
      const c = clean(b && b.spec);
      if (c.error) return json(400, { error: c.error });
      sendFile(res, url.searchParams.get('as'), c.spec, `${c.spec!.name || 'Dashboard'} · unsaved draft · ${new Date().toISOString().slice(0, 10)}`, `${slug(c.spec!.name)}-draft`);
    }).catch(failed(json));
    return true;
  }
  if (req.method === 'POST' && p === '/_dash/save') {
    readBody(req, MAX_BODY).then((b) => {
      if (!b) return json(400, { error: 'Invalid request (too large or not JSON).' });
      const r = saveVersion(user, b.id, b.spec, b.note);
      if (r.error) return json(/already/.test(r.error) ? 409 : /not found/.test(r.error) ? 404 : 400, { error: r.error });
      json(200, { ok: true, id: r.d.id, code: r.d.code, n: r.n, current: r.d.current });
    }).catch(failed(json));
    return true;
  }
  // Version status: draft / sent (to AI) / built (+ the report built from it).
  if (req.method === 'POST' && p === '/_dash/status') {
    readBody(req, MAX_BODY).then((b) => {
      const d = findDashboard(b && b.id);
      if (!canSee(user, d)) return json(404, { error: 'Dashboard not found.' });
      const problem = setStatus(user, d, +b.n, String(b.status || ''), b.report);
      if (problem) return json(400, { error: problem });
      json(200, { ok: true, version: publicVersion(d, d.versions.find((x: Dict) => x.n === +b.n)) });
    }).catch(failed(json));
    return true;
  }
  // Delete = move to Deleted (soft): the folder, versions and code stay, the code is never handed out again, and the
  // owner or an admin can restore it. Only the owner or an admin may delete; editors may not.
  if (req.method === 'POST' && (p === '/_dash/delete' || p === '/_dash/restore')) {
    readBody(req, MAX_BODY).then((b) => {
      const k = String((b && b.id) || '');
      const d = okId(k) ? index(k) : CODE_RE.test(k) ? allIncl().find((x) => String(x.code).toUpperCase() === k.toUpperCase()) : null;
      const isDelete = p === '/_dash/delete';
      if (!d || (isDelete ? d.archived : !d.archived) || !(canSee(user, d) || canPin(user, d))) return json(404, { error: 'Dashboard not found.' });
      if (!canPin(user, d)) return json(403, { error: isDelete ? 'Only the owner or an admin can delete this dashboard.' : 'Only the owner or an admin can restore this dashboard.' });
      if (isDelete) { d.archived = true; d.deletedAt = Date.now(); d.deletedBy = mail(user); }
      else { delete d.archived; delete d.deletedAt; delete d.deletedBy; d.updatedAt = Date.now(); }
      writeJson(idxFile(d.id), d);
      console.log(`[dashboards] ${mail(user)} ${isDelete ? 'deleted' : 'restored'} ${d.code || d.id} «${d.name || ''}»`);
      json(200, { ok: true, id: d.id, code: d.code });
    }).catch(failed(json));
    return true;
  }
  // «Make report draft» (v4, A3): charts built from models → a report package in Library › Drafts, no AI needed.
  // The version remembers the draft; «Mark built» stays for reports made another way.
  if (req.method === 'POST' && p === '/_dash/draft') {
    readBody(req, MAX_BODY).then(async (b) => {
      const d = findDashboard(b && b.id);
      if (!canSee(user, d)) return json(404, { error: 'Dashboard not found.' });
      const n = +b.n || d.current;
      const sp = readJson(verFile(d.id, n), null), v = d.versions.find((x: Dict) => x.n === n);
      if (!sp || !v) return json(404, { error: `This dashboard has no version ${n}.` });
      if (!ctx.draftReport) return json(501, { error: 'Report drafts are not available on this server.' });
      try {
        const r = await ctx.draftReport(user, d, n, sp);
        const cur = index(d.id) || d, vv = cur.versions.find((x: Dict) => x.n === n);
        cur.reportId = r.report;
        if (vv) vv.draft = { report: r.report, preview: r.preview, pkg: r.version, at: Date.now(), by: mail(user) };
        cur.updatedAt = Date.now();
        writeJson(idxFile(d.id), cur);
        console.log(`[dash] ${mail(user)} made a report draft of ${d.code} v${n} → ${r.report} ${r.version}`);
        json(200, Object.assign({ ok: true }, r));
      } catch (e) {
        if (e && e.user) return json(422, { error: e.message });
        console.log(`[dash] report draft of ${d.code} v${n} failed: ${e && e.stack}`);
        json(500, { error: String((e && e.message) || e).slice(0, 400) });
      }
    }).catch(failed(json));
    return true;
  }
  if (req.method === 'POST' && p === '/_dash/pin') {
    readBody(req, MAX_BODY).then((b) => {
      const d = findDashboard(b && b.id);
      if (!canSee(user, d)) return json(404, { error: 'Dashboard not found.' });
      if (!canPin(user, d)) return json(403, { error: 'Only the owner can change the current version.' });
      const n = +b.n;
      if (!d.versions.some((v: Dict) => v.n === n)) return json(404, { error: `No version ${n}.` });
      d.current = n; d.updatedAt = Date.now();
      writeJson(idxFile(d.id), d);
      json(200, { ok: true, current: n });
    }).catch(failed(json));
    return true;
  }
  json(404, { error: 'not found' });
  return true;
}
const slug = (s: string) => (String(s || 'dashboard').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'dashboard').slice(0, 60);
function sendFile(res: Res, as: string | null, sp: any, foot: string, base: string) {
  if (as === 'html') {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'content-disposition': `attachment; filename="${base}.html"` });
    return res.end(sp.license ? LIC.stampHtml(htmlOf(sp, foot), sp.license) : htmlOf(sp, foot));
  }
  if (as === 'csv') {
    res.writeHead(200, { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="${base}-metrics.csv"` });
    return res.end(csvOf(sp));
  }
  res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'content-disposition': `attachment; filename="${base}.json"` });
  res.end(JSON.stringify(sp, null, 2));
}

/* ── for MCP (mcp.js): AI picks templates and charts, reads and saves versions ──────────────
 * Same permissions as the builder page: a person reaches only dashboards they own or edit (admins: all).
 * Errors are thrown with .tool = true so mcp.js returns the message to the AI as is. */
const fail = (m: string | undefined) => { const e = new Error(m); e.tool = true; return e; };
const lower = (s: string) => String(s || '').toLowerCase();
function mcpTemplates(a: Dict) {
  const q = lower(a && a.query), g = lower(a && a.group);
  return { templates: templates().filter((t) => (!g || lower(t.group) === g)
    && (!q || [t.id, t.label, t.group, t.description, t.useWhen, (t.keywords || []).join(' '), (t.questions || []).join(' ')].some((x) => lower(x).includes(q))))
    .map((t) => ({ id: t.id, label: t.label, group: t.group, audience: t.audience, description: t.description, useWhen: t.useWhen,
      questions: t.questions || [], charts: t.blocks.length })), groups: TEMPLATE_GROUPS };
}
function mcpTemplate(a: Dict) {
  const t = templates().find((x) => x.id === String(a && a.id || ''));
  if (!t) throw fail(`No template «${String(a && a.id || '').slice(0, 40)}». Call list_templates for the ids.`);
  return { template: t, howTo: 'Adapt name, titles and metric notes to the user, then save_version without "dashboard" to create a new dashboard from it.' };
}
/** The charts of Dixi for an AI: a list to choose from, or with "id" everything about one (chart-library/library.ts). */
function mcpCharts(a: Dict) {
  const id = String((a && a.id) || '').slice(0, 60);
  if (id) {
    const one = LIB.ofChart(id), c = one && LIB.card(one.id);
    if (!c) throw fail(`No chart «${id}». Call search_charts with "query" or "group" for the ids.`);
    return { chart: c, how: 'Declared page (spec.json "page"): copy "block", then replace the metric ids, the columns ("by", "split", …) and "query" by those of the report; example_rows shows what the query has to return. '
      + 'Dashboard layout (save_version): "chart" is dashboard_builder_chart, the metric and the breakdown go into "meta". The metrics and rows here are samples: never use them as numbers.' };
  }
  const group = String((a && a.group) || ''), found = LIB.catalog(a && a.query, group), layout = charts.catalog().filter((c) => c.group === 'Layout' && (!a || (!a.query && !group)));
  if (group && !LIB.GROUPS.some((g) => lower(g) === lower(group).trim())) throw fail(`No group «${group.slice(0, 40)}». Groups: ${LIB.GROUPS.join(', ')}.`);
  return { charts: found, layout_blocks: layout.length ? layout.map((c) => ({ id: c.id, use_when: c.useWhen })) : undefined, total: LIB.ENTRIES.length, groups: LIB.GROUPS,
    rules: 'Start from the question, not from the picture. Trend over 6+ periods: line. Against last year: line-last-year. Many groups or long names: hbar. 2 to 6 parts of a whole: donut; more parts: treemap. '
      + 'Against a target: bullet, for one number gauge. Why a total moved: bridge. Exact values: table. Spread of a value: histogram; between groups: box or violin. The same chart for each region or team: add "facet" to its block (hbar-facet). An average, a trend, a target range or an event over a chart: "layers" (line-layers). 3D only when somebody asks for it. Then call search_charts with "id" for the data it needs and a block to start from.' };
}
function mcpList(user: User) {
  needsCodes();
  return { dashboards: all().filter((d) => canSee(user, d)).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)).map((d) => ({
    code: d.code, name: d.name, owner: d.owner, current: d.current, versions: d.versions.length, updatedAt: new Date(d.updatedAt || d.createdAt).toISOString(),
    latest: d.versions.length ? publicVersion(d, d.versions[d.versions.length - 1]) : null })) };
}
function mcpGet(user: User, a: Dict) {
  const d = findDashboard(a && a.dashboard);
  if (!canSee(user, d)) throw fail('Dashboard not found, or this person cannot open it. Use list_dashboards for codes (DB-0001…).');
  const n = Number(a.version) || d.current;
  const raw = readJson(verFile(d.id, n), null), sp = raw && forReader(user, raw);
  const v = d.versions.find((x: Dict) => x.n === n);
  if (!sp || !v) throw fail(`${d.code} has no version ${n}.`);
  if (a.for_build) markSentToAi(user, d, n);
  return { dashboard: d.code, name: d.name, version: publicVersion(d, d.versions.find((x: Dict) => x.n === n)), current: d.current,
    versions: d.versions.map((x: any) => publicVersion(d, x)), spec: sp, ...(a.for_build ? { page: reportpage.fromLayout(sp) } : {}),
    missingMetric: sp.blocks.filter((b: Dict) => !LAYOUT_ONLY.includes(b.chart) && !b.meta.metric).map((b: Dict) => b.title || b.chart) };
}
function mcpSave(user: User, a: Dict) {
  const r = saveVersion(user, a && a.dashboard, a && a.spec, a && a.note);
  if (r.error) throw fail(r.error);
  return { ok: true, dashboard: r.d.code, version: versionLabel(r.d, r.n), status: 'draft',
    open: 'builder/?id=' + r.d.id, note: 'Saved as a new version. The person can open it in Tools → Dashboard Builder.' };
}
function mcpStatus(user: User, a: Dict) {
  const d = findDashboard(a && a.dashboard);
  if (!canSee(user, d)) throw fail('Dashboard not found, or this person cannot open it.');
  const problem = setStatus(user, d, Number(a.version) || d.current, String(a.status || ''), a.report);
  if (problem) throw fail(problem);
  return { ok: true, version: publicVersion(d, d.versions.find((x: Dict) => x.n === (Number(a.version) || d.current))) };
}

export = { init, api, saveVersion, find: findDashboard, highlightOf, catalog: charts.catalog, templates, clean,
  mcp: { templates: mcpTemplates, template: mcpTemplate, charts: mcpCharts, list: mcpList, get: mcpGet, save: mcpSave, status: mcpStatus } };
