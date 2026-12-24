// datasets-prep.ts: cleaning steps of a Data entry item, between datasets.js (tables, uploads) and prep.js (the steps themselves).
//
//   • Saved with the item in datasets.json: prep = { v, at, by, steps, old: [earlier versions] }. The version goes up when the steps
//     change; rows already stored are never touched. No «prep», or no step switched on = the upload is read as it always was.
//   • An admin tries the steps on a sample file: it stays in memory for half an hour, or is the item's last uploaded file.
//   • Which version an upload used is kept in the table _dixi_prep of datasets.sqlite, made on the first use. It is not a new column of
//     _dixi_uploads, so an older version of Dixi can still write its history after a rollback.
//
// Addresses (inside /_datasets, called by datasets.js):
//   GET  /_datasets/prep?code=        the versions of the steps, for the people who may upload
//   POST /_datasets/prep/sample       admins: { fileName, b64 } or { code, last: true } → { token, … }
//   POST /_datasets/prep/preview      admins: { token, steps, look } → rows before and after, what each step did, suggestions

import type { Dict, Fn } from '../types/core.js';
import crypto = require('node:crypto');
import prep = require('./prep.js');
import { openFile } from './tablefile.js';

const SAMPLE_MS = 30 * 60000, SAMPLES = 8, SAMPLE_ROWS = 12, OLD = 50;
const samples = new Map();        // token → { by, buf, fileName, at, book, sheets: Map(sheet number → rows) }
let host: any = null;                  // { db, qTable, convert, columnName, lastFile, types }

const on = (ds: Dict) => (ds && ds.prep && ds.prep.steps || []).filter((s: Dict) => !s.off);
const active = (ds: any) => on(ds).length > 0;

/** The steps to save with an item: a sentence when they cannot be saved, else the object for the book (or undefined: none). */
function next(given: any, existing: Dict, by: any) {
  const old = (existing && existing.prep) || undefined;
  if (given === undefined || given === null) return old;
  const c = prep.check(given.steps);
  if (c.error) return c.error;
  if (JSON.stringify(c.steps) === JSON.stringify(old ? old.steps : [])) return old;
  const kept = old ? [{ v: old.v, at: old.at, by: old.by, steps: old.steps }].concat(old.old || []).slice(0, OLD) : [];
  return { v: (old ? old.v : 0) + 1, at: Date.now(), by, steps: c.steps, old: kept };
}
/** What the page needs to know about the steps of an item (undefined when it has none). */
const publicOf = (ds: Dict) => (ds.prep ? { v: ds.prep.v, on: active(ds), steps: ds.prep.steps } : undefined);

/** A decimal comma that no step reads: «1234,56» would lose its comma and become 123456 in a number column. */
function commaErrors(ds: Dict, res: Dict) {
  const out: any[] = [];
  for (const c of ds.columns.filter((x: Dict) => x.type === 'NUMBER' || x.type === 'INTEGER')) {
    const i = res.columns.findIndex((x: string) => x.trim().toUpperCase() === c.name.toUpperCase());
    if (i >= 0) for (const r of res.rows) {
      const x = r.v[i];
      if (typeof x !== 'string' || prep.commasFit(x.replace(/\s/g, '')) || !/^[\s\d.,-]+$/.test(x)) continue;
      const p = res.place(r, c.name);
      if (out.push({ row: p.row, column: p.column, message: `"${x.trim().slice(0, 60)}" has a decimal comma. An admin can add the step "${prep.TITLES.number}".` }) >= 200) return out;
    }
  }
  return out;
}
const twinText = (x: Dict) => `The header "${x.name}" is there twice, in the columns ${x.at.join(' and ')}.`;
/** Read an upload through the item's steps → { ok, rows, header, place, prep } for validate(), or { ok: false, … } with the reason. */
function read(ds: Dict, buf: any, fileName: any) {
  const v = ds.prep.v;
  let res: any;
  const said = (failed: Dict) => ({ ok: false, message: failed.message, errors: failed.errors, errorCount: failed.errorCount, rows: res ? (res.fx.length ? res.fx[res.fx.length - 1].out : 0) : 0,
    prep: { v, fx: res ? res.fx : [], failed: { step: failed.step, title: failed.title, message: failed.message } } });
  try { res = prep.run(openFile(buf, fileName), ds.prep.steps); } catch (e) { return said({ step: -1, title: '', message: e.message, errors: [] as any[], errorCount: 1 }); }
  if (!res.ok) return said(res.failed);
  const have = new Set<any>(res.columns.map((c: string) => c.trim().toUpperCase())), missing = ds.columns.filter((c: Dict) => !have.has(c.name.toUpperCase())).map((c: Dict) => `"${c.name}"`);
  if (missing.length) return said({ step: -1, title: '', errors: [] as any[], errorCount: missing.length,
    message: `After the cleaning steps there is no column ${missing.slice(0, 10).join(', ')}. The columns are ${res.columns.slice(0, 20).map((c: any) => `"${c}"`).join(', ')}.` });
  const twin = res.twins(ds.columns.map((c: Dict) => c.name));
  if (twin.length) return said({ step: -1, title: '', errors: [] as any[], errorCount: twin.length, message: `${twinText(twin[0])} Remove or rename one of them in a step, or correct the file.` });
  const commas = commaErrors(ds, res);
  if (commas.length) return said({ step: -1, title: '', errors: commas, errorCount: commas.length, message: 'Some numbers are written with a decimal comma.' });
  // An error in a header cell concerns every row made from it: it is said once.
  const heard = new Set<any>();
  const place = (r: Dict, column: string, message: any) => {
    const one = res.place(r, column), p = one || column.split('+').map((c: any) => res.place(r, c)).filter(Boolean).reduce((a: Dict, b: Dict) => ({ row: a.row, column: a.column + ' + ' + b.column, note: a.note + b.note }));
    const e = { row: p.row, column: p.column, message: message + p.note, to: column }, id = [e.row, e.column, e.message, column].join('|');
    if (p.row !== r.n) { if (heard.has(id)) return null; heard.add(id); }
    return e;
  };
  return { ok: true, rows: res.rows, header: res.columns, place, prep: { v, fx: res.fx } };
}

// ── history ─────────────────────────────────────────────────────────────────────
const T = '_dixi_prep';
const exists = () => !!host.db().prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(T);
function remember(batch: any, code: any, v: any) {
  host.db().exec(`CREATE TABLE IF NOT EXISTS ${T} (batch_id TEXT PRIMARY KEY, code TEXT, v INTEGER)`);
  host.db().prepare(`INSERT OR REPLACE INTO ${T} VALUES (?,?,?)`).run(batch, code, v);
}
/** Add the version of the steps to rows of the history. */
function withVersion(rows: any[]) {
  if (!exists()) return rows;
  const of = host.db().prepare(`SELECT v FROM ${T} WHERE batch_id=? AND code=?`);
  return rows.map((r: Dict) => { const x = of.get(r.batch_id, r.code); return x ? Object.assign(r, { prep: x.v }) : r; });
}
/** Forget what belongs to uploads that left the history, and to a deleted item. */
function forget(code?: any) {
  if (!exists()) return;
  if (code) host.db().prepare(`DELETE FROM ${T} WHERE code=?`).run(code);
  else host.db().exec(`DELETE FROM ${T} WHERE batch_id NOT IN (SELECT batch_id FROM _dixi_uploads)`);
}
function versions(ds: Dict) {
  const p = ds.prep;
  return { v: p ? p.v : 0, versions: p ? [{ v: p.v, at: p.at, by: p.by, steps: p.steps }].concat(p.old || []) : [] };
}

// ── trying the steps on a sample ────────────────────────────────────────────────
function sweep() { const t = Date.now() - SAMPLE_MS; for (const [k, s] of samples) if (s.at < t) samples.delete(k); while (samples.size > SAMPLES) samples.delete(samples.keys().next().value); }
/** Names and types for the item's columns, read from the cleaned rows. */
function guess(res: Dict) {
  const taken = new Set<any>();
  return res.columns.slice(0, 100).map((name: any, i: string | number) => {
    const v = res.rows.map((r: Dict) => r.v[i]).filter((x: string | null | undefined) => x !== '' && x !== null && x !== undefined && String(x).trim() !== '');
    const all = (f: Fn) => v.length > 0 && v.every((x: any) => f(x, String(x).trim()));
    const type = all((x: any, s: string) => (typeof x === 'number' ? Number.isInteger(x) : /^-?(0|[1-9]\d{0,14})$/.test(s))) ? 'INTEGER'      // «007» is a code, not a number
      : all((x: any, s: string) => typeof x === 'number' || /^-?(0|[1-9]\d{0,14})(\.\d+)?$|^-?[1-9]\d{0,2}(,\d{3})+(\.\d+)?$/.test(s)) ? 'NUMBER'
        : all((x: any, s: any) => typeof x === 'string' && !!host.convert({ type: 'DATE' }, x, s).value) ? 'DATE'
          : all((x: any) => typeof x === 'boolean') ? 'BOOLEAN' : all((x: any, s: any) => !!host.convert({ type: 'EMAIL' }, x, s).value) ? 'EMAIL' : 'STRING';
    return { from: name, name: host.columnName(name, taken), type };
  });
}
/** POST /_datasets/prep/…, admins only (datasets.js checked). → [status, answer] */
function api(p: string, b: Dict, by: any, find: any) {
  sweep();
  if (p === '/_datasets/prep/sample') {
    let buf = null, fileName = String(b.fileName || 'sample').slice(0, 120);
    if (b.last) {
      const ds = find(b.code), f = ds && host.lastFile(ds.code);
      if (!f) return [404, { error: 'No uploaded file is kept for this item. Choose a sample file.' }];
      buf = f.buf; fileName = f.name;
    } else buf = Buffer.from(String(b.b64 || ''), 'base64');
    if (!buf.length) return [400, { error: 'The file is empty.' }];
    if (buf.length > host.maxFile) return [400, { error: `File too large. The limit is ${host.maxFile / 1048576} MB.` }];
    let book;
    try { book = openFile(buf, fileName); book.read(0); } catch (e) { return [400, { error: e.message }]; }
    const token = crypto.randomBytes(16).toString('hex');
    for (const [k, s] of samples) if (s.by === by) samples.delete(k);        // one sample per person
    samples.set(token, { by, fileName, at: Date.now(), book, sheets: new Map() });
    sweep();
    return [200, { token, fileName, kind: book.kind, sheets: book.sheets }];
  }
  if (p === '/_datasets/prep/preview') {
    const s = samples.get(String(b.token || ''));
    if (!s || s.by !== by) return [410, { error: 'The sample file is no longer kept. Choose it again.' }];
    s.at = Date.now();
    const c = prep.check(b.steps);
    if (c.error) return [200, { ok: false, failed: { step: c.step, title: '', message: c.message || c.error, errors: [] as any[] }, fx: [] as any[], stepCols: [] as any[], suggest: [] as any[] }];
    const readSheet = (i: any) => { if (!s.sheets.has(i)) { s.sheets.clear(); s.sheets.set(i, s.book.read(i)); } return s.sheets.get(i); };
    let r;
    try { r = prep.run(s.book, c.steps, { read: readSheet, sample: SAMPLE_ROWS, look: Number.isInteger(b.look) ? b.look : -1, learn: true }); } catch (e) { return [400, { error: e.message }]; }
    const out: Dict = { ok: r.ok, sheet: r.sheet, first: r.first, failed: r.ok ? undefined : r.failed, fx: r.fx, stepCols: r.stepCols, before: r.before, after: r.after };
    if (r.ok) Object.assign(out, { columns: r.columns, total: r.rows.length, guess: guess(r), twins: r.twins((Array.isArray(b.columns) ? b.columns : []).slice(0, 200).map(String)).map(twinText) });
    try { out.suggest = prep.suggest(s.book, c.steps, { read: readSheet }); } catch (e) { out.suggest = []; }
    return [200, out];
  }
  return [404, { error: 'not found' }];
}

const CSS = `
.pr-found{border:1px solid var(--line);border-radius:10px;padding:10px 14px;background:var(--surface-2);margin:12px 0}
.pr-found ul{margin:6px 0 0;padding:0;list-style:none}.pr-found li{display:flex;gap:8px 12px;align-items:center;flex-wrap:wrap;padding:4px 0}.pr-found li>span{flex:1;min-width:180px;overflow-wrap:anywhere}
.pr-list{margin:8px 0 0;padding:0;list-style:none}.pr-s{border:1px solid var(--line);border-radius:10px;padding:8px 12px;margin-bottom:8px;background:var(--surface)}
.pr-s.look{border-color:var(--brand)}.pr-s.fail{border-color:var(--err)}.pr-s.isoff .pr-t,.pr-s.isoff .pr-w{opacity:.5}
.pr-top{display:flex;gap:6px 10px;align-items:center;flex-wrap:wrap}.pr-n{flex:1;min-width:200px;overflow-wrap:anywhere}.pr-t{font-weight:600}.pr-w{color:var(--muted);font-size:13px}
.pr-acts{display:flex;gap:4px;align-items:center;flex-wrap:wrap}.pr-acts button{height:30px;padding:0 8px}.pr-acts .sw{margin-right:4px}
.pr-fx{color:var(--muted);font-size:12.5px;margin-top:4px;overflow-wrap:anywhere}.pr-fx .q{white-space:pre-wrap}
.pr-form{display:grid;grid-template-columns:170px minmax(0,1fr);gap:8px 12px;align-items:start;margin-top:10px;padding-top:10px;border-top:1px dashed var(--line)}
.pr-form>label,.pr-form>.l{font-size:13px;color:var(--muted);padding-top:6px}.pr-form input:not([type=checkbox]):not([type=radio]),.pr-form select{max-width:340px;height:32px}
.pr-cols{display:flex;flex-wrap:wrap;gap:4px 14px;max-height:150px;overflow:auto;padding:6px 0}.pr-cols label,.pr-ck{display:inline-flex;gap:6px;align-items:center;font-size:13px;overflow-wrap:anywhere}
.pr-form input[type=checkbox],.pr-form input[type=radio]{width:auto;height:auto;margin:0}
.pr-ba{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px;margin-top:6px}.pr-tb{overflow:auto;max-height:330px;border:1px solid var(--line);border-radius:8px}
.pr-tb table{border:0;border-radius:0;display:table;overflow:visible;width:auto;min-width:100%}.pr-tb td,.pr-tb th{padding:5px 8px;font-size:12.5px;white-space:nowrap;max-width:220px;overflow:hidden;text-overflow:ellipsis}
.pr-tb th{position:sticky;top:0}.pr-tb td:first-child,.pr-tb th:first-child{color:var(--muted);text-align:right}
.pr-h{margin:18px 0 4px;font-size:14px}.pr-map{width:100%;max-width:640px;display:table}.pr-map select{height:32px}
.pr-did{border:1px solid var(--line);border-radius:10px;padding:10px 14px;margin:12px 0 0;background:var(--surface-2)}.pr-did ol{margin:6px 0 0;padding-left:22px}.pr-did li{margin-bottom:4px;font-size:13px;overflow-wrap:anywhere}
@media (max-width:760px){.pr-ba,.pr-form{grid-template-columns:minmax(0,1fr)}.pr-form>label,.pr-form>.l{padding-top:4px}}
`;

export = { init: (h: any) => { host = h; }, next, active, publicOf, read, remember, withVersion, forget, versions, api, CSS, TITLES: prep.TITLES };
