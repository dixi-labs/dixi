// lineage.ts — reads ONE SELECT and says where its rows come from: the tables, how they are joined, and what one result
// row stands for (the report data model design notes, D1).
//
// Also: how each result column is calculated («SUM(fact_sales.net_amount)») and which rows the WHERE keeps (D2).
//
// Rules:
//   • It only describes. Nothing here decides what runs, so a query it cannot read costs a blank panel, not a failed build.
//   • It never guesses. Something it does not understand → { ok: false } or a join it leaves out and counts in `skipped`.
//   • SQL names the key of a join but cannot prove that the key is unique. Each join therefore carries the text of two
//     small SELECTs (`check.right`, `check.left`) that list repeated keys; sources.js runs them at the source. They are
//     cut from the query's own text (aliases, WITH parts and filters included), so they ask about exactly what is joined.
//
// Dialects: BigQuery, Databricks, Snowflake, PostgreSQL, MySQL, SQL Server, ClickHouse, Redshift, Oracle, Trino / Athena, DuckDB (files), and Dixi's own tables (SQLite).

import type { Dict, Fn } from '../types/core.js';
const HASH_COMMENT = new Set<string | undefined>(['bigquery', 'mysql', 'clickhouse']);
const DQ_STRING = new Set<string | undefined>(['bigquery', 'mysql', 'databricks']);      // "…" is text there, a name everywhere else
const BACKSLASH = new Set<string | undefined>(['bigquery', 'mysql', 'databricks', 'snowflake', 'clickhouse', 'redshift']);
const MAX = 200000;

class Unread extends Error {}
const bad = (m: string | undefined) => { throw new Unread(m); };

// ── words ───────────────────────────────────────────────────────────────────────────────────────
/** → [{ k: 'w' word | 'q' quoted name | 's' text | 'n' number or {{placeholder}} | 'o' sign, v, u, a, b }] */
function tokens(sql: string, type: string): Token[] {
  const T: Token[] = [], n = sql.length;
  const until = (i: number, q: any, esc: boolean) => {                            // end of a quoted run that starts at i
    for (let p = i + 1; p < n; p++) {
      if (esc && sql[p] === '\\') { p++; continue; }
      if (sql[p] === q) { if (sql[p + 1] === q) { p++; continue; } return p + 1; }
    }
    return bad('unclosed quotation mark');
  };
  let i = 0;
  while (i < n) {
    const c = sql[i];
    if (/\s/.test(c)) { i++; continue; }
    if ((c === '-' && sql[i + 1] === '-') || (c === '#' && HASH_COMMENT.has(type))) { const e = sql.indexOf('\n', i); i = e < 0 ? n : e; continue; }
    if (c === '/' && sql[i + 1] === '*') { const e = sql.indexOf('*/', i + 2); if (e < 0) bad('unclosed comment'); i = e + 2; continue; }
    const a = i;
    if (c === '{' && sql[i + 1] === '{') { const e = sql.indexOf('}}', i); if (e < 0) bad('unclosed {{placeholder}}'); i = e + 2; T.push({ k: 'n', v: sql.slice(a, i), a, b: i }); continue; }
    if (type === 'bigquery' && (sql.startsWith("'''", i) || sql.startsWith('"""', i))) {
      const e = sql.indexOf(sql.slice(i, i + 3), i + 3); if (e < 0) bad('unclosed quotation mark');
      i = e + 3; T.push({ k: 's', v: sql.slice(a, i), a, b: i }); continue;
    }
    if (c === "'" || (c === '"' && DQ_STRING.has(type))) { i = until(i, c, BACKSLASH.has(type)); T.push({ k: 's', v: sql.slice(a, i), a, b: i }); continue; }
    if (c === '$' && (type === 'postgres' || type === 'snowflake' || type === 'duckdb' || type === 'clickhouse')) {
      const m = /^\$[A-Za-z_]*\$/.exec(sql.slice(i, i + 40));
      if (m) { const e = sql.indexOf(m[0], i + m[0].length); if (e < 0) bad('unclosed quotation mark'); i = e + m[0].length; T.push({ k: 's', v: sql.slice(a, i), a, b: i }); continue; }
    }
    if (c === '"' || c === '`') { i = until(i, c, false); T.push({ k: 'q', v: sql.slice(a + 1, i - 1).split(c + c).join(c), a, b: i }); continue; }
    if (c === '[' && type === 'sqlserver') { const e = sql.indexOf(']', i); if (e < 0) bad('unclosed [name]'); i = e + 1; T.push({ k: 'q', v: sql.slice(a + 1, e), a, b: i }); continue; }
    let m = /^(?:\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|\.\d+)/.exec(sql.slice(i, i + 60));
    if (m && !(c === '.' && T.length && /[wq]/.test(T[T.length - 1].k))) { i += m[0].length; T.push({ k: 'n', v: m[0], a, b: i }); continue; }
    m = /^[\p{L}_@#$][\p{L}\p{N}_@#$]*/u.exec(sql.slice(i, i + 300));
    if (m) { i += m[0].length; T.push({ k: 'w', v: m[0], u: m[0].toUpperCase(), a, b: i }); continue; }
    i++; T.push({ k: 'o', v: c, a, b: i });
  }
  return T;
}

const STOP = new Set<string | undefined>(['ON', 'USING', 'JOIN', 'LEFT', 'RIGHT', 'FULL', 'INNER', 'CROSS', 'NATURAL', 'OUTER', 'SEMI', 'ANTI', 'ASOF', 'GLOBAL', 'STRAIGHT_JOIN',
  'WHERE', 'GROUP', 'HAVING', 'ORDER', 'LIMIT', 'OFFSET', 'FETCH', 'QUALIFY', 'WINDOW', 'UNION', 'INTERSECT', 'EXCEPT', 'MINUS', 'FOR', 'WITH', 'TABLESAMPLE', 'SAMPLE',
  'PIVOT', 'UNPIVOT', 'LATERAL', 'MATCH_RECOGNIZE', 'USE', 'FORCE', 'IGNORE', 'OPTION', 'CLUSTER', 'DISTRIBUTE', 'SORT', 'AT', 'BEFORE', 'CONNECT', 'START']);
const JOINISH = new Set<string | undefined>(['JOIN', 'LEFT', 'RIGHT', 'FULL', 'INNER', 'CROSS', 'NATURAL', 'ASOF', 'GLOBAL', 'STRAIGHT_JOIN', 'SEMI', 'ANTI']);
const PLAIN = new Set<string | undefined>(['AND', 'OR', 'NOT', 'NULL', 'IS', 'IN', 'TRUE', 'FALSE', 'BETWEEN', 'LIKE', 'ILIKE', 'DATE', 'TIMESTAMP', 'DATETIME', 'TIME', 'CASE', 'WHEN', 'THEN',
  'ELSE', 'END', 'INTERVAL', 'CURRENT_DATE', 'CURRENT_TIMESTAMP', 'AS', 'STRING', 'VARCHAR', 'CHAR', 'TEXT', 'INT', 'INT64', 'INTEGER', 'BIGINT', 'SMALLINT', 'NUMERIC',
  'DECIMAL', 'FLOAT', 'FLOAT64', 'DOUBLE', 'REAL', 'BOOLEAN', 'BOOL', 'DAY', 'WEEK', 'MONTH', 'QUARTER', 'YEAR', 'HOUR', 'MINUTE', 'SECOND', 'DISTINCT', 'FROM', 'ESCAPE', 'N']);
const AGG = new Set<string | undefined>(['SUM', 'COUNT', 'AVG', 'MIN', 'MAX', 'COUNTIF', 'COUNT_IF', 'APPROX_COUNT_DISTINCT', 'ANY_VALUE', 'STRING_AGG', 'ARRAY_AGG', 'LISTAGG', 'GROUP_CONCAT',
  'STDDEV', 'VARIANCE', 'MEDIAN', 'PERCENTILE_CONT', 'PERCENTILE_DISC', 'MAX_BY', 'MIN_BY', 'COUNT_BIG', 'SUMIF']);

// ── one query ───────────────────────────────────────────────────────────────────────────────────
function read(sql: any, type: any): Dict {
  sql = String(sql || '');
  if (sql.length > MAX) return { ok: false, note: 'the query exceeds 200,000 characters' };
  try { return new Reader(sql, type).run(); } catch (e) {
    if (e instanceof Unread) return { ok: false, note: e.message };
    return { ok: false, note: 'unsupported query structure' };
  }
}

/** One word of the SQL: kind, value, upper case value (words only), start and end in the text. */
interface Token { k: 'w' | 'q' | 's' | 'n' | 'o'; v: string; u?: string; a: number; b: number }

class Reader {
  sql: string; type: string;
  T: Token[]; M: number[];                                   // M: opening bracket → its closing one
  tables: Map<string, Dict>; joins: Dict[]; filters: any[];
  skipped: number; depth: number;
  constructor(sql: string, type: string) {
    this.sql = sql; this.type = type;
    this.T = tokens(sql, type);
    while (this.T.length && this.T[this.T.length - 1].v === ';' && this.T[this.T.length - 1].k === 'o') this.T.pop();
    if (this.T.some((t: Dict) => t.k === 'o' && t.v === ';')) bad('multiple statements');
    this.M = []; const st: any[] = [];
    this.T.forEach((t: Dict, i: any) => {
      if (t.k !== 'o') return;
      if ('([{'.includes(t.v)) st.push(i);
      else if (')]}'.includes(t.v)) { const o = st.pop(); if (o === undefined || '([{'.indexOf(this.T[o].v) !== ')]}'.indexOf(t.v)) bad('unbalanced brackets'); this.M[o] = i; }
    });
    if (st.length) bad('unbalanced brackets');
    this.tables = new Map();   // key → { name, parts, cols: Set }
    this.joins = []; this.skipped = 0; this.depth = 0; this.filters = [];
  }
  run() {
    if (!this.T.length) bad('empty query');
    const r = this.query(0, this.T.length, new Map(), []);
    return { ok: true, type: this.type || '', outputs: r.outs || [], star: !!(r.star && r.star.length), filters: this.filters.slice(0, 20), grain: r.grain && r.grain.length ? r.grain : null, skipped: this.skipped,
      tables: [...this.tables.values()].map((t) => ({ key: t.key, name: t.name, cols: [...t.cols], ...(t.open ? { open: true } : {}) })), joins: this.joins };
  }

  // ── helpers over the token list ──
  w(i: number, ...u: string[]) { const t = this.T[i]; return !!t && t.k === 'w' && u.includes(t.u!); }
  o(i: number, v: string) { const t = this.T[i]; return !!t && t.k === 'o' && t.v === v; }
  name(i: number) { const t = this.T[i]; return !!t && (t.k === 'w' || t.k === 'q'); }
  text(i: number, j: number) { return j > i ? this.sql.slice(this.T[i].a, this.T[j - 1].b) : ''; }
  /** First position in [i, j) outside brackets where f is true; -1 when none. */
  top(i: any, j: number, f: Fn) { for (let p = i; p < j; p++) { if (f(p)) return p; if (this.M[p] !== undefined) p = this.M[p]; } return -1; }
  split(i: number, j: number, f: Fn) { const out: any[] = []; let s = i; for (;;) { const p = this.top(s, j, f); if (p < 0) { out.push([s, j]); return out; } out.push([s, p]); s = p + 1; } }
  isQuery(i: number, j: number): boolean { return i < j && (this.w(i, 'SELECT', 'WITH') || (this.o(i, '(') && this.isQuery(i + 1, this.M[i]))); }
  /** a.b.c at i → { parts, end } */
  path(i: any) {
    const parts: any[] = []; let p = i, gap = false;
    for (;;) {
      if (!this.name(p)) bad('missing table name');
      const t = this.T[p]; let v = t.v; p++;
      // BigQuery: my-project.dataset.table, written without quotes
      while (this.type === 'bigquery' && t.k === 'w' && this.o(p, '-') && this.T[p + 1] && /[wn]/.test(this.T[p + 1].k) && this.T[p].a === this.T[p - 1].b && this.T[p + 1].a === this.T[p].b) { v += '-' + this.T[p + 1].v; p += 2; }
      if (t.k === 'q' && this.type === 'bigquery') parts.push(...v.split('.')); else parts.push(v);
      if (this.o(p, '.') && this.name(p + 1)) { p++; continue; }
      if (this.o(p, '.') && this.o(p + 1, '.') && this.type === 'sqlserver') { p += 2; gap = true; continue; }   // db..table
      return { parts, end: p, gap };
    }
  }
  /** open: where the table is, is not all said: «db..table» leaves out the schema, a {{placeholder}} is filled in later */
  table(parts: any[], gap: boolean) {
    const key = parts.join('.').toLowerCase();
    if (!this.tables.has(key)) this.tables.set(key, { key, name: parts.join('.'), cols: new Set<any>(), open: !!gap || key.includes('{{') });
    return key;
  }

  // ── a full query: WITH …, SELECT …, UNION … ──
  query(i: number, j: number, ctes: any, defs: any[]): any {
    if (++this.depth > 40) bad('too many nested levels');
    try {
      while (this.o(i, '(') && this.M[i] === j - 1) { i++; j--; }
      if (this.w(i, 'WITH')) {
        ctes = new Map<string, any>(ctes); defs = defs.slice(); i++;
        if (this.w(i, 'RECURSIVE')) bad('recursive queries are not supported');
        for (;;) {
          if (!this.name(i)) bad('missing name in a WITH clause');
          const at = i, nm = this.T[i].v.toLowerCase(); i++;
          let renamed = false;
          if (this.o(i, '(')) { i = this.M[i] + 1; renamed = true; }
          if (!this.w(i, 'AS')) bad('missing AS in a WITH clause');
          i++;
          if (this.w(i, 'NOT')) i++;
          if (this.w(i, 'MATERIALIZED')) i++;
          if (!this.o(i, '(')) bad('missing query in a WITH clause');
          const r = this.query(i + 1, this.M[i], ctes, defs);
          if (renamed) { r.cols = new Map(); r.star = []; r.grain = null; }
          ctes.set(nm, r); i = this.M[i] + 1; defs.push(this.text(at, i));
          if (this.o(i, ',')) { i++; continue; }
          break;
        }
      }
      const parts = this.split(i, j, (p: number) => p > i && (this.w(p, 'UNION', 'INTERSECT') || (this.w(p, 'EXCEPT', 'MINUS') && !this.o(p - 1, '*'))));
      if (parts.length === 1) return this.select(i, j, ctes, defs);
      for (let [a, b] of parts) { while (this.w(a, 'ALL', 'DISTINCT')) a++; this.query(a, b, ctes, defs); }
      return { cols: new Map(), star: [] as any[], grain: null };       // a UNION mixes sources: no single origin for its columns
    } finally { this.depth--; }
  }

  select(i: number, j: number, ctes: any, defs: any): any {
    if (this.o(i, '(') && this.M[i] === j - 1) return this.query(i + 1, j - 1, ctes, defs);
    if (!this.w(i, 'SELECT')) bad('the query does not start with SELECT');
    let s = i + 1, distinct = false;
    while (this.w(s, 'DISTINCT', 'ALL', 'TOP', 'STRUCT')) {
      if (this.w(s, 'DISTINCT')) { distinct = true; s++; if (this.w(s, 'ON')) { distinct = false; s = this.M[s + 1] + 1; } } else if (this.w(s, 'TOP')) { s += 2; if (this.o(s - 1, '(')) s = this.M[s - 1] + 1; } else s++;
    }
    const isFrom = (p: number) => this.w(p, 'FROM') && !(this.w(p - 1, 'DISTINCT') && p - 1 >= s);       // «IS DISTINCT FROM»
    const clause = (p: any) => this.w(p, 'WHERE', 'GROUP', 'HAVING', 'ORDER', 'LIMIT', 'OFFSET', 'FETCH', 'QUALIFY', 'WINDOW', 'OPTION', 'CLUSTER', 'DISTRIBUTE', 'SORT', 'CONNECT', 'START');
    const f = this.top(s, j, isFrom);
    const tail = this.top(f < 0 ? s : f + 1, j, clause);
    const fromEnd = tail < 0 ? j : tail;
    const items = f < 0 ? [] : this.from(f + 1, fromEnd, ctes, defs);
    // the clauses after FROM, by name
    const cl: Dict = {}; let p = tail;
    while (p >= 0 && p < j) {
      const nx = this.top(p + 1, j, clause), e = nx < 0 ? j : nx;
      cl[this.T[p!].u!] = [this.w(p + 1, 'BY') ? p + 2 : p + 1, e];
      p = nx;
    }
    const scope = { items, byAlias: new Map(items.filter((x) => x.alias).map((x) => [x.alias, x])) };
    this.joinsOf(scope, cl.WHERE);
    this.columnsUsed(scope, s, j);
    // SELECTs inside the list, WHERE, HAVING…: their tables are read too
    this.inner(s, f < 0 ? fromEnd : f, ctes, defs);
    if (tail >= 0) this.inner(tail, j, ctes, defs);

    const out = this.outputs(s, f < 0 ? fromEnd : f, scope);
    let grain = null;
    if (cl.GROUP) grain = this.grain(cl.GROUP[0], cl.GROUP[1], out);
    else if (distinct) grain = out.list.every((c) => c.name) && !out.star.length ? out.list.map((c) => c.name) : null;
    else if (items.length === 1 && items[0].res && items[0].res.grain) grain = this.passGrain(items[0], out);
    const cols = new Map(); out.list.forEach((c) => { if (c.name && c.ref) cols.set(c.name.toLowerCase(), c.ref); });
    if (cl.WHERE) this.keeps(cl.WHERE[0], cl.WHERE[1], scope);
    const outs = out.list.filter((c) => c.name).map((c) => this.madeOf(c, scope));
    return { cols, star: out.star, grain, outs };
  }
  /** Sub-SELECTs in brackets within [i, j) */
  inner(i: any, j: number, ctes: any, defs: any) {
    for (let p = i; p < j; p++) {
      if (this.M[p] === undefined) continue;
      if (this.o(p, '(') && this.isQuery(p + 1, this.M[p])) { this.query(p + 1, this.M[p], ctes, defs); p = this.M[p]; }
    }
  }

  // ── FROM ──
  from(i: any, j: number, ctes: any, defs: any) {
    const items: any[] = []; let p = i, how = '';
    for (;;) {
      p = this.item(p, j, ctes, defs, items, how);
      if (p >= j) return items;
      if (this.o(p, ',')) { p++; how = 'comma'; continue; }
      // [NATURAL] [LEFT|RIGHT|FULL|INNER|CROSS] [OUTER|SEMI|ANTI] JOIN
      let kind = 'inner';
      const at = p;
      while (p < j && this.T[p].k === 'w' && this.T[p].u !== 'JOIN' && this.T[p].u !== 'STRAIGHT_JOIN') {
        const u = this.T[p].u;
        if (u === 'LEFT' || u === 'RIGHT' || u === 'FULL' || u === 'CROSS') kind = u.toLowerCase();
        else if (u === 'SEMI' || u === 'ANTI') kind = 'semi';
        else if (u === 'NATURAL' || u === 'ASOF') kind = 'other';
        else if (!['INNER', 'OUTER', 'GLOBAL', 'LATERAL'].includes(u!)) bad('unsupported "' + this.T[at].v + '" after a table name');
        p++;
        if (this.w(p - 1, 'LATERAL')) { p--; break; }
      }
      if (this.w(p, 'LATERAL')) { how = 'other'; continue; }                                  // Databricks: LATERAL VIEW explode(…)
      if (!this.w(p, 'JOIN', 'STRAIGHT_JOIN')) bad('unsupported JOIN syntax');
      p++; how = kind;
    }
  }
  /** One table, sub-query or function, with its alias and its ON / USING. Returns the position after it. */
  item(p: number, j: number, ctes: Dict, defs: any, items: any[], how: string) {
    const a = p, it: Dict = { how, defs, text: '', alias: '', ref: null, res: null, on: null, using: null };
    let lateral = false;
    while (this.w(p, 'LATERAL', 'VIEW', 'ONLY') || (this.w(p, 'OUTER') && lateral)) { lateral = true; p++; }
    if (this.o(p, '(')) {
      if (this.isQuery(p + 1, this.M[p])) { it.res = this.query(p + 1, this.M[p], ctes, defs); p = this.M[p] + 1; if (lateral) it.res = { cols: new Map(), star: [] as any[], grain: null }; }
      else {                                                                                  // ( a JOIN b ON … )
        const inner = this.from(p + 1, this.M[p], ctes, defs);
        if (inner.length) inner[0].how = how;
        items.push(...inner); p = this.M[p] + 1;
        if (how === 'inner' || how === 'left' || how === 'right' || how === 'full') { if (this.w(p, 'ON', 'USING')) { this.skipped++; p = this.skipOn(p, j); } }
        return p;
      }
    } else {
      const t = this.path(p); p = t.end;
      const first = t.parts[0].toLowerCase();
      if (this.o(p, '(')) { it.fn = true; p = this.M[p] + 1; }                                  // UNNEST(…), generate_series(…)
      else if (t.parts.length === 1 && ctes.has(first)) { it.res = ctes.get(first); it.alias = first; it.as = t.parts[0]; }
      else if (t.parts.length > 1 && items.some((x: Dict) => x.alias === first)) it.fn = true;       // BigQuery: FROM t, t.lines
      else { it.ref = this.table(t.parts, t.gap); it.alias = t.parts[t.parts.length - 1].toLowerCase(); }
    }
    if (this.w(p, 'AS')) p++;
    if (this.name(p) && !(this.T[p].k === 'w' && STOP.has(this.T[p].u))) {
      it.alias = this.T[p].v.toLowerCase(); if (it.res) it.as = it.as || this.T[p].v; p++;
      if (this.o(p, '(')) { p = this.M[p] + 1; if (it.res) it.res = { cols: new Map(), star: [] as any[], grain: null }; }   // t(a, b): renamed columns
    }
    it.text = this.text(a, p);
    if (lateral || it.fn) { if (this.w(p, 'WITH') && this.w(p + 1, 'OFFSET')) { p += 2; if (this.w(p, 'AS')) p++; if (this.name(p) && !STOP.has(this.T[p].u)) p++; } if (lateral && this.w(p, 'AS')) { p++; while ((this.name(p) && !(this.T[p].k === 'w' && STOP.has(this.T[p].u))) || this.o(p, ',')) p++; } it.fn = true; }
    // hints and samples that do not change which table it is
    for (;;) {
      if (this.w(p, 'WITH') && this.o(p + 1, '(')) p = this.M[p + 1] + 1;
      else if (this.w(p, 'TABLESAMPLE', 'SAMPLE', 'USE', 'FORCE', 'IGNORE', 'FOR', 'AT', 'BEFORE')) {
        p++; while (p < j && !this.o(p, ',') && !this.w(p, 'ON', 'USING') && !(this.T[p].k === 'w' && JOINISH.has(this.T[p].u))) p = this.M[p] !== undefined ? this.M[p] + 1 : p + 1;
      } else break;
    }
    if (this.w(p, 'PIVOT', 'UNPIVOT', 'MATCH_RECOGNIZE')) bad(this.T[p].u + ' is not supported');
    if (this.w(p, 'ON')) { const e = this.skipOn(p, j); it.on = [p + 1, e]; p = e; } else if (this.w(p, 'USING') && this.o(p + 1, '(')) { it.using = [p + 2, this.M[p + 1]]; p = this.M[p + 1] + 1; }
    items.push(it);
    if (p < j && !this.o(p, ',') && !(this.T[p].k === 'w' && (JOINISH.has(this.T[p].u) || this.T[p].u === 'LATERAL'))) bad('unsupported "' + this.T[p].v + '" after a table name');
    return p;
  }
  skipOn(p: number, j: any) { const e = this.top(p + 1, j, (q: number) => this.o(q, ',') || (this.T[q].k === 'w' && (JOINISH.has(this.T[q].u) || this.T[q].u === 'LATERAL') && !this.o(q + 1, '('))); return e < 0 ? j : e; }

  // ── where a column comes from ──
  /** Column `col` of a FROM item → { key, col } of a real table, or null. */
  origin(it: Dict, col: string, packages?: any): any {
    if (!it || it.fn || (packages || 0) > 30) return null;
    if (it.ref) return { key: it.ref, col };
    if (!it.res) return null;
    const c = it.res.cols.get(col.toLowerCase());
    if (c) return this.origin(c.item, c.col, (packages || 0) + 1);
    return it.res.star.length === 1 ? this.origin(it.res.star[0], col, (packages || 0) + 1) : null;
  }
  /** [i, j) is just «alias.column» → { item, col } */
  colref(i: number, j: number, scope: Dict): any {
    while (this.o(i, '(') && this.M[i] === j - 1) { i++; j--; }
    if (j - i !== 3 || !this.name(i) || !this.o(i + 1, '.') || !this.name(i + 2)) {
      if (j - i === 1 && this.name(i) && scope.items.length === 1 && !(this.T[i].k === 'w' && PLAIN.has(this.T[i].u))) return { item: scope.items[0], col: this.T[i].v };
      // CAST(alias.column AS …), UPPER(alias.column)…: the same key, written differently on one side
      if (this.T[i] && this.T[i].k === 'w' && this.o(i + 1, '(') && this.M[i + 1] === j - 1) {
        const as = this.top(i + 2, j - 1, (p: any) => this.w(p, 'AS')), e = as < 0 ? j - 1 : as;
        if (['CAST', 'TRY_CAST', 'SAFE_CAST', 'UPPER', 'LOWER', 'TRIM', 'STRING', 'DATE'].includes(this.T[i].u!)) return this.colref(i + 2, e, scope);
      }
      const c = this.top(i, j, (p: number) => this.o(p, ':') && this.o(p + 1, ':'));                     // alias.column::text
      return c > i ? this.colref(i, c, scope) : null;
    }
    const it = scope.byAlias.get(this.T[i].v.toLowerCase());
    return it ? { item: it, col: this.T[i + 2].v } : null;
  }
  ands(r: any[]) {
    let between = false;
    return r ? this.split(r[0], r[1], (p: any) => { if (this.w(p, 'BETWEEN')) between = true; if (this.w(p, 'AND')) { if (between) { between = false; return false; } return true; } return false; }) : [];
  }
  /** The FROM items a condition talks about, or null when that is not certain. */
  about(i: number, j: number, scope: Dict) {
    const s = new Set<any>();
    for (let p = i; p < j; p++) {
      if (!this.name(p)) continue;
      if (this.o(p - 1, '.') && p > i) continue;
      if (this.o(p + 1, '.')) { const it = scope.byAlias.get(this.T[p].v.toLowerCase()); if (!it) return null; s.add(it); continue; }
      if (this.o(p + 1, '(') || (this.T[p].k === 'w' && PLAIN.has(this.T[p].u))) { if (this.w(p, 'SELECT')) return null; continue; }
      if (scope.items.length === 1) { s.add(scope.items[0]); continue; }
      return null;
    }
    return s;
  }
  joinsOf(scope: Dict, where: any) {
    const W = this.ands(where).map(([a, b]) => ({ a, b, eq: this.pair(a, b, scope), about: this.about(a, b, scope) }));
    scope.items.forEach((R: any, n: any) => {
      if (!n || R.fn || R.how === 'cross' || R.how === 'semi' || R.how === 'other') return;
      const before = scope.items.slice(0, n);
      const pairs: any[] = [], own: any[] = []; let exact = true;
      const take = (eq: any) => {
        if (!eq) return false;
        const [x, y] = eq; let l = null, r = null;
        if (y.item === R && before.includes(x.item)) { l = x; r = y; } else if (x.item === R && before.includes(y.item)) { l = y; r = x; }
        if (!l) return false;
        pairs.push({ l, r }); return true;
      };
      if (R.using) {
        for (const [a, b] of this.split(R.using[0], R.using[1], (p: any) => this.o(p, ','))) {
          if (before.filter((x: Dict) => !x.fn).length !== 1 || b - a !== 1) { this.skipped++; return; }
          const c = this.T[a].v, tx = this.text(a, b);
          pairs.push({ l: { item: before.find((x: Dict) => !x.fn), col: c, text: tx }, r: { item: R, col: c, text: tx } });
        }
      }
      for (const [a, b] of this.ands(R.on)) {
        if (take(this.pair(a, b, scope))) continue;
        const ab = this.about(a, b, scope);
        if (ab && ab.size === 1 && ab.has(R)) own.push(this.text(a, b)); else if (!(ab && ab.size === 0)) exact = false;
      }
      if (R.how === 'comma') W.forEach((c) => take(c.eq));
      if (!pairs.length) { if (R.how !== 'comma') this.skipped++; return; }
      const L = pairs[0].l.item;
      const leftFrom = this.origin(L, pairs[0].l.col), rightFrom = this.origin(R, pairs[0].r.col);
      if (!leftFrom || !rightFrom) { this.skipped++; return; }
      if (leftFrom.key === rightFrom.key) return;                                                         // a table against itself (this year / last year)
      const filt = (X: any) => W.filter((c) => c.about && c.about.size === 1 && c.about.has(X) && !c.eq).map((c) => this.text(c.a, c.b));
      // WHERE on the joined table throws away the rows a LEFT JOIN had kept (unless it speaks about NULL)
      const emptied = R.how === 'left' && filt(R).some((t) => !/\b(null|coalesce|ifnull|nvl|or)\b/i.test(t));
      const same = pairs.filter((x) => x.l.item === L);
      const j: Dict = {
        left: leftFrom.key, right: rightFrom.key, leftAs: L.res ? L.as || '' : '', rightAs: R.res ? R.as || '' : '',
        leftCols: same.map((x) => (this.origin(x.l.item, x.l.col) || { col: x.l.col }).col), rightCols: same.map((x) => (this.origin(R, x.r.col) || { col: x.r.col }).col),
        how: R.how === 'comma' ? 'inner' : R.how, keeps: R.how === 'full' || R.how === 'right' || (R.how === 'left' && !emptied),
        check: null,
      };
      if (exact) j.check = { right: this.dupSql(R, pairs.map((x) => x.r), own.concat(filt(R))), left: this.dupSql(L, pairs.filter((x) => x.l.item === L).map((x) => x.l), filt(L)) };
      for (const x of same) { this.use(this.origin(x.l.item, x.l.col)); this.use(this.origin(R, x.r.col)); }
      // RIGHT JOIN: the table that keeps its rows is on the right, so the looked-up one is on the left
      if (R.how === 'right') { [j.left, j.right] = [j.right, j.left]; [j.leftCols, j.rightCols] = [j.rightCols, j.leftCols]; [j.leftAs, j.rightAs] = [j.rightAs, j.leftAs]; if (j.check) j.check = { right: j.check.left, left: j.check.right }; j.how = 'left'; }
      this.joins.push(j);
    });
  }
  use(o: Dict) { if (o) this.tables.get(o.key)!.cols.add(o.col); }
  /** «a.x = b.y» → the two sides */
  pair(i: number, j: number, scope: any) {
    while (this.o(i, '(') && this.M[i] === j - 1) { i++; j--; }
    if (this.top(i, j, (p: any) => this.w(p, 'OR')) >= 0) return null;
    const p = this.top(i, j, (q: any) => this.o(q, '='));
    if (p < 0 || this.o(p + 1, '=') || ['<', '>', '!', ':'].includes((this.T[p - 1] || {} as Dict).v)) return null;
    const l = this.colref(i, p, scope), r = this.colref(p + 1, j, scope);
    if (!l || !r || l.item === r.item) return null;
    return [Object.assign(l, { text: this.text(i, p) }), Object.assign(r, { text: this.text(p + 1, j) })];
  }
  /** Keys that appear more than once in one side of a join, as that query sees the side. */
  dupSql(it: Dict, refs: any[], where: any[]) {
    const ks = refs.map((x: Dict) => x.text);
    const cond = where.map((x: any) => `(${x})`).concat(ks.map((k: any) => `${k} IS NOT NULL`)).join(' AND ');
    const pre = it.defs.length ? `WITH ${it.defs.join(',\n')}\n` : '';
    const limitSql = this.type === 'sqlserver' ? ['TOP 5 ', ''] : this.type === 'oracle' ? ['', ' FETCH FIRST 5 ROWS ONLY'] : ['', ' LIMIT 5'];
    return `${pre}SELECT ${limitSql[0]}${ks.map((k: any, n: any) => `${k} AS dixi_k${n}`).join(', ')}, COUNT(*) AS dixi_n FROM ${it.text} WHERE ${cond} GROUP BY ${ks.join(', ')} HAVING COUNT(*) > 1${limitSql[1]}`;
  }
  /** Every «alias.column» of this SELECT, so a table card can show the columns the report really uses. */
  columnsUsed(scope: Dict, i: any, j: number) {
    for (let p = i; p < j; p++) {
      if (!this.name(p) || !this.o(p + 1, '.') || !this.name(p + 2) || this.o(p - 1, '.') || this.o(p + 3, '(')) continue;
      const it = scope.byAlias.get(this.T[p].v.toLowerCase());
      if (it) this.use(this.origin(it, this.T[p + 2].v));
    }
  }

  // ── the SELECT list and GROUP BY ──
  outputs(i: number, j: number, scope: Dict) {
    const list: any[] = [], star: any[] = [];
    if (i >= j) return { list, star };
    for (const [a, b0] of this.split(i, j, (p: any) => this.o(p, ','))) {
      let b = b0;
      if (a >= b) continue;
      const st = this.top(a, b, (p: number) => this.o(p, '*') && (p === a || this.o(p - 1, '.')) && (p === b - 1 || this.w(p + 1, 'EXCEPT', 'EXCLUDE', 'REPLACE')));
      if (st >= 0) { const it = st === a ? null : scope.byAlias.get(this.T[a].v.toLowerCase()); star.push(...(it ? [it] : scope.items)); list.push({ name: '', star: true }); continue; }
      let name = '';
      if (this.name(b - 1) && b - 1 > a) {
        if (this.w(b - 2, 'AS')) { name = this.T[b - 1].v; b -= 2; }
        else if (!this.o(b - 2, '.') && !this.w(b - 1, 'END', 'NULL', 'TRUE', 'FALSE') && (this.o(b - 2, ')') || /[wqns]/.test(this.T[b - 2].k)) && !(this.T[b - 2].k === 'w' && PLAIN.has(this.T[b - 2].u) && this.T[b - 2].u !== 'END')) { name = this.T[b - 1].v; b--; }
      }
      const ref = this.colref(a, b, scope), plain = ref && (b - a === 3 || b - a === 1);
      if (!name && this.name(b - 1) && (b - a === 1 || this.o(b - 2, '.'))) name = this.T[b - 1].v;
      list.push({ name, ref: plain ? ref : null, norm: this.norm(a, b), agg: this.hasAgg(a, b), at: [a, b] });
    }
    return { list, star };
  }
  /** One result column → { name, expr, kind }: the text with table names instead of aliases, and what kind of number it is. */
  madeOf(c: Dict, scope: Dict) {
    const [a, b] = c.at, inner = c.ref && c.ref.item.res && (c.ref.item.res.outs || []).find((x: Dict) => x.name.toLowerCase() === c.ref.col.toLowerCase());
    if (inner) return { name: c.name, expr: inner.expr, kind: inner.kind };                     // passed on from a WITH part or a sub-query
    const fn = this.T[a].k === 'w' && this.o(a + 1, '(') && this.M[a + 1] === b - 1 ? this.T[a].u : '';
    let kind = c.agg ? 'other' : 'plain';
    if (fn === 'COUNT' && this.w(a + 2, 'DISTINCT')) kind = 'distinct';
    else if (fn === 'SUM' || fn === 'COUNT' || fn === 'COUNTIF' || fn === 'COUNT_IF' || fn === 'COUNT_BIG' || fn === 'SUMIF') kind = 'sum';
    else if (fn === 'APPROX_COUNT_DISTINCT') kind = 'distinct';
    else if (fn === 'MIN' || fn === 'MAX') kind = 'edge';
    else if (fn === 'AVG' || fn === 'MEDIAN' || (c.agg && this.top(a, b, (p: any) => this.o(p, '/')) >= 0) || /^(SAFE_DIVIDE|DIV0|DIV0NULL|TRY_DIVIDE)$/.test(fn!)) kind = 'ratio';
    return { name: c.name, expr: this.pretty(a, b, scope).slice(0, 300), kind };
  }
  /** The text of [a, b) on one line, aliases written as the name of their table. */
  pretty(a: number, b: number, scope: Dict) {
    let s = '';
    for (let p = a; p < b; p++) {
      const t = this.T[p], gap = p > a && t.a > this.T[p - 1].b ? ' ' : '';
      const it = this.name(p) && this.o(p + 1, '.') && !this.o(p - 1, '.') ? scope.byAlias.get(t.v.toLowerCase()) : null;
      s += gap + (it && it.ref ? (this.tables.get(it.ref) || { name: t.v }).name.split('.').pop() : this.sql.slice(t.a, t.b));
    }
    return s;
  }
  /** Conditions of a WHERE that decide which rows count. Dates filled in by Dixi and the keys of a join are not among them. */
  keeps(i: any, j: number, scope: Dict) {
    let between = 0; const parts: any[] = []; let s = i;
    for (let p = i; p < j; p++) {
      if (this.M[p] !== undefined) { p = this.M[p]; continue; }
      if (this.w(p, 'BETWEEN')) between++;
      else if (this.w(p, 'AND')) { if (between) between--; else { parts.push([s, p]); s = p + 1; } }
    }
    parts.push([s, j]);
    for (const [a, b] of parts) {
      if (a >= b || this.T.slice(a, b).some((t: Dict) => /[ns]/.test(t.k) && t.v.includes('{{'))) continue;
      const eq = this.top(a, b, (p: any) => this.o(p, '='));
      if (eq > a && this.colref(a, eq, scope) && this.colref(eq + 1, b, scope)) continue;
      const text = this.pretty(a, b, scope);
      // «status = 'completed'» decides what is counted; «day >= DATE_SUB(…)» is about time
      const value = this.T.slice(a, b).some((t: Dict) => t.k === 's' || t.k === 'n' || /^(NULL|TRUE|FALSE)$/.test(t.u || '')) && !/\b(DATE|DATE_SUB|DATE_ADD|DATEADD|INTERVAL|CURRENT_DATE|CURRENT_TIMESTAMP|TIMESTAMP|DATETIME|GETDATE|NOW)\b/i.test(text);
      const x = text.length > 240 ? text.slice(0, 240) + '…' : text;
      if (!this.filters.some((f: Dict) => f.text === x)) this.filters.push({ text: x, value });
    }
  }
  norm(a: any, b: any) { return this.T.slice(a, b).map((t: Dict) => (t.k === 'w' ? t.v.toLowerCase() : t.v)).join(' '); }
  hasAgg(a: any, b: number) { for (let p = a; p < b; p++) if (this.T[p].k === 'w' && AGG.has(this.T[p].u) && this.o(p + 1, '(') && !this.w(this.M[p + 1] + 1, 'OVER')) return true; return false; }
  /** What one row stands for, in the names of the result's columns; null when GROUP BY says it another way. */
  grain(i: number, j: number, out: Dict) {
    if (out.star.length) return null;
    if (j - i === 1 && this.w(i, 'ALL')) { const g = out.list.filter((c: Dict) => !c.agg); return g.every((c: Dict) => c.name) ? g.map((c: Dict) => c.name) : null; }
    const g: any[] = [];
    for (const [a, b] of this.split(i, j, (p: any) => this.o(p, ','))) {
      if (this.w(a, 'GROUPING', 'ROLLUP', 'CUBE') || this.w(b - 1, 'ROLLUP')) return null;
      let c = null;
      if (b - a === 1 && this.T[a].k === 'n') c = out.list[Number(this.T[a].v) - 1];
      const nm = this.norm(a, b);
      if (!c) c = out.list.find((x: Dict) => x.norm === nm) || (b - a === 1 ? out.list.find((x: Dict) => x.name && x.name.toLowerCase() === this.T[a].v.toLowerCase()) : null);
      if (!c && b - a === 3 && this.o(a + 1, '.')) c = out.list.find((x: Dict) => x.name && x.name.toLowerCase() === this.T[a + 2].v.toLowerCase());
      if (!c || !c.name) return null;
      if (!g.includes(c.name)) g.push(c.name);
    }
    return g;
  }
  passGrain(it: Dict, out: Dict) {
    if (out.star.length === 1 && out.list.length === 1) return it.res.grain;
    const g = it.res.grain.map((n: string) => (out.list.find((c: Dict) => c.ref && c.ref.item === it && c.ref.col.toLowerCase() === n.toLowerCase()) || (out.star.includes(it) ? { name: n } : {})).name);
    return g.every(Boolean) ? g : null;
  }
}

// ── names of tables ─────────────────────────────────────────────────────────────────────────────
const tableKey = (s: any) => String(s || '').toLowerCase().replace(/[`"[\]\s]/g, '');
/** The database (project, catalog) a connection opens, '' where the kind of source has none or it is not set. */
const databaseOf = (type: string | number, config: Dict) => tableKey({ bigquery: config.projectId, databricks: config.catalog, postgres: config.database, sqlserver: config.database, snowflake: config.database, redshift: config.database, trino: config.catalog }[type]);
/** A table with everything known about where it is: «main.sales» on a connection to the database shop is shop.main.sales. */
function nameAt(type: string, config: any, name: string) {
  // the tables of Dixi itself have one schema; SQL leaves it out
  const n = tableKey(name), parts = n.split('.').length, top = databaseOf(type, config || {});
  return type === 'dixi' && parts === 1 && n ? `main.${n}` : parts === 2 && top ? `${top}.${n}` : n;
}
/** Can these be one table? As far as both names say: eu.orders and us.orders cannot, orders and eu.orders can. */
const sameTable = (a: string, b: string) => a === b || a.endsWith('.' + b) || b.endsWith('.' + a);

export { read, tokens, DQ_STRING, tableKey, databaseOf, nameAt, sameTable };
