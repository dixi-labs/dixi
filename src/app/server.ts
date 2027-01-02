// Dixi — report publishing server.
// Runs the author's report package AS IS (queries/*.mjs → JSON → builder → report.html) with a read-only
// SPN, then serves the built report.html. Does not change report logic.
//
// Env:
//   DIXI_IDENTITY_KEY          key that verifies the viewer's identity (dixi-auth.js generates it on every start)
//   DATABRICKS_HOST            adb-….azuredatabricks.net
//   DBX_WAREHOUSE_ID           SQL warehouse (decides where the cost is charged)
//   DATABRICKS_CLIENT_ID / DATABRICKS_CLIENT_SECRET   read-only SPN
//   HTTPS_PROXY                outbound proxy (if the server only reaches the internet through a proxy)
//   REBUILD_AT                 daily rebuild time in Vietnam time, "HH:MM" (default 09:30)
//   ADMIN_EMAILS               emails allowed to press "Rebuild" (comma-separated)
//   DIXI_DEV=1                 local test run: skip signature verification

import type { Dict, Req, Res, User } from './types/core.js';
import http = require('node:http');
import crypto = require('node:crypto');
import fs = require('node:fs');
import path = require('node:path');
// `node --import <path>`: a Windows path «C:\…» reads as a URL with scheme «c:» (ERR_UNSUPPORTED_ESM_URL_SCHEME).
// A file:// URL works on every OS.
import urlModule = require('node:url');
const PRELOAD = urlModule.pathToFileURL(path.join(__dirname, 'preload.mjs')).href;
import cockpit = require('./cockpit.js');   // cockpit UI + data periods / package versions / permissions
import signin = require('./access/signin.js');
import queryspec = require('./reports/queryspec.js');
import deck = require('./deck/deck.js');         // PPTX export: receives images from the builder → python-pptx assembles them
import dbx = require('./datasources/dbx.js');           // talks to Databricks from the main process (volume write-permission probe)
import datamodel = require('./reports/datamodel.js'); // reads «what data the report contains» (data model)
import i18n = require('./system/dixi-i18n.js');         // UI translation: en · vi · ja · ko · zh (12.12.2026)
import telegram = require('./delivery/telegram.js');     // sends reports to Telegram on a schedule (12.12.2026)
import connectors = require('./datasources/connectors.js'); // data connections: Databricks, BigQuery, Google Sheets, URL (12.12.2026)
import explore = require('./explore/explore.js');
import models = require('./explore/models.js');
import analyses = require('./explore/analyses.js');   // saved analyses of Explore: views under a name, shared, with versions
import bought = require('./builder/bought.js');            // a template somebody bought on usedixi.com/templates, brought in by an admin
import dashReport = require('./builder/dash-report.js');   // dashboard → report package (Make report draft)
import exportx = require('./reports/exportx.js');
import areamaps = require('./explore/areamaps.js');    // Settings → Maps: the areas of filled maps in Explore
import branding = require('./system/branding.js');    // Settings → Branding: app name, organization, colour, logo, favicon
import extensions = require('./extensions.js'); // optional extension modules (DIXI_EXTENSIONS, docs/extensions.md)
import email = require('./delivery/email.js');          // e-mail a report on a schedule or after each refresh (customer's own SMTP)      // «Download data (Excel)»: the datasets embedded in the file the person may open       // Explore data: browse a connection's tables, filter / group / count yourself (15.12.2026)
import mcp = require('./ai/mcp.js');               // MCP server for Claude, personal tokens (the MCP design notes, P1)
import chartlibrary = require('./chart-library/chartlibrary.js');   // the charts of Dixi, to choose from
import gitpush = require('./reports/gitpush.js');       // reports kept in git: what the command dixi.mjs sends and asks
import oauth = require('./access/oauth.js');           // OAuth 2.1 for MCP connectors on claude.ai (P2)
import sharelinks = require('./delivery/sharelinks.js'); // share links /s/<token> with expiry, revocable (12.12.2026)
import detail = require('./query/detail.js');
import askpool = require('./datasources/askpool.js');
import rows = require('./reports/rows.js');              // the rows of a detail table, asked of the source
import rls = require('./access/rls.js');               // row-level security: each viewer gets a file with only their rows (the row-level security design notes)
import scopes = require('./access/scopes.js');         // row-level security for all reports: one table of who sees which rows, for every report and model (the RLS scope table design notes)
import live = require('./reports/live.js');             // «direct» queries: refresh from the source when the report is opened (the DirectQuery / Live design notes)
import appspec = require('./reports/appspec.js');
import reportpage = require('./reports/reportpage.js');    // a page declared in spec.json («page»), drawn by Dixi
import reportmodel = require('./reports/reportmodel.js');  // what the numbers of a report mean (spec.json «model»)
import reportchecks = require('./reports/reportchecks.js'); // are the numbers still right: repeated rows, totals that differ, closed months that moved
import draftreview = require('./reports/draftreview.js');   // before Publish: what a draft changes, which numbers move, who approves
import sources = require('./reports/sources.js');       // the Data tab of a report: tables, joins, SQL, definitions (the report data model design notes)
import datasets = require('./datasources/datasets.js');
import children = require('./lib/children.js');       // one memory limit for all child processes
import tz = require('./lib/tz.js');                 // the installation's clock
import period = require('./reports/period.js');         // which dates a refresh reads, and what the page says about them
import alerts = require('./delivery/alerts.js');         // a message when a number crosses a limit
import compare = require('./reports/compare.js');       // «Move from another tool»: old numbers against new ones, before Publish
import runlog = require('./reports/runlog.js');         // the numbers of every run, side by side
import backfill = require('./reports/backfill.js');     // many past dates with one request
import help = require('./system/help.js');   // setup guides at help/<name> (docs/customer)
import dashboards = require('./builder/dashboards.js');
import aiChat = require('./ai/ai-chat.js');   // «Build with AI» without a connector: brief to copy, answer to paste (/_ai/…)
import claudeKit = require('./ai/claude-kit.js');   // «Build with AI»: /_claude/plugin.zip with this installation's MCP address
import metrics = require('./catalog/metrics.js');       // the catalog of numbers: company definitions and those of each department
import assistant = require('./ai/assistant.js');   // «Ask» beside a report; the AI is called by ai-gateway.js, with the customer's key
import dbt = require('./catalog/dbt.js');               // descriptions, keys and metrics a team already wrote in dbt
import references = require('./catalog/references.js');  // closed numbers the metrics are compared with every night
import handbook = require('./catalog/handbook.js');     // what people know and the data does not say, for the AI they connect
import health = require('./system/health.js');
import backup = require('./system/backup.js');         // nightly tar.gz of the data folder, Settings → Backups
import startup = require('./system/startup.js');       // once the server listens: read the store back, decide what to refresh
import usage = require('./system/usage.js');           // Usage («which reports are used, by whom») + per-report Activity         // Health page: problems + report / connection / Telegram status + alerts // Dashboard Builder: page, versions, downloads (the Dashboard Builder design notes, D1)     // Data entry + Forms: tables filled by upload or form, queried as connection «dixi»

const PORT = Number(process.env.PORT || 8080);
const FRAME_ANCESTORS = String(process.env.DIXI_FRAME_ANCESTORS || '').replace(/[^A-Za-z0-9:/.*\- ]/g, '').trim();
const DEV = process.env.DIXI_DEV === '1';
const IDENTITY_KEY = process.env.DIXI_IDENTITY_KEY || '';
const TS_MAX_SKEW_MS = 5 * 60 * 1000;
const ROOT = __dirname;
// /tmp in the pod is tmpfs — files left there LIVE IN RAM and count against the app's 4 GiB quota
// (measured 18/11/2026 via /_fs: mounts has "none /tmp tmpfs"). Builds are 16–42 MB per period, so
// the default moved to the container's disk layer. Still lost when the pod restarts — that has to
// wait for persistent storage or an external store — but it no longer costs memory.
// To go back to tmpfs: set WORK_DIR=/tmp/dixi in the app's environment variables.
const WORK = process.env.WORK_DIR || '/var/lib/dixi';
const REBUILD_AT = /^\d{2}:\d{2}$/.test(process.env.REBUILD_AT || '') ? process.env.REBUILD_AT : '09:30';
// Environment variable = SUPER ADMIN: fixed, cannot be removed in the UI. This is the escape
// hatch when the admins.json book breaks or someone accidentally removes every admin added later.
const ADMINS = (process.env.ADMIN_EMAILS || '').toLowerCase().split(',').map(s => s.trim()).filter(Boolean);
/** Admins added in the UI — cockpit keeps the book, the server only asks. */
const addedAdmins = () => (cockpit.addedAdminsList ? cockpit.addedAdminsList() : []);
// Anonymous guest of the public page (the proxy sets the user = DIXI_GUEST_USER, e.g. «guest»). A guest is
// NEVER admin and never has more than «view» permission, whatever the admin book / permission book says.
const GUEST = (() => {
  const g = String(process.env.DIXI_GUEST_USER || '').trim().toLowerCase();
  if (!g) return '';
  return g.includes('@') ? g : `${g}@${String(process.env.DIXI_BASIC_DOMAIN || 'local').toLowerCase().replace(/^@/, '')}`;
})();
const isGuest = (u: Dict) => !!GUEST && String((u && u.email) || '').toLowerCase() === GUEST;
const userIsAdmin = (u: Dict) => {
  const e = String((u && u.email) || '').toLowerCase();
  if (isGuest(u)) return false;
  return DEV || ADMINS.includes(e) || addedAdmins().includes(e);
};
// Reports run the package author's JS and show data from external sources. Served on the same domain as the
// admin pages, one script line slipped into a report could call every admin route with the basic auth the browser
// remembers. So /r/ runs in a SANDBOX by default (opaque origin): JS still runs, CSV downloads / opening tabs still work,
// but it cannot read Dixi's cookies / localStorage and every call back to Dixi becomes cross-site (blocked).
// Trusted reports that need localStorage (e.g. tools written by the admin) are listed in DIXI_REPORT_TRUSTED
// (report ids, comma-separated; «*» = turn the sandbox off entirely — not recommended).
const REPORT_TRUSTED = new Set(String(process.env.DIXI_REPORT_TRUSTED || '').toLowerCase().split(',').map((s) => s.trim()).filter(Boolean));
const SANDBOX_CSP = 'sandbox allow-scripts allow-popups allow-popups-to-escape-sandbox allow-downloads allow-forms allow-modals allow-top-navigation-by-user-activation';
// A PREVIEW is always sandboxed, even for a trusted report: it holds an unreviewed package (possibly proposed
// through MCP by an editor), and the admin who opens it to review must not run its scripts on Dixi's origin.
/** Not trusted, or with a detail table: that one asks for rows through the page around its frame (lib/rowsbridge.ts), trusted or not. */
const canSandbox = (id: string) => /-preview$/.test(String(id)) || (!REPORT_TRUSTED.has('*') && !REPORT_TRUSTED.has(String(id))) || detail.has(cockpit.specOf(id));
const isTrusted = (id: string) => REPORT_TRUSTED.has('*') || REPORT_TRUSTED.has(String(id).replace(/-preview$/, ''));
const QUERY_TIMEOUT_MS = Number(process.env.QUERY_TIMEOUT_MIN || 60) * 60000;
const BUILD_TIMEOUT_MS = 30 * 60000;
const HEAP_MB = Number(process.env.CHILD_HEAP_MB || 800);
const REPORTS = JSON.parse(fs.readFileSync(path.join(ROOT, 'reports.json'), 'utf8'));   // [{id, dir, title}]

// Hash of the running file tree. A build step once missed files with the same path + size as the previous
// build (this app's image contained another app's reports.json, 17/11/2026) → after deploying, compare this hash with the build machine.
function treeHash() {
  const files: Dict = {};
  // node_modules is left out: package-lock.json, which is in the hash, names every version. Reading its thousands of files held the start up.
  const walk = (d: any) => { for (const n of fs.readdirSync(d).sort()) { if (n === 'node_modules') continue; const f = path.join(d, n); const st = fs.statSync(f);
    if (st.isDirectory()) walk(f); else files[path.relative(ROOT, f).split(path.sep).join('/')] = crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex'); } };
  walk(ROOT);
  const combined = crypto.createHash('sha256').update(Object.keys(files).sort().map(k => `${k}:${files[k]}\n`).join('')).digest('hex');
  return { combined, files };
}
const TREE = treeHash();

// ── PREVIEW (17/11/2026): the operator uploads a new report package so the team can review it before pushing it to the cockpit.
// The package arrives via the API (POST _preview, with a signed identity); the app re-checks the caller + every file,
// writes to the temp disk, renames views per renames.json, then builds it into a report `<id>-preview` NEXT TO the official one.
// The sandbox disk is temporary: when the pod restarts the preview is lost and must be uploaded again.
const RENAMES = fs.existsSync(path.join(ROOT, 'renames.json')) ? JSON.parse(fs.readFileSync(path.join(ROOT, 'renames.json'), 'utf8')) : {};
const PKG_PATH_RE = /^(?:spec\.json|queries\/[A-Za-z0-9._-]+\.(?:mjs|md|sql)|builder\/[A-Za-z0-9._-]+\.(?:mjs|html)|vendor\/[A-Za-z0-9._-]+\.(?:js|css))$/;
const PREVIEW_MAX_FILES = 30, PREVIEW_MAX_FILE = 5 * 1024 * 1024, PREVIEW_MAX_TOTAL = 25 * 1024 * 1024;
const previewId = (id: string) => `${id}-preview`;
function applyRenames(text: any) {
  let out = text;
  for (const [from, to] of Object.entries<any>(RENAMES)) out = out.replace(new RegExp(`\\b${from.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'g'), to);
  return out;
}
/** Validate ONE `queries` entry of spec.json. Three forms (the last two added 12.12.2026):
 *    { label, file: 'queries/x.mjs', connection? }   package code; connection (if any) goes into DIXI_CONN
 *    { label, file: 'queries/x.sql', connection }    plain SQL — dixi-query.mjs runs it
 *    { label, connection, range | path }             Google Sheets / URL, no file needed
 *  The connection does NOT have to exist when the package is uploaded: an admin can upload the package first and declare the connection later.
 *  A missing connection makes the build fail with an error naming the connection. */
function queryError(q: Dict, seen: any) {
  if (!q || !/^[a-z0-9_-]{1,20}$/i.test(String(q.label || ''))) return 'spec.json: each query needs a short label (a–z, 0–9, _ -, max 20).';
  const own = queryspec.refused(q); if (own) return own;
  if (q.connection !== undefined && !/^[a-z0-9][a-z0-9-]{1,39}$/.test(String(q.connection))) return `spec.json: connection "${String(q.connection).slice(0, 40)}" is not valid.`;
  if (typeof q.file === 'string') {
    if (!/^queries\/[A-Za-z0-9._-]+\.(mjs|sql)$/.test(q.file) || !seen.has(q.file)) return `spec.json: query ${q.label} must point to a queries/*.mjs or queries/*.sql file in the package.`;
    if (q.file.endsWith('.sql') && !q.connection) return `spec.json: query ${q.label} is a .sql file and must declare "connection".`;
    return null;
  }
  if (q.connection && (q.range !== undefined || q.path !== undefined)) return null;
  return `spec.json: query ${q.label} needs "file", or "connection" with "range" (Google Sheets, Excel) / "path" (URL).`;
}

/** Which reports use connection `id` — reads the spec.json of each report's ACTIVE package. */
function reportsUsingConnection(id: string) {
  const out: any[] = [];
  for (const r of REPORTS) {
    if (r.external || !r.dir) continue;
    try {
      const pkg = cockpit.activePkgDir(r) || (path.isAbsolute(r.dir) ? r.dir : path.join(ROOT, r.dir));
      const spec = JSON.parse(fs.readFileSync(path.join(pkg, 'spec.json'), 'utf8').replace(/^\uFEFF/, ''));
      if ((spec.queries || []).concat(Object.values(spec.detail || {})).some((q: Dict) => q && q.connection === id)) out.push(r.id);
    } catch (e) { /* package not on disk yet */ }
  }
  return out;
}

/** The same list for people: a report and its draft are one entry, with the title (only the ID when this person may not open it). */
function reportsOnConnection(id: string, user: User) {
  const out = new Map();
  for (const x of reportsUsingConnection(id)) {
    const baseId = x.replace(/-preview$/, ''), draft = x !== baseId, known = out.get(baseId);
    if (known) { if (!draft) Object.assign(known, { id: x, draft: false }); continue; }
    const r = REPORTS.find((y: Dict) => y.id === baseId) || REPORTS.find((y: Dict) => y.id === x);
    out.set(baseId, { id: x, draft, title: !user || cockpit.canView(user, baseId) ? String(cockpit.titleOf(baseId) || (r && r.title) || baseId) : baseId });
  }
  return [...out.values()];
}

/** Validate a preview package; returns an error string or null. This is the APP's fence, independent of any check on the sender's side. */
function checkPackage(files: Dict) {
  if (!Array.isArray(files) || files.length === 0) return 'Empty package.';
  if (files.length > PREVIEW_MAX_FILES) return `Package over ${PREVIEW_MAX_FILES} files.`;
  let total = 0; const seen = new Set<any>();
  for (const f of files) {
    if (!f || typeof f.path !== 'string' || typeof f.content !== 'string') return 'Invalid file.';
    if (!PKG_PATH_RE.test(f.path)) return `File not allowed: ${f.path.slice(0, 80)}. Allowed: spec.json, queries/*.mjs|.md|.sql, builder/*.mjs|.html, vendor/*.js|.css.`;
    if (seen.has(f.path)) return `Duplicate file: ${f.path}`;
    seen.add(f.path);
    const n = Buffer.byteLength(f.content); total += n;
    if (n > PREVIEW_MAX_FILE) return `File over 5 MB: ${f.path}`;
  }
  if (total > PREVIEW_MAX_TOTAL) return 'Package over 25 MB.';
  const specF = files.find(f => f.path === 'spec.json');
  if (!specF) return 'Missing spec.json.';
  let spec;
  try { spec = JSON.parse(specF.content.replace(/^\uFEFF/, '')); } catch { return 'spec.json is not valid JSON.'; }
  if ((spec.engine || 'node') !== 'node') return 'Only packages with engine "node" are supported.';
  const lookError = appspec.check(spec, files);
  if (lookError) return lookError;
  for (const q of spec.queries) { const problem = queryError(q, seen) || live.checkQuery(q); if (problem) return problem; }
  const rlsError = rls.checkSpec(spec) || detail.check(spec, seen);
  if (rlsError) return rlsError;
  const periodError = period.check(spec, (file: any) => (files.find((f) => f.path === file) || {} as Dict).content);
  if (periodError) return periodError;
  const logError = runlog.check(spec);
  if (logError) return logError;
  const modelError = reportmodel.check(spec, (files.find((f) => /^builder\/[^/]+\.html$/.test(f.path)) || {} as Dict).content);
  if (modelError) return modelError;
  const pageError = reportpage.check(spec);
  if (pageError) return pageError;
  // `page` declared → Dixi draws it (reportpage.js) and the package has no HTML of its own.
  // No `builder` declared and no builder/*.html → use the app's default builder (dixi-builder/):
  // table + filter + CSV download for each query. Enough for reports with only spec.json + .sql files.
  const builderFiles = files.filter(f => /^builder\/[^/]+\.html$/.test(f.path)).length;
  if (reportpage.has(spec) && builderFiles) return 'Declare the page in spec.json ("page") or send a builder/*.html file, not both.';
  if (!(builderFiles === 1 || (builderFiles === 0 && !spec.builder))) return 'The package must contain exactly one builder/*.html file. To use the default page, omit "builder" in spec.json.';
  return null;
}

const esc = (s: any) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' } as Dict<string>)[c]);
// Names say «vn» for history: this is the clock of the installation (tz.js, DIXI_TZ), Vietnam unless set otherwise.
const vnNow = () => new Date(tz.toLocal(Date.now()));                       // read with the getUTC* functions
const vnDate = () => vnNow().toISOString().slice(0, 10);
const vnStamp = (ms: number) => (ms ? tz.text(ms).slice(0, 16).replace('T', ' ') : '');

// ── identity (same as bc-kpi-nv1) ────────────────────────────────────────────
function verifyUser(req: Req) {
  if (DEV) return { email: 'dev@local', name: 'Dev', sub: 'dev' };
  const payload = req.headers['x-dixi-user'];
  const sig = req.headers['x-dixi-sig'];
  if (!payload || !sig || !IDENTITY_KEY) return null;
  const expected = crypto.createHmac('sha256', IDENTITY_KEY).update(String(payload)).digest('base64url');
  const a = Buffer.from(String(sig));
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  let u;
  try { u = JSON.parse(Buffer.from(String(payload), 'base64url').toString()); } catch { return null; }
  if (typeof u.ts !== 'number' || Math.abs(Date.now() - u.ts) > TS_MAX_SKEW_MS) return null;
  if (!u.email) return null;
  return u;
}

// ── per-report state ─────────────────────────────────────────────────────────
const state: Dict = {};
const newState = () => ({ phase: 'chua-dung', step: '', log: [] as any[], builtAt: 0, builtFor: '', bytes: 0, startedAt: 0, error: '', lastTryDate: '' });
for (const r of REPORTS) state[r.id] = newState();
// The official build of a report = the currently selected data period (cockpit-core/periods.js keeps periods in WORK/<id>/periods).
const htmlPath = (id: string) => cockpit.activePath(id);
const findReport = (id: string) => REPORTS.find((r: Dict) => r.id === id);
function note(id: string, line: string) {
  const s = state[id];                             // gone when a draft was published, or a report deleted, while something still worked on it
  if (s) {
    s.log.push(`[${vnStamp(Date.now()).slice(11)}] ${line}`);
    if (s.log.length > 60) s.log.splice(0, s.log.length - 60);
  }
  console.log(`[${id}] ${line}`);
}

// Refreshing reports: builds.js runs one, build-queue.js decides which starts when.
import builds = require('./reports/builds.js');
const {
    HEAP_CEILING, heapOf, childEnv, runOf, procOf, patchReportHtml, buildOne,
} = builds({
    PRELOAD, ROOT, WORK, QUERY_TIMEOUT_MS, BUILD_TIMEOUT_MS, HEAP_MB, vnDate, state, htmlPath, note,
});
import buildQueue = require('./reports/build-queue.js');
const {
    running, newestPeriod, enqueue, stopBuild, building, runsNow, tick, slotsToday, addReportFromStore,
} = buildQueue({
    WORK, REPORTS, vnDate, state, newState, findReport, note, heapOf, runOf, procOf, buildOne,
});

// ── SERVING log (different from the build log) ───────────────────────────────
// Is a slow report open caused by missing compression or by CPU? The build log cannot answer that, and the
// pod log cannot be read from outside. So every serve writes one line: encoding (gzip or
// raw), 200 or 304, the actual byte count and the time until sending finished.
// Does NOT record the request body, auth headers or cookies.
// The book lives in the cockpit (`usage.json`, see the "Report open log" block) and NOT in an
// in-RAM array here — a RAM array is wiped on every deployment. This function name is kept
// as a thin layer so callers do not have to change.
const BOOT_AT = Date.now();
/** The report file `user` may open for period `ky` (empty = the published one), following the same rules as /r/:
 *  row-level security gives a scoped viewer a file holding only their rows; no kept data = null (never the full file). */
async function fileForUser(user: User, id: string, period: any) {
  period = cockpit.resolveKey(id, period || '') || period;
  const f = cockpit.resolvePath(id, period);
  if (!f) return null;
  if (!rls.isOn(id)) return f;
  const scope = rls.scopeFor(user, id.replace(/-preview$/, ''));
  if (!scope) return f;
  return rls.view(id, period || cockpit.activePeriod(id) || '', scope);
}

// ── HTTP ─────────────────────────────────────────────────────────────────────
const PHASE = { 'chua-dung': 'Not refreshed', 'cho-dung': 'Queued', 'dang-dung': 'Refreshing', 'san-sang': 'Ready', 'loi': 'Error' };

function page(title: string, body: string, refresh: number) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${refresh ? `<meta http-equiv="refresh" content="${refresh}">` : ''}<title>${esc(title)}</title>${branding.faviconTag()}<script src="_i18n.js"></script>
<style>html{-webkit-text-size-adjust:100%;text-size-adjust:100%}body{font-family:system-ui,'Segoe UI',sans-serif;margin:0;background:#f5f7fb;color:#16233b}main{max-width:860px;margin:0 auto;padding:28px 16px}h1{font-size:20px;margin:0 0 4px}p.sub{color:#5b6b85;margin:0 0 20px;font-size:14px}
.card{background:#fff;border:1px solid #dfe5ef;border-radius:10px;padding:16px 18px;margin-bottom:12px}.card h2{font-size:16px;margin:0 0 6px}.meta{font-size:13px;color:#5b6b85;margin:2px 0}
a.btn,button{display:inline-block;background:${branding.color() || '#123e8c'};color:${branding.ink(branding.color() || '#123e8c')};border:0;border-radius:7px;padding:8px 14px;font-size:14px;text-decoration:none;cursor:pointer;margin:10px 8px 0 0}button.ghost{background:#fff;color:${branding.color() || '#123e8c'};border:1px solid ${branding.color() || '#123e8c'}}
.err{color:#b42318}pre{background:#0f1b33;color:#d7e3ff;font-size:12px;padding:10px;border-radius:8px;overflow:auto;max-height:260px}form{display:inline}</style></head><body><main>${body}</main></body></html>`;
}
let healthSeen = { at: 0, n: 0 };                      // the badge on System → Health, see healthCount below
// cockpit.js needs WORK to exist: the version book, permissions and the data-period store live there.
fs.mkdirSync(WORK, { recursive: true });
cockpit.init({
  createSampleTable: (...a: Parameters<typeof datasets.createSampleTable>) => datasets.createSampleTable(...a),   // Getting started → sample table…
  createSampleModel: (user: User, model: Dict) => models.createOnce(user, model),                                                   // …and the model Explore opens it with
  ROOT, WORK, REPORTS, state, PHASE, esc, vnDate, vnStamp, REBUILD_AT, ADMINS, building, BOOT_AT, live,
  isAdmin: userIsAdmin, isGuest: isGuest, slotsToday: (id: string) => slotsToday(id), runlog, backfill, pinned: (id: string) => sharelinks.pinned(id),
  mailsOf: (id: string) => email.countOf(id), revokeTokens: (email: string, by: string) => mcp.book.revokePerson(email, by),
  notifyMail: (to: any, message: any) => { email.notify(to, message).catch((e) => console.log('[email] notice:', e.message)); },
  // Which extra tools (Data entry, builder, catalog) this person sees in the menu — datasets.js decides.
  // The Builder for the guest too (live demo): they build in the browser; dashboards.js refuses every save of a guest.
  tools: (u: any) => Object.assign({}, datasets.tools(u), { builder: true, metrics: metrics.mayRead(u) }),
  // Problems on the Health page, shown as a badge on the menu item (admins only). Never throws.
  // Kept for 5 seconds: every admin page asks again every 10, and the board looks at every report.
  healthCount: () => {
    if (Date.now() - healthSeen.at < 5000) return healthSeen.n;
    let n = 0;
    try { n = health.board().issues.length; } catch (e) { /* 0 */ }
    healthSeen = { at: Date.now(), n };
    return n;
  },
  // Access → History: what the book of share links and the table of row rules know of their own changes.
  reportName: (id: string) => cockpit.titleOf(id) || (REPORTS.find((r: Dict) => r.id === id) || {} as Dict).title || '', shareHistory: () => sharelinks.history(), rowHistory: () => scopes.history(),
  enqueue, stopBuild, runsNow, note, newState, findReport, rls, sources, metrics, compare, assistant, review: draftreview, checks: reportchecks,
  addFromStore: (e: any) => addReportFromStore(e),   // Trash → Restore of an app-built report
  // External reports added/removed at runtime, not via reports.json and without redeploying.
  addExternal: (id: string, title: any) => {
    if (state[id]) return;
    REPORTS.push({ id, title, external: true });
    state[id] = newState();
    fs.mkdirSync(path.join(WORK, id), { recursive: true });
    console.log(`[app] added external report: ${id}`);
  },
  removeExternal: (id: string) => {
    const i = REPORTS.findIndex((r: Dict) => r.id === id && r.external);
    if (i >= 0) REPORTS.splice(i, 1);
    delete state[id];
    console.log(`[app] removed external report: ${id}`);
  },
  // Storage hooks: the cockpit does not know what Databricks is, it only calls these functions when the period store
  // or the books change. Without DBX_STORE they are no-ops.
  storeOn: () => dbx.enabled(),          // with an external store, both configuration and builds are durable
  // Reuse exactly the /_preview fence for packages uploaded from the browser — one rule set, one place to fix.
  checkPackage, applyRenames, PREVIEW_MAX_TOTAL,
  /** Build a preview from a validated package: returns the preview id. */
  previewFromPkg: (baseId: string, title: any, pkgDir: any, meta: Dict, heapMb: any) => {
    const pid = previewId(baseId);
    const i = REPORTS.findIndex((r: Dict) => r.id === pid);
    // heapMb = the level the package declares in spec.json (cockpit.receivePackage already enforces the cap) — without it the preview
    // always runs at CHILD_HEAP_MB, and heavy packages could never be test-built (08.12.2026).
    const rep = Object.assign({ id: pid, dir: pkgDir, title: `${title}`, preview: meta }, heapMb ? { heapMb } : {});
    if (i >= 0) REPORTS[i] = rep; else REPORTS.push(rep);
    state[pid] = newState();
    // Clean up the old preview of this same id: leftover old periods get carried over by mistake on Activate.
    fs.rmSync(path.join(WORK, pid), { recursive: true, force: true });
    fs.mkdirSync(path.join(WORK, pid), { recursive: true });
    note(pid, `${meta.by} uploaded a package (${meta.files} files${meta.version ? ', ' + meta.version : ''})`);
    enqueue(pid, { by: meta.by || '' });
    return pid;
  },
  /** Drop an existing preview. */
  /** Change the display name in the running list (the titles.json book keeps the durable copy). */
  setTitle: (id: string, title: any) => {
    for (const r of REPORTS) if (r.id === id || r.id === previewId(id)) r.title = title;
  },
  dropPreview: (baseId: string) => {
    const pid = previewId(baseId);
    const i = REPORTS.findIndex((r: Dict) => r.id === pid && r.preview);
    if (i >= 0) REPORTS.splice(i, 1);
    delete state[pid];
    try { fs.rmSync(path.join(WORK, pid), { recursive: true, force: true }); } catch (e) { /* ignore */ }
  },
  /** App-BUILT report, added at runtime (the book lives in the store, not reports.json). */
  /** A Manual report that now has a code package: converted in place into an app-built report.
   *  Does NOT touch state[id] — that holds activePeriod and the old periods; deleting it would
   *  lose the builds that were uploaded by hand before. */
  upgradeExternal: (id: string, title: any, pkgDir: any, heapMb: any) => {
    const r = REPORTS.find((x: Dict) => x.id === id);
    if (!r || !r.external) return false;
    delete r.external;
    r.dir = pkgDir; r.tuKho = true;
    if (title) r.title = title;
    if (heapMb) r.heapMb = heapMb; else delete r.heapMb;
    fs.mkdirSync(path.join(WORK, id), { recursive: true });
    console.log(`[app] upgraded ${id} from a hand-uploaded report to an app-built report ← ${pkgDir}`);
    return true;
  },
  /** Remove an app-built report that was added at runtime (reports declared in reports.json cannot be removed). */
  removeReportFromStore: (id: string) => {
    const i = REPORTS.findIndex((x: Dict) => x.id === id && x.tuKho);
    if (i < 0) return false;
    REPORTS.splice(i, 1);
    delete state[id];
    console.log(`[app] removed app-built report: ${id}`);
    return true;
  },
  /** Activate a new package for an EXISTING report: the package's heap level must apply to the running report right away,
   *  otherwise it only sits in the book and takes effect only at the next restart (08.12.2026). */
  setPackageHeap: (id: string, heapMb: any) => {
    const r = REPORTS.find((x: Dict) => x.id === id);
    if (!r) return;
    if (heapMb) r.heapMb = heapMb; else delete r.heapMb;
  },
  /** Heap cap currently applied to a report + the app default — for the cockpit to show. */
  heapOf: (id: string) => heapOf(REPORTS.find((x: Dict) => x.id === id)),
  HEAP_MB, HEAP_CEILING,
  addAppReport: (id: string, title: any, pkgDir: any, heapMb: any) => {
    if (state[id]) return false;
    REPORTS.push(Object.assign({ id, title, dir: pkgDir, tuKho: true }, heapMb ? { heapMb } : {}));
    state[id] = newState();
    fs.mkdirSync(path.join(WORK, id), { recursive: true });
    console.log(`[app] added app-built report: ${id} ← ${pkgDir}`);
    return true;
  },
  store: {
    getBook: (title: any) => dbx.getBook(title),  // re-read the book in the store before writing, so nobody else's changes get overwritten
    delPeriod: (id: string, date: any) => { dbx.delPeriod(id, date).catch(() => {}); },
    putBook: (title: any, obj: any) => { dbx.putBook(title, obj).catch(() => {}); },
    delBook: (title: any) => dbx.delBook(title).catch(() => false),
    // Builds uploaded by hand must also be on the volume, otherwise a restart loses them.
    putPeriod: (id: string, date: any, file: any) => {
      dbx.putPeriod(id, date, file)
        .then(() => dbx.putState(id, { activePeriod: state[id].activePeriod, builtAt: state[id].builtAt, builtFor: state[id].builtFor, bytes: state[id].bytes,
          // Hand uploads have no build stats (0); those carried over from a preview do — keep them as is.
          buildSec: state[id].buildSec || 0, dataMb: state[id].dataMb || 0, builtPeakMb: state[id].builtPeakMb || 0 }))
        .catch(() => {});
    },
  },
});
const isAdminUser = userIsAdmin;
connectors.init({ DATA: process.env.DATA_DIR || path.join(WORK, '_data'), ROOT, childEnv, isAdmin: userIsAdmin, usedBy: reportsUsingConnection, reportsOf: reportsOnConnection,
  isGuest: isGuest, listGroups: () => cockpit.listGroups(), inGroup: (gid: any, e: any) => cockpit.inGroupId(gid, e),
  // «editors» (default of DIXI_CONNECTIONS_BY): people who can edit at least one report may add their team's connections.
  isEditor: (u: any) => cockpit.editsAny(u), ownTables: () => datasets.any() });
explore.init({ DATA: process.env.DATA_DIR || path.join(WORK, '_data'), ROOT, childEnv, isAdmin: userIsAdmin, isGuest: isGuest, connectors, models,
  // A report's own data as a source: reports this person can edit, read from the file they may open (RLS included).
  canEdit: (u: any, id: string) => cockpit.canEdit(u, id), fileFor: (u: any, id: string, period: any) => fileForUser(u, id, period), datasets: (f: any) => exportx.datasets(f),
  reports: () => REPORTS.filter((r: Dict) => !r.preview && state[r.id] && cockpit.activePath(r.id)).map((r: Dict) => ({ id: r.id, title: cockpit.titleOf(r.id) || r.title, code: cockpit.codeOf(r.id) })) });
// Models (the Explore design notes, v4): the semantic layer people explore; queries run with Explore's guards.
models.init({ DATA: process.env.DATA_DIR || path.join(WORK, '_data'), isAdmin: userIsAdmin, isGuest: isGuest, connectors, explore: explore.runtime, dbt,
  groups: () => cockpit.listGroups(), inGroup: (gid: any, e: any) => cockpit.inGroupId(gid, e), shared: scopes.shared, scopeDims: () => scopes.dimNames().map((d) => d.name), changed: (id: string) => references.modelChanged(id),
  highlight: (u: any, of: any, model: string) => dashboards.highlightOf(u, of, model) });
analyses.init({ DATA: process.env.DATA_DIR || path.join(WORK, '_data'), isAdmin: userIsAdmin, isGuest: isGuest, models,
  groups: () => cockpit.listGroups().map((g) => ({ id: g.id, name: g.ten || g.id })), inGroup: (gid: any, e: any) => cockpit.inGroupId(gid, e) });
datasets.init({ DATA: process.env.DATA_DIR || path.join(WORK, '_data'), isAdmin: userIsAdmin, isGuest: isGuest,
  groups: () => cockpit.listGroups(), inGroup: (gid: any, email: string) => cockpit.inGroupId(gid, email),
  // Forms → «Save to Google Sheet»: which connections can add rows, and the call that adds them (connectors.js).
  sheetConnections: () => connectors.sheetConnections(), sheetAppend: connectors.sheetAppend,
  // Asked before a column is removed: the reports and models that read it (sources.js).
  usersOf: (code: any, cols: any) => sources.usersOfColumns(code, cols) });
mcp.init({ DATA: process.env.DATA_DIR || path.join(WORK, '_data'), userLeft: signin.left, cockpit, rls, REPORTS, state, isAdmin: userIsAdmin, isGuest: isGuest, isTrusted: isTrusted, note, checkPackage, enqueue, datamodel, dashboards, models, runlog, backfill, sources, metrics, handbook, compare, review: draftreview });
compare.init({ DATA: process.env.DATA_DIR || path.join(WORK, '_data'), cockpit, REPORTS, rls, note, parseFile: datasets.readFile });
oauth.init({ DATA: process.env.DATA_DIR || path.join(WORK, '_data'), mcp, isGuest: isGuest });
runlog.init({ WORK });
reportchecks.init({ WORK, note });
backfill.init({ DATA: process.env.DATA_DIR || path.join(WORK, '_data'), cockpit, state, enqueue, note });
rls.init({ DATA: process.env.DATA_DIR || path.join(WORK, '_data'), ROOT, REPORTS, cockpit, isAdmin: userIsAdmin, childEnv, note,
  reportName: (id: string) => { const r = REPORTS.find((y: Dict) => y.id === id); return r ? cockpit.titleOf(id) || r.title || id : id; },
  heapOf: (id: string) => { const r = REPORTS.find((x: Dict) => x.id === id); return r ? heapOf(r) : undefined; },
  postProcess: (file: any) => { try { patchReportHtml(file); } catch (e) { console.log(`[rls] post-process failed: ${e.message}`); } } });
scopes.init({ DATA: process.env.DATA_DIR || path.join(WORK, '_data'), ROOT, isAdmin: userIsAdmin, connectors, childEnv, datasets, xlsx: exportx.xlsx, lint: models._lintSql,
  groups: () => cockpit.listGroups(), inGroup: (gid: any, e: any) => cockpit.inGroupId(gid, e), domainOk: (e: any) => cockpit.emailOk(e),
  dims: rls.dims, dimOf: rls.dimOf, dimsOf: rls.dimsOf, changed: rls.changed, tryAll: rls.tryAll,
  reportOf: (x: any) => { const t = String(x).trim().toLowerCase(), r = REPORTS.find((y: Dict) => !y.preview && (y.id === t || cockpit.codeOf(y.id).toLowerCase() === t)); return r ? r.id : ''; },
  reportName: (id: string) => { const r = REPORTS.find((y: Dict) => y.id === id); return r ? cockpit.titleOf(id) || r.title || id : id; },
  reportList: () => REPORTS.filter((r: Dict) => !r.preview && rls.dimOf(r.id)).map((r: Dict) => ({ id: r.id, name: cockpit.titleOf(r.id) || r.title || r.id, dimension: rls.dimOf(r.id), dims: rls.dimsOf(r.id) })) });
live.init({ ROOT, WORK, REPORTS, cockpit, rls, datamodel, childEnv, note, vnDate, PRELOAD,
  envFor: (id: string) => connectors.envFor(id), markUsed: connectors.markUsed, workMb: connectors.workMb,
  isBuilding: (id: string, d: any) => running.has(`${id}|${d}`),
  heapOf: (id: string) => { const r = REPORTS.find((x: Dict) => x.id === id); return r ? heapOf(r) : undefined; },
  postProcess: (file: any) => { try { patchReportHtml(file); } catch (e) { console.log(`[live] post-process failed: ${e.message}`); } } });
askpool.init({ ROOT, childEnv, connectors });
rows.init({ WORK, REPORTS, cockpit, rls, connectors, models, explore: explore.runtime, isGuest: isGuest, state, note, today: vnDate });
areamaps.init({ DATA: process.env.DATA_DIR || path.join(WORK, '_data'), isAdmin: userIsAdmin, isGuest: isGuest, models });
children.init(path.join(process.env.DATA_DIR || path.join(WORK, '_data'), 'limits.json'));
branding.init({ DATA: process.env.DATA_DIR || path.join(WORK, '_data'), isAdmin: userIsAdmin });
metrics.init({ DATA: process.env.DATA_DIR || path.join(WORK, '_data'), isAdmin: userIsAdmin, isGuest: isGuest, models, connectors, checks: references, readBody: explore.runtime.readBody,
  canEditAny: (u: any) => cockpit.editsAny(u), canSee: (u: any, id: string) => cockpit.canEdit(u, id),
  reports: () => REPORTS.filter((r: Dict) => !r.preview && !r.external && r.dir).map((r: Dict) => ({ id: r.id, code: cockpit.codeOf(r.id), title: cockpit.titleOf(r.id) || r.title || r.id })), reportView: (id: string) => sources.reportView(id) });
references.init({ DATA: process.env.DATA_DIR || path.join(WORK, '_data'), isAdmin: userIsAdmin, metrics, models, readBody: explore.runtime.readBody });
sources.init({ DATA: process.env.DATA_DIR || path.join(WORK, '_data'), metrics, models, REPORTS, cockpit, connectors, runtime: explore.runtime, rls, isAdmin: userIsAdmin, note, vnDate, dbt,
  pkgDir: (r: any) => cockpit.packageOf(r) });
const mayPublish = (u: any, id: string) => userIsAdmin(u) || (process.env.DIXI_EDITOR_PACKAGES === '1' && cockpit.canEdit(u, id));
draftreview.init({ WORK, ROOT, REPORTS, state, cockpit, sources, rls, childEnv, note, mayPublish });
sharelinks.init({ DATA: process.env.DATA_DIR || path.join(WORK, '_data'), cockpit, rls, live, isAdmin: userIsAdmin, reports: () => REPORTS });
// «Make report draft» (v4, A3): a dashboard whose charts come from models → a report package → Library › Drafts.
dashReport.init({ models, maps: areamaps, connectors, explore: explore.runtime, rls, isAdmin: userIsAdmin, receivePackage: cockpit.receivePackage, codeInUse: cockpit.codeInUse, owns: (u: any, id: string) => cockpit.canOwn(u, id),
  refused: (u: any, id: string) => (mayPublish(u, id) ? '' : isTrusted(id) ? `${id} is a trusted report (runs without the sandbox): only an admin can change its page.` : cockpit.draftRefused(u, id)) });
bought.init({ DATA: process.env.DATA_DIR || path.join(WORK, '_data'), isAdmin: userIsAdmin, dashboards, connectors, receivePackage: cockpit.receivePackage, codeInUse: cockpit.codeInUse, draftRefused: cockpit.draftRefused, known: (id: string) => REPORTS.some((r: Dict) => String(r.id).replace(/-preview$/, '') === id) });
dashboards.init({ DATA: process.env.DATA_DIR || path.join(WORK, '_data'), isAdmin: userIsAdmin, isGuest: isGuest, draftReport: dashReport.draft, seesAll: models.seesAll,
  // «Mark built»: the report a dashboard version became — found by its code (A004) or id, only if this person can open it.
  findReport: (u: any, key: any) => {
    const k = String(key || '').trim().toLowerCase();
    if (!k) return null;
    const r = REPORTS.find((x: Dict) => !x.preview && (x.id === k || String(cockpit.codeOf(x.id)).toLowerCase() === k));
    return r && cockpit.canView(u, r.id) ? { id: r.id, code: cockpit.codeOf(r.id), title: r.title || r.id } : null;
  } });
telegram.init({
  alertsOf: (bot: any) => alerts.usesBot(bot), alertsOfHook: (id: string) => alerts.usesHook(id),
  DATA: process.env.DATA_DIR || path.join(WORK, '_data'), isAdmin: userIsAdmin,
  reports: () => REPORTS.filter((r: Dict) => !r.preview),
  rlsOn: (id: string) => rls.isOn(id),
  filePath: (id: string) => cockpit.activePath(id), periodOf: (id: string) => cockpit.activePeriod(id), isSnap: (id: string) => cockpit.isSnap(id), codeOf: (id: string) => cockpit.codeOf(id),
  titleOf: (id: string) => cockpit.titleOf(id) || ((REPORTS.find((r: Dict) => r.id === id) || {} as Dict).title || ''),
});
usage.init({ cockpit, state, isAdmin: userIsAdmin, reports: () => REPORTS, shareNames: () => sharelinks.names() });
email.init({
  DATA: process.env.DATA_DIR || path.join(WORK, '_data'), isAdmin: userIsAdmin, isGuest: isGuest,
  canEdit: (u: any, id: string) => cockpit.canEdit(u, id), canView: (u: any, id: string) => cockpit.canView(u, id), emailOk: (e: any) => cockpit.emailOk(e), knownTo: (id: string, e: string) => cockpit.grantsOf(id).some((g: Dict) => g.kieu === 'nguoi' && String(g.id).toLowerCase() === e),
  groups: () => cockpit.listGroups(), members: (gid: any) => cockpit.groupEmails(gid),
  exists: (id: string) => !!state[id] && !String(id).endsWith('-preview'), rlsOn: (id: string) => rls.isOn(id),
  filePath: (id: string) => cockpit.activePath(id), periodOf: (id: string) => cockpit.activePeriod(id), isSnap: (id: string) => cockpit.isSnap(id), codeOf: (id: string) => cockpit.codeOf(id),
  titleOf: (id: string) => cockpit.titleOf(id) || ((REPORTS.find((r: Dict) => r.id === id) || {} as Dict).title || ''),
  publicUrl: () => { const g = String(process.env.DIXI_PUBLIC_URL || (process.env.DIXI_DOMAIN ? `https://${process.env.DIXI_DOMAIN}/` : '')).trim(); return g ? g.replace(/\/?$/, '/') : ''; },
  workbook: (f: any) => exportx.workbookFor(f),
});
backup.init({ WORK, isAdmin: userIsAdmin });
claudeKit.init({ isGuest: isGuest, origin: () => mcp.origin() });
dbt.init({ DATA: process.env.DATA_DIR || path.join(WORK, '_data'), isAdmin: userIsAdmin, isGuest: isGuest, metrics, models, connectors, tablesInUse: sources.tablesInUse });
handbook.init({ DATA: process.env.DATA_DIR || path.join(WORK, '_data'), metrics, sources, dbt, today: vnDate, readBody: explore.runtime.readBody });
assistant.init({ DATA: process.env.DATA_DIR || path.join(WORK, '_data'), cockpit, rls, metrics, handbook, fileForUser, isAdmin: userIsAdmin, isGuest: isGuest, note, today: vnDate, look: branding, exists: (id: string) => !!state[id] && !/-preview$/.test(id) });
gitpush.init({ lib: mcp.lib, cockpit, rls, REPORTS, state, review: draftreview, isGuest: isGuest });
aiChat.init({ mcp, dashboards, handbook, isGuest: isGuest, isAdmin: userIsAdmin });
alerts.init({
  DATA: process.env.DATA_DIR || path.join(WORK, '_data'), isAdmin: userIsAdmin, telegram, reports: () => REPORTS.filter((r: Dict) => !r.preview),
  specOf: (id: string) => cockpit.specOf(id), fileOf: (id: string, key: any) => cockpit.resolvePath(id, key), activePeriod: (id: string) => cockpit.activePeriod(id), rlsOn: (id: string) => rls.isOn(id),
  codeOf: (id: string) => cockpit.codeOf(id), titleOf: (id: string) => cockpit.titleOf(id) || ((REPORTS.find((r: Dict) => r.id === id) || {} as Dict).title || id), link: (id: string) => telegram.link(id),
  retryMs: process.env.DIXI_ALERT_RETRY_MS ? process.env.DIXI_ALERT_RETRY_MS.split(',').map(Number) : null,
});
health.init({ alerts, assistant, references, DATA: process.env.DATA_DIR || path.join(WORK, '_data'), isAdmin: userIsAdmin, cockpit, reports: () => REPORTS, state, telegram, connectors, backup, scopes, slots: (id: string) => slotsToday(id), checks: (id: string) => sources.issues(id) });
// An uncaught error in the main process makes Node EXIT and the pod restart — it really
// happened 02.12.2026 (a route threw because of a circular reference in JSON.stringify). Eight reports
// being served must not die because of one broken request: record it, say it loudly, and keep living.
// Write to the book in the store RIGHT AWAY, because there may be no next chance to write.
process.on('uncaughtException', (e) => {
  console.log(`[incident] uncaughtException: ${(e && e.stack) || e}`);
  try { cockpit.logBoot('su-co', `uncaughtException: ${(e && e.message) || e}`); } catch (x) { /* ignore */ }
});
process.on('unhandledRejection', (e: any) => {
  console.log(`[incident] unhandledRejection: ${(e && e.stack) || e}`);
  try { cockpit.logBoot('su-co', `unhandledRejection: ${(e && e.message) || e}`); } catch (x) { /* ignore */ }
});

deck.init({ ROOT, WORK, isAdmin: isAdminUser });
dbx.init({ isAdmin: isAdminUser, note });   // note: so storing/fetching shows up in each report's log

// CSRF protection: admins sign in with basic auth, and the browser attaches basic auth even to form POSTs from
// other websites. Every write request (not GET/HEAD/OPTIONS) must come from Dixi's OWN page:
// Sec-Fetch-Site = same-origin (modern browsers always send it); without it, Origin must match Host.
// Neither present = not a browser (curl, package upload script) → no CSRF risk, let it through.
const METHOD_DOC = new Set(['GET', 'HEAD', 'OPTIONS']);
function sameOrigin(req: Req) {
  const sfs = String(req.headers['sec-fetch-site'] || '').toLowerCase();
  if (sfs) return sfs === 'same-origin' || sfs === 'none';
  const o = req.headers.origin;
  if (!o) return true;
  try { return new URL(o).host === String(req.headers.host || ''); } catch { return false; }
}
// The larger pages: server-routes/, given what they need from here.
import workspace = require('./server-routes/workspace.js');
const workspacePage = workspace({
  userIsAdmin, REPORTS, esc, vnDate, page,
});
import reportModule = require('./server-routes/report.js');
const report = reportModule({
  SANDBOX_CSP, canSandbox, REPORTS, esc, vnStamp, state, note, fileForUser, PHASE, page, slotsToday, isGuest,
});
import previewModule = require('./server-routes/preview.js');
const preview = previewModule({
  WORK, REPORTS, RENAMES, previewId, state, findReport, userIsAdmin,
});
import liveDemo = require('./demo/livedemo.js');
import storeModule = require('./server-routes/store.js');
const store = storeModule({
  WORK, REPORTS, vnStamp, state, newState, note, addReportFromStore, BOOT_AT, isAdminUser,
});

/** An address nobody can read («/f/%FF», «//») or a route that throws: this request gets an answer, and the others are not touched. */
const guarded = (f: (req: Req, res: Res) => any) => (req: Req, res: Res) => {
  try { return f(req, res); } catch (e) {
    const bad = e instanceof URIError || (e as Dict).code === 'ERR_INVALID_URL';
    if (!bad) console.log(`[http] ${req.method} ${String(req.url).split('?')[0].slice(0, 120)}: ${e.stack || e.message}`);
    if (!res.headersSent) { res.writeHead(bad ? 400 : 500, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify({ error: bad ? 'This address is not valid.' : 'Internal error in Dixi.' })); } else res.destroy();
  }
};
const server = http.createServer(guarded((req: Req, res: Res) => {
  const url = new URL(req.url!, 'http://x');
  res.setHeader('x-content-type-options', 'nosniff');
  res.setHeader('referrer-policy', 'same-origin');
  res.setHeader('permissions-policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=()');
  if (!METHOD_DOC.has(req.method!) && !sameOrigin(req)) {
    res.writeHead(403, { 'content-type': 'application/json' });
    return res.end(JSON.stringify({ error: 'Cross-site request blocked.' }));
  }
  // The app declares its own frame-embedding policy: the workspace page (/a/…) embeds reports (/r/…) of THIS app.
  // Some gateways / reverse proxies default to frame-ancestors 'none' for apps that do not declare one, so the report would not show next to the menu.
  // 'self' = only pages on the same domain as the app.
  // Dixi: extra sources allowed to embed are set via DIXI_FRAME_ANCESTORS (space-separated).
  res.setHeader('content-security-policy', `frame-ancestors 'self'${FRAME_ANCESTORS ? ' ' + FRAME_ANCESTORS : ''}; base-uri 'self'; object-src 'none'`);
  if (url.pathname === '/healthz') { res.writeHead(200, { 'content-type': 'text/plain' }); return res.end('ok'); }
  if (url.pathname === '/_dixi/version') {
    res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
    return res.end(JSON.stringify(require('./system/version.js').version()));
  }
  children.person('guest');                                   // until the sign-in is checked below
  // UI translation script (dixi-i18n.js). Public: guest pages and share links use it too. Served at any depth
  // (/_i18n.js, /a/x/_i18n.js, /s/_i18n.js…) so every page can load it with the relative path `_i18n.js`.
  if (req.method === 'GET' && url.pathname.endsWith('/_i18n.js')) return i18n.handle(req, res, '/_i18n.js');
  // Share links: NO sign-in needed — the token itself is the view permission. Must come BEFORE verifyUser.
  if (url.pathname.startsWith('/s/')) return sharelinks.serve(req, res, url);
  // Public form links /f/<token> (datasets.js): the token lets someone ADD a row to one table, nothing else.
  if (url.pathname.startsWith('/f/') && datasets.serveLink(req, res, url)) return;
  // MCP: the Bearer token IS the sign-in, so this must also come BEFORE verifyUser. Every tool re-checks the
  // person's current role on each report (mcp.js) — the token never grants more than the UI would.
  if (url.pathname === '/mcp') return mcp.handle(req, res);
  // OAuth discovery, client registration and the token endpoint are called by Claude's servers, not a signed-in browser.
  if (oauth.handlePublic(req, res, url)) return;
  const feeder = liveDemo.feeder(req, url, GUEST), user = feeder || verifyUser(req);
  if (!user) { res.writeHead(401, { 'content-type': 'text/plain; charset=utf-8' }); return res.end('Not signed in. Open Dixi through its sign-in page.'); }
  children.person(user.email);
  // Live demo (livedemo.ts): the copy refuses every change; the real Dixi sends its guests to the copy.
  if (liveDemo.refuse(req, res, url)) return;
  if (isGuest(user) && !feeder && liveDemo.forward(req, res, url, () => answer(req, res, url, user), (status: number, bytes: number, ms: number) => {
    const id = url.pathname.slice(3);
    if (state[id]) cockpit.logOpen({ luc: new Date().toISOString(), lucVN: vnStamp(Date.now()), id, ky: String(url.searchParams.get('period') || ''), ai: String(user.email), status, encoding: 'demo', bytes, msHeader: ms, msXong: ms });
  })) return;
  if (!isGuest(user)) cockpit.actAs(user);           // «Last signed in»: also for people who only ever open the link of a report
  answer(req, res, url, user);
}));
/** Everything a signed-in person (or the guest) asks for. */
function answer(req: Req, res: Res, url: URL, user: User) {
  // Installed extensions get the request first, for signed-in people only (docs/extensions.md → onRequest). No extension: no-op.
  if (extensions.handleRequest(req, res, { url, user })) return;
  const send = (code: number, type: string, body: string) => { res.writeHead(code, { 'content-type': type, 'cache-control': 'no-store' }); res.end(body); };
  if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '')) return send(200, 'text/html; charset=utf-8', cockpit.page(user));
  if (req.method === 'POST') {
    let st = null;
    try { st = fs.statfsSync(WORK); } catch (e) { /* not readable here: let it try */ }
    const day = health.refuseWhenFull(req.method, url.pathname, st);
    if (day) { req.resume(); return send(507, 'application/json; charset=utf-8', JSON.stringify({ error: day })); }
  }
  // Setup guides (docs/customer as pages, help.js): open to everyone signed in and to the live-demo guest — they hold no data.
  if (help.serve(req, res, url)) return;
  if (req.method === 'GET' && url.pathname === '/_manifest' && userIsAdmin(user)) return send(200, 'application/json', JSON.stringify(TREE));
  // Only return reports the caller is allowed to view. This route used to publish the id, name and build
  // stats of EVERY report to anyone who could sign in to the app — no business numbers
  // leaked, but the catalog did, and it undermined the very word «Private» in the permission settings.
  // Uses the same canView function as the /r/<id> route, including the rule that a preview follows
  // the permissions of the original report — two places that disagree will sooner or later disagree on permissions.
  if (req.method === 'GET' && url.pathname === '/_status') {
    const viewable = REPORTS.filter((r: Dict) => cockpit.canOpen(user, r.id));
    return send(200, 'application/json', JSON.stringify(Object.fromEntries(
      viewable.map((r: Dict) => [r.id, { ...cockpit.runTextFor(user, r.id, state[r.id]), log: undefined, title: r.title, preview: r.preview ? (cockpit.canEdit(user, r.id.replace(/-preview$/, '')) ? r.preview : Object.assign({}, r.preview, { by: '' })) : undefined }]),
    )));
  }
  // The pages below live in server-routes/.
  const r = { req, res, url, user, send };
  const mSet = url.pathname.match(/^\/a\/([a-z0-9-]+)(?:\/([A-Za-z0-9-]+))?$/);
  if (req.method === 'GET' && mSet) return workspacePage(r, mSet);
  const mLive = url.pathname.match(/^\/_live\/([a-z0-9-]+)$/);
  if (req.method === 'GET' && mLive && state[mLive[1]]) return report.liveStatus(r, mLive);
  if (req.method === 'GET' && url.pathname === '/_export/xlsx') return report.exportXlsx(r);

  const mRows = req.method === 'POST' && url.pathname.match(/^\/r\/([a-z0-9-]+)\/_rows$/);
  if (mRows && state[mRows[1]]) return rows.serve(req, res, mRows[1], user);
  const m = url.pathname.match(/^\/r\/([a-z0-9-]+)$/);
  // A report in Trash: say so plainly instead of a bare 404 that looks like a broken link.
  if (req.method === 'GET' && m && !state[m[1]] && cockpit.inTrash(m[1])) {
    return send(410, 'text/html; charset=utf-8', page('Report deleted', '<h1>This report was deleted</h1><p class="sub">The report is in Trash. Ask the report owner or an admin to restore it.</p><a class="btn" href="../" target="_top">Back to the list</a>', 0));
  }
  if (req.method === 'GET' && m && state[m[1]]) return report.openReport(r, m);
  if (req.method === 'POST' && url.pathname === '/_preview') return preview.uploadPreview(r);
  if (req.method === 'POST' && url.pathname === '/_preview_discard') return preview.discardPreview(r);
  if (req.method === 'GET' && url.pathname === '/_reqlog') return store.requestLog(r);
  if (req.method === 'POST' && url.pathname === '/_sync') return store.syncStore(r);

  // Deck export: POST /api/pptx (called by the builder) + GET /api/pptx/selftest (admin checks the app image)
  if (deck.api(req, res, url, user)) return;
  // Write-permission probe on a Unity Catalog Volume: GET /_dbx_probe (admin)
  if (dbx.api(req, res, url, user)) return;
  // Cockpit routes: /_cockpit, /_rebuild (with data period), /_period_*, /_version_activate, /_acl*
  if (connectors.api(req, res, url, user)) return;
  if (explore.api(req, res, url, user)) return;
  if (models.api(req, res, url, user)) return;
  if (analyses.api(req, res, url, user)) return;
  if (email.api(req, res, url, user)) return;
  if (datasets.api(req, res, url, user)) return;
  if (mcp.api(req, res, url, user)) return;
  if (gitpush.api(req, res, url, user)) return;
  if (oauth.handleAuthorize(req, res, url, user)) return;
  if (sharelinks.api(req, res, url, user)) return;
  if (rls.api(req, res, url, user)) return;
  if (scopes.api(req, res, url, user)) return;
  if (sources.api(req, res, url, user)) return;
  if (draftreview.api(req, res, url, user)) return;
  if (metrics.api(req, res, url, user)) return;
  if (references.api(req, res, url, user)) return;
  if (assistant.api(req, res, url, user)) return;
  if (dbt.api(req, res, url, user)) return;
  if (handbook.api(req, res, url, user)) return;
  if (telegram.api(req, res, url, user)) return;
  if (alerts.api(req, res, url, user)) return;
  if (compare.api(req, res, url, user)) return;
  if (dashboards.api(req, res, url, user)) return;
  if (bought.api(req, res, url, user)) return;
  if (claudeKit.api(req, res, url, user)) return;
  if (aiChat.api(req, res, url, user)) return;
  if (health.api(req, res, url, user)) return;
  if (usage.api(req, res, url, user)) return;
  if (backup.api(req, res, url, user)) return;
  if (chartlibrary.api(req, res, url)) return;
  if (areamaps.api(req, res, url, user)) return;
  if (branding.api(req, res, url, user)) return;
  if (cockpit.api(req, res, url, user)) return;
  send(404, 'text/plain', 'not found');
}
(require('./system/shutdown.js') as typeof import('./system/shutdown.js')).onStop(server, () => building().so > 0);
server.listen(PORT, () => startup({
  PORT, WORK, REBUILD_AT, REPORTS, TREE, previewId, vnDate, vnStamp, state, newState, note, newestPeriod, enqueue, tick, addReportFromStore,
}));
