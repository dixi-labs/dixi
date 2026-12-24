// alerts.ts — «tell me when a number crosses a limit» (22.12.2026).
//
// After every refresh that becomes the current version of a report, each of its alerts is calculated from the report file itself
// (exportx.datasets): the alert speaks about the numbers people see, and the source is not asked again. A number is either a
// metric the report declares (spec.json «model», query/metric.js) or one aggregated column.
//
// When a message goes out:
//   repeat «once»  when the limit is crossed, then silence until the number has been back within it;
//   repeat «day»   once per data day for as long as it lasts.
// Either way one message says when the number is back. A partial run (the source is late) is not judged: «revenue below …» would be
// a false alarm at 8:00. A number that can no longer be calculated, or a message that could not be sent, shows on Health: an
// alert that fell silent looks exactly like good news.
//
// Sent through the Channels page: a Telegram bot, or a Slack / Teams webhook (webhooks.js). Admins only, like those channels: the
// message leaves Dixi, and for a report with row-level security the number is the total over ALL rows.

import type { Dict, Req, Res, User } from '../types/core.js';
import fs = require('node:fs');
import path = require('node:path');
import crypto = require('node:crypto');
import atomic = require('../lib/atomic.js');
import LOOK = require('../query/look.js');
import exportx = require('../reports/exportx.js');
import runlog = require('../reports/runlog.js');
import Metric = require('../query/metric.js');
import { jsonTo } from '../lib/http-util.js';

const OPS = ['above', 'below', 'rise', 'drop'];       // rise / drop: percent against the previous data day
const MAX_PER_REPORT = 20, HIST = 40, LOG = 200;
const CHAT_RE = /^(-?\d{3,20}|@[A-Za-z0-9_]{4,40})$/;
let ctx: any = null, book = { alerts: [] as any[], log: [] as any[] };
const file = () => path.join(ctx.DATA, 'alerts.json');
const cut = (v: string | null, n: number | undefined) => String(v == null ? '' : v).trim().slice(0, n);

function init(c: Dict) {
  ctx = c;
  try { const d = JSON.parse(fs.readFileSync(file(), 'utf8')); book = { alerts: Array.isArray(d.alerts) ? d.alerts : [], log: Array.isArray(d.log) ? d.log : [] }; }
  catch (e) { book = { alerts: [] as any[], log: [] as any[] }; if (e.code !== 'ENOENT') console.log('[alerts] alerts.json cannot be read:', e.message); }
}
function save() { fs.mkdirSync(ctx.DATA, { recursive: true }); atomic.writeFile(file(), JSON.stringify(book, null, 1), { mode: 0o600 }); }
const find = (id: string) => book.alerts.find((a) => a.id === id);

// ── the number ────────────────────────────────────────────────────────────────
const model = (id: string) => { const s = ctx.specOf(id); return (s && s.model) || {}; };
const compiled = (id: string) => { const m = model(id); return Metric.compile(m.metrics || [], m.columns || {}); };
const objects = (set: Dict) => set.rows.map((r: Dict) => { const o: Dict = {}; set.columns.forEach((c: string | number, i: string | number) => { o[c] = r[i]; }); return o; });
const DATE = /^\d{4}-\d{2}(-\d{2})?([T ]|$)/;

/** Rows an alert looks at: { column: value }, '@latest' = the greatest value of that column. */
function narrow(rows: any[], where: Dict) {
  for (const k of Object.keys(where || {})) {
    let v = String(where[k]);
    if (v === '@latest') v = rows.reduce((a: string, r: Dict) => (r[k] != null && String(r[k]) > a ? String(r[k]) : a), '');
    rows = rows.filter((r: Dict) => String(r[k]) === v);
  }
  return rows;
}
/** → a finite number, or an Error that says why there is none. */
function value(a: any, sets: any) {
  const set = sets.find((x: Dict) => x.name === a.dataset);
  if (!set) throw new Error(`The report no longer has the dataset "${a.dataset}".`);
  const m = a.metric ? compiled(a.report) : null;
  if (m && !m.get(a.metric)) throw new Error(`The report no longer has the metric "${a.metric}".`);
  const need = (m ? m.columns(a.metric) : a.fn === 'count' ? [] : [a.column]).concat(Object.keys(a.where || {}));
  const gone = need.find((c: any) => !set.columns.includes(c));
  if (gone) throw new Error(`The dataset "${a.dataset}" no longer has the column "${gone}".`);
  const rows = narrow(objects(set), a.where);
  if (!rows.length && a.fn !== 'count') throw new Error('No rows match this alert.');
  const v = m ? m.value(a.metric, rows) : runlog.compute(rows, [{ id: 'v', column: a.column, fn: a.fn }]).v;
  if (typeof v !== 'number' || !Number.isFinite(v)) throw new Error('The number is empty in this version.');
  return v;
}
/** Is the limit crossed? `before` = the last value of an earlier data day. null: nothing to compare with yet. */
function crossed(a: any, v: number, before?: number | undefined) {
  if (a.op === 'above') return v > a.limit;
  if (a.op === 'below') return v < a.limit;
  if (typeof before !== 'number' || before === 0) return null;
  const pct = ((v - before) / Math.abs(before)) * 100;
  return a.op === 'rise' ? pct >= a.limit : pct <= -a.limit;
}
/** Which message this version calls for: 'alert' · 'back' · ''. */
function decide(a: any, hit: any, day: string) {
  const s = a.state || {};
  if (hit === null) return '';
  if (hit) return !s.told || (a.repeat === 'day' && s.toldDay !== day) ? 'alert' : '';
  return s.told ? 'back' : '';
}

// ── words ─────────────────────────────────────────────────────────────────────
function show(v: number, format?: string | undefined) {
  if (LOOK.isDuration(format)) return LOOK.duration(v, format);
  if (format === 'pct') return (v * 100).toLocaleString('en-US', { maximumFractionDigits: 1 }) + '%';
  return v.toLocaleString('en-US', { maximumFractionDigits: Math.abs(v) >= 1000 ? 0 : 2 });
}
const formatOf = (a: any) => { if (!a.metric) return 'number'; const m = compiled(a.report).get(a.metric); return (m && m.format) || 'number'; };
function condition(a: any) {
  if (a.op === 'above' || a.op === 'below') return `${a.op} ${show(a.limit, formatOf(a))}`;
  return `${a.op === 'rise' ? 'up' : 'down'} ${show(a.limit)}% or more from the previous day`;
}
function message(a: any, kind: string, v: number, before: number, key: any) {
  const f = formatOf(a), url = ctx.link(a.report), change = typeof before === 'number' && before !== 0 ? ((v - before) / Math.abs(before)) * 100 : null;
  const rows = Object.entries<any>(a.where || {}).filter(([, x]) => x !== '@latest').map(([k, x]) => `${k} = ${x}`).join(', ');
  return { icon: kind === 'back' ? '✅' : kind === 'test' ? '🔔' : '⚠️', title: (kind === 'back' ? 'Back to normal: ' : kind === 'test' ? 'Test alert: ' : '') + a.name,
    lines: [[['Now '], [show(v, f), true], [change === null ? '' : ` (${change >= 0 ? '+' : '−'}${show(Math.abs(change))}% from ${show(before, f)})`]],
      [[`Alert when: ${condition(a)}${rows ? ` · ${rows}` : ''}`]],
      [[`${ctx.codeOf(a.report)} · ${ctx.titleOf(a.report)} · ${String(key).replace(/T(\d{2})(\d{2})$/, ' $1:$2')}`]]],
    link: url ? { url, text: 'Open the report' } : null };
}
const send = (to: any, m: any) => ctx.telegram.sendTo(to, m);
function log(a: any, o: Dict) { book.log.unshift(Object.assign({ at: Date.now(), alert: a.id, report: a.report, name: a.name }, o)); book.log.length = Math.min(book.log.length, LOG); }

// ── after a refresh ───────────────────────────────────────────────────────────
const before = (a: any, day: string | number) => { const h = ((a.state || {} as Dict).hist || []).filter((x: Dict) => x.day < day); return h.length ? h[h.length - 1].v : undefined; };
const running = new Map();                             // one pass per report at a time, in order
function after(id: string, key: any, partial: boolean) {
  if (!book.alerts.some((a) => a.report === id && a.enabled)) return Promise.resolve([]);
  const p = (running.get(id) || Promise.resolve()).then(() => pass(id, key, partial)).catch((e: Dict) => { console.log('[alerts]', id, e.message); return []; });
  running.set(id, p);
  return p;
}
async function pass(id: string, key: any, partial: any) {
  const list = book.alerts.filter((a) => a.report === id && a.enabled), day = String(key).slice(0, 10), sent: any[] = [];
  if (partial) return sent;
  let sets = null, broken = '';
  try { sets = exportx.datasets(ctx.fileOf(id, key)); } catch (e) { broken = e.message; }
  for (const a of list) {
    const s = a.state = a.state || {}, rev = a.rev;
    s.at = Date.now(); s.key = key;
    let v, was;
    try { if (broken) throw new Error(broken); v = value(a, sets); s.error = ''; }
    catch (e) { s.error = e.message; continue; }
    was = before(a, day); s.value = v;
    s.hist = (s.hist || []).filter((x: Dict) => x.day !== day).concat({ day, v }).sort((x: Dict, y: Dict) => (x.day < y.day ? -1 : 1)).slice(-HIST);
    const hit = crossed(a, v, was), kind = decide(a, hit, day);
    s.over = hit === true;
    if (!kind) continue;
    let error = '';
    for (const wait of ctx.retryMs || [0, 3000, 15000]) {        // a short network fault must not swallow an alert
      if (wait) await new Promise<void>((r) => setTimeout(r, wait));
      try { await send(a.to, message(a, kind, v, was, key)); error = ''; break; } catch (e) { error = e.message; }
    }
    if (a.rev !== rev || !find(a.id)) continue;                  // edited or deleted meanwhile
    s.sendError = error;                                         // not told: the next refresh tries again
    if (!error) { s.told = kind === 'alert'; if (kind === 'alert') { s.toldDay = day; s.toldAt = Date.now(); } sent.push({ id: a.id, kind }); }
    log(a, { kind, value: v, ok: !error, error });
  }
  save();
  return sent;
}

// ── editing ───────────────────────────────────────────────────────────────────
/** What the form offers, read from the current version of the report. */
function choices(id: string) {
  const f = ctx.fileOf(id, ''), m = model(id), label = (c: string | number) => ((m.columns || {} as Dict)[c] || {} as Dict).label || c;
  if (!f || !fs.existsSync(f)) return { datasets: [] as any[], metrics: [] as any[], note: 'Refresh the report first: alerts read its current version.' };
  let sets; try { sets = exportx.datasets(f); } catch (e) { return { datasets: [] as any[], metrics: [] as any[], note: e.message }; }
  const datasets = sets.map((s) => ({ name: s.name, rows: s.rows.length, columns: s.columns.map((c: any, i: string | number) => {
    const vs = s.rows.map((r: Dict) => r[i]).filter((v: string | null | undefined) => v !== null && v !== undefined && v !== ''), few = new Set<any>(vs.map(String));
    const num = vs.length > 0 && vs.every((v: string) => typeof v === 'number' || (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))));
    return { name: c, label: label(c), num, date: !num && vs.length > 0 && vs.every((v: any) => DATE.test(String(v))), many: few.size, values: !num && few.size <= 200 ? [...few].sort().slice(0, 200) : [] };
  }) }));
  let c = null; try { c = compiled(id); } catch (e) { /* no usable model */ }
  const metrics = (m.metrics || []).map((x: Dict) => {
    try { const need = c!.columns(x.id), d = datasets.find((s) => need.every((n: any) => s.columns.some((k: Dict) => k.name === n))); return d ? { id: x.id, name: x.name || x.id, format: x.format || 'number', good: x.good || '', dataset: d.name } : null; }
    catch (e) { return null; }
  }).filter(Boolean);
  return { datasets, metrics, note: datasets.length ? '' : 'This report has no data inside, so there is no number to watch.' };
}
/** Form → { alert } or { error }. Nothing is written. */
function read(b: Dict) {
  const report = String(b.report || '');
  if (!ctx.reports().some((r: Dict) => r.id === report)) return { error: 'Report not found.' };
  const old = b.id ? find(String(b.id)) : null;
  if (b.id && (!old || old.report !== report)) return { error: 'Alert not found.' };
  const c = choices(report);
  if (!c.datasets.length) return { error: c.note };
  const a: Dict = { report, dataset: String(b.dataset || ''), where: {} as Dict, op: String(b.op || ''), limit: Number(b.limit), repeat: b.repeat === 'day' ? 'day' : 'once', enabled: b.enabled !== false };
  const m = b.metric ? c.metrics.find((x: Dict) => x.id === b.metric) : null;
  if (b.metric) { if (!m) return { error: 'Select a number of this report.' }; a.metric = m.id; a.dataset = m.dataset; }
  const set = c.datasets.find((x) => x.name === a.dataset), col = (n: string) => set && set.columns.find((x: Dict) => x.name === n);
  if (!set) return { error: 'Select a dataset.' };
  if (!m) {
    a.fn = String(b.fn || '');
    if (!runlog.FNS.includes(a.fn)) return { error: 'Select how the column is added up.' };
    if (a.fn !== 'count') {
      a.column = String(b.column || '');
      if (!col(a.column)) return { error: 'Select a column.' };
      if (a.fn !== 'distinct' && !col(a.column).num) return { error: `"${a.column}" is not a number column.` };
    }
  }
  for (const k of Object.keys(b.where && typeof b.where === 'object' ? b.where : {}).slice(0, 4)) {
    if (!col(k)) return { error: `There is no column "${cut(k, 60)}" in "${a.dataset}".` };
    const v = cut(b.where[k], 200); if (v) a.where[k] = v;
  }
  if (!OPS.includes(a.op)) return { error: 'Select a condition.' };
  if (b.limit === '' || b.limit === null || b.limit === undefined || !Number.isFinite(a.limit)) return { error: 'Enter the limit as a number.' };
  if ((a.op === 'rise' || a.op === 'drop') && !(a.limit > 0)) return { error: 'The change must be more than 0%.' };
  const to = b.to || {};
  if (to.hook) {
    if (!(ctx.telegram.status().hooks || []).some((x: Dict) => x.id === to.hook)) return { error: 'Select a channel.' };
    a.to = { kind: 'webhook', hook: String(to.hook) };
  } else {
    a.to = { kind: 'telegram', bot: String(to.bot || ''), chatId: cut(to.chatId, 60), topicId: cut(to.topicId, 12) };
    if (!ctx.telegram.status().bots.some((x: Dict) => x.id === a.to.bot)) return { error: 'Select where to send. Bots and channels are added under Channels.' };
    if (!CHAT_RE.test(a.to.chatId)) return { error: 'Chat ID must be a number such as -1001234567890, or @channelname.' };
    if (a.to.topicId && !/^\d{1,12}$/.test(a.to.topicId)) return { error: 'Topic ID must be a number (leave empty for the main chat).' };
  }
  const what = m ? m.name : a.fn === 'count' ? `Rows in ${a.dataset}` : col(a.column).label;
  const only = Object.values<any>(a.where).filter((v) => v !== '@latest');
  a.auto = !cut(b.name, 80);                                     // a name made here follows the settings when they change
  a.name = cut(b.name, 80) || cut(`${what}${only.length ? ` (${only.join(', ')})` : ''} ${condition(a)}`, 80);
  a.id = old ? old.id : 'al-' + crypto.randomBytes(4).toString('hex');
  a.rev = ((old && old.rev) || 0) + 1;
  return { alert: a, old };
}
const same = (x: Dict, y: any) => ['metric', 'dataset', 'column', 'fn'].every((k) => x[k] === y[k]) && JSON.stringify(x.where) === JSON.stringify(y.where);
function view(a: any) { const s = a.state || {}; return Object.assign({}, a, { state: undefined, hist: undefined, condition: condition(a), now: s.value === undefined ? '' : show(s.value, formatOf(a)), over: !!s.over, at: s.at || 0, toldAt: s.toldAt || 0, error: s.error || (s.sendError ? 'Not sent: ' + s.sendError : '') }); }

// ── API ───────────────────────────────────────────────────────────────────────
function api(req: Req, res: Res, url: URL, user: User) {
  const p = url.pathname;
  if (req.method === 'GET' && p === '/_alerts.client.js') {
    res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-cache' });
    res.end(fs.readFileSync(path.join(__dirname, 'alerts.client.js')));
    return true;
  }
  if (p !== '/_alerts' && !p.startsWith('/_alerts/')) return false;
  const json = jsonTo(res);
  if (!ctx.isAdmin(user)) { json(403, { error: 'Only admins can set up alerts.' }); return true; }
  if (req.method === 'GET' && p === '/_alerts') {
    const id = String(url.searchParams.get('report') || '');
    if (!ctx.reports().some((r: Dict) => r.id === id)) { json(404, { error: 'Report not found.' }); return true; }
    const last = book.alerts.slice(-1)[0], st = ctx.telegram.status();
    json(200, Object.assign(choices(id), { alerts: book.alerts.filter((a) => a.report === id).map(view), bots: st.bots, hooks: st.hooks || [], lastTo: last ? last.to : null,
      rls: !!ctx.rlsOn(id), log: book.log.filter((x) => x.report === id).slice(0, 10) }));
    return true;
  }
  if (req.method !== 'POST') { json(405, { error: 'Method not allowed.' }); return true; }
  if (!/^application\/json/i.test(req.headers['content-type'] || '')) { json(415, { error: 'JSON only.' }); return true; }
  const chunks: any[] = []; let n = 0;
  req.on('data', (c) => { n += c.length; if (n > 20000) req.destroy(); else chunks.push(c); });
  req.on('end', () => {
    post(p, chunks).then(([code, o]) => json(code as number, o)).catch((e) => json(400, { error: e.message }));
  });
  return true;
}
async function post(p: string, chunks: any) {
  let b; try { b = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); } catch (e) { return [400, { error: 'Invalid JSON.' }]; }
  if (!b || typeof b !== 'object') return [400, { error: 'Invalid JSON.' }];
  if (p === '/_alerts/save') {
    const r = read(b); if (r.error) return [400, { error: r.error }];
    const a = r.alert;
    if (!r.old && book.alerts.filter((x) => x.report === a!.report).length >= MAX_PER_REPORT) return [400, { error: `At most ${MAX_PER_REPORT} alerts per report.` }];
    // The same number keeps its past values (rise / drop compare with them); whether it was told starts over.
    a!.state = r.old && same(r.old, a) && r.old.state ? { hist: r.old.state.hist } : {};
    if (r.old) book.alerts[book.alerts.indexOf(r.old)] = a; else book.alerts.push(a);
    try { a!.state.value = value(a, exportx.datasets(ctx.fileOf(a!.report, ''))); } catch (e) { a!.state.error = e.message; }
    save();
    return [200, { ok: true, alert: view(a) }];
  }
  if (p === '/_alerts/try') {                                   // what the number is now, before anything is saved
    const st = ctx.telegram.status(), r = read(Object.assign({}, b, { to: st.bots[0] ? { bot: st.bots[0].id, chatId: '@none_yet' } : { hook: ((st.hooks || [])[0] || {} as Dict).id } }));
    if (r.error) return [400, { error: r.error }];
    const v = value(r.alert, exportx.datasets(ctx.fileOf(r.alert!.report, '')));
    return [200, { value: show(v, formatOf(r.alert)), over: r.alert!.op === 'above' || r.alert!.op === 'below' ? crossed(r.alert, v) : null }];
  }
  if (p === '/_alerts/test') {
    const r = read(b); if (r.error) return [400, { error: r.error }];
    const key = ctx.activePeriod(r.alert!.report), v = value(r.alert, exportx.datasets(ctx.fileOf(r.alert!.report, '')));
    try { await send(r.alert!.to, message(r.alert, 'test', v, r.old ? before(r.old, String(key).slice(0, 10)) : undefined, key)); return [200, { ok: true }]; }
    catch (e) { return [200, { ok: false, error: e.message }]; }
  }
  const a = find(String(b.id || ''));
  if (!a) return [404, { error: 'Alert not found.' }];
  if (p === '/_alerts/delete') { book.alerts = book.alerts.filter((x) => x !== a); save(); return [200, { ok: true }]; }
  if (p === '/_alerts/toggle') { a.enabled = !!b.enabled; a.rev++; if (a.state) { a.state.told = false; a.state.sendError = ''; } save(); return [200, { ok: true }]; }
  return [404, { error: 'not found' }];
}

/** For Health: alerts that cannot do their job. */
function issues() {
  const live = new Set<any>(ctx.reports().map((r: Dict) => r.id));
  return book.alerts.filter((a) => a.enabled && a.state && live.has(a.report) && (a.state.error || a.state.sendError)).map((a) => ({
    key: 'alert:' + a.id, sev: 'warn', kind: 'alert', id: a.report, at: a.state.at || 0, action: 'none',
    title: a.state.error ? `Alert "${a.name}" cannot be calculated` : `Alert "${a.name}" could not be sent`, detail: a.state.error || a.state.sendError }));
}
/** Names of the alerts that use a bot: it cannot be deleted under them. */
const usesBot = (bot: any) => book.alerts.filter((a) => a.to.kind === 'telegram' && a.to.bot === bot).map((a) => a.name);

const usesHook = (id: string) => book.alerts.filter((a) => a.to.kind === 'webhook' && a.to.hook === id).map((a) => a.name);

export { init, api, after, issues, usesBot, usesHook, crossed, decide, narrow };
