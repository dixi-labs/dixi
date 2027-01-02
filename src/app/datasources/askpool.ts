// datasources/askpool.ts — one helper process per connection for the questions of readers (ask-worker.mts).
//
//   ask(connection, sql, { maxRows, signal }) → { ok, rows: [[…]], ms } | { ok: false, error, stopped? }
//
// A helper takes the room of one query (lib/children.ts), however many questions it has open, and up to AT_ONCE of them wait for the
// source at the same time. The source does the work; the helper only holds the answers. It ends after some idle minutes, and at once
// when it has nothing to do and somebody else waits for room.

import type { Dict } from '../types/core.js';
import { fork } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import path = require('node:path');
import { pathToFileURL } from 'node:url';
import children = require('../lib/children.js');

const AT_ONCE = 8, IDLE_MS = 5 * 60_000, TIMEOUT_MS = 120_000, GRACE_MS = 15_000, MAX_WAITING = 200;
/** What one question may read, for sources that charge by it and can stop before they read (BigQuery). */
const maxBytes = () => (Math.max(0, Number(process.env.DIXI_ROWS_MAX_GB)) || 20) * 1e9;

interface Question { id: number, sql: string, maxRows: number, conn: Dict, at: Helper, late?: NodeJS.Timeout, done: (r: Dict) => void }
interface Helper { key: string, id: string, blocked: boolean, p: ChildProcess | null, open: Map<number, Question>, line: Question[], atOnce: number, idle?: NodeJS.Timeout, back: () => void, gone: boolean }
let ctx: Dict = {}, number = 0;                       // { ROOT, childEnv, connectors }
const helpers = new Map<string, Helper>();
function init(c: Dict) { ctx = c; }

function end(h: Helper, why = '') {
  if (h.gone) return;
  h.gone = true; clearTimeout(h.idle); if (helpers.get(h.key) === h) helpers.delete(h.key);
  if (h.p) h.p.kill('SIGKILL');
  h.back();
  for (const q of [...h.open.values(), ...h.line]) { clearTimeout(q.late); q.done({ ok: false, error: why || 'The connection to the source ended. Try again.' }); }
}
const rest = (h: Helper) => !h.open.size && !h.line.length;
/** Room first, then the process. What it is asked meanwhile waits in h.line. */
function start(key: string, conn: Dict, id: string, blocked: boolean): Helper {
  // Files and Data entry tables are read inside the helper, one question after the other.
  const own = conn.type === 'files' || conn.type === 'dixi', mb = ctx.connectors.workMb(id);
  const h: Helper = { key, id, blocked, p: null, open: new Map(), line: [], atOnce: own ? 1 : AT_ONCE, back: () => {}, gone: false };
  helpers.set(key, h);
  children.hold(mb, () => { if (h.p && rest(h)) end(h); }).then((back) => {
    if (h.gone) return back();
    h.back = back;
    if (rest(h)) return end(h);                       // everybody left while it waited
    h.p = fork(path.join(ctx.ROOT, 'datasources', 'ask-worker.mjs'), [], { cwd: ctx.ROOT, env: ctx.childEnv(blocked ? { DIXI_BLOCK_PRIVATE: '1' } : {}, 512),
      execArgv: ['--import', pathToFileURL(path.join(ctx.ROOT, 'preload.mjs')).href], stdio: ['ignore', 'ignore', 'inherit', 'ipc'] });
    h.p.on('message', (m: Dict) => {
      const q = h.open.get(m.id); if (!q) return;
      h.open.delete(m.id); clearTimeout(q.late); q.done(m); next(h);
    });
    h.p.on('error', (e) => end(h, e.message)); h.p.on('exit', () => end(h));
    next(h);
  }, (e) => end(h, e.message));
  return h;
}
function next(h: Helper) {
  clearTimeout(h.idle);
  while (h.p && !h.gone && h.line.length && h.open.size < h.atOnce) {
    const q = h.line.shift()!; h.open.set(q.id, q);
    // The helper stops a question itself when its time is over. One that does not even say so hangs, and everything in it with it.
    q.late = setTimeout(() => end(h, 'The source did not answer in time.'), TIMEOUT_MS + GRACE_MS);
    h.p.send({ id: q.id, conn: q.conn, sql: q.sql, maxRows: q.maxRows, maxBytes: maxBytes(), timeoutMs: TIMEOUT_MS });
  }
  if (!h.gone && rest(h)) { h.idle = setTimeout(() => end(h), IDLE_MS); h.idle.unref(); }
}

async function ask(id: string, sql: string, o: { maxRows: number, signal?: AbortSignal }): Promise<Dict> {
  // Read every time: a changed password or a new sign-in counts from the next question on.
  const env = await ctx.connectors.envFor(id), conn = JSON.parse(env.DIXI_CONN), blocked = env.DIXI_BLOCK_PRIVATE === '1';
  const stopped = { ok: false, stopped: true, error: 'The question was stopped.' };
  if (o.signal && o.signal.aborted) return stopped;
  const key = `${id}|${conn.type}|${blocked}`, h = helpers.get(key) || start(key, conn, id, blocked);
  if (h.line.length >= MAX_WAITING) return { ok: false, error: 'Dixi is busy right now. Try again in a minute.' };
  return new Promise((ok) => {
    const q: Question = { id: ++number, sql, maxRows: o.maxRows, conn, at: h, done: (r) => { if (o.signal) o.signal.removeEventListener('abort', stop); ok(r); } };
    const stop = () => {
      const a = q.at, i = a.line.indexOf(q);
      if (i >= 0) { a.line.splice(i, 1); q.done(stopped); return next(a); }
      if (!a.open.has(q.id)) return;
      // A file or a Data entry table is read by the helper itself: it hears nothing until it is done.
      if (a.atOnce === 1) { a.open.delete(q.id); clearTimeout(q.late); q.done(stopped); return restart(a); }
      a.p!.send({ stop: q.id }); q.done(stopped);     // the place in the helper is free when the source confirms
    };
    if (o.signal) o.signal.addEventListener('abort', stop, { once: true });
    h.line.push(q); next(h);
  });
}
/** A helper that cannot be interrupted is ended; what waited behind the question goes to a new one. */
function restart(h: Helper) {
  const waiting = h.line.splice(0); end(h);
  if (!waiting.length) return;
  const n = start(h.key, waiting[0].conn, h.id, h.blocked);
  for (const q of waiting) { q.at = n; n.line.push(q); }
}
/** For tests and for the end of the process. */
function close() { for (const h of [...helpers.values()]) end(h); }
const open = () => [...helpers.values()].map((h) => ({ key: h.key, pid: h.p && h.p.pid, open: h.open.size, waiting: h.line.length }));

export = { init, ask, close, open, AT_ONCE };
