// backfill.ts — refresh many past dates with one request (R4). One date at a time, newest first, so the normal schedule and the
// people pressing Refresh are never stuck behind a month of old days. The job survives a restart of the app.
//   plan(user, id, from, to, replace) → what would run, what is skipped and why; nothing starts
//   start(...) / stop(id) / info(id)     · done(job, outcome) is called by build-queue.js after every build

import type { Dict, User } from '../types/core.js';
import fs = require('node:fs');
import path = require('node:path');
import P = require('./period.js');
const MAX_DAYS = 366, FAILS = 3;
let ctx: any = null, book: Dict = {};     // id → { dates, i, ok, fail, skipped, by, reason, replace, at, stopped, error }
const bookFile = () => path.join(ctx.DATA, 'backfill.json');
const saveBook = () => (require('../lib/atomic.js') as typeof import('../lib/atomic.js')).writeFile(bookFile(), JSON.stringify(book));
const isRunning = (j: Dict) => !!j && !j.stopped && j.i < j.dates.length;

function plan(user: User, id: string, from: string, to: string, replace: any) {
  const c = ctx.cockpit, spec = c.specOf(id), refuse = (why: string) => ({ allowed: false, why, dates: [] as any[], existing: [] as any[], dropped: [] as any[] });
  if (!P.KEY_RE.test(String(from)) || !P.KEY_RE.test(String(to)) || isNaN(Date.parse(from)) || isNaN(Date.parse(to))) return refuse('Select a start date and an end date.');
  if (!P.applies(spec)) return refuse('This report does not read a connection. Past dates cannot be refreshed.');
  if (!c.isSnap(id)) return refuse('This report keeps only its latest data. Turn on Snapshots to keep past dates.');
  const h = P.history(spec);
  if (h === false) return refuse('Past dates cannot be refreshed: the source provides only its current state.');
  if (h === null) return refuse('No reporting period is defined for this report, so past dates could show today\'s numbers. Add the "period" block to its package.');
  if (from > to) return refuse('The start date is after the end date.');
  if ((Date.parse(to) - Date.parse(from)) / P.DAY >= MAX_DAYS) return refuse(`Select at most ${MAX_DAYS} days.`);
  const newest = P.keyNow(spec), all = new Set<any>();
  for (let t = Date.parse(to); t >= Date.parse(from); t -= P.DAY) { const k = P.snap(spec, new Date(t).toISOString().slice(0, 10)); if (k < newest) all.add(k); }
  const ps = c.listPeriods(id), onDisk = new Set<any>(ps.map((p: Dict) => p.date)), lockedDays = new Set<any>(ps.filter((p: Dict) => p.lock).map((p: Dict) => p.date));
  const existing = [...all].filter((k) => onDisk.has(k) || ps.some((p: Dict) => p.day === k)), locked = [...all].filter((k) => lockedDays.has(k));
  let dates = [...all].filter((k) => !lockedDays.has(k) && (replace || !existing.includes(k)));
  // Only MAX_PERIODS days are kept: a date that would be pruned straight away is a query paid for nothing.
  const keepDays = new Set<any>([...new Set<any>(ps.map((p: Dict) => p.day).concat(dates))].sort().reverse().slice(0, c.MAX_PERIODS));
  const dropped = dates.filter((k) => !keepDays.has(k));
  dates = dates.filter((k) => keepDays.has(k));
  const sec = Number((ctx.state[id] || {} as Dict).buildSec) || 0;
  const out = { allowed: true, why: '', dates, existing, locked, dropped, keeps: c.MAX_PERIODS, seconds: dates.length * Math.max(1, sec) };
  if (replace && existing.length && !c.canOwn(user, id)) return Object.assign(out, { allowed: false, why: 'Only the report owner can replace the data of a past period.' });
  if (!dates.length) return Object.assign(out, { allowed: false, why: dropped.length ? `The selected dates are older than the ${c.MAX_PERIODS} most recent days retained.` : 'All selected dates already have a version.' });
  if (isRunning(book[id])) return Object.assign(out, { allowed: false, why: 'A refresh of past dates is already in progress.' });
  return out;
}
function start(user: User, id: string, from: any, to: any, replace: any, reason: any) {
  const p = plan(user, id, from, to, replace);
  if (!p.allowed) return p;
  book[id] = { dates: p.dates, i: 0, ok: 0, fail: 0, lien: 0, by: user.email, reason: String(reason || '').slice(0, 200), replace: !!replace, at: Date.now() };
  saveBook();
  ctx.note(id, `${user.email} asked to refresh ${p.dates.length} past date(s), ${p.dates[p.dates.length - 1]} → ${p.dates[0]}${reason ? ` — reason: ${book[id].reason}` : ''}`);
  runNext(id);
  return p;
}
/** Start the next date. Same build already running (or the date was locked meanwhile): step over it. */
function runNext(id: string) {
  const j = book[id];
  while (isRunning(j)) {
    const k = j.dates[j.i], existing = ctx.cockpit.hasPeriod(id, k);
    if (ctx.enqueue(id, { runDate: k, by: j.by, backfill: true, giu: j.replace && existing ? { by: j.by, reason: j.reason || 'bulk refresh of past dates' } : null })) return;
    j.i++; j.skipped = (j.skipped || 0) + 1;
  }
  if (j) { saveBook(); if (!j.stopped) ctx.note(id, `past dates done: ${j.ok} refreshed${j.fail ? `, ${j.fail} failed` : ''}`); }
}
function done(job: Dict, result: Dict) {
  const j = book[job.id];
  if (!job.backfill || !j || j.dates[j.i] !== job.runDate) return;
  j.i++;
  if (result.ket === 'ok') { j.ok++; j.lien = 0; } else if (result.ket === 'dung') { j.stopped = true; } else { j.fail++; j.lien++; }
  if (j.lien >= FAILS) { j.stopped = true; j.error = `stopped after ${FAILS} consecutive failures`; ctx.note(job.id, `past dates: ${j.error}`); }
  saveBook();
  runNext(job.id);
}
function stop(id: string, by: any) {
  const j = book[id];
  if (!isRunning(j)) return false;
  j.stopped = true; saveBook();
  ctx.note(id, `${by} stopped refreshing past dates (${j.ok} of ${j.dates.length} done)`);
  return true;
}
function info(id: string) {
  const j = book[id];
  if (!j || (!isRunning(j) && Date.now() - j.at > P.DAY)) return null;
  return { total: j.dates.length, done: j.i, ok: j.ok, fail: j.fail, running: isRunning(j), current: isRunning(j) ? j.dates[j.i] : '', by: j.by, error: j.error || '' };
}
function init(c: any) { ctx = c; try { book = JSON.parse(fs.readFileSync(bookFile(), 'utf8')) || {}; } catch { book = {}; } }
/** After start-up: go on with what was not finished. */
function resume() { for (const id of Object.keys(book)) if (ctx.state[id] && isRunning(book[id])) runNext(id); }
export { init, plan, start, stop, info, done, resume };
