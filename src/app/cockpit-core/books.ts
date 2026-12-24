// cockpit-core/books.ts — the ledgers of the cockpit: small JSON files in DATA, kept in memory as books.<name>, copied to the external
// store when there is one. Every other file of cockpit-core/ reads and writes them through here.
//
// DISK NOTE: the sandbox disk is TEMPORARY. Without DATA_DIR, the version ledger, access and built periods live in WORK and are
// LOST when the pod restarts — the app then falls back to the source package + access in acl.json. For durable access, write it
// into the source acl.json (the cockpit page has a button to download that file).

import type { Dict } from '../types/core.js';
import fs = require('node:fs');
import path = require('node:path');
import runtimes = require('../reports/runtimes.js');
import atomic = require('../lib/atomic.js');
import PERIOD = require('../reports/period.js');

/** What server.js hands over at startup: its paths, its list of reports, its hooks. The object is the same for everyone and reads
 *  through to the one of server.js, so a file may take `ctx` before the app has started (and use it only after). */
const ctx: Dict = {};
const connect = (fromServer: any) => Object.setPrototypeOf(ctx, fromServer);

/** The ledgers as they are NOW. Loading and the setters replace a whole ledger, so always read `books.x`; a copy kept in a
 *  variable goes stale. */
const books: Dict = {
  DATA: '',                     // the folder of the ledgers
  EPHEMERAL: true,              // true = no DATA_DIR: everything is lost when the pod restarts
  // ── reports (library.js) ──
  external: [] as any[],                 // built outside Dixi: the app only serves the HTML people upload. On the volume, so adding one needs no redeploy
  reportsBook: [] as any[],              // built by the app, added at runtime; each package is one blob at books/packages/<id>/<v>.json
  // Deleting a report moves it here: its periods go to WORK/_trash/<id>, and everything keyed by its id (access, row rules, schedule,
  // links, code, versions) stays in place, so Restore brings it back exactly as it was. Erased for good after TRASH_DAYS.
  trash: [] as any[],
  pendingPkg: {} as Dict,               // uploaded packages, in preview, waiting for Activate
  titles: {} as Dict,                   // names set by a user, over the name in the package or ledger, for every kind of report
  heaps: {} as Dict,                    // memory cap (MB) set by an admin, over what the package declares in spec.json; missing = follow the package
  versions: {} as Dict,                 // package versions per report and which one is active (packages.js)
  sched: {} as Dict,                    // run schedule per report (schedule.js)
  snaps: {} as Dict,                    // { <report>: { on, by, at } }: does it keep its periods, or only the latest data (periods.js isSnap)
  // ── names and kinds (labels.js) ──
  codes: {} as Dict,                    // display code (A001…) per report; the technical key `id` never changes
  kindBook: {} as Dict,                 // what each kind means; admins add kinds without a new build
  kindOfBook: {} as Dict,               // the kind of each report. Not tied to the display code: changing the sort order must not change the name
  // ── people and rights (access.js) ──
  acl: {} as Dict,                      // the old access list; kept in step with grantBook for the export button and old builds
  grantBook: {} as Dict,                // { <report>: [{ kieu, id, vai, den, boi, luc }] }: den = expiry 'YYYY-MM-DD' (empty = forever), boi/luc = who granted, when
  groupBook: {} as Dict,                // viewer groups. loai 'tay' = e-mails one by one, 'quyTac' = every e-mail under a domain
  bos: {} as Dict,                      // report sets (workspaces.js): a way of laying out, never a way of granting access
  visits: {} as Dict,                   // who has opened the cockpit: { email: { ten, ngay, lan, docDen } }
  addedAdmins: [] as any[],              // admins added in the UI; the people of ADMIN_EMAILS are not here and cannot be edited
  profiles: {} as Dict,                 // display name and start page a user chose. Name, e-mail and photo stay with the sign-in provider: no copy here
  // ── what happened (records.js) ──
  opens: { tong: 0, dong: [] as any[], ngay: {} as Dict },   // dong = the 300 latest opens, ngay = { day: { report: { person: opens } } } for 120 days
  buildBook: { dong: [] as any[] },      // refresh runs
  bootBook: { dong: [] as any[] },       // starts and uncaught errors: «does the pod restart on its own»
  modelBook: {} as Dict,                // «what data is in this report», one entry per report and day; long, so sent by /_datamodel only
};

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const VER_RE = PERIOD.VER_RE;                    // a day, or a day + scheduled time (several versions a day)
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const readJson = (f: any, fallback: any) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return fallback; } };
// Until the ledgers on the store have finished loading, EVERY push to the store is DEFERRED.
// Why: `init()` reads ledgers from DATA — and DATA sits inside WORK, so it is blank after every
// deploy — then the server takes requests RIGHT AWAY, while loading ledgers from the store (`applyBooks`) runs later.
// Whoever opens the cockpit in those few seconds makes `actAs()` write `visits = {exactly one person}` and push it
// to the store, wiping the old ledger. Measured 03.12.2026: `seen.json` had only 1 person left, exactly the earliest
// opener after that deploy — everyone else vanished and got labelled "never signed in".
// Writing to DISK still happens immediately; only the store push is deferred.
let booksReady = false;
const toPush = new Set<any>();
/** Write a ledger to disk; `mirror` = also send it to the external store (volume) if a store hook exists. */
const writeJson = (f: string, v: Dict, mirror?: any) => {
  try { atomic.writeFile(f, JSON.stringify(v, null, 1)); }
  catch (e) { console.log(`[cockpit] could not write ${f}: ${e.message}`); }
  if (mirror === false) return;
  if (!booksReady) { toPush.add(path.basename(f)); return; }
  if (ctx && ctx.store && ctx.store.putBook) ctx.store.putBook(path.basename(f), v);
};
/** server.js calls this exactly ONCE at startup: after `applyBooks` finishes, or as soon as it knows
 *  for sure there is no store to read. Only from then on may ledgers be written to the store.
 *  The re-push READS FROM DISK by name rather than using the deferred value: `applyBooks` puts a new object
 *  (`books.visits = Object.assign({}, books.visits, …)`) instead of mutating in place, so the old reference is the copy
 *  from BEFORE the merge — pushing it to the store would lose exactly what was just rescued. */
function markReady() {
  if (booksReady) return;
  booksReady = true;
  for (const name of toPush) {
    const v = readJson(path.join(books.DATA, name), null);
    if (v !== null && ctx && ctx.store && ctx.store.putBook) ctx.store.putBook(name, v);
  }
  if (toPush.size) console.log(`[cockpit] pushing ${toPush.size} ledger(s) deferred at startup to the store`);
  toPush.clear();
}

/** Re-read one ledger from the store; returns null if it cannot be read so the caller decides. */
async function storeBook(name: string) {
  if (!(ctx.store && ctx.store.getBook)) return null;
  try {
    const x = await ctx.store.getBook(name);
    return Array.isArray(x) ? x : null;
  } catch (e) { return null; }
}

// ── ledgers on disk ──────────────────────────────────────────────────────────
// The file of each ledger. Its name is also its name on the store (writeJson copies by file name).
const aclFile = () => path.join(books.DATA, 'acl.json');
const versionsFile = () => path.join(books.DATA, 'versions.json');
const schedFile = () => path.join(books.DATA, 'schedule.json');
const externalFile = () => path.join(books.DATA, 'external.json');
const trashFile = () => path.join(books.DATA, 'trash.json');
const pendingFile = () => path.join(books.DATA, 'pending.json');
const titlesFile = () => path.join(books.DATA, 'titles.json');
const approvalsFile = () => path.join(books.DATA, 'approvals.json');
const snapsFile = () => path.join(books.DATA, 'snapshots.json');
const heapsFile = () => path.join(books.DATA, 'heaps.json');
const asksFile = () => path.join(books.DATA, 'access-requests.json');
const profilesFile = () => path.join(books.DATA, 'profiles.json');
const codesFile = () => path.join(books.DATA, 'codes.json');
const groupsFile = () => path.join(books.DATA, 'groups.json');
const setsFile = () => path.join(books.DATA, 'sets.json');
const grantsFile = () => path.join(books.DATA, 'grants.json');
const visitsFile = () => path.join(books.DATA, 'seen.json');
const addedAdminsFile = () => path.join(books.DATA, 'admins.json');
const opensFile = () => path.join(books.DATA, 'usage.json');
const buildsFile = () => path.join(books.DATA, 'builds.json');
const bootsFile = () => path.join(books.DATA, 'boots.json');
const kindsFile = () => path.join(books.DATA, 'kinds.json');
const kindOfFile = () => path.join(books.DATA, 'tags.json');
const modelFile = () => path.join(books.DATA, 'models.json');
const reportsBookFile = () => path.join(books.DATA, 'reports.json');   // in DATA: not the reports.json of the app source

// ── the right shape of a ledger ──────────────────────────────────────────────
const OPEN_ROWS = 300;
/** Ledgers read from disk or from the store are external data — coerce them into the right shape before use. */
function normalizeOpens(v: any) {
  const o = v && typeof v === 'object' ? v : {};
  return {
    tong: Number(o.tong) || 0,
    dong: Array.isArray(o.dong) ? o.dong.slice(-OPEN_ROWS) : [],
    ngay: o.ngay && typeof o.ngay === 'object' ? o.ngay : {},
  };
}
const BUILD_ROWS = 400;
const BUILDS_PER_REPORT = 100;
function normalizeBuilds(v: any) {
  const o = v && typeof v === 'object' ? v : {};
  return { dong: Array.isArray(o.dong) ? runtimes.keep(o.dong, BUILD_ROWS, BUILDS_PER_REPORT) : [] };
}

const MAX_BOOTS = 60;
function normalizeBoots(v: any) {
  const o = v && typeof v === 'object' ? v : {};
  return { dong: Array.isArray(o.dong) ? o.dong.slice(-MAX_BOOTS) : [] };
}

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
const LETTER_TO_ID: Dict = { A: 'report', B: 'analysis' };      // old ledger keyed by letter → slug
function kindSlug(s: string) {
  return String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 24);
}
function normalizeKinds(v: any) {
  const o = v && typeof v === 'object' ? v : {};
  const out: Dict = {};
  for (const k of Object.keys(o)) {
    const name = String(o[k] || '').trim().slice(0, 24);
    if (!name) continue;
    // Old ledgers (keyed 'A'/'B') pass through here once and become slugs, nobody has to re-enter them.
    const id = LETTER_TO_ID[String(k).toUpperCase()] || (KIND_ID_RE.test(k) ? k : kindSlug(k) || kindSlug(name));
    if (id) out[id] = name;
  }
  return out;
}
function normalizeKindOf(v: any) {
  const o = v && typeof v === 'object' ? v : {};
  const out: Dict = {};
  for (const k of Object.keys(o)) {
    const id = String(o[k] || '').trim();
    if (id && KIND_ID_RE.test(id)) out[String(k)] = id;
  }
  return out;
}
const MAX_KEPT_MODELS = 120;
function pruneModels(o: any) {
  const ks = Object.keys(o);
  if (ks.length <= MAX_KEPT_MODELS) return o;
  ks.sort((a, b) => (Number(o[b] && o[b].luc) || 0) - (Number(o[a] && o[a].luc) || 0));
  const out: Dict = {};
  for (const k of ks.slice(0, MAX_KEPT_MODELS)) out[k] = o[k];
  return out;
}
function normalizeModels(v: any) {
  const o = v && typeof v === 'object' ? v : {};
  const out: Dict = {};
  for (const k of Object.keys(o)) if (o[k] && typeof o[k] === 'object') out[k] = o[k];
  return pruneModels(out);
}

/** EVERY ledger, the one and only list: startup, the external store and server.js all read it. A ledger that is missing here is
 *  written fine but lost when READ BACK, silently (30.11.2026: report sets were wiped by every deploy that way).
 *    base   the app source has a first version of it (acl.json, schedule.json, external.json next to server.js)
 *    join   how the store's copy meets the one in memory: 'replace' · 'merge' = entry by entry, the store wins ·
 *           'blank' = only while the one in memory is empty. applyBooks also runs when someone presses Sync midway; replacing a log
 *           then would erase what this session just recorded
 *    shape  a file from disk or the store is outside data: put into the right shape before use */
const LEDGERS = [
  { file: 'acl.json', name: 'acl', empty: {} as Dict, join: 'merge', base: true },
  { file: 'schedule.json', name: 'sched', empty: {} as Dict, join: 'merge', base: true },
  { file: 'versions.json', name: 'versions', empty: {} as Dict, join: 'merge' },
  { file: 'external.json', name: 'external', empty: [] as any[], join: 'replace', base: true },
  { file: 'reports.json', name: 'reportsBook', empty: [] as any[], join: 'replace' },
  { file: 'trash.json', name: 'trash', empty: [] as any[], join: 'replace' },
  { file: 'pending.json', name: 'pendingPkg', empty: {} as Dict, join: 'replace' },
  { file: 'titles.json', name: 'titles', empty: {} as Dict, join: 'merge' },
  { file: 'codes.json', name: 'codes', empty: {} as Dict, join: 'merge' },
  { file: 'groups.json', name: 'groupBook', empty: {} as Dict, join: 'replace' },
  { file: 'sets.json', name: 'bos', empty: {} as Dict, join: 'replace' },
  { file: 'grants.json', name: 'grantBook', empty: {} as Dict, join: 'replace' },
  { file: 'seen.json', name: 'visits', empty: {} as Dict, join: 'merge' },
  { file: 'admins.json', name: 'addedAdmins', empty: [] as any[], join: 'replace' },
  { file: 'usage.json', name: 'opens', empty: null, join: 'blank', shape: normalizeOpens, isBlank: (v: Dict) => !v.tong && !v.dong.length },
  { file: 'builds.json', name: 'buildBook', empty: null, join: 'blank', shape: normalizeBuilds, isBlank: (v: Dict) => !v.dong.length },
  { file: 'models.json', name: 'modelBook', empty: {} as Dict, join: 'blank', shape: normalizeModels, isBlank: (v: Dict) => !Object.keys(v).length },
  { file: 'boots.json', name: 'bootBook', empty: null, join: 'blank', shape: normalizeBoots, isBlank: (v: Dict) => !v.dong.length },
  { file: 'kinds.json', name: 'kindBook', empty: {} as Dict, join: 'replace', shape: (v: any) => Object.assign({}, DEFAULT_KINDS, normalizeKinds(v)) },
  { file: 'tags.json', name: 'kindOfBook', empty: {} as Dict, join: 'replace', shape: normalizeKindOf },
  { file: 'heaps.json', name: 'heaps', empty: {} as Dict, join: 'merge' },
  { file: 'snapshots.json', name: 'snaps', empty: {} as Dict, join: 'merge' },
  { file: 'approvals.json', name: 'approvals', empty: { on: false, log: [] as any[] }, join: 'replace' },
  { file: 'profiles.json', name: 'profiles', empty: {} as Dict, join: 'merge' },
  { file: 'access-requests.json', name: 'asks', empty: {} as Dict, join: 'replace' },
];
const BOOKS = LEDGERS.map((l) => l.file);

/** At startup: every ledger from disk, over the copy in the app source when there is one. */
function loadBooks() {
  books.DATA = process.env.DATA_DIR || path.join(ctx.WORK, '_data');
  books.EPHEMERAL = !process.env.DATA_DIR;
  fs.mkdirSync(books.DATA, { recursive: true });
  for (const l of LEDGERS) {
    const empty = structuredClone(l.empty), base = l.base ? readJson(path.join(ctx.ROOT, l.file), empty) : empty;
    const own = readJson(path.join(books.DATA, l.file), l.join === 'merge' ? structuredClone(l.empty) : base);
    const v = l.base && l.join === 'merge' ? Object.assign({}, base, own) : own;
    books[l.name] = l.shape ? l.shape(v) : v;
  }
}

/** The ledgers fetched from the external store, joined with the ones in memory. Called at startup, after the download, and by Sync. */
function applyBooks(stored: Dict) {
  if (!stored) return;
  for (const l of LEDGERS) {
    const v = stored[l.file];
    if (!v || (l.join === 'blank' && !l.isBlank!(books[l.name]))) continue;
    books[l.name] = l.shape ? l.shape(v) : l.join === 'merge' ? Object.assign({}, books[l.name], v) : v;
    writeJson(path.join(books.DATA, l.file), books[l.name], false);
  }
}

export {
  ctx, connect, books, BOOKS, loadBooks, applyBooks, DATE_RE, VER_RE, EMAIL_RE, readJson, writeJson, markReady, storeBook, aclFile, versionsFile,
  schedFile, externalFile, trashFile, pendingFile, titlesFile, heapsFile, snapsFile, asksFile, approvalsFile, profilesFile, codesFile, groupsFile, setsFile, grantsFile, visitsFile,
  addedAdminsFile, opensFile, buildsFile, bootsFile, kindsFile, kindOfFile, modelFile, reportsBookFile, OPEN_ROWS, BUILD_ROWS, BUILDS_PER_REPORT,
  MAX_BOOTS, DEFAULT_KINDS, KIND_ID_RE, LETTER_TO_ID, kindSlug, pruneModels,
};
