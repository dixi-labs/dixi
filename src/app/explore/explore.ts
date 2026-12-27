// explore.ts — Explore data: browse schema → table of a connection and check the data yourself (filter, group, sum,
// count, look at the rows), without AI. Design: the Explore design notes.
//
// WHAT a person can see is decided at the SOURCE: Dixi queries with the connection's own account (a team's service
// account, or the account that signed in), so Databricks / BigQuery / Postgres… list only the schemas and tables that
// account was granted. WHO may query through a connection is decided by Dixi (connectors.canUse: owner, admins, and
// the people / groups the connection is shared with).
//
// No free SQL: every query is built here from a structured request. Table and column names must come from the
// source's own catalogue (checked against it), values are written as escaped literals, and every query has a LIMIT.
// Guards: 60 s per query, 2 at a time and 30 a minute per person, results cached 10 minutes, every query logged.

import type { Dict, Req, Res, User } from '../types/core.js';
import fs = require('node:fs');
import path = require('node:path');
import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import children = require('../lib/children.js');
import { readBody, jsonTo, mail } from '../lib/http-util.js';

let ctx: any = null;            // { DATA, ROOT, childEnv, isAdmin, isGuest, connectors, canEdit, reports, fileFor, datasets }
const TIMEOUT_MS = 60_000;
const MAX_GROUPS = 2000;   // aggregated rows shown
const MAX_ROWS = 1000;     // raw rows shown («look at the rows»)
const CACHE_MS = 10 * 60_000;
const PER_MIN = Math.max(1, Number(process.env.DIXI_EXPLORE_PER_MIN) || 30), AT_ONCE = 2;       // queries a person may start: per minute, at the same time

function init(c: any) { ctx = c; }

// ── dialects: query/sql.js (shared with Models) ──────────────────────────────────────────────────────
import Q = require('../query/sql.js');
const { qId, qStr, bucket, limit, aggSql, DOUBLE, split, tableRef, colType, condition } = Q;

// Schema names: «catalog.schema» for Databricks (Unity Catalog), dataset for BigQuery, «main» for Data entry tables.
function sqlSchemas(t: string, k: Dict) {
  if (t === 'dixi') return "SELECT 'main' AS name";
  if (t === 'databricks') return `SELECT DISTINCT table_catalog || '.' || table_schema AS name FROM system.information_schema.tables WHERE table_schema <> 'information_schema'${k.catalog ? ` AND table_catalog = ${qStr(t, k.catalog)}` : ''} ORDER BY 1`;
  if (t === 'bigquery') return `SELECT schema_name AS name FROM \`region-${String(k.location || 'US').toLowerCase().replace(/[^a-z0-9-]/g, '')}\`.INFORMATION_SCHEMA.SCHEMATA ORDER BY 1`;
  // The files of S3 / GCS: DuckDB shows them as views of one schema (datasources/connect-files.mts writes the list into dixi_files).
  if (t === 'duckdb') return "SELECT 'main' AS name";
  if (t === 'clickhouse') return `SELECT name FROM system.databases WHERE name NOT IN ('system', 'INFORMATION_SCHEMA', 'information_schema')${k.database && k.database !== 'default' ? ` AND name = ${qStr(t, k.database)}` : ''} ORDER BY 1`;
  // Oracle: a schema is a user. Those that came with the database hold nothing of the company.
  if (t === 'oracle') return "SELECT DISTINCT o.owner AS name FROM all_objects o JOIN all_users u ON u.username = o.owner WHERE o.object_type IN ('TABLE', 'VIEW', 'MATERIALIZED VIEW') AND u.oracle_maintained = 'N' ORDER BY 1";
  if (t === 'trino') return "SELECT schema_name AS name FROM information_schema.schemata WHERE schema_name <> 'information_schema' ORDER BY 1";
  if (t === 'redshift') return "SELECT DISTINCT schema_name AS name FROM svv_all_tables WHERE database_name = current_database() AND schema_name NOT IN ('pg_catalog', 'information_schema', 'pg_internal', 'pg_auto_copy', 'pg_automv', 'pg_mv', 'pg_s3') ORDER BY 1";
  if (t === 'sqlserver') return "SELECT DISTINCT TABLE_SCHEMA AS name FROM INFORMATION_SCHEMA.TABLES ORDER BY 1";
  const systemSchemas = t === 'mysql' ? "('mysql','information_schema','performance_schema','sys')" : t === 'snowflake' ? "('INFORMATION_SCHEMA')" : "('pg_catalog','information_schema')";
  return `SELECT DISTINCT table_schema AS name FROM information_schema.tables WHERE table_schema NOT IN ${systemSchemas} ORDER BY 1`;
}
function sqlTables(t: string, k: Dict, sch: any) {
  if (t === 'dixi') return "SELECT name, type FROM sqlite_master WHERE type IN ('table','view') AND name NOT LIKE 'sqlite_%' AND substr(name, 1, 5) <> '_dixi' ORDER BY 1";
  if (t === 'databricks') { const [cat, s] = split(sch); return `SELECT table_name, table_type FROM system.information_schema.tables WHERE table_catalog = ${qStr(t, cat)} AND table_schema = ${qStr(t, s)} ORDER BY 1`; }
  if (t === 'bigquery') return `SELECT table_name, table_type FROM ${qId(t, k.projectId)}.${qId(t, sch)}.INFORMATION_SCHEMA.TABLES ORDER BY 1`;
  if (t === 'duckdb') return "SELECT name, 'table' FROM dixi_files ORDER BY 1";
  if (t === 'clickhouse') return `SELECT name, engine FROM system.tables WHERE database = ${qStr(t, sch)} AND NOT is_temporary AND name NOT LIKE '.inner%' ORDER BY 1`;
  if (t === 'oracle') return `SELECT DISTINCT object_name, CASE WHEN object_type = 'TABLE' THEN 'TABLE' ELSE 'VIEW' END FROM all_objects WHERE owner = ${qStr(t, sch)} AND object_type IN ('TABLE', 'VIEW') AND object_name NOT LIKE 'BIN$%' ORDER BY 1`;
  if (t === 'redshift') return `SELECT table_name, table_type FROM svv_all_tables WHERE database_name = current_database() AND schema_name = ${qStr(t, sch)} ORDER BY 1`;
  if (t === 'sqlserver') return `SELECT TABLE_NAME, TABLE_TYPE FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = ${qStr(t, sch)} ORDER BY 1`;
  return `SELECT table_name, table_type FROM information_schema.tables WHERE table_schema = ${qStr(t, sch)} ORDER BY 1`;
}
function sqlColumns(t: string, k: Dict, sch: any, tbl: any) {
  if (t === 'dixi') return `SELECT name, type FROM pragma_table_info(${qStr(t, tbl)})`;
  if (t === 'databricks') { const [cat, s] = split(sch); return `SELECT column_name, data_type FROM system.information_schema.columns WHERE table_catalog = ${qStr(t, cat)} AND table_schema = ${qStr(t, s)} AND table_name = ${qStr(t, tbl)} ORDER BY ordinal_position`; }
  if (t === 'bigquery') return `SELECT column_name, data_type FROM ${qId(t, k.projectId)}.${qId(t, sch)}.INFORMATION_SCHEMA.COLUMNS WHERE table_name = ${qStr(t, tbl)} ORDER BY ordinal_position`;
  if (t === 'duckdb') return `SELECT column_name, column_type FROM (DESCRIBE ${qId(t, tbl)})`;
  if (t === 'clickhouse') return `SELECT name, type FROM system.columns WHERE database = ${qStr(t, sch)} AND table = ${qStr(t, tbl)} ORDER BY position`;
  if (t === 'oracle') return `SELECT column_name, data_type FROM all_tab_columns WHERE owner = ${qStr(t, sch)} AND table_name = ${qStr(t, tbl)} ORDER BY column_id`;
  if (t === 'redshift') return `SELECT column_name, data_type FROM svv_all_columns WHERE database_name = current_database() AND schema_name = ${qStr(t, sch)} AND table_name = ${qStr(t, tbl)} ORDER BY ordinal_position`;
  if (t === 'sqlserver') return `SELECT COLUMN_NAME, DATA_TYPE FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = ${qStr(t, sch)} AND TABLE_NAME = ${qStr(t, tbl)} ORDER BY ORDINAL_POSITION`;
  return `SELECT column_name, data_type FROM information_schema.columns WHERE table_schema = ${qStr(t, sch)} AND table_name = ${qStr(t, tbl)} ORDER BY ordinal_position`;
}

// ── a REPORT's own data as a source (15.12.2026) ───────────────────────────────────────────────────────
// «report:<id>»: the datasets embedded in the file this person may open (row-level security included — a scoped
// viewer's file only holds their rows), loaded into an in-memory SQLite and queried with the same builder.
// Who: people who can edit the report (owners, editors, admins). Numbers then match the report on screen exactly,
// and comparing them with the source table (Reconcile) checks a report built by AI.
const isReport = (id: string) => /^report:[a-z0-9-]+$/.test(String(id || ''));
const bcId = (id: string) => String(id).slice(7);
const reportCache = new Map();   // file → { mtime, at, db, bang: { name → cols } }
async function openReport(user: User, id: string) {
  const f = await ctx.fileFor(user, bcId(id), '');
  if (!f) throw new Error('No report file is available for your account.');
  const st = fs.statSync(f);
  const cached = reportCache.get(f);
  if (cached && cached.mtime === st.mtimeMs) { cached.at = Date.now(); return cached; }
  const ds = ctx.datasets(f);
  if (!ds.length) throw new Error('This report contains no embedded data. It was uploaded as a finished file.');
  const { DatabaseSync } = (require('node:sqlite') as typeof import('node:sqlite'));
  const db = new DatabaseSync(':memory:');
  const tables: Dict = {};
  for (const d of ds) {
    const name = String(d.name).replace(/[^A-Za-z0-9_\- ]/g, '_').slice(0, 60) || 'data';
    const sampleRows = d.rows.slice(0, 500);
    const cols = d.columns.map((c: any, i: string | number) => {
      const vs = sampleRows.map((r: Dict) => r[i]).filter((v: string | null | undefined) => v !== null && v !== undefined && v !== '');
      const type = vs.length && vs.every((v: any) => typeof v === 'number') ? 'number'
        : vs.length && vs.every((v: any) => /^\d{4}-\d{2}(-\d{2})?/.test(String(v))) ? 'date' : 'string';
      return { name: String(c), type, source: type };
    });
    db.exec(`CREATE TABLE ${qId('dixi', name)} (${cols.map((c: Dict) => `${qId('dixi', c.name)} ${c.type === 'number' ? 'REAL' : 'TEXT'}`).join(', ')})`);
    const ins = db.prepare(`INSERT INTO ${qId('dixi', name)} VALUES (${cols.map(() => '?').join(', ')})`);
    db.exec('BEGIN');
    for (const r of d.rows) ins.run(...cols.map((c: any, i: string | number) => { const v = r[i]; return v === undefined ? null : typeof v === 'object' && v !== null ? JSON.stringify(v) : typeof v === 'boolean' ? (v ? 1 : 0) : v; }));
    db.exec('COMMIT');
    tables[name] = cols;
  }
  const entry = { mtime: st.mtimeMs, at: Date.now(), db, bang: tables };
  reportCache.set(f, entry);
  for (const [k, v] of reportCache) if (reportCache.size > 4 || Date.now() - v.at > CACHE_MS) { try { v.db.close(); } catch (e) { /* ignore */ } reportCache.delete(k); }
  return entry;
}
function runReportSql(m: Dict, sql: any, max: number) {
  const rows = m.db.prepare(sql).all();
  return { ok: true, rows: rows.slice(0, max + 1), truncated: rows.length > max };
}

// ── running a query in the child process ─────────────────────────────────────────────────────────
async function run(id: string, sql: string | undefined, maxRows: number) {
  const env = Object.assign(ctx.childEnv({}, 512), await ctx.connectors.envFor(id),
    { DIXI_QUERY: JSON.stringify({ sql, timeoutMs: TIMEOUT_MS, maxRows }) });
  return children.run(ctx.connectors.workMb(id), () => new Promise<any>((resolve) => {
    const p = spawn(process.execPath, ['--import', pathToFileURL(path.join(ctx.ROOT, 'preload.mjs')).href, path.join(ctx.ROOT, 'datasources', 'dixi-query.mjs'), '--explore'],
      { cwd: ctx.ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', err = '';
    const killTimer = setTimeout(() => p.kill('SIGKILL'), TIMEOUT_MS + 10_000);
    p.stdout.on('data', (d) => { out += d; if (out.length > 30e6) p.kill('SIGKILL'); });
    p.stderr.on('data', (d) => { err += d; if (err.length > 2e4) err = err.slice(-2e4); });
    p.on('close', () => {
      clearTimeout(killTimer);
      const lastLine = out.trim().split('\n').reverse().find((l) => l.startsWith('{'));
      try { resolve(JSON.parse(lastLine!)); } catch (e) { resolve({ ok: false, error: (err || 'The query ended without a result. It may have exceeded the 60-second limit.').slice(-500) }); }
    });
  })).catch((e) => ({ ok: false, error: e.message }));      // no room within 30 seconds
}
/** Rows as arrays of their values (catalogue queries: the column NAME differs per engine, the order does not). */
const firstValues = (result: Dict) => (result.rows || []).map((r: any) => Object.values<any>(r));

// ── cache, rate limit, log ──────────────────────────────────────────────────────────────────────
const cache = new Map();   // key → { at, val }
function fromCache(key: string) { const c = cache.get(key); if (c && Date.now() - c.at < CACHE_MS) return c.val; cache.delete(key); return null; }
function toCache(key: string, val: any) { if (cache.size > 500) cache.delete(cache.keys().next().value); cache.set(key, { at: Date.now(), val }); }
const running = new Map(), recentRuns = new Map();   // email → running count / timestamps in the last minute
function takeRun(e: string) {
  const ts = (recentRuns.get(e) || []).filter((t: number) => Date.now() - t < 60_000);
  if (ts.length >= PER_MIN) return 'Query limit reached (' + PER_MIN + ' per minute). Try again in one minute.';
  if ((running.get(e) || 0) >= AT_ONCE) return 'Two of your queries are already running. Wait until one is complete.';
  ts.push(Date.now()); recentRuns.set(e, ts); running.set(e, (running.get(e) || 0) + 1);
  return '';
}
function releaseRun(e: string) { running.set(e, Math.max(0, (running.get(e) || 1) - 1)); }
function appendLog(o: Dict) {
  try { fs.appendFileSync(path.join(ctx.DATA, 'explore-log.jsonl'), JSON.stringify(Object.assign({ at: new Date().toISOString() }, o)) + '\n', { mode: 0o600 }); }
  catch (e) { /* logging is best effort */ }
}

// ── catalogue (checked, cached) ─────────────────────────────────────────────────────────────────
async function catalog(id: string, kind: string, sch: string, tbl: string, email: string) {
  const t = ctx.connectors.typeOf(id), k = ctx.connectors.configOf(id);
  const key = JSON.stringify([id, kind, sch || '', tbl || '', email]);
  // Data entry tables appear and change from inside Dixi: read their catalogue fresh (it is a local file, cheap).
  const c = t === 'dixi' ? null : fromCache(key);
  if (c) return c;
  const sql = kind === 'schemas' ? sqlSchemas(t, k) : kind === 'tables' ? sqlTables(t, k, sch) : sqlColumns(t, k, sch, tbl);
  const result = await run(id, sql, 5000);
  if (!result.ok) throw new Error(result.error || 'No response from the source.');
  const v = firstValues(result);
  const out = kind === 'schemas' ? v.map((r: any[]) => String(r[0]))
    : kind === 'tables' ? v.map((r: any[]) => ({ name: String(r[0]), type: /view/i.test(String(r[1] || '')) ? 'view' : 'table' }))
      : v.map((r: any[]) => ({ name: String(r[0]), type: colType(t === 'dixi' ? r[1] || 'text' : r[1]), source: String(r[1] || '') }));
  // Data entry stores dates as text: call a text column a date when its values look like dates.
  if (kind === 'columns' && t === 'dixi' && out.some((c: Dict) => c.type === 'string')) {
    const sampleRows = await run(id, `SELECT * FROM ${qId(t, tbl)} LIMIT 50`, 50);
    if (sampleRows.ok) out.forEach((c: Dict) => {
      if (c.type !== 'string') return;
      const vs = (sampleRows.rows || []).map((r: Dict) => r[c.name]).filter((v: string | null) => v !== null && v !== '');
      if (vs.length && vs.every((v: any) => /^\d{4}-\d{2}-\d{2}/.test(String(v)))) c.type = 'date';
    });
  }
  toCache(key, out);
  return out;
}
/** Check schema / table / columns against the source's own catalogue: nothing typed by a person reaches the SQL. */
async function checkTable(id: string, sch: string, tbl: string, email: string) {
  const ss = await catalog(id, 'schemas', '', '', email);
  if (!ss.includes(sch)) throw new Error('Schema not found or not accessible.');
  const ts = await catalog(id, 'tables', sch, '', email);
  if (!ts.some((x: Dict) => x.name === tbl)) throw new Error('Table not found or not accessible.');
  return catalog(id, 'columns', sch, tbl, email);
}

// ── query builder ───────────────────────────────────────────────────────────────────────────────
const AGG_SQL: Dict = { sum: 'SUM', avg: 'AVG', min: 'MIN', max: 'MAX', count: 'COUNT', distinct: 'COUNT' };
/** Build the SQL of one Explore request. cols = the table's checked columns. */
function buildSql(t: string, k: Dict, b: Dict, cols: Dict) {
  const byName = new Map<string, any>(cols.map((c: Dict) => [c.name, c]));
  const colOf = (n: any) => { const c = byName.get(String(n)); if (!c) throw new Error(`Column "${String(n).slice(0, 60)}" not found.`); return c; };
  const from = tableRef(t, k, b.schema, b.table);
  const where = (Array.isArray(b.filters) ? b.filters : []).slice(0, 30).map((f: Dict) => condition(t, f, colOf(f.col))).filter(Boolean);
  const W = where.length ? ` WHERE ${where.join(' AND ')}` : '';
  if (b.mode === 'rows') {
    const picked = (Array.isArray(b.columns) && b.columns.length ? b.columns.map(colOf) : cols).slice(0, 60);
    return { sql: limit(t, `SELECT ${picked.map((c: Dict) => qId(t, c.name)).join(', ')} FROM ${from}${W}`, MAX_ROWS + 1), max: MAX_ROWS };
  }
  if (b.mode === 'profile') {
    const c = colOf(b.col), q = qId(t, c.name);
    return {
      sql: `SELECT COUNT(*) AS n, COUNT(${q}) AS filled, COUNT(DISTINCT ${q}) AS distinct_n, MIN(${q}) AS min_v, MAX(${q}) AS max_v FROM ${from}${W}`,
      top: limit(t, `SELECT ${q} AS v, COUNT(*) AS n FROM ${from}${W} GROUP BY ${q} ORDER BY 2 DESC`, 10), max: 10,
    };
  }
  const groupCols = (Array.isArray(b.groupBy) ? b.groupBy : []).slice(0, 3).map((g: Dict, i: any) => {
    const c = colOf(g.col);
    const bk = c.type === 'date' && ['day', 'month', 'year'].includes(g.bucket) ? g.bucket : '';
    return { expr: bk ? bucket(t, qId(t, c.name), bk) : qId(t, c.name), alias: `g${i}` };
  });
  const measureCols = (Array.isArray(b.measures) && b.measures.length ? b.measures : [{ fn: 'count' }]).slice(0, 8).map((m: Dict, i: any) => {
    const fn = AGG_SQL[m.fn] ? m.fn : 'count';
    if (fn === 'count' && !m.col) return { expr: 'COUNT(*)', alias: `m${i}` };
    const c = colOf(m.col);
    if (['sum', 'avg'].includes(fn) && c.type !== 'number') throw new Error(`"${c.name}" is not a numeric column.`);
    return { expr: fn === 'distinct' ? `COUNT(DISTINCT ${qId(t, c.name)})` : fn === 'avg' && (DOUBLE[t] || t === 'sqlserver') ? aggSql(t, fn, qId(t, c.name)) : `${AGG_SQL[fn]}(${qId(t, c.name)})`, alias: `m${i}` };
  });
  const sel = groupCols.map((g: Dict) => `${g.expr} AS ${g.alias}`).concat(measureCols.map((m: Dict) => `${m.expr} AS ${m.alias}`)).join(', ');
  const totalSql = `SELECT ${measureCols.map((m: Dict) => `${m.expr} AS ${m.alias}`).join(', ')} FROM ${from}${W}`;
  if (!groupCols.length) return { sql: totalSql, max: 1 };
  const gb = ` GROUP BY ${groupCols.map((g: Dict) => g.expr).join(', ')}`;
  // Order: by the groups (default), or by the first measure (largest / smallest first) — with «Top N» a ranking.
  const ob = b.sort === 'desc' || b.sort === 'asc' ? `${groupCols.length + 1} ${b.sort === 'desc' ? 'DESC' : 'ASC'}` : groupCols.map((g: any, i: number) => i + 1).join(', ');
  const top = Math.min(MAX_GROUPS, Math.max(1, Number(b.top) || MAX_GROUPS));
  return { sql: limit(t, `SELECT ${sel} FROM ${from}${W}${gb} ORDER BY ${ob}`, top < MAX_GROUPS ? top : MAX_GROUPS + 1), tong: totalSql, max: top < MAX_GROUPS ? top : MAX_GROUPS };
}

// ── API ─────────────────────────────────────────────────────────────────────────────────────────
function api(req: Req, res: Res, url: URL, user: User) {
  const p = url.pathname;
  if (req.method === 'GET' && p === '/_explore.client.js') {
    res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-cache' });
    res.end(fs.readFileSync(path.join(__dirname, 'explore.client.js')));
    return true;
  }
  if (!p.startsWith('/_explore/')) return false;
  const json = jsonTo(res);
  if (!user || !user.email || (ctx.isGuest && ctx.isGuest(user))) { json(403, { error: 'Sign in to explore data.' }); return true; }
  const email = mail(user.email);
  if (req.method === 'GET' && p === '/_explore/sources') {
    const reports = (ctx.reports() || []).filter((r: Dict) => ctx.canEdit(user, r.id))
      .map((r: Dict) => ({ id: 'report:' + r.id, name: r.title || r.id, type: 'report', typeName: 'Report data', code: r.code || '' }));
    json(200, { sources: ctx.connectors.listFor(user).filter((s: Dict) => ctx.connectors.isSql(s.id)).concat(reports), models: ctx.models ? ctx.models.list(user) : 0 });
    return true;
  }
  if (req.method !== 'POST') { json(405, { error: 'Method not allowed.' }); return true; }
  if (!/^application\/json/i.test(req.headers['content-type'] || '')) { json(415, { error: 'JSON only.' }); return true; }
  readBody(req, 100000).then(async (b) => {
    if (!b) return json(400, { error: 'Invalid JSON.' });
    const id = String(b.conn || '');
    if (isReport(id)) return saveAsReport(b, p, user, email, json);
    if (!ctx.connectors.canUse(user, id)) return json(403, { error: 'This connection is not shared with you.' });
    if (!ctx.connectors.isSql(id)) return json(422, { error: 'Explore supports databases, data warehouses, files on S3 / Google Cloud Storage and Dixi tables.' });
    const t = ctx.connectors.typeOf(id), k = ctx.connectors.configOf(id);
    const rateError = takeRun(email);
    if (rateError) return json(429, { error: rateError });
    const t0 = Date.now();
    try {
      if (p === '/_explore/schemas') return json(200, { schemas: await catalog(id, 'schemas', '', '', email) });
      if (p === '/_explore/tables') {
        const ss = await catalog(id, 'schemas', '', '', email);
        if (!ss.includes(String(b.schema))) return json(404, { error: 'Schema not found or not accessible.' });
        return json(200, { tables: await catalog(id, 'tables', String(b.schema), '', email) });
      }
      if (p === '/_explore/columns') return json(200, { columns: await checkTable(id, String(b.schema), String(b.table), email) });
      if (p === '/_explore/query') {
        const cols = await checkTable(id, String(b.schema), String(b.table), email);
        const built = buildSql(t, k, b, cols);
        const key = JSON.stringify([id, email, b.schema, b.table, b.mode, b.filters, b.groupBy, b.measures, b.columns, b.col]);
        const c = b.fresh ? null : fromCache(key);
        if (c) return json(200, Object.assign({ cached: true }, c));
        let out;
        if (b.mode === 'profile') {
          const [a, top] = await Promise.all([run(id, built.sql, 1), run(id, built.top, built.max)]);
          if (!a.ok) throw new Error(a.error);
          if (!top.ok) throw new Error(top.error);
          out = { profile: Object.values<any>((a.rows || [])[0] || {}), top: firstValues(top), sql: built.sql };
        } else {
          const [result, tg] = await Promise.all([run(id, built.sql, built.max), built.tong ? run(id, built.tong, 1) : Promise.resolve(null)]);
          if (!result.ok) throw new Error(result.error);
          out = { rows: firstValues(result), truncated: !!result.truncated || (result.rows || []).length > built.max, total: tg && tg.ok ? firstValues(tg)[0] || null : null, sql: built.sql, ms: Date.now() - t0 };
          if (out.rows.length > built.max) out.rows = out.rows.slice(0, built.max);
        }
        toCache(key, out);
        appendLog({ user: email, conn: id, schema: b.schema, table: b.table, mode: b.mode || 'agg', rows: (out.rows || []).length, ms: Date.now() - t0, ok: true });
        return json(200, out);
      }
      json(404, { error: 'not found' });
    } catch (e) {
      appendLog({ user: email, conn: id, schema: b.schema, table: b.table, mode: b.mode || p, ok: false, error: String(e.message || e).slice(0, 200) });
      json(422, { error: String(e.message || e).slice(0, 600) });
    } finally { releaseRun(email); }
  }).catch((e) => json(500, { error: String((e && e.message) || e) }));
  return true;
}

/** The same routes for a report's own data (in-memory SQLite, no child process). */
async function saveAsReport(b: Dict, p: string, user: User, email: string, json: any) {
  const id = String(b.conn);
  if (!ctx.canEdit(user, bcId(id))) return json(403, { error: 'Edit access to the report is required to explore its data.' });
  const t0 = Date.now();
  try {
    const m = await openReport(user, id);
    if (p === '/_explore/schemas') return json(200, { schemas: ['data'] });
    if (p === '/_explore/tables') return json(200, { tables: Object.keys(m.bang).map((n) => ({ name: n, type: 'table' })) });
    const cols = m.bang[String(b.table)];
    if (!cols) return json(404, { error: 'Dataset not found in this report.' });
    if (p === '/_explore/columns') return json(200, { columns: cols });
    if (p !== '/_explore/query') return json(404, { error: 'not found' });
    const built = buildSql('dixi', {}, Object.assign({}, b, { schema: 'data' }), cols);
    const from = qId('dixi', b.table);
    const sql = (x: string | undefined) => x!.replace(/FROM "data"\."[^"]*"|FROM "[^"]*"/, 'FROM ' + from);
    let out;
    if (b.mode === 'profile') {
      const a = runReportSql(m, sql(built.sql), 1), top = runReportSql(m, sql(built.top), built.max);
      out = { profile: Object.values<any>(a.rows[0] || {}), top: firstValues(top), sql: built.sql };
    } else {
      const result = runReportSql(m, sql(built.sql), built.max);
      const tg = built.tong ? runReportSql(m, sql(built.tong), 1) : null;
      out = { rows: firstValues(result).slice(0, built.max), truncated: result.truncated, total: tg ? firstValues(tg)[0] || null : null, sql: built.sql, ms: Date.now() - t0 };
    }
    appendLog({ user: email, conn: id, table: b.table, mode: b.mode || 'agg', rows: (out.rows || []).length, ms: Date.now() - t0, ok: true });
    return json(200, out);
  } catch (e) {
    return json(422, { error: String(e.message || e).slice(0, 400) });
  }
}

// Shared with models.js: run a query through a connection with the same guards, cache, limits and log.
const runtime = { run, firstValues, fromCache, toCache, takeRun, releaseRun, appendLog, catalog, checkTable, readBody, TIMEOUT_MS };
export { init, api, runtime, buildSql as _buildSql, qId as _qId, qStr as _qStr };
