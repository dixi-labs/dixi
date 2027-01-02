// datasources/ask-worker.mts — asks one source the questions of the readers of detail tables (reports/rows.ts), several at a time.
//
// Started by askpool.ts and kept for some minutes: a process of its own for each question takes longer to start than most questions to
// answer, and 20 people who filter at once would need 2 GB. It gets { id, conn, sql, maxRows, maxBytes, timeoutMs } and answers
// { id, ok, rows: [[…]], ms } or { id, ok: false, error }; { stop: id } ends a question, at the source too.

import type { Dict } from '../types/core.js';
import { runQuery } from './dixi-connect.mjs';

const TEXT = 500;                                    // a longer text is cut: a page shows a line of it
const running = new Map<number, AbortController>();
const cell = (v: any) => {
  if (v === undefined || v === null || typeof v === 'number' || typeof v === 'boolean') return v === undefined ? null : v;
  const s = v instanceof Date ? v.toISOString() : typeof v === 'object' ? JSON.stringify(v) : String(v);
  return s.length > TEXT ? s.slice(0, TEXT) + '…' : s;
};
process.on('message', (m: Dict) => {
  if (m.stop) { const c = running.get(m.stop); if (c) c.abort(); return; }
  const c = new AbortController(), t = setTimeout(() => c.abort(), m.timeoutMs), t0 = Date.now(); running.set(m.id, c);
  const say = (o: Dict) => { clearTimeout(t); running.delete(m.id); if (process.connected) process.send!({ id: m.id, ms: Date.now() - t0, ...o }); };
  runQuery(m.conn, { sql: m.sql, timeoutMs: m.timeoutMs, maxBytes: m.maxBytes, signal: c.signal }).then((r) => {
    const names = r.columns.map((x: Dict) => x.name);
    say({ ok: true, rows: r.rows.slice(0, m.maxRows).map((x: Dict) => names.map((n: string) => cell(x[n]))) });
  }).catch((e) => say({ ok: false, stopped: c.signal.aborted, error: String(e && e.message || e).slice(0, 600) }));
});
// Dixi ended: nobody reads the answers, so the sources need not go on.
process.on('disconnect', () => { running.forEach((c) => c.abort()); setTimeout(() => process.exit(0), running.size ? 1500 : 0); });
