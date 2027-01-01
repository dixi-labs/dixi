// compare.ts — «Move from another tool»: the numbers of the old report next to the numbers of the new one, before anybody has to
// trust the new one (the report migration design notes; the matching itself is query/reconcile.js).
//
// A person exports the data of each chart from the old tool (Excel or CSV) or types a single number. Dixi suggests which column
// is which, the person confirms, and every number is compared with the report file itself (exportx.datasets): the numbers people
// will see, without asking the source again.
//
// The rule: while a report is being moved, its package is published only when every number that differs, or that one side lacks,
// has been fixed or accepted by the report owner with a reason. What was never compared does not block, and is never called a
// match: the screen, the Publish dialog and the record all count it separately. An acceptance is about two exact numbers; when
// one of them changes, it no longer counts.
//
// A Power BI report can also bring its project (.pbip): then Dixi says what of it moves over, and the request for an AI carries its
// formulas (move/). «Check» does that before anything is started, and keeps nothing.
//
// Book: <DATA>/compare/<report>.json, one file per report, plus the .xlsx record of every published version.
// Who: people who can edit the report. The old numbers are about everyone's rows, so people limited by row-level security never
// see them. Nothing here calls an AI: «Fix with AI» writes a request the person sends.

import type { Dict, Req, Res, User } from '../types/core.js';
import fs = require('node:fs');
import path = require('node:path');
import crypto = require('node:crypto');
import atomic = require('../lib/atomic.js');
import exportx = require('./exportx.js');
import runlog = require('./runlog.js');
import Metric = require('../query/metric.js');
import R = require('../query/reconcile.js');
import J = require('../move/project.js');
import { readBody, jsonTo, mail } from '../lib/http-util.js';

const MAX_FILE = 5 * 1048576, MAX_ITEMS = 60, MAX_ROWS = 20000, MAX_COLS = 60, SHOWN = 200, MAX_ACCEPT = 5000, MAX_RECORDS = 20;
const ID = /^[a-z0-9][a-z0-9-]{0,38}$/, FNS = ['sum', 'avg', 'min', 'max', 'count', 'distinct'], SCALES = [1, 1000, 1e6, 1e9, 0.01];
const OPEN = ['different', 'missing', 'extra'], NAMES: Dict = { match: 'Match', rounding: 'Rounding', different: 'Different', missing: 'Missing', extra: 'Extra', none: 'Not compared' };
let ctx: any = null;            // { DATA, cockpit, REPORTS, rls, note, parseFile }
function init(c: any) { ctx = c; }
/** A line in the report's log. A move can be older than its report: then only the server log gets it. */
function note(id: string, text: string) { const r = ctx.REPORTS.find((x: Dict) => x.id === id) || ctx.REPORTS.find((x: Dict) => x.id === `${id}-preview`); if (r) ctx.note(r.id, text); else console.log(`[compare] ${id}: ${text}`); }

const fail = (m: string | undefined, code?: number | undefined) => Object.assign(new Error(m), { user: true, code: code || 422 });
const cut = (v: string | null, n: number | undefined) => String(v == null ? '' : v).trim().slice(0, n);
const newId = (p: string) => p + crypto.randomBytes(4).toString('hex');
const dir = () => path.join(ctx.DATA, 'compare');
const file = (id: string) => path.join(dir(), id + '.json');
const recordFile = (id: string, r: string) => path.join(dir(), `${id}.${r}.xlsx`);
const baseOf = (id: string | null) => String(id || '').toLowerCase().trim().replace(/-preview$/, '');

/** The move of a report, or null. A damaged file is an error: «no move» would open the gate it guards. */
function load(id: string) {
  if (!ID.test(id)) return null;
  let t; try { t = fs.readFileSync(file(id), 'utf8'); } catch (e) { if (e.code === 'ENOENT') return null; throw e; }
  return JSON.parse(t);
}
function save(b: Dict) { fs.mkdirSync(dir(), { recursive: true }); b.rev = (b.rev || 0) + 1; atomic.writeFile(file(b.id), JSON.stringify(b), { mode: 0o600 }); }
/** The report was erased for good: its old numbers and records go with it. */
function forget(id: string) {
  if (!ID.test(id)) return;
  let names: any[] = []; try { names = fs.readdirSync(dir()); } catch { return; }
  names.filter((n) => n === id + '.json' || (n.startsWith(id + '.') && n.endsWith('.xlsx'))).forEach((n) => fs.rmSync(path.join(dir(), n), { force: true }));
}

// ── the new numbers ─────────────────────────────────────────────────────────────────────────────
/** What the old numbers are compared with: the preview while there is one, else the published version. */
function target(id: string) {
  for (const x of [`${id}-preview`, id]) {
    const r = ctx.REPORTS.find((y: Dict) => y.id === x); if (!r) continue;
    const key = ctx.cockpit.activePeriod(x), f = key ? ctx.cockpit.resolvePath(x, key) : '';
    if (f && fs.existsSync(f)) return { id: x, preview: x !== id, key, file: f };
    if (x !== id) return { id: x, preview: true, key: '', file: '' };       // a preview that is not built yet: never judge the old version in its place
  }
  return null;
}
const opened = new Map();                                                    // the last report files read: { stamp, sets, metrics }
function dataOf(t: any) {
  if (!t || !t.file) return null;
  const st = fs.statSync(t.file), stamp = [t.file, st.mtimeMs, st.size].join('|'), had = opened.get(t.id);
  if (had && had.stamp === stamp) return had;
  const model = (ctx.cockpit.specOf(t.id) || {} as Dict).model || {}, columns = model.columns || {}, comp = Metric.compile(model.metrics || [], columns);
  const labels = Object.fromEntries(Object.keys(columns).map((c) => [c, (columns[c] || {} as Dict).label || c]));
  const sets = exportx.datasets(t.file).map((s) => Object.assign(s, { labels }));
  const metrics = (model.metrics || []).map((m: Dict) => { try { return { id: m.id, name: m.name || m.id, columns: comp.columns(m.id) }; } catch { return null; } }).filter(Boolean);
  const x = { stamp, sets, metrics, comp };
  opened.delete(t.id); opened.set(t.id, x);
  if (opened.size > 3) opened.delete(opened.keys().next().value);
  return x;
}
const calc = (d: Dict) => (m: Dict, rows: any) => (m.to.startsWith('metric:') ? d.comp.value(m.to.slice(7), rows) : runlog.compute(rows, [{ id: 'v', column: m.to, fn: m.fn || 'sum' }]).v);

// ── one chart of the old report ─────────────────────────────────────────────────────────────────
const token = (item: Dict, c: Dict) => crypto.createHash('sha1').update([item.id, c.id, ...[c.old, c.now].map((v) => (v === null ? '-' : Number(v).toPrecision(12)))].join('|')).digest('base64url').slice(0, 14);
const countOld = (item: Dict) => item.columns.reduce((n: any, c: any, i: string | number) => (((item.map && item.map.cols[i]) || c).role === 'value' ? n + item.rows.filter((r: Dict) => r[i] !== null).length : n), 0);
const judged = new Map();                                                    // item + its map + the report file → the comparison
/** → { state: setup | wait | error | ok, counts, open, cells, … }. Every cell of a difference says whether it is accepted. */
function look(b: Dict, item: Dict, d: Dict) {
  const none = (state: string, error?: any) => ({ state, error: error || '', counts: { match: 0, rounding: 0, different: 0, missing: 0, extra: 0, none: countOld(item) }, cells: [] as any[], causes: [] as any[], open: 0, accepted: 0 });
  if (!item.map) return none('setup');
  if (!d) return none('wait');
  const key = [b.id, item.id, item.rev, d.stamp].join('|');
  if (!judged.has(key)) {
    let x;
    try {
      const set = d.sets.find((s: Dict) => s.name === item.map.dataset);
      if (!set) throw new Error(`The report no longer has the dataset "${item.map.dataset}".`);
      const gone = item.map.cols.find((c: Dict) => c.role === 'value' && c.to && (c.to.startsWith('metric:') ? !d.metrics.some((m: Dict) => m.id === c.to.slice(7) && m.columns.every((n: any) => set.columns.includes(n))) : !set.columns.includes(c.to)));
      if (gone) throw new Error(`The dataset "${set.name}" no longer has "${gone.to.replace('metric:', '')}".`);
      x = R.compare(item, item.map, set, calc(d));
      x.cells.forEach((c) => { if (OPEN.includes(c.kind)) c.token = token(item, c); });
    } catch (e) { x = { error: e.message }; }
    judged.set(key, x);
    while (judged.size > 2 * MAX_ITEMS) judged.delete(judged.keys().next().value);
  }
  const x = judged.get(key);
  if (x.error) return none('error', x.error);
  const signed = new Map(); (b.accepted || []).filter((a: Dict) => a.item === item.id).forEach((a: Dict) => a.tokens.forEach((t: any) => signed.set(t, a)));
  const off = x.cells.filter((c: Dict) => c.token), accepted = off.filter((c: Dict) => signed.has(c.token)).length;
  return Object.assign({ state: 'ok', error: '', signed, open: off.length - accepted, accepted }, x);
}
/** The whole move against the version that would be published. */
function examine(b: Dict) {
  const t = target(b.id); let d = null, problem = '';
  try { d = dataOf(t); if (d && !d.sets.length) problem = 'This report has no data inside, so its numbers cannot be read.'; } catch (e) { problem = e.message; }
  const items = b.items.map((item: any) => ({ item, r: look(b, item, d && !problem ? d : null) }));
  const sum: Dict = { match: 0, rounding: 0, different: 0, missing: 0, extra: 0, none: 0, open: 0, accepted: 0, errors: 0 };
  items.forEach(({ r }: Dict) => { Object.keys(r.counts).forEach((k) => { sum[k] += r.counts[k]; }); sum.open += r.open; sum.accepted += r.accepted; if (r.state === 'error') sum.errors++; });
  sum.old = sum.match + sum.rounding + sum.different + sum.missing + sum.none; sum.compared = sum.old - sum.none;
  return { t, d, problem, items, sum };
}
const many = (n: number, w: string, ws?: any) => `${n.toLocaleString('en-US')} ${n === 1 ? w : ws || w + 's'}`;
/** «126 of 130 numbers match · 2 different · 1 missing · 1 not compared» */
function line(s: any) {
  const out = [`${(s.match + s.rounding).toLocaleString('en-US')} of ${many(s.old, 'number')} match`];
  ['different', 'missing', 'extra'].forEach((k) => { if (s[k]) out.push(`${s[k].toLocaleString('en-US')} ${k}`); });
  if (s.accepted) out.push(`${s.accepted.toLocaleString('en-US')} accepted`);
  if (s.none) out.push(`${s.none.toLocaleString('en-US')} not compared`);
  return out.join(' · ');
}

// ── Publish ─────────────────────────────────────────────────────────────────────────────────────
/** null when this report is not being moved, else { ok, text, line, open } about its preview. A move that cannot be read blocks. */
function gate(id: string) {
  let b; try { b = load(baseOf(id)); } catch (e) { return { ok: false, open: 0, line: '', text: `The comparison with the old report could not be read: ${e.message}` }; }
  if (!b || b.status !== 'moving') return null;
  if (!b.items.length) return { ok: true, open: 0, compared: 0, line: 'No old numbers were added.', text: '' };
  const x = examine(b), s = x.sum;
  let text = '';
  if (x.problem) text = `The new numbers could not be read: ${x.problem}`;
  else if (s.open) text = `${many(s.open, 'number')} ${s.open === 1 ? 'differs' : 'differ'} from the old report. Fix or accept ${s.open === 1 ? 'it' : 'them'} first.`;
  else if (s.errors) text = `${many(s.errors, 'chart')} of the old report could not be compared: ${(x.items.find((i: Dict) => i.r.state === 'error') || { r: { error: '' } }).r.error}`;
  return { ok: !text, open: s.open, compared: s.compared, none: s.none, line: line(s), text };
}
/** Everything that was compared, as a workbook a person can hand on. */
function workbook(b: Dict, x: Dict, by: string) {
  const s = x.sum, at = (ms: any) => new Date(ms).toISOString().slice(0, 16).replace('T', ' ') + ' UTC', rows: any = [], sums: any = [];
  const nameOf = (item: Dict, c: Dict) => item.columns[Number(c.id.split('\u001f').pop())].name;
  x.items.forEach(({ item, r }: Dict) => {
    sums.push([item.name, ({ ok: r.open ? 'Differences open' : r.accepted ? 'Differences accepted' : 'Match', setup: 'Not compared', wait: 'Not compared', error: 'Could not be compared' } as Dict)[r.state], r.counts.match, r.counts.rounding, r.counts.different, r.counts.missing, r.counts.extra, r.accepted, r.counts.none, item.file || 'typed', item.by || '', item.filters || '', r.error || r.causes.map((c: Dict) => c.text).join(' ')]);
    r.cells.forEach((c: Dict) => { const a = c.token && r.signed.get(c.token); rows.push([item.name, c.key.join(' · '), nameOf(item, c), c.old, c.now, c.old !== null && c.now !== null ? Number((c.now - c.old).toPrecision(12)) : null, NAMES[c.kind], a ? a.reason : '', a ? a.by : '', a ? at(a.at) : '']); });
  });
  return exportx.xlsx([
    { name: 'Summary', columns: ['Item', 'Value'], rows: [['Report', b.title], ['Code', b.id], ['Moved from', b.from], ['Compared with', x.t ? `${x.t.preview ? 'preview' : 'published version'}, period ${x.t.key}` : ''], ['Result', line(s)], ['Old numbers', s.old], ['Compared', s.compared], ['Not compared', s.none], ['Still open', s.open], ['Written', at(Date.now())], ['By', by]] },
    { name: 'Charts', columns: ['Chart', 'Result', 'Match', 'Rounding', 'Different', 'Missing', 'Extra', 'Accepted', 'Not compared', 'File', 'Added by', 'Filters in the old report', 'Notes'], rows: sums },
    { name: 'Numbers', columns: ['Chart', 'Row', 'Number', 'Old', 'New', 'Difference', 'Result', 'Reason accepted', 'Accepted by', 'Accepted at'], rows },
  ]);
}
/** Called right before the preview is published: the record is written from exactly what the gate has judged. */
function beforePublish(id: string, v: any, user: User) {
  const b = load(baseOf(id)); if (!b || b.status !== 'moving' || !b.items.length) return null;
  const x = examine(b), r = 'r' + Date.now().toString(36);
  return { b, r, buf: workbook(b, x, user.email), entry: { r, v, at: Date.now(), by: mail(user.email), period: x.t ? x.t.key : '', line: line(x.sum) } };
}
/** The package is live: keep the record and end the move. Later packages read later data, so the old numbers no longer judge them. */
function published(id: string, p: Dict) {
  const b = load(baseOf(id)); if (!b || b.status !== 'moving') return;
  if (p) {
    fs.writeFileSync(recordFile(b.id, p.r), p.buf, { mode: 0o600 });
    b.records = [p.entry].concat(b.records || []);
    b.records.splice(MAX_RECORDS).forEach((o: Dict) => fs.rmSync(recordFile(b.id, o.r), { force: true }));
  }
  b.status = 'moved'; b.movedAt = Date.now();
  save(b);
}

// ── what the screen and an AI see ───────────────────────────────────────────────────────────────
const cellView = (c: Dict, r: Dict) => { const a = c.token && r.signed.get(c.token); return { key: c.key, column: c.column, old: c.old, now: c.now, kind: c.kind, token: c.token, accepted: a ? { by: a.by, at: a.at, reason: a.reason } : null }; };
function view(b: Dict, user: User) {
  const x = examine(b), owns = ctx.cockpit.canOwn(user, b.id);
  return { id: b.id, code: ctx.cockpit.codeOf(b.id), title: b.title, from: b.from, status: b.status, by: b.by, at: b.at, mayAccept: owns, line: line(x.sum), sum: x.sum, problem: x.problem, records: b.records || [],
    old: b.old ? J.brief(b.old, b.skip || []) : null,
    target: x.t ? { id: x.t.id, preview: x.t.preview, period: x.t.key, ready: !!x.t.file } : null,
    sets: x.d ? x.d.sets.map((s: Dict) => ({ name: s.name, rows: s.rows.length, columns: s.columns.map((c: string | number) => ({ name: c, label: s.labels[c] || c })) })) : [],
    metrics: x.d ? x.d.metrics.map((m: Dict) => ({ id: m.id, name: m.name, sets: x.d.sets.filter((s: Dict) => m.columns.every((c: any) => s.columns.includes(c))).map((s: Dict) => s.name) })) : [],
    items: x.items.map(({ item, r }: Dict) => {
      const rank = (c: Dict) => (c.token ? (r.signed.has(c.token) ? 1 : 0) : 2), cells = r.cells.filter((c: Dict) => c.token).sort((p: any, q: any) => rank(p) - rank(q));
      return { id: item.id, name: item.name, file: item.file, at: item.at, by: item.by, filters: item.filters, rows: item.rows.length, single: !!item.single, head: item.rows.slice(0, 5), columns: item.columns, map: item.map || null,
        suggested: !item.map && x.d ? R.suggest(item, x.d.sets, x.d.metrics) : null, state: r.state, error: r.error, counts: r.counts, open: r.open, accepted: r.accepted, causes: r.causes, orders: r.orders || {}, levels: r.levels || {},
        cells: cells.slice(0, SHOWN).map((c: any) => cellView(c, r)), more: Math.max(0, cells.length - SHOWN) };
    }) };
}
/** For the MCP tool compare_numbers: the shape of the old report, and what still differs. */
function forAi(id: string) {
  const b = load(baseOf(id)); if (!b) return null;
  const x = examine(b);
  return { report: b.id, title: b.title, moved_from: b.from, status: b.status, compared_with: x.t ? { version: x.t.preview ? 'preview' : 'published', period: x.t.key, ready: !!x.t.file } : null, result: line(x.sum), open_differences: x.sum.open, problem: x.problem || undefined,
    old_report: b.old ? J.forAi(b.old, b.skip || []) : undefined,
    old_charts: x.items.map(({ item, r }: Dict) => ({ name: item.name, filters_in_the_old_report: item.filters || undefined, columns: item.columns.map((c: Dict, i: string | number) => ({ name: c.name, kind: c.kind, is: ((item.map && item.map.cols[i]) || c).role === 'value' ? 'number' : ((item.map && item.map.cols[i]) || c).role === 'skip' ? 'not used' : 'identifies the row' })), row_count: item.rows.length, first_rows: item.rows.slice(0, 10),
      state: ({ ok: r.open ? 'differs' : 'agrees', setup: 'a person has not matched its columns yet', wait: 'no built version to compare with yet', error: 'could not be compared' } as Dict)[r.state], error: r.error || undefined, counts: r.state === 'ok' ? r.counts : undefined, likely_causes: r.causes.map((c: Dict) => c.text),
      differences: r.cells.filter((c: Dict) => c.token && !r.signed.has(c.token)).slice(0, 30).map((c: Dict) => ({ row: c.key.join(' · '), number: c.column, old: c.old, new: c.now, result: c.kind })) })) };
}
const q = (s: any) => '`' + String(s).replace(/`/g, "'") + '`';
/** A request to paste into an AI chat. rows: also the example rows; otherwise names and shapes only. */
function brief(b: Dict, itemId: string, rows: boolean) {
  const x = examine(b), list = itemId ? x.items.filter((i: Dict) => i.item.id === itemId) : x.items, L: any[] = [], num = (v: any) => (v === null ? 'none' : String(v));
  const building = !x.t || !itemId && !x.items.some((i: Dict) => i.r.state === 'ok');
  if (building) {
    L.push(`Build a Dixi report that replaces an existing ${b.from || 'report'} report: "${b.title}", report code ${q(b.id)}.`, '', 'I will attach screenshots of the old report. Keep its meaning: the same charts, the same definitions, the same filters. Improve the layout where the report standard says so.', '',
      `If you are connected to Dixi, call compare_numbers with report ${q(b.id)} to read the old numbers, agree the dates with me through plan_refresh, then send the package with create_report using this code. After the preview is ready, call compare_numbers again and fix what differs.`, ...(b.old ? J.lines(b.old, b.skip || [], rows) : []), ...(list.length ? ['', 'Charts and numbers of the old report:'] : []));
    list.forEach(({ item }: Dict) => {
      L.push('', `- **${item.name}** (${many(item.rows.length, 'row')})${item.filters ? `. Filters: ${rows ? item.filters.replace(/\s+/g, ' ') : 'some were on, ask me which'}` : ''}`);
      item.columns.forEach((c: Dict) => L.push(`  - ${q(c.name)}: ${c.role === 'value' ? 'number' : c.kind === 'date' ? 'date, identifies the row' : 'identifies the row'}`));
      if (rows) item.rows.slice(0, 5).forEach((r: any[]) => L.push(`  - example: ${r.map((v: any) => (v === null ? '' : String(v))).join(' | ').slice(0, 300)}`));
    });
    if (list.length || b.old) L.push('', 'Each chart needs its numbers in a dataset at that level of detail or finer, so that they can be compared. Ask me about every definition the screenshots do not show.');
    return L.join('\n') + '\n';
  }
  L.push(`The Dixi report "${b.title}" (code ${q(b.id)}) replaces a ${b.from || 'report'} report. Its numbers do not all agree with the old ones. Find out why and correct the SQL.`, '');
  list.filter(({ r }: Dict) => r.open || r.state === 'error').forEach(({ item, r }: Dict) => {
    L.push(`## ${item.name}`, '');
    if (r.state === 'error') { L.push(`Could not be compared: ${r.error}`, ''); return; }
    L.push(`Dataset ${q(item.map.dataset)}. ${many(r.counts.different, 'number')} different, ${r.counts.missing} only in the old report, ${r.counts.extra} only in the new one, ${r.counts.match + r.counts.rounding} agree.`, '');
    item.map.cols.forEach((c: Dict, i: string | number) => { if (c.to) L.push(`- old ${q(item.columns[i].name)} is compared with ${q(c.to.replace('metric:', 'metric '))}${c.fn && c.role === 'value' ? ` (${c.fn})` : ''}`); });
    // A cause may quote names from the data: with the rows only.
    r.causes.filter((c: Dict) => rows || !['names', 'group', 'cutoff'].includes(c.code)).forEach((c: Dict) => L.push(`- Likely cause: ${c.text}`));
    const off = r.cells.filter((c: Dict) => c.token && !r.signed.has(c.token));
    if (rows && off.length) { L.push('', '| Row | Number | Old | New |', '|---|---|---|---|'); off.slice(0, 10).forEach((c: Dict) => L.push(`| ${c.key.join(' · ').replace(/\|/g, '/')} | ${c.column.replace(/\|/g, '/')} | ${num(c.old)} | ${num(c.now)} |`)); }
    L.push('');
  });
  if (b.old) L.push(...J.lines(b.old, b.skip || [], rows), '');
  L.push('The old numbers are not always right: if the new calculation is correct, say so and explain the difference instead of forcing the numbers to agree. Never hard-code a number.', '', `If you are connected to Dixi: get_package, correct it, propose_change, wait for get_build_status, then check with compare_numbers (report ${q(b.id)}).`);
  return L.join('\n') + '\n';
}

// ── editing ─────────────────────────────────────────────────────────────────────────────────────
/** What a person chose, checked against the report that is there. */
function readMap(item: Dict, m: Dict, d: Dict) {
  if (!d) throw fail('The new report has no version to compare with yet.');
  const set = d.sets.find((s: Dict) => s.name === String((m && m.dataset) || '')); if (!set) throw fail('Select a dataset.');
  const has = (c: string) => set.columns.includes(c), given = Array.isArray(m.cols) ? m.cols : [];
  const cols = item.columns.map((c: Dict, i: number) => {
    const g = given[i] || {}, role = ['key', 'value', 'skip'].includes(g.role) ? g.role : 'skip', to = String(g.to || '');
    if (role === 'skip') return { role };
    if (role === 'key') { if (!to) throw fail(`Select what "${c.name}" is matched with, or "Do not use".`); if (!has(to)) throw fail(`There is no column "${cut(to, 60)}".`); return { role, to }; }
    const o: Dict = { role, to };
    if (to.startsWith('metric:')) { if (!d.metrics.some((x: Dict) => 'metric:' + x.id === to && x.columns.every(has))) throw fail(`The metric "${cut(to.slice(7), 60)}" cannot be calculated from "${set.name}".`); }
    else if (to) { if (!has(to)) throw fail(`There is no column "${cut(to, 60)}".`); o.fn = FNS.includes(g.fn) ? g.fn : 'sum'; }
    if (SCALES.includes(Number(g.scale)) && Number(g.scale) !== 1) o.scale = Number(g.scale);
    if (g.decimal === '.' || g.decimal === ',') o.decimal = g.decimal;
    return o;
  });
  if (!cols.some((c: Dict) => c.role === 'value' && c.to)) throw fail('Select what at least one number is compared with.');
  const where = (Array.isArray(m.where) ? m.where : []).filter((w: Dict) => w && w.column && cut(w.value, 200)).slice(0, 6).map((w: Dict) => {
    if (!has(String(w.column))) throw fail(`There is no column "${cut(w.column, 60)}".`);
    return { column: String(w.column), op: ['is', 'from', 'to'].includes(w.op) ? w.op : 'is', value: cut(w.value, 200) };
  });
  return { dataset: set.name, cols, where };
}
function readItem(b: Dict, body: Dict) {
  const old = body.item ? b.items.find((x: Dict) => x.id === body.item) : null;
  if (body.item && !old) throw fail('Chart not found.', 404);
  if (!old && b.items.length >= MAX_ITEMS) throw fail(`At most ${MAX_ITEMS} charts per report.`);
  const name = cut(body.name, 120) || (old && old.name) || cut(String(body.fileName || '').replace(/\.[a-z]+$/i, ''), 120);
  if (!name) throw fail('Enter a name.');
  let t;
  if (body.value !== undefined) {
    const v = cut(body.value, 60); if (!R.number(v, R.decimalOf([v]))) throw fail(`"${v}" is not a number.`);
    t = { columns: [{ name: 'Value', kind: 'number', role: 'value' }], rows: [[v]], filters: '', single: true, file: '' };
  } else {
    const buf = Buffer.from(String(body.b64 || ''), 'base64');
    if (!buf.length) throw fail('Select a file.');
    if (buf.length > MAX_FILE) throw fail(`File too large. The limit is ${MAX_FILE / 1048576} MB.`, 413);
    let rows; try { rows = ctx.parseFile(buf, String(body.fileName || '')); } catch (e) { throw fail(e.message); }
    try { t = R.readTable(rows); } catch (e) { throw fail(e.message); }
    if (t.rows.length > MAX_ROWS) throw fail(`${t.rows.length.toLocaleString('en-US')} rows. The limit is ${MAX_ROWS.toLocaleString('en-US')} per chart: export it summarized.`);
    if (t.columns.length > MAX_COLS) throw fail(`${t.columns.length} columns. The limit is ${MAX_COLS} per chart.`);
    if (!t.columns.some((c) => c.kind === 'number')) throw fail('No number column was found in this file.');
    (t as Dict).file = cut(body.fileName, 200);
  }
  const same = old && old.map && old.columns.map((c: Dict) => c.name).join('|') === t.columns.map((c) => c.name).join('|');       // a newer export of the same chart keeps its matching
  return Object.assign({ id: old ? old.id : newId('c'), name, rev: ((old && old.rev) || 0) + 1, map: same ? old.map : null }, t, body.filters !== undefined ? { filters: cut(body.filters, 1000) } : {});
}

// ── addresses ───────────────────────────────────────────────────────────────────────────────────
/** May this person see the old numbers of a report? → '' or why not. */
function refuse(user: User, id: string) {
  if (!ID.test(id)) return ['Report code: lowercase letters, digits and hyphens only.', 422];
  if (!ctx.cockpit.canEdit(user, id)) return ['You need edit access on this report.', 403];
  if (ctx.rls && ctx.rls.isOn(id) && ctx.rls.scopeFor(user, id)) return ['This report uses row-level security. Its comparison is visible only to users with access to all data.', 403];
  return null;
}
function api(req: Req, res: Res, url: URL, user: User) {
  const p = url.pathname;
  if (req.method === 'GET' && (p === '/_compare.client.js' || p === '/_compare.project.js')) {
    res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-cache' });
    res.end(fs.readFileSync(path.join(__dirname, p === '/_compare.client.js' ? 'compare.client.js' : '../move/project.client.js')));
    return true;
  }
  if (p !== '/_compare' && !p.startsWith('/_compare/')) return false;
  const json = jsonTo(res), answer = (e: Dict) => { if (!e.user) console.log('[compare]', e.stack || e); json(e.user ? e.code : 500, { error: e.message }); };
  if (req.method === 'GET') {
    try {
      if (p === '/_compare' && url.searchParams.get('list')) { json(200, { moves: list(user) }); return true; }
      const id = baseOf(url.searchParams.get('id')), no = refuse(user, id); if (no) throw fail(String(no[0]), Number(no[1]));
      const b = load(id); if (!b) throw fail('This report is not being moved.', 404);
      if (p === '/_compare') { json(200, view(b, user)); return true; }
      if (p === '/_compare/project') { if (!b.old) throw fail('No project was added.', 404); json(200, J.full(b.old, b.skip || [])); return true; }
      if (p === '/_compare/record') {
        const r = String(url.searchParams.get('r') || ''), kept = r && (b.records || []).find((x: Dict) => x.r === r);
        if (r && !kept) throw fail('Record not found.', 404);
        const buf = kept ? fs.readFileSync(recordFile(id, r)) : workbook(b, examine(b), user.email);
        res.writeHead(200, { 'content-type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'content-disposition': `attachment; filename="${id}-comparison${kept ? '-' + kept.v : ''}.xlsx"`, 'cache-control': 'no-store' });
        res.end(buf); return true;
      }
      throw fail('not found', 404);
    } catch (e) { answer(e); return true; }
  }
  if (req.method !== 'POST') { json(405, { error: 'Method not allowed.' }); return true; }
  if (!/^application\/json/i.test(req.headers['content-type'] || '')) { json(415, { error: 'JSON only.' }); return true; }
  readBody(req, p === '/_compare/item' ? Math.ceil(MAX_FILE * 1.4) + 4096 : ['/_compare/project', '/_compare/check'].includes(p) ? J.MAX_BODY : 1048576).then((body) => {
    if (!body || typeof body !== 'object') throw fail(['/_compare/project', '/_compare/check'].includes(p) ? 'This project is too large to check.' : p === '/_compare/item' ? `File too large. The limit is ${MAX_FILE / 1048576} MB.` : 'Invalid JSON.', 400);
    json(200, post(p.slice('/_compare/'.length), body, user));
  }).catch(answer);
  return true;
}
function list(user: User) {
  let names: any[] = []; try { names = fs.readdirSync(dir()); } catch { return []; }
  return names.filter((n) => n.endsWith('.json')).map((n) => n.slice(0, -5)).filter((id) => !refuse(user, id)).map((id) => { try { const b = load(id); return b && b.status === 'moving' ? { id, title: b.title, from: b.from, at: b.at, items: b.items.length } : null; } catch { return null; } })
    .filter(Boolean).sort((a, b) => b!.at - a!.at);
}
function post(what: string, body: Dict, user: User) {
  if (what === 'check') {                                                     // is this report worth moving? Nothing is kept
    if (!ctx.cockpit.mayDraft(user)) throw fail('You need edit access on a report.', 403);
    const { reports, old } = J.open(body); return old ? J.full(old, J.known(old, body.skip)) : { reports };
  }
  const id = baseOf(body.id), no = refuse(user, id), who = mail(user.email); if (no) throw fail(String(no[0]), Number(no[1]));
  let b = load(id);
  if (what === 'start') {
    if (b && b.status === 'moving') return view(b, user);
    const r = ctx.REPORTS.find((x: Dict) => x.id === id), title = cut(body.title, 120) || (r && (ctx.cockpit.titleOf(id) || r.title)) || '';
    if (!r) { const used = ctx.cockpit.codeInUse(id); if (used) throw fail(`Code ${id.toUpperCase()} is already used by report ${used}.`, 409); if (ctx.cockpit.inTrash(id)) throw fail(`Code ${id.toUpperCase()} belongs to a report in Trash.`, 409); }
    if (title.length < 3) throw fail('Enter a name of at least 3 characters.');
    b = { id, title, from: cut(body.from, 60) || 'another tool', status: 'moving', by: who, at: Date.now(), items: (b && b.items) || [], accepted: [] as any[], records: (b && b.records) || [], ...(b && b.old ? { old: b.old, skip: b.skip } : {}) };
    save(b); note(id, `${who} started comparing this report with ${b.from}`);
    return view(b, user);
  }
  if (!b) throw fail('This report is not being moved.', 404);
  if (what === 'brief') return { text: brief(b, body.item ? String(body.item) : '', body.rows === true) };
  if (b.status !== 'moving') throw fail('This move has ended. Start a new comparison first.', 409);
  const item = b.items.find((x: Dict) => x.id === body.item);
  const owner = () => { if (!ctx.cockpit.canOwn(user, id)) throw fail('Only the report owner can do this.', 403); };
  const reason = () => { const t = cut(body.reason, 500); if (t.length < 5) throw fail('Enter a reason of at least 5 characters.'); return t; };
  const findItem = () => { if (!item) throw fail('Chart not found.', 404); return item; };
  const now = (x: any) => { const e = examine(b); return e.items.find((y: Dict) => y.item === x).r; };
  if (what === 'project') {
    const { reports, old } = J.open(body); if (!old) return { reports };
    b.old = old; b.skip = J.known(old, body.skip);
    note(id, `${who} added the Power BI project "${old.name}"`);
  } else if (what === 'pages') {
    if (!b.old) throw fail('No project was added.', 404);
    b.skip = J.known(b.old, body.skip);
  } else if (what === 'forget') { delete b.old; delete b.skip; }
  else if (what === 'item') {
    const n = readItem(b, body); Object.assign(n, { by: who, at: Date.now() });
    if (item) b.items[b.items.indexOf(item)] = n; else b.items.push(n);
  } else if (what === 'map') {
    const it = findItem(), t = target(id); let d; try { d = dataOf(t); } catch (e) { throw fail(e.message); }
    // Leaving a number or some rows out of the comparison is as good as accepting them.
    const map = readMap(it, body.map, d), had = it.map ? now(it) : null;
    if (had && had.open && !ctx.cockpit.canOwn(user, id)) { const dropped = it.map.cols.some((c: Dict, i: string | number) => c.role === 'value' && c.to && !map.cols[i].to), cutRows = JSON.stringify(it.map.where) !== JSON.stringify(map.where); if (dropped || cutRows) owner(); }
    it.map = map; it.rev++;
  } else if (what === 'remove') {
    const it = findItem(); if (now(it).open) owner();
    b.items = b.items.filter((x: any) => x !== it); b.accepted = b.accepted.filter((a: Dict) => a.item !== it.id);
    note(id, `${who} removed the old numbers "${it.name}"`);
  } else if (what === 'accept') {
    const it = findItem(); owner(); const why = reason(), r = now(it), open = new Set<any>(r.cells.filter((c: Dict) => c.token && !r.signed.has(c.token)).map((c: Dict) => c.token));
    const chosen = body.all === true ? [...open] : (Array.isArray(body.tokens) ? body.tokens : []).filter((t: any) => open.has(t));
    // «all» is what was on the screen: when the report changed meanwhile, there is something else to look at first.
    if (body.all === true && Number(body.count) !== chosen.length) throw fail('The numbers have changed. Review them again.', 409);
    if (!chosen.length) throw fail('These numbers have changed or are already accepted. Review them again.', 409);
    if (chosen.length > MAX_ACCEPT) throw fail(`${chosen.length.toLocaleString('en-US')} differences are too many to accept at once. Correct the report or its matching first.`);
    b.accepted.push({ id: newId('a'), item: it.id, tokens: chosen, n: chosen.length, reason: why, by: who, at: Date.now() });
    note(id, `${who} accepted ${many(chosen.length, 'new number')} of "${it.name}": ${why.slice(0, 200)}`);
  } else if (what === 'reopen') {
    const it = findItem(); owner(); b.accepted = b.accepted.filter((a: Dict) => a.item !== it.id);
    note(id, `${who} withdrew the accepted numbers of "${it.name}"`);
  } else if (what === 'end') {
    owner(); const why = reason(); b.status = 'ended'; b.ended = { by: who, at: Date.now(), reason: why };
    note(id, `${who} stopped comparing with ${b.from}: ${why.slice(0, 200)}`);
  } else throw fail('not found', 404);
  save(b);
  return view(b, user);
}

export = { init, api, gate, beforePublish, published, forget, forAi, refuse, has: (id: string) => { try { const b = load(baseOf(id)); return !!b && b.status === 'moving'; } catch { return true; } } };
