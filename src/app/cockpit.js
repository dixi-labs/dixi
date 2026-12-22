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
// This file holds the ledgers and the rules (who may do what, which period is shown). The addresses the page calls are in
// cockpit-api/, one file per screen; the browser code is in cockpit-ui/.
//
// DISK NOTE: the sandbox disk is TEMPORARY. Without DATA_DIR, the version ledger, access and built periods
// live in WORK and are LOST when the pod restarts — the app then falls back to the source package + access in acl.json.
// For durable access, write it into the source acl.json (the cockpit page has a button to download that file).

const fs = require('fs');
const path = require('path');
const { readBody, jsonTo, mail } = require('./http-util.js');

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
const filecache = require('./filecache.js'); // small files read again only when they changed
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
  for (const x of expired) { try { fs.rmSync(trashDir(x.id), { recursive: true, force: true }); if (ctx.compare) ctx.compare.forget(x.id); } catch (e) { /* ignore */ } }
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
// The whole book is one file (120 days × report × person), so writing it on EVERY open made opening reports slower the more
// people used Dixi: at most one write every 2 seconds, and what is left when the process ends normally.
const OPEN_DISK_MS = 2000;
let opensSavedAt = 0, opensDue = null;
function saveOpens() {
  if (opensDue) return;
  const write = () => { opensDue = null; opensSavedAt = Date.now(); writeJson(opensFile(), opens, false); };
  const wait = opensSavedAt + OPEN_DISK_MS - Date.now();
  if (wait <= 0) return write();
  opensDue = setTimeout(write, wait);
}
process.on('exit', () => { if (opensDue) writeJson(opensFile(), opens, false); });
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
  saveOpens();                                    // disk: at most every 2 seconds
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
/** builds.js calls this exactly ONCE per build run, in the `finally` branch. Done, failed or stopped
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
  routes = makeRoutes();
  console.log(`[cockpit] ledgers: ${DATA}${EPHEMERAL ? ' (TEMP DISK — lost when the pod restarts)' : ''}, keeping ${MAX_PERIODS} periods/report`);
}

// ── data periods ─────────────────────────────────────────────────────────────
const periodsDir = (id) => path.join(ctx.WORK, id, 'periods');
const periodPath = (id, d) => path.join(periodsDir(id), `${d}.html`);
// Each period carries a small file recording the REAL BUILD TIME. Without it only the file mtime is left,
// and after downloading from the store that is the download time — showing up as "built at 04:21", flat wrong.
const periodMeta = (id, d) => path.join(periodsDir(id), `${d}.json`);

// The list is asked for several times per report on every poll of every open page, and a log of 14 days × several runs is
// hundreds of small files. So it is kept for 10 seconds (1 second right after a change), as long as the folder did not change;
// every write below drops it.
const periodCache = new Map();                            // id → { mt, at, ds }
function listPeriods(id) {
  let mt = 0;
  try { mt = fs.statSync(periodsDir(id)).mtimeMs; } catch { periodCache.delete(id); return []; }
  const c = periodCache.get(id);
  if (c && c.mt === mt && Date.now() - c.at < (Date.now() - mt < 5000 ? 1000 : 10000)) return c.ds.slice();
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
      const m = filecache.json(periodMeta(id, d));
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
/** builds.js calls this after a build: moves report.html into the period store, then prunes old periods. */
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
function periodInfo(id, d) { const m = d && VER_RE.test(String(d)) ? filecache.json(periodMeta(id, d)) : null; return (m && m.period) || null; }
/** A version its owner declared final: { by, at, note }, or null. Nothing replaces, prunes or deletes it until it is unlocked. */
function lockOf(id, d) { const m = d && VER_RE.test(String(d)) ? filecache.json(periodMeta(id, d)) : null; return (m && m.lock) || null; }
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

/** builds.js calls this in buildOne: the package for this build. Not on disk → fall back to the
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
/** Whether an email belongs to this group. Asked for every report × every group on every page load, so the addresses of a
 *  group are kept as a set (a group that is edited gets a new list, see cockpit-api/people.js). */
const groupSets = new WeakMap();                          // g.emails → { n, has }
function inGroup(g, e) {
  if (!g) return false;
  if (g.loai === 'quyTac') return !!g.duoi && mail(e).endsWith('@' + mail(g.duoi).replace(/^@/, ''));
  const list = g.emails || [];
  let set = groupSets.get(list);
  if (!set || set.n !== list.length) { set = { n: list.length, has: new Set(list.map(mail)) }; groupSets.set(list, set); }
  return set.has.has(mail(e));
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
  setGrants(id, ds, e);
  ctx.note(id, `${e} is the report owner (creator)`);
  return true;
}
function visibleReports(user) { return ctx.REPORTS.filter(r => canView(user, r.preview ? r.id.replace(/-preview$/, '') : r.id)); }

/** Save a report's access list. Always keeps acl.json in sync so the backup export
 *  button and old builds can still read it. */
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
function setGrants(id, ds, by) {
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
function setAcl(id, next, by) {
  const viewers = Array.from(new Set((next.viewers || []).map(s => mail(s)).filter(s => EMAIL_RE.test(s)))).slice(0, 200);
  const keptOwners = grantsOf(id).filter((g) => g.vai !== 'xem');
  return setGrants(id, keptOwners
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

// ── data for the cockpit page ────────────────────────────────────────────────
function snapshot(user) {
  const admin = ctx.isAdmin(user);
  const usedBy = {};                             // group → reports it opens
  const ruled = ctx.rls ? ctx.rls.counts() : null;   // reports with row rules, read once for the whole list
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
    if (out.canManage && !r.preview && !r.external && ctx.sources && !(ctx.rls && ctx.rls.isOn(baseId, ruled) && ctx.rls.scopeFor(user, baseId))) { try { out.look = ctx.sources.issues(r.id).map((i) => i.title); } catch { /* no book yet */ } }
    if (out.canManage) {
      out.log = (s.log || []).join('\n');
      out.versions = (r.preview || r.external) ? null : versionList(r);
      out.quyen = r.preview ? null : grantsOf(baseId);
      out.rls = !r.preview && !!(ctx.rls && ctx.rls.isOn(baseId, ruled));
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
  for (const r of ctx.REPORTS) for (const g of grantsOf(r.id)) if (g.kieu === 'nhom') (usedBy[g.id] || (usedBy[g.id] = new Set())).add(r.id);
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
      dungO: [...(usedBy[g.id] || [])],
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

// ── API ──────────────────────────────────────────────────────────────────────

/** Returns true if the request has been handled. */
function appVersion() { return require('./version.js').version(); }
// ── Extension hooks (extensions.js, docs/extensions.md) ────────────────────────────────────────────────────
// Open default = no restriction: with no extension loaded `refusal` always answers '' and nothing here changes behaviour.
/** People who may change reports: admins + every person with edit / owner rights on at least one report. */
function editorList() {
  const ai = new Set();
  (ctx.ADMINS || []).forEach((e) => ai.add(mail(e)));
  addedAdmins.forEach((e) => ai.add(mail(e)));
  const reports = ctx.REPORTS.filter((r) => !r.preview);
  const candidates = new Set(Object.keys(visits));
  Object.keys(grantBook).forEach((id) => (grantBook[id] || []).forEach((g) => { if (g.kieu === 'nguoi' && g.id) candidates.add(mail(g.id)); }));
  // One walk over the grants, then one over each group that may edit: asking accessOf for every person × every report took
  // most of the time of the page once there were hundreds of both.
  const editing = new Set();                                   // groups with edit / owner rights somewhere
  let everyone = false;
  for (const r of reports) for (const g of grantsOf(r.id)) {
    if ((LEVEL_OF[g.vai] || 0) < 2 || isExpired(g)) continue;
    if (g.kieu === 'nguoi') ai.add(mail(g.id));
    else if (g.kieu === 'nhom') editing.add(g.id);
    else if (g.kieu === 'all') everyone = true;
  }
  if (everyone) candidates.forEach((e) => ai.add(e));
  for (const id of editing) if (groupBook[id]) candidates.forEach((e) => { if (inGroup(groupBook[id], e)) ai.add(e); });
  return [...ai].filter((e) => e && e.includes('@'));
}
const isSampleReport = (id) => /^sample-/.test(String(id || ''));
/** The refusal message of an extension hook (beforeCreateReport / beforeGrantEdit), or '' when it is allowed. The context
 *  carries what a limit needs: published reports (not previews or samples) and the people who can edit today. */
function refusal(hook, extra) {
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

/** The ledgers as they are NOW. applyBooks and the setters replace the whole object, so the routes read them through here
 *  on every use instead of keeping a copy that would go stale. */
const books = {
  get DATA() { return DATA; },
  get EPHEMERAL() { return EPHEMERAL; },
  get acl() { return acl; },
  get versions() { return versions; },
  get external() { return external; }, set external(v) { external = v; },
  get reportsBook() { return reportsBook; },
  get trash() { return trash; },
  get pendingPkg() { return pendingPkg; },
  get heaps() { return heaps; },
  get profiles() { return profiles; },
  get codes() { return codes; },
  get groupBook() { return groupBook; },
  get bos() { return bos; },
  get grantBook() { return grantBook; },
  get visits() { return visits; },
  get addedAdmins() { return addedAdmins; }, set addedAdmins(v) { addedAdmins = v; },
  get bootBook() { return bootBook; },
  get kindBook() { return kindBook; },
  get kindOfBook() { return kindOfBook; },
};

let routes = null;                          // cockpit-api/: one file per screen; made in init(), when ctx is known
/** Answers the /_… addresses of the cockpit page. Returns true if the request has been handled. */
function api(req, res, url, user) {
  const json = jsonTo(res);
  return routes({ req, res, url, user, admin: ctx.isAdmin(user), json, p: url.pathname });
}
const makeRoutes = () => require('./cockpit-api/index.js')({
  books, cleanName, ORG_, EXAMPLE_DOMAIN, DOMAIN_TEN, ctx, DATE_RE, CHUNK_MAX, UPLOAD_MAX, UPLOAD_MAX_RAW, uploadsDir, EMAIL_RE, EDITOR_PKG,
  readJson, writeJson, setExternal, storeBook, dropFromExternalBook, dropFromReportsBook, editExternalBook, addToReportsBook, TRASH_DAYS, trashDir,
  setTrash, inTrash, profilesFile, START_PAGES, HEAP_SAN, setHeap, groupsFile, setsFile, addedAdminsFile, DEFAULT_KINDS, kindSlug, setKind,
  kindOfReport, setReportKind, useCount, saveModel, modelOf, modelPeriods, CODE_RE, baseIdOf, codeOf, codeInUse, setCode, setTitle, setPending,
  pkgDirFor, restorePkg, periodPath, periodMeta, periodCache, listPeriods, activePeriod, savePeriod, removePeriod, restoreOldBuild, periodInfo,
  lockOf, specOf, refreshPlan, hasPeriod, receivePackage, setNote, registerVersion, versionList, pkgDirWith, activateVersion, deleteVersion, TIME_RE,
  MAX_DATES, exactDates, setSchedule, mail, inGroup, LEVEL_OF, grantsOf, isExpired, accessOf, canEdit, canOwn, ownersOf, setOwnerIfNone, setGrants,
  grantsMarkOf, setAcl, hasVisited, DOMAIN_OK_RE, snapshot, readBody, refusal,
});

// ── cockpit page ─────────────────────────────────────────────────────────────
// Styles and browser code of the page: one file per screen in cockpit-ui/.
const { CSS, CLIENT } = require('./cockpit-ui/index.js');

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
          <button class="ar-opt" type="button" data-ar="move">
            <span class="ar-ico"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h13l-3-3M20 17H7l3 3"/></svg></span>
            <span><b>Move from another tool</b><span class="d">Rebuild a report from Power BI, Tableau, Looker or Excel with AI, and compare every number with the old one.</span><span class="tag">Published only when the numbers are accounted for</span></span>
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
<script src="_alerts.client.js"></script>
<script src="_compare.client.js"></script>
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
