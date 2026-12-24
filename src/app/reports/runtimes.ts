// runtimes.ts — how long the refreshes of a report take (20.12.2026): for the Activity tab of a report and the Health page.
// Reads the rows of builds.json (cockpit-core/records.js logBuild); nothing new is stored.
//
// A run is SLOW when it took at least 3 times the usual time AND at least a minute longer. Without the second half, a
// report that takes 1 second would be «slow» at 3. «Usual» = the median of the runs before it, so one long run does not
// move the mark, and a report that has really become slower is the new normal after a while.

import type { Dict } from '../types/core.js';
const DAY = 86400000, WINDOW = 30 * DAY;
const TIMES = 3, EXTRA = 60000;        // slow = 3 × the median and a minute more
const NEED = 5, BEFORE = 30;           // runs needed before anything is called slow · runs the median looks back on
const BARS = 60;

const median = (a: any[]) => { if (!a.length) return null; const s = a.slice().sort((x: number, y: number) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2); };
const ms = (x: Dict) => (x.batDau && x.xong >= x.batDau ? x.xong - x.batDau : (x.giay || 0) * 1000);
const isSlow = (t: number, usual: number | null) => usual !== null && t >= usual * TIMES && t - usual >= EXTRA;

/** Each run of ONE report (oldest first) against the runs before it. */
function marks(rows: any[]) {
  const ok: number[] = [];
  return rows.map((x: Dict) => {
    const t = ms(x), usual = ok.length >= NEED ? median(ok.slice(-BEFORE)) : null, good = x.ket === 'ok';
    if (good) ok.push(t);
    return { at: x.xong || x.batDau, ms: t, ok: good, stopped: x.ket === 'dung', usual, slow: good && isSlow(t, usual) };
  });
}
/** `rows` = the runs of ONE report, oldest first. `since` = start of a run going on now (0 = none). */
function stats(rows: any, now: number, since: number) {
  const all = marks(rows), ok = all.filter((r: Dict) => r.ok).map((r: Dict) => r.ms);
  const runs = all.filter((r: Dict) => r.at >= now - WINDOW), done = runs.filter((r: Dict) => r.ok), times = done.map((r: Dict) => r.ms);
  const top = done.reduce((a: any, r: Dict) => (!a || r.ms > a.ms ? r : a), null), last = all[all.length - 1] || null;
  // Slower than before: the last 5 against the runs before them, half as long again and 10 seconds at least.
  const recent = times.length >= 2 * NEED ? median(times.slice(-NEED)) : null, earlier = recent === null ? null : median(times.slice(0, -NEED));
  const usualNow = ok.length >= NEED ? median(ok.slice(-BEFORE)) : null, going = since ? now - since : 0;
  return { runs: runs.slice(-BARS), count: runs.filter((r: Dict) => !r.stopped).length, errors: runs.filter((r: Dict) => !r.ok && !r.stopped).length,
    median: median(times), slowest: top && top.ms, slowestAt: top && top.at,
    rising: recent !== null && recent >= earlier * 1.5 && recent - earlier >= 10000 ? { from: earlier, to: recent } : null,
    slow: since && isSlow(going, usualNow) ? { ms: going, usual: usualNow, running: true } : !since && last && last.slow ? { ms: last.ms, usual: last.usual, at: last.at } : null };
}

/** The book keeps the latest `all` runs, and the latest `each` of every report: one that runs every few minutes does not
 *  push out the history of one that runs once a day. Order is kept. */
function keep(rows: any, all: number, each: number) {
  if (rows.length <= all) return rows;
  const perReport: Dict = {}, kept: any[] = [];
  for (let i = rows.length - 1; i >= 0; i--) { const id = rows[i].id; perReport[id] = (perReport[id] || 0) + 1; if (rows.length - i <= all || perReport[id] <= each) kept.push(rows[i]); }
  return kept.reverse();
}

/** «0.8 s» · «45 s» · «3 min 20 s» · «1 h 5 min». The same text on the server (alerts) and in the pages. */
function dixiDur(t: number | null | undefined) {
  if (t === null || t === undefined) return '—';
  var s = t / 1000; if (s < 9.95) return (Math.round(s * 10) / 10) + ' s';
  s = Math.round(s); if (s < 90) return s + ' s';
  var m = Math.floor(s / 60); if (m < 90) return m + ' min' + (s % 60 ? ' ' + (s % 60) + ' s' : '');
  return Math.floor(m / 60) + ' h' + (m % 60 ? ' ' + (m % 60) + ' min' : '');
}
/** «Took 12 min 5 s. The median is 3 min.» */
const slowText = (x: Dict) => `${x.running ? 'Running for' : 'Took'} ${dixiDur(x.ms)}. The median is ${dixiDur(x.usual)}.`;
export = { slowText, marks, stats, keep, median, ms, dur: dixiDur, CLIENT: dixiDur.toString() };
