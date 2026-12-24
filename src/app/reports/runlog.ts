// runlog.ts — the numbers of every run of a report, side by side (R4 of the data periods and refresh design notes).
//
// Versions answer «what did people see at 10:00?», one page at a time. The log answers «how did revenue move from 10:00 to 15:00,
// and against 10:00 yesterday?»: the package names a few numbers in spec.json and each run writes them down once.
//   "log": [{ "id": "revenue", "name": "Revenue", "query": "kpi", "column": "revenue", "fn": "sum", "where": { "month": "@latest" } }]
// Kept as one line per run in WORK/<report>/runlog.jsonl, longer than the versions themselves. The last runs are embedded in the
// page (window.DIXI_PERIOD.log) so a chart can draw them, except in reports with row-level security: these are totals over ALL
// rows and must not reach somebody who may only see some of them.

import type { Dict } from '../types/core.js';
import fs = require('node:fs');
import path = require('node:path');
const FNS = ['sum', 'avg', 'min', 'max', 'count', 'distinct'];
const MAX_DEFS = 12, KEEP = 5000, EMBED = 300;
let ctx: any = null;        // { WORK }
const init = (c: Dict) => { ctx = c; };
const file = (id: string) => path.join(ctx.WORK, id, 'runlog.jsonl');

/** Check the declaration in a package. → error text or null. */
function check(spec: Dict) {
  const L = spec && spec.log;
  if (L === undefined) return null;
  if (!Array.isArray(L) || !L.length || L.length > MAX_DEFS) return `"log" must be a list of 1 to ${MAX_DEFS} entries.`;
  const ids = new Set<any>();
  for (const d of L) {
    if (!d || typeof d !== 'object' || !/^[a-z][a-z0-9_]{0,29}$/.test(String(d.id || ''))) return 'Every entry of "log" needs an "id": lowercase letters, digits and _.';
    if (ids.has(d.id)) return `"log" has two entries with the id "${d.id}".`;
    ids.add(d.id);
    const q = (spec.queries || []).find((x: Dict) => x && x.label === d.query);
    if (!q) return `"log" entry "${d.id}": there is no query "${String(d.query || '').slice(0, 30)}".`;
    if (!q.connection || (q.file && !/\.sql$/.test(q.file))) return `"log" entry "${d.id}": query "${q.label}" must read from a connection (SQL, range or path).`;
    if (!FNS.includes(d.fn)) return `"log" entry "${d.id}": "fn" must be one of ${FNS.join(', ')}.`;
    if (d.fn !== 'count' && !(typeof d.column === 'string' && d.column.length <= 64)) return `"log" entry "${d.id}": specify the "column" for "${d.fn}".`;
    if (d.name !== undefined && !(typeof d.name === 'string' && d.name.length <= 60)) return `"log" entry "${d.id}": "name" must not exceed 60 characters.`;
    if (d.where !== undefined && (!d.where || typeof d.where !== 'object' || Array.isArray(d.where) || Object.keys(d.where).length > 5)) return `"log" entry "${d.id}": "where" must have the form { "column": "value" } or use "@latest".`;
  }
  return null;
}
/** The numbers one query contributes. Rows are objects; numbers may arrive as text from some sources. */
function compute(rows: any[], defs: any[]) {
  const out: Dict = {};
  for (const d of defs || []) {
    let rs = rows || [];
    for (const k of Object.keys(d.where || {})) {
      let v = String(d.where[k]);
      if (v === '@latest') v = rs.reduce((a: string, r: Dict) => (r[k] != null && String(r[k]) > a ? String(r[k]) : a), '');
      rs = rs.filter((r: Dict) => String(r[k]) === v);
    }
    if (d.fn === 'count') { out[d.id] = rs.length; continue; }
    const vs = rs.map((r: Dict) => r[d.column]).filter((v: string | null | undefined) => v !== null && v !== undefined && v !== '');
    if (d.fn === 'distinct') { out[d.id] = new Set(vs.map(String)).size; continue; }
    const ns = vs.map(Number).filter(Number.isFinite);
    if (!ns.length) { out[d.id] = null; continue; }
    const total = ns.reduce((a: any, b: any) => a + b, 0);
    out[d.id] = d.fn === 'sum' ? total : d.fn === 'avg' ? total / ns.length : ns.reduce((a: number, b: number) => (d.fn === 'min' ? Math.min(a, b) : Math.max(a, b)));
  }
  return out;
}
function read(id: string) {
  let t; try { t = fs.readFileSync(file(id), 'utf8'); } catch { return []; }
  return t.split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
}
/** One run. A version read again is written again: the log shows that a number changed, it does not rewrite the past. */
function append(id: string, row: Dict) {
  if (!row || !row.v || !Object.keys(row.v).length) return;
  fs.mkdirSync(path.dirname(file(id)), { recursive: true });
  fs.appendFileSync(file(id), JSON.stringify(row) + '\n');
  const ds = read(id);
  if (ds.length > KEEP * 1.1) (require('../lib/atomic.js') as typeof import('../lib/atomic.js')).writeFile(file(id), ds.slice(-KEEP).map((x) => JSON.stringify(x)).join('\n') + '\n');
}
/** For the page: the last value of each version, oldest first. */
function embed(id: string, extra?: Dict) {
  const m = new Map();
  for (const r of read(id).concat(extra ? [extra] : [])) { m.delete(r.key); m.set(r.key, { key: r.key, kind: r.kind, readAt: r.readAt, values: r.v }); }
  let ds = [...m.values()].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)).slice(-EMBED);
  while (ds.length > 1 && JSON.stringify(ds).length > 80000) ds = ds.slice(Math.ceil(ds.length / 4));      // it travels in an environment variable
  return ds;
}
function csv(id: string, defs: any) {
  const q = (v: any) => { const s = v === null || v === undefined ? '' : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const rs = read(id), ks = [...new Set<any>((defs || []).map((d: Dict) => d.id).concat(...rs.map((r) => Object.keys(r.v))))], labelOf = (k: any) => ((defs || []).find((d: Dict) => d.id === k) || {} as Dict).name || k;
  return '\ufeff' + [['version', 'kind', 'read_at', 'partial'].concat(ks.map(labelOf)).map(q).join(',')]
    .concat(rs.map((r) => [r.key, r.kind, r.readAt, r.partial ? 'yes' : ''].concat(ks.map((k) => r.v[k])).map(q).join(','))).join('\n') + '\n';
}
export { init, check, compute, append, read, embed, csv, FNS, MAX_DEFS };
