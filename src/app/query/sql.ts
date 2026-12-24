// query/sql.ts — the SQL target of Dixi's query compiler: one place that knows every dialect.
//
// Explore's table browser (explore.js) and Models (models.js) both build their SQL here, so the same question gives
// the same SQL wherever it is asked. Nothing a person types reaches the SQL as text: names come from a checked
// catalogue or a model definition and are quoted per engine; values are escaped literals; formulas are parsed by
// query/engine.js and re-written from their syntax tree by query/rowsql.js. Every query has a LIMIT.

import type { Dict, Fn } from '../types/core.js';
import type { Named, Resolver } from '../types/view.js';
import engine = require('./engine.js');
import { writer } from './rowsql.js';
import { body } from './sqltext.js';

// ── quoting ─────────────────────────────────────────────────────────────────────────────────────────
// Getting it wrong is either a syntax error or an injection, so it lives in ONE table.
const BACKSLASH = new Set(['mysql', 'databricks', 'bigquery', 'snowflake']);   // string literals use backslash escapes
function qId(t: string, n: any) {
  const s = String(n);
  if (t === 'sqlserver') return '[' + s.replace(/]/g, ']]') + ']';
  if (t === 'mysql' || t === 'databricks') return '`' + s.replace(/`/g, '``') + '`';
  if (t === 'bigquery') { if (/[`\\]/.test(s)) throw new Error('Unsupported name.'); return '`' + s + '`'; }
  return '"' + s.replace(/"/g, '""') + '"';                       // postgres, snowflake, dixi (sqlite)
}
function qStr(t: string, v: string) {
  let s = String(v);
  if (BACKSLASH.has(t)) s = s.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
  else s = s.replace(/'/g, "''");
  return (t === 'sqlserver' ? "N'" : "'") + s + "'";
}
const isNumber = (v: any) => typeof v === 'number' ? Number.isFinite(v) : /^-?\d+(\.\d+)?$/.test(String(v).trim());
function qVal(t: any, v: any, type: string) { return type === 'number' && isNumber(v) ? String(Number(v)) : qStr(t, v); }
/** Date truncated to a level; the result is the first day of the period (a date, or «YYYY-MM-DD» text in SQLite). */
function bucket(t: string, col: any, b: string | number) {
  // SQLite (Data entry tables, report data) keeps dates as text, sometimes as «2026-07» without a day: complete it.
  const c = t === 'dixi' ? `(CASE WHEN length(${col}) = 7 THEN ${col} || '-01' ELSE ${col} END)` : col;
  const D: Dict = {
    day: { postgres: `CAST(${c} AS date)`, mysql: `DATE(${c})`, sqlserver: `CAST(${c} AS date)`, snowflake: `CAST(${c} AS date)`, databricks: `to_date(${c})`, bigquery: `DATE(${c})`, dixi: `date(${c})` },
    month: { postgres: `CAST(date_trunc('month', ${c}) AS date)`, mysql: `DATE_FORMAT(${c}, '%Y-%m-01')`, sqlserver: `DATEFROMPARTS(YEAR(${c}), MONTH(${c}), 1)`,
      snowflake: `CAST(DATE_TRUNC('MONTH', ${c}) AS date)`, databricks: `to_date(date_trunc('MONTH', ${c}))`, bigquery: `DATE_TRUNC(DATE(${c}), MONTH)`, dixi: `strftime('%Y-%m-01', ${c})` },
    quarter: { postgres: `CAST(date_trunc('quarter', ${c}) AS date)`, mysql: `DATE_FORMAT(MAKEDATE(YEAR(${c}), 1) + INTERVAL QUARTER(${c}) - 1 QUARTER, '%Y-%m-01')`,
      sqlserver: `DATEFROMPARTS(YEAR(${c}), (DATEPART(quarter, ${c}) - 1) * 3 + 1, 1)`, snowflake: `CAST(DATE_TRUNC('QUARTER', ${c}) AS date)`,
      databricks: `to_date(date_trunc('QUARTER', ${c}))`, bigquery: `DATE_TRUNC(DATE(${c}), QUARTER)`,
      dixi: `(strftime('%Y-', ${c}) || printf('%02d', ((CAST(strftime('%m', ${c}) AS INTEGER) - 1) / 3) * 3 + 1) || '-01')` },
    // Weeks start on Monday everywhere, whatever the source's own setting (1900-01-01 was a Monday).
    week: { postgres: `CAST(date_trunc('week', ${c}) AS date)`, mysql: `DATE_SUB(DATE(${c}), INTERVAL WEEKDAY(${c}) DAY)`, sqlserver: `DATEADD(day, -(DATEDIFF(day, '19000101', ${c}) % 7), CAST(${c} AS date))`,
      snowflake: `DATEADD(day, 1 - DAYOFWEEKISO(${c}), CAST(${c} AS date))`, databricks: `to_date(date_trunc('WEEK', ${c}))`, bigquery: `DATE_TRUNC(DATE(${c}), ISOWEEK)`, dixi: `date(${c}, '-6 days', 'weekday 1')` },
    year: { postgres: `CAST(date_trunc('year', ${c}) AS date)`, mysql: `DATE_FORMAT(${c}, '%Y-01-01')`, sqlserver: `DATEFROMPARTS(YEAR(${c}), 1, 1)`,
      snowflake: `CAST(DATE_TRUNC('YEAR', ${c}) AS date)`, databricks: `to_date(date_trunc('YEAR', ${c}))`, bigquery: `DATE_TRUNC(DATE(${c}), YEAR)`, dixi: `strftime('%Y-01-01', ${c})` },
  };
  return D[b] && D[b][t] ? D[b][t] : c;
}
/** A UTC time on the clock of the installation (min = minutes from UTC). */
function shiftMinutes(t: string, c: string, min: number) {
  if (t === 'postgres') return `(${c} + INTERVAL '${min} minutes')`;
  if (t === 'databricks') return `(${c} + INTERVAL '${min}' MINUTE)`;
  if (t === 'mysql') return `DATE_ADD(${c}, INTERVAL ${min} MINUTE)`;
  if (t === 'bigquery') return `DATETIME_ADD(CAST(${c} AS DATETIME), INTERVAL ${min} MINUTE)`;
  if (t === 'dixi') return `datetime(${c}, '${min >= 0 ? '+' : ''}${min} minutes')`;
  return `DATEADD(minute, ${min}, ${c})`;                        // SQL Server, Snowflake
}
function limit(t: string, sql: string, n: number) { return t === 'sqlserver' ? sql.replace(/^SELECT /, `SELECT TOP ${n} `) : `${sql} LIMIT ${n}`; }
function split(sch: any) { const i = String(sch).indexOf('.'); return i < 0 ? ['', sch] : [sch.slice(0, i), sch.slice(i + 1)]; }
/** Fully qualified table name. Databricks: «catalog.schema»; BigQuery: dataset in the connection's project; Data entry: the table. */
function tableRef(t: string, k: Dict, sch: string, tbl: string) {
  if (t === 'dixi') return qId(t, tbl);
  if (t === 'databricks') { const [cat, s] = split(sch); return `${qId(t, cat)}.${qId(t, s)}.${qId(t, tbl)}`; }
  if (t === 'bigquery') return `${qId(t, k.projectId)}.${qId(t, sch)}.${qId(t, tbl)}`;
  return `${qId(t, sch)}.${qId(t, tbl)}`;
}
/** Source data type → number / date / boolean / string. */
function colType(dt: any) {
  const s = String(dt || '').toLowerCase();
  if (/int|num|dec|float|double|real|money|bigint|smallint|tinyint/.test(s)) return 'number';
  if (/date|time/.test(s)) return 'date';
  if (/bool|bit/.test(s)) return 'boolean';
  return 'string';
}

// ── filters ─────────────────────────────────────────────────────────────────────────────────────────
/** One WHERE condition. f: { op, values?, value? }; expr = the (already quoted / bucketed) column expression. */
function conditionExpr(t: string, f: Dict, expr: string, type: any) {
  // «(empty)» in a list is a value like any other: SQL needs it said apart.
  const list = (Array.isArray(f.values) ? f.values : []).slice(0, 500), none = list.some((v: any) => v === null), vals = list.filter((v: any) => v !== null);
  switch (f.op) {
    case 'in': if (none) return vals.length ? `(${expr} IN (${vals.map((v: any) => qVal(t, v, type)).join(', ')}) OR ${expr} IS NULL)` : `${expr} IS NULL`; if (!vals.length) return '1 = 0'; return `${expr} IN (${vals.map((v: any) => qVal(t, v, type)).join(', ')})`;
    case 'notin': if (none) return vals.length ? `${expr} NOT IN (${vals.map((v: any) => qVal(t, v, type)).join(', ')})` : `${expr} IS NOT NULL`; if (!vals.length) return ''; return `(${expr} NOT IN (${vals.map((v: any) => qVal(t, v, type)).join(', ')}) OR ${expr} IS NULL)`;
    case 'gte': return f.value === '' || f.value == null ? '' : `${expr} >= ${qVal(t, f.value, type)}`;
    case 'lte': return f.value === '' || f.value == null ? '' : `${expr} <= ${qVal(t, f.value, type)}`;
    case 'contains': {
      if (!f.value) return '';
      const esc = t === 'snowflake' ? '^' : '\\';      // LIKE of Snowflake has no escape sign of its own; ^ needs no doubling in a text
      const s = String(f.value).replace(t === 'snowflake' ? /[%_^]/g : /[%_\\]/g, (x) => esc + x);
      const lower = t === 'dixi' ? `LOWER(${expr})` : t === 'sqlserver' ? `LOWER(CAST(${expr} AS NVARCHAR(4000)))` : t === 'bigquery' ? `LOWER(CAST(${expr} AS STRING))`
        : t === 'mysql' ? `LOWER(CAST(${expr} AS CHAR))` : `LOWER(CAST(${expr} AS VARCHAR(4000)))`;
      return `${lower} LIKE ${qStr(t, '%' + s.toLowerCase() + '%')}${t === 'snowflake' ? " ESCAPE '^'" : BACKSLASH.has(t) ? '' : " ESCAPE '\\'"}`;
    }
    case 'isnull': return `${expr} IS NULL`;
    case 'notnull': return `${expr} IS NOT NULL`;
    default: throw new Error(`Unknown filter "${String(f.op).slice(0, 20)}".`);
  }
}
/** Explore's table browser: a filter on a plain column. */
function condition(t: any, f: Dict, colOf: Dict) { return f.op === 'in' && !(Array.isArray(f.values) && f.values.length) ? '' : conditionExpr(t, f, qId(t, f.col), colOf.type); }

// ── models ──────────────────────────────────────────────────────────────────────────────────────────
const MAX_GROUPS = 5000, MAX_ROWS = 1000, MAX_DIMS = 8, MAX_MEASURES = 40;
const FN = ['sum', 'avg', 'min', 'max', 'count', 'countd'];
/** Aggregate of one column in a dialect. col '' + count = number of rows. */
function aggSql(t: string, fn: string, colExpr: any) {
  if (fn === 'count' && !colExpr) return 'COUNT(*)';
  if (fn === 'countd') return `COUNT(DISTINCT ${colExpr})`;
  if (fn === 'avg' && (t === 'sqlserver')) return `AVG(CAST(${colExpr} AS FLOAT))`;
  if (fn === 'avg' && t === 'dixi') return `AVG(${colExpr} * 1.0)`;
  return `${fn.toUpperCase()}(${colExpr})`;
}
/** Visible columns of a model by name AND by label (case-insensitive), for names in requests and formulas. */
function modelCols(model: any) {
  const by = new Map();
  for (const c of model.columns || []) {
    if (c.hidden) continue;
    by.set(String(c.name).toLowerCase(), c);
    if (c.label) by.set(String(c.label).toLowerCase(), c);
  }
  return by;
}
/** Resolver for formulas: visible columns + the model's approved calculated fields (+ extra local ones). */
function resolver(model: any, local: any[]): Resolver {
  const cols = modelCols(model), calcs = new Map(), resolving = new Set<any>();
  const all = (model.calcs || []).filter((c: Dict) => c.status === 'approved').concat(local || []);
  const res = (name: any): Named | null => {
    const k = String(name).toLowerCase();
    const c = cols.get(k);
    if (c) return { kind: 'col', name: c.name, label: c.label || c.name, type: c.type };
    const f = all.find((x: Dict) => String(x.name).toLowerCase() === k);
    if (!f) return null;
    if (!calcs.has(k)) {
      if (resolving.has(k)) throw new Error(`[${f.name}] refers to itself.`);
      resolving.add(k);
      try { calcs.set(k, engine.parse(f.expr, res, { rows: true })); } finally { resolving.delete(k); }
    }
    return { kind: 'calc', name: f.name, ast: calcs.get(k) };
  };
  return res;
}
/** A field by name or label: a column of the model, or a calculated field worked out per row, which then behaves like a column
 *  { name, label, type, row: its formula }. null when there is none, or when it is an aggregated calculation. */
function fieldOf(cols: any, res: Fn, name: any): Dict | null {
  const c = cols.get(String(name || '').toLowerCase()); if (c) return c;
  const f = res(String(name || '')); if (!f || f.kind !== 'calc') return null;
  const o = engine.info(f.ast);
  return o.level === 'row' ? { name: f.name, label: f.name, type: o.type === 'boolean' ? 'string' : o.type, role: o.type === 'number' && !engine.isLabel(f.ast) ? 'measure' : 'dimension', row: f.ast } : null;
}
/** The formula of a measure of a request, as a tree ({ col, fn } | { calc } | { expr }). */
function measureAst(model: any, calcs: any, m: Dict) {
  const res = resolver(model, (Array.isArray(calcs) ? calcs : []).slice(0, 50));
  if (m.expr !== undefined) return engine.parse(m.expr, res, { rows: true });
  if (m.calc !== undefined) { const r = res(m.calc); if (!r || r.kind !== 'calc') throw new Error(`No calculated field "${String(m.calc).slice(0, 60)}".`); return r.ast; }
  const fn = FN.includes(m.fn) ? m.fn : 'sum'; if (fn === 'count' && !m.col) return { t: 'agg', fn, col: null };
  const c = fieldOf(modelCols(model), res, m.col); if (!c) throw new Error(`No field "${String(m.col).slice(0, 60)}" in this model.`);
  return c.row ? { t: 'agg', fn, row: c.row } : { t: 'agg', fn, col: c.name };
}
// ── several tables: one fact table + dimension tables (the Explore design notes §12) ───────────────
// model.joins = [{ alias, label, schema, table, on: [{ fact, dim }] }]: each dimension table is joined MANY-TO-ONE from the
// fact table (LEFT JOIN, so no fact row is lost; the key is checked unique when the model is saved, so no row is counted
// twice). A dimension column in model.columns carries t (the join's alias) and src (its name in that table); its field
// name is «alias__src». A query joins only the dimension tables it uses. Without joins the SQL is exactly as before.
const FACT = 'f';
const hasJoins = (model: Dict) => Array.isArray(model.joins) && model.joins.length > 0;
/** The SQL expression of a model column (fact or dimension table). */
function colExpr(t: any, model: any, c: Dict) {
  // A column of a further fact table is reached through query/facts.js only: joined to this table row by row, its totals would be wrong.
  if (c.fact) throw new Error(`"${c.label || c.name}" belongs to another fact table of this model and cannot be used here.`);
  if (c.t) return `${qId(t, c.t)}.${qId(t, c.src || c.name)}`;
  return hasJoins(model) ? `${FACT}.${qId(t, c.src || c.name)}` : qId(t, c.src || c.name);
}
/** The FROM of a model: its table, or its SQL as a sub-query; plus the dimension tables in «used» (a Set of aliases). */
function modelMeasure(t: any, k: any, model: Dict, used: any) {
  const s = model.source || {};
  if (!hasJoins(model)) {
    if (s.kind === 'sql') return `(${body(s.sql, t)}) dixi_m`;
    return tableRef(t, k, s.schema, s.table);
  }
  let from = s.kind === 'sql' ? `(${body(s.sql, t)}) ${FACT}` : `${tableRef(t, k, s.schema, s.table)} ${FACT}`;
  for (const j of model.joins) {
    if (used && !used.has(j.alias)) continue;
    const on = (j.on || []).map((p: Dict) => `${FACT}.${qId(t, p.fact)} = ${qId(t, j.alias)}.${qId(t, p.dim)}`);
    if (!on.length) throw new Error(`The table "${j.label || j.alias}" has no join key. Contact the model owner.`);
    from += ` LEFT JOIN ${tableRef(t, k, j.schema, j.table)} ${qId(t, j.alias)} ON ${on.join(' AND ')}`;
  }
  return from;
}

/** The date filter a large table asks for. */
function needsDate(model: Dict, filters: any[], cols: any) {
  const df = model.dateFilter && (model.columns || []).find((c: Dict) => c.name === model.dateFilter);
  if (df && !filters.some((f: Dict) => { const c = cols.get(String(f.col || '').toLowerCase()); return c && c.name === df.name && ['rel', 'gte', 'lte', 'in', 'span'].includes(f.op); }))
    throw new Error(`This model needs a filter on "${df.label || df.name}" because the table is large. Add one, e.g. Last 12 months.`);
}

/**
 * Compile a view spec on a model to SQL.
 *   spec = { dims: [{ col, level? }], measures: [{ col, fn } | { calc } | { name, expr }],
 *            filters: [{ col, level?, op, values?, value?, rel? }], having: [{ m, min?, max? }],
 *            order?: { m, dir }, limit? }
 *   opts = { scope: null | [values] (row-level security of the asker), today?: Date }
 * → { sql, dims: [{ col, level, type }], measures: [{ label }], max }
 */
function prep(t: any, k: any, model: Dict, spec: Dict, opts: Dict) {
  opts = opts || {};
  const cols = modelCols(model), res = resolver(model, (Array.isArray(spec.calcs) ? spec.calcs : []).slice(0, opts.grain ? 500 : 50));
  const colOf = (n: any) => { const c = fieldOf(cols, res, n); if (!c) throw new Error(`No field "${String(n).slice(0, 60)}" in this model.`); return c; };
  // Every column expression goes through ex(): it notes the dimension tables the query needs, and writes out calculated fields.
  // A column declared «times are in UTC» is read on the installation's clock (opts.utcMin), in every place alike.
  const used = new Set<any>(), raw = (c: Dict) => { if (c.t) used.add(c.t); return colExpr(t, model, c); };
  const ex = (c: Dict) => (c.row ? sql.field(c.row) : c.utc && opts.utcMin ? shiftMinutes(t, raw(c), opts.utcMin) : raw(c));
  const day = opts.today instanceof Date ? opts.today.toISOString().slice(0, 10) : new Date().toISOString().slice(0, 10);
  const sql = writer({ t, qStr, bucket, aggSql, col: (n: any) => ex(colOf(n)), today: opts.relPh ? '{{run_date}}' : day });
  const dimExpr = (d: Dict) => {
    const c = colOf(d.col);
    if (d.level) {
      const part = engine.PARTS.includes(d.level);
      if (!part && !engine.LEVELS.includes(d.level)) throw new Error(`Unknown date level "${String(d.level).slice(0, 12)}".`);
      if (c.type !== 'date') throw new Error(`"${c.label || c.name}" is not a date.`);
      if (part) return { c, expr: sql.part(d.level, ex(c)), part };
      return { c, expr: bucket(t, ex(c), d.level) };
    }
    return { c, expr: ex(c) };
  };
  // WHERE: the asker's row-level security first, then the filters.
  const where: any[] = [];
  if (opts.scope !== null && opts.scope !== undefined) {
    const rc = (model.columns || []).find((c: Dict) => c.name === (model.rls || {} as Dict).column);
    if (!rc) throw new Error('The row-level security column of this model is missing. Contact the model owner.');
    where.push(opts.scope.length ? `${ex(rc)} IN (${opts.scope.map((v: any) => qVal(t, v, rc.type)).join(', ')})` : '1 = 0');
  }
  const filters = Array.isArray(spec.filters) ? spec.filters.slice(0, 40) : [];
  for (const f of filters) {
    if (f.op === 'rel') {
      const c = colOf(f.col);
      if (c.type !== 'date') throw new Error(`"${c.label || c.name}" is not a date.`);
      if (!(engine.RELATIVE as Dict)[f.rel]) throw new Error(`Unknown relative date "${String(f.rel).slice(0, 12)}".`);
      // A report's SQL keeps the window as placeholders, filled with the dates of the period being built.
      const [from, to] = opts.relPh ? [`{{rel_${f.rel}_from}}`, `{{rel_${f.rel}_to}}`] : engine.relRange(f.rel, opts.today);
      // back: months read before the window (a report that compares with last year holds last year too, query/grain.js).
      const back = Math.max(0, Math.min(240, Math.round(Number(f.back)) || 0));
      where.push(`${ex(c)} >= ${back ? sql.value({ t: 'call', fn: 'DATEADD', args: [{ t: 'str', v: 'month' }, { t: 'num', v: -back }, { t: 'date', v: from }] }) : qStr(t, from)} AND ${ex(c)} < ${qStr(t, to)}`);
      // On the column itself too, a day wider: a source can skip partitions only when the column stands alone.
      if (c.utc && opts.utcMin && !opts.relPh) where.push(`${raw(c)} >= ${qStr(t, engine.shiftLevel(back ? engine.addDate(from, 'month', -back) : from, 'day', -1))} AND ${raw(c)} < ${qStr(t, engine.shiftLevel(to, 'day', 1))}`);
      continue;
    }
    if (f.op === 'span') {                                       // from ≤ x < to, either may be open (query/timecalc.js)
      const c = colOf(f.col), day = (v: any) => { const d = engine.isoDay(v); if (!d) throw new Error('Invalid date.'); return d; };
      if (c.type !== 'date') throw new Error(`"${c.label || c.name}" is not a date.`);
      if (f.from) where.push(`${ex(c)} >= ${qStr(t, day(f.from))}`);
      if (f.to) where.push(`${ex(c)} < ${qStr(t, day(f.to))}`);
      if (c.utc && opts.utcMin) { if (f.from) where.push(`${raw(c)} >= ${qStr(t, engine.shiftLevel(day(f.from), 'day', -1))}`); if (f.to) where.push(`${raw(c)} < ${qStr(t, engine.shiftLevel(day(f.to), 'day', 1))}`); }
      continue;
    }
    const d = dimExpr(f);
    const w = conditionExpr(t, f, d.expr, d.part ? 'number' : f.level ? 'date' : d.c.type);
    if (w) where.push(w);
  }
  needsDate(model, filters, cols);
  // from() is read last, once every expression of the query has been built.
  return { colOf, dimExpr, res, ex, sql, W: where.length ? ` WHERE ${where.join(' AND ')}` : '', from: () => modelMeasure(t, k, model, used) };
}
/**
 * Compile a view spec on a model to SQL.
 *   spec = { dims: [{ col, level? }], measures: [{ col, fn } | { calc } | { expr }], calcs?: [{ name, expr }] (local),
 *            filters: [{ col, level?, op, values?, value?, rel? }], having: [{ m, min?, max? }], order?: { m, dir }, limit? }
 *   opts = { scope: null | [values] (row-level security of the asker), today?: Date,
 *            grain?, names?: { dims: [..], measures: [..] }, relPh? (relative dates as {{rel_*}} placeholders) }
 * → { sql, dims, measures, max }
 */
function compileView(t: any, k: any, model: Dict, spec: Dict, opts: Dict) {
  const P = prep(t, k, model, spec, opts), askD = Array.isArray(spec.dims) ? spec.dims : [], askM = Array.isArray(spec.measures) ? spec.measures : [];
  // Too many is an error, never a silent cut: an answer with columns missing would be read as if it were complete. A report's
  // data (opts.grain) holds what all its charts need; its size is checked in rows (dash-report.js).
  if (!(opts && opts.grain)) {
    if (askD.length > MAX_DIMS) throw new Error(`A view can group by at most ${MAX_DIMS} fields. This one uses ${askD.length}.`);
    if (askM.length > MAX_MEASURES) throw new Error(`A view can calculate at most ${MAX_MEASURES} measures. This one uses ${askM.length}.`);
  }
  const dims = askD.map((d: Dict) => Object.assign(P.dimExpr(d), { level: d.level || '' }));
  const measures = askM.map((m: Dict) => {
    if (m.expr !== undefined || m.calc !== undefined) {
      let ast;
      if (m.calc !== undefined) { const r = P.res(m.calc); if (!r || r.kind !== 'calc') throw new Error(`No calculated field "${String(m.calc).slice(0, 60)}".`); ast = r.ast; }
      else ast = engine.parse(m.expr, P.res, { rows: true });
      if (engine.info(ast).level === 'row') throw new Error(`${m.calc !== undefined ? `"${String(m.calc).slice(0, 60)}"` : 'This formula'} is calculated for each row. Use it as a field, or aggregate it, e.g. SUM.`);
      return { expr: P.sql.value(ast) };
    }
    const fn = FN.includes(m.fn) ? m.fn : 'sum';
    if (fn === 'count' && !m.col) return { expr: 'COUNT(*)' };
    const c = P.colOf(m.col);
    if ((fn === 'sum' || fn === 'avg') && c.type !== 'number') throw new Error(`"${c.label || c.name}" is not a number field. Use Count or Count distinct.`);
    return { expr: aggSql(t, fn, P.ex(c)) };
  });
  if (!measures.length && !dims.length) throw new Error('Add at least one field.');
  // opts.names: column names of the answer (a report's data file) instead of d0… / m0….
  const nm = opts && opts.names, as = (kind: string, i: string | number) => (nm && nm[kind] && nm[kind][i] ? qId(t, nm[kind][i]) : (kind === 'dims' ? 'd' : 'm') + i);
  const sel = dims.map((d: Dict, i: any) => `${d.expr} AS ${as('dims', i)}`).concat(measures.map((m: Dict, i: any) => `${m.expr} AS ${as('measures', i)}`)).join(', ');
  const having = (Array.isArray(spec.having) ? spec.having : []).slice(0, 10).map((h: Dict) => {
    const m = measures[Number(h.m)]; if (!m) return '';
    const p: any[] = [];
    if (h.min !== null && h.min !== undefined && h.min !== '' && isNumber(h.min)) p.push(`${m.expr} >= ${Number(h.min)}`);
    if (h.max !== null && h.max !== undefined && h.max !== '' && isNumber(h.max)) p.push(`${m.expr} <= ${Number(h.max)}`);
    return p.join(' AND ');
  }).filter(Boolean);
  const H = having.length ? ' HAVING ' + having.join(' AND ') : '';
  const max = Math.min(MAX_GROUPS, Math.max(1, Number(spec.limit) || MAX_GROUPS));
  if (!dims.length) return { sql: `SELECT ${sel} FROM ${P.from()}${P.W}${H}`, dims, measures, max: 1 };
  const gb = ` GROUP BY ${dims.map((d: Dict) => d.expr).join(', ')}`;
  // opts.grain: the whole answer at the dashboard's common level of detail (a report's data) — no order, no row cap here;
  // the size is checked before the report is drafted.
  if (opts && opts.grain) return { sql: `SELECT ${sel} FROM ${P.from()}${P.W}${gb}${H}`, dims, measures, max: Infinity };
  const om = spec.order && measures[Number(spec.order.m)];
  const o = om ? `${om.expr} ${spec.order.dir === 'asc' ? 'ASC' : 'DESC'}` : dims.map((d: Dict) => d.expr).join(', ');
  return { sql: limit(t, `SELECT ${sel} FROM ${P.from()}${P.W}${gb}${H} ORDER BY ${o}`, max < MAX_GROUPS ? max : MAX_GROUPS + 1), dims, measures, max };
}
/** Rows behind a view («View data»): visible columns only, the same WHERE, at most 1,000 rows. */
function compileRows(t: any, k: any, model: Dict, spec: Dict, opts: any) {
  const P = prep(t, k, model, spec, opts);
  const vis = (model.columns || []).filter((c: Dict) => !c.hidden).slice(0, 80);
  // Calculated fields the view filters on: without them the rows would not show why they are here.
  const calc = [...new Map((Array.isArray(spec.filters) ? spec.filters : []).map((f: Dict) => P.colOf(f.col)).filter((c: Dict) => c.row).map((c: Dict) => [c.name, c])).values()];
  const sel = vis.map((c: Dict) => (c.t || c.src || hasJoins(model) || c.utc ? `${P.ex(c)} AS ${qId(t, c.name)}` : qId(t, c.name))).concat(calc.map((c) => `${P.ex(c)} AS ${qId(t, c.name)}`)).join(', ');
  return { sql: limit(t, `SELECT ${sel} FROM ${P.from()}${P.W}`, MAX_ROWS + 1), cols: vis.concat(calc), max: MAX_ROWS };
}
/** Values of one field for a filter list, with row counts (the asker's row-level security + the given filters). */
function compileValues(t: any, k: any, model: any, col: any, level: any, opts: Dict) {
  return compileView(t, k, model, { dims: [{ col, level }], measures: [{ fn: 'count' }], filters: (opts && opts.filters) || [], calcs: opts && opts.calcs, limit: 1000 }, opts);
}

export { BACKSLASH, qId, qStr, qVal, isNumber, bucket, limit, split, tableRef, colType, condition, conditionExpr,
  aggSql, modelCols, fieldOf, measureAst, resolver, modelMeasure, colExpr, compileView, compileRows, compileValues, needsDate, MAX_GROUPS, MAX_ROWS, FN };
