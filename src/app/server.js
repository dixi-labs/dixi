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
'use strict';
const http = require('http');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
// `node --import <path>`: a Windows path «C:\…» reads as a URL with scheme «c:» (ERR_UNSUPPORTED_ESM_URL_SCHEME).
// A file:// URL works on every OS.
const PRELOAD = require('url').pathToFileURL(path.join(__dirname, 'preload.mjs')).href;
const { spawn } = require('child_process');
const cockpit = require('./cockpit.js');   // cockpit UI + data periods / package versions / permissions
const deck = require('./deck.js');         // PPTX export: receives images from the builder → python-pptx assembles them
const dbx = require('./dbx.js');           // talks to Databricks from the main process (volume write-permission probe)
const datamodel = require('./datamodel.js'); // reads «what data the report contains» (data model)
const i18n = require('./dixi-i18n.js');         // UI translation: en · vi · ja · ko · zh (12.12.2026)
const telegram = require('./telegram.js');     // sends reports to Telegram on a schedule (12.12.2026)
const connectors = require('./connectors.js'); // data connections: Databricks, BigQuery, Google Sheets, URL (12.12.2026)
const explore = require('./explore.js');
const models = require('./models.js');
const dashReport = require('./dash-report.js');   // dashboard → report package (Make report draft)
const exportx = require('./exportx.js');
const branding = require('./branding.js');    // Settings → Branding: app name, organization, colour, logo, favicon
const extensions = require('./extensions.js'); // optional extension modules (DIXI_EXTENSIONS, docs/extensions.md)
const brandmark = require('./brandmark.js');  // «Powered by Dixi» on report pages and e-mails (DIXI_POWERED_BY=off turns it off)
const email = require('./email.js');          // e-mail a report on a schedule or after each refresh (customer's own SMTP)      // «Download data (Excel)»: the datasets embedded in the file the person may open       // Explore data: browse a connection's tables, filter / group / count yourself (15.12.2026)
const mcp = require('./mcp.js');               // MCP server for Claude, personal tokens (the MCP design notes, P1)
const oauth = require('./oauth.js');           // OAuth 2.1 for MCP connectors on claude.ai (P2)
const sharelinks = require('./sharelinks.js'); // share links /s/<token> with expiry, revocable (12.12.2026)
const rls = require('./rls.js');               // row-level security: each viewer gets a file with only their rows (the row-level security design notes)
const scopes = require('./scopes.js');         // «Data scopes»: one table of who sees which rows, for every report and model (the RLS scope table design notes)
const live = require('./live.js');             // «direct» queries: refresh from the source when the report is opened (the DirectQuery / Live design notes)
const reportmodel = require('./reportmodel.js');  // what the numbers of a report mean (spec.json «model»)
const reportchecks = require('./reportchecks.js'); // are the numbers still right: repeated rows, totals that differ, closed months that moved
const lineage = require('./query/lineage.js');
const sources = require('./sources.js');       // the Data tab of a report: tables, joins, SQL, definitions (the report data model design notes)
const datasets = require('./datasets.js');
const tz = require('./tz.js');                 // the installation's clock
const period = require('./period.js');         // which dates a refresh reads, and what the page says about them
const runlog = require('./runlog.js');         // the numbers of every run, side by side
const backfill = require('./backfill.js');     // many past dates with one request
const help = require('./help.js');   // setup guides at help/<name> (docs/customer)
const dashboards = require('./dashboards.js');
const aiChat = require('./ai-chat.js');   // «Build with AI» without a connector: brief to copy, answer to paste (/_ai/…)
const claudeKit = require('./claude-kit.js');   // «Build with AI»: /_claude/plugin.zip with this installation's MCP address
const metrics = require('./metrics.js');       // the catalog of numbers: company definitions and those of each department
const health = require('./health.js');
const backup = require('./backup.js');         // nightly tar.gz of the data folder, Settings → Backups
const usage = require('./usage.js');           // Usage («which reports are used, by whom») + per-report Activity         // Health page: problems + report / connection / Telegram status + alerts // Dashboard Builder: page, versions, downloads (the Dashboard Builder design notes, D1)     // Data entry + Forms: tables filled by upload or form, queried as connection «dixi»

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
const isGuest = (u) => !!GUEST && String((u && u.email) || '').toLowerCase() === GUEST;
const userIsAdmin = (u) => {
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
const canSandbox = (id) => /-preview$/.test(String(id)) || (!REPORT_TRUSTED.has('*') && !REPORT_TRUSTED.has(String(id)));
const isTrusted = (id) => REPORT_TRUSTED.has('*') || REPORT_TRUSTED.has(String(id).replace(/-preview$/, ''));
const QUERY_TIMEOUT_MS = Number(process.env.QUERY_TIMEOUT_MIN || 60) * 60000;
const BUILD_TIMEOUT_MS = 30 * 60000;
const HEAP_MB = Number(process.env.CHILD_HEAP_MB || 800);
const REPORTS = JSON.parse(fs.readFileSync(path.join(ROOT, 'reports.json'), 'utf8'));   // [{id, dir, title}]

// Hash of the running file tree. A build step once missed files with the same path + size as the previous
// build (this app's image contained another app's reports.json, 17/11/2026) → after deploying, compare this hash with the build machine.
function treeHash() {
  const files = {};
  const walk = (d) => { for (const n of fs.readdirSync(d).sort()) { const f = path.join(d, n); const st = fs.statSync(f);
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
const previewId = (id) => `${id}-preview`;
function applyRenames(text) {
  let out = text;
  for (const [from, to] of Object.entries(RENAMES)) out = out.replace(new RegExp(`\\b${from.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'g'), to);
  return out;
}
/** Validate ONE `queries` entry of spec.json. Three forms (the last two added 12.12.2026):
 *    { label, file: 'queries/x.mjs', connection? }   package code; connection (if any) goes into DIXI_CONN
 *    { label, file: 'queries/x.sql', connection }    plain SQL — dixi-query.mjs runs it
 *    { label, connection, range | path }             Google Sheets / URL, no file needed
 *  The connection does NOT have to exist when the package is uploaded: an admin can upload the package first and declare the connection later.
 *  A missing connection makes the build fail with an error naming the connection. */
function queryError(q, seen) {
  if (!q || !/^[a-z0-9_-]{1,20}$/i.test(String(q.label || ''))) return 'spec.json: each query needs a short label (a–z, 0–9, _ -, max 20).';
  if (q.connection !== undefined && !/^[a-z0-9][a-z0-9-]{1,39}$/.test(String(q.connection))) return `spec.json: connection "${String(q.connection).slice(0, 40)}" is not valid.`;
  if (typeof q.file === 'string') {
    if (!/^queries\/[A-Za-z0-9._-]+\.(mjs|sql)$/.test(q.file) || !seen.has(q.file)) return `spec.json: query ${q.label} must point to a queries/*.mjs or queries/*.sql file in the package.`;
    if (q.file.endsWith('.sql') && !q.connection) return `spec.json: query ${q.label} is a .sql file and must declare "connection".`;
    return null;
  }
  if (q.connection && (q.range || q.path !== undefined)) return null;
  return `spec.json: query ${q.label} needs "file", or "connection" with "range" (Google Sheets) / "path" (URL).`;
}

/** Which reports use connection `id` — reads the spec.json of each report's ACTIVE package. */
function reportsUsingConnection(id) {
  const out = [];
  for (const r of REPORTS) {
    if (r.external || !r.dir) continue;
    try {
      const pkg = cockpit.activePkgDir(r) || (path.isAbsolute(r.dir) ? r.dir : path.join(ROOT, r.dir));
      const spec = JSON.parse(fs.readFileSync(path.join(pkg, 'spec.json'), 'utf8').replace(/^\uFEFF/, ''));
      if ((spec.queries || []).some((q) => q && q.connection === id)) out.push(r.id);
    } catch (e) { /* package not on disk yet */ }
  }
  return out;
}

/** The same list for people: a report and its draft are one entry, with the title (only the ID when this person may not open it). */
function reportsOnConnection(id, user) {
  const out = new Map();
  for (const x of reportsUsingConnection(id)) {
    const baseId = x.replace(/-preview$/, ''), draft = x !== baseId, known = out.get(baseId);
    if (known) { if (!draft) Object.assign(known, { id: x, draft: false }); continue; }
    const r = REPORTS.find((y) => y.id === baseId) || REPORTS.find((y) => y.id === x);
    out.set(baseId, { id: x, draft, title: !user || cockpit.canView(user, baseId) ? String(cockpit.titleOf(baseId) || (r && r.title) || baseId) : baseId });
  }
  return [...out.values()];
}

/** Validate a preview package; returns an error string or null. This is the APP's fence, independent of any check on the sender's side. */
function checkPackage(files) {
  if (!Array.isArray(files) || files.length === 0) return 'Empty package.';
  if (files.length > PREVIEW_MAX_FILES) return `Package over ${PREVIEW_MAX_FILES} files.`;
  let total = 0; const seen = new Set();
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
  if (!Array.isArray(spec.queries) || spec.queries.length === 0 || spec.queries.length > 10) return 'spec.json must declare 1–10 queries.';
  for (const q of spec.queries) { const problem = queryError(q, seen) || live.checkQuery(q); if (problem) return problem; }
  const rlsError = rls.checkSpec(spec);
  if (rlsError) return rlsError;
  const periodError = period.check(spec, (file) => (files.find((f) => f.path === file) || {}).content);
  if (periodError) return periodError;
  const logError = runlog.check(spec);
  if (logError) return logError;
  const modelError = reportmodel.check(spec, (files.find((f) => /^builder\/[^/]+\.html$/.test(f.path)) || {}).content);
  if (modelError) return modelError;
  // No `builder` declared and no builder/*.html → use the app's default builder (dixi-builder/):
  // table + filter + CSV download for each query. Enough for reports with only spec.json + .sql files.
  const builderFiles = files.filter(f => /^builder\/[^/]+\.html$/.test(f.path)).length;
  if (!(builderFiles === 1 || (builderFiles === 0 && !spec.builder))) return 'The package must contain exactly one builder/*.html file. To use the default page, omit "builder" in spec.json.';
  return null;
}

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// Names say «vn» for history: this is the clock of the installation (tz.js, DIXI_TZ), Vietnam unless set otherwise.
const vnNow = () => new Date(tz.toLocal(Date.now()));                       // read with the getUTC* functions
const vnDate = () => vnNow().toISOString().slice(0, 10);
const vnStamp = (ms) => (ms ? tz.text(ms).slice(0, 16).replace('T', ' ') : '');

// ── identity (same as bc-kpi-nv1) ────────────────────────────────────────────
function verifyUser(req) {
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
const state = {};
const newState = () => ({ phase: 'chua-dung', step: '', log: [], builtAt: 0, builtFor: '', bytes: 0, startedAt: 0, error: '', lastTryDate: '' });
for (const r of REPORTS) state[r.id] = newState();
// The official build of a report = the currently selected data period (cockpit.js keeps periods in WORK/<id>/periods).
const htmlPath = (id) => cockpit.activePath(id);
const findReport = (id) => REPORTS.find(r => r.id === id);
function note(id, line) {
  const s = state[id];
  s.log.push(`[${vnStamp(Date.now()).slice(11)}] ${line}`);
  if (s.log.length > 60) s.log.splice(0, s.log.length - 60);
  console.log(`[${id}] ${line}`);
}

// Report code only receives exactly the Databricks variables; it must NOT see DIXI_IDENTITY_KEY.
// heapMb: heap cap of the child process — default CHILD_HEAP_MB; heavy reports declare their own `heapMb` in reports.json
// (must be below the app's RAM cap so V8 stops the child process itself before the whole pod gets killed).
// ── Query cache for CLOSED PERIODS (enabled 02.12.2026) ──────
// `queries/databricks-config.mjs` already has a cache layer SHARED across all run-dates for
// queries that only touch closed periods (LY, trend M-2…M-13). The app never passed the two variables that enable
// it, so it had been dormant from 24.09.2026 until now.
// Why it is worth enabling: a large report can run ~66 queries ONE AFTER ANOTHER, 44 of them only to build
// the 14-month trend chart — closed months whose numbers cannot change, yet they were rescanned from
// scratch on every build. Measured 02.12.2026: tab3 took 19 minutes out of the whole build's 28.
//
// The folder sits DIRECTLY in WORK, NOT in WORK/<id>: the cleanup in buildOne's `finally`
// deletes `json`, `out` and `<id>/lv/<period>` — putting it there would wipe it on every build.
// WORK is a temp disk, so the cache dies after every deployment. That is INTENDED at this first step: every
// deployment becomes a clean recompute, so the 60-day expiry of frozen entries is never
// actually that long. For more durability, store it on the volume — a separate task.
const QCACHE_GLOBAL = path.join(WORK, '_qcache');
fs.mkdirSync(QCACHE_GLOBAL, { recursive: true });

/** Freeze cutoff: THE 1ST OF THE MONTH BEFORE the run-date (string 'YYYY-MM-DD').
 *  Queries whose max date is < this cutoff are reused across all run-dates.
 *  Computed from runDate, not from today: rebuilding an old period must freeze according to that period.
 *  Goes back a full month (not the start of the current month) because the source
 *  date table still gets reloaded — always rescanning the current month
 *  AND the month before lets a late backfill still make it in. */
function freezeTime(runDate) {
  const [y, m] = String(runDate).split('-').map(Number);
  if (!y || !m) return '';   // odd date → return empty = freezing OFF
  return new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 10);
}

// The REAL heap cap of one build (08.12.2026: "let the app set the cap for each report").
// Order: the level the admin set in the cockpit for this exact id (heaps.json book) → the level the package declares
// (spec.heapMb / reports.json / report book) → for a preview, the level set for the original report →
// CHILD_HEAP_MB. The upper cap is enforced AT INPUT (spec: cockpit.receivePackage ≤ 2500; cockpit: route /_heap ≤
// HEAP_CEILING) — NOT enforced again here, because a large report may take 3072 from the source code's reports.json and run fine.
// Previously a preview did NOT carry the package's heapMb (previewFromPkg ignored it), so it always ran at 800 MB:
// a heavy preview died with SIGABRT twice although its package declared 2200.
const HEAP_CEILING = 3072;
function heapOf(r) {
  if (!r) return HEAP_MB;
  const heapSet = (id) => (cockpit.heapSetOf ? cockpit.heapSetOf(id) : 0);
  const mb = heapSet(r.id) || Number(r.heapMb) || (r.preview ? heapSet(r.id.replace(/-preview$/, '')) : 0) || HEAP_MB;
  return Math.max(256, mb);
}

function childEnv(extra, heapMb) {
  const e = { PATH: process.env.PATH || '/usr/local/bin:/usr/bin:/bin', HOME: WORK, TMPDIR: WORK, NODE_OPTIONS: `--max-old-space-size=${heapMb || HEAP_MB}` };
  for (const k of ['DIXI_TZ', 'DIXI_TZ_OFFSET_MIN', 'DATABRICKS_HOST', 'DBX_WAREHOUSE_ID', 'DATABRICKS_CLIENT_ID', 'DATABRICKS_CLIENT_SECRET', 'HTTPS_PROXY']) if (process.env[k]) e[k] = process.env[k];
  return Object.assign(e, extra);
}
/** Sandbox for a package's OWN code (its .mjs queries), 15.12.2026. Package code is written by whoever uploads it
 *  (often an AI), so it must not reach what the app keeps for everyone else. Node's permission model limits it to:
 *  read the app code + its own package + this build's folder + the shared query cache; write only the last two;
 *  no child processes, no worker threads, no native add-ons. That shuts the doors that mattered: the app's own
 *  secrets in /proc/1/environ (same Unix user), the data folder (grants, connections, every other report's files),
 *  and other reports' build folders. The network stays open — queries need it.
 *  Off (an admin's choice on their own server): DIXI_PACKAGE_SANDBOX=0. Our own tools (dixi-query, inject, rls)
 *  are not sandboxed: they need the data folder and run no uploaded code. */
const HOP_CAT = process.env.DIXI_PACKAGE_SANDBOX !== '0';
function mergeCatalog(pkg, dir) {
  if (!HOP_CAT) return [];
  const tmp = path.join(dir, 'tmp');
  fs.mkdirSync(tmp, { recursive: true });
  fs.mkdirSync(QCACHE_GLOBAL, { recursive: true });
  return ['--permission', `--allow-fs-read=${ROOT}`, `--allow-fs-read=${pkg}`, `--allow-fs-read=${dir}`, `--allow-fs-read=${QCACHE_GLOBAL}`,
    `--allow-fs-write=${dir}`, `--allow-fs-write=${QCACHE_GLOBAL}`];
}
/** `ky` = the data period of this build. Required: when two periods of the same report run in
 *  parallel, `step` and `peakMb` must go into each build's own record, otherwise they trample
 *  each other — `buildSec` gets computed from the other period's start time, and the budget shrinks to the other period's peak. */
// ── Per-BUILD records ────────────────────────────────────────────────────────
// Before 01.12.2026 `startedAt` / `peakMb` / `step` sat directly on `state[id]`, i.e. ONE set for
// the whole report. Building two periods at once made them trample each other. Now each build has a record in
// `state[id].chay[period]`; the flat fields are still updated so old readers do not break.
const runOf = (id, period) => ((state[id] || {}).chay || {})[period];
function openRun(id, period) {
  const s = state[id];
  s.chay = s.chay || {};
  s.chay[period] = { ky: period, startedAt: Date.now(), peakMb: 0, step: '' };
  return s.chay[period];
}
function closeRun(id, period) {
  const s = state[id];
  if (!s || !s.chay) return;
  delete s.chay[period];
  // If another period is still running the report stays «building» — the success branch above has already
  // set 'san-sang' for its own period.
  if (!Object.keys(s.chay).length) delete s.chay; else s.phase = 'dang-dung';
  s.step = gopStep(s);
  s.peakMb = runPeaks(id);
}
const runPeaks = (id) => Object.values(((state[id] || {}).chay) || {})
  .reduce((a, l) => Math.max(a, Number(l.peakMb) || 0), 0);
/** Child process of each build, KEPT OUTSIDE `state`. It cannot go into `state[id].chay`:
 *  `/_status` returns `JSON.stringify({...state[r.id], log: undefined})` — it drops `log` but
 *  not `chay`, and ChildProcess has circular references so JSON.stringify would throw. Kept
 *  here, every place that serializes `state` is safe, including ones someone adds later. */
const procOf = new Map();   // "id|period" → ChildProcess
/** One period shows the step as is; several periods spell out which period is at which step, otherwise
 *  the viewer thinks the report is jumping around between steps. */
function gopStep(s) {
  const ks = Object.keys((s && s.chay) || {});
  if (!ks.length) return '';
  if (ks.length === 1) return s.chay[ks[0]].step || '';
  return ks.sort().map((k) => `${k.slice(8, 10)}/${k.slice(5, 7)}: ${s.chay[k].step || '…'}`).join(' · ');
}

/** @returns {Promise<void>} */
function run(id, period, args, cwd, env, timeoutMs) {
  return new Promise((resolve, reject) => {
    const p = spawn(process.execPath, args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] });
    // Keep child processes by (report, period) pair, so `stopBuild()` kills exactly the requested build
    // and not another period of the same report running in parallel.
    procOf.set(`${id}|${period}`, p);
    let last = '';
    // "[measure] …" lines printed by preload.mjs (row count of each dataset, peak memory) are written to the report's log.
    const onData = (d) => {
      for (const l of String(d).split('\n')) {
        const t = l.trim(); if (!t) continue;
        const lv = runOf(id, period);
        if (t.startsWith('[measure]')) {
          const m = /peak memory (\d+) MB/.exec(t);
          if (m && lv) {
            lv.peakMb = Math.max(lv.peakMb || 0, Number(m[1]));
            // The flat `peakMb` is still kept: the status page and the cockpit UI read it.
            state[id].peakMb = runPeaks(id);
          }
          note(id, t.slice(0, 400));
        } else {
          // COUNT the cache lines, do NOT write each one to the log: tab3 has ~66 queries, writing them all
          // would flush the 60 log lines and lose the `[measure]` lines too. The totals are merged into the
          // «done <step>» line in `buildOne` — that is DIRECT evidence of whether the cache hits or not,
          // instead of inferring it from timing. Measurements on 02.12.2026 showed inferring from timing is not
          // reliable: same December window, tab3 ran 587 · 128 · 450 seconds — Databricks' result cache
          // adds noise, so only the count «how many queries came from the cache» says anything.
          if (lv && (t.startsWith('[qcache]') || t.indexOf('→frozen') >= 0)) {
            lv.qc = lv.qc || { dongBang: 0, trongNgay: 0, ghiMoi: 0 };
            if (t.indexOf('hit FROZEN') >= 0) lv.qc.dongBang++;
            else if (t.indexOf('hit date') >= 0) lv.qc.trongNgay++;
            else if (t.indexOf('→frozen') >= 0) lv.qc.ghiMoi++;
          }
          last = t.slice(0, 200);
          if (lv) { lv.step = last; state[id].step = gopStep(state[id]); }
        }
      }
    };
    p.stdout.on('data', onData); p.stderr.on('data', onData);
    const timer = setTimeout(() => { p.kill('SIGKILL'); reject(new Error(`Timed out after ${Math.round(timeoutMs / 60000)} minutes`)); }, timeoutMs);
    p.on('error', (e) => { clearTimeout(timer); reject(e); });
    p.on('exit', (code, sig) => {
      clearTimeout(timer);
      // Only delete if it is still OUR process: a later build of the same period may have overwritten it.
      if (procOf.get(`${id}|${period}`) === p) procOf.delete(`${id}|${period}`);
      code === 0 ? resolve() : reject(new Error(`exited with code ${code ?? sig}: ${last}`
        + (/ERR_ACCESS_DENIED/.test(last) ? '. Blocked by the package sandbox: package code may only read its own folder and write its output. It cannot start programs or workers (see DIXI_PACKAGE_SANDBOX).' : '')));
    });
  });
}

// Loader tag for html2canvas injected into report.html, from the same CDN the report's Chart.js uses.
// Measured 28.11.2026: cdn.jsdelivr.net/npm/html2canvas@1.4.1 returns 200, 193 KB. Version pinned.
// NOT bundled into the report package's vendor/: the zipped package should stay under 1 MB.
// The second script exists only to NOT STAY SILENT when the CDN is blocked: then the template falls back to the SVG branch
// and the images have off fonts/clipped text exactly as before 28.11.2026, so it must be said out loud.
const H2C_MARK = Buffer.from('html2canvas.min.js');
const THE_SCRIPT = Buffer.from('<script');
const H2C_THE = Buffer.from(
  '<script src="https://cdn.jsdelivr.net/npm/html2canvas@1.4.1/dist/html2canvas.min.js"></script>\n'
  + '<script>\n'
  + 'window.addEventListener(\'load\', function () {\n'
  + '  if (typeof window.html2canvas !== \'function\') {\n'
  + '    console.warn(\'[shot] html2canvas did NOT load → the Export PPTX button will use the fallback path: \'\n'
  + '      + \'off fonts, clipped text in narrow columns, less sharp. Check whether this machine can reach cdn.jsdelivr.net.\');\n'
  + '  }\n'
  + '});\n'
  + '</scr' + 'ipt>\n');

/** Patch the freshly built `report.html`, TWO jobs, one read/write pass (the file is heavy, 17–43 MB):
 *    1. `fetch('/api/…')` → `fetch('../api/…')`
 *  2. inject the html2canvas loader tag if the package does not load it itself
 *  Returns { va, sot, h2c }.
 *
 *  WHY PATCH AFTER THE BUILD, rather than only fixing the template:
 *  The app may be served at <domain>/<sub-folder>/, with reports at
 *  <domain>/<sub-folder>/r/<id>. So '/api/pptx' goes to the DOMAIN ROOT and never reaches the
 *  app — the browser returns 404, which looks exactly like «route not there yet», so this bug is very easy to misdiagnose.
 *  checkPackage() requires every uploaded package to have exactly 1 builder/*.html, so EVERY PACKAGE carries
 *  its own template. Fixing a package in the source code only fixes the package bundled with the app,
 *  and a build only uses that package when the selected package is not on disk. Measured via _pkg_files:
 *  the selected packages of all three reports carry 5 absolute paths, and the template
 *  of one report is NOT in the app source code at all.
 *
 *  NO risk of matching inside embedded data: the base64 alphabet only has A–Z a–z 0–9 + / = —
 *  the pattern contains `(` and `'`, both OUTSIDE that alphabet, so it cannot match inside the payload, whether
 *  the file is 17 or 43 MB. Measured in practice: exactly 5 matches, the same as the number in the template.
 *
 *  This is a SHIM, not the root fix. The root is the template in the package. Keep it because it
 *  also fixes packages others upload later. It can be removed once every selected package uses
 *  relative paths — check by counting "fetch('/api/" in the packages via the _pkg_files route.
 *
 *  Works on a Buffer, not a string: report.html is 17–43 MB, reading it as a JS string
 *  doubles the memory (UTF-16). inject-lean.mjs only exists because pod memory is tight. */
function patchReportHtml(file) {
  const OLD_CALL = Buffer.from("fetch('/api/");
  const NEW_CALL = Buffer.from("fetch('../api/");
  let buf = fs.readFileSync(file);
  const parts = [];
  let i = 0, va = 0, pos;
  while ((pos = buf.indexOf(OLD_CALL, i)) !== -1 && va < 500) {
    parts.push(buf.subarray(i, pos), NEW_CALL);
    i = pos + OLD_CALL.length;
    va++;
  }
  // A NEW Buffer, not overwritten in place: each replacement makes the file 2 bytes longer.
  if (va) {
    parts.push(buf.subarray(i));
    buf = Buffer.concat(parts);
  }

  // ── job 2: inject the html2canvas loader tag ───────────────────────────────────
  // The «⬇ Export PPTX» button captures tables as images. The template has TWO capture branches, chosen by
  // `typeof window.html2canvas === 'function'`: the html2canvas branch, and a FALLBACK branch that
  // serializes into an SVG foreignObject. But NO package loads html2canvas — searching for both script
  // tags and embedded copies (`function html2canvas`, `html2canvas=function`, `=factory`)
  // in the templates: 0 hits. The template author's own comment admits the slot was left
  // empty: «if html2canvas is vendored into the builder later, it will be used automatically».
  // → the fallback branch runs on EVERY export, SILENTLY. Images come out with off fonts, clipped text in narrow columns
  // (the copy gets a fixed `width:<w>px`) and less sharp. It was caught only because a person LOOKED at
  // the images, not because the app reported anything — exactly the kind of breakage nobody sees.
  //
  // Injected here rather than fixing the template, for the same reason as the path part above: the predeclared reports
  // run UPLOADED packages (both are v2), not the packages in the app source code, and for `006`
  // the template only exists in the uploaded package. Fixing pkg/ means fixing something nobody uses.
  //
  // Only inject WHEN NOT ALREADY THERE (look for `html2canvas.min.js`): packages that load it themselves are skipped, otherwise
  // it would load twice. Injected before the FIRST <script> tag so html2canvas is present before
  // the builder's big code block.
  let h2c = 'da-co-san';
  if (buf.indexOf(H2C_MARK) === -1) {
    const markAt = buf.indexOf(THE_SCRIPT);
    if (markAt === -1) {
      h2c = 'khong-tim-duoc-cho-chen';
    } else {
      buf = Buffer.concat([buf.subarray(0, markAt), H2C_THE, buf.subarray(markAt)]);
      h2c = 'da-chen';
    }
  }

  if (va || h2c === 'da-chen') fs.writeFileSync(file, buf);

  // The patch pattern above only catches SINGLE QUOTES. Anyone writing `fetch("/api/…")` or a template literal
  // slips through, and PPTX breaks SILENTLY because a 404 looks exactly like «route not there yet». So recount on the
  // patched copy and speak up if any remain — even when 0 were patched, because that is the case most
  // worth knowing. `('../api/` does NOT match itself again: after the quote comes `.`, not `/`.
  //
  // There MUST be an OPENING PARENTHESIS before the quote. Measured on the three reports being served 27.11.2026
  // (three reports of 17 MB, 41 MB, 2.8 MB): a quote-only pattern counted 6, the parenthesis
  // pattern counted exactly 5 call sites. The 6th was a COMMENT line in the template itself
  // («the app has no authentication yet so anyone with the link can still call `/api/data/...`»), not
  // a call site. Keeping the loose pattern would show a false warning on every build of those three reports
  // — and a warning that cries wolf is a warning nobody reads anymore.
  let left = 0;
  for (const quoted of ["('/api/", '("/api/', '(`/api/']) {
    const m = Buffer.from(quoted);
    let j = 0, p2;
    while ((p2 = buf.indexOf(m, j)) !== -1) { left++; j = p2 + m.length; }
  }
  return { va, sot: left, h2c };
}

/** Build one version. `runDate` = its key: a day, or a day + scheduled time. `job` = { asOf, slot, by, giu } from the queue.
 *  → { ket: 'ok' | 'loi' | 'dung', partial } for the scheduler (afterRun). */
async function buildOne(r, runDate, job) {
  job = job || {};
  const periodDay = period.dayPart(runDate);
  const s = state[r.id];
  // Package used for this build: the activated version (if any), otherwise the package in the app source code.
  // A preview lives on the temp disk (r.dir is an absolute path).
  const pkg = cockpit.activePkgDir(r) || (path.isAbsolute(r.dir) ? r.dir : path.join(ROOT, r.dir));
  // A SEPARATE work folder per period. Before 01.12.2026 the whole report shared `WORK/<id>/json`
  // and `/out`, and every build wiped them at BOTH start and end — two periods running in parallel
  // meant the later build deleted the earlier build's query output, or worse, built from mixed data of
  // two periods. Separate folders are a REQUIREMENT for running in parallel, not a nicety.
  const dir = path.join(WORK, r.id, 'lv', runDate);
  const json = path.join(dir, 'json'), out = path.join(dir, 'out');
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(json, { recursive: true }); fs.mkdirSync(out, { recursive: true });
  const lv = openRun(r.id, runDate);
  // Result of this build, so `finally` records it correctly in the history book. Default 'loi': leaving by
  // any path that does not pass through the two reset points below really is a failed build.
  let outcome = 'loi', partial = false;
  Object.assign(s, { phase: 'dang-dung', startedAt: lv.startedAt, error: '', lastTryDate: vnDate() });
  note(r.id, `started build for ${runDate}`);
  try {
    const spec = period.mark(JSON.parse(fs.readFileSync(path.join(pkg, 'spec.json'), 'utf8').replace(/^\uFEFF/, '')), (f) => fs.readFileSync(path.join(pkg, f), 'utf8'));
    const readAt = lv.startedAt || Date.now(), cutoffAt = job.asOf || readAt;   // one cut-off for every query of this run
    const rangeFile = (q) => path.join(dir, 'range', `${q.label}.json`);
    const seconds = {};                               // seconds per query, for the Data tab
    const questions = [];                                // the questions asked: runs are compared only while these stay the same
    for (const q of spec.queries) {
      const t0 = Date.now();
      note(r.id, `running query ${q.label}`);
      // Connections are declared on the Connections page. .sql files / range / path have no package code, so
      // dixi-query.mjs runs them; .mjs files run as before, only DIXI_CONN + DATABRICKS_* are added.
      // async: a signed-in connection fetches a fresh access token. Its result (and the query's) feeds the Status
      // column of the Connections page (connectors.markUsed).
      let connEnv = /** @type {any} */ ({});
      try { connEnv = q.connection ? await connectors.envFor(q.connection) : {}; }
      catch (e) { connectors.markUsed(q.connection, false, { report: r.id, error: e.message }); throw e; }
      if (q.connection) note(r.id, `query ${q.label} uses connection «${q.connection}»`);
      const noScript = !q.file || q.file.endsWith('.sql');
      const command = noScript
        ? ['--import', PRELOAD, path.join(ROOT, 'dixi-query.mjs'), `--run-date=${periodDay}`]
        : mergeCatalog(pkg, dir).concat(['--import', PRELOAD, path.basename(q.file), `${spec.run_arg || '--run-date'}=${periodDay}`]);
      // Its own home and temp folder inside this build's folder (the sandbox lets it write nowhere else).
      if (!noScript && HOP_CAT) Object.assign(connEnv, { HOME: path.join(dir, 'tmp'), TMPDIR: path.join(dir, 'tmp') });
      if (noScript) connEnv.DIXI_REPORT_TITLE = String(r.title || r.id);
      if (period.declared(spec)) connEnv.DIXI_VARS = JSON.stringify(period.vars(period.range(spec, q, periodDay, cutoffAt)));
      if (noScript && q.connection) Object.assign(connEnv, { DIXI_RANGE_FILE: rangeFile(q), DIXI_PERIOD_TZ: period.tzOf(spec) });
      if (noScript && q.connection) {
        const sql = q.file ? fs.readFileSync(path.join(pkg, q.file), 'utf8').replace(/^\uFEFF/, '') : String(q.range || q.path || '');
        questions.push(`${q.label}\n${sql}`);
        try { connEnv.DIXI_CHECKS = JSON.stringify(reportchecks.planFor(spec, q, q.file ? lineage.read(sql, connectors.typeOf(q.connection)) : null)); }
        catch (e) { note(r.id, `query ${q.label} is not checked: ${e.message}`); }
      }
      const logDefs = (spec.log || []).filter((x) => x.query === q.label);
      if (noScript && logDefs.length) connEnv.DIXI_LOG = JSON.stringify(logDefs);
      if (noScript) connEnv.DIXI_QUERY = JSON.stringify(Object.assign({}, q, q.file ? { sqlFile: path.join(pkg, q.file) } : {}));
      const proc = run(r.id, runDate, command,
        noScript ? pkg : path.join(pkg, path.dirname(q.file)), childEnv(Object.assign(connEnv, { OUT_DIR: json, QCACHE_DIR: path.join(dir, 'qq'),
          QCACHE_GLOBAL_DIR: QCACHE_GLOBAL, QCACHE_FREEZE_BEFORE: freezeTime(periodDay),
          // 7-day expiry for FROZEN entries. `databricks-config.mjs` defaults to 60 days — too long:
          // the cache is keyed by SQL and does NOT know whether the source table changed, so a late
          // correction to a month OLDER than last month would not be picked up. With 7 days it is sure to come in
          // within a week without anyone stepping in, and it still skips ~6 of the week's 7 cold builds
          // — nearly all of the benefit.
          // Do NOT rely on "WORK is a temp disk so the cache dies on every deployment" as the brake: today
          // the app shipped 5 versions so it happened to brake, but once the release pace slows the brake disappears
          // while the risk stays.
          // ⚠ TRAP: `(parseInt(env || '60') || 0) * 86400000` then `if (TTL > 0 && expired)`.
          // Setting '0' or a junk string DISABLES the expiry check entirely → the cache lives forever, the exact OPPOSITE
          // of "expire immediately". To turn freezing off, drop QCACHE_FREEZE_BEFORE; do not touch this.
          QCACHE_GLOBAL_TTL_DAYS: '7' }), heapOf(r)), QUERY_TIMEOUT_MS);
      if (q.connection) {
        try { await proc; connectors.markUsed(q.connection, true, { report: r.id }); }
        catch (e) { connectors.markUsed(q.connection, false, { report: r.id, error: e && e.message }); throw e; }
      } else await proc;
      const liveRun = runOf(r.id, runDate);
      const qc = liveRun && liveRun.qc;
      if (liveRun) liveRun.qc = null;                      // reset the count for the next step
      seconds[q.label] = Math.round((Date.now() - t0) / 100) / 10;
      note(r.id, `done ${q.label} in ${Math.round((Date.now() - t0) / 1000)} seconds`
        + (qc ? ` · cache ${qc.dongBang} frozen + ${qc.trongNgay} same-day, ${qc.ghiMoi} newly written` : ''));
    }
    if (!fs.readdirSync(json).some(f => f.endsWith('.json'))) throw new Error('The queries produced no output.');
    note(r.id, 'building report.html');
    // The memory-saving embedder (inject-lean.mjs) replaces the package's generate-report.mjs: same template, same payload
    // format, but it does not keep every JSON file in memory at once (the original needs ~1 GB, over the sandbox cap).
    const tplDir = spec.builder ? path.join(pkg, path.dirname(spec.builder)) : path.join(ROOT, 'dixi-builder');
    const tpl = fs.readdirSync(tplDir).filter(f => f.toLowerCase().endsWith('.html'));
    if (tpl.length !== 1) throw new Error(`Exactly one .html template is required in ${tplDir}. Found: ${tpl.length}.`);
    const templatePage = reportmodel.template(spec, path.join(tplDir, tpl[0]), path.join(dir, 'tpl'));   // with the definitions behind each ⓘ
    const jsonMb = Math.round(fs.readdirSync(json).filter(f => f.endsWith('.json')).reduce((n, f) => n + fs.statSync(path.join(json, f)).size, 0) / 1048576);
    // This period's data model, read from the VERY JSON files the queries just produced — this is the ONLY
    // place where dataset names, row counts, columns and the `meta` block (Databricks source,
    // formulas) are still visible. After the embed step the data is gzip+base64; reopening it wastes memory.
    // Streamed scan (datamodel.js), NO JSON.parse: one dataset of a large report measured 275 MB.
    // A failure only loses the data model table; it must never break the build.
    let dataModel = null;
    try {
      const tModel = Date.now();
      dataModel = datamodel.scanJsonDir(json);
      if (dataModel) {
        dataModel.giay = seconds;
        note(r.id, `read data model: ${dataModel.tep.length} files, `
          + `${dataModel.tep.reduce((n, t) => n + (t.bo || []).length, 0)} datasets, ${Date.now() - tModel} ms`);
      }
    } catch (e) { note(r.id, `could not read data model: ${e.message}`); }
    // Row-level security: every data file must be declared and carry its scope column. A failure here FAILS the
    // build (nothing is saved), so an undeclared dataset can never be served to everyone (the row-level security design notes).
    const rlsCfg = rls.cfgFromSpec(spec);
    let rlsScan = null;
    if (rlsCfg) {
      note(r.id, `row-level security: checking datasets against scope «${rlsCfg.dimensions.join(' + ')}»`);
      rlsScan = await rls.scan(r.id, json, rlsCfg, heapOf(r), path.join(dir, 'rls'));   // also pre-splits the data by scope value
      note(r.id, `row-level security: ${Object.keys(rlsScan.rows || {}).length} datasets declared, ${Array.isArray(rlsScan.values) ? `${rlsScan.values.length} scope values` : Object.entries(rlsScan.values || {}).map(([k, v]) => `${v.length} of ${k}`).join(', ')}`);
    }
    const measuredMs = {};
    for (const q of spec.queries) { try { measuredMs[q.label] = JSON.parse(fs.readFileSync(rangeFile(q), 'utf8')); } catch (e) { /* not measured */ } }
    const periodInfo = period.payload(spec, runDate, readAt, measuredMs, cutoffAt);   // null for a report without a connection
    if (periodInfo) note(r.id, periodInfo.text);
    const logValues = Object.assign({}, ...Object.values(measuredMs).map((x) => x.values || {}));
    const numbersRow = periodInfo && Object.keys(logValues).length ? { key: runDate, kind: job.slot ? 'scheduled' : periodDay < newestPeriod(r).slice(0, 10) ? 'past' : 'hand', readAt: periodInfo.readAt, ...(periodInfo.partial ? { partial: true } : {}), v: logValues } : null;
    const pageInfo = periodInfo && numbersRow && !spec.rls ? Object.assign({}, periodInfo, { log: runlog.embed(r.id, numbersRow), logNames: Object.fromEntries(spec.log.map((x) => [x.id, x.name || x.id])) }) : periodInfo;
    await run(r.id, runDate, ['--import', PRELOAD, path.join(ROOT, 'inject-lean.mjs'), json, '--output', out], pkg,
      childEnv(Object.assign({ BUILDER_TEMPLATE: templatePage }, pageInfo ? { DIXI_PERIOD: JSON.stringify(pageInfo) } : {}), heapOf(r)), BUILD_TIMEOUT_MS);
    const built = path.join(out, 'report.html');
    // statSync MUST come after: the patch makes the file 2 bytes longer per replacement.
    const va = patchReportHtml(built);
    if (va.va) note(r.id, `patched ${va.va} absolute API paths in report.html (/api/… → ../api/…) — see patchReportHtml`);
    if (va.sot) note(r.id, `WARNING: ${va.sot} absolute «/api/…» paths remain that do NOT match the pattern \`fetch('/api/\` `
      + '— the Export PPTX button of this report may still be broken. See patchReportHtml in server.js.');
    // Say it EVEN WHEN not injecting: «already there» is good news, but silence cannot be told
    // apart from «forgot to inject» — and forgetting to inject is exactly the bug that lived for weeks.
    if (va.h2c === 'da-chen') note(r.id, 'injected the html2canvas loader tag into report.html — the Export PPTX button uses the standard capture branch, no more fallback');
    else if (va.h2c === 'da-co-san') note(r.id, 'html2canvas already in the package — not injected');
    else note(r.id, `WARNING: could not inject html2canvas (${va.h2c}) — the Export PPTX button will use the fallback path, with off fonts and clipped text`);
    if (live.hasDirect(spec)) live.addAgent(built, lv.startedAt || Date.now());   // keeps scroll / filters across live reloads
    const st = fs.statSync(built);
    partial = !!(periodInfo && periodInfo.partial);
    cockpit.savePeriod(r.id, runDate, built, '', 0, periodInfo, { slot: job.slot || '', by: job.slot ? '' : job.by || '', giu: job.giu, so: numbersRow });
    try {
      const measuredCounts = Object.fromEntries(Object.entries(measuredMs).filter(([, x]) => x.checks).map(([k, x]) => [k, x.checks]));
      if (Object.keys(measuredCounts).length) {
        const checked = reportchecks.after(r.id, spec, { key: runDate, at: Date.now(), pkg: crypto.createHash('sha1').update(questions.sort().join('\n')).digest('hex').slice(0, 12), stats: measuredCounts }, cockpit.activePeriod(r.id) === runDate);
        checked.forEach((x) => note(r.id, `check: ${x.title}. ${x.detail}`));
      }
    } catch (e) { note(r.id, `the numbers could not be checked: ${e.message}`); }
    if (!r.preview && numbersRow) runlog.append(r.id, numbersRow);   // into the data-period store + set as the official build
    // Keep this period's JSON for filtering at serve time. savePeriod has just removed the old kept data, so a
    // failure here leaves scoped viewers refused (never served the full file) until the next build.
    if (rlsCfg) {
      await rls.keep(r.id, runDate, path.join(dir, 'rls'), templatePage, rlsCfg, rlsScan);
      note(r.id, 'row-level security: kept the period data for per-viewer filtering');
      if (cockpit.activePeriod(r.id) === runDate) {
        const n = rls.prewarm(r.id, runDate);
        if (n) note(r.id, `row-level security: preparing ${n} filtered view(s) in the background`);
      }
    }
    // Direct queries (live.js): keep the import queries' JSON so opening the report re-runs only the direct ones.
    // A failure only costs live refresh until the next build; the period itself is saved.
    try { live.keep(r.id, spec, json); } catch (e) { note(r.id, `live refresh: could not keep the import data: ${e.message}`); }
    if (dataModel) cockpit.saveModel(r.id, runDate, dataModel);   // models.json book, shown in the Data model tab
    // Time and peak come from THIS build's own record, not the flat fields — the flat fields
    // may carry numbers from another period running in parallel. `step` is recomputed by `closeRun`.
    Object.assign(s, { phase: 'san-sang', builtAt: Date.now(), builtFor: runDate, bytes: st.size,
      buildSec: Math.round((Date.now() - lv.startedAt) / 1000), dataMb: jsonMb, builtPeakMb: lv.peakMb || 0 });
    outcome = 'ok';
    sources.afterPreview(r);                          // a preview: ask the source whether its join keys repeat, before Publish
    // «After every refresh» e-mails go out once per period, for the published report only (never for a preview build).
    // With several runs a day only the last one is sent: three e-mails a day is how people stop reading them.
    if (!r.preview && cockpit.activePeriod(r.id) === runDate && mailReport(r.id, job)) { try { email.afterBuild(r.id); } catch (e) { note(r.id, `e-mail: ${e.message}`); } }
    note(r.id, `done period ${runDate}, ${Math.round(st.size / 1048576)} MB (raw data ${jsonMb} MB, `
      + `${Math.round(s.buildSec / 60)} minutes, peak memory ${s.builtPeakMb} MB)`);
    // Store on the volume so it survives the next restart. A failure is only logged —
    // the report is already built; storage problems must not break this build.
    if (dbx.enabled()) {
      await dbx.putPeriod(r.id, runDate, cockpit.periodPath(r.id, runDate));
      await dbx.putState(r.id, {
        activePeriod: s.activePeriod, builtAt: s.builtAt, builtFor: s.builtFor, bytes: s.bytes,
        buildSec: s.buildSec, dataMb: s.dataMb, builtPeakMb: s.builtPeakMb,
      });
    }
  } catch (e) {
    // A manual stop is NOT an error: setting `phase: 'loi'` and a red `error` would leave the user unable to
    // tell «I pressed stop» from «the query broke», and then hunt for a cause that does not exist.
    const stoppedByHand = !!(lv && lv.huy);
    const hasBuild = fs.existsSync(htmlPath(r.id));
    Object.assign(s, {
      phase: hasBuild ? 'san-sang' : (stoppedByHand ? 'chua-dung' : 'loi'),
      error: stoppedByHand ? '' : String(e.message || e).slice(0, 400), step: '',
    });
    outcome = stoppedByHand ? 'dung' : 'loi';
    note(r.id, stoppedByHand ? `period ${runDate}: STOPPED on request` : `ERROR: ${s.error}`);
  } finally {
    // ONE history line for this build, whether it finished or failed. It must be in `finally`: the two branches above
    // exit differently; putting it in one branch loses half the lines. A failure to write the book is only logged —
    // the build is already done; bookkeeping must not break it.
    try {
      const j = running.get(`${r.id}|${runDate}`) || {};
      cockpit.logBuild({
        id: r.id, ky: runDate, batDau: lv.startedAt || j.batDau || 0, xong: Date.now(),
        giay: lv.startedAt ? Math.round((Date.now() - lv.startedAt) / 1000) : 0,
        mb: outcome === 'ok' ? (s.dataMb || 0) : 0,
        dinhMb: lv.peakMb || 0, by: j.by || '', ket: outcome,
        loi: outcome === 'loi' ? (s.error || '') : '',
      });
    } catch (e) { console.log(`[${r.id}] could not write the build history book: ${e.message}`); }
    // Delete the whole folder of THIS BUILD (including `qq`); do not touch builds of other periods that are running.
    fs.rmSync(dir, { recursive: true, force: true });
    closeRun(r.id, runDate);
  }
  return { ket: outcome, partial };
}

// Queue: build SEVERAL reports at once, limited by a MEMORY BUDGET rather than by build count.
// Previously builds ran sequentially so the app's peak memory equalled the heaviest report's peak. But queueing
// even the light builds is wasteful: on a 4 GB host, a ~196 MB report still had to wait for a ~2 GB one.
// Counting BUILDS is wrong — two light builds together are harmless, two heavy ones kill the pod.
// So each build reserves its estimated memory, and the total reserved must stay under the cap.
// 2,200 → 3,200 (decided 02.12.2026). Why: measurements on 02.12 showed 2,200 was too tight.
// Reservation = last real peak × 1.25 → six reports from ~300 to ~2,050 MB.
// With a 2,200 cap, whenever one of the two largest reports was building only ~150–210 MB were left, and NO
// other report could squeeze in — exactly what was reported: "3 reports used to run in parallel, now only 1".
// 3,200 lets three typical reports (~3,100 MB together) run at once. Plus the parent process (RSS ~256 MB when idle)
// that is 3,456 of the pod's 4,096 cap → ~640 MB left.
// Do NOT raise it further: `reservedMb()` takes max(reservation, CURRENTLY measured peak) so the budget shrinks itself when a
// build grows beyond the previous period, but it only blocks NEW builds — if three running builds all grow
// nobody can stop them. 640 MB is the room for exactly that situation.
// Note: the BUILD_BUDGET_MB environment variable, if set, OVERRIDES this number.
const BUDGET_MB = Number(process.env.BUILD_BUDGET_MB || 3200);   // leave the rest for the parent process
const BUILD_MAX = Number(process.env.BUILD_MAX || 3);            // secondary limit: 1 CPU, running too many slows them all
const queue = [];
const running = new Map();                       // "id|period" → { id, ky, dat } — dat = MB reserved
const heapLevel = (r) => heapOf(r);
/** Estimate the room a build will take.
 *  Takes the REAL PEAK of the latest build (measured, already recorded) plus a 25 % margin.
 *  `heapMb` is only the allowed CAP, not actual usage — a package may declare 2200 but
 *  peaks at 973 — so it is used only when there is no previous build to measure. */
function waitEstimate(r) {
  const peakMb = Number((state[r.id] || {}).builtPeakMb) || 0;
  return peakMb ? Math.round(peakMb * 1.25) : heapLevel(r);
}
// The reservation is a number from the PAST — the running build may grow beyond it if this period has more data
// than the previous one. `peakMb` is updated LIVE during the build, so take the larger of
// the reservation and the measured peak: the budget shrinks itself when data grows, and the app stops
// accepting new builds — instead of keeping the old number until the pod dies to find out.
const reservedMb = () => [...running.values()]
  .reduce((a, j) => a + Math.max(j.dat, Number((runOf(j.id, j.ky) || {}).peakMb) || 0), 0);
/** The period a run started now produces: today, or — when the package says so — yesterday or the end of last month. */
function newestPeriod(r) {
  try { return period.keyNow(cockpit.specOf(r.id)); } catch (e) { return vnDate(); }
}
function enqueue(id, opts) {
  if (!state[id]) return false;
  const rep = findReport(id);
  if (rep && rep.external) return false;     // external report: the app does not build it, only serves the uploaded file
  // Only block an EXACT DUPLICATE pair (report, period). Before 01.12.2026 it blocked by report id, so a request
  // to build a DIFFERENT period got `false` and was lost — the user only saw «already building».
  const period = (opts && opts.runDate) || newestPeriod(rep);
  // A locked version is final (the month the board has seen): no refresh, schedule or package writes over it.
  const key = cockpit.lockOf(id, period);
  if (key) { note(id, `period ${period} is locked by ${key.by}: not refreshed`); return false; }
  if (running.has(`${id}|${period}`) || queue.some((j) => j.id === id && j.runDate === period)) return false;
  // `by` + `at`: who pressed and when. Kept right in the job because while the build is still queued
  // there is no `state[id].chay[period]` record to write into — and that is exactly when people
  // need to know «who just queued one more build».
  const o = opts || {};
  queue.push({ id, runDate: period, by: String(o.by || ''), at: Date.now(), asOf: o.asOf || 0, slot: o.slot || '', giu: o.giu || null, backfill: !!o.backfill });
  state[id].phase = state[id].builtAt ? state[id].phase : 'cho-dung';
  pump(); return true;
}
/** Start every build that still fits. Does NOT `await` — returns immediately after the call;
 *  each finished build calls pump() again so waiting builds can get in. */
function pump() {
  for (let i = 0; i < queue.length; i++) {
    if (running.size >= BUILD_MAX) return;
    const job = queue[i];
    const r = findReport(job.id);
    if (!r) { queue.splice(i, 1); i--; continue; }
    const can = waitEstimate(r);
    // A build heavier than the whole cap must still run, but only when nobody else is running — otherwise
    // it would be stuck forever. Scan the whole queue instead of stopping at the first one that does not fit:
    // a light report should not wait behind a heavy one. In exchange, a heavy build may
    // wait longer — acceptable since the app has only a few reports and sparse schedules.
    if (running.size && reservedMb() + can > BUDGET_MB) continue;
    queue.splice(i, 1); i--;
    const key = `${job.id}|${job.runDate}`;
    running.set(key, { id: job.id, ky: job.runDate, dat: can, by: job.by || '', at: job.at || Date.now(), batDau: Date.now() });
    note(job.id, `starting period ${job.runDate} (reserved ${can} MB; running ${running.size}/${BUILD_MAX}, total ${reservedMb()}/${BUDGET_MB} MB)`);
    Promise.resolve(buildOne(r, job.runDate, job))
      .catch((e) => { console.log(`[${job.id}] build of period ${job.runDate} FAILED unexpectedly: ${(e && e.stack) || e}`); return { ket: 'loi' }; })
      .then((result) => afterRun(job, result || { ket: 'loi' }))
      .finally(() => { running.delete(key); pump(); });
  }
}
/** Stop a build. If it is still queued, remove it; if running, mark it cancelled and then kill
 *  the child process — `buildOne` sees the `huy` flag and records «stopped» instead of an error.
 *  Returns what was done, because «removed from the queue» and «killed a running build» are two different things
 *  and the person pressing the button needs to know which one just happened. */
function stopBuild(id, period) {
  const i = queue.findIndex((j) => j.id === id && j.runDate === period);
  if (i >= 0) { afterRun(queue.splice(i, 1)[0], { ket: 'dung' }); note(id, `period ${period}: removed from the queue on request`); pump(); return 'bo-hang-doi'; }
  if (!running.has(`${id}|${period}`)) return 'khong-thay';
  const lv = runOf(id, period);
  if (lv) lv.huy = true;                       // mark BEFORE killing, so the catch branch knows
  const p = procOf.get(`${id}|${period}`);
  if (p) { try { p.kill('SIGKILL'); } catch (e) { /* already exited, fine */ } }
  note(id, `period ${period}: STOP requested — killing the child process`);
  return 'da-dung';
}

/** Number of running builds and memory reserved — for the cockpit UI to show. */
const building = () => ({ so: running.size, mb: reservedMb(), tranMb: BUDGET_MB, tranSo: BUILD_MAX });
/** Each build individually: running AND queued, with who pressed / when.
 *  `building()` only returns totals and cannot say which build is whose — and when three builds
 *  run at once the first question is always «which one is mine, which one can be dropped». */
function runsNow() {
  const out = [];
  for (const j of running.values()) {
    const lv = runOf(j.id, j.ky) || {};
    out.push({
      id: j.id, ky: j.ky, by: j.by || '', at: j.at || 0,
      batDau: lv.startedAt || j.batDau || 0, step: String(lv.step || ''),
      peakMb: Number(lv.peakMb) || 0, datMb: j.dat || 0, trangThai: 'dang-chay',
    });
  }
  for (const j of queue) {
    out.push({
      id: j.id, ky: j.runDate, by: j.by || '', at: j.at || 0,
      batDau: 0, step: '', peakMb: 0, datMb: 0, trangThai: 'xep-hang',
    });
  }
  return out;
}
// ── Schedule ──────────────────────────────────────────────────────────────────
// cockpit.js keeps the schedules (editable in the UI; default = REBUILD_AT daily); a day may have several runs. Here: which
// of today's runs are done, due, waiting for another try. Kept in memory and re-read from the versions on disk, so a restart
// neither repeats a run nor forgets one.
//   · keep 'run': every run is its own version, YYYY-MM-DDTHHMM, and stands for its scheduled time even when it starts late.
//   · keep 'day': one version a day, the last run counts — so only the latest due run matters.
//   · a failed run (or one whose source was not loaded yet, period.max_lag_minutes) is tried again after 5, 15 and 45 minutes.
const RETRY_MIN = String(process.env.DIXI_RETRY_MINUTES || '5,15,45').split(',').map(Number).filter((n) => n > 0 && n <= 720);
const LATE_MS = 60 * 60000;                          // a run later than this can only stand for its time if the source has history
/** Clock of one report: its own time zone or the installation's. → { tz, day, hhmm, now (local, getUTC*) } */
function clockOf(id) {
  const z = period.tzOf(cockpit.specOf(id)), now = new Date(tz.toLocal(Date.now(), z)), s = now.toISOString();
  return { tz: z, now, day: s.slice(0, 10), hhmm: s.slice(11, 16) };
}
const slotMs = (day, t, z) => period.epoch(day, t, z);
function scheduleOf(id) {
  const st = state[id], { day } = clockOf(id);
  if (!st.lich || st.lich.day !== day) st.lich = { day, slots: {} };
  return st.lich;
}
/** Is the run of `t` already on disk? */
function hasSlot(r, t, keep) {
  const day = newestPeriod(r), ps = cockpit.listPeriods(r.id);
  if (cockpit.lockOf(r.id, keep === 'run' ? period.verKey(day, t) : day)) return true;      // final: nothing left to run
  if (keep === 'run') return ps.some((p) => p.date === period.verKey(day, t));
  const h = clockOf(r.id), dueAt = slotMs(h.day, t, h.tz);
  return ps.some((p) => p.day === day && p.at >= dueAt);
}
function tick() {
  for (const r of REPORTS) {
    if (r.preview || r.external || !state[r.id]) continue;
    const s = cockpit.scheduleOf(r.id);
    if (!s.enabled) continue;
    const { day, hhmm, now, tz: z } = clockOf(r.id);
    let due = cockpit.slotsOn(r.id, now).filter((t) => t <= hhmm);
    if (s.keep === 'run') due = due.filter((t) => slotMs(day, t, z) + 60000 > s.savedAt);   // runs from before the schedule existed were never due
    else due = due.slice(-1);
    const L = scheduleOf(r.id);
    for (const t of due) {
      const x = L.slots[t] || (L.slots[t] = { st: 'due', tries: 0 });
      if (x.st === 'queued' || x.st === 'ok' || x.st === 'failed' || x.st === 'missed' || x.st === 'stopped') continue;
      if (x.st === 'retry' ? Date.now() < x.next : hasSlot(r, t, s.keep)) { if (x.st !== 'retry') x.st = 'ok'; continue; }
      runSlot(r, t, x, s.keep);
    }
  }
}
function runSlot(r, t, x, keep) {
  const h = clockOf(r.id), asOf = slotMs(h.day, t, h.tz), lag = Date.now() - asOf, keepsHistory = period.history(cockpit.specOf(r.id)) === true;
  if (keep === 'run' && lag > LATE_MS && !keepsHistory) {
    // The app was down at 10:00 and this source only knows «now»: a version labelled 10:00 would be a lie. People still get
    // today's numbers, as the day's latest version.
    x.st = 'missed';
    note(r.id, `the ${t} run was missed by ${Math.round(lag / 60000)} minutes and its source keeps no history: not labelled ${t}`);
    if (!cockpit.listPeriods(r.id).some((p) => p.day === newestPeriod(r) && p.at > asOf)) enqueue(r.id, { by: 'auto schedule (late)' });
    return;
  }
  const runPeriod = keep === 'run' ? period.verKey(newestPeriod(r), t) : newestPeriod(r);
  // Same build already running (somebody pressed Refresh a moment ago): look again at the next tick.
  if (!enqueue(r.id, { runDate: runPeriod, by: 'auto schedule', slot: t, asOf: keepsHistory && (keep === 'run' || lag <= LATE_MS) ? asOf : 0 })) return;
  x.st = 'queued'; x.tries++;
}
/** After a build: a scheduled run that failed, or came back incomplete, is planned again. */
function afterRun(job, result) {
  if (job.backfill) return backfill.done(job, result);
  if (!job.slot || !state[job.id]) return;
  const x = scheduleOf(job.id).slots[job.slot];
  if (!x) return;                                     // past midnight: yesterday's runs are closed
  if (result.ket === 'dung') { x.st = 'stopped'; return; }
  if (result.ket === 'ok' && !result.partial) { x.st = 'ok'; return; }
  const delay = RETRY_MIN[x.tries - 1];
  if (!delay) {
    x.st = result.ket === 'ok' ? 'ok' : 'failed'; x.partial = result.ket === 'ok';
    note(job.id, result.ket === 'ok' ? `the ${job.slot} run stays partial after ${x.tries} tries` : `the ${job.slot} run failed ${x.tries} times: not trying again today`);
    return;
  }
  x.st = 'retry'; x.next = Date.now() + delay * 60000;
  note(job.id, `the ${job.slot} run ${result.ket === 'ok' ? 'found its source not fully loaded' : 'failed'}: trying again at ${tz.text(x.next, clockOf(job.id).tz).slice(11, 16)} (${x.tries} of ${RETRY_MIN.length})`);
}
/** Today's runs for the cockpit: [{ time, st: due | queued | retry | ok | failed | missed | stopped | ahead, next }]. */
function slotsToday(id) {
  const r = findReport(id), s = cockpit.scheduleOf(id);
  if (!r || r.external || r.preview || !s.enabled) return [];
  const { day, hhmm, now, tz: z } = clockOf(id), L = scheduleOf(id);
  return cockpit.slotsOn(id, now).map((t) => {
    const x = L.slots[t];
    const late = Math.max(0, Math.round((Date.now() - slotMs(day, t, z)) / 60000));      // minutes since it was due
    if (x) return { time: t, st: x.st, next: x.st === 'retry' ? x.next : 0, partial: !!x.partial, late };
    return { time: t, st: t > hhmm ? 'ahead' : hasSlot(r, t, s.keep) ? 'ok' : s.keep === 'run' && slotMs(day, t, z) + 60000 <= s.savedAt ? 'skipped' : 'due', next: 0, late };
  });
}
/** «After every refresh» e-mails: every refresh of a once-a-day report; only the last run when the day has several. */
function mailReport(id, job) {
  const ds = cockpit.slotsOn(id, clockOf(id).now);
  return ds.length < 2 || job.slot === ds[ds.length - 1];
}

/** Register an app-built report taken from the book in the store (the package must already be on disk). */
async function addReportFromStore(e) {
  if (state[e.id]) return false;
  const known = await cockpit.restorePkg(e.id, e.version);
  if (!known) { console.log(`[app] ${e.id}: could not get package ${e.version} from the store — skipped`); return false; }
  REPORTS.push(Object.assign({ id: e.id, title: e.title, dir: cockpit.pkgDirFor(e.id, e.version), tuKho: true }, e.heapMb ? { heapMb: e.heapMb } : {}));
  state[e.id] = newState();
  fs.mkdirSync(path.join(WORK, e.id), { recursive: true });
  console.log(`[app] app-built report from the store: ${e.id} (${e.version})`);
  return true;
}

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
async function fileForUser(user, id, period) {
  period = cockpit.resolveKey(id, period || '') || period;
  const f = cockpit.resolvePath(id, period);
  if (!f) return null;
  if (!rls.isOn(id)) return f;
  const scope = rls.scopeFor(user, id.replace(/-preview$/, ''));
  if (!scope) return f;
  return rls.view(id, period || cockpit.activePeriod(id) || '', scope);
}
const logServe = (o) => cockpit.logOpen(o);

// ── HTTP ─────────────────────────────────────────────────────────────────────
const PHASE = { 'chua-dung': 'Not refreshed', 'cho-dung': 'Queued', 'dang-dung': 'Refreshing', 'san-sang': 'Ready', 'loi': 'Error' };

// Pre-compress a .gz copy of the report, in the BACKGROUND after the first open: the first viewer does not
// wait for compression, later viewers download a lighter copy (~25–30 % for the builder's base64 payload).
// The app has only 1 CPU, so only one file is compressed at a time.
const gzipping = new Set();
function ensureGz(src, dst) {
  if (gzipping.size || gzipping.has(dst)) return;
  // A .gz OLDER than the report is useless: the serving branch compares mtime, and when it is stale skips it and serves the
  // raw file. This used to only ask "does the file exist", so after the FIRST rebuild the old
  // .gz stayed there and the report was never recompressed — compression died silently, with no warning.
  // Fresh also means it holds the current «Powered by Dixi» tail (brandmark.gzOk reads the gzip trailer's size).
  try {
    if (brandmark.gzOk(dst, fs.statSync(src))) return;   // still fresh
    fs.rmSync(dst, { force: true });
  } catch (e) { /* no .gz yet, compress now */ }
  gzipping.add(dst);
  const tmp = `${dst}.part`;
  const t0 = Date.now();
  const out = fs.createWriteStream(tmp);
  brandmark.gzipTo(src, out).on('error', (e) => out.destroy(e));
  out.on('finish', () => {
    try {
      fs.renameSync(tmp, dst);
      console.log(`[gz] ${path.basename(dst)}: ${Math.round(fs.statSync(dst).size / 1048576)} MB in ${Math.round((Date.now() - t0) / 1000)} seconds`);
    } catch (e) { console.log(`[gz] error: ${e.message}`); }
    gzipping.delete(dst);
  });
  out.on('error', (e) => { console.log(`[gz] error: ${e.message}`); fs.rmSync(tmp, { force: true }); gzipping.delete(dst); });
}
function page(title, body, refresh) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${refresh ? `<meta http-equiv="refresh" content="${refresh}">` : ''}<title>${esc(title)}</title>${branding.faviconTag()}<script src="_i18n.js"></script>
<style>html{-webkit-text-size-adjust:100%;text-size-adjust:100%}body{font-family:system-ui,'Segoe UI',sans-serif;margin:0;background:#f5f7fb;color:#16233b}main{max-width:860px;margin:0 auto;padding:28px 16px}h1{font-size:20px;margin:0 0 4px}p.sub{color:#5b6b85;margin:0 0 20px;font-size:14px}
.card{background:#fff;border:1px solid #dfe5ef;border-radius:10px;padding:16px 18px;margin-bottom:12px}.card h2{font-size:16px;margin:0 0 6px}.meta{font-size:13px;color:#5b6b85;margin:2px 0}
a.btn,button{display:inline-block;background:${branding.color() || '#123e8c'};color:${branding.ink(branding.color() || '#123e8c')};border:0;border-radius:7px;padding:8px 14px;font-size:14px;text-decoration:none;cursor:pointer;margin:10px 8px 0 0}button.ghost{background:#fff;color:${branding.color() || '#123e8c'};border:1px solid ${branding.color() || '#123e8c'}}
.err{color:#b42318}pre{background:#0f1b33;color:#d7e3ff;font-size:12px;padding:10px;border-radius:8px;overflow:auto;max-height:260px}form{display:inline}</style></head><body><main>${body}</main></body></html>`;
}
// cockpit.js needs WORK to exist: the version book, permissions and the data-period store live there.
fs.mkdirSync(WORK, { recursive: true });
cockpit.init({
  createSampleTable: (...a) => datasets.createSampleTable(...a),   // Getting started → sample table for Explore
  ROOT, WORK, REPORTS, state, PHASE, esc, vnDate, vnStamp, REBUILD_AT, ADMINS, building, BOOT_AT, live,
  isAdmin: userIsAdmin, isGuest: isGuest, slotsToday: (id) => slotsToday(id), runlog, backfill, pinned: (id) => sharelinks.pinned(id),
  // Which extra tools (Data entry, builder, catalog) this person sees in the menu — datasets.js decides.
  // The Builder for the guest too (live demo): they build in the browser; dashboards.js refuses every save of a guest.
  tools: (u) => Object.assign({}, datasets.tools(u), { builder: true, metrics: metrics.mayRead(u), builderStats: isGuest(u) ? null : dashboards.stats(u) }),
  // Problems on the Health page, shown as a badge on the menu item (admins only). Never throws.
  healthCount: () => { try { return health.board().issues.length; } catch (e) { return 0; } },
  enqueue, stopBuild, runsNow, note, newState, findReport, rls, sources, metrics, checks: reportchecks,
  addFromStore: (e) => addReportFromStore(e),   // Trash → Restore of an app-built report
  // External reports added/removed at runtime, not via reports.json and without redeploying.
  addExternal: (id, title) => {
    if (state[id]) return;
    REPORTS.push({ id, title, external: true });
    state[id] = newState();
    fs.mkdirSync(path.join(WORK, id), { recursive: true });
    console.log(`[app] added external report: ${id}`);
  },
  removeExternal: (id) => {
    const i = REPORTS.findIndex((r) => r.id === id && r.external);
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
  previewFromPkg: (baseId, title, pkgDir, meta, heapMb) => {
    const pid = previewId(baseId);
    const i = REPORTS.findIndex(r => r.id === pid);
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
  setTitle: (id, title) => {
    for (const r of REPORTS) if (r.id === id || r.id === previewId(id)) r.title = title;
  },
  dropPreview: (baseId) => {
    const pid = previewId(baseId);
    const i = REPORTS.findIndex(r => r.id === pid && r.preview);
    if (i >= 0) REPORTS.splice(i, 1);
    delete state[pid];
    try { fs.rmSync(path.join(WORK, pid), { recursive: true, force: true }); } catch (e) { /* ignore */ }
  },
  /** App-BUILT report, added at runtime (the book lives in the store, not reports.json). */
  /** A Manual report that now has a code package: converted in place into an app-built report.
   *  Does NOT touch state[id] — that holds activePeriod and the old periods; deleting it would
   *  lose the builds that were uploaded by hand before. */
  upgradeExternal: (id, title, pkgDir, heapMb) => {
    const r = REPORTS.find((x) => x.id === id);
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
  removeReportFromStore: (id) => {
    const i = REPORTS.findIndex((x) => x.id === id && x.tuKho);
    if (i < 0) return false;
    REPORTS.splice(i, 1);
    delete state[id];
    console.log(`[app] removed app-built report: ${id}`);
    return true;
  },
  /** Activate a new package for an EXISTING report: the package's heap level must apply to the running report right away,
   *  otherwise it only sits in the book and takes effect only at the next restart (08.12.2026). */
  setPackageHeap: (id, heapMb) => {
    const r = REPORTS.find((x) => x.id === id);
    if (!r) return;
    if (heapMb) r.heapMb = heapMb; else delete r.heapMb;
  },
  /** Heap cap currently applied to a report + the app default — for the cockpit to show. */
  heapOf: (id) => heapOf(REPORTS.find((x) => x.id === id)),
  HEAP_MB, HEAP_CEILING,
  addAppReport: (id, title, pkgDir, heapMb) => {
    if (state[id]) return false;
    REPORTS.push(Object.assign({ id, title, dir: pkgDir, tuKho: true }, heapMb ? { heapMb } : {}));
    state[id] = newState();
    fs.mkdirSync(path.join(WORK, id), { recursive: true });
    console.log(`[app] added app-built report: ${id} ← ${pkgDir}`);
    return true;
  },
  store: {
    getBook: (title) => dbx.getBook(title),  // re-read the book in the store before writing, so nobody else's changes get overwritten
    delPeriod: (id, date) => { dbx.delPeriod(id, date).catch(() => {}); },
    putBook: (title, obj) => { dbx.putBook(title, obj).catch(() => {}); },
    delBook: (title) => dbx.delBook(title).catch(() => false),
    // Builds uploaded by hand must also be on the volume, otherwise a restart loses them.
    putPeriod: (id, date, file) => {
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
  isGuest: isGuest, listGroups: () => cockpit.listGroups(), inGroup: (gid, e) => cockpit.inGroupId(gid, e),
  // «editors» (default of DIXI_CONNECTIONS_BY): people who can edit at least one report may add their team's connections.
  isEditor: (u) => REPORTS.some((r) => !r.preview && cockpit.canEdit(u, r.id)) });
explore.init({ DATA: process.env.DATA_DIR || path.join(WORK, '_data'), ROOT, childEnv, isAdmin: userIsAdmin, isGuest: isGuest, connectors, models,
  // A report's own data as a source: reports this person can edit, read from the file they may open (RLS included).
  canEdit: (u, id) => cockpit.canEdit(u, id), fileFor: (u, id, period) => fileForUser(u, id, period), datasets: (f) => exportx.datasets(f),
  reports: () => REPORTS.filter((r) => !r.preview && state[r.id] && cockpit.activePath(r.id)).map((r) => ({ id: r.id, title: cockpit.titleOf(r.id) || r.title, code: cockpit.codeOf(r.id) })) });
// Models (the Explore design notes, v4): the semantic layer people explore; queries run with Explore's guards.
models.init({ DATA: process.env.DATA_DIR || path.join(WORK, '_data'), isAdmin: userIsAdmin, isGuest: isGuest, connectors, explore: explore.runtime,
  groups: () => cockpit.listGroups(), inGroup: (gid, e) => cockpit.inGroupId(gid, e), shared: scopes.shared, scopeDims: () => scopes.dimNames().map((d) => d.name) });
datasets.init({ DATA: process.env.DATA_DIR || path.join(WORK, '_data'), isAdmin: userIsAdmin, isGuest: isGuest,
  groups: () => cockpit.listGroups(), inGroup: (gid, email) => cockpit.inGroupId(gid, email),
  // Forms → «Save to Google Sheet»: which connections can add rows, and the call that adds them (connectors.js).
  sheetConnections: () => connectors.sheetConnections(), sheetAppend: connectors.sheetAppend });
mcp.init({ DATA: process.env.DATA_DIR || path.join(WORK, '_data'), cockpit, rls, REPORTS, state, isAdmin: userIsAdmin, isGuest: isGuest, isTrusted: isTrusted, note, checkPackage, enqueue, datamodel, dashboards, models, runlog, backfill, sources, metrics });
oauth.init({ DATA: process.env.DATA_DIR || path.join(WORK, '_data'), mcp, isGuest: isGuest });
runlog.init({ WORK });
reportchecks.init({ WORK, note });
backfill.init({ DATA: process.env.DATA_DIR || path.join(WORK, '_data'), cockpit, state, enqueue, note });
rls.init({ DATA: process.env.DATA_DIR || path.join(WORK, '_data'), ROOT, REPORTS, cockpit, isAdmin: userIsAdmin, childEnv, note,
  reportName: (id) => { const r = REPORTS.find((y) => y.id === id); return r ? cockpit.titleOf(id) || r.title || id : id; },
  heapOf: (id) => { const r = REPORTS.find((x) => x.id === id); return r ? heapOf(r) : undefined; },
  postProcess: (file) => { try { patchReportHtml(file); } catch (e) { console.log(`[rls] post-process failed: ${e.message}`); } } });
scopes.init({ DATA: process.env.DATA_DIR || path.join(WORK, '_data'), ROOT, isAdmin: userIsAdmin, connectors, childEnv, datasets, xlsx: exportx.xlsx, lint: models._lintSql,
  groups: () => cockpit.listGroups(), inGroup: (gid, e) => cockpit.inGroupId(gid, e), domainOk: (e) => cockpit.emailOk(e),
  dims: rls.dims, dimOf: rls.dimOf, dimsOf: rls.dimsOf, changed: rls.changed, tryAll: rls.tryAll, audit: rls.audit,
  reportOf: (x) => { const t = String(x).trim().toLowerCase(), r = REPORTS.find((y) => !y.preview && (y.id === t || cockpit.codeOf(y.id).toLowerCase() === t)); return r ? r.id : ''; },
  reportName: (id) => { const r = REPORTS.find((y) => y.id === id); return r ? cockpit.titleOf(id) || r.title || id : id; },
  reportList: () => REPORTS.filter((r) => !r.preview && rls.dimOf(r.id)).map((r) => ({ id: r.id, name: cockpit.titleOf(r.id) || r.title || r.id, dimension: rls.dimOf(r.id), dims: rls.dimsOf(r.id) })) });
live.init({ ROOT, WORK, REPORTS, cockpit, rls, datamodel, childEnv, note, vnDate, PRELOAD,
  envFor: (id) => connectors.envFor(id), markUsed: connectors.markUsed,
  isBuilding: (id, d) => running.has(`${id}|${d}`),
  heapOf: (id) => { const r = REPORTS.find((x) => x.id === id); return r ? heapOf(r) : undefined; },
  postProcess: (file) => { try { patchReportHtml(file); } catch (e) { console.log(`[live] post-process failed: ${e.message}`); } } });
branding.init({ DATA: process.env.DATA_DIR || path.join(WORK, '_data'), isAdmin: userIsAdmin });
metrics.init({ DATA: process.env.DATA_DIR || path.join(WORK, '_data'), isAdmin: userIsAdmin, isGuest: isGuest, models, connectors, readBody: explore.runtime.readBody,
  canEditAny: (u) => REPORTS.some((r) => !r.preview && cockpit.canEdit(u, r.id)), canSee: (u, id) => cockpit.canEdit(u, id),
  reports: () => REPORTS.filter((r) => !r.preview && !r.external && r.dir).map((r) => ({ id: r.id, code: cockpit.codeOf(r.id), title: cockpit.titleOf(r.id) || r.title || r.id })), reportView: (id) => sources.reportView(id) });
sources.init({ DATA: process.env.DATA_DIR || path.join(WORK, '_data'), metrics, models, REPORTS, cockpit, connectors, runtime: explore.runtime, rls, isAdmin: userIsAdmin, note, vnDate,
  pkgDir: (r) => cockpit.activePkgDir(r) || (path.isAbsolute(r.dir) ? r.dir : path.join(ROOT, r.dir)) });
sharelinks.init({ DATA: process.env.DATA_DIR || path.join(WORK, '_data'), cockpit, rls, live, isAdmin: userIsAdmin, reports: () => REPORTS });
// «Make report draft» (v4, A3): a dashboard whose charts come from models → a report package → Reports › Drafts.
dashReport.init({ models, connectors, explore: explore.runtime, rls, isAdmin: userIsAdmin, receivePackage: cockpit.receivePackage, codeInUse: cockpit.codeInUse,
  mayPublish: (u, id) => userIsAdmin(u) || (process.env.DIXI_EDITOR_PACKAGES === '1' && cockpit.canEdit(u, id)) });
dashboards.init({ DATA: process.env.DATA_DIR || path.join(WORK, '_data'), isAdmin: userIsAdmin, isGuest: isGuest, draftReport: dashReport.draft,
  // «Mark built»: the report a dashboard version became — found by its code (A004) or id, only if this person can open it.
  findReport: (u, key) => {
    const k = String(key || '').trim().toLowerCase();
    if (!k) return null;
    const r = REPORTS.find((x) => !x.preview && (x.id === k || String(cockpit.codeOf(x.id)).toLowerCase() === k));
    return r && cockpit.canView(u, r.id) ? { id: r.id, code: cockpit.codeOf(r.id), title: r.title || r.id } : null;
  } });
telegram.init({
  DATA: process.env.DATA_DIR || path.join(WORK, '_data'), isAdmin: userIsAdmin,
  reports: () => REPORTS.filter((r) => !r.preview),
  rlsOn: (id) => rls.isOn(id),
  filePath: (id) => cockpit.activePath(id), periodOf: (id) => cockpit.activePeriod(id), codeOf: (id) => cockpit.codeOf(id),
  titleOf: (id) => cockpit.titleOf(id) || ((REPORTS.find((r) => r.id === id) || {}).title || ''),
});
usage.init({ cockpit, state, isAdmin: userIsAdmin, reports: () => REPORTS, shareNames: () => sharelinks.names() });
email.init({
  DATA: process.env.DATA_DIR || path.join(WORK, '_data'), isAdmin: userIsAdmin, isGuest: isGuest,
  canEdit: (u, id) => cockpit.canEdit(u, id), canView: (u, id) => cockpit.canView(u, id),
  groups: () => cockpit.listGroups(), members: (gid) => cockpit.groupEmails(gid),
  exists: (id) => !!state[id] && !String(id).endsWith('-preview'), rlsOn: (id) => rls.isOn(id),
  filePath: (id) => cockpit.activePath(id), periodOf: (id) => cockpit.activePeriod(id), codeOf: (id) => cockpit.codeOf(id),
  titleOf: (id) => cockpit.titleOf(id) || ((REPORTS.find((r) => r.id === id) || {}).title || ''),
  publicUrl: () => { const g = String(process.env.DIXI_PUBLIC_URL || (process.env.DIXI_DOMAIN ? `https://${process.env.DIXI_DOMAIN}/` : '')).trim(); return g ? g.replace(/\/?$/, '/') : ''; },
  workbook: (f) => exportx.workbookFor(f),
});
backup.init({ WORK, isAdmin: userIsAdmin });
claudeKit.init({ isGuest: isGuest, origin: () => mcp.origin() });
aiChat.init({ mcp, dashboards, isGuest: isGuest, isAdmin: userIsAdmin });
health.init({ DATA: process.env.DATA_DIR || path.join(WORK, '_data'), isAdmin: userIsAdmin, cockpit, reports: () => REPORTS, state, telegram, connectors, backup, scopes, slots: (id) => slotsToday(id), checks: (id) => sources.issues(id) });
// An uncaught error in the main process makes Node EXIT and the pod restart — it really
// happened 02.12.2026 (a route threw because of a circular reference in JSON.stringify). Eight reports
// being served must not die because of one broken request: record it, say it loudly, and keep living.
// Write to the book in the store RIGHT AWAY, because there may be no next chance to write.
process.on('uncaughtException', (e) => {
  console.log(`[incident] uncaughtException: ${(e && e.stack) || e}`);
  try { cockpit.logBoot('su-co', `uncaughtException: ${(e && e.message) || e}`); } catch (x) { /* ignore */ }
});
process.on('unhandledRejection', (/** @type {any} */ e) => {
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
function sameOrigin(req) {
  const sfs = String(req.headers['sec-fetch-site'] || '').toLowerCase();
  if (sfs) return sfs === 'same-origin' || sfs === 'none';
  const o = req.headers.origin;
  if (!o) return true;
  try { return new URL(o).host === String(req.headers.host || ''); } catch { return false; }
}
http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  res.setHeader('x-content-type-options', 'nosniff');
  res.setHeader('referrer-policy', 'same-origin');
  res.setHeader('permissions-policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=()');
  if (!METHOD_DOC.has(req.method) && !sameOrigin(req)) {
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
    return res.end(JSON.stringify(require('./version.js').version()));
  }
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
  const user = verifyUser(req);
  if (!user) { res.writeHead(401, { 'content-type': 'text/plain; charset=utf-8' }); return res.end('Not signed in. Open Dixi through its sign-in page.'); }
  // Installed extensions get the request first, for signed-in people only (docs/extensions.md → onRequest). No extension: no-op.
  if (extensions.handleRequest(req, res, { url, user })) return;
  const send = (code, type, body) => { res.writeHead(code, { 'content-type': type, 'cache-control': 'no-store' }); res.end(body); };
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
    const viewable = REPORTS.filter((r) => cockpit.canView(user, r.id.replace(/-preview$/, '')));
    return send(200, 'application/json', JSON.stringify(Object.fromEntries(
      viewable.map(r => [r.id, { ...state[r.id], log: undefined, title: r.title, preview: r.preview || undefined }]),
    )));
  }
  // ── Workspaces: one view grouping several reports, with a menu on the left ───────
  // Do NOT inject the menu into the report file itself. The /r/<id> route sends the file directly (17–42 MB),
  // preferring the prebuilt .gz and returning 304 via ETag; adding bytes there loses both
  // gzip and 304, and the menu would be frozen at build time. So it is wrapped from outside with an iframe:
  // this page is a few KB, the old route stays intact, and every /r/<id> link already sent keeps working.
  // Paths come in TWO forms:
  //   /a/<workspace id>              → opens the first report of the workspace
  //   /a/<workspace id>/<report id>  → opens that exact report, so direct links and F5 both keep it
  // The old form /a/<workspace id>?r=<technical key> is still accepted, so links already sent do not die.
  const mSet = url.pathname.match(/^\/a\/([a-z0-9-]+)(?:\/([A-Za-z0-9-]+))?$/);
  if (req.method === 'GET' && mSet) {
    // The page sits one or TWO levels deep depending on the path form, and the app is served under a sub-
    // folder, so absolute paths CANNOT be used. Precompute the part that goes back to the app root and
    // paste it into every link — get this wrong and the report returns 404, which looks just like it is gone.
    const baseId = mSet[2] ? '../../' : '../';
    const set = cockpit.getSet(mSet[1], user);
    if (!set) {
      return send(404, 'text/html; charset=utf-8', page('Workspace not found',
        `<h1>Workspace not found</h1><p class="sub">The workspace was deleted or the link is incorrect.</p><a class="btn" href="${baseId}">Back to the list</a>`, 0));
    }
    // A workspace is a way of LAYING OUT, not of granting access: getSet has already filtered each group by the permissions of
    // the person opening it. Reports someone cannot access do not show in the menu, and
    // a group with no reports left loses its group heading too.
    const sets = set.items || [];
    if (!sets.length) {
      return send(403, 'text/html; charset=utf-8', page('No access',
        `<h1>${esc(set.ten || mSet[1])}</h1><p class="sub">You do not have access to any report in this workspace. Ask a report owner for access.</p><a class="btn" href="${baseId}">Back to the list</a>`, 0));
    }
    // Choosing the report: prefer the path segment (display code A004, or the technical key),
    // then the old form's ?r=. A code not in the workspace falls back to the first report.
    const codeOf = cockpit.codeOf || ((x) => String(x).toUpperCase());
    const byCode = (x) => sets.filter((rid) => rid === String(x).toLowerCase()
      || codeOf(rid).toUpperCase() === String(x).toUpperCase())[0] || '';
    const wanted = mSet[2] ? byCode(mSet[2]) : String(url.searchParams.get('r') || '');
    const picked = sets.indexOf(wanted) >= 0 ? wanted : sets[0];
    // Data period: accept ?period= if that period REALLY EXISTS for this report, otherwise use the official
    // period. Each report has its own set of periods, so the period is NOT carried over when switching reports — carrying
    // it over would point at a non-existent period and the viewer would think the report is broken.
    const periodList = (cockpit.listPeriods && cockpit.listPeriods(picked)) || [], periodKeys = periodList.map((p) => p.date);
    const wantedPeriod = String(url.searchParams.get('period') || '');
    // Do NOT read state[chon].activePeriod directly: the state book in the store may still point
    // to a period whose file is gone, and this page would build a link to it — the viewer gets
    // a «building» page forever while the period selector still shows the newest period, so nobody
    // notices the link is wrong (seen once with a period whose file had been removed). cockpit.activePeriod() already has
    // the fall-back-to-newest rule; periodKeys is the second fence.
    const defaultPeriod = (cockpit.activePeriod && cockpit.activePeriod(picked)) || '';
    const usedPeriod = wantedPeriod ? cockpit.resolveKey(picked, wantedPeriod) : '';        // a plain date may mean the last run of that day
    const shownPeriod = periodKeys.indexOf(usedPeriod) >= 0 ? usedPeriod
      : (periodKeys.indexOf(defaultPeriod) >= 0 ? defaultPeriod : (periodKeys[0] || ''));
    const titleOf = (rid) => { const r = REPORTS.filter((x) => x.id === rid)[0]; return (r && r.title) || rid; };
    const linkOf = (rid) => `${baseId}a/${encodeURIComponent(mSet[1])}/${encodeURIComponent(codeOf(rid))}`;
    // Freshness of each report (UI review 12.12.2026, item 3): counted from the data PERIOD being served,
    // not from the build time — the same way the All reports page counts. ≤2 days green, ≤7 amber, older red.
    const today = vnDate();
    const ageLabel = (rid) => {
      const k = (cockpit.activePeriod && cockpit.activePeriod(rid)) || '';
      if (!period.VER_RE.test(k)) return { lop: 'none', chu: 'No data' };
      const freshness = cockpit.freshOf(rid);                  // by the last day the source had, when it was measured
      if (freshness && freshness.empty) return { lop: 'old', chu: 'No data found' };
      const n = freshness ? freshness.behind : Math.max(0, Math.round((Date.parse(today) - Date.parse(period.dayPart(k))) / 86400000));
      return { lop: n <= 2 ? 'ok' : n <= 7 ? 'warn' : 'old',
        chu: n === 0 ? 'Data as of today' : n === 1 ? 'Data as of yesterday' : `Data ${n} days old` };
    };
    // Initials for the collapsed bar (item 2): first letters of the first two words — «Weekly Sales» → WS.
    const initialsOf = (rid) => {
      const words = String(titleOf(rid)).split(/[^0-9A-Za-zÀ-ỹ]+/).filter(Boolean);
      const t = (words.length > 1 ? words[0][0] + words[1][0] : (words[0] || rid).slice(0, 2));
      return t.toUpperCase();
    };
    const menuEntry = (rid) => {
      const on = rid === picked;
      const directUrl = `${baseId}r/${encodeURIComponent(rid)}`;
      const tt = ageLabel(rid);
      return `<a class="it${on ? ' on' : ''}" href="${esc(linkOf(rid))}" data-thang="${esc(directUrl)}"`
        + ` title="${esc(titleOf(rid))} — ${esc(tt.chu)}"${on ? ' aria-current="page"' : ''}>`
        + `<span class="ab" aria-hidden="true">${esc(initialsOf(rid))}<i class="dot d-${tt.lop}"></i></span>`
        + `<span class="lb"><span class="nm">${esc(titleOf(rid))}</span><span class="tu"><i class="dot d-${tt.lop}"></i>${esc(tt.chu)}</span></span></a>`;
    };
    // Unnamed groups print NO heading: workspaces with a single group (and every workspace created before
    // 30.11.2026) must look exactly as before, without an empty heading line appearing on its own.
    // The group heading is a collapse / expand button, with a report count so you still know what is inside when collapsed.
    const setGroups = set.nhom || [];
    // SINGLE-group workspaces (and every workspace created before 30.11.2026) stay as is: no heading, no button.
    // MULTI-group workspaces need a heading even for an unnamed group — otherwise collapsing the group above
    // leaves these items floating right under the heading just collapsed, looking like a broken collapse button.
    const menu = setGroups.map((g, i) => {
      const ds = g.items.map(menuEntry).join('');
      if (!g.ten && setGroups.length < 2) return ds;
      const groupName = g.ten || 'Other';
      const idDs = `grds${i}`;
      const isOpening = g.items.indexOf(picked) >= 0;   // the group containing the report being viewed
      return `<button class="gr" type="button" aria-controls="${idDs}" aria-expanded="true"`
        + ` data-gr="${esc(g.ten || `#${i}`)}"${isOpening ? ' data-dangmo="1"' : ''}>`
        + `<span class="mt" aria-hidden="true">▾</span><span class="tn">${esc(groupName)}</span>`
        + `<span class="dem">${g.items.length}</span></button>`
        + `<div class="ds" id="${idDs}">${ds}</div>`;
    }).join('');
    const src = `${baseId}r/${encodeURIComponent(picked)}${shownPeriod ? `?period=${encodeURIComponent(shownPeriod)}` : ''}`;
    // Dates are shown as 30/11/2026 to match the All reports page; the VALUE is still ISO because
    // the ?period= path and the /r/ route both read ISO.
    const day = (d) => (/^\d{4}-\d{2}-\d{2}$/.test(d) ? d.slice(8, 10) + '/' + d.slice(5, 7) + '/' + d.slice(0, 4) : d);
    // The period selector only shows when the report has 2 or more periods; with one period it is printed directly.
    // Always a select box, even with only ONE period (UI review 12.12.2026, item 1): plain text looks
    // fixed, so readers would not know to pick a new period here once there is one. Applies to the open report.
    const periodBox = periodKeys.length
      ? `<div class="kyhop"><label for="ky">Period</label>`
        + `<select id="ky"${periodKeys.length < 2 ? ' title="Only one period available"' : ''}>`
        + periodList.map((p) => `<option value="${esc(p.date)}"${p.date === shownPeriod ? ' selected' : ''}>${esc(day(p.day))}${p.ten ? ' · ' + esc(p.ten) : ''}${p.date === defaultPeriod && !/^latest/.test(p.ten) ? ' (latest)' : ''}</option>`).join('')
        + `</select></div>`
      : '';
    // Menu footer (item 4): «← All reports» only for admins — a regular reader clicking it would land on the
    // admin page. Readers see the OTHER workspaces they can open, to switch without going back home.
    const otherSets = (cockpit.listSets ? cockpit.listSets(user) : []).filter((b) => b.id !== mSet[1] && (b.items || []).length);
    const menuFoot = userIsAdmin(user)
      ? `<a href="${baseId}">← Reports</a>`
      : (otherSets.length
        ? `<div class="ftt">Other workspaces</div>` + otherSets.map((b) => `<a class="bk" href="${baseId}a/${encodeURIComponent(b.id)}">${esc(b.ten || b.id)}</a>`).join('')
        : '');
    const showSearch = sets.length > 6;   // item 5: search box when the list is long
    return send(200, 'text/html; charset=utf-8', `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(titleOf(picked))} · ${esc(set.ten || mSet[1])}</title>${branding.faviconTag()}<script src="_i18n.js"></script>
<style>*{box-sizing:border-box}html,body{height:100%;margin:0}
body{display:flex;font-family:system-ui,'Segoe UI',sans-serif;background:#f5f7fb;color:#16233b}
aside{width:240px;flex:0 0 240px;background:#f7f8fb;border-right:1px solid #e3e6ef;display:flex;flex-direction:column;overflow:auto;transition:width .15s ease,flex-basis .15s ease}
aside .hd{display:flex;align-items:flex-start;gap:8px;padding:13px 10px 12px 14px;border-bottom:1px solid #e6e9f1}
aside .hd .tt{flex:1;min-width:0}
.nut{flex:0 0 auto;width:26px;height:26px;padding:0;border:0;border-radius:6px;background:#eceef4;color:#4a5675;font-size:15px;line-height:1;cursor:pointer}
.nut:hover{background:#e0e4ed;color:#16123F}
aside .hd b{display:block;font-size:15px;color:#16123F;line-height:1.35}
aside .hd span{display:block;margin-top:3px;font-size:12px;color:#6b7590;line-height:1.4}
aside .kyhop{padding:10px 14px 11px;border-bottom:1px solid #e6e9f1}
aside .kyhop label{display:block;font-size:11px;font-weight:700;letter-spacing:.04em;color:#7a849c;margin-bottom:5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
aside .kyhop select{width:100%;padding:6px 8px;border-radius:6px;border:1px solid #d9deea;background:#fff;color:#24304a;font-size:13px;cursor:pointer}
aside .tim{padding:10px 12px 4px}
aside .tim input{width:100%;padding:7px 9px;border-radius:6px;border:1px solid #d9deea;background:#fff;color:#24304a;font-size:13px}
aside nav{padding:6px 0}
/* A group title is a BAND with a background, not faint text: both a label and a button. Group names WRAP. */
aside .gr{display:flex;align-items:flex-start;gap:8px;width:100%;box-sizing:border-box;padding:9px 14px 8px;margin-top:6px;font-size:11px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:#4a5675;background:#eef1f6;border:0;border-top:1px solid #e3e6ef;font-family:inherit;text-align:left;cursor:pointer}
aside nav>.gr:first-child{margin-top:0;border-top:0}
aside .gr:hover{background:#e6eaf2;color:#16123F}
aside .gr:focus-visible{outline:2px solid #4C3FE0;outline-offset:-2px}
aside .gr .mt{flex:0 0 auto;width:11px;text-align:center;font-size:14px;line-height:1.05;color:#7a849c;transition:transform .12s ease}
aside .gr[aria-expanded="false"] .mt{transform:rotate(-90deg)}
aside .gr .tn{flex:1;min-width:0;line-height:1.3}
aside .gr .dem{flex:0 0 auto;min-width:18px;padding:1px 5px;border-radius:9px;background:#dfe3ec;color:#44506b;font-size:10px;font-weight:700;letter-spacing:0;line-height:1.5;text-align:center}
aside .ds{padding-bottom:4px}
aside .ds[hidden]{display:none}
aside .it{display:flex;align-items:center;gap:10px;padding:8px 14px;color:#2b3753;text-decoration:none;font-size:14px;line-height:1.3;border-left:3px solid transparent}
aside .it:hover{background:#eceff5;color:#16123F}
aside .it.on{background:#EEEDFD;color:#16123F;border-left-color:#4C3FE0;font-weight:600}
aside .it .ab{display:none;position:relative;flex:0 0 auto;width:32px;height:32px;border-radius:8px;background:#e6e9f2;color:#3b4663;font-size:11px;font-weight:700;letter-spacing:.02em;align-items:center;justify-content:center}
aside .it.on .ab{background:#4C3FE0;color:#fff}
aside .it .ab .dot{position:absolute;top:-2px;right:-2px;border:2px solid #f7f8fb}
aside .it .lb{display:flex;flex-direction:column;min-width:0}
aside .it .tu{display:flex;align-items:center;gap:5px;margin-top:2px;font-size:11px;font-weight:400;color:#7a849c}
.dot{display:inline-block;flex:0 0 auto;width:7px;height:7px;border-radius:50%;background:#b8bfcd}
.dot.d-ok{background:#1f9d63}.dot.d-warn{background:#e0a100}.dot.d-old{background:#d64545}.dot.d-none{background:#b8bfcd}
aside .it.an{display:none}
aside .ft{margin-top:auto;padding:12px 14px;border-top:1px solid #e6e9f1}
aside .ft a{display:block;color:#4a5675;text-decoration:none;font-size:13px;padding:3px 0}
aside .ft a:hover{color:#16123F}
aside .ft .ftt{font-size:11px;font-weight:700;letter-spacing:.04em;color:#7a849c;margin-bottom:4px}
aside .ft:empty{display:none}
/* Collapsed bar (item 2): no longer an empty strip — one initials tile + freshness dot per report,
   hover shows the name (title), a click switches report at once without expanding the menu. */
body.thu aside{width:58px;flex:0 0 58px}
body.thu aside .hd{padding:13px 10px;border-bottom-color:transparent;justify-content:center}
body.thu aside .hd .tt,body.thu aside .kyhop,body.thu aside .tim,body.thu aside .ft{display:none}
body.thu aside .gr{display:block;height:1px;min-height:0;padding:0;margin:6px 12px;background:#e0e4ec;border:0;overflow:hidden;color:transparent;pointer-events:none}
body.thu aside .ds[hidden]{display:block}
body.thu aside .it{justify-content:center;padding:5px 0;border-left-width:0}
body.thu aside .it.on{background:none}
body.thu aside .it .ab{display:flex}
body.thu aside .it .lb{display:none}
main{position:relative;flex:1;min-width:0;display:flex;padding:10px 10px 10px 12px}
/* Leave a gutter between the menu and the report: flush against the navy edge, the report's number tables
   look like part of the menu and the eye cannot separate the two areas. */
iframe{flex:1;width:100%;height:100%;border:0;border-radius:8px;background:#fff;box-shadow:0 1px 3px rgba(16,32,64,.10)}
#dangTai{position:absolute;inset:10px 10px 10px 12px;z-index:2;display:flex;align-items:center;justify-content:center;background:#fff;border-radius:8px;text-align:center}
#dangTai .sp{width:34px;height:34px;margin:0 auto 14px;border:3px solid #dce5f5;border-top-color:#4e8cff;border-radius:50%;animation:quay .9s linear infinite}
#dangTai p{margin:0 0 6px;font-size:15px;font-weight:600;color:#16233b}
#dangTai small{color:#6b7a99;font-size:12px}
@keyframes quay{to{transform:rotate(360deg)}}
#loiKhung,main>noscript{flex:1;display:flex;align-items:center;justify-content:center;padding:24px}
#loiKhung[hidden]{display:none}
.hop{max-width:430px;text-align:center}
.hop b{display:block;font-size:17px;margin-bottom:10px}
.hop p{margin:0 0 16px;font-size:14px;line-height:1.55;color:#4a5878}
.hop .nho{margin:14px 0 0;font-size:12px;color:#8793ad}
.hop .mo{display:inline-block;padding:10px 18px;background:#13234d;color:#fff;border-radius:6px;text-decoration:none;font-size:14px;font-weight:600}
.hop .mo:hover{background:#1c3268}
.mobar{display:none}
#nenMenu{display:none}
/* Phones: the menu NO LONGER stacks above the report. The old way gave it 40vh — measured
   on a 375×812 screen that is 325px, leaving the iframe 467px and the number tables squeezed to 312px. Now it is a
   drawer that slides out over the report, which keeps its full height; at the top there is only a 52px bar. */
@media(max-width:720px){
  body{display:block}
  .mobar{display:flex;align-items:center;gap:6px;height:52px;padding:0 6px;background:#16123F;color:#fff}
  .mobar b{flex:1;min-width:0;font-size:14px;font-weight:600;line-height:1.25;max-height:36px;overflow:hidden}
  .mobtn{flex:0 0 auto;width:44px;height:44px;border:0;border-radius:8px;background:none;color:#fff;font-size:20px;line-height:1;cursor:pointer}
  .mobtn:active{background:rgba(255,255,255,.16)}
  main{height:calc(100% - 52px);padding:8px}
  aside{position:fixed;top:0;left:0;bottom:0;width:min(86vw,300px);flex:0 0 auto;z-index:40;transform:translateX(-100%);transition:transform .18s ease;box-shadow:6px 0 28px rgba(5,12,30,.45)}
  body:not(.thu) aside{transform:none}
  body.thu aside{width:min(86vw,300px)}
  /* A closed drawer must keep its contents so they show immediately when it slides out — undo all the
     hiding rules of the 46px desktop bar. */
  body.thu aside .hd{padding:13px 10px 12px 14px;border-bottom-color:#e6e9f1}
  body.thu aside .hd .tt,body.thu aside nav,body.thu aside .ft,body.thu aside .kyhop,body.thu aside .tim{display:block}
  body.thu aside .gr{display:flex;height:auto;padding:9px 14px 8px;margin-top:6px;background:#eef1f6;color:#4a5675;pointer-events:auto}
  body.thu aside .it{justify-content:flex-start;padding:12px 14px;border-left-width:3px}
  body.thu aside .it .ab{display:none}
  body.thu aside .it .lb{display:flex}
  #nenMenu{display:block;position:fixed;inset:0;z-index:35;background:rgba(6,12,28,.55);border:0}
  body.thu #nenMenu{display:none}
  /* Touch targets: the recommended size for touch screens is 44px. */
  aside .it{min-height:44px;padding:12px 16px}
  aside .gr{min-height:44px;align-items:center}
  aside .kyhop select{min-height:44px;font-size:16px}
  #nutThu{width:44px;height:44px;font-size:18px}
}</style></head><body>
<div class="mobar">
  <button class="mobtn" id="nutMo" type="button" aria-label="Open menu" aria-expanded="false" aria-controls="menuBo">&#9776;</button>
  <b>${esc(titleOf(picked))}</b>
</div>
<div id="nenMenu"></div>
<aside id="menuBo">
  <div class="hd">
    <div class="tt"><b>${esc(set.ten || mSet[1])}</b>${set.moTa ? `<span>${esc(set.moTa)}</span>` : ''}</div>
    <button class="nut" id="nutThu" type="button" aria-expanded="true">«</button>
  </div>
  ${periodBox}
  ${showSearch ? '<div class="tim"><input id="timBc" type="search" placeholder="Find a report…" aria-label="Find a report" autocomplete="off"></div>' : ''}
  <nav>${menu}</nav>
  <div class="ft">${menuFoot}</div>
</aside>
<main>
  <iframe id="khung" data-src="${esc(src)}" title="${esc(titleOf(picked))}"></iframe>
  <div id="dangTai"><div>
    <div class="sp"></div>
    <p>Loading report…</p>
    <small>The first load can take up to one minute.</small>
  </div></div>
  <div id="loiKhung" hidden><div class="hop">
    <b>${esc(titleOf(picked))}</b>
    <p>This report cannot be displayed here. Open it in a new tab.</p>
    <a class="mo" href="${esc(src)}" target="_blank" rel="noopener">Open in new tab</a>
  </div></div>
  <noscript><div class="hop"><a class="mo" href="${esc(src)}">Open report</a></div></noscript>
</main>
<script>
(function () {
  // Changing period: keep the path AS IS (so it is still the report being viewed), only change the parameter.
  var sel = document.getElementById('ky');
  if (!sel) return;
  sel.addEventListener('change', function () {
    location.href = location.pathname + (this.value ? '?period=' + encodeURIComponent(this.value) : '');
  });
})();
(function () {
  // Menu collapse / expand button. Reports are very wide, so sometimes they need the full width;
  // remember the choice in localStorage so people who like it collapsed do not have to collapse it every time they open the workspace.
  var button = document.getElementById('nutThu');
  var openButton = document.getElementById('nutMo');
  var backdrop = document.getElementById('nenMenu');
  var STORE_KEY = 'dixi-bo-thu';
  var NARROW = 900;        // below this the sidebar takes nearly 30% of the width and the report toolbar wraps
  var DT = 720;         // below this the sidebar is a DRAWER, not a column
  var ownChoice = null;    // null = the user has NOT chosen yet, follow the window width
  function isPhone() { return window.innerWidth <= DT; }
  function setFolded(folded) {
    document.body.classList.toggle('thu', folded);
    button.textContent = folded ? '»' : '«';
    button.title = folded ? 'Open menu' : 'Collapse menu';
    button.setAttribute('aria-label', button.title);
    button.setAttribute('aria-expanded', folded ? 'false' : 'true');
    if (openButton) openButton.setAttribute('aria-expanded', folded ? 'false' : 'true');
  }
  // Once the user has clicked, RESPECT that choice, even when the window is resized.
  // If they never clicked, follow the width: on narrow screens the menu opens already collapsed.
  try { var savedFold = localStorage.getItem(STORE_KEY); if (savedFold === '0' || savedFold === '1') ownChoice = savedFold === '1'; } catch (e) { /* ignore */ }
  // On phones the drawer is ALWAYS closed when the page opens, even if the user left the menu open
  // on desktop: a choice made on a 1600px screen must not cover the report on a 375px screen.
  function followScreen() { setFolded(isPhone() ? true : (ownChoice === null ? window.innerWidth < NARROW : ownChoice)); }
  followScreen();
  function toggle() {
    var folded = !document.body.classList.contains('thu');
    setFolded(folded);
    if (isPhone()) return;   // closing / opening on a phone only applies to this view
    ownChoice = folded;
    try { localStorage.setItem(STORE_KEY, folded ? '1' : '0'); } catch (e) { /* storage blocked, fine */ }
  }
  button.addEventListener('click', toggle);
  if (openButton) openButton.addEventListener('click', toggle);
  if (backdrop) backdrop.addEventListener('click', function () { setFolded(true); });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && isPhone() && !document.body.classList.contains('thu')) setFolded(true);
  });
  var wasPhone = isPhone();
  window.addEventListener('resize', function () {
    var isPhoneNow = isPhone();
    if (isPhoneNow !== wasPhone) { wasPhone = isPhoneNow; return followScreen(); }   // mode changed, re-layout
    if (!isPhoneNow && ownChoice === null) followScreen();
  });
})();
(function () {
  // Report search box (UI review 12.12.2026, item 5) — shown only when the workspace has more than 6 reports.
  var o = document.getElementById('timBc');
  if (!o) return;
  o.addEventListener('input', function () {
    var q = o.value.trim().toLowerCase();
    var ns = document.querySelectorAll('aside nav .gr');
    var its = document.querySelectorAll('aside nav .it');
    for (var i = 0; i < its.length; i++) {
      var nm = (its[i].querySelector('.nm') || its[i]).textContent.toLowerCase();
      its[i].classList.toggle('an', !!q && nm.indexOf(q) < 0);
    }
    for (var j = 0; j < ns.length; j++) {
      var ds = document.getElementById(ns[j].getAttribute('aria-controls'));
      if (!ds) continue;
      var left = ds.querySelectorAll('.it:not(.an)').length;
      ns[j].style.display = q && !left ? 'none' : '';
      if (q) ds.hidden = !left; else ds.hidden = ns[j].getAttribute('aria-expanded') === 'false';
    }
  });
})();
(function () {
  // Collapse / expand each report group. Multi-group workspaces make the menu taller than the screen, needing a scroll to
  // see the lower groups. Remember the choice PER WORKSPACE: collapsing a group in one workspace does not affect another.
  var STORE_KEY = 'dixi-nhom-thu.' + ${JSON.stringify(mSet[1])};
  var savedFold = {};
  try { var t = JSON.parse(localStorage.getItem(STORE_KEY) || '{}'); if (t && typeof t === 'object') savedFold = t; } catch (e) { /* ignore */ }
  var ns = document.querySelectorAll('aside nav .gr');
  for (var i = 0; i < ns.length; i++) (function (button) {
    var ds = document.getElementById(button.getAttribute('aria-controls'));
    var groupName = button.getAttribute('data-gr');
    function setFolded(folded) {
      button.setAttribute('aria-expanded', folded ? 'false' : 'true');
      button.title = folded ? 'Expand group' : 'Collapse group';
      if (ds) ds.hidden = !!folded;
    }
    // The group containing the report BEING VIEWED is always open: collapsing it would make the viewer lose track of where they are.
    setFolded(button.getAttribute('data-dangmo') ? false : savedFold[groupName] === 1);
    button.addEventListener('click', function () {
      var folded = button.getAttribute('aria-expanded') === 'true';   // open -> click collapses
      setFolded(folded);
      savedFold[groupName] = folded ? 1 : 0;
      try { localStorage.setItem(STORE_KEY, JSON.stringify(savedFold)); } catch (e) { /* ignore */ }
    });
  })(ns[i]);
})();
(function () {
  // The public gateway sets CSP 'frame-ancestors none', which blocks ALL framing, even
  // a page framing a page of its own (measured 30.11.2026); a gateway that sets 'self' lets the iframe
  // work normally. Here we DETECT it from THIS page's own headers instead of hardcoding the
  // domain: once the CSP is relaxed this block turns itself off, no code change needed.
  // That is also why src is assigned AFTER detection — framing first and being blocked afterwards wastes tens of MB of download.
  var k = document.getElementById('khung');
  var src = k.getAttribute('data-src');
  // Remove the waiting panel once the report has loaded. The report builds its own overlay while
  // decompressing, so handing over at exactly this moment is seamless, with no flash of white background.
  function endWait() { var d = document.getElementById('dangTai'); if (d && d.parentNode) d.parentNode.removeChild(d); }
  function embed() { k.addEventListener('load', endWait); k.src = src; }
  function openDirect() {
    endWait();
    if (k.parentNode) k.parentNode.removeChild(k);
    var errorBox = document.getElementById('loiKhung');
    if (errorBox) errorBox.hidden = false;
    var ds = document.querySelectorAll('aside .it');   // the menu becomes a launcher: open directly, in a new tab
    for (var i = 0; i < ds.length; i++) {
      var t = ds[i].getAttribute('data-thang');
      if (!t) continue;
      ds[i].setAttribute('href', t);
      ds[i].setAttribute('target', '_blank');
      ds[i].setAttribute('rel', 'noopener');
    }
  }
  try {
    fetch(location.href, { cache: 'no-store' }).then(function (r) {
      var csp = (r.headers.get('content-security-policy') || '').toLowerCase();
      var m = /frame-ancestors([^;]*)/.exec(csp);
      // No frame-ancestors declared, or 'self' / '*' already allowed → can be framed.
      if (!m || m[1].indexOf("'self'") >= 0 || m[1].indexOf('*') >= 0) embed();
      else openDirect();
    }).catch(embed);     // if detection fails, frame it anyway and let the browser sort it out
  } catch (e) { embed(); }
})();
</script>
</body></html>`);
  }

  // Live frame status (live.js): fetches today's numbers again when the copy is older than the ttl (force = the frame's
  // Refresh button), then says when it last checked and when the data last changed. Same view rule as /r/<id>.
  const mLive = url.pathname.match(/^\/_live\/([a-z0-9-]+)$/);
  if (req.method === 'GET' && mLive && state[mLive[1]]) {
    if (!cockpit.canView(user, mLive[1].replace(/-preview$/, ''))) return send(403, 'application/json', JSON.stringify({ error: 'No access to this report.' }));
    return live.ensureFresh(mLive[1], { force: url.searchParams.has('force') })
      .then(() => send(200, 'application/json', JSON.stringify(live.status(mLive[1]))))
      .catch((e) => send(500, 'application/json', JSON.stringify({ error: String(e.message || e).slice(0, 200) })));
  }

  // «Download data (Excel)»: the datasets of the file this person may open (row-level security: their own rows only).
  if (req.method === 'GET' && url.pathname === '/_export/xlsx') {
    const id = String(url.searchParams.get('id') || '');
    const period = String(url.searchParams.get('period') || '');
    if (!state[id] || id.endsWith('-preview')) return send(404, 'application/json', JSON.stringify({ error: 'No such report.' }));
    if (!cockpit.canView(user, id)) return send(403, 'application/json', JSON.stringify({ error: 'No access to this report.' }));
    return fileForUser(user, id, period).then((f) => {
      if (!f) return send(404, 'application/json', JSON.stringify({ error: 'No file is available to you for this period.' }));
      const wb = exportx.workbookFor(f);
      if (!wb) return send(422, 'application/json', JSON.stringify({ error: 'This report was uploaded as a file and has no data to export.' }));
      const title = `${cockpit.codeOf(id) || id} ${(REPORTS.find((r) => r.id === id) || {}).title || ''} ${period || cockpit.activePeriod(id) || ''}`.replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, ' ').trim().slice(0, 120);
      res.writeHead(200, { 'content-type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'content-length': wb.buf.length,
        'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'content-disposition': `attachment; filename="report.xlsx"; filename*=UTF-8''${encodeURIComponent(title + '.xlsx')}` });
      res.end(wb.buf);
    }).catch((e) => send(422, 'application/json', JSON.stringify({ error: String(e.message || e).slice(0, 300) })));
  }

  const m = url.pathname.match(/^\/r\/([a-z0-9-]+)$/);
  // A report in Trash: say so plainly instead of a bare 404 that looks like a broken link.
  if (req.method === 'GET' && m && !state[m[1]] && cockpit.inTrash(m[1])) {
    return send(410, 'text/html; charset=utf-8', page('Report deleted', '<h1>This report was deleted</h1><p class="sub">The report is in Trash. Ask the report owner or an admin to restore it.</p><a class="btn" href="../" target="_top">Back to the list</a>', 0));
  }
  if (req.method === 'GET' && m && state[m[1]]) {
    // View permission: a preview uses the original report's permissions.
    if (!cockpit.canView(user, m[1].replace(/-preview$/, ''))) return send(403, 'text/html; charset=utf-8', page('No access', '<h1>You do not have access to this report</h1><p class="sub">Ask the report owner for access.</p><a class="btn" href="../" target="_top">Back to the list</a>', 0));
    // A live report (today's numbers) opens in the live frame: Dixi's own page with the status bar, the report in an
    // iframe below (?frame=1 = the iframe's own request, served as usual below). Must come BEFORE the sandbox header.
    if (!url.searchParams.has('frame') && live.wants(m[1], String(url.searchParams.get('period') || ''))) {
      return send(200, 'text/html; charset=utf-8', live.framePage(m[1], { search: url.search, edit: cockpit.canEdit(user, m[1].replace(/-preview$/, '')) }));
    }
    if (canSandbox(m[1])) res.setHeader('content-security-policy', `${res.getHeader('content-security-policy')}; ${SANDBOX_CSP}`);
    // Direct queries (live.js): fetch today's numbers again when the copy is older than the ttl, then serve as usual.
    // ?refresh=1 skips the ttl (not more than once per 10 s); the live frame uses /_live/<id>?force=1 for its button.
    const serve = () => {
      const wantedPeriod = cockpit.resolveKey(m[1], String(url.searchParams.get('period') || '')) || String(url.searchParams.get('period') || '');
      const f = cockpit.resolvePath(m[1], wantedPeriod);
      if (!f) {
        // Two completely different situations that used to share ONE page: (a) the report is being built
        // — wait and it will come; (b) the link points to a period the app does not have — no amount of waiting helps.
        // The old page said «building · Ready» for both: self-contradictory, and it made people sit
        // waiting for something that would never come.
        const periodList = ((cockpit.listPeriods && cockpit.listPeriods(m[1])) || []).map((x) => x.date);
        if (wantedPeriod && periodList.length && periodList.indexOf(wantedPeriod) < 0) {
          return send(404, 'text/html; charset=utf-8', page('Period not found',
            `<h1>This period is not available</h1>`
            + `<p class="sub">The link points to period ${esc(wantedPeriod)}. The latest period is ${esc(periodList[0])}.</p>`
            + `<a class="btn" href="?period=${encodeURIComponent(periodList[0])}">Open period ${esc(periodList[0])}</a> `
            + `<a class="btn" href="../" target="_top">Back to the list</a>`, 0));
        }
        // Empty `step`: do not print a middle dot in the sentence: «Ready · .» looks like an error.
        const step = String(state[m[1]].step || '');
        return send(200, 'text/html; charset=utf-8', page('Refreshing',
          `<h1>The report is refreshing</h1>`
          + `<p class="sub">${esc(PHASE[state[m[1]].phase])}${step ? ' · ' + esc(step) : ''}. This page reloads automatically.</p>`
          + `<a class="btn" href="../" target="_top">Back to the list</a>`, 15));
      }
      // Row-level security (rls.js, the row-level security design notes): a scoped viewer gets a file holding ONLY their rows,
      // built from the period's kept data. Never fall back to the full file: no kept data = refuse.
      // ?as=<email> (report owner / admin only) shows exactly the file that person would receive.
      const baseId = m[1].replace(/-preview$/, '');
      const asEmail = String(url.searchParams.get('as') || '').trim().toLowerCase();
      let scope = null;
      if (rls.isOn(m[1])) {
        if (asEmail) {
          if (!cockpit.canOwn(user, baseId)) return send(403, 'text/html; charset=utf-8', page('No access', '<h1>Only the report owner can view the report as another user</h1><a class="btn" href="../" target="_top">Back to the list</a>', 0));
          if (!cockpit.canView({ email: asEmail }, baseId)) return send(403, 'text/html; charset=utf-8', page('No access', `<h1>${esc(asEmail)} cannot open this report</h1><p class="sub">This user does not have view access.</p><a class="btn" href="../" target="_top">Back to the list</a>`, 0));
          scope = rls.scopeFor({ email: asEmail }, baseId);
        } else scope = rls.scopeFor(user, baseId);
      }
      const sendFile = (f) => {
        // «Print / Save as PDF»: the same file plus a tiny script that opens the browser's print dialog once the report
        // has finished loading its data (the builder's loading overlay is gone). Never cached, never compressed.
        if (url.searchParams.get('print') === '1') {
          const js = '<script>(function(){var n=0,t=setInterval(function(){n++;if(!document.getElementById("__pack_loading__")||n>60){clearInterval(t);setTimeout(function(){window.print()},700)}},250)})()</script>';
          const buf = Buffer.concat([brandmark.withTail(fs.readFileSync(f)), Buffer.from(js)]);
          res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'content-length': buf.length, 'cache-control': 'no-store' });
          return res.end(buf);
        }
        const st = fs.statSync(f);
        // Reports are 17–42 MB. They used to be served raw + no-store: every reopen downloaded
        // all those bytes again. Now: ETag by (size, modification time) so the next time returns 304, and use the
        // precompressed copy if there is one (compressed in the background after the first open, see ensureGz — never blocks someone waiting).
        const etag = `"${st.size.toString(36)}-${Math.round(st.mtimeMs).toString(36)}${brandmark.on() ? '-b' : ''}"`;   // -b: holds the badge
        const cacheHdr = 'private, max-age=0, must-revalidate';
        const t0 = Date.now();
        const period = wantedPeriod;
        const gz = `${f}.gz`;
        const gzReady = fs.existsSync(gz);
        const wantGz = /\bgzip\b/.test(String(req.headers['accept-encoding'] || ''));
        // Every serve writes one line (a ring buffer in RAM). This is the only place that can answer
        // "is opening a big report slow because it is not compressed or because of CPU" — the build log does not touch this.
        // A live page that loads itself again because its numbers changed (live.js, &v=) is not somebody opening the report.
        const wantsFrame = url.searchParams.has('frame') && url.searchParams.has('v');
        const recordServe = (status, encoding, bytes, gzStarted) => {
          if (wantsFrame) return;
          const msHeader = Date.now() - t0;
          let recorded = false;
          const done = () => { if (recorded) return; recorded = true; logServe({
            luc: new Date().toISOString(), lucVN: vnStamp(Date.now()),
            id: m[1], ky: period, ai: String(user.email || ''), status, encoding, bytes,
            msHeader, msXong: Date.now() - t0, gzCoSan: gzReady, gzBatDau: !!gzStarted,
          }); };
          if (status === 304) return done();
          res.on('finish', done);        // 'finish' = the last byte has been pushed, network time included
          res.on('close', done);
      };
      if (req.headers['if-none-match'] === etag) {
        res.writeHead(304, { etag, 'cache-control': cacheHdr });
        recordServe(304, wantGz ? 'gzip' : 'plain', 0, false);
        return res.end();
      }
      if (wantGz && gzReady) {
        const gst = fs.statSync(gz);
        if (brandmark.gzOk(gz, st)) {
          res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'content-encoding': 'gzip', 'content-length': gst.size, etag, 'cache-control': cacheHdr, vary: 'accept-encoding' });
          recordServe(200, 'gzip', gst.size, false);
          return fs.createReadStream(gz).pipe(res);
        }
      }
      const startedGzip = wantGz && !gzReady;
      if (wantGz) ensureGz(f, gz);
      const size = st.size + brandmark.tail().length;
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'content-length': size, etag, 'cache-control': cacheHdr, vary: 'accept-encoding' });
      recordServe(200, 'plain', size, startedGzip);
      return brandmark.pipeTo(f, res);
      };
      if (!scope) return sendFile(f);
      const periodKey = wantedPeriod || cockpit.activePeriod(m[1]) || '';
      return rls.view(m[1], periodKey, scope).then((fv) => {
        if (!fv) {
          return send(403, 'text/html; charset=utf-8', page('Not available for your data scope',
            '<h1>This period is not available for your data scope</h1>'
            + '<p class="sub">The period was created without row-level security or uploaded as a file. Ask the report owner to review the Sharing tab of this report.</p>'
            + '<a class="btn" href="../" target="_top">Back to the list</a>', 0));
        }
        return sendFile(fv);
      }).catch((e) => {
        console.log(`[rls] ${m[1]} ${periodKey}: could not build the filtered view: ${e.message}`);
        note(m[1], `row-level security: could not build a filtered view: ${String(e.message).slice(0, 300)}`);
        send(500, 'text/html; charset=utf-8', page('Could not prepare the report',
          '<h1>Could not prepare the report for your data scope</h1><p class="sub">The reason is recorded in the report log, available to the report owner.</p>', 0));
      });
    };
    if (live.wants(m[1], String(url.searchParams.get('period') || ''))) {
      // serve runs inside a promise now: an exception there must not become an unhandled rejection (it ends the process).
      return live.ensureFresh(m[1], { force: url.searchParams.has('refresh') }).then(serve).catch((e) => {
        console.log(`[live] ${m[1]}: serving failed after refresh: ${e.message}`);
        if (!res.headersSent) send(500, 'text/html; charset=utf-8', page('Could not open the report', '<h1>Could not open the report</h1><p class="sub">Try again in a few minutes.</p>', 0));
      });
    }
    return serve();
  }
  const isAdmin = userIsAdmin(user);
  if (req.method === 'POST' && url.pathname === '/_preview') {
    if (!isAdmin) return send(403, 'application/json', JSON.stringify({ error: 'You do not have permission to upload a preview.' }));
    // Existing id → a new package for that report. Unknown id → the package of a NEW report, test-built
    // first and only made official when Activate is pressed (same as the browser path).
    const rawId = String(url.searchParams.get('id') || '').toLowerCase();
    const base = findReport(rawId);
    if (base && base.preview) return send(404, 'application/json', JSON.stringify({ error: 'Cannot build a preview of a preview.' }));
    if (!base && !/^[a-z0-9][a-z0-9-]{0,38}$/.test(rawId)) {
      return send(422, 'application/json', JSON.stringify({ error: 'Report code: lowercase letters, digits and hyphens only.' }));
    }
    const chunks = []; let n = 0; let tooBig = false;
    req.on('data', (c) => { n += c.length; if (n > 40 * 1024 * 1024) { tooBig = true; req.destroy(); } else chunks.push(c); });
    req.on('end', () => {
      if (tooBig) return;
      let body;
      try {
        let buf = Buffer.concat(chunks);
        // The sender may gzip a large body (the gateway to the pod limits it to 1 MB); a 40 MB decompression cap guards against zip bombs.
        if (String(req.headers['content-encoding'] || '').toLowerCase() === 'gzip') buf = require('zlib').gunzipSync(buf, { maxOutputLength: 40 * 1024 * 1024 });
        body = JSON.parse(buf.toString('utf8'));
      } catch { return send(400, 'application/json', JSON.stringify({ error: 'Body is not JSON (or decompression failed / over 40 MB).' })); }
      const pid = previewId(rawId);
      if (state[pid] && ['dang-dung', 'cho-dung'].includes(state[pid].phase)) return send(409, 'application/json', JSON.stringify({ error: 'The preview is still running. Upload again when it finishes.' }));
      // Same fence, same bookkeeping as the browser path.
      const result = cockpit.receivePackage(rawId, body.files, {
        by: user.email, title: base ? base.title : '', note: String(body.note || 'uploaded via API'),
      });
      if (result.error) return send(422, 'application/json', JSON.stringify({ error: result.error }));
      return send(200, 'application/json', JSON.stringify({
        ok: true, id: rawId, report: result.preview, preview: result.preview, version: result.version,
        files: result.files, moi: !base, renamed: Object.keys(RENAMES), path: `r/${result.preview}`,
        message: `Received ${result.files} files for ${rawId.toUpperCase()}`
          + `${base ? '' : ' (new report)'}. The preview is running at r/${result.preview}.`
          + ' Review it, then publish it in Dixi.',
      }));
    });
    return;
  }
  if (req.method === 'POST' && url.pathname === '/_preview_discard') {
    if (!isAdmin) return send(403, 'application/json', JSON.stringify({ error: 'No access.' }));
    const pid = previewId(url.searchParams.get('id') || '');
    const i = REPORTS.findIndex(r => r.id === pid && r.preview);
    if (i < 0) return send(404, 'application/json', JSON.stringify({ error: 'This report has no preview.' }));
    if (['dang-dung', 'cho-dung'].includes(state[pid].phase)) return send(409, 'application/json', JSON.stringify({ error: 'The preview is still running. Discard it when it finishes.' }));
    REPORTS.splice(i, 1); delete state[pid];
    cockpit.dropPending(url.searchParams.get('id') || '');
    fs.rmSync(path.join(WORK, pid), { recursive: true, force: true });
    console.log(`[${pid}] ${user.email} discarded the preview`);
    return send(200, 'application/json', JSON.stringify({ ok: true, discarded: pid }));
  }
  // Report serving log — the numbers for deciding "turn on compression" or "ask for more CPU".
  if (req.method === 'GET' && url.pathname === '/_reqlog') {
    if (!isAdminUser(user)) return send(403, 'application/json', JSON.stringify({ error: 'No access.' }));
    const openLog = cockpit.openLog();
    const serve = openLog.dong;
    const servedBy = (f) => serve.filter(f);
    const avgMs = (f) => { const a = servedBy(f); return a.length ? Math.round(a.reduce((n, x) => n + x.msXong, 0) / a.length) : null; };
    const mb = (f) => { const a = servedBy(f); return a.length ? Math.round(a.reduce((n, x) => n + x.bytes, 0) / a.length / 1048576 * 10) / 10 : null; };
    const isGzip = (x) => x.status === 200 && x.encoding === 'gzip';
    const isRaw = (x) => x.status === 200 && x.encoding === 'plain';
    const notModified = (x) => x.status === 304;
    return send(200, 'application/json', JSON.stringify({
      bootLuc: vnStamp(BOOT_AT),
      uptimePhut: Math.round((Date.now() - BOOT_AT) / 60000),
      tongLuot: openLog.tong,
      dangGiu: serve.length,
      theoNgay: openLog.ngay,
      truoc: openLog.truoc,                      // 24 opens before 03.12 10:55, read by hand from a screenshot
      dung: cockpit.buildLog(),           // BUILD history (builds.json book), the latest 400 builds
      trungBinh: {
        gzip: { soLuot: servedBy(isGzip).length, msXong: avgMs(isGzip), mbTrungBinh: mb(isGzip) },
        tho: { soLuot: servedBy(isRaw).length, msXong: avgMs(isRaw), mbTrungBinh: mb(isRaw) },
        ba04: { soLuot: servedBy(notModified).length, msXong: avgMs(notModified) },
      },
      dong: serve.slice().reverse(),
    }, null, 1));
  }

  // Sync from the external store WHILE RUNNING. The books used to be read only at startup,
  // so anyone pushing a report straight to the store had to wait for the next deployment to see it.
  if (req.method === 'POST' && url.pathname === '/_sync') {
    if (!isAdminUser(user)) return send(403, 'application/json', JSON.stringify({ error: 'No access.' }));
    if (!dbx.enabled()) return send(422, 'application/json', JSON.stringify({ error: 'The external store is turned off.' }));
    (async () => {
      const added = [], updated = [];
      const books = {};
      for (const title of cockpit.BOOKS) {
        const b = await dbx.getBook(title);
        if (b) books[title] = b;
      }
      cockpit.applyBooks(books);
      for (const e of cockpit.externalList()) {
        if (state[e.id]) continue;
        REPORTS.push({ id: e.id, title: e.title, external: true });
        state[e.id] = newState();
        fs.mkdirSync(path.join(WORK, e.id), { recursive: true });
        added.push(e.id);
      }
      for (const e of cockpit.reportsBookList()) { if (await addReportFromStore(e)) added.push(e.id); }
      for (const r of REPORTS) {
        if (r.preview) continue;
        const countBefore = cockpit.listPeriods(r.id).length;
        await dbx.restore(r.id, path.join(WORK, r.id, 'periods'), cockpit.MAX_PERIODS);
        if (cockpit.listPeriods(r.id).length <= countBefore) continue;
        updated.push(r.id);
        const st = await dbx.getState(r.id);
        if (st) {
          Object.assign(state[r.id], {
            phase: 'san-sang', activePeriod: st.activePeriod, builtAt: st.builtAt, builtFor: st.builtFor,
            bytes: st.bytes, buildSec: st.buildSec, dataMb: st.dataMb, builtPeakMb: st.builtPeakMb,
          });
        }
        note(r.id, `${user.email} synced from the store: new periods added`);
      }
      const upper = (a) => a.map((x) => String(x).toUpperCase()).join(', ');
      send(200, 'application/json', JSON.stringify({
        ok: true, them: added, capNhat: updated,
        message: (added.length || updated.length)
          ? `Synced${added.length ? ' · added ' + upper(added) : ''}${updated.length ? ' · fetched new builds for ' + upper(updated) : ''}.`
          : 'No changes in the external store.',
      }));
    })().catch((e) => send(500, 'application/json', JSON.stringify({ error: String((e && e.message) || e) })));
    return;
  }

  // Deck export: POST /api/pptx (called by the builder) + GET /api/pptx/selftest (admin checks the app image)
  if (deck.api(req, res, url, user)) return;
  // Write-permission probe on a Unity Catalog Volume: GET /_dbx_probe (admin)
  if (dbx.api(req, res, url, user)) return;
  // Cockpit routes: /_cockpit, /_rebuild (with data period), /_period_*, /_version_activate, /_acl*
  if (connectors.api(req, res, url, user)) return;
  if (explore.api(req, res, url, user)) return;
  if (models.api(req, res, url, user)) return;
  if (email.api(req, res, url, user)) return;
  if (datasets.api(req, res, url, user)) return;
  if (mcp.api(req, res, url, user)) return;
  if (oauth.handleAuthorize(req, res, url, user)) return;
  if (sharelinks.api(req, res, url, user)) return;
  if (rls.api(req, res, url, user)) return;
  if (scopes.api(req, res, url, user)) return;
  if (sources.api(req, res, url, user)) return;
  if (metrics.api(req, res, url, user)) return;
  if (telegram.api(req, res, url, user)) return;
  if (dashboards.api(req, res, url, user)) return;
  if (claudeKit.api(req, res, url, user)) return;
  if (aiChat.api(req, res, url, user)) return;
  if (health.api(req, res, url, user)) return;
  if (usage.api(req, res, url, user)) return;
  if (backup.api(req, res, url, user)) return;
  if (branding.api(req, res, url, user)) return;
  if (cockpit.api(req, res, url, user)) return;
  send(404, 'text/plain', 'not found');
}).listen(PORT, async () => {
  console.log(`dixi listening on port ${PORT}, ${REPORTS.length} reports, daily rebuild at ${REBUILD_AT} ${tz.name()}`);
  console.log(`file tree hash: ${TREE.combined} (${Object.keys(TREE.files).length} files)`);
  // This line must come AFTER the books in the store are loaded (applyBooks below) to continue
  // the old history — so here it is only written to disk temporarily; pushing to the store happens after applyBooks.

  // External store (Unity Catalog Volume): download the books and builds BEFORE deciding whether
  // to rebuild. This is what makes a deployment no longer cost 20 minutes of queries.
  const dbxState = {};
  if (dbx.enabled()) {
    console.log(`[dbx] external store ON: ${dbx.VOLUME_DIR}`);
    try {
      const books = {};
      // The list of books lives in cockpit.BOOKS — the ONE and only place. A book missing there means every
      // redeployment wipes whatever that book holds (app-built reports, workspaces…).
      for (const title of cockpit.BOOKS) {
        const b = await dbx.getBook(title);
        if (b) books[title] = b;
      }
      cockpit.applyBooks(books);
    } catch (e) {
      console.log(`[dbx] reading books FAILED: ${e.message} — using the copy in the source code`);
    }
  }
  // FROM HERE ON books may be written to the store. Placed OUTSIDE `if (dbx.enabled())` and outside try/catch:
  // whether the store is off or reading the books failed, it must still unlock, otherwise every later change only sits
  // on the temp disk and is lost silently at the next deployment.
  cockpit.markReady();
  // Write a «started» line to the startup book. Placed RIGHT AFTER markReady: before that the book
  // may not be pushed to the store yet; writing early means this line only sits on the temp disk and is lost.
  cockpit.logBoot('khoi-dong', `build ${TREE.combined.slice(0, 8)} · ${REPORTS.length} reports`);

  // External (uploaded) reports live in the external.json book, not in reports.json,
  // so they must be added to the list BEFORE downloading periods and before deciding to build.
  for (const e of cockpit.externalList()) {
    if (state[e.id]) continue;
    REPORTS.push({ id: e.id, title: e.title, external: true });
    state[e.id] = newState();
    fs.mkdirSync(path.join(WORK, e.id), { recursive: true });
    console.log(`[app] external report: ${e.id} — ${e.title}`);
  }
  // App-BUILT reports added via the cockpit: the package is in the store, fetch it first, then register.
  for (const e of cockpit.reportsBookList()) await addReportFromStore(e);

  // Previews waiting for Activate. This book used to live in RAM, so every
  // deployment lost it, even a preview that had just cost 10 minutes of queries — while both the package and the build
  // were already in the store. Recreate the report entry here; the restore loop below pulls the build
  // back; NO query is rerun.
  for (const e of cockpit.pendingList()) {
    const pid = previewId(e.id);
    if (state[pid]) continue;
    if (!(await cockpit.restorePkg(e.id, e.v))) {
      cockpit.dropPending(e.id);
      console.log(`[app] dropped preview ${pid}: package ${e.v} is no longer in the store`);
      continue;
    }
    REPORTS.push(Object.assign({
      id: pid, dir: cockpit.pkgDirFor(e.id, e.v), title: String(e.title || e.id),
      preview: e.meta || { by: '', at: 0, version: e.v, files: 0 },
    }, e.heapMb ? { heapMb: e.heapMb } : {}));   // the level the package declares (pending book) — like previewFromPkg
    state[pid] = newState();
    fs.mkdirSync(path.join(WORK, pid), { recursive: true });
    console.log(`[app] restored a preview waiting for activation: ${pid} (${e.v})`);
  }

  // The SELECTED package of each report: also in the store, also lost from the pod disk on every
  // deployment. The loop just above only restores packages of PREVIEWS waiting for activation, so
  // before 27.11.2026 a report with its own selected package was still silently built with the package in the app source code
  // on the first scheduled build after each deployment. It must run BEFORE the build-decision loop
  // below, otherwise the startup build itself would use the wrong package.
  try {
    const restored = await cockpit.restoreActivePkgs();
    for (const x of restored.lay) {
      console.log(`[app] restored the active package: ${x.id}/${x.v}`);
      if (state[x.id]) note(x.id, `startup: restored package ${x.v} from the store`);
    }
    for (const x of restored.thieu) {
      console.log(`[app] selected package ${x.id}/${x.v} is NOT in the store`);
      if (state[x.id]) note(x.id, `startup: package ${x.v} is not in the store — builds will use the package in the app source code`);
    }
  } catch (e) {
    console.log(`[app] restoring the active package FAILED: ${e.message}`);
  }

  // A name the user set wins over the name in the package and in the book — once set, upgrading the package
  // or re-adding an old report does not lose the name.
  for (const r of REPORTS) {
    const t = cockpit.titleOf(r.id.replace(/-preview$/, ''));
    if (t) r.title = t;
  }

  if (dbx.enabled()) {
    for (const r of REPORTS) {
      try {
        const n = await dbx.restore(r.id, path.join(WORK, r.id, 'periods'), cockpit.MAX_PERIODS);
        if (n) dbxState[r.id] = await dbx.getState(r.id);
      } catch (e) { console.log(`[dbx] ${r.id}: download FAILED: ${e.message}`); }
    }
  }
  // Startup: PREVIOUSLY both reports were rebuilt every time, so each deployment meant
  // ~20 minutes of Databricks queries even if nobody opened anything. Now look at the period store on disk before deciding
  // (18/11/2026) — with persistent storage or an external store a deployment costs almost nothing:
  //   · today's period already exists     → do not build, only rebuild the state for the cockpit UI
  //   · no period at all                  → build now, otherwise there is nothing to serve
  //   · old periods, and it is time       → build (today's scheduled build)
  //   · old periods, not time yet         → wait for the schedule, serve the old period meanwhile
  for (const r of REPORTS) {
    fs.mkdirSync(path.join(WORK, r.id), { recursive: true });
    const ps = cockpit.listPeriods(r.id);
    // «Built today» is not the same as «period of today exists»: a report of yesterday's or last month's numbers keeps the
    // same period for a day or a month, so look at when it was read too.
    const currentPeriod = newestPeriod(r), thisPeriod = ps.find((x) => x.date === currentPeriod);
    const hasToday = !!thisPeriod && (currentPeriod === vnDate() || vnStamp(thisPeriod.at).slice(0, 10) === vnDate());
    if (ps.length) {
      const newest = ps.find((x) => x.date === cockpit.newestPeriod(r.id, ps)) || ps[0];   // listPeriods sorts the newest period first
      Object.assign(state[r.id], {
        phase: 'san-sang', builtFor: newest.date, builtAt: newest.at, bytes: newest.bytes, activePeriod: newest.date,
      });
      note(r.id, `startup: found ${ps.length} ${ps.length === 1 ? "period" : "periods"} on disk, newest ${newest.date}`);
    }
    // A preview has no schedule and does not build itself: it only waits for someone to press Activate.
    // Without this line a preview that had not finished building would rerun on every startup.
    if (r.preview) continue;
    if (hasToday) note(r.id, `startup: period ${currentPeriod} already exists, not rebuilding`);
    else if (!ps.length) enqueue(r.id, { by: 'app startup' });
    else { const n = cockpit.nextRun(r.id); note(r.id, `startup: serving period ${ps[0].date}; ${n ? `next run ${n.date} ${n.time}` : 'no schedule'}`); }
  }
  tick();                                              // runs that came due while the app was down
  backfill.resume();

  // Real build stats (how many minutes, how many MB of raw data, peak memory) live in
  // state.json on the volume — the downloaded file only tells the date and size. Patch them back so the cockpit UI
  // does not show wrong numbers; do NOT touch phase, since a build may be queued.
  for (const r of REPORTS) {
    const st = dbxState[r.id];
    if (!st) continue;
    const { activePeriod, builtAt, builtFor, bytes, buildSec, dataMb, builtPeakMb } = st;
    Object.assign(state[r.id], { activePeriod, builtAt, builtFor, bytes, buildSec, dataMb, builtPeakMb });
    // Old periods downloaded from the store have no build timestamp (a new feature) — patch it from state so
    // the "Available periods" table does not show the download time as the build time.
    const periodStamp = activePeriod && builtAt ? path.join(WORK, r.id, 'periods', `${activePeriod}.json`) : '';
    if (periodStamp && !fs.existsSync(periodStamp)) {
      try { fs.writeFileSync(periodStamp, JSON.stringify({ builtAt, bytes, nguon: 'from the store' }), 'utf8'); } catch (e) { /* ignore */ }
    }
  }
  setInterval(tick, Math.max(250, Number(process.env.DIXI_TICK_MS) || 60000));   // every minute; tests look more often
});
