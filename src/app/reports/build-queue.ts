// build-queue.ts — which refresh starts when: the queue with its memory budget, Stop, the daily schedule with its retries, and
// reports added from the store. The refresh itself is in builds.js.

import type { Dict } from '../types/core.js';
import fs = require('node:fs');
import path = require('node:path');
import cockpit = require('../cockpit.js');
import tz = require('../lib/tz.js');
import period = require('./period.js');
import backfill = require('./backfill.js');

export = (server: Dict) => {
  const {
    WORK, REPORTS, vnDate, state, newState, findReport, note, heapOf, runOf, procOf, buildOne,
  } = server;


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
  const queue: any[] = [];
  const running = new Map();                       // "id|period" → { id, ky, dat } — dat = MB reserved
  const heapLevel = (r: any) => heapOf(r);
  /** Estimate the room a build will take.
   *  Takes the REAL PEAK of the latest build (measured, already recorded) plus a 25 % margin.
   *  `heapMb` is only the allowed CAP, not actual usage — a package may declare 2200 but
   *  peaks at 973 — so it is used only when there is no previous build to measure. */
  function waitEstimate(r: Dict) {
    const peakMb = Number((state[r.id] || {} as Dict).builtPeakMb) || 0;
    return peakMb ? Math.round(peakMb * 1.25) : heapLevel(r);
  }
  // The reservation is a number from the PAST — the running build may grow beyond it if this period has more data
  // than the previous one. `peakMb` is updated LIVE during the build, so take the larger of
  // the reservation and the measured peak: the budget shrinks itself when data grows, and the app stops
  // accepting new builds — instead of keeping the old number until the pod dies to find out.
  const reservedMb = () => [...running.values()]
    .reduce((a, j) => a + Math.max(j.dat, Number((runOf(j.id, j.ky) || {} as Dict).peakMb) || 0), 0);
  /** The period a run started now produces: today, or — when the package says so — yesterday or the end of last month. */
  function newestPeriod(r: Dict) {
    try { return period.keyNow(cockpit.specOf(r.id)); } catch (e) { return vnDate(); }
  }
  function enqueue(id: string, opts: Dict) {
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
      Promise.resolve(buildOne(r, job.runDate, job, { running, newestPeriod, mailReport }))
        .catch((e) => { console.log(`[${job.id}] build of period ${job.runDate} FAILED unexpectedly: ${(e && e.stack) || e}`); return { ket: 'loi' }; })
        .then((result) => afterRun(job, result || { ket: 'loi' }))
        .finally(() => { running.delete(key); pump(); });
    }
  }
  /** Stop a build. If it is still queued, remove it; if running, mark it cancelled and then kill
   *  the child process — `buildOne` sees the `huy` flag and records «stopped» instead of an error.
   *  Returns what was done, because «removed from the queue» and «killed a running build» are two different things
   *  and the person pressing the button needs to know which one just happened. */
  function stopBuild(id: string, period: any) {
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
    const out: any[] = [];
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
  // cockpit-core/schedule.js keeps the schedules (editable in the UI; default = REBUILD_AT daily); a day may have several runs. Here: which
  // of today's runs are done, due, waiting for another try. Kept in memory and re-read from the versions on disk, so a restart
  // neither repeats a run nor forgets one.
  //   · keep 'run': every run is its own version, YYYY-MM-DDTHHMM, and stands for its scheduled time even when it starts late.
  //   · keep 'day': one version a day, the last run counts — so only the latest due run matters.
  //   · a failed run (or one whose source was not loaded yet, period.max_lag_minutes) is tried again after 5, 15 and 45 minutes.
  const RETRY_MIN = String(process.env.DIXI_RETRY_MINUTES || '5,15,45').split(',').map(Number).filter((n) => n > 0 && n <= 720);
  const LATE_MS = 60 * 60000;                          // a run later than this can only stand for its time if the source has history
  /** Clock of one report: its own time zone or the installation's. → { tz, day, hhmm, now (local, getUTC*) } */
  function clockOf(id: string) {
    const z = period.tzOf(cockpit.specOf(id)), now = new Date(tz.toLocal(Date.now(), z)), s = now.toISOString();
    return { tz: z, now, day: s.slice(0, 10), hhmm: s.slice(11, 16) };
  }
  const slotMs = (day: string, t: any, z: any) => period.epoch(day, t, z);
  function scheduleOf(id: string) {
    const st = state[id], { day } = clockOf(id);
    if (!st.lich || st.lich.day !== day) st.lich = { day, slots: {} as Dict };
    return st.lich;
  }
  /** Is the run of `t` already on disk? */
  function hasSlot(r: Dict, t: any, keep: string) {
    const day = newestPeriod(r), ps = cockpit.listPeriods(r.id);
    if (cockpit.lockOf(r.id, keep === 'run' ? period.verKey(day, t) : day)) return true;      // final: nothing left to run
    if (keep === 'run') return ps.some((p: Dict) => p.date === period.verKey(day, t));
    const h = clockOf(r.id), dueAt = slotMs(h.day, t, h.tz);
    return ps.some((p: Dict) => p.day === day && p.at >= dueAt);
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
  function runSlot(r: Dict, t: any, x: Dict, keep: string) {
    const h = clockOf(r.id), asOf = slotMs(h.day, t, h.tz), lag = Date.now() - asOf, keepsHistory = period.history(cockpit.specOf(r.id)) === true;
    if (keep === 'run' && lag > LATE_MS && !keepsHistory) {
      // The app was down at 10:00 and this source only knows «now»: a version labelled 10:00 would be a lie. People still get
      // today's numbers, as the day's latest version.
      x.st = 'missed';
      note(r.id, `the ${t} run was missed by ${Math.round(lag / 60000)} minutes and its source keeps no history: not labelled ${t}`);
      if (!cockpit.listPeriods(r.id).some((p: Dict) => p.day === newestPeriod(r) && p.at > asOf)) enqueue(r.id, { by: 'auto schedule (late)' });
      return;
    }
    const runPeriod = keep === 'run' ? period.verKey(newestPeriod(r), t) : newestPeriod(r);
    // Same build already running (somebody pressed Refresh a moment ago): look again at the next tick.
    if (!enqueue(r.id, { runDate: runPeriod, by: 'auto schedule', slot: t, asOf: keepsHistory && (keep === 'run' || lag <= LATE_MS) ? asOf : 0 })) return;
    x.st = 'queued'; x.tries++;
  }
  /** After a build: a scheduled run that failed, or came back incomplete, is planned again. */
  function afterRun(job: Dict, result: Dict) {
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
  function slotsToday(id: string) {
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
  function mailReport(id: string, job: Dict) {
    const ds = cockpit.slotsOn(id, clockOf(id).now);
    return ds.length < 2 || job.slot === ds[ds.length - 1];
  }

  /** Register an app-built report taken from the book in the store (the package must already be on disk). */
  async function addReportFromStore(e: Dict) {
    if (state[e.id]) return false;
    const known = await cockpit.restorePkg(e.id, e.version);
    if (!known) { console.log(`[app] ${e.id}: could not get package ${e.version} from the store — skipped`); return false; }
    REPORTS.push(Object.assign({ id: e.id, title: e.title, dir: cockpit.pkgDirFor(e.id, e.version), tuKho: true }, e.heapMb ? { heapMb: e.heapMb } : {}));
    state[e.id] = newState();
    fs.mkdirSync(path.join(WORK, e.id), { recursive: true });
    console.log(`[app] app-built report from the store: ${e.id} (${e.version})`);
    return true;
  }

  return {
    running, newestPeriod, enqueue, stopBuild, building, runsNow, tick, slotsToday, addReportFromStore,
  };
};
