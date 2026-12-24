// reportchecks.ts — are the numbers of a report still right? (the report data model design notes, D3)
//
// Plain rules and counting, no AI and no extra question to the source: while a query's rows are still in memory,
// dixi-query.mjs counts a few things (compute), and after the build the engine compares them (judge).
//
//   while building    the same row twice at the query's level of detail · two queries that should give one total do not
//   from the 1st run  a column of numbers with no value in any row (a source column that was renamed or removed)
//   after a refresh   far fewer rows or a far smaller total than usual · a closed month that changed · rows that lost their
//                     region, store… (a new shop the list does not know yet)
//
// Silent when all is well. A person answers for a difference with a reason (accept); it comes back only when it grows.
// Book: WORK/<report>/checks.json { runs: [last 40], issues, key, at, ok: { code: { level, reason, by, at } } }

import type { Dict } from '../types/core.js';
import fs = require('node:fs');
import path = require('node:path');
import filecache = require('../lib/filecache.js');
import M = require('../query/metric.js');
import E = require('../query/engine.js');

const MAX_ROWS = 200000, KEEP = 40, PREV = 5, NEED = 3, DROP = 0.6, CLOSED_PCT = 0.5, TOTAL_PCT = 0.5;
let ctx: any = null;                  // { WORK, note }
const init = (c: Dict) => { ctx = c; };
const low = (s: string) => String(s).toLowerCase();

/** What to count in one query. read = lineage.read() of its SQL or null. → plan, or null when there is nothing to count. */
function planFor(spec: Dict, q: Dict, read: any) {
  const m = spec.model || {}, cols = m.columns || {}, metrics = m.metrics || [], comp = M.compile(metrics, cols);
  const outs = read && read.ok ? read.outputs : [];
  const grain = ((m.datasets || {} as Dict)[q.label] || {} as Dict).grain || (read && read.ok && read.grain) || null;
  const used = new Set<any>(metrics.flatMap((x: Dict) => M.aggs(comp.ast(x.id)).filter((a: Dict) => a.fn === 'sum' || a.fn === 'avg').map((a: Dict) => a.col)));
  const sums = metrics.length ? [...used] : outs.filter((o: Dict) => o.kind === 'sum').map((o: Dict) => o.name);
  const cats = [...new Set(Object.keys(cols).filter((c) => cols[c].use).concat(grain || []))].filter((c) => c !== q.time);
  const recon = (m.reconcile || []).map((r: any, i: any) => ({ i, r })).filter((x: Dict) => x.r.datasets.includes(q.label))
    .map((x: Dict) => ({ i: x.i, where: x.r.where || {}, ast: comp.ast(x.r.metric) }));
  return { grain, sums: sums.slice(0, 20), cats: cats.slice(0, 10), time: q.time || '', recon };
}

/** Counted in the query's own process, on its rows. */
function compute(rows: any[], p: Dict) {
  const n = rows.length;
  const first = rows[0] || {}, name = new Map(Object.keys(first).map((k) => [low(k), k])), real = (c: string) => name.get(low(c));
  // Columns without a single value. Stops at the first value found, so it costs one pass only for the empty ones.
  const blank = Object.keys(first).filter((c) => rows.every((r: Dict) => r[c] === null || r[c] === undefined || r[c] === ''));
  const numbers = p.sums.map(real).filter((c: string) => blank.includes(c));
  const out: Dict = Object.assign({ rows: n, blank }, numbers.length ? { noNumbers: numbers } : {});
  if (n > MAX_ROWS) return Object.assign(out, { big: true });
  const g = (p.grain || []).map(real);
  if (n && g.length && g.every(Boolean)) {
    const seen = new Set<any>(), ex: any[] = []; let dup = 0;
    for (const r of rows) { const k = JSON.stringify(g.map((c: string | number) => r[c])); if (seen.has(k)) { dup++; if (ex.length < 3) { const t = g.map((c: string | number) => String(r[c]).slice(0, 40)).join(' · '); if (!ex.includes(t)) ex.push(t); } } else seen.add(k); }
    out.dup = dup; if (dup) { out.dupEx = ex; out.grain = g; }
  }
  const num = (v: string | null | undefined) => (v === null || v === undefined || v === '' ? NaN : Number(v)), sums = p.sums.map(real).filter(Boolean);
  if (sums.length) {
    out.sums = {}; sums.forEach((c: string | number) => { let t = 0; for (const r of rows) { const v = num(r[c]); if (Number.isFinite(v)) t += v; } out.sums[c] = t; });
    const t = p.time && real(p.time);
    if (t) {
      const ms: Dict = {};
      for (const r of rows) { const k = /^\d{4}-\d{2}/.test(String(r[t])) ? String(r[t]).slice(0, 7) : ''; if (!k) continue; const o = ms[k] || (ms[k] = {}); sums.forEach((c: string | number) => { const v = num(r[c]); if (Number.isFinite(v)) o[c] = (o[c] || 0) + v; }); }
      const ks = Object.keys(ms).sort().slice(-36); if (ks.length > 1) out.months = Object.fromEntries(ks.map((k) => [k, ms[k]]));
    }
  }
  const cats = p.cats.map(real).filter(Boolean);
  if (cats.length) { out.empty = {}; cats.forEach((c: string | number) => { let k = 0; for (const r of rows) if (r[c] === null || r[c] === undefined || r[c] === '') k++; out.empty[c] = k; }); }
  if (p.recon.length) {
    out.recon = {};
    for (const x of p.recon) {
      let rs = rows;
      for (const k of Object.keys(x.where)) {
        const c = real(k); if (!c) continue;                                     // this data has no such column: already only that month
        let v = String(x.where[k]);
        if (v === '@latest') v = rs.reduce((a: string, r: Dict) => (r[c] != null && String(r[c]) > a ? String(r[c]) : a), '');
        rs = rs.filter((r: Dict) => String(r[c]) === v);
      }
      out.recon[x.i] = E.evalAst(x.ast, rs);
    }
  }
  return out;
}

// ── judging one run ─────────────────────────────────────────────────────────────────────────────
const fmt = (n: any) => (Math.abs(n) >= 100 || Number.isInteger(n) ? Math.round(n) : Math.round(n * 100) / 100).toLocaleString('en-US');
const pct = (a: number, b: number) => (b ? Math.round(Math.abs(a - b) / Math.abs(b) * 1000) / 10 : a ? 100 : 0);
const MON = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const monthOf = (k: any) => `${MON[Number(k.slice(5, 7)) - 1]} ${k.slice(0, 4)}`;
/** Runs this one may be compared with: the same package, an earlier version, the same time of day, newest first. */
const before = (runs: any[], cur: Dict) => runs.filter((r: Dict) => r.pkg === cur.pkg && r.key < cur.key && r.key.slice(10) === cur.key.slice(10)).sort((a: Dict, b: Dict) => (a.key < b.key ? 1 : -1));
/** run = { key, pkg, stats: { label: compute() } } → issues [{ code, kind, title, detail, queries, level, build }] */
function judge(spec: Dict, run: Dict, runs: any) {
  const out: any[] = [], m = spec.model || {}, cols = m.columns || {}, lab = (c: string) => (cols[c] && cols[c].label) || c, S = run.stats || {};
  const metrics = new Map<string, any>((m.metrics || []).map((x: Dict) => [x.id, x]));
  const past = before(runs || [], run), when = (r: Dict) => r.key.slice(0, 10).split('-').reverse().join('/');
  (m.reconcile || []).forEach((r: Dict, i: string | number) => {
    const vs = r.datasets.map((d: string | number) => [d, S[d] && S[d].recon ? S[d].recon[i] : undefined]).filter((x: any[]) => typeof x[1] === 'number');
    if (vs.length < 2) return;
    const a = vs[0], b = vs.slice(1).reduce((x: any[], y: any[]) => (pct(y[1], a[1]) > pct(x[1], a[1]) ? y : x)), d = pct(b[1], a[1]);
    if (d > (r.tolerance === undefined ? TOTAL_PCT : r.tolerance)) out.push({ code: `total:${r.metric}:${a[0]}:${b[0]}`, kind: 'total', build: true, level: d, queries: [a[0], b[0]],
      title: `${(metrics.get(r.metric) || {} as Dict).name || r.metric} does not reconcile: ${d}% difference`, detail: `Query "${a[0]}" returns ${fmt(a[1])}; query "${b[0]}" returns ${fmt(b[1])}. Both are reported as the same metric.` });
  });
  for (const l of Object.keys(S)) {
    const s = S[l], ps = past.map((r: Dict) => Object.assign({ key: r.key }, r.stats[l])).filter((x: Dict) => x.rows !== undefined), p1 = ps[0];
    if (s.dup) out.push({ code: `dup:${l}`, kind: 'dup', build: true, level: s.dup, queries: [l], title: `Query "${l}" returns ${fmt(s.dup)} duplicate rows`, detail: `Expected one row per ${s.grain.map(lab).join(', ')}. Duplicates include ${s.dupEx.join('; ')}. Totals count these rows more than once.` });
    // Needs no history: a metric that is empty in every row is wrong on the first run too. Other columns only when they had values before.
    const gone = (s.noNumbers || []).concat(p1 && p1.rows && p1.blank ? (s.blank || []).filter((c: string) => !p1.blank.includes(c) && !(s.noNumbers || []).includes(c) && !(c in (s.empty || {} as Dict))) : []);
    for (const c of gone) out.push({ code: `blank:${l}:${c}`, kind: 'blank', build: true, level: 100, queries: [l], title: `${lab(c)} has no values`,
      detail: `Column "${c}" of query "${l}" is empty in ${s.rows === 1 ? 'the only row' : `all ${fmt(s.rows)} rows`}. The column may have been renamed or removed in the source.` });
    // Before there are enough runs to know what is usual, only a fall to nothing is reported.
    if (p1 && ps.length < NEED) {
      if (p1.rows && !s.rows) out.push({ code: `rows:${l}`, kind: 'rows', level: 100, queries: [l], title: `Query "${l}" returned no rows`, detail: `${fmt(p1.rows)} rows on ${when(p1)}. The source may not be fully loaded.` });
      else for (const c of Object.keys(s.sums || {})) if (!gone.includes(c) && !s.sums[c] && p1.sums && p1.sums[c] > 0) out.push({ code: `sum:${l}:${c}`, kind: 'rows', level: 100, queries: [l], title: `${lab(c)} is zero`, detail: `${fmt(p1.sums[c])} in query "${l}" on ${when(p1)}, 0 in this run.` });
    }
    if (ps.length >= NEED) {
      const min = Math.min(...ps.slice(0, PREV).map((x: Dict) => x.rows));
      if (min >= 10 && s.rows < min * DROP) out.push({ code: `rows:${l}`, kind: 'rows', level: pct(s.rows, min), queries: [l], title: `Query "${l}" returned significantly fewer rows than usual`, detail: `${fmt(s.rows)} rows in this run; at least ${fmt(min)} in each of the last ${Math.min(PREV, ps.length)} runs. The source may not be fully loaded.` });
      else for (const c of Object.keys(s.sums || {})) {
        if (gone.includes(c)) continue;
        const vs = ps.slice(0, PREV).map((x: Dict) => x.sums && x.sums[c]).filter((v: any) => typeof v === 'number'), w = vs.length >= NEED ? Math.min(...vs) : 0;
        if (w > 0 && s.sums[c] < w * DROP) out.push({ code: `sum:${l}:${c}`, kind: 'rows', level: pct(s.sums[c], w), queries: [l], title: `${lab(c)} is significantly lower than usual`, detail: `${fmt(s.sums[c])} in query "${l}" in this run; at least ${fmt(w)} in each of the last ${vs.length} runs.` });
      }
    }
    if (!p1) continue;
    // Months both runs hold, finished before the earlier one was read. The oldest month may be cut by a moving window.
    if (s.months && p1.months) {
      const ks = Object.keys(s.months).slice(1).filter((k) => p1.months[k] && k !== Object.keys(p1.months)[0] && k < p1.key.slice(0, 7));
      const ds = ks.flatMap((k) => Object.keys(s.months[k]).filter((c) => typeof p1.months[k][c] === 'number').map((c) => ({ k, c, a: p1.months[k][c], b: s.months[k][c], d: pct(s.months[k][c], p1.months[k][c]) }))).filter((x) => x.d > CLOSED_PCT).sort((x, y) => y.d - x.d);
      if (ds.length) { const x = ds[0]; out.push({ code: `closed:${l}`, kind: 'closed', level: x.d, queries: [l], title: `Values of a closed month changed: ${monthOf(x.k)}`, detail: `${lab(x.c)}: ${fmt(x.a)} on ${when(p1)}, ${fmt(x.b)} in this run (${x.d}%).${ds.length > 1 ? ` Other changed values in past months: ${ds.length - 1}.` : ''} Reports already sent show the previous value.` }); }
    }
    for (const c of Object.keys(s.empty || {})) {
      if (!s.empty[c] || !p1.empty || p1.empty[c] === undefined || s.empty[c] <= p1.empty[c] * 1.5 || s.empty[c] - p1.empty[c] < 1) continue;
      out.push({ code: `empty:${l}:${c}`, kind: 'empty', level: s.empty[c], queries: [l], title: `Rows without ${lab(c)}`, detail: `Query "${l}" returned ${fmt(s.empty[c])} rows without ${lab(c)}, compared with ${fmt(p1.empty[c])} on ${when(p1)}. A new value may be missing from the lookup table.` });
    }
  }
  return out;
}

// ── the book ────────────────────────────────────────────────────────────────────────────────────
const checksFile = (id: string) => path.join(ctx.WORK, id, 'checks.json');
function loadBook(id: string) { try { const x = JSON.parse(fs.readFileSync(checksFile(id), 'utf8')); return { runs: x.runs || [], issues: x.issues || [], key: x.key || '', at: x.at || 0, ok: x.ok || {} }; } catch { return { runs: [] as any[], issues: [] as any[], key: '', at: 0, ok: {} as Dict }; } }
function saveBook(id: string, b: Dict) { fs.mkdirSync(path.dirname(checksFile(id)), { recursive: true }); fs.writeFileSync(checksFile(id) + '.tmp', JSON.stringify(b)); fs.renameSync(checksFile(id) + '.tmp', checksFile(id)); }
/** After a build. Only the version people open decides what is shown; an old date read again joins the history quietly. */
function after(id: string, spec: any, run: Dict, current: boolean) {
  const b = loadBook(id);
  if (current) { b.issues = judge(spec, run, b.runs); b.key = run.key; b.at = Date.now(); }
  b.runs = b.runs.filter((r: Dict) => r.key !== run.key).concat([run]).sort((x: Dict, y: Dict) => (x.key < y.key ? -1 : 1)).slice(-KEEP);
  saveBook(id, b);
  return current ? b.issues : [];
}
const quiet = (b: Dict, i: Dict) => { const a = b.ok[i.code]; return !!a && i.level <= a.level * 1.5; };
/** What still needs a look, for the version people open. */
function open(id: string) { const b = filecache.json(checksFile(id)); return b ? (b.issues || []).filter((i: any) => !quiet({ ok: b.ok || {} }, i)) : []; }
function state(id: string) { const b = loadBook(id); return { key: b.key, issues: b.issues.filter((i: any) => !quiet(b, i)), accepted: b.issues.filter((i: any) => quiet(b, i)).map((i: Dict) => Object.assign({}, i, b.ok[i.code])) }; }
function accept(id: string, code: string, reason: any, by: string) {
  const b = loadBook(id), i = b.issues.find((x: Dict) => x.code === code);
  if (!i) return 'This issue no longer exists.';
  if (String(reason || '').trim().length < 5) return 'Enter a reason of at least 5 characters.';
  b.ok[code] = { level: i.level, reason: String(reason).trim().slice(0, 300), by, at: Date.now() };
  saveBook(id, b); ctx.note(id, `${by} accepted the issue "${i.title}". Reason: ${b.ok[code].reason}`);
  return '';
}
/** Publish: the preview's version becomes the published one, with what was counted while it was built. */
function carry(from: string, to: string) {
  const p = loadBook(from), b = loadBook(to);
  if (!p.runs.length) return;
  const r = p.runs.find((x: Dict) => x.key === p.key) || p.runs[p.runs.length - 1];
  b.runs = b.runs.filter((x: Dict) => x.key !== r.key).concat([r]).sort((x: Dict, y: Dict) => (x.key < y.key ? -1 : 1)).slice(-KEEP);
  b.issues = p.issues; b.key = p.key; b.at = p.at; saveBook(to, b);
}

export { init, planFor, compute, judge, after, open, state, accept, carry, loadBook, MAX_ROWS };
