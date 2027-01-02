// children.ts: one limit for everything Dixi runs outside its own process: queries, filtered pages, comparisons, refreshes.
//
//   run(mb, fn)       → waits until mb fits, runs fn, gives the room back. Throws «Dixi is busy» after 30 s for a person
//   hold(mb, leave)   → room for a helper that stays (datasources/askpool.ts): answers with the way to give it back; leave() = somebody waits
//   person(email)     → everything this request starts belongs to them; background(fn) → nobody is waiting for it
//   heavy             → what the queue of refreshes (reports/build-queue.ts) needs: its share, and who goes first
//   limits() · setLimit(mb) · issues()   → System → Health
//
// Each child process takes about 54 MB before it has read a row. Until 27.12.2026 every feature had its own limit and nobody
// added them up: 40 people in Explore started 65 at once, 3.5 GB in a container of 1 GB. The system then stops Dixi itself.
//
// Who goes first: a person before background work, then whoever has the fewest running, then the longest wait. So one team that
// asks a lot does not hold up the others. After 20 s of waiting only the order of arrival counts, so nothing waits for ever.

import type { Dict } from '../types/core.js';
import fs = require('node:fs');
import os = require('node:os');
import path = require('node:path');
import { AsyncLocalStorage } from 'node:async_hooks';
import ledger = require('./ledger.js');

/** What one child is expected to take. Not a limit of its own: that is the heap size it is started with. */
const QUERY = 100, PAGE = 250, COMPARE = 400;
/** A query on the files of S3 / Google Cloud Storage: DuckDB reads them inside the child, with this much memory of its own
 *  (datasources/connect-files.mts takes the same setting). */
const FILES = QUERY + (Math.max(0, Number(process.env.DIXI_FILES_MEMORY_MB)) || 384);
/** Always left for people's queries, also while a large report is refreshed: two at a time. */
const FLOOR = 2 * QUERY;
const MIN = FLOOR + QUERY;
const env = (k: string) => Math.max(0, Number(process.env[k]) || 0);
const WAIT_MS = env('DIXI_WORK_WAIT_MS') || 30000, AGED_MS = 20000;
/** Every child has a time limit of its own, far below this. Work that never says it ended must not keep its room for ever: refreshes would stop. */
const HELD_MS = 60 * 60000;

/** The process's OWN cgroup directory (cgroup v2, line «0::<path>» in /proc/self/cgroup). In a container it is the root
 *  /sys/fs/cgroup; under systemd a folder below it, and the root has NO memory.max. */
const CGROUP = (() => {
  try {
    const m = String(fs.readFileSync('/proc/self/cgroup', 'utf8')).match(/^0::(\S*)$/m);
    const d = path.join('/sys/fs/cgroup', m ? m[1] : '/');
    return fs.existsSync(path.join(d, 'memory.current')) ? d : '/sys/fs/cgroup';
  } catch { return '/sys/fs/cgroup'; }
})();
/** Memory this Dixi may use, in MB: the limit of its container, or half of a machine it shares with other programs. */
function memoryMb() {
  for (const f of [`${CGROUP}/memory.max`, '/sys/fs/cgroup/memory/memory.limit_in_bytes']) {
    try { const n = Number(fs.readFileSync(f, 'utf8').trim()); if (n > 0 && n < 1e15) return Math.min(n, os.totalmem()) / 1048576; } catch { /* not here */ }
  }
  return os.totalmem() / 2097152;
}
/** Everything but Dixi itself, which needs about 250 MB, more when it holds many reports. */
const most = (() => { const m = memoryMb(); return Math.max(MIN, Math.round(m - Math.max(250, m * 0.15))); })();
let file = '', chosen = 0;
const fixed = () => env('DIXI_WORK_MEM_MB');
const cap = () => (fixed() ? Math.max(MIN, fixed()) : chosen ? Math.min(chosen, most) : most);

interface Job { who: string, mb: number, at: number, go: () => void }
interface Asker { who: string, inside?: boolean }
const asker = new AsyncLocalStorage<Asker>();
const waiting: Job[] = [];
const byPerson = new Map<string, number>();
let used = 0, running = 0, refused: number[] = [];
let reserved = () => 0, wanted = 0, pump = () => {};           // the refreshes: what they take, the one that waits, how to start it

const fits = (mb: number) => !running || used + mb <= Math.max(FLOOR, cap() - reserved() - wanted);
/** The next in line. When it does not fit, nobody passes it: a large job would wait for ever behind small ones. */
function next() {
  const now = Date.now(), rank = (j: Job) => (now - j.at > AGED_MS ? 0 : j.who ? 1 : 2);
  return waiting.reduce((a: Job | null, b) => {
    if (!a) return b;
    const r = rank(a) - rank(b); if (r) return r < 0 ? a : b;
    const n = rank(a) ? (byPerson.get(a.who) || 0) - (byPerson.get(b.who) || 0) : 0;
    return n ? (n < 0 ? a : b) : a.at <= b.at ? a : b;
  }, null);
}
function serve() {
  for (let j = next(); j && fits(j.mb); j = next()) { waiting.splice(waiting.indexOf(j), 1); take(j); j.go(); }
}
function take(j: Job) { used += j.mb; running++; byPerson.set(j.who, (byPerson.get(j.who) || 0) + 1); }
function give(j: Job) {
  used -= j.mb; running--;
  const n = byPerson.get(j.who)! - 1; if (n) byPerson.set(j.who, n); else byPerson.delete(j.who);
  serve(); if (wanted) pump();
}

/** Helpers that stay after their work: each is asked to go, when it has nothing to do, as soon as somebody waits for room. */
const holds = new Set<() => void>();
const makeRoom = () => [...holds].forEach((leave) => leave());

async function room(who: string, mb: number): Promise<Job> {
  const j: Job = { who, mb, at: Date.now(), go: () => {} };
  if (!waiting.length && fits(mb)) take(j);
  else await new Promise<void>((ok, no) => {
    const t = !j.who ? null : setTimeout(() => {
      waiting.splice(waiting.indexOf(j), 1); refused = refused.filter((x) => Date.now() - x < 3600000).concat(Date.now()).slice(-1000);
      no(Object.assign(new Error('Dixi is busy: too many queries are running at the same time. Try again in a minute.'), { user: true, code: 503, status: 503 }));
      serve();
    }, WAIT_MS);
    j.go = () => { if (t) clearTimeout(t); ok(); };
    waiting.push(j); serve(); if (waiting.includes(j)) makeRoom();
  });
  return j;
}
/** Room for a process that outlives the question it was started for. It has no time limit: whoever holds it ends it. */
async function hold(mb: number, leave: () => void): Promise<() => void> {
  const j = await room((asker.getStore() || { who: '' }).who, mb), n = byPerson.get(j.who)! - 1;
  if (n) byPerson.set(j.who, n); else byPerson.delete(j.who);     // from now on it serves everybody
  j.who = ''; byPerson.set('', (byPerson.get('') || 0) + 1);
  holds.add(leave);
  return () => { if (holds.delete(leave)) give(j); };
}
async function run<T>(mb: number, fn: () => Promise<T>): Promise<T> {
  const me = asker.getStore() || { who: '' };
  if (me.inside) return fn();                                   // a step of work that has its room already
  const j = await room(me.who, mb);
  let held = true;
  const back = () => { if (held) { held = false; clearTimeout(t); give(j); } };
  const t = setTimeout(() => { console.log(`[work] ${mb} MB taken back: the work did not end within ${HELD_MS / 60000} minutes`); back(); }, HELD_MS);
  t.unref();
  try { return await asker.run({ who: me.who, inside: true }, fn); } finally { back(); }
}
/** From here on, what this request starts belongs to this person. */
const person = (email: string) => asker.enterWith({ who: email || 'guest' });
const background = <T>(fn: () => T): T => asker.run({ who: '' }, fn);

const heavy = {
  /** taken = MB the running refreshes hold now; start = looks at the queue again. */
  init: (o: { taken: () => number, start: () => void }) => { reserved = o.taken; pump = () => background(o.start); },
  /** What refreshes may hold together. One alone always runs, also when it is larger. */
  budget: () => env('BUILD_BUDGET_MB') || Math.max(QUERY, cap() - FLOOR),
  /** Before the queue is looked at: nobody waits yet. */
  look: () => { wanted = 0; },
  /** Room next to the queries of this moment? If not, new queries leave that room, so it comes within a query's time. */
  fits: (mb: number) => {
    if (used <= Math.max(FLOOR, cap() - reserved() - mb)) return true;
    wanted = Math.max(wanted, mb); makeRoom(); return false;
  },
  /** A refresh has its room: what it starts does not ask again. */
  run: <T>(fn: () => T): T => asker.run({ who: '', inside: true }, fn),
  /** After a refresh: its room is free. */
  done: serve,
};

/** f = the file with the choice of the admin. */
function init(f: string) { file = f; load(); }
function load() { const d = ledger.load(file) || {}; chosen = Math.max(0, Number(d.workMb) || 0); }
/** 0 = automatic. Throws words for people. */
function setLimit(mb: number) {
  const bad = (m: string) => Object.assign(new Error(m), { user: true, code: 422, status: 422 });
  if (fixed()) throw bad('The limit is set on the server (DIXI_WORK_MEM_MB) and cannot be changed here.');
  if (mb && !(Number.isInteger(mb) && mb >= MIN && mb <= most)) throw bad(`Enter a whole number from ${MIN} to ${most}, or leave it empty for automatic. For more, give Dixi more memory (DIXI_MEM_LIMIT).`);
  ledger.save(file, JSON.stringify({ workMb: chosen = mb }), { undo: load });
  serve(); pump();
}
const limits = (): Dict => ({ capMb: cap(), mostMb: most, minMb: MIN, chosenMb: chosen, fixed: !!fixed(), usedMb: used + reserved(), running, waiting: waiting.length, atOnce: Math.floor(cap() / QUERY) });

function issues() {
  refused = refused.filter((x) => Date.now() - x < 3600000);
  const n = refused.length; if (!n) return [];
  return [{ key: 'work:busy', sev: 'warn', kind: 'memory', action: 'none', at: refused[n - 1], title: 'Dixi was too busy for some queries',
    detail: `In the last hour ${n} ${n === 1 ? 'query was' : 'queries were'} refused after waiting ${Math.round(WAIT_MS / 1000)} seconds, because the memory for queries and refreshes was full. Refresh large reports at quieter times, or give Dixi more memory (DIXI_MEM_LIMIT).` }];
}

export { QUERY, FILES, PAGE, COMPARE, CGROUP, run, hold, person, background, heavy, init, setLimit, limits, issues };
