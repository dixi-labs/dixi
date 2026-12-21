// explore.js — Explore data: browse schema → table of a connection and check the data yourself (filter, group, sum,
// count, look at the rows), without AI. Design: the Explore design notes.
//
// WHAT a person can see is decided at the SOURCE: Dixi queries with the connection's own account (a team's service
// account, or the account that signed in), so Databricks / BigQuery / Postgres… list only the schemas and tables that
// account was granted. WHO may query through a connection is decided by Dixi (connectors.coTheDung: owner, admins, and
// the people / groups the connection is shared with).
//
// No free SQL: every query is built here from a structured request. Table and column names must come from the
// source's own catalogue (checked against it), values are written as escaped literals, and every query has a LIMIT.
// Guards: 60 s per query, 2 at a time and 30 a minute per person, results cached 10 minutes, every query logged.
'use strict';
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { pathToFileURL } = require('url');

let ctx = null;            // { DATA, ROOT, childEnv, isAdmin, isGuest, connectors, canEdit, reports, fileFor, datasets }
const TIMEOUT_MS = 60_000;
const MAX_GROUPS = 2000;   // aggregated rows shown
const MAX_ROWS = 1000;     // raw rows shown («look at the rows»)
const CACHE_MS = 10 * 60_000;
const PER_MIN = 30, AT_ONCE = 2;

function init(c) { ctx = c; }
const mail = (x) => String(x || '').trim().toLowerCase();

// ── dialects: query/sql.js (shared with Models) ──────────────────────────────────────────────────────
const Q = require('./query/sql.js');
const { qId, qStr, bucket, limit, tach, bangDu, kieuCot, dieuKien } = Q;

// Schema names: «catalog.schema» for Databricks (Unity Catalog), dataset for BigQuery, «main» for Data entry tables.
function sqlSchemas(t, k) {
  if (t === 'dixi') return "SELECT 'main' AS name";
  if (t === 'databricks') return `SELECT DISTINCT table_catalog || '.' || table_schema AS name FROM system.information_schema.tables WHERE table_schema <> 'information_schema'${k.catalog ? ` AND table_catalog = ${qStr(t, k.catalog)}` : ''} ORDER BY 1`;
  if (t === 'bigquery') return `SELECT schema_name AS name FROM \`region-${String(k.location || 'US').toLowerCase().replace(/[^a-z0-9-]/g, '')}\`.INFORMATION_SCHEMA.SCHEMATA ORDER BY 1`;
  if (t === 'sqlserver') return "SELECT DISTINCT TABLE_SCHEMA AS name FROM INFORMATION_SCHEMA.TABLES ORDER BY 1";
  const bo = t === 'mysql' ? "('mysql','information_schema','performance_schema','sys')" : t === 'snowflake' ? "('INFORMATION_SCHEMA')" : "('pg_catalog','information_schema')";
  return `SELECT DISTINCT table_schema AS name FROM information_schema.tables WHERE table_schema NOT IN ${bo} ORDER BY 1`;
}
function sqlTables(t, k, sch) {
  if (t === 'dixi') return "SELECT name, type FROM sqlite_master WHERE type IN ('table','view') AND name NOT LIKE 'sqlite_%' AND substr(name, 1, 5) <> '_dixi' ORDER BY 1";
  if (t === 'databricks') { const [cat, s] = tach(sch); return `SELECT table_name, table_type FROM system.information_schema.tables WHERE table_catalog = ${qStr(t, cat)} AND table_schema = ${qStr(t, s)} ORDER BY 1`; }
  if (t === 'bigquery') return `SELECT table_name, table_type FROM ${qId(t, k.projectId)}.${qId(t, sch)}.INFORMATION_SCHEMA.TABLES ORDER BY 1`;
  if (t === 'sqlserver') return `SELECT TABLE_NAME, TABLE_TYPE FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = ${qStr(t, sch)} ORDER BY 1`;
  return `SELECT table_name, table_type FROM information_schema.tables WHERE table_schema = ${qStr(t, sch)} ORDER BY 1`;
}
function sqlColumns(t, k, sch, tbl) {
  if (t === 'dixi') return `SELECT name, type FROM pragma_table_info(${qStr(t, tbl)})`;
  if (t === 'databricks') { const [cat, s] = tach(sch); return `SELECT column_name, data_type FROM system.information_schema.columns WHERE table_catalog = ${qStr(t, cat)} AND table_schema = ${qStr(t, s)} AND table_name = ${qStr(t, tbl)} ORDER BY ordinal_position`; }
  if (t === 'bigquery') return `SELECT column_name, data_type FROM ${qId(t, k.projectId)}.${qId(t, sch)}.INFORMATION_SCHEMA.COLUMNS WHERE table_name = ${qStr(t, tbl)} ORDER BY ordinal_position`;
  if (t === 'sqlserver') return `SELECT COLUMN_NAME, DATA_TYPE FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = ${qStr(t, sch)} AND TABLE_NAME = ${qStr(t, tbl)} ORDER BY ORDINAL_POSITION`;
  return `SELECT column_name, data_type FROM information_schema.columns WHERE table_schema = ${qStr(t, sch)} AND table_name = ${qStr(t, tbl)} ORDER BY ordinal_position`;
}

// ── a REPORT's own data as a source (15.12.2026) ───────────────────────────────────────────────────────
// «report:<id>»: the datasets embedded in the file this person may open (row-level security included — a scoped
// viewer's file only holds their rows), loaded into an in-memory SQLite and queried with the same builder.
// Who: people who can edit the report (owners, editors, admins). Numbers then match the report on screen exactly,
// and comparing them with the source table (Reconcile) checks a report built by AI.
const laBaoCao = (id) => /^report:[a-z0-9-]+$/.test(String(id || ''));
const bcId = (id) => String(id).slice(7);
const khoBc = new Map();   // file → { mtime, at, db, bang: { name → cols } }
async function moBaoCao(user, id) {
  const f = await ctx.fileFor(user, bcId(id), '');
  if (!f) throw new Error('No report file is available for your account.');
  const st = fs.statSync(f);
  const cu = khoBc.get(f);
  if (cu && cu.mtime === st.mtimeMs) { cu.at = Date.now(); return cu; }
  const ds = ctx.datasets(f);
  if (!ds.length) throw new Error('This report contains no embedded data. It was uploaded as a finished file.');
  const { DatabaseSync } = require('node:sqlite');
  const db = new DatabaseSync(':memory:');
  const bang = {};
  for (const d of ds) {
    const ten = String(d.name).replace(/[^A-Za-z0-9_\- ]/g, '_').slice(0, 60) || 'data';
    const mau = d.rows.slice(0, 500);
    const cols = d.columns.map((c, i) => {
      const vs = mau.map((r) => r[i]).filter((v) => v !== null && v !== undefined && v !== '');
      const type = vs.length && vs.every((v) => typeof v === 'number') ? 'number'
        : vs.length && vs.every((v) => /^\d{4}-\d{2}(-\d{2})?/.test(String(v))) ? 'date' : 'string';
      return { name: String(c), type, source: type };
    });
    db.exec(`CREATE TABLE ${qId('dixi', ten)} (${cols.map((c) => `${qId('dixi', c.name)} ${c.type === 'number' ? 'REAL' : 'TEXT'}`).join(', ')})`);
    const ins = db.prepare(`INSERT INTO ${qId('dixi', ten)} VALUES (${cols.map(() => '?').join(', ')})`);
    db.exec('BEGIN');
    for (const r of d.rows) ins.run(...cols.map((c, i) => { const v = r[i]; return v === undefined ? null : typeof v === 'object' && v !== null ? JSON.stringify(v) : typeof v === 'boolean' ? (v ? 1 : 0) : v; }));
    db.exec('COMMIT');
    bang[ten] = cols;
  }
  const muc = { mtime: st.mtimeMs, at: Date.now(), db, bang };
  khoBc.set(f, muc);
  for (const [k, v] of khoBc) if (khoBc.size > 4 || Date.now() - v.at > CACHE_MS) { try { v.db.close(); } catch (e) { /* ignore */ } khoBc.delete(k); }
  return muc;
}
function chayBaoCao(m, sql, max) {
  const rows = m.db.prepare(sql).all();
  return { ok: true, rows: rows.slice(0, max + 1), truncated: rows.length > max };
}

// ── running a query in the child process ─────────────────────────────────────────────────────────
async function chay(id, sql, maxRows) {
  const env = Object.assign(ctx.childEnv({}, 512), await ctx.connectors.envFor(id),
    { DIXI_QUERY: JSON.stringify({ sql, timeoutMs: TIMEOUT_MS, maxRows }) });
  return new Promise((resolve) => {
    const p = spawn(process.execPath, ['--import', pathToFileURL(path.join(ctx.ROOT, 'preload.mjs')).href, path.join(ctx.ROOT, 'dixi-query.mjs'), '--explore'],
      { cwd: ctx.ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', err = '';
    const han = setTimeout(() => p.kill('SIGKILL'), TIMEOUT_MS + 10_000);
    p.stdout.on('data', (d) => { out += d; if (out.length > 30e6) p.kill('SIGKILL'); });
    p.stderr.on('data', (d) => { err += d; if (err.length > 2e4) err = err.slice(-2e4); });
    p.on('close', () => {
      clearTimeout(han);
      const dong = out.trim().split('\n').reverse().find((l) => l.startsWith('{'));
      try { resolve(JSON.parse(dong)); } catch (e) { resolve({ ok: false, error: (err || 'The query ended without a result. It may have exceeded the 60-second limit.').slice(-500) }); }
    });
  });
}
/** Rows as arrays of their values (catalogue queries: the column NAME differs per engine, the order does not). */
const giaTri = (kq) => (kq.rows || []).map((r) => Object.values(r));

// ── cache, rate limit, log ──────────────────────────────────────────────────────────────────────
const cache = new Map();   // key → { at, val }
function tuCache(key) { const c = cache.get(key); if (c && Date.now() - c.at < CACHE_MS) return c.val; cache.delete(key); return null; }
function vaoCache(key, val) { if (cache.size > 500) cache.delete(cache.keys().next().value); cache.set(key, { at: Date.now(), val }); }
const dangChay = new Map(), luot = new Map();   // email → running count / timestamps in the last minute
function xinLuot(e) {
  const ts = (luot.get(e) || []).filter((t) => Date.now() - t < 60_000);
  if (ts.length >= PER_MIN) return 'Query limit reached (30 per minute). Try again in one minute.';
  if ((dangChay.get(e) || 0) >= AT_ONCE) return 'Two of your queries are already running. Wait until one is complete.';
  ts.push(Date.now()); luot.set(e, ts); dangChay.set(e, (dangChay.get(e) || 0) + 1);
  return '';
}
function traLuot(e) { dangChay.set(e, Math.max(0, (dangChay.get(e) || 1) - 1)); }
function ghiNhatKy(o) {
  try { fs.appendFileSync(path.join(ctx.DATA, 'explore-log.jsonl'), JSON.stringify(Object.assign({ at: new Date().toISOString() }, o)) + '\n', { mode: 0o600 }); }
  catch (e) { /* logging is best effort */ }
}

// ── catalogue (checked, cached) ─────────────────────────────────────────────────────────────────
async function catalog(id, kind, sch, tbl, email) {
  const t = ctx.connectors.loai(id), k = ctx.connectors.cauHinh(id);
  const key = JSON.stringify([id, kind, sch || '', tbl || '', email]);
  // Data entry tables appear and change from inside Dixi: read their catalogue fresh (it is a local file, cheap).
  const c = t === 'dixi' ? null : tuCache(key);
  if (c) return c;
  const sql = kind === 'schemas' ? sqlSchemas(t, k) : kind === 'tables' ? sqlTables(t, k, sch) : sqlColumns(t, k, sch, tbl);
  const kq = await chay(id, sql, 5000);
  if (!kq.ok) throw new Error(kq.error || 'No response from the source.');
  const v = giaTri(kq);
  const ra = kind === 'schemas' ? v.map((r) => String(r[0]))
    : kind === 'tables' ? v.map((r) => ({ name: String(r[0]), type: /view/i.test(String(r[1] || '')) ? 'view' : 'table' }))
      : v.map((r) => ({ name: String(r[0]), type: kieuCot(t === 'dixi' ? r[1] || 'text' : r[1]), source: String(r[1] || '') }));
  // Data entry stores dates as text: call a text column a date when its values look like dates.
  if (kind === 'columns' && t === 'dixi' && ra.some((c) => c.type === 'string')) {
    const mau = await chay(id, `SELECT * FROM ${qId(t, tbl)} LIMIT 50`, 50);
    if (mau.ok) ra.forEach((c) => {
      if (c.type !== 'string') return;
      const vs = (mau.rows || []).map((r) => r[c.name]).filter((v) => v !== null && v !== '');
      if (vs.length && vs.every((v) => /^\d{4}-\d{2}-\d{2}/.test(String(v)))) c.type = 'date';
    });
  }
  vaoCache(key, ra);
  return ra;
}
/** Check schema / table / columns against the source's own catalogue: nothing typed by a person reaches the SQL. */
async function kiemBang(id, sch, tbl, email) {
  const ss = await catalog(id, 'schemas', '', '', email);
  if (!ss.includes(sch)) throw new Error('Schema not found or not accessible.');
  const ts = await catalog(id, 'tables', sch, '', email);
  if (!ts.some((x) => x.name === tbl)) throw new Error('Table not found or not accessible.');
  return catalog(id, 'columns', sch, tbl, email);
}

// ── query builder ───────────────────────────────────────────────────────────────────────────────
const HAM = { sum: 'SUM', avg: 'AVG', min: 'MIN', max: 'MAX', count: 'COUNT', distinct: 'COUNT' };
/** Build the SQL of one Explore request. cols = the table's checked columns. */
function dung(t, k, b, cols) {
  const theo = new Map(cols.map((c) => [c.name, c]));
  const cot = (n) => { const c = theo.get(String(n)); if (!c) throw new Error(`Column "${String(n).slice(0, 60)}" not found.`); return c; };
  const from = bangDu(t, k, b.schema, b.table);
  const where = (Array.isArray(b.filters) ? b.filters : []).slice(0, 30).map((f) => dieuKien(t, f, cot(f.col))).filter(Boolean);
  const W = where.length ? ` WHERE ${where.join(' AND ')}` : '';
  if (b.mode === 'rows') {
    const chon = (Array.isArray(b.columns) && b.columns.length ? b.columns.map(cot) : cols).slice(0, 60);
    return { sql: limit(t, `SELECT ${chon.map((c) => qId(t, c.name)).join(', ')} FROM ${from}${W}`, MAX_ROWS + 1), max: MAX_ROWS };
  }
  if (b.mode === 'profile') {
    const c = cot(b.col), q = qId(t, c.name);
    return {
      sql: `SELECT COUNT(*) AS n, COUNT(${q}) AS filled, COUNT(DISTINCT ${q}) AS distinct_n, MIN(${q}) AS min_v, MAX(${q}) AS max_v FROM ${from}${W}`,
      top: limit(t, `SELECT ${q} AS v, COUNT(*) AS n FROM ${from}${W} GROUP BY ${q} ORDER BY 2 DESC`, 10), max: 10,
    };
  }
  const nhom = (Array.isArray(b.groupBy) ? b.groupBy : []).slice(0, 3).map((g, i) => {
    const c = cot(g.col);
    const bk = c.type === 'date' && ['day', 'month', 'year'].includes(g.bucket) ? g.bucket : '';
    return { expr: bk ? bucket(t, qId(t, c.name), bk) : qId(t, c.name), alias: `g${i}` };
  });
  const do_ = (Array.isArray(b.measures) && b.measures.length ? b.measures : [{ fn: 'count' }]).slice(0, 8).map((m, i) => {
    const fn = HAM[m.fn] ? m.fn : 'count';
    if (fn === 'count' && !m.col) return { expr: 'COUNT(*)', alias: `m${i}` };
    const c = cot(m.col);
    if (['sum', 'avg'].includes(fn) && c.type !== 'number') throw new Error(`"${c.name}" is not a numeric column.`);
    return { expr: fn === 'distinct' ? `COUNT(DISTINCT ${qId(t, c.name)})` : `${HAM[fn]}(${qId(t, c.name)})`, alias: `m${i}` };
  });
  const sel = nhom.map((g) => `${g.expr} AS ${g.alias}`).concat(do_.map((m) => `${m.expr} AS ${m.alias}`)).join(', ');
  const tong = `SELECT ${do_.map((m) => `${m.expr} AS ${m.alias}`).join(', ')} FROM ${from}${W}`;
  if (!nhom.length) return { sql: tong, max: 1 };
  const gb = ` GROUP BY ${nhom.map((g) => g.expr).join(', ')}`;
  // Order: by the groups (default), or by the first measure (largest / smallest first) — with «Top N» a ranking.
  const ob = b.sort === 'desc' || b.sort === 'asc' ? `${nhom.length + 1} ${b.sort === 'desc' ? 'DESC' : 'ASC'}` : nhom.map((g, i) => i + 1).join(', ');
  const top = Math.min(MAX_GROUPS, Math.max(1, Number(b.top) || MAX_GROUPS));
  return { sql: limit(t, `SELECT ${sel} FROM ${from}${W}${gb} ORDER BY ${ob}`, top < MAX_GROUPS ? top : MAX_GROUPS + 1), tong, max: top < MAX_GROUPS ? top : MAX_GROUPS };
}

// ── API ─────────────────────────────────────────────────────────────────────────────────────────
function docBody(req, limit) {
  return new Promise((resolve) => {
    const ch = []; let n = 0;
    req.on('data', (c) => { n += c.length; if (n > limit) { req.destroy(); resolve(null); } else ch.push(c); });
    req.on('end', () => { try { resolve(JSON.parse(Buffer.concat(ch).toString('utf8') || '{}')); } catch { resolve(null); } });
    req.on('error', () => resolve(null));
  });
}
function api(req, res, url, user) {
  const p = url.pathname;
  if (req.method === 'GET' && p === '/_explore.client.js') {
    res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-cache' });
    res.end(fs.readFileSync(path.join(__dirname, 'explore.client.js')));
    return true;
  }
  if (!p.startsWith('/_explore/')) return false;
  const json = (code, o) => { res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(o)); };
  if (!user || !user.email || (ctx.isGuest && ctx.isGuest(user))) { json(403, { error: 'Sign in to explore data.' }); return true; }
  const email = mail(user.email);
  if (req.method === 'GET' && p === '/_explore/sources') {
    const bc = (ctx.reports() || []).filter((r) => ctx.canEdit(user, r.id))
      .map((r) => ({ id: 'report:' + r.id, name: r.title || r.id, type: 'report', typeName: 'Report data', code: r.code || '' }));
    json(200, { sources: ctx.connectors.danhSach(user).filter((s) => ctx.connectors.laSql(s.id)).concat(bc), models: ctx.models ? ctx.models.list(user) : 0 });
    return true;
  }
  if (req.method !== 'POST') { json(405, { error: 'Method not allowed.' }); return true; }
  if (!/^application\/json/i.test(req.headers['content-type'] || '')) { json(415, { error: 'JSON only.' }); return true; }
  docBody(req, 100000).then(async (b) => {
    if (!b) return json(400, { error: 'Invalid JSON.' });
    const id = String(b.conn || '');
    if (laBaoCao(id)) return baoCao(b, p, user, email, json);
    if (!ctx.connectors.coTheDung(user, id)) return json(403, { error: 'This connection is not shared with you.' });
    if (!ctx.connectors.laSql(id)) return json(422, { error: 'Explore supports SQL connections (Databricks, BigQuery, Postgres, MySQL, SQL Server, Snowflake) and Dixi tables.' });
    const t = ctx.connectors.loai(id), k = ctx.connectors.cauHinh(id);
    const loiLuot = xinLuot(email);
    if (loiLuot) return json(429, { error: loiLuot });
    const t0 = Date.now();
    try {
      if (p === '/_explore/schemas') return json(200, { schemas: await catalog(id, 'schemas', '', '', email) });
      if (p === '/_explore/tables') {
        const ss = await catalog(id, 'schemas', '', '', email);
        if (!ss.includes(String(b.schema))) return json(404, { error: 'Schema not found or not accessible.' });
        return json(200, { tables: await catalog(id, 'tables', String(b.schema), '', email) });
      }
      if (p === '/_explore/columns') return json(200, { columns: await kiemBang(id, String(b.schema), String(b.table), email) });
      if (p === '/_explore/query') {
        const cols = await kiemBang(id, String(b.schema), String(b.table), email);
        const kh = dung(t, k, b, cols);
        const key = JSON.stringify([id, email, b.schema, b.table, b.mode, b.filters, b.groupBy, b.measures, b.columns, b.col]);
        const c = b.fresh ? null : tuCache(key);
        if (c) return json(200, Object.assign({ cached: true }, c));
        let ra;
        if (b.mode === 'profile') {
          const [a, top] = await Promise.all([chay(id, kh.sql, 1), chay(id, kh.top, kh.max)]);
          if (!a.ok) throw new Error(a.error);
          if (!top.ok) throw new Error(top.error);
          ra = { profile: Object.values((a.rows || [])[0] || {}), top: giaTri(top), sql: kh.sql };
        } else {
          const [kq, tg] = await Promise.all([chay(id, kh.sql, kh.max), kh.tong ? chay(id, kh.tong, 1) : Promise.resolve(null)]);
          if (!kq.ok) throw new Error(kq.error);
          ra = { rows: giaTri(kq), truncated: !!kq.truncated || (kq.rows || []).length > kh.max, total: tg && tg.ok ? giaTri(tg)[0] || null : null, sql: kh.sql, ms: Date.now() - t0 };
          if (ra.rows.length > kh.max) ra.rows = ra.rows.slice(0, kh.max);
        }
        vaoCache(key, ra);
        ghiNhatKy({ user: email, conn: id, schema: b.schema, table: b.table, mode: b.mode || 'agg', rows: (ra.rows || []).length, ms: Date.now() - t0, ok: true });
        return json(200, ra);
      }
      json(404, { error: 'not found' });
    } catch (e) {
      ghiNhatKy({ user: email, conn: id, schema: b.schema, table: b.table, mode: b.mode || p, ok: false, error: String(e.message || e).slice(0, 200) });
      json(422, { error: String(e.message || e).slice(0, 600) });
    } finally { traLuot(email); }
  }).catch((e) => json(500, { error: String((e && e.message) || e) }));
  return true;
}

/** The same routes for a report's own data (in-memory SQLite, no child process). */
async function baoCao(b, p, user, email, json) {
  const id = String(b.conn);
  if (!ctx.canEdit(user, bcId(id))) return json(403, { error: 'Edit access to the report is required to explore its data.' });
  const t0 = Date.now();
  try {
    const m = await moBaoCao(user, id);
    if (p === '/_explore/schemas') return json(200, { schemas: ['data'] });
    if (p === '/_explore/tables') return json(200, { tables: Object.keys(m.bang).map((n) => ({ name: n, type: 'table' })) });
    const cols = m.bang[String(b.table)];
    if (!cols) return json(404, { error: 'Dataset not found in this report.' });
    if (p === '/_explore/columns') return json(200, { columns: cols });
    if (p !== '/_explore/query') return json(404, { error: 'not found' });
    const kh = dung('dixi', {}, Object.assign({}, b, { schema: 'data' }), cols);
    const from = qId('dixi', b.table);
    const sql = (x) => x.replace(/FROM "data"\."[^"]*"|FROM "[^"]*"/, 'FROM ' + from);
    let ra;
    if (b.mode === 'profile') {
      const a = chayBaoCao(m, sql(kh.sql), 1), top = chayBaoCao(m, sql(kh.top), kh.max);
      ra = { profile: Object.values(a.rows[0] || {}), top: giaTri(top), sql: kh.sql };
    } else {
      const kq = chayBaoCao(m, sql(kh.sql), kh.max);
      const tg = kh.tong ? chayBaoCao(m, sql(kh.tong), 1) : null;
      ra = { rows: giaTri(kq).slice(0, kh.max), truncated: kq.truncated, total: tg ? giaTri(tg)[0] || null : null, sql: kh.sql, ms: Date.now() - t0 };
    }
    ghiNhatKy({ user: email, conn: id, table: b.table, mode: b.mode || 'agg', rows: (ra.rows || []).length, ms: Date.now() - t0, ok: true });
    return json(200, ra);
  } catch (e) {
    return json(422, { error: String(e.message || e).slice(0, 400) });
  }
}

// Shared with models.js: run a query through a connection with the same guards, cache, limits and log.
const runtime = { chay, giaTri, tuCache, vaoCache, xinLuot, traLuot, ghiNhatKy, catalog, kiemBang, docBody, TIMEOUT_MS };
module.exports = { init, api, runtime, _dung: dung, _qId: qId, _qStr: qStr };
