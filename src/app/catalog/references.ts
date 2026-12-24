// references.ts — reference figures: closed numbers that people trust, compared every night with what Dixi calculates
// (the reference figures design notes).
//
//   Net revenue · Nov 2026 = 280, allowed difference 0.1 %, from «Finance closing file, Nov 2026»
//
// A certified definition can stay the same while its number changes: somebody edits the model, a view in the warehouse, or the
// source loads a month again. So Dixi calculates each figure again every night, and right after a model or a certified version
// changed. A difference goes to Health (and its Telegram message). It blocks nothing, and readers of reports are not told.
//
// Rules:
//   • The numbers are asked by Dixi itself over every row (models.askAll), never with somebody's account. So figures and
//     results are shown only to people who see every row of the models behind the metric. The others see whether it matches.
//   • Not checked is never shown as a match, and a failed check never closes an open difference.
//   • A first difference at night is looked at again after 30 minutes: the source may be loading. All results of a run are
//     written at once, so Health sends one message for the night.
//   • A figure is never edited: a new one replaces it, with a reason.
//
// The person who may certify a metric enters its figures; an AI reads the status only. Book: <DATA>/references.json

import type { Dict, Fn, Req, Res, User } from '../types/core.js';
import fs = require('node:fs');
import path = require('node:path');
import crypto = require('node:crypto');
import TZ = require('../lib/tz.js');
import Q = require('../query/sql.js');
import E = require('../query/engine.js');
import FX = require('../query/facts.js');
import LOOK = require('../query/look.js');
import atomic = require('../lib/atomic.js');
import { jsonTo, mail } from '../lib/http-util.js';

const PER_METRIC = 12, ALL_MAX = 500, NIGHTS = 60, ENDED_KEPT = 2000, PER_QUERY = 30;
const MIN = 60000, AGAIN_MS = 30 * MIN, RETRY_MS = [5 * MIN, 15 * MIN, 45 * MIN], RUN_MS = 30 * MIN;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

let ctx: any = null;                 // { DATA, isAdmin, metrics, models, readBody, now?(), timers? }
let book = empty();
function empty() { return { next: 1, hour: '06:00', night: '', items: {} as Dict, models: {} as Dict, queue: [] as any[] }; }
const bookFile = () => path.join(ctx.DATA, 'references.json');
const now = () => (ctx.now ? ctx.now() : Date.now());
const fail = (m: string | undefined, code?: number | undefined) => Object.assign(new Error(m), { user: true, code: code || 422 });
const active = (b?: any) => Object.values<any>((b || book).items).filter((x) => x.status === 'active');
const hash = (s: any) => crypto.createHash('sha256').update(String(s)).digest('hex').slice(0, 12);

function init(c: any) {
  ctx = c; book = empty();
  let text = '';
  try { text = fs.readFileSync(bookFile(), 'utf8'); } catch { /* no figures yet */ }
  if (text) try { book = Object.assign(empty(), JSON.parse(text)); }
  catch {                                                                          // keep the damaged file: the next save would replace it
    const aside = `${bookFile()}.damaged-${Date.now()}`;
    try { fs.renameSync(bookFile(), aside); } catch { /* it stays where it is */ }
    console.log(`[references] references.json could not be read; it was moved to ${path.basename(aside)}`);
  }
  if (ctx.timers === false) return;
  setTimeout(() => { tick(); setInterval(tick, 30000).unref(); }, 60000).unref();
}
/** Change a copy, write it, then use it: what is in memory is always what is on disk. */
function change(fn: Fn) {
  const next = structuredClone(book), r = fn(next);
  atomic.writeFile(bookFile(), JSON.stringify(next), { mode: 0o600 });
  book = next;
  return r;
}

// ── periods ─────────────────────────────────────────────────────────────────────────────────────
const isDay = (s: string) => { const d = /^\d{4}-\d{2}-\d{2}$/.test(String(s || '')) ? new Date(s + 'T00:00:00Z') : null; return !!d && !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s; };      // not 31 November
const dayText = (d: any) => `${Number(d.slice(8, 10))} ${MONTHS[Number(d.slice(5, 7)) - 1]} ${d.slice(0, 4)}`;
/** First day of the month, quarter or year a text means, and the day after its end; null when it is no such text. */
function spanOf(text: string | null) {
  const s = String(text == null ? '' : text).trim(); let m;
  if ((m = /^(\d{4})-?(0[1-9]|1[0-2])$/.exec(s))) { const from = `${m[1]}-${m[2]}-01`; return { kind: 'month', from, to: E.shiftLevel(from, 'month', 1) }; }
  if ((m = /^(\d{4})-?Q([1-4])$/i.exec(s))) { const from = `${m[1]}-${String(Number(m[2]) * 3 - 2).padStart(2, '0')}-01`; return { kind: 'quarter', from, to: E.shiftLevel(from, 'quarter', 1) }; }
  if ((m = /^((?:19|20)\d{2})$/.exec(s))) return { kind: 'year', from: `${m[1]}-01-01`, to: `${Number(m[1]) + 1}-01-01` };
  if (isDay(s)) return { kind: 'day', from: s, to: E.shiftLevel(s, 'day', 1) };
  return null;
}
/** What the person chose → what is kept. `to` is the day after the last one: a sale at 18:30 on the 30th belongs to November. */
function readPeriod(b: any) {
  const p = b && typeof b === 'object' ? b : {}, today = TZ.day(now());
  let out;
  if (['month', 'quarter', 'year'].includes(p.kind)) {
    const s = spanOf(p.value); if (!s || s.kind !== p.kind) throw fail(`Select a ${p.kind}.`);
    out = { kind: p.kind, from: s.from, to: s.to };
  } else if (p.kind === 'range') {
    if (!isDay(p.from) || !isDay(p.to) || p.from > p.to) throw fail('Enter the first and the last day of the period.');
    out = { kind: 'range', from: p.from, to: E.shiftLevel(p.to, 'day', 1) };
  } else if (p.kind === 'value') {
    const v = String(p.value == null ? '' : p.value).trim().slice(0, 100); if (!v) throw fail('Enter the value of the period, e.g. 2026-11.');
    const s = spanOf(v);
    out = { kind: 'value', value: v };
    if (s && s.to > today) throw fail('The period is not over yet. A reference figure is a closed number.');
  } else throw fail('Select a period.');
  if (out.to && out.to > today) throw fail('The period is not over yet. A reference figure is a closed number.');
  return out;
}
function periodText(p: Dict): any {
  if (p.kind === 'value') { const s = spanOf(p.value); return s && s.kind !== 'day' ? periodText(s) : p.value; }
  const y = p.from.slice(0, 4), m = Number(p.from.slice(5, 7));
  if (p.kind === 'month') return `${MONTHS[m - 1]} ${y}`;
  if (p.kind === 'quarter') return `Q${(m + 2) / 3} ${y}`;
  if (p.kind === 'year') return y;
  return `${dayText(p.from)} – ${dayText(E.shiftLevel(p.to, 'day', -1))}`;
}
const scopeText = (it: any) => it.scope.map((s: Dict) => ` · ${s.value}`).join('');

// ── who may do what ─────────────────────────────────────────────────────────────────────────────
const modelIds = (p: Dict) => [...new Set<any>(p.leaves.filter((x: Dict) => x.kind === 'model').map((x: Dict) => x.model))];
/** The models of today and those of the figures already entered: a definition that moved elsewhere must not open old totals. */
const seesAll = (user: User, p: Dict) => ctx.isAdmin(user) || [...new Set<any>(modelIds(p).concat(Object.values(book.items).filter((it) => it.ref === p.ref).flatMap((it) => Object.keys(it.by))))].every((id) => ctx.models.seesAll(user, id));
const known = (p: Dict) => p.leaves.every((x: Dict) => x.kind === 'model');
/** Why this person cannot enter a figure for this metric; '' = they can. */
function refusal(user: User, p: Dict) {
  if (!ctx.metrics.certifies(user, p.dept)) return p.dept ? 'Reference figures are entered by an owner of the department or an admin.' : 'Reference figures are entered by an admin.';
  if (!known(p)) return 'This metric is defined as a SQL expression, which Dixi compares with reports but cannot calculate. Define it on a model to use reference figures.';
  if (!seesAll(user, p)) return 'Dixi compares a figure over every row of the models behind this metric. You see only part of the rows, or a model is not shared with you.';
  return '';
}
function metricOf(ref: any) { const p = ctx.metrics.parts(String(ref || '').split('@')[0]); if (!p) throw fail('Metric not found.', 404); return p; }

// ── the questions to the source ─────────────────────────────────────────────────────────────────
// One at a time, a person who waits before the nightly run.
const waiting = { people: [] as any[], night: [] as any[] }; let asking = false;
function ask(model: any, spec: Dict, urgent: any) {
  return new Promise<any>((resolve, reject) => { waiting[urgent ? 'people' : 'night'].push(() => ctx.models.askAll(model, spec).then(resolve, reject)); next(); });
}
async function next() {
  if (asking) return;
  const job = waiting.people.shift() || waiting.night.shift(); if (!job) return;
  asking = true;
  try { await job(); } finally { asking = false; next(); }
}
/** The rows one figure counts in one model. */
function rowsOf(it: Dict, leaf: Dict) {
  const m = ctx.models.get(leaf.model); if (!m) throw new Error(`The model "${leaf.modelName || leaf.model}" no longer exists.`);
  const cols = Q.modelCols(m), field = (n: any, label?: any) => { const c = cols.get(String(n || '').toLowerCase()) || cols.get(String(label || '').toLowerCase()); if (!c) throw new Error(`The model "${m.name}" no longer has the field "${String(n || '').slice(0, 60)}".`); return c; };
  if (!it.by[leaf.model]) throw new Error(`The metric now uses the model "${m.name}", for which no period field was chosen. Replace this figure.`);
  const c = field(it.by[leaf.model]);
  if (it.period.kind !== 'value' && c.type !== 'date') throw new Error(`"${c.label || c.name}" of the model "${m.name}" is no longer a date.`);
  return { date: it.period.kind === 'value' ? '' : c.name,
    filters: [it.period.kind === 'value' ? { col: c.name, op: 'in', values: [it.period.value] } : { col: c.name, op: 'span', from: it.period.from, to: it.period.to }]
      .concat(it.scope.map((s: Dict) => ({ col: field(s.col, s.label).name, op: 'in', values: [s.value] }))) };
}
/** Figures → the queries they need: same model, same rows = one query. → { groups: Map key → …, plans: Map id → …, bad: Map id → text } */
function plan(items: any[]) {
  const groups = new Map(), plans = new Map(), bad = new Map();
  for (const it of items) {
    const p = ctx.metrics.parts(it.ref);
    try {
      if (!p) throw new Error('The metric is no longer in the catalog.');
      if (!known(p)) throw new Error('The metric is now a SQL expression, which Dixi cannot calculate.');
      const need = p.leaves.map((leaf: Dict) => {
        const r = rowsOf(it, leaf), filters = leaf.filters.concat(r.filters), m = ctx.models.get(leaf.model);
        const tables = FX.has(m) ? FX.uses(m, { measures: [{ expr: leaf.expr }] }).slice().sort() : [''];        // whose rows the metric counts
        for (let n = 0; ; n++) {
          const key = JSON.stringify([leaf.model, filters, tables, n]); let g = groups.get(key);
          if (!g) groups.set(key, g = { model: leaf.model, filters, period: r.filters, own: leaf.filters.length, date: tables.includes('') ? r.date : '', tables, exprs: [] as any[] });
          if (!g.exprs.includes(leaf.expr)) { if (g.exprs.length >= PER_QUERY) continue; g.exprs.push(leaf.expr); }
          return { ref: leaf.ref, key, i: g.exprs.indexOf(leaf.expr), model: leaf.model };
        }
      });
      plans.set(it.id, { p, need });
    } catch (e) { bad.set(it.id, e.message); }
  }
  return { groups, plans, bad };
}
/** Number of rows, of every table the metric reads: a target without sales is there, and is not «no data». */
const counts = (g: Dict) => g.tables.map((a: any) => (a ? { fn: 'count', fact: a } : { fn: 'count' }));
/** Calculate figures. → Map id → { kind: 'value' | 'nodata' | 'error' | 'late', value, model, msg, defs, sigs, at } */
async function look(items: any[], o: Dict) {
  const at = now(), { groups, plans, bad } = plan(items), out = new Map(), got = new Map(), exists = new Map();
  for (const [key, g] of groups) {
    if (o.until && now() > o.until) { got.set(key, { late: true }); continue; }
    try {
      const a = await ask(g.model, { dims: [] as any[], measures: g.exprs.map((expr: any) => ({ expr })).concat(counts(g), g.date ? { col: g.date, fn: 'max' } : []), filters: g.filters }, o.urgent), k = g.exprs.length, sum = (row: Dict, i: number) => g.tables.reduce((x: number, _t: any, j: any) => x + (Number(row[i + j]) || 0), 0);
      // Months kept as text («2026-11») compare wrongly with days, and would silently count the month after.
      if (g.date && /^\d{4}-\d{2}$/.test(String(a.row[k + g.tables.length] || ''))) throw new Error(`"${g.date}" holds months as text. Enter the period as a value of this field instead.`);
      let rows = sum(a.row, k);
      if (!rows && g.own) {                                  // no row of the metric: is the period itself still at the source?
        const q = JSON.stringify([g.model, g.period, g.tables]);
        if (!exists.has(q)) exists.set(q, sum((await ask(g.model, { dims: [] as any[], measures: counts(g), filters: g.period }, o.urgent)).row, 0));
        rows = exists.get(q);
      }
      got.set(key, { row: a.row, rows, sig: a.sig });
    } catch (e) { got.set(key, { error: String((e && e.message) || e).slice(0, 300) }); }
  }
  for (const it of items) {
    if (bad.has(it.id)) { out.set(it.id, { kind: 'error', msg: bad.get(it.id), at }); continue; }
    const { p, need } = plans.get(it.id), as = need.map((n: Dict) => got.get(n.key)), r = { at, defs: {} as Dict, sigs: {} as Dict };
    Object.entries<any>(p.defs).forEach(([k, v]) => { r.defs[k] = `${v.split('|')[0]}|${hash(v)}`; });
    need.forEach((n: Dict, i: string | number) => { if (as[i].sig) r.sigs[n.model] = as[i].sig; });
    const err = as.find((a: Dict) => a.error), gone = as.findIndex((a: Dict) => !a.error && !a.late && !a.rows);
    if (err) out.set(it.id, { kind: 'error', msg: err.error, at });
    else if (as.some((a: Dict) => a.late)) out.set(it.id, { kind: 'late', msg: 'The nightly run reached its limit of 30 minutes.', at });
    else if (gone >= 0) out.set(it.id, Object.assign(r, { kind: 'nodata', model: need[gone].model }));
    else {
      const v: Dict = {}; need.forEach((n: Dict, i: string | number) => { const x = as[i].row[n.i]; v[n.ref] = x === null || x === undefined || x === '' ? null : Number(x); });
      const value = ctx.metrics.evaluate(it.ref, v);
      out.set(it.id, Object.assign(r, { kind: 'value', value: Number.isFinite(value) ? value : null }));
    }
  }
  return out;
}
/** Is a value as good as the figure? A blank counts as 0 only next to a figure of 0. */
function matches(it: Dict, value: number | null) {
  if (value === null) return it.figure === 0;
  const allowed = it.tol.pct !== undefined ? Math.abs(it.figure) * it.tol.pct / 100 : it.tol.abs;
  return Math.abs(value - it.figure) <= allowed + 1e-9 * (1 + Math.max(Math.abs(value), Math.abs(it.figure)));      // the last term: 0.1 + 0.2
}

/** Keep the outcome of one look. e = { patient, tries, day }: patient runs look twice before they say «does not match».
 *  → '' done · 'again' look once more in half an hour · 'retry' the source did not answer */
function settle(it: Dict, r: Dict, e: Dict) {
  if (it.last && it.last.at > r.at) return '';                                     // a newer answer arrived meanwhile
  const night = (kind: string) => { if (!e.patient) return; it.nights = (it.nights || []).filter((x: Dict) => x.day !== e.day).concat({ day: e.day, kind }).slice(-NIGHTS); };
  if (r.kind === 'error' || r.kind === 'late') {
    const old = it.err || { nights: 0, day: '' }, last = r.kind === 'late' || e.tries >= RETRY_MS.length;
    it.err = { at: r.at, msg: r.msg, nights: old.nights, day: old.day };
    if (last && e.patient && old.day !== e.day) { it.err.nights++; it.err.day = e.day; night('error'); }
    if (r.kind === 'late') it.late = true;
    return last || e.once ? '' : 'retry';
  }
  delete it.err; delete it.late;
  const kind = r.kind === 'nodata' ? 'nodata' : matches(it, r.value) ? 'match' : 'differs';
  if (kind !== 'match' && e.patient && !it.held && !(it.last && it.last.kind === kind)) { it.held = r.at; return 'again'; }
  delete it.held;
  it.last = { kind, at: r.at, value: r.value === undefined ? null : r.value, model: r.model || '', defs: r.defs, sigs: r.sigs, since: it.last && it.last.kind === kind ? it.last.since : r.at };
  if (kind === 'match') it.matched = { at: r.at, defs: r.defs, sigs: r.sigs };
  night(kind);
  return '';
}

// ── when ────────────────────────────────────────────────────────────────────────────────────────
// What is still to do is in the book, so a restart loses neither the second look nor the retries.
let ticking = false;
async function tick() {
  if (ticking) return;
  ticking = true;
  try {
    const t = TZ.text(now()), day = t.slice(0, 10);
    if (book.night !== day && t.slice(11, 16) >= book.hour) {
      const ids = active().filter((it) => certified(it.ref)).sort((a, b) => (b.late ? 1 : 0) - (a.late ? 1 : 0)).map((it) => it.id);       // left over from last night first
      if (ids.length || book.night) change((b: Dict) => { b.night = day; if (ids.length) b.queue.push({ k: key(), ids, due: 0, tries: 0, patient: true, day, limit: true }); });
    }
    for (;;) {
      const e = book.queue.filter((x) => x.due <= now()).sort((a, b) => a.due - b.due)[0];
      if (!e) break;
      await work(e);
    }
  } catch (e) { console.log(`[references] ${e.stack || e}`); } finally { ticking = false; }
}
const key = () => crypto.randomBytes(6).toString('hex');
const certified = (ref: any) => { const p = ctx.metrics.parts(ref); return !!p && p.certified; };
async function work(e: any) {
  const items = e.ids.map((id: string) => book.items[id]).filter((it: Dict) => it && it.status === 'active');
  const out = await look(items, { until: e.limit ? now() + RUN_MS : 0 });
  change((b: Dict) => {
    b.queue = b.queue.filter((x: Dict) => x.k !== e.k);
    const left = { again: [] as any[], retry: [] as any[] };
    for (const [id, r] of out) { const it = b.items[id], w = it && it.status === 'active' ? settle(it, r, e) : ''; if (w) left[w].push(id); }
    if (left.again.length) b.queue.push({ k: key(), ids: left.again, due: now() + AGAIN_MS, tries: 0, patient: true, day: e.day });
    if (left.retry.length) b.queue.push({ k: key(), ids: left.retry, due: now() + RETRY_MS[e.tries], tries: e.tries + 1, patient: e.patient, day: e.day });
  });
}
/** Check these soon, in the background: the reason is known, so there is no second look. */
function soon(ids: any) {
  if (!ids.length) return;
  change((b: Dict) => { const w = b.queue.find((x: Dict) => x.change && !x.tries); if (w && !ticking) w.ids = [...new Set<any>(w.ids.concat(ids))]; else b.queue.push({ k: key(), ids, due: 0, tries: 0, patient: false, change: true, day: '' }); });
  if (ctx.timers !== false) setTimeout(tick, 200).unref();
}

// ── what happens to a model or a metric ─────────────────────────────────────────────────────────
function modelChanged(id: string) {
  const m = ctx.models.get(id), sig = m ? ctx.models.calcSig(m) : 'gone';
  const hit = active().filter((it) => { const p = ctx.metrics.parts(it.ref); return !!p && modelIds(p).includes(id) && !(it.last && it.last.sigs[id] === sig); });
  if (!hit.length) return;
  change((b: Dict) => { b.models[id] = { sig, at: now() }; });
  soon(hit.filter((it) => certified(it.ref)).map((it) => it.id));
}
function metricCertified(ref: any) { soon(active().filter((it) => { const p = ctx.metrics.parts(it.ref); return !!p && p.certified && Object.hasOwn(p.defs, ref); }).map((it) => it.id)); }
function metricMoved(from: any, to: any) { if (Object.values(book.items).some((it) => it.ref === from)) change((b: Dict) => { Object.values<any>(b.items).forEach((it) => { if (it.ref === from) it.ref = to; }); }); }
function metricGone(ref: any) { if (active().some((it) => it.ref === ref)) change((b: any) => { active(b).filter((it) => it.ref === ref).forEach((it) => end(it, 'removed', '', 'The metric was discarded.')); }); }
function end(it: any, status: string, by: string, reason: string) { Object.assign(it, { status, ended: { at: now(), by, reason } }); delete it.held; delete it.err; delete it.late; }

// ── entering ────────────────────────────────────────────────────────────────────────────────────
const line = (s: any, n: number | undefined) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim().slice(0, n);
function save(user: User, b: Dict) {
  const old = b.replaces ? book.items[String(b.replaces)] : null;
  if (b.replaces && (!old || old.status !== 'active')) throw fail('This figure is no longer in use. Open the metric again.');
  const p = metricOf(old ? old.ref : b.ref), no = refusal(user, p); if (no) throw fail(no, 403);
  const k = p.format === 'pct' ? 100 : 1, number = (x: any) => (typeof x === 'number' && Number.isFinite(x) && Math.abs(x) < 1e18 ? x / k : null);
  const figure = number(b.figure); if (figure === null) throw fail('Enter the figure as a number.');
  const t = b.tol && typeof b.tol === 'object' ? b.tol : { pct: 0.1 }; let tol;
  if (t.pct !== undefined) {
    if (typeof t.pct !== 'number' || !(t.pct >= 0 && t.pct <= 10)) throw fail('The allowed difference must be between 0 and 10 %.');
    if (figure === 0) throw fail('A percentage of 0 is 0. Enter the allowed difference as an amount.');
    tol = { pct: t.pct };
  } else {
    const a = number(t.abs); if (a === null || a < 0) throw fail('Enter the allowed difference as a number, 0 or more.');
    if (figure !== 0 && a >= Math.abs(figure)) throw fail('The allowed difference must be smaller than the figure.');
    tol = { abs: a };
  }
  const source = line(b.source, 200); if (source.length < 3) throw fail('Say where the figure comes from, e.g. "Finance closing file, Nov 2026".');
  const reason = line(b.reason, 300); if (old && !reason) throw fail('Say why the figure is replaced.');
  const it = { id: '', ref: p.ref, status: 'active', figure, tol, source, entered: { by: mail(user.email), at: now() } };
  if (old) Object.assign(it, { period: old.period, by: old.by, scope: old.scope, replaces: old.id });
  else Object.assign(it, { period: readPeriod(b.period) }, readFields(p, b));
  const mine = active().filter((x) => x.ref === p.ref && x !== old), same = (x: any) => JSON.stringify([x.period, x.by, x.scope]);
  if (mine.some((x) => same(x) === same(it))) throw fail('There is already a figure for this period and scope. Replace that one.');
  if (mine.length >= PER_METRIC) throw fail(`A metric can have at most ${PER_METRIC} reference figures.`);
  if (!old && active().length >= ALL_MAX) throw fail(`The limit of ${ALL_MAX} reference figures has been reached.`);
  return change((n: Dict) => {
    it.id = `R-${n.next++}`; n.items[it.id] = it;
    if (old) end(n.items[old.id], 'replaced', it.entered.by, reason);
    const ended = Object.values<any>(n.items).filter((x) => x.status !== 'active').sort((x, y) => y.ended.at - x.ended.at);
    ended.slice(ENDED_KEPT).forEach((x) => { delete n.items[x.id]; });
    return it.id;
  });
}
/** Which field carries the period in each model, and the conditions of the scope. */
function readFields(p: any, b: Dict) {
  const by: Dict = {}, asked = b.by && typeof b.by === 'object' ? b.by : {}, value = b.period.kind === 'value';
  const conds = (Array.isArray(b.scope) ? b.scope : []).filter((s: Dict) => s && s.col);
  if (conds.length > 2) throw fail('A scope can have at most two conditions.');
  let scope: any[] = [];
  modelIds(p).forEach((id, i) => {
    const m = ctx.models.get(id); if (!m) throw fail('A model behind this metric no longer exists.');
    const cols = Q.modelCols(m), get = (n: any) => { const c = cols.get(String(n || '').toLowerCase()); if (!c) throw fail(`The model "${m.name}" has no field "${line(n, 60)}".`); return c; };
    const c = get(Object.hasOwn(asked, id) ? asked[id] : m.dateFilter || (m.columns.find((x: Dict) => x.type === 'date' && !x.hidden) || {} as Dict).name);
    if (!value && c.type !== 'date') throw fail(`"${c.label || c.name}" is not a date. Enter the period as a value of this field.`);
    if (m.dateFilter && c.name !== m.dateFilter) throw fail(`The model "${m.name}" needs a filter on "${(cols.get(m.dateFilter.toLowerCase()) || {} as Dict).label || m.dateFilter}" because the table is large. Use that field for the period.`);
    if (value && c.type === 'number' && !Number.isFinite(Number(b.period.value))) throw fail(`"${c.label || c.name}" is a number field. Enter a number.`);
    by[id] = c.name;
    const own = conds.map((s: Dict) => {
      const f = get(s.col), v = line(s.value, 200); if (!v) throw fail(`"${f.label || f.name}": enter a value.`);
      if (f.type === 'date') throw fail(`"${f.label || f.name}" is a date. Use the period for dates.`);
      if (f.type === 'number' && !Number.isFinite(Number(v))) throw fail(`"${f.label || f.name}" is a number field. Enter a number.`);
      return { col: f.name, label: f.label || f.name, value: v };
    });
    if (!i) scope = own;
  });
  return { by, scope: scope.sort((x, y) => (x.col < y.col ? -1 : 1)) };
}
function remove(user: User, b: Dict) {
  const it = book.items[String(b.id || '')]; if (!it || it.status !== 'active') throw fail('This figure is no longer in use. Open the metric again.');
  const no = refusal(user, metricOf(it.ref));
  // A metric that became a SQL expression keeps figures nobody can check: whoever certifies it may still take them away.
  if (no && !(ctx.metrics.certifies(user, metricOf(it.ref).dept) && !known(metricOf(it.ref)))) throw fail(no, 403);
  const reason = line(b.reason, 300); if (!reason) throw fail('Say why the figure is removed.');
  change((n: Dict) => end(n.items[it.id], 'removed', mail(user.email), reason));
  return it.ref;
}
function setHour(user: User, b: Dict) {
  if (!ctx.isAdmin(user)) throw fail('Only an admin can change the time.', 403);
  const h = String(b.hour || ''); if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(h)) throw fail('Enter a time, e.g. 06:00.');
  change((n: Dict) => { n.hour = h; });
}
/** A person asks now: one answer for everybody who presses the button meanwhile. */
const running = new Map();
function checkNow(ref: any, ids?: any) {
  const k = `${ref}|${ids || ''}`; if (running.has(k)) return running.get(k);
  const go = (async () => {
    const out = await look(active().filter((it) => it.ref === ref && (!ids || ids.includes(it.id))), { urgent: true });
    change((b: Dict) => { for (const [id, r] of out) if (b.items[id] && b.items[id].status === 'active') settle(b.items[id], r, { patient: false, once: true, tries: 0, day: '' }); });
  })().finally(() => running.delete(k));
  running.set(k, go);
  return go;
}

// ── reading ─────────────────────────────────────────────────────────────────────────────────────
/** A duration stays the plain number with its unit: «5 h» would hide the difference that is looked for. */
const numText = (v: number, f: string, n?: number | undefined) => (v * (f === 'pct' ? 100 : 1)).toLocaleString('en-US', { maximumFractionDigits: n === undefined ? 10 : n }) + (f === 'pct' ? '%' : (LOOK.UNIT_NAME as Dict)[f] ? ' ' + (LOOK.UNIT_NAME as Dict)[f] : '');
/** Dixi's value with as many decimals as it takes to look different from the figure when it is different. */
function valueText(it: Dict, f: string) {
  const v = it.last.value; if (v === null) return 'no value';
  const own = String(+(it.figure * (f === 'pct' ? 100 : 1)).toPrecision(12)), d = Math.max(2, (own.split('.')[1] || '').length);
  for (let n = d; n <= 10; n++) { const s = numText(v, f, n); if (it.last.kind === 'match' || s !== numText(it.figure, f)) return s; }
  return String(v);
}
/** «7.0% lower»: how far, without saying how much. For a metric in percent it is still the relative difference. */
function gapText(it: any) {
  const v = it.last.value;
  if (v === null) return 'Dixi calculates no value';
  if (it.figure === 0) return 'Dixi calculates a value other than 0';
  const g = Math.abs(v - it.figure) / Math.abs(it.figure) * 100, s = g >= 0.1 ? g.toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 }) : String(Number(g.toPrecision(2)));
  return `${s}% ${v > it.figure ? 'higher' : 'lower'}`;
}
const when = (ms: any) => dayText(TZ.day(ms));
/** What changed between the last match and the last look. */
function cause(it: any) {
  const was = it.matched, l = it.last;
  if (!was) return 'It has never matched.';
  const what: any[] = [];
  for (const [r, d] of Object.entries<any>(l.defs)) if (was.defs[r] !== d) { const p = ctx.metrics.parts(r); what.push(`the metric "${ctx.metrics.nameOf(r) || r}" changed to version ${d.split('|')[0]}${p && p.certifiedAt ? ` (${when(p.certifiedAt)})` : ''}`); }
  for (const [id, s] of Object.entries<any>(l.sigs)) if (was.sigs[id] && was.sigs[id] !== s) { const m = ctx.models.get(id), c = book.models[id]; what.push(`the model "${(m && m.name) || id}" was changed${c ? ` (${when(c.at)} ${TZ.text(c.at).slice(11, 16)})` : ''}`); }
  return `It last matched on ${when(was.at)}. ${what.length ? `Since then ${what.join(' and ')}.` : 'Neither the metric nor its model changed since then, so the source did.'}`;
}
/** Was the calculation changed after the last look (a draft edited, a check still waiting)? */
function stale(it: any, p: Dict) {
  if (!it.last) return false;
  return Object.entries<any>(p.defs).some(([r, v]) => it.last.defs[r] !== `${v.split('|')[0]}|${hash(v)}`)
    || modelIds(p).some((id) => { const m = ctx.models.get(id); return !m || (it.last.sigs[id] && it.last.sigs[id] !== ctx.models.calcSig(m)); });
}
/** For everybody who may open the catalog, and for AI: words, never a number of the figure.
 *  → { check: 'none' | 'matches' | 'does not match' | 'not checked', on, figures } */
function statusOf(ref: any) {
  const mine = active().filter((it) => it.ref === ref); if (!mine.length) return { check: 'none' };
  const p = ctx.metrics.parts(ref), looked = mine.filter((it) => it.last), on = looked.length ? TZ.day(Math.min(...looked.map((it) => it.last.at))) : undefined;
  const check = looked.some((it) => it.last.kind === 'differs') ? 'does not match' : !p || looked.length < mine.length || mine.some((it) => it.last.kind !== 'match' || it.err || stale(it, p)) ? 'not checked' : 'matches';
  return { check, on, figures: mine.length };
}
function shape(it: any, p: Dict, all: boolean) {
  const pct = p.format === 'pct', l = it.last;
  const o = { period: it.period.kind === 'value' && !spanOf(it.period.value) && !all ? 'One period' : periodText(it.period), kind: l ? l.kind : '', at: l ? l.at : 0, since: l ? l.since : 0, stale: stale(it, p), failed: !!it.err };
  if (!all) return o;
  const w = book.queue.find((q) => q.ids.includes(it.id) && it.held);
  return Object.assign(o, { id: it.id, scope: it.scope.map((s: Dict) => ({ label: s.label, value: s.value })), figure: numText(it.figure, p.format), raw: it.figure * (pct ? 100 : 1),
    allowed: it.tol.pct !== undefined ? `${it.tol.pct}%` : numText(it.tol.abs, p.format).replace('%', ' points'), tol: it.tol.pct !== undefined ? { pct: it.tol.pct } : { abs: it.tol.abs * (pct ? 100 : 1) }, source: it.source, by: it.entered.by, entered: it.entered.at,
    value: l && l.kind !== 'nodata' ? valueText(it, p.format) : '', gap: l && l.kind === 'differs' ? gapText(it) : '', why: l && l.kind === 'differs' ? cause(it) : '', error: it.err ? it.err.msg : '',
    never: !it.matched, again: w ? w.due : 0, nights: { ok: (it.nights || []).filter((x: Dict) => x.kind === 'match').length, all: (it.nights || []).length } });
}
function list(user: User, ref: string | null) {
  const p = metricOf(ref), all = seesAll(user, p), no = refusal(user, p), mine = Object.values(book.items).filter((it) => it.ref === p.ref);
  const o: Dict = { ref: p.ref, format: p.format, unit: (LOOK.UNIT_NAME as Dict)[p.format] || '', certified: p.certified, hidden: !all, canEdit: !no, why: no, hour: book.hour, isAdmin: ctx.isAdmin(user), today: TZ.day(now()), max: PER_METRIC,
    figures: mine.filter((it) => it.status === 'active').sort((a, b) => b.entered.at - a.entered.at).map((it) => shape(it, p, all)),
    ended: all ? mine.filter((it) => it.status !== 'active').sort((a, b) => b.ended.at - a.ended.at).slice(0, 50).map((it) => Object.assign(shape(it, p, true), { status: it.status, ended: it.ended })) : [] };
  if (!no) {
    o.queries = plan(active().filter((it) => certified(it.ref))).groups.size;
    o.models = modelIds(p).map((id) => { const m = ctx.models.get(id); return m && { id, name: m.name, dateFilter: m.dateFilter || '', fields: m.columns.filter((c: Dict) => !c.hidden && (c.role !== 'measure' || c.type === 'date')).map((c: Dict) => ({ name: c.name, label: c.label || c.name, type: c.type })) }; }).filter(Boolean);
  }
  return o;
}
/** For Health. Only certified metrics: a draft is still being worked on. */
function issues() {
  const out: any[] = [], failed: any[] = [];
  for (const it of active()) {
    const p = ctx.metrics.parts(it.ref); if (!p || !p.certified) continue;
    const what = `${p.name} · ${periodText(it.period)}${scopeText(it)}`, l = it.last;
    if (l && l.kind === 'differs') out.push({ key: `reference:${it.id}:differs`, sev: 'warn', kind: 'reference', id: it.ref, title: `${what} does not match its reference figure`, detail: `${gapText(it)}. ${cause(it)}`, at: l.since, action: 'catalog' });
    if (l && l.kind === 'nodata') { const m = ctx.models.get(l.model); out.push({ key: `reference:${it.id}:nodata`, sev: 'warn', kind: 'reference', id: it.ref, title: `${what}: the source has no data for this period`, detail: `The model "${(m && m.name) || l.model}" has no rows for a period with a reference figure. The source may delete old data.`, at: l.since, action: 'catalog' }); }
    if (it.err && it.err.nights >= 2) failed.push({ it, what });
  }
  if (failed.length) out.push({ key: 'reference:unchecked', sev: 'warn', kind: 'reference', title: `${failed.length} reference ${failed.length === 1 ? 'figure' : 'figures'} not checked for 2 nights or more`,
    detail: `${failed.slice(0, 3).map((x) => x.what).join(', ')}${failed.length > 3 ? '…' : ''}: ${failed[0].it.err.msg}`, at: Math.min(...failed.map((x) => x.it.err.at)), action: 'catalog' });
  return out;
}

// ── addresses ───────────────────────────────────────────────────────────────────────────────────
function api(req: Req, res: Res, url: URL, user: User) {
  const p = url.pathname;
  if (req.method === 'GET' && p === '/_references.client.js') {
    res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-cache' });
    res.end(fs.readFileSync(path.join(__dirname, 'references.client.js'))); return true;
  }
  if (!p.startsWith('/_references/')) return false;
  const json = jsonTo(res), action = p.slice(13);
  if (!ctx.metrics.mayRead(user)) { json(403, { error: 'Edit access to at least one report is required to open the catalog.' }); return true; }
  const sendError = (e: Dict) => json(e && e.user ? e.code : 500, { error: String((e && e.message) || e).slice(0, 600) });
  if (req.method === 'GET') {
    try { if (action === 'list') json(200, list(user, url.searchParams.get('ref'))); else json(404, { error: 'not found' }); } catch (e) { sendError(e); }
    return true;
  }
  if (req.method !== 'POST') { json(405, { error: 'Method not allowed.' }); return true; }
  if (!/^application\/json/i.test(req.headers['content-type'] || '')) { json(415, { error: 'JSON only.' }); return true; }
  ctx.readBody(req, 20000).then(async (b: Dict) => {
    if (!b) return json(400, { error: 'Invalid request.' });
    if (action === 'save') {
      const id = save(user, b), ref = book.items[id].ref;
      try { await checkNow(ref, [id]); } catch (e) { console.log(`[references] ${id} is saved, its first check failed: ${e.message}`); }       // saved is saved: no error that makes people enter it twice
      return json(200, Object.assign(list(user, ref), { saved: id }));
    }
    if (action === 'remove') return json(200, list(user, remove(user, b)));
    if (action === 'check') { const m = metricOf(b.ref), no = refusal(user, m); if (no) throw fail(no, 403); await checkNow(m.ref); return json(200, list(user, m.ref)); }
    if (action === 'hour') { setHour(user, b); return json(200, { hour: book.hour }); }
    json(404, { error: 'not found' });
  }).catch(sendError);
  return true;
}

export = { init, api, statusOf, issues, modelChanged, certified: metricCertified, moved: metricMoved, gone: metricGone, _tick: tick, _book: () => book, _matches: matches, _readPeriod: readPeriod, _periodText: periodText };
