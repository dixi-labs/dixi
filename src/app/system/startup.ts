// startup.ts — what happens once the server listens: read the ledgers and builds back from the external store, put the reports,
// previews and packages in place, decide which reports have to refresh now, then start the clock.

import type { Dict } from '../types/core.js';
import fs = require('node:fs');
import path = require('node:path');
import cockpit = require('../cockpit.js');
import dbx = require('../datasources/dbx.js');
import tz = require('../lib/tz.js');
import backfill = require('../reports/backfill.js');

export = async (server: Dict) => {
  const {
    PORT, WORK, REBUILD_AT, REPORTS, TREE, previewId, vnDate, vnStamp, state, newState, note, newestPeriod, enqueue, tick, addReportFromStore,
  } = server;

  console.log(`dixi listening on port ${PORT}, ${REPORTS.length} reports, daily rebuild at ${REBUILD_AT} ${tz.name()}`);
  console.log(`file tree hash: ${TREE.combined} (${Object.keys(TREE.files).length} files)`);
  // This line must come AFTER the books in the store are loaded (applyBooks below) to continue
  // the old history — so here it is only written to disk temporarily; pushing to the store happens after applyBooks.

  // External store (Unity Catalog Volume): download the books and builds BEFORE deciding whether
  // to rebuild. This is what makes a deployment no longer cost 20 minutes of queries.
  const dbxState: Dict = {};
  if (dbx.enabled()) {
    console.log(`[dbx] external store ON: ${dbx.VOLUME_DIR}`);
    try {
      const books: Dict = {};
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
      try { cockpit.dropPending(e.id); } catch (x) { console.log(`[app] draft of ${e.id}: ${x.message}`); }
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
      if (state[x.id]) note(x.id, `startup: package ${x.v} is not in the store — refreshes stop until it is published again`);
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
    const currentPeriod = newestPeriod(r), thisPeriod = ps.find((x: Dict) => x.date === currentPeriod);
    const hasToday = !!thisPeriod && (currentPeriod === vnDate() || vnStamp(thisPeriod.at).slice(0, 10) === vnDate());
    if (ps.length) {
      const newest = ps.find((x: Dict) => x.date === cockpit.newestPeriod(r.id, ps)) || ps[0];   // listPeriods sorts the newest period first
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
};
