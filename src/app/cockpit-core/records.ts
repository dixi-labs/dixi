// cockpit-core/records.ts — what happened: report opens, refresh runs, starts of the app, and the data model of each refresh.

import type { Dict } from '../types/core.js';
import path = require('node:path');
import { mail } from '../lib/http-util.js';
import runtimes = require('../reports/runtimes.js');
import {
  ctx, books, readJson, writeJson, VER_RE, OPEN_ROWS, BUILD_ROWS, BUILDS_PER_REPORT, MAX_BOOTS, pruneModels, opensFile, buildsFile, bootsFile,
  modelFile,
} from './books.js';

// ── report opens ─────────────────────────────────────────────────────────────
// books.opens.dong answers «slow because uncompressed or because of CPU», .ngay «who opens what most» without keeping every row.
// Disk is WORK, so it only lives until the next deploy: the copy on the store is the real one. Each push there is one network
// call, so pushes wait 30 seconds and go together.
const OPEN_DAYS = 120;
const OPEN_SAVE_MS = 30000;
let opensTimer: any = null;
// The whole book is one file (120 days × report × person), so writing it on EVERY open made opening reports slower the more
// people used Dixi: at most one write every 2 seconds, and what is left when the process ends normally.
const OPEN_DISK_MS = 2000;
let opensSavedAt = 0, opensDue: any = null;
function saveOpens() {
  if (opensDue) return;
  const write = () => { opensDue = null; opensSavedAt = Date.now(); writeJson(opensFile(), books.opens, false); };
  const wait = opensSavedAt + OPEN_DISK_MS - Date.now();
  if (wait <= 0) return write();
  opensDue = setTimeout(write, wait);
}
process.on('exit', () => { if (opensDue) writeJson(opensFile(), books.opens, false); });
function logOpen(o: Dict) {
  books.opens.tong++;
  books.opens.dong.push(o);
  if (books.opens.dong.length > OPEN_ROWS) books.opens.dong = books.opens.dong.slice(-OPEN_ROWS);
  if (o && o.status === 200) {                 // 304 reuses an already-downloaded copy, not counted as an open
    const day = String(o.lucVN || '').slice(0, 10) || ctx.vnDate();
    const b = books.opens.ngay[day] || (books.opens.ngay[day] = {});
    const t = b[o.id] || (b[o.id] = {});
    const ai = mail(o.ai) || '?';
    t[ai] = (t[ai] || 0) + 1;
    const ds = Object.keys(books.opens.ngay).sort();
    for (const n of ds.slice(0, Math.max(0, ds.length - OPEN_DAYS))) delete books.opens.ngay[n];
  }
  saveOpens();                                    // disk: at most every 2 seconds
  if (!opensTimer) {                              // store: batched
    opensTimer = setTimeout(() => {
      opensTimer = null;
      if (ctx && ctx.store && ctx.store.putBook) ctx.store.putBook('usage.json', books.opens);
    }, OPEN_SAVE_MS);
    if (opensTimer.unref) opensTimer.unref();        // this timer must not keep the process alive
  }
}
/** Opens BEFORE the ledger existed (03.12.2026 10:55), read by hand from a screenshot of the Usage page.
 *  Kept in the source, NOT imported into the ledger: the ledger gets overwritten by `applyBooks` when loading from the store, while
 *  a constant in the source is never lost and anyone can trace its origin. There are only two
 *  TOTAL tables — no (report × person) pairs, so individual rows cannot be rebuilt, and they are not
 *  made up either. The file documents how it was read and what is uncertain; see `usage-seed.json`. */
let oldOpens: any = null;
function readOldOpens() {
  if (oldOpens === null) oldOpens = readJson(path.join(ctx.ROOT, 'usage-seed.json'), false) || false;
  return oldOpens || null;
}
const openLog = () => ({ tong: books.opens.tong, dong: books.opens.dong, ngay: books.opens.ngay, truoc: readOldOpens() });

// ── refresh runs ─────────────────────────────────────────────────────────────
// `state[id]` only knows the latest run, so it cannot answer «since when has it been getting slower». Kept: the 400 latest runs, and
// the latest 100 of EVERY report (30 days of a report that runs three times a day).
const BUILD_SAVE_MS = 20000;
let buildsTimer: any = null;
/** builds.js calls this exactly ONCE per build run, in the `finally` branch. Done, failed or stopped
 *  all get recorded: «failed at 3 a.m.» is also something you need to see when looking for when it got slower. */
function logBuild(o: Dict) {
  books.buildBook.dong.push({
    id: String(o.id || ''), ky: String(o.ky || ''),
    batDau: Number(o.batDau) || 0, xong: Number(o.xong) || Date.now(),
    giay: Number(o.giay) || 0, mb: Number(o.mb) || 0, dinhMb: Number(o.dinhMb) || 0,
    by: String(o.by || ''), ket: String(o.ket || 'ok'), loi: String(o.loi || '').slice(0, 160),
  });
  books.buildBook.dong = runtimes.keep(books.buildBook.dong, BUILD_ROWS, BUILDS_PER_REPORT);
  writeJson(buildsFile(), books.buildBook, false);
  if (!buildsTimer) {
    buildsTimer = setTimeout(() => {
      buildsTimer = null;
      if (ctx && ctx.store && ctx.store.putBook) ctx.store.putBook('builds.json', books.buildBook);
    }, BUILD_SAVE_MS);
    if (buildsTimer.unref) buildsTimer.unref();
  }
}
const buildLog = () => books.buildBook.dong;

// ── starts of the app ────────────────────────────────────────────────────────
// Each start and each uncaught error is one row: a death wipes all memory, so this is the only way to see «it restarts on its own».
// Pushed to the store IMMEDIATELY: a row written while dying would never arrive 20 seconds later.
function logBoot(result: any, note: any) {
  books.bootBook.dong.push({ at: Date.now(), ket: String(result || ''), ghi: String(note || '').slice(0, 200) });
  if (books.bootBook.dong.length > MAX_BOOTS) books.bootBook.dong = books.bootBook.dong.slice(-MAX_BOOTS);
  try { writeJson(bootsFile(), books.bootBook, false); } catch (e) { /* disk broken, never mind */ }
  try { if (ctx && ctx.store && ctx.store.putBook) ctx.store.putBook('boots.json', books.bootBook); } catch (e) { /* ignore */ }
}
const bootLog = () => books.bootBook.dong;

// ── data model of each refresh ───────────────────────────────────────────────
// Datasets, row counts, columns, source and date window. For a report uploaded by hand it comes from reading the HTML (datamodel.js).
const MODEL_SAVE_MS = 20000;
let modelTimer: any = null;
const modelKey = (id: string, period: any) => `${id}|${String(period).slice(0, 10)}`;   // the runs of one day share an entry
function saveModel(id: string, period: any, m: Dict) {
  if (!m || !VER_RE.test(String(period))) return;
  books.modelBook[modelKey(id, period)] = Object.assign({}, m, { luc: Number(m.luc) || Date.now() });
  books.modelBook = pruneModels(books.modelBook);
  writeJson(modelFile(), books.modelBook, false);
  if (!modelTimer) {
    modelTimer = setTimeout(() => {
      modelTimer = null;
      if (ctx && ctx.store && ctx.store.putBook) ctx.store.putBook('models.json', books.modelBook);
    }, MODEL_SAVE_MS);
    if (modelTimer.unref) modelTimer.unref();
  }
}
const modelOf = (id: string, period: string) => books.modelBook[modelKey(id, period)] || null;
/** Which periods of this report already have a data model — so the UI can offer to rebuild exactly the missing ones. */
const modelPeriods = (id: string) => Object.keys(books.modelBook)
  .filter((k) => k.slice(0, k.lastIndexOf('|')) === id)
  .map((k) => k.slice(k.lastIndexOf('|') + 1))
  .sort((a, b) => (a < b ? 1 : -1));

export { logOpen, openLog, logBuild, buildLog, logBoot, bootLog, saveModel, modelOf, modelPeriods };
