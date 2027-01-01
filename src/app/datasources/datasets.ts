// datasets.ts — Data entry: tables that people fill in by uploading a file or by a form,
// and that reports query with SQL through the built-in connection «dixi».
//
// Everything runs inside Dixi, so a self-hosted install needs no outside service:
//   • A TABLE is defined by an admin: code, columns with rules (type, required, key, length, min/max,
//     regex, allowed values), write mode (append / replace), retention, who may upload.
//   • UPLOAD FILE: upload .xlsx / .csv → the server parses and checks every cell → shows errors by row and
//     column, or a preview → «Submit» writes. Every upload is one batch in the history; an append batch can be undone.
//   • FILL IN FORM: questions (with sections and «show only if» rules) built in the form builder; the table behind a form
//     is created from its questions. One row per submission, same column rules. Entries go to the table, to a
//     Google Sheet, or both (see «Google Sheet outbox» below).
//   • Storage: one SQLite file (node:sqlite, built into Node 22 — no npm package) at <DATA>/datasets.sqlite.
//     One SQL table per Dixi table, named by its code, plus four system columns:
//     _batch_id, _uploaded_at (UTC ISO), _uploaded_by, _source ('upload' | 'form').
//   • Reports read it with `"connection": "dixi"` and plain SQL, e.g. SELECT * FROM sales_targets.
//     The query process opens the file READ-ONLY (dixi-connect.mjs), so a report can never change the data.
//
// Table definitions live in <DATA>/datasets.json (a book like connections.json). Raw uploaded files are kept
// in <DATA>/datasets-files/<code>/ for HISTORY_DAYS, then removed with their history rows.
// UI text is English; other languages come later from the i18n layer.

import type { Dict, Fn, Req, Res, User } from '../types/core.js';
import fs = require('node:fs');
import path = require('node:path');
import ledger = require('../lib/ledger.js');
import crypto = require('node:crypto');
import { CSS as FRAME_CSS, TIP_JS } from '../system/dixi-ui.js';
import { readBody, jsonTo, mail } from '../lib/http-util.js';
import { parseFile } from './tablefile.js';
import { commasFit } from './prep.js';
import cleaning = require('./datasets-prep.js');       // cleaning steps of an item: what happens between the file and the check

let DatabaseSync: any = null;
try { ({ DatabaseSync } = (require('node:sqlite') as typeof import('node:sqlite'))); } catch (e) { /* Node without sqlite: the feature reports itself off */ }

const TYPES = ['STRING', 'INTEGER', 'NUMBER', 'DATE', 'BOOLEAN', 'EMAIL'];
const SQL_TYPE: Dict = { STRING: 'TEXT', EMAIL: 'TEXT', DATE: 'TEXT', INTEGER: 'INTEGER', BOOLEAN: 'INTEGER', NUMBER: 'REAL' };
const CODE_RE = /^[a-z][a-z0-9_]{1,39}$/;
const COL_RE = /^[A-Za-z][A-Za-z0-9_]{0,62}$/;
const META = ['_batch_id', '_uploaded_at', '_uploaded_by', '_source'];
const MAX_ROWS = 50000;
const MAX_ERRORS = 200;
const MAX_FILE = 12 * 1024 * 1024;
const HISTORY_DAYS = 180;
const PENDING_MS = 30 * 60000;
const DAY_MS = 86400000;

const esc = (v: any) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' } as Dict<string>)[c]);
const qi = (n: string) => '"' + String(n).replace(/"/g, '""') + '"';
const nowIso = () => new Date().toISOString();
const batchId = () => crypto.randomBytes(4).toString('hex').toUpperCase();

let ctx: any = null;          // { DATA, isAdmin, isGuest, groups(), inGroup(gid, email) }
let book: Dict = { items: [] as any[] };
let db: any = null;
const PENDING_BYTES = 40 * 1048576;
const pending = new Map(); // token → { code, by, fileName, buf, data, at }

// Client scripts are plain files read once: no template-literal escaping to get wrong.
const CLIENT: Dict = {};
const clientJs = (name: string) => {
  if (!CLIENT[name]) CLIENT[name] = fs.readFileSync(path.join(__dirname, name), 'utf8').replace(/<\/script/gi, '<\\/script');
  return CLIENT[name];
};

// ── book + database ─────────────────────────────────────────────────────────────
const bookFile = () => path.join(ctx.DATA, 'datasets.json');
const dbPath = () => path.join(ctx.DATA, 'datasets.sqlite');
const fileDir = (code: string) => path.join(ctx.DATA, 'datasets-files', code);
function loadBook() {
  book = ledger.load(bookFile()); if (!book || !Array.isArray(book.items)) book = { items: [] as any[] };
}
function saveBook() { ledger.save(bookFile(), JSON.stringify(book, null, 1), { mode: 0o600, undo: loadBook }); }
const find = (code: string) => book.items.find((x: Dict) => x.code === code);
function openDb() {
  if (db) return db;
  if (!DatabaseSync) throw new Error('Data entry is unavailable. This Node version has no built-in SQLite.');
  fs.mkdirSync(ctx.DATA, { recursive: true });
  db = new DatabaseSync(dbPath());
  db.exec(`CREATE TABLE IF NOT EXISTS _dixi_uploads (batch_id TEXT, at TEXT, by TEXT, code TEXT, file_name TEXT,
    rows INTEGER, mode TEXT, status TEXT, message TEXT, source TEXT, file TEXT)`);
  return db;
}
function tableExists(code: any) { return !!openDb().prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(code); }
function rowCount(code: any) { try { return tableExists(code) ? openDb().prepare(`SELECT COUNT(*) AS n FROM ${qi(code)}`).get().n : 0; } catch (e) { return 0; } }
function currentCols(code: any) { return openDb().prepare(`PRAGMA table_info(${qi(code)})`).all().map((c: Dict) => ({ name: c.name, type: c.type })); }
/** Create the SQL table, or add the columns the definition gained. Never drops a column (old data stays queryable). */
function syncTable(ds: Dict) {
  const d = openDb();
  if (!tableExists(ds.code)) {
    const cols = ds.columns.map((c: Dict) => `${qi(c.name)} ${SQL_TYPE[c.type]}`).concat(META.map((m) => `${qi(m)} TEXT`));
    d.exec(`CREATE TABLE ${qi(ds.code)} (${cols.join(', ')})`);
    return;
  }
  const existing = currentCols(ds.code).map((c: Dict) => c.name.toLowerCase());
  for (const c of ds.columns) if (!existing.includes(c.name.toLowerCase())) d.exec(`ALTER TABLE ${qi(ds.code)} ADD COLUMN ${qi(c.name)} ${SQL_TYPE[c.type]}`);
  for (const m of META) if (!existing.includes(m)) d.exec(`ALTER TABLE ${qi(ds.code)} ADD COLUMN ${qi(m)} TEXT`);
}
function historyRow(row: Dict) {
  openDb().prepare('INSERT INTO _dixi_uploads VALUES (?,?,?,?,?,?,?,?,?,?,?)').run(
    row.batch, nowIso(), row.by, row.code, row.fileName || '', row.rows || 0, row.mode || '', row.status, String(row.message || '').slice(0, 500),
    row.source || 'upload', row.file || '');
  if (row.prep) cleaning.remember(row.batch, row.code, row.prep);
}

// ── permissions ─────────────────────────────────────────────────────────────────
const isAdmin = (u: any) => !!u && ctx.isAdmin(u);
const isGuest = (u: any) => !u || (ctx.isGuest && ctx.isGuest(u));
function isUploader(ds: Dict, u: any) {
  if (isGuest(u)) return false;
  if (isAdmin(u)) return true;
  if (ds.active === false) return false;
  const e = mail(u.email);
  return (ds.uploaders || []).some((g: Dict) => (g.kieu === 'email' ? mail(g.id) === e : g.kieu === 'nhom' ? !!(ctx.inGroup && ctx.inGroup(g.id, e)) : false));
}
function isFiller(ds: Dict, u: any) {
  if (!ds.form || !ds.form.enabled || ds.mode !== 'append' || isGuest(u)) return false;
  if (ds.active === false && !isAdmin(u)) return false;
  return ds.form.audience === 'all' ? true : isUploader(ds, u);
}
/** What the menu shows for this person: «Data entry» when there is something to upload or fill in (admins: always). */
function tools(u: any) {
  if (!DatabaseSync || isGuest(u)) return { entry: false };
  const n = book.items.filter((d: any) => isUploader(d, u) || isFiller(d, u)).length;
  return { entry: isAdmin(u) || n > 0, entryCount: n };
}

// ── definition check ────────────────────────────────────────────────────────────
function normalize(b: Dict, existing: any) {
  const code = String(b.code || '').trim().toLowerCase();
  if (!CODE_RE.test(code) || /^(sqlite_|_dixi)/.test(code)) return 'Code: 2–40 characters, lowercase a–z, 0–9 and _, starting with a letter.';
  const cols = Array.isArray(b.columns) ? b.columns : [];
  if (!cols.length) return 'Add at least one column.';
  if (cols.length > 100) return 'At most 100 columns.';
  const seen = new Set<any>();
  const columns: any = [];
  for (const c of cols) {
    const name = String(c.name || '').trim();
    if (!COL_RE.test(name)) return `Column "${name}": use letters, digits and _, starting with a letter.`;
    if (META.includes(name.toLowerCase())) return `Column "${name}" is reserved by Dixi.`;
    if (seen.has(name.toLowerCase())) return `Column "${name}" is duplicated.`;
    seen.add(name.toLowerCase());
    const type = TYPES.includes(String(c.type).toUpperCase()) ? String(c.type).toUpperCase() : 'STRING';
    const numOrNull = (v: string | null | undefined) => (v === '' || v === null || v === undefined || isNaN(Number(v)) ? null : Number(v));
    const regex = String(c.regex || '').trim().slice(0, 300);
    if (regex) { try { new RegExp(regex); } catch (e) { return `Column "${name}": the regex is not valid.`; } }
    columns.push({
      name, type, required: !!c.required, key: !!c.key,
      maxLength: numOrNull(c.maxLength), min: numOrNull(c.min), max: numOrNull(c.max), regex,
      allowed: (Array.isArray(c.allowed) ? c.allowed : String(c.allowed || '').split(/[,;|\n]/)).map((s: any) => String(s).trim()).filter(Boolean).slice(0, 200),
      note: String(c.note || '').trim().slice(0, 200),
    });
  }
  const mode = b.mode === 'replace' ? 'replace' : 'append';
  const uploaders = (Array.isArray(b.uploaders) ? b.uploaders : [])
    .filter((g: Dict) => g && (g.kieu === 'email' ? /^[^\s@]+@[^\s@]+$/.test(String(g.id).trim()) : g.kieu === 'nhom' && g.id))
    .map((g: Dict) => ({ kieu: g.kieu, id: g.kieu === 'email' ? mail(g.id) : String(g.id) })).slice(0, 500);
  const f = b.form || {};
  const prep = cleaning.next(b.prep, existing, b.savedBy);
  if (typeof prep === 'string') return prep;
  return {
    code, columns, mode, uploaders, prep,
    name: String(b.name || code).trim().slice(0, 80) || code,
    description: String(b.description || '').trim().slice(0, 500),
    tags: (Array.isArray(b.tags) ? b.tags : String(b.tags || '').split(/[,;]/)).map((s: any) => String(s).trim()).filter(Boolean).slice(0, 10),
    retentionDays: Math.max(0, Math.min(3650, Number(b.retentionDays) || 0)),
    active: b.active !== false,
    // The form is built in the Form tab (form builder). Saving the Settings tab keeps it as it is;
    // a Replace table cannot take form entries, so switching to Replace turns the form off.
    form: b.form === undefined && existing && existing.form
      ? Object.assign({}, existing.form, { enabled: !!existing.form.enabled && mode === 'append',
        removed: (existing.form.removed || []).filter((n: any) => columns.some((c: Dict) => c.name === n)) })
      : { enabled: !!f.enabled && mode === 'append', audience: f.audience === 'all' ? 'all' : 'uploaders',
        title: String(f.title || '').trim().slice(0, 120), intro: String(f.intro || '').trim().slice(0, 1000) },
    by: existing ? existing.by : undefined, at: existing ? existing.at : undefined,
  };
}

// ── forms: questions on top of a table ────────────────────────────────────────────
// A form is a list of QUESTIONS (with sections and «show only if» rules) over the columns of a table. The form
// builder creates the table and its columns from the questions, so the person building a form never deals with
// SQL names or column types. Forms made before the builder have no question list: their questions are derived
// from the columns (a 1–5 INTEGER becomes a rating, a BOOLEAN a Yes/No…), so they render right without migrating.
const QTYPES: Dict = { text: 'STRING', paragraph: 'STRING', number: 'NUMBER', single: 'STRING', dropdown: 'STRING', multi: 'STRING',
  rating: 'INTEGER', yesno: 'BOOLEAN', date: 'DATE', email: 'EMAIL', photo: 'STRING', signature: 'STRING' };
const MEDIA_Q = ['photo', 'signature'];
const CHOICE_Q = ['single', 'dropdown', 'multi'];
const DESTS = ['portal', 'sheet', 'both'];
const MEDIA_MAX = 1536 * 1024;            // one photo or signature, after the browser shrank it
const Q_ID_RE = /^[a-z][a-z0-9_]{0,39}$/;
const plainText = (s: string) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D');
/** A column name from a question label: «Độ sạch sẽ (1–5)» → Do_sach_se_1_5. */
function columnName(label: any, taken: any) {
  let b = plainText(label).replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40) || 'Answer';
  if (!/^[A-Za-z]/.test(b)) b = 'Q_' + b;
  if (META.includes(b.toLowerCase())) b = 'Q' + b;
  let name = b, i = 2;
  while (taken.has(name.toLowerCase())) name = `${b.slice(0, 36)}_${i++}`;
  taken.add(name.toLowerCase());
  return name;
}
function questionFromCol(c: Dict) {
  let type = 'text';
  if (c.allowed && c.allowed.length) type = c.allowed.length <= 5 ? 'single' : 'dropdown';
  else if (c.type === 'BOOLEAN') type = 'yesno';
  else if (c.type === 'INTEGER' && c.min !== null && c.max !== null && c.max - c.min >= 1 && c.max - c.min <= 9) type = 'rating';
  else if (c.type === 'INTEGER' || c.type === 'NUMBER') type = 'number';
  else if (c.type === 'DATE') type = 'date';
  else if (c.type === 'EMAIL') type = 'email';
  else if (c.maxLength && c.maxLength > 300) type = 'paragraph';
  return { id: 'c_' + c.name.toLowerCase().slice(0, 38), column: c.name, label: c.name.replace(/_/g, ' '), help: c.note || '', type,
    required: !!c.required, options: CHOICE_Q.includes(type) ? c.allowed.slice() : [],
    scale: type === 'rating' ? { min: c.min, max: c.max, minLabel: '', maxLabel: '' } : null, section: '', showIf: null };
}
/** The questions of a form, in order. Columns added later in Settings are asked too — but not the columns whose
 *  question was removed in the form builder (form.removed): those stay in the table with their old answers only. */
function questionsOf(ds: Dict) {
  const f = ds.form || {};
  const removed = new Set<any>(f.removed || []);
  const qs = (Array.isArray(f.questions) ? f.questions : []).filter((q: Dict) => ds.columns.some((c: Dict) => c.name === q.column));
  const existing = new Set<any>(qs.map((q: Dict) => q.column));
  return qs.concat(ds.columns.filter((c: Dict) => !existing.has(c.name) && !removed.has(c.name)).map(questionFromCol));
}
/** Columns not asked in the form, as questions ready to be put back (form builder: «Not in the form»). */
function removedQuestions(ds: Dict) {
  const existing = new Set<any>(questionsOf(ds).map((q: Dict) => q.column));
  return ds.columns.filter((c: Dict) => !existing.has(c.name)).map(questionFromCol);
}
/** Made from questions (not from an uploaded table): the form is its main way in. Forms saved before 20.12.2026 have no
 *  «origin»: they count as made from questions when every column belongs to a question written in the builder. */
function fromForm(ds: Dict) {
  const f = ds.form || {};
  if (f.origin) return f.origin === 'form';
  const c = new Set<any>((f.questions || []).filter((q: Dict) => !String(q.id).startsWith('c_')).map((q: Dict) => q.column));
  return ds.columns.every((x: Dict) => c.has(x.name));
}
/** Which questions are shown for a set of answers (keyed by column). Same rule as the browser (datasets-formfill.client.ts). */
function visibleOf(qs: any[], v: Dict) {
  const on: Dict = {};
  for (const q of qs) {
    let show = true;
    const si = q.showIf;
    if (si && si.q) {
      const src = qs.find((x: Dict) => x.id === si.q);
      if (!src || !on[src.id]) show = false;
      else {
        const a = v[src.column];
        const arr = (Array.isArray(a) ? a : a === undefined || a === null || a === '' ? [] : src.type === 'multi' ? String(a).split(/;\s*/) : [a])
          .map((x) => String(x).trim().toUpperCase()).filter(Boolean);
        const hit = arr.includes(String(si.value == null ? '' : si.value).trim().toUpperCase());
        show = si.op === 'answered' ? arr.length > 0 : si.op === 'neq' ? !hit : hit;
      }
    }
    on[q.id] = show;
  }
  return on;
}
/** Form settings + questions from the builder. Returns an error string or the clean form. */
function normalizeForm(b: Dict, existing: Dict): Dict | string {
  const title = String(b.title || '').trim().slice(0, 120);
  if (!title) return 'A form title is required.';
  const sections = (Array.isArray(b.sections) ? b.sections : []).slice(0, 20).map((s: Dict) => ({
    id: Q_ID_RE.test(String(s.id || '')) ? String(s.id) : 's' + crypto.randomBytes(3).toString('hex'),
    title: String(s.title || '').trim().slice(0, 120), description: String(s.description || '').trim().slice(0, 500) }));
  const raw = Array.isArray(b.questions) ? b.questions : [];
  if (!raw.length) return 'Add at least one question.';
  if (raw.length > 100) return 'A form can have at most 100 questions.';
  const ids = new Set<any>();
  const questions: any = [];
  for (const [i, q] of raw.entries()) {
    const n = `Question ${i + 1}`;
    const label = String(q.label || '').trim().slice(0, 300);
    if (!label) return `${n}: the question text is required.`;
    const type = QTYPES[q.type] ? q.type : 'text';
    const id = Q_ID_RE.test(String(q.id || '')) && !ids.has(q.id) ? String(q.id) : 'q' + crypto.randomBytes(3).toString('hex');
    ids.add(id);
    let options: any[] = [];
    if (CHOICE_Q.includes(type)) {
      const seen = new Set<any>();
      options = (Array.isArray(q.options) ? q.options : String(q.options || '').split('\n')).map((o: any) => String(o).trim().slice(0, 200))
        .filter((o: string) => o && !seen.has(o.toUpperCase()) && seen.add(o.toUpperCase())).slice(0, 100);
      if (options.length < (type === 'multi' ? 1 : 2)) return `${n} ("${label.slice(0, 40)}"): add ${type === 'multi' ? 'at least one choice' : 'at least two choices'}.`;
      if (type === 'multi' && options.some((o: any) => o.includes(';'))) return `${n}: choices of a "Choose several" question cannot contain ";".`;
    }
    let scale = null;
    if (type === 'rating') {
      const s = q.scale || {};
      const min = Number(s.min) === 0 ? 0 : 1;
      const hi = Math.max(min + 1, Math.min(10, Math.round(Number(s.max) || 5)));
      scale = { min: min, max: hi, minLabel: String(s.minLabel || '').trim().slice(0, 40), maxLabel: String(s.maxLabel || '').trim().slice(0, 40) };
    }
    let showIf = null;
    const si = q.showIf;
    if (si && si.q) {
      const src = questions.find((x: Dict) => x.id === si.q);
      if (!src) return `${n}: the display condition must refer to an earlier question.`;
      if (MEDIA_Q.includes(src.type)) return `${n}: the display condition cannot refer to a photo or a signature.`;
      showIf = { q: src.id, op: ['eq', 'neq', 'answered'].includes(si.op) ? si.op : 'eq', value: String(si.value == null ? '' : si.value).slice(0, 200) };
    }
    const sec = sections.find((s: Dict) => s.id === q.section);
    questions.push({ id, column: String(q.column || ''), label, help: String(q.help || '').trim().slice(0, 300), type,
      required: !!q.required, options, scale, section: sec ? sec.id : '', showIf,
      keep: !!q.keep && !MEDIA_Q.includes(type) });         // keep: the next entry starts with the same answer
  }
  const destination = DESTS.includes(b.destination) ? b.destination : 'portal';
  let sheet = null;
  if (destination !== 'portal') {
    const s = b.sheet || {};
    const conn = String(s.connection || '').trim();
    const lst = ctx.sheetConnections ? ctx.sheetConnections() : [];
    const c = lst.find((x: Dict) => x.id === conn);
    if (!c) return 'Select a Google Sheets connection. An admin adds connections on the Connections page.';
    if (!c.writable) return `Connection "${c.name}" cannot add rows: ${c.how}.`;
    const m = /\/d\/([A-Za-z0-9_-]{20,})/.exec(String(s.spreadsheet || ''));
    const spreadsheet = m ? m[1] : String(s.spreadsheet || '').trim();
    if (!/^[A-Za-z0-9_-]{20,}$/.test(spreadsheet)) return 'Paste the Google Sheet link (or its ID).';
    sheet = { connection: conn, spreadsheet, tab: String(s.tab || '').trim().slice(0, 90) || 'Form entries' };
  }
  return { enabled: b.enabled !== false, audience: b.audience === 'all' ? 'all' : 'uploaders', title,
    intro: String(b.intro || '').trim().slice(0, 1000), destination, sheet, sections, questions,
    builtBy: existing && existing.form && existing.form.builtBy ? existing.form.builtBy : undefined };
}
/** Columns for the questions: keep every existing column (old data stays queryable), update the ones a question
 *  owns, add new ones. A choice list becomes «allowed values», a rating its min / max — so uploads to the same
 *  table follow the same rules. A question whose type did not change keeps the rules set in Settings that a form
 *  cannot show (whole numbers, min / max, length, regex): adding a form to an uploaded table must not drop them. */
function colsFromQuestions(questions: any, existing: Dict) {
  const cols = existing ? existing.columns.map((c: any) => Object.assign({}, c)) : [];
  const taken = new Set<any>(cols.map((c: Dict) => c.name.toLowerCase()));
  const assigned = new Set<any>();                       // one column per question
  const previous = new Map<string, any>((existing ? questionsOf(existing).concat(removedQuestions(existing)) : []).map((q: Dict) => [q.column, q.type]));
  for (const q of questions) {
    let c = q.column && !assigned.has(q.column) && cols.find((x: Dict) => x.name === q.column);
    if (c) assigned.add(c.name);
    if (!c) { c = { name: columnName(q.label, taken) }; cols.push(c); q.column = c.name; assigned.add(c.name); }
    const prevCol = previous.get(c.name) === q.type ? c : {};
    const prevValue = q.type === 'number' ? prevCol : {};
    Object.assign(c, {
      type: prevValue.type === 'INTEGER' ? 'INTEGER' : QTYPES[q.type], required: !!q.required && !q.showIf, key: !!c.key,
      maxLength: q.type === 'text' ? prevCol.maxLength || 500 : q.type === 'paragraph' ? prevCol.maxLength || 4000 : null,
      min: q.type === 'rating' ? q.scale.min : prevValue.min ?? null, max: q.type === 'rating' ? q.scale.max : prevValue.max ?? null,
      regex: prevCol.regex || '', allowed: q.type === 'single' || q.type === 'dropdown' ? q.options.slice() : [], note: q.help.slice(0, 200),
    });
  }
  return cols;
}
/** Prepare one form entry: decide which questions are shown, check each answer, stage photos / signatures.
 *  Returns { errors } or { row (in column order), media }. Errors are keyed by column, like upload errors. */
function prepareRow(d: Dict, values: any) {
  const qs = questionsOf(d);
  const v = values && typeof values === 'object' ? values : {};
  const on = visibleOf(qs, v);
  const errors: any[] = []; const media: any[] = []; const out: Dict = {};
  for (const q of qs) {
    let a = on[q.id] ? v[q.column] : '';
    if (q.type === 'multi') {
      const arr = (Array.isArray(a) ? a : a ? String(a).split(/;\s*/) : []).map((x) => String(x).trim()).filter(Boolean);
      const bad = arr.find((x) => !q.options.some((o: string) => o.toUpperCase() === x.toUpperCase()));
      if (bad) errors.push({ row: 1, column: q.column, message: `"${bad.slice(0, 60)}" is not a valid choice.` });
      a = arr.map((x) => q.options.find((o: string) => o.toUpperCase() === x.toUpperCase()) || x).join('; ');
    } else if (MEDIA_Q.includes(q.type) && a) {
      const m = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/.exec(String(a));
      const buf = m ? Buffer.from(m[2], 'base64') : null;
      if (!buf || !buf.length) { errors.push({ row: 1, column: q.column, message: q.type === 'photo' ? 'Not a valid photo.' : 'Not a valid signature.' }); a = ''; }
      else if (buf.length > MEDIA_MAX) { errors.push({ row: 1, column: q.column, message: `Too large (${Math.round(buf.length / 1024)} KB). The limit is ${MEDIA_MAX / 1024} KB.` }); a = ''; }
      else { media.push({ q, buf, ext: m![1] === 'jpeg' ? 'jpg' : m![1] }); a = '#media'; }
    } else a = a === undefined || a === null ? '' : typeof a === 'boolean' ? (a ? 'TRUE' : 'FALSE') : String(a);
    if (on[q.id] && q.required && String(a).trim() === '') errors.push({ row: 1, column: q.column, message: 'Required.' });
    out[q.column] = a;
  }
  if (errors.length) return { errors };
  // Column rules (type, range, allowed values, length, key). «Required» was decided per question above, because a
  // hidden question is never required.
  const keyedSet = Object.assign({}, d, { columns: d.columns.map((c: any) => Object.assign({}, c, { required: false })) });
  const result = validate(keyedSet, [{ n: 1, v: d.columns.map((c: Dict) => (out[c.name] === undefined ? '' : out[c.name])) }],
    { header: d.columns.map((c: Dict) => c.name), keyCu: existingKeys(d) });
  if (!result.ok) return { errors: result.errors };
  return { row: result.data[0], media };
}
const destinationOf = (d: Dict) => (d.form && DESTS.includes(d.form.destination) ? d.form.destination : 'portal');
/** Store one prepared entry: photos to disk, the row into the table and / or the Google Sheet outbox. */
function saveRow(d: Dict, prep: Dict, by: string, source: string, byLog?: string | undefined) {
  const batch = batchId(), at = nowIso();
  const row = prep.row.slice();
  for (const m of prep.media) {
    const name = `${batch}-${m.q.id}.${m.ext}`;
    fs.mkdirSync(path.join(fileDir(d.code), 'media'), { recursive: true });
    fs.writeFileSync(path.join(fileDir(d.code), 'media', name), m.buf, { mode: 0o600 });
    row[d.columns.findIndex((c: Dict) => c.name === m.q.column)] = 'media/' + name;
  }
  const destination = destinationOf(d);
  if (destination !== 'sheet') writeData(d, [row], { batch, at, by, source });
  if (destination !== 'portal') queueSheet(d, row, at, by);
  historyRow({ batch, by: byLog || by, code: d.code, rows: 1, mode: d.mode, status: 'SUCCESS',
    message: (source === 'link' ? 'Form link entry' : 'Form entry') + (destination === 'portal' ? '' : destination === 'sheet' ? ' → Google Sheet' : ' (+ Google Sheet)'), source });
  return batch;
}

// ── Google Sheet outbox: form entries on their way to a sheet ───────────────────────
// An entry is saved in the outbox first and sent right after; if Google is down or the sheet is not shared, it
// stays there and is retried (1, 2, 4 … 60 minutes). Nothing a person typed is lost because a sheet was unreachable.
function openOutbox() {
  openDb().exec(`CREATE TABLE IF NOT EXISTS _dixi_outbox (id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT, at TEXT, by TEXT,
    payload TEXT, tries INTEGER DEFAULT 0, error TEXT DEFAULT '', next_at INTEGER DEFAULT 0)`);
}
function oSheet(v: any, c: Dict, q: Dict) {
  if (v === null || v === undefined) return '';
  if (c.type === 'BOOLEAN') return v ? 'Yes' : 'No';
  if (q && MEDIA_Q.includes(q.type) && String(v).startsWith('media/')) {
    const publicBase = String(process.env.DIXI_PUBLIC_URL || '').trim().replace(/\/?$/, '/');
    return publicBase.length > 1 ? `${publicBase}_datasets/media?code=${encodeURIComponent(c.code || '')}&f=${encodeURIComponent(String(v).slice(6))}` : String(v);
  }
  return v;
}
function queueSheet(d: Dict, row: Dict, at: string, by: any) {
  openOutbox();
  const qs = questionsOf(d);
  const header = d.columns.map((c: Dict) => { const q = qs.find((x: Dict) => x.column === c.name); return q ? q.label : c.name; }).concat(['Submitted at', 'Submitted by']);
  const values = d.columns.map((c: Dict, i: string | number) => oSheet(row[i], Object.assign({ code: d.code }, c), qs.find((x: Dict) => x.column === c.name)))
    .concat([at.replace('T', ' ').slice(0, 19) + ' UTC', String(by).startsWith('link:') ? 'Form link' : by]);
  openDb().prepare('INSERT INTO _dixi_outbox (code, at, by, payload) VALUES (?,?,?,?)').run(d.code, at, by, JSON.stringify({ header, values }));
  setImmediate(pushSheet);
}
let sending = false;
async function pushSheet() {
  if (sending || !DatabaseSync || !ctx.sheetAppend) return;
  sending = true;
  try {
    openOutbox();
    const now = Date.now();
    const codes = openDb().prepare('SELECT DISTINCT code FROM _dixi_outbox WHERE next_at <= ?').all(now).map((r: Dict) => r.code);
    for (const code of codes) {
      const d = find(code);
      const sh = d && d.form && d.form.sheet;
      if (!sh || destinationOf(d) === 'portal') continue;            // destination changed: entries wait until it is set again
      const rows = openDb().prepare('SELECT id, payload, tries FROM _dixi_outbox WHERE code = ? AND next_at <= ? ORDER BY id LIMIT 200').all(code, now);
      if (!rows.length) continue;
      const ps = rows.map((r: Dict) => JSON.parse(r.payload));
      try {
        await ctx.sheetAppend(sh.connection, sh.spreadsheet, sh.tab, ps[ps.length - 1].header, ps.map((p: any[]) => p.values));
        openDb().prepare(`DELETE FROM _dixi_outbox WHERE id IN (${rows.map(() => '?').join(',')})`).run(...rows.map((r: Dict) => r.id));
      } catch (e) {
        const msg = String(e && e.message || e).slice(0, 400);
        for (const r of rows) {
          const tries = r.tries + 1;
          openDb().prepare('UPDATE _dixi_outbox SET tries = ?, error = ?, next_at = ? WHERE id = ?').run(tries, msg, Date.now() + Math.min(60, 2 ** (tries - 1)) * 60000, r.id);
        }
        console.log(`[datasets] Google Sheet for ${code}: ${msg}`);
      }
    }
  } catch (e) { console.log('[datasets] outbox:', e.message); }
  finally { sending = false; }
}
function sheetState(code: any) {
  try {
    openOutbox();
    const r = openDb().prepare("SELECT COUNT(*) AS n, MAX(error) AS error FROM _dixi_outbox WHERE code = ?").get(code);
    return { waiting: r.n || 0, error: r.n ? r.error || '' : '' };
  } catch (e) { return { waiting: 0, error: '' }; }
}

// ── validation (same rules for uploads and forms) ──────────────────────────────
const normHead = (h: any) => String(h == null ? '' : h).trim().toUpperCase();
const pad = (x: number) => String(x).padStart(2, '0');
function dateFromText(s: string) {
  let m, y, mo, d, hh = null, mi = 0, ss = 0;
  const t = /[ T](\d{1,2}):(\d{2})(?::(\d{2}))?/.exec(s);
  if (t) { hh = +t[1]; mi = +t[2]; ss = +(t[3] || 0); }
  if ((m = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/.exec(s))) { y = +m[1]; mo = +m[2]; d = +m[3]; }
  else if ((m = /^(\d{1,2})[-/](\d{1,2})[-/](\d{4})/.exec(s))) { d = +m[1]; mo = +m[2]; y = +m[3]; }
  else return null;
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;
  return `${y}-${pad(mo)}-${pad(d)}` + (hh === null ? '' : ` ${pad(hh)}:${pad(mi)}:${pad(ss)}`);
}
const COMMA = 'The comma is read as a thousands separator, and it does not fit here. Write decimals with "."';
function convert(col: Dict, raw: any, str: string) {
  switch (col.type) {
    case 'INTEGER': {
      if (typeof raw === 'number') return Number.isInteger(raw) ? { value: raw } : { error: 'Must be a whole number' };
      if (!commasFit(str.replace(/\s/g, ''))) return { error: COMMA };
      const s = str.replace(/[,\s]/g, '');
      return /^-?\d+$/.test(s) ? { value: parseInt(s, 10) } : { error: 'Must be a whole number' };
    }
    case 'NUMBER': {
      if (typeof raw === 'number') return { value: raw };
      if (!commasFit(str.replace(/\s/g, ''))) return { error: COMMA };
      const s = str.replace(/[,\s]/g, '');
      return /^-?\d+(\.\d+)?$/.test(s) ? { value: parseFloat(s) } : { error: 'Must be a number (decimal point is ".")' };
    }
    case 'DATE': {
      if (typeof raw === 'number' && raw > 0 && raw < 2958466) {          // Excel serial date
        const dt = new Date(Date.UTC(1899, 11, 30) + Math.round(raw * DAY_MS));
        const hasTime = Math.abs(raw % 1) > 1e-9;
        return { value: dt.toISOString().slice(0, hasTime ? 19 : 10).replace('T', ' ') };
      }
      const v = dateFromText(str);
      return v ? { value: v } : { error: 'Not a valid date (use yyyy-mm-dd or dd/mm/yyyy)' };
    }
    case 'BOOLEAN': {
      if (typeof raw === 'boolean') return { value: raw ? 1 : 0 };
      const u = str.toUpperCase();
      if (['TRUE', '1', 'Y', 'YES', 'X'].includes(u)) return { value: 1 };
      if (['FALSE', '0', 'N', 'NO'].includes(u)) return { value: 0 };
      return { error: 'Must be TRUE or FALSE' };
    }
    case 'EMAIL':
      return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(str) ? { value: str.toLowerCase() } : { error: 'Not a valid email' };
    default:
      return { value: str };
  }
}
/** rows = [{ n: row number in the file, v: [cells] }], the first non-empty row is the header (when header is null). */
function validate(ds: Dict, rows: any[], opt: Dict) {
  const o = opt || {};
  const errors: any[] = []; const warnings: string[] = []; let errorCount = 0;
  let at: any = null;            // the data row being checked: after cleaning steps, o.place says where its cells were in the file
  const addError = (row: string | number, column: string, message: string) => {
    const e = at && o.place ? o.place(at, column, message) : { row, column, message };
    if (!e) return;
    errorCount++; if (errors.length < MAX_ERRORS) errors.push(e);
  };
  let header = o.header, hRow = 0;
  let body = rows;
  if (!header) {
    const i = rows.findIndex((r: Dict) => r.v.some((x: any) => String(x).trim() !== ''));
    if (i < 0) { addError(1, '', 'The file is empty.'); return { ok: false, errors, errorCount, warnings, data: [] as any[] }; }
    header = rows[i].v; hRow = rows[i].n; body = rows.slice(i + 1);
  }
  const idx: Dict = {}; const seen: Dict = {};
  header.forEach((h: any, i: any) => { const k = normHead(h); if (!k) return; if (seen[k]) addError(hRow, k, `Column "${h}" is duplicated in the file.`); seen[k] = 1; idx[k] = i; });
  for (const c of ds.columns) if (!(normHead(c.name) in idx)) addError(hRow, c.name, `Missing column "${c.name}".`);
  const extra = Object.keys(idx).filter((k) => !ds.columns.some((c: Dict) => normHead(c.name) === k));
  if (extra.length) warnings.push(`Ignored ${extra.length} column(s) not in the table: ${extra.slice(0, 10).join(', ')}.`);
  if (errorCount) return { ok: false, errors, errorCount, warnings, data: [] as any[] };
  const dataRows = body.filter((r: Dict) => r.v.some((x: any) => String(x == null ? '' : x).trim() !== ''));
  if (!dataRows.length) { addError(hRow + 1, '', 'No data rows.'); return { ok: false, errors, errorCount, warnings, data: [] as any[] }; }
  if (dataRows.length > MAX_ROWS) { addError('', '', `${dataRows.length} rows. The limit is ${MAX_ROWS} per file.`); return { ok: false, errors, errorCount, warnings, data: [] as any[] }; }

  const keyCols = ds.columns.filter((c: Dict) => c.key);
  const keySeen = new Map();
  const oldKey = o.keyCu || null;
  const data: any[] = [];
  for (const r of dataRows) {
    const out: any = []; at = r;
    for (const col of ds.columns) {
      const raw = r.v[idx[normHead(col.name)]];
      const str = raw === null || raw === undefined ? '' : String(raw).trim();
      if (str === '') { if (col.required) addError(r.n, col.name, 'Required.'); out.push(null); continue; }
      const cv = convert(col, raw, str);
      if (cv.error) { addError(r.n, col.name, `${cv.error} (value: "${str.slice(0, 60)}")`); out.push(null); continue; }
      let v = cv.value;
      if (col.maxLength && str.length > col.maxLength) addError(r.n, col.name, `${str.length} characters, at most ${col.maxLength}.`);
      if (col.regex) { let re = null; try { re = new RegExp(col.regex); } catch (e) { /* checked on save */ } if (re && !re.test(str)) addError(r.n, col.name, `Wrong format: "${str.slice(0, 60)}"`); }
      if (col.allowed.length) {
        const hit = col.allowed.find((a: string) => a.toUpperCase() === str.toUpperCase());
        if (!hit) addError(r.n, col.name, `"${str.slice(0, 60)}" is not one of: ${col.allowed.slice(0, 20).join(', ')}`); else if (col.type === 'STRING') v = hit;
      }
      if (typeof v === 'number' && col.type !== 'BOOLEAN') {
        if (col.min !== null && v < col.min) addError(r.n, col.name, `${v} is below the minimum ${col.min}.`);
        if (col.max !== null && v > col.max) addError(r.n, col.name, `${v} is above the maximum ${col.max}.`);
      }
      out.push(v);
    }
    if (keyCols.length) {
      const k = keyCols.map((c: any) => String(out[ds.columns.indexOf(c)] ?? '').toUpperCase()).join('||');
      if (keySeen.has(k)) addError(r.n, keyCols.map((c: Dict) => c.name).join('+'), `Same key as row ${keySeen.get(k)}: ${k.split('||').join(' | ')}`);
      else keySeen.set(k, r.n);
      if (oldKey && oldKey.has(k)) addError(r.n, keyCols.map((c: Dict) => c.name).join('+'), `Key already in the table: ${k.split('||').join(' | ')}`);
    }
    data.push(out);
  }
  // «1.234» as text can be 1.234 or 1234. When nothing in the column decides it, the person is asked before Submit.
  for (const col of ds.columns.filter((c: Dict) => c.type === 'NUMBER')) {
    const i = idx[normHead(col.name)], texts = dataRows.map((r: Dict) => r.v[i]).filter((x: string) => typeof x === 'string' && x.trim() !== '').map((x: string) => x.replace(/\s/g, '')), like = texts.find((x: any) => x.includes('.'));
    if (like && texts.every((x: string) => /^-?(?:[1-9]\d{0,2}\.\d{3}|\d{1,3})$/.test(x))) warnings.push(`Column "${col.name}": the point is read as the decimal sign, so "${like}" is not ${like.replace('.', '')}. If it separates thousands in this file, do not submit: write the numbers without it, or ask an admin for the cleaning step "Read numbers".`);
  }
  return { ok: errorCount === 0, errors, errorCount, warnings, data };
}
/** Existing keys of an APPEND table, so an upload cannot add a row whose key is already stored. */
function existingKeys(ds: Dict) {
  const keyCols = ds.columns.filter((c: Dict) => c.key);
  if (!keyCols.length || ds.mode !== 'append' || !tableExists(ds.code)) return null;
  const s = new Set<any>();
  for (const r of openDb().prepare(`SELECT ${keyCols.map((c: Dict) => qi(c.name)).join(', ')} FROM ${qi(ds.code)}`).all()) {
    s.add(keyCols.map((c: Dict) => String(r[c.name] ?? '').toUpperCase()).join('||'));
  }
  return s;
}
/** What a checked file depends on. The checked rows are lists in the order of the columns: after a change they would land in the wrong ones. */
const shapeOf = (ds: Dict) => JSON.stringify([ds.mode, ds.columns, cleaning.active(ds) ? ds.prep.v : 0]);
function writeData(ds: Dict, data: any[], meta: Dict) {
  syncTable(ds);
  const d = openDb();
  const cols = ds.columns.map((c: Dict) => c.name).concat(META);
  const st = d.prepare(`INSERT INTO ${qi(ds.code)} (${cols.map(qi).join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`);
  d.exec('BEGIN');
  try {
    if (ds.mode === 'replace') d.exec(`DELETE FROM ${qi(ds.code)}`);
    for (const row of data) st.run(...row, meta.batch, meta.at, meta.by, meta.source);
    d.exec('COMMIT');
  } catch (e) { try { d.exec('ROLLBACK'); } catch (x) { /* already rolled back */ } throw e; }
}

// ── housekeeping: retention + old history ──────────────────────────────────────
function cleanUp() {
  if (!DatabaseSync) return;
  try {
    const d = openDb();
    for (const ds of book.items) {
      if (ds.mode !== 'append' || !ds.retentionDays || !tableExists(ds.code)) continue;
      const cut = new Date(Date.now() - ds.retentionDays * DAY_MS).toISOString();
      const n = d.prepare(`DELETE FROM ${qi(ds.code)} WHERE _uploaded_at < ?`).run(cut).changes;
      if (n) historyRow({ batch: 'CLEANUP', by: 'system', code: ds.code, rows: n, mode: ds.mode, status: 'CLEANUP', message: `Removed ${n} rows older than ${ds.retentionDays} days`, source: 'system' });
    }
    const cut = new Date(Date.now() - HISTORY_DAYS * DAY_MS).toISOString();
    for (const r of d.prepare("SELECT file FROM _dixi_uploads WHERE at < ? AND file <> ''").all(cut)) {
      try { fs.unlinkSync(path.join(ctx.DATA, r.file)); } catch (e) { /* already gone */ }
    }
    d.prepare('DELETE FROM _dixi_uploads WHERE at < ?').run(cut);
    cleaning.forget();
  } catch (e) { console.log('[datasets] cleanup failed:', e.message); }
}
function init(c: any) {
  ctx = c;
  loadBook();
  cleaning.init({ db: openDb, convert, columnName, lastFile, maxFile: MAX_FILE });
  if (DatabaseSync) { try { openDb(); openOutbox(); for (const ds of book.items) syncTable(ds); } catch (e) { console.log('[datasets] cannot open database:', e.message); } }
  if (DatabaseSync) { setInterval(pushSheet, 120000).unref(); setTimeout(pushSheet, 15000).unref(); }
  setInterval(() => {
    cleanUp();
    const t = Date.now() - PENDING_MS;
    for (const [k, p] of pending) if (p.at < t) pending.delete(k);
  }, 3600000).unref();
  setTimeout(cleanUp, 60000).unref();
  console.log(`[datasets] ${book.items.length} tables${DatabaseSync ? '' : ' — node:sqlite missing, feature off'}`);
}

/** Columns this save takes out of the table while a report or a model reads them → the question to ask, or null. The SQL column
 *  stays (syncTable), so the old query keeps running without an error, on empty values: nobody would notice. */
function columnsInUse(code: any, removed: any) {
  if (!removed.length || !ctx.usersOf) return null;
  let users: any[] = []; try { users = ctx.usersOf(code, removed); } catch (e) { console.log(`[datasets] ${code}: could not check who reads the removed columns: ${e.message}`); }
  if (!users.length) return null;
  const cols = [...new Set(users.flatMap((x: Dict) => x.columns))];
  return { error: `${cols.map((c) => `"${c}"`).join(', ')} ${cols.length === 1 ? 'is' : 'are'} used by ${users.slice(0, 5).map((x: Dict) => x.name + (x.kind === 'model' ? ' (model)' : '')).join(', ')}${users.length > 5 ? ` and ${users.length - 5} more` : ''}. New data will have no values for ${cols.length === 1 ? 'this column' : 'these columns'}, so those figures will be empty.`,
    needColumns: true, columns: cols, usedBy: users };
}
// ── API ─────────────────────────────────────────────────────────────────────────
/** A text that starts like a formula runs in the Excel of whoever opens the file, and a public form lets anybody write one. A ' in front keeps it a text;
 *  numbers and phone numbers (+84 …) stay as they are. */
const noFormula = (v: any) => (typeof v === 'string' && /^[=+\-@\t\r]/.test(v) && !/^[+-]?[\d\s.,()%-]+$/.test(v) ? "'" + v : v);
const csvO = (x: any) => { const v = noFormula(x), s = v === null || v === undefined ? '' : String(v); return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
/** The newest file this item accepted, while it is kept: the sample for its cleaning steps. */
function lastFile(code: any) {
  const r = openDb().prepare("SELECT file, file_name FROM _dixi_uploads WHERE code=? AND file <> '' AND status IN ('SUCCESS','UNDONE') ORDER BY at DESC LIMIT 1").get(code);
  try { return r ? { name: r.file_name, buf: fs.readFileSync(path.join(ctx.DATA, r.file)) } : null; } catch (e) { return null; }
}
function publicSet(ds: Dict, u: any): Dict {
  const f = ds.form || {};
  const admin = isAdmin(u);
  // Fillers get what they need to fill in; where the entries go (sheet, connection) is for admins only.
  const form = { enabled: !!f.enabled && ds.mode === 'append', audience: f.audience || 'uploaders', title: f.title || '', intro: f.intro || '',
    sections: f.sections || [], questions: questionsOf(ds), first: fromForm(ds), unused: admin ? removedQuestions(ds) : undefined, destination: destinationOf(ds), built: Array.isArray(f.questions) && f.questions.length > 0,
    sheet: admin ? f.sheet || null : undefined, sheetStatus: admin && destinationOf(ds) !== 'portal' ? sheetState(ds.code) : undefined };
  return {
    code: ds.code, name: ds.name, description: ds.description, tags: ds.tags, mode: ds.mode, retentionDays: ds.retentionDays,
    active: ds.active !== false, columns: ds.columns, form,
    canUpload: isUploader(ds, u), canFill: isFiller(ds, u),
    uploaders: admin ? ds.uploaders : undefined,
    prep: isUploader(ds, u) ? cleaning.publicOf(ds) : undefined,
  };
}

function api(req: Req, res: Res, url: URL, user: User) {
  const p = url.pathname;
  const isPage = p === '/entry' || p === '/portal' || p === '/forms';      // the last two: addresses from before 20.12.2026
  if (!isPage && !p.startsWith('/_datasets')) return false;
  const json = jsonTo(res);
  if (isGuest(user)) { if (p.startsWith('/_')) json(403, { error: 'Sign in to use Data entry.' }); else { res.writeHead(403, { 'content-type': 'text/plain' }); res.end('Sign in to use Data entry.'); } return true; }
  const admin = isAdmin(user);
  if (req.method === 'GET' && isPage) {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    res.end(entryPage());
    return true;
  }
  if (!DatabaseSync) { json(503, { error: 'Data entry is unavailable. The server requires Node 22.13 or later.' }); return true; }
  const ds = (code: string | null) => find(String(code || ''));
  try {
    if (req.method === 'GET' && p === '/_datasets') {
      const list = book.items.filter((d: any) => admin || isUploader(d, user) || isFiller(d, user)).map((d: Dict) => {
        const o = publicSet(d, user);
        if (o.canUpload) {
          o.rowCount = rowCount(d.code);
          // When the data last changed, by file or by form. A rejected file or an undone upload changed nothing.
          const last = openDb().prepare("SELECT at, by, rows, status FROM _dixi_uploads WHERE code=? AND source IN ('upload','form','link') AND status='SUCCESS' ORDER BY at DESC LIMIT 1").get(d.code);
          o.last = last || null;
        }
        // The person's own last file or entry: «Recent» at the top of the list, and «Your last entry» for fillers.
        const lastRow = openDb().prepare("SELECT MAX(at) AS at FROM _dixi_uploads WHERE code=? AND by=? AND source IN ('upload','form') AND status='SUCCESS'").get(d.code, mail(user.email));
        o.myLast = (lastRow && lastRow.at) || null;
        return o;
      });
      json(200, { items: list, admin, me: mail(user.email), types: TYPES,
        groups: admin && ctx.groups ? ctx.groups().map((g: Dict) => ({ id: g.id, ten: g.ten })) : undefined });
      return true;
    }
    if (req.method === 'GET' && p === '/_datasets/links') { apiLinks(req, res, url, user, json, {}); return true; }
    // Form builder: the Google Sheets connections a form can save into (admins build forms).
    if (req.method === 'GET' && p === '/_datasets/sheets') {
      if (!admin) { json(403, { error: 'Admins only.' }); return true; }
      json(200, { items: ctx.sheetConnections ? ctx.sheetConnections() : [] });
      return true;
    }
    // A photo or signature sent with a form entry. Same people who may see the table's rows.
    if (req.method === 'GET' && p === '/_datasets/media') {
      const d = ds(url.searchParams.get('code'));
      const f = String(url.searchParams.get('f') || '');
      if (!d || !isUploader(d, user) || !/^[A-Z0-9]{8}-[a-z][a-z0-9_]{0,39}\.(jpg|png|webp)$/.test(f)) { json(404, { error: 'Not found.' }); return true; }
      const file = path.join(fileDir(d.code), 'media', f);
      if (!fs.existsSync(file)) { json(404, { error: 'Not found.' }); return true; }
      res.writeHead(200, { 'content-type': f.endsWith('.png') ? 'image/png' : f.endsWith('.webp') ? 'image/webp' : 'image/jpeg',
        'cache-control': 'private, max-age=3600', 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'" });
      fs.createReadStream(file).pipe(res);
      return true;
    }
    if (req.method === 'GET' && p === '/_datasets/history') {
      const code = url.searchParams.get('code') || '';
      const visible = new Set<any>(book.items.filter((d: any) => admin || isUploader(d, user)).map((d: Dict) => d.code));
      const rows = openDb().prepare(`SELECT * FROM _dixi_uploads ${code ? 'WHERE code = ?' : ''} ORDER BY at DESC LIMIT 1000`).all(...(code ? [code] : []))
        .filter((r: Dict) => visible.has(r.code) || (admin && r.code === ''))
        .filter((r: Dict) => admin || r.source !== 'form' || r.by === mail(user.email))
        .slice(0, 300)
        .map((r: Dict) => Object.assign({}, r, { file: undefined, hasFile: !!r.file, undoable: admin && r.status === 'SUCCESS' && r.mode === 'append' && r.source === 'upload' }));
      json(200, { items: cleaning.withVersion(rows) });
      return true;
    }
    if (req.method === 'GET' && p === '/_datasets/prep') {
      const d = ds(url.searchParams.get('code'));
      if (!d || !isUploader(d, user)) json(404, { error: 'Not found.' }); else json(200, cleaning.versions(d));
      return true;
    }
    if (req.method === 'GET' && (p === '/_datasets/template' || p === '/_datasets/export' || p === '/_datasets/file')) {
      const d = ds(url.searchParams.get('code'));
      if (!d || !isUploader(d, user)) { json(404, { error: 'Not found.' }); return true; }
      if (p === '/_datasets/file') {
        const b = String(url.searchParams.get('batch') || '');
        const r = openDb().prepare('SELECT file, file_name FROM _dixi_uploads WHERE batch_id=? AND code=?').get(b, d.code);
        if (!r || !r.file) { json(404, { error: 'No stored file for this upload.' }); return true; }
        res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-disposition': `attachment; filename="${encodeURIComponent(r.file_name)}"`, 'cache-control': 'no-store' });
        fs.createReadStream(path.join(ctx.DATA, r.file)).pipe(res);
        return true;
      }
      const name = `${d.code}${p.endsWith('template') ? '_template' : '_' + new Date().toISOString().slice(0, 10)}.csv`;
      res.writeHead(200, { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="${name}"`, 'cache-control': 'no-store' });
      const head = d.columns.map((c: Dict) => c.name);
      if (p.endsWith('template')) { res.end('﻿' + head.map(csvO).join(',') + '\r\n'); return true; }
      const cols = head.concat(META);
      let out = '﻿' + cols.map(csvO).join(',') + '\r\n';
      if (tableExists(d.code)) for (const r of openDb().prepare(`SELECT ${cols.map(qi).join(', ')} FROM ${qi(d.code)} LIMIT 200000`).all()) out += cols.map((c: string | number) => csvO(r[c])).join(',') + '\r\n';
      res.end(out);
      return true;
    }
    if (req.method === 'GET' && (p === '/_datasets/rows' || p === '/_datasets/mine')) {
      const d = ds(url.searchParams.get('code'));
      const mine = p.endsWith('mine');
      if (!d || !(mine ? isFiller(d, user) : isUploader(d, user))) { json(404, { error: 'Not found.' }); return true; }
      if (mine && destinationOf(d) === 'sheet') { json(200, { columns: [] as any[], rows: [] as any[], total: 0, toSheet: true }); return true; }
      if (!tableExists(d.code)) { json(200, { columns: d.columns.map((c: Dict) => c.name), rows: [] as any[], total: 0 }); return true; }
      const cols = d.columns.map((c: Dict) => c.name);
      const sql = mine
        ? `SELECT rowid AS _rowid, ${cols.concat(['_uploaded_at']).map(qi).join(', ')} FROM ${qi(d.code)} WHERE _uploaded_by = ? AND _source = 'form' ORDER BY rowid DESC LIMIT 20`
        : `SELECT ${cols.concat(META).map(qi).join(', ')} FROM ${qi(d.code)} ORDER BY rowid DESC LIMIT 100`;
      const rows = openDb().prepare(sql).all(...(mine ? [mail(user.email)] : []));
      json(200, { columns: mine ? cols.concat(['_uploaded_at']) : cols.concat(META), rows, total: rowCount(d.code) });
      return true;
    }
  } catch (e) { json(500, { error: String(e && e.message || e) }); return true; }

  if (req.method !== 'POST') { json(405, { error: 'Method not allowed.' }); return true; }
  if (!/^application\/json/i.test(req.headers['content-type'] || '')) { json(415, { error: 'JSON only.' }); return true; }
  const large = p === '/_datasets/check' || p === '/_datasets/prep/sample';
  // A form entry may carry photos and signatures (each ≤ 1.5 MB after the browser shrank it).
  readBody(req, large ? Math.ceil(MAX_FILE * 1.4) + 4096 : p === '/_datasets/row' ? 8 * 1048576 : 300000).then((b) => {
    if (!b || typeof b !== 'object') return json(400, { error: large ? `File too large. The limit is ${MAX_FILE / 1048576} MB.` : 'Invalid JSON.' });
    const by = mail(user.email);

    if (p.startsWith('/_datasets/links')) { if (apiLinks(req, res, url, user, json, b) === null) json(404, { error: 'not found' }); return; }
    if (p === '/_datasets/save') {
      if (!admin) return json(403, { error: 'Admins only.' });
      const existing = find(String(b.code || '').trim().toLowerCase());
      if (b.isNew && existing) return json(400, { error: 'A table with this code already exists.' });
      if (!b.isNew && !existing) return json(404, { error: 'Table not found.' });
      const next = normalize(Object.assign({}, b, { savedBy: by }), existing);
      if (typeof next === 'string') return json(400, { error: next });
      if (existing && tableExists(existing.code) && rowCount(existing.code)) {
        const dataCols = currentCols(existing.code);
        for (const c of next.columns) {
          const x = dataCols.find((k: Dict) => k.name.toLowerCase() === c.name.toLowerCase());
          if (x && x.type.toUpperCase() !== SQL_TYPE[c.type]) return json(400, { error: `Column "${c.name}" contains data of another type. Clear the table or add a new column.` });
        }
      }
      const stays = new Set<any>(next.columns.map((c: Dict) => c.name.toLowerCase()));
      const inUse = existing && !b.columnsOk ? columnsInUse(existing.code, existing.columns.map((c: Dict) => c.name).filter((n: string) => !stays.has(n.toLowerCase()))) : null;
      if (inUse) return json(409, inUse);
      next.by = existing ? existing.by : by; next.at = existing ? existing.at : Date.now();
      if (existing) Object.assign(next, { updatedBy: by, updatedAt: Date.now() });
      syncTable(next);
      if (existing) book.items[book.items.indexOf(existing)] = next; else book.items.push(next);
      book.items.sort((x: Dict, y: Dict) => x.code.localeCompare(y.code));
      saveBook();
      return json(200, { ok: true });
    }
    if (p === '/_datasets/delete') {
      if (!admin) return json(403, { error: 'Admins only.' });
      const d = ds(b.code);
      if (!d) return json(404, { error: 'Table not found.' });
      if (String(b.confirm || '') !== d.code) return json(400, { error: 'Enter the table code to confirm.' });
      book.items = book.items.filter((x: any) => x !== d); saveBook();
      if (tableExists(d.code)) openDb().exec(`DROP TABLE ${qi(d.code)}`);
      try { fs.rmSync(fileDir(d.code), { recursive: true, force: true }); } catch (e) { /* nothing kept */ }
      cleaning.forget(d.code);
      historyRow({ batch: 'DELETE', by, code: d.code, status: 'DELETED', message: 'Table and its data deleted', source: 'admin' });
      return json(200, { ok: true });
    }
    if (p.startsWith('/_datasets/prep/')) {
      if (!admin) return json(403, { error: 'Admins only.' });
      return json(...(cleaning.api(p, b, by, ds) as [number, any]));
    }
    if (p === '/_datasets/check') {
      const d = ds(b.code);
      if (!d || !isUploader(d, user)) return json(404, { error: 'Table not found.' });
      const fileName = String(b.fileName || 'upload').replace(/[\\/:*?"<>|]+/g, '_').slice(0, 120);
      let buf;
      try { buf = Buffer.from(String(b.b64 || ''), 'base64'); } catch (e) { return json(400, { error: 'Could not read the file.' }); }
      if (!buf.length) return json(400, { error: 'The file is empty.' });
      if (buf.length > MAX_FILE) return json(400, { error: `File too large. The limit is ${MAX_FILE / 1048576} MB.` });
      let rows, cleaned: Dict | null = null;
      if (cleaning.active(d)) {
        cleaned = cleaning.read(d, buf, fileName);
        if (!cleaned.ok) {
          const f = cleaned.prep.failed;
          historyRow({ batch: batchId(), by, code: d.code, fileName, rows: cleaned.rows, mode: d.mode, status: 'REJECTED', prep: cleaned.prep.v, message: f.step >= 0 ? `Cleaning step ${f.step + 1} (${f.title}) does not fit this file` : 'The cleaned file does not fit this item' });
          return json(200, { ok: false, errors: cleaned.errors, errorCount: cleaned.errorCount, warnings: [] as any[], prep: cleaned.prep });
        }
        rows = cleaned.rows;
      } else try { rows = parseFile(buf, fileName); } catch (e) { return json(200, { ok: false, errors: [{ row: '', column: '', message: e.message }], errorCount: 1, warnings: [] as any[] }); }
      const result = validate(d, rows, Object.assign({ keyCu: existingKeys(d) }, cleaned ? { header: cleaned.header, place: cleaned.place } : null));
      const prep = cleaned ? cleaned.prep : undefined;
      if (!result.ok) {
        historyRow({ batch: batchId(), by, code: d.code, fileName, rows: Math.max(0, rows.filter((r: Dict) => r.v.some((x: any) => String(x == null ? '' : x).trim() !== '')).length - (cleaned ? 0 : 1)), mode: d.mode, status: 'REJECTED', message: `${result.errorCount} validation error(s)`, prep: prep && prep.v });
        return json(200, { ok: false, errors: result.errors, errorCount: result.errorCount, warnings: result.warnings, prep });
      }
      const token = crypto.randomBytes(16).toString('hex');
      // One check per person and table, and a ceiling for all of them: each holds its whole file until it is confirmed.
      for (const [k, x] of pending) if (x.by === by && x.code === d.code) pending.delete(k);
      let held = buf.length; for (const x of pending.values()) held += x.buf.length;
      for (const [k, x] of pending) { if (held <= PENDING_BYTES) break; held -= x.buf.length; pending.delete(k); }
      pending.set(token, { code: d.code, by, fileName, buf, data: result.data, at: Date.now(), prep: prep && prep.v, shape: shapeOf(d) });
      return json(200, { ok: true, token, rowCount: result.data.length, mode: d.mode, warnings: result.warnings, prep,
        existing: rowCount(d.code), preview: { columns: d.columns.map((c: Dict) => c.name), rows: result.data.slice(0, 10) } });
    }
    if (p === '/_datasets/commit') {
      const pd = pending.get(String(b.token || ''));
      if (!pd || pd.by !== by) return json(400, { error: 'This check has expired. Choose the file again.' });
      const d = ds(pd.code);
      if (!d || !isUploader(d, user)) return json(404, { error: 'Table not found.' });
      pending.delete(String(b.token));
      if (pd.shape !== shapeOf(d)) return json(409, { error: 'The settings of this item changed after the file was checked. Nothing was saved. Choose the file again.' });
      const batch = batchId(), at = nowIso();
      let file = '';
      try {
        fs.mkdirSync(fileDir(d.code), { recursive: true });
        file = path.join('datasets-files', d.code, `${batch}_${pd.fileName}`);
        fs.writeFileSync(path.join(ctx.DATA, file), pd.buf, { mode: 0o600 });
      } catch (e) { file = ''; }
      try {
        writeData(d, pd.data, { batch, at, by, source: 'upload' });
      } catch (e) {
        historyRow({ batch, by, code: d.code, fileName: pd.fileName, rows: pd.data.length, mode: d.mode, status: 'FAILED', message: e.message, file, prep: pd.prep });
        return json(500, { error: 'Could not write: ' + e.message });
      }
      historyRow({ batch, by, code: d.code, fileName: pd.fileName, rows: pd.data.length, mode: d.mode, status: 'SUCCESS',
        message: `${d.mode === 'replace' ? 'Replaced the table with' : 'Added'} ${pd.data.length} rows`, file, prep: pd.prep });
      return json(200, { ok: true, batch, rowCount: pd.data.length, mode: d.mode, total: rowCount(d.code) });
    }
    if (p === '/_datasets/undo') {
      if (!admin) return json(403, { error: 'Admins only.' });
      const r = openDb().prepare("SELECT * FROM _dixi_uploads WHERE batch_id=? AND status='SUCCESS' AND mode='append' AND source='upload'").get(String(b.batch || ''));
      const d = r && ds(r.code);
      if (!d || !tableExists(d.code)) return json(404, { error: 'Upload not found, or it cannot be undone.' });
      const n = openDb().prepare(`DELETE FROM ${qi(d.code)} WHERE _batch_id = ?`).run(r.batch_id).changes;
      openDb().prepare("UPDATE _dixi_uploads SET status='UNDONE', message=? WHERE batch_id=? AND status='SUCCESS'").run(`Undone by ${by}: removed ${n} rows`, r.batch_id);
      return json(200, { ok: true, removed: n });
    }
    if (p === '/_datasets/row') {
      const d = ds(b.code);
      if (!d || !isFiller(d, user)) return json(404, { error: 'Form not found.' });
      const prep = prepareRow(d, b.values);
      if (prep.errors) return json(200, { ok: false, errors: prep.errors });
      return json(200, { ok: true, batch: saveRow(d, prep, by, 'form') });
    }
    // Form builder (admins): create a form — and the table behind it — or change one. The table's columns follow
    // the questions; existing columns are never dropped, and a column holding data cannot change type.
    if (p === '/_datasets/form/save') {
      if (!admin) return json(403, { error: 'Admins only.' });
      const existing = b.code ? find(String(b.code)) : null;
      if (b.code && !existing) return json(404, { error: 'Form not found.' });
      if (existing && existing.mode !== 'append') return json(400, { error: 'Each upload replaces all rows, so a form cannot be used. Change the write mode to Append in Settings.' });
      const form = normalizeForm(b, existing);
      if (typeof form === 'string') return json(400, { error: form });
      const cols = colsFromQuestions(form.questions, existing);
      // A removed question leaves its column (and the answers in it) in the table; it is just not asked any more.
      const asked = new Set<any>(form.questions.map((q: Dict) => q.column));
      form.removed = existing ? existing.columns.map((c: Dict) => c.name).filter((n: string) => !asked.has(n)) : [];
      form.origin = existing ? (fromForm(existing) ? 'form' : 'table') : 'form';
      const keyCol = cols.find((c: Dict) => c.key && !asked.has(c.name));
      if (keyCol) return json(400, { error: `"${keyCol.name}" is the unique key of each row and must stay in the form.` });
      if (cols.length > 100) return json(400, { error: 'At most 100 questions and columns.' });
      if (existing && tableExists(existing.code) && rowCount(existing.code)) {
        const nowCols = currentCols(existing.code);
        for (const c of cols) {
          const x = nowCols.find((k: Dict) => k.name.toLowerCase() === c.name.toLowerCase());
          if (x && x.type.toUpperCase() !== SQL_TYPE[c.type]) {
            const q = form.questions.find((y: Dict) => y.column === c.name);
            return json(400, { error: `"${q ? q.label.slice(0, 60) : c.name}" already has answers of another type. Add a new question instead of changing the type.` });
          }
        }
      }
      // Questions taken out by this save (not those already out): their columns stop receiving answers.
      const wasOut = new Set<any>(existing ? removedQuestions(existing).map((q: Dict) => q.column) : []);
      const inUse = existing && !b.columnsOk ? columnsInUse(existing.code, form.removed.filter((n: any) => !wasOut.has(n))) : null;
      if (inUse) return json(409, inUse);
      let code = existing ? existing.code : '';
      if (!code) {
        const base = (plainText(form.title).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').replace(/^(\d)/, 'f_$1') || 'form').slice(0, 34);
        code = /^[a-z]/.test(base) && base.length >= 2 ? base : 'form_' + base;
        for (let i = 2; find(code) || /^(sqlite_|_dixi)/.test(code); i++) code = `${base.slice(0, 34)}_${i}`;
      }
      form.builtBy = form.builtBy || by;
      const next = Object.assign({}, existing || { mode: 'append', uploaders: [] as any[], tags: ['form'], retentionDays: 0, active: true, by, at: Date.now() },
        { code, columns: cols, name: existing ? existing.name : form.title, description: existing ? existing.description : form.intro.slice(0, 500), form });
      if (existing) Object.assign(next, { updatedBy: by, updatedAt: Date.now() });
      syncTable(next);
      if (existing) book.items[book.items.indexOf(existing)] = next; else book.items.push(next);
      book.items.sort((x: Dict, y: Dict) => x.code.localeCompare(y.code));
      saveBook();
      if (destinationOf(next) !== 'portal') setImmediate(pushSheet);
      return json(200, { ok: true, code });
    }
    if (p === '/_datasets/row/delete') {
      const d = ds(b.code);
      if (!d || !tableExists(d.code) || !(admin || isFiller(d, user))) return json(404, { error: 'Not found.' });
      const r = openDb().prepare(`SELECT _uploaded_by, _source FROM ${qi(d.code)} WHERE rowid = ?`).get(Number(b.rowid) || 0);
      if (!r || r._source !== 'form' || (!admin && r._uploaded_by !== by)) return json(403, { error: 'You can only delete your own form entries.' });
      openDb().prepare(`DELETE FROM ${qi(d.code)} WHERE rowid = ?`).run(Number(b.rowid));
      return json(200, { ok: true });
    }
    return json(404, { error: 'not found' });
  }).catch((e) => json(500, { error: String(e && e.message || e) }));
  return true;
}

// ── public form links: /f/<token> ──────────────────────────────────────────────
// A form link lets people WITHOUT a Dixi account add rows — a supplier, a store, a partner.
// Rules:
//   • Created by an admin or a person who may upload to the table; the table must be Append with its form on.
//   • Every link has an expiry (1–365 days) and can be revoked at once; an optional cap on the number of entries.
//   • A link can only ADD rows. It never shows data, not even what was sent before.
//   • The token is kept in the book in plain text, unlike share links: re-sending the same form link is
//     everyday work, and a leaked token only lets someone add rows that are checked, capped and traceable
//     (_uploaded_by = 'link:<id>', _source = 'link'), never read anything.
//   • Anti-abuse: 64 KB body, a hidden honeypot field, at most 20 entries per IP per link per 10 minutes, and nginx rate limiting.
const LINK_TOKEN_RE = /^[A-Za-z0-9_-]{20,64}$/;
const LINK_MAX_DAYS = 365;
const LINK_RATE = 20, LINK_WINDOW = 10 * 60000;
const recentHits = new Map();   // "lid|ip" → [timestamps]
function linkBase() {
  const g = String(process.env.DIXI_SHARE_URL || process.env.DIXI_PUBLIC_URL
    || (process.env.DIXI_DOMAIN ? `https://${process.env.DIXI_DOMAIN}/` : '')).trim();
  return g ? g.replace(/\/?$/, '/') : '';
}
const dsLinks = () => (Array.isArray(book.links) ? book.links : (book.links = []));
function linkState(l: Dict, now: number) {
  const d = find(l.code);
  if (l.revoked) return 'revoked';
  if (now > l.exp) return 'expired';
  if (!d || d.active === false || !d.form || !d.form.enabled || d.mode !== 'append') return 'off';
  if (l.maxEntries && l.entries >= l.maxEntries) return 'full';
  return 'active';
}
function publicLink(l: Dict, now: number) {
  return { lid: l.lid, code: l.code, note: l.note, by: l.by, at: l.at, exp: l.exp, maxEntries: l.maxEntries || 0,
    entries: l.entries || 0, opens: l.opens || 0, lastAt: l.lastAt || 0, revokedBy: l.revokedBy || '',
    status: linkState(l, now), url: linkBase() + 'f/' + l.token, path: 'f/' + l.token };
}
function apiLinks(req: Req, res: Res, url: URL, user: User, json: Fn, b: Dict) {
  const p = url.pathname;
  const by = mail(user.email);
  const now = Date.now();
  if (p === '/_datasets/links' && req.method === 'GET') {
    const code = url.searchParams.get('code') || '';
    const d = find(code);
    if (!d || !isUploader(d, user)) return json(404, { error: 'Not found.' });
    return json(200, { items: dsLinks().filter((l) => l.code === code).map((l) => publicLink(l, now)).reverse(), base: linkBase(), maxDays: LINK_MAX_DAYS });
  }
  if (p === '/_datasets/links') {
    const d = find(String(b.code || ''));
    if (!d || !isUploader(d, user)) return json(404, { error: 'Not found.' });
    if (d.mode !== 'append' || !d.form || !d.form.enabled) return json(400, { error: 'The form is closed. Open it in Form → Options.' });
    const days = Math.round(Number(b.days));
    if (!(days >= 1 && days <= LINK_MAX_DAYS)) return json(400, { error: `Expiry: 1–${LINK_MAX_DAYS} days.` });
    if (dsLinks().filter((l) => l.code === d.code && linkState(l, now) === 'active').length >= 50) return json(400, { error: 'This form already has 50 active links. Revoke unused links first.' });
    const maxEntries = Math.max(0, Math.min(1000000, Math.round(Number(b.maxEntries) || 0)));
    const l = { lid: crypto.randomBytes(4).toString('hex'), token: crypto.randomBytes(18).toString('base64url'), code: d.code,
      note: String(b.note || '').trim().slice(0, 120), by, at: now, exp: now + days * DAY_MS, maxEntries, entries: 0, opens: 0 };
    dsLinks().push(l); saveBook();
    return json(200, { ok: true, item: publicLink(l, now) });
  }
  if (p === '/_datasets/links/revoke') {
    const l = dsLinks().find((x) => x.lid === String(b.lid || ''));
    const d = l && find(l.code);
    if (!l || !d || !isUploader(d, user)) return json(404, { error: 'Not found.' });
    if (!l.revoked) { l.revoked = now; l.revokedBy = by; saveBook(); }
    return json(200, { ok: true });
  }
  return null;
}
// Counters are written in batches, not on every open.
let saveTimer: any = null;
function saveLater() { if (!saveTimer) saveTimer = setTimeout(() => { saveTimer = null; try { saveBook(); } catch (e) { /* next time */ } }, 5000); }
function errorPage(res: Res, code: number, title: string, sentence: string) {
  res.writeHead(code, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex', 'referrer-policy': 'no-referrer' });
  res.end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title>
<style>html{-webkit-text-size-adjust:100%;text-size-adjust:100%}body{font:15px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;background:#F7F7FB;color:#16123F;display:grid;place-items:center;min-height:90vh;margin:0}
div{background:#fff;border:1px solid #e3e1f2;border-radius:14px;padding:28px 32px;max-width:440px}h1{font-size:20px;margin:0 0 8px}p{color:#5d5a7a;margin:0}</style></head>
<body><div><h1>${esc(title)}</h1><p>${sentence}</p></div></body></html>`);
}
/** /f/<token> — public form page (GET) and submission (POST). Runs BEFORE sign-in, like share links. */
function serveLink(req: Req, res: Res, url: URL) {
  if (url.pathname.endsWith('/_i18n.js')) return false;
  let token = ''; try { token = decodeURIComponent(url.pathname.slice(3).replace(/\/+$/, '')); } catch (e) { /* not an address of a form: unknown below */ }
  const now = Date.now();
  const l = LINK_TOKEN_RE.test(token) ? dsLinks().find((x) => x.token === token) : null;
  const st = l ? linkState(l, now) : 'none';
  const d = l && find(l.code);
  const json = jsonTo(res, { 'x-robots-tag': 'noindex' });
  const TEN = { none: ['Link not found', 'Check that the link is complete.'], revoked: ['Link revoked', 'The sender has revoked this form link.'],
    expired: ['Link expired', 'Request a new form link from the sender.'], off: ['Form closed', 'This form does not currently accept entries.'],
    full: ['Form full', 'This form has reached its entry limit.'] };
  if (req.method === 'GET' || req.method === 'HEAD') {
    if (st !== 'active') { errorPage(res, st === 'none' ? 404 : 410, TEN[st][0], TEN[st][1]); return true; }
    l.opens = (l.opens || 0) + 1; saveLater();
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex, nofollow', 'referrer-policy': 'no-referrer',
      'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline' 'self'; connect-src 'self'; img-src data:; base-uri 'none'; form-action 'self'; frame-ancestors 'none'" });
    res.end(req.method === 'HEAD' ? '' : publicPage(d));
    return true;
  }
  if (req.method !== 'POST') { json(405, { error: 'Method not allowed.' }); return true; }
  if (!/^application\/json/i.test(req.headers['content-type'] || '')) { json(415, { error: 'JSON only.' }); return true; }
  if (st !== 'active') { json(410, { error: TEN[st === 'none' ? 'none' : st][0] + '.' }); return true; }
  const ip = String(req.headers['x-real-ip'] || req.socket.remoteAddress || '');
  const k = l.lid + '|' + ip;
  const ds = (recentHits.get(k) || []).filter((t: number) => t > now - LINK_WINDOW);
  if (ds.length >= LINK_RATE) { json(429, { error: 'Too many entries from your network. Try again in a few minutes.' }); return true; }
  // 64 KB is plenty for typed answers; a form with photo / signature questions takes up to 8 MB.
  const hasImage = questionsOf(d).some((q: Dict) => MEDIA_Q.includes(q.type));
  readBody(req, hasImage ? 8 * 1048576 : 65536).then((b) => {
    if (!b || typeof b !== 'object') return json(400, { error: 'Invalid request.' });
    if (String(b.website || '') !== '') return json(200, { ok: true });     // honeypot: bots fill every field
    const prep = prepareRow(d, b.values);
    if (prep.errors) return json(200, { ok: false, errors: prep.errors });
    ds.push(now); recentHits.set(k, ds);
    saveRow(d, prep, 'link:' + l.lid, 'link', 'link:' + l.lid + (l.note ? ' (' + l.note + ')' : ''));
    l.entries = (l.entries || 0) + 1; l.lastAt = now; saveBook();
    return json(200, { ok: true });
  }).catch((e) => json(500, { error: String(e && e.message || e) }));
  return true;
}
function publicPage(d: Dict) {
  const f = d.form || {};
  const cfg = JSON.stringify({ sections: f.sections || [], questions: questionsOf(d) }).replace(/</g, '\\u003c');
  const brand = (require('../system/branding.js') as typeof import('../system/branding.js')).name();
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(f.title || d.name)}</title>
<script src="_i18n.js"></script>
<style>${FRAME_CSS()}
body{max-width:none;padding:0;background:var(--bg)}
.wrap{max-width:680px;margin:0 auto;padding:32px 20px 60px}
.head{background:var(--brand);color:var(--brand-ink);border-radius:14px 14px 0 0;padding:22px 26px}
.head h1{margin:0;font-size:22px}.head p{margin:6px 0 0;opacity:.9;white-space:pre-wrap}
.box{background:var(--surface);border:1px solid var(--line);border-top:0;border-radius:0 0 14px 14px;padding:22px 26px}
.field{margin-bottom:16px}.field label{display:block;font-weight:600;margin-bottom:5px}
.hp{position:absolute;left:-9999px;width:1px;height:1px;overflow:hidden}
.done{text-align:center;padding:30px 10px}.done b{font-size:18px;display:block;margin-bottom:6px}
.foot{text-align:center;color:var(--muted);font-size:12px;margin-top:16px}
</style></head><body><div class="wrap">
<div class="head"><h1 class="notranslate">${esc(f.title || d.name)}</h1>${f.intro || d.description ? `<p class="notranslate">${esc(f.intro || d.description)}</p>` : ''}</div>
<div class="box"><form id="f" novalidate><div id="qs"></div><div class="hp" aria-hidden="true"><label>Website<input id="website" tabindex="-1" autocomplete="off"></label></div></form>
<div id="done" class="done" hidden><b>✓ Your entry was saved.</b><button type="button" id="again">Submit another entry</button></div>
<div class="row0" id="acts" style="align-items:center"><button class="pri" id="send">Submit</button><span class="msg" id="msg"></span></div></div>
<div class="foot">${esc(brand)}</div>
</div>
<script>${clientJs('datasets-formfill.client.js')}</script>
<script>
(function () {
  var CFG = ${cfg};
  var $ = function (s) { return document.querySelector(s); };
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var F = DixiForm.render($('#qs'), CFG);
  function send() {
    F.clearErrors();
    $('#send').disabled = true; $('#msg').textContent = 'Sending…';
    fetch(location.pathname, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ values: F.values(), website: $('#website').value }) })
      .then(function (r) { return r.json(); }).then(function (r) {
        if (r.error) { $('#msg').innerHTML = '<span class="bad">' + esc(r.error) + '</span>'; return; }
        if (!r.ok) {
          var failed = F.errors(r.errors || []);
          $('#msg').innerHTML = '<span class="bad">' + (failed ? 'Correct the highlighted answers.' : esc((r.errors || []).map(function (e) { return e.message; }).join(' '))) + '</span>';
          return;
        }
        $('#f').hidden = true; $('#acts').hidden = true; $('#done').hidden = false; $('#msg').textContent = '';
        window.scrollTo(0, 0);
      }).catch(function (e) { $('#msg').innerHTML = '<span class="bad">' + esc(e.message) + '</span>'; })
      .then(function () { $('#send').disabled = false; });
  }
  $('#send').addEventListener('click', send);
  $('#f').addEventListener('submit', function (e) { e.preventDefault(); send(); });
  $('#again').addEventListener('click', function () { F = F.reset(); $('#f').hidden = false; $('#acts').hidden = false; $('#done').hidden = true; });
})();
</script></body></html>`;
}

// ── pages (run inside the cockpit frame, like Connections) ─────────────────────
function vo(heading: string, parentHash: string, body: string, js: string) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(heading)}</title>
<script src="_i18n.js"></script>
<script>if (window.top === window) location.replace('./#${parentHash}');</script>
<style>${FRAME_CSS()}
[hidden]{display:none!important}
.cards{display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:14px;margin-top:12px}
.card{background:var(--surface);border:1px solid var(--line);border-radius:var(--radius);padding:16px;display:flex;flex-direction:column;gap:8px}
.card h3{margin:0;font-size:15px}.card .meta{display:flex;gap:6px;flex-wrap:wrap;align-items:center}.card .acts{display:flex;gap:6px;flex-wrap:wrap;margin-top:auto;padding-top:6px}
.tabs{display:inline-flex;border:1px solid var(--line);border-radius:8px;overflow:hidden}.tabs button{border:0;border-radius:0;height:30px}
.tabs button[aria-pressed="true"]{background:var(--brand);color:var(--brand-ink)}
.drop{border:2px dashed var(--line);border-radius:10px;padding:26px;text-align:center;color:var(--muted);cursor:pointer}.drop.on{border-color:var(--brand);color:var(--brand)}
.errs{max-height:300px;overflow:auto;margin-top:10px}.mini td,.mini th{padding:6px 8px;font-size:12.5px}
.cols{display:flex;flex-direction:column;gap:6px}
.colr{border:1px solid var(--line);border-radius:8px;padding:6px 8px;background:var(--surface)}
.colm{display:flex;gap:8px;align-items:center;flex-wrap:wrap}.colm input[data-f="name"]{flex:1;min-width:160px}.colm select{width:130px}
.colm input,.colm select,.colx input{height:30px;padding:3px 6px;font-size:13px}.colm label{display:flex;gap:5px;align-items:center;font-size:13px;white-space:nowrap}
.colm input[type=checkbox],.colx input[type=checkbox]{width:auto;height:auto}.colm .ct{display:flex;gap:4px;margin-left:auto}.colm .ct button{height:30px;padding:0 8px}
.colx{display:grid;grid-template-columns:repeat(auto-fill,minmax(180px,1fr));gap:8px 12px;margin-top:8px;padding-top:8px;border-top:1px dashed var(--line)}
.colx label{display:flex;flex-direction:column;gap:3px;font-size:12px;color:var(--muted)}.colx label.ck{flex-direction:row;align-items:center;gap:6px;color:var(--text)}
pre.code{background:var(--surface-2);border:1px solid var(--line);border-radius:8px;padding:10px 12px;font-size:12.5px;margin:0 0 6px}
.field{margin-bottom:14px}.field label{display:block;font-weight:600;margin-bottom:4px}.field .hint{margin-top:3px}
dialog.wide{width:min(1100px,96vw)}
.toolbar input[type=search]{width:240px;height:32px}
</style></head><body>
<div id="flash" role="status" aria-live="polite"></div>
${body}
<script>${TIP_JS}</script><script>${js}</script></body></html>`;
}
/** Data entry (20.12.2026): one page for data that people send in. It was two — Uploads and Forms — over the same tables;
 *  /portal and /forms still answer with this page, and their old #addresses still open the right tab. */
function entryPage() {
  return vo('Data entry', 'entry', `
<style>
.fb{max-width:1240px}.fb .card{margin-bottom:12px}#bEdit,#bSet{max-width:860px}
.fb-2{display:grid;grid-template-columns:minmax(0,1fr);gap:20px;align-items:start}
@media (min-width:1000px){.fb-2.two{grid-template-columns:minmax(0,1fr) minmax(320px,440px)}.fb-2.two #bPv{position:sticky;top:12px;max-height:calc(100vh - 24px);max-height:calc(100dvh - 24px);overflow:auto}}
.fb-row{display:flex;gap:10px;align-items:baseline;width:100%;height:auto;text-align:left;white-space:normal;border:1px solid var(--line);border-radius:10px;padding:10px 14px;background:var(--surface);margin-bottom:8px;font-weight:400}
.fb-row:hover{border-color:var(--brand)}.fb-row.sec{background:var(--surface-2);border-left:4px solid var(--brand)}
.fb-row .m{flex:1;min-width:0}.fb-row .m b{font-weight:600;overflow-wrap:anywhere}.fb-row .m .note{display:block;margin-top:2px}.fb-row .loai{color:var(--muted);font-size:12.5px;white-space:nowrap}
.fb-foot{display:flex;gap:8px 18px;flex-wrap:wrap;align-items:center;margin-top:12px;padding-top:10px;border-top:1px solid var(--line)}
.sw{display:inline-flex;gap:8px;align-items:center;cursor:pointer;font-size:13px}.sw input{appearance:none;-webkit-appearance:none;width:34px;height:20px;padding:0;margin:0;border-radius:10px;border:1px solid var(--line);background:var(--surface-2);position:relative;cursor:pointer;flex:none}
.sw input::after{content:"";position:absolute;left:2px;top:2px;width:14px;height:14px;border-radius:50%;background:var(--muted);transition:left .12s}.sw input:checked{background:var(--brand);border-color:var(--brand)}.sw input:checked::after{left:16px;background:var(--brand-ink)}
button.lnk{border:0;background:none;padding:0;height:auto;color:var(--brand);font:inherit;text-decoration:none}button.lnk:hover{text-decoration:underline}
#crumb{display:inline-flex;gap:8px;align-items:baseline;color:var(--muted)}
.lst{border:1px solid var(--line);border-radius:var(--radius);background:var(--surface);margin-top:12px}
.lgrp{padding:8px 14px;font-size:12px;color:var(--muted);background:var(--surface-2);border-bottom:1px solid var(--line);text-transform:uppercase;letter-spacing:.4px}.lgrp:first-child{border-radius:var(--radius) var(--radius) 0 0}
.lrow{display:grid;grid-template-columns:18px minmax(0,1fr) auto minmax(124px,auto) 34px;gap:4px 12px;align-items:center;min-height:56px;padding:8px 14px;cursor:pointer;border-bottom:1px solid var(--line)}.lrow:last-child{border-bottom:0}
.lrow:hover .l-n button.lnk{text-decoration:underline}.lrow svg{width:18px;height:18px;fill:none;stroke:var(--muted);stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round;display:block}
.l-n{display:flex;gap:8px;align-items:center;flex-wrap:wrap;min-width:0}.l-n button.lnk{color:var(--text);font-weight:600;text-align:left;white-space:normal;overflow-wrap:anywhere}
.l-m{color:var(--muted);font-size:12.5px;text-align:right;white-space:nowrap}.l-b button{width:100%}.l-x{width:34px;padding:0;display:grid;place-items:center}
#mnu{position:fixed;z-index:30;background:var(--surface);border:1px solid var(--line);border-radius:10px;box-shadow:0 8px 24px rgba(0,0,0,.25);padding:6px;min-width:180px}
#mnu button,#mnu a{display:block;width:100%;box-sizing:border-box;border:0;background:none;color:var(--text);padding:8px 10px;border-radius:7px;text-align:left;font-size:13px;font-weight:400;height:auto;text-decoration:none;cursor:pointer}#mnu button:hover,#mnu a:hover,#mnu :focus-visible{background:var(--surface-2)}
#timKiem{display:inline-flex;gap:6px}
.nomenu .lrow{grid-template-columns:18px minmax(0,1fr) auto minmax(104px,auto)}.nomenu .l-x0{display:none}
@media (max-width:640px){.nomenu .lrow{grid-template-columns:18px minmax(0,1fr) auto}.lst:not(.nomenu) .lrow{grid-template-columns:18px minmax(0,1fr) auto 34px}.l-m{grid-column:2/-1;grid-row:2;text-align:left}#timKiem{width:100%}#timKiem input{flex:1;width:auto}}
.fb-tabs{margin:4px 0 14px}
.fb-item{border:1px solid var(--brand);border-radius:10px;padding:12px 14px;background:var(--surface);margin-bottom:10px}
.fb-item.sec{background:var(--surface-2);border-left:4px solid var(--brand)}
.fb-item .top{display:flex;gap:8px;align-items:center;flex-wrap:wrap}.fb-item .top input[data-f="label"],.fb-item .top input[data-f="title"]{flex:1;min-width:200px;font-weight:600}
.fb-item .top select{width:170px}.fb-item .more{display:grid;grid-template-columns:140px 1fr;gap:8px 12px;align-items:center;margin-top:10px}
.fb-item .more label{font-size:12.5px;color:var(--muted)}.fb-item textarea{min-height:70px;font:inherit}
.fb-tools{display:flex;gap:4px}.fb-tools button{height:30px;padding:0 8px}
.fb-add{display:flex;gap:6px;flex-wrap:wrap;margin:6px 0 14px}.fb-add button{height:30px}
.fb-si{display:flex;gap:6px;flex-wrap:wrap}.fb-si select,.fb-si input{width:auto;min-width:140px}
.fb-dest{display:flex;gap:16px;flex-wrap:wrap}.fb-dest label{display:flex;gap:6px;align-items:center;font-weight:500;cursor:pointer}.fb-dest input{width:auto;height:auto}
.pv{max-width:680px}.pv-h{background:var(--brand);color:var(--brand-ink);border-radius:12px 12px 0 0;padding:18px 22px}.pv-h h2{margin:0;font-size:20px}.pv-h p{margin:6px 0 0;opacity:.9;white-space:pre-wrap}
.pv-b{background:var(--surface);border:1px solid var(--line);border-top:0;border-radius:0 0 12px 12px;padding:20px 22px}
.fcard-meta{display:flex;gap:6px;flex-wrap:wrap;align-items:center}
@media (max-width:640px){.fb-item .more{grid-template-columns:1fr}.fb-item .top select{width:100%}}
.it-tabs{display:flex;gap:2px;border-bottom:1px solid var(--line);margin:4px 0 16px;overflow-x:auto;overflow-y:hidden}
.it-tabs button{border:0;border-radius:0;background:none;height:36px;padding:0 14px;color:var(--muted);border-bottom:2px solid transparent}
.it-tabs button[aria-selected="true"]{color:var(--text);font-weight:600;border-bottom-color:var(--brand)}
.pill.amb{background:var(--warn-soft);color:var(--warn)}.pill.red{background:var(--err-soft);color:var(--err)}.pill.tag{background:var(--surface-2);color:var(--muted)}
.ways{display:grid;grid-template-columns:1fr 1fr;gap:12px}.ways button{height:auto;white-space:normal;text-align:left;padding:16px;display:block}
.ways b{display:block;font-size:15px;margin-bottom:4px}.ways .note{display:block}
@media (max-width:640px){.ways{grid-template-columns:1fr}}${cleaning.CSS}</style>
<div class="toolbar"><span id="crumb" hidden><button class="lnk" id="fBack">Data entry</button><span>/</span></span><h1 id="fH">Data entry</h1><span class="sub" id="fSub">Upload a file or fill in a form</span><span class="spacer"></span>
  <span id="timKiem" hidden><input type="search" id="q" placeholder="Search" aria-label="Search"><select id="tag" style="width:150px" aria-label="Filter"></select></span>
  <button id="tHist" hidden>History</button>
  <button class="pri" id="fNew" hidden>+ New</button></div>

<section id="vList" style="margin-top:0">
  <div id="cards"><div class="note">Loading…</div></div>
</section>

<section id="vHist" hidden>
  <div class="row0"><select id="hTable" style="width:240px" aria-label="Data entry"><option value="">All</option></select><button id="hReload">Reload</button></div>
  <table class="fit" style="margin-top:10px"><thead><tr><th style="width:110px">Time</th><th style="width:20%">Name</th><th class="c2" style="width:13%">By</th><th class="c3" style="width:20%">Source</th><th class="c2" style="width:70px">Rows</th><th>Status</th><th style="width:80px"></th></tr></thead><tbody id="hist"></tbody></table>
</section>

<section id="vItem" hidden style="margin-top:0">
<div class="it-tabs" id="itTabs" role="tablist" hidden></div>

<div class="tabs" id="dataMode" hidden style="margin-bottom:14px"><button id="dmRows" aria-pressed="true">All rows</button><button id="dmHist" aria-pressed="false">History</button></div>
<div id="pData" hidden>
  <div class="row0" style="align-items:center;margin-bottom:10px;flex-wrap:wrap"><span class="note" id="dataNote"></span><span class="spacer"></span>
    <button id="dataSql" title="SQL and spec.json to read this data in a report">Use in a report</button><a id="dataCsv" href="#"><button>Download CSV</button></a></div>
  <div id="dataOut" class="scroll"></div>
</div>

<div class="tabs" id="addMode" hidden style="margin-bottom:14px"><button id="amUp" aria-pressed="true">Upload file</button><button id="amFill" aria-pressed="false">Fill in form</button></div>
<div id="pUp" hidden><div class="card" style="max-width:860px">
  <p class="note" id="upInfo" style="margin:0"></p>
  <div class="drop" id="drop">Drop an .xlsx or .csv file here, or <b>click to choose</b><input type="file" id="upFile" hidden accept=".xlsx,.csv,text/csv"></div>
  <div id="upOut"></div>
  <div class="row0" style="align-items:center"><a id="upTpl" href="#" class="note">Download template</a><span class="spacer"></span><button class="pri" id="upGo" hidden>Submit</button></div></div></div>
<div id="pFill" hidden>
  <div class="card" style="max-width:760px"><p class="note notranslate" id="fIntro" style="margin:0 0 12px;white-space:pre-wrap"></p><form id="fForm" novalidate><div id="fQs"></div></form>
    <div class="row0" style="align-items:center"><button class="pri" id="fSend">Submit</button><span class="msg" id="fMsg"></span></div></div>
  <section id="fMineBox" hidden><div class="sec-h"><h2>Your recent entries</h2></div><div id="fMine" class="scroll"></div></section>
</div>

<div id="pForm" hidden>
<div class="empty" id="foNone" hidden><span id="foText"></span><button class="pri" id="foNew">Create form</button></div>
<div id="fBuild" class="fb" hidden>
  <div class="tabs fb-tabs"><button id="bTabEdit" aria-pressed="true">Questions</button><button id="bTabSet" aria-pressed="false">Options</button><button id="bTabPv" aria-pressed="false">Preview</button><button id="bTabShare" aria-pressed="false">Share</button></div>
  <div class="fb-2" id="b2"><div id="bEdit">
    <div class="card">
      <div class="field"><label for="bTitle">Form title <span class="req">*</span></label><input id="bTitle" maxlength="120" placeholder="Store visit check"></div>
      <div class="field" style="margin:0"><label for="bIntro">Instructions</label><textarea id="bIntro" maxlength="1000" style="min-height:60px;font:inherit" placeholder="Shown at the top of the form"></textarea></div>
    </div>
    <div id="bItems"></div>
    <div class="fb-add"><button type="button" data-add="q">+ Add question</button><button type="button" data-add="sec">+ Add section</button></div>
    <div class="fb-add" id="bUnused" hidden></div>
  </div>
  <div id="bPv" hidden><div class="pv"><div class="pv-h"><h2 id="pvT" class="notranslate"></h2><p id="pvI" class="notranslate"></p></div><div class="pv-b"><div id="pvQs"></div>
    <div class="row0"><button class="pri" type="button" disabled title="Preview only">Submit</button><span class="note">Preview. Entries are not saved.</span></div></div></div></div></div>
  <div id="bSet" hidden>
    <div class="card">
      <div class="field"><label>Accepting entries</label><label style="display:flex;gap:8px;align-items:center;font-weight:400"><input type="checkbox" id="bOn" style="width:auto;height:auto"> The form is open</label></div>
      <div class="field"><label for="bAud">Who can fill in the form in Dixi</label><select id="bAud" style="max-width:360px"><option value="all">All signed-in users</option><option value="uploaders">Only users who can upload here</option></select>
        <div class="hint">Users without a Dixi account use a public link (Share tab).</div></div>
      <div class="field"><label>Destination</label>
        <div class="fb-dest"><label><input type="radio" name="bDest" value="portal" checked> Dixi</label><label><input type="radio" name="bDest" value="sheet"> Google Sheet</label><label><input type="radio" name="bDest" value="both"> Both</label></div>
        <div class="hint" id="bDestHint"></div></div>
      <div id="bSheet" hidden>
        <div class="field"><label for="bConn">Google Sheets connection</label><select id="bConn" style="max-width:420px"></select><div class="hint" id="bConnHint"></div></div>
        <div class="field"><label for="bSheetUrl">Google Sheet link</label><input id="bSheetUrl" placeholder="https://docs.google.com/spreadsheets/d/…/edit"></div>
        <div class="field"><label for="bTab">Tab</label><input id="bTab" maxlength="90" placeholder="Form entries" style="max-width:260px"><div class="hint">Created if it does not exist. The first row contains the questions as headers.</div></div>
        <div id="bSheetState"></div>
      </div>
      <div id="bTable" class="note"></div>
    </div>
  </div>
  <div id="fShare" hidden><div class="empty" id="fShareOff" hidden>The form is closed. Open it in Options to share it.</div><div id="fShareOn">
    <div class="card" style="max-width:760px">
      <div><b>Colleagues with a Dixi account</b><div class="note">The name of the sender is saved with each entry.</div>
        <div class="row0" style="margin-top:6px"><input id="fInLink" readonly><button id="fInCopy">Copy link</button></div></div>
      <div style="margin-top:14px"><b>Anyone with the link</b>
        <div class="note">No account is required. The link can only add rows and never shows data.</div>
        <div id="fLinkWarn"></div>
        <div class="row0" style="margin-top:8px;flex-wrap:wrap;align-items:center">
          <select id="fDays" style="width:150px" aria-label="Expires after"><option value="1">1 day</option><option value="7">7 days</option><option value="30" selected>30 days</option><option value="90">90 days</option><option value="365">365 days</option></select>
          <input id="fNote" placeholder="Recipient, e.g. Store 12" style="width:220px" maxlength="120">
          <input id="fMax" type="number" min="0" placeholder="Max entries (0 = no limit)" style="width:200px">
          <button class="pri" id="fNewLink">Create link</button></div>
        <table class="mini" style="margin-top:10px"><thead><tr><th>For</th><th>Created</th><th>Expires</th><th>Entries</th><th>Views</th><th>Status</th><th></th></tr></thead><tbody id="fLinks"></tbody></table>
      </div></div>
  </div></div>
  <div class="row0" id="bActs" style="margin-top:14px;align-items:center"><button id="bCancel">Cancel</button><button class="pri" id="bSave">Save form</button><span class="msg" id="bMsg"></span></div>
</div></div>

<div id="pHist" hidden><table class="fit"><thead><tr><th style="width:110px">Time</th><th style="width:16%">By</th><th class="c3" style="width:24%">Source</th><th class="c2" style="width:70px">Rows</th><th>Status</th><th style="width:80px"></th></tr></thead><tbody id="histItem"></tbody></table></div>

<div id="pSet" hidden><div class="card" style="max-width:960px;display:block">
  <div class="grid">
    <label for="eName">Name <span class="req">*</span></label><div><input id="eName" placeholder="Sales targets"><div class="err" data-for="eName"></div></div>
    <label for="eCode">Code <span class="req">*</span></label><div><input id="eCode" placeholder="sales_targets"><div class="hint" id="eCodeHint">The table name in SQL. Cannot be changed after saving.</div><div class="err" data-for="eCode"></div></div>
    <label for="eDesc">Description</label><input id="eDesc" placeholder="What the data is and who updates it">
    <label for="eTags">Tags</label><input id="eTags" placeholder="finance, monthly">
    <label for="eMode">Write mode</label><div><select id="eMode"><option value="append">Append — each upload adds rows</option><option value="replace">Replace — each upload replaces all rows</option></select></div>
    <label for="eRet">Retention period</label><div><input id="eRet" type="number" min="0" max="3650" style="width:120px"> <span class="note">days (Append only; 0 = no limit)</span></div>
    <label for="eActive">Active</label><div><input type="checkbox" id="eActive" checked></div>
  </div>
  <h3 style="margin:18px 0 6px;font-size:15px">Cleaning steps</h3>
  <p class="note" style="margin-top:0">For files that need tidying first: title rows, totals, one column per month. The steps run on every upload.</p>
  <div class="row0" style="align-items:center;flex-wrap:wrap"><button type="button" id="ePrep"></button><span class="note" id="ePrepNote"></span></div>
  <h3 style="margin:18px 0 6px;font-size:15px">Columns</h3>
  <p class="note" style="margin-top:0"><b>Rules</b> contains optional settings: unique key, length, min / max, allowed values, regex and a note.</p>
  <div id="eCols" class="cols"></div>
  <div class="err" data-for="eCols"></div>
  <div class="row0" style="margin-top:8px"><button id="eAddCol">+ Add column</button><label class="note" style="display:flex;gap:6px;align-items:center;cursor:pointer"><button type="button" id="eFromFile">Fill from a sample CSV…</button><input type="file" id="eSample" hidden accept=".csv,text/csv"></label></div>
  <h3 style="margin:18px 0 6px;font-size:15px">Who can upload</h3>
  <p class="note" style="margin-top:0">Admins can always upload.</p>
  <div class="grid"><label for="eEmails">People</label><textarea id="eEmails" style="min-height:60px;font:inherit" placeholder="one email per line"></textarea>
    <label>User groups</label><div id="eGroups" class="note">—</div></div>
  <details class="how" id="eDanger" style="margin-top:18px"><summary style="color:var(--err)">Delete</summary>
    <p class="note">Deletes all rows, uploaded files, the form and its links. Reports that use this data will fail. Enter the code to confirm.</p>
    <div class="row0"><input id="eDelCode" placeholder="code" style="width:220px"><button class="del" id="eDel">Delete</button></div></details>
  <div class="row0" style="margin-top:18px;align-items:center"><button id="edCancel">Cancel</button><button class="pri" id="edSave">Save</button><span class="msg" id="edMsg"></span></div>
</div></div>
</section>

<div id="mnu" role="menu" hidden></div>
<dialog id="dNew"><div class="dlg-h">How will people send the data?</div><div class="dlg-b"><div class="ways">
  <button data-moi="file"><b>Upload file</b><span class="note">People upload an Excel or CSV file. Start from its columns; every file is checked before it is saved.</span></button>
  <button data-moi="form"><b>Fill in form</b><span class="note">People answer questions, one entry at a time. Share the form with colleagues or through a link.</span></button></div>
  <p class="note" style="margin:12px 0 0">The other way can be added later, for the same data.</p></div>
  <div class="dlg-f"><span class="spacer"></span><button id="nwClose">Cancel</button></div></dialog>

<dialog id="dSql" class="wide"><div class="dlg-h" id="sqlTitle">Use in a report</div><div class="dlg-b">
  <p class="note" style="margin-top:0">Reports read this data through the built-in connection <code>dixi</code>. No setup is required on the Connections page.</p>
  <h3 style="margin:12px 0 6px;font-size:14px">1. Query <span class="note" style="font-weight:400">— save as <code id="sqlFile"></code> in the report package</span></h3>
  <pre id="sqlQ" class="code" style="white-space:pre-wrap;user-select:all"></pre><button type="button" data-copyq="sqlQ">Copy SQL</button>
  <h3 style="margin:16px 0 6px;font-size:14px">2. In spec.json</h3>
  <pre id="sqlSpec" class="code" style="white-space:pre-wrap;user-select:all"></pre><button type="button" data-copyq="sqlSpec">Copy</button>
  <p class="note" id="sqlCols"></p>
  <p class="note">Every row also has the columns _batch_id, _uploaded_at (UTC), _uploaded_by and _source (upload, form or link).</p></div>
  <div class="dlg-f"><span class="spacer"></span><button id="sqlClose">Close</button></div></dialog>
`, clientJs('datasets-formfill.client.js') + '\n;\n' + clientJs('datasets-prep.client.js') + `\n;DixiPrep.TITLES = ${JSON.stringify(cleaning.TITLES)};\n` + clientJs('datasets-entry.client.js'));
}

/** Getting started (15.12.2026): a sample table, so Explore and the Data entry have something to show on a fresh
 *  install. rows = arrays in column order. Does nothing if the table already exists. */
function createSampleTable(code: any, name: any, columns: any, rows: any, by: any) {
  if (!DatabaseSync || find(code)) return false;
  const ds = normalize({ code, name, columns, mode: 'replace', isNew: true, description: 'Sample data (fictional). Can be deleted.', tags: 'sample' }, null);
  if (typeof ds === 'string') throw new Error(ds);
  ds.by = by; ds.at = Date.now();
  syncTable(ds);
  book.items.push(ds);
  book.items.sort((x: Dict, y: Dict) => x.code.localeCompare(y.code));
  saveBook();
  writeData(ds, rows, { batch: batchId(), at: nowIso(), by, source: 'upload' });
  return true;
}

export = { init, api, tools, _convert: convert, serveLink, createSampleTable,
  // For the files of Access → Row-level security (scopes.js): rows of an .xlsx / .csv, and a date cell → { value } or { error }.
  readFile: parseFile, toDate: (x: any) => convert({ type: 'DATE' }, x, String(x).trim()),
  dbPath: () => (ctx ? dbPath() : ''), any: () => book.items.length > 0, enabled: () => !!DatabaseSync };
