// query/sql.ts — the SQL target of Dixi's query compiler: one place that knows every dialect.
//
// Explore's table browser (explore.js) and Models (models.js) both build their SQL here, so the same question gives
// the same SQL wherever it is asked. Nothing a person types reaches the SQL as text: names come from a checked
// catalogue or a model definition and are quoted per engine; values are escaped literals; formulas are parsed by
// query/engine.js and re-written from their syntax tree by query/rowsql.js. Every query has a LIMIT.

import type { Dict, Fn } from '../types/core.js';
import type { Named, Resolver } from '../types/view.js';
import engine = require('./engine.js');
import CO = require('./cohort.js');
import { writer } from './rowsql.js';
import { body } from './sqltext.js';
import { writings } from '../lib/samevalue.js';

// ── quoting ─────────────────────────────────────────────────────────────────────────────────────────
// Getting it wrong is either a syntax error or an injection, so it lives in ONE table.
const BACKSLASH = new Set(['mysql', 'databricks', 'bigquery', 'snowflake', 'clickhouse', 'redshift']);   // string literals use backslash escapes
/** The sources that do not compare a date with a text: the constant must say that it is a date. */
const TYPED = new Set(['trino', 'oracle']);
/** The sources where / and AVG keep the type of whole numbers or decimals and would cut the answer off: they divide as floating point. */
const DOUBLE: Dict<string> = { trino: 'DOUBLE', redshift: 'DOUBLE PRECISION' };
function qId(t: string, n: any) {
  const s = String(n);
  if (t === 'sqlserver') return '[' + s.replace(/]/g, ']]') + ']';
  if (t === 'mysql' || t === 'databricks') return '`' + s.replace(/`/g, '``') + '`';
  if (t === 'bigquery') { if (/[`\\]/.test(s)) throw new Error('Unsupported name.'); return '`' + s + '`'; }
  if ((t === 'clickhouse' && /["\\]/.test(s)) || (t === 'oracle' && /["\0]/.test(s))) throw new Error('Unsupported name.');      // ClickHouse reads a backslash inside a name; Oracle has no way to write a quotation mark in one
  return '"' + s.replace(/"/g, '""') + '"';                       // postgres, snowflake, dixi (sqlite), redshift, trino, duckdb, clickhouse, oracle
}
function qStr(t: string, v: string) {
  let s = String(v);
  // Redshift: a doubled quotation mark ends no text, whether the server reads the backslash as a sign of its own or not.
  if (BACKSLASH.has(t)) s = s.replace(/\\/g, '\\\\').replace(/'/g, t === 'redshift' ? "''" : "\\'");
  else s = s.replace(/'/g, "''");
  return (t === 'sqlserver' ? "N'" : "'") + s + "'";
}
const isNumber = (v: any) => typeof v === 'number' ? Number.isFinite(v) : /^-?\d+(\.\d+)?$/.test(String(v).trim());
function qVal(t: any, v: any, type: string) { return type === 'number' && isNumber(v) ? String(Number(v)) : type === 'date' ? qDate(t, v) : qStr(t, v); }
/** A day or a moment as a constant to compare a date column with. {{placeholder}} = a date filled in when the report is built. */
function qDate(t: any, v: any) {
  const s = String(v).trim();
  if (!TYPED.has(t)) return qStr(t, v);
  if (/^(\d{4}-\d{2}-\d{2}|\{\{\w+\}\})$/.test(s)) return `DATE '${s}'`;
  const m = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})(:\d{2}(?:\.\d{1,6})?)?Z?$/.exec(s);
  return m ? `TIMESTAMP '${m[1]} ${m[2]}${m[3] || ':00'}'` : qStr(t, v);
}
/** Date truncated to a level; the result is the first day of the period (a date, or «YYYY-MM-DD» text in SQLite). */
function bucket(t: string, col: any, b: string | number) {
  // SQLite (Data entry tables, report data) keeps dates as text, sometimes as «2026-07» without a day: complete it.
  const c = t === 'dixi' ? `(CASE WHEN length(${col}) = 7 THEN ${col} || '-01' ELSE ${col} END)` : col;
  const D: Dict = {
    day: { postgres: `CAST(${c} AS date)`, mysql: `DATE(${c})`, sqlserver: `CAST(${c} AS date)`, snowflake: `CAST(${c} AS date)`, databricks: `to_date(${c})`, bigquery: `DATE(${c})`, dixi: `date(${c})`,
      redshift: `CAST(${c} AS date)`, duckdb: `CAST(${c} AS date)`, trino: `CAST(${c} AS date)`, oracle: `TRUNC(${c})`, clickhouse: `toDate32(${c})` },
    month: { postgres: `CAST(date_trunc('month', ${c}) AS date)`, mysql: `DATE_FORMAT(${c}, '%Y-%m-01')`, sqlserver: `DATEFROMPARTS(YEAR(${c}), MONTH(${c}), 1)`,
      snowflake: `CAST(DATE_TRUNC('MONTH', ${c}) AS date)`, databricks: `to_date(date_trunc('MONTH', ${c}))`, bigquery: `DATE_TRUNC(DATE(${c}), MONTH)`, dixi: `strftime('%Y-%m-01', ${c})`,
      redshift: `CAST(date_trunc('month', ${c}) AS date)`, duckdb: `CAST(date_trunc('month', ${c}) AS date)`, trino: `CAST(date_trunc('month', ${c}) AS date)`, oracle: `TRUNC(${c}, 'MM')`, clickhouse: `makeDate32(toYear(${c}), toMonth(${c}), 1)` },
    quarter: { postgres: `CAST(date_trunc('quarter', ${c}) AS date)`, mysql: `DATE_FORMAT(MAKEDATE(YEAR(${c}), 1) + INTERVAL QUARTER(${c}) - 1 QUARTER, '%Y-%m-01')`,
      sqlserver: `DATEFROMPARTS(YEAR(${c}), (DATEPART(quarter, ${c}) - 1) * 3 + 1, 1)`, snowflake: `CAST(DATE_TRUNC('QUARTER', ${c}) AS date)`,
      databricks: `to_date(date_trunc('QUARTER', ${c}))`, bigquery: `DATE_TRUNC(DATE(${c}), QUARTER)`,
      dixi: `(strftime('%Y-', ${c}) || printf('%02d', ((CAST(strftime('%m', ${c}) AS INTEGER) - 1) / 3) * 3 + 1) || '-01')`,
      redshift: `CAST(date_trunc('quarter', ${c}) AS date)`, duckdb: `CAST(date_trunc('quarter', ${c}) AS date)`, trino: `CAST(date_trunc('quarter', ${c}) AS date)`, oracle: `TRUNC(${c}, 'Q')`, clickhouse: `makeDate32(toYear(${c}), toQuarter(${c}) * 3 - 2, 1)` },
    // Weeks start on Monday everywhere, whatever the source's own setting (1900-01-01 was a Monday).
    week: { postgres: `CAST(date_trunc('week', ${c}) AS date)`, mysql: `DATE_SUB(DATE(${c}), INTERVAL WEEKDAY(${c}) DAY)`, sqlserver: `DATEADD(day, -(DATEDIFF(day, '19000101', ${c}) % 7), CAST(${c} AS date))`,
      snowflake: `DATEADD(day, 1 - DAYOFWEEKISO(${c}), CAST(${c} AS date))`, databricks: `to_date(date_trunc('WEEK', ${c}))`, bigquery: `DATE_TRUNC(DATE(${c}), ISOWEEK)`, dixi: `date(${c}, '-6 days', 'weekday 1')`,
      redshift: `CAST(date_trunc('week', ${c}) AS date)`, duckdb: `CAST(date_trunc('week', ${c}) AS date)`, trino: `CAST(date_trunc('week', ${c}) AS date)`, oracle: `TRUNC(${c}, 'IW')`, clickhouse: `(toDate32(${c}) - (toDayOfWeek(${c}) - 1))` },
    year: { postgres: `CAST(date_trunc('year', ${c}) AS date)`, mysql: `DATE_FORMAT(${c}, '%Y-01-01')`, sqlserver: `DATEFROMPARTS(YEAR(${c}), 1, 1)`,
      snowflake: `CAST(DATE_TRUNC('YEAR', ${c}) AS date)`, databricks: `to_date(date_trunc('YEAR', ${c}))`, bigquery: `DATE_TRUNC(DATE(${c}), YEAR)`, dixi: `strftime('%Y-01-01', ${c})`,
      redshift: `CAST(date_trunc('year', ${c}) AS date)`, duckdb: `CAST(date_trunc('year', ${c}) AS date)`, trino: `CAST(date_trunc('year', ${c}) AS date)`, oracle: `TRUNC(${c}, 'YYYY')`, clickhouse: `makeDate32(toYear(${c}), 1, 1)` },
  };
  return D[b] && D[b][t] ? D[b][t] : c;
}
/** A UTC time on the clock of the installation (min = minutes from UTC). */
function shiftMinutes(t: string, c: string, min: number) {
  if (t === 'postgres' || t === 'duckdb') return `(${c} + INTERVAL '${min} minutes')`;
  if (t === 'trino') return `(${c} + INTERVAL '${min}' MINUTE)`;
  if (t === 'oracle') return `(${c} + NUMTODSINTERVAL(${min}, 'MINUTE'))`;
  if (t === 'clickhouse') return `addMinutes(${c}, ${min})`;
  if (t === 'databricks') return `(${c} + INTERVAL '${min}' MINUTE)`;
  if (t === 'mysql') return `DATE_ADD(${c}, INTERVAL ${min} MINUTE)`;
  if (t === 'bigquery') return `DATETIME_ADD(CAST(${c} AS DATETIME), INTERVAL ${min} MINUTE)`;
  if (t === 'dixi') return `datetime(${c}, '${min >= 0 ? '+' : ''}${min} minutes')`;
  return `DATEADD(minute, ${min}, ${c})`;                        // SQL Server, Snowflake, Redshift
}
function limit(t: string, sql: string, n: number) { return t === 'sqlserver' ? sql.replace(/^SELECT /, `SELECT TOP ${n} `) : t === 'oracle' ? `${sql} FETCH FIRST ${n} ROWS ONLY` : `${sql} LIMIT ${n}`; }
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
  const s = String(dt || '').toLowerCase().replace(/^(?:(?:nullable|lowcardinality)\()+/, '');       // ClickHouse: LowCardinality(Nullable(String))
  if (/^(array|map|row|struct|tuple|nested|enum)/.test(s)) return 'string';        // the types INSIDE them say nothing about the column
  if (/int|num|dec|float|double|real|money|bigint|smallint|tinyint/.test(s)) return 'number';
  if (/date|time/.test(s)) return 'date';
  if (/bool|bit/.test(s)) return 'boolean';
  return 'string';
}

// ── filters ─────────────────────────────────────────────────────────────────────────────────────────
/** A text inside LIKE, where % and _ are only characters. LIKE of Snowflake has no escape sign of its own; ^ needs no doubling in a text.
 *  For SQL Server [ is a sign too: it opens a set of characters. */
const likeText = (t: string, v: any) => String(v).replace(t === 'snowflake' ? /[%_^]/g : t === 'sqlserver' ? /[%_\\[]/g : /[%_\\]/g, (x) => (t === 'snowflake' ? '^' : '\\') + x);
const likeEscape = (t: string) => (t === 'snowflake' ? " ESCAPE '^'" : BACKSLASH.has(t) ? '' : " ESCAPE '\\'");
/** One WHERE condition. f: { op, values?, value? }; expr = the (already quoted / bucketed) column expression. */
function conditionExpr(t: string, f: Dict, expr: string, type: any) {
  // «(empty)» in a list is a value like any other: SQL needs it said apart.
  const list = (Array.isArray(f.values) ? f.values : []).slice(0, 500), none = list.some((v: any) => v === null), vals = list.filter((v: any) => v !== null);
  switch (f.op) {
    case 'in': if (none) return vals.length ? `(${expr} IN (${vals.map((v: any) => qVal(t, v, type)).join(', ')}) OR ${expr} IS NULL)` : `${expr} IS NULL`; if (!vals.length) return '1 = 0'; return `${expr} IN (${vals.map((v: any) => qVal(t, v, type)).join(', ')})`;
    case 'notin': if (none) return vals.length ? `${expr} NOT IN (${vals.map((v: any) => qVal(t, v, type)).join(', ')})` : `${expr} IS NOT NULL`; if (!vals.length) return ''; return `(${expr} NOT IN (${vals.map((v: any) => qVal(t, v, type)).join(', ')}) OR ${expr} IS NULL)`;
    case 'gte': return f.value === '' || f.value == null ? '' : `${expr} >= ${qVal(t, f.value, type)}`;
    case 'lte': return f.value === '' || f.value == null ? '' : `${expr} <= ${qVal(t, f.value, type)}`;
    // A text that starts like this, as it is written: a source can skip what it need not read, which it cannot do for LOWER(…).
    case 'prefix': return f.value ? `${expr} LIKE ${qStr(t, likeText(t, f.value) + '%')}${likeEscape(t)}` : '';
    case 'contains': {
      if (!f.value) return '';
      const lower = t === 'dixi' ? `LOWER(${expr})` : t === 'sqlserver' ? `LOWER(CAST(${expr} AS NVARCHAR(4000)))` : t === 'bigquery' ? `LOWER(CAST(${expr} AS STRING))`
        : t === 'mysql' ? `LOWER(CAST(${expr} AS CHAR))` : t === 'trino' ? `LOWER(CAST(${expr} AS VARCHAR))` : t === 'clickhouse' ? `lowerUTF8(toString(${expr}))` : `LOWER(CAST(${expr} AS VARCHAR(4000)))`;
      return `${lower} LIKE ${qStr(t, '%' + likeText(t, f.value).toLowerCase() + '%')}${likeEscape(t)}`;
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
/** Aggregate of one column in a dialect. col '' + count = number of rows. */
function aggSql(t: string, fn: string, colExpr: any) {
  if (fn === 'count' && !colExpr) return 'COUNT(*)';
  if (fn === 'countd') return `COUNT(DISTINCT ${colExpr})`;
  if (fn === 'avg' && (t === 'sqlserver')) return `AVG(CAST(${colExpr} AS FLOAT))`;
  if (fn === 'avg' && DOUBLE[t]) return `AVG(CAST(${colExpr} AS ${DOUBLE[t]}))`;
  if (fn === 'avg' && t === 'dixi') return `AVG(${colExpr} * 1.0)`;
  if (fn === 'stdev') return `${t === 'sqlserver' ? 'STDEV' : 'STDDEV_SAMP'}(${colExpr})`;
  if (fn === 'ss') return `(${t === 'sqlserver' ? 'VAR' : 'VAR_SAMP'}(${colExpr}) * (COUNT(${colExpr}) - 1))`;         // squared distances to the mean (query/grain.ts)
  const p = engine.share(fn);
  if (p !== null) {
    if (t === 'databricks') return `PERCENTILE(${colExpr}, ${p})`;
    if (t === 'postgres') return `PERCENTILE_CONT(${p}) WITHIN GROUP (ORDER BY CAST(${colExpr} AS DOUBLE PRECISION))`;
    if (t === 'clickhouse') return `quantileExactInclusive(${p})(toFloat64(${colExpr}))`;
    if (t === 'duckdb') return `PERCENTILE_CONT(${p}) WITHIN GROUP (ORDER BY CAST(${colExpr} AS DOUBLE))`;       // of decimals it would cut the digits off
    if (t === 'snowflake' || t === 'oracle') return `PERCENTILE_CONT(${p}) WITHIN GROUP (ORDER BY ${colExpr})`;
    if (t === 'bigquery') {                                       // PERCENTILE_CONT is a window function only, APPROX_QUANTILES is not exact
      const at = `(COUNT(${colExpr}) - 1) * ${p}`, item = (f: string) => `ARRAY_AGG(CAST(${colExpr} AS FLOAT64) IGNORE NULLS ORDER BY CAST(${colExpr} AS FLOAT64))[SAFE_OFFSET(CAST(${f}(${at}) AS INT64))]`;
      return `(${item('FLOOR')} + (${item('CEIL')} - ${item('FLOOR')}) * (${at} - FLOOR(${at})))`;
    }
    throw new Error('A percentile needs the ranks of a sub-query here.');       // ranked() below
  }
  return `${fn.toUpperCase()}(${colExpr})`;
}
/** MySQL, SQL Server and SQLite have no such aggregate, Trino only an approximate one, and Redshift takes one per query: the rows are ranked in a sub-query first. */
const RANKED = new Set(['mysql', 'sqlserver', 'dixi', 'trino', 'redshift']);
const byRank = (t: string, fn: string) => (engine.share(fn) !== null ? RANKED.has(t) : t === 'dixi' && (fn === 'stdev' || fn === 'ss'));
/** The aggregates of a query over ranked rows. by = the SQL of its dimensions → { agg(t, fn, SQL of a value), cols(): what the sub-query selects }.
 *  Rank r of n values, share p: the place is (n - 1) × p + 1; the one or two values next to it weigh 1 - distance. */
function ranked(t: string, by: string[]) {
  const cols = new Map<string, string>(), col = (sql: string, kind = 'v') => { if (!cols.has(sql)) cols.set(sql, kind + cols.size); return cols.get(sql); };
  const over = (more?: string) => { const l = by.concat(more || []); return l.length ? `PARTITION BY ${l.join(', ')}` : ''; };
  return {
    cols: () => [...cols].map(([sql, name]) => `${sql} AS ${name}`),
    agg: (_t: string, fn: string, x: any) => {
      if (fn === 'count' && !x) return 'COUNT(*)';
      const v = col(x), p = engine.share(fn);
      if (p !== null) {
        const r = col(`ROW_NUMBER() OVER (${over(`CASE WHEN ${x} IS NULL THEN 1 ELSE 0 END`)} ORDER BY ${x})`, 'r'), n = col(`COUNT(${x}) OVER (${over()})`, 'n');
        const far = `ABS(${r} - 1 - (${n} - 1) * ${t === 'mysql' || t === 'trino' ? p + 'e0' : t === 'redshift' ? `CAST(${p} AS DOUBLE PRECISION)` : t === 'sqlserver' ? `CAST(${p} AS FLOAT)` : p})`;
        return `SUM(CASE WHEN ${v} IS NOT NULL AND ${far} < 1 THEN ${v} * (1 - ${far}) END)`;
      }
      if (!byRank(t, fn)) return aggSql(t, fn, v);
      const u = col(`AVG(${x} * 1.0) OVER (${over()})`, 'u'), d = `SUM((${v} - ${u}) * (${v} - ${u}))`;
      return fn === 'ss' ? d : `SQRT(${d} / NULLIF(COUNT(${v}) - 1, 0))`;
    },
  };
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
/** The aggregation of a request; sum when none is given. An unknown one is refused: a total under the name of something else would be believed. */
function fnOf(fn: any, parts?: boolean) { if (!fn) return 'sum'; if (engine.isFn(fn) || (parts && fn === 'ss')) return fn; throw new Error(`Unknown aggregation "${String(fn).slice(0, 20)}".`); }
/** The formula of a measure of a request, as a tree ({ col, fn } | { calc } | { expr }). */
function measureAst(model: any, calcs: any, m: Dict) {
  const res = resolver(model, (Array.isArray(calcs) ? calcs : []).slice(0, 50));
  if (m.expr !== undefined) return engine.parse(m.expr, res, { rows: true });
  if (m.calc !== undefined) { const r = res(m.calc); if (!r || r.kind !== 'calc') throw new Error(`No calculated field "${String(m.calc).slice(0, 60)}".`); return r.ast; }
  const fn = fnOf(m.fn); if (fn === 'count' && !m.col) return { t: 'agg', fn, col: null };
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
function prep(t: any, k: any, model: Dict, spec: Dict, opts: Dict, agg?: Fn) {
  opts = opts || {};
  const cols = modelCols(model), res = resolver(model, (Array.isArray(spec.calcs) ? spec.calcs : []).slice(0, opts.grain ? 500 : 50));
  const colOf = (n: any) => { const c = fieldOf(cols, res, n); if (!c) throw new Error(`No field "${String(n).slice(0, 60)}" in this model.`); return c; };
  // Every column expression goes through ex(): it notes the dimension tables the query needs, and writes out calculated fields.
  // A column declared «times are in UTC» is read on the installation's clock (opts.utcMin), in every place alike.
  const used = new Set<any>(), raw = (c: Dict) => { if (c.t) used.add(c.t); return colExpr(t, model, c); };
  const ex = (c: Dict) => (c.row ? sql.field(c.row) : c.utc && opts.utcMin ? shiftMinutes(t, raw(c), opts.utcMin) : raw(c));
  const day = opts.today instanceof Date ? opts.today.toISOString().slice(0, 10) : new Date().toISOString().slice(0, 10);
  const sql = writer({ t, double: DOUBLE[t], qStr, bucket, aggSql: agg || aggSql, col: (n: any) => ex(colOf(n)), today: opts.relPh ? '{{run_date}}' : day });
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
    where.push(opts.scope.length ? `${ex(rc)} IN (${opts.scope.flatMap(writings).map((v: any) => qVal(t, v, rc.type)).join(', ')})` : '1 = 0');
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
      where.push(`${ex(c)} >= ${back ? sql.value({ t: 'call', fn: 'DATEADD', args: [{ t: 'str', v: 'month' }, { t: 'num', v: -back }, { t: 'date', v: from }] }) : qDate(t, from)} AND ${ex(c)} < ${qDate(t, to)}`);
      // On the column itself too, a day wider: a source can skip partitions only when the column stands alone.
      if (c.utc && opts.utcMin && !opts.relPh) where.push(`${raw(c)} >= ${qDate(t, engine.shiftLevel(back ? engine.addDate(from, 'month', -back) : from, 'day', -1))} AND ${raw(c)} < ${qDate(t, engine.shiftLevel(to, 'day', 1))}`);
      continue;
    }
    if (f.op === 'span') {                                       // from ≤ x < to, either may be open (query/timecalc.js)
      const c = colOf(f.col), day = (v: any) => { const d = engine.isoDay(v); if (!d) throw new Error('Invalid date.'); return d; };
      if (c.type !== 'date') throw new Error(`"${c.label || c.name}" is not a date.`);
      if (f.from) where.push(`${ex(c)} >= ${qDate(t, day(f.from))}`);
      if (f.to) where.push(`${ex(c)} < ${qDate(t, day(f.to))}`);
      if (c.utc && opts.utcMin) { if (f.from) where.push(`${raw(c)} >= ${qDate(t, engine.shiftLevel(day(f.from), 'day', -1))}`); if (f.to) where.push(`${raw(c)} < ${qDate(t, engine.shiftLevel(day(f.to), 'day', 1))}`); }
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
/** The aggregations a formula uses. */
function totalsOf(n: any): string[] { return n.t === 'agg' ? [n.fn] : engine.kids(n).flatMap(totalsOf); }
/**
 * Compile a view spec on a model to SQL.
 *   spec = { dims: [{ col, level? }], measures: [{ col, fn } | { calc } | { expr }], calcs?: [{ name, expr }] (local),
 *            filters: [{ col, level?, op, values?, value?, rel? }], having: [{ m, min?, max? }], order?: { m, dir }, limit? }
 *   opts = { scope: null | [values] (row-level security of the asker), today?: Date,
 *            grain?, names?: { dims: [..], measures: [..] }, relPh? (relative dates as {{rel_*}} placeholders) }
 * → { sql, dims, measures, max }
 */
function compileView(t: any, k: any, model: Dict, spec: Dict, opts: Dict) {
  if (spec.cohort && !(opts && opts.grain)) return compileCohort(t, k, model, spec, opts);
  let rank: ReturnType<typeof ranked> | null = null;
  const total = (t1: string, fn: string, x: any) => (rank ? rank.agg(t1, fn, x) : aggSql(t1, fn, x));
  const P = prep(t, k, model, spec, opts, total), askD = Array.isArray(spec.dims) ? spec.dims : [], askM = Array.isArray(spec.measures) ? spec.measures : [];
  // Too many is an error, never a silent cut: an answer with columns missing would be read as if it were complete. A report's
  // data (opts.grain) holds what all its charts need; its size is checked in rows (dash-report.js).
  if (!(opts && opts.grain)) {
    if (askD.length > MAX_DIMS) throw new Error(`A view can group by at most ${MAX_DIMS} fields. This one uses ${askD.length}.`);
    if (askM.length > MAX_MEASURES) throw new Error(`A view can calculate at most ${MAX_MEASURES} measures. This one uses ${askM.length}.`);
  }
  const dims = askD.map((d: Dict) => Object.assign(P.dimExpr(d), { level: d.level || '' }));
  const asked = askM.map((m: Dict) => {
    if (m.expr !== undefined || m.calc !== undefined) {
      let ast: any;
      if (m.calc !== undefined) { const r = P.res(m.calc); if (!r || r.kind !== 'calc') throw new Error(`No calculated field "${String(m.calc).slice(0, 60)}".`); ast = r.ast; }
      else ast = engine.parse(m.expr, P.res, { rows: true, parts: !!(opts && opts.grain) });
      if (engine.info(ast).level === 'row') throw new Error(`${m.calc !== undefined ? `"${String(m.calc).slice(0, 60)}"` : 'This formula'} is calculated for each row. Use it as a field, or aggregate it, e.g. SUM.`);
      return { ast, fns: totalsOf(ast), sql: () => P.sql.value(ast) };
    }
    const fn = fnOf(m.fn, !!(opts && opts.grain));
    if (fn === 'count' && !m.col) return { ast: { t: 'agg', fn, col: null }, fns: [fn], sql: () => 'COUNT(*)' };
    const c = P.colOf(m.col);
    if (engine.ofNumbers(fn) && c.type !== 'number') throw new Error(`"${c.label || c.name}" is not a number field. Use Count or Count distinct.`);
    return { ast: c.row ? { t: 'agg', fn, row: c.row } : { t: 'agg', fn, col: c.name }, fns: [fn], sql: () => total(t, fn, P.ex(c)) };
  });
  if (asked.some((m: Dict) => engine.hasPer(m.ast))) return compilePer(t, k, model, spec, opts || {}, dims, asked.map((m: Dict) => m.ast));
  // Ranks need the rows of each group side by side: the query then reads a sub-query with the dimensions, the values and their ranks.
  const by = dims.map((d: Dict) => d.expr);
  if (asked.some((m: Dict) => m.fns.some((fn: string) => byRank(t, fn)))) { rank = ranked(t, by); dims.forEach((d: Dict, i: number) => { d.expr = 'd' + i; }); }
  const measures = asked.map((m: Dict) => ({ expr: m.sql() }));
  if (!measures.length && !dims.length) throw new Error('Add at least one field.');
  const from = () => (rank ? ` FROM (SELECT ${by.map((d: string, i: number) => `${d} AS d${i}`).concat(rank.cols()).join(', ')} FROM ${P.from()}${P.W}) dixi_r` : ` FROM ${P.from()}${P.W}`);
  // opts.names: column names of the answer (a report's data file) instead of d0… / m0….
  const nm = opts && opts.names, as = (kind: string, i: string | number) => (nm && nm[kind] && nm[kind][i] ? qId(t, nm[kind][i]) : (kind === 'dims' ? 'd' : 'm') + i);
  const sel = dims.map((d: Dict, i: any) => `${d.expr} AS ${as('dims', i)}`).concat(measures.map((m: Dict, i: any) => `${m.expr} AS ${as('measures', i)}`)).join(', ');
  const having = limitsOf(spec, measures);
  const H = having.length ? ' HAVING ' + having.join(' AND ') : '';
  const max = Math.min(MAX_GROUPS, Math.max(1, Number(spec.limit) || MAX_GROUPS));
  if (!dims.length) return { sql: `SELECT ${sel}${from()}${H}`, dims, measures, max: 1 };
  const gb = ` GROUP BY ${dims.map((d: Dict) => d.expr).join(', ')}`;
  // opts.grain: the whole answer at the dashboard's common level of detail (a report's data) — no order, no row cap here;
  // the size is checked before the report is drafted.
  if (opts && opts.grain) return { sql: `SELECT ${sel}${from()}${gb}${H}`, dims, measures, max: Infinity };
  const om = spec.order && measures[Number(spec.order.m)];
  const o = om ? `${om.expr} ${spec.order.dir === 'asc' ? 'ASC' : 'DESC'}` : dims.map((d: Dict) => d.expr).join(', ');
  return { sql: limit(t, `SELECT ${sel}${from()}${gb}${H} ORDER BY ${o}`, max < MAX_GROUPS ? max : MAX_GROUPS + 1), dims, measures, max };
}
/** The limits on measures, as conditions. */
function limitsOf(spec: Dict, measures: Dict[]): string[] {
  return (Array.isArray(spec.having) ? spec.having : []).slice(0, 10).map((h: Dict) => {
    const m = measures[Number(h.m)]; if (!m) return '';
    const p: any[] = [];
    if (h.min !== null && h.min !== undefined && h.min !== '' && isNumber(h.min)) p.push(`${m.expr} >= ${Number(h.min)}`);
    if (h.max !== null && h.max !== undefined && h.max !== '' && isNumber(h.max)) p.push(`${m.expr} <= ${Number(h.max)}`);
    return p.join(' AND ');
  }).filter(Boolean);
}
const MOST_PER = 3;
/** A view with totals of totals, AVG(PER([Customer ID], SUM([Revenue]))). Each set of PER fields is a query of its own, over the same
 *  rows: grouped by the fields of the view and of PER first, then by those of the view. The ordinary totals are one more. The answers
 *  are put under each other and folded into one line per group, so an empty group value needs no join; the formulas come last. */
function compilePer(t: any, k: any, model: Dict, spec: Dict, opts: Dict, dims: Dict[], asts: any[]): Dict {
  const q = (n: string) => qId(t, n), D = dims.map((_d: Dict, i: number) => q('d' + i)), calcs = (Array.isArray(spec.calcs) ? spec.calcs : []).slice(0, opts.grain ? 500 : 50);
  const sets = new Map<string, { by: any[]; inner: any[]; outs: Dict[] }>(), parts = new Map<string, string>(); sets.set('', { by: [], inner: [], outs: [] });
  const place = (list: any[], ast: any) => { const x = engine.unparse(ast); let i = list.findIndex((y: any) => engine.unparse(y) === x); if (i < 0) i = list.push(ast) - 1; return i; };
  const part = (n: any): any => {
    const id = n.each || n.row || n.col ? engine.unparse(n) : 'rows', at = n.each ? n.each.by.map((b: any) => engine.unparse(b)).join('|') : '';
    if (!parts.has(id)) {
      parts.set(id, 'p' + parts.size);
      if (!sets.has(at)) sets.set(at, { by: n.each.by, inner: [], outs: [] });
      const s = sets.get(at)!; s.outs.push({ name: parts.get(id), fn: n.fn, n, x: n.each ? 'x' + place(s.inner, n.each.a) : '' });
    }
    return { t: 'col', col: parts.get(id), type: 'number' };
  };
  const trees = asts.map((a) => engine.mapTotals(a, part)), used = [...sets.values()].filter((s) => s.outs.length);
  if (sets.size - 1 > MOST_PER) throw new Error(`A view can use PER with at most ${MOST_PER} different sets of fields. This one uses ${sets.size - 1}.`);
  const inner = (more: any[], measures: any[], own: any[], names: string[]) => compileView(t, k, model, { dims: (spec.dims || []).concat(more), measures, filters: spec.filters, calcs: calcs.concat(own) },
    Object.assign({}, opts, { grain: true, names: { dims: D.map((_d, i) => 'd' + i).concat(more.map((_m, i) => 'e' + i)), measures: names } })).sql;
  const lines = used.map((s) => {
    if (!s.by.length) return inner([], s.outs.map(({ n }) => (n.row ? { expr: engine.unparse(n) } : n.col ? { col: n.col, fn: n.fn } : { fn: 'count' })), [], s.outs.map((o) => o.name));
    const own: any[] = [], text: boolean[] = [], by = s.by.map((b: any) => {
      const type = engine.info(b).type; text.push(type === 'string');
      if (b.t === 'col') return { col: b.col, level: type === 'date' ? 'day' : undefined };
      own.push({ name: 'dixi per ' + own.length, expr: engine.unparse(b) }); return { col: own[own.length - 1].name };
    });
    const some = by.map((_b: any, i: number) => `${q('e' + i)} IS NOT NULL${text[i] && t !== 'oracle' ? ` AND ${q('e' + i)} <> ''` : ''}`).join(' AND ');           // a row without a customer belongs to nobody
    const rank = s.outs.some((o) => byRank(t, o.fn)) ? ranked(t, D) : null, from = `(${inner(by, s.inner.map((a) => ({ expr: engine.unparse(a) })), own, s.inner.map((_a, i) => 'x' + i))}) dixi_e`;
    const sel = D.concat(s.outs.map((o) => { const x = `CASE WHEN ${some} THEN ${q(o.x)} END`; return `${rank ? rank.agg(t, o.fn, x) : aggSql(t, o.fn, x)} AS ${q(o.name)}`; })).join(', ');
    return `SELECT ${sel} FROM ${rank ? `(SELECT ${D.concat(rank.cols()).join(', ')} FROM ${from}) dixi_r` : from}${D.length ? ` GROUP BY ${D.join(', ')}` : ''}`;
  });
  // An ordinary total can be a date or a text, and its query stands first: NULL then takes its type. A total of totals is a number.
  const all = used.flatMap((s) => s.outs.map((o) => ({ s, name: o.name }))), from = lines.length === 1 ? `(${lines[0]}) dixi_p`
    : `(SELECT ${D.concat(all.map((o) => `MAX(${q(o.name)}) AS ${q(o.name)}`)).join(', ')} FROM (${lines.map((l, i) => `SELECT ${D.concat(all.map((o) => (o.s === used[i] ? q(o.name) : `${o.s.by.length ? 'NULLIF(1, 1)' : 'NULL'} AS ${q(o.name)}`))).join(', ')} FROM (${l}) dixi_l`).join(' UNION ALL ')}) dixi_u${D.length ? ` GROUP BY ${D.join(', ')}` : ''}) dixi_p`;
  const write = writer({ t, double: DOUBLE[t], qStr, bucket, aggSql, col: q, today: opts.relPh ? '{{run_date}}' : (opts.today instanceof Date ? opts.today : new Date()).toISOString().slice(0, 10) }), measures = trees.map((a) => ({ expr: write.value(a) }));
  const nm = opts.names, as = (kind: string, i: number) => (nm && nm[kind] && nm[kind][i] ? q(nm[kind][i]) : (kind === 'dims' ? 'd' : 'm') + i), W = limitsOf(spec, measures), out = { dims, measures };
  const sel = `SELECT ${D.map((d, i) => `${d} AS ${as('dims', i)}`).concat(measures.map((m, i) => `${m.expr} AS ${as('measures', i)}`)).join(', ')} FROM ${from}${W.length ? ` WHERE ${W.join(' AND ')}` : ''}`;
  if (!D.length) return Object.assign(out, { sql: sel, max: 1 }); if (opts.grain) return Object.assign(out, { sql: sel, max: Infinity });
  const max = Math.min(MAX_GROUPS, Math.max(1, Number(spec.limit) || MAX_GROUPS)), om = spec.order && measures[Number(spec.order.m)];
  return Object.assign(out, { sql: limit(t, `${sel} ORDER BY ${om ? `${om.expr} ${spec.order.dir === 'asc' ? 'ASC' : 'DESC'}` : D.join(', ')}`, max < MAX_GROUPS ? max : MAX_GROUPS + 1), max });
}
/** A cohort view (query/cohort.ts): the rows with the first period of their customer, grouped by it and by their own period.
 *  Row-level security and the filters on rows stand inside, so nobody learns when a customer of another region began. */
function compileCohort(t: any, k: any, model: Dict, spec: Dict, opts: Dict) {
  const c = spec.cohort || {}, lv = String(c.level || ''), cols = modelCols(model), res = resolver(model, (Array.isArray(spec.calcs) ? spec.calcs : []).slice(0, 50));
  if (!CO.LEVELS.includes(lv)) throw new Error(`Unknown date level "${lv.slice(0, 12)}".`);
  const nameOf = (n: any) => { const f = fieldOf(cols, res, n); return f ? f.name : String(n); };
  const F = CO.split({ cohort: c, filters: Array.isArray(spec.filters) ? spec.filters.slice(0, 40) : [] } as any, nameOf, model.dateFilter);
  if (Array.isArray(spec.having) && spec.having.length) throw new Error('A filter on a measure is not available in a cohort. Remove it.');
  if ((spec.measures || []).some((m: Dict) => m && (m.cmp || m.over))) throw new Error('A cohort needs the measure itself, without a comparison or a table calculation.');
  // The innermost query gives a name to every value the measures read; ranks, when needed, stand on top of it.
  const vals = new Map<string, string>(), val = (x: any) => { if (!x) return x; if (!vals.has(x)) vals.set(x, 'x' + vals.size); return vals.get(x); };
  const asts = (Array.isArray(spec.measures) ? spec.measures : []).slice(0, MAX_MEASURES).map((m: Dict) => measureAst(model, spec.calcs, m)); if (asts.some((a: any) => engine.hasPer(a))) throw new Error('PER is not available in a cohort. Use a measure without it.');
  const rank = asts.some((a: any) => totalsOf(a).some((fn) => byRank(t, fn))) ? ranked(t, ['c', 'p']) : null;
  const P = prep(t, k, model, { filters: F.rows, calcs: spec.calcs }, opts, (_t: string, fn: string, x: any) => (rank ? rank.agg(t, fn, val(x)) : aggSql(t, fn, val(x))));
  const who = P.colOf(c.id), id = P.ex(who), date = P.dimExpr({ col: c.date, level: lv }).expr;
  const ms = asts.map((a: any) => { if (engine.info(a).level === 'row') throw new Error('This formula is calculated for each row. Use it as a field, or aggregate it, e.g. SUM.'); return P.sql.value(a); });
  // An empty text IS NULL to Oracle; there «<> ''» would be true for no row at all (also in compilePer).
  const some = [`${id} IS NOT NULL`].concat(who.type === 'string' && t !== 'oracle' ? `${id} <> ''` : [], `${date} IS NOT NULL`).join(' AND ');
  let from = `(SELECT ${[`${date} AS p`, `MIN(${date}) OVER (PARTITION BY ${id}) AS c`].concat([...vals].map(([x, n]) => `${x} AS ${n}`)).join(', ')} FROM ${P.from()}${P.W ? `${P.W} AND ${some}` : ` WHERE ${some}`}) dixi_c`;
  if (rank) from = `(SELECT ${['c', 'p'].concat(rank.cols()).join(', ')} FROM ${from}) dixi_r`;
  const all = `SELECT c AS d0, p AS d1, ${ms.map((m: any, i: number) => `${m} AS m${i}`).concat('MIN(c) OVER () AS lo', 'MAX(p) OVER () AS hi').join(', ')} FROM ${from} GROUP BY c, p`;
  const W = CO.starts(F.dates, lv, opts && opts.today).flatMap((s) => {
    if (s.op === 'span') return [s.from ? `d0 >= ${qDate(t, s.from)}` : '', s.to ? `d0 < ${qDate(t, s.to)}` : ''];
    const part = engine.PARTS.includes(s.level!); return conditionExpr(t, s, part ? P.sql.part(s.level!, 'd0') : s.level === lv ? 'd0' : bucket(t, 'd0', s.level!), part ? 'number' : 'date');
  }).filter(Boolean);
  // The latest first: were there too many, the oldest cohorts would be the ones left out.
  return { sql: limit(t, `SELECT d0, d1, ${ms.map((_m: any, i: number) => 'm' + i).concat('lo', 'hi').join(', ')} FROM (${all}) dixi_g${W.length ? ` WHERE ${W.join(' AND ')}` : ''} ORDER BY d0 DESC, d1`, MAX_GROUPS + 1), dims: [], measures: ms.map((expr: any) => ({ expr })), max: MAX_GROUPS };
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
/** Columns of a model as a table of their own, without a filter or a limit: query/detail.ts puts both around it. raw: the date column that is
 *  also given as it is stored, under the name rawName, when the clock of the installation moves it. → { sql, cols, raw } */
function compileColumns(t: string, k: any, model: Dict, names: string[], opts: { utcMin?: number, raw?: string, rawName?: string }) {
  const used = new Set<any>(), plain = (c: Dict) => { if (c.t) used.add(c.t); return colExpr(t, model, c); }, moved = (c: Dict) => !!(c.utc && opts.utcMin);
  const cols = names.map((n) => { const c = (model.columns || []).find((x: Dict) => x.name === n); if (!c) throw new Error(`No field "${String(n).slice(0, 60)}" in this model.`); return c; });
  const sel = cols.map((c) => `${moved(c) ? shiftMinutes(t, plain(c), opts.utcMin!) : plain(c)} AS ${qId(t, c.name)}`), r = opts.raw && cols.find((c) => c.name === opts.raw && moved(c));
  if (r) sel.push(`${plain(r)} AS ${qId(t, opts.rawName)}`);
  return { sql: `SELECT ${sel.join(', ')} FROM ${modelMeasure(t, k, model, used)}`, cols, raw: !!r };
}
/** Values of one field for a filter list, with row counts (the asker's row-level security + the given filters). */
function compileValues(t: any, k: any, model: any, col: any, level: any, opts: Dict) {
  return compileView(t, k, model, { dims: [{ col, level }], measures: [{ fn: 'count' }], filters: (opts && opts.filters) || [], calcs: opts && opts.calcs, limit: 1000 }, opts);
}

export { BACKSLASH, TYPED, DOUBLE, qId, qStr, qVal, qDate, isNumber, bucket, limit, split, tableRef, colType, condition, conditionExpr,
  aggSql, modelCols, fieldOf, measureAst, resolver, modelMeasure, colExpr, compileView, compileRows, compileColumns, compileValues, needsDate, MAX_GROUPS, MAX_ROWS };
