// cockpit-core/schedule.ts — when a report refreshes by itself.

import type { Dict } from '../types/core.js';
import TZ = require('../lib/tz.js');
import PERIOD = require('../reports/period.js');
import { noQueries } from '../reports/appspec.js';
import { ctx, books, writeJson, schedFile } from './books.js';
import { specOf, isSnap } from './periods.js';

// ── run schedule ─────────────────────────────────────────────────────────────
// The schedule used to be fixed in env REBUILD_AT for EVERY report. Now each report has its own schedule,
// editable on the cockpit; lost when the pod restarts (unless a durable DATA_DIR is set),
// it then falls back to schedule.json in the source, and only then to REBUILD_AT.
const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;
/** List of integers in [lo,hi], deduplicated, sorted ascending. Also accepts a single number (old versions wrote `dow: 1`). */
function intList(v: any, min: number, hi: number) {
  const out = (Array.isArray(v) ? v : [v]).map(Number)
    .filter((n) => Number.isInteger(n) && n >= min && n <= hi);
  return [...new Set(out)].sort((a, b) => a - b);
}
const FREQ = ['daily', 'weekly', 'monthly'];
const NEVER: Dict = { daily: { enabled: false } };
const SCHED_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const MAX_DATES = 200;
/** Specific dates: only real calendar days ('2027-02-30' is dropped), deduplicated, sorted ascending, capped. */
function exactDates(v: any[]) {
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
function scheduleOf(id: string) {
  const s = noQueries(specOf(id)) ? NEVER : books.sched[id] || {};      // an app without queries has nothing to refresh
  const timeOr = (v: any, fallback: any) => (TIME_RE.test(String(v || '')) ? v : fallback);
  const baseTime = timeOr(s.time, ctx.REBUILD_AT);
  // Reading an old copy (only freq + time): the rule matching freq is enabled, the other two disabled.
  const current = !s.daily && !s.weekly && !s.monthly && !s.dates;
  const oldFreq = FREQ.indexOf(s.freq) >= 0 ? s.freq : 'daily';
  const wasOn = (name: any) => current && s.enabled !== false && oldFreq === name;
  const ruleOf = (name: string, raw: Dict): Dict => {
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
    keep: !isSnap(id) ? 'day' : PERIOD.keepOf({ keep: s.keep, daily: d, weekly: w, monthly: m, dates: sd }), savedAt: Number(s.savedAt) || 0,
    freq: freq || 'daily',
    time: chosen.time,
    dows: w.dows, doms: m.doms, dow: w.dows[0],
  };
}
function setSchedule(id: string, next: any) {
  const cur = scheduleOf(id);
  const timeOr = (v: any, fallback: any) => (TIME_RE.test(String(v || '')) ? v : fallback);
  // Also accept the old payload {freq, time, enabled} so an old UI build still open in
  // someone's browser does not corrupt the schedule.
  const oldPlan = !next.daily && !next.weekly && !next.monthly && !next.dates;
  const freqP = FREQ.indexOf(next.freq) >= 0 ? next.freq : 'daily';
  const readRule = (name: string, raw: Dict, defaultTime: any): Dict => {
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
  const dowsIn = oldPlan ? (next.dows !== undefined ? next.dows : next.dow) : (next.weekly || {} as Dict).dows;
  const domsIn = oldPlan ? (next.doms !== undefined ? next.doms : next.dom) : (next.monthly || {} as Dict).doms;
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
  const keep = ['run', 'day'].includes(next.keep) ? next.keep : (books.sched[id] || {} as Dict).keep;
  books.sched[id] = {
    daily: d, weekly: w, monthly: m, dates: sd, ...(keep ? { keep: keep } : {}), savedAt: Date.now(),
    // copy for old builds to read:
    enabled: !!freq, freq: freq || 'daily', time: chosen.time,
    dows: w.dows, doms: m.doms, dow: w.dows[0],
  };
  writeJson(schedFile(), books.sched);
  return scheduleOf(id);
}
/** Run times of today (or of the Vietnam day of `now`, already shifted) under the report's schedule. */
const slotsOn = (id: string, now: Dict) => PERIOD.slots(scheduleOf(id), now ? now.getTime() : TZ.toLocal(Date.now(), PERIOD.tzOf(specOf(id))));
/** The next run still ahead: { date, time }, or null when nothing is planned (at most 400 days ahead). */
function nextRun(id: string) {
  const s = scheduleOf(id), t0 = TZ.toLocal(Date.now(), PERIOD.tzOf(specOf(id))), hhmm = new Date(t0).toISOString().slice(11, 16);
  if (!s.enabled) return null;
  for (let i = 0; i < 400; i++) {
    const t = t0 + i * 86400000, x = PERIOD.slots(s, t).find((g) => i > 0 || g > hhmm);
    if (x) return { date: new Date(t).toISOString().slice(0, 10), time: x };
  }
  return null;
}

export { TIME_RE, MAX_DATES, exactDates, scheduleOf, setSchedule, slotsOn, nextRun };
