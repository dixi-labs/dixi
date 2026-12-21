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
// lives inside clientMain (browser side); calling it in server scope throws
// «esc is not defined» mid page-build — the page hangs until the gateway returns 504
// (actually hit on 08.12.2026 while building a second install).
const sachTen = (s) => String(s || '').replace(/[<>&"'`]/g, '').trim();
// App name, subtitle, organization, logo, favicon, colours: branding.js (Settings → Branding over APP_TITLE,
// APP_SUB, DIXI_ORG_NAME and the build's brand kit). Read per page, so a change shows on the next load.
const branding = require('./branding.js');
const extensions = require('./extensions.js');   // optional extension modules (DIXI_EXTENSIONS): limits, Settings cards, About card — docs/extensions.md
const { fitCss, TIP_JS } = require('./dixi-ui.js');   // compact tables, the same rules as the framed pages
const runtimes = require('./runtimes.js');   // how long refreshes take
const TZ = require('./tz.js');               // the installation's clock
const atomic = require('./atomic.js');       // a full disk or a crash never leaves a half-written ledger
const P_KY = require('./period.js');          // which dates a refresh reads (reports with a connection)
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
const DOMAIN_VI_DU = DIXI_DOMAINS[0] || 'example.com';
const DOMAIN_TEN = DIXI_DOMAINS.length ? DIXI_DOMAINS.join(', ') : 'any domain';
// The cockpit page reads these values via window.DIXI_CFG (clientMain is static code, cannot interpolate).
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
const DIXI_CFG_JSON = (user) => JSON.stringify({ tzName: TZ.name(), org: ORG_(), emailOk: EMAIL_OK_SRC, domainOk: DOMAIN_OK_SRC, viDu: DOMAIN_VI_DU, domains: DOMAIN_TEN, logout: LOGOUT_URL || (user && user.via ? '_signout' : ''), login: LOGIN_URL, tryUrl: TRY_URL, site: SITE_URL })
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
const VER_RE = P_KY.VER_RE;                    // a day, or a day + scheduled time (several versions a day)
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
// Whoever opens the cockpit in those few seconds makes `thayNguoi()` write `daVao = {exactly one person}` and push it
// to the store, wiping the old ledger. Measured 03.12.2026: `seen.json` had only 1 person left, exactly the earliest
// opener after that deploy — everyone else vanished and got labelled "never signed in".
// Writing to DISK still happens immediately; only the store push is deferred.
let soSanSang = false;
const choDay = new Set();
/** Write a ledger to disk; `mirror` = also send it to the external store (volume) if a store hook exists. */
const writeJson = (f, v, mirror) => {
  try { atomic.writeFile(f, JSON.stringify(v, null, 1)); }
  catch (e) { console.log(`[cockpit] could not write ${f}: ${e.message}`); }
  if (mirror === false) return;
  if (!soSanSang) { choDay.add(path.basename(f)); return; }
  if (ctx && ctx.store && ctx.store.putBook) ctx.store.putBook(path.basename(f), v);
};
/** server.js calls this exactly ONCE at startup: after `applyBooks` finishes, or as soon as it knows
 *  for sure there is no store to read. Only from then on may ledgers be written to the store.
 *  The re-push READS FROM DISK by name rather than using the deferred value: `applyBooks` assigns a new variable
 *  (`daVao = Object.assign({}, daVao, …)`) instead of mutating in place, so the old reference is the copy
 *  from BEFORE the merge — pushing it to the store would lose exactly what was just rescued. */
function danhDauSanSang() {
  if (soSanSang) return;
  soSanSang = true;
  for (const ten of choDay) {
    const v = readJson(path.join(DATA, ten), null);
    if (v !== null && ctx && ctx.store && ctx.store.putBook) ctx.store.putBook(ten, v);
  }
  if (choDay.size) console.log(`[cockpit] pushing ${choDay.size} ledger(s) deferred at startup to the store`);
  choDay.clear();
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
function docCaThuMuc(goc) {
  const ra = [];
  const di = (thuMuc, tien) => {
    for (const ten of fs.readdirSync(thuMuc)) {
      const day = path.join(thuMuc, ten);
      const st = fs.statSync(day);
      if (st.isDirectory()) di(day, `${tien}${ten}/`);
      else if (st.size <= 8 * 1024 * 1024) ra.push({ path: `${tien}${ten}`, content: fs.readFileSync(day, 'utf8') });
    }
  };
  di(goc, '');
  return ra;
}
/** Re-read one ledger from the store; returns null if it cannot be read so the caller decides. */
async function soTrenKho(ten) {
  if (!(ctx.store && ctx.store.getBook)) return null;
  try {
    const x = await ctx.store.getBook(ten);
    return Array.isArray(x) ? x : null;
  } catch (e) { return null; }
}
/** Remove EXACTLY one entry from the external ledger. Re-read the ledger on the store before writing: the list in
 *  RAM may be older, and overwriting the whole ledger with an old copy deletes other people's reports
 *  (18.11.2026: activating one report's package wiped out a completely unrelated report). */
async function goKhoiSoNgoai(id) {
  const xa = await soTrenKho('external.json');
  const goc = xa || external;
  return setExternal(goc.filter((e) => e && e.id !== id));
}
/** Remove exactly one entry from the self-built reports ledger. */
async function goKhoiSoBaoCao(id) {
  const xa = await soTrenKho('reports.json');
  return setReportsBook((xa || reportsBook).filter((e) => e && e.id !== id));
}
/** Edit one entry in the external ledger (name, note) without touching the other entries. */
async function suaSoNgoai(id, doi) {
  const xa = await soTrenKho('external.json');
  const goc = xa || external;
  if (!goc.some((e) => e && e.id === id)) return null;
  return setExternal(goc.map((e) => (e.id === id ? Object.assign({}, e, doi) : e)));
}
/** Add / update one entry in the self-built reports ledger, also re-reading the store ledger first. */
async function datVaoSoBaoCao(muc) {
  const xa = await soTrenKho('reports.json');
  const goc = xa || reportsBook;
  return setReportsBook(goc.filter((e) => e && e.id !== muc.id).concat([muc]));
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
const trongRac = (id) => trash.some((x) => x.id === String(id || '').toLowerCase());
let donRacLuc = 0;
/** Erase items older than TRASH_DAYS — at most once an hour (called when the cockpit page loads). */
function donRac() {
  if (Date.now() - donRacLuc < 3600000) return;
  donRacLuc = Date.now();
  const han = Date.now() - TRASH_DAYS * 86400000;
  const het = trash.filter((x) => x.at < han);
  if (!het.length) return;
  for (const x of het) { try { fs.rmSync(trashDir(x.id), { recursive: true, force: true }); } catch (e) { /* ignore */ } }
  setTrash(trash.filter((x) => x.at >= han));
  console.log(`[cockpit] trash: erased ${het.length} item(s) older than ${TRASH_DAYS} days`);
}
/** What this person sees in Trash: admins everything, owners what they owned. */
function racCua(user) {
  const e = mail(user && user.email);
  const ad = ctx.isAdmin(user);
  return trash.filter((x) => ad || (x.chu || []).map(mail).includes(e)).map((x) => ({
    id: x.id, ma: maCua(x.id), title: x.title, loai: 'report', by: x.by, at: x.at,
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
// spec.json (Khoa 08.12.2026: "let the app set whatever cap a report needs, for flexibility").
// Separate ledger, pushed to the store like titles.json so it survives every deploy. 0 / missing = follow the package.
let heaps = {};
const heapsFile = () => path.join(DATA, 'heaps.json');
// User profiles — Account page (12.12.2026). Name, email and photo belong to the sign-in provider
// (Google…); Dixi keeps NO copy. This book only holds what Dixi owns itself: the display name the user
// sets and the start page. Key = lowercased email. Anonymous guests have no profile.
let hoSo = {};
const hoSoFile = () => path.join(DATA, 'profiles.json');
const TRANG_DAU = ['bo', 'catalog', 'tools', 'lich'];
const hoSoCua = (email) => hoSo[mail(email)] || {};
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
let nhoms = {};
const nhomFile = () => path.join(DATA, 'groups.json');
// ── Report sets ──────────────────────────────────────────────────────────────
// Groups many reports into ONE viewing page with a left menu (the Power BI App pattern).
// A set is only a WAY OF LAYING OUT, not a way of granting access: opening /a/<set code> lists in the menu
// only the reports the viewer already has access to. Adding a report to a set does NOT grant
// access to anyone — otherwise whoever builds a set could leak figures by accident.
let bos = {};
const boFile = () => path.join(DATA, 'sets.json');
// Per-report grants: { <report code>: [{ kieu, id, vai, den, boi, luc }] }
//   den = access expiry 'YYYY-MM-DD', empty means forever · boi/luc = who granted, when
let quyens = {};
const quyenFile = () => path.join(DATA, 'grants.json');
// Who has ever opened the cockpit: { email: { ten, ngay, lan, docDen } }. Used for the
// «awaiting activation» label, counting people matching rule-based groups, and the read mark for access-change notices.
let daVao = {};
const daVaoFile = () => path.join(DATA, 'seen.json');
// Admins added in the UI. People in ADMIN_EMAILS are not here —
// they are super admins; this ledger can be edited, the env variable cannot.
let adminThem = [];
const adminThemFile = () => path.join(DATA, 'admins.json');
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
const LUOT_DONG = 300, LUOT_NGAY = 120, LUOT_NHIP_MS = 30000;
let luot = { tong: 0, dong: [], ngay: {} };
const luotFile = () => path.join(DATA, 'usage.json');
let luotHen = null;
/** Ledgers read from disk or from the store are external data — coerce them into the right shape before use. */
function chuanLuot(v) {
  const o = v && typeof v === 'object' ? v : {};
  return {
    tong: Number(o.tong) || 0,
    dong: Array.isArray(o.dong) ? o.dong.slice(-LUOT_DONG) : [],
    ngay: o.ngay && typeof o.ngay === 'object' ? o.ngay : {},
  };
}
function ghiLuot(o) {
  luot.tong++;
  luot.dong.push(o);
  if (luot.dong.length > LUOT_DONG) luot.dong = luot.dong.slice(-LUOT_DONG);
  if (o && o.status === 200) {                 // 304 reuses an already-downloaded copy, not counted as an open
    const ngay = String(o.lucVN || '').slice(0, 10) || ctx.vnDate();
    const b = luot.ngay[ngay] || (luot.ngay[ngay] = {});
    const t = b[o.id] || (b[o.id] = {});
    const ai = mail(o.ai) || '?';
    t[ai] = (t[ai] || 0) + 1;
    const ds = Object.keys(luot.ngay).sort();
    for (const n of ds.slice(0, Math.max(0, ds.length - LUOT_NGAY))) delete luot.ngay[n];
  }
  writeJson(luotFile(), luot, false);          // disk: immediately
  if (!luotHen) {                              // store: batched
    luotHen = setTimeout(() => {
      luotHen = null;
      if (ctx && ctx.store && ctx.store.putBook) ctx.store.putBook('usage.json', luot);
    }, LUOT_NHIP_MS);
    if (luotHen.unref) luotHen.unref();        // this timer must not keep the process alive
  }
}
/** Opens BEFORE the ledger existed (03.12.2026 10:55), read by hand from a screenshot of the Usage page.
 *  Kept in the source, NOT imported into the ledger: the ledger gets overwritten by `applyBooks` when loading from the store, while
 *  a constant in the source is never lost and anyone can trace its origin. There are only two
 *  TOTAL tables — no (report × person) pairs, so individual rows cannot be rebuilt, and they are not
 *  made up either. The file documents how it was read and what is uncertain; see `usage-seed.json`. */
let luotCu = null;
function luotCuDoc() {
  if (luotCu === null) luotCu = readJson(path.join(ctx.ROOT, 'usage-seed.json'), false) || false;
  return luotCu || null;
}
const nhatKyLuot = () => ({ tong: luot.tong, dong: luot.dong, ngay: luot.ngay, truoc: luotCuDoc() });

// ── Build-run history ledger ─────────────────────────────────────────────────
// `state[id]` only keeps the LATEST run (buildSec / dataMb / builtPeakMb) and each new run overwrites the
// old one, so it cannot answer Khoa's question of 04.12.2026: «since when has it been getting slower». This ledger keeps
// the 400 latest runs, and the latest 100 of EVERY report (30 days of a report that runs three times a day). Same pattern as `usage.json`: write to disk immediately (cheap), push to the
// store batched every 20 seconds — and it must be named in BOOKS, otherwise it writes fine but is LOST when READ BACK.
const DUNG_DONG = 400, DUNG_MOI = 100, DUNG_NHIP_MS = 20000;
let suDung = { dong: [] };
const dungFile = () => path.join(DATA, 'builds.json');
let dungHen = null;
function chuanSuDung(v) {
  const o = v && typeof v === 'object' ? v : {};
  return { dong: Array.isArray(o.dong) ? runtimes.keep(o.dong, DUNG_DONG, DUNG_MOI) : [] };
}
/** server.js calls this exactly ONCE per build run, in the `finally` branch. Done, failed or stopped
 *  all get recorded: «failed at 3 a.m.» is also something you need to see when looking for when it got slower. */
function ghiDung(o) {
  suDung.dong.push({
    id: String(o.id || ''), ky: String(o.ky || ''),
    batDau: Number(o.batDau) || 0, xong: Number(o.xong) || Date.now(),
    giay: Number(o.giay) || 0, mb: Number(o.mb) || 0, dinhMb: Number(o.dinhMb) || 0,
    by: String(o.by || ''), ket: String(o.ket || 'ok'), loi: String(o.loi || '').slice(0, 160),
  });
  suDung.dong = runtimes.keep(suDung.dong, DUNG_DONG, DUNG_MOI);
  writeJson(dungFile(), suDung, false);
  if (!dungHen) {
    dungHen = setTimeout(() => {
      dungHen = null;
      if (ctx && ctx.store && ctx.store.putBook) ctx.store.putBook('builds.json', suDung);
    }, DUNG_NHIP_MS);
    if (dungHen.unref) dungHen.unref();
  }
}
const nhatKyDung = () => suDung.dong;

// ── STARTUP ledger (boots.json) ──────────────────────────────────────────────
// Each time the process comes up it writes a row; an uncaught error also writes a row. That way
// we can answer «does the pod restart on its own» — something that can never be seen from inside the
// app, because each death wipes all memory of the previous run.
// Pushed to the store IMMEDIATELY, not batched: a row written while dying with a 20-second delay would never
// arrive.
const KHOI_DONG = 60;
let soKhoi = { dong: [] };
const khoiFile = () => path.join(DATA, 'boots.json');
function chuanKhoi(v) {
  const o = v && typeof v === 'object' ? v : {};
  return { dong: Array.isArray(o.dong) ? o.dong.slice(-KHOI_DONG) : [] };
}
function ghiKhoi(ket, ghi) {
  soKhoi.dong.push({ at: Date.now(), ket: String(ket || ''), ghi: String(ghi || '').slice(0, 200) });
  if (soKhoi.dong.length > KHOI_DONG) soKhoi.dong = soKhoi.dong.slice(-KHOI_DONG);
  try { writeJson(khoiFile(), soKhoi, false); } catch (e) { /* disk broken, never mind */ }
  try { if (ctx && ctx.store && ctx.store.putBook) ctx.store.putBook('boots.json', soKhoi); } catch (e) { /* ignore */ }
}
const nhatKyKhoi = () => soKhoi.dong;

// ── REPORT KINDS ledger (kinds.json) ─────────────────────────────────────────
// The kind label in the list is the FIRST LETTER of the display code; this ledger only says what that letter means.
// Admins add kinds themselves instead of pinning them in code: adding a kind isn't worth shipping a new build.
// Tags are NOT tied to the display code (Khoa 07.12.2026). The code is what people call each other's work
// by; tags are how the list is sorted. Merging the two means changing the sort order changes
// the name too — exactly where v105–v108 went wrong.
// Report · Dashboard · Analysis are the core content; «tool» (builders, upload helpers, data-entry forms) is
// shown under its own menu item «Tools», not in Reports (Khoa 12.12.2026). Built-ins cannot be deleted.
const LOAI_MAC_DINH = { report: 'Report', dashboard: 'Dashboard', analysis: 'Analysis', tool: 'Tool' };
const LOAI_ID_RE = /^[a-z0-9][a-z0-9-]{0,23}$/;
const CHU_SANG_ID = { A: 'report', B: 'analysis' };      // old ledger keyed by letter → slug
let loaiBo = {};
let tagBo = {};
const loaiFile = () => path.join(DATA, 'kinds.json');
const tagFile = () => path.join(DATA, 'tags.json');
function slugLoai(s) {
  return String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 24);
}
function chuanLoai(v) {
  const o = v && typeof v === 'object' ? v : {};
  const ra = {};
  for (const k of Object.keys(o)) {
    const ten = String(o[k] || '').trim().slice(0, 24);
    if (!ten) continue;
    // Old ledgers (keyed 'A'/'B') pass through here once and become slugs, nobody has to re-enter them.
    const id = CHU_SANG_ID[String(k).toUpperCase()] || (LOAI_ID_RE.test(k) ? k : slugLoai(k) || slugLoai(ten));
    if (id) ra[id] = ten;
  }
  return ra;
}
function chuanTag(v) {
  const o = v && typeof v === 'object' ? v : {};
  const ra = {};
  for (const k of Object.keys(o)) {
    const id = String(o[k] || '').trim();
    if (id && LOAI_ID_RE.test(id)) ra[String(k)] = id;
  }
  return ra;
}
function datLoai(id, ten) {
  const i2 = LOAI_ID_RE.test(String(id || '')) ? String(id) : slugLoai(id || ten);
  if (!i2) return 'Kind name must contain at least one letter or digit.';
  const t2 = String(ten || '').trim().slice(0, 24);
  if (t2) loaiBo[i2] = t2;
  else {
    delete loaiBo[i2];
    for (const k of Object.keys(tagBo)) if (tagBo[k] === i2) delete tagBo[k];   // leave no orphan tags
    writeJson(tagFile(), tagBo);
  }
  writeJson(loaiFile(), loaiBo);
  return null;
}
/** A report's tag: the manual one if set; otherwise inferred from the first letter of the code, exactly as
 *  before — so the screen does not change until someone tags it by hand. */
function tagCua(id) {
  const g = idGoc(id);
  if (tagBo[g] && loaiBo[tagBo[g]]) return tagBo[g];
  const ch = String(maCua(g) || '').toUpperCase().charAt(0);
  const suy = CHU_SANG_ID[ch];
  return suy && loaiBo[suy] ? suy : '';
}
function datTag(id, loai) {
  const g = idGoc(id);
  const l = String(loai || '').trim();
  if (l && !loaiBo[l]) return `There is no kind “${l}” in the list.`;
  if (l) tagBo[g] = l; else delete tagBo[g];
  writeJson(tagFile(), tagBo);
  return null;
}
/** Which reports carry this kind — deleting a kind in use removes their tag. */
function dungLoai(lid) {
  return ctx.REPORTS.filter((r) => !r.preview && tagCua(r.id) === String(lid)).map((r) => maCua(r.id));
}

// ── DATA MODEL ledger (models.json) ──────────────────────────────────────────
// «What data is in this report»: each build period writes one entry (dataset name, row count,
// column list, Databricks source, date window). For MANUALLY UPLOADED reports the entry comes from the static
// scanner reading the HTML file itself.
// Listed in BOOKS so it survives deploys. NOT stuffed into /_cockpit: the entry is long and only
// needed when someone opens the tab, so it travels separately via the /_datamodel route.
const MODEL_TOI_DA = 120, MODEL_NHIP_MS = 20000;
let moHinh = {};
const modelFile = () => path.join(DATA, 'models.json');
let modelHen = null;
const modelKhoa = (id, ky) => `${id}|${String(ky).slice(0, 10)}`;   // the runs of one day share an entry
function tiaModel(o) {
  const ks = Object.keys(o);
  if (ks.length <= MODEL_TOI_DA) return o;
  ks.sort((a, b) => (Number(o[b] && o[b].luc) || 0) - (Number(o[a] && o[a].luc) || 0));
  const ra = {};
  for (const k of ks.slice(0, MODEL_TOI_DA)) ra[k] = o[k];
  return ra;
}
function chuanModel(v) {
  const o = v && typeof v === 'object' ? v : {};
  const ra = {};
  for (const k of Object.keys(o)) if (o[k] && typeof o[k] === 'object') ra[k] = o[k];
  return tiaModel(ra);
}
function luuModel(id, ky, m) {
  if (!m || !VER_RE.test(String(ky))) return;
  moHinh[modelKhoa(id, ky)] = Object.assign({}, m, { luc: Number(m.luc) || Date.now() });
  moHinh = tiaModel(moHinh);
  writeJson(modelFile(), moHinh, false);
  if (!modelHen) {
    modelHen = setTimeout(() => {
      modelHen = null;
      if (ctx && ctx.store && ctx.store.putBook) ctx.store.putBook('models.json', moHinh);
    }, MODEL_NHIP_MS);
    if (modelHen.unref) modelHen.unref();
  }
}
const modelCua = (id, ky) => moHinh[modelKhoa(id, ky)] || null;
/** Which periods of this report already have a data model — so the UI can offer to rebuild exactly the missing ones. */
const modelCoKy = (id) => Object.keys(moHinh)
  .filter((k) => k.slice(0, k.lastIndexOf('|')) === id)
  .map((k) => k.slice(k.lastIndexOf('|') + 1))
  .sort((a, b) => (a < b ? 1 : -1));
// ── Display codes ────────────────────────────────────────────────────────────
// A report's technical key is `id`: it is in the /r/<id> path, it is the folder name
// on the store, and it is the key of eight ledgers. Changing it means moving the store, and every link already sent
// dies. So the code readers see (A001, A002…) lives in its own ledger: change it freely, it
// touches nothing. If unset, the id in upper case is used — works right away, no migration step.
const MA_RE = /^[A-Z][A-Z0-9-]{0,11}$/;
const idGoc = (id) => String(id || '').replace(/-preview$/, '');   // a preview uses the original report's code
function maCua(id) { return codes[idGoc(id)] || idGoc(id).toUpperCase(); }
/** Does display code `m` belong to ANOTHER report? Returns that report's technical key, or ''. */
function maDangDung(m) {
  const M = String(m || '').toUpperCase();
  if (!M) return '';
  for (const r of (ctx.REPORTS || [])) {
    if (idGoc(r.id) === idGoc(m)) continue;
    if (maCua(r.id).toUpperCase() === M) return idGoc(r.id);
  }
  return '';
}
function setMa(id, m) {
  if (m) codes[idGoc(id)] = m; else delete codes[idGoc(id)];
  writeJson(codesFile(), codes);
}
/** Next free code for a prefix: with A001 A002 taken it returns A003. */
function maTrong(tien) {
  const dung = new Set(Object.keys(codes).map((k) => codes[k]));
  for (let i = 1; i <= 999; i++) {
    const m = tien + String(i).padStart(3, '0');
    if (!dung.has(m)) return m;
  }
  return '';
}
/** Reports added at runtime need a code too, otherwise the list mixes A001 with
 *  upper-cased technical keys. Runs every time the cockpit opens but only writes the ledger when something is new.
 *  Do NOT call it in init: init runs before the store ledgers are loaded, assigning there would overwrite
 *  codes users have set. */
function capMaThieu() {
  let doi = false;
  for (const r of ctx.REPORTS || []) {
    const g = idGoc(r.id);
    if (codes[g]) continue;
    const m = maTrong('A');
    if (!m) break;
    codes[g] = m;
    doi = true;
  }
  if (doi) writeJson(codesFile(), codes);
}
function setTitle(id, ten) {
  if (ten) titles[id] = ten; else delete titles[id];
  writeJson(titlesFile(), titles);
}
function setPending(id, muc) {
  if (muc) pendingPkg[id] = muc; else delete pendingPkg[id];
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
    const goi = await ctx.store.getBook(pkgBookName(id, v));
    if (!goi || !Array.isArray(goi.files)) return false;
    for (const f of goi.files) {
      const dst = path.join(dir, f.path);
      fs.mkdirSync(path.dirname(dst), { recursive: true });
      fs.writeFileSync(dst, f.content, 'utf8');
    }
    console.log(`[cockpit] fetched package ${id}/${v} from the store: ${goi.files.length} files`);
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
  if (books['profiles.json']) { hoSo = Object.assign({}, hoSo, books['profiles.json']); writeJson(hoSoFile(), hoSo, false); }
  if (books['codes.json']) { codes = Object.assign({}, codes, books['codes.json']); writeJson(codesFile(), codes, false); }
  if (books['groups.json']) { nhoms = books['groups.json']; writeJson(nhomFile(), nhoms, false); }
  if (books['sets.json']) { bos = books['sets.json']; writeJson(boFile(), bos, false); }
  if (books['grants.json']) { quyens = books['grants.json']; writeJson(quyenFile(), quyens, false); }
  if (books['seen.json']) { daVao = Object.assign({}, daVao, books['seen.json']); writeJson(daVaoFile(), daVao, false); }
  if (books['admins.json']) { adminThem = books['admins.json']; writeJson(adminThemFile(), adminThem, false); }
  // ONLY load while the in-RAM ledger is still blank (i.e. just started). applyBooks also runs when someone presses
  // Sync midway — overwriting then would erase the opens just recorded in this session.
  if (books['models.json'] && !Object.keys(moHinh).length) {
    moHinh = chuanModel(books['models.json']); writeJson(modelFile(), moHinh, false);
  }
  if (books['kinds.json']) {
    loaiBo = Object.assign({}, LOAI_MAC_DINH, chuanLoai(books['kinds.json']));
    writeJson(loaiFile(), loaiBo, false);
  }
  if (books['tags.json']) { tagBo = chuanTag(books['tags.json']); writeJson(tagFile(), tagBo, false); }
  if (books['boots.json'] && !soKhoi.dong.length) {
    soKhoi = chuanKhoi(books['boots.json']); writeJson(khoiFile(), soKhoi, false);
  }
  if (books['builds.json'] && !suDung.dong.length) {
    suDung = chuanSuDung(books['builds.json']); writeJson(dungFile(), suDung, false);
  }
  if (books['usage.json'] && !luot.tong && !luot.dong.length) {
    luot = chuanLuot(books['usage.json']); writeJson(luotFile(), luot, false);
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
  hoSo = readJson(hoSoFile(), {});
  codes = readJson(codesFile(), {});
  nhoms = readJson(nhomFile(), {});
  bos = readJson(boFile(), {});
  quyens = readJson(quyenFile(), {});
  daVao = readJson(daVaoFile(), {});
  adminThem = readJson(adminThemFile(), []);
  loaiBo = Object.assign({}, LOAI_MAC_DINH, chuanLoai(readJson(loaiFile(), {})));
  tagBo = chuanTag(readJson(tagFile(), {}));
  luot = chuanLuot(readJson(luotFile(), null));
  // Run history and the startup / incident ledger survive restarts on disk too (14.12.2026). Before, only the store
  // copy was read back, so on an install without a store every restart wiped them — Health showed no history.
  suDung = chuanSuDung(readJson(dungFile(), null));
  soKhoi = chuanKhoi(readJson(khoiFile(), null));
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
const kyNho = new Map();                            // id → { mt, at, ds }
function listPeriods(id) {
  let mt = 0;
  try { mt = fs.statSync(periodsDir(id)).mtimeMs; } catch { kyNho.delete(id); return []; }
  const c = kyNho.get(id);
  if (c && c.mt === mt && Date.now() - c.at < 1000) return c.ds.slice();
  const ds = docPeriods(id);
  kyNho.set(id, { mt, at: Date.now(), ds });
  return ds.slice();
}
function docPeriods(id) {
  let names = [];
  try { names = fs.readdirSync(periodsDir(id)); } catch { return []; }
  const ds = names.filter(n => n.endsWith('.html') && VER_RE.test(n.slice(0, -5)))
    .map(n => {
      const d = n.slice(0, -5);
      let st = null;
      try { st = fs.statSync(periodPath(id, d)); } catch { /* just deleted */ }
      if (!st) return null;
      const m = readJson(periodMeta(id, d), null);
      const ky = m && m.period, den = ky && ky.main && ky.main.to;
      return { date: d, day: d.slice(0, 10), time: P_KY.timePart(d), bytes: st.size, at: (m && m.builtAt) || st.mtimeMs, nguon: (m && m.nguon) || '',
        slot: (m && m.slot) || '', by: (m && m.by) || '', partial: !!(ky && ky.partial), lock: (m && m.lock) || null, moc: den ? Date.parse(den) : 0,
        sha: (m && m.sha256) || '', text: (m && m.period && m.period.text) || '' };
    })
    .filter(Boolean)
    // Newest first: by day, then by how far the numbers go, then by when they were read (a 10:00 run caught up at 11:30 is
    // older than the 11:15 one somebody started by hand).
    .sort((a, b) => (a.day !== b.day ? (a.day < b.day ? 1 : -1) : (b.moc || b.at) - (a.moc || a.at) || b.at - a.at));
  const dem = {};
  ds.forEach((p) => { dem[p.day] = (dem[p.day] || 0) + 1; });
  // Name for people, next to the day: the scheduled time, or — when the day has other versions — when it was read.
  ds.forEach((p) => { p.ten = p.time || (dem[p.day] > 1 ? `${p.slot ? '' : 'latest '}${ctx.vnStamp(p.at).slice(11, 16)}` : ''); delete p.moc; });
  return ds;
}

/** The newest period the CURRENT package can have made. A package that covers closed days (yesterday, last month) never makes
 *  today's period; one left behind by an older package must not win just because its date is later. */
function newestPeriod(id, ps) {
  const s = specOf(id);
  if (!s || P_KY.untilOf(s) === 'now') return ps[0].date;
  const k = P_KY.keyNow(s);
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
function savePeriod(id, runDate, builtFile, nguon, luc, tin, o) {
  o = o || {};                                       // { slot, by } of a scheduled run; { giu: { by, reason } } = keep what is replaced
  const d = VER_RE.test(String(runDate)) ? runDate : ctx.vnDate();
  fs.mkdirSync(periodsDir(id), { recursive: true });
  const dst = periodPath(id, d);
  if (o.giu && fs.existsSync(dst)) { try { giuBanCu(id, d, o.giu); } catch (e) { ctx.note(id, `could not keep the replaced version of ${d}: ${e.message}`); } }
  fs.rmSync(dst, { force: true });
  fs.rmSync(`${dst}.gz`, { force: true });          // the old period's compressed copy is no longer valid
  if (ctx.rls) ctx.rls.drop(id, d);                  // and so is its row-level security data (rls.js): never serve stale rows
  fs.renameSync(builtFile, dst);
  // The period's birth certificate: real build time and where it came from. Travels with the file to the store.
  writeJson(periodMeta(id, d), { builtAt: luc || Date.now(), bytes: fs.statSync(dst).size, nguon: nguon || 'app build', ...(o.slot ? { slot: o.slot } : {}), ...(o.by ? { by: o.by } : {}), ...(o.so ? { so: o.so } : {}), ...(tin ? { period: tin } : {}) }, false);
  kyNho.delete(id);
  // «Latest» is one place: the copy somebody refreshed by hand steps aside once a scheduled run of the same day goes further.
  if (d.length > 10 && hasPeriod(id, d.slice(0, 10))) {
    const ds = listPeriods(id), tay = ds.findIndex((p) => p.date === d.slice(0, 10)), moi = ds.findIndex((p) => p.date === d);
    if (tay > moi && !ds[tay].slot && !((ctx.pinned ? ctx.pinned(id) : []) || []).includes(ds[tay].date)) boPeriod(id, ds[tay].date);
  }
  const ps = listPeriods(id);
  // Building an OLD period must not silently downgrade the copy everyone is viewing: only the latest period
  // becomes official automatically; an old period needs «Make published» in the periods table.
  const st = ctx.state[id];
  if (st) {
    const cur = st.activePeriod;
    if (!cur || !fs.existsSync(periodPath(id, cur)) || (!ps.length || ps[0].date === d)
      || (tin && tin.until && tin.until !== 'now' && d === newestPeriod(id, ps))) st.activePeriod = d;
    else ctx.note(id, `built period ${d}; the official copy is still period ${cur} — change it in the «Periods available» table`);
  }
  tiaKy(id, d);
  return d;
}
/** Versions that must never disappear on their own: the official one, locked ones, and those a share link is pinned to. */
function ghim(id) {
  const g = new Set((ctx.pinned ? ctx.pinned(id) : []) || []);
  const st = ctx.state[id];
  if (st && st.activePeriod) g.add(st.activePeriod);
  listPeriods(id).forEach((p) => { if (p.lock) g.add(p.date); });
  return g;
}
function boPeriod(id, d) {
  kyNho.delete(id);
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
function tiaKy(id, vua) {
  const ps = listPeriods(id), ngay = [...new Set(ps.map((p) => p.day))], giuNgay = new Set(ngay.slice(0, MAX_PERIODS)), g = ghim(id);
  const moc = new Date(Date.parse(ctx.vnDate()) - KEEP_RUNS_DAYS * 86400000).toISOString().slice(0, 10), daCo = new Set();
  for (const p of ps) {
    const cuoi = !daCo.has(p.day); daCo.add(p.day);
    const quaNgay = !giuNgay.has(p.day), quaLuot = !cuoi && p.day < moc;
    if (!quaNgay && !quaLuot) continue;
    if (p.date === vua) {
      ctx.note(id, `period ${vua} just built is older than the ${MAX_PERIODS} periods kept — keeping it this time, `
        + 'but the next build of a newer period will prune it. To keep it longer, raise the max number of periods.');
      continue;
    }
    if (g.has(p.date)) {
      if (quaNgay) ctx.note(id, `period ${p.date} exceeds the ${MAX_PERIODS}-period limit but is the official copy, locked or pinned by a link — keeping it.`);
      continue;
    }
    boPeriod(id, p.date);
    ctx.note(id, quaNgay ? `pruned old period ${p.date} (keeping ${MAX_PERIODS} most recent)` : `pruned version ${p.date} (days older than ${KEEP_RUNS_DAYS} keep only their last version)`);
  }
  tiaBanCu(id);
}

// ── versions replaced on purpose ──────────────────────────────────────────────
// Refreshing a PAST date replaces numbers people may already have used. The copy that was there stays for KEEP_OLD_DAYS next to
// the periods, with who replaced it and why, and can be put back. WORK/<id>/periods/old/<key>~<replaced at>.{html,json,rls}
const oldDir = (id) => path.join(periodsDir(id), 'old');
const OLD_RE = /^(\d{4}-\d{2}-\d{2}(?:T\d{4})?)~(\d{13})$/;
function giuBanCu(id, d, o) {
  fs.mkdirSync(oldDir(id), { recursive: true });
  const goc = path.join(oldDir(id), `${d}~${Date.now()}`), m = readJson(periodMeta(id, d), null) || { builtAt: fs.statSync(periodPath(id, d)).mtimeMs };
  fs.renameSync(periodPath(id, d), `${goc}.html`);
  const r = periodPath(id, d).replace(/\.html$/, '.rls');       // row-level security data of that version (rls.js)
  if (fs.existsSync(r)) fs.renameSync(r, `${goc}.rls`);
  writeJson(`${goc}.json`, Object.assign({}, m, { replaced: { by: String(o.by || ''), reason: String(o.reason || '').slice(0, 200) } }), false);
}
function dsBanCu(id) {
  let names; try { names = fs.readdirSync(oldDir(id)); } catch { return []; }
  return names.filter((n) => n.endsWith('.html') && OLD_RE.test(n.slice(0, -5))).map((n) => {
    const [, d, at] = OLD_RE.exec(n.slice(0, -5)), m = readJson(path.join(oldDir(id), n.slice(0, -5) + '.json'), null) || {};
    return { name: n.slice(0, -5), date: d, replacedAt: Number(at), by: (m.replaced || {}).by || '', reason: (m.replaced || {}).reason || '', builtAt: m.builtAt || 0, text: (m.period && m.period.text) || '' };
  }).sort((a, b) => b.replacedAt - a.replacedAt);
}
function boBanCu(id, name) { ['html', 'json'].forEach((x) => fs.rmSync(path.join(oldDir(id), `${name}.${x}`), { force: true })); fs.rmSync(path.join(oldDir(id), `${name}.rls`), { recursive: true, force: true }); }
function tiaBanCu(id) { dsBanCu(id).forEach((x, i) => { if (i >= 20 || Date.now() - x.replacedAt > KEEP_OLD_DAYS * 86400000) boBanCu(id, x.name); }); }
/** Put a replaced version back; the one it pushes out is kept in turn, so Restore can itself be undone. */
function khoiPhucBanCu(id, name, by) {
  const x = dsBanCu(id).find((y) => y.name === name);
  if (!x) return 'This version is no longer available.';
  if (lockOf(id, x.date)) return 'This period is locked. Unlock it first.';
  const goc = path.join(oldDir(id), name), dst = periodPath(id, x.date), m = readJson(`${goc}.json`, {}) || {};
  if (fs.existsSync(dst)) giuBanCu(id, x.date, { by, reason: 'an earlier version was restored' });
  fs.rmSync(`${dst}.gz`, { force: true });
  if (ctx.rls) ctx.rls.drop(id, x.date);
  fs.renameSync(`${goc}.html`, dst);
  if (fs.existsSync(`${goc}.rls`)) fs.renameSync(`${goc}.rls`, dst.replace(/\.html$/, '.rls'));
  delete m.replaced;
  writeJson(periodMeta(id, x.date), m, false);
  kyNho.delete(id);
  boBanCu(id, name);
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
    const f = path.join(dir, 'spec.json'), mt = fs.statSync(f).mtimeMs, c = specNho.get(id);
    if (c && c.f === f && c.mt === mt) return c.spec;
    const spec = P_KY.mark(JSON.parse(fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, '')), (x) => fs.readFileSync(path.join(dir, x), 'utf8'));
    specNho.set(id, { f, mt, spec });
    return spec;
  } catch { return null; }
}
const specNho = new Map();
/** How fresh the published numbers are, by the last day the SOURCE had — not by the day somebody pressed Refresh.
 *  → { behind (days), text } or null when the data range was not measured (the period's date is used then, as before). */
function freshOf(id) {
  const i = periodInfo(id, activePeriod(id)), n = P_KY.behind(i);
  if (i && i.empty) return { behind: null, empty: true, text: i.text };      // refreshed today, and there was nothing to read
  return n === null ? null : { behind: n, text: i.text };
}
/** Before a refresh: which dates each query will read, what it replaces, and whether it makes sense at all.
 *  The same answer feeds the Refresh dialog, the /_rebuild check and the MCP tool. `date` empty = the latest numbers. */
function refreshPlan(user, id, date) {
  const spec = specOf(id), co = P_KY.applies(spec), newest = co ? P_KY.keyNow(spec) : ctx.vnDate();
  const past = !!date && date !== newest, key = past ? (co ? P_KY.snap(spec, date) : date) : newest;
  const ds = listPeriods(id), cu = ds.find((x) => x.date === key) || null;
  const ra = { report: id, applies: co, declared: P_KY.declared(spec), period: key, newest, past: key !== newest,
    reads: P_KY.plan(spec, key, Date.now(), periodInfo(id, activePeriod(id))), replaces: cu ? { period: key, builtAt: cu.at, text: cu.text } : null,
    others: ds.filter((x) => x.day === key && x.time).map((x) => x.time).reverse(), allowed: true, why: '', warning: '' };   // others = scheduled versions of that day: they stay
  const khong = (why) => Object.assign(ra, { allowed: false, why });
  if (key > newest) return khong(newest === ctx.vnDate() ? 'Period cannot be in the future.' : `This report covers closed days only. The latest available date is ${newest}.`);
  if (cu && cu.lock) return khong(`This period is locked by ${cu.lock.by}. Unlock it first to refresh it.`);
  if (!ra.past) return ra;
  if (P_KY.history(spec) === false) return khong('Past dates cannot be refreshed: the source provides only its current state.');
  if (co && !ra.declared && spec.queries.every((q) => !q.file || q.file.endsWith('.sql'))) {
    const dir = activePkgDir(ctx.REPORTS.find((x) => x.id === id)) || '';
    const chu = (q) => { try { return q.file ? fs.readFileSync(path.join(dir, q.file), 'utf8') : `${q.path || ''} ${q.range || ''}`; } catch { return '{{run_date}}'; } };
    if (!spec.queries.some((q) => P_KY.DATE_VARS.test(chu(q)))) ra.warning = 'No query in this report filters by date. Refreshing a past date returns current data labeled with that date.';
  }
  if (co && cu && !canOwn(user, id)) return khong('Only the report owner can replace the data of a past period.');
  return ra;
}
/** What the person who publishes has to agree with: the rule in words, with today's dates as the example. */
function publishPlan(id) {
  const cho = pendingPkg[id], pid = `${id}-preview`, spec = cho && (specOf(pid) || null);
  if (!cho || !P_KY.applies(spec)) return { applies: false };
  const cu = ctx.state[id] ? specOf(id) : null, i = periodInfo(pid, activePeriod(pid));
  const moi = P_KY.declared(spec), khac = moi && JSON.stringify([spec.period, spec.queries.map((q) => [q.label, q.window])])
    !== JSON.stringify([cu && cu.period, ((cu && cu.queries) || []).map((q) => [q.label, q.window])]);
  let html = '';
  try { html = spec.builder ? fs.readFileSync(path.join(pkgDirFor(id, cho.v), spec.builder), 'utf8') : ''; } catch { /* the default page */ }
  const w = P_KY.warnings(spec, html), m = i && i.main;
  if (m && i.dataUntil && m.to && i.dataUntil.slice(0, 10) > m.to.slice(0, 10)) w.push(`The preview contains dates after the expected range (up to ${i.dataUntil}).`);
  // Dates found before the range (or the stretch it is compared with) mean the SQL does not read what the package says.
  if (i && moi) spec.queries.forEach((q) => {
    const x = (i.queries || {})[q.label], k = x && x.dataFrom && P_KY.range(spec, q, i.key, Date.parse(i.readAt)), dau = k && (k.prevFrom === null ? k.from : Math.min(k.prevFrom, k.from));
    const t = dau && P_KY.parse(x.dataFrom);
    if (t && t.t < dau) w.push(`Query "${q.label}" returned dates from ${x.dataFrom}, earlier than its declared range.`);
  });
  if (i && P_KY.behind(i) > 2) w.push(`The latest date in the source is ${i.dataUntil}.`);
  return { applies: true, declared: moi, isNew: !ctx.state[id], needConfirm: !!khac, summary: P_KY.summary(spec, 0, i), preview: i ? i.text : '', warnings: w };
}
/** Version `v` of a report compared with row-level security as it works today → { text, off, … } when it opens rows, else null. */
async function moDuLieu(id, v) {
  if (!ctx.rls || !v) return null;
  let dir = '';
  if (v === 'src') { const r = ctx.findReport(id); dir = r && r.dir ? (path.isAbsolute(r.dir) ? r.dir : path.join(ctx.ROOT, r.dir)) : ''; }
  else {
    const it = ((versions[id] || {}).items || []).find((x) => x.v === v);
    dir = pkgDirCo(id, v, it) || ((await restorePkg(id, v)) ? pkgDirFor(id, v) : '');
  }
  if (!dir) return null;                             // nothing to publish from: the caller refuses it by itself
  const w = ctx.rls.weakens(id, dir);
  return w && Object.assign(w, { text: ctx.rls.weakensText(w) });
}
/** An answer already sent (true) unless an owner has said yes to opening the rows. */
function chanMoDuLieu(w, b, user, id, json) {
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
function nhanGoi(id, files, o) {
  const loi = ctx.checkPackage(files);
  if (loi) return { error: loi };
  const stored = files.map((f) => ({ path: f.path, content: /\.(mjs|json)$/.test(f.path) ? ctx.applyRenames(f.content) : f.content }));
  let spec = {};
  try { spec = JSON.parse(stored.filter((f) => f.path === 'spec.json')[0].content.replace(new RegExp('^' + BOM), '')); } catch (e) { /* optional */ }
  const specVersion = String(spec.version || '');
  const ten = String(o.title || spec.title || id).slice(0, 120);
  // Change description. The two strings below are PATH labels the app fills in itself when nobody
  // typed anything, not descriptions — treat them as empty. The API path (/_preview)
  // has no description box, so allow declaring it in spec.json: `note` or `changelog`.
  const loiNguoi = String(o.note || '').trim();
  const laNhanDuong = NHAN_DUONG.indexOf(loiNguoi.toLowerCase()) >= 0;
  const moTa = (!laNhanDuong && loiNguoi) || String(spec.note || spec.changelog || '').trim() || loiNguoi;
  const v = registerVersion(id, stored, { by: o.by, specVersion, note: moTa });
  // The package sits on the pod's temp disk; if not stored on the store, the next startup loses it all.
  if (ctx.store && ctx.store.putBook) ctx.store.putBook(pkgBookName(id, v), { files: stored, title: ten, at: Date.now(), by: o.by });
  const meta = { by: o.by, at: Date.now(), version: specVersion || v, files: stored.length };
  // Memory for the build process: the package AUTHOR knows how heavy it is, so let it be declared in
  // spec.json. Capped at 2500 MB — the pod has 4 GB, over-declaring kills the whole app, not just this package.
  const heap = Math.max(0, Math.min(2500, Number(o.heapMb || spec.heapMb) || 0));
  const pid = ctx.previewFromPkg(id, ten, pkgDirFor(id, v), meta, heap);   // 08.12.2026: the preview runs at the package's declared level
  setPending(id, { v, title: ten, heapMb: heap, moi: !ctx.state[id], meta });
  const mo = ctx.rls && ctx.rls.weakens(id, pkgDirFor(id, v));
  return { id, version: v, preview: pid, files: stored.length, title: ten, ...(mo ? { rls_warning: ctx.rls.weakensText(mo) } : {}) };
}

// Labels the app fills in when the uploader wrote nothing. Kept lower-case for comparison.
const NHAN_DUONG = ['uploaded from browser', 'uploaded via api', 'tải từ trình duyệt', 'tải qua api'];

/** Edit the change description of ONE code version already in the ledger. Used for versions uploaded before
 *  the description box existed, and for the API path which has no place to enter it. */
function datMoTa(id, v, s) {
  const bo = versions[id];
  if (!bo) return 'This report has no version history.';
  const it = (bo.items || []).find((x) => x.v === v);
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
function pkgDirCo(id, v, it) {
  const moi = pkgDirFor(id, v);
  if (fs.existsSync(path.join(moi, 'spec.json'))) return moi;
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
  const dir = pkgDirCo(r.id, v.active, it);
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
    if (!pkgDirCo(id, v, it) && !(await restorePkg(id, v))) {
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
async function xoaVersion(id, v) {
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
 *  have used a package two versions older than the one Khoa picked, with nothing shown on the cockpit. */
async function restoreActivePkgs() {
  const lay = [], thieu = [];
  for (const id of Object.keys(versions)) {
    const v = versions[id];
    if (!v || !v.active || v.active === 'src') continue;
    const it = (v.items || []).find(x => x.v === v.active);
    if (pkgDirCo(id, v.active, it)) continue;
    (await restorePkg(id, v.active) ? lay : thieu).push({ id, v: v.active });
  }
  return { lay, thieu };
}

// ── run schedule ─────────────────────────────────────────────────────────────
// The schedule used to be fixed in env REBUILD_AT for EVERY report. Now each report has its own schedule,
// editable on the cockpit; lost when the pod restarts (unless a durable DATA_DIR is set),
// it then falls back to schedule.json in the source, and only then to REBUILD_AT.
const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;
/** List of integers in [lo,hi], deduplicated, sorted ascending. Also accepts a single number (old versions wrote `dow: 1`). */
function soList(v, lo, hi) {
  const ra = (Array.isArray(v) ? v : [v]).map(Number)
    .filter((n) => Number.isInteger(n) && n >= lo && n <= hi);
  return [...new Set(ra)].sort((a, b) => a - b);
}
const FREQ = ['daily', 'weekly', 'monthly'];
const SCHED_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const MAX_DATES = 200;
/** Specific dates: only real calendar days ('2027-02-30' is dropped), deduplicated, sorted ascending, capped. */
function soNgayCuThe(v) {
  const ra = (Array.isArray(v) ? v : [v]).map((x) => String(x || '').trim()).filter((x) => {
    const m = SCHED_DATE_RE.exec(x);
    if (!m) return false;
    const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
    return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3];
  });
  return [...new Set(ra)].sort().slice(-MAX_DATES);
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
  const gio = (v, mac) => (TIME_RE.test(String(v || '')) ? v : mac);
  const nen = gio(s.time, ctx.REBUILD_AT);
  // Reading an old copy (only freq + time): the rule matching freq is enabled, the other two disabled.
  const cu = !s.daily && !s.weekly && !s.monthly && !s.dates;
  const freqCu = FREQ.indexOf(s.freq) >= 0 ? s.freq : 'daily';
  const batCu = (ten) => cu && s.enabled !== false && freqCu === ten;
  const luat = (ten, raw) => {
    const r = raw || {};
    const g = P_KY.times(r.times || []), t1 = gio(r.time, nen);
    return {
      enabled: cu ? batCu(ten) : r.enabled === true,
      time: g[0] || t1, times: g.length ? g : [t1],
    };
  };
  const d = luat('daily', s.daily);
  const w = luat('weekly', s.weekly);
  const m = luat('monthly', s.monthly);
  const dows = soList((s.weekly && s.weekly.dows !== undefined) ? s.weekly.dows
    : (s.dows !== undefined ? s.dows : s.dow), 1, 7);
  const doms = soList((s.monthly && s.monthly.doms !== undefined) ? s.monthly.doms
    : (s.doms !== undefined ? s.doms : s.dom), 1, 31);
  w.dows = dows.length ? dows : [1];
  m.doms = doms.length ? doms : [1];
  const sd = luat('dates', s.dates);
  sd.list = soNgayCuThe((s.dates && s.dates.list) || []);
  if (!sd.list.length) sd.enabled = false;
  // Old fields: taken from the first enabled rule; if none is enabled, treat as disabled.
  const dau = d.enabled ? 'daily' : w.enabled ? 'weekly' : m.enabled ? 'monthly' : '';
  const theo = dau === 'weekly' ? w : dau === 'monthly' ? m : d;
  return {
    enabled: !!dau || sd.enabled,
    daily: d, weekly: w, monthly: m, dates: sd,
    keep: P_KY.keepOf({ keep: s.keep, daily: d, weekly: w, monthly: m, dates: sd }), savedAt: Number(s.savedAt) || 0,
    freq: dau || 'daily',
    time: theo.time,
    dows: w.dows, doms: m.doms, dow: w.dows[0],
  };
}
function setSchedule(id, next) {
  const cur = scheduleOf(id);
  const gio = (v, mac) => (TIME_RE.test(String(v || '')) ? v : mac);
  // Also accept the old payload {freq, time, enabled} so an old UI build still open in
  // someone's browser does not corrupt the schedule.
  const cuP = !next.daily && !next.weekly && !next.monthly && !next.dates;
  const freqP = FREQ.indexOf(next.freq) >= 0 ? next.freq : 'daily';
  const lay = (ten, raw, macGio) => {
    if (cuP) {
      return { enabled: next.enabled !== false && freqP === ten, time: gio(next.time, macGio), times: [gio(next.time, macGio)] };
    }
    // An old page still open sends only `time`: it knows one run a day, and that is what it asks for.
    const r = raw || {}, g = P_KY.times(r.times || []), t1 = gio(r.time, macGio);
    return { enabled: r.enabled === true, time: g[0] || t1, times: g.length ? g : [t1] };
  };
  const d = lay('daily', next.daily, cur.daily.time);
  const w = lay('weekly', next.weekly, cur.weekly.time);
  const m = lay('monthly', next.monthly, cur.monthly.time);
  const dowsIn = cuP ? (next.dows !== undefined ? next.dows : next.dow) : (next.weekly || {}).dows;
  const domsIn = cuP ? (next.doms !== undefined ? next.doms : next.dom) : (next.monthly || {}).doms;
  const dows = soList(dowsIn, 1, 7);
  const doms = soList(domsIn, 1, 31);
  w.dows = dows.length ? dows : cur.weekly.dows;      // left empty → KEEP the old value, do not clear it
  m.doms = doms.length ? doms : cur.monthly.doms;
  // Specific dates. A payload without `dates` (an old UI still open somewhere) KEEPS the current rule.
  // Dates already in the past are dropped on save so the list does not grow forever.
  let sd;
  if (next.dates && typeof next.dates === 'object') {
    const homNay = ctx.vnDate();
    const list = soNgayCuThe(next.dates.list || []).filter((x) => x >= homNay);
    const g = P_KY.times(next.dates.times || []), t1 = gio(next.dates.time, cur.dates.time);
    sd = { enabled: next.dates.enabled === true && list.length > 0, time: g[0] || t1, times: g.length ? g : [t1], list };
  } else {
    sd = cur.dates;
  }
  const dau = d.enabled ? 'daily' : w.enabled ? 'weekly' : m.enabled ? 'monthly' : '';
  const theo = dau === 'weekly' ? w : dau === 'monthly' ? m : d;
  const giu = ['run', 'day'].includes(next.keep) ? next.keep : (sched[id] || {}).keep;
  sched[id] = {
    daily: d, weekly: w, monthly: m, dates: sd, ...(giu ? { keep: giu } : {}), savedAt: Date.now(),
    // copy for old builds to read:
    enabled: !!dau, freq: dau || 'daily', time: theo.time,
    dows: w.dows, doms: m.doms, dow: w.dows[0],
  };
  writeJson(schedFile(), sched);
  return scheduleOf(id);
}
/** Run times of today (or of the Vietnam day of `now`, already shifted) under the report's schedule. */
const slotsOn = (id, now) => P_KY.slots(scheduleOf(id), now ? now.getTime() : TZ.toLocal(Date.now(), P_KY.tzOf(specOf(id))));
/** The next run still ahead: { date, time }, or null when nothing is planned (at most 400 days ahead). */
function nextRun(id) {
  const s = scheduleOf(id), t0 = TZ.toLocal(Date.now(), P_KY.tzOf(specOf(id))), hhmm = new Date(t0).toISOString().slice(11, 16);
  if (!s.enabled) return null;
  for (let i = 0; i < 400; i++) {
    const t = t0 + i * 86400000, x = P_KY.slots(s, t).find((g) => i > 0 || g > hhmm);
    if (x) return { date: new Date(t).toISOString().slice(0, 10), time: x };
  }
  return null;
}

// ── access ───────────────────────────────────────────────────────────────────
// Three nested roles. Numbers for comparing, strings for display.
const BAC = { xem: 1, sua: 2, chu: 3 };
const TEN_VAI = { xem: 'Viewer', sua: 'Editor', chu: 'Report owner', admin: 'Admin' };
const mail = (x) => String(x || '').trim().toLowerCase();

function nhomList() {
  return Object.keys(nhoms).map((g) => Object.assign({ id: g }, nhoms[g]));
}
/** Groups in a set. Sets created before 30.11.2026 only have flat `items` — read as ONE
 *  unnamed group, so sets whose links were already sent keep working unchanged without manual fixes. */
function nhomCua(b) {
  if (b && Array.isArray(b.nhom) && b.nhom.length) {
    return b.nhom.map((g) => ({ ten: String((g && g.ten) || ''), items: ((g && g.items) || []).slice() }));
  }
  return [{ ten: '', items: ((b && b.items) || []).slice() }];
}
const phang = (gs) => gs.reduce((a, g) => a.concat(g.items), []);

/** Report sets, each filtered down to EXACTLY the reports this person may view. */
function boList(user) {
  return Object.keys(bos).map((id) => {
    const b = bos[id] || {};
    // Drop codes deleted from the app first, then filter by the viewer's access.
    const tat = nhomCua(b).map((g) => ({ ten: g.ten, items: g.items.filter((rid) => ctx.state[rid]) }));
    // A group with no reports this person can view is dropped entirely — leaving an empty
    // group heading only makes people think they lost reports.
    const xem = tat
      .map((g) => ({ ten: g.ten, items: g.items.filter((rid) => canView(user, rid)) }))
      .filter((g) => g.items.length);
    return {
      id, ten: b.ten || id, moTa: b.moTa || '', by: b.by || '', at: b.at || 0,
      nhom: xem, items: phang(xem),
      nhomAll: tat, itemsAll: phang(tat), soTat: phang(tat).length,
    };
  }).sort((a, b) => String(a.ten).localeCompare(String(b.ten), 'vi'));
}
/** One set, filtered by `user`'s access. Returns null when the set does not exist. */
function boGet(id, user) {
  if (!bos[id]) return null;
  return boList(user).filter((x) => x.id === id)[0] || null;
}
/** Whether an email belongs to this group. */
function trongNhom(g, e) {
  if (!g) return false;
  if (g.loai === 'quyTac') return !!g.duoi && mail(e).endsWith('@' + mail(g.duoi).replace(/^@/, ''));
  return (g.emails || []).some((x) => mail(x) === mail(e));
}
/** A report's access list. If it is not in the ledger yet, DERIVE it from the old acl.json —
 *  without writing it down, so it works right away with no data-migration step. */
function quyenCua(id) {
  if (Array.isArray(quyens[id])) return quyens[id];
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
function hetHan(g) { return !!(g && g.den) && String(g.den) < ctx.vnDate(); }
function tenDoiTuong(g) {
  if (!g) return '';
  if (g.kieu === 'all') return 'Everyone at ' + ORG_();
  if (g.kieu === 'nhom') return `group ${(nhoms[g.id] || {}).ten || g.id}`;
  return g.id;
}
/** Collect every grant row matching an email on a report. Returns the highest role WITH
 *  SOURCES — so the «View as» box can say why that person gets in, not
 *  just yes or no. Expired rows are still listed but do not count toward the role. */
function gomQuyen(email, id) {
  const e = mail(email);
  if (!e) return { vai: '', nguon: [] };
  const nguon = [];
  let cao = 0;
  for (const g of quyenCua(id)) {
    const b = BAC[g.vai] || 0;
    if (!b) continue;
    let qua = '';
    if (g.kieu === 'all') qua = 'Everyone at ' + ORG_();
    else if (g.kieu === 'nguoi' && mail(g.id) === e) qua = 'granted directly';
    else if (g.kieu === 'nhom' && trongNhom(nhoms[g.id], e)) qua = tenDoiTuong(g);
    if (!qua) continue;
    nguon.push({ qua, vai: g.vai, den: g.den || '', het: hetHan(g) });
    if (!hetHan(g) && b > cao) cao = b;
  }
  return { vai: cao === 3 ? 'chu' : cao === 2 ? 'sua' : cao === 1 ? 'xem' : '', nguon };
}
/** A person's highest role on a report: 'admin' | 'chu' | 'sua' | 'xem' | ''. */
function vaiTro(user, id) {
  if (ctx.isAdmin(user)) return 'admin';
  const vai = gomQuyen(user && user.email, id).vai;
  // Anonymous guest (DIXI_GUEST_USER — public page without sign-in) may ONLY view, whatever the access ledger
  // grants by mistake: one wrong click on «Everyone = Editor» must not turn the whole internet into editors.
  if (vai && ctx.isGuest && ctx.isGuest(user)) return 'xem';
  return vai;
}
const bacCua = (v) => (v === 'admin' ? 9 : BAC[v] || 0);
function canView(user, id) { return bacCua(vaiTro(user, id)) >= 1; }
function canEdit(user, id) { return bacCua(vaiTro(user, id)) >= 2; }
function canOwn(user, id) { return bacCua(vaiTro(user, id)) >= 3; }

/** Report owner = the person (or group) holding the unexpired «chu» role. There is no separate owner ledger:
 *  the owner LIVES IN the access table, so changing owner and granting access are the same action, and there is
 *  never a case of two places declaring two different owners. */
function chuCua(id) {
  const homNay = ctx.vnDate();
  return quyenCua(id)
    .filter((g) => g.vai === 'chu' && g.kieu !== 'all' && !(g.den && String(g.den) < homNay))
    .map((g) => ({ kieu: g.kieu, id: g.id, luc: g.luc || 0, boi: g.boi || '' }));
}
/** A newly created report with no owner gets its CREATOR as owner. «No owner» is a state
 *  nobody wants yet it would be the default — asking one more question at creation just gets clicked past,
 *  so preset it and allow changing, instead of forcing a choice. */
function datChuNeuTrong(id, email) {
  const e = mail(email);
  if (!id || !EMAIL_RE.test(e)) return false;
  if (chuCua(id).length) return false;
  const ds = quyenCua(id).map((g) => Object.assign({}, g));
  ds.push({ kieu: 'nguoi', id: e, vai: 'chu', den: '' });
  setQuyen(id, ds, e);
  ctx.note(id, `${e} is the report owner (creator)`);
  return true;
}
function visibleReports(user) { return ctx.REPORTS.filter(r => canView(user, r.preview ? r.id.replace(/-preview$/, '') : r.id)); }

/** Save a report's access list. Always keeps acl.json in sync so the backup export
 *  button and old builds can still read it. */
const NGAY_RE = /^\d{4}-\d{2}-\d{2}$/;
function setQuyen(id, ds, boi) {
  const truoc = quyenCua(id).map((g) => Object.assign({}, g));
  const cuTheo = {};
  for (const g of truoc) cuTheo[`${g.kieu}:${mail(g.id)}`] = g;
  const ra = [];
  const thay = new Set();
  for (const g of (ds || [])) {
    const kieu = ['nguoi', 'nhom', 'all'].includes(g && g.kieu) ? g.kieu : '';
    // «Everyone» may only VIEW: edit / owner must be granted to a named person or group.
    const vai = kieu === 'all' ? 'xem' : (BAC[g && g.vai] ? g.vai : 'xem');
    if (!kieu) continue;
    const gid = kieu === 'all' ? '' : String(g.id || '').trim();
    if (kieu === 'nguoi' && !EMAIL_RE.test(mail(gid))) continue;
    if (kieu === 'nhom' && !nhoms[gid]) continue;
    const khoa = `${kieu}:${mail(gid)}`;
    if (thay.has(khoa)) continue;
    thay.add(khoa);
    const den = NGAY_RE.test(String((g && g.den) || '')) ? String(g.den) : '';
    const cu = cuTheo[khoa];
    // Unchanged rows keep who granted / when; changed rows record the person who just edited.
    const khac = !cu || cu.vai !== vai || (cu.den || '') !== den;
    ra.push({
      kieu, id: kieu === 'nguoi' ? mail(gid) : gid, vai, den,
      boi: khac ? (mail(boi) || (cu && cu.boi) || '') : (cu.boi || ''),
      luc: khac ? Date.now() : (cu.luc || 0),
    });
  }
  quyens[id] = ra.slice(0, 200);
  writeJson(quyenFile(), quyens);
  acl[id] = {
    public: ra.some((g) => g.kieu === 'all'),
    viewers: ra.filter((g) => g.kieu === 'nguoi').map((g) => g.id),
  };
  writeJson(aclFile(), acl);
  return quyens[id];
}
/** Signature of a report's access ledger. The browser sends it back on save; a mismatch means
 *  someone else just edited it, and saving anyway would overwrite their changes. */
function dauQuyen(id) {
  const ds = quyenCua(id);
  const s = ds.map((g) => `${g.kieu}:${mail(g.id)}:${g.vai}:${g.den || ''}`).sort().join('|');
  let h = 0;
  for (let i = 0; i < s.length; i++) h = ((h << 5) - h + s.charCodeAt(i)) | 0;
  return `${ds.length}-${(h >>> 0).toString(36)}`;
}
/** Does this list leave anyone able to view — besides admins. Expired rows
 *  do not count: they let nobody in tomorrow. */
function conAiXem(ds) {
  return (ds || []).some((g) => g && ['all', 'nguoi', 'nhom'].includes(g.kieu)
    && !(g.den && String(g.den) < ctx.vnDate()));
}
/** Every report must keep at least one person who can manage it — otherwise nobody can edit access
 *  anymore. Expired rows do not count: counting them would orphan the report exactly on the expiry date. */
function conChuKhong(ds) {
  return (ds || []).some((g) => g.vai === 'chu' && (g.kieu === 'nguoi' || g.kieu === 'nhom') && !hetHan(g));
}
function setAcl(id, next, boi) {
  const viewers = Array.from(new Set((next.viewers || []).map(s => mail(s)).filter(s => EMAIL_RE.test(s)))).slice(0, 200);
  const giuChu = quyenCua(id).filter((g) => g.vai !== 'xem');
  return setQuyen(id, giuChu
    .concat(next.public ? [{ kieu: 'all', id: '', vai: 'xem' }] : [])
    .concat(viewers.map((e) => ({ kieu: 'nguoi', id: e, vai: 'xem' }))), boi);
}

// ── access change log ────────────────────────────────────────────────────────
// The access ledger only keeps the final state, so it cannot answer «who granted whom, and
// when». This ledger keeps a human-readable description sentence, plus before/after snapshots
// for the recent entries so they can still be checked when there is a dispute.

// ── who has ever opened the cockpit ──────────────────────────────────────────
/** Record that someone just opened the cockpit. Writes AT MOST ONCE PER DAY per person:
 *  this ledger syncs to the store, writing on every page open is a wasted network call each time. */
function thayNguoi(user) {
  const e = mail(user && user.email);
  if (!e) return null;
  const cu = daVao[e] || {};
  const ngay = ctx.vnDate();
  if (cu.ngay === ngay) return cu;
  daVao[e] = { ten: (user.name || cu.ten || ''), ngay, lan: Date.now(), docDen: cu.docDen || 0 };
  writeJson(daVaoFile(), daVao);
  return daVao[e];
}
const daTungVao = (e) => !!daVao[mail(e)];
/** Accepted email domains — per DIXI_EMAIL_DOMAINS (subdomains included). */
const DUOI_OK = new RegExp(EMAIL_OK_SRC);
const adminThemList = () => adminThem.slice();
/** List of people who have ever opened the cockpit — so the add-access box can suggest people, not
 *  just groups. The app has no staff directory, so this is the only source of names. */
function nguoiDaVaoList() {
  return Object.keys(daVao).map((e) => ({ email: e, ten: (daVao[e] || {}).ten || '' }))
    .sort((a, b) => a.email.localeCompare(b.email)).slice(0, 500);
}
/** Split a pasted batch of emails: returns a clean list plus skipped and duplicate counts, so the
 *  screen can say «valid 6 · skipped 1 · duplicate 0» instead of silently swallowing bad lines. */
function tachEmail(tho) {
  const manh = String(tho || '').split(/[\s,;]+/).filter(Boolean);
  const ok = []; const bo = []; let trung = 0;
  const thay = new Set();
  for (const x of manh) {
    const e = mail(x);
    if (!EMAIL_RE.test(e) || !DUOI_OK.test(e)) { bo.push(x.slice(0, 60)); continue; }
    if (thay.has(e)) { trung++; continue; }
    thay.add(e); ok.push(e);
  }
  return { ok: ok.slice(0, 2000), bo: bo.slice(0, 20), trung };
}
/** View as another person: you can only inspect reports YOU manage, so nobody can
 *  use this box to probe what other people can open outside their own scope. */
function nhuNguoi(user, email) {
  const e = mail(email);
  const laAdmin = (ctx.ADMINS || []).map(mail).includes(e);
  const ra = [];
  for (const r of ctx.REPORTS) {
    if (r.preview || !canOwn(user, r.id)) continue;
    const g = laAdmin ? { vai: 'admin', nguon: [{ qua: 'is an admin', vai: 'chu', den: '', het: false }] } : gomQuyen(e, r.id);
    const muc = { id: r.id, title: r.title, vai: g.vai, nguon: g.nguon };
    // Row-level security: which rows that person gets (null = all data), and the rules that give it.
    if (ctx.rls && ctx.rls.isOn(r.id)) {
      const sc = g.vai ? ctx.rls.scopeFor({ email: e }, r.id) : [];
      muc.rls = { scope: sc, text: ctx.rls.scopeText(sc, r.id), none: ctx.rls.isEmpty(sc), rules: ctx.rls.explain(e, r.id) };
    }
    ra.push(muc);
  }
  return { email: e, laAdmin, daVao: daTungVao(e), reports: ra };
}

// ── data for the cockpit page ────────────────────────────────────────────────
function snapshot(user) {
  const admin = ctx.isAdmin(user);
  thayNguoi(user);                                   // record the visit, at most once a day
  capMaThieu();                                      // newly added reports get a code right away
  const reports = visibleReports(user).map((r) => {
    const s = ctx.state[r.id] || {};
    const baseId = r.preview ? r.id.replace(/-preview$/, '') : r.id;
    const out = {
      id: r.id, ma: maCua(r.id), title: r.title, preview: r.preview || null, isPreview: !!r.preview,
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
      chu: canEdit(user, baseId) ? chuCua(baseId) : [],
      tag: tagCua(r.id),
      vai: vaiTro(user, baseId),
      canManage: canEdit(user, baseId),
      canOwn: canOwn(user, baseId),
    };
    out.vaiText = TEN_VAI[out.vai] || '';
    // Memory cap (08.12.2026): level in force, level set by an admin, app default — only admins see/change it.
    if (admin && !r.external) {
      out.heap = { mb: ctx.heapCua ? ctx.heapCua(r.id) : 0, dat: Number(heaps[r.id]) || 0,
        goi: Number(r.heapMb) || 0, macDinh: ctx.HEAP_MB || 0, tran: ctx.HEAP_TRAN || 0 };
    }
    // Differences after a refresh that nobody has looked at (reportchecks.js): for the people who can do something about them.
    if (out.canManage && !r.preview && !r.external && ctx.sources && !(ctx.rls && ctx.rls.isOn(baseId) && ctx.rls.scopeFor(user, baseId))) { try { out.look = ctx.sources.issues(r.id).map((i) => i.title); } catch { /* no book yet */ } }
    if (out.canManage) {
      out.log = (s.log || []).join('\n');
      out.versions = (r.preview || r.external) ? null : versionList(r);
      out.quyen = r.preview ? null : quyenCua(baseId);
      out.rls = !r.preview && !!(ctx.rls && ctx.rls.isOn(baseId));
      out.quyenV = r.preview ? '' : dauQuyen(baseId);
      out.sched = (r.preview || r.external) ? null : scheduleOf(r.id);
      out.live = (ctx.live && !r.external) ? ctx.live.info(r.id) : null;   // { ttl, at, ms, count, error } when the package has direct queries
      out.slots = out.sched ? ctx.lichHomNay(r.id) : [];        // today's runs: [{ time, st, next }]
      out.next = out.sched ? nextRun(r.id) : null;
      const z = P_KY.tzOf(out.sched ? specOf(r.id) : null);
      if (z !== TZ.APP) out.tzName = TZ.name(z);
      out.backfill = r.external ? null : ctx.backfill.info(r.id);
      out.coSo = !!(specOf(r.id) || {}).log;
      out.old = r.external ? [] : dsBanCu(r.id);                // versions of past dates replaced in the last 30 days
    }
    return out;
  });
  return {
    me: { email: user.email, name: hoSoCua(user.email).name || user.name || user.email, ssoName: user.name || '',
      isAdmin: admin, isGuest: !!(ctx.isGuest && ctx.isGuest(user)),
      profile: { name: hoSoCua(user.email).name || '', start: hoSoCua(user.email).start || '' } },
    env: {
      rebuildAt: ctx.REBUILD_AT, maxPeriods: MAX_PERIODS, ephemeral: EPHEMERAL, today: ctx.vnDate(),
      connBy: String(process.env.DIXI_CONNECTIONS_BY || 'editors').trim().toLowerCase(),   // who may add connections (connectors.js)
      loai: loaiBo,
      // Number of builds in flight and memory reserved — so the cockpit page can say why a
      // report is waiting instead of leaving people to guess.
      dangDung: ctx.dangDung ? ctx.dangDung() : null,
      // One run at a time, for the «Builds in flight» table on the Usage page. Everyone can see it — the
      // «building» strip at the top is already shown to everyone; the Stop button is where access is checked.
      // Non-admins only see build runs of reports they can view, and do not see who clicked.
      dsDung: (ctx.dsDung ? ctx.dsDung() : [])
        .filter((j) => admin || canView(user, String(j.id).replace(/-preview$/, '')))
        .map((j) => (admin || canEdit(user, String(j.id).replace(/-preview$/, '')) ? j : Object.assign({}, j, { by: '' }))),
      // With an external store, builds and configuration survive every deployment — no more
      // reason to stick a "temporary disk" warning on four tabs as before.
      luuBen: !EPHEMERAL || !!(ctx.storeOn && ctx.storeOn()),
      admins: admin ? ctx.ADMINS.slice() : undefined,      // only admins see the admin list
      adminThem: admin ? adminThem.slice() : undefined,    // people added through the UI
      duoiOk: DOMAIN_TEN,
      share: process.env.DIXI_SHARE !== '0',   // share links /s/ (sharelinks.js)
      tools: ctx.tools ? ctx.tools(user) : {},  // Data entry menu item (datasets.js), builder, catalog
      healthN: admin && ctx.healthCount ? ctx.healthCount() : 0,   // menu badge on System → Health
      ver: phienBan(),
      ext: admin ? { cards: extensions.settingsCards(), info: extensions.info() } : undefined,   // installed extensions: Settings cards, About card, banner
      update: admin ? banCapNhat() : null,                           // a newer Dixi version is published (admins only)
      dataDir: admin ? DATA : undefined,
      vaiTen: TEN_VAI,
    },
    // Code lookup for EVERY report: the Groups page and the Opens page print codes by id and do not
    // have the report entries at hand. Sent to admins only — only they open those two pages anyway.
    maMap: admin ? Object.fromEntries(ctx.REPORTS.map((r) => [r.id, maCua(r.id)])) : undefined,
    // Suggestions for the add-access box: people who have opened the cockpit before. Sent only to people
    // who manage some report — regular viewers do not need a list of colleagues.
    nguoiDaVao: reports.some((r) => r.canOwn) ? nguoiDaVaoList() : [],
    trash: (donRac(), racCua(user)),
    // Unread access-change notices, only the ones that mention the current viewer.
    // Anyone who manages some report needs to see the group list to grant access.
    nhoms: reports.some((r) => r.canOwn) ? nhomList().map((g) => ({
      id: g.id, ten: g.ten, moTa: g.moTa || '', loai: g.loai, duoi: g.duoi || '',
      so: g.loai === 'quyTac' ? null : (g.emails || []).length,
      // Rule-based groups do not keep a member list, so count by who HAS EVER opened the cockpit.
      soVao: Object.keys(daVao).filter((e) => trongNhom(g, e)).length,
      // Emails granted but never signed in: either a typo, or that person has not come in yet.
      chuaVao: g.loai === 'quyTac' ? [] : (g.emails || []).filter((e) => !daTungVao(e)),
      emails: admin ? (g.emails || []) : undefined,
      dungO: ctx.REPORTS.filter((r) => quyenCua(r.id).some((x) => x.kieu === 'nhom' && x.id === g.id)).map((r) => r.id),
    })) : [],
    // Report sets. Regular users only see sets that still hold at least one report they can open;
    // admins also see empty sets, otherwise removing every report makes the set vanish
    // from the menu with no way left to fix it.
    bos: boList(user)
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
function doRam() {
  const out = { rssMb: Math.round(process.memoryUsage().rss / 1048576) };
  const doc = (f) => Number(String(fs.readFileSync(f, 'utf8')).trim());
  try {
    out.cgroupDungMb = Math.round(doc('/sys/fs/cgroup/memory/memory.usage_in_bytes') / 1048576);
    const lim = doc('/sys/fs/cgroup/memory/memory.limit_in_bytes');
    out.cgroupTranMb = lim > 1e15 ? null : Math.round(lim / 1048576);          // huge number = no cap set
  } catch (e) {
    try {
      out.cgroupDungMb = Math.round(doc(CG + '/memory.current') / 1048576);
      const lim = String(fs.readFileSync(CG + '/memory.max', 'utf8')).trim();   // «max» = no cap set
      out.cgroupTranMb = lim === 'max' ? null : Math.round(Number(lim) / 1048576);
    }
    catch (e2) { out.cgroup = 'unreadable'; }
  }
  return out;
}
/** Pod resources for the monitoring page. cgroup is the number the PLATFORM uses to kill the app; `rss` is only
 *  the main process so it is always smaller. Reads both cgroup v2 and v1 since we do not know which one the
 *  platform runs, and each keeps its numbers in different files. A missing file returns null, NEVER throws: a
 *  monitoring page must not be allowed to kill the app. */
function doTaiNguyen() {
  const so = (f) => Number(String(fs.readFileSync(f, 'utf8')).trim());
  const thu = (fn, md) => {
    try { const v = fn(); return (v === undefined || v === null || Number.isNaN(v)) ? md : v; }
    catch (e) { return md; }
  };
  const MB = (n) => (n === null || n === undefined ? null : Math.round(n / 1048576));
  const truong = (tep, k) => thu(() => {
    const m = String(fs.readFileSync(tep, 'utf8')).match(new RegExp('^' + k + ' (\\d+)', 'm'));
    return m ? Number(m[1]) : null;
  }, null);
  const mem = process.memoryUsage();
  const ra = { luc: Date.now(), rssMb: MB(mem.rss), heapMb: MB(mem.heapUsed) };

  ra.dungMb = thu(() => MB(so(CG + '/memory.current')),
                  thu(() => MB(so('/sys/fs/cgroup/memory/memory.usage_in_bytes')), null));
  const tran = thu(() => so(CG + '/memory.max'),
                   thu(() => so('/sys/fs/cgroup/memory/memory.limit_in_bytes'), null));
  ra.tranMb = (!tran || tran > 1e15) ? null : MB(tran);      // huge number = no cap set
  ra.dinhMb = thu(() => MB(so(CG + '/memory.peak')),
                  thu(() => MB(so('/sys/fs/cgroup/memory/memory.max_usage_in_bytes')), null));
  // The most valuable question on this page: HAS IT HIT THE CAP. cgroup v2 keeps it in `memory.events`,
  // v1 only has `failcnt`. Non-zero means the pod was at some point forced to reclaim memory — not dead, but close.
  ra.chamTran = thu(() => truong(CG + '/memory.events', 'max'),
                    thu(() => so('/sys/fs/cgroup/memory/memory.failcnt'), null));
  ra.biGiet = truong(CG + '/memory.events', 'oom_kill');
  // CPU: the app has only 1 CPU, so "peak CPU" does NOT show as a high percentage — the percentage hits
  // the ceiling and stays there. The real signal is being throttled.
  ra.cpu = {
    soLanBiBop: thu(() => truong(CG + '/cpu.stat', 'nr_throttled'),
                    thu(() => truong('/sys/fs/cgroup/cpu/cpu.stat', 'nr_throttled'), null)),
    bopMs: thu(() => { const u = truong(CG + '/cpu.stat', 'throttled_usec'); return u === null ? null : Math.round(u / 1000); },
               thu(() => { const n = truong('/sys/fs/cgroup/cpu/cpu.stat', 'throttled_time'); return n === null ? null : Math.round(n / 1e6); }, null)),
    dungMs: thu(() => { const u = truong(CG + '/cpu.stat', 'usage_usec'); return u === null ? null : Math.round(u / 1000); }, null),
  };
  // This platform (measured 01.12.2026) allows reading `memory.current` and `memory.max` but NOT
  // `memory.events`, `memory.peak`, `cpu.stat` — i.e. the two most valuable numbers (has it hit the cap,
  // is the CPU throttled) cannot be had from the kernel. Record WHAT IS READABLE so the page can say plainly
  // "not readable" instead of showing a dash that viewers take for zero.
  ra.docDuoc = {};
  ['memory.current', 'memory.max', 'memory.peak', 'memory.events', 'cpu.stat', 'cpu.max',
   'memory/memory.usage_in_bytes', 'memory/memory.limit_in_bytes', 'memory/memory.max_usage_in_bytes',
   'memory/memory.failcnt', 'cpu/cpu.stat'].forEach((f) => {
    ra.docDuoc[f] = thu(() => { fs.readFileSync((f.includes('/') ? '/sys/fs/cgroup/' : CG + '/') + f, 'utf8'); return true; }, false);
  });
  return ra;
}

// Background sampling: opening the page must show the TREND, and a peak that happens between two page
// opens is not lost. 20 seconds × 180 samples = one hour, a few dozen KB.
const MAU = [];
function layMau() {
  try {
    const m = doTaiNguyen();
    const d = ctx.dangDung ? ctx.dangDung() : {};
    MAU.push({ luc: m.luc, dungMb: m.dungMb, rssMb: m.rssMb,
               soBuild: d.so || 0, datChoMb: d.mb || 0, bopMs: m.cpu.bopMs });
    if (MAU.length > 180) MAU.shift();
  } catch (e) { /* measurement failed: drop this sample, nothing else */ }
}
layMau();
const _dongHo = setInterval(layMau, 20000);
if (_dongHo && _dongHo.unref) _dongHo.unref();

/** How much space the kept builds take — they live in WORK, i.e. RAM if WORK is on tmpfs. */
function doKho() {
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
function phienBan() { return require('./version.js').version(); }
// ── Extension hooks (extensions.js, docs/extensions.md) ────────────────────────────────────────────────────
// Open default = no restriction: with no extension loaded `tuChoi` always answers '' and nothing here changes behaviour.
/** People who may change reports: admins + every person with edit / owner rights on at least one report. */
function nguoiSua() {
  const ai = new Set();
  (ctx.ADMINS || []).forEach((e) => ai.add(mail(e)));
  adminThem.forEach((e) => ai.add(mail(e)));
  const bc = ctx.REPORTS.filter((r) => !r.preview);
  const ung = new Set(Object.keys(daVao));
  Object.keys(quyens).forEach((id) => (quyens[id] || []).forEach((g) => { if (g.kieu === 'nguoi' && g.id) ung.add(mail(g.id)); }));
  ung.forEach((e) => {
    if (!e || ai.has(e) || !e.includes('@')) return;
    if (bc.some((r) => { const v = gomQuyen(e, r.id).vai; return v === 'sua' || v === 'chu'; })) ai.add(e);
  });
  return [...ai].filter((e) => e && e.includes('@'));
}
const laBaoCaoMau = (id) => /^sample-/.test(String(id || ''));
/** The refusal message of an extension hook (beforeCreateReport / beforeGrantEdit), or '' when it is allowed. The context
 *  carries what a limit needs: published reports (not previews or samples) and the people who can edit today. */
function tuChoi(hook, extra) {
  if (!extensions.has(hook)) return '';
  const reports = ctx.REPORTS.filter((r) => !r.preview && !laBaoCaoMau(r.id)).map((r) => r.id);
  return extensions.refusal(hook, Object.assign({ reports, editors: nguoiSua() }, extra));
}
// ── «A new version is available» (15.12.2026) ─────────────────────────────────────────────────────────────
// Self-hosted installs stay on the version they installed, keeping any hole a later version fixed. Once a day the server
// reads a small public file (DIXI_UPDATE_URL, default https://usedixi.com/version.json: { version, released, notes, url })
// and admins see a notice when it is newer. Sends nothing about the install (a plain GET). DIXI_UPDATE_CHECK=0 turns it off
// (servers without internet simply never see the notice).
let banMoi = null, banMoiLuc = 0;
const soBan = (v) => String(v || '').split('.').map((x) => parseInt(x, 10) || 0);
function moiHon(a, b) { const x = soBan(a), y = soBan(b); for (let i = 0; i < 3; i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); } return false; }
function kiemBanMoi() {
  if (process.env.DIXI_UPDATE_CHECK === '0' || Date.now() - banMoiLuc < 24 * 3600000) return;
  banMoiLuc = Date.now();
  const url = process.env.DIXI_UPDATE_URL || 'https://usedixi.com/version.json';
  const ac = new AbortController(); const han = setTimeout(() => ac.abort(), 10000);
  fetch(url, { signal: ac.signal, headers: { accept: 'application/json' } }).then((r) => (r.ok ? r.json() : null)).then((j) => {
    if (j && /^\d+\.\d+\.\d+/.test(String(j.version || ''))) {
      banMoi = { version: String(j.version).slice(0, 20), released: String(j.released || '').slice(0, 10), notes: String(j.notes || '').slice(0, 600), url: String(j.url || '').slice(0, 300) };
    }
  }).catch(() => { /* offline install: no notice */ }).finally(() => clearTimeout(han));
}
function banCapNhat() {
  kiemBanMoi();
  const cur = phienBan().version;
  return banMoi && cur && moiHon(banMoi.version, cur) ? Object.assign({ current: cur }, banMoi) : null;
}
// ── Getting started: sample reports (15.12.2026) ─────────────────────────────────────────────────────────────
// One click gives a fresh install something real to look at: three finished demo reports, one refreshable report
// (a code package with generated data — refresh, schedule, e-mail, Excel all work on it) and a sample table for
// Explore. Fictional company («Harbor Lane Market»). Ids start with «sample-», so they are easy to spot and delete.
async function caiGoiMau(id, title, files, by) {
  const loi = ctx.checkPackage(files);
  if (loi) throw new Error(loi);
  const v = registerVersion(id, files, { by, specVersion: 'sample-1', note: 'Sample report' });
  const dir = pkgDirFor(id, v);
  if (!ctx.addAppReport(id, title, dir, 0)) throw new Error('Could not add the sample report.');
  await datVaoSoBaoCao({ id, title, version: v, heapMb: 0 });
  datChuNeuTrong(id, by);
  const e = await activateVersion(id, v);
  if (e) throw new Error(e);
  ctx.enqueue(id, { by });
}
function dongMau() {
  // 2 years × 12 months × 9 stores × 3 categories, deterministic: same numbers on every install.
  let seed = 20261215; const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  const ch = [['North', 'Riverside'], ['North', 'Old Town'], ['North', 'Hillcrest'], ['Central', 'Midtown'], ['Central', 'Market Sq.'], ['Central', 'Lakeside'], ['South', 'Bayfront'], ['South', 'Southpoint'], ['South', 'Seaview']];
  const ra = [];
  for (const nam of [2025, 2026]) for (let m = 1; m <= 12; m++) for (const [mien, ten] of ch) for (const [cat, base] of [['Fresh', 21000], ['Grocery', 34000], ['Household', 12000]]) {
    const rev = Math.round(base * (0.8 + rnd() * 0.4) * (nam === 2026 ? 1.06 : 1));
    ra.push([`${nam}-${String(m).padStart(2, '0')}-01`, mien, 'Harbor Lane ' + ten, cat, rev, Math.round(rev / (18 + rnd() * 8)), Math.round(rev * (0.005 + rnd() * 0.02))]);
  }
  return ra;
}

function api(req, res, url, user) {
  const admin = ctx.isAdmin(user);
  const json = (code, obj) => { res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); res.end(JSON.stringify(obj)); };
  const p = url.pathname;

  if (req.method === 'GET' && p === '/_cockpit') { json(200, snapshot(user)); return true; }

  if (req.method === 'POST' && p === '/_samples/install') {
    if (!admin) { json(403, { error: 'Only admins can load sample reports.' }); return true; }
    (async () => {
      const goc = path.join(ctx.ROOT, 'samples');
      const them = [], bo = [];
      let man = [];
      try { man = JSON.parse(fs.readFileSync(path.join(goc, 'static', 'manifest.json'), 'utf8')); } catch (e) { /* none in this image */ }
      for (const m of man) {
        const id = 'sample-' + String(m.id).replace(/[^a-z0-9-]/g, '');
        const tep = path.join(goc, 'static', `${m.id}.html`);
        if (ctx.state[id] || trongRac(id) || !fs.existsSync(tep)) continue;
        if (tuChoi('beforeCreateReport', { id, title: String(m.title || id), user: user.email, source: 'sample' })) { bo.push(id); continue; }
        setExternal(external.filter((e) => e.id !== id).concat([{ id, title: String(m.title || id), note: 'Sample report with fictional data. It can be deleted at any time.' }]));
        if (ctx.addExternal) ctx.addExternal(id, String(m.title || id));
        datChuNeuTrong(id, user.email);
        const tam = path.join(ctx.WORK, id, 'sample-upload.html');
        fs.mkdirSync(path.dirname(tam), { recursive: true });
        fs.copyFileSync(tep, tam);
        savePeriod(id, ctx.vnDate(), tam, 'sample');
        them.push(id);
      }
      const pk = path.join(goc, 'sales-package'), idp = 'sample-sales';
      if (fs.existsSync(path.join(pk, 'spec.json')) && !ctx.state[idp] && !trongRac(idp) && tuChoi('beforeCreateReport', { id: idp, title: 'Sample sales', user: user.email, source: 'sample' })) bo.push(idp);
      else if (fs.existsSync(path.join(pk, 'spec.json')) && !ctx.state[idp] && !trongRac(idp)) {
        {
          const spec = JSON.parse(fs.readFileSync(path.join(pk, 'spec.json'), 'utf8'));
          delete spec.rls;
          Object.assign(spec, { title: 'Harbor Lane — Sales by region (sample)', version: 'sample-1' });
          const files = [{ path: 'spec.json', content: JSON.stringify(spec, null, 1) }];
          (function di(rel) {
            for (const d of fs.readdirSync(path.join(pk, rel), { withFileTypes: true })) {
              const r = rel ? `${rel}/${d.name}` : d.name;
              if (d.isDirectory()) di(r);
              else if (r !== 'spec.json') files.push({ path: r, content: fs.readFileSync(path.join(pk, r), 'utf8') });
            }
          })('');
          await caiGoiMau(idp, spec.title, files, user.email);
          them.push(idp);
        }
      }
      let bang = false;
      if (ctx.taoBangMau) {
        try {
          bang = ctx.taoBangMau('sample_sales', 'Sample sales (Harbor Lane)', [
            { name: 'month', type: 'DATE' }, { name: 'region', type: 'STRING' }, { name: 'store', type: 'STRING' }, { name: 'category', type: 'STRING' },
            { name: 'revenue', type: 'NUMBER' }, { name: 'orders', type: 'INTEGER' }, { name: 'shrinkage', type: 'NUMBER' }], dongMau(), user.email);
        } catch (e) { console.log(`[samples] sample table: ${e.message}`); }
      }
      console.log(`[samples] ${user.email} loaded: ${them.join(', ') || 'nothing new'}${bang ? ' + sample_sales table' : ''}`);
      json(200, { ok: true, added: them, table: bang, skipped: bo,
        message: them.length || bang ? `Added ${them.length} sample report${them.length === 1 ? '' : 's'}${bang ? ' and a sample table for Explore' : ''}.` + (bo.length ? ` ${bo.length} skipped: the limit on reports is reached.` : '')
          : 'The sample reports are already loaded.' });
    })().catch((e) => json(500, { error: String((e && e.message) || e) }));
    return true;
  }

  // Trash: restore a deleted report exactly as it was, or erase it for good (admins only).
  if (req.method === 'POST' && p === '/_trash') {
    readBody(req).then(async (b) => {
      if (!b) return json(400, { error: 'Invalid body.' });
      const id = String(b.id || '').toLowerCase();
      const muc = trash.find((x) => x.id === id);
      if (!muc) return json(404, { error: 'This item is not in Trash.' });
      const laChu = (muc.chu || []).map(mail).includes(mail(user.email));
      if (b.action === 'purge') {
        if (!ctx.isAdmin(user)) return json(403, { error: 'Only admins can delete items permanently.' });
        try { fs.rmSync(trashDir(id), { recursive: true, force: true }); } catch (e) { /* ignore */ }
        setTrash(trash.filter((x) => x.id !== id));
        console.log(`[cockpit] ${user.email} erased ${id} from Trash for good`);
        return json(200, { ok: true, message: `${muc.title} was permanently deleted.` });
      }
      if (b.action !== 'restore') return json(400, { error: 'Unknown action.' });
      if (!ctx.isAdmin(user) && !laChu) return json(403, { error: 'Only the report owner or an admin can restore this report.' });
      if (ctx.state[id]) return json(409, { error: `Code ${id.toUpperCase()} is in use by another report.` });
      const tu = trashDir(id), den = path.join(ctx.WORK, id);
      try {
        if (fs.existsSync(tu)) {
          fs.rmSync(den, { recursive: true, force: true });
          try { fs.renameSync(tu, den); } catch (e) { fs.cpSync(tu, den, { recursive: true }); fs.rmSync(tu, { recursive: true, force: true }); }
        }
      } catch (e) { return json(500, { error: `Could not restore the files: ${e.message}` }); }
      if (muc.kieu === 'tuKho') {
        await datVaoSoBaoCao(muc.entry);
        const ok = ctx.themTuKho ? await ctx.themTuKho(muc.entry) : false;
        if (!ok) return json(500, { error: 'The files were restored, but the report package could not be loaded. Try again.' });
      } else {
        const xa = await soTrenKho('external.json');
        setExternal((xa || external).filter((e) => e && e.id !== id).concat([muc.entry]));
        if (ctx.addExternal) ctx.addExternal(id, muc.entry.title || muc.title);
      }
      if (ctx.state[id] && muc.activePeriod) ctx.state[id].activePeriod = muc.activePeriod;
      setTrash(trash.filter((x) => x.id !== id));
      ctx.note(id, `${user.email} restored the report from Trash`);
      console.log(`[cockpit] ${user.email} restored ${id} from Trash`);
      json(200, { ok: true, id, message: `${muc.title} restored.` });
    }).catch((e) => json(500, { error: String((e && e.message) || e) }));
    return true;
  }

  // Data model of ONE period: dataset names, columns, row counts, the source. For people who can edit the report — the only
  // ones who can open its drawer. (VIEW access was enough until 19.12.2026, although no viewer had a screen that used it.)
  if (req.method === 'GET' && p === '/_datamodel') {
    const id = String(url.searchParams.get('id') || '');
    const ky = String(url.searchParams.get('period') || '');
    if (!ctx.state[id]) { json(404, { error: 'No report with that code.' }); return true; }
    if (!canEdit(user, id.replace(/-preview$/, ''))) { json(403, { error: 'You need edit access on this report.' }); return true; }
    // Row-level security: the model holds full row counts and sample rows — only people who see all data get it.
    if (ctx.rls && ctx.rls.isOn(id) && ctx.rls.scopeFor(user, id)) {
      json(200, { id, ky, model: null, coKy: [], note: 'This report uses row-level security: the data model is shown only to people who can see all data.' });
      return true;
    }
    json(200, { id, ky, model: modelCua(id, ky), coKy: modelCoKy(id) });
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
      const name = sachTen(b.name).replace(/\s+/g, ' ').slice(0, 60);
      const start = TRANG_DAU.includes(b.start) ? b.start : '';
      if (!name && !start) delete hoSo[e]; else hoSo[e] = { name, start, luc: Date.now() };
      writeJson(hoSoFile(), hoSo);
      json(200, { ok: true, profile: hoSo[e] || {}, message: 'Account saved.' });
    });
    return true;
  }

  if (req.method === 'POST' && p === '/_kinds') {
    if (!ctx.isAdmin(user)) { json(403, { error: 'Only admins can edit the kind list.' }); return true; }
    readBody(req).then((b) => {
      if (!b) { json(400, { error: 'Invalid body.' }); return; }
      const ten = String(b.ten || '').trim();
      const lid = String(b.id || b.ch || '').trim() || slugLoai(ten);
      if (!ten) {
        if (LOAI_MAC_DINH[lid]) { json(422, { error: `Kind “${LOAI_MAC_DINH[lid]}” ships with the app and cannot be deleted.` }); return; }
        const dang = dungLoai(lid);
        if (dang.length && !b.cuXoa) {
          json(409, { error: `${dang.length} report(s) use this kind (${dang.slice(0, 6).join(', ')}). `
            + 'Deleting the kind removes it from these reports. Codes and links do not change.', dang });
          return;
        }
      }
      const loi = datLoai(lid, ten);
      if (loi) { json(422, { error: loi }); return; }
      if (ctx.store && ctx.store.putBook) {
        try { ctx.store.putBook('kinds.json', loaiBo); ctx.store.putBook('tags.json', tagBo); } catch (e) { /* ignore */ }
      }
      console.log(`[cockpit] ${user.email} ${ten ? `set kind ${lid} = ${ten}` : `deleted kind ${lid}`}`);
      json(200, { ok: true, loai: loaiBo, message: ten ? `Kind “${ten}” saved.` : 'Kind deleted.' });
    }).catch((e) => json(500, { error: String((e && e.message) || e) }));
    return true;
  }

  // Tag a report. Does NOT touch the display code or the technical key.
  if (req.method === 'POST' && p === '/_tag') {
    readBody(req).then((b) => {
      if (!b) { json(400, { error: 'Invalid body.' }); return; }
      const id = String(b.id || '');
      if (!ctx.state[id]) { json(404, { error: 'No such report.' }); return; }
      if (!canEdit(user, idGoc(id))) { json(403, { error: 'You need edit access on this report.' }); return; }
      const loi = datTag(id, b.loai);
      if (loi) { json(422, { error: loi }); return; }
      if (ctx.store && ctx.store.putBook) { try { ctx.store.putBook('tags.json', tagBo); } catch (e) { /* ignore */ } }
      const ten = loaiBo[tagCua(id)] || '';
      ctx.note(id, `${user.email} set tag: ${ten || '(tag removed)'}`);
      json(200, { ok: true, id, tag: tagCua(id), message: ten ? `${maCua(id)} → ${ten}.` : `${maCua(id)}: kind removed.` });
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
      if (!EMAIL_RE.test(em) || !DUOI_OK.test(em)) { json(422, { error: `A valid email at ${DOMAIN_TEN} is required.` }); return; }
      const noChu = tuChoi('beforeGrantEdit', { reportId: id, user: user.email, emails: [em], domainRule: false });
      if (noChu) { json(402, { error: noChu }); return; }
      // If this person already has another role (view/edit), PROMOTE them to owner rather than adding a second row.
      const ds = quyenCua(id).map((g) => Object.assign({}, g))
        .filter((g) => !(g.kieu === 'nguoi' && g.id === em));
      ds.push({ kieu: 'nguoi', id: em, vai: 'chu', den: '' });
      setQuyen(id, ds, user.email);
      ctx.note(id, `${user.email} made ${em} the report owner`);
      json(200, { ok: true, id, chu: chuCua(id), message: `${em.split('@')[0]} is now the owner of report ${String(id).toUpperCase()}.` });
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
    moDuLieu(id, (pendingPkg[id] || {}).v).then((w) => json(200, Object.assign(publishPlan(id), w ? { rls: w, mayOpen: canOwn(user, id) } : {})))
      .catch((e) => json(500, { error: e.message }));
    return true;
  }
  // The same question before going back to another version of the code.
  if (req.method === 'GET' && p === '/_version_plan') {
    const id = String(url.searchParams.get('id') || '');
    if (!ctx.state[id]) { json(404, { error: 'No such report.' }); return true; }
    if (!canEdit(user, id)) { json(403, { error: 'You need edit access on this report.' }); return true; }
    moDuLieu(id, String(url.searchParams.get('v') || '')).then((w) => json(200, { rls: w, mayOpen: canOwn(user, id) })).catch((e) => json(500, { error: e.message }));
    return true;
  }
  if (req.method === 'POST' && p === '/_rebuild') {
    const id = String(url.searchParams.get('id') || '');
    readBody(req).then((b0) => {
      const b = b0 || {};
      if (!ctx.state[id]) return json(404, { error: 'No such report.' });
      if (!canEdit(user, id)) return json(403, { error: 'You need edit access on this report.' });
      if (b.run_date && !DATE_RE.test(String(b.run_date))) return json(422, { error: 'Data period must be YYYY-MM-DD.' });
      const kh = refreshPlan(user, id, String(b.run_date || '')), rd = kh.period;
      if (!kh.allowed) return json(/owner/.test(kh.why) ? 403 : 422, { error: kh.why });
      if (hasPeriod(id, rd) && !b.overwrite) return json(409, { error: `Period ${rd} already exists. Select "Overwrite" to refresh it again.` });
      const ok = ctx.enqueue(id, { runDate: rd, by: user.email, giu: kh.applies && kh.past && kh.replaces ? { by: user.email, reason: String(b.reason || '') } : null });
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
      const bam = require('crypto').createHash('sha256').update(html).digest('hex');
      if (sha && bam !== sha) {
        fs.rmSync(partFile, { force: true });
        return json(422, { error: `The file was corrupted during upload and was discarded. Upload it again. (server: ${bam.slice(0, 12)}…, local: ${sha.slice(0, 12)}…)` });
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
        mm.sha256 = bam;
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
          const m = datamodel.quetHtml(html.toString('utf8'));
          if (m) {
            m.tep[0].tep = `${id}-${period}.html`;
            m.tep[0].bytes = html.length;
            m.tep[0].mb = Math.round(html.length / 1048576 * 10) / 10;
            luuModel(id, period, m);
            ctx.note(id, `data model scan of uploaded file: ${(m.khoi || []).length} data blocks, ${Date.now() - t0m} ms`);
          }
        } else {
          ctx.note(id, `data model not scanned: file is ${Math.round(html.length / 1048576)} MB, over the 48 MB limit`);
        }
      } catch (e) { ctx.note(id, `could not scan the data model of the uploaded file: ${e.message}`); }
      if (ctx.store && ctx.store.putPeriod) ctx.store.putPeriod(id, period, periodPath(id, period));
      json(200, {
        ok: true, period, bytes: html.length, sha256: bam,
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
    const maTrung = maDangDung(id);
    if (maTrung && !ctx.state[id]) { json(409, { error: `Code ${id.toUpperCase()} is already used by report ${maTrung}.` }); return true; }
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

      let goi;
      try {
        const raw = require('zlib').gunzipSync(fs.readFileSync(partFile), { maxOutputLength: UPLOAD_MAX_RAW });
        const bam = require('crypto').createHash('sha256').update(raw).digest('hex');
        if (sha && bam !== sha) { fs.rmSync(partFile, { force: true }); return json(422, { error: 'The package was corrupted during upload. Upload it again.' }); }
        goi = JSON.parse(raw.toString('utf8'));
      } catch (e) {
        fs.rmSync(partFile, { force: true });
        return json(422, { error: `Could not read package: ${e.message}` });
      }
      fs.rmSync(partFile, { force: true });

      const files = Array.isArray(goi.files) ? goi.files : null;
      if (!files) return json(422, { error: 'Package has no file list.' });
      // Blocked on the SERVER, not just on the button: a greyed-out button only stops regular users, while
      // this route can be called directly. Without a description the package is not recorded and nothing is built.
      const moTa = String(goi.note || '').trim();
      if (moTa.length < 5) return json(422, { error: 'Describe what changed (at least 5 characters).' });
      const kq = nhanGoi(id, files, { by: user.email, title: goi.title, note: moTa, heapMb: goi.heapMb });
      if (kq.error) return json(422, { error: kq.error });
      json(200, Object.assign({ ok: true }, kq, {
        message: `Package received (${kq.files} files). Review the preview when it is complete, then click Publish.`,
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
      const moRa = pendingPkg[id] ? await moDuLieu(id, pendingPkg[id].v) : null;
      if (chanMoDuLieu(moRa, b, user, id, json)) return;
      // A join whose key repeats on both sides counts rows more than once (sources.js): someone has to say it is intended.
      if (pendingPkg[id] && ctx.sources) {
        const cb = await ctx.sources.chuanBiDang(id), lap = b.joinsOk === true ? [] : cb.joins;
        // New columns that look like personal data: everybody who opens the report can read them, also in a downloaded file.
        if (cb.personal.length && b.personalOk !== true) return json(409, { error: `${cb.personal.join(', ')} may contain personal data. Confirm that everyone who opens this report may see it.`, personal: cb.personal });
        // A number that carries a certified name but is calculated another way (metrics.js).
        const lech = cb.metrics.filter((x) => x.block), lyDo = String(b.metricsReason || '').trim();
        if (lech.length && !(admin && lyDo.length >= 5)) return json(409, { error: `${lech[0].text} ${lech[0].why.join(' ')}`.trim(), metrics: lech });
        if (lech.length) { ctx.metrics.ghiXuLy(id, user, lyDo, lech); ctx.note(id, `${user.email} published although ${lech.map((x) => x.name).join(', ')} differ from the catalog — ${lyDo.slice(0, 200)}`); }
        if (lap.length) return json(409, { error: `${lap[0].key} has duplicate values in ${lap[0].one}, so rows of ${lap[0].many} may be counted more than once. Confirm to publish.`, joins: lap });
      }
      const cho = pendingPkg[id];
      if (!cho) return json(404, { error: 'No package is pending publication.' });
      const pid = `${id}-preview`;
      if (ctx.state[pid] && ctx.state[pid].phase === 'dang-dung') {
        return json(409, { error: 'The preview is still running. Publish it when the run is complete.' });
      }
      const dir = pkgDirFor(id, cho.v);
      if (!fs.existsSync(path.join(dir, 'spec.json'))) return json(422, { error: 'Package not found. Upload it again.' });
      // First time, and whenever the rule changes: a person has to say «yes, these are the dates it should cover». An AI may
      // have written the package and Dixi cannot know whether it asked.
      const kh = publishPlan(id);
      if (kh.needConfirm && !b.periodOk) return json(409, { error: 'Review the dates this report covers, then confirm.', needPeriod: true, plan: kh });
      const goiY = b.useSuggested && kh.summary && kh.summary.suggest;

      // This code is currently a Manual report → promote it in place to an app-built report.
      // Skip this step and enqueue() ignores it (there is a line blocking external reports) and
      // the report stands still forever — a silent failure; it still opens with figures so nobody notices.
      const dangLaNgoai = external.some((e) => e.id === id);
      const muc = { id, title: cho.title, version: cho.v, heapMb: cho.heapMb || 0 };
      if (dangLaNgoai) {
        if (!ctx.nangCapNgoai(id, cho.title, dir, cho.heapMb)) return json(500, { error: 'Could not upgrade this report.' });
        // ADD first, REMOVE after. Failing halfway leaves the report in one of the two books,
        // rather than vanishing from both as on 18.11.2026.
        await datVaoSoBaoCao(muc);
        await goKhoiSoNgoai(id);
      } else if (cho.moi && !ctx.state[id]) {
        const noGoi = tuChoi('beforeCreateReport', { id, title: cho.title, user: user.email, source: 'package' });
        if (noGoi) return json(402, { error: noGoi });
        if (!ctx.addAppReport(id, cho.title, dir, cho.heapMb)) return json(500, { error: 'Could not add the report.' });
        await datVaoSoBaoCao(muc);
        datChuNeuTrong(id, user.email);          // new report born from a code package: the activator becomes owner
      } else {
        await datVaoSoBaoCao(muc);
        // Existing report: the book records the new heapMb, but the report running in memory keeps the old level until
        // the next restart — assign it now (e.g. a report moved to a package declaring 2200 MB).
        // If the package declares no heapMb, KEEP the current level (a large report may take 3072 from reports.json) — clearing it drops to 800 MB.
        if (ctx.datHeapGoi && cho.heapMb) ctx.datHeapGoi(id, cho.heapMb);
      }
      // A returned string means activation FAILED. This value used to be thrown away, so the package
      // stayed at 'src' while still reporting success — a textbook silent failure.
      const loiKichHoat = await activateVersion(id, cho.v);
      if (loiKichHoat) {
        ctx.note(id, `activating package ${cho.v} FAILED: ${loiKichHoat}`);
        return json(422, { error: `Could not activate package ${cho.v}: ${loiKichHoat}` });
      }
      if (moRa && moRa.off) ctx.rls.turnOff(id, user.email);

      // The preview was built with THIS very package, through the same buildOne with the same query set —
      // the file it produced is identical to what the live build would produce. Rebuilding would just rerun
      // 15–20 minutes of queries to get what already sits on disk, so carry it straight over.
      const stP = ctx.state[pid] || {};
      let mang = 0, kyDau = '';
      for (const p of listPeriods(pid)) {                 // newest first: the first period becomes the active version
        const tep = periodPath(pid, p.date);
        if (!fs.existsSync(tep)) continue;
        if (lockOf(id, p.date)) { ctx.note(id, `period ${p.date} is locked: the preview's version was not carried over`); continue; }
        const soP = (readJson(periodMeta(pid, p.date), null) || {}).so;
        if (soP) ctx.runlog.append(id, soP);
        savePeriod(id, p.date, tep, 'carried from preview', p.at, periodInfo(pid, p.date));
        if (ctx.rls) ctx.rls.carry(pid, id, p.date);     // row-level security data travels with its period
        // The data model travels with its period: without this the Data model tab (and MCP get_data_model)
        // showed nothing for every period carried over at Activate (found 12.12.2026).
        const mh = modelCua(pid, p.date);
        if (mh) luuModel(id, p.date, mh);
        if (!mang) kyDau = p.date;
        mang++;
        if (ctx.store && ctx.store.putPeriod) ctx.store.putPeriod(id, p.date, periodPath(id, p.date));
      }
      // Direct queries (live.js): the import data kept by the preview build travels too (or is cleared).
      if (ctx.checks) { try { ctx.checks.carry(pid, id); } catch (e) { ctx.note(id, `could not carry the checks of the preview: ${e.message}`); } }
      if (ctx.live) { try { ctx.live.carry(pid, id); } catch (e) { ctx.note(id, `live refresh: could not carry the kept data: ${e.message}`); } }
      if (mang) {
        Object.assign(ctx.state[id], {
          phase: 'san-sang', error: '', step: '',
          builtAt: stP.builtAt || Date.now(), builtFor: stP.builtFor || kyDau, bytes: stP.bytes || 0,
          buildSec: stP.buildSec || 0, dataMb: stP.dataMb || 0, builtPeakMb: stP.builtPeakMb || 0,
        });
      }
      // The new package may label its periods by the last day of data (yesterday, last month): older than a period the old
      // package left behind, so «newest wins» would keep serving the old page.
      if (mang && ctx.state[id] && hasPeriod(id, kyDau) && P_KY.untilOf(specOf(id)) !== 'now') ctx.state[id].activePeriod = kyDau;
      if (goiY && goiY.times) {
        const luat = { enabled: true, times: goiY.times }, tat = { enabled: false };
        setSchedule(id, Object.assign(goiY.keep ? { keep: goiY.keep } : {}, goiY.on === 'monthly' ? { daily: tat, weekly: tat, monthly: Object.assign({ doms: [1] }, luat) } : { daily: luat, weekly: tat, monthly: tat }));
        ctx.note(id, `${user.email} accepted the suggested schedule (${goiY.on || 'daily'} ${goiY.times.join(', ')})`);
      }
      ctx.dropPreview(id);
      setPending(id, null);
      if (!mang) ctx.enqueue(id, { by: user.email });
      if (dangLaNgoai) ctx.note(id, `${user.email} switched ${id.toUpperCase()} from a manually uploaded report to an app-built report`);
      ctx.note(id, mang
        ? `${user.email} activated package ${cho.v} — carried ${mang} period(s) over from the preview, no queries rerun`
        : `${user.email} activated package ${cho.v} — the preview has no build yet, must rebuild`);
      json(200, {
        ok: true, id, mang,
        message: mang
          ? `Published ${id.toUpperCase()} with the preview data (period ${kyDau}).`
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
    const moc = ctx.BOOT_AT || Date.now();
    json(200, {
      bootLuc: ctx.vnStamp(moc),
      uptimePhut: Math.round((Date.now() - moc) / 60000),
      ram: doTaiNguyen(),
      // If the kernel does not allow reading `memory.peak`, compute the peak from the app's own samples. The difference:
      // this only sees what lands on the 20-second sampling beat, so it is a LOWER BOUND of the real
      // peak — a 5-second spike that drops back slips through. Named separately so it is not confused with the kernel's number.
      dinhMauMb: MAU.reduce((a, x) => (x.dungMb > a ? x.dungMb : a), 0) || null,
      build: ctx.dangDung ? ctx.dangDung() : null,
      khoiDong: soKhoi.dong.slice(-12),
      mau: MAU,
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
    // you think the pod just restarted. Same number as bootLuc of /_reqlog.
    const bootLuc = ctx.vnStamp(ctx.BOOT_AT || Date.now());
    const bootId = bootLuc;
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
      bootLuc,
      bootId,                                      // same value, old name kept so older versions can read it
      uptimePhut: Math.round((Date.now() - (ctx.BOOT_AT || Date.now())) / 60000),
      workDir: ctx.WORK,
      dataDir: DATA,
      ephemeral: EPHEMERAL,
      huongDan: 'markerCu not null and carrying the PREVIOUS boot mark = that directory survives deployments.',
      ram: doRam(),
      khoKy: doKho(),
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
      const id = String(b.id || ''); const ky = String(b.ky || '');
      if (!ctx.state[id]) return json(404, { error: 'No such report.' });
      if (!canEdit(user, id)) return json(403, { error: 'You need edit access on this report.' });
      if (!ky) return json(400, { error: 'Missing the period to stop.' });
      const ket = ctx.dungDung(id, ky);
      if (ket === 'khong-thay') return json(409, { error: `Period ${ky} is not running. The run may already be complete.` });
      ctx.note(id, `${user.email} stopped period ${ky} (${ket})`);
      json(200, { ok: true, ket, ky });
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
      boPeriod(id, d);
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
      kyNho.delete(id);
      ctx.note(id, `${user.email} ${b.lock ? 'locked' : 'unlocked'} period ${d}${b.lock && m.lock.note ? ` — ${m.lock.note}` : ''}`);
      json(200, { ok: true, message: b.lock ? 'Period locked. This version cannot be replaced or removed until it is unlocked.' : 'Period unlocked.' });
    }).catch((e) => json(500, { error: String(e.message || e) }));
    return true;
  }
  // Many past dates with one request (backfill.js). GET = what would run; POST = start, or { stop: true }.
  if (p === '/_backfill') {
    const viec = (b) => {
      const id = String(b.id || '');
      if (!ctx.state[id]) return json(404, { error: 'No such report.' });
      if (!canEdit(user, id)) return json(403, { error: 'You need edit access on this report.' });
      if (req.method === 'GET') return json(200, ctx.backfill.plan(user, id, b.from, b.to, b.replace === '1'));
      if (b.stop) return ctx.backfill.stop(id, user.email) ? json(200, { ok: true, message: 'Stopped. The refresh in progress will be completed.' }) : json(409, { error: 'No refresh is running.' });
      const k = ctx.backfill.start(user, id, b.from, b.to, !!b.replace, b.reason);
      return k.allowed ? json(200, { ok: true, count: k.dates.length, message: `Refreshing ${k.dates.length} past dates, newest first.` }) : json(/owner/.test(k.why) ? 403 : 422, { error: k.why });
    };
    if (req.method === 'GET') { viec(Object.fromEntries(url.searchParams)); return true; }
    if (req.method === 'POST') { readBody(req).then((b) => viec(b || {})).catch((e) => json(500, { error: String(e.message || e) })); return true; }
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
      const err = khoiPhucBanCu(id, name, user.email);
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
      const err = datMoTa(id, v, mt);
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
      const err = await xoaVersion(id, v);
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
      const moRa = await moDuLieu(id, v);
      if (chanMoDuLieu(moRa, b, user, id, json)) return;
      const err = await activateVersion(id, v);
      if (err) return json(422, { error: err });
      if (moRa && moRa.off) ctx.rls.turnOff(id, user.email);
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
            const co = new Set(external.map((e) => e.id));
            const them = xa.filter((e) => e && e.id && !co.has(e.id));
            if (them.length) {
              external = external.concat(them);
              for (const e of them) if (ctx.addExternal) ctx.addExternal(e.id, e.title || e.id);
            }
          }
        } catch (e) { /* unreadable: use the copy we have */ }
      }
      const id = String(b.id || '').toLowerCase();
      if (b.remove) {
        const laNgoai = external.some((e) => e.id === id);
        const laTuKho = reportsBook.some((e) => e.id === id);
        // Reports declared in reports.json live in the app source — removing them here makes them reappear on the next boot.
        if (!laNgoai && !laTuKho) {
          return json(422, { error: 'Built-in reports cannot be removed.' });
        }
        const soKy = listPeriods(id).length;
        const ten = ((ctx.REPORTS || []).find((x) => x.id === id) || {}).title || id;
        const muc = {
          id, title: ten, kieu: laTuKho ? 'tuKho' : 'ngoai',
          entry: Object.assign({}, (laTuKho ? reportsBook : external).find((e) => e.id === id) || { id, title: ten }),
          by: mail(user.email), at: Date.now(), chu: chuCua(id).filter((g) => g.kieu === 'nguoi').map((g) => g.id),
          activePeriod: (ctx.state[id] || {}).activePeriod || '',
        };
        // Move the periods (and their row-level security data) aside BEFORE dropping the report, so nothing is lost.
        const tu = path.join(ctx.WORK, id), den = trashDir(id);
        try {
          fs.rmSync(den, { recursive: true, force: true });
          fs.mkdirSync(path.dirname(den), { recursive: true });
          if (fs.existsSync(tu)) {
            try { fs.renameSync(tu, den); } catch (e) { fs.cpSync(tu, den, { recursive: true }); fs.rmSync(tu, { recursive: true, force: true }); }
          }
        } catch (e) { return json(500, { error: `Could not move the report to Trash: ${e.message}` }); }
        if (laTuKho) await goKhoiSoBaoCao(id);
        if (laNgoai) await goKhoiSoNgoai(id);
        if (laTuKho && ctx.goBaoCaoTuKho) ctx.goBaoCaoTuKho(id);
        else if (ctx.removeExternal) ctx.removeExternal(id);
        setTrash(trash.filter((x) => x.id !== id).concat([muc]));
        console.log(`[cockpit] ${user.email} moved ${id} to Trash (${soKy} period(s) kept for ${TRASH_DAYS} days)`);
        return json(200, {
          ok: true, removed: id, trashed: true,
          message: `${ten} moved to Trash. You can restore it for ${TRASH_DAYS} days.`,
        });
      }
      if (b.edit) {
        const cu = external.filter((e) => e.id === id)[0];
        if (!cu) return json(404, { error: 'No external report with that code.' });
        const ten = String(b.title || cu.title || id).trim() || cu.title || id;
        setExternal(external.map((e) => (e.id === id ? Object.assign({}, e, { title: ten, note: String(b.note || '') }) : e)));
        if (ctx.addExternal) ctx.addExternal(id, ten);
        ctx.note(id, `${user.email} edited the external report name/note`);
        return json(200, { ok: true, id, message: 'Name and note saved.' });
      }
      if (!/^[a-z0-9][a-z0-9-]{0,38}$/.test(id)) return json(422, { error: 'Report code: lowercase letters, digits and hyphens only.' });
      if (ctx.state[id]) return json(409, { error: `Code ${id} already exists.` });
      const noBc = tuChoi('beforeCreateReport', { id, title: String(b.title || id), user: user.email, source: 'external' });
      if (noBc) return json(402, { error: noBc });
      const dungMa = maDangDung(id);
      if (dungMa) return json(409, { error: `Code ${String(id).toUpperCase()} is already used by report ${dungMa}.` });
      setExternal(external.concat([{ id, title: String(b.title || id), note: String(b.note || '') }]));
      if (ctx.addExternal) ctx.addExternal(id, String(b.title || id));
      datChuNeuTrong(id, b.chu || user.email);   // no report is ever born without an owner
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
    // A package missing from DISK does not mean it is lost: `nhanGoi` puts it in the store right at upload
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
        const files = docCaThuMuc(dir);
        if (!files.length) { json(404, { error: 'Package folder is empty.' }); return; }
        json(200, { ok: true, id, v, files, title: r.title });
      } catch (e) {
        json(500, { error: `Could not read package: ${e.message}` });
      }
    })();
    return true;
  }

  // Memory cap of the build run for ONE report (Khoa 08.12.2026). Admins only: this is a SHARED resource
  // of the whole pod (4 GB), not the report owner's own business. mb = 0 → clear the setting, follow the package.
  if (req.method === 'POST' && p === '/_heap') {
    readBody(req).then((b) => {
      if (!b) return json(400, { error: 'Invalid body.' });
      if (!ctx.isAdmin(user)) return json(403, { error: 'Only admins can change the memory limit.' });
      const id = String(b.id || '').toLowerCase();
      const r = (ctx.REPORTS || []).find((x) => x.id === id);
      if (!r || !ctx.state[id]) return json(404, { error: 'No report with that code.' });
      if (r.external) return json(422, { error: 'Uploaded reports have no memory limit.' });
      const tran = ctx.HEAP_TRAN || 3072;
      const mb = Math.round(Number(b.mb) || 0);
      if (mb && (mb < HEAP_SAN || mb > tran)) {
        return json(422, { error: `Memory limit must be between ${HEAP_SAN} and ${tran} MB, or empty for the package default.` });
      }
      const cu = heaps[id] || 0;
      setHeap(id, mb);
      const dangAp = ctx.heapCua ? ctx.heapCua(id) : mb;
      ctx.note(id, `${user.email} set memory cap: ${mb ? mb + ' MB' : 'per package'} (was: ${cu ? cu + ' MB' : 'per package'}) → next run uses ${dangAp} MB`);
      json(200, { ok: true, id, heapDat: mb, heapMb: dangAp,
        message: `${maCua(id)}: next run uses ${dangAp} MB${mb ? '' : ' (package default)'}.` });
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
      const ten = String(b.title == null ? '' : b.title).trim().slice(0, 120);
      if (!ten) return json(422, { error: 'Display name cannot be empty.' });
      setTitle(id, ten);
      if (ctx.datTen) ctx.datTen(id, ten);
      // The display code can change, because it is NOT the key. Block duplicate codes: two reports with the same code
      // cannot be told apart by readers, while the app keeps running fine so nobody notices.
      if (typeof b.ma === 'string') {
        const m = b.ma.trim().toUpperCase();
        if (m && !MA_RE.test(m)) {
          return json(422, { error: 'Code must start with a letter and use only A–Z, 0–9 and hyphens (max 12).' });
        }
        const trung = Object.keys(codes).filter((k) => k !== idGoc(id) && codes[k] === m)[0];
        if (m && trung) return json(422, { error: `Code ${m} is already used by another report (${trung}).` });
        if (m !== maCua(id)) {
          setMa(id, m);
          ctx.note(id, `${user.email} changed the display code to ${m || idGoc(id).toUpperCase()}`);
        }
      }
      // The source note only makes sense for manually uploaded reports.
      if (typeof b.note === 'string') await suaSoNgoai(id, { note: String(b.note).slice(0, 300) });
      ctx.note(id, `${user.email} renamed it to “${ten}”`);
      json(200, { ok: true, id, title: ten, message: `Renamed to “${ten}”.` });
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
        const ten = bos[bid].ten;
        delete bos[bid];
        writeJson(boFile(), bos);
        return json(200, { ok: true, message: `Workspace “${ten}” deleted.` });
      }
      // Accept only codes that EXIST and are not previews: a preview lives with the pod;
      // put it in a set and the next day the menu points into the void and nobody understands why.
      // Each report sits in only ONE group: in two places the menu shows two identical
      // rows and viewers think they are two different reports.
      const co = []; const boQua = [];
      const locItems = (arr) => {
        const ra = [];
        for (const x of (Array.isArray(arr) ? arr : [])) {
          if (co.length >= 60) break;
          const rid = String(x || '').toLowerCase();
          if (!rid) continue;
          if (!ctx.state[rid] || /-preview$/.test(rid)) { boQua.push(rid); continue; }
          if (co.indexOf(rid) >= 0) continue;            // already in an earlier group, do not take it twice
          co.push(rid); ra.push(rid);
        }
        return ra;
      };
      // No `nhom` sent = treat as one unnamed group — old clients and old sets can still save.
      const vao = Array.isArray(b.nhom) && b.nhom.length ? b.nhom : [{ ten: '', items: b.items }];
      const nhom = vao.slice(0, 20)
        .map((g) => ({ ten: String((g && g.ten) || '').trim().slice(0, 60), items: locItems(g && g.items) }))
        .filter((g) => g.items.length);
      bos[bid] = {
        ten: String(b.ten || bid).trim().slice(0, 80),
        moTa: String(b.moTa || '').trim().slice(0, 200),
        nhom,
        by: user.email, at: (bos[bid] && bos[bid].at) || Date.now(),
      };
      writeJson(boFile(), bos);
      json(200, {
        ok: true, id: bid, so: co.length,
        message: `Workspace “${bos[bid].ten}” saved with ${co.length} report(s)`
          + (nhom.length > 1 ? ` in ${nhom.length} groups.` : '.')
          + (boQua.length ? ` Skipped ${boQua.length} unknown code(s).` : ''),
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
        if (!nhoms[gid]) return json(404, { error: 'No such group.' });
        const dungO = ctx.REPORTS.filter((r) => quyenCua(r.id).some((x) => x.kieu === 'nhom' && x.id === gid)).map((r) => r.id);
        // Deleting a group that holds access silently cuts off a whole group of people — require removing it first.
        if (dungO.length) {
          const soNguoi = nhoms[gid].loai === 'quyTac'
            ? Object.keys(daVao).filter((e) => trongNhom(nhoms[gid], e)).length
            : (nhoms[gid].emails || []).length;
          return json(422, {
            error: `This group (${soNguoi} people) has access to ${dungO.map((x) => x.toUpperCase()).join(', ')}. `
              + 'Remove it from those reports first.',
          });
        }
        const cu = nhoms[gid];
        delete nhoms[gid];
        writeJson(nhomFile(), nhoms);
        return json(200, { ok: true, message: `Deleted group “${cu.ten}”.` });
      }
      const loai = b.loai === 'quyTac' ? 'quyTac' : 'tay';
      const duoi = mail(b.duoi).replace(/^@/, '');
      // Only the organization's domain is accepted: a rule-based group declaring @gmail.com opens the door to
      // anyone with such an address, and it never shows up as a list of people for anyone to spot.
      if (loai === 'quyTac' && !DUOI_OK.test('@' + duoi)) {
        return json(422, { error: `The email domain must belong to ${DOMAIN_TEN}, e.g. ${DOMAIN_VI_DU}.` });
      }
      // Paste the whole list at once: split by newline, comma or semicolon.
      const tach = tachEmail(b.emails);
      const emails = tach.ok;
      const bo = loai === 'tay' ? tach.bo.length : 0;
      const truocNhom = nhoms[gid] ? Object.assign({}, nhoms[gid]) : null;
      nhoms[gid] = {
        ten: String(b.ten || gid).trim().slice(0, 80),
        moTa: String(b.moTa || '').trim().slice(0, 200),
        loai, duoi: loai === 'quyTac' ? duoi : '',
        emails: loai === 'tay' ? emails : [],
        by: user.email, at: (nhoms[gid] && nhoms[gid].at) || Date.now(),
      };
      writeJson(nhomFile(), nhoms);
      json(200, {
        ok: true, id: gid,
        bo: tach.bo, trung: tach.trung, so: emails.length,
        message: loai === 'quyTac'
          ? `Group “${nhoms[gid].ten}” saved: all @${duoi} addresses (${Object.keys(daVao).filter((e) => trongNhom(nhoms[gid], e)).length} signed in).`
          : `Group “${nhoms[gid].ten}” saved: ${emails.length} valid`
            + (tach.trung ? ` · duplicates ${tach.trung}` : '') + (bo ? ` · skipped ${bo} (${tach.bo.slice(0, 3).join(', ')})` : '') + '.',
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
      const dauCu = dauQuyen(id);
      if (String(b.v || '') !== dauCu) {
        return json(409, {
          error: 'Access to this report was changed by another user. Reload the page and try again.',
          v: dauCu,
        });
      }
      // The most important gate: a save that makes the report dark for everyone must be
      // confirmed by a person. On 19.11.2026 two reports lost view access for 12 minutes because a save
      // sent an empty list and nobody was asked a single question.
      if (!conAiXem(ds) && !b.xacNhanToi) {
        return json(422, {
          error: 'After saving, only admins can open this report. Confirm to continue.',
          canXacNhan: true,
        });
      }
      // An expiry already past grants access that is dead on arrival — almost always a mistyped year.
      const quaHan = ds.filter((g) => g && g.den && String(g.den) < ctx.vnDate());
      if (quaHan.length) {
        return json(422, { error: `Expiry date ${quaHan[0].den} is in the past. Select today or a later date.` });
      }
      // Do not let anyone cut off their own way to edit access. Admins can always get in.
      if (!admin && !conChuKhong(ds)) {
        return json(422, { error: 'At least one report owner is required.' });
      }
      // Extensions (beforeGrantEdit): the people — and whether an email-domain rule — this save would give edit rights.
      if (extensions.has('beforeGrantEdit')) {
        const moiSua = []; let quyTac = false;
        for (const g of ds) {
          if (!g || !['sua', 'chu'].includes(g.vai) || (g.den && String(g.den) < ctx.vnDate())) continue;
          if (g.kieu === 'nguoi') moiSua.push(mail(g.id));
          else if (g.kieu === 'nhom' && nhoms[g.id]) {
            if (nhoms[g.id].loai === 'quyTac') quyTac = true;
            else (nhoms[g.id].emails || []).forEach((e) => moiSua.push(mail(e)));
          } else if (g.kieu === 'all') quyTac = true;
        }
        const noSua = tuChoi('beforeGrantEdit', { reportId: id, user: user.email, emails: [...new Set(moiSua)], domainRule: quyTac });
        if (noSua) return json(402, { error: noSua });
      }
      const ra = setQuyen(id, ds, user.email);
      const congKhai = ra.some((g) => g.kieu === 'all');
      ctx.note(id, `${user.email} changed access: ${ra.length} entries${congKhai ? ', public inside ' + ORG_() : ', private'}`);
      json(200, { ok: true, id, ds: ra, v: dauQuyen(id), message: 'Access saved.' });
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
      if (!EMAIL_RE.test(e) || !DUOI_OK.test(e)) return json(422, { error: `Only email addresses at ${DOMAIN_TEN} are accepted.` });
      if ((ctx.ADMINS || []).map(mail).includes(e)) {
        return json(422, { error: `${e} is a built-in admin and cannot be changed here.` });
      }
      const truoc = adminThem.slice();
      if (b.xoa) adminThem = adminThem.filter((x) => x !== e);
      else if (!adminThem.includes(e)) adminThem = adminThem.concat([e]).slice(0, 50);
      else return json(200, { ok: true, ds: adminThem.slice(), message: `${e} is already an admin.` });
      writeJson(adminThemFile(), adminThem);
      json(200, { ok: true, ds: adminThem.slice(), message: b.xoa ? `Removed admin rights from ${e}.` : `${e} is now an admin.` });
    }).catch((err) => json(500, { error: `Updating the admin list failed: ${(err && err.message) || err}` }));
    return true;
  }

  // View as another person — check before sending them a link.
  // ── People (menu Sharing → People, 14.12.2026): one row per person Dixi knows — signed in at least once,
  // granted access by name, or admin — with what they can open. Person-centric view of the same grants that
  // «Check access» explains for one person. Admins only. The guest account of the public page is left out.
  if (req.method === 'GET' && p === '/_people') {
    if (!admin) { json(403, { error: 'Only admins can view people.' }); return true; }
    const ai = new Set(Object.keys(daVao));
    Object.keys(quyens).forEach((id) => (quyens[id] || []).forEach((g) => { if (g.kieu === 'nguoi' && g.id) ai.add(mail(g.id)); }));
    (ctx.ADMINS || []).forEach((e) => ai.add(mail(e)));
    adminThem.forEach((e) => ai.add(mail(e)));
    // Members of list groups too: someone who only gets access through a group must still be findable (and revocable).
    Object.keys(nhoms).forEach((gid) => (nhoms[gid].emails || []).forEach((e) => ai.add(mail(e))));
    const bc = ctx.REPORTS.filter((r) => !r.preview);
    const ra = [...ai].filter((e) => e && e.includes('@') && !(ctx.isGuest && ctx.isGuest({ email: e }))).map((e) => {
      const laAd = (ctx.ADMINS || []).map(mail).includes(e) || adminThem.map(mail).includes(e);
      const dem = { xem: 0, sua: 0, chu: 0 };
      if (!laAd) bc.forEach((r) => { const v = gomQuyen(e, r.id).vai; if (v) dem[v]++; });
      const nhomCo = Object.keys(nhoms).filter((gid) => trongNhom(nhoms[gid], e)).map((gid) => nhoms[gid].ten || gid);
      const seen = daVao[e] || null;
      // Grants made to this person by name (not through a group) — what «Revoke» removes — and the ones ending soon.
      const homNay = ctx.vnDate();
      const sau14 = new Date(Date.parse(homNay + 'T00:00:00Z') + 14 * 86400000).toISOString().slice(0, 10);
      let rieng = 0, sapHet = 0;
      bc.forEach((r) => (quyens[r.id] || []).forEach((g) => {
        if (g.kieu !== 'nguoi' || mail(g.id) !== e || (g.den && g.den < homNay)) return;
        rieng++;
        if (g.den && g.den <= sau14) sapHet++;
      }));
      return { email: e, name: (seen && seen.ten) || '', admin: laAd, adminFixed: (ctx.ADMINS || []).map(mail).includes(e),
        direct: rieng, expiring: sapHet,
        listGroups: Object.keys(nhoms).filter((gid) => nhoms[gid].loai !== 'quyTac' && trongNhom(nhoms[gid], e)).map((gid) => ({ id: gid, ten: nhoms[gid].ten || gid })),
        view: laAd ? bc.length : dem.xem + dem.sua + dem.chu, edit: laAd ? bc.length : dem.sua + dem.chu, own: laAd ? 0 : dem.chu,
        groups: nhomCo, lastSeen: seen ? seen.ngay : '' };
    }).sort((a, b) => String(b.lastSeen).localeCompare(String(a.lastSeen)) || a.email.localeCompare(b.email));
    json(200, { people: ra, reports: bc.length, today: ctx.vnDate() });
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
      const go = [], giu = [];
      for (const r of ctx.REPORTS) {
        if (r.preview) continue;
        const ds = quyenCua(r.id);
        if (!ds.some((g) => g.kieu === 'nguoi' && mail(g.id) === em)) continue;
        const con = ds.filter((g) => !(g.kieu === 'nguoi' && mail(g.id) === em));
        const homNay = ctx.vnDate();
        const conChu = con.some((g) => g.vai === 'chu' && g.kieu !== 'all' && !(g.den && g.den < homNay));
        const laChu = ds.some((g) => g.kieu === 'nguoi' && mail(g.id) === em && g.vai === 'chu');
        if (laChu && !conChu) { giu.push(r.id); continue; }
        setQuyen(r.id, con, user.email);
        ctx.note(r.id, `${user.email} revoked the access of ${em} (People page)`);
        go.push(r.id);
      }
      const boNhom = [];
      for (const gid of (Array.isArray(b.groups) ? b.groups : [])) {
        const g = nhoms[gid];
        if (!g || g.loai === 'quyTac' || !Array.isArray(g.emails)) continue;
        const truoc = g.emails.length;
        g.emails = g.emails.filter((x) => mail(x) !== em);
        if (g.emails.length !== truoc) boNhom.push(g.ten || gid);
      }
      if (boNhom.length) writeJson(nhomFile(), nhoms);
      console.log(`[cockpit] ${user.email} revoked ${em}: ${go.length} report(s), ${boNhom.length} group(s), kept ${giu.length} (only owner)`);
      const phan = [];
      phan.push(go.length ? `Removed from ${go.length} report${go.length === 1 ? '' : 's'}` : 'No direct access to remove');
      if (boNhom.length) phan.push(`removed from group${boNhom.length === 1 ? '' : 's'} ${boNhom.join(', ')}`);
      json(200, { ok: true, removed: go, groups: boNhom, kept: giu.map((id) => maCua(id) || id.toUpperCase()),
        message: phan.join('; ') + '.' + (giu.length ? ` Access to ${giu.map((id) => maCua(id) || id.toUpperCase()).join(', ')} is unchanged because this person is the only owner. Assign another owner first.` : '') });
    }).catch((e) => json(500, { error: String((e && e.message) || e) }));
    return true;
  }

  if (req.method === 'GET' && p === '/_nhu') {
    const em = String(url.searchParams.get('email') || '').trim().toLowerCase();
    if (em.length > 254 || !EMAIL_RE.test(em)) { json(422, { error: 'Enter an email address.' }); return true; }
    const ra = nhuNguoi(user, em);
    // If you manage no report you cannot inspect anyone — say so plainly instead of returning an empty table.
    if (!ra.reports.length) { json(403, { error: 'Only report owners and admins can check the access of other people.' }); return true; }
    json(200, Object.assign({ ok: true }, ra));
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
      const gioXau = ['daily', 'weekly', 'monthly', 'dates']
        .find((k) => b[k] && ((b[k].time && !TIME_RE.test(String(b[k].time))) || (Array.isArray(b[k].times) && b[k].times.some((x) => !TIME_RE.test(String(x))))));
      const nhieu = ['daily', 'weekly', 'monthly', 'dates'].find((k) => b[k] && Array.isArray(b[k].times) && b[k].times.length > P_KY.MAX_TIMES);
      if (nhieu) return json(422, { error: `At most ${P_KY.MAX_TIMES} runs a day.` });
      if (gioXau) return json(422, { error: `The ${gioXau} run time must be HH:MM, for example 09:30.` });
      if (b.dates && b.dates.list !== undefined) {
        const raw = Array.isArray(b.dates.list) ? b.dates.list : [b.dates.list];
        const xau = raw.filter((x) => !soNgayCuThe([x]).length);
        if (xau.length) return json(422, { error: `Not a valid date: ${String(xau[0]).slice(0, 20)}. Use YYYY-MM-DD.` });
        if (raw.length > MAX_DATES) return json(422, { error: `At most ${MAX_DATES} specific dates.` });
      }
      const next = setSchedule(id, b);
      const TEN_THU = ['', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
      const phan = [];
      if (next.daily.enabled) phan.push(`daily ${next.daily.times.join(', ')}`);
      if (next.weekly.enabled) phan.push(`weekly ${next.weekly.dows.map((n) => TEN_THU[n]).join(',')} ${next.weekly.times.join(', ')}`);
      if (next.monthly.enabled) phan.push(`monthly on day ${next.monthly.doms.join(',')} ${next.monthly.times.join(', ')}`);
      if (next.dates.enabled) phan.push(`on dates ${next.dates.list.join(',')} ${next.dates.times.join(', ')}`);
      ctx.note(id, `${user.email} changed the schedule: ${phan.length ? phan.join(' + ') : 'paused'}${next.keep === 'run' ? ', every run kept' : ''}`);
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
      const viewersMoi = Array.isArray(b.viewers) ? b.viewers : [];
      if (!b.public && !viewersMoi.length && !quyenCua(id).some((g) => g.vai !== 'xem') && !b.xacNhanToi) {
        return json(422, {
          error: 'After saving, only admins can open this report. Confirm to continue.',
          canXacNhan: true,
        });
      }
      const next = setAcl(id, { public: b.public, viewers: viewersMoi }, user.email);
      ctx.note(id, `${user.email} changed view access: ${next.public ? 'public inside ' + ORG_() : `${next.viewers.length} people`}`);
      json(200, Object.assign({ ok: true }, next, { ephemeral: EPHEMERAL }));
    });
    return true;
  }

  return false;
}

// ── cockpit page ─────────────────────────────────────────────────────────────
const CSS = `
:root{--bg:#f5f6f9;--surface:#fff;--surface-2:#f0f2f7;--line:#e2e5ec;--text:#1b2030;--muted:#667085;
--brand:#344fa2;--brand-ink:#fff;--brand-soft:#e8ecf8;--ok:#1f8a5b;--ok-soft:#e5f4ec;--warn:#b26b00;
--warn-soft:#fdf2df;--err:#c0392b;--err-soft:#fbe9e7;--radius:10px;--shadow:0 1px 2px rgba(16,24,40,.06),0 4px 16px rgba(16,24,40,.06)}
@media (prefers-color-scheme:dark){:root:not([data-theme="light"]){
--bg:#12151d;--surface:#1a1e29;--surface-2:#222737;--line:#2d3345;--text:#e6e8ef;--muted:#9aa3b5;
--brand:#7d95e6;--brand-ink:#0f1320;--brand-soft:#252d48;--ok:#4cc38a;--ok-soft:#173226;--warn:#e3a33a;
--warn-soft:#352914;--err:#ef6b5c;--err-soft:#3a1d1a}}
*{box-sizing:border-box}html,body{margin:0}
body{background:var(--bg);color:var(--text);font:14px/1.45 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
button,input,select,textarea{font:inherit;color:inherit}
a{color:var(--brand)}
code,.mono{font-family:ui-monospace,Menlo,Consolas,monospace;font-size:12px}
header{position:sticky;top:0;z-index:20;background:#344fa2;color:#fff;min-height:56px;display:flex;align-items:center;gap:12px;padding:0 16px}
.logo{font-weight:700;white-space:nowrap}
a.logo{color:inherit;text-decoration:none}
.logo small{font-weight:600;opacity:.75;margin-left:6px;font-size:11px;border:1px solid rgba(255,255,255,.4);padding:1px 6px;border-radius:999px}
.search{flex:1;max-width:460px;margin-left:auto}
.search input{width:100%;height:36px;border-radius:999px;border:0;padding:0 14px;background:rgba(255,255,255,.16);color:#fff;outline:none}
.search input::placeholder{color:rgba(255,255,255,.75)}
.me{font-size:12px;opacity:.9;white-space:nowrap}
#runs{display:none;background:var(--surface);border-bottom:1px solid var(--line);padding:8px 16px;gap:8px;flex-wrap:wrap;position:sticky;top:56px;z-index:15}
#runs.on{display:flex}
.run-chip{display:inline-flex;gap:8px;align-items:center;background:var(--surface-2);border-radius:999px;padding:4px 12px;font-size:12px}
.run-chip .ky{color:var(--muted)}
/* 24px is smaller than the 44px touch target, but the chip sits in a thin strip and a mis-click loses a whole build
   run — so keep it small, guarded by a confirm, rather than big and easy to brush. */
.run-stop{border:1px solid var(--line);background:transparent;color:var(--muted);cursor:pointer;font-size:10px;line-height:1;width:24px;height:24px;border-radius:50%;display:inline-grid;place-items:center;flex:none}
.run-stop:hover{border-color:var(--err);background:var(--err-soft);color:var(--err)}
.spin{width:12px;height:12px;border:2px solid var(--line);border-top-color:var(--brand);border-radius:50%;animation:sp .8s linear infinite;display:inline-block}
@keyframes sp{to{transform:rotate(360deg)}}
main{padding:20px 24px 48px;max-width:1320px;margin:0;min-width:0}   /* min-width:0 — see responsive notes below */   /* hug the left menu, less empty space on wide screens */
.toolbar{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:12px}
.toolbar h1{font-size:18px;margin:0}
.toolbar .sub{color:var(--muted);font-size:13px}
.spacer{flex:1}
/* overflow must be visible, otherwise the "…" menu of the last row gets clipped */
.list{background:var(--surface);border:1px solid var(--line);border-radius:var(--radius);box-shadow:var(--shadow)}
.list .row:first-child{border-radius:var(--radius) var(--radius) 0 0}
.list .row:last-child{border-radius:0 0 var(--radius) var(--radius)}
.list.bare{background:none;border:0;box-shadow:none}
/* Tools page: one card per built-in tool */
.tool-cards{display:grid;grid-template-columns:repeat(auto-fill,minmax(250px,1fr));gap:14px}
.tool-card{background:var(--surface);border:1px solid var(--line);border-radius:var(--radius);box-shadow:var(--shadow);padding:18px;display:flex;flex-direction:column;gap:8px;cursor:pointer;min-height:180px}
.tool-card:hover{border-color:var(--brand)}
.tc-ic{width:38px;height:38px;border-radius:10px;display:grid;place-items:center;background:var(--brand-soft,rgba(124,92,255,.14));color:var(--brand)}
.tc-ic .ic{width:20px;height:20px;margin:0}
.tc-t{font-weight:700;font-size:16px}
.tc-d{font-size:13px;color:var(--muted);line-height:1.45;flex:1}
.tc-f{display:flex;align-items:center;gap:10px;margin-top:6px}
.tc-n{font-size:12px;color:var(--muted);flex:1}
.tc-go{min-width:84px;justify-content:center}
.tool-h{font-size:11px;text-transform:uppercase;letter-spacing:.5px;color:var(--muted);margin:22px 2px 8px}
.row{display:grid;grid-template-columns:minmax(220px,1fr) auto;gap:12px 16px;align-items:center;padding:11px 16px;border-top:1px solid var(--line)}
.row:first-child{border-top:0}.row:hover{background:var(--surface-2)}
.nh{display:flex;align-items:center;gap:8px;width:100%;padding:9px 16px;border:0;border-top:1px solid var(--line);
  background:var(--surface-2);color:var(--muted);font:600 12px/1.2 inherit;letter-spacing:.04em;text-transform:uppercase;cursor:pointer;text-align:left}
.nh:first-child{border-top:0;border-radius:var(--radius) var(--radius) 0 0}
.nh:hover{color:var(--text)}
.nh .mui{display:inline-block;width:10px;transition:transform .15s ease}
.nh[aria-expanded="false"] .mui{transform:rotate(-90deg)}
.nh .dem{margin-left:auto;font-weight:500;letter-spacing:0;text-transform:none}
.r-title{font-weight:600;font-size:14px}
.r-info{display:inline-grid;place-items:center;width:15px;height:15px;border-radius:50%;border:1px solid var(--line);color:var(--muted);font-size:10px;font-weight:700;margin-left:6px;cursor:help;vertical-align:1px}
.r-info:hover{border-color:var(--brand);color:var(--brand)}
.r-meta{font-size:12px;color:var(--muted);display:flex;gap:8px;flex-wrap:wrap;margin-top:4px;align-items:center}
.r-right{display:flex;gap:8px;align-items:center;flex-wrap:wrap;justify-content:flex-end}
.age{font-size:11px;font-weight:600;padding:3px 9px;border-radius:999px;white-space:nowrap}
.age-ok{background:var(--ok-soft);color:var(--ok)}
.age-warn{background:var(--warn-soft);color:var(--warn)}
.age-old{background:var(--err-soft);color:var(--err)}
.sel{height:32px;border:1px solid var(--line);border-radius:8px;background:var(--surface);color:var(--text);padding:0 8px;font-size:12px;max-width:150px}
.rid{font-family:ui-monospace,monospace;font-size:11px;text-transform:uppercase;color:var(--muted);letter-spacing:.3px}
/* Workspace codes are genuinely lowercase (the path /a/g001 only accepts lowercase), so
   do NOT uppercase it — uppercase and people type /a/G001 and hit a 404. */
.rid.thuong{text-transform:none}
/* Technical keys are printed AS-IS — they are case-sensitive; uppercased, they no longer work when pasted elsewhere. */
.ky{font-family:ui-monospace,monospace;font-size:11px;text-transform:none;background:var(--chip,rgba(127,127,127,.12));padding:1px 5px;border-radius:4px;user-select:all}
.badge{font-size:11px;font-weight:600;padding:2px 8px;border-radius:999px;white-space:nowrap;display:inline-flex;gap:5px;align-items:center}
.b-ok{background:var(--ok-soft);color:var(--ok)}.b-warn{background:var(--warn-soft);color:var(--warn)}
.b-err{background:var(--err-soft);color:var(--err)}
.lic-note{margin:0 0 12px;padding:9px 12px;border-radius:8px;background:var(--warn-soft);color:var(--text);font-size:13px}.b-mute{background:var(--surface-2);color:var(--muted)}
.b-brand{background:var(--brand-soft);color:var(--brand)}
.actions{display:flex;gap:6px;align-items:center;flex-wrap:wrap}
.btn{height:32px;padding:0 12px;border-radius:8px;border:1px solid var(--line);background:var(--surface);cursor:pointer;display:inline-flex;align-items:center;gap:6px;white-space:nowrap;text-decoration:none;color:var(--text)}
.btn:hover{border-color:var(--brand);color:var(--brand)}
.btn.primary{background:var(--brand);border-color:var(--brand);color:var(--brand-ink)}
.btn.primary:hover{filter:brightness(1.08);color:var(--brand-ink)}
/* Nut xoa phai NHIN ra ngay, khong doi re chuot moi biet: no nam sat canh nut
   thuong va cung khuon, bam nham la mat du lieu. */
.btn.danger{color:var(--err)}
.btn.danger:hover{border-color:var(--err);background:var(--err-soft);color:var(--err)}
.btn.sm{height:28px;padding:0 9px;font-size:12px}
/* Workspace dialog: the title and button bar STAY PUT, only the middle scrolls. Previously, when
   the whole box was taller than the window, the Save button vanished on low-screen laptops. */
#mBox.bo{display:flex;flex-direction:column;max-height:calc(100vh - 32px)}
#mBox.bo>.bo-hd,#mBox.bo>.actions{flex:0 0 auto}
#mBox.bo>.bo-than{flex:1 1 auto;overflow:auto;min-height:0;margin:0 -4px;padding:2px 4px}
#mBox.bo>.actions{border-top:1px solid var(--line);padding-top:12px}
.nhom{border:1px solid var(--line);border-radius:10px;padding:10px;margin-bottom:10px}
.nhom-hd{display:flex;gap:6px;align-items:center;margin-bottom:6px}
.nhom-hd .nTen{flex:1;min-width:0}
.muc{display:flex;gap:8px;align-items:center;padding:5px 6px;border-radius:8px}
.muc:hover{background:var(--surface-2)}
/* UI review 12.12.2026 (7–9): drag and drop to order and move between groups; the delete button sits apart and turns red only on hover;
   disabled ↑↓ buttons are fully dimmed; on the right a preview of the menu, redrawn as soon as the order changes. */
.muc[draggable="true"]{cursor:grab}
.muc.keo{opacity:.4}
.nhom.tha,.muc.tha{outline:2px dashed var(--brand);outline-offset:2px}
.muc .cam{flex:0 0 auto;color:var(--muted);font-size:14px;line-height:1;cursor:grab;user-select:none}
.muc .bo-x{margin-left:14px;border-color:transparent;background:none;color:var(--muted)}
.muc .bo-x:hover{border-color:var(--err);color:var(--err);background:var(--err-soft)}
#mBox.bo .btn.sm:disabled{opacity:.25}
#mBox.bo{width:min(1040px,100%)}
.bo-luoi{display:grid;grid-template-columns:minmax(0,1fr) 250px;gap:16px;align-items:start}
.bo-xem{position:sticky;top:0;border:1px solid var(--line);border-radius:10px;background:#f7f8fb;overflow:hidden;font-size:13px;color:#2b3753}
.bo-xem .xhd{padding:10px 12px;border-bottom:1px solid #e6e9f1}
.bo-xem .xhd b{display:block;color:#16123F}
.bo-xem .xhd span{display:block;font-size:11px;color:#7a849c;margin-top:2px}
.bo-xem .xgr{padding:6px 12px;font-size:10px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:#4a5675;background:#eef1f6;border-top:1px solid #e3e6ef}
.bo-xem .xit{padding:6px 12px;border-left:3px solid transparent;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.bo-xem .xtrong{padding:10px 12px;color:#7a849c}
.bo-xem .xnhan{padding:6px 12px;font-size:10px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:#7a849c;background:var(--surface)}
@media(max-width:820px){.bo-luoi{grid-template-columns:1fr}.bo-xem{display:none}}
.muc .ten{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.chon{margin-top:8px;border:1px solid var(--line);border-radius:8px;padding:8px;background:var(--surface-2)}
.chon-ds{max-height:190px;overflow:auto;margin-top:8px}
.chon-i{display:flex;gap:8px;align-items:center;width:100%;text-align:left;padding:6px;border:0;background:none;border-radius:6px;cursor:pointer;color:var(--text);font:inherit}
.chon-i:hover{background:var(--surface)}
.btn:disabled{opacity:.5;cursor:not-allowed}
.empty{padding:40px 16px;text-align:center;color:var(--muted)}
.scrim{position:fixed;inset:0;background:rgba(10,14,25,.4);opacity:0;pointer-events:none;transition:.2s;z-index:30}
.scrim.on{opacity:1;pointer-events:auto}
.drawer{position:fixed;top:0;right:0;bottom:0;width:min(640px,100%);background:var(--surface);z-index:31;transform:translateX(100%);transition:.22s;display:flex;flex-direction:column;box-shadow:-8px 0 32px rgba(0,0,0,.15)}
.drawer.on{transform:none}
/* The Data tab shows tables and a diagram: it takes three quarters of the window, or all of it (⤢). The other tabs keep 640 px. */
.drawer{transition:transform .22s,width .18s}.drawer.wide{width:min(100%,max(640px,min(76vw,1280px)))}.drawer.wide.full{width:100%}
.d-top{float:right;display:flex;align-items:center;gap:2px;margin:-4px -6px 0 10px}.d-top .x-btn{float:none;min-width:34px;height:34px;border-radius:8px;display:inline-flex;align-items:center;justify-content:center;font-size:18px}.d-top .x-btn[data-close]{font-size:24px}.d-top .x-btn:hover{background:var(--surface-2);color:var(--text)}.d-top .x-btn[hidden]{display:none}.d-top .more-menu{min-width:260px}@media(max-width:700px){.d-top #dFull{display:none}}.d-top .more-menu code{margin-left:auto;font-size:12px;color:var(--muted);overflow:hidden;text-overflow:ellipsis}
.d-head{padding:16px 20px 0;border-bottom:1px solid var(--line)}
.d-head h2{font-size:16px;margin:0 0 4px;display:flex;flex-wrap:wrap;gap:2px 8px;align-items:center;min-height:26px}.d-head h2 .rid{font-weight:500}
.x-btn{float:right;border:0;background:none;font-size:22px;cursor:pointer;color:var(--muted);line-height:1}
.tabs{display:flex;gap:2px;margin-top:12px;overflow-x:auto}
.tab{border:0;background:none;padding:10px 12px;cursor:pointer;color:var(--muted);border-bottom:2px solid transparent;font-weight:600;white-space:nowrap}
.tab[aria-selected="true"]{color:var(--brand);border-color:var(--brand)}
.tab-n{display:inline-block;min-width:18px;padding:0 5px;margin-left:5px;border-radius:9px;background:var(--surface-2);color:var(--muted);font-size:11px;line-height:18px;text-align:center}
.tab[aria-selected="true"] .tab-n{background:var(--brand-soft);color:var(--brand)}
.acl-owner{display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin:0 0 12px;font-size:14px}
.lnk{border:0;background:none;color:var(--brand);cursor:pointer;padding:0;font:inherit}.lnk:hover{text-decoration:underline}
.x-sm{border:0;background:none;color:var(--muted);cursor:pointer;width:28px;height:28px;border-radius:6px;font-size:17px;line-height:1}
.x-sm:hover{background:var(--err-soft);color:var(--err)}
.den-btn{border:0;background:none;color:var(--muted);cursor:pointer;padding:4px 0;font:inherit;font-size:13px;white-space:nowrap}.den-btn:hover{color:var(--brand)}
.boi{display:block;font-size:12px;color:var(--muted);opacity:.85;margin-top:2px}
.q-st{font-size:12px;margin-top:8px;min-height:16px}
tr.dong-mo{cursor:pointer}tr.dong-mo:hover td{background:var(--surface-2)}
.acl-loc{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin:16px 0 10px}
.d-body{flex:1;overflow:auto;padding:20px}
.pane{display:none}.pane.on{display:block}
.card{border:1px solid var(--line);border-radius:var(--radius);padding:14px;margin-bottom:16px;background:var(--surface)}
.card h3{font-size:12px;margin:0 0 10px;text-transform:uppercase;letter-spacing:.4px;color:var(--muted);display:flex;justify-content:space-between;align-items:center}
.gios{display:flex;flex-wrap:wrap;gap:8px;align-items:center}.gio{display:inline-flex;align-items:center;gap:2px}.gio button{border:0;background:0;color:var(--muted);cursor:pointer;font-size:16px;padding:4px 6px}
.ky-cu{margin-top:10px}.ky-cu summary{cursor:pointer;color:var(--muted);font-size:13px}
.ky-doc{margin:4px 0 12px;font-size:13px}.ky-doc td:first-child{white-space:nowrap;color:var(--muted);width:1%}
.field{display:flex;flex-direction:column;gap:4px;margin-bottom:12px}
.field label{font-size:12px;color:var(--muted);font-weight:600}
.field input,.field select{height:36px;border:1px solid var(--line);border-radius:8px;padding:0 10px;background:var(--surface)}
.grid2{display:grid;grid-template-columns:1fr 1fr;gap:12px}
.check{display:flex;gap:8px;align-items:center;font-size:13px;margin-bottom:12px}
.note{font-size:12px;color:var(--muted)}
.callout{font-size:12px;border-radius:8px;padding:8px 10px;margin-bottom:12px;background:var(--warn-soft);color:var(--warn)}
.callout.loi{background:var(--err-soft);color:var(--err)}
.callout.info{background:var(--brand-soft);color:var(--brand)}
table.t{width:100%;border-collapse:collapse;font-size:13px}
table.t th{text-align:left;font-size:11px;text-transform:uppercase;color:var(--muted);font-weight:600;padding:8px;border-bottom:1px solid var(--line)}
table.t td{padding:8px;border-bottom:1px solid var(--line);vertical-align:top}
.pill{display:inline-flex;gap:6px;align-items:center;background:var(--surface-2);border-radius:999px;padding:3px 4px 3px 10px;font-size:12px;margin:0 6px 6px 0}
.pill button{border:0;background:none;cursor:pointer;color:var(--muted)}
pre.code{background:var(--surface-2);border-radius:8px;padding:10px;max-height:320px;overflow:auto;font-size:12px;margin:0;white-space:pre-wrap}
.modal{position:fixed;inset:0;display:none;align-items:flex-start;justify-content:center;z-index:40;background:rgba(10,14,25,.45);padding:16px;overflow-y:auto}
.modal.on{display:flex}
/* margin:auto on the box: centered when there is room, otherwise the overlay
   scrolls. We used to use align-items:center with a non-scrolling overlay, so on
   short laptop screens (or with a side panel open) a box taller than the window lost
   both its title and its Save button — impossible to save. */
.modal .box{background:var(--surface);border-radius:12px;padding:20px;width:min(520px,100%);box-shadow:var(--shadow);margin:auto}
.modal .box.wide{width:min(720px,100%)}
.modal h3{margin:0 0 8px;font-size:16px}
#toast{position:fixed;left:50%;bottom:20px;transform:translateX(-50%);display:flex;flex-direction:column;gap:8px;z-index:50;width:min(520px,calc(100% - 32px))}
.toast{background:var(--text);color:var(--bg);padding:10px 14px;border-radius:8px;font-size:13px;box-shadow:var(--shadow)}
.toast.err{background:var(--err);color:#fff}
.toast.undo{display:flex;align-items:center;gap:12px}.toast.undo span{flex:1}
.toast.undo button{border:0;background:none;color:var(--brand-soft);font-weight:700;cursor:pointer;font:inherit;font-weight:700;text-decoration:underline}
.burger{display:none;background:none;border:0;color:#fff;font-size:20px;cursor:pointer}
.hbtn{height:34px;border-radius:999px;border:1px solid rgba(255,255,255,.35);background:none;color:#fff;padding:0 12px;cursor:pointer;white-space:nowrap}
.hbtn:hover{background:rgba(255,255,255,.12)}
.app{display:grid;grid-template-columns:220px 1fr;min-height:calc(100vh - 56px)}
nav{background:var(--surface);border-right:1px solid var(--line);padding:16px 10px;position:sticky;top:56px;height:calc(100vh - 56px);overflow:auto}
nav h4{font-size:11px;text-transform:uppercase;letter-spacing:.5px;color:var(--muted);margin:16px 10px 6px}
nav h4:first-child{margin-top:0}
.nav-i{display:flex;justify-content:space-between;align-items:center;width:100%;text-align:left;border:0;background:none;padding:7px 10px;border-radius:8px;cursor:pointer;color:var(--text)}
.nav-i:hover{background:var(--surface-2)}
.nav-i[aria-current="true"]{background:var(--brand-soft);color:var(--brand);font-weight:600}
/* Live demo: locked menu items and their page (sample rows, blurred, behind an explanation). */
.nav-lock{color:var(--muted)}.nav-lock .n svg.ic{width:13px;height:13px;opacity:.7}
.lk-box{position:relative;min-height:420px;border:1px solid var(--line);border-radius:var(--radius);overflow:hidden;background:var(--surface)}
.lk-bg{filter:blur(2.5px) grayscale(.3);opacity:.55;pointer-events:none;user-select:none;padding:14px}
.lk-bar{display:flex;gap:8px;justify-content:flex-end;margin-bottom:12px}.lk-bar span{width:90px;height:30px;border-radius:8px;background:var(--surface-2)}.lk-bar span.pri{background:var(--brand)}
.lk-t{width:100%;border-collapse:collapse;font-size:13px}.lk-t th,.lk-t td{padding:10px;border-bottom:1px solid var(--line);text-align:left}.lk-t th{color:var(--muted);font-size:11.5px;text-transform:uppercase}
.lk-card{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);width:min(460px,calc(100% - 32px));background:var(--surface);border:1px solid var(--line);border-radius:14px;box-shadow:0 18px 50px rgba(15,20,40,.18);padding:22px 24px;text-align:center}
.lk-card h3{margin:8px 0 6px;font-size:17px;color:var(--text)}.lk-card p{margin:0 0 10px;line-height:1.5;color:var(--text)}.lk-card p.note{color:var(--muted)}.lk-ic{display:inline-flex;width:40px;height:40px;border-radius:50%;background:var(--brand-soft);color:var(--brand);align-items:center;justify-content:center}.lk-ic svg.ic{width:20px;height:20px}
.lk-card p.lk-doc a{font-weight:600}
.lk-act{display:flex;gap:8px;justify-content:center;flex-wrap:wrap;margin-top:12px}
.nav-i .n{font-size:12px;color:var(--muted)}
.nav-i .n-bad{display:inline-block;min-width:18px;padding:0 6px;border-radius:9px;background:var(--err);color:#fff;font-weight:700;text-align:center}
a.nav-i{text-decoration:none}
.view{display:none}.view.on{display:block}
/* Frame pages (Connections, Telegram): fill the whole main area, no padding so the child page aligns itself. */
.view.khung.on{margin:-20px -24px -48px}.khung-f{display:block;width:100%;border:0;height:calc(100vh - 70px);background:var(--bg)}
.row[data-row]{cursor:pointer}.row[data-row]:hover{border-color:var(--brand)}
#catTabs{margin-left:6px}#catTabs[hidden]{display:none}
.seg{display:inline-flex;border:1px solid var(--line);border-radius:8px;overflow:hidden}
.seg button{border:0;background:var(--surface);padding:6px 12px;cursor:pointer;font-size:13px;color:var(--text)}
.seg button[aria-pressed="true"]{background:var(--brand);color:var(--brand-ink)}
.steps{display:flex;gap:6px;font-size:12px;color:var(--muted);margin-bottom:12px;flex-wrap:wrap}
.steps b{color:var(--text)}
.drop{border:2px dashed var(--line);border-radius:var(--radius);padding:18px;text-align:center;color:var(--muted);margin-bottom:12px}
.kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:12px;margin-bottom:16px}
.kpi{background:var(--surface);border:1px solid var(--line);border-radius:var(--radius);padding:12px 14px}
.kpi b{display:block;font-size:22px}.kpi span{font-size:12px;color:var(--muted)}
.hbar{display:grid;grid-template-columns:200px 1fr 50px;gap:10px;align-items:center;font-size:13px;padding:5px 0}
.hbar .tr{height:10px;background:var(--surface-2);border-radius:5px;overflow:hidden}
.hbar .tr i{display:block;height:100%;background:var(--brand);border-radius:5px}
.hbar .lbl{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.dim{opacity:.55}
.nk{list-style:none;padding:0;margin:0}
.nk li{padding:8px 0;border-top:1px solid var(--line);font-size:13px}
.nk li:first-child{border-top:0}
.radios{display:flex;gap:20px;flex-wrap:wrap}
.radios .check{margin:0}
/* Seven items in one row, wrapping when narrow. */
.thutuan{display:grid;grid-template-columns:repeat(auto-fill,minmax(104px,1fr));gap:2px 10px}
.thutuan .check{margin:0}
/* One block per schedule rule. A disabled block still shows the time field (dimmed) so it can be set before enabling. */
/* A schedule that is not enabled HIDES its body entirely, not dimmed: showing the time field and 7 weekday ticks of
   a disabled schedule only lengthens the page and makes readers think those fields do something.
   With everything off, the whole schedule frame shrinks to three lines. */
.luat{border:1px solid var(--line);border-radius:8px;padding:9px 12px;margin-bottom:8px}
.luat.on{border-color:var(--brand);background:var(--brand-soft);padding-bottom:12px;margin-bottom:12px}
.luat>.check{margin-bottom:0}
.luat-than{margin-top:10px}
.luat:not(.on) .luat-than{display:none}
.luat .field{margin-bottom:0}
.luat .field+.field{margin-top:10px}
.vnhom{display:inline-flex;align-items:center;gap:7px}
.magon{font-size:11px;color:var(--muted);background:var(--surface-2);padding:1px 5px;border-radius:4px}
.chips{display:flex;flex-wrap:wrap;gap:6px;margin-top:8px}
.chip{font-size:12px;background:var(--surface-2);border:1px solid var(--line);border-radius:999px;padding:2px 9px}
.chip.cho{border-style:dashed;color:var(--warn)}
.chip i{font-style:normal;opacity:.7}
.lk{border:0;background:0;padding:0;color:var(--brand);cursor:pointer;font:inherit;text-align:left}
.lk:hover{text-decoration:underline}
.luu-ghim{position:sticky;bottom:0;background:var(--surface);padding:10px 0;border-top:1px solid var(--line);z-index:2}
svg.ic{width:16px;height:16px;stroke:currentColor;fill:none;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round;flex:0 0 auto}
.nav-i span:first-child{display:flex;align-items:center;gap:9px}
.avatar{width:32px;height:32px;border-radius:50%;background:rgba(255,255,255,.2);color:#fff;border:1px solid rgba(255,255,255,.35);font-size:12px;font-weight:700;cursor:pointer;display:flex;align-items:center;justify-content:center}
.lang-pick{font:inherit;padding:3px 6px;border:1px solid var(--line);border-radius:6px;background:var(--surface);color:var(--text)}
.menu{position:absolute;right:16px;top:52px;background:var(--surface);border:1px solid var(--line);border-radius:10px;box-shadow:var(--shadow);padding:10px 14px;z-index:40;display:none;min-width:240px}
.menu.on{display:block}
.menu b{display:block;font-size:13px}
.menu .note{margin:2px 0 0}
#meMenu{padding:6px 0;min-width:260px;max-width:320px}
#meMenu .mh{display:flex;gap:12px;align-items:center;padding:10px 16px 12px}
#meMenu .mh>div{min-width:0}
#meMenu .mav{flex:none;width:40px;height:40px;border-radius:50%;background:var(--brand-soft);color:var(--brand);display:inline-flex;align-items:center;justify-content:center;font-weight:700;font-size:15px}
#meMenu .mh b{font-size:14px}#meMenu .mm-mail{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#meMenu .mg{border-top:1px solid var(--line);padding:4px 0}
#meMenu .mi{display:flex;align-items:center;gap:10px;padding:7px 16px;color:var(--text);text-decoration:none;font-size:13.5px;cursor:pointer}
#meMenu .mi:hover{background:var(--surface-2)}#meMenu .mi svg.ic{width:16px;height:16px;flex:none;color:var(--muted)}
#meMenu .mi.pri{color:var(--brand);font-weight:600}#meMenu .mi.pri svg.ic{color:var(--brand)}
#meMenu .lang-row{cursor:default}#meMenu .lang-row #langSlot{margin-left:auto}#meMenu .lang-row select{font-size:12.5px;padding:2px 4px}
#meMenu .mk{padding:4px 16px 6px 42px;font-size:12px;color:var(--muted)}#meMenu kbd{font:11px ui-monospace,Consolas,monospace;border:1px solid var(--line);border-radius:4px;padding:0 4px;background:var(--surface-2)}
#meMenu .mfoot{border-top:1px solid var(--line);padding:8px 16px 4px;font-size:11.5px;color:var(--muted)}#meMenu .mfoot a{color:var(--muted);text-decoration:none}#meMenu .mfoot a:hover{color:var(--text);text-decoration:underline}
.more{position:relative}
.more-menu{position:absolute;right:0;top:36px;background:var(--surface);border:1px solid var(--line);border-radius:10px;box-shadow:var(--shadow);padding:6px;z-index:30;display:none;min-width:170px}
.more-menu.on{display:block}
.more-menu button,.more-menu a{text-decoration:none;box-sizing:border-box;display:flex;width:100%;gap:8px;align-items:center;border:0;background:none;color:var(--text);padding:8px 10px;border-radius:7px;cursor:pointer;text-align:left;font-size:13px}
.more-menu button:hover,.more-menu a:hover{background:var(--surface-2)}
.more-menu button.danger{color:var(--err)}
details.tech{border-top:1px solid var(--line);margin-top:12px;padding-top:8px}
details.tech summary{cursor:pointer;font-size:12px;color:var(--muted);list-style:none}
details.tech summary::-webkit-details-marker{display:none}
details.tech summary::before{content:"▸ ";font-size:10px}
details.tech[open] summary::before{content:"▾ "}
details.tech .note{margin:8px 0 0}
details.tech code{background:var(--surface-2);padding:1px 5px;border-radius:4px}
@media (max-width:860px){
  main{padding:16px}.view.khung.on{margin:-16px}.me{display:none}.row{grid-template-columns:1fr;gap:8px}.grid2{grid-template-columns:1fr}
  .app{grid-template-columns:1fr}
  nav{position:fixed;left:0;top:56px;width:240px;z-index:28;transform:translateX(-100%);transition:.2s;box-shadow:8px 0 24px rgba(0,0,0,.15)}
  nav.on{transform:none}
  .burger{display:block}
  .hbar{grid-template-columns:110px 1fr 40px}
  /* Open side menu dims the page; a tap on the dimmed part only closes the menu (see the click handler) —
     before 13.12.2026 that tap went through and opened whatever row sat underneath. */
  nav.on + main::after{content:'';position:fixed;inset:56px 0 0 0;background:rgba(10,14,25,.45);z-index:27}
  /* Catalog toolbar: the three pickers share rows instead of one row each, so the list starts higher. */
  .toolbar .sel{flex:1 1 calc(50% - 8px);min-width:0!important}
  /* Two KPI cards per row on a phone instead of one long column (Usage had 7 stacked cards). */
  .kpis{grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:8px}
}
/* Touch screens: buttons at least ~36–40px high so a finger hits the right one. */
@media (pointer:coarse){
  .btn.sm{height:36px;padding:0 12px}
  .x-btn{min-width:40px;min-height:40px}
}

/* ── "Add report" dialog (Khoa's mockup 18.11.2026) — every color comes from variables, works in dark mode too ── */
.ar-scrim{position:fixed;inset:0;background:rgba(10,14,25,.55);display:none;align-items:center;justify-content:center;padding:16px;z-index:50}
.ar-scrim.on{display:flex}
.ar-box{background:var(--surface);color:var(--text);border:1px solid var(--line);border-radius:14px;width:min(560px,100%);max-height:calc(100vh - 32px);display:flex;flex-direction:column;box-shadow:0 20px 50px rgba(0,0,0,.35);font-size:14px}
.ar-head{padding:20px 24px 8px;display:flex;align-items:flex-start;gap:10px}
.ar-head h3{margin:0;font-size:17px;flex:1}
.ar-head p{margin:4px 0 0;font-size:13px;color:var(--muted)}
.ar-back{border:0;background:none;width:30px;height:30px;border-radius:8px;cursor:pointer;color:var(--muted);display:none;place-items:center;margin:-3px 0 0 -6px}
.ar-back:hover{background:var(--surface-2);color:var(--text)}
.ar-scrim.s2 .ar-back{display:grid}
.ar-x{border:0;background:none;width:30px;height:30px;border-radius:8px;cursor:pointer;color:var(--muted);font-size:18px;margin:-3px -6px 0 0}
.ar-x:hover{background:var(--surface-2)}
.ar-body{padding:12px 24px 4px;overflow:auto}
.ar-foot{padding:16px 24px 20px;display:flex;gap:8px;justify-content:flex-end;align-items:center}
.ar-foot .sp{flex:1;font-size:12px;color:var(--muted);min-width:0}
.ar-btn{height:36px;padding:0 16px;border-radius:8px;border:1px solid var(--line);background:var(--surface);color:var(--text);cursor:pointer;font:inherit;font-weight:500}
.ar-btn:hover{border-color:var(--brand);color:var(--brand)}
.ar-btn.pri{background:var(--brand);border-color:var(--brand);color:var(--brand-ink)}
.ar-btn.pri:hover{filter:brightness(1.08);color:var(--brand-ink)}
.ar-btn:disabled{opacity:.45;cursor:not-allowed;filter:none}
.ar-opts{display:grid;gap:10px}
.ar-opt{display:grid;grid-template-columns:44px 1fr 20px;gap:14px;align-items:center;text-align:left;width:100%;padding:16px;border:1.5px solid var(--line);border-radius:12px;background:var(--surface);cursor:pointer;font:inherit;color:inherit;transition:.15s}
.ar-opt:hover{border-color:var(--brand);background:var(--brand-soft)}
.ar-opt:focus-visible{outline:2px solid var(--brand);outline-offset:2px}
.ar-ico{width:44px;height:44px;border-radius:10px;background:var(--brand-soft);color:var(--brand);display:grid;place-items:center}
.ar-ico svg{width:22px;height:22px}
.ar-opt b{display:block;font-size:14px;margin-bottom:2px;color:var(--text)}
.ar-opt .d{display:block;font-size:13px;color:var(--muted);line-height:1.45}
.ar-opt .tag{display:inline-block;margin-top:6px;font-size:11px;font-weight:600;padding:2px 8px;border-radius:999px;background:var(--surface-2);color:var(--muted)}
.ar-chev{color:var(--muted)}
.ar-pane{display:none}.ar-pane.on{display:block}
.ar-f{margin-bottom:14px}
.ar-f label{display:block;font-size:13px;font-weight:600;margin-bottom:6px}
.ar-f label i{font-style:normal;font-weight:400;color:var(--muted)}
.ar-f input[type=text],.ar-f input[type=date]{width:100%;height:38px;border:1px solid var(--line);border-radius:8px;padding:0 12px;font:inherit;background:var(--surface);color:var(--text)}
.ar-f input:focus{outline:none;border-color:var(--brand);box-shadow:0 0 0 3px var(--brand-soft)}
.ar-f .h{font-size:12px;color:var(--muted);margin-top:5px}
.ar-f .h.e{color:var(--err)}.ar-f .h.ok{color:var(--ok)}
.ar-f.bad input{border-color:var(--err)}
.ar-row{display:grid;grid-template-columns:1fr 1fr;gap:12px}
.ar-id input{text-transform:uppercase;font-family:ui-monospace,Menlo,Consolas,monospace;letter-spacing:.3px}
.ar-note{display:flex;gap:10px;font-size:12.5px;line-height:1.5;background:var(--warn-soft);color:var(--warn);border-radius:8px;padding:10px 12px;margin-bottom:14px}
.ar-note svg{flex:none;width:16px;height:16px;margin-top:2px}
details.ar-tech{font-size:12px;color:var(--muted);margin:4px 0 8px}
details.ar-tech summary{cursor:pointer}
details.ar-tech code{background:var(--surface-2);padding:1px 5px;border-radius:4px}
.ar-f label.fp-zone{display:flex;margin:0;font-weight:400;font-size:13px}
.fp input[type=file]{position:absolute;width:1px;height:1px;opacity:0;pointer-events:none}
.fp-zone{display:flex;align-items:center;gap:12px;padding:14px 16px;border:1.5px dashed var(--line);border-radius:10px;cursor:pointer;transition:.15s;background:var(--surface)}
.fp-zone:hover,.fp.over .fp-zone{border-color:var(--brand);background:var(--brand-soft)}
.fp input:focus-visible + .fp-zone{outline:2px solid var(--brand);outline-offset:2px}
.fp-ico{flex:none;width:36px;height:36px;border-radius:8px;display:grid;place-items:center;background:var(--brand-soft);color:var(--brand)}
.fp-ico svg{width:18px;height:18px}
.fp-txt{flex:1;min-width:0;font-size:13px;line-height:1.4}
.fp-txt b{color:var(--brand);font-weight:600}
.fp-hint{display:block;font-size:12px;color:var(--muted)}
.fp.has .fp-zone{border-style:solid;cursor:default}
.fp-name{display:block;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.fp-x{flex:none;border:0;background:none;color:var(--muted);font-size:13px;cursor:pointer;padding:6px 8px;border-radius:6px}
.fp-x:hover{background:var(--surface-2);color:var(--err)}
.fp-err{display:none;margin-top:6px;font-size:12px;color:var(--err)}
.fp.bad .fp-zone{border-color:var(--err)}.fp.bad .fp-err{display:block}
.ar-prog{height:6px;border-radius:999px;background:var(--surface-2);overflow:hidden;margin-top:6px}
.ar-prog i{display:block;height:100%;background:var(--brand);width:0;transition:width .2s}
@media (max-width:520px){.ar-row{grid-template-columns:1fr}.ar-head,.ar-body,.ar-foot{padding-left:16px;padding-right:16px}}
`;

// Code that runs in the browser. Written as a function then turned into a string: backticks are fine in here.
function clientMain() {
  'use strict';
  var $ = function (s) { return document.querySelector(s); };
  var $$ = function (s) { return [].slice.call(document.querySelectorAll(s)); };
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]; }); };
  var S = { data: null, cur: null, tab: 'data', q: '', viewers: [], view: 'catalog', sort: (function () { try { return localStorage.getItem('dixi-sort') || 'fresh'; } catch (e) { return 'fresh'; } })(), sig: '' };

  function toast(msg, err) {
    var e = document.createElement('div');
    e.className = 'toast' + (err ? ' err' : '');
    e.textContent = msg;
    $('#toast').appendChild(e);
    setTimeout(function () { e.remove(); }, 4500);
  }
  /** A toast with one action (Undo) that stays ~10 s — the quickest way back from a mistaken delete. */
  window.DIXI_TOAST = toast;
  window.DIXI_GO = function (v) { closeDrawer(); go(v); };
  window.DIXI_OPEN = function (id, tab) { openDrawer(id, tab); };
  function toastHoanTac(msg, nhan, lam) {
    var e = document.createElement('div');
    e.className = 'toast undo';
    var sp = document.createElement('span'); sp.textContent = msg;
    var bt = document.createElement('button'); bt.type = 'button'; bt.textContent = nhan;
    bt.onclick = function () { e.remove(); lam(); };
    e.appendChild(sp); e.appendChild(bt);
    $('#toast').appendChild(e);
    setTimeout(function () { e.remove(); }, 10000);
  }
  function mb(n) { return n ? (n / 1048576).toFixed(n > 10485760 ? 0 : 1) + ' MB' : ''; }
  /** Machine timestamp (epoch ms) → ISO string in VIETNAM TIME.
   *  The ONLY place the client converts a machine timestamp to a date/time. A bare `toISOString()` gives
   *  UTC: the period table once showed 02:44 while the app's own log said 09:44 — 7 hours off.
   *  And the DATE shifts too, not just the time: a build at 03:00 Vietnam time showed as
   *  20:00 the previous day. The 09:30 schedule did not hit it yet; early-morning builds hit it at once.
   *  The server already has vnStamp doing exactly this; this is the client version. */
  function vnISO(ms) { return ms ? new Date(Number(ms) + dixiOff(ms)).toISOString() : ''; }

  // ── How we write for readers ────────────────────────────────────────────────
  // Dates are always dd/mm/yyyy (never mixing 2026-11-18 with 18/11/2026), times always 24-hour
  // (never let the browser produce "09:30 AM"), report codes always uppercase.
  function fmtD(iso) {
    if (!iso || !/^\d{4}-\d{2}-\d{2}/.test(iso)) return iso || '';
    var gio = iso.length === 15 && iso.charAt(10) === 'T' ? ' ' + iso.slice(11, 13) + ':' + iso.slice(13) : '';   // a run kept on its own
    return iso.slice(8, 10) + '/' + iso.slice(5, 7) + '/' + iso.slice(0, 4) + gio;
  }
  /** Name of one version in a list: the day, plus the time when the day has several. */
  function tenKy(p) { return fmtD(p.day || p.date) + (p.ten ? ' · ' + p.ten : ''); }
  function fmtDM(iso) { return !iso ? '' : iso.slice(8, 10) + '/' + iso.slice(5, 7); }
  function clock(ms) { return ms ? vnISO(ms).slice(11, 16) : ''; }
  /** Machine timestamp (epoch ms) → Vietnam time. Same day needs only the time; another day must
   *  include the date, otherwise 09:30 yesterday looks exactly like today. */
  function gioMs(ms) {
    if (!ms) return '';
    var x = vnISO(ms);
    var d = x.slice(0, 10), t = x.slice(11, 16);
    return d === (S.data.env || {}).today ? t : d.slice(8, 10) + '/' + d.slice(5, 7) + ' ' + t;
  }
  // The ONLY place that prints a report code on screen — change it here and all 13 callers change.
  function ma(id) {
    var g = String(id || '').replace(/-preview$/, '');
    var r = S.data ? rep(g) : null;
    if (r && r.ma) return r.ma;
    var m = (S.data && S.data.maMap) || {};
    return m[g] || g.toUpperCase();
  }
  /** "Today" / "Yesterday" / "5 days ago" — easier to read than "Period 2026-11-18 · 0 days". */
  function tuoiKy(period) {
    var n = ageDays(period);
    if (n === null) return '';
    if (n === 0) return 'Today';
    if (n === 1) return 'Yesterday';
    return n + ' days';                     // the label color already says old or fresh
  }
  // Single-color line icons, drawn directly in SVG. No emoji (each machine renders differently) and
  // no external icon set — the app runs in a sandbox with no internet access.
  var ICON = {
    layout: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 9h18M9 21V9"/>',
    person: '<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 3.6-7 8-7s8 3 8 7"/>',
    pulse: '<path d="M3 12h4l3-8 4 16 3-8h4"/>',
    cal: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>',
    list: '<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>',
    thu: '<path d="M10 2v7.5L4.6 18A2 2 0 0 0 6.3 21h11.4a2 2 0 0 0 1.7-3L14 9.5V2M8.5 2h7M7 15h10"/>',
    book: '<path d="M4 5a2 2 0 0 1 2-2h14v15H6a2 2 0 0 0-2 2zM4 20a2 2 0 0 0 2 2h14v-4M9 8h7M9 12h5"/>',
    folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
    lock: '<rect x="4" y="10" width="16" height="10" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/>',
    shield: '<path d="M12 3l8 3v6c0 4.5-3.2 7.8-8 9-4.8-1.2-8-4.5-8-9V6z"/>',
    more: '<circle cx="5" cy="12" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="19" cy="12" r="1.3"/>',
    refresh: '<path d="M21 12a9 9 0 1 1-2.6-6.4M21 3v6h-6"/>',
    gear: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.6 1.6 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.6 1.6 0 0 0-1.8-.3 1.6 1.6 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1A1.6 1.6 0 0 0 9 19.4a1.6 1.6 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.6 1.6 0 0 0 .3-1.8 1.6 1.6 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1A1.6 1.6 0 0 0 4.6 9a1.6 1.6 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.6 1.6 0 0 0 1.8.3H9a1.6 1.6 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.6 1.6 0 0 0 1 1.5 1.6 1.6 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.6 1.6 0 0 0-.3 1.8V9a1.6 1.6 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.6 1.6 0 0 0-1.5 1z"/>',
    trash: '<path d="M4 7h16M10 11v6M14 11v6M5 7l1 13a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2l1-13M9 7V4h6v3"/>',
    open: '<path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6M15 3h6v6M10 14L21 3"/>',
    chart: '<path d="M3 3v18h18M7 15v3M12 10v8M17 6v12"/>',
    send: '<path d="M22 2 11 13M22 2l-7 20-4-9-9-4 20-7z"/>',
    link: '<path d="M10 14a4.5 4.5 0 0 0 6.4 0l3.2-3.2a4.5 4.5 0 0 0-6.4-6.4l-1.1 1.1"/><path d="M14 10a4.5 4.5 0 0 0-6.4 0l-3.2 3.2a4.5 4.5 0 0 0 6.4 6.4l1.1-1.1"/>',
    upload: '<path d="M12 16V4M7 9l5-5 5 5"/><path d="M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3"/>',
    download: '<path d="M12 4v12M7 11l5 5 5-5"/><path d="M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3"/>',
    doc: '<path d="M6 9V3h12v6"/><rect x="3" y="9" width="18" height="8" rx="2"/><path d="M7 14h10v7H7z"/>',
    form: '<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 8h8M8 12h8M8 16h5"/>',
    explore: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.5 15.5 21 21M8 12.5v-2M10.5 12.5v-4M13 12.5v-3"/>',
    db: '<ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v14c0 1.7 3.6 3 8 3s8-1.3 8-3V5M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3"/>',
    users: '<path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8M23 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/>',
    globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>',
    help: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6V14M12 17.5h.01"/>',
    spark: '<path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5 18 18M6 18l2.5-2.5M15.5 8.5 18 6"/>',
    out: '<path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3M10 17l5-5-5-5M15 12H4"/>',
  };
  function ic(name) { return '<svg class="ic" viewBox="0 0 24 24">' + (ICON[name] || '') + '</svg>'; }
  function post(path, body) {
    return fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body || {}) })
      .then(function (r) { return r.json().then(function (j) { if (!r.ok) throw new Error(j.error || ('HTTP ' + r.status)); return j; }); });
  }
  function load() {
    return fetch('_cockpit').then(function (r) { return r.json(); }).then(function (d) {
      var sig = JSON.stringify(d);
      if (sig === S.sig) return d;          // nothing changed, no redraw — keep whatever is being typed
      S.sig = sig; S.data = d;
      render();
      // While a file is uploading do NOT redraw the Manage drawer: a redraw loses the progress bar,
      // loses the selected file too, and the user thinks it broke.
      if (S.cur && !S.uploading) renderDrawer();
      return d;
    }).catch(function (e) { toast('Could not read status: ' + e.message, true); });
  }
  function rep(id) { return (S.data.reports || []).filter(function (r) { return r.id === id; })[0]; }

  function phaseBadge(r) {
    var cls = r.phase === 'san-sang' ? 'b-ok' : r.phase === 'loi' ? 'b-err' : r.phase === 'dang-dung' ? 'b-warn' : 'b-mute';
    var extra = r.phase === 'dang-dung' ? '<span class="spin"></span>' : '';
    return '<span class="badge ' + cls + '">' + extra + esc(r.phaseText) + '</span>';
  }
  // Shared label for parts without a backend yet — says plainly what is needed to make it work.

  /** The sign-in address, with «rd=» set to the page the guest is on, so signing in comes back to it (a shared report,
   *  not the catalog). Only when the configured address already carries rd= (oauth2-proxy: /oauth2/start?rd=…). */
  function linkVao() {
    var u = String(window.DIXI_CFG.login || '');
    if (!/[?&]rd=/.test(u)) return u;
    var w = window.top === window ? window : window.top;
    var here = ''; try { here = w.location.pathname + w.location.search + w.location.hash; } catch (e) { here = location.pathname; }
    return u.replace(/([?&]rd=)[^&#]*/, '$1' + encodeURIComponent(here));
  }

  function render() {
    var d = S.data; if (!d) return;
    // Initials come from the display name (Account page) if set: «Khoa Nguyen» → KN; otherwise from the email.
    var tenHt = d.me.profile && d.me.profile.name;
    var tat = tenHt
      ? tenHt.split(' ').filter(Boolean).map(function (w) { return w.charAt(0); }).join('').slice(0, 2).toUpperCase()
      : String(d.me.email || '').split('@')[0].replace(/[^a-zA-Z]/g, '').slice(0, 2).toUpperCase();
    tat = tat || 'U';
    if ($('#avatar')) $('#avatar').textContent = tat;
    // Guest + a sign-in address configured → a «Sign in» button instead of the avatar.
    var vao = d.me.isGuest && window.DIXI_CFG.login;
    // style.display, not [hidden]: .btn and .avatar set their own display, which beats the hidden attribute.
    if ($('#signIn')) { $('#signIn').style.display = vao ? '' : 'none'; if (vao) $('#signIn').href = linkVao(); }
    // On Dixi's own site a guest keeps the avatar too: its menu holds the links to Pricing, Terms…
    var site = window.DIXI_CFG.site;
    if ($('#avatar')) $('#avatar').style.display = vao && !site ? 'none' : '';
    if ($('#meMenu')) {
      // Avatar menu (17.12.2026): who you are on top, then rows grouped by purpose — you (account, language), help, sign out —
      // one action per row, icon on the left. Sign out is a plain row at the end; Terms / Privacy / Security are small print.
      var cfg = window.DIXI_CFG, guest = !!d.me.isGuest;
      var vaiTro = guest ? 'Live demo · view only' : d.me.isAdmin ? 'Admin'
        : (d.reports || []).some(function (r) { return r.canManage; }) ? 'Editor' : 'Viewer';
      var row = function (icon, label, attrs, cls) { return '<a class="mi' + (cls ? ' ' + cls : '') + '" ' + attrs + '>' + ic(icon) + '<span>' + label + '</span></a>'; };
      var nhom = function (h) { return h ? '<div class="mg">' + h + '</div>' : ''; };
      $('#meMenu').innerHTML = '<div class="mh"><span class="mav">' + esc(tat) + '</span><div>'
          + '<b>' + esc(tenHt || (guest ? 'Guest' : String(d.me.email || '').split('@')[0])) + '</b>'
          + (d.me.email && !guest ? '<div class="note mm-mail" title="' + esc(d.me.email) + '">' + esc(d.me.email) + '</div>' : '')
          + '<div class="note">' + esc(vaiTro) + (cfg.org ? ' · ' + esc(cfg.org) : '') + '</div></div></div>'
        + nhom((guest ? '' : row('person', 'Account settings', 'href="#account" data-go="account"'))
          + '<label class="mi lang-row">' + ic('globe') + '<span>Language</span><span id="langSlot"></span></label>')
        + nhom(row('help', 'Help & guides', 'href="help/" target="_blank" rel="noopener"')
          + row('spark', 'Release notes', 'href="help/release-notes" target="_blank" rel="noopener"')
          + '<div class="mk">Shortcuts: <kbd>/</kbd> search · <kbd>Esc</kbd> close</div>')
        + nhom(guest
          ? (cfg.login ? row('person', 'Sign in', 'href="' + esc(linkVao()) + '" target="_top"', 'pri') : '')
          : cfg.logout ? row('out', 'Sign out', 'href="' + esc(cfg.logout) + '" target="_top"')
          : '<div class="mk">Close the browser to sign out.</div>')
        + (site ? '<div class="mfoot">' + (guest ? [['/price', 'Pricing']] : []).concat([['/terms', 'Terms'], ['/privacy', 'Privacy'], ['/security', 'Security']])
          .map(function (l) { return '<a href="' + esc(site + l[0]) + '" target="_blank" rel="noopener">' + l[1] + '</a>'; }).join(' · ') + '</div>' : '');
      // Language picker (dixi-i18n.js). The choice is kept in localStorage and also applies to Connections / Telegram.
      if (window.DIXI_I18N && $('#langSlot')) $('#langSlot').appendChild(window.DIXI_I18N.picker());
    }
    if ($('#addRep')) $('#addRep').style.display = d.me.isAdmin ? '' : 'none';
    if ($('#catMore')) $('#catMore').style.display = (d.me.isAdmin && d.env.luuBen) ? '' : 'none';
    renderRuns();
    renderNav();
    renderCatalog();
    renderMine();
    if (S.view === 'nhom') renderNhom();
    if (S.view === 'lich') renderLich();      // schedule status changes every minute, redraw on the same beat
    renderBo();                       // everyone has the Workspaces page, not only admins
    if (d.me.isAdmin) { renderAclPage(); renderAdmins(); renderSettings(); }
    if (S.view === 'trash') renderTrash();
    // First draw: if the address has #connections / #telegram (opening /connections directly also redirects here), go to that page.
    if (!S.hashXong) {
      S.hashXong = true;
      var h = { '#connections': 'conn', '#telegram': 'tele', '#shares': 'shares', '#entry': 'entry', '#portal': 'entry', '#forms': 'entry', '#health': 'health', '#channels': 'tele', '#uploads': 'entry', '#people': 'people', '#access': 'acl', '#scopes': 'scopes', '#usage': 'usage', '#schedules': 'lich', '#explore': 'explore', '#catalog': 'metrics' }[location.hash] || (/^#explore=/.test(location.hash) ? 'explore' : '');
      var chuBaoCao = (d.reports || []).some(function (r) { return r.canManage; });
      var cc = d.env.tools || {};
      // #form=<code>: a form link for signed-in colleagues — open Data entry straight on that form.
      var mf = /^#form=([a-z0-9_]+)$/.exec(location.hash);
      if (mf && cc.entry) { var fr = document.querySelector('[data-view="entry"] iframe'); if (fr) fr.setAttribute('src', 'entry#fill=' + mf[1]); h = 'entry'; }
      // #explore / #explore=<view>: anyone signed in (the page itself says what they may explore — models shared with them).
      if (h && (d.me.isAdmin || (h === 'shares' && chuBaoCao) || (h === 'entry' && cc.entry) || (h === 'metrics' && cc.metrics) || h === 'explore')) go(h);
      // From the ⓘ of a report: «See where it comes from» → the Data tab, on that number.
      else if (/^#data=/.test(location.hash)) {
        var md = /^#data=([a-z0-9-]+)(?::([a-z0-9_]+))?$/.exec(location.hash);
        if (md && rep(md[1]) && rep(md[1]).canManage) { if (window.DIXI_DATA && md[2]) window.DIXI_DATA.want(md[1], md[2]); openDrawer(md[1], 'model'); }
        else toast('You need edit access on this report.', true);
        try { history.replaceState(null, '', location.pathname + location.search); } catch (e) {}
      }
      else if (/^#activity=/.test(location.hash)) {
        var ma0 = location.hash.slice(10);
        if (rep(ma0) && rep(ma0).canManage) openDrawer(ma0, 'act'); else toast('You need edit access on this report.', true);
        try { history.replaceState(null, '', location.pathname + location.search); } catch (e) {}
      }
      else if (location.hash === '#account' && !d.me.isGuest) go('account');
      else if (/^#ai(=DB-\d+-v\d+)?$/.test(location.hash) && !d.me.isGuest) {   // «Build with AI», linked from the builder with the layout to draw
        moAI(location.hash.slice(4)); try { history.replaceState(null, '', location.pathname + location.search); } catch (e) {}
      } else if (location.hash === '#ai-connect' && !d.me.isGuest) moKetNoi();
      else if (!h && d.me.profile && d.me.profile.start && d.me.profile.start !== S.view) go(d.me.profile.start);
    }
  }

  function renderRuns() {
    // The Usage page only draws when opened; the «Builds in flight» table would freeze while the chip strip at
    // the top keeps moving. When a run starts or ends, redraw that page — compare by the list's SIGNATURE,
    // not by the minute, otherwise «Loading…» would flash once every minute.
    var dauDS = ((S.data.env || {}).dsDung || [])
      .map(function (x) { return x.id + '|' + x.ky + '|' + x.trangThai; }).sort().join(',');
    if (S.view === 'usage' && S._dauDS !== undefined && S._dauDS !== dauDS) renderUsage();
    S._dauDS = dauDS;
    var running = (S.data.reports || []).filter(function (r) { return r.phase === 'dang-dung' || r.phase === 'cho-dung'; });
    var runs = $('#runs');
    runs.className = running.length ? 'on' : '';
    var dd = (S.data.env || {}).dangDung;
    // Show the budget right away: seeing «2/3 · 1.078/2.200 MB» tells you why the third one has to wait.
    var tom = dd && dd.so ? '<span class="run-chip"><b>' + dd.so + '/' + dd.tranSo + ' running</b> · '
      + dd.mb.toLocaleString('vi-VN') + '/' + dd.tranMb.toLocaleString('vi-VN') + ' MB</span>' : '';
    runs.innerHTML = tom + running.map(function (r) {
      // One chip PER PERIOD. Merging two periods into one chip, you cannot tell which period Stop stops, and
      // the running time is wrong too: the two runs started at different times.
      var ds = r.chay || [];
      if (!ds.length) {           // waiting for its turn, no run record yet
        return '<span class="run-chip"><span class="spin"></span><b>' + esc(r.title) + '</b> · '
          + esc(r.phaseText) + (r.step ? ' · ' + esc(r.step.slice(0, 80)) : '') + '</span>';
      }
      return ds.map(function (l) {
        var phut = l.startedAt ? Math.round((Date.now() - l.startedAt) / 60000) : 0;
        return '<span class="run-chip"><span class="spin"></span><b>' + esc(r.title) + '</b>'
          + ' <span class="ky">' + esc(fmtDM(l.ky)) + '</span>'
          + (l.startedAt ? ' · ' + phut + ' min' : '')
          + (l.step ? ' · ' + esc(String(l.step).slice(0, 60)) : '')
          + (r.canManage
            ? '<button class="run-stop" type="button" data-stop="' + esc(r.id) + '"'
              + ' data-stopky="' + esc(l.ky) + '" title="Stop this run"'
              + ' aria-label="Stop run ' + esc(r.title) + ' ' + esc(fmtDM(l.ky)) + '">■</button>'
            : '')
          + '</span>';
      }).join('');
    }).join('');
  }

  /** Drafts are a tab of Reports, so the «Reports» item stays highlighted on the Drafts tab. */
  function navDangMo(view) {
    return S.view === view || (view === 'catalog' && (S.view === 'preview' || S.view === 'tools'))
      || (view === 'people' && (S.view === 'acl' || S.view === 'admins' || S.view === 'scopes'));
  }
  /** Built-in tools shown as cards on the Tools page, for the people who may use them.
   *  Only TOOLS go here: a form is data made with the Forms tool, so it is listed inside Forms, not here. */
  function toolSan(d) {
    var t = (d && d.env && d.env.tools) || {}, ds = [];
    var dem = function (n, mot, nhieu) { return n + ' ' + (n === 1 ? mot : nhieu); };
    // Dashboard Builder (D1, 12.12.2026): a full-page tool, opens in its own tab.
    if (t.builder) {
      var bs = t.builderStats || { dashboards: 0, versions: 0 };
      ds.push({ href: 'builder/', icon: 'chart', ten: 'Dashboard Builder', moTa: 'Design dashboards from chart and layout templates, save versions and build them with AI.',
        dem: [dem(bs.dashboards, 'dashboard', 'dashboards'), dem(bs.versions, 'version', 'versions')] });
    }
    if (t.entry) ds.push({ view: 'entry', icon: 'form', ten: 'Data entry', moTa: 'Users upload Excel or CSV files, or fill in a form. Every row is checked and available to reports.',
      dem: [dem(t.entryCount || 0, 'item', 'items')] });
    return ds;
  }
  // Frame pages ask the cockpit to open another view, e.g. {dixi:'open', view:'entry', frame:'entry#fill=…'}.
  window.addEventListener('message', function (e) {
    if (e.origin !== location.origin || !e.data || e.data.dixi !== 'open') return;
    var KH = { entry: 1 };
    if (!KH[e.data.view]) return;
    go(e.data.view);
    var f = document.querySelector('[data-view="' + e.data.view + '"] iframe');
    if (f && /^[a-z]+#[a-z0-9_=-]*$/.test(String(e.data.frame || ''))) f.setAttribute('src', e.data.frame);
  });
  function navBtn(view, icon, label, n) {
    return '<button class="nav-i" data-go="' + view + '" aria-current="' + (navDangMo(view) ? 'true' : 'false') + '">'
      + '<span>' + ic(icon) + esc(label) + '</span><span class="n">' + (n === '' ? '' : n) + '</span></button>';
  }
  /** One menu group: heading + items. A group with no visible item is not drawn at all. */
  function navNhom(tieuDe, html) { return html ? '<h4>' + esc(tieuDe) + '</h4><div>' + html + '</div>' : ''; }
  /** Menu (14.12.2026, Khoa): five groups named by what is inside them - REPORTS, DATA, AUTOMATION, SHARING,
   *  SYSTEM. Design rules, kept for every future item:
   *   1. 2-4 items per group, no group of one; a variant of a page is a TAB of that page, not a new item.
   *   2. One icon per item, never reused.
   *   3. A number has one of two meanings only: grey = how many objects the page lists; red = problems to
   *      handle (Health). Nothing else gets a number.
   *   4. Hidden by role, never shown greyed out: viewers see REPORTS; editors also see the builder and DATA;
   *      admins see everything. Kept from Khoa's earlier calls: Workspaces and Schedules ALWAYS show
   *      (12.12.2026), Workspaces first (01.12.2026).
   *   5. Daily items on top, settings at the bottom. */
  /** A menu item of the live demo that a guest sees but cannot use: it opens the locked page of that feature. */
  function navLock(key, icon, label) {
    return '<button class="nav-i nav-lock" data-go="lock" data-lock="' + key + '" aria-current="' + (S.view === 'lock' && S.lock === key ? 'true' : 'false') + '" title="Locked in the live demo">'
      + '<span>' + ic(icon) + esc(label) + '</span><span class="n">' + ic('lock') + '</span></button>';
  }
  /** Live demo (guest): the same menu as an admin. Reports, dashboards, Explore and the Builder work on sample data;
   *  the rest shows what it does, greyed out, with a lock. The server refuses every write of a guest anyway. */
  function renderNavGuest(d) {
    var all = d.reports || [], t = d.env.tools || {}, L = navLock;
    var boXem = (d.bos || []).filter(function (b) { return (b.items || []).length; });
    $('#nav').innerHTML = navNhom('Reports',
        navBtn('bo', 'folder', 'Workspaces', boXem.length)
        + navBtn('catalog', 'list', 'Reports', all.length)
        + (t.builder ? '<a class="nav-i" href="builder/"><span>' + ic('layout') + 'Dashboard builder</span><span class="n"></span></a>' : ''))
      + navNhom('Data', L('conn', 'db', 'Connections') + navBtn('explore', 'explore', 'Explore', '') + L('entry', 'form', 'Data entry'))
      + navNhom('Automation', L('lich', 'cal', 'Schedules') + L('tele', 'send', 'Channels'))
      + navNhom('Sharing', L('people', 'person', 'People') + L('nhom', 'users', 'Groups') + L('shares', 'link', 'Share links'))
      + navNhom('System', L('health', 'pulse', 'Health') + L('usage', 'chart', 'Usage') + L('trash', 'trash', 'Trash') + L('settings', 'gear', 'Settings'));
  }
  // What each locked page says, and the sample rows drawn (blurred) behind the card. Sample names only (Harbor Lane).
  // g = the setup guide (help.js, docs/customer) the card links to: how to do this in your own copy.
  var LOCKS = {
    conn: { t: 'Connections', g: 'connect-your-data', d: 'Connect Postgres, SQL Server, MySQL, Snowflake, Databricks, BigQuery, Google Sheets, Excel 365 or a CSV / JSON link. Passwords are encrypted and never shown again. Reports read data through a read-only account.',
      h: ['Connection', 'Type', 'Status', 'Used by'], r: [['Sales warehouse', 'Postgres', 'OK · tested 09:30', 'Weekly sales review'], ['Store budget', 'Google Sheets', 'OK', 'Store scorecard'], ['Inventory', 'SQL Server', 'OK', 'Inventory health'], ['Finance lake', 'Databricks', 'OK', '—']] },
    entry: { t: 'Data entry', g: 'connect-your-data#data-entry-upload-a-file-or-fill-in-a-form', d: 'Teams upload Excel or CSV files, or fill in a web form: targets, weekly stock counts, price lists. Every row is checked before it is saved, recorded with its author, and available to reports.',
      h: ['Name', 'Rows', 'Last entry', 'Source'], r: [['Store targets 2027', '1,240', '15/12 08:10', 'Excel file'], ['Weekly stock count', '42', 'today', 'Form'], ['Price list', '9,812', '12/12 10:05', 'Excel file']] },
    lich: { t: 'Schedules', d: 'Refresh each report daily, weekly or monthly. Past periods are retained, so viewers can open last month as it was reported.',
      h: ['Report', 'Schedule', 'Retention', 'Next run'], r: [['Weekly sales review', 'Mondays 07:30', 'every week', 'Mon 22/12'], ['Store scorecard', 'daily 09:30', '24 periods', 'tomorrow'], ['Inventory health', 'daily 06:00', '24 periods', 'tomorrow']] },
    tele: { t: 'Channels', d: 'Send reports by email or Telegram after each refresh, with key figures in the message and a link to the report.',
      h: ['Channel', 'Kind', 'Reports'], r: [['Store managers', 'Email · 38 people', 'Store scorecard'], ['Leadership', 'Telegram group', 'Weekly sales review']] },
    people: { t: 'People', d: 'Viewers are free of charge. Grant edit and owner access per report, to individual people or groups.',
      h: ['Person', 'Role', 'Reports', 'Last seen'], r: [['ana@harborlane.example', 'Admin', 'all', 'today'], ['ben@harborlane.example', 'Editor', '4', 'yesterday'], ['store.manager.12@harborlane.example', 'Viewer', '2', 'today']] },
    nhom: { t: 'Groups', d: 'Grant access to an entire team at once, such as store managers, finance or leadership. Access follows the group membership.',
      h: ['Group', 'People', 'Reports'], r: [['Store managers', '38', '3'], ['Finance', '6', '9'], ['Leadership', '5', '4']] },
    shares: { t: 'Share links', d: 'A link with an expiry date that opens one report without an account, for example for a supplier, an auditor or a board member.',
      h: ['Report', 'Link', 'Expires'], r: [['Store scorecard', '…/s/7Kq2…', '31/12'], ['Weekly sales review', '…/s/Lm9x…', 'in 7 days']] },
    health: { t: 'Health', d: 'Status, duration and errors of every refresh, with a warning when the data of a report is late.',
      h: ['Report', 'Last refresh', 'Time', 'State'], r: [['Weekly sales review', '15/12 07:30', '41 s', 'OK'], ['Store scorecard', '16/12 09:30', '12 s', 'OK'], ['Inventory health', '16/12 06:00', '2 min', 'Slow']] },
    usage: { t: 'Usage', d: 'Report views by person and date, to identify the reports in use and the reports that can be retired.',
      h: ['Report', 'Viewers (30 days)', 'Views', 'Last viewed'], r: [['Weekly sales review', '46', '312', 'today'], ['Store scorecard', '38', '1,204', 'today'], ['Inventory health', '9', '57', 'yesterday']] },
    trash: { t: 'Trash', d: 'Deleted reports and dashboards are retained for 30 days and can be restored.',
      h: ['Item', 'Deleted', 'By'], r: [['Old regional view', '10/12', 'ben'], ['Promo test', '02/12', 'ana']] },
    settings: { t: 'Settings', d: 'Branding, sign-in and nightly backups, all on your own server.',
      h: ['Setting', 'Value'], r: [['Organization', 'Your company'], ['Sign-in', 'Google Workspace'], ['Backups', 'nightly 02:00 · 14 kept']] },
  };
  function renderLock() {
    var k = LOCKS[S.lock] ? S.lock : 'conn', L = LOCKS[k], cfg = window.DIXI_CFG || {};
    var mau = '<table class="lk-t"><thead><tr>' + L.h.map(function (x) { return '<th>' + esc(x) + '</th>'; }).join('') + '</tr></thead><tbody>'
      + L.r.map(function (r) { return '<tr>' + r.map(function (x) { return '<td>' + esc(x) + '</td>'; }).join('') + '</tr>'; }).join('') + '</tbody></table>';
    var nut = cfg.tryUrl ? '<a class="btn primary" href="' + esc(cfg.tryUrl) + '">Get a free admin copy</a>'
      : cfg.login ? '<a class="btn primary" href="' + esc(linkVao()) + '">Sign in</a>' : '';
    $('#lockTitle').textContent = L.t;
    $('#lockWrap').innerHTML = '<div class="lk-box"><div class="lk-bg" aria-hidden="true"><div class="lk-bar"><span></span><span></span><span class="pri"></span></div>' + mau + '</div>'
      + '<div class="lk-card" role="note"><div class="lk-ic">' + ic('lock') + '</div><h3>' + esc(L.t) + ': available in your own copy</h3><p>' + esc(L.d) + '</p>'
      + (L.g ? '<p class="lk-doc"><a href="help/' + esc(L.g) + '" target="_blank" rel="noopener">How to connect your data →</a></p>' : '')
      + '<p class="note">This live demo uses sample data. Reports, dashboards, Explore and the Dashboard Builder are available; settings and saving are locked.</p>'
      + '<div class="lk-act">' + nut + '<button class="btn" data-go="catalog">Back to reports</button></div></div></div>';
  }
  function renderNav() {
    canhBaoGiayPhep();
    var d = S.data;
    if (d.me.isGuest) return renderNavGuest(d);
    var all = d.reports || [];
    var mine = all.filter(function (r) { return r.canManage; });
    var prev = all.filter(function (r) { return r.isPreview; });
    var deu = all.length - prev.length;
    var dsBo = d.bos || [];
    var boXem = dsBo.filter(function (b) { return (b.items || []).length; });
    var adm = d.me.isAdmin, sua = adm || mine.length > 0;
    var t = d.env.tools || {};
    var hn = Number(d.env.healthN) || 0;
    // People who edit nothing still get Explore when a team shares a connection with them: ask once.
    if (S.exploreN === undefined && !sua && !d.me.isGuest) {
      S.exploreN = 0;
      fetch('_explore/sources').then(function (r) { return r.json(); }).then(function (j) { S.exploreN = (j.sources || []).length + (j.models || 0); if (S.exploreN) renderNav(); }).catch(function () {});
    }
    $('#nav').innerHTML = navNhom('Reports',
        navBtn('bo', 'folder', 'Workspaces', boXem.length)
        + navBtn('catalog', 'list', 'Reports', deu)
        + (sua && t.builder ? '<a class="nav-i" href="builder/"><span>' + ic('layout') + 'Dashboard builder</span><span class="n"></span></a>' : ''))
      + navNhom('Data',
        // Connections: admins, and (DIXI_CONNECTIONS_BY) people who may add their team's connections.
        ((adm || (d.env.connBy === 'editors' && sua) || (d.env.connBy === 'everyone' && !d.me.isGuest)) ? navBtn('conn', 'db', 'Connections', '') : '')
        // Explore: editors and admins, or anyone a connection is shared with (S.exploreN, fetched once).
        + ((sua || S.exploreN > 0) && !d.me.isGuest ? navBtn('explore', 'explore', 'Explore', '') : '')
        // Catalog: one definition per number, and which report reads which table (metrics.js).
        + (t.metrics ? navBtn('metrics', 'book', 'Catalog', '') : '')
        // Data entry: data that people send in, by file or by form (Connections = data from systems).
        + (t.entry ? navBtn('entry', 'form', 'Data entry', '') : ''))
      + navNhom('Automation',
        navBtn('lich', 'cal', 'Schedules', all.filter(function (r) { return r.sched && r.sched.enabled; }).length)
        // Channels = WHERE reports are sent (Telegram today). WHEN they are sent shows on Schedules too.
        + (adm ? navBtn('tele', 'send', 'Channels', '') : ''))
      + navNhom('Sharing',
        // People has three tabs: People, By report (the old Access page), Admins (granting admin stays apart).
        (adm ? navBtn('people', 'person', 'People', '') + navBtn('nhom', 'users', 'Groups', (d.nhoms || []).length) : '')
        + ((mine.length || adm) && d.env.share !== false ? navBtn('shares', 'link', 'Share links', '') : ''))
      + navNhom('System',
        (adm ? navBtn('health', 'pulse', 'Health', hn ? '<span class="n-bad">' + hn + '</span>' : '')
          + navBtn('usage', 'chart', 'Usage', '') : '')
        // Trash always shows for people who can delete something (Khoa 14.12.2026), even when empty.
        + (sua ? navBtn('trash', 'trash', 'Trash', (d.trash || []).length || '') : '')
        + (adm ? navBtn('settings', 'gear', 'Settings', '') : ''));
  }

  // ── Unsaved access changes ────────────────────────────────────────────────
  // Granting access takes two steps (Add then Save), so closing the drawer halfway loses everything while
  // the user thinks it was granted. Keep a signature of the saved state to compare.
  function kyQuyen(ds, congKhai) {
    return ds.filter(function (g) { return g.kieu !== 'all'; })
      .map(function (g) { return g.kieu + ':' + g.id + ':' + g.vai + ':' + (g.den || ''); })
      .sort().join('|') + '#' + (congKhai ? '1' : '0');
  }
  function chotGoc() {
    var r = rep(S.cur);
    var ds = (r && r.quyen) || [];
    S.dsGoc = kyQuyen(ds, ds.some(function (g) { return g.kieu === 'all'; }));
  }
  function congKhaiDangChon() {
    return $('#qChung') ? $('#qChung').value === 'all' : S.ds.some(function (g) { return g.kieu === 'all'; });
  }
  function coDoiQuyen() {
    var r = rep(S.cur);
    if (!r || !r.quyen || !r.canOwn || S.dsGoc === undefined) return false;
    return kyQuyen(S.ds, congKhaiDangChon()) !== S.dsGoc;
  }
  function veCanhBaoLuu() {
    // Access saves itself on every change; this line says where that stands.
    var st = $('#qSt');
    if (st) st.innerHTML = Q.st === 'dang' ? '<span class="note">Saving…</span>'
      : Q.st === 'xong' ? '<span style="color:var(--ok)">Saved ✓</span>'
      : Q.st === 'loi' ? '<span style="color:var(--err)">Not saved. Changes were reverted.</span>' : '';
    var cn = $('#qChungNote');
    if (cn) cn.textContent = congKhaiDangChon() ? 'All signed-in users at ' + window.DIXI_CFG.org + ' can view this report.' : 'Only the people and groups listed below can view this report.';
    var g = $('#qGoiYNote');
    if (g) g.textContent = congKhaiDangChon()
      ? 'Everyone at ' + window.DIXI_CFG.org + ' has view access. Add people only as Editor or Report owner.'
      : '';
    var v = $('#qVai');
    if (v && congKhaiDangChon() && v.value === 'xem') v.value = 'sua';
  }
  /** The date picker of one row is open (S.qDenMo = its index); closes when it loses focus without a change. */
  function moDenDangMo() { return S.qDenMo !== null && S.qDenMo !== undefined; }
  // Auto-save of the access list (14.12.2026: one way of saving for the whole Sharing tab, like the RLS card).
  var Q = { busy: false, again: false, st: '' };
  function quyenServer(id) {
    var r = rep(id);
    return r && r.quyen ? r.quyen.map(function (g) { return { kieu: g.kieu, id: g.id, vai: g.vai, den: g.den || '', boi: g.boi || '', luc: g.luc || 0 }; }) : [];
  }
  /** Put the list back as the server has it (a save failed or the person cancelled a confirmation). */
  function hoanTacQuyen(loi) {
    S.ds = quyenServer(S.cur); chotGoc(); S.qDenMo = null;
    Q.st = loi ? 'loi' : '';
    var r = rep(S.cur), sel = $('#qChung');
    if (sel && r && r.quyen) sel.value = r.quyen.some(function (g) { return g.kieu === 'all'; }) ? 'all' : 'rieng';
    renderQuyen();
  }
  function luuQuyen(daHoi) {
    var r = rep(S.cur);
    if (!r || !r.quyen || !r.canOwn) return;
    if (Q.busy) { Q.again = true; return; }   // one save at a time; the newest list is sent when this one ends
    var id = S.cur;
    var ds = S.ds.filter(function (x) { return x.kieu !== 'all'; }).map(function (x) { return { kieu: x.kieu, id: x.id, vai: x.vai, den: x.den || '' }; });
    if (congKhaiDangChon()) ds = ds.concat([{ kieu: 'all', id: '', vai: 'xem' }]);
    var cu = r.quyen || [];
    var moMa = !cu.some(function (x) { return x.kieu === 'all'; }) && ds.some(function (x) { return x.kieu === 'all'; });
    var homNay = S.data.env.today;
    var conAi = ds.some(function (g) { return !(g.den && g.den < homNay); });
    var ten = esc(r.title || ma(id));
    // Two changes are worth a question before they take effect: nobody left, and making it public.
    if (!daHoi && !conAi) {
      return confirmBox('<h3>Turn off access for everyone?</h3><p class="note">Only admins will be able to open <b>' + ten + '</b>.</p>',
        function () { luuQuyen(true); }, 'Turn off access', '', function () { hoanTacQuyen(false); });
    }
    if (!daHoi && moMa) {
      return confirmBox('<h3>Allow everyone at ' + window.DIXI_CFG.org + ' to view this report?</h3>'
        + '<p class="note">Anyone with a ' + window.DIXI_CFG.org + ' account will be able to open <b>' + ten + '</b> and all its periods.</p>',
        function () { luuQuyen(true); }, 'Allow viewing', '', function () { hoanTacQuyen(false); });
    }
    Q.busy = true; Q.st = 'dang'; veCanhBaoLuu();
    post('_grants', { id: id, ds: ds, v: S.quyenV, xacNhanToi: !conAi })
      .then(function () { return load(); })
      .then(function () {
        Q.busy = false;
        var r2 = rep(id);
        S.quyenV = (r2 && r2.quyenV) || '';
        if (Q.again) { Q.again = false; return luuQuyen(true); }
        if (S.cur === id) { S.ds = quyenServer(id); chotGoc(); }
        Q.st = 'xong'; renderDrawer();
      })
      .catch(function (err) {
        Q.busy = false; Q.again = false;
        toast(err.message, true);
        if (S.cur === id) hoanTacQuyen(true);
      });
  }
  function loiQuyen(cau) {
    var b = $('#qErr');
    if (b) b.innerHTML = cau ? '<span style="color:var(--err)">' + esc(cau) + '</span>' : '';
  }
  /** Who has ever signed in — used for suggestions and for the «pending activation» label. */
  function nguoiBiet(e) {
    return (S.data.nguoiDaVao || []).filter(function (x) { return x.email === String(e).toLowerCase(); })[0];
  }
  /** Quick count of a pasted batch of emails, same as the server but runs as you type. */
  function demEmail(tho) {
    var manh = String(tho || '').split(/[\s,;]+/).filter(Boolean);
    var ok = [], bo = [], thay = {}, trung = 0;
    manh.forEach(function (x) {
      var e = x.toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) || !new RegExp(window.DIXI_CFG.emailOk).test(e)) { bo.push(x); return; }
      if (thay[e]) { trung++; return; }
      thay[e] = 1; ok.push(e);
    });
    return { ok: ok, bo: bo, trung: trung };
  }
  function veDemEmail() {
    var ta = $('#nEmails'); var box = $('#nDem');
    if (!ta || !box) return;
    var d = demEmail(ta.value);
    var chua = d.ok.filter(function (e) { return !nguoiBiet(e); });
    box.innerHTML = '<div class="note" style="margin-top:6px">Valid <b>' + d.ok.length + '</b> · Skipped <b>' + d.bo.length
      + '</b> · Duplicates <b>' + d.trung + '</b>' + (d.bo.length ? ' — skipped: ' + esc(d.bo.slice(0, 4).join(', ')) : '') + '</div>'
      + (d.ok.length ? '<div class="chips">' + d.ok.slice(0, 60).map(function (e) {
        var n = nguoiBiet(e);
        return '<span class="chip' + (n ? '' : ' cho') + '" title="' + esc(e) + '">' + esc(n && n.ten ? n.ten : e.split('@')[0])
          + (n ? '' : ' <i>never signed in</i>') + '</span>';
      }).join('') + (d.ok.length > 60 ? '<span class="chip">… ' + (d.ok.length - 60) + ' more</span>' : '') + '</div>' : '')
      + (chua.length ? '<div class="note"><b>' + chua.length + '</b> people have never signed in. Verify the email addresses.</div>' : '');
  }
  function veKhopQuyTac() {
    var inp = $('#nDuoi'); var box = $('#nKhop');
    if (!inp || !box) return;
    var duoi = (inp.value || '').trim().toLowerCase().replace(/^@/, '');
    if (!duoi) { box.innerHTML = ''; return; }
    if (!new RegExp(window.DIXI_CFG.domainOk).test(duoi)) {
      box.innerHTML = '<div class="note" style="color:var(--err)">The email domain must belong to ' + window.DIXI_CFG.domains + ', e.g. ' + window.DIXI_CFG.viDu + '.</div>';
      return;
    }
    var n = (S.data.nguoiDaVao || []).filter(function (x) { return x.email.slice(-duoi.length - 1) === '@' + duoi; }).length;
    box.innerHTML = '<div class="note"><b>' + n + '</b> signed-in users match this domain.</div>';
  }

  // ── «Your access just changed» banner ────────────────────────────────────
  // ── User groups page ────────────────────────────────────────────────────
  function renderNhom() {
    var box = $('#nhomWrap'); if (!box) return;
    var ds = S.data.nhoms || [];
    box.innerHTML = '<div class="card">'
      + (ds.length
        ? '<div><table class="t fit"><thead><tr><th>Group</th><th style="width:32%">Members</th><th class="c2" style="width:16%">Used in</th><th style="width:160px"></th></tr></thead><tbody>'
          + ds.map(function (g) {
            return '<tr><td class="nm" title="' + esc(g.id) + '"><b>' + esc(g.ten) + '</b>'
              + (g.moTa ? '<div class="note">' + esc(g.moTa) + '</div>' : '<div><code class="magon">' + esc(g.id) + '</code></div>') + '</td>'
              + '<td>' + (g.loai === 'quyTac'
                ? '<span class="badge b-brand">By rule</span><div class="note"><span>all addresses at @' + esc(g.duoi)
                  + '</span> · <span>' + (g.soVao || 0) + ' people have signed in</span></div>'
                : '<button class="lk" data-nxem="' + esc(g.id) + '"><b>' + g.so + '</b> people</button>'
                  + ((g.chuaVao || []).length ? ' <span class="badge b-warn">' + g.chuaVao.length + ' never signed in</span>' : '')) + '</td>'
              + '<td class="c2">' + (g.dungO.length
                ? '<button class="lk" data-ndung="' + esc(g.id) + '" title="' + esc(g.dungO.map(function (x) { return ma(x); }).join(', ')) + '">' + (g.dungO.length === 1 ? '1 report' : g.dungO.length + ' reports') + '</button>'
                : '<span class="note">—</span>') + '</td>'
              + '<td class="act"><div class="actions" style="justify-content:flex-end;flex-wrap:nowrap">'
              + '<button class="btn sm" data-nsua="' + esc(g.id) + '">Edit</button>'
              + '<button class="btn sm danger" data-nxoa="' + esc(g.id) + '">Delete</button></div></td></tr>';
          }).join('') + '</tbody></table></div>'
        : '<div class="empty">No groups.</div>')
      + '</div>';
  }
  function hopNhom(g) {
    g = g || { id: '', ten: '', moTa: '', loai: 'tay', duoi: '', emails: [] };
    var moi = !g.id;
    return confirmBox('<h3>' + (moi ? 'New group' : 'Edit group') + '</h3>'
      + '<div class="grid2">'
      + '<div class="field"><label>Group code</label><input id="nId" value="' + esc(g.id) + '"' + (moi ? '' : ' disabled')
      + ' placeholder="e.g. rsm-north"><span class="note">Lowercase letters, digits, hyphens. Cannot be changed after creation.</span></div>'
      + '<div class="field"><label>Display name</label><input id="nTen" value="' + esc(g.ten) + '" placeholder="e.g. RSM North"></div></div>'
      + '<div class="field"><label>Description <span class="note">optional</span></label><input id="nMoTa" value="' + esc(g.moTa || '') + '"></div>'
      + '<div id="nCanh"></div>'
      + '<div class="field"><label>Members</label>'
      + '<select class="sel" id="nLoai" style="max-width:none;width:100%;height:38px">'
      + '<option value="tay"' + (g.loai === 'tay' ? ' selected' : '') + '>Email list</option>'
      + '<option value="quyTac"' + (g.loai === 'quyTac' ? ' selected' : '') + '>By email domain</option></select></div>'
      + '<div class="field" id="nFTay"><label>Member emails</label>'
      + '<textarea id="nEmails" rows="5" style="width:100%;border:1px solid var(--line);border-radius:8px;padding:8px;'
      + 'background:var(--surface);color:var(--text);font:inherit">' + esc((g.emails || []).join('\n')) + '</textarea>'
      + '<span class="note">Separate emails with new lines, commas or semicolons.</span>'
      + '<div id="nDem"></div></div>'
      + '<div class="field" id="nFQuyTac"><label>Email domain</label><input id="nDuoi" value="' + esc(g.duoi || '') + '" placeholder="' + window.DIXI_CFG.viDu + '">'
      + '<span class="note">Everyone with an email at this domain.</span>'
      + '<div id="nKhop"></div></div>', function () {
      var loai = $('#nLoai').value;
      post('_groups', {
        id: moi ? $('#nId').value : g.id,
        ten: $('#nTen').value, moTa: $('#nMoTa').value, loai: loai,
        duoi: $('#nDuoi').value, emails: $('#nEmails').value,
      }).then(function (j) { toast(j.message || 'Group saved.'); return load(); })
        .catch(function (err) { toast(err.message, true); });
    }, 'Save group');
  }
  /** The two member fields are mutually exclusive — show the one that matches the selected type. */
  function nhomDoiLoai() {
    if (!$('#nLoai')) return;
    var tay = $('#nLoai').value === 'tay';
    $('#nFTay').style.display = tay ? '' : 'none';
    $('#nFQuyTac').style.display = tay ? 'none' : '';
    // Switching to «by rule» means the email list is no longer used — say so up front, because
    // the input gets hidden and the user would not see what they are dropping.
    var ta = $('#nEmails');
    var canh = $('#nCanh');
    var so = ta ? demEmail(ta.value).ok.length : 0;
    if (canh) {
      canh.innerHTML = (!tay && so)
        ? '<div class="callout" style="background:var(--warn-soft);color:var(--warn);margin:0 0 10px">'
          + '<b>' + so + ' email(s) in the list will be removed.</b> A domain group has no email list.</div>'
        : '';
    }
    if (tay) veDemEmail(); else veKhopQuyTac();
  }

  // ── Usage (UI review 14.12.2026): «Which reports are used, and by whom?» — one question per page. Server
  // health, build runs and resources moved to Health. Data: GET _usage?days= (usage.js), from the durable
  // per-day ledger (120 days), so the numbers no longer depend on the last restart.
  function ngayTruoc(d) {
    if (!d) return '—';
    var n = ageDays(d);
    return n === 0 ? 'Today' : n === 1 ? 'Yesterday' : n === null ? fmtD(d) : n + ' days ago';
  }
  function soSanh(a, b, days) {
    if (!a && !b) return '<span class="note">no activity in either period</span>';
    if (!b) return '<span class="note">none in the previous ' + days + ' days</span>';
    var p = Math.round((a - b) / b * 100);
    return '<span class="note" style="color:' + (p >= 0 ? 'var(--ok)' : 'var(--err)') + '">' + (p >= 0 ? '▲ ' : '▼ ') + Math.abs(p) + '%</span>'
      + '<span class="note"> vs previous ' + days + ' days</span>';
  }
  function cotNgay(daily, H, o) {
    o = o || { v: function (x) { return x.opens; }, t: function (x) { return x.opens + (x.opens === 1 ? ' view' : ' views'); }, max: function (m) { return 'max. ' + m + ' per day'; } };
    var max = Math.max.apply(null, [1].concat(daily.map(o.v)));
    var n = daily.length, W = 1000, bw = W / n;
    return '<svg viewBox="0 0 ' + W + ' ' + (H + 18) + '" preserveAspectRatio="none" style="width:100%;height:' + (H + 18) + 'px;display:block">'
      + daily.map(function (x, i) {
        var h = Math.round(o.v(x) / max * H);
        return '<rect x="' + (i * bw + bw * 0.15).toFixed(1) + '" y="' + (H - h) + '" width="' + (bw * 0.7).toFixed(1) + '" height="' + Math.max(h, o.v(x) ? 2 : 0)
          + '" fill="var(--' + (x.errors ? 'err' : 'brand') + ')"><title>' + esc(fmtD(x.date) + ': ' + o.t(x)) + '</title></rect>';
      }).join('')
      + '<line x1="0" x2="' + W + '" y1="' + H + '" y2="' + H + '" stroke="var(--line)"/>'
      + '</svg><div style="display:flex;justify-content:space-between" class="note"><span>' + esc(fmtD(daily[0].date)) + '</span><span>' + esc(o.max(max)) + '</span><span>' + esc(fmtD(daily[n - 1].date)) + '</span></div>';
  }
  /** Usage → Data refreshes: which reports weigh on the sources and on this server. */
  function usageRuns(d) {
    var r = d.runs, kpi = function (v, nhan, mau) { return '<div class="kpi"><b' + (mau ? ' style="color:var(--err)"' : '') + '>' + v + '</b><span>' + nhan + '</span></div>'; };
    return (r.oldest && r.oldest > d.from ? '<p class="note">Refreshes are recorded from ' + esc(fmtD(r.oldest)) + '.</p>' : '')
      + '<div class="kpis">' + kpi(r.runs, 'refreshes') + kpi(dixiDur(r.median), 'median time') + kpi(dixiDur(r.slowest), 'slowest') + kpi(r.errors, 'errors', r.errors) + '</div>'
      + '<div class="card"><h3>Refresh time per day</h3>' + cotNgay(r.daily, 110, { v: function (x) { return x.ms; },
        t: function (x) { return dixiDur(x.ms) + ' · ' + x.runs + (x.runs === 1 ? ' refresh' : ' refreshes') + (x.errors ? ' · ' + x.errors + (x.errors === 1 ? ' error' : ' errors') : ''); },
        max: function (m) { return r.runs ? 'max. ' + dixiDur(m) + ' per day' : ''; } }) + '<p class="note" style="margin-bottom:0">Total time of all refreshes of the day. Red: a day with errors.</p></div>'
      + '<div class="card"><h3>Reports by refresh time</h3>' + (r.reports.length
        ? '<table class="t fit"><thead><tr><th>Report</th><th style="width:15%">Median</th><th class="c2" style="width:15%">Slowest</th><th class="c3" style="width:13%">Refreshes</th><th class="c3" style="width:15%">Total time</th><th style="width:11%">Errors</th></tr></thead><tbody>'
          + r.reports.map(function (x) {
            return '<tr class="u-row" data-uact="' + esc(x.id) + '" style="cursor:pointer" title="Open activity"><td class="nm"><b>' + esc(x.title) + '</b><div class="note">' + esc(x.code) + '</div></td><td><span class="ph"><span>Median</span> </span>' + dixiDur(x.median) + '</td><td class="c2">' + dixiDur(x.slowest)
              + '</td><td class="c3">' + x.runs + '</td><td class="c3">' + dixiDur(x.total) + '</td><td' + (x.errors ? '' : ' class="c2"') + '>' + (x.errors ? '<span class="badge b-err">' + x.errors + '</span>' : '0') + '</td></tr>'; }).join('') + '</tbody></table>'
        : '<p class="note">No refreshes in this period.</p>') + '<p class="note" style="margin-bottom:0">Previews and the automatic updates of live reports are not included.</p></div>';
  }
  var NHAN_AI = { guest: '<span class="badge b-mute">Guest</span>', link: '<span class="badge b-brand">Share link</span>' };
  function renderUsage() {
    var box = $('#usageWrap');
    if (!box) return;
    var days = S.usageDays || 30;
    $$('#usageDays button').forEach(function (b) { b.setAttribute('aria-pressed', String(+b.dataset.ud === days)); });
    box.innerHTML = '<div class="empty">Loading…</div>';
    fetch('_usage?days=' + days).then(function (r) { return r.json(); }).then(function (d) {
      if (d.error) { box.innerHTML = '<div class="empty">' + esc(d.error) + '</div>'; return; }
      var muc = '<div class="seg" style="margin-bottom:14px">' + [['views', 'Views'], ['runs', 'Data refreshes']].map(function (x) {
        return '<button data-umuc="' + x[0] + '" aria-pressed="' + ((S.usageMuc || 'views') === x[0]) + '">' + x[1] + '</button>'; }).join('') + '</div>';
      if (S.usageMuc === 'runs') { box.innerHTML = muc + usageRuns(d); return; }
      var k = d.kpi;
      var kpi = function (v, nhan) { return '<div class="kpi"><b>' + v[0] + '</b><span>' + nhan + '</span><div>' + soSanh(v[0], v[1], d.days) + '</div></div>'; };
      var ghiChu = d.oldest && d.oldest > d.from ? '<p class="note">Views are recorded from ' + esc(fmtD(d.oldest)) + '. Earlier days show 0.</p>' : '';
      var bangBC = d.reports.map(function (r) {
        return '<tr class="u-row" data-ur="' + esc(r.id) + '" style="cursor:pointer"><td class="nm"><b>' + esc(r.title) + '</b><div class="note">' + esc(r.code) + '</div></td>'
          + '<td><span class="ph"><span>Views</span> </span>' + r.opens + '</td><td class="c2">' + r.viewers + '</td><td>' + esc(ngayTruoc(r.last)) + '</td>'
          + '<td>' + (r.idle30 ? '<span class="badge b-warn" title="No views in the last 30 days. Consider removing this report.">No views in 30 days</span>' : '') + '</td></tr>'
          + '<tr class="u-det" data-urd="' + esc(r.id) + '" hidden><td colspan="5">' + (r.people.length
            ? r.people.map(function (p) { return (NHAN_AI[p.kind] || '') + ' ' + esc(p.label); }).join('<br>')
            : '<span class="note">No views in this period.</span>') + '</td></tr>';
      }).join('') || '<tr><td colspan="5" class="note">No reports.</td></tr>';
      var bangNguoi = d.people.map(function (p) {
        return '<tr><td class="nm">' + (NHAN_AI[p.kind] || '') + ' ' + esc(p.label) + '</td><td><span class="ph"><span>Views</span> </span>' + p.opens + '</td><td class="c2">' + p.reports + '</td><td>' + esc(ngayTruoc(p.last)) + '</td></tr>';
      }).join('') || '<tr><td colspan="4" class="note">No report views in this period.</td></tr>';
      var dongMo = function (x) {
        var kt = x.tech.cached ? 'served from the browser cache' : (x.tech.encoding || '—') + (x.tech.bytes ? ' · ' + mb(x.tech.bytes) : '');
        return '<tr><td class="note">' + esc(x.at) + '</td><td class="nm">' + esc(x.title) + '<span class="note"> · ' + esc(x.code) + '</span></td>'
          + '<td>' + (NHAN_AI[x.kind] || '') + ' ' + esc(x.who) + '</td>'
          + '<td>' + (!x.ok ? '<span class="badge b-err">Error ' + esc(x.status) + '</span>' : x.slow ? '<span class="badge b-warn">Slow</span>' : '<span class="badge b-ok">OK</span>') + '</td>'
          + '<td class="c2" title="' + esc(kt) + '">' + (x.ms >= 1000 ? (Math.round(x.ms / 100) / 10) + ' s' : x.ms + ' ms') + '</td></tr>';
      };
      var dau = '<tr><th style="width:150px">Time</th><th>Report</th><th style="width:26%">Viewed by</th><th style="width:100px">Result</th><th class="c2" style="width:90px">Load time</th></tr>';
      box.innerHTML = muc + ghiChu
        + '<div class="kpis">' + kpi(k.opens, 'views') + kpi(k.viewers, 'signed-in viewers') + kpi(k.reports, 'reports viewed') + '</div>'
        + '<div class="card"><h3>Views per day</h3>' + cotNgay(d.daily, 110) + '</div>'
        + '<div class="card"><h3>Reports</h3><p class="note" style="margin-top:0">Select a report to see its viewers.</p>'
        + '<div><table class="t fit"><thead><tr><th>Report</th><th style="width:13%">Views</th><th class="c2" style="width:13%">Viewers</th><th style="width:16%">Last viewed</th><th style="width:180px"></th></tr></thead><tbody>' + bangBC + '</tbody></table></div></div>'
        + '<div class="card"><h3>Viewers</h3><p class="note" style="margin-top:0"><b>Guest</b>: viewed the public page without signing in. <b>Share link</b>: viewed through a share link, shown with the note of the link.</p>'
        + '<div style="overflow-x:auto"><table class="t fit"><thead><tr><th>Viewer</th><th style="width:18%">Views</th><th class="c2" style="width:18%">Reports</th><th style="width:22%">Last viewed</th></tr></thead><tbody>' + bangNguoi + '</tbody></table></div></div>'
        + '<div class="card"><h3>Failed or slow views</h3>' + (d.problems.length
          ? '<div style="overflow-x:auto"><table class="t fit"><thead>' + dau + '</thead><tbody>' + d.problems.map(dongMo).join('') + '</tbody></table></div>'
          : '<p class="note">None in this period. All views loaded in under 3 seconds.</p>')
        + '<details style="margin-top:8px"><summary class="note" style="cursor:pointer">All recent views (' + d.recent.length + ')</summary>'
        + '<div style="overflow-x:auto"><table class="t fit"><thead>' + dau + '</thead><tbody>' + d.recent.map(dongMo).join('') + '</tbody></table></div></details></div>';
    }).catch(function (e) { box.innerHTML = '<div class="empty">Could not read: ' + esc(e.message) + '</div>'; });
  }

  // ── Activity tab of a report (UI review 14.12.2026): the report's own runs, opens and latest error, for its
  // editors and owner — no admin needed. GET _activity?id= (usage.js). Cached a minute per report.
  var ACT = {};
  function loadActivity(id) {
    var el = $('#paneAct'); if (!el) return;
    var c = ACT[id];
    if (c && Date.now() - c.at < 60000) { el.innerHTML = activityHtml(c.d); return; }
    el.innerHTML = '<p class="note">Loading…</p>';
    fetch('_activity?id=' + encodeURIComponent(id)).then(function (r) { return r.json(); }).then(function (d) {
      if (d.error) throw new Error(d.error);
      ACT[id] = { at: Date.now(), d: d };
      if (S.cur === id) el.innerHTML = activityHtml(d);
    }).catch(function (e) { if (S.cur === id) el.innerHTML = '<p class="note">Could not read: ' + esc(e.message) + '</p>'; });
  }
  function activityHtml(d) {
    var ketQua = function (x) { return x.ok ? '<span class="badge b-ok">Done</span>' : x.result === 'dung' ? '<span class="badge b-mute">Stopped</span>' : '<span class="badge b-err">Error</span>'; };
    return '<div class="card"><h3>Views · last 30 days</h3><p class="note" style="margin-top:0"><b>' + d.opens + '</b> ' + (d.opens === 1 ? 'view' : 'views')
        + ' · <b>' + d.viewers + '</b> signed-in ' + (d.viewers === 1 ? 'viewer' : 'viewers') + '</p>' + cotNgay(d.daily, 60) + '</div>'
      + (d.lastError ? '<div class="card" style="border-color:var(--err)"><h3 style="color:var(--err)">Latest error</h3><p class="note" style="margin-top:0">'
        + esc(gioNgan(d.lastError.at)) + ' · data period ' + esc(fmtD(d.lastError.period)) + '</p><pre class="code">' + esc(d.lastError.error || 'The run failed.') + '</pre></div>' : '')
      + runTimes(d.time)
      + '<div class="card"><h3>Recent runs</h3>' + (d.runs.length
        ? '<table class="t"><thead><tr><th>Finished</th><th>Data period</th><th>Duration</th><th>Started by</th><th>Result</th></tr></thead><tbody>'
          + d.runs.map(function (x) {
            return '<tr><td class="note">' + esc(gioNgan(x.at)) + '</td><td>' + esc(fmtD(x.period)) + '</td><td>' + dixiDur(x.ms) + (x.slow ? ' <span title="' + esc(x.slow) + '" style="color:var(--warn)">⚠</span>' : '') + '</td>'
              + '<td class="note">' + esc(x.by || '—') + '</td><td>' + ketQua(x) + (x.error ? '<div class="note">' + esc(String(x.error).slice(0, 120)) + '</div>' : '') + '</td></tr>';
          }).join('') + '</tbody></table>'
        : '<p class="note">No runs recorded. Manually uploaded reports have no runs.</p>') + '</div>'
      + '<div class="card"><h3>Viewers</h3>' + (d.people.length
        ? '<table class="t"><thead><tr><th>Viewer</th><th>Views</th><th>Last viewed</th></tr></thead><tbody>'
          + d.people.map(function (p) { return '<tr><td>' + (NHAN_AI[p.kind] || '') + ' ' + esc(p.label) + '</td><td>' + p.opens + '</td><td>' + esc(ngayTruoc(p.last)) + '</td></tr>'; }).join('')
          + '</tbody></table>'
        : '<p class="note">No views in the last 30 days.</p>') + '</div>';
  }
  /** Refresh times: one column per RUN (the block above counts views per DAY). The dashed line is the median. */
  function runTimes(t) {
    if (!t || !t.runs.length) return '';
    var n = t.runs.length, W = 1000, H = 60, bw = Math.min(W / n, 60), max = Math.max.apply(null, [1].concat(t.runs.map(function (x) { return x.ms; })));
    var y = t.median === null ? 0 : H - Math.round(t.median / max * H);
    return '<div class="card"><h3>Refresh time · last 30 days</h3><p class="note" style="margin-top:0">'
      + (t.median === null ? '' : '<span>Median</span> <b>' + dixiDur(t.median) + '</b> · <span>Slowest</span> <b>' + dixiDur(t.slowest) + '</b> · ')
      + '<span>Errors</span> <b' + (t.errors ? ' style="color:var(--err)"' : '') + '>' + t.errors + ' / ' + t.count + '</b></p>'
      + (t.slow ? '<p class="note" style="color:var(--warn)">⚠ ' + esc(t.slow.text) + '</p>' : '')
      + (t.rising ? '<p class="note" style="color:var(--warn)">▲ Slower than before: ' + dixiDur(t.rising.from) + ' → ' + dixiDur(t.rising.to) + ' (median of the last 5 runs)</p>' : '')
      + '<svg viewBox="0 0 ' + W + ' ' + (H + 4) + '" preserveAspectRatio="none" role="img" aria-label="Refresh time" style="width:100%;height:' + (H + 4) + 'px;display:block">'
      + t.runs.map(function (x, i) {
        var h = Math.max(Math.round(x.ms / max * H), x.ok ? 2 : 8);
        return '<rect x="' + (i * bw + bw * 0.15).toFixed(1) + '" y="' + (H - h) + '" width="' + (bw * 0.7).toFixed(1) + '" height="' + h + '" fill="var(--' + (x.ok ? (x.slow ? 'warn' : 'ok') : x.stopped ? 'muted' : 'err') + ')"><title>'
          + esc(gioNgan(x.at) + ' · ' + dixiDur(x.ms) + (x.ok ? (x.slow ? ' · slow' : '') : x.stopped ? ' · stopped' : ' · error')) + '</title></rect>'; }).join('')
      + '<line x1="0" x2="' + W + '" y1="' + H + '" y2="' + H + '" stroke="var(--line)"/>'
      + (t.median === null ? '' : '<line x1="0" x2="' + (n * bw).toFixed(1) + '" y1="' + y + '" y2="' + y + '" stroke="var(--muted)" stroke-dasharray="6 5" vector-effect="non-scaling-stroke"/>')
      + '</svg><p class="note" style="margin-bottom:0"><span>One column per run. Red: error.</span>' + (t.count > 60 ? ' <span>Latest 60 runs.</span>' : '') + '</p></div>';
  }
  /** Epoch ms → «14/12 09:30» (today: just «09:30»), same as the rest of the cockpit. */
  function gioNgan(ms) {
    if (!ms) return '—';
    var x = vnISO(ms), d = x.slice(0, 10), t = x.slice(11, 16);
    return d === (S.data.env || {}).today ? t : d.slice(8, 10) + '/' + d.slice(5, 7) + ' ' + t;
  }

  // ── Account page (12.12.2026): my profile, preferences, my access, sign out ─────────
  function renderAccount() {
    var d = S.data; if (!d || !$('#accWrap')) return;
    var me = d.me, pf = me.profile || {};
    if (me.isGuest) { $('#accWrap').innerHTML = '<div class="empty">Guests have no account.</div>'; return; }
    var ds = (d.reports || []).filter(function (r) { return !r.isPreview && r.vai; });
    var dem = {}; ds.forEach(function (r) { dem[r.vai] = (dem[r.vai] || 0) + 1; });
    var tom = me.isAdmin ? 'You are an <b>admin</b>: you can view and manage all reports.'
      : ['chu', 'sua', 'xem'].filter(function (v) { return dem[v]; }).map(function (v) {
        return dem[v] + ' ' + ({ chu: 'as owner', sua: 'as editor', xem: 'as viewer' })[v];
      }).join(' · ') || 'No reports are shared with you.';
    var opt = function (v, t) { return '<option value="' + v + '"' + (pf.start === v ? ' selected' : '') + '>' + t + '</option>'; };
    $('#accWrap').innerHTML =
      '<div class="card"><h3 style="margin-top:0">Profile</h3>'
      + '<div class="field"><label>Email</label><input value="' + esc(me.email) + '" readonly></div>'
      + '<div class="field"><label for="accName">Display name</label><input id="accName" maxlength="60" value="' + esc(pf.name) + '" placeholder="' + esc(me.ssoName && me.ssoName !== me.email ? me.ssoName : 'e.g. Minh Tran') + '"></div>'
      + '<div class="field"><label for="accStart">Start page</label><select id="accStart" class="sel">'
      + opt('', 'Default') + opt('bo', 'Workspaces') + opt('catalog', 'Reports') + opt('tools', 'Tools') + opt('lich', 'Schedules') + '</select></div>'
      + '<div class="field"><label>Language</label><span id="accLangSlot"></span></div>'
      + '<button class="btn primary" id="accSave">Save</button></div>'
      + '<div class="card"><h3 style="margin-top:0">Your access</h3><p>' + tom + '</p>'
      + (ds.length && !me.isAdmin ? '<table class="tbl" style="width:100%;border-collapse:collapse"><thead><tr><th style="text-align:left">Report</th><th style="text-align:left">Code</th><th style="text-align:left">Role</th></tr></thead><tbody>'
        + ds.map(function (r) { return '<tr><td>' + esc(r.title) + '</td><td>' + esc(r.ma || r.id) + '</td><td>' + esc(r.vaiText || r.vai) + '</td></tr>'; }).join('')
        + '</tbody></table><p class="note">To request access, contact the report owner.</p>' : '')
      + '</div>'
      + '<div class="card" id="accMcp"><h3 style="margin-top:0">AI access</h3><div class="empty">Loading…</div></div>'
      + '<div class="card"><h3 style="margin-top:0">Session</h3>'
      + (window.DIXI_CFG.logout
        ? '<a class="btn" href="' + esc(window.DIXI_CFG.logout) + '" target="_top">Sign out</a>'
        : '<p class="note">Close the browser to sign out.</p>')
      + '</div>';
    // Language picker (dixi-i18n.js), same as in the account menu: applies at once, kept in localStorage.
    if (window.DIXI_I18N && $('#accLangSlot')) $('#accLangSlot').appendChild(window.DIXI_I18N.picker());
    veMcp();
  }
  // ── AI access (MCP, mcp.js): personal tokens. The raw token is shown ONCE, right after creating it. ──
  function veMcp(moi) {
    var box = $('#accMcp'); if (!box) return;
    var me = S.data.me;
    fetch('_mcp_tokens' + (me.isAdmin && S.mcpAll ? '?all=1' : ''), { cache: 'no-store' })
      .then(function (r) { return r.json(); }).then(function (j) {
        var url = location.origin + '/mcp';
        var ngay = function (ms) { return ms ? vnISO(ms).slice(0, 10) : '—'; };
        var h = '<h3 style="margin-top:0">AI access</h3>'
          + '<p>Connect Claude, ChatGPT or another AI assistant to your reports. Its access is limited to your own permissions.'
          + (j.enabled !== false && (j.tokens || []).some(function (t) { return t.status === 'active' && t.email === me.email; }) ? ' <button class="lk" id="mcpBuild">Build a report with AI</button>' : '') + '</p>'
          + '<ul class="note" style="margin-top:0"><li>Read: list reports and read their data model and data.</li>'
          + '<li>Edit: also propose changes. Changes take effect only after they are published.</li>'
          + '<li>It cannot change access, connections, schedules or admins, or delete anything.</li></ul>';
        if (j.enabled === false) h += '<div class="empty">AI access is turned off (DIXI_MCP=0).</div>';
        else h += '<details id="mcpSetup"' + (S.mcpSetup || !(j.tokens || []).length ? ' open' : '') + ' style="margin:0 0 12px"><summary style="cursor:pointer"><b>Connect an AI</b></summary><div id="mcpSetupBox" style="padding-top:10px"></div></details>';
        if (moi) {
          h += '<div class="card" style="border-color:var(--ok,#0aac23)"><b>Copy your new token now. It will not be shown again.</b>'
            + '<div class="field" style="margin-top:8px"><input id="mcpTok" readonly value="' + esc(moi) + '" style="font-family:ui-monospace,monospace"></div>'
            + '<button class="btn" id="mcpCopy">Copy token</button>'
            + '<p class="note" style="margin-top:12px">Claude Code (run in a terminal):</p>'
            + '<pre style="white-space:pre-wrap;word-break:break-all">claude mcp add --transport http dixi ' + esc(url) + ' --header "Authorization: Bearer ' + esc(moi) + '"</pre>'
            + '<p class="note">Claude Desktop (add to claude_desktop_config.json, then restart):</p>'
            + '<pre style="white-space:pre-wrap;word-break:break-all">' + esc(JSON.stringify({ mcpServers: { dixi: { command: 'npx', args: ['-y', 'mcp-remote', url, '--header', 'Authorization: Bearer ' + moi] } } }, null, 2)) + '</pre></div>';
        }
        h += '<h4 style="margin:16px 0 2px">Tokens</h4><p class="note" style="margin:0 0 8px">Only for apps that cannot sign in. Most AI apps sign in with your Dixi account and do not require a token.</p>'
          + '<div class="row" style="display:flex;gap:8px;flex-wrap:wrap;align-items:flex-end">'
          + '<div class="field" style="flex:1;min-width:160px"><label for="mcpName">Token name</label><input id="mcpName" maxlength="60" placeholder="e.g. Claude on my laptop"></div>'
          + '<div class="field"><label for="mcpScope">Scope</label><select id="mcpScope" class="sel"><option value="read">Read only (recommended)</option><option value="edit">Read and propose changes</option></select></div>'
          + '<div class="field"><label for="mcpDays">Expires after</label><select id="mcpDays" class="sel"><option value="30">30 days</option><option value="90" selected>90 days</option><option value="180">180 days</option><option value="365">365 days</option></select></div>'
          + '<div class="field"><button class="btn primary" id="mcpNew">Create token</button></div></div>'
          ;
        var ds = j.tokens || [];
        if (me.isAdmin) h += '<label class="note" style="display:block;margin:6px 0"><input type="checkbox" id="mcpAll"' + (S.mcpAll ? ' checked' : '') + '> Show the tokens of all users</label>';
        h += ds.length
          ? '<table class="tbl" style="width:100%;border-collapse:collapse"><thead><tr>'
            + (S.mcpAll ? '<th style="text-align:left">Person</th>' : '')
            + '<th style="text-align:left">Name</th><th style="text-align:left">Scope</th><th style="text-align:left">Expires</th><th style="text-align:left">Last used</th><th style="text-align:right">Calls</th><th style="text-align:left">Status</th><th></th></tr></thead><tbody>'
            + ds.map(function (t) {
              return '<tr>' + (S.mcpAll ? '<td>' + esc(t.email) + '</td>' : '')
                + '<td>' + esc(t.name) + (t.kind === 'app' ? ' <span class="note">(connected app)</span>' : '') + '</td><td>' + esc(t.scope === 'edit' ? 'Read + propose' : 'Read') + '</td>'
                + '<td>' + ngay(t.expires) + '</td><td>' + ngay(t.lastUsed) + '</td><td style="text-align:right">' + (t.calls || 0) + '</td>'
                + '<td>' + esc(t.status === 'active' ? 'Active' : t.status === 'expired' ? 'Expired' : 'Revoked') + '</td>'
                + '<td>' + (t.status === 'active' ? '<button class="btn sm" data-mcprevoke="' + esc(t.id) + '">Revoke</button>' : '') + '</td></tr>';
            }).join('') + '</tbody></table>'
          : '<p class="note">No tokens.</p>';
        if (me.isAdmin && S.mcpAll && ds.some(function (t) { return t.status === 'active'; })) h += '<p><button class="btn danger" id="mcpRevokeAll">Revoke all active tokens</button></p>';
        box.innerHTML = h;
        if (S.mcpCuon) { S.mcpCuon = false; box.scrollIntoView({ block: 'start' }); }
        var q = function (id) { return box.querySelector(id); };
        if (q('#mcpCopy')) q('#mcpCopy').onclick = function () { navigator.clipboard.writeText(moi).then(function () { toast('Copied.'); }); };
        if (q('#mcpBuild')) q('#mcpBuild').onclick = function () { moAI(); };
        if (q('#mcpSetupBox') && window.DIXI_AI) window.DIXI_AI.setup(q('#mcpSetupBox'));
        if (q('#mcpSetup')) q('#mcpSetup').ontoggle = function () { S.mcpSetup = this.open; };
        if (q('#mcpAll')) q('#mcpAll').onchange = function () { S.mcpAll = this.checked; veMcp(); };
        q('#mcpNew').onclick = function () {
          var b = this; b.disabled = true;
          post('_mcp_tokens', { name: q('#mcpName').value, scope: q('#mcpScope').value, days: Number(q('#mcpDays').value) })
            .then(function (r) { veMcp(r.token); }).catch(function (e) { toast(e.message, true); b.disabled = false; });
        };
        Array.prototype.forEach.call(box.querySelectorAll('[data-mcprevoke]'), function (b) {
          b.onclick = function () {
            if (!confirm('Revoke this token? AI access through it ends immediately.')) return;
            post('_mcp_tokens/revoke', { id: b.getAttribute('data-mcprevoke') }).then(function () { toast('Token revoked.'); veMcp(); }).catch(function (e) { toast(e.message, true); });
          };
        });
        if (q('#mcpRevokeAll')) q('#mcpRevokeAll').onclick = function () {
          if (!confirm('Revoke all active AI tokens of all users?')) return;
          post('_mcp_tokens/revoke', { all: true }).then(function (r) { toast(r.revoked + ' token(s) revoked.'); veMcp(); }).catch(function (e) { toast(e.message, true); });
        };
      }).catch(function (e) { box.innerHTML = '<h3 style="margin-top:0">AI access</h3><div class="empty">Could not load: ' + esc(e.message) + '</div>'; });
  }
  function luuAccount() {
    var b = $('#accSave'); if (b) b.disabled = true;
    post('_profile', { name: ($('#accName') || {}).value || '', start: ($('#accStart') || {}).value || '' })
      .then(function (j) { toast(j.message || 'Saved.'); S.sig = ''; return load(); })
      .then(function () { renderAccount(); })
      .catch(function (e) { toast(e.message, true); if (b) b.disabled = false; });
  }

  // People (14.12.2026): person-centric - who Dixi knows, what each can open, admin label, last sign-in.
  // The report-centric list (old Access) and Admins are tabs of the same menu item.
  function veTabNguoi(cur) {
    var tabs = [['people', 'People'], ['acl', 'By report'], ['scopes', 'Data scopes'], ['admins', 'Admins']];
    $$('[data-ptabs]').forEach(function (el) {
      el.innerHTML = tabs.map(function (t) { return '<button data-go="' + t[0] + '" aria-pressed="' + (t[0] === cur) + '">' + t[1] + '</button>'; }).join('');
    });
  }
  function renderPeople() {
    var box = $('#pplWrap'); if (!box) return;
    fetch('_people').then(function (r) { return r.json(); }).then(function (d) {
      if (d.error) { box.innerHTML = '<div class="empty">' + esc(d.error) + '</div>'; return; }
      S.people = d; vePeople();
    }).catch(function (e) { box.innerHTML = '<div class="empty">Could not read: ' + esc(e.message) + '</div>'; });
  }
  function vePeople() {
    var d = S.people; if (!d || !$('#pplWrap')) return;
    var loc = S.pplLoc || '', q = String(S.pplQ || '').trim().toLowerCase();
    var khop = function (p, f) {
      var loc = f === undefined ? S.pplLoc || '' : f;
      if (q && (p.email + ' ' + (p.name || '')).toLowerCase().indexOf(q) < 0) return false;
      if (loc === 'never') return !p.lastSeen;
      if (loc === 'idle') return !p.lastSeen || ageDays(p.lastSeen) > 90;
      if (loc === 'expiring') return p.expiring > 0;
      if (loc === 'admin') return p.admin;
      if (loc === 'none') return !p.admin && !p.view;
      return true;
    };
    var ds = d.people.filter(function (p) { return khop(p); });
    var dem = function (f) { return d.people.filter(function (p) { return khop(p, f); }).length; };
    $('#pplSub').textContent = ds.length + (ds.length === 1 ? ' person' : ' people');
    // Search + audit filters are drawn once (typing must survive redraws), the table below them is redrawn.
    if (!$('#pplQ')) {
      $('#pplWrap').innerHTML = '<div class="acl-loc"><input class="btn" type="search" id="pplQ" style="flex:1;min-width:220px;text-align:left" placeholder="Search by name or email">'
        + '<select class="sel" id="pplLoc" aria-label="Filter"></select></div><div id="pplBang"></div>';
    }
    $('#pplLoc').innerHTML = [['', 'All people'], ['never', 'Never signed in'], ['idle', 'Not signed in for 90 days'],
      ['expiring', 'Access ending within 14 days'], ['none', 'No access to any report'], ['admin', 'Admins']].map(function (o) {
      return '<option value="' + o[0] + '"' + (loc === o[0] ? ' selected' : '') + '>' + o[1] + (o[0] ? ' (' + dem(o[0]) + ')' : '') + '</option>';
    }).join('');
    $('#pplBang').innerHTML = '<div class="card" style="padding:0"><div><table class="t fit"><thead><tr><th>Person</th><th style="width:15%">Role</th><th style="width:20%">Can open</th><th class="c3" style="width:20%">Groups</th><th class="c2" style="width:130px">Last signed in</th><th style="width:36px"></th></tr></thead><tbody>'
      + (ds.map(function (p) {
        var vai = p.admin ? '<span class="badge b-brand">Admin</span>' : p.own ? 'Owner of ' + p.own : p.edit ? 'Editor' : p.view ? 'Viewer' : '<span class="note">No access</span>';
        var mo = S.pplMo === p.email;
        return '<tr class="dong-mo" data-pplmo="' + esc(p.email) + '" title="View the access of this person"><td class="nm"><b>' + esc(p.name || p.email.split('@')[0]) + '</b><div class="note" translate="no">' + esc(p.email) + '</div></td><td>' + vai + '</td>'
          + '<td>' + (p.admin ? 'All ' + d.reports + ' reports' : p.view + ' of ' + d.reports)
          + (p.expiring ? ' <span class="badge b-warn">' + p.expiring + ' ending soon</span>' : '') + (!p.admin && p.edit ? '<div class="note">can edit ' + p.edit + '</div>' : '') + '</td>'
          + '<td class="note c3">' + (p.groups.length ? esc(p.groups.join(', ')) : '—') + '</td>'
          + '<td class="c2">' + (p.lastSeen ? esc(ngayTruoc(p.lastSeen)) : '<span class="badge b-warn">Never</span>') + '</td>'
          + '<td class="act" style="color:var(--muted)">' + (mo ? '▴' : '▾') + '</td></tr>'
          + (mo ? '<tr><td colspan="6" style="background:var(--surface-2)"><div id="pplChiTiet">' + (S.pplCt || '<p class="note">Loading…</p>') + '</div></td></tr>' : '');
      }).join('') || '<tr><td colspan="6" class="note">No people match.</td></tr>')
      + '</tbody></table></div></div>'
      + '<p class="note">To remove access granted through a group, remove the person from the group. '
      + 'A group defined by an email domain always includes everyone at that domain.</p>';
  }
  /** One person opened in the list: what they can open and why (same answer as «View as»), plus Revoke. */
  function moNguoi(email) {
    if (S.pplMo === email) { S.pplMo = null; S.pplCt = ''; return vePeople(); }
    S.pplMo = email; S.pplCt = ''; vePeople();
    fetch('_nhu?email=' + encodeURIComponent(email))
      .then(function (r) { return r.json().then(function (j) { if (!r.ok) throw new Error(j.error || ('HTTP ' + r.status)); return j; }); })
      .then(function (j) {
        if (S.pplMo !== email) return;
        var p = (S.people.people || []).filter(function (x) { return x.email === email; })[0] || {};
        var mo = j.reports.filter(function (r) { return r.vai; });
        var vaiTen = S.data.env.vaiTen;
        var coRls = mo.some(function (r) { return !!r.rls; });
        S.pplCt = '<div style="padding:4px 2px">'
          + (mo.length ? '<table class="t"><thead><tr><th>Report</th><th>Role</th><th>Access source</th>' + (coRls ? '<th>Data scope</th>' : '') + '</tr></thead><tbody>'
            + mo.map(function (r) {
              var sc = r.rls ? r.rls.scope : undefined;
              return '<tr><td><b>' + esc(r.title) + '</b></td><td>' + esc(vaiTen[r.vai] || r.vai) + '</td><td class="note">'
                + r.nguon.map(function (n) { return esc(n.qua) + (n.het ? ' (expired ' + esc(fmtD(n.den)) + ')' : n.den ? ' (until ' + esc(fmtD(n.den)) + ')' : ''); }).join('<br>') + '</td>'
                + (coRls ? '<td>' + (sc === undefined ? '<span class="note">—</span>' : sc === null ? 'All data' : r.rls.none ? '<span class="badge b-err">No rows</span>' : '<span translate="no">' + esc(r.rls.text) + '</span>') + nguonDl(r) + '</td>' : '') + '</tr>';
            }).join('') + '</tbody></table>'
            : '<p class="note">' + (j.laAdmin ? 'Admins can open all reports.' : 'No access to any report.') + '</p>')
          + (!p.admin && (p.direct || (p.listGroups || []).length)
            ? '<div class="actions" style="margin-top:10px"><button class="btn danger" data-pplthuhoi="' + esc(email) + '">Revoke access…</button>'
              + '<span class="note">' + (p.direct ? 'Direct access to ' + p.direct + ' report' + (p.direct === 1 ? '' : 's') : 'No direct access') + '</span></div>'
            : (p.admin ? '<p class="note">Admins can open every report. Remove admin rights on the Admins tab.</p>' : ''))
          + '</div>';
        if ($('#pplChiTiet')) $('#pplChiTiet').innerHTML = S.pplCt;
      })
      .catch(function (e) { S.pplCt = '<p class="note" style="color:var(--err)">' + esc(e.message) + '</p>'; if ($('#pplChiTiet')) $('#pplChiTiet').innerHTML = S.pplCt; });
  }

  /** Where a person's rows come from: the rules of the report, or «Data scopes» (your database, a file, by hand). */
  function nguonDl(r) {
    var ds = (r.rls && r.rls.rules) || [], TEN = { sync: 'database', file: 'file', manual: 'manual entry' }, ra = [];
    ds.forEach(function (g) {
      var t = g.free ? 'not limited by ' + g.dimension : !g.shared ? 'rule of this report' : 'Data scopes, ' + (TEN[g.source] || g.source) + (g.via ? ', group ' + g.via : '') + (g.from ? ', through ' + g.from.dimension + ' = ' + (g.from.value === '*' ? 'all' : g.from.value) : '') + (g.until ? ', until ' + fmtD(g.until) : '');
      if (ra.indexOf(t) < 0) ra.push(t);
    });
    return ra.length ? '<div class="note" style="font-size:12px">' + ra.map(esc).join('<br>') + '</div>' : '';
  }
  function go(view) {
    S.view = view;
    var section = view === 'preview' || view === 'tools' ? 'catalog' : view;   // drafts and tools share the catalog list
    $$('.view').forEach(function (s) { s.classList.toggle('on', s.dataset.view === section); });
    $$('#nav .nav-i').forEach(function (b) { b.setAttribute('aria-current', navDangMo(b.dataset.go) && (!b.dataset.lock || b.dataset.lock === S.lock) ? 'true' : 'false'); });
    $('#nav').classList.remove('on');
    if ($('#meMenu')) $('#meMenu').classList.remove('on');
    if (section === 'account') renderAccount();
    if (section === 'people') renderPeople();
    if (section === 'acl' || section === 'admins' || section === 'people' || section === 'scopes') veTabNguoi(section);
    if (section === 'scopes' && window.DIXI_SCOPES) window.DIXI_SCOPES.render($('#scopesWrap'), { confirm: confirmBox, toast: toast });
    if (section === 'catalog') renderCatalog();
    if (section === 'usage') renderUsage();
    if (section === 'trash') renderTrash();
    if (section === 'lock') renderLock();
    // Explore = the hub: drag-and-drop on models · a connection's tables · models (explore-canvas.client.js).
    if (section === 'explore') { if (window.DIXI_HUB) window.DIXI_HUB.render($('#exWrap')); else if (window.DIXI_EXPLORE) window.DIXI_EXPLORE.render($('#exWrap')); }
    if (section === 'metrics' && window.DIXI_CATALOG) window.DIXI_CATALOG.render($('#ctWrap'));
    if (section === 'nhom') renderNhom();
    if (section === 'bo') renderBo();
    if (section === 'lich') renderLich();
    if (section === 'settings') { renderSettings(); veBackup(); veBranding(); }
    // Frame page: load on first open, keep the #connections / #telegram address so F5 and shared links land in the right place.
    var KHUNG = { conn: 'connections', tele: 'telegram', shares: 'shares', entry: 'entry', health: 'health' };
    if (KHUNG[section]) {
      var f = document.querySelector('[data-view="' + section + '"] iframe');
      if (f && !f.getAttribute('src')) f.setAttribute('src', f.dataset.src);
      coKhung();
    }
    // Explore keeps its own #explore=… (the question being asked), so it can be bookmarked and sent.
    if (section !== 'explore') { try { history.replaceState(null, '', KHUNG[section] ? '#' + KHUNG[section] : location.pathname + location.search); } catch (e) {} }
  }
  /** Frame as tall as the rest of the screen — the child page scrolls inside, so its dialogs
   *  always appear centered in the visible area (a content-height frame could put dialogs off screen). */
  function coKhung() {
    $$('.khung-f').forEach(function (f) {
      var top = f.getBoundingClientRect().top;
      if (top > 0) f.style.height = Math.max(420, window.innerHeight - top) + 'px';
    });
  }
  window.addEventListener('resize', coKhung);

  // Days the data is stale, counted by period (builtFor), not by build time:
  // rebuilding today but still using numbers from a period 2 weeks ago means the data is still 2 weeks old.
  function ageDays(period) {
    if (!period) return null;
    var d = Date.parse(String(period).slice(0, 10) + 'T00:00:00Z');
    if (isNaN(d)) return null;
    var today = Date.parse(S.data.env.today + 'T00:00:00Z');
    return Math.max(0, Math.round((today - d) / 86400000));
  }
  function ageBadge(r) {
    return tuoiNhan(r) + ((r.look || []).length ? ' <button type="button" class="badge b-warn" style="border:0;cursor:pointer;font-family:inherit" data-look="' + esc(r.id) + '" title="' + esc(r.look.join(' · ')) + '">Check figures</button>' : '');
  }
  function tuoiNhan(r) {
    var p = r.activePeriod;
    if (!p) return '<span class="age age-warn">No data</span>';
    // Measured from the data when Dixi could; otherwise from the period's own date.
    if (r.fresh && r.fresh.empty) return '<span class="age age-old" title="' + esc(r.fresh.text) + '">No data found</span>';
    var n = r.fresh ? r.fresh.behind : ageDays(p);
    var cls = n === null ? 'age-warn' : n <= 2 ? 'age-ok' : n <= 7 ? 'age-warn' : 'age-old';
    var chu = n === 0 ? 'Data is for today · published period ' + fmtD(p)
      : 'Data is ' + n + (n === 1 ? ' day' : ' days') + ' old · published period ' + fmtD(p);
    if (r.fresh) return '<span class="age ' + cls + '" title="' + esc(r.fresh.text) + '">' + esc(n === 0 ? 'Up to date' : n + (n === 1 ? ' day behind' : ' days behind')) + '</span>';
    return '<span class="age ' + cls + '" title="' + esc(chu) + '">' + esc(tuoiKy(p)) + '</span>';
  }
  var DOW_EN = ['', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  /** Four rules (daily / weekly / monthly / specific dates), also reads old schedules that only have freq/time.
   *  Returns exactly the shape the Schedule view uses. */
  function luatCua(s) {
    s = s || {};
    if (s.daily || s.weekly || s.monthly || s.dates) {
      return {
        daily: s.daily || { enabled: false, time: s.time || '09:30' },
        weekly: s.weekly || { enabled: false, time: s.time || '09:30', dows: [1] },
        monthly: s.monthly || { enabled: false, time: s.time || '09:30', doms: [1] },
        dates: s.dates || { enabled: false, time: s.time || '09:30', list: [] },
      };
    }
    var t = s.time || '09:30';
    var on = s.enabled !== false;
    return {
      daily: { enabled: on && s.freq !== 'weekly' && s.freq !== 'monthly', time: t },
      weekly: { enabled: on && s.freq === 'weekly', time: t, dows: (s.dows && s.dows.length ? s.dows : [Number(s.dow) || 1]) },
      monthly: { enabled: on && s.freq === 'monthly', time: t, doms: (s.doms && s.doms.length ? s.doms : [1]) },
      dates: { enabled: false, time: t, list: [] },
    };
  }
  /** Options of a period picker. A day with several versions becomes a group: pick the day, then the time. */
  function chonKy(ps, act) {
    var ra = '', i = 0, o = function (p, chu) { return '<option value="' + esc(p.date) + '"' + (p.date === act ? ' selected' : '') + '>' + esc(chu) + '</option>'; };
    while (i < ps.length) {
      var j = i; while (j < ps.length && ps[j].day === ps[i].day) j++;
      if (j - i === 1) ra += o(ps[i], fmtD(ps[i].date));
      else ra += '<optgroup label="' + esc(fmtD(ps[i].day)) + '">' + ps.slice(i, j).map(function (p) { return o(p, fmtD(p.day).slice(0, 5) + ' · ' + p.ten); }).join('') + '</optgroup>';
      i = j;
    }
    return ra;
  }
  /** Today in the browser as 'YYYY-MM-DD' (same clock the rest of this view uses for «next run»). */
  function homNayISO() {
    var n = new Date();
    return n.getFullYear() + '-' + ('0' + (n.getMonth() + 1)).slice(-2) + '-' + ('0' + n.getDate()).slice(-2);
  }
  /** "31/12/2026, 05/01/2027 +3 more" — short enough for a table cell. */
  function moTaNgay(list) {
    list = list || [];
    var dau = list.slice(0, 3).map(fmtD).join(', ');
    return list.length > 3 ? dau + ' +' + (list.length - 3) + ' more' : dau;
  }
  /** Time boxes of one schedule rule: one by default, «+ Add a time» for several runs a day. */
  function oNhapGio(k, ds) {
    return ds.map(function (g) {
      return '<span class="gio"><input type="time" step="60" data-gio="' + k + '" value="' + esc(g) + '" aria-label="Run time for the ' + k.toLowerCase() + ' schedule">'
        + (ds.length > 1 ? '<button type="button" data-giobot="' + k + '" aria-label="Remove this time">\u00d7</button>' : '') + '</span>';
    }).join('') + (ds.length < 12 ? '<button type="button" class="btn sm" data-giothem="' + k + '">+ Add time</button>' : '');
  }
  function docGio(k) { return $$('#sch' + k + 'Times input[data-gio]').map(function (i) { return i.value; }).filter(Boolean); }
  /** «Keep every run» only matters when a day has several. */
  function xetKeep() {
    var n = Math.max.apply(null, ['Daily', 'Weekly', 'Monthly', 'Dates'].map(function (k) { return $('#sch' + k + 'En') && $('#sch' + k + 'En').checked ? docGio(k).length : 0; }));
    if ($('#schKeep')) $('#schKeep').hidden = n < 2;
  }
  /** Chips for the specific-dates rule. The chips ARE the list: Save reads them back from data-date. */
  function chipNgay(list) {
    var hom = homNayISO();
    list = (list || []).slice().sort();
    if (!list.length) return '<span class="note" id="schDateEmpty">No dates.</span>';
    return list.map(function (x) {
      return '<span class="pill" data-date="' + esc(x) + '"' + (x < hom ? ' style="opacity:.55" title="Past date, removed on save"' : '') + '>'
        + esc(fmtD(x)) + '<button type="button" data-schdatedel aria-label="Remove date">\u00d7</button></span>';
    }).join('');
  }
  function gioCua(l) { return (l.times && l.times.length ? l.times : [l.time]).join(', '); }
  /** "daily at 09:30 · monthly on day 1 at 06:00" — lists EVERY enabled rule. */
  function moTaLich(s) {
    var L = luatCua(s), ra = [];
    if (L.daily.enabled) ra.push('daily at ' + gioCua(L.daily));
    if (L.weekly.enabled) ra.push('weekly on ' + (L.weekly.dows || [1]).map(function (n) { return DOW_EN[n]; }).join(', ') + ' at ' + gioCua(L.weekly));
    if (L.monthly.enabled) ra.push('monthly on day ' + (L.monthly.doms || [1]).join(', ') + ' at ' + gioCua(L.monthly));
    if (L.dates.enabled) ra.push('on ' + moTaNgay(L.dates.list) + ' at ' + gioCua(L.dates));
    return ra.length ? ra.join(' \u00b7 ') : 'paused';
  }
  /** "09:30 on 19/11" — the next run, worked out by the server (the same rules the scheduler uses, on its clock). */
  function lanChayToi(r) {
    return r.next ? r.next.time + ' on ' + fmtDM(r.next.date) : 'paused';
  }
  /** Schedule status of ONE report, from today's runs as the scheduler sees them.
   *  This is what answers «late or not»: a report that only runs on Fridays still has
   *  on-time data on Tuesday morning even if it is three days old — data age is NOT the yardstick. */
  function trangThaiLich(r) {
    if (!r.sched) return { cls: 'b-mute', chu: 'not scheduled', ghi: 'uploaded manually' };
    if (!r.sched.enabled) return { cls: 'b-mute', chu: 'paused', ghi: 'no rule is enabled' };
    if (r.phase === 'dang-dung') return { cls: 'b-ok', chu: 'running', ghi: r.step || '' };
    if (r.phase === 'cho-dung') return { cls: 'b-warn', chu: 'queued', ghi: 'waiting for memory' };
    var ds = (r.slots || []).filter(function (x) { return x.st !== 'ahead' && x.st !== 'skipped'; });
    var co = function (st) { return ds.filter(function (x) { return x.st === st; }); };
    var gio = function (a) { return a.map(function (x) { return x.time; }).join(', '); };
    if (co('retry').length) return { cls: 'b-warn', chu: 'retrying', ghi: gio(co('retry')) + ' failed, next attempt at ' + clock(co('retry')[0].next) };
    if (co('failed').length) return { cls: 'b-err', chu: 'failed today', ghi: gio(co('failed')) };
    if (co('missed').length) return { cls: 'b-warn', chu: 'missed run', ghi: gio(co('missed')) + ': the app was not running' };
    if (co('due').length) return { cls: 'b-err', chu: 'overdue, not run', ghi: 'due at ' + gio(co('due')) + ' today' };
    if (ds.length) return { cls: 'b-ok', chu: r.slots.length > 1 ? ds.length + ' of ' + r.slots.length + ' runs complete' : 'ran today', ghi: ds.some(function (x) { return x.partial; }) ? 'the source data was incomplete' : '' };
    return { cls: 'b-mute', chu: 'not yet due', ghi: '' };
  }
  function renderLich() {
    var box = $('#lichWrap');
    if (!box || !S.data) return;
    var all = (S.data.reports || []).filter(function (r) { return !r.isPreview; });
    var theoLich = all.filter(function (r) { return r.sched; });
    var tay = all.filter(function (r) { return !r.sched; });
    var bat = theoLich.filter(function (r) { return r.sched.enabled; });
    var treDS = theoLich.filter(function (r) { return trangThaiLich(r).chu === 'overdue, not run'; });
    var hang = theoLich.slice().sort(function (a, b) {
      // What needs attention first: overdue ones, then the ones about to run.
      var ta = trangThaiLich(a).chu === 'overdue, not run' ? 0 : 1;
      var tb = trangThaiLich(b).chu === 'overdue, not run' ? 0 : 1;
      if (ta !== tb) return ta - tb;
      var khoa = function (r) { return r.next ? r.next.date + r.next.time : '9'; };
      return khoa(a) < khoa(b) ? -1 : 1;
    }).map(function (r) {
      var t = trangThaiLich(r);
      var chu = (r.chu || []).map(function (g) { return g.kieu === 'nhom' ? tenNhom(g.id) : String(g.id).split('@')[0]; });
      return '<tr><td class="nm"><b>' + esc(r.title) + '</b><div class="note">' + esc(ma(r.id)) + '</div></td>'
        + '<td class="note c2">' + esc(moTaLich(r.sched)) + '</td>'
        + '<td>' + (r.sched.enabled ? esc(lanChayToi(r)) : '<span class="note">—</span>') + '</td>'
        + '<td class="c3">' + (r.builtAt
          ? esc(fmtD(r.builtFor)) + '<div class="note">' + esc(vnISO(r.builtAt).slice(5, 16).replace('T', ' '))
            + (r.buildSec ? ' · ' + (r.buildSec >= 90 ? Math.round(r.buildSec / 60) + ' min' : Math.round(r.buildSec) + ' s') : '') + '</div>'
          : '<span class="note">never</span>') + '</td>'
        + '<td><span class="badge ' + t.cls + '">' + esc(t.chu) + '</span>'
        + (t.ghi ? '<div class="note">' + esc(String(t.ghi).slice(0, 48)) + '</div>' : '') + '</td>'
        + '<td class="note c3">' + (chu.length ? esc(chu.join(', ')) : '<span class="badge b-warn">no owner</span>') + '</td>'
        + '<td class="act"><div class="actions" style="justify-content:flex-end">'
        + (r.canManage ? '<button class="btn sm" data-lichsua="' + esc(r.id) + '">Edit</button>' : '')
        + '</div></td></tr>';
    }).join('');
    box.innerHTML = '<div class="card">'
      + '<div class="kpis">'
      + '<div class="kpi"><b>' + bat.length + '</b><span>reports on schedule</span></div>'
      + '<div class="kpi"><b>' + (theoLich.length - bat.length) + '</b><span>paused</span></div>'
      + '<div class="kpi"><b' + (treDS.length ? ' style="color:var(--err)"' : '') + '>' + treDS.length + '</b><span>overdue, not run</span></div>'
      + '<div class="kpi"><b>' + tay.length + '</b><span>not scheduled</span></div>'
      + '</div>'
      + (hang
        ? '<div style="overflow-x:auto"><table class="t fit"><thead><tr>'
          + '<th>Report</th><th class="c2" style="width:17%">Schedule</th><th style="width:130px">Next run</th><th class="c3" style="width:130px">Last run</th><th style="width:16%">Status</th><th class="c3" style="width:13%">Owner</th><th style="width:76px"></th>'
          + '</tr></thead><tbody>' + hang + '</tbody></table></div>'
        : '<p class="note">No schedules.</p>')
      + (tay.length
        ? '<p class="note" style="margin-bottom:0"><b>Not scheduled:</b> '
          + tay.map(function (r) { return '<span title="' + esc(ma(r.id)) + '">' + esc(r.title) + '</span>'; }).join(' · ')
          + ' (uploaded manually)</p>'
        : '')
      + '</div>'
      // The schedule page redraws every few seconds: reuse the last sends table, refetch at most once a minute.
      + (S.data.me.isAdmin ? '<div class="card" id="lichGui">' + (S.lichGui ? S.lichGui.html : '<h3>Deliveries</h3><p class="note">Loading…</p>') + '</div>' : '');
    if (S.data.me.isAdmin && (!S.lichGui || Date.now() - S.lichGui.at > 60000)) veLichGui();
  }
  /** Telegram sends on the Schedules page (14.12.2026): one timeline of «what runs when». Edited on Channels. */
  var DOW_EN2 = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  function veLichGui() {
    fetch('_telegram').then(function (r) { return r.json(); }).then(function (d) {
      var el = $('#lichGui'); if (!el) return;
      var khi = function (j) {
        var t = j.time || '';
        if (j.repeat === 'weekdays') return 'Weekdays ' + t;
        if (j.repeat === 'weekly') return 'Weekly ' + (j.weekdays || []).map(function (x) { return DOW_EN2[x]; }).join(', ') + ' ' + t;
        if (j.repeat === 'monthly') return 'Monthly, day ' + (j.monthDay || 1) + ' ' + t;
        return 'Daily ' + t;
      };
      var jobs = d.jobs || [], bc = {};
      (d.reports || []).forEach(function (r) { bc[r.id] = r; });
      var html = '<h3>Deliveries</h3><p class="note" style="margin-top:0">Scheduled report deliveries to channels. Manage them in <button class="lk" data-go="tele">Channels</button>.</p>'
        + (jobs.length ? '<div><table class="t fit"><thead><tr><th>Report</th><th class="c3" style="width:22%">Channel</th><th style="width:24%">Schedule</th><th style="width:24%">Last sent</th></tr></thead><tbody>'
          + jobs.map(function (j) {
            var last = j.last ? (j.last.ok ? '<span class="badge b-ok">Sent</span>' : '<span class="badge b-err">Error</span>') + ' <span class="note">' + esc(gioNgan(j.last.at)) + '</span>'
              + (!j.last.ok && j.last.error ? '<div class="note">' + esc(String(j.last.error).slice(0, 90)) + '</div>' : '') : '<span class="note">Not sent</span>';
            var r = bc[j.report] || {};
            return '<tr><td class="nm"><b>' + esc(r.title || j.report) + '</b><div class="note">' + esc(r.code || '') + '</div></td>'
              + '<td class="c3">Telegram<div class="note">' + esc(j.chatId || '') + '</div></td>'
              + '<td>' + (j.enabled ? esc(khi(j)) : '<span class="badge b-mute">Paused</span>') + '</td>'
              + '<td>' + last + '</td></tr>';
          }).join('') + '</tbody></table></div>'
          : '<p class="note">No deliveries. Add one in Channels.</p>');
      S.lichGui = { at: Date.now(), html: html };
      el.innerHTML = html;
    }).catch(function () { var el = $('#lichGui'); if (el) el.innerHTML = '<h3>Deliveries</h3><p class="note">Could not load the delivery schedules.</p>'; });
  }
  /** Whose clock the schedule follows: the report's own time zone, or the installation's. */
  function tenGio(r) { return r.tzName || window.DIXI_CFG.tzName; }
  function schedChip(r) {
    if (!r.sched) return '';
    if (!r.sched.enabled) return '<span class="badge b-mute">Schedule paused</span>';
    // In the list, what people need to know is whether this report updates ITSELF —
    // the full frequency is kept for the Schedules tab and the tooltip.
    var day = moTaLich(r.sched);
    // r.sched.time is the OLD single-rule field and knows nothing about specific dates: take the first enabled rule.
    var L = luatCua(r.sched);
    var bat = ['daily', 'weekly', 'monthly', 'dates'].filter(function (k) { return L[k] && L[k].enabled; })[0];
    var gs = bat ? (L[bat].times || [L[bat].time]) : [r.sched.time], gio = esc(gs.length > 2 ? gs.length + ' times a day' : gs.join(', '));
    // A live report: the schedule only makes the kept snapshot (one period per day) — say so, so it does not read as
    // «this report updates at 09:30» next to the Live badge.
    if (r.live) return '<span class="badge b-mute" title="Keeps a full snapshot ' + esc(day) + ' (' + esc(tenGio(r)) + ')">Daily snapshot ' + gio + '</span>';
    return '<span class="badge b-mute" title="Refreshes ' + esc(day) + ' (' + esc(tenGio(r)) + ')">Scheduled ' + gio + '</span>';
  }
  /** Direct queries (live.js): the report refreshes from the source while it is open. Green ONLY when the last
   *  refresh worked; red when it failed; grey when it has not run since the app started. */
  function liveChip(r) {
    if (!r.live) return '';
    var ttl = esc(String(r.live.ttl));
    if (r.live.error) return '<span class="badge b-err" title="' + esc(r.live.error) + '">Live refresh failed</span>';
    if (!r.live.at) return '<span class="badge b-mute" title="Not refreshed since the app started. The next refresh runs when the report is opened.">Live (' + ttl + ' s)</span>';
    return '<span class="badge b-ok" title="Updates from the data source while the report is open, at most every '
      + ttl + ' seconds">Live (' + ttl + ' s)</span>';
  }
  // The most common error with a new package: the service account cannot read a table yet. Translate
  // it into plain words with the table name; don't make users read the raw Databricks error.
  function loiThanThien(e) {
    if (!e || !/PERMISSION_DENIED|does not have|UNAUTHORIZED/i.test(e)) return '';
    var m = /on (?:Table|Volume|Schema|Catalog) '([^']+)'/i.exec(e) || /'([a-z0-9_]+\.[a-z0-9_]+\.[a-z0-9_]+)'/i.exec(e);
    return 'The service account cannot read ' + (m ? '<b>' + esc(m[1]) + '</b>' : 'a table this report needs')
      + '. Grant access, then refresh again.';
  }
  // Report kind was inferred from the FIRST LETTER of the display code — Khoa's convention (A001… are
  // periodic reports, B001 are analyses). No new field, so nothing to type by hand and
  // no second source of truth; change the code and the group follows.
  // Read from the admin-managed book file (env.loai); keep the two built-in kinds as a base so the
  // right names still show before the book file exists or when the connection drops.
  function bangLoai() { return Object.assign({ report: 'Report', dashboard: 'Dashboard', analysis: 'Analysis', tool: 'Tool' }, (S.data && S.data.env && S.data.env.loai) || {}); }
  /** A tool (kind «tool») is listed under Tools, everything else under Reports. */
  function laTool(r) { return (r && r.tag) === 'tool'; }
  function tenLoai(id) { return bangLoai()[id] || String(id || ''); }
  function loaiCua(r) {
    // The tag is what the server returns (set by hand, or inferred from the code when nobody set one). The UI
    // does NOT guess any more — that guess was exactly what forced a code change to change the tag.
    var tg = r.tag || '';
    if (!tg) return { ma: '', ten: 'Untagged' };
    return { ma: tg, ten: tenLoai(tg) };
  }
  // Which group, what the group is called, and group order — one small function per grouping. Order
  // (`uu`) decides which group sits on top: what needs attention comes first, not a mechanical A–Z.
  var CACH_NHOM = {
    loai: function (r) { var lo = loaiCua(r); return { khoa: lo.ma || 'z', ten: lo.ten, uu: lo.ma || 'z' }; },
    lich: function (r) {
      var t = trangThaiLich(r);
      var uu = { 'overdue, not run': '1', 'running': '2', 'queued': '2', 'not yet due': '3',
        'ran today': '4', 'paused': '5', 'not scheduled': '6' }[t.chu] || '9';
      return { khoa: t.chu, ten: t.chu, uu: uu };
    },
    chu: function (r) {
      var ds = (r.chu || []).map(function (g) { return g.kieu === 'nhom' ? tenNhom(g.id) : String(g.id).split('@')[0]; });
      if (!ds.length) return { khoa: '~', ten: 'No owner', uu: '0' };   // missing owner goes first, that's work to do
      return { khoa: ds.join(', '), ten: ds.join(', '), uu: '1' + ds.join(', ') };
    },
    tuoi: function (r) {
      var n = ageDays(r.activePeriod);
      if (n === null) return { khoa: 'x', ten: 'Never refreshed', uu: '0' };
      if (n === 0) return { khoa: 'a', ten: 'Today', uu: '1' };
      if (n <= 2) return { khoa: 'b', ten: 'Within 2 days', uu: '2' };
      if (n <= 7) return { khoa: 'c', ten: 'Within a week', uu: '3' };
      return { khoa: 'd', ten: 'Older than a week', uu: '4' };
    },
  };
  function nhomDaGap(cach) {
    try { return JSON.parse(localStorage.getItem('dixi-nhom-gap.' + cach) || '[]'); } catch (e) { return []; }
  }
  function datNhomGap(cach, ds) {
    try { localStorage.setItem('dixi-nhom-gap.' + cach, JSON.stringify(ds.slice(0, 40))); } catch (e) { /* ignore */ }
  }
  function rowHtml(r) {
    // Status badge shows ONLY when something is up: "Ready" stuck on every row
    // says nothing and just makes the row longer.
    var meta = ['<span class="rid">' + esc(ma(r.id)) + '</span>'];
    var lo = loaiCua(r);
    if (lo.ma) meta.push('<span class="badge b-mute" title="Kind">' + esc(lo.ten) + '</span>');
    if (r.phase !== 'san-sang') meta.push(phaseBadge(r));
    if (r.isPreview) meta.push('<span class="badge b-warn" title="Not published">Draft</span>');
    // "Manual upload" says exactly what to do to update it, while "built elsewhere"
    // only describes where it comes from — people browsing the list don't need that.
    if (r.external) meta.push('<span class="badge b-brand" title="Updated by uploading a new file">Manual</span>');
    var sc = schedChip(r); if (sc) meta.push(sc);
    var lc = liveChip(r); if (lc) meta.push(lc);
    // At the end of the sub-line everyone reads it as the last update — so drop the word "Updated".
    if (r.builtAt) {
      meta.push('<span title="Last updated">' + esc(fmtDM(vnISO(r.builtAt).slice(0, 10)))
        + ' ' + esc(clock(r.builtAt)) + '</span>');
    }
    // Build duration is an admin concern — it is already in the Manage panel, so dropped here.
    if (r.error) {
      var than = loiThanThien(r.error);
      meta.push('<span class="badge b-err" title="' + esc(r.error) + '">' + (than ? 'No data access' : 'Error: ' + esc(r.error.slice(0, 70))) + '</span>');
    }

    var right = [ageBadge(r)];
    if (r.periods && r.periods.length) {
      right.push('<select class="sel" data-period="' + esc(r.id) + '" title="Data period">'
        + chonKy(r.periods, r.activePeriod) + '</select>');
    }
    // With no build yet, the left-hand badge already says so; don't repeat it.
    if (r.ready) right.push('<a class="btn primary" id="open-' + esc(r.id) + '" href="r/' + esc(r.id) + '?period=' + esc(r.activePeriod) + '' + (r.canManage ? '#dixi-edit' : '') + '" target="_blank" rel="noopener">Open</a>');
    if (r.choKichHoat) right.push('<button class="btn primary" data-kichhoat="' + esc(r.id.replace(/-preview$/, '')) + '">Publish</button>');
    // Secondary actions go into one button, so the right column has the same height on every row.
    var busy = r.phase === 'dang-dung' || r.phase === 'cho-dung';
    // Print / PDF and the data as Excel are for EVERY reader (15.12.2026: viewers had no way to reach them — they
    // lived only in the Manage panel). Both follow the period picked on the row.
    var mang = r.ready ? '<a href="r/' + esc(r.id) + '?period=' + esc(r.activePeriod) + '&print=1" id="print-' + esc(r.id) + '" target="_blank" rel="noopener"'
        + ' title="Opens the report and the print dialog. Select Save as PDF to create a PDF file.">' + ic('doc') + 'Print / PDF</a>'
        + '<button data-xlsx="' + esc(r.id) + '" data-xperiod="' + esc(r.activePeriod || '') + '" id="xl-' + esc(r.id) + '" title="Report data, one sheet per dataset">' + ic('download') + 'Download data (Excel)</button>' : '';
    var quanLy = r.canManage ? (r.external
          ? '<button data-upnew="' + esc(r.id) + '">' + ic('refresh') + 'Upload new version</button>'
          : '<button data-refresh="' + esc(r.id) + '"' + (busy ? ' disabled' : '') + '>' + ic('refresh') + 'Refresh data</button>')
        + '<button data-manage="' + esc(r.id) + '">' + ic('gear') + 'Manage</button>' : '';
    if (mang || quanLy) {
      right.push('<div class="more"><button class="btn" data-more="' + esc(r.id) + '" title="More actions" aria-label="More actions for ' + esc(r.title) + '">' + ic('more') + '</button>'
        + '<div class="more-menu" id="mm-' + esc(r.id) + '">' + mang + quanLy + '</div></div>');
    }
    // The source note must stay reachable, but it is long and only needed when someone wonders —
    // hang it on the ⓘ next to the title, full text on hover. The full version is in the Manage panel.
    var info = r.ghiChu ? '<span class="r-info" title="' + esc(r.ghiChu) + '">i</span>' : '';
    return '<div class="row"' + (r.canManage ? ' data-row="' + esc(r.id) + '" title="Click to manage"' : '') + '><div><div class="r-title">' + esc(r.title) + info + '</div><div class="r-meta">' + meta.join('') + '</div></div>'
      + '<div class="r-right">' + right.join('') + '</div></div>';
  }
  function sortRows(rows) {
    var by = S.sort;
    return rows.slice().sort(function (a, b) {
      // localeCompare: 'p&l' and 'P&L' sort together, and accented letters sort in alphabet order.
      if (by === 'name') return String(a.title).localeCompare(String(b.title), 'vi', { sensitivity: 'base', numeric: true });
      // Sort by ma(id) — the SAME function that draws the label on screen. It used to sort by the technical key
      // (like `sales`, `006`), so the picker said «Report code» while the order shown was
      // A006 · A004 · A005 · A002 · A001. numeric:true puts A2 before A10.
      if (by === 'id') return ma(a.id).localeCompare(ma(b.id), 'vi', { numeric: true });
      if (by === 'fresh') return (b.builtAt || 0) - (a.builtAt || 0);
      return String(a.builtFor || '') < String(b.builtFor || '') ? -1 : 1;    // oldest data first
    });
  }
  // ── Getting started (15.12.2026): five steps from a fresh install to a report the team receives ─────────────
  // Admins only, hidden once every step is done or when dismissed. Steps tick themselves from what exists.
  function renderStart() {
    var box = $('#startCard'); if (!box || !S.data) return;
    var d = S.data, me = d.me || {};
    var an = false; try { an = localStorage.getItem('dixi-start-hidden') === '1'; } catch (e) {}
    if (!me.isAdmin || an || S.view !== 'catalog') { box.innerHTML = ''; return; }
    if (S.connN === undefined) {
      S.connN = 0;
      fetch('_connections').then(function (r) { return r.json(); }).then(function (j) { S.connN = (j.items || []).length; renderStart(); }).catch(function () {});
    }
    var rs = (d.reports || []).filter(function (r) { return !r.isPreview; });
    var mau = function (r) { return /^sample-/.test(r.id); };
    var cuaMinh = rs.filter(function (r) { return !mau(r); });
    var buoc = [
      { xong: rs.some(mau) || cuaMinh.length > 0, ten: 'Explore sample reports', mo: 'Fictional data: three completed reports, one report that refreshes automatically, and a table for Explore.', nut: '<button class="btn sm" id="stSamples">Load samples</button>' },
      { xong: S.connN > 0, ten: 'Connect your data', mo: 'Databricks, BigQuery, Postgres, SQL Server, Snowflake, Google Sheets, Excel 365…', nut: '<button class="btn sm" data-go="conn">Open Connections</button>' },
      { xong: cuaMinh.length > 0, ten: 'Build your first report with AI', mo: 'Describe the report to Claude, ChatGPT or another AI assistant, review the preview, then publish it.', nut: '<button class="btn sm" id="stAi">Build with AI</button>' },
      { xong: cuaMinh.some(function (r) { return (r.quyen || []).some(function (g) { return g.vai !== 'chu'; }); }), ten: 'Share the report with your team', mo: 'Viewers are free of charge. Add people or groups on the Sharing tab of the report.', nut: cuaMinh.length ? '<button class="btn sm" data-stopen="' + esc(cuaMinh[0].id) + '" data-sttab="acl">Open Sharing</button>' : '' },
      { xong: cuaMinh.some(function (r) { return r.sched && r.sched.enabled; }), ten: 'Schedule refresh and delivery', mo: 'Refresh the report automatically and email it to its viewers.', nut: cuaMinh.length ? '<button class="btn sm" data-stopen="' + esc(cuaMinh[0].id) + '" data-sttab="sched">Open Schedule</button>' : '' },
    ];
    var n = buoc.filter(function (b) { return b.xong; }).length;
    if (n === buoc.length) { box.innerHTML = ''; return; }
    box.innerHTML = '<div class="card" style="margin-bottom:14px"><div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap"><h3 style="margin:0">Get started</h3>'
      + '<span class="note">' + n + ' of ' + buoc.length + ' complete</span><span style="flex:1;min-width:80px;height:6px;border-radius:3px;background:var(--surface-2);overflow:hidden">'
      + '<i style="display:block;height:100%;width:' + Math.round(n / buoc.length * 100) + '%;background:var(--ok)"></i></span><button class="lk" id="stHide">Hide</button></div>'
      + '<ol style="margin:10px 0 0;padding-left:20px">' + buoc.map(function (b) {
        return '<li style="margin:8px 0' + (b.xong ? ';color:var(--muted)' : '') + '"><b>' + (b.xong ? '✓ ' : '') + esc(b.ten) + '</b>'
          + (b.xong ? '' : '<div class="note" style="margin:2px 0 4px">' + esc(b.mo) + '</div>' + b.nut) + '</li>';
      }).join('') + '</ol></div>';
  }
  function renderCatalog() {
    renderStart();
    var d = S.data, q = S.q;
    // The kind filter choice is remembered across visits — people who mostly view Analysis don't pick it again.
    if (S.loai === undefined) {
      try { S.loai = localStorage.getItem('dixi-loc-loai') || ''; } catch (x) { S.loai = ''; }
    }
    if (S.nhom === undefined) {
      try {
        var luuNhom = localStorage.getItem('dixi-nhom-theo');
        S.nhom = luuNhom === null ? 'loai' : luuNhom;     // never chosen → group by kind
      } catch (x) { S.nhom = 'loai'; }
    }
    var wantPreview = S.view === 'preview';
    var wantTools = S.view === 'tools';
    $('#catTitle').textContent = wantTools ? 'Tools' : 'Reports';
    if ($('#nhomTheo')) $('#nhomTheo').style.display = wantTools ? 'none' : '';
    // Sorting, «Sync from storage» and «Add report» belong to Reports: Tools reuses this view but has none of them.
    if ($('#sort')) $('#sort').style.display = wantTools ? 'none' : '';
    if ($('#addRep')) $('#addRep').style.display = !wantTools && d.me.isAdmin ? '' : 'none';
    if ($('#aiOpen')) $('#aiOpen').style.display = !wantTools && !d.me.isGuest ? '' : 'none';
    if ($('#catMore')) $('#catMore').style.display = !wantTools && d.me.isAdmin && d.env.luuBen ? '' : 'none';
    // Published | Drafts: a draft (preview) is a state of a report, so it is a tab here, not a menu item.
    var soNhap = (d.reports || []).filter(function (r) { return r.isPreview; }).length;
    var tabs = $('#catTabs');
    if (tabs) {
      tabs.hidden = wantTools || (!soNhap && !wantPreview);
      tabs.innerHTML = '<button data-go="catalog" role="tab" aria-pressed="' + !wantPreview + '">Published</button>'
        + '<button data-go="preview" role="tab" aria-pressed="' + wantPreview + '" title="Not published">Drafts (' + soNhap + ')</button>';
    }
    // The kind list is built from the data itself, so adding a C-code later gets its own filter entry.
    var deu = (d.reports || []).filter(function (r) { return !r.isPreview && (!wantTools || laTool(r)); });
    var dsLoai = [];
    deu.forEach(function (r) {
      var lo = loaiCua(r);
      if (lo.ma && !dsLoai.some(function (x) { return x.ma === lo.ma; })) dsLoai.push(lo);
    });
    dsLoai.sort(function (a, b) { return a.ma < b.ma ? -1 : 1; });
    var sel = $('#locLoai');
    if (sel) {
      var canVe = sel.options.length !== dsLoai.length + 1;
      if (canVe) {
        sel.innerHTML = '<option value="">All kinds</option>' + dsLoai.map(function (x) {
          return '<option value="' + esc(x.ma) + '">' + esc(x.ten) + ' ('
            + deu.filter(function (r) { return loaiCua(r).ma === x.ma; }).length + ')</option>';
        }).join('');
      }
      sel.value = S.loai || '';
      // With a single kind the filter just takes up space; Tools has one kind by definition.
      sel.style.display = dsLoai.length > 1 && !wantTools ? '' : 'none';
    }
    var rows = sortRows((d.reports || []).filter(function (r) {
      if (wantPreview !== !!r.isPreview) return false;
      if (!wantPreview && wantTools && !laTool(r)) return false;
      if (!wantTools && S.loai && loaiCua(r).ma !== S.loai) return false;
      // Also search by display code: typing «A004» must find it. Same slip as the sorting —
      // v40 added the code where rows are drawn but forgot two other places that read the report identity.
      return !q || (r.title + ' ' + r.id + ' ' + ma(r.id)).toLowerCase().indexOf(q) >= 0;
    }));
    var stale = rows.filter(function (r) { var n = ageDays(r.activePeriod); return n === null || n > 14; }).length;
    // "keep the latest N periods" is already in the Manage panel; not repeated here.
    var san = wantTools && !q ? toolSan(d) : [];
    // One big card per tool: icon, name, what it is for, how many things it holds, one main action.
    // Every action button has the same size; the Builder opens in a new tab, said by its title, not by a wider label.
    var sanHtml = san.length ? '<div class="tool-cards">' + san.map(function (t) {
      var nut = t.href
        ? '<a class="btn primary tc-go" href="' + esc(t.href) + '" target="_blank" rel="noopener" title="Opens in a new tab">Open</a>'
        : '<button class="btn primary tc-go" data-go="' + t.view + '">Open</button>';
      return '<div class="tool-card"' + (t.view ? ' data-go="' + t.view + '"' : '') + '>'
        + '<div class="tc-ic">' + ic(t.icon) + '</div>'
        + '<div class="tc-t">' + esc(t.ten) + '</div>'
        + '<div class="tc-d">' + esc(t.moTa) + '</div>'
        + '<div class="tc-f"><span class="tc-n">' + t.dem.map(esc).join(' · ') + '</span>' + nut + '</div></div>';
    }).join('') + '</div>'
      + (rows.length ? '<h4 class="tool-h">Uploaded tools</h4>' : '') : '';
    var tong = rows.length + san.length;
    $('#catSub').textContent = tong + (wantTools ? (tong === 1 ? ' tool' : ' tools') : (rows.length === 1 ? ' report' : ' reports'))
      + (S.loai && !wantTools ? ' · ' + tenLoai(S.loai) : '')
      + (stale ? ' · ' + stale + ' with outdated data' : '');
    var cach = S.nhom && CACH_NHOM[S.nhom] ? S.nhom : '';
    var selN = $('#nhomTheo'); if (selN) selN.value = cach;
    if (wantTools) cach = '';                          // Tools has no grouping control
    // Tools: the cards stand on the page itself; uploaded tools keep the usual bordered list below them.
    $('#list').classList.toggle('bare', wantTools && !!san.length);
    if (!rows.length && san.length) {
      $('#list').innerHTML = sanHtml;
    } else if (!rows.length) {
      $('#list').innerHTML = '<div class="empty">' + (wantPreview ? 'No drafts.' : wantTools ? 'No tools match.' : 'No reports match.') + '</div>';
    } else if (!cach) {
      $('#list').innerHTML = san.length ? sanHtml + '<div class="list">' + rows.map(rowHtml).join('') + '</div>' : rows.map(rowHtml).join('');
    } else {
      // Keep the sort order WITHIN each group: grouping only gathers rows, it does not reshuffle
      // the order the person just picked.
      var ham = CACH_NHOM[cach], thuTu = [], theo = {};
      rows.forEach(function (r) {
        var g = ham(r);
        if (!theo[g.khoa]) { theo[g.khoa] = { ten: g.ten, uu: g.uu, ds: [] }; thuTu.push(g.khoa); }
        theo[g.khoa].ds.push(r);
      });
      thuTu.sort(function (a, b) { return String(theo[a].uu) < String(theo[b].uu) ? -1 : 1; });
      var gap = nhomDaGap(cach);
      $('#list').innerHTML = sanHtml + thuTu.map(function (k) {
        var g = theo[k], daGap = gap.indexOf(k) >= 0;
        return '<button class="nh" type="button" data-nhom="' + esc(k) + '" aria-expanded="' + (daGap ? 'false' : 'true') + '">'
          + '<span class="mui">▾</span>' + esc(g.ten)
          + '<span class="dem">' + g.ds.length + '</span></button>'
          + (daGap ? '' : g.ds.map(rowHtml).join(''));
      }).join('');
    }
  }
  function renderBo() {
    if (!$('#boWrap')) return;
    var adm = S.data.me.isAdmin;
    // Regular users only see workspaces that still hold reports they can view; admins also see empty ones,
    // otherwise removing every report would make the workspace vanish with no way to edit it.
    var dsBo = (S.data.bos || []).filter(function (b) { return adm || (b.items || []).length; });
    if ($('#boMoi')) $('#boMoi').style.display = adm ? '' : 'none';
    if ($('#boSub')) $('#boSub').textContent = dsBo.length + (dsBo.length === 1 ? ' workspace' : ' workspaces');
    $('#boWrap').innerHTML = dsBo.length ? dsBo.map(function (b) {
      // Same row frame as the report list: code on the left, Open button on the right.
      var ids = adm ? (b.itemsAll || b.items || []) : (b.items || []);
      var ten = ids.map(function (rid) { var r = rep(rid); return r ? r.title : rid; });
      // Admins also see reports deleted from the app and the count of reports others cannot view.
      var an = adm ? (b.soTat || 0) - (b.items || []).length : 0;
      var meta = '<span class="rid thuong">' + esc(b.id) + '</span>';
      if (b.moTa) meta += '<span>' + esc(b.moTa) + '</span>';
      var sn = (adm ? (b.nhomAll || []) : (b.nhom || [])).filter(function (g) { return (g.items || []).length; }).length;
      // Count only, no list of names (UI review 12.12.2026, item 11): the list grows without end in a
      // large workspace. The full names are in the tooltip.
      meta += '<span class="note" title="' + esc(ten.join(', ')) + '">' + (ten.length
        ? ten.length + (ten.length === 1 ? ' report' : ' reports') + (sn > 1 ? ' · ' + sn + ' groups' : '')
        : 'no reports') + '</span>';
      // Who can view: a workspace grants NO access, so this sums up the access of the reports inside it
      // (only people who manage the reports have the access data).
      if (adm && ids.length) {
        var coQ = ids.map(rep).filter(function (r) { return r && r.quyen; });
        var chung = coQ.filter(function (r) { return r.quyen.some(function (g) { return g.kieu === 'all'; }); }).length;
        meta += chung === coQ.length
          ? '<span class="badge b-ok" title="All reports in this workspace are visible to everyone">Everyone can view</span>'
          : '<span class="badge b-warn" title="Viewers see only the reports they have access to">'
            + (coQ.length - chung) + ' of ' + coQ.length + ' reports private</span>';
      }
      if (an > 0) meta += '<span class="badge b-warn" title="Only the reports you have access to are listed">' + an + ' reports you cannot view</span>';
      return '<div class="row"><div><div class="r-title">' + esc(b.ten) + '</div>'
        + '<div class="r-meta">' + meta + '</div></div><div class="actions">'
        + ((b.items || []).length ? '<button class="btn" data-bcopy="' + esc(b.id) + '" title="Copy the workspace link">Copy link</button>'
          + '<a class="btn primary" href="a/' + encodeURIComponent(b.id)
          + '" target="_blank" rel="noopener" title="Open in a new tab">Open ↗</a>' : '')
        + (adm ? '<button class="btn" data-bsua="' + esc(b.id) + '">Edit</button>'
          // Delete next to Edit invites misclicks (Khoa 05.12.2026). Hidden behind «…»; the
          // confirmation box was already there and is unchanged.
          + '<button class="btn" data-bmenu="' + esc(b.id) + '" aria-expanded="false"'
            + ' title="More actions" aria-label="More actions for ' + esc(b.ten || b.id) + '">…</button>'
          + '<span data-bmore="' + esc(b.id) + '" hidden>'
          + '<button class="btn danger" data-bxoa="' + esc(b.id) + '">Delete</button></span>' : '')
        + '</div></div>';
    }).join('') : '<div class="empty">' + (adm
      ? 'No workspaces.'
      : 'No workspaces.') + '</div>';
  }
  function hopBo(cu) {
    // Previews cannot go into a workspace: they live with the pod, and when the pod restarts tomorrow
    // the menu would point at nothing and viewers would not understand why.
    var ds = sortRows((S.data.reports || []).filter(function (r) { return !r.isPreview; }));
    // An old workspace (no groups yet) opens as ONE unnamed group and can be edited as usual.
    var nhom = cu && cu.nhomAll && cu.nhomAll.length
      ? cu.nhomAll.map(function (g) { return { ten: g.ten || '', items: (g.items || []).slice() }; })
      : [{ ten: '', items: cu ? (cu.itemsAll || cu.items || []).slice() : [] }];
    var moChon = -1;   // which group has its report picker open
    var tim = '';      // text typed in the search box, kept across redraws

    function tenRep(rid) { var r = rep(rid); return (r && r.title) || rid; }
    function daDung() { var a = []; nhom.forEach(function (g) { a = a.concat(g.items); }); return a; }
    function doi(a, i, j) { if (j < 0 || j >= a.length) return false; var t = a[i]; a[i] = a[j]; a[j] = t; return true; }

    /** Re-read group NAMES from the DOM before every redraw — otherwise just-typed text is lost.
     *  The report list now lives in the `nhom` variable, no longer read back from the DOM. */
    function doc() {
      var cac = document.querySelectorAll('#bNhom .nhom');
      if (cac.length !== nhom.length) return;
      [].forEach.call(cac, function (el, i) { nhom[i].ten = (el.querySelector('.nTen') || {}).value || ''; });
    }
    function veMuc(gi, j, rid, so) {
      return '<div class="muc" draggable="true" data-keo="' + gi + ':' + j + '">'
        + '<span class="cam" aria-hidden="true" title="Drag to reorder">⠿</span>'
        + '<span class="rid">' + esc(ma(rid)) + '</span>'
        + '<span class="ten">' + esc(tenRep(rid)) + '</span>'
        + '<button type="button" class="btn sm" data-rlen="' + gi + ':' + j + '" title="Move up" aria-label="Move up"' + (j === 0 ? ' disabled' : '') + '>&uarr;</button>'
        + '<button type="button" class="btn sm" data-rxuong="' + gi + ':' + j + '" title="Move down" aria-label="Move down"' + (j === so - 1 ? ' disabled' : '') + '>&darr;</button>'
        + '<button type="button" class="btn sm bo-x" data-rbo="' + gi + ':' + j + '" title="Remove from this workspace" aria-label="Remove from this workspace">&times;</button></div>';
    }
    // Menu preview (item 9) — same rules as the /a/ page: an unnamed group shows a title only when there are
    // 2 or more groups; empty groups are hidden.
    function veXem() {
      var x = $('#bXem'); if (!x) return;
      var co = nhom.filter(function (g) { return g.items.length; });
      var ten = (($('#bTen') || {}).value || '').trim() || 'Workspace name';
      var mt = (($('#bMoTa') || {}).value || '').trim();
      x.innerHTML = '<div class="xnhan">Menu preview</div><div class="xhd"><b>' + esc(ten) + '</b>' + (mt ? '<span>' + esc(mt) + '</span>' : '') + '</div>'
        + (co.length ? co.map(function (g) {
          return (g.ten || co.length > 1 ? '<div class="xgr">' + esc(g.ten || 'Other') + ' · ' + g.items.length + '</div>' : '')
            + g.items.map(function (rid) { return '<div class="xit">' + esc(tenRep(rid)) + '</div>'; }).join('');
        }).join('') : '<div class="xtrong">Add reports to preview the menu.</div>');
    }
    // The picker only lists reports NOT yet in any group: a report belongs to one group only,
    // so duplicates can't be picked in the first place, instead of erroring after save.
    function veChon(gi) {
      var dung = daDung();
      var con = ds.filter(function (r) { return dung.indexOf(r.id) < 0; });
      return '<div class="chon"><input id="bTim" value="' + esc(tim) + '" placeholder="Search by code or name…" aria-label="Search reports" autocomplete="off">'
        + '<div class="chon-ds">'
        + (con.length ? con.map(function (r) {
          return '<button type="button" class="chon-i" data-rthem="' + gi + ':' + esc(r.id) + '">'
            + '<span class="rid">' + esc(ma(r.id)) + '</span><span class="ten">' + esc(r.title) + '</span></button>';
        }).join('') : '<p class="note" style="margin:4px 2px">All reports are already in a group.</p>')
        + '</div></div>';
    }
    function ve() {
      var wrap = $('#bNhom');
      if (!wrap) return;
      wrap.innerHTML = nhom.map(function (g, i) {
        return '<div class="nhom"><div class="nhom-hd">'
          + '<input class="nTen" value="' + esc(g.ten) + '" placeholder="Group name, e.g. Sales">'
          + '<button type="button" class="btn sm" data-glen="' + i + '" title="Move group up" aria-label="Move group up"' + (i === 0 ? ' disabled' : '') + '>&uarr;</button>'
          + '<button type="button" class="btn sm" data-gxuong="' + i + '" title="Move group down" aria-label="Move group down"' + (i === nhom.length - 1 ? ' disabled' : '') + '>&darr;</button>'
          + (nhom.length > 1 ? '<button type="button" class="btn sm danger" data-gxoa="' + i + '">Delete group</button>' : '')
          + '</div>'
          + (g.items.length
            ? g.items.map(function (rid, j) { return veMuc(i, j, rid, g.items.length); }).join('')
            : '<p class="note" style="margin:2px 6px 8px">No reports in this group.</p>')
          + '<button type="button" class="btn sm" data-gthem="' + i + '">＋ Add report</button>'
          + (moChon === i ? veChon(i) : '')
          + '</div>';
      }).join('');
      if (moChon >= 0) { var o = $('#bTim'); if (o) { o.focus(); loc(); } }
      veXem();
    }
    /** Filter IN PLACE, no redraw — a redraw loses the typing cursor. */
    function loc() {
      var q = (($('#bTim') || {}).value || '').toLowerCase();
      tim = q;
      [].forEach.call(document.querySelectorAll('#bNhom .chon-i'), function (b) {
        b.style.display = !q || b.textContent.toLowerCase().indexOf(q) >= 0 ? '' : 'none';
      });
    }

    confirmBox('<div class="bo-hd"><h3>' + (cu ? 'Edit workspace' : 'Create workspace') + '</h3>'
      + '<p class="note" style="margin:0">A workspace does not grant access. Viewers see only the reports they have access to.</p></div>'
      + '<div class="bo-than"><div class="bo-luoi"><div>'
      + '<div class="grid2">'
      + '<div class="field"><label>Workspace code</label><input id="bId" value="' + esc(cu ? cu.id : '') + '" placeholder="demand-planning"' + (cu ? ' disabled' : '') + '>'
      + '<span class="note">Appears in the link <code>/a/&lt;code&gt;</code>. Cannot be changed after creation.</span></div>'
      + '<div class="field"><label>Display name</label><input id="bTen" value="' + esc(cu ? cu.ten : '') + '" placeholder="Demand Planning"></div>'
      + '</div>'
      + '<div class="field"><label>Description</label><input id="bMoTa" value="' + esc(cu ? (cu.moTa || '') : '') + '"></div>'
      + '<div class="field"><label>Groups in this workspace</label><div id="bNhom"></div>'
      + '<button type="button" class="btn" id="bThemNhom">＋ Add group</button>'
      + '<span class="note" style="display:block;margin-top:6px">Drag ⠿ to reorder. A group without a name has no heading.</span></div>'
      + '</div><div class="bo-xem" id="bXem" aria-label="Menu preview"></div></div></div>',
      function () {
        doc();
        post('_sets', {
          id: cu ? cu.id : (($('#bId') || {}).value || ''),
          ten: (($('#bTen') || {}).value || ''),
          moTa: (($('#bMoTa') || {}).value || ''),
          nhom: nhom,
        }).then(function (j) { toast(j.message || 'Saved.'); S.sig = ''; return load(); })
          .catch(function (err) { toast(err.message, true); });
      }, 'Save workspace');
    $('#mBox').className = 'box bo';   // title and button bar stay put, only the middle scrolls

    // confirmBox builds the HTML in this same tick, so events can be bound right away. Keep state
    // in this function's own variables, not scattered into the shared click handler.
    ve();
    var hop = $('#bNhom');
    if (hop) {
      hop.addEventListener('click', function (e) {
        var t = e.target.closest
          ? e.target.closest('[data-glen],[data-gxuong],[data-gxoa],[data-gthem],[data-rlen],[data-rxuong],[data-rbo],[data-rthem]')
          : null;
        if (!t) return;
        var d = t.dataset, p;
        doc();
        if (d.glen !== undefined) { doi(nhom, +d.glen, +d.glen - 1); moChon = -1; }
        else if (d.gxuong !== undefined) { doi(nhom, +d.gxuong, +d.gxuong + 1); moChon = -1; }
        else if (d.gxoa !== undefined) { nhom.splice(+d.gxoa, 1); if (!nhom.length) nhom = [{ ten: '', items: [] }]; moChon = -1; }
        else if (d.gthem !== undefined) { moChon = moChon === +d.gthem ? -1 : +d.gthem; tim = ''; }
        else if (d.rlen !== undefined) { p = d.rlen.split(':'); doi(nhom[+p[0]].items, +p[1], +p[1] - 1); }
        else if (d.rxuong !== undefined) { p = d.rxuong.split(':'); doi(nhom[+p[0]].items, +p[1], +p[1] + 1); }
        else if (d.rbo !== undefined) { p = d.rbo.split(':'); nhom[+p[0]].items.splice(+p[1], 1); }
        else if (d.rthem !== undefined) { p = d.rthem.split(':'); nhom[+p[0]].items.push(p.slice(1).join(':')); }
        ve();
      });
      hop.addEventListener('input', function (e) {
        if (e.target && e.target.id === 'bTim') loc();
        if (e.target && e.target.classList.contains('nTen')) { doc(); veXem(); }
      });
      // Drag and drop (item 7): drag a report up/down within its group, or drop it in another group — dropping on a
      // report inserts BEFORE it, dropping on a group's empty space appends to the end of that group.
      var keo = null;
      hop.addEventListener('dragstart', function (e) {
        var m = e.target.closest && e.target.closest('.muc[data-keo]');
        if (!m) return;
        keo = m.dataset.keo.split(':').map(Number);
        m.classList.add('keo');
        try { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', m.dataset.keo); } catch (x) { /* IE */ }
      });
      hop.addEventListener('dragend', function () {
        keo = null;
        [].forEach.call(hop.querySelectorAll('.keo,.tha'), function (el) { el.classList.remove('keo', 'tha'); });
      });
      hop.addEventListener('dragover', function (e) {
        if (!keo) return;
        var dich = e.target.closest && (e.target.closest('.muc[data-keo]') || e.target.closest('.nhom'));
        if (!dich) return;
        e.preventDefault();
        [].forEach.call(hop.querySelectorAll('.tha'), function (el) { if (el !== dich) el.classList.remove('tha'); });
        dich.classList.add('tha');
      });
      hop.addEventListener('drop', function (e) {
        if (!keo) return;
        e.preventDefault();
        doc();
        var muc = e.target.closest && e.target.closest('.muc[data-keo]');
        var cacNhom = [].slice.call(hop.querySelectorAll('.nhom'));
        var gDich, jDich;
        if (muc) { var q = muc.dataset.keo.split(':').map(Number); gDich = q[0]; jDich = q[1]; }
        else { var nh = e.target.closest && e.target.closest('.nhom'); gDich = cacNhom.indexOf(nh); jDich = -1; }
        if (gDich < 0) return;
        var rid = nhom[keo[0]].items.splice(keo[1], 1)[0];
        if (jDich < 0) nhom[gDich].items.push(rid);
        else {
          if (gDich === keo[0] && keo[1] < jDich) jDich -= 1;   // one slot above was already taken out
          nhom[gDich].items.splice(jDich, 0, rid);
        }
        keo = null;
        ve();
      });
    }
    ['bTen', 'bMoTa'].forEach(function (id) { var el = $('#' + id); if (el) el.addEventListener('input', veXem); });
    if ($('#bThemNhom')) {
      $('#bThemNhom').onclick = function () {
        doc(); nhom.push({ ten: '', items: [] }); moChon = nhom.length - 1; tim = ''; ve();
      };
    }
  }
  function renderMine() {
    var mine = (S.data.reports || []).filter(function (r) { return r.canManage; });
    $('#mineList').innerHTML = mine.length ? sortRows(mine).map(rowHtml).join('') : '<div class="empty">You do not manage any reports.</div>';
    $('#mineNote').textContent = '';
  }
  function renderAclPage() {
    // Read r.quyen (new ledger), not r.acl — the first pass removed the acl field from the snapshot
    // but forgot this page, so it stayed empty even when there were reports.
    var all = (S.data.reports || []).filter(function (r) { return r.quyen; });
    var homNay = S.data.env.today;
    var tenG = function (g) { return g.kieu === 'nhom' ? tenNhom(g.id) : g.id; };
    var chuCuaR = function (r) { return (r.quyen || []).filter(function (g) { return g.vai === 'chu' && g.kieu !== 'all'; }).map(tenG); };
    // «Check a person's access» first: the question admins ask most. Built once, so typing survives the 10 s refresh.
    if (!$('#nhuIn')) {
      $('#aclGroups').innerHTML = '<div class="card"><div class="actions" style="margin:0">'
        + '<input class="btn" style="flex:1;min-width:240px;text-align:left" id="nhuIn" type="search" placeholder="Check access by email, e.g. email@' + window.DIXI_CFG.viDu + '">'
        + '<button class="btn primary" id="nhuXem">Check</button></div>'
        + '<p class="note" style="margin:6px 0 0">Shows the accessible reports, the access source and the visible rows.</p>'
        + '<div id="nhuRa"></div></div>';
    }
    var chuAll = [];
    all.forEach(function (r) { chuCuaR(r).forEach(function (c) { if (chuAll.indexOf(c) < 0) chuAll.push(c); }); });
    chuAll.sort();
    var locC = S.aclLocChung || '', locO = S.aclLocChu || '';
    if (locO && chuAll.indexOf(locO) < 0) locO = S.aclLocChu = '';
    var rows = all.filter(function (r) {
      var cong = (r.quyen || []).some(function (g) { return g.kieu === 'all'; });
      if (locC === 'rieng' && cong) return false;
      if (locC === 'all' && !cong) return false;
      if (locO && chuCuaR(r).indexOf(locO) < 0) return false;
      return true;
    });
    var dem = function (n, mot, nhieu) { return n + ' ' + (n === 1 ? mot : nhieu); };
    $('#aclReports').innerHTML = '<div class="acl-loc">'
      + '<select class="sel" id="aclLocChung" aria-label="General access">'
      + '<option value=""' + (locC ? '' : ' selected') + '>Any access</option>'
      + '<option value="rieng"' + (locC === 'rieng' ? ' selected' : '') + '>🔒 Only people added</option>'
      + '<option value="all"' + (locC === 'all' ? ' selected' : '') + '>🏢 Everyone at ' + esc(window.DIXI_CFG.org) + '</option></select>'
      + '<select class="sel" id="aclLocChu" aria-label="Owner"><option value="">Any owner</option>'
      + chuAll.map(function (c) { return '<option value="' + esc(c) + '"' + (locO === c ? ' selected' : '') + ' translate="no">' + esc(c) + '</option>'; }).join('') + '</select>'
      + '<span class="note">' + dem(rows.length, 'report', 'reports') + '</span></div>'
      + (rows.length ? '<div class="card" style="padding:0"><table class="t fit"><thead><tr><th>Report</th><th style="width:190px">General access</th><th style="width:20%">People &amp; groups</th><th class="c3" style="width:140px">Row-level security</th><th class="c3" style="width:19%">Owner</th></tr></thead><tbody>'
        + rows.map(function (r) {
          var q = r.quyen || [];
          var cong = q.some(function (g) { return g.kieu === 'all'; });
          var song = q.filter(function (g) { return g.kieu !== 'all' && !(g.den && g.den < homNay); });
          var nN = song.filter(function (g) { return g.kieu === 'nguoi'; }).length;
          var nG = song.filter(function (g) { return g.kieu === 'nhom'; }).length;
          var het = q.filter(function (g) { return g.den && g.den < homNay; }).length;
          var chu = chuCuaR(r);
          var phan = [];
          if (nN) phan.push(dem(nN, 'person', 'people'));
          if (nG) phan.push(dem(nG, 'group', 'groups'));
          return '<tr class="dong-mo" data-aclfix="' + esc(r.id) + '" title="Open sharing">'
            + '<td class="nm"><b>' + esc(r.title) + '</b><br><span class="rid">' + esc(ma(r.id)) + '</span></td>'
            + '<td>' + (cong ? '<span class="badge b-ok">🏢 Everyone</span>' : '<span class="badge b-mute">🔒 Only people added</span>') + '</td>'
            + '<td class="' + (phan.length || het ? '' : 'c2') + '">' + (phan.length ? esc(phan.join(' · ')) : '<span class="note">—</span>') + (het ? ' <span class="badge b-warn">' + het + ' expired</span>' : '') + '</td>'
            + '<td class="c3">' + (r.rls ? '<span class="badge b-brand">On</span>' : '<span class="note">Off</span>') + '</td>'
            + '<td class="' + (chu.length ? 'c3' : '') + '">' + (chu.length ? '<span translate="no">' + esc(chu.join(', ')) + '</span>' : '<span class="badge b-err">No owner</span>') + '</td></tr>';
        }).join('') + '</tbody></table></div>'
        : '<div class="empty">' + (all.length ? 'No reports match these filters.' : 'No reports.') + '</div>');
  }
  function renderNhu(j) {
    var box = $('#nhuRa'); if (!box) return;
    var vaiTen = S.data.env.vaiTen;
    // Row-level security column: only when one of the listed reports uses it.
    var coRls = j.reports.some(function (r) { return !!r.rls; });
    var oRls = function (r) {
      if (!coRls) return '';
      if (!r.rls) return '<td class="note">—</td>';
      if (!r.vai) return '<td class="note">—</td>';
      var sc = r.rls.scope;
      return '<td>' + (sc === null ? '<b>All data</b>'
          : r.rls.none ? '<span class="badge b-err">No rows</span>' : '<span translate="no">' + esc(r.rls.text) + '</span>')
        + '<br><a class="note" target="_blank" rel="noopener" href="r/' + encodeURIComponent(r.id) + '?as=' + encodeURIComponent(j.email) + '">View as this person</a></td>';
    };
    box.innerHTML = '<div style="overflow-x:auto;margin-top:12px"><table class="t">'
      + '<thead><tr><th>Report</th><th>Role</th><th>Access source</th>' + (coRls ? '<th>Data scope</th>' : '') + '</tr></thead><tbody>'
      + j.reports.map(function (r) {
        return '<tr><td>' + esc(r.title) + '<br><span class="rid">' + esc(r.id) + '</span></td>'
          + '<td>' + (r.vai ? '<b>' + esc(vaiTen[r.vai] || r.vai) + '</b>' : '<span class="badge b-err">No access</span>') + '</td>'
          + '<td class="note">' + (r.nguon.length
            ? r.nguon.map(function (n) {
              return esc(n.qua) + ' → ' + esc(vaiTen[n.vai] || n.vai) + (n.het ? ' <b>(expired ' + esc(fmtD(n.den)) + ')</b>' : n.den ? ' (until ' + esc(fmtD(n.den)) + ')' : '');
            }).join('<br>')
            : 'no access') + '</td>' + oRls(r) + '</tr>';
      }).join('') + '</tbody></table></div>'
      + '<p class="note">' + esc(j.email) + (j.laAdmin ? ' is an <b>admin</b> and can view all reports.' : '')
      + (j.daVao ? ' Has signed in before.' : ' <b>Never signed in.</b> Verify the email address.') + '</p>';
  }
  function khoiPhuc(id) {
    return post('_trash', { id: id, action: 'restore' })
      .then(function (j) { toast(j.message || 'Restored.'); S.sig = ''; return load(); })
      .then(function () { if (S.view === 'trash') renderTrash(); })
      .catch(function (err) { toast(err.message, true); });
  }
  function renderTrash() {
    var box = $('#trashWrap'); if (!box) return;
    var ds = S.data.trash || [];
    var adm = !!(S.data.me && S.data.me.isAdmin);
    var ngay = function (ms) { var x = new Date(ms); return ('0' + x.getDate()).slice(-2) + '/' + ('0' + (x.getMonth() + 1)).slice(-2); };
    var ten = function (e) { var n = nguoiBiet(e); return n && n.ten ? n.ten : String(e || '').split('@')[0]; };
    box.innerHTML = ds.length
      ? '<div class="card" style="padding:0"><table class="t fit"><thead><tr><th>Name</th><th class="c3" style="width:90px">Type</th><th class="c2" style="width:16%">Deleted by</th><th class="c3" style="width:100px">Deleted on</th><th style="width:100px">Time left</th><th style="width:' + (adm ? 250 : 100) + 'px"></th></tr></thead><tbody>'
        + ds.map(function (x) {
          return '<tr><td class="nm"><b>' + esc(x.title) + '</b><br><span class="rid">' + esc(x.ma || x.id) + '</span></td>'
            + '<td class="c3">Report</td><td class="c2" translate="no">' + esc(ten(x.by)) + '</td><td class="c3">' + esc(ngay(x.at)) + '</td>'
            + '<td><span class="ph"><span>Time left</span> </span>' + (x.conLai === 1 ? '1 day' : x.conLai + ' days') + '</td>'
            + '<td class="act"><button class="btn sm" data-racve="' + esc(x.id) + '">Restore</button>'
            + (adm ? ' <button class="btn sm danger" data-racxoa="' + esc(x.id) + '">Delete permanently…</button>' : '') + '</td></tr>';
        }).join('') + '</tbody></table></div>'
        + '<p class="note">Restoring a report also restores its access, row-level security, schedule, share links, versions and data periods. While a report is in Trash, its schedule does not run and its links show that it was deleted.</p>'
      : '<div class="empty">Trash is empty.</div>';
  }
  function renderAdmins() {
    var goc = S.data.env.admins || [];
    var them = S.data.env.adminThem || [];
    var dong = function (e, la) {
      var n = nguoiBiet(e);
      return '<tr><td class="nm"><b>' + esc(n && n.ten ? n.ten : String(e).split('@')[0]) + '</b>'
        + (n ? '' : ' <span class="badge b-warn">never signed in</span>') + '<div class="note" translate="no">' + esc(e) + '</div></td>'
        + '<td>' + (la ? '<span class="badge b-brand">Built-in</span>' : '<span class="badge b-mute">Added in Dixi</span>') + '</td>'
        + '<td class="act">' + (la ? '' : '<button class="btn sm danger" data-adxoa="' + esc(e) + '">Remove admin</button>') + '</td></tr>';
    };
    $('#admWrap').innerHTML = '<div class="card">'
      + '<p class="note" style="margin-top:0">' + (goc.length + them.length) + ' people. Admins can manage every report.</p>'
      + '<div><table class="t fit"><thead><tr><th>Person</th><th style="width:140px">Type</th><th style="width:150px"></th></tr></thead><tbody>'
      + goc.map(function (e) { return dong(e, true); }).join('')
      + them.map(function (e) { return dong(e, false); }).join('')
      + '</tbody></table></div>'
      + '<div class="actions" style="margin-top:12px">'
      + '<input class="btn" style="flex:1;min-width:240px" id="admIn" list="admGoiY" placeholder="Email address at ' + window.DIXI_CFG.org + '">'
      + '<datalist id="admGoiY">' + (S.data.nguoiDaVao || []).map(function (x) {
        return '<option value="' + esc(x.email) + '">' + esc(x.ten || '') + '</option>';
      }).join('') + '</datalist>'
      + '<button class="btn primary" id="admThem">Make admin</button></div>'
      + '<p class="note"><b>Built-in</b> admins are defined in <code>ADMIN_EMAILS</code> and cannot be removed here.</p></div>';
  }
  /** Settings: app-wide lists that are not about people. Report kinds used to live on the Admins page,
   *  which is about who administers the app — unrelated (UX review 12.12.2026). */
  // ── Version (Settings) and «Powered by Dixi» state.
  function theGiayPhep() {
    var v = S.data.env.ver || {};
    return '<div class="card"><h3>About</h3>'
      + '<p style="margin-top:0">Dixi ' + esc(v.version || '') + (v.commit ? ' (' + esc(v.commit) + ')' : '') + ' · open source under the GNU AGPL-3.0</p>'
      + extAbout()
      + '<p class="note" style="margin-bottom:0">"Powered by Dixi" is shown on report pages and in emails. To hide it, set DIXI_POWERED_BY=off in .env.</p></div>';
  }
  // Installed extensions (extensions.js): the edition and lines they add to About, and their own Settings cards. Empty when none is installed.
  function extInfo() { return (S.data.env.ext && S.data.env.ext.info) || []; }
  function extAbout() {
    return extInfo().map(function (i) {
      return (i.edition ? '<p style="margin-bottom:0"><b>' + esc(i.edition) + '</b></p>' : '')
        + (i.lines || []).map(function (l) { return '<p class="note" style="margin-bottom:0">' + esc(l) + '</p>'; }).join('');
    }).join('');
  }
  function extCards() {
    return ((S.data.env.ext && S.data.env.ext.cards) || []).map(function (c) {
      return '<div class="card"' + (c.id ? ' id="ext-' + esc(c.id) + '"' : '') + '>' + (c.title ? '<h3>' + esc(c.title) + '</h3>' : '') + c.html + '</div>';
    }).join('');
  }
  function fmtNgay(s) { var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || '')); return m ? m[3] + '/' + m[2] + '/' + m[1] : String(s || ''); }
  function canhBaoGiayPhep() {
    var box = $('#licNote');
    if (!box) return;
    var msg = '';
    // An installed extension may show a notice here (info().notice), for example a license about to end.
    extInfo().forEach(function (i) { if (!msg && i.notice) msg = i.notice; });
    var up = S.data && S.data.env.update;
    // A newer version: one line for admins, with what changed and how to upgrade (docs/customer/install.md → Upgrade).
    if (!msg && up && localStorage.getItem('dixi-update-seen') !== up.version) {
      box.hidden = false;
      box.innerHTML = 'Dixi ' + esc(up.version) + ' is available (current version: ' + esc(up.current) + ').' + (up.notes ? ' ' + esc(up.notes) : '')
        + (up.url && /^https:\/\//.test(up.url) ? ' <a href="' + esc(up.url) + '" target="_blank" rel="noopener">Release notes</a>' : '')
        + ' <button class="lk" id="upSeen">Dismiss</button>';
      return;
    }
    box.hidden = !msg;
    box.innerHTML = msg ? esc(msg) : '';
  }
  function veBackup() {
    fetch('_backup/list').then(function (r) { return r.json(); }).then(function (d) {
      var el = $('#bkCard'); if (!el || d.error) return;
      var kb = function (n) { return n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB'; };
      var last = d.last ? (d.last.ok ? '<span class="badge b-ok">OK</span>' : '<span class="badge b-err">Failed</span> <span class="note">' + esc(d.last.error) + '</span>') : '<span class="note">None</span>';
      S.bkHtml = '<h3>Backups</h3>'
        + (d.managed ? '<p class="note" style="margin-top:0">This installation is backed up for you every night. Those backups do not use your storage.</p><p class="note">To keep your own copy, select Back up now, then Download. Only the latest copy is kept here, and it uses your storage. Saved connection passwords must be entered again if you restore this copy elsewhere.</p>'
          : '<p class="note" style="margin-top:0">' + (d.enabled ? 'The entire data folder is backed up every night at ' + esc(d.at) + '. The last ' + d.keep + ' backups are retained on this server.' : 'Automatic backups are off (DIXI_BACKUP=0).')
        + (d.offsite && d.offsite.configured
          ? ' Each backup is also copied to <code>' + esc(d.offsite.where) + '</code>.'
          : ' <b>Backups are stored only on this server.</b> To copy each backup to S3-compatible storage, set <code>DIXI_BACKUP_S3_*</code> in <code>.env</code>. Otherwise, download a backup periodically.')
        + ' Store <code>DIXI_SECRET_KEY</code> from <code>.env</code> in a password manager. Saved connection passwords cannot be recovered without it.</p>')
        + '<p>Last backup: ' + last + (d.last && d.last.ok ? ' <span class="note">' + esc(gioNgan(d.last.at)) + '</span>' : '')
        + (d.last && d.last.offsite ? ' · off-site ' + (d.last.offsite.ok ? '<span class="badge b-ok">copied</span>' : '<span class="badge b-err">failed</span> <span class="note">' + esc(d.last.offsite.error) + '</span>') : '') + ' <button class="btn sm" id="bkRun"' + (d.running ? ' disabled' : '') + '>' + (d.running ? 'Running…' : 'Back up now') + '</button></p>'
        + (d.backups.length ? '<div style="overflow-x:auto"><table class="t"><thead><tr><th>File</th><th>Size</th><th></th></tr></thead><tbody>'
          + d.backups.map(function (b) { return '<tr><td><code>' + esc(b.file) + '</code></td><td>' + kb(b.bytes) + '</td><td style="text-align:right"><a class="btn sm" href="_backup/download?f=' + encodeURIComponent(b.file) + '">Download</a></td></tr>'; }).join('')
          + '</tbody></table></div>' : '');
      el.innerHTML = S.bkHtml;
    }).catch(function () { /* backups not available */ });
  }
  // ── Settings → Branding (branding.js): name, organization, colour, top bar, logo, favicon. Its own card OUTSIDE
  // #setWrap, which redraws whenever /_cockpit changes — a redraw must not wipe a half-filled form.
  function veBranding() {
    var el = $('#brWrap'); if (!el) return;
    if (!S.data || !S.data.me || !S.data.me.isAdmin) { el.hidden = true; return; }
    el.hidden = false;
    fetch('_branding').then(function (r) { return r.json(); }).then(function (d) {
      if (d.error) { el.innerHTML = '<h3>Branding</h3><p class="note">' + esc(d.error) + '</p>'; return; }
      var v = d.saved, df = d.defaults, moi = {};   // moi: images picked or removed, not saved yet
      var anh = function (src, ten) { return src ? '<img src="' + esc(src) + '" alt="' + ten + '" class="br-img">' : '<span class="note">' + (ten === 'Favicon' ? (df.kitFavicon ? 'Built-in' : 'None') : (df.kitLogo ? 'Built-in logo' : 'App name as text')) + '</span>'; };
      el.innerHTML = '<h3>Branding</h3>'
        + '<p class="note" style="margin-top:0">Name, color and logo shown in the top bar, the browser tab, sharing, emails and forms. '
        + 'Settings are preserved during upgrades. Empty fields use the default.</p>'
        + '<style>.br-g{display:grid;grid-template-columns:150px 1fr;gap:10px 14px;align-items:center;max-width:720px}.br-g>label{font-weight:600}'
        + '.br-g input[type=text]{height:34px;border:1px solid var(--line);border-radius:8px;padding:0 10px;background:var(--surface);width:100%;max-width:360px}'
        + '.br-row{display:flex;gap:8px;align-items:center;flex-wrap:wrap}.br-img{height:30px;max-width:200px;object-fit:contain;background:var(--surface-2);border:1px solid var(--line);border-radius:6px;padding:3px}'
        + '#brPick{width:40px;height:34px;padding:2px;border:1px solid var(--line);border-radius:8px;background:var(--surface);cursor:pointer}'
        + '.br-hint{grid-column:2;margin-top:-6px}@media (max-width:640px){.br-g{grid-template-columns:1fr;gap:4px 0}.br-g>label{margin-top:8px}.br-hint{grid-column:auto;margin-top:0}}</style>'
        + '<div class="br-g">'
        + '<label for="brName">App name</label><input type="text" id="brName" maxlength="40" value="' + esc(v.name) + '" placeholder="' + esc(df.name) + '">'
        + '<label for="brOrg">Organization</label><div><input type="text" id="brOrg" maxlength="60" value="' + esc(v.org) + '" placeholder="' + esc(df.org) + '">'
        + '<div class="note">Shown in "Everyone at …" when sharing.</div></div>'
        + '<label for="brColor">Main color</label><div class="br-row"><input type="color" id="brPick" value="' + esc(v.color || '#344fa2') + '" aria-label="Select a color">'
        + '<input type="text" id="brColor" maxlength="7" style="width:110px" value="' + esc(v.color) + '" placeholder="Default"></div>'
        + '<label for="brHeader">Top bar</label><select class="btn" id="brHeader" style="max-width:220px">'
        + [['', 'Default'], ['color', 'Main color'], ['dark', 'Dark'], ['light', 'Light']].map(function (o) { return '<option value="' + o[0] + '"' + (v.header === o[0] ? ' selected' : '') + '>' + o[1] + '</option>'; }).join('')
        + '</select><div class="note br-hint">Select a background that contrasts with the logo.</div>'
        + '<label>Logo</label><div class="br-row"><span id="brLogoV">' + anh(v.logo, 'Logo') + '</span>'
        + '<label class="btn sm" style="cursor:pointer">Choose…<input type="file" id="brLogoF" accept="image/svg+xml,image/png,image/jpeg,image/webp" hidden></label>'
        + '<button class="btn sm" id="brLogoX">Remove</button><span class="note">SVG or PNG, up to ' + d.limits.logoKb + ' KB. Shown 30 px high in the top bar.</span></div>'
        + '<label>Favicon</label><div class="br-row"><span id="brFavV">' + anh(v.favicon, 'Favicon') + '</span>'
        + '<label class="btn sm" style="cursor:pointer">Choose…<input type="file" id="brFavF" accept="image/svg+xml,image/png,image/x-icon,image/vnd.microsoft.icon" hidden></label>'
        + '<button class="btn sm" id="brFavX">Remove</button><span class="note">SVG, PNG or ICO, up to ' + d.limits.iconKb + ' KB.</span></div>'
        + '</div>'
        + '<div class="actions" style="margin-top:14px"><button class="btn primary" id="brSave">Save</button><button class="btn" id="brReset">Reset to default</button>'
        + (v.at ? '<span class="note">Last changed ' + esc(String(v.at).slice(0, 10)) + (v.by ? ' by ' + esc(v.by) : '') + '</span>' : '') + '</div>';
      var mau = $('#brColor'), pick = $('#brPick');
      pick.addEventListener('input', function () { mau.value = pick.value; });
      mau.addEventListener('input', function () { if (/^#[0-9a-fA-F]{6}$/.test(mau.value.trim())) pick.value = mau.value.trim().toLowerCase(); });
      var doc = function (inp, key, box, ten, kb) {
        inp.addEventListener('change', function () {
          var f = inp.files && inp.files[0]; if (!f) return;
          if (f.size > kb * 1024) { toast(ten + ' exceeds ' + kb + ' KB.', true); inp.value = ''; return; }
          var rd = new FileReader();
          rd.onload = function () { moi[key] = String(rd.result); box.innerHTML = anh(moi[key], ten); };
          rd.readAsDataURL(f);
        });
      };
      doc($('#brLogoF'), 'logo', $('#brLogoV'), 'Logo', d.limits.logoKb);
      doc($('#brFavF'), 'favicon', $('#brFavV'), 'Favicon', d.limits.iconKb);
      $('#brLogoX').addEventListener('click', function () { moi.logo = ''; $('#brLogoV').innerHTML = anh('', 'Logo'); });
      $('#brFavX').addEventListener('click', function () { moi.favicon = ''; $('#brFavV').innerHTML = anh('', 'Favicon'); });
      var xong = function (msg) { toast(msg); setTimeout(function () { location.reload(); }, 700); };
      $('#brSave').addEventListener('click', function () {
        var b = { name: $('#brName').value, org: $('#brOrg').value, color: mau.value.trim().toLowerCase(), header: $('#brHeader').value };
        Object.keys(moi).forEach(function (k) { b[k] = moi[k]; });
        $('#brSave').disabled = true;
        post('_branding', b).then(function () { xong('Branding saved.'); }).catch(function (e) { toast(e.message, true); $('#brSave').disabled = false; });
      });
      $('#brReset').addEventListener('click', function () {
        if (!confirm('Reset the name, color, logo and favicon to the defaults?')) return;
        post('_branding/reset', {}).then(function () { xong('Branding reset to the default.'); }).catch(function (e) { toast(e.message, true); });
      });
    }).catch(function () { el.hidden = true; });
  }
  function renderSettings() {
    if (!$('#setWrap') || !S.data) return;
    $('#setWrap').innerHTML = theGiayPhep() + extCards() + '<div class="card" id="bkCard">' + (S.bkHtml || '<h3>Backups</h3><p class="note">Loading…</p>') + '</div>'
      // ── Report kinds: adding a kind is everyday work, not worth a code change and a new deploy.
      + '<div class="card"><h3>Report kinds</h3>'
      + '<p class="note" style="margin-top:0">To set the kind of a report, click ✎ next to its name in Manage.</p>'
      + '<div><table class="t fit"><thead><tr><th class="c2" style="width:120px">Key</th><th>Kind name</th><th style="width:16%">In use</th><th style="width:170px"></th></tr></thead><tbody>'
      + Object.keys(bangLoai()).map(function (lid) {
        var dung = (S.data.reports || []).filter(function (r) { return !r.isPreview && r.tag === lid; }).length;
        var goc = ['report', 'dashboard', 'analysis', 'tool'].indexOf(lid) >= 0;
        return '<tr><td class="c2"><code class="ky">' + esc(lid) + '</code></td>'
          + '<td class="nm"><b>' + esc(tenLoai(lid)) + '</b>' + (goc ? ' <span class="badge b-mute">built-in</span>' : '') + '</td>'
          + '<td class="note">' + (dung ? dung + (dung === 1 ? ' report' : ' reports') : '—') + '</td>'
          + '<td class="act"><div class="actions" style="justify-content:flex-end;flex-wrap:nowrap">'
          + '<button class="btn sm" data-loaisua="' + esc(lid) + '">Rename</button>'
          + (goc ? '' : '<button class="btn sm danger" data-loaixoa="' + esc(lid) + '">Delete</button>')
          + '</div></td></tr>';
      }).join('')
      + '</tbody></table></div>'
      + '<div class="actions" style="margin-top:12px">'
      + '<input class="btn" style="flex:1;min-width:200px" id="loaiTen" maxlength="24" placeholder="New kind name" aria-label="Kind name">'
      + '<button class="btn primary" id="loaiThem">Add kind</button></div>'
      + '</div>';
  }

  function openDrawer(id, tab) {
    // Opening another report does NOT keep the previous report's form (see the note in renderDrawer).
    if (S.keepFor !== id) S.keepFor = null;
    S.cur = id; S.tab = tab || 'data';
    if (S.tab === 'ver' || S.tab === 'log') S.tab = 'hist';
    S.qDenMo = null; Q.st = '';
    var r = rep(id);
    S.ds = r && r.quyen ? r.quyen.map(function (g) { return { kieu: g.kieu, id: g.id, vai: g.vai, den: g.den || '', boi: g.boi || '', luc: g.luc || 0 }; }) : [];
    chotGoc();
    S.quyenV = (r && r.quyenV) || '';
    renderDrawer();
    $('#drawer').classList.add('on'); $('#scrim').classList.add('on');
  }
  function closeDrawer(boQua) {
    if (!boQua && coDoiQuyen()) {
      return confirmBox('<h3>Unsaved access changes</h3>'
        + '<p class="note">Close without saving? Your changes will be lost.</p>',
        function () { closeDrawer(true); }, 'Discard changes');
    }
    S.cur = null; S.dsGoc = undefined;
    $('#drawer').classList.remove('on'); $('#scrim').classList.remove('on');
  }
  // ── tab Data model ─────────────────────────────────────────────────────────
  // Two different levels of certainty, and we MUST say which: a period built by the app is read from
  // the real data at build time; a manually uploaded file can only be scanned as text.
  function soVN(n) { return (Number(n) || 0).toLocaleString('vi-VN'); }
  function bangBo(bo) {
    if (!bo || !bo.length) return '<p class="note">No readable datasets in this file.</p>';
    return '<div style="overflow-x:auto"><table class="t"><thead><tr><th>Dataset</th><th>Type</th>'
      + '<th style="text-align:right">Rows</th><th>Columns</th></tr></thead><tbody>'
      + bo.map(function (b) {
        var cot = b.cot && b.cot.length
          ? esc(b.cot.join(', ')) + (b.cotConLai ? ' <span class="note">… +' + b.cotConLai + ' columns</span>' : '')
          : (b.giaTri != null ? '<span class="note">' + esc(String(b.giaTri)) + '</span>' : '<span class="note">—</span>');
        return '<tr><td><b>' + esc(b.ten) + '</b></td><td class="note">' + esc(b.kieu) + '</td>'
          + '<td style="text-align:right">' + (b.dong == null ? '<span class="note">—</span>' : soVN(b.dong)) + '</td>'
          + '<td>' + cot + '</td></tr>';
      }).join('') + '</tbody></table></div>';
  }
  function bangNguon(meta) {
    if (!meta) return '';
    var ten = { schema: 'Databricks schema', sales_source: 'Sales table', spine_source: 'Spine source',
      runrate_source: 'Run-rate source', sales_formula: 'Sales formula', mtd_start: 'MTD from',
      mtd_end: 'MTD to', mtd_days: 'MTD days', ytd_start: 'YTD from', ytd_end: 'YTD to',
      week_label: 'Week', generated_at: 'Query ran at', version: 'Query version', tab: 'Tab', chain: 'Chain',
      report_id: 'Report code', spine_version: 'Spine version' };
    var ks = Object.keys(meta);
    if (!ks.length) return '';
    return '<table class="t"><tbody>' + ks.map(function (k) {
      return '<tr><td class="note" style="width:38%">' + esc(ten[k] || k) + '</td><td>' + esc(String(meta[k])) + '</td></tr>';
    }).join('') + '</tbody></table>';
  }
  function modelHtml(j, r, ky) {
    var m = j && j.model;
    if (!m) {
      return '<div class="card"><h3>Data model</h3>'
        + '<p class="note" style="margin-top:0">Period <b>' + esc(fmtD(ky)) + '</b> has no data model. Refresh or upload this period again to create one.</p>'
        + ((j && j.coKy && j.coKy.length)
          ? '<p class="note">Periods with a data model: ' + j.coKy.slice(0, 8).map(function (k) { return esc(fmtD(k)); }).join(' · ') + '</p>' : '')
        + '</div>';
    }
    var tay = m.nguon === 'tai-tay';
    var dau = '<div class="card"><h3>Data model <span class="badge ' + (tay ? 'b-warn' : 'b-ok') + '">'
      + (tay ? 'from uploaded file' : 'from refresh') + '</span></h3>'
      + '<p class="note" style="margin-top:0">Period <b>' + esc(fmtD(ky)) + '</b>'
      + (m.luc ? ' · read at ' + esc(vnISO(m.luc).slice(0, 16).replace('T', ' ')) : '')
      + '</p>'
      + (m.gioiHan ? '<div class="callout"><b>Limits:</b> ' + esc(m.gioiHan) + '</div>' : '')
      + ((m.canhBao || []).length
        ? '<div class="callout" style="background:var(--err-soft);color:var(--err)"><b>Note:</b> '
          + m.canhBao.map(esc).join('<br>') + '</div>' : '')
      + '</div>';

    if (tay) {
      var kh = (m.khoi || []).map(function (k) {
        var trong = (k.bang || []).length
          ? '<div style="overflow-x:auto"><table class="t"><thead><tr><th>Table</th><th>Type</th>'
            + '<th style="text-align:right">Rows</th><th>Columns / value</th></tr></thead><tbody>'
            + k.bang.map(function (b) {
              return '<tr><td><b>' + esc(b.ten) + '</b></td><td class="note">' + esc(b.kieu) + '</td>'
                + '<td style="text-align:right">' + (b.dong == null ? '<span class="note">—</span>' : soVN(b.dong)) + '</td>'
                + '<td class="note">' + esc((b.cot && b.cot.length ? b.cot.join(', ') : (b.giaTri != null ? String(b.giaTri) : '—'))) + '</td></tr>';
            }).join('') + '</tbody></table></div>'
          : bangBo([{ ten: k.ten, kieu: k.kieu, dong: k.dong, cot: k.cot || [], cotConLai: 0 }]);
        var qh = (k.quanHe || []).length
          ? '<p class="note" style="margin-bottom:0"><b>Inferred relations</b>: '
            + k.quanHe.map(function (x) { return esc(x.cot) + ' → ' + esc(x.troSang) + ' (' + soVN(x.soMuc) + ' items)'; }).join(' · ')
            + '</p>'
          : '';
        return '<div class="card"><h3>' + esc(k.ten) + ' <span class="note" style="text-transform:none;letter-spacing:0">'
          + esc(k.kieu) + ' · ' + soVN(Math.round(k.co / 1024)) + ' KB</span></h3>' + trong + qh + '</div>';
      }).join('');
      return dau + (kh || '<div class="card"><p class="note">No data blocks found in the file.</p></div>');
    }

    var tep = (m.tep || []).map(function (t) {
      return '<div class="card"><h3>' + esc(t.tep) + ' <span class="note" style="text-transform:none;letter-spacing:0">'
        + (t.mb || 0) + ' MB · ' + soVN((t.bo || []).length) + ' datasets</span></h3>'
        + bangBo(t.bo)
        + (t.meta ? '<details class="tech"><summary>Source and data window</summary>' + bangNguon(t.meta) + '</details>' : '')
        + '</div>';
    }).join('');
    var theoCot = {};
    (m.tep || []).forEach(function (t) {
      (t.bo || []).forEach(function (b) {
        (b.cot || []).forEach(function (cot) {
          (theoCot[cot] = theoCot[cot] || []).push({ bo: b.ten, dong: b.dong, tep: t.tep });
        });
      });
    });
    var chung = Object.keys(theoCot).filter(function (k) { return theoCot[k].length >= 2; })
      .sort(function (a, b) { return theoCot[b].length - theoCot[a].length; }).slice(0, 20);
    var qh = chung.length
      ? '<div class="card"><h3>Relations between datasets <span class="badge b-warn">inferred</span></h3>'
        + '<p class="note" style="margin-top:0">Columns with the same name in several datasets, which may be join keys. Inferred from names only.</p>'
        + '<div style="overflow-x:auto"><table class="t"><thead><tr><th>Shared column</th>'
        + '<th style="text-align:right">Datasets</th><th>Found in</th></tr></thead><tbody>'
        + chung.map(function (k) {
          var ds = theoCot[k];
          return '<tr><td><b>' + esc(k) + '</b></td><td style="text-align:right">' + ds.length + '</td>'
            + '<td class="note">' + ds.slice(0, 8).map(function (x) {
              return esc(x.bo) + (x.dong != null ? ' (' + soVN(x.dong) + ')' : '');
            }).join(' · ') + (ds.length > 8 ? ' … +' + (ds.length - 8) : '') + '</td></tr>';
        }).join('') + '</tbody></table></div></div>'
      : '';
    var gom = (m.bang || []).length
      ? '<div class="card"><h3>Columnar tables <span class="note" style="text-transform:none;letter-spacing:0">inferred</span></h3>'
        + '<p class="note" style="margin-top:0">Arrays of equal length, which may be one table stored by column.</p>'
        + m.bang.map(function (b) {
          return '<p style="margin:6px 0"><b>' + soVN(b.dong) + ' rows</b> × ' + b.cot.length + ' columns '
            + '<span class="note">(' + esc(b.tep) + ')</span><br><span class="note">' + esc(b.cot.join(', ')) + '</span></p>';
        }).join('') + '</div>'
      : '';
    return dau + tep + qh + gom;
  }
  function veModel(r) {
    var el = $('#paneModel'); if (!el) return;
    var ky = r.activePeriod || r.builtFor || '';
    // A report built from a package: Metrics, Filters and Sources (sources.client.js). An uploaded HTML file has no queries to show, only
    // what a scan of the file finds — the list below.
    if (!r.external && window.DIXI_DATA) { window.DIXI_DATA.render(el, { id: r.id, period: ky, stamp: r.builtAt || 0 }); return; }
    if (window.DIXI_DATA) window.DIXI_DATA.leave(el);
    if (!ky) {
      el.innerHTML = '<div class="card"><h3>Data model</h3><p class="note">No periods. Refresh or upload a period first.</p></div>';
      return;
    }
    // The cache key must carry the STAMP of the current version: uploading a new file keeps the period
    // but changes `builtAt`, so the cache misses and the tab asks again. Without it, anyone who opened the tab
    // before the table existed kept seeing «none yet» until reloading the page (Khoa 05.12.2026).
    var khoa = r.id + '|' + ky + '|' + (r.builtAt || 0);
    S.model = S.model || {};
    if (S.model[khoa]) { el.innerHTML = modelHtml(S.model[khoa], r, ky); return; }
    el.innerHTML = '<div class="card"><h3>Data model</h3><p class="note">Loading the data model for period ' + esc(fmtD(ky)) + '…</p></div>';
    fetch('_datamodel?id=' + encodeURIComponent(r.id) + '&period=' + encodeURIComponent(ky))
      .then(function (res) { return res.json().then(function (j) { if (!res.ok) throw new Error(j.error || ('HTTP ' + res.status)); return j; }); })
      .then(function (j) {
        S.model[khoa] = j;
        if (S.cur === r.id) el.innerHTML = modelHtml(j, r, ky);
      })
      .catch(function (e) {
        el.innerHTML = '<div class="card"><h3>Data model</h3><p class="note">Could not read: ' + esc(e.message) + '</p></div>';
      });
  }

  function selTab(t) {
    if (t === 'ver' || t === 'log') t = 'hist';   // old tab names (links, saved state) → History
    S.tab = t;
    $('#drawer').classList.toggle('wide', t === 'model'); $('#drawer').classList.toggle('full', t === 'model' && !!S.full);
    $('#dFull').hidden = t !== 'model'; $('#dFull').setAttribute('aria-pressed', String(!!S.full)); $('#dFull').title = S.full ? 'Exit full screen' : 'Full screen';
    $$('.tab').forEach(function (b) { b.setAttribute('aria-selected', b.dataset.tab === t ? 'true' : 'false'); });
    $$('.pane').forEach(function (p) { p.classList.toggle('on', p.dataset.pane === t); });
    if (t === 'act' && S.cur) loadActivity(S.cur);
  }

  function renderDrawer() {
    var r = rep(S.cur); if (!r) { closeDrawer(); return; }
    var d = S.data;
    // Redraw because the state changed: keep what the user was typing. ONLY keep it when the previous draw
    // was this same report too — the previous report's panes are still in the DOM, and without this
    // check, opening another report would show the old report's form on top.
    var giuDuoc = S.keepFor === S.cur;
    var doc1 = function (sel, lay) { return giuDuoc && $(sel) ? lay($(sel)) : null; };
    var keep = {
      viewer: $('#viewerIn') ? $('#viewerIn').value : '',
      schLuat: !giuDuoc ? null : ['Daily', 'Weekly', 'Monthly'].reduce(function (a, k) {
        if ($('#sch' + k + 'En')) a[k] = { en: $('#sch' + k + 'En').checked, t: docGio(k) };
        return a;
      }, {}),
      schDows: !giuDuoc ? null : $$('#schWeekly input[data-dow]').filter(function (i) { return i.checked; }).map(function (i) { return i.dataset.dow; }),
      schDoms: doc1('#schDoms', function (e) { return e.value; }),
      schKeep: doc1('#schKeep input:checked', function (e) { return e.value; }),
    };
    $('#dId').textContent = ma(r.id);
    $('#dTitle').innerHTML = esc(r.title)
      + (r.canManage ? ' <button class="x-btn" id="suaTen" title="Rename" '
        + 'style="float:none;font-size:13px;color:var(--muted);padding:0 6px;vertical-align:3px">✎</button>' : '');
    $('#dState').innerHTML = r.phase === 'san-sang' ? '' : phaseBadge(r);
    // One line: which period, how fresh, and who to ask. Size, raw data and peak memory are in the Log tab.
    var dsChu = (r.chu || []);
    $('#dSub').innerHTML = (r.builtAt ? 'Period ' + esc(fmtD(r.activePeriod)) + ' · refreshed ' + esc(clock(r.builtAt)) + ' on ' + esc(fmtDM(vnISO(r.builtAt).slice(0, 10))) : 'Not refreshed') + ' · ' + (dsChu.length
      ? 'owner <b translate="no">' + dsChu.map(function (g) { return esc(g.kieu === 'nhom' ? tenNhom(g.id) : String(g.id).split('@')[0]); }).join(', ') + '</b>'
      : '<span class="badge b-warn">no owner</span>' + (r.canOwn ? ' <button class="lnk" id="toiLamChu" title="Assign yourself as the report owner">Assign to me</button>' : ''));
    // The A00x code is just a label for readers. The technical key CANNOT change and is what links, folders on the store and admin
    // commands use: whoever receives «A004 is broken» needs it. One click away, so it does not take a line of every report.
    $('#mm-drawer').innerHTML = '<button data-copytext="' + esc(r.id) + '" title="Used in links and admin commands">Copy technical key <code translate="no">' + esc(r.id) + '</code></button>'
      + '<button data-copytext="' + esc(new URL('r/' + r.id, location.href).href) + '">Copy report link</button>';

    // ── tab Data & periods
    var busy = r.phase === 'dang-dung' || r.phase === 'cho-dung';
    // The estimate comes from `buildSec` of the latest build run — a REAL number, not a hard-coded
    // sentence. It is a single run, so call it "the latest run", not an average: measured on
    // 03.12.2026, the same report varied by up to 35 % between two runs (pnl 302 → 408 seconds),
    // because the slowest part is waiting for the data store to return numbers, not the app itself.
    var lauDung = function (s) {
      if (!s) return '';
      return s >= 90 ? Math.round(s / 60) + ' min' : Math.round(s) + ' s';
    };
    // `busy` is the state of the WHOLE report, not of one period. Using it to disable the
    // «Run update» button disables the wrong thing: since v78 the engine builds two different periods of
    // the same report AT THE SAME TIME (separate work folder per period, queue lock per id+period pair),
    // and the server only refuses when BOTH report AND period match. So only disable the period that is running.
    // `chay` in the cockpit payload is an ARRAY [{ky, startedAt, peakMb, step}] (the snapshot builds it
    // with Object.keys(...).map), NOT an object keyed by period as in the state. Reading it
    // with Object.keys gives ["0"] — the button never disables and the note shows "period 0".
    var kyDangChay = (r.chay || []).map(function (x) { return x.ky; });
    var per = (r.periods || []).map(function (p) {
      var isAct = p.date === r.activePeriod;
      // The published period cannot be deleted: to delete it, make another period published first.
      return '<tr><td><b>' + esc(tenKy(p)) + '</b>' + (isAct ? ' <span class="badge b-ok">Published</span>' : '') + (p.partial ? ' <span class="badge b-warn" title="The source data was incomplete at the time of this run">Partial</span>' : '')
        + (p.lock ? ' <span class="badge b-mute" title="' + esc('Locked by ' + p.lock.by + (p.lock.note ? ': ' + p.lock.note : '')) + '">' + ic('lock') + 'Locked</span>' : '') + '</td>'
        + '<td class="note">' + esc(clock(p.at)) + ' on ' + esc(fmtDM(vnISO(p.at).slice(0, 10))) + (p.text ? '<br>' + esc(p.text.replace(/ · read .*$/, '')) : '') + '</td>'
        + '<td><div class="actions"><a class="btn sm" href="r/' + esc(r.id) + '?period=' + esc(p.date) + '' + (r.canManage ? '#dixi-edit' : '') + '" target="_blank" rel="noopener">Open</a>'
        + (isAct ? '' : '<button class="btn sm" data-setper="' + esc(p.date) + '">Publish</button>')
        + (r.canOwn && !r.isPreview ? '<button class="btn sm" data-khoaky="' + esc(p.date) + '" data-khoa="' + (p.lock ? '' : '1') + '" title="' + (p.lock ? 'Allow this version to be refreshed or removed' : 'Final version: cannot be replaced or removed') + '">' + (p.lock ? 'Unlock' : 'Lock') + '</button>' : '')
        + (p.lock ? '' : isAct
          ? '<button class="btn sm" disabled title="Publish another period before deleting this one">Delete</button>'
          : '<button class="btn sm danger" data-delper="' + esc(p.date) + '">Delete</button>')
        + '</div></td></tr>';
    }).join('');
    // Upload a pre-built period — this is about DATA, not code,
    // so it sits right under the period table, not mixed into the Version tab.
    // The two report kinds are updated with completely different things, so they don't share one box:
    // Manual reports take a pre-built .html file, app-built reports take a new CODE PACKAGE.
    var kyThuatTaiLen = '';
    var upCard = r.external
      ? '<div class="card"><h3>Update this report</h3>'
        + '<div class="grid2"><div class="field"><label>Report file (.html)</label><input type="file" id="upFile" accept=".html,.htm"></div>'
        + '<div class="field"><label>Data period <span class="note">required</span></label>'
        + '<input type="date" id="upPeriod" value="' + esc((S.up && S.up.period) || '') + '">'
        + '<span class="note">For a monthly report, select the first day of the month.</span></div></div>'
        + '<label class="check"><input type="checkbox" id="upGhiDe"> Overwrite existing period</label>'
        + '<div class="actions"><button class="btn primary" id="upBtn">Upload</button></div>'
        + '<div id="upBox">' + upBoxHtml() + '</div>' + kyThuatTaiLen + '</div>'
      : '<div class="card"><h3>Update report package</h3>'
        + '<p class="note" style="margin-top:0">Upload a new package to change calculations or columns. Review the preview, then click Publish.</p>'
        + '<div class="actions" style="margin-bottom:0"><button class="btn primary" data-newpkg="' + esc(r.id) + '">Upload new package</button></div></div>';

    var verDangDung = '';
    if (r.versions) {
      var vit = (r.versions.items || []).filter(function (x) { return x.v === r.versions.active; })[0];
      verDangDung = (vit && vit.specVersion) || (r.versions.active === 'src' ? 'built-in' : r.versions.active);
    }
    var loiBox = r.error ? (function () {
      var than = loiThanThien(r.error);
      return '<div class="callout" style="background:var(--err-soft);color:var(--err)"><b>Last refresh failed.</b> '
        + (than || esc(r.error)) + '</div>';
    })() : '';
    var kichHoatBox = r.choKichHoat
      ? '<div class="card" style="border-color:var(--brand)"><h3>Preview ready</h3>'
        + '<p class="note" style="margin-top:0">Open and review the preview. Publishing makes it the live report.</p>'
        + '<button class="btn primary" id="kichHoatPkg">Publish</button></div>'
      : '';
    // The way to discard a test build. Drawn for EVERY test build, NOT tucked into kichHoatBox:
    // that box only shows while a package awaits publishing, and a broken 0-byte build — the one most
    // worth discarding — often has no pending package. Before 27.11.2026 no button called the
    // `_preview_discard` route, so broken packages stayed forever unless published.
    var boPreviewBox = r.isPreview
      ? '<div class="card" style="border-color:var(--err)"><h3 style="color:var(--err)">Discard preview</h3>'
        + '<p class="note" style="margin-top:0">Deletes this preview. The published report is not affected.</p>'
        + '<button class="btn danger" id="boPreview">Discard preview…</button></div>'
      : '';
    // Take the report away: print / PDF and the data as Excel (the file this person may open — RLS included).
    var layVe = r.ready && !r.isPreview
      ? '<div class="card"><h3>Export</h3><div class="actions" style="margin:0">'
        + '<a class="btn" href="r/' + encodeURIComponent(r.id) + '" target="_blank" rel="noopener">Open report</a>'
        + '<a class="btn" href="r/' + encodeURIComponent(r.id) + '?print=1" target="_blank" rel="noopener" title="Opens the report and the print dialog. Select Save as PDF to create a PDF file.">Print / PDF</a>'
        + '<button class="btn" type="button" data-xlsx="' + esc(r.id) + '" title="Report data, one sheet per dataset">Download data (Excel)</button>'
        + '</div></div>'
      : '';
    $('#paneData').innerHTML = kichHoatBox + loiBox + layVe + (r.external
      ? '<div class="card"><h3>Data source</h3>'
        + (r.ghiChu ? '<div class="callout"><b>Note:</b> ' + esc(r.ghiChu) + '</div>' : '')
      + '<div class="actions" style="margin-bottom:0"><button class="btn" id="suaExt">Edit name and note</button></div></div>'
      : '<div class="card"><h3>Refresh data</h3>'
      + '<p class="note" style="margin-top:0">'
      + (r.buildSec
        ? 'Last run took <b>' + lauDung(r.buildSec) + '</b> (period ' + esc(fmtD(r.builtFor)) + ')'
          + (r.dataMb ? ', ' + r.dataMb + ' MB of data' : '') + '.'
        : 'No runs recorded.') + '</p>'
      + '<p class="note">Package version <b>' + esc(verDangDung || '—') + '</b></p>'
      + '<div class="actions"><button class="btn primary" id="runBtn"'
      + (kyDangChay.indexOf(d.env.today) >= 0 ? ' disabled' : '') + '>Refresh…</button></div>'
      + (r.backfill ? '<p class="note">Past dates: <b>' + r.backfill.done + ' / ' + r.backfill.total + '</b>'
        + (r.backfill.running ? ' · ' + esc(fmtD(r.backfill.current)) + ' <button class="btn sm" data-bfdung="1">Stop</button>' : r.backfill.error ? ' · ' + esc(r.backfill.error) : ' · done')
        + (r.backfill.fail ? ' · <span style="color:var(--err)">' + r.backfill.fail + ' failed</span>' : '') + '</p>' : '')
      + (kyDangChay.length ? '<p class="note">Refreshing period ' + kyDangChay.map(fmtD).join(', ')
        + '. You can refresh another period at the same time.</p>' : '')
      + '</div>')
      + '<div class="card"><h3>Periods <span class="note" style="text-transform:none;letter-spacing:0">last ' + d.env.maxPeriods + ' kept</span></h3>'
      + (per ? '<div style="overflow-x:auto"><table class="t"><thead><tr><th>Data period</th><th>Refreshed</th><th></th></tr></thead><tbody>' + per + '</tbody></table></div>'
        : '<p class="note">No periods.</p>')
      + ((r.old || []).length ? '<details class="ky-cu"><summary>Replaced versions (' + r.old.length + ')</summary><p class="note">Versions of past dates replaced by a refresh, retained for 30 days.</p>'
        + '<table class="t"><tbody>' + r.old.map(function (x) {
          return '<tr><td><b>' + esc(fmtD(x.date)) + '</b><div class="note">' + esc(x.text || ('refreshed ' + clock(x.builtAt) + ' ' + fmtDM(vnISO(x.builtAt).slice(0, 10)))) + '</div></td>'
            + '<td class="note">' + esc('replaced ' + clock(x.replacedAt) + ' ' + fmtDM(vnISO(x.replacedAt).slice(0, 10)) + (x.by ? ' by ' + x.by.split('@')[0] : '')) + (x.reason ? '<br>“' + esc(x.reason) + '”' : '') + '</td>'
            + '<td>' + (r.canOwn ? '<button class="btn sm" data-khoiphucky="' + esc(x.name) + '">Restore</button>' : '') + '</td></tr>'; }).join('') + '</tbody></table></details>' : '')
      + '</div>'
      + (r.coSo && !r.isPreview ? '<div class="card" id="soChay"><h3>Key figures by run</h3><p class="note">Loading…</p></div>' : '')
      + upCard + boPreviewBox;
    if (r.coSo && !r.isPreview) veSoChay(r);

    veModel(r);                       // Data model tab: fetched separately via /_datamodel, cached per (report, period)

    // ── Version tab: code only
    if (r.versions) {
      var vrows = r.versions.items.map(function (it, i) {
        var act = it.v === r.versions.active;
        // `specVersion` is a string the packager types in spec.json, it does NOT auto-increment — three
        // uploads that forget to change it give three identical rows. What tells them apart: the internal code
        // `it.v` (the app increments v1, v2…) and the upload TIME. The list returned by versionList is already
        // newest first (unshift), with the «Shipped with the app» row stuck on top, so
        // i === 1 is the latest upload.
        // «Gone» was a WRONG label and misled people: the package has been on the store since upload, it just
        // hasn't been pulled to the pod disk yet (the startup restore loop only fetches the active version). Clicking
        // «Use this version» or «Download .zip» fetches it automatically.
        return '<tr><td><b>' + esc(it.specVersion || it.v) + '</b>' + (act ? ' <span class="badge b-ok">In use</span>' : '')
          + (it.missing ? ' <span class="badge b-mute">archived</span>' : '')
          + (i === 1 && !it.builtin ? ' <span class="badge b-mute">Latest upload</span>' : '')
          + (!it.builtin && !coMoTa(it.note) ? ' <span class="badge b-warn" title="Click ✎ Note to add a description">No description</span>' : '')
          + '<br><span class="note">' + (it.builtin ? 'Built-in'
            : esc(it.v) + ' · ' + esc(fmtD(vnISO(it.at).slice(0, 10))) + ' ' + esc(vnISO(it.at).slice(11, 16))
              + ' · ' + esc(String(it.by).split('@')[0])) + '</span>'
          + (coMoTa(it.note)
            ? '<br><span class="note" style="color:var(--text)">' + esc(it.note) + '</span>'
            : '') + '</td>'
          + '<td><div class="actions" style="justify-content:flex-end">'
          + (act ? '' : '<button class="btn sm" data-actver="' + esc(it.v) + '">Use this version</button>')
          + (it.builtin ? '' : '<button class="btn sm" data-doiver="' + esc(it.v) + '">View changes</button>')
          + '<button class="btn sm" data-taiver="' + esc(it.v) + '">Download .zip</button>'
          + (it.builtin ? '' : '<button class="btn sm" data-ghiver="' + esc(it.v) + '" title="Edit description">✎ Note</button>')
          + (act || it.builtin ? '' : '<button class="btn sm danger" data-xoaver="' + esc(it.v) + '" title="Delete this version">Delete</button>')
          + '</div></td></tr>';
      }).join('');
      $('#paneVer').innerHTML = '<div class="card"><h3>Package versions</h3>'
        + '<p class="note" style="margin-top:0">The selected version is used from the next refresh.</p>'
        + '<table class="t"><thead><tr><th>Version</th><th></th></tr></thead><tbody>' + vrows + '</tbody></table>'
        + '</div>';
    } else {
      // Manually uploaded reports have no code package, but they still have versions: the uploaded HTML files themselves
      // (Khoa 08.12.2026). The list is read straight from the periods kept — NO separate ledger, so it
      // never drifts from the period table in the «Data & runs» tab. That table is about data (which period
      // is served, which to delete); this one is about files (how big, which hash, who uploaded).
      var hrows = (r.periods || []).map(function (p) {
        // `nguon` of a manually uploaded period looks like «someone@x uploaded»; app-built periods carry the app default.
        var ai = String(p.nguon || '').split(' ')[0];
        var ten = (r.ma || r.id) + '-' + p.date + '.html';
        return '<tr><td><b>' + esc(fmtD(p.date)) + '</b>'
          + (p.date === r.activePeriod ? ' <span class="badge b-ok">Published</span>' : '')
          + '<br><span class="note">' + esc(arCo(p.bytes))
          // «uploaded» is only said when we KNOW who uploaded; periods with no trace of a person get neutral wording,
          // don't assert something happened that we don't know happened.
          + ' · ' + (ai.indexOf('@') > 0 ? 'uploaded ' : 'recorded ') + esc(clock(p.at))
          + ' on ' + esc(fmtDM(vnISO(p.at).slice(0, 10)))
          + (ai.indexOf('@') > 0 ? ' · ' + esc(ai.split('@')[0]) : '') + '</span>'
          + (p.sha ? '<br><span class="note">sha256 ' + esc(p.sha.slice(0, 16)) + '…</span>' : '')
          + '</td>'
          + '<td><div class="actions" style="justify-content:flex-end">'
          + '<a class="btn sm" href="r/' + esc(r.id) + '?period=' + esc(p.date) + '' + (r.canManage ? '#dixi-edit' : '') + '" target="_blank" rel="noopener">Open</a>'
          + '<a class="btn sm" href="r/' + esc(r.id) + '?period=' + esc(p.date) + '" download="' + esc(ten) + '">Download .html</a>'
          + '</div></td></tr>';
      }).join('');
      $('#paneVer').innerHTML = '<div class="card"><h3>Uploaded files</h3>'
        + '<p class="note" style="margin-top:0">One file per period. Upload new files in the <b>Overview</b> tab.</p>'
        + (hrows
          ? '<div style="overflow-x:auto"><table class="t"><thead><tr><th>File</th><th></th></tr></thead><tbody>'
            + hrows + '</tbody></table></div>'
          : '<p class="note">No files.</p>')
        + '</div>';
    }

    // ── Schedules tab
    var sc = r.sched || { enabled: true, freq: 'daily', time: d.env.rebuildAt, dow: 1 };
    var DOW = ['', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
    var L = luatCua(sc);
    var oGio = function (k, l) {
      return '<div class="field"><label>Run times (' + esc(tenGio(r)) + ')</label><div class="gios" id="sch' + k + 'Times">'
        + oNhapGio(k, l.times && l.times.length ? l.times : [l.time]) + '</div></div>';
    };
    var dauKhoi = function (k, l, nhan) {
      return '<div class="luat' + (l.enabled ? ' on' : '') + '" id="sch' + k + '">'
        + '<label class="check"><input type="checkbox" data-luat="' + k + '" id="sch' + k + 'En"'
        + (l.enabled ? ' checked' : '') + '> <b>' + nhan + '</b></label><div class="luat-than">';
    };
    $('#paneSched').innerHTML = '<div class="card"><h3>Schedule</h3>'
      + '<p class="note" style="margin-top:0">Currently: <b>' + esc(moTaLich(sc)) + '</b>'
      + '<br>'
      + 'Next run: <b>' + esc(lanChayToi(r)) + '</b></p>'
      + (r.slots && r.slots.length ? '<p class="note">Today: ' + r.slots.map(function (x) {
          return '<span class="pill" title="' + esc({ ok: 'done', ahead: 'later today', due: 'due', queued: 'running or queued', retry: 'failed, retrying', failed: 'failed', missed: 'missed: the app was not running', stopped: 'stopped manually', skipped: 'before this schedule was saved' }[x.st] || '') + '">'
            + esc(x.time) + ' ' + ({ ok: '✓', retry: '↻', failed: '✕', missed: '–', stopped: '–', skipped: '–' }[x.st] || '…') + '</span>'; }).join(' ') + '</p>' : '')
      + dauKhoi('Daily', L.daily, 'Daily') + oGio('Daily', L.daily) + '</div></div>'
      + dauKhoi('Weekly', L.weekly, 'Weekly') + oGio('Weekly', L.weekly)
      + '<div class="field"><label>Weekdays</label><div class="thutuan">'
      + [1, 2, 3, 4, 5, 6, 7].map(function (n) {
          return '<label class="check"><input type="checkbox" data-dow="' + n + '"'
            + ((L.weekly.dows || [1]).indexOf(n) >= 0 ? ' checked' : '') + '> ' + DOW[n] + '</label>';
        }).join('')
      + '</div></div></div></div>'
      + dauKhoi('Monthly', L.monthly, 'Monthly') + oGio('Monthly', L.monthly)
      + '<div class="field"><label>Days of the month</label>'
      + '<input id="schDoms" placeholder="1, 15" value="' + esc((L.monthly.doms || [1]).join(', ')) + '">'
      + '<p class="note" style="margin:4px 0 0">Comma-separated, e.g. <code>1, 15</code>. Days past the month end run on the last day.</p></div></div></div>'
      + dauKhoi('Dates', L.dates, 'Specific dates') + oGio('Dates', L.dates)
      + '<div class="field"><label>Dates</label>'
      + '<div id="schDateList">' + chipNgay(L.dates.list) + '</div>'
      + '<div class="actions" style="margin:6px 0 0"><input id="schDateNew" type="date" class="btn" min="' + homNayISO() + '" aria-label="Date to add">'
      + '<button class="btn" type="button" id="schDateAdd">Add date</button></div>'
      + '<p class="note" style="margin:4px 0 0">Past dates are removed when you save.</p></div></div></div>'
      + '<div class="field" id="schKeep" hidden><label>Multiple runs per day</label>'
      + '<label class="check"><input type="radio" name="schKeep" value="run"' + (sc.keep !== 'day' ? ' checked' : '') + '> <span>Retain every run as a separate version, for example 10:00 and 15:00</span></label>'
      + '<label class="check"><input type="radio" name="schKeep" value="day"' + (sc.keep === 'day' && Object.keys(L).some(function (k) { return (L[k].times || []).length > 1; }) ? ' checked' : '') + '> <span>Retain one version per day: the last run replaces earlier runs</span></label>'
      + '<p class="note" style="margin:0">Every run is retained for 14 days; after that, only the last run of each day. Failed runs are retried after 5, 15 and 45 minutes.</p></div>'
      + '<div class="actions"><button class="btn primary" id="schSave">Save schedule</button>'
      + '<button class="btn" id="schPause"' + (sc.enabled ? '' : ' disabled') + '>Pause all</button></div>'

      + '</div>';
    xetKeep();
    // E-mail this report (email.client.js): people who can edit the report set it up.
    if (r.canManage && !r.isPreview && window.DIXI_EMAIL) {
      var emBox = document.createElement('div'); emBox.id = 'paneEmail';
      $('#paneSched').appendChild(emBox);
      window.DIXI_EMAIL.render(r.id, emBox);
    }

    // ── Access & status tab
    if (r.quyen) {
      var suaDuocQuyen = !!r.canOwn;
      var chuDs = r.chu || [];
      var laCong = r.quyen.some(function (g) { return g.kieu === 'all'; });
      // Owner = the «Report owner» rows of the list below; here only one line to read it at a glance.
      var chuHtml = '<div class="acl-owner">'
        + (chuDs.length
          ? '<span class="note">Owner:</span> <b translate="no">' + chuDs.map(function (g) { return esc(g.kieu === 'nhom' ? tenNhom(g.id) : g.id); }).join(', ') + '</b>'
            + (suaDuocQuyen ? ' <span class="note">·</span> <button class="lnk" type="button" id="chuDoi">Change</button>' : '')
          : '<span class="badge b-err">No owner</span>'
            + (suaDuocQuyen ? ' <button class="btn sm" type="button" id="chuToi">Assign to me</button>' : ''))
        + '</div>';
      $('#paneAcl').innerHTML = chuHtml + '<div class="card"><h3>Report access</h3>'
        + '<div class="field"><label for="qChung">General access</label>'
        + '<select class="sel" id="qChung" style="max-width:340px"' + (suaDuocQuyen ? '' : ' disabled') + '>'
        + '<option value="rieng"' + (laCong ? '' : ' selected') + '>🔒 Only people added</option>'
        + '<option value="all"' + (laCong ? ' selected' : '') + '>🏢 Everyone at ' + esc(window.DIXI_CFG.org) + '</option></select>'
        + '<p class="note" id="qChungNote" style="margin:4px 0 0"></p></div>'
        + (suaDuocQuyen
          ? '<div class="actions" style="margin-top:10px">'
            + '<input class="btn" style="flex:1;min-width:220px;text-align:left" id="qIn" list="qGoiY" placeholder="Add a person or group">'
            + '<datalist id="qGoiY">'
              + (S.data.nhoms || []).map(function (g) { return '<option value="' + esc(g.ten) + '">group · ' + esc(g.id) + '</option>'; }).join('')
              + (S.data.nguoiDaVao || []).map(function (x) { return '<option value="' + esc(x.email) + '">' + esc(x.ten || '') + '</option>'; }).join('')
            + '</datalist>'
            + '<select class="sel" id="qVai"><option value="xem">Viewer</option><option value="sua">Editor</option><option value="chu">Report owner</option></select>'
            + '<button class="btn primary" id="qThem">Add</button></div>'
            + '<p class="note" id="qErr" style="margin:4px 0 0"></p>'
            + '<p class="note" id="qGoiYNote" style="margin:4px 0 0"></p>'
          : '<p class="note">Only the report owner can change access.</p>')
        + '<div id="qDs"></div><div id="qChuaLuu"></div><div class="q-st" id="qSt"></div></div>'
        + '<details class="tech" style="margin-top:10px"><summary>Recent access changes</summary><div id="qNhatKy"></div></details>'
        + '<details class="tech"><summary>Roles</summary>'
        + '<p class="note"><b>Viewer</b>: opens the report and past periods.<br>'
        + '<b>Editor</b>: also refreshes data, edits the schedule and uploads files.<br>'
        + '<b>Report owner</b>: also edits access, deletes periods, renames.<br>'
        + 'Admins have full access.</p></details>';
      renderQuyen();
      // Row-level security card (rls.client.js) — only owners can read the rules; it renders nothing when the report has no RLS.
      if (suaDuocQuyen && window.DIXI_RLS) {
        var rlsBox = document.createElement('div');
        rlsBox.id = 'paneRls';
        $('#paneAcl').insertBefore(rlsBox, $('#paneAcl').children[2] || null);   // after the owner line and «Who can view»
        // grants(): the access list as edited above (unsaved too) — the card suggests these people and warns about viewers with no rule.
        window.DIXI_RLS.render(r.id, rlsBox, { grants: function () { return S.cur === r.id ? S.ds : []; } });
      }
    } else {
      $('#paneAcl').innerHTML = '<p class="note">'
        + (r.isPreview ? 'A preview uses the access of its base report.' : 'Only the report owner can see access.') + '</p>';
    }

    // ── Activity tab: editors and the owner only (the server checks the same), never on a preview.
    var actOk = !!(r.canManage && !r.isPreview);
    if ($('#tabAct')) $('#tabAct').style.display = actOk ? '' : 'none';
    if (S.tab === 'act' && actOk) loadActivity(r.id);
    else if (S.tab === 'act') selTab('data');
    // ── Log tab
    $('#paneLog').innerHTML = '<div class="card"><h3>Last run</h3>'
      + '<table class="t"><tbody>'
      + '<tr><td class="note">Data period (last run)</td><td><b>' + esc(fmtD(r.builtFor) || '—') + '</b></td></tr>'
      + '<tr><td class="note">Published period</td><td><b>' + esc(fmtD(r.activePeriod) || '—') + '</b>'
        + (r.activePeriod && r.builtFor && r.activePeriod !== r.builtFor
          ? ' <span class="badge b-warn">differs from last run</span>' : '')
        + '</td></tr>'
      + '<tr><td class="note">File size</td><td>' + (mb(r.bytes) || '—') + '</td></tr>'
      + (r.buildSec ? '<tr><td class="note">Run time</td><td>' + Math.max(1, Math.round(r.buildSec / 60)) + ' min</td></tr>' : '')
      + (r.dataMb ? '<tr><td class="note">Data fetched</td><td>' + r.dataMb + ' MB</td></tr>' : '')
      + (r.builtPeakMb ? '<tr><td class="note">Peak memory</td><td>' + r.builtPeakMb + ' MB</td></tr>' : '')
      + '<tr><td class="note">Periods kept</td><td>' + ((r.periods || []).length) + '</td></tr>'
      + '</tbody></table></div>'
      + '<div class="card"><h3>Log</h3><pre class="code">' + esc(r.log || '(empty)') + '</pre></div>'
      + (d.me.isAdmin && r.goDuoc
        ? '<div class="card" style="border-color:var(--err)"><h3 style="color:var(--err)">Delete report</h3>'
          + '<p class="note" style="margin-top:0">Moves <b>' + esc(r.title) + '</b> to Trash. It can be restored for 30 days.</p>'
          + '<button class="btn danger" data-delreport="' + esc(r.id) + '">Delete report…</button></div>'
        : '');
    // Sharing tab count: people and groups on the list (not expired), or «all» when everyone can view.
    var nAcl = $('#tabAclN');
    if (nAcl) {
      var qq = r.quyen || [];
      var nRieng = qq.filter(function (g) { return g.kieu !== 'all' && !(g.den && g.den < d.env.today); }).length;
      var coAll = qq.some(function (g) { return g.kieu === 'all'; });
      nAcl.hidden = !(r.quyen && (nRieng || coAll));
      nAcl.textContent = coAll ? 'all' : String(nRieng);
      nAcl.title = coAll ? 'Everyone at ' + window.DIXI_CFG.org + ' can view' : nRieng + ' people and groups';
    }

    if (keep.viewer && $('#viewerIn')) $('#viewerIn').value = keep.viewer;
    if (keep.schLuat) {
      Object.keys(keep.schLuat).forEach(function (k) {
        var o = keep.schLuat[k], en = $('#sch' + k + 'En'), ti = $('#sch' + k + 'Times'), kh = $('#sch' + k);
        if (en) en.checked = o.en;
        if (ti && o.t && o.t.length) ti.innerHTML = oNhapGio(k, o.t);
        if (kh) kh.classList.toggle('on', o.en);
      });
    }
    if (keep.schDows) {
      $$('#schWeekly input[data-dow]').forEach(function (i) { i.checked = keep.schDows.indexOf(i.dataset.dow) >= 0; });
    }
    if (keep.schDoms !== null && $('#schDoms')) $('#schDoms').value = keep.schDoms;
    if (keep.schKeep) { var kr = $('#schKeep input[value="' + keep.schKeep + '"]'); if (kr) kr.checked = true; }
    xetKeep();
    S.keepFor = S.cur;
    selTab(S.tab);
  }

  function tenNhom(gid) {
    var g = (S.data.nhoms || []).filter(function (x) { return x.id === gid; })[0];
    return g ? g.ten : gid;
  }
  /** List of people and groups with access. The «Everyone at …» entry lives in the General access
   *  section above, so it is not repeated here. */
  function renderQuyen() {
    var box = $('#qDs'); if (!box) return;
    if (window.DIXI_RLS && window.DIXI_RLS.refresh) setTimeout(window.DIXI_RLS.refresh, 0);   // viewers changed → RLS warning/suggestions
    var sua = !!(rep(S.cur) || {}).canOwn;
    var ds = S.ds.filter(function (g) { return g.kieu !== 'all'; });
    var homNay = S.data.env.today;
    box.innerHTML = ds.length
      ? '<div style="overflow-x:auto"><table class="t">'
        + '<thead><tr><th>Person or group</th><th>Role</th><th>Access until</th><th></th></tr></thead><tbody>'
        + ds.map(function (g, i) {
        var that = S.ds.indexOf(g);
        var het = !!g.den && g.den < homNay;
        var thua = g.vai === 'xem' && congKhaiDangChon();
        var nguoiCap = g.boi ? ((nguoiBiet(g.boi) || {}).ten || String(g.boi).split('@')[0]) : '';
        var ngayCap = g.luc ? (function (x) { return ('0' + x.getDate()).slice(-2) + '/' + ('0' + (x.getMonth() + 1)).slice(-2); })(new Date(g.luc)) : '';
        var moDen = sua && S.qDenMo === that;
        return '<tr' + (het ? ' class="dim"' : '') + '><td>' + (g.kieu === 'nhom'
            ? '<span class="vnhom">' + ic('users') + '<b>' + esc(tenNhom(g.id)) + '</b><span class="note">· group</span></span>'
            : '<span translate="no">' + esc(g.id) + '</span>')
          + (thua ? ' <span class="badge b-mute" title="Everyone at ' + window.DIXI_CFG.org + ' already has view access">redundant</span>' : '')
          + (het ? ' <span class="badge b-warn">Expired ' + esc(fmtD(g.den)) + '</span>' : '')
          // Who granted it and when — not for the owner row, and worded so it does not read as a second email.
          + (nguoiCap && g.vai !== 'chu' ? '<span class="boi">Granted by <span translate="no">' + esc(nguoiCap) + '</span>' + (ngayCap ? ' · ' + esc(ngayCap) : '') + '</span>' : '')
          + '</td><td style="width:160px">'
          + (sua
            ? '<select class="sel" data-qvai="' + that + '">'
              + ['xem', 'sua', 'chu'].map(function (v) {
                return '<option value="' + v + '"' + (g.vai === v ? ' selected' : '') + '>' + esc(S.data.env.vaiTen[v]) + '</option>';
              }).join('') + '</select>'
            : '<span class="note">' + esc(S.data.env.vaiTen[g.vai] || g.vai) + '</span>')
          + '</td><td style="width:150px">'
          + (moDen
            ? '<input type="date" class="sel" style="max-width:none;width:100%" data-qden="' + that + '" value="' + esc(g.den || '') + '" min="' + esc(homNay) + '" aria-label="Access until">'
            : sua
              ? '<button type="button" class="den-btn" data-qdenmo="' + that + '">' + (g.den ? 'Until ' + esc(fmtD(g.den)) : 'No expiry') + ' ▾</button>'
              : '<span class="note">' + (g.den ? 'Until ' + esc(fmtD(g.den)) : 'No expiry') + '</span>')
          + '</td><td style="width:36px;text-align:right">' + (sua ? '<button class="x-sm" type="button" data-qbo="' + that + '" title="Remove" aria-label="Remove">×</button>' : '') + '</td></tr>';
      }).join('') + '</tbody></table></div>'
      : '<p class="note">No people or groups. ' + (congKhaiDangChon()
        ? 'Everyone at ' + window.DIXI_CFG.org + ' has view access.' : 'Only admins have access.') + '</p>';
    if (moDenDangMo()) { var dIn = box.querySelector('[data-qden]'); if (dIn) { dIn.focus(); try { dIn.showPicker(); } catch (x) { /* not supported */ } } }
    veCanhBaoLuu();
  }
  // ── Upload a pre-built build ────────────────────────────────────────────────
  // Gzip in the browser, cut into ~800 KB chunks (the pod ingress caps at 1 MB),
  // send them in order; the last chunk carries the SHA-256 of the ORIGINAL file for the app to verify.
  //
  // State lives in S.up rather than being written straight into the DOM: the page auto-refreshes every
  // 10 seconds and redraws the Manage drawer, so a message written into the DOM vanishes before the
  // user's eyes — exactly the bug Khoa hit on 18/11/2026: upload finished but no way to tell if it worked.
  var mbOf = function (n) { return (Math.round(n / 1048576 * 100) / 100) + ' MB'; };
  function upBoxHtml() {
    var u = S.up;
    if (!u || u.id !== S.cur) return '';
    if (u.phase === 'chon') {
      return '<div class="callout info" style="margin:12px 0 0">Selected <b>' + esc(u.fileName) + '</b> · ' + mbOf(u.fileSize)
        + '. Click <b>Upload</b> to save it as period ' + esc(u.period || '(not selected)') + '.</div>';
    }
    if (u.phase === 'dang') {
      return '<div class="callout info" style="margin:12px 0 0"><b>Uploading…</b> ' + esc(u.msg || '')
        + '<div class="tr" style="height:8px;background:var(--surface-2);border-radius:4px;overflow:hidden;margin-top:8px">'
        + '<i style="display:block;height:100%;width:' + (u.pct || 0) + '%;background:var(--brand)"></i></div></div>';
    }
    if (u.phase === 'xong') {
      return '<div class="callout" style="margin:12px 0 0;background:var(--ok-soft);color:var(--ok)">'
        + '<b>✓ Received</b> · period <b>' + esc(fmtD(u.period)) + '</b> · ' + mbOf(u.bytes) + ' · verified · ' + esc(u.at) + '</div>';
    }
    if (u.phase === 'hong') {
      return '<div class="callout" style="margin:12px 0 0;background:var(--err-soft);color:var(--err)">'
        + '<b>✗ Upload failed:</b> ' + esc(u.msg) + '<br>'
        + '<span class="note" style="color:inherit;opacity:.85">No changes were made.</span></div>';
    }
    return '';
  }
  function paintUp() { var b = $('#upBox'); if (b) b.innerHTML = upBoxHtml(); }

  // Upload a CODE PACKAGE: read the whole folder in the browser, bundle it as JSON and send it like a period upload.
  // Read with File.text() — keeps the builder's CRLF as is, no text-mode conversion
  // like the Python approach that once lost 14 thousand bytes.
  var PKG_OK = /^(spec\.json|queries\/[^/]+\.(mjs|md|sql)|builder\/[^/]+\.(mjs|html)|vendor\/[^/]+\.(js|css))$/;
  // ══ "Add report" dialog — two steps, following the mockup Khoa gave on 18.11.2026 ═══════════
  // Codes are DISPLAYED UPPERCASE for readability but STORED LOWERCASE: store paths are
  // case-sensitive, so saving "PNL" would spawn a second report next to "pnl".
  // ── Download a code package ───────────────────────────────────────────────────
  // The server returns the file list and the browser zips it. Node in the app image
  // has no zip compressor, but the browser has CompressionStream('deflate-raw') —
  // mirroring the .zip READ path used when uploading a package.
  var CRC_T = null;
  function crc32(u8) {
    if (!CRC_T) {
      CRC_T = new Uint32Array(256);
      for (var i = 0; i < 256; i++) {
        var c = i;
        for (var k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
        CRC_T[i] = c >>> 0;
      }
    }
    var x = 0xFFFFFFFF;
    for (var j = 0; j < u8.length; j++) x = CRC_T[(x ^ u8[j]) & 0xFF] ^ (x >>> 8);
    return (x ^ 0xFFFFFFFF) >>> 0;
  }
  function taiGoi(id, v) {
    var enc = new TextEncoder();
    toast('Fetching package ' + ma(id) + ' ' + v + '…');
    return fetch('_pkg_files?id=' + encodeURIComponent(id) + '&v=' + encodeURIComponent(v))
      .then(function (r) { return r.json().then(function (j) { if (!r.ok) throw new Error(j.error || ('HTTP ' + r.status)); return j; }); })
      .then(function (d) {
        var phan = [], muc = [], off = 0;
        return d.files.reduce(function (truoc, f) {
          return truoc.then(function () {
            var ten = enc.encode(f.path), tho = enc.encode(f.content), crc = crc32(tho);
            return new Response(new Blob([tho]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer()
              .then(function (nenBuf) {
                var nen = new Uint8Array(nenBuf);
                var lh = new Uint8Array(30 + ten.length), dv = new DataView(lh.buffer);
                dv.setUint32(0, 0x04034b50, true); dv.setUint16(4, 20, true);
                dv.setUint16(6, 0x0800, true);                   // file names are UTF-8
                dv.setUint16(8, 8, true);                        // deflate
                dv.setUint32(14, crc, true); dv.setUint32(18, nen.length, true); dv.setUint32(22, tho.length, true);
                dv.setUint16(26, ten.length, true);
                lh.set(ten, 30);
                phan.push(lh, nen);
                muc.push({ ten: ten, crc: crc, nen: nen.length, tho: tho.length, off: off });
                off += lh.length + nen.length;
              });
          });
        }, Promise.resolve()).then(function () {
          var cd = [], cdLen = 0;
          muc.forEach(function (m) {
            var h = new Uint8Array(46 + m.ten.length), dv = new DataView(h.buffer);
            dv.setUint32(0, 0x02014b50, true); dv.setUint16(4, 20, true); dv.setUint16(6, 20, true);
            dv.setUint16(8, 0x0800, true); dv.setUint16(10, 8, true);
            dv.setUint32(16, m.crc, true); dv.setUint32(20, m.nen, true); dv.setUint32(24, m.tho, true);
            dv.setUint16(28, m.ten.length, true); dv.setUint32(42, m.off, true);
            h.set(m.ten, 46);
            cd.push(h); cdLen += h.length;
          });
          var eo = new Uint8Array(22), dv2 = new DataView(eo.buffer);
          dv2.setUint32(0, 0x06054b50, true);
          dv2.setUint16(8, muc.length, true); dv2.setUint16(10, muc.length, true);
          dv2.setUint32(12, cdLen, true); dv2.setUint32(16, off, true);
          var blob = new Blob(phan.concat(cd, [eo]), { type: 'application/zip' });
          var a = document.createElement('a');
          a.href = URL.createObjectURL(blob);
          a.download = id + '-' + v + '.zip';
          document.body.appendChild(a); a.click();
          setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
          toast('Downloaded ' + a.download + ': ' + d.files.length + ' files, ' + mb(blob.size));
        });
      })
      .catch(function (e) { toast('Could not download package: ' + e.message, true); });
  }

  var AR = { kind: null, dangGui: false };
  var AR_CHU = {
    file: ['Upload a finished report', 'Enter the details and select the .html file.', 'Add report'],
    pkg: ['Refresh from a data source', 'Upload a report package and review the preview before publishing.', 'Upload package'],
  };
  function arPane(p) { $$('#ar .ar-pane').forEach(function (x) { x.classList.toggle('on', x.dataset.p === p); }); }
  /** No argument = add a new report (two steps).
   *  With `cu` = { id, title }, open straight at the package step to UPDATE that report's code:
   *  the code is locked, because changing it makes a different report, not a new version of this one. */
  function arMo(cu) {
    var ar = $('#ar'); if (!ar) return;
    AR.kind = null; AR.dangGui = false; AR.khoaMa = !!cu;
    ar.classList.remove('s2'); arPane('choose');
    $('#arTitle').textContent = 'Add report';
    $('#arSub').textContent = 'Select how the report is produced';
    $('#arStep').textContent = 'Step 1/2';
    $('#arOk').style.display = 'none';
    ['arId', 'arName', 'arPeriod', 'arNote'].forEach(function (k) { if ($('#' + k)) $('#' + k).value = ''; });
    ['arId', 'arName'].forEach(function (k) { $('#' + k).disabled = false; });
    $$('#ar .fp').forEach(arFpXoa);
    ar.classList.add('on');
    document.body.style.overflow = 'hidden';          // lock scrolling of the page behind
    if (cu) {
      $('#arId').value = cu.id; $('#arName').value = cu.title || cu.id;
      $('#arId').disabled = true; $('#arName').disabled = true;
      arChon('pkg');
      ar.classList.remove('s2');                      // no step 1, so nothing to go back to
      $('#arTitle').textContent = 'Update package: ' + ma(cu.id);
      $('#arSub').textContent = 'Review the preview before publishing.';
      $('#arStep').textContent = '';
      $('#arOk').textContent = 'Upload package';
      return;
    }
    setTimeout(function () { var o = ar.querySelector('.ar-opt'); if (o) o.focus(); }, 0);
  }
  function arDong() {
    if (AR.dangGui) return;                           // do not close mid-upload
    $('#ar').classList.remove('on');
    document.body.style.overflow = '';
  }
  function arChon(k) {
    AR.kind = k;
    $('#ar').classList.add('s2'); arPane('form');
    $$('#ar [data-k]').forEach(function (x) { x.style.display = x.dataset.k === k ? '' : 'none'; });
    $('#arTitle').textContent = AR_CHU[k][0];
    $('#arSub').textContent = AR_CHU[k][1];
    $('#arOk').textContent = AR_CHU[k][2];
    $('#arOk').style.display = '';
    $('#arStep').textContent = 'Step 2/2';
    arKiem();
    setTimeout(function () { $('#arId').focus(); }, 0);
  }
  function arKiem() {
    if (!$('#arId') || AR.dangGui) return;
    var id = $('#arId').value.trim().toUpperCase(), h = $('#arIdH'), f = $('#fId'), idOk = false;
    // Check BOTH the technical key AND the display code. A001 may be the display code of report `sales`;
    // comparing only against technical keys, typing A001 still says «Available», and once created two
    // reports share code A001 and every lookup by code points at the wrong one.
    var ds0 = S.data.reports || [];
    var daCo = ds0.map(function (r) { return String(r.id).toUpperCase(); })
      .concat(ds0.map(function (r) { return String(ma(r.id)).toUpperCase(); }));
    if (!id) { h.className = 'h'; h.textContent = 'Letters, digits and hyphens. Cannot be changed after creation.'; f.classList.remove('bad'); }
    else if (!/^[A-Z0-9][A-Z0-9-]{1,31}$/.test(id)) { h.className = 'h e'; h.textContent = 'Use letters, digits and hyphens only.'; f.classList.add('bad'); }
    else if (AR.khoaMa) { h.className = 'h'; h.textContent = 'The report code does not change.'; f.classList.remove('bad'); idOk = true; }
    else if (daCo.indexOf(id) >= 0) { h.className = 'h e'; h.textContent = 'Code ' + id + ' already exists. Enter a different code.'; f.classList.add('bad'); }
    else { h.className = 'h ok'; h.textContent = '✓ Available'; f.classList.remove('bad'); idOk = true; }
    var ten = $('#arName').value.trim();
    var fp = $('#arFile1').closest('.fp'), fg = $('#arFile2').closest('.fp');
    var coTep = AR.kind === 'file' ? !!(fp._file && $('#arPeriod').value) : !!(fg._file || fg._files);
    // Description is required for a code package (not for a hand-uploaded .html report: its source note
    // goes in later via the ✎ button). Turn red only once a file IS picked — red before anything is chosen is unfair.
    var oMoTa = $('#arNote'), duMoTa = true;
    if (AR.kind === 'pkg' && oMoTa) {
      duMoTa = oMoTa.value.trim().length >= 5;
      var hMoTa = $('#fNote') ? $('#fNote').querySelector('.h') : null;
      if (hMoTa) hMoTa.className = 'h' + (!duMoTa && coTep ? ' e' : '');
    }
    $('#arOk').disabled = !(idOk && ten && coTep && duMoTa);
  }

  // ── File picker ────────────────────────────────────────────────────────────
  var FP_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">'
    + '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/></svg>';
  function arCo(b) { return b < 1048576 ? Math.max(1, Math.round(b / 1024)) + ' KB' : (b / 1048576).toFixed(1) + ' MB'; }
  function arFpXoa(fp) {
    var zone = fp.querySelector('.fp-zone');
    [].forEach.call(fp.querySelectorAll('input[type=file]'), function (i) { i.value = ''; });
    fp._file = null; fp._files = null;
    fp.classList.remove('has', 'bad');
    zone.innerHTML = fp._trong;
    zone.setAttribute('for', fp.querySelector('input[type=file]').id);
  }
  function arFpHien(fp, ten, phu, dong) {
    var zone = fp.querySelector('.fp-zone');
    fp.classList.remove('bad'); fp.classList.add('has'); zone.removeAttribute('for');
    zone.innerHTML = '<span class="fp-ico">' + FP_ICON + '</span>'
      + '<span class="fp-txt"><span class="fp-name" title="' + esc(ten) + '">' + esc(ten) + '</span>'
      + '<span class="fp-hint">' + esc(phu) + '</span></span>'
      + '<button type="button" class="fp-x" data-arx="bo">Clear</button>';
    zone.querySelector('[data-arx]').onclick = dong;
    arKiem();
  }
  function arFpLoi(fp, msg) {
    fp.classList.add('bad');
    fp.querySelector('.fp-err').textContent = msg;
    fp._file = null; fp._files = null;
    arKiem();
  }
  function arNhanTep(fp, f) {
    var acc = (fp.dataset.accept || '').split(',').filter(Boolean);
    var max = Number(fp.dataset.maxMb) || 0;
    var ten = f.name.toLowerCase();
    if (acc.length && !acc.some(function (a) { return ten.slice(-a.length) === a; })) return arFpLoi(fp, 'Accepted file types: ' + acc.join(', ') + '.');
    if (max && f.size > max * 1048576) return arFpLoi(fp, 'The file is ' + arCo(f.size) + ' and exceeds the ' + max + ' MB limit.');
    fp._file = f; fp._files = null;
    arFpHien(fp, f.name, arCo(f.size), function () { arFpXoa(fp); arKiem(); });
  }
  function arNhanThuMuc(fp, ds) {
    var hop = ds.filter(function (f) { return PKG_OK.test(String(f.webkitRelativePath || f.name).split('/').slice(1).join('/')); });
    if (!hop.length) return arFpLoi(fp, 'This folder has no package files (needs spec.json, queries/, builder/).');
    fp._files = hop; fp._file = null;
    var goc = String(ds[0].webkitRelativePath || '').split('/')[0] || 'package folder';
    arFpHien(fp, goc + '/', hop.length + ' files in package' + (ds.length > hop.length ? ' · skipped ' + (ds.length - hop.length) + ' other files' : ''),
      function () { arFpXoa(fp); arKiem(); });
  }

  // ── Read the .zip right in the browser ───────────────────────────────────────
  // Node in the app image has no zip decompressor, but the browser has
  // DecompressionStream('deflate-raw') — so unpack here and upload exactly as when
  // a folder is picked. The server never needs to know about zip; no extra code there.
  function arGiaiZip(buf) {
    var dv = new DataView(buf), u8 = new Uint8Array(buf), eocd = -1;
    for (var i = u8.length - 22; i >= Math.max(0, u8.length - 66000); i--) {
      if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error('Cannot read the .zip (missing central directory).');
    var so = dv.getUint16(eocd + 10, true), p = dv.getUint32(eocd + 16, true), muc = [];
    for (var k = 0; k < so; k++) {
      if (dv.getUint32(p, true) !== 0x02014b50) throw new Error('.zip index is broken at entry ' + (k + 1) + '.');
      var pp = dv.getUint16(p + 10, true), cs = dv.getUint32(p + 20, true);
      var nl = dv.getUint16(p + 28, true), el = dv.getUint16(p + 30, true), cl = dv.getUint16(p + 32, true);
      var lho = dv.getUint32(p + 42, true);
      var ten = new TextDecoder().decode(u8.subarray(p + 46, p + 46 + nl));
      p += 46 + nl + el + cl;
      if (cs === 0xFFFFFFFF || lho === 0xFFFFFFFF) throw new Error('Zip64 is not supported. Create a standard .zip file or select the folder.');
      if (ten.slice(-1) === '/') continue;
      var n2 = dv.getUint16(lho + 26, true), e2 = dv.getUint16(lho + 28, true), d0 = lho + 30 + n2 + e2;
      muc.push({ ten: ten, pp: pp, du: u8.subarray(d0, d0 + cs) });
    }
    if (!muc.length) throw new Error('Empty .zip file.');
    // Zipping a whole folder puts every file under one root — drop that root to match package paths.
    var goc = muc[0].ten.split('/')[0];
    var chung = muc.length > 0 && muc.every(function (m) { return m.ten.indexOf(goc + '/') === 0; });
    var chon = muc.map(function (m) { return { m: m, p: chung ? m.ten.slice(goc.length + 1) : m.ten }; })
      .filter(function (x) { return PKG_OK.test(x.p); });
    if (!chon.length) throw new Error('The .zip has no package files (needs spec.json, queries/, builder/).');
    return Promise.all(chon.map(function (x) {
      return arXaNen(x.m).then(function (noiDung) { return { path: x.p, content: noiDung }; });
    }));
  }
  function arXaNen(m) {
    if (m.pp === 0) return Promise.resolve(new TextDecoder().decode(m.du));   // stored raw, not compressed
    if (m.pp !== 8) return Promise.reject(new Error('File ' + m.ten + ' in the .zip uses an unsupported compression (code ' + m.pp + ').'));
    if (!window.DecompressionStream) return Promise.reject(new Error('This browser cannot extract .zip files. Select the folder instead.'));
    return new Response(new Blob([m.du]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).text();
  }

  // ── Send: compress, hash, cut into 800 KB chunks (the app ingress rejects bodies over 1 MB) ──
  function arGuiKhuc(duong, du, bao) {
    var CH = 800 * 1024;
    return crypto.subtle.digest('SHA-256', du).then(function (h) {
      var sha = [].map.call(new Uint8Array(h), function (b) { return b.toString(16).padStart(2, '0'); }).join('');
      bao('compressing…', 8);
      return new Response(new Blob([du]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer().then(function (gzb) {
        var gz = new Uint8Array(gzb), tong = Math.max(1, Math.ceil(gz.length / CH)), i = 0;
        bao('sent 0/' + tong + ' chunks', 10);
        function tiep() {
          if (i >= tong) return null;
          var seq = i + 1;
          var q = duong + '&seq=' + seq + '&total=' + tong + (seq === tong ? '&sha256=' + sha : '');
          return fetch(q, { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: gz.subarray(i * CH, Math.min((i + 1) * CH, gz.length)) })
            .then(function (r) { return r.json().then(function (j) { if (!r.ok) throw new Error(j.error || ('HTTP ' + r.status)); return j; }); })
            .then(function (j) { i++; bao('sent ' + i + '/' + tong + ' chunks', 10 + Math.round(i / tong * 88)); return i < tong ? tiep() : j; });
        }
        return Promise.resolve(tiep());
      });
    });
  }
  function arGui() {
    var id = $('#arId').value.trim().toLowerCase(), ten = $('#arName').value.trim();
    AR.dangGui = true; $('#arOk').disabled = true;
    var bao = function (chu, pct) {
      $('#arStep').innerHTML = esc(chu) + '<div class="ar-prog"><i style="width:' + (pct || 0) + '%"></i></div>';
    };
    var xong = function (j) {
      AR.dangGui = false;
      $('#ar').classList.remove('on'); document.body.style.overflow = '';
      toast((j && j.message) || 'Added ' + id.toUpperCase() + '.');
      S.sig = ''; return load();
    };
    var hong = function (e) {
      AR.dangGui = false; $('#arOk').disabled = false;
      $('#arStep').innerHTML = '<span style="color:var(--err)">' + esc(e.message) + '</span>';
      toast('Could not add: ' + e.message, true);
    };
    if (AR.kind === 'file') {
      var f = $('#arFile1').closest('.fp')._file;
      var ky = $('#arPeriod').value;
      var daThem = false;
      bao('creating report…', 3);
      // The source note is added later via the ✎ button — at creation time people rarely know what to write.
      return post('_external', { id: id, title: ten, note: '' })
        .then(function () { daThem = true; bao('reading file…', 5); return f.arrayBuffer(); })
        .then(function (buf) { return arGuiKhuc('_upload_period?id=' + encodeURIComponent(id) + '&period=' + encodeURIComponent(ky), buf, bao); })
        .then(function (j) {
          xong(j);
        })
        .catch(function (e) {
          // If the report was created but the file upload failed, the report really exists — do not let the user think everything is lost.
          if (daThem) e = new Error(e.message + '. The report was created; upload the file again from Manage.');
          hong(e);
        });
    }
    var fg = $('#arFile2').closest('.fp');
    bao('reading package…', 3);
    return Promise.resolve()
      .then(function () {
        if (fg._files) {
          return Promise.all(fg._files.map(function (x) {
            return x.text().then(function (c) { return { path: String(x.webkitRelativePath || x.name).split('/').slice(1).join('/'), content: c }; });
          }));
        }
        return fg._file.arrayBuffer().then(arGiaiZip);
      })
      .then(function (files) {
        bao('package has ' + files.length + ' files', 6);
        var moTa = $('#arNote') ? $('#arNote').value.trim() : '';
        return arGuiKhuc('_upload_pkg?id=' + encodeURIComponent(id),
          new TextEncoder().encode(JSON.stringify({ files: files, title: ten || id, note: moTa })), bao);
      })
      .then(xong).catch(hong);
  }

  function uploadPeriod() {
    var inp = $('#upFile'), btn = $('#upBtn');
    // An empty file input does NOT mean nothing was picked: when this drawer redraws the input loses the file
    // but S.up still holds it. Order: file just picked → remembered file.
    var f = (inp && inp.files && inp.files[0]) || (S.up && S.up.id === S.cur && S.up.file) || null;
    var period = $('#upPeriod') ? $('#upPeriod').value : '';
    if (!f) return toast('Select an .html file first.', true);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(period)) return toast('Select a data period first.', true);
    // If the period already has a build, say clearly that it is about to be REPLACED. The server can overwrite as usual —
    // what was missing is that nobody asked, so users thought they had to pick another period.
    var ghiDe = $('#upGhiDe') && $('#upGhiDe').checked;
    var daCo = ((rep(S.cur) || {}).periods || []).some(function (p) { return p.date === period; });
    if (daCo && !ghiDe) {
      S.up = Object.assign({}, S.up || {}, { id: S.cur, phase: 'hong', period: period,
        msg: 'Period ' + fmtD(period) + ' already exists. Select "Overwrite existing period" or a different period.' });
      paintUp();
      return toast('Period ' + fmtD(period) + ' already exists. Select "Overwrite existing period" to replace it.', true);
    }
    if (!window.CompressionStream) return toast('This browser is not supported. Use a recent version of Chrome or Edge.', true);
    var id = S.cur, CH = 800 * 1024;
    if (btn) btn.disabled = true;
    S.uploading = true;                       // block redraws of the Manage drawer while sending
    var set = function (o) { S.up = Object.assign({ id: id, period: period, fileName: f.name, fileSize: f.size }, S.up || {}, o, { id: id, period: period }); paintUp(); };
    set({ phase: 'dang', pct: 2, msg: 'reading file…' });

    f.arrayBuffer().then(function (buf) {
      return crypto.subtle.digest('SHA-256', buf).then(function (h) {
        var sha = [].map.call(new Uint8Array(h), function (b) { return b.toString(16).padStart(2, '0'); }).join('');
        set({ phase: 'dang', pct: 8, msg: 'compressing…' });
        return new Response(new Blob([buf]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer()
          .then(function (gz) { return { sha: sha, gz: new Uint8Array(gz), raw: buf.byteLength }; });
      });
    }).then(function (x) {
      var total = Math.max(1, Math.ceil(x.gz.length / CH));
      set({ phase: 'dang', pct: 12, msg: mbOf(x.raw) + ' → compressed to ' + mbOf(x.gz.length) + ' · ' + total + ' chunks' });
      var i = 0;
      function sendNext() {
        if (i >= total) return null;
        var seq = i + 1;
        var phan = x.gz.subarray(i * CH, Math.min((i + 1) * CH, x.gz.length));
        var q = '_upload_period?id=' + encodeURIComponent(id) + '&period=' + encodeURIComponent(period)
          + '&seq=' + seq + '&total=' + total + (ghiDe ? '&overwrite=1' : '')
          + (seq === total ? '&sha256=' + x.sha : '');
        return fetch(q, { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: phan })
          // The ingress returns an HTML page while the pod restarts (new version just deployed): `r.json()`
          // throws «Unexpected token '<'» — that helps nobody. Read the text first, then
          // translate it into plain language.
          .then(function (r) { return r.text().then(function (chu) {
            var j = null; try { j = JSON.parse(chu); } catch (e) { /* not JSON */ }
            var dangLen = r.status === 502 || r.status === 503 || r.status === 504;
            if (!r.ok) throw new Error((j && j.error)
              || (dangLen ? 'The app is restarting. Wait a minute, then upload again.'
                : 'HTTP ' + r.status));
            if (!j) throw new Error('Unexpected response (HTTP ' + r.status + '). Wait a minute and try again.');
            return j;
          }); })
          .then(function (j) {
            i++;
            set({ phase: 'dang', pct: 12 + Math.round(i / total * 80), msg: 'sent ' + i + '/' + total + ' chunks' });
            return i < total ? sendNext() : j;
          });
      }
      return sendNext();
    }).then(function (j) {
      S.uploading = false;
      if (btn) btn.disabled = false;
      if (!j) return;
      set({ phase: 'xong', pct: 100, bytes: (j && j.bytes) || f.size, at: new Date().toTimeString().slice(0, 5), msg: '' });
      toast(j.message || 'File received.');
      if (inp) inp.value = '';
      S.sig = '';                              // force a fresh status fetch
      return load();
    }).catch(function (e) {
      S.uploading = false;
      if (btn) btn.disabled = false;
      set({ phase: 'hong', msg: e.message });
      toast('Upload failed: ' + e.message, true);
    });
  }

  // nhanOk/nhanNo: the button text must match what is about to happen. "OK" on every dialog
  // is the fastest way to get users to click the wrong thing. Empty nhanOk = the dialog is read/choose only.
  // Same as the server's NHAN_DUONG constant: these strings are route labels the app fills in itself,
  // not change descriptions. Only treat them as "no description" so people are prompted to write one.
  var NHAN_DUONG = ['uploaded from browser', 'uploaded via api', 'tải từ trình duyệt', 'tải qua api'];
  function coMoTa(s) {
    var t = String(s || '').trim();
    return !!t && NHAN_DUONG.indexOf(t.toLowerCase()) < 0;
  }

  // ── «Build with AI»: connect Claude, ChatGPT, Gemini or another AI to this Dixi — or copy a brief into any chat and
  // paste the answer back. The dialog lives in ai.client.js; the server side in claude-kit.js (plugin) and ai-chat.js.
  function moAI(layout) {
    confirmBox('<h3>Build with AI</h3><div id="aiHop"></div>', null, '', 'Close');
    $('#mBox').className = 'box wide';
    window.DIXI_AI.open($('#aiHop'), { reports: S.data.reports || [], isAdmin: !!S.data.me.isAdmin, layout: typeof layout === 'string' ? layout : '',
      account: moKetNoi });
  }
  /** Connecting an AI is done once, so it lives in Account → AI access, not in the dialog people open for every report. */
  function moKetNoi() {
    $('#modal').classList.remove('on'); S.mcpSetup = S.mcpCuon = true; go('account');
  }
  function confirmBox(html, onOk, nhanOk, nhanNo, onNo) {
    $('#mBox').className = 'box';   // drop the previous dialog's own class so it does not leak into this one
    $('#mBox').innerHTML = html + '<div class="actions" style="margin-top:16px;justify-content:flex-end"><button class="btn" id="mNo">' + (nhanNo || 'Cancel') + '</button>' + (nhanOk === '' ? '' : '<button class="btn primary" id="mYes">' + (nhanOk || 'OK') + '</button>') + '</div>';
    // The screen-reader label comes from the dialog's own heading.
    var tdHop = $('#mBox').querySelector('h3');
    $('#mBox').setAttribute('aria-label', tdHop ? tdHop.textContent : 'Dialog');
    $('#modal').classList.add('on');
    $('#mNo').onclick = function () { $('#modal').classList.remove('on'); if (onNo) onNo(); };
    if ($('#mYes')) $('#mYes').onclick = function () { $('#modal').classList.remove('on'); onOk(); };
  }

  /** «Numbers of each run»: one line per run, with the change since the same time the day before (or since the previous day). */
  function veSoChay(r) {
    var dau = r.id + '|' + r.builtAt, ve = function (j) {
      var box = $('#soChay'); if (!box || S.cur !== r.id) return;
      if (j.error) { box.innerHTML = '<h3>Key figures by run</h3><p class="note">' + esc(j.error) + '</p>'; return; }
      var ks = Object.keys(j.names), co = {}, nf = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 });
      j.rows.forEach(function (x) { if (!(x.key in co)) co[x.key] = x; });       // newest reading of each version
      var truoc = function (k) { var d = new Date(Date.parse(k.slice(0, 10) + 'T00:00:00Z') - 86400000).toISOString().slice(0, 10); return co[d + k.slice(10)]; };
      box.innerHTML = '<h3>Key figures by run <a class="note" style="text-transform:none;letter-spacing:0" href="_runlog?id=' + encodeURIComponent(r.id) + '&csv=1">Download .csv</a></h3>'
        + (j.rows.length ? '<div style="overflow:auto;max-height:340px"><table class="t"><thead><tr><th>Run</th>' + ks.map(function (k) { return '<th style="text-align:right">' + esc(j.names[k]) + '</th>'; }).join('') + '</tr></thead><tbody>'
          + j.rows.slice(0, 60).map(function (x) {
            var c = truoc(x.key);
            return '<tr><td><b>' + esc(fmtD(x.key)) + '</b><div class="note">read ' + esc(x.readAt.slice(11, 16)) + (x.partial ? ' · partial' : '') + (co[x.key] !== x ? ' · replaced' : '') + '</div></td>'
              + ks.map(function (k) {
                var v = x.v[k], u = c && c.v[k], d = v != null && u ? (v - u) / Math.abs(u) * 100 : null;
                return '<td style="text-align:right">' + (v == null ? '—' : esc(nf.format(v))) + (d === null ? '' : '<div class="note" title="Compared with the same run on the previous day">' + (d > 0 ? '▲ ' : d < 0 ? '▼ ' : '') + Math.abs(d).toFixed(1) + '%</div>') + '</td>';
              }).join('') + '</tr>';
          }).join('') + '</tbody></table></div>' : '<p class="note">No runs recorded.</p>');
    };
    if (S.soChay && S.soChay.dau === dau) return ve(S.soChay.j);
    fetch('_runlog?id=' + encodeURIComponent(r.id)).then(function (x) { return x.json(); }).then(function (j) { S.soChay = { dau: dau, j: j }; ve(j); }).catch(function (e) { ve({ error: e.message }); });
  }
  function dongHop() { $('#modal').classList.remove('on'); }
  function dsDoc(ds) {
    return '<table class="t ky-doc"><tbody>' + ds.map(function (q) {
      return '<tr><td><code>' + esc(q.label) + '</code></td><td>' + esc(q.reads) + '</td></tr>'; }).join('') + '</tbody></table>';
  }
  /** Refresh a report: «the latest numbers» or «a past date». Before anything runs it says which dates will be read and
   *  which period will be replaced (GET _refresh_plan — the server decides, this only shows it). */
  function moRefresh(id) {
    var r = rep(id) || {}, plan = null, luot = 0;
    $('#mBox').className = 'box';
    $('#mBox').setAttribute('aria-label', 'Refresh data');
    $('#mBox').innerHTML = '<h3>Refresh ' + esc(r.title || id) + '</h3>'
      + '<label class="check"><input type="radio" name="kyRf" value="" checked> <span>Latest data</span></label>'
      + '<label class="check"><input type="radio" name="kyRf" value="1"> <span>One past date</span>'
      + '<input type="date" class="btn" id="rfNgay" max="' + esc(S.data.env.today) + '" aria-label="Last day of the data" disabled></label>'
      + '<label class="check" style="flex-wrap:wrap"><input type="radio" name="kyRf" value="n"> <span>Multiple past dates</span>'
      + '<input type="date" class="btn" id="rfTu" max="' + esc(S.data.env.today) + '" aria-label="First date" disabled> <span>→</span> <input type="date" class="btn" id="rfDen" max="' + esc(S.data.env.today) + '" aria-label="Last date" disabled></label>'
      + '<div id="rfTin" aria-live="polite"></div>'
      + '<div class="actions" style="margin-top:16px;justify-content:flex-end"><button class="btn" id="rfNo">Cancel</button><button class="btn primary" id="rfYes" disabled>Refresh</button></div>';
    $('#modal').classList.add('on');
    var kieu = function () { return $('#mBox').querySelector('[name=kyRf]:checked').value; };
    var cu = function () { return kieu() === '1'; };
    var xet = function () {
      var l = $('#rfLyDo');
      $('#rfYes').disabled = !plan || !plan.allowed || (!!l && l.value.trim().length < 3);
    };
    var hoi = function () {
      var ngay = cu() ? $('#rfNgay').value : '', n = ++luot;
      plan = null; $('#rfNgay').disabled = !cu(); $('#rfTu').disabled = $('#rfDen').disabled = kieu() !== 'n'; xet();
      if (kieu() === 'n') return hoiNhieu(n);
      if (cu() && !ngay) { $('#rfTin').innerHTML = '<p class="note">Select the last day of the data. The first day is determined by the report.</p>'; return; }
      $('#rfTin').innerHTML = '<p class="note">Checking…</p>';
      fetch('_refresh_plan?id=' + encodeURIComponent(id) + (ngay ? '&date=' + ngay : '')).then(function (x) { return x.json(); }).then(function (j) {
        if (n !== luot || !$('#rfTin')) return;
        if (j.error) { $('#rfTin').innerHTML = '<div class="callout">' + esc(j.error) + '</div>'; return; }
        plan = j;
        var h = '';
        if (!j.allowed) h = '<div class="callout">' + esc(j.why) + '</div>';
        else {
          if (j.reads) h += '<p class="note">Data to read</p>' + dsDoc(j.reads);
          if (j.warning) h += '<div class="callout">' + esc(j.warning) + '</div>';
          if (j.replaces) h += '<p class="note"><span>Replaces period</span> <b>' + esc(fmtD(j.replaces.period)) + '</b>, <span>refreshed</span> ' + esc(clock(j.replaces.builtAt)) + ' ' + esc(fmtDM(vnISO(j.replaces.builtAt).slice(0, 10))) + '.</p>';
          else h += '<p class="note"><span>Adds period</span> <b>' + esc(fmtD(j.period)) + '</b>.</p>';
          if ((j.others || []).length) h += '<p class="note"><span>Scheduled versions of that day are not affected:</span> ' + esc(j.others.join(', ')) + '.</p>';
          if (j.past && j.replaces) h += '<p class="note">The replaced version is retained for 30 days.</p><div class="field"><label for="rfLyDo">Reason for replacement</label><input id="rfLyDo" maxlength="200" placeholder="e.g. returns for that day were corrected in the source"></div>';
        }
        $('#rfTin').innerHTML = h;
        if ($('#rfLyDo')) $('#rfLyDo').oninput = xet;
        xet();
      }).catch(function (e) { if (n === luot && $('#rfTin')) $('#rfTin').innerHTML = '<div class="callout">' + esc(e.message) + '</div>'; });
    };
    /** Many dates: say how many will run, what is skipped and how long it takes. */
    var hoiNhieu = function (n) {
      var tu = $('#rfTu').value, den = $('#rfDen').value, thay = $('#rfThay') ? $('#rfThay').checked : false, lyDo = $('#rfLyDo') ? $('#rfLyDo').value : '';
      if (!tu || !den) { $('#rfTin').innerHTML = '<p class="note">Each day in the range is refreshed separately, newest first.</p>'; return; }
      fetch('_backfill?id=' + encodeURIComponent(id) + '&from=' + tu + '&to=' + den + (thay ? '&replace=1' : '')).then(function (x) { return x.json(); }).then(function (j) {
        if (n !== luot || !$('#rfTin')) return;
        plan = { allowed: !!j.allowed, nhieu: { from: tu, to: den } };
        var h = '', so = function (k, chu) { return (j[k] || []).length ? '<p class="note"><span>' + chu + '</span> <b>' + j[k].length + '</b></p>' : ''; };
        if (j.allowed) h += '<p>' + (j.dates.length === 1 ? '1 date' : j.dates.length + ' dates') + ' will be refreshed. Estimated time: ' + (j.seconds < 90 ? j.seconds + ' s' : Math.round(j.seconds / 60) + ' min') + '.</p>';
        else h += '<div class="callout">' + esc(j.error || j.why) + '</div>';
        h += (thay ? '' : so('existing', 'Skipped, already available:')) + so('locked', 'Skipped, locked:') + so('dropped', 'Skipped, outside the ' + j.keeps + '-day retention:');
        if ((j.existing || []).length) h += '<label class="check"><input type="checkbox" id="rfThay"' + (thay ? ' checked' : '') + '> <span>Also replace existing versions (retained for 30 days)</span></label>';
        if (thay && j.allowed) h += '<div class="field"><label for="rfLyDo">Reason for replacement</label><input id="rfLyDo" maxlength="200" value="' + esc(lyDo) + '" placeholder="e.g. returns for that day were corrected in the source"></div>';
        $('#rfTin').innerHTML = h;
        if ($('#rfThay')) $('#rfThay').onchange = hoi;
        if ($('#rfLyDo')) $('#rfLyDo').oninput = xet;
        xet();
      }).catch(function (e) { if (n === luot && $('#rfTin')) $('#rfTin').innerHTML = '<div class="callout">' + esc(e.message) + '</div>'; });
    };
    Array.prototype.forEach.call($('#mBox').querySelectorAll('[name=kyRf]'), function (x) { x.onchange = hoi; });
    $('#rfNgay').onchange = $('#rfTu').onchange = $('#rfDen').onchange = hoi;
    $('#rfNo').onclick = dongHop;
    $('#rfYes').onclick = function () {
      if (plan.nhieu) {
        var bn = { id: id, from: plan.nhieu.from, to: plan.nhieu.to, replace: !!($('#rfThay') && $('#rfThay').checked), reason: $('#rfLyDo') ? $('#rfLyDo').value.trim() : '' };
        dongHop();
        return post('_backfill', bn).then(function (j) { toast(j.message); S.sig = ''; return load(); }).catch(function (err) { toast(err.message, true); });
      }
      var b = { run_date: plan.past ? plan.period : '', overwrite: true, reason: $('#rfLyDo') ? $('#rfLyDo').value.trim() : '' };
      dongHop();
      post('_rebuild?id=' + encodeURIComponent(id), b)
        .then(function (j) { toast(j.message || 'Refresh queued.'); return load(); })
        .catch(function (err) { toast(err.message, true); });
    };
    hoi();
  }
  /** Publish a package. For a report that reads a connection, the person first sees which dates it covers — in words, with
   *  today as the example — and ticks that this is right, the first time and whenever the rule changes. */
  /** The warning of a package that opens rows limited today, with the tick only an owner gets. */
  function canhBaoRls(j) {
    if (!j.rls) return '';
    return '<div class="callout loi"><b>' + (j.rls.off ? 'Row-level security will be turned off' : 'More rows will be visible to everyone') + '</b><p style="margin:6px 0 0">' + esc(j.rls.text) + '</p>'
      + '<p style="margin:6px 0 0">If this is not intended, cancel and ask the package author to keep the "rls" block.</p></div>'
      + (j.mayOpen ? '<label class="check"><input type="checkbox" id="pbRls"> <b>I confirm that everyone who can open this report may see these rows</b></label>'
        : '<p class="note">Only the report owner can allow this.</p>');
  }
  /** What a package changed, in words (reportmodel.diff). */
  function doiGi(ds) {
    var c = function (x) { return '<code translate="no">' + esc(x) + '</code>'; }, b = function (x) { return '<b>' + esc(x) + '</b>'; }, tu = function (d) { return '<br><span class="note">from</span> ' + c(d.from || '(none)') + '<br><span class="note">to</span> ' + c(d.to || '(none)'); };
    var T = { 'metric-added': function (d) { return 'New metric ' + b(d.name) + ': ' + c(d.to); }, 'metric-removed': function (d) { return 'Metric removed: ' + b(d.name); }, formula: function (d) { return 'Formula of ' + b(d.name) + tu(d); },
      renamed: function (d) { return 'Renamed: ' + b(d.from) + ' is now ' + b(d.to); }, meaning: function (d) { return 'Definition of ' + b(d.name) + ' changed'; }, scope: function (d) { return 'Data included in the report' + tu(d); },
      source: function (d) { return 'Calculation of ' + b(d.name) + ' changed in query ' + c(d.query) + tu(d); }, rows: function (d) { return 'Row filter of query ' + c(d.name) + ' changed' + tu(d); }, 'column-added': function (d) { return 'New column ' + c(d.name) + ' in query ' + c(d.query); }, 'column-removed': function (d) { return 'Column ' + c(d.name) + ' removed from query ' + c(d.query); },
      tables: function (d) { return 'Tables read by query ' + c(d.name) + ' changed' + tu(d); }, joins: function (d) { return 'Table joins of query ' + c(d.name) + ' changed'; }, grain: function (d) { return 'Meaning of one row in query ' + c(d.name) + ' changed' + tu(d); },
      'query-added': function (d) { return 'New query ' + c(d.name); }, 'query-removed': function (d) { return 'Query ' + c(d.name) + ' removed'; }, sql: function (d) { return 'SQL of query ' + c(d.name) + ' changed'; }, period: function () { return 'Dates covered by the report changed'; }, page: function () { return 'Only the page changed. The calculations are unchanged.'; } };
    return '<ul class="ky-doi" style="margin:8px 0 0;padding-left:18px">' + ds.slice(0, 40).map(function (d) { return '<li style="margin:6px 0;overflow-wrap:anywhere">' + (T[d.kind] ? T[d.kind](d) : esc(d.kind)) + '</li>'; }).join('') + '</ul>' + (ds.length > 40 ? '<p class="note">and ' + (ds.length - 40) + ' more</p>' : '');
  }
  function moPublish(id) {
    var lay = function (u) { return fetch(u + '?id=' + encodeURIComponent(id)).then(function (x) { return x.ok ? x.json() : {}; }).catch(function () { return {}; }); };
    // Join keys are usually answered while the preview is being looked at; a first answer can take some seconds.
    var cham = setTimeout(function () { toast('Checking table joins…'); }, 700);
    return Promise.all([lay('_publish_plan'), lay('_reportsources/publish')]).then(function (hai) {
      clearTimeout(cham);
      var j = hai[0], lap = hai[1].joins || [];
      var t = j.summary, h = '<h3>Publish ' + esc(ma(id)) + '?</h3><p class="note">The preview becomes the published report.</p>' + canhBaoRls(j);
      if (t) {
        h += '<table class="t ky-doc"><tbody><tr><td>Data per run</td><td>' + esc(t.reads) + '</td></tr>'
          + '<tr><td>Past dates</td><td>' + esc(t.pastDates) + '</td></tr>'
          + (t.compare ? '<tr><td>Compared with</td><td>' + esc(t.compare) + '</td></tr>' : '')
          + (j.preview ? '<tr><td>This preview</td><td>' + esc(j.preview) + '</td></tr>' : '') + '</tbody></table>'
          + '<p class="note">Example: run at the current time</p>' + dsDoc(t.example.queries);
        if (j.isNew && t.suggest && t.suggest.times) h += '<label class="check"><input type="checkbox" id="pbLich" checked> <span>' + (t.suggest.on === 'monthly' ? 'Refresh on the 1st of every month at' : 'Refresh every day at') + '</span> ' + esc(t.suggest.times.join(', '))
          + (t.suggest.times.length > 1 ? ' <span class="note">' + (t.suggest.keep === 'day' ? '(the last run replaces earlier runs)' : '(every run is retained)') + '</span>' : '') + '</label>';
      }
      (j.warnings || []).forEach(function (w) { h += '<div class="callout">' + esc(w) + '</div>'; });
      var K = hai[1], lech = (K.metrics || []).filter(function (x) { return x.block; }), nhac = (K.metrics || []).filter(function (x) { return !x.block && x.state !== 'variant'; });
      if ((K.changes || []).length) h += '<details class="callout"><summary><b>' + (K.changes.length === 1 ? '1 change' : K.changes.length + ' changes') + '</b></summary>' + doiGi(K.changes) + '</details>';
      (K.checks || []).forEach(function (c) { h += '<div class="callout"><b>' + esc(c.title) + '</b>' + (c.detail ? '<p style="margin:6px 0 0">' + esc(c.detail) + '</p>' : '') + '</div>'; });
      if (K.sql && K.described === false) h += '<p class="note">The metrics of this report have no definitions for viewers to consult. The Data tab provides a request for an AI assistant to add them.</p>';
      nhac.forEach(function (c) { h += '<p class="note">' + esc(c.text) + '</p>'; });
      if (lech.length) h += '<div class="callout loi"><b>Different from the catalog</b>' + lech.map(function (c) { return '<p style="margin:6px 0 0">' + esc(c.text) + (c.why.length ? ' <span class="note">' + esc(c.why.join(' ')) + '</span>' : '') + '</p>'; }).join('') + '</div>'
        + (K.mayOverride ? '<div class="field"><label for="pbLyDo">Reason for publishing</label><input class="btn" style="width:100%;box-sizing:border-box;cursor:text" id="pbLyDo" maxlength="300" placeholder="At least 5 characters. Recorded in Catalog → Review."></div>' : '<p class="note">Update the report or contact an admin.</p>');
      if ((K.personal || []).length) h += '<div class="callout"><b>Possible personal data: ' + K.personal.map(function (c) { return '<span translate="no">' + esc(c) + '</span>'; }).join(', ') + '</b><p style="margin:6px 0 0">Everyone who opens the report or receives the file can read these columns.</p></div><label class="check"><input type="checkbox" id="pbCaNhan"> <b>I confirm that they may see these columns</b></label>';
      if (lap.length) h += '<div class="callout"><b>Some rows may be counted more than once</b>' + lap.map(function (k) {
        return '<p style="margin:6px 0 0"><b translate="no">' + esc(k.key) + '</b> has duplicate values in <b translate="no">' + esc(k.one) + '</b>'
          + (k.examples.length ? ' (for example ' + esc(k.examples.join(', ')) + ')' : '') + '. Each duplicate counts the matching rows of <b translate="no">' + esc(k.many) + '</b> again.</p>'; }).join('') + '</div>'
        + '<label class="check"><input type="checkbox" id="pbLap"> <b>I have checked the figures and confirm that this is intended</b></label>';
      if (j.needConfirm) h += '<label class="check"><input type="checkbox" id="pbOk"> <b>I confirm that this report should cover these dates</b></label>';
      var b = { id: id };
      confirmBox(h, function () {
        b.periodOk = !!j.needConfirm;
        b.joinsOk = lap.length > 0;
        b.rlsOk = !!j.rls;
        b.personalOk = (K.personal || []).length > 0;
        post('_pkg_activate', b)
          .then(function (k) { toast(k.message || 'Published.'); if (window.DIXI_RLS) window.DIXI_RLS.reset(id); closeDrawer(); S.sig = ''; return load(); })
          .catch(function (err) { toast(err.message, true); });
      }, 'Publish');
      if ($('#pbLich')) { b.useSuggested = true; $('#pbLich').onchange = function () { b.useSuggested = this.checked; }; }
      var oLy = $('#pbLyDo'); if (oLy) oLy.oninput = function () { b.metricsReason = oLy.value; du(); };
      var tich = ['#pbRls', '#pbOk', '#pbLap', '#pbCaNhan'].map(function (k) { return $(k); }).filter(Boolean);       // every tick is needed
      var du = function () { $('#mYes').disabled = (!!j.rls && !j.mayOpen) || (lech.length > 0 && !(oLy && oLy.value.trim().length >= 5)) || tich.some(function (o) { return !o.checked; }); };
      if (tich.length || j.rls || lech.length) { du(); tich.forEach(function (o) { o.onchange = du; }); }
    });
  }

  document.addEventListener('focusout', function (e) {
    if (e.target && e.target.hasAttribute && e.target.hasAttribute('data-qden')) {
      setTimeout(function () { if (moDenDangMo() && !(document.activeElement && document.activeElement.hasAttribute('data-qden'))) { S.qDenMo = null; renderQuyen(); } }, 150);
    }
  });
  // Count while typing, not on blur — results show right after pasting.
  document.addEventListener('input', function (e) {
    if (!e.target || !e.target.id) return;
    if (e.target.id === 'nEmails') veDemEmail();
    if (e.target.id === 'pplQ') { S.pplQ = e.target.value; vePeople(); }
    if (e.target.id === 'nDuoi') veKhopQuyTac();
  });
  document.addEventListener('click', function (e) {
    var t = e.target;
    // Phone/tablet: while the side menu is open, a tap outside it only closes the menu — it must not
    // also press the button that happens to sit under the dimmed overlay.
    if ($('#nav').classList.contains('on') && !t.closest('#nav') && !t.closest('#burger')) {
      $('#nav').classList.remove('on'); e.preventDefault(); return;
    }
    // The per-row "…" menu and the account menu: opening one closes the other.
    var moreBtn = t.closest('[data-more]');
    var dangMo = moreBtn ? $('#mm-' + moreBtn.dataset.more) : null;
    $$('.more-menu').forEach(function (m) { if (m !== dangMo) m.classList.remove('on'); });
    if (!t.closest('#meMenu') && t.id !== 'avatar' && $('#meMenu')) $('#meMenu').classList.remove('on');
    if (moreBtn) { if (dangMo) dangMo.classList.toggle('on'); return; }
    if (t.id === 'avatar' || t.closest('#avatar')) { $('#meMenu').classList.toggle('on'); return; }

    var nav = t.closest('[data-go]');
    if (nav) { if (nav.closest('#modal')) $('#modal').classList.remove('on'); if (nav.closest('#drawer')) closeDrawer(); if (nav.dataset.lock) S.lock = nav.dataset.lock; return go(nav.dataset.go); }
    if (t.id === 'burger') return $('#nav').classList.toggle('on');
    if (t.id === 'usageReload') return renderUsage();
    if (t.id === 'stHide') { try { localStorage.setItem('dixi-start-hidden', '1'); } catch (x) {} return renderStart(); }
    if (t.id === 'stAi') return moAI();
    var stOpen = t.closest('[data-stopen]');
    if (stOpen) return openDrawer(stOpen.dataset.stopen, stOpen.dataset.sttab);
    if (t.id === 'stSamples') {
      t.disabled = true; t.textContent = 'Loading…';
      return post('_samples/install', {}).then(function (j) { toast(j.message); S.sig = ''; return load(); })
        .catch(function (e) { toast(e.message, true); t.disabled = false; t.textContent = 'Load samples'; });
    }
    var xl = t.closest('[data-xlsx]');
    if (xl) {
      xl.disabled = true; var cu = xl.textContent; xl.textContent = 'Preparing…';
      return fetch('_export/xlsx?id=' + encodeURIComponent(xl.dataset.xlsx) + (xl.dataset.xperiod ? '&period=' + encodeURIComponent(xl.dataset.xperiod) : '')).then(function (r) {
        if (!r.ok) return r.json().then(function (j) { throw new Error(j.error || ('HTTP ' + r.status)); });
        var cd = r.headers.get('content-disposition') || '', m = /filename\*=UTF-8''([^;]+)/.exec(cd);
        return r.blob().then(function (b) {
          var a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = m ? decodeURIComponent(m[1]) : 'report.xlsx';
          document.body.appendChild(a); a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
        });
      }).catch(function (e) { toast(e.message, true); }).then(function () { xl.disabled = false; xl.textContent = cu; });
    }
    if (t.id === 'upSeen') { try { localStorage.setItem('dixi-update-seen', (S.data.env.update || {}).version || ''); } catch (x) {} return canhBaoGiayPhep(); }
    if (t.id === 'aiOpen') return moAI();
    if (t.dataset && t.dataset.aicopy) {
      var src = $('#' + t.dataset.aicopy); if (!src) return;
      var txt = src.value;
      (navigator.clipboard ? navigator.clipboard.writeText(txt) : Promise.reject()).then(function () { toast('Copied.'); if (t.textContent !== 'Copied') { var nhanCu = t.textContent; t.textContent = 'Copied'; setTimeout(function () { t.textContent = nhanCu; }, 1500); } },
        function () { window.prompt('Copy this text:', txt); });
      return;
    }
    if (t.id === 'bkRun') {
      t.disabled = true; t.textContent = 'Running…';
      fetch('_backup/run', { method: 'POST' }).then(function (r) { return r.json(); }).then(function (d) {
        toast(d.error ? 'Backup failed: ' + d.error : 'Backup saved: ' + d.file, !!d.error); veBackup();
      }).catch(function (e) { toast('Backup failed: ' + e.message, true); veBackup(); });
      return;
    }
    if (t.dataset && t.dataset.checkas) {
      var em = t.dataset.checkas; go('acl');
      setTimeout(function () { if ($('#nhuIn')) { $('#nhuIn').value = em; if ($('#nhuXem')) $('#nhuXem').click(); } }, 50);
      return;
    }
    var pplRow = t.closest('[data-pplmo]');
    if (pplRow && !t.closest('button,a,input,select')) return moNguoi(pplRow.dataset.pplmo);
    var thuHoi = t.closest('[data-pplthuhoi]');
    if (thuHoi) {
      var emR = thuHoi.dataset.pplthuhoi;
      var pR = (S.people.people || []).filter(function (x) { return x.email === emR; })[0] || {};
      var lg = pR.listGroups || [];
      return confirmBox('<h3>Revoke access for ' + esc(emR) + '?</h3>'
        + '<p class="note">' + (pR.direct ? 'Removes direct access to ' + pR.direct + ' report' + (pR.direct === 1 ? '' : 's') + '.' : 'This person has no direct access to remove.')
        + ' Access to reports where this person is the only owner is kept until another owner is assigned.</p>'
        + (lg.length ? '<p class="note" style="margin-bottom:4px">Also remove this person from these groups:</p>'
          + lg.map(function (g) { return '<label class="check"><input type="checkbox" data-pplnhom="' + esc(g.id) + '" checked> ' + esc(g.ten) + '</label>'; }).join('<br>') : '')
        + (pR.groups && pR.groups.length > lg.length ? '<p class="note">Groups defined by an email domain cannot be changed here. This person keeps that access while the email address is active.</p>' : ''),
        function () {
          var nhomBo = $$('[data-pplnhom]').filter(function (c) { return c.checked; }).map(function (c) { return c.dataset.pplnhom; });
          post('_people_revoke', { email: emR, groups: nhomBo })
            .then(function (j) { toast(j.message); S.pplCt = ''; S.sig = ''; return load(); })
            .then(function () { renderPeople(); if (S.pplMo === emR) { S.pplMo = null; moNguoi(emR); } })
            .catch(function (err) { toast(err.message, true); });
        }, 'Revoke access');
    }
    if (t.dataset && t.dataset.umuc) { S.usageMuc = t.dataset.umuc; return renderUsage(); }
    var ua = t.closest && t.closest('[data-uact]');
    if (ua) return openDrawer(ua.dataset.uact, 'act');
    if (t.dataset && t.dataset.ud) { S.usageDays = +t.dataset.ud; return renderUsage(); }
    var ur = t.closest && t.closest('[data-ur]');
    if (ur) { var det = document.querySelector('[data-urd="' + ur.dataset.ur + '"]'); if (det) det.hidden = !det.hidden; return; }
    if (t.id === 'accSave') return luuAccount();
    if (t.dataset && t.dataset.bcopy) {
      var url = new URL('a/' + encodeURIComponent(t.dataset.bcopy), location.href).href;
      var xong = function () { toast('Link copied: ' + url); };
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(url).then(xong, function () { prompt('Copy this link:', url); });
      else prompt('Copy this link:', url);
      return;
    }
    if (t.id === 'lichReload') { S.sig = ''; return load(); }
    var lsua = t.closest('[data-lichsua]');
    if (lsua) { openDrawer(lsua.dataset.lichsua); return setTimeout(function () { selTab('sched'); }, 0); }
    if (t.id === 'schDateAdd') {
      var vNew = ($('#schDateNew') || {}).value || '';
      if (!/^\d{4}-\d{2}-\d{2}$/.test(vNew)) return toast('Select a date first.', true);
      if (vNew < homNayISO()) return toast('This date is in the past.', true);
      var cu = $$('#schDateList [data-date]').map(function (x) { return x.dataset.date; });
      if (cu.indexOf(vNew) >= 0) return toast('This date is already in the list.', true);
      $('#schDateList').innerHTML = chipNgay(cu.concat([vNew]));
      $('#schDateNew').value = '';
      return;
    }
    if (t.closest('[data-schdatedel]')) {
      var chip = t.closest('[data-date]');
      if (chip) chip.remove();
      if (!$$('#schDateList [data-date]').length) $('#schDateList').innerHTML = chipNgay([]);
      return;
    }
    var gt = t.closest('[data-giothem],[data-giobot]');
    if (gt) {
      var gk = gt.dataset.giothem || gt.dataset.giobot;
      if (gt.dataset.giobot) gt.parentNode.remove();
      var gs = $$('#sch' + gk + 'Times input[data-gio]').map(function (i) { return i.value; });
      if (gt.dataset.giothem) {                                   // suggest a time five hours after the last one
        var sau = gs.length ? gs[gs.length - 1] : '';
        gs.push(sau && Number(sau.slice(0, 2)) < 19 ? ('0' + (Number(sau.slice(0, 2)) + 5)).slice(-2) + sau.slice(2) : '');
      }
      $('#sch' + gk + 'Times').innerHTML = oNhapGio(gk, gs);
      xetKeep();
      return;
    }
    if (t.id === 'schSave' || t.id === 'schPause') {
      var dows = $$('#schWeekly input[data-dow]').filter(function (i) { return i.checked; })
        .map(function (i) { return Number(i.dataset.dow); });
      // Split on anything that is not a digit, so "1, 15", "1 15" or "1;15" all work.
      var doms = ($('#schDoms') ? $('#schDoms').value : '').split(/[^0-9]+/)
        .map(Number).filter(function (n) { return n >= 1 && n <= 31; });
      var tat = t.id === 'schPause';
      var body = {
        id: S.cur,
        daily: { enabled: !tat && $('#schDailyEn').checked, times: docGio('Daily') },
        weekly: { enabled: !tat && $('#schWeeklyEn').checked, times: docGio('Weekly'), dows: dows },
        monthly: { enabled: !tat && $('#schMonthlyEn').checked, times: docGio('Monthly'), doms: doms },
        dates: {
          enabled: !tat && $('#schDatesEn').checked, times: docGio('Dates'),
          list: $$('#schDateList [data-date]').map(function (x) { return x.dataset.date; }),
        },
      };
      // Block it here rather than letting the server silently keep the old schedule: a user who leaves it
      // empty thinks it was saved, and the report keeps running on the old schedule without anyone knowing.
      if (body.weekly.enabled && !dows.length) return toast('Weekly is on but no weekday is selected.', true);
      if (body.monthly.enabled && !doms.length) return toast('Monthly is on but no day is entered, e.g. 1, 15.', true);
      if (body.dates.enabled && !body.dates.list.filter(function (x) { return x >= homNayISO(); }).length) {
        return toast('Specific dates is on but no upcoming date is added.', true);
      }
      var trong = ['daily', 'weekly', 'monthly', 'dates'].filter(function (k) { return body[k].enabled && !body[k].times.length; })[0];
      if (trong) return toast('Set at least one run time for the ' + trong + ' schedule.', true);
      if (!$('#schKeep').hidden) body.keep = $('#schKeep input:checked').value;
      return post('_schedule', body).then(function (j) {
        toast(j.enabled
          ? 'Schedule saved: ' + moTaLich(j)
          : 'Schedule paused.');
        return load();
      }).catch(function (err) { toast(err.message, true); });
    }
    var segb = t.closest('#aclSeg button');
    if (segb) {
      $$('#aclSeg button').forEach(function (b) { b.setAttribute('aria-pressed', b === segb ? 'true' : 'false'); });
      $('#aclReports').style.display = segb.dataset.s === 'reports' ? '' : 'none';
      $('#aclGroups').style.display = segb.dataset.s === 'groups' ? '' : 'none';
      return;
    }
    var fix = t.closest('[data-aclfix]');
    if (fix) return openDrawer(fix.dataset.aclfix, 'acl');
    var upnew = t.closest('[data-upnew]');
    if (upnew) return openDrawer(upnew.dataset.upnew, 'data');   // open straight at the new-build upload
    var racve = t.closest('[data-racve]');
    if (racve) return khoiPhuc(racve.dataset.racve);
    var racxoa = t.closest('[data-racxoa]');
    if (racxoa) {
      var xr = (S.data.trash || []).filter(function (x) { return x.id === racxoa.dataset.racxoa; })[0] || {};
      // Deleting for good cannot be undone: type the name to confirm.
      confirmBox('<h3>Permanently delete ' + esc(xr.title || '') + '?</h3>'
        + '<p class="note">This cannot be undone. Enter the report name to confirm.</p>'
        + '<div class="field"><input id="racXacNhan" autocomplete="off" placeholder="' + esc(xr.title || '') + '"></div>', function () {
        if (String(($('#racXacNhan') || {}).value || '').trim() !== String(xr.title || '').trim()) return toast('The name does not match. Nothing was deleted.', true);
        post('_trash', { id: xr.id, action: 'purge' })
          .then(function (j) { toast(j.message); S.sig = ''; return load(); })
          .then(function () { renderTrash(); })
          .catch(function (err) { toast(err.message, true); });
      }, 'Delete permanently');
      return;
    }
    var delrep = t.closest('[data-delreport]');
    if (delrep) {
      var rid2 = delrep.dataset.delreport;
      var rr2 = rep(rid2) || {};
      return confirmBox('<h3>Delete ' + esc(rr2.title || rid2) + '?</h3>'
        + '<p class="note">The report is moved to Trash and can be restored for 30 days.</p>', function () {
        post('_external', { id: rid2, remove: true })
          .then(function (j) {
            closeDrawer(true); S.sig = '';
            toastHoanTac('Deleted ' + (rr2.title || rid2) + '.', 'Undo', function () { khoiPhuc(rid2); });
            return load();
          })
          .catch(function (err) { toast(err.message, true); });
      }, 'Move to Trash');
    }
    var refr = t.closest('[data-refresh]');
    if (refr) {
      return moRefresh(refr.dataset.refresh);
    }
    var man = t.closest('[data-manage]');
    var xemSo = t.closest('[data-look]'); if (xemSo) return openDrawer(xemSo.dataset.look, 'model');
    if (man) return openDrawer(man.dataset.manage);
    // Click anywhere on a report row (not on its buttons, links or period picker) = open Manage.
    var dongBC = t.closest('.row[data-row]');
    if (dongBC && !t.closest('button,a,select,input,label,.more-menu')) return openDrawer(dongBC.dataset.row);
    if (t.closest('[data-close]') || t.id === 'scrim') return closeDrawer();
    var tab = t.closest('.tab');
    if (tab) return selTab(tab.dataset.tab);

    var stopb = t.closest('[data-stop]');
    if (stopb) {
      var sid = stopb.dataset.stop, sky = stopb.dataset.stopky;
      var srep = rep(sid) || {};
      return confirmBox('<h3>Stop run: ' + esc(srep.title || sid) + ' ' + esc(fmtDM(sky)) + '?</h3>'
        + '<p class="note">The published report and existing periods are not affected.</p>',
        function () {
          post('_stop', { id: sid, ky: sky })
            .then(function (j) {
              toast(j.ket === 'bo-hang-doi' ? 'Removed period ' + fmtDM(sky) + ' from the queue.'
                : 'Stopped the run for period ' + fmtDM(sky) + '.');
              return load();
            })
            .catch(function (err) { toast(err.message, true); });
        }, 'Stop run');
    }

    var kk = t.closest('[data-khoaky]');
    if (kk) {
      var khoaGui = function (ghi) {
        post('_period_lock', { id: S.cur, period: kk.dataset.khoaky, lock: !!kk.dataset.khoa, note: ghi })
          .then(function (j) { toast(j.message); S.sig = ''; return load(); }).catch(function (err) { toast(err.message, true); });
      };
      if (!kk.dataset.khoa) return khoaGui('');
      return confirmBox('<h3>Lock period ' + esc(fmtD(kk.dataset.khoaky)) + '?</h3><p class="note">For reported figures that must not change. Refreshes, schedules and cleanup do not affect this version until it is unlocked.</p>'
        + '<div class="field"><label for="khoaGhi">Note (optional)</label><input id="khoaGhi" maxlength="120" placeholder="e.g. month-end close, sent to the board"></div>',
        function () { khoaGui($('#khoaGhi').value.trim()); }, 'Lock');
    }
    if (t.closest('[data-bfdung]')) return post('_backfill', { id: S.cur, stop: true }).then(function (j) { toast(j.message); S.sig = ''; return load(); }).catch(function (err) { toast(err.message, true); });
    var kpk = t.closest('[data-khoiphucky]');
    if (kpk) return post('_period_restore', { id: S.cur, name: kpk.dataset.khoiphucky })
      .then(function (j) { toast(j.message); S.sig = ''; return load(); }).catch(function (err) { toast(err.message, true); });
    var setper = t.closest('[data-setper]');
    if (setper) {
      return post('_period_activate', { id: S.cur, period: setper.dataset.setper })
        .then(function (j) { toast('Period ' + j.active + ' is now published.'); return load(); })
        .catch(function (err) { toast(err.message, true); });
    }
    var delper = t.closest('[data-delper]');
    if (delper) {
      var d0 = delper.dataset.delper;
      return confirmBox('<h3>Delete period ' + esc(d0) + '?</h3><p class="note">To recreate it, refresh the period again.</p>', function () {
        post('_period_delete', { id: S.cur, period: d0 })
          .then(function () { toast('Deleted period ' + d0 + '.'); return load(); })
          .catch(function (err) { toast(err.message, true); });
      });
    }
    var actver = t.closest('[data-actver]');
    if (actver) {
      var v0 = actver.dataset.actver;
      var idv = S.cur;
      return fetch('_version_plan?id=' + encodeURIComponent(idv) + '&v=' + encodeURIComponent(v0)).then(function (x) { return x.ok ? x.json() : {}; }).catch(function () { return {}; }).then(function (j) {
        confirmBox('<h3>Use package ' + esc(v0) + '?</h3><p class="note">The package is used from the next refresh. The published report does not change until then'
          + (j.rls && j.rls.off ? ', but its rows become visible to everyone immediately' : '') + '.</p>' + canhBaoRls(j), function () {
          post('_version_activate', { id: idv, v: v0, rlsOk: !!j.rls })
            .then(function (k) { toast('Now using ' + k.active + '. ' + (k.hint || '')); if (window.DIXI_RLS) window.DIXI_RLS.reset(idv); return load(); })
            .catch(function (err) { toast(err.message, true); });
        });
        if (j.rls) { $('#mYes').disabled = true; if ($('#pbRls')) $('#pbRls').onchange = function () { $('#mYes').disabled = !this.checked; }; }
      });
    }
    var qbo = t.closest('[data-qbo]');
    if (qbo) { S.ds.splice(Number(qbo.dataset.qbo), 1); S.qDenMo = null; renderQuyen(); return luuQuyen(); }
    var qdm = t.closest('[data-qdenmo]');
    if (qdm) { S.qDenMo = Number(qdm.dataset.qdenmo); return renderQuyen(); }
    if (t.id === 'chuDoi') {
      // Change owner = add (or pick) the new person with the «Report owner» role.
      if ($('#qVai')) $('#qVai').value = 'chu';
      if ($('#qIn')) { $('#qIn').placeholder = 'Email of the new owner'; $('#qIn').focus(); }
      return;
    }
    if (t.id === 'qThem') {
      var inp = $('#qIn'); var val = (inp.value || '').trim();
      loiQuyen('');
      if (!val) return loiQuyen('Enter an email or a group name.');
      var vai = $('#qVai').value;
      // Match on the group CODE first, then the display name — two groups with the same name
      // can still be told apart by code, but not by name.
      var g = (S.data.nhoms || []).filter(function (x) { return x.id === val.toLowerCase(); })[0]
        || (S.data.nhoms || []).filter(function (x) { return x.ten.toLowerCase() === val.toLowerCase(); })[0];
      var trung = g ? null : (S.data.nhoms || []).filter(function (x) { return x.ten.toLowerCase() === val.toLowerCase(); });
      if (trung && trung.length > 1) return loiQuyen(trung.length + ' groups have this name. Enter the group code instead.');
      var muc = g ? { kieu: 'nhom', id: g.id, vai: vai, den: '' } : { kieu: 'nguoi', id: val.toLowerCase(), vai: vai, den: '' };
      if (!g) {
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(muc.id)) return loiQuyen('Enter an email or a group name.');
        if (!new RegExp(window.DIXI_CFG.emailOk).test(muc.id)) return loiQuyen('Only email addresses at ' + window.DIXI_CFG.domains + ' are accepted.');
        if (!nguoiBiet(muc.id)) loiQuyen('This person has never signed in. Verify the email address.');
      }
      var da = S.ds.filter(function (x) { return x.kieu === muc.kieu && x.id === muc.id; })[0];
      if (da) da.vai = vai; else S.ds.push(muc);
      inp.value = ''; renderQuyen(); return luuQuyen();
    }
    var nxem = t.closest('[data-nxem]');
    if (nxem) {
      var gx = (S.data.nhoms || []).filter(function (x) { return x.id === nxem.dataset.nxem; })[0] || {};
      var ems = gx.emails || [];
      return confirmBox('<h3>Members of group “' + esc(gx.ten || '') + '”</h3>'
        + (ems.length
          ? '<div class="chips">' + ems.map(function (e) {
            var n = nguoiBiet(e);
            return '<span class="chip' + (n ? '' : ' cho') + '" title="' + esc(e) + '">' + esc(n && n.ten ? n.ten : e.split('@')[0])
              + (n ? '' : ' <i>never signed in</i>') + '</span>';
          }).join('') + '</div>'
          : '<p class="note">This group has no members.</p>'), null, '', 'Close');
    }
    var ndung = t.closest('[data-ndung]');
    if (ndung) {
      var gid2 = ndung.dataset.ndung;
      var gy = (S.data.nhoms || []).filter(function (x) { return x.id === gid2; })[0] || {};
      var hang = (S.data.reports || []).map(function (r) {
        var c = (r.quyen || []).filter(function (x) { return x.kieu === 'nhom' && x.id === gid2; })[0];
        return c ? '<tr><td>' + esc(r.title) + '</td><td><b>' + esc(S.data.env.vaiTen[c.vai] || c.vai) + '</b></td>'
          + '<td class="note">' + (c.den ? 'until ' + esc(fmtD(c.den)) : 'No expiry') + '</td></tr>' : '';
      }).filter(Boolean).join('');
      return confirmBox('<h3>Reports accessible to group “' + esc(gy.ten || gid2) + '”</h3>'
        + (hang ? '<table class="t"><thead><tr><th>Report</th><th>Role</th><th>Expiry</th></tr></thead><tbody>' + hang + '</tbody></table>'
          : '<p class="note">No access to any report you manage.</p>'), null, '', 'Close');
    }
    var adx = t.closest('[data-adxoa]');
    if (adx) {
      var em2 = adx.dataset.adxoa;
      return confirmBox('<h3>Remove admin rights from ' + esc(em2) + '?</h3>'
        + '<p class="note">Access granted on individual reports is kept.</p>', function () {
        post('_admins', { email: em2, xoa: true })
          .then(function (j) { toast(j.message); return load(); })
          .catch(function (err) { toast(err.message, true); });
      }, 'Remove admin');
    }
    if (t.id === 'admThem') {
      var em3 = ($('#admIn').value || '').trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(em3)) return toast('Enter an email address.', true);
      return confirmBox('<h3>Make ' + esc(em3) + ' an admin?</h3>'
        + '<p class="note">Admins can manage every report, its access, and other admins.</p>', function () {
        post('_admins', { email: em3 })
          .then(function (j) { toast(j.message); $('#admIn').value = ''; return load(); })
          .catch(function (err) { toast(err.message, true); });
      }, 'Make admin');
    }
    if (t.id === 'nhuXem') {
      var em = ($('#nhuIn').value || '').trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(em)) return toast('Enter an email address.', true);
      $('#nhuRa').innerHTML = '<p class="note">Loading…</p>';
      return fetch('_nhu?email=' + encodeURIComponent(em))
        .then(function (r) { return r.json().then(function (j) { if (!r.ok) throw new Error(j.error || ('HTTP ' + r.status)); return j; }); })
        .then(renderNhu)
        .catch(function (err) { $('#nhuRa').innerHTML = ''; toast(err.message, true); });
    }
    if (t.id === 'boMoi') return hopBo(null);
    var bsua = t.closest('[data-bsua]');
    if (bsua) return hopBo((S.data.bos || []).filter(function (x) { return x.id === bsua.dataset.bsua; })[0]);
    if (t.id === 'toiLamChu' || t.id === 'chuToi' || t.id === 'chuDat') {
      var emChu = t.id === 'chuDat'
        ? String(($('#chuIn') && $('#chuIn').value) || '').trim()
        : String((S.data && S.data.me && S.data.me.email) || '');
      if (!emChu) { toast('Enter the owner’s email.', true); return; }
      return post('_owner', { id: S.cur, email: emChu })
        .then(function (j) { toast(j.message || 'Report owner set.'); S.sig = ''; return load(); })
        .catch(function (err) { toast(err.message, true); });
    }
    if (t.id === 'loaiThem') {
      var tenM = String(($('#loaiTen') || {}).value || '').trim();
      if (!tenM) return toast('Enter a kind name.', true);
      return post('_kinds', { ten: tenM })
        .then(function (j) { toast(j.message || 'Kind added.'); S.sig = ''; return load(); })
        .catch(function (err) { toast(err.message, true); });
    }
    var lsua = t.closest('[data-loaisua]');
    if (lsua) {
      var chS = lsua.dataset.loaisua;
      return confirmBox('<h3>Rename kind “' + esc(tenLoai(chS)) + '”</h3>'
        + '<div class="field"><label>Kind name</label><input id="loaiTen2" maxlength="24" value="' + esc(tenLoai(chS)) + '"></div>',
        function () {
          var t2 = String(($('#loaiTen2') || {}).value || '').trim();
          if (!t2) return toast('Kind name cannot be empty.', true);
          post('_kinds', { id: chS, ten: t2 })
            .then(function (j) { toast(j.message || 'Renamed.'); S.sig = ''; return load(); })
            .catch(function (err) { toast(err.message, true); });
        }, 'Save');
    }
    var lxoa = t.closest('[data-loaixoa]');
    if (lxoa) {
      var chX = lxoa.dataset.loaixoa;
      return confirmBox('<h3>Delete kind “' + esc(tenLoai(chX)) + '”?</h3>'
        + '<p class="note">The kind is removed from its reports. Codes and links do not change.</p>', function () {
        post('_kinds', { id: chX, ten: '', cuXoa: true })
          .then(function (j) { toast(j.message || 'Deleted.'); S.sig = ''; return load(); })
          .catch(function (err) { toast(err.message, true); });
      }, 'Delete kind');
    }
    var nh = t.closest('[data-nhom]');
    if (nh) {
      var cachG = S.nhom || '';
      var ds = nhomDaGap(cachG), k = nh.dataset.nhom, i = ds.indexOf(k);
      if (i >= 0) ds.splice(i, 1); else ds.push(k);
      datNhomGap(cachG, ds);
      return renderCatalog();
    }
    var bmenu = t.closest('[data-bmenu]');
    if (bmenu) {
      var hopMo = document.querySelector('[data-bmore="' + String(bmenu.dataset.bmenu).replace(/"/g, '') + '"]');
      if (hopMo) {
        var dangAn = hopMo.hasAttribute('hidden');
        if (dangAn) hopMo.removeAttribute('hidden'); else hopMo.setAttribute('hidden', '');
        bmenu.setAttribute('aria-expanded', dangAn ? 'true' : 'false');
      }
      return;
    }
    var bxoa = t.closest('[data-bxoa]');
    if (bxoa) {
      var bid = bxoa.dataset.bxoa;
      var bq = (S.data.bos || []).filter(function (x) { return x.id === bid; })[0] || {};
      return confirmBox('<h3>Delete workspace “' + esc(bq.ten || bid) + '”?</h3>'
        + '<p class="note">The link <code>/a/' + esc(bid) + '</code> will stop working. Reports are not affected.</p>', function () {
        post('_sets', { id: bid, xoa: true })
          .then(function (j) { toast(j.message || 'Deleted.'); S.sig = ''; return load(); })
          .catch(function (err) { toast(err.message, true); });
      }, 'Delete workspace');
    }
    if (t.id === 'nhomMoi') { hopNhom(null); return setTimeout(nhomDoiLoai, 0); }
    var nsua = t.closest('[data-nsua]');
    if (nsua) {
      var gg = (S.data.nhoms || []).filter(function (x) { return x.id === nsua.dataset.nsua; })[0];
      hopNhom(gg); return setTimeout(nhomDoiLoai, 0);
    }
    var nxoa = t.closest('[data-nxoa]');
    if (nxoa) {
      var g2 = (S.data.nhoms || []).filter(function (x) { return x.id === nxoa.dataset.nxoa; })[0] || {};
      return confirmBox('<h3>Delete group “' + esc(g2.ten || nxoa.dataset.nxoa) + '”?</h3>', function () {
        post('_groups', { id: nxoa.dataset.nxoa, xoa: true })
          .then(function (j) { toast(j.message || 'Deleted.'); return load(); })
          .catch(function (err) { toast(err.message, true); });
      }, 'Delete group');
    }
    if (t.closest('[data-addrep]')) return arMo();
    var dv = t.closest('[data-doiver]');
    if (dv) {
      return fetch('_reportsources/diff?id=' + encodeURIComponent((S.cur || '').replace(/-preview$/, '')) + '&v=' + encodeURIComponent(dv.dataset.doiver)).then(function (x) { return x.json().then(function (j) { if (!x.ok) throw new Error(j.error || 'HTTP ' + x.status); return j; }); })
        .then(function (j) { confirmBox('<h3>Changes in ' + esc(j.v) + '</h3>' + (j.first ? '<p class="note">This is the earliest available version.</p>' : '<p class="note">Compared with ' + esc(j.to) + '</p>' + (j.changes.length ? doiGi(j.changes) : '<p>No changes that affect the figures.</p>')), null, '', 'Close'); })
        .catch(function (er) { toast(er.message, true); });
    }
    var tai = t.closest('[data-taiver]');
    if (tai) return taiGoi((S.cur || '').replace(/-preview$/, ''), tai.dataset.taiver);
    var gv = t.closest('[data-ghiver]');
    if (gv) {
      var vGhi = gv.dataset.ghiver, idGhi = (S.cur || '').replace(/-preview$/, '');
      var rGhi = rep(S.cur) || {};
      var itGhi = (((rGhi.versions || {}).items) || []).filter(function (x) { return x.v === vGhi; })[0] || {};
      return confirmBox('<h3>Describe the changes in ' + esc(itGhi.specVersion || vGhi) + '</h3>'
                + '<div class="field"><label>Description</label>'
        + '<input id="vNote2" maxlength="300" value="' + esc(coMoTa(itGhi.note) ? itGhi.note : '') + '" placeholder="e.g. Add net revenue column">'
        + '</div>', function () {
        post('_version_note', { id: idGhi, v: vGhi, note: String(($('#vNote2') || {}).value || '').trim() })
          .then(function (j) { toast(j.message); return load(); })
          .catch(function (err) { toast(err.message, true); });
      }, 'Save');
    }
    var xv = t.closest('[data-xoaver]');
    if (xv) {
      var vXoa = xv.dataset.xoaver, idXoa = (S.cur || '').replace(/-preview$/, '');
      return confirmBox('<h3>Delete version ' + esc(vXoa) + '?</h3>'
        + '<p class="note">This package is deleted permanently. Download the .zip first to keep a copy.</p>', function () {
        post('_version_delete', { id: idXoa, v: vXoa })
          .then(function (j) { toast(j.message); return load(); })
          .catch(function (err) { toast(err.message, true); });
      }, 'Delete version');
    }
    var npk = t.closest('[data-newpkg]');
    if (npk) { var rp = rep(npk.dataset.newpkg) || {}; return arMo({ id: npk.dataset.newpkg, title: rp.title }); }
    if (t.id === 'boPreview') {
      // The route appends the `-preview` suffix itself (server.js:554 calls previewId), so send the BASE code.
      // Sending `pnl-preview` as is makes it look up `pnl-preview-preview` and return 404.
      var pBase = (S.cur || '').replace(/-preview$/, '');
      var pr = rep(S.cur) || {};
      var coCo = pr.bytes ? mb(pr.bytes) : '';
      return confirmBox('<h3>Discard preview ' + esc(pr.title || pBase) + '?</h3>'
        + '<p class="note">The uploaded package and its preview will be deleted. The published report is not affected.</p>', function () {
        post('_preview_discard?id=' + encodeURIComponent(pBase), {})
          .then(function () { toast('Preview discarded.'); closeDrawer(); S.sig = ''; return load(); })
          .catch(function (err) { toast(err.message, true); });
      }, 'Discard preview');
    }
    if (t.id === 'kichHoatPkg' || t.closest('[data-kichhoat]')) {
      var kid = t.id === 'kichHoatPkg' ? (S.cur || '').replace(/-preview$/, '') : t.closest('[data-kichhoat]').dataset.kichhoat;
      return moPublish(kid);
    }
    if (t.id === 'dFull') { S.full = !S.full; return selTab(S.tab); }
    var cpt = t.closest('[data-copytext]');
    if (cpt) {
      // If copying works, say so; if not (old browser, page not on https) show the text to copy — never claim it was copied.
      var chuoi = cpt.dataset.copytext; $$('.more-menu').forEach(function (m) { m.classList.remove('on'); });
      return (navigator.clipboard && navigator.clipboard.writeText ? navigator.clipboard.writeText(chuoi) : Promise.reject()).then(function () { toast('Copied: ' + chuoi); }, function () { window.prompt('Copy:', chuoi); });
    }
    if (t.id === 'suaExt' || t.id === 'suaTen') {
      var rx = rep(S.cur) || {};
      // The source note is only asked for hand-uploaded reports — app-built reports have no such concept.
      return confirmBox('<h3>' + (rx.external ? 'Edit name and note' : 'Rename') + '</h3>'
        + '<p class="note" style="margin-top:0">Existing links remain valid when the name or code changes.</p>'
        + '<div class="grid2">'
        + '<div class="field"><label>Display name</label><input id="exTitle2" value="' + esc(rx.title || '') + '"></div>'
        + '<div class="field"><label>Display code</label><input id="exMa2" value="' + esc(rx.ma || '') + '" placeholder="A001">'
        + '<span class="note">Uppercase letters, digits, hyphens. Leave empty to use the technical key.</span></div></div>'
        // The kind label is NOT a separate field — it is the first letter of the code. Show it right here
        // so it can be edited, instead of making users guess the rule (Khoa asked 07.12.2026).
        + '<div class="field"><label>Kind</label>'
        // Type a new name or pick an existing one — in ONE box (Khoa 07.12.2026). Uses input+datalist
        // rather than select, because a select cannot be typed into, and a separate «create tag» button
        // would make people take two paths for one job.
        + '<input class="btn" style="width:100%" id="exLoai" list="exLoaiDS" maxlength="24" autocomplete="off"'
        + ' placeholder="Select or enter a kind" value="' + esc(tenLoai(rx.tag || '')) + '">'
        + '<datalist id="exLoaiDS">'
        + Object.keys(bangLoai()).map(function (lid) { return '<option value="' + esc(tenLoai(lid)) + '"></option>'; }).join('')
        + '</datalist>'
        + '<span class="note">A new name creates a new kind (admins only). Leave empty to remove.</span></div>'
        + (rx.external
          ? '<div class="field"><label>Source note</label><input id="exNote2" value="' + esc(rx.ghiChu || '') + '">'
            + '<span class="note">Shown as ⓘ next to the name.</span></div>'
          : '')
        // Build memory cap (Khoa 08.12.2026) — admins only; the server sends rx.heap only to them.
        + (rx.heap
          ? '<div class="field"><label>Memory limit (MB)</label>'
            + '<input id="exHeap" type="number" min="256" max="' + (rx.heap.tran || 3072) + '" step="128"'
            + ' value="' + (rx.heap.dat || '') + '" placeholder="package default: ' + (rx.heap.goi || rx.heap.macDinh) + '">'
            + '<span class="note">Currently <b>' + rx.heap.mb + ' MB</b>'
            + (rx.heap.dat ? ' (custom)' : rx.heap.goi ? ' (declared by package)' : ' (app default)')
            + (rx.builtPeakMb ? ', last run peaked at ' + rx.builtPeakMb + ' MB' : '')
            + '. Increase the limit if a run fails with SIGABRT. Maximum: ' + (rx.heap.tran || 3072) + ' MB. Leave empty to use the package default.</span></div>'
          : ''), function () {
        var body = { id: S.cur, title: String(($('#exTitle2') || {}).value || '').trim() };
        if ($('#exMa2')) body.ma = String($('#exMa2').value || '').trim();
        if ($('#exNote2')) body.note = String($('#exNote2').value || '').trim();
        var tagChu = $('#exLoai') ? String($('#exLoai').value || '').trim() : null;
        var rCu = rep(S.cur) || {};
        var heapMoi = $('#exHeap') ? Math.round(Number($('#exHeap').value) || 0) : null;
        post('_rename', body)
          .then(function (j) {
            // The memory cap goes through its own route like the tag: only sent when it really changed.
            if (heapMoi === null || heapMoi === ((rCu.heap || {}).dat || 0)) return j;
            return post('_heap', { id: body.id, mb: heapMoi }).then(function (h) { toast(h.message); return j; });
          })
          .then(function (j) {
            // The tag goes through its own route: it is not part of renaming, and if one fails the other
            // must still save. This box accepts BOTH existing names and new ones.
            if (tagChu === null) return j;
            var bang = bangLoai();
            var khop = Object.keys(bang).filter(function (k) {
              return String(bang[k]).toLowerCase() === tagChu.toLowerCase();
            })[0];
            var dangCo = rCu.tag || '';
            if (!tagChu) return dangCo ? post('_tag', { id: body.id, loai: '' }).then(function () { return j; }) : j;
            if (khop) return khop === dangCo ? j : post('_tag', { id: body.id, loai: khop }).then(function () { return j; });
            // Name does not exist yet → create a new kind, then attach it. For non-admins the _kinds route refuses on its own.
            return post('_kinds', { ten: tagChu }).then(function (k) {
              var b2 = k.loai || {};
              var moi = Object.keys(b2).filter(function (x) {
                return String(b2[x]).toLowerCase() === tagChu.toLowerCase();
              })[0];
              return moi ? post('_tag', { id: body.id, loai: moi }).then(function () { return j; }) : j;
            });
          })
          .then(function (j) { toast(j.message || 'Saved.'); return load(); })
          .catch(function (err) { toast(err.message, true); });
      }, 'Save');
    }
    if (t.id === 'syncBtn') {
      var sb = t; sb.disabled = true; sb.textContent = '⟲ Syncing…'; toast('Syncing from storage…');
      return post('_sync', {})
        .then(function (j) { toast(j.message || 'Synced.'); S.sig = ''; return load(); })
        .catch(function (err) { toast(err.message, true); })
        .then(function () { sb.disabled = false; sb.textContent = '⟲ Sync from storage'; });
    }
    if (t.id === 'upBtn') return uploadPeriod();
    if (t.id === 'runBtn') return moRefresh(S.cur);
  });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') { closeDrawer(); $('#modal').classList.remove('on'); $('#nav').classList.remove('on'); }
    if (e.key === '/' && document.activeElement.tagName !== 'INPUT') { e.preventDefault(); $('#q').focus(); }
    // Enter in «Check a person's access» / «Add a person or group» = press the button next to it.
    if (e.key === 'Enter' && e.target && (e.target.id === 'nhuIn' || e.target.id === 'qIn')) {
      e.preventDefault(); var nut = $(e.target.id === 'nhuIn' ? '#nhuXem' : '#qThem'); if (nut) nut.click();
    }
  });
  $('#q').addEventListener('input', function (e) {
    S.q = e.target.value.trim().toLowerCase();
    if (S.view !== 'catalog') go('catalog');
    renderCatalog();
  });
  // "Add report" dialog: wire it up once, since its frame is already in the page.
  (function () {
    var ar = $('#ar'); if (!ar) return;
    $$('#ar .fp').forEach(function (fp) {
      fp._trong = fp.querySelector('.fp-zone').innerHTML;
      [].forEach.call(fp.querySelectorAll('input[type=file]'), function (inp) {
        inp.addEventListener('change', function () {
          if (!inp.files || !inp.files.length) return;
          if (inp.hasAttribute('webkitdirectory')) return arNhanThuMuc(fp, [].slice.call(inp.files));
          arNhanTep(fp, inp.files[0]);
        });
      });
      ['dragenter', 'dragover'].forEach(function (ev) { fp.addEventListener(ev, function (v) { v.preventDefault(); fp.classList.add('over'); }); });
      ['dragleave', 'drop'].forEach(function (ev) { fp.addEventListener(ev, function (v) { v.preventDefault(); fp.classList.remove('over'); }); });
      fp.addEventListener('drop', function (v) { if (v.dataTransfer.files[0]) arNhanTep(fp, v.dataTransfer.files[0]); });
    });
    ar.addEventListener('click', function (e) {
      if (e.target === ar) return arDong();
      // The "pick the whole package folder" text sits inside <label for=arFile2>: stop the label,
      // otherwise clicking it opens the .zip file picker instead.
      var dir = e.target.closest('.ar-dir');
      if (dir) { e.preventDefault(); e.stopPropagation(); if ($('#arFile3')) $('#arFile3').click(); return; }
      var a = e.target.closest('[data-ar]'); if (!a) return;
      if (a.dataset.ar === 'close') return arDong();
      if (a.dataset.ar === 'back') return arMo();
      if (a.dataset.ar === 'pick') return arChon(a.dataset.kind);
    });
    ar.addEventListener('input', arKiem);
    ar.addEventListener('change', function (e) { if (e.target.id === 'arPeriod') arKiem(); });
    $('#arOk').addEventListener('click', arGui);
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && ar.classList.contains('on')) arDong(); });
  })();
  $('#sort').value = S.sort;
  $('#sort').addEventListener('change', function (e) {
    S.sort = e.target.value;
    try { localStorage.setItem('dixi-sort', S.sort); } catch (x) {}
    renderCatalog(); renderMine();
  });
  document.addEventListener('change', function (e) {
    // Once it is public, the email block means nothing — hide it so people do not
    // type names into a list nobody reads.
    if (e.target && e.target.id === 'nLoai') return nhomDoiLoai();
    if (e.target && e.target.id === 'qChung') { renderQuyen(); return luuQuyen(); }
    var qv = e.target && e.target.closest && e.target.closest('[data-qvai]');
    if (qv) { S.ds[Number(qv.dataset.qvai)].vai = qv.value; return luuQuyen(); }
    var qd = e.target && e.target.closest && e.target.closest('[data-qden]');
    if (qd) { S.ds[Number(qd.dataset.qden)].den = qd.value || ''; S.qDenMo = null; renderQuyen(); return luuQuyen(); }
    if (e.target && e.target.id === 'pplLoc') { S.pplLoc = e.target.value; return vePeople(); }
    if (e.target && e.target.id === 'aclLocChung') { S.aclLocChung = e.target.value; return renderAclPage(); }
    if (e.target && e.target.id === 'aclLocChu') { S.aclLocChu = e.target.value; return renderAclPage(); }
    if (e.target && e.target.id === 'aclPub' && $('#viewerWrap')) {
      $('#viewerWrap').style.display = e.target.checked ? 'none' : '';
      return;
    }
    // After picking a file, show right away what was picked, before pressing Upload.
    if (e.target && e.target.id === 'nhomTheo') {
      S.nhom = e.target.value || '';
      try { localStorage.setItem('dixi-nhom-theo', S.nhom); } catch (x) { /* ignore */ }
      return renderCatalog();
    }
    if (e.target && e.target.id === 'locLoai') {
      S.loai = e.target.value || '';
      try { localStorage.setItem('dixi-loc-loai', S.loai); } catch (x) { /* storage blocked, never mind */ }
      return renderCatalog();
    }
    if (e.target && e.target.id === 'upFile') {
      var f = e.target.files && e.target.files[0];
      // KEEP the File object: when the Manage drawer redraws, the file input is empty while the green box
      // still says «selected» — pressing Upload then said «pick a file first», the opposite of what
      // is on screen (Khoa hit this 05.12.2026). The File object survives redraws.
      S.up = f ? { id: S.cur, phase: 'chon', file: f, fileName: f.name, fileSize: f.size, period: ($('#upPeriod') || {}).value } : null;
      return paintUp();
    }
    if (e.target && e.target.id === 'upPeriod' && S.up && S.up.phase === 'chon') {
      S.up.period = e.target.value;
      return paintUp();
    }
    // Period picker on the row: changing it makes the «Open» button open that period, not the published version.
    if (e.target && e.target.dataset && e.target.dataset.period) {
      var id = e.target.dataset.period;
      var link = document.getElementById('open-' + id);
      if (link) link.href = 'r/' + encodeURIComponent(id) + '?period=' + encodeURIComponent(e.target.value) + ((rep(id) || {}).canManage ? '#dixi-edit' : '');
      var pr = document.getElementById('print-' + id), xlb = document.getElementById('xl-' + id);
      if (pr) pr.href = 'r/' + encodeURIComponent(id) + '?period=' + encodeURIComponent(e.target.value) + '&print=1';
      if (xlb) xlb.dataset.xperiod = e.target.value;
      return;
    }
    if (e.target && e.target.id === 'nEmails') return veDemEmail();
    if (e.target && e.target.id === 'nDuoi') return veKhopQuyTac();
    if (e.target && e.target.dataset && e.target.dataset.luat) {
      var kh = $('#sch' + e.target.dataset.luat);
      if (kh) kh.classList.toggle('on', e.target.checked);
      xetKeep();
    }
  });

  load();
  setInterval(load, 10000);
}

const CLIENT = '(' + clientMain.toString() + ')();';

function page(user) {
  const name = String(user.email || '');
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
  emailOk: (e) => DUOI_OK.test(mail(e)),
  canView, canEdit, canOwn, vaiTro, visibleReports, setAcl, BOOKS, applyBooks, trongRac, danhDauSanSang, externalList, setExternal,
  reportsBookList, setReportsBook, pkgDirFor, restorePkg, nhanGoi, maDangDung,
  boList, boGet, maCua,
  // User groups for other modules (datasets.js: who may upload / fill a form).
  nhomList: () => nhomList().map((g) => ({ id: g.id, ten: g.ten })),
  trongNhomId: (gid, e) => trongNhom(nhoms[gid], e),
  // Members of a group with a member list (e-mail recipients); a group defined by an e-mail domain has none to list.
  nhomEmails: (gid) => (nhoms[gid] && nhoms[gid].loai !== 'quyTac' ? (nhoms[gid].emails || []).slice() : []),
  quyenCua,                                         // access list of a report (rls.js: whom the shared table reaches)
  nguoiDaVaoList,                                   // people who have signed in — rls.js pre-warms their views
  pendingList: () => Object.keys(pendingPkg).map((id) => Object.assign({ id }, pendingPkg[id])),
  dropPending: (id) => setPending(id, null),
  tenDat: (id) => titles[id] || '',
  heapDat: (id) => Number(heaps[id]) || 0,
  adminThemList,
  ghiLuot, nhatKyLuot, ghiDung, nhatKyDung, luuModel, modelCua, modelCoKy, ghiKhoi, nhatKyKhoi,
  lockOf, scheduleOf, setSchedule, slotsOn, nextRun, resolveKey, dsBanCu,
  restorePkg, pkgDirFor,
  listPeriods, activePeriod, newestPeriod, activePath, resolvePath, savePeriod, hasPeriod, periodPath, periodInfo, specOf, freshOf, refreshPlan,
  registerVersion, activePkgDir, activateVersion, versionList, restoreActivePkgs,
  get MAX_PERIODS() { return MAX_PERIODS; },
  get EPHEMERAL() { return EPHEMERAL; },
};
