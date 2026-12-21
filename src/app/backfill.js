// backfill.js — refresh many past dates with one request (R4). One date at a time, newest first, so the normal schedule and the
// people pressing Refresh are never stuck behind a month of old days. The job survives a restart of the app.
//   plan(user, id, from, to, replace) → what would run, what is skipped and why; nothing starts
//   start(...) / stop(id) / info(id)     · done(job, outcome) is called by server.js after every build
'use strict';
const fs = require('fs');
const path = require('path');
const P = require('./period.js');
const MAX_DAYS = 366, FAILS = 3;
let ctx = null, so = {};     // id → { dates, i, ok, fail, skipped, by, reason, replace, at, stopped, error }
const tep = () => path.join(ctx.DATA, 'backfill.json');
const ghi = () => require('./atomic.js').writeFile(tep(), JSON.stringify(so));
const dangChay = (j) => !!j && !j.stopped && j.i < j.dates.length;

function plan(user, id, from, to, replace) {
  const c = ctx.cockpit, spec = c.specOf(id), khong = (why) => ({ allowed: false, why, dates: [], existing: [], dropped: [] });
  if (!P.KEY_RE.test(String(from)) || !P.KEY_RE.test(String(to)) || isNaN(Date.parse(from)) || isNaN(Date.parse(to))) return khong('Select a start date and an end date.');
  if (!P.applies(spec)) return khong('This report does not read a connection. Past dates cannot be refreshed.');
  const h = P.history(spec);
  if (h === false) return khong('Past dates cannot be refreshed: the source provides only its current state.');
  if (h === null) return khong('No reporting period is defined for this report, so past dates could show today\'s numbers. Add the "period" block to its package.');
  if (from > to) return khong('The start date is after the end date.');
  if ((Date.parse(to) - Date.parse(from)) / P.DAY >= MAX_DAYS) return khong(`Select at most ${MAX_DAYS} days.`);
  const newest = P.keyNow(spec), all = new Set();
  for (let t = Date.parse(to); t >= Date.parse(from); t -= P.DAY) { const k = P.snap(spec, new Date(t).toISOString().slice(0, 10)); if (k < newest) all.add(k); }
  const ps = c.listPeriods(id), co = new Set(ps.map((p) => p.date)), khoa = new Set(ps.filter((p) => p.lock).map((p) => p.date));
  const existing = [...all].filter((k) => co.has(k) || ps.some((p) => p.day === k)), locked = [...all].filter((k) => khoa.has(k));
  let dates = [...all].filter((k) => !khoa.has(k) && (replace || !existing.includes(k)));
  // Only MAX_PERIODS days are kept: a date that would be pruned straight away is a query paid for nothing.
  const giu = new Set([...new Set(ps.map((p) => p.day).concat(dates))].sort().reverse().slice(0, c.MAX_PERIODS));
  const dropped = dates.filter((k) => !giu.has(k));
  dates = dates.filter((k) => giu.has(k));
  const sec = Number((ctx.state[id] || {}).buildSec) || 0;
  const ra = { allowed: true, why: '', dates, existing, locked, dropped, keeps: c.MAX_PERIODS, seconds: dates.length * Math.max(1, sec) };
  if (replace && existing.length && !c.canOwn(user, id)) return Object.assign(ra, { allowed: false, why: 'Only the report owner can replace the data of a past period.' });
  if (!dates.length) return Object.assign(ra, { allowed: false, why: dropped.length ? `The selected dates are older than the ${c.MAX_PERIODS} most recent days retained.` : 'All selected dates already have a version.' });
  if (dangChay(so[id])) return Object.assign(ra, { allowed: false, why: 'A refresh of past dates is already in progress.' });
  return ra;
}
function start(user, id, from, to, replace, reason) {
  const p = plan(user, id, from, to, replace);
  if (!p.allowed) return p;
  so[id] = { dates: p.dates, i: 0, ok: 0, fail: 0, lien: 0, by: user.email, reason: String(reason || '').slice(0, 200), replace: !!replace, at: Date.now() };
  ghi();
  ctx.note(id, `${user.email} asked to refresh ${p.dates.length} past date(s), ${p.dates[p.dates.length - 1]} → ${p.dates[0]}${reason ? ` — reason: ${so[id].reason}` : ''}`);
  tiep(id);
  return p;
}
/** Start the next date. Same build already running (or the date was locked meanwhile): step over it. */
function tiep(id) {
  const j = so[id];
  while (dangChay(j)) {
    const k = j.dates[j.i], co = ctx.cockpit.hasPeriod(id, k);
    if (ctx.enqueue(id, { runDate: k, by: j.by, backfill: true, giu: j.replace && co ? { by: j.by, reason: j.reason || 'bulk refresh of past dates' } : null })) return;
    j.i++; j.skipped = (j.skipped || 0) + 1;
  }
  if (j) { ghi(); if (!j.stopped) ctx.note(id, `past dates done: ${j.ok} refreshed${j.fail ? `, ${j.fail} failed` : ''}`); }
}
function done(job, kq) {
  const j = so[job.id];
  if (!job.backfill || !j || j.dates[j.i] !== job.runDate) return;
  j.i++;
  if (kq.ket === 'ok') { j.ok++; j.lien = 0; } else if (kq.ket === 'dung') { j.stopped = true; } else { j.fail++; j.lien++; }
  if (j.lien >= FAILS) { j.stopped = true; j.error = `stopped after ${FAILS} consecutive failures`; ctx.note(job.id, `past dates: ${j.error}`); }
  ghi();
  tiep(job.id);
}
function stop(id, by) {
  const j = so[id];
  if (!dangChay(j)) return false;
  j.stopped = true; ghi();
  ctx.note(id, `${by} stopped refreshing past dates (${j.ok} of ${j.dates.length} done)`);
  return true;
}
function info(id) {
  const j = so[id];
  if (!j || (!dangChay(j) && Date.now() - j.at > P.DAY)) return null;
  return { total: j.dates.length, done: j.i, ok: j.ok, fail: j.fail, running: dangChay(j), current: dangChay(j) ? j.dates[j.i] : '', by: j.by, error: j.error || '' };
}
function init(c) { ctx = c; try { so = JSON.parse(fs.readFileSync(tep(), 'utf8')) || {}; } catch { so = {}; } }
/** After start-up: go on with what was not finished. */
function resume() { for (const id of Object.keys(so)) if (ctx.state[id] && dangChay(so[id])) tiep(id); }
module.exports = { init, plan, start, stop, info, done, resume };
