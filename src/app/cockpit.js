'use strict';
// cockpit.js — the Dixi cockpit page + 4 feature groups added on top (17/11/2026).
// No query / report-build logic here: that still lives entirely in server.js.
//
//   1. DATA PERIODS  each build is kept by data date (run_date) in WORK/<id>/periods/<date>.html;
//                   pick which period is the official one, delete periods you don't need. Keeps at most MAX_PERIODS periods (default 4).
//   2. PACKAGE VERSIONS  every report package uploaded is recorded in the version ledger; activating a version makes
//                   the next build use that package. Version "src" = the package in the app source, always present, cannot be deleted.
//   3. ACCESS       who can view which report (public to the whole organization, or a list of emails). Admins can always view.
//   4. LOG          read each report's build log right on the cockpit page.
//
// DISK NOTE: the sandbox disk is TEMPORARY. Without DATA_DIR, the version ledger, access and built periods
// live in WORK and are LOST when the pod restarts — the app then falls back to the source package + access in acl.json.
// For durable access, write it into the source acl.json (the cockpit page has a button to download that file).

const fs = require('fs');
const path = require('path');
const datamodel = require('./datamodel.js');   // scans out the report's data structure

// Name shown in the left bar. Taken from an env variable so ONE engine build can serve many
// installs without forking the code — the default keeps the old
// text so the running app does not change.
// Sanitize right when reading the env variable, do NOT escape while building the page: this file's `esc`
// lives in cockpit-ui/ (browser side); calling it in server scope throws
// «esc is not defined» mid page-build — the page hangs until the gateway returns 504
// (actually hit on 08.12.2026 while building a second install).
const cleanName = (s) => String(s || '').replace(/[<>&"'`]/g, '').trim();
// App name, subtitle, organization, logo, favicon, colours: branding.js (Settings → Branding over APP_TITLE,
// APP_SUB, DIXI_ORG_NAME and the build's brand kit). Read per page, so a change shows on the next load.
const branding = require('./branding.js');
const extensions = require('./extensions.js');   // optional extension modules (DIXI_EXTENSIONS): limits, Settings cards, About card — docs/extensions.md
const { fitCss, TIP_JS } = require('./dixi-ui.js');   // compact tables, the same rules as the framed pages
const runtimes = require('./runtimes.js');   // how long refreshes take
const TZ = require('./tz.js');               // the installation's clock
const atomic = require('./atomic.js');       // a full disk or a crash never leaves a half-written ledger
const PERIOD = require('./period.js');          // which dates a refresh reads (reports with a connection)
// Subtitle next to the app name — empty by default (plain Dixi).
// ── Dixi: customer organization and accepted email domains — set in .env, not hard-coded ──
//   DIXI_ORG_NAME        name shown in «Everyone at …» (default "your organization")
//   DIXI_EMAIL_DOMAINS   email domains that may be granted access, comma-separated, subdomains included
//                        (acme.com accepts a@acme.com and a@hn.acme.com). Empty = accept any domain.
const ORG_ = () => branding.org();
const DIXI_DOMAINS = String(process.env.DIXI_EMAIL_DOMAINS || '').toLowerCase().split(',')
  .map((s) => s.trim().replace(/^@/, '')).filter((s) => /^[a-z0-9.-]+$/.test(s));
const DOMAIN_ALT = DIXI_DOMAINS.map((d) => d.replace(/\./g, '\\.')).join('|');
const EMAIL_OK_SRC = DIXI_DOMAINS.length ? '@([a-z0-9-]+\\.)*(' + DOMAIN_ALT + ')$' : '@[^\\s@]+$';
const DOMAIN_OK_SRC = DIXI_DOMAINS.length ? '^([a-z0-9-]+\\.)*(' + DOMAIN_ALT + ')$' : '^[a-z0-9-]+(\\.[a-z0-9-]+)+$';
const EXAMPLE_DOMAIN = DIXI_DOMAINS[0] || 'example.com';
const DOMAIN_TEN = DIXI_DOMAINS.length ? DIXI_DOMAINS.join(', ') : 'any domain';
// The cockpit page reads these values via window.DIXI_CFG (cockpit-ui/ is static code, cannot interpolate).
// Sign out button (12.12.2026): sign-in is handled by the proxy in front, so sign-out is also a proxy address
// — oauth2-proxy: «/oauth2/sign_out?rd=/». If not set, the account menu keeps the «close the browser» sentence.
const LOGOUT_URL = String(process.env.DIXI_LOGOUT_URL || '').trim().replace(/[<>"'`\s]/g, '').slice(0, 300);
// Sign-in link for guests (14.12.2026): one address serves guests and signed-in people alike; a guest who
// signs in comes back to the same page with more functions. oauth2-proxy: «/oauth2/start?rd=/app/». Empty = no button.
const LOGIN_URL = String(process.env.DIXI_LOGIN_URL || '').trim().replace(/[<>"'`\s]/g, '').slice(0, 300);
// Live demo: the locked pages invite a guest to «Get your admin copy» — only where this install offers trial copies
// (the try container shares DIXI_TRY_SECRET; DIXI_TRY_URL overrides). A customer's own guest page says «Sign in» instead.
const TRY_URL = String(process.env.DIXI_TRY_URL || (process.env.DIXI_TRY_SECRET ? '../try/' : '')).trim().replace(/[<>"'`\s]/g, '').slice(0, 300);
// The product's public website (17.12.2026), set only on Dixi's own instance (DIXI_SITE_URL=https://usedixi.com): the
// top-left logo links to it and the account menu lists its Pricing, Terms, Privacy and Security pages. Empty on a
// customer's install: their readers have no use for our price list.
const SITE_URL = (/^https?:\/\/[^\s<>"'`]+$/.test(String(process.env.DIXI_SITE_URL || '').trim()) ? String(process.env.DIXI_SITE_URL).trim() : '').replace(/\/+$/, '').slice(0, 200);
// Signed in through Dixi's own sign-in page (signin.js, user.via = form | sso): Sign out goes to _signout unless DIXI_LOGOUT_URL says otherwise.
const DIXI_CFG_JSON = (user) => JSON.stringify({ tzName: TZ.name(), org: ORG_(), emailOk: EMAIL_OK_SRC, domainOk: DOMAIN_OK_SRC, viDu: EXAMPLE_DOMAIN, domains: DOMAIN_TEN, logout: LOGOUT_URL || (user && user.via ? '_signout' : ''), login: LOGIN_URL, tryUrl: TRY_URL, site: SITE_URL })
  .replace(/</g, '\\u003c');

let ctx = null;
let DATA = '';
let EPHEMERAL = true;
let acl = {};
let versions = {};
let sched = {};
// Keep few periods: a large report is ~42 MB per copy, and a build also needs a few hundred MB of temp disk for raw JSON.
const MAX_PERIODS = Math.max(1, Number(process.env.MAX_PERIODS || 3));      // days with data kept per report
const KEEP_RUNS_DAYS = Math.max(1, Number(process.env.DIXI_KEEP_RUNS_DAYS || 14));   // how long EVERY run of a day is kept; then the last one
const KEEP_OLD_DAYS = Math.max(1, Number(process.env.DIXI_KEEP_REPLACED_DAYS || 30)); // versions of past dates replaced on purpose
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const VER_RE = PERIOD.VER_RE;                    // a day, or a day + scheduled time (several versions a day)
// Uploading a prebuilt copy: the pod gateway blocks ~1 MB per request, so it must be chunked.
const CHUNK_MAX = 1024 * 1024;              // cap for ONE chunk reaching the app (client sends ~800 KB)
const UPLOAD_MAX = 48 * 1024 * 1024;        // cap for the whole COMPRESSED package
const UPLOAD_MAX_RAW = 80 * 1024 * 1024;    // cap after decompression — blocks zip bombs
const uploadsDir = () => path.join(ctx.WORK, '_uploads');
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
// Can people with edit access upload / activate PACKAGES (code running on the server)? Default no — admins only.
const EDITOR_PKG = process.env.DIXI_EDITOR_PACKAGES === '1';

// ── ledgers on disk ──────────────────────────────────────────────────────────
const aclFile = () => path.join(DATA, 'acl.json');
const versionsFile = () => path.join(DATA, 'versions.json');
const schedFile = () => path.join(DATA, 'schedule.json');
const readJson = (f, fallback) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return fallback; } };
// Until the ledgers on the store have finished loading, EVERY push to the store is DEFERRED.
// Why: `init()` reads ledgers from DATA — and DATA sits inside WORK, so it is blank after every
// deploy — then the server takes requests RIGHT AWAY, while loading ledgers from the store (`applyBooks`) runs later.
// Whoever opens the cockpit in those few seconds makes `actAs()` write `visits = {exactly one person}` and push it
// to the store, wiping the old ledger. Measured 03.12.2026: `seen.json` had only 1 person left, exactly the earliest
// opener after that deploy — everyone else vanished and got labelled "never signed in".
// Writing to DISK still happens immediately; only the store push is deferred.
let booksReady = false;
const toPush = new Set();
/** Write a ledger to disk; `mirror` = also send it to the external store (volume) if a store hook exists. */
const writeJson = (f, v, mirror) => {
  try { atomic.writeFile(f, JSON.stringify(v, null, 1)); }
  catch (e) { console.log(`[cockpit] could not write ${f}: ${e.message}`); }
  if (mirror === false) return;
  if (!booksReady) { toPush.add(path.basename(f)); return; }
  if (ctx && ctx.store && ctx.store.putBook) ctx.store.putBook(path.basename(f), v);
};
/** server.js calls this exactly ONCE at startup: after `applyBooks` finishes, or as soon as it knows
 *  for sure there is no store to read. Only from then on may ledgers be written to the store.
 *  The re-push READS FROM DISK by name rather than using the deferred value: `applyBooks` assigns a new variable
 *  (`visits = Object.assign({}, visits, …)`) instead of mutating in place, so the old reference is the copy
 *  from BEFORE the merge — pushing it to the store would lose exactly what was just rescued. */
function markReady() {
  if (booksReady) return;
  booksReady = true;
  for (const name of toPush) {
    const v = readJson(path.join(DATA, name), null);
    if (v !== null && ctx && ctx.store && ctx.store.putBook) ctx.store.putBook(name, v);
  }
  if (toPush.size) console.log(`[cockpit] pushing ${toPush.size} ledger(s) deferred at startup to the store`);
  toPush.clear();
}
// ── EXTERNAL reports ─────────────────────────────────────────────────────────
// Some reports are built by an external engine (e.g. python); this app is Node and the app image has
// no python, so it CANNOT build them — it only serves the HTML copy people upload.
// The list lives on the volume (books/external.json), not in the source reports.json:
// that way reports can be added without redeploying the app.
let external = [];
const externalFile = () => path.join(DATA, 'external.json');
function externalList() { return external.slice(); }
function setExternal(list) {
  const seen = new Set();
  external = (list || [])
    .filter((e) => e && /^[a-z0-9][a-z0-9-]{0,38}$/.test(String(e.id || '')) && !seen.has(e.id) && seen.add(e.id))
    .map((e) => ({ id: String(e.id), title: String(e.title || e.id).slice(0, 120), note: String(e.note || '').slice(0, 200) }))
    .slice(0, 40);
  writeJson(externalFile(), external);
  return external;
}

/** Read a whole package folder into [{path, content}] — relative paths, / separators as in a zip. */
function readTree(root) {
  const out = [];
  const walk = (folder, prefix) => {
    for (const name of fs.readdirSync(folder)) {
      const day = path.join(folder, name);
      const st = fs.statSync(day);
      if (st.isDirectory()) walk(day, `${prefix}${name}/`);
      else if (st.size <= 8 * 1024 * 1024) out.push({ path: `${prefix}${name}`, content: fs.readFileSync(day, 'utf8') });
    }
  };
  walk(root, '');
  return out;
}
/** Re-read one ledger from the store; returns null if it cannot be read so the caller decides. */
async function storeBook(name) {
  if (!(ctx.store && ctx.store.getBook)) return null;
  try {
    const x = await ctx.store.getBook(name);
    return Array.isArray(x) ? x : null;
  } catch (e) { return null; }
}
/** Remove EXACTLY one entry from the external ledger. Re-read the ledger on the store before writing: the list in
 *  RAM may be older, and overwriting the whole ledger with an old copy deletes other people's reports
 *  (18.11.2026: activating one report's package wiped out a completely unrelated report). */
async function dropFromExternalBook(id) {
  const xa = await storeBook('external.json');
  const root = xa || external;
  return setExternal(root.filter((e) => e && e.id !== id));
}
/** Remove exactly one entry from the self-built reports ledger. */
async function dropFromReportsBook(id) {
  const xa = await storeBook('reports.json');
  return setReportsBook((xa || reportsBook).filter((e) => e && e.id !== id));
}
/** Edit one entry in the external ledger (name, note) without touching the other entries. */
async function editExternalBook(id, edit) {
  const xa = await storeBook('external.json');
  const root = xa || external;
  if (!root.some((e) => e && e.id === id)) return null;
  return setExternal(root.map((e) => (e.id === id ? Object.assign({}, e, edit) : e)));
}
/** Add / update one entry in the self-built reports ledger, also re-reading the store ledger first. */
async function addToReportsBook(entry) {
  const xa = await storeBook('reports.json');
  const root = xa || reportsBook;
  return setReportsBook(root.filter((e) => e && e.id !== entry.id).concat([entry]));
}

// ── Reports the APP BUILDS ITSELF, added at runtime ──────────────────────────
// Unlike "external" reports, the app DOES run queries and builds, so the whole code package must be kept.
// Separate ledger (books/reports.json); packages are stored as a single blob at books/packages/<id>/<v>.json
// — one file per package, fetched in one go, instead of 27 round trips for 27 files.
let reportsBook = [];
// ── Trash (14.12.2026) ───────────────────────────────────────────────────────
// Deleting a report moves it here instead of erasing it: its periods move to WORK/_trash/<id>, its book entry is kept
// in trash.json, and everything keyed by its id (access, row-level security rules, schedule, share links, code,
// versions) is simply left in place — so Restore brings the report back exactly as it was. Items older than
// TRASH_DAYS are erased for good. trash.json is in BOOKS so it survives deploys.
const TRASH_DAYS = 30;
let trash = [];
const trashFile = () => path.join(DATA, 'trash.json');
const trashDir = (id) => path.join(ctx.WORK, '_trash', id);
function setTrash(list) { trash = (list || []).filter((x) => x && x.id).slice(-200); writeJson(trashFile(), trash); return trash; }
const inTrash = (id) => trash.some((x) => x.id === String(id || '').toLowerCase());
let trashCheckedAt = 0;
/** Erase items older than TRASH_DAYS — at most once an hour (called when the cockpit page loads). */
function emptyTrash() {
  if (Date.now() - trashCheckedAt < 3600000) return;
  trashCheckedAt = Date.now();
  const cutoff = Date.now() - TRASH_DAYS * 86400000;
  const expired = trash.filter((x) => x.at < cutoff);
  if (!expired.length) return;
  for (const x of expired) { try { fs.rmSync(trashDir(x.id), { recursive: true, force: true }); } catch (e) { /* ignore */ } }
  setTrash(trash.filter((x) => x.at >= cutoff));
  console.log(`[cockpit] trash: erased ${expired.length} item(s) older than ${TRASH_DAYS} days`);
}
/** What this person sees in Trash: admins everything, owners what they owned. */
function trashOf(user) {
  const e = mail(user && user.email);
  const ad = ctx.isAdmin(user);
  return trash.filter((x) => ad || (x.chu || []).map(mail).includes(e)).map((x) => ({
    id: x.id, ma: codeOf(x.id), title: x.title, loai: 'report', by: x.by, at: x.at,
    conLai: Math.max(0, Math.ceil((x.at + TRASH_DAYS * 86400000 - Date.now()) / 86400000)),
  })).sort((a, b) => b.at - a.at);
}
let pendingPkg = {};        // uploaded packages, in preview, waiting for Activate
// File name must MATCH the ledger name on the store (writeJson syncs by basename).
const pendingFile = () => path.join(DATA, 'pending.json');
// User-set name, overriding the name in the package / ledger. Kept in its own ledger because it cuts
// across every report kind: manual upload, app-built, or in the source.
let titles = {};
const titlesFile = () => path.join(DATA, 'titles.json');
// Memory cap (MB) an admin sets per report on the cockpit — beats the level the package declares in
// spec.json (08.12.2026: "let the app set whatever cap a report needs, for flexibility").
// Separate ledger, pushed to the store like titles.json so it survives every deploy. 0 / missing = follow the package.
let heaps = {};
const heapsFile = () => path.join(DATA, 'heaps.json');
// User profiles — Account page (12.12.2026). Name, email and photo belong to the sign-in provider
// (Google…); Dixi keeps NO copy. This book only holds what Dixi owns itself: the display name the user
// sets and the start page. Key = lowercased email. Anonymous guests have no profile.
let profiles = {};
const profilesFile = () => path.join(DATA, 'profiles.json');
const START_PAGES = ['bo', 'catalog', 'tools', 'lich'];
const profileOf = (email) => profiles[mail(email)] || {};
const HEAP_SAN = 256;
function setHeap(id, mb) {
  if (mb) heaps[id] = mb; else delete heaps[id];
  writeJson(heapsFile(), heaps);
}
// Display code readers see (A001…). Kept apart from `id` because id is the key — see the «Display
// codes» block below for why id is not changed directly.
let codes = {};
const codesFile = () => path.join(DATA, 'codes.json');
// Viewer groups. 'tay' = emails added one by one; 'quyTac' = every email under a domain.
let groupBook = {};
const groupsFile = () => path.join(DATA, 'groups.json');
// ── Report sets ──────────────────────────────────────────────────────────────
// Groups many reports into ONE viewing page with a left menu (the Power BI App pattern).
// A set is only a WAY OF LAYING OUT, not a way of granting access: opening /a/<set code> lists in the menu
// only the reports the viewer already has access to. Adding a report to a set does NOT grant
// access to anyone — otherwise whoever builds a set could leak figures by accident.
let bos = {};
const setsFile = () => path.join(DATA, 'sets.json');
// Per-report grants: { <report code>: [{ kieu, id, vai, den, boi, luc }] }
//   den = access expiry 'YYYY-MM-DD', empty means forever · boi/luc = who granted, when
let grantBook = {};
const grantsFile = () => path.join(DATA, 'grants.json');
// Who has ever opened the cockpit: { email: { ten, ngay, lan, docDen } }. Used for the
// «awaiting activation» label, counting people matching rule-based groups, and the read mark for access-change notices.
let visits = {};
const visitsFile = () => path.join(DATA, 'seen.json');
// Admins added in the UI. People in ADMIN_EMAILS are not here —
// they are super admins; this ledger can be edited, the env variable cannot.
let addedAdmins = [];
const addedAdminsFile = () => path.join(DATA, 'admins.json');
// ── Report open log ──────────────────────────────────────────────────────────
// Until 03.12.2026 this was a 100-row array in server.js RAM, so EVERY DEPLOY
// wiped it: on 02.12 alone the app shipped 6 builds and the stats table reset to 0 six times. Now it is a ledger like
// acl/schedule — written to DATA immediately, pushed to the store periodically, re-read at startup.
//   dong — the 300 latest opens with send-completion time, to answer "slow because uncompressed or because of CPU"
//   ngay — counts { day: { report: { person: opens } } }, kept 120 days, to answer "who opens
//          what most" without keeping every single row
// Why batch 30 seconds before pushing to the store: each push is one network call to the volume. Writing to
// disk happens immediately (cheap), but disk is WORK so it ONLY lives until the next deploy — the copy
// on the store is the real one.
const OPEN_ROWS = 300, OPEN_DAYS = 120, OPEN_SAVE_MS = 30000;
let opens = { tong: 0, dong: [], ngay: {} };
const opensFile = () => path.join(DATA, 'usage.json');
let opensTimer = null;
/** Ledgers read from disk or from the store are external data — coerce them into the right shape before use. */
function normalizeOpens(v) {
  const o = v && typeof v === 'object' ? v : {};
  return {
    tong: Number(o.tong) || 0,
    dong: Array.isArray(o.dong) ? o.dong.slice(-OPEN_ROWS) : [],
    ngay: o.ngay && typeof o.ngay === 'object' ? o.ngay : {},
  };
}
function logOpen(o) {
  opens.tong++;
  opens.dong.push(o);
  if (opens.dong.length > OPEN_ROWS) opens.dong = opens.dong.slice(-OPEN_ROWS);
  if (o && o.status === 200) {                 // 304 reuses an already-downloaded copy, not counted as an open
    const day = String(o.lucVN || '').slice(0, 10) || ctx.vnDate();
    const b = opens.ngay[day] || (opens.ngay[day] = {});
    const t = b[o.id] || (b[o.id] = {});
    const ai = mail(o.ai) || '?';
    t[ai] = (t[ai] || 0) + 1;
    const ds = Object.keys(opens.ngay).sort();
    for (const n of ds.slice(0, Math.max(0, ds.length - OPEN_DAYS))) delete opens.ngay[n];
  }
  writeJson(opensFile(), opens, false);          // disk: immediately
  if (!opensTimer) {                              // store: batched
    opensTimer = setTimeout(() => {
      opensTimer = null;
      if (ctx && ctx.store && ctx.store.putBook) ctx.store.putBook('usage.json', opens);
    }, OPEN_SAVE_MS);
    if (opensTimer.unref) opensTimer.unref();        // this timer must not keep the process alive
  }
}
/** Opens BEFORE the ledger existed (03.12.2026 10:55), read by hand from a screenshot of the Usage page.
 *  Kept in the source, NOT imported into the ledger: the ledger gets overwritten by `applyBooks` when loading from the store, while
 *  a constant in the source is never lost and anyone can trace its origin. There are only two
 *  TOTAL tables — no (report × person) pairs, so individual rows cannot be rebuilt, and they are not
 *  made up either. The file documents how it was read and what is uncertain; see `usage-seed.json`. */
let oldOpens = null;
function readOldOpens() {
  if (oldOpens === null) oldOpens = readJson(path.join(ctx.ROOT, 'usage-seed.json'), false) || false;
  return oldOpens || null;
}
const openLog = () => ({ tong: opens.tong, dong: opens.dong, ngay: opens.ngay, truoc: readOldOpens() });

// ── Build-run history ledger ─────────────────────────────────────────────────
// `state[id]` only keeps the LATEST run (buildSec / dataMb / builtPeakMb) and each new run overwrites the
// old one, so it cannot answer the question of 04.12.2026: «since when has it been getting slower». This ledger keeps
// the 400 latest runs, and the latest 100 of EVERY report (30 days of a report that runs three times a day). Same pattern as `usage.json`: write to disk immediately (cheap), push to the
// store batched every 20 seconds — and it must be named in BOOKS, otherwise it writes fine but is LOST when READ BACK.
const BUILD_ROWS = 400, BUILDS_PER_REPORT = 100, BUILD_SAVE_MS = 20000;
let buildBook = { dong: [] };
const buildsFile = () => path.join(DATA, 'builds.json');
let buildsTimer = null;
function normalizeBuilds(v) {
  const o = v && typeof v === 'object' ? v : {};
  return { dong: Array.isArray(o.dong) ? runtimes.keep(o.dong, BUILD_ROWS, BUILDS_PER_REPORT) : [] };
}
/** server.js calls this exactly ONCE per build run, in the `finally` branch. Done, failed or stopped
 *  all get recorded: «failed at 3 a.m.» is also something you need to see when looking for when it got slower. */
function logBuild(o) {
  buildBook.dong.push({
    id: String(o.id || ''), ky: String(o.ky || ''),
    batDau: Number(o.batDau) || 0, xong: Number(o.xong) || Date.now(),
    giay: Number(o.giay) || 0, mb: Number(o.mb) || 0, dinhMb: Number(o.dinhMb) || 0,
    by: String(o.by || ''), ket: String(o.ket || 'ok'), loi: String(o.loi || '').slice(0, 160),
  });
  buildBook.dong = runtimes.keep(buildBook.dong, BUILD_ROWS, BUILDS_PER_REPORT);
  writeJson(buildsFile(), buildBook, false);
  if (!buildsTimer) {
    buildsTimer = setTimeout(() => {
      buildsTimer = null;
      if (ctx && ctx.store && ctx.store.putBook) ctx.store.putBook('builds.json', buildBook);
    }, BUILD_SAVE_MS);
    if (buildsTimer.unref) buildsTimer.unref();
  }
}
const buildLog = () => buildBook.dong;

// ── STARTUP ledger (boots.json) ──────────────────────────────────────────────
// Each time the process comes up it writes a row; an uncaught error also writes a row. That way
// we can answer «does the pod restart on its own» — something that can never be seen from inside the
// app, because each death wipes all memory of the previous run.
// Pushed to the store IMMEDIATELY, not batched: a row written while dying with a 20-second delay would never
// arrive.
const MAX_BOOTS = 60;
let bootBook = { dong: [] };
const bootsFile = () => path.join(DATA, 'boots.json');
function normalizeBoots(v) {
  const o = v && typeof v === 'object' ? v : {};
  return { dong: Array.isArray(o.dong) ? o.dong.slice(-MAX_BOOTS) : [] };
}
function logBoot(result, note) {
  bootBook.dong.push({ at: Date.now(), ket: String(result || ''), ghi: String(note || '').slice(0, 200) });
  if (bootBook.dong.length > MAX_BOOTS) bootBook.dong = bootBook.dong.slice(-MAX_BOOTS);
  try { writeJson(bootsFile(), bootBook, false); } catch (e) { /* disk broken, never mind */ }
  try { if (ctx && ctx.store && ctx.store.putBook) ctx.store.putBook('boots.json', bootBook); } catch (e) { /* ignore */ }
}
const bootLog = () => bootBook.dong;

// ── REPORT KINDS ledger (kinds.json) ─────────────────────────────────────────
// The kind label in the list is the FIRST LETTER of the display code; this ledger only says what that letter means.
// Admins add kinds themselves instead of pinning them in code: adding a kind isn't worth shipping a new build.
// Tags are NOT tied to the display code (07.12.2026). The code is what people call each other's work
// by; tags are how the list is sorted. Merging the two means changing the sort order changes
// the name too — exactly where v105–v108 went wrong.
// Report · Dashboard · Analysis are the core content; «tool» (builders, upload helpers, data-entry forms) is
// shown under its own menu item «Tools», not in Reports (12.12.2026). Built-ins cannot be deleted.
const DEFAULT_KINDS = { report: 'Report', dashboard: 'Dashboard', analysis: 'Analysis', tool: 'Tool' };
const KIND_ID_RE = /^[a-z0-9][a-z0-9-]{0,23}$/;
const LETTER_TO_ID = { A: 'report', B: 'analysis' };      // old ledger keyed by letter → slug
let kindBook = {};
let kindOfBook = {};
const kindsFile = () => path.join(DATA, 'kinds.json');
const kindOfFile = () => path.join(DATA, 'tags.json');
function kindSlug(s) {
  return String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 24);
}
function normalizeKinds(v) {
  const o = v && typeof v === 'object' ? v : {};
  const out = {};
  for (const k of Object.keys(o)) {
    const name = String(o[k] || '').trim().slice(0, 24);
    if (!name) continue;
    // Old ledgers (keyed 'A'/'B') pass through here once and become slugs, nobody has to re-enter them.
    const id = LETTER_TO_ID[String(k).toUpperCase()] || (KIND_ID_RE.test(k) ? k : kindSlug(k) || kindSlug(name));
    if (id) out[id] = name;
  }
  return out;
}
function normalizeKindOf(v) {
  const o = v && typeof v === 'object' ? v : {};
  const out = {};
  for (const k of Object.keys(o)) {
    const id = String(o[k] || '').trim();
    if (id && KIND_ID_RE.test(id)) out[String(k)] = id;
  }
  return out;
}
function setKind(id, name) {
  const i2 = KIND_ID_RE.test(String(id || '')) ? String(id) : kindSlug(id || name);
  if (!i2) return 'Kind name must contain at least one letter or digit.';
  const t2 = String(name || '').trim().slice(0, 24);
  if (t2) kindBook[i2] = t2;
  else {
    delete kindBook[i2];
    for (const k of Object.keys(kindOfBook)) if (kindOfBook[k] === i2) delete kindOfBook[k];   // leave no orphan tags
    writeJson(kindOfFile(), kindOfBook);
  }
  writeJson(kindsFile(), kindBook);
  return null;
}
/** A report's tag: the manual one if set; otherwise inferred from the first letter of the code, exactly as
 *  before — so the screen does not change until someone tags it by hand. */
function kindOfReport(id) {
  const g = baseIdOf(id);
  if (kindOfBook[g] && kindBook[kindOfBook[g]]) return kindOfBook[g];
  const ch = String(codeOf(g) || '').toUpperCase().charAt(0);
  const guessed = LETTER_TO_ID[ch];
  return guessed && kindBook[guessed] ? guessed : '';
}
function setReportKind(id, kind) {
  const g = baseIdOf(id);
  const l = String(kind || '').trim();
  if (l && !kindBook[l]) return `There is no kind “${l}” in the list.`;
  if (l) kindOfBook[g] = l; else delete kindOfBook[g];
  writeJson(kindOfFile(), kindOfBook);
  return null;
}
/** Which reports carry this kind — deleting a kind in use removes their tag. */
function useCount(kindId) {
  return ctx.REPORTS.filter((r) => !r.preview && kindOfReport(r.id) === String(kindId)).map((r) => codeOf(r.id));
}

// ── DATA MODEL ledger (models.json) ──────────────────────────────────────────
// «What data is in this report»: each build period writes one entry (dataset name, row count,
// column list, Databricks source, date window). For MANUALLY UPLOADED reports the entry comes from the static
// scanner reading the HTML file itself.
// Listed in BOOKS so it survives deploys. NOT stuffed into /_cockpit: the entry is long and only
// needed when someone opens the tab, so it travels separately via the /_datamodel route.
const MAX_KEPT_MODELS = 120, MODEL_SAVE_MS = 20000;
let modelBook = {};
const modelFile = () => path.join(DATA, 'models.json');
let modelTimer = null;
const modelKey = (id, period) => `${id}|${String(period).slice(0, 10)}`;   // the runs of one day share an entry
function pruneModels(o) {
  const ks = Object.keys(o);
  if (ks.length <= MAX_KEPT_MODELS) return o;
  ks.sort((a, b) => (Number(o[b] && o[b].luc) || 0) - (Number(o[a] && o[a].luc) || 0));
  const out = {};
  for (const k of ks.slice(0, MAX_KEPT_MODELS)) out[k] = o[k];
  return out;
}
function normalizeModels(v) {
  const o = v && typeof v === 'object' ? v : {};
  const out = {};
  for (const k of Object.keys(o)) if (o[k] && typeof o[k] === 'object') out[k] = o[k];
  return pruneModels(out);
}
function saveModel(id, period, m) {
  if (!m || !VER_RE.test(String(period))) return;
  modelBook[modelKey(id, period)] = Object.assign({}, m, { luc: Number(m.luc) || Date.now() });
  modelBook = pruneModels(modelBook);
  writeJson(modelFile(), modelBook, false);
  if (!modelTimer) {
    modelTimer = setTimeout(() => {
      modelTimer = null;
      if (ctx && ctx.store && ctx.store.putBook) ctx.store.putBook('models.json', modelBook);
    }, MODEL_SAVE_MS);
    if (modelTimer.unref) modelTimer.unref();
  }
}
const modelOf = (id, period) => modelBook[modelKey(id, period)] || null;
/** Which periods of this report already have a data model — so the UI can offer to rebuild exactly the missing ones. */
const modelPeriods = (id) => Object.keys(modelBook)
  .filter((k) => k.slice(0, k.lastIndexOf('|')) === id)
  .map((k) => k.slice(k.lastIndexOf('|') + 1))
  .sort((a, b) => (a < b ? 1 : -1));
// ── Display codes ────────────────────────────────────────────────────────────
// A report's technical key is `id`: it is in the /r/<id> path, it is the folder name
// on the store, and it is the key of eight ledgers. Changing it means moving the store, and every link already sent
// dies. So the code readers see (A001, A002…) lives in its own ledger: change it freely, it
// touches nothing. If unset, the id in upper case is used — works right away, no migration step.
const CODE_RE = /^[A-Z][A-Z0-9-]{0,11}$/;
const baseIdOf = (id) => String(id || '').replace(/-preview$/, '');   // a preview uses the original report's code
function codeOf(id) { return codes[baseIdOf(id)] || baseIdOf(id).toUpperCase(); }
/** Does display code `m` belong to ANOTHER report? Returns that report's technical key, or ''. */
function codeInUse(m) {
  const M = String(m || '').toUpperCase();
  if (!M) return '';
  for (const r of (ctx.REPORTS || [])) {
    if (baseIdOf(r.id) === baseIdOf(m)) continue;
    if (codeOf(r.id).toUpperCase() === M) return baseIdOf(r.id);
  }
  return '';
}
function setCode(id, m) {
  if (m) codes[baseIdOf(id)] = m; else delete codes[baseIdOf(id)];
  writeJson(codesFile(), codes);
}
/** Next free code for a prefix: with A001 A002 taken it returns A003. */
function nextCode(prefix) {
  const taken = new Set(Object.keys(codes).map((k) => codes[k]));
  for (let i = 1; i <= 999; i++) {
    const m = prefix + String(i).padStart(3, '0');
    if (!taken.has(m)) return m;
  }
  return '';
}
/** Reports added at runtime need a code too, otherwise the list mixes A001 with
 *  upper-cased technical keys. Runs every time the cockpit opens but only writes the ledger when something is new.
 *  Do NOT call it in init: init runs before the store ledgers are loaded, assigning there would overwrite
 *  codes users have set. */
function assignMissingCodes() {
  let changed = false;
  for (const r of ctx.REPORTS || []) {
    const g = baseIdOf(r.id);
    if (codes[g]) continue;
    const m = nextCode('A');
    if (!m) break;
    codes[g] = m;
    changed = true;
  }
  if (changed) writeJson(codesFile(), codes);
}
function setTitle(id, name) {
  if (name) titles[id] = name; else delete titles[id];
  writeJson(titlesFile(), titles);
}
function setPending(id, entry) {
  if (entry) pendingPkg[id] = entry; else delete pendingPkg[id];
  writeJson(pendingFile(), pendingPkg);
}
// File name must MATCH the ledger name on the store: writeJson syncs to the store by basename.
// (DATA is inside WORK so it does not touch the app source's reports.json.)
const reportsBookFile = () => path.join(DATA, 'reports.json');
function reportsBookList() { return reportsBook.slice(); }
function setReportsBook(list) {
  const seen = new Set();
  reportsBook = (list || [])
    .filter((e) => e && /^[a-z0-9][a-z0-9-]{0,38}$/.test(String(e.id || '')) && !seen.has(e.id) && seen.add(e.id))
    .map((e) => ({ id: String(e.id), title: String(e.title || e.id).slice(0, 120), version: String(e.version || 'v1'), heapMb: Number(e.heapMb) || 0 }))
    .slice(0, 40);
  writeJson(reportsBookFile(), reportsBook);
  return reportsBook;
}
const pkgDirFor = (id, v) => pkgStore(id, v);
const pkgBookName = (id, v) => `packages/${id}/${v}.json`;
/** Fetch a package from the store to the pod disk. Returns true if the package is usable afterwards. */
async function restorePkg(id, v) {
  const dir = pkgDirFor(id, v);
  if (fs.existsSync(path.join(dir, 'spec.json'))) return true;
  if (!(ctx.store && ctx.store.getBook)) return false;
  try {
    const pkg = await ctx.store.getBook(pkgBookName(id, v));
    if (!pkg || !Array.isArray(pkg.files)) return false;
    for (const f of pkg.files) {
      const dst = path.join(dir, f.path);
      fs.mkdirSync(path.dirname(dst), { recursive: true });
      fs.writeFileSync(dst, f.content, 'utf8');
    }
    console.log(`[cockpit] fetched package ${id}/${v} from the store: ${pkg.files.length} files`);
    return fs.existsSync(path.join(dir, 'spec.json'));
  } catch (e) {
    console.log(`[cockpit] fetching package ${id}/${v} FAILED: ${e.message}`);
    return false;
  }
}

/** Load ledgers fetched from the external store, overriding the in-memory copy. Called at startup, after download. */
// Every ledger on the store — the ONE AND ONLY LIST, server.js reads from it. To add a ledger,
// add it right here, don't copy yet another list: on 30.11.2026 the `sets.json` ledger
// (report sets) was wiped after every deploy because server.js kept TWO separate copies of the list
// and the new ledger was in neither. On write `writeJson` pushes to the store by file
// name, so forgetting it here loses data when READING BACK, not when writing — completely silently.
const BOOKS = ['acl.json', 'schedule.json', 'versions.json', 'external.json', 'reports.json', 'trash.json',
  'pending.json', 'titles.json', 'codes.json', 'groups.json', 'sets.json', 'grants.json',
  'seen.json', 'admins.json', 'usage.json', 'builds.json', 'models.json', 'boots.json',
  'kinds.json', 'tags.json', 'heaps.json', 'profiles.json'];

function applyBooks(books) {
  if (!books) return;
  if (books['external.json']) { external = books['external.json']; writeJson(externalFile(), external, false); }
  if (books['reports.json']) { reportsBook = books['reports.json']; writeJson(reportsBookFile(), reportsBook, false); }
  if (books['trash.json']) { trash = books['trash.json']; writeJson(trashFile(), trash, false); }
  if (books['pending.json']) { pendingPkg = books['pending.json']; writeJson(pendingFile(), pendingPkg, false); }
  if (books['titles.json']) { titles = Object.assign({}, titles, books['titles.json']); writeJson(titlesFile(), titles, false); }
  if (books['heaps.json']) { heaps = Object.assign({}, heaps, books['heaps.json']); writeJson(heapsFile(), heaps, false); }
  if (books['profiles.json']) { profiles = Object.assign({}, profiles, books['profiles.json']); writeJson(profilesFile(), profiles, false); }
  if (books['codes.json']) { codes = Object.assign({}, codes, books['codes.json']); writeJson(codesFile(), codes, false); }
  if (books['groups.json']) { groupBook = books['groups.json']; writeJson(groupsFile(), groupBook, false); }
  if (books['sets.json']) { bos = books['sets.json']; writeJson(setsFile(), bos, false); }
  if (books['grants.json']) { grantBook = books['grants.json']; writeJson(grantsFile(), grantBook, false); }
  if (books['seen.json']) { visits = Object.assign({}, visits, books['seen.json']); writeJson(visitsFile(), visits, false); }
  if (books['admins.json']) { addedAdmins = books['admins.json']; writeJson(addedAdminsFile(), addedAdmins, false); }
  // ONLY load while the in-RAM ledger is still blank (i.e. just started). applyBooks also runs when someone presses
  // Sync midway — overwriting then would erase the opens just recorded in this session.
  if (books['models.json'] && !Object.keys(modelBook).length) {
    modelBook = normalizeModels(books['models.json']); writeJson(modelFile(), modelBook, false);
  }
  if (books['kinds.json']) {
    kindBook = Object.assign({}, DEFAULT_KINDS, normalizeKinds(books['kinds.json']));
    writeJson(kindsFile(), kindBook, false);
  }
  if (books['tags.json']) { kindOfBook = normalizeKindOf(books['tags.json']); writeJson(kindOfFile(), kindOfBook, false); }
  if (books['boots.json'] && !bootBook.dong.length) {
    bootBook = normalizeBoots(books['boots.json']); writeJson(bootsFile(), bootBook, false);
  }
  if (books['builds.json'] && !buildBook.dong.length) {
    buildBook = normalizeBuilds(books['builds.json']); writeJson(buildsFile(), buildBook, false);
  }
  if (books['usage.json'] && !opens.tong && !opens.dong.length) {
    opens = normalizeOpens(books['usage.json']); writeJson(opensFile(), opens, false);
  }
  if (books['acl.json']) { acl = Object.assign({}, acl, books['acl.json']); writeJson(aclFile(), acl, false); }
  if (books['schedule.json']) { sched = Object.assign({}, sched, books['schedule.json']); writeJson(schedFile(), sched, false); }
  if (books['versions.json']) { versions = Object.assign({}, versions, books['versions.json']); writeJson(versionsFile(), versions, false); }
}

function init(c) {
  ctx = c;
  DATA = process.env.DATA_DIR || path.join(ctx.WORK, '_data');
  EPHEMERAL = !process.env.DATA_DIR;
  fs.mkdirSync(DATA, { recursive: true });
  // Base: acl.json in the source (durable, ships with every deploy) → overlaid by the running copy in DATA.
  const base = readJson(path.join(ctx.ROOT, 'acl.json'), {});
  acl = Object.assign({}, base, readJson(aclFile(), {}));
  versions = readJson(versionsFile(), {});
  // Schedule: base is schedule.json in the source (durable) → overlaid by the user-edited copy in DATA.
  sched = Object.assign({}, readJson(path.join(ctx.ROOT, 'schedule.json'), {}), readJson(schedFile(), {}));
  external = readJson(externalFile(), readJson(path.join(ctx.ROOT, 'external.json'), []));
  reportsBook = readJson(reportsBookFile(), []);
  trash = readJson(trashFile(), []);
  pendingPkg = readJson(pendingFile(), {});
  titles = readJson(titlesFile(), {});
  heaps = readJson(heapsFile(), {});
  profiles = readJson(profilesFile(), {});
  codes = readJson(codesFile(), {});
  groupBook = readJson(groupsFile(), {});
  bos = readJson(setsFile(), {});
  grantBook = readJson(grantsFile(), {});
  visits = readJson(visitsFile(), {});
  addedAdmins = readJson(addedAdminsFile(), []);
  kindBook = Object.assign({}, DEFAULT_KINDS, normalizeKinds(readJson(kindsFile(), {})));
  kindOfBook = normalizeKindOf(readJson(kindOfFile(), {}));
  opens = normalizeOpens(readJson(opensFile(), null));
  // Run history and the startup / incident ledger survive restarts on disk too (14.12.2026). Before, only the store
  // copy was read back, so on an install without a store every restart wiped them — Health showed no history.
  buildBook = normalizeBuilds(readJson(buildsFile(), null));
  bootBook = normalizeBoots(readJson(bootsFile(), null));
  for (const r of ctx.REPORTS) {
    if (!acl[r.id]) acl[r.id] = { public: true, viewers: [] };            // keep the old convention: anyone signed in can view
    if (!versions[r.id]) versions[r.id] = { active: 'src', items: [] };
    if (!sched[r.id]) sched[r.id] = { enabled: true, freq: 'daily', time: ctx.REBUILD_AT, dows: [1], doms: [1], dow: 1 };
    fs.mkdirSync(periodsDir(r.id), { recursive: true });
  }
  // Half-finished upload chunks from last time (user closed the tab midway) must not linger and take up space.
  try {
    fs.mkdirSync(uploadsDir(), { recursive: true });
    for (const f of fs.readdirSync(uploadsDir())) {
      const fp = path.join(uploadsDir(), f);
      if (Date.now() - fs.statSync(fp).mtimeMs > 2 * 3600000) fs.rmSync(fp, { force: true });
    }
  } catch (e) { /* if cleanup fails, never mind */ }
  console.log(`[cockpit] ledgers: ${DATA}${EPHEMERAL ? ' (TEMP DISK — lost when the pod restarts)' : ''}, keeping ${MAX_PERIODS} periods/report`);
}

// ── data periods ─────────────────────────────────────────────────────────────
const periodsDir = (id) => path.join(ctx.WORK, id, 'periods');
const periodPath = (id, d) => path.join(periodsDir(id), `${d}.html`);
// Each period carries a small file recording the REAL BUILD TIME. Without it only the file mtime is left,
// and after downloading from the store that is the download time — showing up as "built at 04:21", flat wrong.
const periodMeta = (id, d) => path.join(periodsDir(id), `${d}.json`);

// The list is asked for several times per report on every poll of every open page, and a log of 14 days × several runs is
// hundreds of small files. So it is kept for a second, as long as the folder did not change; every write below drops it.
const periodCache = new Map();                            // id → { mt, at, ds }
function listPeriods(id) {
  let mt = 0;
  try { mt = fs.statSync(periodsDir(id)).mtimeMs; } catch { periodCache.delete(id); return []; }
  const c = periodCache.get(id);
  if (c && c.mt === mt && Date.now() - c.at < 1000) return c.ds.slice();
  const ds = readPeriods(id);
  periodCache.set(id, { mt, at: Date.now(), ds });
  return ds.slice();
}
function readPeriods(id) {
  let names = [];
  try { names = fs.readdirSync(periodsDir(id)); } catch { return []; }
  /** @type {any[]} */
  const ds = names.filter(n => n.endsWith('.html') && VER_RE.test(n.slice(0, -5)))
    .map(n => {
      const d = n.slice(0, -5);
      let st = null;
      try { st = fs.statSync(periodPath(id, d)); } catch { /* just deleted */ }
      if (!st) return null;
      const m = readJson(periodMeta(id, d), null);
      const period = m && m.period, mainTo = period && period.main && period.main.to;
      return { date: d, day: d.slice(0, 10), time: PERIOD.timePart(d), bytes: st.size, at: (m && m.builtAt) || st.mtimeMs, nguon: (m && m.nguon) || '',
        slot: (m && m.slot) || '', by: (m && m.by) || '', partial: !!(period && period.partial), lock: (m && m.lock) || null, moc: mainTo ? Date.parse(mainTo) : 0,
        sha: (m && m.sha256) || '', text: (m && m.period && m.period.text) || '' };
    })
    .filter(Boolean)
    // Newest first: by day, then by how far the numbers go, then by when they were read (a 10:00 run caught up at 11:30 is
    // older than the 11:15 one somebody started by hand).
    .sort((a, b) => (a.day !== b.day ? (a.day < b.day ? 1 : -1) : (b.moc || b.at) - (a.moc || a.at) || b.at - a.at));
  const counts = {};
  ds.forEach((p) => { counts[p.day] = (counts[p.day] || 0) + 1; });
  // Name for people, next to the day: the scheduled time, or — when the day has other versions — when it was read.
  ds.forEach((p) => { p.ten = p.time || (counts[p.day] > 1 ? `${p.slot ? '' : 'latest '}${ctx.vnStamp(p.at).slice(11, 16)}` : ''); delete p.moc; });
  return ds;
}

/** The newest period the CURRENT package can have made. A package that covers closed days (yesterday, last month) never makes
 *  today's period; one left behind by an older package must not win just because its date is later. */
function newestPeriod(id, ps) {
  const s = specOf(id);
  if (!s || PERIOD.untilOf(s) === 'now') return ps[0].date;
  const k = PERIOD.keyNow(s);
  return (ps.find((p) => p.day <= k) || ps[0]).date;
}
/** The period that is currently official: the hand-picked period if its file still exists, otherwise the latest. */
function activePeriod(id) {
  const ps = listPeriods(id);
  if (!ps.length) return '';
  const want = ctx.state[id] && ctx.state[id].activePeriod;
  return want && ps.some(p => p.date === want) ? want : newestPeriod(id, ps);
}
function activePath(id) {
  const d = activePeriod(id);
  return d ? periodPath(id, d) : '';
}
/** File path to serve: ?period=… if present and valid, otherwise the official copy. */
function resolvePath(id, period) {
  const k = resolveKey(id, period);
  return k ? periodPath(id, k) : '';
}
/** The version a link means: exactly that one when it exists; a plain date with only scheduled versions = the newest of that
 *  day, so «?period=2026-12-19» keeps working. Empty = the official copy. '' when there is nothing. */
function resolveKey(id, period) {
  if (!period) return activePeriod(id);
  if (!VER_RE.test(period)) return '';
  if (fs.existsSync(periodPath(id, period))) return period;
  const p = period.length === 10 && listPeriods(id).find((x) => x.day === period);
  return p ? p.date : '';
}
/** server.js calls this after a build: moves report.html into the period store, then prunes old periods. */
/** `luc` = the REAL build time, used when this period was brought over from elsewhere rather than just built. */
/** `tin` = what this build covers (period.js payload), null for reports without a connection. */
function savePeriod(id, runDate, builtFile, source, at, info, o) {
  o = o || {};                                       // { slot, by } of a scheduled run; { giu: { by, reason } } = keep what is replaced
  const d = VER_RE.test(String(runDate)) ? runDate : ctx.vnDate();
  fs.mkdirSync(periodsDir(id), { recursive: true });
  const dst = periodPath(id, d);
  if (o.giu && fs.existsSync(dst)) { try { keepOldBuild(id, d, o.giu); } catch (e) { ctx.note(id, `could not keep the replaced version of ${d}: ${e.message}`); } }
  fs.rmSync(dst, { force: true });
  fs.rmSync(`${dst}.gz`, { force: true });          // the old period's compressed copy is no longer valid
  if (ctx.rls) ctx.rls.drop(id, d);                  // and so is its row-level security data (rls.js): never serve stale rows
  fs.renameSync(builtFile, dst);
  // The period's birth certificate: real build time and where it came from. Travels with the file to the store.
  writeJson(periodMeta(id, d), { builtAt: at || Date.now(), bytes: fs.statSync(dst).size, nguon: source || 'app build', ...(o.slot ? { slot: o.slot } : {}), ...(o.by ? { by: o.by } : {}), ...(o.so ? { so: o.so } : {}), ...(info ? { period: info } : {}) }, false);
  periodCache.delete(id);
  // «Latest» is one place: the copy somebody refreshed by hand steps aside once a scheduled run of the same day goes further.
  if (d.length > 10 && hasPeriod(id, d.slice(0, 10))) {
    const ds = listPeriods(id), sameDay = ds.findIndex((p) => p.date === d.slice(0, 10)), idx = ds.findIndex((p) => p.date === d);
    if (sameDay > idx && !ds[sameDay].slot && !((ctx.pinned ? ctx.pinned(id) : []) || []).includes(ds[sameDay].date)) removePeriod(id, ds[sameDay].date);
  }
  const ps = listPeriods(id);
  // Building an OLD period must not silently downgrade the copy everyone is viewing: only the latest period
  // becomes official automatically; an old period needs «Make published» in the periods table.
  const st = ctx.state[id];
  if (st) {
    const cur = st.activePeriod;
    if (!cur || !fs.existsSync(periodPath(id, cur)) || (!ps.length || ps[0].date === d)
      || (info && info.until && info.until !== 'now' && d === newestPeriod(id, ps))) st.activePeriod = d;
    else ctx.note(id, `built period ${d}; the official copy is still period ${cur} — change it in the «Periods available» table`);
  }
  prunePeriods(id, d);
  return d;
}
/** Versions that must never disappear on their own: the official one, locked ones, and those a share link is pinned to. */
function pinPeriod(id) {
  const g = new Set((ctx.pinned ? ctx.pinned(id) : []) || []);
  const st = ctx.state[id];
  if (st && st.activePeriod) g.add(st.activePeriod);
  listPeriods(id).forEach((p) => { if (p.lock) g.add(p.date); });
  return g;
}
function removePeriod(id, d) {
  periodCache.delete(id);
  fs.rmSync(periodPath(id, d), { force: true });
  fs.rmSync(`${periodPath(id, d)}.gz`, { force: true });
  fs.rmSync(periodMeta(id, d), { force: true });
  if (ctx.rls) ctx.rls.drop(id, d);
  if (ctx.store && ctx.store.delPeriod) ctx.store.delPeriod(id, d);     // on the external store too
}
/** Prune after a save. MAX_PERIODS counts DAYS, not versions: three runs a day must not shrink «24 periods» to eight days.
 *  Days older than KEEP_RUNS_DAYS keep only their last version. Never pruned: the version just saved (building an old day
 *  would otherwise delete its own result), the official copy and pinned ones — a promise «the official copy is still that
 *  period» must not be broken by the very next line. */
function prunePeriods(id, justAdded) {
  const ps = listPeriods(id), days = [...new Set(ps.map((p) => p.day))], keptDays = new Set(days.slice(0, MAX_PERIODS)), g = pinPeriod(id);
  const cutoff = new Date(Date.parse(ctx.vnDate()) - KEEP_RUNS_DAYS * 86400000).toISOString().slice(0, 10), seenDays = new Set();
  for (const p of ps) {
    const latestOfDay = !seenDays.has(p.day); seenDays.add(p.day);
    const tooManyDays = !keptDays.has(p.day), tooManyRuns = !latestOfDay && p.day < cutoff;
    if (!tooManyDays && !tooManyRuns) continue;
    if (p.date === justAdded) {
      ctx.note(id, `period ${justAdded} just built is older than the ${MAX_PERIODS} periods kept — keeping it this time, `
        + 'but the next build of a newer period will prune it. To keep it longer, raise the max number of periods.');
      continue;
    }
    if (g.has(p.date)) {
      if (tooManyDays) ctx.note(id, `period ${p.date} exceeds the ${MAX_PERIODS}-period limit but is the official copy, locked or pinned by a link — keeping it.`);
      continue;
    }
    removePeriod(id, p.date);
    ctx.note(id, tooManyDays ? `pruned old period ${p.date} (keeping ${MAX_PERIODS} most recent)` : `pruned version ${p.date} (days older than ${KEEP_RUNS_DAYS} keep only their last version)`);
  }
  pruneBuilds(id);
}

// ── versions replaced on purpose ──────────────────────────────────────────────
// Refreshing a PAST date replaces numbers people may already have used. The copy that was there stays for KEEP_OLD_DAYS next to
// the periods, with who replaced it and why, and can be put back. WORK/<id>/periods/old/<key>~<replaced at>.{html,json,rls}
const oldDir = (id) => path.join(periodsDir(id), 'old');
const OLD_RE = /^(\d{4}-\d{2}-\d{2}(?:T\d{4})?)~(\d{13})$/;
function keepOldBuild(id, d, o) {
  fs.mkdirSync(oldDir(id), { recursive: true });
  const target = path.join(oldDir(id), `${d}~${Date.now()}`), m = readJson(periodMeta(id, d), null) || { builtAt: fs.statSync(periodPath(id, d)).mtimeMs };
  fs.renameSync(periodPath(id, d), `${target}.html`);
  const r = periodPath(id, d).replace(/\.html$/, '.rls');       // row-level security data of that version (rls.js)
  if (fs.existsSync(r)) fs.renameSync(r, `${target}.rls`);
  writeJson(`${target}.json`, Object.assign({}, m, { replaced: { by: String(o.by || ''), reason: String(o.reason || '').slice(0, 200) } }), false);
}
function oldBuilds(id) {
  let names; try { names = fs.readdirSync(oldDir(id)); } catch { return []; }
  return names.filter((n) => n.endsWith('.html') && OLD_RE.test(n.slice(0, -5))).map((n) => {
    const [, d, at] = OLD_RE.exec(n.slice(0, -5)), m = readJson(path.join(oldDir(id), n.slice(0, -5) + '.json'), null) || {};
    return { name: n.slice(0, -5), date: d, replacedAt: Number(at), by: (m.replaced || {}).by || '', reason: (m.replaced || {}).reason || '', builtAt: m.builtAt || 0, text: (m.period && m.period.text) || '' };
  }).sort((a, b) => b.replacedAt - a.replacedAt);
}
function removeOldBuild(id, name) { ['html', 'json'].forEach((x) => fs.rmSync(path.join(oldDir(id), `${name}.${x}`), { force: true })); fs.rmSync(path.join(oldDir(id), `${name}.rls`), { recursive: true, force: true }); }
function pruneBuilds(id) { oldBuilds(id).forEach((x, i) => { if (i >= 20 || Date.now() - x.replacedAt > KEEP_OLD_DAYS * 86400000) removeOldBuild(id, x.name); }); }
/** Put a replaced version back; the one it pushes out is kept in turn, so Restore can itself be undone. */
function restoreOldBuild(id, name, by) {
  const x = oldBuilds(id).find((y) => y.name === name);
  if (!x) return 'This version is no longer available.';
  if (lockOf(id, x.date)) return 'This period is locked. Unlock it first.';
  const source = path.join(oldDir(id), name), dst = periodPath(id, x.date), m = readJson(`${source}.json`, {}) || {};
  if (fs.existsSync(dst)) keepOldBuild(id, x.date, { by, reason: 'an earlier version was restored' });
  fs.rmSync(`${dst}.gz`, { force: true });
  if (ctx.rls) ctx.rls.drop(id, x.date);
  fs.renameSync(`${source}.html`, dst);
  if (fs.existsSync(`${source}.rls`)) fs.renameSync(`${source}.rls`, dst.replace(/\.html$/, '.rls'));
  delete m.replaced;
  writeJson(periodMeta(id, x.date), m, false);
  periodCache.delete(id);
  removeOldBuild(id, name);
  if (ctx.store && ctx.store.putPeriod) ctx.store.putPeriod(id, x.date, dst);
  ctx.note(id, `${by} restored the version of period ${x.date} that was replaced on ${ctx.vnStamp(x.replacedAt)}`);
  return null;
}
/** What period `d` really covers (dates asked for, dates found, when it was read); null when nobody wrote it down. */
function periodInfo(id, d) { const m = d && VER_RE.test(String(d)) ? readJson(periodMeta(id, d), null) : null; return (m && m.period) || null; }
/** A version its owner declared final: { by, at, note }, or null. Nothing replaces, prunes or deletes it until it is unlocked. */
function lockOf(id, d) { const m = d && VER_RE.test(String(d)) ? readJson(periodMeta(id, d), null) : null; return (m && m.lock) || null; }
/** The package a report runs, as an object; null for a finished HTML file or a package not on disk. */
function specOf(id) {
  const r = ctx.REPORTS.find((x) => x.id === id);
  if (!r || r.external || !r.dir) return null;
  const dir = activePkgDir(r) || (path.isAbsolute(r.dir) ? r.dir : path.join(ctx.ROOT, r.dir));
  // Asked for many times per poll (freshness, schedule, clock): kept until the file changes.
  try {
    const f = path.join(dir, 'spec.json'), mt = fs.statSync(f).mtimeMs, c = specCache.get(id);
    if (c && c.f === f && c.mt === mt) return c.spec;
    const spec = PERIOD.mark(JSON.parse(fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, '')), (x) => fs.readFileSync(path.join(dir, x), 'utf8'));
    specCache.set(id, { f, mt, spec });
    return spec;
  } catch { return null; }
}
const specCache = new Map();
/** How fresh the published numbers are, by the last day the SOURCE had — not by the day somebody pressed Refresh.
 *  → { behind (days), text } or null when the data range was not measured (the period's date is used then, as before). */
function freshOf(id) {
  const i = periodInfo(id, activePeriod(id)), n = PERIOD.behind(i);
  if (i && i.empty) return { behind: null, empty: true, text: i.text };      // refreshed today, and there was nothing to read
  return n === null ? null : { behind: n, text: i.text };
}
/** Before a refresh: which dates each query will read, what it replaces, and whether it makes sense at all.
 *  The same answer feeds the Refresh dialog, the /_rebuild check and the MCP tool. `date` empty = the latest numbers. */
function refreshPlan(user, id, date) {
  const spec = specOf(id), dated = PERIOD.applies(spec), newest = dated ? PERIOD.keyNow(spec) : ctx.vnDate();
  const past = !!date && date !== newest, key = past ? (dated ? PERIOD.snap(spec, date) : date) : newest;
  const ds = listPeriods(id), current = ds.find((x) => x.date === key) || null;
  const out = { report: id, applies: dated, declared: PERIOD.declared(spec), period: key, newest, past: key !== newest,
    reads: PERIOD.plan(spec, key, Date.now(), periodInfo(id, activePeriod(id))), replaces: current ? { period: key, builtAt: current.at, text: current.text } : null,
    others: ds.filter((x) => x.day === key && x.time).map((x) => x.time).reverse(), allowed: true, why: '', warning: '' };   // others = scheduled versions of that day: they stay
  const refuse = (why) => Object.assign(out, { allowed: false, why });
  if (key > newest) return refuse(newest === ctx.vnDate() ? 'Period cannot be in the future.' : `This report covers closed days only. The latest available date is ${newest}.`);
  if (current && current.lock) return refuse(`This period is locked by ${current.lock.by}. Unlock it first to refresh it.`);
  if (!out.past) return out;
  if (PERIOD.history(spec) === false) return refuse('Past dates cannot be refreshed: the source provides only its current state.');
  if (dated && !out.declared && spec.queries.every((q) => !q.file || q.file.endsWith('.sql'))) {
    const dir = activePkgDir(ctx.REPORTS.find((x) => x.id === id)) || '';
    const sqlOf = (q) => { try { return q.file ? fs.readFileSync(path.join(dir, q.file), 'utf8') : `${q.path || ''} ${q.range || ''}`; } catch { return '{{run_date}}'; } };
    if (!spec.queries.some((q) => PERIOD.DATE_VARS.test(sqlOf(q)))) out.warning = 'No query in this report filters by date. Refreshing a past date returns current data labeled with that date.';
  }
  if (dated && current && !canOwn(user, id)) return refuse('Only the report owner can replace the data of a past period.');
  return out;
}
/** What the person who publishes has to agree with: the rule in words, with today's dates as the example. */
function publishPlan(id) {
  const pending = pendingPkg[id], pid = `${id}-preview`, spec = pending && (specOf(pid) || null);
  if (!pending || !PERIOD.applies(spec)) return { applies: false };
  const current = ctx.state[id] ? specOf(id) : null, i = periodInfo(pid, activePeriod(pid));
  const declaredNow = PERIOD.declared(spec), changed = declaredNow && JSON.stringify([spec.period, spec.queries.map((q) => [q.label, q.window])])
    !== JSON.stringify([current && current.period, ((current && current.queries) || []).map((q) => [q.label, q.window])]);
  let html = '';
  try { html = spec.builder ? fs.readFileSync(path.join(pkgDirFor(id, pending.v), spec.builder), 'utf8') : ''; } catch { /* the default page */ }
  const w = PERIOD.warnings(spec, html), m = i && i.main;
  if (m && i.dataUntil && m.to && i.dataUntil.slice(0, 10) > m.to.slice(0, 10)) w.push(`The preview contains dates after the expected range (up to ${i.dataUntil}).`);
  // Dates found before the range (or the stretch it is compared with) mean the SQL does not read what the package says.
  if (i && declaredNow) spec.queries.forEach((q) => {
    const x = (i.queries || {})[q.label], k = x && x.dataFrom && PERIOD.range(spec, q, i.key, Date.parse(i.readAt)), freq = k && (k.prevFrom === null ? k.from : Math.min(k.prevFrom, k.from));
    const t = freq && PERIOD.parse(x.dataFrom);
    if (t && t.t < freq) w.push(`Query "${q.label}" returned dates from ${x.dataFrom}, earlier than its declared range.`);
  });
  if (i && PERIOD.behind(i) > 2) w.push(`The latest date in the source is ${i.dataUntil}.`);
  return { applies: true, declared: declaredNow, isNew: !ctx.state[id], needConfirm: !!changed, summary: PERIOD.summary(spec, 0, i), preview: i ? i.text : '', warnings: w };
}
/** Version `v` of a report compared with row-level security as it works today → { text, off, … } when it opens rows, else null. */
async function opensData(id, v) {
  if (!ctx.rls || !v) return null;
  let dir = '';
  if (v === 'src') { const r = ctx.findReport(id); dir = r && r.dir ? (path.isAbsolute(r.dir) ? r.dir : path.join(ctx.ROOT, r.dir)) : ''; }
  else {
    const it = ((versions[id] || {}).items || []).find((x) => x.v === v);
    dir = pkgDirWith(id, v, it) || ((await restorePkg(id, v)) ? pkgDirFor(id, v) : '');
  }
  if (!dir) return null;                             // nothing to publish from: the caller refuses it by itself
  const w = ctx.rls.weakens(id, dir);
  return w && Object.assign(w, { text: ctx.rls.weakensText(w) });
}
/** An answer already sent (true) unless an owner has said yes to opening the rows. */
function refuseOpenData(w, b, user, id, json) {
  if (!w) return false;
  if (!canOwn(user, id)) { json(403, { error: `${w.text} Only the report owner can allow this.`, rls: w }); return true; }
  if (b.rlsOk !== true) { json(409, { error: `${w.text} Confirm to continue.`, rls: w }); return true; }
  return false;
}
function hasPeriod(id, d) { return VER_RE.test(String(d)) && fs.existsSync(periodPath(id, d)); }

// ── package versions ─────────────────────────────────────────────────────────
const pkgStore = (id, v) => path.join(DATA, 'pkg', id, v);

/** Accept a freshly uploaded package: check it, rename views, record the version, store it, build a preview.
 *  Shared by the browser path (/_upload_pkg) and the API path (/_preview) — one rule set, one place to fix.
 *  Returns { error } if the package is invalid, otherwise { id, version, preview, files, title }. */
/** @returns {any} */
function receivePackage(id, files, o) {
  const problem = ctx.checkPackage(files);
  if (problem) return { error: problem };
  const stored = files.map((f) => ({ path: f.path, content: /\.(mjs|json)$/.test(f.path) ? ctx.applyRenames(f.content) : f.content }));
  let spec = {};
  try { spec = JSON.parse(stored.filter((f) => f.path === 'spec.json')[0].content.replace(new RegExp('^' + BOM), '')); } catch (e) { /* optional */ }
  const specVersion = String(spec.version || '');
  const name = String(o.title || spec.title || id).slice(0, 120);
  // Change description. The two strings below are PATH labels the app fills in itself when nobody
  // typed anything, not descriptions — treat them as empty. The API path (/_preview)
  // has no description box, so allow declaring it in spec.json: `note` or `changelog`.
  const userNote = String(o.note || '').trim();
  const isRouteNote = ROUTE_NOTES.indexOf(userNote.toLowerCase()) >= 0;
  const noteText = (!isRouteNote && userNote) || String(spec.note || spec.changelog || '').trim() || userNote;
  const v = registerVersion(id, stored, { by: o.by, specVersion, note: noteText });
  // The package sits on the pod's temp disk; if not stored on the store, the next startup loses it all.
  if (ctx.store && ctx.store.putBook) ctx.store.putBook(pkgBookName(id, v), { files: stored, title: name, at: Date.now(), by: o.by });
  const meta = { by: o.by, at: Date.now(), version: specVersion || v, files: stored.length };
  // Memory for the build process: the package AUTHOR knows how heavy it is, so let it be declared in
  // spec.json. Capped at 2500 MB — the pod has 4 GB, over-declaring kills the whole app, not just this package.
  const heap = Math.max(0, Math.min(2500, Number(o.heapMb || spec.heapMb) || 0));
  const pid = ctx.previewFromPkg(id, name, pkgDirFor(id, v), meta, heap);   // 08.12.2026: the preview runs at the package's declared level
  setPending(id, { v, title: name, heapMb: heap, moi: !ctx.state[id], meta });
  const weakens = ctx.rls && ctx.rls.weakens(id, pkgDirFor(id, v));
  return { id, version: v, preview: pid, files: stored.length, title: name, ...(weakens ? { rls_warning: ctx.rls.weakensText(weakens) } : {}) };
}

// Labels the app fills in when the uploader wrote nothing. Kept lower-case for comparison.
const ROUTE_NOTES = ['uploaded from browser', 'uploaded via api', 'tải từ trình duyệt', 'tải qua api'];

/** Edit the change description of ONE code version already in the ledger. Used for versions uploaded before
 *  the description box existed, and for the API path which has no place to enter it. */
function setNote(id, v, s) {
  const dropped = versions[id];
  if (!dropped) return 'This report has no version history.';
  const it = (dropped.items || []).find((x) => x.v === v);
  if (!it) return 'Version not found.';
  it.note = String(s || '').trim().slice(0, 300);
  writeJson(versionsFile(), versions);
  return null;
}

/** Record a freshly uploaded package as a new version. files = [{path, content}] already checked by server.js. */
function registerVersion(id, files, meta) {
  if (!versions[id]) versions[id] = { active: 'src', items: [] };
  const n = versions[id].items.reduce((m, it) => Math.max(m, Number(String(it.v).replace(/^v/, '')) || 0), 0) + 1;
  const v = `v${n}`;
  const dir = pkgStore(id, v);
  fs.rmSync(dir, { recursive: true, force: true });
  for (const f of files) {
    const dst = path.join(dir, f.path);
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.writeFileSync(dst, f.content, 'utf8');
  }
  versions[id].items.unshift({
    v, dir, at: Date.now(), by: String(meta.by || ''), files: files.length,
    specVersion: String(meta.specVersion || ''), note: String(meta.note || '').slice(0, 300),
  });
  versions[id].items = versions[id].items.slice(0, 20);
  writeJson(versionsFile(), versions);
  return v;
}
function versionList(r) {
  const v = versions[r.id] || { active: 'src', items: [] };
  const src = { v: 'src', at: 0, by: '', files: 0, specVersion: specVersionOf(path.join(ctx.ROOT, r.dir)), note: 'Built-in package', dir: path.join(ctx.ROOT, r.dir), builtin: true };
  const items = v.items.map(it => Object.assign({}, it, { missing: !fs.existsSync(path.join(it.dir, 'spec.json')) }));
  return { active: v.active, items: [src].concat(items) };
}
const BOM = String.fromCharCode(0xFEFF);
function specVersionOf(dir) {
  try {
    const raw = fs.readFileSync(path.join(dir, 'spec.json'), 'utf8');
    return String(JSON.parse(raw.charAt(0) === BOM ? raw.slice(1) : raw).version || '');
  } catch { return ''; }
}
/** Package path on the pod disk, looked up TWO ways. `it.dir` in the ledger is the path of
 *  the pod that wrote it, but the version ledger lives on the store and outlives the pod — changing DATA_DIR once
 *  makes it point wrong. restorePkg always writes to the RECOMPUTED path, so recompute first. */
function pkgDirWith(id, v, it) {
  const newDir = pkgDirFor(id, v);
  if (fs.existsSync(path.join(newDir, 'spec.json'))) return newDir;
  if (it && it.dir && fs.existsSync(path.join(it.dir, 'spec.json'))) return it.dir;
  return '';
}

/** server.js calls this in buildOne: the package for this build. Not on disk → fall back to the
 *  source package FOR THIS RUN, but do NOT clear the choice in the ledger. */
function activePkgDir(r) {
  const v = versions[r.id];
  if (!v || v.active === 'src') return '';
  const it = (v.items || []).find(x => x.v === v.active);
  if (!it) return '';
  const dir = pkgDirWith(r.id, v.active, it);
  if (dir) return dir;
  // BEFORE 27.11.2026 this wrote `v.active = 'src'` and saved the ledger — i.e. it ERASED the user's
  // choice for a temporary reason: the pod disk is blank after every deploy. Measured:
  // One report lost its package choice exactly this way, and the log line
  // explaining it was wiped at the next startup, so nobody could read it.
  // Now it only falls back for THIS BUILD; the choice stays in the ledger, and the startup
  // restore loop (restoreActivePkgs) fetches the package back from the store.
  ctx.note(r.id, `package ${v.active} is not on the pod disk → this build uses the package in the app source. `
    + 'The choice is still kept in the ledger; press «Use this version» to fetch the package back from the store.');
  return '';
}

/** Pick a version as the official package. If the package is not on the pod disk, FETCH IT FROM THE STORE,
 *  do not refuse: the pod disk is wiped on every deploy, while the package is still on the store. Before
 *  27.11.2026 this returned «Version no longer on disk» outright, so after every deploy
 *  no package could be re-selected — even though restorePkg already existed and was used for previews. */
async function activateVersion(id, v) {
  if (!versions[id]) return 'This report has no version history.';
  if (v !== 'src') {
    const it = (versions[id].items || []).find(x => x.v === v);
    if (!it) return 'Version not found.';
    if (!pkgDirWith(id, v, it) && !(await restorePkg(id, v))) {
      return 'Package file is missing and cannot be restored.';
    }
  }
  versions[id].active = v;
  writeJson(versionsFile(), versions);
  ctx.note(id, `activated package ${v} — the next build will use it`);
  return null;
}

/** Permanently delete ONE code version: from the ledger, from the pod disk, and from the store.
 *  Deleting the active version is not allowed (pick another one first), nor is deleting the package in the app
 *  source — that package ships with every deploy, deleting it here would have no effect. */
async function deleteVersion(id, v) {
  const s = versions[id];
  if (!s) return 'This report has no version history.';
  if (!v || v === 'src') return 'The built-in package cannot be deleted.';
  if (s.active === v) return 'This version is in use. Switch to another version first.';
  const it = (s.items || []).find((x) => x.v === v);
  if (!it) return 'Version not found.';
  s.items = s.items.filter((x) => x.v !== v);
  writeJson(versionsFile(), versions);
  for (const d of [pkgStore(id, v), it.dir]) {
    if (!d) continue;
    try { fs.rmSync(d, { recursive: true, force: true }); } catch (e) { /* temp disk, no matter */ }
  }
  // Delete on the store too, otherwise the next startup can still fetch it back while the ledger has lost the entry.
  if (ctx.store && ctx.store.delBook) await ctx.store.delBook(pkgBookName(id, v));
  ctx.note(id, `deleted code version ${v}${it.specVersion ? ` (${it.specVersion})` : ''}`);
  return null;
}

/** At startup: fetch each report's SELECTED package from the store to the pod disk.
 *  The old restore loop (server.js) only covered previews awaiting activation, so the official
 *  package was never fetched: the first scheduled build after every deploy
 *  silently ran with the package in the app source. Not a missing button — a whole missing
 *  loop. Measured 27.11.2026: a report had v1 selected, v1 was not on disk, the 09:30 run the next day would
 *  have used a package two versions older than the one picked, with nothing shown on the cockpit. */
async function restoreActivePkgs() {
  const taken = [], missing = [];
  for (const id of Object.keys(versions)) {
    const v = versions[id];
    if (!v || !v.active || v.active === 'src') continue;
    const it = (v.items || []).find(x => x.v === v.active);
    if (pkgDirWith(id, v.active, it)) continue;
    (await restorePkg(id, v.active) ? taken : missing).push({ id, v: v.active });
  }
  return { lay: taken, thieu: missing };
}

// ── run schedule ─────────────────────────────────────────────────────────────
// The schedule used to be fixed in env REBUILD_AT for EVERY report. Now each report has its own schedule,
// editable on the cockpit; lost when the pod restarts (unless a durable DATA_DIR is set),
// it then falls back to schedule.json in the source, and only then to REBUILD_AT.
const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;
/** List of integers in [lo,hi], deduplicated, sorted ascending. Also accepts a single number (old versions wrote `dow: 1`). */
function intList(v, min, hi) {
  const out = (Array.isArray(v) ? v : [v]).map(Number)
    .filter((n) => Number.isInteger(n) && n >= min && n <= hi);
  return [...new Set(out)].sort((a, b) => a - b);
}
const FREQ = ['daily', 'weekly', 'monthly'];
const SCHED_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const MAX_DATES = 200;
/** Specific dates: only real calendar days ('2027-02-30' is dropped), deduplicated, sorted ascending, capped. */
function exactDates(v) {
  const out = (Array.isArray(v) ? v : [v]).map((x) => String(x || '').trim()).filter((x) => {
    const m = SCHED_DATE_RE.exec(x);
    if (!m) return false;
    const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
    return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3];
  });
  return [...new Set(out)].sort().slice(-MAX_DATES);
}
/** Schedule = FOUR INDEPENDENT RULES, each switched on/off on its own and with its own run time:
 *    daily   { enabled, time }
 *    weekly  { enabled, time, dows }   dows: 1 = Monday … 7 = Sunday
 *    monthly { enabled, time, doms }   doms: day of the month, 1…31
 *    dates   { enabled, time, list }   list: specific calendar dates 'YYYY-MM-DD' (Vietnam date), e.g. a
 *                                      month-end close or a board meeting. Not written into the old fields:
 *                                      an old build on rollback simply does not see it (safer than running daily).
 *  Each rule has its OWN times (`times`, up to 12 a day; `time` = the first, for old builds). The same time in two rules
 *  runs once. `keep`: 'run' = every run of a day stays as its own version, 'day' = the last one counts.
 *
 *  Still returns and still WRITES the old fields (enabled/freq/time/dows/doms/dow) so that on rollback
 *  an old build reading this schedule store still understands it — the first enabled rule becomes its schedule. */
function scheduleOf(id) {
  const s = sched[id] || {};
  const timeOr = (v, fallback) => (TIME_RE.test(String(v || '')) ? v : fallback);
  const baseTime = timeOr(s.time, ctx.REBUILD_AT);
  // Reading an old copy (only freq + time): the rule matching freq is enabled, the other two disabled.
  const current = !s.daily && !s.weekly && !s.monthly && !s.dates;
  const oldFreq = FREQ.indexOf(s.freq) >= 0 ? s.freq : 'daily';
  const wasOn = (name) => current && s.enabled !== false && oldFreq === name;
  const ruleOf = (name, raw) => {
    const r = raw || {};
    const g = PERIOD.times(r.times || []), t1 = timeOr(r.time, baseTime);
    return {
      enabled: current ? wasOn(name) : r.enabled === true,
      time: g[0] || t1, times: g.length ? g : [t1],
    };
  };
  const d = ruleOf('daily', s.daily);
  const w = ruleOf('weekly', s.weekly);
  const m = ruleOf('monthly', s.monthly);
  const dows = intList((s.weekly && s.weekly.dows !== undefined) ? s.weekly.dows
    : (s.dows !== undefined ? s.dows : s.dow), 1, 7);
  const doms = intList((s.monthly && s.monthly.doms !== undefined) ? s.monthly.doms
    : (s.doms !== undefined ? s.doms : s.dom), 1, 31);
  w.dows = dows.length ? dows : [1];
  m.doms = doms.length ? doms : [1];
  const sd = ruleOf('dates', s.dates);
  sd.list = exactDates((s.dates && s.dates.list) || []);
  if (!sd.list.length) sd.enabled = false;
  // Old fields: taken from the first enabled rule; if none is enabled, treat as disabled.
  const freq = d.enabled ? 'daily' : w.enabled ? 'weekly' : m.enabled ? 'monthly' : '';
  const chosen = freq === 'weekly' ? w : freq === 'monthly' ? m : d;
  return {
    enabled: !!freq || sd.enabled,
    daily: d, weekly: w, monthly: m, dates: sd,
    keep: PERIOD.keepOf({ keep: s.keep, daily: d, weekly: w, monthly: m, dates: sd }), savedAt: Number(s.savedAt) || 0,
    freq: freq || 'daily',
    time: chosen.time,
    dows: w.dows, doms: m.doms, dow: w.dows[0],
  };
}
function setSchedule(id, next) {
  const cur = scheduleOf(id);
  const timeOr = (v, fallback) => (TIME_RE.test(String(v || '')) ? v : fallback);
  // Also accept the old payload {freq, time, enabled} so an old UI build still open in
  // someone's browser does not corrupt the schedule.
  const oldPlan = !next.daily && !next.weekly && !next.monthly && !next.dates;
  const freqP = FREQ.indexOf(next.freq) >= 0 ? next.freq : 'daily';
  const readRule = (name, raw, defaultTime) => {
    if (oldPlan) {
      return { enabled: next.enabled !== false && freqP === name, time: timeOr(next.time, defaultTime), times: [timeOr(next.time, defaultTime)] };
    }
    // An old page still open sends only `time`: it knows one run a day, and that is what it asks for.
    const r = raw || {}, g = PERIOD.times(r.times || []), t1 = timeOr(r.time, defaultTime);
    return { enabled: r.enabled === true, time: g[0] || t1, times: g.length ? g : [t1] };
  };
  const d = readRule('daily', next.daily, cur.daily.time);
  const w = readRule('weekly', next.weekly, cur.weekly.time);
  const m = readRule('monthly', next.monthly, cur.monthly.time);
  const dowsIn = oldPlan ? (next.dows !== undefined ? next.dows : next.dow) : (next.weekly || {}).dows;
  const domsIn = oldPlan ? (next.doms !== undefined ? next.doms : next.dom) : (next.monthly || {}).doms;
  const dows = intList(dowsIn, 1, 7);
  const doms = intList(domsIn, 1, 31);
  w.dows = dows.length ? dows : cur.weekly.dows;      // left empty → KEEP the old value, do not clear it
  m.doms = doms.length ? doms : cur.monthly.doms;
  // Specific dates. A payload without `dates` (an old UI still open somewhere) KEEPS the current rule.
  // Dates already in the past are dropped on save so the list does not grow forever.
  let sd;
  if (next.dates && typeof next.dates === 'object') {
    const today = ctx.vnDate();
    const list = exactDates(next.dates.list || []).filter((x) => x >= today);
    const g = PERIOD.times(next.dates.times || []), t1 = timeOr(next.dates.time, cur.dates.time);
    sd = { enabled: next.dates.enabled === true && list.length > 0, time: g[0] || t1, times: g.length ? g : [t1], list };
  } else {
    sd = cur.dates;
  }
  const freq = d.enabled ? 'daily' : w.enabled ? 'weekly' : m.enabled ? 'monthly' : '';
  const chosen = freq === 'weekly' ? w : freq === 'monthly' ? m : d;
  const keep = ['run', 'day'].includes(next.keep) ? next.keep : (sched[id] || {}).keep;
  sched[id] = {
    daily: d, weekly: w, monthly: m, dates: sd, ...(keep ? { keep: keep } : {}), savedAt: Date.now(),
    // copy for old builds to read:
    enabled: !!freq, freq: freq || 'daily', time: chosen.time,
    dows: w.dows, doms: m.doms, dow: w.dows[0],
  };
  writeJson(schedFile(), sched);
  return scheduleOf(id);
}
/** Run times of today (or of the Vietnam day of `now`, already shifted) under the report's schedule. */
const slotsOn = (id, now) => PERIOD.slots(scheduleOf(id), now ? now.getTime() : TZ.toLocal(Date.now(), PERIOD.tzOf(specOf(id))));
/** The next run still ahead: { date, time }, or null when nothing is planned (at most 400 days ahead). */
function nextRun(id) {
  const s = scheduleOf(id), t0 = TZ.toLocal(Date.now(), PERIOD.tzOf(specOf(id))), hhmm = new Date(t0).toISOString().slice(11, 16);
  if (!s.enabled) return null;
  for (let i = 0; i < 400; i++) {
    const t = t0 + i * 86400000, x = PERIOD.slots(s, t).find((g) => i > 0 || g > hhmm);
    if (x) return { date: new Date(t).toISOString().slice(0, 10), time: x };
  }
  return null;
}

// ── access ───────────────────────────────────────────────────────────────────
// Three nested roles. Numbers for comparing, strings for display.
const LEVEL_OF = { xem: 1, sua: 2, chu: 3 };
const ROLE_NAMES = { xem: 'Viewer', sua: 'Editor', chu: 'Report owner', admin: 'Admin' };
const mail = (x) => String(x || '').trim().toLowerCase();

function listGroups() {
  return Object.keys(groupBook).map((g) => Object.assign({ id: g }, groupBook[g]));
}
/** Groups in a set. Sets created before 30.11.2026 only have flat `items` — read as ONE
 *  unnamed group, so sets whose links were already sent keep working unchanged without manual fixes. */
function groupsOf(b) {
  if (b && Array.isArray(b.nhom) && b.nhom.length) {
    return b.nhom.map((g) => ({ ten: String((g && g.ten) || ''), items: ((g && g.items) || []).slice() }));
  }
  return [{ ten: '', items: ((b && b.items) || []).slice() }];
}
const flat = (gs) => gs.reduce((a, g) => a.concat(g.items), []);

/** Report sets, each filtered down to EXACTLY the reports this person may view. */
function listSets(user) {
  return Object.keys(bos).map((id) => {
    const b = bos[id] || {};
    // Drop codes deleted from the app first, then filter by the viewer's access.
    const groups = groupsOf(b).map((g) => ({ ten: g.ten, items: g.items.filter((rid) => ctx.state[rid]) }));
    // A group with no reports this person can view is dropped entirely — leaving an empty
    // group heading only makes people think they lost reports.
    const view = groups
      .map((g) => ({ ten: g.ten, items: g.items.filter((rid) => canView(user, rid)) }))
      .filter((g) => g.items.length);
    return {
      id, ten: b.ten || id, moTa: b.moTa || '', by: b.by || '', at: b.at || 0,
      nhom: view, items: flat(view),
      nhomAll: groups, itemsAll: flat(groups), soTat: flat(groups).length,
    };
  }).sort((a, b) => String(a.ten).localeCompare(String(b.ten), 'vi'));
}
/** One set, filtered by `user`'s access. Returns null when the set does not exist. */
function getSet(id, user) {
  if (!bos[id]) return null;
  return listSets(user).filter((x) => x.id === id)[0] || null;
}
/** Whether an email belongs to this group. */
function inGroup(g, e) {
  if (!g) return false;
  if (g.loai === 'quyTac') return !!g.duoi && mail(e).endsWith('@' + mail(g.duoi).replace(/^@/, ''));
  return (g.emails || []).some((x) => mail(x) === mail(e));
}
/** A report's access list. If it is not in the ledger yet, DERIVE it from the old acl.json —
 *  without writing it down, so it works right away with no data-migration step. */
function grantsOf(id) {
  if (Array.isArray(grantBook[id])) return grantBook[id];
  const a = acl[id];
  const ds = [];
  // A report with no rows in either ledger (new report, preview of a new report) is PRIVATE:
  // on a public install, reading «not declared» as «Everyone» would put the report on the internet the moment it is uploaded.
  // Reports in reports.json stay public as before because init() pre-writes a public acl for them.
  if (a && a.public) ds.push({ kieu: 'all', id: '', vai: 'xem' });
  for (const e of (a && a.viewers) || []) ds.push({ kieu: 'nguoi', id: mail(e), vai: 'xem' });
  return ds;
}
/** Access expiry: empty means forever. Expiry counts from THE NEXT DAY, so setting today as the expiry
 *  still lets you in today — the way people read the word «until». */
function isExpired(g) { return !!(g && g.den) && String(g.den) < ctx.vnDate(); }
function granteeName(g) {
  if (!g) return '';
  if (g.kieu === 'all') return 'Everyone at ' + ORG_();
  if (g.kieu === 'nhom') return `group ${(groupBook[g.id] || {}).ten || g.id}`;
  return g.id;
}
/** Collect every grant row matching an email on a report. Returns the highest role WITH
 *  SOURCES — so the «View as» box can say why that person gets in, not
 *  just yes or no. Expired rows are still listed but do not count toward the role. */
function accessOf(email, id) {
  const e = mail(email);
  if (!e) return { vai: '', nguon: [] };
  const source = [];
  let highest = 0;
  for (const g of grantsOf(id)) {
    const b = LEVEL_OF[g.vai] || 0;
    if (!b) continue;
    let tooNew = '';
    if (g.kieu === 'all') tooNew = 'Everyone at ' + ORG_();
    else if (g.kieu === 'nguoi' && mail(g.id) === e) tooNew = 'granted directly';
    else if (g.kieu === 'nhom' && inGroup(groupBook[g.id], e)) tooNew = granteeName(g);
    if (!tooNew) continue;
    source.push({ qua: tooNew, vai: g.vai, den: g.den || '', het: isExpired(g) });
    if (!isExpired(g) && b > highest) highest = b;
  }
  return { vai: highest === 3 ? 'chu' : highest === 2 ? 'sua' : highest === 1 ? 'xem' : '', nguon: source };
}
/** A person's highest role on a report: 'admin' | 'chu' | 'sua' | 'xem' | ''. */
function roleText(user, id) {
  if (ctx.isAdmin(user)) return 'admin';
  const role = accessOf(user && user.email, id).vai;
  // Anonymous guest (DIXI_GUEST_USER — public page without sign-in) may ONLY view, whatever the access ledger
  // grants by mistake: one wrong click on «Everyone = Editor» must not turn the whole internet into editors.
  if (role && ctx.isGuest && ctx.isGuest(user)) return 'xem';
  return role;
}
const levelOf = (v) => (v === 'admin' ? 9 : LEVEL_OF[v] || 0);
function canView(user, id) { return levelOf(roleText(user, id)) >= 1; }
function canEdit(user, id) { return levelOf(roleText(user, id)) >= 2; }
function canOwn(user, id) { return levelOf(roleText(user, id)) >= 3; }

/** Report owner = the person (or group) holding the unexpired «chu» role. There is no separate owner ledger:
 *  the owner LIVES IN the access table, so changing owner and granting access are the same action, and there is
 *  never a case of two places declaring two different owners. */
function ownersOf(id) {
  const today = ctx.vnDate();
  return grantsOf(id)
    .filter((g) => g.vai === 'chu' && g.kieu !== 'all' && !(g.den && String(g.den) < today))
    .map((g) => ({ kieu: g.kieu, id: g.id, luc: g.luc || 0, boi: g.boi || '' }));
}
/** A newly created report with no owner gets its CREATOR as owner. «No owner» is a state
 *  nobody wants yet it would be the default — asking one more question at creation just gets clicked past,
 *  so preset it and allow changing, instead of forcing a choice. */
function setOwnerIfNone(id, email) {
  const e = mail(email);
  if (!id || !EMAIL_RE.test(e)) return false;
  if (ownersOf(id).length) return false;
  const ds = grantsOf(id).map((g) => Object.assign({}, g));
  ds.push({ kieu: 'nguoi', id: e, vai: 'chu', den: '' });
  setQuyen(id, ds, e);
  ctx.note(id, `${e} is the report owner (creator)`);
  return true;
}
function visibleReports(user) { return ctx.REPORTS.filter(r => canView(user, r.preview ? r.id.replace(/-preview$/, '') : r.id)); }

/** Save a report's access list. Always keeps acl.json in sync so the backup export
 *  button and old builds can still read it. */
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
function setQuyen(id, ds, by) {
  const before = grantsOf(id).map((g) => Object.assign({}, g));
  const oldById = {};
  for (const g of before) oldById[`${g.kieu}:${mail(g.id)}`] = g;
  const out = [];
  const seen = new Set();
  for (const g of (ds || [])) {
    const kind = ['nguoi', 'nhom', 'all'].includes(g && g.kieu) ? g.kieu : '';
    // «Everyone» may only VIEW: edit / owner must be granted to a named person or group.
    const role = kind === 'all' ? 'xem' : (LEVEL_OF[g && g.vai] ? g.vai : 'xem');
    if (!kind) continue;
    const gid = kind === 'all' ? '' : String(g.id || '').trim();
    if (kind === 'nguoi' && !EMAIL_RE.test(mail(gid))) continue;
    if (kind === 'nhom' && !groupBook[gid]) continue;
    const key = `${kind}:${mail(gid)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const until = DAY_RE.test(String((g && g.den) || '')) ? String(g.den) : '';
    const current = oldById[key];
    // Unchanged rows keep who granted / when; changed rows record the person who just edited.
    const changed = !current || current.vai !== role || (current.den || '') !== until;
    out.push({
      kieu: kind, id: kind === 'nguoi' ? mail(gid) : gid, vai: role, den: until,
      boi: changed ? (mail(by) || (current && current.boi) || '') : (current.boi || ''),
      luc: changed ? Date.now() : (current.luc || 0),
    });
  }
  grantBook[id] = out.slice(0, 200);
  writeJson(grantsFile(), grantBook);
  acl[id] = {
    public: out.some((g) => g.kieu === 'all'),
    viewers: out.filter((g) => g.kieu === 'nguoi').map((g) => g.id),
  };
  writeJson(aclFile(), acl);
  return grantBook[id];
}
/** Signature of a report's access ledger. The browser sends it back on save; a mismatch means
 *  someone else just edited it, and saving anyway would overwrite their changes. */
function grantsMarkOf(id) {
  const ds = grantsOf(id);
  const s = ds.map((g) => `${g.kieu}:${mail(g.id)}:${g.vai}:${g.den || ''}`).sort().join('|');
  let h = 0;
  for (let i = 0; i < s.length; i++) h = ((h << 5) - h + s.charCodeAt(i)) | 0;
  return `${ds.length}-${(h >>> 0).toString(36)}`;
}
/** Does this list leave anyone able to view — besides admins. Expired rows
 *  do not count: they let nobody in tomorrow. */
function anyViewerLeft(ds) {
  return (ds || []).some((g) => g && ['all', 'nguoi', 'nhom'].includes(g.kieu)
    && !(g.den && String(g.den) < ctx.vnDate()));
}
/** Every report must keep at least one person who can manage it — otherwise nobody can edit access
 *  anymore. Expired rows do not count: counting them would orphan the report exactly on the expiry date. */
function anyOwnerLeft(ds) {
  return (ds || []).some((g) => g.vai === 'chu' && (g.kieu === 'nguoi' || g.kieu === 'nhom') && !isExpired(g));
}
function setAcl(id, next, by) {
  const viewers = Array.from(new Set((next.viewers || []).map(s => mail(s)).filter(s => EMAIL_RE.test(s)))).slice(0, 200);
  const keptOwners = grantsOf(id).filter((g) => g.vai !== 'xem');
  return setQuyen(id, keptOwners
    .concat(next.public ? [{ kieu: 'all', id: '', vai: 'xem' }] : [])
    .concat(viewers.map((e) => ({ kieu: 'nguoi', id: e, vai: 'xem' }))), by);
}

// ── access change log ────────────────────────────────────────────────────────
// The access ledger only keeps the final state, so it cannot answer «who granted whom, and
// when». This ledger keeps a human-readable description sentence, plus before/after snapshots
// for the recent entries so they can still be checked when there is a dispute.

// ── who has ever opened the cockpit ──────────────────────────────────────────
/** Record that someone just opened the cockpit. Writes AT MOST ONCE PER DAY per person:
 *  this ledger syncs to the store, writing on every page open is a wasted network call each time. */
function actAs(user) {
  const e = mail(user && user.email);
  if (!e) return null;
  const current = visits[e] || {};
  const day = ctx.vnDate();
  if (current.ngay === day) return current;
  visits[e] = { ten: (user.name || current.ten || ''), ngay: day, lan: Date.now(), docDen: current.docDen || 0 };
  writeJson(visitsFile(), visits);
  return visits[e];
}
const hasVisited = (e) => !!visits[mail(e)];
/** Accepted email domains — per DIXI_EMAIL_DOMAINS (subdomains included). */
const DOMAIN_OK_RE = new RegExp(EMAIL_OK_SRC);
const addedAdminsList = () => addedAdmins.slice();
/** List of people who have ever opened the cockpit — so the add-access box can suggest people, not
 *  just groups. The app has no staff directory, so this is the only source of names. */
function visitorList() {
  return Object.keys(visits).map((e) => ({ email: e, ten: (visits[e] || {}).ten || '' }))
    .sort((a, b) => a.email.localeCompare(b.email)).slice(0, 500);
}
/** Split a pasted batch of emails: returns a clean list plus skipped and duplicate counts, so the
 *  screen can say «valid 6 · skipped 1 · duplicate 0» instead of silently swallowing bad lines. */
function parseEmails(raw) {
  const parts = String(raw || '').split(/[\s,;]+/).filter(Boolean);
  const ok = []; const dropped = []; let duplicates = 0;
  const seen = new Set();
  for (const x of parts) {
    const e = mail(x);
    if (!EMAIL_RE.test(e) || !DOMAIN_OK_RE.test(e)) { dropped.push(x.slice(0, 60)); continue; }
    if (seen.has(e)) { duplicates++; continue; }
    seen.add(e); ok.push(e);
  }
  return { ok: ok.slice(0, 2000), bo: dropped.slice(0, 20), trung: duplicates };
}
/** View as another person: you can only inspect reports YOU manage, so nobody can
 *  use this box to probe what other people can open outside their own scope. */
function viewAs(user, email) {
  const e = mail(email);
  const isAdmin = (ctx.ADMINS || []).map(mail).includes(e);
  const out = [];
  for (const r of ctx.REPORTS) {
    if (r.preview || !canOwn(user, r.id)) continue;
    const g = isAdmin ? { vai: 'admin', nguon: [{ qua: 'is an admin', vai: 'chu', den: '', het: false }] } : accessOf(e, r.id);
    const entry = { id: r.id, title: r.title, vai: g.vai, nguon: g.nguon };
    // Row-level security: which rows that person gets (null = all data), and the rules that give it.
    if (ctx.rls && ctx.rls.isOn(r.id)) {
      const sc = g.vai ? ctx.rls.scopeFor({ email: e }, r.id) : [];
      entry.rls = { scope: sc, text: ctx.rls.scopeText(sc, r.id), none: ctx.rls.isEmpty(sc), rules: ctx.rls.explain(e, r.id) };
    }
    out.push(entry);
  }
  return { email: e, laAdmin: isAdmin, daVao: hasVisited(e), reports: out };
}

// ── data for the cockpit page ────────────────────────────────────────────────
function snapshot(user) {
  const admin = ctx.isAdmin(user);
  actAs(user);                                   // record the visit, at most once a day
  assignMissingCodes();                                      // newly added reports get a code right away
  const reports = visibleReports(user).map((r) => {
    const s = ctx.state[r.id] || {};
    const baseId = r.preview ? r.id.replace(/-preview$/, '') : r.id;
    const out = {
      id: r.id, ma: codeOf(r.id), title: r.title, preview: r.preview || null, isPreview: !!r.preview,
      external: !!r.external,
      goDuoc: !!(r.external || reportsBook.some((e) => e.id === r.id)),   // reports declared in reports.json cannot
      choKichHoat: !!(r.preview && pendingPkg[baseId]),
      ghiChu: r.external ? String((external.filter((e) => e.id === r.id)[0] || {}).note || '') : '',
      phase: s.phase || 'chua-dung', phaseText: ctx.PHASE[s.phase] || '', step: s.step || '', error: s.error || '',
      // Since v78 each build PERIOD has its own record (state[id].chay[period]), because two periods of the same
      // report can run in parallel. The «building» strip must read here to know which period is running, for
      // how long, and which period the Stop button targets — `startedAt` outside is only the total for the whole
      // report, so it can no longer be used to time each run.
      chay: Object.keys(s.chay || {}).sort().map((k) => ({
        ky: k,
        startedAt: s.chay[k].startedAt || 0,
        peakMb: s.chay[k].peakMb || 0,
        step: String(s.chay[k].step || ''),
      })),
      builtAt: s.builtAt || 0, builtFor: s.builtFor || '', bytes: s.bytes || 0,
      buildSec: s.buildSec || 0, dataMb: s.dataMb || 0, builtPeakMb: s.builtPeakMb || 0,
      fresh: r.external ? null : freshOf(r.id),
      activePeriod: activePeriod(r.id), periods: listPeriods(r.id), ready: !!activePath(r.id),
      // Report owner email only for people who can manage the report — public guests need not know who is behind it.
      chu: canEdit(user, baseId) ? ownersOf(baseId) : [],
      tag: kindOfReport(r.id),
      vai: roleText(user, baseId),
      canManage: canEdit(user, baseId),
      canOwn: canOwn(user, baseId),
    };
    out.vaiText = ROLE_NAMES[out.vai] || '';
    // Memory cap (08.12.2026): level in force, level set by an admin, app default — only admins see/change it.
    if (admin && !r.external) {
      out.heap = { mb: ctx.heapOf ? ctx.heapOf(r.id) : 0, dat: Number(heaps[r.id]) || 0,
        goi: Number(r.heapMb) || 0, macDinh: ctx.HEAP_MB || 0, tran: ctx.HEAP_CEILING || 0 };
    }
    // Differences after a refresh that nobody has looked at (reportchecks.js): for the people who can do something about them.
    if (out.canManage && !r.preview && !r.external && ctx.sources && !(ctx.rls && ctx.rls.isOn(baseId) && ctx.rls.scopeFor(user, baseId))) { try { out.look = ctx.sources.issues(r.id).map((i) => i.title); } catch { /* no book yet */ } }
    if (out.canManage) {
      out.log = (s.log || []).join('\n');
      out.versions = (r.preview || r.external) ? null : versionList(r);
      out.quyen = r.preview ? null : grantsOf(baseId);
      out.rls = !r.preview && !!(ctx.rls && ctx.rls.isOn(baseId));
      out.quyenV = r.preview ? '' : grantsMarkOf(baseId);
      out.sched = (r.preview || r.external) ? null : scheduleOf(r.id);
      out.live = (ctx.live && !r.external) ? ctx.live.info(r.id) : null;   // { ttl, at, ms, count, error } when the package has direct queries
      out.slots = out.sched ? ctx.slotsToday(r.id) : [];        // today's runs: [{ time, st, next }]
      out.next = out.sched ? nextRun(r.id) : null;
      const z = PERIOD.tzOf(out.sched ? specOf(r.id) : null);
      if (z !== TZ.APP) out.tzName = TZ.name(z);
      out.backfill = r.external ? null : ctx.backfill.info(r.id);
      out.coSo = !!(specOf(r.id) || {}).log;
      out.old = r.external ? [] : oldBuilds(r.id);                // versions of past dates replaced in the last 30 days
    }
    return out;
  });
  return {
    me: { email: user.email, name: profileOf(user.email).name || user.name || user.email, ssoName: user.name || '',
      isAdmin: admin, isGuest: !!(ctx.isGuest && ctx.isGuest(user)),
      profile: { name: profileOf(user.email).name || '', start: profileOf(user.email).start || '' } },
    env: {
      rebuildAt: ctx.REBUILD_AT, maxPeriods: MAX_PERIODS, ephemeral: EPHEMERAL, today: ctx.vnDate(),
      connBy: String(process.env.DIXI_CONNECTIONS_BY || 'editors').trim().toLowerCase(),   // who may add connections (connectors.js)
      loai: kindBook,
      // Number of builds in flight and memory reserved — so the cockpit page can say why a
      // report is waiting instead of leaving people to guess.
      dangDung: ctx.building ? ctx.building() : null,
      // One run at a time, for the «Builds in flight» table on the Usage page. Everyone can see it — the
      // «building» strip at the top is already shown to everyone; the Stop button is where access is checked.
      // Non-admins only see build runs of reports they can view, and do not see who clicked.
      dsDung: (ctx.runsNow ? ctx.runsNow() : [])
        .filter((j) => admin || canView(user, String(j.id).replace(/-preview$/, '')))
        .map((j) => (admin || canEdit(user, String(j.id).replace(/-preview$/, '')) ? j : Object.assign({}, j, { by: '' }))),
      // With an external store, builds and configuration survive every deployment — no more
      // reason to stick a "temporary disk" warning on four tabs as before.
      luuBen: !EPHEMERAL || !!(ctx.storeOn && ctx.storeOn()),
      admins: admin ? ctx.ADMINS.slice() : undefined,      // only admins see the admin list
      adminThem: admin ? addedAdmins.slice() : undefined,    // people added through the UI
      duoiOk: DOMAIN_TEN,
      share: process.env.DIXI_SHARE !== '0',   // share links /s/ (sharelinks.js)
      tools: ctx.tools ? ctx.tools(user) : {},  // Data entry menu item (datasets.js), builder, catalog
      healthN: admin && ctx.healthCount ? ctx.healthCount() : 0,   // menu badge on System → Health
      ver: appVersion(),
      ext: admin ? { cards: extensions.settingsCards(), info: extensions.info() } : undefined,   // installed extensions: Settings cards, About card, banner
      update: admin ? updateInfo() : null,                           // a newer Dixi version is published (admins only)
      dataDir: admin ? DATA : undefined,
      vaiTen: ROLE_NAMES,
    },
    // Code lookup for EVERY report: the Groups page and the Opens page print codes by id and do not
    // have the report entries at hand. Sent to admins only — only they open those two pages anyway.
    maMap: admin ? Object.fromEntries(ctx.REPORTS.map((r) => [r.id, codeOf(r.id)])) : undefined,
    // Suggestions for the add-access box: people who have opened the cockpit before. Sent only to people
    // who manage some report — regular viewers do not need a list of colleagues.
    nguoiDaVao: reports.some((r) => r.canOwn) ? visitorList() : [],
    trash: (emptyTrash(), trashOf(user)),
    // Unread access-change notices, only the ones that mention the current viewer.
    // Anyone who manages some report needs to see the group list to grant access.
    nhoms: reports.some((r) => r.canOwn) ? listGroups().map((g) => ({
      id: g.id, ten: g.ten, moTa: g.moTa || '', loai: g.loai, duoi: g.duoi || '',
      so: g.loai === 'quyTac' ? null : (g.emails || []).length,
      // Rule-based groups do not keep a member list, so count by who HAS EVER opened the cockpit.
      soVao: Object.keys(visits).filter((e) => inGroup(g, e)).length,
      // Emails granted but never signed in: either a typo, or that person has not come in yet.
      chuaVao: g.loai === 'quyTac' ? [] : (g.emails || []).filter((e) => !hasVisited(e)),
      emails: admin ? (g.emails || []) : undefined,
      dungO: ctx.REPORTS.filter((r) => grantsOf(r.id).some((x) => x.kieu === 'nhom' && x.id === g.id)).map((r) => r.id),
    })) : [],
    // Report sets. Regular users only see sets that still hold at least one report they can open;
    // admins also see empty sets, otherwise removing every report makes the set vanish
    // from the menu with no way left to fix it.
    bos: listSets(user)
      .filter((b) => admin || b.items.length)
      .map((b) => (admin ? b : Object.assign({}, b, { nhomAll: undefined, itemsAll: undefined, soTat: undefined }))),
    reports,
  };
}

// ── memory and period store measurements (for /_fs) ─────────────────────────
/** The process's OWN cgroup directory (cgroup v2, line «0::<path>» in /proc/self/cgroup).
 *  In a container it is the root /sys/fs/cgroup; under systemd it is
 *  /sys/fs/cgroup/system.slice/<name>.service — the root has NO memory.max, so before
 *  12.12.2026 the Usage page on the VPS did not see the RAM cap. If unreadable, fall back to the root as before. */
const CG = (() => {
  try {
    const m = String(fs.readFileSync('/proc/self/cgroup', 'utf8')).match(/^0::(\S*)$/m);
    const d = path.join('/sys/fs/cgroup', m ? m[1] : '/');
    return fs.existsSync(path.join(d, 'memory.current')) ? d : '/sys/fs/cgroup';
  } catch (e) { return '/sys/fs/cgroup'; }
})();
/** Real pod RAM: cgroup is the number the platform uses to kill the app, rss is only the main process. */
function measureMemory() {
  const out = { rssMb: Math.round(process.memoryUsage().rss / 1048576) };
  const readNumber = (f) => Number(String(fs.readFileSync(f, 'utf8')).trim());
  try {
    out.cgroupDungMb = Math.round(readNumber('/sys/fs/cgroup/memory/memory.usage_in_bytes') / 1048576);
    const limit = readNumber('/sys/fs/cgroup/memory/memory.limit_in_bytes');
    out.cgroupTranMb = limit > 1e15 ? null : Math.round(limit / 1048576);          // huge number = no cap set
  } catch (e) {
    try {
      out.cgroupDungMb = Math.round(readNumber(CG + '/memory.current') / 1048576);
      const limit = String(fs.readFileSync(CG + '/memory.max', 'utf8')).trim();   // «max» = no cap set
      out.cgroupTranMb = limit === 'max' ? null : Math.round(Number(limit) / 1048576);
    }
    catch (e2) { out.cgroup = 'unreadable'; }
  }
  return out;
}
/** Pod resources for the monitoring page. cgroup is the number the PLATFORM uses to kill the app; `rss` is only
 *  the main process so it is always smaller. Reads both cgroup v2 and v1 since we do not know which one the
 *  platform runs, and each keeps its numbers in different files. A missing file returns null, NEVER throws: a
 *  monitoring page must not be allowed to kill the app. */
function measureResources() {
  const numberIn = (f) => Number(String(fs.readFileSync(f, 'utf8')).trim());
  const tryRead = (fn, md) => {
    try { const v = fn(); return (v === undefined || v === null || Number.isNaN(v)) ? md : v; }
    catch (e) { return md; }
  };
  const MB = (n) => (n === null || n === undefined ? null : Math.round(n / 1048576));
  const statField = (file, k) => tryRead(() => {
    const m = String(fs.readFileSync(file, 'utf8')).match(new RegExp('^' + k + ' (\\d+)', 'm'));
    return m ? Number(m[1]) : null;
  }, null);
  const mem = process.memoryUsage();
  const out = { luc: Date.now(), rssMb: MB(mem.rss), heapMb: MB(mem.heapUsed) };

  out.dungMb = tryRead(() => MB(numberIn(CG + '/memory.current')),
                  tryRead(() => MB(numberIn('/sys/fs/cgroup/memory/memory.usage_in_bytes')), null));
  const memMax = tryRead(() => numberIn(CG + '/memory.max'),
                   tryRead(() => numberIn('/sys/fs/cgroup/memory/memory.limit_in_bytes'), null));
  out.tranMb = (!memMax || memMax > 1e15) ? null : MB(memMax);      // huge number = no cap set
  out.dinhMb = tryRead(() => MB(numberIn(CG + '/memory.peak')),
                  tryRead(() => MB(numberIn('/sys/fs/cgroup/memory/memory.max_usage_in_bytes')), null));
  // The most valuable question on this page: HAS IT HIT THE CAP. cgroup v2 keeps it in `memory.events`,
  // v1 only has `failcnt`. Non-zero means the pod was at some point forced to reclaim memory — not dead, but close.
  out.chamTran = tryRead(() => statField(CG + '/memory.events', 'max'),
                    tryRead(() => numberIn('/sys/fs/cgroup/memory/memory.failcnt'), null));
  out.biGiet = statField(CG + '/memory.events', 'oom_kill');
  // CPU: the app has only 1 CPU, so "peak CPU" does NOT show as a high percentage — the percentage hits
  // the ceiling and stays there. The real signal is being throttled.
  out.cpu = {
    soLanBiBop: tryRead(() => statField(CG + '/cpu.stat', 'nr_throttled'),
                    tryRead(() => statField('/sys/fs/cgroup/cpu/cpu.stat', 'nr_throttled'), null)),
    bopMs: tryRead(() => { const u = statField(CG + '/cpu.stat', 'throttled_usec'); return u === null ? null : Math.round(u / 1000); },
               tryRead(() => { const n = statField('/sys/fs/cgroup/cpu/cpu.stat', 'throttled_time'); return n === null ? null : Math.round(n / 1e6); }, null)),
    dungMs: tryRead(() => { const u = statField(CG + '/cpu.stat', 'usage_usec'); return u === null ? null : Math.round(u / 1000); }, null),
  };
  // This platform (measured 01.12.2026) allows reading `memory.current` and `memory.max` but NOT
  // `memory.events`, `memory.peak`, `cpu.stat` — i.e. the two most valuable numbers (has it hit the cap,
  // is the CPU throttled) cannot be had from the kernel. Record WHAT IS READABLE so the page can say plainly
  // "not readable" instead of showing a dash that viewers take for zero.
  out.docDuoc = {};
  ['memory.current', 'memory.max', 'memory.peak', 'memory.events', 'cpu.stat', 'cpu.max',
   'memory/memory.usage_in_bytes', 'memory/memory.limit_in_bytes', 'memory/memory.max_usage_in_bytes',
   'memory/memory.failcnt', 'cpu/cpu.stat'].forEach((f) => {
    out.docDuoc[f] = tryRead(() => { fs.readFileSync((f.includes('/') ? '/sys/fs/cgroup/' : CG + '/') + f, 'utf8'); return true; }, false);
  });
  return out;
}

// Background sampling: opening the page must show the TREND, and a peak that happens between two page
// opens is not lost. 20 seconds × 180 samples = one hour, a few dozen KB.
const SAMPLES = [];
function takeSample() {
  try {
    const m = measureResources();
    const d = ctx.building ? ctx.building() : {};
    SAMPLES.push({ luc: m.luc, dungMb: m.dungMb, rssMb: m.rssMb,
               soBuild: d.so || 0, datChoMb: d.mb || 0, bopMs: m.cpu.bopMs });
    if (SAMPLES.length > 180) SAMPLES.shift();
  } catch (e) { /* measurement failed: drop this sample, nothing else */ }
}
takeSample();
const _memClock = setInterval(takeSample, 20000);
if (_memClock && _memClock.unref) _memClock.unref();

/** How much space the kept builds take — they live in WORK, i.e. RAM if WORK is on tmpfs. */
function measureStore() {
  const out = { thuMuc: ctx.WORK, tongMb: 0, theoBaoCao: {} };
  for (const r of ctx.REPORTS) {
    let n = 0;
    for (const p of listPeriods(r.id)) {
      n += p.bytes;
      try { n += fs.statSync(`${periodPath(r.id, p.date)}.gz`).size; } catch (e) { /* not compressed yet */ }
    }
    if (n) out.theoBaoCao[r.id] = Math.round(n / 1048576) + ' MB';
    out.tongMb += n;
  }
  out.tongMb = Math.round(out.tongMb / 1048576);
  return out;
}

// ── API ──────────────────────────────────────────────────────────────────────
function readBody(req, limit) {
  return new Promise((resolve) => {
    const chunks = []; let n = 0;
    req.on('data', (c) => { n += c.length; if (n > (limit || 64 * 1024)) { req.destroy(); resolve(null); } else chunks.push(c); });
    req.on('end', () => { try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); } catch { resolve(null); } });
    req.on('error', () => resolve(null));
  });
}

/** Returns true if the request has been handled. */
function appVersion() { return require('./version.js').version(); }
// ── Extension hooks (extensions.js, docs/extensions.md) ────────────────────────────────────────────────────
// Open default = no restriction: with no extension loaded `tuChoi` always answers '' and nothing here changes behaviour.
/** People who may change reports: admins + every person with edit / owner rights on at least one report. */
function editorList() {
  const ai = new Set();
  (ctx.ADMINS || []).forEach((e) => ai.add(mail(e)));
  addedAdmins.forEach((e) => ai.add(mail(e)));
  const reports = ctx.REPORTS.filter((r) => !r.preview);
  const candidates = new Set(Object.keys(visits));
  Object.keys(grantBook).forEach((id) => (grantBook[id] || []).forEach((g) => { if (g.kieu === 'nguoi' && g.id) candidates.add(mail(g.id)); }));
  candidates.forEach((e) => {
    if (!e || ai.has(e) || !e.includes('@')) return;
    if (reports.some((r) => { const v = accessOf(e, r.id).vai; return v === 'sua' || v === 'chu'; })) ai.add(e);
  });
  return [...ai].filter((e) => e && e.includes('@'));
}
const isSampleReport = (id) => /^sample-/.test(String(id || ''));
/** The refusal message of an extension hook (beforeCreateReport / beforeGrantEdit), or '' when it is allowed. The context
 *  carries what a limit needs: published reports (not previews or samples) and the people who can edit today. */
function tuChoi(hook, extra) {
  if (!extensions.has(hook)) return '';
  const reports = ctx.REPORTS.filter((r) => !r.preview && !isSampleReport(r.id)).map((r) => r.id);
  return extensions.refusal(hook, Object.assign({ reports, editors: editorList() }, extra));
}
// ── «A new version is available» (15.12.2026) ─────────────────────────────────────────────────────────────
// Self-hosted installs stay on the version they installed, keeping any hole a later version fixed. Once a day the server
// reads a small public file (DIXI_UPDATE_URL, default https://usedixi.com/version.json: { version, released, notes, url })
// and admins see a notice when it is newer. Sends nothing about the install (a plain GET). DIXI_UPDATE_CHECK=0 turns it off
// (servers without internet simply never see the notice).
let newRelease = null, newReleaseAt = 0;
const versionParts = (v) => String(v || '').split('.').map((x) => parseInt(x, 10) || 0);
function isNewer(a, b) { const x = versionParts(a), y = versionParts(b); for (let i = 0; i < 3; i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); } return false; }
function checkRelease() {
  if (process.env.DIXI_UPDATE_CHECK === '0' || Date.now() - newReleaseAt < 24 * 3600000) return;
  newReleaseAt = Date.now();
  const url = process.env.DIXI_UPDATE_URL || 'https://usedixi.com/version.json';
  const ac = new AbortController(); const timer = setTimeout(() => ac.abort(), 10000);
  fetch(url, { signal: ac.signal, headers: { accept: 'application/json' } }).then((r) => (r.ok ? r.json() : null)).then((j) => {
    if (j && /^\d+\.\d+\.\d+/.test(String(j.version || ''))) {
      newRelease = { version: String(j.version).slice(0, 20), released: String(j.released || '').slice(0, 10), notes: String(j.notes || '').slice(0, 600), url: String(j.url || '').slice(0, 300) };
    }
  }).catch(() => { /* offline install: no notice */ }).finally(() => clearTimeout(timer));
}
function updateInfo() {
  checkRelease();
  const cur = appVersion().version;
  return newRelease && cur && isNewer(newRelease.version, cur) ? Object.assign({ current: cur }, newRelease) : null;
}
// ── Getting started: sample reports (15.12.2026) ─────────────────────────────────────────────────────────────
// One click gives a fresh install something real to look at: three finished demo reports, one refreshable report
// (a code package with generated data — refresh, schedule, e-mail, Excel all work on it) and a sample table for
// Explore. Fictional company («Harbor Lane Market»). Ids start with «sample-», so they are easy to spot and delete.
async function installSample(id, title, files, by) {
  const problem = ctx.checkPackage(files);
  if (problem) throw new Error(problem);
  const v = registerVersion(id, files, { by, specVersion: 'sample-1', note: 'Sample report' });
  const dir = pkgDirFor(id, v);
  if (!ctx.addAppReport(id, title, dir, 0)) throw new Error('Could not add the sample report.');
  await addToReportsBook({ id, title, version: v, heapMb: 0 });
  setOwnerIfNone(id, by);
  const e = await activateVersion(id, v);
  if (e) throw new Error(e);
  ctx.enqueue(id, { by });
}
function sampleRows() {
  // 2 years × 12 months × 9 stores × 3 categories, deterministic: same numbers on every install.
  let seed = 20261215; const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  const ch = [['North', 'Riverside'], ['North', 'Old Town'], ['North', 'Hillcrest'], ['Central', 'Midtown'], ['Central', 'Market Sq.'], ['Central', 'Lakeside'], ['South', 'Bayfront'], ['South', 'Southpoint'], ['South', 'Seaview']];
  const out = [];
  /** @type {[string, number][]} */
  const categories = [['Fresh', 21000], ['Grocery', 34000], ['Household', 12000]];
  for (const year of [2025, 2026]) for (let m = 1; m <= 12; m++) for (const [region, name] of ch) for (const [cat, base] of categories) {
    const rev = Math.round(base * (0.8 + rnd() * 0.4) * (year === 2026 ? 1.06 : 1));
    out.push([`${year}-${String(m).padStart(2, '0')}-01`, region, 'Harbor Lane ' + name, cat, rev, Math.round(rev / (18 + rnd() * 8)), Math.round(rev * (0.005 + rnd() * 0.02))]);
  }
  return out;
}

function api(req, res, url, user) {
  const admin = ctx.isAdmin(user);
  const json = (code, obj) => { res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); res.end(JSON.stringify(obj)); };
  const p = url.pathname;

  if (req.method === 'GET' && p === '/_cockpit') { json(200, snapshot(user)); return true; }

  if (req.method === 'POST' && p === '/_samples/install') {
    if (!admin) { json(403, { error: 'Only admins can load sample reports.' }); return true; }
    (async () => {
      const root = path.join(ctx.ROOT, 'samples');
      const added = [], dropped = [];
      let man = [];
      try { man = JSON.parse(fs.readFileSync(path.join(root, 'static', 'manifest.json'), 'utf8')); } catch (e) { /* none in this image */ }
      for (const m of man) {
        const id = 'sample-' + String(m.id).replace(/[^a-z0-9-]/g, '');
        const file = path.join(root, 'static', `${m.id}.html`);
        if (ctx.state[id] || inTrash(id) || !fs.existsSync(file)) continue;
        if (tuChoi('beforeCreateReport', { id, title: String(m.title || id), user: user.email, source: 'sample' })) { dropped.push(id); continue; }
        setExternal(external.filter((e) => e.id !== id).concat([{ id, title: String(m.title || id), note: 'Sample report with fictional data. It can be deleted at any time.' }]));
        if (ctx.addExternal) ctx.addExternal(id, String(m.title || id));
        setOwnerIfNone(id, user.email);
        const samplePage = path.join(ctx.WORK, id, 'sample-upload.html');
        fs.mkdirSync(path.dirname(samplePage), { recursive: true });
        fs.copyFileSync(file, samplePage);
        savePeriod(id, ctx.vnDate(), samplePage, 'sample');
        added.push(id);
      }
      const pk = path.join(root, 'sales-package'), idp = 'sample-sales';
      if (fs.existsSync(path.join(pk, 'spec.json')) && !ctx.state[idp] && !inTrash(idp) && tuChoi('beforeCreateReport', { id: idp, title: 'Sample sales', user: user.email, source: 'sample' })) dropped.push(idp);
      else if (fs.existsSync(path.join(pk, 'spec.json')) && !ctx.state[idp] && !inTrash(idp)) {
        {
          const spec = JSON.parse(fs.readFileSync(path.join(pk, 'spec.json'), 'utf8'));
          delete spec.rls;
          Object.assign(spec, { title: 'Harbor Lane — Sales by region (sample)', version: 'sample-1' });
          const files = [{ path: 'spec.json', content: JSON.stringify(spec, null, 1) }];
          (function walk(rel) {
            for (const d of fs.readdirSync(path.join(pk, rel), { withFileTypes: true })) {
              const r = rel ? `${rel}/${d.name}` : d.name;
              if (d.isDirectory()) walk(r);
              else if (r !== 'spec.json') files.push({ path: r, content: fs.readFileSync(path.join(pk, r), 'utf8') });
            }
          })('');
          await installSample(idp, spec.title, files, user.email);
          added.push(idp);
        }
      }
      let changed = false;
      if (ctx.createSampleTable) {
        try {
          changed = ctx.createSampleTable('sample_sales', 'Sample sales (Harbor Lane)', [
            { name: 'month', type: 'DATE' }, { name: 'region', type: 'STRING' }, { name: 'store', type: 'STRING' }, { name: 'category', type: 'STRING' },
            { name: 'revenue', type: 'NUMBER' }, { name: 'orders', type: 'INTEGER' }, { name: 'shrinkage', type: 'NUMBER' }], sampleRows(), user.email);
        } catch (e) { console.log(`[samples] sample table: ${e.message}`); }
      }
      console.log(`[samples] ${user.email} loaded: ${added.join(', ') || 'nothing new'}${changed ? ' + sample_sales table' : ''}`);
      json(200, { ok: true, added: added, table: changed, skipped: dropped,
        message: added.length || changed ? `Added ${added.length} sample report${added.length === 1 ? '' : 's'}${changed ? ' and a sample table for Explore' : ''}.` + (dropped.length ? ` ${dropped.length} skipped: the limit on reports is reached.` : '')
          : 'The sample reports are already loaded.' });
    })().catch((e) => json(500, { error: String((e && e.message) || e) }));
    return true;
  }

  // Trash: restore a deleted report exactly as it was, or erase it for good (admins only).
  if (req.method === 'POST' && p === '/_trash') {
    readBody(req).then(async (b) => {
      if (!b) return json(400, { error: 'Invalid body.' });
      const id = String(b.id || '').toLowerCase();
      const entry = trash.find((x) => x.id === id);
      if (!entry) return json(404, { error: 'This item is not in Trash.' });
      const isOwner = (entry.chu || []).map(mail).includes(mail(user.email));
      if (b.action === 'purge') {
        if (!ctx.isAdmin(user)) return json(403, { error: 'Only admins can delete items permanently.' });
        try { fs.rmSync(trashDir(id), { recursive: true, force: true }); } catch (e) { /* ignore */ }
        setTrash(trash.filter((x) => x.id !== id));
        console.log(`[cockpit] ${user.email} erased ${id} from Trash for good`);
        return json(200, { ok: true, message: `${entry.title} was permanently deleted.` });
      }
      if (b.action !== 'restore') return json(400, { error: 'Unknown action.' });
      if (!ctx.isAdmin(user) && !isOwner) return json(403, { error: 'Only the report owner or an admin can restore this report.' });
      if (ctx.state[id]) return json(409, { error: `Code ${id.toUpperCase()} is in use by another report.` });
      const trashed = trashDir(id), target = path.join(ctx.WORK, id);
      try {
        if (fs.existsSync(trashed)) {
          fs.rmSync(target, { recursive: true, force: true });
          try { fs.renameSync(trashed, target); } catch (e) { fs.cpSync(trashed, target, { recursive: true }); fs.rmSync(trashed, { recursive: true, force: true }); }
        }
      } catch (e) { return json(500, { error: `Could not restore the files: ${e.message}` }); }
      if (entry.kieu === 'tuKho') {
        await addToReportsBook(entry.entry);
        const ok = ctx.addFromStore ? await ctx.addFromStore(entry.entry) : false;
        if (!ok) return json(500, { error: 'The files were restored, but the report package could not be loaded. Try again.' });
      } else {
        const xa = await storeBook('external.json');
        setExternal((xa || external).filter((e) => e && e.id !== id).concat([entry.entry]));
        if (ctx.addExternal) ctx.addExternal(id, entry.entry.title || entry.title);
      }
      if (ctx.state[id] && entry.activePeriod) ctx.state[id].activePeriod = entry.activePeriod;
      setTrash(trash.filter((x) => x.id !== id));
      ctx.note(id, `${user.email} restored the report from Trash`);
      console.log(`[cockpit] ${user.email} restored ${id} from Trash`);
      json(200, { ok: true, id, message: `${entry.title} restored.` });
    }).catch((e) => json(500, { error: String((e && e.message) || e) }));
    return true;
  }

  // Data model of ONE period: dataset names, columns, row counts, the source. For people who can edit the report — the only
  // ones who can open its drawer. (VIEW access was enough until 19.12.2026, although no viewer had a screen that used it.)
  if (req.method === 'GET' && p === '/_datamodel') {
    const id = String(url.searchParams.get('id') || '');
    const period = String(url.searchParams.get('period') || '');
    if (!ctx.state[id]) { json(404, { error: 'No report with that code.' }); return true; }
    if (!canEdit(user, id.replace(/-preview$/, ''))) { json(403, { error: 'You need edit access on this report.' }); return true; }
    // Row-level security: the model holds full row counts and sample rows — only people who see all data get it.
    if (ctx.rls && ctx.rls.isOn(id) && ctx.rls.scopeFor(user, id)) {
      json(200, { id, ky: period, model: null, coKy: [], note: 'This report uses row-level security: the data model is shown only to people who can see all data.' });
      return true;
    }
    json(200, { id, ky: period, model: modelOf(id, period), coKy: modelPeriods(id) });
    return true;
  }

  // Set the report owner in ONE step. Still goes through setQuyen, so every constraint of the access
  // table stays; unlike the access screen, it does not require resending the whole list.
  // Admin adds / renames / deletes a kind. Nobody else: kind labels show on everyone's list,
  // so it is a shared matter, not one person's customization.
  // The CALLER's own profile — there is no email parameter, so nobody can edit someone else's profile.
  if (req.method === 'POST' && p === '/_profile') {
    if (ctx.isGuest && ctx.isGuest(user)) { json(403, { error: 'Guests have no account to update.' }); return true; }
    readBody(req).then((b) => {
      if (!b) return json(400, { error: 'Invalid body.' });
      const e = mail(user.email);
      const name = cleanName(b.name).replace(/\s+/g, ' ').slice(0, 60);
      const start = START_PAGES.includes(b.start) ? b.start : '';
      if (!name && !start) delete profiles[e]; else profiles[e] = { name, start, luc: Date.now() };
      writeJson(profilesFile(), profiles);
      json(200, { ok: true, profile: profiles[e] || {}, message: 'Account saved.' });
    });
    return true;
  }

  if (req.method === 'POST' && p === '/_kinds') {
    if (!ctx.isAdmin(user)) { json(403, { error: 'Only admins can edit the kind list.' }); return true; }
    readBody(req).then((b) => {
      if (!b) { json(400, { error: 'Invalid body.' }); return; }
      const name = String(b.ten || '').trim();
      const kindId = String(b.id || b.ch || '').trim() || kindSlug(name);
      if (!name) {
        if (DEFAULT_KINDS[kindId]) { json(422, { error: `Kind “${DEFAULT_KINDS[kindId]}” ships with the app and cannot be deleted.` }); return; }
        const inUse = useCount(kindId);
        if (inUse.length && !b.cuXoa) {
          json(409, { error: `${inUse.length} report(s) use this kind (${inUse.slice(0, 6).join(', ')}). `
            + 'Deleting the kind removes it from these reports. Codes and links do not change.', dang: inUse });
          return;
        }
      }
      const problem = setKind(kindId, name);
      if (problem) { json(422, { error: problem }); return; }
      if (ctx.store && ctx.store.putBook) {
        try { ctx.store.putBook('kinds.json', kindBook); ctx.store.putBook('tags.json', kindOfBook); } catch (e) { /* ignore */ }
      }
      console.log(`[cockpit] ${user.email} ${name ? `set kind ${kindId} = ${name}` : `deleted kind ${kindId}`}`);
      json(200, { ok: true, loai: kindBook, message: name ? `Kind “${name}” saved.` : 'Kind deleted.' });
    }).catch((e) => json(500, { error: String((e && e.message) || e) }));
    return true;
  }

  // Tag a report. Does NOT touch the display code or the technical key.
  if (req.method === 'POST' && p === '/_tag') {
    readBody(req).then((b) => {
      if (!b) { json(400, { error: 'Invalid body.' }); return; }
      const id = String(b.id || '');
      if (!ctx.state[id]) { json(404, { error: 'No such report.' }); return; }
      if (!canEdit(user, baseIdOf(id))) { json(403, { error: 'You need edit access on this report.' }); return; }
      const problem = setReportKind(id, b.loai);
      if (problem) { json(422, { error: problem }); return; }
      if (ctx.store && ctx.store.putBook) { try { ctx.store.putBook('tags.json', kindOfBook); } catch (e) { /* ignore */ } }
      const name = kindBook[kindOfReport(id)] || '';
      ctx.note(id, `${user.email} set tag: ${name || '(tag removed)'}`);
      json(200, { ok: true, id, tag: kindOfReport(id), message: name ? `${codeOf(id)} → ${name}.` : `${codeOf(id)}: kind removed.` });
    }).catch((e) => json(500, { error: String((e && e.message) || e) }));
    return true;
  }

  if (req.method === 'POST' && p === '/_owner') {
    readBody(req).then((b) => {
      if (!b) { json(400, { error: 'Invalid body.' }); return; }
      const id = String(b.id || '');
      const em = mail(b.email || '');
      if (!ctx.state[id]) { json(404, { error: 'No such report.' }); return; }
      if (!canOwn(user, id)) { json(403, { error: 'Only the report owner or an admin can set the owner.' }); return; }
      if (!EMAIL_RE.test(em) || !DOMAIN_OK_RE.test(em)) { json(422, { error: `A valid email at ${DOMAIN_TEN} is required.` }); return; }
      const noChu = tuChoi('beforeGrantEdit', { reportId: id, user: user.email, emails: [em], domainRule: false });
      if (noChu) { json(402, { error: noChu }); return; }
      // If this person already has another role (view/edit), PROMOTE them to owner rather than adding a second row.
      const ds = grantsOf(id).map((g) => Object.assign({}, g))
        .filter((g) => !(g.kieu === 'nguoi' && g.id === em));
      ds.push({ kieu: 'nguoi', id: em, vai: 'chu', den: '' });
      setQuyen(id, ds, user.email);
      ctx.note(id, `${user.email} made ${em} the report owner`);
      json(200, { ok: true, id, chu: ownersOf(id), message: `${em.split('@')[0]} is now the owner of report ${String(id).toUpperCase()}.` });
    }).catch((e) => json(500, { error: String((e && e.message) || e) }));
    return true;
  }

  if (req.method === 'GET' && p === '/_refresh_plan') {
    const id = String(url.searchParams.get('id') || ''), d = String(url.searchParams.get('date') || '');
    if (!ctx.state[id]) { json(404, { error: 'No such report.' }); return true; }
    if (!canEdit(user, id)) { json(403, { error: 'You need edit access on this report.' }); return true; }
    if (d && !DATE_RE.test(d)) { json(422, { error: 'Data period must be YYYY-MM-DD.' }); return true; }
    json(200, refreshPlan(user, id, d));
    return true;
  }
  if (req.method === 'GET' && p === '/_publish_plan') {
    const id = String(url.searchParams.get('id') || '').toLowerCase();
    if (!admin && !(EDITOR_PKG && canEdit(user, id))) { json(403, { error: 'Only admins can publish report packages.' }); return true; }
    opensData(id, (pendingPkg[id] || {}).v).then((w) => json(200, Object.assign(publishPlan(id), w ? { rls: w, mayOpen: canOwn(user, id) } : {})))
      .catch((e) => json(500, { error: e.message }));
    return true;
  }
  // The same question before going back to another version of the code.
  if (req.method === 'GET' && p === '/_version_plan') {
    const id = String(url.searchParams.get('id') || '');
    if (!ctx.state[id]) { json(404, { error: 'No such report.' }); return true; }
    if (!canEdit(user, id)) { json(403, { error: 'You need edit access on this report.' }); return true; }
    opensData(id, String(url.searchParams.get('v') || '')).then((w) => json(200, { rls: w, mayOpen: canOwn(user, id) })).catch((e) => json(500, { error: e.message }));
    return true;
  }
  if (req.method === 'POST' && p === '/_rebuild') {
    const id = String(url.searchParams.get('id') || '');
    readBody(req).then((b0) => {
      const b = b0 || {};
      if (!ctx.state[id]) return json(404, { error: 'No such report.' });
      if (!canEdit(user, id)) return json(403, { error: 'You need edit access on this report.' });
      if (b.run_date && !DATE_RE.test(String(b.run_date))) return json(422, { error: 'Data period must be YYYY-MM-DD.' });
      const plan = refreshPlan(user, id, String(b.run_date || '')), rd = plan.period;
      if (!plan.allowed) return json(/owner/.test(plan.why) ? 403 : 422, { error: plan.why });
      if (hasPeriod(id, rd) && !b.overwrite) return json(409, { error: `Period ${rd} already exists. Select "Overwrite" to refresh it again.` });
      const ok = ctx.enqueue(id, { runDate: rd, by: user.email, giu: plan.applies && plan.past && plan.replaces ? { by: user.email, reason: String(b.reason || '') } : null });
      ctx.note(id, `${user.email} requested a build of period ${rd}${b.overwrite ? ' (overwrite)' : ''}${b.reason ? ` — reason: ${String(b.reason).slice(0, 200)}` : ''}`);
      json(200, { ok: true, message: ok ? `Refresh queued for period ${rd}.`
        : `Period ${rd} is already refreshing. You can refresh another period at the same time.` });
    });
    return true;
  }

  // ── Upload a READY-MADE build (not via Databricks) ─────────────────────────
  // Why chunks: the pod ingress caps the request body at 1 MB (see the note at /_preview
  // in server.js). A 5.4 MB package compresses to ~1.2 MB — still over. So the client gzips
  // and cuts ~800 KB chunks, the app joins them, decompresses, and HASHES SHA-256 against the hash
  // the client sent. Any mismatch drops everything: an HTML missing a middle chunk still opens but its
  // figures are truncated — a failure nobody notices, more dangerous than an outright failure.
  if (req.method === 'POST' && p === '/_upload_period') {
    if (!canEdit(user, String(url.searchParams.get('id') || ''))) { json(403, { error: 'You need edit access on this report.' }); return true; }
    const id = String(url.searchParams.get('id') || '');
    const period = String(url.searchParams.get('period') || '');
    const seq = Number(url.searchParams.get('seq'));
    const total = Number(url.searchParams.get('total'));
    const sha = String(url.searchParams.get('sha256') || '').toLowerCase();
    if (!ctx.state[id]) { json(404, { error: 'No report with that code.' }); return true; }
    if (!DATE_RE.test(period)) { json(422, { error: 'Period must be YYYY-MM-DD.' }); return true; }
    // Overwriting a period being served has consequences: people viewing that period will see different
    // content. Still allowed, but it must be said — and blocked at the FIRST chunk, before receiving
    // any byte, so no half-written file is left on disk.
    if (seq === 1 && lockOf(id, period)) { json(409, { error: `Period ${period} is locked. Unlock it first to replace it.` }); return true; }
    if (seq === 1 && hasPeriod(id, period) && url.searchParams.get('overwrite') !== '1') {
      json(409, { error: `Period ${period} already exists. Select "Overwrite existing period" or a different period.`, daCo: true });
      return true;
    }
    if (!(seq >= 1) || !(total >= 1) || seq > total || total > 400) { json(422, { error: 'Invalid seq/total.' }); return true; }

    const partFile = path.join(uploadsDir(), `${id}__${period}.part`);
    fs.mkdirSync(uploadsDir(), { recursive: true });
    if (seq === 1) fs.rmSync(partFile, { force: true });
    else if (!fs.existsSync(partFile)) { json(409, { error: 'Upload incomplete. Start again.' }); return true; }

    const chunks = []; let n = 0; let tooBig = false;
    req.on('data', (c) => { n += c.length; if (n > CHUNK_MAX) { tooBig = true; req.destroy(); } else chunks.push(c); });
    req.on('end', () => {
      if (tooBig) return json(413, { error: `Upload chunk exceeds ${Math.round(CHUNK_MAX / 1024)} KB.` });
      try {
        fs.appendFileSync(partFile, Buffer.concat(chunks));
        if (fs.statSync(partFile).size > UPLOAD_MAX) { fs.rmSync(partFile, { force: true }); return json(413, { error: 'File is too large.' }); }
      } catch (e) { return json(500, { error: `Write failed: ${e.message}` }); }

      if (seq < total) return json(200, { ok: true, seq, total });

      // Last chunk: decompress → hash → compare → accept.
      let html;
      try { html = require('zlib').gunzipSync(fs.readFileSync(partFile), { maxOutputLength: UPLOAD_MAX_RAW }); }
      catch (e) { fs.rmSync(partFile, { force: true }); return json(422, { error: `Unzip failed: ${e.message}` }); }
      const digest = require('crypto').createHash('sha256').update(html).digest('hex');
      if (sha && digest !== sha) {
        fs.rmSync(partFile, { force: true });
        return json(422, { error: `The file was corrupted during upload and was discarded. Upload it again. (server: ${digest.slice(0, 12)}…, local: ${sha.slice(0, 12)}…)` });
      }
      const tmp = `${partFile}.html`;
      try {
        fs.writeFileSync(tmp, html);
        savePeriod(id, period, tmp, `${user.email} uploaded`);   // into the period store + prune old periods + make active if it is the latest
        fs.rmSync(partFile, { force: true });
      } catch (e) { return json(500, { error: `Could not save the file: ${e.message}` }); }

      // The hash the app just computed to check the file — keep it in the period's birth record too, so it can
      // later be matched against the file on the uploader's machine. Computing and discarding it means that next time,
      // to know «is the running file the one I sent», the whole build must be downloaded and re-hashed.
      try {
        const mp = periodMeta(id, period);
        const mm = readJson(mp, null) || {};
        mm.sha256 = digest;
        writeJson(mp, mm, false);
      } catch (e) { ctx.note(id, `could not record the hash of period ${period}: ${e.message}`); }
      const st = ctx.state[id];
      Object.assign(st, {
        phase: 'san-sang', builtAt: Date.now(), builtFor: period, bytes: html.length,
        error: '', step: '', buildSec: 0, dataMb: 0, builtPeakMb: 0,
      });
      ctx.note(id, `${user.email} uploaded a build for period ${period} — ${Math.round(html.length / 1048576 * 10) / 10} MB, hash matched`);
      // Manually uploaded report: STATIC scan to learn what data the file holds. Runs not a single line
      // of the file's code (no eval, no iframe) — only reads text and balances brackets.
      try {
        if (html.length <= 48 * 1024 * 1024) {
          const t0m = Date.now();
          const m = datamodel.scanHtml(html.toString('utf8'));
          if (m) {
            m.tep[0].tep = `${id}-${period}.html`;
            m.tep[0].bytes = html.length;
            m.tep[0].mb = Math.round(html.length / 1048576 * 10) / 10;
            saveModel(id, period, m);
            ctx.note(id, `data model scan of uploaded file: ${(m.khoi || []).length} data blocks, ${Date.now() - t0m} ms`);
          }
        } else {
          ctx.note(id, `data model not scanned: file is ${Math.round(html.length / 1048576)} MB, over the 48 MB limit`);
        }
      } catch (e) { ctx.note(id, `could not scan the data model of the uploaded file: ${e.message}`); }
      if (ctx.store && ctx.store.putPeriod) ctx.store.putPeriod(id, period, periodPath(id, period));
      json(200, {
        ok: true, period, bytes: html.length, sha256: digest,
        active: activePeriod(id),
        message: `Period ${period} received (${Math.round(html.length / 1048576 * 10) / 10} MB).`,
      });
    });
    return true;
  }

  // ── Upload a CODE PACKAGE so the app builds the report itself ──────────────
  // Previously, adding a report the app builds itself meant pushing the package via the API. Now you pick
  // the package FOLDER straight in the browser. The package goes through the same fence as /_preview
  // (checkPackage) and always builds a PREVIEW first — an unknown package never runs straight
  // into the version everyone is viewing.
  if (req.method === 'POST' && p === '/_upload_pkg') {
    // A package = CODE that runs on the server (.mjs, builder), so by default only admins upload it. To let
    // people with edit access upload packages set DIXI_EDITOR_PACKAGES=1 — editors then equal admins.
    if (!admin && !(EDITOR_PKG && canEdit(user, String(url.searchParams.get('id') || '')))) { json(403, { error: 'Only admins can upload report packages.' }); return true; }
    const id = String(url.searchParams.get('id') || '').toLowerCase();
    const seq = Number(url.searchParams.get('seq'));
    const total = Number(url.searchParams.get('total'));
    const sha = String(url.searchParams.get('sha256') || '').toLowerCase();
    if (!/^[a-z0-9][a-z0-9-]{0,38}$/.test(id)) { json(422, { error: 'Report code: lowercase letters, digits and hyphens only.' }); return true; }
    const codeOwner = codeInUse(id);
    if (codeOwner && !ctx.state[id]) { json(409, { error: `Code ${id.toUpperCase()} is already used by report ${codeOwner}.` }); return true; }
    if (!(seq >= 1) || !(total >= 1) || seq > total || total > 400) { json(422, { error: 'Invalid seq/total.' }); return true; }

    const partFile = path.join(uploadsDir(), `pkg__${id}.part`);
    fs.mkdirSync(uploadsDir(), { recursive: true });
    if (seq === 1) fs.rmSync(partFile, { force: true });
    else if (!fs.existsSync(partFile)) { json(409, { error: 'Upload incomplete. Start again.' }); return true; }

    const chunks = []; let n = 0; let tooBig = false;
    req.on('data', (c) => { n += c.length; if (n > CHUNK_MAX) { tooBig = true; req.destroy(); } else chunks.push(c); });
    req.on('end', async () => {
      if (tooBig) return json(413, { error: `Upload chunk exceeds ${Math.round(CHUNK_MAX / 1024)} KB.` });
      try { fs.appendFileSync(partFile, Buffer.concat(chunks)); }
      catch (e) { return json(500, { error: `Write failed: ${e.message}` }); }
      if (seq < total) return json(200, { ok: true, seq, total });

      let pkg;
      try {
        const raw = require('zlib').gunzipSync(fs.readFileSync(partFile), { maxOutputLength: UPLOAD_MAX_RAW });
        const digest = require('crypto').createHash('sha256').update(raw).digest('hex');
        if (sha && digest !== sha) { fs.rmSync(partFile, { force: true }); return json(422, { error: 'The package was corrupted during upload. Upload it again.' }); }
        pkg = JSON.parse(raw.toString('utf8'));
      } catch (e) {
        fs.rmSync(partFile, { force: true });
        return json(422, { error: `Could not read package: ${e.message}` });
      }
      fs.rmSync(partFile, { force: true });

      const files = Array.isArray(pkg.files) ? pkg.files : null;
      if (!files) return json(422, { error: 'Package has no file list.' });
      // Blocked on the SERVER, not just on the button: a greyed-out button only stops regular users, while
      // this route can be called directly. Without a description the package is not recorded and nothing is built.
      const noteText = String(pkg.note || '').trim();
      if (noteText.length < 5) return json(422, { error: 'Describe what changed (at least 5 characters).' });
      const result = receivePackage(id, files, { by: user.email, title: pkg.title, note: noteText, heapMb: pkg.heapMb });
      if (result.error) return json(422, { error: result.error });
      json(200, Object.assign({ ok: true }, result, {
        message: `Package received (${result.files} files). Review the preview when it is complete, then click Publish.`,
      }));
    });
    return true;
  }

  // Activate the package just previewed as the LIVE report.
  if (req.method === 'POST' && p === '/_pkg_activate') {
    readBody(req).then(async (b) => {
      if (!b) return json(400, { error: 'Invalid body.' });
      const id = String(b.id || '').toLowerCase();
      if (!admin && !(EDITOR_PKG && canEdit(user, id))) return json(403, { error: 'Only admins can publish report packages.' });
      const opensMore = pendingPkg[id] ? await opensData(id, pendingPkg[id].v) : null;
      if (refuseOpenData(opensMore, b, user, id, json)) return;
      // A join whose key repeats on both sides counts rows more than once (sources.js): someone has to say it is intended.
      if (pendingPkg[id] && ctx.sources) {
        const colsB = await ctx.sources.preparePublish(id), joins = b.joinsOk === true ? [] : colsB.joins;
        // New columns that look like personal data: everybody who opens the report can read them, also in a downloaded file.
        if (colsB.personal.length && b.personalOk !== true) return json(409, { error: `${colsB.personal.join(', ')} may contain personal data. Confirm that everyone who opens this report may see it.`, personal: colsB.personal });
        // A number that carries a certified name but is calculated another way (metrics.js).
        const mismatches = colsB.metrics.filter((x) => x.block), reason = String(b.metricsReason || '').trim();
        if (mismatches.length && !(admin && reason.length >= 5)) return json(409, { error: `${mismatches[0].text} ${mismatches[0].why.join(' ')}`.trim(), metrics: mismatches });
        if (mismatches.length) { ctx.metrics.logDecision(id, user, reason, mismatches); ctx.note(id, `${user.email} published although ${mismatches.map((x) => x.name).join(', ')} differ from the catalog — ${reason.slice(0, 200)}`); }
        if (joins.length) return json(409, { error: `${joins[0].key} has duplicate values in ${joins[0].one}, so rows of ${joins[0].many} may be counted more than once. Confirm to publish.`, joins: joins });
      }
      const pending = pendingPkg[id];
      if (!pending) return json(404, { error: 'No package is pending publication.' });
      const pid = `${id}-preview`;
      if (ctx.state[pid] && ctx.state[pid].phase === 'dang-dung') {
        return json(409, { error: 'The preview is still running. Publish it when the run is complete.' });
      }
      const dir = pkgDirFor(id, pending.v);
      if (!fs.existsSync(path.join(dir, 'spec.json'))) return json(422, { error: 'Package not found. Upload it again.' });
      // First time, and whenever the rule changes: a person has to say «yes, these are the dates it should cover». An AI may
      // have written the package and Dixi cannot know whether it asked.
      const plan = publishPlan(id);
      if (plan.needConfirm && !b.periodOk) return json(409, { error: 'Review the dates this report covers, then confirm.', needPeriod: true, plan: plan });
      const suggested = b.useSuggested && plan.summary && plan.summary.suggest;

      // This code is currently a Manual report → promote it in place to an app-built report.
      // Skip this step and enqueue() ignores it (there is a line blocking external reports) and
      // the report stands still forever — a silent failure; it still opens with figures so nobody notices.
      const isExternalNow = external.some((e) => e.id === id);
      const entry = { id, title: pending.title, version: pending.v, heapMb: pending.heapMb || 0 };
      if (isExternalNow) {
        if (!ctx.upgradeExternal(id, pending.title, dir, pending.heapMb)) return json(500, { error: 'Could not upgrade this report.' });
        // ADD first, REMOVE after. Failing halfway leaves the report in one of the two books,
        // rather than vanishing from both as on 18.11.2026.
        await addToReportsBook(entry);
        await dropFromExternalBook(id);
      } else if (pending.moi && !ctx.state[id]) {
        const noGoi = tuChoi('beforeCreateReport', { id, title: pending.title, user: user.email, source: 'package' });
        if (noGoi) return json(402, { error: noGoi });
        if (!ctx.addAppReport(id, pending.title, dir, pending.heapMb)) return json(500, { error: 'Could not add the report.' });
        await addToReportsBook(entry);
        setOwnerIfNone(id, user.email);          // new report born from a code package: the activator becomes owner
      } else {
        await addToReportsBook(entry);
        // Existing report: the book records the new heapMb, but the report running in memory keeps the old level until
        // the next restart — assign it now (e.g. a report moved to a package declaring 2200 MB).
        // If the package declares no heapMb, KEEP the current level (a large report may take 3072 from reports.json) — clearing it drops to 800 MB.
        if (ctx.setPackageHeap && pending.heapMb) ctx.setPackageHeap(id, pending.heapMb);
      }
      // A returned string means activation FAILED. This value used to be thrown away, so the package
      // stayed at 'src' while still reporting success — a textbook silent failure.
      const activateError = await activateVersion(id, pending.v);
      if (activateError) {
        ctx.note(id, `activating package ${pending.v} FAILED: ${activateError}`);
        return json(422, { error: `Could not activate package ${pending.v}: ${activateError}` });
      }
      if (opensMore && opensMore.off) ctx.rls.turnOff(id, user.email);

      // The preview was built with THIS very package, through the same buildOne with the same query set —
      // the file it produced is identical to what the live build would produce. Rebuilding would just rerun
      // 15–20 minutes of queries to get what already sits on disk, so carry it straight over.
      const stP = ctx.state[pid] || {};
      let added = 0, firstPeriod = '';
      for (const p of listPeriods(pid)) {                 // newest first: the first period becomes the active version
        const file = periodPath(pid, p.date);
        if (!fs.existsSync(file)) continue;
        if (lockOf(id, p.date)) { ctx.note(id, `period ${p.date} is locked: the preview's version was not carried over`); continue; }
        const points = (readJson(periodMeta(pid, p.date), null) || {}).so;
        if (points) ctx.runlog.append(id, points);
        savePeriod(id, p.date, file, 'carried from preview', p.at, periodInfo(pid, p.date));
        if (ctx.rls) ctx.rls.carry(pid, id, p.date);     // row-level security data travels with its period
        // The data model travels with its period: without this the Data model tab (and MCP get_data_model)
        // showed nothing for every period carried over at Activate (found 12.12.2026).
        const model = modelOf(pid, p.date);
        if (model) saveModel(id, p.date, model);
        if (!added) firstPeriod = p.date;
        added++;
        if (ctx.store && ctx.store.putPeriod) ctx.store.putPeriod(id, p.date, periodPath(id, p.date));
      }
      // Direct queries (live.js): the import data kept by the preview build travels too (or is cleared).
      if (ctx.checks) { try { ctx.checks.carry(pid, id); } catch (e) { ctx.note(id, `could not carry the checks of the preview: ${e.message}`); } }
      if (ctx.live) { try { ctx.live.carry(pid, id); } catch (e) { ctx.note(id, `live refresh: could not carry the kept data: ${e.message}`); } }
      if (added) {
        Object.assign(ctx.state[id], {
          phase: 'san-sang', error: '', step: '',
          builtAt: stP.builtAt || Date.now(), builtFor: stP.builtFor || firstPeriod, bytes: stP.bytes || 0,
          buildSec: stP.buildSec || 0, dataMb: stP.dataMb || 0, builtPeakMb: stP.builtPeakMb || 0,
        });
      }
      // The new package may label its periods by the last day of data (yesterday, last month): older than a period the old
      // package left behind, so «newest wins» would keep serving the old page.
      if (added && ctx.state[id] && hasPeriod(id, firstPeriod) && PERIOD.untilOf(specOf(id)) !== 'now') ctx.state[id].activePeriod = firstPeriod;
      if (suggested && suggested.times) {
        const rule = { enabled: true, times: suggested.times }, off = { enabled: false };
        setSchedule(id, Object.assign(suggested.keep ? { keep: suggested.keep } : {}, suggested.on === 'monthly' ? { daily: off, weekly: off, monthly: Object.assign({ doms: [1] }, rule) } : { daily: rule, weekly: off, monthly: off }));
        ctx.note(id, `${user.email} accepted the suggested schedule (${suggested.on || 'daily'} ${suggested.times.join(', ')})`);
      }
      ctx.dropPreview(id);
      setPending(id, null);
      if (!added) ctx.enqueue(id, { by: user.email });
      if (isExternalNow) ctx.note(id, `${user.email} switched ${id.toUpperCase()} from a manually uploaded report to an app-built report`);
      ctx.note(id, added
        ? `${user.email} activated package ${pending.v} — carried ${added} period(s) over from the preview, no queries rerun`
        : `${user.email} activated package ${pending.v} — the preview has no build yet, must rebuild`);
      json(200, {
        ok: true, id, mang: added,
        message: added
          ? `Published ${id.toUpperCase()} with the preview data (period ${firstPeriod}).`
          : `Published ${id.toUpperCase()}. The first refresh is running.`,
      });
    }).catch((e) => {
      // Without this branch an error midway = nobody answers, the request hangs,
      // while the books are already half-written. At the very least, say so.
      console.log(`[cockpit] package activation FAILED: ${(e && e.stack) || e}`);
      json(500, { error: `Publishing failed: ${(e && e.message) || e}` });
    });
    return true;
  }

  // Disk diagnostics: does the pod have ANY persistent volume mounted? Read /proc/mounts, try writing to
  // the paths commonly used for volumes, and leave a marker with the boot id —
  // if the OLD marker is still there after the next deployment, that very place is persistent.
  // Resource monitoring page: pod RAM, times the cap was hit, CPU throttling, build budget.
  if (req.method === 'GET' && p === '/_health') {
    if (!admin) { json(403, { error: 'No access.' }); return true; }
    const cutoff = ctx.BOOT_AT || Date.now();
    json(200, {
      bootLuc: ctx.vnStamp(cutoff),
      uptimePhut: Math.round((Date.now() - cutoff) / 60000),
      ram: measureResources(),
      // If the kernel does not allow reading `memory.peak`, compute the peak from the app's own samples. The difference:
      // this only sees what lands on the 20-second sampling beat, so it is a LOWER BOUND of the real
      // peak — a 5-second spike that drops back slips through. Named separately so it is not confused with the kernel's number.
      dinhMauMb: SAMPLES.reduce((a, x) => (x.dungMb > a ? x.dungMb : a), 0) || null,
      build: ctx.building ? ctx.building() : null,
      khoiDong: bootBook.dong.slice(-12),
      mau: SAMPLES,
      baoCao: ctx.REPORTS.map((r) => {
        const s = ctx.state[r.id] || {};
        return { id: r.id, phase: s.phase || '',
                 dinhMb: s.builtPeakMb || s.peakMb || null,
                 giay: s.buildSec || null, dataMb: s.dataMb || null };
      }),
    });
    return true;
  }

  if (req.method === 'GET' && p === '/_fs') {
    if (!admin) { json(403, { error: 'No access.' }); return true; }
    // When the PROCESS started, not when this command was called — mixing the two up makes
    // you think the pod just restarted. Same number as bootAt of /_reqlog.
    const bootAt = ctx.vnStamp(ctx.BOOT_AT || Date.now());
    const bootId = bootAt;
    const candidates = ['/data', '/var/data', '/var/lib/data', '/mnt', '/mnt/data', '/persist', '/srv', '/app/data', '/tmp', ctx.WORK];
    const seen = {};
    for (const dir of candidates) {
      if (seen[dir]) continue;
      const info = { exists: fs.existsSync(dir) };
      if (info.exists) {
        try { info.isDir = fs.statSync(dir).isDirectory(); } catch (e) { info.isDir = false; }
        try {
          const st = fs.statfsSync(dir);
          info.freeMb = Math.round((st.bavail * st.bsize) / 1048576);
          info.totalMb = Math.round((st.blocks * st.bsize) / 1048576);
        } catch (e) { info.space = 'unreadable'; }
      }
      const marker = path.join(dir, '.dixi-boot-marker');
      try { info.markerCu = fs.readFileSync(marker, 'utf8').trim().slice(0, 120); } catch (e) { info.markerCu = null; }
      try {
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(marker, `${info.markerCu ? info.markerCu + ' | ' : ''}boot ${bootId}`, 'utf8');
        info.ghiDuoc = true;
      } catch (e) { info.ghiDuoc = false; info.loi = String(e.code || e.message); }
      seen[dir] = info;
    }
    let mounts = [];
    try {
      mounts = fs.readFileSync('/proc/mounts', 'utf8').split('\n')
        .filter(l => l && !/^(proc|sysfs|devpts|tmpfs \/(dev|sys)|cgroup|mqueue|shm)/.test(l))
        .map(l => l.split(' ').slice(0, 3).join(' '))
        .slice(0, 40);
    } catch (e) { mounts = [`could not read /proc/mounts: ${e.message}`]; }
    json(200, {
      bootLuc: bootAt,
      bootId,                                      // same value, old name kept so older versions can read it
      uptimePhut: Math.round((Date.now() - (ctx.BOOT_AT || Date.now())) / 60000),
      workDir: ctx.WORK,
      dataDir: DATA,
      ephemeral: EPHEMERAL,
      huongDan: 'markerCu not null and carrying the PREVIOUS boot mark = that directory survives deployments.',
      ram: measureMemory(),
      khoKy: measureStore(),
      thuMuc: seen,
      mounts,
      envKeys: Object.keys(process.env).filter(k => /DIR|PATH|VOLUME|STORAGE|DATA|MOUNT/i.test(k)).sort(),
    });
    return true;
  }

  if (req.method === 'GET' && p === '/_acl_export') {
    if (!admin) { json(403, { error: 'No access.' }); return true; }
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'content-disposition': 'attachment; filename="acl.json"' });
    res.end(JSON.stringify(acl, null, 1));
    return true;
  }

  // Stop a running build. The PERIOD is required: two periods of the same report can run in parallel,
  // without saying which period we cannot tell which process to kill. In the queue it just gets removed.
  if (req.method === 'POST' && p === '/_stop') {
    readBody(req).then((b) => {
      if (!b) return json(400, { error: 'Invalid body.' });
      const id = String(b.id || ''); const period = String(b.ky || '');
      if (!ctx.state[id]) return json(404, { error: 'No such report.' });
      if (!canEdit(user, id)) return json(403, { error: 'You need edit access on this report.' });
      if (!period) return json(400, { error: 'Missing the period to stop.' });
      const result = ctx.stopBuild(id, period);
      if (result === 'khong-thay') return json(409, { error: `Period ${period} is not running. The run may already be complete.` });
      ctx.note(id, `${user.email} stopped period ${period} (${result})`);
      json(200, { ok: true, ket: result, ky: period });
    });
    return true;
  }

  if (req.method === 'POST' && p === '/_period_delete') {
    readBody(req).then((b) => {
      if (!b) return json(400, { error: 'Invalid body.' });
      const id = String(b.id || ''); const d = String(b.period || '');
      if (!ctx.state[id]) return json(404, { error: 'No such report.' });
      if (!canOwn(user, id)) return json(403, { error: 'Only the report owner can do this.' });
      if (!hasPeriod(id, d)) return json(404, { error: 'No such period.' });
      if (lockOf(id, d)) return json(409, { error: 'This period is locked. Unlock it first.' });
      if (listPeriods(id).length <= 1) return json(409, { error: 'This is the only period. Refresh another period first.' });
      removePeriod(id, d);
      if (ctx.state[id].activePeriod === d) ctx.state[id].activePeriod = activePeriod(id);
      ctx.note(id, `${user.email} deleted data period ${d}`);
      json(200, { ok: true, deleted: d, active: activePeriod(id) });
    });
    return true;
  }

  // Lock a version as final (the month that was reported), or open it again.
  if (req.method === 'POST' && p === '/_period_lock') {
    readBody(req).then((b) => {
      const id = String((b && b.id) || ''), d = String((b && b.period) || '');
      if (!ctx.state[id] || !hasPeriod(id, d)) return json(404, { error: 'No such period.' });
      if (!canOwn(user, id)) return json(403, { error: 'Only the report owner can do this.' });
      const m = readJson(periodMeta(id, d), null) || { builtAt: fs.statSync(periodPath(id, d)).mtimeMs };
      if (b.lock) m.lock = { by: user.email, at: Date.now(), note: String(b.note || '').slice(0, 120) }; else delete m.lock;
      writeJson(periodMeta(id, d), m, false);
      periodCache.delete(id);
      ctx.note(id, `${user.email} ${b.lock ? 'locked' : 'unlocked'} period ${d}${b.lock && m.lock.note ? ` — ${m.lock.note}` : ''}`);
      json(200, { ok: true, message: b.lock ? 'Period locked. This version cannot be replaced or removed until it is unlocked.' : 'Period unlocked.' });
    }).catch((e) => json(500, { error: String(e.message || e) }));
    return true;
  }
  // Many past dates with one request (backfill.js). GET = what would run; POST = start, or { stop: true }.
  if (p === '/_backfill') {
    const act = (b) => {
      const id = String(b.id || '');
      if (!ctx.state[id]) return json(404, { error: 'No such report.' });
      if (!canEdit(user, id)) return json(403, { error: 'You need edit access on this report.' });
      if (req.method === 'GET') return json(200, ctx.backfill.plan(user, id, b.from, b.to, b.replace === '1'));
      if (b.stop) return ctx.backfill.stop(id, user.email) ? json(200, { ok: true, message: 'Stopped. The refresh in progress will be completed.' }) : json(409, { error: 'No refresh is running.' });
      const k = ctx.backfill.start(user, id, b.from, b.to, !!b.replace, b.reason);
      return k.allowed ? json(200, { ok: true, count: k.dates.length, message: `Refreshing ${k.dates.length} past dates, newest first.` }) : json(/owner/.test(k.why) ? 403 : 422, { error: k.why });
    };
    if (req.method === 'GET') { act(Object.fromEntries(url.searchParams)); return true; }
    if (req.method === 'POST') { readBody(req).then((b) => act(b || {})).catch((e) => json(500, { error: String(e.message || e) })); return true; }
  }
  // The numbers of every run (runlog.js): totals over all rows, so never for somebody limited to some of them.
  if (req.method === 'GET' && p === '/_runlog') {
    const id = String(url.searchParams.get('id') || '');
    if (!ctx.state[id]) { json(404, { error: 'No such report.' }); return true; }
    if (!canEdit(user, id) || (ctx.rls && ctx.rls.isOn(id) && ctx.rls.scopeFor(user, id))) { json(403, { error: 'You need edit access on this report and access to all of its rows.' }); return true; }
    const defs = ((specOf(id) || {}).log) || [];
    if (url.searchParams.get('csv')) {
      res.writeHead(200, { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="${id}-runs.csv"`, 'cache-control': 'no-store' });
      res.end(ctx.runlog.csv(id, defs)); return true;
    }
    json(200, { names: Object.fromEntries(defs.map((d) => [d.id, d.name || d.id])), rows: ctx.runlog.read(id).slice(-400).reverse().sort((a, b) => (a.key < b.key ? 1 : a.key > b.key ? -1 : 0)) });   // newest period first; of one period, the newest reading first
    return true;
  }
  // Put back a version of a past date that a refresh replaced (kept KEEP_OLD_DAYS days).
  if (req.method === 'POST' && p === '/_period_restore') {
    readBody(req).then((b) => {
      const id = String((b && b.id) || ''), name = String((b && b.name) || '');
      if (!ctx.state[id]) return json(404, { error: 'No such report.' });
      if (!canOwn(user, id)) return json(403, { error: 'Only the report owner can do this.' });
      const err = restoreOldBuild(id, name, user.email);
      if (err) return json(/locked/.test(err) ? 409 : 404, { error: err });
      json(200, { ok: true, message: 'Version restored. The replaced version is retained for 30 days.' });
    }).catch((e) => json(500, { error: String(e.message || e) }));
    return true;
  }

  if (req.method === 'POST' && p === '/_period_activate') {
    readBody(req).then((b) => {
      if (!b) return json(400, { error: 'Invalid body.' });
      const id = String(b.id || ''); const d = String(b.period || '');
      if (!ctx.state[id] || !hasPeriod(id, d)) return json(404, { error: 'No such period.' });
      if (!canEdit(user, id)) return json(403, { error: 'You need edit access on this report.' });
      ctx.state[id].activePeriod = d;
      ctx.note(id, `${user.email} made period ${d} the published version`);
      json(200, { ok: true, active: d });
    });
    return true;
  }

  if (req.method === 'POST' && p === '/_version_note') {
    readBody(req).then((b) => {
      if (!b) return json(400, { error: 'Invalid body.' });
      const id = String(b.id || ''); const v = String(b.v || '');
      if (!ctx.state[id]) return json(404, { error: 'No such report.' });
      if (!canEdit(user, id)) return json(403, { error: 'You need edit access on this report.' });
      const mt = String(b.note || '').trim();
      if (mt.length < 5) return json(422, { error: 'Description must be at least 5 characters.' });
      const err = setNote(id, v, mt);
      if (err) return json(422, { error: err });
      ctx.note(id, `edited description of code version ${v}`);
      json(200, { ok: true, message: 'Description saved.' });
    });
    return true;
  }

  if (req.method === 'POST' && p === '/_version_delete') {
    readBody(req).then(async (b) => {
      if (!b) return json(400, { error: 'Invalid body.' });
      const id = String(b.id || ''); const v = String(b.v || '');
      if (!ctx.state[id]) return json(404, { error: 'No such report.' });
      if (!canEdit(user, id)) return json(403, { error: 'You need edit access on this report.' });
      const err = await deleteVersion(id, v);
      if (err) return json(422, { error: err });
      json(200, { ok: true, message: `Version ${v} deleted.` });
    });
    return true;
  }

  if (req.method === 'POST' && p === '/_version_activate') {
    // async: activateVersion may now have to wait to fetch the package from the store (a few hundred ms).
    readBody(req).then(async (b) => {
      if (!b) return json(400, { error: 'Invalid body.' });
      const id = String(b.id || ''); const v = String(b.v || '');
      if (!ctx.state[id]) return json(404, { error: 'No such report.' });
      if (!canEdit(user, id)) return json(403, { error: 'You need edit access on this report.' });
      const opensMore = await opensData(id, v);
      if (refuseOpenData(opensMore, b, user, id, json)) return;
      const err = await activateVersion(id, v);
      if (err) return json(422, { error: err });
      if (opensMore && opensMore.off) ctx.rls.turnOff(id, user.email);
      json(200, { ok: true, active: v, hint: 'Refresh the report to apply it.' });
    });
    return true;
  }

  // Add / remove EXTERNAL reports — no app redeploy needed.
  if (req.method === 'POST' && p === '/_external') {
    if (!admin) { json(403, { error: 'No access.' }); return true; }
    readBody(req).then(async (b) => {
      if (!b) return json(400, { error: 'Invalid body.' });
      // Re-read the book from the store before writing: someone else (or another work session) may
      // have just added a report straight to the store; overwriting with the in-memory copy would erase theirs.
      if (ctx.store && ctx.store.getBook) {
        try {
          const xa = await ctx.store.getBook('external.json');
          if (Array.isArray(xa)) {
            const have = new Set(external.map((e) => e.id));
            const added = xa.filter((e) => e && e.id && !have.has(e.id));
            if (added.length) {
              external = external.concat(added);
              for (const e of added) if (ctx.addExternal) ctx.addExternal(e.id, e.title || e.id);
            }
          }
        } catch (e) { /* unreadable: use the copy we have */ }
      }
      const id = String(b.id || '').toLowerCase();
      if (b.remove) {
        const isExternal = external.some((e) => e.id === id);
        const isFromStore = reportsBook.some((e) => e.id === id);
        // Reports declared in reports.json live in the app source — removing them here makes them reappear on the next boot.
        if (!isExternal && !isFromStore) {
          return json(422, { error: 'Built-in reports cannot be removed.' });
        }
        const periodCount = listPeriods(id).length;
        const name = ((ctx.REPORTS || []).find((x) => x.id === id) || {}).title || id;
        const entry = {
          id, title: name, kieu: isFromStore ? 'tuKho' : 'ngoai',
          entry: Object.assign({}, (isFromStore ? reportsBook : external).find((e) => e.id === id) || { id, title: name }),
          by: mail(user.email), at: Date.now(), chu: ownersOf(id).filter((g) => g.kieu === 'nguoi').map((g) => g.id),
          activePeriod: (ctx.state[id] || {}).activePeriod || '',
        };
        // Move the periods (and their row-level security data) aside BEFORE dropping the report, so nothing is lost.
        const source = path.join(ctx.WORK, id), target = trashDir(id);
        try {
          fs.rmSync(target, { recursive: true, force: true });
          fs.mkdirSync(path.dirname(target), { recursive: true });
          if (fs.existsSync(source)) {
            try { fs.renameSync(source, target); } catch (e) { fs.cpSync(source, target, { recursive: true }); fs.rmSync(source, { recursive: true, force: true }); }
          }
        } catch (e) { return json(500, { error: `Could not move the report to Trash: ${e.message}` }); }
        if (isFromStore) await dropFromReportsBook(id);
        if (isExternal) await dropFromExternalBook(id);
        if (isFromStore && ctx.removeReportFromStore) ctx.removeReportFromStore(id);
        else if (ctx.removeExternal) ctx.removeExternal(id);
        setTrash(trash.filter((x) => x.id !== id).concat([entry]));
        console.log(`[cockpit] ${user.email} moved ${id} to Trash (${periodCount} period(s) kept for ${TRASH_DAYS} days)`);
        return json(200, {
          ok: true, removed: id, trashed: true,
          message: `${name} moved to Trash. You can restore it for ${TRASH_DAYS} days.`,
        });
      }
      if (b.edit) {
        const current = external.filter((e) => e.id === id)[0];
        if (!current) return json(404, { error: 'No external report with that code.' });
        const name = String(b.title || current.title || id).trim() || current.title || id;
        setExternal(external.map((e) => (e.id === id ? Object.assign({}, e, { title: name, note: String(b.note || '') }) : e)));
        if (ctx.addExternal) ctx.addExternal(id, name);
        ctx.note(id, `${user.email} edited the external report name/note`);
        return json(200, { ok: true, id, message: 'Name and note saved.' });
      }
      if (!/^[a-z0-9][a-z0-9-]{0,38}$/.test(id)) return json(422, { error: 'Report code: lowercase letters, digits and hyphens only.' });
      if (ctx.state[id]) return json(409, { error: `Code ${id} already exists.` });
      const noBc = tuChoi('beforeCreateReport', { id, title: String(b.title || id), user: user.email, source: 'external' });
      if (noBc) return json(402, { error: noBc });
      const codeOwner = codeInUse(id);
      if (codeOwner) return json(409, { error: `Code ${String(id).toUpperCase()} is already used by report ${codeOwner}.` });
      setExternal(external.concat([{ id, title: String(b.title || id), note: String(b.note || '') }]));
      if (ctx.addExternal) ctx.addExternal(id, String(b.title || id));
      setOwnerIfNone(id, b.chu || user.email);   // no report is ever born without an owner
      json(200, { ok: true, id, message: `Added ${id}. Upload a file from Manage.` });
    });
    return true;
  }

  // Change the display name. Works for EVERY report — including those declared in the source code,
  // because the name is only what readers see, not the identifier.
  // Download a code package: returns the file list, the browser zips it itself.
  if (req.method === 'GET' && p === '/_pkg_files') {
    if (!canEdit(user, String(url.searchParams.get('id') || ''))) { json(403, { error: 'You need edit access on this report.' }); return true; }
    const id = String(url.searchParams.get('id') || '').toLowerCase();
    const v = String(url.searchParams.get('v') || '');
    const r = ctx.REPORTS.filter((x) => x.id === id)[0];
    if (!r) { json(404, { error: 'No report with that code.' }); return true; }
    const it = versionList(r).items.filter((x) => x.v === v)[0];
    if (!it) { json(404, { error: `This report has no package ${v}.` }); return true; }
    // A package missing from DISK does not mean it is lost: `receivePackage` puts it in the store right at upload
    // time; only the boot-time restore loop pulls back just the ACTIVE version. This used to
    // return 410 «only in the book» — wrong, and it made users think old versions were gone for good.
    (async () => {
      let dir = it.dir;
      if (it.missing) {
        if (!(await restorePkg(id, v))) {
          json(410, { error: `Package ${v} is missing and cannot be restored.` });
          return;
        }
        dir = pkgDirFor(id, v);
      }
      try {
        const files = readTree(dir);
        if (!files.length) { json(404, { error: 'Package folder is empty.' }); return; }
        json(200, { ok: true, id, v, files, title: r.title });
      } catch (e) {
        json(500, { error: `Could not read package: ${e.message}` });
      }
    })();
    return true;
  }

  // Memory cap of the build run for ONE report (08.12.2026). Admins only: this is a SHARED resource
  // of the whole pod (4 GB), not the report owner's own business. mb = 0 → clear the setting, follow the package.
  if (req.method === 'POST' && p === '/_heap') {
    readBody(req).then((b) => {
      if (!b) return json(400, { error: 'Invalid body.' });
      if (!ctx.isAdmin(user)) return json(403, { error: 'Only admins can change the memory limit.' });
      const id = String(b.id || '').toLowerCase();
      const r = (ctx.REPORTS || []).find((x) => x.id === id);
      if (!r || !ctx.state[id]) return json(404, { error: 'No report with that code.' });
      if (r.external) return json(422, { error: 'Uploaded reports have no memory limit.' });
      const ceiling = ctx.HEAP_CEILING || 3072;
      const mb = Math.round(Number(b.mb) || 0);
      if (mb && (mb < HEAP_SAN || mb > ceiling)) {
        return json(422, { error: `Memory limit must be between ${HEAP_SAN} and ${ceiling} MB, or empty for the package default.` });
      }
      const current = heaps[id] || 0;
      setHeap(id, mb);
      const appliedMb = ctx.heapOf ? ctx.heapOf(id) : mb;
      ctx.note(id, `${user.email} set memory cap: ${mb ? mb + ' MB' : 'per package'} (was: ${current ? current + ' MB' : 'per package'}) → next run uses ${appliedMb} MB`);
      json(200, { ok: true, id, heapDat: mb, heapMb: appliedMb,
        message: `${codeOf(id)}: next run uses ${appliedMb} MB${mb ? '' : ' (package default)'}.` });
    }).catch((e) => {
      console.log(`[cockpit] heap FAILED: ${(e && e.stack) || e}`);
      json(500, { error: 'Could not save the memory limit.' });
    });
    return true;
  }

  if (req.method === 'POST' && p === '/_rename') {
    readBody(req).then(async (b) => {
      if (!b) return json(400, { error: 'Invalid body.' });
      const id = String(b.id || '').toLowerCase();
      if (!ctx.state[id]) return json(404, { error: 'No report with that code.' });
      if (!canOwn(user, id)) return json(403, { error: 'Only the report owner can do this.' });
      const name = String(b.title == null ? '' : b.title).trim().slice(0, 120);
      if (!name) return json(422, { error: 'Display name cannot be empty.' });
      setTitle(id, name);
      if (ctx.setTitle) ctx.setTitle(id, name);
      // The display code can change, because it is NOT the key. Block duplicate codes: two reports with the same code
      // cannot be told apart by readers, while the app keeps running fine so nobody notices.
      if (typeof b.ma === 'string') {
        const m = b.ma.trim().toUpperCase();
        if (m && !CODE_RE.test(m)) {
          return json(422, { error: 'Code must start with a letter and use only A–Z, 0–9 and hyphens (max 12).' });
        }
        const duplicates = Object.keys(codes).filter((k) => k !== baseIdOf(id) && codes[k] === m)[0];
        if (m && duplicates) return json(422, { error: `Code ${m} is already used by another report (${duplicates}).` });
        if (m !== codeOf(id)) {
          setCode(id, m);
          ctx.note(id, `${user.email} changed the display code to ${m || baseIdOf(id).toUpperCase()}`);
        }
      }
      // The source note only makes sense for manually uploaded reports.
      if (typeof b.note === 'string') await editExternalBook(id, { note: String(b.note).slice(0, 300) });
      ctx.note(id, `${user.email} renamed it to “${name}”`);
      json(200, { ok: true, id, title: name, message: `Renamed to “${name}”.` });
    }).catch((e) => {
      console.log(`[cockpit] rename FAILED: ${(e && e.stack) || e}`);
      json(500, { error: `Rename failed: ${(e && e.message) || e}` });
    });
    return true;
  }

  // ── Viewer groups (admins only) ──────────────────────────────────────────
  // ── Report sets ────────────────────────────────────────────────────────────
  if (req.method === 'POST' && p === '/_sets') {
    if (!admin) { json(403, { error: 'Only admins can manage workspaces.' }); return true; }
    readBody(req).then((b) => {
      if (!b) return json(400, { error: 'Invalid body.' });
      const bid = String(b.id || '').trim().toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
      if (!bid) return json(422, { error: 'Workspace code: lowercase letters, digits and hyphens only.' });
      if (b.xoa) {
        if (!bos[bid]) return json(404, { error: 'No such workspace.' });
        const name = bos[bid].ten;
        delete bos[bid];
        writeJson(setsFile(), bos);
        return json(200, { ok: true, message: `Workspace “${name}” deleted.` });
      }
      // Accept only codes that EXIST and are not previews: a preview lives with the pod;
      // put it in a set and the next day the menu points into the void and nobody understands why.
      // Each report sits in only ONE group: in two places the menu shows two identical
      // rows and viewers think they are two different reports.
      const accepted = []; const skippedText = [];
      const cleanItems = (arr) => {
        const out = [];
        for (const x of (Array.isArray(arr) ? arr : [])) {
          if (accepted.length >= 60) break;
          const rid = String(x || '').toLowerCase();
          if (!rid) continue;
          if (!ctx.state[rid] || /-preview$/.test(rid)) { skippedText.push(rid); continue; }
          if (accepted.indexOf(rid) >= 0) continue;            // already in an earlier group, do not take it twice
          accepted.push(rid); out.push(rid);
        }
        return out;
      };
      // No `nhom` sent = treat as one unnamed group — old clients and old sets can still save.
      const wanted = Array.isArray(b.nhom) && b.nhom.length ? b.nhom : [{ ten: '', items: b.items }];
      const groups = wanted.slice(0, 20)
        .map((g) => ({ ten: String((g && g.ten) || '').trim().slice(0, 60), items: cleanItems(g && g.items) }))
        .filter((g) => g.items.length);
      bos[bid] = {
        ten: String(b.ten || bid).trim().slice(0, 80),
        moTa: String(b.moTa || '').trim().slice(0, 200),
        nhom: groups,
        by: user.email, at: (bos[bid] && bos[bid].at) || Date.now(),
      };
      writeJson(setsFile(), bos);
      json(200, {
        ok: true, id: bid, so: accepted.length,
        message: `Workspace “${bos[bid].ten}” saved with ${accepted.length} report(s)`
          + (groups.length > 1 ? ` in ${groups.length} groups.` : '.')
          + (skippedText.length ? ` Skipped ${skippedText.length} unknown code(s).` : ''),
      });
    }).catch((e) => json(500, { error: `Saving the workspace failed: ${(e && e.message) || e}` }));
    return true;
  }

  if (req.method === 'POST' && p === '/_groups') {
    if (!admin) { json(403, { error: 'Only admins can manage groups.' }); return true; }
    readBody(req).then((b) => {
      if (!b) return json(400, { error: 'Invalid body.' });
      const gid = String(b.id || '').trim().toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
      if (!gid) return json(422, { error: 'Group code: lowercase letters, digits and hyphens only.' });
      if (b.xoa) {
        if (!groupBook[gid]) return json(404, { error: 'No such group.' });
        const usedIn = ctx.REPORTS.filter((r) => grantsOf(r.id).some((x) => x.kieu === 'nhom' && x.id === gid)).map((r) => r.id);
        // Deleting a group that holds access silently cuts off a whole group of people — require removing it first.
        if (usedIn.length) {
          const memberCount = groupBook[gid].loai === 'quyTac'
            ? Object.keys(visits).filter((e) => inGroup(groupBook[gid], e)).length
            : (groupBook[gid].emails || []).length;
          return json(422, {
            error: `This group (${memberCount} people) has access to ${usedIn.map((x) => x.toUpperCase()).join(', ')}. `
              + 'Remove it from those reports first.',
          });
        }
        const current = groupBook[gid];
        delete groupBook[gid];
        writeJson(groupsFile(), groupBook);
        return json(200, { ok: true, message: `Deleted group “${current.ten}”.` });
      }
      const kind = b.loai === 'quyTac' ? 'quyTac' : 'tay';
      const domain = mail(b.duoi).replace(/^@/, '');
      // Only the organization's domain is accepted: a rule-based group declaring @gmail.com opens the door to
      // anyone with such an address, and it never shows up as a list of people for anyone to spot.
      if (kind === 'quyTac' && !DOMAIN_OK_RE.test('@' + domain)) {
        return json(422, { error: `The email domain must belong to ${DOMAIN_TEN}, e.g. ${EXAMPLE_DOMAIN}.` });
      }
      // Paste the whole list at once: split by newline, comma or semicolon.
      const parsed = parseEmails(b.emails);
      const emails = parsed.ok;
      const dropped = kind === 'tay' ? parsed.bo.length : 0;
      groupBook[gid] = {
        ten: String(b.ten || gid).trim().slice(0, 80),
        moTa: String(b.moTa || '').trim().slice(0, 200),
        loai: kind, duoi: kind === 'quyTac' ? domain : '',
        emails: kind === 'tay' ? emails : [],
        by: user.email, at: (groupBook[gid] && groupBook[gid].at) || Date.now(),
      };
      writeJson(groupsFile(), groupBook);
      json(200, {
        ok: true, id: gid,
        bo: parsed.bo, trung: parsed.trung, so: emails.length,
        message: kind === 'quyTac'
          ? `Group “${groupBook[gid].ten}” saved: all @${domain} addresses (${Object.keys(visits).filter((e) => inGroup(groupBook[gid], e)).length} signed in).`
          : `Group “${groupBook[gid].ten}” saved: ${emails.length} valid`
            + (parsed.trung ? ` · duplicates ${parsed.trung}` : '') + (dropped ? ` · skipped ${dropped} (${parsed.bo.slice(0, 3).join(', ')})` : '') + '.',
      });
    }).catch((e) => json(500, { error: `Saving the group failed: ${(e && e.message) || e}` }));
    return true;
  }

  // ── Grant access to a report ─────────────────────────────────────────────
  if (req.method === 'POST' && p === '/_grants') {
    readBody(req).then((b) => {
      if (!b) return json(400, { error: 'Invalid body.' });
      const id = String(b.id || '');
      if (!ctx.state[id]) return json(404, { error: 'No such report.' });
      if (!canOwn(user, id)) return json(403, { error: 'Only the report owner can change access.' });
      const ds = Array.isArray(b.ds) ? b.ds : [];
      // Two windows editing at once: whoever saves last wipes the first one's changes, and nobody
      // knows. Make the browser send back the signature it read on open; reject on mismatch.
      const grantsMark = grantsMarkOf(id);
      if (String(b.v || '') !== grantsMark) {
        return json(409, {
          error: 'Access to this report was changed by another user. Reload the page and try again.',
          v: grantsMark,
        });
      }
      // The most important gate: a save that makes the report dark for everyone must be
      // confirmed by a person. On 19.11.2026 two reports lost view access for 12 minutes because a save
      // sent an empty list and nobody was asked a single question.
      if (!anyViewerLeft(ds) && !b.xacNhanToi) {
        return json(422, {
          error: 'After saving, only admins can open this report. Confirm to continue.',
          canXacNhan: true,
        });
      }
      // An expiry already past grants access that is dead on arrival — almost always a mistyped year.
      const expired = ds.filter((g) => g && g.den && String(g.den) < ctx.vnDate());
      if (expired.length) {
        return json(422, { error: `Expiry date ${expired[0].den} is in the past. Select today or a later date.` });
      }
      // Do not let anyone cut off their own way to edit access. Admins can always get in.
      if (!admin && !anyOwnerLeft(ds)) {
        return json(422, { error: 'At least one report owner is required.' });
      }
      // Extensions (beforeGrantEdit): the people — and whether an email-domain rule — this save would give edit rights.
      if (extensions.has('beforeGrantEdit')) {
        const newEditors = []; let quyTac = false;
        for (const g of ds) {
          if (!g || !['sua', 'chu'].includes(g.vai) || (g.den && String(g.den) < ctx.vnDate())) continue;
          if (g.kieu === 'nguoi') newEditors.push(mail(g.id));
          else if (g.kieu === 'nhom' && groupBook[g.id]) {
            if (groupBook[g.id].loai === 'quyTac') quyTac = true;
            else (groupBook[g.id].emails || []).forEach((e) => newEditors.push(mail(e)));
          } else if (g.kieu === 'all') quyTac = true;
        }
        const noSua = tuChoi('beforeGrantEdit', { reportId: id, user: user.email, emails: [...new Set(newEditors)], domainRule: quyTac });
        if (noSua) return json(402, { error: noSua });
      }
      const out = setQuyen(id, ds, user.email);
      const isPublic = out.some((g) => g.kieu === 'all');
      ctx.note(id, `${user.email} changed access: ${out.length} entries${isPublic ? ', public inside ' + ORG_() : ', private'}`);
      json(200, { ok: true, id, ds: out, v: grantsMarkOf(id), message: 'Access saved.' });
    }).catch((e) => json(500, { error: `Saving access failed: ${(e && e.message) || e}` }));
    return true;
  }

  // Add / remove admins. People in ADMIN_EMAILS are super admins and cannot be removed
  // here — if every UI admin is lost, there is still a way in.
  if (req.method === 'POST' && p === '/_admins') {
    if (!admin) { json(403, { error: 'Only admins can do this.' }); return true; }
    readBody(req).then((b) => {
      if (!b) return json(400, { error: 'Invalid body.' });
      const e = mail(b.email);
      if (!EMAIL_RE.test(e) || !DOMAIN_OK_RE.test(e)) return json(422, { error: `Only email addresses at ${DOMAIN_TEN} are accepted.` });
      if ((ctx.ADMINS || []).map(mail).includes(e)) {
        return json(422, { error: `${e} is a built-in admin and cannot be changed here.` });
      }
      if (b.xoa) addedAdmins = addedAdmins.filter((x) => x !== e);
      else if (!addedAdmins.includes(e)) addedAdmins = addedAdmins.concat([e]).slice(0, 50);
      else return json(200, { ok: true, ds: addedAdmins.slice(), message: `${e} is already an admin.` });
      writeJson(addedAdminsFile(), addedAdmins);
      json(200, { ok: true, ds: addedAdmins.slice(), message: b.xoa ? `Removed admin rights from ${e}.` : `${e} is now an admin.` });
    }).catch((err) => json(500, { error: `Updating the admin list failed: ${(err && err.message) || err}` }));
    return true;
  }

  // View as another person — check before sending them a link.
  // ── People (menu Sharing → People, 14.12.2026): one row per person Dixi knows — signed in at least once,
  // granted access by name, or admin — with what they can open. Person-centric view of the same grants that
  // «Check access» explains for one person. Admins only. The guest account of the public page is left out.
  if (req.method === 'GET' && p === '/_people') {
    if (!admin) { json(403, { error: 'Only admins can view people.' }); return true; }
    const ai = new Set(Object.keys(visits));
    Object.keys(grantBook).forEach((id) => (grantBook[id] || []).forEach((g) => { if (g.kieu === 'nguoi' && g.id) ai.add(mail(g.id)); }));
    (ctx.ADMINS || []).forEach((e) => ai.add(mail(e)));
    addedAdmins.forEach((e) => ai.add(mail(e)));
    // Members of list groups too: someone who only gets access through a group must still be findable (and revocable).
    Object.keys(groupBook).forEach((gid) => (groupBook[gid].emails || []).forEach((e) => ai.add(mail(e))));
    const reports = ctx.REPORTS.filter((r) => !r.preview);
    const out = [...ai].filter((e) => e && e.includes('@') && !(ctx.isGuest && ctx.isGuest({ email: e }))).map((e) => {
      const isAdmin = (ctx.ADMINS || []).map(mail).includes(e) || addedAdmins.map(mail).includes(e);
      const counts = { xem: 0, sua: 0, chu: 0 };
      if (!isAdmin) reports.forEach((r) => { const v = accessOf(e, r.id).vai; if (v) counts[v]++; });
      const groupIdsOf = Object.keys(groupBook).filter((gid) => inGroup(groupBook[gid], e)).map((gid) => groupBook[gid].ten || gid);
      const seen = visits[e] || null;
      // Grants made to this person by name (not through a group) — what «Revoke» removes — and the ones ending soon.
      const today = ctx.vnDate();
      const in14Days = new Date(Date.parse(today + 'T00:00:00Z') + 14 * 86400000).toISOString().slice(0, 10);
      let personal = 0, expiringSoon = 0;
      reports.forEach((r) => (grantBook[r.id] || []).forEach((g) => {
        if (g.kieu !== 'nguoi' || mail(g.id) !== e || (g.den && g.den < today)) return;
        personal++;
        if (g.den && g.den <= in14Days) expiringSoon++;
      }));
      return { email: e, name: (seen && seen.ten) || '', admin: isAdmin, adminFixed: (ctx.ADMINS || []).map(mail).includes(e),
        direct: personal, expiring: expiringSoon,
        listGroups: Object.keys(groupBook).filter((gid) => groupBook[gid].loai !== 'quyTac' && inGroup(groupBook[gid], e)).map((gid) => ({ id: gid, ten: groupBook[gid].ten || gid })),
        view: isAdmin ? reports.length : counts.xem + counts.sua + counts.chu, edit: isAdmin ? reports.length : counts.sua + counts.chu, own: isAdmin ? 0 : counts.chu,
        groups: groupIdsOf, lastSeen: seen ? seen.ngay : '' };
    }).sort((a, b) => String(b.lastSeen).localeCompare(String(a.lastSeen)) || a.email.localeCompare(b.email));
    json(200, { people: out, reports: reports.length, today: ctx.vnDate() });
    return true;
  }

  // People → «Revoke access»: removes every grant made to this person BY NAME, on every report, and optionally takes them
  // out of groups with a member list. Access through a domain group or «Everyone» cannot be removed here — the screen says so.
  // A report where this person is the ONLY owner is skipped: a report must never be left without an owner.
  if (req.method === 'POST' && p === '/_people_revoke') {
    if (!admin) { json(403, { error: 'Only admins can revoke access.' }); return true; }
    readBody(req).then((b) => {
      if (!b) return json(400, { error: 'Invalid body.' });
      const em = mail(b.email);
      if (!EMAIL_RE.test(em)) return json(422, { error: 'Enter an email address.' });
      if (mail(user.email) === em) return json(422, { error: 'You cannot revoke your own access here.' });
      const go = [], keep = [];
      for (const r of ctx.REPORTS) {
        if (r.preview) continue;
        const ds = grantsOf(r.id);
        if (!ds.some((g) => g.kieu === 'nguoi' && mail(g.id) === em)) continue;
        const remaining = ds.filter((g) => !(g.kieu === 'nguoi' && mail(g.id) === em));
        const today = ctx.vnDate();
        const ownerLeft = remaining.some((g) => g.vai === 'chu' && g.kieu !== 'all' && !(g.den && g.den < today));
        const isOwner = ds.some((g) => g.kieu === 'nguoi' && mail(g.id) === em && g.vai === 'chu');
        if (isOwner && !ownerLeft) { keep.push(r.id); continue; }
        setQuyen(r.id, remaining, user.email);
        ctx.note(r.id, `${user.email} revoked the access of ${em} (People page)`);
        go.push(r.id);
      }
      const droppedGroups = [];
      for (const gid of (Array.isArray(b.groups) ? b.groups : [])) {
        const g = groupBook[gid];
        if (!g || g.loai === 'quyTac' || !Array.isArray(g.emails)) continue;
        const before = g.emails.length;
        g.emails = g.emails.filter((x) => mail(x) !== em);
        if (g.emails.length !== before) droppedGroups.push(g.ten || gid);
      }
      if (droppedGroups.length) writeJson(groupsFile(), groupBook);
      console.log(`[cockpit] ${user.email} revoked ${em}: ${go.length} report(s), ${droppedGroups.length} group(s), kept ${keep.length} (only owner)`);
      const parts = [];
      parts.push(go.length ? `Removed from ${go.length} report${go.length === 1 ? '' : 's'}` : 'No direct access to remove');
      if (droppedGroups.length) parts.push(`removed from group${droppedGroups.length === 1 ? '' : 's'} ${droppedGroups.join(', ')}`);
      json(200, { ok: true, removed: go, groups: droppedGroups, kept: keep.map((id) => codeOf(id) || id.toUpperCase()),
        message: parts.join('; ') + '.' + (keep.length ? ` Access to ${keep.map((id) => codeOf(id) || id.toUpperCase()).join(', ')} is unchanged because this person is the only owner. Assign another owner first.` : '') });
    }).catch((e) => json(500, { error: String((e && e.message) || e) }));
    return true;
  }

  if (req.method === 'GET' && p === '/_nhu') {
    const em = String(url.searchParams.get('email') || '').trim().toLowerCase();
    if (em.length > 254 || !EMAIL_RE.test(em)) { json(422, { error: 'Enter an email address.' }); return true; }
    const out = viewAs(user, em);
    // If you manage no report you cannot inspect anyone — say so plainly instead of returning an empty table.
    if (!out.reports.length) { json(403, { error: 'Only report owners and admins can check the access of other people.' }); return true; }
    json(200, Object.assign({ ok: true }, out));
    return true;
  }

  if (req.method === 'POST' && p === '/_schedule') {
    readBody(req).then((b) => {
      if (!b) return json(400, { error: 'Invalid body.' });
      const id = String(b.id || '');
      if (!ctx.state[id]) return json(404, { error: 'No such report.' });
      if (!canEdit(user, id)) return json(403, { error: 'You need edit access on this report.' });
      // A bad time must return 422; do not let setSchedule silently keep the old time — the user clicks Save,
      // sees "saved", and the time did not change with no way to tell.
      if (b.time && !TIME_RE.test(String(b.time))) return json(422, { error: 'Time must be HH:MM, for example 09:30.' });
      const badTimes = ['daily', 'weekly', 'monthly', 'dates']
        .find((k) => b[k] && ((b[k].time && !TIME_RE.test(String(b[k].time))) || (Array.isArray(b[k].times) && b[k].times.some((x) => !TIME_RE.test(String(x))))));
      const moreThanOne = ['daily', 'weekly', 'monthly', 'dates'].find((k) => b[k] && Array.isArray(b[k].times) && b[k].times.length > PERIOD.MAX_TIMES);
      if (moreThanOne) return json(422, { error: `At most ${PERIOD.MAX_TIMES} runs a day.` });
      if (badTimes) return json(422, { error: `The ${badTimes} run time must be HH:MM, for example 09:30.` });
      if (b.dates && b.dates.list !== undefined) {
        const raw = Array.isArray(b.dates.list) ? b.dates.list : [b.dates.list];
        const bad = raw.filter((x) => !exactDates([x]).length);
        if (bad.length) return json(422, { error: `Not a valid date: ${String(bad[0]).slice(0, 20)}. Use YYYY-MM-DD.` });
        if (raw.length > MAX_DATES) return json(422, { error: `At most ${MAX_DATES} specific dates.` });
      }
      const next = setSchedule(id, b);
      const WEEKDAY_NAMES = ['', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
      const parts = [];
      if (next.daily.enabled) parts.push(`daily ${next.daily.times.join(', ')}`);
      if (next.weekly.enabled) parts.push(`weekly ${next.weekly.dows.map((n) => WEEKDAY_NAMES[n]).join(',')} ${next.weekly.times.join(', ')}`);
      if (next.monthly.enabled) parts.push(`monthly on day ${next.monthly.doms.join(',')} ${next.monthly.times.join(', ')}`);
      if (next.dates.enabled) parts.push(`on dates ${next.dates.list.join(',')} ${next.dates.times.join(', ')}`);
      ctx.note(id, `${user.email} changed the schedule: ${parts.length ? parts.join(' + ') : 'paused'}${next.keep === 'run' ? ', every run kept' : ''}`);
      json(200, Object.assign({ ok: true }, next, { ephemeral: EPHEMERAL }));
    });
    return true;
  }

  if (req.method === 'POST' && p === '/_acl') {
    readBody(req).then((b) => {
      if (!b) return json(400, { error: 'Invalid body.' });
      const id = String(b.id || '');
      if (!ctx.state[id]) return json(404, { error: 'No such report.' });
      if (!canOwn(user, id)) return json(403, { error: 'Only the report owner can do this.' });
      // Same rule as /_grants: no route may silently turn off view access to a whole
      // report. No button calls this route anymore, but it is still alive.
      const newViewers = Array.isArray(b.viewers) ? b.viewers : [];
      if (!b.public && !newViewers.length && !grantsOf(id).some((g) => g.vai !== 'xem') && !b.xacNhanToi) {
        return json(422, {
          error: 'After saving, only admins can open this report. Confirm to continue.',
          canXacNhan: true,
        });
      }
      const next = setAcl(id, { public: b.public, viewers: newViewers }, user.email);
      ctx.note(id, `${user.email} changed view access: ${next.public ? 'public inside ' + ORG_() : `${next.viewers.length} people`}`);
      json(200, Object.assign({ ok: true }, next, { ephemeral: EPHEMERAL }));
    });
    return true;
  }

  return false;
}

// ── cockpit page ─────────────────────────────────────────────────────────────
// Styles and browser code of the page: one file per screen in cockpit-ui/.
const { CSS, CLIENT } = require('./cockpit-ui/index.js');

// Code that runs in the browser. Written as a function then turned into a string: backticks are fine in here.


function page(user) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${branding.name()}${branding.sub() ? ' ' + branding.sub() : ''}</title>${branding.faviconTag()}<style>html{-webkit-text-size-adjust:100%;text-size-adjust:100%}${CSS}${fitCss('table.t.fit', 1100, 600)}${branding.appCss()}</style><script src="_i18n.js"></script></head><body>
<header>
  <button class="burger" id="burger" aria-label="Menu">&#9776;</button>
  ${SITE_URL ? `<a class="logo" href="${SITE_URL}/" target="_top" title="Dixi home">${branding.logoHtml()}</a>` : `<div class="logo">${branding.logoHtml()}</div>`}
  <div class="search"><input id="q" type="search" placeholder="Search by name, code or tag  (press /)"></div>
  <a class="btn primary" id="signIn" href="#" target="_top" style="display:none" title="Sign in to edit and manage reports">Sign in</a>
  <button class="avatar" id="avatar" title="Account"></button>
</header>
<div class="menu" id="meMenu"></div>
<div id="runs"></div>
<div class="app">
  <nav id="nav"></nav>
  <main>
    <div class="lic-note" id="licNote" role="status" hidden></div>
    <section class="view on" data-view="catalog">
      <div class="toolbar"><h1 id="catTitle">Reports</h1><span class="seg" id="catTabs" role="tablist" hidden></span><span class="sub" id="catSub"></span><span class="spacer"></span>
        <select class="sel btn" id="locLoai" style="max-width:none;min-width:150px" aria-label="Filter by kind"><option value="">All kinds</option></select>
        <select class="sel btn" id="nhomTheo" style="max-width:none;min-width:170px" aria-label="Group by">
          <option value="">No grouping</option>
          <option value="loai">Group by kind</option>
          <option value="lich">Group by schedule</option>
          <option value="chu">Group by owner</option>
          <option value="tuoi">Group by freshness</option>
        </select>
        <select class="sel btn" id="sort" style="max-width:none;min-width:210px" aria-label="Sort"><option value="fresh">Recently refreshed first</option><option value="stale">Oldest data first</option><option value="name">Report name A–Z</option><option value="id">Report code A–Z</option></select>
        <div class="more" id="catMore" style="display:none"><button class="btn" data-more="cat" title="More actions" aria-label="More actions for the report list">⋯</button>
          <div class="more-menu" id="mm-cat"><button id="syncBtn" title="Reload reports from storage">⟲ Sync from storage</button></div></div>
        <button class="btn" id="addRep" style="display:none" data-addrep>＋ Add report</button>
        <button class="btn primary" id="aiOpen" style="display:none" title="Build a report with Claude, ChatGPT, Gemini or another AI assistant">✦ Build with AI</button>
      </div>
      <div id="startCard"></div>
      <div class="list" id="list"><div class="empty">Loading…</div></div>
    </section>

    <section class="view" data-view="mine">
      <div class="toolbar"><h1>My reports</h1><span class="sub">Reports you can manage</span><span class="spacer"></span>
        <button class="btn" data-addrep>＋ Add report</button></div>
      <div class="list" id="mineList"></div>
      <p class="note" id="mineNote" style="margin-top:12px"></p>
    </section>

    <section class="view" data-view="people">
      <div class="toolbar"><h1>People</h1><span class="seg" data-ptabs></span><span class="sub" id="pplSub"></span><span class="spacer"></span></div>
      <div id="pplWrap"><div class="empty">Loading…</div></div>
    </section>

    <section class="view" data-view="acl">
      <div class="toolbar"><h1>People</h1><span class="seg" data-ptabs></span><span class="sub">Report access list</span><span class="spacer"></span>
        <a class="btn" href="_acl_export">Download access file</a></div>
      <div id="aclGroups"></div>
      <div id="aclReports"></div>
    </section>

    <section class="view" data-view="scopes">
      <div class="toolbar"><h1>People</h1><span class="seg" data-ptabs></span><span class="sub">Row access by person or group</span><span class="spacer"></span></div>
      <div id="scopesWrap"></div>
    </section>

    <section class="view" data-view="nhom">
      <div class="toolbar"><h1>User groups</h1><span class="sub">Grant access to multiple people at once</span><span class="spacer"></span>
        <button class="btn primary" id="nhomMoi">＋ New group</button></div>
      <div id="nhomWrap"></div>
    </section>

    <section class="view" data-view="bo">
      <div class="toolbar"><h1>Workspaces</h1><span class="sub" id="boSub"></span><span class="spacer"></span>
        <button class="btn primary" id="boMoi" style="display:none">＋ New workspace</button></div>
      <div class="list" id="boWrap"></div>
    </section>

    <section class="view" data-view="metrics">
      <div class="toolbar"><h1>Catalog</h1><span class="sub">Metric definitions and the tables used by each report</span><span class="spacer"></span></div>
      <div id="ctWrap"></div>
    </section>

    <section class="view" data-view="explore">
      <div class="toolbar"><h1>Explore</h1><span class="sub">Build views, verify figures and inspect rows</span><span class="spacer"></span></div>
      <div id="exWrap"></div>
    </section>

    <section class="view" data-view="lock">
      <div class="toolbar"><h1 id="lockTitle">Locked</h1><span class="sub">Locked in the live demo</span><span class="spacer"></span></div>
      <div id="lockWrap"></div>
    </section>

    <section class="view" data-view="trash">
      <div class="toolbar"><h1>Trash</h1><span class="sub">Deleted items are permanently erased after 30 days</span><span class="spacer"></span></div>
      <div id="trashWrap"></div>
    </section>

    <section class="view" data-view="usage">
      <div class="toolbar"><h1>Usage</h1><span class="sub">Views and data refreshes</span><span class="spacer"></span>
        <span class="seg" id="usageDays" role="group" aria-label="Period"><button data-ud="7">7 days</button><button data-ud="30" aria-pressed="true">30 days</button><button data-ud="90">90 days</button></span>
        <button class="btn" id="usageReload">Reload</button></div>
      <div id="usageWrap"><div class="empty">Loading…</div></div>
    </section>

    <section class="view" data-view="lich">
      <div class="toolbar"><h1>Schedules</h1>
        <span class="spacer"></span><button class="btn" id="lichReload">Reload</button></div>
      <div id="lichWrap"><div class="empty">Loading…</div></div>
    </section>

    <section class="view" data-view="account">
      <div class="toolbar"><h1>Account</h1><span class="spacer"></span></div>
      <div id="accWrap" style="max-width:720px"></div>
    </section>

    <section class="view" data-view="admins">
      <div class="toolbar"><h1>People</h1><span class="seg" data-ptabs></span><span class="sub">Admins have full access to Dixi</span><span class="spacer"></span></div>
      <div id="admWrap"></div>
    </section>

    <section class="view" data-view="settings">
      <div class="toolbar"><h1>Settings</h1><span class="spacer"></span></div>
      <div id="setWrap"></div>
      <div class="card" id="brWrap"></div>
    </section>

    <section class="view khung" data-view="conn"><iframe class="khung-f" data-src="connections" title="Connections"></iframe></section>
    <section class="view khung" data-view="tele"><iframe class="khung-f" data-src="telegram" title="Telegram"></iframe></section>
    <section class="view khung" data-view="shares"><iframe class="khung-f" data-src="shares" title="Share links"></iframe></section>
    <section class="view khung" data-view="health"><iframe class="khung-f" data-src="health" title="Health"></iframe></section>
    <section class="view khung" data-view="entry"><iframe class="khung-f" data-src="entry" title="Data entry"></iframe></section>

  </main>
</div>
<div class="scrim" id="scrim"></div>
<aside class="drawer" id="drawer" aria-hidden="true">
  <div class="d-head">
    <div class="d-top">
      <button class="x-btn" id="dFull" title="Full screen" aria-label="Full screen" aria-pressed="false" hidden>⤢</button>
      <div class="more"><button class="x-btn" data-more="drawer" title="More" aria-label="More actions">⋯</button><div class="more-menu" id="mm-drawer"></div></div>
      <button class="x-btn" data-close title="Close" aria-label="Close">&times;</button>
    </div>
    <h2><span id="dTitle"></span><span class="rid" id="dId"></span><span id="dState"></span></h2>
    <div class="note" id="dSub"></div>
    <div class="tabs" role="tablist">
      <button class="tab" data-tab="data" aria-selected="true">Overview</button>
      <button class="tab" data-tab="acl"><span>Sharing</span><span class="tab-n" id="tabAclN" hidden></span></button>
      <button class="tab" data-tab="sched">Schedule</button>
      <button class="tab" data-tab="model">Data</button>
      <button class="tab" data-tab="act" id="tabAct">Activity</button>
      <button class="tab" data-tab="hist">History</button>
    </div>
  </div>
  <div class="d-body">
    <section class="pane on" data-pane="data" id="paneData"></section>
    <section class="pane" data-pane="hist" id="paneVer"></section>
    <section class="pane" data-pane="model" id="paneModel"></section>
    <section class="pane" data-pane="sched" id="paneSched"></section>
    <section class="pane" data-pane="acl" id="paneAcl"></section>
    <section class="pane" data-pane="hist" id="paneLog"></section>
    <section class="pane" data-pane="act" id="paneAct"></section>
  </div>
</aside>
<div class="ar-scrim" id="ar" role="dialog" aria-modal="true" aria-labelledby="arTitle">
  <div class="ar-box">
    <div class="ar-head">
      <button class="ar-back" type="button" aria-label="Back" data-ar="back"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 18l-6-6 6-6"/></svg></button>
      <div style="flex:1"><h3 id="arTitle">Add report</h3><p id="arSub">Select how the report is produced</p></div>
      <button class="ar-x" type="button" aria-label="Close" data-ar="close">✕</button>
    </div>
    <div class="ar-body">
      <div class="ar-pane on" data-p="choose">
        <div class="ar-opts">
          <button class="ar-opt" type="button" data-ar="pick" data-kind="file">
            <span class="ar-ico"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M12 18v-6M9 15l3-3 3 3"/></svg></span>
            <span><b>Upload a finished report</b><span class="d">For a completed .html file. The app displays it without changes.</span><span class="tag">Update by uploading a new file</span></span>
            <svg class="ar-chev" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M9 6l6 6-6 6"/></svg>
          </button>
          <button class="ar-opt" type="button" data-ar="pick" data-kind="pkg">
            <span class="ar-ico"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 8l-9-5-9 5 9 5 9-5z"/><path d="M3 8v8l9 5 9-5V8M12 13v8"/></svg></span>
            <span><b>Refresh from a data source</b><span class="d">Upload a report package (spec.json + SQL). The app queries your data sources and refreshes on a schedule.</span><span class="tag">Refreshes automatically</span></span>
            <svg class="ar-chev" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M9 6l6 6-6 6"/></svg>
          </button>
        </div>
      </div>
      <div class="ar-pane" data-p="form">
        <div class="ar-row">
          <div class="ar-f ar-id" id="fId"><label for="arId">Report code</label>
            <input type="text" id="arId" placeholder="e.g. PNL-MONTHLY" autocomplete="off" maxlength="32">
            <div class="h" id="arIdH">Letters, digits and hyphens. Cannot be changed after creation.</div></div>
          <div class="ar-f" id="fName"><label for="arName">Display name</label>
            <input type="text" id="arName" placeholder="e.g. Weekly sales review"></div>
        </div>
        <div data-k="file">
          <div class="ar-f"><label for="arPeriod">Data period</label><input type="date" id="arPeriod">
            <div class="h">The date of the data. For a monthly report, select the first day of the month.</div></div>
          <div class="ar-f"><label>Report file</label>
            <div class="fp" data-accept=".html,.htm" data-max-mb="60">
              <input type="file" id="arFile1" accept=".html,.htm">
              <label class="fp-zone" for="arFile1">
                <span class="fp-ico"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 16V4M7 9l5-5 5 5"/><path d="M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3"/></svg></span>
                <span class="fp-txt"><b>Choose .html file</b> or drop it here<span class="fp-hint">Up to 60 MB</span></span>
              </label><div class="fp-err"></div>
            </div></div>
        </div>
        <div data-k="pkg">
          <div class="ar-note"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><path d="M12 8v4M12 16h.01"/></svg>
            <div>The app reads data with a <b>service account</b>. It needs read access to every table this report uses.</div></div>
          <div class="ar-f"><label>Report package</label>
            <div class="fp" data-accept=".zip" data-max-mb="50" data-dir="arFile3">
              <input type="file" id="arFile2" accept=".zip">
              <input type="file" id="arFile3" webkitdirectory directory multiple>
              <label class="fp-zone" for="arFile2">
                <span class="fp-ico"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7a2 2 0 0 1 2-2h4l2 2h6a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z"/></svg></span>
                <span class="fp-txt"><b>Choose .zip package</b> or drop it here<span class="fp-hint">Or <b class="ar-dir">select a folder</b> if the package is not compressed</span></span>
              </label><div class="fp-err"></div>
            </div></div>
          <div class="ar-f" id="fNote"><label for="arNote">Change description</label>
            <input type="text" id="arNote" maxlength="300" autocomplete="off" placeholder="e.g. Add net revenue column">
            <div class="h">Required.</div></div>
          <details class="ar-tech"><summary>Package requirements</summary>
            <p>The package must contain <code>spec.json</code>, <code>queries/</code> and <code>builder/</code>. After upload, review the private <b>preview</b>, then click <b>Publish</b>.</p></details>
        </div>
      </div>
    </div>
    <div class="ar-foot">
      <span class="sp" id="arStep">Step 1/2</span>
      <button class="ar-btn" type="button" data-ar="close">Cancel</button>
      <button class="ar-btn pri" type="button" id="arOk" style="display:none" disabled>Add report</button>
    </div>
  </div>
</div>
<div class="modal" id="modal"><div class="box" id="mBox" role="dialog" aria-modal="true"></div></div>
<div id="toast"></div>
<script>window.DIXI_CFG=${DIXI_CFG_JSON(user)};${TZ.CLIENT}</script>
<script src="_rls.client.js"></script>
<script src="_scopes.client.js"></script>
<script src="_explore.client.js"></script>
<script src="_models/engine.js"></script>
<script src="_models/viz.js"></script>
<script src="_models/view.js"></script>
<script src="_models/ask.js"></script>
<script src="_models/manage.js"></script>
<script src="_models/canvas.js"></script>
<script src="_email.client.js"></script>
<script src="_sources.client.js"></script>
<script src="_catalog.client.js"></script>
<script src="_ai.client.js"></script>
<script>${TIP_JS}${runtimes.CLIENT}</script>
<script>${CLIENT}</script>
</body></html>`;
}

module.exports = {
  init, api, page, snapshot,
  emailOk: (e) => DOMAIN_OK_RE.test(mail(e)),
  canView, canEdit, canOwn, roleText, visibleReports, setAcl, BOOKS, applyBooks, inTrash, markReady, externalList, setExternal,
  reportsBookList, setReportsBook, pkgDirFor, restorePkg, receivePackage, codeInUse,
  listSets, getSet, codeOf,
  // User groups for other modules (datasets.js: who may upload / fill a form).
  listGroups: () => listGroups().map((g) => ({ id: g.id, ten: g.ten })),
  inGroupId: (gid, e) => inGroup(groupBook[gid], e),
  // Members of a group with a member list (e-mail recipients); a group defined by an e-mail domain has none to list.
  groupEmails: (gid) => (groupBook[gid] && groupBook[gid].loai !== 'quyTac' ? (groupBook[gid].emails || []).slice() : []),
  grantsOf,                                         // access list of a report (rls.js: whom the shared table reaches)
  visitorList,                                   // people who have signed in — rls.js pre-warms their views
  pendingList: () => Object.keys(pendingPkg).map((id) => Object.assign({ id }, pendingPkg[id])),
  dropPending: (id) => setPending(id, null),
  titleOf: (id) => titles[id] || '',
  heapSetOf: (id) => Number(heaps[id]) || 0,
  addedAdminsList,
  logOpen, openLog, logBuild, buildLog, saveModel, modelOf, modelPeriods, logBoot, bootLog,
  lockOf, scheduleOf, setSchedule, slotsOn, nextRun, resolveKey, oldBuilds,
  listPeriods, activePeriod, newestPeriod, activePath, resolvePath, savePeriod, hasPeriod, periodPath, periodInfo, specOf, freshOf, refreshPlan,
  registerVersion, activePkgDir, activateVersion, versionList, restoreActivePkgs,
  get MAX_PERIODS() { return MAX_PERIODS; },
  get EPHEMERAL() { return EPHEMERAL; },
};
