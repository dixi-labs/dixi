// reports/rows.ts — POST /r/<report>/_rows: the rows of a detail table.
//
// The body is { block, filters, sort, count, fresh, as }: names and values. Everything else comes from the published package: which
// source, which SQL, which columns, and which column limits the rows of a person. query/detail.ts turns it into SQL.
//
// The answers are kept on the disk until the next refresh of the report or the end of the day, for everybody who sees the same rows:
// the SQL with the values of row-level security in it is part of the name of the file. The source is asked once for people who ask the
// same at the same time, and stops when none of them waits any more.

import type { Dict, Req, Res, User } from '../types/core.js';
import crypto = require('node:crypto');
import fs = require('node:fs');
import path = require('node:path');
import E = require('../query/engine.js');
import DETAIL = require('../query/detail.js');
import askpool = require('../datasources/askpool.js');
import { readBody, jsonTo, failed, mail } from '../lib/http-util.js';

const num = (k: string, d: number) => Math.max(1, Number(process.env[k]) || d);
const PER_MIN = num('DIXI_ROWS_PER_MIN', 60), PER_DAY = num('DIXI_ROWS_PER_DAY', 5000), AT_ONCE = 4;
const KEEP_MS = 24 * 3600e3, KEEP_BYTES = num('DIXI_ROWS_CACHE_MB', 200) * 1e6, AGAIN_MS = 10_000, SWEEP_MS = 5 * 60_000;

let ctx: Dict = {};                                  // { WORK, REPORTS, cockpit, rls, connectors, models, explore, isGuest, isAdmin, state, note, today }
function init(c: Dict) { ctx = c; }
const said = (m: string, status: number) => Object.assign(new Error(m), { status });

// ── what was answered before ────────────────────────────────────────────────────────────────────────
const dir = () => path.join(ctx.WORK, 'tmp', 'rows'), fileOf = (key: string) => path.join(dir(), key + '.json');
function kept(key: string): Dict | null {
  try {
    const f = fileOf(key), age = Date.now() - fs.statSync(f).mtimeMs; if (age > KEEP_MS) return null;
    return JSON.parse(fs.readFileSync(f, 'utf8'));
  } catch { return null; }
}
let sweptAt = 0;
function keep(key: string, o: Dict) {
  try {
    fs.mkdirSync(dir(), { recursive: true, mode: 0o700 });
    const f = fileOf(key), tmp = `${f}.${process.pid}.part`;
    fs.writeFileSync(tmp, JSON.stringify(o), { mode: 0o600 }); fs.renameSync(tmp, f);
    if (Date.now() - sweptAt > SWEEP_MS) sweep();
  } catch (e) { console.log(`[rows] an answer could not be kept: ${e.message}`); }
}
/** Out with what is a day old, and with the oldest until the rest fits. */
function sweep() {
  sweptAt = Date.now();
  let sum = 0;
  const all = fs.readdirSync(dir()).map((n) => { const f = path.join(dir(), n); try { const s = fs.statSync(f); return { f, at: s.mtimeMs, n: s.size }; } catch { return null; } }).filter((x) => !!x);
  for (const x of all.sort((a, b) => b!.at - a!.at)) { sum += x!.n; if (sum > KEEP_BYTES || Date.now() - x!.at > KEEP_MS) fs.rmSync(x!.f, { force: true }); }
}

// ── how much one person, and one report, may ask ────────────────────────────────────────────────────
const recent = new Map<string, number[]>(), busy = new Map<string, number>();
let day = '', asked = new Map<string, number>();
function refuse(who: string, id: string): string {
  const now = Date.now(), ts = (recent.get(who) || []).filter((t) => now - t < 60_000);
  if (ts.length >= PER_MIN) return `Query limit reached (${PER_MIN} per minute). Try again in one minute.`;
  if ((busy.get(who) || 0) >= AT_ONCE) return `${AT_ONCE} of your queries are already running. Wait until one is complete.`;
  if (day !== ctx.today()) { day = ctx.today(); asked = new Map(); }
  if ((asked.get(id) || 0) >= PER_DAY) return 'This report has reached its limit of questions to the source for today. Answers from earlier today still open.';
  ts.push(now); recent.set(who, ts); asked.set(id, (asked.get(id) || 0) + 1);
  if (recent.size > 2000) for (const [k, v] of recent) if (now - v[v.length - 1] > 60_000) recent.delete(k);
  return '';
}

// ── one question to the source for everybody who asks the same ──────────────────────────────────────
interface Flight { key: string, waiting: number, stop: AbortController, result: Promise<Dict> }
const flights = new Map<string, Flight>();
function fly(key: string, conn: string, sql: string, max: number): Flight {
  const stop = new AbortController();
  const f: Flight = { key, waiting: 0, stop, result: askpool.ask(conn, sql, { maxRows: max, signal: stop.signal }).finally(() => { if (flights.get(key) === f) flights.delete(key); }) };
  flights.set(key, f); return f;
}
/** Waits for the answer until the reader leaves. */
function wait(f: Flight, left: AbortSignal): Promise<Dict | null> {
  f.waiting++;
  return new Promise((ok, no) => {
    const go = () => { f.waiting--; if (!f.waiting) { f.stop.abort(); if (flights.get(f.key) === f) flights.delete(f.key); } ok(null); };
    if (left.aborted) return go();
    left.addEventListener('abort', go, { once: true });
    f.result.then((r) => { left.removeEventListener('abort', go); ok(r); }, no);
  });
}

// ── the question ────────────────────────────────────────────────────────────────────────────────────
/** Whose rows: undefined = the report has no row-level security · null = all of them · { dimension: values | null }. */
function scopeFor(user: User, id: string, as: string) {
  if (!ctx.rls.isOn(id)) return undefined;
  const base = id.replace(/-preview$/, ''); let who: Dict = user;
  if (as) {
    if (!ctx.cockpit.canOwn(user, base)) throw said('Only the report owner can view the report as another user.', 403);
    if (!ctx.cockpit.canView({ email: as }, base)) throw said('This user does not have view access.', 403);
    who = { email: as };
  }
  const s = ctx.rls.scopeFor(who, base); if (s === null) return null;
  if (!Array.isArray(s)) return s;
  const dims = ctx.rls.dimsOf(id); return dims.length === 1 ? { [dims[0]]: s } : { [dims[0] || '']: [] };
}
async function answer(user: User, id: string, b: Dict, left: AbortSignal) {
  if (ctx.isGuest(user)) throw said('Sign in to Dixi to see the rows.', 403);
  if (!ctx.cockpit.canOpen(user, id)) throw said('You do not have access to this report.', 403);
  const r = ctx.REPORTS.find((x: Dict) => x.id === id), spec = r && ctx.cockpit.specOf(id), blocks = (spec && spec.detail) || {};
  const def = typeof b.block === 'string' && Object.prototype.hasOwnProperty.call(blocks, b.block) ? blocks[b.block] : null;
  if (!def) throw said('This table is no longer part of the report. Load the page again.', 404);
  // The model may have been closed since: «no rows out of this model» holds for reports that were published before.
  const m = def.model ? ctx.models.get(def.model) : null;
  if (def.model && !m) throw said('The model behind this table was deleted. Ask the report owner.', 409);
  if (m && m.allowExport === false) throw said('The owner of the data model does not allow its rows to be shown.', 403);
  if (!ctx.connectors.has(def.connection)) throw said('The connection behind this table was deleted. Ask the report owner.', 409);
  if (ctx.connectors.configOf(def.connection).authMode === 'oauth') throw said('This connection works with the sign-in of one person. A detail table needs one with a service account.', 409);
  const who = mail(user.email), as = mail(b.as), today = ctx.today(), scope = scopeFor(user, id, as);
  const sql = E.fillPlaceholders(fs.readFileSync(path.join(ctx.cockpit.packageOf(r), def.file), 'utf8'), E.placeholders(today)).trim();
  const q = DETAIL.compile(ctx.connectors.typeOf(def.connection), sql, def, { filters: b.filters, sort: b.sort }, { scope, today });
  if (q.none) return b.count ? { n: 0 } : { rows: [], more: false, at: Date.now(), none: true };
  const text = b.count ? q.count : q.rows, max = b.count ? 1 : q.max + 1;
  const key = crypto.createHash('sha256').update(JSON.stringify([id, def.connection, (ctx.state[id] || {}).builtAt || 0, today, text])).digest('hex');
  const old = kept(key), again = b.fresh === true && !(old && Date.now() - old.at < AGAIN_MS);
  const log = (x: Dict) => ctx.explore.appendLog(Object.assign({ user: who, report: id, block: b.block, conn: def.connection, mode: b.count ? 'rows-count' : 'rows',
    filters: (b.filters || []).map((f: Dict) => `${f.col} ${f.op}`), ...(as ? { as } : {}) }, x));
  if (old && !again) { log({ ok: true, kept: true, rows: (old.rows || []).length }); return Object.assign(old, { kept: true }); }
  let f = flights.get(key);
  if (!f) { const no = refuse(who, id); if (no) throw said(no, 429); f = fly(key, def.connection, text, max); }
  busy.set(who, (busy.get(who) || 0) + 1);
  let a: Dict | null;
  try { a = await wait(f, left); } finally { const n = busy.get(who)! - 1; if (n) busy.set(who, n); else busy.delete(who); }
  if (!a) return null;
  if (!a.ok) {
    log({ ok: false, error: String(a.error).slice(0, 200) });
    if (!a.stopped) ctx.note(id, `detail table «${def.title || b.block}»: ${String(a.error).slice(0, 300)}`);
    // What a source says about an error can name tables and values: that is for the people who work on the report.
    throw said(a.stopped ? 'The source took too long. Select a shorter period.' : ctx.cockpit.seesReason(user, id) ? `The source could not answer: ${a.error}` : 'The source could not answer. The report owner can see the reason.', a.stopped ? 504 : 502);
  }
  const out = b.count ? { n: Number(a.rows[0][0]) || 0, at: Date.now() } : { rows: a.rows.slice(0, q.max), more: a.rows.length > q.max, at: Date.now(), ms: a.ms };
  keep(key, out); log({ ok: true, rows: b.count ? 1 : out.rows!.length, ms: a.ms });
  return out;
}

function serve(req: Req, res: Res, id: string, user: User) {
  const json = jsonTo(res);
  if (!/^application\/json/i.test(req.headers['content-type'] || '')) return json(415, { error: 'JSON only.' });
  const gone = new AbortController(); res.on('close', () => { if (!res.writableEnded) gone.abort(); });
  readBody(req).then(async (b) => {
    if (!b) return json(400, { error: 'Invalid JSON.' });
    const o = await answer(user, id, b, gone.signal);
    if (o) json(200, o);
  }).catch((e) => {
    if (!e.status) console.log(`[rows] ${id}: ${e.stack || e.message}`);
    failed(json)(e.status ? e : said('Internal error in Dixi.', 500));
  });
}

export = { init, serve };
