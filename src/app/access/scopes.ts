// scopes.ts — Access → Row rules: ONE table that says who sees which rows, read by every report and model with row-level
// security (the RLS scope table design notes).
//
// A row = principal (a person or a Dixi group) · dimension («region») · value («North», or «*» = all) · where it came from:
//   sync    copied on a schedule from one query on the customer's own database (an HR view). Only the sync writes them.
//   manual  typed by an admin, or loaded from an Excel / CSV file (then `batch` names the file, and the file can be undone).
// `report` empty = every report and model that uses the dimension; set = an exception for that report only. The rules of the
// Sharing tab of a report are such rows too: until 19.12.2026 they lived in rls.json, moved here once at start-up.
//
// A dimension may belong to another one (store → region, scope-levels.js): a row on the upper one then reaches every value
// below it. A report may limit rows by several dimensions; rules of a report keep the dimension they were written for.
//
// Rules that must not be loosened:
//   • Opening a report never asks the customer's database: it reads this table only.
//   • Rows only ever ADD values. No row = no data (rls.js decides; this file only answers «which values»).
//   • A sync that comes back empty, with fewer than half of the rows, or with more than three times as many, changes nothing
//     until an admin looks at it.
//   • The table is NOT in datasets.sqlite: report packages may query that file through the built-in «dixi» connection, and a
//     package must never read who may see what.
//   • Everything here is for admins. Report owners only reach the rows of their own report, through rls.js.

import type { ScopeGrant, Values } from '../types/access.js';
import type { Dict, Fn, Req, Res, User } from '../types/core.js';
import urlModule = require('node:url');
import fs = require('node:fs');
import os = require('node:os');
import path = require('node:path');
import crypto = require('node:crypto');
import { spawn } from 'node:child_process';
import children = require('../lib/children.js');
import TZ = require('../lib/tz.js');
import { readBody, jsonTo, mail } from '../lib/http-util.js';
import { same } from '../lib/samevalue.js';

let DatabaseSync: any = null;
try { ({ DatabaseSync } = (require('node:sqlite') as typeof import('node:sqlite'))); } catch (e) { /* Node without sqlite: no rows, so nobody gains access */ }

let LV: any = null;    // scope-levels.js, bound to this file
let ctx: any = null;   // { DATA, ROOT, isAdmin, groups(), inGroup(gid,email), connectors, childEnv, domainOk(email), dims(), dimsOf(id), tryAll(email), audit(), reportOf(text), reportName(id), changed(dims), datasets, xlsx, note }
let db: any = null;
const st: Dict = {};    // prepared statements, by name
const MAX_VALUE = 200, MAX_NOTE = 200, MAX_FILE_ROWS = 20000, MAX_SYNC_ROWS = 200000, OUTSIDER_DAYS = 365, PAGE = 100;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DIM = /^[A-Za-z0-9_][A-Za-z0-9_ -]{0,39}$/;
const key = (d: string | null) => String(d == null ? '' : d).trim().toLowerCase();
const today = () => TZ.day(Date.now());
const bad = (m: string | undefined, code?: number | undefined) => Object.assign(new Error(m), { user: true, code: code || 422 });

// ── the file ──────────────────────────────────────────────────────────────────
function open() {
  if (db) return db;
  if (!DatabaseSync) throw bad('Row-level security for all reports requires a Node version with built-in SQLite.', 503);
  const f = path.join(ctx.DATA, 'rls.sqlite');
  fs.mkdirSync(path.dirname(f), { recursive: true });
  const d = new DatabaseSync(f);
  try { fs.chmodSync(f, 0o600); } catch (e) { /* not on this file system */ }
  // The default rollback journal on purpose: the nightly backup copies files one by one, and a WAL would be left behind.
  d.exec(`CREATE TABLE IF NOT EXISTS scope (id INTEGER PRIMARY KEY, principal TEXT NOT NULL, dimension TEXT NOT NULL, dkey TEXT NOT NULL,
      value TEXT NOT NULL, report TEXT NOT NULL DEFAULT '', source TEXT NOT NULL CHECK (source IN ('sync','manual')), until TEXT NOT NULL DEFAULT '',
      note TEXT NOT NULL DEFAULT '', batch TEXT NOT NULL DEFAULT '', by TEXT NOT NULL, at INTEGER NOT NULL, UNIQUE (principal, dkey, value, report, source));
    CREATE INDEX IF NOT EXISTS scope_report ON scope (report, dkey, principal);
    CREATE TABLE IF NOT EXISTS log (id INTEGER PRIMARY KEY, at INTEGER NOT NULL, actor TEXT NOT NULL, action TEXT NOT NULL, summary TEXT NOT NULL, detail TEXT NOT NULL DEFAULT '');
    CREATE TABLE IF NOT EXISTS batch (id TEXT PRIMARY KEY, name TEXT NOT NULL, rows INTEGER NOT NULL, by TEXT NOT NULL, at INTEGER NOT NULL, undone INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT NOT NULL);`);
  d.exec(LV.SQL);
  db = d;
  return db;
}
const q = (name: string, sql: string) => st[name] || (st[name] = open().prepare(sql));
function tx(fn: Fn) {
  open().exec('BEGIN IMMEDIATE');
  try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { try { db.exec('ROLLBACK'); } catch (x) { /* already rolled back */ } throw e; }
}
function meta(k: string, v?: any) {
  if (v === undefined) { const r = q('metaGet', 'SELECT v FROM meta WHERE k = ?').get(k); try { return r ? JSON.parse(r.v) : null; } catch { return null; } }
  q('metaSet', 'INSERT INTO meta (k, v) VALUES (?, ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v').run(k, JSON.stringify(v));
  return v;
}
function log(actor: string, action: string, summary: any, detail?: any) {
  q('log', 'INSERT INTO log (at, actor, action, summary, detail) VALUES (?, ?, ?, ?, ?)').run(Date.now(), actor, action, summary.slice(0, 400), detail ? JSON.stringify(detail).slice(0, 200000) : '');
  q('logCut', 'DELETE FROM log WHERE id <= (SELECT MAX(id) FROM log) - 5000').run();
  console.log(`[scopes] ${actor}: ${summary}`);
}
const insert = (r: Dict) => q('ins', 'INSERT OR IGNORE INTO scope (principal, dimension, dkey, value, report, source, until, note, batch, by, at) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
  .run(r.principal, r.dimension, key(r.dimension), same(r.value), r.report || '', r.source, r.until || '', r.note || '', r.batch || '', r.by, r.at || Date.now()).changes;

/** The per-report rules of rls.json become rows with `report` set, once. The old file is kept beside it under another name. */
function moveOld() {
  const f = path.join(ctx.DATA, 'rls.json');
  if (!fs.existsSync(f)) return;
  const old = JSON.parse(fs.readFileSync(f, 'utf8')) || {};
  let n = 0;
  tx(() => {
    for (const id of Object.keys(old)) for (const g of (old[id] && old[id].rules) || []) for (const v of g.values || []) {
      n += insert({ principal: principalOf(g), dimension: (ctx.dimOf && ctx.dimOf(id)) || '', value: String(v), report: id, source: 'manual', by: mail(old[id].by) || 'system', at: old[id].at });
    }
    if (n) log('system', 'move', `Moved ${n} row(s) of the report rules into the shared table`);
  });
  fs.renameSync(f, path.join(ctx.DATA, 'rls.json.moved'));
}
/** Once: values written before lib/samevalue.ts take their one form. Two rows that turn out to be the same become one, with the later end. */
function sameLetters() {
  if (meta('letters')) return;
  tx(() => {
    const old = q('ltAll', "SELECT id, principal, dkey, value, report, source, until FROM scope WHERE value GLOB '*[^ -~]*'").all().filter((r: Dict) => r.value !== same(r.value));
    for (const r of old) {
      const twin = q('ltTwin', 'SELECT id, until FROM scope WHERE principal = ? AND dkey = ? AND value = ? AND report = ? AND source = ?').get(r.principal, r.dkey, same(r.value), r.report, r.source);
      if (!twin) { q('ltSet', 'UPDATE scope SET value = ? WHERE id = ?').run(same(r.value), r.id); continue; }
      if (twin.until && (!r.until || r.until > twin.until)) q('ltEnd', 'UPDATE scope SET until = ? WHERE id = ?').run(r.until, twin.id);
      q('delId', 'DELETE FROM scope WHERE id = ?').run(r.id);
    }
    const n = old.length + LV.sameLetters();
    if (n) log('system', 'letters', `${n} value(s) with accents are now written one way, so they match the reports`);
    meta('letters', true);
  });
}
/** Rows moved at start-up have no dimension yet: the reports are loaded a moment later. They count by their report alone, so
 *  nobody waits for this; the name is for the list, its filter and the file check. */
function nameDims() {
  for (const { report } of q('noDim', "SELECT DISTINCT report FROM scope WHERE dkey = '' AND report <> ''").all()) {
    const ds = ctx.dimsOf(report), d = ds.length === 1 ? ds[0] : ''; if (d) q('setDim', "UPDATE OR IGNORE scope SET dimension = ?, dkey = ? WHERE dkey = '' AND report = ?").run(d, key(d), report);
  }
}
function init(c: any) {
  ctx = c;
  for (const k of Object.keys(st)) delete st[k];
  db = null;
  LV = (require('./scope-levels.js') as typeof import('./scope-levels.js'))({ q, tx, meta, log, key, mail, bad, TZ, readDim, readSync, ask, suspicious, closeFree, dims: () => ctx.dims(), changed: (ks: any) => ctx.changed(LV.down(ks)), readFile: (b: any, n: any) => ctx.datasets.readFile(b, n) });
  if (!DatabaseSync) { console.log('[scopes] off: this Node has no built-in SQLite — people with a limited scope see no rows'); return; }
  open();
  // Until 20.12.2026 a rule of a report counted under whatever dimension it was written for, so a package could rename it. Such
  // rows lose their old name once and get the present one from nameDims(), while every report still has one dimension.
  if (!meta('named')) { q('unname', "UPDATE OR IGNORE scope SET dimension = '', dkey = '' WHERE report <> ''").run(); meta('named', true); }
  try { moveOld(); } catch (e) { console.log(`[scopes] the rules in rls.json could not be moved, so their people see no rows: ${e.message}`); }
  try { sameLetters(); } catch (e) { console.log(`[scopes] values with accents were not rewritten, so some people may see too few rows: ${e.message}`); }
  const s = syncState();
  if (s.running) { s.running = false; meta('sync', s); }          // Dixi stopped in the middle of one
  setInterval(() => tick().catch(() => {}), 60000).unref();
}

// ── principals ────────────────────────────────────────────────────────────────
// 'ana@x.com' · 'group:<id>' · '*' = everyone who can open the report (report rows only)
const principalOf = (g: Dict) => (g.kieu === 'all' ? '*' : g.kieu === 'nhom' ? `group:${g.id}` : mail(g.id));
const ruleOf = (p: string) => (p === '*' ? { kieu: 'all', id: '' } : p.startsWith('group:') ? { kieu: 'nhom', id: p.slice(6) } : { kieu: 'nguoi', id: p });
function groupName(id: string) { const g = (ctx.groups() || []).find((x: Dict) => x.id === id); return g ? g.ten || id : ''; }
function label(p: string) { return p === '*' ? 'Everyone' : p.startsWith('group:') ? groupName(p.slice(6)) || '(deleted group)' : p; }
/** What a person or a file wrote → a principal. «group:Finance», a group's name, or an e-mail. */
function readWho(text: string | null) {
  const t = String(text == null ? '' : text).trim(), g0 = /^group:\s*(.+)$/i.exec(t), want = mail(g0 ? g0[1] : t);
  const g = want && (ctx.groups() || []).find((x: Dict) => mail(x.ten) === want || mail(x.id) === want);
  if (g && (g0 || !EMAIL.test(want))) return `group:${g.id}`;
  if (g0) throw bad(`Group "${g0[1].slice(0, 60)}" does not exist.`);
  if (!EMAIL.test(want)) throw bad(t ? `"${t.slice(0, 60)}" is not an email address or a group name.` : 'A user or group is required.');
  return want;
}
const outsider = (p: string) => p !== '*' && !p.startsWith('group:') && !ctx.domainOk(p);
function readUntil(raw: any, p: string) {
  let d = '';
  if (!(raw === null || raw === undefined || String(raw).trim() === '')) {
    const k = ctx.datasets.toDate(raw);
    if (k.error) throw bad('The end date is not valid. Use the format yyyy-mm-dd.');
    d = String(k.value).slice(0, 10);
    if (d < today()) throw bad(`The end date ${d} is in the past.`);
  }
  if (outsider(p)) {
    if (!d) throw bad(`${p} is outside your organization: an end date is required.`);
    if ((Date.parse(d) - Date.parse(today())) / 86400000 > OUTSIDER_DAYS) throw bad(`${p} is outside your organization: the end date can be at most ${OUTSIDER_DAYS} days away.`);
  }
  return d;
}
function readDim(x: any) {
  const t = String(x == null ? '' : x).trim();
  if (!DIM.test(t)) throw bad(t ? `"${t.slice(0, 40)}" is not a valid dimension name.` : 'A dimension is required.');
  const lv = LV.get(t);
  const known = ctx.dims().find((d: Dict) => d.key === key(t)) || (lv && { name: lv.name }) || q('dimName', 'SELECT dimension AS name FROM scope WHERE dkey = ? AND dimension <> \'\' LIMIT 1').get(key(t));
  return known ? known.name : t;                    // «Region» and «region» are one dimension, written one way
}
function readValue(x: any) {
  const t = same(x == null ? '' : x).trim();
  if (!t) throw bad('A value is required.');
  if (t.length > MAX_VALUE) throw bad(`A value is longer than ${MAX_VALUE} characters.`);
  return /^(\*|all data)$/i.test(t) ? '*' : t;
}

// ── what rls.js and models.js ask ─────────────────────────────────────────────
const LIVE = "(until = '' OR until >= ?)";
const EVERY = { kieu: 'all', id: '' };
/** Rules of one report's Sharing tab. One dimension: [{ kieu, id, values }]. Several: [{ kieu, id, scope: { region: [...] } }].
 *  Rows on any other dimension are not rules of the tab: those above are made in Access → Row rules, and those the report no longer uses
 *  count for nothing («category = *» must not become «region = *» when a package drops category). `beyond` counts both. */
function own(report: any, dims: any) {
  if (!DatabaseSync) return [];
  const ds = (dims || []).map(key), many = ds.length > 1, m = new Map();
  for (const r of q('own', `SELECT principal, value, dkey FROM scope WHERE report = ? AND ${LIVE} ORDER BY id`).all(report, today())) {
    if (!ds.includes(r.dkey) && (many || r.dkey !== '')) continue;
    if (!m.has(r.principal)) m.set(r.principal, Object.assign(r.principal === '*' ? Object.assign({}, EVERY) : ruleOf(r.principal), many ? { scope: {} as Dict } : { values: [] as any[] }));
    const g = m.get(r.principal);
    (many ? g.scope[r.dkey] || (g.scope[r.dkey] = []) : g.values).push(r.value);
  }
  const star = (v: any) => (v.includes('*') ? ['*'] : v);
  return [...m.values()].map((g) => { if (many) for (const k of Object.keys(g.scope)) g.scope[k] = star(g.scope[k]); else g.values = star(g.values); return g; });
}
const ownCount = (report: any) => (DatabaseSync ? q('ownN', `SELECT COUNT(*) AS n FROM scope WHERE report = ? AND ${LIVE}`).get(report, today()).n : 0);
/** The same number for every report that has any, in one question: report → n. */
const ownCounts = () => new Map<string, any>(DatabaseSync ? q('ownNs', `SELECT report, COUNT(*) AS n FROM scope WHERE ${LIVE} GROUP BY report`).all(today()).map((r: Dict) => [r.report, r.n]) : []);
/** Rows of one report that its Sharing tab does not show: on a dimension above, or one the report no longer uses. */
function beyond(report: any, dims: any[]) {
  if (!DatabaseSync) return [];
  const ds = dims.map(key), above = new Set(ds.flatMap((d: any) => LV.up(d)));
  return q('ownDims', `SELECT dkey, MIN(dimension) AS name, COUNT(*) AS n FROM scope WHERE report = ? AND ${LIVE} GROUP BY dkey`).all(report, today())
    .filter((r: Dict) => r.dkey && !ds.includes(r.dkey)).map((r: Dict) => ({ name: r.name, rows: r.n, used: above.has(r.dkey) }));
}
/** Save the rules of a report as a difference, so rows that came from a file keep their end date and note. */
function setOwn(report: any, dims: any[], rules: any, by: any) {
  const ds = dims.map((name: any) => ({ name, k: key(name) })), many = ds.length > 1;
  tx(() => {
    const want = new Map();
    for (const g of rules) for (const d of many ? ds : [ds[0] || { name: '', k: '' }]) for (const v of (many ? (g.scope || {} as Dict)[d.k] : g.values) || []) {
      const p = principalOf(g); want.set([p, many ? d.k : '', v].join('\n'), { p, d, v });
    }
    let add = 0, del = 0;
    for (const r of q('ownAll', `SELECT id, principal, dkey, value FROM scope WHERE report = ? AND ${LIVE}`).all(report, today())) {
      if (!ds.some((d: Dict) => d.k === r.dkey) && (many || r.dkey !== '')) continue;      // not a rule of this tab
      const k = [r.principal, many ? r.dkey : '', r.value].join('\n');
      if (want.has(k)) want.delete(k);
      else del += q('delId', 'DELETE FROM scope WHERE id = ?').run(r.id).changes;
    }
    for (const { p, d, v } of want.values()) {
      q('delOld', "DELETE FROM scope WHERE principal = ? AND dkey = ? AND value = ? AND report = ? AND source = 'manual'").run(p, d.k, v, report);   // an expired twin
      add += insert({ principal: p, dimension: d.name, value: v, report, source: 'manual', by: mail(by) });
    }
    if (add || del) log(mail(by), 'report', `Rules of report ${report}: ${add} row(s) added, ${del} removed`);
  });
}
function clearOwn(report: any, by: any) { const n = q('clr', 'DELETE FROM scope WHERE report = ?').run(report).changes; if (n) log(mail(by), 'report', `Row-level security switched off on report ${report}: ${n} row(s) removed`); }
/** Rows for one dimension and one principal (an e-mail also gets the rows of its groups; on a report, those for Everyone). */
function hits(report: any, d: string, who: string, alone: boolean) {
  const t = today(), one = q('hit', `SELECT id, value, principal, dimension, dkey, source, until, batch, report FROM scope WHERE report = ? AND dkey = ? AND principal = ? AND ${LIVE}`);
  const out = who ? one.all(report, d, who, t) : [];
  if (report && !alone && who !== '*') out.push(...one.all(report, d, '*', t));
  if (who && !alone) for (const g of q('hitG', `SELECT DISTINCT principal FROM scope WHERE report = ? AND dkey = ? AND principal LIKE 'group:%' AND ${LIVE}`).all(report, d, t)) {
    if (ctx.inGroup(g.principal.slice(6), who)) out.push(...one.all(report, d, g.principal, t));
  }
  return out;
}
/** Everything that gives a person values of one dimension, with the reason: rows on it, and rows on the dimensions above it,
 *  turned into the values below. `report` = also the rows for that report only. `o.any` = a report with ONE dimension: its own
 *  rows from before Dixi kept the name with them count too (they have none). `o.alone` = this principal only, without its groups.
 *  → [{ value ('*' = all; null = a row above with nothing below it), via, source, until, report, from: null | { dimension, value } }] */
function grants(dimension: any, who: string, report?: string, o?: { any?: boolean; alone?: boolean }): ScopeGrant[] {
  const d = key(dimension), e = mail(who), out: ScopeGrant[] = [], alone = !!(o && o.alone);
  if (!DatabaseSync || !d) return out;
  const put = (rows: any, lift: boolean) => { for (const r of rows) {
    const b = { via: r.principal === e ? '' : label(r.principal), source: origin(r), until: r.until, report: r.report, from: lift ? { dimension: r.dimension, value: r.value } : null };
    if (!lift || r.value === '*') { out.push(Object.assign({ value: r.value }, b)); continue; }
    const below = LV.under(d, r.dkey, r.value);
    if (!below.length) out.push(Object.assign({ value: null }, b));
    for (const v of below) out.push(Object.assign({ value: v }, b));
  } };
  const chain = [d, ...LV.up(d)];
  for (const rep of report ? ['', report] : ['']) if (rep || e) chain.forEach((k, i) => put(hits(rep, k, e, alone), i > 0));
  if (report && o && o.any) put(hits(report, '', e, alone), false);
  return out;
}
/** null = every value, otherwise a sorted list (empty = nothing). */
function valuesOf(gs: ScopeGrant[]): Values { const m = new Set<string>(); for (const g of gs) { if (g.value === '*') return null; if (g.value !== null) m.add(g.value); } return [...m].sort(); }
/** Rows of the shared table that reach one person in one dimension (models.js). */
const shared = (dimension: any, email: string) => grants(dimension, email).filter((g) => g.value !== null);
/** A person without any row in this dimension: 'none' = no data (the default) · 'all' = not limited by it, which rls.js only
 *  honours in a report with several dimensions, for a person who has a real row in another of them. */
/** Has this person, or a group of theirs, a row in the dimension (or above it) that no longer counts: ended, or left out by the last
 *  sync because its value was empty? Then «no row = not limited» does not apply: an end date must not open more than it closed. */
function hadRow(dimension: any, who: any) {
  const e = mail(who), ks = [key(dimension), ...LV.up(dimension)], blank = new Set<any>(syncState().blank || []);
  return ks.some((k) => blank.has(`${e}\n${k}`) || q('everP', "SELECT DISTINCT principal FROM scope WHERE dkey = ? AND (principal = ? OR principal LIKE 'group:%')").all(k, e).some((r: Dict) => r.principal === e || ctx.inGroup(r.principal.slice(6), e)));
}
const missing = (dimension: any) => (((meta('dims') || {} as Dict)[key(dimension)] || {} as Dict).missing === 'all' ? 'all' : 'none');
const origin = (r: Dict) => (r.source === 'sync' ? 'sync' : r.batch ? 'file' : 'manual');
/** Every dimension Dixi has heard of: used by a report, by a row, or as a level above or below another. */
const dimNames = () => {
  const m = new Map<string, any>(ctx.dims().map((d: Dict) => [d.key, { key: d.key, name: d.name, reports: d.reports.length, rows: 0, people: 0, values: d.values, partial: d.partial }]));
  const at = (k: any, name: any) => { if (!m.has(k)) m.set(k, { key: k, name, reports: 0, rows: 0, people: 0, values: [] as any[] }); return m.get(k); };
  if (!DatabaseSync) return [...m.values()];
  for (const r of q('dimRows', `SELECT dkey, MIN(dimension) AS name, COUNT(*) AS n, COUNT(DISTINCT principal) AS p, SUM(report = '') AS sn, COUNT(DISTINCT CASE WHEN report = '' THEN principal END) AS sp
    FROM scope WHERE dkey <> '' AND ${LIVE} GROUP BY dkey`).all(today())) Object.assign(at(r.dkey, r.name), { rows: r.n, people: r.p, shared: r.sn, sharedPeople: r.sp });
  for (const [k, x] of Object.entries<any>(meta('levels') || {})) { at(k, x.name); at(x.parent, x.parentName); }
  for (const d of m.values()) {
    const more = LV.known(d.key); d.found = d.values;                       // found = in the data of a report
    if (more.size) d.values = [...new Set<any>(d.values.concat([...more]))].sort();
    d.level = LV.view(d.key); d.missing = missing(d.key);
  }
  return [...m.values()].sort((a, b) => (a.name < b.name ? -1 : 1));
};

// ── typed rows ────────────────────────────────────────────────────────────────
/** One person or group, one or several dimensions at once: { who, report, until, note, dimension, values } or { …, grants: [{ dimension, values }] }. */
function add(b: Dict, by: string) {
  nameDims();
  const p = readWho(b.who), report = b.report ? ctx.reportOf(b.report) : '';
  if (b.report && !report) throw bad(`Report "${String(b.report).slice(0, 60)}" does not exist.`);
  const own = report ? ctx.dimsOf(report) : [];
  if (report && !own.length) throw bad(`Report "${b.report}" does not use row-level security and cannot have its own rows.`);
  const until = readUntil(b.until, p), note = String(b.note || '').trim().slice(0, MAX_NOTE), want: any[] = [];
  for (const g of Array.isArray(b.grants) ? b.grants.slice(0, 20) : [{ dimension: b.dimension, values: b.values }]) {
    const dimension = report && own.length === 1 && !g.dimension ? own[0] : readDim(g.dimension);
    if (report && !reaches(report, dimension)) throw bad(`Report "${b.report}" limits rows by ${own.join(' and ')}, not by ${dimension}.`);
    const values = [...new Set<any>((Array.isArray(g.values) ? g.values : String(g.values || '').split(/[\n,;]/)).map((v: any) => String(v).trim()).filter(Boolean).map(readValue))];
    if (!values.length) { if (b.grants) continue; throw bad('Choose at least one value.'); }
    if (values.length > 200) throw bad('At most 200 values at a time.');
    if (values.includes('*') && values.length > 1) throw bad('"All data" already includes the other values.');
    want.push({ dimension, values });
  }
  if (!want.length) throw bad('Choose at least one value.');
  const n = tx(() => {
    let k = 0;
    for (const { dimension, values } of want) {
      for (const value of values) {
        const existing = q('twin', "SELECT id, until, note FROM scope WHERE principal = ? AND dkey = ? AND value = ? AND report = ? AND source = 'manual'").get(p, key(dimension), value, report);
        if (existing) { q('upd', "UPDATE scope SET until = ?, note = ?, by = ?, at = ?, batch = '' WHERE id = ?").run(until, note || existing.note, mail(by), Date.now(), existing.id); k++; }
        else k += insert({ principal: p, dimension, value, report, source: 'manual', until, note, by: mail(by) });
      }
      log(mail(by), 'add', `${label(p)} may see ${dimension} = ${values.map((v: string) => (v === '*' ? 'all data' : v)).slice(0, 8).join(', ')}${values.length > 8 ? ' …' : ''}${report ? ` on report ${report}` : ''}${until ? ` until ${until}` : ''}`);
    }
    return k;
  });
  ctx.changed(LV.down(want.map((x) => x.dimension)), report);
  return { ok: true, rows: n };
}
/** Does a row on this dimension count for the report: it is one of its dimensions, or above one. */
const reaches = (report: any, dimension: any) => ctx.dimsOf(report).some((d: any) => key(d) === key(dimension) || LV.up(d).includes(key(dimension)));
function remove(ids: any, by: string) {
  const ds = [...new Set((Array.isArray(ids) ? ids : []).map(Number).filter((x) => x > 0))].slice(0, 1000);
  const rows = ds.map((id) => q('byId', 'SELECT * FROM scope WHERE id = ?').get(id)).filter(Boolean);
  if (!rows.length) throw bad('These rows no longer exist. Reload the page.', 404);
  if (rows.some((r) => r.source === 'sync')) throw bad('Rows from the database must be changed at the source. The next sync would restore them.');
  tx(() => {
    for (const r of rows) q('delId', 'DELETE FROM scope WHERE id = ?').run(r.id);
    log(mail(by), 'remove', `${rows.length} row(s) removed: ${rows.slice(0, 5).map((r) => `${label(r.principal)} · ${r.dimension} = ${r.value === '*' ? 'all data' : r.value}`).join('; ')}${rows.length > 5 ? ' …' : ''}`, rows);
  });
  ctx.changed(LV.down([...new Set(rows.map((r) => r.dkey))]));
  return { ok: true, rows: rows.length };
}
/** The filters of the page, as SQL. */
function where(o: Dict) {
  const w = ['1 = 1'], a: any[] = [], t = today();
  if (o.dimension) { w.push('dkey = ?'); a.push(key(o.dimension)); }
  if (o.source === 'sync') w.push("source = 'sync'");
  if (o.source === 'manual') w.push("source = 'manual' AND batch = ''");
  if (o.source === 'file') w.push("source = 'manual' AND batch <> ''");
  if (o.where === 'shared') w.push("report = ''"); else if (o.where === 'report') w.push("report <> ''");
  if (o.state === 'expired') { w.push("until <> '' AND until < ?"); a.push(t); } else if (o.state === 'ending') { w.push("until >= ? AND until <= ?"); a.push(t, new Date(Date.parse(t) + 14 * 86400000).toISOString().slice(0, 10)); } else { w.push(LIVE); a.push(t); }
  const s = same(mail(o.q));
  if (s) {
    const gs = (ctx.groups() || []).filter((g: Dict) => mail(g.ten).includes(s)).slice(0, 50).map((g: Dict) => `group:${g.id}`), like = `%${s.replace(/[\\%_]/g, (c) => '\\' + c)}%`;
    w.push(`(principal LIKE ? ESCAPE '\\' OR LOWER(value) LIKE ? ESCAPE '\\' OR LOWER(note) LIKE ? ESCAPE '\\'${gs.map(() => ' OR principal = ?').join('')})`); a.push(like, like, like, ...gs);
  }
  return { sql: w.join(' AND '), args: a };
}
/** Rows for the page. A value is «unknown» when the data of no report and no list has it: usually a spelling mistake. */
function shape(rows: any[]) {
  const t = today(), values = new Map(dimNames().map((d) => [d.key, d.values.length && !d.partial ? new Set<any>(d.values) : null]));
  return rows.map((r: Dict) => {
    const v = values.get(r.dkey);
    return { id: r.id, who: label(r.principal), group: r.principal.startsWith('group:') || r.principal === '*', dimension: r.dimension || (ctx.dimsOf(r.report)[0] || ''), value: r.value, report: r.report, reportName: r.report ? ctx.reportName(r.report) : '',
      source: origin(r), file: r.file || '', until: r.until, expired: !!r.until && r.until < t, note: r.note, by: r.by, at: r.at, unknown: r.value !== '*' && !!v && !v.has(r.value) };
  });
}
const ROWS = 'SELECT s.*, b.name AS file FROM scope s LEFT JOIN batch b ON b.id = s.batch WHERE';
const pageOf = (o: Dict) => Math.max(0, Math.min(1e6, Math.floor(Number(o.page) || 0)));
function list(o: Dict) {
  nameDims();
  const w = where(o), total = open().prepare(`SELECT COUNT(*) AS n FROM scope WHERE ${w.sql}`).get(...w.args).n, page = pageOf(o);
  return { total, page, size: PAGE, rows: shape(open().prepare(`${ROWS} ${w.sql} ORDER BY s.principal, s.dkey, s.value LIMIT ${o.all ? MAX_SYNC_ROWS * 2 : PAGE} OFFSET ${o.all ? 0 : page * PAGE}`).all(...w.args)) };
}
/** The same table, one line per person or group: what most people ask of it is «what may Ana see». */
const PEOPLE = 50, CHIPS = 12;
const countOf = (state: string): number => { const w = where({ state }); return open().prepare(`SELECT COUNT(DISTINCT principal) AS n FROM scope WHERE ${w.sql}`).get(...w.args).n; };
function people(o: Dict) {
  nameDims();
  const w = where(o), total = open().prepare(`SELECT COUNT(DISTINCT principal) AS n FROM scope WHERE ${w.sql}`).get(...w.args).n, page = pageOf(o);
  const ps = open().prepare(`SELECT principal, COUNT(*) AS n FROM scope WHERE ${w.sql} GROUP BY principal ORDER BY principal LIKE 'group:%' DESC, principal LIMIT ${PEOPLE} OFFSET ${page * PEOPLE}`).all(...w.args);
  return { total, page, size: PEOPLE, people: ps.map((p: Dict) => {
    const ds = new Map(), rows = shape(open().prepare(`${ROWS} s.principal = ? AND ${w.sql} ORDER BY s.report <> '', s.dkey, s.value LIMIT 3000`).all(p.principal, ...w.args));
    for (const r of rows) {
      const k = r.report + '\n' + key(r.dimension);
      if (!ds.has(k)) ds.set(k, { dimension: r.dimension, report: r.report, reportName: r.reportName, values: new Map(), sources: new Set(), ends: [], n: 0, over: 0 });
      const d = ds.get(k), v = d.values; d.sources.add(r.source); d.n++; if (r.until) d.ends.push(r.until); if (r.expired) d.over++;
      if (!v.has(r.value) || r.unknown) v.set(r.value, { value: r.value, unknown: r.unknown });
    }
    const until = rows.map((r: Dict) => r.until).filter(Boolean).sort();
    return { principal: p.principal, who: label(p.principal), group: p.principal.startsWith('group:') || p.principal === '*', rows: p.n,
      access: [...ds.values()].map((d) => { const vs = [...d.values.values()].sort((a, b) => (b.unknown ? 1 : 0) - (a.unknown ? 1 : 0)), star = vs.find((v) => v.value === '*'); return { dimension: d.dimension, report: d.report, reportName: d.reportName, count: vs.length, values: star ? [star] : vs.slice(0, CHIPS), sources: [...d.sources], until: d.ends.sort()[0] || '', untilAll: d.ends.length === d.n, expired: d.over === d.n }; }),
      until: until[0] || '', untilAll: until.length === rows.length, expired: rows.length > 0 && rows.every((r: Dict) => r.expired), sources: [...new Set(rows.map((r: Dict) => r.source))] };
  }) };
}
/** One person or group: every row, what they add up to per dimension, and the result on each report. */
function person(text: string) {
  nameDims();
  const t0 = String(text || '').trim(), p = t0.startsWith('group:') && (ctx.groups() || []).some((g: Dict) => g.id === t0.slice(6)) ? t0 : t0 === '*' ? '*' : readWho(t0), group = p === '*' || p.startsWith('group:');
  const rows = shape(open().prepare(`${ROWS} s.principal = ? ORDER BY s.report <> '', s.dkey, s.value LIMIT 3000`).all(p)), dims: any[] = [];
  for (const d of dimNames()) {
    const gs = grants(d.key, p, '', { alone: group }), vs = valuesOf(gs);
    if (!gs.length && !d.reports) continue;
    const why = new Map();
    for (const g of gs) { const k = [g.via, g.source, g.until, g.from ? `${g.from.dimension} = ${g.from.value}` : ''].join('\n'); const x = why.get(k) || { via: g.via, source: g.source, until: g.until, from: g.from, n: 0 }; if (g.value !== null) x.n++; why.set(k, x); }
    dims.push({ name: d.name, all: vs === null, count: vs ? vs.length : 0, values: (vs || []).slice(0, 60), none: !gs.length, free: !gs.length && d.missing === 'all', parent: d.level ? d.level.parentName : '', why: [...why.values()].slice(0, 20) });
  }
  return { principal: p, who: label(p), group, outsider: outsider(p), dims, rows, reports: group ? [] : ctx.tryAll(p) };
}

// ── a file ────────────────────────────────────────────────────────────────────
const pending = new Map();      // token → { rows, name, by, at }
const HEAD: Dict = { who: ['email', 'who', 'person', 'principal', 'group'], dimension: ['dimension'], value: ['value', 'values'], report: ['report', 'report_id', 'report code'], until: ['valid_to', 'until', 'end date', 'valid to'], note: ['note', 'notes'] };
function checkFile(b: Dict, by: string) {
  nameDims();
  const buf = Buffer.from(String(b.b64 || ''), 'base64'), name = String(b.fileName || 'file').slice(0, 120);
  if (!buf.length) throw bad('The file is empty.');
  let rows;
  try { rows = ctx.datasets.readFile(buf, name); } catch (e) { throw bad(e.message); }
  const h = rows.findIndex((r: Dict) => r.v.some((x: any) => String(x).trim() !== ''));
  if (h < 0) throw bad('The file is empty.');
  const at: Dict = {};
  rows[h].v.forEach((x: any, i: any) => { const k = mail(x).replace(/^\ufeff/, ''); for (const c of Object.keys(HEAD)) if (HEAD[c].includes(k) && at[c] === undefined) at[c] = i; });
  const miss = ['who', 'dimension', 'value'].filter((c) => at[c] === undefined);
  if (miss.length) throw bad(`The first row must contain the columns email, dimension and value. Missing: ${miss.map((c) => HEAD[c][0]).join(', ')}.`);
  const body = rows.slice(h + 1).filter((r: Dict) => r.v.some((x: any) => String(x).trim() !== ''));
  if (!body.length) throw bad('The file has no rows below the header.');
  if (body.length > MAX_FILE_ROWS) throw bad(`At most ${MAX_FILE_ROWS.toLocaleString('en-US')} rows per file.`);
  const ok: any[] = [], errors: any[] = [], seen = new Set<any>(), known = new Map(dimNames().map((d) => [d.key, d]));
  let same = 0, nErr = 0; const newDims = new Set<any>(), unknown = new Set<any>();
  for (const r of body) {
    const o = (c: string) => (at[c] === undefined ? '' : r.v[at[c]]);
    try {
      const principal = readWho(o('who')), until = readUntil(o('until'), principal), value = readValue(o('value')), rep = String(o('report') || '').trim(), report = rep ? ctx.reportOf(rep) : '';
      if (rep && !report) throw bad(`Report "${rep.slice(0, 60)}" does not exist.`);
      const dimension = readDim(o('dimension')), k = [principal, key(dimension), value, report].join('\n');
      if (report && !ctx.dimsOf(report).length) throw bad(`Report "${rep}" does not use row-level security and cannot have its own rows.`);
      if (report && !reaches(report, dimension)) throw bad(`Report "${rep}" limits rows by ${ctx.dimsOf(report).join(' and ')}, not by ${dimension}.`);
      if (seen.has(k) || q('twin2', `SELECT 1 AS x FROM scope WHERE principal = ? AND dkey = ? AND value = ? AND report = ? AND source = 'manual' AND ${LIVE}`).get(principal, key(dimension), value, report, today())) { same++; continue; }
      seen.add(k);
      const d = known.get(key(dimension));
      if (!d || !(d.reports || d.level || LV.known(d.key).size)) newDims.add(dimension); else if (value !== '*' && d.values.length && !d.partial && !d.values.includes(value)) unknown.add(`${dimension} = ${value}`);
      ok.push({ principal, dimension, value, report, until, note: String(o('note') == null ? '' : o('note')).trim().slice(0, MAX_NOTE) });
    } catch (e) { if (!e.user) throw e; nErr++; if (errors.length < 50) errors.push({ row: r.n, message: e.message }); }
  }
  const out: Dict = { name, rows: body.length, add: ok.length, same, errors, errorCount: nErr, newDims: [...newDims].slice(0, 20), unknown: [...unknown].slice(0, 20), unknownCount: unknown.size,
    people: new Set(ok.map((x) => x.principal)).size, sample: ok.slice(0, 8).map((x) => ({ who: label(x.principal), dimension: x.dimension, value: x.value, until: x.until, report: x.report })) };
  for (const [k, v] of pending) if (Date.now() - v.at > 30 * 60000 || pending.size > 20) pending.delete(k);
  if (!nErr && ok.length) { out.token = crypto.randomBytes(16).toString('hex'); pending.set(out.token, { rows: ok, name, by: mail(by), at: Date.now() }); }
  return out;
}
function commitFile(token: any, by: string) {
  const p = pending.get(String(token || ''));
  if (!p || p.by !== mail(by)) throw bad('This check has expired. Choose the file again.', 410);
  pending.delete(String(token));
  const batch = 'f' + crypto.randomBytes(6).toString('hex'), t = today();
  const n = tx(() => {
    let k = 0;
    for (const r of p.rows) {
      q('delDead', "DELETE FROM scope WHERE principal = ? AND dkey = ? AND value = ? AND report = ? AND source = 'manual' AND until <> '' AND until < ?").run(r.principal, key(r.dimension), r.value, r.report, t);
      k += insert(Object.assign({ source: 'manual', batch, by: p.by }, r));
    }
    q('batch', 'INSERT INTO batch (id, name, rows, by, at) VALUES (?, ?, ?, ?, ?)').run(batch, p.name, k, p.by, Date.now());
    log(p.by, 'file', `File "${p.name}": ${k} row(s) added`);
    return k;
  });
  ctx.changed(LV.down([...new Set<any>(p.rows.map((r: Dict) => key(r.dimension)))]));
  return { ok: true, batch, rows: n };
}
function undoFile(id: string, by: string) {
  const b = q('batchGet', 'SELECT * FROM batch WHERE id = ?').get(String(id || ''));
  if (!b || b.undone) throw bad('This file was already undone.', 404);
  const ds = q('batchDims', 'SELECT DISTINCT dkey FROM scope WHERE batch = ?').all(b.id).map((x: Dict) => x.dkey);
  const n = tx(() => {
    const k = q('batchDel', 'DELETE FROM scope WHERE batch = ?').run(b.id).changes;
    q('batchUndo', 'UPDATE batch SET undone = ? WHERE id = ?').run(Date.now(), b.id);
    log(mail(by), 'undo', `File "${b.name}" undone: ${k} row(s) removed`);
    return k;
  });
  ctx.changed(LV.down(ds));
  return { ok: true, rows: n };
}

// ── the customer's database ───────────────────────────────────────────────────
const syncState = () => Object.assign({ enabled: false, connection: '', sql: '', time: '06:00', last: null, held: null, error: null, running: false, tried: '', tries: 0 }, meta('sync') || {});
function readSync(b: Dict) {
  const connection = String(b.connection || ''), sql = String(b.sql || '').trim().replace(/;\s*$/, ''), time = String(b.time || '').trim();
  if (!connection || !ctx.connectors.has(connection)) throw bad('Select a connection.');
  if (!ctx.connectors.isSql(connection)) throw bad('This connection does not support SQL. Use a database connection or upload a file.');
  if (!/^(select|with)\b/i.test(sql.replace(/^(\s|--[^\n]*\n|\/\*[\s\S]*?\*\/)+/, ''))) throw bad('Enter one SELECT statement that returns the columns email, dimension and value.');
  try { ctx.lint(sql, ctx.connectors.typeOf(connection)); } catch (e) { throw bad(e.message.replace(/^("\w+" is not allowed)[\s\S]*/, '$1. Only read queries are supported.')); }
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw bad('The time must use the format HH:MM, e.g. 06:00.');
  return { enabled: b.enabled !== false, connection, sql, time };
}
/** Run the query in the child process that runs every report query, with its answer in a private folder deleted right after. */
async function ask(connection: string, sql: string) {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'dixi-scope-'));
  try {
    fs.chmodSync(out, 0o700);
    const env = Object.assign(ctx.childEnv({}, 700), await ctx.connectors.envFor(connection), { OUT_DIR: out, DIXI_QUERY: JSON.stringify({ label: 'scope', sql }) });
    await children.run(ctx.connectors.workMb(connection), () => new Promise<void>((ok, fail) => {
      const p = spawn(process.execPath, ['--import', urlModule.pathToFileURL(path.join(ctx.ROOT, 'preload.mjs')).href, path.join(ctx.ROOT, 'datasources', 'dixi-query.mjs')], { cwd: ctx.ROOT, env, stdio: ['ignore', 'ignore', 'pipe'] });
      let err = ''; const t = setTimeout(() => { p.kill('SIGKILL'); fail(bad('The database did not answer within 5 minutes.')); }, 300000);
      p.stderr.on('data', (d) => { err = (err + d).slice(-2000); });
      p.on('error', (e) => { clearTimeout(t); fail(e); });
      p.on('close', (c) => { clearTimeout(t); if (c === 0) ok(); else fail(bad((/ERROR: ([\s\S]*)/.exec(err) || [0, err || 'The query ended without a result.'])[1].trim().slice(0, 400))); });
    }));
    const rows = JSON.parse(fs.readFileSync(path.join(out, 'scope.json'), 'utf8')).rows || [];
    if (rows.length > MAX_SYNC_ROWS) throw bad(`The query returns ${rows.length.toLocaleString('en-US')} rows; at most ${MAX_SYNC_ROWS.toLocaleString('en-US')} are allowed.`);
    return rows;
  } finally { fs.rmSync(out, { recursive: true, force: true }); }
}
/** Raw rows → checked rows. Rows with a mistake are left out and counted. A person whose value is empty is remembered (`blank`), so
 *  that leaving the row out never reads as «this person is not limited» (hadRow). */
function clean(raw: any) {
  if (!raw.length) return { rows: [] as any[], skipped: 0, why: [] as any[] };
  const names = Object.keys(raw[0]), col = (n: string) => names.find((x) => mail(x) === n), c: Dict = { who: col('email'), dimension: col('dimension'), value: col('value') };
  const miss = Object.keys(c).filter((k) => !c[k]).map((k) => (k === 'who' ? 'email' : k));
  if (miss.length) throw bad(`The query must return the columns email, dimension and value. Missing: ${miss.join(', ')}.`);
  const rows = new Map(), why = new Map(), blank = new Set<any>(); let skipped = 0;
  for (const r of raw) {
    try {
      const principal = mail(r[c.who]);
      if (!EMAIL.test(principal)) throw bad(principal ? 'not an email address' : 'no email address');
      const dimension = String(r[c.dimension] == null ? '' : r[c.dimension]).trim(), value = same(r[c.value] == null ? '' : r[c.value]).trim();
      if (!DIM.test(dimension)) throw bad('no dimension');
      if (!value || value.length > MAX_VALUE) { if (blank.size < 20000) blank.add(`${principal}\n${key(dimension)}`); throw bad('no value'); }
      rows.set([principal, key(dimension), value].join('\n'), { principal, dimension, value });
    } catch (e) { if (!e.user) throw e; skipped++; why.set(e.message, (why.get(e.message) || 0) + 1); }
  }
  return { rows: [...rows.values()], skipped, why: [...why].map(([m, n]) => `${n} × ${m}`), blank: [...blank] };
}
function diff(rows: any[]) {
  const existing = new Map<string, any>(q('syncAll', "SELECT id, principal, dkey, value FROM scope WHERE source = 'sync'").all().map((r: Dict) => [[r.principal, r.dkey, r.value].join('\n'), r]));
  const add = rows.filter((r: Dict) => !existing.delete([r.principal, key(r.dimension), r.value].join('\n')));
  return { add, del: [...existing.values()] };
}
/** Why this answer should not be applied without a look, or ''. */
function suspicious(now: number, before: number) {
  if (!now) return 'The query returned no usable rows.';
  if (before >= 4 && now < before * 0.5) return `The query returned ${now.toLocaleString('en-US')} rows, fewer than half of the ${before.toLocaleString('en-US')} rows of the last sync.`;
  if (before >= 10 && now > before * 3) return `The query returned ${now.toLocaleString('en-US')} rows, more than three times the ${before.toLocaleString('en-US')} rows of the last sync.`;
  return '';
}
let running = false;
async function sync(by: string, force?: any) {
  if (running) throw bad('A sync is already running.', 409);
  running = true;
  const s = syncState(), t0 = Date.now();
  meta('sync', Object.assign(s, { running: true }));
  const save = (o: any) => meta('sync', Object.assign(syncState(), { running: false }, o));
  try {
    const { rows, skipped, why, blank } = clean(await ask(s.connection, s.sql));
    const before = q('syncN', "SELECT COUNT(*) AS n FROM scope WHERE source = 'sync'").get().n, odd = suspicious(rows.length, before);
    if (odd && !(force && rows.length)) {
      const d = diff(rows);
      const held = { at: t0, why: odd, rows: rows.length, before, add: d.add.length, del: d.del.length, skipped };
      save({ held, error: null });
      log(by, 'sync_held', `Sync held for review, no changes applied. ${odd}`);
      return { ok: false, held };
    }
    const d = diff(rows), batch = 's' + t0.toString(36);
    tx(() => {
      for (const r of d.del) q('delId', 'DELETE FROM scope WHERE id = ?').run(r.id);
      for (const r of d.add) insert(Object.assign({ source: 'sync', batch, by: 'sync', at: t0 }, r));
      const who = [...new Set(d.add.concat(d.del).map((r: Dict) => r.principal))];
      log(by, 'sync', `Sync: ${rows.length} rows, ${d.add.length} added, ${d.del.length} removed${skipped ? `, ${skipped} skipped` : ''}`, who.length ? { people: who.slice(0, 2000) } : null);
    });
    const last = { at: t0, ms: Date.now() - t0, rows: rows.length, people: new Set(rows.map((r) => r.principal)).size, add: d.add.length, del: d.del.length, skipped, why };
    save({ last, held: null, error: null, blank });
    if (d.add.length || d.del.length) ctx.changed(LV.down([...new Set(d.add.map((r: Dict) => key(r.dimension)).concat(d.del.map((r) => r.dkey)))]));
    return { ok: true, last };
  } catch (e) {
    save({ error: { at: t0, message: String(e.message || e).slice(0, 400) } });
    log(by, 'sync_error', `Sync failed, no changes applied: ${e.message}`);
    throw e;
  } finally { running = false; }
}
/** Once a day at the chosen time; a run missed while Dixi was off is made up for at the next minute. A database that does not
 *  answer is asked again after half an hour, three times at most. */
async function tick(now?: any) {
  nameDims();
  await LV.tick(now);                 // the lists first: the table is read with them
  const s = syncState(), x = TZ.text(now || Date.now()), day = x.slice(0, 10), hm = x.slice(11, 16);
  if (!s.enabled || !s.connection || running || hm < s.time) return false;
  const again = s.tried === day && s.error && s.tries > 0 && s.tries < 4 && (now || Date.now()) - s.error.at >= 1800000;
  if (s.tried === day && !again) return false;
  meta('sync', Object.assign(s, { tried: day, tries: again ? s.tries + 1 : 1 }));
  try { await sync('system'); } catch (e) { /* kept in the state, shown on the page and on Health */ }
  return true;
}
/** For the Health page (and its Telegram alerts). */
function issues() {
  if (!DatabaseSync || !ctx) return [];
  const s = syncState(), out: any[] = [];
  const push = (k: string, title: string, detail: string, at: any) => out.push({ key: `scopes:${k}`, sev: 'warn', kind: 'scopes', title, detail, at, action: 'none' });
  for (const i of LV.issues()) push(i.k, i.title, i.detail, i.at);
  if (!s.enabled) return out;
  if (s.error) push('error', 'Row-level security: sync failed', `${s.error.message} Access from the last successful sync remains in force.`, s.error.at);
  else if (s.held) push('held', 'Row-level security: sync requires review', `${s.held.why} No changes were applied.`, s.held.at);
  else if (s.last && Date.now() - s.last.at > 3 * 86400000) push('old', 'Row-level security: no sync for more than 3 days', 'Users who changed position or left retain their previous access.', s.last.at);
  return out;
}

// ── HTTP (admins) ─────────────────────────────────────────────────────────────
/** The levels of a dimension changed: people who were limited through the old upper dimension now have no row in this one. They must
 *  not become «not limited»: the choice goes back to «sees no data» until an admin makes it again. */
function closeFree(keys: any[], by: any) {
  const m = meta('dims') || {}, ks = keys.filter((k: string | number) => m[k]); if (!ks.length) return;
  for (const k of ks) delete m[k];
  meta('dims', m);
  log(by, 'dimension', `${ks.join(', ')}: the levels changed, so a person without a row sees no data again`);
}
/** What a dimension means for a person without a row in it. */
function setMissing(b: Dict, by: string) {
  const d = dimNames().find((x) => x.key === key(b.dimension));
  if (!d) throw bad('This dimension does not exist.', 404);
  if (!['none', 'all'].includes(b.missing)) throw bad('Choose what a person without a row sees.');
  const m = meta('dims') || {};
  if (b.missing === 'all') m[d.key] = { missing: 'all' }; else delete m[d.key];
  meta('dims', m);
  log(mail(by), 'dimension', b.missing === 'all' ? `${d.name}: a person without a row is not limited by it, in reports with several dimensions` : `${d.name}: a person without a row sees no data`);
  ctx.changed([d.key]);
  return { ok: true };
}
/** Dimensions with what an admin needs to look at: values in a report that nobody was given, values given that exist nowhere. */
function dimsForPage() {
  return dimNames().map((d) => {
    const given = new Map<string, any>(q('dimVals', `SELECT value, COUNT(DISTINCT principal) AS n FROM scope WHERE dkey = ? AND ${LIVE} GROUP BY value`).all(d.key, today()).map((r: Dict) => [r.value, r.n])), has = new Set<any>(d.values), above = LV.up(d.key);
    const odd = d.values.length && !d.partial ? [...given.keys()].filter((v) => v !== '*' && !has.has(v)) : [], listed = d.level ? LV.known(d.key) : null;
    return { key: d.key, name: d.name, reports: d.reports, rows: d.rows, people: d.people, partial: !!d.partial, level: d.level, missing: d.missing, above, count: d.values.length, values: d.values.slice(0, 500),
      odd: odd.slice(0, 20), oddCount: odd.length, unlisted: listed ? d.found.filter((v: any) => !listed.has(v)).slice(0, 20) : [], free: above.length ? [] : (d.found || []).filter((v: any) => !given.has(v)).slice(0, 20) };
  });
}
/** Changes of the table, for Access → History (cockpit-core/access-log.ts). */
function history() {
  if (!DatabaseSync || !ctx) return [];
  return q('logAll', 'SELECT at, actor, summary FROM log ORDER BY id DESC LIMIT 5000').all().map((r: Dict) => ({ at: r.at, by: r.actor, kind: 'row', text: r.summary }));
}
const COLS = ['email', 'dimension', 'value', 'report', 'valid_to', 'note'];
function api(req: Req, res: Res, url: URL, user: User) {
  const p = url.pathname;
  if (p === '/_scopes.client.js' && req.method === 'GET') {
    res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-cache' });
    res.end(fs.readFileSync(path.join(__dirname, 'scopes.client.js')));
    return true;
  }
  if (p !== '/_scopes' && !p.startsWith('/_scopes/')) return false;
  const json = jsonTo(res);
  const fail = (e: Dict) => { if (!e.user) console.log(`[scopes] ${p}: ${e.stack || e}`); json(e.user ? e.code : 500, { error: e.user ? e.message : 'An unexpected error occurred. See the server log for details.' }); };
  if (!ctx.isAdmin(user)) { json(403, { error: 'Only admins can open this page.' }); return true; }
  const part = p.slice('/_scopes'.length), email = mail(user.email);
  if (req.method === 'GET') {
    try {
      const g = (k: string) => url.searchParams.get(k) || '';
      if (part === '') {
        const out = list({ q: g('q'), dimension: g('dimension'), source: g('source'), where: g('where'), state: g('state'), page: g('page') });
        if (g('full')) Object.assign(out, { dims: dimsForPage(), groups: (ctx.groups() || []).map((x: Dict) => x.ten || x.id), sync: Object.assign(syncState(), { running }),
          files: q('files', 'SELECT * FROM batch ORDER BY at DESC LIMIT 30').all(), all: open().prepare('SELECT COUNT(*) AS n FROM scope').get().n,
          reports: ctx.reportList(), connections: ctx.connectors.listFor(user).filter((c: Dict) => ctx.connectors.isSql(c.id)).map((c: Dict) => ({ id: c.id, name: c.name || c.id, type: c.type })) });
        json(200, out);
      } else if (part === '/people') {
        const out = people({ q: g('q'), dimension: g('dimension'), source: g('source'), where: g('where'), state: g('state'), page: g('page') });
        if (g('full')) Object.assign(out, { dims: dimsForPage(), groups: (ctx.groups() || []).map((x: Dict) => x.ten || x.id), sync: Object.assign(syncState(), { running }),
          files: q('files', 'SELECT * FROM batch ORDER BY at DESC LIMIT 30').all(), all: open().prepare('SELECT COUNT(*) AS n FROM scope').get().n, counts: { ending: countOf('ending'), expired: countOf('expired') },
          reports: ctx.reportList(), connections: ctx.connectors.listFor(user).filter((c: Dict) => ctx.connectors.isSql(c.id)).map((c: Dict) => ({ id: c.id, name: c.name || c.id, type: c.type })) });
        json(200, out);
      } else if (part === '/person') json(200, person(g('who')));
      else if (part === '/level') {
        const d = LV.get(g('dimension')); if (!d) throw bad('This dimension does not belong to another one.', 404);
        json(200, { name: d.name, parentName: d.parentName, rows: LV.rows(g('dimension'), 2000) });
      } else if (part === '/level/export') {
        const d = LV.get(g('dimension')); if (!d) throw bad('This dimension does not belong to another one.', 404);
        const buf = ctx.xlsx([{ name: 'List', columns: [d.name, d.parentName], rows: LV.rows(g('dimension')).map((r: Dict) => [r.value, r.pvalue]) }]);
        res.writeHead(200, { 'content-type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'content-disposition': `attachment; filename="${key(d.name).replace(/[^a-z0-9]+/g, '-')}-list.xlsx"`, 'content-length': buf.length, 'cache-control': 'no-store' });
        res.end(buf);
      }
      else if (part === '/template' || part === '/export') {
        const dim1 = (dimNames()[0] || { name: 'region' }).name;
        const rows = part === '/export' ? list({ all: true }).rows.map((r: Dict) => [r.group ? `group:${r.who}` : r.who, r.dimension, r.value, r.report, r.until, r.note, r.source])
          : [['ana@example.com', dim1, 'North', '', '', 'Example, delete this row'], ['group:Finance', dim1, '*', '', '', 'Example: * means all data']];
        const buf = ctx.xlsx([{ name: 'Row-level security', columns: part === '/export' ? COLS.concat(['source']) : COLS, rows }]);
        if (part === '/export') log(email, 'export', `Table downloaded (${rows.length} rows)`);
        res.writeHead(200, { 'content-type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'content-disposition': `attachment; filename="data-scopes${part === '/export' ? '-' + today() : '-template'}.xlsx"`, 'content-length': buf.length, 'cache-control': 'no-store' });
        res.end(buf);
      } else json(404, { error: 'Not found.' });
    } catch (e) { fail(e); }
    return true;
  }
  if (req.method !== 'POST') { json(405, { error: 'Method not allowed.' }); return true; }
  if (!/^application\/json/i.test(req.headers['content-type'] || '')) { json(415, { error: 'JSON only.' }); return true; }
  readBody(req, part === '/file/check' || part === '/level/check' ? 12e6 : 300000).then(async (b) => {
    if (!b) throw bad('The request is too large or not valid.', 413);
    if (part === '/add') return json(200, add(b, email));
    if (part === '/remove') return json(200, remove(b.ids, email));
    if (part === '/file/check') return json(200, checkFile(b, email));
    if (part === '/file/commit') return json(200, commitFile(b.token, email));
    if (part === '/file/undo') return json(200, undoFile(b.id, email));
    if (part === '/level/check') return json(200, LV.checkList(b, email));
    if (part === '/level/commit') return json(200, LV.commit(b.token, email));
    if (part === '/level/clear') return json(200, LV.clear(b, email));
    if (part === '/level/test') return json(200, await LV.test(b));
    if (part === '/level/save') return json(200, LV.saveSync(b, email));
    if (part === '/level/run') return json(200, await LV.run(b.dimension, email, b.force === true));
    if (part === '/dimension') return json(200, setMissing(b, email));
    if (part === '/sync/test') {
      const s = readSync(b), c = clean(await ask(s.connection, s.sql)), d = diff(c.rows);
      return json(200, { rows: c.rows.length, people: new Set(c.rows.map((r) => r.principal)).size, skipped: c.skipped, why: c.why, add: d.add.length, del: d.del.length, sample: c.rows.slice(0, 8),
        dims: [...new Set(c.rows.map((r) => r.dimension))].slice(0, 20) });
    }
    if (part === '/sync/save') {
      const s = readSync(b), existing = syncState(), changed = s.sql !== existing.sql || s.connection !== existing.connection;
      // Saved after today's time: the first run is tomorrow (there is a «Sync now» button for right away).
      const x = TZ.text(Date.now());
      meta('sync', Object.assign(existing, s, changed ? { held: null, error: null } : {}, { tried: x.slice(11, 16) >= s.time ? x.slice(0, 10) : '', tries: 0 }));
      log(email, 'sync_set', s.enabled ? `Sync set: ${s.connection}, daily at ${s.time}${changed ? ', new query' : ''}` : 'Sync switched off');
      return json(200, { ok: true });
    }
    if (part === '/sync/off') {
      meta('sync', Object.assign(syncState(), { enabled: false, held: null, error: null }));
      let n = 0;
      if (b.remove === true) {
        const ds = q('syncDims', "SELECT DISTINCT dkey FROM scope WHERE source = 'sync'").all().map((x: Dict) => x.dkey);
        n = q('syncDel', "DELETE FROM scope WHERE source = 'sync'").run().changes;
        ctx.changed(LV.down(ds));
      }
      log(email, 'sync_set', `Sync switched off${b.remove === true ? `, ${n} row(s) from the database removed` : ', its rows are retained'}`);
      return json(200, { ok: true, rows: n });
    }
    if (part === '/sync/run') {
      if (!syncState().connection) throw bad('Configure the sync first.');
      return json(200, await sync(email, b.force === true));
    }
    json(404, { error: 'Not found.' });
  }).catch(fail);
  return true;
}

export = { init, api, own, ownCount, ownCounts, beyond, setOwn, clearOwn, grants, valuesOf, shared, missing, hadRow, dimNames, issues, tick, sync, history, up: (d: any) => LV.up(d), _suspicious: suspicious };
