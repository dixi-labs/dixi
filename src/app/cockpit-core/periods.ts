// cockpit-core/periods.ts — the data of a report: one file per refresh in WORK/<id>/periods/<date>.html, which one is official, what is
// kept, locked, replaced or pruned, how fresh it is, and what a refresh of a date would do.

import type { Dict, User } from '../types/core.js';
import fs = require('node:fs');
import path = require('node:path');
import filecache = require('../lib/filecache.js');
import PERIOD = require('../reports/period.js');
import { ctx, books, readJson, writeJson, VER_RE, snapsFile } from './books.js';
import { canOwn } from './access.js';
import samples = require('./samples.js');
import { activePkgDir, closedVersion, packageOf } from './packages.js';

// Keep few periods: a large report is ~42 MB per copy, and a build also needs a few hundred MB of temp disk for raw JSON.
const MAX_PERIODS = Math.max(1, Number(process.env.MAX_PERIODS || 3));      // days with data kept per report
const KEEP_RUNS_DAYS = Math.max(1, Number(process.env.DIXI_KEEP_RUNS_DAYS || 14));   // how long EVERY run of a day is kept; then the last one
const KEEP_OLD_DAYS = Math.max(1, Number(process.env.DIXI_KEEP_REPLACED_DAYS || 30)); // versions of past dates replaced on purpose

// ── snapshots: keep the periods, or only the latest data ─────────────────────
/** A report marked «snapshot» keeps a version per period (per run when its schedule says so). Any other report has ONE copy, the
 *  latest: a refresh replaces it and its links carry no ?period=. Not chosen yet = marked when its schedule was told to keep every
 *  run. A preview keeps what it is asked to build, so a past date can be tried before publishing. */
function isSnap(id: string) {
  if (/-preview$/.test(id)) return true;
  const c = books.snaps[id];
  return c ? !!c.on : (books.sched[id] || {} as Dict).keep === 'run';
}
/** Turning it off deletes nothing: versions kept so far stay until somebody deletes them. Turning it on makes the current copy the
 *  first kept period. */
function setSnap(id: string, on: any, by: any) {
  if (on) for (const p of listPeriods(id)) if (p.only) { const m = readJson(periodMeta(id, p.date), {}) || {}; delete m.only; writeJson(periodMeta(id, p.date), m, false); }
  books.snaps[id] = { on: !!on, by, at: Date.now() };
  writeJson(snapsFile(), books.snaps);
  periodCache.delete(id);
  ctx.state[id].activePeriod = activePeriod(id);
}

// ── data periods ─────────────────────────────────────────────────────────────
const periodsDir = (id: string) => path.join(ctx.WORK, id, 'periods');
const periodPath = (id: string, d: string) => path.join(periodsDir(id), `${d}.html`);
// Each period carries a small file recording the REAL BUILD TIME. Without it only the file mtime is left,
// and after downloading from the store that is the download time — showing up as "built at 04:21", flat wrong.
const periodMeta = (id: string, d: string) => path.join(periodsDir(id), `${d}.json`);

// The list is asked for several times per report on every poll of every open page, and a log of 14 days × several runs is
// hundreds of small files. So it is kept for 10 seconds (1 second right after a change), as long as the folder did not change;
// every write below drops it.
const periodCache = new Map();                            // id → { mt, at, ds }
function listPeriods(id: string) {
  let mt = 0;
  try { mt = fs.statSync(periodsDir(id)).mtimeMs; } catch { periodCache.delete(id); return []; }
  const c = periodCache.get(id);
  if (c && c.mt === mt && Date.now() - c.at < (Date.now() - mt < 5000 ? 1000 : 10000)) return c.ds.slice();
  const ds = readPeriods(id);
  periodCache.set(id, { mt, at: Date.now(), ds });
  return ds.slice();
}
function readPeriods(id: string) {
  let names: any[] = [];
  try { names = fs.readdirSync(periodsDir(id)); } catch { return []; }
  const ds = names.filter(n => n.endsWith('.html') && VER_RE.test(n.slice(0, -5)))
    .map(n => {
      const d = n.slice(0, -5);
      let st = null;
      try { st = fs.statSync(periodPath(id, d)); } catch { /* just deleted */ }
      if (!st) return null;
      const m = filecache.json(periodMeta(id, d));
      const period = m && m.period, mainTo = period && period.main && period.main.to;
      return { date: d, day: d.slice(0, 10), time: PERIOD.timePart(d), bytes: st.size, at: (m && m.builtAt) || st.mtimeMs, nguon: (m && m.nguon) || '',
        slot: (m && m.slot) || '', by: (m && m.by) || '', partial: !!(period && period.partial), lock: (m && m.lock) || null, only: !!(m && m.only), moc: mainTo ? Date.parse(mainTo) : 0,
        sha: (m && m.sha256) || '', text: (m && m.period && m.period.text) || '' };
    })
    .filter(Boolean)
    // Newest first: by day, then by how far the numbers go, then by when they were read (a 10:00 run caught up at 11:30 is
    // older than the 11:15 one somebody started by hand).
    .sort((a, b) => (a!.day !== b!.day ? (a!.day < b!.day ? 1 : -1) : (b!.moc || b!.at) - (a!.moc || a!.at) || b!.at - a!.at));
  const counts: Dict = {};
  ds.forEach((p) => { counts[p!.day] = (counts[p!.day] || 0) + 1; });
  // Name for people, next to the day: the scheduled time, or — when the day has other versions — when it was read.
  ds.forEach((p: any) => { p.ten = p!.time || (counts[p!.day] > 1 ? `${p!.slot ? '' : 'latest '}${ctx.vnStamp(p!.at).slice(11, 16)}` : ''); delete p!.moc; });
  return ds;
}

/** The newest period the CURRENT package can have made. A package that covers closed days (yesterday, last month) never makes
 *  today's period; one left behind by an older package must not win just because its date is later. */
function newestPeriod(id: string, ps: any[]) {
  const s = specOf(id);
  if (!s || PERIOD.untilOf(s) === 'now') return ps[0].date;
  const k = PERIOD.keyNow(s);
  return (ps.find((p: Dict) => p.day <= k) || ps[0]).date;
}
/** The period that is currently official: the hand-picked period if its file still exists, otherwise the latest. */
function activePeriod(id: string) {
  const ps = listPeriods(id);
  if (!ps.length) return '';
  // Only the latest data: the copy saved last, whatever date it carries. None saved that way yet = the newest one.
  if (!isSnap(id)) { const last = ps.filter((p: Dict) => p.only).sort((a: Dict, b: Dict) => b.at - a.at)[0]; return last ? last.date : newestPeriod(id, ps); }
  const want = ctx.state[id] && ctx.state[id].activePeriod;
  return want && ps.some((p: Dict) => p.date === want) ? want : newestPeriod(id, ps);
}
function activePath(id: string) {
  const d = activePeriod(id);
  return d ? periodPath(id, d) : '';
}
/** File path to serve: ?period=… if present and valid, otherwise the official copy. */
function resolvePath(id: string, period: any) {
  const k = resolveKey(id, period);
  return k ? periodPath(id, k) : '';
}
/** The version a link means: exactly that one when it exists; a plain date with only scheduled versions = the newest of that
 *  day, so «?period=2026-12-19» keeps working. Empty = the official copy. '' when there is nothing. */
function resolveKey(id: string, period: any) {
  if (!period) return activePeriod(id);
  if (!VER_RE.test(period)) return '';
  if (fs.existsSync(periodPath(id, period))) return period;
  const p = period.length === 10 && listPeriods(id).find((x: Dict) => x.day === period);
  return p ? p.date : '';
}
/** builds.js calls this after a build: moves report.html into the period store, then prunes old periods. */
/** `luc` = the REAL build time, used when this period was brought over from elsewhere rather than just built. */
/** `tin` = what this build covers (period.js payload), null for reports without a connection. */
function savePeriod(id: string, runDate: any, builtFile: any, source: string, at?: any, info?: any, o?: any) {
  o = o || {};                                       // { slot, by } of a scheduled run; { giu: { by, reason } } = keep what is replaced; { closed } = see isClosed
  const d = VER_RE.test(String(runDate)) ? runDate : ctx.vnDate(), snap = isSnap(id);
  fs.mkdirSync(periodsDir(id), { recursive: true });
  const dst = periodPath(id, d);
  if (o.giu && fs.existsSync(dst)) { try { keepOldBuild(id, d, o.giu); } catch (e) { ctx.note(id, `could not keep the replaced version of ${d}: ${e.message}`); } }
  fs.rmSync(dst, { force: true });
  fs.rmSync(`${dst}.gz`, { force: true });          // the old period's compressed copy is no longer valid
  if (ctx.rls) ctx.rls.drop(id, d);                  // and so is its row-level security data (rls.js): never serve stale rows
  fs.renameSync(builtFile, dst);
  // The period's birth certificate: real build time and where it came from. Travels with the file to the store.
  writeJson(periodMeta(id, d), { builtAt: at || Date.now(), bytes: fs.statSync(dst).size, nguon: source || 'app build', ...(snap ? {} : { only: true }), ...(o.slot ? { slot: o.slot } : {}), ...(o.by ? { by: o.by } : {}), ...(o.so ? { so: o.so } : {}), ...((o.closed === undefined ? closedVersion(id) : o.closed) ? { closed: true } : {}), ...(info ? { period: info } : {}) }, false);
  periodCache.delete(id);
  if (!snap) {
    // The copy this one replaces goes away. Versions kept while the report was a snapshot (no `only`) are not touched.
    const g = pinPeriod(id, true);
    listPeriods(id).forEach((p: Dict) => { if (p.only && p.date !== d && !g.has(p.date)) removePeriod(id, p.date); });
    if (ctx.state[id]) ctx.state[id].activePeriod = d;
    pruneBuilds(id);
    return d;
  }
  // «Latest» is one place: the copy somebody refreshed by hand steps aside once a scheduled run of the same day goes further.
  // Only a scheduled run does that: a file uploaded for 10:00 leaves the file of that day alone.
  if (o.slot && d.length > 10 && hasPeriod(id, d.slice(0, 10))) {
    const ds = listPeriods(id), sameDay = ds.findIndex((p: Dict) => p.date === d.slice(0, 10)), idx = ds.findIndex((p: Dict) => p.date === d);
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
function pinPeriod(id: string, notOfficial?: any) {
  const g = new Set<any>((ctx.pinned ? ctx.pinned(id) : []) || []);
  const st = ctx.state[id];
  if (!notOfficial && st && st.activePeriod) g.add(st.activePeriod);
  listPeriods(id).forEach((p: Dict) => { if (p.lock) g.add(p.date); });
  return g;
}
function removePeriod(id: string, d: string) {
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
function prunePeriods(id: string, justAdded: any) {
  const ps = listPeriods(id), days = [...new Set<any>(ps.map((p: Dict) => p.day))], keptDays = new Set<any>(days.slice(0, MAX_PERIODS)), g = pinPeriod(id);
  const cutoff = new Date(Date.parse(ctx.vnDate()) - KEEP_RUNS_DAYS * 86400000).toISOString().slice(0, 10), seenDays = new Set<any>();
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
const oldDir = (id: string) => path.join(periodsDir(id), 'old');
const OLD_RE = /^(\d{4}-\d{2}-\d{2}(?:T\d{4})?)~(\d{13})$/;
function keepOldBuild(id: string, d: any, o: Dict) {
  fs.mkdirSync(oldDir(id), { recursive: true });
  const target = path.join(oldDir(id), `${d}~${Date.now()}`), m = readJson(periodMeta(id, d), null) || { builtAt: fs.statSync(periodPath(id, d)).mtimeMs };
  fs.renameSync(periodPath(id, d), `${target}.html`);
  const r = periodPath(id, d).replace(/\.html$/, '.rls');       // row-level security data of that version (rls.js)
  if (fs.existsSync(r)) fs.renameSync(r, `${target}.rls`);
  writeJson(`${target}.json`, Object.assign({}, m, { replaced: { by: String(o.by || ''), reason: String(o.reason || '').slice(0, 200) } }), false);
}
function oldBuilds(id: string) {
  let names; try { names = fs.readdirSync(oldDir(id)); } catch { return []; }
  return names.filter((n) => n.endsWith('.html') && OLD_RE.test(n.slice(0, -5))).map((n) => {
    const [, d, at] = OLD_RE.exec(n.slice(0, -5))!, m = readJson(path.join(oldDir(id), n.slice(0, -5) + '.json'), null) || {};
    return { name: n.slice(0, -5), date: d, replacedAt: Number(at), by: (m.replaced || {} as Dict).by || '', reason: (m.replaced || {} as Dict).reason || '', builtAt: m.builtAt || 0, text: (m.period && m.period.text) || '' };
  }).sort((a, b) => b.replacedAt - a.replacedAt);
}
function removeOldBuild(id: string, name: string) { ['html', 'json'].forEach((x) => fs.rmSync(path.join(oldDir(id), `${name}.${x}`), { force: true })); fs.rmSync(path.join(oldDir(id), `${name}.rls`), { recursive: true, force: true }); }
function pruneBuilds(id: string) { oldBuilds(id).forEach((x, i) => { if (i >= 20 || Date.now() - x.replacedAt > KEEP_OLD_DAYS * 86400000) removeOldBuild(id, x.name); }); }
/** Put a replaced version back; the one it pushes out is kept in turn, so Restore can itself be undone. */
function restoreOldBuild(id: string, name: string, by: any) {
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
function periodInfo(id: string, d: any) { const m = d && VER_RE.test(String(d)) ? filecache.json(periodMeta(id, d)) : null; return (m && m.period) || null; }
/** May the page of this period not talk to other addresses? Written down when it was built, from the package that made it: a period that a
 *  package of before made keeps its fonts when an AI sends the next version, and the other way round. */
function isClosed(id: string, d: any): boolean { const m = d && VER_RE.test(String(d)) ? filecache.json(periodMeta(id, d)) : null; return !!(m && m.closed); }
/** A version its owner declared final: { by, at, note }, or null. Nothing replaces, prunes or deletes it until it is unlocked. */
function lockOf(id: string, d: string) { const m = d && VER_RE.test(String(d)) ? filecache.json(periodMeta(id, d)) : null; return (m && m.lock) || null; }
/** The package a report runs, as an object; null for a finished HTML file or a package not on disk. */
function specOf(id: string) {
  const r = ctx.REPORTS.find((x: Dict) => x.id === id);
  if (!r || r.external || !r.dir) return null;
  // Asked for many times per poll (freshness, schedule, clock): kept until the file changes.
  try {
    const dir = packageOf(r), f = path.join(dir, 'spec.json'), mt = fs.statSync(f).mtimeMs, c = specCache.get(id);
    if (c && c.f === f && c.mt === mt) return c.spec;
    const spec = PERIOD.mark(JSON.parse(fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, '')), (x: string) => fs.readFileSync(path.join(dir, x), 'utf8'));
    specCache.set(id, { f, mt, spec });
    return spec;
  } catch { return null; }
}
const specCache = new Map();
/** How fresh the published numbers are, by the last day the SOURCE had — not by the day somebody pressed Refresh.
 *  → { behind (days), text } or null when the data range was not measured (the period's date is used then, as before). */
function freshOf(id: string) {
  const i = periodInfo(id, activePeriod(id)), n = PERIOD.behind(i);
  if (i && i.empty) return { behind: null, empty: true, text: i.text };      // refreshed today, and there was nothing to read
  // The sample table never grows: measured against today it would turn red, and be the first thing a new customer sees in Health.
  return n === null || id === samples.LIVE ? null : { behind: n, text: i.text };
}
/** Before a refresh: which dates each query will read, what it replaces, and whether it makes sense at all.
 *  The same answer feeds the Refresh dialog, the /_rebuild check and the MCP tool. `date` empty = the latest numbers. */
function refreshPlan(user: User, id: string, date: string) {
  const spec = specOf(id), dated = PERIOD.applies(spec), newest = dated ? PERIOD.keyNow(spec) : ctx.vnDate();
  const past = !!date && date !== newest, key = past ? (dated ? PERIOD.snap(spec, date) : date) : newest;
  const ds = listPeriods(id), current = ds.find((x: Dict) => x.date === key) || null;
  const out = { report: id, applies: dated, declared: PERIOD.declared(spec), period: key, newest, past: key !== newest,
    reads: PERIOD.plan(spec, key, Date.now(), periodInfo(id, activePeriod(id))), replaces: current ? { period: key, builtAt: current.at, text: current.text } : null,
    others: ds.filter((x: Dict) => x.day === key && x.time).map((x: Dict) => x.time).reverse(), allowed: true, why: '', warning: '' };   // others = scheduled versions of that day: they stay
  const refuse = (why: string) => Object.assign(out, { allowed: false, why });
  if (key > newest) return refuse(newest === ctx.vnDate() ? 'Period cannot be in the future.' : `This report covers closed days only. The latest available date is ${newest}.`);
  if (current && current.lock) return refuse(`This period is locked by ${current.lock.by}. Unlock it first to refresh it.`);
  if (!out.past) return out;
  if (!isSnap(id)) return refuse('This report keeps only its latest data. Turn on Snapshots to keep past dates.');
  if (PERIOD.history(spec) === false) return refuse('Past dates cannot be refreshed: the source provides only its current state.');
  if (dated && !out.declared && spec.queries.every((q: Dict) => !q.file || q.file.endsWith('.sql'))) {
    const dir = activePkgDir(ctx.REPORTS.find((x: Dict) => x.id === id)) || '';
    const sqlOf = (q: Dict) => { try { return q.file ? fs.readFileSync(path.join(dir, q.file), 'utf8') : `${q.path || ''} ${q.range || ''}`; } catch { return '{{run_date}}'; } };
    if (!spec.queries.some((q: any) => PERIOD.DATE_VARS.test(sqlOf(q)))) out.warning = 'No query in this report filters by date. Refreshing a past date returns current data labeled with that date.';
  }
  if (dated && current && !canOwn(user, id)) return refuse('Only the report owner can replace the data of a past period.');
  return out;
}
function hasPeriod(id: string, d: string) { return VER_RE.test(String(d)) && fs.existsSync(periodPath(id, d)); }

export {
  MAX_PERIODS, isSnap, setSnap, periodsDir, periodPath, periodMeta, periodCache, listPeriods, newestPeriod, activePeriod, activePath, resolvePath, resolveKey,
  savePeriod, removePeriod, oldBuilds, restoreOldBuild, periodInfo, isClosed, lockOf, specOf, freshOf, refreshPlan, hasPeriod,
};
